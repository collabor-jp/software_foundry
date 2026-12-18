import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { done, driveTo, json, loginPage, TEST_DIR } from './helpers';

// AC-96 ファクトリーを Docker Compose のコンテナで動かす（B-027）
// イメージのビルドに数分かかるので、COMPOSE_TEST=1 のときだけ流す（docs/implementation.md「テストの方針」）
// EC2 と同じ Linux の Docker を、docker:dind のコンテナ（factory-linux）で作り、その中で compose.yaml を動かす。
// Docker Desktop では、プレビューのコンテナを公開する 127.0.0.1 が Mac の側になり、host のネットワークのファクトリーから届かないため
const PORT = 3101;
const ROOT = path.resolve('.');
const DATA = path.join(TEST_DIR, 'compose');
const HOST = 'factory-linux';
const docker = (...args: string[]) => execFileSync('docker', args, { stdio: 'inherit' });
const inLinux = (script: string) => docker('exec', '-e', `FACTORY_DATA=${DATA}`, HOST, 'sh', '-ec', script);

test.describe('AC-96 ファクトリーのコンテナ', () => {
  test.skip(!process.env.COMPOSE_TEST, 'COMPOSE_TEST=1 のときだけ流す');
  test.use({ baseURL: `http://localhost:${PORT}` });
  test.setTimeout(5 * 60_000);

  test.beforeAll(async () => {
    test.setTimeout(30 * 60_000);
    fs.rmSync(DATA, { recursive: true, force: true });
    fs.mkdirSync(DATA, { recursive: true });
    try { execFileSync('docker', ['rm', '-f', HOST], { stdio: 'ignore' }); } catch { /* なければよい */ }
    // イメージは名前付きのボリュームに残し、2 回目からのビルドを速くする。リポジトリは同じパスで入れる（compose.yaml の data/ と同じ理由）
    docker('run', '-d', '--privileged', '--name', HOST, '-v', 'factory-linux-docker:/var/lib/docker', '-v', `${ROOT}:${ROOT}`, '-w', ROOT, '-p', `${PORT}:${PORT}`, 'docker:29-dind');
    inLinux('until docker info >/dev/null 2>&1; do sleep 1; done');
    // infra/README.md の「2. ファクトリーを置く」「4. 起動」と同じ手順
    inLinux(`docker build -q -f infra/sandbox.Dockerfile -t factory-sandbox .
      docker network inspect factory-sandbox >/dev/null 2>&1 || docker network create factory-sandbox
      C="docker compose -p factory-test -f compose.yaml -f e2e/compose.test.yaml"
      $C up -d --build
      $C exec -T factory npm run seed`);
    for (const until = Date.now() + 60_000; ; await new Promise((r) => setTimeout(r, 1000))) {
      try { if ((await fetch(`http://localhost:${PORT}/api/health`)).ok) break; } catch { /* まだ起動していない */ }
      if (Date.now() > until) throw new Error('ファクトリーのコンテナが応答しません');
    }
  });
  test.afterAll(() => {
    try { execFileSync('docker', ['rm', '-f', HOST], { stdio: 'ignore' }); } catch { /* なければよい */ }
  });

  test('AC-96 docker compose up -d --build でファクトリーが起動し、ログインでき、プレビューで作ったアプリの画面が出る', async ({ page, context }) => {
    await page.addLocatorHandler(page.getByTestId('job-modal').getByRole('button', { name: 'OK' }), (b) => b.click());
    await loginPage(page, 'sato'); // 画面もコンテナから配る
    const api = page.request;
    const id = await driveTo(api, 5);
    await done(api, await api.post(`/api/projects/${id}/plan`));
    for (let i = 0; i < 3; i++) await json(await api.put(`/api/projects/${id}/reviews/plan/${i}/check`, { data: { checked: true } }));
    await done(api, await api.post(`/api/projects/${id}/build`)); // AI の作業とプレビューのコンテナを、ホストの Docker で起動する
    await page.goto(`/projects/${id}`);
    const [tab] = await Promise.all([context.waitForEvent('page'), page.getByRole('button', { name: 'プレビューを開く ↗' }).click()]);
    await tab.waitForURL(new RegExp(`\\.preview\\.localhost:${PORT}/$`));
    await expect(tab.getByText('作ったアプリのプレビュー')).toBeVisible();
  });
});
