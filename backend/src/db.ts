import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import type { JobSummary } from '../../shared/types.js';
import { DB_PATH } from './config.js';

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// リリース（デプロイした版。B-039）。前のデータベースを移すときにも使う
const NEW_RELEASES = `CREATE TABLE releases (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  version TEXT NOT NULL CHECK (version GLOB 'v[0-9]*.[0-9]*.[0-9]*'),
  image_tag TEXT,
  deployed_at TEXT,
  opened INTEGER NOT NULL DEFAULT 0 CHECK (opened IN (0, 1)),
  checked INTEGER NOT NULL DEFAULT 0 CHECK (checked IN (0, 1)),
  acceptance_ack INTEGER NOT NULL DEFAULT 0 CHECK (acceptance_ack IN (0, 1)),
  released_at TEXT,
  UNIQUE (project_id, version),
  CHECK (checked = 0 OR opened = 1)
);`;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  login_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 50),
  role TEXT NOT NULL CHECK (role IN ('member', 'admin')),
  password_hash TEXT NOT NULL,
  must_change_password INTEGER NOT NULL DEFAULT 1 CHECK (must_change_password IN (0, 1)),
  created_on TEXT NOT NULL,
  totp_secret TEXT, -- B-152 2 段階認証の鍵（Base32）
  totp_enabled INTEGER NOT NULL DEFAULT 0 CHECK (totp_enabled IN (0, 1)),
  disabled INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0, 1)) -- B-002 無効の利用者（消さずにログインだけ止める）
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL,
  totp_ok INTEGER NOT NULL DEFAULT 0 CHECK (totp_ok IN (0, 1)) -- B-152 2 段階認証のコードを確かめた
);
CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY,
  folder TEXT NOT NULL DEFAULT '' CHECK (folder NOT GLOB '*[^A-Za-z0-9_-]*'),
  app_name TEXT NOT NULL DEFAULT '',
  owner_id INTEGER NOT NULL REFERENCES users(id),
  started_at TEXT NOT NULL,
  step INTEGER NOT NULL DEFAULT 1 CHECK (step BETWEEN 1 AND 6),
  stage INTEGER NOT NULL DEFAULT 0 CHECK (stage >= 0),
  checked INTEGER NOT NULL DEFAULT 0 CHECK (checked IN (0, 1)),
  density TEXT CHECK (density IN ('min', 'std', 'full')),
  design_system TEXT CHECK (design_system IN ('apple', 'material', 'digital', 'spindle')),
  proto_version INTEGER NOT NULL DEFAULT 0 CHECK (proto_version >= 0),
  preview_opened INTEGER NOT NULL DEFAULT 0 CHECK (preview_opened IN (0, 1)),
  failing_acceptance INTEGER NOT NULL DEFAULT 0 CHECK (failing_acceptance >= 0),
  released_version TEXT,
  public_name TEXT,
  public_path TEXT,
  review_round INTEGER NOT NULL DEFAULT 0,
  test_round INTEGER NOT NULL DEFAULT 0,
  review_skipped INTEGER NOT NULL DEFAULT 0 CHECK (review_skipped IN (0, 1)), -- B-095 6. でレビューをスキップした
  review_fixes INTEGER NOT NULL DEFAULT 0 CHECK (review_fixes >= 0), -- B-101 いまのレビューの段階で、修正ともう一度のレビューを終えた回数
  review_choice TEXT, -- B-101 6. で選んだレビューの対象と範囲（もう一度のレビューで使う）
  review_ack INTEGER NOT NULL DEFAULT 0 CHECK (review_ack IN (0, 1)), -- B-138 リリースの段階で、レビューの状況を確かめた（BR-42）
  test_ack INTEGER NOT NULL DEFAULT 0 CHECK (test_ack IN (0, 1)), -- B-138 テストの状況を確かめた（BR-42）
  repo_url TEXT,
  updated_at TEXT NOT NULL,
  archived_at TEXT,
  intro_seen TEXT NOT NULL DEFAULT '[]',
  auto_mode INTEGER NOT NULL DEFAULT 0 CHECK (auto_mode IN (0, 1)),
  auto_inputs TEXT,
  auto_status TEXT CHECK (auto_status IN ('running', 'waiting', 'stopping', 'stopped', 'done')),
  auto_reason TEXT,
  ai_model TEXT, -- B-174 作った人が選んだモデル（空なら使う接続のモデル）
  app_features TEXT NOT NULL DEFAULT '[]' -- B-181 作るアプリの汎用的な機能
);
CREATE UNIQUE INDEX IF NOT EXISTS projects_folder ON projects(folder) WHERE folder <> '';
CREATE TABLE IF NOT EXISTS project_files (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  kind TEXT NOT NULL CHECK (kind IN ('draft', 'data')),
  file_name TEXT NOT NULL,
  size INTEGER NOT NULL CHECK (size BETWEEN 1 AND 20971520),
  uploaded_at TEXT NOT NULL,
  analysis TEXT, -- B-177 チェックで AI が作った要約
  note TEXT, -- B-177 業務担当者の補足説明
  UNIQUE (project_id, kind, file_name)
);
CREATE TABLE IF NOT EXISTS data_sheets (
  id INTEGER PRIMARY KEY,
  file_id INTEGER NOT NULL REFERENCES project_files(id) ON DELETE CASCADE,
  sheet TEXT NOT NULL,
  columns TEXT NOT NULL,
  row_count INTEGER NOT NULL CHECK (row_count >= 0)
);
CREATE TABLE IF NOT EXISTS questions (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  scene TEXT NOT NULL CHECK (scene IN ('interview', 'specs')),
  no INTEGER NOT NULL CHECK (no >= 1),
  category TEXT NOT NULL,
  text TEXT NOT NULL,
  options TEXT NOT NULL,
  answer TEXT,
  answered_at TEXT,
  phase TEXT CHECK (phase IN ('1→10', '10→100')), -- B-183 4. の実施するフェーズ
  UNIQUE (project_id, scene, no)
);
CREATE TABLE IF NOT EXISTS history (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  at TEXT NOT NULL,
  step INTEGER NOT NULL CHECK (step BETWEEN 1 AND 6),
  stage INTEGER NOT NULL CHECK (stage >= 0),
  text TEXT NOT NULL,
  commit_sha TEXT NOT NULL,
  snapshot TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS history_project_at ON history(project_id, at DESC);
${NEW_RELEASES.replace('CREATE TABLE', 'CREATE TABLE IF NOT EXISTS')}
CREATE TABLE IF NOT EXISTS improvements (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  backlog_no TEXT NOT NULL CHECK (backlog_no GLOB 'B-[0-9][0-9][0-9]*'),
  text TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('plan', 'built', 'pending', 'released')),
  plan_full TEXT NOT NULL DEFAULT '',
  plan_fixes INTEGER NOT NULL DEFAULT 0 CHECK (plan_fixes >= 0),
  checked INTEGER NOT NULL DEFAULT 0 CHECK (checked IN (0, 1)),
  next TEXT CHECK (next IN ('review', 'another')),
  release_id INTEGER REFERENCES releases(id),
  base_sha TEXT, -- B-092 取り組み始めたときの作業場所の HEAD（6. のレビューの差分の起点）
  CHECK (checked = 1 OR next IS NULL)
);
CREATE TABLE IF NOT EXISTS step_times (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  step INTEGER NOT NULL CHECK (step BETWEEN 1 AND 6),
  improvement_id INTEGER REFERENCES improvements(id),
  started_at TEXT NOT NULL,
  ended_at TEXT CHECK (ended_at IS NULL OR ended_at > started_at)
);
CREATE TABLE IF NOT EXISTS review_items (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  kind TEXT NOT NULL CHECK (kind IN ('specs', 'plan')),
  idx INTEGER NOT NULL CHECK (idx >= 0),
  title TEXT NOT NULL,
  path TEXT NOT NULL,
  UNIQUE (project_id, kind, idx)
);
CREATE TABLE IF NOT EXISTS proposals (
  id INTEGER PRIMARY KEY,
  review_item_id INTEGER NOT NULL REFERENCES review_items(id),
  ask TEXT NOT NULL,
  changes TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('proposed', 'applied', 'rejected'))
);
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'done', 'failed')),
  percent INTEGER NOT NULL DEFAULT 0 CHECK (percent BETWEEN 0 AND 100),
  count INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0),
  scale INTEGER NOT NULL DEFAULT 0 CHECK (scale >= 0),
  model TEXT,
  expected_sec INTEGER NOT NULL DEFAULT 1 CHECK (expected_sec >= 1),
  lines TEXT NOT NULL DEFAULT '[]',
  activity TEXT,
  result TEXT,
  error TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS jobs_one_running ON jobs(project_id) WHERE status = 'running';
CREATE TABLE IF NOT EXISTS job_events (
  id INTEGER PRIMARY KEY,
  job_id INTEGER NOT NULL REFERENCES jobs(id),
  level TEXT NOT NULL CHECK (level IN ('line', 'activity')),
  text TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS job_events_job ON job_events(job_id);
CREATE TABLE IF NOT EXISTS findings (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  round INTEGER NOT NULL CHECK (round >= 1),
  kind TEXT NOT NULL CHECK (kind IN ('review', 'test')),
  code TEXT NOT NULL,
  text TEXT NOT NULL,
  why TEXT NOT NULL,
  is_acceptance INTEGER NOT NULL DEFAULT 0 CHECK (is_acceptance IN (0, 1)),
  action TEXT NOT NULL DEFAULT 'fix' CHECK (action IN ('fix', 'skip')),
  result TEXT,
  backlog_no TEXT,
  CHECK (is_acceptance = 0 OR action = 'fix')
);
-- BR-37 テストケースごとの結果（通ったものも持つ。B-103）
CREATE TABLE IF NOT EXISTS test_results (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  round INTEGER NOT NULL CHECK (round >= 1),
  code TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('acceptance', 'smoke')),
  text TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('passed', 'failed', 'missing')),
  why TEXT,
  listed INTEGER NOT NULL DEFAULT 1 CHECK (listed IN (0, 1))
);
CREATE INDEX IF NOT EXISTS test_results_round ON test_results(project_id, round);
-- B-162 AI サービスへの接続に使うプロキシ（1 行だけ。使わないときは行がない）。パスワードは Secrets Manager（secret_ref）
CREATE TABLE IF NOT EXISTS proxy_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  host TEXT NOT NULL, -- B-165 ホストとポート番号を分けて持つ
  port INTEGER NOT NULL CHECK (port BETWEEN 1 AND 65535),
  username TEXT,
  secret_ref TEXT,
  updated_by INTEGER NOT NULL REFERENCES users(id),
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS github_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1), -- B-167 GitHub を使うかどうかと Organization。トークンの値は Secrets Manager
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  org TEXT,
  secret_ref TEXT,
  use_proxy INTEGER NOT NULL DEFAULT 0 CHECK (use_proxy IN (0, 1)), -- B-163 タブ「プロキシ」のプロキシに通す
  updated_by INTEGER NOT NULL REFERENCES users(id),
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_settings (
  id INTEGER PRIMARY KEY, -- B-170 名前を付けた接続（いくつでも）
  name TEXT NOT NULL UNIQUE,
  provider TEXT NOT NULL CHECK (provider IN ('foundry', 'anthropic')), -- B-062 どちらも Claude Agent SDK で動かす
  active INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0, 1)), -- B-109 ソフトウェアファウンドリが使う接続（1 行だけ。BR-26）
  endpoint TEXT, -- Microsoft Foundry のエンドポイント（B-159）
  model TEXT NOT NULL, -- Microsoft Foundry では使うデプロイ
  models TEXT, -- B-109 接続を確かめたときに Models API で取ったモデルの ID（JSON の配列）。Microsoft Foundry は入れたデプロイ名の一覧（B-159）
  api_version TEXT, -- B-159 Microsoft Foundry の api-version（空なら 2024-10-21）
  api_format TEXT CHECK (api_format IN ('openai', 'anthropic')), -- B-170 Microsoft Foundry の接続方式（空は openai）
  use_proxy INTEGER NOT NULL DEFAULT 0 CHECK (use_proxy IN (0, 1)), -- B-170 タブ「プロキシ」のプロキシに通す
  secret_ref TEXT NOT NULL,
  updated_by INTEGER NOT NULL REFERENCES users(id),
  updated_at TEXT NOT NULL,
  verified_at TEXT,
  verify_error TEXT,
  CHECK (provider <> 'foundry' OR endpoint LIKE 'https://%')
);
CREATE TABLE IF NOT EXISTS app_ai_settings (
  id INTEGER PRIMARY KEY, -- B-194 作ったアプリが使う生成 AI の接続（FR-141）。API キーの値は Secrets Manager
  project_id INTEGER NOT NULL UNIQUE REFERENCES projects(id),
  provider TEXT NOT NULL CHECK (provider IN ('anthropic', 'foundry')),
  endpoint TEXT,
  model TEXT NOT NULL,
  secret_ref TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (provider <> 'foundry' OR endpoint LIKE 'https://%')
);
`;
db.exec(SCHEMA);
// B-082 プロジェクトごとの生成 AI の接続（B-076）をなくす。プロジェクトの接続の API キーは、起動したときに消す（dropProjectAiSecrets）。
// 1. にいるプロジェクトの段階は、なくした段階「生成 AI の接続」の分だけ前にずらす（1〜4 → 1・1・2・3）
export const droppedProjectAiSecrets: string[] = [];
if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'project_ai_settings'").get()) {
  db.transaction(() => {
    for (const r of db.prepare("SELECT secret_ref FROM project_ai_settings WHERE source = 'own' AND secret_ref IS NOT NULL").all() as { secret_ref: string }[]) droppedProjectAiSecrets.push(r.secret_ref);
    db.prepare('UPDATE projects SET stage = stage - 1 WHERE step = 1 AND stage >= 2').run();
    db.exec('DROP TABLE project_ai_settings');
  })();
}
// B-165 B-162 の proxy_settings（url に http://ホスト:ポート）は、host と port に分けて作り直す
if ((db.prepare('PRAGMA table_info(proxy_settings)').all() as { name: string }[]).some((x) => x.name === 'url')) {
  db.transaction(() => {
    const old = db.prepare('SELECT * FROM proxy_settings').all() as { id: number; url: string; username: string | null; secret_ref: string | null; updated_by: number; updated_at: string }[];
    db.exec('DROP TABLE proxy_settings');
    db.exec(SCHEMA.slice(SCHEMA.indexOf('CREATE TABLE IF NOT EXISTS proxy_settings'), SCHEMA.indexOf('CREATE TABLE IF NOT EXISTS github_settings')));
    for (const r of old) {
      const u = new URL(r.url);
      db.prepare('INSERT INTO proxy_settings (id, host, port, username, secret_ref, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(r.id, u.hostname, Number(u.port) || 80, r.username, r.secret_ref, r.updated_by, r.updated_at);
    }
  })();
}
// 列を足す前に作ったデータベースにも、アーカイブした日時の列を足す（B-003）
if (!(db.prepare('PRAGMA table_info(projects)').all() as { name: string }[]).some((x) => x.name === 'archived_at')) db.exec('ALTER TABLE projects ADD COLUMN archived_at TEXT');
// 始めた日を日時で持つ（B-042）。前のデータベースの日付は 00:00 の日時に直す
if ((db.prepare('PRAGMA table_info(projects)').all() as { name: string }[]).some((x) => x.name === 'started_on')) {
  db.exec("ALTER TABLE projects RENAME COLUMN started_on TO started_at; UPDATE projects SET started_at = started_at || 'T00:00:00+09:00' WHERE length(started_at) = 10");
}
// 説明を見せたステップの列を足す（B-044）。前からあるプロジェクトは、いまのステップまでを見せたものとする（BR-31）
if (!(db.prepare('PRAGMA table_info(projects)').all() as { name: string }[]).some((x) => x.name === 'intro_seen')) {
  db.exec("ALTER TABLE projects ADD COLUMN intro_seen TEXT NOT NULL DEFAULT '[]'");
  const up = db.prepare('UPDATE projects SET intro_seen = ? WHERE id = ?');
  for (const r of db.prepare('SELECT id, step FROM projects').all() as { id: number; step: number }[]) up.run(JSON.stringify(Array.from({ length: r.step }, (_, i) => i + 1)), r.id);
}
// いまの作業の列を足す（B-031）
if (!(db.prepare('PRAGMA table_info(projects)').all() as { name: string }[]).some((x) => x.name === 'review_skipped')) db.exec('ALTER TABLE projects ADD COLUMN review_skipped INTEGER NOT NULL DEFAULT 0 CHECK (review_skipped IN (0, 1))'); // B-095
if (!(db.prepare('PRAGMA table_info(projects)').all() as { name: string }[]).some((x) => x.name === 'review_fixes')) db.exec('ALTER TABLE projects ADD COLUMN review_fixes INTEGER NOT NULL DEFAULT 0 CHECK (review_fixes >= 0); ALTER TABLE projects ADD COLUMN review_choice TEXT'); // B-101
if (!(db.prepare('PRAGMA table_info(improvements)').all() as { name: string }[]).some((x) => x.name === 'base_sha')) db.exec('ALTER TABLE improvements ADD COLUMN base_sha TEXT'); // B-092
if (!(db.prepare('PRAGMA table_info(jobs)').all() as { name: string }[]).some((x) => x.name === 'activity')) db.exec('ALTER TABLE jobs ADD COLUMN activity TEXT');
// 処理数の列を足す（B-046）
if (!(db.prepare('PRAGMA table_info(jobs)').all() as { name: string }[]).some((x) => x.name === 'count')) db.exec('ALTER TABLE jobs ADD COLUMN count INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0)');
// 規模・モデル・見込み時間の列を足す（B-116）。前の処理は規模 0（記録なし）にして、見込みに使わない
if (!(db.prepare('PRAGMA table_info(jobs)').all() as { name: string }[]).some((x) => x.name === 'scale')) {
  db.exec('ALTER TABLE jobs ADD COLUMN scale INTEGER NOT NULL DEFAULT 0 CHECK (scale >= 0); ALTER TABLE jobs ADD COLUMN model TEXT; ALTER TABLE jobs ADD COLUMN expected_sec INTEGER NOT NULL DEFAULT 1 CHECK (expected_sec >= 1)');
}
// 指摘の結果をピルの短い文にした（B-089）。前のデータベースの結果も書き換える
db.exec(`UPDATE findings SET result = '修正済み' WHERE result = '直しました';
  UPDATE findings SET result = '修正できず' WHERE result = '直せませんでした';
  UPDATE findings SET result = '修正しない（' || backlog_no || '）' WHERE result = '修正しないことにしました（バックログに記録しました）' AND backlog_no IS NOT NULL`);

// 「内容を確認」の ✓ をなくした（B-054）。前のデータベースからも列を消す
if ((db.prepare('PRAGMA table_info(review_items)').all() as { name: string }[]).some((x) => x.name === 'checked')) db.exec('ALTER TABLE review_items DROP COLUMN checked');
// テストケースの一覧を画面で直さなくなった（B-102）。前のデータベースからも列を消す
if ((db.prepare('PRAGMA table_info(projects)').all() as { name: string }[]).some((x) => x.name === 'tests_changed')) db.exec('ALTER TABLE projects DROP COLUMN tests_changed');
// テストをアプリの作成で作るようにし、テストの段階の「テストの作成」をなくした（B-121）。前のデータベースからも列を消す
if ((db.prepare('PRAGMA table_info(projects)').all() as { name: string }[]).some((x) => x.name === 'tests_created')) db.exec('ALTER TABLE projects DROP COLUMN tests_created');
// サマリを AI に作らせなくした（B-073）。前のデータベースからも列を消す
if ((db.prepare('PRAGMA table_info(review_items)').all() as { name: string }[]).some((x) => x.name === 'summary')) db.exec('ALTER TABLE review_items DROP COLUMN summary; ALTER TABLE review_items DROP COLUMN points');

// 配布版をやめ、リリースはデプロイだけにした（B-039）。前のデータベースの releases から配布版の列を消し、公開する URL の名前とパスの列を足す
if (!(db.prepare('PRAGMA table_info(projects)').all() as { name: string }[]).some((x) => x.name === 'public_name')) db.exec('ALTER TABLE projects ADD COLUMN public_name TEXT; ALTER TABLE projects ADD COLUMN public_path TEXT');
// 公開する URL はソフトウェアファウンドリが決め、変えない（BR-34。B-097）。管理者が登録したアプリのパスと、転送している前のパス（B-061）をなくす
db.exec('DROP TABLE IF EXISTS app_paths');
db.exec('DROP TABLE IF EXISTS deploy_targets'); // B-108 デプロイ先をなくした
if ((db.prepare('PRAGMA table_info(projects)').all() as { name: string }[]).some((x) => x.name === 'previous_path')) db.exec('ALTER TABLE projects DROP COLUMN previous_path');
if ((db.prepare('PRAGMA table_info(releases)').all() as { name: string }[]).some((x) => x.name === 'target')) {
  // improvements が releases を参照するので、作り直すあいだは外部キーの確かめを止める（トランザクションの外でしか変えられない）
  db.pragma('foreign_keys = OFF');
  db.transaction(() => {
    // 新しい表を別の名前で作ってから名前を変える（前の表の名前を変えると、improvements の参照もその名前に書き換わるため）
    db.exec(`${NEW_RELEASES.replace('CREATE TABLE releases', 'CREATE TABLE releases_new')};
      INSERT INTO releases_new (id, project_id, version, opened, checked, acceptance_ack, released_at)
        SELECT id, project_id, version, downloaded, checked, acceptance_ack, released_at FROM releases;
      DROP TABLE releases;
      ALTER TABLE releases_new RENAME TO releases;`);
  })();
  db.pragma('foreign_keys = ON');
}
// B-170 接続に名前を付けて複数持つ形にする。B-062 より前の deployment の列・B-109 より前の target の形は引き継がない（2026-12-25 の利用企業の答え）。
// B-109 のプロバイダごとの形は、名前を付けた接続として引き継ぐ（開発企業の環境）。API キーは起動したときに消す（ai/provider.ts の dropAppSetting）
export const droppedAiSecrets: string[] = [];
if (!(db.prepare('PRAGMA table_info(ai_settings)').all() as { name: string }[]).some((x) => x.name === 'name')) {
  db.transaction(() => {
    // 開発企業の環境の B-109 の形（プロバイダごとに 1 行）は、プロバイダの名前を付けた接続として引き継ぐ。デプロイで AI の接続が消えて止まらないように。
    // Microsoft Foundry のベース URL（…/anthropic）は Anthropic の形の窓口なので、接続方式を Anthropic の形にする
    const cols = (db.prepare('PRAGMA table_info(ai_settings)').all() as { name: string }[]).map((x) => x.name);
    const keep = cols.includes('provider') && cols.includes('active') && !cols.includes('target') && !cols.includes('deployment');
    for (const r of db.prepare(`SELECT secret_ref FROM ai_settings${keep ? ' WHERE 0' : ''}`).all() as { secret_ref: string }[]) droppedAiSecrets.push(r.secret_ref);
    if (keep) db.exec('ALTER TABLE ai_settings RENAME TO ai_settings_old');
    else db.exec('DROP TABLE ai_settings');
    db.exec(SCHEMA.slice(SCHEMA.indexOf('CREATE TABLE IF NOT EXISTS ai_settings')));
    // B-169 の途中の形（api_version の列がある。利用企業の環境）の Microsoft Foundry は Azure OpenAI の形
    const aoai = cols.includes('api_version');
    if (keep) db.exec(`INSERT INTO ai_settings (name, provider, active, endpoint, model, models, api_version, api_format, use_proxy, secret_ref, updated_by, updated_at, verified_at, verify_error)
        SELECT CASE provider WHEN 'anthropic' THEN 'Anthropic' ELSE 'Microsoft Foundry' END, provider, active, endpoint, model, models, ${aoai ? 'api_version' : 'NULL'},
          CASE provider WHEN 'foundry' THEN '${aoai ? 'openai' : 'anthropic'}' END, 0, secret_ref, updated_by, updated_at, verified_at, verify_error FROM ai_settings_old;
      DROP TABLE ai_settings_old;`);
  })();
}
// B-170 の途中で作ったテーブルに、接続方式の列を足す
if (!(db.prepare('PRAGMA table_info(ai_settings)').all() as { name: string }[]).some((x) => x.name === 'api_format')) {
  db.exec("ALTER TABLE ai_settings ADD COLUMN api_format TEXT CHECK (api_format IN ('openai', 'anthropic'))");
}
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS ai_settings_active ON ai_settings(active) WHERE active = 1');
// B-170 プロキシを通すかは接続ごと（ai_settings.use_proxy）。前のプロキシを使う接続（providers）の列は消す
if ((db.prepare('PRAGMA table_info(proxy_settings)').all() as { name: string }[]).some((x) => x.name === 'providers')) {
  db.exec('ALTER TABLE proxy_settings DROP COLUMN providers');
}
// 自動モードの列を足す（B-058）
if (!(db.prepare('PRAGMA table_info(projects)').all() as { name: string }[]).some((x) => x.name === 'auto_mode')) {
  db.exec(`ALTER TABLE projects ADD COLUMN auto_mode INTEGER NOT NULL DEFAULT 0 CHECK (auto_mode IN (0, 1));
    ALTER TABLE projects ADD COLUMN auto_inputs TEXT;
    ALTER TABLE projects ADD COLUMN auto_status TEXT CHECK (auto_status IN ('running', 'waiting', 'stopping', 'stopped', 'done'));
    ALTER TABLE projects ADD COLUMN auto_reason TEXT`);
}
// B-174 プロジェクトで使うモデル。B-177 ファイルごとの分析結果と補足説明
if (!(db.prepare('PRAGMA table_info(projects)').all() as { name: string }[]).some((x) => x.name === 'ai_model')) db.exec('ALTER TABLE projects ADD COLUMN ai_model TEXT');
if (!(db.prepare('PRAGMA table_info(project_files)').all() as { name: string }[]).some((x) => x.name === 'analysis')) db.exec('ALTER TABLE project_files ADD COLUMN analysis TEXT; ALTER TABLE project_files ADD COLUMN note TEXT');
// B-138 リリースの段階の確かめた ✓（BR-42）
if (!(db.prepare('PRAGMA table_info(projects)').all() as { name: string }[]).some((x) => x.name === 'review_ack')) {
  db.exec('ALTER TABLE projects ADD COLUMN review_ack INTEGER NOT NULL DEFAULT 0 CHECK (review_ack IN (0, 1)); ALTER TABLE projects ADD COLUMN test_ack INTEGER NOT NULL DEFAULT 0 CHECK (test_ack IN (0, 1))');
}
// B-135 5. の段階「動作確認・修正」を「動作確認」「修正」に分けた。前のデータベースの 5. のレビュー・テスト・リリース（3〜5）を 1 つ上げる（履歴の戻す状態も）。1 回だけ
if ((db.pragma('user_version', { simple: true }) as number) < 1) {
  db.transaction(() => {
    db.exec('UPDATE projects SET stage = stage + 1 WHERE step = 5 AND stage >= 3; UPDATE history SET stage = stage + 1 WHERE step = 5 AND stage >= 3');
    const up = db.prepare('UPDATE history SET snapshot = ? WHERE id = ?');
    for (const r of db.prepare('SELECT id, snapshot FROM history').all() as { id: number; snapshot: string }[]) {
      const s = JSON.parse(r.snapshot) as { step?: number; stage?: number };
      if (s.step === 5 && (s.stage ?? 0) >= 3) up.run(JSON.stringify({ ...s, stage: (s.stage ?? 0) + 1 }), r.id);
    }
    db.pragma('user_version = 1');
  })();
}
// B-144 6. の「作って確かめる」を「動作確認」「修正」に分けた。前のデータベースの 6. のレビュー・テスト・リリース（3〜5）を 1 つ上げる（履歴の戻す状態も）。
// 「作って確かめる」（2）にいたものは「動作確認」（2）のまま。1 回だけ
if ((db.pragma('user_version', { simple: true }) as number) < 2) {
  db.transaction(() => {
    db.exec('UPDATE projects SET stage = stage + 1 WHERE step = 6 AND stage >= 3; UPDATE history SET stage = stage + 1 WHERE step = 6 AND stage >= 3');
    const up = db.prepare('UPDATE history SET snapshot = ? WHERE id = ?');
    for (const r of db.prepare('SELECT id, snapshot FROM history').all() as { id: number; snapshot: string }[]) {
      const s = JSON.parse(r.snapshot) as { step?: number; stage?: number };
      if (s.step === 6 && (s.stage ?? 0) >= 3) up.run(JSON.stringify({ ...s, stage: (s.stage ?? 0) + 1 }), r.id);
    }
    db.pragma('user_version = 2');
  })();
}
// B-152 2 段階認証の鍵と、セッションの確かめ済み（前のセッションは 0 になり、コードを入れ直させる）。B-163 GitHub にプロキシを通すか
if (!(db.prepare('PRAGMA table_info(users)').all() as { name: string }[]).some((x) => x.name === 'totp_secret')) {
  db.exec('ALTER TABLE users ADD COLUMN totp_secret TEXT; ALTER TABLE users ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0 CHECK (totp_enabled IN (0, 1))');
}
if (!(db.prepare('PRAGMA table_info(sessions)').all() as { name: string }[]).some((x) => x.name === 'totp_ok')) db.exec('ALTER TABLE sessions ADD COLUMN totp_ok INTEGER NOT NULL DEFAULT 0 CHECK (totp_ok IN (0, 1))');
if (!(db.prepare('PRAGMA table_info(github_settings)').all() as { name: string }[]).some((x) => x.name === 'use_proxy')) db.exec('ALTER TABLE github_settings ADD COLUMN use_proxy INTEGER NOT NULL DEFAULT 0 CHECK (use_proxy IN (0, 1))');
if (!(db.prepare('PRAGMA table_info(projects)').all() as { name: string }[]).some((x) => x.name === 'app_features')) db.exec("ALTER TABLE projects ADD COLUMN app_features TEXT NOT NULL DEFAULT '[]'"); // B-181
if (!(db.prepare('PRAGMA table_info(users)').all() as { name: string }[]).some((x) => x.name === 'disabled')) db.exec('ALTER TABLE users ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0, 1))'); // B-002
if (!(db.prepare('PRAGMA table_info(questions)').all() as { name: string }[]).some((x) => x.name === 'phase')) db.exec("ALTER TABLE questions ADD COLUMN phase TEXT CHECK (phase IN ('1→10', '10→100'))"); // B-183
// B-181 1. に段階「汎用的な機能」（2）を足し、B-182 6. に段階「プロトタイプで確認」（1）を足した。前のデータベースの 1. の 2〜3 と 6. の 1〜6 を 1 つ上げる（履歴の戻す状態も）。
// B-183 4. で文書を作る前に質問があるプロジェクトは、段階「要件・設計に関するインタビュー」（1）にする。1 回だけ
if ((db.pragma('user_version', { simple: true }) as number) < 3) {
  db.transaction(() => {
    const shifted = (step?: number, stage?: number) => (step === 1 && (stage ?? 0) >= 2) || (step === 6 && (stage ?? 0) >= 1);
    db.exec(`UPDATE projects SET stage = stage + 1 WHERE (step = 1 AND stage >= 2) OR (step = 6 AND stage >= 1);
      UPDATE history SET stage = stage + 1 WHERE (step = 1 AND stage >= 2) OR (step = 6 AND stage >= 1);
      UPDATE projects SET stage = 1 WHERE step = 4 AND id IN (SELECT project_id FROM questions WHERE scene = 'specs') AND id NOT IN (SELECT project_id FROM review_items WHERE kind = 'specs')`);
    const up = db.prepare('UPDATE history SET snapshot = ? WHERE id = ?');
    for (const r of db.prepare('SELECT id, snapshot FROM history').all() as { id: number; snapshot: string }[]) {
      const s = JSON.parse(r.snapshot) as { step?: number; stage?: number };
      if (shifted(s.step, s.stage)) up.run(JSON.stringify({ ...s, stage: (s.stage ?? 0) + 1 }), r.id);
    }
    db.pragma('user_version = 3');
  })();
}
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS projects_public_name ON projects(public_name) WHERE public_name IS NOT NULL; CREATE UNIQUE INDEX IF NOT EXISTS projects_public_path ON projects(public_path) WHERE public_path IS NOT NULL");

// JSON の文字列で持つ列と真偽の列は、ここで型に直し、ほかの層に文字列のまま渡さない
const JSON_KEYS = new Set(['columns', 'options', 'points', 'lines', 'changes', 'snapshot', 'result', 'introSeen', 'autoInputs', 'models', 'reviewChoice', 'appFeatures']);
const BOOL_KEYS = new Set(['mustChangePassword', 'checked', 'previewOpened', 'reviewSkipped', 'reviewAck', 'testAck', 'opened', 'acceptanceAck', 'isAcceptance', 'autoMode', 'active', 'listed', 'enabled', 'useProxy', 'totpEnabled', 'totpOk', 'disabled']);
const camel = (k: string) => k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
const snake = (k: string) => k.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());

type Row = Record<string, unknown>;
export type Table = 'users' | 'sessions' | 'projects' | 'project_files' | 'data_sheets' | 'questions' | 'history' | 'step_times'
  | 'review_items' | 'proposals' | 'jobs' | 'job_events' | 'findings' | 'test_results' | 'releases' | 'improvements' | 'ai_settings' | 'proxy_settings' | 'github_settings' | 'app_ai_settings';

function fromDb<T>(row: Row | undefined): T | undefined {
  if (!row) return undefined;
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) {
    const key = camel(k);
    if (JSON_KEYS.has(key) && typeof v === 'string') out[key] = JSON.parse(v);
    else if (BOOL_KEYS.has(key)) out[key] = v === 1;
    else out[key] = v;
  }
  return out as T;
}

function toDb(obj: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    if (JSON_KEYS.has(k) && v !== null) out[snake(k)] = JSON.stringify(v);
    else if (typeof v === 'boolean') out[snake(k)] = v ? 1 : 0;
    else out[snake(k)] = v;
  }
  return out;
}

function whereClause(where: Row): { sql: string; params: unknown[] } {
  const w = toDb(where);
  const keys = Object.keys(w);
  if (!keys.length) return { sql: '', params: [] };
  return {
    sql: ' WHERE ' + keys.map((k) => (w[k] === null ? `${k} IS NULL` : `${k} = ?`)).join(' AND '),
    params: keys.filter((k) => w[k] !== null).map((k) => w[k]),
  };
}

export const tx = <T>(fn: () => T): T => db.transaction(fn)();

export function find<T>(table: Table, where: Row = {}, order = 'rowid'): T[] {
  const w = whereClause(where);
  return db.prepare(`SELECT * FROM ${table}${w.sql} ORDER BY ${order}`).all(...w.params).map((r) => fromDb<T>(r as Row) as T);
}

export function findOne<T>(table: Table, where: Row): T | undefined {
  return find<T>(table, where)[0];
}

export function count(table: Table, where: Row = {}): number {
  const w = whereClause(where);
  return (db.prepare(`SELECT COUNT(*) AS n FROM ${table}${w.sql}`).get(...w.params) as { n: number }).n;
}

export function maxOf(table: Table, column: string, where: Row = {}): number {
  const w = whereClause(where);
  return (db.prepare(`SELECT COALESCE(MAX(${column}), 0) AS n FROM ${table}${w.sql}`).get(...w.params) as { n: number }).n;
}

// FR-101 同じ種類の処理のうち、成功して終わった直近 n 回の処理数の平均（なければ null。B-046）
// 処理数が 0 の行は、処理数を数える前（B-046 より前）に終わった処理なので使わない
// テスト用（AC-110・AC-180）：その種類の処理の実績を見込みに使わないようにする（B-116）
export function forgetJobRates(kind: string): void {
  db.prepare('UPDATE jobs SET scale = 0 WHERE kind = ?').run(kind);
}
// FR-101 全プロジェクトの同じ種類で成功した直近 n 回の「かかった時間（秒）÷ 規模」。sameModel のときは同じモデル（なしを含む）だけ（B-116）
export function recentJobRates(kind: string, model: string | null, sameModel: boolean, n: number): number[] {
  const rows = db.prepare(`SELECT (julianday(finished_at) - julianday(started_at)) * 86400.0 / scale AS r FROM jobs
    WHERE kind = ? AND status = 'done' AND scale > 0 AND finished_at IS NOT NULL ${sameModel ? 'AND model IS ?' : ''} ORDER BY id DESC LIMIT ?`)
    .all(...(sameModel ? [kind, model, n] : [kind, n])) as { r: number }[];
  return rows.map((x) => x.r);
}

// FR-105 処理の履歴の一覧（新しい順）。細かい内容の記録があるかも返す（B-047）
export function jobSummaries(projectId: number): JobSummary[] {
  return (db.prepare(`SELECT id, kind, title, status, error, started_at, finished_at,
    EXISTS (SELECT 1 FROM job_events e WHERE e.job_id = jobs.id) AS has_events
    FROM jobs WHERE project_id = ? ORDER BY id DESC`).all(projectId) as Row[]).map((r) => ({ ...fromDb<JobSummary>(r) as JobSummary, hasEvents: r.has_events === 1 }));
}

// 新しい ID は既存の最大値 + 1（BR-21）
export function insert(table: Table, obj: Row): number {
  const row = toDb(obj);
  if (table !== 'sessions' && row.id === undefined) row.id = maxOf(table, 'id') + 1;
  const keys = Object.keys(row);
  db.prepare(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map((k) => row[k]));
  return Number(row.id ?? 0);
}

export function update(table: Table, where: Row, patch: Row): number {
  const p = toDb(patch);
  const keys = Object.keys(p);
  if (!keys.length) return 0;
  const w = whereClause(where);
  return db.prepare(`UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')}${w.sql}`).run(...keys.map((k) => p[k]), ...w.params).changes;
}

export function remove(table: Table, where: Row): number {
  const w = whereClause(where);
  return db.prepare(`DELETE FROM ${table}${w.sql}`).run(...w.params).changes;
}

// BR-32 プロジェクトを削除する。外部キーの向きに合わせて、参照する側の行から消す（B-051）
export function deleteProjectRows(projectId: number): void {
  tx(() => {
    for (const sql of [
      'DELETE FROM job_events WHERE job_id IN (SELECT id FROM jobs WHERE project_id = ?)',
      'DELETE FROM jobs WHERE project_id = ?',
      'DELETE FROM proposals WHERE review_item_id IN (SELECT id FROM review_items WHERE project_id = ?)',
      'DELETE FROM review_items WHERE project_id = ?',
      'DELETE FROM findings WHERE project_id = ?',
      'DELETE FROM test_results WHERE project_id = ?',
      'DELETE FROM step_times WHERE project_id = ?',
      'DELETE FROM improvements WHERE project_id = ?',
      'DELETE FROM releases WHERE project_id = ?',
      'DELETE FROM history WHERE project_id = ?',
      'DELETE FROM questions WHERE project_id = ?',
      'DELETE FROM project_files WHERE project_id = ?', // data_sheets は ON DELETE CASCADE で消える
      // B-194 API キーは呼ぶ側で消す
      'DELETE FROM app_ai_settings WHERE project_id = ?',
      'DELETE FROM projects WHERE id = ?',
    ]) db.prepare(sql).run(projectId);
  });
}

export function deleteExpiredSessions(now: string): void {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
}

export async function backupTo(file: string): Promise<void> {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await db.backup(file);
}
