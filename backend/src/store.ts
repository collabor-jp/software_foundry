import type {
  AiProvider, AiSettingInput, AiSettingView, AiTestResult, GithubSettingInput, GithubSettingView, ProxySettingInput, ProxySettingView, AnswerInput, AutoInputs, BacklogView, DataSheet, Density, DesignSystem, Finding, FindingAction, FindingView,
  HistoryEntry, HistoryView, Improvement, ImprovementView, InterviewView, JobEvent, JobLine, JobResult, JobSummary, Phase, Project, ProjectCard, ProjectFile, ProjectRefs,
  AppLogView, ProjectFileView, ProjectView, Proposal, Question, QuestionView, Release, ReleaseView, ReviewItem, ReviewItemView,
  ConsoleLine, RepoFile, ReviewChoice, ReviewKind, ReviewInput, ReviewRange, ReviewTarget, Role, Step, ReleaseInput, StepIntro, StepTime, TestCaseKind, TestCaseView, TestResult, TestResultView, TraceRow, TransferInput, UsageRow, UsageView, User, UserCreated, UserInput, UserUpdateInput, UserView, AiSetting, FileKind, AppFeature, SpecPhase,
} from '../../shared/types.js';
import { appAiSaved, appAiView, dropAppAiSecret, usesAppAi } from './appAi.js';
import { BASE_PATH, GITHUB_ORG, MAX_SPEC_QUESTIONS, SLOW_HOURS, UNDECIDED } from './config.js';
import * as data from './db.js';
import { display, hoursBetween, nowIso, today } from './dates.js';
import { bad, conflict, forbidden, notFound, rule, upstream } from './errors.js';
import { checkDraft, readSheets, safeName, validate, type Upload } from './files.js';
import { aiLines, counted, fileLine, startJob, writeLines } from './jobs.js';
import type { FindingDraft, Progress, ReviewItemDraft } from './ai/types.js';
import { consoleAfter, log, logError } from './log.js';
import { APPNAME_RULE, FOLDER_RULE, MSG } from './messages.js';
import * as ws from './workspace.js';
import { restartPreview, startPreview, stopPreview } from './preview.js';
import { DEPLOY_LINES, appLogs, deploy, retireApp, startApp, stopApp, urlOf } from './apps.js';
import { aiReady, modelChoices, modelOf, recordVerify, requireAiReady, runAi, testConnection } from './ai/provider.js';
import { putSecret, getSecret, deleteSecret } from './aws.js';
import { forgetProxyPassword, savedProxy } from './ai/proxy.js';
import { hashPassword, requireReauth, resetTotp, temporaryPassword } from './auth.js';
import type { AiProject } from './ai/types.js';
import { saveAppAiAndRestart } from './appAiSave.js';

// ===== 名前と固定の文 =====
export const STEP_NAMES = ['初期設定・情報入力', '企画インタビュー', 'プロトタイピング', '要件定義・設計', 'アプリ作成', 'アプリ改善'];
// B-184 4. は、作ったファイルごとの段階の中で、見出しごとのタブで確かめる。ファイルの順が段階の順（PRD.md・design-data-model.md・implementation.md のスモークテスト）
const SMOKE_HEADING = '### スモークテスト';
const SPEC_GROUPS: { file: string; name: string }[] = [
  { file: 'docs/PRD.md', name: '要件定義書' }, { file: 'docs/design-data-model.md', name: 'データモデル設計書' }, { file: 'docs/implementation.md', name: 'テスト項目' },
];
const specGuides = (names: string[]) => names.map((t, i) => `${t}を、タブで見出しごとに切り替えて確認します。業務に合わない箇所があれば「直接編集」か「生成AIで編集」で修正します。${i < names.length - 1 ? '「次へ」を押して次の内容へ進みます。' : '確認が完了したら、次のステップへ進めます。'}`);
// B-147 4. は、はじめに要件・設計に関するインタビューの段階を出す。B-183 で「内容の分析」と「インタビュー」の 2 つに分けた。
// 保存する段階の番号は、文書を作る前は 0 分析・1 インタビュー、作った後は内容（ファイル）の番号で、画面に出す番号だけを 2 つずらす（データを移さず、履歴から戻しても番号がずれない）
const SPEC_ANALYZE = '要件・設計に関するインタビュー内容の分析';
const SPEC_ASK = '要件・設計に関するインタビュー';
const SPEC_ANALYZE_GUIDE = 'AI が企画書・プロトタイプ・業務データ・インタビュー記録を読み、要件定義書・設計書を作成するために不足している情報を洗い出します。「インタビュー内容の分析」を押すと、これから質問する内容の一覧が表示されます。確認したら「インタビューを始める」を押します（質問が不要な場合は、AI がそのまま要件定義書・設計書を作成し、内容の確認に進みます）。';
const SPEC_ASK_GUIDE = '要件定義書・設計書を作成するために不足している情報について、インタビュー形式で 1 問ずつ回答していただきます。質問ごとに、実施するフェーズ（1→10 の初版で作るか、10→100 の改善で作るか）を選択します。最後の質問に回答した後で「要件定義書・設計書の作成」を押すと、AI が要件定義書・設計書を作成します。';
// B-181 1. に「汎用的な機能」を足した
const STAGES: string[][] = [['プロジェクト名・アプリ名', 'アプリ原案・業務データ', '汎用的な機能', '実行モード', '事前設定'], ['密度を選ぶ', '質問を確かめて更新する', '質問に答える', 'プロトタイプ企画書の作成'], ['デザインシステムの選択', 'プロトタイプの作成', 'プロトタイプの動作確認', 'プロトタイプの修正'], [SPEC_ANALYZE, SPEC_ASK, ...SPEC_GROUPS.map((g) => g.name)], // B-129・B-131・B-183・B-184
  ['実装計画', 'アプリ作成', '動作確認', '修正', 'レビュー', 'テスト', 'リリース'], ['取り組む 1 件を選ぶ', 'プロトタイプで確認', '計画を承認する', '動作確認', '修正', 'レビュー', 'テスト', 'リリース']]; // B-144 6. も動作確認と修正に分けた。B-182 プロトタイプで確認
const PHASE_LABEL: Record<Phase, string> = { '0→1': '0→1 プロトタイピング', '1→10': '1→10 初版を作る', '10→100': '10→100 改善を続ける' };
const REVIEW_GUIDE = 'レビューの対象を確認し（現在はすべてを対象にレビューします）、「レビューを始める」を押します。レビューの指摘ごとの対処を確認し、変更したいものだけ変更してから「修正する」を押します。レビューとテストは省略できません。';
const TEST_GUIDE = 'タブ「トレーサビリティ」で要件・受け入れ条件・テストケースのつながりを、種類ごとのタブでアプリの作成時に作成したテストケースを確認してから「テストの実行」を押します（テストケースは 4. 要件定義・設計の受け入れ条件とテスト項目から作成します）。テストケースの表で行ごとの結果と対処を確認し、変更したいものだけ変更して「修正する」を押します。合格しなかった受け入れ条件は、すべて「修正」の対象になります。';
const RELEASE_GUIDE = 'レビューとテストの状況を確認して（確認すべき箇所は強調して表示しています）、2 つの ✓ を付けます。デプロイの情報を確認して「デプロイする」を押します。デプロイが完了したら「開く ↗」で公開した URL を開いて動作を確認し、✓ を付けて「次のステップへ進む →」でリリースします。';
const GUIDES: string[][] = [['プロジェクト名とアプリ名を入力します。入力したら「次へ」を押します。', 'アプリ原案と業務データをアップロードし（なくてもかまいません）、「内容をチェックする ✓」を押します。チェックが完了すると「次へ」を押せるようになります。', '作るアプリに入れる汎用的な機能（ログイン画面・二段階認証など）を選択し（選ばなくてもかまいません）、「次へ」を押します。', '実行モードを選択します。手動の場合は、次のステップへ進めます。自動モードの場合は「次へ」を押して、事前設定を選択します。', '2. 企画インタビューで質問する数（密度）を選択し、「次のステップへ進む →」を押します。'],
  ['企画インタビューでどこまで質問するか（密度）を選択します。選択すると、これから質問する内容の一覧が表示されます。', 'これから質問する内容の一覧を確認します。問題がなければ「質問を開始する」を押します。', 'インタビュー形式で 1 問ずつ、選択肢のカードを選ぶか文章を入力して回答します。最後の質問に回答した後で「次へ」を押します。', '「プロトタイプ企画書の作成」を押すと、AI がインタビューの回答をもとに、プロトタイプ企画書の初期版とインタビュー記録を作成します。作成が完了したら、次のステップへ進めます。'],
  ['プロトタイプに使うデザインシステムを選択し、「次へ」を押します。', '「プロトタイプの作成」を押すと、AI がプロトタイプ企画書からプロトタイプを作成します。作成が完了したら「次へ」を押します。', '「プロトタイプを開く ↗」を押して別のタブでプロトタイプを開き、実際に操作して動作を確認してから「次へ」を押します。', 'プロトタイプを別のタブで操作し、修正したい内容を入力して「プロトタイプの修正」を押します。修正するたびに版が上がり、履歴に残ります。修正が不要になったら、次のステップへ進めます。'],
  [SPEC_ANALYZE_GUIDE, SPEC_ASK_GUIDE, ...specGuides(SPEC_GROUPS.map((g) => g.name))],
  ['AI が作成した実装計画の、作成する機能・作成しないもの・未決事項の扱いを順に確認します。修正したい箇所があれば「直接編集」か「生成AIで編集」で修正します。最後の「未決事項の扱い」で「この実装計画で作る」を押します。', '「アプリの作成」を押すと、AI が承認された実装計画から初版のアプリを作成します。', '「プレビューを開く ↗」を押して別のタブでアプリを開き、実際に操作して動作を確認します。問題がなければ「アプリの動作を確かめた」にチェックを付けて（プレビューを開くとチェックを付けられるようになります）、「次へ」を押します。', '動作に問題があれば、修正したい内容を入力して「アプリの修正」を押します。修正した後は、もう一度「プレビューを開く ↗」で動作を確認してチェックを付けます。修正が不要であれば、そのまま「次へ」を押します。', REVIEW_GUIDE, TEST_GUIDE, RELEASE_GUIDE],
  ['バックログから取り組む項目を 1 件選択します。新しい要望は「＋ バックログの追加」で追加します。', '画面と動きを先にプロトタイプで確認するときは、直したいこと（はじめは選択した項目の内容が入っています）を確認して「プロトタイプの修正」を押し、「プロトタイプを開く ↗」で確認します。使わないときは、そのまま「次へ」を押します。「次へ」を押すと、AI が修正の計画を作成します。', '計画の全文と整形した表示を確認します。修正したい箇所があれば「直接編集」か「生成AIで編集」で修正します。問題がなければ「この計画で進める」を押します。', '「プレビューを開く ↗」で動作を確認して「プレビューで動きを確かめた」に ✓ を付け（プレビューを開くと付けられるようになります）、「次へ」を押します。', '動作に問題があれば、修正したい内容を入力して「アプリの修正」を押します。修正した後は、もう一度「プレビューを開く ↗」で動作を確認して ✓ を付けます。✓ を付けると、次に進む段階（レビューとテスト・次の修正に取り組む）を選択できます。', REVIEW_GUIDE, TEST_GUIDE, RELEASE_GUIDE.replace('「次のステップへ進む →」', '「このバックログの修正を完了」')]]; // B-171 6. は次のステップがない
// ステップのはじめの説明（FR-103。文は docs/design-features.md の SC-02）
const SAME_AS_5 = '5. と同じです';
const INTROS: Omit<StepIntro, 'title'>[] = [
  { summary: 'プロジェクト名とアプリ名を決め、アプリ原案と業務データをアップロードします。次のステップでは、AI がこれらを材料にして、不足している情報をインタビュー形式で質問します。',
    flow: [{ name: 'プロジェクト名・アプリ名', text: 'プロジェクト名とアプリ名を入力します' },
      { name: 'アプリ原案・業務データ', text: 'アプリ原案と業務データをアップロードし（なくてもかまいません）、「内容をチェックする ✓」で入力した内容を確認します' }, { name: '汎用的な機能', text: 'ログイン画面・二段階認証など、作るアプリに入れる汎用的な機能を選択します（選ばなくてもかまいません）' }, { name: '実行モード', text: '手動で進めるか自動モードで進めるかを選択します（自動モードの場合は、続けて事前設定で密度を選択します）' }],
    done: '「内容をチェックする ✓」が完了し、実行モードを選択したら' },
  { summary: 'AI がアプリ原案と業務データを読み込み、不足している情報をインタビュー形式で質問します。回答をもとに、AI がプロトタイプ企画書を作成します。',
    flow: [{ name: '密度を選ぶ', text: '質問する数を「最小」「標準」「しっかり」から選択します' }, { name: '質問を確かめて更新する', text: 'これから質問する内容の一覧を確認します' }, { name: '質問に答える', text: '選択肢を選ぶか文章を入力して回答します。その場で決められないことは「未決事項にする」を選択できます' }, { name: 'プロトタイプ企画書の作成', text: '回答をもとに、AI がプロトタイプ企画書とインタビュー記録を作成します' }],
    done: 'プロトタイプ企画書を作成したら' },
  { summary: 'AI がプロトタイプ企画書から、実際に操作して確認できる画面（プロトタイプ）を作成します。別のタブで操作してみて、納得できるまで修正します。',
    flow: [{ name: 'デザインシステムの選択', text: '画面の見た目の決まり（デザインシステム）を 4 つから選択します（最初は Human Interface Guidelines が選択されています）' }, { name: 'プロトタイプの作成', text: 'AI がプロトタイプを作成します' }, { name: 'プロトタイプの動作確認', text: '作成したプロトタイプを別のタブで開き、実際に操作して確認します' }, { name: 'プロトタイプの修正', text: '修正したい内容を入力して、AI に修正を依頼します' }],
    done: 'プロトタイプを作成して「プロトタイプの修正」に進んだら（進む前に、現在の版のプロトタイプを開いて確認します）' },
  { summary: 'AI がプロトタイプとプロトタイプ企画書から、要件定義書と設計書を作成します。要件定義書・設計書を作成するために不足している情報についてインタビュー形式で回答した後、要件定義書・データモデル設計書・テスト項目を順に確認し、業務に合わない箇所を修正します。',
    flow: [{ name: SPEC_ANALYZE, text: 'AI が要件定義書・設計書を作成するために不足している情報を洗い出し、これから質問する内容の一覧を表示します' }, { name: SPEC_ASK, text: '不足している情報について、質問ごとに実施するフェーズを選んで回答します。回答が終わると、AI が要件定義書・設計書を作成します' },
      { name: '要件定義書', text: '要件定義書（PRD.md）を、成功の指標・想定ユーザと利用場面・業務ルール・受け入れ条件など、見出しごとのタブで確認します' }, { name: 'データモデル設計書', text: 'データモデル設計書（design-data-model.md）を、見出しごとのタブで確認します' }, { name: 'テスト項目', text: 'スモークテストで確認する項目を確認します' }],
    done: '最後の「テスト項目」まで確認したら' },
  { summary: 'AI が要件定義書と設計書から、初版のアプリを作成します。動作を確認し、レビューとテストを行ってからリリースします。',
    flow: [{ name: '実装計画', text: '作成する機能・作成しないもの・未決事項の扱いを確認します' }, { name: 'アプリ作成', text: '「アプリの作成」を押すと、AI がアプリを作成します' }, { name: '動作確認', text: 'プレビューを開いて動作を確認します' }, { name: '修正', text: '修正したい内容を入力して、AI に修正を依頼します' },
      { name: 'レビュー', text: 'AI がコードとセキュリティを確認し、指摘された箇所を修正します' }, { name: 'テスト', text: 'AI がテストを作成して実行し、合格しなかった箇所を修正します' }, { name: 'リリース', text: 'デプロイし、公開した URL を開いて確認してからリリースします' }],
    done: '公開した URL を確認してリリースしたら' },
  { summary: '使いながら出てきた要望を、バックログから 1 件ずつ選んで修正します。修正した後は、レビューとテストを行ってからリリースします。このステップを繰り返して、アプリを改善し続けます。',
    flow: [{ name: '取り組む 1 件を選ぶ', text: 'バックログから 1 件を選択します' }, { name: 'プロトタイプで確認', text: '必要なときだけ、AI にプロトタイプを修正させ、画面と動きを先に確認します' }, { name: '計画を承認する', text: 'AI が作成した修正の計画を確認します' }, { name: '動作確認', text: 'AI が修正したアプリを、プレビューで確認します' }, { name: '修正', text: '修正したい内容を入力して、AI に修正を依頼します' },
      { name: 'レビュー', text: SAME_AS_5 }, { name: 'テスト', text: SAME_AS_5 }, { name: 'リリース', text: SAME_AS_5 }],
    done: 'リリースすると、次の 1 件を選択できます' },
];
// FR-130 作るアプリの汎用的な機能（名前は AI への指示に使う。画面の名前と説明は frontend の定数。B-181）
const APP_FEATURES: Record<AppFeature, string> = { login: 'ログイン画面（ID とパスワードでログインしてから使う）', totp: '二段階認証（ログインのときに、スマホの Google Authenticator の 6 桁のコード（TOTP）も入れる）', users: '利用者の管理（管理者が、アプリを使う人を登録する）', roles: '役割による権限（管理者と一般の利用者で、できる操作を分ける）', audit: '操作の記録（誰が・いつ・何をしたかを記録し、一覧で見られるようにする）', csv: 'CSV の書き出し（一覧の内容を CSV ファイルに書き出す）', ai: '生成 AI の利用（アプリの中で生成 AI を使う。接続は作った人がソフトウェアファウンドリで入れる。B-194）' };
const NEED_LOGIN: AppFeature[] = ['totp', 'users', 'roles']; // BR-44
const DS_NAME: Record<DesignSystem, string> = { apple: 'Human Interface Guidelines', material: 'Material Design', digital: 'デジタル庁 Design System', spindle: 'Spindle' };
const FOLDER_RE = /^[A-Za-z][A-Za-z0-9_-]{2,29}$/; // BR-03（B-097）
const APPNAME_BAD = /[\\/:*?"<>|]/;
const PUBLIC_NAME_RE = /^[a-z][a-z0-9-]{2,29}$/; // BR-34

export const phaseOf = (step: number): Phase => (step <= 3 ? '0→1' : step <= 5 ? '1→10' : '10→100');
const aiProject = (p: Project): AiProject => ({ id: p.id, folder: p.folder, appName: p.appName, designSystem: p.designSystem, protoVersion: p.protoVersion, aiModel: p.aiModel,
  notes: data.find<ProjectFile>('project_files', { projectId: p.id }).filter((f) => f.note).map((f) => ({ kind: f.kind, fileName: f.fileName, note: f.note as string })),
  // FR-130 2. から渡す。B-194 BR-49
  features: p.step >= 2 ? (p.appFeatures ?? []).map((key) => APP_FEATURES[key]) : [], usesAi: p.step >= 2 && usesAppAi(p) });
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
// 5.・6. の段階「レビュー」「テスト」「リリース」の番号（どちらも動作確認と修正の後。B-135・B-144）
// 6. は「取り組む 1 件を選ぶ」の後に「プロトタイプで確認」があるので、「計画を承認する」から後が 1 つずれる（B-182）
type StageKey = 'review' | 'test' | 'release';
const STAGE_KEYS: StageKey[] = ['review', 'test', 'release'];
const shift = (p: Project) => (p.step === 6 ? 1 : 0);
const checkStage = (p: Project) => 2 + shift(p); // 段階「動作確認」
const fixStage = (p: Project) => 3 + shift(p); // 段階「修正」
function stageNo(p: Project, key: StageKey): number {
  return 4 + shift(p) + STAGE_KEYS.indexOf(key);
}
function stageKeyOf(p: Project): StageKey | null {
  return p.step === 5 || p.step === 6 ? STAGE_KEYS.find((k) => stageNo(p, k) === p.stage) ?? null : null;
}

function patch(p: Project, change: Partial<Project>): Project {
  data.update('projects', { id: p.id }, { ...change, updatedAt: nowIso() });
  return data.findOne<Project>('projects', { id: p.id }) as Project;
}

// FR-16 直すたびに履歴を残す（リポジトリにコミットして push する）
function record(projectId: number, text: string): void {
  const p = data.findOne<Project>('projects', { id: projectId }) as Project;
  const sha = ws.commit(projectId, text);
  const snapshot = { step: p.step, stage: p.stage, checked: p.checked, density: p.density, designSystem: p.designSystem, appFeatures: p.appFeatures, protoVersion: p.protoVersion,
    previewOpened: p.previewOpened, failingAcceptance: p.failingAcceptance, releasedVersion: p.releasedVersion, reviewRound: p.reviewRound, reviewFixes: p.reviewFixes, reviewChoice: p.reviewChoice, testRound: p.testRound };
  const now = nowIso();
  data.insert('history', { projectId, at: now, step: p.step, stage: p.stage, text, commitSha: sha, snapshot });
  data.update('projects', { id: projectId }, { updatedAt: now }); // 一覧の最終更新（FR-11。B-042）
  // FR-127 GitHub を使わないあいだにチェックしたプロジェクトは、使うに切り替えた後の最初の保存でリポジトリを作り、すべての履歴を送る
  if (p.checked && !p.repoUrl && ws.githubEnabled()) void ensureRemote(projectId);
  else ws.push(projectId);
}
const creating = new Set<number>(); // 同じプロジェクトでリポジトリを 2 つ作らない
async function ensureRemote(projectId: number): Promise<void> {
  if (creating.has(projectId)) return;
  creating.add(projectId);
  try {
    const p = data.findOne<Project>('projects', { id: projectId });
    if (!p || p.repoUrl) return;
    const repoUrl = await ws.createRemote(projectId, p.folder);
    data.update('projects', { id: projectId }, { repoUrl });
    log(`リポジトリを作り、履歴を送りました project=${projectId}`);
  } catch (e) {
    logError(`リポジトリを作れませんでした project=${projectId}`, e); // 次の保存で作り直す
  } finally {
    creating.delete(projectId);
  }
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
const lastReleased = (projectId: number): Release | undefined => data.find<Release>('releases', { projectId }, 'id DESC').find((r) => r.releasedAt);
const VERSION_RE = /^v(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/;
const versionNums = (v: string): number[] => (VERSION_RE.exec(v) ?? []).slice(1).map(Number);
// BR-16 6. で業務担当者が入れた版の番号。vX.Y.Z の形で、前にリリースした版より大きいこと（B-093）
function chosenVersion(p: Project, input: unknown): string {
  if (p.step !== 6) throw rule(MSG.E23, ['版の番号を変えられるのは 6. アプリ改善のリリースだけです']);
  const raw = String(input ?? '').trim();
  const v = raw.startsWith('v') ? raw : `v${raw}`;
  if (!VERSION_RE.test(v)) throw bad(MSG.E10, ['版の番号は vX.Y.Z の形にしてください']);
  const last = lastReleased(p.id);
  if (last && VERSION_RE.test(last.version)) {
    const [a, b] = [versionNums(v), versionNums(last.version)];
    const cmp = a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
    if (cmp <= 0) throw rule(MSG.E23, [`前の版（${last.version}）より大きい番号にしてください`]);
  }
  return v;
}
export function nextVersion(projectId: number): string {
  const last = lastReleased(projectId);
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
// BR-41 「次へ」を押せる: 指摘をすべて対処したか、一度でも修正ともう一度のレビューを終えた（指摘を残したまま進める。B-101）
function reviewDone(p: Project): boolean {
  return roundDone(p, 'review') || (p.reviewRound > 0 && p.reviewFixes > 0);
}
// もう一度のレビューの前の回の結果（直ったかどうかは、もう一度のレビューで決めた。BR-41）
function reviewPrevious(p: Project): ProjectView['reviewPrevious'] {
  if (!p.reviewRound || !p.reviewFixes) return null;
  const prev = data.find<Finding>('findings', { projectId: p.id, kind: 'review' }).filter((f) => f.round < p.reviewRound);
  const round = Math.max(0, ...prev.map((f) => f.round));
  const list = prev.filter((f) => f.round === round);
  const count = (r: (f: Finding) => boolean) => list.filter(r).length;
  const before = new Set(list.map((f) => codeKey(f.code)));
  const added = roundFindings(p, 'review').filter((f) => !before.has(codeKey(f.code))).length; // B-133 もう一度のレビューで新しく見つかった指摘
  return { round: p.reviewFixes + 1, total: list.length, fixed: count((f) => f.result === '修正済み'), left: count((f) => f.result === '修正できず'), skipped: count((f) => f.action === 'skip'), added };
}
const RESET_REVIEW = { reviewRound: 0, reviewFixes: 0, reviewChoice: null } as const;
const RESET_ACK = { reviewAck: false, testAck: false } as const; // BR-42
function currentImprovement(p: Project): Improvement | undefined {
  return data.find<Improvement>('improvements', { projectId: p.id }, 'id DESC').find((i) => i.status === 'plan' || i.status === 'built');
}
function checkErrors(p: Project): string[] {
  const e: string[] = [];
  if (!p.folder) e.push('プロジェクト名を入れてください');
  else if (!FOLDER_RE.test(p.folder) && !p.repoUrl) e.push(FOLDER_RULE); // リポジトリを作った後は名前を変えられないので、B-097 より前の形のままでよい
  if (!p.appName.trim()) e.push('アプリ名を入れてください');
  else if (APPNAME_BAD.test(p.appName)) e.push(APPNAME_RULE);
  return e;
}

// FR-113 自動モードの事前設定の誤り（B-058・B-097）
// BR-05 「生成 AI の利用」を選んでいて、作ったアプリの生成 AI の接続をまだ保存していない（B-194）
const appAiMissing = (project: Project): boolean => usesAppAi(project) && !appAiSaved(project.id);
const APP_AI_MISSING = '作ったアプリの生成 AI の接続を保存してください';
function autoErrors(p: Project): string[] {
  // B-194 次のステップへ進むときにも確かめる
  if (appAiMissing(p)) {
    return [APP_AI_MISSING];
  }
  if (!p.autoMode) return [];
  if (!p.autoInputs || !['min', 'std', 'full'].includes(p.autoInputs.density)) return ['密度を選んでください'];
  return [];
}

const lastStep1Stage = (p: Project) => (p.autoMode ? 4 : 3); // B-181 段階「汎用的な機能」を足した

// BR-05・BR-06 各ステップの終わりの条件
function canAdvance(p: Project): boolean {
  switch (p.step) {
    // BR-05 最後の段階（手動: 実行モード、自動: 事前設定）で、チェックが済んでいるとき。事前設定は advance で確かめる（FR-113。B-076・B-082）
    case 1: return p.stage === lastStep1Stage(p) && p.checked && checkErrors(p).length === 0;
    case 2: return p.stage === 3 && planningDocsMade(p); // BR-06 段階「プロトタイプ企画書の作成」で企画書を作った（B-129）
    case 3: return p.protoVersion >= 1 && p.stage === 3; // BR-06 段階「プロトタイプの動作確認」を経て「プロトタイプの修正」に進んだ（B-131）
    case 4: { const n = specStageCount(p); return n > 0 && p.stage === n - 1; } // BR-06 最後の段階（テスト項目）まで進んだ（B-184）
    default: {
      const rel = currentRelease(p);
      return p.stage === stageNo(p, 'release') && !!rel && !!rel.imageTag && rel.checked && (p.failingAcceptance === 0 || rel.acceptanceAck);
    }
  }
}

function releaseView(p: Project, r: Release): ReleaseView {
  // FR-84 前にデプロイしてリリースした版があれば、前の版のデータが残っていることも確かめる（B-039 より前の配布版は数えない）
  const deployedBefore = data.find<Release>('releases', { projectId: p.id }).some((x) => x.id < r.id && x.releasedAt && x.imageTag);
  const failing = roundFindings(p, 'test').filter((f) => f.isAcceptance && f.result === '修正できず').map((f) => ({ ...f, editable: false, categoryName: categoryOf(f), firstRound: 1 }));
  return { ...r, failingAcceptance: failing, url: r.imageTag ? urlOf(p) : null,
    checkLabel: deployedBefore ? '開いて、前の版のデータが残っていることを確かめた' : '公開した URL を開いて確かめた' };
}

// BR-34 公開する URL の名前。デプロイしたことがあればいまの名前、なければプロジェクト名から決め、形に合わないか重なれば app-{ID}（B-097）
function publicNameOf(p: Project): string {
  if (p.publicName) return p.publicName;
  const name = p.folder.toLowerCase().replace(/_/g, '-');
  const taken = data.find<Project>('projects').some((o) => o.id !== p.id && o.publicName === name);
  return PUBLIC_NAME_RE.test(name) && !/^app-\d+$/.test(name) && !taken ? name : `app-${p.id}`;
}
// FR-81 公開する URL（デプロイの前も、デプロイする名前とパスで示す）
const defaultPath = (publicName: string): string => `${BASE_PATH}/apps/${publicName}`;
const publishUrlOf = (p: Project): string => urlOf({ ...p, publicPath: p.publicPath ?? defaultPath(publicNameOf(p)) }) as string;

function improvementView(i: Improvement): ImprovementView {
  return { ...i, canChooseNext: i.checked };
}

export function projectView(user: User, p: Project): ProjectView {
  const files = data.find<ProjectFile>('project_files', { projectId: p.id }).map<ProjectFileView>((f) => ({ ...f, sheets: data.find<DataSheet>('data_sheets', { fileId: f.id }) }));
  const running = data.find<{ id: number }>('jobs', { projectId: p.id, status: 'running' })[0];
  const rel = currentRelease(p);
  const imp = currentImprovement(p);
  const { names, guides, shown } = stagesOf(p);
  return {
    ...p, ownerName: userName(p.ownerId), phase: phaseOf(p.step), stepName: STEP_NAMES[p.step - 1], stageNames: names, stageShown: shown,
    readOnly: p.ownerId !== user.id, runningJobId: running?.id ?? null, canAdvance: canAdvance(p), guide: guides[shown] ?? guides[0] ?? '',
    previewUrl: null, prototypeUrl: p.protoVersion > 0 ? `${BASE_PATH}/preview/${p.id}/prototype/` : null,
    nextVersion: nextVersion(p.id), files, historyCount: data.count('history', { projectId: p.id }), isImproving: p.step === 6,
    currentImprovement: imp ? improvementView(imp) : null, currentRelease: rel ? releaseView(p, rel) : null, publishUrl: publishUrlOf(p), refs: refsOf(p),
    reviewDone: reviewDone(p), testDone: roundDone(p, 'test'), reviewPrevious: reviewPrevious(p), stageKey: stageKeyOf(p),
    reviewLeft: roundFindings(p, 'review').filter((f) => f.result === '修正できず'), // BR-41 残したまま「次へ」を押した指摘（その回で「修正できず」になるのは、このときだけ）
    pendingCount: data.count('improvements', { projectId: p.id, status: 'pending' }), checkError: p.step === 1 ? [...checkErrors(p), ...autoErrors(p)] : [], aiReady: aiReady(),
    intro: { title: `${p.step}. ${STEP_NAMES[p.step - 1]}を始めます`, ...INTROS[p.step - 1] },
    showIntro: p.ownerId === user.id && !p.introSeen.includes(p.step), // BR-31 読むだけで開いたときは自動で出さない
    // B-194
    appAiSaved: appAiSaved(p.id),
    ...modelView(p),
  };
}
// FR-128 ヘッダの「モデル」。使う接続のモデルの一覧と、このプロジェクトでいま使うモデル（B-174）
function modelView(p: Project): { aiModel: string | null; aiModels: string[] } {
  const s = data.findOne<AiSetting>('ai_settings', { active: true });
  return s ? { aiModel: modelOf(s, p.aiModel), aiModels: modelChoices(s) } : { aiModel: null, aiModels: [] };
}
// FR-128 作った人が、そのプロジェクトで使うモデルを選ぶ。接続は切り替えず、次に始める AI の処理から使う（BR-02・BR-26。B-174）
export function setAiModel(user: User, id: number, model: unknown): ProjectView {
  const p = own(user, id);
  const s = data.findOne<AiSetting>('ai_settings', { active: true });
  if (model !== null && (typeof model !== 'string' || !s || !modelChoices(s).includes(model))) throw bad(MSG.E10, ['使う接続のモデルの一覧から選んでください']);
  // 接続のモデルを選んだときは空にし、接続のモデルが変わったらそれに付いていく
  const saved = patch(p, { aiModel: model === null || model === s?.model ? null : model });
  log(`プロジェクトで使うモデルを変えました model=${modelOf(s as AiSetting, saved.aiModel)}`);
  return projectView(user, saved);
}

export function getProjectView(user: User, id: number): ProjectView {
  return projectView(user, getProject(user, id, false));
}

// ===== プロジェクト（FR-11〜FR-13） =====
// FR-100 アーカイブしたものも含めるときは、ほかのカードと一緒に並べる（B-051）
export function listProjects(user: User, withArchived = false): ProjectCard[] {
  return data.find<Project>('projects', { ownerId: user.id }, 'updated_at DESC').filter((p) => withArchived || !p.archivedAt).map(card);
}
// 画面に出す段階の名前・ガイドと、いまの段階の番号（stageNames の中の位置）
function stagesOf(p: Project): { names: string[]; guides: string[]; shown: number } {
  if (p.step === 1) return { names: STAGES[0].slice(0, lastStep1Stage(p) + 1), guides: GUIDES[0], shown: p.stage };
  if (p.step !== 4) return { names: STAGES[p.step - 1], guides: GUIDES[p.step - 1], shown: p.stage };
  // B-183 文書ができるまでは「内容の分析」「インタビュー」。B-184 できた後は、作ったファイルごとの段階
  const names = specGroupsOf(specItems(p)).map((g) => SPEC_GROUPS[g].name);
  if (!names.length) return { names: [SPEC_ANALYZE, SPEC_ASK, ...SPEC_GROUPS.map((g) => g.name)], guides: GUIDES[3], shown: Math.min(p.stage, 1) };
  return { names: [SPEC_ANALYZE, SPEC_ASK, ...names], guides: [SPEC_ANALYZE_GUIDE, SPEC_ASK_GUIDE, ...specGuides(names)], shown: Math.min(p.stage, names.length - 1) + 2 };
}
function card(p: Project): ProjectCard {
  const phase = phaseOf(p.step);
  const st = stagesOf(p);
  const note = p.step === 3 ? `プロトタイプ 版 ${p.protoVersion}` : p.step === 6 ? `リリース済み ${p.releasedVersion ?? ''}` : p.step >= 2 ? `段階: ${st.names[Math.min(st.shown, st.names.length - 1)]}` : 'これから始めます';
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
  // B-194
  await dropAppAiSecret(id);
  data.deleteProjectRows(id);
  ws.removeDir(id);
  log(`プロジェクトを削除しました project=${id}`);
}

export function createProject(user: User): ProjectView {
  if (!aiReady()) throw conflict(MSG.E54); // BR-43 設定が済むまで作らせない（B-099）
  const id = data.tx(() => {
    const pid = data.insert('projects', { ownerId: user.id, startedAt: nowIso(), updatedAt: nowIso() });
    startTime(pid, 1);
    return pid;
  });
  ws.init(id);
  record(id, 'プロジェクトを始めました');
  return getProjectView(user, id);
}

// FR-113 実行モードと事前設定の形（B-058・B-097）。値の誤りは「次のステップへ進む →」で示す（B-076）
function autoInputOf(auto: unknown): { autoMode: boolean; autoInputs: AutoInputs | null } {
  const a = auto as { mode?: unknown; inputs?: Partial<AutoInputs> | null };
  if (typeof a !== 'object' || a === null || typeof a.mode !== 'boolean') throw bad(MSG.E10, ['auto.mode は真偽です']);
  const i = a.inputs;
  if (i === null || i === undefined) return { autoMode: a.mode, autoInputs: null };
  if (typeof i !== 'object' || typeof i.density !== 'string') throw bad(MSG.E10, ['事前設定の形が正しくありません']);
  return { autoMode: a.mode, autoInputs: { density: i.density } };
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
  // BR-05 名前を変えたらもう一度チェックする。実行モードと事前設定はチェックで確かめないので外さない（B-076）
  const renamed = f !== p.folder || a !== p.appName;
  // 自動モードをやめたら、段階「事前設定」から「実行モード」に戻す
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
      // FR-129 置き直すと分析結果は消し、補足説明は残す（B-177）
      const note = data.findOne<ProjectFile>('project_files', { projectId: id, kind, fileName: r.name })?.note ?? null;
      data.remove('project_files', { projectId: id, kind, fileName: r.name });
      const fid = data.insert('project_files', { projectId: id, kind, fileName: r.name, size: r.file.size, uploadedAt: nowIso(), analysis: null, note });
      for (const s of r.sheets) data.insert('data_sheets', { fileId: fid, sheet: s.sheet, columns: s.columns, rowCount: s.rowCount });
    }
    patch(p, { checked: false });
  });
  record(id, `${kind === 'draft' ? 'アプリ原案' : '業務データ'}を置きました（${read.map((r) => r.name).join('・')}）`);
  return getProjectView(user, id).files;
}

// FR-129 補足説明を保存する。1. にいるあいだ作った人だけ。チェック済みは外さない（もう一度チェックしなくてよい。B-177）
const NOTE_MAX = 1000;
export function setFileNote(user: User, id: number, fileId: number, note: unknown): ProjectFileView[] {
  const p = own(user, id);
  const f = data.findOne<ProjectFile>('project_files', { id: fileId, projectId: id });
  if (!f) throw notFound(MSG.E06);
  if (typeof note !== 'string') throw bad(MSG.E10, ['補足説明は文字で送ってください']);
  const text = note.trim();
  if (text.length > NOTE_MAX) throw bad(MSG.E10, [`${NOTE_MAX.toLocaleString()} 文字までにしてください`]);
  at(p, 1); // BR-01
  data.update('project_files', { id: f.id }, { note: text || null });
  return getProjectView(user, id).files;
}
// FR-130 作るアプリの汎用的な機能を保存する。チェック済みは外さない（BR-44。B-181）
export function setAppFeatures(user: User, id: number, features: unknown): ProjectView {
  const p = own(user, id);
  if (!Array.isArray(features) || features.some((f) => typeof f !== 'string' || !(f in APP_FEATURES))) throw bad(MSG.E10, ['決まった機能から選んでください']);
  at(p, 1); // BR-01
  const fs = (Object.keys(APP_FEATURES) as AppFeature[]).filter((k) => features.includes(k));
  if (!fs.includes('login') && fs.some((k) => NEED_LOGIN.includes(k))) throw rule(MSG.E10, ['二段階認証・利用者の管理・役割による権限は、ログイン画面と一緒に選んでください']); // BR-44
  patch(p, { appFeatures: fs });
  return getProjectView(user, id);
}
// FR-141 作ったアプリの生成 AI の接続。見るのは作った人と管理者（BR-02）。API キーは入力済みかどうかだけ（BR-20。B-194）
export function getAppAi(user: User, id: number): ReturnType<typeof appAiView> {
  return appAiView(getProject(user, id, false).id);
}
// 入れるのは作った人だけ。「生成 AI の利用」を選んだプロジェクトだけ。どのステップでも入れ直せる。
// 保存し直したら、動いているプレビューを止め（次に開くと新しい接続で起動する）、公開中のアプリを新しい接続で動かし直す（B-194）
export function setAppAi(user: User, id: number, input: unknown): ReturnType<typeof saveAppAiAndRestart> {
  const project = own(user, id);
  if (!usesAppAi(project)) {
    throw rule(MSG.E10, ['汎用的な機能で「生成 AI の利用」を選んでから入れてください']);
  }
  return saveAppAiAndRestart(project, input);
}
// FR-129 チェックで AI が返したファイルごとの要約を、置いたファイルに入れ直す（返さなかったファイルは空。B-177）
const ANALYSIS_MAX = 500;
function saveAnalysis(id: number, files: { name: string; summary: string }[] | undefined): void {
  data.tx(() => {
    for (const f of data.find<ProjectFile>('project_files', { projectId: id })) {
      const summary = files?.find((x) => x.name === f.fileName)?.summary ?? null;
      data.update('project_files', { id: f.id }, { analysis: summary ? summary.slice(0, ANALYSIS_MAX) : null });
    }
  });
}

// FR-24 内容をチェックする
const CHECK_LINE = 'アプリ原案・業務データの読み取りと、分からないことの洗い出し';
export function check(user: User, id: number): number {
  const p = own(user, id);
  at(p, 1, [1]); // BR-05 段階「アプリ原案・業務データ」でだけチェックする（B-072・B-076・B-082）
  // FR-24 プロジェクト名・アプリ名の誤りは、段階「プロジェクト名・アプリ名」に戻して示す（B-072）
  const errors = checkErrors(p);
  if (errors.length) { patch(p, { stage: 0 }); throw rule(MSG.E21, errors); }
  if (data.find<Project>('projects', { folder: p.folder }).some((x) => x.id !== p.id)) { patch(p, { stage: 0 }); throw rule(MSG.E22); } // BR-03
  return startJob({ projectId: id, kind: 'check', scale: scaleOf(p, 'check'), title: '内容のチェック',
    lines: aiLines(CHECK_LINE),
    run: async (progress) => {
      // B-166 AI の作業の前に、GitHub に接続でき、同じ名前のリポジトリがないことを確かめる（AI の作業をむだにしない）
      if (!p.repoUrl) await ws.preflightGithub(p.folder).catch((e: unknown) => { throw Object.assign(new Error((e as Error).message), { jobError: `${MSG.E57}（${(e as Error).message}）` }); });
      const out = await runAi(aiProject(p), { kind: 'estimate' }, progress, CHECK_LINE);
      ws.write(id, '.factory/estimate.json', JSON.stringify({ unknowns: out.unknowns }));
      saveAnalysis(id, out.files);
      // FR-127 GitHub を使わないときは、リポジトリを作らない（作業場所の git だけ。B-167）
      const repoUrl = p.repoUrl ?? (ws.githubEnabled() ? await ws.createRemote(id, p.folder) : null);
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
  const autoErr = p.step === 1 ? autoErrors(p) : []; // FR-113 事前設定は、次のステップへ進むときに確かめる（B-076）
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
      patch(p, { step: 6, stage: 0, releasedVersion: rel.version, failingAcceptance: 0, ...RESET_REVIEW, ...RESET_ACK, reviewSkipped: false, testRound: 0, previewOpened: false });
    } else {
      endTime(id);
      startTime(id, p.step + 1);
      patch(p, { step: (p.step + 1) as Step, stage: 0, previewOpened: false });
    }
  });
  record(id, text);
  return getProjectView(user, id);
}

// 段階を進める（5. の修正・レビュー・テスト・リリースへ）
// auto: 自動モードでは、プレビューを開く代わりに、ソフトウェアファウンドリが起動を確かめている（FR-64。BR-36。B-058）
export function stage(user: User, id: number, next: string, auto = false): ProjectView {
  const p = own(user, id);
  if (p.step !== 5 && p.step !== 6) throw rule(MSG.E23);
  let to: number;
  if (next === 'fix' || next === 'review') {
    // BR-09 動作確認 → 修正 → レビュー。どちらもプレビューを開いてから（B-135。6. のレビューへは nextImprovement。B-144）
    if (p.step === 6 && next === 'review') throw rule(MSG.E23, ['6. は「選んだ段階へ進む」でレビューに進みます']);
    at(p, p.step, [next === 'fix' ? checkStage(p) : fixStage(p)]);
    if (!p.previewOpened && !auto) throw rule(MSG.E23, ['プレビューを開いてから確かめてください']);
    if (p.step === 6 && !currentImprovement(p)?.checked) throw rule(MSG.E23, ['「プレビューで動きを確かめた」に ✓ を付けてから進めます']); // BR-14（B-144）
    to = next === 'fix' ? fixStage(p) : stageNo(p, 'review');
    patch(p, next === 'fix' ? { stage: to } : { stage: to, ...RESET_REVIEW, testRound: 0 });
  } else if (next === 'test') {
    if (p.stage !== stageNo(p, 'review') || !reviewDone(p)) throw rule(MSG.E23); // BR-10
    to = stageNo(p, 'test');
    // BR-41 残したまま進んだ指摘は「修正できず」にし、リリースの段階に出す
    data.tx(() => {
      for (const f of roundFindings(p, 'review').filter((x) => x.result === null)) data.update('findings', { id: f.id }, { result: '修正できず' });
      patch(p, { stage: to });
    });
  } else if (next === 'release') {
    if (p.stage !== stageNo(p, 'test') || !roundDone(p, 'test')) throw rule(MSG.E23);
    to = stageNo(p, 'release');
    patch(p, { stage: to, ...RESET_ACK }); // BR-42 リリースの段階に入るたびに外す
  } else throw bad(MSG.E10, ['next は fix・review・test・release のどれかです']);
  record(id, `段階「${STAGES[p.step - 1][to]}」に進みました`);
  return getProjectView(user, id);
}

// ===== コンソール（FR-10） =====
// B-139 行にアプリ名を付ける（タブの名前。画面で ID を名前に置き換えない）。B-140 同じアプリ名を見分けるプロジェクト名も付ける
export function consoleOf(after: number): ConsoleLine[] {
  const names = new Map<number, { appName: string; folder: string | null }>();
  return consoleAfter(after).map((l) => {
    if (!l.projectId) return { ...l, appName: null, folder: null };
    if (!names.has(l.projectId)) {
      const p = data.findOne<Project>('projects', { id: l.projectId });
      names.set(l.projectId, { appName: p?.appName || `プロジェクト ${l.projectId}`, folder: p?.folder || null });
    }
    return { ...l, ...names.get(l.projectId)! };
  });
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

// ===== プロジェクトのリポジトリのファイル（FR-124。B-130）。作った人と管理者だけ（BR-02） =====
export function repoFileList(user: User, id: number): RepoFile[] {
  getProject(user, id, false);
  return ws.repoFiles(id);
}
export function repoFileContent(user: User, id: number, rel: unknown): { name: string; body: Buffer } {
  getProject(user, id, false);
  // 一覧にあるパスだけを受け付ける（作業場所の外やコミットしていないファイルは読ませない）
  if (typeof rel !== 'string' || !ws.repoFiles(id).some((f) => f.path === rel)) throw notFound(MSG.E06);
  return { name: rel.split('/').pop() as string, body: ws.repoFile(id, rel) };
}
export function repoArchive(user: User, id: number): { name: string; body: Buffer } {
  const p = getProject(user, id, false);
  return { name: `${p.folder || `project-${p.id}`}.zip`, body: ws.repoArchive(id) };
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
    const { testsChanged: _old, testsCreated: _made, ...snapshot } = h.snapshot as Partial<Project> & { testsChanged?: boolean; testsCreated?: boolean }; // B-102・B-121 より前の履歴の列は読まない
    patch(p, { ...snapshot, ...autoStop, ...RESET_ACK }); // BR-42 確かめた ✓ は戻した後にもう一度付ける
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
  return startJob({ projectId: id, kind: 'questions', scale: scaleOf(p, 'questions'), title: '質問の作成',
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

// FR-139 質問の趣旨に沿って、同じ数の質問に作り直す。答え始める前だけ（BR-47。B-004）
const REFINE_MAX = 1000;
function refineText(text: unknown): string {
  const t = typeof text === 'string' ? text.trim() : '';
  if (!t) throw bad(MSG.E10, ['質問の趣旨を入れてください']);
  if (t.length > REFINE_MAX) throw bad(MSG.E10, ['1,000 文字までにしてください']);
  return t;
}
function refineJob(p: Project, scene: 'interview' | 'specs', direction: string): number {
  const current = data.find<Question>('questions', { projectId: p.id, scene }, 'no');
  const count = current.length;
  const kind = scene === 'interview' ? 'questions' : 'specsQuestions';
  const line = '質問の趣旨に沿った質問の作り直し';
  return startJob({ projectId: p.id, kind, scale: scaleOf(p, kind), title: '質問の更新', lines: aiLines(line),
    run: async (progress) => {
      const out = await runAi(aiProject(p), { kind, count, direction, current: current.map((q) => ({ category: q.category, text: q.text })) }, progress, line);
      const qs = (out.questions ?? []).slice(0, count);
      if (qs.length < count) throw new Error(`AI の結果の質問が ${count} 問に足りませんでした（${qs.length} 問）`); // BR-47 同じ数にする
      data.tx(() => {
        data.remove('questions', { projectId: p.id, scene });
        qs.forEach((q, i) => data.insert('questions', { projectId: p.id, scene, no: i + 1, category: q.category, text: q.text, options: q.options }));
      });
      record(p.id, `質問の趣旨に沿って質問を更新しました（${direction}）`);
      return {};
    } });
}
export function refineQuestions(user: User, id: number, text: unknown): number {
  const p = own(user, id);
  at(p, 2, [1]); // BR-47 段階「質問を確かめて更新する」だけ
  return refineJob(p, 'interview', refineText(text));
}
export function refineSpecsQuestions(user: User, id: number, text: unknown): number {
  const p = own(user, id);
  at(p, 4, [0]); // BR-47 段階「要件・設計に関するインタビュー内容の分析」で、質問を作った後だけ
  if (specsMade(id) || !data.count('questions', { projectId: id, scene: 'specs' })) throw rule(MSG.E23, ['「インタビュー内容の分析」を済ませてください']);
  return refineJob(p, 'specs', refineText(text));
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
  if (scene === 'specs' && !SPEC_PHASES.includes(input.phase as SpecPhase)) throw bad(MSG.E10, ['実施するフェーズ（1→10・10→100）を選んでください']); // BR-28（B-183）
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
  // BR-28 4. は、実施するフェーズを質問ごとに 1 つ選ぶ（B-183）
  const phase = scene === 'specs' ? input.phase : undefined;
  data.update('questions', { id: q.id }, { answer: a, answeredAt: nowIso(), ...(phase ? { phase } : {}) });
  return data.find<Question>('questions', { projectId: p.id, scene }, 'no');
}

export function answer(user: User, id: number, questionId: number, ans: Partial<AnswerInput>): InterviewView {
  const p = own(user, id);
  at(p, 2, [2]);
  saveAnswer(p, 'interview', questionId, ans);
  return interviewOf(id, 'interview', p.density);
}

// B-129 企画書を作ったことは作業場所に置く（履歴から戻すと、作業場所と一緒に戻る）
const PLANNING_MARK = '.factory/planning-docs.json';
export const planningDocsMade = (p: Project): boolean => ws.exists(p.id, PLANNING_MARK);

// FR-35 すべての質問に答えたら、段階「プロトタイプ企画書の作成」へ（B-129）
export function finishInterview(user: User, id: number): ProjectView {
  const p = own(user, id);
  at(p, 2, [2]);
  const qs = data.find<Question>('questions', { projectId: id, scene: 'interview' });
  if (!qs.length || qs.some((q) => q.answer === null)) throw rule(MSG.E23, ['すべての質問に答えてください']);
  patch(p, { stage: 3 });
  return getProjectView(user, id);
}

// FR-35 段階「プロトタイプ企画書の作成」で、企画書の初期版とインタビュー記録を作る（B-129）
export function makePlanningDocs(user: User, id: number): number {
  const p = own(user, id);
  at(p, 2, [3]);
  if (planningDocsMade(p)) throw rule(MSG.E23, ['企画書はもう作りました']);
  const qs = data.find<Question>('questions', { projectId: id, scene: 'interview' }, 'no');
  return startJob({ projectId: id, kind: 'planningDocs', scale: scaleOf(p, 'planningDocs'), title: 'プロトタイプ企画書の作成',
    lines: [counted('インタビューの答えの読み取り'), ...planningFiles(p)],
    run: async (progress) => {
      const files = [`docs/プロトタイプ_企画書（${p.appName}）.md`, 'docs/プロトタイプ_インタビュー記録.md'];
      const before = snapshot(id, files);
      await runAi(aiProject(p), { kind: 'planningDocs', answers: qs.map((q) => ({ q: q.text, a: q.answer ?? '' })) }, progress, 'インタビューの答えの読み取り');
      mustHaveWritten(id, files, before); // B-169
      ws.write(id, PLANNING_MARK, JSON.stringify({ at: nowIso() }));
      record(id, `企画インタビューに答えました（${qs.length} 問）。企画書の初期版とインタビュー記録を作りました`);
      return {};
    } });
}

// ===== 3. プロトタイピング（FR-41〜FR-47） =====
const PROTO_FILE = 'docs/プロトタイプ_画面イメージ/index.html';
// B-169 AI が作るはずのファイルを作らずに（直すときは変えずに）終わったら、処理を失敗にする（書けないまま成功で終わっていたため。B-168）
const snapshot = (id: number, files: string[]) => files.map((f) => (ws.exists(id, f) ? ws.read(id, f) : null));
function mustHaveWritten(id: number, files: string[], before: (string | null)[]): void {
  const missing = files.filter((f, i) => !ws.exists(id, f) || ws.read(id, f) === before[i]);
  if (missing.length) throw new Error(`AI が ${missing.join('・')} を作りませんでした`);
}
// B-053 企画書とインタビュー記録のファイルの行（プロトタイプ企画書の作成・プロトタイプの作成で AI が書く）
function planningFiles(p: Project): JobLine[] {
  return [fileLine(`docs/プロトタイプ_企画書（${p.appName}）.md`, '企画書'), fileLine('docs/プロトタイプ_インタビュー記録.md', 'インタビュー記録')];
}
function protoJob(p: Project, ds: DesignSystem, text: string, fix?: string): number {
  const version = p.protoVersion + 1;
  const read = p.protoVersion ? '直したいことの読み取り' : '企画書とデザインシステムの読み取り';
  return startJob({ projectId: p.id, kind: 'prototype', scale: scaleOf(p, 'prototype'), title: p.protoVersion ? 'プロトタイプの修正' : 'プロトタイプの作成',
    lines: [counted(read), fileLine('docs/プロトタイプ_画面イメージ/index.html', '画面イメージ'), ...planningFiles(p)],
    run: async (progress) => {
      const before = snapshot(p.id, [PROTO_FILE]);
      await runAi(aiProject(p), { kind: 'prototype', designSystem: ds, version, fix }, progress, read);
      mustHaveWritten(p.id, [PROTO_FILE], before); // B-169
      patch(p, { protoVersion: version, designSystem: ds, previewOpened: false }); // FR-47 新しい版は、まだ開いていない。段階は変えない（B-131）
      record(p.id, `プロトタイプの版 ${version}（${text}）`);
      return {};
    } });
}
function checkDs(ds: string): DesignSystem {
  if (!(ds in DS_NAME)) throw bad(MSG.E10, ['デザインシステムを選んでください']);
  return ds as DesignSystem;
}
// FR-41 段階「デザインシステムの選択」で選んだものを保存して、段階「プロトタイプの作成」へ。null なら、作る前だけ戻る（B-131）
export function chooseDesignSystem(user: User, id: number, ds: string | null): ProjectView {
  const p = own(user, id);
  if (ds === null) {
    at(p, 3, [1]);
    if (p.protoVersion > 0) throw rule(MSG.E23, ['プロトタイプを作った後は、「プロトタイプの修正」で選び直してください']);
    patch(p, { stage: 0 });
  } else {
    at(p, 3, [0]);
    patch(p, { designSystem: checkDs(ds), stage: 1 });
  }
  return getProjectView(user, id);
}
// FR-42 段階「プロトタイプの作成」で、保存したデザインシステムで作る（B-131）
export function createPrototype(user: User, id: number): number {
  const p = own(user, id);
  at(p, 3, [1]);
  if (p.protoVersion > 0) throw rule(MSG.E23, ['プロトタイプはもう作りました']);
  if (!p.designSystem) throw rule(MSG.E23, ['デザインシステムを選んでください']); // BR-29 決まった値で補わない
  return protoJob(p, p.designSystem, DS_NAME[p.designSystem]);
}
// FR-42 プロトタイプを作った後に、次の段階（「プロトタイプの動作確認」→「プロトタイプの修正」）へ（B-131）
export function toPrototypeFix(user: User, id: number): ProjectView {
  const p = own(user, id);
  at(p, 3, [1, 2]);
  if (p.protoVersion === 0) throw rule(MSG.E23, ['プロトタイプを作ってから進んでください']);
  patch(p, { stage: p.stage + 1 });
  return getProjectView(user, id);
}
// FR-44 3. の段階「プロトタイプの修正」と、6. の段階「プロトタイプで確認」（FR-131。B-182）で、直したいことのとおりに直す（B-180 で画面構成の型を選ぶのはやめた）
export function fixPrototype(user: User, id: number, text: string): number {
  const p = own(user, id);
  if (p.step === 6) at(p, 6, [1]); else at(p, 3, [3]);
  const t = (text ?? '').trim();
  if (!t) throw bad(MSG.E10, ['直したいことを入れてください']);
  if (t.length > 4000) throw bad(MSG.E10, ['4,000 文字までにしてください']);
  if (!p.designSystem) throw rule(MSG.E23, ['デザインシステムを選んで、プロトタイプを作ってから直してください']); // BR-29 決まった値で補わない
  return protoJob(p, p.designSystem, t, t);
}
// FR-47 3. で、いまの版のプロトタイプを開いたことを記録する。確かめただけなので、最終更新は変えない（B-042）
// BR-31 説明を見せたことは、履歴に残さず、最終更新も変えない（一覧の並びを変えないため）
export function markIntro(user: User, id: number): ProjectView {
  const p = own(user, id);
  if (!p.introSeen.includes(p.step)) data.update('projects', { id }, { introSeen: [...p.introSeen, p.step] });
  return getProjectView(user, id);
}

// FR-43 プロトタイプを開けるか。開けなければ理由を返し、コンソールにエラーを残す（待たない。B-169）
export function checkPrototype(user: User, id: number): { ok: boolean; reason?: string } {
  const p = getProject(user, id, false);
  const reason = !p.protoVersion ? 'まだプロトタイプを作っていません'
    : !ws.exists(id, PROTO_FILE) ? `プロトタイプの画面のファイル（${PROTO_FILE}）がありません。「プロトタイプの修正」で作り直すか、履歴から戻してください` : '';
  if (!reason) return { ok: true };
  log(`プロトタイプを開けません project=${id} 理由=${reason}`, 'error');
  return { ok: false, reason };
}
export function openPrototype(user: User, id: number): ProjectView {
  const p = own(user, id);
  if (p.step === 6) { at(p, 6, [1]); return getProjectView(user, id); } // FR-131 6. では開いたことを記録しない（previewOpened はアプリのプレビューのため。B-182）
  at(p, 3);
  if (!p.protoVersion) throw rule(MSG.E23);
  data.update('projects', { id }, { previewOpened: true });
  return projectView(user, data.findOne<Project>('projects', { id }) as Project);
}

export function changeDesignSystem(user: User, id: number, ds: string): number {
  const p = own(user, id);
  at(p, 3, [3]); // 画面のボタンは 10→100 の「その他の修正」に置く（B-134）
  if (p.protoVersion === 0) throw rule(MSG.E23);
  const d = checkDs(ds);
  return protoJob(p, d, `デザインシステムを ${DS_NAME[d]} に変えました`, `デザインシステムを ${DS_NAME[d]} に変える（直した内容は残す）`);
}

// ===== 4. 要件定義・設計と、5. の実装計画（FR-51〜FR-54・FR-61・FR-62） =====
function writeItems(p: Project, kind: ReviewKind, items: ReviewItemDraft[]): void {
  data.remove('review_items', { projectId: p.id, kind });
  items.forEach((it, idx) => data.insert('review_items', { projectId: p.id, kind, idx, title: it.title, path: `${it.path}#${it.heading}` }));
}
const SPEC_PHASES: SpecPhase[] = ['1→10', '10→100'];
// B-184 4. のタブ。ファイルの ## と ### の見出しごとに 1 つ（見出しの下に本文がないものは出さない）。名前は番号と # と最後の（…）を除いたもの
function headingTabs(projectId: number, file: string): ReviewItemDraft[] {
  if (!ws.exists(projectId, file)) return [];
  const lines = ws.read(projectId, file).split('\n');
  const heads: number[] = [];
  let code = false;
  lines.forEach((l, i) => { if (/^```/.test(l)) code = !code; else if (!code && /^#{2,3} \S/.test(l)) heads.push(i); });
  return heads.flatMap((h, k) => {
    const body = lines.slice(h + 1, heads[k + 1] ?? lines.length).join('\n').trim();
    const heading = lines[h].trimEnd();
    const title = heading.replace(/^#+\s*/, '').replace(/^[0-9.]+\s*/, '').replace(/（[^）]*）$/, '').trim();
    return body && title ? [{ title, path: file, heading }] : [];
  });
}
// 要件定義書・設計書を作った後に、タブを作り直す。作っていないファイル（見出しがない）があれば、その名前を返す（B-169・B-184）
function writeSpecTabs(p: Project): string[] {
  const groups = SPEC_GROUPS.map((g) => (g.file === 'docs/implementation.md'
    ? (ws.exists(p.id, g.file) && ws.read(p.id, g.file).split('\n').some((l) => l.trimEnd() === SMOKE_HEADING) ? [{ title: 'スモークテスト', path: g.file, heading: SMOKE_HEADING }] : [])
    : headingTabs(p.id, g.file)));
  const old = data.find<ReviewItem>('review_items', { projectId: p.id, kind: 'specs' });
  old.forEach((it) => data.remove('proposals', { reviewItemId: it.id }));
  writeItems(p, 'specs', groups.flat());
  return SPEC_GROUPS.filter((_, i) => !groups[i].length).map((g) => g.file);
}
const specGroupOf = (it: ReviewItem) => SPEC_GROUPS.findIndex((g) => g.file === splitPath(it.path)[0]);
// 作った内容のある段階（SPEC_GROUPS の番号）。この並びの位置が 4. の保存する段階の番号
const specGroupsOf = (items: ReviewItem[]) => SPEC_GROUPS.map((_, i) => i).filter((i) => items.some((it) => specGroupOf(it) === i));
// B-184 より前に作った内容（業務ルール・機能要件などの 4 つか 5 つ）は、4. にいるあいだに、ファイルの見出しから作り直し、1 つ目の段階に戻す。
// 作り直した行には、決まった名前でない見出しのタブとスモークテストがあるので、もう一度は作り直さない。見出しから 1 つもタブを作れなければ、前の行のままにする
const OLD_SPEC_TITLES = ['業務ルール', '機能要件', '受け入れ条件', 'テスト項目', '未決事項・【推測】'];
function specItems(p: Project): ReviewItem[] {
  const items = data.find<ReviewItem>('review_items', { projectId: p.id, kind: 'specs' }, 'idx');
  if (!items.length || p.step !== 4 || !items.every((it) => OLD_SPEC_TITLES.includes(it.title)) || !headingTabs(p.id, SPEC_GROUPS[0].file).length) return items;
  data.tx(() => { writeSpecTabs(p); patch(p, { stage: 0 }); });
  log(`4. の内容を見出しのタブに作り直しました project=${p.id}（B-184）`);
  return data.find<ReviewItem>('review_items', { projectId: p.id, kind: 'specs' }, 'idx');
}
const specStageCount = (p: Project) => specGroupsOf(specItems(p)).length;
export function specStages(user: User, id: number): number { return specStageCount(own(user, id)); }
// サンプルデータ（seed.ts）で、作った要件定義書・設計書からタブを作る。段階の数を返す
export function rebuildSpecTabs(id: number): number {
  const p = data.findOne<Project>('projects', { id }) as Project;
  writeSpecTabs(p);
  return specGroupsOf(data.find<ReviewItem>('review_items', { projectId: id, kind: 'specs' })).length;
}
// B-053 要件定義書・設計書の作成で、AI が書くファイルごとの行
const SPECS_READ = '企画書・プロトタイプ・業務データ・インタビュー記録の読み取り';
const SPECS_FILES: [string, string][] = [
  ['CLAUDE.md', 'AI への指示'], ['docs/PRD.md', '要件定義書'], ['docs/design-features.md', '画面と機能の設計'], ['docs/design-architecture.md', 'アーキテクチャ設計'],
  ['docs/design-data-model.md', 'データモデル設計'], ['docs/implementation.md', '技術スタックと実装方針'], ['docs/coding-conventions.md', 'コーディング規約'],
  ['docs/security.md', 'セキュリティ設計'], ['docs/backlog.md', 'バックログ'],
];
const specsLines = () => [counted(SPECS_READ), ...SPECS_FILES.map(([f, l]) => fileLine(f, l))];
// FR-51 AI が要件定義書・設計書を作り、ソフトウェアファウンドリがファイルの見出しからタブを作る（B-184）
async function makeSpecs(p: Project, progress: Progress, answers: { q: string; a: string; phase: SpecPhase }[]): Promise<void> {
  if (answers.length) ws.write(p.id, 'docs/質疑の記録.md', `# 質疑の記録\n\n| 質問 | 答え | 実施するフェーズ |\n|---|---|---|\n${answers.map((a) => `| ${a.q} | ${a.a} | ${a.phase} |`).join('\n')}\n`); // B-183
  await runAi(aiProject(p), { kind: 'specs', answers }, progress, SPECS_READ);
  data.tx(() => {
    const missing = writeSpecTabs(p);
    if (missing.length) throw new Error(`AI が ${missing.join('・')} を作りませんでした`); // B-169
    patch(p, { stage: 0 }); // 1 つ目の段階「要件定義書」
  });
  record(p.id, '要件定義書・設計書を作りました');
}
const specAnswers = (id: number) => data.find<Question>('questions', { projectId: id, scene: 'specs' }, 'no').map((q) => ({ q: q.text, a: q.answer ?? '', phase: q.phase ?? '1→10' }));
function specsDocsJob(p: Project): number {
  return startJob({ projectId: p.id, kind: 'specs', scale: scaleOf(p, 'specs'), title: '要件定義書・設計書の作成',
    lines: specsLines(),
    run: async (progress) => { await makeSpecs(p, progress, specAnswers(p.id)); return {}; } });
}
const specsMade = (id: number) => data.count('review_items', { projectId: id, kind: 'specs' }) > 0;
// FR-51 段階「要件・設計に関するインタビュー内容の分析」で、AI が足りない業務の判断を洗い出す。聞くことがなければ、続けて文書を作る（B-183）
// すべてに答えた後に文書の作成が失敗したときは、ここから作り直す
export function generateSpecs(user: User, id: number): number {
  const p = own(user, id);
  at(p, 4);
  if (specsMade(id)) throw rule(MSG.E23, ['要件定義書・設計書はもうできています']);
  const qs = data.find<Question>('questions', { projectId: id, scene: 'specs' });
  if (qs.length && qs.every((q) => q.answer !== null)) return specsDocsJob(p);
  if (qs.length) throw rule(MSG.E23, ['インタビュー内容はもう分析しました。「インタビューを始める」で答えてください']);
  return startJob({ projectId: id, kind: 'specsQuestions', scale: scaleOf(p, 'specsQuestions'), title: 'インタビュー内容の分析', // 押したボタン「インタビュー内容の分析」に合わせる。質問がなければ続けて作る
    lines: aiLines('要件定義書・設計書に足りない業務の判断の洗い出し'),
    run: async (progress) => {
      const out = await runAi(aiProject(p), { kind: 'specsQuestions' }, progress, '要件定義書・設計書に足りない業務の判断の洗い出し');
      const qs = (out.questions ?? []).slice(0, MAX_SPEC_QUESTIONS); // 10 問まで
      if (!qs.length) {
        await progress.add(specsLines());
        await makeSpecs(p, progress, []);
        return {};
      }
      data.tx(() => qs.forEach((q, i) => data.insert('questions', { projectId: id, scene: 'specs', no: i + 1, category: q.category, text: q.text, options: q.options })));
      return {};
    } });
}
// FR-51「インタビューを始める」で段階「要件・設計に関するインタビュー」へ（B-183）
export function startSpecsInterview(user: User, id: number): ProjectView {
  const p = own(user, id);
  at(p, 4, [0]);
  if (specsMade(id) || !data.count('questions', { projectId: id, scene: 'specs' })) throw rule(MSG.E23, ['「インタビュー内容の分析」を済ませてください']);
  patch(p, { stage: 1 });
  return getProjectView(user, id);
}
export function answerSpecs(user: User, id: number, questionId: number, ans: Partial<AnswerInput>): number | InterviewView {
  const p = own(user, id);
  at(p, 4, [1]);
  if (specsMade(id)) throw rule(MSG.E23);
  const qs = saveAnswer(p, 'specs', questionId, ans);
  if (qs.some((q) => q.answer === null)) return interviewOf(id, 'specs', null);
  return specsDocsJob(p);
}

// path は「ファイル#見出し」。見出しは ## で始まるので、最初の # で分ける
function splitPath(path: string): [string, string] {
  const i = path.indexOf('#');
  return [path.slice(0, i), path.slice(i + 1)];
}
// B-184 4. のタブは、見出しから次の ## か ### の見出しの前までを全文にする（節が重ならないように）
function itemFull(projectId: number, item: ReviewItem): string {
  const [file, heading] = splitPath(item.path);
  return ws.readSection(projectId, file, heading, item.kind === 'specs');
}
function itemOf(p: Project, kind: ReviewKind, idx: number): ReviewItem {
  const it = data.findOne<ReviewItem>('review_items', { projectId: p.id, kind, idx });
  if (!it) throw notFound(MSG.E06);
  return it;
}
function atReview(p: Project, kind: ReviewKind): void {
  if (kind === 'specs') at(p, 4); else at(p, 5, [0]);
}
// B-184 4. の行は、段階（ファイル）の番号 group を付ける。開いた 4. のプロジェクトの古い 5 つの内容は、ここで作り直す
export function reviewItems(user: User, id: number, kind: ReviewKind): ReviewItemView[] {
  const p = getProject(user, id, false);
  if (kind !== 'specs') return data.find<ReviewItem>('review_items', { projectId: id, kind }, 'idx').map((it) => ({ ...it, full: itemFull(id, it), group: 0 }));
  const items = specItems(p);
  const groups = specGroupsOf(items);
  return items.map((it) => ({ ...it, full: itemFull(id, it), group: groups.indexOf(specGroupOf(it)) }));
}
export function saveFull(user: User, id: number, kind: ReviewKind, idx: number, full: string): ReviewItemView {
  const p = own(user, id);
  atReview(p, kind);
  const it = itemOf(p, kind, idx);
  if (!(full ?? '').trim()) throw bad(MSG.E10, ['全文を空にはできません']);
  const [file, heading] = splitPath(it.path);
  ws.writeSection(id, file, heading, full, kind === 'specs');
  record(id, `${it.title}を直しました（直接編集）`); // BR-07
  return reviewItems(user, id, kind)[idx];
}
// BR-05 1. の「前へ」「次へ」で、いまの段階を記録する（B-072）
const FEATURES_STAGE = 2;
export function setStep1Position(user: User, id: number, index: unknown): ProjectView {
  const p = own(user, id);
  at(p, 1);
  const last = lastStep1Stage(p);
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index > last) throw bad(MSG.E10, [`index は 0〜${last} の整数です`]);
  // BR-05 段階「アプリ原案・業務データ」から先はチェックが済んでから。戻るのはいつでもできる（B-076・B-082）
  if (index > p.stage && index >= 2 && !p.checked) throw rule(MSG.E52, ['「内容をチェックする ✓」を済ませてください']);
  // B-194 「生成 AI の利用」を選んでいれば、段階「汎用的な機能」から先は接続を保存してから
  if (index > p.stage && index > FEATURES_STAGE && appAiMissing(p)) {
    throw rule(MSG.E52, [APP_AI_MISSING]);
  }
  patch(p, { stage: index });
  return getProjectView(user, id);
}
// 4. の「前へ」「次へ」で、いま開いている段階（要件定義書・データモデル設計書・テスト項目）を記録する（BR-06。B-054・B-184）
export function setSpecsPosition(user: User, id: number, index: unknown): ProjectView {
  const p = own(user, id);
  at(p, 4);
  const n = specStageCount(p);
  if (!n) throw rule(MSG.E23, ['要件定義書・設計書を作ってから確かめてください']);
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= n) throw bad(MSG.E10, [`index は 0〜${n - 1} の整数です`]);
  patch(p, { stage: index });
  return getProjectView(user, id);
}
export function propose(user: User, id: number, idx: number, ask: string): number {
  const p = own(user, id);
  at(p, 4);
  const it = itemOf(p, 'specs', idx);
  const a = (ask ?? '').trim();
  if (!a) throw bad(MSG.E10, ['業務に合わないところを入れてください']);
  return startJob({ projectId: id, kind: 'proposal', scale: scaleOf(p, 'proposal'), title: '修正内容の提案',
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
  ws.writeSection(id, file, heading, ws.read(id, `.factory/proposals/${proposalId}.md`), true);
  data.update('proposals', { id: proposalId }, { status: 'applied' });
  record(id, `${it.title}を直しました（生成AIで編集: ${pr.ask}）`);
  return reviewItems(user, id, 'specs')[idx];
}
export function makePlan(user: User, id: number): number {
  const p = own(user, id);
  at(p, 5, [0]);
  if (data.count('review_items', { projectId: id, kind: 'plan' })) throw rule(MSG.E23, ['実装計画はもうできています']);
  return startJob({ projectId: id, kind: 'plan', scale: scaleOf(p, 'plan'), title: '実装計画の作成',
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
  return startJob({ projectId: id, kind: 'planFix', scale: scaleOf(p, 'planFix'), title: '実装計画の修正',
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
const buildLines = (aiLine: string) => [...writeLines(aiLine), counted(STARTING)]; // B-115 資料とコードの読み取り → コードの作成
async function buildApp(p: Project, note: string, progress: Progress, aiLine: string): Promise<boolean> {
  await runAi(aiProject(p), { kind: 'build', note }, progress, aiLine);
  await ensureCaseList(p, progress);
  for (let i = 0; ; i++) {
    await progress.enter(i === 0 ? STARTING : `プレビューの再起動（${i} 回目）`, true);
    const err = await restartPreview(p);
    if (err === null) return true;
    if (i === APP_FIX_TRIES) return false;
    log(`プレビューが起動しないので、AI に直させます project=${p.id} ${i + 1} 回目`, 'ai');
    await runAi(aiProject(p), { kind: 'build', note: `プレビューが起動しませんでした（app/ で npm ci && npm start）。次のコンテナのログを読んで、起動するように直す。\n${err}` }, progress, `プレビューの修正（${i + 1} 回目）`);
  }
}

// FR-74 テストケースの一覧が読めなければ、AI に 1 回直させ、それでも読めなければ処理を失敗にする（BR-29。B-121）
const CASE_FIX = 'テストケースの一覧の修正';
async function ensureCaseList(p: Project, progress: Progress): Promise<void> {
  try {
    readTestCases(p.id, true);
  } catch (e) {
    log(`テストケースの一覧が読めないので、AI に直させます project=${p.id}`, 'ai');
    await runAi(aiProject(p), { kind: 'build', note: `${(e as Error).message}。アプリは変えずに、テストケースの一覧を決まりのとおりに書く（テストのコードと 1 対 1 にする）` }, progress, CASE_FIX);
    readTestCases(p.id, true);
  }
}

// FR-62 この実装計画で作る: 承認して段階「アプリ作成」へ。作るのはその段階の「アプリの作成」（B-135）
export function approvePlan(user: User, id: number): ProjectView {
  const p = own(user, id);
  at(p, 5, [0]);
  if (data.count('review_items', { projectId: id, kind: 'plan' }) !== 3) throw rule(MSG.E23, ['実装計画ができていません']); // BR-08
  patch(p, { stage: 1 });
  record(id, '実装計画を承認しました');
  return getProjectView(user, id);
}
export function build(user: User, id: number): number {
  const p = own(user, id);
  at(p, 5, [1]);
  return startJob({ projectId: id, kind: 'build', scale: scaleOf(p, 'build'), title: 'アプリの作成',
    lines: buildLines('アプリのコードの作成'),
    run: async (progress) => {
      const started = await buildApp(p, '初版', progress, 'アプリのコードの作成'); // 失敗したら段階「アプリ作成」のまま、もう一度押せる（B-135）
      patch(p, { stage: 2, previewOpened: false });
      record(id, '初版を作りました');
      return started ? {} : { error: MSG.E45 };
    } });
}

export async function openPreview(user: User, id: number): Promise<{ url: string }> {
  const p = own(user, id);
  if (p.step === 5 || p.step === 6) at(p, p.step, [checkStage(p), fixStage(p)]); // 段階「動作確認」「修正」（B-135・B-144・B-182）
  else throw rule(MSG.E23);
  const url = await startPreview(p); // B-026 コンテナで起動し、開く URL（B-056）
  patch(data.findOne<Project>('projects', { id }) as Project, { previewOpened: true });
  return { url };
}

export function fixPreview(user: User, id: number, text: string): number {
  const p = own(user, id);
  if (p.step !== 5 && p.step !== 6) throw rule(MSG.E23);
  at(p, p.step, [fixStage(p)]); // 段階「修正」（B-135・B-144・B-182）
  const t = (text ?? '').trim();
  if (!t) throw bad(MSG.E10, ['直したいことを入れてください']);
  return startJob({ projectId: id, kind: 'previewFix', scale: scaleOf(p, 'previewFix'), title: 'アプリの修正', lines: buildLines('アプリを直すコードの修正'),
    run: async (progress) => {
      const started = await buildApp(p, `直したこと: ${t}`, progress, 'アプリを直すコードの修正');
      patch(p, { previewOpened: false }); // BR-09 直した後は、もう一度開くまで押せない
      // BR-14 6. は ✓ と選んだ段階も外す（B-144）
      const imp = p.step === 6 ? currentImprovement(p) : undefined;
      if (imp) data.update('improvements', { id: imp.id }, { checked: false, next: null });
      record(id, `プレビューを直しました（${t}）`);
      return started ? {} : { error: MSG.E45 };
    } });
}

// ===== レビューとテスト（FR-71〜FR-76） =====
export function findingsOf(user: User, id: number): FindingView[] {
  const p = getProject(user, id, false);
  const view = (f: Finding, firstRound: number): FindingView => ({ ...f, editable: f.result === null && !f.isAcceptance, categoryName: categoryOf(f), firstRound });
  return [...reviewTable(p).map((x) => view(x.f, x.firstRound)), ...roundFindings(p, 'test').map((f) => view(f, 1))];
}
// BR-41 いまのレビュー（「レビューを始める」から後）の指摘を、番号ごとにいちばん新しい回の 1 行にする。並びは見つけた回の順（B-133）
function reviewTable(p: Project): { f: Finding; firstRound: number }[] {
  if (!p.reviewRound) return [];
  const from = p.reviewRound - p.reviewFixes;
  const all = data.find<Finding>('findings', { projectId: p.id, kind: 'review' }, 'round, id').filter((f) => f.round >= from && f.round <= p.reviewRound);
  const rows = new Map<string, { f: Finding; firstRound: number }>();
  for (const f of all) {
    const k = codeKey(f.code);
    const had = rows.get(k);
    rows.set(k, { f, firstRound: had?.firstRound ?? f.round - from + 1 });
  }
  return [...rows.values()];
}
// B-030 レビューの指摘の分類の名前（番号の頭が SR ならセキュリティレビュー、それ以外はコードレビュー）
function categoryOf(f: Finding): string | null {
  if (f.kind !== 'review') return null;
  return f.code.startsWith('SR') ? 'セキュリティレビュー' : 'コードレビュー';
}
function atStage(p: Project, key: StageKey): void {
  if ((p.step !== 5 && p.step !== 6) || p.stage !== stageNo(p, key)) throw rule(MSG.E23);
}
const REVIEW_TARGETS: ReviewTarget[] = ['code', 'security'];
const REVIEW_RANGES: ReviewRange[] = ['release', 'improvement', 'all'];
// BR-12 6. は対象を 1 つ以上選び、差分の範囲を選ぶ。5. はいつもすべての対象で、選ばせない（BR-10。B-092）
function reviewChoice(p: Project, input: ReviewInput): { kinds: ReviewTarget[]; range: ReviewRange } | null {
  if (p.step === 5) {
    if (input.kinds !== undefined || input.range !== undefined) throw rule(MSG.E23, ['5. のレビューは、いつもすべての対象をレビューします']);
    return { kinds: [...REVIEW_TARGETS], range: 'all' }; // B-124 6. と同じコマンドを、すべてのコードに流す（まだリリースした版がない）
  }
  // 送らなければ、画面のはじめと同じ（両方・前にリリースした版から）
  const kinds = input.kinds === undefined ? REVIEW_TARGETS : Array.isArray(input.kinds) ? REVIEW_TARGETS.filter((k) => (input.kinds as unknown[]).includes(k)) : [];
  if (!kinds.length) throw rule(MSG.E23, ['レビューの対象を 1 つ以上選んでください']);
  if (Array.isArray(input.kinds) && input.kinds.length !== kinds.length) throw bad(MSG.E10, ['レビューの対象は code・security です']);
  const range = input.range ?? 'release';
  if (!REVIEW_RANGES.includes(range)) throw bad(MSG.E10, ['差分の範囲は release・improvement・all です']);
  return { kinds, range };
}
// FR-101 処理の規模（docs/design-features.md の処理中のモーダル「% の出し方」。B-116）
const charsOf = (id: number, rel: string) => (ws.exists(id, rel) ? ws.read(id, rel).length : 0);
function scaleOf(p: Project, kind: string): number {
  const planning = charsOf(p.id, `docs/プロトタイプ_企画書（${p.appName}）.md`);
  switch (kind) {
    case 'check': case 'questions': case 'planningDocs': return data.find<ProjectFile>('project_files', { projectId: p.id }).reduce((n, f) => n + f.size, 0);
    case 'prototype': return planning;
    case 'specsQuestions': case 'specs': case 'proposal': return planning + charsOf(p.id, 'docs/プロトタイプ_インタビュー記録.md');
    case 'testRun': return ws.diffLines(p.id, p.step === 6 ? currentImprovement(p)?.baseSha ?? null : null);
    default: return charsOf(p.id, 'docs/PRD.md'); // 5. の計画・計画の修正・初版・アプリの修正、6. の改善の計画・改善の作成
  }
}
// 差分の起点。「いまの修正だけ」はいまの改善を始めたとき、「前にリリースした版から」はまだリリースしていない最初の改善を始めたとき。分からなければすべてのコード
function reviewBase(p: Project, range: ReviewRange): string | null {
  if (range === 'all') return null;
  const open = data.find<Improvement>('improvements', { projectId: p.id }, 'id').filter((i) => i.status !== 'released');
  const from = range === 'improvement' ? currentImprovement(p) : open[0];
  return from?.baseSha ?? null;
}
const REVIEW_LINE: Record<string, string> = { 'code,security': 'コードとセキュリティの確認と、指摘の洗い出し', code: 'コードの確認と、指摘の洗い出し', security: 'セキュリティの確認と、指摘の洗い出し' };
export function startReview(user: User, id: number, input: ReviewInput = {}): number {
  const p = own(user, id);
  atStage(p, 'review');
  if (p.reviewRound && !roundDone(p, 'review')) throw rule(MSG.E23, ['いまのレビューの指摘を先に対処してください']);
  const choice = reviewChoice(p, input);
  const line = REVIEW_LINE[(choice?.kinds ?? REVIEW_TARGETS).join(',')];
  return startJob({ projectId: id, kind: 'review', scale: ws.diffLines(id, choice ? reviewBase(p, choice.range) : null), title: 'レビュー',
    lines: aiLines(line),
    run: async (progress) => {
      const found = await reviewOnce(p, choice, progress, line);
      data.tx(() => {
        insertReview(id, found);
        patch(p, { reviewFixes: 0, reviewChoice: choice }); // BR-41 もう一度のレビューも、同じ対象・範囲で行う
      });
      record(id, `レビューをしました（指摘 ${found.length} 件）`);
      return {};
    } });
}
// 1 回のレビュー。6. は、選んだ範囲の差分だけを、まだコミットしていない変更として AI に見せる（終わったら戻す。B-092）
async function reviewOnce(p: Project, choice: ReviewChoice | null, progress: Progress, line: string, previous?: { code: string; text: string }[]): Promise<FindingDraft[]> {
  const back = choice ? ws.showDiffFrom(p.id, reviewBase(p, choice.range)) : () => undefined;
  try {
    return (await runAi(aiProject(p), { kind: 'review', ...(choice ?? {}), ...(previous ? { previous } : {}) }, progress, line)).findings ?? [];
  } finally { back(); }
}
// レビューの指摘を新しい回として入れ、いまの回にする
function insertReview(projectId: number, found: FindingDraft[]): void {
  const round = data.maxOf('findings', 'round', { projectId, kind: 'review' }) + 1;
  for (const f of found) data.insert('findings', { projectId, round, kind: 'review', code: f.code, text: f.text, why: f.why, isAcceptance: false, action: 'fix' });
  data.update('projects', { id: projectId }, { reviewRound: round });
}
const RE_REVIEW_LINE = '再レビュー'; // B-171 処理中のダイアログの行の名前
// BR-12 6. のレビューは、始める前ならスキップしてテストに進める。テストと 5. のレビューは省けない（B-095）
export function skipReview(user: User, id: number): ProjectView {
  const p = own(user, id);
  atStage(p, 'review');
  if (p.step !== 6) throw rule(MSG.E23, ['5. のレビューは省けません']); // BR-10
  if (p.reviewRound) throw rule(MSG.E23, ['レビューを始めた後はスキップできません。指摘を対処してください']);
  patch(p, { stage: stageNo(p, 'test'), reviewSkipped: true });
  record(id, 'レビューをスキップしました');
  return getProjectView(user, id);
}
// FR-116 テストを流す（B-090）
export function runTests(user: User, id: number): number {
  const p = own(user, id);
  atStage(p, 'test');
  if (p.testRound) throw rule(MSG.E23, ['テストはもう流しました']);
  const round = data.maxOf('findings', 'round', { projectId: id, kind: 'test' }) + 1;
  return startJob({ projectId: id, kind: 'testRun', scale: scaleOf(p, 'testRun'), title: 'テストの実行',
    lines: [counted(TEST_TALLY)],
    run: async (progress) => {
      const { findings: found, results } = await testOutcome(p, progress, TEST_TALLY);
      data.tx(() => {
        saveResults(id, round, results);
        for (const f of found) data.insert('findings', { projectId: id, round, kind: 'test', code: f.code, text: f.text, why: f.why, isAcceptance: f.isAcceptance, action: 'fix' });
        patch(p, { testRound: round });
      });
      record(id, `テストを流しました（指摘 ${found.length} 件）`);
      return {};
    } });
}
const TEST_TALLY = 'テストの結果の集計';

// ===== テストケースの一覧（FR-115・BR-38。B-090） =====
// 作業場所の docs/テストケース.json に持つ（履歴から戻すとテストのコードと一緒に戻り、リポジトリを引き継げば残る）
// 画面では読むだけ。直すのは 4. の受け入れ条件とテスト項目（BR-38。B-102）
const CASES_FILE = 'docs/テストケース.json';
const CASE_CODE = { acceptance: /^AC-\d+$/, smoke: /^ST-\d+$/ } as const;
// strict: AI が書いた直後に確かめる。読めない・形が違う・1 件もないときは失敗にする（BR-29）
function readTestCases(projectId: number, strict = false): TestCaseView[] {
  const raw = ws.read(projectId, CASES_FILE);
  let list: TestCaseView[] = [];
  try {
    const arr = raw ? JSON.parse(raw) as unknown : [];
    if (!Array.isArray(arr)) throw new Error('配列ではありません');
    list = arr.map((x: Record<string, unknown>) => {
      const kind = x?.kind === 'acceptance' || x?.kind === 'smoke' ? x.kind : null;
      const code = typeof x?.code === 'string' ? x.code.trim() : '';
      const text = typeof x?.text === 'string' ? x.text.trim() : '';
      if (!kind || !CASE_CODE[kind].test(code) || !text) throw new Error(`形が違うテストケースがあります（${code || '番号なし'}）`);
      return { code, kind, text };
    });
    if (new Set(list.map((c) => c.code)).size !== list.length) throw new Error('同じ番号のテストケースがあります');
    if (strict && !list.length) throw new Error('テストケースが 1 件もありません');
  } catch (e) {
    if (strict) throw new Error(`テストケースの一覧（${CASES_FILE}）が読めませんでした: ${(e as Error).message}`);
    logError(`テストケースの一覧が読めませんでした project=${projectId}`, e);
    return [];
  }
  const no = (c: string) => Number(c.slice(3));
  return list.sort((a, b) => (a.kind === b.kind ? no(a.code) - no(b.code) : a.kind === 'acceptance' ? -1 : 1));
}
export function testCases(user: User, id: number): TestCaseView[] {
  getProject(user, id, false);
  return readTestCases(id);
}
// BR-37 テストの段階の結果は、AI の申告ではなく、ソフトウェアファウンドリが流したテストの JUnit XML で決める（B-040）
// 作業場所の PRD の受け入れ条件のうち、テストケースのないものは通らない扱いにする。流せなければ処理を失敗にする（ws.runAppTests）
const TEST_RUN = 'テストの実行';
const codeKey = (code: string) => code.replace(/-0*(\d+)$/, '-$1'); // AC-1 と AC-01 を同じ条件にする
type TestFinding = { code: string; text: string; why: string; isAcceptance: boolean };
type ResultDraft = Omit<TestResult, 'id' | 'projectId' | 'round'>;
const NO_RESULT = 'テストの結果にありません';
// BR-37 流した結果を、テストケースの一覧の行ごとに決める。一覧にない XML のテストと、一覧にない受け入れ条件も行にする（B-103）
async function testOutcome(p: Project, progress: Progress, line = TEST_RUN): Promise<{ findings: TestFinding[]; results: ResultDraft[] }> {
  await progress.enter(line, true);
  const xml = await ws.runAppTests(p.id);
  const prd = prdAcceptance(p.id);
  const list = readTestCases(p.id);
  // 番号ごとにまとめる（同じ番号のケースが複数あれば、1 つでも通らなければ通らない）
  const ran = new Map<string, { code: string; name: string; failure: string | null }>();
  xml.forEach((c, i) => {
    const found = /\b(?:AC|ST)-\d+\b/.exec(c.name)?.[0] ?? `T-${i + 1}`;
    const code = [...prd.keys()].find((a) => codeKey(a) === codeKey(found)) ?? found; // 作業場所の PRD の書き方にそろえる
    const had = ran.get(codeKey(code));
    if (!had) ran.set(codeKey(code), { code, name: c.name, failure: c.failure });
    else if (had.failure === null && c.failure !== null) had.failure = c.failure;
  });
  const kindOf = (code: string): TestCaseKind => (code.startsWith('AC-') ? 'acceptance' : 'smoke');
  const results: ResultDraft[] = list.map((c) => {
    const r = ran.get(codeKey(c.code));
    return { code: c.code, kind: c.kind, text: c.text, status: !r ? 'missing' : r.failure === null ? 'passed' : 'failed', why: !r ? NO_RESULT : r.failure, listed: true };
  });
  const listed = new Set(list.map((c) => codeKey(c.code)));
  for (const [key, r] of ran) {
    if (!listed.has(key)) results.push({ code: r.code, kind: kindOf(r.code), text: r.name, status: r.failure === null ? 'passed' : 'failed', why: r.failure, listed: false });
  }
  for (const [code, text] of prd) {
    if (!listed.has(codeKey(code)) && !ran.has(codeKey(code))) results.push({ code, kind: 'acceptance', text: text || 'テストがありません', status: 'missing', why: NO_RESULT, listed: false });
  }
  // 指摘は、通らないものとテストのないもの（内容は前と同じく、通らないものはテストケースの名前、ないものは「テストがありません」）
  const findings = results.filter((r) => r.status !== 'passed').map((r) => ({
    code: r.code, isAcceptance: r.kind === 'acceptance',
    text: r.status === 'missing' ? 'テストがありません' : ran.get(codeKey(r.code))?.name ?? r.text,
    why: r.status === 'missing' ? (r.kind === 'acceptance' ? '受け入れ条件を確かめるテストケースが、テストの結果にありません' : 'テストケースが、テストの結果にありません') : r.why ?? '通りませんでした',
  }));
  log(`作ったアプリのテスト ケース ${xml.length} 件・通らない ${results.filter((r) => r.status === 'failed').length} 件・テストなし ${results.filter((r) => r.status === 'missing').length} 件`, 'ai');
  return { findings, results };
}
function saveResults(projectId: number, round: number, results: ResultDraft[]): void {
  data.remove('test_results', { projectId, round });
  for (const r of results) data.insert('test_results', { projectId, round, ...r });
}
// FR-116 いまのテストの回の、テストケースごとの結果と、対処のための指摘（B-103）
export function testResultsOf(user: User, id: number): TestResultView[] {
  const p = getProject(user, id, false);
  if (!p.testRound) return [];
  const fs = roundFindings(p, 'test');
  return data.find<TestResult>('test_results', { projectId: id, round: p.testRound }, 'id').map((r) => {
    const f = fs.find((x) => codeKey(x.code) === codeKey(r.code));
    return { ...r, finding: f ? { ...f, editable: f.result === null && !f.isAcceptance, categoryName: null, firstRound: 1 } : null };
  });
}
// 作業場所の PRD の受け入れ条件（番号 → 文）。表の **AC-NN** の後ろ、なければ「- AC-NN 文」の箇条書きから取る
function prdAcceptance(projectId: number): Map<string, string> {
  const text = ws.read(projectId, 'docs/PRD.md');
  const out = new Map<string, string>();
  for (const code of text.match(/\bAC-\d+\b/g) ?? []) if (!out.has(code)) out.set(code, '');
  for (const m of text.matchAll(/\*\*(AC-\d+)\*\*\s*([^|]*?)(?=\*\*AC-|\||$)/gm)) if (!out.get(m[1])) out.set(m[1], m[2].trim().replace(/。$/, ''));
  for (const m of text.matchAll(/^\s*[-*]\s*\**(AC-\d+)\**\s+(.+)$/gm)) if (!out.get(m[1])) out.set(m[1], m[2].trim());
  return new Map([...out].sort((a, b) => Number(a[0].slice(3)) - Number(b[0].slice(3))));
}
// FR-123 トレーサビリティマトリクス。要件の表の行（1 列目が ID）と、そこに置いた **AC-NN**・「関連：AC-NN」を結ぶ。AI は使わない（B-103）
export function traceabilityOf(user: User, id: number): TraceRow[] {
  const p = getProject(user, id, false);
  const prd = prdAcceptance(id);
  const placed = new Map<string, string[]>();
  const related = new Map<string, string[]>();
  const reqText = new Map<string, string>(); // B-137 要件の行の 2 列目（業務ルールはルールの文、機能要件は機能の名前）
  const add = (m: Map<string, string[]>, code: string, req: string) => { const k = codeKey(code); m.set(k, [...new Set([...(m.get(k) ?? []), req])]); };
  for (const row of ws.read(id, 'docs/PRD.md').split('\n').filter((l) => l.trim().startsWith('|'))) {
    const cells = row.split('|');
    const req = cells[1]?.trim().replace(/\*\*/g, '') ?? '';
    if (!req || /^-+$/.test(req) || req === 'ID' || req === '区分') continue;
    if (!reqText.has(req)) reqText.set(req, cells[2]?.trim().replace(/\*\*/g, '') ?? '');
    const mine = [...row.matchAll(/\*\*(AC-\d+)\*\*/g)].map((m) => m[1]);
    mine.forEach((c) => add(placed, c, req));
    const at = row.search(/関連[：:]/);
    if (at >= 0) for (const m of row.slice(at).matchAll(/\bAC-\d+\b/g)) if (!mine.includes(m[0])) add(related, m[0], req);
  }
  const list = readTestCases(id);
  const results = p.testRound ? data.find<TestResult>('test_results', { projectId: id, round: p.testRound }) : [];
  const statusOf = (code: string, hasCase: boolean): TraceRow['status'] => {
    const r = results.find((x) => codeKey(x.code) === codeKey(code));
    if (r) return r.status;
    return p.testRound || !hasCase ? 'missing' : 'notRun';
  };
  const rows: TraceRow[] = [...prd].map(([code, text]) => {
    const tc = list.find((c) => c.kind === 'acceptance' && codeKey(c.code) === codeKey(code));
    const reqs = [...new Set([...(placed.get(codeKey(code)) ?? []), ...(related.get(codeKey(code)) ?? [])])];
    return { code, text: text || tc?.text || '', requirements: reqs.map((r) => ({ id: r, text: reqText.get(r) ?? '' })), testCase: tc?.code ?? null, kind: 'acceptance', status: statusOf(code, !!tc) };
  });
  for (const c of list.filter((x) => x.kind === 'smoke')) rows.push({ code: c.code, text: c.text, requirements: [], testCase: c.code, kind: 'smoke', status: statusOf(c.code, true) });
  return rows;
}
function nextBacklogNo(projectId: number): string {
  const nums = [...ws.allBacklogNumbers(projectId),
    ...data.find<Finding>('findings', { projectId }).map((f) => Number(f.backlogNo?.slice(2) ?? 0)),
    ...data.find<Improvement>('improvements', { projectId }).map((i) => Number(i.backlogNo.slice(2)))];
  return `B-${String(Math.max(0, ...nums) + 1).padStart(3, '0')}`; // BR-17
}
export function applyFindings(user: User, id: number, kind: 'review' | 'test', actions: { id: number; action: FindingAction }[]): number {
  const p = own(user, id);
  atStage(p, kind);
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
  return startJob({ projectId: id, kind: 'fix', scale: open.filter((f) => chosen.get(f.id) === 'fix').length, title: kind === 'review' ? 'レビューの指摘の修正' : 'テストの結果の修正',
    lines: [...writeLines('指摘のあったコードの修正'), ...(kind === 'test' ? [counted(TEST_RUN)] : aiLines(RE_REVIEW_LINE))],
    run: async (progress) => {
      const fixes = open.filter((f) => chosen.get(f.id) === 'fix');
      await runAi(aiProject(p), { kind: 'fix', scope: kind, findings: fixes.map((f) => ({ code: f.code, text: f.text, isAcceptance: f.isAcceptance })) }, progress, '指摘のあったコードの修正');
      // レビューの指摘はもう一度のレビューで（BR-41。B-101）、テストの結果は流し直したテストで決める（BR-37）。番号の 0 の付け方の違いは同じとみなす
      const again = kind === 'review' ? await reviewOnce(p, p.reviewChoice, progress, RE_REVIEW_LINE, open.map((f) => ({ code: f.code, text: f.text }))) : [];
      const tested = kind === 'test' ? await testOutcome(p, progress) : null;
      if (tested) saveResults(id, p.testRound, tested.results); // B-103 流し直した結果で表を書き換える
      const failing = new Set((tested ? tested.findings : again).map((f) => codeKey(f.code)));
      const skipped = new Set(open.filter((f) => chosen.get(f.id) === 'skip').map((f) => codeKey(f.code)));
      for (const f of open) {
        if (chosen.get(f.id) === 'skip') {
          const no = nextBacklogNo(id);
          ws.addBacklog(id, no, `${f.code} ${f.text}（${kind === 'review' ? 'レビュー' : 'テスト'}で修正しないことにした）`);
          data.update('findings', { id: f.id }, { action: 'skip', result: `修正しない（${no}）`, backlogNo: no });
        } else data.update('findings', { id: f.id }, { action: 'fix', result: failing.has(codeKey(f.code)) ? '修正できず' : '修正済み' });
      }
      if (tested) {
        // B-070 修正の前の指摘になかった受け入れ条件が通らなくなったら、「修正できず」の指摘として足す
        const had = new Set(open.map((f) => codeKey(f.code)));
        for (const f of tested.findings.filter((x) => x.isAcceptance && !had.has(codeKey(x.code)))) {
          data.insert('findings', { projectId: id, round: p.testRound, kind: 'test', code: f.code, text: f.text, why: f.why, isAcceptance: true, action: 'fix', result: '修正できず' });
        }
        patch(p, { failingAcceptance: roundFindings(p, 'test').filter((f) => f.isAcceptance && f.result === '修正できず').length }); // BR-13
      }
      if (kind === 'review') {
        // BR-41 もう一度のレビューの指摘を新しい回にする。「修正しない」にした指摘はバックログに記録したので、表に出し直さない
        const left = again.filter((f) => !skipped.has(codeKey(f.code)));
        data.tx(() => { insertReview(id, left); patch(p, { reviewFixes: p.reviewFixes + 1 }); });
        record(id, `レビューの指摘を対処し、もう一度レビューしました（指摘 ${left.length} 件）`);
        return {};
      }
      record(id, 'テストの結果を対処しました');
      return {}; // 通らない受け入れ条件の注意は、リリースの段階の画面に出す（BR-13。B-042）
    } });
}

// ===== リリース（FR-81〜FR-84・BR-15・BR-16・BR-34。B-039） =====
// 作ったアプリをソフトウェアファウンドリの EC2 の上にデプロイし、公開した URL を開いて確かめてからリリースする
// auto: 自動モードでは、レビューとテストの状況の ✓ を求めない（BR-36・BR-42）
export function createRelease(user: User, id: number, input: ReleaseInput = {}, auto = false): number {
  const p = own(user, id);
  atStage(p, 'release');
  if (currentRelease(p)) throw rule(MSG.E25); // BR-15 デプロイした版は、リリースするまでもう一度デプロイしない
  if (!auto && (!p.reviewAck || !p.testAck)) throw rule(MSG.E23, ['レビューとテストの状況を確かめて、2 つの ✓ を付けてください']); // BR-42
  // BR-34 名前とパスはソフトウェアファウンドリが決め、一度デプロイしたら変えない（B-097。デプロイ先は B-108 でなくした）
  const publicName = publicNameOf(p);
  const publicPath = p.publicPath ?? defaultPath(publicName);
  const version = input.version === undefined ? nextVersion(id) : chosenVersion(p, input.version);
  const rid = data.insert('releases', { projectId: id, version });
  try {
    return startJob({ projectId: id, kind: 'release', scale: 1, noAi: true, title: 'アプリのデプロイ', failMessage: MSG.E50, lines: DEPLOY_LINES.map(counted),
      run: async (progress) => {
        try {
          const tag = await deploy({ ...p, publicName, publicPath }, version, (line) => progress.enter(line, true));
          data.tx(() => {
            if (!p.publicName) patch(p, { publicName, publicPath });
            data.update('releases', { id: rid }, { imageTag: tag, deployedAt: nowIso() });
          });
        } catch (e) {
          data.remove('releases', { id: rid });
          throw e;
        }
        record(id, `${version} をデプロイしました（${publicPath}/）`);
        return {};
      } });
  } catch (e) {
    data.remove('releases', { id: rid });
    throw e;
  }
}
// BR-40 6. のリリースを、デプロイする前だけスキップする。いまの修正はリリース待ちにし、次のリリースでまとめて出す（B-094）
export function skipRelease(user: User, id: number): ProjectView {
  const p = own(user, id);
  atStage(p, 'release');
  if (p.step !== 6) throw rule(MSG.E23, ['リリースをスキップできるのは 6. アプリ改善だけです']);
  if (currentRelease(p)) throw rule(MSG.E23, ['デプロイした後はスキップできません。確かめてリリースしてください']);
  const done = data.find<Improvement>('improvements', { projectId: id }).filter((i) => i.status === 'built');
  data.tx(() => {
    for (const i of done) data.update('improvements', { id: i.id }, { status: 'pending' });
    endTime(id, { step: 6 });
    startTime(id, 6);
    patch(p, { stage: 0, previewOpened: false, ...RESET_REVIEW, ...RESET_ACK, reviewSkipped: false, testRound: 0, failingAcceptance: 0 });
  });
  record(id, `リリースをスキップしました（${done.map((i) => i.backlogNo).join('・')} は次のリリースでまとめて出します）`);
  return getProjectView(user, id);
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
// BR-42 レビューとテストの状況を確かめた ✓。デプロイする前だけ（B-138）
export function setReleaseAcks(user: User, id: number, input: { reviewAck?: unknown; testAck?: unknown }): ProjectView {
  const p = own(user, id);
  atStage(p, 'release');
  if (currentRelease(p)) throw rule(MSG.E25);
  const v = (x: unknown, now: boolean): boolean => { if (x === undefined) return now; if (typeof x !== 'boolean') throw bad(MSG.E10, ['確かめたは true か false です']); return x; };
  patch(p, { reviewAck: v(input?.reviewAck, p.reviewAck), testAck: v(input?.testAck, p.testAck) });
  return getProjectView(user, id);
}
export function checkRelease(user: User, id: number, rid: number, input: { checked?: boolean; acceptanceAck?: boolean }): ReleaseView {
  const p = own(user, id);
  atStage(p, 'release');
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
  return startJob({ projectId: p.id, kind: 'improvePlan', scale: scaleOf(p, 'improvePlan'), title: fix ? '改善の計画の修正' : '改善の計画の作成',
    lines: aiLines(fix ? '要件定義書・設計書を先に直す計画の修正' : '要件定義書・設計書を先に直す計画の作成'),
    run: async (progress) => {
      const out = await runAi(aiProject(p), { kind: 'improvePlan', backlogNo: imp.backlogNo, text: imp.text, fix }, progress, fix ? '要件定義書・設計書を先に直す計画の修正' : '要件定義書・設計書を先に直す計画の作成');
      data.update('improvements', { id: imp.id }, { planFull: out.planFull!, planFixes: fix ? imp.planFixes + 1 : imp.planFixes });
      if (!fix) patch(p, { stage: 2 }); // 段階「計画を承認する」（B-182）
      record(p.id, fix ? `${imp.backlogNo} の計画を直しました（${fix}）` : `${imp.backlogNo} の計画を立てました`);
      return {};
    } });
}
// FR-46 その他の修正でデザインシステムを選び直す。記録して、アプリの見た目を直す項目をバックログに足し、その項目に取り組む（B-134）
export function improveDesignSystem(user: User, id: number, ds: unknown): ProjectView {
  const p = own(user, id);
  at(p, 6, [0]);
  const next = checkDs(String(ds ?? ''));
  if (next === p.designSystem) throw rule(MSG.E23, ['いまと同じデザインシステムです。ほかのものを選んでください']);
  if (data.count('jobs', { projectId: id, status: 'running' })) throw conflict(MSG.E07); // BR-19
  const no = nextBacklogNo(id);
  ws.addBacklog(id, no, `アプリの見た目をデザインシステム「${DS_NAME[next]}」に合わせて直す`);
  patch(p, { designSystem: next });
  record(id, `デザインシステムを${DS_NAME[next]}に選び直し、バックログに ${no} を足しました`);
  return startImprovement(user, id, no);
}
// FR-91 取り組む 1 件を記録し、段階「プロトタイプで確認」へ（AI の処理はしない。計画は「次へ」で立てる。FR-131。B-182）
export function startImprovement(user: User, id: number, backlogNo: string): ProjectView {
  const p = own(user, id);
  at(p, 6, [0]);
  const item = ws.readBacklog(id).find((b) => b.no === backlogNo);
  if (!item) throw notFound(MSG.E06);
  if (data.find<Improvement>('improvements', { projectId: id, backlogNo }).some((i) => i.status !== 'released')) throw rule(MSG.E23, ['この項目にはもう取り組んでいます']);
  data.tx(() => {
    const iid = data.insert('improvements', { projectId: id, backlogNo, text: item.text, status: 'plan', baseSha: ws.head(id) }); // B-092 レビューの差分の起点
    endTime(id, { step: 6 });
    startTime(id, 6, iid);
    patch(p, { stage: 1 });
  });
  record(id, `${backlogNo} に取り組みます`);
  return getProjectView(user, id);
}
// FR-131 段階「プロトタイプで確認」の「次へ」で、計画を立てて段階「計画を承認する」へ（B-182）
export function planImprovement(user: User, id: number, impId: number): number {
  const p = own(user, id);
  at(p, 6, [1]);
  const i = impOf(p, impId);
  if (i.status !== 'plan') throw rule(MSG.E23);
  return improveJob(p, i);
}
function impOf(p: Project, impId: number): Improvement {
  const i = data.findOne<Improvement>('improvements', { id: impId, projectId: p.id });
  if (!i) throw notFound(MSG.E06);
  return i;
}
export function saveImprovementPlan(user: User, id: number, impId: number, full: string): ImprovementView {
  const p = own(user, id);
  at(p, 6, [2]); // 段階「計画を承認する」（B-182）
  const i = impOf(p, impId);
  if (!(full ?? '').trim()) throw bad(MSG.E10, ['全文を空にはできません']);
  data.update('improvements', { id: i.id }, { planFull: full, planFixes: i.planFixes + 1 });
  ws.write(id, `.factory/plans/${i.backlogNo}.md`, full);
  record(id, `${i.backlogNo} の計画を直しました（直接編集）`);
  return improvementView(impOf(p, impId));
}
export function fixImprovementPlan(user: User, id: number, impId: number, ask: string): number {
  const p = own(user, id);
  at(p, 6, [2]); // 段階「計画を承認する」（B-182）
  const i = impOf(p, impId);
  const a = (ask ?? '').trim();
  if (!a) throw bad(MSG.E10, ['直したいことを入れてください']);
  return improveJob(p, i, a);
}
export function approveImprovement(user: User, id: number, impId: number): number {
  const p = own(user, id);
  at(p, 6, [2]); // 段階「計画を承認する」（B-182）
  const i = impOf(p, impId);
  if (i.status !== 'plan') throw rule(MSG.E23);
  return startJob({ projectId: id, kind: 'improveBuild', scale: scaleOf(p, 'improveBuild'), title: '改善の作成', lines: buildLines('改善のコードの作成'),
    run: async (progress) => {
      ws.write(id, `.factory/plans/${i.backlogNo}.md`, i.planFull);
      const started = await buildApp(p, `${i.backlogNo} ${i.text}`, progress, '改善のコードの作成');
      data.update('improvements', { id: i.id }, { status: 'built', checked: false, next: null });
      patch(p, { stage: checkStage(p), previewOpened: false });
      record(id, `${i.backlogNo} を作りました`);
      return started ? {} : { error: MSG.E45 };
    } });
}
export function checkImprovement(user: User, id: number, impId: number, checked: boolean): ImprovementView {
  const p = own(user, id);
  at(p, 6, [checkStage(p), fixStage(p)]); // 段階「動作確認」「修正」（B-144・B-182）
  const i = impOf(p, impId);
  if (checked && !p.previewOpened) throw rule(MSG.E23, ['プレビューを開いてから確かめてください']); // BR-14
  data.update('improvements', { id: i.id }, checked ? { checked: true } : { checked: false, next: null });
  return improvementView(impOf(p, impId));
}
export function nextImprovement(user: User, id: number, impId: number, next: string): ProjectView {
  const p = own(user, id);
  at(p, 6, [fixStage(p)]); // 段階「修正」で選ぶ（B-144・B-182）
  const i = impOf(p, impId);
  if (next !== 'review' && next !== 'another') throw rule(MSG.E23, ['6. アプリ改善でも、レビューとテストは省けません']); // BR-12 リリースへ飛ばせない
  if (!i.checked) throw rule(MSG.E23, ['プレビューを開いてから確かめてください']); // BR-14
  data.tx(() => {
    data.update('improvements', { id: i.id }, { next });
    if (next === 'review') patch(p, { stage: stageNo(p, 'review'), ...RESET_REVIEW, reviewSkipped: false, testRound: 0 });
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

// ===== システム管理（FR-03・FR-05〜FR-08） =====
// FR-05・FR-140 利用状況。期間（from・to。どちらも任意で、入れた日を含む）を入れたときは、その期間で数える（BR-48。B-009）
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function usagePeriod(fromRaw: unknown, toRaw: unknown): { from: string | null; to: string | null } {
  const norm = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const from = norm(fromRaw);
  const to = norm(toRaw);
  const d: string[] = [];
  if ((from && !DATE_RE.test(from)) || (to && !DATE_RE.test(to))) d.push('期間は YYYY-MM-DD の日付で入れてください');
  else if (from && to && from > to) d.push('始めの日は終わりの日より前にしてください'); // BR-48
  if (d.length) throw bad(MSG.E10, d);
  return { from, to };
}
export function usage(fromRaw?: unknown, toRaw?: unknown): UsageView {
  const { from, to } = usagePeriod(fromRaw, toRaw);
  const inPeriod = (iso: string): boolean => { const day = iso.slice(0, 10); return (!from || day >= from) && (!to || day <= to); };
  const filtered = !!(from || to);
  const projects = data.find<Project>('projects', {}, 'started_at DESC, id DESC');
  const totals = Array(6).fill(0) as number[];
  const releasedHours: number[] = [];
  let continuedCount = 0;
  const rows: UsageRow[] = [];
  for (const p of projects) {
    const times = data.find<StepTime>('step_times', { projectId: p.id }).filter((t) => inPeriod(t.startedAt));
    if (filtered && !times.length) continue; // BR-48 期間にステップの時間がないプロジェクトは出さない
    const cells = [1, 2, 3, 4, 5, 6].map((s) => {
      const ts = times.filter((t) => t.step === s);
      const closed = ts.filter((t) => t.endedAt);
      const h = closed.reduce((a, t) => a + hoursBetween(t.startedAt, t.endedAt as string), 0);
      totals[s - 1] += h;
      const inProgress = s === p.step && (!filtered || ts.some((t) => !t.endedAt));
      return { hours: closed.length ? Math.round(h * 10) / 10 : null, inProgress, slow: h >= SLOW_HOURS };
    });
    // 初版は、いちばん早くリリースした版。2 つ目からが 6. からのリリース（PRD 1.2. の使い続けられたアプリ）
    const released = data.find<Release>('releases', { projectId: p.id }).filter((r) => r.releasedAt).map((r) => r.releasedAt as string).sort();
    if (released.length && inPeriod(released[0])) {
      // リリースまでの時間は期間で切らない（BR-48）
      const all = data.find<StepTime>('step_times', { projectId: p.id }).filter((t) => t.step <= 5 && t.endedAt);
      releasedHours.push(Math.round(all.reduce((a, t) => a + hoursBetween(t.startedAt, t.endedAt as string), 0) * 10) / 10);
    }
    if (released.slice(1).some(inPeriod)) continuedCount += 1;
    rows.push({ projectId: p.id, appName: p.appName || '（アプリ名はまだありません）', projectName: p.folder ?? '', ownerName: userName(p.ownerId), cells,
      firstReleasedOn: released.length ? released[0].slice(0, 10) : null, laterReleases: Math.max(released.length - 1, 0) });
  }
  const max = Math.max(...totals);
  return {
    from, to, releasedCount: releasedHours.length, projectCount: rows.length,
    avgReleaseHours: releasedHours.length ? Math.round((releasedHours.reduce((a, b) => a + b, 0) / releasedHours.length) * 10) / 10 : null,
    slowestStep: max > 0 ? `${totals.indexOf(max) + 1}. ${STEP_NAMES[totals.indexOf(max)]}` : null, continuedCount, rows,
  };
}
// FR-140 利用状況の表の CSV（UTF-8・BOM 付き・CRLF。docs/design-data-model.md「取り込みと書き出しの規則」。B-009）
export function usageCsv(fromRaw?: unknown, toRaw?: unknown): { fileName: string; body: string } {
  const v = usage(fromRaw, toRaw);
  const cell = (x: string): string => {
    const safe = /^[=+\-@]/.test(x) ? `'${x}` : x; // Excel に式として読ませない
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const head = ['アプリ名', 'プロジェクト名', '業務担当者', ...STEP_NAMES.map((n, i) => `${i + 1}. ${n}`), '初版をリリースした日', '6. からのリリースの回数'];
  const lines = v.rows.map((r) => [r.appName, r.projectName, r.ownerName,
    ...r.cells.map((c) => (c.inProgress ? '進行中' : c.hours === null ? '' : c.hours.toFixed(1))), r.firstReleasedOn ?? '', String(r.laterReleases)]);
  return { fileName: `usage-${today().replace(/-/g, '')}.csv`, body: '\uFEFF' + [head, ...lines].map((l) => l.map(cell).join(',')).join('\r\n') + '\r\n' };
}

// B-170 名前を付けた接続（いくつでも。ソフトウェアファウンドリが使う AI だけ。作ったアプリの中で使う AI は、作ったアプリの側で持つ。B-028）
const PROVIDERS: AiProvider[] = ['foundry', 'anthropic'];
const NAME_MAX = 50;
type SavedAi = AiSetting & { secretRef: string };
const viewOf = ({ secretRef: _ref, ...rest }: SavedAi): AiSettingView => ({ ...rest, hasKey: true });
export function aiSettings(): AiSettingView[] {
  return data.find<SavedAi>('ai_settings', {}, 'id').map(viewOf);
}
function savedAi(raw: unknown): SavedAi {
  const id = Number(raw);
  const s = Number.isInteger(id) ? data.findOne<SavedAi>('ai_settings', { id }) : undefined;
  if (!s) throw notFound(MSG.E06);
  return s;
}
// B-028 作ったアプリの中で使う AI（app）などは持たない
function providerOf(name: unknown): AiProvider {
  if (!(PROVIDERS as unknown[]).includes(name)) throw bad(MSG.E10, ['接続先を選んでください']);
  return name as AiProvider;
}
// B-159 入れたデプロイ名の一覧（コンマ区切り）を分ける。前後の空白と重なりは除く（B-170 デプロイの一覧を取れないときだけ使う）
const deploymentsOf = (text: unknown) => [...new Set((typeof text === 'string' ? text : '').split(',').map((x) => x.trim()).filter(Boolean))];
// 入れた接続の情報を、保存・問い合わせに使う形にする（Microsoft Foundry のエンドポイントは末尾の / を外す。B-159）
function connOf(provider: AiProvider, input: AiSettingInput) {
  const foundry = provider === 'foundry';
  return {
    provider,
    endpoint: foundry ? (input.endpoint ?? '').trim().replace(/\/+$/, '') : null,
    model: input.model?.trim() ?? '',
    apiFormat: foundry ? (input.apiFormat === 'anthropic' ? 'anthropic' as const : 'openai' as const) : null, // B-170 接続方式（空は Azure OpenAI の形）
    apiVersion: foundry && input.apiFormat !== 'anthropic' ? input.apiVersion?.trim() || null : null, // Anthropic の形では使わない
    useProxy: input.useProxy === true, // B-170 接続ごとにプロキシを通すか
    models: foundry ? deploymentsOf(input.deployments) : undefined,
  };
}
function connErrors(provider: AiProvider, input: AiSettingInput, needKey: boolean): string[] {
  const d: string[] = [];
  if (provider === 'foundry') {
    if (input.apiFormat !== undefined && input.apiFormat !== null && !['openai', 'anthropic'].includes(input.apiFormat)) d.push('接続方式を選んでください');
    if (!/^https:\/\//.test(input.endpoint ?? '')) d.push('https:// で始まる URL を入れてください');
    if (input.apiVersion?.trim() && !/^\d{4}-\d{2}-\d{2}(-preview)?$/.test(input.apiVersion.trim())) d.push('2024-10-21 の形で入れてください');
  }
  if (needKey && !input.apiKey) d.push('API キーを入れてください');
  return d;
}
// B-170 接続名は必須・50 文字まで・ほかの接続と同じ名前でない
function nameErrors(name: string, selfId: number | null): string[] {
  if (!name || name.length > NAME_MAX) return [`接続名を入れてください（${NAME_MAX} 文字まで）`];
  const same = data.findOne<SavedAi>('ai_settings', { name });
  return same && same.id !== selfId ? ['同じ名前の接続があります'] : [];
}
const failed = (r: AiTestResult): AiTestResult => (r.ok ? r : { ok: false, message: `${MSG.E41}（${r.message}）` });

// FR-07 保存する前の接続を確かめる（ウィザード。結果は記録しない。直すときは id の接続の API キーと接続先を使う。B-170）
export async function testAiSetting(user: User, input: AiSettingInput): Promise<AiTestResult> {
  const existing = input.id !== undefined && input.id !== null ? savedAi(input.id) : undefined;
  const provider = existing?.provider ?? providerOf(input.provider);
  const d = connErrors(provider, input, !existing);
  if (d.length) throw bad(MSG.E10, d);
  requireReauth(user, input.password); // BR-33 保存した API キーを、入れ替えた接続先に送らせない
  const key = input.apiKey || (existing ? await getSecret(existing.secretRef) : '');
  return failed(await testConnection(connOf(provider, input), key));
}
// FR-08 接続を作る（id が null）・直す。同じ情報で確かめ、接続できたときだけ保存して、接続できたと記録する（BR-26・BR-33。B-170）
export async function saveAiSetting(user: User, id: unknown, input: AiSettingInput): Promise<AiSettingView> {
  const existing = id === null ? undefined : savedAi(id);
  const provider = existing?.provider ?? providerOf(input.provider);
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  const d = [...connErrors(provider, input, !existing), ...nameErrors(name, existing?.id ?? null)];
  // B-170 Microsoft Foundry は使うデプロイを、B-172 Anthropic はモデルを、確かめて取った一覧から選ぶ（確かめるときは選ばなくてよい）
  if (!input.model?.trim()) d.push(provider === 'foundry' ? '使うデプロイを選んでください' : 'モデルを選んでください');
  if (d.length) throw bad(MSG.E10, d);
  requireReauth(user, input.password); // BR-33
  const key = input.apiKey || (existing ? await getSecret(existing.secretRef) : '');
  const { models: _given, ...conn } = connOf(provider, input);
  const r = await testConnection({ ...conn, models: _given }, key);
  if (!r.ok) throw rule(MSG.E41, [r.message]); // BR-26 確かめていない接続の情報を残さない
  // 取ったモデル（Microsoft Foundry はデプロイ名）の一覧。取れなければ前のまま（B-109・B-159・B-170）
  const row = { ...conn, name, models: r.models ?? existing?.models ?? null, updatedBy: user.id, updatedAt: nowIso(), verifiedAt: nowIso(), verifyError: null };
  let saved: number;
  if (existing) {
    if (input.apiKey) await putSecret(existing.secretRef, input.apiKey);
    data.update('ai_settings', { id: existing.id }, row);
    saved = existing.id;
  } else {
    saved = data.maxOf('ai_settings', 'id') + 1;
    const secretRef = `factory/ai/c${saved}`;
    await putSecret(secretRef, key);
    // BR-26 まだ使う接続がなければ、初めて保存した接続を使う（B-109）
    data.insert('ai_settings', { ...row, id: saved, active: !data.findOne<AiSetting>('ai_settings', { active: true }), secretRef });
  }
  log(`生成 AI の接続を保存しました connection=${saved} provider=${provider}`); // BR-24 API キー・エンドポイントはログに出さない
  return viewOf(savedAi(saved));
}
// FR-07 保存してある接続を確かめ直し、結果と取ったモデルの一覧を記録する（プロキシの保存で「未確認」に戻った接続など。B-170）
export async function verifyAiSetting(user: User, id: unknown, password: unknown): Promise<AiTestResult> {
  const s = savedAi(id);
  requireReauth(user, password); // BR-33
  const r = await testConnection(s, await getSecret(s.secretRef));
  recordVerify(s.id, r);
  return failed(r);
}
// FR-121 使う接続を切り替える。接続できたと記録されているものだけ。動いている処理は前のまま、次に始める処理から使う（BR-26・BR-33。B-109・B-170）
export function activateAiSetting(user: User, id: unknown, password: unknown): AiSettingView[] {
  const s = savedAi(id);
  requireReauth(user, password); // BR-33
  if (!s.verifiedAt) throw rule(MSG.E23, ['接続を確かめて、接続できた接続だけを使えます']);
  data.tx(() => {
    data.update('ai_settings', { active: true }, { active: false });
    data.update('ai_settings', { id: s.id }, { active: true });
  });
  log(`使う接続を切り替えました connection=${s.id} provider=${s.provider}`);
  return aiSettings();
}
// FR-08 接続を削除する。使っている接続は消せない（BR-26・BR-33。B-170）
export async function deleteAiSetting(user: User, id: unknown, password: unknown): Promise<AiSettingView[]> {
  const s = savedAi(id);
  requireReauth(user, password); // BR-33
  if (s.active) throw rule(MSG.E23, ['使っている接続は削除できません。先にほかの接続を使う接続にしてください']);
  data.remove('ai_settings', { id: s.id });
  await deleteSecret(s.secretRef);
  log(`生成 AI の接続を削除しました connection=${s.id}`);
  return aiSettings();
}

// FR-126 プロキシの設定（1 つだけ。チェックした接続の AI の問い合わせを通す。パスワードの値は返さない。BR-20。B-162）
const PROXY_SECRET = 'factory/proxy';
export function proxySetting(): ProxySettingView | null {
  const p = savedProxy();
  return p ? { host: p.host, port: p.port, username: p.username, updatedBy: p.updatedBy, updatedAt: p.updatedAt, hasPassword: !!p.secretRef } : null;
}
export async function saveProxySetting(user: User, input: ProxySettingInput): Promise<ProxySettingView | null> {
  const existing = savedProxy();
  const host = (typeof input.host === 'string' ? input.host : '').trim();
  const portText = String(input.port ?? '').trim();
  const port = /^\d{1,5}$/.test(portText) ? Number(portText) : 0;
  // B-165 認証は「プロキシの認証を使う」を付けたときだけ。外すと ID とパスワードを消す
  const useAuth = !!host && input.useAuth === true;
  const username = useAuth && typeof input.username === 'string' ? input.username.trim() : '';
  const password = useAuth && typeof input.proxyPassword === 'string' ? input.proxyPassword : '';
  const d: string[] = [];
  if (host) {
    if (host.length > 253 || !/^[A-Za-z0-9.-]+$/.test(host)) d.push('ホスト名か IP アドレスを入れてください');
    if (port < 1 || port > 65535) d.push('1〜65535 のポート番号を入れてください');
    if (useAuth && (!username || username.length > 128 || username.includes(':'))) d.push('ユーザ ID を入れてください（: を含まない 128 文字まで）');
    if (useAuth && !password && !existing?.secretRef) d.push('パスワードを入れてください');
  }
  if (d.length) throw bad(MSG.E10, d);
  requireReauth(user, input.password); // BR-33 問い合わせの通り道を変えられるため
  if (useAuth && password) await putSecret(PROXY_SECRET, password);
  if (!useAuth && existing?.secretRef) await deleteSecret(existing.secretRef);
  forgetProxyPassword();
  data.tx(() => {
    data.remove('proxy_settings', { id: 1 });
    if (host) data.insert('proxy_settings', { id: 1, host, port, username: useAuth ? username : null, secretRef: useAuth ? (existing?.secretRef ?? PROXY_SECRET) : null, updatedBy: user.id, updatedAt: nowIso() });
    // BR-26 プロキシを通す接続は、通り道が変わるので「未確認」に戻す（B-170）
    data.update('ai_settings', { useProxy: true }, { verifiedAt: null, verifyError: null });
  });
  log(`プロキシの設定を保存しました プロキシ=${host ? 'あり' : 'なし'} 認証=${useAuth ? 'あり' : 'なし'}`); // BR-24 ホスト・ID・パスワードはログに出さない
  await applyGithub(); // B-163・B-166 GitHub の push の通り道が変わるので、読み直して状態を確かめ直す
  return proxySetting();
}

// FR-127 GitHub の設定（1 つだけ。トークンの値は返さない。BR-20。B-167）
const GITHUB_SECRET = 'factory/github';
const ORG_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
type GithubRow = { enabled: boolean; org: string | null; secretRef: string | null; useProxy: boolean; updatedBy: number; updatedAt: string };
const savedGithub = () => data.findOne<GithubRow>('github_settings', { id: 1 });
export function githubSetting(): GithubSettingView {
  const g = savedGithub();
  const problem = ws.githubProblem(); // B-166 起動したときと保存したときに確かめた、接続できない理由
  return g ? { enabled: g.enabled, org: g.org, hasToken: !!g.secretRef, useProxy: g.useProxy, updatedBy: g.updatedBy, updatedAt: g.updatedAt, problem }
    : { enabled: true, org: GITHUB_ORG || null, hasToken: false, useProxy: false, updatedBy: null, updatedAt: null, problem }; // まだ保存していなければ .env の値（B-167 より前と同じ）
}
// 保存した設定を作業場所に渡し、トークンを読んでおく（起動したときと、GitHub・プロキシの設定を保存したとき）
export async function applyGithub(): Promise<void> {
  const g = savedGithub();
  const p = savedProxy();
  // プロキシを保存し直したときもトークンとプロキシのパスワードを読み直すよう、両方の保存の日時を目印にする（B-163）
  ws.configureGithub(g ? { enabled: g.enabled, org: g.org ?? '', secretRef: g.secretRef ?? GITHUB_SECRET, version: `${g.updatedAt}|${p?.updatedAt ?? ''}`, useProxy: g.useProxy }
    : { enabled: true, org: GITHUB_ORG, secretRef: GITHUB_SECRET, version: '', useProxy: false });
  ws.scrubRemoteTokens(); // B-157
  await ws.loadGithubToken().catch((e) => logError('GitHub のトークンの読み込み', e));
  // B-166 GitHub に接続できるかを確かめ、できなければ誤りとしてログに出す（システム管理の画面にも出す）
  const problem = await ws.checkGithub();
  if (problem) {
    log(`GitHub に接続できません（${problem}）。システム管理の「GitHub」を確かめてください`, 'error');
  }
}
function githubInput(input: GithubSettingInput): { enabled: boolean; org: string; token: string; useProxy: boolean } {
  const enabled = input.enabled === true;
  const useProxy = input.useProxy === true && !!savedProxy(); // B-163 プロキシを保存していなければ通さない
  const org = (typeof input.org === 'string' ? input.org : '').trim();
  const token = (typeof input.token === 'string' ? input.token : '').trim();
  const d: string[] = [];
  if ((enabled || org) && !ORG_RE.test(org)) d.push('Organization の名前を入れてください（英数字と - の 39 文字まで）');
  if (enabled && !token && !savedGithub()?.secretRef) d.push('トークンを入れてください');
  if (d.length) throw bad(MSG.E10, d);
  return { enabled, org, token, useProxy };
}
export async function saveGithubSetting(user: User, input: GithubSettingInput): Promise<GithubSettingView> {
  const v = githubInput(input);
  requireReauth(user, input.password); // BR-33 リポジトリの置き場所とトークンを変えられるため
  const existing = savedGithub();
  if (v.token) { await putSecret(GITHUB_SECRET, v.token); ws.forgetGithubToken(); }
  data.tx(() => {
    data.remove('github_settings', { id: 1 });
    data.insert('github_settings', { id: 1, enabled: v.enabled, org: v.org || null, secretRef: v.token ? GITHUB_SECRET : (existing?.secretRef ?? null), useProxy: v.useProxy, updatedBy: user.id, updatedAt: nowIso() });
  });
  log(`GitHub の設定を保存しました 使う=${v.enabled ? 'はい' : 'いいえ'} トークン=${v.token ? '入れ替えた' : 'そのまま'} プロキシ=${v.useProxy ? '通す' : '通さない'}`); // BR-24 Organization とトークンはログに出さない
  await applyGithub();
  return githubSetting();
}
export async function testGithubSetting(user: User, input: GithubSettingInput): Promise<{ ok: boolean; message: string }> {
  const v = githubInput({ ...input, enabled: true });
  requireReauth(user, input.password); // BR-33
  const g = savedGithub();
  const value = v.token || (g?.secretRef ? (await getSecret(g.secretRef)).trim() : '');
  const r = await ws.testGithub(v.org, value, v.useProxy);
  log(`GitHub の接続を確かめました ok=${r.ok}`);
  return r.ok ? r : { ok: false, message: `${MSG.E41}（${r.message}）` };
}

export function users(): UserView[] {
  return data.find<User & { totpEnabled: boolean }>('users', {}, 'id').map((u) => ({ id: u.id, loginId: u.loginId, name: u.name, role: u.role, createdOn: u.createdOn,
    status: u.disabled ? '無効' : u.mustChangePassword ? '仮のパスワード' : '使用中', totp: u.totpEnabled, projects: data.count('projects', { ownerId: u.id }) }));
}
function userOf(id: number): User {
  const u = data.findOne<User>('users', { id });
  if (!u) throw notFound(MSG.E06);
  return u;
}
// FR-135・FR-137 利用者の氏名・役割を直す、無効にする・有効に戻す。送った項目だけ変える（BR-33・BR-46。B-002）
export function updateUser(user: User, id: number, input: Partial<UserUpdateInput>): UserView[] {
  const target = userOf(id);
  const change: Partial<User> = {};
  const d: string[] = [];
  if (input.name !== undefined) {
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name || name.length > 50) d.push('氏名を入れてください（50 文字まで）');
    else if (name !== target.name) change.name = name;
  }
  if (input.role !== undefined) {
    if (input.role !== 'member' && input.role !== 'admin') d.push('役割を選んでください');
    else if (input.role !== target.role) change.role = input.role;
  }
  if (input.disabled !== undefined) {
    if (typeof input.disabled !== 'boolean') d.push('無効にするかを true か false で送ってください');
    else if (input.disabled !== target.disabled) change.disabled = input.disabled;
  }
  if (d.length) throw bad(MSG.E10, d);
  requireReauth(user, input.password); // BR-33
  // BR-46 自分の権限を誤って外さない（操作する管理者が残るので、有効な管理者は 0 人にならない）。持ち主のいないプロジェクトを作らない
  if (change.role && id === user.id) throw rule(MSG.E58, ['自分の役割は変えられません']);
  if (change.disabled && id === user.id) throw rule(MSG.E58, ['自分は無効にできません']);
  if (change.disabled && data.count('projects', { ownerId: id })) throw rule(MSG.E58, ['作ったプロジェクトがあります。先に「プロジェクトの付け替え」をしてください']);
  data.tx(() => {
    if (Object.keys(change).length) data.update('users', { id }, change);
    if (change.role || change.disabled) data.remove('sessions', { userId: id }); // 新しい役割で入り直させる・ログインできなくする
  });
  log(`利用者を直しました user=${id}${change.role ? ` role=${change.role}` : ''}${change.disabled !== undefined ? ` disabled=${change.disabled}` : ''}`);
  return users();
}
// FR-136 仮のパスワードを発行し直し、その利用者のログインを切る。2 段階認証の登録は残す（BR-33。B-002）
export function reissuePassword(user: User, id: number, password: unknown): UserCreated {
  userOf(id);
  requireReauth(user, password); // BR-33
  const pw = temporaryPassword();
  data.tx(() => {
    data.update('users', { id }, { passwordHash: hashPassword(pw), mustChangePassword: true });
    data.remove('sessions', { userId: id });
  });
  log(`パスワードを再発行しました user=${id}`);
  return { user: users().find((u) => u.id === id) as UserView, temporaryPassword: pw };
}
// FR-138 作ったプロジェクト（アーカイブしたものも）を、まとめてほかの有効な利用者に付け替える（BR-33・BR-46。B-002）
export function transferProjects(user: User, id: number, input: Partial<TransferInput>): UserView[] {
  const from = userOf(id);
  const toId = Number(input.toUserId);
  if (!Number.isInteger(toId)) throw bad(MSG.E10, ['付け替え先を選んでください']);
  requireReauth(user, input.password); // BR-33
  const to = data.findOne<User>('users', { id: toId });
  if (!to || to.id === id || to.disabled) throw rule(MSG.E58, ['付け替え先を選び直してください']);
  const ps = data.find<Project>('projects', { ownerId: id });
  if (!ps.length) throw rule(MSG.E58, ['付け替えるプロジェクトがありません']);
  if (ps.some((p) => data.count('jobs', { projectId: p.id, status: 'running' }))) throw rule(MSG.E58, ['AI の処理が動いているプロジェクトがあります。終わってから付け替えてください']); // BR-19
  data.tx(() => ps.forEach((p) => data.update('projects', { id: p.id }, { ownerId: to.id })));
  for (const p of ps) record(p.id, `作った人を${from.name}から${to.name}に付け替えました`);
  log(`プロジェクトを付け替えました from=${id} to=${to.id} count=${ps.length}`);
  return users();
}
// FR-134 利用者の 2 段階認証を初期化し、その利用者のログインを切る（BR-33・BR-45。B-152）
export function resetUserTotp(user: User, id: number, password: unknown): UserView[] {
  const target = data.findOne<User>('users', { id });
  if (!target) throw notFound(MSG.E06);
  requireReauth(user, password); // BR-33
  resetTotp(id);
  log(`2 段階認証を初期化しました user=${id}`);
  return users();
}
// テストのログインのため（偽の AI のときだけ。routes.ts の /test/totp-secret）。登録していなければ null
export function totpSecretForTest(loginId: string): string | null {
  const u = data.findOne<{ totpSecret: string | null; totpEnabled: boolean }>('users', { loginId });
  return u?.totpEnabled ? u.totpSecret : null;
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

export function shiftOpenStep(projectId: number, minutes: number): void {
  for (const t of data.find<StepTime>('step_times', { projectId, endedAt: null })) {
    data.update('step_times', { id: t.id }, { startedAt: nowIso(new Date(new Date(t.startedAt).getTime() - minutes * 60_000)) });
  }
}

export type { JobResult };
