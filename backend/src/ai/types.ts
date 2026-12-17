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

export interface AiRunner {
  run(setting: AiSetting, apiKey: string, project: AiProject, task: AiTask, prompt: string, progress: (i: number) => Promise<void>): Promise<AiOutput>;
  test(setting: AiSetting, apiKey: string): Promise<{ ok: boolean; message: string }>;
}
