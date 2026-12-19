import * as ws from '../../workspace.js';
import { dataAsText, draftAsText } from '../../files.js';
import type { AiProject, AiTask } from '../types.js';

// 作ったアプリの決まり（B-026）。プレビューは app/ だけを入れたコンテナで `npm ci && npm start` を動かし、テストは `npm test` で流す
const APP_RULES = [
  '\n# 作ったアプリの決まり（守らないとプレビューが起動しない）',
  '- アプリのファイルは、すべて app/ の下に置く（app/package.json を必ず作る。app/package-lock.json は手で書かず、npm install で作る）',
  '- 依存関係は、組み合わせて動く版にそろえる（例: tailwindcss と @tailwindcss/vite は同じ版）。作り終えたら app/ で `npm install` と `npm test` を流し、通るまで直す。ファクトリーもコンテナで起動して確かめ、起動しなければログを渡して直させる',
  '- `npm start` で、環境変数 PORT の番号（なければ 3000）で、0.0.0.0 で待ち受ける。画面と API を同じ番号で出す',
  '- 画面と API は、環境変数 BASE_PATH のパス（例: /factory/preview/p8。なければ空）の下で出す。サーバーは BASE_PATH から始まるパスで受け、BASE_PATH だけのときは BASE_PATH/ に移す。画面からは、API・画像・CSS・JavaScript を相対パス（`api/items`・`./app.js`）で呼び、`/api` のような / から始まるパスを使わない（社内の共有の入口の下で、パスを付けて動かすため。B-056）',
  '- クッキーを使うときは、Path を BASE_PATH/ にする',
  '- `npm test` で受け入れ条件のテストを流す（Playwright を使うときは、ブラウザはコンテナに入っているものを使う）',
  '- 動かしているあいだに書くデータは app/data/ に置く。初めに入れる業務データは、app/ の下に写して使う（app/ の外は読めない）',
  '- node_modules と app/data/ は履歴に入れない（.gitignore に書いてある）',
].join('\n');

// 手順書のスキル（planning-interview・create-prototype・要件定義書と設計書のテンプレート・実装・レビュー・テスト・リリース）を移したプロンプト
const INSTRUCTIONS: Record<AiTask['kind'], string> = {
  estimate: 'アプリ原案と業務データを読み、分かること・分からないこと・資料どうしの食い違いを洗い出す。分からない項目の数を unknowns に入れた JSON を返す。',
  questions: 'プロトタイプ企画書の章立てで足りない情報を、業務担当者に聞く質問にする。カテゴリーは「業務の流れ」「業務ルール」「初版の範囲」「使う人と場面」。questions の JSON を返す。',
  planningDocs: '答えから、docs/プロトタイプ_企画書（アプリ名）.md の初期版と docs/プロトタイプ_インタビュー記録.md を書く。業務と機能のそれぞれの初版の範囲も書く。',
  prototype: '企画書と選んだデザインシステムから、docs/プロトタイプ_画面イメージ/index.html の 1 ファイルでプロトタイプを作る（直す）。決まったことを企画書に、理由をインタビュー記録に書き足す。',
  specsQuestions: '要件定義書・設計書のテンプレートに流し込むのに足りない業務の判断だけを、10 問までの questions の JSON で返す。',
  specs: '企画書・プロトタイプ・業務データ・インタビュー記録・質疑の記録をテンプレートに流し込み、CLAUDE.md と docs/ の 8 つのドキュメントを作る。確かめる 4 つの内容のサマリを items の JSON で返す。',
  proposal: '指定の節を、業務担当者の頼みに合わせて直す箇所を、場所・Before・After の changes の JSON で返す。ファイルは直さない。',
  sectionFix: '指定の節を、業務担当者の頼みに合わせて直した全文を full の JSON で返す。',
  plan: '要件定義書・設計書から実装計画を立て、docs/実装計画.md に書く。作る機能・作らないもの・未決事項の扱いの 3 つのサマリを items の JSON で返す。',
  build: '実装計画と要件定義書・設計書のとおりに、アプリを作る（直す）。受け入れ条件のテストも作る。' + APP_RULES,
  // B-039 公開中のアプリはファクトリーと同じオリジンで社内の誰でも開くので、ファクトリーの API を呼んでいないかを確かめる（docs/security.md 7.1.）
  review: 'コードのレビューとセキュリティのレビューをし、指摘を findings の JSON で返す（番号は SR-n・CR-n）。作ったアプリが、自分の BASE_PATH の外（ファクトリーの /factory/api など）を呼んでいないかも、セキュリティの観点で確かめる。',
  test: '選んだテストを作って流し、通らなかったものを findings の JSON で返す（受け入れ条件は AC-n で isAcceptance を true）。',
  fix: '対処が「修正」の指摘を直し、受け入れテストを流し直す。まだ通らない受け入れ条件の番号を failing の JSON で返す。',
  improvePlan: 'バックログの 1 件について、要件定義書・設計書を先に直す計画を planFull の JSON で返す。',
};


// 結果の JSON の形。AI にはこの形のとおりに返すよう指示する（ai/normalize.ts で確かめる）
const Q = '{"questions":[{"category":"業務の流れ|業務ルール|初版の範囲|使う人と場面","text":"質問の文","options":["選択肢1","選択肢2","選択肢3"]}]}';
const ITEMS = '{"items":[{"title":"見出し","path":"docs/PRD.md","heading":"## 1.5. 業務ルール（ガードレール）","summary":"平易な言葉で短くまとめた文","points":["確かめる点"]}]}';
const FINDINGS = '{"findings":[{"code":"CR-1","text":"指摘","why":"理由","isAcceptance":false}]}';
const SHAPE: Partial<Record<AiTask['kind'], string>> = {
  estimate: '{"unknowns":7}',
  questions: Q,
  specsQuestions: Q,
  specs: `${ITEMS}（items は「業務ルール」「機能要件」「受け入れ条件」「未決事項・【推測】」の 4 つ。heading は docs/PRD.md の実際の見出しの行そのまま）`,
  plan: `${ITEMS}（items は「作る機能」「作らないもの」「未決事項の扱い」の 3 つ。path は docs/実装計画.md、heading はその実際の見出しの行そのまま）`,
  proposal: '{"changes":[{"where":"場所","before":"直す前","after":"直した後"}],"full":"直した後の節の全文"}',
  sectionFix: '{"full":"直した後の節の全文"}',
  review: FINDINGS,
  test: '{"findings":[{"code":"AC-1","text":"通らなかったこと","why":"理由","isAcceptance":true}]}',
  fix: '{"failing":["AC-1"]}',
  improvePlan: '{"planFull":"計画の全文（Markdown）"}',
};

// 業務データとアプリ原案の中身も、そのまま渡す（BR-24。管理画面で設定した AI サービスにだけ送る）
export async function buildPrompt(project: AiProject, task: AiTask): Promise<string> {
  const parts = [`# 指示\n${INSTRUCTIONS[task.kind]}`, `# プロジェクト\nプロジェクト名: ${project.folder}\nアプリ名: ${project.appName}`];
  for (const f of ws.list(project.id, 'docs/アプリ原案')) {
    const buf = ws.readBuffer(project.id, `docs/アプリ原案/${f}`);
    if (buf) parts.push(`# アプリ原案 ${f}\n${await draftAsText(f, buf).catch(() => '')}`);
  }
  for (const f of ws.list(project.id, 'data/業務データ')) {
    const buf = ws.readBuffer(project.id, `data/業務データ/${f}`);
    if (buf) parts.push(`# 業務データ ${f}\n${await dataAsText(f, buf).catch(() => '')}`);
  }
  parts.push(`# タスク\n${JSON.stringify(task)}`);
  const shape = SHAPE[task.kind];
  parts.push(`# 結果の形\n${shape ? `最後に、次の形の JSON を 1 つだけ、コードブロックで返す。キーの名前と型を変えない。\n${shape}` : '最後に {} を返す。'}`);
  return parts.join('\n\n');
}
