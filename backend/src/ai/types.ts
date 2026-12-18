import path from 'node:path';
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

// FR-101 処理の進み具合（B-031）。enter: 名前の区切りへ進む（予定になければ、いまの行の後に足す。済んだ行には戻らない）
// activity: AI が読み書きしているファイル（中身は入れない）
export interface Progress {
  enter(text: string, counts?: boolean): Promise<void>;
  activity(text: string | null): Promise<void>;
  steps(done: number, total: number): Promise<void>; // AI が立てた作業の手順のうち済んだ数（区切りの中の進み具合）
  setLast(text: string): Promise<void>;
}

// 処理中のモーダルに出す、いまの作業（ファイル名は作業場所からの相対パス。中身は出さない）
// target: 読み書きするファイル、または探している対象（ファイル名の型・検索の語）
export function activityOf(tool: string, target: string, root: string): string {
  const rel = root && target.startsWith(root) ? path.relative(root, target) || '.' : target;
  if (tool === 'Read' || tool === 'read_file') return `読んでいます: ${rel}`;
  if (tool === 'Write' || tool === 'Edit' || tool === 'write_file') return `編集しています: ${rel}`;
  return rel ? `探しています: ${rel}` : '探しています';
}

// FR-101 区切りの中の進み具合のため、AI に最初に作業の手順を立てさせる
export const PLAN_STEPS = '作業を始める前に、作業の手順を立てて道具（TodoWrite または update_plan）で書き、手順を 1 つ済ませるたびに済みにしてください。手順は日本語で書いてください。';

export interface AiRunner {
  run(setting: AiSetting, apiKey: string, project: AiProject, task: AiTask, prompt: string, progress: Progress): Promise<AiOutput>;
  test(setting: AiSetting, apiKey: string): Promise<{ ok: boolean; message: string }>;
}
