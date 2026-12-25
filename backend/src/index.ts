import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import { AI_PROVIDER, BACKUP_DAYS, BACKUP_DIR, BASE_PATH, HOST, INFRA_MODE, PORT, RELEASE_BUCKET } from './config.js';
import { backupTo, deleteExpiredSessions } from './db.js';
import { nowIso, today } from './dates.js';
import { failRunningJobs } from './jobs.js';
import { stopRunningAutos } from './auto.js';
import { log, logError, withProject } from './log.js';
import { previewRelay, servePreview, startPreviewSweeper } from './preview.js';
import { api } from './routes.js';
import { uploadBackup } from './aws.js';
import { dropAppSetting, verifyAll } from './ai/provider.js';
import { startRelay } from './ai/relay.js';
import { stopAllAiInSandbox } from './workspace.js';
import { applyGithub } from './store.js';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  // B-056 同じホスト名のほかのページの枠の中に、ソフトウェアファウンドリを出させない
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
  next();
});
// FR-10 受けた API を記録する（進み具合の取得とコンソール自身は、成功したときは出さない）
// B-139 プロジェクトの API は、その処理の中で記録した行にプロジェクトを付ける
app.use((req, res, next) => {
  const started = Date.now();
  const m = /^\/api\/projects\/(\d+)(\/|$)/.exec(req.originalUrl.slice(BASE_PATH.length));
  const projectId = m ? Number(m[1]) : null;
  res.on('finish', () => {
    const quiet = req.method === 'GET' && req.originalUrl.startsWith(`${BASE_PATH}/api/`) && /^\/(jobs\/|admin\/console)/.test(req.originalUrl.slice(BASE_PATH.length + 4));
    if (quiet && res.statusCode < 400) return;
    log(`${req.method} ${req.originalUrl.split('?')[0]} → ${res.statusCode} (${Date.now() - started}ms)`, 'http', projectId);
  });
  if (projectId) withProject(projectId, next);
  else next();
});
// B-026 プレビューへの接続は、作ったアプリのコンテナへ中継する（本文を読む前に）
app.use(previewRelay);
app.use(express.json({ limit: '1mb' }));
// B-056 画面・API・プロトタイプは、社内の ALB で割り当てられたパス（BASE_PATH）の下で出す
const base = express.Router();
base.use('/api', api);
base.get('/preview/:id/:kind', servePreview);
base.get('/preview/:id/:kind/', servePreview);

// ビルドした画面（frontend/dist）があれば、同じサーバから返す（AWS の環境とソフトウェアファウンドリのコンテナ。B-027）
const dist = path.resolve('../frontend/dist');
if (fs.existsSync(dist)) {
  base.use(express.static(dist));
  base.get(/^(?!\/api|\/preview).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}
// 末尾の / なしは / 付きに移す（ALB のルールは /factory と /factory/* の両方。Express の get は両方に当たるので、ここで見分ける）
app.use((req, res, next) => {
  const u = req.originalUrl;
  if (u === BASE_PATH || u.startsWith(`${BASE_PATH}?`)) { res.redirect(301, `${BASE_PATH}/${u.slice(BASE_PATH.length)}`); return; }
  next();
});
app.use(BASE_PATH, base);

failRunningJobs();
stopRunningAutos();
startPreviewSweeper();
// B-063 本物の AI は隔離のコンテナで動かす。前に動いていた AI のコンテナを止め、API キーを付ける中継を起動する
if (AI_PROVIDER === 'real') {
  try { stopAllAiInSandbox(); startRelay(); } catch (e) { logError('AI の中継の起動', e); }
}
// FR-09 起動したときに、生成 AI の接続を確かめ直す
void dropAppSetting().then(verifyAll).catch((e) => logError('生成 AI の接続の確かめ', e));
// FR-127 GitHub の設定を作業場所に渡し、宛先に残ったトークンを消す（B-167・B-157）
void applyGithub().catch((e) => logError('GitHub の設定の読み込み', e));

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
