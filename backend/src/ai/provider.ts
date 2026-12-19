import type { AiSetting, AiTarget, ProjectAiSetting } from '../../../shared/types.js';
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
import type { AiConn, AiOutput, AiProject, AiRunner, AiTask, Progress } from './types.js';

// AI サービスの呼び出しはここだけ。テストでは AI_PROVIDER=fake で偽の AI に差し替える
// B-062 Anthropic も Microsoft Foundry も、同じ Claude Agent SDK で動かす（接続先は anthropic.ts で切り替える）
function runner(): AiRunner {
  return AI_PROVIDER === 'fake' ? fake : anthropic;
}

// BR-38 プロジェクトが使う接続（ファクトリーの設定か、プロジェクトの接続。B-076）。行がなければ null（未設定）
export type ProjectConn = { source: 'factory' | 'own'; conn: AiConn; secretRef: string; verifiedAt: string | null };
export function projectAiRow(projectId: number): (ProjectAiSetting & { secretRef: string | null }) | undefined {
  return data.findOne<ProjectAiSetting & { secretRef: string | null }>('project_ai_settings', { projectId });
}
export function connOf(projectId: number): ProjectConn | null {
  const r = projectAiRow(projectId);
  if (!r) return null;
  if (r.source === 'own') return { source: 'own', conn: { provider: r.provider as AiSetting['provider'], endpoint: r.endpoint, model: r.model as string }, secretRef: r.secretRef as string, verifiedAt: r.verifiedAt };
  const f = data.findOne<AiSetting & { secretRef: string }>('ai_settings', { target: 'factory' });
  return f ? { source: 'factory', conn: f, secretRef: f.secretRef, verifiedAt: f.verifiedAt } : null;
}

// FR-101 aiLine: この呼び出しの行（予定になければ足す。処理数に数える）
export async function runAi(project: AiProject, task: AiTask, progress: Progress, aiLine: string): Promise<AiOutput> {
  const c = connOf(project.id);
  if (!c) throw conflict(MSG.E43);
  const s = c.conn;
  const key = await getSecret(c.secretRef);
  ws.ensureKit(project.id, project.appName); // FR-111
  const prompt = await buildPrompt(project, task);
  await progress.enter(aiLine, true);
  log(`AI に頼みます kind=${task.kind} provider=${AI_PROVIDER === 'fake' ? 'fake' : s.provider} model=${s.model} 指示 ${prompt.length} 文字`, 'ai');
  return normalize(task, await runner().run(s, key, project, task, prompt, progress));
}

// BR-26 そのプロジェクトの生成 AI の接続が、接続できたと記録されているか（ファクトリーの設定を使うなら、ファクトリーの設定。B-076）
export function aiReady(projectId: number): boolean {
  return !!connOf(projectId)?.verifiedAt;
}
export function requireAiReady(projectId: number): void {
  if (!aiReady(projectId)) throw conflict(MSG.E43);
}

// 確かめた結果を記録する。理由に API キーは入れない（BR-20）
export function recordVerify(target: AiTarget, r: { ok: boolean; message: string }): void {
  data.update('ai_settings', { target }, { verifiedAt: r.ok ? nowIso() : null, verifyError: r.ok ? null : r.message });
}

// FR-09 AI の処理が失敗したときに、そのプロジェクトが使う接続を確かめ直す（B-076）
export async function verifyProject(projectId: number): Promise<void> {
  const c = connOf(projectId);
  if (!c) return;
  if (c.source === 'factory') { await verifyAll(); return; }
  let r: { ok: boolean; message: string };
  try { r = await testConnection(c.conn, await getSecret(c.secretRef)); } catch (e) { r = { ok: false, message: (e as Error).message }; }
  data.update('project_ai_settings', { projectId }, { verifiedAt: r.ok ? nowIso() : null, verifyError: r.ok ? null : r.message });
  log(`ai verify project=${projectId} ok=${r.ok}`);
}

// FR-09 ファクトリーの設定の接続を確かめ直す（起動したとき・それを使うプロジェクトの AI の処理が失敗したとき）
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

export async function testConnection(s: AiConn, apiKey: string): Promise<{ ok: boolean; message: string }> {
  return runner().test(s, apiKey);
}
