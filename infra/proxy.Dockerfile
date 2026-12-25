# リバースプロキシ（nginx）のコンテナ（B-056・docs/design-architecture.md 3.1.）
# 開発のパソコンで linux/amd64 向けに作って ECR に置き、AWS の環境で compose.yaml から動かす（infra/README.md）
FROM nginx:1.27-alpine
COPY infra/nginx.conf.template /etc/nginx/templates/default.conf.template
# 公開中のアプリの振り分けは、ソフトウェアファウンドリが書くフォルダ（data/proxy/）をここにマウントする（B-039）
RUN mkdir -p /etc/nginx/apps
# B-156 入口のパス（infra/build-images.sh が渡す。ソフトウェアファウンドリのイメージと同じ値）
ARG BASE_PATH=/factory
ENV PROXY_PORT=80 FACTORY_PORT=3001 BASE_PATH=$BASE_PATH
