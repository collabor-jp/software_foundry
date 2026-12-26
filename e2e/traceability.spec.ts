// e2e/trace.mjs は Node だけで動く JavaScript（npm run trace と同じ突き合わせを使う。B-106）
import { buildTable, earsProblems, prdAcceptance, testTitles, untested } from './trace.mjs';
import { expect, test } from '@playwright/test';

// docs/PRD.md 1.8. テストの名前は確かめる受け入れ条件の番号で始める。テストのない・型のない受け入れ条件があれば失敗する
test('AC-178 テストのない・型のない受け入れ条件がなく、npm run trace の表に要件 ID・型・要件（EARS 記法）・テスト ID・種別・状態が出る', () => {
  expect(untested(), 'テストのない受け入れ条件（docs/implementation.md「自動テストの外で確かめる受け入れ条件」に書いたものを除く）').toEqual([]);
  expect(earsProblems(), '型（〔〕）のない受け入れ条件（docs/PRD.md「1.8.」）').toEqual([]);
  expect(earsProblems('| BR-99 | 例 | **AC-999** 型を書き忘れた |')).toHaveLength(1);
  const acs = prdAcceptance() as { code: string }[];
  interface Row { code: string; requirements: string[]; type: string; text: string; names: string; kinds: string; status: string }
  const { rows, text } = buildTable({ cases: [] }) as { rows: Row[]; text: string };
  expect(rows.map((r) => r.code)).toEqual(acs.map((a) => a.code));
  expect(text).toContain('| 要件 ID | AC | 型 | 要件（EARS 記法） | テスト ID | 種別 | 状態 |');
  expect(text).toContain('## どの受け入れ条件とも結び付かないテスト');
  // 要件の行に置いた受け入れ条件は、その行の ID・型・文と結び付く。この表を確かめるテストは、画面を使わないので結合
  const byCode = new Map(rows.map((row) => [row.code, row]));
  const me = byCode.get('AC-178');
  expect([me?.requirements[0], me?.type, me?.kinds, me?.status]).toEqual(['保守性', '望まない振る舞い・イベント駆動', '結合', '未実施']);
  expect(me?.text).toMatch(/^テストのない受け入れ条件か、型/u);
  // 自動テストの外は、手で確かめるものが手動（MT-NN）、型の検査とビルドが検査。手順と期待結果を出し、未実施
  const manual = byCode.get('AC-200');
  expect([manual?.kinds, manual?.status]).toEqual(['手動', '未実施']);
  expect(manual?.names).toMatch(/^MT-200 手で確かめる/u);
  expect(byCode.get('AC-72')?.kinds).toBe('検査');
  // 画面を使うテストは E2E、使わないテストは結合
  const titles = testTitles() as { file: string; kind: string }[];
  expect(titles.some((item) => item.file === 'ui.spec.ts' && item.kind === 'E2E')).toBe(true);
  expect(titles.some((item) => item.file === 'api.spec.ts' && item.kind === '結合')).toBe(true);
});
