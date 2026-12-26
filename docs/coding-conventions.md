# コーディング規約

コードの書き方をそろえるための規約。型の検査（`strict`）やビルドで確かめられないことを中心に書く。

## 6.1. 命名規則

- React コンポーネント：PascalCase
- 関数・変数：camelCase
- 定数：UPPER_SNAKE_CASE
- 型：PascalCase。API でやり取りするキーは camelCase
- 業務の言葉は `docs/PRD.md` の「1.11. 用語」に合わせる。コードの名前は、用語の「データ・画面での名前」の列（`folder`・`appName`・`step`・`stage`・`density` など）を使い、別の英語に言い換えない
- 画面に出す文字は、用語のとおりに書き、「使わない言い方」を使わない（例: 「コミット」ではなく「履歴」、「振り分け」ではなく「対処」）

## 6.2. TypeScript

- `strict: true` とし、`any` は使わない
- データの型は `shared/types.ts` に定義し、`import type` で共有する。同じ型を別の場所に定義しない
- JSON の文字列で持つ列（`columns`・`options`・`lines`・`changes`・`snapshot`）は、`db.ts` で読み書きするときに型に直し、ほかの層に文字列のまま渡さない

## 6.3. 責務の分け方

構成要素と責務の正本は `docs/design-architecture.md` の「構成要素と責務」。コードを書くときは、特に次を守る。

- 業務ルール・ステップと段階の進め方・名称の解決・計算で求める値は `backend/src/store.ts` に集約する
- SQL とトランザクション・バックアップは `backend/src/db.ts` に集約する。SQL の値は必ずプレースホルダ（`?`）で渡し、文字列をつないで SQL を作らない
- ファイルの取り込み・形式の検査は `backend/src/files.ts` に集約する
- AI サービスの呼び出しは `backend/src/ai/` だけで行い、ほかの層は `ai/provider.ts` の関数だけを呼ぶ（テストで偽の AI に差し替えるため）
- git・GitHub・作業場所のファイル・隔離のコンテナのコマンドは `backend/src/workspace.ts` に集約する。コマンドの引数は配列で渡し（`execFile`）、文字列をつないでシェルに渡さない。時間のかかるコマンド（隔離のコンテナでのテスト・イメージの作成・push）は `log.ts` の `runAsync` で非同期に流す（同期の `run` はコマンドが終わるまでソフトウェアファウンドリ全体を止めるため。B-119）
- AWS の呼び出しは `backend/src/aws.ts` に集約する
- `routes.ts` は URL と業務ロジックの対応、入力の形の検査、ステータスコードへの変換だけを行う
- 画面は `frontend/src/api.ts` を通して API を呼ぶ。画面側で ID から名称を引かない。押せる・押せないの判断に使う値（`canAdvance`・`readOnly`・`locked`・`editable` など）は API の応答を使い、画面で業務ルールを書かない
- エラーの文言は `backend/src/messages.ts` にまとめる

## 6.4. 日付

- アプリの中では、日付を `YYYY-MM-DD`、日時を `YYYY-MM-DDTHH:mm:ss+09:00` の文字列で扱う
- `toISOString()` で日付の文字列を作らない（1 日ずれる）
- データベースには `YYYY-MM-DD`・`YYYY-MM-DDTHH:mm:ss+09:00` の文字列で入れる。プロジェクトのリポジトリのファイル（履歴の内容・企画書など）に書くときも同じ形にする。画面に出すときは `frontend/src/format.ts` で `YYYY-MM-DD HH:mm` にする

## 6.5. エラー処理

- エラーを握りつぶさない。API は `{ error: メッセージ }` と適切なステータスコードを返す
- ファイルの読み書きは `fs/promises` と try/catch で行う
- AI の処理の失敗は、`jobs` の `failed` と理由に残し、作業場所を直前の履歴に戻す。プロジェクトのステップ・段階は変えない
- 外部のサービス（AI・GitHub・AWS）の失敗は、理由を `MSG-E09`・`MSG-E31`・`MSG-E41` の「（理由）」に入れて返す。API キー・トークンは理由に入れない

## 6.6. コメント

- コードから明らかな内容をコメントしない
- 実装理由を説明するコメントを優先する。業務ルールを判定する箇所には、`BR-NN` の ID を書く

## 6.7. カタカナ語の表記

- 画面の文言・docs・コメント・AI への指示は、JIS Z 8301 の決まりで書く。英語の -er・-or・-ar・-y で終わる 3 音以上の言葉は、最後の長音を付けない（プロバイダ・サーバ・ユーザ・ヘッダ・フッタ・カテゴリ・ブラウザ・フォルダ・パラメータなど）。2 音以下の言葉（エラー・キー・ツリー・コピー・バー）と、-er などで終わらない言葉（レビュー・プレビュー・インタビュー・メニュー・フロー・クッキー）は長音を残す。理由: 画面の表記をそろえるため、利用者が選んだ（B-149。2026-12-23）
- このアプリの名前は「業務アプリ作成ソフトウェアファウンドリ」。文の中でも略さず「ソフトウェアファウンドリ」と書く（「ファウンドリ」と略すと、AI のプロバイダの「Microsoft Foundry」と紛らわしいため。B-149）
- 0→1 の入力情報（企画書・インタビュー記録・アプリ原案）、`docs/質疑の記録.md`、スターターキット、サンプルデータは、書いたときの表記のまま残す

## 6.8. リンター

この規約のうち機械で確かめられるものは、リンターで確かめる（docs/implementation.md「5.6. ハーネス」。B-190）。リンターが指摘したら、ルールを外さずにコードを直す。ルールがこのプロジェクトに合わないと分かったときだけ、理由を書いて外す。

- Oxlint（`.oxlintrc.json`）: correctness・suspicious・pedantic・perf・style・restriction の全部のカテゴリと、eslint・typescript・unicorn・oxc・import・react・react-perf・jsx-a11y・promise・node のプラグインを有効にする（`-D all` と同じ厳しさ）。外したルールと理由は次のとおり
  - 言語の機能を禁じるもの（`oxc/no-async-await`・`oxc/no-optional-chaining`・`oxc/no-rest-spread-properties`）: TypeScript の今の書き方と矛盾する
  - `unicorn/no-null`・`eslint/no-undefined`: React の要素とデータベースの値に `null`、省いた値に `undefined` を使う
  - `node/no-top-level-await`: `unicorn/prefer-top-level-await` と矛盾する（ESM で動かし、`require` では読み込まない）
  - `eslint/no-ternary`: `unicorn/prefer-ternary` と矛盾する（入れ子の三項演算子は `no-nested-ternary` で止める）
  - `import/no-named-export`・`import/prefer-default-export`・`import/group-exports`・`import/exports-last`: 名前付きの export を、定義のところに書く（`import/no-default-export` と矛盾させない）
  - `import/no-nodejs-modules`・`node/no-process-env`・`import/no-relative-parent-imports`: バックエンドは Node.js で動き、設定を環境変数（`DB_PATH` など）で受け、共通の型を `../shared` から読む
  - `react/react-in-jsx-scope`・`react/jsx-no-literals`: React 19 の JSX の変換を使い、画面の文言は 1 つの言語だけで、docs/design-features.md のとおり JSX に書く
  - `eslint/one-var`・`eslint/sort-keys`・`eslint/capitalized-comments`: 宣言は 1 行に 1 つ、オブジェクトのキーは意味の順（API の応答・テーブルの列の順）、コメントは日本語で書く
  - 範囲を区切って外したもの: `node/no-sync`・`unicorn/no-process-exit` は、テスト・`infra/`・hook・コマンドのスクリプト（`seed.ts` など）では外す（1 回だけ流して終わるので、同期で読み書きし、終わりのコードを返す）。`eslint/max-statements`・`max-lines-per-function`・`max-lines` は、テスト（`e2e/**/*.spec.ts`）では外す（受け入れ条件の手順と expect を順に並べるほうが、条件との対応が読みやすい）
  - 設定を変えたもの: `func-style`（関数宣言とアロー関数）、`no-magic-numbers`（HTTP のステータスコードと 0・1・2・-1 は書いてよい）、`jsx-filename-extension`（`.tsx`）、`jsx-max-depth`（6）、`filename-case`（コンポーネントは PascalCase も可）、`no-unassigned-import`（CSS の import は可）
- ast-grep（`lint/ast-grep/rules/`）: この規約の「6.3. 責務の分け方」「6.4. 日付」「6.5. エラー処理」と、テストの名前（AC-NN で始める）・ポート番号（`e2e/ports.ts` から取る）・ログに秘密の値を出さないこと（BR-24）を確かめる。ルールを足したら、`lint/ast-grep/tests/` にルールのテスト（正しい例と誤った例）を足し、`npx ast-grep test --skip-snapshot-tests` を通す（スナップショットは使わない）
- textlint（`.textlintrc.json`・`lint/prh.yml`）: 「6.7. カタカナ語の表記」の長音と、ソフトウェアファウンドリの略し方を確かめる。辞書にない言葉で同じ直しを 2 回したら、`lint/prh.yml` に足す
- 検索と書き換え: コードの構文で探す・まとめて置き換えるときは、`grep` や `sed` の文字列ではなく `npx ast-grep run -p '<パターン>' -l ts`（置き換えは `-r '<書き換え>'`）を使う。文字列や コメントの中に当たらず、改行や空白の違いに強いため
