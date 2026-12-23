# EC2 で root として流す、ソフトウェアファウンドリを新しいイメージに入れ替える手順（infra/README.md の「4.」「6.」。B-141）
# 単体では流さない。infra/ssm-run.sh が、先頭に build-images.sh の出力（FACTORY_IMAGE=… などの行）を付けて SSM で送る
# .env はイメージの 4 行だけを書き換え、ほかの値（IT 部門や verify-up.sh が書いたもの）は変えない
set -euo pipefail
: "${FACTORY_IMAGE:?}" "${SANDBOX_IMAGE:?}" "${PROXY_IMAGE:?}" "${APP_BASE_IMAGE:?}"
mkdir -p /opt/factory/data && cd /opt/factory
touch .env
for KEY in FACTORY_IMAGE SANDBOX_IMAGE PROXY_IMAGE APP_BASE_IMAGE; do
  sed -i "/^$KEY=/d" .env
  echo "$KEY=${!KEY}" >> .env
done
docker network inspect factory-sandbox >/dev/null 2>&1 || docker network create factory-sandbox >/dev/null
# compose.yaml は、イメージの中のものを取り出して使う（イメージと版を揃える）
docker pull -q "$FACTORY_IMAGE" >/dev/null
docker run --rm --entrypoint cat "$FACTORY_IMAGE" /app/compose.yaml > compose.yaml
docker compose --profile pull pull -q
docker compose up -d
for _ in $(seq 60); do curl -fs http://127.0.0.1:3001/factory/api/health >/dev/null && break; sleep 2; done
if ! curl -fs http://127.0.0.1:3001/factory/api/health >/dev/null; then
  echo "ソフトウェアファウンドリが 2 分待っても応答しません" >&2
  docker compose logs --tail 50 factory >&2 || true
  exit 1
fi
curl -fs http://127.0.0.1/factory/__proxy/health >/dev/null
echo "ソフトウェアファウンドリが応答しました（$FACTORY_IMAGE）"
