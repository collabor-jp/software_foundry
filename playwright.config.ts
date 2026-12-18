import { defineConfig } from '@playwright/test';

const env = {
  DB_PATH: '../data/test/app.db',
  WORK_DIR: '../data/test',
  AI_PROVIDER: 'fake',
  INFRA_MODE: 'local',
  FAKE_DELAY_MS: '30',
  PREVIEW_IDLE_MINUTES: '0.1', // AC-81 のために、使われないプレビューを 6 秒で止める
};

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  timeout: 60_000,
  globalSetup: './e2e/global-setup.ts',
  use: { baseURL: 'http://localhost:5173/factory/', // B-056 テストの goto と API は、ここからの相対で書く
    browserName: 'chromium', viewport: { width: 1280, height: 900 } },
  // 利用者の環境（パソコンの Google Chrome）と同じブラウザで確かめる
  projects: [{ name: 'chrome', use: { browserName: 'chromium', channel: 'chrome' } }],
  // AC-96（e2e/compose.spec.ts）はコンテナのファクトリーを使うので、開発のサーバーを起動しない（B-027）
  webServer: process.env.COMPOSE_TEST ? [] : [
    { command: 'npm run dev', cwd: './backend', url: 'http://127.0.0.1:3001/factory/api/health', reuseExistingServer: false, env, stdout: 'pipe' },
    { command: 'npm run dev', cwd: './frontend', url: 'http://localhost:5173/factory/', reuseExistingServer: false },
  ],
});
