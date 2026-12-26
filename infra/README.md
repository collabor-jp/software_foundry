# 環境の作り方

ソフトウェアファウンドリは、企業ごとに 1 つの AWS の環境で動かす（質疑の記録 #5）。デプロイ先は次の 2 つで、ECR はアカウントごとに持ち、それぞれの企業の PC からデプロイする（B-055・B-141）。

| デプロイ先 | 作る人 | 中身 |
|---|---|---|
| 検証用の環境 | 弊社の開発者（弊社のアカウント。`infra/verify-env.yaml` の CloudFormation で作り、使わないときは消す） | 社内の環境と同じ制約（internal の ALB をパス `/factory` で使う・プライベートのサブネット・外への通信を 80・443 番だけに絞る・SSM だけで入る）で、開発と動作確認に使う。弊社の Mac から `infra/verify-up.sh` でデプロイする（「3.1.」） |
| 社内の環境 | 利用企業の IT 部門（利用企業のアカウント。利用企業の PC からだけ届く） | 業務担当者が使う。利用企業の GitHub のリポジトリの main に push すると、利用企業の CodeBuild がソースからイメージを作ってデプロイする（「7.」） |

イメージは、サーバの外（検証用の環境は弊社の Mac、社内の環境は利用企業の CodeBuild）で作って、その環境の ECR に置く。サーバは ECR から取って起動するだけで、npm・Docker Hub・mcr に届かなくてよい。

> 社内の環境の外への通信の経路（VPC エンドポイント・NAT・プロキシ）は、IT 部門に確かめている（B-057）。下の手順は、ECR・S3・SSM・CloudWatch Logs には VPC エンドポイントで、GitHub・AI サービスの API・npm には 443 番で、Ubuntu のパッケージには 80 番で届く前提で書いている。

## 1. 用意するもの

| もの | 用途 |
|---|---|
| EC2 1 台（Ubuntu 24.04・x86_64・メモリ 16GB・EBS 100GiB。1 人で確かめる検証用の環境は、いちばん安い t3a.micro（1GB）とスワップ 4GB にする。コンテナのメモリの上限（AI の作業 2GB・ビルド 1GB・プレビューと公開中のアプリ 512MB）は使う量ではなく上限なので、足りない分はスワップで動くが遅くなる。遅すぎるときや止まるときは `INSTANCE_TYPE` で t3a.small（2GB）・t3a.medium（4GB）に上げる。2026-12-20 の利用者の依頼） | リバースプロキシ（nginx）とソフトウェアファウンドリ（バックエンドと画面）のコンテナ、AI の作業とプレビューの隔離のコンテナ、公開中のアプリのコンテナとそのデータ（`data/apps/`。B-039） |
| ECR のリポジトリ `factory`・`factory-sandbox`・`factory-proxy`・`factory-app-base`・`factory-apps` | ソフトウェアファウンドリ・隔離のコンテナ・リバースプロキシ・公開中のアプリのベース（`node:22-bookworm-slim` を写したもの）のイメージと、ソフトウェアファウンドリがデプロイのときに作る公開中のアプリのイメージ（B-055・B-056・B-039） |
| ALB（internal。HTTPS。証明書は ACM） | 社内からの入口。社内のほかのアプリと共有の ALB・ホスト名・HTTPS のリスナに、ルール（パス `/factory` と `/factory/*`）を 1 つだけ IT 部門に申請し、EC2 の 80 番（リバースプロキシ）に送る。ヘルスチェックは `/factory/__proxy/health`（リバースプロキシが自分で 200 を返す。ソフトウェアファウンドリを更新しているあいだも unhealthy にしない。B-059）。ALB のセキュリティグループの送信のルールがアプリごとに絞られている環境では、EC2 の 80 番への送信のルールも申請する（B-056） |
| S3 のバケット | データベースのバックアップ（`backup/`） |
| Amazon Data Lifecycle Manager | EC2 のボリュームのスナップショットを毎日取り、7 日分残す（公開中のアプリのデータを守る。B-039） |
| Secrets Manager | 生成 AI の API キー（システム管理の「生成AIプロバイダ」で作った接続ごとに `factory/ai/c{接続の ID}`。B-170）と GitHub のトークン（`factory/github`。Organization のリポジトリを作る・書く・名前を変える（Administration の書き込み）権限。名前を変えるのは、プロジェクトを削除するとき。BR-32）。B-167 から、Organization とトークンは、システム管理のタブ「GitHub」でも入れられる（入れると `factory/github` を書き換える）。GitHub に届かない環境では、そのタブで「GitHub のリポジトリを使う」を外す |
| GitHub の Organization | プロジェクトごとのリポジトリ（検証用の環境では、検証用の Organization） |
| CloudWatch Logs | バックエンドのログ（ロググループ `factory`）と、公開中のアプリのログ（ロググループ `factory-apps`。ストリームはアプリごとに `factory-app-p{プロジェクト ID}`。B-060）。どちらも 30 日残す |

EC2 の IAM ロールには、SSM で入る権限（`AmazonSSMManagedInstanceCore`）、上の S3・Secrets Manager を使う権限、CloudWatch Logs に書く権限、ECR の 5 つのリポジトリから取る権限（`ecr:GetAuthorizationToken`・`ecr:BatchGetImage`・`ecr:GetDownloadUrlForLayer`）だけを付ける。push の権限は `factory-apps` にだけ付ける（`ecr:BatchCheckLayerAvailability`・`ecr:InitiateLayerUpload`・`ecr:UploadLayerPart`・`ecr:CompleteLayerUpload`・`ecr:PutImage`。B-039）。SSH（22 番）は開けない。

## 2. イメージを作る

`infra/build-images.sh` が、ソフトウェアファウンドリ・隔離のコンテナ・リバースプロキシのイメージを `docker buildx` で EC2 と同じ `linux/amd64` 向けに作り、いまの AWS のアカウントの ECR に置き、公開中のアプリのベース（`node:22-bookworm-slim`）を写す（B-039）。`--provenance=false` で、1 つのイメージだけのマニフェストにする。最後に、サーバの `.env` に書くイメージの行（`FACTORY_IMAGE=…/factory@sha256:…` など）を出す。

- 検証用の環境では、`infra/verify-up.sh` が使う（弊社の Mac。Docker Desktop が要る）
- 社内の環境では、`.github/workflows/deploy.yml` が利用企業の CodeBuild の上で使う（「7.」）

サーバの `.env` には、タグではなくダイジェストで書く（`…/factory@sha256:…`）。タグを付け替えても、確かめていないイメージが動かないようにするため。サーバでの入れ替えは `infra/deploy-remote.sh`（`.env` に `RELEASE_BUCKET`・`APP_REPOSITORY` があるかを確かめ（`GITHUB_ORG` は任意。B-167）、データベースのバックアップ `data/backup/pre-deploy-（日時）.db` を作り、前のイメージの 4 行を `.env.prev` に残してから、`.env` のイメージの 4 行だけを書き換え、`compose.yaml` を取り出し直し、`compose pull`・`up -d` して応答を確かめる。B-153）を、`infra/ssm-run.sh` が SSM で流す。

## 3. 検証用の環境を作る（開発者）

### 3.1. コマンド 1 つで作る・消す（B-107）

検証用の環境は、使うときだけ作り、使い終わったら消す。NAT・VPC エンドポイント・ALB は、EC2 を止めても費用がかかり続けるため（目安: t3a.micro で 1 時間 0.21 ドルほど、動かし続けると月 155 ドルほど。そのうち EC2 は 1 時間 0.012 ドルほどで、ほとんどは NAT・VPC エンドポイント・ALB。AWS Pricing Calculator で確かめる）。消すと、ソフトウェアファウンドリのデータ（データベース・公開中のアプリのデータ）は捨てる。

用意するもの（最初の 1 回だけ）:

- aws CLI（検証用のアカウントのプロファイル。`AWS_PROFILE` で選ぶ）・Docker Desktop（`docker buildx`）・Session Manager plugin（`brew install --cask session-manager-plugin`。ブラウザで開くポートフォワードに使う）
- GitHub の Organization と、その Organization の Fine-grained personal access token（Resource owner は Organization・Repository access は All repositories・Repository permissions は Administration と Contents の Read and write）。値が画面と履歴に残らないように、Secrets Manager に入れる。環境を消しても残すので、入れ直すのは期限が切れたときだけ

```sh
read -rs T && aws secretsmanager create-secret --name factory/github --secret-string "$T" --query Name; unset T
# 入れ替えるとき: read -rs T && aws secretsmanager put-secret-value --secret-id factory/github --secret-string "$T" --query Name; unset T
```

作る（2 回目からは、手元の最新のコミットのイメージへの入れ替えになる）:

```sh
GITHUB_ORG=（Organization の名前） infra/verify-up.sh
```

- スタック `factory-verify` を作り（インスタンスは `INSTANCE_TYPE`。既定は t3a.micro）、「2. イメージを作る」「4. ソフトウェアファウンドリを置く」「5. 環境変数」「6. 起動」を行う。メモリが足りないときのために、EC2 にスワップを 4GB 足す
- 初めてのときだけ管理者 `admin` を作り、仮のパスワードを出す
- 最後に出るポートフォワードのコマンドを流して、`http://localhost:8080/factory/` を開く。管理者でログインして、「システム管理」の「生成AIプロバイダ」に API キーを入れる

消す:

```sh
infra/verify-down.sh
```

- スタックの名前を打って確かめてから、S3 のバケットを空にしてスタックを消し、スタックの外に残るもの（DLM が作ったスナップショット・ソフトウェアファウンドリが作り直したロググループ）も消す
- `factory/github` のシークレット、画面で入れた生成 AI の API キー（`factory/ai/*`）、GitHub の Organization に作られたプロジェクトのリポジトリは消さない

### 3.2. 手で作る

```sh
aws cloudformation deploy --profile （検証用のプロファイル） --stack-name factory-verify \
  --template-file infra/verify-env.yaml --capabilities CAPABILITY_NAMED_IAM
aws cloudformation describe-stacks --profile （検証用のプロファイル） --stack-name factory-verify --query 'Stacks[0].Outputs'
```

- VPC・サブネット・NAT・VPC エンドポイント・internal の ALB（パス `/factory` と `/factory/*` のルールで EC2 の 80 番へ送る。ほかのパスは 404）・EC2・IAM ロール・ECR の 5 つのリポジトリ・S3 のバケット・EBS のスナップショットの設定（DLM）を作る。EC2 には Docker・Compose・`amazon-ecr-credential-helper` を入れておく（UserData）
- ALB の証明書は、パラメータ `CertificateArn` に ACM の証明書を渡すと HTTPS で受ける。空なら HTTP の 80 番で受ける（ALB は internal で、届くのは SSM のポートフォワードを使う開発者だけのため）
- ECR のリポジトリは作った後に空なので、続けて「2. イメージを作る」で push してから、「4. ソフトウェアファウンドリを置く」に進む
- 使わないときは、「3.1.」の `infra/verify-down.sh` で消す（ECR のイメージも消える。NAT と VPC エンドポイントは動かしておくだけで費用がかかる）
- 手元のブラウザから入るときは、SSM のポートフォワードで ALB につなぐ（出力の `PortForwardCommand`）。`http://localhost:8080/factory/` を開く

## 4. ソフトウェアファウンドリを置く（サーバ）

SSM の Session Manager で EC2 に入る（`aws ssm start-session --target （インスタンス ID）`）。社内の環境では、先にソフトウェアを入れる（検証用の環境は UserData で入っている）。

```sh
sudo apt-get update && sudo apt-get install -y docker.io docker-compose-v2 amazon-ecr-credential-helper
sudo systemctl enable --now docker            # サーバを起動し直しても Docker が動き、ソフトウェアファウンドリも起動し直す
sudo mkdir -p /root/.docker && echo '{"credsStore":"ecr-login"}' | sudo tee /root/.docker/config.json   # IAM ロールで ECR にログインする
```

`compose.yaml` は、イメージの中のものを取り出して使う（イメージと版が揃う）。

```sh
FACTORY_IMAGE=（ECR）/factory@sha256:…
sudo mkdir -p /opt/factory/data && cd /opt/factory
sudo docker pull $FACTORY_IMAGE
sudo docker run --rm --entrypoint cat $FACTORY_IMAGE /app/compose.yaml | sudo tee compose.yaml >/dev/null
sudo docker network create factory-sandbox
```

AI の作業のコンテナは、このネットワークの出入り口（ゲートウェイ）のアドレスの 3002 番（`AI_RELAY_PORT`）で待ち受けるソフトウェアファウンドリの中継に届く必要がある。ホストのファイアウォールでこの番号を止めない。AI のコンテナに API キーは渡さず、AI サービスの API には中継だけが届けばよい（B-063。`docs/security.md` 7.4.）

## 5. 環境変数

`/opt/factory/.env` に書く。API キー・トークンは書かない。

| 変数 | 値 |
|---|---|
| `FACTORY_IMAGE` | ソフトウェアファウンドリのイメージ（`（ECR）/factory@sha256:…`。B-055） |
| `SANDBOX_IMAGE` | 隔離のコンテナのイメージ（`（ECR）/factory-sandbox@sha256:…`。B-055） |
| `PROXY_IMAGE` | リバースプロキシのイメージ（`（ECR）/factory-proxy@sha256:…`。B-056） |
| `FACTORY_DATA` | `/opt/factory/data`（データベース・作業場所・バックアップ。ホストとコンテナで同じパスにする） |
| `AWS_REGION` | `ap-northeast-1` など（ログを CloudWatch Logs のロググループ `factory` に送るのにも使う） |
| `GITHUB_ORG` | GitHub の Organization の名前（任意。B-167。システム管理のタブ「GitHub」をまだ保存していないときに使う。保存した後は、タブの値を使う） |
| `RELEASE_BUCKET` | データベースのバックアップを置く S3 のバケットの名前（名前は配布版を置いていたときのまま。B-039） |
| `APP_BASE_IMAGE` | 公開中のアプリのベースのイメージ（`（ECR）/factory-app-base@sha256:…`。B-039） |
| `APP_REPOSITORY` | 公開中のアプリのイメージを置く ECR のリポジトリ（`（ECR）/factory-apps`。タグはソフトウェアファウンドリが付ける。B-039） |

`AI_PROVIDER=real` と `INFRA_MODE=aws` は `compose.yaml` に書いてあるので、`.env` には書かない（書き忘れで開発用の動きにならないようにするため。BR-29）。`APP_REPOSITORY`（と `compose.yaml` の `PROXY_CONTAINER`）が空だと、ソフトウェアファウンドリは足りない名前を出して起動しない（BR-43。B-099。`GITHUB_ORG` は任意で、システム管理のタブ「GitHub」でも入れられる。B-167）。ソフトウェアファウンドリは `127.0.0.1` で待ち受け（`compose.yaml` に書いてある）、ALB からはリバースプロキシの 80 番だけが受ける。パス（`BASE_PATH`）は `.env` に書かない。イメージを作るときに入る（既定は `/factory`。社内の環境では、A は GitHub の変数 `FACTORY_BASE_PATH`（「7.2.A」の 5.）、B はスタックのパラメータ `BasePath`（「7.2.B」））。画面はイメージを作るときのパスで作るので、置き場所を 1 つにして食い違わせないため（B-056・B-156）。使い始めた後はパスを変えない（公開中のアプリの URL が、初めてデプロイしたときのパスで残るため）。

API キー・トークンは環境変数やファイルに書かず、Secrets Manager に入れる（生成 AI の API キーは、画面の「システム管理」の「生成AIプロバイダ」から入れる）。

## 6. 起動

```sh
cd /opt/factory
sudo docker compose --profile pull pull                  # ソフトウェアファウンドリ・リバースプロキシ・隔離のコンテナ・公開中のアプリのベースのイメージを ECR から取る
sudo docker compose up -d                                # 起動する。止まったら Docker が起動し直す
sudo docker compose exec factory npm run create-admin -- admin 管理者の氏名   # 最初の 1 回だけ。仮のパスワードが出るので、それでログインし、2 段階認証を登録して、パスワードを変える（FR-102・B-152）
```

管理者が 1 人だけで、その人が認証アプリのスマートフォンをなくしたときは、`sudo docker compose exec factory npm run reset-2fa -- （ログイン ID）` で 2 段階認証を初期化し、次のログインで登録し直す（ほかに管理者がいれば、システム管理の「利用者リスト」の「2 段階認証の初期化」でよい。FR-134。B-152）。

- 止めるとき: `sudo docker compose down`（データは `FACTORY_DATA` に残る）
- 確かめるとき: ALB の URL（`https://（社内のホスト名）/factory/`）でログインし、プロジェクトの「プレビューを開く ↗」で作ったアプリの画面が出ること（AC-96）。リリースの段階で「デプロイする」を押し、「開く ↗」で `https://（社内のホスト名）/factory/apps/（公開する URL の名前）/` が出ること（AC-124。自動のテストは開発のパソコンで流す。`docs/implementation.md` の「テストの方針」）
- 公開中のアプリは Compose の外のコンテナ（`factory-app-p番号`）で動き、`docker compose down` や、ソフトウェアファウンドリを新しい版にして起動し直しても止まらない（B-039）

## 7. 社内の環境に出す（利用企業）

利用企業の AWS には利用企業の PC からしか届かないので、利用企業の AWS の中の CodeBuild がイメージを作ってデプロイする。利用企業の PC（Windows）には Docker は要らない。やり方は 2 つあり、どちらも同じ手順（`infra/deploy-build.sh`）で入れ替える。

- **A. GitHub の push で出す（B-141）**: 利用企業の GitHub のリポジトリの main に push すると動く。利用企業の AWS で GitHub への接続（CodeConnections）を作れるときに使う
- **B. PC から出す（B-158）**: 利用企業の PC で `infra/deploy.ps1` を流す。SCP などで GitHub への接続を作れないとき（`codeconnections:CreateConnection` が `explicit deny in a service control policy` になる）に使う

```
A. 利用企業の PC：git fetch upstream → git merge upstream/main → git push origin main
     → 利用企業の GitHub.com のリポジトリ（origin）
     → .github/workflows/deploy.yml（実行は利用企業の CodeBuild。GitHub Actions のランナ）→ infra/deploy-build.sh
B. 利用企業の PC：git fetch upstream → git merge upstream/main → git push origin main → infra/deploy.ps1
     → HEAD の zip を S3（「7.0.」のバケットの deploy/）に置いて、CodeBuild のビルドを始める
     → CodeBuild：zip のハッシュを確かめて展開 → infra/deploy-build.sh
infra/deploy-build.sh
  ├ infra/build-images.sh：イメージを作って利用企業の ECR に置く
  ├ infra/ssm-run.sh：SSM で EC2 の infra/deploy-remote.sh を流し、ソフトウェアファウンドリを入れ替える
  └ ALB のターゲットが healthy になるまで最長 5 分待つ
```

### 7.0. 社内の環境の土台を作る（最初の 1 回だけ。利用企業の PC。B-154）

社内の環境は、共有のサブネットと、社内のほかのアプリと共有の internal の ALB の下に置く。`infra/company-env.yaml` が、ソフトウェアファウンドリの分だけ（専用のセキュリティグループ・IAM ロール・EC2・ECR の 5 つのリポジトリ・S3 のバケット・EBS のスナップショット・ロググループ・ターゲットグループ）を作る。VPC・サブネット・ALB は作らない。

1. 値を確かめる。どれも推測せず、`describe-*` で読んで確かめてから入れる

   | パラメータ | 中身 |
   |---|---|
   | `AppName` | タグ・IAM のロール・ターゲットグループの名前の元（例 `software-foundry`） |
   | `VpcId`・`SubnetId` | 共有の VPC と、ほかのアプリの EC2 と同じサブネット |
   | `BasePath` | IT 部門に申請した入口のパス（例 `/software_foundry`）。英数字・`_`・`-` の区切りを `/` でつなぎ、末尾に `/` を付けない。A は「7.2.A」の 5. の `FACTORY_BASE_PATH`、B は「7.2.B」の `BasePath` にも同じ値を入れる（B-156） |
   | `BucketPrefix` | S3 のバケット（データベースのバックアップ）の名前の頭。社内の名前の決まりに合わせる（名前は `（頭）-（AppName）-release-（アカウント ID）`）。既定は `poc-s3-apne1`（この仕組みを最初に入れた企業の決まり）。作った後に変えるとバケットが作り直されるので、最初に決めて変えない |
   | `InstanceType`・`VolumeSize` | 既定は `r5.large`（メモリ 16GB）・100GiB |
   | `ListenerArn`・`AlbSecurityGroupId`・`RulePriority` | 共有の ALB の HTTPS のリスナ・ALB のセキュリティグループ・空いている優先度。IT 部門の承認が出るまでは空にする（ALB を変えない） |
   | `ProxyCidr`・`ProxyPort` | AI のサービスに社内のプロキシを通すときの、プロキシの IP アドレス（`/32`）とポート（既定 `8080`）。EC2 のセキュリティグループに、そこへの送信のルールを足す。要らなければ空（B-162。下の 6.） |

2. ALB を変えずに作る（EC2 の費用がかかり始める）

   ```powershell
   $env:AWS_CLI_FILE_ENCODING = 'UTF-8'   # テンプレートの日本語のコメントを読むため（Windows。「7.2.A」の 4.・「7.2.B」でも要る）
   aws cloudformation deploy --stack-name software-foundry --template-file infra/company-env.yaml --capabilities CAPABILITY_NAMED_IAM `
     --parameter-overrides AppName=software-foundry VpcId=vpc-… SubnetId=subnet-… BasePath=/software_foundry
   aws cloudformation describe-stacks --stack-name software-foundry --query 'Stacks[0].Outputs'
   ```

3. GitHub のトークンを Secrets Manager に入れる（「3.1.」と同じ。値は画面と履歴に残さない）
4. IT 部門の承認が出たら、`ListenerArn`・`AlbSecurityGroupId`・`RulePriority` を足して流し直す。共有の ALB にルール（`BasePath` と `BasePath/*`）と、ALB のセキュリティグループに EC2 の 80 番への送信のルールが足される
5. 出力の値で、EC2 の `/opt/factory/.env`（「5.」）と、A は GitHub の変数（「7.2.A」の 5.）、B はスタックのパラメータ（「7.2.B」）を入れる
6. EC2 から、使う AI のサービス（Anthropic の API・社内のゲートウェイ）と GitHub に届くかを確かめる（B-162。届かないと、画面の「接続を確かめる」は「fetch failed」になり、理由が分からない）。SSM の `AWS-RunShellScript` で、EC2 の上で次を流す（読むだけ）

   ```sh
   curl -sS -o /dev/null -w '%{http_code}\n' --max-time 15 https://（接続先）/              # 直接。000 なら届いていない
   curl -sS -o /dev/null -w '%{http_code} %{http_connect}\n' --max-time 20 -x http://（プロキシ）:（ポート） https://（接続先）/   # プロキシを通す。CONNECT が 200 なら通り、407 なら ID とパスワードが要る
   ```

   - 直接届かず、プロキシを通すと届くときは、`ProxyCidr`・`ProxyPort` を入れて流し直し、ソフトウェアファウンドリのシステム管理のタブ「プロキシ」で、プロキシのアドレスを入れ（ID とパスワードは、プロキシが求めるときだけ。共用のサーバなので、個人の ID ではなくサービス用のアカウントにする）、「生成AIプロバイダ」の接続のウィザードで「プロキシを通す」を付ける（B-170）
   - どちらも届かないときは、ネットワークの担当に、接続元（EC2 の私的な IP アドレス）・接続先・ポート 443 の通信の許可を頼む
   - GitHub をプロキシに通すのは B-163（まだない）

- 流し直しても二重には作らない。消すときは `aws cloudformation delete-stack --stack-name software-foundry`（ECR のイメージと EC2 のデータ（データベース・公開中のアプリのデータ）も消える。S3 のバケット（データベースのバックアップ）は残す。共有の ALB に足したルールと送信のルールも外れ、ほかのアプリのルールは変わらない）。消す前に、データベースのバックアップが S3 にあることを確かめる
- SSH は開けず、公開の IP も付けない。EC2 には SSM（`aws ssm start-session`）で入る

### 7.1. 用意するもの（最初の 1 回だけ）

- 利用企業の PC: git・AWS CLI（A は GitHub CLI（`gh`）も）。どれも PowerShell から使う
- AWS CLI のプロファイル（デプロイしてよい人の、利用企業の AWS のアカウントのもの）。社内の SSO（IAM Identity Center）なら `aws configure sso` で作る。名前は `aws configure list-profiles` で確かめる。どのプロファイルで出すかは、利用企業のリポジトリの `CLAUDE.md`「9. 実行・動作確認」に書いておく（値は利用企業ごとに違うので、このファイルには書かない）
- 利用企業の GitHub.com の Organization のリポジトリ。弊社のリポジトリを clone して upstream にする

```powershell
git clone https://github.com/（利用企業の Organization）/（リポジトリ）.git
cd （リポジトリ）
git remote add upstream https://github.com/collabor-jp/software_foundry.git
```

- 「1. 用意するもの」の環境（EC2・ECR の 5 つのリポジトリなど。「7.0.」で作る）ができていて、「4.」「5.」のとおり EC2 に Docker と `/opt/factory/.env`（イメージの 4 行は書かなくてよい）がある
- CodeBuild から npm・Docker Hub・ECR・SSM（A は GitHub、B は S3 も）に届くこと（B-057）

### 7.2.A. GitHub の push で出す仕組みを作る（最初の 1 回だけ。利用企業の PC）

1. GitHub への接続を作る。出る ARN を控える

   ```powershell
   aws codeconnections create-connection --provider-type GitHub --connection-name factory-github --query ConnectionArn --output text
   ```

2. GitHub で、AWS Connector for GitHub（GitHub App）を利用企業の Organization に入れる。https://github.com/apps/aws-connector-for-github/installations/new を開き、入れる先に Organization（個人のアカウントではない）を選び、「Only select repositories」でこのリポジトリだけを選んで Install する（Organization のオーナの操作）。Organization の「Settings」の「GitHub Apps」に出れば入っている
3. AWS の画面（デベロッパ用ツールの「設定」の「接続」）で `factory-github` を開き、「保留中の接続を更新」で、「GitHub アプリ」の候補から 2. の Organization のインストールを選んで「接続」を押す。状態が「利用可能」になる。個人のアカウントのインストールを選ぶと、「利用可能」になっても 4. で `Failed to create webhook. Repository not found or permission denied` になる。そのときは接続を消して 1. から作り直す（接続は選んだインストールに紐づき、後から変えられない）
4. CodeBuild のプロジェクトとサービスロールを作る（`infra/deploy-pipeline.yaml`）

   ```powershell
   aws cloudformation deploy --stack-name factory-deploy --template-file infra/deploy-pipeline.yaml --capabilities CAPABILITY_NAMED_IAM `
     --parameter-overrides ConnectionArn=（1. の ARN） RepositoryUrl=https://github.com/（Organization）/（リポジトリ） InstanceId=（ソフトウェアファウンドリの EC2 のインスタンス ID）
   ```

5. GitHub のリポジトリの変数を入れる（秘密の値ではない）

   ```powershell
   gh variable set FACTORY_CODEBUILD_PROJECT --body factory-deploy
   gh variable set FACTORY_INSTANCE_ID --body （ソフトウェアファウンドリの EC2 のインスタンス ID）
   gh variable set FACTORY_AWS_REGION --body ap-northeast-1     # ap-northeast-1 なら入れなくてよい
   gh variable set FACTORY_TARGET_GROUP_ARN --body （ソフトウェアファウンドリの ALB のターゲットグループの ARN）
   gh variable set FACTORY_BASE_PATH --body /software_foundry   # 「7.0.」の BasePath と同じ値。/factory なら入れなくてよい（B-156）
   gh variable set FACTORY_URL --body https://（社内のホスト名）/software_foundry/   # EC2 から社内の ALB に届くときだけ（B-057）
   ```

- サービスロールの権限は、ECR の `factory`・`factory-sandbox`・`factory-proxy`・`factory-app-base` への push、その EC2 だけへの SSM の `AWS-RunShellScript`、ALB のターゲットの状態を読む権限、この接続、このプロジェクトのログだけ（`docs/security.md` 7.4.）
- `.github/workflows/` を書き換えると、このロールの権限を使えるので、リポジトリに書ける人をデプロイしてよい人に絞る
- 変数 `FACTORY_CODEBUILD_PROJECT` のないリポジトリ（弊社のリポジトリ）では、push してもデプロイのジョブは飛ばされる（AC-201）

### 7.2.B. PC から出す仕組みを作る（最初の 1 回だけ。利用企業の PC。B-158）

CodeBuild のプロジェクトとサービスロールを、`Source=s3` で作る（`infra/deploy-pipeline.yaml`）。GitHub への接続・GitHub App・GitHub の変数は要らない。値は「7.0.」のスタックの出力（`ReleaseBucket`・`InstanceId`・ターゲットグループ）と、IT 部門に申請した入口のパスを入れる

```powershell
$env:AWS_CLI_FILE_ENCODING = 'UTF-8'
aws cloudformation deploy --stack-name factory-deploy --template-file infra/deploy-pipeline.yaml --capabilities CAPABILITY_NAMED_IAM `
  --parameter-overrides Source=s3 SourceBucket=（ReleaseBucket） InstanceId=（ソフトウェアファウンドリの EC2 のインスタンス ID） `
  TargetGroupArn=（ソフトウェアファウンドリの ALB のターゲットグループの ARN） BasePath=/software_foundry `
  FactoryUrl=https://（社内のホスト名）/software_foundry/   # EC2 から社内の ALB に届くときだけ（B-057）
```

- サービスロールの権限は、ECR の 4 つのリポジトリへの push、その EC2 だけへの SSM の `AWS-RunShellScript`、ALB のターゲットの状態を読む権限、このプロジェクトのログ、`SourceBucket` の `deploy/` の下を読むことだけ（`docs/security.md` 7.4.）
- このプロジェクトのビルドを始める権限（`codebuild:StartBuild`）があれば、環境変数や buildspec を差し替えてロールの権限を使えるので、この権限を持つ IAM の利用者を、デプロイしてよい人に絞る
- 値を変えるときは、同じコマンドを流し直す（二重には作らない）

### 7.3.A. 新しい版を出す（GitHub の push。利用企業の PC）

```powershell
git fetch upstream
git merge upstream/main
git push origin main
```

- デプロイするのは main だけ。docs だけ（`docs/`・`README.md`・`CLAUDE.md`・`infra/README.md`・`e2e/`・`.claude/`・`data/`）の push では動かない（B-153）
- 入れ替える前に、データベースのバックアップ（`/opt/factory/data/backup/pre-deploy-（日時）.db`）と、前のイメージの控え（`/opt/factory/.env.prev`）を作る。`.env` に `RELEASE_BUCKET`・`APP_REPOSITORY` がなければ（`GITHUB_ORG` は任意。B-167）、入れ替えずに止まる
- EC2 での手順が最後まで流れ、「ソフトウェアファウンドリが応答しました（新しいイメージ）」が出たことを確かめる。出ていなければ `deploy` は失敗になる（前の版が動いたままでも ALB は healthy になるため。B-159 のデプロイで、入れ替えずに成功で終わった）
- 入れ替えた後、ALB のターゲットが healthy になるまで最長 5 分待つ。`FACTORY_URL` があれば、EC2 からその URL も確かめる。どちらかが通らなければ `deploy` は失敗になる（自動では前の版に戻さない。「8.」）
- GitHub のリポジトリの「Actions」で `deploy` の進み具合と結果を見る（ジョブのログに EC2 での出力も出る）。CodeBuild のログは CloudWatch Logs の `/aws/codebuild/factory-deploy` にも 30 日残る
- 終わったら、ALB の URL（`https://（社内のホスト名）/factory/`）でログインし、「6. 起動」の確かめ方で確かめる（AC-200）
- 押し直すときは、「Actions」の `deploy` の「Run workflow」で、いまの main をもう一度デプロイする
- 最初の 1 回だけ、「6. 起動」の `create-admin` で管理者を作る

### 7.3.B. 新しい版を出す（PC から。利用企業の PC。B-158）

1. 出す版を origin の main にそろえる（コミットしていない変更があると、3. の `infra/deploy.ps1` は何もしない）

   ```powershell
   git fetch upstream
   git merge upstream/main
   git push origin main
   ```

2. AWS にログインし、出す先のアカウントかを確かめる（SSO のログインは数時間で切れるので、デプロイのたびに確かめる）

   ```powershell
   aws sso login --profile （プロファイル）          # ブラウザが開くので承認する。切れていなければ飛ばしてよい
   $env:AWS_PROFILE = '（プロファイル）'               # この PowerShell の窓の中だけ効く。窓を開き直したら入れ直す
   aws sts get-caller-identity --query Account --output text                          # 出す先のアカウント ID か
   aws codebuild batch-get-projects --names factory-deploy --query 'projects[0].name' --output text   # factory-deploy と出るか
   ```

   `Unable to locate credentials`（`NoCredentials`）・`Token has expired`・`The SSO session associated with this profile has expired` が出たら、ログインが切れているか `AWS_PROFILE` が入っていない。`aws sso login` からやり直す

3. デプロイする（20〜40 分）

   ```powershell
   powershell -ExecutionPolicy Bypass -File infra\deploy.ps1   # CodeBuild のプロジェクトの名前が factory-deploy でなければ -Project （名前）
   ```

4. 終わったら、ALB の URL でログインし、「6. 起動」の確かめ方で確かめる（AC-200）。AI の接続の設定の形を変えた版（例 B-159）では、管理者が「システム管理」の「生成AIプロバイダ」で入れ直して「接続できました」になるまで、AI を使えない（BR-26）

- `infra/deploy.ps1` は、main にいないとき・コミットしていない変更があるとき・HEAD が origin の main と違うとき（push していない、または pull していない）・AWS にログインしていないとき（`aws sts get-caller-identity` が通らない。B-161）・デプロイのビルドがもう動いているときは、理由を出して何もしない（AC-226）。動いている版が、いつも利用企業の GitHub に残るようにするため
- HEAD を zip にして「7.0.」のバケットの `deploy/` に置き、zip の SHA-256 を渡してビルドを始める。CodeBuild は、読んだ zip のハッシュが違えば入れ替えずに失敗にする（バケットには EC2 のロールも書けるため。`docs/security.md` 7.4.）
- 10 秒ごとにビルドの段階を出し、終わったらログの最後の 200 行と結果を出して、zip を消す。イメージを作って入れ替えるまで 20〜40 分ほどかかる。ログの全体は CloudWatch Logs の `/aws/codebuild/factory-deploy` に 30 日残る
- 入れ替える前のバックアップと前の版の控え、`.env` の確かめ、入れ替えた後の ALB の確かめは「7.3.A」と同じ。どれかが通らなければ失敗で終わる（自動では前の版に戻さない。「8.」）
- docs だけの変更でも、流せば入れ替える（入れ替えのあいだ使えなくなるので、ソフトウェアファウンドリを直していないときは流さない）
- 最初の 1 回だけ、「6. 起動」の `create-admin` で管理者を作る

### 7.4. Claude Code で進めるとき（利用企業の PC）

「7.1.」〜「7.3.」は、利用企業の PC の Claude Code に、次のプロンプトで頼める。`<…>` は利用企業の値に置き換える。弊社の変更をまだ取り込んでいなければ、「前提」の前に「`git fetch upstream` と `git merge upstream/main` で弊社の変更を取り込んでから始める。push は確認してから」の 1 行を足す。

A（GitHub の push）のとき:

```
infra/README.md の「7. 社内の環境に出す（利用企業）」の 7.1.・7.2.A・7.3.A に従って、
この企業の AWS にソフトウェアファウンドリをデプロイする仕組みを作り、最初のデプロイまで進めて。

前提:
- この PC は Windows で Docker はない。ソフトウェアファウンドリはこの PC では動かさないので、npm install はしない
- origin はこの企業の GitHub.com のリポジトリ（<Organization>/<リポジトリ>）、
  upstream は collabor-jp/software_foundry
- ソフトウェアファウンドリの EC2 のインスタンス ID は <i-…>、リージョンは <ap-northeast-1>
- 入口のパスは </software_foundry>（GitHub の変数 FACTORY_BASE_PATH に入れる）
- ALB のターゲットグループの ARN は <arn:aws:elasticloadbalancing:…>、ソフトウェアファウンドリの URL は <https://…/software_foundry/>（EC2 から届かなければ入れない）

進め方:
- 最初に、git・aws CLI・gh CLI が使えるか、aws と gh がどのアカウントで認証されているかを確かめて報告する
- 7.1. の「用意するもの」（EC2・ECR の 4 つのリポジトリ・/opt/factory/.env）がそろっているかを確かめ、足りないものがあれば止まって報告する
- AWS に何かを作る前、GitHub の変数を入れる前、git push の前に、それぞれ止まって確認を求める
- AWS の画面での操作（GitHub App のインストールと接続の承認）は、手順を示して私の操作を待つ
- エラーが出たら、全文を報告して止まる
```

B（PC から）のとき:

```
infra/README.md の「7. 社内の環境に出す（利用企業）」の 7.1.・7.2.B・7.3.B に従って、
この企業の AWS にソフトウェアファウンドリを PC からデプロイする仕組みを作り、最初のデプロイまで進めて。

前提:
- この PC は Windows で Docker はない。ソフトウェアファウンドリはこの PC では動かさないので、npm install はしない
- origin はこの企業の GitHub.com のリポジトリ（<Organization>/<リポジトリ>）、
  upstream は collabor-jp/software_foundry
- 「7.0.」のスタックは <software-foundry>（出力の ReleaseBucket・InstanceId を使う）、リージョンは <ap-northeast-1>
- 入口のパスは </software_foundry>
- ALB のターゲットグループの ARN は <arn:aws:elasticloadbalancing:…>、ソフトウェアファウンドリの URL は <https://…/software_foundry/>（EC2 から届かなければ入れない）

進め方:
- 最初に、git・aws CLI が使えるか、aws がどのアカウントで認証されているかを確かめて報告する。
  認証されていなければ（NoCredentials・Token has expired）、aws configure list-profiles のプロファイルで
  aws sso login を流し、ブラウザでの承認を待つ
- 7.1. の「用意するもの」（EC2・ECR の 4 つのリポジトリ・S3 のバケット・/opt/factory/.env）がそろっているかを確かめ、足りないものがあれば止まって報告する
- AWS に何かを作る前、git push の前、infra/deploy.ps1 を流す前に、それぞれ止まって確認を求める
- エラーが出たら、全文を報告して止まる
```

つまずきやすいところ:

- CodeBuild から npm・Docker Hub・GitHub への接続がタイムアウトする: 利用企業の AWS の外への経路が足りない。IT 部門に確かめる（B-057）
- GitHub App を入れられない（A）: 入れられるのは利用企業の GitHub の Organization のオーナだけ。オーナに頼む
- GitHub への接続を作れない（A の「7.2.A」の 1. が `explicit deny in a service control policy` になる）: B にする
- `infra/deploy.ps1` が「実行スクリプトが無効」で動かない（B）: `powershell -ExecutionPolicy Bypass -File infra\deploy.ps1` で流す
- `infra/deploy.ps1` が「AWS にログインしていません（認証が切れています）」で止まる（B）: AWS にログインしていないか、SSO のログインの期限が切れた。出た文のとおり `aws sso login --profile （プロファイル名）` でログインし、`$env:AWS_PROFILE` を入れて、「7.3.B」の 2. からやり直す（コミットと push は済んでいれば、やり直すのは 2. と 3. だけ。B-161）
- `.env` のイメージの 4 行以外（`RELEASE_BUCKET`・`APP_REPOSITORY` など。`GITHUB_ORG` は任意。B-167）は、IT 部門が「5. 環境変数」のとおり先に書いておく

2 回目からは、A は「7.3.A」のとおり `git fetch upstream`・`git merge upstream/main`・`git push origin main` だけで出る。Claude Code に頼むときは「upstream の変更を取り込んで origin の main に push して。push の前に取り込む変更の一覧を見せて確認を求めて」でよい。B は「7.3.B」のとおり、push の後に AWS にログインしてから `infra/deploy.ps1` を流す。Claude Code に頼むときは「upstream の変更を取り込んで origin の main に push し、AWS にログインして infra/deploy.ps1 でデプロイして。push の前とデプロイの前に確認を求めて」でよい。

### 7.6. 利用企業で直した変更を弊社に渡す（弊社のリポジトリに書けないとき）

利用企業の PC は、弊社のリポジトリ（upstream。`collabor-jp/software_foundry`）を読めるが、書けない（利用企業の人を弊社のリポジトリに足せない）ことがある。そのときは、直した変更をファイルにして渡し、弊社で取り込んでから upstream に push する。2026-12-25 に、この方法で 31 のコミットを取り込んだ。

1. 利用企業の PC で、渡す変更だけを、最後に fetch した upstream の main の上に並べ直し、パッチと bundle にする（利用企業の中だけの変更は外す。下の 4.）

   ```sh
   git worktree add --detach ../handover upstream/main
   cd ../handover && git cherry-pick <渡すコミット>…
   git format-patch -o patches upstream/main..HEAD && git bundle create handover.bundle upstream/main..HEAD
   ```

   パッチ・bundle と、コミットごとの内容・入れないもの・気をつけることを書いたメモを zip にして、社内の決まりに沿った方法で弊社に渡す。秘密の値（API キー・パスワード・トークン）と、社内の値（アカウント ID・サブネットなどの ID・社内のホスト名）は入れない
2. 弊社で取り込む: `git fetch handover.bundle handover:from-company` で枝にし、B 番号・AC 番号などが upstream の main とぶつかれば、取り込む側の枝で振り直してから `git merge from-company` する。弊社のリポジトリは公開なので、コミットの作成者に利用企業のメールアドレスが入っていれば、push する前に作成者を付け替える。Docker のある PC で `npx playwright test` と `npm run trace` を流し、失敗が 0 件であることを確かめてから push する（利用企業の PC では e2e のテストを流せないため。B-160）
3. 利用企業の PC で取り込み直す: 渡した変更は、弊社で番号を振り直したので、元のコミットとはハッシュも中身も少し違う。取り込みでぶつかったところは弊社の側を採る

   ```sh
   git fetch upstream
   git switch main && git branch backup-before-upstream   # 戻せるように残す
   git merge -X theirs upstream/main
   git diff upstream/main --stat   # 利用企業の中だけのもの（下の 4.）だけが残っていることを確かめる
   ```

4. 利用企業の中だけのもの（社内の値・その企業の進め方・手元の旧スキル）は、Git に入れずに持つと、upstream と食い違わず、次の取り込みがぶつからない
   - Claude Code への、その企業のデプロイの進め方と値（A か B か・AWS のプロファイル名・CodeBuild のプロジェクト名・ログインの方法）は、リポジトリ直下の `CLAUDE.local.md` に書く（`.gitignore` に入れてある。Claude Code が `CLAUDE.md` と一緒に読む）
   - 手元だけのフォルダ（例 社内の旧スキルの `sample/`）は、`.git/info/exclude` に書いて Git から外す
   - Git に入れないファイルは `git status` に出ないので、`infra/deploy.ps1` の「コミットしていない変更があります」でも止まらない

### 7.5. 確かめ方（弊社）

利用企業の環境は弊社から触れないので、弊社の AWS で同じ仕組みを作って確かめる（AC-200・AC-201・AC-217・AC-218・AC-225・AC-226）。

1. `infra/verify-up.sh` で検証用の環境を作る
2. 「7.2.A」を、弊社のリポジトリと検証用の環境の EC2 で行う
3. main に push して、「Actions」の `deploy` が通り、検証用の環境の `.env` の `FACTORY_IMAGE` がそのコミットのイメージのダイジェストになり、`.env.prev` と `data/backup/pre-deploy-（日時）.db` ができ、ログインできることを見る（AC-200）。ターゲットグループの ARN はスタック `factory-verify` の出力 `TargetGroupArn`
   - ターゲットグループから EC2 を外して（`aws elbv2 deregister-targets`）「Run workflow」を流し、`deploy` が失敗することを見てから、登録し直す（AC-217）
   - main 以外のブランチで「Run workflow」を流して飛ばされること、docs だけを push して動かないことを見る（AC-218）
4. 変数 `FACTORY_CODEBUILD_PROJECT` を消し（`gh variable delete FACTORY_CODEBUILD_PROJECT`）、もう一度 push して、`deploy` のジョブが飛ばされることを見る（AC-201）
5. `aws cloudformation delete-stack --stack-name factory-deploy` で仕組みを消し、接続も消す（`aws codeconnections delete-connection --connection-arn …`）
6. B（B-158）: 「7.2.B」を、検証用の環境の値で行う（`SourceBucket` は検証用の環境のバケット）
   - main を origin に push してから `infra/deploy.ps1` を流し、PC に段階と結果が出て、`.env` の `FACTORY_IMAGE` がそのコミットのイメージのダイジェストになり、ログインでき、バケットの `deploy/` に zip が残っていないことを見る（AC-225）。ターゲットグループから EC2 を外して流し、失敗で終わることも見る（AC-217）
   - main 以外のブランチ・コミットしていない変更・push していないコミットで流して、何もせずに断られることを見る。ビルドの最中にもう 1 つ流して断られることを見る。`aws codebuild start-build --project-name factory-deploy --environment-variables-override name=SOURCE_KEY,value=deploy/x.zip,type=PLAINTEXT name=SOURCE_SHA256,value=0,type=PLAINTEXT name=SOURCE_COMMIT,value=0,type=PLAINTEXT` で、ハッシュが違うと入れ替えずに失敗することを見る（その前に、適当な zip を `deploy/x.zip` に置く。AC-226）
   - `aws cloudformation delete-stack --stack-name factory-deploy` で消す

## 8. 新しい版にする

- 検証用の環境: `infra/verify-up.sh` を流し直す
- 社内の環境: 「7.3.A」か「7.3.B」

前の版に戻すときは、サーバの `.env` のイメージの 4 行を前のダイジェスト（社内の環境では、デプロイの前に残した `/opt/factory/.env.prev` の 4 行。B-153）に戻して、「4.」の `compose.yaml` の取り出しと `sudo docker compose --profile pull pull && sudo docker compose up -d` を行う。新しい版がデータベースの形を直した後なら、ソフトウェアファウンドリを止め、`data/backup/pre-deploy-（日時）.db` を `data/app.db` に置き換えてから起動する（その間に入った変更は失われる）。社内の環境では、戻したコミットを main に push してもよい（そのコミットからイメージを作り直す。B は push の後に `infra/deploy.ps1` を流す）。

## 9. バックアップと戻し方

- バックエンドが 1 日に 1 回、`data/backup/` にデータベースのバックアップを作り、S3 の `backup/` に送る（30 日分を残す）
- 戻すときは、ソフトウェアファウンドリを止め、S3 のバックアップを `data/app.db` に置き換えてから起動する
- 公開中のアプリのデータ（`data/apps/（公開する URL の名前）/`）は、EBS のスナップショットで毎日守る（7 日分。B-039）。戻すときは、スナップショットからボリュームを作って別の場所にマウントし、そのフォルダを写してから、そのアプリをデプロイし直す
