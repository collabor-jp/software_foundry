import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { AppLogView, Project } from '../../shared/types.js';
import { APP_BASE_IMAGE, APP_PORT_BASE, APP_REPOSITORY, APPS_DIR, AWS_REGION, BUILDS_DIR, CONTAINER_PREFIX, INFRA_MODE, PROXY_CONTAINER, PROXY_DIR } from './config.js';
import { appAiEnv, envArgs } from './appAi.js';
import { ecrLogin } from './aws.js';
import { nowIso } from './dates.js';
import { log, logError, run, runAsync } from './log.js';
import { answers } from './preview.js';
import * as ws from './workspace.js';

// ===== 公開中のアプリ（FR-82・FR-109。B-039・docs/design-architecture.md 3.1.「作ったアプリの公開」） =====
// 作ったアプリを Node の小さなイメージにまとめ、ソフトウェアファウンドリの EC2 の上のコンテナとして動かし、リバースプロキシの下に公開する
const START_TIMEOUT_MS = 180_000;
const LOG_LINES = 500;
// 処理中のモーダルの行（docs/design-features.md の処理の一覧「デプロイする」）
export const DEPLOY_LINES = ['アプリのイメージの作成', 'ECR への保存', '公開中のアプリの入れ替え'];
const nameOf = (projectId: number) => `${CONTAINER_PREFIX}-app-p${projectId}`;
export const portOf = (projectId: number) => APP_PORT_BASE + projectId;
const dataDir = (publicName: string) => path.join(APPS_DIR, publicName);
const confFile = (projectId: number) => path.join(PROXY_DIR, `p${projectId}.conf`);
// env: docker run の -e 名前 で渡す値（引数に値を書かない。B-194）
const docker = (args: string[], input?: string, env?: Record<string, string>): string => run('docker', args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], input, env: env && { ...process.env, ...env } }).trim();
// B-119 時間のかかるもの（イメージの作成・push）は、待つあいだもほかの要求に答えるように非同期で流す
const dockerAsync = async (args: string[], input?: string) => (await runAsync('docker', args, { input })).trim();
type Published = Project & { publicName: string; publicPath: string };

// 公開した URL。リバースプロキシがあれば（AWS の環境・Compose のテスト）パスだけ、なければ（npm run dev）コンテナの番号に直接
export function urlOf(p: Project): string | null {
  if (!p.publicPath) return null;
  return PROXY_CONTAINER ? `${p.publicPath}/` : `http://localhost:${portOf(p.id)}${p.publicPath}/`;
}

// イメージを作る → ECR に置く → 入れ替える。区切りごとに呼ぶ側が処理中のモーダルの行を進める
// p はデプロイする名前とパス（BR-34。初めてのときはソフトウェアファウンドリが決めたもの。B-097）
export async function deploy(p: Published, version: string, enter: (line: string) => Promise<void>): Promise<string> {
  const tag = `${p.publicName}-${version}`;
  const image = INFRA_MODE === 'aws' ? `${APP_REPOSITORY}:${tag}` : `${CONTAINER_PREFIX}-apps:${tag}`;
  if (INFRA_MODE === 'aws' && !APP_REPOSITORY) throw new Error('APP_REPOSITORY（作ったアプリの ECR のリポジトリ）が設定されていません');

  await enter(DEPLOY_LINES[0]);
  await buildImage(p.id, image);
  await enter(DEPLOY_LINES[1]);
  if (INFRA_MODE === 'aws') await pushImage(image);
  await enter(DEPLOY_LINES[2]);
  await swap(p, image);
  await writeRoute(p);
  log(`アプリを公開しました project=${p.id} image=${tag} path=${p.publicPath}/`);
  return tag;
}

async function buildImage(projectId: number, image: string): Promise<void> {
  if (!ws.exists(projectId, 'app/package.json')) throw new Error('作ったアプリに app/package.json がありません');
  const dir = path.join(BUILDS_DIR, `p${projectId}`);
  fs.rmSync(dir, { recursive: true, force: true });
  // 依存関係と、プレビューで書いたデータは入れない
  const app = path.join(ws.dir(projectId), 'app');
  fs.cpSync(app, dir, { recursive: true, filter: (src) => !/^(node_modules|data)([/\\]|$)/.test(path.relative(app, src)) });
  try {
    // 依存関係は、ベースのイメージと同じ OS のコンテナで、隔離のネットワークから入れる（ビルドの中では外に出ない。docs/security.md 7.4.）
    // 入れるときと動かすときで CPU の種類をそろえる。手元のベースのイメージが別の CPU 向けだと、TypeScript などの CPU ごとの部品が食い違って起動しないため
    const platform = hostPlatform();
    await dockerAsync(['run', '--rm', '--platform', platform, '--memory', '1g', '--cpus', '1', '--network', 'factory-sandbox', '-v', `${dir}:/work`, '-w', '/work', APP_BASE_IMAGE,
      'sh', '-c', '(npm ci --no-audit --no-fund || npm install --no-audit --no-fund) >/dev/null']);
    fs.writeFileSync(path.join(dir, 'Dockerfile'), `FROM ${APP_BASE_IMAGE}\nWORKDIR /app\nCOPY --chown=node:node . .\nUSER node\nCMD ["npm", "start"]\n`);
    await dockerAsync(['build', '-q', '--platform', platform, '-t', image, dir]);
  } catch (e) {
    throw new Error(`アプリのイメージを作れませんでした（${firstLine(e)}）`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// Docker が動いている OS と CPU（linux/arm64 など）
function hostPlatform(): string {
  return docker(['version', '-f', '{{.Server.Os}}/{{.Server.Arch}}']);
}

async function pushImage(image: string): Promise<void> {
  try {
    const { username, password } = await ecrLogin();
    await dockerAsync(['login', '--username', username, '--password-stdin', image.split('/')[0]], password);
    await dockerAsync(['push', '-q', image]);
  } catch (e) {
    throw new Error(`ECR に置けませんでした（${firstLine(e)}）`);
  }
}

// env: 作ったアプリの生成 AI の接続（名前だけを引数にし、値は docker のプロセスの環境から渡す。B-194）
function runArgs(published: Published, image: string, env: Record<string, string>): string[] {
  // AWS の環境では、ログを CloudWatch Logs に送る。画面では docker logs（dual logging）で読む（FR-112。B-060）
  const logging = INFRA_MODE === 'aws'
    ? ['--log-driver', 'awslogs', '--log-opt', `awslogs-region=${AWS_REGION}`, '--log-opt', 'awslogs-group=factory-apps', '--log-opt', 'awslogs-create-group=true', '--log-opt', `awslogs-stream=${nameOf(published.id)}`]
    : [];
  // 作ったアプリのデータは版をまたいで残す（作ったアプリの決まり「書くデータは app/data/ に置く」）。ホストの 127.0.0.1 にだけ公開する
  return ['run', '-d', '--name', nameOf(published.id), '--restart', 'unless-stopped', '--memory', '512m', '--cpus', '1', '--network', 'factory-sandbox', ...logging,
    '-p', `127.0.0.1:${portOf(published.id)}:3000`, '-e', 'PORT=3000', '-e', `BASE_PATH=${published.publicPath}`, ...envArgs(env), '-v', `${dataDir(published.publicName)}:/app/data`, image];
}

async function swap(p: Published, image: string): Promise<void> {
  const name = nameOf(p.id);
  // B-194 作ったアプリの生成 AI の接続
  const env = await appAiEnv(p.id);
  let before = '';
  try { before = docker(['inspect', '-f', '{{.Config.Image}}', name]); } catch { /* まだ公開していない */ }
  try { docker(['rm', '-f', name]); } catch { /* なければよい */ }
  fs.mkdirSync(dataDir(p.publicName), { recursive: true });
  // コンテナの中は node の利用者（1000）で動くので、データのフォルダに書けるようにする（開発のパソコンでは変えられなくてもよい）
  try { fs.chownSync(dataDir(p.publicName), 1000, 1000); } catch { /* root でないとき */ }
  docker(runArgs(p, image, env), undefined, env);
  const tail = await waitStarted(p.id);
  if (tail === null) return;
  log(`公開するアプリが起動しませんでした project=${p.id}\n${tail}`, 'error');
  try { docker(['rm', '-f', name]); } catch { /* なければよい */ }
  // 前の版を動かし直す
  try {
    if (before) {
      docker(runArgs(p, before, env), undefined, env);
    }
  } catch (e) { logError(`前の版に戻せませんでした project=${p.id}`, e); }
  throw new Error('作ったアプリが起動しませんでした（ログはシステム管理のコンソールにあります）');
}

// 応答したら null、止まったか応答しなければコンテナのログの最後
async function waitStarted(projectId: number): Promise<string | null> {
  const name = nameOf(projectId);
  const until = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < until) {
    if (await answers(portOf(projectId))) return null;
    if (docker(['inspect', '-f', '{{.State.Running}}', name]) !== 'true') break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  try {
    return run('sh', ['-c', `docker logs --tail 60 ${name} 2>&1`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch {
    return '';
  }
}

// ===== 公開中のアプリのログ（FR-112。B-060） =====
// いまの版のコンテナのログの最後の 500 行。中身はソフトウェアファウンドリのログ（コンソール）に出さない（BR-24・docs/security.md 7.3.）
export function appLogs(projectId: number): AppLogView {
  const name = nameOf(projectId);
  const args = ['logs', '--tail', String(LOG_LINES), '--timestamps', name];
  const r = spawnSync('docker', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  log(`$ docker ${args.join(' ')} → ${r.status ?? 'error'}`, 'cmd');
  if (r.status !== 0) {
    if (/no such container/i.test(r.stderr ?? '')) return { deployed: false, lines: [] };
    throw new Error(`公開中のアプリのログを読めませんでした（${String(r.stderr || r.error?.message || '').trim().split('\n')[0].slice(0, 300)}）`);
  }
  // 標準出力と標準エラーは別々に返るので、時刻でまとめて並べる（同じ時刻は元の順のまま）
  const lines = `${r.stdout}${r.stdout.endsWith('\n') || !r.stdout ? '' : '\n'}${r.stderr}`.split('\n').filter(Boolean).map((l) => {
    const sp = l.indexOf(' ');
    const t = Date.parse(l.slice(0, sp));
    return { t: Number.isNaN(t) ? 0 : t, at: Number.isNaN(t) ? '' : nowIso(new Date(t)), text: l.slice(sp + 1) };
  });
  lines.sort((a, b) => a.t - b.t);
  return { deployed: true, lines: lines.slice(-LOG_LINES).map(({ at, text }) => ({ at, text })) };
}

// ===== リバースプロキシの振り分け（infra/nginx.conf.template が data/proxy/*.conf を読む） =====
// ソフトウェアファウンドリのクッキーを外し（$app_cookie）、ソフトウェアファウンドリに効く見出しを外し、クッキーの Path をこのアプリの下にする（docs/security.md 7.1.）
export async function writeRoute(p: Project): Promise<void> {
  if (!PROXY_CONTAINER || !p.publicPath) return;
  const at = p.publicPath;
  fs.mkdirSync(PROXY_DIR, { recursive: true });
  fs.writeFileSync(confFile(p.id), `# ${nameOf(p.id)}（ソフトウェアファウンドリが書く。B-039）
location = ${at} {
  return 301 ${at}/$is_args$args;
}
location ${at}/ {
  proxy_pass http://127.0.0.1:${portOf(p.id)};
  proxy_http_version 1.1;
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $http_x_forwarded_proto;
  proxy_set_header Cookie $app_cookie;
  proxy_hide_header Service-Worker-Allowed;
  proxy_hide_header Clear-Site-Data;
  proxy_cookie_path ~^.*$ ${at}/;
}
`);
  await reloadProxy();
}

function removeRoute(projectId: number): void {
  if (!fs.existsSync(confFile(projectId))) return;
  fs.rmSync(confFile(projectId));
  void reloadProxy();
}

// nginx は HUP を受けると、読み直しを待たずに戻る。新しいワーカが立ち上がり、前のワーカが受け付けをやめる（is shutting down になるか、終わる）までは、
// 新しい接続を前の振り分けで受けることがあるので、そこまで待つ（B-066）
const PROXY_RELOAD_TIMEOUT_MS = 10_000;
const proxyWorkers = (): string[] => docker(['exec', PROXY_CONTAINER, 'ps', '-o', 'pid,args']).split('\n')
  .filter((l) => /nginx: worker process$/.test(l)).map((l) => l.trim().split(/\s+/)[0]);
const reloaded = (before: string[]): boolean => {
  const now = proxyWorkers();
  return now.length > 0 && now.every((w) => !before.includes(w));
};
// 失敗しても投げない（振り分けを書いたことは取り消さず、ログに出す）
async function reloadProxy(): Promise<void> {
  if (!PROXY_CONTAINER) return;
  try {
    const before = proxyWorkers();
    docker(['kill', '-s', 'HUP', PROXY_CONTAINER]);
    for (const until = Date.now() + PROXY_RELOAD_TIMEOUT_MS; !reloaded(before); await new Promise((r) => setTimeout(r, 200))) {
      if (Date.now() > until) throw new Error('新しいワーカが立ち上がりません（振り分けの設定の誤りなど）');
    }
  } catch (e) { logError('リバースプロキシに振り分けを読み直させる', e); }
}

// B-194 作ったアプリの生成 AI の接続を変えたら、いまの版のイメージのまま、新しい接続で動かし直す（公開していなければ何もしない）
export async function rerunApp(project: Project): Promise<void> {
  const { publicName, publicPath } = project;
  let image = '';
  try {
    image = docker(['inspect', '-f', '{{.Config.Image}}', nameOf(project.id)]);
  } catch {
    return;
  }
  if (publicName && publicPath) {
    await swap({ ...project, publicName, publicPath }, image);
    log(`公開中のアプリを新しい接続で動かし直しました project=${project.id}`);
  }
}

// ===== アーカイブ・削除（BR-27・BR-32） =====
export function stopApp(projectId: number): void {
  try { docker(['stop', nameOf(projectId)]); log(`公開中のアプリを止めました project=${projectId}`); } catch { /* 公開していない */ }
}
export function startApp(projectId: number): void {
  try { docker(['start', nameOf(projectId)]); log(`公開中のアプリを動かし直しました project=${projectId}`); } catch { /* 公開していない */ }
}
// データのフォルダの名前を変えて残す。変えられなければ、何も消さずに投げる
export function retireApp(p: Project, suffix: string): void {
  if (!p.publicName) return;
  const from = dataDir(p.publicName);
  if (fs.existsSync(from)) fs.renameSync(from, path.join(APPS_DIR, `${p.publicName}-deleted-${suffix}`));
  try { docker(['rm', '-f', nameOf(p.id)]); } catch { /* なければよい */ }
  removeRoute(p.id);
  log(`公開中のアプリを消し、データを残しました project=${p.id}`);
}

// サンプルデータを入れ直すときに、前のデータベースの公開中のアプリを消す
export function removeAllApps(): void {
  try {
    const ids = docker(['ps', '-aq', '--filter', `name=${CONTAINER_PREFIX}-app-`]).split('\n').filter(Boolean);
    if (ids.length) docker(['rm', '-f', ...ids]);
  } catch { /* Docker がないとき */ }
}

const firstLine = (e: unknown) => String((e as { stderr?: string }).stderr || (e as Error).message || e).trim().split('\n').slice(-1)[0].slice(0, 300);
