# AI の作業と、作ったアプリのプレビュー・テストの隔離のコンテナ（docs/security.md 7.4.・B-026）
# プロジェクトの作業場所だけを /work に入れて動かす。データベース・data/・秘密の情報は入れない
# 作り方: docker build -f infra/sandbox.Dockerfile -t factory-sandbox .
# 外に出られる先を npm のレジストリと AI サービスの API だけにするため、docker network create factory-sandbox で作ったネットワークに、
# EC2 のセキュリティグループ（または プロキシ）で出口を絞って使う
# B-063 AI（Claude Agent SDK の CLI）もこのコンテナで動かす。API キーは入れず、ソフトウェアファウンドリの中継（AI_RELAY_PORT）に送る
FROM mcr.microsoft.com/playwright:v1.66.0-noble
RUN apt-get update && apt-get install -y --no-install-recommends git && rm -rf /var/lib/apt/lists/*
# SDK の CLI は、バックエンドの package-lock.json と同じ版を入れる（SDK と CLI の版がずれないように）
COPY backend/package-lock.json /tmp/backend-lock.json
RUN V=$(node -p "require('/tmp/backend-lock.json').packages['node_modules/@anthropic-ai/claude-agent-sdk'].version") \
 && A=$(case $(uname -m) in aarch64) echo arm64;; *) echo x64;; esac) \
 && npm install -g --no-audit --no-fund @anthropic-ai/claude-agent-sdk-linux-$A@$V \
 && ln -s $(npm root -g)/@anthropic-ai/claude-agent-sdk-linux-$A/claude /usr/local/bin/claude \
 && rm /tmp/backend-lock.json && claude --version
# B-168 番号を固定する。ソフトウェアファウンドリは、コンテナを動かす前に作業場所をこの番号の持ち物にする（backend/src/workspace.ts の SANDBOX_UID）
# 作業場所のいちばん上は root の持ち物なので、worker の git が読めるようにする（書くのはソフトウェアファウンドリだけ）
RUN useradd -m -u 10001 worker && mkdir -p /work && chown worker /work && git config --system --add safe.directory /work
USER worker
WORKDIR /work
