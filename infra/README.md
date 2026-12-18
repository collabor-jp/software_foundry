# 企業ごとの環境の作り方

ファクトリーは、企業ごとに 1 つの AWS の環境で動かす（質疑の記録 #5）。この手順は、IT 部門の担当者が 1 回だけ行う。

> この手順は初版では、実際の AWS の環境で確かめていない（偽の AI と `INFRA_MODE=local` で確かめた）。最初の企業で作るときに、確かめながら直す。

## 1. 用意するもの

| もの | 用途 |
|---|---|
| EC2 1 台（Amazon Linux 2023・Node.js 22・git・Docker） | ファクトリーのバックエンドと画面、AI の作業の隔離のコンテナ |
| ALB（HTTPS。証明書は ACM） | 社内からの入口。ALB から EC2 の 3001 番へ |
| S3 のバケット | 配布版（`releases/`）とデータベースのバックアップ（`backup/`） |
| CodeBuild のプロジェクト（Windows のイメージ） | 配布版を作る（`infra/buildspec-windows.yml`） |
| Secrets Manager | 生成 AI の API キー（`factory/ai/factory`・`factory/ai/app`）と GitHub のトークン（`factory/github`） |
| GitHub の Organization | プロジェクトごとのリポジトリ |
| CloudWatch Logs | バックエンドのログ |

EC2 の IAM ロールには、上の S3・CodeBuild・Secrets Manager を使う権限だけを付ける。

## 2. ファクトリーを置く

```sh
git clone （このリポジトリ） /opt/factory && cd /opt/factory
npm install && (cd backend && npm install) && (cd frontend && npm install && npm run build)
docker build -f infra/sandbox.Dockerfile -t factory-sandbox .
docker network create factory-sandbox
```

## 3. 環境変数

| 変数 | 値 |
|---|---|
| `AI_PROVIDER` | `real` |
| `INFRA_MODE` | `aws` |
| `HOST` | `0.0.0.0`（ALB からだけ届くよう、セキュリティグループで絞る） |
| `DB_PATH` | `/opt/factory/data/app.db` |
| `WORK_DIR` | `/opt/factory/data` |
| `AWS_REGION` | `ap-northeast-1` など |
| `GITHUB_ORG` | GitHub の Organization の名前 |
| `RELEASE_BUCKET` | S3 のバケットの名前 |
| `CODEBUILD_PROJECT` | CodeBuild のプロジェクトの名前 |

API キー・トークンは環境変数やファイルに書かず、Secrets Manager に入れる（生成 AI の API キーは、画面の「設定」の「接続設定（AIプロバイダー）」から入れる）。

## 4. 起動

```sh
cd /opt/factory/backend && npm run seed   # 最初の 1 回だけ。サンプルの利用者が入るので、管理者を登録した後に消す
npm start                                  # systemd のサービスにして常に動かす
```

## 5. バックアップと戻し方

- バックエンドが 1 日に 1 回、`data/backup/` にデータベースのバックアップを作り、S3 の `backup/` に送る（30 日分を残す）
- 戻すときは、ファクトリーを止め、S3 のバックアップを `data/app.db` に置き換えてから起動する
