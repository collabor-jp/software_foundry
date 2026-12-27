import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { expect, request, test, type APIRequestContext } from '@playwright/test';
import type { AiSettingView, ConsoleLine, AppLogView, BacklogView, FindingView, HistoryView, InterviewView, JobView, ProjectCard, ProjectView, ReleaseView, ReviewItemView, TestCaseView, TestResultView, TraceRow, UsageView, UserCreated, UserView, Me } from '../shared/types';
import { BACKEND_PORT, NODE, TEST_NAMES, TSX_CLI, extraPort } from './ports';
import { cleanupTestDocker } from './cleanup';
import { appPort, BASE, PASSWORD, TEST_DIR, signIn, secretOf, totp, makeXlsx, deploy, done, driveTo, improve, json, login, project, publicNameOf, release, reviewAndTest, sample, upload, uniq, waitJob , saveAi, SAMPLE_AI, aiByName, breakAiKey, toCheckStage, toLastStage1, makePrototype, makePlanningDocs, pickImprovement } from './helpers';

const remote = (folder: string) => path.join(TEST_DIR, 'remotes', `${folder}.git`);
const git = (dir: string, args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });

test('AC-01 いまのステップが 3. のとき、2. の操作は 422 で断られ、データは変わらない', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 3);
  const before = await json<InterviewView>(await api.get(`api/projects/${id}/interview`));
  const res = await api.post(`api/projects/${id}/interview/answers`, { data: { questionId: before.questions[0].id, choices: [], free: '別の答え' } });
  expect(res.status()).toBe(422);
  const res2 = await api.post(`api/projects/${id}/interview/density`, { data: { density: 'full' } });
  expect(res2.status()).toBe(422);
  expect(await json<InterviewView>(await api.get(`api/projects/${id}/interview`))).toEqual(before);
  expect((await project(api, id)).step).toBe(3);
});

test('AC-02 管理者はほかの人のプロジェクトを読めるが変えられない（403）。ほかの業務担当者は 404', async () => {
  const sato = await login('sato');
  const id = await driveTo(sato, 1);
  const admin = await login('yamamoto');
  const v = await json<ProjectView>(await admin.get(`api/projects/${id}`));
  expect(v.readOnly).toBe(true);
  expect(v.files.length).toBe(3);
  for (const res of [
    await admin.patch(`api/projects/${id}`, { data: { folder: 'x', appName: 'y' } }),
    await admin.post(`api/projects/${id}/check`),
    await admin.post(`api/projects/${id}/advance`),
    await upload(admin, id, 'data', [sample('備品台帳.csv')]),
    await admin.post(`api/projects/${id}/history/1/restore`),
  ]) expect(res.status()).toBe(403);
  const tanaka = await login('tanaka');
  expect((await tanaka.get(`api/projects/${id}`)).status()).toBe(404);
  expect((await tanaka.patch(`api/projects/${id}`, { data: { folder: 'x', appName: 'y' } })).status()).toBe(404);
});

test('AC-06 4. で 2 つ目の段階（データモデル設計書）にいるときに進むと 422。最後の段階「テスト項目」に進むと通る', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 4);
  await done(api, await api.post(`api/projects/${id}/specs`));
  const v = await json<ProjectView>(await api.put(`api/projects/${id}/reviews/specs/current`, { data: { index: 1 } }));
  expect([v.canAdvance, v.stageNames[3], v.stageShown]).toEqual([false, 'データモデル設計書', 3]); // B-183 先頭は分析とインタビューの 2 つ。B-184
  expect((await api.post(`api/projects/${id}/advance`)).status()).toBe(422);
  expect((await project(api, id)).step).toBe(4);
  expect((await api.put(`api/projects/${id}/reviews/specs/current`, { data: { index: 3 } })).status()).toBe(400); // 段階は 3 つ
  expect((await json<ProjectView>(await api.put(`api/projects/${id}/reviews/specs/current`, { data: { index: 2 } }))).canAdvance).toBe(true);
  await json(await api.post(`api/projects/${id}/advance`));
  expect((await project(api, id)).step).toBe(5);
});

test('AC-147 1. の段階「プロジェクト名・アプリ名」でチェックと進むを送ると 422。段階「アプリ原案・業務データ」でチェックが通り、段階「実行モード」で進める。チェックの前に「実行モード」へは移れない', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 1);
  const first = await json<ProjectView>(await api.put(`api/projects/${id}/stage/current`, { data: { index: 0 } }));
  expect(first.stage).toBe(0);
  expect(first.stageNames).toEqual(['プロジェクト名・アプリ名', 'アプリ原案・業務データ', '汎用的な機能', '実行モード']); // B-181
  expect((await api.post(`api/projects/${id}/check`)).status()).toBe(422);
  expect((await api.post(`api/projects/${id}/advance`)).status()).toBe(422);
  expect((await api.put(`api/projects/${id}/stage/current`, { data: { index: 4 } })).status()).toBe(400); // 「事前設定」は自動モードのときだけ
  await toCheckStage(api, id);
  // BR-05 チェックの前に「実行モード」へは移れない（B-076）
  const early = await api.put(`api/projects/${id}/stage/current`, { data: { index: 2 } });
  expect(early.status()).toBe(422);
  expect((await early.json()).details).toEqual(['「内容をチェックする ✓」を済ませてください']);
  await done(api, await api.post(`api/projects/${id}/check`));
  expect((await project(api, id)).canAdvance).toBe(false); // 進めるのは最後の段階「実行モード」だけ
  expect((await json<ProjectView>(await api.put(`api/projects/${id}/stage/current`, { data: { index: 2 } }))).canAdvance).toBe(false); // 「汎用的な機能」（B-181）
  expect((await json<ProjectView>(await api.put(`api/projects/${id}/stage/current`, { data: { index: 3 } }))).canAdvance).toBe(true);
  // BR-05 チェックの後でも、前の段階に戻ると進めない
  expect((await json<ProjectView>(await api.put(`api/projects/${id}/stage/current`, { data: { index: 1 } }))).canAdvance).toBe(false);
  expect((await json<ProjectView>(await api.put(`api/projects/${id}/stage/current`, { data: { index: 3 } }))).canAdvance).toBe(true);
  await json(await api.post(`api/projects/${id}/advance`));
  expect((await project(api, id)).step).toBe(2);
  // 1. のほかのステップでは段階を移せない
  expect((await api.put(`api/projects/${id}/stage/current`, { data: { index: 0 } })).status()).toBe(422);
});

test('AC-07 直接修正と提案の反映は通り、それぞれ履歴に残る', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 4);
  await done(api, await api.post(`api/projects/${id}/specs`));
  const history = async () => (await json<{ text: string }[]>(await api.get(`api/projects/${id}/history`)))[0].text;
  const fr = (await json<ReviewItemView[]>(await api.get(`api/projects/${id}/reviews/specs`))).find((x) => x.title === '機能要件')!.idx; // B-184 見出しごとのタブ
  const saved = await json<ReviewItemView>(await api.put(`api/projects/${id}/reviews/specs/${fr}`, { data: { full: '## 1.6. 機能要件\n\n直した' } }));
  expect(saved.full).toContain('直した');
  expect(await history()).toBe('機能要件を直しました（直接編集）');
  const job = await done(api, await api.post(`api/projects/${id}/reviews/specs/${fr}/proposals`, { data: { text: '返却の延長も入れる' } }));
  const proposal = job.result?.proposal as { id: number; changes: unknown[] };
  expect(proposal.changes.length).toBeGreaterThan(0);
  const item = await json<ReviewItemView>(await api.post(`api/projects/${id}/reviews/specs/${fr}/proposals/${proposal.id}/apply`));
  expect(item.full).toContain('返却の延長も入れる');
  expect(await history()).toBe('機能要件を直しました（生成AIで編集: 返却の延長も入れる）');
});

test('AC-54 実装計画ができる前に「この実装計画で作る」を送ると 422', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 5);
  expect((await api.post(`api/projects/${id}/build`)).status()).toBe(422);
});

test('AC-08 プレビューを開くまで修正へ、直した後もう一度開くまでレビューへは 422', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 5);
  await done(api, await api.post(`api/projects/${id}/plan`));
  await json(await api.post(`api/projects/${id}/plan/approve`)); // B-135
  await done(api, await api.post(`api/projects/${id}/build`));
  expect((await api.post(`api/projects/${id}/stage`, { data: { next: 'fix' } })).status()).toBe(422);
  expect((await api.post(`api/projects/${id}/stage`, { data: { next: 'review' } })).status()).toBe(422); // 動作確認から修正を飛ばせない
  await json(await api.post(`api/projects/${id}/preview/opened`));
  expect((await json<ProjectView>(await api.post(`api/projects/${id}/stage`, { data: { next: 'fix' } }))).stage).toBe(3);
  await done(api, await api.post(`api/projects/${id}/preview/fixes`, { data: { text: '並べ替える' } }));
  expect((await api.post(`api/projects/${id}/stage`, { data: { next: 'review' } })).status()).toBe(422);
  await json(await api.post(`api/projects/${id}/preview/opened`));
  expect((await json<ProjectView>(await api.post(`api/projects/${id}/stage`, { data: { next: 'review' } }))).stage).toBe(4);
});

test('AC-09 レビューを終えずにテストへ進むと 422。テストを選ぶ・作る API はない', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 'review');
  expect((await api.post(`api/projects/${id}/stage`, { data: { next: 'test' } })).status()).toBe(422);
  await done(api, await api.post(`api/projects/${id}/review`));
  expect((await api.post(`api/projects/${id}/stage`, { data: { next: 'test' } })).status()).toBe(422);
  await done(api, await api.post(`api/projects/${id}/findings/apply`, { data: { kind: 'review', actions: [] } }));
  await json(await api.post(`api/projects/${id}/stage`, { data: { next: 'test' } }));
  expect((await api.post(`api/projects/${id}/tests`, { data: { tests: ['スモークテスト'], limited: false } })).status()).toBe(404); // B-121
});

test('AC-10 通らない受け入れ条件は対処を変えられない。「修正しない」はバックログに B 番号付きで足される', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 'test');
  await done(api, await api.post(`api/projects/${id}/tests/run`));
  const f = await json<FindingView[]>(await api.get(`api/projects/${id}/findings`));
  const acc = f.find((x) => x.kind === 'test' && x.isAcceptance) as FindingView;
  const ut = f.find((x) => x.kind === 'test' && x.code === 'ST-1') as FindingView;
  expect(acc.editable).toBe(false);
  expect((await api.post(`api/projects/${id}/findings/apply`, { data: { kind: 'test', actions: [{ id: acc.id, action: 'skip' }] } })).status()).toBe(422);
  const before = await json<BacklogView>(await api.get(`api/projects/${id}/backlog`));
  await done(api, await api.post(`api/projects/${id}/findings/apply`, { data: { kind: 'test', actions: [{ id: ut.id, action: 'skip' }] } }));
  const after = await json<BacklogView>(await api.get(`api/projects/${id}/backlog`));
  expect(after.items.length).toBe(before.items.length + 1);
  const added = after.items[after.items.length - 1];
  expect(added.no).toMatch(/^B-\d{3}$/);
  expect(added.text).toContain('ST-1');
  const done2 = await json<FindingView[]>(await api.get(`api/projects/${id}/findings`));
  expect(done2.find((x) => x.id === ut.id)?.backlogNo).toBe(added.no);
});

// ===== B-101 修正の後のもう一度のレビュー（BR-41） =====
const reviewRows = async (api: Awaited<ReturnType<typeof login>>, id: number) => (await json<FindingView[]>(await api.get(`api/projects/${id}/findings`))).filter((x) => x.kind === 'review');
async function fixWithLeft(api: Awaited<ReturnType<typeof login>>, id: number, left: string[], actions: { id: number; action: string }[] = []) {
  await json(await api.post('api/test/fake', { data: { reviewLeft: left } }));
  try {
    await done(api, await api.post(`api/projects/${id}/findings/apply`, { data: { kind: 'review', actions } }));
  } finally {
    await json(await api.post('api/test/fake', { data: { reviewLeft: [] } }));
  }
}

test('AC-169 修正の後にもう一度レビューし、前の回の結果はもう一度のレビューで決まる。残れば「修正する」「次へ」の両方', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 'review');
  await done(api, await api.post(`api/projects/${id}/review`));
  const first = await reviewRows(api, id);
  expect(first.map((f) => f.code)).toEqual(['SR-1', 'CR-2', 'CR-5']);
  expect((await project(api, id)).reviewDone).toBe(false);
  // SR-1 が残り、CR-5 は「修正しない」
  await api.delete('api/test/fake/calls');
  await fixWithLeft(api, id, ['SR-1'], [{ id: first.find((f) => f.code === 'CR-5')!.id, action: 'skip' }]);
  const calls = (await (await api.get('api/test/fake/calls')).json()) as { kind: string; prompt: string }[];
  expect(calls.map((c) => c.kind)).toEqual(['fix', 'review']); // 1 つの処理の中で、直してからもう一度レビューする
  expect(calls[1].prompt).toContain('"previous":[{"code":"SR-1"');
  const second = await reviewRows(api, id);
  // B-133 前の回の指摘の結果も同じ表に残り、残った SR-1 だけ対処を選べる
  expect(second.map((f) => [f.code, f.text, f.result, f.editable, f.firstRound])).toEqual([
    ['SR-1', '取り込むファイルの大きさに上限がない', null, true, 1],
    ['CR-2', '同じ日付の計算が 2 か所にある', '修正済み', false, 1],
    ['CR-5', '一覧を担当者で並べ替えたい', '修正しない（B-005）', false, 1],
  ]);
  expect(second[0].round).toBeGreaterThan(first[0].round);
  const p = await project(api, id);
  expect(p.reviewPrevious).toEqual({ round: 2, total: 3, fixed: 1, left: 1, skipped: 1, added: 0 }); // 修正した AI の申告ではなく、もう一度のレビューで決める
  expect(p.reviewDone).toBe(true); // 残したまま「次へ」も押せる
  // もう一度直すと指摘がなくなり、「次へ」だけになる
  await fixWithLeft(api, id, []);
  expect((await reviewRows(api, id)).filter((f) => f.result === null)).toEqual([]); // B-133 結果の行だけが残る
  const p2 = await project(api, id);
  expect(p2.reviewPrevious).toEqual({ round: 3, total: 1, fixed: 1, left: 0, skipped: 0, added: 0 });
  expect(p2.reviewDone).toBe(true);
  expect((await api.post(`api/projects/${id}/findings/apply`, { data: { kind: 'review', actions: [] } })).status()).toBe(422);
  await json(await api.post(`api/projects/${id}/stage`, { data: { next: 'test' } }));
  expect((await project(api, id)).reviewLeft).toEqual([]);
});

test('AC-170 前の回の CR-2 が、もう一度のレビューで CR-02 として出ると「修正できず」', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 'review');
  await done(api, await api.post(`api/projects/${id}/review`));
  await fixWithLeft(api, id, ['CR-02']);
  expect((await reviewRows(api, id)).filter((f) => f.result === null).map((f) => [f.code, f.text])).toEqual([['CR-02', '同じ日付の計算が 2 か所にある']]); // B-133 直った行は結果のまま残る
  expect((await project(api, id)).reviewPrevious).toEqual({ round: 2, total: 3, fixed: 2, left: 1, skipped: 0, added: 0 });
});

// ===== B-040 テストの結果は、流したテストの JUnit XML で決める（BR-37） =====
const testRows = (f: FindingView[]) => f.filter((x) => x.kind === 'test').map((x) => [x.code, x.text, x.isAcceptance, x.result]);

test('AC-144 テストの結果の表は、JUnit XML で通らなかったケースと、テストのない受け入れ条件', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 'test');
  await done(api, await api.post(`api/projects/${id}/tests/run`));
  const f = await json<FindingView[]>(await api.get(`api/projects/${id}/findings`));
  // 偽の AI のアプリの XML: AC-01・ST-1 が通らず、AC-02 は通り、AC-03 はケースがない。偽の AI は結果の JSON を返さない
  expect(testRows(f)).toEqual([
    ['AC-01', 'AC-01 貸出中の備品は貸し出せない', true, null],
    ['ST-1', 'ST-1 画面が開く', false, null],
    ['AC-03', 'テストがありません', true, null],
  ]);
  expect(f.find((x) => x.code === 'AC-01')?.why).toBe('AC-01 が通りませんでした');
  expect(f.filter((x) => x.kind === 'test' && x.isAcceptance).every((x) => !x.editable)).toBe(true); // BR-11
});

test('AC-145 修正の後に流し直した XML で、まだ通らない受け入れ条件は「修正できず」になり、リリースの段階に出る', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 'test');
  await json(await api.post('api/test/fake', { data: { failingAfterFix: 1 } }));
  try {
    await done(api, await api.post(`api/projects/${id}/tests/run`));
    await done(api, await api.post(`api/projects/${id}/findings/apply`, { data: { kind: 'test', actions: [] } }));
  } finally {
    await json(await api.post('api/test/fake', { data: { failingAfterFix: 0 } }));
  }
  const f = await json<FindingView[]>(await api.get(`api/projects/${id}/findings`));
  expect(testRows(f).map(([code, , , result]) => [code, result])).toEqual([['AC-01', '修正できず'], ['ST-1', '修正済み'], ['AC-03', '修正済み']]);
  expect((await project(api, id)).failingAcceptance).toBe(1); // BR-13
  await json(await api.post(`api/projects/${id}/stage`, { data: { next: 'release' } }));
  await json(await api.put(`api/projects/${id}/release-checks`, { data: { reviewAck: true, testAck: true } })); // BR-42
  expect((await deploy(api, id)).failingAcceptance.map((x) => x.code)).toEqual(['AC-01']);
});

test('AC-209 修正の後に流し直した XML で、前は通っていた受け入れ条件が通らなくなると「修正できず」になり、リリースの段階に出る', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 'test');
  await json(await api.post('api/test/fake', { data: { brokenByFix: ['AC-02'] } }));
  try {
    await done(api, await api.post(`api/projects/${id}/tests/run`));
    await done(api, await api.post(`api/projects/${id}/findings/apply`, { data: { kind: 'test', actions: [] } }));
  } finally {
    await json(await api.post('api/test/fake', { data: { brokenByFix: [] } }));
  }
  const f = await json<FindingView[]>(await api.get(`api/projects/${id}/findings`));
  // 修正の前は AC-02 が通っていた（AC-144）。修正で通らなくなった
  expect(testRows(f).map(([code, , acc, result]) => [code, acc, result])).toEqual([['AC-01', true, '修正済み'], ['ST-1', false, '修正済み'], ['AC-03', true, '修正済み'], ['AC-02', true, '修正できず']]);
  expect((await project(api, id)).failingAcceptance).toBe(1); // BR-13
  await json(await api.post(`api/projects/${id}/stage`, { data: { next: 'release' } }));
  await json(await api.put(`api/projects/${id}/release-checks`, { data: { reviewAck: true, testAck: true } })); // BR-42
  expect((await deploy(api, id)).failingAcceptance.map((x) => x.code)).toEqual(['AC-02']);
});

test('AC-208 作ったアプリのテストを流しているあいだに、プロジェクトの一覧の API が 1 秒以内に答える', { tag: '@solo' }, async () => {
  test.setTimeout(120_000);
  const api = await login('sato');
  const other = await login('tanaka');
  // 作ったアプリのテストが 8 秒かかるようにして作る（テストはアプリの作成で書かれる。B-121）
  await json(await api.post('api/test/fake', { data: { appTestDelayMs: 8000 } }));
  let id: number;
  try {
    id = await driveTo(api, 'test');
  } finally {
    await json(await api.post('api/test/fake', { data: { appTestDelayMs: 0 } }));
  }
  const res = await api.post(`api/projects/${id}/tests/run`);
  const { jobId } = await json<{ jobId: number }>(res, 202);
  await new Promise((r) => setTimeout(r, 3000)); // 隔離のコンテナでテストが流れ出すのを待つ
  const t = Date.now();
  expect((await other.get('api/projects')).status()).toBe(200);
  expect(Date.now() - t).toBeLessThan(1000);
  expect((await json<JobView>(await api.get(`api/jobs/${jobId}`))).status).toBe('running'); // テストを流しているあいだに答えた
  for (let j = await json<JobView>(await api.get(`api/jobs/${jobId}`)); j.status === 'running'; j = await json<JobView>(await api.get(`api/jobs/${jobId}`))) await new Promise((r) => setTimeout(r, 200));
});

test('AC-146 作ったアプリのテストが JUnit XML を出さないと、修正の処理が失敗し、何も変わらない', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 'test');
  const failsWith = async (kind: string, res: Promise<Awaited<ReturnType<typeof api.post>>>, reason: string) => {
    await json(await api.post('api/test/fake', { data: { omit: kind } }));
    try {
      const j = await waitJob(api, await res);
      expect(j.status).toBe('failed');
      expect(j.error).toContain('AI の処理が途中で止まりました。もう一度お試しください。');
      expect(j.error).toContain(reason);
    } finally {
      await json(await api.post('api/test/fake', { data: { omit: null } }));
    }
  };
  const NO_XML = '作ったアプリのテストを流せませんでした（app/test-results/ に JUnit XML がありません';
  await done(api, await api.post(`api/projects/${id}/tests/run`));
  const before = await json<FindingView[]>(await api.get(`api/projects/${id}/findings`));
  await failsWith('fix', api.post(`api/projects/${id}/findings/apply`, { data: { kind: 'test', actions: [] } }), NO_XML);
  expect(await json<FindingView[]>(await api.get(`api/projects/${id}/findings`))).toEqual(before);
  const p = await project(api, id);
  expect([p.stage, p.failingAcceptance]).toEqual([5, 0]); // B-135 5. の段階「テスト」は 5
});

test('AC-155 テストケースの一覧は直せず、テストの実行は結果の集計だけ', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 'test');
  expect((await done(api, await api.post(`api/projects/${id}/tests/run`))).lines.map((l) => l.text)).toEqual(['テストの結果の集計']);
});

test('AC-156 アプリの作成は 4. のテスト項目のとおりにスモークテストを作り、テストケースを足す・直す・消す API はない', async () => {
  const api = await login('sato');
  const smoke = '### スモークテスト\n\n| 番号 | 確かめること |\n|---|---|\n| ST-1 | 画面が開く |\n| ST-2 | 備品の一覧が開き、貸出中が分かる |';
  const id = await driveTo(api, 'test', { smoke });
  const cases = await json<TestCaseView[]>(await api.get(`api/projects/${id}/test-cases`));
  expect(cases.filter((c) => c.kind === 'smoke').map((c) => [c.code, c.text])).toEqual([['ST-1', '画面が開く'], ['ST-2', '備品の一覧が開き、貸出中が分かる']]);
  expect((await api.post(`api/projects/${id}/test-cases`, { data: { text: '画面が開く' } })).status()).toBe(404);
  expect((await api.put(`api/projects/${id}/test-cases/ST-1`, { data: { text: '画面が開く' } })).status()).toBe(404);
  expect((await api.delete(`api/projects/${id}/test-cases/ST-1`)).status()).toBe(404);
});

test('AC-173 4. の 3 つ目の段階「テスト項目」は作業場所のスモークテストの表で、直接編集で足すと保存されて履歴に残る', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 4);
  await done(api, await api.post(`api/projects/${id}/specs`));
  const items = await json<ReviewItemView[]>(await api.get(`api/projects/${id}/reviews/specs`));
  const smoke = items.filter((x) => x.group === 2);
  expect(smoke.map((x) => [x.title, x.path])).toEqual([['スモークテスト', 'docs/implementation.md#### スモークテスト']]); // B-184
  expect(smoke[0].full).toContain('| ST-1 | 画面が開く |');
  const full = `${smoke[0].full}\n| ST-2 | 備品を登録できる |`;
  await json(await api.put(`api/projects/${id}/reviews/specs/${smoke[0].idx}`, { data: { full } }));
  expect((await json<ReviewItemView[]>(await api.get(`api/projects/${id}/reviews/specs`)))[smoke[0].idx].full).toContain('| ST-2 | 備品を登録できる |');
  const hist = await json<HistoryView[]>(await api.get(`api/projects/${id}/history`));
  expect(hist.some((h) => h.text.includes('スモークテスト'))).toBe(true);
});

test('AC-50 4. の文書ができると、要件定義書・データモデル設計書・テスト項目の 3 つの段階に、見出しごとのタブができる。アーキテクチャ設計はない', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 4);
  await done(api, await api.post(`api/projects/${id}/specs`));
  const v = await project(api, id);
  expect([v.stage, v.stageShown, v.stageNames.slice(2)]).toEqual([0, 2, ['要件定義書', 'データモデル設計書', 'テスト項目']]);
  const items = await json<ReviewItemView[]>(await api.get(`api/projects/${id}/reviews/specs`));
  const titles = (g: number) => items.filter((x) => x.group === g).map((x) => x.title);
  expect(titles(0)).toEqual(['背景と課題', '目的', '成功の指標', '想定ユーザと利用場面', '業務ルール', '機能要件', '受け入れ条件', '未決事項']);
  expect(titles(1)).toEqual(['データの全体像', '備品', '貸し出し']); // 本文のない見出し「2. 項目の定義」は出さない
  expect(items.some((x) => x.path.startsWith('docs/design-architecture.md'))).toBe(false);
  // タブの全文は、次の ## か ### の見出しの前まで
  expect(items.find((x) => x.title === '想定ユーザと利用場面')?.full).toBe('## 1.4. 想定ユーザと利用場面\n\n- 総務の担当者が、窓口で備品を貸し出す');
});

test('AC-255 タブ「成功の指標」を直接編集で直すと、その節だけが変わり、ほかの節は変わらない', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 4);
  await done(api, await api.post(`api/projects/${id}/specs`));
  const items = await json<ReviewItemView[]>(await api.get(`api/projects/${id}/reviews/specs`));
  const kpi = items.find((x) => x.title === '成功の指標')!;
  await json(await api.put(`api/projects/${id}/reviews/specs/${kpi.idx}`, { data: { full: '## 1.3. 成功の指標\n\n- 問い合わせを 3 割減らす' } }));
  const after = await json<ReviewItemView[]>(await api.get(`api/projects/${id}/reviews/specs`));
  expect(after.find((x) => x.title === '成功の指標')?.full).toBe('## 1.3. 成功の指標\n\n- 問い合わせを 3 割減らす');
  for (const t of ['目的', '想定ユーザと利用場面', '業務ルール']) expect(after.find((x) => x.title === t)?.full).toBe(items.find((x) => x.title === t)?.full);
  const prd = git(remote((await project(api, id)).folder), ['show', 'main:docs/PRD.md']);
  expect(prd).toContain('## 1.3. 成功の指標\n\n- 問い合わせを 3 割減らす\n\n## 1.4. 想定ユーザと利用場面');
  expect(prd).not.toContain('貸し出しの記録にかかる時間を半分にする');
});

test('AC-176 トレーサビリティは、要件の行に置いた受け入れ条件をその行と「関連」の行に結び、テストケースのない条件は流す前から「テストなし」', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 'test');
  const pick = (rows: TraceRow[]) => rows.map((r) => [r.code, r.requirements.map((q) => q.id).join('・'), r.testCase, r.kind, r.status]);
  expect(pick(await json<TraceRow[]>(await api.get(`api/projects/${id}/traceability`)))).toEqual([
    ['AC-01', 'FR-01・BR-01', 'AC-01', 'acceptance', 'notRun'],
    ['AC-02', 'FR-03', 'AC-02', 'acceptance', 'notRun'],
    ['AC-03', 'FR-04', null, 'acceptance', 'missing'],
    ['ST-1', '', 'ST-1', 'smoke', 'notRun'],
  ]);
  await done(api, await api.post(`api/projects/${id}/tests/run`));
  const after = await json<TraceRow[]>(await api.get(`api/projects/${id}/traceability`));
  expect(after.map((r) => r.status)).toEqual(['failed', 'passed', 'missing', 'failed']);
  expect(after[0].text).toBe('貸出中の備品を選ぶと「貸出中です」と出て、貸し出せない');
  // AC-195 内容は要件の行の 2 列目（B-137）
  expect(after[0].requirements).toEqual([{ id: 'FR-01', text: '備品を貸し出す' }, { id: 'BR-01', text: '貸出中の備品は、ほかの人に貸し出せない' }]);
});

test('AC-177 一覧にあって XML にないスモークテストは「テストなし」の指摘になり、XML にだけあるテストは「一覧にないテスト」の行になる', async () => {
  const api = await login('sato');
  const smoke = '### スモークテスト\n\n| 番号 | 確かめること |\n|---|---|\n| ST-1 | 画面が開く |\n| ST-2 | 備品の一覧が開く |';
  // B-121 テストはアプリの作成で作るので、作る前に食い違いを仕込む
  await json(await api.post('api/test/fake', { data: { notInXml: ['ST-2'], extraXml: ['画面の読み込みが速い'] } }));
  let id: number;
  try {
    id = await driveTo(api, 'test', { smoke });
  } finally {
    await json(await api.post('api/test/fake', { data: { notInXml: [], extraXml: [] } }));
  }
  await done(api, await api.post(`api/projects/${id}/tests/run`));
  const rows = await json<TestResultView[]>(await api.get(`api/projects/${id}/test-results`));
  const st2 = rows.find((r) => r.code === 'ST-2')!;
  expect([st2.status, st2.listed, st2.why, st2.finding?.editable]).toEqual(['missing', true, 'テストの結果にありません', true]);
  const extra = rows.find((r) => !r.listed && r.status !== 'missing')!;
  expect([extra.code, extra.kind, extra.text, extra.status, extra.finding]).toEqual(['T-4', 'smoke', '画面の読み込みが速い', 'passed', null]);
  expect(rows.filter((r) => r.listed).map((r) => r.code)).toEqual(['AC-01', 'AC-02', 'ST-1', 'ST-2']);
});

test('AC-210 JUnit XML で飛ばした受け入れ条件のテストは「通らない」になり、通らない受け入れ条件の指摘になる', async () => {
  const api = await login('sato');
  // B-121 テストはアプリの作成で作るので、作る前に仕込む
  await json(await api.post('api/test/fake', { data: { skippedInXml: ['AC-02'] } }));
  let id: number;
  try {
    id = await driveTo(api, 'test');
  } finally {
    await json(await api.post('api/test/fake', { data: { skippedInXml: [] } }));
  }
  await done(api, await api.post(`api/projects/${id}/tests/run`));
  const ac2 = (await json<TestResultView[]>(await api.get(`api/projects/${id}/test-results`))).find((r) => r.code === 'AC-02')!;
  expect([ac2.status, ac2.why, ac2.finding?.isAcceptance, ac2.finding?.why, ac2.finding?.editable]).toEqual(['failed', 'テストが飛ばされました', true, 'テストが飛ばされました', false]); // BR-11
});

test('AC-183 アプリの作成の AI がテストケースの一覧を書かないと、「テストケースの一覧の修正」で AI に直させ、それでも読めなければ失敗する', async () => {
  const api = await login('sato');
  const fake = (noCaseLists: number) => api.post('api/test/fake', { data: { noCaseLists } });
  // 1 回目だけ書かない → 直させて、アプリの作成は終わる
  const ok = await driveTo(api, 5);
  await done(api, await api.post(`api/projects/${ok}/plan`));
  await json(await fake(1));
  try {
    await json(await api.post(`api/projects/${ok}/plan/approve`)); // B-135
    const j = await done(api, await api.post(`api/projects/${ok}/build`));
    expect(j.lines.map((l) => l.text)).toContain('テストケースの一覧の修正');
  } finally {
    await json(await fake(0));
  }
  expect((await json<TestCaseView[]>(await api.get(`api/projects/${ok}/test-cases`))).length).toBeGreaterThan(0);
  // 直させても書かない → 処理は失敗し、初版はできていない
  const ng = await driveTo(api, 5);
  await done(api, await api.post(`api/projects/${ng}/plan`));
  await json(await fake(2));
  try {
    await json(await api.post(`api/projects/${ng}/plan/approve`)); // B-135
    const j = await waitJob(api, await api.post(`api/projects/${ng}/build`));
    expect(j.status).toBe('failed');
    expect(j.error).toContain('テストケースの一覧（docs/テストケース.json）が読めませんでした');
  } finally {
    await json(await fake(0));
  }
  const v = await project(api, ng);
  expect([v.step, v.stage]).toEqual([5, 1]); // B-135 段階「アプリ作成」のまま
});

test('AC-184 アプリの作成とレビューの指摘の修正では「テストの実行」をせず、テストの結果の修正ではする', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 5);
  await done(api, await api.post(`api/projects/${id}/plan`));
  const texts = (j: JobView) => j.lines.map((l) => l.text);
  await json(await api.post(`api/projects/${id}/plan/approve`)); // B-135
  expect(texts(await done(api, await api.post(`api/projects/${id}/build`)))).not.toContain('テストの実行');
  await json(await api.post(`api/projects/${id}/preview/opened`));
  await json(await api.post(`api/projects/${id}/stage`, { data: { next: 'fix' } })); // B-135
  await json(await api.post(`api/projects/${id}/stage`, { data: { next: 'review' } }));
  await done(api, await api.post(`api/projects/${id}/review`));
  expect(texts(await done(api, await api.post(`api/projects/${id}/findings/apply`, { data: { kind: 'review', actions: [] } })))).not.toContain('テストの実行');
  await json(await api.post(`api/projects/${id}/stage`, { data: { next: 'test' } }));
  await done(api, await api.post(`api/projects/${id}/tests/run`));
  expect(texts(await done(api, await api.post(`api/projects/${id}/findings/apply`, { data: { kind: 'test', actions: [] } })))).toContain('テストの実行');
});

// B-092 6. のレビューのところまで進める（改善を 1 件作って確かめる）
async function toReview6(api: Awaited<ReturnType<typeof login>>) {
  const id = await driveTo(api, 6);
  const imp = await improve(api, id, 'B-001');
  await json(await api.post(`api/projects/${id}/improvements/${imp}/next`, { data: { next: 'review' } }));
  return id;
}
const reviewCall = async (api: Awaited<ReturnType<typeof login>>, id: number) => ((await (await api.get('api/test/fake/calls')).json()) as { kind: string; prompt: string; staged?: string[] }[])
  .filter((c) => c.kind === 'review' && c.prompt.includes(`プロジェクト名: app_p${id}\n`)).pop();

test('AC-160 6. で「セキュリティのレビュー」だけを選ぶと SR の指摘だけになる。対象を 1 つも選ばないと 422', async () => {
  test.setTimeout(180_000);
  const api = await login('sato');
  const id = await toReview6(api);
  expect((await api.post(`api/projects/${id}/review`, { data: { kinds: [], range: 'release' } })).status()).toBe(422);
  expect((await api.post(`api/projects/${id}/review`, { data: { kinds: ['code'], range: 'yesterday' } })).status()).toBe(400);
  await done(api, await api.post(`api/projects/${id}/review`, { data: { kinds: ['security'], range: 'release' } }));
  const list = await json<FindingView[]>(await api.get(`api/projects/${id}/findings`));
  expect(list.map((f) => f.code)).toEqual(['SR-1']);
  expect((await reviewCall(api, id))?.prompt).toContain('"kinds":["security"]');
});

test('AC-165 6. のレビューは始める前ならスキップでき、テストに進み、リリースの段階で省いたことが分かる。始めた後と 5. では 422', async () => {
  test.setTimeout(240_000);
  const api = await login('sato');
  const five = await driveTo(api, 'review');
  expect((await api.post(`api/projects/${five}/review/skip`)).status()).toBe(422);
  const id = await toReview6(api);
  const p = await json<ProjectView>(await api.post(`api/projects/${id}/review/skip`));
  expect(p).toMatchObject({ stage: 6, stageKey: 'test', reviewSkipped: true, reviewRound: 0 }); // 段階「テスト」（B-182 で 6. は「プロトタイプで確認」の分 1 つ後）
  // テストは省けない
  expect((await api.post(`api/projects/${id}/stage`, { data: { next: 'release' } })).status()).toBe(422);
  await reviewAndTest(api, id, 0, 'release');
  expect((await project(api, id)).reviewSkipped).toBe(true);
  await release(api, id);
  expect((await project(api, id)).reviewSkipped).toBe(false);
  // 始めた後はスキップできない
  const imp = await improve(api, id, 'B-002');
  await json(await api.post(`api/projects/${id}/improvements/${imp}/next`, { data: { next: 'review' } }));
  await done(api, await api.post(`api/projects/${id}/review`));
  expect((await api.post(`api/projects/${id}/review/skip`)).status()).toBe(422);
});

test('AC-161・AC-186 5. でレビューの対象を片方だけ、または範囲を送ると 422。5. も両方のコマンドを、すべてのコードに流す', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 'review');
  expect((await api.post(`api/projects/${id}/review`, { data: { kinds: ['code'] } })).status()).toBe(422);
  expect((await api.post(`api/projects/${id}/review`, { data: { range: 'all' } })).status()).toBe(422);
  const wsDir = path.join(TEST_DIR, 'workspaces', `p${id}`);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: wsDir, encoding: 'utf8' }).trim();
  const ref = git('symbolic-ref', 'HEAD');
  await done(api, await api.post(`api/projects/${id}/review`));
  expect((await json<FindingView[]>(await api.get(`api/projects/${id}/findings`))).map((f) => f.code)).toEqual(['SR-1', 'CR-2', 'CR-5']);
  // AC-186 6. と同じ仕組み（B-124）
  const call = await reviewCall(api, id);
  expect(call?.prompt).toContain('"kinds":["code","security"]');
  expect(call?.staged).toContain('docs/PRD.md');
  expect(git('symbolic-ref', 'HEAD')).toBe(ref);
  expect(git('status', '--porcelain')).toBe('');
});

test('AC-162 6. で「いまの修正だけ」を選ぶと、AI にはいまの修正の差分だけが変更として見え、ファイルとコミットは変わらない', async () => {
  test.setTimeout(180_000);
  const api = await login('sato');
  const id = await toReview6(api);
  const wsDir = path.join(TEST_DIR, 'workspaces', `p${id}`);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: wsDir, encoding: 'utf8' }).trim();
  const before = { head: git('rev-parse', 'HEAD'), ref: git('symbolic-ref', 'HEAD') };
  await done(api, await api.post(`api/projects/${id}/review`, { data: { kinds: ['code', 'security'], range: 'improvement' } }));
  const mine = (await reviewCall(api, id))?.staged ?? [];
  expect(mine.length).toBeGreaterThan(0);
  expect(mine).not.toContain('docs/PRD.md'); // 6. の前からあって、この修正で変えていない
  expect(git('symbolic-ref', 'HEAD')).toBe(before.ref);
  expect(git('status', '--porcelain')).toBe('');
  expect(git('branch', '--list', 'factory-review')).toBe('');
  expect(git('rev-parse', 'HEAD~1')).toBe(before.head); // レビューの記録のコミットが 1 つ足されるだけ
  // 「すべてのコード」は、6. の前からあるファイルも変更として見える
  await done(api, await api.post(`api/projects/${id}/findings/apply`, { data: { kind: 'review', actions: [] } }));
  await done(api, await api.post(`api/projects/${id}/review`, { data: { kinds: ['code'], range: 'all' } }));
  expect((await reviewCall(api, id))?.staged).toContain('docs/PRD.md');
});

test('AC-192 6. の「その他の修正」でデザインシステムを選び直すと、バックログに見た目を直す項目が足され、段階「プロトタイプで確認」に進む。いまと同じものは 422', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 6);
  const now = (await project(api, id)).designSystem;
  expect((await api.post(`api/projects/${id}/improvements/design-system`, { data: { designSystem: now } })).status()).toBe(422);
  const other = now === 'material' ? 'spindle' : 'material';
  const name = other === 'material' ? 'Material Design' : 'Spindle';
  const p = await json<ProjectView>(await api.post(`api/projects/${id}/improvements/design-system`, { data: { designSystem: other } })); // B-182 AI の処理はしない
  expect([p.stage, p.stageNames[p.stage], p.designSystem]).toEqual([1, 'プロトタイプで確認', other]);
  expect(p.currentImprovement?.text).toBe(`アプリの見た目をデザインシステム「${name}」に合わせて直す`);
  const bl = await json<BacklogView>(await api.get(`api/projects/${id}/backlog`));
  expect(bl.items.some((b) => b.no === p.currentImprovement?.backlogNo)).toBe(true);
});

test('AC-11 6. の修正の段階で、リリースの段階を指定すると 422', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 6);
  const impId = await improve(api, id, 'B-001');
  for (const next of ['release', 'skip']) expect((await api.post(`api/projects/${id}/improvements/${impId}/next`, { data: { next } })).status()).toBe(422);
  expect((await project(api, id)).stage).toBe(4); // 段階「修正」（B-182 で 1 つずれた）
});

test('AC-204 6. は動作確認で ✓ を付けてから修正へ進み、修正で直すと ✓ が外れ、開き直して ✓ を付けるまで次に進む段階を選べない', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 6);
  const impId = (await pickImprovement(api, id, 'B-001')).id;
  await done(api, await api.post(`api/projects/${id}/improvements/${impId}/approve`));
  expect((await project(api, id)).stageNames.slice(3, 5)).toEqual(['動作確認', '修正']);
  expect((await project(api, id)).stage).toBe(3);
  const toFix = () => api.post(`api/projects/${id}/stage`, { data: { next: 'fix' } });
  expect((await toFix()).status()).toBe(422); // プレビューを開いていない
  await json(await api.post(`api/projects/${id}/preview/opened`));
  expect((await toFix()).status()).toBe(422); // ✓ を付けていない（BR-14）
  await json(await api.put(`api/projects/${id}/improvements/${impId}/check`, { data: { checked: true } }));
  expect((await api.post(`api/projects/${id}/improvements/${impId}/next`, { data: { next: 'review' } })).status()).toBe(422); // 動作確認では選べない
  expect((await api.post(`api/projects/${id}/stage`, { data: { next: 'review' } })).status()).toBe(422); // 6. のレビューへは「選んだ段階へ進む」
  expect((await json<ProjectView>(await toFix())).stage).toBe(4);
  expect((await project(api, id)).currentImprovement?.checked).toBe(true); // ✓ は付けたまま
  await done(api, await api.post(`api/projects/${id}/preview/fixes`, { data: { text: '並べ替える' } }));
  const fixed = await project(api, id);
  expect(fixed).toMatchObject({ stage: 4, previewOpened: false });
  expect(fixed.currentImprovement?.checked).toBe(false);
  expect((await api.put(`api/projects/${id}/improvements/${impId}/check`, { data: { checked: true } })).status()).toBe(422); // 開き直すまで付けられない
  expect((await api.post(`api/projects/${id}/improvements/${impId}/next`, { data: { next: 'review' } })).status()).toBe(422);
  await json(await api.post(`api/projects/${id}/preview/opened`));
  await json(await api.put(`api/projects/${id}/improvements/${impId}/check`, { data: { checked: true } }));
  const p = await json<ProjectView>(await api.post(`api/projects/${id}/improvements/${impId}/next`, { data: { next: 'review' } }));
  expect(p).toMatchObject({ stage: 5, stageKey: 'review' });
});

test('AC-197 レビューとテストの状況の ✓ を 2 つとも付けるまでデプロイは 422。段階「リリース」に入るたびに外れる', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 'release');
  const acks = (data: object) => api.put(`api/projects/${id}/release-checks`, { data });
  await json(await acks({ reviewAck: false, testAck: false }));
  expect((await api.post(`api/projects/${id}/releases`)).status()).toBe(422);
  expect(await json<ProjectView>(await acks({ reviewAck: true }))).toMatchObject({ reviewAck: true, testAck: false });
  expect((await api.post(`api/projects/${id}/releases`)).status()).toBe(422);
  await json(await acks({ testAck: true }));
  const rel = await deploy(api, id);
  expect(rel.imageTag).toBeTruthy();
  expect((await acks({ reviewAck: false })).status()).toBe(422); // デプロイした後は変えられない
});

test('AC-14 デプロイした版をリリースする前にもう一度デプロイすると 422。URL を開く前の「確かめた」は 422', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 'release');
  const rel = await deploy(api, id);
  // デプロイした版は、リリースするまでもう一度デプロイしない（BR-15）
  const res = await api.post(`api/projects/${id}/releases`);
  expect(res.status()).toBe(422);
  expect((await res.json()).error).toBe('作った後は、この情報は変えられません');
  expect((await api.put(`api/projects/${id}/releases/${rel.id}/check`, { data: { checked: true } })).status()).toBe(422);
  expect((await api.post(`api/projects/${id}/advance`)).status()).toBe(422);
  await json(await api.post(`api/projects/${id}/releases/${rel.id}/opened`));
  await json(await api.put(`api/projects/${id}/releases/${rel.id}/check`, { data: { checked: true } }));
  await json(await api.post(`api/projects/${id}/advance`));
});

test('AC-129 公開する URL はプロジェクト名から決まり、名前やパスを送っても変わらない。ほかのプロジェクトと重なれば app-{ID}', async () => {
  test.setTimeout(240_000);
  const api = await login('sato');
  const id = await driveTo(api, 'release', { folder: 'Kashidashi_Kanri' });
  expect((await project(api, id)).publishUrl).toBe(`http://localhost:${appPort(id)}/factory/apps/kashidashi-kanri/`);
  // BR-34 名前とパスは業務担当者が決めない（送っても使わない。B-097）
  await done(api, await api.post(`api/projects/${id}/releases`, { data: { publicName: 'other', publicPath: '/kintai' } }));
  expect(await project(api, id)).toMatchObject({ publicName: 'kashidashi-kanri', publicPath: '/factory/apps/kashidashi-kanri' });
  expect((await json<ReleaseView[]>(await api.get(`api/projects/${id}/releases`)))[0].url).toBe(`http://localhost:${appPort(id)}/factory/apps/kashidashi-kanri/`);
  // 同じ名前になるプロジェクトは app-{ID}
  const other = await driveTo(api, 'release', { folder: 'kashidashi-kanri' });
  const rel = await deploy(api, other);
  expect(rel.url).toBe(`http://localhost:${appPort(other)}/factory/apps/app-${other}/`);
  expect((await project(api, other)).publicName).toBe(`app-${other}`);
});

test('AC-124 デプロイすると URL で作ったアプリが応答し、2 回目にデプロイした後も 1 回目の版で書いたデータが残る', async () => {
  test.setTimeout(180_000);
  const api = await login('sato');
  const id = await driveTo(api, 6);
  const v1 = (await json<ReleaseView[]>(await api.get(`api/projects/${id}/releases`)))[0];
  expect(v1.imageTag).toBe(`${publicNameOf(id)}-v1.0.0`);
  const url = `http://localhost:${appPort(id)}/factory/apps/${publicNameOf(id)}/`;
  expect(v1.url).toBe(url);
  expect((await fetch(url)).status).toBe(200);
  expect(await (await fetch(`${url}count`)).text()).toBe('1');
  // 改善を 1 件デプロイする（前の版のデータが残っていることを確かめる文になる。FR-84）
  const imp = await improve(api, id, 'B-001');
  await json(await api.post(`api/projects/${id}/improvements/${imp}/next`, { data: { next: 'review' } }));
  await reviewAndTest(api, id, 0, 'release');
  const v2 = await deploy(api, id);
  expect(v2.imageTag).toBe(`${publicNameOf(id)}-v1.1.0`);
  expect(v2.checkLabel).toBe('開いて、前の版のデータが残っていることを確かめた');
  expect(await (await fetch(`${url}count`)).text()).toBe('2');
  expect(fs.readFileSync(path.join(TEST_DIR, 'apps', publicNameOf(id), 'count.txt'), 'utf8')).toBe('2');
});

test('AC-163 6. で版の番号を v2.0.0 にしてリリースすると v2.0.0。前の版以下は 422、形が違えば 400、5. で送ると 422', async () => {
  test.setTimeout(240_000);
  const api = await login('sato');
  const five = await driveTo(api, 'release');
  expect((await api.post(`api/projects/${five}/releases`, { data: { version: 'v2.0.0' } })).status()).toBe(422);
  const id = await toReview6(api);
  await reviewAndTest(api, id, 0, 'release');
  expect((await project(api, id)).nextVersion).toBe('v1.1.0');
  for (const v of ['v1.0.0', 'v0.9.0']) expect((await api.post(`api/projects/${id}/releases`, { data: { version: v } })).status(), v).toBe(422);
  for (const v of ['2.0', 'va.b.c', 'v2.0.0-beta']) expect((await api.post(`api/projects/${id}/releases`, { data: { version: v } })).status(), v).toBe(400);
  await done(api, await api.post(`api/projects/${id}/releases`, { data: { version: '2.0.0' } })); // v は付けなくてよい
  const rel = (await json<ReleaseView[]>(await api.get(`api/projects/${id}/releases`)))[0];
  expect(rel).toMatchObject({ version: 'v2.0.0', imageTag: `${publicNameOf(id)}-v2.0.0` });
  await json(await api.post(`api/projects/${id}/releases/${rel.id}/opened`));
  await json(await api.put(`api/projects/${id}/releases/${rel.id}/check`, { data: { checked: true } }));
  await json(await api.post(`api/projects/${id}/advance`));
  expect(await project(api, id)).toMatchObject({ releasedVersion: 'v2.0.0', nextVersion: 'v2.1.0' });
});

test('AC-164 6. のリリースをデプロイする前にスキップすると、1 件を選ぶ段階に戻って修正はリリース待ちになる。デプロイした後と 5. では 422', async () => {
  test.setTimeout(300_000);
  const api = await login('sato');
  const five = await driveTo(api, 'release');
  expect((await api.post(`api/projects/${five}/releases/skip`)).status()).toBe(422);
  const id = await toReview6(api);
  await reviewAndTest(api, id, 0, 'release');
  const before = (await json<ReleaseView[]>(await api.get(`api/projects/${id}/releases`))).length;
  const after = await json<ProjectView>(await api.post(`api/projects/${id}/releases/skip`));
  expect(after).toMatchObject({ step: 6, stage: 0, pendingCount: 1, releasedVersion: 'v1.0.0', nextVersion: 'v1.1.0' });
  expect((await json<ReleaseView[]>(await api.get(`api/projects/${id}/releases`))).length).toBe(before);
  // 次の修正を作ってリリースすると、スキップした B-001 もまとめて出る
  const imp = await improve(api, id, 'B-002');
  await json(await api.post(`api/projects/${id}/improvements/${imp}/next`, { data: { next: 'review' } }));
  await reviewAndTest(api, id, 0, 'release');
  const rel = await deploy(api, id);
  expect((await api.post(`api/projects/${id}/releases/skip`)).status()).toBe(422); // デプロイした後
  await json(await api.post(`api/projects/${id}/releases/${rel.id}/opened`));
  await json(await api.put(`api/projects/${id}/releases/${rel.id}/check`, { data: { checked: true } }));
  const p = await json<ProjectView>(await api.post(`api/projects/${id}/advance`));
  expect(p).toMatchObject({ releasedVersion: 'v1.1.0', pendingCount: 0 });
  const items = (await json<BacklogView>(await api.get(`api/projects/${id}/backlog`))).items.map((b) => b.no);
  expect(items).not.toContain('B-001');
  expect(items).not.toContain('B-002');
});

test('AC-138 公開中のアプリのログは作った人と管理者が読め、ほかの業務担当者には 404。中身はコンソールに出さない', async () => {
  test.setTimeout(180_000);
  const api = await login('sato');
  const admin = await login('yamamoto');
  const other = await login('tanaka');
  const id = await driveTo(api, 6);
  expect(await (await fetch(`http://localhost:${appPort(id)}/factory/apps/${publicNameOf(id)}/count`)).text()).toBe('1');
  const mine = await json<AppLogView>(await api.get(`api/projects/${id}/app-logs`));
  expect(mine.deployed).toBe(true);
  // 標準出力（起動）と標準エラー（count）が、時刻の順に並ぶ
  expect(mine.lines.map((l) => l.text)).toEqual(expect.arrayContaining(['listening on 3000', 'count 1']));
  expect(mine.lines.findIndex((l) => l.text === 'listening on 3000')).toBeLessThan(mine.lines.findIndex((l) => l.text === 'count 1'));
  expect(mine.lines[0].at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+09:00$/);
  expect(await json<AppLogView>(await admin.get(`api/projects/${id}/app-logs`))).toEqual(mine);
  expect((await other.get(`api/projects/${id}/app-logs`)).status()).toBe(404);
  const notYet = await driveTo(api, 'release');
  expect(await json<AppLogView>(await api.get(`api/projects/${notYet}/app-logs`))).toEqual({ deployed: false, lines: [] });
  const consoleText = JSON.stringify(await json(await admin.get('api/admin/console')));
  expect(consoleText).not.toContain('listening on 3000');
});

test('AC-125 アーカイブすると公開中のアプリが止まり、戻すと応答する。削除するとデータのフォルダが名前を変えて残る', async () => {
  test.setTimeout(180_000);
  const api = await login('sato');
  const id = await driveTo(api, 6);
  const url = `http://localhost:${appPort(id)}/factory/apps/${publicNameOf(id)}/`;
  expect(await (await fetch(`${url}count`)).text()).toBe('1');
  expect((await api.post(`api/projects/${id}/archive`, { data: { password: PASSWORD } })).status()).toBe(204);
  await expect(fetch(url)).rejects.toThrow();
  await json(await api.post(`api/projects/${id}/restore`));
  await expect.poll(async () => { try { return (await fetch(`${url}count`)).status; } catch { return 0; } }, { timeout: 30_000 }).toBe(200);
  expect((await api.post(`api/projects/${id}/archive`, { data: { password: PASSWORD } })).status()).toBe(204);
  expect((await api.delete(`api/projects/${id}`, { data: { password: PASSWORD } })).status()).toBe(204);
  const apps = fs.readdirSync(path.join(TEST_DIR, 'apps'));
  expect(apps).not.toContain(publicNameOf(id));
  const kept = apps.filter((n) => new RegExp(`^${publicNameOf(id)}-deleted-\\d{14}$`).test(n));
  expect(kept).toHaveLength(1);
  expect(Number(fs.readFileSync(path.join(TEST_DIR, 'apps', kept[0], 'count.txt'), 'utf8'))).toBeGreaterThanOrEqual(2);
  await expect(fetch(url)).rejects.toThrow();
});

test('AC-15・AC-66 v1.0.0 の後に改善をリリースすると v1.1.0。リリース待ちとまとめて版に入る', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 6);
  const p = await project(api, id);
  expect(p.releasedVersion).toBe('v1.0.0');
  const first = await improve(api, id, 'B-001');
  await json(await api.post(`api/projects/${id}/improvements/${first}/next`, { data: { next: 'another' } }));
  const bl = await json<BacklogView>(await api.get(`api/projects/${id}/backlog`));
  expect(bl.pending.map((i) => i.backlogNo)).toEqual(['B-001']);
  const second = await improve(api, id, 'B-002');
  await json(await api.post(`api/projects/${id}/improvements/${second}/next`, { data: { next: 'review' } }));
  await reviewAndTest(api, id, 0, 'release');
  expect((await project(api, id)).nextVersion).toBe('v1.1.0');
  const after = await release(api, id);
  expect(after.releasedVersion).toBe('v1.1.0');
  const bl2 = await json<BacklogView>(await api.get(`api/projects/${id}/backlog`));
  expect(bl2.items.map((i) => i.no)).not.toContain('B-001');
  expect(bl2.items.map((i) => i.no)).not.toContain('B-002');
  expect(bl2.pending).toEqual([]);
});

test('AC-16 B-001〜B-003 から B-002 を終えて消した後の追加は B-004', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 6);
  const imp = await improve(api, id, 'B-002');
  await json(await api.post(`api/projects/${id}/improvements/${imp}/next`, { data: { next: 'review' } }));
  await reviewAndTest(api, id, 0, 'release');
  await release(api, id);
  // テストの「修正しない」がなかったので、バックログは B-001・B-003（と要件の確認の B-004）
  const bl = await json<BacklogView>(await api.get(`api/projects/${id}/backlog`));
  expect(bl.items.map((i) => i.no)).toEqual(['B-001', 'B-003']);
  const v = await json<BacklogView>(await api.post(`api/projects/${id}/backlog`, { data: { text: '貸出の履歴を CSV で書き出す' } }), 201);
  // 要件の確認に B-004 があるので、次は B-005
  expect(v.items.map((i) => i.no)).toEqual(['B-001', 'B-003', 'B-005']);
});

test('AC-17 3. から 2. の時点の履歴に戻すと 2. になり、戻したことが先頭に足される', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 3);
  const hist = await json<HistoryView[]>(await api.get(`api/projects/${id}/history`));
  const at2 = hist.find((h) => h.step === 2) as HistoryView;
  const v = await json<ProjectView>(await api.post(`api/projects/${id}/history/${at2.id}/restore`, { data: { password: PASSWORD } }));
  expect(v.step).toBe(2);
  const after = await json<HistoryView[]>(await api.get(`api/projects/${id}/history`));
  expect(after.length).toBe(hist.length + 1);
  expect(after[0].text).toContain('の状態に戻しました');
  expect(after[0].step).toBe(2);
});

test('AC-18 AI の処理が動いているあいだに別の処理を始めると 409', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 3);
  await json(await api.put(`api/projects/${id}/design-system`, { data: { designSystem: 'spindle' } }));
  const first = await api.post(`api/projects/${id}/prototype`);
  expect(first.status()).toBe(202);
  const second = await api.post(`api/projects/${id}/prototype`);
  expect(second.status()).toBe(409);
  expect((await second.json()).error).toBe('AI が別の処理をしています。終わるまでお待ちください');
  await waitJob(api, first);
});

test('AC-19 業務担当者のシステム管理と設定の API は 403。設定の応答に API キーの値は入らない', async () => {
  const sato = await login('sato');
  for (const url of ['api/admin/usage', 'api/admin/console', 'api/admin/ai-settings', 'api/admin/users']) expect((await sato.get(url)).status()).toBe(403);
  expect((await sato.put('api/admin/ai-settings/1', { data: { model: 'claude-opus-5-5', apiKey: 'x' } })).status()).toBe(403);
  expect((await sato.post('api/admin/ai-settings', { data: { provider: 'anthropic', name: 'x', model: 'claude-opus-5-5', apiKey: 'x' } })).status()).toBe(403);
  const admin = await login('yamamoto');
  try {
    await saveAi(admin, 'anthropic', { model: 'claude-sonnet-5-5', apiKey: 'secret-key-value-123' });
    const text = await (await admin.get('api/admin/ai-settings')).text();
    expect(text).not.toContain('secret-key-value-123');
    expect(text).not.toContain('sample-key');
    expect((JSON.parse(text) as AiSettingView[]).find((s) => s.name === 'Anthropic')?.hasKey).toBe(true);
  } finally {
    await saveAi(admin, 'anthropic', SAMPLE_AI);
  }
});

test('AC-95 生成 AI の接続は保存したものがすべて返り、使う接続は 1 つだけ。接続先が foundry・anthropic でなければ 400、ない接続は 404', async () => {
  const admin = await login('yamamoto');
  const list = await json<AiSettingView[]>(await admin.get('api/admin/ai-settings'));
  expect(list.map((s) => s.name)).toContain('Anthropic');
  expect(list.filter((s) => s.active)).toHaveLength(1);
  const app = { name: 'app の接続', model: 'claude-opus-5-5', apiKey: 'app-key', password: PASSWORD };
  for (const provider of ['app', 'factory', undefined]) {
    expect((await admin.post('api/admin/ai-settings', { data: { ...app, provider } })).status()).toBe(400); // B-028 作ったアプリの中で使う AI などは持たない
    expect((await admin.post('api/admin/ai-settings/test', { data: { ...app, provider } })).status()).toBe(400);
  }
  for (const id of ['9999', 'anthropic']) {
    expect((await admin.put(`api/admin/ai-settings/${id}`, { data: app })).status()).toBe(404);
    expect((await admin.post(`api/admin/ai-settings/${id}/test`, { data: { password: PASSWORD } })).status()).toBe(404);
    expect((await admin.post(`api/admin/ai-settings/${id}/activate`, { data: { password: PASSWORD } })).status()).toBe(404);
    expect((await admin.delete(`api/admin/ai-settings/${id}`, { data: { password: PASSWORD } })).status()).toBe(404);
  }
  expect((await json<AiSettingView[]>(await admin.get('api/admin/ai-settings'))).length).toBe(list.length);
});

test('AC-167 「未確認」の接続は使えず 422。接続できた接続にすると、次に始めた AI の処理からそれを使い、ほかの接続は残る（同じ接続先の接続を 2 つ持っても同じ）', async () => {
  const api = await login('sato');
  const admin = await login('yamamoto');
  const foundry = { endpoint: 'https://gateway-167.example.com', deployments: 'claude-167', model: 'claude-167', apiKey: 'k-167' };
  const run = async () => {
    await api.delete('api/test/fake/calls');
    const id = await driveTo(api, 2);
    await done(api, await api.post(`api/projects/${id}/interview/density`, { data: { density: 'min' } }));
    const calls = (await (await api.get('api/test/fake/calls')).json()) as { provider: string; model: string }[];
    expect(calls.length).toBeGreaterThan(0);
    return calls;
  };
  try {
    const f = await saveAi(admin, 'foundry', foundry, false);
    const second = await saveAi(admin, 'anthropic', { model: 'claude-sonnet-5-5', apiKey: 'k-167b' }, false, 'Anthropic 167'); // B-170 同じ接続先の 2 つ目
    // 「未確認」（確かめ直して接続できなかった）の接続は使えない
    await breakAiKey(admin, second.id);
    expect((await admin.post(`api/admin/ai-settings/${second.id}/activate`, { data: { password: PASSWORD } })).status()).toBe(422);
    expect((await aiByName(admin, 'Anthropic'))?.active).toBe(true);
    // 接続できた Microsoft Foundry にすると、次の処理から使う
    await json(await admin.post(`api/admin/ai-settings/${f.id}/activate`, { data: { password: PASSWORD } }));
    expect((await aiByName(admin, 'Anthropic'))).toMatchObject({ active: false, hasKey: true, model: 'claude-opus-5-5' });
    expect((await run()).every((c) => c.provider === 'foundry' && c.model === 'claude-167')).toBe(true);
    // 2 つ目の Anthropic を直して（確かめ直して）使うと、そのモデルで動く
    await saveAi(admin, 'anthropic', { model: 'claude-sonnet-5-5', apiKey: 'k-167b' }, true, 'Anthropic 167');
    expect((await run()).every((c) => c.provider === 'anthropic' && c.model === 'claude-sonnet-5-5')).toBe(true);
  } finally {
    await saveAi(admin, 'anthropic', SAMPLE_AI);
    const second = await aiByName(admin, 'Anthropic 167');
    if (second) await json(await admin.delete(`api/admin/ai-settings/${second.id}`, { data: { password: PASSWORD } }));
  }
});

test('AC-236 接続できない情報では接続を作れず直せず 422 で、接続は増えも変わりもしない。接続できれば「接続できました」と記録して保存する', async () => {
  const admin = await login('yamamoto');
  const before = await json<AiSettingView[]>(await admin.get('api/admin/ai-settings'));
  const bad = { provider: 'anthropic', name: '作れない接続', model: 'claude-opus-5-5', apiKey: 'bad-key-223', password: PASSWORD };
  const r = await admin.post('api/admin/ai-settings', { data: bad });
  expect(r.status()).toBe(422);
  expect((await r.json()).error).toBe('接続できませんでした。');
  const first = before.find((s) => s.name === 'Anthropic') as AiSettingView;
  expect((await admin.put(`api/admin/ai-settings/${first.id}`, { data: { ...bad, name: 'Anthropic', model: 'claude-haiku-5-5' } })).status()).toBe(422);
  expect(await json<AiSettingView[]>(await admin.get('api/admin/ai-settings'))).toEqual(before);
  try {
    const made = await json<AiSettingView>(await admin.post('api/admin/ai-settings', { data: { ...bad, apiKey: 'k-223' } }), 201);
    expect(made).toMatchObject({ name: '作れない接続', provider: 'anthropic', active: false, hasKey: true, verifyError: null });
    expect(made.verifiedAt).not.toBeNull();
    expect(made.models?.length).toBeGreaterThan(0); // FR-07 取ったモデルの一覧も記録する
  } finally {
    const made = await aiByName(admin, '作れない接続');
    if (made) await json(await admin.delete(`api/admin/ai-settings/${made.id}`, { data: { password: PASSWORD } }));
  }
});

test('AC-240 Microsoft Foundry はデプロイ名を入れなくても、確かめると取ったデプロイ名の一覧が返り、選んだデプロイで保存できる。一覧を取れなければ入れたデプロイ名を使い、それもなければ接続できない', async () => {
  const admin = await login('yamamoto');
  const test = (d: Record<string, unknown>) => admin.post('api/admin/ai-settings/test', { data: { provider: 'foundry', apiKey: 'k-227', model: '', password: PASSWORD, ...d } })
    .then((r) => json<{ ok: boolean; message: string; models?: string[]; model?: string }>(r));
  const listed = ['claude-fake-dep-a', 'claude-fake-dep-b']; // 偽の AI が返すデプロイの一覧
  expect(await test({ endpoint: 'https://gw-227.example.com' })).toMatchObject({ ok: true, models: listed, model: listed[0] });
  // 一覧を取れないゲートウェイ（偽の AI では、ホストが nolist で始まる）
  const none = await test({ endpoint: 'https://nolist-227.example.com' });
  expect(none.ok).toBe(false);
  expect(none.message).toContain('デプロイ名を入れてください');
  expect(await test({ endpoint: 'https://nolist-227.example.com', deployments: ' d-1, d-2,d-1' })).toMatchObject({ ok: true, models: ['d-1', 'd-2'], model: 'd-1' });
  // AC-241 接続方式は Azure OpenAI の形か Anthropic の形だけ
  const fmt = await admin.post('api/admin/ai-settings/test', { data: { provider: 'foundry', apiFormat: 'gemini', endpoint: 'https://gw-227.example.com', apiKey: 'k-227', password: PASSWORD } });
  expect(fmt.status()).toBe(400);
  expect((await fmt.json()).details).toContain('接続方式を選んでください');
  const base = { provider: 'foundry', name: 'Foundry 227', endpoint: 'https://gw-227.example.com', apiKey: 'k-227', password: PASSWORD };
  try {
    const r = await admin.post('api/admin/ai-settings', { data: { ...base, model: '' } });
    expect(r.status()).toBe(400);
    expect((await r.json()).details).toContain('使うデプロイを選んでください');
    const made = await json<AiSettingView>(await admin.post('api/admin/ai-settings', { data: { ...base, model: listed[1] } }), 201);
    expect(made).toMatchObject({ model: listed[1], models: listed });
  } finally {
    const made = await aiByName(admin, 'Foundry 227');
    if (made) await json(await admin.delete(`api/admin/ai-settings/${made.id}`, { data: { password: PASSWORD } }));
  }
});

test('AC-237 接続名が空・51 文字以上・ほかの接続と同じなら 400 で保存しない', async () => {
  const admin = await login('yamamoto');
  const before = await json<AiSettingView[]>(await admin.get('api/admin/ai-settings'));
  const base = { provider: 'anthropic', model: 'claude-opus-5-5', apiKey: 'k-224', password: PASSWORD };
  for (const [name, detail] of [['', '接続名を入れてください（50 文字まで）'], ['あ'.repeat(51), '接続名を入れてください（50 文字まで）'], ['Anthropic', '同じ名前の接続があります'], [' Anthropic ', '同じ名前の接続があります']]) {
    const r = await admin.post('api/admin/ai-settings', { data: { ...base, name } });
    expect(r.status()).toBe(400);
    expect((await r.json()).details).toContain(detail);
  }
  expect(await json<AiSettingView[]>(await admin.get('api/admin/ai-settings'))).toEqual(before);
  // 自分の名前のまま直すのはよい（50 文字ちょうども通る）
  const first = before.find((s) => s.name === 'Anthropic') as AiSettingView;
  await json(await admin.put(`api/admin/ai-settings/${first.id}`, { data: { ...base, ...SAMPLE_AI, name: 'Anthropic' } }));
  const long = await json<AiSettingView>(await admin.post('api/admin/ai-settings', { data: { ...base, name: 'あ'.repeat(50) } }), 201);
  await json(await admin.delete(`api/admin/ai-settings/${long.id}`, { data: { password: PASSWORD } }));
});

test('AC-238・AC-29 使っている接続は削除できず 422。使っていない接続は削除すると一覧と API キーの置き場から消える。直すときに API キーを空にすると保存したもので確かめる', async () => {
  const admin = await login('yamamoto');
  const active = (await json<AiSettingView[]>(await admin.get('api/admin/ai-settings'))).find((s) => s.active) as AiSettingView;
  const r = await admin.delete(`api/admin/ai-settings/${active.id}`, { data: { password: PASSWORD } });
  expect(r.status()).toBe(422);
  expect((await r.json()).details).toContain('使っている接続は削除できません。先にほかの接続を使う接続にしてください');
  const made = await saveAi(admin, 'anthropic', { model: 'claude-opus-5-5', apiKey: 'k-225' }, false, '消す接続');
  const secrets = () => JSON.parse(fs.readFileSync(path.join(TEST_DIR, 'secrets.local.json'), 'utf8')) as Record<string, string>;
  expect(secrets()[`factory/ai/c${made.id}`]).toBe('k-225');
  // AC-29 API キーを空のまま直すと、保存してある API キーで確かめて保存する
  const edited = await json<AiSettingView>(await admin.put(`api/admin/ai-settings/${made.id}`, { data: { name: '消す接続', model: 'claude-haiku-5-5', password: PASSWORD } }));
  expect(edited).toMatchObject({ model: 'claude-haiku-5-5', provider: 'anthropic', hasKey: true });
  expect(secrets()[`factory/ai/c${made.id}`]).toBe('k-225');
  // 接続先は直すときに変えられない（送っても保存したもの）
  expect((await json<AiSettingView>(await admin.put(`api/admin/ai-settings/${made.id}`, { data: { provider: 'foundry', name: '消す接続', model: 'claude-haiku-5-5', password: PASSWORD } }))).provider).toBe('anthropic');
  const list = await json<AiSettingView[]>(await admin.delete(`api/admin/ai-settings/${made.id}`, { data: { password: PASSWORD } }));
  expect(list.find((s) => s.id === made.id)).toBeUndefined();
  expect(secrets()[`factory/ai/c${made.id}`]).toBeUndefined();
});

test('AC-20 同じログイン ID の利用者は 422', async () => {
  const admin = await login('yamamoto');
  const res = await admin.post('api/admin/users', { data: { loginId: 'sato', name: '佐藤 二郎', role: 'member' } });
  expect(res.status()).toBe(422);
  expect((await res.json()).error).toBe('このログイン ID はすでに使われています');
});

test('AC-21 1. に入って 30 分後に 2. へ進むと、利用状況の 1. 初期設定・情報入力が 0.5', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 1);
  await done(api, await api.post(`api/projects/${id}/check`));
  await toLastStage1(api, id);
  await json(await api.post('api/test/shift-step', { data: { projectId: id, minutes: 30 } }));
  await json(await api.post(`api/projects/${id}/advance`));
  const admin = await login('yamamoto');
  const u = await json<UsageView>(await admin.get('api/admin/usage'));
  const row = u.rows.find((r) => r.projectId === id);
  expect(row?.cells[0].hours).toBe(0.5);
  expect(row?.cells[1].inProgress).toBe(true);
});

test('AC-74・AC-130 AI への問い合わせは設定した接続先（Microsoft Foundry のエンドポイントと使うデプロイと API バージョン）にだけ送られ、業務データの中身が入る', async () => {
  const api = await login('sato');
  const admin = await login('yamamoto');
  await saveAi(admin, 'foundry', { endpoint: 'https://gateway-74.example.com/', apiVersion: '2024-02-01', deployments: 'claude-other, claude-factory', model: 'claude-factory', apiKey: 'k-74' });
  try {
    await api.delete('api/test/fake/calls');
    const id = await driveTo(api, 2);
    await done(api, await api.post(`api/projects/${id}/interview/density`, { data: { density: 'min' } }));
    const calls = (await (await api.get('api/test/fake/calls')).json()) as { kind: string; provider: string; endpoint: string; model: string; apiVersion: string; prompt: string }[];
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) {
      expect(c.provider).toBe('foundry');
      expect(c.endpoint).toBe('https://gateway-74.example.com'); // 末尾の / は外して持つ（B-159）
      expect(c.model).toBe('claude-factory');
      expect(c.apiVersion).toBe('2024-02-01');
    }
    const q = calls.find((c) => c.kind === 'questions');
    expect(q?.prompt).toContain('プロジェクター 01,AV 機器,会議室 3,在庫');
    expect(q?.prompt).toContain('L-002,E-005,田中 健');
  } finally {
    await saveAi(admin, 'anthropic', SAMPLE_AI);
  }
});

test('AC-230 プロキシの設定は管理者だけが扱い、ホストとポート番号の形を確かめ、認証を使うときだけ ID とパスワードを要し、パスワードを入れ直したときだけ保存し、パスワードの値を返さず、プロキシを通す接続を「未確認」に戻す', async () => {
  const admin = await login('yamamoto');
  const member = await login('sato');
  const put = (data: Record<string, unknown>) => admin.put('api/admin/proxy', { data: { password: PASSWORD, ...data } });
  const base = { host: 'proxy.example.com', port: 8080 };
  const direct = await saveAi(admin, 'anthropic', { model: 'claude-opus-5-5', apiKey: 'k-217' }, false, 'プロキシを通さない 217');
  await saveAi(admin, 'anthropic', { ...SAMPLE_AI, useProxy: true }); // B-170 プロキシを通す接続
  try {
    expect((await member.get('api/admin/proxy')).status()).toBe(403); // BR-20
    expect(await json(await admin.get('api/admin/proxy'))).toBeNull();
    expect((await put({ ...base, host: 'http://proxy.example.com' })).status()).toBe(400);
    expect((await put({ ...base, port: 99999 })).status()).toBe(400);
    expect((await put({ ...base, port: '' })).status()).toBe(400);
    expect((await put({ ...base, useAuth: true, username: '', proxyPassword: 'x' })).status()).toBe(400); // B-165 認証を使うなら ID が要る
    expect((await put({ ...base, useAuth: true, username: 'svc' })).status()).toBe(400); // パスワードがない
    expect((await put({ ...base, password: 'wrong-password' })).status()).toBe(422); // BR-33
    expect(await json(await admin.get('api/admin/proxy'))).toBeNull();
    // 認証を使わないときは、ID とパスワードを送っても持たない
    expect(await json(await put({ ...base, useAuth: false, username: 'svc', proxyPassword: 'ignored' }))).toMatchObject({ host: 'proxy.example.com', port: 8080, username: null, hasPassword: false });
    const saved = await json<Record<string, unknown>>(await put({ ...base, port: '3128', useAuth: true, username: 'svc', proxyPassword: 'proxy-pass-217' }));
    expect(saved).toMatchObject({ host: 'proxy.example.com', port: 3128, username: 'svc', hasPassword: true });
    expect(saved.providers).toBeUndefined(); // B-170 プロキシを使う接続はタブ「プロキシ」で持たない
    expect(await (await admin.get('api/admin/proxy')).text()).not.toContain('proxy-pass-217');
    // 保存済みのパスワードは、空のまま保存し直しても残る
    expect(await json(await put({ ...base, useAuth: true, username: 'svc' }))).toMatchObject({ hasPassword: true });
    expect((await aiByName(admin, 'Anthropic'))?.verifiedAt).toBeNull(); // BR-26 プロキシを通す接続だけ「未確認」に戻る（B-170）
    expect((await aiByName(admin, direct.name))?.verifiedAt).not.toBeNull();
    // 認証を外すと ID とパスワードが消え、ホストを空にすると設定がなくなる（B-165）
    expect(await json(await put({ ...base, useAuth: false }))).toMatchObject({ username: null, hasPassword: false });
    expect(await json(await put({ host: '' }))).toBeNull();
  } finally {
    await json(await put({ host: '' }));
    await saveAi(admin, 'anthropic', { ...SAMPLE_AI, useProxy: false });
    await json(await admin.delete(`api/admin/ai-settings/${direct.id}`, { data: { password: PASSWORD } }));
  }
});

test('AC-232 GitHub の設定は管理者だけが扱い、使うときは Organization とトークンを要し、パスワードを入れ直したときだけ保存し、トークンの値を返さない', async () => {
  const admin = await login('yamamoto');
  const member = await login('sato');
  const put = (data: Record<string, unknown>) => admin.put('api/admin/github', { data: { password: PASSWORD, ...data } });
  try {
    expect((await member.get('api/admin/github')).status()).toBe(403); // BR-20
    expect((await member.put('api/admin/github', { data: { enabled: false, password: PASSWORD } })).status()).toBe(403);
    expect(await json(await admin.get('api/admin/github'))).toMatchObject({ enabled: true, hasToken: false, updatedAt: null }); // まだ保存していなければ使う（B-167 より前と同じ）
    expect((await put({ enabled: true, org: '-bad', token: 't' })).status()).toBe(400);
    expect((await put({ enabled: true, org: 'a'.repeat(40), token: 't' })).status()).toBe(400);
    expect((await put({ enabled: true, org: 'example-corp' })).status()).toBe(400); // トークンがない
    expect((await put({ enabled: true, org: 'example-corp', token: 'ghp-219', password: 'wrong-password' })).status()).toBe(422); // BR-33
    expect((await admin.post('api/admin/github/test', { data: { org: 'example-corp', token: 'ghp-219', password: 'wrong-password' } })).status()).toBe(422);
    expect(await json(await admin.post('api/admin/github/test', { data: { org: 'example-corp', token: 'ghp-219', password: PASSWORD } }))).toMatchObject({ ok: true });
    expect(await json(await admin.get('api/admin/github'))).toMatchObject({ updatedAt: null }); // 確かめても保存しない
    expect(await json(await put({ enabled: true, org: 'example-corp', token: 'ghp-219' }))).toMatchObject({ enabled: true, org: 'example-corp', hasToken: true });
    expect(await (await admin.get('api/admin/github')).text()).not.toContain('ghp-219');
    // 保存済みのトークンは、空のまま保存し直しても残る。外しても Organization とトークンは残す
    expect(await json(await put({ enabled: true, org: 'example-corp' }))).toMatchObject({ hasToken: true });
    expect(await json(await put({ enabled: false, org: 'example-corp' }))).toMatchObject({ enabled: false, org: 'example-corp', hasToken: true });
  } finally {
    await json(await put({ enabled: true, org: 'example-corp' }));
  }
});

test('AC-231 GitHub を使わないと、内容のチェックでリポジトリを作らず push もしない。使うに切り替えると、次に履歴を残したときにリポジトリを作り、それまでの履歴をすべて送る', async () => {
  const admin = await login('yamamoto');
  const api = await login('sato');
  const put = (data: Record<string, unknown>) => admin.put('api/admin/github', { data: { password: PASSWORD, org: 'example-corp', token: 'ghp-218', ...data } });
  try {
    await json(await put({ enabled: false }));
    const id = await driveTo(api, 2);
    const p = await project(api, id);
    expect(p.checked).toBe(true);
    expect(p.refs.repoName).toBeNull();
    expect(fs.existsSync(remote(p.folder))).toBe(false);
    const wsDir = path.join(TEST_DIR, 'workspaces', `p${id}`);
    expect(git(wsDir, ['remote']).trim()).toBe(''); // 宛先もない
    expect((await json<HistoryView[]>(await api.get(`api/projects/${id}/history`))).length).toBeGreaterThan(0); // 履歴は残る
    // 使うに切り替えて、次に履歴を残すと、リポジトリができてすべての履歴が入る
    await json(await put({ enabled: true }));
    await done(api, await api.post(`api/projects/${id}/interview/density`, { data: { density: 'min' } }));
    await expect.poll(() => fs.existsSync(remote(p.folder)) && git(remote(p.folder), ['rev-list', '--count', 'main']).trim(), { timeout: 15_000 })
      .toBe(git(wsDir, ['rev-list', '--count', 'main']).trim());
    expect((await project(api, id)).refs.repoName).toBe(p.folder);
  } finally {
    await json(await put({ enabled: true }));
  }
});

test('AC-233 リポジトリの宛先と .git/config にトークンが入らない。前に宛先に書いたトークンは書き直される', async () => {
  const admin = await login('yamamoto');
  const api = await login('sato');
  const id = await driveTo(api, 2);
  const wsDir = path.join(TEST_DIR, 'workspaces', `p${id}`);
  const bare = git(wsDir, ['remote', 'get-url', 'origin']).trim();
  expect(fs.readFileSync(path.join(wsDir, '.git', 'config'), 'utf8')).not.toContain('x-access-token');
  // B-167 より前の形の宛先にしておき、設定を読み直す（起動したときと同じ処理）と、トークンが消える
  git(wsDir, ['remote', 'set-url', 'origin', 'https://x-access-token:ghp-old-220@github.com/example-corp/app.git']);
  try {
    await json(await admin.put('api/admin/github', { data: { password: PASSWORD, enabled: true, org: 'example-corp' } }));
    expect(git(wsDir, ['remote', 'get-url', 'origin']).trim()).toBe('https://github.com/example-corp/app.git');
    expect(fs.readFileSync(path.join(wsDir, '.git', 'config'), 'utf8')).not.toContain('ghp-old-220');
  } finally {
    git(wsDir, ['remote', 'set-url', 'origin', bare]);
  }
});

test('AC-235 AI が作るはずのファイルを作らずに終わると、プロトタイプ企画書の作成・プロトタイプの作成と修正は失敗し、段階・版・履歴は変わらない', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 2);
  await done(api, await api.post(`api/projects/${id}/interview/density`, { data: { density: 'min' } }));
  await json(await api.post(`api/projects/${id}/interview/start`));
  for (;;) {
    const iv = await json<InterviewView>(await api.get(`api/projects/${id}/interview`));
    const q = iv.questions.find((x) => x.answer === null);
    if (!q) break;
    await json(await api.post(`api/projects/${id}/interview/answers`, { data: { questionId: q.id, choices: [q.options[0]], free: '' } }));
  }
  await json(await api.post(`api/projects/${id}/interview/finish`));
  const count = async () => (await json<HistoryView[]>(await api.get(`api/projects/${id}/history`))).length;
  const h0 = await count();
  const fails = async (kind: string, res: ReturnType<typeof api.post>, file: string) => {
    await omit(api, kind); // 偽の AI が何も書かずに成功で終わる（B-168 の本物の AI と同じ）
    try {
      const j = await waitJob(api, await res);
      expect(j.status).toBe('failed');
      expect(j.error).toContain(`AI が ${file}`);
      expect(j.error).toContain('を作りませんでした');
    } finally {
      await omit(api, null);
    }
  };
  await fails('planningDocs', api.post(`api/projects/${id}/interview/planning-docs`), 'docs/プロトタイプ_企画書（備品管理アプリ）.md・docs/プロトタイプ_インタビュー記録.md');
  expect(await count()).toBe(h0);
  await done(api, await api.post(`api/projects/${id}/interview/planning-docs`));
  await json(await api.post(`api/projects/${id}/advance`));
  await json(await api.post(`api/projects/${id}/intro`));
  await json(await api.put(`api/projects/${id}/design-system`, { data: { designSystem: 'spindle' } }));
  const h1 = await count();
  await fails('prototype', api.post(`api/projects/${id}/prototype`), 'docs/プロトタイプ_画面イメージ/index.html');
  expect((await project(api, id)).protoVersion).toBe(0);
  expect(await count()).toBe(h1);
  await done(api, await api.post(`api/projects/${id}/prototype`));
  await json(await api.post(`api/projects/${id}/prototype/next`));
  await json(await api.post(`api/projects/${id}/prototype/next`));
  // 直すときは、画面のファイルを変えずに終わると失敗にする
  await fails('prototype', api.post(`api/projects/${id}/prototype/fixes`, { data: { text: '返却予定日を過ぎた行を赤くする' } }), 'docs/プロトタイプ_画面イメージ/index.html');
  expect((await project(api, id)).protoVersion).toBe(1);
});

test('AC-189 プロトタイプのファイルがないと、開けるかの確かめが理由を返し、コンソールにエラーの行が残る。あれば開ける', async () => {
  const api = await login('sato');
  const admin = await login('yamamoto');
  const id = await driveTo(api, 3);
  await makePrototype(api, id);
  expect(await json(await api.get(`api/projects/${id}/prototype/check`))).toEqual({ ok: true });
  expect(await json(await admin.get(`api/projects/${id}/prototype/check`))).toEqual({ ok: true }); // 管理者は読むだけで開ける（BR-02）
  expect((await (await login('tanaka')).get(`api/projects/${id}/prototype/check`)).status()).toBe(404); // ほかの人には見せない
  const file = path.join(TEST_DIR, 'workspaces', `p${id}`, 'docs/プロトタイプ_画面イメージ/index.html');
  const html = fs.readFileSync(file, 'utf8');
  fs.rmSync(file);
  try {
    const r = await json<{ ok: boolean; reason: string }>(await api.get(`api/projects/${id}/prototype/check`));
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('プロトタイプの画面のファイル（docs/プロトタイプ_画面イメージ/index.html）がありません');
    const lines = JSON.stringify(await json(await admin.get('api/admin/console')));
    expect(lines).toContain(`プロトタイプを開けません project=${id}`);
  } finally {
    fs.writeFileSync(file, html);
  }
});

test('AC-22 ログインしないと 401。正しい ID とパスワードで一覧。誤りなら文言', async () => {
  const anon = await request.newContext({ baseURL: BASE });
  expect((await anon.get('api/projects')).status()).toBe(401);
  const bad = await anon.post('api/auth/login', { data: { loginId: 'sato', password: 'wrong-password' } });
  expect(bad.status()).toBe(401);
  expect((await bad.json()).error).toBe('ログイン ID かパスワードが違います');
  const api = await login('sato');
  const list = await json<unknown[]>(await api.get('api/projects'));
  expect(list.length).toBeGreaterThan(0);
});

test('AC-28 誤った API キーの接続の確かめは失敗し、接続は保存されない', async () => {
  const admin = await login('yamamoto');
  const before = await json<AiSettingView[]>(await admin.get('api/admin/ai-settings'));
  const r = await json<{ ok: boolean; message: string }>(await admin.post('api/admin/ai-settings/test', { data: { provider: 'foundry', endpoint: 'https://x.example.com', deployments: 'd', model: 'd', apiKey: 'bad-key', password: PASSWORD } }));
  expect(r.ok).toBe(false);
  expect(r.message).toContain('接続できませんでした。');
  expect(await json<AiSettingView[]>(await admin.get('api/admin/ai-settings'))).toEqual(before);
});

test('AC-34 プロトタイプの修正で、履歴とリポジトリの記録が 1 件ずつ増える', async () => {
  const api = await login('sato');
  const id3 = await driveTo(api, 3);
  await makePrototype(api, id3);
  const p = await project(api, id3);
  const histBefore = (await json<HistoryView[]>(await api.get(`api/projects/${id3}/history`))).length;
  const commitsBefore = Number(git(remote(p.folder), ['rev-list', '--count', 'main']).trim());
  await done(api, await api.post(`api/projects/${id3}/prototype/fixes`, { data: { text: '返却予定日を過ぎた行を赤くする' } }));
  const hist = await json<HistoryView[]>(await api.get(`api/projects/${id3}/history`));
  expect(hist.length).toBe(histBefore + 1);
  expect(hist[0].text).toBe('プロトタイプの版 2（返却予定日を過ぎた行を赤くする）');
  expect(Number(git(remote(p.folder), ['rev-list', '--count', 'main']).trim())).toBe(commitsBefore + 1);
  expect(git(remote(p.folder), ['log', '-1', '--format=%s', 'main']).trim()).toBe('プロトタイプの版 2（返却予定日を過ぎた行を赤くする）');
});

test('AC-35 プロジェクト名と同じ名前のリポジトリに、docs/ と data/業務データ/ の構成でファイルが入る', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 2);
  const p = await project(api, id);
  const files = git(remote(p.folder), ['ls-tree', '-r', '--name-only', 'main']).split('\n');
  expect(files).toContain('docs/アプリ原案/アプリ原案_備品管理.md');
  expect(files).toContain('data/業務データ/備品台帳.csv');
  expect(files).toContain('data/業務データ/貸出記録.xlsx');
});

test('AC-134 スターターキットがリポジトリに入り、AI の処理の前に足りないファイルだけが足される', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 2);
  const p = await project(api, id);
  const files = git(remote(p.folder), ['ls-tree', '-r', '--name-only', 'main']).split('\n');
  for (const f of ['CLAUDE.md', '.claude/skills/planning-interview/SKILL.md', '.claude/skills/create-prototype/SKILL.md', 'docs/requirements-design-template.md']) expect(files).toContain(f);
  const md = git(remote(p.folder), ['show', 'main:CLAUDE.md']);
  expect(md).toContain('# 備品管理アプリ（0→1 のフェーズ: プロトタイピング）');
  expect(md).not.toContain('{アプリ名}');
  // CLAUDE.md を書き換え、スキルを 1 つ消してから AI の処理をする
  const wsDir = path.join(TEST_DIR, 'workspaces', `p${id}`);
  fs.writeFileSync(path.join(wsDir, 'CLAUDE.md'), '# 書き換えた CLAUDE.md\n');
  fs.rmSync(path.join(wsDir, '.claude/skills/create-prototype/SKILL.md'));
  await done(api, await api.post(`api/projects/${id}/interview/density`, { data: { density: 'min' } }));
  expect(fs.readFileSync(path.join(wsDir, 'CLAUDE.md'), 'utf8')).toBe('# 書き換えた CLAUDE.md\n');
  expect(fs.existsSync(path.join(wsDir, '.claude/skills/create-prototype/SKILL.md'))).toBe(true);
});

// 2. で密度「最小」を選び、すべての質問に答える（段階「質問に答える」のまま。B-129）
async function answerInterview(api: APIRequestContext, id: number): Promise<InterviewView> {
  await done(api, await api.post(`api/projects/${id}/interview/density`, { data: { density: 'min' } }));
  await json(await api.post(`api/projects/${id}/interview/start`));
  let iv = await json<InterviewView>(await api.get(`api/projects/${id}/interview`));
  for (const q of iv.questions) iv = await json<InterviewView>(await api.post(`api/projects/${id}/interview/answers`, { data: { questionId: q.id, choices: [q.options[0]], free: '' } }));
  return iv;
}

test('AC-41 最後の質問に答えても企画書は作られず、段階「プロトタイプ企画書の作成」で作ると、企画書とインタビュー記録ができ、答えがすべて入る', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 2);
  const p = await project(api, id);
  const iv = await answerInterview(api, id);
  expect(iv.left).toBe(0);
  const wsDir = path.join(TEST_DIR, 'workspaces', `p${id}`);
  expect(fs.existsSync(path.join(wsDir, 'docs/プロトタイプ_インタビュー記録.md'))).toBe(false);
  expect((await project(api, id)).runningJobId).toBeNull();
  await makePlanningDocs(api, id);
  const log = git(remote(p.folder), ['show', 'main:docs/プロトタイプ_インタビュー記録.md']);
  for (const q of iv.questions) expect(log).toContain(`| ${q.text} | ${q.answer} |`);
  expect(git(remote(p.folder), ['ls-tree', '-r', '--name-only', 'main'])).toContain(`docs/プロトタイプ_企画書（${p.appName}）.md`);
});

test('AC-244 4. の 2 つ目の段階のガイドと、2. の 4 つ目の段階の名前が、見直した文言になっている（B-178・B-183）', async () => {
  const api = await login('sato');
  expect((await project(api, await driveTo(api, 2))).stageNames[3]).toBe('プロトタイプ企画書の作成');
  await json(await api.post('api/test/fake', { data: { specsQuestions: 2 } }));
  try {
    const id = await driveTo(api, 4);
    const v = await project(api, id);
    expect([v.step, v.stageNames.slice(0, 2)]).toEqual([4, ['要件・設計に関するインタビュー内容の分析', '要件・設計に関するインタビュー']]);
    await done(api, await api.post(`api/projects/${id}/specs`));
    const ask = await json<ProjectView>(await api.post(`api/projects/${id}/specs/start`));
    expect(ask.stageShown).toBe(1);
    expect(ask.guide.startsWith('要件定義書・設計書を作成するために不足している情報について、インタビュー形式で 1 問ずつ回答していただきます。')).toBe(true);
  } finally {
    await json(await api.post('api/test/fake', { data: { specsQuestions: 0 } }));
  }
});

test('AC-187 答えていない質問があるとプロトタイプ企画書の作成に進めず、作る前は 2. を終えられない（BR-06）', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 2);
  await done(api, await api.post(`api/projects/${id}/interview/density`, { data: { density: 'min' } }));
  await json(await api.post(`api/projects/${id}/interview/start`));
  const qs = (await json<InterviewView>(await api.get(`api/projects/${id}/interview`))).questions;
  await json(await api.post(`api/projects/${id}/interview/answers`, { data: { questionId: qs[0].id, choices: [qs[0].options[0]], free: '' } }));
  expect((await api.post(`api/projects/${id}/interview/finish`)).status()).toBe(422);
  expect((await api.post(`api/projects/${id}/interview/planning-docs`)).status()).toBe(422);
  for (const q of qs.slice(1)) await json(await api.post(`api/projects/${id}/interview/answers`, { data: { questionId: q.id, choices: [q.options[0]], free: '' } }));
  expect((await project(api, id)).canAdvance).toBe(false);
  expect((await api.post(`api/projects/${id}/advance`)).status()).toBe(422);
  const v = await json<ProjectView>(await api.post(`api/projects/${id}/interview/finish`));
  expect([v.stage, v.stageNames[3], v.canAdvance]).toEqual([3, 'プロトタイプ企画書の作成', false]);
  expect((await api.post(`api/projects/${id}/advance`)).status()).toBe(422);
  await done(api, await api.post(`api/projects/${id}/interview/planning-docs`));
  expect((await project(api, id)).canAdvance).toBe(true);
  expect((await api.post(`api/projects/${id}/interview/planning-docs`)).status()).toBe(422); // 作った後はもう作らない
  expect((await json<ProjectView>(await api.post(`api/projects/${id}/advance`))).step).toBe(3);
});

test('AC-188 デザインシステムを選ぶ前はプロトタイプを作れず、作る前は次の段階に進めない', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 3);
  expect((await project(api, id)).stageNames).toEqual(['デザインシステムの選択', 'プロトタイプの作成', 'プロトタイプの動作確認', 'プロトタイプの修正']);
  expect((await api.post(`api/projects/${id}/prototype`)).status()).toBe(422);
  expect((await api.put(`api/projects/${id}/design-system`, { data: { designSystem: 'nothing' } })).status()).toBe(400);
  const v = await json<ProjectView>(await api.put(`api/projects/${id}/design-system`, { data: { designSystem: 'material' } }));
  expect([v.stage, v.designSystem]).toEqual([1, 'material']);
  expect((await api.post(`api/projects/${id}/prototype/next`)).status()).toBe(422);
  expect((await api.post(`api/projects/${id}/advance`)).status()).toBe(422);
  await done(api, await api.post(`api/projects/${id}/prototype`));
  const made = await project(api, id);
  expect([made.stage, made.protoVersion, made.canAdvance]).toEqual([1, 1, false]);
  expect((await api.put(`api/projects/${id}/design-system`, { data: { designSystem: null } })).status()).toBe(422); // 作った後は 1 段目に戻らない
  const check = await json<ProjectView>(await api.post(`api/projects/${id}/prototype/next`));
  expect([check.stage, check.canAdvance]).toEqual([2, false]); // 段階「プロトタイプの動作確認」
  expect((await api.post(`api/projects/${id}/prototype/fixes`, { data: { text: '直す' } })).status()).toBe(422); // 直すのは 4 段目だけ
  const fix = await json<ProjectView>(await api.post(`api/projects/${id}/prototype/next`));
  expect([fix.stage, fix.canAdvance]).toEqual([3, true]);
  expect((await api.post(`api/projects/${id}/prototype/next`)).status()).toBe(422);
});

test('AC-190 リポジトリのファイルの一覧・中身・zip は作った人と管理者だけが読め、一覧にないパスは 404', async () => {
  const sato = await login('sato');
  const id = await driveTo(sato, 3);
  const files = await json<{ path: string; size: number }[]>(await sato.get(`api/projects/${id}/repo/files`));
  const rec = files.find((f) => f.path === 'docs/プロトタイプ_インタビュー記録.md');
  expect(rec?.size).toBeGreaterThan(0);
  const url = `api/projects/${id}/repo/file?path=${encodeURIComponent('docs/プロトタイプ_インタビュー記録.md')}`;
  const body = await sato.get(url);
  expect(body.status()).toBe(200);
  expect(body.headers()['content-type']).toContain('application/octet-stream'); // AI が作った HTML をソフトウェアファウンドリのオリジンで開かせない
  expect(await body.text()).toContain('# プロトタイプ_インタビュー記録');
  expect((await sato.get(`${url}&download=1`)).headers()['content-disposition']).toContain('inline'); // B-175 1 つずつのダウンロードはなくした
  const zip = await sato.get(`api/projects/${id}/repo/archive`);
  expect(zip.status()).toBe(200);
  expect((await zip.body()).subarray(0, 2).toString()).toBe('PK');
  const admin = await login('yamamoto');
  expect((await admin.get(url)).status()).toBe(200);
  const tanaka = await login('tanaka');
  for (const u of [`api/projects/${id}/repo/files`, url, `api/projects/${id}/repo/archive`]) expect((await tanaka.get(u)).status()).toBe(404);
  for (const bad of ['../../app.db', 'docs/ない.md', '.git/config']) expect((await sato.get(`api/projects/${id}/repo/file?path=${encodeURIComponent(bad)}`)).status()).toBe(404);
});

test('AC-49 4. で要件定義書・設計書の 8 つと CLAUDE.md ができる。質問は 10 問まで', async () => {
  const api = await login('sato');
  await json(await api.post('api/test/fake', { data: { specsQuestions: 15 } }));
  try {
    const id = await driveTo(api, 4);
    await done(api, await api.post(`api/projects/${id}/specs`));
    const qs = await json<InterviewView>(await api.get(`api/projects/${id}/specs/questions`));
    expect(qs.total).toBeLessThanOrEqual(10);
    expect(qs.total).toBeGreaterThan(0);
    await json(await api.post(`api/projects/${id}/specs/start`)); // B-183
    for (const q of qs.questions) {
      const res = await api.post(`api/projects/${id}/specs/answers`, { data: { questionId: q.id, choices: [q.options[0]], free: '', phase: '1→10' } });
      if (res.status() === 202) await done(api, res); else await json(res);
    }
    const p = await project(api, id);
    const files = git(remote(p.folder), ['ls-tree', '-r', '--name-only', 'main']);
    for (const f of ['PRD', 'design-features', 'design-architecture', 'design-data-model', 'implementation', 'coding-conventions', 'security', 'backlog']) expect(files).toContain(`docs/${f}.md`);
    expect(files).toContain('CLAUDE.md');
    expect(files).toContain('docs/質疑の記録.md');
  } finally {
    await json(await api.post('api/test/fake', { data: { specsQuestions: 0 } }));
  }
});

test('AC-93 「未決事項にする」とほかの選択肢を一緒に送ると 422。質問にない選択肢も 422（BR-28）', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 2);
  await done(api, await api.post(`api/projects/${id}/interview/density`, { data: { density: 'min' } }));
  await json(await api.post(`api/projects/${id}/interview/start`));
  const iv = await json<InterviewView>(await api.get(`api/projects/${id}/interview`));
  const q = iv.questions[0];
  const send = (choices: string[], free = '') => api.post(`api/projects/${id}/interview/answers`, { data: { questionId: q.id, choices, free } });
  expect((await send([q.options[0], '未決事項にする'])).status()).toBe(422);
  expect((await send(['未決事項にする'], '補足')).status()).toBe(422);
  expect((await send(['質問にない答え'])).status()).toBe(422);
  expect((await send([])).status()).toBe(400);
  expect((await json<InterviewView>(await api.get(`api/projects/${id}/interview`))).questions[0].answer).toBeNull();
  const ok = await json<InterviewView>(await send([q.options[1], q.options[0]], '補足'));
  expect(ok.questions[0].answer).toBe(`${q.options[0]}、${q.options[1]}、補足`);
});

test('AC-106 すべての質問に答える前は答え直せ、答えた後は 422 で答えは変わらない（BR-30）', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 2);
  await done(api, await api.post(`api/projects/${id}/interview/density`, { data: { density: 'min' } }));
  await json(await api.post(`api/projects/${id}/interview/start`));
  const qs = (await json<InterviewView>(await api.get(`api/projects/${id}/interview`))).questions;
  const send = (i: number, choices: string[]) => api.post(`api/projects/${id}/interview/answers`, { data: { questionId: qs[i].id, choices, free: '' } });
  await json(await send(0, [qs[0].options[0]]));
  const again = await json<InterviewView>(await send(0, [qs[0].options[1]]));
  expect(again.questions[0].answer).toBe(qs[0].options[1]);
  expect(again.left).toBe(qs.length - 1);
  for (let i = 1; i < qs.length - 1; i++) await json(await send(i, [qs[i].options[0]]));
  await json(await send(qs.length - 1, [qs[qs.length - 1].options[0]]));
  expect((await send(0, [qs[0].options[0]])).status()).toBe(422);
  expect((await json<InterviewView>(await api.get(`api/projects/${id}/interview`))).questions[0].answer).toBe(qs[0].options[1]);
});

test('AC-108 管理者には説明が自動で出ず、記録は 403。閉じた後に履歴で戻しても、そのステップの説明は出ない（BR-31）', async () => {
  const api = await login('sato');
  const admin = await login('yamamoto');
  const id = await driveTo(api, 3); // 3. の説明は見せたことになっている
  await makePrototype(api, id);
  const p = await json<ProjectView>(await api.post(`api/projects/${id}/advance`));
  expect(p.showIntro).toBe(true);
  expect(p.intro.title).toBe('4. 要件定義・設計を始めます');
  expect(p.intro.flow.map((f) => f.name)).toEqual(['要件・設計に関するインタビュー内容の分析', '要件・設計に関するインタビュー', '要件定義書', 'データモデル設計書', 'テスト項目']); // B-183・B-184
  expect((await json<ProjectView>(await admin.get(`api/projects/${id}`))).showIntro).toBe(false);
  expect((await admin.post(`api/projects/${id}/intro`)).status()).toBe(403);
  const hist = await json<HistoryView[]>(await api.get(`api/projects/${id}/history`));
  const seen = await json<ProjectView>(await api.post(`api/projects/${id}/intro`));
  expect(seen.showIntro).toBe(false);
  expect(seen.updatedAt).toBe(p.updatedAt); // 履歴に残さず、最終更新も変えない
  expect(await json<HistoryView[]>(await api.get(`api/projects/${id}/history`))).toHaveLength(hist.length);
  const at3 = hist.find((h) => h.step === 3) as HistoryView;
  const back = await json<ProjectView>(await api.post(`api/projects/${id}/history/${at3.id}/restore`, { data: { password: PASSWORD } }));
  expect(back.step).toBe(3);
  expect(back.showIntro).toBe(false);
});

test('AC-69 AI の処理が失敗すると、ステップ・段階は前のままで理由が返る', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 5);
  await json(await api.post('api/test/fake', { data: { fail: 'plan' } }));
  try {
    const before = await project(api, id);
    const j = await waitJob(api, await api.post(`api/projects/${id}/plan`));
    expect(j.status).toBe('failed');
    expect(j.error).toContain('AI の処理が途中で止まりました。もう一度お試しください。');
    expect(j.error).toContain('偽の AI が失敗を返しました');
    const after = await project(api, id);
    expect([after.step, after.stage]).toEqual([before.step, before.stage]);
  } finally {
    await json(await api.post('api/test/fake', { data: { fail: null } }));
  }
});

test('AC-70 .exe は 400、21 MB の Excel は 413。何も置かれない', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 1);
  const before = (await project(api, id)).files.length;
  const exe = await upload(api, id, 'draft', [{ name: 'setup.exe', buffer: Buffer.from('MZ') }]);
  expect(exe.status()).toBe(400);
  const big = await upload(api, id, 'data', [{ name: '大きい.xlsx', buffer: Buffer.alloc(21 * 1024 * 1024, 1) }]);
  expect(big.status()).toBe(413);
  const broken = await upload(api, id, 'data', [sample('備品台帳.csv'), { name: '壊れた.xlsx', buffer: Buffer.from('not an excel') }]);
  expect(broken.status()).toBe(400);
  expect((await broken.json()).error).toBe('業務データを読めませんでした。');
  expect((await project(api, id)).files.length).toBe(before);
});

test('AC-71 ログにパスワード・API キー・業務データのセルの値が出ない', async () => {
  const logFile = path.join(TEST_DIR, 'backend.log');
  const admin = await login('yamamoto');
  await saveAi(admin, 'anthropic', { model: 'claude-opus-5-5', apiKey: 'log-check-key-987' });
  const api = await login('sato');
  const id = await driveTo(api, 1);
  await json(await upload(api, id, 'data', [{ name: '秘密.xlsx', buffer: makeXlsx([['氏名'], ['ログに出ない値-XYZ']]) }]), 201);
  await done(api, await api.post(`api/projects/${id}/check`));
  await saveAi(admin, 'anthropic', SAMPLE_AI);
  const log = fs.readFileSync(logFile, 'utf8');
  for (const s of ['sample-pass-1234', 'log-check-key-987', 'sample-key', 'ログに出ない値-XYZ', 'プロジェクター 01']) expect(log).not.toContain(s);
});

test('AC-12 の前提（API）: 通らない受け入れ条件があると、確かめるまで進めない', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 'release', { failing: 1 });
  const p = await project(api, id);
  expect(p.failingAcceptance).toBe(1);
  const rel = await deploy(api, id);
  expect(rel.failingAcceptance.map((f) => f.code)).toEqual(['AC-01']);
  await json(await api.post(`api/projects/${id}/releases/${rel.id}/opened`));
  await json(await api.put(`api/projects/${id}/releases/${rel.id}/check`, { data: { checked: true } }));
  expect((await api.post(`api/projects/${id}/advance`)).status()).toBe(422);
  await json(await api.put(`api/projects/${id}/releases/${rel.id}/check`, { data: { acceptanceAck: true } }));
  expect((await json<ProjectView>(await api.post(`api/projects/${id}/advance`))).step).toBe(6);
});

test('UserCreated の仮のパスワードで登録した人は、変えるまで一覧を開けない（API）', async () => {
  const admin = await login('yamamoto');
  const c = await json<UserCreated>(await admin.post('api/admin/users', { data: { loginId: uniq('u'), name: '鈴木 一郎', role: 'member', password: PASSWORD } }), 201);
  const ctx = await login(c.user.loginId, c.temporaryPassword);
  expect((await ctx.get('api/projects')).status()).toBe(403);
  await json(await ctx.post('api/auth/password', { data: { currentPassword: c.temporaryPassword, newPassword: 'new-password-123456' } }), 204);
  expect((await ctx.get('api/projects')).status()).toBe(200);
});

test('AC-76 使う接続が「未確認」（プロキシの設定を保存し直した後）のあいだは AI を使う操作が 409、その接続を確かめると通る', async () => {
  const api = await login('sato');
  const admin = await login('yamamoto');
  const id = await driveTo(api, 1);
  const s = await saveAi(admin, 'anthropic', { ...SAMPLE_AI, useProxy: true });
  try {
    await json(await admin.put('api/admin/proxy', { data: { host: 'proxy-76.example.com', port: 8080, password: PASSWORD } }));
    const blocked = await api.post(`api/projects/${id}/check`);
    expect(blocked.status()).toBe(409);
    expect((await blocked.json()).error).toBe('生成 AI の接続が確認できていません。管理者に設定を頼んでください');
    expect((await project(api, id)).aiReady).toBe(false);
    const r = await json<{ ok: boolean }>(await admin.post(`api/admin/ai-settings/${s.id}/test`, { data: { password: PASSWORD } }));
    expect(r.ok).toBe(true);
    await done(api, await api.post(`api/projects/${id}/check`));
    expect((await project(api, id)).checked).toBe(true);
  } finally {
    await json(await admin.put('api/admin/proxy', { data: { host: '', password: PASSWORD } }));
    await saveAi(admin, 'anthropic', { ...SAMPLE_AI, useProxy: false });
  }
});

test('AC-77 接続できない API キーが保存されていると、起動時の確かめで「接続できませんでした」になり、AI の操作は 409', async () => {
  const api = await login('sato');
  const admin = await login('yamamoto');
  const id = await driveTo(api, 1);
  try {
    await breakAiKey(admin, (await aiByName(admin, 'Anthropic'))?.id ?? 0); // 保存した後に API キーが使えなくなった
    const factory = (await json<AiSettingView[]>(await admin.get('api/admin/ai-settings'))).find((s) => s.active);
    expect(factory?.verifiedAt).toBeNull();
    expect(factory?.verifyError).toContain('API キーが正しくありません');
    expect((await api.post(`api/projects/${id}/check`)).status()).toBe(409);
    expect((await project(api, id)).aiReady).toBe(false);
  } finally {
    await json(await api.post('api/test/fake', { data: { connFail: false } }));
    await saveAi(admin, 'anthropic', SAMPLE_AI);
  }
  expect((await project(api, id)).aiReady).toBe(true);
});

test('AC-205 生成 AI の接続が確かめられていないあいだは、プロジェクトの作成が 409（MSG-E54）で断られ、接続できると作れる', async () => {
  const api = await login('sato');
  const admin = await login('yamamoto');
  try {
    await json(await api.post('api/test/fake', { data: { connFail: true } }));
    await json(await api.post('api/test/verify-all'));
    await json(await api.post('api/test/fake', { data: { connFail: false } }));
    for (const who of [api, admin]) { // 管理者も同じ（BR-43）
      const r = await who.post('api/projects');
      expect(r.status()).toBe(409);
      expect((await r.json()).error).toBe('ソフトウェアファウンドリの設定が済んでいないため、プロジェクトを作れません。管理者に設定を頼んでください');
    }
    await saveAi(admin, 'anthropic', SAMPLE_AI);
    await json(await api.post('api/projects'), 201);
  } finally {
    await json(await api.post('api/test/fake', { data: { connFail: false } }));
    await saveAi(admin, 'anthropic', SAMPLE_AI);
  }
});

test('AC-207 アプリの作成の AI への指示に、作ったアプリのログに業務データの中身とパスワードを出さない決まりが入る', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 5);
  await done(api, await api.post(`api/projects/${id}/plan`));
  await json(await api.post(`api/projects/${id}/plan/approve`));
  await api.delete('api/test/fake/calls');
  await done(api, await api.post(`api/projects/${id}/build`));
  const calls = (await (await api.get('api/test/fake/calls')).json()) as { kind: string; prompt: string }[];
  const build = calls.find((c) => c.kind === 'build');
  expect(build?.prompt).toContain('ログ（console.log など）に、業務データの中身（行の値・氏名・社員番号など）とパスワードを出さない');
});

test('AC-88 初版でプレビューが起動しなければ、直す行が足され、処理数に数える', { tag: '@solo' }, async () => {
  const api = await login('sato');
  const id = await driveTo(api, 5);
  await done(api, await api.post(`api/projects/${id}/plan`));
  await json(await api.post('api/test/fake', { data: { brokenBuilds: 1 } }));
  await json(await api.post(`api/projects/${id}/plan/approve`)); // B-135
  const j = await done(api, await api.post(`api/projects/${id}/build`));
  // B-115 最初は資料とコードの読み取り。処理数は読み取りの行で数え、コードの作成の行では数えない
  const expected = ['資料とコードの読み取り', 'アプリのコードの作成', 'プレビューの起動', 'プレビューの修正（1 回目）', 'プレビューの再起動（1 回目）'];
  expect(j.lines.map((l) => l.text)).toEqual(expected); // B-042 最後の結果の行は置かない
  expect(j.lines.filter((l) => l.counts).map((l) => l.text)).toEqual(expected.filter((t) => t !== 'アプリのコードの作成'));
  expect(j.lines.every((l) => l.state === 'done')).toBe(true);
  expect(j.percent).toBe(100);
});

// B-116 処理が終わるまで、動いているあいだの % と見込み時間を取る
async function watchJob(api: APIRequestContext, jobId: number): Promise<{ job: JobView; seen: JobView[] }> {
  const seen: JobView[] = [];
  let j: JobView;
  do {
    j = await json<JobView>(await api.get(`api/jobs/${jobId}`));
    if (j.status === 'running') seen.push(j);
    await new Promise((r) => setTimeout(r, 150));
  } while (j.status === 'running');
  return { job: j, seen };
}
const secondsOf = (j: JobView) => (Date.parse(j.finishedAt as string) - Date.parse(j.startedAt)) / 1000;
const rising = (xs: number[]) => xs.every((x, k) => k === 0 || x >= xs[k - 1]);

// AC-110 実装計画を直す処理（planFix）は、ほかのテストで動かさない。前の実行の実績も使わないようにしてから始める
test('AC-90・AC-110 見込み時間は、実績がなければ目安、あれば「時間 ÷ 規模」の中央値 × 規模。% は経過時間とともに増え、見込みを超えても 99% に張り付かない', async () => {
  test.setTimeout(120_000);
  const api = await login('sato');
  const id = await driveTo(api, 5);
  await done(api, await api.post(`api/projects/${id}/plan`));
  await json(await api.post('api/test/forget-jobs', { data: { kind: 'planFix' } }));
  const fixPlan = async (text: string) => (await json<{ jobId: number }>(await api.post(`api/projects/${id}/reviews/plan/0/fixes`, { data: { text } }), 202)).jobId;
  try {
    // AC-110 実績がないときは、種類ごとの目安の時間（実装計画の修正は 2 分）
    await json(await api.post('api/test/fake', { data: { delayMs: 1000 } }));
    const first = await watchJob(api, await fixPlan('作る機能に貸出の延長を足す'));
    expect(first.job.status).toBe('done');
    expect(first.seen[0].expectedSec).toBe(120);
    expect(first.seen[0].model).toBe(SAMPLE_AI.model);
    expect(first.job.percent).toBe(100);
    // AC-90 2 回目は、1 回目の「時間 ÷ 規模」× 今回の規模（実装計画の修正では PRD は変わらないので、規模は同じ）
    await json(await api.post('api/test/fake', { data: { delayMs: 2500 } })); // 見込みの 2 倍以上かける
    const second = await watchJob(api, await fixPlan('貸出の上限を足す'));
    expect(second.job.status).toBe('done');
    expect(second.seen[0].scale).toBe(first.job.scale);
    expect(second.seen[0].expectedSec).toBe(Math.max(1, Math.round(secondsOf(first.job))));
    const ps = second.seen.map((j) => j.percent);
    expect(rising(ps)).toBe(true); // 一度出した % は下げない（AC-180）
    expect(ps.some((x) => x > 10 && x < 90)).toBe(true); // 経過時間とともに増える
    // AC-110 見込みを超えると 90% からゆっくり増え、終わるまで 100% にならない
    expect(ps.some((x) => x > 90)).toBe(true);
    expect(Math.max(...ps)).toBeLessThan(99);
  } finally {
    await json(await api.post('api/test/fake', { data: { delayMs: 0 } }));
  }
});

test('AC-180 行が見込みより先に進むと、% が済んだ行の割合まで上がり、予定にない行が足されると見込みが延びる', { tag: '@solo' }, async () => {
  test.setTimeout(120_000);
  const api = await login('sato');
  const id = await driveTo(api, 4);
  await json(await api.post('api/test/forget-jobs', { data: { kind: 'specsQuestions' } })); // 見込みを目安の 3 分にする
  await json(await api.post('api/test/fake', { data: { delayMs: 300, specsQuestions: 0 } }));
  try {
    const { jobId } = await json<{ jobId: number }>(await api.post(`api/projects/${id}/specs`), 202);
    const { job, seen } = await watchJob(api, jobId);
    expect(job.status).toBe('done');
    expect(seen[0].expectedSec).toBe(180);
    // 質問がないので、続けて作る行（読み取りと 9 つのファイル）が足され、見込みが行の数の比で延びる
    expect(Math.max(...seen.map((j) => j.expectedSec))).toBe(Math.round((180 * job.lines.length) / seen[0].lines.length));
    // 経過時間は見込みのごく一部でも、済んだ行の割合まで % が上がる
    const ratio = (j: JobView) => j.lines.filter((l) => l.state === 'done').length / j.lines.length;
    const late = seen.filter((j) => ratio(j) >= 0.5 && ratio(j) <= 0.9); // 0.9 を超えると、99% にゆっくり近づく曲線に乗る
    expect(late.length).toBeGreaterThan(0);
    for (const j of late) expect(j.percent).toBeGreaterThanOrEqual(Math.floor(ratio(j) * 100));
    expect(rising(seen.map((j) => j.percent))).toBe(true);
  } finally {
    await json(await api.post('api/test/fake', { data: { delayMs: 0 } }));
  }
});

test('AC-84 アーカイブは作った人だけ、AI の処理中は 409、アーカイブすると開けず、戻すと開ける', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 5);
  expect((await (await login('tanaka')).post(`api/projects/${id}/archive`)).status()).toBe(404); // ほかの業務担当者には見せない（BR-02）
  expect((await (await login('yamamoto')).post(`api/projects/${id}/archive`)).status()).toBe(403);
  // AI の処理中（初版を作るあいだは、プレビューのコンテナの起動を待つ）
  await done(api, await api.post(`api/projects/${id}/plan`));
  await json(await api.post(`api/projects/${id}/plan/approve`)); // B-135
  const building = await api.post(`api/projects/${id}/build`);
  expect((await api.post(`api/projects/${id}/archive`)).status()).toBe(409);
  await done(api, building);
  expect((await api.post(`api/projects/${id}/archive`, { data: { password: PASSWORD } })).status()).toBe(204);
  expect((await api.get(`api/projects/${id}`)).status()).toBe(404);
  expect((await json<{ id: number }[]>(await api.get('api/projects'))).some((c) => c.id === id)).toBe(false);
  expect((await json<{ id: number }[]>(await api.get('api/projects?archived=1'))).some((c) => c.id === id)).toBe(true);
  await json(await api.post(`api/projects/${id}/restore`));
  expect((await api.get(`api/projects/${id}`)).status()).toBe(200);
});

test('AC-112 削除は作った人がアーカイブしたものだけ。削除すると開けず一覧・利用状況から消え、リポジトリは名前を変えて残り、同じ名前で作り直せる', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 2); // リポジトリは「内容をチェックする」で作る
  const folder = (await project(api, id)).folder;
  expect((await api.delete(`api/projects/${id}`)).status()).toBe(409); // アーカイブしていない
  expect((await api.post(`api/projects/${id}/archive`, { data: { password: PASSWORD } })).status()).toBe(204);
  expect((await (await login('tanaka')).delete(`api/projects/${id}`)).status()).toBe(404); // BR-02
  const admin = await login('yamamoto');
  expect((await admin.delete(`api/projects/${id}`)).status()).toBe(403);
  // 削除のダイアログに出す名前（B-075）。公開する前は URL とデータのフォルダはない
  const card = (await json<ProjectCard[]>(await api.get('api/projects?archived=1'))).find((c) => c.id === id);
  expect(card?.refs).toEqual({ repoName: folder, appUrl: null, appDataName: null });
  const commits = Number(git(remote(folder), ['rev-list', '--count', 'main']));
  expect((await api.delete(`api/projects/${id}`, { data: { password: PASSWORD } })).status()).toBe(204);
  expect((await api.get(`api/projects/${id}`)).status()).toBe(404);
  expect((await json<{ id: number }[]>(await api.get('api/projects?archived=1'))).some((c) => c.id === id)).toBe(false);
  expect((await json<UsageView>(await admin.get('api/admin/usage'))).rows.some((r) => r.projectId === id)).toBe(false);
  // リポジトリは中身ごと「プロジェクト名-deleted-日時」に残る
  expect(fs.existsSync(remote(folder))).toBe(false);
  const kept = fs.readdirSync(path.dirname(remote(folder))).filter((n) => new RegExp(`^${folder}-deleted-\\d{14}\\.git$`).test(n));
  expect(kept).toHaveLength(1);
  expect(Number(git(path.join(path.dirname(remote(folder)), kept[0]), ['rev-list', '--count', 'main']))).toBe(commits);
  // 同じプロジェクト名で作り直せる
  const p = await json<ProjectView>(await api.post('api/projects'), 201);
  await json(await api.patch(`api/projects/${p.id}`, { data: { folder, appName: '備品管理アプリ' } }));
  await json(await upload(api, p.id, 'draft', [sample('アプリ原案_備品管理.md')]), 201);
  await toCheckStage(api, p.id);
  await done(api, await api.post(`api/projects/${p.id}/check`));
  expect(fs.existsSync(remote(folder))).toBe(true);
});

test('AC-79 AI の処理が失敗すると、コンソールに失敗とスタックトレースと実行したコマンドが出る。業務担当者は 403', async () => {
  const api = await login('sato');
  const admin = await login('yamamoto');
  const id = await driveTo(api, 5);
  const start = await json<{ no: number }[]>(await admin.get('api/admin/console'));
  const after = start.length ? start[start.length - 1].no : 0;
  await json(await api.post('api/test/fake', { data: { fail: 'plan' } }));
  try {
    expect((await waitJob(api, await api.post(`api/projects/${id}/plan`))).status).toBe('failed');
  } finally {
    await json(await api.post('api/test/fake', { data: { fail: null } }));
  }
  const lines = await json<{ no: number; kind: string; text: string }[]>(await admin.get(`api/admin/console?after=${after}`));
  expect(lines.every((l) => l.no > after)).toBe(true);
  const err = lines.find((l) => l.kind === 'error' && l.text.includes('kind=plan'));
  expect(err?.text).toContain('偽の AI が失敗を返しました');
  expect(err?.text).toMatch(/\n\s+at /);
  expect(lines.some((l) => l.kind === 'cmd' && l.text.startsWith('$ git '))).toBe(true);
  expect(lines.some((l) => l.kind === 'http' && l.text.startsWith(`POST /factory/api/projects/${id}/plan → 202`))).toBe(true);
  expect((await sato403(api)).status()).toBe(403);
});

test('AC-198 コンソールの行に、プロジェクトの API と処理ではそのプロジェクトとアプリ名が付き、ほかは付かない', async () => {
  const api = await login('sato');
  const admin = await login('yamamoto');
  const id = await driveTo(api, 5);
  const start = await json<{ no: number }[]>(await admin.get('api/admin/console'));
  const after = start.length ? start[start.length - 1].no : 0;
  await done(api, await api.post(`api/projects/${id}/plan`));
  await json(await api.get('api/projects'));
  const lines = await json<ConsoleLine[]>(await admin.get(`api/admin/console?after=${after}`));
  const mine = lines.filter((l) => l.projectId === id);
  const name = (await project(api, id)).appName;
  expect(mine.some((l) => l.kind === 'http' && l.text.startsWith(`POST /factory/api/projects/${id}/plan → 202`))).toBe(true);
  expect(mine.some((l) => l.kind === 'ai' && l.text.includes('kind=plan'))).toBe(true); // 処理の中の行
  expect(mine.some((l) => l.kind === 'cmd')).toBe(true);
  expect(mine.every((l) => l.appName === name)).toBe(true);
  const list = lines.find((l) => l.text.startsWith('GET /factory/api/projects →'));
  expect(list?.projectId).toBeNull(); // ソフトウェアファウンドリのタブ
});
test('AC-202 アプリ名が同じ 2 つのプロジェクトの行は、コンソールでプロジェクト名で見分けられる', async () => {
  const api = await login('sato');
  const admin = await login('yamamoto');
  const start = await json<{ no: number }[]>(await admin.get('api/admin/console'));
  const after = start.length ? start[start.length - 1].no : 0;
  const a = await driveTo(api, 2);
  const b = await driveTo(api, 2);
  const [pa, pb] = [await project(api, a), await project(api, b)];
  expect(pa.appName).toBe(pb.appName); // テストのプロジェクトは同じアプリ名
  const lines = await json<ConsoleLine[]>(await admin.get(`api/admin/console?after=${after}`));
  const folderOf = (id: number) => new Set(lines.filter((l) => l.projectId === id).map((l) => l.folder));
  expect([...folderOf(a)]).toEqual([pa.folder]);
  expect([...folderOf(b)]).toEqual([pb.folder]);
  expect(pa.folder).not.toBe(pb.folder);
});
const sato403 = (api: Awaited<ReturnType<typeof login>>) => api.get('api/admin/console');

test('AI が category のない質問を返しても、4. の質問を作れる（本物の AI で起きた誤りの再発を防ぐ）', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 4);
  await json(await api.post('api/test/fake', { data: { specsQuestions: 2, dropCategory: true } }));
  try {
    const j = await waitJob(api, await api.post(`api/projects/${id}/specs`));
    expect(j.status, j.error ?? '').toBe('done');
    const iv = await json<InterviewView>(await api.get(`api/projects/${id}/specs/questions`));
    expect(iv.questions.length).toBe(2);
    expect(iv.questions.every((q) => q.category === '業務ルール')).toBe(true);
  } finally {
    await json(await api.post('api/test/fake', { data: { specsQuestions: 0, dropCategory: false } }));
  }
});

// ===== B-038 作った覚えのない中身を画面に出さない（BR-29・FR-102） =====
const omit = async (api: Awaited<ReturnType<typeof login>>, kind: string | null) => json(await api.post('api/test/fake', { data: { omit: kind } }));
async function failsWithMissing(api: Awaited<ReturnType<typeof login>>, kind: string, res: Promise<Awaited<ReturnType<Awaited<ReturnType<typeof login>>['post']>>>, item: string) {
  await omit(api, kind);
  try {
    const j = await waitJob(api, await res);
    expect(j.status).toBe('failed');
    expect(j.error).toContain('AI の処理が途中で止まりました。もう一度お試しください。');
    expect(j.error).toContain(`AI の結果に ${item} がありませんでした`);
  } finally {
    await omit(api, null);
  }
}

test('AC-99 AI の結果に要る項目がないと、決まった値で補わずに失敗し、何も変わらない', async () => {
  const api = await login('sato');
  // 内容をチェックする（分からないことの数を 7 で補わない）
  const p1 = await driveTo(api, 1);
  await failsWithMissing(api, 'estimate', api.post(`api/projects/${p1}/check`), 'unknowns');
  const v1 = await project(api, p1);
  expect([v1.step, v1.checked]).toEqual([1, false]);
  // 修正内容の提案（元の文のまま「直しました」にしない）
  const p4 = await driveTo(api, 4);
  await done(api, await api.post(`api/projects/${p4}/specs`));
  const items = await json<ReviewItemView[]>(await api.get(`api/projects/${p4}/reviews/specs`));
  await failsWithMissing(api, 'proposal', api.post(`api/projects/${p4}/reviews/specs/5/proposals`, { data: { text: '返却の延長も入れる' } }), 'changes・full');
  expect(await json<ReviewItemView[]>(await api.get(`api/projects/${p4}/reviews/specs`))).toEqual(items);
  // レビュー（指摘 0 件の「問題なし」にしない）と、指摘を直す（もう一度のレビューが項目を欠いても、すべて「修正済み」にしない。BR-41）
  const pr = await driveTo(api, 'review');
  await failsWithMissing(api, 'review', api.post(`api/projects/${pr}/review`), 'findings');
  expect(await json<FindingView[]>(await api.get(`api/projects/${pr}/findings`))).toEqual([]);
  await done(api, await api.post(`api/projects/${pr}/review`));
  const before = await json<FindingView[]>(await api.get(`api/projects/${pr}/findings`));
  await failsWithMissing(api, 'review', api.post(`api/projects/${pr}/findings/apply`, { data: { kind: 'review', actions: [] } }), 'findings');
  expect(await json<FindingView[]>(await api.get(`api/projects/${pr}/findings`))).toEqual(before);
  expect((await project(api, pr)).stage).toBe(4); // B-135 5. の段階「レビュー」
  // 改善の計画（空の計画にしない）
  const p6 = await driveTo(api, 6);
  await json(await api.post(`api/projects/${p6}/improvements`, { data: { backlogNo: 'B-001' } })); // B-182 計画は「プロトタイプで確認」の「次へ」で立てる
  const imp6 = (await project(api, p6)).currentImprovement!;
  await failsWithMissing(api, 'improvePlan', api.post(`api/projects/${p6}/improvements/${imp6.id}/plan`), 'planFull');
  // 計画は AI の結果で埋めず、段階も進まない
  const v6 = await project(api, p6);
  expect([v6.stage, v6.currentImprovement?.planFull]).toEqual([1, '']);
});

// BR-43 AWS の環境で要る設定（B-099）
const AWS_SET = { GITHUB_ORG: 'example-org', APP_REPOSITORY: '123456789012.dkr.ecr.ap-northeast-1.amazonaws.com/factory-apps', PROXY_CONTAINER: 'factory-proxy' };
// バックエンドのスクリプトを、テストのサーバとは別のデータベースで動かす
const B038 = path.join(TEST_DIR, 'b038');
function runBackend(script: string, env: Record<string, string>, args: string[] = []): { status: number; out: string } {
  try {
    const out = execFileSync(NODE, [TSX_CLI, script, ...args], { cwd: path.resolve('backend'), encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, DB_PATH: path.join(B038, 'app.db'), WORK_DIR: B038, PORT: String(extraPort(3998)), AI_PROVIDER: 'fake', INFRA_MODE: 'local', ...TEST_NAMES, ...env } });
    return { status: 0, out };
  } catch (e) {
    const err = e as { status: number | null; stdout?: string; stderr?: string };
    return { status: err.status ?? -1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
  }
}

test('AC-100 決まった値でない環境変数と、偽の AI と AWS の組み合わせでは起動しない。AWS の環境ではサンプルを入れない', () => {
  fs.rmSync(B038, { recursive: true, force: true });
  for (const [env, msg] of [
    [{ AI_PROVIDER: 'Real' }, 'AI_PROVIDER は real か fake にしてください'],
    [{ INFRA_MODE: 'prod' }, 'INFRA_MODE は local か aws にしてください'],
    [{ AI_PROVIDER: 'fake', INFRA_MODE: 'aws' }, '偽の AI（AI_PROVIDER=fake）は AWS の環境（INFRA_MODE=aws）では使えません'],
  ] as const) {
    const r = runBackend('src/index.ts', env);
    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain(`起動できません: ${msg}`);
  }
  const s = runBackend('src/seed.ts', { AI_PROVIDER: 'real', INFRA_MODE: 'aws', ...AWS_SET }); // B-099 AWS の設定は入れたうえで
  expect(s.status, s.out).toBe(1);
  expect(s.out).toContain('AWS の環境（INFRA_MODE=aws）には、サンプルデータを入れません');
  expect(fs.existsSync(path.join(B038, 'workspaces'))).toBe(false);
});

test('AC-206 AWS の環境で APP_REPOSITORY・PROXY_CONTAINER のどれかが空だと、足りない名前を出して起動しない（GITHUB_ORG は任意）', () => {
  fs.rmSync(B038, { recursive: true, force: true });
  const r = runBackend('src/index.ts', { AI_PROVIDER: 'real', INFRA_MODE: 'aws', ...AWS_SET, GITHUB_ORG: '', APP_REPOSITORY: '', PROXY_CONTAINER: '' });
  expect(r.status, r.out).toBe(1);
  expect(r.out).toContain('起動できません: AWS の環境（INFRA_MODE=aws）では APP_REPOSITORY・PROXY_CONTAINER を入れてください');
});

test('AC-101 作業場所とリポジトリの場所にフォルダが残っていても、新しいプロジェクトは使い回さずに退避する', async () => {
  const api = await login('sato');
  const a = await json<ProjectView>(await api.post('api/projects'), 201);
  const next = a.id + 1; // BR-21 プロジェクトの ID は最大値 + 1
  const ws = path.join(TEST_DIR, 'workspaces', `p${next}`);
  fs.mkdirSync(path.join(ws, 'docs', 'アプリ原案'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'docs', 'アプリ原案', '前のアプリ原案.md'), '# 前のプロジェクトの原案\n');
  const folder = uniq('left');
  fs.mkdirSync(remote(folder), { recursive: true });
  fs.writeFileSync(path.join(remote(folder), '前のファイル'), 'x');

  const b = await json<ProjectView>(await api.post('api/projects'), 201);
  expect(b.id).toBe(next);
  expect(fs.existsSync(path.join(ws, 'docs', 'アプリ原案', '前のアプリ原案.md'))).toBe(false);
  const moved = fs.readdirSync(path.join(TEST_DIR, 'workspaces', '.orphaned')).filter((d) => d.startsWith(`p${next}-`));
  expect(moved.some((d) => fs.existsSync(path.join(TEST_DIR, 'workspaces', '.orphaned', d, 'docs', 'アプリ原案', '前のアプリ原案.md')))).toBe(true);
  expect(b.files).toEqual([]);

  await json(await api.patch(`api/projects/${b.id}`, { data: { folder, appName: 'じゃんけんアプリ' } }));
  await json(await upload(api, b.id, 'draft', [{ name: 'アプリ原案_じゃんけん.md', buffer: Buffer.from('# じゃんけん\n') }]), 201);
  await toCheckStage(api, b.id);
  await done(api, await api.post(`api/projects/${b.id}/check`));
  expect(fs.existsSync(path.join(remote(folder), '前のファイル'))).toBe(false);
  expect(git(remote(folder), ['ls-tree', '-r', '--name-only', 'main'])).not.toContain('前のアプリ原案.md');
  expect(fs.readdirSync(path.join(TEST_DIR, 'remotes', '.orphaned')).some((d) => d.startsWith(`${folder}.git-`))).toBe(true);
});

test('AC-102 利用者のいないデータベースに、最初の管理者を 1 人だけ作れる', async () => {
  fs.rmSync(B038, { recursive: true, force: true });
  const first = runBackend('src/create-admin.ts', {}, ['first_admin', '最初の', '管理者']);
  expect(first.status, first.out).toBe(0);
  const pw = /仮のパスワード（この 1 回だけ出します）: (\S+)/.exec(first.out)?.[1] ?? '';
  expect(pw).not.toBe('');
  const again = runBackend('src/create-admin.ts', {}, ['second_admin', '二人目']);
  expect(again.status, again.out).toBe(1);
  expect(again.out).toContain('利用者がすでにいるので、何も足しませんでした');

  // そのデータベースでバックエンドを起動し、仮のパスワードでログインすると、パスワードの変更が求められる
  const server = spawn(NODE, [TSX_CLI, 'src/index.ts'], { cwd: path.resolve('backend'), stdio: 'ignore',
    env: { ...process.env, DB_PATH: path.join(B038, 'app.db'), WORK_DIR: B038, PORT: String(extraPort(3998)), AI_PROVIDER: 'fake', INFRA_MODE: 'local', ...TEST_NAMES } });
  try {
    const ctx = await request.newContext({ baseURL: `http://127.0.0.1:${extraPort(3998)}/factory/` });
    for (const until = Date.now() + 30_000; ; await new Promise((r) => setTimeout(r, 300))) {
      try { if ((await ctx.get('api/health')).ok()) break; } catch { /* まだ起動していない */ }
      if (Date.now() > until) throw new Error('バックエンドが起動しません');
    }
    const me = await json<{ role: string; mustChangePassword: boolean }>(await ctx.post('api/auth/login', { data: { loginId: 'first_admin', password: pw } }));
    expect([me.role, me.mustChangePassword]).toEqual(['admin', true]);
    expect((await ctx.post('api/auth/login', { data: { loginId: 'second_admin', password: pw } })).status()).toBe(401);
  } finally {
    server.kill();
  }
});

test('AC-239 B-170 より前のプロバイダごとの形の生成 AI の設定は、起動したときにプロバイダの名前を付けた接続として引き継がれ、API キーも使う接続も残る', async () => {
  const B160 = path.join(TEST_DIR, 'b160');
  fs.rmSync(B160, { recursive: true, force: true });
  const env = { DB_PATH: path.join(B160, 'app.db'), WORK_DIR: B160, PORT: String(extraPort(3996)), AI_RELAY_PORT: String(extraPort(13996)), SEED_AI: path.resolve('e2e/seed-ai.json') };
  const seeded = runBackend('src/seed.ts', env);
  expect(seeded.status, seeded.out).toBe(0);
  // プロバイダごとの形（B-109〜B-169）の ai_settings と、プロキシを使う接続の列に作り直す
  const script = `const D=require('better-sqlite3');const db=new D(process.argv[1]);db.exec(\`DROP TABLE ai_settings;
CREATE TABLE ai_settings (provider TEXT PRIMARY KEY, active INTEGER NOT NULL DEFAULT 0, endpoint TEXT, model TEXT NOT NULL, models TEXT, api_version TEXT, secret_ref TEXT NOT NULL,
  updated_by INTEGER NOT NULL, updated_at TEXT NOT NULL, verified_at TEXT, verify_error TEXT);
INSERT INTO ai_settings VALUES ('anthropic', 1, NULL, 'claude-opus-5-5', NULL, NULL, 'factory/ai/anthropic', 1, '2026-12-01T09:00:00+09:00', '2026-12-01T09:00:00+09:00', NULL);
ALTER TABLE proxy_settings ADD COLUMN providers TEXT NOT NULL DEFAULT '[]';
INSERT INTO proxy_settings (id, host, port, username, secret_ref, providers, updated_by, updated_at) VALUES (1, 'proxy.example.com', 8080, NULL, NULL, '["anthropic"]', 1, '2026-12-01T09:00:00+09:00');\`);`;
  execFileSync('node', ['-e', script, env.DB_PATH], { cwd: path.resolve('backend') });
  const secrets = path.join(B160, 'secrets.local.json');
  fs.writeFileSync(secrets, JSON.stringify({ 'factory/ai/anthropic': 'old-key-226' }));
  const server = spawn(NODE, [TSX_CLI, 'src/index.ts'], { cwd: path.resolve('backend'), stdio: 'ignore', env: { ...process.env, AI_PROVIDER: 'fake', INFRA_MODE: 'local', ...TEST_NAMES, ...env } });
  try {
    const admin = await request.newContext({ baseURL: `http://127.0.0.1:${extraPort(3996)}/factory/` });
    for (const until = Date.now() + 30_000; ; await new Promise((r) => setTimeout(r, 300))) {
      try { if ((await admin.get('api/health')).ok()) break; } catch { /* まだ起動していない */ }
      if (Date.now() > until) throw new Error('バックエンドが起動しません');
    }
    await signIn(admin, 'yamamoto');
    const list = await json<AiSettingView[]>(await admin.get('api/admin/ai-settings'));
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: 'Anthropic', provider: 'anthropic', active: true, model: 'claude-opus-5-5', hasKey: true, useProxy: false });
    expect(JSON.parse(fs.readFileSync(secrets, 'utf8'))['factory/ai/anthropic']).toBe('old-key-226'); // API キーの置き場は消さない
    expect(await json(await admin.get('api/admin/proxy'))).toMatchObject({ host: 'proxy.example.com', port: 8080 }); // プロキシの設定は残す
    const sato = await request.newContext({ baseURL: `http://127.0.0.1:${extraPort(3996)}/factory/` });
    await signIn(sato, 'sato');
    await expect.poll(async () => (await json<{ aiReady: boolean }>(await sato.get('api/auth/me'))).aiReady, { timeout: 10_000 }).toBe(true); // BR-26 起動したときの確かめ直しの後も使える
  } finally {
    server.kill();
  }
});

test('AC-150 テストの設定でサンプルデータを入れ直してソフトウェアファウンドリを起動しても、開発中のソフトウェアファウンドリのコンテナは消えない', { tag: '@solo' }, async () => {
  const B077 = path.join(TEST_DIR, 'b077');
  fs.rmSync(B077, { recursive: true, force: true });
  const env = { DB_PATH: path.join(B077, 'app.db'), WORK_DIR: B077, AI_PROVIDER: 'real', PORT: String(extraPort(3997)), AI_RELAY_PORT: String(extraPort(13997)) };
  const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const exists = (name: string) => docker('ps', '-aq', '--filter', `name=^/${name}$`) !== '';
  // 開発中のソフトウェアファウンドリ（名前の頭 factory）のコンテナと、テストのソフトウェアファウンドリ（factory-test）のコンテナを置く
  const dev = ['factory-app-p99999', 'factory-preview-p99999', 'factory-ai-p99999'];
  const mine = dev.map((n) => n.replace(/^factory-/, `${TEST_NAMES.CONTAINER_PREFIX}-`));
  for (const n of [...dev, ...mine]) {
    try { docker('rm', '-f', n); } catch { /* なければよい */ }
    docker('create', '--name', n, 'factory-sandbox', 'true');
  }
  let server: ReturnType<typeof spawn> | undefined;
  try {
    const seeded = runBackend('src/seed.ts', env);
    expect(seeded.status, seeded.out).toBe(0);
    server = spawn(NODE, [TSX_CLI, 'src/index.ts'], { cwd: path.resolve('backend'), stdio: 'ignore', env: { ...process.env, INFRA_MODE: 'local', ...TEST_NAMES, ...env } });
    for (const until = Date.now() + 30_000; ; await new Promise((r) => setTimeout(r, 300))) {
      try { if ((await fetch(`http://127.0.0.1:${extraPort(3997)}/factory/api/health`)).ok) break; } catch { /* まだ起動していない */ }
      if (Date.now() > until) throw new Error('バックエンドが起動しません');
    }
    // 起動の片付け（プレビュー・AI）とサンプルデータの入れ直し（公開中のアプリ）は、テストの頭のコンテナだけを消す
    await expect.poll(() => mine.filter(exists), { timeout: 10_000 }).toEqual([]);
    expect(dev.filter(exists)).toEqual(dev);
  } finally {
    server?.kill();
    for (const n of [...dev, ...mine]) try { docker('rm', '-f', n); } catch { /* なければよい */ }
  }
});

test('AC-166 テストの片付けで、テストのソフトウェアファウンドリのコンテナとイメージだけが消える', async () => {
  const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const exists = (name: string) => docker('ps', '-aq', '--filter', `name=^/${name}$`) !== '';
  const imageExists = (ref: string) => docker('images', '-q', ref) !== '';
  // 実行中のほかのテストのコンテナを消さないように、テストのソフトウェアファウンドリの頭の代わりに P を使う
  const P = 'factory-ac166';
  // テストのソフトウェアファウンドリ・開発中のソフトウェアファウンドリ・Compose のテスト（-p で同じ頭）のコンテナと、作ったアプリのイメージを置く
  const mine = [`${P}-app-p99998`, `${P}-preview-p99998`, `${P}-ai-p99998`];
  const keep = ['factory-app-p99998', 'factory-preview-p99998', 'factory-ai-p99998', `${P}-factory-1`];
  const myImage = `${P}-apps:ac166`;
  const devImage = 'factory-apps:ac166';
  for (const n of [...mine, ...keep]) {
    try { docker('rm', '-f', n); } catch { /* なければよい */ }
    docker('create', '--name', n, 'factory-sandbox', 'true');
  }
  for (const ref of [myImage, devImage]) docker('tag', 'factory-sandbox', ref);
  try {
    cleanupTestDocker(P);
    expect(mine.filter(exists)).toEqual([]);
    expect(keep.filter(exists)).toEqual(keep);
    expect([imageExists(myImage), imageExists(devImage), imageExists('factory-sandbox')]).toEqual([false, true, true]);
  } finally {
    for (const n of [...mine, ...keep]) try { docker('rm', '-f', n); } catch { /* なければよい */ }
    for (const ref of [myImage, devImage]) try { docker('rmi', ref); } catch { /* なければよい */ }
  }
});

test('AC-115 処理中のモーダルのタイトルは体言止めで、行にタイトルと同じ文が出ない（6. まで進めた処理のすべて）', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 6);
  const jobs = await json<{ id: number; title: string }[]>(await api.get(`api/projects/${id}/jobs`));
  expect(jobs.length).toBeGreaterThan(5);
  for (const j of jobs) {
    expect(j.title).not.toMatch(/ています$|^AI が/);
    const v = await json<JobView>(await api.get(`api/jobs/${j.id}`));
    expect(v.lines.map((l) => l.text)).not.toContain(j.title);
  }
});

// ===== B-056 ALB のパスを 1 つにし、リバースプロキシで振り分ける =====
test('AC-119 ソフトウェアファウンドリは /factory の下で動き、ヘルスチェックはログインなしで 200、ログインのクッキーの Path は /factory', async () => {
  const anon = await request.newContext({ baseURL: BASE });
  expect((await anon.get('api/health')).status()).toBe(200);
  expect((await anon.get('api/projects')).status()).toBe(401);
  const res = await anon.post('api/auth/login', { data: { loginId: 'sato', password: PASSWORD } });
  expect(res.status()).toBe(200);
  expect(res.headers()['set-cookie']).toMatch(/^factory_session=[^;]+;.*Path=\/factory(;|$)/m);
  // バックエンドは /factory の外では答えず、末尾の / なしは / 付きに移す
  const backend = await request.newContext({ baseURL: `http://127.0.0.1:${BACKEND_PORT}` });
  expect((await backend.get('/api/health')).status()).toBe(404);
  const r = await backend.get('/factory', { maxRedirects: 0 });
  expect([r.status(), r.headers().location]).toEqual([301, '/factory/']);
});

test('AC-120 パスワードを付けない・誤ったときは、元に戻せない操作と権限・設定の操作を 422 で断り、何も変えない。正しいと通る。アーカイブはパスワードなしで通る', async () => {
  const api = await login('sato');
  const admin = await login('yamamoto');
  const id = await driveTo(api, 3);
  const oldest = (await json<HistoryView[]>(await api.get(`api/projects/${id}/history`))).at(-1) as HistoryView;
  const before = await json<AiSettingView[]>(await admin.get('api/admin/ai-settings'));
  const users = (await json<unknown[]>(await admin.get('api/admin/users'))).length;
  const newUser = { loginId: uniq('u'), name: '鈴木 一郎', role: 'member' };
  const refused = async (res: Awaited<ReturnType<typeof api.post>>) => {
    expect(res.status(), await res.text()).toBe(422);
    expect((await res.json()).field).toBe('password');
  };
  // 付けないとき（失敗には数えない）
  await refused(await api.post(`api/projects/${id}/history/${oldest.id}/restore`));
  await refused(await admin.post('api/admin/users', { data: newUser }));
  const ai = before.find((s) => s.name === 'Anthropic') as AiSettingView;
  await refused(await admin.put(`api/admin/ai-settings/${ai.id}`, { data: { ...SAMPLE_AI, name: 'Anthropic' } }));
  await refused(await admin.post('api/admin/ai-settings', { data: { ...SAMPLE_AI, provider: 'anthropic', name: '120 の接続' } }));
  // 保存した API キーを、入れ替えた接続先に送らせない
  await refused(await admin.post('api/admin/ai-settings/test', { data: { id: ai.id, endpoint: 'https://attacker.example.com', model: 'claude-opus-5-5' } }));
  await refused(await admin.post(`api/admin/ai-settings/${ai.id}/test`, { data: {} }));
  await refused(await admin.post(`api/admin/ai-settings/${ai.id}/activate`, { data: {} })); // B-109 使う接続の切り替え
  await refused(await admin.delete(`api/admin/ai-settings/${ai.id}`, { data: {} })); // B-170 削除（パスワードを先に確かめる）
  // 誤ったとき
  await refused(await api.post(`api/projects/${id}/history/${oldest.id}/restore`, { data: { password: 'wrong-password' } }));
  await refused(await admin.post('api/admin/users', { data: { ...newUser, password: 'wrong-password' } }));
  // 何も変わっていない
  expect((await project(api, id)).step).toBe(3);
  expect((await project(api, id)).archivedAt).toBeNull();
  expect((await json<unknown[]>(await admin.get('api/admin/users'))).length).toBe(users);
  expect(await json<AiSettingView[]>(await admin.get('api/admin/ai-settings'))).toEqual(before);
  // 正しいと通る
  await json(await api.post(`api/projects/${id}/history/${oldest.id}/restore`, { data: { password: PASSWORD } }));
  await json(await admin.post('api/admin/users', { data: { ...newUser, password: PASSWORD } }), 201);
  await saveAi(admin, 'anthropic', SAMPLE_AI); // 接続を確かめて保存し、使う（パスワードを付ける。B-143）
  expect((await api.post(`api/projects/${id}/archive`)).status()).toBe(204); // アーカイブは BR-33 の対象にしない（B-075）
  await refused(await api.delete(`api/projects/${id}`));
  expect((await api.delete(`api/projects/${id}`, { data: { password: PASSWORD } })).status()).toBe(204);
});

test('AC-122 ソフトウェアファウンドリの応答に X-Frame-Options: DENY と frame-ancestors \'none\' が付く', async () => {
  const api = await login('sato');
  const backend = await request.newContext({ baseURL: `http://127.0.0.1:${BACKEND_PORT}` });
  for (const res of [await api.get('api/health'), await api.get('api/projects'), await backend.get('/factory/')]) {
    expect(res.headers()['x-frame-options']).toBe('DENY');
    expect(res.headers()['content-security-policy']).toContain("frame-ancestors 'none'");
  }
});

test('AC-123 プレビューへの中継では、ソフトウェアファウンドリのクッキーを作ったアプリに送らず、ソフトウェアファウンドリに効く見出しを外す', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 5);
  await done(api, await api.post(`api/projects/${id}/plan`));
  await json(await api.post(`api/projects/${id}/plan/approve`)); // B-135
  await done(api, await api.post(`api/projects/${id}/build`));
  const { url } = await json<{ url: string }>(await api.post(`api/projects/${id}/preview/opened`));
  expect(url).toBe(`/factory/preview/p${id}/`);
  const first = await api.get(`preview/p${id}/echo`);
  expect(first.status()).toBe(200);
  const h = first.headers();
  expect(h['service-worker-allowed']).toBeUndefined();
  expect(h['clear-site-data']).toBeUndefined();
  const cookies = first.headersArray().filter((x) => x.name.toLowerCase() === 'set-cookie').map((x) => x.value);
  expect(cookies.map((c) => c.split('=')[0]).sort()).toEqual(['inner', 'nopath']); // Path がプレビューの外を指すものは外す
  // 作ったアプリには、作ったアプリのクッキーだけが届く
  const second = await (await api.get(`preview/p${id}/echo`)).text();
  expect(second).toContain('inner=1');
  expect(second).not.toContain('factory_session');
});

test('AC-246 作った人がプロジェクトのモデルを選ぶと、そのプロジェクトの次の AI の処理はそのモデルで動き、使う接続のモデルとほかのプロジェクトは変わらない。一覧にないモデルは 400、管理者は 403、ほかの業務担当者は 404', async () => {
  const sato = await login('sato');
  const admin = await login('yamamoto');
  const tanaka = await login('tanaka');
  await saveAi(admin, 'anthropic', SAMPLE_AI); // 接続を確かめてモデルの一覧を入れる（サンプルの接続は確かめる前で一覧がない。B-187 で順番によらないように）
  const active = async () => (await json<AiSettingView[]>(await admin.get('api/admin/ai-settings'))).find((s) => s.active)!;
  const conn = await active();
  const id = await driveTo(sato, 1);
  const other = await driveTo(sato, 1);
  const v = await project(sato, id);
  expect(v.aiModel).toBe(conn.model); // はじめは接続のモデル
  expect(v.aiModels).toContain(conn.model);
  const pick = v.aiModels.find((m) => m !== conn.model);
  expect(pick, '使う接続のモデルの一覧が 2 つ以上').toBeTruthy();
  const url = `api/projects/${id}/ai-model`;
  expect((await json<ProjectView>(await sato.put(url, { data: { model: pick } }))).aiModel).toBe(pick);
  expect((await project(sato, id)).aiModel).toBe(pick);
  await sato.delete('api/test/fake/calls');
  await done(sato, await sato.post(`api/projects/${id}/check`));
  await done(sato, await sato.post(`api/projects/${other}/check`));
  const calls = (await (await sato.get('api/test/fake/calls')).json()) as { kind: string; model: string; prompt: string }[];
  const of = (pid: number) => calls.find((c) => c.kind === 'estimate' && c.prompt.includes(`プロジェクト名: app_p${pid}\n`));
  expect(of(id)?.model).toBe(pick);
  expect(of(other)?.model).toBe(conn.model); // ほかのプロジェクトは変わらない
  const lines = await json<ConsoleLine[]>(await admin.get('api/admin/console?after=0'));
  expect(lines.some((l) => l.projectId === id && l.text.includes('AI に頼みます kind=estimate') && l.text.includes(`model=${pick} `))).toBe(true);
  const after = await active();
  expect([after.id, after.model]).toEqual([conn.id, conn.model]); // 使う接続は切り替えず、接続のモデルも変えない
  expect((await sato.put(url, { data: { model: 'no-such-model' } })).status()).toBe(400);
  expect((await admin.put(url, { data: { model: conn.model } })).status()).toBe(403); // BR-02 読むだけで開ける
  expect((await tanaka.put(url, { data: { model: conn.model } })).status()).toBe(404);
  expect((await json<ProjectView>(await sato.put(url, { data: { model: null } }))).aiModel).toBe(conn.model); // 接続のモデルに戻す
});

test('AC-247・AC-248 チェックするとファイルごとの分析結果が入り、補足説明はチェック済みを外さずに残って次の AI の処理の指示に入る。置き直すと分析結果だけ消える。1,001 文字は 400、管理者は 403、ほかの業務担当者は 404、2. に進んだ後は 422', async () => {
  const sato = await login('sato');
  const admin = await login('yamamoto');
  const tanaka = await login('tanaka');
  const id = await driveTo(sato, 1);
  expect((await project(sato, id)).files.every((f) => f.analysis === null)).toBe(true); // チェックの前は空
  await done(sato, await sato.post(`api/projects/${id}/check`));
  let v = await project(sato, id);
  expect(v.files).toHaveLength(3);
  for (const f of v.files) expect(f.analysis).toContain(f.fileName);
  const target = v.files.find((f) => f.fileName === '貸出記録.xlsx')!;
  const url = `api/projects/${id}/files/${target.id}/note`;
  const note = '2025 年度の実績です。状態の 1 は貸出中（AC-248）';
  const saved = await json<{ id: number; note: string | null }[]>(await sato.put(url, { data: { note: `  ${note}  ` } }));
  expect(saved.find((f) => f.id === target.id)?.note).toBe(note);
  expect((await project(sato, id)).checked).toBe(true); // もう一度チェックしなくてよい
  expect((await sato.put(url, { data: { note: 'あ'.repeat(1001) } })).status()).toBe(400);
  expect((await sato.put(url, { data: { note: 'あ'.repeat(1000) } })).status()).toBe(200);
  await json(await sato.put(url, { data: { note } }));
  expect((await admin.put(url, { data: { note: 'x' } })).status()).toBe(403);
  expect((await tanaka.put(url, { data: { note: 'x' } })).status()).toBe(404);
  // 同じ名前で置き直すと、分析結果は消し、補足説明は残す
  await json(await upload(sato, id, 'data', [sample('貸出記録.xlsx')]), 201);
  v = await project(sato, id);
  const again = v.files.find((f) => f.fileName === '貸出記録.xlsx')!;
  expect([again.analysis, again.note]).toEqual([null, note]);
  await done(sato, await sato.post(`api/projects/${id}/check`));
  await toLastStage1(sato, id);
  await json(await sato.post(`api/projects/${id}/advance`));
  await sato.delete('api/test/fake/calls');
  await done(sato, await sato.post(`api/projects/${id}/interview/density`, { data: { density: 'min' } }));
  const calls = (await (await sato.get('api/test/fake/calls')).json()) as { kind: string; prompt: string }[];
  const q = calls.find((c) => c.kind === 'questions' && c.prompt.includes(`プロジェクト名: app_p${id}\n`));
  expect(q?.prompt).toContain(`# 業務データ 貸出記録.xlsx\n## 業務担当者の補足説明\n${note}`);
  expect((await sato.put(`api/projects/${id}/files/${again.id}/note`, { data: { note: 'x' } })).status()).toBe(422); // BR-01 1. にいるあいだだけ
});

// ===== B-181 作るアプリの汎用的な機能 =====
const callsOf = async (api: Awaited<ReturnType<typeof login>>, folder: string, kind: string) => ((await (await api.get('api/test/fake/calls')).json()) as { kind: string; prompt: string }[])
  .filter((c) => c.kind === kind && c.prompt.includes(`プロジェクト名: ${folder}\n`));

test('AC-250 ログイン画面のない二段階認証は 422、決まっていない機能は 400、ほかの業務担当者は 404、管理者は 403、2. の後は 422', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 1);
  const put = (c: typeof api, features: unknown) => c.put(`api/projects/${id}/features`, { data: { features } });
  expect((await put(api, ['totp'])).status()).toBe(422);
  expect((await put(api, ['login', 'sso'])).status()).toBe(400);
  expect((await put(await login('tanaka'), ['login'])).status()).toBe(404);
  expect((await put(await login('yamamoto'), ['login'])).status()).toBe(403);
  const v = await json<ProjectView>(await put(api, ['totp', 'login']));
  expect(v.appFeatures).toEqual(['login', 'totp']); // 決まった順で持つ
  await done(api, await api.post(`api/projects/${id}/check`));
  await toLastStage1(api, id);
  await json(await api.post(`api/projects/${id}/advance`));
  expect((await put(api, ['login'])).status()).toBe(422);
});

test('AC-249 選んだ汎用的な機能が、2. の質問の作成の AI の指示に入る（偽の AI）', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 1);
  await json(await api.put(`api/projects/${id}/features`, { data: { features: ['login', 'totp', 'csv'] } }));
  await done(api, await api.post(`api/projects/${id}/check`));
  expect((await callsOf(api, `app_p${id}`, 'estimate')).at(-1)?.prompt).not.toContain('# 作るアプリに入れる汎用的な機能'); // 1. のチェックには渡さない
  await toLastStage1(api, id);
  await json(await api.post(`api/projects/${id}/advance`));
  await done(api, await api.post(`api/projects/${id}/interview/density`, { data: { density: 'min' } }));
  const prompt = (await callsOf(api, `app_p${id}`, 'questions')).at(-1)?.prompt ?? '';
  expect(prompt).toContain('# 作るアプリに入れる汎用的な機能');
  expect(prompt).toContain('二段階認証（ログインのときに、スマホの Google Authenticator の 6 桁のコード（TOTP）も入れる）');
  expect(prompt).toContain('CSV の書き出し');
  expect(prompt).not.toContain('操作の記録');
});

// ===== B-182 6. のプロトタイプで確認 =====
test('AC-252 6. の段階「プロトタイプで確認」でないときに、プロトタイプの修正と計画の作成を送ると 422', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 6);
  expect((await api.post(`api/projects/${id}/prototype/fixes`, { data: { text: '直す' } })).status()).toBe(422); // 段階「取り組む 1 件を選ぶ」
  const imp = await pickImprovement(api, id, 'B-001');
  const v = await project(api, id);
  expect([v.stage, v.stageNames[v.stage]]).toEqual([2, '計画を承認する']);
  expect((await api.post(`api/projects/${id}/prototype/fixes`, { data: { text: '直す' } })).status()).toBe(422);
  expect((await api.post(`api/projects/${id}/improvements/${imp.id}/plan`)).status()).toBe(422);
});

test('AC-253 5. のアプリの作成・修正と、6. の「この計画で進める」の AI の指示に、プロトタイプもアプリに合わせることが入る（偽の AI）', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 6);
  await improve(api, id, 'B-001');
  const builds = await callsOf(api, `app_p${id}`, 'build');
  expect(builds.length).toBeGreaterThanOrEqual(2); // 5. のアプリの作成と、6. の「この計画で進める」
  for (const c of builds) expect(c.prompt).toContain('docs/プロトタイプ_画面イメージ/index.html も同じ画面と動きに直す');
  expect((await callsOf(api, `app_p${id}`, 'improvePlan')).at(-1)?.prompt).toContain('その画面と動きにアプリを合わせる計画にする');
});

// ===== B-183 要件・設計に関するインタビュー =====
test('AC-254 4. は実施するフェーズを付けずに答えると 400、分析の前に「インタビューを始める」は 422。未決とフェーズに当たる選択肢は出ない。10→100 は質疑の記録に残る', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 4);
  expect((await api.post(`api/projects/${id}/specs/start`)).status()).toBe(422);
  await json(await api.post('api/test/fake', { data: { specsQuestions: 2 } }));
  try {
    await done(api, await api.post(`api/projects/${id}/specs`));
  } finally {
    await json(await api.post('api/test/fake', { data: { specsQuestions: 0 } }));
  }
  const iv = await json<InterviewView>(await api.get(`api/projects/${id}/specs/questions`));
  expect(iv.total).toBe(2);
  for (const q of iv.questions) expect(q.options.filter((o) => /未決|10→100/.test(o))).toEqual([]);
  expect((await api.post(`api/projects/${id}/specs/answers`, { data: { questionId: iv.questions[0].id, choices: [iv.questions[0].options[0]], free: '', phase: '1→10' } })).status()).toBe(422); // まだ分析の段階
  expect((await json<ProjectView>(await api.post(`api/projects/${id}/specs/start`))).stage).toBe(1);
  const [q1, q2] = iv.questions;
  expect((await api.post(`api/projects/${id}/specs/answers`, { data: { questionId: q1.id, choices: [q1.options[0]], free: '' } })).status()).toBe(400);
  expect((await api.post(`api/projects/${id}/specs/answers`, { data: { questionId: q1.id, choices: [q1.options[0]], free: '', phase: 'later' } })).status()).toBe(400);
  await json(await api.post(`api/projects/${id}/specs/answers`, { data: { questionId: q1.id, choices: [q1.options[0]], free: '', phase: '10→100' } }));
  expect((await json<InterviewView>(await api.get(`api/projects/${id}/specs/questions`))).questions[0].phase).toBe('10→100');
  await done(api, await api.post(`api/projects/${id}/specs/answers`, { data: { questionId: q2.id, choices: [q2.options[0]], free: '', phase: '1→10' } }));
  const log = git(remote((await project(api, id)).folder), ['show', 'main:docs/質疑の記録.md']);
  expect(log).toContain('| 質問 | 答え | 実施するフェーズ |');
  expect(log).toContain(`| ${q1.text} | ${q1.options[0]} | 10→100 |`);
  expect(log).toContain(`| ${q2.text} | ${q2.options[0]} | 1→10 |`);
  expect((await project(api, id)).stageShown).toBe(2); // 文書ができて、段階「要件定義書」へ
});

// ===== B-152 2 段階認証 =====
// 管理者が新しい業務担当者を登録し、仮のパスワードを変えた人を作る（ほかのテストの利用者をロックしないため）
async function newMember(): Promise<{ loginId: string; password: string; id: number }> {
  const admin = await login('yamamoto');
  const c = await json<UserCreated>(await admin.post('api/admin/users', { data: { loginId: uniq('t'), name: '二段 認証', role: 'member', password: PASSWORD } }), 201);
  const ctx = await login(c.user.loginId, c.temporaryPassword);
  await json(await ctx.post('api/auth/password', { data: { currentPassword: c.temporaryPassword, newPassword: PASSWORD } }), 204);
  return { loginId: c.user.loginId, password: PASSWORD, id: c.user.id };
}

test('AC-256 パスワードの後、コードを入れるまでほかの API は 401（MSG-E56）。正しいコードで使え、誤ったコードは 401（MSG-E55）、5 回続けて誤ると正しいコードでもログインできない（MSG-E08）', async () => {
  const u = await newMember();
  const ctx = await request.newContext({ baseURL: BASE });
  const me = await json<Me>(await ctx.post('api/auth/login', { data: { loginId: u.loginId, password: u.password } }));
  expect(me.totp).toBe('verify'); // 登録済み（newMember の login で登録した）
  const pending = await ctx.get('api/projects');
  expect([pending.status(), (await pending.json()).error]).toEqual([401, '2 段階認証のコードを入れてから操作してください']);
  expect((await json<Me>(await ctx.get('api/auth/me'))).totp).toBe('verify'); // ログインしている人の情報は取れる
  const secret = await secretOf(ctx, u.loginId);
  const wrong = totp(secret, Date.now() + 10 * 60_000); // 10 分先のコードは通らない
  const r1 = await ctx.post('api/auth/totp', { data: { code: wrong } });
  expect([r1.status(), (await r1.json()).error]).toEqual([401, 'コードが違います。認証アプリに出ている 6 桁のコードを入れてください']);
  expect((await ctx.post('api/auth/totp', { data: { code: '12ab' } })).status()).toBe(400);
  const ok = await json<Me>(await ctx.post('api/auth/totp', { data: { code: totp(secret) } }));
  expect(ok.totp).toBeNull();
  expect((await ctx.get('api/projects')).status()).toBe(200);
  // 5 回続けて誤ると、正しいコードでもしばらくログインできない
  const again = await request.newContext({ baseURL: BASE });
  await json(await again.post('api/auth/login', { data: { loginId: u.loginId, password: u.password } }));
  for (let i = 0; i < 5; i++) expect((await again.post('api/auth/totp', { data: { code: wrong } })).status()).toBe(401);
  const locked = await again.post('api/auth/totp', { data: { code: totp(secret) } });
  expect([locked.status(), (await locked.json()).error]).toEqual([401, 'ログインに続けて失敗したため、しばらくログインできません。15 分後にお試しください']);
  expect((await again.get('api/projects')).status()).toBe(401);
});

test('AC-258 管理者がパスワードを入れ直して 2 段階認証を初期化すると「未登録」になり、その人のログインが切れて、次のログインで登録し直す。パスワードなしは 422、業務担当者は 403', async () => {
  const u = await newMember();
  const admin = await login('yamamoto');
  const user = await login(u.loginId);
  const row = async () => (await json<UserView[]>(await admin.get('api/admin/users'))).find((x) => x.id === u.id);
  expect((await row())?.totp).toBe(true);
  expect((await admin.post(`api/admin/users/${u.id}/totp-reset`, { data: {} })).status()).toBe(422);
  expect((await user.post(`api/admin/users/${u.id}/totp-reset`, { data: { password: PASSWORD } })).status()).toBe(403);
  expect((await row())?.totp).toBe(true);
  const list = await json<UserView[]>(await admin.post(`api/admin/users/${u.id}/totp-reset`, { data: { password: PASSWORD } }));
  expect(list.find((x) => x.id === u.id)?.totp).toBe(false);
  expect((await user.get('api/projects')).status()).toBe(401); // ログインが切れた
  const ctx = await request.newContext({ baseURL: BASE });
  expect((await json<Me>(await ctx.post('api/auth/login', { data: { loginId: u.loginId, password: PASSWORD } }))).totp).toBe('setup');
  expect((await admin.post('api/admin/users/99999/totp-reset', { data: { password: PASSWORD } })).status()).toBe(404);
});

test('AC-259 npm run reset-2fa -- ログインID で、その利用者が「未登録」になる。いないログイン ID では何も変えずに失敗する', async () => {
  const u = await newMember();
  const admin = await login('yamamoto');
  const env = { DB_PATH: path.join(TEST_DIR, 'app.db'), WORK_DIR: TEST_DIR };
  const missing = runBackend('src/reset-2fa.ts', env, ['no_such_user']);
  expect(missing.status, missing.out).toBe(1);
  expect(missing.out).toContain('ログイン ID no_such_user の利用者がいない');
  expect((await json<UserView[]>(await admin.get('api/admin/users'))).find((x) => x.id === u.id)?.totp).toBe(true);
  const ok = runBackend('src/reset-2fa.ts', env, [u.loginId]);
  expect(ok.status, ok.out).toBe(0);
  expect((await json<UserView[]>(await admin.get('api/admin/users'))).find((x) => x.id === u.id)?.totp).toBe(false);
});

test('AC-261 infra/ のシェルのスクリプトは、git の属性で改行が LF になる', () => {
  const files = execFileSync('git', ['ls-files', 'infra/*.sh'], { encoding: 'utf8' }).trim().split('\n');
  expect(files.length).toBeGreaterThan(3);
  const attrs = execFileSync('git', ['check-attr', 'eol', '--', ...files], { encoding: 'utf8' }).trim().split('\n');
  for (const line of attrs) expect(line).toMatch(/: eol: lf$/);
});

// ===== B-002 利用者の管理（FR-135〜FR-138・BR-46） =====
const loginFails = async (loginId: string, password = PASSWORD) => {
  const ctx = await request.newContext({ baseURL: BASE });
  const r = await ctx.post('api/auth/login', { data: { loginId, password } });
  return [r.status(), (await r.json()).error];
};
const userRow = async (admin: APIRequestContext, id: number) => (await json<UserView[]>(await admin.get('api/admin/users'))).find((x) => x.id === id);

test('AC-266 管理者がパスワードを入れ直して氏名と役割を直すと一覧が変わり、その人のログインが切れ、次のログインから管理者として使える', async () => {
  const u = await newMember();
  const admin = await login('yamamoto');
  const user = await login(u.loginId);
  const list = await json<UserView[]>(await admin.patch(`api/admin/users/${u.id}`, { data: { name: '直した 氏名', role: 'admin', password: PASSWORD } }));
  expect(list.find((x) => x.id === u.id)).toMatchObject({ name: '直した 氏名', role: 'admin' });
  expect((await user.get('api/projects')).status()).toBe(401); // ログインが切れた
  const again = await login(u.loginId);
  expect((await json<Me>(await again.get('api/auth/me'))).role).toBe('admin');
  expect((await again.get('api/admin/usage')).status()).toBe(200);
  // 氏名が空なら 400 で、何も変わらない
  expect((await admin.patch(`api/admin/users/${u.id}`, { data: { name: ' ', password: PASSWORD } })).status()).toBe(400);
  expect((await userRow(admin, u.id))?.name).toBe('直した 氏名');
});

test('AC-267 パスワードを再発行すると仮のパスワードが 1 回だけ出て「仮のパスワード」になり、ログインが切れる。前のパスワードは使えず、仮のパスワードではコードの後に変更を求められる', async () => {
  const u = await newMember();
  const admin = await login('yamamoto');
  const user = await login(u.loginId);
  const c = await json<UserCreated>(await admin.post(`api/admin/users/${u.id}/password-reset`, { data: { password: PASSWORD } }));
  expect(c.temporaryPassword.length).toBeGreaterThan(10);
  expect(c.user.status).toBe('仮のパスワード');
  expect((await user.get('api/projects')).status()).toBe(401);
  expect(await loginFails(u.loginId)).toEqual([401, 'ログイン ID かパスワードが違います']);
  const ctx = await request.newContext({ baseURL: BASE });
  const me = await signIn(ctx, u.loginId, c.temporaryPassword); // 2 段階認証の登録は残る（コードだけ聞かれる）
  expect(me.mustChangePassword).toBe(true);
  expect((await ctx.get('api/projects')).status()).toBe(403); // MSG-E04 パスワードを変えるまで使えない
  expect((await userRow(admin, u.id))?.totp).toBe(true);
});

test('AC-268 作ったプロジェクトのない業務担当者を無効にすると「無効」になり、ログインが切れ、正しいパスワードでもログインできない。有効に戻すとまたログインできる', async () => {
  const u = await newMember();
  const admin = await login('yamamoto');
  const user = await login(u.loginId);
  const list = await json<UserView[]>(await admin.patch(`api/admin/users/${u.id}`, { data: { disabled: true, password: PASSWORD } }));
  expect(list.find((x) => x.id === u.id)?.status).toBe('無効');
  expect((await user.get('api/projects')).status()).toBe(401);
  expect(await loginFails(u.loginId)).toEqual([401, 'ログイン ID かパスワードが違います']); // MSG-E01（BR-46）
  expect((await json<UserView[]>(await admin.patch(`api/admin/users/${u.id}`, { data: { disabled: false, password: PASSWORD } }))).find((x) => x.id === u.id)?.status).toBe('使用中');
  const again = await login(u.loginId);
  expect((await again.get('api/projects')).status()).toBe(200);
});

test('AC-269 業務担当者 A のプロジェクトを B に付け替えると、B は開いて変えられ、A が開くと 404 になり、履歴に付け替えが残る', async () => {
  const a = await newMember();
  const b = await newMember();
  const admin = await login('yamamoto');
  const apiA = await login(a.loginId);
  const id = (await json<ProjectView>(await apiA.post('api/projects'), 201)).id;
  expect((await userRow(admin, a.id))?.projects).toBe(1);
  const list = await json<UserView[]>(await admin.post(`api/admin/users/${a.id}/transfer`, { data: { toUserId: b.id, password: PASSWORD } }));
  expect([list.find((x) => x.id === a.id)?.projects, list.find((x) => x.id === b.id)?.projects]).toEqual([0, 1]);
  const apiB = await login(b.loginId);
  await json(await apiB.patch(`api/projects/${id}`, { data: { appName: '付け替えたアプリ' } }));
  expect((await apiA.get(`api/projects/${id}`)).status()).toBe(404);
  const hist = await json<HistoryView[]>(await apiB.get(`api/projects/${id}/history`));
  expect(hist.map((h) => h.text)).toContain('作った人を二段 認証から二段 認証に付け替えました');
});

test('AC-270 自分の役割を変える・自分を無効にする・作ったプロジェクトのある利用者を無効にする・AI の処理中の付け替えは 422（MSG-E58）。業務担当者は 403、パスワードなしは 422（MSG-E48）', async () => {
  const admin = await login('yamamoto');
  const me = await json<Me>(await admin.get('api/auth/me'));
  const reason = async (res: Awaited<ReturnType<APIRequestContext['patch']>>) => { const b = await res.json(); return [res.status(), b.error, b.details?.[0]]; };
  const E58 = 'この利用者には、この操作はできません。';
  expect(await reason(await admin.patch(`api/admin/users/${me.id}`, { data: { role: 'member', password: PASSWORD } }))).toEqual([422, E58, '自分の役割は変えられません']);
  expect(await reason(await admin.patch(`api/admin/users/${me.id}`, { data: { disabled: true, password: PASSWORD } }))).toEqual([422, E58, '自分は無効にできません']);
  expect((await userRow(admin, me.id))).toMatchObject({ role: 'admin', status: '使用中' });
  // 作ったプロジェクトのある利用者は無効にできない
  const owner = await newMember();
  const apiO = await login(owner.loginId);
  const pid = (await json<ProjectView>(await apiO.post('api/projects'), 201)).id;
  expect(await reason(await admin.patch(`api/admin/users/${owner.id}`, { data: { disabled: true, password: PASSWORD } }))).toEqual([422, E58, '作ったプロジェクトがあります。先に「プロジェクトの付け替え」をしてください']);
  // AI の処理が動いているあいだは付け替えられない（BR-19）
  const to = await newMember();
  await json(await apiO.patch(`api/projects/${pid}`, { data: { folder: `app_t${pid}`, appName: '付け替えのアプリ' } }));
  await json(await upload(apiO, pid, 'draft', [sample('アプリ原案_備品管理.md')]), 201);
  await toCheckStage(apiO, pid);
  await json(await apiO.post('api/test/fake', { data: { delayMs: 400 } }));
  try {
    const job = await apiO.post(`api/projects/${pid}/check`);
    expect(await reason(await admin.post(`api/admin/users/${owner.id}/transfer`, { data: { toUserId: to.id, password: PASSWORD } }))).toEqual([422, E58, 'AI の処理が動いているプロジェクトがあります。終わってから付け替えてください']);
    await waitJob(apiO, job);
  } finally {
    await json(await apiO.post('api/test/fake', { data: { delayMs: 0 } }));
  }
  expect((await userRow(admin, owner.id))?.projects).toBe(1);
  // 付け替え先が自分自身・無効の利用者なら断る
  expect(await reason(await admin.post(`api/admin/users/${owner.id}/transfer`, { data: { toUserId: owner.id, password: PASSWORD } }))).toEqual([422, E58, '付け替え先を選び直してください']);
  // 業務担当者は 403、パスワードなしは 422（MSG-E48）
  expect((await apiO.patch(`api/admin/users/${to.id}`, { data: { name: 'x', password: PASSWORD } })).status()).toBe(403);
  expect((await apiO.post(`api/admin/users/${to.id}/password-reset`, { data: { password: PASSWORD } })).status()).toBe(403);
  expect((await apiO.post(`api/admin/users/${owner.id}/transfer`, { data: { toUserId: to.id, password: PASSWORD } })).status()).toBe(403);
  const noPw = await admin.patch(`api/admin/users/${to.id}`, { data: { name: 'x' } });
  expect([noPw.status(), (await noPw.json()).error]).toEqual([422, 'パスワードが違います。ログインのパスワードを入れてください']);
  expect((await admin.post(`api/admin/users/${to.id}/password-reset`, { data: {} })).status()).toBe(422);
  expect((await userRow(admin, to.id))?.name).toBe('二段 認証');
});

// ===== B-004 質問の趣旨の方向づけ（FR-139・BR-47） =====
type Call = { kind: string; prompt: string };
const fakeCalls = async (api: APIRequestContext) => (await (await api.get('api/test/fake/calls')).json()) as Call[];

test('AC-271 2. の段階「質問を確かめて更新する」で「質問を更新」すると、同じ数の質問に置き換わり、偽の AI に方向づけの文が届き、履歴に残る', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 2);
  await done(api, await api.post(`api/projects/${id}/interview/density`, { data: { density: 'std' } }));
  const before = await json<InterviewView>(await api.get(`api/projects/${id}/interview`));
  await api.delete('api/test/fake/calls');
  const job = await done(api, await api.post(`api/projects/${id}/interview/questions/refine`, { data: { text: '承認の流れを詳しく聞いてほしい' } }));
  expect(job.status).toBe('done');
  const after = await json<InterviewView>(await api.get(`api/projects/${id}/interview`));
  expect(after.total).toBe(before.total);
  expect(after.questions.every((q) => q.text.startsWith('（承認の流れを詳しく聞いてほしい）'))).toBe(true);
  const call = (await fakeCalls(api)).find((c) => c.kind === 'questions');
  expect(call?.prompt).toContain('承認の流れを詳しく聞いてほしい');
  expect(call?.prompt).toContain('これは質問の更新');
  const hist = await json<HistoryView[]>(await api.get(`api/projects/${id}/history`));
  expect(hist.map((h) => h.text)).toContain('質問の趣旨に沿って質問を更新しました（承認の流れを詳しく聞いてほしい）');
  expect((await project(api, id)).stage).toBe(1); // 段階は変わらない
});

test('AC-272 4. の段階「要件・設計に関するインタビュー内容の分析」で質問を作った後に「質問を更新」すると、同じ数の質問に置き換わる', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 4);
  await json(await api.post('api/test/fake', { data: { specsQuestions: 3 } }));
  try {
    await done(api, await api.post(`api/projects/${id}/specs`));
    expect((await json<InterviewView>(await api.get(`api/projects/${id}/specs/questions`))).total).toBe(3);
    await done(api, await api.post(`api/projects/${id}/specs/questions/refine`, { data: { text: '権限の分け方を聞いてほしい' } }));
    const after = await json<InterviewView>(await api.get(`api/projects/${id}/specs/questions`));
    expect(after.total).toBe(3);
    expect(after.questions.every((q) => q.text.startsWith('（権限の分け方を聞いてほしい）'))).toBe(true);
  } finally {
    await json(await api.post('api/test/fake', { data: { specsQuestions: 0 } }));
  }
});

test('AC-273 答え始めた後の方向づけは 422 で質問は変わらない。空の文と 1,001 文字の文は 400', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 2);
  await done(api, await api.post(`api/projects/${id}/interview/density`, { data: { density: 'min' } }));
  const url = `api/projects/${id}/interview/questions/refine`;
  expect((await api.post(url, { data: { text: '   ' } })).status()).toBe(400);
  expect((await api.post(url, { data: { text: 'あ'.repeat(1001) } })).status()).toBe(400);
  await json(await api.post(`api/projects/${id}/interview/start`));
  const iv = await json<InterviewView>(await api.get(`api/projects/${id}/interview`));
  await json(await api.post(`api/projects/${id}/interview/answers`, { data: { questionId: iv.questions[0].id, choices: [iv.questions[0].options[0]], free: '' } }));
  expect((await api.post(url, { data: { text: '別の向き' } })).status()).toBe(422);
  expect((await json<InterviewView>(await api.get(`api/projects/${id}/interview`))).questions.map((q) => q.text)).toEqual(iv.questions.map((q) => q.text));
  // 4. は「インタビューを始める」の後は 422
  const id4 = await driveTo(api, 4);
  await json(await api.post('api/test/fake', { data: { specsQuestions: 2 } }));
  try {
    await done(api, await api.post(`api/projects/${id4}/specs`));
    await json(await api.post(`api/projects/${id4}/specs/start`));
    expect((await api.post(`api/projects/${id4}/specs/questions/refine`, { data: { text: '別の向き' } })).status()).toBe(422);
  } finally {
    await json(await api.post('api/test/fake', { data: { specsQuestions: 0 } }));
  }
});

// ===== B-009 利用状況の期間と CSV（FR-05・FR-140・BR-48） =====
const dayOf = (msAgo: number) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(new Date(Date.now() - msAgo));

test('AC-274 初版の後に 6. からもリリースしたプロジェクトがあると「使い続けられたアプリ」に数え、初版だけのプロジェクトは数えない', async () => {
  test.setTimeout(240_000);
  const api = await login('sato');
  const admin = await login('yamamoto');
  const id = await driveTo(api, 6);
  const u1 = await json<UsageView>(await admin.get('api/admin/usage'));
  expect(u1.rows.find((r) => r.projectId === id)).toMatchObject({ laterReleases: 0, firstReleasedOn: dayOf(0) });
  const imp = await improve(api, id, 'B-001');
  await json(await api.post(`api/projects/${id}/improvements/${imp}/next`, { data: { next: 'review' } }));
  await reviewAndTest(api, id, 0, 'release');
  await release(api, id);
  const u2 = await json<UsageView>(await admin.get('api/admin/usage'));
  expect(u2.continuedCount).toBe(u1.continuedCount + 1);
  expect(u2.rows.find((r) => r.projectId === id)?.laterReleases).toBe(1);
});

test('AC-275 期間を入れると、その期間に始めたステップの時間だけで数え直し、期間にステップの時間がないプロジェクトは出ない。空にするとすべての期間に戻る', async () => {
  const api = await login('sato');
  const admin = await login('yamamoto');
  const old = await driveTo(api, 1);
  const now = await driveTo(api, 1);
  await json(await api.post('api/test/shift-step', { data: { projectId: old, minutes: 40 * 24 * 60 } })); // 40 日前に始めたことにする
  const day = dayOf(40 * 86_400_000);
  const u = await json<UsageView>(await admin.get(`api/admin/usage?from=${day}&to=${day}`));
  expect([u.from, u.to]).toEqual([day, day]);
  expect(u.rows.map((r) => r.projectId)).toContain(old);
  expect(u.rows.map((r) => r.projectId)).not.toContain(now);
  expect(u.rows.find((r) => r.projectId === old)?.cells[0].inProgress).toBe(true);
  expect(u.projectCount).toBe(u.rows.length);
  const all = await json<UsageView>(await admin.get('api/admin/usage?from=&to='));
  expect([all.from, all.to]).toEqual([null, null]);
  expect(all.rows.map((r) => r.projectId)).toEqual(expect.arrayContaining([old, now]));
  // 始めの日だけでも絞れる（今日から）
  const today = await json<UsageView>(await admin.get(`api/admin/usage?from=${dayOf(0)}`));
  expect(today.rows.map((r) => r.projectId)).toContain(now);
  expect(today.rows.map((r) => r.projectId)).not.toContain(old);
});

test('AC-276 「CSV に書き出す」の CSV は BOM 付きの UTF-8 で、1 行目が列の名前、2 行目からが画面の表と同じ行と値', async () => {
  const admin = await login('yamamoto');
  const res = await admin.get('api/admin/usage.csv');
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toContain('text/csv');
  expect(res.headers()['content-disposition']).toBe(`attachment; filename="usage-${dayOf(0).replace(/-/g, '')}.csv"`);
  const buf = await res.body();
  expect([...buf.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const lines = buf.toString('utf8').slice(1).split('\r\n').filter(Boolean);
  expect(lines[0]).toBe('アプリ名,プロジェクト名,業務担当者,1. 初期設定・情報入力,2. 企画インタビュー,3. プロトタイピング,4. 要件定義・設計,5. アプリ作成,6. アプリ改善,初版をリリースした日,6. からのリリースの回数');
  const u = await json<UsageView>(await admin.get('api/admin/usage'));
  expect(lines.length - 1).toBe(u.rows.length);
  const r = u.rows[0];
  const cells = r.cells.map((c) => (c.inProgress ? '進行中' : c.hours === null ? '' : c.hours.toFixed(1)));
  expect(lines[1].split(',')).toEqual([r.appName, r.projectName, r.ownerName, ...cells, r.firstReleasedOn ?? '', String(r.laterReleases)]);
  expect((await (await login('sato')).get('api/admin/usage.csv')).status()).toBe(403);
});

test('AC-277 始めの日が終わりの日より後なら、利用状況と CSV の API は 400', async () => {
  const admin = await login('yamamoto');
  for (const url of ['api/admin/usage', 'api/admin/usage.csv']) {
    const r = await admin.get(`${url}?from=2026-12-20&to=2026-12-01`);
    expect([r.status(), (await r.json()).details]).toEqual([400, ['始めの日は終わりの日より前にしてください']]);
  }
  expect((await admin.get('api/admin/usage?from=2026/12/01')).status()).toBe(400);
});

// ===== B-145・B-194 生成 AI を使う作ったアプリの決まり（BR-49）と、作ったアプリの生成 AI の接続（FR-141） =====
const APP_KEY = 'app-key-b194-do-not-leak';
const APP_AI = { provider: 'anthropic', apiKey: APP_KEY, model: 'claude-sonnet-5-5' };
const APP_AI_SECOND = { provider: 'foundry', endpoint: 'https://gw.example.com/proxyanthropic', apiKey: 'second-key', model: 'claude-haiku-5-5' };
const APP_AI_ENV = [`APP_AI_API_KEY=${APP_KEY}`, 'APP_AI_ENDPOINT=', 'APP_AI_MODEL=claude-sonnet-5-5', 'APP_AI_PROVIDER=anthropic'];
const APP_AI_RULE = ['環境変数 APP_AI_PROVIDER', 'APP_AI_API_KEY', '接続の情報を入れる画面は作らない', 'AI の応答を偽のものに差し替え、本物の AI サービスを呼ばない'];
const BUILD_STEP = 5;
const MODE_STAGE = 3;
const DOCKER_TEST_MS = 300_000;
const previewName = (id: number): string => `${TEST_NAMES.CONTAINER_PREFIX}-preview-p${id}`;
const appName = (id: number): string => `${TEST_NAMES.CONTAINER_PREFIX}-app-p${id}`;
// コンテナの環境変数のうち APP_AI_ で始まるもの（テストからだけ読む）。コンテナがなければ null
function appAiEnvOf(name: string): string[] | null {
  let out = '';
  try {
    out = execFileSync('docker', ['inspect', '-f', '{{json .Config.Env}}', name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return null;
  }
  const env = JSON.parse(out) as string[];
  return env.filter((line) => line.startsWith('APP_AI_')).toSorted();
}
// 4. の要件定義書・設計書の作成と、5. のアプリの作成で、偽の AI に届いた指示
async function specsAndBuildPrompts(api: APIRequestContext, appAi?: Record<string, string>): Promise<string> {
  await api.delete('api/test/fake/calls');
  const id = await driveTo(api, BUILD_STEP, appAi ? { appAi } : {});
  await done(api, await api.post(`api/projects/${id}/plan`));
  await json(await api.post(`api/projects/${id}/plan/approve`));
  await done(api, await api.post(`api/projects/${id}/build`));
  const calls = await fakeCalls(api);
  return calls.filter((call) => call.kind === 'specs' || call.kind === 'build').map((call) => call.prompt).join('\n');
}
async function buildToCheck(api: APIRequestContext, id: number): Promise<void> {
  await done(api, await api.post(`api/projects/${id}/plan`));
  await json(await api.post(`api/projects/${id}/plan/approve`));
  await done(api, await api.post(`api/projects/${id}/build`));
  await json(await api.post(`api/projects/${id}/preview/opened`));
}
async function textOf(res: Awaited<ReturnType<APIRequestContext['get']>>): Promise<string> {
  const text = await res.text();
  return text;
}

test('AC-278 「生成 AI の利用」を選んだプロジェクトでは、4. の要件定義書・設計書の作成とアプリの作成の AI への指示に、接続を環境変数 APP_AI_* から読み、接続の画面を作らず、テストでは AI の応答を偽にする決まりが入り、選んでいないプロジェクトには入らない', async () => {
  test.setTimeout(DOCKER_TEST_MS);
  const api = await login('sato');
  const used = await specsAndBuildPrompts(api, APP_AI);
  for (const rule of APP_AI_RULE) {
    expect(used).toContain(rule);
  }
  expect(used).not.toContain(APP_KEY);
  const plain = await specsAndBuildPrompts(api);
  for (const rule of APP_AI_RULE) {
    expect(plain).not.toContain(rule);
  }
});

test('AC-284 作ったアプリの生成 AI の接続は、作った人が保存でき、取り直しても API キーを返さない。管理者は 403、ほかの業務担当者は 404、「生成 AI の利用」を選んでいなければ 422', async () => {
  const sato = await login('sato');
  const admin = await login('yamamoto');
  const tanaka = await login('tanaka');
  const id = await driveTo(sato, 1);
  const url = `api/projects/${id}/app-ai`;
  const notChosen = await sato.put(url, { data: APP_AI });
  expect(notChosen.status()).toBe(422);
  await json(await sato.put(`api/projects/${id}/features`, { data: { features: ['ai'] } }));
  const byAdmin = await admin.put(url, { data: APP_AI });
  expect(byAdmin.status()).toBe(403);
  const byOther = await tanaka.put(url, { data: APP_AI });
  expect(byOther.status()).toBe(404);
  const noKey = await sato.put(url, { data: { ...APP_AI, apiKey: '' } });
  expect(noKey.status()).toBe(400);
  const badEndpoint = await sato.put(url, { data: { ...APP_AI_SECOND, endpoint: 'http://gw.example.com' } });
  expect(badEndpoint.status()).toBe(400);
  const saved = await sato.put(url, { data: APP_AI });
  expect(saved.status()).toBe(200);
  expect(await textOf(saved)).not.toContain(APP_KEY);
  expect(await saved.json()).toMatchObject({ provider: 'anthropic', model: 'claude-sonnet-5-5', hasKey: true });
  const mine = await textOf(await sato.get(url));
  expect(mine).toContain('claude-sonnet-5-5');
  expect(mine).not.toContain(APP_KEY);
  // 管理者は読むだけで見られる（BR-02）
  const readOnly = await textOf(await admin.get(url));
  expect(readOnly).toContain('claude-sonnet-5-5');
  expect(readOnly).not.toContain(APP_KEY);
  expect(await textOf(await sato.get(`api/projects/${id}`))).not.toContain(APP_KEY);
  const otherRead = await tanaka.get(url);
  expect(otherRead.status()).toBe(404);
  // API キーが空なら保存したものを使う
  const keep = await json<{ model: string; hasKey: boolean }>(await sato.put(url, { data: { ...APP_AI, apiKey: '', model: 'claude-haiku-5-5' } }));
  expect(keep).toMatchObject({ model: 'claude-haiku-5-5', hasKey: true });
});

test('AC-288 「生成 AI の利用」を選んでいる間、接続を保存するまで段階「汎用的な機能」から先へ進めず（422）、保存した後は進める', async () => {
  const api = await login('sato');
  const id = await driveTo(api, 1);
  const stage = `api/projects/${id}/stage/current`;
  await done(api, await api.post(`api/projects/${id}/check`));
  await json(await api.put(stage, { data: { index: 2 } }));
  await json(await api.put(`api/projects/${id}/features`, { data: { features: ['ai'] } }));
  const blocked = await api.put(stage, { data: { index: MODE_STAGE } });
  expect(blocked.status()).toBe(422);
  const body = await blocked.json();
  expect(body.details).toEqual(['作ったアプリの生成 AI の接続を保存してください']);
  const before = await project(api, id);
  expect(before.appAiSaved).toBe(false);
  await json(await api.put(`api/projects/${id}/app-ai`, { data: APP_AI }));
  const moved = await json<ProjectView>(await api.put(stage, { data: { index: MODE_STAGE } }));
  expect(moved).toMatchObject({ stage: MODE_STAGE, appAiSaved: true });
});

test('AC-285 AC-287 接続を保存したプロジェクトのプレビューと公開中のアプリのコンテナに APP_AI_* を渡し、保存していなければ渡さない。保存し直すとプレビューを止め、次に開くと新しい接続で起動する', async () => {
  test.setTimeout(DOCKER_TEST_MS);
  const api = await login('sato');
  const plain = await driveTo(api, BUILD_STEP);
  await buildToCheck(api, plain);
  expect(appAiEnvOf(previewName(plain))).toEqual([]);
  const id = await driveTo(api, BUILD_STEP, { appAi: APP_AI });
  await buildToCheck(api, id);
  expect(appAiEnvOf(previewName(id))).toEqual(APP_AI_ENV);
  // AC-287 保存し直すと止め、次に開くと新しい接続で起動する
  await json(await api.put(`api/projects/${id}/app-ai`, { data: APP_AI_SECOND }));
  expect(appAiEnvOf(previewName(id))).toBeNull();
  await json(await api.post(`api/projects/${id}/preview/opened`));
  expect(appAiEnvOf(previewName(id))).toEqual(['APP_AI_API_KEY=second-key', `APP_AI_ENDPOINT=${APP_AI_SECOND.endpoint}`, 'APP_AI_MODEL=claude-haiku-5-5', 'APP_AI_PROVIDER=foundry']);
  const pub = await driveTo(api, 'release', { appAi: APP_AI });
  await deploy(api, pub);
  expect(appAiEnvOf(appName(pub))).toEqual(APP_AI_ENV);
});

test('AC-286 作ったアプリの API キーを、作ったアプリのテストのコンテナに渡さず、ソフトウェアファウンドリのログ（コンソール）に出さない', async () => {
  test.setTimeout(DOCKER_TEST_MS);
  const api = await login('sato');
  const admin = await login('yamamoto');
  const id = await driveTo(api, 'release', { appAi: APP_AI });
  await json(await api.put(`api/projects/${id}/app-ai`, { data: { ...APP_AI, model: 'claude-haiku-5-5' } }));
  await deploy(api, id);
  const lines = await json<{ text: string }[]>(await admin.get('api/admin/console'));
  const consoleText = JSON.stringify(lines);
  expect(consoleText).toContain(`作ったアプリの生成 AI の接続を保存しました project=${id}`);
  expect(consoleText).not.toContain(APP_KEY);
  // 作ったアプリのテストのコンテナの起動（docker run の引数）に、APP_AI_* の -e がない（環境変数は -e でしか渡らない）
  const testRuns = lines.map((line) => line.text).filter((text) => text.includes('docker run --rm') && text.includes(`/p${id}:/work`) && text.includes('npm test'));
  expect(testRuns.length).toBeGreaterThan(0);
  for (const text of testRuns) {
    expect(text).not.toContain('APP_AI_');
  }
});

