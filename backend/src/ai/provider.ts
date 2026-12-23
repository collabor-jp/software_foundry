import type { AiProvider, AiSetting, AiTestResult } from '../../../shared/types.js';
import { AI_PROVIDER } from '../config.js';
import * as data from '../db.js';
import { deleteSecret, getSecret } from '../aws.js';
import { conflict } from '../errors.js';
import { MSG } from '../messages.js';
import { nowIso } from '../dates.js';
import { log } from '../log.js';
import { buildPrompt } from './prompts/index.js';
import * as ws from '../workspace.js';
import { anthropic } from './anthropic.js';
import { fake } from './fake.js';
import { normalize } from './normalize.js';
import { EDITING, READ_LINE, type AiConn, type AiOutput, type AiProject, type AiRunner, type AiTask, type Progress } from './types.js';

// AI サービスの呼び出しはここだけ。テストでは AI_PROVIDER=fake で偽の AI に差し替える
// B-062 Anthropic も Microsoft Foundry も、同じ Claude Agent SDK で動かす（接続先は anthropic.ts で切り替える）
function runner(): AiRunner {
  return AI_PROVIDER === 'fake' ? fake : anthropic;
}

type Saved = AiSetting & { secretRef: string };
// ソフトウェアファウンドリの設定のうち、使うプロバイダのもの（どのプロジェクトもこれを使う。B-082・B-109）
export function settingOf(): Saved {
  const s = data.findOne<Saved>('ai_settings', { active: true });
  if (!s) throw conflict(MSG.E42);
  return s;
}
// B-109 1 つの処理は、始めたときのプロバイダで最後まで動かす（途中で切り替えても、次に始める処理から使う。BR-26）
const pinned = new WeakMap<Progress, Saved>();

// FR-101 aiLine: この呼び出しの行（予定になければ足す。処理数に数える）
export async function runAi(project: AiProject, task: AiTask, progress: Progress, aiLine: string): Promise<AiOutput> {
  const first = !pinned.has(progress);
  const s = pinned.get(progress) ?? settingOf();
  pinned.set(progress, s);
  const key = await getSecret(s.secretRef);
  ws.ensureKit(project.id, project.appName); // FR-111
  const prompt = await buildPrompt(project, task);
  // FR-101 ファイルを書く処理の最初の呼び出しは、読み取りの行から始め、AI が最初にファイルを編集し始めたら主な作業の行に進める（B-115）
  const tracked = first && WRITES.has(task.kind) ? readThenWrite(progress, aiLine) : progress;
  if (tracked === progress) await progress.enter(aiLine, true);
  else await progress.enter(READ_LINE, true);
  log(`AI に頼みます kind=${task.kind} provider=${AI_PROVIDER === 'fake' ? 'fake' : s.provider} model=${s.model} 指示 ${prompt.length} 文字`, 'ai');
  return normalize(task, await runner().run(s, key, project, task, prompt, tracked));
}
const WRITES = new Set<AiTask['kind']>(['build', 'fix']);
function readThenWrite(progress: Progress, aiLine: string): Progress {
  let writing = false;
  return {
    ...progress,
    async activity(text) {
      if (!writing && text?.startsWith(EDITING)) { writing = true; await progress.enter(aiLine, false); }
      await progress.activity(text);
    },
  };
}

// BR-26 使うプロバイダの設定が、接続できたと記録されているか（B-082・B-109）
export function aiReady(): boolean {
  return !!data.findOne<AiSetting>('ai_settings', { active: true })?.verifiedAt;
}
export function requireAiReady(): void {
  if (!aiReady()) throw conflict(MSG.E43);
}

// 確かめた結果を記録する。理由に API キーは入れない（BR-20）。取れたモデルの一覧も記録する（取れなければ前のまま。B-109）
export function recordVerify(provider: AiProvider, r: AiTestResult): void {
  data.update('ai_settings', { provider }, { verifiedAt: r.ok ? nowIso() : null, verifyError: r.ok ? null : r.message, ...(r.ok && r.models ? { models: r.models } : {}) });
}

// FR-09 保存してあるプロバイダの設定の接続を確かめ直す（起動したとき・AI の処理が失敗したとき。B-109）
export async function verifyAll(): Promise<void> {
  for (const s of data.find<Saved>('ai_settings')) {
    let r: AiTestResult;
    try { r = await testConnection(s, await getSecret(s.secretRef)); } catch (e) { r = { ok: false, message: (e as Error).message }; }
    recordVerify(s.provider, r);
    log(`ai verify provider=${s.provider} ok=${r.ok}`);
  }
}

// B-028 作ったアプリの中で使う AI の設定はソフトウェアファウンドリで持たない。前に保存した行と API キーを、起動したときに消す
// B-062 データベースを作り直すときに消した AOAI の設定の API キーも、ここで消す（B-082 のプロジェクトの接続も）
export async function dropAppSetting(): Promise<void> {
  for (const ref of data.droppedAiSecrets.splice(0)) {
    await deleteSecret(ref);
    log('AOAI の生成 AI の設定を消しました。Microsoft Foundry か Anthropic を入れ直してください（B-062）');
  }
  // B-082 なくしたプロジェクトごとの生成 AI の接続（B-076）の API キーを消す
  for (const ref of data.droppedProjectAiSecrets.splice(0)) {
    await deleteSecret(ref);
    log('プロジェクトの生成 AI の接続の API キーを消しました。ソフトウェアファウンドリの設定を使います（B-082）');
  }
}

export async function testConnection(s: AiConn, apiKey: string): Promise<AiTestResult> {
  return runner().test(s, apiKey);
}
