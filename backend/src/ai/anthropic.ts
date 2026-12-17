import { query } from '@anthropic-ai/claude-agent-sdk';
import path from 'node:path';
import * as ws from '../workspace.js';
import { log } from '../log.js';
import { lastJson, NO_JSON, type AiOutput, type AiRunner } from './types.js';

// ファクトリーが使う AI が Anthropic のとき。Claude Agent SDK でエージェントを動かす【推測】（docs/PRD.md 1.10.）
// 道具はファイルの読み書きと検索だけにし、コマンドは workspace.runInSandbox で隔離のコンテナの中で動かす（BR-19）
export const anthropic: AiRunner = {
  async test(setting, apiKey) {
    try {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({ model: setting.model, max_tokens: 8, messages: [{ role: 'user', content: 'ping' }] }),
      });
      return res.ok ? { ok: true, message: 'Anthropic に接続できました' } : { ok: false, message: `HTTP ${res.status}` };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  },

  async run(setting, apiKey, project, task, prompt, progress): Promise<AiOutput> {
    let step = 0;
    let text = '';
    // BR-19 道具はファイルの読み書きと検索だけ。コマンド（Bash など）は使わせず、作業場所の外のファイルにも触らせない
    const TOOLS = ['Read', 'Write', 'Edit', 'Glob', 'Grep'];
    const root = path.resolve(ws.dir(project.id));
    const stream = query({
      prompt: `${prompt}\n\n作業が終わったら、最後に結果を 1 つの JSON（コードブロック）で出力してください。`,
      options: {
        cwd: ws.dir(project.id),
        model: setting.model ?? undefined,
        tools: TOOLS,
        canUseTool: async (name, input) => {
          const p = (input as { file_path?: string; path?: string }).file_path ?? (input as { path?: string }).path;
          const inside = !p || path.resolve(root, p) === root || path.resolve(root, p).startsWith(root + path.sep);
          if (TOOLS.includes(name) && inside) return { behavior: 'allow', updatedInput: input };
          log(`AI の道具を断りました ${name} ${p ?? ''}`, 'ai');
          return { behavior: 'deny', message: '作業場所の中のファイルの読み書きだけができます' };
        },
        permissionMode: 'default', // allowedTools に入れると canUseTool を通らないため、許可は canUseTool だけで決める
        env: { ...process.env, ANTHROPIC_API_KEY: apiKey },
      },
    });
    for await (const msg of stream) {
      if (msg.type === 'assistant') {
        await progress(Math.min(step++, 2));
        // FR-10 AI が使った道具と対象のファイル名だけを記録する（中身は出さない）
        for (const c of msg.message.content) {
          if (c.type === 'tool_use') {
            const input = c.input as { file_path?: string; path?: string; pattern?: string };
            log(`AI の道具 ${c.name} ${input.file_path ?? input.path ?? input.pattern ?? ''}`, 'ai');
          }
        }
      }
      if (msg.type === 'result') {
        log(`AI の作業が終わりました subtype=${msg.subtype} turns=${msg.num_turns} ${Math.round(msg.duration_ms / 1000)}s`, 'ai');
        if (msg.subtype !== 'success') throw new Error(`AI の作業が途中で止まりました（${msg.subtype}）`);
        text = msg.result;
      }
    }
    // 作ったアプリのテストを、隔離のコンテナで流す（B-026）。通らなくても AI の作業は捨てず、結果をコンソールに出す
    if (task.kind === 'build' || task.kind === 'test' || task.kind === 'fix') {
      const t = ws.testAppInSandbox(project.id);
      log(`作ったアプリのテスト ok=${t.ok} ${t.message}`, t.ok ? 'ai' : 'error');
    }
    return (NO_JSON.has(task.kind) ? {} : lastJson(text)) as AiOutput;
  },
};
