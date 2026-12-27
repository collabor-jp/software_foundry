# データモデル設計

ソフトウェアファウンドリが持つデータの分け方は【推測】（根拠: 企画書 6. の「ソフトウェアファウンドリが持つデータ」【推測】。PRD 1.10.）。このソフトウェアファウンドリには、取り込む業務データはない（企画書 6.）。業務担当者が置く業務データとアプリ原案は、プロジェクトのファイルとして GitHub のリポジトリに置く。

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
  JOBS ||--o{ JOB_EVENTS : "細かい内容"
  PROJECTS ||--o{ FINDINGS : "指摘"
  PROJECTS ||--o{ RELEASES : "デプロイする"
  PROJECTS ||--o{ APP_PATHS : "使うパス"
  PROJECTS ||--o{ IMPROVEMENTS : "改善"
  IMPROVEMENTS ||--o{ STEP_TIMES : "改善 1 件の時間"
  RELEASES ||--o{ IMPROVEMENTS : "まとめて出す"
  USERS ||--o{ AI_SETTINGS : "保存した人"
```

| データ | テーブル名 | 型名 | 区分 | アプリからの操作 | サンプルの件数 |
|---|---|---|---|---|---|
| 利用者 | `users` | `User` | マスタ | 読む・追加（管理者）・更新（パスワード。管理者は氏名・役割・無効。B-002）。消さない | 3 |
| セッション | `sessions` | — | トランザクション | 追加・削除 | 0 |
| プロジェクト | `projects` | `Project` | トランザクション | 読む・追加・更新・削除（BR-32） | 4 |
| プロジェクトのファイル | `project_files` | `ProjectFile` | トランザクション | 読む・追加 | 6 |
| 業務データのシート | `data_sheets` | `DataSheet` | トランザクション | 読む・追加 | 3 |
| 質問と答え | `questions` | `Question` | トランザクション | 読む・追加・更新 | 12 |
| 履歴 | `history` | `HistoryEntry` | トランザクション | 読む・追加 | 20 |
| ステップの時間 | `step_times` | `StepTime` | トランザクション | 読む・追加・更新 | 15 |
| 確かめる内容 | `review_items` | `ReviewItem` | トランザクション | 読む・追加・更新 | 7 |
| 修正内容の提案 | `proposals` | `Proposal` | トランザクション | 読む・追加・更新 | 0 |
| AI の処理 | `jobs` | `Job` | トランザクション | 読む・追加・更新 | 0 |
| 処理の細かい内容 | `job_events` | `JobEvent` | トランザクション | 読む・追加 | 0 |
| 指摘 | `findings` | `Finding` | トランザクション | 読む・追加・更新 | 6 |
| テストケースの結果 | `test_results` | `TestResult` | トランザクション | 読む・追加・削除 | 0 |
| リリース（デプロイした版） | `releases` | `Release` | トランザクション | 読む・追加・更新 | 2 |
| 改善 | `improvements` | `Improvement` | トランザクション | 読む・追加・更新 | 1 |
| AI サービスの設定（ソフトウェアファウンドリの設定） | `ai_settings` | `AiSetting` | マスタ | 読む・更新・削除（管理者） | 名前を付けた接続ごとに 1（いくつでも。数件の見込み。B-170） |
| プロキシの設定 | `proxy_settings` | `ProxySetting` | マスタ | 読む・更新（管理者） | 0 か 1（B-162） |
| GitHub の設定 | `github_settings` | `GithubSetting` | マスタ | 読む・更新（管理者） | 0 か 1（B-167） |
| 作ったアプリの生成 AI の接続 | `app_ai_settings` | `AppAiSetting` | マスタ | 読む・更新（作った人） | プロジェクトごとに 0 か 1（B-194） |

- バックログは、プロジェクトのリポジトリの `docs/backlog.md`（1 項目 1 行 `- **B-XXX** …`）を正とし、テーブルには持たない。`backend/src/workspace.ts` が読み書きする（同じものを 2 か所に持たない）
- 企画書・プロトタイプ・要件定義書・設計書・コードの中身も、リポジトリを正とする。`review_items` は、確かめる内容の名前とファイル（と見出し）だけを持ち、全文はリポジトリのファイルから読む（B-073）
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
    ├── テストケース.json             # 5.・6. のテストの段階で AI が作るテストケースの一覧（BR-38。B-090）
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
| 2 段階認証の鍵 | `totpSecret` | 文字列 | 任意 | Base32（20 バイトの乱数）。登録の画面を開いたときに作り、初期化で消す。API では登録の画面のほかに返さない（BR-45。B-152） | — |
| 2 段階認証の登録 | `totpEnabled` | 真偽 | 必須 | 既定 0。鍵で作ったコードを確かめたときに 1。0 のあいだは、ログインのたびに登録の画面を出す（B-152） | 1 |
| 無効 | `disabled` | 真偽 | 必須 | 既定 0。1 のあいだはログインできない（MSG-E01）。利用者は消さずに無効にする（BR-46。B-002） | 0 |
| 登録した日 | `createdOn` | 日付 | 必須 | — | 2026-12-01 |

### セッション（sessions）

| 列名 | キー | 型 | 必須 | 制約 | 例 |
|---|---|---|---|---|---|
| トークン | `token` | 文字列 | 必須 | 主キー。乱数 32 バイトの 16 進 | — |
| 利用者 ID | `userId` | 整数 | 必須 | 外部キー → users | 1 |
| 期限 | `expiresAt` | 日時 | 必須 | 作った時から 8 時間【推測】（PRD 1.10.） | 2026-12-17T18:00:00+09:00 |
| 2 段階認証を確かめた | `totpOk` | 真偽 | 必須 | 既定 0。コードを確かめたときに 1。0 のあいだは、2 段階認証とログアウトのほかの API を断る（BR-45。B-152）。B-152 より前のセッションも 0 になり、コードを入れ直させる | 1 |

### プロジェクト（projects）

| 列名 | キー | 型 | 必須 | 制約 | 例 |
|---|---|---|---|---|---|
| プロジェクト ID | `id` | 整数 | 必須 | 主キー。最大値 + 1 | 1 |
| プロジェクト名 | `folder` | 文字列 | 任意（チェックの前は空でよい） | 英字で始まる 3〜30 文字の半角英数字と `_`・`-`（B-097 より前のプロジェクトは半角英数字と `_`・`-` のまま。形はバックエンドで確かめ、テーブルの制約は変えない）。空でなければ一意（BR-03） | equipment_inventory |
| アプリ名 | `appName` | 文字列 | 任意（同上） | `\ / : * ? " < > |` を含めない（BR-04） | 備品管理アプリ |
| 作った人 | `ownerId` | 整数 | 必須 | 外部キー → users | 1 |
| 作った日時 | `startedAt` | 日時 | 必須 | 画面では「作成日時」。B-042 で日付（`started_on`）から日時に変えた。前のデータベースの値は、起動のときに 00:00 の日時に直す | 2026-12-15T09:00:00+09:00 |
| いまのステップ | `step` | 整数 | 必須 | 1〜6 | 3 |
| いまの段階 | `stage` | 整数 | 必須 | 0 から。ステップごとの段階の番号（`docs/design-features.md` の SC-02）。1. と 4. では、いま開いている段階・内容（「前へ」「次へ」で記録する。B-054・B-072）。1. は 0 名前・1 アプリ原案・業務データ・2 汎用的な機能・3 実行モード・4 事前設定（B-181 より前の 1. の 2〜3 にいたプロジェクトと履歴は、起動したときに 1 回だけ（`PRAGMA user_version` が 3 より小さいとき）1 つ上げる。B-082・B-097。B-076 の形の 1〜4 にいたプロジェクトは、起動したときに `project_ai_settings` を消すのと同じトランザクションで 1・1・2・3 に移す）。5. は 0 実装計画・1 アプリ作成・2 動作確認・3 修正・4 レビュー・5 テスト・6 リリース、6. は 0 取り組む 1 件を選ぶ・1 プロトタイプで確認・2 計画を承認する・3 動作確認・4 修正・5 レビュー・6 テスト・7 リリース（B-182 より前の 6. の 1〜6 にいたプロジェクトと履歴は、起動したときに 1 回だけ（`PRAGMA user_version` が 3 より小さいとき）1 つ上げる。B-135・B-144。B-144 より前の 6. の 3〜5 にいたプロジェクトと履歴は、起動したときに 1 回だけ（`PRAGMA user_version` が 2 より小さいとき）1 つ上げる。2「作って確かめる」にいたものは 2 動作確認にする。B-135 より前の 5. の 3〜5 にいたプロジェクトと履歴は、起動したときに 1 回だけ（`PRAGMA user_version` が 1 より小さいとき）1 つ上げる） | 1 |
| チェック済み | `checked` | 真偽 | 必須 | 1. の「内容をチェックする ✓」が済んでいる（BR-05） | 1 |
| 密度 | `density` | 文字列 | 任意 | `min`・`std`・`full` | std |
| デザインシステム | `designSystem` | 文字列 | 任意 | `apple`・`material`・`digital`・`spindle` | spindle |
| プロトタイプの版 | `protoVersion` | 整数 | 必須 | 0 以上（0 はまだない） | 3 |
| プレビューを開いた | `previewOpened` | 真偽 | 必須 | 作ったり直したりすると 0 に戻す（BR-09）。3. では、いまの版のプロトタイプを開いたかを表し、新しい版ができると 0 に戻す（FR-47。B-042） | 0 |
| 通らない受け入れ条件の数 | `failingAcceptance` | 整数 | 必須 | 0 以上（BR-13） | 0 |
| いまのレビューの回 | `reviewRound` | 整数 | 必須 | 0 以上。レビューの段階に入ると 0 に戻し、レビューを始めるたびに `findings.round` の最大 + 1 にする（いまの回の指摘だけを表に出すため） | 0 |
| レビューを直した回数 | `reviewFixes` | 整数 | 必須 | 0 以上。いまのレビューの段階で「修正する」ともう一度のレビューを終えた回数。1 以上なら、指摘を残したまま「次へ」を押せる。自動モードは 3 で止める。`reviewRound` を 0 に戻すときに 0 に戻す（BR-41。B-101） | 0 |
| レビューの対象と範囲 | `reviewChoice` | JSON | 任意 | 6. で「レビューを始める」で選んだ `{ kinds, range }`。もう一度のレビューで同じものを使う。5. は空（BR-41。B-101） | {"kinds":["code"],"range":"release"} |
| レビューを省いた | `reviewSkipped` | 真偽 | 必須 | 6. でレビューをスキップしたら 1。レビューの段階に入るとき・リリースしたとき・リリースをスキップしたときに 0 に戻す（BR-12。B-095） | 0 |
| いまのテストの回 | `testRound` | 整数 | 必須 | 0 以上。`reviewRound` と同じ | 0 |
| レビューの状況を確かめた | `reviewAck` | 真偽 | 必須 | リリースの段階で、デプロイする前に付ける（BR-42）。段階「リリース」に入るとき・リリースしたとき・リリースをスキップしたときに 0 に戻す。履歴の `snapshot` には入れない（B-138） | 0 |
| テストの状況を確かめた | `testAck` | 真偽 | 必須 | `reviewAck` と同じ（BR-42。B-138） | 0 |
| リリースした版 | `releasedVersion` | 文字列 | 任意 | `vN.N.N` | v1.0.0 |
| 公開する URL の名前 | `publicName` | 文字列 | 任意 | 初めてデプロイしたときに、ソフトウェアファウンドリが決めて入れ、その後は変えない（BR-34。B-097）。英小文字で始まる 3〜30 文字の英小文字・数字・`-`。空でなければ一意（BR-34）。作ったアプリのデータのフォルダ `data/apps/{publicName}/` とイメージのタグにも使う（B-039） | kintai-shukei |
| 公開するパス | `publicPath` | 文字列 | 任意 | `publicName` と同時に入り、変わらない（BR-34）。`/factory/apps/{publicName}`（B-097 より前に、管理者が登録したパスでデプロイしたプロジェクトは、そのパスのまま）。末尾の `/` は付けない。空でなければ一意（BR-34）（B-039） | /factory/apps/kintai-shukei |
| リポジトリの URL | `repoUrl` | 文字列 | 任意 | — | https://github.com/（組織）/equipment_inventory |
| 最後に直した日時 | `updatedAt` | 日時 | 必須 | — | 2026-12-17T10:20:00+09:00 |
| 説明を見せたステップ | `introSeen` | 整数の配列 | 必須 | 1〜6 の JSON 配列（例 `[1,2,3]`）。作った人がステップのはじめの説明を閉じたステップ（BR-31）。履歴の `snapshot` には入れない（戻しても戻さない）。B-044 より前のデータベースでは、起動のときに 1〜いまのステップを入れる | [1,2,3] |
| 作るアプリの汎用的な機能 | `appFeatures` | 文字列の配列 | 必須 | 既定 `[]`。`login`・`totp`・`users`・`roles`・`audit`・`csv`・`ai`（生成 AI の利用。B-194）の JSON 配列（並びは画面の順。BR-44。FR-130。B-181）。1. でだけ変えられる。履歴の `snapshot` に入れる | ["login","totp"] |
| 自動モード | `autoMode` | 真偽 | 必須 | 既定 0。1. でだけ変えられる。変えるとチェック済みを外す（FR-113・BR-05。B-058） | 1 |
| 事前設定 | `autoInputs` | JSON | 任意 | 自動モードで 1. の段階「事前設定」に入れた `{ density }`。B-097 より前に入れた `designSystem`・`publicName`・`publicPath` は読まない。履歴の `snapshot` には入れない（B-058・B-097） | {"density":"std"} |
| 自動モードの状態 | `autoStatus` | 文字列 | 任意 | 空（始めていない）・`running`（進めている）・`waiting`（質問の答えを待っている）・`stopping`（止めるように頼まれ、いまの処理の終わりを待っている）・`stopped`（止めた）・`done`（デプロイまで進めた）。履歴の `snapshot` には入れない（FR-114。B-058） | running |
| 自動モードを止めた理由 | `autoReason` | 文字列 | 任意 | `stopped` のときの理由（`docs/design-features.md` の SC-02） | 止めるように頼まれました |
| 使うモデル | `aiModel` | 文字列 | 任意 | 作った人がヘッダで選んだ、このプロジェクトの AI の処理で使うモデル（Microsoft Foundry はデプロイ名）。空なら使う接続のモデル。使う接続のモデルの一覧にないときも、接続のモデルを使う。履歴の `snapshot` には入れない（戻しても変えない。FR-128。B-174） | claude-sonnet-5-5 |
| アーカイブした日時 | `archivedAt` | 日時 | 任意 | 空ならアーカイブしていない。空でなければ、一覧には「アーカイブしたプロジェクトを表示」のときだけ出し、開けない（BR-27。B-003・B-051） | 2026-12-18T10:20:00+09:00 |

### プロジェクトのファイル（project_files）・業務データのシート（data_sheets）

| 列名 | キー | 型 | 必須 | 制約 | 例 |
|---|---|---|---|---|---|
| ファイル ID | `id` | 整数 | 必須 | 主キー | 1 |
| プロジェクト ID | `projectId` | 整数 | 必須 | 外部キー → projects | 1 |
| 種類 | `kind` | 文字列 | 必須 | `draft`（アプリ原案）・`data`（業務データ） | data |
| ファイル名 | `fileName` | 文字列 | 必須 | プロジェクトと種類の中で一意（同じ名前は置き換える） | 備品管理データ_マスタ.xlsx |
| 大きさ | `size` | 整数 | 必須 | 1〜20,971,520（20 MB。BR-22） | 48213 |
| 置いた日時 | `uploadedAt` | 日時 | 必須 | — | 2026-12-15T09:12:00+09:00 |
| 分析結果 | `analysis` | 文字列 | 任意 | 「内容をチェックする ✓」で AI が作った、そのファイルの要約（500 文字まで。長ければ切る）。チェックのたびに入れ直す（AI が返さなかったファイルは空）。置き直すと空（FR-129。B-177） | 備品の台帳。備品コード・備品名・保管場所の 120 件 |
| 補足説明 | `note` | 文字列 | 任意 | 業務担当者が書いた補足。1〜1,000 文字（空は持たない）。同じ名前のファイルを置き直しても引き継ぐ。AI の処理の指示に入れる（FR-129。B-177） | 2025 年度の実績です |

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
| カテゴリ | `category` | 文字列 | 必須 | 業務の流れ・業務ルール・初版の範囲・使う人と場面 | 業務の流れ |
| 質問 | `text` | 文字列 | 必須 | — | 貸し出しの期限を過ぎたとき、誰に知らせますか？ |
| 選択肢 | `options` | 文字列 | 必須 | JSON の文字列の配列（「未決事項にする」は画面が足さず、バックエンドが最後に足して返す）。AI の結果のうち、「未決」を含む選択肢と、4. では実施するフェーズに当たる選択肢（「1→10」「10→100」「初版に入れる」「バックログ」を含むもの）は、入れる前に取り除く（BR-28。B-183） | ["借りた人","総務課の担当者","両方"] |
| 答え | `answer` | 文字列 | 任意 | 空のあいだは答えていない。選んだ選択肢（選択肢の順）と自由記述を「、」でつないだもの（B-034） | 借りた人、総務課の担当者 |
| 答えた日時 | `answeredAt` | 日時 | 任意 | — | 2026-12-15T10:02:00+09:00 |
| 実施するフェーズ | `phase` | 文字列 | 任意 | `1→10`・`10→100`。4.（`specs`）の答えにだけ入れる（答えると必須。BR-28。B-183） | 10→100 |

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
| 戻すときのプロジェクトの状態 | `snapshot` | 文字列 | 必須 | JSON（`projects` の step・stage・checked・density・designSystem・appFeatures（B-181）・protoVersion・previewOpened・failingAcceptance・releasedVersion・reviewRound・reviewFixes・reviewChoice・testRound。BR-18。B-102 より前の履歴に入っている `testsChanged` と、B-121 より前の履歴に入っている `testsCreated` は、戻すときに読まない） | — |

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
| 名前 | `title` | 文字列 | 必須 | 4. はタブの名前（見出しから番号と `#` を除いたもの。成功の指標・想定ユーザと利用場面・業務ルールなど。B-184）／作る機能・作らないもの・未決事項の扱い | 成功の指標 |
| ファイル | `path` | 文字列 | 必須 | 全文を持つリポジトリのファイル（と見出しの行）。4. は `docs/PRD.md`・`docs/design-data-model.md`・`docs/implementation.md`（`### スモークテスト`）のどれかで、ファイルが段階になる（この順。B-184）。4. の全文は、見出しの行から次の `##`・`###` の見出しの前まで（5. は次の `##` の前まで） | docs/PRD.md#### 成功の指標 |

4. の行は、要件定義書・設計書を作った後に、ソフトウェアファウンドリがファイルの見出しから作る（AI には返させない。B-184）。B-184 より前に作った行（業務ルール・機能要件などの 5 つ。`docs/design-data-model.md` の行がない）は、4. のプロジェクトを開いたときに作り直し、段階を 0 に戻す。サマリ（`summary`）と確かめる点（`points`）は持たない。画面に出さなくなった（B-072）ので、AI にも作らせない。前の版で作ったデータベースは、起動したときに 2 つの列を消す（B-073）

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
| 種類 | `kind` | 文字列 | 必須 | `check`・`questions`・`planningDocs`・`proposal`・`prototype`・`specsQuestions`・`specs`・`plan`・`planFix`・`build`・`previewFix`・`review`・`test`・`testRun`・`fix`・`release`・`improvePlan`・`improveBuild`（B-049） | build |
| 題 | `title` | 文字列 | 必須 | 処理中のモーダルのタイトル（体言止め。B-053） | アプリの作成 |
| 状態 | `status` | 文字列 | 必須 | `running`・`done`・`failed`。1 プロジェクトで `running` は 1 つだけ（BR-19） | running |
| 進み具合 | `percent` | 整数 | 必須 | 0〜100。いままでに出した % の最大（経過時間 ÷ 見込み時間を行の進み具合で補正したもの。出し方は docs/design-features.md の処理中のモーダル）。終わるまでは 99 まで（FR-101。B-116） | 50 |
| 処理数 | `count` | 整数 | 必須 | 0 以上。既定 0。時間がかかる区切りに入るたびと、AI が道具を使うたびに 1 つ増やす。記録だけで、% には使わない（B-046・B-116） | 24 |
| 規模 | `scale` | 整数 | 必須 | 0 以上。既定 0。処理を始めるときの規模（1 以上）。0 は B-116 より前の処理で、見込みに使わない（種類ごとの測り方は docs/design-features.md の処理中のモーダル。B-116） | 52000 |
| モデル | `model` | 文字列 | 任意 | 処理を始めるときの AI のモデル（Microsoft Foundry ではデプロイ名）。AI を使わない処理（release）はなし（B-116） | claude-opus-5-5 |
| 見込み時間 | `expectedSec` | 整数 | 必須 | 1 以上。処理を始めるときに決め、予定にない行が足されたら延ばす（B-116） | 1200 |
| 作業の内容 | `lines` | 文字列 | 必須 | JSON の配列（文・状態・処理数に数えるか・進める目印のファイルのパス（ファイルの行だけ。B-053））。処理の途中で行を足すことがある（B-031） | — |
| いまの作業 | `activity` | 文字列 | 任意 | AI が読み書き・検索している対象（「読んでいます: docs/PRD.md」「編集しています: app/server.js」「探しています: **/*.ts」「コマンドを動かしています: npm test」）。ファイルの中身は入れない（B-031）。コマンドは最初の 2 語まで（引数に業務データが入りうるため。B-063） | 読んでいます: docs/PRD.md |
| 結果 | `result` | 文字列 | 任意 | JSON | — |
| 誤り | `error` | 文字列 | 任意 | `failed` のときの理由 | — |
| 始め・終わり | `startedAt`・`finishedAt` | 日時 | 必須・任意 | — | — |

### 処理の細かい内容（job_events）

処理中のモーダルに出した作業の行と、AI が読み書き・検索した対象を、起きた順に 1 行ずつ残す（FR-105。B-047）。`jobs` の `lines`・`activity` は上書きされるので、別に持つ。

| 列名 | キー | 型 | 必須 | 制約 | 例 |
|---|---|---|---|---|---|
| ID | `id` | 整数 | 必須 | 主キー。起きた順 | 1 |
| 処理 ID | `jobId` | 整数 | 必須 | 外部キー → jobs | 12 |
| 段 | `level` | 文字列 | 必須 | `line`（作業の行に入った）・`activity`（AI が読み書き・検索した対象） | activity |
| 内容 | `text` | 文字列 | 必須 | 作業の行の文か、対象（ファイル名・探している対象）。ファイルの中身は入れない | 読んでいます: docs/PRD.md |
| 日時 | `at` | 日時 | 必須 | — | — |

### 指摘（findings）

| 列名 | キー | 型 | 必須 | 制約 | 例 |
|---|---|---|---|---|---|
| 指摘 ID | `id` | 整数 | 必須 | 主キー | 1 |
| プロジェクト ID | `projectId` | 整数 | 必須 | 外部キー → projects | 1 |
| 回 | `round` | 整数 | 必須 | レビュー・テストをするたびに 1 つ上げる。いまのレビュー（「レビューを始める」から後）の回は `reviewRound − reviewFixes` から `reviewRound` まで（レビューの表に、この回の指摘を番号ごとに 1 行で出す。B-133） | 1 |
| 種類 | `kind` | 文字列 | 必須 | `review`・`test` | test |
| 番号 | `code` | 文字列 | 必須 | SR-1・CR-2・ST-1、作ったアプリの受け入れ条件の番号（AC-NN）など | 作ったアプリの AC-NN |
| 内容 | `text` | 文字列 | 必須 | — | 返却日が貸出日より前でも登録できてしまう |
| 理由 | `why` | 文字列 | 必須 | — | 受け入れ条件が通らない |
| 受け入れ条件 | `isAcceptance` | 真偽 | 必須 | 1 なら対処は `fix` のまま（BR-11） | 1 |
| 対処 | `action` | 文字列 | 必須 | `fix`（修正）・`skip`（修正しない）。はじめは `fix` | fix |
| 結果 | `result` | 文字列 | 任意 | 修正済み・修正しない（B-NNN）・修正できず（B-089 の前の「直しました」「修正しないことにしました（バックログに記録しました）」「直せませんでした」は、起動のときに書き換える） | 修正済み |
| 記録した B 番号 | `backlogNo` | 文字列 | 任意 | `skip` のとき | B-004 |

### テストケースの結果（test_results）

テストを流すたびに、テストケースごとの結果を、通ったものも含めて 1 行ずつ持つ（BR-37。B-103）。いまのテストの回（`projects.testRound`）の行を表に出す。「修正する」の後の流し直しでは、同じ回の行を消して入れ直す。

| 列名 | キー | 型 | 必須 | 制約 | 例 |
|---|---|---|---|---|---|
| 結果 ID | `id` | 整数 | 必須 | 主キー | 1 |
| プロジェクト ID | `projectId` | 整数 | 必須 | 外部キー → projects | 1 |
| 回 | `round` | 整数 | 必須 | `findings.round`（`kind: test`）と同じ回 | 1 |
| 番号 | `code` | 文字列 | 必須 | AC-NN・ST-N・T-N（番号のない XML のテスト） | AC-01 |
| 種類 | `kind` | 文字列 | 必須 | `acceptance`・`smoke`（AC で始まれば acceptance、ほかは smoke） | acceptance |
| 確かめること | `text` | 文字列 | 必須 | 一覧の確かめること。一覧にないテストは XML のテストケースの名前、一覧にない受け入れ条件は PRD の文 | 貸出中の備品は貸し出せない |
| 状態 | `status` | 文字列 | 必須 | `passed`（通過）・`failed`（通らない）・`missing`（テストなし） | failed |
| 理由 | `why` | 文字列 | 任意 | `failed`・`missing` のとき | AC-01 が通りませんでした |
| 一覧にある | `listed` | 真偽 | 必須 | `docs/テストケース.json` にあれば 1 | 1 |

### リリース（releases）

デプロイした版を 1 行ずつ持つ。B-039 より前の配布版（.exe）の行は、起動のときに、配布版の列（表示名・置き場・証明書・インストール先・`s3Key`）を消した形に移す（版の番号・確かめた・リリースした日時は残し、`downloaded` を `opened` に、`imageTag` は空にする）。

| 列名 | キー | 型 | 必須 | 制約 | 例 |
|---|---|---|---|---|---|
| リリース ID | `id` | 整数 | 必須 | 主キー | 1 |
| プロジェクト ID | `projectId` | 整数 | 必須 | 外部キー → projects | 1 |
| 版の番号 | `version` | 文字列 | 必須 | `vN.N.N`。プロジェクトの中で一意（BR-16） | v1.0.0 |
| イメージのタグ | `imageTag` | 文字列 | 任意 | デプロイが終わると入る。`{publicName}-{version}`。ECR のリポジトリ `factory-apps` のタグ（`INFRA_MODE=local` ではローカルのイメージのタグ）。空なら B-039 より前の配布版 | kintai-shukei-v1.0.0 |
| デプロイした日時 | `deployedAt` | 日時 | 任意 | デプロイが終わると入る | 2026-12-17T14:50:00+09:00 |
| 開いた | `opened` | 真偽 | 必須 | 「開く ↗」で公開した URL を開いた | 1 |
| 確かめた | `checked` | 真偽 | 必須 | 開いた後だけ 1（BR-15） | 1 |
| 通らない受け入れ条件を確かめた | `acceptanceAck` | 真偽 | 必須 | BR-13 | 0 |
| リリースした日時 | `releasedAt` | 日時 | 任意 | — | 2026-12-17T15:00:00+09:00 |

### 改善（improvements）

| 列名 | キー | 型 | 必須 | 制約 | 例 |
|---|---|---|---|---|---|
| 改善 ID | `id` | 整数 | 必須 | 主キー | 1 |
| プロジェクト ID | `projectId` | 整数 | 必須 | 外部キー → projects | 4 |
| B 番号 | `backlogNo` | 文字列 | 必須 | `B-NNN` | B-001 |
| 項目 | `text` | 文字列 | 必須 | 選んだときのバックログの 1 行 | 打刻の修正を申請できるようにする |
| 状態 | `status` | 文字列 | 必須 | `plan`（プロトタイプで確認・計画を承認する。B-182）・`built`（動作確認・修正。B-144）・`pending`（リリース待ち）・`released` | built |
| 計画の全文 | `planFull` | 文字列 | 必須 | 段階「プロトタイプで確認」のあいだは空（計画をまだ立てていない。B-182） | — |
| 計画を直した回数 | `planFixes` | 整数 | 必須 | 0 以上 | 1 |
| プレビューで動きを確かめた | `checked` | 真偽 | 必須 | 開いた後だけ 1（BR-14） | 0 |
| 次に進む段階 | `next` | 文字列 | 任意 | `review`・`another`（次の修正に取り組む）。`checked` が 0 なら空（BR-12・BR-14） | review |
| リリース ID | `releaseId` | 整数 | 任意 | 外部キー → releases（まとめて出した版） | — |
| 始めたときのコミット | `baseSha` | 文字列 | 任意 | 取り組み始めたときの作業場所の HEAD。6. のレビューの差分の起点（「いまの修正だけ」はこの改善の、「前にリリースした版から」はまだリリースしていない最初の改善の値。空なら「すべてのコード」と同じにする。B-092） | 3f9e6d3a… |

### AI サービスの設定（ai_settings）

| 列名 | キー | 型 | 必須 | 制約 | 例 |
|---|---|---|---|---|---|
| ID | `id` | 整数 | 必須 | 主キー（B-170） | 1 |
| 接続名 | `name` | 文字列 | 必須 | 一意。前後の空白を除いて 1〜50 文字（B-170） | 社内ゲートウェイ（本番） |
| 接続先 | `provider` | 文字列 | 必須 | `foundry`（Microsoft Foundry）・`anthropic`。保存した後は変えない（B-170） | anthropic |
| 使う接続 | `active` | 真偽 | 必須 | 1 つの行だけが真（BR-26。B-109） | true |
| エンドポイント | `endpoint` | 文字列 | Microsoft Foundry のとき必須 | `https://` で始まる。末尾の `/` は外して持つ（B-159） | https://gateway.example.com |
| モデル | `model` | 文字列 | 必須 | Anthropic: モデルの ID。Microsoft Foundry: 使うデプロイ（デプロイ名の一覧のどれか。B-159） | claude-opus-5-5 |
| モデルの一覧 | `models` | 文字列の配列（JSON） | Microsoft Foundry のとき必須 | Anthropic: 保存（作る・直す）と一覧の「接続を確かめる」で、保存する情報で接続を確かめたときに Models API で取ったモデルの ID。取れなければ前のまま（FR-07。B-109・B-170）。Microsoft Foundry: 保存するときに確かめて、デプロイの一覧の API（`{エンドポイント}/openai/deployments?api-version=2022-12-01`）で取ったデプロイ名の一覧。取れなければ入れたデプロイ名（コンマ区切りを分け、前後の空白を除き、重なりを除く）。1 つ以上（B-159・B-170） | ["claude-opus-5-5","claude-sonnet-5-5"] |
| 接続方式 | `apiFormat` | 文字列 | 任意 | Microsoft Foundry だけ。`openai`（Azure OpenAI の形。chat.completions に形を変えて送る）か `anthropic`（Anthropic の形。`{エンドポイント}/v1/messages` にそのまま送る）。空は `openai`（B-170 で列を足す前の行） | anthropic |
| API バージョン | `apiVersion` | 文字列 | 任意 | Microsoft Foundry だけ。`YYYY-MM-DD` か `YYYY-MM-DD-preview`。空は 2024-10-21 で問い合わせる。B-159 より前の Microsoft Foundry の行は、列を足したときに「未確認」に戻す（エンドポイントの形が変わったため。B-159） | 2024-02-01 |
| プロキシを通す | `useProxy` | 真偽 | 必須 | 真なら、タブ「プロキシ」のプロキシを保存してあるときに、この接続の問い合わせをプロキシに通す（B-170） | false |
| API キーの置き場 | `secretRef` | 文字列 | 必須 | Secrets Manager の名前（`factory/ai/c{id}`。B-170）。API キーの値はデータベースに持たない。接続を削除すると消す | factory/ai/c1 |
| 保存した人・日時 | `updatedBy`・`updatedAt` | 整数・日時 | 必須 | 外部キー → users | 2・2026-12-01T09:00:00+09:00 |
| 接続を確かめた日時 | `verifiedAt` | 日時 | 任意 | 接続できたときだけ入れる。保存（作る・直す）は接続できたときだけなので、保存すると入る。確かめて失敗する・プロキシの設定を保存し直す（`useProxy` が真の接続）と空に戻す（空は「未確認」か「接続できませんでした」。BR-26。B-170） | 2026-12-01T09:05:00+09:00 |
| 確かめて失敗した理由 | `verifyError` | 文字列 | 任意 | 自動の確かめ（起動・AI の処理の失敗の後）か「接続を確かめる」で失敗したときの理由。API キーを入れない | HTTP 401 |

B-170 の途中で作った `ai_settings` に `api_format` の列がなければ、バックエンドを起動したときに足す（空のままにし、Azure OpenAI の形として扱う）。

B-170 より前の `ai_settings`（主キーが `provider` のプロバイダごとの形。さらに前の `target` の形と、B-062 より前の `deployment` の列がある形も）は、引き継がない（2026-12-25 の利用者の答え）。バックエンドを起動したときに、残っていれば、すべての行の API キーのシークレットを消してから、テーブルを作り直す。管理者は、ウィザードで接続を作り直す。

B-076 で持っていた、プロジェクトの生成 AI の接続（`project_ai_settings`）は、B-082 でなくした。バックエンドを起動したときに、テーブルが残っていれば、`own` の行の API キーのシークレット（`factory/ai/p{projectId}`）を消してから、テーブルを消す。

B-039・B-061 で持っていた、管理者が登録したアプリのパス（`app_paths`）と、転送している前のパス（`projects.previous_path`）は、B-097 でなくした。バックエンドを起動したときに、残っていればテーブルと列を消す（リバースプロキシの振り分けに残った前のパスからの転送は、そのプロジェクトの次のデプロイで消える）。

B-091 で持っていた、管理者が登録したデプロイ先（`deploy_targets`）は、B-108 でなくした。バックエンドを起動したときに、残っていればテーブルを消す。

### プロキシの設定（proxy_settings）

B-162。ソフトウェアファウンドリのサーバから AI サービスへの接続に使うプロキシ。1 行だけ持ち、プロキシを使わないときは行を持たない。

| 列名 | キー | 型 | 必須 | 制約 | 例 |
|---|---|---|---|---|---|
| ID | `id` | 整数 | 必須 | 主キー。いつも 1 | 1 |
| プロキシホスト | `host` | 文字列 | 必須 | 名前か IP アドレス（英数字・`.`・`-`。253 文字まで。B-165） | proxy.example.com |
| ポート番号 | `port` | 整数 | 必須 | 1〜65535（B-165） | 8080 |
| ユーザ ID | `username` | 文字列 | 任意 | 認証を使うときだけ。128 文字まで。`:` を含まない。空なら認証しない | factory-svc |
| パスワードの置き場 | `secretRef` | 文字列 | 任意 | ID があるときだけ。Secrets Manager の名前（`factory/proxy`）。パスワードの値はデータベースに持たない | factory/proxy |
| 保存した人・日時 | `updatedBy`・`updatedAt` | 整数・日時 | 必須 | 外部キー → users。パスワードを読み直すかの目印にも使う | 2・2026-12-23T09:00:00+09:00 |

B-165 より前の `proxy_settings`（`url` に `http://（ホスト）:（ポート）` で持っていた）は、バックエンドを起動したときに、`host` と `port` に分けて作り直す。B-170 より前の列 `providers`（プロキシを使う接続）は、バックエンドを起動したときに消す（プロキシを通すかは、接続ごとの `ai_settings.useProxy`。B-170）。

### GitHub の設定（github_settings）

B-167。プロジェクトのファイルと履歴を置く GitHub の Organization と、使うかどうか。1 行だけ持つ。行がないときは、使う・Organization は `.env` の `GITHUB_ORG`・トークンは `factory/github` として動く（B-167 より前と同じ）。

| 列名 | キー | 型 | 必須 | 制約 | 例 |
|---|---|---|---|---|---|
| ID | `id` | 整数 | 必須 | 主キー。いつも 1 | 1 |
| 使う | `enabled` | 真偽 | 必須 | 偽なら、GitHub にリポジトリを作らず、push もリポジトリの名前の変更もしない | true |
| Organization | `org` | 文字列 | 任意 | 使うとき必須。英数字と `-`（先頭は英数字）。39 文字まで。使わないときも残す | example-corp |
| トークンの置き場 | `secretRef` | 文字列 | 任意 | 使うとき必須。Secrets Manager の名前（`factory/github`）。トークンの値はデータベースに持たない | factory/github |
| プロキシを通す | `useProxy` | 真偽 | 必須 | 既定 0。真で、タブ「プロキシ」のプロキシがあれば、GitHub の API と push をそのプロキシに通す（B-163） | false |
| 保存した人・日時 | `updatedBy`・`updatedAt` | 整数・日時 | 必須 | 外部キー → users。トークンを読み直すかの目印にも使う | 2・2026-12-23T09:00:00+09:00 |

GitHub を使わないあいだに作ったプロジェクトは、`projects.repoUrl` を持たない。使うに切り替えた後、次に履歴を残すときにリポジトリを作り、`repoUrl` を入れて、それまでの履歴をすべて push する。

プロジェクトの作業場所の宛先（`git remote` の `origin`）には、トークンを書かない（`https://github.com/（Organization）/（フォルダ名）.git`）。B-167 より前に `https://x-access-token:（トークン）@github.com/…` を書いた作業場所は、バックエンドを起動したときに、トークンのない宛先に書き直す（B-157）。

### 作ったアプリの生成 AI の接続（app_ai_settings）

B-194。汎用的な機能で「生成 AI の利用」（`appFeatures` の `ai`）を選んだプロジェクトの、作ったアプリが使う生成 AI の接続。プロジェクトごとに 1 行だけ持ち、入れていないときは行を持たない。ソフトウェアファウンドリ自身が使う接続（`ai_settings`）とは別のもの（FR-141）。プレビューと公開中のアプリのコンテナを起動するときに、環境変数 `APP_AI_*` にして渡す。`ai` を外しても行は残すが、渡さない。履歴の `snapshot` には入れない（戻しても変えない）。

| 列名 | キー | 型 | 必須 | 制約 | 例 |
|---|---|---|---|---|---|
| ID | `id` | 整数 | 必須 | 主キー | 1 |
| プロジェクト | `projectId` | 整数 | 必須 | 一意。外部キー → projects | 3 |
| 接続先 | `provider` | 文字列 | 必須 | `anthropic`・`foundry`（Microsoft Foundry の Anthropic の形） | anthropic |
| エンドポイント | `endpoint` | 文字列 | 任意 | `foundry` のとき必須。`https://` で始まる URL | https://gw.example.com/proxyanthropic |
| モデル | `model` | 文字列 | 必須 | 100 文字まで。Microsoft Foundry はデプロイ名 | claude-sonnet-5-5 |
| API キーの置き場 | `secretRef` | 文字列 | 必須 | Secrets Manager の名前（`factory/app-ai/p{projectId}`）。API キーの値はデータベースに持たない | factory/app-ai/p3 |
| 保存した日時 | `updatedAt` | 日時 | 必須 | — | 2026-12-27T10:00:00+09:00 |

プロジェクトを削除するときは、行と API キーの置き場も消す。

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
  created_on TEXT NOT NULL,
  totp_secret TEXT, -- B-152
  totp_enabled INTEGER NOT NULL DEFAULT 0 CHECK (totp_enabled IN (0, 1)),
  disabled INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0, 1)) -- B-002
);

CREATE TABLE sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL,
  totp_ok INTEGER NOT NULL DEFAULT 0 CHECK (totp_ok IN (0, 1)) -- B-152
);

CREATE TABLE projects (
  id INTEGER PRIMARY KEY,
  folder TEXT NOT NULL DEFAULT '' CHECK (folder = '' OR folder GLOB '[A-Za-z0-9_-]*' AND folder NOT GLOB '*[^A-Za-z0-9_-]*'),
  app_name TEXT NOT NULL DEFAULT '',
  owner_id INTEGER NOT NULL REFERENCES users(id),
  started_at TEXT NOT NULL,
  step INTEGER NOT NULL DEFAULT 1 CHECK (step BETWEEN 1 AND 6),
  stage INTEGER NOT NULL DEFAULT 0 CHECK (stage >= 0),
  checked INTEGER NOT NULL DEFAULT 0 CHECK (checked IN (0, 1)),
  density TEXT CHECK (density IN ('min', 'std', 'full')),
  design_system TEXT CHECK (design_system IN ('apple', 'material', 'digital', 'spindle')),
  proto_version INTEGER NOT NULL DEFAULT 0 CHECK (proto_version >= 0),
  preview_opened INTEGER NOT NULL DEFAULT 0 CHECK (preview_opened IN (0, 1)),
  failing_acceptance INTEGER NOT NULL DEFAULT 0 CHECK (failing_acceptance >= 0),
  released_version TEXT,
  public_name TEXT CHECK (public_name IS NULL OR (public_name GLOB '[a-z][a-z0-9-]*' AND public_name NOT GLOB '*[^a-z0-9-]*' AND length(public_name) BETWEEN 3 AND 30)),
  public_path TEXT CHECK ((public_name IS NULL) = (public_path IS NULL)),
  review_round INTEGER NOT NULL DEFAULT 0,
  test_round INTEGER NOT NULL DEFAULT 0,
  review_skipped INTEGER NOT NULL DEFAULT 0 CHECK (review_skipped IN (0, 1)),
  review_fixes INTEGER NOT NULL DEFAULT 0 CHECK (review_fixes >= 0),
  review_choice TEXT,
  review_ack INTEGER NOT NULL DEFAULT 0 CHECK (review_ack IN (0, 1)),
  test_ack INTEGER NOT NULL DEFAULT 0 CHECK (test_ack IN (0, 1)),
  repo_url TEXT,
  updated_at TEXT NOT NULL,
  intro_seen TEXT NOT NULL DEFAULT '[]',
  auto_mode INTEGER NOT NULL DEFAULT 0 CHECK (auto_mode IN (0, 1)),
  auto_inputs TEXT,
  auto_status TEXT CHECK (auto_status IN ('running', 'waiting', 'stopping', 'stopped', 'done')),
  auto_reason TEXT,
  app_features TEXT NOT NULL DEFAULT '[]'
);
CREATE UNIQUE INDEX projects_folder ON projects(folder) WHERE folder <> '';
CREATE UNIQUE INDEX projects_public_name ON projects(public_name) WHERE public_name IS NOT NULL;
CREATE UNIQUE INDEX projects_public_path ON projects(public_path) WHERE public_path IS NOT NULL;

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
  phase TEXT CHECK (phase IN ('1→10', '10→100')),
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
  base_sha TEXT,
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
  count INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0),
  lines TEXT NOT NULL DEFAULT '[]',
  result TEXT,
  error TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE UNIQUE INDEX jobs_one_running ON jobs(project_id) WHERE status = 'running';

CREATE TABLE job_events (
  id INTEGER PRIMARY KEY,
  job_id INTEGER NOT NULL REFERENCES jobs(id),
  level TEXT NOT NULL CHECK (level IN ('line', 'activity')),
  text TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX job_events_job ON job_events(job_id);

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

CREATE TABLE test_results (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  round INTEGER NOT NULL CHECK (round >= 1),
  code TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('acceptance', 'smoke')),
  text TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('passed', 'failed', 'missing')),
  why TEXT,
  listed INTEGER NOT NULL DEFAULT 1 CHECK (listed IN (0, 1))
);
CREATE INDEX test_results_round ON test_results(project_id, round);

CREATE TABLE releases (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  version TEXT NOT NULL CHECK (version GLOB 'v[0-9]*.[0-9]*.[0-9]*'),
  image_tag TEXT,
  deployed_at TEXT,
  opened INTEGER NOT NULL DEFAULT 0 CHECK (opened IN (0, 1)),
  checked INTEGER NOT NULL DEFAULT 0 CHECK (checked IN (0, 1)),
  acceptance_ack INTEGER NOT NULL DEFAULT 0 CHECK (acceptance_ack IN (0, 1)),
  released_at TEXT,
  UNIQUE (project_id, version),
  CHECK (checked = 0 OR opened = 1)
);

CREATE TABLE app_ai_settings (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL UNIQUE REFERENCES projects(id),
  provider TEXT NOT NULL CHECK (provider IN ('anthropic', 'foundry')),
  endpoint TEXT,
  model TEXT NOT NULL,
  secret_ref TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE proxy_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  host TEXT NOT NULL,
  port INTEGER NOT NULL CHECK (port BETWEEN 1 AND 65535),
  username TEXT,
  secret_ref TEXT,
  updated_by INTEGER NOT NULL REFERENCES users(id),
  updated_at TEXT NOT NULL
);
CREATE TABLE ai_settings (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  provider TEXT NOT NULL CHECK (provider IN ('foundry', 'anthropic')),
  active INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0, 1)),
  endpoint TEXT,
  model TEXT NOT NULL,
  models TEXT,
  api_version TEXT,
  api_format TEXT CHECK (api_format IN ('openai', 'anthropic')),
  use_proxy INTEGER NOT NULL DEFAULT 0 CHECK (use_proxy IN (0, 1)),
  secret_ref TEXT NOT NULL,
  updated_by INTEGER NOT NULL REFERENCES users(id),
  updated_at TEXT NOT NULL,
  verified_at TEXT,
  verify_error TEXT,
  CHECK (provider <> 'foundry' OR endpoint LIKE 'https://%')
);
CREATE UNIQUE INDEX ai_settings_active ON ai_settings(active) WHERE active = 1;
```

`improvements` は `releases` を参照するので、実際の作成の順は `releases` を先にする（上は読みやすさの順）。

## 4.3. 型定義（shared/types.ts）

フロントエンドとバックエンドの両方がこのファイルを `import type` で読む。型だけを置き、実行するコードは置かない。

```typescript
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
  publicName: string | null; publicPath: string | null;
  reviewRound: number; reviewSkipped: boolean; reviewFixes: number; reviewChoice: ReviewChoice | null; testRound: number; repoUrl: string | null; reviewAck: boolean; testAck: boolean; updatedAt: string; introSeen: Step[];
  autoMode: boolean; autoInputs: AutoInputs | null; autoStatus: AutoStatus | null; autoReason: string | null; // 自動モード（B-058）
  appFeatures: AppFeature[]; // B-181 作るアプリの汎用的な機能
}
export type AppFeature = 'login' | 'totp' | 'users' | 'roles' | 'audit' | 'csv' | 'ai'; // B-194 ai: 生成 AI の利用
export interface ReviewChoice { kinds: ReviewTarget[]; range: ReviewRange; } // B-101 6. で選んだレビューの対象と範囲
export type AutoStatus = 'running' | 'waiting' | 'stopping' | 'stopped' | 'done';
export interface AutoInputs { density: Density; } // 事前設定（B-097）
export interface ProjectFile { id: number; projectId: number; kind: FileKind; fileName: string; size: number; uploadedAt: string; }
export interface DataSheet { id: number; fileId: number; sheet: string; columns: string[]; rowCount: number; }
export interface Question { id: number; projectId: number; scene: 'interview' | 'specs'; no: number; category: string; text: string; options: string[]; answer: string | null; answeredAt: string | null; phase: SpecPhase | null; } // phase は 4. の実施するフェーズ（B-183）
export type SpecPhase = '1→10' | '10→100';
export interface HistoryEntry { id: number; projectId: number; at: string; step: Step; stage: number; text: string; commitSha: string; }
export interface StepTime { id: number; projectId: number; step: Step; improvementId: number | null; startedAt: string; endedAt: string | null; }
export interface ReviewItem { id: number; projectId: number; kind: ReviewKind; idx: number; title: string; path: string; }
export interface ProposalChange { where: string; before: string; after: string; }
export interface Proposal { id: number; reviewItemId: number; ask: string; changes: ProposalChange[]; status: 'proposed' | 'applied' | 'rejected'; }
export interface JobLine { text: string; state: 'done' | 'now' | 'todo'; counts: boolean; } // counts: 入ると処理数に 1 つ数える区切り（B-031・B-046）
export interface JobResult { error?: string; proposal?: ProposalView; [key: string]: unknown; } // error: 処理は終わったが、フッタに出すエラー（MSG-E45。B-042）
export interface Job { id: number; projectId: number; kind: string; title: string; status: JobStatus; percent: number; count: number; lines: JobLine[]; result: JobResult | null; error: string | null; startedAt: string; finishedAt: string | null; activity: string | null; }
export interface Finding { id: number; projectId: number; round: number; kind: FindingKind; code: string; text: string; why: string; isAcceptance: boolean; action: FindingAction; result: string | null; backlogNo: string | null; }
export interface Release { id: number; projectId: number; version: string; imageTag: string | null; deployedAt: string | null; opened: boolean; checked: boolean; acceptanceAck: boolean; releasedAt: string | null; }
export interface Improvement { id: number; projectId: number; backlogNo: string; text: string; status: ImprovementStatus; planFull: string; planFixes: number; checked: boolean; next: ImprovementNext | null; releaseId: number | null; baseSha: string | null; }
export interface AiSetting { id: number; name: string; provider: AiProvider; active: boolean; endpoint: string | null; model: string; models: string[] | null; apiVersion: string | null; apiFormat: AiFormat | null; useProxy: boolean; updatedBy: number; updatedAt: string; verifiedAt: string | null; verifyError: string | null; }

// ===== 画面に返す型（名称と計算で求める値を足したもの。〇〇View） =====
export type Phase = '0→1' | '1→10' | '10→100';
export interface Me { id: number; name: string; role: Role; mustChangePassword: boolean; aiReady: boolean; totp: 'setup' | 'verify' | null; } // aiReady: ソフトウェアファウンドリの設定の接続を確かめてある（BR-26。管理者のログインで SC-14 を開く。B-082）。totp: 2 段階認証の登録（setup）かコード（verify）がまだ。済んでいれば null（BR-45。B-152）
export interface TotpSetup { qr: string; secret: string; } // B-152 qr: QR コードの画像（data URL）。secret: 手で入れる鍵（Base32）
export interface ProjectCard { id: number; folder: string; appName: string; phase: Phase; phaseLabel: string; step: Step; stepName: string; stepsDone: boolean[]; note: string; startedAt: string; updatedAt: string; archived: boolean; refs: ProjectRefs; }
export interface ProjectRefs { repoName: string | null; appUrl: string | null; appDataName: string | null; } // アーカイブ・削除のダイアログに出す名前。repoName: GitHub のリポジトリ名（作った後）、appUrl: 公開中のアプリの URL（デプロイの後）、appDataName: 作ったアプリのデータのフォルダの名前（B-075）
export interface ProjectFileView extends ProjectFile { sheets: DataSheet[]; }
export interface ReleaseView extends Release { checkLabel: string; failingAcceptance: FindingView[]; url: string | null; } // url は公開した URL（デプロイの後）
export interface ImprovementView extends Improvement { canChooseNext: boolean; }
export interface ProjectView extends Project {
  ownerName: string; phase: Phase; stepName: string; stageNames: string[]; readOnly: boolean; runningJobId: number | null;
  canAdvance: boolean; guide: string; previewUrl: string | null; prototypeUrl: string | null; nextVersion: string; files: ProjectFileView[];
  historyCount: number; isImproving: boolean; currentImprovement: ImprovementView | null; currentRelease: ReleaseView | null; publishUrl: string; refs: ProjectRefs;
  reviewDone: boolean; testDone: boolean; pendingCount: number; checkError: string[]; aiReady: boolean;
  reviewPrevious: { round: number; total: number; fixed: number; left: number; skipped: number; added: number } | null; reviewLeft: Finding[]; // reviewPrevious: もう一度のレビューの前の回の結果（round: いまのレビューの何回目か。added: 新しく見つかった指摘。B-133）。reviewLeft: 残したまま「次へ」を押したレビューの指摘（BR-41。B-101）
  stageKey: 'review' | 'test' | 'release' | null; // 段階の画面（B-135。B-144 で 5. と 6. の番号はそろったが、1.〜4. と分けるために残す）
  intro: StepIntro; showIntro: boolean; // intro: いまのステップのはじめの説明。showIntro: 自動で出す（作った人で、まだ見せていない。BR-31。B-044）
  appAiSaved: boolean; // 作ったアプリの生成 AI の接続を保存した（FR-141。B-194）
}
export interface StepIntro { title: string; summary: string; flow: { name: string; text: string }[]; done: string; } // 文は docs/design-features.md の SC-02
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
export type AppAiProvider = 'anthropic' | 'foundry'; // B-194
export interface AppAiSetting { id: number; projectId: number; provider: AppAiProvider; endpoint: string | null; model: string; secretRef: string; updatedAt: string; } // B-194 作ったアプリの生成 AI の接続（API キーの値は持たない）
export interface AppAiSettingView { provider: AppAiProvider | null; endpoint: string | null; model: string | null; hasKey: boolean; updatedAt: string | null; } // B-194 API キーの値は返さない
export interface ProxySettingView extends ProxySetting { hasPassword: boolean; } // パスワードの値は返さない
export interface UserView { id: number; loginId: string; name: string; role: Role; createdOn: string; status: '仮のパスワード' | '使用中' | '無効'; totp: boolean; projects: number; } // totp: 2 段階認証を登録済み（B-152）。projects: 作ったプロジェクトの数（B-002）
export interface UserCreated { user: UserView; temporaryPassword: string; }
export interface AiTestResult { ok: boolean; message: string; models?: string[]; } // models: 接続できたときに Models API で取ったモデルの ID（B-087・B-109）

// ===== 画面から送る型（〇〇Input） =====
export interface LoginInput { loginId: string; password: string; }
export interface PasswordInput { currentPassword: string; newPassword: string; }
export interface ProjectNameInput { folder: string; appName: string; auto?: { mode: boolean; inputs: AutoInputs | null }; } // auto: 実行モードと事前設定（B-058・B-097）
export interface StageInput { next: 'fix' | 'review' | 'test' | 'release'; } // fix: 5. の段階「動作確認」から「修正」へ（B-135）
export interface DensityInput { density: Density | null; }
export interface AnswerInput { questionId: number; choices: string[]; free: string; phase?: SpecPhase; } // choices は QuestionView.choices から選んだもの（BR-28）。phase は 4. で必須（B-183）
export interface DesignSystemInput { designSystem: DesignSystem | null; } // PUT /design-system は null で戻る（B-131）
export interface FixInput { text: string; }
export interface AppFeaturesInput { features: AppFeature[]; } // B-181
export interface FullTextInput { full: string; }
export interface CheckInput { checked: boolean; }
export interface ReviewPositionInput { index: number; } // 1. のいまの段階（0〜4。B-072・B-181）・4. のいまの内容（0〜4。B-054・B-102）
export type TestCaseKind = 'acceptance' | 'smoke';
export interface RepoFile { path: string; size: number; } // プロジェクトのリポジトリ（作業場所の HEAD）のファイル（FR-124。B-130）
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
export interface AiSettingInput extends ReauthInput { provider?: AiProvider; id?: number; name?: string; endpoint?: string; apiKey?: string; model?: string; apiVersion?: string; apiFormat?: AiFormat; deployments?: string; useProxy?: boolean; } // B-170 provider: 作るときと作る前の確かめで必須（直すときは保存したもの）。id: 直す前の確かめで、空の API キーに保存したものを使う。name: 保存で必須。apiVersion・deployments（コンマ区切り）は Microsoft Foundry だけ（B-159）
export interface AppAiSettingInput { provider?: AppAiProvider; endpoint?: string; apiKey?: string; model?: string; } // B-194 apiKey が空なら保存したものを使う
export interface ProxySettingInput extends ReauthInput { host?: string; port?: number | string; useAuth?: boolean; username?: string; proxyPassword?: string; } // B-162 host が空なら消す。useAuth が偽なら ID とパスワードを消す（B-165）。proxyPassword が空なら保存したものを使う
export interface UserInput extends ReauthInput { loginId: string; name: string; role: Role; }
export type ReviewTarget = 'code' | 'security'; // B-092
export type ReviewRange = 'release' | 'improvement' | 'all';
export interface ReviewInput { kinds?: ReviewTarget[]; range?: ReviewRange; } // 6. のレビューだけ

// ===== 共通（エラーの本文） =====
export interface ApiErrorBody { error: string; details?: string[]; field?: 'password'; } // field: 誤りを出す入力欄（BR-33 のパスワードの入れ直し。B-056）

// ===== バックエンドの処理の記録（システム管理「コンソール」。FR-10） =====
export type ConsoleKind = 'info' | 'cmd' | 'ai' | 'http' | 'error';
export interface ConsoleLine { no: number; at: string; kind: ConsoleKind; text: string; projectId: number | null; appName: string | null; folder: string | null; } // projectId: その行を記録したプロジェクトの API・処理（B-139）。folder: プロジェクト名（タブで同じアプリ名を見分ける。B-140）
```

## 4.4. 取り込みと書き出しの規則

このソフトウェアファウンドリは、いまの業務のデータを取り込まない。業務担当者が置くファイルは、次の順に確かめ、問題はまとめて返し、1 件でもあれば何も置かない。

1. 形式: 拡張子（アプリ原案は .docx・.pdf・.md、業務データは .xlsx・.csv）と大きさ（20 MB まで）。違えば 400（MSG-E11）・413（MSG-E12）
2. 読めるか: Excel はシートごとに 1 行目を列の名前、2 行目からを行として数える。CSV は UTF-8（BOM 付きでもよい）か Shift_JIS として読む。読めなければ 400（MSG-E13）。アプリ原案は、AI に渡す文字を取り出せるか（.docx・.pdf）を確かめる
3. 名前の重複: 同じ種類で同じファイル名なら置き換える（前のファイルは履歴から戻せる）

書き出し: ソフトウェアファウンドリの書き出しは、プロジェクトのリポジトリ（GitHub）と、作ったアプリのイメージ（ECR の `factory-apps`。B-039）と、利用状況の CSV（管理者。B-009）の 3 つ。利用状況の CSV は UTF-8（BOM 付き。Excel で開いて文字化けさせないため）・改行は CRLF・値に `,`・`"`・改行があれば `"` で囲み、`"` は `""` にする。1 行目は列の名前（アプリ名・プロジェクト名・業務担当者・1. 初期設定・情報入力〜6. アプリ改善・初版をリリースした日・6. からのリリースの回数）で、2 行目からが画面の表と同じ行・同じ値（時間は小数 1 けた、進行中は「進行中」、まだは空）。値が `=`・`+`・`-`・`@` で始まるときは、前に `'` を付ける（Excel に式として読ませないため）。リポジトリには、直すたびにコミットして push する。業務担当者は、リポジトリを複製すればローカルで続けられる。

プロジェクトの削除（BR-32。B-051）: アーカイブしたプロジェクトを削除するときは、(1) プレビューを止め、(2) リポジトリがあれば名前を `プロジェクト名-deleted-YYYYMMDDHHmmss`（削除した日時。日本時間）に変え（`INFRA_MODE=local` では `data/workspaces/` の下のリモートのフォルダの名前を変える）、(3) 1 つのトランザクションで、そのプロジェクトを参照する行（`project_files`・`data_sheets`・`questions`・`history`・`step_times`・`review_items`・`proposals`・`jobs`・`job_events`・`findings`・`test_results`・`releases`・`improvements`）と `projects` の行を消し、(4) 作業場所のフォルダを消す。(2) に失敗したら、何も消さずに断る。公開中のアプリがあれば（B-039）、(1) の前に、作ったアプリのデータのフォルダ `data/apps/{publicName}/` の名前を `{publicName}-deleted-YYYYMMDDHHmmss` に変え（失敗したら何も消さずに断る）、コンテナとリバースプロキシの振り分けを消す。ECR のイメージと、名前を変えたデータのフォルダは消さない。

データベースのバックアップと戻し方・引き継ぎ:

- 毎日 1 回、`better-sqlite3` の `backup()` で `data/backup/app-YYYY-MM-DD.db` を作り、S3 に送る。S3 には 30 日分残す【推測】（PRD 1.10.）。アプリからバックアップを削除しない（S3 のライフサイクルで消す）
- 社内の環境へのデプロイ（B-153）では、ソフトウェアファウンドリを入れ替える前に、同じ `backup()` で `data/backup/pre-deploy-YYYYMMDD-HHMMSS.db` を作る（S3 には送らない。EBS のスナップショットで守る）。`data/backup/` の 30 日より古いファイルは、毎日のバックアップのときに消える
- 戻すときは、ソフトウェアファウンドリを止めて、S3 のバックアップを `data/app.db` に置き換えてから起動する。プロジェクトのファイルは GitHub にあるので、作業場所は起動のときにリポジトリから複製し直す
- 公開中のアプリのデータ（`data/apps/{publicName}/`。作ったアプリが SQLite などのファイルで持つ）は、データベースのバックアップに入れず、EC2 の EBS のスナップショットを毎日取って守る（Amazon Data Lifecycle Manager。7 日分【推測】）。戻すときは、スナップショットから作ったボリュームのそのフォルダを写し、そのアプリをデプロイし直す（B-039）
- 業務担当者が異動・退職したときは、プロジェクトのリポジトリを引き継ぐ（企画書 6.）。異動・退職でリポジトリを引き継がずにソフトウェアファウンドリで続けるときは、管理者が利用者リストで作ったプロジェクトを付け替え、前の人を無効にする（FR-138・BR-46。B-002）
- 採らなかった方法: プロジェクトのファイルをデータベースに入れる … 引き継ぎとローカルでの開発に GitHub を使う（企画書 6.）ので、ファイルは 1 か所（リポジトリ）にする

### 日付の扱い

- アプリの中とデータベースでは、日付を `YYYY-MM-DD` の文字列で扱う
- `Date` の `toISOString()` で日付の文字列を作らない。日本時間の日付が UTC に直されて 1 日前になる。年・月・日（`getFullYear()` / `getMonth()` / `getDate()`）から作る
- 「今日」は、バックエンドの PC の日付（日本時間）から同じ方法で求める。期限などの判定もバックエンドで行う。サーバのタイムゾーンは `Asia/Tokyo` にする
- 日時は、同じく日本時間の `YYYY-MM-DDTHH:mm:ss+09:00` で持ち、画面には `YYYY-MM-DD HH:mm` で出す

### 計算で求める値（データには持たない）

| 値 | 求め方 | 使う場所 |
|---|---|---|
| フェーズ（`phase`） | `step` が 1〜3 なら 0→1、4・5 なら 1→10、6 なら 10→100 | SC-01・SC-02・SC-12・SC-13 |
| フェーズのラベル（`phaseLabel`） | 「0→1 プロトタイピング」「1→10 初版を作る」「10→100 改善を続ける」 | SC-01 |
| 終えたステップ（`stepsDone`） | `step` より小さいステップは完了 | SC-01・SC-02 |
| 密度ごとの質問の数（`densityCounts`） | 1. のチェックで AI が見積もった、分からない項目の数から求める（最小 ≤ 標準 ≤ しっかり） | SC-04 |
| 残りの質問の数（`left`） | 質問の数 − 答えた数 | SC-04 |
| 次に押せるか（`canAdvance`） | BR-05・BR-06 の終わりの条件（1. は最後の段階（`stage` が 2）でチェック済み、2. はすべて答えた、3. は版が 1 以上、4. は最後の内容まで進んだ（`stage` が 3）、5.・6. はリリースの段階（`stage` が 6。B-135・B-144）で `checked` のリリースがあり、通らない受け入れ条件があれば `acceptanceAck`） | SC-02 |
| 段階の画面（`stageKey`） | 5.・6. の `stage` 4・5・6 を `review`・`test`・`release`、ほかは空（B-135・B-144） | SC-02 |
| 見つけた回（`firstRound`） | いまのレビューで、同じ番号（0 の付け方の違いは同じとみなす）の指摘が初めて出た回を、いまのレビューの 1 回目から数えたもの（B-133） | SC-08・SC-10 |
| 前の回の結果（`reviewPrevious`） | もう一度のレビューの後に、前の回の指摘の数・直ったもの・残ったもの・修正しないものと、新しく見つかった指摘の数・いまの回（いまのレビューの何回目か）（BR-41。B-101・B-133） | SC-08 |
| 読むだけ（`readOnly`） | 開いた人が作った人でなく、管理者のとき | SC-02 |
| 次の版の番号（`nextVersion`） | 初めては v1.0.0。それ以降は、最後の版の 2 けた目を 1 つ上げ、3 けた目を 0 にする（BR-16） | SC-10 |
| ステップの時間（`hours`） | プロジェクト・ステップごとの `endedAt − startedAt` の合計（時間、小数 1 けた）。`endedAt` が空の行があれば進行中。期間（`from`・`to`）を入れたときは、`startedAt` の日付がその期間の行だけを数え、そういう行のないプロジェクトは表に出さない（BR-48。B-009） | SC-13 |
| 2 時間以上（`slow`） | ステップの時間 ≥ 2.0 | SC-13 |
| 初版をリリースしたプロジェクト（`releasedCount`） | `releases` に `releasedAt` のある行があるプロジェクトの数。期間を入れたときは、いちばん早い `releasedAt`（初版）の日付がその期間のもの。分母の `projectCount` は表の行の数 | SC-13 |
| 使い続けられたアプリ（`continuedCount`） | `releasedAt` のある行が 2 つ以上ある（初版の後に 6. からもリリースした）プロジェクトの数。期間を入れたときは、2 つ目からの `releasedAt` の日付のどれかがその期間のもの（PRD 1.2. の成功の指標。BR-48。B-009） | SC-13 |
| 初版をリリースした日（`firstReleasedOn`）・6. からのリリースの回数（`laterReleases`） | いちばん早い `releasedAt` の日付と、`releasedAt` のある行の数 − 1（期間で切らない。B-009） | SC-13（CSV） |
| リリースまでの時間（平均）（`avgReleaseHours`） | 初版をリリースしたプロジェクト（期間を入れたときは、その期間に初版をリリースしたもの）の、ステップ 1.〜5. の時間の合計（期間で切らない）の平均 | SC-13 |
| いちばん時間がかかっているステップ（`slowestStep`） | 表のプロジェクトのステップごとの時間の合計がいちばん大きいステップ | SC-13 |
| 確かめる文（`checkLabel`） | 前にデプロイした版（`imageTag` があり `releasedAt` がある行）がなければ「公開した URL を開いて確かめた」、あれば「開いて、前の版のデータが残っていることを確かめた」 | SC-10 |
| 公開した URL（`url`） | `PROXY_CONTAINER` があれば（AWS の環境・Compose のテスト）`{publicPath}/`、なければ（`npm run dev`）`http://localhost:{APP_PORT_BASE + プロジェクト ID}{publicPath}/` | SC-10 |
| 公開する URL の名前（デプロイの前） | `publicName` があればそれ。なければプロジェクト名を英小文字にし、`_` を `-` にしたもの。それが英小文字で始まる 3〜30 文字の英小文字・数字・`-` でないか、`app-数字` の形か、ほかのプロジェクトの `publicName` と重なるときは `app-{プロジェクト ID}`（BR-34。B-097） | SC-10 |
| 公開する URL（`publishUrl`） | 上の名前のパス `/factory/apps/{名前}`（デプロイしたことがあれば `publicPath`）で、公開した URL（`url`）と同じ形にしたもの（B-097） | SC-10 |
| 次の B 番号 | プロジェクトの `docs/backlog.md` と `findings.backlogNo`・`improvements.backlogNo` の最大番号 + 1（BR-17） | SC-11・SC-08・SC-09 |
| 分類の名前（`categoryName`） | レビューの指摘で、番号が SR で始まれば「セキュリティレビュー」、それ以外は「コードレビュー」。テストの指摘は空（B-030） | SC-08 |
| 説明を自動で出すか（`showIntro`） | 開いた人が作った人で、`introSeen` にいまのステップがない（BR-31） | SC-02 |
| ガイド（`guide`） | ステップと段階ごとに決まった文（`docs/design-features.md` の各画面） | SC-02 |
