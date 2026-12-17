import type { AiSetting, DesignSystem, ProposalChange } from '../../../shared/types.js';

export interface AiProject { id: number; folder: string; appName: string; designSystem: DesignSystem | null; protoVersion: number; }

export type AiTask =
  | { kind: 'estimate' }
  | { kind: 'questions'; count: number }
  | { kind: 'planningDocs'; answers: { q: string; a: string }[] }
  | { kind: 'prototype'; designSystem: DesignSystem; version: number; fix?: string; layout?: string }
  | { kind: 'specsQuestions' }
  | { kind: 'specs'; answers: { q: string; a: string }[] }
  | { kind: 'proposal'; title: string; section: string; ask: string }
  | { kind: 'sectionFix'; title: string; section: string; ask: string }
  | { kind: 'plan' }
  | { kind: 'build'; note: string }
  | { kind: 'review' }
  | { kind: 'test'; tests: string[] }
  | { kind: 'fix'; findings: { code: string; text: string; isAcceptance: boolean }[]; scope: 'review' | 'test' }
  | { kind: 'improvePlan'; backlogNo: string; text: string; fix?: string };

export interface QuestionDraft { category: string; text: string; options: string[]; }
export interface ReviewItemDraft { title: string; path: string; heading: string; summary: string; points: string[]; }
export interface FindingDraft { code: string; text: string; why: string; isAcceptance: boolean; }

export interface AiOutput {
  unknowns?: number;
  questions?: QuestionDraft[];
  items?: ReviewItemDraft[];
  changes?: ProposalChange[];
  full?: string;
  findings?: FindingDraft[];
  failing?: string[];
  planFull?: string;
}

// AI の最後の文から JSON を取り出す（最後のコードブロック。なければ最後の { 〜 }）。読めなければ理由を付けて止める
// ファイルを作るだけで、結果の JSON を使わない処理
export const NO_JSON = new Set<AiTask['kind']>(['planningDocs', 'prototype', 'build']);

export function lastJson(text: string): unknown {
  const blocks = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]);
  const src = blocks.length ? blocks[blocks.length - 1] : /\{[\s\S]*\}/.exec(text)?.[0];
  if (!src) throw new Error(`AI の結果に JSON がありません（${text.length} 文字）`);
  try { return JSON.parse(src); } catch (e) { throw new Error(`AI の結果の JSON を読めません: ${(e as Error).message}`); }
}

export interface AiRunner {
  run(setting: AiSetting, apiKey: string, project: AiProject, task: AiTask, prompt: string, progress: (i: number) => Promise<void>): Promise<AiOutput>;
  test(setting: AiSetting, apiKey: string): Promise<{ ok: boolean; message: string }>;
}
