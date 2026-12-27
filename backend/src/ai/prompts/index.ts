import { BASE_PATH } from '../../config.js';
import * as ws from '../../workspace.js';
import { dataAsText, draftAsText } from '../../files.js';
import { usesJson, type AiProject, type AiTask } from '../types.js';
import type { FileKind } from '../../../../shared/types.js';

// BR-38 テスト項目。4. で docs/implementation.md「テストの方針」に書かせ、業務担当者が 4. で直す。アプリの作成でこのとおりにテストを作る（B-102・B-121）
const SMOKE_HEADING = '### スモークテスト';
// BR-37 テストの結果は、ソフトウェアファウンドリが npm test を流して、この JUnit XML から決める（B-040）
const TEST_RESULTS = [
  '- `npm test` は、テストの結果を JUnit XML で app/test-results/ に出す（テストが通らなくても出す。ソフトウェアファウンドリはこの XML で通った・通らないを決める）',
  '- テストケースの名前は、受け入れテストは docs/PRD.md の受け入れ条件の番号（例: AC-01）、スモークテストは ST-1 のような番号で始める。docs/PRD.md の受け入れ条件には、すべてテストケースを作る（ないものは通らない扱いになる）',
  `- スモークテストは、docs/implementation.md「テストの方針」の「${SMOKE_HEADING}」の表（番号・確かめること）のとおりに、同じ番号と文で作る。表がなければ、画面が開くことなどを確かめるスモークテストを考えて作る（BR-38。B-102）`,
].join('\n');
// BR-38 テストケースの一覧。業務担当者が画面で読むので、確かめることは業務の言葉で書く（B-090）
const TEST_CASES = '- テストケースの一覧を docs/テストケース.json に、`[{"code":"AC-01","kind":"acceptance","text":"確かめること"},{"code":"ST-1","kind":"smoke","text":"確かめること"}]` の形で書く（テストのコードのテストケースと 1 対 1 にする。kind は受け入れテストが acceptance、スモークテストが smoke。text は業務担当者が読んで分かる文で、何を確かめるか）';

// 作ったアプリの決まり（B-026）。プレビューは app/ だけを入れたコンテナで `npm ci && npm start` を動かし、テストは `npm test` で流す
// BR-49 汎用的な機能で「生成 AI の利用」を選んだプロジェクトの作ったアプリは、作った人がソフトウェアファウンドリで入れた接続を環境変数から読む（B-145・B-194）
const AI_APP_RULE = 'アプリの中の生成 AI の機能は、接続の情報を環境変数 APP_AI_PROVIDER（anthropic か foundry）・APP_AI_ENDPOINT（foundry のときの URL）・APP_AI_API_KEY・APP_AI_MODEL から読む（作った人がソフトウェアファウンドリで入れ、プレビューと公開中のアプリに渡す）。接続の情報を入れる画面は作らない。環境変数がないときは、AI を使う画面に「生成 AI の接続が設定されていません。管理者に連絡してください」を出す。API キーはログと画面に出さない。テスト（受け入れテスト・スモークテスト）では AI の応答を偽のものに差し替え、本物の AI サービスを呼ばない（BR-49。B-194）';
const APP_RULES = [
  '\n# 作ったアプリの決まり（守らないとプレビューが起動しない）',
  '- アプリのファイルは、すべて app/ の下に置く（app/package.json を必ず作る。app/package-lock.json は手で書かず、npm install で作る）',
  '- 依存関係は、組み合わせて動く版にそろえる（例: tailwindcss と @tailwindcss/vite は同じ版）。作り終えたら app/ で `npm install` と `npm test` を流し、通るまで直す。ソフトウェアファウンドリもコンテナで起動して確かめ、起動しなければログを渡して直させる',
  '- `npm start` で、環境変数 PORT の番号（なければ 3000）で、0.0.0.0 で待ち受ける。画面と API を同じ番号で出す',
  '- 画面と API は、環境変数 BASE_PATH のパス（例: /factory/preview/p8。なければ空）の下で出す。サーバは BASE_PATH から始まるパスで受け、BASE_PATH だけのときは BASE_PATH/ に移す。画面からは、API・画像・CSS・JavaScript を相対パス（`api/items`・`./app.js`）で呼び、`/api` のような / から始まるパスを使わない（社内の共有の入口の下で、パスを付けて動かすため。B-056）',
  '- クッキーを使うときは、Path を BASE_PATH/ にする',
  '- `npm test` で受け入れ条件のテストを流す（Playwright を使うときは、ブラウザはコンテナに入っているものを使う）',
  TEST_RESULTS,
  TEST_CASES,
  '- 動かしているあいだに書くデータは app/data/ に置く。初めに入れる業務データは、app/ の下に写して使う（app/ の外は読めない）',
  '- node_modules と app/data/ は履歴に入れない（.gitignore に書いてある）',
  '- ログ（console.log など）に、業務データの中身（行の値・氏名・社員番号など）とパスワードを出さない。出すのは件数・操作の名前・誤りの種類だけにする（公開中のアプリのログは CloudWatch Logs に残り、画面でも見られるため。BR-24。B-067）',
].join('\n');

// FR-111 手順書のスターターキット（作業場所の CLAUDE.md・.claude/skills/・docs/requirements-design-template.md）の手順で作業させる（B-064）
// ここには、どの手順をするかと、ソフトウェアファウンドリで変わるところだけを書く。手順の中身はスキルとテンプレートが正
const FACTORY_RULES = [
  '# ソフトウェアファウンドリで作業するときの決まり（スキル・テンプレート・CLAUDE.md と食い違うときは、こちらに従う）',
  '- 作業場所の CLAUDE.md と、指示で名指ししたスキル（.claude/skills/）・テンプレートの手順で作業する',
  '- 業務担当者には AskUserQuestion で聞かない。聞くことは結果の JSON で返す（ソフトウェアファウンドリの画面で聞く）。答えは、タスクの answers で渡す',
  '- 止まって待たない。手順の「止まる」「答えを待つ」「表示する」は、そこで作業を終えて結果を返すことと読む',
  '- アプリ原案と業務データは、もう docs/アプリ原案/ と data/業務データ/ に置いてある。資料の受け取りとコピーはしない',
  '- 画面の確かめ方は、いつもローカル（docs/プロトタイプ_画面イメージ/index.html）にする',
  '- git のコミット・push・タグはしない（ソフトウェアファウンドリが履歴に残す）',
].join('\n');

// B-182 6. で直したプロトタイプに、作ったアプリを合わせ、アプリの画面と動きを変えたらプロトタイプも合わせる（版の番号は変えない）
const PROTO_SYNC = '\n- 画面や動きを変えたら、docs/プロトタイプ_画面イメージ/index.html も同じ画面と動きに直す（プロトタイプをアプリに合わせる。B-182）';
// B-183 画面が「未決事項にする」を付けるので、同じ意味の選択肢は入れない
// FR-139 質問の趣旨に沿って、同じ数の質問に作り直す（B-004）
const REFINE = '\nこれは質問の更新。タスクの current は作り直す前の質問、direction は業務担当者が書いた質問の趣旨（聞きたいこと・聞かなくてよいこと）。direction に沿って、ちょうど count 問の質問に作り直す（current の質問のうち direction に合うものは残してよい）。';
const NO_UNDECIDED = '選択肢に「未決事項にする」「その他」と、未決に当たるもの（「未決」を含むもの）は入れない（画面が付ける）。';
const INSTRUCTIONS: Record<AiTask['kind'], string> = {
  estimate: 'スキル planning-interview の手順 2「足りない情報を洗い出す」をする。分からない項目（資料どうしの食い違いを含む）の数を unknowns で返す。あわせて、置いてあるアプリ原案と業務データのファイルごとに、どのようなものと理解したかを、業務担当者が読んで分かる 1〜3 文の summary にして files で返す（name はファイル名そのまま）。',
  questions: 'スキル planning-interview の手順 4「聞く」の質問を、聞く順番のとおりに、タスクの count 問まで作る。カテゴリは「業務の流れ」「業務ルール」「初版の範囲」「使う人と場面」。' + NO_UNDECIDED,
  planningDocs: 'スキル planning-interview の手順 4 のインタビュー記録と、手順 5「企画書の初期版を作る」をする。質問と答えはタスクの answers。',
  prototype: 'スキル create-prototype の手順 1・2・4b をする（企画書が足りなくても止まらず、【推測】で補って企画書の「8. 未決事項」に載せる）。タスクの designSystem を見た目に使い、fix があれば、CLAUDE.md の作業ルールの「プロトタイプを直すとき」のとおりに直す。',
  specsQuestions: 'docs/requirements-design-template.md の「テンプレートの使い方」のとおりに流し込むのに足りない業務の判断だけを、10 問までの questions で返す。ファイルは作らない。' + NO_UNDECIDED + '実施するフェーズ（1→10 の初版で作るか、10→100 の改善で作るか）は業務担当者が質問ごとに別に選ぶので、「1→10」「10→100」「初版に入れる」「バックログに回す」のような選択肢は入れない（B-183）。',
  specs: `docs/requirements-design-template.md の「テンプレートの使い方」のとおりに、CLAUDE.md（0→1 の CLAUDE.md は CLAUDE.md.01 に名前を変えて残す）と docs/ のドキュメントを作る。タスクの answers（質問 q・答え a・実施するフェーズ phase）は docs/質疑の記録.md にある（列「実施するフェーズ」も残す）。phase が 1→10 の答えは初版の要件定義書・設計書に入れ、10→100 の答えは初版に入れずに docs/backlog.md の「機能の拡張」に項目として足す（B-183）。タスクの前に「作ったアプリの生成 AI の接続」があれば、作るアプリの決まりとして、要件定義書（業務ルール）・設計書・docs/security.md にそれを書く。docs/PRD.md と docs/design-data-model.md は、見出し（## と ###）ごとに業務担当者がタブで確かめて直すので、見出しの下に本文を書く（B-184）。docs/implementation.md「テストの方針」の最後に、見出し「${SMOKE_HEADING}」と、スモークテストで確かめることの表（列は「番号」「確かめること」。番号は ST-1 から。業務担当者が読んで分かる文で、画面が開くことなど、アプリが動いていることを手早く確かめる項目を 3〜5 つ）を書く（BR-38。B-102）。`,
  proposal: '指定の節を、業務担当者の頼みに合わせて直す箇所を、場所・Before・After の changes で返す。ファイルは直さない。',
  sectionFix: '指定の節を、業務担当者の頼みに合わせて直した全文を full で返す。',
  plan: 'CLAUDE.md の「5. 開発の進め方」の 1→10 のとおりに実装計画を立て、docs/実装計画.md に書く。',
  // B-121 テストとテストケースの一覧は、アプリと一緒にここで作る（テストの段階では作らない）
  build: 'CLAUDE.md の「5. 開発の進め方」の 1→10 と docs/実装計画.md のとおりに、アプリを作る（直す）。受け入れ条件とテスト項目のとおりのテストと、テストケースの一覧も作る（直したら合わせる）。タスクの note があれば、それに合わせて直す。' + PROTO_SYNC + APP_RULES,
  // B-039 公開中のアプリはソフトウェアファウンドリと同じオリジンで社内の誰でも開くので、ソフトウェアファウンドリの API を呼んでいないかを確かめる（docs/security.md 7.1.）
  review: `コードのレビュー（docs/coding-conventions.md と要件定義書・設計書に合っているか・不具合）と、セキュリティのレビュー（docs/security.md に合っているか・脆弱性）をする（番号は CR-n・SR-n）。作ったアプリが、自分の BASE_PATH の外（ソフトウェアファウンドリの ${BASE_PATH}/api など）を呼んでいないかも、セキュリティの観点で確かめる。ファイルは直さない。`,
  fix: `タスクの findings を直す。scope が test なら、テストを流し直して通るまで直す（テストのない受け入れ条件は、テストを作る）。\n# テストの決まり\n${TEST_RESULTS}\n${TEST_CASES}（scope が test でテストを足したり直したりしたら、一覧も合わせる）${PROTO_SYNC}`,
  improvePlan: 'CLAUDE.md の「5. 開発の進め方」の 10→100 の手順 2 の計画を、タスクのバックログの項目（backlogNo・text）について立てる。fix があれば、それに合わせて計画を直す。業務担当者が 6. で docs/プロトタイプ_画面イメージ/index.html を直して確かめていれば（B-182）、その画面と動きにアプリを合わせる計画にする。ファイルは直さない。',
};


// B-092 6. のレビュー。選んだ対象のコマンドを先に流し（まだコミットしていない変更が、選んだ範囲の差分）、その結果を指摘にまとめさせる
export const reviewCommands = (kinds: ('code' | 'security')[]): string[] => [...(kinds.includes('security') ? ['/security-review'] : []), ...(kinds.includes('code') ? ['/code-review'] : [])];
const REVIEW_SUMMARY = `ここまでに流したレビューのコマンド（/security-review・/code-review）の結果を、指摘にまとめる。番号は、コードのレビューの指摘が CR-n、セキュリティのレビューの指摘が SR-n。タスクの kinds にない対象の指摘は入れない。セキュリティのレビューを流したときは、作ったアプリが自分の BASE_PATH の外（ソフトウェアファウンドリの ${BASE_PATH}/api など）を呼んでいないかも確かめる。指摘がなければ findings は空にする。ファイルは直さない。`;

// BR-41 もう一度のレビュー。前の回の指摘と同じ番号で返させ、直ったかどうかを番号で突き合わせる（B-101）
const RE_REVIEW = '\nこれは指摘を直した後の、もう一度のレビュー。タスクの previous は前の回の指摘。まだ直っていない問題は previous と同じ番号で返し、新しい問題は previous にない番号で返す。直った問題は返さない。';

// 結果の JSON の形。AI にはこの形のとおりに返すよう指示する（ai/normalize.ts で確かめる）
const Q = '{"questions":[{"category":"業務の流れ|業務ルール|初版の範囲|使う人と場面","text":"質問の文","options":["選択肢1","選択肢2","選択肢3"]}]}';
const ITEMS = '{"items":[{"title":"見出し","path":"docs/PRD.md","heading":"## 1.5. 業務ルール（ガードレール）"}]}';
const FINDINGS = '{"findings":[{"code":"CR-1","text":"指摘","why":"理由","isAcceptance":false}]}';
const SHAPE: Partial<Record<AiTask['kind'], string>> = {
  estimate: '{"unknowns":7,"files":[{"name":"ファイル名","summary":"どのようなものと理解したかの 1〜3 文"}]}',
  questions: Q,
  specsQuestions: Q,
  plan: `${ITEMS}（items は「作る機能」「作らないもの」「未決事項の扱い」の 3 つ。path は docs/実装計画.md、heading はその実際の見出しの行そのまま）`,
  proposal: '{"changes":[{"where":"場所","before":"直す前","after":"直した後"}],"full":"直した後の節の全文"}',
  sectionFix: '{"full":"直した後の節の全文"}',
  review: FINDINGS,
  improvePlan: '{"planFull":"計画の全文（Markdown）"}',
};

// FR-129 業務担当者がそのファイルに書いた補足説明（B-177）
const noteOf = (project: AiProject, kind: FileKind, f: string) => {
  const n = project.notes.find((x) => x.kind === kind && x.fileName === f)?.note;
  return n ? `## 業務担当者の補足説明\n${n}\n\n## 中身\n` : '';
};
// 業務データとアプリ原案の中身も、そのまま渡す（BR-24。システム管理で設定した AI サービスにだけ送る）
export async function buildPrompt(project: AiProject, task: AiTask): Promise<string> {
  const parts = [FACTORY_RULES, `# 指示\n${task.kind === 'review' && task.kinds ? REVIEW_SUMMARY : INSTRUCTIONS[task.kind]}${task.kind === 'review' && task.previous ? RE_REVIEW : ''}${(task.kind === 'questions' || task.kind === 'specsQuestions') && task.direction ? REFINE : ''}`, `# プロジェクト\nプロジェクト名: ${project.folder}\nアプリ名: ${project.appName}`];
  for (const f of ws.list(project.id, 'docs/アプリ原案')) {
    const buf = ws.readBuffer(project.id, `docs/アプリ原案/${f}`);
    if (buf) parts.push(`# アプリ原案 ${f}\n${noteOf(project, 'draft', f)}${await draftAsText(f, buf).catch(() => '')}`);
  }
  for (const f of ws.list(project.id, 'data/業務データ')) {
    const buf = ws.readBuffer(project.id, `data/業務データ/${f}`);
    if (buf) parts.push(`# 業務データ ${f}\n${noteOf(project, 'data', f)}${await dataAsText(f, buf).catch(() => '')}`);
  }
  if (project.features.length) parts.push(`# 作るアプリに入れる汎用的な機能（業務担当者が選んだもの。企画書・プロトタイプ・要件定義書・アプリに入れる。FR-130）\n${project.features.map((f) => `- ${f}`).join('\n')}`);
  if (project.usesAi) {
    parts.push(`# 作ったアプリの生成 AI の接続（業務担当者が汎用的な機能で「生成 AI の利用」を選んだ。FR-141・BR-49）\n${AI_APP_RULE}`);
  }
  parts.push(`# タスク\n${JSON.stringify(task)}`);
  const shape = usesJson(task) ? SHAPE[task.kind] : undefined;
  parts.push(`# 結果の形\n${shape ? `最後に、次の形の JSON を 1 つだけ、コードブロックで返す。キーの名前と型を変えない。\n${shape}` : '最後に {} を返す。'}`);
  return parts.join('\n\n');
}
