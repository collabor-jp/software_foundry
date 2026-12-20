// B-106 ファクトリー自体のトレーサビリティマトリクス。docs/PRD.md の受け入れ条件と、e2e/ のテストの名前と、
// test-results/junit.xml の結果を突き合わせる。Node だけで動かし、ライブラリは足さない（docs/implementation.md「テストの方針」）
// 使い方: プロジェクト直下で `npx playwright test` の後に `npm run trace` → test-results/traceability.md
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => (fs.existsSync(path.join(ROOT, f)) ? fs.readFileSync(path.join(ROOT, f), 'utf8') : '');
const num = (code) => Number(code.slice(3));
const key = (code) => `AC-${num(code)}`; // AC-1 と AC-01 を同じ条件にする

// 受け入れ条件の番号（PRD に出てくる順ではなく番号の順）と、置いた要件の行・「関連」の行の ID
export function prdAcceptance(prd = read('docs/PRD.md')) {
  const codes = [...new Set(prd.match(/\bAC-\d+\b/g) ?? [])].sort((a, b) => num(a) - num(b));
  const reqs = new Map();
  const add = (code, req, related) => { const k = key(code); const r = reqs.get(k) ?? { own: [], related: [] }; const to = related ? r.related : r.own; if (!to.includes(req)) to.push(req); reqs.set(k, r); };
  for (const row of prd.split('\n').filter((l) => l.trim().startsWith('|'))) {
    const req = row.split('|')[1]?.trim().replace(/\*\*/g, '') ?? '';
    if (!req || /^-+$/.test(req) || req === 'ID' || req === '区分') continue;
    const mine = [...row.matchAll(/\*\*(AC-\d+)\*\*/g)].map((m) => m[1]);
    mine.forEach((c) => add(c, req, false));
    const at = row.search(/関連[：:]/);
    if (at >= 0) for (const m of row.slice(at).matchAll(/\bAC-\d+\b/g)) if (!mine.includes(m[0])) add(m[0], req, true);
  }
  return codes.map((code) => { const r = reqs.get(key(code)) ?? { own: [], related: [] }; return { code, requirements: [...r.own, ...r.related.filter((x) => !r.own.includes(x))] }; });
}

// 自動テストの外で確かめる受け入れ条件（docs/implementation.md の節の「- AC-NN 説明」）
export function outsideTests(impl = read('docs/implementation.md')) {
  const at = impl.indexOf('### 自動テストの外で確かめる受け入れ条件');
  if (at < 0) return new Map();
  const body = impl.slice(at).split('\n').slice(1);
  const end = body.findIndex((l) => /^#{1,3} /.test(l));
  return new Map([...(end < 0 ? body : body.slice(0, end)).join('\n').matchAll(/^- (AC-\d+) (.+)$/gm)].map((m) => [key(m[1]), m[2].trim()]));
}

// e2e/*.spec.ts の test・test.describe の名前と、そこに書いた受け入れ条件の番号（「AC-a〜AC-b」は間をすべて含める）
export function testTitles(dir = path.join(ROOT, 'e2e')) {
  const out = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.spec.ts')).sort()) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const m of src.matchAll(/\btest(\.describe)?(?:\.(?:only|serial))?\(\s*(['"`])((?:\\.|(?!\2).)*?)\2/g)) {
      const title = m[3].replace(/\\(.)/g, '$1'); // 名前の中の \' などを戻す
      const codes = new Set((title.match(/\bAC-\d+\b/g) ?? []).map(key));
      for (const r of title.matchAll(/AC-(\d+)〜AC-(\d+)/g)) for (let i = Number(r[1]); i <= Number(r[2]); i++) codes.add(`AC-${i}`);
      out.push({ file: f, kind: f.replace(/\.spec\.ts$/, ''), title, codes: [...codes], group: !!m[1] }); // group: test.describe（中のテストすべてに当たる）
    }
  }
  return out;
}

// テストのない受け入れ条件（自動テストの外で確かめるものを除く）
export function untested(acs = prdAcceptance(), tests = testTitles(), outside = outsideTests()) {
  const covered = new Set(tests.flatMap((t) => t.codes));
  return acs.map((a) => a.code).filter((c) => !covered.has(key(c)) && !outside.has(key(c)));
}

// JUnit XML の <testcase> の名前・ファイル・状態（通過・失敗・未実施）
export function junitCases(xml = read('test-results/junit.xml')) {
  const unescape = (t) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  const attr = (a, n) => unescape(new RegExp(`\\b${n}="([^"]*)"`).exec(a)?.[1] ?? '');
  return [...xml.matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)].map((m) => ({
    name: attr(m[1], 'name'), file: attr(m[1], 'classname'),
    status: /<(failure|error)\b/.test(m[2] ?? '') ? '失敗' : /<skipped\b/.test(m[2] ?? '') ? '未実施' : '通過',
  }));
}

// 1 つのテスト（describe ならその中のすべて）の状態。結果がなければ未実施
function statusOf(t, cases) {
  const mine = cases.filter((c) => c.file.endsWith(t.file) && c.name.includes(t.title));
  if (!mine.length) return '未実施';
  if (mine.some((c) => c.status === '失敗')) return '失敗';
  return mine.every((c) => c.status === '通過') ? '通過' : '未実施';
}

const STATUSES = ['通過', '失敗', '未実施', 'テストなし'];
export function buildTable({ acs = prdAcceptance(), tests = testTitles(), outside = outsideTests(), cases = junitCases() } = {}) {
  const cell = (t) => t.replace(/\|/g, '\\|');
  const rows = acs.map((a) => {
    const mine = tests.filter((t) => t.codes.includes(key(a.code)));
    const out = outside.get(key(a.code));
    const states = mine.map((t) => statusOf(t, cases));
    const status = !mine.length ? (out ? '未実施' : 'テストなし') : states.includes('失敗') ? '失敗' : states.every((s) => s === '通過') ? '通過' : '未実施';
    return { ...a, status,
      names: mine.length ? mine.map((t) => cell(t.title)).join('<br>') : out ? `（自動テストの外）${cell(out)}` : '—',
      kinds: mine.length ? [...new Set(mine.map((t) => t.kind))].join('・') : out ? 'テストの外' : '—' };
  });
  const count = (s) => rows.filter((r) => r.status === s).length;
  const loose = tests.filter((t) => !t.codes.length && !t.group); // 番号のない describe は、まとまりの名前なので出さない
  const lines = [
    '# トレーサビリティマトリクス（ファクトリー）',
    '',
    `受け入れ条件 ${rows.length} 件: ${STATUSES.map((s) => `${s} ${count(s)}`).join('・')}${cases.length ? '' : '（test-results/junit.xml がないので、テストの結果はすべて未実施）'}`,
    '',
    '| 要件 ID | AC | テスト名 | 種別 | 状態 |',
    '|---|---|---|---|---|',
    ...rows.map((r) => `| ${r.requirements.join('・') || '—'} | ${r.code} | ${r.names} | ${r.kinds} | ${r.status} |`),
    '',
    '## どの受け入れ条件とも結び付かないテスト',
    '',
    ...(loose.length ? ['| テスト名 | 種別 | 状態 |', '|---|---|---|', ...loose.map((t) => `| ${cell(t.title)} | ${t.kind} | ${statusOf(t, cases)} |`)] : ['なし']),
    '',
  ];
  return { rows, text: lines.join('\n') };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { rows, text } = buildTable();
  fs.mkdirSync(path.join(ROOT, 'test-results'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'test-results/traceability.md'), text);
  console.log(text.split('\n')[2]);
  console.log(`test-results/traceability.md に ${rows.length} 行を書きました`);
}
