import type { Finding, Job, Project, ProjectView, Question, User } from '../../shared/types.js';
import { DEFAULT_DESIGN_SYSTEM } from './config.js';
import * as data from './db.js';
import { forbidden, rule } from './errors.js';
import { setFinishHook } from './jobs.js';
import { log } from './log.js';
import { MSG } from './messages.js';
import * as store from './store.js';

// ===== 自動モード（FR-113・FR-114・BR-36。B-058） =====
// 処理が終わるたびに、プロジェクトの状態から次の操作を決め、作った人として手で操作したときと同じ store.ts の関数を呼ぶ
// 人が操作するのは、2.・4. の質問の答えと、デプロイの後のリリースだけ（BR-36）

const REASON = {
  asked: '止めるように頼まれました',
  failing: '通らない受け入れ条件が残っています。下の一覧を確かめてから「デプロイする」を押してください', // BR-13 デプロイの前で止める
  restarted: 'バックエンドが再起動しました',
  reviewLeft: 'レビューの指摘を 3 回直しても残っています。表を確かめて「修正する」か「次へ」を押してください', // BR-41
};
const MAX_REVIEW_FIXES = 3; // BR-41 修正ともう一度のレビューを繰り返す回数の上限（B-101）
const MAX_MOVES = 12; // すぐ終わる操作を続けて行う回数の上限（決められないまま回り続けないため）

type Move = 'job' | 'wait' | 'done' | 'again';

const projectOf = (id: number) => data.findOne<Project>('projects', { id });

function setStatus(id: number, autoStatus: Project['autoStatus'], autoReason: string | null = null): void {
  data.update('projects', { id }, { autoStatus, autoReason });
}
function stopWith(id: number, reason: string): void {
  setStatus(id, 'stopped', reason);
  log(`自動モードを止めました project=${id}（${reason}）`, 'ai');
}
function reasonOf(e: unknown): string {
  const err = e as { message?: string; details?: string[] };
  return [err.message ?? String(e), ...(err.details ?? [])].join(' ');
}

// いまの状態から、次の操作を 1 つ行う
function move(owner: User, id: number): Move {
  const p = projectOf(id) as Project;
  const a = p.autoInputs;
  if (!a) throw rule(MSG.E51);
  const advance = (): Move => { store.advance(owner, id); return 'again'; };
  const unanswered = (scene: Question['scene']) => data.find<Question>('questions', { projectId: id, scene }).some((q) => q.answer === null);
  switch (p.step) {
    case 2:
      if (p.stage === 0) { store.setDensity(owner, id, a.density); return 'job'; }
      if (p.stage === 1) { store.startInterview(owner, id); return 'again'; }
      if (p.stage === 2) { if (unanswered('interview')) return 'wait'; store.finishInterview(owner, id); return 'again'; }
      if (!store.planningDocsMade(p)) { store.makePlanningDocs(owner, id); return 'job'; } // B-129
      return advance();
    case 3:
      if (p.stage === 0) { store.chooseDesignSystem(owner, id, DEFAULT_DESIGN_SYSTEM); return 'again'; } // FR-41 既定のデザインシステム（B-097・B-131）
      if (p.stage === 1 && p.protoVersion === 0) { store.createPrototype(owner, id); return 'job'; }
      if (p.stage < 3) { store.toPrototypeFix(owner, id); return 'again'; } // 動作確認の段階も進める（B-131）
      return advance(); // FR-47 の確認のダイアログは出さない
    case 4:
      { const n = store.specStages(owner, id); if (n) { store.setSpecsPosition(owner, id, n - 1); return advance(); } } // 段階を最後（テスト項目）まで進める（B-184）
      if (p.stage === 0 && data.count('questions', { projectId: id, scene: 'specs' })) { store.startSpecsInterview(owner, id); return 'again'; } // 「インタビューを始める」も押す（B-183）
      if (unanswered('specs')) return 'wait';
      store.generateSpecs(owner, id);
      return 'job';
    case 5: {
      const v: ProjectView = store.getProjectView(owner, id);
      if (p.stage < 4) {
        switch (p.stage) {
          case 0:
            if (!data.count('review_items', { projectId: id, kind: 'plan' })) { store.makePlan(owner, id); return 'job'; }
            store.approvePlan(owner, id); return 'again'; // 実装計画を承認する（B-135）
          case 1: store.build(owner, id); return 'job';
          case 2: store.stage(owner, id, 'fix', true); return 'again'; // 動作確認と修正は、ソフトウェアファウンドリが起動を確かめている（BR-36。B-135）
          default: store.stage(owner, id, 'review', true); return 'again';
        }
      }
      switch (v.stageKey) {
        case 'review':
          if (!p.reviewRound) { store.startReview(owner, id); return 'job'; }
          if (data.find<Finding>('findings', { projectId: id, kind: 'review', round: p.reviewRound }).some((f) => f.result === null)) {
            if (p.reviewFixes >= MAX_REVIEW_FIXES) throw new Error(REASON.reviewLeft); // BR-41 3 回直しても残れば、業務担当者に渡す
            store.applyFindings(owner, id, 'review', []); // BR-11 対処はすべて「修正」
            return 'job';
          }
          store.stage(owner, id, 'test'); return 'again';
        case 'test':
          if (!p.testRound) { store.runTests(owner, id); return 'job'; } // B-090 作ったテストケースはそのまま流す
          if (!v.testDone) { store.applyFindings(owner, id, 'test', []); return 'job'; }
          store.stage(owner, id, 'release'); return 'again';
        case 'release':
          if (v.currentRelease?.imageTag) return 'done'; // BR-15 URL を開いて確かめてリリースするのは人
          if (p.failingAcceptance > 0) throw new Error(REASON.failing);
          store.createRelease(owner, id, {}, true); // BR-34 公開する URL はソフトウェアファウンドリが決める（B-097）。BR-42 の ✓ は求めない（BR-36）
          return 'job';
      }
    }
  }
  throw new Error('自動モードで、次の操作を決められませんでした');
}

// 次の処理を始めるか、答えを待つか、終えるまで進める
function proceed(id: number): void {
  const p = projectOf(id);
  if (!p) return;
  if (p.autoStatus === 'stopping') { stopWith(id, REASON.asked); return; }
  if (p.autoStatus !== 'running') return;
  const owner = data.findOne<User>('users', { id: p.ownerId }) as User;
  try {
    for (let i = 0; i < MAX_MOVES; i++) {
      const m = move(owner, id);
      if (m === 'job') return;
      if (m === 'wait') { setStatus(id, 'waiting'); return; }
      if (m === 'done') { setStatus(id, 'done'); log(`自動モードでデプロイまで進めました project=${id}`, 'ai'); return; }
    }
    throw new Error('自動モードで、次の操作を決められませんでした');
  } catch (e) {
    stopWith(id, reasonOf(e));
  }
}

// AI の処理の失敗・プレビューが起動しない（MSG-E45）・デプロイの失敗で止める（BR-36）
setFinishHook((projectId: number, job: Job) => {
  const p = projectOf(projectId);
  if (!p || (p.autoStatus !== 'running' && p.autoStatus !== 'stopping')) return;
  if (job.status === 'failed') { stopWith(projectId, job.error ?? MSG.E31); return; }
  if (job.result?.error) { stopWith(projectId, job.result.error); return; }
  proceed(projectId);
});

// FR-25 次のステップへ進む。1. を自動モードで終えたら、自動モードを始める（止めた自動モードは、もう一度は始めない）
export function advance(user: User, id: number): ProjectView {
  const v = store.advance(user, id);
  if (v.step !== 2 || !v.autoMode || v.autoStatus !== null) return v;
  setStatus(id, 'running');
  log(`自動モードを始めました project=${id}`, 'ai');
  proceed(id);
  return store.getProjectView(user, id);
}

// 2.・4. の最後の質問に答えたら、また自動で進める（4. は AI の処理が始まる。2. は答えただけなので、ここで次へ進める。B-129）
export function answered<T>(id: number, out: T): T {
  const p = projectOf(id);
  if (p?.autoStatus !== 'waiting') return out;
  if (typeof out === 'number') setStatus(id, 'running');
  else if (p.step === 2 && !data.find<Question>('questions', { projectId: id, scene: 'interview' }).some((q) => q.answer === null)) {
    setStatus(id, 'running');
    proceed(id);
  }
  return out;
}

// FR-114 自動モードを止める。処理が動いていれば、その処理が終わってから止める
export function stop(user: User, id: number): ProjectView {
  const v = store.getProjectView(user, id);
  if (v.readOnly) throw forbidden(MSG.E03); // BR-02
  if (v.autoStatus === 'running' && v.runningJobId) setStatus(id, 'stopping');
  else if (v.autoStatus === 'running' || v.autoStatus === 'waiting') stopWith(id, REASON.asked);
  else throw rule(MSG.E23);
  return store.getProjectView(user, id);
}

// バックエンドを起動したときは、動いていた処理と同じに、自動モードも止める
export function stopRunningAutos(): void {
  for (const s of ['running', 'stopping'] as const) {
    for (const p of data.find<Project>('projects', { autoStatus: s })) stopWith(p.id, REASON.restarted);
  }
}
