import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { TEST_NAMES } from './ports';

// テストの初めに、一時のデータベース（data/test/app.db）にサンプルデータを入れ直す。data/app.db とサンプルは変えない
export default function globalSetup(): void {
  execFileSync('npx', ['tsx', 'src/seed.ts'], {
    cwd: path.resolve('backend'),
    env: { ...process.env, DB_PATH: '../data/test/app.db', WORK_DIR: '../data/test', AI_PROVIDER: 'fake', INFRA_MODE: 'local', ...TEST_NAMES, SEED_AI: path.resolve('e2e/seed-ai.json') },
    stdio: 'inherit',
  });
}
