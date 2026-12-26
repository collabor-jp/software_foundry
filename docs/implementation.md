# 技術スタックと実装方針

## 5.1. 技術スタック

| 区分 | 技術 | 選んだ理由 |
|---|---|---|
| ランタイム | Node.js（LTS 版） | フロントエンドとバックエンドを TypeScript で統一できる |
| 言語 | TypeScript（`typescript`。`strict: true`） | 型をフロントエンドとバックエンドで共有し、`AIコーディングエージェント` の書き間違いを型の検査で見つける |
| フロントエンド | React + Vite（`react`・`react-dom`・`vite`・`@vitejs/plugin-react`） | 画面操作が中心の業務アプリに向く。Vite の proxy で CORS の設定が要らない |
| スタイル | Tailwind CSS v4（`tailwindcss`・`@tailwindcss/vite`） | クラス名だけで見た目を整えられる。他の UI ライブラリは使わない。配色とフォント（M PLUS 1p）は `docs/design-features.md` の「2.3. 共通レイアウト」の値を `@theme` に置く |
| バックエンド | Express（`express`。TypeScript） | 最小の構成で REST API を作れる |
| 開発時の実行 | `tsx`（`tsx watch`） | TypeScript をビルドせずに実行し、保存のたびに再起動できる |
| データベース | SQLite3（`better-sqlite3`） | データベースのサーバが要らず、データは 1 つのファイルに入る。API が同期で、トランザクションを短く書ける。企業ごとの環境で数十人なら足りる |
| テスト | Playwright（`@playwright/test`） | API のテストと画面のテストを 1 つの仕組みで書ける |
| ファイルの受け取り | `multer`（メモリに置く） | multipart のアップロードを、ディスクに保存せずに受け取れる |
| 業務データを読む | `exceljs` | .xlsx と .csv のシート・列の名前・行の数を読める |
| アプリ原案を読む | `mammoth`（.docx）・`pdf-parse`（.pdf） | AI に渡す文字を取り出す |
| AI サービス（Anthropic・Microsoft Foundry） | `@anthropic-ai/claude-agent-sdk` | Claude Code と同じエージェントの仕組みを API から使える。Microsoft Foundry の Claude にも、環境変数を切り替えるだけでつなげる（手順書が AOAI の環境で Claude Code を使うやり方と同じ。B-062） |
| 文書の表示 | `marked`（フロントエンド） | 4.・5.・6. で、AI が作った Markdown の全文を、見出し・箇条書き・表を整形して全文の横に出す（B-072）。中の HTML は文字のまま出し、リンクは http・https だけにする設定で使い、HTML を安全にするライブラリは足さない |
| GitHub | `@octokit/rest` と git コマンド | リポジトリを作る（API）、コミット・push・前の状態に戻す（git） |
| 2 段階認証の QR コード | `qrcode`（バックエンド。型は `@types/qrcode`） | 認証アプリに登録する `otpauth://` の URI を、画像（data URL）にして画面に渡せる。コードの確かめ（RFC 6238）は `node:crypto` で書き、ライブラリを足さない（2026-12-23 の利用者の判断。B-152） |
| AWS | `@aws-sdk/client-s3`・`@aws-sdk/client-ecr`・`@aws-sdk/client-secrets-manager` | バックアップ、作ったアプリのイメージを ECR に push するためのログインのトークン（B-039）、API キーを持つ |
| AI の作業の隔離 | Docker（サーバに入れる。npm のライブラリではない） | AI が動かすコマンドを、プロジェクトの作業場所だけが見えるコンテナに閉じ込める |
| ソフトウェアファウンドリを動かす（AWS の環境） | Docker Compose（`compose.yaml`・`infra/factory.Dockerfile`） | サーバに Node.js・依存関係・画面のビルド・systemd の設定を用意せずに、ソフトウェアファウンドリを起動し、止まったら起動し直せる（B-027）。開発は `npm run dev` のまま |
| イメージを置く（AWS の環境） | Amazon ECR・`docker buildx`（弊社の開発のパソコン）・`amazon-ecr-credential-helper`（サーバ） | サーバが npm・Docker Hub・mcr に届かなくても、IAM ロールで ECR から取って起動できる（B-055） |
| 社内の環境へのデプロイ | GitHub Actions（`.github/workflows/deploy.yml`）・AWS CodeBuild（Actions のランナ、または PC から始めるビルド）・AWS CodeConnections・AWS Systems Manager の Run Command（`infra/deploy-pipeline.yaml` の CloudFormation）・PowerShell と AWS CLI（`infra/deploy.ps1`。npm のライブラリではない） | 利用企業の PC に Docker が無くても、利用企業の GitHub への push か、PC のスクリプトで、利用企業の AWS の中でイメージを作ってデプロイできる。AWS に外から入る口と、長く使えるアクセスキーを作らない（B-141）。GitHub への接続を作れない企業は PC のスクリプトで出す（B-158） |
| リバースプロキシ（AWS の環境） | nginx（公式のイメージに設定を入れた `infra/proxy.Dockerfile`。npm のライブラリではない） | 社内の ALB から 1 つのパス（`/factory`）で受け、ソフトウェアファウンドリと作ったアプリに振り分ける。ソフトウェアファウンドリを更新しても作ったアプリを止めない。HTTPS は ALB が受けるので、自動の HTTPS を持つ Caddy は要らず、IT 部門になじみがある（B-056） |
| 検証用の環境を作る | AWS CloudFormation（`infra/verify-env.yaml`。npm のライブラリではない） | 社内と同じ制約の環境を、別のアカウントに 1 コマンドで作り、使わないときは 1 コマンドで消せる（B-055） |
| 社内の環境の土台を作る | AWS CloudFormation（`infra/company-env.yaml`。npm のライブラリではない） | 共有のサブネットと ALB の下に、ソフトウェアファウンドリの分だけを作り、流し直しても二重にならず、スタックを消せば共有の ALB に足したルールも外れる（B-154） |
| 公開中のアプリのベースのイメージ | `node:22-bookworm-slim`（`APP_BASE_IMAGE`。AWS の環境では ECR に写したもの） | 作ったアプリを、Node の小さなイメージにまとめて動かす（B-039） |
| コードのリンター | Oxlint（`oxlint`。プロジェクト直下の devDependencies。設定は `.oxlintrc.json`） | Rust 製で ESLint より桁違いに速く、AI が編集するたびに hook で流しても待たない。全部のカテゴリとプラグインを有効にし、設計と矛盾するルールだけを外す（docs/coding-conventions.md 6.8.。B-190） |
| 構文のパターンの検査と検索 | ast-grep（`@ast-grep/cli`。設定は `sgconfig.yml`、ルールは `lint/ast-grep/rules/`） | Rust 製で速く、プロジェクト固有の決まり（責務の分け方・SQL・ログ・テストの名前）を YAML の構文パターンで書ける。AI が構文で探し・置き換えるのにも使う（B-190） |
| 文書のリンター | textlint（`textlint`）と `textlint-rule-prh`（辞書は `lint/prh.yml`） | docs/・README.md・CLAUDE.md の表記のゆれ（カタカナの長音・ソフトウェアファウンドリの略し方）を、編集のたびに機械で見つける。Rust 製の代わりがない（B-190） |

- ライブラリのバージョンは、作成時点の最新の安定版を `package.json` と `package-lock.json` に固定する。独自の判断で上げない
- 上の表にないライブラリ（UI 部品・状態管理・ルータ・日付・バリデーション・ORM のライブラリなど）は追加しない。追加が必要なら、理由を説明して確認を得る
- パスワードのハッシュとセッションのトークンは、Node.js の `node:crypto`（scrypt・randomBytes）で作る
- AI サービスへの問い合わせをプロキシに通すとき（B-162）は、Node.js の `node:http`（CONNECT）と `node:tls` で送る。Node.js の `fetch` はプロキシを使うのに `undici` のライブラリを足す必要があり、足さずに済むため

**採らなかった技術**

- shadcn/ui などの UI 部品ライブラリ … 依存を増やさず、Tailwind CSS だけで足りるため。部品のコードがプロジェクトに大量に入り、把握する範囲が広がる
- Next.js … 画面とバックエンドを 1 つにまとめる構成で、「フロントエンドとバックエンドを分ける」構成と合わないため
- PostgreSQL（RDS）などのサーバ型のデータベース … 企業ごとの環境で数十人、サーバ 1 台の間は、データベースのサーバを別に動かす必要がないため
- Prisma などの ORM … 依存を増やさず、SQL を直接書けば足りるため
- Claude Code（CLI）を子のプロセスで動かす … ソフトウェアファウンドリは Claude Code を直接操作しないことが必須（インタビュー記録）
- WebSocket・Server-Sent Events で進み具合を送る … 1 秒ごとに `GET /api/jobs/:jobId` を取れば足り、仕組みが簡単なため
- Passport などのログインのライブラリ … ID とパスワードだけなら `node:crypto` とクッキーで足りるため。SSO（B-001）を作るときに考える
- `xlsx`（SheetJS）… npm に出ている版が古く、`exceljs` で足りるため

## 5.2. ディレクトリ構成

```markdown
software_foundry/
├── backend/
│   ├── package.json
│   ├── tsconfig.json
│   ├── starter-kit/               # 作業場所に置く手順書のスターターキット（CLAUDE.md・.claude/skills/・docs/requirements-design-template.md。B-064）
│   └── src/
│       ├── index.ts               # Express の起動（開発は 127.0.0.1:3001）、ログインの確かめ、画面の配信、共通のエラー処理
│       ├── routes.ts              # API の定義
│       ├── auth.ts                # パスワードのハッシュ・セッション・役割
│       ├── store.ts               # 業務ルール・ステップと段階の進め方・名称の解決・計算で求める値・トランザクションの指示
│       ├── db.ts                  # データベースの接続・テーブルの作成・SQL・バックアップ
│       ├── jobs.ts                # 時間がかかる処理（1 プロジェクト 1 つずつ）と進み具合
│       ├── auto.ts                # 自動モード（処理が終わるたびに、次の操作を store.ts で行う。B-058）
│       ├── workspace.ts           # 作業場所・git・GitHub・隔離のコンテナ・バックログの読み書き
│       ├── files.ts               # アップロードの受け取り・業務データとアプリ原案を読む
│       ├── preview.ts             # プレビューのプロセスと中継・プロトタイプの配信
│       ├── apps.ts                # 公開中のアプリ（イメージ・ECR・コンテナ・リバースプロキシの振り分け。B-039）
│       ├── aws.ts                 # S3・ECR・Secrets Manager（INFRA_MODE=local ではローカルで代わりをする）
│       ├── ai/
│       │   ├── provider.ts        # AI サービスの選択（AI_PROVIDER=fake でテスト用に差し替え）
│       │   ├── anthropic.ts       # Claude Agent SDK（Anthropic と Microsoft Foundry）。CLI を隔離のコンテナで動かす
│       │   ├── relay.ts           # AI のコンテナから AI サービスへの中継（API キーを付ける。B-063）
│       │   ├── aoai.ts            # Microsoft Foundry（社内のゲートウェイ）の chat.completions と Messages API の形の変換（B-159）
│       │   ├── proxy.ts           # AI サービスへの問い合わせを、設定のプロキシ（HTTP の CONNECT）に通す（B-162）
│       │   ├── fake.ts            # テスト用の偽の AI（決まった応答・届いた問い合わせの記録）
│       │   └── prompts/           # 工程ごとに、どのスキルのどの手順をするか・結果の JSON の形・作ったアプリの決まり（B-064）
│       ├── errors.ts              # エラーの種類
│       └── messages.ts            # エラーの文言
├── .claude/
│   ├── settings.json              # hook と、コマンドの許可（Git に入れる。B-190）
│   ├── hooks/                     # 編集の後（post-edit.mjs）・コマンドの前（pre-bash.mjs）・ターンの終わり（stop.mjs）の検査（B-190）
│   ├── agents/                    # 観点ごとのレビュー役のエージェント（B-190）
│   └── skills/
├── lint/
│   ├── ast-grep/rules/            # ast-grep の独自のルール（tests/ にルールのテスト）
│   └── prh.yml                    # textlint の表記の辞書
├── data/                          # サンプルデータ（sample/）・データベース（app.db）・作業場所（workspaces/）・バックアップ（backup/）
├── docs/                          # 要件定義書・設計書（8 ドキュメント）・画面イメージ・企画書・質疑の記録
├── e2e/                           # Playwright のテスト
├── frontend/
│   ├── package.json
│   ├── tsconfig.json
│   ├── vite.config.ts             # React・Tailwind のプラグイン、/api と /preview の proxy（→ 3001）
│   ├── index.html
│   └── src/
│       ├── main.tsx
│       ├── index.css              # @import "tailwindcss"; と @theme（配色・フォント）
│       ├── App.tsx
│       ├── api.ts                 # API の呼び出しと ApiError、進み具合の取得
│       ├── format.ts              # 日付・日時・時間の表示の整形
│       ├── components/            # ヘッダ・左のメニュー・Stepper・ガイド・ボタンの帯・フッタ・ダイアログ・処理中のモーダル・タブ
│       ├── projects/              # SC-00・SC-01
│       ├── steps/                 # SC-02〜SC-12
│       └── admin/                 # SC-13〜SC-15
├── infra/
│   ├── factory.Dockerfile         # ソフトウェアファウンドリのコンテナ（Node.js・git・docker の CLI・ビルドした画面。B-027）
│   ├── sandbox.Dockerfile         # AI の作業の隔離のコンテナ（Node.js・git・Playwright のブラウザ・SDK の CLI）
│   ├── verify-env.yaml            # 検証用の環境（社内と同じ制約。別のアカウント）の CloudFormation のテンプレート（B-055）
│   ├── verify-up.sh・verify-down.sh # 検証用の環境を作ってデプロイする・消す（弊社の Mac。B-107）
│   ├── company-env.yaml           # 社内の環境の土台（共有のサブネットと ALB の下の EC2・ECR・S3 など）の CloudFormation のテンプレート（B-154）
│   ├── deploy-pipeline.yaml       # 社内の環境のデプロイの仕組み（CodeBuild のプロジェクトとロール。Source=github・s3）の CloudFormation のテンプレート（B-141・B-158）
│   ├── deploy-build.sh            # CodeBuild で流す社内の環境へのデプロイ（イメージを作る・EC2 を入れ替える・ALB の healthy を待つ）。deploy.yml と PC から始めたビルドが流す（B-158）
│   ├── deploy.ps1                 # 利用企業の PC から社内の環境へデプロイする（origin/main のコミットを S3 に置いて CodeBuild を始め、結果を出す。B-158）
│   ├── deploy-remote.sh           # EC2 で流すデプロイの手順（.env のイメージを書き換え、compose pull・up -d）。verify-up.sh と deploy-build.sh が SSM で流す（B-141）
│   └── README.md                  # イメージの作り方と写し方、検証用と企業ごとの環境の作り方（Ubuntu の EC2・ECR・Docker Compose・ALB・S3・ECR・EBS のスナップショット・Secrets Manager・GitHub の接続）
├── .github/workflows/deploy.yml   # main への push で、社内の環境の CodeBuild で infra/deploy-build.sh を流す。変数 FACTORY_CODEBUILD_PROJECT のないリポジトリでは動かない（B-141）
├── shared/
│   └── types.ts                   # 画面と API の共通の型
├── compose.yaml                   # AWS の環境でソフトウェアファウンドリを動かす（ECR のイメージ・docker.sock・host のネットワーク・data/ を同じパスで。B-027・B-055）。イメージの /app/compose.yaml にも入れる
├── .dockerignore                  # イメージに入れないもの（node_modules・data・.git など）
├── package.json                   # Playwright と、まとめて動かすスクリプト
├── playwright.config.ts
├── .gitignore                     # node_modules/ dist/ data/app.db data/backup/ data/workspaces/ test-results/ playwright-report/ .work/ .env
├── README.md
└── CLAUDE.md
```

- `shared/types.ts` は、フロントエンドとバックエンドから相対パス（`../../shared/types`）の `import type` で読む。型だけなので、ビルドの設定は増やさない
- `backend/tsconfig.json` と `frontend/tsconfig.json` の `include` に `../shared` を加える
- 0→1 の入力情報（`docs/プロトタイプ_*`・`docs/アプリ原案/`）はそのまま残し、変えない

## 5.3. 起動とスクリプト

| 場所 | スクリプト | 中身 |
|---|---|---|
| backend/ | `npm run dev` | `tsx watch src/index.ts`（`http://127.0.0.1:3001`。番号は `PORT`）。データベースは環境変数 `DB_PATH`（既定は `../data/app.db`）。開発の既定は `AI_PROVIDER=real`（本物の AI。設定で API キーを入れて接続を確かめる）・`INFRA_MODE=local` |
| backend/ | `npm run build` | `tsc` |
| backend/ | `npm run seed` | `data/sample/seed.json` のサンプルデータを `DB_PATH` のデータベースに入れる（入っていれば消して入れ直す。`data/app.db` に入れるときは確かめてから）。`INFRA_MODE=aws` では断る（BR-29） |
| backend/ | `npm run create-admin -- ログインID 氏名` | 利用者のいないデータベースに管理者を 1 人作り、仮のパスワードを出す。AWS の環境を作ったときに 1 回だけ使う（FR-102） |
| frontend/ | `npm run dev` | `vite`（`http://localhost:5173/factory/`、`base: '/factory/'`、`strictPort: true`。B-056）。待ち受けの番号は環境変数 `PORT`（既定 5173）、`/factory/api` と `/factory/preview` の転送先のバックエンドの番号は `BACKEND_PORT`（既定 3001）。テストは 15173・13001 で起動する。Vite は同じキャッシュのフォルダ（`node_modules/.vite`）で 2 つ目の dev サーバを起動しないので、5173 のほかの番号ではキャッシュを `node_modules/.vite-{番号}` に分ける（B-077） |
| frontend/ | `npm run build` | `tsc --noEmit && vite build` |
| プロジェクト直下（開発のパソコン） | `docker buildx build --platform linux/amd64 --push`（`infra/README.md` の「2. イメージを作る」） | ソフトウェアファウンドリ・隔離のコンテナ・リバースプロキシのイメージを作り、検証用の環境の ECR に置く。確かめたら `docker pull`・`docker tag`・`docker push` で社内の ECR に同じダイジェストのまま写す（B-055） |
| プロジェクト直下（開発のパソコン） | `GITHUB_ORG=… infra/verify-up.sh`・`infra/verify-down.sh` | 検証用の環境を、コマンド 1 つで作る（スタック・イメージ・ソフトウェアファウンドリの起動まで。2 回目からは新しい版への入れ替え）・消す（`infra/README.md` の「3.1.」。B-107） |
| サーバ（`/opt/factory`） | `docker compose --profile pull pull && docker compose up -d` | AWS の環境で、ECR からイメージを取って起動する。設定は同じフォルダの `.env`（秘密の情報は書かない。`infra/README.md`）（B-027・B-055） |
| プロジェクト直下 | `npx playwright test` | `webServer` で、一時のデータベース（`DB_PATH`）・偽の AI（`AI_PROVIDER=fake`）・ローカルの代わり（`INFRA_MODE=local`）を使うバックエンドとフロントエンドを起動し、`e2e/` のテストを実行して止める。結果を `test-results/junit.xml` にも書く（B-106） |
| プロジェクト直下 | `npm run trace` | `test-results/traceability.md` にトレーサビリティマトリクスを作る（B-106） |

| 環境変数 | 意味 | 既定 |
|---|---|---|
| `DB_PATH` | データベースのファイル | `../data/app.db` |
| `AI_PROVIDER` | `real`（システム管理で入れた AI を呼ぶ）・`fake`（偽の AI） | 開発と AWS の環境は `real`（既定）。`fake` はテスト（`npx playwright test`）だけで使う。ほかの値と、`INFRA_MODE=aws` との組み合わせでは起動しない（BR-29） |
| `INFRA_MODE` | `aws`（GitHub・S3・ECR・Secrets Manager を使う）・`local`（ローカルのフォルダ・素の git のリポジトリで代わりをする） | 開発は `local`（既定）、AWS の環境は `aws`（`compose.yaml` に書く。`.env` の書き忘れで local にならないようにするため）。ほかの値では起動しない（BR-29） |
| `PORT` | バックエンドの待ち受けの番号 | 3001（テストは 13001。B-077） |
| `HOST` | 待ち受けるアドレス | `127.0.0.1`（AWS の環境でも。リバースプロキシからだけ受ける。B-056） |
| `BASE_PATH` | ソフトウェアファウンドリの画面・API・プレビューを出すパス。社内の ALB で割り当てられたパスに合わせる。画面は、ビルドのとき（`vite`）の同じ値で作る（B-056）。AWS の環境では、イメージを作るときに GitHub の変数 `FACTORY_BASE_PATH` から入れ、`.env` には書かない（B-156。`docs/design-architecture.md`「パスの決め方」） | `/factory` |
| `PROXY_IMAGE` | リバースプロキシ（nginx）のイメージ（`compose.yaml` だけが読む）。ECR のイメージをダイジェストで書く（B-056） | なし（AWS の環境で必ず書く） |
| `PREVIEW_IDLE_MINUTES` | 使われないプレビューのコンテナを止めるまでの分（B-026） | 60 |
| `AI_RELAY_PORT` | AI の作業のコンテナから API キーを付けて AI サービスに送る中継の待ち受けの番号（B-063） | 3002（テストは 13002。B-077） |
| `AI_UPSTREAM_URL` | 中継の送り先を Messages API のモックに変える（テストだけ。`INFRA_MODE=aws` では起動しない。BR-29） | なし（設定の AI サービスに送る） |
| `SANDBOX_IMAGE` | AI の作業とプレビュー・テストの隔離のコンテナのイメージ。AWS の環境は ECR のイメージをダイジェストで書く（B-055） | `factory-sandbox` |
| `FACTORY_IMAGE` | ソフトウェアファウンドリのイメージ（`compose.yaml` だけが読む）。ECR のイメージをダイジェストで書く（B-055） | なし（AWS の環境で必ず書く） |
| `APP_BASE_IMAGE` | 作ったアプリのイメージのベース（B-039）。AWS の環境は ECR に写したイメージをダイジェストで書く | `node:22-bookworm-slim` |
| `APP_REPOSITORY` | 作ったアプリのイメージを置く ECR のリポジトリ（`{アカウント}.dkr.ecr.{リージョン}.amazonaws.com/factory-apps`。B-039） | なし（`INFRA_MODE=aws` で必ず書く。空なら起動しない。BR-43。`local` では使わない） |
| `APP_PORT_BASE` | 公開中のアプリのコンテナをホストに出す番号の始まり。番号は `APP_PORT_BASE + プロジェクト ID`（B-039） | 4000（テストは 14000。B-077） |
| `CONTAINER_PREFIX` | ソフトウェアファウンドリが作るコンテナとイメージの名前の頭（`{CONTAINER_PREFIX}-ai-p{id}`・`{CONTAINER_PREFIX}-preview-p{id}`・`{CONTAINER_PREFIX}-app-p{id}`・`INFRA_MODE=local` の作ったアプリのイメージ `{CONTAINER_PREFIX}-apps`）。起動・サンプルデータの入れ直しのときの片付けも、この頭のコンテナだけにする。テストを開発中のソフトウェアファウンドリと同時に動かしても、互いのコンテナを消さないため（B-077）。テストの初めと終わりの片付け（B-104）も、この頭のコンテナとイメージだけを消す | `factory`（テストは `factory-test`） |
| `PROXY_CONTAINER` | リバースプロキシのコンテナの名前。あれば、作ったアプリの振り分けを `data/proxy/` に書いて読み直させ、公開した URL をパスだけにする（B-039） | なし（`npm run dev`）。`compose.yaml` で `factory-proxy`（`INFRA_MODE=aws` で空なら起動しない。BR-43） |

- 秘密の情報（API キー・GitHub のトークン）は、環境変数やファイルに書かず、AWS の環境では Secrets Manager から読む。`INFRA_MODE=local` では使わない
- ポートが使われているときは、別のポートで起動せず、使っているプロセスを止めてから起動する
- 「アプリを起動」「アプリを停止」のひと言で操作できるよう、手順は `CLAUDE.md` の「実行・動作確認」に書く

## 5.4. 最初の 1 回り（1→10）と、その後の進め方（10→100）

- 1→10 … 最初の依頼で、PRD の機能要件をすべて備えた初版を作り、動かす。作る順は「型とデータベース（テーブルの作成と読み書き） → 業務ロジックと API → 画面 → テスト」とし、区切りごとに動かして確かめてからコミットする。区切りは次のとおり
  1. 型・データベース・サンプルデータ・ログイン（FR-01〜FR-04）
  2. プロジェクトと共通の仕組み（FR-11〜FR-20）、偽の AI と `jobs.ts`、`INFRA_MODE=local` の作業場所と git
  3. 0→1（FR-21〜FR-47）
  4. 1→10（FR-51〜FR-84）
  5. 10→100 とシステム管理（FR-91〜FR-97・FR-05〜FR-08）
  6. 本物の AI サービス（Anthropic・Microsoft Foundry）と AWS（`INFRA_MODE=aws`）の接続、`infra/` の手順
- 10→100 … `docs/backlog.md` の「機能の拡張」の項目を 1 つずつ進める。1 つの項目で、要件（PRD に FR・BR・AC を書き足す案を示して利用者の確認を得る）→ 設計（該当するドキュメントを先に直す）→ 実装とテスト → 利用者の受け入れ → バックログから削除してコミット、を 1 周する。次の項目は新しい会話で始める
- 要件・設計を変えるとき … 初版（1→10）を作っている間は、範囲外のアイデアを `docs/backlog.md` に足すだけにする。初版の後（10→100）は、ドキュメントをいきなり直さず、まず `docs/backlog.md` に項目を起票してから、その項目として直す

## 5.5. テストの方針

- テストは Playwright で書き、`e2e/` に置く。`playwright.config.ts` は、`baseURL` を `http://localhost:15173/factory/`（テストの `goto` は `./` からの相対で書く。B-056）、ブラウザを chromium だけにし、`webServer` でバックエンドとフロントエンドを起動する
- テストのソフトウェアファウンドリは、開発のポートに 10000 を足した番号（バックエンド 13001・フロントエンド 15173・AI の中継 13002・公開中のアプリ 14000 + ID）と、コンテナ・イメージの名前の頭 `factory-test`（`CONTAINER_PREFIX`）で動かす。テストの中で別に起動するバックエンドにも同じ頭を渡す。開発中のソフトウェアファウンドリを止めずにテストを流せる（AC-150 は `e2e/api.spec.ts`。B-077）。ポートとコンテナ名は `e2e/helpers.ts` の定数から取り、テストに番号を直書きしない
- テストは並列に流す（B-187）。ワーカー i（0, 1, 2…。Playwright の `TEST_PARALLEL_INDEX`）ごとに、ソフトウェアファウンドリを 1 組ずつ立てる（`webServer` を並列の数だけ並べる）。データベース・偽の AI の設定と届いた記録・生成 AI とプロキシと GitHub の設定を組ごとに分け、テストを書き直さずに並べるため。全テストを 1 本ずつ流していたときは約 20 分かかり、時間の 8 割は前提を作る AI の処理と Docker・git だった
  - 組 i の番号と名前（`e2e/ports.ts`）: i = 0 は上と同じ。i ≥ 1 は、バックエンド・AI の中継・フロントエンドがそれぞれ + 100 × i、公開中のアプリが 20000 + 1000 × i + ID、コンテナ・イメージの名前の頭が `factory-test-w{i}`、データベースと作業場所が `data/test-w{i}`
  - 並列の数は、環境変数 `TEST_WORKERS` で切り替える（`--workers` では立てる組の数が変わらないので使わない）。既定は 4（2026-12-26 に利用者が決めた）。CPU やメモリの少ない PC では、Docker の CPU の数と、Docker のメモリを 1 組 1.25 GB として収まる数（PC の CPU の数も超えない）がそれより少なければ、そちらにする。8 コアの PC・Docker 8 CPU 8 GB で測ると、4 並列 349 秒・6 並列 299 秒・8 並列 345 秒で、6 を超えると PC と Docker を使い切って、テスト 1 件ずつが遅くなった（1 本ずつは約 20 分）`TEST_WORKERS=1` で、1 本ずつ流せる
  - `fullyParallel` にして、同じファイルの中のテストも空いているワーカーに配る。テストの中で別に起動するバックエンドのポートとフォルダは、ワーカーの番号でずらす
  - 負荷に弱いテスト（時間を測る AC-208・AC-68、処理の途中の % を問い合わせで拾う AC-180、まとめて流すと遅れる AC-150・AC-88）は、`@solo` の印（`tag`）を付け、並列の分が終わった後に 1 本ずつ流す（Playwright の project の `workers: 1` と `teardown`。`dependencies` にしないのは、並列の分に失敗があると飛ばされるため）。`teardown` の組はファイルや `-g` の絞り込みに関わらずすべて流れるので、絞って流すときは `--no-deps` を付ける（`@solo` のテストも絞り込みのとおりに流れる）
  - `globalSetup` で、組ごとのデータベースにサンプルデータを入れる。偽の AI の待ち（`FAKE_DELAY_MS`）は 5 ミリ秒にする（待ちを確かめるテストは `delayMs` を指定する）
- テストの初め（`globalSetup`）と終わり（`globalTeardown`）に、`e2e/cleanup.ts` で、テストのソフトウェアファウンドリのコンテナ（すべての組の `factory-test-app-`・`factory-test-preview-`・`factory-test-ai-`、`factory-test-w{i}-app-` などで始まるもの）と作ったアプリのイメージ（`factory-test-apps`・`factory-test-w{i}-apps`。タグを外す）を消す。初めにも消すのは、Ctrl + C などで終わりの片付けが流れなかったときにも、次のテストで片付けるため。`factory-test` で始まるものをまとめては消さない（Compose のテストのコンテナ `factory-test-*-1` も同じ頭のため）。テストで公開したアプリのコンテナが次のテストまで動き続け、イメージがたまっていたため（AC-166 は `e2e/api.spec.ts`。B-104）
- テストは一時のデータベース（`DB_PATH`）で行い、テストの初めにサンプルデータを入れる。`data/app.db` とサンプルを変えない
- 既定ではテストから本物の AI サービスと AWS を呼ばない。本物の AI は、`REAL_AI_API_KEY`（Anthropic の API キー。ファイルに書かず、そのときの環境変数で渡す）を渡して `npx playwright test --grep @real-ai` と明示したときだけ呼ぶ。料金と時間がかかり、応答が毎回変わるので、確かめるのは「処理が終わり、結果の JSON があり、コンテナに API キーがない」までにし、完了条件の「すべてのテストを通す」には含めない（SDK の版を上げたときなどに手で流す。B-063）
- AI の作業の隔離（AC-131・AC-132）は `e2e/sandbox-ai.spec.ts` で、本物の AI の経路（`AI_PROVIDER=real`）のバックエンドを別のポートと一時のデータベースで起動し、中継の送り先を Messages API のモック（テストの中で起動し、決まった応答をストリーミングで返し、届いた問い合わせを記録する）にして確かめる。モックは、AI に Bash でコンテナの中を調べさせ、その結果（道具の結果）を記録から確かめる。`factory-sandbox` のイメージとネットワークが要る。Docker Desktop（Mac・Windows）は `-v` で入れたフォルダのファイルの持ち主を見ないので、隔離のコンテナが作業場所に書けることは、Linux の Docker（AWS の環境・Linux のパソコン）で流したときだけ確かめられる（AC-234。B-168）
- それ以外の AI の処理は、偽の AI（`AI_PROVIDER=fake`）に差し替える。偽の AI は、処理ごとに決まった応答（質問・プロトタイプ・文書・指摘）を返し、届いた問い合わせを記録する。テストの結果は、偽の AI が作るアプリの `npm test` が JUnit XML を書き、ソフトウェアファウンドリがそれを隔離のコンテナで流して読む（BR-37）。テストの中で、通らない受け入れ条件を返す・処理で要る項目を返さない（AC-99）などの応答を選べる
- プレビューは、テストでも本物と同じ Docker のコンテナ（`factory-sandbox` のイメージとネットワーク）で起動し、「プレビューを開く ↗」から作ったアプリの画面が出るまでを確かめる。偽の AI は、依存関係のない小さな Node.js のアプリ（`npm start` で `node server.js`）を作る。起動しないアプリを返すことも選べ、ソフトウェアファウンドリが AI に直させることを確かめる（AC-82）。テストの前に infra/README.md のとおりイメージとネットワークを作っておく
- GitHub・S3・ECR は `INFRA_MODE=local` で、一時のフォルダの素の git のリポジトリに代え、ECR には push しない
- デプロイ（AC-124）は、テストでも本物の Docker で、ベースのイメージ（`node:22-bookworm-slim`）から作ったアプリのイメージを作り、コンテナを `127.0.0.1:{APP_PORT_BASE + プロジェクト ID}` で起動して確かめる。リバースプロキシを通した振り分けと、ソフトウェアファウンドリのクッキーを渡さないこと・ソフトウェアファウンドリを起動し直しても止まらないこと（AC-126）、ソフトウェアファウンドリを止めてもリバースプロキシのヘルスチェックが 200 を返すこと（AC-136。B-059）は `e2e/compose.spec.ts` で確かめる（B-039）
- ソフトウェアファウンドリのコンテナ（AC-96・AC-117）は、`COMPOSE_TEST=1 npx playwright test e2e/compose.spec.ts` で、イメージを作ってレジストリに置き、`docker compose pull` と `docker compose up -d` から、リバースプロキシを通して、ログインとプレビューの画面が出るまでを確かめる（B-056）。イメージは既定と違うパス `/software_foundry` で作り、そのパスで確かめる（AC-222。既定の `/factory` は、いつものテストが開発の `npm run dev` で確かめる。B-156）。ECR の代わりに、dind の中でローカルのレジストリ（`registry` のイメージ）を動かし、dind から外への通信を、レジストリのほかは iptables で止めてから取る（AC-117）。Docker Desktop では、プレビューのコンテナを公開する `127.0.0.1` が Mac の側になり、host のネットワークのソフトウェアファウンドリから届かないので、EC2 と同じ Linux の Docker を docker:dind のコンテナ（privileged）で作り、その中で動かす。dind の Docker のデータは、2 回目からのビルドを速くするために名前付きのボリューム（`factory-linux-docker`）に残すので、始める前に、前の回のコンテナとその匿名ボリューム（レジストリのもの）、使われていないボリューム、デプロイで作ったアプリのイメージ（`factory-apps`）・レジストリから取ったイメージ（ダイジェストで取るのでタグが残らない）・名前のないイメージを消し、ビルドキャッシュを 10 GB までに減らす（溜まって Docker のディスクが満杯になり、push が失敗したため。B-068）。テストは、`compose.yaml` に `e2e/compose.test.yaml` を重ね、偽の AI・`INFRA_MODE=local`・一時のデータのフォルダ・ログをファイルに出す設定で起動する。AWS の環境では `infra/README.md` の確かめ方で、検証用の環境と社内の環境で確かめる（AC-200）
- 社内の環境へのデプロイの手順（AC-215・AC-216・AC-223）は `e2e/deploy-remote.spec.ts` で、`infra/deploy-remote.sh` を一時のフォルダ（環境変数 `FACTORY_DIR`）と、`docker`・`curl` の偽物（呼ばれた引数を記録する）で流して確かめる（B-153。AWS と本物の Docker は使わない）
- イメージを作る手順のパスの確かめ（AC-224）は `e2e/build-images.spec.ts` で、`infra/build-images.sh` を `aws` の偽物（呼ばれたら記録して失敗する）で流し、誤ったパスでは `aws` を呼ばずに止まることを確かめる（B-156）
- 形式の誤った入力データ（.exe・21 MB のファイル・読めない Excel）は、テストの中でサンプルから作る（`e2e/helpers.ts`）
- 2 段階認証（B-152）: テストのログイン（`e2e/helpers.ts` の `login`・`loginPage`）は、パスワードの後に、鍵から RFC 6238 のコードを作って入れる。登録していない利用者は、登録の画面（`GET /api/auth/totp/setup`）の鍵で登録する。登録済みの利用者の鍵は、同じテストの中で覚えたものを使い、なければ、偽の AI のときだけある `GET /api/test/totp-secret` で取る（テストのサンプルデータの利用者は、テストの初めには登録していない）
- GitHub の API（AC-262〜AC-264。B-163・B-166）は、テストの中で起動する GitHub の API のモック（`GITHUB_API_URL`。トークンを見て `GET /orgs/:org`・`GET /repos/:owner/:repo` に答え、届いた問い合わせを記録する）と、CONNECT を受けるテストのプロキシで確かめる
- Windows の PC（B-160）: テストの中のコマンドは `npx` を通さず、`node` で `tsx` を動かす（Windows では `npx` が `npx.cmd` で、`execFileSync('npx', …)` が `ENOENT` になるため）。`playwright.config.ts` は、`NO_PROXY` に `localhost`・`127.0.0.1` を足し（`HTTP_PROXY` があると起動の確認がプロキシに行くため）、`HTTPS_PROXY`（なければ `HTTP_PROXY`）があれば、ブラウザにそのプロキシを渡す（画面が読む Google Fonts に届かず、ページの読み込みが終わらないため。`localhost` はプロキシに通さない）。Google Chrome が入っていなければ、Playwright の Chromium（`npx playwright install chromium`）で流す。Docker（Docker Desktop）は要る

受け入れ条件とテストの対応は、手で書かずに、テストの名前から作る（B-106）。

- テストの名前は、確かめる受け入れ条件の番号（AC-NN）で始める。いくつも確かめるときは「AC-57・AC-58」のように並べる
- `e2e/traceability.spec.ts` は、`docs/PRD.md` の受け入れ条件のうち、e2e/ のどのテストの名前にもないものがあれば、その番号を出して失敗する（下の「自動テストの外で確かめる受け入れ条件」は除く）
- `npx playwright test` は、画面への出力のほかに、JUnit XML を `test-results/junit.xml` に書く
- プロジェクト直下の `npm run trace`（`e2e/trace.mjs`。Node だけで動き、ライブラリは足さない）は、`docs/PRD.md`・e2e/ のテストの名前・`test-results/junit.xml` から、トレーサビリティマトリクスを `test-results/traceability.md` に作る（コミットしない）。列は、要件 ID（その受け入れ条件を **AC-NN** で置いた要件の行の ID と、「関連：AC-NN」の行の ID）・AC・型（PRD 1.8. の EARS の型）・要件（EARS 記法。受け入れ条件の文）・テスト ID（テストの名前。手動のテストは `MT-NN`）・種別・状態（通過・失敗・未実施・テストなし）。種別は、`page` を使うテストが「E2E」、使わないテストが「結合」、下の「自動テストの外で確かめる受け入れ条件」のうち「手で確かめる」ものが「手動」、それ以外（型の検査とビルド）が「検査」。手動と検査の行には手順と期待結果を出し、状態は「未実施」にする。先頭に状態ごとの件数を、最後に「どの受け入れ条件とも結び付かないテスト」の節を出す（B-106・B-190）
- テストは、まず API で確かめられないかを考え（結合。速く、画面の変化に壊れにくい）、画面の導線そのものが要件のもの（ログイン・ステップの進め方・リリースまでの流れ）は E2E で守る。自動にしにくいものは、手順と期待結果を、受け入れ条件の番号と一緒に下の節に書く（B-190）
- `e2e/compose.spec.ts` は `COMPOSE_TEST=1` のときだけ流れる（イメージのビルドに数分かかるため）。ふだんの表では「未実施」になる

### 自動テストの外で確かめる受け入れ条件

1 行に 1 つ、`- AC-NN 手順と期待結果` と書く。手で確かめるものは「手で確かめる（手順。期待結果を見る）」の形にする（`npm run trace` が手動のテスト `MT-NN` として出す）。

- AC-72 `npx tsc --noEmit` と `npm run build`（frontend・backend）
- AC-200 手で確かめる（`infra/README.md` の「7.」。弊社の AWS に同じ仕組みを作り、弊社のリポジトリに一時的に変数を入れて push する）
- AC-201 手で確かめる（変数のないリポジトリに push して、Actions のジョブが飛ばされることを見る）
- AC-217 手で確かめる（`infra/README.md` の「7.5.」。ターゲットグループから EC2 を一時的に外してデプロイし、ジョブが失敗することを見る）
- AC-218 手で確かめる（main 以外のブランチを「Run workflow」で流してジョブが飛ばされること、docs だけを push してジョブが動かないことを見る）
- AC-225 手で確かめる（`infra/README.md` の「7.5.」。`Source=s3` の仕組みを作り、PC で `infra/deploy.ps1` を流して、入れ替わってログインできることを見る）
- AC-226 手で確かめる（main 以外のブランチ・コミットしていない変更・push していないコミット・ビルドの最中・AWS にログインしていない（`aws sso logout` の後。B-161）ときに `infra/deploy.ps1` を流して断られること、ハッシュを違う値にしてビルドを始めて失敗することを見る）
- AC-260 手で確かめる（Windows の PC で、`HTTP_PROXY`・`HTTPS_PROXY` を入れたまま `npx playwright test e2e/api.spec.ts` を流し、止まらずに進むことを見る。Google Chrome のない PC では Chromium で流れることを見る。B-160）
- AC-220 手で確かめる（`infra/README.md` の「7.0.」で社内の環境のスタックを作り、出力の値で「7.2.A」か「7.2.B」に進めること、流し直して何も増えないことを見る）
- AC-221 手で確かめる（そのスタックを消し、共有の ALB のルールと ALB のセキュリティグループの送信のルールが、ソフトウェアファウンドリの分だけ外れたことを見る）
- AC-219 手で確かめる（バックエンドに型の誤りを入れたブランチで `infra/build-images.sh` を流し、イメージができないことを見る）

## 5.6. ハーネス（リンター・hook・レビュー）

AI がしてはいけないこと・必ずすることは、CLAUDE.md の文だけに頼らず、リンターと Claude Code の hook で確かめ、通るまで直させる。CLAUDE.md の指示は長くなると守られないことがあり、リンターは何回流しても同じ結果を返し、流すまでコンテキストを使わないため（B-190）。「〇〇してほしい」はプロンプト（CLAUDE.md・スキル）に、「〇〇しろ・するな」はリンターか hook に書く。同じ注意を 2 回したら、リンターのルールか hook にする。

| タイミング | hook | すること | 通らないとき |
|---|---|---|---|
| ファイルを編集した後（Edit・Write・MultiEdit） | `.claude/hooks/post-edit.mjs` | HEAD から変えた行に、Oxlint・ast-grep（コード）、textlint（md）、秘密の値の検査をかける。`package.json` なら、依存が「5.1. 技術スタック」にあるかを見る | exit 2 で直し方を返し、AI が直すまで繰り返す |
| コマンドを流す前（Bash） | `.claude/hooks/pre-bash.mjs` | rebase・force push・`git add -A`・`git add .`・`git commit -a`・Conventional Commits の形でないコミットメッセージを断る。push・ライブラリの追加と版の変更・データ損失を伴う操作は利用者に確かめる | 断る（deny）か、利用者に聞く（ask） |
| ターンの終わり（Stop） | `.claude/hooks/stop.mjs` | HEAD からの変更に、変えた行のリンター、`npx tsc --noEmit`（frontend・backend）、ルールを変えたら `npx ast-grep test --skip-snapshot-tests`、PRD かテストを変えたら受け入れ条件の検査（テストのない AC・型のない AC）、最後に `npx playwright test --only-changed=HEAD`（変えたテストと、変えたファイルを読み込むテスト）をかける。前に通ったときと同じ変更なら流さない。ほかのテストが流れている（テストのポートが使われている）ときはテストだけを流さず、通ったとは記録しない。テストの結果は `.claude/state/test-results/` に書き、全部のテストの結果（`test-results/junit.xml`）を消さない | exit 2 で作業を続けさせる。3 回続けて通らなければ、報告して止まらせる（CLAUDE.md「うまくいかないとき」） |

- リンターは変えた行だけに当てる。既存の違反（`-D all` で 8,000 件ほど）は、触ったところから順に直す。全部を一度に直す大きなリファクタリングはしない（2026-12-26 の利用者の判断）
- 全部のテスト（`npx playwright test`）は時間がかかる（並列で十数分）ので Stop では流さず、CLAUDE.md の「完了条件」と 10→100 の報告の前に流す
- レビューは、書いた AI とは別のエージェントに、観点ごとに分けて並列で頼む（`.claude/agents/`）。渡すのは差分と判定基準だけにし、指摘と合否には証拠（該当行の引用・テストの出力・画面のスクリーンショット）を付けさせる。重大度の閾値より下の指摘は直さない（CLAUDE.md「レビュー」）
