import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import type { ProjectCard } from '../shared/types';
import { PASSWORD, driveTo, json } from './helpers';

// 履歴 1,000 件は API で作ると時間がかかるので、一時のデータベースに直接入れる（data/app.db は使わない）
function addHistory(projectId: number, n: number) {
  const script = `const D=require('better-sqlite3');const db=new D(process.argv[1]);const max=db.prepare('select coalesce(max(id),0) m from history').get().m;
const ins=db.prepare('insert into history (id,project_id,at,step,stage,text,commit_sha,snapshot) values (?,?,?,?,?,?,?,?)');
db.transaction(()=>{for(let i=1;i<=Number(process.argv[3]);i++)ins.run(max+i,Number(process.argv[2]),'2026-12-01T09:00:00+09:00',1,0,'性能の確かめ '+i,'0000000','{"step":1,"stage":0}')})();`;
  execFileSync('node', ['-e', script, path.resolve('data/test/app.db'), String(projectId), String(n)], { cwd: path.resolve('backend') });
}

test('AC-68 プロジェクト 100 件・履歴 1,000 件で、一覧・履歴・利用状況の表示と更新が 1 秒以内', async ({ page }) => {
  test.setTimeout(240_000);
  const api = page.request;
  await api.post('api/auth/login', { data: { loginId: 'sato', password: PASSWORD } });
  const id = await driveTo(api, 1);
  const have = (await json<ProjectCard[]>(await api.get('api/projects'))).length;
  for (let i = have; i < 100; i++) await api.post('api/projects');
  const base = (await json<unknown[]>(await api.get(`api/projects/${id}/history`))).length;
  addHistory(id, 1000);
  const total = (await json<ProjectCard[]>(await api.get('api/projects'))).length; // ほかのテストが作った分で 100 件を超えることがある
  expect(total).toBeGreaterThanOrEqual(100);

  const timed = async (label: string, fn: () => Promise<void>) => {
    const t = Date.now();
    await fn();
    const ms = Date.now() - t;
    console.log(`${label}: ${ms} ms`);
    expect(ms, label).toBeLessThan(1000);
  };

  await page.goto('admin');
  await timed('プロジェクトの一覧の表示', async () => {
    await page.getByRole('navigation', { name: 'パンくずリスト' }).getByRole('button', { name: 'プロジェクト' }).click();
    await expect(page.getByTestId('project-card')).toHaveCount(total, { timeout: 1000 });
  });
  await page.goto(`projects/${id}`);
  await expect(page.getByLabel('フェーズとステップ')).toBeVisible();
  await timed('履歴の表示', async () => {
    await page.getByRole('button', { name: 'プロジェクトの管理' }).click();
    await page.getByRole('tab', { name: /履歴（\d+）/ }).click();
    await expect(page.getByTestId('history').locator('tbody tr')).toHaveCount(1000 + base, { timeout: 1000 });
  });
  await timed('履歴の更新（閉じて開き直す）', async () => {
    await page.getByRole('button', { name: '× 閉じて作業に戻る' }).click();
    await page.getByRole('button', { name: 'プロジェクトの管理' }).click();
    await page.getByRole('tab', { name: /履歴（\d+）/ }).click();
    await expect(page.getByTestId('history').locator('tbody tr').first()).toBeVisible({ timeout: 1000 });
  });
  await timed('プロジェクトの一覧の更新（新しいプロジェクト）', async () => {
    await page.goto('./');
    await page.getByRole('button', { name: '＋ 新しいプロジェクト' }).click();
    await expect(page.locator('input[name=folder]')).toBeVisible({ timeout: 1000 });
  });

  await api.post('api/auth/login', { data: { loginId: 'yamamoto', password: PASSWORD } });
  await page.goto('./');
  await timed('利用状況の表示', async () => {
    await page.getByRole('button', { name: 'システム管理' }).click();
    await page.getByRole('tab', { name: '利用状況' }).click();
    await expect(page.getByTestId('usage-table').locator('tbody tr').nth(99)).toBeVisible({ timeout: 1000 });
  });
  await timed('利用状況の更新（開き直す）', async () => {
    await page.getByRole('tab', { name: 'コンソール' }).click();
    await page.getByRole('tab', { name: '利用状況' }).click();
    await expect(page.getByTestId('usage-table').locator('tbody tr').nth(99)).toBeVisible({ timeout: 1000 });
  });
});
