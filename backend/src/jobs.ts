import type { Job, JobLine, JobResult } from '../../shared/types.js';
import * as data from './db.js';
import { nowIso } from './dates.js';
import { conflict } from './errors.js';
import { log, logError } from './log.js';
import { MSG } from './messages.js';
import * as ws from './workspace.js';
import { requireAiReady, verifyAll } from './ai/provider.js';
import type { Progress } from './ai/types.js';

export interface JobSpec {
  projectId: number;
  kind: string;
  title: string;
  lines: (string | JobLine)[]; // 文字列はすぐ終わる区切り。% の分母に数える区切りは counted() で渡す
  run: (progress: Progress) => Promise<JobResult>;
  noAi?: boolean; // AI を使わない処理（配布版を作る）
}

// FR-101 % の分母に数える区切り（AI の呼び出し・コンテナの処理）
export const counted = (text: string): JobLine => ({ text, state: 'todo', counts: true });
// AI の処理のほとんどの行：AI が作業する → できた（B-031）
export const aiLines = (aiLine: string, last: string): (string | JobLine)[] => [counted(aiLine), last];

// (済んだ区切りの数 + いまの区切りの中で済んだ手順の割合) ÷ 予定の区切りの数
function percentOf(lines: JobLine[], inside: number): number {
  const c = lines.filter((l) => l.counts);
  if (!c.length) return 0;
  const now = c.some((l) => l.state === 'now') ? inside : 0;
  return Math.min(99, Math.floor(((c.filter((l) => l.state === 'done').length + now) / c.length) * 100));
}

export function enterLine(lines: JobLine[], text: string, counts = false): JobLine[] {
  const out = lines.map((l) => ({ ...l }));
  const cur = out.findIndex((l) => l.state === 'now');
  // 済んだ区切りには戻らない（同じ名前の区切りがもう一度来たら、新しい行として足す）
  const target = out.findIndex((l, k) => l.text === text && l.state !== 'done' && k >= Math.max(cur, 0));
  if (target >= 0) {
    for (let k = 0; k < target; k++) out[k].state = 'done';
    out[target].state = 'now';
    return out;
  }
  // 予定にない区切りは、いまの行の後に足す
  const at = cur < 0 ? out.findIndex((l) => l.state === 'todo') : cur + 1;
  if (cur >= 0) out[cur].state = 'done';
  out.splice(at < 0 ? out.length - 1 : at, 0, { text, state: 'now', counts });
  return out;
}

// BR-19 1 つのプロジェクトで、AI の時間がかかる処理は同時に 1 つだけ
export function startJob(spec: JobSpec): number {
  if (!spec.noAi) requireAiReady(); // BR-26
  if (data.count('jobs', { projectId: spec.projectId, status: 'running' })) throw conflict(MSG.E07);
  const initial: JobLine[] = spec.lines.map((l) => (typeof l === 'string' ? { text: l, state: 'todo', counts: false } : { ...l, state: 'todo' }));
  let id: number;
  try {
    id = data.insert('jobs', { projectId: spec.projectId, kind: spec.kind, title: spec.title, status: 'running', percent: 0, lines: initial, activity: null, startedAt: nowIso() });
  } catch {
    throw conflict(MSG.E07);
  }
  log(`処理を始めました job=${id} project=${spec.projectId} kind=${spec.kind}「${spec.title}」`, 'ai');
  let lines = initial;
  let inside = 0; // いまの区切りの中で、AI が立てた手順のうち済んだ割合（0〜1）
  const save = () => data.update('jobs', { id }, { percent: percentOf(lines, inside), lines });
  // 最後の行（「…ました」）は、終わったときだけ ✓ にする
  const progress: Progress = {
    async enter(text, counts) { lines = enterLine(lines, text, counts); inside = 0; data.update('jobs', { id }, { activity: null }); save(); },
    async steps(done, total) { inside = total > 0 ? Math.min(done, total) / total : 0; save(); },
    async activity(text) { data.update('jobs', { id }, { activity: text }); },
    async setLast(text) { lines = lines.map((l, k) => (k === lines.length - 1 ? { ...l, text } : l)); save(); },
  };
  void (async () => {
    try {
      const result = await spec.run(progress);
      data.update('jobs', { id }, { status: 'done', percent: 100, lines: lines.map((l) => ({ ...l, state: 'done' })), activity: null, result, finishedAt: nowIso() });
      log(`処理が終わりました job=${id} kind=${spec.kind}`, 'ai');
    } catch (e) {
      // 途中で失敗したら、作業場所を直前の履歴に戻し、プロジェクトのステップ・段階は変えない
      try { ws.discard(spec.projectId); } catch { /* 作業場所がまだないとき */ }
      const reason = (e as { message?: string }).message ?? '';
      data.update('jobs', { id }, { status: 'failed', error: `${MSG.E31}（${reason}）`, finishedAt: nowIso() });
      logError(`処理が失敗しました job=${id} project=${spec.projectId} kind=${spec.kind}`, e);
      if (!spec.noAi) void verifyAll().catch(() => undefined); // FR-09 接続できなくなっていないか確かめ直す
    }
  })();
  return id;
}

export function getJob(id: number): Job | undefined {
  return data.findOne<Job>('jobs', { id });
}

// バックエンドを再起動したときは、動いていた処理を失敗として終える
export function failRunningJobs(): void {
  for (const j of data.find<Job>('jobs', { status: 'running' })) {
    data.update('jobs', { id: j.id }, { status: 'failed', error: `${MSG.E31}（バックエンドが再起動しました）`, finishedAt: nowIso() });
  }
}
