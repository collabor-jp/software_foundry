import type { AppAiProvider, AppAiSetting, AppAiSettingInput, AppAiSettingView, Project } from '../../shared/types.js';
import { deleteSecret, getSecret, putSecret } from './aws.js';
import { findOne, insert, update } from './db.js';
import { MSG } from './messages.js';
import { bad } from './errors.js';
import { nowIso } from './dates.js';

// ===== 作ったアプリの生成 AI の接続（FR-141・BR-49。B-194） =====
// 汎用的な機能で「生成 AI の利用」を選んだプロジェクトで、作った人が入れる。ソフトウェアファウンドリ自身が使う接続（ai_settings。BR-26）とは別のもの。
// API キーは Secrets Manager に置き、画面・API の応答・ログに値を出さない（BR-20）。プレビューと公開中のアプリのコンテナにだけ、環境変数で渡す
const PROVIDERS = new Set<AppAiProvider>(['anthropic', 'foundry']);
const MODEL_MAX = 100;
const secretOf = (projectId: number): string => `factory/app-ai/p${projectId}`;
const rowOf = (projectId: number): AppAiSetting | undefined => findOne<AppAiSetting>('app_ai_settings', { projectId });
const textOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

export const usesAppAi = (project: Project): boolean => project.appFeatures.includes('ai');
export const appAiSaved = (projectId: number): boolean => Boolean(rowOf(projectId));

export function appAiView(projectId: number): AppAiSettingView {
  const row = rowOf(projectId);
  if (!row) {
    return { provider: null, endpoint: null, model: null, hasKey: false, updatedAt: null };
  }
  return { provider: row.provider, endpoint: row.endpoint, model: row.model, hasKey: true, updatedAt: row.updatedAt };
}

interface Checked { provider: AppAiProvider; endpoint: string | null; model: string; apiKey: string }
// 入力の誤りを、欄ごとの文にしてまとめて返す（docs/design-features.md SC-17 の入力項目）
function checkInput(body: unknown, saved: boolean): Checked {
  const input: AppAiSettingInput = typeof body === 'object' && body !== null ? body : {};
  const provider = input.provider && PROVIDERS.has(input.provider) ? input.provider : null;
  const endpoint = textOf(input.endpoint);
  const model = textOf(input.model);
  const apiKey = textOf(input.apiKey);
  const errors = [
    provider ? '' : '接続先を選んでください',
    provider === 'foundry' && !endpoint.startsWith('https://') ? 'https:// で始まる URL を入れてください' : '',
    apiKey || saved ? '' : 'API キーを入れてください',
    model ? '' : 'モデルを入れてください',
    model.length > MODEL_MAX ? `モデルは ${MODEL_MAX} 文字までにしてください` : '',
  ].filter(Boolean);
  if (errors.length > 0 || !provider) {
    throw bad(MSG.E10, errors);
  }
  return { provider, endpoint: provider === 'foundry' ? endpoint : null, model, apiKey };
}

// 保存する（権限と「生成 AI の利用」を選んだかは呼ぶ側で確かめる）。API キーが空なら保存したものを使う
export async function saveAppAi(projectId: number, input: unknown): Promise<AppAiSettingView> {
  const existing = rowOf(projectId);
  const { apiKey, ...fields } = checkInput(input, Boolean(existing));
  if (apiKey) {
    await putSecret(secretOf(projectId), apiKey);
  }
  const row = { ...fields, secretRef: secretOf(projectId), updatedAt: nowIso() };
  if (existing) {
    update('app_ai_settings', { projectId }, row);
  } else {
    insert('app_ai_settings', { projectId, ...row });
  }
  return appAiView(projectId);
}

// プレビューと公開中のアプリのコンテナに渡す環境変数。「生成 AI の利用」を外したか、まだ入れていなければ渡さない。
// 値は docker run の引数に書かず、-e 名前 にして、docker のプロセスの環境から渡す（ps で見えないように。docs/security.md）
export async function appAiEnv(projectId: number): Promise<Record<string, string>> {
  const project = findOne<Project>('projects', { id: projectId });
  const row = project && usesAppAi(project) ? rowOf(projectId) : undefined;
  if (!row) {
    return {};
  }
  return { APP_AI_PROVIDER: row.provider, APP_AI_ENDPOINT: row.endpoint ?? '', APP_AI_API_KEY: await getSecret(row.secretRef), APP_AI_MODEL: row.model };
}
export const envArgs = (env: Record<string, string>): string[] => Object.keys(env).flatMap((name) => ['-e', name]);

// プロジェクトを削除するときに、API キーの置き場も消す（行は deleteProjectRows が消す）
export async function dropAppAiSecret(projectId: number): Promise<void> {
  if (rowOf(projectId)) {
    await deleteSecret(secretOf(projectId));
  }
}
