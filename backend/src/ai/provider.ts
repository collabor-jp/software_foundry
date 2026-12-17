import type { AiSetting, AiTarget } from '../../../shared/types.js';
import { AI_PROVIDER } from '../config.js';
import * as data from '../db.js';
import { getSecret } from '../aws.js';
import { conflict } from '../errors.js';
import { MSG } from '../messages.js';
import { buildPrompt } from './prompts/index.js';
import { anthropic } from './anthropic.js';
import { aoai } from './aoai.js';
import { fake } from './fake.js';
import type { AiOutput, AiProject, AiRunner, AiTask } from './types.js';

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

export async function runAi(project: AiProject, task: AiTask, progress: (i: number) => Promise<void>): Promise<AiOutput> {
  const s = settingOf('factory');
  const key = await getSecret(s.secretRef);
  const prompt = await buildPrompt(project, task);
  return runner(s).run(s, key, project, task, prompt, progress);
}

export async function testConnection(s: AiSetting, apiKey: string): Promise<{ ok: boolean; message: string }> {
  return runner(s).test(s, apiKey);
}
