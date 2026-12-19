import type { AiSetting, AiTarget } from '../../../shared/types.js';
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
import type { AiOutput, AiProject, AiRunner, AiTask, Progress } from './types.js';

// AI サービスの呼び出しはここだけ。テストでは AI_PROVIDER=fake で偽の AI に差し替える
// B-062 Anthropic も Microsoft Foundry も、同じ Claude Agent SDK で動かす（接続先は anthropic.ts で切り替える）
function runner(): AiRunner {
  return AI_PROVIDER === 'fake' ? fake : anthropic;
}

export function settingOf(target: AiTarget): AiSetting & { secretRef: string } {
  const s = data.findOne<AiSetting & { secretRef: string }>('ai_settings', { target });
  if (!s) throw conflict(MSG.E42);
  return s;
}

// FR-101 aiLine: この呼び出しの行（予定になければ足す。処理数に数える）
export async function runAi(project: AiProject, task: AiTask, progress: Progress, aiLine: string): Promise<AiOutput> {
  const s = settingOf('factory');
  const key = await getSecret(s.secretRef);
  ws.ensureKit(project.id, project.appName); // FR-111
  const prompt = await buildPrompt(project, task);
  await progress.enter(aiLine, true);
  log(`AI に頼みます kind=${task.kind} provider=${AI_PROVIDER === 'fake' ? 'fake' : s.provider} model=${s.model} 指示 ${prompt.length} 文字`, 'ai');
  return normalize(task, await runner().run(s, key, project, task, prompt, progress));
}

// BR-26 ファクトリーが使う生成 AI の設定が、接続できたと記録されているか
export function aiReady(): boolean {
  return !!data.findOne<AiSetting>('ai_settings', { target: 'factory' })?.verifiedAt;
}
export function requireAiReady(): void {
  if (!aiReady()) throw conflict(MSG.E43);
}

// 確かめた結果を記録する。理由に API キーは入れない（BR-20）
export function recordVerify(target: AiTarget, r: { ok: boolean; message: string }): void {
  data.update('ai_settings', { target }, { verifiedAt: r.ok ? nowIso() : null, verifyError: r.ok ? null : r.message });
}

// FR-09 保存してある設定の接続を確かめ直す（起動したとき・AI の処理が失敗したとき）
export async function verifyAll(): Promise<void> {
  const s = data.findOne<AiSetting & { secretRef: string }>('ai_settings', { target: 'factory' });
  if (!s) return;
  let r: { ok: boolean; message: string };
  try { r = await testConnection(s, await getSecret(s.secretRef)); } catch (e) { r = { ok: false, message: (e as Error).message }; }
  recordVerify('factory', r);
  log(`ai verify target=factory ok=${r.ok}`);
}

// B-028 作ったアプリの中で使う AI の設定はファクトリーで持たない。前に保存した行と API キーを、起動したときに消す
// B-062 データベースを作り直すときに消した AOAI の設定の API キーも、ここで消す
export async function dropAppSetting(): Promise<void> {
  for (const ref of data.droppedAiSecrets.splice(0)) {
    await deleteSecret(ref);
    log('AOAI の生成 AI の設定を消しました。Microsoft Foundry か Anthropic を入れ直してください（B-062）');
  }
  const s = data.findOne<{ secretRef: string }>('ai_settings', { target: 'app' });
  if (!s) return;
  await deleteSecret(s.secretRef);
  data.remove('ai_settings', { target: 'app' });
  log('ai_settings の app の設定を消しました（B-028）');
}

export async function testConnection(s: AiSetting, apiKey: string): Promise<{ ok: boolean; message: string }> {
  return runner().test(s, apiKey);
}
