# データモデル設計

ファクトリーが持つデータの分け方は【推測】（根拠: 企画書 6. の「ファクトリーが持つデータ」【推測】。PRD 1.10.）。このファクトリーには、取り込む業務データはない（企画書 6.）。業務担当者が置く業務データとアプリ原案は、プロジェクトのファイルとして GitHub のリポジトリに置く。

## 4.1. 全体像

```mermaid
erDiagram
  USERS ||--o{ SESSIONS : "ログイン"
  USERS ||--o{ PROJECTS : "作る"
  PROJECTS ||--o{ PROJECT_FILES : "置く"
  PROJECT_FILES ||--o{ DATA_SHEETS : "シート"
  PROJECTS ||--o{ QUESTIONS : "聞く"
  PROJECTS ||--o{ HISTORY : "残す"
  PROJECTS ||--o{ STEP_TIMES : "測る"
  PROJECTS ||--o{ REVIEW_ITEMS : "確かめる"
  REVIEW_ITEMS ||--o{ PROPOSALS : "提案"
  PROJECTS ||--o{ JOBS : "AI の処理"
  PROJECTS ||--o{ FINDINGS : "指摘"
  PROJECTS ||--o{ RELEASES : "配る"
  PROJECTS ||--o{ IMPROVEMENTS : "改善"
  IMPROVEMENTS ||--o{ STEP_TIMES : "改善 1 件の時間"
  RELEASES ||--o{ IMPROVEMENTS : "まとめて出す"
  USERS ||--o{ AI_SETTINGS : "保存した人"
```

| データ | テーブル名 | 型名 | 区分 | アプリからの操作 | サンプルの件数 |
|---|---|---|---|---|---|
| 利用者 | `users` | `User` | マスタ | 読む・追加（管理者）・更新（パスワード） | 3 |
| セッション | `sessions` | — | トランザクション | 追加・削除 | 0 |
| プロジェクト | `projects` | `Project` | トランザクション | 読む・追加・更新 | 4 |
| プロジェクトのファイル | `project_files` | `ProjectFile` | トランザクション | 読む・追加 | 6 |
| 業務データのシート | `data_sheets` | `DataSheet` | トランザクション | 読む・追加 | 3 |
| 質問と答え | `questions` | `Question` | トランザクション | 読む・追加・更新 | 12 |
| 履歴 | `history` | `HistoryEntry` | トランザクション | 読む・追加 | 20 |
| ステップの時間 | `step_times` | `StepTime` | トランザクション | 読む・追加・更新 | 15 |
| 確かめる内容 | `review_items` | `ReviewItem` | トランザクション | 読む・追加・更新 | 7 |
| 修正内容の提案 | `proposals` | `Proposal` | トランザクション | 読む・追加・更新 | 0 |
| AI の処理 | `jobs` | `Job` | トランザクション | 読む・追加・更新 | 0 |
| 指摘 | `findings` | `Finding` | トランザクション | 読む・追加・更新 | 6 |
| 配布版 | `releases` | `Release` | トランザクション | 読む・追加・更新 | 2 |
| 改善 | `improvements` | `Improvement` | トランザクション | 読む・追加・更新 | 1 |
| AI サービスの設定 | `ai_settings` | `AiSetting` | マスタ | 読む・更新（管理者） | 2 |

- バックログは、プロジェクトのリポジトリの `docs/backlog.md`（1 項目 1 行 `- **B-XXX** …`）を正とし、テーブルには持たない。`backend/src/workspace.ts` が読み書きする（同じものを 2 か所に持たない）
- 企画書・プロトタイプ・要件定義書・設計書・コードの中身も、リポジトリを正とする。`review_items` は、確かめる内容のサマリと ✓ の状態だけを持ち、全文はリポジトリのファイルから読む
- サンプルの件数は、動作確認のサンプルデータ（`data/sample/seed.json`。企画書 6. の画面の例のデータ: 備品管理アプリ・問い合わせ管理アプリ・経費精算アプリ・勤怠集計アプリ）

### プロジェクトのリポジトリの構成

業務担当者がローカルに複製して、手順書のやり方で続けられるように、手順書と同じ構成にする。

```
（プロジェクト名）/
├── CLAUDE.md                       # 1→10 で作る（0→1 のあいだは 0→1 の指示）
├── data/業務データ/                 # 置いた業務データ（原本）
└── docs/
    ├── アプリ原案/                  # 置いたアプリ原案（原本）
    ├── プロトタイプ_企画書（アプリ名）.md
    ├── プロトタイプ_インタビュー記録.md
    ├── プロトタイプ_画面イメージ/index.html
    ├── 質疑の記録.md
    ├── PRD.md ほか 7 つ・backlog.md
    └── …                            # 1→10 からは backend/・frontend/ などのコード
```

## 4.2. データの項目の定義

- 「キー」の列は、`shared/types.ts` のプロパティ名。データベースの列名は、キーを snake_case にしたもの
- 型は、整数を `INTEGER`、文字列を `TEXT`、日付を `TEXT`（`YYYY-MM-DD`）、日時を `TEXT`（`YYYY-MM-DDTHH:mm:ss+09:00`）で持つ。真偽は `INTEGER`（0・1）

### 利用者（users）

| 列名 | キー | 型 | 必須 | 制約 | 例 |
|---|---|---|---|---|---|
| 利用者 ID | `id` | 整数 | 必須 | 主キー。最大値 + 1（BR-21） | 1 |
| ログイン ID | `loginId` | 文字列 | 必須 | 一意。半角英数字と `_ - . @`、3〜64 文字 | sato.misaki |
| 氏名 | `name` | 文字列 | 必須 | 50 文字まで | 佐藤 美咲 |
| 役割 | `role` | 文字列 | 必須 | `member`（業務担当者）・`admin`（管理者） | member |
| パスワードのハッシュ | `passwordHash` | 文字列 | 必須 | scrypt。API では返さない | — |
| 仮のパスワード | `mustChangePassword` | 真偽 | 必須 | 1 のあいだは変更しないと先に進めない | 0 |
| 登録した日 | `createdOn` | 日付 | 必須 | — | 2026-12-01 |

### セッション（sessions）

| 列名 | キー | 型 | 必須 | 制約 | 例 |
|---|---|---|---|---|---|
| トークン | `token` | 文字列 | 必須 | 主キー。乱数 32 バイトの 16 進 | — |
| 利用者 ID | `userId` | 整数 | 必須 | 外部キー → users | 1 |
| 期限 | `expiresAt` | 日時 | 必須 | 作った時から 8 時間【推測】（PRD 1.10.） | 2026-12-17T18:00:00+09:00 |

### プロジェクト（projects）

| 列名 | キー | 型 | 必須 | 制約 | 例 |
|---|---|---|---|---|---|
| プロジェクト ID | `id` | 整数 | 必須 | 主キー。最大値 + 1 | 1 |
| プロジェクト名 | `folder` | 文字列 | 任意（チェックの前は空でよい） | 半角英数字と `_`・`-`。空でなければ一意（BR-03） | equipment_inventory |
| アプリ名 | `appName` | 文字列 | 任意（同上） | `\ / : * ? " < > |` を含めない（BR-04） | 備品管理アプリ |
| 作った人 | `ownerId` | 整数 | 必須 | 外部キー → users | 1 |
| 始めた日 | `startedOn` | 日付 | 必須 | — | 2026-12-15 |
| いまのステップ | `step` | 整数 | 必須 | 1〜6 | 3 |
| いまの段階 | `stage` | 整数 | 必須 | 0 から。ステップごとの段階の番号（`docs/design-features.md` の SC-02） | 1 |
| チェック済み | `checked` | 真偽 | 必須 | 1. の「内容をチェックする ✓」が済んでいる（BR-05） | 1 |
| 密度 | `density` | 文字列 | 任意 | `min`・`std`・`full` | std |
| デザインシステム | `designSystem` | 文字列 | 任意 | `apple`・`material`・`digital`・`spindle` | spindle |
| プロトタイプの版 | `protoVersion` | 整数 | 必須 | 0 以上（0 はまだない） | 3 |
| プレビューを開いた | `previewOpened` | 真偽 | 必須 | 作ったり直したりすると 0 に戻す（BR-09） | 0 |
| 通らない受け入れ条件の数 | `failingAcceptance` | 整数 | 必須 | 0 以上（BR-13） | 0 |
| いまのレビューの回 | `reviewRound` | 整数 | 必須 | 0 以上。レビューの段階に入ると 0 に戻し、レビューを始めるたびに `findings.round` の最大 + 1 にする（いまの回の指摘だけを表に出すため） | 0 |
| いまのテストの回 | `testRound` | 整数 | 必須 | 0 以上。`reviewRound` と同じ | 0 |
| リリースした版 | `releasedVersion` | 文字列 | 任意 | `vN.N.N` | v1.0.0 |
| リポジトリの URL | `repoUrl` | 文字列 | 任意 | — | https://github.com/（組織）/equipment_inventory |
| 最後に直した日時 | `updatedAt` | 日時 | 必須 | — | 2026-12-17T10:20:00+09:00 |

### プロジェクトのファイル（project_files）・業務データのシート（data_sheets）

| 列名 | キー | 型 | 必須 | 制約 | 例 |
|---|---|---|---|---|---|
| ファイル ID | `id` | 整数 | 必須 | 主キー | 1 |
| プロジェクト ID | `projectId` | 整数 | 必須 | 外部キー → projects | 1 |
| 種類 | `kind` | 文字列 | 必須 | `draft`（アプリ原案）・`data`（業務データ） | data |
| ファイル名 | `fileName` | 文字列 | 必須 | プロジェクトと種類の中で一意（同じ名前は置き換える） | 備品管理データ_マスタ.xlsx |
| 大きさ | `size` | 整数 | 必須 | 1〜20,971,520（20 MB。BR-22） | 48213 |
| 置いた日時 | `uploadedAt` | 日時 | 必須 | — | 2026-12-15T09:12:00+09:00 |

| 列名 | キー | 型 | 必須 | 制約 | 例 |
|---|---|---|---|---|---|
| シート ID | `id` | 整数 | 必須 | 主キー | 1 |
| ファイル ID | `fileId` | 整数 | 必須 | 外部キー → project_files（ファイルを置き換えたら消す） | 1 |
| シート | `sheet` | 文字列 | 必須 | CSV はファイル名 | 備品 |
| 列の名前 | `columns` | 文字列 | 必須 | JSON の文字列の配列 | ["備品コード","備品名","カテゴリ","保管場所"] |
| 行の数 | `rowCount` | 整数 | 必須 | 0 以上（見出しを除く） | 120 |

### 質問と答え（questions）

| 列名 | キー | 型 | 必須 | 制約 | 例 |
|---|---|---|---|---|---|
| 質問 ID | `id` | 整数 | 必須 | 主キー | 1 |
| プロジェクト ID | `projectId` | 整数 | 必須 | 外部キー → projects | 1 |
| 場面 | `scene` | 文字列 | 必須 | `interview`（2.）・`specs`（4.。10 問まで） | interview |
| 番号 | `no` | 整数 | 必須 | 1 から。プロジェクトと場面の中で一意 | 1 |
| カテゴリー | `category` | 文字列 | 必須 | 業務の流れ・業務ルール・初版の範囲・使う人と場面 | 業務の流れ |
| 質問 | `text` | 文字列 | 必須 | — | 貸し出しの期限を過ぎたとき、誰に知らせますか？ |
| 選択肢 | `options` | 文字列 | 必須 | JSON の文字列の配列（「未決事項にする」は画面が足さず、バックエンドが最後に足して返す） | ["借りた人","総務課の担当者","両方"] |
| 答え | `answer` | 文字列 | 任意 | 空のあいだは答えていない | 両方 |
| 答えた日時 | `answeredAt` | 日時 | 任意 | — | 2026-12-15T10:02:00+09:00 |

### 履歴（history）

| 列名 | キー | 型 | 必須 | 制約 | 例 |
|---|---|---|---|---|---|
| 履歴 ID | `id` | 整数 | 必須 | 主キー | 31 |
| プロジェクト ID | `projectId` | 整数 | 必須 | 外部キー → projects | 1 |
| 日時 | `at` | 日時 | 必須 | — | 2026-12-17T10:20:00+09:00 |
| ステップ | `step` | 整数 | 必須 | 1〜6（フェーズはここから求める） | 3 |
| 段階 | `stage` | 整数 | 必須 | 0 から | 1 |
| 内容 | `text` | 文字列 | 必須 | — | プロトタイプの版 3（期限切れを借りる人ごとに並べる） |
| コミット | `commitSha` | 文字列 | 必須 | リポジトリのコミット。戻すときに使う | 9f2c1ab |
| 戻すときのプロジェクトの状態 | `snapshot` | 文字列 | 必須 | JSON（`projects` の step・stage・checked・density・designSystem・protoVersion・previewOpened・failingAcceptance・releasedVersion・reviewRound・testRound。BR-18） | — |

### ステップの時間（step_times）

| 列名 | キー | 型 | 必須 | 制約 | 例 |
|---|---|---|---|---|---|
| ID | `id` | 整数 | 必須 | 主キー | 1 |
| プロジェクト ID | `projectId` | 整数 | 必須 | 外部キー → projects | 1 |
| ステップ | `step` | 整数 | 必須 | 1〜6 | 2 |
| 改善 ID | `improvementId` | 整数 | 任意 | 外部キー → improvements（6. だけ） | — |
| 始め | `startedAt` | 日時 | 必須 | — | 2026-12-15T09:30:00+09:00 |
| 終わり | `endedAt` | 日時 | 任意 | 始めより後（BR-25）。空は進行中 | 2026-12-15T10:54:00+09:00 |

### 確かめる内容（review_items）・修正内容の提案（proposals）

| 列名 | キー | 型 | 必須 | 制約 | 例 |
|---|---|---|---|---|---|
| ID | `id` | 整数 | 必須 | 主キー | 1 |
| プロジェクト ID | `projectId` | 整数 | 必須 | 外部キー → projects | 1 |
| 種類 | `kind` | 文字列 | 必須 | `specs`（4.）・`plan`（5. の実装計画） | specs |
| 順番 | `idx` | 整数 | 必須 | 0 から。プロジェクト・種類の中で一意 | 1 |
| 名前 | `title` | 文字列 | 必須 | 業務ルール・機能要件・受け入れ条件・未決事項・【推測】／作る機能・作らないもの・未決事項の扱い | 機能要件 |
| ファイル | `path` | 文字列 | 必須 | 全文を持つリポジトリのファイル（と見出し） | docs/PRD.md#1.6. |
| サマリ | `summary` | 文字列 | 必須 | まとめの文 | 初版で作る機能は 4 つです… |
| 確かめる点 | `points` | 文字列 | 必須 | JSON の文字列の配列 | ["備品を貸し出す", "…"] |
| 内容を確認 | `checked` | 真偽 | 必須 | BR-07 | 0 |

| 列名 | キー | 型 | 必須 | 制約 | 例 |
|---|---|---|---|---|---|
| 提案 ID | `id` | 整数 | 必須 | 主キー | 1 |
| 内容 ID | `reviewItemId` | 整数 | 必須 | 外部キー → review_items | 1 |
| 頼んだこと | `ask` | 文字列 | 必須 | — | 返却予定日の初期値は 7 日後にしてほしい |
| 直す箇所 | `changes` | 文字列 | 必須 | JSON の配列（場所・Before・After） | — |
| 状態 | `status` | 文字列 | 必須 | `proposed`・`applied`・`rejected` | proposed |

### AI の処理（jobs）

| 列名 | キー | 型 | 必須 | 制約 | 例 |
|---|---|---|---|---|---|
| 処理 ID | `id` | 整数 | 必須 | 主キー | 12 |
| プロジェクト ID | `projectId` | 整数 | 必須 | 外部キー → projects | 1 |
| 種類 | `kind` | 文字列 | 必須 | `check`・`questions`・`proposal`・`prototype`・`specs`・`plan`・`build`・`previewFix`・`review`・`test`・`fix`・`release`・`improvePlan`・`improveBuild` | build |
| 題 | `title` | 文字列 | 必須 | 処理中のモーダルのタイトル | AI がアプリを作っています |
| 状態 | `status` | 文字列 | 必須 | `running`・`done`・`failed`。1 プロジェクトで `running` は 1 つだけ（BR-19） | running |
| 進み具合 | `percent` | 整数 | 必須 | 0〜100 | 43 |
| 作業の内容 | `lines` | 文字列 | 必須 | JSON の配列（文・状態） | — |
| 結果 | `result` | 文字列 | 任意 | JSON | — |
| 誤り | `error` | 文字列 | 任意 | `failed` のときの理由 | — |
| 始め・終わり | `startedAt`・`finishedAt` | 日時 | 必須・任意 | — | — |

### 指摘（findings）

| 列名 | キー | 型 | 必須 | 制約 | 例 |
|---|---|---|---|---|---|
| 指摘 ID | `id` | 整数 | 必須 | 主キー | 1 |
| プロジェクト ID | `projectId` | 整数 | 必須 | 外部キー → projects | 1 |
| 回 | `round` | 整数 | 必須 | レビュー・テストをするたびに 1 つ上げる | 1 |
| 種類 | `kind` | 文字列 | 必須 | `review`・`test` | test |
| 番号 | `code` | 文字列 | 必須 | SR-1・CR-2・ST-1、作ったアプリの受け入れ条件の番号（AC-NN）など | 作ったアプリの AC-NN |
| 内容 | `text` | 文字列 | 必須 | — | 返却日が貸出日より前でも登録できてしまう |
| 理由 | `why` | 文字列 | 必須 | — | 受け入れ条件が通らない |
| 受け入れ条件 | `isAcceptance` | 真偽 | 必須 | 1 なら対処は `fix` のまま（BR-11） | 1 |
| 対処 | `action` | 文字列 | 必須 | `fix`（修正）・`skip`（修正しない）。はじめは `fix` | fix |
| 結果 | `result` | 文字列 | 任意 | 直しました・修正しないことにしました（バックログに記録しました）・直せませんでした | 直しました |
| 記録した B 番号 | `backlogNo` | 文字列 | 任意 | `skip` のとき | B-004 |

### 配布版（releases）

| 列名 | キー | 型 | 必須 | 制約 | 例 |
|---|---|---|---|---|---|
| 配布版 ID | `id` | 整数 | 必須 | 主キー | 1 |
| プロジェクト ID | `projectId` | 整数 | 必須 | 外部キー → projects | 1 |
| 版の番号 | `version` | 文字列 | 必須 | `vN.N.N`。プロジェクトの中で一意（BR-16） | v1.0.0 |
| リリースする先 | `target` | 文字列 | 必須 | `windows`（`aws` は B-007） | windows |
| アプリの表示名・置き場・証明書・インストール先 | `displayName`・`bucket`・`certificate`・`installDir` | 文字列 | 必須・必須・任意・必須 | 作った後は変えない（BR-15） | 備品管理アプリ・factory-release・—・%LOCALAPPDATA%\Programs |
| ファイル | `s3Key` | 文字列 | 任意 | 作った後に入る | releases/equipment_inventory/v1.0.0.exe |
| ダウンロードした | `downloaded` | 真偽 | 必須 | — | 1 |
| 確かめた | `checked` | 真偽 | 必須 | ダウンロードの後だけ 1（BR-15） | 1 |
| 通らない受け入れ条件を確かめた | `acceptanceAck` | 真偽 | 必須 | BR-13 | 0 |
| リリースした日時 | `releasedAt` | 日時 | 任意 | — | 2026-12-17T15:00:00+09:00 |

### 改善（improvements）

| 列名 | キー | 型 | 必須 | 制約 | 例 |
|---|---|---|---|---|---|
| 改善 ID | `id` | 整数 | 必須 | 主キー | 1 |
| プロジェクト ID | `projectId` | 整数 | 必須 | 外部キー → projects | 4 |
| B 番号 | `backlogNo` | 文字列 | 必須 | `B-NNN` | B-001 |
| 項目 | `text` | 文字列 | 必須 | 選んだときのバックログの 1 行 | 打刻の修正を申請できるようにする |
| 状態 | `status` | 文字列 | 必須 | `plan`（計画を承認する）・`built`（作って確かめる）・`pending`（リリース待ち）・`released` | built |
| 計画の全文 | `planFull` | 文字列 | 必須 | — | — |
| 計画を直した回数 | `planFixes` | 整数 | 必須 | 0 以上 | 1 |
| プレビューで動きを確かめた | `checked` | 真偽 | 必須 | 開いた後だけ 1（BR-14） | 0 |
| 次に進む段階 | `next` | 文字列 | 任意 | `review`・`another`（次の修正に取り組む）。`checked` が 0 なら空（BR-12・BR-14） | review |
| 配布版 ID | `releaseId` | 整数 | 任意 | 外部キー → releases（まとめて出した版） | — |

### AI サービスの設定（ai_settings）

| 列名 | キー | 型 | 必須 | 制約 | 例 |
|---|---|---|---|---|---|
| 対象 | `target` | 文字列 | 必須 | 主キー。`factory`（ファクトリーが使う AI）・`app`（作ったアプリの中で使う AI） | factory |
| 生成 AI | `provider` | 文字列 | 必須 | `aoai`・`anthropic` | anthropic |
| エンドポイント | `endpoint` | 文字列 | AOAI のとき必須 | `https://` で始まる | https://contoso.openai.azure.com/ |
| デプロイ名 | `deployment` | 文字列 | AOAI のとき必須 | — | gpt-factory |
| API バージョン | `apiVersion` | 文字列 | AOAI のとき必須 | — | 2025-04-01-preview |
| モデル | `model` | 文字列 | Anthropic のとき必須 | claude-opus-5-5・claude-sonnet-5-5・claude-haiku-5-5 | claude-opus-5-5 |
| API キーの置き場 | `secretRef` | 文字列 | 必須 | Secrets Manager の名前。API キーの値はデータベースに持たない | factory/ai/factory |
| 保存した人・日時 | `updatedBy`・`updatedAt` | 整数・日時 | 必須 | 外部キー → users | 2・2026-12-01T09:00:00+09:00 |

### テーブルの作成

```sql
PRAGMA foreign_keys = ON;

CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  login_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 50),
  role TEXT NOT NULL CHECK (role IN ('member', 'admin')),
  password_hash TEXT NOT NULL,
  must_change_password INTEGER NOT NULL DEFAULT 1 CHECK (must_change_password IN (0, 1)),
  created_on TEXT NOT NULL
);

CREATE TABLE sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL
);

CREATE TABLE projects (
  id INTEGER PRIMARY KEY,
  folder TEXT NOT NULL DEFAULT '' CHECK (folder = '' OR folder GLOB '[A-Za-z0-9_-]*' AND folder NOT GLOB '*[^A-Za-z0-9_-]*'),
  app_name TEXT NOT NULL DEFAULT '',
  owner_id INTEGER NOT NULL REFERENCES users(id),
  started_on TEXT NOT NULL,
  step INTEGER NOT NULL DEFAULT 1 CHECK (step BETWEEN 1 AND 6),
  stage INTEGER NOT NULL DEFAULT 0 CHECK (stage >= 0),
  checked INTEGER NOT NULL DEFAULT 0 CHECK (checked IN (0, 1)),
  density TEXT CHECK (density IN ('min', 'std', 'full')),
  design_system TEXT CHECK (design_system IN ('apple', 'material', 'digital', 'spindle')),
  proto_version INTEGER NOT NULL DEFAULT 0 CHECK (proto_version >= 0),
  preview_opened INTEGER NOT NULL DEFAULT 0 CHECK (preview_opened IN (0, 1)),
  failing_acceptance INTEGER NOT NULL DEFAULT 0 CHECK (failing_acceptance >= 0),
  released_version TEXT,
  review_round INTEGER NOT NULL DEFAULT 0,
  test_round INTEGER NOT NULL DEFAULT 0,
  repo_url TEXT,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX projects_folder ON projects(folder) WHERE folder <> '';

CREATE TABLE project_files (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  kind TEXT NOT NULL CHECK (kind IN ('draft', 'data')),
  file_name TEXT NOT NULL,
  size INTEGER NOT NULL CHECK (size BETWEEN 1 AND 20971520),
  uploaded_at TEXT NOT NULL,
  UNIQUE (project_id, kind, file_name)
);

CREATE TABLE data_sheets (
  id INTEGER PRIMARY KEY,
  file_id INTEGER NOT NULL REFERENCES project_files(id) ON DELETE CASCADE,
  sheet TEXT NOT NULL,
  columns TEXT NOT NULL,
  row_count INTEGER NOT NULL CHECK (row_count >= 0)
);

CREATE TABLE questions (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  scene TEXT NOT NULL CHECK (scene IN ('interview', 'specs')),
  no INTEGER NOT NULL CHECK (no >= 1),
  category TEXT NOT NULL,
  text TEXT NOT NULL,
  options TEXT NOT NULL,
  answer TEXT,
  answered_at TEXT,
  UNIQUE (project_id, scene, no)
);

CREATE TABLE history (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  at TEXT NOT NULL,
  step INTEGER NOT NULL CHECK (step BETWEEN 1 AND 6),
  stage INTEGER NOT NULL CHECK (stage >= 0),
  text TEXT NOT NULL,
  commit_sha TEXT NOT NULL,
  snapshot TEXT NOT NULL
);
CREATE INDEX history_project_at ON history(project_id, at DESC);

CREATE TABLE improvements (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  backlog_no TEXT NOT NULL CHECK (backlog_no GLOB 'B-[0-9][0-9][0-9]*'),
  text TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('plan', 'built', 'pending', 'released')),
  plan_full TEXT NOT NULL DEFAULT '',
  plan_fixes INTEGER NOT NULL DEFAULT 0 CHECK (plan_fixes >= 0),
  checked INTEGER NOT NULL DEFAULT 0 CHECK (checked IN (0, 1)),
  next TEXT CHECK (next IN ('review', 'another')),
  release_id INTEGER REFERENCES releases(id),
  CHECK (checked = 1 OR next IS NULL)
);

CREATE TABLE step_times (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  step INTEGER NOT NULL CHECK (step BETWEEN 1 AND 6),
  improvement_id INTEGER REFERENCES improvements(id),
  started_at TEXT NOT NULL,
  ended_at TEXT CHECK (ended_at IS NULL OR ended_at > started_at)
);

CREATE TABLE review_items (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  kind TEXT NOT NULL CHECK (kind IN ('specs', 'plan')),
  idx INTEGER NOT NULL CHECK (idx >= 0),
  title TEXT NOT NULL,
  path TEXT NOT NULL,
  summary TEXT NOT NULL,
  points TEXT NOT NULL,
  checked INTEGER NOT NULL DEFAULT 0 CHECK (checked IN (0, 1)),
  UNIQUE (project_id, kind, idx)
);

CREATE TABLE proposals (
  id INTEGER PRIMARY KEY,
  review_item_id INTEGER NOT NULL REFERENCES review_items(id),
  ask TEXT NOT NULL,
  changes TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('proposed', 'applied', 'rejected'))
);

CREATE TABLE jobs (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'done', 'failed')),
  percent INTEGER NOT NULL DEFAULT 0 CHECK (percent BETWEEN 0 AND 100),
  lines TEXT NOT NULL DEFAULT '[]',
  result TEXT,
  error TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE UNIQUE INDEX jobs_one_running ON jobs(project_id) WHERE status = 'running';

CREATE TABLE findings (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  round INTEGER NOT NULL CHECK (round >= 1),
  kind TEXT NOT NULL CHECK (kind IN ('review', 'test')),
  code TEXT NOT NULL,
  text TEXT NOT NULL,
  why TEXT NOT NULL,
  is_acceptance INTEGER NOT NULL DEFAULT 0 CHECK (is_acceptance IN (0, 1)),
  action TEXT NOT NULL DEFAULT 'fix' CHECK (action IN ('fix', 'skip')),
  result TEXT,
  backlog_no TEXT,
  CHECK (is_acceptance = 0 OR action = 'fix')
);

CREATE TABLE releases (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  version TEXT NOT NULL CHECK (version GLOB 'v[0-9]*.[0-9]*.[0-9]*'),
  target TEXT NOT NULL CHECK (target IN ('windows')),
  display_name TEXT NOT NULL,
  bucket TEXT NOT NULL,
  certificate TEXT,
  install_dir TEXT NOT NULL,
  s3_key TEXT,
  downloaded INTEGER NOT NULL DEFAULT 0 CHECK (downloaded IN (0, 1)),
  checked INTEGER NOT NULL DEFAULT 0 CHECK (checked IN (0, 1)),
  acceptance_ack INTEGER NOT NULL DEFAULT 0 CHECK (acceptance_ack IN (0, 1)),
  released_at TEXT,
  UNIQUE (project_id, version),
  CHECK (checked = 0 OR downloaded = 1)
);

CREATE TABLE ai_settings (
  target TEXT PRIMARY KEY CHECK (target IN ('factory', 'app')),
  provider TEXT NOT NULL CHECK (provider IN ('aoai', 'anthropic')),
  endpoint TEXT,
  deployment TEXT,
  api_version TEXT,
  model TEXT,
  secret_ref TEXT NOT NULL,
  updated_by INTEGER NOT NULL REFERENCES users(id),
  updated_at TEXT NOT NULL,
  CHECK (provider <> 'aoai' OR (endpoint LIKE 'https://%' AND deployment IS NOT NULL AND api_version IS NOT NULL)),
  CHECK (provider <> 'anthropic' OR model IS NOT NULL)
);
```

`improvements` は `releases` を参照するので、実際の作成の順は `releases` を先にする（上は読みやすさの順）。

## 4.3. 型定義（shared/types.ts）

フロントエンドとバックエンドの両方がこのファイルを `import type` で読む。型だけを置き、実行するコードは置かない。

```typescript
// ===== 保存するデータの 1 件に対応する型（キーは 4.2. の「キー」） =====
export type Role = 'member' | 'admin';
export type Step = 1 | 2 | 3 | 4 | 5 | 6;
export type Density = 'min' | 'std' | 'full';
export type DesignSystem = 'apple' | 'material' | 'digital' | 'spindle';
export type FileKind = 'draft' | 'data';
export type ReviewKind = 'specs' | 'plan';
export type FindingKind = 'review' | 'test';
export type FindingAction = 'fix' | 'skip';
export type JobStatus = 'running' | 'done' | 'failed';
export type AiTarget = 'factory' | 'app';
export type AiProvider = 'aoai' | 'anthropic';
export type ImprovementStatus = 'plan' | 'built' | 'pending' | 'released';
export type ImprovementNext = 'review' | 'another';

export interface User { id: number; loginId: string; name: string; role: Role; mustChangePassword: boolean; createdOn: string; }
export interface Project {
  id: number; folder: string; appName: string; ownerId: number; startedOn: string;
  step: Step; stage: number; checked: boolean; density: Density | null; designSystem: DesignSystem | null;
  protoVersion: number; previewOpened: boolean; failingAcceptance: number; releasedVersion: string | null;
  repoUrl: string | null; updatedAt: string;
}
export interface ProjectFile { id: number; projectId: number; kind: FileKind; fileName: string; size: number; uploadedAt: string; }
export interface DataSheet { id: number; fileId: number; sheet: string; columns: string[]; rowCount: number; }
export interface Question { id: number; projectId: number; scene: 'interview' | 'specs'; no: number; category: string; text: string; options: string[]; answer: string | null; answeredAt: string | null; }
export interface HistoryEntry { id: number; projectId: number; at: string; step: Step; stage: number; text: string; commitSha: string; }
export interface StepTime { id: number; projectId: number; step: Step; improvementId: number | null; startedAt: string; endedAt: string | null; }
export interface ReviewItem { id: number; projectId: number; kind: ReviewKind; idx: number; title: string; path: string; summary: string; points: string[]; checked: boolean; }
export interface Proposal { id: number; reviewItemId: number; ask: string; changes: ProposalChange[]; status: 'proposed' | 'applied' | 'rejected'; }
export interface ProposalChange { where: string; before: string; after: string; }
export interface Job { id: number; projectId: number; kind: string; title: string; status: JobStatus; percent: number; lines: JobLine[]; error: string | null; startedAt: string; finishedAt: string | null; }
export interface JobLine { text: string; state: 'done' | 'now' | 'todo'; }
export interface Finding { id: number; projectId: number; round: number; kind: FindingKind; code: string; text: string; why: string; isAcceptance: boolean; action: FindingAction; result: string | null; backlogNo: string | null; }
export interface Release { id: number; projectId: number; version: string; target: 'windows'; displayName: string; bucket: string; certificate: string | null; installDir: string; s3Key: string | null; downloaded: boolean; checked: boolean; acceptanceAck: boolean; releasedAt: string | null; }
export interface Improvement { id: number; projectId: number; backlogNo: string; text: string; status: ImprovementStatus; planFull: string; planFixes: number; checked: boolean; next: ImprovementNext | null; releaseId: number | null; }
export interface AiSetting { target: AiTarget; provider: AiProvider; endpoint: string | null; deployment: string | null; apiVersion: string | null; model: string | null; updatedBy: number; updatedAt: string; }

// ===== 画面に返す型（名称と計算で求める値を足したもの。〇〇View） =====
export interface Me { id: number; name: string; role: Role; mustChangePassword: boolean; today: string; }
export interface ProjectCard { id: number; folder: string; appName: string; phase: Phase; phaseLabel: string; step: Step; stepName: string; stepsDone: boolean[]; note: string; startedOn: string; }
export type Phase = '0→1' | '1→10' | '10→100';
export interface ProjectView extends Project { ownerName: string; phase: Phase; stepName: string; stageNames: string[]; readOnly: boolean; runningJobId: number | null; canAdvance: boolean; guide: string; previewUrl: string | null; nextVersion: string; files: ProjectFileView[]; }
export interface ProjectFileView extends ProjectFile { sheets: DataSheet[]; }
export interface HistoryView extends HistoryEntry { phase: Phase; stepName: string; isLatest: boolean; }
export interface InterviewView { density: Density | null; densityCounts: Record<Density, number>; questions: QuestionView[]; answered: number; total: number; left: number; }
export interface QuestionView extends Question { choices: string[]; } // choices は options の最後に「未決事項にする」を足したもの
export interface ReviewItemView extends ReviewItem { full: string; locked: boolean; }
export interface ProposalView extends Proposal { title: string; }
export interface JobView extends Job {}
export interface JobRef { jobId: number; }
export interface PreviewView { url: string; }
export interface FindingView extends Finding { editable: boolean; }
export interface ReleaseView extends Release { checkLabel: string; failingAcceptance: FindingView[]; locked: boolean; }
export interface BacklogItem { no: string; text: string; }
export interface BacklogView { items: BacklogItem[]; pending: Improvement[]; }
export interface ImprovementView extends Improvement { canChooseNext: boolean; }
export interface UsageView { releasedCount: number; projectCount: number; avgReleaseHours: number | null; slowestStep: string | null; rows: UsageRow[]; }
export interface UsageRow { projectId: number; appName: string; ownerName: string; cells: UsageCell[]; }
export interface UsageCell { hours: number | null; inProgress: boolean; slow: boolean; }
export interface AiSettingView extends AiSetting { hasKey: boolean; } // API キーの値は返さない
export interface UserView extends Omit<User, 'mustChangePassword'> { status: '仮のパスワード' | '使用中'; }
export interface UserCreated { user: UserView; temporaryPassword: string; }
export interface AiTestResult { ok: boolean; message: string; }

// ===== 画面から送る型（〇〇Input） =====
export interface LoginInput { loginId: string; password: string; }
export interface PasswordInput { currentPassword: string; newPassword: string; }
export interface ProjectNameInput { folder: string; appName: string; }
export interface StageInput { next: 'review' | 'test' | 'release'; }
export interface DensityInput { density: Density | null; }
export interface AnswerInput { questionId: number; answer: string; }
export interface DesignSystemInput { designSystem: DesignSystem; }
export interface FixInput { text: string; layout?: string; }
export interface FullTextInput { full: string; }
export interface CheckInput { checked: boolean; }
export interface TestSelectionInput { tests: string[]; limited: boolean; }
export interface FindingActionsInput { kind: FindingKind; actions: { id: number; action: FindingAction }[]; }
export interface ReleaseInput { target: 'windows'; displayName: string; bucket: string; certificate: string | null; installDir: string; }
export interface ReleaseCheckInput { checked?: boolean; acceptanceAck?: boolean; }
export interface BacklogInput { text: string; }
export interface ImprovementInput { backlogNo: string; }
export interface ImprovementNextInput { next: ImprovementNext; }
export interface AiSettingInput { provider: AiProvider; endpoint?: string; apiKey?: string; deployment?: string; apiVersion?: string; model?: string; }
export interface UserInput { loginId: string; name: string; role: Role; }

// ===== 共通（エラーの本文） =====
export interface ApiErrorBody { error: string; details?: string[]; }
```

## 4.4. 取り込みと書き出しの規則

このファクトリーは、いまの業務のデータを取り込まない。業務担当者が置くファイルは、次の順に確かめ、問題はまとめて返し、1 件でもあれば何も置かない。

1. 形式: 拡張子（アプリ原案は .docx・.pdf・.md、業務データは .xlsx・.csv）と大きさ（20 MB まで）。違えば 400（MSG-E11）・413（MSG-E12）
2. 読めるか: Excel はシートごとに 1 行目を列の名前、2 行目からを行として数える。CSV は UTF-8（BOM 付きでもよい）か Shift_JIS として読む。読めなければ 400（MSG-E13）。アプリ原案は、AI に渡す文字を取り出せるか（.docx・.pdf）を確かめる
3. 名前の重複: 同じ種類で同じファイル名なら置き換える（前のファイルは履歴から戻せる）

書き出し: ファクトリーの書き出しは、プロジェクトのリポジトリ（GitHub）と、配布版（S3）の 2 つ。リポジトリには、直すたびにコミットして push する。業務担当者は、リポジトリを複製すればローカルで続けられる。

データベースのバックアップと戻し方・引き継ぎ:

- 毎日 1 回、`better-sqlite3` の `backup()` で `data/backup/app-YYYY-MM-DD.db` を作り、S3 に送る。S3 には 30 日分残す【推測】（PRD 1.10.）。アプリからバックアップを削除しない（S3 のライフサイクルで消す）
- 戻すときは、ファクトリーを止めて、S3 のバックアップを `data/app.db` に置き換えてから起動する。プロジェクトのファイルは GitHub にあるので、作業場所は起動のときにリポジトリから複製し直す
- 業務担当者が異動・退職したときは、プロジェクトのリポジトリを引き継ぐ（企画書 6.）。ファクトリーの中で作った人を変える機能は作らない（B-002 の利用者の管理で扱う）
- 採らなかった方法: プロジェクトのファイルをデータベースに入れる … 引き継ぎとローカルでの開発に GitHub を使う（企画書 6.）ので、ファイルは 1 か所（リポジトリ）にする

### 日付の扱い

- アプリの中とデータベースでは、日付を `YYYY-MM-DD` の文字列で扱う
- `Date` の `toISOString()` で日付の文字列を作らない。日本時間の日付が UTC に直されて 1 日前になる。年・月・日（`getFullYear()` / `getMonth()` / `getDate()`）から作る
- 「今日」は、バックエンドの PC の日付（日本時間）から同じ方法で求める。期限などの判定もバックエンドで行う。サーバーのタイムゾーンは `Asia/Tokyo` にする
- 日時は、同じく日本時間の `YYYY-MM-DDTHH:mm:ss+09:00` で持ち、画面には `YYYY-MM-DD HH:mm` で出す

### 計算で求める値（データには持たない）

| 値 | 求め方 | 使う場所 |
|---|---|---|
| フェーズ（`phase`） | `step` が 1〜3 なら 0→1、4・5 なら 1→10、6 なら 10→100 | SC-01・SC-02・SC-12・SC-13 |
| フェーズのラベル（`phaseLabel`） | 「0→1 プロトタイピング」「1→10 初版を作る」「10→100 改善を続ける」 | SC-01 |
| 終えたステップ（`stepsDone`） | `step` より小さいステップは完了 | SC-01・SC-02 |
| 密度ごとの質問の数（`densityCounts`） | 1. のチェックで AI が見積もった、分からない項目の数から求める（最小 ≤ 標準 ≤ しっかり） | SC-04 |
| 残りの質問の数（`left`） | 質問の数 − 答えた数 | SC-04 |
| 次に押せるか（`canAdvance`） | BR-05・BR-06 の終わりの条件（1. はチェック済み、2. はすべて答えた、3. は版が 1 以上、4. は 4 つすべて ✓、5.・6. はリリースの段階で `checked` の配布版があり、通らない受け入れ条件があれば `acceptanceAck`） | SC-02 |
| 読むだけ（`readOnly`） | 開いた人が作った人でなく、管理者のとき | SC-02 |
| 次の版の番号（`nextVersion`） | 初めては v1.0.0。それ以降は、最後の版の 2 けた目を 1 つ上げ、3 けた目を 0 にする（BR-16） | SC-10 |
| ステップの時間（`hours`） | プロジェクト・ステップごとの `endedAt − startedAt` の合計（時間、小数 1 けた）。`endedAt` が空の行があれば進行中 | SC-13 |
| 2 時間以上（`slow`） | ステップの時間 ≥ 2.0 | SC-13 |
| 初版をリリースしたプロジェクト（`releasedCount`） | `releases` に `releasedAt` のある行があるプロジェクトの数 | SC-13 |
| リリースまでの時間（平均）（`avgReleaseHours`） | 初版をリリースしたプロジェクトの、ステップ 1.〜5. の時間の合計の平均 | SC-13 |
| いちばん時間がかかっているステップ（`slowestStep`） | 全プロジェクトのステップごとの時間の合計がいちばん大きいステップ | SC-13 |
| 確かめる文（`checkLabel`） | 初めてのリリースは「配布版を起動して確かめた」、2 回目からは「起動して、前の版のデータが残っていることを確かめた」 | SC-10 |
| 次の B 番号 | プロジェクトの `docs/backlog.md` と `findings.backlogNo`・`improvements.backlogNo` の最大番号 + 1（BR-17） | SC-11・SC-08・SC-09 |
| ガイド（`guide`） | ステップと段階ごとに決まった文（`docs/design-features.md` の各画面） | SC-02 |```ts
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
export type AiTarget = 'factory' | 'app';
export type AiProvider = 'aoai' | 'anthropic';
export type ImprovementStatus = 'plan' | 'built' | 'pending' | 'released';
export type ImprovementNext = 'review' | 'another';
export type NoticeKind = 'error' | 'warning' | 'success' | 'info';

export interface User { id: number; loginId: string; name: string; role: Role; mustChangePassword: boolean; createdOn: string; }
export interface Project {
  id: number; folder: string; appName: string; ownerId: number; startedOn: string;
  step: Step; stage: number; checked: boolean; density: Density | null; designSystem: DesignSystem | null;
  protoVersion: number; previewOpened: boolean; failingAcceptance: number; releasedVersion: string | null;
  reviewRound: number; testRound: number; repoUrl: string | null; updatedAt: string;
}
export interface ProjectFile { id: number; projectId: number; kind: FileKind; fileName: string; size: number; uploadedAt: string; }
export interface DataSheet { id: number; fileId: number; sheet: string; columns: string[]; rowCount: number; }
export interface Question { id: number; projectId: number; scene: 'interview' | 'specs'; no: number; category: string; text: string; options: string[]; answer: string | null; answeredAt: string | null; }
export interface HistoryEntry { id: number; projectId: number; at: string; step: Step; stage: number; text: string; commitSha: string; }
export interface StepTime { id: number; projectId: number; step: Step; improvementId: number | null; startedAt: string; endedAt: string | null; }
export interface ReviewItem { id: number; projectId: number; kind: ReviewKind; idx: number; title: string; path: string; summary: string; points: string[]; checked: boolean; }
export interface ProposalChange { where: string; before: string; after: string; }
export interface Proposal { id: number; reviewItemId: number; ask: string; changes: ProposalChange[]; status: 'proposed' | 'applied' | 'rejected'; }
export interface JobLine { text: string; state: 'done' | 'now' | 'todo'; }
export interface JobResult { message?: string; notice?: NoticeKind; proposal?: ProposalView; [key: string]: unknown; }
export interface Job { id: number; projectId: number; kind: string; title: string; status: JobStatus; percent: number; lines: JobLine[]; result: JobResult | null; error: string | null; startedAt: string; finishedAt: string | null; }
export interface Finding { id: number; projectId: number; round: number; kind: FindingKind; code: string; text: string; why: string; isAcceptance: boolean; action: FindingAction; result: string | null; backlogNo: string | null; }
export interface Release { id: number; projectId: number; version: string; target: 'windows'; displayName: string; bucket: string; certificate: string | null; installDir: string; s3Key: string | null; downloaded: boolean; checked: boolean; acceptanceAck: boolean; releasedAt: string | null; }
export interface Improvement { id: number; projectId: number; backlogNo: string; text: string; status: ImprovementStatus; planFull: string; planFixes: number; checked: boolean; next: ImprovementNext | null; releaseId: number | null; }
export interface AiSetting { target: AiTarget; provider: AiProvider; endpoint: string | null; deployment: string | null; apiVersion: string | null; model: string | null; updatedBy: number; updatedAt: string; }

// ===== 画面に返す型（名称と計算で求める値を足したもの。〇〇View） =====
export type Phase = '0→1' | '1→10' | '10→100';
export interface Me { id: number; name: string; role: Role; mustChangePassword: boolean; today: string; }
export interface ProjectCard { id: number; folder: string; appName: string; phase: Phase; phaseLabel: string; step: Step; stepName: string; stepsDone: boolean[]; note: string; startedOn: string; }
export interface ProjectFileView extends ProjectFile { sheets: DataSheet[]; }
export interface ReleaseView extends Release { checkLabel: string; failingAcceptance: FindingView[]; locked: boolean; fileName: string; }
export interface ImprovementView extends Improvement { canChooseNext: boolean; }
export interface ProjectView extends Project {
  ownerName: string; phase: Phase; stepName: string; stageNames: string[]; readOnly: boolean; runningJobId: number | null;
  canAdvance: boolean; guide: string; previewUrl: string | null; prototypeUrl: string | null; nextVersion: string; files: ProjectFileView[];
  historyCount: number; isImproving: boolean; currentImprovement: ImprovementView | null; currentRelease: ReleaseView | null;
  reviewDone: boolean; testDone: boolean; pendingCount: number; checkError: string[];
}
export interface HistoryView extends HistoryEntry { phase: Phase; stepName: string; isLatest: boolean; }
export interface QuestionView extends Question { choices: string[]; } // choices は options の最後に「未決事項にする」を足したもの
export interface InterviewView { density: Density | null; densityCounts: Record<Density, number>; questions: QuestionView[]; answered: number; total: number; left: number; }
export interface ReviewItemView extends ReviewItem { full: string; locked: boolean; }
export interface ProposalView extends Proposal { title: string; }
export interface JobView extends Job {}
export interface JobRef { jobId: number; }
export interface PreviewView { url: string; }
export interface FindingView extends Finding { editable: boolean; }
export interface BacklogItem { no: string; text: string; }
export interface BacklogView { items: BacklogItem[]; pending: Improvement[]; }
export interface UsageCell { hours: number | null; inProgress: boolean; slow: boolean; }
export interface UsageRow { projectId: number; appName: string; ownerName: string; cells: UsageCell[]; }
export interface UsageView { releasedCount: number; projectCount: number; avgReleaseHours: number | null; slowestStep: string | null; rows: UsageRow[]; }
export interface AiSettingView extends AiSetting { hasKey: boolean; } // API キーの値は返さない
export interface UserView { id: number; loginId: string; name: string; role: Role; createdOn: string; status: '仮のパスワード' | '使用中'; }
export interface UserCreated { user: UserView; temporaryPassword: string; }
export interface AiTestResult { ok: boolean; message: string; }
export interface FixNeedsLayout { needsLayout: true; suggested: number[]; }

// ===== 画面から送る型（〇〇Input） =====
export interface LoginInput { loginId: string; password: string; }
export interface PasswordInput { currentPassword: string; newPassword: string; }
export interface ProjectNameInput { folder: string; appName: string; }
export interface StageInput { next: 'review' | 'test' | 'release'; }
export interface DensityInput { density: Density | null; }
export interface AnswerInput { questionId: number; answer: string; }
export interface DesignSystemInput { designSystem: DesignSystem; }
export interface FixInput { text: string; layout?: string; }
export interface FullTextInput { full: string; }
export interface CheckInput { checked: boolean; }
export interface TestSelectionInput { tests: string[]; limited: boolean; }
export interface FindingActionsInput { kind: FindingKind; actions: { id: number; action: FindingAction }[]; }
export interface ReleaseInput { target: 'windows'; displayName: string; bucket: string; certificate: string | null; installDir: string; }
export interface ReleaseCheckInput { checked?: boolean; acceptanceAck?: boolean; }
export interface BacklogInput { text: string; }
export interface ImprovementInput { backlogNo: string; }
export interface ImprovementNextInput { next: string; }
export interface AiSettingInput { provider: AiProvider; endpoint?: string; apiKey?: string; deployment?: string; apiVersion?: string; model?: string; }
export interface UserInput { loginId: string; name: string; role: Role; }

// ===== 共通（エラーの本文） =====
export interface ApiErrorBody { error: string; details?: string[]; }
```

## 4.4. 取り込みと書き出しの規則

このファクトリーは、いまの業務のデータを取り込まない。業務担当者が置くファイルは、次の順に確かめ、問題はまとめて返し、1 件でもあれば何も置かない。

1. 形式: 拡張子（アプリ原案は .docx・.pdf・.md、業務データは .xlsx・.csv）と大きさ（20 MB まで）。違えば 400（MSG-E11）・413（MSG-E12）
2. 読めるか: Excel はシートごとに 1 行目を列の名前、2 行目からを行として数える。CSV は UTF-8（BOM 付きでもよい）か Shift_JIS として読む。読めなければ 400（MSG-E13）。アプリ原案は、AI に渡す文字を取り出せるか（.docx・.pdf）を確かめる
3. 名前の重複: 同じ種類で同じファイル名なら置き換える（前のファイルは履歴から戻せる）

書き出し: ファクトリーの書き出しは、プロジェクトのリポジトリ（GitHub）と、配布版（S3）の 2 つ。リポジトリには、直すたびにコミットして push する。業務担当者は、リポジトリを複製すればローカルで続けられる。

データベースのバックアップと戻し方・引き継ぎ:

- 毎日 1 回、`better-sqlite3` の `backup()` で `data/backup/app-YYYY-MM-DD.db` を作り、S3 に送る。S3 には 30 日分残す【推測】（PRD 1.10.）。アプリからバックアップを削除しない（S3 のライフサイクルで消す）
- 戻すときは、ファクトリーを止めて、S3 のバックアップを `data/app.db` に置き換えてから起動する。プロジェクトのファイルは GitHub にあるので、作業場所は起動のときにリポジトリから複製し直す
- 業務担当者が異動・退職したときは、プロジェクトのリポジトリを引き継ぐ（企画書 6.）。ファクトリーの中で作った人を変える機能は作らない（B-002 の利用者の管理で扱う）
- 採らなかった方法: プロジェクトのファイルをデータベースに入れる … 引き継ぎとローカルでの開発に GitHub を使う（企画書 6.）ので、ファイルは 1 か所（リポジトリ）にする

### 日付の扱い

- アプリの中とデータベースでは、日付を `YYYY-MM-DD` の文字列で扱う
- `Date` の `toISOString()` で日付の文字列を作らない。日本時間の日付が UTC に直されて 1 日前になる。年・月・日（`getFullYear()` / `getMonth()` / `getDate()`）から作る
- 「今日」は、バックエンドの PC の日付（日本時間）から同じ方法で求める。期限などの判定もバックエンドで行う。サーバーのタイムゾーンは `Asia/Tokyo` にする
- 日時は、同じく日本時間の `YYYY-MM-DDTHH:mm:ss+09:00` で持ち、画面には `YYYY-MM-DD HH:mm` で出す

### 計算で求める値（データには持たない）

| 値 | 求め方 | 使う場所 |
|---|---|---|
| フェーズ（`phase`） | `step` が 1〜3 なら 0→1、4・5 なら 1→10、6 なら 10→100 | SC-01・SC-02・SC-12・SC-13 |
| フェーズのラベル（`phaseLabel`） | 「0→1 プロトタイピング」「1→10 初版を作る」「10→100 改善を続ける」 | SC-01 |
| 終えたステップ（`stepsDone`） | `step` より小さいステップは完了 | SC-01・SC-02 |
| 密度ごとの質問の数（`densityCounts`） | 1. のチェックで AI が見積もった、分からない項目の数から求める（最小 ≤ 標準 ≤ しっかり） | SC-04 |
| 残りの質問の数（`left`） | 質問の数 − 答えた数 | SC-04 |
| 次に押せるか（`canAdvance`） | BR-05・BR-06 の終わりの条件（1. はチェック済み、2. はすべて答えた、3. は版が 1 以上、4. は 4 つすべて ✓、5.・6. はリリースの段階で `checked` の配布版があり、通らない受け入れ条件があれば `acceptanceAck`） | SC-02 |
| 読むだけ（`readOnly`） | 開いた人が作った人でなく、管理者のとき | SC-02 |
| 次の版の番号（`nextVersion`） | 初めては v1.0.0。それ以降は、最後の版の 2 けた目を 1 つ上げ、3 けた目を 0 にする（BR-16） | SC-10 |
| ステップの時間（`hours`） | プロジェクト・ステップごとの `endedAt − startedAt` の合計（時間、小数 1 けた）。`endedAt` が空の行があれば進行中 | SC-13 |
| 2 時間以上（`slow`） | ステップの時間 ≥ 2.0 | SC-13 |
| 初版をリリースしたプロジェクト（`releasedCount`） | `releases` に `releasedAt` のある行があるプロジェクトの数 | SC-13 |
| リリースまでの時間（平均）（`avgReleaseHours`） | 初版をリリースしたプロジェクトの、ステップ 1.〜5. の時間の合計の平均 | SC-13 |
| いちばん時間がかかっているステップ（`slowestStep`） | 全プロジェクトのステップごとの時間の合計がいちばん大きいステップ | SC-13 |
| 確かめる文（`checkLabel`） | 初めてのリリースは「配布版を起動して確かめた」、2 回目からは「起動して、前の版のデータが残っていることを確かめた」 | SC-10 |
| 次の B 番号 | プロジェクトの `docs/backlog.md` と `findings.backlogNo`・`improvements.backlogNo` の最大番号 + 1（BR-17） | SC-11・SC-08・SC-09 |
| ガイド（`guide`） | ステップと段階ごとに決まった文（`docs/design-features.md` の各画面） | SC-02 |
