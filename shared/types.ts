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
export type AiTarget = 'factory'; // B-028 作ったアプリの中で使う AI は持たない
export type AiProvider = 'foundry' | 'anthropic';
export type ImprovementStatus = 'plan' | 'built' | 'pending' | 'released';
export type ImprovementNext = 'review' | 'another';

export interface User { id: number; loginId: string; name: string; role: Role; mustChangePassword: boolean; createdOn: string; }
export interface Project {
  id: number; folder: string; appName: string; ownerId: number; startedAt: string;
  step: Step; stage: number; checked: boolean; density: Density | null; designSystem: DesignSystem | null;
  protoVersion: number; previewOpened: boolean; failingAcceptance: number; releasedVersion: string | null;
  publicName: string | null; publicPath: string | null; // 公開する URL の名前とパス（デプロイしたときに入り、デプロイで変えられる。BR-15・BR-34。B-039・B-061）
  previousPath: string | null; // 転送している前のパス（次に変えるまで。BR-15。B-061）
  reviewRound: number; testRound: number; repoUrl: string | null; updatedAt: string; archivedAt: string | null; introSeen: Step[];
  autoMode: boolean; autoInputs: AutoInputs | null; autoStatus: AutoStatus | null; autoReason: string | null; // 自動モード（FR-113・FR-114。B-058）
}
export type AutoStatus = 'running' | 'waiting' | 'stopping' | 'stopped' | 'done';
export interface AutoInputs { density: Density; designSystem: DesignSystem | null; publicName: string; publicPath: string; } // publicPath は既定のパスなら空文字
export interface ProjectFile { id: number; projectId: number; kind: FileKind; fileName: string; size: number; uploadedAt: string; }
export interface DataSheet { id: number; fileId: number; sheet: string; columns: string[]; rowCount: number; }
export interface Question { id: number; projectId: number; scene: 'interview' | 'specs'; no: number; category: string; text: string; options: string[]; answer: string | null; answeredAt: string | null; }
export interface HistoryEntry { id: number; projectId: number; at: string; step: Step; stage: number; text: string; commitSha: string; }
export interface StepTime { id: number; projectId: number; step: Step; improvementId: number | null; startedAt: string; endedAt: string | null; }
export interface ReviewItem { id: number; projectId: number; kind: ReviewKind; idx: number; title: string; path: string; summary: string; points: string[]; }
export interface ProposalChange { where: string; before: string; after: string; }
export interface Proposal { id: number; reviewItemId: number; ask: string; changes: ProposalChange[]; status: 'proposed' | 'applied' | 'rejected'; }
export interface JobLine { text: string; state: 'done' | 'now' | 'todo'; counts: boolean; file?: string; } // counts: 入ると処理数に 1 つ数える区切り（B-031・B-046）。file: AI がこのファイルを編集し始めたら進める行（B-053）
export interface JobResult { error?: string; proposal?: ProposalView; [key: string]: unknown; } // error: 処理は終わったが、フッターに出すエラー（MSG-E45。B-042）
export interface Job { id: number; projectId: number; kind: string; title: string; status: JobStatus; percent: number; count: number; lines: JobLine[]; result: JobResult | null; error: string | null; startedAt: string; finishedAt: string | null; activity: string | null; }
export interface Finding { id: number; projectId: number; round: number; kind: FindingKind; code: string; text: string; why: string; isAcceptance: boolean; action: FindingAction; result: string | null; backlogNo: string | null; }
export interface Release { id: number; projectId: number; version: string; imageTag: string | null; deployedAt: string | null; opened: boolean; checked: boolean; acceptanceAck: boolean; releasedAt: string | null; } // imageTag が空なら B-039 より前の配布版
export interface AppPath { id: number; path: string; projectId: number; createdBy: number; createdAt: string; } // 管理者が登録したアプリのパス（BR-35。B-039）
export interface Improvement { id: number; projectId: number; backlogNo: string; text: string; status: ImprovementStatus; planFull: string; planFixes: number; checked: boolean; next: ImprovementNext | null; releaseId: number | null; }
export interface AiSetting { target: AiTarget; provider: AiProvider; endpoint: string | null; model: string; updatedBy: number; updatedAt: string; verifiedAt: string | null; verifyError: string | null; }

// ===== 画面に返す型（名称と計算で求める値を足したもの。〇〇View） =====
export type Phase = '0→1' | '1→10' | '10→100';
export interface Me { id: number; name: string; role: Role; mustChangePassword: boolean; } // aiReady は ProjectView で返す（B-076）
export interface ProjectCard { id: number; folder: string; appName: string; phase: Phase; phaseLabel: string; step: Step; stepName: string; stepsDone: boolean[]; note: string; startedAt: string; updatedAt: string; archived: boolean; refs: ProjectRefs; }
export interface ProjectRefs { repoName: string | null; appUrl: string | null; appDataName: string | null; } // アーカイブ・削除のダイアログに出す名前（B-075）
export interface ProjectFileView extends ProjectFile { sheets: DataSheet[]; }
export interface ReleaseView extends Release { checkLabel: string; failingAcceptance: FindingView[]; url: string | null; } // url: 公開した URL（デプロイの後）
export interface PublishChoices { publicName: string; publicPath: string; appsBase: string; paths: string[]; deployed: boolean; } // リリースの段階の欄の既定値と、公開するパスの選択肢（FR-81）。publicPath はいまのパス（既定のパスなら空）、appsBase は既定のパスの前の部分（/factory/apps/）、paths はそのプロジェクトに登録されたパス、deployed はデプロイしたことがある（B-061）
export interface AppPathView extends AppPath { projectName: string; ownerName: string; inUse: boolean; forwarding: boolean; } // forwarding は前のパスとして転送している（B-061）
export interface ImprovementView extends Improvement { canChooseNext: boolean; }
export interface StepIntro { title: string; summary: string; flow: { name: string; text: string }[]; done: string; } // 文は docs/design-features.md の SC-02
export interface ProjectView extends Project {
  ownerName: string; phase: Phase; stepName: string; stageNames: string[]; readOnly: boolean; runningJobId: number | null;
  canAdvance: boolean; guide: string; previewUrl: string | null; prototypeUrl: string | null; nextVersion: string; files: ProjectFileView[];
  historyCount: number; isImproving: boolean; currentImprovement: ImprovementView | null; currentRelease: ReleaseView | null; publish: PublishChoices; refs: ProjectRefs;
  reviewDone: boolean; testDone: boolean; pendingCount: number; checkError: string[]; aiReady: boolean;
  intro: StepIntro; showIntro: boolean; // intro: いまのステップのはじめの説明。showIntro: 自動で出す（作った人で、まだ見せていない。BR-31。B-044）
}
export interface HistoryView extends HistoryEntry { phase: Phase; stepName: string; isLatest: boolean; }
export interface QuestionView extends Question { choices: string[]; } // choices は options の最後に「未決事項にする」を足したもの
export interface InterviewView { density: Density | null; densityCounts: Record<Density, number>; questions: QuestionView[]; answered: number; total: number; left: number; }
export interface ReviewItemView extends ReviewItem { full: string; }
export interface ProposalView extends Proposal { title: string; }
export interface JobView extends Job {}
export interface JobRef { jobId: number; }
export interface JobEvent { id: number; jobId: number; level: 'line' | 'activity'; text: string; at: string; } // B-047
export type JobSummary = Pick<Job, 'id' | 'kind' | 'title' | 'status' | 'error' | 'startedAt' | 'finishedAt'> & { hasEvents: boolean }; // 処理の履歴の 1 行（B-047）
export interface PreviewView { url: string; }
export interface AppLogView { deployed: boolean; lines: { at: string; text: string }[]; } // 公開中のアプリのログ（古い順。B-060）
export interface FindingView extends Finding { editable: boolean; categoryName: string | null; }
export interface BacklogItem { no: string; text: string; }
export interface BacklogView { items: BacklogItem[]; pending: Improvement[]; }
export interface UsageCell { hours: number | null; inProgress: boolean; slow: boolean; }
export interface UsageRow { projectId: number; appName: string; ownerName: string; cells: UsageCell[]; }
export interface UsageView { releasedCount: number; projectCount: number; avgReleaseHours: number | null; slowestStep: string | null; rows: UsageRow[]; }
export interface AiSettingView extends AiSetting { hasKey: boolean; } // API キーの値は返さない
// プロジェクトの生成 AI の接続（BR-38。B-076）
export type AiSource = 'factory' | 'own';
export interface ProjectAiSetting { projectId: number; source: AiSource; provider: AiProvider | null; endpoint: string | null; model: string | null; updatedBy: number; updatedAt: string; verifiedAt: string | null; verifyError: string | null; }
// 行がなければ source は null（未設定）。factory: ファクトリーの設定の生成 AI・モデル・状態。API キーの値は返さない
export interface ProjectAiSettingView { source: AiSource | null; provider: AiProvider | null; endpoint: string | null; model: string | null; hasKey: boolean; verifiedAt: string | null; verifyError: string | null; factory: { provider: AiProvider; model: string; verifiedAt: string | null; verifyError: string | null } | null; }
export interface UserView { id: number; loginId: string; name: string; role: Role; createdOn: string; status: '仮のパスワード' | '使用中'; }
export interface UserCreated { user: UserView; temporaryPassword: string; }
export interface AiTestResult { ok: boolean; message: string; }
export interface FixNeedsLayout { needsLayout: true; suggested: number[]; }

// ===== 画面から送る型（〇〇Input） =====
export interface LoginInput { loginId: string; password: string; }
export interface PasswordInput { currentPassword: string; newPassword: string; }
export interface ProjectNameInput { folder: string; appName: string; auto?: { mode: boolean; inputs: AutoInputs | null }; } // auto: 進め方と前もって入れる値（B-058）
export interface StageInput { next: 'review' | 'test' | 'release'; }
export interface DensityInput { density: Density | null; }
export interface AnswerInput { questionId: number; choices: string[]; free: string; } // choices は QuestionView.choices から選んだもの（BR-28）
export interface DesignSystemInput { designSystem: DesignSystem; }
export interface FixInput { text: string; layout?: string; }
export interface FullTextInput { full: string; }
export interface CheckInput { checked: boolean; }
export interface ReviewPositionInput { index: number; } // 4. のいまの内容（0〜3。B-054）
export interface TestSelectionInput { tests: string[]; limited: boolean; }
export interface FindingActionsInput { kind: FindingKind; actions: { id: number; action: FindingAction }[]; }
export interface ReleaseInput { publicName: string; publicPath: string; } // publicPath が空なら既定の /factory/apps/{publicName}
export interface ReleaseCheckInput { checked?: boolean; acceptanceAck?: boolean; }
export interface BacklogInput { text: string; }
export interface ImprovementInput { backlogNo: string; }
export interface ImprovementNextInput { next: string; }
// BR-33 元に戻せない操作と、権限・設定の操作は、ログインしている人のパスワードを入れ直す（B-056）
export interface ReauthInput { password: string; }
export interface AiSettingInput extends ReauthInput { provider: AiProvider; endpoint?: string; apiKey?: string; model?: string; }
export interface ProjectAiSettingInput extends ReauthInput { source: AiSource; provider?: AiProvider; endpoint?: string; apiKey?: string; model?: string; } // source が own のとき provider・model（Microsoft Foundry は endpoint）が要る。apiKey は保存済みなら空でよい
export interface UserInput extends ReauthInput { loginId: string; name: string; role: Role; }
export interface AppPathInput extends ReauthInput { path: string; projectId: number; }

// ===== 共通（エラーの本文） =====
export interface ApiErrorBody { error: string; details?: string[]; field?: 'password'; } // field: 誤りを出す入力欄（BR-33 のパスワードの入れ直し。B-056）

// ===== バックエンドの処理の記録（管理画面「コンソール」。FR-10） =====
export type ConsoleKind = 'info' | 'cmd' | 'ai' | 'http' | 'error';
export interface ConsoleLine { no: number; at: string; kind: ConsoleKind; text: string; }
