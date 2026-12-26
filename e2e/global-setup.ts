import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { NODE, TSX_CLI, namesOf, slotOf } from './ports';
import { cleanupTestDocker } from './cleanup';

// テストの初めに、組ごとの一時のデータベース（data/test/app.db・data/test-w{i}/app.db）にサンプルデータを入れ直す。data/app.db とサンプルは変えない
// B-187 組の数は playwright.config.ts が TEST_WORKERS に入れる。組ごとに並べて入れる
export default async function globalSetup(): Promise<void> {
  // 前のテストが途中で止められて、終わりの片付けが流れなかったときのため（B-104）
  cleanupTestDocker();
  const slots = Array.from({ length: Math.max(1, Number(process.env.TEST_WORKERS) || 1) }, (_, i) => i);
  await Promise.all(slots.map((i) => promisify(execFile)(NODE, [TSX_CLI, 'src/seed.ts'], {
    cwd: path.resolve('backend'),
    env: { ...process.env, DB_PATH: path.join(slotOf(i).DIR, 'app.db'), WORK_DIR: slotOf(i).DIR, AI_PROVIDER: 'fake', INFRA_MODE: 'local', ...namesOf(i), SEED_AI: path.resolve('e2e/seed-ai.json') },
  })));
}
