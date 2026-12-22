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
- git・GitHub・作業場所のファイル・隔離のコンテナのコマンドは `backend/src/workspace.ts` に集約する。コマンドの引数は配列で渡し（`execFile`）、文字列をつないでシェルに渡さない。時間のかかるコマンド（隔離のコンテナでのテスト・イメージの作成・push）は `log.ts` の `runAsync` で非同期に流す（同期の `run` はコマンドが終わるまでファクトリー全体を止めるため。B-119）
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
