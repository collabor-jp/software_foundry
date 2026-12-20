import { cleanupTestDocker } from './cleanup';

// テストの終わりに、テストのファクトリーが作ったコンテナとイメージを消す（B-104）
export default function globalTeardown(): void {
  cleanupTestDocker();
}
