// B-077 テストのソフトウェアファウンドリは、開発のポートに 10000 を足した番号と、コンテナ・イメージの名前の頭 factory-test で動かす。
// 開発中のソフトウェアファウンドリを止めずにテストを流すため（docs/implementation.md「テストの方針」）
export const BACKEND_PORT = 13001;
export const FRONTEND_PORT = 15173;
export const AI_RELAY_PORT = 13002;
export const APP_PORT_BASE = 14000;
export const CONTAINER_PREFIX = 'factory-test';
// テストの中で別に起動するバックエンドにも渡す（渡さないと、起動の片付けで開発中のソフトウェアファウンドリのコンテナを消す）
export const TEST_NAMES = { CONTAINER_PREFIX, APP_PORT_BASE: String(APP_PORT_BASE) };
// B-160 テストの中で backend の TypeScript を動かすときは、npx を通さず node で tsx を動かす（Windows では npx が npx.cmd で、execFileSync('npx') が ENOENT になるため）
export const NODE = process.execPath;
export const TSX_CLI = `${process.cwd()}/backend/node_modules/tsx/dist/cli.mjs`;
