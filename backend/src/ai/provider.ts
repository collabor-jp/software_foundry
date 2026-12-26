import type { AiSetting, AiTestResult } from '../../../shared/types.js';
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
// ソフトウェアファウンドリの設定のうち、使う接続（どのプロジェクトもこれを使う。B-082・B-109・B-170）
export function settingOf(): Saved {
  const s = data.findOne<Saved>('ai_settings', { active: true });
  if (!s) throw conflict(MSG.E42);
  return s;
}
// FR-128 使う接続のモデルの一覧（選択肢）。一覧がなければ接続のモデルだけ（B-174）
export const modelChoices = (s: Pick<AiSetting, 'model' | 'models'>): string[] => (s.models?.length ? [...new Set([...s.models, s.model])] : [s.model]);
// FR-128 プロジェクトで選んだモデル。選んでいないか、使う接続の一覧にないときは接続のモデル（B-174）
export const modelOf = (s: Pick<AiSetting, 'model' | 'models'>, chosen: string | null): string => (chosen && modelChoices(s).includes(chosen) ? chosen : s.model);
// B-109 1 つの処理は、始めたときの接続とモデルで最後まで動かす（途中で切り替えても、次に始める処理から使う。BR-26・FR-128）
const pinned = new WeakMap<Progress, Saved>();

// FR-101 aiLine: この呼び出しの行（予定になければ足す。処理数に数える）
export async function runAi(project: AiProject, task: AiTask, progress: Progress, aiLine: string): Promise<AiOutput> {
  const first = !pinned.has(progress);
  const s = pinned.get(progress) ?? (() => { const c = settingOf(); return { ...c, model: modelOf(c, project.aiModel) }; })(); // FR-128 接続は変えず、モデルだけプロジェクトで選んだものにする
  pinned.set(progress, s);
  const key = await getSecret(s.secretRef);
  ws.ensureKit(project.id, project.appName); // FR-111
  const prompt = await buildPrompt(project, task);
  // FR-101 ファイルを書く処理の最初の呼び出しは、読み取りの行から始め、AI が最初にファイルを編集し始めたら主な作業の行に進める（B-115）
  const tracked = first && WRITES.has(task.kind) ? readThenWrite(progress, aiLine) : progress;
  if (tracked === progress) await progress.enter(aiLine, true);
  else await progress.enter(READ_LINE, true);
  log(`AI に頼みます kind=${task.kind} connection=${s.id} provider=${AI_PROVIDER === 'fake' ? 'fake' : s.provider} model=${s.model} 指示 ${prompt.length} 文字`, 'ai');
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

// BR-26 使う接続が、接続できたと記録されているか（B-082・B-109・B-170）
export function aiReady(): boolean {
  return !!data.findOne<AiSetting>('ai_settings', { active: true })?.verifiedAt;
}
export function requireAiReady(): void {
  if (!aiReady()) throw conflict(MSG.E43);
}

// 確かめた結果を記録する。理由に API キーは入れない（BR-20）。取れたモデルの一覧も記録する（取れなければ前のまま。B-109）
export function recordVerify(id: number, r: AiTestResult): void {
  data.update('ai_settings', { id }, { verifiedAt: r.ok ? nowIso() : null, verifyError: r.ok ? null : r.message, ...(r.ok && r.models ? { models: r.models } : {}) });
}

// FR-09 保存してあるすべての接続を確かめ直す（起動したとき・AI の処理が失敗したとき。B-109・B-170）
export async function verifyAll(): Promise<void> {
  for (const s of data.find<Saved>('ai_settings')) {
    let r: AiTestResult;
    try { r = await testConnection(s, await getSecret(s.secretRef)); } catch (e) { r = { ok: false, message: (e as Error).message }; }
    recordVerify(s.id, r);
    log(`ai verify connection=${s.id} provider=${s.provider} ok=${r.ok}`);
  }
}

// B-028 作ったアプリの中で使う AI の設定はソフトウェアファウンドリで持たない。前に保存した行と API キーを、起動したときに消す
// B-170 データベースを作り直すときに消した前の形の設定の API キーも、ここで消す（B-082 のプロジェクトの接続も）
export async function dropAppSetting(): Promise<void> {
  for (const ref of data.droppedAiSecrets.splice(0)) {
    await deleteSecret(ref);
    log('前の形の生成 AI の設定を消しました。システム管理の「生成AIプロバイダ」で接続を作り直してください（B-170）');
  }
  // B-082 なくしたプロジェクトごとの生成 AI の接続（B-076）の API キーを消す
  for (const ref of data.droppedProjectAiSecrets.splice(0)) {
    await deleteSecret(ref);
    log('プロジェクトの生成 AI の接続の API キーを消しました。ソフトウェアファウンドリの設定を使います（B-082）');
  }
}

// B-170 接続できなかったときは、理由をバックエンドのログ（コンソール）にも出す（理由に API キーは入れない。BR-20）
export async function testConnection(s: AiConn, apiKey: string): Promise<AiTestResult> {
  const r = await runner().test(s, apiKey);
  if (!r.ok) log(`生成 AI に接続できませんでした provider=${s.provider}（${r.message}）`, 'error');
  return r;
}
