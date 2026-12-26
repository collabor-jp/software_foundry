import { execFileSync } from 'node:child_process';

// B-104 テストのソフトウェアファウンドリが作ったコンテナとイメージを消す（テストの初めと終わり。docs/implementation.md「テストの方針」）
// factory-test で始まるものをまとめては消さない。Compose のテストのコンテナ（factory-test-*-1）も同じ頭のため
// B-187 prefix を渡さなければ、すべての組（factory-test と factory-test-w{i}）のものを消す
const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const lines = (out: string) => out.split('\n').filter(Boolean);
const ALL = 'factory-test(-w[0-9]+)?';
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// prefix はテスト（AC-166）で、ほかのテストのコンテナを消さないように変える
export function cleanupTestDocker(prefix?: string): void {
  try {
    const p = prefix === undefined ? ALL : esc(prefix);
    const ids = ['app', 'preview', 'ai'].flatMap((kind) => lines(docker('ps', '-aq', '--filter', `name=^/${p}-${kind}-`)));
    if (ids.length) docker('rm', '-f', ...new Set(ids));
    // ID ではなく名前で消す（タグを外す）。同じ中身にほかの名前が付いていても、そちらは残すため
    const re = new RegExp(`^${p}-apps:`);
    const images = lines(docker('images', '--format', '{{.Repository}}:{{.Tag}}')).filter((n) => re.test(n));
    if (images.length) docker('rmi', ...images);
  } catch (e) {
    console.warn(`テストのコンテナとイメージを片付けられませんでした: ${String((e as Error).message).split('\n')[0]}`);
  }
}
