// FR-134 利用者の 2 段階認証を初期化する（管理者が 1 人だけで、その人のスマートフォンをなくしたとき。BR-45。B-152）
// 使い方: npm run reset-2fa -- ログインID
import { DB_PATH } from './config.js';
import { findOne } from './db.js';
import { resetTotp } from './auth.js';

const loginId = process.argv[2] ?? '';
const user = findOne<{ id: number }>('users', { loginId });
if (!user) {
  console.error(`ログイン ID ${loginId || '（空）'} の利用者がいないので、何も変えませんでした: ${DB_PATH}`);
  console.error('使い方: npm run reset-2fa -- ログインID');
  process.exit(1);
}
resetTotp(user.id);
console.log(`${loginId} の 2 段階認証を初期化しました。次のログインで、認証アプリに登録し直してもらいます`);
