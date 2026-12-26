import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from '@playwright/test';
import { AI_RELAY_PORT, BACKEND_PORT, FRONTEND_PORT, TEST_NAMES } from './e2e/ports';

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

const env = {
  DB_PATH: '../data/test/app.db',
  WORK_DIR: '../data/test',
  AI_PROVIDER: 'fake',
  INFRA_MODE: 'local',
  FAKE_DELAY_MS: '30',
  PREVIEW_IDLE_MINUTES: '0.1', // AC-81 のために、使われないプレビューを 6 秒で止める
  // B-077 開発中のファクトリーと重ならない番号と名前で動かす（e2e/ports.ts）
  PORT: String(BACKEND_PORT),
  AI_RELAY_PORT: String(AI_RELAY_PORT),
  ...TEST_NAMES,
};

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  timeout: 60_000,
  // B-106 画面への出力のほかに、npm run trace が読む JUnit XML を書く
  reporter: [['list'], ['junit', { outputFile: 'test-results/junit.xml' }]],
  globalSetup: './e2e/global-setup.ts',
  globalTeardown: './e2e/global-teardown.ts', // B-104 テストのコンテナとイメージを片付ける
  use: { baseURL: `http://localhost:${FRONTEND_PORT}/factory/`, // B-056 テストの goto と API は、ここからの相対で書く
    browserName: 'chromium', viewport: { width: 1280, height: 900 }, ...(proxy ? { proxy } : {}) },
  projects: [{ name: 'chrome', use: { browserName: 'chromium', ...(hasChrome ? { channel: 'chrome' } : {}) } }],
  // AC-96（e2e/compose.spec.ts）はコンテナのファクトリーを使うので、開発のサーバーを起動しない（B-027）
  webServer: process.env.COMPOSE_TEST ? [] : [
    { command: 'npm run dev', cwd: './backend', url: `http://127.0.0.1:${BACKEND_PORT}/factory/api/health`, reuseExistingServer: false, env, stdout: 'pipe' },
    { command: 'npm run dev', cwd: './frontend', url: `http://localhost:${FRONTEND_PORT}/factory/`, reuseExistingServer: false,
      env: { PORT: String(FRONTEND_PORT), BACKEND_PORT: String(BACKEND_PORT) } },
  ],
});
