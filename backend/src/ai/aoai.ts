import { AzureOpenAI } from 'openai';
import * as ws from '../workspace.js';
import { log } from '../log.js';
import { activityOf, lastJson, NO_JSON, PLAN_STEPS, type AiOutput, type AiRunner } from './types.js';

// ファクトリーが使う AI が AOAI のとき。同じ道具（ファイルの読み書き・一覧・コマンド）を持つ自前のエージェントの繰り返し【推測】
const TOOLS = [
  { type: 'function' as const, function: { name: 'read_file', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } } },
  { type: 'function' as const, function: { name: 'write_file', parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] } } },
  { type: 'function' as const, function: { name: 'list_dir', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } } },
  // FR-101 作業の手順のうち、済んだ数と全部の数（区切りの中の進み具合）
  { type: 'function' as const, function: { name: 'update_plan', parameters: { type: 'object', properties: { done: { type: 'integer' }, total: { type: 'integer' } }, required: ['done', 'total'] } } },
  { type: 'function' as const, function: { name: 'run_command', parameters: { type: 'object', properties: { args: { type: 'array', items: { type: 'string' } } }, required: ['args'] } } },
];

function client(endpoint: string, apiKey: string, deployment: string, apiVersion: string): AzureOpenAI {
  return new AzureOpenAI({ endpoint, apiKey, deployment, apiVersion });
}

export const aoai: AiRunner = {
  async test(s, apiKey) {
    try {
      const c = client(s.endpoint ?? '', apiKey, s.deployment ?? '', s.apiVersion ?? '');
      await c.chat.completions.create({ model: s.deployment ?? '', messages: [{ role: 'user', content: 'ping' }], max_completion_tokens: 8 });
      return { ok: true, message: 'AOAI に接続できました' };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  },

  async run(s, apiKey, project, task, prompt, progress): Promise<AiOutput> {
    const c = client(s.endpoint ?? '', apiKey, s.deployment ?? '', s.apiVersion ?? '');
    const messages: Parameters<typeof c.chat.completions.create>[0]['messages'] = [
      { role: 'system', content: `作業場所のファイルを道具で読み書きして作業し、最後に結果を JSON だけで返す。${PLAN_STEPS}` },
      { role: 'user', content: prompt },
    ];
    for (let turn = 0; turn < 40; turn++) {
      const res = await c.chat.completions.create({ model: s.deployment ?? '', messages, tools: TOOLS });
      const msg = res.choices[0].message;
      messages.push(msg);
      if (!msg.tool_calls?.length) {
        log(`AI の作業が終わりました turns=${turn + 1}`, 'ai');
        return (NO_JSON.has(task.kind) ? {} : lastJson(msg.content ?? '')) as AiOutput;
      }
      for (const call of msg.tool_calls) {
        if (call.type !== 'function') continue;
        const args = JSON.parse(call.function.arguments) as { path?: string; content?: string; args?: string[]; done?: number; total?: number };
        if (call.function.name === 'update_plan') {
          await progress.steps(args.done ?? 0, args.total ?? 0);
          messages.push({ role: 'tool', tool_call_id: call.id, content: 'ok' });
          continue;
        }
        log(`AI の道具 ${call.function.name} ${args.path ?? (args.args ?? []).join(' ')}`, 'ai');
        await progress.activity(call.function.name === 'run_command' ? 'コマンドを動かしています' : activityOf(call.function.name, args.path ?? '', ''));
        let out = '';
        try {
          if (call.function.name === 'read_file') out = ws.read(project.id, args.path ?? '');
          if (call.function.name === 'write_file') { ws.write(project.id, args.path ?? '', args.content ?? ''); out = 'ok'; }
          if (call.function.name === 'list_dir') out = ws.list(project.id, args.path ?? '.').join('\n');
          if (call.function.name === 'run_command') out = ws.runInSandbox(project.id, args.args ?? []);
        } catch (e) {
          out = `error: ${(e as Error).message}`;
        }
        messages.push({ role: 'tool', tool_call_id: call.id, content: out.slice(0, 20_000) });
      }
    }
    throw new Error('AI の作業が長すぎるため止めました');
  },
};
