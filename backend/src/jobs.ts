import type { Job, JobLine, JobResult } from '../../shared/types.js';
import * as data from './db.js';
import { nowIso } from './dates.js';
import { conflict } from './errors.js';
import { log, logError } from './log.js';
import { MSG } from './messages.js';
import * as ws from './workspace.js';
import { requireAiReady, verifyAll } from './ai/provider.js';
import { EDITING, READ_LINE, type Progress } from './ai/types.js';

export interface JobSpec {
  projectId: number;
  kind: string;
  title: string;
  lines: (string | JobLine)[]; // 文字列はすぐ終わる区切り。処理数に数える区切りは counted() で渡す
  run: (progress: Progress) => Promise<JobResult>;
  noAi?: boolean; // AI を使わない処理（デプロイする）
  failMessage?: string; // 失敗したときの文（既定は MSG-E31。デプロイは MSG-E50。B-039）
}

// FR-101 入ると処理数に 1 つ数える区切り（AI の呼び出し・コンテナの処理）
export const counted = (text: string): JobLine => ({ text, state: 'todo', counts: true });
// AI の処理のほとんどの行：AI が作業する（B-031）。最後に「…ができました」の行は置かない（B-042）
export const aiLines = (aiLine: string): (string | JobLine)[] => [counted(aiLine)];
// FR-101 AI が書くファイルの行。AI がそのファイルを編集し始めたら ▶、編集が終わったら ✓ にする。処理数には数えない（B-053・B-115）
export const fileLine = (file: string, label: string): JobLine => ({ text: `${file}（${label}）`, state: 'todo', counts: false, file });
// FR-101 AI がファイルを書く処理の行：資料とコードの読み取り → 主な作業。AI が最初にファイルを編集し始めたら主な作業に進める（B-115）
// 処理数は読み取りの行に入るときに数え、主な作業の行では数えない
export const writeLines = (aiLine: string): JobLine[] => [counted(READ_LINE), { text: aiLine, state: 'todo', counts: false }];

const relFile = (file: string) => file.replace(/^\.\//, '');
// AI がファイルを編集し始めたら、そのファイルの行を ▶ にし、ファイルでない ▶ の行（読み取り）を ✓ にする。ほかのファイルの ▶ は変えない
// 飛ばした行はまだのまま残す（書き終えたときか、処理が終わったときに ✓ にする。B-115）
export function enterFile(lines: JobLine[], activity: string): JobLine[] {
  if (!activity.startsWith(EDITING)) return lines;
  const file = relFile(activity.slice(EDITING.length));
  const target = lines.findIndex((l) => l.file === file && l.state === 'todo');
  if (target < 0) return lines;
  return lines.map((l, k) => (k === target ? { ...l, state: 'now' } : l.state === 'now' && !l.file ? { ...l, state: 'done' } : { ...l }));
}
// AI がファイルの編集を終えたら（道具の結果が返ったら）、順番によらずそのファイルの行を ✓ にする（B-115）
export function finishFile(lines: JobLine[], file: string): JobLine[] {
  const f = relFile(file);
  return lines.map((l) => (l.file === f && l.state === 'now' ? { ...l, state: 'done' } : { ...l }));
}

// FR-101 同じ種類の処理がまだ終わっていないときの分母（処理数の目安。B-046）
const FIRST_TOTAL: Record<string, number> = {
  check: 10, questions: 10, planningDocs: 20, prototype: 30, specsQuestions: 20, specs: 40, proposal: 10,
  plan: 20, planFix: 20, build: 60, previewFix: 30, review: 20, test: 20, fix: 30, release: 3, improvePlan: 20, improveBuild: 60,
};
const RECENT = 10; // 平均を取る回数。AI の設定を変えたときに、前の数に引きずられないようにする

// 処理数 ÷ 分母。分母に届いても、終わるまでは 99%
function percentOf(count: number, total: number): number {
  return Math.min(99, Math.floor((count / total) * 100));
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
  out.splice(at < 0 ? out.length : at, 0, { text, state: 'now', counts });
  return out;
}

// 処理が終わったとき（成功・失敗）に呼ぶ。自動モードが次の操作を決める（auto.ts。B-058）
// 同じ流れの中で次の処理を始めるので、そのあいだにほかの AI の処理が入らない（BR-19）
type FinishHook = (projectId: number, job: Job) => void;
let onFinish: FinishHook = () => undefined;
export function setFinishHook(hook: FinishHook): void { onFinish = hook; }
function finished(id: number): void {
  const j = getJob(id) as Job;
  try { onFinish(j.projectId, j); } catch (e) { logError(`処理の後の操作に失敗しました job=${id}`, e); }
}

// BR-19 1 つのプロジェクトで、AI の時間がかかる処理は同時に 1 つだけ
export function startJob(spec: JobSpec): number {
  if (!spec.noAi) requireAiReady(); // BR-26
  if (data.count('jobs', { projectId: spec.projectId, status: 'running' })) throw conflict(MSG.E07);
  const initial: JobLine[] = spec.lines.map((l) => (typeof l === 'string' ? { text: l, state: 'todo', counts: false } : { ...l, state: 'todo' }));
  let id: number;
  try {
    id = data.insert('jobs', { projectId: spec.projectId, kind: spec.kind, title: spec.title, status: 'running', percent: 0, count: 0, lines: initial, activity: null, startedAt: nowIso() });
  } catch {
    throw conflict(MSG.E07);
  }
  log(`処理を始めました job=${id} project=${spec.projectId} kind=${spec.kind}「${spec.title}」`, 'ai');
  let lines = initial;
  let count = 0;
  // 分母は始めるときに決め、処理のあいだは変えない（B-046）
  const total = Math.max(1, Math.round(data.recentJobCountAvg(spec.kind, RECENT) ?? FIRST_TOTAL[spec.kind] ?? 20));
  const save = (patch: Record<string, unknown>) => data.update('jobs', { id }, { ...patch, count, percent: percentOf(count, total), lines });
  // FR-105 作業の行と、AI が読み書き・検索した対象を、後から見られるように残す（B-047）
  const addEvent = (level: 'line' | 'activity', text: string) => data.insert('job_events', { jobId: id, level, text, at: nowIso() });
  const progress: Progress = {
    async enter(text, counts) { lines = enterLine(lines, text, counts); if (counts) count++; save({ activity: null }); addEvent('line', text); },
    async activity(text) {
      if (text) {
        count++;
        const next = enterFile(lines, text);
        const entered = next.find((l, k) => l.state === 'now' && lines[k].state !== 'now');
        lines = next;
        if (entered) addEvent('line', entered.text); // 処理の履歴でも、ファイルの行の下に対象を入れ子で出す
        addEvent('activity', text);
      }
      save({ activity: text });
    },
    async add(more) { lines = [...lines, ...more.map((l) => ({ ...l, state: 'todo' as const }))]; save({}); },
    async edited(file) { lines = finishFile(lines, file); save({}); },
  };
  void (async () => {
    try {
      const result = await spec.run(progress);
      data.update('jobs', { id }, { status: 'done', percent: 100, count, lines: lines.map((l) => ({ ...l, state: 'done' })), activity: null, result, finishedAt: nowIso() });
      log(`処理が終わりました job=${id} kind=${spec.kind}`, 'ai');
      finished(id);
    } catch (e) {
      // 途中で失敗したら、作業場所を直前の履歴に戻し、プロジェクトのステップ・段階は変えない
      try { ws.discard(spec.projectId); } catch { /* 作業場所がまだないとき */ }
      const reason = (e as { message?: string }).message ?? '';
      data.update('jobs', { id }, { status: 'failed', error: `${spec.failMessage ?? MSG.E31}（${reason}）`, finishedAt: nowIso() });
      logError(`処理が失敗しました job=${id} project=${spec.projectId} kind=${spec.kind}`, e);
      finished(id);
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
