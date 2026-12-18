import type { AiSetting, AiTarget } from '../../../shared/types.js';
import { AI_PROVIDER } from '../config.js';
import * as data from '../db.js';
import { getSecret } from '../aws.js';
import { conflict } from '../errors.js';
import { MSG } from '../messages.js';
import { nowIso } from '../dates.js';
import { log } from '../log.js';
import { buildPrompt } from './prompts/index.js';
import { anthropic } from './anthropic.js';
import { aoai } from './aoai.js';
import { fake } from './fake.js';
import { normalize } from './normalize.js';
import type { AiOutput, AiProject, AiRunner, AiTask, Progress } from './types.js';

// AI サービスの呼び出しはここだけ。テストでは AI_PROVIDER=fake で偽の AI に差し替える
function runner(s: AiSetting): AiRunner {
  if (AI_PROVIDER === 'fake') return fake;
  return s.provider === 'aoai' ? aoai : anthropic;
}

export function settingOf(target: AiTarget): AiSetting & { secretRef: string } {
  const s = data.findOne<AiSetting & { secretRef: string }>('ai_settings', { target });
  if (!s) throw conflict(MSG.E42);
  return s;
}

// FR-101 aiLine: この呼び出しの行（予定になければ足す。% の分母に数える）
export async function runAi(project: AiProject, task: AiTask, progress: Progress, aiLine: string): Promise<AiOutput> {
  const s = settingOf('factory');
  const key = await getSecret(s.secretRef);
  const prompt = await buildPrompt(project, task);
  await progress.enter(aiLine, true);
  log(`AI に頼みます kind=${task.kind} provider=${AI_PROVIDER === 'fake' ? 'fake' : s.provider} model=${s.model ?? s.deployment ?? ''} 指示 ${prompt.length} 文字`, 'ai');
  return normalize(task, await runner(s).run(s, key, project, task, prompt, progress));
}

const TARGETS: AiTarget[] = ['factory', 'app'];

// BR-26 2 つの生成 AI の設定が、どちらも接続できたと記録されているか
export function aiReady(): boolean {
  return TARGETS.every((target) => !!data.findOne<AiSetting>('ai_settings', { target })?.verifiedAt);
}
export function requireAiReady(): void {
  if (!aiReady()) throw conflict(MSG.E43);
}

// 確かめた結果を記録する。理由に API キーは入れない（BR-20）
export function recordVerify(target: AiTarget, r: { ok: boolean; message: string }): void {
  data.update('ai_settings', { target }, { verifiedAt: r.ok ? nowIso() : null, verifyError: r.ok ? null : r.message });
}

// FR-09 保存してある 2 つの設定の接続を確かめ直す（起動したとき・AI の処理が失敗したとき）
export async function verifyAll(): Promise<void> {
  for (const target of TARGETS) {
    const s = data.findOne<AiSetting & { secretRef: string }>('ai_settings', { target });
    if (!s) continue;
    let r: { ok: boolean; message: string };
    try { r = await testConnection(s, await getSecret(s.secretRef)); } catch (e) { r = { ok: false, message: (e as Error).message }; }
    recordVerify(target, r);
    log(`ai verify target=${target} ok=${r.ok}`);
  }
}

export async function testConnection(s: AiSetting, apiKey: string): Promise<{ ok: boolean; message: string }> {
  return runner(s).test(s, apiKey);
}
