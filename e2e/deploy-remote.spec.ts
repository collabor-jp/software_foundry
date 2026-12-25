import { expect, test } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// B-153 社内の環境へのデプロイの手順（infra/deploy-remote.sh）を、一時のフォルダ（FACTORY_DIR）と docker・curl の偽物で流す
// AWS と本物の Docker は使わない（docs/implementation.md「テストの方針」）
const IMAGES = { FACTORY_IMAGE: 'r/factory@sha256:new1', SANDBOX_IMAGE: 'r/factory-sandbox@sha256:new2',
  PROXY_IMAGE: 'r/factory-proxy@sha256:new3', APP_BASE_IMAGE: 'r/factory-app-base@sha256:new4' };
const OLD = 'FACTORY_IMAGE=r/factory@sha256:old1\nSANDBOX_IMAGE=r/factory-sandbox@sha256:old2\nPROXY_IMAGE=r/factory-proxy@sha256:old3\nAPP_BASE_IMAGE=r/factory-app-base@sha256:old4\n';

// 呼ばれた引数を記録する。compose ps は FAKE_RUNNING=1 のときだけ動いている扱い。compose exec はバックアップのファイルを作る
// compose exec は、本物と同じく標準入力を読み切る（B-159 手順を標準入力から流すと、残りの手順を読んでしまうことを確かめる）
const FAKE_DOCKER = `#!/usr/bin/env bash
echo "$*" >> "$FAKE_LOG"
case "$1 $2" in
  "compose ps") [ "\${FAKE_RUNNING:-}" = 1 ] && echo c0ffee ;;
  "compose exec") cat > /dev/null; for a in "$@"; do case "$a" in BACKUP_NAME=*) mkdir -p "$FAKE_DATA/backup"; echo db > "$FAKE_DATA/backup/\${a#BACKUP_NAME=}" ;; esac; done ;;
  "run --rm") echo "services: {}" ;;
esac
exit 0
`;

// viaStdin: 手順を標準入力から bash に流す（B-159 より前の infra/ssm-run.sh の流し方）
function deploy(envFile: string, running: boolean, extra: Record<string, string> = {}, viaStdin = false) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-deploy-'));
  const bin = path.join(dir, 'bin');
  const data = path.join(dir, 'data');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'docker'), FAKE_DOCKER, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'curl'), '#!/usr/bin/env bash\necho "$*" >> "$CURL_LOG"\nexit 0\n', { mode: 0o755 });
  fs.writeFileSync(path.join(dir, '.env'), envFile.replace('{DATA}', data.replace(/\\/g, '/')));
  // Windows で取り出すと改行が CRLF になるので、bash に渡す前に LF にする
  const script = path.join(dir, 'deploy-remote.sh');
  fs.writeFileSync(script, fs.readFileSync('infra/deploy-remote.sh', 'utf8').replace(/\r\n/g, '\n'));
  const log = path.join(dir, 'docker.log');
  const curlLog = path.join(dir, 'curl.log');
  const r = spawnSync('bash', viaStdin ? [] : [script], { encoding: 'utf8', input: viaStdin ? fs.readFileSync(script, 'utf8') : undefined, env: { ...process.env, ...IMAGES,
    FACTORY_DIR: dir, PATH: `${bin}${path.delimiter}${process.env.PATH}`, HEALTH_INTERVAL: '0',
    FAKE_LOG: log, CURL_LOG: curlLog, FAKE_DATA: data, FAKE_RUNNING: running ? '1' : '', ...extra } });
  const read = (f: string) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');
  return { code: r.status, out: r.stdout + r.stderr, docker: read(log), curl: read(curlLog), env: read(path.join(dir, '.env')),
    prev: read(path.join(dir, '.env.prev')), backups: fs.existsSync(path.join(data, 'backup')) ? fs.readdirSync(path.join(data, 'backup')) : [] };
}

const BASE = 'FACTORY_DATA={DATA}\nAWS_REGION=ap-northeast-1\nGITHUB_ORG=example-org\nRELEASE_BUCKET=example-bucket\nAPP_REPOSITORY=r/factory-apps\n';

test('AC-215 .env に RELEASE_BUCKET・APP_REPOSITORY のどれかがないと（GITHUB_ORG は任意。B-167）、ソフトウェアファウンドリを入れ替えずに止まり、足りない名前を出す', () => {
  const r = deploy('FACTORY_DATA={DATA}\nGITHUB_ORG=example-org\nRELEASE_BUCKET=\n' + OLD, true);
  expect(r.code).not.toBe(0);
  expect(r.out).toContain('RELEASE_BUCKET');
  expect(r.out).toContain('APP_REPOSITORY');
  expect(r.out).not.toContain('GITHUB_ORG');
  // 何も入れ替えていない
  expect(r.docker).toBe('');
  expect(r.env).toContain('FACTORY_IMAGE=r/factory@sha256:old1');
  expect(r.prev).toBe('');
  expect(r.backups).toEqual([]);
});

test('AC-216 入れ替える前に、データベースのバックアップ pre-deploy-（日時）.db を作り、前のイメージの 4 行を .env.prev に残す', () => {
  const r = deploy(BASE + OLD, true);
  expect(r.code, r.out).toBe(0);
  expect(r.backups).toHaveLength(1);
  expect(r.backups[0]).toMatch(/^pre-deploy-\d{8}-\d{6}\.db$/);
  expect(r.prev).toBe(OLD);
  for (const [k, v] of Object.entries(IMAGES)) expect(r.env).toContain(`${k}=${v}\n`);
  expect(r.env).not.toContain('sha256:old');
  expect(r.env).toContain('RELEASE_BUCKET=example-bucket');
  // バックアップは、入れ替え（compose up -d）より前
  const lines = r.docker.split('\n');
  expect(lines.findIndex((l) => l.startsWith('compose exec'))).toBeLessThan(lines.indexOf('compose up -d'));
  expect(r.out).toContain(`ソフトウェアファウンドリが応答しました（${IMAGES.FACTORY_IMAGE}）`);

  // B-159 手順を標準入力から流しても、バックアップの後の入れ替えまで最後まで流れる（compose exec が残りの手順を読まない）
  const piped = deploy(BASE + OLD, true, {}, true);
  expect(piped.code, piped.out).toBe(0);
  expect(piped.backups).toHaveLength(1);
  expect(piped.docker).toContain('compose up -d');
  expect(piped.env).toContain(`FACTORY_IMAGE=${IMAGES.FACTORY_IMAGE}\n`);
  expect(piped.out).toContain(`ソフトウェアファウンドリが応答しました（${IMAGES.FACTORY_IMAGE}）`);

  // 動いているソフトウェアファウンドリがないとき（初めて置くとき・前のデプロイで止まったとき）は、控えを上書きせず、入れ替えだけ行う
  const first = deploy(BASE, false);
  expect(first.code, first.out).toBe(0);
  expect(first.prev).toBe('');
  expect(first.backups).toEqual([]);
  expect(first.docker).toContain('compose up -d');
  expect(first.env).toContain(`FACTORY_IMAGE=${IMAGES.FACTORY_IMAGE}`);
});

test('AC-223 渡した入口のパス（BASE_PATH）の api/health と __proxy/health で応答を確かめ、.env にはパスを書き足さない。渡さなければ /factory で確かめる', () => {
  const r = deploy(BASE + OLD, true, { BASE_PATH: '/software_foundry' });
  expect(r.code, r.out).toBe(0);
  expect(r.curl).toContain('http://127.0.0.1:3001/software_foundry/api/health');
  expect(r.curl).toContain('http://127.0.0.1/software_foundry/__proxy/health');
  expect(r.curl).not.toContain('/factory/');
  expect(r.env).not.toContain('BASE_PATH');

  const plain = deploy(BASE, false);
  expect(plain.code, plain.out).toBe(0);
  expect(plain.curl).toContain('http://127.0.0.1:3001/factory/api/health');
  expect(plain.curl).toContain('http://127.0.0.1/factory/__proxy/health');
});
