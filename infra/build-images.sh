#!/usr/bin/env bash
# ソフトウェアファウンドリ・隔離のコンテナ・リバースプロキシのイメージを linux/amd64 で作って、このアカウントの ECR に置き、
# 公開中のアプリのベース（node:22-bookworm-slim）を写す（infra/README.md の「2.」。B-055・B-141）
# 標準出力に、EC2 の .env に書くイメージの行（FACTORY_IMAGE=…@sha256:… など）を出す。進み具合は標準エラーに出す
# 使い方: infra/build-images.sh > images.env   （弊社の Mac の verify-up.sh と、利用企業の CodeBuild の infra/deploy-build.sh から使う）
# 環境変数 BASE_PATH（入口のパス。既定は /factory）を、ソフトウェアファウンドリとリバースプロキシのイメージに入れ、出力にも BASE_PATH=… の行を出す（B-156）
set -euo pipefail
cd "$(dirname "$0")/.."
BASE_PATH=${BASE_PATH:-/factory}
# リバースプロキシの設定にそのまま入るので、AWS に触る前に形を確かめる（AC-224）
if ! [[ "$BASE_PATH" =~ ^(/[A-Za-z0-9_-]+)+$ ]]; then
  echo "入口のパス（GitHub の変数 FACTORY_BASE_PATH）の形が誤っています: '$BASE_PATH'。/ で始め、英数字・_・- の区切りを / でつなぎ、末尾に / を付けないでください（例 /software_foundry）" >&2
  exit 1
fi
export AWS_REGION=${AWS_REGION:-ap-northeast-1}

REGISTRY=$(aws sts get-caller-identity --query Account --output text).dkr.ecr.$AWS_REGION.amazonaws.com
# B-158 PC から出すとき（infra/deploy.ps1）は、ソースが git archive の zip で .git が無いので、渡されたコミット（SOURCE_COMMIT）をタグにする
if [ -n "${SOURCE_COMMIT:-}" ]; then
  TAG=${SOURCE_COMMIT:0:7}
else
  TAG=$(git rev-parse --short HEAD)
  [ -z "$(git status --porcelain)" ] || echo "注意: コミットしていない変更も、イメージに入ります（タグは ${TAG}）" >&2
fi
aws ecr get-login-password | docker login -u AWS --password-stdin "$REGISTRY" >&2
for NAME in factory sandbox proxy; do
  REPO=factory-$NAME; [ "$NAME" = factory ] && REPO=factory
  # --provenance=false: 1 つのイメージだけのマニフェストにする（「2.」）
  ARGS=(); [ "$NAME" = sandbox ] || ARGS=(--build-arg "BASE_PATH=$BASE_PATH")
  docker buildx build --platform linux/amd64 --provenance=false "${ARGS[@]}" -f "infra/$NAME.Dockerfile" -t "$REGISTRY/$REPO:$TAG" --push . >&2
done
docker pull --platform linux/amd64 node:22-bookworm-slim >&2
docker tag node:22-bookworm-slim "$REGISTRY/factory-app-base:22-bookworm-slim"
docker push "$REGISTRY/factory-app-base:22-bookworm-slim" >&2

digest() { aws ecr describe-images --repository-name "$1" --image-ids imageTag="$2" --query 'imageDetails[0].imageDigest' --output text; }
echo "FACTORY_IMAGE=$REGISTRY/factory@$(digest factory "$TAG")"
echo "SANDBOX_IMAGE=$REGISTRY/factory-sandbox@$(digest factory-sandbox "$TAG")"
echo "PROXY_IMAGE=$REGISTRY/factory-proxy@$(digest factory-proxy "$TAG")"
echo "APP_BASE_IMAGE=$REGISTRY/factory-app-base@$(digest factory-app-base 22-bookworm-slim)"
# deploy-remote.sh が応答を確かめるパス（.env には書かない。B-156）
echo "BASE_PATH=$BASE_PATH"
