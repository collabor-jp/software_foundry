import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import type { HistoryView, InterviewView, ProjectView } from '../shared/types';
import { PASSWORD, done, driveTo, json, login, project, publicNameOf } from './helpers';

// 自動モード（FR-113・FR-114・BR-36。B-058）

type Status = ProjectView['autoStatus'];
const INPUTS = { density: 'min' }; // 事前設定（B-097）

// 1. まで進め、自動モードと事前設定を保存する
async function autoProject(api: APIRequestContext, inputs?: Record<string, string>): Promise<number> {
  const id = await driveTo(api, 1);
  const p = await project(api, id);
  await json(await api.patch(`api/projects/${id}`, { data: { folder: p.folder, appName: p.appName, auto: { mode: true, inputs: inputs ?? INPUTS } } }));
  return id;
}
// 1. をチェックし、段階「事前設定」まで移って終え、自動モードを始める（B-076）
async function startAuto(api: APIRequestContext, id: number): Promise<void> {
  await done(api, await api.post(`api/projects/${id}/check`));
  await json(await api.put(`api/projects/${id}/stage/current`, { data: { index: 4 } }));
  await json(await api.post(`api/projects/${id}/advance`));
}
async function untilAuto(api: APIRequestContext, id: number, ...statuses: Status[]): Promise<ProjectView> {
  for (const until = Date.now() + 240_000; Date.now() < until;) {
    const p = await project(api, id);
    if (statuses.includes(p.autoStatus)) return p;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`自動モードが ${statuses.join('・')} になりませんでした`);
}
async function answerAll(api: APIRequestContext, id: number, scene: 'interview' | 'specs'): Promise<void> {
  const iv = await json<InterviewView>(await api.get(`api/projects/${id}/${scene === 'interview' ? 'interview' : 'specs/questions'}`));
  for (const q of iv.questions.filter((x) => x.answer === null)) {
    const res = await api.post(`api/projects/${id}/${scene === 'interview' ? 'interview' : 'specs'}/answers`, { data: { questionId: q.id, choices: [q.options[0]], free: '' } });
    expect([200, 202]).toContain(res.status());
  }
}
const fake = async (api: APIRequestContext, data: Record<string, unknown>) => json(await api.post('api/test/fake', { data }));

test.describe('自動モード', () => {
  test.afterEach(async () => {
    const api = await login('sato');
    await fake(api, { specsQuestions: 0, failingAfterFix: 0, fail: null, delayMs: 0, reviewLeft: [] });
  });

  test('AC-139 自動モードでは段階「事前設定」に密度だけが出る。誤りは「次のステップへ進む →」で断られ、直すと通る。手動では段階「事前設定」は出ない', async () => {
    const api = await login('sato');
    const id = await autoProject(api, { density: 'bad' });
    const p = await project(api, id);
    // 事前設定はチェックでは確かめない（B-076）
    await done(api, await api.post(`api/projects/${id}/check`));
    const last = await json<ProjectView>(await api.put(`api/projects/${id}/stage/current`, { data: { index: 4 } }));
    expect(last.stageNames).toEqual(['プロジェクト名・アプリ名', 'アプリ原案・業務データ', '汎用的な機能', '実行モード', '事前設定']); // B-181
    expect(last.canAdvance).toBe(true);
    const ng = await api.post(`api/projects/${id}/advance`);
    expect(ng.status()).toBe(422);
    expect(await ng.json()).toMatchObject({ error: '自動モードの事前設定を正しく入れてください', details: ['密度を選んでください'] });
    expect((await project(api, id)).step).toBe(1);
    // 手動に戻すと、段階「事前設定」はなくなり、「実行モード」で進める
    const manual = await json<ProjectView>(await api.patch(`api/projects/${id}`, { data: { folder: p.folder, appName: p.appName, auto: { mode: false, inputs: null } } }));
    expect(manual.stageNames).toEqual(['プロジェクト名・アプリ名', 'アプリ原案・業務データ', '汎用的な機能', '実行モード']);
    expect([manual.stage, manual.checked, manual.canAdvance]).toEqual([3, true, true]);
    // 自動モードで直した値なら通る
    await json(await api.patch(`api/projects/${id}`, { data: { folder: p.folder, appName: p.appName, auto: { mode: true, inputs: INPUTS } } }));
    await json(await api.put(`api/projects/${id}/stage/current`, { data: { index: 4 } }));
    expect((await json<ProjectView>(await api.post(`api/projects/${id}/advance`))).step).toBe(2);
    await api.post(`api/projects/${id}/auto/stop`);
  });

  test('AC-140 質問に答えるほかは、デプロイして URL が出るまで自動で進む（画面）', async ({ page }) => {
    test.setTimeout(300_000);
    await page.addLocatorHandler(page.getByTestId('job-modal').getByRole('button', { name: 'OK' }), (b) => b.click());
    await page.addLocatorHandler(page.getByTestId('intro').getByRole('button', { name: '始める' }), (b) => b.click());
    const api = await loginAs(page);
    await fake(api, { specsQuestions: 1 });
    const id = await driveTo(api, 1);
    await page.goto(`projects/${id}`);
    // 段階「アプリ原案・業務データ」でチェックし、「実行モード」で自動モードを選んで、「事前設定」で密度を選ぶ（FR-113。B-076・B-097）
    await page.getByRole('button', { name: '内容をチェックする ✓' }).click();
    await expect(page.getByRole('button', { name: '次へ', exact: true })).toBeEnabled({ timeout: 20_000 });
    await page.getByRole('button', { name: '次へ', exact: true }).click();
    await page.getByRole('button', { name: '次へ', exact: true }).click(); // 段階「汎用的な機能」は選ばずに進む（B-181）
    await page.getByRole('radio', { name: '自動モード' }).check();
    await expect.poll(async () => (await project(api, id)).autoMode).toBe(true);
    await page.getByRole('button', { name: '次へ', exact: true }).click();
    const inputs = page.getByTestId('auto-inputs');
    await expect(inputs.getByRole('combobox')).toHaveCount(1); // 事前設定は密度だけ（B-097）
    await expect(page.getByLabel('公開する URL の名前')).toHaveCount(0);
    await page.getByLabel('密度').selectOption('min');
    await expect.poll(async () => (await project(api, id)).autoInputs?.density).toBe('min');
    await expect(page.getByRole('button', { name: '次のステップへ進む →' })).toBeEnabled();
    await page.getByRole('button', { name: '次のステップへ進む →' }).click();
    // 2. の 1 問目まで自動で進む（密度の選択と質問の一覧は飛ばす）
    await expect(page.getByTestId('auto-modal')).toBeVisible();
    const q = page.getByTestId('question');
    await expect(q).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('auto-notice')).toContainText('質問に答えると、自動で続きます');
    for (let i = 0; i < 3; i++) {
      await q.getByRole('button').first().click();
      await page.getByTestId('action-bar').getByRole('button', { name: '次へ' }).click();
    }
    // 4. の要件・設計に関するインタビューの質問まで自動で進む（「インタビューを始める」も押す。B-183）
    await expect(page.getByTestId('auto-modal')).toBeVisible();
    await expect(page.getByTestId('phase')).toBeVisible({ timeout: 120_000 });
    await q.getByRole('button').first().click();
    await page.getByTestId('action-bar').getByRole('button', { name: '要件定義書・設計書の作成' }).click(); // 最後の質問（B-146）
    // 5. のリリースの段階で、デプロイして公開した URL が出るまで自動で進む
    await expect(page.getByTestId('public-url')).toBeVisible({ timeout: 240_000 });
    await expect(page.getByTestId('auto-modal')).toHaveCount(0);
    await expect(page.getByTestId('auto-notice')).toContainText('デプロイしました');
    const v = await project(api, id);
    expect([v.step, v.stage, v.autoStatus]).toEqual([5, 6, 'done']);
    expect(v.currentRelease?.checked).toBe(false); // BR-15 確かめてリリースするのは人
    // 履歴には、手で進めたときと同じ行が残る
    const texts = (await json<HistoryView[]>(await api.get(`api/projects/${id}/history`))).map((h) => h.text);
    for (const t of ['密度「最小」を選びました', 'プロトタイプの版 1（Human Interface Guidelines）', '要件定義書・設計書を作りました', '実装計画を立てました', '初版を作りました', '段階「レビュー」に進みました', 'v1.0.0 をデプロイしました']) {
      expect(texts.some((x) => x.startsWith(t)), t).toBe(true);
    }
  });

  test('AC-141 通らない受け入れ条件が残ると、デプロイの前で止まる', async () => {
    test.setTimeout(300_000);
    const api = await login('sato');
    await fake(api, { failingAfterFix: 1 });
    const id = await autoProject(api);
    await startAuto(api, id);
    await untilAuto(api, id, 'waiting');
    await answerAll(api, id, 'interview');
    const p = await untilAuto(api, id, 'stopped', 'done');
    expect(p.autoStatus).toBe('stopped');
    expect(p.autoReason).toContain('通らない受け入れ条件が残っています');
    expect([p.step, p.stage, p.failingAcceptance]).toEqual([5, 6, 1]); // B-135 5. の段階「リリース」は 6
    expect(p.currentRelease).toBeNull();
    expect(p.publishUrl).toContain(`/factory/apps/${publicNameOf(id)}/`); // BR-34 ソフトウェアファウンドリが決めた URL（B-097）
    // 手で「デプロイする」を押すとデプロイでき、✓ を付けるまでリリースできない（BR-13）
    await json(await api.put(`api/projects/${id}/release-checks`, { data: { reviewAck: true, testAck: true } })); // BR-42 手でデプロイするときは確かめる
    await done(api, await api.post(`api/projects/${id}/releases`));
    const rel = (await project(api, id)).currentRelease;
    expect(rel?.imageTag).toBeTruthy();
    await json(await api.post(`api/projects/${id}/releases/${rel?.id}/opened`));
    await json(await api.put(`api/projects/${id}/releases/${rel?.id}/check`, { data: { checked: true } }));
    expect((await api.post(`api/projects/${id}/advance`)).status()).toBe(422);
  });

  test('AC-172 修正ともう一度のレビューを 3 回繰り返しても指摘が残ると、レビューの段階で止まり、手で選べる', async () => {
    test.setTimeout(300_000);
    const api = await login('sato');
    await fake(api, { reviewLeft: ['SR-1'] });
    const id = await autoProject(api);
    await startAuto(api, id);
    await untilAuto(api, id, 'waiting');
    await answerAll(api, id, 'interview');
    const p = await untilAuto(api, id, 'stopped', 'done');
    expect(p.autoStatus).toBe('stopped');
    expect(p.autoReason).toBe('レビューの指摘を 3 回直しても残っています。表を確かめて「修正する」か「次へ」を押してください');
    expect([p.step, p.stage, p.reviewFixes, p.reviewDone]).toEqual([5, 4, 3, true]);
    // 手で「次へ」を選べる（BR-41）
    await json(await api.post(`api/projects/${id}/stage`, { data: { next: 'test' } }));
    expect((await project(api, id)).reviewLeft.map((f) => f.code)).toEqual(['SR-1']);
  });

  test('AC-142 止めると、いまの処理が終わった後に止まり、手で続けられる', async () => {
    const api = await login('sato');
    const admin = await login('yamamoto');
    await fake(api, { delayMs: 1500 });
    const id = await autoProject(api);
    await startAuto(api, id);
    const running = await project(api, id);
    expect(running.autoStatus).toBe('running');
    expect(running.runningJobId).not.toBeNull();
    expect((await admin.post(`api/projects/${id}/auto/stop`)).status()).toBe(403); // BR-02
    const stopping = await json<ProjectView>(await api.post(`api/projects/${id}/auto/stop`));
    expect(stopping.autoStatus).toBe('stopping');
    const p = await untilAuto(api, id, 'stopped');
    expect(p.autoReason).toBe('止めるように頼まれました');
    expect(p.runningJobId).toBeNull();
    expect([p.step, p.stage]).toEqual([2, 1]); // 質問を作った後、次の操作（質問を開始する）はしない
    expect((await api.post(`api/projects/${id}/auto/stop`)).status()).toBe(422);
    // 手で続けられ、自動では進まない
    await json(await api.post(`api/projects/${id}/interview/start`));
    await answerAll(api, id, 'interview');
    await new Promise((r) => setTimeout(r, 6000));
    const after = await project(api, id);
    expect([after.step, after.autoStatus]).toEqual([2, 'stopped']);
  });

  test('AC-143 途中で AI の処理が失敗すると止まり、理由が出て、手で続けられる', async ({ page }) => {
    await page.addLocatorHandler(page.getByTestId('intro').getByRole('button', { name: '始める' }), (b) => b.click());
    const api = await loginAs(page);
    await fake(api, { fail: 'prototype' });
    const id = await autoProject(api);
    await startAuto(api, id);
    await untilAuto(api, id, 'waiting');
    await answerAll(api, id, 'interview');
    const p = await untilAuto(api, id, 'stopped');
    expect(p.autoReason).toContain('AI の処理が途中で止まりました');
    expect([p.step, p.stage, p.protoVersion]).toEqual([3, 1, 0]); // デザインシステムは選んで、プロトタイプの作成で止まる（B-131）
    await page.goto(`projects/${id}`);
    await expect(page.getByTestId('auto-notice')).toContainText('自動モードを止めました（AI の処理が途中で止まりました');
    await expect(page.getByTestId('auto-modal')).toHaveCount(0);
    await fake(api, { fail: null });
    await done(api, await api.post(`api/projects/${id}/prototype`));
    expect((await project(api, id)).protoVersion).toBe(1);
  });
});

// 画面と同じブラウザのログインで API を呼ぶ
async function loginAs(page: Page): Promise<APIRequestContext> {
  const res = await page.request.post('api/auth/login', { data: { loginId: 'sato', password: PASSWORD } });
  expect(res.status()).toBe(200);
  return page.request;
}
