import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import type { Project, User } from '../../shared/types.js';
import { currentUser } from './auth.js';
import { AI_PROVIDER, INFRA_MODE, PORT, PREVIEW_DOMAIN, PREVIEW_IDLE_MINUTES, PREVIEW_MAX, SANDBOX_IMAGE } from './config.js';
import * as data from './db.js';
import { conflict } from './errors.js';
import { log, logError, run } from './log.js';
import { MSG } from './messages.js';
import * as ws from './workspace.js';

// ===== プロトタイプ（/preview/:id/prototype/）。作った人と管理者だけが開ける =====
export function servePreview(req: Request, res: Response): void {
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
  res.setHeader('Content-Security-Policy', "default-src 'self' 'unsafe-inline' data:; frame-ancestors 'none'");
  res.type('html').send(html);
}

// ===== 作ったアプリのプレビュー（B-026・FR-64） =====
// プロジェクトごとの Docker のコンテナで動かし、p{id}-{プロジェクト名}.preview.{ドメイン} への接続を中継する
// （ホスト名に _ と大文字は使えないので、小文字にして _ を - に替え、重ならないよう先頭に p{id} を付ける）
const COOKIE = 'factory_preview';
const SESSION_MS = 8 * 3_600_000;
const START_TIMEOUT_MS = 180_000;
const label = (p: Project) => `p${p.id}-${p.folder.toLowerCase().replace(/_/g, '-')}`;
const hostOf = (p: Project) => `${label(p)}.preview.${PREVIEW_DOMAIN}`;
const originOf = (p: Project) => (INFRA_MODE === 'aws' ? `https://${hostOf(p)}` : `http://${hostOf(p)}:${PORT}`);
const HOST_RE = new RegExp(`^p(\\d+)-[a-z0-9-]+\\.preview\\.${PREVIEW_DOMAIN.replace(/\./g, '\\.')}$`);

interface Running { port: number; lastUsed: number; }
const running = new Map<number, Running>();
const tokens = new Map<string, { projectId: number; exp: number }>();
const sessions = new Map<string, { projectId: number; exp: number }>();
const starting = new Map<number, Promise<number>>();

// 偽の AI のときは、Docker の代わりに app/ をそのまま配る小さなサーバーで動かす（テストを Docker なしで流すため）
const fakeServers = new Map<number, http.Server>();
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };

interface Runner {
  start(projectId: number): Promise<number>;
  stop(projectId: number): void;
  stopAll(): void;
}

const fakeRunner: Runner = {
  async start(projectId) {
    const root = path.join(ws.dir(projectId), 'app');
    if (!fs.existsSync(path.join(root, 'index.html'))) throw conflict(MSG.E44, ['app/index.html がありません']);
    const server = http.createServer((req, res) => {
      const rel = decodeURIComponent((req.url ?? '/').split('?')[0]);
      const file = path.resolve(root, `.${rel.endsWith('/') ? `${rel}index.html` : rel}`);
      if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    fakeServers.set(projectId, server);
    return (server.address() as { port: number }).port;
  },
  stop(projectId) {
    fakeServers.get(projectId)?.close();
    fakeServers.delete(projectId);
  },
  stopAll() {
    for (const id of [...fakeServers.keys()]) this.stop(id);
  },
};

const docker = (args: string[]) => run('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const nameOf = (projectId: number) => `factory-preview-p${projectId}`;

const dockerRunner: Runner = {
  async start(projectId) {
    if (!ws.exists(projectId, 'app/package.json')) throw conflict(MSG.E44, ['作ったアプリに app/package.json がありません']);
    ws.ensureIgnore(projectId);
    const name = nameOf(projectId);
    try { docker(['rm', '-f', name]); } catch { /* なければよい */ }
    // 作業場所の app/ だけを入れる。メモリ 512MB・CPU 1 つまで。ホストの 127.0.0.1 の空いた番号にだけ公開する（docs/security.md 7.4.）
    docker(['run', '-d', '--name', name, '--memory', '512m', '--cpus', '1', '--network', 'factory-sandbox',
      '-p', '127.0.0.1::3000', '-e', 'PORT=3000', '-v', `${path.join(ws.dir(projectId), 'app')}:/work`, '-w', '/work', SANDBOX_IMAGE,
      'sh', '-c', '(npm ci --no-audit --no-fund || npm install --no-audit --no-fund) && npm start']);
    const port = Number(/:(\d+)\s*$/m.exec(docker(['port', name, '3000']))?.[1]);
    const until = Date.now() + START_TIMEOUT_MS;
    while (Date.now() < until) {
      if (await answers(port)) return port;
      if (docker(['inspect', '-f', '{{.State.Running}}', name]) !== 'true') {
        let tail = '';
        // 作ったアプリの誤りは stderr に出るので、stdout とまとめて取る（名前はこちらで決めた文字だけ）
        try { tail = run('sh', ['-c', `docker logs --tail 40 ${name} 2>&1`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); } catch { /* ログが取れなくてもよい */ }
        log(`プレビューのコンテナが止まりました project=${projectId}\n${tail}`, 'error');
        try { docker(['rm', '-f', name]); } catch { /* なければよい */ }
        throw conflict(MSG.E44, ['作ったアプリが起動しませんでした。管理画面のコンソールに理由があります']);
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
    try { docker(['rm', '-f', name]); } catch { /* なければよい */ }
    throw conflict(MSG.E44, [`${START_TIMEOUT_MS / 1000} 秒たっても応答がありません`]);
  },
  stop(projectId) {
    try { docker(['rm', '-f', nameOf(projectId)]); } catch { /* なければよい */ }
  },
  stopAll() {
    try {
      const ids = docker(['ps', '-aq', '--filter', 'name=factory-preview-']).split('\n').filter(Boolean);
      if (ids.length) docker(['rm', '-f', ...ids]);
    } catch (e) { logError('プレビューのコンテナを止める', e); }
  },
};

const runner: Runner = AI_PROVIDER === 'fake' ? fakeRunner : dockerRunner;

function answers(port: number): Promise<boolean> {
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

// 起動し（動いていればそのまま）、1 回だけ・60 秒だけ使える合言葉を付けた URL を返す（BR-02 は呼ぶ側で確かめる）
export async function startPreview(p: Project): Promise<string> {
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
  const token = crypto.randomBytes(24).toString('base64url');
  tokens.set(token, { projectId: p.id, exp: Date.now() + 60_000 });
  return `${originOf(p)}/__factory/enter?token=${token}`;
}

function cookieOf(req: Request): string | undefined {
  return (req.headers.cookie ?? '').split(';').map((c) => c.trim().split('=')).find(([k]) => k === COOKIE)?.[1];
}

// プレビューのドメインへの接続：合言葉をクッキーに替え、クッキーを確かめてコンテナへ中継する
export function previewHost(req: Request, res: Response, next: NextFunction): void {
  const m = HOST_RE.exec(req.hostname ?? '');
  if (!m) { next(); return; }
  const projectId = Number(m[1]);
  const notFound = () => { res.status(404).type('text').send('見つかりません。ファクトリーで「プレビューを開く ↗」を押してください'); };
  if (req.path === '/__factory/enter') {
    const t = tokens.get(String(req.query.token ?? ''));
    tokens.delete(String(req.query.token ?? ''));
    if (!t || t.projectId !== projectId || t.exp < Date.now()) { notFound(); return; }
    const sid = crypto.randomBytes(24).toString('base64url');
    sessions.set(sid, { projectId, exp: Date.now() + SESSION_MS });
    res.cookie(COOKIE, sid, { httpOnly: true, secure: INFRA_MODE === 'aws', sameSite: 'lax', maxAge: SESSION_MS, path: '/' });
    res.redirect(302, '/');
    return;
  }
  const s = sessions.get(cookieOf(req) ?? '');
  if (!s || s.projectId !== projectId || s.exp < Date.now()) { notFound(); return; }
  const r = running.get(projectId);
  if (!r) { res.status(503).type('text').send('プレビューは止まっています。ファクトリーで「プレビューを開く ↗」を押してください'); return; }
  r.lastUsed = Date.now();
  // ファクトリーのクッキーは、作ったアプリに渡さない
  const cookie = (req.headers.cookie ?? '').split(';').map((c) => c.trim()).filter((c) => c && !c.startsWith(`${COOKIE}=`)).join('; ');
  const headers: http.OutgoingHttpHeaders = { ...req.headers, host: `127.0.0.1:${r.port}` };
  delete headers.cookie;
  if (cookie) headers.cookie = cookie;
  const up = http.request({ host: '127.0.0.1', port: r.port, method: req.method, path: req.originalUrl, headers }, (ur) => {
    res.writeHead(ur.statusCode ?? 502, ur.headers);
    ur.pipe(res);
  });
  up.on('error', () => { if (!res.headersSent) res.status(502).type('text').send('プレビューに届きませんでした。ファクトリーで「プレビューを開く ↗」を押し直してください'); });
  req.pipe(up);
}

// 起動したときは残っているコンテナを止め、その後は 1 分ごとに、使われないプレビューを止める
export function startPreviewSweeper(): void {
  runner.stopAll();
  const idleMs = PREVIEW_IDLE_MINUTES * 60_000;
  setInterval(() => {
    const now = Date.now();
    for (const [id, r] of running) if (now - r.lastUsed > idleMs) stopPreview(id, `${PREVIEW_IDLE_MINUTES} 分使われなかったため`);
    for (const [k, t] of tokens) if (t.exp < now) tokens.delete(k);
    for (const [k, s] of sessions) if (s.exp < now) sessions.delete(k);
  }, Math.min(60_000, Math.max(1000, idleMs / 4))).unref();
}
