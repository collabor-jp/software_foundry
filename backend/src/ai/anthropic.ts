import { query } from '@anthropic-ai/claude-agent-sdk';
import * as ws from '../workspace.js';
import type { AiOutput, AiRunner } from './types.js';

// ファクトリーが使う AI が Anthropic のとき。Claude Agent SDK でエージェントを動かす【推測】（docs/PRD.md 1.10.）
// 道具はファイルの読み書きだけにし、コマンドは workspace.runInSandbox で隔離のコンテナの中で動かす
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
    const stream = query({
      prompt: `${prompt}\n\n作業が終わったら、最後に結果を 1 つの JSON（コードブロック）で出力してください。`,
      options: {
        cwd: ws.dir(project.id),
        model: setting.model ?? undefined,
        allowedTools: ['Read', 'Write', 'Edit', 'Glob', 'Grep'],
        permissionMode: 'acceptEdits',
        env: { ...process.env, ANTHROPIC_API_KEY: apiKey },
      },
    });
    for await (const msg of stream) {
      if (msg.type === 'assistant') await progress(Math.min(step++, 2));
      if (msg.type === 'result' && msg.subtype === 'success') text = msg.result;
    }
    if (task.kind === 'build' || task.kind === 'test' || task.kind === 'fix') ws.runInSandbox(project.id, ['npx', 'playwright', 'test']);
    const m = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
    return m ? (JSON.parse(m[1]) as AiOutput) : {};
  },
};
