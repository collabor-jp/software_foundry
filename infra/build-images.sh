#!/usr/bin/env bash
# ソフトウェアファウンドリ・隔離のコンテナ・リバースプロキシのイメージを linux/amd64 で作って、このアカウントの ECR に置き、
# 公開中のアプリのベース（node:22-bookworm-slim）を写す（infra/README.md の「2.」。B-055・B-141）
# 標準出力に、EC2 の .env に書くイメージの行（FACTORY_IMAGE=…@sha256:… など）を出す。進み具合は標準エラーに出す
# 使い方: infra/build-images.sh > images.env   （弊社の Mac の verify-up.sh と、利用企業の CodeBuild の .github/workflows/deploy.yml から使う）
set -euo pipefail
cd "$(dirname "$0")/.."
export AWS_REGION=${AWS_REGION:-ap-northeast-1}

REGISTRY=$(aws sts get-caller-identity --query Account --output text).dkr.ecr.$AWS_REGION.amazonaws.com
TAG=$(git rev-parse --short HEAD)
[ -z "$(git status --porcelain)" ] || echo "注意: コミットしていない変更も、イメージに入ります（タグは ${TAG}）" >&2
aws ecr get-login-password | docker login -u AWS --password-stdin "$REGISTRY" >&2
for NAME in factory sandbox proxy; do
  REPO=factory-$NAME; [ "$NAME" = factory ] && REPO=factory
  # --provenance=false: 1 つのイメージだけのマニフェストにする（「2.」）
  docker buildx build --platform linux/amd64 --provenance=false -f "infra/$NAME.Dockerfile" -t "$REGISTRY/$REPO:$TAG" --push . >&2
done
docker pull --platform linux/amd64 node:22-bookworm-slim >&2
docker tag node:22-bookworm-slim "$REGISTRY/factory-app-base:22-bookworm-slim"
docker push "$REGISTRY/factory-app-base:22-bookworm-slim" >&2

digest() { aws ecr describe-images --repository-name "$1" --image-ids imageTag="$2" --query 'imageDetails[0].imageDigest' --output text; }
echo "FACTORY_IMAGE=$REGISTRY/factory@$(digest factory "$TAG")"
echo "SANDBOX_IMAGE=$REGISTRY/factory-sandbox@$(digest factory-sandbox "$TAG")"
echo "PROXY_IMAGE=$REGISTRY/factory-proxy@$(digest factory-proxy "$TAG")"
echo "APP_BASE_IMAGE=$REGISTRY/factory-app-base@$(digest factory-app-base 22-bookworm-slim)"
