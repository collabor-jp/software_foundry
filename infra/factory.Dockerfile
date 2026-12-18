# ファクトリー（バックエンドと、ビルドした画面）のコンテナ（B-027・docs/design-architecture.md 3.1.）
# AWS の環境で compose.yaml から作って動かす。開発のパソコンは npm run dev のまま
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
COPY frontend/ frontend/
COPY data/sample/ data/sample/
RUN cd frontend && npm run build
WORKDIR /app/backend
CMD ["npm", "start"]
