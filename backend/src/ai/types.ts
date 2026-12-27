import path from 'node:path';
import type { AiSetting, AiTestResult, DesignSystem, FileKind, JobLine, ProposalChange, ReviewRange, ReviewTarget } from '../../../shared/types.js';

// 接続先だけ（ソフトウェアファウンドリの設定とプロジェクトの接続で共通。BR-38。B-076）
// B-170 useProxy: 接続ごとにプロキシを通すか。models: Microsoft Foundry でデプロイの一覧を取れないときに使うデプロイ名（入れたものか保存してあるもの）
export type AiConn = Pick<AiSetting, 'provider' | 'endpoint' | 'model' | 'apiVersion' | 'useProxy'> & { apiFormat?: AiSetting['apiFormat'] } & { models?: string[] | null };

// features: 作るアプリの汎用的な機能（FR-130。B-181）。aiModel: プロジェクトで選んだモデル（FR-128。B-174）。notes: ファイルごとの補足説明（FR-129。B-177）。usesAi: 汎用的な機能で「生成 AI の利用」を選んだ（BR-49。B-194）
export interface AiProject { id: number; folder: string; appName: string; designSystem: DesignSystem | null; protoVersion: number; aiModel: string | null; notes: { kind: FileKind; fileName: string; note: string }[]; features: string[]; usesAi?: boolean; }

export type AiTask =
  | { kind: 'estimate' }
  | { kind: 'questions'; count: number; direction?: string; current?: { category: string; text: string }[] } // direction・current: 質問の趣旨と、作り直す前の質問（FR-139。B-004）
  | { kind: 'planningDocs'; answers: { q: string; a: string }[] }
  | { kind: 'prototype'; designSystem: DesignSystem; version: number; fix?: string }
  | { kind: 'specsQuestions'; count?: number; direction?: string; current?: { category: string; text: string }[] } // count・direction・current: 質問の更新のとき（FR-139。B-004）
  | { kind: 'specs'; answers: { q: string; a: string; phase: '1→10' | '10→100' }[] } // phase: 実施するフェーズ（B-183）
  | { kind: 'proposal'; title: string; section: string; ask: string }
  | { kind: 'sectionFix'; title: string; section: string; ask: string }
  | { kind: 'plan' }
  | { kind: 'build'; note: string }
  | { kind: 'review'; kinds?: ReviewTarget[]; range?: ReviewRange; previous?: { code: string; text: string }[] } // kinds: 流す /code-review・/security-review（6. は選んだもの、5. は両方。B-092・B-124）。previous: もう一度のレビューで渡す前の回の指摘（BR-41。B-101）
  | { kind: 'fix'; findings: { code: string; text: string; isAcceptance: boolean }[]; scope: 'review' | 'test' }
  | { kind: 'improvePlan'; backlogNo: string; text: string; fix?: string };

export interface QuestionDraft { category: string; text: string; options: string[]; }
export interface ReviewItemDraft { title: string; path: string; heading: string; } // summary・points は作らせない（B-073）
export interface FindingDraft { code: string; text: string; why: string; isAcceptance: boolean; }

export interface AiOutput {
  unknowns?: number;
  files?: { name: string; summary: string }[]; // estimate のファイルごとの分析結果（FR-129。B-177）
  questions?: QuestionDraft[];
  items?: ReviewItemDraft[];
  changes?: ProposalChange[];
  full?: string;
  findings?: FindingDraft[];
  planFull?: string;
}

// AI の最後の文から JSON を取り出す（最後のコードブロック。なければ最後の { 〜 }）。読めなければ理由を付けて止める
// ファイルを作るだけで、結果の JSON を使わない処理。テストの結果の修正は流したテストの JUnit XML で（BR-37）、レビューの指摘の修正は続けて行うもう一度のレビューで決める（BR-41）
const NO_JSON = new Set<AiTask['kind']>(['planningDocs', 'prototype', 'specs', 'build', 'fix']); // B-184 specs のタブはソフトウェアファウンドリが見出しから作る
export const usesJson = (task: AiTask) => !NO_JSON.has(task.kind);

export function lastJson(text: string): unknown {
  const blocks = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]);
  const src = blocks.length ? blocks[blocks.length - 1] : /\{[\s\S]*\}/.exec(text)?.[0];
  if (!src) throw new Error(`AI の結果に JSON がありません（${text.length} 文字）`);
  try { return JSON.parse(src); } catch (e) { throw new Error(`AI の結果の JSON を読めません: ${(e as Error).message}`); }
}

// FR-101 処理の進み具合（B-031）。enter: 名前の区切りへ進む（予定になければ、いまの行の後に足す。済んだ行には戻らない）
// activity: AI が読み書きしているファイル（中身は入れない）。enter（counts のとき）と activity（null でないとき）で処理数を 1 つ数える（B-046）
export interface Progress {
  enter(text: string, counts?: boolean): Promise<void>;
  activity(text: string | null): Promise<void>;
  add(lines: JobLine[]): Promise<void>; // 予定の行を後ろに足す（B-053）
  edited(file: string): Promise<void>; // AI がファイルの編集を終えた（道具の結果が返った）。そのファイルの行を ✓ にする（B-115）
}

// 処理中のモーダルに出す、いまの作業（ファイル名は作業場所からの相対パス。中身は出さない）
// target: 読み書きするファイル、または探している対象（ファイル名の型・検索の語）
export const EDITING = '編集しています: ';
// FR-101 AI がファイルを書く処理の、最初の読み取りの行（B-115）
export const READ_LINE = '資料とコードの読み取り';
export function activityOf(tool: string, target: string, root: string): string {
  const rel = root && target.startsWith(root) ? path.relative(root, target) || '.' : target;
  if (tool === 'Read' || tool === 'read_file') return `読んでいます: ${rel}`;
  if (tool === 'Write' || tool === 'Edit' || tool === 'write_file') return `${EDITING}${rel}`;
  if (tool === 'Bash') return `コマンドを動かしています: ${commandHead(target)}`;
  return rel ? `探しています: ${rel}` : '探しています';
}

// B-063 コマンドは最初の 2 語だけを出す（引数に業務データが入りうるため）
export const commandHead = (cmd: string) => cmd.trim().split(/\s+/).slice(0, 2).join(' ');

// FR-101 区切りの中の進み具合のため、AI に最初に作業の手順を立てさせる
export interface AiRunner {
  run(setting: AiConn, apiKey: string, project: AiProject, task: AiTask, prompt: string, progress: Progress): Promise<AiOutput>;
  test(setting: AiConn, apiKey: string): Promise<AiTestResult>;
}
