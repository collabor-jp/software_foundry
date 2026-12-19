import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { deploy, done, driveTo, improve, json, loginPage, publicNameOf, reviewAndTest, TEST_DIR } from './helpers';

// AC-96・AC-117・AC-126 ファクトリーを、レジストリに置いたイメージから Docker Compose のコンテナで動かす（B-027・B-055）
// イメージのビルドに数分かかるので、COMPOSE_TEST=1 のときだけ流す（docs/implementation.md「テストの方針」）
// EC2 と同じ Linux の Docker を、docker:dind のコンテナ（factory-linux）で作り、その中で compose.yaml を動かす。
// Docker Desktop では、プレビューのコンテナを公開する 127.0.0.1 が Mac の側になり、host のネットワークのファクトリーから届かないため
// ECR の代わりに、dind の中でローカルのレジストリ（localhost:5000）を動かす
const PORT = 3101;
const ROOT = path.resolve('.');
const DATA = path.join(TEST_DIR, 'compose');
const HOST = 'factory-linux';
const REGISTRY = 'localhost:5000';
const docker = (...args: string[]) => execFileSync('docker', args, { stdio: 'inherit' });
const inLinux = (script: string, env: Record<string, string> = {}) =>
  docker('exec', '-e', `FACTORY_DATA=${DATA}`, ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), HOST, 'sh', '-ec', script);
const fromLinux = (script: string) => execFileSync('docker', ['exec', HOST, 'sh', '-ec', script], { encoding: 'utf8' }).trim();
const COMPOSE = `docker compose -p factory-test --project-directory ${ROOT} -f $FACTORY_DATA/compose.yaml -f e2e/compose.test.yaml`;
let images: Record<string, string> = {};

test.describe('AC-96・AC-117・AC-126・AC-136 ファクトリーのコンテナ', () => {
  test.skip(!process.env.COMPOSE_TEST, 'COMPOSE_TEST=1 のときだけ流す');
  test.use({ baseURL: `http://localhost:${PORT}/factory/` });
  test.setTimeout(5 * 60_000);

  test.beforeAll(async () => {
    test.setTimeout(30 * 60_000);
    fs.rmSync(DATA, { recursive: true, force: true });
    fs.mkdirSync(DATA, { recursive: true });
    try { execFileSync('docker', ['rm', '-f', HOST], { stdio: 'ignore' }); } catch { /* なければよい */ }
    // イメージは名前付きのボリュームに残し、2 回目からのビルドを速くする。リポジトリは同じパスで入れる（compose.yaml の data/ と同じ理由）
    docker('run', '-d', '--privileged', '--name', HOST, '-v', 'factory-linux-docker:/var/lib/docker', '-v', `${ROOT}:${ROOT}`, '-w', ROOT, '-p', `${PORT}:${PORT}`, 'docker:29-dind');
    inLinux('until docker info >/dev/null 2>&1; do sleep 1; done');
    // 前の回のコンテナを消し、イメージを作ってレジストリに置く（infra/README.md の「2. イメージを作る」の代わり）
    // B-068 前の回のボリューム（レジストリの匿名ボリューム）・アプリのイメージ・レジストリから取ったイメージ（ダイジェストで取るのでタグが残らない）・名前のないイメージを消し、ビルドキャッシュを 10 GB までにする。
    // 消さないと名前付きのボリュームに溜まり、Docker のディスクが満杯になって push が失敗する
    // 公開中のアプリのベースは、複数の OS 向けの node のイメージを写すとダイジェストが変わるので、この Linux 向けの 1 つにして置く
    inLinux(`docker rm -fv $(docker ps -aq) 2>/dev/null || true
      docker volume prune -af >/dev/null
      docker image rm -f $(docker images -q factory-apps) $(docker images -q --filter 'reference=localhost:5000/*') 2>/dev/null || true
      docker image prune -f >/dev/null
      docker builder prune -f --max-used-space 10gb >/dev/null
      docker run -d --name factory-registry -p 127.0.0.1:5000:5000 registry:2 >/dev/null
      docker build -q -f infra/factory.Dockerfile -t ${REGISTRY}/factory:test .
      docker build -q -f infra/sandbox.Dockerfile -t ${REGISTRY}/factory-sandbox:test .
      docker build -q -f infra/proxy.Dockerfile -t ${REGISTRY}/factory-proxy:test .
      docker push -q ${REGISTRY}/factory:test
      docker push -q ${REGISTRY}/factory-sandbox:test
      docker push -q ${REGISTRY}/factory-proxy:test
      echo 'FROM node:22-bookworm-slim' | docker build -q -t ${REGISTRY}/factory-app-base:test -
      docker push -q ${REGISTRY}/factory-app-base:test`);
    const digest = (name: string) => fromLinux(`docker inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' ${REGISTRY}/${name}:test | grep '^${REGISTRY}/${name}@'`);
    images = { FACTORY_IMAGE: digest('factory'), SANDBOX_IMAGE: digest('factory-sandbox'), PROXY_IMAGE: digest('factory-proxy'), APP_BASE_IMAGE: digest('factory-app-base') };
    // サーバーに残っていないイメージを、レジストリから取るところから確かめる
    inLinux(`docker image rm -f ${REGISTRY}/factory:test ${REGISTRY}/factory-sandbox:test ${REGISTRY}/factory-proxy:test ${REGISTRY}/factory-app-base:test node:22-bookworm-slim $FACTORY_IMAGE $SANDBOX_IMAGE $PROXY_IMAGE $APP_BASE_IMAGE >/dev/null`, images);
    // AC-117 外への通信を止める。新しく外へ出る接続は、dind 自身（ファクトリーは host のネットワーク）からも、その中のコンテナからも断る。
    // レジストリは dind の中なので届き、手元のブラウザからの接続（入ってくるもの）は届く
    inLinux(`iptables -I OUTPUT 1 -o eth0 -m conntrack --ctstate NEW -j REJECT
      iptables -I FORWARD 1 -o eth0 -m conntrack --ctstate NEW -j REJECT
      if wget -q -T 5 -O /dev/null https://registry.npmjs.org/; then echo '外への通信が止まっていません'; exit 1; fi`);
    // infra/README.md の「4. ファクトリーを置く」「6. 起動」と同じ手順（compose.yaml はイメージから取り出す）
    inLinux(`docker network inspect factory-sandbox >/dev/null 2>&1 || docker network create factory-sandbox
      docker pull -q $FACTORY_IMAGE >/dev/null
      docker run --rm --entrypoint cat $FACTORY_IMAGE /app/compose.yaml > $FACTORY_DATA/compose.yaml
      C="${COMPOSE}"
      $C --profile pull pull
      $C up -d
      $C exec -T factory npm run seed`, images);
    for (const until = Date.now() + 60_000; ; await new Promise((r) => setTimeout(r, 1000))) {
      // B-056 リバースプロキシを通して、ファクトリーが応答するまで待つ
      try { if ((await fetch(`http://localhost:${PORT}/factory/api/health`)).ok) break; } catch { /* まだ起動していない */ }
      if (Date.now() > until) throw new Error('ファクトリーのコンテナが応答しません');
    }
  });
  test.afterAll(() => {
    try { execFileSync('docker', ['rm', '-f', HOST], { stdio: 'ignore' }); } catch { /* なければよい */ }
  });

  test('AC-96・AC-117 外への通信を止めても、レジストリのイメージを docker compose pull と up -d で起動でき、ログインでき、プレビューで作ったアプリの画面が出る', async ({ page, context }) => {
    await page.addLocatorHandler(page.getByTestId('job-modal').getByRole('button', { name: 'OK' }), (b) => b.click());
    await loginPage(page, 'sato'); // 画面もコンテナから配る
    const api = page.request;
    const id = await driveTo(api, 5);
    await done(api, await api.post(`api/projects/${id}/plan`));
    await done(api, await api.post(`api/projects/${id}/build`)); // AI の作業とプレビューのコンテナを、ホストの Docker で起動する
    await page.goto(`projects/${id}`);
    const [tab] = await Promise.all([context.waitForEvent('page'), page.getByRole('button', { name: 'プレビューを開く ↗' }).click()]);
    await tab.waitForURL(`http://localhost:${PORT}/factory/preview/p${id}/`);
    await expect(tab.getByText('作ったアプリのプレビュー')).toBeVisible();
  });

  test('AC-126・AC-136 リバースプロキシを通した公開中のアプリへの要求に、ファクトリーのクッキーが届かない。ファクトリーを止めても、公開中のアプリと ALB のヘルスチェックは応答する', async ({ page }) => {
    await loginPage(page, 'sato');
    const api = page.request;
    const id = await driveTo(api, 6); // リリースの段階でデプロイする（ベースのイメージも、外に出ずにレジストリから取る）
    const url = `http://localhost:${PORT}/factory/apps/${publicNameOf(id)}/`;
    const echo = await fetch(`${url}echo`, { headers: { cookie: 'factory_session=secret-session; inner=1' } });
    expect(echo.status).toBe(200);
    const body = await echo.text();
    expect(body).toContain('inner=1');
    expect(body).not.toContain('factory_session');
    expect(echo.headers.get('service-worker-allowed')).toBeNull();
    expect(echo.headers.get('clear-site-data')).toBeNull();
    // ファクトリーを止めても応答し、起動し直した後も応答する
    const proxyHealth = `http://localhost:${PORT}/factory/__proxy/health`; // B-059 ALB のヘルスチェック
    expect((await fetch(proxyHealth)).status).toBe(200);
    inLinux(`${COMPOSE} stop factory`, images);
    try {
      expect((await fetch(url)).status).toBe(200);
      expect((await fetch(proxyHealth)).status).toBe(200);
      expect((await fetch(`http://localhost:${PORT}/factory/api/health`)).ok).toBe(false);
    } finally {
      inLinux(`${COMPOSE} start factory`, images);
    }
    await expect.poll(async () => { try { return (await fetch(`http://localhost:${PORT}/factory/api/health`)).status; } catch { return 0; } }, { timeout: 60_000 }).toBe(200);
    expect((await fetch(url)).status).toBe(200);
  });

  test('AC-133 名前を変えてデプロイすると、前の URL を開いた人が新しい URL に転送される', async ({ page }) => {
    await loginPage(page, 'sato');
    const api = page.request;
    const id = await driveTo(api, 6);
    const imp = await improve(api, id, 'B-001');
    await json(await api.post(`api/projects/${id}/improvements/${imp}/next`, { data: { next: 'review' } }));
    await reviewAndTest(api, id, 0, 'release');
    const base = `http://localhost:${PORT}/factory/apps`;
    expect(await (await fetch(`${base}/${publicNameOf(id)}/count`)).text()).toBe('1'); // 前の版でデータを書く
    const newName = `${publicNameOf(id)}-n`;
    await deploy(api, id, { publicName: newName, publicPath: '' });
    expect(await (await fetch(`${base}/${newName}/count`)).text()).toBe('2'); // 前の版のデータが残っている
    for (const [from, to] of [[`/${publicNameOf(id)}/count?a=1`, `/${newName}/count?a=1`], [`/${publicNameOf(id)}`, `/${newName}/`]]) {
      const res = await fetch(`${base}${from}`, { redirect: 'manual' });
      expect(res.status, from).toBe(302);
      const loc = new URL(res.headers.get('location') ?? '', base);
      expect(loc.pathname + loc.search).toBe(`/factory/apps${to}`);
    }
  });
});
