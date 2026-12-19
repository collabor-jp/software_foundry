import http from 'node:http';
import { Readable } from 'node:stream';
import type { AiSetting } from '../../../shared/types.js';
import { AI_RELAY_PORT, AI_UPSTREAM_URL } from '../config.js';
import { log, logError } from '../log.js';
import * as ws from '../workspace.js';

// B-063 AI のコンテナから AI サービスへの中継。API キーはコンテナに渡さず、ここで付ける（BR-29・docs/security.md 7.4.）
// コンテナには AI の処理ごとの使い捨てのトークンだけを渡し、処理が動いているあいだだけ受け付ける
const open = new Map<string, { setting: AiSetting; apiKey: string }>();
let containerUrl = '';

export const foundryBase = (s: AiSetting) => (s.endpoint ?? '').replace(/\/+$/, '');
// 送り先。テストでは Messages API のモック（AI_UPSTREAM_URL。aws では起動しない）
export const upstreamOf = (s: AiSetting) => AI_UPSTREAM_URL || (s.provider === 'foundry' ? foundryBase(s) : 'https://api.anthropic.com');
// Microsoft Foundry は API キーを api-key か x-api-key の見出しで受ける
export const keyHeaders = (s: AiSetting, apiKey: string): Record<string, string> => ({ 'x-api-key': apiKey, ...(s.provider === 'foundry' ? { 'api-key': apiKey } : {}) });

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
export function openRelay(token: string, setting: AiSetting, apiKey: string): void { open.set(token, { setting, apiKey }); }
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
  const headers: Record<string, string> = { 'content-type': 'application/json', ...keyHeaders(job.setting, job.apiKey) };
  for (const h of ['anthropic-version', 'anthropic-beta', 'accept']) if (req.headers[h]) headers[h] = String(req.headers[h]);
  const abort = new AbortController();
  res.on('close', () => abort.abort());
  const up = await fetch(`${upstreamOf(job.setting)}${url.pathname}${url.search}`, { method: 'POST', headers, body: Buffer.concat(chunks), signal: abort.signal });
  if (!up.ok) log(`AI の中継 ${url.pathname} → ${up.status}`, 'ai');
  res.writeHead(up.status, { 'content-type': up.headers.get('content-type') ?? 'application/json' });
  if (!up.body) { res.end(); return; }
  Readable.fromWeb(up.body as import('node:stream/web').ReadableStream).on('error', () => res.destroy()).pipe(res);
}
