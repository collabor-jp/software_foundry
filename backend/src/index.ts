import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import { BACKUP_DAYS, BACKUP_DIR, HOST, INFRA_MODE, PORT, RELEASE_BUCKET } from './config.js';
import { backupTo, deleteExpiredSessions } from './db.js';
import { nowIso, today } from './dates.js';
import { failRunningJobs } from './jobs.js';
import { log, logError } from './log.js';
import { previewHost, servePreview, startPreviewSweeper } from './preview.js';
import { api } from './routes.js';
import { uploadBackup } from './aws.js';
import { dropAppSetting, verifyAll } from './ai/provider.js';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});
// FR-10 受けた API を記録する（進み具合の取得とコンソール自身は、成功したときは出さない）
app.use((req, res, next) => {
  const started = Date.now();
  res.on('finish', () => {
    const quiet = req.method === 'GET' && /^\/api\/(jobs\/|admin\/console)/.test(req.originalUrl);
    if (quiet && res.statusCode < 400) return;
    log(`${req.method} ${req.originalUrl.split('?')[0]} → ${res.statusCode} (${Date.now() - started}ms)`, 'http');
  });
  next();
});
// B-026 プレビューのドメインへの接続は、作ったアプリのコンテナへ中継する（本文を読む前に）
app.use(previewHost);
app.use(express.json({ limit: '1mb' }));
app.use('/api', api);
app.get('/preview/:id/:kind', servePreview);
app.get('/preview/:id/:kind/', servePreview);

// ビルドした画面（frontend/dist）があれば、同じサーバーから返す（AWS の環境とファクトリーのコンテナ。B-027）
const dist = path.resolve('../frontend/dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^(?!\/api|\/preview).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

failRunningJobs();
startPreviewSweeper();
// FR-09 起動したときに、生成 AI の接続を確かめ直す
void dropAppSetting().then(verifyAll).catch((e) => logError('生成 AI の接続の確かめ', e));

// 1 日に 1 回、期限が切れたログインを消し、データベースのバックアップを作る（docs/design-data-model.md）
async function daily(): Promise<void> {
  deleteExpiredSessions(nowIso());
  if (INFRA_MODE !== 'aws') return;
  const file = path.join(BACKUP_DIR, `app-${today()}.db`);
  await backupTo(file);
  await uploadBackup(file, RELEASE_BUCKET);
  for (const f of fs.readdirSync(BACKUP_DIR)) {
    if (fs.statSync(path.join(BACKUP_DIR, f)).mtimeMs < Date.now() - BACKUP_DAYS * 86_400_000) fs.rmSync(path.join(BACKUP_DIR, f));
  }
}
setInterval(() => { daily().catch((e) => logError('バックアップ', e)); }, 86_400_000).unref();

app.listen(PORT, HOST, () => log(`factory backend http://${HOST}:${PORT}`));

process.on('unhandledRejection', (e) => logError('処理されなかった誤り', e));
