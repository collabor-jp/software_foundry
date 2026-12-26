# アーキテクチャ設計

## 3.1. 全体構成

```mermaid
flowchart LR
  user["業務担当者・管理者<br/>（Google Chrome）"] -->|HTTPS| alb
  subgraph aws["企業ごとの AWS の環境"]
    alb["社内の共有のロードバランサ（ALB）<br/>HTTPS 443・/factory と /factory/*<br/>（と、アプリのために取ったパス）"]
    subgraph ec2["ソフトウェアファウンドリのサーバ（EC2 1 台・Docker）"]
      rp["リバースプロキシ<br/>（nginx のコンテナ）:80"]
      subgraph fc["ソフトウェアファウンドリのコンテナ（Docker Compose）"]
        be["バックエンド<br/>Express + TypeScript<br/>:3001（画面の配信を含む）"]
      end
      db[("data/app.db<br/>SQLite3")]
      ws[("作業場所<br/>data/workspaces/プロジェクト名/")]
      sandbox["AI の作業の隔離環境<br/>（Docker のコンテナ）"]
      pv["プレビュー<br/>（プロジェクトごとの Docker のコンテナ）"]
      app["公開中のアプリ<br/>（プロジェクトごとの Docker のコンテナ）"]
      appdata[("作ったアプリのデータ<br/>data/apps/公開する URL の名前/")]
    end
    s3[("S3<br/>DB のバックアップ")]
    sm["Secrets Manager<br/>API キー・GitHub のトークン"]
    ecr[("ECR<br/>ソフトウェアファウンドリ・隔離・リバースプロキシのイメージ<br/>作ったアプリのイメージ（factory-apps）")]
  end
  dev["開発のパソコン"] -->|"イメージを作って push（検証用の環境）<br/>確かめたダイジェストを写す（社内の環境）"| ecr
  ecr -->|docker compose pull| ec2
  alb --> rp
  rp -->|"/factory/（/factory/preview/p番号/ を含む）"| be
  rp -->|"/factory/apps/名前/・取ったパス"| app
  app <--> appdata
  be <-->|SQL・トランザクション| db
  be <--> ws
  be -->|コマンドを渡す| sandbox
  sandbox <--> ws
  be -->|起動・停止・中継| pv
  be --> s3
  be -->|"イメージを作って push・入れ替える"| app
  be --> ecr
  be --> sm
  be -->|"API（Microsoft Foundry か Anthropic）"| ai["AI サービス"]
  be <-->|git push・リポジトリを作る| gh["企業の GitHub"]
```

- 企業ごとに別の AWS の環境で動かす（質疑の記録 #5）。1 つの環境に、ソフトウェアファウンドリのサーバ（EC2）を 1 台置き、ALB が HTTPS で受けて、リバースプロキシを通してバックエンドに渡す。データが企業の外に混ざらない
- ソフトウェアファウンドリのコンテナ（B-027）: AWS の環境では、ソフトウェアファウンドリ（バックエンドと、ビルドした画面）を、リポジトリの直下の `compose.yaml` で、Docker Compose のコンテナ 1 つとして動かす（イメージは `infra/factory.Dockerfile`）。サーバに入れるのは Docker（Compose のプラグインを含む）と、ECR にログインする `amazon-ecr-credential-helper` だけ（OS は Ubuntu・x86_64）。開発のパソコンは `npm run dev` のまま
  - イメージは ECR から取る（B-055）: ソフトウェアファウンドリ（`factory`）と隔離のコンテナ（`factory-sandbox`）のイメージは、サーバの外（検証用の環境は弊社の開発のパソコン、社内の環境は利用企業の CodeBuild。下の「デプロイ先は 2 つ」）で `linux/amd64` 向けに作り、ECR に置く。サーバは `docker compose pull` と `docker compose up -d` だけで起動し、npm・Docker Hub・mcr に届かなくてよい。`compose.yaml` は、イメージの中のもの（`/app/compose.yaml`）を取り出して使い、イメージと版を揃える。使うイメージは `.env` の `FACTORY_IMAGE`・`SANDBOX_IMAGE` に、タグではなくダイジェスト（`@sha256:…`）で書く。隔離のコンテナは常に動かすものではないので、`compose.yaml` には取るだけのサービス（profile `pull`）として書き、バックエンドは `SANDBOX_IMAGE` のイメージで起動する
  - デプロイ先は 2 つで、それぞれの企業の PC からデプロイする（B-055・B-141）: 弊社の AWS のアカウントの検証用の環境（開発と動作確認）と、利用企業の AWS の社内の環境。ECR はアカウントごとに持つ。検証用の環境は、社内の環境と同じ制約（internal の ALB・プライベートのサブネット・外への通信の絞り込み・SSM だけで入る）で、`infra/verify-env.yaml`（CloudFormation）から作り、使わないときは消す。弊社の開発のパソコン（Mac）が `infra/verify-up.sh` でイメージを作って検証用の ECR に置き、SSM で EC2 を入れ替える
  - 社内の環境へのデプロイ（B-141・B-158）: 利用企業の AWS には利用企業の PC（Windows。Docker は無い）からしか届かないので、弊社が確かめたイメージを写すことはできない。やり方は「GitHub の push で出す」と「PC から出す」の 2 つで、どちらも利用企業の AWS の CodeBuild がイメージを作り、同じ手順（`infra/deploy-build.sh`。`infra/build-images.sh` でイメージを作って ECR に置き、`infra/ssm-run.sh` で EC2 の `infra/deploy-remote.sh` を流し、ALB のターゲットが healthy になるのを待つ）で入れ替える。CodeBuild のプロジェクトは `infra/deploy-pipeline.yaml` の 1 つのテンプレートで、パラメータ `Source`（`github`・`s3`）で分ける
  - GitHub の push で出す（B-141）: 利用企業の GitHub.com のリポジトリ（origin。弊社のリポジトリを upstream にして fetch・merge する）の main への push で、`.github/workflows/deploy.yml` が動く。ジョブは利用企業の AWS の CodeBuild のプロジェクトを GitHub Actions のランナにして（`runs-on: codebuild-（プロジェクト名）-${{ github.run_id }}-${{ github.run_attempt }}`。webhook の `WORKFLOW_JOB_QUEUED`）動き、`infra/deploy-build.sh` を流す。EC2 の手順（`infra/deploy-remote.sh`）は、`.env` のイメージのダイジェストを書き換え、`compose.yaml` を取り出し直し、`compose pull`・`up -d` して応答を確かめる。GitHub と CodeBuild は CodeConnections（GitHub App）でつなぐ。最初の仕組みは、利用企業の PC から `aws cloudformation deploy`（`infra/deploy-pipeline.yaml`）と `gh variable set` で作る。リポジトリの変数 `FACTORY_CODEBUILD_PROJECT` がないリポジトリ（弊社の origin）では、ジョブを飛ばす
  - PC から出す（B-158）: 利用企業の AWS で GitHub への接続（CodeConnections）を作れないとき（SCP で禁じられているなど）に使う。利用企業の PC の PowerShell で `infra/deploy.ps1` を流す。スクリプトは、main にいて、コミットしていない変更がなく、`git fetch` した origin/main と HEAD が同じで、そのプロジェクトのビルドが動いていないときだけ進む（動いている版が、いつも利用企業の GitHub に残るように）。`git archive` で HEAD を zip にして、「7.0.」のバケット（`RELEASE_BUCKET`）の `deploy/（コミット）-（日時）.zip` に置き、zip の SHA-256 とコミットとキーを環境変数で渡して `aws codebuild start-build` を流す。終わるまで 10 秒ごとに段階を出し、終わったら CloudWatch Logs のビルドのログを出して、zip を消す。CodeBuild のプロジェクトはソースを持たず（`NO_SOURCE`）、テンプレートに書いた buildspec が、S3 から zip を取ってハッシュを確かめ、合わなければ失敗にし、合えば展開して `infra/deploy-build.sh` を流す。理由: そのバケットには EC2 のロールも書けるので、置いてから読むまでのあいだに差し替えられても、CodeBuild の権限で別のコードを動かさないため。zip には `.git` が無いので、イメージのタグは渡したコミット（`SOURCE_COMMIT`）から取る。インスタンス ID・ターゲットグループ・入口のパス・ソフトウェアファウンドリの URL は、スタックのパラメータから CodeBuild の環境変数に入れる
  - 社内の環境へのデプロイの守り（B-153・B-158。従前の社内のデプロイの決まりに合わせる）: GitHub の push で出すとき、ジョブは main のときだけ動き（`workflow_dispatch` でほかのブランチを選んでも飛ばす）、docs だけ（`docs/**`・`README.md`・`CLAUDE.md`・`infra/README.md`・`e2e/**`・`.claude/**`・`data/**`）の push では動かない。`**/*.md` とまとめて外さないのは、`backend/starter-kit/` の `.md` がイメージに入るため。`infra/deploy-remote.sh` は、`.env` に `RELEASE_BUCKET`・`APP_REPOSITORY` がなければ（`GITHUB_ORG` は任意。B-167）入れ替えずに止まり、入れ替える前に、動いているソフトウェアファウンドリの中で `better-sqlite3` の `backup()` で `data/backup/pre-deploy-（日時）.db` を作り、前のイメージの 4 行を `.env.prev` に残す。入れ替えた後、`infra/deploy-build.sh` は ALB のターゲットグループ（GitHub の push はリポジトリの変数 `FACTORY_TARGET_GROUP_ARN`、PC からはスタックのパラメータ）が healthy になるまで最長 5 分待ち、ソフトウェアファウンドリの URL があれば EC2 からその URL の `api/health` を確かめる（CodeBuild は VPC の外で動き、internal の ALB に届かないため）。失敗しても自動で前の版に戻さず、デプロイを失敗にして `.env.prev` での戻し方（`infra/README.md` の「8.」）に任せる。理由: 新しい版がデータベースの形をもう直していると、前のイメージだけ戻しても動かないことがあるため。バックエンドの型の検査（`tsc --noEmit`）は、ソフトウェアファウンドリのイメージを作るときに流す
  - 社内の環境の土台（B-154）: `infra/company-env.yaml`（CloudFormation）で、利用企業の PC から作る。従前の社内のアプリの決まり（`provision_app_infrastructure`）に合わせ、共有のサブネットと、共有の internal の ALB の下に置き、VPC・サブネット・ALB・NAT は作らない。ソフトウェアファウンドリのために作るのは、専用のセキュリティグループ（ALB のセキュリティグループから 80 番だけを受ける）・IAM ロール（`（名前）SSMRole`）とインスタンスプロファイル・EC2（Ubuntu 24.04・x86_64・公開の IP なし・SSH なし・IMDSv2・UserData で Docker を入れる）・ECR の 5 つのリポジトリ・S3 のバケット・EBS のスナップショット（DLM）・ロググループ・ターゲットグループ（`（名前）-tg`。ヘルスチェックは `（パス）/__proxy/health`）。どれにもタグ `Application`・`ManagedBy` を付ける（`stop_start_app_instance` が探せるように）。共有の ALB の HTTPS のリスナのルール（`（パス）` と `（パス）/*`）と、ALB のセキュリティグループの送信のルール（EC2 の 80 番へ）は、IT 部門の承認の後にパラメータ（リスナの ARN・ALB のセキュリティグループ・優先度）を入れて流し直して作る（空なら作らない）。スタックを消すと一緒に外れる。入口のパスはパラメータ `BasePath` で渡す（利用企業の IT 部門が決める。例 `/software_foundry`。GitHub の変数 `FACTORY_BASE_PATH` と同じ値にする。下の「パスの決め方」。B-156）。GitHub のトークン（`factory/github`）は秘密の値なので、スタックでは作らず手で入れる
  - 弊社の側と利用企業の側で、EC2 で流す手順は同じ `infra/deploy-remote.sh` を使う。検証用の環境では `infra/verify-up.sh` が `.env` のイメージ以外の値（`GITHUB_ORG` など）も書き、社内の環境ではイメージ以外の値は IT 部門が書いたものを変えない
  - ホストの Docker を使う: ソフトウェアファウンドリは、AI の作業とプレビューのコンテナを、そのつど起動・停止する。そのため、ホストの Docker の操作口（`/var/run/docker.sock`）をソフトウェアファウンドリのコンテナにだけ渡し、隔離とプレビューのコンテナはホストの上に並べて起動する（ソフトウェアファウンドリのコンテナの中には作らない）
  - ネットワークはホストと同じ（`network_mode: host`）。プレビューの中継先（ホストの `127.0.0.1` の番号）と、EC2 の IAM ロールの資格情報（インスタンスメタデータ）に、コードを変えずに届くため
  - データのフォルダ（`/opt/factory/data`）は、ホストと同じパスでマウントする。隔離とプレビューのコンテナに渡す `-v 作業場所:/work` のパスは、ホストの Docker が読むため
  - 止まったら Docker が起動し直す（`restart: unless-stopped`）。ログは Docker の `awslogs` で CloudWatch Logs に送る
- パスとリバースプロキシ（B-056）: 社内の ALB は、1 つの社内のホスト名・1 つの HTTPS 443 のリスナを、アプリごとのパスで分けて共有し、パスをそのまま転送する。ソフトウェアファウンドリには `/factory` と `/factory/*` のルールを 1 つだけ申請し、EC2 の 80 番に送る
  - EC2 の上では、リバースプロキシ（nginx）のコンテナが 80 番で受け、`/factory/` をバックエンド（`127.0.0.1:3001`）に送る。`/factory` は `/factory/` に移し、ほかのパスは 404 を返す。作ったアプリへの振り分け（`/factory/apps/<公開する URL の名前>/`）は、ソフトウェアファウンドリがデプロイのときに書く（下の「作ったアプリの公開」。B-039）。ソフトウェアファウンドリを更新して起動し直しても、リバースプロキシとその下のアプリは止まらない
  - イメージは `infra/proxy.Dockerfile`（nginx の公式のイメージに `infra/nginx.conf` を入れたもの）で作り、ソフトウェアファウンドリ・隔離のコンテナと同じように ECR に置いて、`.env` の `PROXY_IMAGE` にダイジェストで書く。ネットワークはホストと同じ（`network_mode: host`）
  - パスの決め方（B-156）: 既定は `/factory`。利用企業では IT 部門が ALB に申請したパス（例 `/software_foundry`）にする。パスの置き場所は GitHub のリポジトリの変数 `FACTORY_BASE_PATH` の 1 つだけで、`.github/workflows/deploy.yml` が `BASE_PATH` として `infra/build-images.sh` に渡す。`build-images.sh` は、最初にパスの形（`^(/[A-Za-z0-9_-]+)+$`）を確かめて、誤りなら AWS に触る前に止まり、ソフトウェアファウンドリとリバースプロキシのイメージに `--build-arg BASE_PATH` で入れ（ソフトウェアファウンドリは画面のビルドとバックエンドの環境変数の両方）、出力に `BASE_PATH=…` の行を足す。`infra/deploy-remote.sh` は、その行のパスでソフトウェアファウンドリとリバースプロキシの応答を確かめ、`.env` には書かない（`.env` に書く場所があると、画面とバックエンドのパスが食い違うため）。`compose.yaml` はパスを渡さず、イメージの値を使う。使い始めた後はパスを変えない（公開中のアプリの `publicPath` は、初めてデプロイしたときのパスで残るため。BR-34）。弊社の検証用の環境（`verify-up.sh`）と開発は `/factory` のまま
  - バックエンドは、環境変数 `BASE_PATH`（既定は `/factory`）の下で、画面・API・プレビュー・プロトタイプを出す。AWS の環境でも `127.0.0.1` で待ち受け、リバースプロキシからだけ受ける。ログインのクッキーの Path は `BASE_PATH`。`/factory/api/health` はログインなしで 200 を返す（ソフトウェアファウンドリが動いているかを確かめる）。ALB のヘルスチェックは、リバースプロキシが自分で 200 を返す `/factory/__proxy/health`（`location =` の完全一致なので、ソフトウェアファウンドリへの振り分けとぶつからない）。ソフトウェアファウンドリを更新しているあいだも、公開中のアプリは動いているので、ターゲットを unhealthy にしないため。ソフトウェアファウンドリだけが止まったことは ALB では検知しない（B-059）
  - 開発のパソコンでは、リバースプロキシを使わず、Vite が `/factory/` で画面を出し、`/factory/api` と `/factory/preview` をバックエンドに転送する（`http://localhost:5173/factory/`）。本番と同じパスで確かめるため
  - 同じオリジン: プレビューと、社内のほかのアプリは、ソフトウェアファウンドリと同じホスト名（オリジン）で動くので、そこで動く JavaScript は、開いた人としてソフトウェアファウンドリの API を呼べる（クッキーの Path では防げない）。そのため、元に戻せない操作と権限・設定の操作はパスワードを入れ直させ（BR-33）、プレビューの中継でソフトウェアファウンドリのクッキーと危ない見出しを外し、ソフトウェアファウンドリの画面をフレームに出させない（`docs/security.md` 7.1.）
- フロントエンド（画面）とバックエンド（処理）を分け、REST API（JSON）でやり取りする。AWS の環境では、バックエンドが画面のビルドしたファイル（`frontend/dist/`）も `BASE_PATH` の下で配信する。開発時は、Vite の proxy が `/factory/api` をバックエンドに転送する。どちらもオリジンが 1 つなので、CORS の設定はしない
- 業務ルールの判定と、ID から名称を引く処理は、バックエンドだけで行う。フロントエンドは表示と入力の形の検査だけを行う
- データの正は、データベース `data/app.db`（SQLite3）と、プロジェクトごとの GitHub のリポジトリ。データベースは利用者・プロジェクトの状態・履歴の目録・ステップの時間・設定を持ち、リポジトリはプロジェクトのファイルを持つ。1 つの操作で複数の表とリポジトリを変えるときは、リポジトリへの書き込みが済んでからデータベースを 1 つのトランザクションで更新する（途中で失敗したら、作業場所を直前の履歴に戻し、データベースは変えない）
- 業務データ（Excel・CSV）は、ソフトウェアファウンドリにとっては取り込むデータではなく、プロジェクトのファイルとしてリポジトリの `data/業務データ/` に置く。ソフトウェアファウンドリが読むのは、一覧に出すシート・列の名前・行の数だけ
- AI サービス: 使う接続（システム管理の「生成AIプロバイダ」で作った接続のうち 1 つ。B-170）の Microsoft Foundry か Anthropic の API を、バックエンドの `ai/` から呼ぶ。どちらも Claude Agent SDK（`@anthropic-ai/claude-agent-sdk`）でエージェントを動かす。モデルは SDK の `model` に渡す（Microsoft Foundry では使うデプロイ）。接続の確認は、Anthropic は `https://api.anthropic.com/v1/messages`、Microsoft Foundry は、デプロイの一覧の API でデプロイ名の一覧を取ってから（取れなければ入れたデプロイ名を使う）、使うデプロイに短い問い合わせを送る。接続方式が Azure OpenAI の形なら、一覧は `{エンドポイント}/openai/deployments?api-version=2022-12-01`（デプロイの一覧はこの古い版の API にだけある）、問い合わせは `{エンドポイント}/openai/deployments/{使うデプロイ}/chat/completions?api-version={API バージョン。空なら 2024-10-21}`（見出し `api-key`）。Anthropic の形なら、一覧は `{エンドポイント}/v1/models`、問い合わせは `{エンドポイント}/v1/messages`（モデルは使うデプロイ。見出しはゲートウェイの窓口によって違うので、`x-api-key` と `api-key` の両方に API キーを付ける）（B-062・B-159・B-170）。Claude Code（CLI）を別に入れて使うことはしない
- Microsoft Foundry の形の変換（B-159。`ai/aoai.ts`）: 接続方式が Azure OpenAI の形のとき（社内のゲートウェイの窓口が chat.completions。見出し `api-key`。B-170）、中継が、SDK の CLI から受けた Messages API の問い合わせを chat.completions の形に変えて送り、答えを Messages API の形に戻す
  - 問い合わせ: `system` はシステムのメッセージに、文字と画像（`data:` の URL）はそのまま、`tool_use` はアシスタントの `tool_calls` に、`tool_result` は `tool` のメッセージ（画像は続く利用者のメッセージ）に、`tools` は `function` の道具（`input_schema` を `parameters`）に、`tool_choice`・`max_tokens`・`temperature`・`top_p`・`stop_sequences` は対応するものに変える。拡張思考（`thinking`）・キャッシュの指定（`cache_control`）・`metadata` は外す。モデルは問い合わせの値を使わず、いつも設定の使うデプロイにする（CLI が裏で別のモデルを指定しても同じデプロイで答える）
  - 答え: 文字を `text`、`tool_calls` を `tool_use`、`finish_reason` を `stop_reason`（`tool_calls` → `tool_use`、`length` → `max_tokens`、ほかは `end_turn`）、使ったトークンを `usage` に変える。ゲートウェイにはストリーミングを使わずに問い合わせ、CLI がストリーミングで頼んだときは、答えを Messages API の SSE の形（`message_start` から `message_stop`）で返す。答えを待つあいだ、20 秒たったら SSE を始めて 15 秒ごとに `ping` を送り、ゲートウェイのエラーは SSE の `error` で返す（20 秒より前のエラーは同じ状態コードで返し、CLI が 429 などで送り直せるようにする）
  - `/v1/messages/count_tokens` はゲートウェイに送らず、文字数から見積もった値を返す
- AI の作業の隔離（B-063。BR-29）: SDK の `query()` はバックエンドで呼び、進み具合と結果はいまと同じくバックエンドで受ける。道具を実行する SDK の CLI だけを、`spawnClaudeCodeProcess` で、隔離のコンテナ `{CONTAINER_PREFIX}-ai-p{id}`（`CONTAINER_PREFIX` の既定は `factory`。テストは `factory-test`。B-077）（`SANDBOX_IMAGE`。作業場所だけを `/work` に入れ、`docker run -i --rm`。メモリ 2GB・CPU 1 つまで、ネットワーク `factory-sandbox`）の中で動かす。イメージには、package-lock と同じ版の SDK の CLI を入れる
  - 作業場所のファイルの持ち主（B-168）: コンテナを動かす前に、作業場所の中身（`.git/` を除く）を `worker`（10001）の持ち物にする（`workspace.ts` の `shareWithSandbox`。docs/security.md「データの保全」）。Linux の Docker は、`-v` で入れたフォルダのファイルの持ち主をそのまま見せるため
  - 道具は `Read`・`Write`・`Edit`・`Glob`・`Grep`・`Bash`。AI は `app/` で `npm install`・`npm test` を流して自分で直せる。コンテナの外は見えないので、道具のパスは確かめない
  - 中継: バックエンドは、`/api` とは別のポート（`AI_RELAY_PORT`。3002）で中継を待ち受ける。待ち受けるアドレスは、Linux の Docker（AWS の環境）では隔離のネットワーク `factory-sandbox` の出入り口（ゲートウェイ）のアドレス、Docker Desktop（開発のパソコン）では `127.0.0.1`（コンテナからは `host.docker.internal`）。AI の処理を始めるときに使い捨てのトークンを作り、コンテナには `ANTHROPIC_BASE_URL`（中継の URL）と `ANTHROPIC_API_KEY`（トークン）と `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` だけを渡す。中継は、動いている処理のトークンが `x-api-key` に付いた `/v1/messages`（`/v1/messages/` の下を含む）だけを、ソフトウェアファウンドリの設定の API キーを付けて、Anthropic（`https://api.anthropic.com`）に送って応答（ストリーミングを含む）をそのまま返すか、Microsoft Foundry（「エンドポイント」）に、Azure OpenAI の形なら形を変えて送り（上の「Microsoft Foundry の形の変換」。B-159）、Anthropic の形ならそのまま送る（モデルを使うデプロイに置き換え、見出し `x-api-key` と `api-key` に API キーを付ける。`/v1/messages/count_tokens` は送らず、文字数から見積もる。B-170）。トークンが違うか処理が終わっていれば 401、ほかのパスは 404（AC-132）。処理が終わったら（成功でも失敗でも）トークンを消し、コンテナを止める。中継のポートで待ち受けられなければ（番号をほかのプロセスが使っているなど）、理由をログに出してバックエンドを終える（`/api` のポートが使われているときと同じ。AC-149・B-074）
  - テストのモック（AC-131）: 環境変数 `AI_UPSTREAM_URL` があれば、中継はそこへ送る（Messages API のモック。Microsoft Foundry は同じ URL の下の chat.completions のモック。B-159）。`INFRA_MODE=aws` では起動しない（BR-29）
  - プロキシ（B-162。`ai/proxy.ts`）: システム管理のタブ「プロキシ」で保存したプロキシがあり、その接続の「プロキシを通す」が付いていれば（接続ごと。B-170）、「接続を確かめる」・Models API・中継の AI サービスへの問い合わせを、プロキシへの HTTP の CONNECT で開いた通り道の上で送る（宛先が `https://` なら、その上で TLS をつなぐので、プロキシは中身を読めない）。認証を使うとき（ユーザ ID があるとき。B-165）は、CONNECT に見出し `Proxy-Authorization`（Basic）を付ける。CONNECT が 200 でなければ「プロキシが（状態コード）を返しました」で失敗にする。Node.js の `fetch` はライブラリ（undici）を足さないとプロキシを使えないので、`node:http` と `node:tls` で送り、答えは `fetch` と同じ `Response` の形で返す（呼ぶ側を変えない）。パスワードは保存した日時が変わったときだけ Secrets Manager から読み直す。プロキシを通さない接続と、GitHub・AWS（B-163）は直接つなぐ
  - GitHub（B-167。`workspace.ts`）: システム管理のタブ「GitHub」で使うにしたときだけ、リポジトリを作り、push し、削除のときに名前を変える。使わないときは、作業場所の git にコミットするだけにする（履歴・ファイル・履歴から戻すは作業場所の git で動く）。使うに切り替えた後は、リポジトリのないプロジェクトに、次に履歴を残すときにリポジトリを作って、すべての履歴を push する（同じプロジェクトで 2 つ作らないように、作っている間は待たせる）。トークンは push の宛先にも `.git/config` にも書かず、push のときだけ、git の環境変数（`GIT_CONFIG_COUNT`・`GIT_CONFIG_KEY_0=http.extraHeader`・`GIT_CONFIG_VALUE_0`）で見出し `Authorization` として渡す（引数に出さないので、ログにも出ない。隔離のコンテナに入る作業場所にトークンが残らない。BR-29・B-157）。トークンは保存した日時が変わったときだけ Secrets Manager から読み直す。`INFRA_MODE=local` では、GitHub の代わりに `data/remotes/` の bare のリポジトリを同じ規則で使う
  - GitHub へのプロキシ（B-163）: タブ「GitHub」の「プロキシを通す」が付いていて、タブ「プロキシ」のプロキシがあれば、GitHub の API（`@octokit/rest`）は、オプションの `request.fetch` に、AI と同じ CONNECT の通り道を開く fetch（`ai/proxy.ts`）を渡して送り、git の push は、環境変数の git の設定（`http.https://github.com/.proxy`。認証を使うときは URL にユーザ ID とパスワードを入れる）で、そのプロキシを経由させる（トークンと同じく引数に出さないので、ログにも出ない）。git の操作はソフトウェアファウンドリのコンテナで動き、隔離のコンテナの中では GitHub につながない
  - GitHub の状態（B-166）: GitHub を使う設定なら、起動したときと、GitHub・プロキシの設定を保存したときに、トークンを Secrets Manager から読み、Organization を読めるかを確かめて、結果をメモリに持つ（`GET /api/admin/github` の `problem`）。接続できなければ、理由をログに誤りとして出す。「内容のチェック」は、AI の作業の前に、GitHub に接続でき、同じ名前のリポジトリがないことを確かめる（`workspace.ts` の `preflightGithub`）
  - テストのモック（AC-262〜AC-264）: 環境変数 `GITHUB_API_URL` があれば、GitHub の API をそこへ送る（GitHub の API のモック）。`INFRA_MODE=local` でも、接続の確かめ・状態の確かめ・「内容のチェック」の前の確かめは、そのモックに送る（リポジトリを作るのと push は、いまのとおり `data/remotes/`）。`INFRA_MODE=aws` では起動しない（BR-29）
  - 後片付け: バックエンドを起動したときに、残っている `factory-ai-` のコンテナをすべて止める
- 作ったアプリのテスト（AI の処理の後にソフトウェアファウンドリが流すもの）は、プロジェクトの作業場所だけを入れた Docker のコンテナの中で動かす。コンテナからは、データベース・秘密の情報・ほかのプロジェクトに届かない
- プレビュー（B-026）: 「プレビューを開く ↗」で、作ったアプリを、プロジェクトごとの Docker のコンテナ `{CONTAINER_PREFIX}-preview-p{id}` で起動する（動いていればそのまま）
  - コンテナには作業場所の `app/` だけを入れ、`npm ci && npm start` を動かす。待ち受けの番号は環境変数 `PORT`（3000）、画面と API を出すパスは環境変数 `BASE_PATH`（`/factory/preview/p{id}`。B-056）。メモリ 512MB・CPU 1 つまで、隔離のネットワーク `factory-sandbox` につなぐ。ホストの `127.0.0.1` の空いた番号にだけ公開する
  - `/factory/preview/p{id}/` への接続は、バックエンドが受け、ソフトウェアファウンドリのログインと BR-02（作った人と管理者だけ。ほかは 404）を確かめてから、パスを変えずにそのコンテナに中継する（node:http。WebSocket は中継しない）。`/factory/preview/p{id}` は `/factory/preview/p{id}/` に移す（B-056）
  - 中継で外すもの（B-056）: 作ったアプリに送る `Cookie` からソフトウェアファウンドリのログインのクッキーを外す。作ったアプリの応答からは、`Service-Worker-Allowed`（ソフトウェアファウンドリ全体を受け持つ Service Worker を置かせない）・`Clear-Site-Data`（ソフトウェアファウンドリと社内のアプリのクッキーを消させない）と、Path が `/factory/preview/p{id}/` の外を指す `Set-Cookie` を外す
  - `POST /api/projects/:id/preview/opened` は、プレビューのコンテナを起動して、開く URL（`/factory/preview/p{id}/`）を返す
  - 起動を確かめるとき（FR-64）: AI が作り終えたら（初版・アプリの修正・改善）、プレビューのコンテナを起動し直す。止まったら、コンテナのログの最後の 60 行を AI に渡して直させ、もう一度起動する（3 回まで）。起動したコンテナはそのまま動かしておき、「プレビューを開く ↗」ですぐ開ける。AI が自分で確かめたかにかかわらず、プレビューで開けることをソフトウェアファウンドリが確かめる
  - 止めるとき: 60 分（`PREVIEW_IDLE_MINUTES`）中継がなかったら止める。同時に 10 を超えたら、いちばん長く使われていないものを止める【推測】。AI がアプリを直したら止める（次に開くと直したアプリで起動する）。バックエンドを起動したときは、残っているプレビューのコンテナをすべて止める
  - 作業場所の `.gitignore` に `node_modules/` と `app/data/` を書き、作ったアプリの依存関係とプレビューで書いたデータを履歴に入れない
  - コンテナの状態はデータベースに持たず、Docker と、バックエンドのメモリ（最後に中継した時刻）から読む
  - テストは、同じイメージの使い捨てのコンテナで `npm ci && npm test` を流す。ソフトウェアファウンドリが流すのはテストの段階（下）だけで、偽の AI のときも流す。アプリの作成とレビューの指摘の修正の後には流さない（結果を使わないため。アプリの完成は AI が作業の中で `npm test` を流して確かめる。B-122）
  - テストケースの一覧（BR-38。B-090）: AI はテストを作る処理（test）とテストの結果を直す処理（fix の `scope: test`）で、作ったテストケースを作業場所の `docs/テストケース.json`（`[{ "code": "AC-01", "kind": "acceptance", "text": "確かめること" }]`。`kind` は `acceptance`（`code` は `AC-NN`）か `smoke`（`code` は `ST-N`））に書く。ソフトウェアファウンドリは処理の後に読んで確かめ、読めないか、形が違うか、1 件もないときは処理を失敗にする（MSG-E31。BR-29）。テストを作る処理では、受け入れ条件（作業場所の `docs/PRD.md` の AC-NN）とテスト項目（作業場所の `docs/implementation.md`「テストの方針」の「スモークテスト」の表の ST-N）のとおりに作らせる（テスト項目がなければ、スモークテストは AI が考える）。一覧は画面で直せない（直すのは 4. のテスト項目と受け入れ条件。B-102）。テスト項目の表は、4. の文書を作る処理（specs）の指示で、作るアプリの `docs/implementation.md`「テストの方針」に「### スモークテスト」の表として書かせる（スターターキットのテンプレートは変えない。B-102）
  - テストの段階の結果（BR-37。B-040）: テストを流す処理（testRun）と、テストの結果を直す処理（fix の `scope: test`）では、AI が終えた後に `app/test-results/` を空にしてから流し、作ったアプリが出した JUnit XML（`app/test-results/*.xml`）を読む。`<testcase>` の `name` の中の最初の番号（`AC-NN`・`ST-N`。番号のないケースは `T-n`）を指摘の番号にし（`AC-1` と `AC-01` は同じ条件とし、作業場所の PRD の書き方にそろえる。同じ番号のケースが複数あれば、1 つでも通らなければ通らない）、`<failure>`・`<error>` のあるものを通らなかったものとする（内容はケースの名前、理由は失敗のメッセージの 1 行目）。`<skipped>` のあるもの（飛ばしたテスト）も通らなかったものとし、理由は「テストが飛ばされました」にする（B-071）。作業場所の `docs/PRD.md` にある `AC-NN` のうち、XML にケースのないものは、「テストがありません」の通らない受け入れ条件にする。XML は正規表現で読み、ライブラリは足さない。`npm test` が流れないか XML が 1 つもないときは、「作ったアプリのテストを流せませんでした（理由）」で処理を失敗にする（MSG-E31）。fix では、流した結果で、指摘の番号が通らなかったもの（テストがないものを含む）を「修正できず」、ほかを「修正済み」にする。流した結果で、修正の前の指摘になかった受け入れ条件が通らない（テストがないものを含む）ときは、「修正できず」の指摘として足す（B-070）。通らない受け入れ条件は、この回の「修正できず」の受け入れ条件の指摘を数える（BR-13）
  - テストケースごとの結果（BR-37。B-103）: 流すたびに、テストケースの一覧（`docs/テストケース.json`）の行・XML にあって一覧にないケース・PRD にあって一覧にも XML にもない `AC-NN` の結果を、`test_results` にいまのテストの回（`testRound`）として入れ直す（fix の流し直しでは同じ回を消して入れ直す）。突き合わせは番号（`AC-1` と `AC-01` は同じ）で行う。一覧にあって XML にないケースは、スモークテストも「テストなし」の指摘にする
  - トレーサビリティマトリクス（B-103）: 作業場所の `docs/PRD.md` の表の行（`|` で始まる行）のうち、`**AC-NN**` を含む行を、その受け入れ条件を置いた要件の行（ID は 1 列目）とし、`関連：AC-NN`（`関連:` も可）を含む行を関連の要件の行とする。受け入れ条件の文は、`**AC-NN**` の後ろから、次の `**AC-` か行の `|` までを取る（表にない受け入れ条件は、`- AC-NN 文` の箇条書きから取る）。状態は、いまのテストの回の `test_results`（回がなければ、テストケースがあれば「未実施」、なければ「テストなし」）。AI は使わない
  - 偽の AI（`AI_PROVIDER=fake`）のときも、本物と同じ Docker のコンテナで起動する（テストに `factory-sandbox` のイメージとネットワークが要る。Docker の代わりの仕組みでは、コンテナでだけ起きる起動の失敗を見落としたため。B-040・B-049）
- 起動の確かめ（BR-29）: バックエンドは、起動するときに `AI_PROVIDER`（`real`・`fake`）と `INFRA_MODE`（`local`・`aws`）が決まった値か、`fake` と `aws` の組み合わせでないか、`aws` で `AI_UPSTREAM_URL`・`GITHUB_API_URL`（B-166）がないかを確かめ、外れていれば理由をログに出して起動しない。`npm run seed` は `INFRA_MODE=aws` では何も入れずに止まる。AWS の環境の最初の管理者は `npm run create-admin`（FR-102）で作る
- AI に読ませるもの（BR-29）: Claude Agent SDK は `settingSources: ['project']` で呼び、作業場所（`/work`）の CLAUDE.md・`.claude/skills/`・`.claude/settings.json` だけを読ませる（B-064）。コンテナに入れるのは作業場所だけなので、サーバの利用者の設定とソフトウェアファウンドリ自身の CLAUDE.md・スキルは見えない（B-063）。道具には `Skill` を足す
- スターターキット（FR-111。B-064）: `backend/starter-kit/` に、手順書のスターターキット（0→1 の `CLAUDE.md`・`.claude/skills/`・`docs/requirements-design-template.md`）を置く。中身は、ソフトウェアファウンドリの 0→1 で使ったものを写したもので、変えずに置く（リポジトリを複製すれば手順書のやり方で続けられるようにするため）
  - AI の処理の前（`ai/provider.ts` の `runAi`）に、作業場所に足りないファイルだけを写し（上書きしない）、`CLAUDE.md` に残っている `{アプリ名}` をアプリ名にする。最初の AI の処理は「内容をチェックする」（アプリ名が決まっていて、リポジトリができる）なので、そこで履歴に入る。前からあるプロジェクトにも、次の AI の処理で足りないファイルが足される
  - プロンプト（`ai/prompts/`）には、工程ごとに、どのスキル・テンプレートのどの手順をするかと、ソフトウェアファウンドリで変わるところだけを書く。対応は、見積もり（estimate）・質問（questions）・企画書（planningDocs）が planning-interview の手順 2・3、4、5、プロトタイプ（prototype）が create-prototype の手順 4b（ローカル）、要件定義書・設計書（specsQuestions・specs）がテンプレートの「テンプレートの使い方」、実装計画・アプリ作成・テスト・修正（plan・build・test・fix）が CLAUDE.md の「5. 開発の進め方」の 1→10、改善の計画（improvePlan）が CLAUDE.md の 10→100 の手順 2。ソフトウェアファウンドリで変わるところは、AskUserQuestion で聞かずに結果の JSON で返す、止まって待たない、資料はもう置いてある、の 3 つ。結果の JSON の形と、作ったアプリの決まり（プレビューで動かすための約束）は、これまでどおりプロンプトに書く
  - 採らなかった案: 工程ごとの思考の深さ（手順書の `/effort high`）を渡すこと、つながる作業の会話を続けること（`resume`）、`/code-review`・`/security-review` を呼ぶこと。手順書の `/clear`・`/rename`・`/effort` は学ぶための操作で、アプリを作るのに要るものだけを移すため（利用者の答え 2026-12-19）。次の作業に要るものは、作業場所の文書とタスク（答え・指摘）で渡せるので、会話を続けてもトークンと時間が増えるだけになる。`/code-review`・`/security-review` は、ブランチの差分・サブエージェント・自由な形の出力が前提で、指摘の JSON と合わないため、レビューは同じ観点を `docs/security.md`・`docs/coding-conventions.md` を基準に行うようプロンプトに書く
- 作業場所の使い回しをしない（BR-29）: 新しいプロジェクトの作業場所 `data/workspaces/p{id}` が残っていたら、`data/workspaces/.orphaned/p{id}-日時` に移してから作る。`INFRA_MODE=local` のリポジトリの代わり `data/remotes/{プロジェクト名}.git` が、リポジトリをまだ作っていないプロジェクトで残っていたら、同じように `data/remotes/.orphaned/` に移す。データベースだけを作り直したときに、前のプロジェクトのファイルが新しいプロジェクトに出て AI に渡るのを防ぐ
- 作ったアプリの公開（リリース。B-039）: 「デプロイする」で、作ったアプリをソフトウェアファウンドリの EC2 の上のコンテナとして動かし、リバースプロキシの下に公開する。検証を挟まず本番に直接出す（検証はプレビューが受け持つ）
  - イメージを作る: 作業場所の `app/` を、`node_modules/` と `data/` を除いて `data/builds/p{id}/` に写し、ベースのイメージ（`APP_BASE_IMAGE`。Node の小さなイメージ。AWS の環境では ECR に写したもの）のコンテナを隔離のネットワーク `factory-sandbox` で起動して、そこで `npm ci`（なければ `npm install`）を流す（プレビューと同じ依存関係を、ベースのイメージと同じ OS で入れる）。続けて、ソフトウェアファウンドリが決めた Dockerfile（`FROM APP_BASE_IMAGE`・写したフォルダを `/app` に入れる・`USER node`・`npm start`）で `docker build` する（ビルドの中では外に出ない）
  - ECR に置く: `{APP_REPOSITORY}:{publicName}-{version}` のタグで push する。ECR にログインするトークンは `@aws-sdk/client-ecr` の `GetAuthorizationToken` で取る。`INFRA_MODE=local` では push せず、ローカルのイメージのタグにする
  - 名前とパスを決める（BR-34。B-097）: 初めてデプロイするときに、ソフトウェアファウンドリが `publicName` と `publicPath`（`/factory/apps/{publicName}`）を決めて持つ。その後のデプロイでは変えない
  - 入れ替える: コンテナ `{CONTAINER_PREFIX}-app-p{id}` を、新しいイメージで起動し直す。待ち受けの番号は `PORT`（3000）、パスは `BASE_PATH`（`publicPath`）。ホストの `127.0.0.1:{APP_PORT_BASE + プロジェクト ID}`（`APP_PORT_BASE` の既定は 4000。テストは 14000。B-077）にだけ公開し、作ったアプリのデータ `data/apps/{publicName}/` をコンテナの `/app/data` にマウントする（作ったアプリの決まり「書くデータは app/data/ に置く」のまま、版をまたいで残る）。メモリ 512MB・CPU 1 つまで、ネットワークは `factory-sandbox`、`--restart unless-stopped`（ソフトウェアファウンドリやホストを起動し直しても動く）。`INFRA_MODE=aws` では、ログを Docker の `awslogs` で CloudWatch Logs のロググループ `factory-apps`（30 日残す）のストリーム `factory-app-p{id}` に送る（`INFRA_MODE=local` は Docker の既定のまま）。180 秒のうちに応答しなければ、前の版のイメージで起動し直し、MSG-E50 を返す（コンテナのログの最後はコンソールに出す）
  - 振り分ける: ソフトウェアファウンドリが、リバースプロキシに読ませるフォルダ（`data/proxy/`。リバースプロキシのコンテナの `/etc/nginx/apps/`）に `p{id}.conf`（`location {publicPath}/` を `127.0.0.1:{APP_PORT_BASE + ID}` に送る。`{publicPath}` は `{publicPath}/` に移す）を書き、`docker kill -s HUP {PROXY_CONTAINER}` で読み直させる。nginx は読み直しを待たずに戻り、前のワーカが受け付けをやめるまでは新しい接続を前の振り分けで受けることがあるので、HUP の前のワーカの PID を控え、受け付けているワーカがすべて新しいものに替わるまで（最長 10 秒）待ってからデプロイを終える。立ち上がらなければ（振り分けの設定の誤りなど）、ログに出す（B-066）。`PROXY_CONTAINER` がないとき（`npm run dev`）は振り分けを書かず、公開した URL は `http://localhost:{APP_PORT_BASE + ID}{publicPath}/` にする（作ったアプリは `BASE_PATH` の下で動くので、中継なしで開ける）
  - 振り分けで守ること（`docs/security.md` 7.1.）: 作ったアプリに送る `Cookie` からソフトウェアファウンドリのログインのクッキー（`factory_session`）を外す。作ったアプリの応答から `Service-Worker-Allowed`・`Clear-Site-Data` を外し、`Set-Cookie` の Path を `{publicPath}/` に書き換える（プレビューの中継と同じ）。ソフトウェアファウンドリのログインは確かめない（社内のネットワークから誰でも届く。利用者の答え 2026-12-19）
  - アーカイブ・削除（BR-27・BR-32）: アーカイブで `docker stop`、戻すと `docker start`。削除では、コンテナと振り分けを消し、データのフォルダの名前を変えて残す（`docs/design-data-model.md` 4.4.）。ECR のイメージは消さない。履歴から戻しても、公開中のアプリは変えない（次のデプロイで入れ替わる）
  - コンテナの状態はデータベースに持たず、Docker から読む。版は `releases.imageTag` に持つ
  - ログを見る（FR-112。B-060）: `docker logs --tail 500 --timestamps {CONTAINER_PREFIX}-app-p{id}`（標準出力と標準エラーをまとめる）で読み、行ごとに時刻と内容に分けて返す。`awslogs` でも Docker の dual logging（Docker 20.10 から既定で有効）で読める。コンテナがなければ `deployed: false`。ログの中身はソフトウェアファウンドリのログ（コンソール）に出さない。採らなかった案: CloudWatch Logs から読む（前の版のログも見られるが、`@aws-sdk/client-cloudwatch-logs` を足し、`INFRA_MODE=local` の代わりの仕組みも要るため。利用者の答え 2026-12-19）
- 採らなかった案:
  - Claude Code（CLI）を裏で動かす … ソフトウェアファウンドリは Claude Code を直接操作しないことが必須（インタビュー記録）
  - 複数の企業で 1 つの環境を共有する … 質疑の記録 #5 で企業ごとに分けると決めた
  - ソフトウェアファウンドリのコンテナの中で、別の Docker を動かす（Docker in Docker）… privileged の権限が要り、ホストへの影響はむしろ大きく、イメージも二重に持つため（B-027）
  - ソフトウェアファウンドリのコンテナを隔離のネットワーク `factory-sandbox` につなぎ、プレビューにコンテナの名前で中継する … AI が作ったコードからソフトウェアファウンドリの API に届くようになり、中継のコードも開発と本番で分かれるため（B-027）
  - すべてのプロジェクトのプレビューを、Compose で常に動かす 1 つのコンテナで動かす … プロジェクトどうしが互いの作業場所とデータに届き（BR-02）、AI の作業の隔離のコンテナは結局ソフトウェアファウンドリが起動するため（B-027）
  - ソフトウェアファウンドリのイメージをサーバでビルドする（B-027 で採った案）… 社内の環境の EC2 からは npm・Docker Hub・mcr に届かないことがあり、検証用の環境と社内の環境で同じものが動く保証もないため（B-055）
  - `docker buildx imagetools create` で社内の ECR に写す … 1 つのイメージだけのマニフェストを index に包み直すので、ダイジェストが変わるため（確かめた。B-055）
  - 検証用の環境のイメージを弊社のアカウントの CodeBuild で作る … 弊社の開発のパソコンで作れば足りるため（B-055）。社内の環境は、利用企業の PC に Docker が無く、弊社の PC から届かないので CodeBuild で作る（B-141）
  - 弊社で確かめたイメージを、同じダイジェストのまま社内の ECR に写す（B-055 で採った案）… 弊社の PC から利用企業の AWS に届かず、利用企業の PC には Docker が無いため（B-141）
  - 社内の環境のイメージを GitHub のクラウドのランナで作り、OIDC のロールで ECR と SSM を使う … 利用企業の AWS にインターネットから入る口を作ることになり、利用企業の AWS が送信元の IP で絞られていると届かないため（B-141）
  - 利用企業の PC から PowerShell のスクリプトでデプロイする … 利用企業の PC に Docker が無く、イメージを作れないため（B-141）。PC のスクリプトは、イメージを作るのを CodeBuild に任せる形で採った（B-158）
  - 社内の環境へのデプロイを PC から出すやり方だけにする … GitHub への接続を作れる企業では、push だけで出せるほうが手間が少ないため（利用者の答え 2026-12-22。B-158）
  - PC から出すとき、CodeBuild のソースを S3 にして（`Type: S3`）CodeBuild に取らせる … 取った zip のハッシュを確かめられず、EC2 のロールがバケットに書けるので、置いてから読むまでのあいだに差し替えられうるため（B-158）
  - PC から出すとき、ソースの zip のために新しいバケットを作る … 「7.0.」のバケットで足り、ハッシュを確かめれば差し替えも防げるため（利用者の答え 2026-12-22。B-158）
  - 検証用の環境を AWS CLI の手順で作る … 作り直しと撤去を 1 コマンドでできず、使わない間の費用を止めにくいため（B-055）
  - プレビューをプロジェクトごとに ECS（Fargate）で起動する … 数十件のプロジェクトでは、同じサーバの Docker のコンテナで足り、構成が簡単なため。足りなくなったら 10→100 で考える
  - プレビューをソフトウェアファウンドリのサーバのプロセスとして直接動かす … AI が作ったコードがデータベース・秘密の情報・ほかのプロジェクトに届いてしまうため（B-026）
  - プレビューをサブドメイン（`p番号-プロジェクト名.preview.ドメイン`）で分ける（B-026 で採った案）… 社内の ALB は 1 つのホスト名をパスで分ける決まりで、ワイルドカードの DNS と証明書・ホスト名のルールを IT 部門に頼めないため。パスで分けると、作ったアプリが `/api/...` のように先頭からのパスを使うと動かないので、作ったアプリの決まりを「`BASE_PATH` の下で動き、画面からは相対パスで呼ぶ」に変えた（B-056）
  - プレビューと作ったアプリを、ソフトウェアファウンドリと別のホスト名にする … 社内の ALB の決まりで、アプリごとのホスト名は作らない。ソフトウェアファウンドリ自身も社内のほかのアプリと同じホスト名で動くので、プレビューだけを分けても同じオリジンの問題は残る。同じオリジンのまま、パスワードの入れ直し（BR-33）と中継で守る（B-056）
  - 作ったアプリを、ALB のアプリごとのパス・ターゲットグループ・EC2 で動かす（社内のほかのアプリのやり方）… アプリを足すたびに IT 部門に ALB のパスを申請することになるため。リバースプロキシで振り分ける（B-056）
  - リバースプロキシに Caddy を使う … HTTPS は ALB が受けるので、Caddy の自動の HTTPS が要らず、IT 部門になじみのある nginx にした（B-056）
  - プレビューの JavaScript がソフトウェアファウンドリの API を呼ぶのを、`Referer` や独自の見出しで見分けて断る … 同じオリジンの JavaScript は、`fetch` の `referrer` も見出しも自由に付けられ、見分けられないため（B-056）
  - データベースを RDS（PostgreSQL）にする … 1 つの環境は数十人で、サーバ 1 台の SQLite で足りるため（`docs/implementation.md` の「採らなかった技術」）
  - 配布版（Windows の .exe・Mac の .app）をリリースにする … 作ったアプリに Electron の入口を足す処理が要り、AWS でも本物ができず複雑になるため。リリースは AWS の Web へのデプロイだけにした（B-039。Mac は先に質疑の記録 #8 で作らないと決めた）
  - 作ったアプリへの接続を、プレビューと同じようにソフトウェアファウンドリが中継する … ソフトウェアファウンドリを更新して起動し直すあいだ、公開中のアプリに届かなくなるため（B-039）
  - 作ったアプリを ECS（Fargate）や別の EC2 で動かす … 数十件のアプリでは、ソフトウェアファウンドリの EC2 の Docker で足り、ネットワークと権限の申請が増えないため。データは SQLite（ファイル）のまま EBS に持つ。RDS は ECS に移すと決めたときに一緒に考える（B-039）
  - 作ったアプリのイメージに `npm ci` を `docker build` の中で流す … ビルドは隔離のネットワークにつなげず、外への出口を絞れないため（B-039）
  - 作ったアプリを、ソフトウェアファウンドリと別のホスト名にする（B-039 で考え直した）… 公開したアプリは社内の誰でも（管理者も）開くので、プレビューより同じオリジンの危険が大きい。それでも、社内の ALB の決まりで今は分けられないため、危険を受け入れ、別のホスト名を IT 部門に聞く（B-057。`docs/security.md` 7.1.）

## 3.2. 構成要素と責務

| 層 | ファイル | 責務 | ここでしないこと |
|---|---|---|---|
| 画面 | `frontend/src/App.tsx` | ログインの状態、画面の切り替え（プロジェクト・システム管理）、フッタのエラーの知らせ（B-042） | 業務ルールの判定 |
| 画面 | `frontend/src/projects/*.tsx`・`frontend/src/steps/*.tsx`・`frontend/src/admin/*.tsx` | 画面ごとの一覧・フォーム・操作（SC-01〜SC-17。`admin/` はシステム管理） | ID から名称を引く |
| 画面 | `frontend/src/components/*.tsx` | 共通の部品（ヘッダ・左のメニュー・Stepper・ガイド・ボタンの帯・フッタ・確認のダイアログ・処理中のモーダル・全文と Markdown の表示・直す欄（B-072）） | API を呼ぶ |
| API の呼び出し | `frontend/src/api.ts` | `fetch` を 1 か所にまとめ、失敗を `ApiError`（status・message・details）にして投げる。AI の処理の進み具合を取る | 画面ごとに `fetch` を書く |
| 型 | `shared/types.ts` | 画面と API でやり取りするデータの型 | 実行するコードを置く（型だけにする） |
| 起動 | `backend/src/index.ts` | Express の起動（開発は `127.0.0.1:3001`、AWS の環境は ALB からだけ受ける）、JSON の受け取り、ログインの確かめ、画面の配信、共通のエラー処理 | 業務の処理 |
| API | `backend/src/routes.ts` | URL と業務ロジックの関数の対応づけ、リクエストの形の検査、ステータスコードへの変換 | データを直接書き換える |
| ログイン | `backend/src/auth.ts` | パスワードのハッシュ（`node:crypto` の scrypt）、セッション、役割（業務担当者・管理者）の確かめ | 業務ルールの判定 |
| 業務ロジック | `backend/src/store.ts` | 業務ルールの判定（BR-01〜BR-25）、ステップと段階の進め方、名称の解決と計算で求める値、1 つの操作を 1 つのトランザクションにまとめる指示 | SQL を書く、ファイルの形式を扱う、AI を呼ぶ |
| データベース | `backend/src/db.ts` | データベースの接続（`DB_PATH`）、テーブルの作成、SQL、トランザクション、バックアップ | 業務ルールの判定 |
| AI の処理 | `backend/src/jobs.ts` | 時間がかかる処理（AI・デプロイ）を 1 プロジェクト 1 つずつ動かし、進み具合（%）と処理数と作業の内容といまの作業を記録し、作業の行に入るたびと道具を使うたびに `job_events` に 1 行足す（B-047）。処理は区切りの名前で行を進め、予定にない区切りは行を足す（B-031）。% の分母は、同じ種類の処理の直近 10 回の処理数の平均（B-046） | 業務ルールの判定 |
| AI サービス | `backend/src/ai/*.ts` | AI サービスの選択（`provider.ts`）、Claude Agent SDK でのエージェントの実行と接続の確認（`anthropic.ts`。Anthropic と Microsoft Foundry。CLI は隔離のコンテナで動かす）、API キーを付ける中継（`relay.ts`。B-063）、AI サービスへの問い合わせをプロキシに通す（`proxy.ts`。B-162）、テスト用の偽の AI（`fake.ts`）、工程ごとにスターターキットのどの手順をするかと結果の形を書いたプロンプト（`prompts/`。B-064） | データベースを書き換える |
| 作業場所 | `backend/src/workspace.ts` | プロジェクトの作業場所のファイル、git（コミット・push・前の状態に戻す）、GitHub のリポジトリを作る、隔離のコンテナでコマンドを動かす | 業務ルールの判定 |
| ファイルの入出力 | `backend/src/files.ts` | アップロードの受け取り（種類・大きさ）、業務データのシート・列の名前・行の数を読む、アプリ原案の文字を取り出す | 業務ルールの判定、データベースを直接書き換える |
| プレビュー | `backend/src/preview.ts` | プレビューのコンテナの起動・停止、`/factory/preview/p{id}/` の中継（ログインの確かめと、外す見出し）、プロトタイプの配信 | 業務ルールの判定 |
| 公開中のアプリ | `backend/src/apps.ts` | 作ったアプリのイメージを作る・ECR に置く・コンテナを入れ替える・止める・動かし直す・消す、リバースプロキシの振り分けを書いて読み直させる（B-039） | 業務ルールの判定 |
| AWS | `backend/src/aws.ts` | S3（バックアップ）、ECR（ログインのトークン）、Secrets Manager（API キー） | 業務ルールの判定 |
| メッセージ | `backend/src/messages.ts` | エラーの文言 | — |

## 3.3. 処理の流れ

### データの取り込み（1. 初期設定・情報入力で業務データを置く）

```mermaid
sequenceDiagram
  actor U as 業務担当者
  participant FE as 画面（SC-03）
  participant R as routes.ts
  participant F as files.ts
  participant S as store.ts
  participant W as workspace.ts
  participant D as db.ts
  U->>FE: ① 業務データ（.xlsx）をドロップする
  FE->>R: ② POST /api/projects/:id/files（multipart）
  R->>R: ③ ログイン・種類（.xlsx/.csv）・大きさ（20 MB）を確かめる（400/413）
  R->>S: ④ addFile(projectId, userId, file)
  S->>S: ⑤ 作った人か・いまのステップが 1. かを確かめる（403/422）
  S->>F: ⑥ シート・列の名前・行の数を読む（読めなければ 400）
  S->>W: ⑦ data/業務データ/ に置き、コミットして push する
  S->>D: ⑧ トランザクション: project_files・data_sheets に追加、履歴に 1 行、チェック済みを外す
  D-->>S: ⑨ 保存した行
  S-->>R: ⑩ ProjectFileView[]（シートの一覧つき）
  R-->>FE: ⑪ 201
  FE->>R: ⑫ GET /api/projects/:id（取り直す）
```

### 代表的な更新処理（3. プロトタイプの修正）

```mermaid
sequenceDiagram
  actor U as 業務担当者
  participant FE as 画面（SC-05）
  participant R as routes.ts
  participant S as store.ts
  participant J as jobs.ts
  participant A as ai/provider.ts
  participant W as workspace.ts
  participant D as db.ts
  U->>FE: ① 直したいことを書いて「プロトタイプの修正」を押す
  FE->>R: ② POST /api/projects/:id/prototype/fixes
  R->>S: ③ fixPrototype(projectId, userId, text)
  S->>S: ④ 作った人・いまのステップと段階が 3. の「プロトタイプの修正」か 6. の「プロトタイプで確認」（B-182）・動いている処理がないことを確かめる（403/422/409）
  S->>J: ⑤ 処理を登録する（jobs に 1 行）
  R-->>FE: ⑥ 202（jobId）
  FE->>FE: ⑦ 処理中のモーダルを出し、1 秒ごとに GET /api/jobs/:jobId
  J->>A: ⑧ 選んだ AI サービスでエージェントを動かす（企画書・プロトタイプを読み、直す）
  A->>W: ⑨ 作業場所のファイルを直す（コマンドは隔離のコンテナで）。区切りに入るたびと道具を使うたびに処理数と進み具合を、道具を使うたびに読み書き・検索している対象を jobs に書き、区切りと対象を job_events に足す
  J->>W: ⑩ コミットして push する（失敗したら作業場所を直前の履歴に戻す）
  J->>D: ⑪ トランザクション: 版を 1 つ上げ、履歴に 1 行、jobs を「済み」に
  FE->>R: ⑫ 済みを受けて GET /api/projects/:id（取り直す）
```

### 更新処理の約束

- 1 つの操作で変わる行（複数の表にまたがる変更）は、1 つのトランザクションで保存する。途中で失敗したら、すべて取り消す
- 業務ルールの判定は、同じトランザクションの中で行う。判定してから保存するまでの間に、データが変わらないようにする
- `better-sqlite3` の API は同期で動くので、更新のリクエストは 1 件ずつ順に処理される
- データベースを開くときに、外部キーの制約を有効にする（`PRAGMA foreign_keys = ON`）。同時に読むため `journal_mode = WAL` にする
- 時間のかかるコマンド（隔離のコンテナでの作ったアプリのテスト・イメージの作成・ECR への push）は非同期で流し、そのあいだもほかの要求に答える。すぐ終わるコマンド（コンテナの削除・状態の確かめ・git）は同期のままにする（B-119）
- AI の処理は時間がかかるので、リクエストの中では待たず、`jobs` に登録して 202 を返す。処理は `jobs.ts` が 1 プロジェクトにつき 1 つずつ動かし（BR-19）、済んだらデータベースを 1 つのトランザクションで更新する
- 自動モード（FR-114・BR-36。B-058）は `auto.ts` が進める。`jobs.ts` は処理が終わる（成功・失敗）たびに `auto.ts` に知らせ、`auto.ts` はプロジェクトの状態（ステップ・段階・質問・指摘・リリース）から次の操作を決めて、作った人として、手で操作したときと同じ `store.ts` の関数を呼ぶ（業務ルールの判定を同じにするため）。すぐ終わる操作（次のステップへ進む・段階を進める）は続けて行い、AI の処理を始めたら、その終わりの知らせを待つ。次の処理は、前の処理の終わりと同じ流れの中で始めるので、そのあいだにほかの AI の処理が入らない（BR-19）。質問の答えを待つときは `waiting` にして待ち、最後の質問に答えたら `running` に戻す。バックエンドを起動したときは、`running`・`stopping` のプロジェクトを `stopped` にする（動いていた処理を失敗にするのと同じ）
- プロジェクトのファイルを変える処理は、最後にコミットして GitHub に push し（システム管理の「GitHub」で GitHub を使うとき。B-167）、そのコミットを履歴の行に結び付ける。push に失敗したときは、作業場所のコミットは残し、次の操作のときに push し直す

## 3.4. API 設計

### 共通の約束

- パスは `/factory/api/...`（`BASE_PATH` の下。この表では `BASE_PATH` を省いて `/api/...` と書く。B-056）。本文は JSON（UTF-8）。キーは camelCase、日付は `YYYY-MM-DD`、日時は `YYYY-MM-DDTHH:mm:ss+09:00` の文字列
- ログインは HttpOnly・Secure・SameSite=Lax・Path=`/factory` のクッキー（セッション）で保つ。`/api/auth/login` と `/api/health` のほかは、ログインしていないと 401
- 2 段階認証（BR-45。B-152）: パスワードが合うとセッションを作り、2 段階認証のコードを確かめるまでは、そのセッションで `/api/auth/me`・`/api/auth/totp/setup`・`/api/auth/totp`・`/api/auth/logout` のほかを 401（MSG-E56）で断る（`auth.ts` の `requireLogin`）。コードは RFC 6238（HMAC-SHA1・30 秒・6 桁。前後 1 つの時間の窓まで）を `node:crypto` で確かめ、QR コードの画像は `qrcode` で作る（B-152）。鍵は 20 バイトの乱数を Base32 にしたもの
- 元に戻せない操作と権限・設定の操作（BR-33）は、リクエストの本文の `password` に、ログインしている人のパスワードを入れる（`ReauthInput`）。ないか誤っていれば 422（MSG-E48）。誤りはログインの失敗と同じに数える（B-056）
- すべての応答に `X-Frame-Options: DENY` と、CSP の `frame-ancestors 'none'` を付ける（B-056）
- エラーの本文は `{ "error": "メッセージ", "details": [...] }`（`details` は入力やファイルの形式の誤りを複数返すときだけ）
- 時間がかかる処理は 202 と処理の ID（`JobRef` の `jobId`）を返し、`GET /api/jobs/:jobId` で進み具合を取る

| ステータス | 意味 |
|---|---|
| 200 / 201 / 202 / 204 | 成功（取得・更新 / 登録 / 処理を受け付けた / 削除） |
| 400 | リクエストの形の誤り（必須の欠け・型・日付の形・値の範囲）、受け取ったファイルの形式の誤り |
| 401 | ログインしていない、ログインの期限切れ、ID かパスワードの誤り |
| 403 | 権限がない（作った人でない・管理者でない・読むだけで開いている） |
| 404 | 指定した ID のデータがない（ほかの人のプロジェクトで、管理者でないときも 404） |
| 409 | 準備ができていない状態での操作、同じプロジェクトで AI の処理が動いている、生成 AI の設定がない、生成 AI の接続が確認できていない（BR-26） |
| 413 | ファイルが上限のサイズを超える |
| 422 | 業務ルールの違反 |
| 500 | 保存の失敗、その他の想定外のエラー |

### API の一覧

| # | メソッドとパス | 用途 | リクエスト | 成功時の応答 | 主なエラー |
|---|---|---|---|---|---|
| 1 | `POST /api/auth/login` | ログイン | `LoginInput` | 200 `Me` | 400・401 |
| 2 | `POST /api/auth/logout` | ログアウト | — | 204 | — |
| 3 | `GET /api/auth/me` | ログインしている人 | — | 200 `Me` | 401 |
| 4 | `POST /api/auth/password` | パスワードの変更 | `PasswordInput` | 204 | 400・401 |
| 112 | `GET /api/auth/totp/setup` | 2 段階認証の登録の QR コードと鍵（登録していないときだけ。登録するまでは同じ鍵。BR-45。B-152） | — | 200 `TotpSetup` | 401・422（登録済み） |
| 113 | `POST /api/auth/totp` | 2 段階認証のコードを確かめる（登録していなければ登録する。BR-45。B-152） | `{ code: string }` | 200 `Me` | 400・401（MSG-E55・MSG-E08） |
| 5 | `GET /api/projects` | 自分のプロジェクトの一覧。`?archived=1` でアーカイブしたものも含める（B-003・B-051） | — | 200 `ProjectCard[]` | 401 |
| 6 | `POST /api/projects` | 新しいプロジェクト | — | 201 `ProjectView` | 401 |
| 7 | `GET /api/projects/:id` | プロジェクトを開く（管理者は読むだけ）。アーカイブしたものは開けない（BR-27） | — | 200 `ProjectView` | 404 |
| 61 | `POST /api/projects/:id/archive` | アーカイブする（BR-27。B-003。パスワードは求めない。B-075） | — | 204 | 403（管理者）・404・409 |
| 62 | `POST /api/projects/:id/restore` | アーカイブから戻す（BR-27。B-003） | — | 200 `ProjectCard` | 403・404 |
| 67 | `DELETE /api/projects/:id` | アーカイブしたプロジェクトを削除する。GitHub のリポジトリは名前を変えて残す（BR-32。B-051） | `ReauthInput`（BR-33） | 204 | 403（管理者）・404・409（アーカイブしていない・AI の処理中）・422（パスワード）・502（リポジトリの名前を変えられない） |
| 8 | `PATCH /api/projects/:id` | プロジェクト名・アプリ名と、実行モード・事前設定（`auto`。1. でだけ。FR-113。B-058・B-097） | `ProjectNameInput` | 200 `ProjectView` | 400・403・422 |
| 107 | `PUT /api/projects/:id/ai-model` | そのプロジェクトで使うモデルを記録する（作った人だけ。どのステップでも。使う接続のモデルの一覧にあるものだけ受け付ける。`null` なら接続のモデルに戻す。次に始める AI の処理から使い、動いている処理は変えない。FR-128。B-174） | `AiModelInput`（`model: string \| null`） | 200 `ProjectView`（`aiModel`: いま使うモデル、`aiModels`: 選択肢） | 400（一覧にない）・403・404 |
| 72 | `POST /api/projects/:id/auto/stop` | 自動モードを止める。処理が動いていれば `stopping` にし、その処理が終わったら止める（FR-114。B-058） | — | 200 `ProjectView` | 403・422（自動モードで進めていない） |
| 9 | `POST /api/projects/:id/files` | アプリ原案・業務データを置く | multipart（`kind`・`files`） | 201 `ProjectFileView[]` | 400・403・413・422 |
| 109 | `PUT /api/projects/:id/features` | 作るアプリの汎用的な機能を保存する（作った人だけ。1. にいるあいだだけ。決まったキーだけ。二段階認証・利用者の管理・役割による権限はログイン画面と一緒にだけ。チェック済みは外さない。FR-130・BR-44。B-181） | `AppFeaturesInput` | 200 `ProjectView` | 400・403・404・422 |
| 121 | `GET /api/projects/:id/app-ai` | 作ったアプリの生成 AI の接続を取る（作った人と管理者。API キーは入力済みかどうかだけ。FR-141。B-194） | — | 200 `AppAiSettingView` | 404 |
| 122 | `PUT /api/projects/:id/app-ai` | 作ったアプリの生成 AI の接続を保存する（作った人だけ。どのステップでも。汎用的な機能で「生成 AI の利用」を選んだプロジェクトだけ。API キーは Secrets Manager の `factory/app-ai/p{id}` に置き、空なら保存したものを使う。動いているプレビューを止め、公開中のアプリを新しい接続で動かし直す。FR-141。B-194） | `AppAiSettingInput` | 200 `AppAiSettingView` | 400・403・404・422（「生成 AI の利用」を選んでいない） |
| 108 | `PUT /api/projects/:id/files/:fileId/note` | アップロード済みファイルの補足説明を保存する（作った人だけ。1. にいるあいだだけ。1,000 文字まで。前後の空白を除き、空なら消す。チェック済みは外さない。FR-129。B-177） | `FileNoteInput`（`note: string`） | 200 `ProjectFileView[]` | 400・403・404・422（1. でない） |
| 73 | `PUT /api/projects/:id/stage/current` | 1. の「前へ」「次へ」で、いまの段階（0〜3。自動モードのときは 0〜4。B-181）を記録する。先へ進む条件（BR-05。「生成 AI の利用」を選んでいれば、作ったアプリの生成 AI の接続を保存していること。B-194）を満たさなければ断る（B-072・B-076・B-082） | `ReviewPositionInput` | 200 `ProjectView` | 400・403・422（MSG-E52） |
| 10 | `POST /api/projects/:id/check` | 内容をチェックする（1. の段階「アプリ原案・業務データ」でだけ。BR-05。B-076） | — | 202 `JobRef` | 403・422 |
| 11 | `POST /api/projects/:id/advance` | 次のステップへ進む（5.・6. ではリリース） | — | 200 `ProjectView` | 403・422 |
| 12 | `POST /api/projects/:id/stage` | 段階を進める（5.・6. の修正（`fix`。B-135・B-144）・レビュー・テスト・リリースへ。6. のレビューへは 51） | `StageInput` | 200 `ProjectView` | 403・422 |
| 13 | `GET /api/jobs/:jobId` | AI の処理の進み具合 | — | 200 `JobView` | 404 |
| 14 | `GET /api/projects/:id/history` | 履歴の一覧 | — | 200 `HistoryView[]` | 404 |
| 15 | `POST /api/projects/:id/history/:historyId/restore` | この状態に戻す | `ReauthInput`（BR-33） | 200 `ProjectView` | 403・404・409・422（パスワード） |
| 65 | `GET /api/projects/:id/jobs` | 処理の履歴の一覧（新しい順。FR-105。B-047） | — | 200 `JobSummary[]` | 404 |
| 66 | `GET /api/projects/:id/jobs/:jobId/events` | 処理の細かい内容（起きた順。B-047） | — | 200 `JobEvent[]` | 404 |
| 71 | `GET /api/projects/:id/app-logs` | 公開中のアプリのログの最後の 500 行（古い順。FR-112。B-060） | — | 200 `AppLogView` | 404 |
| 92 | `GET /api/projects/:id/repo/files` | プロジェクトのリポジトリ（作業場所の HEAD）のファイルの一覧（パスの順。`git ls-tree`。FR-124。B-130） | — | 200 `RepoFile[]` | 404 |
| 93 | `GET /api/projects/:id/repo/file?path=…` | そのファイルの中身（`git show HEAD:パス`。パスは一覧にあるものだけ受け付ける。B-130。添付ファイルとして返す `download=1` は B-175 でなくした） | — | 200 ファイルの中身 | 404 |
| 94 | `GET /api/projects/:id/repo/archive` | リポジトリのファイルをまとめた zip（`git archive --format=zip HEAD`。ファイル名は `プロジェクト名.zip`。B-130） | — | 200 zip | 404 |
| 16 | `GET /api/projects/:id/interview` | 密度・質問・答え | — | 200 `InterviewView` | 404 |
| 17 | `POST /api/projects/:id/interview/density` | 密度を選ぶ・選び直す | `DensityInput` | 202 `JobRef` | 403・409・422 |
| 115 | `POST /api/projects/:id/interview/questions/refine` | 「質問の趣旨」に沿って、同じ数の質問を作り直す（処理の種類は `questions`。方向づけの文を AI に渡す。FR-139・BR-47。B-004） | `RefineInput` | 202 `JobRef` | 400・403・409・422 |
| 18 | `POST /api/projects/:id/interview/start` | 質問を開始する | — | 200 `InterviewView` | 403・422 |
| 19 | `POST /api/projects/:id/interview/answers` | 答える（選択肢は複数でもよい。BR-28。すべてに答える前は、答えた質問の答え直しを受け付ける。BR-30。最後に答えても企画書は作らない。B-129） | `AnswerInput` | 200 `InterviewView` | 400・403・422 |
| 88 | `POST /api/projects/:id/interview/finish` | すべての質問に答えた後に、段階「プロトタイプ企画書の作成」に進む（B-129） | — | 200 `ProjectView` | 403・422 |
| 89 | `POST /api/projects/:id/interview/planning-docs` | 段階「プロトタイプ企画書の作成」で、企画書の初期版とインタビュー記録を作る。作り終えると作業場所に `.factory/planning-docs.json` を書き、これがあるときだけ 2. を終えられる（BR-06。履歴から戻すと、作業場所と一緒に戻る。作った後は 422。B-129） | — | 202 `JobRef` | 403・409・422 |
| 90 | `PUT /api/projects/:id/design-system` | 段階「デザインシステムの選択」で選んだものを保存して、段階「プロトタイプの作成」に進む。`designSystem: null` なら、プロトタイプを作る前だけ、段階「デザインシステムの選択」に戻る（B-131） | `DesignSystemInput`（`designSystem` は null でもよい） | 200 `ProjectView` | 400・403・422 |
| 20 | `POST /api/projects/:id/prototype` | 段階「プロトタイプの作成」で、保存したデザインシステムでプロトタイプを作る（段階は変えない。B-131） | — | 202 `JobRef` | 403・409・422 |
| 91 | `POST /api/projects/:id/prototype/next` | プロトタイプを作った後に、次の段階（「プロトタイプの動作確認」→「プロトタイプの修正」）に進む（B-131） | — | 200 `ProjectView` | 403・422 |
| 21 | `POST /api/projects/:id/prototype/fixes` | プロトタイプの修正 | `FixInput` | 202 `JobRef` | 400・403・409・422 |
| 22 | `POST /api/projects/:id/prototype/design-system` | 段階「プロトタイプの修正」で、直した内容を残したままデザインシステムを変える（画面のボタンは 10→100 の「その他の修正」に置く。B-134） | `DesignSystemInput` | 202 `JobRef` | 403・409・422 |
| 23 | `GET /preview/:id/prototype/` | プロトタイプを開く（別のタブ）。画面は、開けるようになるまで `HEAD` で確かめる（まだファイルがなければ 404。B-132）。CSP の `connect-src 'none'`・`form-action 'none'` を付け、AI が作った画面からソフトウェアファウンドリの API を呼ばせない（B-056） | — | 200 HTML | 401・404 |
| 103 | `GET /api/projects/:id/prototype/check` | プロトタイプを開けるか（作った人と管理者。開けなければ理由を返し、コンソールにエラーを 1 行残す。FR-43。B-169） | — | 200 `{ ok: boolean; reason?: string }` | 403・404 |
| 63 | `POST /api/projects/:id/prototype/opened` | 3. で、いまの版のプロトタイプを開いたことを記録する（FR-47。B-042） | — | 200 `ProjectView` | 403・422 |
| 64 | `POST /api/projects/:id/intro` | いまのステップのはじめの説明を見せたと記録する（BR-31。履歴に残さず、最終更新も変えない。B-044） | — | 200 `ProjectView` | 403 |
| 24 | `POST /api/projects/:id/specs` | 段階「要件・設計に関するインタビュー内容の分析」の「インタビュー内容の分析」（質問を作る。聞くことがなければ、そのまま要件定義書・設計書を作る。B-183） | — | 202 `JobRef` | 403・409・422 |
| 116 | `POST /api/projects/:id/specs/questions/refine` | 4. の質問を、「質問の趣旨」に沿って同じ数で作り直す（処理の種類は `specsQuestions`。FR-139・BR-47。B-004） | `RefineInput` | 202 `JobRef` | 400・403・409・422 |
| 111 | `POST /api/projects/:id/specs/start` | 「インタビューを始める」で、段階「要件・設計に関するインタビュー」に進む（質問を作った後だけ。B-183） | — | 200 `ProjectView` | 403・422 |
| 25 | `POST /api/projects/:id/specs/answers` | 4. の要件・設計に関するインタビューに答える（2. と同じ答え方に、実施するフェーズ `phase` を足す。BR-28・BR-30。B-183） | `AnswerInput` | 200 `InterviewView` か 202 `JobRef` | 400・403・422 |
| 26 | `GET /api/projects/:id/reviews/:kind` | 4. の内容・5. の実装計画（`kind` は `specs`・`plan`） | — | 200 `ReviewItemView[]` | 404 |
| 27 | `PUT /api/projects/:id/reviews/:kind/:index` | 直接内容を修正（全文を保存） | `FullTextInput` | 200 `ReviewItemView` | 400・403・422 |
| 28 | `PUT /api/projects/:id/reviews/specs/current` | 4. の「前へ」「次へ」で、いまの内容を記録する（段階。BR-06。B-054） | `ReviewPositionInput` | 200 `ProjectView` | 400・403・422 |
| 29 | `POST /api/projects/:id/reviews/specs/:index/proposals` | 修正内容を提案（Before / After） | `FixInput` | 202 `JobRef`（結果は `ProposalView`） | 400・403・409・422 |
| 30 | `POST /api/projects/:id/reviews/specs/:index/proposals/:proposalId/apply` | OK。反映する | — | 200 `ReviewItemView` | 403・404・422 |
| 31 | `POST /api/projects/:id/reviews/plan/:index/fixes` | 計画の修正（実装計画） | `FixInput` | 202 `JobRef` | 400・403・409・422 |
| 32 | `POST /api/projects/:id/plan` | 実装計画を立てる | — | 202 `JobRef` | 403・409・422 |
| 95 | `POST /api/projects/:id/plan/approve` | この実装計画で作る（承認して段階「アプリ作成」へ。B-135） | — | 200 `ProjectView` | 403・422 |
| 33 | `POST /api/projects/:id/build` | 段階「アプリ作成」の「アプリの作成」（B-135） | — | 202 `JobRef` | 403・409・422 |
| 34 | `POST /api/projects/:id/preview/opened` | プレビューのコンテナを起動し（動いていればそのまま）、開いたことを記録し、開く URL（`/factory/preview/p{id}/`）を返す（B-056） | — | 200 `PreviewView` | 403・409（起動できない。理由を details に） |
| 60 | `GET /preview/p{id}/…`（すべてのメソッド） | 作ったアプリのプレビューへの中継（ログインと BR-02 を確かめ、ソフトウェアファウンドリのクッキーと危ない見出しを外す。B-056） | 作ったアプリのもの | 作ったアプリの応答 | 404・503（止まっている。「プレビューを開く ↗」で起動し直す） |
| 74 | `GET /api/projects/:id/test-cases` | テストケースの一覧（作業場所の `docs/テストケース.json`。B-090） | — | 200 `TestCaseView[]` | 404 |
| 86 | `GET /api/projects/:id/test-results` | いまのテストの回の、テストケースごとの結果（対処のための指摘を含む。B-103） | — | 200 `TestResultView[]` | 404 |
| 87 | `GET /api/projects/:id/traceability` | トレーサビリティマトリクス（B-103） | — | 200 `TraceRow[]` | 404 |
| 78 | `POST /api/projects/:id/tests/run` | テストの実行（B-090） | — | 202 `JobRef` | 403・409・422 |
| 83 | `POST /api/projects/:id/releases/skip` | 6. のリリースをスキップする。デプロイする前だけ。いまの修正をリリース待ち（`pending`）にし、「取り組む 1 件を選ぶ」に戻す（BR-40。B-094） | — | 200 `ProjectView` | 403・404・422 |
| 35 | `POST /api/projects/:id/preview/fixes` | アプリの修正 | `FixInput` | 202 `JobRef` | 400・403・409・422 |
| 36 | `POST /api/projects/:id/review` | レビューを始める。隔離のコンテナの AI に `/security-review`・`/code-review` を流す。6. は選んだ対象と差分の範囲で、5. はいつも両方の対象とすべてのコード（`range: all` と同じ。B-124）。範囲は、作業場所の git の HEAD を一時のブランチ（`factory-review`）に移して差分の起点に向け、まだコミットしていない変更として見せる（作業ツリーとコミットは変えず、終わったら戻す。BR-12。B-092） | 6. は `ReviewInput`（`kinds`: `code`・`security` の 1 つ以上、`range`: `release`・`improvement`・`all`）。5. は送らない | 202 `JobRef` | 400・403・409・422 |
| 84 | `POST /api/projects/:id/review/skip` | 6. のレビューを、始める前にスキップしてテストの段階に進む（BR-12。B-095） | — | 200 `ProjectView` | 403・404・422 |
| 38 | `GET /api/projects/:id/findings` | レビュー・テストの指摘 | — | 200 `FindingView[]` | 404 |
| 39 | `POST /api/projects/:id/findings/apply` | 修正する（対処を送る）。レビューは、直した後に同じ処理の中で、同じ対象・範囲でもう一度レビューし、前の回の結果をもう一度のレビューで決めて、指摘を新しい回として入れる（BR-41。B-101） | `FindingActionsInput` | 202 `JobRef` | 400・403・409・422 |
| 40 | `GET /api/projects/:id/releases` | リリース（デプロイした版）の一覧 | — | 200 `ReleaseView[]` | 404 |
| 41 | `POST /api/projects/:id/releases` | デプロイする（B-039。公開する URL はソフトウェアファウンドリが決める（BR-34。B-097）。6. では `version`（`vX.Y.Z`。前にリリースした版より大きい番号。BR-16。B-093）を直せる。デプロイ先は選べない（B-108）。失敗したら前の版のまま。処理の結果に MSG-E50） | `{ version?: string }` | 202 `JobRef` | 400・403・409・422 |
| 42 | `POST /api/projects/:id/releases/:releaseId/opened` | 公開した URL を開いたことを記録する（BR-15。B-039） | — | 200 `ReleaseView` | 403・404 |
| 43 | `PUT /api/projects/:id/releases/:releaseId/check` | 確かめた・通らない受け入れ条件を確かめた | `ReleaseCheckInput` | 200 `ReleaseView` | 403・422 |
| 97 | `PUT /api/projects/:id/release-checks` | レビューの状況を確かめた・テストの状況を確かめた（デプロイする前だけ。BR-42。B-138） | `ReleaseAckInput` | 200 `ProjectView` | 403・422 |
| 44 | `GET /api/projects/:id/backlog` | バックログとリリース待ちの修正 | — | 200 `BacklogView` | 404 |
| 45 | `POST /api/projects/:id/backlog` | バックログの追加 | `BacklogInput` | 201 `BacklogView` | 400・403・422 |
| 46 | `POST /api/projects/:id/improvements` | これに取り組む（取り組む項目を記録して、段階「プロトタイプで確認」に進む。B-182） | `ImprovementInput` | 200 `ProjectView` | 403・404・409・422 |
| 110 | `POST /api/projects/:id/improvements/:impId/plan` | 段階「プロトタイプで確認」の「次へ」で、計画を立てて段階「計画を承認する」に進む（FR-131。B-182） | — | 202 `JobRef` | 403・404・409・422 |
| 96 | `POST /api/projects/:id/improvements/design-system` | その他の修正でデザインシステムを選び直す（記録して、バックログに足し、その項目の段階「プロトタイプで確認」に進む。FR-46。B-134・B-182） | `DesignSystemInput` | 200 `ProjectView` | 400・403・409・422 |
| 47 | `PUT /api/projects/:id/improvements/:impId/plan` | 計画の全文を保存 | `FullTextInput` | 200 `ImprovementView` | 400・403・422 |
| 48 | `POST /api/projects/:id/improvements/:impId/plan/fixes` | 計画の修正 | `FixInput` | 202 `JobRef` | 400・403・409・422 |
| 49 | `POST /api/projects/:id/improvements/:impId/approve` | この計画で進める（作る） | — | 202 `JobRef` | 403・409・422 |
| 50 | `PUT /api/projects/:id/improvements/:impId/check` | プレビューで動きを確かめた | `CheckInput` | 200 `ImprovementView` | 403・422 |
| 51 | `POST /api/projects/:id/improvements/:impId/next` | 選んだ段階へ進む | `ImprovementNextInput` | 200 `ProjectView` | 400・403・422 |
| 52 | `GET /api/admin/usage?from=YYYY-MM-DD&to=YYYY-MM-DD` | 利用状況（`from`・`to` は任意。入れた期間で数える。FR-140・BR-48。B-009） | — | 200 `UsageView` | 400・403 |
| 117 | `GET /api/admin/usage.csv?from=&to=` | 利用状況の表を CSV で書き出す（UTF-8・BOM 付き。`Content-Disposition: attachment; filename="usage-YYYYMMDD.csv"`。FR-140。B-009） | — | 200 `text/csv` | 400・403 |
| 53 | `GET /api/admin/ai-settings` | 生成 AI の接続の一覧（保存した接続すべて。作った順。B-109・B-170） | — | 200 `AiSettingView[]` | 403 |
| 54 | `POST /api/admin/ai-settings` | 接続を作る（`provider` は `foundry`・`anthropic`。入力を確かめ、同じ情報で接続を確かめ、接続できたときだけ保存して接続できたと記録する。接続できなければ 422（MSG-E41 と理由）。まだ使う接続がなければ、使う接続にする。BR-26・B-028・B-109・B-170） | `AiSettingInput`（`provider`・`name`・`password` を含む。BR-33） | 201 `AiSettingView` | 400（入力・接続先・接続名）・403・422（パスワード・接続できない） |
| 104 | `PUT /api/admin/ai-settings/:id` | 接続を直す（接続先は変えない。API キーが空なら保存してあるものを使う。ほかは 54 と同じ。B-170） | `AiSettingInput`（`name`・`password` を含む。BR-33） | 200 `AiSettingView` | 400・403・404・422（パスワード・接続できない） |
| 55 | `POST /api/admin/ai-settings/test` | 保存する前の接続を確かめる（結果は記録しない。`id` があれば、空の API キーにその接続の保存したものを使い、接続先もその接続のものにする）。Anthropic は、先に `GET /v1/models` でモデルの ID の一覧を取り、`model` が空なら一覧の先頭（取れなければ claude-opus-5-5）に問い合わせ、接続できたら問い合わせたモデルを `model` に、取った一覧を `models` に入れる（取れなければ `models` は入れない。B-172。Microsoft Foundry は chat.completions に問い合わせ、一覧は取らない。B-087・B-109・B-159・B-170） | `AiSettingInput`（`provider` か `id` と、`password` を含む。BR-33） | 200 `AiTestResult` | 400・403・404・422（パスワード） |
| 105 | `POST /api/admin/ai-settings/:id/test` | 保存してある接続を確かめ直し、結果と取ったモデルの一覧を記録する（B-170） | `ReauthInput`（BR-33） | 200 `AiTestResult` | 403・404・422（パスワード） |
| 85 | `POST /api/admin/ai-settings/:id/activate` | 使う接続を切り替える（接続できたと記録されていなければ 422。次に始める AI の処理から使う。BR-26・FR-121。B-109・B-170） | `ReauthInput`（BR-33） | 200 `AiSettingView[]` | 403・404・422（パスワード・未確認） |
| 106 | `DELETE /api/admin/ai-settings/:id` | 接続と API キーの置き場を消す（使っている接続は 422。BR-26・FR-08。B-170） | `ReauthInput`（BR-33） | 200 `AiSettingView[]` | 403・404・422（パスワード・使用中） |
| 98 | `GET /api/admin/proxy` | プロキシの設定（保存していなければ `null`。パスワードは入力済みかどうかだけ。B-162） | — | 200 `ProxySettingView \| null` | 403 |
| 99 | `PUT /api/admin/proxy` | プロキシの設定を保存（ホストが空なら、設定とパスワードを消す。`useAuth` が偽なら、ユーザ ID とパスワードを消す。B-165。プロキシを通す接続を「未確認」に戻す。BR-26・FR-126。B-162・B-170） | `ProxySettingInput`（`password` を含む。BR-33） | 200 `ProxySettingView \| null` | 400・403・422（パスワード） |
| 100 | `GET /api/admin/github` | GitHub の設定（まだ保存していなければ、使う・`.env` の Organization。トークンは入力済みかどうかだけ。B-167）と、GitHub の状態（`problem`: 接続できない理由か `null`。B-166） | — | 200 `GithubSettingView` | 403 |
| 101 | `PUT /api/admin/github` | GitHub の設定を保存（使わないにしても Organization とトークンは残す。FR-127） | `GithubSettingInput`（`password` を含む。BR-33） | 200 `GithubSettingView` | 400・403・422（パスワード） |
| 102 | `POST /api/admin/github/test` | 入れた（空なら保存した）トークンで Organization を読めるかを、入れた `useProxy` のとおりに確かめる（B-163）。保存はしない（`INFRA_MODE=local` では、`GITHUB_API_URL` がなければ、いつも接続できたとする） | `GithubSettingInput`（`password` を含む。BR-33） | 200 `{ ok: boolean; message: string }` | 400・403・422（パスワード） |
| 56 | `GET /api/admin/users` | 利用者の一覧 | — | 200 `UserView[]` | 403 |
| 57 | `POST /api/admin/users` | 利用者を登録 | `UserInput`（`password` を含む。BR-33） | 201 `UserCreated` | 400・403・422（パスワードを含む） |
| 114 | `POST /api/admin/users/:id/totp-reset` | 利用者の 2 段階認証を初期化し、その利用者のログインを切る（FR-134。B-152） | `ReauthInput`（BR-33） | 200 `UserView[]` | 403・404・422（パスワード） |
| 118 | `PATCH /api/admin/users/:id` | 利用者の氏名・役割を直す、無効にする・有効に戻す（送った項目だけ変える）。役割を変える・無効にすると、その利用者のログインを切る（FR-135・FR-137・BR-46。B-002） | `UserUpdateInput`（BR-33） | 200 `UserView[]` | 400・403・404・422（パスワード・MSG-E58） |
| 119 | `POST /api/admin/users/:id/password-reset` | 仮のパスワードを発行し直し、その利用者のログインを切る（FR-136。B-002） | `ReauthInput`（BR-33） | 200 `UserCreated` | 403・404・422（パスワード） |
| 120 | `POST /api/admin/users/:id/transfer` | その利用者が作ったプロジェクトを、まとめて付け替え先が作ったものにし、それぞれの履歴に残す（FR-138・BR-46。B-002） | `TransferInput`（BR-33） | 200 `UserView[]` | 400・403・404・422（パスワード・MSG-E58） |
| 58 | `GET /api/projects/:id/specs/questions` | 4. の要件・設計に関するインタビュー（質問と答えと実施するフェーズ） | — | 200 `InterviewView` | 404 |
| 59 | `GET /api/admin/console?after=番号` | バックエンドの処理の記録のうち、番号より後の行（管理者。FR-10）。行にプロジェクトの ID・アプリ名・プロジェクト名を付ける（B-139・B-140） | — | 200 `ConsoleLine[]` | 403 |

テストのときだけ（`AI_PROVIDER=fake`）、偽の AI の応答を選ぶ `POST /api/test/fake`、届いた問い合わせを見る `GET /api/test/fake/calls`（AC-74）・消す `DELETE /api/test/fake/calls`、いまのステップに入った時刻をずらす `POST /api/test/shift-step`（AC-21）、起動したときと同じ生成 AI の接続の確かめ直しを動かす `POST /api/test/verify-all`（AC-77）を置く。本番と開発（`AI_PROVIDER=real`）では置かない。

バックエンドは、起動したときと AI の処理が失敗したときに、`ai_settings` の保存してあるすべての接続を確かめ、`verifiedAt`・`verifyError` を書き換える（FR-09）。`GET /api/auth/me` の `Me` は、使う接続の接続ができているかを `aiReady` で返し（管理者がログインしたときに SC-14 を開くため。B-082）、`ProjectView` も同じ値を返す（BR-26）。

### 主な API の例

プロジェクト名・アプリ名を保存する（成功）:

```json
// PATCH /api/projects/1
{ "folder": "equipment_inventory", "appName": "備品管理アプリ" }
// 200
{ "id": 1, "folder": "equipment_inventory", "appName": "備品管理アプリ", "ownerName": "佐藤 美咲", "phase": "0→1", "step": 1, "stage": 0, "checked": false, "readOnly": false, "runningJobId": null }
```

順番に反する操作（エラー）:

```json
// POST /api/projects/1/interview/answers（いまのステップが 3.）
// 422
{ "error": "いまのステップ・段階では、この操作はできません" }
```

業務データの形式の誤り（エラー）:

```json
// POST /api/projects/1/files（.exe と、読めない Excel）
// 400
{ "error": "このファイルの種類は置けません（アプリ原案は .docx・.pdf・.md、業務データは .xlsx・.csv）", "details": ["setup.exe: 種類が違います"] }
```

AI の処理の進み具合（成功）:

```json
// GET /api/jobs/12
// 200
{ "id": 12, "projectId": 1, "title": "要件定義書・設計書の作成", "status": "running", "percent": 43, "activity": "編集しています: docs/PRD.md", "lines": [{ "text": "CLAUDE.md（AI への指示）", "state": "done", "counts": true, "file": "CLAUDE.md" }, { "text": "docs/PRD.md（要件定義書）", "state": "now", "counts": false, "file": "docs/PRD.md" }] }
```

同じプロジェクトで AI の処理が動いている（エラー）:

```json
// POST /api/projects/1/prototype/fixes
// 409
{ "error": "AI が別の処理をしています。終わるまでお待ちください" }
```

### バックエンドの処理の記録（FR-10）

- `log.ts` が、ログのファイルへの書き出しと同時に、直近の 2,000 行をメモリに持ち、番号を振る（`ConsoleLine`）。バックエンドを再起動すると消える
- 行のプロジェクト（B-139）: `/api/projects/:id/...` の API の処理と、そのプロジェクトの時間がかかる処理（`jobs`）の中で記録した行に、そのプロジェクトの ID を付ける。Node の `AsyncLocalStorage`（ライブラリを足さない）で、API と処理の中の非同期の呼び出しにもプロジェクトを引き継ぐ。ログのファイルの行には `[p番号]` を付ける
- 記録する処理: 受けた API（`http`）、AI の処理の始まり・終わり・失敗と、AI が使った道具の名前と対象のファイル名（`ai`）、`git`・`docker` など実行したコマンドと終了コード（`cmd`）、誤りの文とスタックトレース（`error`）
- AI の結果は、使う前に形を確かめる（`ai/normalize.ts`）。使えない項目は捨てて、その数を `ai` の行に出す。処理ごとに要る項目（下の表）が欠けているか空なら、既定の値で補わず、「AI の結果に（項目）がありませんでした」を理由に処理を失敗にする（MSG-E31。BR-29）。質問の `category` だけは、表示の分類なので補う

| 処理 | 要る項目 |
|---|---|
| estimate（内容をチェックする） | `unknowns`。ファイルごとの分析結果 `files`（`[{ name, summary }]`。`name` は置いたファイル名。置いたファイルにない名前と、空の `summary` は捨てる。なくても失敗にしない。B-177） |
| questions（企画インタビューの質問） | `questions`（1 問以上）。方向づけ（`direction`。FR-139）を渡したときは、いまの質問と同じ数（多ければ後ろを捨て、少なければ失敗にする。B-004） |
| specsQuestions（要件・設計に関するインタビュー内容の分析） | `questions`（0 問でもよい）。方向づけ（`direction`）を渡したときは、いまの質問と同じ数（questions と同じ扱い。B-004） |
| specs（要件定義書・設計書） | なし（`{}`）。作業場所の `docs/PRD.md`・`docs/design-data-model.md`・`docs/implementation.md` の `### スモークテスト` を作っていなければ（見出しがなければ）、「AI が（ファイル）を作りませんでした」で処理を失敗にする（B-169・B-184） |
| plan（実装計画） | `items`（1 つ以上） |
| proposal（修正内容の提案） | `changes`・`full` |
| sectionFix（実装計画を直す） | `full` |
| review | `findings`（0 件でもよい。もう一度のレビューでは、前の回の指摘を `previous` で渡し、残っている問題は同じ番号で返させる。BR-41。B-101） |
| test | なし（結果は流したテストの JUnit XML で決める。BR-37） |
| fix（レビューの指摘を直す） | なし（結果は続けて行うもう一度のレビューで決める。BR-41。B-101） |
| fix（テストの結果を直す） | なし（結果は流したテストの JUnit XML で決める。BR-37） |
| improvePlan（改善の計画） | `planFull` |
