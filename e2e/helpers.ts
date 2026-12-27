import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import path from 'node:path';
import { expect, request, type APIRequestContext, type Page } from '@playwright/test';
import type { AiSettingView, FindingView, JobView, Me, ProjectView, ReviewItemView, InterviewView, BacklogView, ReleaseView, TotpSetup } from '../shared/types';

import { APP_PORT_BASE, FRONTEND_PORT, SLOT, slotOf } from './ports';

export const BASE = `http://localhost:${FRONTEND_PORT}/factory/`; // B-056 ソフトウェアファウンドリは /factory の下で動く
// 公開中のアプリのホストの番号（B-039・B-077）
export const appPort = (projectId: number) => APP_PORT_BASE + projectId;
export const PASSWORD = 'sample-pass-1234';
export const SAMPLE = path.resolve('data/sample');
export const TEST_DIR = slotOf(SLOT).DIR; // B-187 このワーカーの組の作業場所（data/test・data/test-w{i}）

let seq = 0;
export const uniq = (prefix: string) => `${prefix}_${Date.now().toString(36)}${seq++}`;

// ===== 2 段階認証（BR-45。B-152）。テストのログインは、鍵から RFC 6238 のコードを作って入れる =====
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function totp(secret: string, at = Date.now()): string {
  const bits = secret.replace(/\s+/g, '').toUpperCase().split('').map((c) => B32.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const h = crypto.createHmac('sha1', key).update(counter).digest();
  return String((h.readUInt32BE(h[h.length - 1] & 0xf) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
// 登録した鍵は覚えておく。覚えていなければ、偽の AI のときだけある /api/test/totp-secret で取る
const secrets = new Map<string, string>();
export async function secretOf(ctx: APIRequestContext, loginId: string): Promise<string> {
  const res = await ctx.get(`api/test/totp-secret?loginId=${encodeURIComponent(loginId)}`);
  const s = res.ok() ? (await res.json() as { secret: string | null }).secret : null;
  const secret = s ?? secrets.get(loginId);
  if (!secret) throw new Error(`${loginId} の 2 段階認証の鍵が分かりません`);
  return secret;
}
// パスワードでログインした後、2 段階認証のコードを入れる（登録していなければ登録する）
export async function passTotp(ctx: APIRequestContext, loginId: string, me: Me): Promise<Me> {
  if (!me.totp) return me;
  let secret: string;
  if (me.totp === 'setup') {
    secret = (await json<TotpSetup>(await ctx.get('api/auth/totp/setup'))).secret;
    secrets.set(loginId, secret);
  } else secret = await secretOf(ctx, loginId);
  return json<Me>(await ctx.post('api/auth/totp', { data: { code: totp(secret) } }));
}
export async function signIn(ctx: APIRequestContext, loginId: string, password = PASSWORD): Promise<Me> {
  const res = await ctx.post('api/auth/login', { data: { loginId, password } });
  expect(res.status(), await res.text()).toBe(200);
  return passTotp(ctx, loginId, await res.json() as Me);
}

export async function login(loginId: string, password = PASSWORD): Promise<APIRequestContext> {
  const ctx = await request.newContext({ baseURL: BASE });
  await signIn(ctx, loginId, password);
  return ctx;
}

// 画面の 2 段階認証（登録の画面なら、出た鍵で登録する）
export async function totpPage(page: Page, loginId: string): Promise<void> {
  const setup = page.getByRole('heading', { name: '2 段階認証の登録' });
  await expect(setup.or(page.getByRole('heading', { name: '2 段階認証', exact: true }))).toBeVisible();
  let secret: string;
  if (await setup.isVisible()) {
    secret = (await page.getByTestId('totp-secret').textContent() ?? '').replace(/\s+/g, '');
    secrets.set(loginId, secret);
  } else secret = await secretOf(page.request, loginId);
  await page.getByLabel('認証アプリのコード').fill(totp(secret));
  await page.getByRole('button', { name: /^(登録する|確かめる)$/ }).click();
}

export async function loginPage(page: Page, loginId: string, password = PASSWORD, toList = true): Promise<void> {
  await page.goto('./');
  await page.getByLabel('ログイン ID').fill(loginId);
  await page.getByLabel('パスワード', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'ログイン' }).click();
  await totpPage(page, loginId);
  if (toList) await expect(page.getByRole('heading', { name: 'ホーム', exact: true })).toBeVisible();
}

export async function json<T>(res: Awaited<ReturnType<APIRequestContext['get']>>, status = 200): Promise<T> {
  const body = await res.text();
  expect(res.status(), body).toBe(status);
  return (body ? JSON.parse(body) : undefined) as T;
}

// 202 の処理が終わるまで待つ
export async function waitJob(api: APIRequestContext, res: Awaited<ReturnType<APIRequestContext['post']>>): Promise<JobView> {
  const { jobId } = await json<{ jobId: number }>(res, 202);
  // AI が作る処理は、プレビューのコンテナの起動を確かめるので長くかかる（FR-64）
  for (const until = Date.now() + 90_000; Date.now() < until;) {
    const j = await json<JobView>(await api.get(`api/jobs/${jobId}`));
    if (j.status !== 'running') return j;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('job timeout');
}
export async function done(api: APIRequestContext, res: Awaited<ReturnType<APIRequestContext['post']>>): Promise<JobView> {
  const j = await waitJob(api, res);
  expect(j.status, j.error ?? '').toBe('done');
  return j;
}

// 2. ですべての質問に答えた後に、段階「プロトタイプ企画書の作成」に進んで企画書を作る（B-129）
export async function makePlanningDocs(api: APIRequestContext, id: number): Promise<void> {
  await json(await api.post(`api/projects/${id}/interview/finish`));
  await done(api, await api.post(`api/projects/${id}/interview/planning-docs`));
}

// 3. でデザインシステムを選び、プロトタイプを作って、段階「プロトタイプの動作確認」を経て「プロトタイプの修正」に進む（B-131）
export async function makePrototype(api: APIRequestContext, id: number, designSystem = 'spindle'): Promise<void> {
  await json(await api.put(`api/projects/${id}/design-system`, { data: { designSystem } }));
  await done(api, await api.post(`api/projects/${id}/prototype`));
  await json(await api.post(`api/projects/${id}/prototype/next`));
  await json(await api.post(`api/projects/${id}/prototype/next`));
}

// 生成 AI の接続を保存する（名前の接続があれば直し、なければ作る。保存はバックエンドが確かめ直す。BR-26・B-170）。use で使う接続にする（B-109）
// 名前の既定は、接続先ごとに 1 つ（Anthropic は e2e/seed-ai.json の接続）
export const AI_NAME = { anthropic: 'Anthropic', foundry: 'Microsoft Foundry' } as const;
export async function saveAi(admin: APIRequestContext, provider: 'foundry' | 'anthropic', data: Record<string, unknown>, use = true, name: string = AI_NAME[provider]): Promise<AiSettingView> {
  const list = await json<AiSettingView[]>(await admin.get('api/admin/ai-settings'));
  const existing = list.find((s) => s.name === name);
  const body = { data: { ...data, provider, name, password: PASSWORD } }; // BR-33
  const s = existing ? await json<AiSettingView>(await admin.put(`api/admin/ai-settings/${existing.id}`, body)) : await json<AiSettingView>(await admin.post('api/admin/ai-settings', body), 201);
  if (use && !s.active) await json(await admin.post(`api/admin/ai-settings/${s.id}/activate`, { data: { password: PASSWORD } }));
  return s;
}
export const aiByName = async (admin: APIRequestContext, name: string) => (await json<AiSettingView[]>(await admin.get('api/admin/ai-settings'))).find((s) => s.name === name);
// 保存した後に API キーが使えなくなった（取り消された）ときの代わりに、ローカルの Secrets Manager の値を誤ったものにして、起動したときの確かめ直しを動かす（AC-77。B-170）
export async function breakAiKey(admin: APIRequestContext, id: number): Promise<void> {
  const file = path.join(TEST_DIR, 'secrets.local.json');
  const all = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, string>;
  all[`factory/ai/c${id}`] = 'bad-key-broken';
  fs.writeFileSync(file, JSON.stringify(all));
  await json(await admin.post('api/test/verify-all'));
}
// テストのはじめの設定（e2e/seed-ai.json と同じ。Anthropic を使う）
export const SAMPLE_AI = { model: 'claude-opus-5-5', apiKey: 'sample-key' };

export const project = (api: APIRequestContext, id: number) => api.get(`api/projects/${id}`).then((r) => json<ProjectView>(r));

export async function upload(api: APIRequestContext, id: number, kind: 'draft' | 'data', files: { name: string; buffer: Buffer; mimeType?: string }[]) {
  const form = new FormData();
  form.append('kind', kind);
  for (const f of files) form.append('files', new File([new Uint8Array(f.buffer)], f.name, { type: f.mimeType ?? 'application/octet-stream' }));
  return api.post(`api/projects/${id}/files`, { multipart: form });
}
export const sample = (name: string) => ({ name, buffer: fs.readFileSync(path.join(SAMPLE, name)) });

// テストの中で Excel を作る（exceljs は Playwright の読み込みと合わないので、別のプロセスで作る）
export function makeXlsx(rows: string[][], sheet = 'Sheet1'): Buffer {
  const script = `const E=require('exceljs');const wb=new E.Workbook();const ws=wb.addWorksheet(process.argv[1]);for(const r of JSON.parse(process.argv[2]))ws.addRow(r);wb.xlsx.writeBuffer().then(b=>process.stdout.write(Buffer.from(b).toString('base64')))`;
  return Buffer.from(execFileSync('node', ['-e', script, sheet, JSON.stringify(rows)], { encoding: 'utf8' }), 'base64');
}

export type Target = 1 | 2 | 3 | 4 | 5 | 'review' | 'test' | 'release' | 6;

// 1. の段階「アプリ原案・業務データ」に移る（「内容をチェックする ✓」はここでだけ押せる。BR-05。B-072・B-076・B-082）
export async function toCheckStage(api: APIRequestContext, id: number): Promise<void> {
  await json(await api.put(`api/projects/${id}/stage/current`, { data: { index: 1 } }));
}
// 1. のチェックの後、最後の段階「実行モード」に移る（手動で進めるとき。B-076・B-082。B-181 で「汎用的な機能」の後の 3）
export async function toLastStage1(api: APIRequestContext, id: number): Promise<void> {
  await json(await api.put(`api/projects/${id}/stage/current`, { data: { index: 3 } }));
}

// API でプロジェクトを目的のステップ・段階まで進める。着いたステップのはじめの説明は見せたことにする（画面のテストを説明のダイアログで止めないため。BR-31）
// smoke: 4. の段階「テスト項目」（スモークテストの節）の全文を、この文に直してから進める（BR-38。B-102・B-184）
// appAi: 1. で汎用的な機能の「生成 AI の利用」を選び、作ったアプリの生成 AI の接続をこの値で保存する（FR-141。B-194）
interface DriveOpts { failing?: number; folder?: string; smoke?: string; appAi?: Record<string, string> }
export async function driveTo(api: APIRequestContext, target: Target, opts: DriveOpts = {}): Promise<number> {
  const id = await drive(api, target, opts);
  await json(await api.post(`api/projects/${id}/intro`));
  return id;
}

// B-194 汎用的な機能で「生成 AI の利用」を選び、作ったアプリの生成 AI の接続を保存する（FR-141）
async function chooseAppAi(api: APIRequestContext, id: number, appAi: unknown): Promise<void> {
  await json(await api.put(`api/projects/${id}/features`, { data: { features: ['ai'] } }));
  await json(await api.put(`api/projects/${id}/app-ai`, { data: appAi }));
}

async function drive(api: APIRequestContext, target: Target, opts: { failing?: number; folder?: string; smoke?: string }): Promise<number> {
  const p = await json<ProjectView>(await api.post('api/projects'), 201);
  const id = p.id;
  await json(await api.patch(`api/projects/${id}`, { data: { folder: opts.folder ?? `app_p${id}`, appName: '備品管理アプリ' } })); // 公開する URL の名前は app-p{ID} になる（BR-34。B-097）
  await json(await upload(api, id, 'draft', [sample('アプリ原案_備品管理.md')]), 201);
  await json(await upload(api, id, 'data', [sample('備品台帳.csv'), sample('貸出記録.xlsx')]), 201);
  if ('appAi' in opts) {
    await chooseAppAi(api, id, opts.appAi);
  }
  await toCheckStage(api, id);
  if (target === 1) return id; // 1. は、チェックする段階「アプリ原案・業務データ」で返す（BR-05。B-076）
  await done(api, await api.post(`api/projects/${id}/check`));
  await toLastStage1(api, id);
  await json(await api.post(`api/projects/${id}/advance`));
  if (target === 2) return id;
  await done(api, await api.post(`api/projects/${id}/interview/density`, { data: { density: 'min' } }));
  await json(await api.post(`api/projects/${id}/interview/start`));
  for (;;) {
    const iv = await json<InterviewView>(await api.get(`api/projects/${id}/interview`));
    const q = iv.questions.find((x) => x.answer === null);
    if (!q) break;
    await json(await api.post(`api/projects/${id}/interview/answers`, { data: { questionId: q.id, choices: [q.options[0]], free: '' } }));
  }
  await makePlanningDocs(api, id);
  await json(await api.post(`api/projects/${id}/advance`));
  if (target === 3) return id;
  await makePrototype(api, id);
  await json(await api.post(`api/projects/${id}/advance`));
  if (target === 4) return id;
  await done(api, await api.post(`api/projects/${id}/specs`));
  const items = await json<ReviewItemView[]>(await api.get(`api/projects/${id}/reviews/specs`));
  const last = Math.max(...items.map((x) => x.group));
  if (opts.smoke) await json(await api.put(`api/projects/${id}/reviews/specs/${items.find((x) => x.group === last)?.idx}`, { data: { full: opts.smoke } }));
  await json(await api.put(`api/projects/${id}/reviews/specs/current`, { data: { index: last } })); // BR-06 最後の段階「テスト項目」まで進む（B-184）
  await json(await api.post(`api/projects/${id}/advance`));
  if (target === 5) return id;
  await done(api, await api.post(`api/projects/${id}/plan`));
  await buildApp(api, id);
  await json(await api.post(`api/projects/${id}/preview/opened`));
  await json(await api.post(`api/projects/${id}/stage`, { data: { next: 'fix' } })); // B-135 動作確認 → 修正 → レビュー
  await json(await api.post(`api/projects/${id}/stage`, { data: { next: 'review' } }));
  if (target === 'review') return id;
  await reviewAndTest(api, id, opts.failing ?? 0, 'test');
  if (target === 'test') return id;
  await reviewAndTest(api, id, opts.failing ?? 0, 'release');
  if (target === 'release') return id;
  await release(api, id);
  return id;
}

// B-135 実装計画を承認して（段階「アプリ作成」）、初版を作る（段階「動作確認」）
export async function buildApp(api: APIRequestContext, id: number) {
  await json(await api.post(`api/projects/${id}/plan/approve`));
  return done(api, await api.post(`api/projects/${id}/build`));
}

export async function reviewAndTest(api: APIRequestContext, id: number, failing: number, until: 'test' | 'release') {
  const p = await project(api, id);
  if (p.stageKey === 'review') {
    await done(api, await api.post(`api/projects/${id}/review`));
    await done(api, await api.post(`api/projects/${id}/findings/apply`, { data: { kind: 'review', actions: [] } }));
    await json(await api.post(`api/projects/${id}/stage`, { data: { next: 'test' } }));
  }
  if (until === 'test') return;
  await json(await api.post('api/test/fake', { data: { failingAfterFix: failing } }));
  await done(api, await api.post(`api/projects/${id}/tests/run`)); // B-121 テストはアプリの作成で作ってある
  await done(api, await api.post(`api/projects/${id}/findings/apply`, { data: { kind: 'test', actions: [] } }));
  await json(await api.post('api/test/fake', { data: { failingAfterFix: 0 } }));
  await json(await api.post(`api/projects/${id}/stage`, { data: { next: 'release' } }));
  await json(await api.put(`api/projects/${id}/release-checks`, { data: { reviewAck: true, testAck: true } })); // BR-42（B-138）
}

// B-039 デプロイして、公開した URL を開き、確かめてリリースする。公開する URL の名前は、driveTo のプロジェクト名 app_p{ID} から決まる app-p{ID}（BR-34。B-097）
export const publicNameOf = (id: number) => `app-p${id}`;
export async function deploy(api: APIRequestContext, id: number): Promise<ReleaseView> {
  await done(api, await api.post(`api/projects/${id}/releases`));
  return (await json<ReleaseView[]>(await api.get(`api/projects/${id}/releases`)))[0];
}
export async function release(api: APIRequestContext, id: number): Promise<ProjectView> {
  const rel = await deploy(api, id);
  await json(await api.post(`api/projects/${id}/releases/${rel.id}/opened`));
  await json(await api.put(`api/projects/${id}/releases/${rel.id}/check`, { data: { checked: true, acceptanceAck: true } }));
  return json<ProjectView>(await api.post(`api/projects/${id}/advance`));
}

// 6. で、バックログの 1 件を選び、段階「プロトタイプで確認」で「次へ」を押して計画を立てる（B-182）
export async function pickImprovement(api: APIRequestContext, id: number, no: string) {
  await json(await api.post(`api/projects/${id}/improvements`, { data: { backlogNo: no } }));
  const imp = (await project(api, id)).currentImprovement;
  if (!imp) throw new Error('no improvement');
  await done(api, await api.post(`api/projects/${id}/improvements/${imp.id}/plan`));
  return imp;
}
// 6. で、バックログの 1 件を選んで作り、確かめて、段階「修正」（次に進む段階を選ぶところ）まで進める（B-144）
export async function improve(api: APIRequestContext, id: number, no: string) {
  const imp = await pickImprovement(api, id, no);
  await done(api, await api.post(`api/projects/${id}/improvements/${imp.id}/approve`));
  await json(await api.post(`api/projects/${id}/preview/opened`));
  await json(await api.put(`api/projects/${id}/improvements/${imp.id}/check`, { data: { checked: true } }));
  await json(await api.post(`api/projects/${id}/stage`, { data: { next: 'fix' } }));
  return imp.id;
}

// B-162 CONNECT だけを受けるテストのプロキシ。宛先と Proxy-Authorization を記録し、通り道をそのままつなぐ
export function startProxy(): Promise<{ url: string; seen: { target: string; auth: string }[]; close: () => void }> {
  const seen: { target: string; auth: string }[] = [];
  const server = http.createServer((_req, res) => res.writeHead(405).end());
  server.on('connect', (req: http.IncomingMessage, socket: net.Socket, head: Buffer) => {
    seen.push({ target: req.url ?? '', auth: String(req.headers['proxy-authorization'] ?? '') });
    const [host, port] = (req.url ?? '').split(':');
    const up = net.connect(Number(port), host, () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      up.write(head);
      up.pipe(socket);
      socket.pipe(up);
    });
    up.on('error', () => socket.destroy());
    socket.on('error', () => up.destroy());
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    resolve({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen, close: () => server.close() });
  }));
}


export type { FindingView, ReviewItemView, BacklogView, ReleaseView };
