// FR-102 利用者のいないデータベースに、最初の管理者を 1 人作る（AWS の環境はサンプルデータを入れずに使い始めるため。BR-29）
// 使い方: npm run create-admin -- ログインID 氏名
import { DB_PATH } from './config.js';
import { find } from './db.js';
import { createUser } from './store.js';

const [loginId, ...names] = process.argv.slice(2);
if (find('users', {}).length) {
  console.error(`利用者がすでにいるので、何も足しませんでした: ${DB_PATH}`);
  process.exit(1);
}
try {
  const { temporaryPassword } = createUser({ loginId: loginId ?? '', name: names.join(' '), role: 'admin' });
  console.log(`管理者 ${loginId} を作りました。仮のパスワード（この 1 回だけ出します）: ${temporaryPassword}`);
} catch (e) {
  const err = e as { message?: string; details?: string[] };
  console.error(`作れませんでした: ${err.message ?? ''} ${(err.details ?? []).join('・')}`);
  console.error('使い方: npm run create-admin -- ログインID 氏名');
  process.exit(1);
}
