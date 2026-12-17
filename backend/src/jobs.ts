import type { Job, JobLine, JobResult } from '../../shared/types.js';
import * as data from './db.js';
import { nowIso } from './dates.js';
import { conflict } from './errors.js';
import { log, logError } from './log.js';
import { MSG } from './messages.js';
import * as ws from './workspace.js';
import { requireAiReady, verifyAll } from './ai/provider.js';

export interface JobSpec {
  projectId: number;
  kind: string;
  title: string;
  lines: string[];
  run: (progress: (i: number) => Promise<void>) => Promise<JobResult>;
  noAi?: boolean; // AI を使わない処理（配布版を作る）
}

function linesAt(lines: string[], i: number): JobLine[] {
  return lines.map((text, k) => ({ text, state: k <= i ? 'done' : k === i + 1 ? 'now' : 'todo' }));
}

// BR-19 1 つのプロジェクトで、AI の時間がかかる処理は同時に 1 つだけ
export function startJob(spec: JobSpec): number {
  if (!spec.noAi) requireAiReady(); // BR-26
  if (data.count('jobs', { projectId: spec.projectId, status: 'running' })) throw conflict(MSG.E07);
  let id: number;
  try {
    id = data.insert('jobs', { projectId: spec.projectId, kind: spec.kind, title: spec.title, status: 'running', percent: 0, lines: linesAt(spec.lines, -1), startedAt: nowIso() });
  } catch {
    throw conflict(MSG.E07);
  }
  log(`処理を始めました job=${id} project=${spec.projectId} kind=${spec.kind}「${spec.title}」`, 'ai');
  const progress = async (i: number) => {
    const k = Math.min(i, spec.lines.length - 2);
    data.update('jobs', { id }, { percent: Math.round(((k + 1) / spec.lines.length) * 100), lines: linesAt(spec.lines, k) });
  };
  void (async () => {
    try {
      const result = await spec.run(progress);
      data.update('jobs', { id }, { status: 'done', percent: 100, lines: linesAt(spec.lines, spec.lines.length), result, finishedAt: nowIso() });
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
