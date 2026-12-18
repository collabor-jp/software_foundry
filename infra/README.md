# 企業ごとの環境の作り方

ファクトリーは、企業ごとに 1 つの AWS の環境で動かす（質疑の記録 #5）。この手順は、IT 部門の担当者が 1 回だけ行う。

> この手順は初版では、実際の AWS の環境で確かめていない（偽の AI と `INFRA_MODE=local` で確かめた）。最初の企業で作るときに、確かめながら直す。

## 1. 用意するもの

| もの | 用途 |
|---|---|
| EC2 1 台（Amazon Linux 2023・Docker と Compose のプラグイン・git） | ファクトリーのコンテナ（バックエンドと画面）、AI の作業とプレビューの隔離のコンテナ |
| ALB（HTTPS。証明書は ACM） | 社内からの入口。ALB から EC2 の 3001 番へ |
| S3 のバケット | 配布版（`releases/`）とデータベースのバックアップ（`backup/`） |
| CodeBuild のプロジェクト（Windows のイメージ） | 配布版を作る（`infra/buildspec-windows.yml`） |
| Secrets Manager | 生成 AI の API キー（`factory/ai/factory`・`factory/ai/app`）と GitHub のトークン（`factory/github`。Organization のリポジトリを作る・書く・名前を変える（Administration の書き込み）権限。名前を変えるのは、プロジェクトを削除するとき。BR-32） |
| GitHub の Organization | プロジェクトごとのリポジトリ |
| CloudWatch Logs | バックエンドのログ |

EC2 の IAM ロールには、上の S3・CodeBuild・Secrets Manager を使う権限と、CloudWatch Logs に書く権限だけを付ける。

## 2. ファクトリーを置く

ファクトリーは Docker Compose のコンテナで動かす（B-027。`compose.yaml`・`infra/factory.Dockerfile`）。サーバーに Node.js は要らない。

```sh
sudo dnf install -y docker git
sudo systemctl enable --now docker            # サーバーを起動し直しても Docker が動き、ファクトリーも起動し直す
# Compose のプラグイン（Amazon Linux 2023 の docker には入っていない）を /usr/libexec/docker/cli-plugins/docker-compose に置く
git clone （このリポジトリ） /opt/factory && cd /opt/factory
docker build -f infra/sandbox.Dockerfile -t factory-sandbox .
docker network create factory-sandbox
```

## 3. 環境変数

`/opt/factory/.env` に書く（`.gitignore` 済み）。API キー・トークンは書かない。

| 変数 | 値 |
|---|---|
| `HOST` | `0.0.0.0`（ALB からだけ届くよう、セキュリティグループで絞る） |
| `FACTORY_DATA` | `/opt/factory/data`（データベース・作業場所・バックアップ。ホストとコンテナで同じパスにする） |
| `PREVIEW_DOMAIN` | プレビューの URL のドメイン |
| `AWS_REGION` | `ap-northeast-1` など（ログを CloudWatch Logs のロググループ `factory` に送るのにも使う） |
| `GITHUB_ORG` | GitHub の Organization の名前 |
| `RELEASE_BUCKET` | S3 のバケットの名前 |
| `CODEBUILD_PROJECT` | CodeBuild のプロジェクトの名前 |

`AI_PROVIDER=real` と `INFRA_MODE=aws` は `compose.yaml` に書いてあるので、`.env` には書かない（書き忘れで開発用の動きにならないようにするため。BR-29）。

API キー・トークンは環境変数やファイルに書かず、Secrets Manager に入れる（生成 AI の API キーは、画面の「設定」の「接続設定（AIプロバイダー）」から入れる）。

## 4. 起動

```sh
cd /opt/factory
docker compose up -d --build                         # イメージを作って起動する。止まったら Docker が起動し直す
docker compose exec factory npm run create-admin -- admin 管理者の氏名   # 最初の 1 回だけ。仮のパスワードが出るので、それでログインして変える（FR-102）
```

- 新しい版にするとき: `git pull && docker compose up -d --build`
- 止めるとき: `docker compose down`（データは `FACTORY_DATA` に残る）
- 確かめるとき: ALB の URL でログインし、プロジェクトの「プレビューを開く ↗」で作ったアプリの画面が出ること（AC-96。自動のテストは開発のパソコンで流す。`docs/implementation.md` の「テストの方針」）

## 5. バックアップと戻し方

- バックエンドが 1 日に 1 回、`data/backup/` にデータベースのバックアップを作り、S3 の `backup/` に送る（30 日分を残す）
- 戻すときは、ファクトリーを止め、S3 のバックアップを `data/app.db` に置き換えてから起動する
