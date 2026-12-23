import http from 'node:http';
import type net from 'node:net';
import tls from 'node:tls';
import { Readable } from 'node:stream';
import type { AiProvider, ProxySetting } from '../../../shared/types.js';
import * as data from '../db.js';
import { getSecret } from '../aws.js';

// B-152 AI サービスへの問い合わせを、設定のタブ「プロキシ」のプロキシに通す（チェックした接続だけ。ほかは直接）
// Node.js の fetch はライブラリ（undici）を足さないとプロキシを使えないので、CONNECT で通り道を開き、その上で TLS をつなぐ
// （プロキシは宛先の名前とポートだけを知り、中身は読めない。BR-24）。答えは fetch と同じ Response の形で返す
export type SavedProxy = ProxySetting & { secretRef: string | null };
export const savedProxy = () => data.findOne<SavedProxy>('proxy_settings', { id: 1 });

interface Via { host: string; port: number; auth: string | null }
// パスワードは、保存した日時が変わったときだけ読み直す（Secrets Manager に毎回問い合わせない）
let cached: { at: string; password: string } | null = null;
export function forgetProxyPassword(): void { cached = null; }
async function viaFor(provider: AiProvider): Promise<Via | null> {
  const p = savedProxy();
  if (!p || !p.providers.includes(provider)) return null;
  const u = new URL(p.url);
  let auth: string | null = null;
  if (p.username) {
    if (cached?.at !== p.updatedAt) cached = { at: p.updatedAt, password: p.secretRef ? await getSecret(p.secretRef) : '' };
    auth = `Basic ${Buffer.from(`${p.username}:${cached.password}`).toString('base64')}`;
  }
  return { host: u.hostname, port: Number(u.port), auth };
}

interface Init { method?: string; headers?: Record<string, string>; body?: string | Buffer; signal?: AbortSignal }
export async function aiFetch(provider: AiProvider, url: string, init: Init = {}): Promise<Response> {
  const via = await viaFor(provider);
  return via ? viaProxy(via, new URL(url), init) : fetch(url, init as RequestInit);
}

function tunnel(via: Via, target: URL, signal?: AbortSignal): Promise<net.Socket> {
  const port = target.port || (target.protocol === 'https:' ? '443' : '80');
  return new Promise((resolve, reject) => {
    const req = http.request({ host: via.host, port: via.port, method: 'CONNECT', path: `${target.hostname}:${port}`, signal,
      headers: { host: `${target.hostname}:${port}`, ...(via.auth ? { 'proxy-authorization': via.auth } : {}) } });
    req.on('connect', (res, socket) => {
      if (res.statusCode !== 200) { socket.destroy(); reject(new Error(`プロキシが ${res.statusCode} を返しました`)); return; }
      resolve(target.protocol === 'https:' ? tls.connect({ socket, servername: target.hostname }) : socket);
    });
    req.on('error', reject);
    req.end();
  });
}

async function viaProxy(via: Via, target: URL, init: Init): Promise<Response> {
  const socket = await tunnel(via, target, init.signal);
  return new Promise((resolve, reject) => {
    const req = http.request({ method: init.method ?? 'GET', path: `${target.pathname}${target.search}`, signal: init.signal,
      headers: { ...init.headers, host: target.host }, createConnection: () => socket });
    req.on('response', (res) => {
      const headers = new Headers();
      for (let i = 0; i < res.rawHeaders.length; i += 2) headers.append(res.rawHeaders[i], res.rawHeaders[i + 1]);
      const status = res.statusCode ?? 502;
      const empty = [204, 205, 304].includes(status) || init.method === 'HEAD';
      res.on('end', () => socket.destroy());
      resolve(new Response(empty ? null : Readable.toWeb(res) as ReadableStream, { status, headers }));
    });
    req.on('error', (e) => { socket.destroy(); reject(e); });
    req.end(init.body);
  });
}
