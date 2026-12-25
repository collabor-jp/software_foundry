import http from 'node:http';
import { Readable } from 'node:stream';
import { AI_RELAY_PORT, AI_UPSTREAM_URL } from '../config.js';
import { log, logError } from '../log.js';
import * as ws from '../workspace.js';
import type { AiConn } from './types.js';
import { forwardChat } from './aoai.js';
import { aiFetch } from './proxy.js';

// B-063 AI のコンテナから AI サービスへの中継。API キーはコンテナに渡さず、ここで付ける（BR-29・docs/security.md 7.4.）
// コンテナには AI の処理ごとの使い捨てのトークンだけを渡し、処理が動いているあいだだけ受け付ける
const open = new Map<string, { setting: AiConn; apiKey: string }>();
let containerUrl = '';

export const foundryBase = (s: AiConn) => (s.endpoint ?? '').replace(/\/+$/, '');
// 送り先。テストでは Messages API のモック（AI_UPSTREAM_URL。aws では起動しない）
export const upstreamOf = (s: AiConn) => AI_UPSTREAM_URL || (s.provider === 'foundry' ? foundryBase(s) : 'https://api.anthropic.com');
// Anthropic の API キーの見出し（Microsoft Foundry の Azure OpenAI の形は aoai.ts の chatHeaders。B-149）
// B-160 Microsoft Foundry の Anthropic の形は、ゲートウェイの窓口によって見出しが違う（x-api-key か api-key）ので、両方に付ける
export const keyHeaders = (apiKey: string, s?: AiConn): Record<string, string> => (s?.provider === 'foundry' ? { 'x-api-key': apiKey, 'api-key': apiKey } : { 'x-api-key': apiKey });
// B-160 Microsoft Foundry を Azure OpenAI の形（chat.completions に形を変える）で使うか
export const chatShape = (s: AiConn) => s.provider === 'foundry' && s.apiFormat !== 'anthropic';

export function startRelay(): void {
  const addr = ws.relayAddress();
  containerUrl = `http://${addr.fromContainer}:${AI_RELAY_PORT}`;
  http.createServer((req, res) => { handle(req, res).catch((e) => { logError('AI の中継', e); if (!res.headersSent) res.writeHead(502); res.end(); }); })
    // B-074 待ち受けられないまま動き続けると、コンテナの問い合わせがほかのプロセスに届いて 401 で止まるので、起動を止める（AC-149）
    .on('error', (e) => {
      console.error(`起動できません: AI の中継のポート ${AI_RELAY_PORT} で待ち受けられません（${(e as Error).message}）`);
      process.exit(1);
    })
    .listen(AI_RELAY_PORT, addr.listen, () => log(`AI の中継 http://${addr.listen}:${AI_RELAY_PORT}（コンテナからは ${containerUrl}）`));
}

export function relayUrl(): string {
  if (!containerUrl) throw new Error('AI の中継が動いていません（Docker と隔離のネットワーク factory-sandbox を確かめてください）');
  return containerUrl;
}
export function openRelay(token: string, setting: AiConn, apiKey: string): void { open.set(token, { setting, apiKey }); }
export function closeRelay(token: string): void { open.delete(token); }

async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://relay');
  // AC-132 Messages API だけを送る。ほかは 404、動いている処理のトークンでなければ 401 にし、AI サービスに送らない
  if (req.method !== 'POST' || !/^\/v1\/messages(\/|$)/.test(url.pathname)) {
    log(`AI の中継で断りました ${req.method} ${url.pathname} → 404`, 'ai');
    res.writeHead(404).end();
    return;
  }
  const job = open.get(String(req.headers['x-api-key'] ?? ''));
  if (!job) {
    log(`AI の中継で断りました ${url.pathname} → 401（トークンが違うか、処理が終わっています）`, 'ai');
    res.writeHead(401, { 'content-type': 'application/json' }).end('{"type":"error","error":{"type":"authentication_error","message":"invalid token"}}');
    return;
  }
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  // B-149 Microsoft Foundry の Azure OpenAI の形は chat.completions の形に変えて送る
  if (chatShape(job.setting)) { await forwardChat(job.setting, job.apiKey, upstreamOf(job.setting), url.pathname, Buffer.concat(chunks), res); return; }
  let body = Buffer.concat(chunks);
  if (job.setting.provider === 'foundry') {
    // B-160 Anthropic の形。count_tokens はゲートウェイにないことがあるので、文字数から見積もる
    if (url.pathname.startsWith('/v1/messages/count_tokens')) { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ input_tokens: Math.ceil(body.length / 3) })); return; }
    // モデルは問い合わせの値を使わず、いつも設定の使うデプロイにする（CLI が裏で別のモデルを指定しても同じデプロイで答える）
    body = Buffer.from(JSON.stringify({ ...(JSON.parse(body.toString('utf8') || '{}') as object), model: job.setting.model }));
  }
  const headers: Record<string, string> = { 'content-type': 'application/json', ...keyHeaders(job.apiKey, job.setting) };
  for (const h of ['anthropic-version', 'anthropic-beta', 'accept']) if (req.headers[h]) headers[h] = String(req.headers[h]);
  const abort = new AbortController();
  res.on('close', () => abort.abort());
  const up = await aiFetch(job.setting.useProxy, `${upstreamOf(job.setting)}${url.pathname}${url.search}`, { method: 'POST', headers, body, signal: abort.signal });
  if (!up.ok) log(`AI の中継 ${url.pathname} → ${up.status}`, 'ai');
  res.writeHead(up.status, { 'content-type': up.headers.get('content-type') ?? 'application/json' });
  if (!up.body) { res.end(); return; }
  Readable.fromWeb(up.body as import('node:stream/web').ReadableStream).on('error', () => res.destroy()).pipe(res);
}
