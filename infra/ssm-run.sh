#!/usr/bin/env bash
# 手順のファイルを、SSM の Run Command（AWS-RunShellScript）で EC2 に root として流し、終わるまで待って出力を見せる（B-107・B-141）
# 使い方: infra/ssm-run.sh （インスタンス ID） （手順のファイル）   （終わり方が Success でなければ 1 で終わる）
set -euo pipefail
INSTANCE=$1
# 引用符を崩さずに渡すため、手順を base64 にして送る
# EC2 では一時のファイルに書いてから流す。標準入力から流すと、手順の中のコマンド（docker compose exec など）が残りの手順を読んでしまい、
# 途中で黙って終わっても Success になるため（B-159 のデプロイで、入れ替えずに成功で終わった）
B64=$(base64 < "$2" | tr -d '\n')
CMD_ID=$(aws ssm send-command --instance-ids "$INSTANCE" --document-name AWS-RunShellScript --timeout-seconds 3600 \
  --parameters "{\"commands\":[\"F=\$(mktemp); echo $B64 | base64 -d > \$F; bash \$F </dev/null; R=\$?; rm -f \$F; exit \$R\"],\"executionTimeout\":[\"3600\"]}" \
  --query Command.CommandId --output text)
while :; do
  STATUS=$(aws ssm get-command-invocation --command-id "$CMD_ID" --instance-id "$INSTANCE" --query Status --output text 2>/dev/null || echo Pending)
  case "$STATUS" in Pending|InProgress|Delayed) sleep 10 ;; *) break ;; esac
done
aws ssm get-command-invocation --command-id "$CMD_ID" --instance-id "$INSTANCE" --query '[StandardOutputContent,StandardErrorContent]' --output text
[ "$STATUS" = Success ] || { echo "EC2 での手順が失敗しました（${STATUS}）" >&2; exit 1; }
