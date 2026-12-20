#!/usr/bin/env bash
# 検証用の環境を作り、手元の最新のコミットのファクトリーを起動する（B-107・infra/README.md の「3.1.」）
# 何度流しても同じ状態になる。2 回目からは新しい版への入れ替えになる
# 使い方: GITHUB_ORG=（Organization の名前） infra/verify-up.sh   （AWS_PROFILE・INSTANCE_TYPE で変えられる）
set -euo pipefail
cd "$(dirname "$0")/.."

STACK=factory-verify
export AWS_REGION=${AWS_REGION:-ap-northeast-1}
INSTANCE_TYPE=${INSTANCE_TYPE:-t3a.micro} # いちばん安い x86_64（1GB）。遅すぎれば t3a.small・t3a.medium に上げる
: "${GITHUB_ORG:?GITHUB_ORG に GitHub の Organization の名前を入れてください}"
step() { echo; echo "== $*"; }

step "1/6 GitHub のトークン（Secrets Manager の factory/github）を確かめる"
aws secretsmanager describe-secret --secret-id factory/github --query Name --output text >/dev/null 2>&1 || {
  echo "factory/github がありません。infra/README.md の「3.1.」の手順でトークンを入れてから、流し直してください" >&2; exit 1; }

step "2/6 スタック $STACK を作る（初めてなら 10〜20 分）"
# 初めて作るのに失敗したスタック（ROLLBACK_COMPLETE）は更新できないので、消してから作る。中身は何もない
if [ "$(aws cloudformation describe-stacks --stack-name "$STACK" --query 'Stacks[0].StackStatus' --output text 2>/dev/null)" = ROLLBACK_COMPLETE ]; then
  aws cloudformation delete-stack --stack-name "$STACK"
  aws cloudformation wait stack-delete-complete --stack-name "$STACK"
fi
aws cloudformation deploy --stack-name "$STACK" --template-file infra/verify-env.yaml \
  --capabilities CAPABILITY_NAMED_IAM --parameter-overrides InstanceType="$INSTANCE_TYPE" --no-fail-on-empty-changeset
out() { aws cloudformation describe-stacks --stack-name "$STACK" --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text; }
INSTANCE=$(out InstanceId)
BUCKET=$(out ReleaseBucket)
APPS_REPO=$(out AppsRepositoryUri)
REGISTRY=${APPS_REPO%%/*}

step "3/6 イメージを作って ECR に置く"
TAG=$(git rev-parse --short HEAD)
[ -z "$(git status --porcelain)" ] || echo "注意: コミットしていない変更も、イメージに入ります（タグは ${TAG}）"
aws ecr get-login-password | docker login -u AWS --password-stdin "$REGISTRY" >/dev/null
digest() { aws ecr describe-images --repository-name "$1" --image-ids imageTag="$2" --query 'imageDetails[0].imageDigest' --output text; }
for NAME in factory sandbox proxy; do
  REPO=factory-$NAME; [ "$NAME" = factory ] && REPO=factory
  # --provenance=false: 1 つのイメージだけのマニフェストにする（社内の ECR に写してもダイジェストを変えないため。「2.」）
  docker buildx build --platform linux/amd64 --provenance=false -f "infra/$NAME.Dockerfile" -t "$REGISTRY/$REPO:$TAG" --push .
done
docker pull --platform linux/amd64 node:22-bookworm-slim
docker tag node:22-bookworm-slim "$REGISTRY/factory-app-base:22-bookworm-slim"
docker push "$REGISTRY/factory-app-base:22-bookworm-slim"
FACTORY_IMAGE=$REGISTRY/factory@$(digest factory "$TAG")
SANDBOX_IMAGE=$REGISTRY/factory-sandbox@$(digest factory-sandbox "$TAG")
PROXY_IMAGE=$REGISTRY/factory-proxy@$(digest factory-proxy "$TAG")
APP_BASE_IMAGE=$REGISTRY/factory-app-base@$(digest factory-app-base 22-bookworm-slim)

step "4/6 EC2 が SSM で操作できるようになるのを待つ"
for i in $(seq 61); do
  [ "$i" = 61 ] && { echo "10 分待っても、EC2 が SSM につながりません" >&2; exit 1; }
  [ "$(aws ssm describe-instance-information --filters "Key=InstanceIds,Values=$INSTANCE" --query 'InstanceInformationList[0].PingStatus' --output text)" = Online ] && break
  sleep 10
done

step "5/6 EC2 にファクトリーを置いて起動する（「4.」「5.」「6.」）"
REMOTE=$(cat <<EOF
set -euo pipefail
# UserData の Docker の導入が終わるのを待つ
cloud-init status --wait >/dev/null || true
if ! swapon --show | grep -q /swapfile; then
  fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
mkdir -p /opt/factory/data && cd /opt/factory
docker network inspect factory-sandbox >/dev/null 2>&1 || docker network create factory-sandbox >/dev/null
cat > .env <<ENV
FACTORY_IMAGE=$FACTORY_IMAGE
SANDBOX_IMAGE=$SANDBOX_IMAGE
PROXY_IMAGE=$PROXY_IMAGE
APP_BASE_IMAGE=$APP_BASE_IMAGE
FACTORY_DATA=/opt/factory/data
AWS_REGION=$AWS_REGION
GITHUB_ORG=$GITHUB_ORG
RELEASE_BUCKET=$BUCKET
APP_REPOSITORY=$APPS_REPO
ENV
docker pull -q $FACTORY_IMAGE >/dev/null
docker run --rm --entrypoint cat $FACTORY_IMAGE /app/compose.yaml > compose.yaml
docker compose --profile pull pull -q
docker compose up -d
for _ in \$(seq 60); do curl -fs http://127.0.0.1:3001/factory/api/health >/dev/null && break; sleep 2; done
curl -fs http://127.0.0.1/factory/__proxy/health >/dev/null && echo "ファクトリーが応答しました"
# 利用者がいれば create-admin は何も足さずに終わる
docker compose exec -T factory npm run --silent create-admin -- admin 管理者 || true
EOF
)
# 引用符を崩さずに渡すため、手順を base64 にして送る
B64=$(printf '%s' "$REMOTE" | base64 | tr -d '\n')
CMD_ID=$(aws ssm send-command --instance-ids "$INSTANCE" --document-name AWS-RunShellScript --timeout-seconds 3600 \
  --parameters "{\"commands\":[\"echo $B64 | base64 -d | bash\"],\"executionTimeout\":[\"3600\"]}" \
  --query Command.CommandId --output text)
while :; do
  STATUS=$(aws ssm get-command-invocation --command-id "$CMD_ID" --instance-id "$INSTANCE" --query Status --output text 2>/dev/null || echo Pending)
  case "$STATUS" in Pending|InProgress|Delayed) sleep 10 ;; *) break ;; esac
done
aws ssm get-command-invocation --command-id "$CMD_ID" --instance-id "$INSTANCE" --query '[StandardOutputContent,StandardErrorContent]' --output text
[ "$STATUS" = Success ] || { echo "EC2 での起動が失敗しました（${STATUS}）" >&2; exit 1; }

step "6/6 できました。次のコマンドを流したまま、http://localhost:8080/factory/ を開いてください"
out PortForwardCommand
