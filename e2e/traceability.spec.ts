import { expect, test } from '@playwright/test';
// e2e/trace.mjs は Node だけで動く JavaScript（npm run trace と同じ突き合わせを使う。B-106）
import { buildTable, prdAcceptance, testTitles, untested } from './trace.mjs';

// docs/PRD.md 1.8. テストの名前は確かめる受け入れ条件の番号で始める。テストのない受け入れ条件があれば失敗する
test('AC-178 テストのない受け入れ条件がなく、npm run trace の表に受け入れ条件ごとの要件 ID・テスト名・種別・状態が出る', () => {
  expect(untested(), 'テストのない受け入れ条件（docs/implementation.md「自動テストの外で確かめる受け入れ条件」に書いたものを除く）').toEqual([]);
  const acs = prdAcceptance() as { code: string }[];
  const { rows, text } = buildTable({ cases: [] }) as { rows: { code: string; requirements: string[]; kinds: string; status: string }[]; text: string };
  expect(rows.map((r) => r.code)).toEqual(acs.map((a) => a.code));
  expect(text).toContain('| 要件 ID | AC | テスト名 | 種別 | 状態 |');
  expect(text).toContain('## どの受け入れ条件とも結び付かないテスト');
  // 要件の行に置いた受け入れ条件は、その行の ID と結び付く。この表を確かめるテストは、このファイル（種別 traceability）
  const me = rows.find((r) => r.code === 'AC-178')!;
  expect([me.requirements[0], me.kinds, me.status]).toEqual(['保守性', 'traceability', '未実施']);
  expect(rows.find((r) => r.code === 'AC-72')!.kinds).toBe('テストの外');
  expect((testTitles() as { kind: string }[]).some((t) => t.kind === 'api')).toBe(true);
});
