import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import type { Density, FileKind, ReviewKind, User } from '../../shared/types.js';
import { AI_PROVIDER, MAX_FILE_BYTES } from './config.js';
import * as auth from './auth.js';
import * as auto from './auto.js';
import { AppError, tooLarge, bad } from './errors.js';
import { forgetJobRates } from './db.js';
import { getJob } from './jobs.js';
import { logError } from './log.js';
import { MSG } from './messages.js';
import * as store from './store.js';
import { fakeCalls, fakeOptions } from './ai/fake.js';
import { verifyAll } from './ai/provider.js';

export const api = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_BYTES, files: 20 } });

type Handler = (user: User, req: Request, res: Response) => unknown;
const id = (req: Request, k = 'id') => {
  const n = Number(req.params[k]);
  if (!Number.isInteger(n) || n < 1) throw bad(MSG.E10, [`${k} は 1 以上の整数です`]);
  return n;
};
// 時間がかかる処理は 202 で処理の番号を返す。それ以外は 200 で結果を返す
function h(fn: Handler, opts: { admin?: boolean; allowMustChange?: boolean; status?: number } = {}) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = res.locals.user as User;
      if (!opts.allowMustChange) auth.requirePasswordChanged(user);
      if (opts.admin) auth.requireAdmin(user);
      const out = await fn(user, req, res);
      if (res.headersSent) return;
      if (typeof out === 'number') res.status(202).json({ jobId: out });
      else if (out === undefined) res.status(204).end();
      else res.status(opts.status ?? 200).json(out);
    } catch (e) {
      next(e);
    }
  };
}

// ===== ログイン（FR-01〜FR-04） =====
api.get('/health', (_req, res) => res.json({ ok: true }));
api.post('/auth/login', (req, res, next) => {
  try {
    const { token, me } = auth.login(req.body?.loginId, req.body?.password);
    res.cookie(auth.COOKIE, token, { ...auth.COOKIE_OPTIONS, maxAge: 8 * 3_600_000 });
    res.json(me);
  } catch (e) {
    next(e);
  }
});

if (AI_PROVIDER === 'fake') {
  // テスト用（偽の AI のときだけ）：偽の AI の応答を変え、届いた問い合わせを見る
  api.post('/test/fake', express.json(), (req, res) => { Object.assign(fakeOptions, req.body ?? {}); res.json(fakeOptions); });
  api.get('/test/fake/calls', (_req, res) => res.json(fakeCalls));
  api.delete('/test/fake/calls', (_req, res) => { fakeCalls.length = 0; res.json({ ok: true }); });
  // AC-21 のために、いまのステップに入った時刻を N 分前にずらす
  api.post('/test/shift-step', express.json(), (req, res) => { store.shiftOpenStep(Number(req.body?.projectId), Number(req.body?.minutes)); res.json({ ok: true }); });
  // AC-110・AC-180 のために、その種類の処理の実績を見込みに使わないようにする（規模を 0 にする。B-116）
  api.post('/test/forget-jobs', express.json(), (req, res) => { forgetJobRates(String(req.body?.kind)); res.json({ ok: true }); });
  // AC-77 のために、起動したときと同じ、生成 AI の接続の確かめ直しを動かす
  api.post('/test/verify-all', (_req, res, next) => { verifyAll().then(() => res.json({ ok: true }), next); });
  // B-152 テストのログインで 2 段階認証のコードを作るために、登録済みの利用者の鍵を返す（偽の AI のときだけ）
  api.get('/test/totp-secret', (req, res) => res.json({ secret: store.totpSecretForTest(String(req.query.loginId ?? '')) }));
}

api.use(auth.requireLogin);
api.post('/auth/logout', (req, res) => { auth.logout(auth.tokenOf(req)); res.clearCookie(auth.COOKIE, auth.COOKIE_OPTIONS); res.status(204).end(); });
api.get('/auth/me', h((u, _req, res) => auth.toMe(u, res.locals.totpOk === true), { allowMustChange: true }));
api.get('/auth/totp/setup', h((u) => auth.totpSetup(u), { allowMustChange: true })); // FR-133（B-152）
api.post('/auth/totp', h((u, req) => auth.verifyTotp(u, auth.tokenOf(req), req.body?.code), { allowMustChange: true }));
api.post('/auth/password', h((u, req) => { auth.changePassword(u, req.body?.currentPassword, req.body?.newPassword); }, { allowMustChange: true }));

// ===== プロジェクト =====
api.get('/projects', h((u, req) => store.listProjects(u, req.query.archived === '1')));
api.post('/projects', h((u) => store.createProject(u), { status: 201 }));
api.get('/projects/:id', h((u, req) => store.getProjectView(u, id(req))));
api.patch('/projects/:id', h((u, req) => store.updateNames(u, id(req), req.body?.folder, req.body?.appName, req.body?.auto)));
api.put('/projects/:id/ai-model', h((u, req) => store.setAiModel(u, id(req), req.body?.model ?? null))); // FR-128（B-174）
api.put('/projects/:id/features', h((u, req) => store.setAppFeatures(u, id(req), req.body?.features))); // FR-130（B-181）
// FR-141 作ったアプリの生成 AI の接続（B-194）
api.get('/projects/:id/app-ai', h((user, req) => store.getAppAi(user, id(req))));
api.put('/projects/:id/app-ai', h((user, req) => store.setAppAi(user, id(req), req.body)));
api.put('/projects/:id/files/:fileId/note', h((u, req) => store.setFileNote(u, id(req), id(req, 'fileId'), req.body?.note))); // FR-129（B-177）
api.post('/projects/:id/files', (req, res, next) => {
  upload.array('files')(req, res, (err: unknown) => {
    if (err) {
      next((err as { code?: string }).code === 'LIMIT_FILE_SIZE' ? tooLarge(MSG.E12) : bad(MSG.E10, [(err as Error).message]));
      return;
    }
    next();
  });
}, h((u, req) => store.addFiles(u, id(req), req.body?.kind as FileKind, (req.files as Express.Multer.File[]) ?? []), { status: 201 }));
api.put('/projects/:id/stage/current', h((u, req) => store.setStep1Position(u, id(req), req.body?.index)));
api.post('/projects/:id/check', h((u, req) => store.check(u, id(req))));
api.post('/projects/:id/advance', h((u, req) => auto.advance(u, id(req))));
api.post('/projects/:id/auto/stop', h((u, req) => auto.stop(u, id(req)))); // FR-114（B-058）
api.post('/projects/:id/intro', h((u, req) => store.markIntro(u, id(req))));
api.post('/projects/:id/stage', h((u, req) => store.stage(u, id(req), req.body?.next)));
api.get('/jobs/:jobId', h((u, req) => {
  const j = getJob(id(req, 'jobId'));
  if (!j) throw new AppError(404, MSG.E06);
  store.getProjectView(u, j.projectId); // 見られるプロジェクトの処理だけ
  return j;
}));
api.post('/projects/:id/archive', h((u, req) => { store.archiveProject(u, id(req)); }));
api.post('/projects/:id/restore', h((u, req) => store.restoreProject(u, id(req))));
api.delete('/projects/:id', h((u, req) => store.deleteProject(u, id(req), req.body?.password)));
api.get('/projects/:id/jobs', h((u, req) => store.jobList(u, id(req))));
api.get('/projects/:id/jobs/:jobId/events', h((u, req) => store.jobEvents(u, id(req), id(req, 'jobId'))));
api.get('/projects/:id/app-logs', h((u, req) => store.appLogView(u, id(req))));
// FR-124 リポジトリのファイル（B-130）。中身はいつも octet-stream で返し、AI が作った HTML をソフトウェアファウンドリのオリジンで開かせない（B-056）
const sendFile = (res: Response, f: { name: string; body: Buffer }, attachment: boolean, type = 'application/octet-stream') => {
  res.setHeader('Content-Type', type);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', 'sandbox');
  res.setHeader('Content-Disposition', `${attachment ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(f.name)}`);
  res.send(f.body);
};
api.get('/projects/:id/repo/files', h((u, req) => store.repoFileList(u, id(req))));
api.get('/projects/:id/repo/file', h((u, req, res) => { sendFile(res, store.repoFileContent(u, id(req), req.query.path), false); })); // B-175 1 つずつのダウンロードはなくした（中身を画面に出すだけ）
api.get('/projects/:id/repo/archive', h((u, req, res) => { sendFile(res, store.repoArchive(u, id(req)), true, 'application/zip'); }));
api.get('/projects/:id/history', h((u, req) => store.historyList(u, id(req))));
api.post('/projects/:id/history/:historyId/restore', h((u, req) => store.restore(u, id(req), id(req, 'historyId'), req.body?.password)));

// ===== 2. 企画インタビュー =====
api.get('/projects/:id/interview', h((u, req) => store.interview(u, id(req))));
api.post('/projects/:id/interview/density', h((u, req) => store.setDensity(u, id(req), (req.body?.density ?? null) as Density | null)));
api.post('/projects/:id/interview/questions/refine', h((u, req) => store.refineQuestions(u, id(req), req.body?.text))); // FR-139（B-004）
api.post('/projects/:id/interview/start', h((u, req) => store.startInterview(u, id(req))));
api.post('/projects/:id/interview/answers', h((u, req) => auto.answered(id(req), store.answer(u, id(req), Number(req.body?.questionId), req.body ?? {}))));
api.post('/projects/:id/interview/finish', h((u, req) => store.finishInterview(u, id(req)))); // B-129
api.post('/projects/:id/interview/planning-docs', h((u, req) => store.makePlanningDocs(u, id(req))));

// ===== 3. プロトタイピング =====
api.put('/projects/:id/design-system', h((u, req) => store.chooseDesignSystem(u, id(req), req.body?.designSystem ?? null))); // B-131
api.post('/projects/:id/prototype', h((u, req) => store.createPrototype(u, id(req))));
api.post('/projects/:id/prototype/next', h((u, req) => store.toPrototypeFix(u, id(req))));
api.post('/projects/:id/prototype/fixes', h((u, req) => store.fixPrototype(u, id(req), req.body?.text)));
api.get('/projects/:id/prototype/check', h((u, req) => store.checkPrototype(u, id(req)))); // FR-43（B-169）
api.post('/projects/:id/prototype/opened', h((u, req) => store.openPrototype(u, id(req))));
api.post('/projects/:id/prototype/design-system', h((u, req) => store.changeDesignSystem(u, id(req), req.body?.designSystem)));

// ===== 4. 要件定義・設計と 5. の実装計画 =====
api.post('/projects/:id/specs', h((u, req) => store.generateSpecs(u, id(req))));
api.post('/projects/:id/specs/questions/refine', h((u, req) => store.refineSpecsQuestions(u, id(req), req.body?.text))); // FR-139（B-004）
api.post('/projects/:id/specs/start', h((u, req) => store.startSpecsInterview(u, id(req)))); // FR-51（B-183）
api.get('/projects/:id/specs/questions', h((u, req) => store.specsInterview(u, id(req))));
api.post('/projects/:id/specs/answers', h((u, req) => auto.answered(id(req), store.answerSpecs(u, id(req), Number(req.body?.questionId), req.body ?? {}))));
const kindOf = (req: Request): ReviewKind => {
  const k = req.params.kind;
  if (k !== 'specs' && k !== 'plan') throw new AppError(404, MSG.E06);
  return k;
};
api.get('/projects/:id/reviews/:kind', h((u, req) => store.reviewItems(u, id(req), kindOf(req))));
// `/reviews/:kind/:index` より先に置く（index に current が当たらないように）
api.put('/projects/:id/reviews/specs/current', h((u, req) => store.setSpecsPosition(u, id(req), req.body?.index)));
api.put('/projects/:id/reviews/:kind/:index', h((u, req) => store.saveFull(u, id(req), kindOf(req), Number(req.params.index), req.body?.full)));
api.post('/projects/:id/reviews/specs/:index/proposals', h((u, req) => store.propose(u, id(req), Number(req.params.index), req.body?.text)));
api.post('/projects/:id/reviews/specs/:index/proposals/:proposalId/apply', h((u, req) => store.applyProposal(u, id(req), Number(req.params.index), id(req, 'proposalId'))));
api.post('/projects/:id/reviews/plan/:index/fixes', h((u, req) => store.fixPlanItem(u, id(req), Number(req.params.index), req.body?.text)));

// ===== 5. アプリ作成・レビュー・テスト・リリース =====
api.post('/projects/:id/plan', h((u, req) => store.makePlan(u, id(req))));
api.post('/projects/:id/plan/approve', h((u, req) => store.approvePlan(u, id(req)))); // B-135
api.post('/projects/:id/build', h((u, req) => store.build(u, id(req))));
api.post('/projects/:id/preview/opened', h((u, req) => store.openPreview(u, id(req))));
api.post('/projects/:id/preview/fixes', h((u, req) => store.fixPreview(u, id(req), req.body?.text)));
api.post('/projects/:id/review/skip', h((u, req) => store.skipReview(u, id(req))));
api.post('/projects/:id/review', h((u, req) => store.startReview(u, id(req), req.body ?? {})));
api.post('/projects/:id/tests/run', h((u, req) => store.runTests(u, id(req))));
// BR-38 テストケースの一覧（B-090）
api.get('/projects/:id/test-cases', h((u, req) => store.testCases(u, id(req))));
api.get('/projects/:id/test-results', h((u, req) => store.testResultsOf(u, id(req)))); // B-103
api.get('/projects/:id/traceability', h((u, req) => store.traceabilityOf(u, id(req)))); // B-103
api.get('/projects/:id/findings', h((u, req) => store.findingsOf(u, id(req))));
api.post('/projects/:id/findings/apply', h((u, req) => store.applyFindings(u, id(req), req.body?.kind, req.body?.actions)));
api.get('/projects/:id/releases', h((u, req) => store.releasesOf(u, id(req))));
api.post('/projects/:id/releases', h((u, req) => store.createRelease(u, id(req), req.body ?? {})));
api.put('/projects/:id/release-checks', h((u, req) => store.setReleaseAcks(u, id(req), req.body ?? {}))); // BR-42（B-138）
api.post('/projects/:id/releases/skip', h((u, req) => store.skipRelease(u, id(req))));
api.post('/projects/:id/releases/:releaseId/opened', h((u, req) => store.markOpened(u, id(req), id(req, 'releaseId')))); // BR-15
api.put('/projects/:id/releases/:releaseId/check', h((u, req) => store.checkRelease(u, id(req), id(req, 'releaseId'), req.body ?? {})));

// ===== 6. アプリ改善 =====
api.get('/projects/:id/backlog', h((u, req) => store.backlogOf(u, id(req))));
api.post('/projects/:id/backlog', h((u, req) => store.addBacklogItem(u, id(req), req.body?.text), { status: 201 }));
api.post('/projects/:id/improvements', h((u, req) => store.startImprovement(u, id(req), req.body?.backlogNo)));
api.post('/projects/:id/improvements/design-system', h((u, req) => store.improveDesignSystem(u, id(req), req.body?.designSystem))); // FR-46（B-134）
api.post('/projects/:id/improvements/:impId/plan', h((u, req) => store.planImprovement(u, id(req), id(req, 'impId')))); // FR-131（B-182）
api.put('/projects/:id/improvements/:impId/plan', h((u, req) => store.saveImprovementPlan(u, id(req), id(req, 'impId'), req.body?.full)));
api.post('/projects/:id/improvements/:impId/plan/fixes', h((u, req) => store.fixImprovementPlan(u, id(req), id(req, 'impId'), req.body?.text)));
api.post('/projects/:id/improvements/:impId/approve', h((u, req) => store.approveImprovement(u, id(req), id(req, 'impId'))));
api.put('/projects/:id/improvements/:impId/check', h((u, req) => store.checkImprovement(u, id(req), id(req, 'impId'), !!req.body?.checked)));
api.post('/projects/:id/improvements/:impId/next', h((u, req) => store.nextImprovement(u, id(req), id(req, 'impId'), req.body?.next)));

// ===== システム管理（BR-20 管理者だけ） =====
api.get('/admin/usage', h((_u, req) => store.usage(req.query.from, req.query.to), { admin: true })); // FR-140 期間（B-009）
api.get('/admin/usage.csv', h((_u, req, res) => {
  const { fileName, body } = store.usageCsv(req.query.from, req.query.to);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.send(body);
}, { admin: true })); // FR-140（B-009）
api.get('/admin/console', h((_u, req) => store.consoleOf(Number(req.query.after ?? 0) || 0), { admin: true })); // FR-10
api.get('/admin/ai-settings', h(() => store.aiSettings(), { admin: true }));
// B-170 名前を付けた接続を作る・直す・確かめる・使う・削除する（BR-26・BR-33）
api.post('/admin/ai-settings', h((u, req) => store.saveAiSetting(u, null, req.body ?? {}), { admin: true, status: 201 }));
api.post('/admin/ai-settings/test', h((u, req) => store.testAiSetting(u, req.body ?? {}), { admin: true }));
api.put('/admin/ai-settings/:id', h((u, req) => store.saveAiSetting(u, req.params.id, req.body ?? {}), { admin: true }));
api.post('/admin/ai-settings/:id/test', h((u, req) => store.verifyAiSetting(u, req.params.id, req.body?.password), { admin: true }));
api.post('/admin/ai-settings/:id/activate', h((u, req) => store.activateAiSetting(u, req.params.id, req.body?.password), { admin: true })); // FR-121（B-109）
api.delete('/admin/ai-settings/:id', h((u, req) => store.deleteAiSetting(u, req.params.id, req.body?.password), { admin: true })); // FR-08
api.get('/admin/proxy', h(() => store.proxySetting(), { admin: true })); // FR-126（B-162）
api.put('/admin/proxy', h((u, req) => store.saveProxySetting(u, req.body ?? {}), { admin: true }));
api.get('/admin/github', h(() => store.githubSetting(), { admin: true })); // FR-127（B-167）
api.put('/admin/github', h((u, req) => store.saveGithubSetting(u, req.body ?? {}), { admin: true }));
api.post('/admin/github/test', h((u, req) => store.testGithubSetting(u, req.body ?? {}), { admin: true }));
api.get('/admin/users', h(() => store.users(), { admin: true }));
api.post('/admin/users', h((u, req) => store.createUser(u, req.body ?? {}), { admin: true, status: 201 }));
api.post('/admin/users/:id/totp-reset', h((u, req) => store.resetUserTotp(u, id(req), req.body?.password), { admin: true })); // FR-134（B-152）
api.patch('/admin/users/:id', h((u, req) => store.updateUser(u, id(req), req.body ?? {}), { admin: true })); // FR-135・FR-137（B-002）
api.post('/admin/users/:id/password-reset', h((u, req) => store.reissuePassword(u, id(req), req.body?.password), { admin: true })); // FR-136（B-002）
api.post('/admin/users/:id/transfer', h((u, req) => store.transferProjects(u, id(req), req.body ?? {}), { admin: true })); // FR-138（B-002）
// FR-110 アプリのパス（B-039）

api.use((_req, res) => res.status(404).json({ error: MSG.E06 }));

// エラーは { error, details } の形で返す。予期しないエラーは中身を返さず、ログに種類だけを出す
api.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof AppError) {
    res.status(err.status).json({ error: err.message, details: err.details, field: err.field });
    return;
  }
  if ((err as { type?: string }).type === 'entity.too.large') { res.status(413).json({ error: MSG.E12 }); return; }
  if ((err as { type?: string }).type === 'entity.parse.failed') { res.status(400).json({ error: MSG.E10 }); return; }
  logError(`${req.method} ${req.path}`, err);
  res.status(500).json({ error: MSG.E09 });
});
