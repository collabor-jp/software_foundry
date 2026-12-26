import path from 'node:path';

// B-077 テストのソフトウェアファウンドリは、開発のポートに 10000 を足した番号と、コンテナ・イメージの名前の頭 factory-test で動かす。
// 開発中のソフトウェアファウンドリを止めずにテストを流すため（docs/implementation.md「テストの方針」）
// B-187 並列に流すときは、ワーカー i（Playwright の TEST_PARALLEL_INDEX）ごとに 1 組ずつ立て、i ≥ 1 は番号と名前をずらす
export function slotOf(i: number) {
  return {
    BACKEND_PORT: 13001 + 100 * i,
    AI_RELAY_PORT: 13002 + 100 * i,
    FRONTEND_PORT: 15173 + 100 * i,
    APP_PORT_BASE: i === 0 ? 14000 : 20000 + 1000 * i,
    CONTAINER_PREFIX: i === 0 ? 'factory-test' : `factory-test-w${i}`,
    DIR: path.resolve(i === 0 ? 'data/test' : `data/test-w${i}`),
  };
}
// このワーカーの組（設定とグローバルの準備では 0）
export const SLOT = Number(process.env.TEST_PARALLEL_INDEX ?? 0);
export const { BACKEND_PORT, AI_RELAY_PORT, FRONTEND_PORT, APP_PORT_BASE, CONTAINER_PREFIX } = slotOf(SLOT);
// テストの中で別に起動するバックエンドのポートを、ワーカーの番号でずらす（並んで流れても重ならないように）
export const extraPort = (port: number) => port + 1000 * SLOT;
// テストの中で別に起動するバックエンドにも渡す（渡さないと、起動の片付けで開発中のソフトウェアファウンドリのコンテナを消す）
export const namesOf = (i: number) => ({ CONTAINER_PREFIX: slotOf(i).CONTAINER_PREFIX, APP_PORT_BASE: String(slotOf(i).APP_PORT_BASE) });
export const TEST_NAMES = namesOf(SLOT);
// B-160 テストの中で backend の TypeScript を動かすときは、npx を通さず node で tsx を動かす（Windows では npx が npx.cmd で、execFileSync('npx') が ENOENT になるため）
export const NODE = process.execPath;
export const TSX_CLI = `${process.cwd()}/backend/node_modules/tsx/dist/cli.mjs`;
