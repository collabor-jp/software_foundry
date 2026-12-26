import { fakeDelayMs } from '../config.js';
import * as ws from '../workspace.js';
import type { AiConn, AiOutput, AiProject, AiRunner, AiTask, Progress, QuestionDraft } from './types.js';

// テスト用の偽の AI。決まった応答を返し、届いた問い合わせを記録する（docs/implementation.md 5.5.）
export interface FakeOptions { unknowns: number; specsQuestions: number; failingAfterFix: number; fail: string | null; omit: string | null; dropCategory: boolean; brokenBuilds: number; delayMs: number; reviewLeft: string[]; noCaseLists: number; notInXml: string[]; extraXml: string[]; connFail: boolean; appTestDelayMs: number; brokenByFix: string[]; skippedInXml: string[]; } // skippedInXml: 作ったアプリのテストで飛ばす番号（AC-210。B-071）。brokenByFix: テストの結果の修正で、前は通っていたのに通らなくなる番号（AC-209。B-070）。connFail: 接続の確かめを失敗させる（AC-76・AC-77。B-143 で保存だけする口をなくしたため）。appTestDelayMs: 作ったアプリのテストを遅くする（AC-208。B-119）
// notInXml: アプリの作成で、一覧には書くが XML には出さない番号（B-121）。extraXml: XML にだけ出すテストの名前（一覧と XML の食い違い。AC-177）
// reviewLeft: もう一度のレビュー（BR-41）で返す指摘の番号。前の回の指摘と番号の 0 の付け方が違っても、内容は前の回のものを使う（AC-169・AC-170）
// dropCategory: 本物の AI のように category のない質問を返す（AI の結果の確かめのテスト）
// brokenBuilds: 次の N 回の build で、起動しないアプリを作る（AC-82）
// noCaseLists: 次の N 回の build で、テストケースの一覧を書かない（AC-183。B-121）
// omit: この処理では、結果の項目を何も返さない（AC-99。本物の AI が項目を欠かしたときに、補わずに失敗にすることを確かめる）。fix では、npm test が JUnit XML を出さないアプリにする（AC-146）
export const fakeOptions: FakeOptions = { unknowns: 7, specsQuestions: 0, failingAfterFix: 0, fail: null, omit: null, dropCategory: false, brokenBuilds: 0, delayMs: 0, reviewLeft: [], noCaseLists: 0, notInXml: [], extraXml: [], connFail: false, appTestDelayMs: 0, brokenByFix: [], skippedInXml: [] };
export const fakeCalls: { kind: string; provider: string; endpoint: string; model: string; apiVersion: string; prompt: string; staged?: string[] }[] = []; // staged: 6. のレビューで AI に見えた変更（B-092）

const DS_NAME: Record<string, string> = { apple: 'Human Interface Guidelines', material: 'Material Design', digital: 'デジタル庁 Design System', spindle: 'Spindle' };
const QBANK = [
  { category: '業務の流れ', text: '貸し出しの期限を過ぎたとき、誰に知らせますか？', options: ['借りた人', '総務課の担当者', '両方'] },
  { category: '初版の範囲', text: '備品の「廃棄」を初版に入れますか？', options: ['初版に入れる', '10→100 のバックログ', '作らない'] },
  { category: '業務ルール', text: '在庫がいくつを下回ったら知らせますか？', options: ['1 個', '3 個', 'カテゴリごとに決める'] },
  { category: '業務ルール', text: '貸し出しの期間は、標準で何日にしますか？', options: ['7 日', '14 日', '備品ごとに決める'] },
  { category: '業務ルール', text: '同じ人が同時に借りられる数に上限はありますか？', options: ['上限なし', '3 個まで', 'カテゴリごとに決める'] },
  { category: '業務の流れ', text: '保管場所を移したとき、記録を残しますか？', options: ['残す', '残さない', '10→100 のバックログ'] },
  { category: '使う人と場面', text: 'このアプリを使う人は何人くらいですか？', options: ['1〜2 人', '3〜10 人', '10 人より多い'] },
];
const refined = (q: QuestionDraft, direction: string | undefined): QuestionDraft => (direction ? { ...q, text: `（${direction.slice(0, 20)}）${q.text}` } : q);

// delayMs: テストで処理中のモーダルを確かめるため、1 回の待ちを長くする（B-031）
const wait = () => new Promise((r) => setTimeout(r, fakeOptions.delayMs || fakeDelayMs()));

function proto(p: AiProject, ds: string, version: number, note: string): string {
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${p.appName} プロトタイプ</title></head>
<body style="font-family:sans-serif;margin:24px"><h1>${p.appName}</h1><p>デザインシステム: ${DS_NAME[ds] ?? ds}・版 ${version}</p>
<table border="1" cellpadding="6"><thead><tr><th>備品名</th><th>借りた人</th><th>返却予定日</th></tr></thead>
<tbody><tr><td>ノート PC 01</td><td>佐藤 美咲</td><td>2026-12-24</td></tr></tbody></table><p>${note}</p></body></html>\n`;
}

// 作ったアプリ：AI への指示の決まり（app/ に置き、npm start で PORT の番号で、BASE_PATH の下で待ち受ける）どおりの、依存関係のない小さな Node.js のアプリ
const SERVER = `const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };
const base = (process.env.BASE_PATH || '').replace(/[/]$/, '');
http.createServer((req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);
  if (url === base) { res.writeHead(301, { location: base + '/' }); res.end(); return; }
  if (!url.startsWith(base + '/')) { res.writeHead(404); res.end('not found'); return; }
  const rel = url.slice(base.length);
  // AC-123 のテストのために、ソフトウェアファウンドリに効く見出しを返し、届いたクッキーを返す（中継で外れることを確かめる）
  if (rel === '/echo') {
    res.writeHead(200, { 'content-type': 'text/plain', 'service-worker-allowed': '/', 'clear-site-data': '"cookies"',
      'set-cookie': ['inner=1; Path=' + base + '/', 'outer=1; Path=/', 'nopath=1'] });
    res.end(req.headers.cookie || '');
    return;
  }
  // AC-124 のテストのために、data/ に数を書いて返す（公開中のアプリでは、版をまたいで残る）
  if (rel === '/count') {
    const dir = path.join(__dirname, 'data');
    fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, 'count.txt');
    const n = (fs.existsSync(f) ? Number(fs.readFileSync(f, 'utf8')) : 0) + 1;
    fs.writeFileSync(f, String(n));
    console.error('count ' + n); // AC-137・AC-138 のテストのために、標準エラーにも出す
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end(String(n));
    return;
  }
  const file = path.join(__dirname, 'public', rel.endsWith('/') ? rel + 'index.html' : rel);
  if (!file.startsWith(path.join(__dirname, 'public')) || !fs.existsSync(file)) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}).listen(Number(process.env.PORT || 3000), '0.0.0.0', () => console.log('listening on ' + (process.env.PORT || 3000)));
`;
function writeApp(p: AiProject, note: string, broken: boolean): void {
  // 起動しないアプリは、本物でよくある、ビルドの誤りで npm start が止まるもの
  const start = broken ? 'node -e "console.error(\'error during build: Cannot convert undefined or null to object\'); process.exit(1)"' : 'node server.js';
  ws.write(p.id, 'app/package.json', `${JSON.stringify({ name: 'app', private: true, scripts: { start, test: 'node -e ""' } }, null, 2)}\n`);
  ws.write(p.id, 'app/server.js', SERVER);
  ws.write(p.id, 'app/public/index.html', `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${p.appName}</title></head>
<body style="font-family:sans-serif;margin:24px"><h1>${p.appName}</h1><p>作ったアプリのプレビュー</p><p id="note">${note}</p></body></html>\n`);
}

// BR-37 作ったアプリの npm test が、JUnit XML を app/test-results/ に書く。failing の番号のケースは通らない。cases にない受け入れ条件はテストがない
function writeTests(p: AiProject, cases: string[], failing: string[]): void {
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const body = cases.map((c) => `<testcase name="${esc(c)}">${failing.some((f) => c.startsWith(f)) ? `<failure message="${esc(`${c.split(' ')[0]} が通りませんでした`)}">expected true</failure>` : fakeOptions.skippedInXml.includes(c.split(' ')[0]) ? '<skipped/>' : ''}</testcase>`).join('');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites><testsuite name="app" tests="${cases.length}">${body}</testsuite></testsuites>\n`;
  const sleep = fakeOptions.appTestDelayMs ? `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${fakeOptions.appTestDelayMs});\n` : '';
  ws.write(p.id, 'app/test.js', `${sleep}const fs = require('node:fs');\nfs.mkdirSync('test-results', { recursive: true });\nfs.writeFileSync('test-results/junit.xml', ${JSON.stringify(xml)});\nprocess.exit(${failing.length ? 1 : 0});\n`);
  setTestScript(p, 'node test.js');
}
function setTestScript(p: AiProject, test: string): void {
  const pkg = JSON.parse(ws.read(p.id, 'app/package.json') || '{"name":"app","private":true,"scripts":{}}') as { scripts: Record<string, string> };
  pkg.scripts.test = test;
  ws.write(p.id, 'app/package.json', `${JSON.stringify(pkg, null, 2)}\n`);
}
// BR-38 テストケースの一覧（docs/テストケース.json。B-090）
function writeCaseList(p: AiProject, cases: string[]): void {
  const list = cases.map((c) => { const code = c.split(' ')[0]; return { code, kind: code.startsWith('AC-') ? 'acceptance' : 'smoke', text: c.slice(code.length + 1) }; });
  ws.write(p.id, 'docs/テストケース.json', `${JSON.stringify(list, null, 2)}\n`);
}
// 偽の AI の作業場所の PRD（specsDocs）の受け入れ条件 AC-01〜AC-03 に合わせたテストケース
const CASES = { 'AC-01': 'AC-01 貸出中の備品は貸し出せない', 'AC-02': 'AC-02 期限を過ぎた貸し出しが一覧に出る', 'AC-03': 'AC-03 誤りのある Excel は取り込まない' };
// BR-38 スモークテストは、作業場所の docs/implementation.md のテスト項目の表のとおり。表がなければ考えて作る（B-102）
function smokeCases(p: AiProject): string[] {
  const rows = [...ws.read(p.id, 'docs/implementation.md').matchAll(/^\| (ST-\d+) \| (.+?) \|$/gm)].map((m) => `${m[1]} ${m[2].trim()}`);
  return rows.length ? rows : ['ST-1 画面が開く'];
}

// 本物の AI のように、書くファイルごとに「編集しています」を出す（B-053 ファイルの行を進める）
async function specsDocs(p: AiProject, progress: Progress): Promise<void> {
  // 書き終えたら知らせ（B-115 その行を ✓ にする）、次のファイルまで少し待つ
  const write = async (f: string, body: string) => { await progress.activity(`編集しています: ${f}`); await wait(); ws.write(p.id, f, body); await progress.edited(f); await wait(); };
  const prd = `# PRD（プロダクト要求仕様書）\n\n## 1.1. 背景と課題\n\n${p.appName}の背景。\n\n## 1.2. 目的\n\n${p.appName}で業務を楽にする。\n\n## 1.3. 成功の指標\n\n- 貸し出しの記録にかかる時間を半分にする\n\n## 1.4. 想定ユーザと利用場面\n\n- 総務の担当者が、窓口で備品を貸し出す\n${p.features.length ? `\n## 1.4.1. 汎用的な機能\n\n${p.features.map((f) => `- ${f}`).join('\n')}\n` : ''}\n## 1.5. 業務ルール（ガードレール）\n\n| ID | ルール | 受け入れ条件 |\n|---|---|---|\n| BR-01 | 貸出中の備品は、ほかの人に貸し出せない | 関連：AC-01 |\n| BR-02 | 返却日は、貸出日より前にできない | — |\n| BR-03 | 在庫の数は 0 より少なくならない | — |\n\n## 1.6. 機能要件\n\n| ID | 機能 | 受け入れ条件 |\n|---|---|---|\n| FR-01 | 備品を貸し出す | **AC-01** 貸出中の備品を選ぶと「貸出中です」と出て、貸し出せない |\n| FR-02 | 返却を受ける | — |\n| FR-03 | 期限を過ぎた貸し出しを一覧する | **AC-02** 返却予定日を過ぎると、期限を過ぎた貸し出しの一覧に出る |\n| FR-04 | Excel を取り込む | **AC-03** Excel の取り込みで 1 件でも誤りがあれば、何も取り込まない |\n\n## 1.8. 受け入れ条件（完成の条件）\n\n- AC-01 貸出中の備品を選ぶと「貸出中です」と出て、貸し出せない\n- AC-02 返却予定日を過ぎると、期限を過ぎた貸し出しの一覧に出る\n- AC-03 Excel の取り込みで 1 件でも誤りがあれば、何も取り込まない\n\n## 1.10. 未決事項\n\n- 返却予定日の初期値は、貸出日の 14 日後【推測】\n- 備品の廃棄は 10→100 のバックログ\n`;
  await write('CLAUDE.md', `# 1. プロジェクト概要\n\n${p.appName}を作る。\n`);
  await write('docs/PRD.md', prd);
  await write('docs/design-data-model.md', `# データモデル設計書\n\n## 1. データの全体像\n\n${p.appName}は、備品と貸し出しの 2 つの表を持つ。\n\n## 2. 項目の定義\n\n### 2.1. 備品\n\n| 項目 | 型 |\n|---|---|\n| 備品の番号 | 文字列 |\n\n### 2.2. 貸し出し\n\n| 項目 | 型 |\n|---|---|\n| 貸出日 | 日付 |\n`);
  for (const f of ['design-features', 'design-architecture', 'coding-conventions', 'security']) {
    await write(`docs/${f}.md`, `# ${f}\n\n${p.appName}の${f}。\n`);
  }
  await write('docs/implementation.md', `# implementation\n\n${p.appName}の implementation。\n\n## 5.5. テストの方針\n\n- テストは Playwright で書く\n\n### スモークテスト\n\n| 番号 | 確かめること |\n|---|---|\n| ST-1 | 画面が開く |\n`);
  await write('docs/backlog.md', '# バックログ\n\n## 機能の拡張\n\n- **B-001** 備品の写真を登録する — 未着手\n- **B-002** 備品の廃棄 — 未着手\n- **B-003** 貸出の期限を延長する — 未着手\n\n## 要件の確認\n\n- **B-004** 返却予定日の初期値を確かめる — 未着手\n');
}

function edit(section: string, ask: string): string {
  const lines = section.split('\n');
  const idx = Math.max(lines.findIndex((l, i) => i > 0 && l.trim() !== ''), 1);
  lines.splice(idx + 1, 0, `- ${ask}（業務担当者の頼みで直した）`);
  return lines.join('\n');
}

export const FAKE_DEPLOYMENTS = ['claude-fake-dep-a', 'claude-fake-dep-b'];
export const FAKE_MODELS = ['claude-fable-5-2', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5'];

export const fake: AiRunner = {
  async test(setting: AiConn, apiKey: string) {
    if (!apiKey || apiKey.startsWith('bad') || fakeOptions.connFail) return { ok: false, message: 'API キーが正しくありません' };
    // B-170 Microsoft Foundry はデプロイ名の一覧も返す。エンドポイントのホストが nolist で始まるときは、一覧を取れないゲートウェイのふりをして、入れたデプロイ名を使う
    if (setting.provider === 'foundry') {
      const names = /^https:\/\/nolist/.test(setting.endpoint ?? '') ? setting.models : FAKE_DEPLOYMENTS;
      if (!names?.length) return { ok: false, message: 'デプロイの一覧を取れませんでした（HTTP 404）。デプロイ名を入れてください' };
      return { ok: true, message: 'Microsoft Foundry に接続できました', models: names, model: setting.model || names[0] };
    }
    // B-087 Anthropic は使えるモデルの一覧も返す（本物は Models API から取る）
    return { ok: true, message: 'Anthropic に接続できました', models: FAKE_MODELS, model: setting.model || FAKE_MODELS[0] }; // B-172 モデルがまだなければ先頭で確かめる
  },

  async run(setting, _apiKey, p, task: AiTask, prompt, progress): Promise<AiOutput> {
    fakeCalls.push({ kind: task.kind, provider: setting.provider, endpoint: setting.endpoint ?? '', model: setting.model, apiVersion: setting.apiVersion ?? '', prompt, ...(task.kind === 'review' && task.kinds ? { staged: ws.stagedFiles(p.id) } : {}) });
    // 本物の AI のように道具を 3 回使う（FR-101。1 回ごとに処理数を 1 つ数える）
    for (const a of ['読んでいます: docs/PRD.md', '探しています: **/*.ts', '編集しています: app/server.js']) { await progress.activity(a); await wait(); }
    await progress.edited('app/server.js');
    if (fakeOptions.fail === task.kind) throw new Error('偽の AI が失敗を返しました');
    if (fakeOptions.omit === task.kind) {
      if (task.kind === 'fix') setTestScript(p, 'node -e ""');
      return {};
    }
    switch (task.kind) {
      // B-177 置いたファイルごとの分析結果（本物の AI はファイルを読んで要約する）
      case 'estimate': return { unknowns: fakeOptions.unknowns, files: [...ws.list(p.id, 'docs/アプリ原案'), ...ws.list(p.id, 'data/業務データ')].map((name) => ({ name, summary: `${name} は、${p.appName}の業務の資料と読み取りました。` })) };
      // B-004 質問の更新では、作り直したと分かるように、質問の趣旨を頭に付ける
      case 'questions': return { questions: Array.from({ length: task.count }, (_, i) => refined(QBANK[i % QBANK.length], task.direction)) };
      case 'planningDocs': {
        ws.write(p.id, `docs/プロトタイプ_企画書（${p.appName}）.md`, `# プロトタイプ_企画書（${p.appName}）\n\n## 1. 目的\n\n${p.appName}で業務を楽にする。\n\n## 7. 初版の範囲\n\n${task.answers.map((a) => `- ${a.q}: ${a.a}`).join('\n')}\n`);
        ws.write(p.id, 'docs/プロトタイプ_インタビュー記録.md', `# プロトタイプ_インタビュー記録\n\n| 質問 | 答え |\n|---|---|\n${task.answers.map((a) => `| ${a.q} | ${a.a} |`).join('\n')}\n`);
        return {};
      }
      case 'prototype': {
        const note = task.fix ? `直したこと: ${task.fix}` : '最初の版';
        ws.write(p.id, 'docs/プロトタイプ_画面イメージ/index.html', proto(p, task.designSystem, task.version, note));
        if (task.fix) {
          const plan = `docs/プロトタイプ_企画書（${p.appName}）.md`;
          ws.write(p.id, plan, `${ws.read(p.id, plan)}\n- 決まったこと（版 ${task.version}）: ${task.fix}\n`);
          const log = 'docs/プロトタイプ_インタビュー記録.md';
          ws.write(p.id, log, `${ws.read(p.id, log)}| （修正の依頼）${task.fix} | 依頼のとおりにする |\n`);
        }
        return {};
      }
      case 'specsQuestions':
        if (task.direction) return { questions: Array.from({ length: task.count ?? 0 }, (_, i) => refined(QBANK[i % QBANK.length], task.direction)) };
        // B-183 本物の AI は、言っても「未決」やフェーズに当たる選択肢を入れることがあるので、偽の AI も入れて、捨てられることを確かめる（AC-254）
        return { questions: QBANK.slice(0, Math.min(fakeOptions.specsQuestions, 10)).map((q) => ({ ...q, options: [...q.options, '未決のまま進める', '10→100 のバックログに回す'] })).map((q) => (fakeOptions.dropCategory ? { text: q.text, options: q.options } : { ...q, category: '業務ルール' })) as QuestionDraft[] };
      case 'specs': {
        await specsDocs(p, progress);
        return {}; // B-184 タブはソフトウェアファウンドリがファイルの見出しから作る
      }
      case 'proposal': {
        const after = edit(task.section, task.ask);
        const before = task.section.split('\n').find((l, i) => i > 0 && l.trim() !== '') ?? '';
        return { changes: [{ where: task.title, before, after: after.split('\n').slice(1).filter((l) => l.trim() !== '').slice(0, 3).join('\n') }], full: after };
      }
      case 'sectionFix': return { full: edit(task.section, task.ask) };
      case 'plan': {
        ws.write(p.id, 'docs/実装計画.md', '# 実装計画\n\n## 作る機能\n\n1. 作るファイルと順番: データの取り込み → 一覧の画面 → 貸し出し・返却 → 期限を過ぎた貸し出し\n2. 機能要件ごとの画面・API・テスト\n\n## 作らないもの\n\n- B-001 備品の写真を登録する\n- B-002 備品の廃棄\n\n## 未決事項の扱い\n\n1. 【推測】と未決事項は、書いてあるとおりに作る\n');
        return { items: [
          { title: '作る機能', path: 'docs/実装計画.md', heading: '## 作る機能' },
          { title: '作らないもの', path: 'docs/実装計画.md', heading: '## 作らないもの' },
          { title: '未決事項の扱い', path: 'docs/実装計画.md', heading: '## 未決事項の扱い' },
        ] };
      }
      case 'build': {
        const broken = fakeOptions.brokenBuilds > 0;
        if (broken) fakeOptions.brokenBuilds--;
        writeApp(p, task.note.split('\n')[0], broken);
        // B-121 テストとテストケースの一覧もここで作る。AC-01 とスモークテスト ST-1 が通らず、AC-03 はテストがない（AC-144）
        const cases = [CASES['AC-01'], CASES['AC-02'], ...smokeCases(p)];
        writeTests(p, [...cases.filter((c) => !fakeOptions.notInXml.includes(c.split(' ')[0])), ...fakeOptions.extraXml], ['AC-01', 'ST-1 ']);
        if (fakeOptions.noCaseLists > 0) fakeOptions.noCaseLists--; else writeCaseList(p, cases);
        return {};
      }
      case 'review': {
        if (task.previous) {
          const same = (a: string, b: string) => a.replace(/-0*(\d+)$/, '-$1') === b.replace(/-0*(\d+)$/, '-$1');
          return { findings: fakeOptions.reviewLeft.map((code) => ({ code, text: task.previous!.find((f) => same(f.code, code))?.text ?? '新しく見つかった指摘', why: '直っていない', isAcceptance: false })) };
        }
        return { findings: [
        { code: 'SR-1', text: '取り込むファイルの大きさに上限がない', why: 'データが壊れるおそれ', isAcceptance: false },
        { code: 'CR-2', text: '同じ日付の計算が 2 か所にある', why: '動きは正しい', isAcceptance: false },
        { code: 'CR-5', text: '一覧を担当者で並べ替えたい', why: 'PRD の範囲の外', isAcceptance: false },
      ].filter((f) => !task.kinds || task.kinds.includes(f.code.startsWith('SR') ? 'security' : 'code')) }; // B-092 選んだ対象の指摘だけ
      }
      case 'fix': {
        const acc = task.findings.filter((f) => f.isAcceptance).map((f) => f.code);
        ws.write(p.id, 'app/fixes.md', task.findings.map((f) => `- ${f.code} ${f.text}`).join('\n') + '\n');
        if (task.scope === 'review') return {};
        // 受け入れ条件のうち failingAfterFix 件は、直しても通らないまま（BR-13）。brokenByFix の番号は、直したことで通らなくなる（B-070）。ほかはテストを作って通す
        const all = [...Object.values(CASES), ...smokeCases(p)];
        writeTests(p, all, [...acc.slice(0, fakeOptions.failingAfterFix), ...fakeOptions.brokenByFix]);
        writeCaseList(p, all);
        return {};
      }
      case 'improvePlan': {
        const base = `${task.backlogNo} の計画（全文）\n1. 先に直す文書: docs/PRD.md の機能要件と受け入れ条件\n2. 足す受け入れ条件: 1 件（${task.text}）\n3. 直す画面と API: 該当する画面`;
        return { planFull: task.fix ? `${base}\n4. ${task.fix}（業務担当者の頼みで直した）` : base };
      }
    }
  },
};
