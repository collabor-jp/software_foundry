import path from 'node:path';
import fs from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { expect, request, test, type Page } from '@playwright/test';
import type { AiSettingView, AiTestResult, ProjectView, UserCreated } from '../shared/types';
import { appPort, BASE, PASSWORD, SAMPLE_AI, signIn, totpPage, saveAi, aiByName, login, deploy, done, driveTo, improve, json, loginPage, makeXlsx, project, publicNameOf, reviewAndTest, upload, uniq, toCheckStage, toLastStage1, type Target, makePrototype, TEST_DIR, pickImprovement } from './helpers';
// 生成 AI の接続の一覧の行を、接続名の完全一致で選ぶ（接続先の列にも「Anthropic」と出るため。B-170）
const aiRow = (page: Page, name: string) => page.getByTestId('ai-row').filter({ has: page.getByTestId('ai-name').getByText(name, { exact: true }) });

// BR-33・FR-108 確認のダイアログがない操作の前に出る「パスワードの確認」に入れて続ける（B-056）
async function confirmPassword(page: Page): Promise<void> {
  const d = page.getByRole('dialog', { name: 'パスワードの確認' });
  await d.getByLabel('パスワード', { exact: true }).fill(PASSWORD);
  await d.getByRole('button', { name: '続ける' }).click();
}

// 画面と同じブラウザのログインで API を呼び、目的の段階まで進めてから開く
async function as(page: Page, loginId: string) {
  await signIn(page.request, loginId);
  return page.request;
}
async function openAt(page: Page, target: Target, opts: { failing?: number } = {}) {
  const api = await as(page, 'sato');
  const id = await driveTo(api, target, opts);
  await page.goto(`projects/${id}`);
  await expect(page.getByLabel('フェーズとステップ')).toBeVisible();
  return { api, id };
}
// SC-17 ヘッダの「プロジェクトの管理」の「履歴」タブを開く（B-003）
async function openHistory(page: Page) {
  await page.getByRole('navigation', { name: 'メニュー' }).getByRole('button', { name: 'プロジェクトの管理' }).click();
  await page.getByRole('tab', { name: /^履歴（/ }).click();
}
const advanceBtn = (page: Page) => page.getByRole('button', { name: '次のステップへ進む →' });
// 1. の段階を「前へ」「次へ」で移る（B-072）
const subNext = (page: Page) => page.getByRole('button', { name: '次へ', exact: true }).click();
const subPrev = (page: Page) => page.getByRole('button', { name: '前へ', exact: true }).click();
// B-194 汎用的な機能のカードの数（「生成 AI の利用」を足した）
const FEATURE_COUNT = 7;
const subNextBtn = (page: Page) => page.getByRole('button', { name: '次へ', exact: true });
const notice = (page: Page) => page.getByTestId('notice');
// FR-101 処理中のモーダルは終わっても「OK」を押すまで閉じない。AC-89 のほかのテストでは、出たら押して閉じる
const jobOk = (page: Page) => page.getByTestId('job-modal').getByRole('button', { name: 'OK' });
// FR-103 ステップのはじめの説明は、出たら「始める」で閉じる（AC-107 では閉じずに確かめる）
const introStart = (page: Page) => page.getByTestId('intro').getByRole('button', { name: '始める' });
test.beforeEach(async ({ page }, info) => {
  await page.addLocatorHandler(jobOk(page), (b) => b.click());
  if (!info.title.startsWith('AC-107')) await page.addLocatorHandler(introStart(page), (b) => b.click());
});
const modalGone = (page: Page) => expect(page.getByTestId('job-modal')).toHaveCount(0, { timeout: 20_000 });
// B-039 デプロイは、アプリのイメージを作って起動を待つので長くかかる
// B-103 テストを流し終わると、結果のまとめのダイアログが出る。閉じてから次の操作をする
const closeSummary = async (page: Page) => {
  const dlg = page.getByRole('dialog', { name: 'テストの結果' });
  await dlg.getByRole('button', { name: '閉じる' }).click();
  await expect(dlg).toHaveCount(0);
};
// B-111 デプロイの受け付け（202）は、イメージを作る間返らず、モーダルが出る前に「消えた」と見なしてしまうので、デプロイした版を読み直して「デプロイする」が消えるまで待つ
const deployGone = async (page: Page) => {
  await expect(page.getByRole('button', { name: 'デプロイする' })).toHaveCount(0, { timeout: 90_000 });
  await expect(page.getByTestId('job-modal')).toHaveCount(0);
};

test.describe('1. 初期設定・情報入力', () => {
  test('AC-03 プロジェクト名の誤りは赤字。同じ名前は断られて理由が出る', async ({ page }) => {
    const api = await as(page, 'sato');
    const other = await driveTo(api, 2);
    const used = (await project(api, other)).folder;
    await page.goto('./');
    await page.getByRole('button', { name: '＋ 新しいプロジェクト' }).click();
    const current = page.getByTestId('stepper').locator('[aria-current=step]');
    // FR-24 名前を入れずに段階「アプリ原案・業務データ」でチェックすると、段階「プロジェクト名・アプリ名」に戻して示す（B-072・B-076）
    await subNext(page);
    await page.getByRole('button', { name: '内容をチェックする ✓' }).click();
    await expect(notice(page)).toContainText('必須項目（プロジェクト名・アプリ名）を正しく入れると進めます');
    await expect(current).toContainText('プロジェクト名・アプリ名');
    const folder = page.locator('input[name=folder]');
    await expect(page.locator('label').filter({ has: folder })).toContainText('プロジェクト名を入れてください');
    // BR-03 英字で始まる 3〜30 文字の半角英数字と _・-（B-097）
    for (const bad of ['備品 管理', '1bihin', 'ab']) {
      await folder.fill(bad);
      await expect(page.getByText('英字で始まる 3〜30 文字の半角英数字と _・- にしてください（空白・日本語は使えません）'), bad).toHaveCSS('color', 'rgb(217, 28, 11)');
    }
    // 同じ名前は、「次へ」で保存するときに断られ、段階は移らない（BR-03）
    await folder.fill(used);
    await page.locator('input[name=appName]').fill('重複のアプリ');
    await subNext(page);
    await expect(notice(page)).toContainText('このプロジェクト名はすでに使われています');
    await expect(current).toContainText('プロジェクト名・アプリ名');
    await expect(folder).toHaveValue(used);
  });

  test('AC-04 アプリ名に / を入れると赤字の誤りが出て、進めない', async ({ page }) => {
    await openAt(page, 1); // 段階「アプリ原案・業務データ」で開く
    await subPrev(page);
    await page.locator('input[name=appName]').fill('備品/管理');
    await page.locator('input[name=appName]').blur();
    await expect(page.getByText('アプリ名に \\ / : * ? " < > | は使えません')).toBeVisible();
    await subNext(page);
    await expect(subNextBtn(page)).toBeDisabled(); // チェックが済むまで先へ進めない（BR-05。B-076）
    await expect(advanceBtn(page)).toHaveCount(0);
  });

  test('AC-05・AC-36 チェック後にアプリ名を変えると進めず、もう一度チェックすると進める。シートごとに 1 行', async ({ page }) => {
    await openAt(page, 1);
    const table = page.getByTestId('files-table');
    await expect(table.locator('tbody tr').filter({ hasText: '業務データ' })).toHaveCount(3);
    await expect(table.getByRole('row', { name: /貸出記録\.xlsx 貸出記録/ })).toContainText('貸出番号・備品番号・借りた人・貸出日・返却予定日・返却日');
    await expect(table.getByRole('row', { name: /貸出記録\.xlsx 利用者/ })).toContainText('2');
    await expect(subNextBtn(page)).toBeDisabled(); // チェックが済むまで「実行モード」へ進めない（BR-05。B-076）
    await page.getByRole('button', { name: '内容をチェックする ✓' }).click();
    await modalGone(page);
    await expect(notice(page)).toBeEmpty(); // 成功の知らせはフッタに出さない（B-042）
    await subNext(page); // 段階「汎用的な機能」（B-181）
    await subNext(page);
    await expect(advanceBtn(page)).toBeEnabled();
    for (let i = 0; i < 3; i++) await subPrev(page);
    await page.locator('input[name=appName]').fill('備品管理アプリ 2');
    await page.locator('input[name=appName]').blur();
    await subNext(page);
    await expect(subNextBtn(page)).toBeDisabled();
    await page.getByRole('button', { name: '内容をチェックする ✓' }).click();
    await modalGone(page);
    await subNext(page);
    await subNext(page);
    await expect(advanceBtn(page)).toBeEnabled();
  });

  test('AC-91 何も置いていないと「ファイルはありません」。アプリ原案の行は「—」で業務データより上に出る', async ({ page }) => {
    const api = await as(page, 'sato');
    await page.goto('./');
    await page.getByRole('button', { name: '＋ 新しいプロジェクト' }).click();
    await subNext(page);
    await expect(page.getByRole('heading', { name: 'アップロード済みファイル' })).toBeVisible();
    await expect(page.getByText('ファイルはありません')).toBeVisible();
    await expect(page.getByTestId('files-table')).toHaveCount(0);
    const id = await driveTo(api, 1);
    await page.goto(`projects/${id}`);
    const rows = page.getByTestId('files-table').locator('tbody tr');
    await expect(rows).toHaveCount(4);
    await expect(rows.nth(0).locator('td:nth-child(-n+6)')).toHaveText(['アプリ原案', 'アプリ原案_備品管理.md', '—', '—', '—', '—']); // 6 列目は分析結果（チェックの前は「—」。B-177）
    await expect(rows.nth(1).locator('td').first()).toHaveText('業務データ');
    await expect(page.getByText('ファイルはありません')).toHaveCount(0);
    // 置き場の中にはファイル名を並べない（一覧は表だけ）
    await expect(page.getByTestId('drop-draft')).not.toContainText('アプリ原案_備品管理.md');
  });

  test('AC-247・AC-248 チェックすると表にファイルごとの分析結果が出て、補足説明を書いて欄を離れると、開き直しても残り「次へ」は押せたまま', async ({ page }) => {
    const api = await as(page, 'sato');
    const id = await driveTo(api, 1);
    await page.goto(`projects/${id}`);
    const table = page.getByTestId('files-table');
    await expect(table.getByTestId('file-analysis')).toHaveText(['—', '—', '—']); // チェックの前（ファイルごとに 1 つ。シートが複数でもまとめる）
    await page.getByRole('button', { name: '内容をチェックする ✓' }).click();
    await modalGone(page);
    await expect(table.getByTestId('file-analysis').first()).toContainText('アプリ原案_備品管理.md');
    const next = page.getByTestId('action-bar').getByRole('button', { name: '次へ', exact: true });
    await expect(next).toBeEnabled();
    const note = table.getByLabel('備品台帳.csvの補足説明');
    await note.fill('2025 年度末の時点のデータです');
    await page.getByRole('heading', { name: 'アップロード済みファイル' }).click(); // 欄を離れる
    await expect.poll(async () => (await project(api, id)).files.find((f) => f.fileName === '備品台帳.csv')?.note).toBe('2025 年度末の時点のデータです');
    await page.reload();
    await expect(table.getByLabel('備品台帳.csvの補足説明')).toHaveValue('2025 年度末の時点のデータです');
    await expect(next).toBeEnabled(); // チェック済みは外さない
  });

  test('AC-249 段階「汎用的な機能」に 7 つのカード。二段階認証を選ぶとログイン画面も選ばれ、開き直しても残り、ログイン画面を外すと二段階認証も外れる', async ({ page }) => {
    const { api, id } = await openAt(page, 1);
    await page.getByRole('button', { name: '内容をチェックする ✓' }).click();
    await modalGone(page);
    await subNext(page);
    await expect(page.getByTestId('stepper').locator('[aria-current=step]')).toContainText('汎用的な機能');
    const box = page.getByTestId('app-features');
    await expect(box.getByRole('checkbox')).toHaveCount(FEATURE_COUNT);
    await expect(box.locator('label')).toHaveText([/^ログイン画面ID とパスワード/u, /^二段階認証（Google Authenticator）/u, /^利用者の管理/u, /^役割による権限/u, /^操作の記録/u, /^CSV の書き出し/u, /^生成 AI の利用/u]);
    for (const c of await box.getByRole('checkbox').all()) await expect(c).not.toBeChecked(); // はじめはどれも選ばない
    await box.getByRole('checkbox', { name: /二段階認証/ }).click(); // 保存してから印が付く
    await expect(box.getByRole('checkbox', { name: /^ログイン画面/ })).toBeChecked();
    await expect(box.locator('label', { hasText: '二段階認証' })).toHaveCSS('border-color', 'rgb(41, 135, 55)'); // 選んだカードは #298737 の枠
    await page.reload();
    await expect(box.getByRole('checkbox', { name: /二段階認証/ })).toBeChecked();
    await expect(box.getByRole('checkbox', { name: /^ログイン画面/ })).toBeChecked();
    await box.getByRole('checkbox', { name: /^ログイン画面/ }).click();
    await expect(box.getByRole('checkbox', { name: /二段階認証/ })).not.toBeChecked();
    expect((await project(api, id)).appFeatures).toEqual([]);
    await expect(subNextBtn(page)).toBeEnabled(); // 選ばなくても進める
  });

  test('AC-288 「生成 AI の利用」を選ぶと、カードの下に作ったアプリの生成 AI の接続の欄が出て、保存するまで「次へ」を押せない', async ({ page }) => {
    const { api, id } = await openAt(page, 1);
    await page.getByRole('button', { name: '内容をチェックする ✓' }).click();
    await modalGone(page);
    await subNext(page);
    const card = page.getByTestId('app-ai');
    await expect(card).toHaveCount(0);
    await page.getByTestId('app-features').getByRole('checkbox', { name: /^生成 AI の利用/u }).click();
    await expect(card).toBeVisible();
    await expect(card.getByTestId('app-ai-state')).toHaveText('まだ入れていません');
    await expect(subNextBtn(page)).toBeDisabled();
    await card.getByLabel('API キー').fill('ui-app-key');
    await card.getByLabel('モデル').fill('claude-sonnet-5-5');
    await card.getByRole('button', { name: '保存する' }).click();
    await expect(card.getByTestId('app-ai-state')).toHaveText('保存しました。');
    await expect(card.getByLabel('API キー')).toHaveValue('');
    await expect(card.getByLabel('API キー')).toHaveAttribute('placeholder', '●●●●●●●●（保存済み）');
    await expect(subNextBtn(page)).toBeEnabled();
    const after = await project(api, id);
    expect(after.appAiSaved).toBe(true);
  });

  test('AC-31 新しいプロジェクトは 1. 初期設定・情報入力の段階「プロジェクト名・アプリ名」が開き、名前が空', async ({ page }) => {
    await loginPage(page, 'sato');
    await page.getByRole('button', { name: '＋ 新しいプロジェクト' }).click();
    await expect(page.locator('input[name=folder]')).toHaveValue('');
    await expect(page.locator('input[name=appName]')).toHaveValue('');
    await expect(page.getByLabel('フェーズとステップ').locator('[aria-current=step]')).toContainText('初期設定・情報入力');
    await expect(page.getByTestId('stepper').locator('li')).toHaveText([/プロジェクト名・アプリ名/, /アプリ原案・業務データ/, /汎用的な機能/, /実行モード/]); // B-181
    await expect(page.getByTestId('stepper').locator('[aria-current=step]')).toContainText('プロジェクト名・アプリ名');
    // 段階「アプリ原案・業務データ」まで「内容をチェックする ✓」を、最後の段階まで「次のステップへ進む →」を出さない（BR-05）
    await expect(page.getByRole('button', { name: '内容をチェックする ✓' })).toHaveCount(0);
    await expect(advanceBtn(page)).toHaveCount(0);
  });

  test('AC-148 「次へ」で段階を移り、再読み込みしても同じ段階。「前へ」で戻ると入れた名前が残る', async ({ page }) => {
    await loginPage(page, 'sato');
    await page.getByRole('button', { name: '＋ 新しいプロジェクト' }).click();
    const folder = uniq('app');
    await page.locator('input[name=folder]').fill(folder);
    await page.locator('input[name=appName]').fill('備品管理アプリ');
    await subNext(page);
    const current = page.getByTestId('stepper').locator('[aria-current=step]');
    await expect(current).toContainText('アプリ原案・業務データ');
    await page.reload();
    await expect(current).toContainText('アプリ原案・業務データ');
    await expect(page.getByTestId('drop-draft')).toBeVisible();
    await expect(page.getByRole('button', { name: '内容をチェックする ✓' })).toBeVisible();
    // BR-05 チェックが済むまで「次へ」を押せない（B-076・B-082）
    await expect(subNextBtn(page)).toBeDisabled();
    // B-085 「内容をチェックする ✓」は「前へ」「次へ」と同じ行の左端にあり、一番下のボタンの帯は出さない
    const [chk, prevB, nextB] = await Promise.all([page.getByRole('button', { name: '内容をチェックする ✓' }), page.getByRole('button', { name: '前へ', exact: true }), subNextBtn(page)].map(async (l) => (await l.boundingBox())!));
    expect(Math.abs(chk.y - nextB.y)).toBeLessThan(2);
    expect(Math.abs(prevB.y - nextB.y)).toBeLessThan(2);
    expect(chk.x + chk.width).toBeLessThan(prevB.x);
    expect(chk.x).toBeLessThan((await page.getByTestId('drop-draft').boundingBox())!.x + 2);
    await subPrev(page);
    await expect(page.locator('input[name=folder]')).toHaveValue(folder);
    await expect(page.locator('input[name=appName]')).toHaveValue('備品管理アプリ');
    await expect(page.getByRole('button', { name: '前へ', exact: true })).toHaveCount(0);
  });
});

test('AC-107 新しいプロジェクトで 1. の説明が出て、閉じると再読み込みしても出ない。2. では 2. の説明が出て、左のメニューのいまのステップの「説明を見る」で開き直せる', async ({ page }) => {
  const api = await as(page, 'sato');
  await page.goto('./');
  await page.getByRole('button', { name: '＋ 新しいプロジェクト' }).click();
  const intro = page.getByTestId('intro');
  await expect(intro).toBeVisible();
  await expect(intro).toContainText('0→1 プロトタイピング');
  await expect(intro).toContainText('1. 初期設定・情報入力を始めます');
  await expect(intro).toContainText('次のステップへ進むには: 「内容をチェックする ✓」が完了し、実行モードを選択したら');
  await expect(intro.locator('ol li')).toHaveCount(4); // 段階ごとに 1 行（手動で進めるときは 4 つ。FR-21・B-097・B-181）
  await introStart(page).click();
  await expect(intro).toHaveCount(0);
  await page.reload();
  await expect(page.getByLabel('フェーズとステップ')).toBeVisible();
  await expect(intro).toHaveCount(0);
  // API で 2. に進める
  const id = Number(new URL(page.url()).pathname.split('/').pop());
  await json(await api.patch(`api/projects/${id}`, { data: { folder: uniq('app'), appName: '備品管理アプリ' } }));
  await json(await upload(api, id, 'draft', [{ name: 'a.md', buffer: Buffer.from('# 備品管理') }]), 201);
  await toCheckStage(api, id);
  await done(api, await api.post(`api/projects/${id}/check`));
  await toLastStage1(api, id);
  await json(await api.post(`api/projects/${id}/advance`));
  await page.reload();
  await expect(intro).toContainText('2. 企画インタビューを始めます');
  await expect(intro.locator('ol li')).toHaveCount(4); // プロトタイプ企画書の作成を足した（B-129）
  await introStart(page).click();
  await expect(intro).toHaveCount(0);
  // B-125 「説明を見る」は左のメニューの、いまのステップの行にだけある
  const nav = page.getByLabel('フェーズとステップ');
  await expect(page.getByRole('button', { name: '説明を見る' })).toHaveCount(1);
  await expect(nav.locator('[aria-current=step]').getByRole('button', { name: '説明を見る' })).toBeVisible();
  await expect(page.getByTestId('guide')).not.toContainText('説明を見る');
  await nav.locator('[aria-current=step]').getByRole('button', { name: '説明を見る' }).click();
  await expect(intro).toContainText('2. 企画インタビューを始めます');
  await intro.getByRole('button', { name: '閉じる' }).click();
  await expect(intro).toHaveCount(0);
});

test('AC-109 1. でチェックを済ませて「実行モード」に進むと 1 か所から紙吹雪が出て消え、再読み込みでは出ない。2. で企画書を作ると 2 か所から出る', async ({ page }) => {
  const confetti = page.getByTestId('confetti');
  await openAt(page, 1);
  await page.getByRole('button', { name: '内容をチェックする ✓' }).click();
  await modalGone(page);
  await expect(confetti).toHaveCount(0);
  await subNext(page); // 段階「汎用的な機能」ではまだ進めない（B-181）
  await expect(page.getByTestId('app-features')).toBeVisible();
  await expect(confetti).toHaveCount(0);
  await subNext(page);
  await expect(confetti).toHaveAttribute('data-spots', '1');
  await expect(confetti).toHaveCount(0, { timeout: 5_000 });
  await page.reload();
  await expect(advanceBtn(page)).toBeEnabled();
  await page.waitForTimeout(500);
  await expect(confetti).toHaveCount(0);

  await openAt(page, 2);
  await page.getByTestId('density').getByRole('button').nth(0).click();
  await modalGone(page);
  await page.getByRole('button', { name: '質問を開始する' }).click();
  const q = page.getByTestId('question');
  for (let i = 0; i < 3; i++) {
    await q.getByRole('button').first().click();
    await page.getByTestId('action-bar').getByRole('button', { name: '次へ' }).click();
  }
  await page.getByTestId('action-bar').getByRole('button', { name: '次へ' }).click(); // 段階「プロトタイプ企画書の作成」へ（B-129）
  await expect(confetti).toHaveCount(0);
  await page.getByRole('button', { name: 'プロトタイプ企画書の作成' }).click();
  await modalGone(page);
  await expect(confetti).toHaveAttribute('data-spots', '2');
  await expect(advanceBtn(page)).toBeEnabled();
});

test.describe('ログインとシステム管理', () => {
  test('AC-23 ログアウトの後に戻ると、ログインの画面になる', async ({ page }) => {
    await loginPage(page, 'sato');
    await page.getByRole('button', { name: /佐藤 美咲/ }).click();
    await page.getByRole('menuitem', { name: 'ログアウト' }).click();
    await expect(page.getByRole('heading', { name: 'ログイン' })).toBeVisible();
    await page.goBack();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'ログイン' })).toBeVisible();
  });

  test('AC-98 ヘッダに名前・役割と、その右にアバタが出て、日付は出ない', async ({ page }) => {
    await loginPage(page, 'sato');
    const header = page.locator('header');
    await expect(header.getByTestId('avatar')).toBeVisible();
    const name = await header.getByTestId('me-name').boundingBox();
    const avatar = await header.getByTestId('avatar').boundingBox();
    expect(avatar!.x).toBeGreaterThan(name!.x + name!.width - 1); // B-042 アバタは名前の右
    await expect(header.getByRole('button', { name: /佐藤 美咲/ })).toContainText('業務担当者');
    await expect(header).not.toContainText('今日');
    await page.getByRole('button', { name: /佐藤 美咲/ }).click();
    await page.getByRole('menuitem', { name: 'ログアウト' }).click();
    await loginPage(page, 'yamamoto');
    await expect(header.getByRole('button', { name: /山本 直樹/ })).toContainText('管理者');
  });

  test('AC-24・AC-25 登録すると一覧に足され、仮のパスワードは 1 回だけ。仮のパスワードでは変更の画面', async ({ page, browser }) => {
    await loginPage(page, 'yamamoto');
    await page.getByRole('button', { name: 'システム管理', exact: true }).click();
    await page.getByRole('tab', { name: '利用者リスト' }).click();
    const id = uniq('user');
    await page.locator('input[name=newLoginId]').fill(id);
    await page.locator('input[name=newName]').fill('鈴木 一郎');
    await page.getByRole('button', { name: '登録する' }).click();
    await confirmPassword(page); // BR-33
    const temp = await page.getByTestId('temp-password').innerText();
    expect(temp.length).toBeGreaterThan(8);
    await expect(notice(page)).toBeEmpty(); // 成功の知らせはフッタに出さない（B-042）
    await page.getByRole('button', { name: '閉じる' }).click();
    await expect(page.getByTestId('users')).toContainText(id);
    await expect(page.getByTestId('users').getByRole('row', { name: new RegExp(id) })).toContainText('仮のパスワード');
    await expect(page.getByText(temp)).toHaveCount(0);

    const other = await (await browser.newContext()).newPage();
    await other.goto('./');
    await other.getByLabel('ログイン ID').fill(id);
    await other.getByLabel('パスワード', { exact: true }).fill(temp);
    await other.getByRole('button', { name: 'ログイン' }).click();
    await totpPage(other, id); // BR-45 仮のパスワードの利用者は、2 段階認証を登録してからパスワードを変える（B-152）
    await expect(other.getByRole('heading', { name: 'パスワードの変更' })).toBeVisible();
    await other.goto('./');
    await expect(other.getByRole('heading', { name: 'パスワードの変更' })).toBeVisible();
    await other.getByLabel('現在のパスワード').fill(temp);
    await other.getByLabel('新しいパスワード', { exact: true }).fill('new-password-1234');
    await other.getByLabel('新しいパスワード（確かめ）').fill('new-password-1234');
    await other.getByRole('button', { name: 'パスワードを変える' }).click();
    await expect(other.getByRole('heading', { name: 'ホーム', exact: true })).toBeVisible();
    await expect(other.getByTestId('notice')).toBeEmpty(); // 成功の知らせはフッタに出さない（B-042）
  });

  test('AC-257 登録していない人はパスワードの後に QR コードと鍵が出て、コードで登録すると仮のパスワードの変更に進む。次からはコードだけを聞かれる（B-152）', async ({ page }) => {
    const admin = await as(page, 'yamamoto');
    const c = await json<UserCreated>(await admin.post('api/admin/users', { data: { loginId: uniq('qr'), name: '二段 登録', role: 'member', password: PASSWORD } }), 201);
    await admin.post('api/auth/logout');
    await page.goto('./');
    await page.getByLabel('ログイン ID').fill(c.user.loginId);
    await page.getByLabel('パスワード', { exact: true }).fill(c.temporaryPassword);
    await page.getByRole('button', { name: 'ログイン' }).click();
    await expect(page.getByRole('heading', { name: '2 段階認証の登録' })).toBeVisible();
    await expect(page.getByRole('img', { name: '2 段階認証の QR コード' })).toHaveAttribute('src', /^data:image\/png;base64,/);
    await expect(page.getByText('QR コードを読めないときは、この鍵を手で入れてください')).toBeVisible();
    await expect(page.getByTestId('totp-secret')).toHaveText(/^[A-Z2-7]{4}( [A-Z2-7]{1,4})+$/);
    // 誤ったコードは理由を出して、画面はそのまま
    await page.getByLabel('認証アプリのコード').fill('000000');
    await page.getByRole('button', { name: '登録する' }).click();
    await expect(notice(page)).toContainText(/コードが違います|ログインに続けて失敗/);
    await expect(page.getByRole('heading', { name: '2 段階認証の登録' })).toBeVisible();
    await totpPage(page, c.user.loginId);
    await expect(page.getByRole('heading', { name: 'パスワードの変更' })).toBeVisible(); // 仮のパスワードの変更は登録の後
    await page.getByLabel('現在のパスワード').fill(c.temporaryPassword);
    await page.getByLabel('新しいパスワード', { exact: true }).fill(PASSWORD);
    await page.getByLabel('新しいパスワード（確かめ）').fill(PASSWORD);
    await page.getByRole('button', { name: 'パスワードを変える' }).click();
    await expect(page.getByRole('heading', { name: 'ホーム', exact: true })).toBeVisible();
    await page.getByRole('button', { name: /二段 登録/ }).click();
    await page.getByRole('menuitem', { name: 'ログアウト' }).click();
    await page.getByLabel('ログイン ID').fill(c.user.loginId);
    await page.getByLabel('パスワード', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'ログイン' }).click();
    await expect(page.getByRole('heading', { name: '2 段階認証', exact: true })).toBeVisible(); // 次からはコードだけ
    await expect(page.getByRole('img', { name: '2 段階認証の QR コード' })).toHaveCount(0);
    await totpPage(page, c.user.loginId);
    await expect(page.getByRole('heading', { name: 'ホーム', exact: true })).toBeVisible();
  });

  test('AC-258 利用者リストに「2 段階認証」の列が出て、「2 段階認証の初期化」をパスワードを入れ直して押すと「未登録」になる（B-152）', async ({ page }) => {
    const admin = await as(page, 'yamamoto');
    const c = await json<UserCreated>(await admin.post('api/admin/users', { data: { loginId: uniq('rs'), name: '二段 初期', role: 'member', password: PASSWORD } }), 201);
    await signIn(await request.newContext({ baseURL: BASE }), c.user.loginId, c.temporaryPassword); // 登録する
    await page.goto('admin/users');
    await expect(page.getByTestId('users').locator('thead')).toContainText('2 段階認証');
    const row = page.getByTestId('users').locator(`tr[data-login="${c.user.loginId}"]`);
    await expect(row.locator('td').nth(5)).toHaveText('登録済み');
    await row.getByRole('button', { name: '2 段階認証の初期化' }).click();
    await expect(page.getByRole('dialog', { name: 'パスワードの確認' })).toContainText(`二段 初期（${c.user.loginId}）の 2 段階認証を初期化します。`);
    await confirmPassword(page); // BR-33
    await expect(row.locator('td').nth(5)).toHaveText('未登録');
    await expect(row.getByRole('button', { name: '2 段階認証の初期化' })).toHaveCount(0);
  });

  test('AC-262 GitHub に接続できないとき、システム管理のプロキシ・生成AIプロバイダ・GitHub・利用者リストのタブに注意の枠が出て、タブ「GitHub」の状態は赤で理由を出す（B-166）', async ({ page }) => {
    await as(page, 'yamamoto');
    // GitHub の状態は API のモックの値にする（届かない GitHub は e2e/github.spec.ts で確かめる）
    await page.route('**/api/admin/github', async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const res = await route.fetch();
      await route.fulfill({ response: res, json: { ...(await res.json()), enabled: true, org: 'example-corp', problem: 'GitHub が 401 を返しました' } });
    });
    await page.goto('admin/proxy');
    await expect(page.getByTestId('github-problem')).toHaveText('GitHub に接続できません。「GitHub」のタブで確かめてください。（GitHub が 401 を返しました）');
    await page.getByRole('tab', { name: '利用者リスト' }).click();
    await expect(page.getByTestId('github-problem')).toBeVisible();
    await page.getByRole('tab', { name: 'GitHub' }).click();
    await expect(page.getByTestId('github-status')).toHaveText('GitHub に接続できません。（GitHub が 401 を返しました）');
    await expect(page.getByTestId('github-status')).toHaveCSS('color', 'rgb(217, 28, 11)');
    await page.unroute('**/api/admin/github');
    await page.reload();
    await expect(page.getByTestId('github-problem')).toHaveCount(0); // ローカルの代わりでは、いつも接続できる
  });

  test('AC-264 「GitHub」の「プロキシを通す」は、タブ「プロキシ」でプロキシを保存してあるときだけ出る（B-163）', async ({ page }) => {
    const admin = await as(page, 'yamamoto');
    try {
      await json(await admin.put('api/admin/proxy', { data: { host: '', password: PASSWORD } }));
      await page.goto('admin/github');
      const card = page.getByTestId('github-card');
      await expect(card.getByLabel('Organization')).toBeVisible();
      await expect(card.getByLabel('プロキシを通す')).toHaveCount(0);
      await json(await admin.put('api/admin/proxy', { data: { host: 'proxy.example.com', port: 8080, password: PASSWORD } }));
      await page.reload();
      await expect(card.getByLabel('プロキシを通す')).not.toBeChecked();
    } finally {
      await json(await admin.put('api/admin/proxy', { data: { host: '', password: PASSWORD } }));
    }
  });

  test('AC-26・AC-73 利用状況にすべてのプロジェクト、いまは「進行中」、2 時間以上は赤字の太字、小数 1 けた', async ({ page }) => {
    const admin = await as(page, 'yamamoto');
    const usage = await json<{ projectCount: number }>(await admin.get('api/admin/usage'));
    await page.goto('admin/usage');
    const rows = page.getByTestId('usage-table').locator('tbody tr');
    await expect(rows).toHaveCount(usage.projectCount);
    const kintai = page.getByTestId('usage-table').getByRole('row', { name: /勤怠集計アプリ/ });
    await expect(kintai.locator('td').nth(7)).toHaveText('進行中');
    const slow = kintai.locator('td').nth(6);
    await expect(slow).toHaveText('4.2');
    await expect(slow).toHaveCSS('color', 'rgb(217, 28, 11)');
    await expect(slow).toHaveCSS('font-weight', '700');
    await expect(kintai.locator('td').nth(2)).toHaveText(/^\d+\.\d$/);
    // 管理者は、プロジェクト名から読むだけで開ける（FR-14）
    await kintai.getByRole('link').click();
    await expect(page.getByTestId('readonly')).toContainText('読むだけで開いています（作った人: 佐藤 美咲）');
    await openHistory(page);
    await expect(page.getByTestId('history').locator('tbody tr').first().locator('td').first()).toHaveText(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  });

  test('AC-27・AC-29・AC-121・AC-28・AC-237・AC-240・AC-241・AC-245 「新しいAIプロバイダの追加」で Microsoft Foundry は 5 項目・Anthropic は 1 項目（B-172）。確かめて接続できるまで接続名に進めず、Microsoft Foundry は取ったデプロイから選び、名前を付けて保存すると一覧に並ぶ。「直す」で開くと伏せ字', async ({ page }) => {
    const admin = await as(page, 'yamamoto');
    try {
      await page.goto('admin/ai');
      const row = (name: string) => aiRow(page, name);
      await expect(row('Anthropic')).toContainText('使用中');
      await page.getByRole('button', { name: '新しいAIプロバイダの追加' }).click();
      const wiz = page.getByRole('dialog', { name: '新しいAIプロバイダの追加' });
      const next = wiz.getByRole('button', { name: '次へ →' });
      await expect(wiz.getByRole('radio', { name: /Anthropic/ })).toHaveAttribute('aria-checked', 'true'); // はじめは Anthropic
      await next.click();
      await expect(wiz.getByLabel('API キー', { exact: true })).toBeVisible();
      await expect(wiz.getByLabel('モデル', { exact: true })).toHaveCount(0); // B-172 モデルは 3. で接続できた後に選ぶ
      await expect(wiz.locator('input, select')).toHaveCount(1); // プロキシを保存していなければ「プロキシを通す」は出さない
      await wiz.getByRole('button', { name: '← 前へ' }).click();
      await wiz.getByRole('radio', { name: /Microsoft Foundry/ }).click();
      await next.click();
      const foundryLabels = ['接続方式', 'エンドポイント', 'API キー', 'API バージョン', 'デプロイ名'];
      for (const l of foundryLabels) await expect(wiz.getByLabel(l, { exact: true })).toBeVisible();
      await expect(wiz.locator('input, select')).toHaveCount(foundryLabels.length);
      // AC-241 Anthropic の形では API バージョンを出さない
      await wiz.locator('select[name=foundry-apiFormat]').selectOption('anthropic');
      await expect(wiz.getByLabel('API バージョン', { exact: true })).toHaveCount(0);
      await wiz.locator('select[name=foundry-apiFormat]').selectOption('openai');
      await wiz.locator('input[name=foundry-endpoint]').fill('https://ui-test.example.com');
      await wiz.locator('input[name=foundry-apiKey]').fill('bad-ui-key');
      // B-170 デプロイ名は入れなくてよい（確かめるときに取る）
      await wiz.locator('input[name=foundry-apiVersion]').fill('2024/02/01');
      await next.click();
      await expect(wiz).toContainText('2024-10-21 の形で入れてください');
      await wiz.locator('input[name=foundry-apiVersion]').fill('2024-02-01');
      await next.click();
      await expect(wiz.locator('select[name=foundry-model]')).toHaveCount(0); // 確かめるまで「使うデプロイ」は出さない
      await expect(next).toBeDisabled(); // 確かめるまで接続名に進めない（B-170）
      await wiz.getByRole('button', { name: '接続を確かめる' }).click();
      // AC-121 パスワードを入れるまで「続ける」を押せず、誤ったパスワードではダイアログの中に出る（BR-33・FR-108）
      const pwDialog = page.getByRole('dialog', { name: 'パスワードの確認' });
      await expect(pwDialog.getByRole('button', { name: '続ける' })).toBeDisabled();
      await pwDialog.getByLabel('パスワード', { exact: true }).fill('wrong-password');
      await pwDialog.getByRole('button', { name: '続ける' }).click();
      await expect(pwDialog).toContainText('パスワードが違います');
      await expect(notice(page)).toBeEmpty(); // フッタには出さない
      await confirmPassword(page);
      await expect(pwDialog).toHaveCount(0);
      // AC-28 誤った API キーでは「接続できませんでした」と理由が出て、進めない
      await expect(wiz.getByTestId('ai-wizard-status')).toContainText('接続できませんでした。（API キーが正しくありません）');
      await expect(next).toBeDisabled();
      await wiz.getByRole('button', { name: '← 前へ' }).click();
      await wiz.locator('input[name=foundry-apiKey]').fill('ui-secret-key');
      await next.click();
      await wiz.getByRole('button', { name: '接続を確かめる' }).click();
      await confirmPassword(page);
      await expect(wiz.getByTestId('ai-wizard-status')).toHaveText('接続できました');
      // AC-240 取ったデプロイ名の一覧から選ぶ（はじめは確かめた先頭のデプロイ）
      await expect(wiz.locator('select[name=foundry-model] option')).toHaveText(['claude-fake-dep-a', 'claude-fake-dep-b']);
      await expect(wiz.locator('select[name=foundry-model]')).toHaveValue('claude-fake-dep-a');
      await wiz.locator('select[name=foundry-model]').selectOption('claude-fake-dep-b');
      await next.click();
      // AC-245 接続名の欄にも、ほかの入力欄と同じ枠と上下の余白が付いている（B-173）
      const nameBox = wiz.getByLabel('接続名');
      await expect(nameBox).toHaveCSS('border-top-width', '1px');
      await expect(nameBox).toHaveCSS('border-top-color', 'rgb(181, 184, 186)');
      await expect(nameBox).toHaveCSS('padding-top', '8px');
      await expect(nameBox).toHaveCSS('padding-bottom', '8px');
      // AC-237 接続名は必須で、ほかの接続と同じ名前は付けられない
      const save = wiz.getByRole('button', { name: '保存する' });
      await save.click();
      await expect(wiz).toContainText('接続名を入れてください（50 文字まで）');
      await wiz.getByLabel('接続名').fill('Anthropic');
      await save.click();
      await expect(wiz.getByTestId('ai-save-error')).toContainText('同じ名前の接続があります');
      await wiz.getByLabel('接続名').fill('UI の Foundry');
      await save.click(); // パスワードは「接続を確かめる」で入れたものを使う（B-087）
      await expect(wiz).toHaveCount(0);
      await expect(pwDialog).toHaveCount(0);
      await expect(row('UI の Foundry')).toContainText('Microsoft Foundry');
      await expect(row('UI の Foundry')).toContainText('claude-fake-dep-b');
      await expect(row('UI の Foundry').getByTestId('ai-status')).toContainText('接続済み'); // BR-26 保存するときに確かめ直して記録する
      await expect(row('UI の Foundry')).not.toContainText('使用中'); // 使う接続は変わらない（B-109）
      await expect(notice(page)).toBeEmpty(); // 成功の知らせはフッタに出さない（B-042）
      await page.reload();
      await row('UI の Foundry').getByRole('button', { name: '修正' }).click();
      const edit = page.getByRole('dialog', { name: '接続を直す' });
      await expect(edit.getByRole('radio')).toHaveCount(0); // 接続先は変えられない
      await expect(edit.locator('input[name=foundry-endpoint]')).toHaveValue('https://ui-test.example.com');
      await expect(edit.locator('input[name=foundry-apiVersion]')).toHaveValue('2024-02-01');
      await expect(edit.locator('input[name=foundry-deployments]')).toHaveValue('');
      await expect(edit.locator('input[name=foundry-apiKey]')).toHaveValue('');
      await expect(edit.locator('input[name=foundry-apiKey]')).toHaveAttribute('placeholder', /●/);
      await expect(page.locator('body')).not.toContainText('ui-secret-key');
      await edit.getByRole('button', { name: 'キャンセル' }).click();
      await expect(edit).toHaveCount(0);
    } finally {
      const made = await aiByName(admin, 'UI の Foundry');
      if (made) await json(await admin.delete(`api/admin/ai-settings/${made.id}`, { data: { password: PASSWORD } }));
      await saveAi(admin, 'anthropic', SAMPLE_AI);
    }
  });

  test('AC-213 接続の一覧の状態はピルで出し、接続済みは緑、未確認は灰色、接続エラーは赤', async ({ page }) => {
    const admin = await as(page, 'yamamoto');
    try {
      await saveAi(admin, 'anthropic', SAMPLE_AI, false, 'UI 213');
      await page.goto('admin/ai');
      const pill = (name: string) => aiRow(page, name).getByTestId('ai-status-pill');
      await expect(pill('Anthropic')).toHaveText('接続済み');
      await expect(pill('Anthropic')).toHaveClass(/rounded-full/);
      await expect(pill('Anthropic')).toHaveClass(/bg-selected/);
      await json(await admin.post('api/test/fake', { data: { connFail: true } }));
      await json(await admin.post('api/test/verify-all'));
      await page.reload();
      await expect(pill('UI 213')).toHaveText('接続エラー');
      await expect(pill('UI 213')).toHaveClass(/bg-\[#FDECEA\]/);
    } finally {
      await json(await admin.post('api/test/fake', { data: { connFail: false } }));
      await json(await admin.post('api/test/verify-all'));
      const s = await aiByName(admin, 'UI 213');
      if (s) await admin.delete(`api/admin/ai-settings/${s.id}`, { data: { password: PASSWORD } });
    }
  });

  test('AC-168・AC-238 「未確認」の接続では「この接続を使う」を押せず、確かめたあとに押してパスワードを入れると「使用中」が移る。使っている接続には「削除」を出さず、ほかの接続は削除できる', async ({ page }) => {
    const admin = await as(page, 'yamamoto');
    const foundry = { endpoint: 'https://ui-168.example.com', deployments: 'claude-168', model: 'claude-168', apiKey: 'k-168', useProxy: true };
    try {
      await saveAi(admin, 'foundry', foundry, false, 'UI 168');
      // プロキシを保存し直すと、プロキシを通す接続は「未確認」に戻る（BR-26）
      await json(await admin.put('api/admin/proxy', { data: { host: 'proxy-168.example.com', port: 8080, password: PASSWORD } }));
      await page.goto('admin/ai');
      const row = (name: string) => aiRow(page, name);
      await expect(row('Anthropic').getByRole('button', { name: 'この接続を使う' })).toHaveCount(0); // 使っている接続には出さない
      await expect(row('Anthropic').getByRole('button', { name: '削除' })).toHaveCount(0);
      const use = row('UI 168').getByRole('button', { name: 'この接続を使う' });
      await expect(row('UI 168').getByTestId('ai-status')).toHaveText('未確認');
      await expect(row('UI 168')).toContainText('プロキシを通す');
      await expect(use).toBeDisabled();
      await row('UI 168').getByRole('button', { name: '接続確認' }).click();
      await confirmPassword(page);
      await expect(row('UI 168').getByTestId('ai-status')).toContainText('接続済み');
      await expect(use).toBeEnabled();
      await use.click();
      await confirmPassword(page); // BR-33
      await expect(row('UI 168')).toContainText('使用中');
      await expect(row('Anthropic')).not.toContainText('使用中');
      await expect(row('UI 168').getByRole('button', { name: '削除' })).toHaveCount(0);
      // 使っていない接続（Anthropic に戻してから UI 168）を削除する
      await row('Anthropic').getByRole('button', { name: 'この接続を使う' }).click();
      await confirmPassword(page);
      await expect(row('Anthropic')).toContainText('使用中');
      await row('UI 168').getByRole('button', { name: '削除' }).click();
      const pw = page.getByRole('dialog', { name: 'パスワードの確認' });
      await expect(pw).toContainText('接続「UI 168」を削除します。元に戻せません。');
      await confirmPassword(page);
      await expect(row('UI 168')).toHaveCount(0);
    } finally {
      await json(await admin.put('api/admin/proxy', { data: { host: '', password: PASSWORD } }));
      await saveAi(admin, 'anthropic', SAMPLE_AI);
      const made = await aiByName(admin, 'UI 168');
      if (made) await json(await admin.delete(`api/admin/ai-settings/${made.id}`, { data: { password: PASSWORD } }));
    }
  });

  test('AC-230 「プロキシ」はホストとポート番号の形を確かめ、認証を使うときだけ ID とパスワードを入れ、パスワードを入れ直して保存すると、プロキシを通す接続が「未確認」に戻る。プロキシを保存すると、ウィザードに「プロキシを通す」が出る', async ({ page }) => {
    const admin = await as(page, 'yamamoto');
    try {
      await saveAi(admin, 'anthropic', { ...SAMPLE_AI, useProxy: true });
      await page.goto('admin/proxy');
      const card = page.getByTestId('proxy-card');
      await expect(page.getByTestId('proxy-status')).toHaveText('プロキシを使っていません');
      await expect(card).not.toContainText('プロキシを使う接続'); // B-170 接続ごとにウィザードで選ぶ
      await expect(card.getByLabel('ユーザ ID')).toBeDisabled(); // B-165 認証を使うまでは入れられない
      await expect(card.getByLabel('パスワード')).toBeDisabled();
      await card.getByLabel('プロキシホスト').fill('http://proxy.example.com');
      await card.getByLabel('ポート番号').fill('99999');
      await card.getByRole('button', { name: '保存する' }).click();
      await expect(card).toContainText('ホスト名か IP アドレスを入れてください');
      await expect(card).toContainText('1〜65535 のポート番号を入れてください');
      await card.getByLabel('プロキシホスト').fill('proxy.example.com');
      await card.getByLabel('ポート番号').fill('8080');
      await card.getByLabel('プロキシの認証を使う').check();
      await card.getByRole('button', { name: '保存する' }).click();
      await expect(card).toContainText('ユーザ ID を入れてください');
      await expect(card).toContainText('パスワードを入れてください');
      await card.getByLabel('ユーザ ID').fill('svc-217');
      await card.getByLabel('パスワード').fill('proxy-pass-217');
      await card.getByRole('button', { name: '保存する' }).click();
      await confirmPassword(page); // BR-33
      await expect(page.getByTestId('proxy-status')).toContainText('保存しました。プロキシを通す接続は');
      await page.reload();
      await expect(card.getByLabel('プロキシホスト')).toHaveValue('proxy.example.com');
      await expect(card.getByLabel('ポート番号')).toHaveValue('8080');
      await expect(card.getByLabel('プロキシの認証を使う')).toBeChecked();
      await expect(card.getByLabel('パスワード')).toHaveValue('');
      await expect(card.getByLabel('パスワード')).toHaveAttribute('placeholder', '●●●●●●●●（保存済み）');
      await page.goto('admin/ai');
      const row = aiRow(page, 'Anthropic');
      await expect(row.getByTestId('ai-status')).toHaveText('未確認'); // BR-26 プロキシを通す接続
      await expect(row).toContainText('プロキシを通す');
      await row.getByRole('button', { name: '修正' }).click();
      await expect(page.getByRole('dialog', { name: '接続を直す' }).getByLabel('プロキシを通す')).toBeChecked(); // AC-27 プロキシを保存してあれば出す
    } finally {
      await json(await admin.put('api/admin/proxy', { data: { host: '', password: PASSWORD } }));
      await saveAi(admin, 'anthropic', { ...SAMPLE_AI, useProxy: false });
    }
  });

  test('AC-151 Anthropic は API キーだけで「接続を確かめる」ができ、成功すると 3. に「モデル」が出て、選択肢が AI サービスから取った一覧になる。選んだモデルで保存でき、「直す」で開き直しても残る', async ({ page }) => {
    const admin = await as(page, 'yamamoto');
    try {
      // B-172 モデルを送らずに確かめると、一覧の先頭のモデルで確かめ、そのモデルを返す
      const listed = ['claude-fable-5-2', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5']; // 偽の AI が返す一覧（本物は Models API。e2e/sandbox-ai.spec.ts）
      const tried = await json<AiTestResult>(await admin.post('api/admin/ai-settings/test', { data: { provider: 'anthropic', apiKey: 'only-key', password: PASSWORD } }));
      expect(tried).toMatchObject({ ok: true, model: listed[0], models: listed });
      // 保存するときはモデルが要る
      expect((await admin.post('api/admin/ai-settings', { data: { provider: 'anthropic', apiKey: 'only-key', name: 'UI 151', password: PASSWORD } })).status()).toBe(400);
      await page.goto('admin/ai');
      await aiRow(page, 'Anthropic').getByRole('button', { name: '修正' }).click();
      const wiz = page.getByRole('dialog', { name: '接続を直す' });
      const next = wiz.getByRole('button', { name: '次へ →' });
      await expect(wiz.getByLabel('モデル', { exact: true })).toHaveCount(0); // 2. には出さない
      await next.click();
      await expect(wiz.getByLabel('モデル', { exact: true })).toHaveCount(0); // 確かめるまで出さない
      await wiz.getByRole('button', { name: '接続を確かめる' }).click();
      await confirmPassword(page);
      await expect(wiz.getByTestId('ai-wizard-status')).toHaveText('接続できました');
      const model = wiz.getByLabel('モデル', { exact: true });
      await expect(model.locator('option')).toHaveText(listed);
      await expect(model).toHaveValue(SAMPLE_AI.model); // はじめは確かめたモデル（直すときは保存してあるモデル）
      await model.selectOption('claude-fable-5-2');
      await expect(next).toBeEnabled(); // 選び直しても確かめ直さなくてよい（保存するときにバックエンドが確かめ直す）
      await next.click();
      await wiz.getByRole('button', { name: '保存する' }).click();
      await expect(wiz).toHaveCount(0);
      await expect(aiRow(page, 'Anthropic')).toContainText('claude-fable-5-2');
      const saved = (await aiByName(admin, 'Anthropic'))!;
      expect(saved.model).toBe('claude-fable-5-2');
      expect(saved.verifiedAt).not.toBeNull();
      expect(saved.models).toEqual(listed);
      // B-109 開き直しても、取った一覧が選択肢に出て、保存したモデルを選んでいる
      await page.reload();
      await aiRow(page, 'Anthropic').getByRole('button', { name: '修正' }).click();
      const edit = page.getByRole('dialog', { name: '接続を直す' });
      await edit.getByRole('button', { name: '次へ →' }).click();
      await edit.getByRole('button', { name: '接続を確かめる' }).click();
      await confirmPassword(page);
      await expect(edit.getByLabel('モデル', { exact: true }).locator('option')).toHaveText(listed);
      await expect(edit.getByLabel('モデル', { exact: true })).toHaveValue('claude-fable-5-2');
    } finally {
      await saveAi(admin, 'anthropic', SAMPLE_AI);
    }
  });
});

test.describe('一覧と枠', () => {
  test('AC-30 3. のカードは 0→1 のラベル、帯は 1.・2. が完了、3. が進行中', async ({ page }) => {
    await loginPage(page, 'sato');
    const card = page.getByTestId('project-card').filter({ hasText: '備品管理アプリ' }).filter({ hasText: 'bihin_kanri' });
    await expect(card).toContainText('0→1 プロトタイピング');
    const bars = card.getByLabel('進み具合').locator('span');
    await expect(bars.nth(0)).toHaveCSS('background-color', 'rgb(41, 135, 55)');
    await expect(bars.nth(1)).toHaveCSS('background-color', 'rgb(41, 135, 55)');
    await expect(bars.nth(2)).toHaveCSS('background-color', 'rgb(123, 197, 131)');
    await expect(bars.nth(3)).toHaveCSS('background-color', 'rgb(216, 217, 218)');
  });

  test('AC-103 カードにプロジェクト名・作成日時・最終更新が 1 行ずつ出て、直したプロジェクトが先頭に来る', async ({ page }) => {
    const api = await as(page, 'sato');
    const a = await driveTo(api, 1);
    await page.waitForTimeout(1100); // 日時は秒の単位で持つので、作った順と直した順を分ける
    const b = await driveTo(api, 1);
    await page.goto('./');
    const first = page.getByTestId('project-card').first();
    await expect(first).toContainText((await project(api, b)).folder);
    await expect(first.getByTestId('card-folder')).toHaveText(`プロジェクト名 ${(await project(api, b)).folder}`);
    await expect(first.getByTestId('card-started')).toHaveText(/^作成日時 \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    await expect(first.getByTestId('card-updated')).toHaveText(/^最終更新 \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    await page.waitForTimeout(1100);
    const pa = await project(api, a);
    await json(await api.patch(`api/projects/${a}`, { data: { folder: pa.folder, appName: '備品管理アプリ（直した）' } }));
    await page.reload();
    await expect(page.getByTestId('project-card').first()).toContainText('備品管理アプリ（直した）');
  });

  test('AC-32 テストの段階で閉じたプロジェクトを開くと、テストの段階が開く', async ({ page }) => {
    const { id } = await openAt(page, 'test');
    await page.goto('./');
    await page.goto(`projects/${id}`);
    await expect(page.getByTestId('stepper').locator('[aria-current=step]')).toContainText('テスト');
    await expect(page.getByTestId('traceability')).toBeVisible(); // B-137 最初のタブはトレーサビリティ
  });

  test('AC-33 メニューを畳むと 64px。スクロールしてもヘッダとメニューは動かない', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 500 });
    await openAt(page, 1);
    const nav = page.getByLabel('フェーズとステップ');
    await page.getByRole('button', { name: 'メニューを畳む' }).click();
    expect((await nav.boundingBox())?.width).toBe(64);
    await expect(nav.getByText('情報入力')).toHaveCount(0);
    await expect(nav.getByRole('button')).toHaveCount(2); // 開くボタンと、いまのステップの「説明を見る」の「?」だけ（履歴はプロジェクトの管理へ移した。B-003・B-125）
    await expect(nav.getByRole('button', { name: '説明を見る' })).toHaveText('?');
    await page.mouse.wheel(0, 800);
    await page.waitForTimeout(200);
    expect((await page.locator('header').boundingBox())?.y).toBe(0);
    expect((await nav.boundingBox())?.y).toBeLessThanOrEqual(90);
  });
});

test.describe('2. 企画インタビュー', () => {
  test('AC-37・AC-38・AC-39・AC-40・AC-214 密度の数、質問の表、残りの数、最後の後は記録が開く、プロトタイプ企画書の作成は 1 つの枠', async ({ page }) => {
    const { id } = await openAt(page, 2);
    const cards = page.getByTestId('density').getByRole('button');
    await expect(cards).toHaveCount(3);
    await expect(cards.nth(0)).toContainText('最小（3 問）');
    await expect(cards.nth(1)).toContainText('標準（5 問）');
    await expect(cards.nth(2)).toContainText('しっかり（7 問）');
    await cards.nth(1).click();
    await modalGone(page);
    const list = page.getByTestId('question-list');
    await expect(list.locator('tbody tr')).toHaveCount(5);
    await expect(list.locator('thead')).toContainText('番号カテゴリ質問');
    await page.getByRole('button', { name: '質問を開始する' }).click();
    const q = page.getByTestId('question');
    const next = page.getByTestId('action-bar').getByRole('button', { name: '次へ' });
    await q.getByRole('button').first().click();
    await next.click();
    await expect(q).toContainText('残り 4 問');
    await page.getByLabel('自由記述').fill('総務課の担当者だけ');
    await next.click();
    await expect(q).toContainText('残り 3 問');
    await expect(q.getByRole('button', { name: '未決事項にする' })).toBeVisible();
    for (let i = 0; i < 3; i++) {
      await q.getByRole('button').first().click();
      await next.click();
    }
    // B-129 最後に答えても企画書は作らず、「次へ」で段階「プロトタイプ企画書の作成」に進む
    await expect(page.getByText('すべての質問に答えました（5 問）。')).toBeVisible();
    await expect(advanceBtn(page)).toHaveCount(0);
    await next.click();
    await expect(page.getByTestId('stepper').locator('[aria-current=step]')).toContainText('プロトタイプ企画書の作成');
    // AC-214 説明の文・開いたままの記録の表・ボタンが 1 つの枠の中にこの順に出て、ボタンは表より下の右端（B-151）
    const box = page.getByTestId('planning-docs');
    const make = box.getByRole('button', { name: 'プロトタイプ企画書の作成' });
    await expect(box.getByText('回答をもとに、AI がプロトタイプ企画書とインタビュー記録を作成します。')).toBeVisible();
    await expect(box.getByRole('heading', { name: 'インタビュー記録（5 件）' })).toBeVisible();
    await expect(box.locator('tbody tr')).toHaveCount(5);
    await expect(box.getByRole('button', { name: /インタビュー記録/ })).toHaveCount(0);
    const [boxB, textB, tableB, makeB] = await Promise.all([box.boundingBox(), box.locator('p').first().boundingBox(), box.locator('table').boundingBox(), make.boundingBox()]);
    expect(textB!.y + textB!.height).toBeLessThanOrEqual(tableB!.y);
    expect(makeB!.y).toBeGreaterThanOrEqual(tableB!.y + tableB!.height);
    expect(boxB!.x + boxB!.width - (makeB!.x + makeB!.width)).toBeLessThan(40);
    await make.click();
    await modalGone(page);
    await expect(advanceBtn(page)).toBeEnabled();
    await expect(make).toBeDisabled();
    await expect(box.getByText('企画書の初期版とインタビュー記録を作りました。')).toBeVisible();
    await page.goto('./');
    await page.goto(`projects/${id}`);
    await expect(page.getByTestId('planning-docs').getByRole('heading', { name: 'インタビュー記録（5 件）' })).toBeVisible();
    await expect(page.getByText('総務課の担当者だけ')).toBeVisible();
  });
});

test.describe('2.・4. の質問の答え方（B-034）', () => {
  test('AC-92 選択肢を 2 つ選んでも進まず、「次へ」で進み、記録に「、」でつないで出る', async ({ page }) => {
    await openAt(page, 2);
    await page.getByTestId('density').getByRole('button').nth(0).click();
    await modalGone(page);
    await page.getByRole('button', { name: '質問を開始する' }).click();
    const q = page.getByTestId('question');
    const next = page.getByTestId('action-bar').getByRole('button', { name: '次へ' });
    const opts = q.locator('.grid button');
    await expect(next).toBeDisabled();
    const a = (await opts.nth(0).textContent()) ?? '';
    const b = (await opts.nth(1).textContent()) ?? '';
    await opts.nth(0).click();
    await opts.nth(1).click();
    await expect(q).toContainText('残り 3 問');
    await expect(opts.nth(0)).toHaveAttribute('aria-pressed', 'true');
    await expect(opts.nth(1)).toHaveAttribute('aria-pressed', 'true');
    const undecided = q.getByRole('button', { name: '未決事項にする' });
    await undecided.click();
    await expect(opts.nth(0)).toHaveAttribute('aria-pressed', 'false');
    await undecided.click();
    await expect(next).toBeDisabled();
    await opts.nth(0).click();
    await opts.nth(1).click();
    await next.click();
    await expect(q).toContainText('残り 2 問');
    await page.getByRole('button', { name: /インタビュー記録（1 件）/ }).click();
    await expect(page.getByText(`${a}、${b}`)).toBeVisible();
  });

  test('AC-105 「← 前の質問」で前の答えを選んだ状態で戻り、答え直すと次の質問に進んで記録が変わる', async ({ page }) => {
    await openAt(page, 2);
    await page.getByTestId('density').getByRole('button').nth(0).click();
    await modalGone(page);
    await page.getByRole('button', { name: '質問を開始する' }).click();
    const q = page.getByTestId('question');
    const next = page.getByTestId('action-bar').getByRole('button', { name: '次へ' });
    const back = page.getByTestId('action-bar').getByRole('button', { name: '← 前の質問' });
    const opts = q.locator('.grid button');
    await expect(back).toHaveCount(0);
    for (const s of ['① 選択肢から選ぶ（複数選べます）', '② 文で答える・指定する', '③ 未決事項にする']) await expect(q).toContainText(s);
    // ①②③ は等しい幅の列にして横に並べる（FR-33。B-072）
    const cols = await Promise.all(['① 選択肢から選ぶ（複数選べます）', '② 文で答える・指定する', '③ 未決事項にする'].map(async (t) => (await q.getByText(t, { exact: true }).locator('..').boundingBox())!));
    expect(cols[1].x).toBeGreaterThan(cols[0].x);
    expect(cols[2].x).toBeGreaterThan(cols[1].x);
    expect(Math.abs(cols[1].y - cols[0].y)).toBeLessThan(2);
    expect(Math.abs(cols[2].y - cols[0].y)).toBeLessThan(2);
    expect(Math.abs(cols[1].width - cols[0].width)).toBeLessThan(2);
    expect(Math.abs(cols[2].width - cols[0].width)).toBeLessThan(2);
    // B-086 見出しは本文と同じ 14px、見出しの下は 12px
    for (const t of ['① 選択肢から選ぶ（複数選べます）', '② 文で答える・指定する', '③ 未決事項にする']) {
      const h = q.getByText(t, { exact: true });
      await expect(h).toHaveCSS('font-size', '14px');
      await expect(h).toHaveCSS('margin-bottom', '12px');
    }
    await opts.nth(0).click();
    await next.click();
    await expect(q).toContainText('質問 2 / 3');
    const before = (await opts.nth(0).textContent()) ?? '';
    const after = (await opts.nth(1).textContent()) ?? '';
    await opts.nth(0).click();
    await page.getByLabel('自由記述').fill('補足');
    await next.click();
    await expect(q).toContainText('質問 3 / 3');
    await back.click();
    await expect(q).toContainText('質問 2 / 3');
    await expect(opts.nth(0)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByLabel('自由記述')).toHaveValue('補足');
    await opts.nth(0).click();
    await opts.nth(1).click();
    await page.getByLabel('自由記述').fill('');
    await next.click();
    await expect(q).toContainText('質問 3 / 3');
    await expect(q).toContainText('残り 1 問');
    await page.getByRole('button', { name: /インタビュー記録（2 件）/ }).click();
    await expect(page.getByRole('cell', { name: after, exact: true })).toBeVisible();
    await expect(page.getByText(`${before}、補足`)).toHaveCount(0);
  });

  test('AC-283 答えてから次の質問が出るまで、前の質問のカードは押せず、次の質問は何も選んでいない状態で出る（2.・4.）', async ({ page }) => {
    const api = await as(page, 'sato');
    // 4. も 2 問目が最後の質問にならないように 3 問にする（最後の質問のボタンは「要件定義書・設計書の作成」。B-146）
    await json(await api.post('api/test/fake', { data: { specsQuestions: 3 } }));
    try {
      // 答えを保存した後の、質問の読み直しを遅らせて、前の質問が残る間を作る（B-191）
      const reloadDelayMs = 1500;
      let slow = false;
      await page.route(/\/api\/projects\/\d+\/(?:interview|specs\/questions)$/u, async (route) => {
        if (slow && route.request().method() === 'GET') {
          await sleep(reloadDelayMs);
        }
        await route.continue();
      });
      const card = page.getByTestId('question');
      const opts = card.locator('.grid button');
      const next = page.getByTestId('action-bar').getByRole('button', { name: '次へ', exact: true });
      const answerWhileSlow = async (answers: RegExp): Promise<void> => {
        await expect(card).toContainText('質問 1 / ');
        await opts.nth(0).click();
        slow = true;
        const saved = page.waitForResponse((response) => answers.test(response.url()) && response.request().method() === 'POST');
        await next.click();
        await saved;
        await expect(card).toContainText('質問 1 / ');
        await expect(opts.nth(0)).toBeDisabled();
        await expect(next).toBeDisabled();
        slow = false;
        await expect(card).toContainText('質問 2 / ');
        await expect(opts.nth(0)).toBeEnabled();
        await expect(opts.nth(0)).toHaveAttribute('aria-pressed', 'false');
        await expect(next).toBeDisabled();
      };
      // 2. 企画インタビュー
      await openAt(page, 2);
      await page.getByTestId('density').getByRole('button').nth(0).click();
      await modalGone(page);
      await page.getByRole('button', { name: '質問を開始する' }).click();
      await answerWhileSlow(/\/interview\/answers$/u);
      // 4. 要件・設計に関するインタビュー
      const specsStep: Target = 4;
      await openAt(page, specsStep);
      await page.getByRole('button', { name: 'インタビュー内容の分析' }).click();
      await modalGone(page);
      await page.getByRole('button', { name: 'インタビューを始める' }).click();
      await answerWhileSlow(/\/specs\/answers$/u);
    } finally {
      await json(await api.post('api/test/fake', { data: { specsQuestions: 0 } }));
    }
  });
});

test.describe('3. プロトタイピング', () => {
  test('AC-42・AC-43・AC-44 見出しは「アプリのデザインシステム」で、カードに特徴の文。参照は別のタブ。最初から Human Interface Guidelines を選んでいて「次へ」が押せる。作ると「次へ」が出て、履歴に版 1。「次へ」で動作確認へ進み、開くと別のタブ。「次へ」で修正へ', async ({ page, context }) => {
    const { id } = await openAt(page, 3);
    const bar = page.getByTestId('action-bar');
    const current = page.getByTestId('stepper').locator('[aria-current=step]');
    await expect(current).toContainText('デザインシステムの選択'); // B-131
    await expect(page.getByRole('radio', { name: /Human Interface Guidelines/ })).toBeChecked(); // FR-41 最初は先頭（B-097）
    // B-179 見出しの名前と、カードごとの特徴の文
    await expect(page.getByRole('heading', { name: 'アプリのデザインシステム' })).toBeVisible();
    await expect(page.getByTestId('design-systems').getByTestId('ds-desc')).toHaveCount(4);
    await expect(page.getByRole('radio', { name: /Material Design/ })).toContainText('色とカードの影で区切り');
    const ref = page.getByTestId('design-systems').getByRole('link', { name: '参照 ↗' }).first();
    await expect(ref).toHaveAttribute('target', '_blank');
    await expect(ref).toHaveAttribute('href', 'https://developer.apple.com/design/human-interface-guidelines');
    await expect(bar.getByRole('button', { name: '次へ', exact: true })).toBeEnabled();
    await bar.getByRole('button', { name: '次へ', exact: true }).click();
    await expect(current).toContainText('プロトタイプの作成');
    await expect(page.getByTestId('proto-create')).toContainText('Human Interface Guidelines（Apple）');
    await expect(bar.getByRole('button', { name: 'プロトタイプの作成' })).toHaveCount(0); // ボタンは説明と同じ行に置く
    await page.getByTestId('proto-create').getByRole('button', { name: 'プロトタイプの作成' }).click();
    await modalGone(page);
    await expect(current).toContainText('プロトタイプの作成');
    await expect(page.getByRole('button', { name: 'プロトタイプを開く ↗' })).toHaveCount(0); // 開くのは動作確認の段階（B-131）
    await bar.getByRole('button', { name: '次へ', exact: true }).click();
    await expect(current).toContainText('プロトタイプの動作確認');
    const [tab] = await Promise.all([context.waitForEvent('page'), page.getByRole('button', { name: 'プロトタイプを開く ↗' }).click()]);
    await expect.poll(() => tab.url()).toContain(`/preview/${id}/prototype/`);
    await expect(tab.locator('h1')).toHaveText('備品管理アプリ');
    await tab.close();
    await bar.getByRole('button', { name: '次へ', exact: true }).click();
    await expect(current).toContainText('プロトタイプの修正');
    await openHistory(page);
    await expect(page.getByTestId('history').locator('tbody tr').first()).toContainText('プロトタイプの版 1');
  });

  test('AC-189 プロトタイプのファイルがないときに「プロトタイプを開く ↗」を押すと、待たずに理由が出てタブは開かず、ファイルがあれば別のタブに出る', async ({ page, context }) => {
    const { api, id } = await openAt(page, 3);
    await makePrototype(api, id);
    const file = path.join(TEST_DIR, 'workspaces', `p${id}`, 'docs/プロトタイプ_画面イメージ/index.html');
    const html = fs.readFileSync(file, 'utf8');
    fs.rmSync(file);
    try {
      await page.reload();
      const pages = context.pages().length;
      await page.getByRole('button', { name: 'プロトタイプを開く ↗' }).click();
      const dialog = page.getByRole('dialog', { name: 'プロトタイプを開く' });
      await expect(dialog).toContainText('プロトタイプを開けませんでした。（プロトタイプの画面のファイル（docs/プロトタイプ_画面イメージ/index.html）がありません。', { timeout: 3_000 }); // 待たない（B-169）
      expect(context.pages().length).toBe(pages); // 空のタブを開かない
      await dialog.getByRole('button', { name: '閉じる' }).click();
      fs.writeFileSync(file, html);
      const [tab] = await Promise.all([context.waitForEvent('page'), page.getByRole('button', { name: 'プロトタイプを開く ↗' }).click()]);
      await expect.poll(() => tab.url()).toContain(`/preview/${id}/prototype/`);
      await expect(tab.locator('h1')).toHaveText('備品管理アプリ');
      await expect.poll(async () => (await project(api, id)).previewOpened).toBe(true); // 開けたときに記録する（FR-47）
    } finally {
      if (!fs.existsSync(file)) fs.writeFileSync(file, html);
    }
  });

  test('AC-45・AC-47 空なら押せない。直すと版が上がる。画面構成の型は選ばない。デザインシステムを変えても直した内容は残る', async ({ page }) => {
    const { api, id } = await openAt(page, 3);
    await makePrototype(api, id);
    await page.reload();
    const fix = page.getByRole('button', { name: 'プロトタイプの修正' });
    await expect(fix).toBeDisabled();
    await page.getByPlaceholder('例: 返却予定日を過ぎた行を赤くする').fill('返却予定日を過ぎた行を赤くする');
    await fix.click();
    await modalGone(page);
    await expect.poll(async () => (await project(api, id)).protoVersion, { timeout: 20_000 }).toBe(2);
    await modalGone(page);
    await expect(notice(page)).toBeEmpty(); // 成功の知らせはフッタに出さない（B-042）
    // B-180 画面の並べ方の言葉があっても、画面構成の型を選ばせずに直す
    await page.getByPlaceholder('例: 返却予定日を過ぎた行を赤くする').fill('一覧をカレンダで見たい');
    await fix.click();
    await expect.poll(async () => (await project(api, id)).protoVersion, { timeout: 20_000 }).toBe(3);
    await modalGone(page);
    await expect(page.getByText('画面構成を選んでください')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '← デザインシステムを選び直す' })).toHaveCount(0); // 3. では選び直さない（B-131。画面からは B-134）
    await done(api, await api.post(`api/projects/${id}/prototype/design-system`, { data: { designSystem: 'material' } }));
    await expect.poll(async () => (await project(api, id)).protoVersion, { timeout: 20_000 }).toBe(4);
    const v4 = await project(api, id);
    expect(v4.protoVersion).toBe(4);
    expect(v4.designSystem).toBe('material');
    const proto = await api.get(`preview/${id}/prototype/`);
    expect(proto.headers()['content-security-policy']).toContain("connect-src 'none'"); // B-056 AI が作った画面からソフトウェアファウンドリの API を呼ばせない
    const html = await proto.text();
    expect(html).toContain('Material Design');
    const plan = await (await api.get(`api/projects/${id}/history`)).json() as { text: string }[];
    expect(plan.map((h) => h.text).join('\n')).toContain('返却予定日を過ぎた行を赤くする');
  });

  test('AC-48 「もう少し修正する」で 3. のまま、「確認」で 4.', async ({ page }) => {
    const { api, id } = await openAt(page, 3);
    await makePrototype(api, id);
    await page.reload();
    await advanceBtn(page).click();
    await expect(page.getByRole('dialog', { name: 'プロトタイピングの終了確認' })).toBeVisible();
    await page.getByRole('button', { name: 'もう少し修正する' }).click();
    expect((await project(api, id)).step).toBe(3);
    await advanceBtn(page).click();
    await page.getByRole('button', { name: '確認' }).click();
    await expect(page.getByLabel('フェーズとステップ').locator('[aria-current=step]')).toContainText('要件定義・設計');
  });
});

test('AC-104 確認のダイアログは、いまの版のプロトタイプを開いたかを示し、新しい版ではまた開くよう促す', async ({ page, context }) => {
  const { api, id } = await openAt(page, 3);
  await makePrototype(api, id);
  await page.reload();
  const dialog = page.getByRole('dialog', { name: 'プロトタイピングの終了確認' });
  await advanceBtn(page).click();
  await expect(dialog.getByTestId('proto-not-opened')).toContainText('まだ現在の版のプロトタイプを開いていません');
  await expect(dialog).not.toContainText('版の数');
  await expect(dialog).not.toContainText('直した回数');
  const [tab] = await Promise.all([context.waitForEvent('page'), dialog.getByRole('button', { name: 'プロトタイプを開く ↗' }).click()]);
  await expect.poll(() => tab.url()).toContain(`/preview/${id}/prototype/`);
  await tab.close();
  await expect(dialog.getByTestId('proto-opened')).toHaveText('現在の版のプロトタイプを開いて確認しました。'); // ✓ を付けず、黒字の本文で示す（B-072）
  await expect(dialog.getByTestId('proto-opened')).toHaveCSS('color', 'rgb(8, 18, 26)');
  await page.getByRole('button', { name: 'もう少し修正する' }).click();
  // 直して新しい版ができると、また「まだ…開いていません」になる
  await page.getByPlaceholder('例: 返却予定日を過ぎた行を赤くする').fill('返却予定日を過ぎた行を赤くする');
  await page.getByRole('button', { name: 'プロトタイプの修正' }).click();
  await expect.poll(async () => (await project(api, id)).protoVersion, { timeout: 20_000 }).toBe(2);
  await modalGone(page);
  await advanceBtn(page).click();
  await expect(dialog.getByTestId('proto-not-opened')).toBeVisible();
});

test.describe('4. 要件定義・設計', () => {
  test('AC-211・AC-212・AC-254 分析で質問の表を出し、「インタビューを始める」で 1 問ずつ聞く。実施するフェーズを選び、最後の質問のボタンは「要件定義書・設計書の作成」。文書ができると「要件定義書」に進む', async ({ page }) => {
    const api = await as(page, 'sato');
    await json(await api.post('api/test/fake', { data: { specsQuestions: 2 } }));
    try {
      const id = await driveTo(api, 4);
      await page.goto(`projects/${id}`);
      const current = page.getByTestId('stepper').locator('[aria-current=step]');
      await expect(page.getByTestId('stepper').locator('li')).toHaveText([/要件・設計に関するインタビュー内容の分析$/, /要件・設計に関するインタビュー$/, /要件定義書$/, /データモデル設計書$/, /テスト項目$/]);
      await expect(current).toContainText('要件・設計に関するインタビュー内容の分析');
      await page.getByRole('button', { name: 'インタビュー内容の分析' }).click();
      await modalGone(page);
      // AC-212 質問の一覧の表と「インタビューを始める」
      const list = page.getByTestId('question-list');
      await expect(list.locator('thead th')).toHaveText(['番号', 'カテゴリ', '質問']);
      await expect(list.locator('tbody tr')).toHaveCount(2);
      await expect(page.getByTestId('question')).toHaveCount(0);
      await page.getByRole('button', { name: 'インタビューを始める' }).click();
      const q = page.getByTestId('question');
      await expect(q).toBeVisible();
      await expect(current).toHaveText(/要件・設計に関するインタビュー$/);
      await expect(page.getByTestId('guide')).toContainText('不足している情報について、インタビュー形式で 1 問ずつ回答していただきます');
      // AC-254 ② は 5 行の欄、①〜③ の下に「実施するフェーズ」（はじめは 1→10）。未決とフェーズに当たる選択肢は ① に出ない
      await expect(q.getByLabel('自由記述')).toHaveAttribute('rows', '5');
      await expect(q.getByRole('radio', { name: '1→10（初版で作る）' })).toBeChecked();
      await expect(q.getByRole('button', { name: /10→100|未決のまま/ })).toHaveCount(0);
      const bar = page.getByTestId('action-bar');
      // AC-211 最後より前の質問は「次へ」、最後の質問は「要件定義書・設計書の作成」
      await q.getByRole('button').first().click();
      await q.getByRole('radio', { name: '10→100（初版の後の改善で作る）' }).check();
      await expect(bar.getByRole('button', { name: '要件定義書・設計書の作成' })).toHaveCount(0);
      await bar.getByRole('button', { name: '次へ', exact: true }).click();
      await expect(q.getByRole('radio', { name: '1→10（初版で作る）' })).toBeChecked();
      // 答えた質問の表に実施するフェーズが出る
      await page.getByRole('button', { name: /答えた質問（1 件）/ }).click();
      await expect(page.locator('table').filter({ hasText: '実施するフェーズ' }).locator('tbody td').last()).toHaveText('10→100');
      await q.getByRole('button').first().click();
      await expect(bar.getByRole('button', { name: '次へ', exact: true })).toHaveCount(0);
      await bar.getByRole('button', { name: '要件定義書・設計書の作成' }).click();
      await modalGone(page);
      await expect(current).toHaveText(/要件定義書$/); // AC-212 文書ができると 3 つ目の段階
      await expect(page.getByTestId('guide')).toContainText('要件定義書を、タブで見出しごとに切り替えて確認します');
    } finally {
      await json(await api.post('api/test/fake', { data: { specsQuestions: 0 } }));
    }
  });

  test('AC-75・AC-116・AC-50・AC-51・AC-52 全文と Markdown の表示・見出しのタブ・直接編集と生成AIで編集とキャンセル・次へ・最後は進むボタン・保存は履歴に・提案の反映しない', async ({ page }) => {
    const { api, id } = await openAt(page, 4);
    await page.getByRole('button', { name: 'インタビュー内容の分析' }).click(); // 質問がないので、そのまま文書を作る（B-183）
    await modalGone(page);
    // AC-50 段階「要件定義書」に見出しごとのタブ。押すとその見出しの全文に切り替わる（B-184）
    await expect(page.getByRole('heading', { name: '要件定義書', exact: true })).toBeVisible();
    await expect(page.getByText('1 / 3')).toBeVisible();
    const tabs = page.getByTestId('doc-tabs').getByRole('tab');
    await expect(tabs).toHaveText(['背景と課題', '目的', '成功の指標', '想定ユーザと利用場面', '業務ルール', '機能要件', '受け入れ条件', '未決事項']);
    await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('doc-body')).toContainText('## 1.1. 背景と課題');
    await page.getByRole('tab', { name: '業務ルール' }).click();
    await expect(page.getByRole('tab', { name: '業務ルール' })).toHaveAttribute('aria-selected', 'true');
    // AC-75 サマリのタブはなく、左に全文、右に整形した表示が並ぶ（B-072）
    await expect(page.getByRole('tablist', { name: '表示' })).toHaveCount(0);
    await expect(page.getByText('サマリ', { exact: true })).toHaveCount(0);
    await expect(page.getByTestId('doc-body')).toContainText('| BR-01 |');
    const view = page.getByTestId('doc-view');
    await expect(view.locator('table')).toContainText('BR-01');
    const [bodyBox, viewBox] = [await page.getByTestId('doc-body').boundingBox(), await view.boundingBox()];
    expect(viewBox!.x).toBeGreaterThan(bodyBox!.x + bodyBox!.width - 1);
    // AC-116 はじめは直す欄を出さず、「生成AIで編集」で出す。「キャンセル」で書いたことを捨てて戻る
    const direct = page.getByRole('button', { name: '直接編集', exact: true });
    const byAi = page.getByRole('button', { name: '生成AIで編集', exact: true });
    await expect(page.getByLabel('業務に合わないところ')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '次へ' })).toBeEnabled();
    await byAi.click();
    await expect(page.getByLabel('業務に合わないところ')).toBeVisible();
    await expect(byAi).toHaveCount(0);
    await expect(direct).toHaveCount(0);
    await expect(page.getByRole('button', { name: '前へ' })).toBeDisabled();
    await expect(page.getByRole('button', { name: '次へ' })).toBeDisabled();
    await page.getByLabel('業務に合わないところ').fill('取り消す文');
    await page.getByRole('button', { name: 'キャンセル' }).click();
    await expect(page.getByLabel('業務に合わないところ')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '次へ' })).toBeEnabled();
    await byAi.click();
    await expect(page.getByLabel('業務に合わないところ')).toHaveValue('');
    // AC-52 提案を「反映しない」と内容は変わらない
    const before = await page.getByTestId('doc-body').innerText();
    await page.getByLabel('業務に合わないところ').fill('廃棄も入れる');
    await page.getByRole('button', { name: '修正内容を提案' }).click();
    // 処理中のモーダル（同じ名前「修正内容の提案」）は「OK」を押すまで残り、確かめの前には beforeEach の「OK」が働かない。提案のダイアログは文書の枠の中から探す（B-127）
    const dlg = page.getByTestId('review-specs').getByRole('dialog', { name: '修正内容の提案' });
    await expect(dlg).toContainText('Before');
    await expect(dlg).toContainText('After');
    await dlg.getByRole('button', { name: '反映しない' }).click();
    await expect(page.getByTestId('doc-body')).toHaveText(before);
    await page.getByRole('button', { name: 'キャンセル' }).click();
    // AC-51 「直接編集」で左の全文を直すと、右の表示も変わる。保存すると履歴に残る。中の HTML は文字のまま出す
    await direct.click();
    await page.getByLabel('全文').fill(`${before}\n| BR-04 | 壊れた備品は貸し出さない |\n\n<b>太字ではない</b>`);
    await expect(view.locator('table')).toContainText('壊れた備品は貸し出さない');
    await expect(view).toContainText('<b>太字ではない</b>');
    await expect(view.locator('b')).toHaveCount(0);
    await page.getByRole('button', { name: '保存する' }).click();
    await expect(page.getByTestId('doc-body')).toContainText('| BR-04 | 壊れた備品は貸し出さない |');
    await expect(view.locator('table')).toContainText('壊れた備品は貸し出さない');
    const hist = await (await api.get(`api/projects/${id}/history`)).json() as { text: string }[];
    expect(hist[0].text).toBe('業務ルールを直しました（直接編集）');
    await expect(page.getByLabel('全文')).toHaveCount(0); // 保存すると読む形に戻る
    await page.getByRole('button', { name: '次へ' }).click();
    await expect(page.getByRole('heading', { name: 'データモデル設計書' })).toBeVisible();
    await expect(tabs).toHaveText(['データの全体像', '備品', '貸し出し']);
    await expect(tabs.first()).toHaveAttribute('aria-selected', 'true'); // 移った段階では 1 つ目のタブ
    await page.getByRole('button', { name: '次へ' }).click();
    await expect(page.getByRole('heading', { name: 'テスト項目', exact: true })).toBeVisible(); // B-102 最後はテスト項目
    await expect(page.getByTestId('doc-body')).toContainText('| ST-1 | 画面が開く |');
    await expect(page.getByRole('button', { name: '次へ' })).toHaveCount(0);
    await expect(page.getByRole('tab', { name: /アーキテクチャ/ })).toHaveCount(0);
    await expect(advanceBtn(page)).toBeEnabled();
    await direct.click();
    await expect(advanceBtn(page)).toBeDisabled();
    await page.getByRole('button', { name: 'キャンセル' }).click();
    await expect(advanceBtn(page)).toBeEnabled();
  });
});

test.describe('5. アプリ作成', () => {
  test('AC-08・AC-53・AC-54・AC-55・AC-56・AC-152・AC-193・AC-194 実装計画の小さな Stepper、最後の内容まで作るボタンが出ない、承認するとアプリ作成、作ると動作確認、修正、移るボタンは二重線、ボタンの並び、プレビューは別のタブ、開いてチェックするまで次へは押せない', async ({ page, context }) => {
    const { id } = await openAt(page, 5);
    await page.getByRole('button', { name: '実装計画を立てる' }).click();
    await expect(page.getByTestId('job-modal')).toBeVisible();
    await expect(page.getByTestId('job-spinner')).toHaveClass(/animate-spin/); // いつも回る弧
    await modalGone(page);
    await expect(page.getByTestId('mini-stepper')).toContainText('作る機能');
    await expect(page.getByTestId('mini-stepper')).toContainText('作らないもの');
    await expect(page.getByTestId('mini-stepper')).toContainText('未決事項の扱い');
    const build = page.getByRole('button', { name: 'この実装計画で作る' });
    for (let i = 0; i < 2; i++) {
      await expect(build).toHaveCount(0);
      await page.getByRole('button', { name: '次へ' }).click();
    }
    await expect(build).toBeEnabled();
    await build.click();
    // AC-55 「この実装計画で作る」では処理中のモーダルを出さずに段階「アプリ作成」へ。「アプリの作成」で作ると段階「動作確認」（B-135）
    const current = page.getByTestId('stepper').locator('[aria-current=step]');
    await expect(current).toContainText('アプリ作成');
    await expect(page.getByTestId('job-modal')).toHaveCount(0);
    // AC-193 段階は 7 つ（B-135）
    await expect(page.getByTestId('stepper').locator('li')).toHaveText([/実装計画$/, /アプリ作成$/, /動作確認$/, /\d修正$/, /レビュー$/, /テスト$/, /リリース$/]);
    await page.getByTestId('build-stage').getByRole('button', { name: 'アプリの作成' }).click();
    await expect(page.getByTestId('job-modal')).toBeVisible();
    await modalGone(page);
    await expect(current).toContainText('動作確認');
    await expect(notice(page)).toBeEmpty(); // 成功の知らせはフッタに出さない（B-042）
    // AC-08 画面では、プレビューを開くまでチェックを付けられず、チェックを付けるまで「次へ」を押せない（B-125）
    const checked = page.getByLabel('アプリの動作を確かめた');
    const next = page.getByTestId('action-bar').getByRole('button', { name: '次へ', exact: true });
    await expect(checked).toBeDisabled();
    await expect(next).toBeDisabled();
    // AC-194 段階を移る「次へ」には二重線の枠があり、「プレビューを開く ↗」にはない（B-136）
    await expect(next).toHaveCSS('border-top-style', 'double');
    await expect(page.getByRole('button', { name: 'プレビューを開く ↗' })).not.toHaveCSS('border-top-style', 'double');
    // AC-152 動作確認では「アプリの修正」を出さず、開くまでは動作確認を促す
    await expect(page.getByRole('button', { name: 'アプリの修正' })).toHaveCount(0);
    const hint = page.getByText('プレビューを開いて動作確認をしてください');
    await expect(hint).toBeVisible();
    const [tab] = await Promise.all([context.waitForEvent('page'), page.getByRole('button', { name: 'プレビューを開く ↗' }).click()]);
    await tab.waitForURL(`${BASE}preview/p${id}/`);
    await expect(tab.getByText('作ったアプリのプレビュー')).toBeVisible();
    await expect(checked).toBeEnabled();
    await expect(next).toBeDisabled();
    await expect(hint).toHaveCount(0);
    await checked.check();
    await expect(next).toBeEnabled();
    await next.click();
    // AC-152 段階「修正」では、直したいことの欄の右に「アプリの修正」と、その下に「プレビューを開く ↗」
    await expect(current).toContainText('修正');
    const fixBox = await page.getByRole('button', { name: 'アプリの修正' }).boundingBox();
    const openBox = await page.getByRole('button', { name: 'プレビューを開く ↗' }).boundingBox();
    expect(fixBox!.y).toBeLessThan(openBox!.y);
    await expect(checked).toBeChecked(); // 動作確認で付けた ✓ のまま
    await next.click();
    await expect(current).toContainText('レビュー');
  });

  test('AC-242・AC-57・AC-58・AC-59・AC-60・AC-86・AC-154・AC-185・AC-195 レビューの指摘はすべて修正、最初の列は分類、修正するで結果、テストはアプリの作成で作ってあり、タブで確かめてから流す', async ({ page }) => {
    await openAt(page, 'review');
    // AC-185 5. はいつもすべての対象で、チェックボックスではなく「含めるもの」の表示。範囲は選ばない（BR-10。B-092・B-123）
    await expect(page.getByTestId('review-targets-fixed')).toHaveText('含めるもの：コードのレビュー・セキュリティのレビュー');
    await expect(page.getByRole('checkbox', { name: 'コードのレビュー' })).toHaveCount(0);
    await expect(page.getByText('差分の範囲')).toHaveCount(0);
    await expect(page.getByText('いまは、すべての対象をいつもレビューします')).toHaveCount(0);
    await page.getByRole('button', { name: 'レビューを始める' }).click();
    await modalGone(page);
    const table = page.getByTestId('findings-review');
    await expect(table.locator('tbody tr')).toHaveCount(3);
    await expect(table.locator('thead th').first()).toHaveText('分類');
    await expect(table.locator('tr[data-code="SR-1"] td').first()).toHaveText('セキュリティレビュー');
    await expect(table.locator('tr[data-code="CR-2"] td').first()).toHaveText('コードレビュー');
    await expect(table.getByRole('switch', { checked: true })).toHaveCount(3);
    // AC-242 対処はスイッチで、押すとオンの「修正」とオフの「修正しない」が切り替わる（B-171）
    await expect(table.getByRole('radio')).toHaveCount(0);
    const cr5 = table.locator('tr[data-code="CR-5"]');
    await expect(cr5).toContainText('修正');
    await cr5.getByRole('switch', { name: 'CR-5 の対処' }).click();
    await expect(cr5.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
    await expect(cr5).toContainText('修正しない');
    await page.getByRole('button', { name: '修正する' }).click();
    await modalGone(page);
    // BR-41 もう一度のレビューに指摘がなければ、前の回の結果の 1 行と、前の回の指摘の結果のピルと「次へ」だけ（B-101・B-133）
    await expect(page.getByTestId('review-previous')).toHaveText('もう一度レビューしました（2 回目）。前の回の指摘 3 件のうち、直ったもの 2 件・残ったもの 0 件・修正しないもの 1 件で、新しく見つかった指摘が 0 件あります。');
    await expect(table.getByTestId('result-pill')).toHaveCount(3);
    await expect(page.getByRole('button', { name: '修正する' })).toHaveCount(0);
    await page.getByRole('button', { name: '次へ' }).click();
    // AC-59 テスト 4 象限と「テストの作成」は出ない（B-121）
    // AC-195 最初のタブはトレーサビリティで、列は 要件 ID・内容・受け入れ条件・テストの種類・テストケース・状態（B-137）
    await expect(page.getByRole('tab', { name: 'トレーサビリティ' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('traceability').locator('thead th')).toHaveText(['要件 ID', '内容', '受け入れ条件', 'テストの種類', 'テストケース', '状態']);
    await expect(page.getByTestId('traceability').locator('tr[data-code="AC-01"]').getByTestId('trace-req-text')).toContainText('備品を貸し出す');
    await expect(page.getByTestId('quadrants')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'テストの作成' })).toHaveCount(0);
    // AC-60 種類ごとのタブと、テストケースの表（B-090）
    await page.getByRole('tab', { name: '受け入れテスト（2）' }).click();
    await expect(page.getByTestId('test-cases')).toBeVisible();
    await expect(page.getByRole('tab', { name: 'スモークテスト（1）' })).toBeVisible();
    await expect(page.getByTestId('test-cases').locator('tbody tr')).toHaveCount(2);
    await expect(page.getByTestId('test-cases').locator('tr[data-code="AC-01"]').getByRole('button', { name: '消す' })).toHaveCount(0); // BR-38
    // AC-154 テストの実行で、テストケースの表の行ごとに結果（B-103）。テストのない AC-03 も行になる
    await page.getByRole('button', { name: 'テストの実行' }).click();
    await modalGone(page);
    await closeSummary(page);
    await expect(page.getByTestId('test-cases').locator('tbody tr')).toHaveCount(3);
    await expect(page.getByTestId('test-cases').locator('tr[data-code="AC-01"]').getByRole('switch')).toBeDisabled(); // AC-242 通らなかった受け入れ条件は「修正」のまま
  });

  test('AC-171・AC-196 指摘を残したまま「次へ」を押すと「修正できず」になり、リリースの段階のレビュー状況に残した指摘が出る', async ({ page }) => {
    const { api, id } = await openAt(page, 'review');
    await page.getByRole('button', { name: 'レビューを始める' }).click();
    await modalGone(page);
    await json(await api.post('api/test/fake', { data: { reviewLeft: ['CR-2'] } }));
    try {
      await page.getByRole('button', { name: '修正する' }).click();
      await expect(page.getByTestId('review-previous')).toContainText('直ったもの 2 件・残ったもの 1 件', { timeout: 20_000 }); // もう一度のレビューが終わるまで、偽の AI の設定を戻さない
      await modalGone(page);
    } finally {
      await json(await api.post('api/test/fake', { data: { reviewLeft: [] } }));
    }
    // B-133 直った指摘は結果のピルのまま残り、残った CR-2 は対処を選べる行で出る
    await expect(page.getByTestId('findings-review').locator('tbody tr')).toHaveCount(3);
    await expect(page.getByTestId('findings-review').locator('tr[data-code="CR-2"]').getByRole('switch')).toBeVisible();
    await expect(page.getByRole('button', { name: '修正する' })).toBeVisible();
    await page.getByRole('button', { name: '次へ' }).click();
    await expect(page.getByRole('button', { name: 'テストの実行' })).toBeVisible();
    const left = (await project(api, id)).reviewLeft;
    expect(left.map((f) => [f.code, f.result])).toEqual([['CR-2', '修正できず']]);
    await reviewAndTest(api, id, 0, 'release');
    await page.reload();
    await expect(page.getByTestId('review-left')).toContainText('残したままのレビューの指摘が 1 件あります');
    // AC-196 「レビュー状況を見る」が注意の色で出て、ダイアログの表に残した指摘が「修正できず」で出る（B-138）
    const look = page.getByRole('button', { name: '! レビュー状況を見る' });
    await expect(look).toHaveAttribute('data-warn', 'true');
    await expect(page.getByRole('button', { name: 'トレーサビリティを見る', exact: true })).not.toHaveAttribute('data-warn', 'true');
    await look.click();
    const dlg = page.getByRole('dialog', { name: 'レビュー状況' });
    await expect(dlg.getByTestId('review-status').locator('tr[data-code="CR-2"]')).toContainText('同じ日付の計算が 2 か所にある');
    await expect(dlg.getByTestId('review-status').locator('tr[data-code="CR-2"]')).toContainText('修正できず');
    await dlg.getByRole('button', { name: '閉じる' }).click();
    await expect(page.getByTestId('deploy-info')).toContainText('版の番号');
    await expect(page.getByTestId('deploy-info')).toContainText('公開する URL');
  });

  test('AC-191 前の回の指摘が直り、もう一度のレビューで新しい指摘が出ると、1 つの表に並び、残したまま進めることが添えられる', async ({ page }) => {
    const { api } = await openAt(page, 'review');
    await page.getByRole('button', { name: 'レビューを始める' }).click();
    await modalGone(page);
    await json(await api.post('api/test/fake', { data: { reviewLeft: ['CR-9'] } }));
    try {
      await page.getByRole('button', { name: '修正する' }).click();
      await expect(page.getByTestId('review-previous')).toContainText('新しく見つかった指摘が 1 件あります', { timeout: 20_000 });
      await modalGone(page);
    } finally {
      await json(await api.post('api/test/fake', { data: { reviewLeft: [] } }));
    }
    await expect(page.getByTestId('review-previous')).toContainText('残したまま「次へ」で進めます');
    const table = page.getByTestId('findings-review');
    await expect(table.locator('tbody tr')).toHaveCount(4);
    await expect(table.locator('tr[data-code="CR-2"]')).toContainText('修正済み');
    await expect(table.locator('tr[data-code="CR-2"]').getByTestId('first-round')).toHaveText('1 回目');
    await expect(table.locator('tr[data-code="CR-9"]').getByTestId('first-round')).toHaveText('2 回目');
    await expect(table.locator('tr[data-code="CR-9"]').getByRole('switch')).toBeVisible();
  });

  test('AC-153 指摘の表が枠より長いとき、見出しは枠の上端に、「修正する」の帯は枠の下端に見えたまま', async ({ page }) => {
    await openAt(page, 'review');
    await page.getByRole('button', { name: 'レビューを始める' }).click();
    await modalGone(page);
    await expect(page.getByTestId('findings-review').locator('tbody tr')).toHaveCount(3);
    await page.setViewportSize({ width: 1280, height: 360 }); // 枠を低くして、表を枠より長くする
    const frame = page.locator('.pj');
    const th = page.getByTestId('findings-review').locator('thead th').first();
    const fix = page.getByRole('button', { name: '修正する' });
    const box = (await frame.boundingBox())!;
    const outer = (await frame.locator('..').boundingBox())!; // B-125 帯はスクロールする領域の外の、中身の枠の下端
    // 一番上では、帯は枠の下端に止まっている
    await expect(fix).toBeInViewport();
    expect((await fix.boundingBox())!.y + 40).toBeLessThanOrEqual(outer.y + outer.height);
    expect((await fix.boundingBox())!.y).toBeGreaterThanOrEqual(box.y + box.height);
    // 一番下までスクロールしても、見出しは枠の上端（余白で下がらず、上に行が透けない）
    await frame.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await expect.poll(async () => Math.round((await th.boundingBox())!.y - box.y)).toBeLessThanOrEqual(1);
    await expect(fix).toBeInViewport();
  });

  test('AC-155 テストケースの表は読むだけで、「直す」「消す」「＋ スモークテストの追加」がなく、テストの実行で結果の表が出る', async ({ page }) => {
    await openAt(page, 'test');
    await page.getByRole('tab', { name: 'スモークテスト（1）' }).click();
    const rows = page.getByTestId('test-cases');
    await expect(rows.locator('tr[data-code="ST-1"]')).toContainText('画面が開く');
    for (const name of ['直す', '消す', '＋ スモークテストの追加']) await expect(page.getByRole('button', { name })).toHaveCount(0);
    await page.getByRole('button', { name: 'テストの実行' }).click();
    await modalGone(page);
    await closeSummary(page);
    await expect(rows.locator('tr[data-code="ST-1"]').getByTestId('status-pill')).toHaveText('通らない');
  });

  test('AC-174・AC-175 流すと行ごとに結果のピルが出て、通過の行には対処がない。流し終わるたびに種類ごとの件数のまとめが出る', async ({ page }) => {
    await openAt(page, 'test');
    await page.getByRole('button', { name: 'テストの実行' }).click();
    await modalGone(page);
    // AC-175 受け入れテストは通過 1・通らない 1（AC-01）・テストなし 1（AC-03）、スモークテストは通らない 1（ST-1）
    const sum = page.getByTestId('test-summary');
    await expect(sum.locator('tr[data-kind="acceptance"] td')).toHaveText(['受け入れテスト', '1', '1', '1']);
    await expect(sum.locator('tr[data-kind="smoke"] td')).toHaveText(['スモークテスト', '0', '1', '0']);
    await closeSummary(page);
    await page.getByRole('tab', { name: /^受け入れテスト/ }).click(); // B-137 最初のタブはトレーサビリティ
    // AC-174 通過の行は対処がなく、通らない行とテストなしの行は理由と対処が出る（受け入れ条件は「修正」のまま）
    const rows = page.getByTestId('test-cases');
    await expect(rows.locator('tr[data-code="AC-02"]').getByTestId('status-pill')).toHaveText('通過');
    await expect(rows.locator('tr[data-code="AC-02"]').getByRole('switch')).toHaveCount(0);
    await expect(rows.locator('tr[data-code="AC-01"]').getByTestId('status-pill')).toHaveText('通らない');
    await expect(rows.locator('tr[data-code="AC-01"]').getByRole('switch')).toBeDisabled();
    await expect(rows.locator('tr[data-code="AC-01"]').getByRole('switch')).toHaveAttribute('aria-checked', 'true');
    await expect(rows.locator('tr[data-code="AC-03"]').getByTestId('status-pill')).toHaveText('テストなし');
    await expect(rows.locator('tr[data-code="AC-03"]')).toContainText('テストの結果にありません');
    await page.getByRole('tab', { name: 'スモークテスト（1）' }).click();
    await expect(rows.locator('tr[data-code="ST-1"]').getByRole('switch')).toBeEnabled();
    // 「修正する」の後も、流し直した結果でまとめが出て、表の結果が書き換わる
    await page.getByRole('button', { name: '修正する' }).click();
    await modalGone(page);
    await expect(sum.locator('tr[data-kind="acceptance"] td')).toHaveText(['受け入れテスト', '3', '0', '0']);
    await closeSummary(page);
    await expect(rows.locator('tr[data-code="ST-1"]').getByTestId('status-pill')).toHaveText('通過');
    await expect(rows.locator('tr[data-code="ST-1"]').getByTestId('result-pill')).toHaveText('修正済み');
    // FR-123 タブ「トレーサビリティ」
    await page.getByRole('tab', { name: 'トレーサビリティ' }).click();
    await expect(page.getByTestId('traceability').locator('tr[data-code="AC-01"] td').first()).toHaveText('FR-01BR-01'); // B-137 1 つずつ行を分ける
  });

  test('AC-176（画面） リリースの段階の「トレーサビリティを見る」で、受け入れ条件ごとの要件 ID と状態の表が開く', async ({ page }) => {
    await openAt(page, 'release');
    await page.getByRole('button', { name: 'トレーサビリティを見る' }).click();
    const dlg = page.getByRole('dialog', { name: 'トレーサビリティ' });
    await expect(dlg.getByTestId('traceability').locator('tr[data-code="AC-02"] td')).toHaveText(['FR-03', '期限を過ぎた貸し出しを一覧する', /AC-02/, '受け入れテスト', 'AC-02', '通過']); // B-137
    await dlg.getByRole('button', { name: '閉じる' }).click();
    await expect(dlg).toHaveCount(0);
  });

  test('AC-12 受け入れ条件が 1 つ通らないと、注意と条件が出て、確かめるまで進めない', async ({ page }) => {
    await openAt(page, 'test');
    await page.request.post('api/test/fake', { data: { failingAfterFix: 1 } });
    try {
      await page.getByRole('button', { name: 'テストの実行' }).click();
      await modalGone(page);
      await closeSummary(page);
      await page.getByRole('button', { name: '修正する' }).click();
      await modalGone(page);
      await closeSummary(page);
      await expect(page.getByRole('button', { name: '次へ' })).toBeVisible();
      await expect(notice(page)).toBeEmpty(); // 注意はフッタではなく、リリースの段階の画面に出す（BR-13。B-042）
    } finally {
      await page.request.post('api/test/fake', { data: { failingAfterFix: 0 } });
    }
    await page.getByRole('button', { name: '次へ' }).click();
    await expect(page.getByTestId('failing-acceptance')).toContainText('通らない受け入れ条件が 1 件あります');
    await expect(page.getByRole('button', { name: '! トレーサビリティを見る' })).toBeVisible(); // B-138 見るべきときは注意の色
    // BR-42 2 つの ✓ を付けるまでデプロイできない（AC-197 の画面）
    await expect(page.getByRole('button', { name: 'デプロイする' })).toBeDisabled();
    await page.getByLabel('レビューの状況を確かめた').check();
    await expect(page.getByRole('button', { name: 'デプロイする' })).toBeDisabled();
    await page.getByLabel('テストの状況を確かめた').check();
    await page.getByRole('button', { name: 'デプロイする' }).click();
    await deployGone(page);
    await expect(page.getByTestId('failing-acceptance')).toContainText('AC-01');
    const [tab] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', { name: '開く ↗' }).click()]);
    await tab.close();
    await page.getByLabel('開いて確かめた').click();
    await expect(advanceBtn(page)).toBeDisabled();
    await page.getByLabel('通らない受け入れ条件を確かめた').click();
    await expect(advanceBtn(page)).toBeEnabled();
  });

  test('AC-61・AC-62・AC-63 タブも名前・パスの欄もなく、公開する URL が出る。デプロイし、URL を開いて確かめてリリースすると 6. と v1.0.0', async ({ page }) => {
    test.setTimeout(120_000);
    const { api, id } = await openAt(page, 'release');
    await expect(page.getByRole('tab')).toHaveCount(0);
    await expect(page.getByTestId('deploy-info').locator('tr', { hasText: '版の番号' })).toContainText('v1.0.0'); // B-138 デプロイの情報の表
    const url = `http://localhost:${appPort(id)}/factory/apps/${publicNameOf(id)}/`;
    // FR-81 公開する URL はソフトウェアファウンドリが決め、入力欄は置かない（BR-34。B-097）
    await expect(page.getByTestId('publish-url')).toHaveText(url);
    await expect(page.locator('input[name=publicName], select[name=publicPath]')).toHaveCount(0);
    await page.getByRole('button', { name: 'デプロイする' }).click();
    await deployGone(page);
    await expect(page.getByTestId('public-url')).toHaveText(url);
    await expect(notice(page)).toBeEmpty(); // 成功の知らせはフッタに出さない（B-042）
    await expect(page.getByRole('button', { name: 'デプロイする' })).toHaveCount(0);
    const check = page.getByLabel('開いて確かめた');
    await expect(check).toBeDisabled();
    const [tab] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', { name: '開く ↗' }).click()]);
    await tab.waitForURL(url);
    await expect(tab.getByText('作ったアプリのプレビュー')).toBeVisible();
    await tab.close();
    await expect(check).toBeEnabled();
    await check.click();
    await expect(check).toBeChecked();
    await advanceBtn(page).click();
    await expect(page.getByTestId('stepper').locator('[aria-current=step]')).toContainText('取り組む 1 件を選ぶ');
    await expect(notice(page)).toBeEmpty(); // 成功の知らせはフッタに出さない（B-042）
    expect((await project(api, id)).releasedVersion).toBe('v1.0.0');
  });
});

test.describe('6. アプリ改善', () => {
  test('AC-164 6. のリリースで「スキップ」を押し、確認のダイアログで「スキップする」と、1 件を選ぶ段階に戻ってリリース待ちに出る', async ({ page }) => {
    test.setTimeout(180_000);
    const { api, id } = await openAt(page, 6);
    const imp = await improve(api, id, 'B-001');
    await json(await api.post(`api/projects/${id}/improvements/${imp}/next`, { data: { next: 'review' } }));
    await reviewAndTest(api, id, 0, 'release');
    await page.reload();
    await page.getByRole('button', { name: 'スキップ（次の修正に取り組む）' }).click();
    const d = page.getByRole('dialog', { name: 'リリースのスキップ' });
    await expect(d).toContainText('この修正はリリースせず、次回のリリースでまとめて公開します。次回のリリースの前に、レビューとテストをもう一度行います。');
    await d.getByRole('button', { name: 'やめる' }).click();
    await expect(d).toHaveCount(0);
    await page.getByRole('button', { name: 'スキップ（次の修正に取り組む）' }).click();
    await d.getByRole('button', { name: 'スキップする' }).click();
    await expect(page.getByTestId('pending')).toContainText('まだリリースしていない修正: B-001');
    await expect(page.getByTestId('stepper').locator('[aria-current=step]')).toContainText('取り組む 1 件を選ぶ');
    expect((await project(api, id)).releasedVersion).toBe('v1.0.0');
  });

  test('AC-165 6. のレビューで「スキップ」を押し、確認のダイアログで「スキップする」とテストに進み、リリースの段階に注意が出る', async ({ page }) => {
    test.setTimeout(180_000);
    const { api, id } = await openAt(page, 6);
    const imp = await improve(api, id, 'B-001');
    await json(await api.post(`api/projects/${id}/improvements/${imp}/next`, { data: { next: 'review' } }));
    await page.reload();
    await page.getByRole('button', { name: 'スキップ（テストへ進む）' }).click();
    const d = page.getByRole('dialog', { name: 'レビューのスキップ' });
    await expect(d).toContainText('コードとセキュリティのレビューを行わずに、テストに進みます。レビューで見つかるはずの問題が残るおそれがあります。');
    await d.getByRole('button', { name: 'スキップする' }).click();
    await expect(page.getByRole('button', { name: 'テストの実行' })).toBeVisible();
    await reviewAndTest(api, id, 0, 'release');
    await page.reload();
    await expect(page.getByTestId('review-skipped')).toHaveText('この版はレビューを省いています（6. のレビューをスキップしました）');
  });

  test('AC-160 6. のレビューで対象を選べ、0 にすると始められない。セキュリティだけ・いまの修正だけで始めると SR の指摘だけ', async ({ page }) => {
    test.setTimeout(180_000);
    const { api, id } = await openAt(page, 6);
    const imp = await improve(api, id, 'B-001');
    await json(await api.post(`api/projects/${id}/improvements/${imp}/next`, { data: { next: 'review' } }));
    await page.reload();
    const start = page.getByRole('button', { name: 'レビューを始める' });
    await expect(page.getByRole('radio', { name: '前にリリースした版から' })).toBeChecked();
    await page.getByLabel('コードのレビュー').uncheck();
    await page.getByLabel('セキュリティのレビュー').uncheck();
    await expect(page.getByText('レビューの対象を 1 つ以上選んでください')).toBeVisible();
    await expect(start).toBeDisabled();
    await page.getByLabel('セキュリティのレビュー').check();
    await page.getByRole('radio', { name: 'いまの修正だけ' }).check();
    await start.click();
    await modalGone(page);
    const table = page.getByTestId('findings-review');
    await expect(table.locator('tbody tr')).toHaveCount(1);
    await expect(table.locator('tr[data-code="SR-1"]')).toBeVisible();
  });

  test('AC-163・AC-243 6. のリリースで版の番号を変えると、その番号で公開する。デプロイ先は選べない（B-108）。右下は「このバックログの修正を完了」', async ({ page }) => {
    test.setTimeout(240_000);
    const { api, id } = await openAt(page, 6);
    const imp = await improve(api, id, 'B-001');
    await json(await api.post(`api/projects/${id}/improvements/${imp}/next`, { data: { next: 'review' } }));
    await reviewAndTest(api, id, 0, 'release');
    await page.reload();
    const url = `http://localhost:${appPort(id)}/factory/apps/${publicNameOf(id)}/`;
    await expect(page.getByTestId('publish-url')).toHaveText(url);
    await expect(page.getByLabel('デプロイ先')).toHaveCount(0);
    // B-093 版の番号は前の版より大きい vX.Y.Z だけ
    const version = page.locator('input[name=version]');
    await expect(version).toHaveValue('v1.1.0');
    await version.fill('v1.0.0');
    await expect(page.getByText('vX.Y.Z の形で、前の版（v1.0.0）より大きい番号にしてください')).toBeVisible();
    await expect(page.getByRole('button', { name: 'デプロイする' })).toBeDisabled();
    await version.fill('v2.0.0');
    await page.getByRole('button', { name: 'デプロイする' }).click();
    await deployGone(page);
    await expect(page.getByTestId('public-url')).toHaveText(url);
    await expect(page.getByTestId('deploy-info').locator('tr', { hasText: '版の番号' })).toContainText('v2.0.0'); // B-138 デプロイの情報の表
    await expect(version).toHaveCount(0);
    // AC-243 6. のリリースの段階は「このバックログの修正を完了」で、「次のステップへ進む →」は出ない（B-171）
    await expect(page.getByRole('button', { name: 'このバックログの修正を完了' })).toBeVisible();
    await expect(advanceBtn(page)).toHaveCount(0);
  });


  test('AC-64・AC-65・AC-251 取り組むとプロトタイプで確認、直すと版が上がり、次へで計画、計画の修正で回数、進めると動作確認', async ({ page, context }) => {
    const { api, id } = await openAt(page, 6);
    const before = (await project(api, id)).protoVersion;
    await page.getByTestId('backlog').getByRole('row', { name: /B-001/ }).getByRole('button', { name: 'これに取り組む' }).click();
    // AC-64 AI の処理をせずに段階「プロトタイプで確認」へ（B-182）
    const stepNow = page.getByTestId('stepper').locator('[aria-current=step]');
    await expect(stepNow).toContainText('プロトタイプで確認');
    await expect(page.getByTestId('job-modal')).toHaveCount(0);
    await expect(page.getByTestId('backlog')).toHaveCount(0);
    // AC-251 直したいことの欄には項目の文が入っている。直すと版が上がり、履歴に残る
    const box = page.getByTestId('proto-confirm');
    const imp = (await project(api, id)).currentImprovement!;
    await expect(box.getByPlaceholder('例: 返却予定日を過ぎた行を赤くする')).toHaveValue(imp.text);
    await expect(box.getByPlaceholder('例: 返却予定日を過ぎた行を赤くする')).toHaveAttribute('rows', '5');
    await box.getByRole('button', { name: 'プロトタイプの修正' }).click();
    await modalGone(page);
    await expect.poll(async () => (await project(api, id)).protoVersion, { timeout: 20_000 }).toBe(before + 1);
    expect((await json<{ text: string }[]>(await api.get(`api/projects/${id}/history`)))[0].text).toBe(`プロトタイプの版 ${before + 1}（${imp.text}）`);
    await expect(stepNow).toContainText('プロトタイプで確認'); // 直しても段階は変わらない
    const [tab] = await Promise.all([context.waitForEvent('page'), box.getByRole('button', { name: 'プロトタイプを開く ↗' }).click()]);
    await expect.poll(() => tab.url()).toContain(`/preview/${id}/prototype/`);
    await tab.close();
    await page.getByTestId('action-bar').getByRole('button', { name: '次へ' }).click();
    await modalGone(page);
    await expect(stepNow).toContainText('計画を承認する');
    // 6. の計画も、サマリのタブはなく、全文と Markdown の表示を並べる（FR-20。B-072）
    await expect(page.getByTestId('doc-body')).toBeVisible();
    await expect(page.getByTestId('doc-view')).toBeVisible();
    await page.getByRole('button', { name: '生成AIで編集', exact: true }).click();
    await expect(page.getByRole('button', { name: 'この計画で進める' })).toBeDisabled();
    await page.getByLabel('計画で直したいこと').fill('写真は 3 枚までにする');
    await page.getByRole('button', { name: '計画の修正' }).click();
    await modalGone(page);
    await expect(page.getByText('計画を 1 回直しました（履歴に残っています）')).toBeVisible();
    await page.getByRole('button', { name: 'この計画で進める' }).click();
    await modalGone(page);
    await expect(page.getByTestId('stepper').locator('[aria-current=step]')).toContainText('動作確認'); // B-144
  });

  test('AC-13・AC-66・AC-204 動作確認で ✓ を付けて修正へ。修正で直すと ✓ が外れ、✓ を外すと選んだ段階が外れる。次の修正に取り組むとリリース待ちに出る', async ({ page, context }) => {
    const { api, id } = await openAt(page, 6);
    const imp = await pickImprovement(api, id, 'B-001');
    await done(api, await api.post(`api/projects/${id}/improvements/${imp?.id}/approve`));
    await page.reload();
    const stepNow = page.getByTestId('stepper').locator('[aria-current=step]');
    const check = page.getByLabel('プレビューで動きを確かめた');
    const openPv = async () => {
      const [tab] = await Promise.all([context.waitForEvent('page'), page.getByRole('button', { name: 'プレビューを開く ↗' }).click()]);
      await tab.close();
    };
    // 段階「動作確認」（B-144）
    await expect(stepNow).toContainText('動作確認');
    await expect(page.getByTestId('imp-check')).toContainText('改善をプレビューで開いて、触って確かめてください。');
    await expect(page.getByText('次に進む段階')).toHaveCount(0);
    const toFix = page.getByRole('button', { name: '次へ', exact: true });
    await expect(check).toBeDisabled();
    await expect(toFix).toBeDisabled();
    await openPv();
    await check.click();
    await expect(check).toBeChecked();
    await toFix.click();
    // 段階「修正」: 直すと ✓ が外れ、開き直すまで付けられない
    await expect(stepNow).toContainText('修正');
    await expect(check).toBeChecked();
    await page.getByLabel('アプリで直したいこと').fill('一覧を並べ替える');
    await page.getByRole('button', { name: 'アプリの修正' }).click();
    await modalGone(page);
    await expect(check).not.toBeChecked();
    await expect(check).toBeDisabled();
    await openPv();
    await check.click();
    await expect(check).toBeChecked();
    await page.getByLabel(/次の修正に取り組む/).check();
    const go = page.getByRole('button', { name: '選んだ段階へ進む' });
    await expect(go).toBeEnabled();
    await check.click();
    await expect(check).not.toBeChecked();
    await expect(page.getByLabel(/次の修正に取り組む/)).not.toBeChecked();
    await expect(go).toBeDisabled();
    await check.click();
    await expect(check).toBeChecked();
    await page.getByLabel(/次の修正に取り組む/).check();
    await go.click();
    await expect(page.getByTestId('pending')).toContainText('まだリリースしていない修正: B-001');
    await expect(page.getByText('リリースへ進む')).toHaveCount(0);
  });
});

test('AC-87 処理中は、読み書き・検索している対象と経過時間が出て、% が出る。「…ができました」の行はない', async ({ page }) => {
  await openAt(page, 5);
  await page.request.post('api/test/fake', { data: { delayMs: 1500 } });
  try {
    await page.getByRole('button', { name: '実装計画を立てる' }).click();
    const modal = page.getByTestId('job-modal');
    // % は経過時間 ÷ 見込み時間（AC-90・AC-110・AC-180 は API のテストで確かめる。B-116）
    await expect(modal.getByRole('img', { name: /^\d+%$/ })).toBeVisible();
    await expect(page.getByTestId('job-activity')).toContainText(/^(読んでいます|編集しています|探しています): \S+/);
    await expect(page.getByTestId('job-activity')).toContainText('探しています: **/*.ts');
    await expect(modal.getByRole('listitem').filter({ hasText: '要件定義書・設計書の読み取り' })).toContainText('▶');
    await expect(modal.getByRole('listitem')).toHaveCount(2); // B-042 最後の結果の行は置かない
    await expect(modal.getByRole('listitem').nth(1)).toHaveText('docs/実装計画.md（実装計画）');
    await expect(modal).not.toContainText('ができました');
    await expect(modal).not.toContainText('資料をまとめています');
    await expect(page.getByTestId('job-elapsed')).toContainText(/経過 0 分 [1-9]\d* 秒/, { timeout: 5000 });
    await expect(modal).toHaveCount(0, { timeout: 20_000 });
  } finally {
    await page.request.post('api/test/fake', { data: { delayMs: 0 } });
  }
});

test('AC-181 処理中と、終わって 100% と「OK」が出たときとで、処理中のモーダルの幅と高さが変わらない', async ({ page }) => {
  const { api } = await openAt(page, 5);
  await page.removeLocatorHandler(jobOk(page));
  await json(await api.post('api/test/fake', { data: { delayMs: 1500 } }));
  try {
    await page.getByRole('button', { name: '実装計画を立てる' }).click();
    const box = page.getByRole('dialog', { name: '実装計画の作成' }).locator('> div');
    await expect(page.getByTestId('job-activity')).toBeVisible();
    const running = await box.boundingBox();
    await expect(jobOk(page)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('job-modal').getByRole('img', { name: '100%' })).toBeVisible();
    const finished = await box.boundingBox();
    expect(finished!.width).toBe(running!.width);
    expect(finished!.height).toBe(running!.height);
    await jobOk(page).click();
  } finally {
    await json(await api.post('api/test/fake', { data: { delayMs: 0 } }));
  }
});

test('AC-182 手動で進めているとき、AI の処理中に再読み込みすると、作った人には処理中のモーダルが出直し、終わると「OK」で閉じられる。読むだけでは出ない', async ({ page }) => {
  const { api, id } = await openAt(page, 5);
  await page.removeLocatorHandler(jobOk(page));
  await json(await api.post('api/test/fake', { data: { delayMs: 1500 } }));
  try {
    await page.getByRole('button', { name: '実装計画を立てる' }).click();
    const modal = page.getByTestId('job-modal');
    await expect(modal).toBeVisible();
    await page.reload();
    await expect(page.getByRole('dialog', { name: '実装計画の作成' })).toBeVisible();
    await expect(modal.getByRole('listitem').first()).toBeVisible();
    // 管理者が読むだけで開いても出ない
    const admin = await page.context().browser()!.newContext({ baseURL: BASE });
    const other = await admin.newPage();
    await as(other, 'yamamoto');
    await other.goto(`projects/${id}`);
    await expect(other.getByTestId('readonly')).toBeVisible();
    await expect(other.getByTestId('job-modal')).toHaveCount(0);
    await admin.close();
    await expect(jobOk(page)).toBeVisible({ timeout: 30_000 });
    await jobOk(page).click();
    await expect(modal).toHaveCount(0);
    await expect(page.getByTestId('review-plan')).toBeVisible();
  } finally {
    await json(await api.post('api/test/fake', { data: { delayMs: 0 } }));
  }
});

test('AC-114・AC-115 要件定義書・設計書の作成は、作るファイルごとに行が出て、AI が編集し始めたファイルの行が ▶ になる。タイトルは体言止めで、行と同じ文はない', async ({ page }) => {
  test.setTimeout(180_000);
  const { api } = await openAt(page, 4);
  await page.removeLocatorHandler(jobOk(page));
  await json(await api.post('api/test/fake', { data: { delayMs: 1200 } }));
  try {
    await page.getByRole('button', { name: 'インタビュー内容の分析' }).click(); // 質問がないので、続けて文書を作る（B-183）
    const dialog = page.getByRole('dialog', { name: 'インタビュー内容の分析' }); // 押したボタンの名前（B-183）
    const modal = page.getByTestId('job-modal');
    await expect(dialog).toBeVisible();
    // AC-114 AI が「編集しています: docs/PRD.md」のあいだは、その行が ▶ になる
    const prd = modal.getByRole('listitem').filter({ hasText: 'docs/PRD.md（要件定義書）' });
    await expect.poll(async () => `${await prd.textContent()}`, { intervals: [100], timeout: 60_000 }).toContain('▶docs/PRD.md（要件定義書）編集しています: docs/PRD.md');
    await expect(jobOk(page)).toBeVisible({ timeout: 60_000 });
    const files = ['CLAUDE.md（AI への指示）', 'docs/PRD.md（要件定義書）', 'docs/design-features.md（画面と機能の設計）', 'docs/design-architecture.md（アーキテクチャ設計）',
      'docs/design-data-model.md（データモデル設計）', 'docs/implementation.md（技術スタックと実装方針）', 'docs/coding-conventions.md（コーディング規約）',
      'docs/security.md（セキュリティ設計）', 'docs/backlog.md（バックログ）'];
    await expect(modal.getByRole('listitem')).toHaveText(['✓要件定義書・設計書に足りない業務の判断の洗い出し', '✓企画書・プロトタイプ・業務データ・インタビュー記録の読み取り', ...files.map((f) => `✓${f}`)]);
    // AC-115 タイトルは「…しています」で終わらず、行にタイトルと同じ文が出ない
    await expect(dialog.getByText('インタビュー内容の分析', { exact: true })).toHaveCount(1);
    await expect(dialog).not.toContainText(/AI が|しています$/);
    await jobOk(page).click();
  } finally {
    await json(await api.post('api/test/fake', { data: { delayMs: 0 } }));
  }
});

test('AC-179 書き終えたファイルの行は順番によらず ✓ になり、アプリの作成は読み取りから最初の編集でコードの作成に進む', async ({ page }) => {
  test.setTimeout(180_000);
  const { api } = await openAt(page, 4);
  await page.removeLocatorHandler(jobOk(page));
  await json(await api.post('api/test/fake', { data: { delayMs: 1200 } }));
  const modal = page.getByTestId('job-modal');
  const line = (t: string) => modal.getByRole('listitem').filter({ hasText: t });
  try {
    await page.getByRole('button', { name: 'インタビュー内容の分析' }).click(); // 質問がないので、続けて文書を作る（B-183）
    // AI は docs/implementation.md を docs/coding-conventions.md・docs/security.md の後に書く。書き終えた行から ✓ になり、飛ばした行はまだのまま
    await expect(line('docs/security.md（セキュリティ設計）')).toContainText('✓', { timeout: 60_000 });
    await expect(line('docs/implementation.md（技術スタックと実装方針）')).not.toContainText('✓');
    // 最後のファイルも、書き終えたら処理が終わる前に ✓ になる
    await expect(line('docs/backlog.md（バックログ）')).toContainText('✓', { timeout: 60_000 });
    await expect(jobOk(page)).toHaveCount(0);
    await expect(jobOk(page)).toBeVisible({ timeout: 60_000 });
    await jobOk(page).click();
  } finally {
    await json(await api.post('api/test/fake', { data: { delayMs: 0 } }));
  }
  // アプリの作成：最初の編集までは読み取りの行が ▶、編集し始めるとコードの作成の行が ▶ になり、読み取りの行が ✓ になる
  const id5 = await driveTo(api, 5);
  await done(api, await api.post(`api/projects/${id5}/plan`));
  await page.goto(`projects/${id5}`);
  for (let i = 0; i < 2; i++) await page.getByRole('button', { name: '次へ' }).click(); // BR-08 最後の内容で出る
  await json(await api.post('api/test/fake', { data: { delayMs: 1200 } }));
  try {
    await page.getByRole('button', { name: 'この実装計画で作る' }).click();
    await page.getByRole('button', { name: 'アプリの作成' }).click(); // B-135
    await expect(line('資料とコードの読み取り')).toContainText('▶', { timeout: 10_000 });
    await expect(line('アプリのコードの作成')).not.toContainText('▶');
    await expect(line('アプリのコードの作成')).toContainText('▶アプリのコードの作成編集しています: app/server.js', { timeout: 20_000 });
    await expect(line('資料とコードの読み取り')).toContainText('✓');
    await expect(jobOk(page)).toBeVisible({ timeout: 60_000 });
    await jobOk(page).click();
  } finally {
    await json(await api.post('api/test/fake', { data: { delayMs: 0 } }));
  }
});

test('AC-89・AC-97 処理が終わっても失敗しても、「OK」を押すまで処理中のモーダルは閉じず、回る弧は消える', async ({ page }) => {
  const { api } = await openAt(page, 5);
  await page.removeLocatorHandler(jobOk(page));
  const modal = page.getByTestId('job-modal');
  await json(await api.post('api/test/fake', { data: { fail: 'plan' } }));
  try {
    await page.getByRole('button', { name: '実装計画を立てる' }).click();
    await expect(jobOk(page)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('job-error')).toContainText('偽の AI が失敗を返しました');
    await expect(page.getByTestId('job-spinner')).toHaveCount(0); // AC-97 失敗しても回る弧は消える
    await page.waitForTimeout(1500);
    await expect(modal).toBeVisible();
    await jobOk(page).click();
    await expect(modal).toHaveCount(0);
  } finally {
    await json(await api.post('api/test/fake', { data: { fail: null } }));
  }
  await page.getByRole('button', { name: '実装計画を立てる' }).click();
  await expect(jobOk(page)).toBeVisible({ timeout: 20_000 });
  await expect(modal.getByRole('img', { name: '100%' })).toBeVisible();
  await expect(modal.getByRole('listitem')).toHaveText(['✓要件定義書・設計書の読み取り', '✓docs/実装計画.md（実装計画）']); // AC-89 「…ができました」は出ない
  await expect(page.getByTestId('job-spinner')).toHaveCount(0); // AC-97 終わったら回る弧は消える
  await page.waitForTimeout(1500);
  await expect(modal).toBeVisible();
  await jobOk(page).click();
  await expect(modal).toHaveCount(0);
  await expect(page.getByTestId('mini-stepper')).toContainText('作る機能');
});

test('AC-85 一覧とシステム管理でもパンくずリストに「› 🏠 ホーム」が出て、システム管理で押すと一覧に戻り、見出しが「ホーム」。メニューに「ホーム」はない', async ({ page }) => {
  await loginPage(page, 'yamamoto');
  const crumb = page.getByRole('navigation', { name: 'パンくずリスト' }).getByRole('button', { name: 'ホーム' });
  const menu = page.getByRole('navigation', { name: 'メニュー' });
  await expect(crumb).toHaveAttribute('aria-current', 'page');
  await expect(crumb).toHaveText('🏠ホーム'); // B-176 家のアイコン
  await expect(menu.getByRole('button', { name: 'ホーム', exact: true })).toHaveCount(0);
  await menu.getByRole('button', { name: 'システム管理' }).click();
  await expect(page).toHaveURL(/\/admin/);
  await expect(crumb).not.toHaveAttribute('aria-current', 'page');
  await crumb.click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { name: 'ホーム', exact: true })).toBeVisible();
});

test('AC-246 プロジェクトの中のヘッダに「モデル」の選択欄が出て、選択肢は使う接続のモデルの一覧。選ぶとそのプロジェクトのモデルになり、読むだけで開いた管理者にはモデルの名前だけが出る', async ({ page }) => {
  await saveAi(await login('yamamoto'), 'anthropic', SAMPLE_AI); // 接続を確かめてモデルの一覧を入れる（B-187 で順番によらないように）
  const { api, id } = await openAt(page, 1);
  const header = page.locator('header');
  const select = header.getByLabel('モデル', { exact: true });
  const v = await project(api, id);
  await expect(select.locator('option')).toHaveText(v.aiModels);
  await expect(select).toHaveValue(v.aiModel!);
  const pick = v.aiModels.find((m) => m !== v.aiModel)!;
  await select.selectOption(pick);
  await expect.poll(async () => (await project(api, id)).aiModel).toBe(pick);
  await page.reload();
  await expect(header.getByLabel('モデル', { exact: true })).toHaveValue(pick);
  await json(await api.put(`api/projects/${id}/ai-model`, { data: { model: null } }));
  await page.goto('./');
  await expect(header.getByLabel('モデル', { exact: true })).toHaveCount(0); // プロジェクトの外では出さない
  await as(page, 'yamamoto');
  await page.goto(`projects/${id}`);
  await expect(header.getByTestId('ai-model')).toHaveText(v.aiModel!);
  await expect(header.getByLabel('モデル', { exact: true }).locator('select')).toHaveCount(0);
});

test('AC-83 「アーカイブ」と入れるまで押せず、アーカイブすると一覧から消え、「アーカイブしたプロジェクトを表示」でほかのカードと一緒に出て戻せる', async ({ page }) => {
  const { id } = await openAt(page, 1);
  const folder = (await (await page.request.get(`api/projects/${id}`)).json()).folder as string;
  await page.getByRole('navigation', { name: 'メニュー' }).getByRole('button', { name: 'プロジェクトの管理' }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${id}/manage$`));
  await expect(page.getByRole('tab')).toHaveText(['一般', /^履歴（\d+）$/, '処理の履歴', '公開中のアプリのログ', 'ファイル']); // B-130
  await expect(page.getByRole('tab', { name: '一般' })).toHaveAttribute('aria-selected', 'true');
  await page.getByTestId('manage').getByRole('button', { name: 'アーカイブ' }).click();
  const dialog = page.getByRole('dialog', { name: 'プロジェクトのアーカイブ' });
  const ok = dialog.getByRole('button', { name: 'アーカイブ' });
  await expect(ok).toBeDisabled();
  // 一覧に出さなくなるもの・残るもの・戻し方を、カテゴリ・項目・内容の表で出す（B-075・B-114）
  const rows = dialog.getByRole('table', { name: '確かめる内容' }).locator('tbody tr');
  await expect(rows.nth(0).locator('td')).toHaveText(['一覧に出さなくなるもの', 'アプリ名', '備品管理アプリ']);
  await expect(rows.nth(1).locator('td')).toHaveText(['', 'プロジェクト名', folder]); // 同じカテゴリの 2 行目は空ける
  await expect(rows.filter({ hasText: '残るもの' })).toHaveCount(1);
  await expect(rows.filter({ hasText: '戻し方' })).toHaveCount(1);
  await expect(dialog.getByLabel('パスワード', { exact: true })).toHaveCount(0); // BR-33 の対象にしない（B-075）
  await expect(dialog.getByLabel('確かめの言葉')).toHaveCSS('border-top-style', 'solid'); // 欄の枠線が見える（B-051）
  await dialog.getByLabel('確かめの言葉').fill('削除');
  await expect(ok).toBeDisabled();
  await dialog.getByLabel('確かめの言葉').fill('アーカイブ');
  await ok.click();
  await expect(page).toHaveURL(/\/$/);
  await expect(notice(page)).toBeEmpty(); // 成功の知らせはフッタに出さない（B-042）
  const card = page.getByTestId('project-card').filter({ hasText: folder });
  await expect(page.getByTestId('project-card').first()).toBeVisible();
  await expect(card).toHaveCount(0);
  const others = await page.getByTestId('project-card').count();
  await page.getByLabel('アーカイブしたプロジェクトを表示').check();
  await expect(card).toHaveCount(1);
  await expect(page.getByTestId('project-card')).toHaveCount(others + 1); // ほかのカードと一緒に出る
  await expect(card.getByText('アーカイブ済み')).toBeVisible();
  await expect(card.getByRole('button', { name: '選択' })).toHaveCount(0);
  await card.getByRole('button', { name: '通常のプロジェクトに戻す' }).click();
  await expect(card.getByText('アーカイブ済み')).toHaveCount(0);
  await expect(card.getByRole('button', { name: '選択' })).toBeVisible();
  await expect(notice(page)).toBeEmpty(); // 成功の知らせはフッタに出さない（B-042）
  await page.getByLabel('アーカイブしたプロジェクトを表示').uncheck();
  await expect(card.getByRole('button', { name: '選択' })).toBeVisible();
  await card.getByRole('button', { name: '選択' }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${id}$`));
});

test('AC-113 削除の確認のダイアログに表が出て、プロジェクト名の欄はなく、パスワードを入れるまで「削除」を押せず、削除するとカードが消える', async ({ page }) => {
  const { id } = await openAt(page, 1);
  const folder = (await (await page.request.get(`api/projects/${id}`)).json()).folder as string;
  expect((await page.request.post(`api/projects/${id}/archive`, { data: { password: PASSWORD } })).status()).toBe(204);
  await page.goto('./');
  await page.getByLabel('アーカイブしたプロジェクトを表示').check();
  const card = page.getByTestId('project-card').filter({ hasText: folder });
  await card.getByRole('button', { name: '削除' }).click();
  const dialog = page.getByRole('dialog', { name: 'プロジェクトの削除' });
  const ok = dialog.getByRole('button', { name: '削除' });
  await expect(ok).toBeDisabled();
  // B-114 消えるもの・名前を変えて残るものを、カテゴリ・項目・内容の表で出す
  const rows = dialog.getByRole('table', { name: '確かめる内容' }).locator('tbody tr');
  await expect(rows.nth(1).locator('td')).toHaveText(['', 'プロジェクト名', folder]);
  await expect(rows.locator('td:nth-child(2)')).toHaveText(['アプリ名', 'プロジェクト名', 'ソフトウェアファウンドリのデータ']); // リポジトリを作る前・公開する前は、その行を出さない
  await expect(dialog.getByLabel('確かめの言葉')).toHaveCount(0); // 確かめる入力はパスワードだけ（B-114）
  await dialog.getByLabel('パスワード', { exact: true }).fill(PASSWORD);
  await ok.click();
  await expect(dialog).toHaveCount(0);
  await expect(card).toHaveCount(0);
  await expect(notice(page)).toBeEmpty();
});

test('AC-111 プロトタイプを作った後、処理の履歴に題が出て、押すと作業の行と対象が入れ子で出て、もう一度押すと閉じる', async ({ page }) => {
  await openAt(page, 4);
  await page.getByRole('navigation', { name: 'メニュー' }).getByRole('button', { name: 'プロジェクトの管理' }).click();
  await page.getByRole('tab', { name: '処理の履歴' }).click();
  const row = page.getByTestId('jobs').getByRole('button', { name: /プロトタイプの作成/ });
  await expect(row).toContainText('済み');
  await row.click();
  const box = page.getByTestId('jobs').locator('.font-mono');
  await expect(box.locator('div').first()).toContainText('企画書とデザインシステムの読み取り');
  await expect(box.locator('div.pl-6').filter({ hasText: '読んでいます: docs/PRD.md' }).first()).toBeVisible();
  await row.click();
  await expect(box).toHaveCount(0);
});

test('AC-190 「ファイル」タブで、リポジトリのファイルの一覧が出て、押すと中身が出る', async ({ page }) => {
  await openAt(page, 3);
  await page.getByRole('navigation', { name: 'メニュー' }).getByRole('button', { name: 'プロジェクトの管理' }).click();
  await page.getByRole('tab', { name: 'ファイル' }).click();
  const files = page.getByTestId('repo-files');
  await expect(files.getByTestId('repo-file-body')).toHaveText('左の一覧からファイルを選んでください');
  // B-175 フォルダの木。はじめはすべてのフォルダを閉じていて、最上位だけが出る。フォルダが先
  const tree = files.getByRole('tree', { name: 'ファイル' });
  const item = (name: string) => tree.getByRole('treeitem').filter({ hasText: new RegExp(`^.{0,4}${name}`) });
  const docs = tree.getByRole('treeitem', { name: 'docs', exact: true });
  await expect(docs).toHaveAttribute('aria-expanded', 'false');
  await expect(item('プロトタイプ_インタビュー記録.md')).toHaveCount(0);
  const names = await tree.getByRole('treeitem').allInnerTexts();
  expect(names.findIndex((t) => t.includes('docs'))).toBeLessThan(names.findIndex((t) => t.includes('CLAUDE.md')));
  await docs.click();
  await expect(docs).toHaveAttribute('aria-expanded', 'true');
  await item('プロトタイプ_インタビュー記録.md').click();
  await expect(files.getByTestId('repo-file-body')).toContainText('# プロトタイプ_インタビュー記録');
  await expect(item('プロトタイプ_インタビュー記録.md')).toHaveAttribute('aria-selected', 'true');
  await docs.click();
  await expect(item('プロトタイプ_インタビュー記録.md')).toHaveCount(0); // もう一度押すと閉じる
  await expect(files.getByRole('link', { name: 'ダウンロード', exact: true })).toHaveCount(0); // 1 つずつのダウンロードはない
  await expect(files.getByRole('link', { name: 'すべてをダウンロード（zip）' })).toHaveAttribute('href', /\/repo\/archive$/);
  await tree.getByRole('treeitem', { name: 'data', exact: true }).click();
  await tree.getByRole('treeitem', { name: '業務データ', exact: true }).click();
  await item('貸出記録.xlsx').click();
  await expect(files.getByTestId('repo-file-body')).toHaveText('ここでは中身を表示できません。「すべてをダウンロード（zip）」で落として開いてください');
});

test('AC-137 デプロイする前は「まだデプロイしていません」、デプロイした後は作ったアプリが起動したときの行が時刻とともに出る', async ({ page }) => {
  test.setTimeout(120_000);
  const { api, id } = await openAt(page, 'release');
  await page.getByRole('navigation', { name: 'メニュー' }).getByRole('button', { name: 'プロジェクトの管理' }).click();
  await page.getByRole('tab', { name: '公開中のアプリのログ' }).click();
  const logs = page.getByTestId('app-logs');
  await expect(logs).toContainText('まだデプロイしていません');
  await deploy(api, id);
  await logs.getByRole('button', { name: '読み直す' }).click();
  // npm start の見出しの行の後に、作ったアプリの行が出る
  await expect(logs.locator('.font-mono > div').filter({ hasText: 'listening on 3000' })).toHaveText(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} listening on 3000$/);
  await expect(logs).not.toContainText('まだデプロイしていません');
});

test.describe('履歴', () => {
  test('AC-17（画面）・AC-73 この状態に戻すと確認のダイアログ、戻すとそのステップ', async ({ page }) => {
    const { api, id } = await openAt(page, 3);
    await openHistory(page);
    const rows = page.getByTestId('history').locator('tbody tr');
    await expect(rows.first()).toContainText('いまの状態');
    await expect(rows.first().locator('td').first()).toHaveText(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    await rows.filter({ has: page.locator('td:nth-child(3)', { hasText: '2. 企画インタビュー' }) }).first().getByRole('button', { name: 'この状態に戻す' }).click();
    const restoreDialog = page.getByRole('dialog', { name: 'この状態に戻しますか？' });
    await restoreDialog.getByLabel('パスワード', { exact: true }).fill(PASSWORD); // BR-33
    await restoreDialog.getByRole('button', { name: '戻す' }).click();
    await expect(page.getByLabel('フェーズとステップ').locator('[aria-current=step]')).toContainText('企画インタビュー');
    expect((await project(api, id)).step).toBe(2);
    await expect(notice(page)).toBeEmpty(); // 成功の知らせはフッタに出さない（B-042）
  });
});

test('AC-67 幅 1280px で、各画面が横にはみ出さない', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const api = await as(page, 'yamamoto');
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  for (const url of ['/', '/admin/usage', '/admin/console', '/admin/ai', '/admin/users']) {
    await page.goto(url);
    await page.waitForLoadState('networkidle');
    expect(await overflow(), url).toBeLessThanOrEqual(0);
  }
  const sato = await as(page, 'sato');
  for (const t of [1, 2, 3, 'review', 'release', 6] as const) {
    const id = await driveTo(sato, t);
    await page.goto(`projects/${id}`);
    await page.waitForLoadState('networkidle');
    expect(await overflow(), String(t)).toBeLessThanOrEqual(0);
  }
  void api;
});

test('読むだけで開いたときは、操作のボタンを押せない（FR-14）', async ({ page }) => {
  const sato = await as(page, 'sato');
  const id = await driveTo(sato, 1);
  await upload(sato, id, 'data', [{ name: 'add.xlsx', buffer: makeXlsx([['列'], ['値']]) }]);
  await as(page, 'yamamoto');
  await page.goto(`projects/${id}`);
  await expect(page.getByTestId('readonly')).toBeVisible();
  await expect(page.getByRole('button', { name: '内容をチェックする ✓' })).toBeDisabled();
  await expect(page.getByRole('button', { name: '前へ', exact: true })).toBeDisabled();
  const created = await json<UserCreated | ProjectView>(await sato.get(`api/projects/${id}`));
  void created;
});

test('AC-78・AC-205 ソフトウェアファウンドリの設定の接続が確認できていないとき、管理者はログインすると接続設定が開き、業務担当者はプロジェクトの一覧が出て「＋ 新しいプロジェクト」を押せず、プロジェクトの中に知らせが出る', async ({ page, browser }) => {
  const admin = await login('yamamoto');
  const sato = await login('sato');
  const id = await driveTo(sato, 2);
  // 使う接続を「未確認」にする（プロキシを通す接続は、プロキシを保存し直すと「未確認」に戻る。BR-26・B-170）
  await saveAi(admin, 'anthropic', { ...SAMPLE_AI, useProxy: true });
  await json(await admin.put('api/admin/proxy', { data: { host: 'proxy-78.example.com', port: 8080, password: PASSWORD } }));
  try {
    // 管理者はログインするとシステム管理の「生成AIプロバイダ」が開く。ほかの画面にも移れる（B-082・B-193）
    await loginPage(page, 'yamamoto', PASSWORD, false); // 一覧は出ないので、一覧の見出しを待たない（B-110）
    await expect(page).toHaveURL(/\/admin\/ai$/u);
    await expect(page.getByRole('tab', { name: '生成AIプロバイダ' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('ai-setup')).toHaveText('接続を確かめると、プロジェクトで AI を使えるようになります。');
    const row = aiRow(page, 'Anthropic');
    await expect(row.getByTestId('ai-status')).toHaveText('未確認');
    await expect(page.getByRole('navigation', { name: 'パンくずリスト' }).getByRole('button', { name: 'ホーム' })).toBeEnabled();

    // 管理者は一覧で「＋ 新しいプロジェクト」を押せず、システム管理を開くボタンが出る（BR-43。B-099・B-193）
    await page.getByRole('navigation', { name: 'パンくずリスト' }).getByRole('button', { name: 'ホーム' }).click();
    await expect(page.getByRole('button', { name: '＋ 新しいプロジェクト' })).toBeDisabled();
    await expect(page.getByTestId('setup-needed')).toContainText('システム管理の「生成AIプロバイダ」で生成 AI の接続を確かめると、プロジェクトを作れます。');
    await page.getByTestId('setup-needed').getByRole('button', { name: 'システム管理を開く' }).click();
    await expect(page).toHaveURL(/\/admin\/ai$/u);

    // 業務担当者は一覧が出て「＋ 新しいプロジェクト」を押せず、MSG-E54 が出る。プロジェクトの中に知らせが出る
    const other = await browser.newPage();
    await loginPage(other, 'sato');
    await expect(other).not.toHaveURL(/\/admin\/ai$/u);
    await expect(other.getByRole('button', { name: '＋ 新しいプロジェクト' })).toBeDisabled();
    await expect(other.getByTestId('setup-needed')).toHaveText('ソフトウェアファウンドリの設定が済んでいないため、プロジェクトを作れません。管理者に設定を頼んでください');
    await other.goto(`projects/${id}`);
    await expect(other.getByTestId('ai-not-ready')).toHaveText('生成 AI の接続が確認できていません。管理者に設定を頼んでください');
    await other.close();

    await row.getByRole('button', { name: '接続確認' }).click();
    await confirmPassword(page); // BR-33
    await expect(row.getByTestId('ai-status')).toContainText('接続済み');
    await expect(page.getByTestId('ai-setup')).toHaveCount(0);
    await page.getByRole('navigation', { name: 'パンくずリスト' }).getByRole('button', { name: 'ホーム' }).click();
    await expect(page.getByRole('button', { name: '＋ 新しいプロジェクト' })).toBeEnabled();
    await expect(page.getByTestId('setup-needed')).toHaveCount(0);
  } finally {
    await json(await admin.put('api/admin/proxy', { data: { host: '', password: PASSWORD } }));
    await saveAi(admin, 'anthropic', { ...SAMPLE_AI, useProxy: false });
  }
});

test('AC-94 管理者のヘッダには「システム管理」だけが出て「設定」はなく、タブは 利用状況・コンソール・プロキシ・生成AIプロバイダ・GitHub・利用者リスト の順。業務担当者には出ず、/admin を開くと一覧。コンソールに処理が流れる（FR-10）', async ({ page, browser }) => {
  await loginPage(page, 'yamamoto');
  const menu = page.getByRole('navigation', { name: 'メニュー' });
  // B-193 「設定」はシステム管理にまとめた
  await expect(menu.getByRole('button', { name: '設定', exact: true })).toHaveCount(0);
  await menu.getByRole('button', { name: 'システム管理' }).click();
  await expect(page).toHaveURL(/\/admin$/u);
  await expect(page.getByRole('heading', { name: 'システム管理', exact: true })).toBeVisible();
  await expect(page.getByRole('tablist', { name: 'システム管理' }).getByRole('tab')).toHaveText(['利用状況', 'コンソール', 'プロキシ', '生成AIプロバイダ', 'GitHub', '利用者リスト']);
  await expect(page.getByRole('tab', { name: '利用状況' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('usage-table')).toBeVisible();
  await page.getByRole('tab', { name: '生成AIプロバイダ' }).click();
  await expect(page).toHaveURL(/\/admin\/ai$/u);
  await expect(page.getByTestId('ai-card-factory')).toBeVisible();
  await page.getByRole('tab', { name: '利用者リスト' }).click();
  await expect(page).toHaveURL(/\/admin\/users$/u);
  await expect(page.getByTestId('users')).toBeVisible();
  await page.getByRole('tab', { name: 'コンソール' }).click();
  await expect(page.getByTestId('console')).toContainText('GET /factory/api/admin/users → 200');

  const other = await browser.newPage();
  await loginPage(other, 'sato');
  const otherMenu = other.getByRole('navigation', { name: 'メニュー' });
  await expect(otherMenu.getByRole('button', { name: 'システム管理' })).toHaveCount(0);
  await expect(otherMenu.getByRole('button', { name: '設定', exact: true })).toHaveCount(0);
  await other.goto('admin');
  await expect(other.getByRole('heading', { name: 'ホーム', exact: true })).toBeVisible();
  await expect(other.getByRole('tab')).toHaveCount(0);
  await other.close();
});

// 5. の段階「動作確認」まで進めて開く（B-026 のテスト用）
async function openBuilt(page: Page) {
  const { api, id } = await openAt(page, 5);
  await done(api, await api.post(`api/projects/${id}/plan`));
  await json(await api.post(`api/projects/${id}/plan/approve`)); // B-135
  await done(api, await api.post(`api/projects/${id}/build`));
  await page.reload();
  await expect(page.getByRole('button', { name: 'プレビューを開く ↗' })).toBeVisible();
  return id;
}

test('AC-80 プレビューは、ログインしていない人とほかの業務担当者には 404 で、作った人と管理者はログインしたブラウザでそのまま中のページも開ける', async ({ page, context, browser }) => {
  const id = await openBuilt(page);
  const [tab] = await Promise.all([context.waitForEvent('page'), page.getByRole('button', { name: 'プレビューを開く ↗' }).click()]);
  await tab.waitForURL(`${BASE}preview/p${id}/`); // B-056 ソフトウェアファウンドリと同じホスト名のパス
  await expect(tab.getByText('作ったアプリのプレビュー')).toBeVisible();
  expect((await tab.request.get(`preview/p${id}/index.html`)).status()).toBe(200); // 中のページも開ける
  expect((await tab.request.get(`${BASE}preview/p${id}`, { maxRedirects: 0 })).headers().location).toBe(`/factory/preview/p${id}/`);

  // ログインしていないブラウザ・ほかの業務担当者は 404、管理者は開ける（BR-02）
  const other = await browser.newContext();
  const anon = await other.newPage();
  expect((await anon.goto(`${BASE}preview/p${id}/`))?.status()).toBe(404);
  await other.close();
  const tanaka = await login('tanaka');
  expect((await tanaka.get(`preview/p${id}/`)).status()).toBe(404);
  expect((await tanaka.post(`api/projects/${id}/preview/opened`)).status()).toBe(404);
  const admin = await login('yamamoto');
  expect((await admin.get(`preview/p${id}/`)).status()).toBe(200);
});

test('AC-82 AI が作ったアプリが起動しないときは、ログを渡して直させ、プレビューを開くと画面が出る', async ({ page, context }) => {
  const { api, id } = await openAt(page, 5);
  await done(api, await api.post(`api/projects/${id}/plan`));
  await page.reload();
  await json(await api.post('api/test/fake', { data: { brokenBuilds: 1 } }));
  await api.delete('api/test/fake/calls');
  for (let i = 0; i < 2; i++) await page.getByRole('button', { name: '次へ' }).click(); // BR-08 最後の内容で出る
  await page.getByRole('button', { name: 'この実装計画で作る' }).click();
  await page.getByRole('button', { name: 'アプリの作成' }).click(); // B-135
  await expect(page.getByTestId('stepper').locator('[aria-current=step]')).toContainText('動作確認', { timeout: 90_000 });
  await expect(page.getByTestId('job-modal')).toHaveCount(0);
  await expect(notice(page)).toBeEmpty(); // 成功の知らせはフッタに出さない（B-042）
  // 1 回目は起動しないアプリ。コンテナのログを渡して直させた
  const calls = (await (await api.get('api/test/fake/calls')).json()) as { kind: string; prompt: string }[];
  const builds = calls.filter((c) => c.kind === 'build');
  expect(builds).toHaveLength(2);
  expect(builds[1].prompt).toContain('プレビューが起動しませんでした');
  expect(builds[1].prompt).toContain('Cannot convert undefined or null to object');
  const [tab] = await Promise.all([context.waitForEvent('page'), page.getByRole('button', { name: 'プレビューを開く ↗' }).click()]);
  await tab.waitForURL(`${BASE}preview/p${id}/`);
  await expect(tab.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(tab.getByText('作ったアプリのプレビュー')).toBeVisible();

  // B-135 段階「動作確認」で確かめて、段階「修正」へ
  await page.getByLabel('アプリの動作を確かめた').check();
  await page.getByTestId('action-bar').getByRole('button', { name: '次へ', exact: true }).click();
  // 3 回直しても起動しないときは、フッタにエラーを出す（MSG-E45。B-042）
  await json(await api.post('api/test/fake', { data: { brokenBuilds: 4 } }));
  await page.getByLabel('アプリで直したいこと').fill('色を変える');
  await page.getByRole('button', { name: 'アプリの修正' }).click();
  await expect(notice(page)).toContainText('アプリを作りましたが、プレビューが起動しません', { timeout: 90_000 });
  await expect(page.getByTestId('job-modal')).toHaveCount(0);
  // 起動しないまま開くと、業務担当者にできる直し方を案内する（コンソールは管理者しか開けない）
  await page.getByRole('button', { name: 'プレビューを開く ↗' }).click();
  await expect(notice(page)).toContainText('「アプリの修正」を押すと、AI がログを読んで直します', { timeout: 30_000 });
  await json(await api.post('api/test/fake', { data: { brokenBuilds: 0 } }));
});

test('AC-199 処理が失敗すると、フッタに業務担当者は「処理の履歴を見る」、管理者は「コンソールで見る」が出て、押すとその画面に移る', async ({ page, browser }) => {
  const { api } = await openAt(page, 'review');
  await json(await api.post('api/test/fake', { data: { fail: 'review' } }));
  try {
    await page.getByRole('button', { name: 'レビューを始める' }).click();
    await expect(page.getByTestId('notice-link')).toBeVisible({ timeout: 20_000 }); // 失敗のモーダルの OK は、いつもの手当てで押す
  } finally {
    await json(await api.post('api/test/fake', { data: { fail: null } }));
  }
  await modalGone(page);
  const link = page.getByTestId('notice-link');
  await expect(link).toHaveText('処理の履歴を見る');
  await link.click();
  await expect(page.getByRole('tab', { name: '処理の履歴' })).toHaveAttribute('aria-selected', 'true');
  // 管理者は自分のプロジェクトで失敗すると、そのアプリのタブのコンソールへ（AC-198 の画面も確かめる）
  const ctx = await browser.newContext({ baseURL: BASE });
  const adminPage = await ctx.newPage();
  await adminPage.addLocatorHandler(jobOk(adminPage), (b) => b.click());
  await adminPage.addLocatorHandler(introStart(adminPage), (b) => b.click());
  const admin = await as(adminPage, 'yamamoto');
  const aid = await driveTo(admin, 'review');
  await adminPage.goto(`projects/${aid}`);
  await json(await admin.post('api/test/fake', { data: { fail: 'review' } }));
  try {
    await adminPage.getByRole('button', { name: 'レビューを始める' }).click();
    await expect(adminPage.getByTestId('notice-link')).toBeVisible({ timeout: 20_000 });
  } finally {
    await json(await admin.post('api/test/fake', { data: { fail: null } }));
  }
  await expect(adminPage.getByTestId('job-modal')).toHaveCount(0, { timeout: 20_000 });
  await adminPage.getByTestId('notice-link').filter({ hasText: 'コンソールで見る' }).click();
  await expect(adminPage).toHaveURL(new RegExp(`/admin/console/${aid}$`));
  const { appName, folder } = await project(admin, aid);
  const tabs = adminPage.getByTestId('console-tabs');
  await expect(tabs.getByRole('tab', { name: 'ソフトウェアファウンドリ' })).toBeVisible();
  await expect(tabs.getByRole('tab', { name: `${appName}（${folder}）`, exact: true, selected: true })).toHaveCount(1); // このプロジェクトのタブが選ばれている（B-140 同じアプリ名のタブもプロジェクト名で見分ける）
  await expect(adminPage.getByTestId('console')).toContainText(`/api/projects/${aid}/review`);
  await tabs.getByRole('tab', { name: 'ソフトウェアファウンドリ' }).click();
  await expect(adminPage.getByTestId('console')).not.toContainText(`/api/projects/${aid}/review`);
  await ctx.close();
});

test('AC-81 使われなかったプレビューは止まり、開き直すと起動し直す', async ({ page, context }) => {
  await openBuilt(page);
  const [tab] = await Promise.all([context.waitForEvent('page'), page.getByRole('button', { name: 'プレビューを開く ↗' }).click()]);
  await tab.waitForURL(/\/factory\/preview\/p\d+\/$/);
  await expect(tab.getByText('作ったアプリのプレビュー')).toBeVisible();
  await page.waitForTimeout(9000); // テストでは 6 秒使われないと止める（PREVIEW_IDLE_MINUTES=0.1）
  const stopped = await tab.reload();
  expect(stopped?.status()).toBe(503);
  await expect(tab.locator('body')).toContainText('プレビューは止まっています');
  const [again] = await Promise.all([context.waitForEvent('page'), page.getByRole('button', { name: 'プレビューを開く ↗' }).click()]);
  await again.waitForURL(/\/factory\/preview\/p\d+\/$/);
  await expect(again.getByText('作ったアプリのプレビュー')).toBeVisible();
});

// ===== B-002・B-004・B-009 の画面 =====
test.describe('利用者の管理・質問の趣旨・利用状況の期間', () => {
  test('AC-266（画面）・AC-267（画面）・AC-268（画面）・AC-269（画面） 利用者リストの「修正」「パスワードの再発行」「無効にする」「プロジェクトの付け替え」', async ({ page }) => {
    const admin = await as(page, 'yamamoto');
    const mk = async (name: string) => {
      const c = await json<UserCreated>(await admin.post('api/admin/users', { data: { loginId: uniq('um'), name, role: 'member', password: PASSWORD } }), 201);
      return c.user;
    };
    const a = await mk('付替 元');
    const b = await mk('付替 先');
    await page.goto('admin/users');
    const row = (u: { loginId: string }) => page.getByTestId('users').locator(`tr[data-login="${u.loginId}"]`);
    // 修正（FR-135）
    await row(b).getByRole('button', { name: '修正' }).click();
    const edit = page.getByRole('dialog', { name: '利用者を直す' });
    await edit.locator('input[name="editName"]').fill('付替 先 直した');
    await edit.getByRole('button', { name: '保存する' }).click();
    await expect(page.getByRole('dialog', { name: 'パスワードの確認' })).toContainText('の氏名と役割を保存します。');
    await confirmPassword(page);
    await expect(row(b).locator('td').nth(1)).toHaveText('付替 先 直した');
    // パスワードの再発行（FR-136）
    await row(b).getByRole('button', { name: 'パスワードの再発行' }).click();
    await expect(page.getByRole('dialog', { name: 'パスワードの確認' })).toContainText('のパスワードを再発行します。前のパスワードは使えなくなり、この人のログインは切れます。');
    await confirmPassword(page);
    await expect(page.getByTestId('temp-password')).toHaveText(/.{10,}/);
    await page.getByRole('dialog', { name: '仮のパスワード' }).getByRole('button', { name: '閉じる' }).click();
    await expect(row(b).locator('td').nth(4)).toHaveText('仮のパスワード');
    // プロジェクトの付け替え（FR-138）。作ったプロジェクトがない行には出さない
    await expect(row(b).getByRole('button', { name: 'プロジェクトの付け替え' })).toHaveCount(0);
    const owner = await mk('付替 持ち主');
    const tmp = (await json<UserCreated>(await admin.post(`api/admin/users/${owner.id}/password-reset`, { data: { password: PASSWORD } }))).temporaryPassword;
    const ctxO = await request.newContext({ baseURL: BASE });
    await signIn(ctxO, owner.loginId, tmp);
    await json(await ctxO.post('api/auth/password', { data: { currentPassword: tmp, newPassword: PASSWORD } }), 204);
    await json(await ctxO.post('api/projects'), 201);
    await page.reload();
    await row(owner).getByRole('button', { name: 'プロジェクトの付け替え' }).click();
    const tr = page.getByRole('dialog', { name: 'プロジェクトの付け替え' });
    await expect(tr).toContainText('付替 持ち主が作ったプロジェクト 1 件を、選んだ人に付け替えます。');
    await expect(tr.getByRole('button', { name: '付け替える' })).toBeDisabled();
    await tr.locator('select[name="transferTo"]').selectOption({ label: `付替 先 直した（${b.loginId}）` });
    await tr.getByRole('button', { name: '付け替える' }).click();
    await confirmPassword(page);
    await expect(row(b).locator('td').nth(6)).toHaveText('1');
    await expect(row(owner).locator('td').nth(6)).toHaveText('0');
    // 無効にする・有効に戻す（FR-137）。自分の行には「無効にする」を出さない
    await page.reload();
    await expect(row({ loginId: 'yamamoto' }).getByRole('button', { name: '無効にする' })).toHaveCount(0);
    await row(a).getByRole('button', { name: '無効にする' }).click();
    await expect(page.getByRole('dialog', { name: 'パスワードの確認' })).toContainText('を無効にします。この人のログインは切れ、ログインできなくなります。');
    await confirmPassword(page);
    await expect(row(a).locator('td').nth(4)).toHaveText('無効');
    await row(a).getByRole('button', { name: '有効に戻す' }).click();
    await confirmPassword(page);
    await expect(row(a).locator('td').nth(4)).not.toHaveText('無効');
  });

  test('AC-271（画面） 2. の「質問の趣旨」に文を入れて「質問を更新」を押すと、同じ数の質問に置き換わり、欄は空に戻る', async ({ page }) => {
    await openAt(page, 2);
    await page.getByTestId('density').getByRole('button').nth(0).click();
    await modalGone(page);
    const list = page.getByTestId('question-list');
    await expect(list.locator('tbody tr')).toHaveCount(3);
    const btn = page.getByRole('button', { name: '質問を更新' });
    await expect(btn).toBeDisabled(); // 空のときは押せない
    await page.getByLabel('質問の趣旨').fill('貸し出しの流れを詳しく');
    await btn.click();
    await modalGone(page);
    await expect(list.locator('tbody tr')).toHaveCount(3);
    await expect(list.locator('tbody tr').first()).toContainText('（貸し出しの流れを詳しく）');
    await expect(page.getByLabel('質問の趣旨')).toHaveValue('');
  });

  test('AC-275（画面）・AC-277 利用状況で期間を入れて「集計する」と数え直し、始めの日が終わりの日より後なら赤字の誤りが出てボタンを押せない', async ({ page }) => {
    await as(page, 'yamamoto');
    await page.goto('admin/usage');
    await expect(page.getByTestId('usage-stats')).toContainText('使い続けられたアプリ');
    const rows = page.getByTestId('usage-table').locator('tbody tr');
    const all = await rows.count();
    await page.getByLabel('始めの日').fill('2000-01-01');
    await page.getByLabel('終わりの日').fill('2000-01-02');
    await page.getByRole('button', { name: '集計する' }).click();
    await expect(rows).toHaveCount(0);
    await page.getByLabel('始めの日').fill('');
    await page.getByLabel('終わりの日').fill('');
    await page.getByRole('button', { name: '集計する' }).click();
    await expect(rows).toHaveCount(all);
    await expect(page.getByRole('link', { name: 'CSV に書き出す' })).toHaveAttribute('href', /\/api\/admin\/usage\.csv\?$/);
    // AC-277
    await page.getByLabel('始めの日').fill('2026-12-20');
    await page.getByLabel('終わりの日').fill('2026-12-01');
    await expect(page.getByTestId('usage-period')).toContainText('始めの日は終わりの日より前にしてください');
    await expect(page.getByRole('button', { name: '集計する' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'CSV に書き出す' })).toBeDisabled();
  });
});
