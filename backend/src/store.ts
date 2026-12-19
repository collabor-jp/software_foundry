import type {
  AiSettingInput, AiSettingView, AnswerInput, AutoInputs, AppPath, AppPathInput, AppPathView, PublishChoices, AiTarget, BacklogView, DataSheet, Density, DesignSystem, Finding, FindingAction, FindingView,
  HistoryEntry, HistoryView, Improvement, ImprovementView, InterviewView, JobEvent, JobLine, JobResult, JobSummary, Phase, Project, ProjectCard, ProjectFile, ProjectRefs,
  AppLogView, ProjectAiSettingInput, ProjectAiSettingView, ProjectFileView, ProjectView, Proposal, Question, QuestionView, Release, ReleaseInput, ReleaseView, ReviewItem, ReviewItemView,
  ReviewKind, Role, Step, StepIntro, StepTime, UsageView, User, UserCreated, UserInput, UserView, AiSetting, FileKind, FixNeedsLayout,
} from '../../shared/types.js';
import { ACCEPTANCE_TEST, BASE_PATH, MAX_SPEC_QUESTIONS, SLOW_HOURS, SMOKE_TEST, UNDECIDED } from './config.js';
import * as data from './db.js';
import { display, hoursBetween, nowIso, today } from './dates.js';
import { bad, conflict, forbidden, notFound, rule, upstream } from './errors.js';
import { checkDraft, readSheets, safeName, validate, type Upload } from './files.js';
import { aiLines, counted, fileLine, startJob } from './jobs.js';
import type { Progress } from './ai/types.js';
import { log, logError } from './log.js';
import { APPNAME_RULE, FOLDER_RULE, MSG } from './messages.js';
import * as ws from './workspace.js';
import { restartPreview, startPreview, stopPreview } from './preview.js';
import { DEPLOY_LINES, appLogs, deploy, retireApp, startApp, stopApp, urlOf, writeRoute } from './apps.js';
import { aiReady, projectAiRow, recordVerify, runAi, testConnection } from './ai/provider.js';
import { deleteSecret, putSecret, getSecret } from './aws.js';
import { hashPassword, requireReauth, temporaryPassword } from './auth.js';
import type { AiProject } from './ai/types.js';

// ===== 名前と固定の文 =====
export const STEP_NAMES = ['初期設定・情報入力', '企画インタビュー', 'プロトタイピング', '要件定義・設計', 'アプリ作成', 'アプリ改善'];
const SPEC_TITLES = ['業務ルール', '機能要件', '受け入れ条件', '未決事項・【推測】'];
// 1. の「前もって入れる値」は自動モードのときだけ（B-076）
const STAGES: string[][] = [['プロジェクト名・アプリ名', '生成 AI の接続', 'アプリ原案・業務データ', '進め方', '前もって入れる値'], ['密度を選ぶ', '質問を確かめて更新する', '質問に答える'], ['作るアプリのデザインシステム', 'プロトタイプの修正'], SPEC_TITLES,
  ['実装計画', 'アプリ作成', '動作確認', 'レビュー', 'テスト', 'リリース'], ['取り組む 1 件を選ぶ', '計画を承認する', '作って確かめる', 'レビュー', 'テスト', 'リリース']];
const PHASE_LABEL: Record<Phase, string> = { '0→1': '0→1 プロトタイピング', '1→10': '1→10 初版を作る', '10→100': '10→100 改善を続ける' };
const REVIEW_GUIDE = 'レビューの対象を確かめ（いまはすべてをレビューします）、「レビューを始める」を押します。出た指摘の対処を確かめて、変えたいものだけ直してから「修正する」を押します。レビューとテストは省けません。';
const TEST_GUIDE = '全部のテストを流すと時間がかかるので、どのテストをするかを選び、「選んだテストを始める」を押します（受け入れテストはいつも含めます）。結果の表で対処を確かめ、変えたいものだけ直して「修正する」を押します。通らなかった受け入れ条件は、すべて「修正」に入れます。';
const RELEASE_GUIDE = '公開する URL の名前とパスを確かめて「デプロイする」を押します。できたら「開く ↗」で公開した URL を開いて確かめ、✓ を付けて「次のステップへ進む →」でリリースします。';
const GUIDES: string[][] = [['プロジェクト名とアプリ名を入れます。入れたら「次へ」を押します。', 'このプロジェクトで使う生成 AI を選び、「接続を確かめて保存する」を押します。接続できると「次へ」を押せます。', 'アプリ原案と業務データを置き（なくてもかまいません）、「内容をチェックする ✓」を押します。チェックが済むと「次へ」を押せます。', '進め方を選びます。手動なら、次のステップへ進めます。自動モードなら「次へ」で、後のステップで要る値を入れます。', '後のステップで要る値を入れ、「次のステップへ進む →」を押します。'],
  ['どこまで聞くか（密度）を選びます。選ぶと、これから聞く質問の一覧が出ます。', 'これから聞く質問を確かめます。よければ「質問を開始する」を押します。', '1 問ずつ、カードを選ぶか自由に書いて答えます。最後の質問に答えると、次のステップへ進めます。', 'すべての質問に答えました。企画書の初期版とインタビュー記録ができています。下のインタビュー記録で答えを見直せます。次のステップへ進めます。'],
  ['作るアプリのデザインシステムを選び、「このデザインシステムでプロトタイプを作る」を押します。', 'プロトタイプを別のタブで触り、直したいことを書いて「プロトタイプの修正」を押します。直すたびに版が上がり、履歴に残ります。満足したら、次のステップへ進めます。'],
  SPEC_TITLES.map((t, i) => `${t}を読みます。業務に合わないところがあれば「直接編集」か「生成AIで編集」で直します。${i < 3 ? '「次へ」で次の内容へ進みます。' : '読み終えたら、次のステップへ進めます。'}`),
  ['AI が立てた実装計画の、作る機能・作らないもの・未決事項の扱いを順に読みます。直したいところがあれば「直接編集」か「生成AIで編集」で直します。最後の「未決事項の扱い」で「この実装計画で作る」を押します。', 'AI が初版を作っています。', '「プレビューを開く ↗」で別のタブで開いて触ります。動きに問題があれば、直したいことを書いて「プレビューの修正」を押します。よければ「プレビューの動作確認（OK）」を押します（プレビューを開くと押せます）。', REVIEW_GUIDE, TEST_GUIDE, RELEASE_GUIDE],
  ['バックログから取り組む 1 件を選びます。新しい要望は「＋ バックログの追加」で足します。', '計画の全文と表示を確かめます。直したいことがあれば「直接編集」か「生成AIで編集」で直します。よければ「この計画で進める」を押します。', '「プレビューを開く ↗」で動きを確かめて ✓ を付けます（開くと付けられます）。✓ を付けると、次に進む段階（レビューとテスト・次の修正に取り組む）を選べます。', REVIEW_GUIDE, TEST_GUIDE, RELEASE_GUIDE]];
// ステップのはじめの説明（FR-103。文は docs/design-features.md の SC-02）
const SAME_AS_5 = '5. と同じです';
const INTROS: Omit<StepIntro, 'title'>[] = [
  { summary: 'プロジェクト名とアプリ名を決め、使う生成 AI につなぎ、アプリ原案と業務データを置きます。AI は、次のステップで、これを材料に足りない情報を聞きます。',
    flow: [{ name: 'プロジェクト名・アプリ名', text: 'プロジェクト名とアプリ名を入れます' }, { name: '生成 AI の接続', text: 'このプロジェクトで使う生成 AI を選び、接続を確かめます' },
      { name: 'アプリ原案・業務データ', text: 'アプリ原案と業務データを置き（なくてもかまいません）、「内容をチェックする ✓」で、入れた内容を確かめます' }, { name: '進め方', text: '手動で進めるか自動モードかを選びます（自動モードでは、続けて後のステップで要る値を入れます）' }],
    done: '「内容をチェックする ✓」が済み、進め方を選んだら' },
  { summary: 'AI がアプリ原案と業務データを読んで、足りない情報を質問します。答えから、AI がプロトタイプ企画書を作ります。',
    flow: [{ name: '密度を選ぶ', text: '聞く質問の数を「最小」「標準」「しっかり」から選びます' }, { name: '質問を確かめて更新する', text: 'これから聞く質問の一覧を確かめます' }, { name: '質問に答える', text: '選択肢か文で答えます。決められないことは「未決事項にする」にできます' }],
    done: 'すべての質問に答えたら' },
  { summary: 'AI が企画書から、触って確かめられる画面（プロトタイプ）を作ります。別のタブで触ってみて、満足するまで直します。',
    flow: [{ name: '作るアプリのデザインシステム', text: '画面の見た目の決まりを 4 つから選びます' }, { name: 'プロトタイプの修正', text: '直したいことを書いて、AI に直してもらいます' }],
    done: 'プロトタイプを作ったら（進む前に、いまの版を開いて確かめます）' },
  { summary: 'AI がプロトタイプと企画書から、要件定義書と設計書を作ります。4 つの内容を順に読み、業務に合わないところを直します。',
    flow: [{ name: '業務ルール', text: '守る決まりを確かめます' }, { name: '機能要件', text: 'アプリでできることを確かめます' }, { name: '受け入れ条件', text: '完成したと言える条件を確かめます' }, { name: '未決事項・【推測】', text: '決めていないことと、AI が推測したことを確かめます' }],
    done: '最後の「未決事項・【推測】」まで進んだら' },
  { summary: 'AI が要件定義書と設計書から、初版のアプリを作ります。動きを確かめ、レビューとテストをしてからリリースします。',
    flow: [{ name: '実装計画', text: '作る機能・作らないもの・未決事項の扱いを確かめます' }, { name: 'アプリ作成', text: 'AI がアプリを作ります' }, { name: '動作確認', text: 'プレビューを開いて動きを確かめます' },
      { name: 'レビュー', text: 'AI がコードとセキュリティを確かめ、指摘を直します' }, { name: 'テスト', text: 'AI がテストを作って流し、通らないところを直します' }, { name: 'リリース', text: 'デプロイして、公開した URL を開いて確かめてからリリースします' }],
    done: '公開した URL を確かめてリリースしたら' },
  { summary: '使いながら出てきた要望を、バックログから 1 件ずつ選んで直します。直したら、レビューとテストをしてからリリースします。このステップを繰り返して、アプリを育てます。',
    flow: [{ name: '取り組む 1 件を選ぶ', text: 'バックログから 1 件を選びます' }, { name: '計画を承認する', text: 'AI が出す直し方の計画を確かめます' }, { name: '作って確かめる', text: 'AI が直したものを、プレビューで確かめます' },
      { name: 'レビュー', text: SAME_AS_5 }, { name: 'テスト', text: SAME_AS_5 }, { name: 'リリース', text: SAME_AS_5 }],
    done: 'リリースすると、次の 1 件を選べます' },
];
const LAYOUTS = ['結論＋3つの根拠', '比較表', 'Before / After', 'ステップ型', '分岐フロー', 'ガントチャート', 'スイムレーン', '2軸マトリクス', '折れ線グラフ', '横棒ランキング', '階層ツリー', '課題→対策型', 'ダッシュボード', '検索＋テーブル', 'カンバン', 'ステップフォーム', '一覧＋詳細', 'カレンダー', '承認ワークフロー', 'ステータス表示'];
const LAYOUT_RE = /一覧|画面|並べ|表|グラフ|入力|カレンダー|タブ|まとめ|配置|レイアウト|ボタン/;
const DS_NAME: Record<DesignSystem, string> = { apple: 'Human Interface Guidelines', material: 'Material Design', digital: 'デジタル庁 Design System', spindle: 'Spindle' };
const FOLDER_RE = /^[A-Za-z0-9_-]+$/;
const APPNAME_BAD = /[\\/:*?"<>|]/;
const PUBLIC_NAME_RE = /^[a-z][a-z0-9-]{2,29}$/; // BR-34
const PUBLIC_NAME_RULE = '英小文字で始まる 3〜30 文字の英小文字・数字・- にしてください';
const APP_PATH_RE = /^\/[a-z0-9][a-z0-9-]{1,29}$/; // BR-35

export const phaseOf = (step: number): Phase => (step <= 3 ? '0→1' : step <= 5 ? '1→10' : '10→100');
const aiProject = (p: Project): AiProject => ({ id: p.id, folder: p.folder, appName: p.appName, designSystem: p.designSystem, protoVersion: p.protoVersion });
const userName = (id: number) => data.findOne<User>('users', { id })?.name ?? '';

// ===== 開く・権限（BR-02） =====
function getProject(user: User, id: number, write: boolean): Project {
  const p = data.findOne<Project>('projects', { id });
  if (!p || p.archivedAt) throw notFound(MSG.E06); // BR-27 アーカイブしたプロジェクトは、戻すまで開けない
  if (p.ownerId !== user.id) {
    if (user.role !== 'admin') throw notFound(MSG.E06);
    if (write) throw forbidden(MSG.E03);
  }
  return p;
}
const own = (user: User, id: number) => getProject(user, id, true);

// BR-01 いまのステップ（と段階）の操作だけを受け付ける
function at(p: Project, step: Step, stages?: number[]): void {
  if (p.step !== step || (stages && !stages.includes(p.stage))) throw rule(MSG.E23);
}

function patch(p: Project, change: Partial<Project>): Project {
  data.update('projects', { id: p.id }, { ...change, updatedAt: nowIso() });
  return data.findOne<Project>('projects', { id: p.id }) as Project;
}

// FR-16 直すたびに履歴を残す（リポジトリにコミットして push する）
function record(projectId: number, text: string): void {
  const p = data.findOne<Project>('projects', { id: projectId }) as Project;
  const sha = ws.commit(projectId, text);
  const snapshot = { step: p.step, stage: p.stage, checked: p.checked, density: p.density, designSystem: p.designSystem, protoVersion: p.protoVersion,
    previewOpened: p.previewOpened, failingAcceptance: p.failingAcceptance, releasedVersion: p.releasedVersion, reviewRound: p.reviewRound, testRound: p.testRound };
  const now = nowIso();
  data.insert('history', { projectId, at: now, step: p.step, stage: p.stage, text, commitSha: sha, snapshot });
  data.update('projects', { id: projectId }, { updatedAt: now }); // 一覧の最終更新（FR-11。B-042）
  ws.push(projectId);
}

// ===== ステップの時間（BR-23・BR-25） =====
function startTime(projectId: number, step: number, improvementId: number | null = null): void {
  data.insert('step_times', { projectId, step, improvementId, startedAt: nowIso() });
}
function endTime(projectId: number, where: Partial<StepTime> = {}): void {
  for (const t of data.find<StepTime>('step_times', { projectId, endedAt: null, ...where })) {
    const end = new Date(Math.max(Date.now(), new Date(t.startedAt).getTime() + 1000));
    data.update('step_times', { id: t.id }, { endedAt: nowIso(end) });
  }
}

// ===== 計算で求める値 =====
function currentRelease(p: Project): Release | undefined {
  return data.find<Release>('releases', { projectId: p.id, releasedAt: null }, 'id DESC')[0];
}
export function nextVersion(projectId: number): string {
  const last = data.find<Release>('releases', { projectId }, 'id DESC').find((r) => r.releasedAt);
  if (!last) return 'v1.0.0';
  const [maj, min] = last.version.slice(1).split('.').map(Number);
  return `v${maj}.${min + 1}.0`; // BR-16 改善は 2 けた目を上げる【推測】
}
function roundFindings(p: Project, kind: 'review' | 'test'): Finding[] {
  const round = kind === 'review' ? p.reviewRound : p.testRound;
  return round ? data.find<Finding>('findings', { projectId: p.id, kind, round }) : [];
}
function roundDone(p: Project, kind: 'review' | 'test'): boolean {
  const f = roundFindings(p, kind);
  return (kind === 'review' ? p.reviewRound : p.testRound) > 0 && f.every((x) => x.result !== null);
}
function currentImprovement(p: Project): Improvement | undefined {
  return data.find<Improvement>('improvements', { projectId: p.id }, 'id DESC').find((i) => i.status === 'plan' || i.status === 'built');
}
function checkErrors(p: Project): string[] {
  const e: string[] = [];
  if (!p.folder) e.push('プロジェクト名を入れてください');
  else if (!FOLDER_RE.test(p.folder)) e.push(FOLDER_RULE);
  if (!p.appName.trim()) e.push('アプリ名を入れてください');
  else if (APPNAME_BAD.test(p.appName)) e.push(APPNAME_RULE);
  return e;
}

// BR-34 公開する URL の名前とパスの誤り（デプロイするときと、自動モードで前もって入れたとき。B-058）
function publishErrors(p: Project, publicName: string, asked: string): string[] {
  const publicPath = asked || `${BASE_PATH}/apps/${publicName}`;
  const others = data.find<Project>('projects').filter((o) => o.id !== p.id);
  const details: string[] = [];
  if (!PUBLIC_NAME_RE.test(publicName)) details.push(PUBLIC_NAME_RULE);
  else if (others.some((o) => o.publicName === publicName)) details.push('この名前はほかのプロジェクトが使っています');
  if (asked && !data.count('app_paths', { projectId: p.id, path: asked })) details.push('公開するパスは、既定のパスか、管理者がこのプロジェクトに登録したパスを選んでください');
  else if (others.some((o) => o.publicPath === publicPath || o.previousPath === publicPath)) details.push('このパスはほかのプロジェクトが使っています');
  return details;
}
// FR-113 自動モードで前もって入れた値の誤り（B-058）
function autoErrors(p: Project): string[] {
  if (!p.autoMode) return [];
  const a = p.autoInputs;
  if (!a) return ['自動モードで前もって入れる内容を入れてください'];
  const e: string[] = [];
  if (!['min', 'std', 'full'].includes(a.density)) e.push('密度を選んでください');
  if (!a.designSystem || !(a.designSystem in DS_NAME)) e.push('デザインシステムを選んでください');
  return [...e, ...publishErrors(p, a.publicName, a.publicPath)];
}

const lastStep1Stage = (p: Project) => (p.autoMode ? 4 : 3);

// BR-05・BR-06 各ステップの終わりの条件
function canAdvance(p: Project): boolean {
  switch (p.step) {
    // BR-05 最後の段階（手動: 進め方、自動: 前もって入れる値）で、チェックが済み、接続が確認できているとき。前もって入れた値は advance で確かめる（FR-113。B-076）
    case 1: return p.stage === lastStep1Stage(p) && p.checked && checkErrors(p).length === 0 && aiReady(p.id);
    case 2: { const q = data.find<Question>('questions', { projectId: p.id, scene: 'interview' }); return q.length > 0 && q.every((x) => x.answer !== null); }
    case 3: return p.protoVersion >= 1 && p.stage === 1;
    case 4: return p.stage === 3 && data.count('review_items', { projectId: p.id, kind: 'specs' }) === 4; // BR-06 最後の内容まで進んだ
    default: {
      const rel = currentRelease(p);
      return p.stage === 5 && !!rel && !!rel.imageTag && rel.checked && (p.failingAcceptance === 0 || rel.acceptanceAck);
    }
  }
}

function releaseView(p: Project, r: Release): ReleaseView {
  // FR-84 前にデプロイしてリリースした版があれば、前の版のデータが残っていることも確かめる（B-039 より前の配布版は数えない）
  const deployedBefore = data.find<Release>('releases', { projectId: p.id }).some((x) => x.id < r.id && x.releasedAt && x.imageTag);
  const failing = roundFindings(p, 'test').filter((f) => f.isAcceptance && f.result === '直せませんでした').map((f) => ({ ...f, editable: false, categoryName: categoryOf(f) }));
  return { ...r, failingAcceptance: failing, url: r.imageTag ? urlOf(p) : null,
    checkLabel: deployedBefore ? '開いて、前の版のデータが残っていることを確かめた' : '公開した URL を開いて確かめた' };
}

// FR-81 リリースの段階の欄。デプロイしたことがあれば、いまの名前とパスを既定にする（BR-15。B-061）
function publishChoices(p: Project): PublishChoices {
  const appsBase = `${BASE_PATH}/apps/`;
  const paths = data.find<AppPath>('app_paths', { projectId: p.id }, 'id').map((a) => a.path);
  if (p.publicName && p.publicPath) {
    return { publicName: p.publicName, publicPath: p.publicPath === `${appsBase}${p.publicName}` ? '' : p.publicPath, appsBase, paths, deployed: true };
  }
  if (p.autoInputs) return { publicName: p.autoInputs.publicName, publicPath: p.autoInputs.publicPath, appsBase, paths, deployed: false }; // B-058 前もって入れた値
  const name = p.folder.toLowerCase().replace(/_/g, '-');
  return { publicName: PUBLIC_NAME_RE.test(name) ? name : '', publicPath: '', appsBase, paths, deployed: false };
}

function improvementView(i: Improvement): ImprovementView {
  return { ...i, canChooseNext: i.checked };
}

export function projectView(user: User, p: Project): ProjectView {
  const files = data.find<ProjectFile>('project_files', { projectId: p.id }).map<ProjectFileView>((f) => ({ ...f, sheets: data.find<DataSheet>('data_sheets', { fileId: f.id }) }));
  const running = data.find<{ id: number }>('jobs', { projectId: p.id, status: 'running' })[0];
  const rel = currentRelease(p);
  const imp = currentImprovement(p);
  const guides = GUIDES[p.step - 1];
  const guideIdx = p.step === 2 && p.stage === 2 && canAdvance(p) ? 3 : p.stage;
  return {
    ...p, ownerName: userName(p.ownerId), phase: phaseOf(p.step), stepName: STEP_NAMES[p.step - 1], stageNames: p.step === 1 ? STAGES[0].slice(0, lastStep1Stage(p) + 1) : STAGES[p.step - 1],
    readOnly: p.ownerId !== user.id, runningJobId: running?.id ?? null, canAdvance: canAdvance(p), guide: guides[guideIdx] ?? guides[0] ?? '',
    previewUrl: null, prototypeUrl: p.protoVersion > 0 ? `${BASE_PATH}/preview/${p.id}/prototype/` : null,
    nextVersion: nextVersion(p.id), files, historyCount: data.count('history', { projectId: p.id }), isImproving: p.step === 6,
    currentImprovement: imp ? improvementView(imp) : null, currentRelease: rel ? releaseView(p, rel) : null, publish: publishChoices(p), refs: refsOf(p),
    reviewDone: roundDone(p, 'review'), testDone: roundDone(p, 'test'),
    pendingCount: data.count('improvements', { projectId: p.id, status: 'pending' }), checkError: p.step === 1 ? [...checkErrors(p), ...autoErrors(p)] : [], aiReady: aiReady(p.id),
    intro: { title: `${p.step}. ${STEP_NAMES[p.step - 1]}を始めます`, ...INTROS[p.step - 1] },
    showIntro: p.ownerId === user.id && !p.introSeen.includes(p.step), // BR-31 読むだけで開いたときは自動で出さない
  };
}

export function getProjectView(user: User, id: number): ProjectView {
  return projectView(user, getProject(user, id, false));
}

// ===== プロジェクト（FR-11〜FR-13） =====
// FR-100 アーカイブしたものも含めるときは、ほかのカードと一緒に並べる（B-051）
export function listProjects(user: User, withArchived = false): ProjectCard[] {
  return data.find<Project>('projects', { ownerId: user.id }, 'updated_at DESC').filter((p) => withArchived || !p.archivedAt).map(card);
}
function card(p: Project): ProjectCard {
  const phase = phaseOf(p.step);
  const note = p.step === 3 ? `プロトタイプ 版 ${p.protoVersion}` : p.step === 6 ? `リリース済み ${p.releasedVersion ?? ''}` : p.step >= 2 ? `段階: ${STAGES[p.step - 1][Math.min(p.stage, STAGES[p.step - 1].length - 1)]}` : 'これから始めます';
  return { id: p.id, folder: p.folder, appName: p.appName || '（アプリ名はまだありません）', phase, phaseLabel: PHASE_LABEL[phase], step: p.step, stepName: STEP_NAMES[p.step - 1],
    stepsDone: STEP_NAMES.map((_, i) => i + 1 < p.step), note, startedAt: p.startedAt, updatedAt: p.updatedAt, archived: !!p.archivedAt, refs: refsOf(p) };
}
// アーカイブ・削除のダイアログに出す名前（B-075）。リポジトリ名は作った後、URL とデータのフォルダは公開した後だけ
function refsOf(p: Project): ProjectRefs {
  return { repoName: p.repoUrl ? p.folder : null, appUrl: urlOf(p), appDataName: p.publicPath ? p.publicName : null };
}

// ===== アーカイブ（FR-99・FR-100・BR-27。B-003） =====
// 作った人だけ。データと GitHub のリポジトリは消さず、一覧に出さない
function ownedForArchive(user: User, id: number): Project {
  const p = data.findOne<Project>('projects', { id });
  if (!p) throw notFound(MSG.E06);
  if (p.ownerId !== user.id) throw user.role === 'admin' ? forbidden(MSG.E03) : notFound(MSG.E06);
  return p;
}
export function archiveProject(user: User, id: number): void {
  const p = ownedForArchive(user, id);
  if (p.archivedAt) return;
  if (data.count('jobs', { projectId: id, status: 'running' })) throw conflict(MSG.E07);
  stopPreview(id, 'アーカイブしたため'); // パスワードは求めない（戻せるので BR-33 の対象にしない。B-075）
  stopApp(id); // BR-27 公開中のアプリを止める（データは残す。B-039）
  data.update('projects', { id }, { archivedAt: nowIso() });
}
export function restoreProject(user: User, id: number): ProjectCard {
  const p = ownedForArchive(user, id);
  data.update('projects', { id }, { archivedAt: null, updatedAt: nowIso() });
  if (p.archivedAt) startApp(id); // BR-27 公開中のアプリを動かし直す（B-039）
  return card({ ...p, archivedAt: null });
}

// BR-32 アーカイブしたものだけを削除する。リポジトリの名前を変えられなければ、何も消さない（FR-106。B-051）
export async function deleteProject(user: User, id: number, password: unknown): Promise<void> {
  const p = ownedForArchive(user, id);
  if (!p.archivedAt) throw conflict(MSG.E46);
  if (data.count('jobs', { projectId: id, status: 'running' })) throw conflict(MSG.E07);
  requireReauth(user, password); // BR-33
  const stamp = nowIso().slice(0, 19).replace(/[-:T]/g, '');
  // 公開中のアプリは消し、作ったアプリのデータはフォルダの名前を変えて残す。変えられなければ何も消さない（B-039）
  try {
    retireApp(p, stamp);
  } catch (e) {
    logError(`作ったアプリのデータのフォルダの名前を変えられませんでした project=${id}`, e);
    throw upstream(MSG.E09, [e instanceof Error ? e.message : String(e)]);
  }
  stopPreview(id, '削除したため');
  if (p.repoUrl) {
    try {
      await ws.retireRemote(p.folder, `${p.folder}-deleted-${stamp}`);
    } catch (e) {
      logError(`リポジトリの名前を変えられませんでした project=${id}`, e);
      throw upstream(MSG.E47, [e instanceof Error ? e.message : String(e)]);
    }
  }
  const secretRef = projectAiRow(id)?.secretRef;
  data.deleteProjectRows(id);
  ws.removeDir(id);
  if (secretRef) await deleteSecret(secretRef).catch((e) => logError(`プロジェクトの生成 AI の API キーを消せませんでした project=${id}`, e)); // BR-38
  log(`プロジェクトを削除しました project=${id}`);
}

export function createProject(user: User): ProjectView {
  const id = data.tx(() => {
    const pid = data.insert('projects', { ownerId: user.id, startedAt: nowIso(), updatedAt: nowIso() });
    startTime(pid, 1);
    return pid;
  });
  ws.init(id);
  record(id, 'プロジェクトを始めました');
  return getProjectView(user, id);
}

// FR-113 進め方と前もって入れる値の形（B-058）。値の誤りは「次のステップへ進む →」で示す（B-076）
function autoInputOf(auto: unknown): { autoMode: boolean; autoInputs: AutoInputs | null } {
  const a = auto as { mode?: unknown; inputs?: Partial<AutoInputs> | null };
  if (typeof a !== 'object' || a === null || typeof a.mode !== 'boolean') throw bad(MSG.E10, ['auto.mode は真偽です']);
  const i = a.inputs;
  if (i === null || i === undefined) return { autoMode: a.mode, autoInputs: null };
  if (typeof i !== 'object' || typeof i.publicName !== 'string' || typeof i.publicPath !== 'string' || typeof i.density !== 'string'
    || (i.designSystem !== null && typeof i.designSystem !== 'string')) throw bad(MSG.E10, ['前もって入れる値の形が正しくありません']);
  return { autoMode: a.mode, autoInputs: { density: i.density, designSystem: i.designSystem ?? null, publicName: i.publicName.trim(), publicPath: i.publicPath.trim().replace(/\/$/, '') } };
}

export function updateNames(user: User, id: number, folder: string, appName: string, auto?: unknown): ProjectView {
  const p = own(user, id);
  at(p, 1);
  const autoPatch = auto === undefined ? {} : autoInputOf(auto);
  const f = (folder ?? '').trim();
  const a = (appName ?? '').trim();
  const details: string[] = [];
  if (f && !FOLDER_RE.test(f)) details.push(FOLDER_RULE); // BR-03
  if (APPNAME_BAD.test(a)) details.push(APPNAME_RULE); // BR-04
  if (details.length) throw bad(MSG.E10, details);
  if (p.repoUrl && f !== p.folder) throw rule(MSG.E25, ['リポジトリを作った後は、プロジェクト名を変えられません']);
  if (f && data.find<Project>('projects', { folder: f }).some((x) => x.id !== p.id)) throw rule(MSG.E22); // BR-03
  // BR-05 名前を変えたらもう一度チェックする。進め方と前もって入れる値はチェックで確かめないので外さない（B-076）
  const renamed = f !== p.folder || a !== p.appName;
  // 自動モードをやめたら、段階「前もって入れる値」から「進め方」に戻す
  const stage = 'autoMode' in autoPatch && !autoPatch.autoMode && p.stage > 3 ? { stage: 3 } : {};
  patch(p, { folder: f, appName: a, ...autoPatch, ...stage, ...(renamed ? { checked: false } : {}) });
  return getProjectView(user, id);
}

export async function addFiles(user: User, id: number, kind: FileKind, files: Upload[]): Promise<ProjectFileView[]> {
  const p = own(user, id);
  at(p, 1);
  if (kind !== 'draft' && kind !== 'data') throw bad(MSG.E10, ['種類は draft か data です']);
  if (!files.length) throw bad(MSG.E10, ['ファイルを選んでください']);
  validate(kind, files);
  const read: { name: string; file: Upload; sheets: Awaited<ReturnType<typeof readSheets>> }[] = [];
  const errors: string[] = [];
  for (const file of files) {
    const name = safeName(file.originalname);
    try {
      if (kind === 'data') read.push({ name, file, sheets: await readSheets(name, file.buffer) });
      else { await checkDraft(name, file.buffer); read.push({ name, file, sheets: [] }); }
    } catch (e) {
      errors.push(...((e as { details?: string[] }).details ?? [name]));
    }
  }
  if (errors.length) throw bad(MSG.E13, errors); // 1 件でもあれば何も置かない
  const folder = kind === 'draft' ? 'docs/アプリ原案' : 'data/業務データ';
  for (const r of read) ws.write(id, `${folder}/${r.name}`, r.file.buffer);
  data.tx(() => {
    for (const r of read) {
      data.remove('project_files', { projectId: id, kind, fileName: r.name });
      const fid = data.insert('project_files', { projectId: id, kind, fileName: r.name, size: r.file.size, uploadedAt: nowIso() });
      for (const s of r.sheets) data.insert('data_sheets', { fileId: fid, sheet: s.sheet, columns: s.columns, rowCount: s.rowCount });
    }
    patch(p, { checked: false });
  });
  record(id, `${kind === 'draft' ? 'アプリ原案' : '業務データ'}を置きました（${read.map((r) => r.name).join('・')}）`);
  return getProjectView(user, id).files;
}

// FR-24 内容をチェックする
const CHECK_LINE = 'アプリ原案・業務データの読み取りと、分からないことの洗い出し';
export function check(user: User, id: number): number {
  const p = own(user, id);
  at(p, 1, [2]); // BR-05 段階「アプリ原案・業務データ」でだけチェックする（B-072・B-076）
  // FR-24 プロジェクト名・アプリ名の誤りは、段階「プロジェクト名・アプリ名」に戻して示す（B-072）
  const errors = checkErrors(p);
  if (errors.length) { patch(p, { stage: 0 }); throw rule(MSG.E21, errors); }
  if (data.find<Project>('projects', { folder: p.folder }).some((x) => x.id !== p.id)) { patch(p, { stage: 0 }); throw rule(MSG.E22); } // BR-03
  return startJob({ projectId: id, kind: 'check', title: '内容のチェック',
    lines: aiLines(CHECK_LINE),
    run: async (progress) => {
      const out = await runAi(aiProject(p), { kind: 'estimate' }, progress, CHECK_LINE);
      ws.write(id, '.factory/estimate.json', JSON.stringify({ unknowns: out.unknowns }));
      const repoUrl = p.repoUrl ?? await ws.createRemote(id, p.folder);
      patch(p, { checked: true, repoUrl });
      record(id, '内容をチェックしました');
      return {};
    } });
}

// FR-25 次のステップへ進む（5.・6. ではリリースする）
export function advance(user: User, id: number): ProjectView {
  const p = own(user, id);
  if (!canAdvance(p)) throw rule(p.step === 1 ? MSG.E21 : MSG.E23, p.step === 1 ? checkErrors(p) : undefined);
  if (data.count('jobs', { projectId: id, status: 'running' })) throw conflict(MSG.E07);
  const autoErr = p.step === 1 ? autoErrors(p) : []; // FR-113 前もって入れた値は、次のステップへ進むときに確かめる（B-076）
  if (autoErr.length) throw rule(MSG.E51, autoErr);
  let text = `${p.step}. ${STEP_NAMES[p.step - 1]}を終えました`;
  data.tx(() => {
    if (p.step >= 5) {
      const rel = currentRelease(p) as Release;
      data.update('releases', { id: rel.id }, { releasedAt: nowIso() });
      text = `版 ${rel.version} をリリースしました`;
      if (p.step === 6) {
        for (const i of data.find<Improvement>('improvements', { projectId: id }).filter((x) => x.status === 'built' || x.status === 'pending')) {
          data.update('improvements', { id: i.id }, { status: 'released', releaseId: rel.id });
          ws.removeBacklog(id, i.backlogNo); // FR-97
        }
        endTime(id);
      } else endTime(id);
      startTime(id, 6);
      patch(p, { step: 6, stage: 0, releasedVersion: rel.version, failingAcceptance: 0, reviewRound: 0, testRound: 0, previewOpened: false });
    } else {
      endTime(id);
      startTime(id, p.step + 1);
      patch(p, { step: (p.step + 1) as Step, stage: 0, previewOpened: false });
    }
  });
  record(id, text);
  return getProjectView(user, id);
}

// 段階を進める（レビュー・テスト・リリースへ）
// auto: 自動モードでは、プレビューを開く代わりに、ファクトリーが起動を確かめている（FR-64。BR-36。B-058）
export function stage(user: User, id: number, next: string, auto = false): ProjectView {
  const p = own(user, id);
  if (p.step !== 5 && p.step !== 6) throw rule(MSG.E23);
  if (next === 'review') {
    at(p, 5, [2]);
    if (!p.previewOpened && !auto) throw rule(MSG.E23, ['プレビューを開いてから確かめてください']); // BR-09
    patch(p, { stage: 3, reviewRound: 0, testRound: 0 });
  } else if (next === 'test') {
    if (p.stage !== 3 || !roundDone(p, 'review')) throw rule(MSG.E23); // BR-10
    patch(p, { stage: 4 });
  } else if (next === 'release') {
    if (p.stage !== 4 || !roundDone(p, 'test')) throw rule(MSG.E23);
    patch(p, { stage: 5 });
  } else throw bad(MSG.E10, ['next は review・test・release のどれかです']);
  record(id, `段階「${STAGES[p.step - 1][next === 'review' ? 3 : next === 'test' ? 4 : 5]}」に進みました`);
  return getProjectView(user, id);
}

// ===== 処理の履歴（FR-105。B-047） =====
export function jobList(user: User, id: number): JobSummary[] {
  getProject(user, id, false);
  return data.jobSummaries(id);
}

export function jobEvents(user: User, id: number, jobId: number): JobEvent[] {
  getProject(user, id, false);
  if (!data.count('jobs', { id: jobId, projectId: id })) throw notFound(MSG.E06);
  return data.find<JobEvent>('job_events', { jobId }, 'id');
}

// ===== 公開中のアプリのログ（FR-112。B-060）。作った人と管理者だけ（BR-02） =====
export function appLogView(user: User, id: number): AppLogView {
  getProject(user, id, false);
  return appLogs(id);
}

// ===== 履歴（FR-17・BR-18） =====
export function historyList(user: User, id: number): HistoryView[] {
  getProject(user, id, false);
  const rows = data.find<HistoryEntry>('history', { projectId: id }, 'at DESC, id DESC');
  return rows.map((h, i) => ({ ...h, phase: phaseOf(h.step), stepName: `${h.step}. ${STEP_NAMES[h.step - 1]}`, isLatest: i === 0 }));
}

export function restore(user: User, id: number, historyId: number, password: unknown): ProjectView {
  const p = own(user, id);
  if (data.count('jobs', { projectId: id, status: 'running' })) throw conflict(MSG.E07);
  const h = data.findOne<HistoryEntry & { snapshot: Partial<Project> }>('history', { id: historyId, projectId: id });
  if (!h) throw notFound(MSG.E06);
  requireReauth(user, password); // BR-33
  ws.restore(id, h.commitSha);
  stopPreview(id, '前の状態に戻したため');
  data.tx(() => {
    endTime(id);
    startTime(id, h.snapshot.step ?? h.step);
    // BR-36 履歴から戻すと、自動モードを止める（B-058）
    const autoStop = p.autoStatus === 'waiting' ? { autoStatus: 'stopped' as const, autoReason: '履歴から戻しました' } : {};
    patch(p, { ...h.snapshot, ...autoStop });
  });
  record(id, `${display(h.at)} の状態に戻しました`);
  return getProjectView(user, id);
}

// ===== 2. 企画インタビュー（FR-31〜FR-35） =====
function estimate(id: number): number {
  // BR-29 チェックの結果がないときに、決まった数で補わない
  try { return JSON.parse(ws.read(id, '.factory/estimate.json')).unknowns as number; } catch { throw rule(MSG.E23, ['内容のチェックの結果がありません。履歴から 1. 情報入力に戻して、チェックし直してください']); }
}
function densityCounts(id: number): Record<Density, number> {
  const n = Math.max(estimate(id), 3);
  return { min: Math.max(Math.ceil(n * 0.4), 1), std: Math.max(Math.ceil(n * 0.7), 2), full: n };
}
function questionView(q: Question): QuestionView {
  return { ...q, choices: [...q.options, UNDECIDED] };
}
function interviewOf(id: number, scene: 'interview' | 'specs', density: Density | null): InterviewView {
  const qs = data.find<Question>('questions', { projectId: id, scene }, 'no').map(questionView);
  const answered = qs.filter((q) => q.answer !== null).length;
  return { density, densityCounts: densityCounts(id), questions: qs, answered, total: qs.length, left: qs.length - answered };
}
export function interview(user: User, id: number): InterviewView {
  const p = getProject(user, id, false);
  return interviewOf(id, 'interview', p.density);
}
export function specsInterview(user: User, id: number): InterviewView {
  getProject(user, id, false);
  return interviewOf(id, 'specs', null);
}

export function setDensity(user: User, id: number, density: Density | null): number | InterviewView {
  const p = own(user, id);
  at(p, 2, [0, 1]);
  if (density === null) {
    data.tx(() => { data.remove('questions', { projectId: id, scene: 'interview' }); patch(p, { density: null, stage: 0 }); });
    return interviewOf(id, 'interview', null);
  }
  if (!['min', 'std', 'full'].includes(density)) throw bad(MSG.E10, ['密度は min・std・full のどれかです']);
  const count = densityCounts(id)[density];
  return startJob({ projectId: id, kind: 'questions', title: '質問の作成',
    lines: aiLines('企画書に足りない情報の洗い出し'),
    run: async (progress) => {
      const out = await runAi(aiProject(p), { kind: 'questions', count }, progress, '企画書に足りない情報の洗い出し');
      data.tx(() => {
        data.remove('questions', { projectId: id, scene: 'interview' });
        (out.questions ?? []).slice(0, count).forEach((q, i) => data.insert('questions', { projectId: id, scene: 'interview', no: i + 1, category: q.category, text: q.text, options: q.options }));
        patch(p, { density, stage: 1 });
      });
      record(id, `密度「${{ min: '最小', std: '標準', full: 'しっかり' }[density]}」を選びました`);
      return {};
    } });
}

export function startInterview(user: User, id: number): InterviewView {
  const p = own(user, id);
  at(p, 2, [1]);
  patch(p, { stage: 2 });
  return interviewOf(id, 'interview', p.density);
}

function saveAnswer(p: Project, scene: 'interview' | 'specs', questionId: number, input: Partial<AnswerInput>): Question[] {
  const choices = input.choices ?? [];
  const free = typeof input.free === 'string' ? input.free.trim() : '';
  if (!Array.isArray(choices) || choices.some((c) => typeof c !== 'string')) throw bad(MSG.E10, ['選択肢の形が正しくありません']);
  if (!choices.length && !free) throw bad(MSG.E10, ['答えを入れてください']);
  const q = data.findOne<Question>('questions', { id: questionId, projectId: p.id, scene });
  if (!q) throw notFound(MSG.E06);
  // BR-30 答え直しは、その場面のすべての質問に答える前だけ（上書きする）
  if (q.answer !== null && data.find<Question>('questions', { projectId: p.id, scene }).every((x) => x.answer !== null)) throw rule(MSG.E23, ['すべての質問に答えた後は、答え直せません']);
  // BR-28 質問にない選択肢は受け付けない。「未決事項にする」はほかの答えと一緒にしない
  const all = questionView(q).choices;
  if (choices.some((c) => !all.includes(c))) throw rule(MSG.E10, ['質問にない選択肢です']);
  if (choices.includes(UNDECIDED) && (choices.length > 1 || free)) throw rule(MSG.E10, ['「未決事項にする」は、ほかの答えと一緒に選べません']);
  const a = [...all.filter((c) => choices.includes(c)), ...(free ? [free] : [])].join('、');
  data.update('questions', { id: q.id }, { answer: a, answeredAt: nowIso() });
  return data.find<Question>('questions', { projectId: p.id, scene }, 'no');
}

export function answer(user: User, id: number, questionId: number, ans: Partial<AnswerInput>): number | InterviewView {
  const p = own(user, id);
  at(p, 2, [2]);
  const qs = saveAnswer(p, 'interview', questionId, ans);
  if (qs.some((q) => q.answer === null)) return interviewOf(id, 'interview', p.density);
  return startJob({ projectId: id, kind: 'planningDocs', title: '企画書の作成',
    lines: [counted('インタビューの答えの読み取り'), ...planningFiles(p)],
    run: async (progress) => {
      await runAi(aiProject(p), { kind: 'planningDocs', answers: qs.map((q) => ({ q: q.text, a: q.answer ?? '' })) }, progress, 'インタビューの答えの読み取り');
      record(id, `企画インタビューに答えました（${qs.length} 問）。企画書の初期版とインタビュー記録を作りました`);
      return {};
    } });
}

// ===== 3. プロトタイピング（FR-41〜FR-47） =====
// B-053 企画書とインタビュー記録のファイルの行（企画書の作成・プロトタイプの作成で AI が書く）
function planningFiles(p: Project): JobLine[] {
  return [fileLine(`docs/プロトタイプ_企画書（${p.appName}）.md`, '企画書'), fileLine('docs/プロトタイプ_インタビュー記録.md', 'インタビュー記録')];
}
function protoJob(p: Project, ds: DesignSystem, text: string, fix?: string, layout?: string): number {
  const version = p.protoVersion + 1;
  const read = p.protoVersion ? '直したいことの読み取り' : '企画書とデザインシステムの読み取り';
  return startJob({ projectId: p.id, kind: 'prototype', title: p.protoVersion ? 'プロトタイプの修正' : 'プロトタイプの作成',
    lines: [counted(read), fileLine('docs/プロトタイプ_画面イメージ/index.html', '画面イメージ'), ...planningFiles(p)],
    run: async (progress) => {
      await runAi(aiProject(p), { kind: 'prototype', designSystem: ds, version, fix, layout }, progress, read);
      patch(p, { protoVersion: version, designSystem: ds, stage: 1, previewOpened: false }); // FR-47 新しい版は、まだ開いていない
      record(p.id, `プロトタイプの版 ${version}（${text}）`);
      return {};
    } });
}
function checkDs(ds: string): DesignSystem {
  if (!(ds in DS_NAME)) throw bad(MSG.E10, ['デザインシステムを選んでください']);
  return ds as DesignSystem;
}
export function createPrototype(user: User, id: number, ds: string): number {
  const p = own(user, id);
  at(p, 3, [0]);
  if (p.protoVersion > 0) throw rule(MSG.E23);
  const d = checkDs(ds);
  return protoJob(p, d, DS_NAME[d]);
}
export function fixPrototype(user: User, id: number, text: string, layout?: string): number | FixNeedsLayout {
  const p = own(user, id);
  at(p, 3, [1]);
  const t = (text ?? '').trim();
  if (!t) throw bad(MSG.E10, ['直したいことを入れてください']);
  if (t.length > 4000) throw bad(MSG.E10, ['4,000 文字までにしてください']);
  if (layout !== undefined && !LAYOUTS.includes(layout)) throw bad(MSG.E10, ['画面構成を選び直してください']);
  if (!layout && LAYOUT_RE.test(t)) {
    // FR-45 画面の要素が変わるときだけ、合う型を 3 つ勧める
    const scored = LAYOUTS.map((l, i) => ({ i, s: [...l].filter((c) => t.includes(c)).length })).sort((a, b) => b.s - a.s);
    return { needsLayout: true, suggested: [scored[0].i, scored[1].i, scored[2].i] };
  }
  if (!p.designSystem) throw rule(MSG.E23, ['デザインシステムを選んで、プロトタイプを作ってから直してください']); // BR-29 決まった値で補わない
  return protoJob(p, p.designSystem, t, t, layout);
}
// FR-47 3. で、いまの版のプロトタイプを開いたことを記録する。確かめただけなので、最終更新は変えない（B-042）
// BR-31 説明を見せたことは、履歴に残さず、最終更新も変えない（一覧の並びを変えないため）
export function markIntro(user: User, id: number): ProjectView {
  const p = own(user, id);
  if (!p.introSeen.includes(p.step)) data.update('projects', { id }, { introSeen: [...p.introSeen, p.step] });
  return getProjectView(user, id);
}

export function openPrototype(user: User, id: number): ProjectView {
  const p = own(user, id);
  at(p, 3);
  if (!p.protoVersion) throw rule(MSG.E23);
  data.update('projects', { id }, { previewOpened: true });
  return projectView(user, data.findOne<Project>('projects', { id }) as Project);
}

export function changeDesignSystem(user: User, id: number, ds: string): number {
  const p = own(user, id);
  at(p, 3);
  if (p.protoVersion === 0) throw rule(MSG.E23);
  const d = checkDs(ds);
  return protoJob(p, d, `デザインシステムを ${DS_NAME[d]} に変えました`, `デザインシステムを ${DS_NAME[d]} に変える（直した内容は残す）`);
}

// ===== 4. 要件定義・設計と、5. の実装計画（FR-51〜FR-54・FR-61・FR-62） =====
function writeItems(p: Project, kind: ReviewKind, items: { title: string; path: string; heading: string; summary: string; points: string[] }[]): void {
  data.remove('review_items', { projectId: p.id, kind });
  items.forEach((it, idx) => data.insert('review_items', { projectId: p.id, kind, idx, title: it.title, path: `${it.path}#${it.heading}`, summary: it.summary, points: it.points }));
}
// B-053 要件定義書・設計書の作成で、AI が書くファイルごとの行
const SPECS_READ = '企画書・プロトタイプ・業務データ・インタビュー記録の読み取り';
const SPECS_FILES: [string, string][] = [
  ['CLAUDE.md', 'AI への指示'], ['docs/PRD.md', '要件定義書'], ['docs/design-features.md', '画面と機能の設計'], ['docs/design-architecture.md', 'アーキテクチャ設計'],
  ['docs/design-data-model.md', 'データモデル設計'], ['docs/implementation.md', '技術スタックと実装方針'], ['docs/coding-conventions.md', 'コーディング規約'],
  ['docs/security.md', 'セキュリティ設計'], ['docs/backlog.md', 'バックログ'],
];
const specsLines = () => [counted(SPECS_READ), ...SPECS_FILES.map(([f, l]) => fileLine(f, l))];
function specsDocsJob(p: Project): number {
  return startJob({ projectId: p.id, kind: 'specs', title: '要件定義書・設計書の作成',
    lines: specsLines(),
    run: async (progress) => {
      const answers = data.find<Question>('questions', { projectId: p.id, scene: 'specs' }, 'no').map((q) => ({ q: q.text, a: q.answer ?? '' }));
      if (answers.length) ws.write(p.id, 'docs/質疑の記録.md', `# 質疑の記録\n\n| 質問 | 答え |\n|---|---|\n${answers.map((a) => `| ${a.q} | ${a.a} |`).join('\n')}\n`);
      const out = await runAi(aiProject(p), { kind: 'specs', answers }, progress, SPECS_READ);
      data.tx(() => writeItems(p, 'specs', out.items ?? []));
      record(p.id, '要件定義書・設計書を作りました');
      return {};
    } });
}
export function generateSpecs(user: User, id: number): number {
  const p = own(user, id);
  at(p, 4);
  if (data.count('review_items', { projectId: id, kind: 'specs' })) throw rule(MSG.E23, ['要件定義書・設計書はもうできています']);
  if (data.count('questions', { projectId: id, scene: 'specs' })) return specsDocsJob(p);
  return startJob({ projectId: id, kind: 'specsQuestions', title: '要件定義書・設計書の作成', // 押したボタン「要件定義書・設計書を作る」に合わせる。質問がなければ続けて作る
    lines: aiLines('要件定義書・設計書に足りない業務の判断の洗い出し'),
    run: async (progress) => {
      const out = await runAi(aiProject(p), { kind: 'specsQuestions' }, progress, '要件定義書・設計書に足りない業務の判断の洗い出し');
      const qs = (out.questions ?? []).slice(0, MAX_SPEC_QUESTIONS); // 10 問まで
      if (!qs.length) {
        await progress.add(specsLines());
        const docs = await runAi(aiProject(p), { kind: 'specs', answers: [] }, progress, SPECS_READ);
        data.tx(() => writeItems(p, 'specs', docs.items ?? []));
        record(id, '要件定義書・設計書を作りました');
        return {};
      }
      data.tx(() => qs.forEach((q, i) => data.insert('questions', { projectId: id, scene: 'specs', no: i + 1, category: q.category, text: q.text, options: q.options })));
      return {};
    } });
}
export function answerSpecs(user: User, id: number, questionId: number, ans: Partial<AnswerInput>): number | InterviewView {
  const p = own(user, id);
  at(p, 4);
  const qs = saveAnswer(p, 'specs', questionId, ans);
  if (qs.some((q) => q.answer === null)) return interviewOf(id, 'specs', null);
  return specsDocsJob(p);
}

// path は「ファイル#見出し」。見出しは ## で始まるので、最初の # で分ける
function splitPath(path: string): [string, string] {
  const i = path.indexOf('#');
  return [path.slice(0, i), path.slice(i + 1)];
}
function itemFull(projectId: number, item: ReviewItem): string {
  const [file, heading] = splitPath(item.path);
  return ws.readSection(projectId, file, heading);
}
function itemOf(p: Project, kind: ReviewKind, idx: number): ReviewItem {
  const it = data.findOne<ReviewItem>('review_items', { projectId: p.id, kind, idx });
  if (!it) throw notFound(MSG.E06);
  return it;
}
function atReview(p: Project, kind: ReviewKind): void {
  if (kind === 'specs') at(p, 4); else at(p, 5, [0]);
}
export function reviewItems(user: User, id: number, kind: ReviewKind): ReviewItemView[] {
  getProject(user, id, false);
  return data.find<ReviewItem>('review_items', { projectId: id, kind }, 'idx').map((it) => ({ ...it, full: itemFull(id, it) }));
}
export function saveFull(user: User, id: number, kind: ReviewKind, idx: number, full: string): ReviewItemView {
  const p = own(user, id);
  atReview(p, kind);
  const it = itemOf(p, kind, idx);
  if (!(full ?? '').trim()) throw bad(MSG.E10, ['全文を空にはできません']);
  const [file, heading] = splitPath(it.path);
  ws.writeSection(id, file, heading, full);
  record(id, `${it.title}を直しました（直接編集）`); // BR-07
  return reviewItems(user, id, kind)[idx];
}
// 4. の「前へ」「次へ」で、いま開いている内容を段階として記録する（BR-06。B-054）
// BR-05 1. の「前へ」「次へ」で、いまの段階を記録する（B-072）
export function setStep1Position(user: User, id: number, index: unknown): ProjectView {
  const p = own(user, id);
  at(p, 1);
  const last = lastStep1Stage(p);
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index > last) throw bad(MSG.E10, [`index は 0〜${last} の整数です`]);
  // BR-05 段階「生成 AI の接続」から先は接続を確かめてから、段階「アプリ原案・業務データ」から先はチェックが済んでから（B-076）
  const ahead = index > p.stage; // 戻るのはいつでもできる
  const blocked = [ahead && index >= 2 && !aiReady(p.id) ? '生成 AI の接続を確かめてください' : '', ahead && index >= 3 && !p.checked ? '「内容をチェックする ✓」を済ませてください' : ''].filter(Boolean);
  if (blocked.length) throw rule(MSG.E52, blocked);
  patch(p, { stage: index });
  return getProjectView(user, id);
}
export function setSpecsPosition(user: User, id: number, index: unknown): ProjectView {
  const p = own(user, id);
  at(p, 4);
  if (typeof index !== 'number' || !Number.isInteger(index)) throw bad(MSG.E10, ['index は整数です']);
  itemOf(p, 'specs', index);
  patch(p, { stage: index });
  return getProjectView(user, id);
}
export function propose(user: User, id: number, idx: number, ask: string): number {
  const p = own(user, id);
  at(p, 4);
  const it = itemOf(p, 'specs', idx);
  const a = (ask ?? '').trim();
  if (!a) throw bad(MSG.E10, ['業務に合わないところを入れてください']);
  return startJob({ projectId: id, kind: 'proposal', title: '修正内容の提案',
    lines: aiLines(`「${it.title}」の修正案の作成`),
    run: async (progress) => {
      const out = await runAi(aiProject(p), { kind: 'proposal', title: it.title, section: itemFull(id, it), ask: a }, progress, `「${it.title}」の修正案の作成`);
      const pid = data.insert('proposals', { reviewItemId: it.id, ask: a, changes: out.changes ?? [], status: 'proposed' });
      ws.write(id, `.factory/proposals/${pid}.md`, out.full!); // normalize で確かめた（BR-29）
      const proposal = data.findOne<Proposal>('proposals', { id: pid }) as Proposal;
      return { proposal: { ...proposal, title: it.title } };
    } });
}
export function applyProposal(user: User, id: number, idx: number, proposalId: number): ReviewItemView {
  const p = own(user, id);
  at(p, 4);
  const it = itemOf(p, 'specs', idx);
  const pr = data.findOne<Proposal>('proposals', { id: proposalId, reviewItemId: it.id });
  if (!pr || pr.status !== 'proposed') throw notFound(MSG.E06);
  const [file, heading] = splitPath(it.path);
  ws.writeSection(id, file, heading, ws.read(id, `.factory/proposals/${proposalId}.md`));
  data.update('proposals', { id: proposalId }, { status: 'applied' });
  record(id, `${it.title}を直しました（生成AIで編集: ${pr.ask}）`);
  return reviewItems(user, id, 'specs')[idx];
}
export function makePlan(user: User, id: number): number {
  const p = own(user, id);
  at(p, 5, [0]);
  if (data.count('review_items', { projectId: id, kind: 'plan' })) throw rule(MSG.E23, ['実装計画はもうできています']);
  return startJob({ projectId: id, kind: 'plan', title: '実装計画の作成',
    lines: [counted('要件定義書・設計書の読み取り'), fileLine('docs/実装計画.md', '実装計画')],
    run: async (progress) => {
      const out = await runAi(aiProject(p), { kind: 'plan' }, progress, '要件定義書・設計書の読み取り');
      data.tx(() => writeItems(p, 'plan', out.items ?? []));
      record(id, '実装計画を立てました');
      return {};
    } });
}
export function fixPlanItem(user: User, id: number, idx: number, ask: string): number {
  const p = own(user, id);
  at(p, 5, [0]);
  const it = itemOf(p, 'plan', idx);
  const a = (ask ?? '').trim();
  if (!a) throw bad(MSG.E10, ['直したいことを入れてください']);
  return startJob({ projectId: id, kind: 'planFix', title: '実装計画の修正',
    lines: aiLines(`「${it.title}」の修正`),
    run: async (progress) => {
      const out = await runAi(aiProject(p), { kind: 'sectionFix', title: it.title, section: itemFull(id, it), ask: a }, progress, `「${it.title}」の修正`);
      const [file, heading] = splitPath(it.path);
      ws.writeSection(id, file, heading, out.full!); // normalize で確かめた（BR-29）
      record(id, `実装計画の${it.title}を直しました（生成AIで編集: ${a}）`);
      return {};
    } });
}

// ===== 5. アプリ作成（FR-63〜FR-66） =====
// FR-64 AI に作らせ、プレビューを起動して確かめる。起動しなければ、コンテナのログを AI に渡して直させる（3 回まで）
// AI の道具はファイルの読み書きだけで、AI は自分で起動を確かめられないため。起動したかを返す
const APP_FIX_TRIES = 3;
// FR-101 処理中のモーダルの行。起動しないときの直し直しは、そのときに行を足す
const STARTING = 'プレビューの起動';
const buildLines = (aiLine: string) => [counted(aiLine), counted(STARTING)];
async function buildApp(p: Project, note: string, progress: Progress, aiLine: string): Promise<boolean> {
  await runAi(aiProject(p), { kind: 'build', note }, progress, aiLine);
  for (let i = 0; ; i++) {
    await progress.enter(i === 0 ? STARTING : `プレビューの再起動（${i} 回目）`, true);
    const err = await restartPreview(p);
    if (err === null) return true;
    if (i === APP_FIX_TRIES) return false;
    log(`プレビューが起動しないので、AI に直させます project=${p.id} ${i + 1} 回目`, 'ai');
    await runAi(aiProject(p), { kind: 'build', note: `プレビューが起動しませんでした（app/ で npm ci && npm start）。次のコンテナのログを読んで、起動するように直す。\n${err}` }, progress, `プレビューの修正（${i + 1} 回目）`);
  }
}

export function build(user: User, id: number): number {
  const p = own(user, id);
  at(p, 5, [0]);
  if (data.count('review_items', { projectId: id, kind: 'plan' }) !== 3) throw rule(MSG.E23, ['実装計画ができていません']); // BR-08
  patch(p, { stage: 1 });
  return startJob({ projectId: id, kind: 'build', title: 'アプリの作成',
    lines: buildLines('アプリのコードの作成'),
    run: async (progress) => {
      let started: boolean;
      try {
        started = await buildApp(p, '初版', progress, 'アプリのコードの作成');
      } catch (e) {
        patch(p, { stage: 0 });
        throw e;
      }
      patch(p, { stage: 2, previewOpened: false });
      record(id, '初版を作りました');
      return started ? {} : { error: MSG.E45 };
    } });
}

export async function openPreview(user: User, id: number): Promise<{ url: string }> {
  const p = own(user, id);
  if (p.step === 5) at(p, 5, [2]);
  else if (p.step === 6) at(p, 6, [2]);
  else throw rule(MSG.E23);
  const url = await startPreview(p); // B-026 コンテナで起動し、開く URL（B-056）
  patch(data.findOne<Project>('projects', { id }) as Project, { previewOpened: true });
  return { url };
}

export function fixPreview(user: User, id: number, text: string): number {
  const p = own(user, id);
  at(p, 5, [2]);
  const t = (text ?? '').trim();
  if (!t) throw bad(MSG.E10, ['直したいことを入れてください']);
  return startJob({ projectId: id, kind: 'previewFix', title: 'プレビューの修正', lines: buildLines('プレビューを直すコードの修正'),
    run: async (progress) => {
      const started = await buildApp(p, `直したこと: ${t}`, progress, 'プレビューを直すコードの修正');
      patch(p, { previewOpened: false }); // BR-09 直した後は、もう一度開くまで押せない
      record(id, `プレビューを直しました（${t}）`);
      return started ? {} : { error: MSG.E45 };
    } });
}

// ===== レビューとテスト（FR-71〜FR-76） =====
export function findingsOf(user: User, id: number): FindingView[] {
  const p = getProject(user, id, false);
  return [...roundFindings(p, 'review'), ...roundFindings(p, 'test')].map((f) => ({ ...f, editable: f.result === null && !f.isAcceptance, categoryName: categoryOf(f) }));
}
// B-030 レビューの指摘の分類の名前（番号の頭が SR ならセキュリティレビュー、それ以外はコードレビュー）
function categoryOf(f: Finding): string | null {
  if (f.kind !== 'review') return null;
  return f.code.startsWith('SR') ? 'セキュリティレビュー' : 'コードレビュー';
}
function atStage(p: Project, s: number): void {
  if ((p.step !== 5 && p.step !== 6) || p.stage !== s) throw rule(MSG.E23);
}
export function startReview(user: User, id: number): number {
  const p = own(user, id);
  atStage(p, 3);
  if (p.reviewRound && !roundDone(p, 'review')) throw rule(MSG.E23, ['いまのレビューの指摘を先に対処してください']);
  const round = data.maxOf('findings', 'round', { projectId: id, kind: 'review' }) + 1;
  return startJob({ projectId: id, kind: 'review', title: 'レビュー',
    lines: aiLines('コードとセキュリティの確認と、指摘の洗い出し'),
    run: async (progress) => {
      const out = await runAi(aiProject(p), { kind: 'review' }, progress, 'コードとセキュリティの確認と、指摘の洗い出し');
      data.tx(() => {
        for (const f of out.findings ?? []) data.insert('findings', { projectId: id, round, kind: 'review', code: f.code, text: f.text, why: f.why, isAcceptance: false, action: 'fix' });
        patch(p, { reviewRound: round });
      });
      record(id, `レビューをしました（指摘 ${(out.findings ?? []).length} 件）`);
      return {};
    } });
}
export function startTests(user: User, id: number, tests: string[], limited: boolean): number {
  const p = own(user, id);
  atStage(p, 4);
  const chosen = [...new Set(tests ?? [])].sort();
  // BR-10 受け入れテストとスモークテストはいつも含める。ほかは選べない（B-006）
  if (limited || chosen.length !== 2 || !chosen.includes(ACCEPTANCE_TEST) || !chosen.includes(SMOKE_TEST)) throw rule(MSG.E23, ['受け入れテストとスモークテストは外せません。ほかのテストを選べるのは 10→100 で対応します']);
  if (p.testRound && !roundDone(p, 'test')) throw rule(MSG.E23, ['いまのテストの結果を先に対処してください']);
  const round = data.maxOf('findings', 'round', { projectId: id, kind: 'test' }) + 1;
  return startJob({ projectId: id, kind: 'test', title: 'テスト',
    lines: [...aiLines('テストの作成'), counted(TEST_RUN)],
    run: async (progress) => {
      await runAi(aiProject(p), { kind: 'test', tests: chosen }, progress, 'テストの作成');
      const found = await testedFindings(p, progress);
      data.tx(() => {
        for (const f of found) data.insert('findings', { projectId: id, round, kind: 'test', code: f.code, text: f.text, why: f.why, isAcceptance: f.isAcceptance, action: 'fix' });
        patch(p, { testRound: round });
      });
      record(id, `テストをしました（指摘 ${found.length} 件）`);
      return {};
    } });
}
// BR-37 テストの段階の結果は、AI の申告ではなく、ファクトリーが流したテストの JUnit XML で決める（B-040）
// 作業場所の PRD の受け入れ条件のうち、テストケースのないものは通らない扱いにする。流せなければ処理を失敗にする（ws.runAppTests）
const TEST_RUN = 'テストの実行';
const codeKey = (code: string) => code.replace(/-0*(\d+)$/, '-$1'); // AC-1 と AC-01 を同じ条件にする
type TestFinding = { code: string; text: string; why: string; isAcceptance: boolean };
async function testedFindings(p: Project, progress: Progress): Promise<TestFinding[]> {
  await progress.enter(TEST_RUN, true);
  const cases = ws.runAppTests(p.id);
  const acs = [...new Set(ws.read(p.id, 'docs/PRD.md').match(/\bAC-\d+\b/g) ?? [])];
  const tested = new Set<string>();
  const failed = new Map<string, TestFinding>();
  cases.forEach((c, i) => {
    const found = /\b(?:AC|ST)-\d+\b/.exec(c.name)?.[0] ?? `T-${i + 1}`;
    const code = acs.find((a) => codeKey(a) === codeKey(found)) ?? found; // 作業場所の PRD の書き方にそろえる
    tested.add(codeKey(code));
    if (c.failure !== null && !failed.has(codeKey(code))) failed.set(codeKey(code), { code, text: c.name, why: c.failure, isAcceptance: code.startsWith('AC-') });
  });
  const untested = acs.filter((a) => !tested.has(codeKey(a)))
    .map((a) => ({ code: a, text: 'テストがありません', why: '受け入れ条件を確かめるテストケースが、テストの結果にありません', isAcceptance: true }));
  log(`作ったアプリのテスト ケース ${cases.length} 件・通らない ${failed.size} 件・テストのない受け入れ条件 ${untested.length} 件`, 'ai');
  return [...failed.values(), ...untested];
}
function nextBacklogNo(projectId: number): string {
  const nums = [...ws.allBacklogNumbers(projectId),
    ...data.find<Finding>('findings', { projectId }).map((f) => Number(f.backlogNo?.slice(2) ?? 0)),
    ...data.find<Improvement>('improvements', { projectId }).map((i) => Number(i.backlogNo.slice(2)))];
  return `B-${String(Math.max(0, ...nums) + 1).padStart(3, '0')}`; // BR-17
}
export function applyFindings(user: User, id: number, kind: 'review' | 'test', actions: { id: number; action: FindingAction }[]): number {
  const p = own(user, id);
  atStage(p, kind === 'review' ? 3 : 4);
  const open = roundFindings(p, kind).filter((f) => f.result === null);
  if (!open.length) throw rule(MSG.E23, ['対処する指摘がありません']);
  const chosen = new Map<number, FindingAction>(open.map((f) => [f.id, 'fix']));
  for (const a of actions ?? []) {
    const f = open.find((x) => x.id === a.id);
    if (!f) throw notFound(MSG.E06);
    if (a.action !== 'fix' && a.action !== 'skip') throw bad(MSG.E10, ['対処は fix か skip です']);
    if (f.isAcceptance && a.action === 'skip') throw rule(MSG.E23, ['通らなかった受け入れ条件の対処は「修正」のまま変えられません']); // BR-11
    chosen.set(f.id, a.action);
  }
  return startJob({ projectId: id, kind: 'fix', title: kind === 'review' ? 'レビューの指摘の修正' : 'テストの結果の修正',
    lines: [...aiLines('指摘のあったコードの修正'), ...(kind === 'test' ? [counted(TEST_RUN)] : [])],
    run: async (progress) => {
      const fixes = open.filter((f) => chosen.get(f.id) === 'fix');
      const out = await runAi(aiProject(p), { kind: 'fix', scope: kind, findings: fixes.map((f) => ({ code: f.code, text: f.text, isAcceptance: f.isAcceptance })) }, progress, '指摘のあったコードの修正');
      // レビューの指摘は AI の結果で（normalize で確かめた。BR-29）、テストの結果は流し直したテストで決める（BR-37）
      const failing = new Set(kind === 'review' ? out.failing! : (await testedFindings(p, progress)).map((f) => codeKey(f.code)));
      const key = kind === 'review' ? (c: string) => c : codeKey;
      for (const f of open) {
        if (chosen.get(f.id) === 'skip') {
          const no = nextBacklogNo(id);
          ws.addBacklog(id, no, `${f.code} ${f.text}（${kind === 'review' ? 'レビュー' : 'テスト'}で修正しないことにした）`);
          data.update('findings', { id: f.id }, { action: 'skip', result: '修正しないことにしました（バックログに記録しました）', backlogNo: no });
        } else data.update('findings', { id: f.id }, { action: 'fix', result: failing.has(key(f.code)) ? '直せませんでした' : '直しました' });
      }
      if (kind === 'test') patch(p, { failingAcceptance: open.filter((f) => f.isAcceptance && failing.has(key(f.code))).length }); // BR-13
      record(id, `${kind === 'review' ? 'レビューの指摘' : 'テストの結果'}を対処しました`);
      return {}; // 通らない受け入れ条件の注意は、リリースの段階の画面に出す（BR-13。B-042）
    } });
}

// ===== リリース（FR-81〜FR-84・BR-15・BR-16・BR-34。B-039） =====
// 作ったアプリをファクトリーの EC2 の上にデプロイし、公開した URL を開いて確かめてからリリースする
export function createRelease(user: User, id: number, input: ReleaseInput): number {
  const p = own(user, id);
  atStage(p, 5);
  if (currentRelease(p)) throw rule(MSG.E25); // BR-15 デプロイした版は、リリースするまでもう一度デプロイしない
  const publicName = String(input?.publicName ?? '').trim();
  const asked = String(input?.publicPath ?? '').trim().replace(/\/$/, '');
  const publicPath = asked || `${BASE_PATH}/apps/${publicName}`;
  if (publicName !== p.publicName || publicPath !== p.publicPath) { // BR-15 名前とパスはデプロイするときに変えられる（B-061）
    const details = publishErrors(p, publicName, asked); // BR-34
    if (details.length) throw rule(MSG.E10, details);
  }
  // BR-15 パスを変えたら、直前のパスから転送する（次に変えるまで）
  const previousPath = p.publicPath && p.publicPath !== publicPath ? p.publicPath : p.previousPath;
  const version = nextVersion(id);
  const rid = data.insert('releases', { projectId: id, version });
  try {
    return startJob({ projectId: id, kind: 'release', noAi: true, title: 'アプリのデプロイ', failMessage: MSG.E50, lines: DEPLOY_LINES.map(counted),
      run: async (progress) => {
        try {
          const tag = await deploy({ ...p, publicName, publicPath, previousPath }, p, version, (line) => progress.enter(line, true));
          data.tx(() => {
            if (publicName !== p.publicName || publicPath !== p.publicPath) patch(p, { publicName, publicPath, previousPath });
            data.update('releases', { id: rid }, { imageTag: tag, deployedAt: nowIso() });
          });
        } catch (e) {
          data.remove('releases', { id: rid });
          throw e;
        }
        record(id, `${version} をデプロイしました（${publicPath}/${previousPath !== p.previousPath ? `。${previousPath}/ から転送します` : ''}）`);
        return {};
      } });
  } catch (e) {
    data.remove('releases', { id: rid });
    throw e;
  }
}
export function releasesOf(user: User, id: number): ReleaseView[] {
  const p = getProject(user, id, false);
  return data.find<Release>('releases', { projectId: id }, 'id DESC').map((r) => releaseView(p, r));
}
// BR-15 「開く ↗」で公開した URL を開いたことを記録する（読むだけで開いた人は記録しない）
export function markOpened(user: User, id: number, rid: number): ReleaseView {
  const p = getProject(user, id, false);
  const r = data.findOne<Release>('releases', { id: rid, projectId: id });
  if (!r || !r.imageTag) throw notFound(MSG.E06);
  if (p.ownerId === user.id) data.update('releases', { id: rid }, { opened: true });
  return releaseView(p, data.findOne<Release>('releases', { id: rid }) as Release);
}
export function checkRelease(user: User, id: number, rid: number, input: { checked?: boolean; acceptanceAck?: boolean }): ReleaseView {
  const p = own(user, id);
  atStage(p, 5);
  const r = data.findOne<Release>('releases', { id: rid, projectId: id });
  if (!r || r.releasedAt) throw notFound(MSG.E06);
  if (input.checked && !r.opened) throw rule(MSG.E23, ['公開した URL を開いてから確かめてください']); // BR-15
  data.update('releases', { id: rid }, { checked: input.checked ?? r.checked, acceptanceAck: input.acceptanceAck ?? r.acceptanceAck });
  return releaseView(p, data.findOne<Release>('releases', { id: rid }) as Release);
}

// ===== 6. アプリ改善（FR-91〜FR-97） =====
export function backlogOf(user: User, id: number): BacklogView {
  getProject(user, id, false);
  const imps = data.find<Improvement>('improvements', { projectId: id });
  return { items: ws.readBacklog(id), pending: imps.filter((i) => i.status === 'pending') };
}
export function addBacklogItem(user: User, id: number, text: string): BacklogView {
  const p = own(user, id);
  at(p, 6);
  const t = (text ?? '').trim();
  if (!t) throw bad(MSG.E10, ['新しい要望を入れてください']);
  if (t.length > 1000) throw bad(MSG.E10, ['1,000 文字までにしてください']);
  const no = nextBacklogNo(id);
  ws.addBacklog(id, no, t);
  record(id, `バックログに ${no} を足しました`);
  return backlogOf(user, id);
}
function improveJob(p: Project, imp: Improvement, fix?: string): number {
  return startJob({ projectId: p.id, kind: 'improvePlan', title: fix ? '改善の計画の修正' : '改善の計画の作成',
    lines: aiLines(fix ? '要件定義書・設計書を先に直す計画の修正' : '要件定義書・設計書を先に直す計画の作成'),
    run: async (progress) => {
      const out = await runAi(aiProject(p), { kind: 'improvePlan', backlogNo: imp.backlogNo, text: imp.text, fix }, progress, fix ? '要件定義書・設計書を先に直す計画の修正' : '要件定義書・設計書を先に直す計画の作成');
      data.update('improvements', { id: imp.id }, { planFull: out.planFull!, planFixes: fix ? imp.planFixes + 1 : imp.planFixes });
      if (!fix) patch(p, { stage: 1 });
      record(p.id, fix ? `${imp.backlogNo} の計画を直しました（${fix}）` : `${imp.backlogNo} に取り組みます（計画を立てました）`);
      return {};
    } });
}
export function startImprovement(user: User, id: number, backlogNo: string): number {
  const p = own(user, id);
  at(p, 6, [0]);
  const item = ws.readBacklog(id).find((b) => b.no === backlogNo);
  if (!item) throw notFound(MSG.E06);
  if (data.find<Improvement>('improvements', { projectId: id, backlogNo }).some((i) => i.status !== 'released')) throw rule(MSG.E23, ['この項目にはもう取り組んでいます']);
  const impId = data.tx(() => {
    const iid = data.insert('improvements', { projectId: id, backlogNo, text: item.text, status: 'plan' });
    endTime(id, { step: 6 });
    startTime(id, 6, iid);
    return iid;
  });
  return improveJob(p, data.findOne<Improvement>('improvements', { id: impId }) as Improvement);
}
function impOf(p: Project, impId: number): Improvement {
  const i = data.findOne<Improvement>('improvements', { id: impId, projectId: p.id });
  if (!i) throw notFound(MSG.E06);
  return i;
}
export function saveImprovementPlan(user: User, id: number, impId: number, full: string): ImprovementView {
  const p = own(user, id);
  at(p, 6, [1]);
  const i = impOf(p, impId);
  if (!(full ?? '').trim()) throw bad(MSG.E10, ['全文を空にはできません']);
  data.update('improvements', { id: i.id }, { planFull: full, planFixes: i.planFixes + 1 });
  ws.write(id, `.factory/plans/${i.backlogNo}.md`, full);
  record(id, `${i.backlogNo} の計画を直しました（直接編集）`);
  return improvementView(impOf(p, impId));
}
export function fixImprovementPlan(user: User, id: number, impId: number, ask: string): number {
  const p = own(user, id);
  at(p, 6, [1]);
  const i = impOf(p, impId);
  const a = (ask ?? '').trim();
  if (!a) throw bad(MSG.E10, ['直したいことを入れてください']);
  return improveJob(p, i, a);
}
export function approveImprovement(user: User, id: number, impId: number): number {
  const p = own(user, id);
  at(p, 6, [1]);
  const i = impOf(p, impId);
  if (i.status !== 'plan') throw rule(MSG.E23);
  return startJob({ projectId: id, kind: 'improveBuild', title: '改善の作成', lines: buildLines('改善のコードの作成'),
    run: async (progress) => {
      ws.write(id, `.factory/plans/${i.backlogNo}.md`, i.planFull);
      const started = await buildApp(p, `${i.backlogNo} ${i.text}`, progress, '改善のコードの作成');
      data.update('improvements', { id: i.id }, { status: 'built', checked: false, next: null });
      patch(p, { stage: 2, previewOpened: false });
      record(id, `${i.backlogNo} を作りました`);
      return started ? {} : { error: MSG.E45 };
    } });
}
export function checkImprovement(user: User, id: number, impId: number, checked: boolean): ImprovementView {
  const p = own(user, id);
  at(p, 6, [2]);
  const i = impOf(p, impId);
  if (checked && !p.previewOpened) throw rule(MSG.E23, ['プレビューを開いてから確かめてください']); // BR-14
  data.update('improvements', { id: i.id }, checked ? { checked: true } : { checked: false, next: null });
  return improvementView(impOf(p, impId));
}
export function nextImprovement(user: User, id: number, impId: number, next: string): ProjectView {
  const p = own(user, id);
  at(p, 6, [2]);
  const i = impOf(p, impId);
  if (next !== 'review' && next !== 'another') throw rule(MSG.E23, ['6. アプリ改善でも、レビューとテストは省けません']); // BR-12 リリースへ飛ばせない
  if (!i.checked) throw rule(MSG.E23, ['プレビューを開いてから確かめてください']); // BR-14
  data.tx(() => {
    data.update('improvements', { id: i.id }, { next });
    if (next === 'review') patch(p, { stage: 3, reviewRound: 0, testRound: 0 });
    else {
      data.update('improvements', { id: i.id }, { status: 'pending' });
      endTime(id, { step: 6 });
      startTime(id, 6);
      patch(p, { stage: 0, previewOpened: false });
    }
  });
  record(id, next === 'review' ? `${i.backlogNo} のレビューとテストに進みました` : `${i.backlogNo} を終え、次の修正に取り組みます（リリース待ち）`);
  return getProjectView(user, id);
}

// ===== 管理画面（FR-03・FR-05〜FR-08） =====
export function usage(): UsageView {
  const projects = data.find<Project>('projects', {}, 'started_at DESC, id DESC');
  const totals = Array(6).fill(0) as number[];
  const releasedHours: number[] = [];
  const rows = projects.map((p) => {
    const times = data.find<StepTime>('step_times', { projectId: p.id });
    const cells = [1, 2, 3, 4, 5, 6].map((s) => {
      const ts = times.filter((t) => t.step === s);
      const closed = ts.filter((t) => t.endedAt);
      const h = closed.reduce((a, t) => a + hoursBetween(t.startedAt, t.endedAt as string), 0);
      totals[s - 1] += h;
      const inProgress = s === p.step;
      return { hours: closed.length ? Math.round(h * 10) / 10 : null, inProgress, slow: h >= SLOW_HOURS };
    });
    if (data.find<Release>('releases', { projectId: p.id }).some((r) => r.releasedAt)) releasedHours.push(cells.slice(0, 5).reduce((a, c) => a + (c.hours ?? 0), 0));
    return { projectId: p.id, appName: p.appName || '（アプリ名はまだありません）', ownerName: userName(p.ownerId), cells };
  });
  const max = Math.max(...totals);
  return {
    releasedCount: releasedHours.length, projectCount: projects.length,
    avgReleaseHours: releasedHours.length ? Math.round((releasedHours.reduce((a, b) => a + b, 0) / releasedHours.length) * 10) / 10 : null,
    slowestStep: max > 0 ? `${totals.indexOf(max) + 1}. ${STEP_NAMES[totals.indexOf(max)]}` : null, rows,
  };
}

// B-028 ファクトリーが使う AI だけを返す（作ったアプリの中で使う AI は、作ったアプリの側で持つ）
export function aiSettings(): AiSettingView[] {
  return (['factory'] as AiTarget[]).map((target) => {
    const s = data.findOne<AiSetting & { secretRef?: string }>('ai_settings', { target });
    const { secretRef: _ref, ...rest } = s ?? { target, provider: 'anthropic' as const, endpoint: null, model: 'claude-opus-5-5', updatedBy: 0, updatedAt: '', verifiedAt: null, verifyError: null };
    return { ...rest, hasKey: !!s };
  });
}
function checkAiInput(target: string, input: AiSettingInput, needKey: boolean): void {
  if (target !== 'factory') throw notFound(MSG.E06); // B-028
  checkConnInput(input, needKey);
}
function checkConnInput(input: { provider?: unknown; endpoint?: string; apiKey?: string; model?: string }, needKey: boolean): void {
  const d: string[] = [];
  if (input.provider === 'foundry') {
    if (!/^https:\/\//.test(input.endpoint ?? '')) d.push('https:// で始まる URL を入れてください');
    if (!input.model?.trim()) d.push('モデル（デプロイ名）を入れてください');
  } else if (input.provider === 'anthropic') {
    if (!input.model?.trim()) d.push('モデルを選んでください');
  } else d.push('生成 AI を選んでください');
  if (needKey && !input.apiKey) d.push('API キーを入れてください');
  if (d.length) throw bad(MSG.E10, d);
}
export async function saveAiSetting(user: User, target: string, input: AiSettingInput): Promise<AiSettingView> {
  const existing = data.findOne<AiSetting>('ai_settings', { target });
  checkAiInput(target, input, !existing);
  requireReauth(user, input.password); // BR-33
  const secretRef = `factory/ai/${target}`;
  if (input.apiKey) await putSecret(secretRef, input.apiKey);
  data.upsertAiSetting({ target, provider: input.provider, endpoint: input.provider === 'foundry' ? input.endpoint : null,
    model: input.model?.trim(), secretRef, updatedBy: user.id, updatedAt: nowIso(), verifiedAt: null, verifyError: null }); // 保存し直すと「未確認」に戻る（BR-26）
  return aiSettings().find((s) => s.target === target) as AiSettingView;
}
export async function testAiSetting(user: User, target: string, input: AiSettingInput): Promise<{ ok: boolean; message: string }> {
  const existing = data.findOne<AiSetting & { secretRef: string }>('ai_settings', { target });
  checkAiInput(target, input, !existing);
  requireReauth(user, input.password); // BR-33 保存した API キーを、入れ替えた接続先に送らせない
  const savedKey = existing ? await getSecret(existing.secretRef) : '';
  const key = input.apiKey || savedKey;
  const s: AiSetting = { target: target as AiTarget, provider: input.provider, endpoint: input.provider === 'foundry' ? input.endpoint ?? null : null, model: input.model?.trim() ?? '', updatedBy: 0, updatedAt: '', verifiedAt: null, verifyError: null };
  const r = await testConnection(s, key);
  const out = r.ok ? r : { ok: false, message: `${MSG.E41}（${r.message}）` };
  // 保存してある設定と同じ情報で確かめたときだけ、結果を記録する（BR-26）
  const same = existing && key === savedKey && existing.provider === s.provider
    && existing.endpoint === s.endpoint && existing.model === s.model;
  if (same) recordVerify(target as AiTarget, r);
  return out;
}

// ===== プロジェクトの生成 AI の接続（BR-38・FR-115。B-076） =====
function factoryView(): ProjectAiSettingView['factory'] {
  const f = data.findOne<AiSetting>('ai_settings', { target: 'factory' });
  return f ? { provider: f.provider, model: f.model, verifiedAt: f.verifiedAt, verifyError: f.verifyError } : null;
}
// API キーの値は返さない（BR-20）。管理者は読むだけ（BR-02）
export function projectAiSetting(user: User, id: number): ProjectAiSettingView {
  const p = getProject(user, id, false);
  const r = projectAiRow(p.id);
  const factory = factoryView();
  if (!r) return { source: null, provider: null, endpoint: null, model: null, hasKey: false, verifiedAt: null, verifyError: null, factory };
  if (r.source === 'factory') return { source: 'factory', provider: null, endpoint: null, model: null, hasKey: false, verifiedAt: factory?.verifiedAt ?? null, verifyError: factory?.verifyError ?? null, factory };
  return { source: 'own', provider: r.provider, endpoint: r.endpoint, model: r.model, hasKey: !!r.secretRef, verifiedAt: r.verifiedAt, verifyError: r.verifyError, factory };
}
// 確かめて通ったときだけ保存する。通らなければ何も変えない
export async function saveProjectAiSetting(user: User, id: number, input: ProjectAiSettingInput): Promise<ProjectAiSettingView> {
  const p = own(user, id);
  if (input.source !== 'factory' && input.source !== 'own') throw bad(MSG.E10, ['使う接続を選んでください']);
  const row = projectAiRow(p.id);
  const savedRef = row?.source === 'own' ? row.secretRef : null;
  if (input.source === 'own') checkConnInput(input, !savedRef);
  requireReauth(user, input.password); // BR-33 接続先を書き換えて、業務データをほかの AI サービスに送らせない
  if (data.count('jobs', { projectId: id, status: 'running' })) throw conflict(MSG.E07); // BR-19
  const base = { projectId: id, updatedBy: user.id, updatedAt: nowIso(), verifyError: null };
  if (input.source === 'factory') {
    if (!factoryView()?.verifiedAt) throw rule(MSG.E43);
    data.upsertProjectAiSetting({ ...base, source: 'factory', provider: null, endpoint: null, model: null, secretRef: null, verifiedAt: null });
    if (savedRef) await deleteSecret(savedRef);
  } else {
    const conn = { provider: input.provider as AiSetting['provider'], endpoint: input.provider === 'foundry' ? input.endpoint ?? null : null, model: input.model?.trim() ?? '' };
    const key = input.apiKey || (savedRef ? await getSecret(savedRef) : '');
    const r = await testConnection(conn, key);
    if (!r.ok) throw rule(`${MSG.E41}（${r.message}）`);
    const secretRef = `factory/ai/p${id}`;
    if (input.apiKey) await putSecret(secretRef, input.apiKey);
    data.upsertProjectAiSetting({ ...base, source: 'own', ...conn, secretRef, verifiedAt: nowIso() });
  }
  log(`プロジェクトの生成 AI の接続を保存しました project=${id} source=${input.source}`);
  return projectAiSetting(user, id);
}

export function users(): UserView[] {
  return data.find<User>('users', {}, 'id').map((u) => ({ id: u.id, loginId: u.loginId, name: u.name, role: u.role, createdOn: u.createdOn, status: u.mustChangePassword ? '仮のパスワード' : '使用中' }));
}
export function createUser(user: User, input: UserInput): UserCreated {
  return addUser(input, () => requireReauth(user, input.password)); // BR-33
}
// 最初の管理者（npm run create-admin。FR-102）は、ログインしている人がいないので、パスワードの入れ直しをしない
export function addUser(input: Omit<UserInput, 'password'>, beforeInsert: () => void = () => undefined): UserCreated {
  const d: string[] = [];
  const loginId = (input.loginId ?? '').trim();
  const name = (input.name ?? '').trim();
  if (!/^[A-Za-z0-9_.@-]{3,64}$/.test(loginId)) d.push('半角英数字と _ - . @ で 3〜64 文字にしてください');
  if (!name || name.length > 50) d.push('氏名を入れてください（50 文字まで）');
  if (input.role !== 'member' && input.role !== 'admin') d.push('役割を選んでください');
  if (d.length) throw bad(MSG.E10, d);
  if (data.findOne<User>('users', { loginId })) throw rule(MSG.E26); // BR-21
  beforeInsert();
  const pw = temporaryPassword();
  const id = data.insert('users', { loginId, name, role: input.role, passwordHash: hashPassword(pw), mustChangePassword: true, createdOn: today() });
  return { user: users().find((u) => u.id === id) as UserView, temporaryPassword: pw };
}

// ===== アプリのパス（FR-110・BR-35。B-039） =====
export function appPaths(): AppPathView[] {
  return data.find<AppPath>('app_paths', {}, 'id').map((a) => {
    const p = data.findOne<Project>('projects', { id: a.projectId }) as Project;
    return { ...a, projectName: p.appName || p.folder, ownerName: userName(p.ownerId), inUse: p.publicPath === a.path, forwarding: p.previousPath === a.path };
  });
}
export function addAppPath(user: User, input: AppPathInput): AppPathView {
  const path = String(input?.path ?? '').trim().replace(/\/$/, '');
  if (!APP_PATH_RE.test(path)) throw rule(MSG.E10, ['/ で始まる英小文字・数字・- の 1 階層にしてください']);
  if (path === BASE_PATH) throw rule(MSG.E10, [`${BASE_PATH} の下は登録できません`]);
  const p = data.findOne<Project>('projects', { id: Number(input?.projectId) });
  if (!p || p.archivedAt) throw notFound(MSG.E06);
  if (data.count('app_paths', { path })) throw rule(MSG.E10, ['このパスはもう登録されています']);
  requireReauth(user, input.password); // BR-33
  const id = data.insert('app_paths', { path, projectId: p.id, createdBy: user.id, createdAt: nowIso() });
  log(`アプリのパスを登録しました path=${path} project=${p.id}`);
  return appPaths().find((a) => a.id === id) as AppPathView;
}
export function removeAppPath(user: User, pathId: number, password: unknown): void {
  const a = data.findOne<AppPath>('app_paths', { id: pathId });
  if (!a) throw notFound(MSG.E06);
  if (data.count('projects', { publicPath: a.path })) throw conflict(MSG.E49);
  requireReauth(user, password); // BR-33
  data.remove('app_paths', { id: pathId });
  // BR-35 前のパスとして転送していれば、転送をやめる（B-061）
  const forwarding = data.findOne<Project>('projects', { previousPath: a.path });
  if (forwarding) {
    data.update('projects', { id: forwarding.id }, { previousPath: null }); // 管理者の操作なので、最後に直した日時は変えない
    void writeRoute({ ...forwarding, previousPath: null });
  }
  log(`アプリのパスを解除しました path=${a.path}`);
}

export function shiftOpenStep(projectId: number, minutes: number): void {
  for (const t of data.find<StepTime>('step_times', { projectId, endedAt: null })) {
    data.update('step_times', { id: t.id }, { startedAt: nowIso(new Date(new Date(t.startedAt).getTime() - minutes * 60_000)) });
  }
}

export type { JobResult };
