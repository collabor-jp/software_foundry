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

// EARS の型（docs/PRD.md 1.8.。B-190）
export const EARS_TYPES = ['普遍', 'イベント駆動', '状態駆動', '望まない振る舞い', 'オプション'];

// 受け入れ条件の文（**AC-NN** の後から、次の **AC- か表のセルの終わりまで）と、頭の〔型〕
const AC_TEXT = /\*\*(?<code>AC-\d+)\*\*\s*(?<body>(?:(?!\*\*AC-).)*)/gu;
const AC_TYPE = /^〔(?<type>[^〕]*)〕\s*/u;
function acTexts(prd) {
  const cells = prd.split('\n').filter((line) => line.trim().startsWith('|')).flatMap((line) => line.split('|'));
  const matches = [];
  for (const cellText of cells) {
    matches.push(...cellText.matchAll(AC_TEXT));
  }
  return new Map(matches.map((found) => {
    const typed = AC_TYPE.exec(found.groups.body);
    const body = found.groups.body.slice(typed ? typed[0].length : 0).trim().replace(/。$/u, '');
    return [key(found.groups.code), { type: typed ? typed.groups.type : '', text: body }];
  }));
}

// 型のない・知らない型の受け入れ条件
export function earsProblems(prd = read('docs/PRD.md')) {
  return [...acTexts(prd)].filter(([, ac]) => !ac.type || ac.type.split('・').some((type) => !EARS_TYPES.includes(type)))
    .map(([code, ac]) => `${code}: 受け入れ条件の型が〔${EARS_TYPES.join('・')}〕のどれでもない（いま「${ac.type || 'なし'}」）。docs/PRD.md「1.8.」の EARS 記法で書く`);
}

// 受け入れ条件の番号（PRD に出てくる順ではなく番号の順）と、置いた要件の行・「関連」の行の ID・型・文
export function prdAcceptance(prd = read('docs/PRD.md')) {
  const texts = acTexts(prd);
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
  return codes.map((code) => {
    const found = reqs.get(key(code)) ?? { own: [], related: [] };
    const ears = texts.get(key(code)) ?? { type: '', text: '' };
    return { code, requirements: [...found.own, ...found.related.filter((req) => !found.own.includes(req))], type: ears.type, text: ears.text };
  });
}

// 自動テストの外で確かめる受け入れ条件（docs/implementation.md の節の「- AC-NN 説明」）
export function outsideTests(impl = read('docs/implementation.md')) {
  const at = impl.indexOf('### 自動テストの外で確かめる受け入れ条件');
  if (at < 0) return new Map();
  const body = impl.slice(at).split('\n').slice(1);
  const end = body.findIndex((l) => /^#{1,3} /.test(l));
  return new Map([...(end < 0 ? body : body.slice(0, end)).join('\n').matchAll(/^- (AC-\d+) (.+)$/gm)].map((m) => [key(m[1]), m[2].trim()]));
}

// 種別: 画面（page・browser・context）を使うテストは E2E、使わないものは結合。describe は、次の describe までの中のテストで決める
const USES_PAGE = /\(\s*\{[^}]*\b(?:page|browser|context)\b/u;
const HEAD_CHARS = 200;
function kindOf(src, at, group) {
  const body = group ? src.slice(at).split(/\ntest\.describe\(/u)[0] : src.slice(at, at + HEAD_CHARS).split(/[=]>/u)[0];
  return USES_PAGE.test(body) ? 'E2E' : '結合';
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
      // group: test.describe（中のテストすべてに当たる）
      out.push({ file: f, kind: kindOf(src, m.index + m[0].length, Boolean(m[1])), title, codes: [...codes], group: Boolean(m[1]) });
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

// 受け入れ条件の状態。テストがなければ、自動テストの外なら未実施、そうでなければテストなし
function statusFor(mine, outside, cases) {
  if (mine.length === 0) {
    return outside ? '未実施' : 'テストなし';
  }
  const states = new Set(mine.map((item) => statusOf(item, cases)));
  if (states.has('失敗')) {
    return '失敗';
  }
  return states.size === 1 && states.has('通過') ? '通過' : '未実施';
}

// テスト ID と種別。自動テストの外は、手で確かめるものが手動（MT-NN）、それ以外が検査（CHK-NN）で、手順と期待結果を出す
const escapeCell = (text) => text.replaceAll('|', String.raw`\|`);
function testColumns(code, mine, outside) {
  if (mine.length > 0) {
    return { names: mine.map((item) => escapeCell(item.title)).join('<br>'), kinds: [...new Set(mine.map((item) => item.kind))].join('・') };
  }
  if (!outside) {
    return { names: '—', kinds: '—' };
  }
  const manual = outside.startsWith('手で確かめる');
  return { names: `${manual ? 'MT' : 'CHK'}-${num(code)} ${escapeCell(outside)}`, kinds: manual ? '手動' : '検査' };
}
export function buildTable({ acs = prdAcceptance(), tests = testTitles(), outside = outsideTests(), cases = junitCases() } = {}) {
  const cell = (t) => t.replace(/\|/g, '\\|');
  const rows = acs.map((ac) => {
    const mine = tests.filter((item) => item.codes.includes(key(ac.code)));
    const out = outside.get(key(ac.code));
    return { ...ac, status: statusFor(mine, out, cases), ...testColumns(ac.code, mine, out) };
  });
  const count = (s) => rows.filter((r) => r.status === s).length;
  const loose = tests.filter((t) => !t.codes.length && !t.group); // 番号のない describe は、まとまりの名前なので出さない
  const lines = [
    '# トレーサビリティマトリクス（ソフトウェアファウンドリ）',
    '',
    `受け入れ条件 ${rows.length} 件: ${STATUSES.map((s) => `${s} ${count(s)}`).join('・')}${cases.length ? '' : '（test-results/junit.xml がないので、テストの結果はすべて未実施）'}`,
    '',
    '| 要件 ID | AC | 型 | 要件（EARS 記法） | テスト ID | 種別 | 状態 |',
    '|---|---|---|---|---|---|---|',
    ...rows.map((row) => `| ${row.requirements.join('・') || '—'} | ${row.code} | ${row.type || '—'} | ${escapeCell(row.text) || '—'} | ${row.names} | ${row.kinds} | ${row.status} |`),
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
