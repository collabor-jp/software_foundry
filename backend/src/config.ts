import path from 'node:path';
import type { DesignSystem } from '../../shared/types.js';

// 【推測】の値は docs/PRD.md 1.10. 未決事項。決まったらここだけを直す
export const DB_PATH = path.resolve(process.env.DB_PATH ?? '../data/app.db');
export const WORK_DIR = path.resolve(process.env.WORK_DIR ?? '../data');
export const WORKSPACES = path.join(WORK_DIR, 'workspaces');
export const REMOTES = path.join(WORK_DIR, 'remotes');
// B-039 公開中のアプリのデータ・イメージを作る場所・リバースプロキシに読ませる振り分け
export const APPS_DIR = path.join(WORK_DIR, 'apps');
export const BUILDS_DIR = path.join(WORK_DIR, 'builds');
export const PROXY_DIR = path.join(WORK_DIR, 'proxy');
export const BACKUP_DIR = path.join(WORK_DIR, 'backup');
// B-064 作業場所に置く手順書のスターターキット
export const STARTER_KIT = path.resolve('starter-kit');
export const LOG_FILE = path.join(WORK_DIR, 'backend.log');
export const AI_PROVIDER = process.env.AI_PROVIDER ?? 'real';
export const INFRA_MODE = process.env.INFRA_MODE ?? 'local';
export const AWS_REGION = process.env.AWS_REGION ?? 'ap-northeast-1';
// BR-43 AWS の環境で、公開中のアプリに要る設定。空なら起動しない（B-099）。GITHUB_ORG は任意（設定のタブ「GitHub」で入れられ、GitHub を使わないこともできる。B-167）
const AWS_REQUIRED = ['APP_REPOSITORY', 'PROXY_CONTAINER'];
// BR-29 書き間違いで開発やテストの動き（偽の AI・ローカルの代わり）にならないよう、決まった値でなければ起動しない
const envError = !['real', 'fake'].includes(AI_PROVIDER) ? `AI_PROVIDER は real か fake にしてください（いまは ${AI_PROVIDER}）`
  : !['local', 'aws'].includes(INFRA_MODE) ? `INFRA_MODE は local か aws にしてください（いまは ${INFRA_MODE}）`
  : AI_PROVIDER === 'fake' && INFRA_MODE === 'aws' ? '偽の AI（AI_PROVIDER=fake）は AWS の環境（INFRA_MODE=aws）では使えません'
  : process.env.AI_UPSTREAM_URL && INFRA_MODE === 'aws' ? 'AI_UPSTREAM_URL（テストのモック）は AWS の環境（INFRA_MODE=aws）では使えません'
  : process.env.GITHUB_API_URL && INFRA_MODE === 'aws' ? 'GITHUB_API_URL（テストのモック）は AWS の環境（INFRA_MODE=aws）では使えません'
  : INFRA_MODE === 'aws' && AWS_REQUIRED.some((k) => !process.env[k]) ? `AWS の環境（INFRA_MODE=aws）では ${AWS_REQUIRED.filter((k) => !process.env[k]).join('・')} を入れてください（BR-43）` : '';
if (envError) {
  console.error(`起動できません: ${envError}`);
  process.exit(1);
}
export const HOST = process.env.HOST ?? '127.0.0.1';
export const PORT = Number(process.env.PORT ?? 3001);
// 待つたびに読む（seed.ts は import より後で 0 にするため。ESM の import は先に評価される）
export const fakeDelayMs = () => Number(process.env.FAKE_DELAY_MS ?? 300);
export const GITHUB_ORG = process.env.GITHUB_ORG ?? '';
// B-166 テストで GitHub の API の送り先にするモック（BR-29。aws では起動しない）。あれば INFRA_MODE=local でも、接続と状態の確かめをここに送る
export const GITHUB_API_URL = (process.env.GITHUB_API_URL ?? '').replace(/\/+$/, '');
// B-056 社内の ALB で割り当てられたパス。画面・API・プレビューをこの下で出す（画面はビルドのときの同じ値で作る）
export const BASE_PATH = (process.env.BASE_PATH ?? '/factory').replace(/\/$/, '');
// B-026 プレビュー：使われないコンテナを止めるまでの分・同時に動かす数【推測】
export const PREVIEW_IDLE_MINUTES = Number(process.env.PREVIEW_IDLE_MINUTES ?? 60);
export const PREVIEW_MAX = 10;
// B-055 AWS の環境では ECR のイメージをダイジェストで渡す（infra/README.md）
export const SANDBOX_IMAGE = process.env.SANDBOX_IMAGE || 'factory-sandbox';
// B-063 AI のコンテナから AI サービスへの中継の番号と、テストで送り先にする Messages API のモック（BR-29。aws では起動しない）
export const AI_RELAY_PORT = Number(process.env.AI_RELAY_PORT ?? 3002);
export const AI_UPSTREAM_URL = (process.env.AI_UPSTREAM_URL ?? '').replace(/\/+$/, '');
// データベースのバックアップを置く S3 のバケット（名前は配布版を置いていたときのまま。B-039）
export const RELEASE_BUCKET = process.env.RELEASE_BUCKET ?? 'factory-release';
// B-039 公開中のアプリ：ベースのイメージ・ECR のリポジトリ・リバースプロキシのコンテナの名前（なければ開発。振り分けを書かない）・待ち受けの番号の始まり
export const APP_BASE_IMAGE = process.env.APP_BASE_IMAGE || 'node:22-bookworm-slim';
export const APP_REPOSITORY = process.env.APP_REPOSITORY ?? '';
export const PROXY_CONTAINER = process.env.PROXY_CONTAINER ?? '';
export const APP_PORT_BASE = Number(process.env.APP_PORT_BASE ?? 4000);
// B-077 コンテナとイメージの名前の頭。テストは factory-test にして、開発中のソフトウェアファウンドリのコンテナを片付けで消さない
export const CONTAINER_PREFIX = process.env.CONTAINER_PREFIX || 'factory';

export const MAX_FILE_BYTES = 20 * 1024 * 1024; // BR-22【推測】
export const SESSION_HOURS = 8; // 【推測】
export const PASSWORD_MIN = 12; // FR-04【推測】
export const LOGIN_MAX_FAIL = 5; // 【推測】
export const LOCK_MINUTES = 15; // 【推測】
export const SLOW_HOURS = 2;
export const MAX_SPEC_QUESTIONS = 10;
export const BACKUP_DAYS = 30; // 【推測】

export const DRAFT_EXT = ['.docx', '.pdf', '.md'];
export const DATA_EXT = ['.xlsx', '.csv'];
export const UNDECIDED = '未決事項にする';
// FR-41 3. で最初に選んでおき、自動モードで使うデザインシステム（先頭の Human Interface Guidelines。B-097）
export const DEFAULT_DESIGN_SYSTEM: DesignSystem = 'apple';
