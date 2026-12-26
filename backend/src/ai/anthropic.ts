import { query, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { reviewCommands } from './prompts/index.js';
import { randomBytes } from 'node:crypto';
import * as ws from '../workspace.js';
import { log } from '../log.js';
import { activityOf, commandHead, EDITING, lastJson, usesJson, type AiConn, type AiOutput, type AiRunner } from './types.js';
import { chatShape, closeRelay, keyHeaders, openRelay, relayUrl, upstreamOf } from './relay.js';
import { chatHeaders, chatUrl } from './aoai.js';
import { aiFetch } from './proxy.js';
import { netReason } from '../net.js';

// ソフトウェアファウンドリが使う AI（Anthropic・Microsoft Foundry）。Claude Agent SDK でエージェントを動かす（B-062）
// B-063 SDK の CLI は、作業場所だけを入れた隔離のコンテナで動かし、コマンドもそこで使わせる。API キーはコンテナに渡さず、中継で付ける
export const anthropic: AiRunner = {
  async test(setting, apiKey) {
    try {
      // B-170 Microsoft Foundry は、デプロイ名の一覧をデプロイの一覧の API から取り、取れなければ入れたデプロイ名を使う。使うデプロイがまだなければ先頭で確かめる
      if (setting.provider === 'foundry') {
        const listed = chatShape(setting) ? await listDeployments(setting, apiKey) : await listModels(setting, apiKey);
        const names = typeof listed !== 'string' ? listed : setting.models?.length ? setting.models : null;
        if (typeof listed === 'string' && names) log(`デプロイの一覧を取れませんでした（${listed}）。入れたデプロイ名を使います`, 'ai');
        if (!names) return { ok: false, message: `デプロイの一覧を取れませんでした（${listed}）。デプロイ名を入れてください` };
        const model = setting.model || names[0];
        // B-159 Azure OpenAI の形は chat.completions に、B-170 Anthropic の形は /v1/messages に問い合わせる
        const res = chatShape(setting)
          ? await aiFetch(setting.useProxy, chatUrl(upstreamOf(setting), { ...setting, model }), { method: 'POST', headers: chatHeaders(apiKey), body: JSON.stringify({ max_tokens: 8, messages: [{ role: 'user', content: 'ping' }] }) })
          : await ping(setting, apiKey, model);
        return res.ok ? { ok: true, message: 'Microsoft Foundry に接続できました', models: names, model } : { ok: false, message: await httpReason(res, apiKey) };
      }
      // B-172 API キーだけで確かめられるように、先にモデルの一覧を取り、モデルがまだなければ一覧の先頭で問い合わせる。一覧を取れなければ返さない（B-087・B-109）
      const listed = await listModels(setting, apiKey);
      const models = typeof listed !== 'string' ? listed : undefined;
      const model = setting.model || models?.[0] || DEFAULT_MODEL;
      const res = await ping(setting, apiKey, model);
      if (!res.ok) return { ok: false, message: await httpReason(res, apiKey) };
      return { ok: true, message: 'Anthropic に接続できました', model, ...(models ? { models } : {}) };
    } catch (e) {
      return { ok: false, message: errReason(e, apiKey) };
    }
  },

  async run(setting, apiKey, project, task, prompt, progress): Promise<AiOutput> {
    let text = '';
    // BR-24 WebFetch・WebSearch は使わせない（業務データを設定の AI サービスのほかに送らない）。作業場所の外はコンテナに入れないので見えない
    // B-064 Skill: 作業場所のスターターキットのスキルを読ませる
    // B-092 6. のレビューは /code-review・/security-review を流す。/code-review はサブエージェント（Task）と指摘の報告（ReportFindings）を使う
    const commands = task.kind === 'review' && task.kinds ? reviewCommands(task.kinds) : [];
    const TOOLS = ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'Bash', 'Skill', ...(commands.length ? ['Task', 'ReportFindings'] : [])];
    const root = '/work';
    const token = randomBytes(24).toString('hex');
    openRelay(token, setting, apiKey);
    // コンテナに渡すのは中継の URL と使い捨てのトークンだけ。接続先（Anthropic・Microsoft Foundry）は中継が決める
    const env = { ANTHROPIC_BASE_URL: relayUrl(), ANTHROPIC_API_KEY: token, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
    try {
      // コマンドは 1 回に 1 つずつ渡し（コマンドの後ろに文を足すと、コマンドの引数になる）、前の回が終わってから次を渡す
      const turns = [...commands, `${prompt}\n\n作業が終わったら、最後に結果を 1 つの JSON（コードブロック）で出力してください。`];
      let finished = 0; // 終わった回の数
      let wake: (() => void) | null = null;
      async function* input(): AsyncGenerator<SDKUserMessage> {
        for (const [i, content] of turns.entries()) {
          while (finished < i) await new Promise<void>((r) => { wake = r; });
          if (i < commands.length) log(`AI にコマンドを流します ${content}`, 'ai');
          yield { type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, session_id: '' } as SDKUserMessage;
        }
      }
      const stream = query({
        prompt: commands.length ? input() : turns[0],
        options: {
          cwd: root,
          model: setting.model, // Microsoft Foundry ではデプロイ名
          tools: TOOLS,
          // BR-29 作業場所（/work）の CLAUDE.md・スキル・設定だけを読ませる（B-064）。サーバの利用者の設定とソフトウェアファウンドリの CLAUDE.md はコンテナに入れないので読めない
          settingSources: ['project'],
          skills: 'all',
          canUseTool: async (name, input) => (TOOLS.includes(name) ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: 'この道具は使えません' }),
          permissionMode: 'default', // allowedTools に入れると canUseTool を通らないため、許可は canUseTool だけで決める
          env,
          // SDK が足す CLI の設定（CLAUDE_CODE_ENTRYPOINT など）も渡す。ソフトウェアファウンドリの環境変数は渡さない
          spawnClaudeCodeProcess: (o) => ws.spawnAiInSandbox(project.id, o.args, sdkEnv(o.env, env)),
        },
      });
      const editing = new Map<string, string>(); // 編集の道具の ID → ファイル（結果が返ったら、そのファイルの行を ✓ にする。B-115）
      for await (const msg of stream) {
        if (msg.type === 'user' && Array.isArray(msg.message.content)) {
          for (const c of msg.message.content) {
            const file = c.type === 'tool_result' ? editing.get(c.tool_use_id) : undefined;
            if (file !== undefined) { editing.delete((c as { tool_use_id: string }).tool_use_id); await progress.edited(file); }
          }
        }
        if (msg.type === 'assistant') {
          // FR-10 AI が使った道具と対象のファイル名だけを記録する（中身は出さない）。FR-101 処理中のモーダルにも出す
          for (const c of msg.message.content) {
            if (c.type === 'tool_use') {
              const input = c.input as { file_path?: string; path?: string; pattern?: string; command?: string };
              const target = input.file_path ?? input.pattern ?? input.path ?? input.command ?? '';
              log(`AI の道具 ${c.name} ${c.name === 'Bash' ? commandHead(target) : target}`, 'ai');
              const activity = activityOf(c.name, target, root);
              if (activity.startsWith(EDITING)) editing.set(c.id, activity.slice(EDITING.length));
              await progress.activity(activity);
            }
          }
        }
        if (msg.type === 'result') {
          log(`AI の作業が終わりました subtype=${msg.subtype} turns=${msg.num_turns} ${Math.round(msg.duration_ms / 1000)}s`, 'ai');
          if (msg.subtype !== 'success') throw new Error(`AI の作業が途中で止まりました（${msg.subtype}）`);
          text = msg.result;
          finished += 1;
          const go = wake as (() => void) | null;
          wake = null;
          go?.();
        }
      }
    } finally {
      closeRelay(token);
      ws.stopAiInSandbox(project.id);
    }
    // B-122 ソフトウェアファウンドリはここではテストを流さない（結果を使わないため）。テストの結果は、テストの段階で流して決める（BR-37）
    return (usesJson(task) ? lastJson(text) : {}) as AiOutput;
  },
};

// SDK が CLI に渡す環境変数のうち、CLI の設定だけを通す（PATH・HOME などソフトウェアファウンドリの側の値はコンテナに持ち込まない）
function sdkEnv(given: Record<string, string | undefined>, ours: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(given)) if (v !== undefined && /^(CLAUDE_|DISABLE_|MAX_|MCP_)/.test(k)) out[k] = v;
  return { ...out, ...ours };
}

// B-170 Azure OpenAI の形のデプロイの一覧（この API は古い版 2022-12-01 にだけある）。取れなければ理由の文字列
async function listDeployments(setting: AiConn, apiKey: string): Promise<string[] | string> {
  try {
    const res = await aiFetch(setting.useProxy, `${upstreamOf(setting)}/openai/deployments?api-version=2022-12-01`, { headers: chatHeaders(apiKey) });
    if (!res.ok) return await httpReason(res, apiKey);
    const ids = ((await res.json()) as { data?: { id?: unknown }[] }).data?.map((d) => d.id).filter((id): id is string => typeof id === 'string');
    return ids?.length ? [...new Set(ids)] : 'デプロイがありません';
  } catch (e) {
    return errReason(e, apiKey);
  }
}

// B-170 接続できなかった理由。HTTP の状態コードと、AI サービスが返したエラーの文（300 文字まで）。API キーは伏せる（BR-20）
const hide = (text: string, apiKey: string) => (apiKey ? text.split(apiKey).join('***') : text);
async function httpReason(res: Response, apiKey: string): Promise<string> {
  const text = await res.text().catch(() => '');
  let msg: unknown = text;
  try {
    const j = JSON.parse(text) as { error?: { message?: unknown } | string; message?: unknown };
    msg = (typeof j.error === 'object' ? j.error?.message : j.error) ?? j.message ?? text;
  } catch { /* JSON でなければ文字のまま（HTML ならタグを外す） */ }
  const clean = String(msg).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
  return hide(clean ? `HTTP ${res.status}: ${clean}` : `HTTP ${res.status}`, apiKey);
}
// 届かなかったとき（fetch failed など）は、わけを分けて出す（B-164）。分けられないときは、わけ（cause）も添える
function errReason(e: unknown, apiKey: string): string {
  const net = netReason(e);
  if (net) return hide(net, apiKey);
  const err = e as Error & { cause?: { code?: unknown; message?: unknown } };
  const cause = err.cause ? [err.cause.code, err.cause.message].filter((x) => typeof x === 'string' && x).join(': ') : '';
  return hide(cause ? `${err.message}（${cause}）` : err.message, apiKey);
}

// B-087 Models API でモデルの ID の一覧を取る。取れなければ理由の文字列（画面は前の選択肢のまま）
async function listModels(setting: AiConn, apiKey: string): Promise<string[] | string> {
  try {
    const res = await aiFetch(setting.useProxy, `${upstreamOf(setting)}/v1/models?limit=1000`, { headers: { ...keyHeaders(apiKey, setting), 'anthropic-version': '2023-06-01' } });
    if (!res.ok) return await httpReason(res, apiKey);
    const ids = ((await res.json()) as { data?: { id?: unknown }[] }).data?.map((m) => m.id).filter((id): id is string => typeof id === 'string');
    return ids?.length ? ids : 'モデルがありません';
  } catch (e) {
    return errReason(e, apiKey);
  }
}
// B-172 モデルの一覧を取れず、まだモデルを選んでいないときに問い合わせるモデル
const DEFAULT_MODEL = 'claude-opus-5-5';
// Messages API に短い問い合わせを送る（Anthropic と、Microsoft Foundry の Anthropic の形。B-170）
const ping = (setting: AiConn, apiKey: string, model: string) => aiFetch(setting.useProxy, `${upstreamOf(setting)}/v1/messages`, {
  method: 'POST',
  headers: { ...keyHeaders(apiKey, setting), 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
  body: JSON.stringify({ model, max_tokens: 8, messages: [{ role: 'user', content: 'ping' }] }),
});
