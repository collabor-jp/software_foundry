import { query } from '@anthropic-ai/claude-agent-sdk';
import path from 'node:path';
import * as ws from '../workspace.js';
import { log } from '../log.js';
import { activityOf, lastJson, NO_JSON, PLAN_STEPS, type AiOutput, type AiRunner } from './types.js';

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
    let text = '';
    // BR-19 道具はファイルの読み書きと検索と、作業の手順を書くこと（TodoWrite。FR-101）だけ。コマンド（Bash など）は使わせず、作業場所の外のファイルにも触らせない
    const TOOLS = ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'TodoWrite'];
    const root = path.resolve(ws.dir(project.id));
    const stream = query({
      prompt: `${PLAN_STEPS}\n\n${prompt}\n\n作業が終わったら、最後に結果を 1 つの JSON（コードブロック）で出力してください。`,
      options: {
        cwd: ws.dir(project.id),
        model: setting.model ?? undefined,
        tools: TOOLS,
        // BR-29 ファクトリーのフォルダの CLAUDE.md・.claude/ と、サーバーの利用者の設定・フックを読ませない（既定ではすべて読む）
        settingSources: [],
        canUseTool: async (name, input) => {
          const i = input as { file_path?: string; path?: string; pattern?: string; glob?: string };
          const p = i.file_path ?? i.path;
          const inside = !p || path.resolve(root, p) === root || path.resolve(root, p).startsWith(root + path.sep);
          // BR-29 Glob の pattern と Grep の glob も、作業場所の外（絶対パス・..）を指させない
          const globs = [name === 'Glob' ? i.pattern : undefined, i.glob].filter((g): g is string => !!g);
          const globInside = globs.every((g) => !path.isAbsolute(g) && !g.split(/[\\/]/).includes('..'));
          if (TOOLS.includes(name) && inside && globInside) return { behavior: 'allow', updatedInput: input };
          log(`AI の道具を断りました ${name} ${p ?? globs.join(' ')}`, 'ai');
          return { behavior: 'deny', message: '作業場所の中のファイルの読み書きだけができます' };
        },
        permissionMode: 'default', // allowedTools に入れると canUseTool を通らないため、許可は canUseTool だけで決める
        env: { ...process.env, ANTHROPIC_API_KEY: apiKey },
      },
    });
    for await (const msg of stream) {
      if (msg.type === 'assistant') {
        // FR-10 AI が使った道具と対象のファイル名だけを記録する（中身は出さない）。FR-101 処理中のモーダルにも出す
        for (const c of msg.message.content) {
          if (c.type === 'tool_use' && c.name === 'TodoWrite') {
            // FR-101 AI が立てた手順のうち済んだ数で、区切りの中を進める（手順の中身は記録しない）
            const todos = (c.input as { todos?: { status: string }[] }).todos ?? [];
            log(`AI の手順 ${todos.filter((t) => t.status === 'completed').length}/${todos.length}`, 'ai');
            await progress.steps(todos.filter((t) => t.status === 'completed').length, todos.length);
          } else if (c.type === 'tool_use') {
            const input = c.input as { file_path?: string; path?: string; pattern?: string };
            const target = input.file_path ?? input.pattern ?? input.path ?? '';
            log(`AI の道具 ${c.name} ${target}`, 'ai');
            await progress.activity(activityOf(c.name, target, root));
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
      await progress.enter('テストを流しています', true);
      const t = ws.testAppInSandbox(project.id);
      log(`作ったアプリのテスト ok=${t.ok} ${t.message}`, t.ok ? 'ai' : 'error');
    }
    return (NO_JSON.has(task.kind) ? {} : lastJson(text)) as AiOutput;
  },
};
