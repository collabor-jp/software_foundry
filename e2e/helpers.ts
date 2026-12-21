import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { expect, request, type APIRequestContext, type Page } from '@playwright/test';
import type { FindingView, JobView, ProjectView, ReviewItemView, InterviewView, BacklogView, ReleaseView } from '../shared/types';

import { APP_PORT_BASE, FRONTEND_PORT } from './ports';

export const BASE = `http://localhost:${FRONTEND_PORT}/factory/`; // B-056 ファクトリーは /factory の下で動く
// 公開中のアプリのホストの番号（B-039・B-077）
export const appPort = (projectId: number) => APP_PORT_BASE + projectId;
export const PASSWORD = 'sample-pass-1234';
export const SAMPLE = path.resolve('data/sample');
export const TEST_DIR = path.resolve('data/test');

let seq = 0;
export const uniq = (prefix: string) => `${prefix}_${Date.now().toString(36)}${seq++}`;

export async function login(loginId: string, password = PASSWORD): Promise<APIRequestContext> {
  const ctx = await request.newContext({ baseURL: BASE });
  const res = await ctx.post('api/auth/login', { data: { loginId, password } });
  expect(res.status(), await res.text()).toBe(200);
  return ctx;
}

export async function loginPage(page: Page, loginId: string, password = PASSWORD, toList = true): Promise<void> {
  await page.goto('./');
  await page.getByLabel('ログイン ID').fill(loginId);
  await page.getByLabel('パスワード', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'ログイン' }).click();
  if (toList) await expect(page.getByRole('heading', { name: 'プロジェクト', exact: true })).toBeVisible();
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

// 2. ですべての質問に答えた後に、段階「企画書の作成」に進んで企画書を作る（B-129）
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

// 生成 AI の設定を保存し、続けて接続を確かめる（保存すると「未確認」に戻るため。BR-26）。use で使うプロバイダーにする（B-109）
export async function saveAi(admin: APIRequestContext, provider: 'foundry' | 'anthropic', data: Record<string, string>, use = true): Promise<void> {
  await json(await admin.put(`api/admin/ai-settings/${provider}`, { data: { ...data, password: PASSWORD } })); // BR-33
  const r = await json<{ ok: boolean }>(await admin.post(`api/admin/ai-settings/${provider}/test`, { data: { ...data, apiKey: undefined, password: PASSWORD } }));
  if (!r.ok) throw new Error('接続を確かめられませんでした');
  if (use) await json(await admin.post(`api/admin/ai-settings/${provider}/activate`, { data: { password: PASSWORD } }));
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
// 1. のチェックの後、最後の段階「実行モード」に移る（手動で進めるとき。B-076・B-082）
export async function toLastStage1(api: APIRequestContext, id: number): Promise<void> {
  await json(await api.put(`api/projects/${id}/stage/current`, { data: { index: 2 } }));
}

// API でプロジェクトを目的のステップ・段階まで進める。着いたステップのはじめの説明は見せたことにする（画面のテストを説明のダイアログで止めないため。BR-31）
// smoke: 4. の内容「テスト項目」（4 つ目）の全文を、この文に直してから進める（BR-38。B-102）
export async function driveTo(api: APIRequestContext, target: Target, opts: { failing?: number; folder?: string; smoke?: string } = {}): Promise<number> {
  const id = await drive(api, target, opts);
  await json(await api.post(`api/projects/${id}/intro`));
  return id;
}

async function drive(api: APIRequestContext, target: Target, opts: { failing?: number; folder?: string; smoke?: string }): Promise<number> {
  const p = await json<ProjectView>(await api.post('api/projects'), 201);
  const id = p.id;
  await json(await api.patch(`api/projects/${id}`, { data: { folder: opts.folder ?? `app_p${id}`, appName: '備品管理アプリ' } })); // 公開する URL の名前は app-p{ID} になる（BR-34。B-097）
  await json(await upload(api, id, 'draft', [sample('アプリ原案_備品管理.md')]), 201);
  await json(await upload(api, id, 'data', [sample('備品台帳.csv'), sample('貸出記録.xlsx')]), 201);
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
  if (opts.smoke) await json(await api.put(`api/projects/${id}/reviews/specs/3`, { data: { full: opts.smoke } }));
  const items = await json<unknown[]>(await api.get(`api/projects/${id}/reviews/specs`));
  await json(await api.put(`api/projects/${id}/reviews/specs/current`, { data: { index: items.length - 1 } })); // BR-06 最後の内容まで進む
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

// 6. で、バックログの 1 件を選んで作り、確かめるところまで進める
export async function improve(api: APIRequestContext, id: number, no: string) {
  await done(api, await api.post(`api/projects/${id}/improvements`, { data: { backlogNo: no } }));
  const imp = (await project(api, id)).currentImprovement;
  if (!imp) throw new Error('no improvement');
  await done(api, await api.post(`api/projects/${id}/improvements/${imp.id}/approve`));
  await json(await api.post(`api/projects/${id}/preview/opened`));
  await json(await api.put(`api/projects/${id}/improvements/${imp.id}/check`, { data: { checked: true } }));
  return imp.id;
}

export type { FindingView, ReviewItemView, BacklogView, ReleaseView };
