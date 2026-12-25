#!/usr/bin/env bash
# 社内の環境へのデプロイを、利用企業の AWS の CodeBuild の中で流す手順（infra/README.md の「7.」。B-141・B-153・B-158）
# イメージを作って ECR に置き、SSM で EC2 のソフトウェアファウンドリを入れ替え、ALB のターゲットが healthy になるのを確かめる
# GitHub の push で出すとき（.github/workflows/deploy.yml）と、PC から出すとき（infra/deploy.ps1 → infra/deploy-pipeline.yaml の buildspec）の両方から流す
# 環境変数: INSTANCE_ID・TARGET_GROUP_ARN（必ず）、AWS_REGION・BASE_PATH・FACTORY_URL・SOURCE_COMMIT（あれば）
set -euo pipefail
cd "$(dirname "$0")/.."
: "${INSTANCE_ID:?ソフトウェアファウンドリの EC2 のインスタンス ID（GitHub の変数 FACTORY_INSTANCE_ID か、スタックのパラメータ InstanceId）がありません}"
: "${TARGET_GROUP_ARN:?ソフトウェアファウンドリの ALB のターゲットグループの ARN（GitHub の変数 FACTORY_TARGET_GROUP_ARN か、スタックのパラメータ TargetGroupArn）がありません}"
export AWS_REGION=${AWS_REGION:-ap-northeast-1}
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

echo "== イメージを作って ECR に置く"
infra/build-images.sh > "$TMP/images.env"

echo "== EC2 のソフトウェアファウンドリを入れ替える"
{ cat "$TMP/images.env"; printf 'FACTORY_URL=%q\n' "${FACTORY_URL:-}"; cat infra/deploy-remote.sh; } > "$TMP/remote.sh"
infra/ssm-run.sh "$INSTANCE_ID" "$TMP/remote.sh" | tee "$TMP/remote.out"
# EC2 の手順が最後（新しいイメージで応答したこと）まで流れたかを確かめる。前の版が動いたままでも ALB は healthy になるため（B-159）
NEW_IMAGE=$(sed -n 's/^FACTORY_IMAGE=//p' "$TMP/images.env")
grep -qF "ソフトウェアファウンドリが応答しました（${NEW_IMAGE}）" "$TMP/remote.out" || {
  echo "EC2 での入れ替えが最後まで流れませんでした（「ソフトウェアファウンドリが応答しました（${NEW_IMAGE}）」が出ていません）。サーバの /opt/factory/.env と docker ps を確かめてください" >&2
  exit 1
}

echo "== ALB のターゲットが healthy になるのを確かめる"
# ヘルスチェックはリバースプロキシが答える（B-059）ので、ALB から EC2 の 80 番に届くかを見る。最長 5 分
for _ in $(seq 30); do
  STATE=$(aws elbv2 describe-target-health --target-group-arn "$TARGET_GROUP_ARN" \
    --query "TargetHealthDescriptions[?Target.Id=='$INSTANCE_ID'] | [0].TargetHealth.[State,Reason]" --output text)
  [ "${STATE%%[[:space:]]*}" = healthy ] && { echo "ALB のターゲットが healthy になりました"; exit 0; }
  sleep 10
done
echo "ALB のターゲットが 5 分待っても healthy になりません（${STATE}）。前の版に戻すときは infra/README.md の「8.」" >&2
exit 1
