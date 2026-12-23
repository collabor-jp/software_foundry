import { execFileSync } from 'node:child_process';
import { CONTAINER_PREFIX } from './ports';

// B-104 テストのソフトウェアファウンドリが作ったコンテナとイメージを消す（テストの初めと終わり。docs/implementation.md「テストの方針」）
// factory-test で始まるものをまとめては消さない。Compose のテストのコンテナ（factory-test-*-1）も同じ頭のため
const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const lines = (out: string) => out.split('\n').filter(Boolean);

// prefix はテスト（AC-166）で、ほかのテストのコンテナを消さないように変える
export function cleanupTestDocker(prefix = CONTAINER_PREFIX): void {
  try {
    const ids = ['app', 'preview', 'ai'].flatMap((kind) => lines(docker('ps', '-aq', '--filter', `name=^/${prefix}-${kind}-`)));
    if (ids.length) docker('rm', '-f', ...ids);
    // ID ではなく名前で消す（タグを外す）。同じ中身にほかの名前が付いていても、そちらは残すため
    const images = lines(docker('images', '--format', '{{.Repository}}:{{.Tag}}', `${prefix}-apps`));
    if (images.length) docker('rmi', ...images);
  } catch (e) {
    console.warn(`テストのコンテナとイメージを片付けられませんでした: ${String((e as Error).message).split('\n')[0]}`);
  }
}
