import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { expect, request, test, type APIRequestContext } from '@playwright/test';
import type { AddressInfo } from 'node:net';
import { driveTo, json, PASSWORD, saveAi, waitJob } from './helpers';
import { CONTAINER_PREFIX, TEST_NAMES } from './ports';

// B-063 AI（Claude Agent SDK の CLI）を隔離のコンテナで動かす経路を、本物の AI の経路（AI_PROVIDER=real）のバックエンドで確かめる
// 中継の送り先は Messages API のモック（AI_UPSTREAM_URL）。REAL_AI_API_KEY があるときだけ、@real-ai で本物の Anthropic に送る
// 要るもの: Docker・factory-sandbox のイメージ（SDK の CLI 入り）とネットワーク（infra/README.md）
test.describe.configure({ mode: 'serial', timeout: 180_000 });

const KEY = 'sample-key'; // e2e/seed-ai.json の架空の API キー
const PORT = 3011;
const RELAY_PORT = 3012;
const DIR = path.resolve('data/test-ai');

const MOCK_MODELS = ['claude-mock-a', 'claude-mock-b'];
const MOCK_DEPLOYMENTS = ['claude-dep-a', 'claude-dep-b'];

interface Seen { path: string; apiKey: string; azureKey: string; body: { model?: string; stream?: boolean; tools?: { name?: string; function?: { name: string } }[]; messages?: { role: string; content: unknown }[] } }

// 決まった応答を返す Messages API のモック。道具に Bash があり、まだ道具の結果がなければ Bash を使わせ、あれば結果の JSON を返す
// B-159 /openai/deployments/…/chat/completions は、同じ決まりで答える chat.completions（Azure OpenAI の形）のモック
function startMock(command: string): Promise<{ url: string; seen: Seen[]; close: () => void }> {
  const seen: Seen[] = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) as Seen['body'] : {};
      seen.push({ path: req.url ?? '', apiKey: String(req.headers['x-api-key'] ?? ''), azureKey: String(req.headers['api-key'] ?? ''), body });
      if ((req.url ?? '').startsWith('/openai/deployments/')) {
        const answered = (body.messages ?? []).some((m) => m.role === 'tool');
        const useBash = !answered && (body.tools ?? []).some((t) => t.function?.name === 'Bash');
        const message = useBash
          ? { role: 'assistant', content: null, tool_calls: [{ id: 'call_01', type: 'function', function: { name: 'Bash', arguments: JSON.stringify({ command }) } }] }
          : { role: 'assistant', content: '```json\n{"unknowns":3}\n```' };
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: 'chatcmpl-01', object: 'chat.completion', model: 'mock',
          choices: [{ index: 0, message, finish_reason: useBash ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
        return;
      }
      // B-170 Azure OpenAI の形のデプロイの一覧（Microsoft Foundry の接続を確かめるときに取る）
      if (req.method === 'GET' && (req.url ?? '').startsWith('/openai/deployments?')) {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ object: 'list', data: MOCK_DEPLOYMENTS.map((id) => ({ object: 'deployment', id, model: 'claude', status: 'succeeded' })) }));
        return;
      }
      // B-087 Models API（接続できたときにモデルの一覧を取る）
      if (req.method === 'GET' && (req.url ?? '').startsWith('/v1/models')) {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: MOCK_MODELS.map((id) => ({ type: 'model', id, display_name: id, created_at: '2026-01-01T00:00:00Z' })), has_more: false, first_id: MOCK_MODELS[0], last_id: MOCK_MODELS.at(-1) }));
        return;
      }
      const hasResult = (body.messages ?? []).some((m) => Array.isArray(m.content) && (m.content as { type: string }[]).some((c) => c.type === 'tool_result'));
      const useBash = !hasResult && (body.tools ?? []).some((t) => t.name === 'Bash');
      const block = useBash ? { type: 'tool_use', id: 'toolu_01', name: 'Bash', input: { command } } : { type: 'text', text: '```json\n{"unknowns":3}\n```' };
      const stop = useBash ? 'tool_use' : 'end_turn';
      const message = { id: 'msg_01', type: 'message', role: 'assistant', model: 'mock', content: [] as unknown[], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
      if (!body.stream) {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ...message, content: [block], stop_reason: stop }));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const ev = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      ev('message_start', { message });
      if (block.type === 'tool_use') {
        ev('content_block_start', { index: 0, content_block: { ...block, input: {} } });
        ev('content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } });
      } else {
        ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
        ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: block.text } });
      }
      ev('content_block_stop', { index: 0 });
      ev('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1 } });
      ev('message_stop', {});
      res.end();
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    resolve({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen, close: () => server.close() });
  }));
}

// B-162 CONNECT だけを受けるテストのプロキシ。宛先と Proxy-Authorization を記録し、通り道をそのままつなぐ
function startProxy(): Promise<{ url: string; seen: { target: string; auth: string }[]; close: () => void }> {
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

// 本物の AI の経路のバックエンドを、一時のデータベースで起動する
async function startBackend(env: Record<string, string>): Promise<ChildProcess> {
  fs.rmSync(DIR, { recursive: true, force: true });
  const base = { ...process.env, DB_PATH: '../data/test-ai/app.db', WORK_DIR: '../data/test-ai', AI_PROVIDER: 'real', INFRA_MODE: 'local', ...TEST_NAMES, PORT: String(PORT), AI_RELAY_PORT: String(RELAY_PORT), ...env };
  execFileSync('npx', ['tsx', 'src/seed.ts'], { cwd: path.resolve('backend'), env: { ...base, SEED_AI: path.resolve('e2e/seed-ai.json') }, stdio: 'ignore' });
  const child = spawn('npx', ['tsx', 'src/index.ts'], { cwd: path.resolve('backend'), env: base, stdio: 'ignore' });
  for (const until = Date.now() + 30_000; Date.now() < until; await new Promise((r) => setTimeout(r, 300))) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/factory/api/health`)).ok) break; } catch { /* まだ */ }
  }
  // 中継が待ち受けるまで待つ（起動の後に Docker に聞いてから待ち受ける）
  await new Promise((r) => setTimeout(r, 1500));
  return child;
}

async function loginAt(loginId: string): Promise<APIRequestContext> {
  const ctx = await request.newContext({ baseURL: `http://127.0.0.1:${PORT}/factory/` });
  await json(await ctx.post('api/auth/login', { data: { loginId, password: PASSWORD } }));
  return ctx;
}

// 中継の宛先（Docker Desktop は 127.0.0.1、Linux の Docker は隔離のネットワークの出入り口）
function relayHost(): string {
  const os = execFileSync('docker', ['info', '-f', '{{.OperatingSystem}}'], { encoding: 'utf8' });
  if (/Docker Desktop/i.test(os)) return '127.0.0.1';
  return execFileSync('docker', ['network', 'inspect', 'factory-sandbox', '-f', '{{range .IPAM.Config}}{{.Gateway}} {{end}}'], { encoding: 'utf8' }).trim().split(/\s+/)[0];
}

// 処理のあいだに AI のコンテナの環境変数を読む（API キーが入っていないことを確かめる）
async function containerEnv(projectId: number, until: Promise<unknown>): Promise<string> {
  let env = '';
  let finished = false;
  void until.finally(() => { finished = true; });
  while (!finished && !env) {
    try { env = execFileSync('docker', ['inspect', '-f', '{{json .Config.Env}}', `${CONTAINER_PREFIX}-ai-p${projectId}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { /* まだ */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  return env;
}

const toolResults = (seen: Seen[]) => seen.flatMap((s) => (s.body.messages ?? []).flatMap((m) => Array.isArray(m.content)
  ? (m.content as { type: string; content?: unknown }[]).filter((c) => c.type === 'tool_result').map((c) => JSON.stringify(c.content)) : [])).join('\n');

test.describe('Messages API のモック', () => {
  let backend: ChildProcess;
  let mock: Awaited<ReturnType<typeof startMock>>;
  const dbPath = path.join(DIR, 'app.db');

  test.beforeAll(async () => {
    // B-168 作業場所に書けるか・.git/ に書けないか・git が読めるかも調べる（AC-234）
    mock = await startMock(`pwd; ls -R /work/data; env; ls ${dbPath} 2>&1; ls /work/.. 2>&1; mkdir -p /work/docs/w221 && echo x > /work/docs/w221/a.txt && echo W221_WROTE; touch /work/.git/g221 2>/dev/null && echo G221_WROTE; git -C /work log --oneline -1 >/dev/null 2>&1 && echo GIT221_READ`);
    backend = await startBackend({ AI_UPSTREAM_URL: mock.url });
  });
  test.afterAll(() => { backend?.kill(); mock?.close(); });

  test('AC-131 AI の Bash は隔離のコンテナで動き、コンテナに API キーがなく、中継がキーを付ける', async () => {
    const api = await loginAt('sato');
    const id = await driveTo(api, 1);
    const job = waitJob(api, await api.post(`api/projects/${id}/check`));
    const env = await containerEnv(id, job);
    const j = await job;
    expect(j.status, j.error ?? '').toBe('done');
    // コンテナの環境変数には中継の URL とトークンだけがあり、API キーはない
    expect(env).toContain('ANTHROPIC_BASE_URL=');
    expect(env).not.toContain(KEY);
    // Bash の結果: 作業場所のファイルが /work に見え、ソフトウェアファウンドリのデータベースと作業場所の外は見えない
    const out = toolResults(mock.seen);
    expect(out).toContain('/work');
    expect(out).toContain('備品台帳.csv');
    expect(out).toContain('No such file');
    expect(out).toContain('ANTHROPIC_BASE_URL');
    expect(out).not.toContain(KEY);
    // AI の問い合わせは中継を通り、設定の API キーが付いてモックに届いた
    const viaRelay = mock.seen.filter((s) => (s.body.tools ?? []).some((t) => t.name === 'Bash'));
    expect(viaRelay.length).toBeGreaterThan(0);
    for (const s of viaRelay) expect(s.apiKey).toBe(KEY);
    // 結果の JSON がソフトウェアファウンドリに届いた
    expect(JSON.parse(fs.readFileSync(path.join(DIR, 'workspaces', `p${id}`, '.factory/estimate.json'), 'utf8')).unknowns).toBe(3);
  });

  test('AC-234 ソフトウェアファウンドリを root で動かす Linux の Docker でも、AI が作業場所に書け、.git/ には書けず、git は読める', async () => {
    // Docker Desktop はファイルの持ち主を見ないので、AWS の環境と同じ Linux の Docker で root のときだけ確かめられる（docs/implementation.md「テストの方針」）
    test.skip(!(process.platform === 'linux' && process.getuid?.() === 0), 'Linux の Docker でソフトウェアファウンドリを root で動かすときだけ');
    const out = toolResults(mock.seen); // AC-131 の「内容をチェックする」で AI が流した Bash の結果
    expect(out).toContain('W221_WROTE');
    expect(out).not.toContain('G221_WROTE');
    expect(out).toContain('GIT221_READ');
    const ws = fs.readdirSync(path.join(DIR, 'workspaces')).map((d) => path.join(DIR, 'workspaces', d)).find((d) => fs.existsSync(path.join(d, 'docs/w221/a.txt')));
    expect(ws).toBeTruthy();
    expect(fs.existsSync(path.join(ws as string, '.git/g221'))).toBe(false);
  });

  test('AC-135 AI は作業場所の CLAUDE.md とスターターキットのスキルを読む', async () => {
    // AC-131 の「内容をチェックする」でモックが受けた問い合わせ（システムプロンプト・道具・会話）
    const sent = mock.seen.filter((s) => (s.body.tools ?? []).some((t) => t.name === 'Bash')).map((s) => JSON.stringify(s.body)).join('\n');
    expect(sent).toContain('備品管理アプリ（0→1 のフェーズ: プロトタイピング）');
    expect(sent).toContain('planning-interview');
  });

  test('AC-132 処理が動いていないときと違うトークンは 401、ほかのパスは 404 で、AI サービスに送らない', async () => {
    const relay = `http://${relayHost()}:${RELAY_PORT}`;
    const before = mock.seen.length;
    const post = (p: string, key: string) => fetch(`${relay}${p}`, { method: 'POST', headers: { 'x-api-key': key, 'content-type': 'application/json' }, body: '{"model":"m","max_tokens":1,"messages":[]}' });
    expect((await post('/v1/messages', 'wrong-token')).status).toBe(401);
    expect((await post('/v1/messages', KEY)).status).toBe(401);
    expect((await post('/v1/models', 'wrong-token')).status).toBe(404);
    expect((await fetch(`${relay}/v1/messages`)).status).toBe(404);
    expect(mock.seen.length).toBe(before);
  });

  test('AC-151 Anthropic で接続できると、Models API で取ったモデルの一覧が返る', async () => {
    const admin = await loginAt('yamamoto');
    const r = await json<{ ok: boolean; models?: string[] }>(await admin.post('api/admin/ai-settings/test', { data: { id: 1, model: 'claude-opus-5-5', password: PASSWORD } }));
    expect(r.ok).toBe(true);
    expect(r.models).toEqual(MOCK_MODELS);
    expect(mock.seen.some((x) => x.path.startsWith('/v1/models') && x.apiKey === KEY)).toBe(true);
  });

  test('AC-227 Microsoft Foundry では、中継が chat.completions の形に変えて使うデプロイと API バージョンで送り、道具の呼び出しが隔離のコンテナで動いて結果が届く', async () => {
    const admin = await loginAt('yamamoto');
    const foundryKey = 'foundry-key-214';
    try {
      await saveAi(admin, 'foundry', { endpoint: 'https://gateway.example.com', apiVersion: '2024-02-01', deployments: 'claude-dep-a,claude-dep-b', model: 'claude-dep-b', apiKey: foundryKey });
      const before = mock.seen.length;
      const api = await loginAt('sato');
      const id = await driveTo(api, 1);
      const job = waitJob(api, await api.post(`api/projects/${id}/check`));
      const env = await containerEnv(id, job);
      const j = await job;
      expect(j.status, j.error ?? '').toBe('done');
      expect(env).not.toContain(foundryKey);
      const sent = mock.seen.slice(before);
      // Messages API の口には送らず、chat.completions の口に、設定の API キーを api-key の見出しで付けて送った
      expect(sent.filter((s) => s.path.startsWith('/v1/'))).toEqual([]);
      const chats = sent.filter((s) => (s.body.tools ?? []).some((t) => t.function?.name === 'Bash'));
      expect(chats.length).toBeGreaterThan(1);
      for (const s of chats) {
        expect(s.path).toBe('/openai/deployments/claude-dep-b/chat/completions?api-version=2024-02-01');
        expect(s.azureKey).toBe(foundryKey);
        expect(s.body.stream).toBeUndefined();
      }
      // Bash の結果が tool のメッセージで返り、結果の JSON がソフトウェアファウンドリに届いた
      const toolOut = chats.flatMap((s) => (s.body.messages ?? []).filter((m) => m.role === 'tool').map((m) => String(m.content))).join('\n');
      expect(toolOut).toContain('/work');
      expect(toolOut).toContain('備品台帳.csv');
      expect(JSON.parse(fs.readFileSync(path.join(DIR, 'workspaces', `p${id}`, '.factory/estimate.json'), 'utf8')).unknowns).toBe(3);
    } finally {
      await saveAi(admin, 'anthropic', { model: 'claude-opus-5-5', apiKey: KEY });
    }
  });

  test('AC-241 Microsoft Foundry の接続方式を「Anthropic の形」にすると、接続の確認も中継も、形を変えずに /v1/messages に、x-api-key と api-key に API キーを付け、モデルを使うデプロイにして送る', async () => {
    const admin = await loginAt('yamamoto');
    const foundryKey = 'foundry-key-228';
    try {
      const before = mock.seen.length;
      const r = await json<{ ok: boolean; models?: string[]; model?: string }>(await admin.post('api/admin/ai-settings/test', {
        data: { provider: 'foundry', apiFormat: 'anthropic', endpoint: 'https://gateway.example.com/proxyanthropic', model: '', apiKey: foundryKey, password: PASSWORD } }));
      expect(r).toMatchObject({ ok: true, models: MOCK_MODELS, model: MOCK_MODELS[0] }); // デプロイ名の一覧は /v1/models から取る
      const tested = mock.seen.slice(before);
      expect(tested.map((s) => s.path)).toEqual(['/v1/models?limit=1000', '/v1/messages']);
      for (const s of tested) expect([s.apiKey, s.azureKey]).toEqual([foundryKey, foundryKey]);
      const saved = await saveAi(admin, 'foundry', { apiFormat: 'anthropic', endpoint: 'https://gateway.example.com/proxyanthropic', apiVersion: '2024-02-01', model: 'claude-mock-b', apiKey: foundryKey });
      expect(saved).toMatchObject({ apiFormat: 'anthropic', apiVersion: null, model: 'claude-mock-b' });
      const from = mock.seen.length;
      const api = await loginAt('sato');
      const id = await driveTo(api, 1);
      const job = waitJob(api, await api.post(`api/projects/${id}/check`));
      const env = await containerEnv(id, job);
      const j = await job;
      expect(j.status, j.error ?? '').toBe('done');
      expect(env).not.toContain(foundryKey);
      const sent = mock.seen.slice(from).filter((s) => s.path.startsWith('/v1/messages'));
      expect(sent.length).toBeGreaterThan(1);
      expect(mock.seen.slice(from).filter((s) => s.path.startsWith('/openai/'))).toEqual([]);
      for (const s of sent) expect([s.apiKey, s.azureKey, s.body.model]).toEqual([foundryKey, foundryKey, 'claude-mock-b']);
      expect(JSON.parse(fs.readFileSync(path.join(DIR, 'workspaces', `p${id}`, '.factory/estimate.json'), 'utf8')).unknowns).toBe(3);
    } finally {
      await saveAi(admin, 'anthropic', { model: 'claude-opus-5-5', apiKey: KEY });
    }
  });

  test('AC-229 「プロキシを通す」を付けた接続は、接続を確かめるのも中継も、プロキシへの CONNECT（Proxy-Authorization 付き）を通り、外すと直接届く', async () => {
    const proxy = await startProxy();
    const admin = await loginAt('yamamoto');
    const target = new URL(mock.url).host;
    const auth = `Basic ${Buffer.from('svc-216:proxy-pass-216').toString('base64')}`;
    const p = new URL(proxy.url);
    try {
      await json(await admin.put('api/admin/proxy', { data: { host: p.hostname, port: Number(p.port), useAuth: true, username: 'svc-216', proxyPassword: 'proxy-pass-216', password: PASSWORD } }));
      // Microsoft Foundry の「接続を確かめる」（ウィザードで「プロキシを通す」を付けた。B-170）
      const r = await json<{ ok: boolean }>(await admin.post('api/admin/ai-settings/test', {
        data: { provider: 'foundry', endpoint: 'https://gateway.example.com', deployments: 'claude-dep-a', model: 'claude-dep-a', apiKey: 'k-216', useProxy: true, password: PASSWORD } }));
      expect(r.ok).toBe(true);
      expect(proxy.seen.length).toBeGreaterThan(0); // デプロイの一覧と短い問い合わせ（B-170）
      for (const s of proxy.seen) expect(s).toEqual({ target, auth });
      // Anthropic の中継（AI の作業）。「プロキシを通す」を付けて保存し直す（保存も確かめるのでプロキシを通る）
      await saveAi(admin, 'anthropic', { model: 'claude-opus-5-5', apiKey: KEY, useProxy: true });
      const before = proxy.seen.length;
      const api = await loginAt('sato');
      const id = await driveTo(api, 1);
      const j = await waitJob(api, await api.post(`api/projects/${id}/check`));
      expect(j.status, j.error ?? '').toBe('done');
      expect(proxy.seen.length).toBeGreaterThan(before);
      for (const s of proxy.seen) expect(s).toEqual({ target, auth });
      // 「プロキシを通す」を外すと直接届く
      const n = proxy.seen.length;
      const seenBefore = mock.seen.length;
      await saveAi(admin, 'anthropic', { model: 'claude-opus-5-5', apiKey: KEY, useProxy: false });
      expect(mock.seen.length).toBeGreaterThan(seenBefore);
      expect(proxy.seen.length).toBe(n);
    } finally {
      await json(await admin.put('api/admin/proxy', { data: { host: '', password: PASSWORD } }));
      await saveAi(admin, 'anthropic', { model: 'claude-opus-5-5', apiKey: KEY, useProxy: false });
      proxy.close();
    }
  });

  test('AC-228・AC-240 Microsoft Foundry でデプロイ名を入れずに確かめると、デプロイの一覧の API から一覧を取り、先頭のデプロイに、API バージョンが空なら api-version=2024-10-21 で問い合わせる', async () => {
    const admin = await loginAt('yamamoto');
    const before = mock.seen.length;
    const r = await json<{ ok: boolean; models?: string[]; model?: string }>(await admin.post('api/admin/ai-settings/test', {
      data: { provider: 'foundry', endpoint: 'https://gateway.example.com', apiVersion: '', model: '', apiKey: 'k-215', password: PASSWORD } }));
    expect(r).toMatchObject({ ok: true, models: MOCK_DEPLOYMENTS, model: 'claude-dep-a' });
    const sent = mock.seen.slice(before);
    expect(sent.map((s) => s.path)).toEqual(['/openai/deployments?api-version=2022-12-01', '/openai/deployments/claude-dep-a/chat/completions?api-version=2024-10-21']);
    for (const s of sent) expect(s.azureKey).toBe('k-215');
  });
});

test('AC-149 中継のポートをほかのプロセスが使っていると、理由を出して起動しない', async () => {
  // 残っていた前のバックエンドの代わりに、中継のポートで待ち受けておく
  const other = http.createServer((_req, res) => res.end());
  await new Promise<void>((r) => other.listen(RELAY_PORT, relayHost(), r));
  try {
    fs.rmSync(DIR, { recursive: true, force: true });
    const env = { ...process.env, DB_PATH: '../data/test-ai/app.db', WORK_DIR: '../data/test-ai', AI_PROVIDER: 'real', INFRA_MODE: 'local', ...TEST_NAMES, PORT: String(PORT), AI_RELAY_PORT: String(RELAY_PORT) };
    const child = spawn('npx', ['tsx', 'src/index.ts'], { cwd: path.resolve('backend'), env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout?.on('data', (d) => { out += d; });
    child.stderr?.on('data', (d) => { out += d; });
    const code = await new Promise<number | null>((r) => {
      const timer = setTimeout(() => { child.kill(); r(null); }, 30_000);
      child.on('exit', (c) => { clearTimeout(timer); r(c); });
    });
    expect(code, out).toBe(1);
    expect(out).toContain(`起動できません: AI の中継のポート ${RELAY_PORT} で待ち受けられません`);
  } finally {
    other.close();
  }
});

// 本物の AI（料金がかかる）。REAL_AI_API_KEY=… npx playwright test --grep @real-ai のときだけ流す（docs/implementation.md「テストの方針」）
test.describe('本物の AI @real-ai', () => {
  test.skip(!process.env.REAL_AI_API_KEY, 'REAL_AI_API_KEY がないので飛ばします');
  let backend: ChildProcess;
  test.beforeAll(async () => { backend = await startBackend({}); });
  test.afterAll(() => { backend?.kill(); });

  test('本物の AI で内容のチェックが終わり、コンテナに API キーがない', async () => {
    const key = process.env.REAL_AI_API_KEY ?? '';
    const admin = await loginAt('yamamoto');
    await saveAi(admin, 'anthropic', { model: process.env.REAL_AI_MODEL ?? 'claude-haiku-5-5', apiKey: key });
    const api = await loginAt('sato');
    const id = await driveTo(api, 1);
    const job = waitJob(api, await api.post(`api/projects/${id}/check`));
    const env = await containerEnv(id, job);
    const j = await job;
    expect(j.status, j.error ?? '').toBe('done');
    expect(env).toContain('ANTHROPIC_BASE_URL=');
    expect(env).not.toContain(key);
    expect(typeof JSON.parse(fs.readFileSync(path.join(DIR, 'workspaces', `p${id}`, '.factory/estimate.json'), 'utf8')).unknowns).toBe('number');
  });

  // B-092 料金を抑えるため、AI でステップを進めず、サンプルの 6. のプロジェクト（勤怠集計アプリ）を一時のデータベースでレビューの段階に置き、小さな差分だけをレビューさせる
  test('6. のレビューで /security-review・/code-review が隔離のコンテナで動き、指摘にまとまり、git が元に戻る', async () => {
    test.setTimeout(900_000);
    const admin = await loginAt('yamamoto');
    await saveAi(admin, 'anthropic', { model: process.env.REAL_AI_MODEL ?? 'claude-haiku-5-5', apiKey: process.env.REAL_AI_API_KEY ?? '' });
    const api = await loginAt('sato');
    const sql = (q: string) => execFileSync('sqlite3', [path.join(DIR, 'app.db'), q], { encoding: 'utf8' }).trim();
    const id = Number(sql("SELECT id FROM projects WHERE app_name = '勤怠集計アプリ'"));
    const wsDir = path.join(DIR, 'workspaces', `p${id}`);
    const git = (...args: string[]) => execFileSync('git', args, { cwd: wsDir, encoding: 'utf8' }).trim();
    const base = git('rev-parse', 'HEAD');
    // 入力を確かめずにファイル名をつなぐ、わかりやすい問題を 1 つ入れる
    fs.writeFileSync(path.join(wsDir, 'app/download.js'), "const fs = require('fs');\nmodule.exports = (req, res) => res.end(fs.readFileSync('data/' + req.query.name));\n");
    git('add', '-A');
    git('-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '-q', '-m', 'ダウンロードを足す');
    sql(`INSERT INTO improvements (project_id, backlog_no, text, status, plan_full, checked, next, base_sha) VALUES (${id}, 'B-900', 'ダウンロードを足す', 'built', '計画', 1, 'review', '${base}')`);
    sql(`UPDATE projects SET stage = 3, review_round = 0 WHERE id = ${id}`);
    const head = git('rev-parse', 'HEAD');
    const j = await waitJob(api, await api.post(`api/projects/${id}/review`, { data: { kinds: ['code', 'security'], range: 'improvement' } }));
    expect(j.status, j.error ?? '').toBe('done');
    const findings = await json<{ code: string }[]>(await api.get(`api/projects/${id}/findings`));
    for (const f of findings) expect(f.code).toMatch(/^(CR|SR)-\d+$/);
    expect(findings.some((f) => f.code.startsWith('SR-'))).toBe(true); // パスをつなぐ問題を見つける
    expect(git('symbolic-ref', 'HEAD')).not.toContain('factory-review');
    expect(git('status', '--porcelain')).toBe('');
    expect(git('rev-parse', 'HEAD~1')).toBe(head);
  });
});
