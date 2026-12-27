// ===== 保存するデータの 1 件に対応する型（キーは docs/design-data-model.md 4.2. の「キー」） =====
export type Role = 'member' | 'admin';
export type Step = 1 | 2 | 3 | 4 | 5 | 6;
export type Density = 'min' | 'std' | 'full';
export type DesignSystem = 'apple' | 'material' | 'digital' | 'spindle';
export type FileKind = 'draft' | 'data';
export type ReviewKind = 'specs' | 'plan';
export type FindingKind = 'review' | 'test';
export type FindingAction = 'fix' | 'skip';
export type JobStatus = 'running' | 'done' | 'failed';
export type AiProvider = 'foundry' | 'anthropic';
export type AiFormat = 'openai' | 'anthropic'; // B-170 Microsoft Foundry の接続方式（Azure OpenAI の形・Anthropic の形）
export type ImprovementStatus = 'plan' | 'built' | 'pending' | 'released';
export type ImprovementNext = 'review' | 'another';

export interface User { id: number; loginId: string; name: string; role: Role; mustChangePassword: boolean; createdOn: string; disabled: boolean; } // disabled: B-002
export interface Project {
  id: number; folder: string; appName: string; ownerId: number; startedAt: string;
  step: Step; stage: number; checked: boolean; density: Density | null; designSystem: DesignSystem | null;
  protoVersion: number; previewOpened: boolean; failingAcceptance: number; releasedVersion: string | null;
  publicName: string | null; publicPath: string | null; // 公開する URL の名前とパス（初めてデプロイしたときにソフトウェアファウンドリが決め、変えない。BR-34。B-039・B-097）
  reviewRound: number; reviewSkipped: boolean; reviewFixes: number; reviewChoice: ReviewChoice | null; testRound: number; repoUrl: string | null;
  reviewAck: boolean; testAck: boolean; // リリースの段階で、レビュー・テストの状況を確かめた（デプロイする前。BR-42。B-138）
  updatedAt: string; archivedAt: string | null; introSeen: Step[];
  autoMode: boolean; autoInputs: AutoInputs | null; autoStatus: AutoStatus | null; autoReason: string | null; // 自動モード（FR-113・FR-114。B-058）
  appFeatures: AppFeature[]; // B-181 作るアプリの汎用的な機能（FR-130）
  aiModel: string | null; // 作った人がヘッダで選んだモデル。空なら使う接続のモデル（FR-128。B-174）。ProjectView では、いま使うモデル（使う接続がなければ空）
}
export interface ReviewChoice { kinds: ReviewTarget[]; range: ReviewRange; } // B-101 6. で選んだレビューの対象と範囲
export type AutoStatus = 'running' | 'waiting' | 'stopping' | 'stopped' | 'done';
export interface AutoInputs { density: Density; } // 事前設定（B-097）
export interface ProjectFile { id: number; projectId: number; kind: FileKind; fileName: string; size: number; uploadedAt: string; analysis: string | null; note: string | null; } // analysis: チェックで AI が作った要約。note: 業務担当者の補足説明（FR-129。B-177）
export interface DataSheet { id: number; fileId: number; sheet: string; columns: string[]; rowCount: number; }
export interface Question { id: number; projectId: number; scene: 'interview' | 'specs'; no: number; category: string; text: string; options: string[]; answer: string | null; answeredAt: string | null; phase: SpecPhase | null; } // phase は 4. の実施するフェーズ（B-183）
export type SpecPhase = '1→10' | '10→100';
// B-181。ai: 生成 AI の利用（B-194）
export type AppFeature = 'login' | 'totp' | 'users' | 'roles' | 'audit' | 'csv' | 'ai';
export interface HistoryEntry { id: number; projectId: number; at: string; step: Step; stage: number; text: string; commitSha: string; }
export interface StepTime { id: number; projectId: number; step: Step; improvementId: number | null; startedAt: string; endedAt: string | null; }
export interface ReviewItem { id: number; projectId: number; kind: ReviewKind; idx: number; title: string; path: string; }
export interface ProposalChange { where: string; before: string; after: string; }
export interface Proposal { id: number; reviewItemId: number; ask: string; changes: ProposalChange[]; status: 'proposed' | 'applied' | 'rejected'; }
export interface JobLine { text: string; state: 'done' | 'now' | 'todo'; counts: boolean; file?: string; } // counts: 入ると処理数に 1 つ数える区切り（B-031・B-046）。file: AI がこのファイルを編集し始めたら進める行（B-053）
export interface JobResult { error?: string; proposal?: ProposalView; [key: string]: unknown; } // error: 処理は終わったが、フッタに出すエラー（MSG-E45。B-042）
export interface Job { id: number; projectId: number; kind: string; title: string; status: JobStatus; percent: number; count: number; lines: JobLine[]; result: JobResult | null; error: string | null; startedAt: string; finishedAt: string | null; activity: string | null; scale: number; model: string | null; expectedSec: number; } // scale・model・expectedSec: 規模・モデル・見込み時間（FR-101。B-116）
export interface Finding { id: number; projectId: number; round: number; kind: FindingKind; code: string; text: string; why: string; isAcceptance: boolean; action: FindingAction; result: string | null; backlogNo: string | null; }
export interface Release { id: number; projectId: number; version: string; imageTag: string | null; deployedAt: string | null; opened: boolean; checked: boolean; acceptanceAck: boolean; releasedAt: string | null; } // imageTag が空なら B-039 より前の配布版
export interface Improvement { id: number; projectId: number; backlogNo: string; text: string; status: ImprovementStatus; planFull: string; planFixes: number; checked: boolean; next: ImprovementNext | null; releaseId: number | null; baseSha: string | null; }
// B-170 名前を付けた接続（いくつでも）。active はソフトウェアファウンドリが使う接続（1 つだけ。B-109）。作ったアプリの中で使う AI は持たない（B-028）
export interface AiSetting { id: number; name: string; provider: AiProvider; active: boolean; endpoint: string | null; model: string; models: string[] | null; apiVersion: string | null; apiFormat: AiFormat | null; useProxy: boolean; updatedBy: number; updatedAt: string; verifiedAt: string | null; verifyError: string | null; }

// ===== 画面に返す型（名称と計算で求める値を足したもの。〇〇View） =====
export type Phase = '0→1' | '1→10' | '10→100';
export interface Me { id: number; name: string; role: Role; mustChangePassword: boolean; aiReady: boolean; totp: 'setup' | 'verify' | null; } // aiReady: ソフトウェアファウンドリの設定の接続を確かめてある（BR-26。管理者のログインで接続設定を開く。B-082）。totp: 2 段階認証の登録（setup）かコード（verify）がまだ。済んでいれば null（BR-45。B-152）
export interface TotpSetup { qr: string; secret: string; } // B-152 qr: QR コードの画像（data URL）。secret: 手で入れる鍵（Base32）
export interface ProjectCard { id: number; folder: string; appName: string; phase: Phase; phaseLabel: string; step: Step; stepName: string; stepsDone: boolean[]; note: string; startedAt: string; updatedAt: string; archived: boolean; refs: ProjectRefs; }
export interface ProjectRefs { repoName: string | null; appUrl: string | null; appDataName: string | null; } // アーカイブ・削除のダイアログに出す名前（B-075）
export interface ProjectFileView extends ProjectFile { sheets: DataSheet[]; }
export interface ReleaseView extends Release { checkLabel: string; failingAcceptance: FindingView[]; url: string | null; } // url: 公開した URL（デプロイの後）
export interface ImprovementView extends Improvement { canChooseNext: boolean; }
export interface StepIntro { title: string; summary: string; flow: { name: string; text: string }[]; done: string; } // 文は docs/design-features.md の SC-02
export interface ProjectView extends Project {
  ownerName: string; phase: Phase; stepName: string; stageNames: string[]; stageShown: number; readOnly: boolean; runningJobId: number | null;
  canAdvance: boolean; guide: string; previewUrl: string | null; prototypeUrl: string | null; nextVersion: string; files: ProjectFileView[];
  historyCount: number; isImproving: boolean; currentImprovement: ImprovementView | null; currentRelease: ReleaseView | null; publishUrl: string; refs: ProjectRefs; // publishUrl: 公開する URL（BR-34。B-097）
  reviewDone: boolean; testDone: boolean; pendingCount: number; checkError: string[]; aiReady: boolean; // reviewDone: 「次へ」を押せる（指摘をすべて対処したか、一度でも修正ともう一度のレビューを終えた。BR-41）
  reviewPrevious: { round: number; total: number; fixed: number; left: number; skipped: number; added: number } | null; reviewLeft: Finding[]; // reviewPrevious: もう一度のレビューの前の回の結果（round: いまのレビューの何回目か。added: 新しく見つかった指摘。B-133）。reviewLeft: 残したまま「次へ」を押したレビューの指摘（BR-41。B-101）
  stageKey: 'review' | 'test' | 'release' | null; // 段階の画面（B-135。B-144 で 5. と 6. の番号はそろったが、1.〜4. と分けるために残す）
  intro: StepIntro; showIntro: boolean; // intro: いまのステップのはじめの説明。showIntro: 自動で出す（作った人で、まだ見せていない。BR-31。B-044）
  aiModels: string[]; // ヘッダの「モデル」の選択肢（使う接続のモデルの一覧。接続がなければ空。FR-128。B-174）
// 作ったアプリの生成 AI の接続を保存した（FR-141。B-194）
  appAiSaved: boolean;
}
export interface HistoryView extends HistoryEntry { phase: Phase; stepName: string; isLatest: boolean; }
export interface QuestionView extends Question { choices: string[]; } // choices は options の最後に「未決事項にする」を足したもの
export interface InterviewView { density: Density | null; densityCounts: Record<Density, number>; questions: QuestionView[]; answered: number; total: number; left: number; }
export interface ReviewItemView extends ReviewItem { full: string; group: number; } // group は 4. の段階（ファイル）の番号。5. は 0（B-184）
export interface ProposalView extends Proposal { title: string; }
export interface JobView extends Job {}
export interface JobRef { jobId: number; }
export interface JobEvent { id: number; jobId: number; level: 'line' | 'activity'; text: string; at: string; } // B-047
export type JobSummary = Pick<Job, 'id' | 'kind' | 'title' | 'status' | 'error' | 'startedAt' | 'finishedAt'> & { hasEvents: boolean }; // 処理の履歴の 1 行（B-047）
export interface PreviewView { url: string; }
export interface AppLogView { deployed: boolean; lines: { at: string; text: string }[]; } // 公開中のアプリのログ（古い順。B-060）
export interface FindingView extends Finding { editable: boolean; categoryName: string | null; firstRound: number; } // firstRound: いまのレビューで、その番号の指摘が初めて出た回（1 から。テストはいまの回 = 1。B-133）
export interface BacklogItem { no: string; text: string; }
export interface BacklogView { items: BacklogItem[]; pending: Improvement[]; }
export interface UsageCell { hours: number | null; inProgress: boolean; slow: boolean; }
export interface UsageRow { projectId: number; appName: string; projectName: string; ownerName: string; cells: UsageCell[]; firstReleasedOn: string | null; laterReleases: number; } // firstReleasedOn・laterReleases: 初版をリリースした日・6. からのリリースの回数（期間で切らない。CSV に出す。B-009）
export interface UsageView { from: string | null; to: string | null; releasedCount: number; projectCount: number; avgReleaseHours: number | null; slowestStep: string | null; continuedCount: number; rows: UsageRow[]; } // from・to: 数えた期間（B-009）
export interface AiSettingView extends AiSetting { hasKey: boolean; } // API キーの値は返さない
export interface ProxySetting { host: string; port: number; username: string | null; updatedBy: number; updatedAt: string; } // B-162。プロキシを通すかは接続ごとの useProxy（B-170）
export interface ProxySettingView extends ProxySetting { hasPassword: boolean; } // パスワードの値は返さない
// B-194
export type AppAiProvider = 'anthropic' | 'foundry';
// B-194 作ったアプリの生成 AI の接続（API キーの値は持たない）
export interface AppAiSetting { id: number; projectId: number; provider: AppAiProvider; endpoint: string | null; model: string; secretRef: string; updatedAt: string; }
// B-194 API キーの値は返さない
export interface AppAiSettingView { provider: AppAiProvider | null; endpoint: string | null; model: string | null; hasKey: boolean; updatedAt: string | null; }
// B-167 GitHub の設定。まだ保存していなければ updatedAt が null（使う・.env の Organization）。トークンの値は返さない
export interface GithubSettingView { enabled: boolean; org: string | null; hasToken: boolean; useProxy: boolean; updatedBy: number | null; updatedAt: string | null; problem: string | null; } // B-163 useProxy。B-166 problem: GitHub に接続できない理由（できれば null）
export interface UserView { id: number; loginId: string; name: string; role: Role; createdOn: string; status: '仮のパスワード' | '使用中' | '無効'; totp: boolean; projects: number; } // totp: 2 段階認証を登録済み（B-152）。projects: 作ったプロジェクトの数（B-002）
export interface UserCreated { user: UserView; temporaryPassword: string; }
export interface AiTestResult { ok: boolean; message: string; models?: string[]; model?: string; } // models: 接続できたときに取ったモデルの ID の一覧（Anthropic は Models API、Microsoft Foundry はデプロイ名の一覧。B-087・B-109・B-170）。model: 確かめたモデル（Microsoft Foundry はデプロイ。B-170・B-172）

// ===== 画面から送る型（〇〇Input） =====
export interface LoginInput { loginId: string; password: string; }
export interface PasswordInput { currentPassword: string; newPassword: string; }
export interface ProjectNameInput { folder: string; appName: string; auto?: { mode: boolean; inputs: AutoInputs | null }; } // auto: 実行モードと事前設定（B-058・B-097）
export interface StageInput { next: 'fix' | 'review' | 'test' | 'release'; } // fix: 5. の段階「動作確認」から「修正」へ（B-135）
export interface DensityInput { density: Density | null; }
export interface AnswerInput { questionId: number; choices: string[]; free: string; phase?: SpecPhase; } // choices は QuestionView.choices から選んだもの（BR-28）。phase は 4. で必須（B-183）
export interface DesignSystemInput { designSystem: DesignSystem | null; } // PUT /design-system は null で戻る（B-131）
export interface RepoFile { path: string; size: number; } // プロジェクトのリポジトリ（作業場所の HEAD）のファイル（FR-124。B-130）
export interface FixInput { text: string; }
export interface AppFeaturesInput { features: AppFeature[]; } // B-181
export interface FullTextInput { full: string; }
export interface CheckInput { checked: boolean; }
export interface ReviewPositionInput { index: number; } // 4. のいまの内容（0〜4。B-054・B-102）
export interface TestSelectionInput { tests: string[]; limited: boolean; }
export type TestCaseKind = 'acceptance' | 'smoke';
export interface TestCaseView { code: string; kind: TestCaseKind; text: string; } // 作業場所の docs/テストケース.json の 1 件（BR-38。B-090）
export type TestStatus = 'passed' | 'failed' | 'missing';
export interface TestResult { id: number; projectId: number; round: number; code: string; kind: TestCaseKind; text: string; status: TestStatus; why: string | null; listed: boolean; } // BR-37（B-103）
export interface TestResultView extends TestResult { finding: FindingView | null; } // 通らない・テストなしの行の対処（同じ番号の指摘）
export interface TraceRow { code: string; text: string; requirements: { id: string; text: string }[]; testCase: string | null; kind: TestCaseKind; status: TestStatus | 'notRun'; } // トレーサビリティマトリクスの 1 行（FR-123。B-103）。requirements の text: 要件の行の 2 列目（B-137）
export interface FindingActionsInput { kind: FindingKind; actions: { id: number; action: FindingAction }[]; }
export interface ReleaseCheckInput { checked?: boolean; acceptanceAck?: boolean; }
export interface ReleaseAckInput { reviewAck?: boolean; testAck?: boolean; } // BR-42（B-138）
export interface BacklogInput { text: string; }
export interface ImprovementInput { backlogNo: string; }
export interface ImprovementNextInput { next: string; }
// BR-33 元に戻せない操作と、権限・設定の操作は、ログインしている人のパスワードを入れ直す（B-056）
export interface ReauthInput { password: string; }
export interface UserUpdateInput extends ReauthInput { name?: string; role?: Role; disabled?: boolean; } // 送った項目だけ変える（B-002）
export interface TransferInput extends ReauthInput { toUserId: number; } // B-002
export interface RefineInput { text: string; } // 質問の趣旨（1,000 文字まで。B-004）
// B-162 host が空なら消す。useAuth が偽なら ID とパスワードを消す（B-165）。proxyPassword が空なら保存したものを使う
export interface ProxySettingInput extends ReauthInput { host?: string; port?: number | string; useAuth?: boolean; username?: string; proxyPassword?: string; }
// B-194 apiKey が空なら保存したものを使う
export interface AppAiSettingInput { provider?: AppAiProvider; endpoint?: string; apiKey?: string; model?: string; }
export interface GithubSettingInput extends ReauthInput { enabled?: boolean; org?: string; token?: string; useProxy?: boolean; } // B-167・B-163
export interface AiSettingInput extends ReauthInput { provider?: AiProvider; id?: number; name?: string; endpoint?: string; apiKey?: string; model?: string; apiVersion?: string; apiFormat?: AiFormat; deployments?: string; useProxy?: boolean; } // B-170 provider: 作るときと作る前の確かめで必須（直すときは保存したもの）。id: 直す前の確かめで、空の API キーに保存したものを使う。name: 保存で必須。apiVersion・deployments（コンマ区切り）は Microsoft Foundry だけ（B-159）
export interface UserInput extends ReauthInput { loginId: string; name: string; role: Role; }
// B-092 6. のレビューの対象と差分の範囲（BR-12）
export type ReviewTarget = 'code' | 'security';
export type ReviewRange = 'release' | 'improvement' | 'all';
export interface ReviewInput { kinds?: ReviewTarget[]; range?: ReviewRange; }
export interface ReleaseInput { version?: string; } // version: 6. だけ（BR-16。B-093）

// ===== 共通（エラーの本文） =====
export interface ApiErrorBody { error: string; details?: string[]; field?: 'password'; } // field: 誤りを出す入力欄（BR-33 のパスワードの入れ直し。B-056）

// ===== バックエンドの処理の記録（システム管理「コンソール」。FR-10） =====
export type ConsoleKind = 'info' | 'cmd' | 'ai' | 'http' | 'error';
export interface ConsoleLine { no: number; at: string; kind: ConsoleKind; text: string; projectId: number | null; appName: string | null; folder: string | null; } // projectId: その行を記録したプロジェクトの API・処理（B-139）。folder: プロジェクト名（タブで同じアプリ名を見分ける。B-140）
