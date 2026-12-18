import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// B-056 社内の ALB で割り当てられたパス（バックエンドの BASE_PATH と同じ値）の下で画面を出す
const base = `${(process.env.BASE_PATH ?? '/factory').replace(/\/$/, '')}/`;

export default defineConfig({
  base,
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: { [`${base}api`]: 'http://127.0.0.1:3001', [`${base}preview`]: 'http://127.0.0.1:3001' },
  },
});
