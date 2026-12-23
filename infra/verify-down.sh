#!/usr/bin/env bash
# 検証用の環境を消す。ソフトウェアファウンドリのデータは捨てる（B-107・infra/README.md の「3.1.」）
# factory/github・factory/ai/* のシークレットと、GitHub の Organization のリポジトリは消さない
# 使い方: infra/verify-down.sh   （AWS_PROFILE で変えられる）
set -euo pipefail

STACK=factory-verify
export AWS_REGION=${AWS_REGION:-ap-northeast-1}

echo "アカウント $(aws sts get-caller-identity --query Account --output text) の $STACK と、そのデータを消します"
read -r -p "消すならスタックの名前（${STACK}）を入れてください: " ANSWER
[ "$ANSWER" = "$STACK" ] || { echo "消しませんでした"; exit 1; }

if aws cloudformation describe-stacks --stack-name "$STACK" >/dev/null 2>&1; then
  BUCKET=$(aws cloudformation describe-stacks --stack-name "$STACK" --query "Stacks[0].Outputs[?OutputKey=='ReleaseBucket'].OutputValue" --output text)
  # バケットが空でないと、スタックを消せない
  [ -n "$BUCKET" ] && [ "$BUCKET" != None ] && aws s3 rm "s3://$BUCKET" --recursive --quiet
  aws cloudformation delete-stack --stack-name "$STACK"
  echo "スタックを消しています（10 分ほど）"
  aws cloudformation wait stack-delete-complete --stack-name "$STACK"
fi

# スタックの外に残るもの。残すと費用がかかり、ロググループは次に作るときに名前がぶつかる
for G in factory factory-apps; do
  aws logs delete-log-group --log-group-name "$G" 2>/dev/null && echo "ロググループ $G を消しました" || true
done
for S in $(aws ec2 describe-snapshots --owner-ids self --filters Name=tag:Name,Values="$STACK" --query 'Snapshots[].SnapshotId' --output text); do
  aws ec2 delete-snapshot --snapshot-id "$S" && echo "スナップショット $S を消しました"
done
echo "消し終わりました"
