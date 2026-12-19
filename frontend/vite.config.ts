import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// B-056 社内の ALB で割り当てられたパス（バックエンドの BASE_PATH と同じ値）の下で画面を出す
const base = `${(process.env.BASE_PATH ?? '/factory').replace(/\/$/, '')}/`;

// B-077 待ち受けの番号と転送先のバックエンドの番号（テストは 15173・13001）
const port = Number(process.env.PORT ?? 5173);
const backend = `http://127.0.0.1:${process.env.BACKEND_PORT ?? 3001}`;

export default defineConfig({
  base,
  // B-077 Vite は同じキャッシュのフォルダで 2 つ目の dev サーバーを起動しないので、開発（5173）と別の番号ではフォルダを分ける
  cacheDir: port === 5173 ? 'node_modules/.vite' : `node_modules/.vite-${port}`,
  plugins: [react(), tailwindcss()],
  server: {
    port,
    strictPort: true,
    proxy: { [`${base}api`]: backend, [`${base}preview`]: backend },
  },
});
