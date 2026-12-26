import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { defineConfig } from '@playwright/test';
import { FRONTEND_PORT, namesOf, slotOf } from './e2e/ports';

// B-187 並列の数は TEST_WORKERS で切り替える。既定は 4（利用者が決めた）。CPU やメモリの少ない PC では、Docker の CPU の数と、メモリを 1 組 1.25 GB として収まる数（PC の CPU も超えない）がそれより少なければ、そちらにする。
// 2026-12-26 に 8 コア・Docker 8 CPU 8 GB で測ると、4 並列 349 秒・6 並列 299 秒・8 並列 345 秒だった。
// 最初に読んだプロセスで決めて環境変数に入れ、ワーカー（設定を読み直す）も同じ数を使う
if (!process.env.TEST_WORKERS) {
  let n = Math.min(4, Math.max(1, Math.floor(os.cpus().length / 2)));
  try {
    const [cpus, mem] = execFileSync('docker', ['info', '--format', '{{.NCPU}} {{.MemTotal}}'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split(' ').map(Number);
    n = Math.min(4, os.cpus().length, cpus, Math.floor(mem / 1.25 / 2 ** 30));
  } catch { /* Docker がなければ、PC の CPU の半分 */ }
  process.env.TEST_WORKERS = String(Math.max(1, n));
}
const WORKERS = Math.max(1, Number(process.env.TEST_WORKERS) || 1);

// B-160 社内のプロキシの下（HTTP_PROXY があり NO_PROXY がない PC）でも、起動の確認とテストの API がプロキシに行かないようにする
process.env.NO_PROXY = [...(process.env.NO_PROXY ?? '').split(',').filter(Boolean), 'localhost', '127.0.0.1'].join(',');
process.env.no_proxy = process.env.NO_PROXY;
// B-160 プロキシがあれば、ブラウザにも渡す（画面が読む Google Fonts に届かず、ページの読み込みが終わらないため）。localhost は通さない
const proxyUrl = process.env.HTTPS_PROXY ?? process.env.https_proxy ?? process.env.HTTP_PROXY ?? process.env.http_proxy;
const proxy = proxyUrl ? (() => {
  const u = new URL(proxyUrl);
  return { server: `${u.protocol}//${u.host}`, bypass: 'localhost,127.0.0.1',
    ...(u.username ? { username: decodeURIComponent(u.username), password: decodeURIComponent(u.password) } : {}) };
})() : undefined;
// 利用者の環境（パソコンの Google Chrome）と同じブラウザで確かめる。B-160 Chrome が入っていなければ、Playwright の Chromium で流す
const CHROME = process.platform === 'win32'
  ? [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean).map((d) => path.join(d as string, 'Google/Chrome/Application/chrome.exe'))
  : process.platform === 'darwin' ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'] : ['/opt/google/chrome/chrome', '/usr/bin/google-chrome'];
const hasChrome = CHROME.some((f) => fs.existsSync(f));
if (!hasChrome) console.log('Google Chrome が見つからないので、Playwright の Chromium で流します（npx playwright install chromium が要ります）');

// B-187 組 i のバックエンドの環境。B-077 開発中のファクトリーと重ならない番号と名前で動かす（e2e/ports.ts）
const envOf = (i: number) => {
  const s = slotOf(i);
  return {
    DB_PATH: path.join(s.DIR, 'app.db'),
    WORK_DIR: s.DIR,
    AI_PROVIDER: 'fake',
    INFRA_MODE: 'local',
    FAKE_DELAY_MS: '5',
    PREVIEW_IDLE_MINUTES: '0.1', // AC-81 のために、使われないプレビューを 6 秒で止める
    PORT: String(s.BACKEND_PORT),
    AI_RELAY_PORT: String(s.AI_RELAY_PORT),
    ...namesOf(i),
  };
};
const slots = Array.from({ length: WORKERS }, (_, i) => i);

export default defineConfig({
  testDir: './e2e',
  workers: WORKERS,
  fullyParallel: true, // B-187 同じファイルの中のテストも、空いているワーカーに配る
  timeout: 60_000,
  // B-106 画面への出力のほかに、npm run trace が読む JUnit XML を書く
  reporter: [['list'], ['junit', { outputFile: 'test-results/junit.xml' }]],
  globalSetup: './e2e/global-setup.ts',
  globalTeardown: './e2e/global-teardown.ts', // B-104 テストのコンテナとイメージを片付ける
  use: { baseURL: `http://localhost:${FRONTEND_PORT}/factory/`, // B-056 テストの goto と API は、ここからの相対で書く
    browserName: 'chromium', viewport: { width: 1280, height: 900 }, ...(proxy ? { proxy } : {}) },
  // B-187 負荷に弱いテスト（名前に @solo）は、並列の分が終わった後に 1 本ずつ流す。dependencies だと、並列の分に失敗があると飛ばされるので teardown にする
  projects: [
    { name: 'chrome', grepInvert: /@solo/, teardown: 'solo', use: { browserName: 'chromium', ...(hasChrome ? { channel: 'chrome' } : {}) } },
    { name: 'solo', grep: /@solo/, workers: 1, use: { browserName: 'chromium', ...(hasChrome ? { channel: 'chrome' } : {}) } },
  ],
  // AC-96（e2e/compose.spec.ts）はコンテナのファクトリーを使うので、開発のサーバーを起動しない（B-027）
  webServer: process.env.COMPOSE_TEST ? [] : slots.flatMap((i) => [
    { command: 'npm run dev', cwd: './backend', url: `http://127.0.0.1:${slotOf(i).BACKEND_PORT}/factory/api/health`, reuseExistingServer: false, env: envOf(i), stdout: 'pipe' as const },
    { command: 'npm run dev', cwd: './frontend', url: `http://localhost:${slotOf(i).FRONTEND_PORT}/factory/`, reuseExistingServer: false,
      env: { PORT: String(slotOf(i).FRONTEND_PORT), BACKEND_PORT: String(slotOf(i).BACKEND_PORT) } },
  ]),
});
