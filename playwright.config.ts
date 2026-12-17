import { defineConfig } from '@playwright/test';

const env = {
  DB_PATH: '../data/test/app.db',
  WORK_DIR: '../data/test',
  AI_PROVIDER: 'fake',
  INFRA_MODE: 'local',
  FAKE_DELAY_MS: '30',
};

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  timeout: 60_000,
  globalSetup: './e2e/global-setup.ts',
  use: { baseURL: 'http://localhost:5173', browserName: 'chromium', viewport: { width: 1280, height: 900 } },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  webServer: [
    { command: 'npm run dev', cwd: './backend', url: 'http://127.0.0.1:3001/api/health', reuseExistingServer: false, env, stdout: 'pipe' },
    { command: 'npm run dev', cwd: './frontend', url: 'http://localhost:5173', reuseExistingServer: false },
  ],
});
