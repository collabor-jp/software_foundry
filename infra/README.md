# 環境の作り方

ファクトリーは、企業ごとに 1 つの AWS の環境で動かす（質疑の記録 #5）。デプロイ先は次の 2 つで、ECR はアカウントごとに持つ（B-055）。

| デプロイ先 | 作る人 | 中身 |
|---|---|---|
| 検証用の環境 | 開発者（別のアカウント。`infra/verify-env.yaml` の CloudFormation で作り、使わないときは消す） | 社内の環境と同じ制約（internal の ALB をパス `/factory` で使う・プライベートのサブネット・外への通信を 80・443 番だけに絞る・SSM だけで入る）で、開発と動作確認に使う |
| 社内の環境 | IT 部門（社内のアカウント） | 業務担当者が使う。検証用の環境で確かめたイメージだけを動かす |

イメージは、開発のパソコンで作って検証用の環境の ECR に置き、検証用の環境で確かめてから、開発者が同じダイジェストのまま社内の ECR に写す。サーバーは ECR から取って起動するだけで、npm・Docker Hub・mcr に届かなくてよい。

> 社内の環境の外への通信の経路（VPC エンドポイント・NAT・プロキシ）は、IT 部門に確かめている（B-057）。下の手順は、ECR・S3・SSM・CloudWatch Logs には VPC エンドポイントで、GitHub・AI サービスの API・npm には 443 番で、Ubuntu のパッケージには 80 番で届く前提で書いている。

## 1. 用意するもの

| もの | 用途 |
|---|---|
| EC2 1 台（Ubuntu 24.04・x86_64・メモリ 16GB・EBS 100GiB。1 人で確かめる検証用の環境は、いちばん安い t3a.micro（1GB）とスワップ 4GB にする。コンテナのメモリの上限（AI の作業 2GB・ビルド 1GB・プレビューと公開中のアプリ 512MB）は使う量ではなく上限なので、足りない分はスワップで動くが遅くなる。遅すぎるときや止まるときは `INSTANCE_TYPE` で t3a.small（2GB）・t3a.medium（4GB）に上げる。2026-12-20 の利用者の依頼） | リバースプロキシ（nginx）とファクトリー（バックエンドと画面）のコンテナ、AI の作業とプレビューの隔離のコンテナ、公開中のアプリのコンテナとそのデータ（`data/apps/`。B-039） |
| ECR のリポジトリ `factory`・`factory-sandbox`・`factory-proxy`・`factory-app-base`・`factory-apps` | ファクトリー・隔離のコンテナ・リバースプロキシ・公開中のアプリのベース（`node:22-bookworm-slim` を写したもの）のイメージと、ファクトリーがデプロイのときに作る公開中のアプリのイメージ（B-055・B-056・B-039） |
| ALB（internal。HTTPS。証明書は ACM） | 社内からの入口。社内のほかのアプリと共有の ALB・ホスト名・HTTPS のリスナーに、ルール（パス `/factory` と `/factory/*`）を 1 つだけ IT 部門に申請し、EC2 の 80 番（リバースプロキシ）に送る。ヘルスチェックは `/factory/__proxy/health`（リバースプロキシが自分で 200 を返す。ファクトリーを更新しているあいだも unhealthy にしない。B-059）。ALB のセキュリティグループの送信のルールがアプリごとに絞られている環境では、EC2 の 80 番への送信のルールも申請する（B-056） |
| S3 のバケット | データベースのバックアップ（`backup/`） |
| Amazon Data Lifecycle Manager | EC2 のボリュームのスナップショットを毎日取り、7 日分残す（公開中のアプリのデータを守る。B-039） |
| Secrets Manager | 生成 AI の API キー（`factory/ai/factory`・`factory/ai/app`）と GitHub のトークン（`factory/github`。Organization のリポジトリを作る・書く・名前を変える（Administration の書き込み）権限。名前を変えるのは、プロジェクトを削除するとき。BR-32） |
| GitHub の Organization | プロジェクトごとのリポジトリ（検証用の環境では、検証用の Organization） |
| CloudWatch Logs | バックエンドのログ（ロググループ `factory`）と、公開中のアプリのログ（ロググループ `factory-apps`。ストリームはアプリごとに `factory-app-p{プロジェクト ID}`。B-060）。どちらも 30 日残す |

EC2 の IAM ロールには、SSM で入る権限（`AmazonSSMManagedInstanceCore`）、上の S3・Secrets Manager を使う権限、CloudWatch Logs に書く権限、ECR の 5 つのリポジトリから取る権限（`ecr:GetAuthorizationToken`・`ecr:BatchGetImage`・`ecr:GetDownloadUrlForLayer`）だけを付ける。push の権限は `factory-apps` にだけ付ける（`ecr:BatchCheckLayerAvailability`・`ecr:InitiateLayerUpload`・`ecr:UploadLayerPart`・`ecr:CompleteLayerUpload`・`ecr:PutImage`。B-039）。SSH（22 番）は開けない。

## 2. イメージを作る（開発のパソコン）

Docker Desktop の `docker buildx` で、EC2 と同じ `linux/amd64` 向けに作り、検証用の環境の ECR に置く。`--provenance=false` で、1 つのイメージだけのマニフェストにする（写したときにダイジェストを変えないため）。

```sh
VERIFY=（検証用のアカウント ID）.dkr.ecr.ap-northeast-1.amazonaws.com
TAG=$(git rev-parse --short HEAD)
aws ecr get-login-password --profile （検証用のプロファイル） | docker login -u AWS --password-stdin $VERIFY
docker buildx build --platform linux/amd64 --provenance=false -f infra/factory.Dockerfile -t $VERIFY/factory:$TAG --push .
docker buildx build --platform linux/amd64 --provenance=false -f infra/sandbox.Dockerfile -t $VERIFY/factory-sandbox:$TAG --push .
docker buildx build --platform linux/amd64 --provenance=false -f infra/proxy.Dockerfile -t $VERIFY/factory-proxy:$TAG --push .
docker buildx imagetools inspect $VERIFY/factory:$TAG           # Digest: の sha256:… を控える
docker buildx imagetools inspect $VERIFY/factory-sandbox:$TAG
docker buildx imagetools inspect $VERIFY/factory-proxy:$TAG
# 公開中のアプリのベース（B-039）。作り直さず、公式のイメージをそのまま写す
docker pull --platform linux/amd64 node:22-bookworm-slim
docker tag node:22-bookworm-slim $VERIFY/factory-app-base:22-bookworm-slim
docker push $VERIFY/factory-app-base:22-bookworm-slim                      # 出る digest: を控える
```

サーバーの `.env` には、タグではなく、控えたダイジェストで書く（`…/factory@sha256:…`）。タグを付け替えても、確かめていないイメージが動かないようにするため。

## 3. 検証用の環境を作る（開発者）

### 3.1. コマンド 1 つで作る・消す（B-107）

検証用の環境は、使うときだけ作り、使い終わったら消す。NAT・VPC エンドポイント・ALB は、EC2 を止めても費用がかかり続けるため（目安: t3a.micro で 1 時間 0.21 ドルほど、動かし続けると月 155 ドルほど。そのうち EC2 は 1 時間 0.012 ドルほどで、ほとんどは NAT・VPC エンドポイント・ALB。AWS Pricing Calculator で確かめる）。消すと、ファクトリーのデータ（データベース・公開中のアプリのデータ）は捨てる。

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

- スタック `factory-verify` を作り（インスタンスは `INSTANCE_TYPE`。既定は t3a.micro）、「2. イメージを作る」「4. ファクトリーを置く」「5. 環境変数」「6. 起動」を行う。メモリが足りないときのために、EC2 にスワップを 4GB 足す
- 初めてのときだけ管理者 `admin` を作り、仮のパスワードを出す
- 最後に出るポートフォワードのコマンドを流して、`http://localhost:8080/factory/` を開く。管理者でログインして、「設定」の「接続設定（AIプロバイダー）」に API キーを入れる

消す:

```sh
infra/verify-down.sh
```

- スタックの名前を打って確かめてから、S3 のバケットを空にしてスタックを消し、スタックの外に残るもの（DLM が作ったスナップショット・ファクトリーが作り直したロググループ）も消す
- `factory/github` のシークレット、画面で入れた生成 AI の API キー（`factory/ai/*`）、GitHub の Organization に作られたプロジェクトのリポジトリは消さない

### 3.2. 手で作る

```sh
aws cloudformation deploy --profile （検証用のプロファイル） --stack-name factory-verify \
  --template-file infra/verify-env.yaml --capabilities CAPABILITY_NAMED_IAM
aws cloudformation describe-stacks --profile （検証用のプロファイル） --stack-name factory-verify --query 'Stacks[0].Outputs'
```

- VPC・サブネット・NAT・VPC エンドポイント・internal の ALB（パス `/factory` と `/factory/*` のルールで EC2 の 80 番へ送る。ほかのパスは 404）・EC2・IAM ロール・ECR の 5 つのリポジトリ・S3 のバケット・EBS のスナップショットの設定（DLM）を作る。EC2 には Docker・Compose・`amazon-ecr-credential-helper` を入れておく（UserData）
- ALB の証明書は、パラメーター `CertificateArn` に ACM の証明書を渡すと HTTPS で受ける。空なら HTTP の 80 番で受ける（ALB は internal で、届くのは SSM のポートフォワードを使う開発者だけのため）
- ECR のリポジトリは作った後に空なので、続けて「2. イメージを作る」で push してから、「4. ファクトリーを置く」に進む
- 使わないときは、S3 のバケットを空にしてから（`aws s3 rm s3://（出力の ReleaseBucket） --recursive`）、`aws cloudformation delete-stack --profile （検証用のプロファイル） --stack-name factory-verify` で消す（ECR のイメージも消える。NAT と VPC エンドポイントは動かしておくだけで費用がかかる）
- 手元のブラウザから入るときは、SSM のポートフォワードで ALB につなぐ（出力の `PortForwardCommand`）。`http://localhost:8080/factory/` を開く

## 4. ファクトリーを置く（サーバー）

SSM の Session Manager で EC2 に入る（`aws ssm start-session --target （インスタンス ID）`）。社内の環境では、先にソフトウェアを入れる（検証用の環境は UserData で入っている）。

```sh
sudo apt-get update && sudo apt-get install -y docker.io docker-compose-v2 amazon-ecr-credential-helper
sudo systemctl enable --now docker            # サーバーを起動し直しても Docker が動き、ファクトリーも起動し直す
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

AI の作業のコンテナは、このネットワークの出入り口（ゲートウェイ）のアドレスの 3002 番（`AI_RELAY_PORT`）で待ち受けるファクトリーの中継に届く必要がある。ホストのファイアウォールでこの番号を止めない。AI のコンテナに API キーは渡さず、AI サービスの API には中継だけが届けばよい（B-063。`docs/security.md` 7.4.）

## 5. 環境変数

`/opt/factory/.env` に書く。API キー・トークンは書かない。

| 変数 | 値 |
|---|---|
| `FACTORY_IMAGE` | ファクトリーのイメージ（`（ECR）/factory@sha256:…`。B-055） |
| `SANDBOX_IMAGE` | 隔離のコンテナのイメージ（`（ECR）/factory-sandbox@sha256:…`。B-055） |
| `PROXY_IMAGE` | リバースプロキシのイメージ（`（ECR）/factory-proxy@sha256:…`。B-056） |
| `FACTORY_DATA` | `/opt/factory/data`（データベース・作業場所・バックアップ。ホストとコンテナで同じパスにする） |
| `AWS_REGION` | `ap-northeast-1` など（ログを CloudWatch Logs のロググループ `factory` に送るのにも使う） |
| `GITHUB_ORG` | GitHub の Organization の名前 |
| `RELEASE_BUCKET` | データベースのバックアップを置く S3 のバケットの名前（名前は配布版を置いていたときのまま。B-039） |
| `APP_BASE_IMAGE` | 公開中のアプリのベースのイメージ（`（ECR）/factory-app-base@sha256:…`。B-039） |
| `APP_REPOSITORY` | 公開中のアプリのイメージを置く ECR のリポジトリ（`（ECR）/factory-apps`。タグはファクトリーが付ける。B-039） |

`AI_PROVIDER=real` と `INFRA_MODE=aws` は `compose.yaml` に書いてあるので、`.env` には書かない（書き忘れで開発用の動きにならないようにするため。BR-29）。ファクトリーは `127.0.0.1` で待ち受け（`compose.yaml` に書いてある）、ALB からはリバースプロキシの 80 番だけが受ける。パスは `/factory`（`BASE_PATH`）のまま変えない（画面はイメージを作るときのパスで作るため。B-056）。

API キー・トークンは環境変数やファイルに書かず、Secrets Manager に入れる（生成 AI の API キーは、画面の「設定」の「接続設定（AIプロバイダー）」から入れる）。

## 6. 起動

```sh
cd /opt/factory
sudo docker compose --profile pull pull                  # ファクトリー・リバースプロキシ・隔離のコンテナ・公開中のアプリのベースのイメージを ECR から取る
sudo docker compose up -d                                # 起動する。止まったら Docker が起動し直す
sudo docker compose exec factory npm run create-admin -- admin 管理者の氏名   # 最初の 1 回だけ。仮のパスワードが出るので、それでログインして変える（FR-102）
```

- 止めるとき: `sudo docker compose down`（データは `FACTORY_DATA` に残る）
- 確かめるとき: ALB の URL（`https://（社内のホスト名）/factory/`）でログインし、プロジェクトの「プレビューを開く ↗」で作ったアプリの画面が出ること（AC-96）。リリースの段階で「デプロイする」を押し、「開く ↗」で `https://（社内のホスト名）/factory/apps/（公開する URL の名前）/` が出ること（AC-124。自動のテストは開発のパソコンで流す。`docs/implementation.md` の「テストの方針」）
- 公開中のアプリは Compose の外のコンテナ（`factory-app-p番号`）で動き、`docker compose down` や、ファクトリーを新しい版にして起動し直しても止まらない（B-039）

## 7. 社内の環境に出す（開発者）

検証用の環境で「6. 起動」の確かめ方が通ったイメージだけを、社内の ECR に写す。写すのは開発者で、社内のアカウントの ECR に push できる権限を IT 部門からもらっておく。`docker pull` したものをそのまま `docker push` すると、中身を作り直さないので、ダイジェストが変わらない（`docker buildx imagetools create` で写すと、index に包み直してダイジェストが変わるので使わない）。

```sh
CORP=（社内のアカウント ID）.dkr.ecr.ap-northeast-1.amazonaws.com
aws ecr get-login-password --profile （社内のプロファイル） | docker login -u AWS --password-stdin $CORP
for NAME in factory factory-sandbox factory-proxy factory-app-base; do
  DIGEST=（2. で控えた $NAME の sha256:…）
  docker pull --platform linux/amd64 $VERIFY/$NAME@$DIGEST
  docker tag $VERIFY/$NAME@$DIGEST $CORP/$NAME:$TAG
  docker push $CORP/$NAME:$TAG                                  # 出る digest: が $DIGEST と同じか確かめる（AC-118）
done
```

社内のサーバーでは、`.env` の `FACTORY_IMAGE`・`SANDBOX_IMAGE`・`PROXY_IMAGE`・`APP_BASE_IMAGE` を社内の ECR の同じダイジェストに書き、「4. ファクトリーを置く」の `compose.yaml` の取り出しと「6. 起動」を行う。

## 8. 新しい版にする

1. 「2. イメージを作る」で検証用の環境の ECR に置き、検証用の環境の `.env` のダイジェストを書き換えて、`compose.yaml` を取り出し直し、`sudo docker compose --profile pull pull && sudo docker compose up -d` で確かめる
2. 「7. 社内の環境に出す」で写し、社内のサーバーで同じように書き換えて起動する

前の版に戻すときは、`.env` のダイジェストを前のものに戻して、同じように起動する。

## 9. バックアップと戻し方

- バックエンドが 1 日に 1 回、`data/backup/` にデータベースのバックアップを作り、S3 の `backup/` に送る（30 日分を残す）
- 戻すときは、ファクトリーを止め、S3 のバックアップを `data/app.db` に置き換えてから起動する
- 公開中のアプリのデータ（`data/apps/（公開する URL の名前）/`）は、EBS のスナップショットで毎日守る（7 日分。B-039）。戻すときは、スナップショットからボリュームを作って別の場所にマウントし、そのフォルダを写してから、そのアプリをデプロイし直す
