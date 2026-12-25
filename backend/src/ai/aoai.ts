import type http from 'node:http';
import { randomBytes } from 'node:crypto';
import { log } from '../log.js';
import type { AiConn } from './types.js';
import { aiFetch } from './proxy.js';

// B-159 Microsoft Foundry（社内のゲートウェイ）は Azure OpenAI の形（chat.completions。見出し api-key）でだけ受ける。
// SDK の CLI が中継に送る Messages API の問い合わせをここで chat.completions の形に変え、答えを Messages API の形に戻す
// （docs/design-architecture.md「Microsoft Foundry の形の変換」）
export const DEFAULT_API_VERSION = '2024-10-21';

// モデルは問い合わせの値を使わず、いつも設定の使うデプロイにする（CLI が裏で別のモデルを指定しても同じデプロイで答える）
export function chatUrl(base: string, s: AiConn): string {
  return `${base}/openai/deployments/${encodeURIComponent(s.model)}/chat/completions?api-version=${encodeURIComponent(s.apiVersion || DEFAULT_API_VERSION)}`;
}
export const chatHeaders = (apiKey: string): Record<string, string> => ({ 'api-key': apiKey, 'content-type': 'application/json' });

interface Source { type: string; media_type?: string; data?: string; url?: string }
interface Block { type: string; text?: string; source?: Source; id?: string; name?: string; input?: unknown; tool_use_id?: string; content?: string | Block[]; is_error?: boolean }
export interface MessagesRequest {
  system?: string | Block[];
  messages?: { role: string; content: string | Block[] }[];
  tools?: { name: string; description?: string; input_schema?: object }[];
  tool_choice?: { type: string; name?: string };
  max_tokens?: number; temperature?: number; top_p?: number; stop_sequences?: string[]; stream?: boolean;
}
type Part = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };
interface ToolCall { id: string; type: 'function'; function: { name: string; arguments: string } }
interface ChatMessage { role: 'system' | 'user' | 'assistant' | 'tool'; content: string | Part[] | null; tool_calls?: ToolCall[]; tool_call_id?: string }
interface ChatResponse {
  id?: string;
  choices?: { message?: { content?: string | null; tool_calls?: { id?: string; function?: { name?: string; arguments?: string } }[] }; finish_reason?: string | null }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}
type OutBlock = { type: 'text'; text: string } | { type: 'tool_use'; id: string; name: string; input: unknown };
export interface MessagesResponse {
  id: string; type: 'message'; role: 'assistant'; model: string; content: OutBlock[];
  stop_reason: 'end_turn' | 'tool_use' | 'max_tokens'; stop_sequence: null; usage: { input_tokens: number; output_tokens: number };
}

const blocksOf = (c: string | Block[] | undefined): Block[] => (typeof c === 'string' ? [{ type: 'text', text: c }] : c ?? []);
const textOf = (c: string | Block[] | undefined) => blocksOf(c).filter((b) => b.type === 'text').map((b) => b.text ?? '').join('\n');
function imageOf(b: Block): Part | null {
  if (b.source?.type === 'base64' && b.source.data) return { type: 'image_url', image_url: { url: `data:${b.source.media_type};base64,${b.source.data}` } };
  if (b.source?.type === 'url' && b.source.url) return { type: 'image_url', image_url: { url: b.source.url } };
  return null;
}

export function toChat(req: MessagesRequest): Record<string, unknown> {
  const messages: ChatMessage[] = [];
  const system = textOf(req.system);
  if (system) messages.push({ role: 'system', content: system });
  for (const m of req.messages ?? []) {
    const blocks = blocksOf(m.content);
    if (m.role === 'assistant') {
      // 拡張思考（thinking）は chat.completions にないので外す
      const text = blocks.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('');
      const calls: ToolCall[] = blocks.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id ?? '', type: 'function', function: { name: b.name ?? '', arguments: JSON.stringify(b.input ?? {}) } }));
      messages.push({ role: 'assistant', content: text || null, ...(calls.length ? { tool_calls: calls } : {}) });
      continue;
    }
    // 道具の結果は tool のメッセージにして、アシスタントの tool_calls のすぐ後に置く。文字と画像は続く利用者のメッセージにする
    const parts: Part[] = [];
    for (const b of blocks) {
      if (b.type === 'tool_result') {
        const inner = blocksOf(b.content);
        messages.push({ role: 'tool', tool_call_id: b.tool_use_id ?? '', content: `${b.is_error ? 'Error: ' : ''}${textOf(inner)}` });
        for (const i of inner) { const img = i.type === 'image' ? imageOf(i) : null; if (img) parts.push(img); }
      } else if (b.type === 'text' && b.text) {
        parts.push({ type: 'text', text: b.text });
      } else if (b.type === 'image') {
        const img = imageOf(b);
        if (img) parts.push(img);
      }
    }
    if (parts.length) messages.push({ role: 'user', content: parts.every((p) => p.type === 'text') ? parts.map((p) => (p as { text: string }).text).join('\n') : parts });
  }
  const tools = (req.tools ?? []).filter((t) => t.input_schema).map((t) => ({ type: 'function', function: { name: t.name, description: t.description ?? '', parameters: t.input_schema } }));
  const choice = req.tool_choice;
  const toolChoice = !choice || !tools.length ? undefined
    : choice.type === 'any' ? 'required' : choice.type === 'none' ? 'none' : choice.type === 'tool' ? { type: 'function', function: { name: choice.name } } : 'auto';
  // キャッシュの指定（cache_control）・metadata・thinking は送らない
  return {
    messages,
    ...(req.max_tokens ? { max_tokens: req.max_tokens } : {}),
    ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
    ...(req.top_p !== undefined ? { top_p: req.top_p } : {}),
    ...(req.stop_sequences?.length ? { stop: req.stop_sequences } : {}),
    ...(tools.length ? { tools } : {}),
    ...(toolChoice ? { tool_choice: toolChoice } : {}),
  };
}

function argsOf(text: string | undefined): unknown {
  try { return JSON.parse(text || '{}'); } catch { return {}; }
}
export function fromChat(r: ChatResponse, model: string): MessagesResponse {
  const c = r.choices?.[0];
  const content: OutBlock[] = [];
  if (c?.message?.content) content.push({ type: 'text', text: c.message.content });
  for (const t of c?.message?.tool_calls ?? []) {
    content.push({ type: 'tool_use', id: t.id || `toolu_${randomBytes(12).toString('hex')}`, name: t.function?.name ?? '', input: argsOf(t.function?.arguments) });
  }
  const stop = content.some((b) => b.type === 'tool_use') ? 'tool_use' : c?.finish_reason === 'length' ? 'max_tokens' : 'end_turn';
  return {
    id: `msg_${r.id ?? randomBytes(12).toString('hex')}`, type: 'message', role: 'assistant', model, content, stop_reason: stop, stop_sequence: null,
    usage: { input_tokens: r.usage?.prompt_tokens ?? 0, output_tokens: r.usage?.completion_tokens ?? 0 },
  };
}

const ev = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
export function sseOf(m: MessagesResponse): string {
  let out = ev('message_start', { message: { ...m, content: [], stop_reason: null, usage: { input_tokens: m.usage.input_tokens, output_tokens: 0 } } });
  m.content.forEach((b, index) => {
    out += ev('content_block_start', { index, content_block: b.type === 'text' ? { type: 'text', text: '' } : { ...b, input: {} } });
    out += ev('content_block_delta', { index, delta: b.type === 'text' ? { type: 'text_delta', text: b.text } : { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } });
    out += ev('content_block_stop', { index });
  });
  out += ev('message_delta', { delta: { stop_reason: m.stop_reason, stop_sequence: null }, usage: { output_tokens: m.usage.output_tokens } });
  return out + ev('message_stop', {});
}

// ゲートウェイのエラーを Messages API のエラーの形にする（CLI が 429 などで送り直せるように、状態コードはそのまま返す）
function errorOf(status: number, text: string): object {
  let message = `HTTP ${status}`;
  try { message = (JSON.parse(text) as { error?: { message?: string } }).error?.message || message; } catch { /* 文字のまま */ }
  const type = status === 401 || status === 403 ? 'authentication_error' : status === 429 ? 'rate_limit_error' : status >= 500 ? 'api_error' : 'invalid_request_error';
  return { type: 'error', error: { type, message } };
}

const START_SSE_MS = 20_000; // これより長くかかるときは SSE を始めて ping を送り、CLI が待ちきれずに切らないようにする
const PING_MS = 15_000;

// 中継が受けた /v1/messages（/v1/messages/count_tokens を含む）を、ゲートウェイの chat.completions に送って答える
export async function forwardChat(s: AiConn, apiKey: string, base: string, pathname: string, raw: Buffer, res: http.ServerResponse): Promise<void> {
  const send = (status: number, body: object) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  // count_tokens はゲートウェイにないので、文字数から見積もる
  if (pathname.startsWith('/v1/messages/count_tokens')) { send(200, { input_tokens: Math.ceil(raw.length / 3) }); return; }
  const req = JSON.parse(raw.toString('utf8') || '{}') as MessagesRequest;
  const abort = new AbortController();
  res.on('close', () => abort.abort());
  let started = false;
  let ping: NodeJS.Timeout | undefined;
  const start = () => {
    started = true;
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    res.write(ev('ping', {}));
    ping = setInterval(() => res.write(ev('ping', {})), PING_MS);
  };
  const timer = req.stream ? setTimeout(start, START_SSE_MS) : undefined;
  try {
    const up = await aiFetch(s.useProxy, chatUrl(base, s), { method: 'POST', headers: chatHeaders(apiKey), body: JSON.stringify(toChat(req)), signal: abort.signal });
    const text = await up.text();
    if (!up.ok) {
      log(`AI の中継 chat.completions → ${up.status}`, 'ai');
      const err = errorOf(up.status, text);
      if (started) res.end(ev('error', err));
      else send(up.status, err);
      return;
    }
    const m = fromChat(JSON.parse(text) as ChatResponse, s.model);
    if (!req.stream) { send(200, m); return; }
    if (!started) res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    res.end(sseOf(m));
  } catch (e) {
    if (!started) throw e;
    res.end(ev('error', { type: 'error', error: { type: 'api_error', message: (e as Error).message } }));
  } finally {
    clearTimeout(timer);
    clearInterval(ping);
  }
}
