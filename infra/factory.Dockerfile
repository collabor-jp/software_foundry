# ソフトウェアファウンドリ（バックエンドと、ビルドした画面）のコンテナ（B-027・docs/design-architecture.md 3.1.）
# 開発のパソコンで linux/amd64 向けに作って ECR に置き、AWS の環境で compose.yaml から動かす（B-055・infra/README.md）。開発のパソコンは npm run dev のまま
# AI の作業とプレビューのコンテナは、渡されたホストの docker.sock で、ホストの上に起動する（docs/security.md 7.4.）
FROM node:22-bookworm-slim
COPY --from=docker:27.5-cli /usr/local/bin/docker /usr/local/bin/docker
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
# 日時は日本時間で扱う（backend/src/dates.ts は動いている環境の時刻を +09:00 として書く）
ENV TZ=Asia/Tokyo
WORKDIR /app
COPY backend/package.json backend/package-lock.json backend/
# better-sqlite3 は同梱のビルド済みのファイル（prebuilds/）を使う。ネイティブのビルドの道具（Python・コンパイラ）を入れないため
RUN cd backend && npm ci --ignore-scripts && node -e "new (require('better-sqlite3'))(':memory:')"
COPY frontend/package.json frontend/package-lock.json frontend/
RUN cd frontend && npm ci
COPY shared/ shared/
COPY backend/ backend/
# B-153 バックエンドは tsx でそのまま動かすので、型の誤りがあればここでイメージを作らない（画面は npm run build で確かめる）
RUN cd backend && npx tsc --noEmit
COPY frontend/ frontend/
# B-156 入口のパス（infra/build-images.sh が GitHub の変数 FACTORY_BASE_PATH から渡す）。画面のビルド（vite）とバックエンドが同じ値を読む
ARG BASE_PATH=/factory
ENV BASE_PATH=$BASE_PATH
RUN cd frontend && npm run build
# サーバはこれを取り出して使い、イメージと compose.yaml の版を揃える（B-055）
COPY compose.yaml /app/compose.yaml
WORKDIR /app/backend
CMD ["npm", "start"]
