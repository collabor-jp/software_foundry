# EC2 で root として流す、ソフトウェアファウンドリを新しいイメージに入れ替える手順（infra/README.md の「4.」「6.」。B-141・B-153）
# 単体では流さない。infra/ssm-run.sh が、先頭に build-images.sh の出力（FACTORY_IMAGE=… などの行）を付けて SSM で送る
# .env はイメージの 4 行だけを書き換え、ほかの値（IT 部門や verify-up.sh が書いたもの）は変えない
# FACTORY_DIR はテスト（e2e/deploy-remote.spec.ts）で一時のフォルダにするためだけに使う
set -euo pipefail
: "${FACTORY_IMAGE:?}" "${SANDBOX_IMAGE:?}" "${PROXY_IMAGE:?}" "${APP_BASE_IMAGE:?}"
DIR=${FACTORY_DIR:-/opt/factory}
mkdir -p "$DIR/data" && cd "$DIR"
touch .env
IMAGE_KEYS="FACTORY_IMAGE SANDBOX_IMAGE PROXY_IMAGE APP_BASE_IMAGE"
# B-156 入口のパス。build-images.sh の出力の BASE_PATH=… の行で渡る（イメージに入っているので .env には書かない）
BASE=${BASE_PATH:-/factory}
health() { curl -fs "http://127.0.0.1:3001$BASE/api/health" >/dev/null; }

# B-153 書き忘れたまま起動すると、バックアップを既定のバケットに送るなど、気づけない動きになるので止める
MISSING=""
# B-167 GITHUB_ORG は任意（設定のタブ「GitHub」で入れられる）
for KEY in RELEASE_BUCKET APP_REPOSITORY; do grep -q "^$KEY=." .env || MISSING="$MISSING $KEY"; done
if [ -n "$MISSING" ]; then
  echo ".env に次の値がありません。infra/README.md の「5. 環境変数」のとおり書いてから流し直してください:$MISSING" >&2
  exit 1
fi

# B-153 いま動いているソフトウェアファウンドリが応答するときだけ、前の版の控えとデータベースのバックアップを作る
# （前のデプロイが失敗したまま流し直したとき、動かなかった版で .env.prev を上書きしないため）
if [ -n "$(docker compose ps -q factory 2>/dev/null)" ] && health; then
  grep -E "^(${IMAGE_KEYS// /|})=" .env > .env.prev
  NAME=pre-deploy-$(date +%Y%m%d-%H%M%S).db
  DATA=$(sed -n 's/^FACTORY_DATA=//p' .env | tail -n 1)
  # 動いたまま一貫した写しを作る（毎日のバックアップと同じ backup()。docs/design-data-model.md）
  # </dev/null: compose exec は標準入力を読むので、この手順を標準入力から流すと、残りの手順を読み込んで消してしまう（B-159 のデプロイで、入れ替えずに成功で終わった）
  docker compose exec -T -e "BACKUP_NAME=$NAME" factory node -e "
    const p = require('path'), f = p.join(process.env.WORK_DIR, 'backup', process.env.BACKUP_NAME);
    require('fs').mkdirSync(p.dirname(f), { recursive: true });
    new (require('better-sqlite3'))(process.env.DB_PATH).backup(f).catch((e) => { console.error(e.message); process.exit(1); });" </dev/null
  [ -s "${DATA:-$DIR/data}/backup/$NAME" ] || { echo "データベースのバックアップができませんでした（${NAME}）" >&2; exit 1; }
  echo "入れ替える前のデータベースのバックアップ: ${DATA:-$DIR/data}/backup/${NAME}。前のイメージの控え: $DIR/.env.prev"
else
  echo "動いているソフトウェアファウンドリがないので、バックアップと前の版の控えは作りません"
fi

for KEY in $IMAGE_KEYS; do
  # sed -i は GNU と BSD（mac のテスト）で書き方が違うので使わない。cat で戻して .env の権限を変えない
  grep -v "^$KEY=" .env > .env.tmp || true
  cat .env.tmp > .env && rm -f .env.tmp
  echo "$KEY=${!KEY}" >> .env
done
docker network inspect factory-sandbox >/dev/null 2>&1 || docker network create factory-sandbox >/dev/null
# compose.yaml は、イメージの中のものを取り出して使う（イメージと版を揃える）
docker pull -q "$FACTORY_IMAGE" >/dev/null
docker run --rm --entrypoint cat "$FACTORY_IMAGE" /app/compose.yaml > compose.yaml
docker compose --profile pull pull -q
docker compose up -d
for _ in $(seq 60); do health && break; sleep "${HEALTH_INTERVAL:-2}"; done
if ! health; then
  echo "ソフトウェアファウンドリが 2 分待っても応答しません。前の版に戻すときは infra/README.md の「8.」（.env.prev）" >&2
  docker compose logs --tail 50 factory >&2 || true
  exit 1
fi
curl -fs "http://127.0.0.1$BASE/__proxy/health" >/dev/null
# B-153 社内の ALB を通した応答（リポジトリの変数 FACTORY_URL があるとき。EC2 から届くことを IT 部門に確かめてから入れる。B-057）
if [ -n "${FACTORY_URL:-}" ]; then
  curl -fs --max-time 30 "${FACTORY_URL%/}/api/health" >/dev/null || { echo "${FACTORY_URL%/}/api/health が応答しません（社内の ALB を通した確かめ）" >&2; exit 1; }
  echo "社内の ALB を通して応答しました（${FACTORY_URL}）"
fi
echo "ソフトウェアファウンドリが応答しました（${FACTORY_IMAGE}）"
