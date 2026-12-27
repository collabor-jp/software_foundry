import http from 'node:http';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import type { Project, User } from '../../shared/types.js';
import { COOKIE as AUTH_COOKIE, currentUser } from './auth.js';
import { BASE_PATH, CONTAINER_PREFIX, PREVIEW_IDLE_MINUTES, PREVIEW_MAX, SANDBOX_IMAGE } from './config.js';
import * as data from './db.js';
import { conflict } from './errors.js';
import { log, logError, run } from './log.js';
import { MSG } from './messages.js';
import * as ws from './workspace.js';
import { appAiEnv, envArgs } from './appAi.js';

// ===== プロトタイプ（/factory/preview/:id/prototype/）。作った人と管理者だけが開ける =====
export function servePreview(req: Request, res: Response): void {
  try {
    sendPrototype(req, res);
  } catch (e) {
    logError(`プロトタイプを出せませんでした project=${req.params.id}`, e); // B-169 スタックトレースをコンソールに残す
    if (!res.headersSent) res.status(500).send('プロトタイプを出せませんでした');
  }
}
function sendPrototype(req: Request, res: Response): void {
  const user = currentUser(req) as User | undefined;
  const id = Number(req.params.id);
  const p = data.findOne<Project>('projects', { id });
  if (req.params.kind !== 'prototype' || !user || !p || (p.ownerId !== user.id && user.role !== 'admin')) {
    res.status(404).send('見つかりません');
    return;
  }
  const html = ws.read(id, 'docs/プロトタイプ_画面イメージ/index.html');
  if (!html) {
    res.status(404).send('まだできていません');
    return;
  }
  // B-056 同じオリジンなので、AI が作った画面からソフトウェアファウンドリの API を呼ばせない
  res.setHeader('Content-Security-Policy', "default-src 'self' 'unsafe-inline' data:; connect-src 'none'; form-action 'none'; frame-ancestors 'none'");
  res.type('html').send(html);
}

// ===== 作ったアプリのプレビュー（B-026・FR-64） =====
// プロジェクトごとの Docker のコンテナで動かし、/factory/preview/p{id}/ への接続を中継する（B-056）
const START_TIMEOUT_MS = 180_000;
const pathOf = (projectId: number) => `${BASE_PATH}/preview/p${projectId}`;

interface Running { port: number; lastUsed: number; }
const running = new Map<number, Running>();
const starting = new Map<number, Promise<number>>();

// env: docker run の -e 名前 で渡す値（引数に値を書かない。B-194）
const docker = (args: string[], env?: Record<string, string>): string => run('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: env && { ...process.env, ...env } }).trim();
const nameOf = (projectId: number) => `${CONTAINER_PREFIX}-preview-p${projectId}`;

// 起動できなかったときの誤り。log はコンテナのログの最後（AI に渡して直させる。FR-64）
type StartError = Error & { log?: string };
const failed = (reason: string, tail = ''): StartError => Object.assign(conflict(MSG.E44, [reason]), { log: tail });

// テストでも同じ Docker のコンテナで動かす（docs/implementation.md 5.5.）
const runner = {
  async start(projectId: number): Promise<number> {
    if (!ws.exists(projectId, 'app/package.json')) throw failed('作ったアプリに app/package.json がありません', 'app/package.json がありません');
    ws.ensureIgnore(projectId);
    ws.shareWithSandbox(path.join(ws.dir(projectId), 'app')); // B-168
    const name = nameOf(projectId);
    try { docker(['rm', '-f', name]); } catch { /* なければよい */ }
    // B-194 作ったアプリの生成 AI の接続
    const env = await appAiEnv(projectId);
    // 作業場所の app/ だけを入れる。メモリ 512MB・CPU 1 つまで。ホストの 127.0.0.1 の空いた番号にだけ公開する（docs/security.md 7.4.）
    docker(['run', '-d', '--name', name, '--memory', '512m', '--cpus', '1', '--network', 'factory-sandbox',
      '-p', '127.0.0.1::3000', '-e', 'PORT=3000', '-e', `BASE_PATH=${pathOf(projectId)}`, ...envArgs(env), '-v', `${path.join(ws.dir(projectId), 'app')}:/work`, '-w', '/work', SANDBOX_IMAGE,
      'sh', '-c', '(npm ci --no-audit --no-fund || npm install --no-audit --no-fund) && npm start'], env);
    const port = Number(/:(\d+)\s*$/m.exec(docker(['port', name, '3000']))?.[1]);
    const until = Date.now() + START_TIMEOUT_MS;
    while (Date.now() < until) {
      if (await answers(port)) return port;
      if (docker(['inspect', '-f', '{{.State.Running}}', name]) !== 'true') {
        let tail = '';
        // 作ったアプリの誤りは stderr に出るので、stdout とまとめて取る（名前はこちらで決めた文字だけ）
        try { tail = run('sh', ['-c', `docker logs --tail 60 ${name} 2>&1`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); } catch { /* ログが取れなくてもよい */ }
        log(`プレビューのコンテナが止まりました project=${projectId}\n${tail}`, 'error');
        try { docker(['rm', '-f', name]); } catch { /* なければよい */ }
        throw failed('作ったアプリが起動しませんでした。直したいことに「プレビューが起動しない」と書いて「アプリの修正」を押すと、AI がログを読んで直します', tail);
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
    try { docker(['rm', '-f', name]); } catch { /* なければよい */ }
    throw failed(`${START_TIMEOUT_MS / 1000} 秒たっても応答がありません`, `${START_TIMEOUT_MS / 1000} 秒たっても PORT の番号で応答がありません`);
  },
  stop(projectId: number) {
    try { docker(['rm', '-f', nameOf(projectId)]); } catch { /* なければよい */ }
  },
  stopAll() {
    try {
      const ids = docker(['ps', '-aq', '--filter', `name=${CONTAINER_PREFIX}-preview-`]).split('\n').filter(Boolean);
      if (ids.length) docker(['rm', '-f', ...ids]);
    } catch (e) { logError('プレビューのコンテナを止める', e); }
  },
};

// 待ち受けの番号に応答があるか（公開中のアプリの起動の確かめにも使う。B-039）
export function answers(port: number): Promise<boolean> {
  return new Promise((ok) => {
    const r = http.get({ host: '127.0.0.1', port, path: '/', timeout: 2000 }, (res) => { res.resume(); ok(true); });
    r.on('error', () => ok(false));
    r.on('timeout', () => { r.destroy(); ok(false); });
  });
}

export function stopPreview(projectId: number, why: string): void {
  if (!running.has(projectId)) return;
  running.delete(projectId);
  runner.stop(projectId);
  log(`プレビューを止めました project=${projectId}（${why}）`);
}

// 起動する（動いていればそのまま）
async function ensureRunning(p: Project): Promise<void> {
  if (!running.has(p.id)) {
    let wait = starting.get(p.id);
    if (!wait) {
      // 同時に動かすのは PREVIEW_MAX まで。超えたら、いちばん長く使われていないものを止める【推測】
      while (running.size >= PREVIEW_MAX) {
        const [oldest] = [...running.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed)[0];
        stopPreview(oldest, `同時に ${PREVIEW_MAX} を超えるため`);
      }
      log(`プレビューを起動します project=${p.id}`);
      wait = runner.start(p.id);
      starting.set(p.id, wait);
    }
    try {
      const port = await wait;
      running.set(p.id, { port, lastUsed: Date.now() });
      log(`プレビューを起動しました project=${p.id} port=${port}`);
    } finally {
      starting.delete(p.id);
    }
  }
}

// FR-64 AI が作り終えたら、起動し直して確かめる。起動したらそのまま動かし、起動しなければコンテナのログを返す
export async function restartPreview(p: Project): Promise<string | null> {
  stopPreview(p.id, 'アプリを作り直したため');
  try {
    await ensureRunning(p);
    return null;
  } catch (e) {
    return (e as StartError).log || (e as Error).message;
  }
}

// 起動し（動いていればそのまま）、開く URL を返す（BR-02 は呼ぶ側で確かめる）
export async function startPreview(p: Project): Promise<string> {
  await ensureRunning(p);
  return `${pathOf(p.id)}/`;
}

// B-056 プレビュー（/factory/preview/p{id}/）への接続：ソフトウェアファウンドリのログインと BR-02 を確かめ、パスを変えずにコンテナへ中継する。
// 同じオリジンなので、作ったアプリにソフトウェアファウンドリのクッキーを渡さず、ソフトウェアファウンドリに効く応答の見出しを外す（docs/security.md 7.1.）
const ESCAPED_BASE = BASE_PATH.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PREFIX_RE = new RegExp(`^${ESCAPED_BASE}/preview/p(\\d+)(/|\\?|$)`);
const DROP_HEADERS = ['service-worker-allowed', 'clear-site-data'];

function cookiePath(c: string): string | undefined {
  return /;\s*path=([^;]*)/i.exec(c)?.[1]?.trim();
}

export function previewRelay(req: Request, res: Response, next: NextFunction): void {
  const m = PREFIX_RE.exec(req.originalUrl);
  if (!m) { next(); return; }
  const projectId = Number(m[1]);
  const prefix = `${BASE_PATH}/preview/p${projectId}/`;
  const user = currentUser(req);
  const p = data.findOne<Project>('projects', { id: projectId });
  if (!user || !p || (p.ownerId !== user.id && user.role !== 'admin')) {
    res.status(404).type('text').send('見つかりません。ソフトウェアファウンドリで「プレビューを開く ↗」を押してください');
    return;
  }
  if (m[2] !== '/') { res.redirect(301, prefix); return; }
  const r = running.get(projectId);
  if (!r) { res.status(503).type('text').send('プレビューは止まっています。ソフトウェアファウンドリで「プレビューを開く ↗」を押してください'); return; }
  r.lastUsed = Date.now();
  const cookie = (req.headers.cookie ?? '').split(';').map((c) => c.trim()).filter((c) => c && !c.startsWith(`${AUTH_COOKIE}=`)).join('; ');
  const headers: http.OutgoingHttpHeaders = { ...req.headers, host: `127.0.0.1:${r.port}` };
  delete headers.cookie;
  if (cookie) headers.cookie = cookie;
  const up = http.request({ host: '127.0.0.1', port: r.port, method: req.method, path: req.originalUrl, headers }, (ur) => {
    const out = { ...ur.headers };
    for (const h of DROP_HEADERS) delete out[h];
    // Path を書かない Set-Cookie は、そのリクエストのパスの下になるので、プレビューの外には届かない
    const set = (ur.headers['set-cookie'] ?? []).filter((c) => { const cp = cookiePath(c); return cp === undefined || `${cp.replace(/\/$/, '')}/`.startsWith(prefix); });
    if (set.length) out['set-cookie'] = set; else delete out['set-cookie'];
    res.writeHead(ur.statusCode ?? 502, out);
    ur.pipe(res);
  });
  up.on('error', () => { if (!res.headersSent) res.status(502).type('text').send('プレビューに届きませんでした。ソフトウェアファウンドリで「プレビューを開く ↗」を押し直してください'); });
  req.pipe(up);
}

// 起動したときは残っているコンテナを止め、その後は 1 分ごとに、使われないプレビューを止める
export function startPreviewSweeper(): void {
  runner.stopAll();
  const idleMs = PREVIEW_IDLE_MINUTES * 60_000;
  setInterval(() => {
    const now = Date.now();
    for (const [id, r] of running) if (now - r.lastUsed > idleMs) stopPreview(id, `${PREVIEW_IDLE_MINUTES} 分使われなかったため`);
  }, Math.min(60_000, Math.max(1000, idleMs / 4))).unref();
}
