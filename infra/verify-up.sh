#!/usr/bin/env bash
# 検証用の環境を作り、手元の最新のコミットのソフトウェアファウンドリを起動する（B-107・infra/README.md の「3.1.」）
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

step "3/6 イメージを作って ECR に置く"
IMAGES=$(mktemp)
REMOTE=$(mktemp)
trap 'rm -f "$IMAGES" "$REMOTE"' EXIT
infra/build-images.sh > "$IMAGES"

step "4/6 EC2 が SSM で操作できるようになるのを待つ"
for i in $(seq 61); do
  [ "$i" = 61 ] && { echo "10 分待っても、EC2 が SSM につながりません" >&2; exit 1; }
  [ "$(aws ssm describe-instance-information --filters "Key=InstanceIds,Values=$INSTANCE" --query 'InstanceInformationList[0].PingStatus' --output text)" = Online ] && break
  sleep 10
done

step "5/6 EC2 にソフトウェアファウンドリを置いて起動する（「4.」「5.」「6.」）"
{
cat <<EOF
set -euo pipefail
# UserData の Docker の導入が終わるのを待つ
cloud-init status --wait >/dev/null || true
if ! swapon --show | grep -q /swapfile; then
  fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
mkdir -p /opt/factory/data
# イメージの行は deploy-remote.sh が書き足す
cat > /opt/factory/.env <<ENV
FACTORY_DATA=/opt/factory/data
AWS_REGION=$AWS_REGION
GITHUB_ORG=$GITHUB_ORG
RELEASE_BUCKET=$BUCKET
APP_REPOSITORY=$APPS_REPO
ENV
EOF
cat "$IMAGES" infra/deploy-remote.sh
cat <<'EOF'
# 利用者がいれば create-admin は何も足さずに終わる
docker compose exec -T factory npm run --silent create-admin -- admin 管理者 || true
EOF
} > "$REMOTE"
infra/ssm-run.sh "$INSTANCE" "$REMOTE"

step "6/6 できました。次のコマンドを流したまま、http://localhost:8080/factory/ を開いてください"
out PortForwardCommand
