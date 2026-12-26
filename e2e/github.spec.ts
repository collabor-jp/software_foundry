import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { expect, request, test, type APIRequestContext } from '@playwright/test';
import type { GithubSettingView, ProjectView } from '../shared/types';
import { json, PASSWORD, sample, signIn, startProxy, TEST_DIR, toCheckStage, upload, waitJob } from './helpers';
import { NODE, TEST_NAMES, TSX_CLI, extraPort } from './ports';

// B-163・B-164・B-166 GitHub の API を、テストの中で起動する GitHub の API のモック（GITHUB_API_URL）に送るバックエンドで確かめる
// （INFRA_MODE=local でも、接続の確かめ・状態の確かめ・「内容のチェック」の前の確かめはモックに送る。リポジトリは data/remotes のまま）
test.describe.configure({ mode: 'serial' });

const DIR = path.join(TEST_DIR, 'github');
const PORT = extraPort(3995);
const UNREACHABLE = 'ソフトウェアファウンドリのサーバから接続先に届きません。ネットワークの担当に確かめてください';

// GitHub の API のモック: トークンが good-token なら Organization を返し、taken のリポジトリだけあることにする。届いた問い合わせを記録する
function startGithub(): Promise<{ url: string; seen: { path: string; auth: string }[]; taken: Set<string>; close: () => void }> {
  const seen: { path: string; auth: string }[] = [];
  const taken = new Set<string>();
  const server = http.createServer((req, res) => {
    const auth = String(req.headers.authorization ?? '');
    seen.push({ path: req.url ?? '', auth });
    const send = (status: number, body: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (!auth.includes('good-token')) return send(401, { message: 'Bad credentials' });
    const org = /^\/orgs\/([^/?]+)$/.exec(req.url ?? '');
    if (org) return send(200, { login: org[1] });
    const repo = /^\/repos\/([^/]+)\/([^/?]+)$/.exec(req.url ?? '');
    if (repo) return taken.has(repo[2]) ? send(200, { name: repo[2] }) : send(404, { message: 'Not Found' });
    send(404, { message: 'Not Found' });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    resolve({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen, taken, close: () => server.close() });
  }));
}
// CONNECT を 407 で断るテストのプロキシ（B-164）
function startRefusingProxy(): Promise<{ port: number; close: () => void }> {
  const server = http.createServer((_req, res) => res.writeHead(405).end());
  server.on('connect', (_req, socket) => socket.end('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n'));
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ port: (server.address() as AddressInfo).port, close: () => server.close() })));
}

let github: Awaited<ReturnType<typeof startGithub>>;
let backend: ChildProcess;
let admin: APIRequestContext;
let sato: APIRequestContext;

test.beforeAll(async () => {
  github = await startGithub();
  fs.rmSync(DIR, { recursive: true, force: true });
  const env = { ...process.env, DB_PATH: path.join(DIR, 'app.db'), WORK_DIR: DIR, PORT: String(PORT), AI_RELAY_PORT: String(extraPort(13995)), AI_PROVIDER: 'fake', INFRA_MODE: 'local', FAKE_DELAY_MS: '0',
    GITHUB_API_URL: github.url, ...TEST_NAMES };
  execFileSync(NODE, [TSX_CLI, 'src/seed.ts'], { cwd: path.resolve('backend'), env: { ...env, SEED_AI: path.resolve('e2e/seed-ai.json') }, stdio: 'ignore' });
  backend = spawn(NODE, [TSX_CLI, 'src/index.ts'], { cwd: path.resolve('backend'), env, stdio: 'ignore' });
  const base = `http://127.0.0.1:${PORT}/factory/`;
  for (const until = Date.now() + 30_000; ; await new Promise((r) => setTimeout(r, 300))) {
    try { if ((await fetch(`${base}api/health`)).ok) break; } catch { /* まだ起動していない */ }
    if (Date.now() > until) throw new Error('バックエンドが起動しません');
  }
  admin = await request.newContext({ baseURL: base });
  await signIn(admin, 'yamamoto');
  sato = await request.newContext({ baseURL: base });
  await signIn(sato, 'sato');
});
test.afterAll(() => {
  backend?.kill();
  github?.close();
});

const saveGithub = (data: Record<string, unknown>) => admin.put('api/admin/github', { data: { enabled: true, org: 'example-corp', password: PASSWORD, ...data } });
const testGithub = (data: Record<string, unknown> = {}) => admin.post('api/admin/github/test', { data: { enabled: true, org: 'example-corp', password: PASSWORD, ...data } })
  .then((r) => json<{ ok: boolean; message: string }>(r));
const saveProxy = (data: Record<string, unknown>) => admin.put('api/admin/proxy', { data: { password: PASSWORD, ...data } });

// 1. の段階「アプリ原案・業務データ」まで進めたプロジェクト
async function newProject(): Promise<number> {
  const p = await json<ProjectView>(await sato.post('api/projects'), 201);
  await json(await sato.patch(`api/projects/${p.id}`, { data: { folder: `gh_p${p.id}`, appName: '備品管理アプリ' } }));
  await json(await upload(sato, p.id, 'draft', [sample('アプリ原案_備品管理.md')]), 201);
  await json(await upload(sato, p.id, 'data', [sample('備品台帳.csv')]), 201);
  await toCheckStage(sato, p.id);
  return p.id;
}
const estimates = async () => (await json<{ kind: string }[]>(await admin.get('api/test/fake/calls'))).filter((c) => c.kind === 'estimate').length;

test('AC-262 GitHub の API がトークンを断ると、GitHub の状態に「GitHub に接続できません」の理由が入り、接続できるトークンに直して保存すると消える', async () => {
  const bad = await json<GithubSettingView>(await saveGithub({ token: 'bad-token' }));
  expect(bad.problem).toBe('GitHub が 401 を返しました');
  expect((await json<GithubSettingView>(await admin.get('api/admin/github'))).problem).toBe('GitHub が 401 を返しました');
  const good = await json<GithubSettingView>(await saveGithub({ token: 'good-token' }));
  expect(good.problem).toBeNull();
  // 使わないにすると、確かめない
  const off = await json<GithubSettingView>(await saveGithub({ enabled: false, token: 'bad-token' }));
  expect(off.problem).toBeNull();
  await json(await saveGithub({ token: 'good-token' }));
});

test('AC-263 GitHub に接続できないとき、同じ名前のリポジトリがあるとき、「内容のチェック」は AI を呼ばずに MSG-E57 と理由で失敗し、チェック済みにならない', async () => {
  await json(await saveGithub({ token: 'good-token' }));
  const id = await newProject();
  const before = await estimates();
  // 同じ名前のリポジトリが Organization にある
  github.taken.add(`gh_p${id}`);
  const taken = await waitJob(sato, await sato.post(`api/projects/${id}/check`));
  expect(taken.status).toBe('failed');
  expect(taken.error).toBe(`GitHub に接続できないため、内容のチェックを始めませんでした。管理者に、システム管理の「GitHub」を確かめるよう頼んでください。（同じ名前のリポジトリ（example-corp/gh_p${id}）が GitHub にあります）`);
  github.taken.delete(`gh_p${id}`);
  // トークンが断られる
  await json(await saveGithub({ token: 'bad-token' }));
  const denied = await waitJob(sato, await sato.post(`api/projects/${id}/check`));
  expect(denied.status).toBe('failed');
  expect(denied.error).toContain('GitHub に接続できないため、内容のチェックを始めませんでした。');
  expect(denied.error).toContain('GitHub が 401 を返しました');
  expect(await estimates()).toBe(before); // AI を呼んでいない
  expect((await json<ProjectView>(await sato.get(`api/projects/${id}`))).checked).toBe(false);
  // 直すとチェックできる
  await json(await saveGithub({ token: 'good-token' }));
  const ok = await waitJob(sato, await sato.post(`api/projects/${id}/check`));
  expect(ok.status, ok.error ?? '').toBe('done');
  expect(await estimates()).toBe(before + 1);
});

test('AC-264 「プロキシを通す」を付けると、GitHub の接続の確かめと状態の確かめがプロキシへの CONNECT（Proxy-Authorization 付き）を通り、外すと直接届く', async () => {
  const proxy = await startProxy();
  try {
    const p = new URL(proxy.url);
    await json(await saveProxy({ host: p.hostname, port: Number(p.port), useAuth: true, username: 'svc-264', proxyPassword: 'proxy-pass-264' }));
    const target = new URL(github.url).host;
    const auth = `Basic ${Buffer.from('svc-264:proxy-pass-264').toString('base64')}`;
    // 保存すると状態を確かめ直す（プロキシを通す）
    const saved = await json<GithubSettingView>(await saveGithub({ token: 'good-token', useProxy: true }));
    expect([saved.useProxy, saved.problem]).toEqual([true, null]);
    expect(proxy.seen.at(-1)).toEqual({ target, auth });
    const n = proxy.seen.length;
    expect(await testGithub({ useProxy: true })).toEqual({ ok: true, message: '接続できました。' });
    expect(proxy.seen.length).toBe(n + 1);
    expect(proxy.seen.at(-1)).toEqual({ target, auth });
    // 外すと直接届く（プロキシを通らない）
    await json(await saveGithub({ token: 'good-token', useProxy: false }));
    expect(await testGithub({ useProxy: false })).toEqual({ ok: true, message: '接続できました。' });
    expect(proxy.seen.length).toBe(n + 1);
    // プロキシを保存していなければ、「プロキシを通す」を付けても通さない
    await json(await saveProxy({ host: '' }));
    expect((await json<GithubSettingView>(await saveGithub({ token: 'good-token', useProxy: true }))).useProxy).toBe(false);
  } finally {
    proxy.close();
  }
});

test('AC-265 届かないときは、名前を引けない・接続を断られた・プロキシが断った（407）で違う理由が出て、どれにも「ソフトウェアファウンドリのサーバから接続先に届きません」が続き、「fetch failed」だけでは出ない', async () => {
  const refusing = await startRefusingProxy();
  const closed = await startRefusingProxy(); // 番号だけ取って閉じる（接続を断られる）
  closed.close();
  try {
    const cases: [Record<string, unknown>, string][] = [
      [{ host: 'nonexistent.invalid', port: 8080 }, '接続先の名前を引けません（nonexistent.invalid）'],
      [{ host: '127.0.0.1', port: closed.port }, `接続を断られました（127.0.0.1:${closed.port}）`],
      [{ host: '127.0.0.1', port: refusing.port }, 'プロキシが接続を断りました（HTTP 407。プロキシの認証を確かめてください）'],
    ];
    for (const [proxy, reason] of cases) {
      await json(await saveProxy(proxy));
      const r = await testGithub({ useProxy: true });
      expect(r.ok).toBe(false);
      expect(r.message).toBe(`接続できませんでした。（${reason}。${UNREACHABLE}）`);
      expect(r.message).not.toContain('fetch failed');
    }
  } finally {
    await json(await saveProxy({ host: '' }));
    refusing.close();
  }
});
