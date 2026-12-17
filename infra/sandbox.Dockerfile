# AI の作業と、作ったアプリのプレビュー・テストの隔離のコンテナ（docs/security.md 7.4.・B-026）
# プロジェクトの作業場所だけを /work に入れて動かす。データベース・data/・秘密の情報は入れない
# 作り方: docker build -f infra/sandbox.Dockerfile -t factory-sandbox .
# 外に出られる先を npm のレジストリと AI サービスの API だけにするため、docker network create factory-sandbox で作ったネットワークに、
# EC2 のセキュリティグループ（または プロキシ）で出口を絞って使う
FROM mcr.microsoft.com/playwright:v1.66.0-noble
RUN apt-get update && apt-get install -y --no-install-recommends git && rm -rf /var/lib/apt/lists/*
RUN useradd -m worker && mkdir -p /work && chown worker /work
USER worker
WORKDIR /work
