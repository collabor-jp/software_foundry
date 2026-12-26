import { log, run, runAsync } from './log.js';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { Octokit } from '@octokit/rest';
import type { BacklogItem, RepoFile } from '../../shared/types.js';
import { CONTAINER_PREFIX, GITHUB_API_URL, GITHUB_ORG, INFRA_MODE, REMOTES, SANDBOX_IMAGE, STARTER_KIT, WORKSPACES } from './config.js';
import { getSecret } from './aws.js';
import { fetchVia, gitProxyUrl } from './ai/proxy.js';
import { netReason } from './net.js';
import { nowIso } from './dates.js';

// git などのコマンドは引数の配列で渡し、文字列をつないでシェルに渡さない
function git(projectId: number, args: string[]): string {
  return run('git', args, { cwd: dir(projectId), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

export function dir(projectId: number): string {
  return path.join(WORKSPACES, `p${projectId}`);
}

// BR-29 データベースだけを作り直すと、前のプロジェクトのフォルダが同じ番号で残る。使い回すと、前のファイルが新しいプロジェクトに出て AI に渡るので、消さずに退避する
function setAside(target: string): void {
  if (!fs.existsSync(target)) return;
  const to = path.join(path.dirname(target), '.orphaned', `${path.basename(target)}-${nowIso().replace(/[:+]/g, '')}`);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.renameSync(target, to);
  log(`残っていたフォルダを退避しました ${path.basename(target)} → .orphaned/${path.basename(to)}`);
}

// 新しいプロジェクトの作業場所を作る
export function init(projectId: number): void {
  const d = dir(projectId);
  setAside(d);
  fs.mkdirSync(d, { recursive: true });
  git(projectId, ['init', '-q', '-b', 'main']);
  git(projectId, ['config', 'user.name', 'ソフトウェアファウンドリ']);
  git(projectId, ['config', 'user.email', 'factory@localhost']);
  ensureIgnore(projectId);
  git(projectId, ['add', '-A']);
  git(projectId, ['commit', '-q', '--allow-empty', '-m', 'プロジェクトを始めました']);
}

// FR-111 手順書のスターターキットのうち、作業場所に足りないファイルだけを置き（上書きしない）、CLAUDE.md に残っている {アプリ名} を埋める（B-064）
export function ensureKit(projectId: number, appName: string): void {
  const root = dir(projectId);
  for (const rel of fs.readdirSync(STARTER_KIT, { recursive: true, encoding: 'utf8' })) {
    const from = path.join(STARTER_KIT, rel);
    const to = path.join(root, rel);
    if (fs.statSync(from).isFile() && !fs.existsSync(to)) {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(from, to);
    }
  }
  const md = path.join(root, 'CLAUDE.md');
  const text = fs.readFileSync(md, 'utf8');
  if (appName && text.includes('{アプリ名}')) fs.writeFileSync(md, text.replaceAll('{アプリ名}', appName));
}

// 作ったアプリの依存関係と、プレビューで書いたデータは、履歴に入れない（B-026）
export function ensureIgnore(projectId: number): void {
  const f = path.join(dir(projectId), '.gitignore');
  const want = ['node_modules/', 'app/data/'];
  const have = fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n') : [];
  const add = want.filter((w) => !have.includes(w));
  if (add.length) fs.appendFileSync(f, (have.length && have[have.length - 1] !== '' ? '\n' : '') + add.join('\n') + '\n');
}

function resolveIn(projectId: number, rel: string): string {
  const root = dir(projectId);
  const full = path.resolve(root, rel);
  if (!full.startsWith(root + path.sep)) throw new Error('作業場所の外には書けません');
  return full;
}

export function write(projectId: number, rel: string, content: string | Buffer): void {
  const full = resolveIn(projectId, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

export function read(projectId: number, rel: string): string {
  const full = resolveIn(projectId, rel);
  return fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : '';
}

export function readBuffer(projectId: number, rel: string): Buffer | null {
  const full = resolveIn(projectId, rel);
  return fs.existsSync(full) ? fs.readFileSync(full) : null;
}

export function exists(projectId: number, rel: string): boolean {
  return fs.existsSync(resolveIn(projectId, rel));
}

export function list(projectId: number, relDir: string): string[] {
  const full = resolveIn(projectId, relDir);
  return fs.existsSync(full) ? fs.readdirSync(full).filter((f) => !f.startsWith('.')) : [];
}

export function commit(projectId: number, message: string): string {
  git(projectId, ['add', '-A']);
  git(projectId, ['commit', '-q', '--allow-empty', '-m', message]);
  return git(projectId, ['rev-parse', '--short', 'HEAD']);
}

// ===== プロジェクトのリポジトリのファイル（FR-124。B-130）。作業場所の HEAD から読み、まだコミットしていない変更は出さない =====
const REPO_MAX_BUFFER = 512 * 1024 * 1024;
const gitBuffer = (projectId: number, args: string[]): Buffer =>
  run('git', args, { cwd: dir(projectId), encoding: 'buffer', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: REPO_MAX_BUFFER });

export function repoFiles(projectId: number): RepoFile[] {
  // -z: 日本語のパスを引用符で囲ませない。行は「モード 種類 オブジェクト 大きさ<TAB>パス」
  return gitBuffer(projectId, ['ls-tree', '-r', '-l', '-z', 'HEAD']).toString('utf8').split('\0').filter(Boolean).map((line) => {
    const tab = line.indexOf('\t');
    return { path: line.slice(tab + 1), size: Number(line.slice(0, tab).trim().split(/\s+/)[3]) || 0 };
  }).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

// パスは一覧にあるものだけを受け付ける（呼ぶ側で確かめる）
export function repoFile(projectId: number, rel: string): Buffer {
  return gitBuffer(projectId, ['show', `HEAD:${rel}`]);
}

export function repoArchive(projectId: number): Buffer {
  return gitBuffer(projectId, ['archive', '--format=zip', 'HEAD']);
}

export function head(projectId: number): string {
  return git(projectId, ['rev-parse', 'HEAD']);
}

// B-092 6. のレビューで、AI に差分の範囲だけを「まだコミットしていない変更」として見せる。HEAD を一時のブランチに移し、
// その先を起点（base。null ならまだ何もない＝すべてのコード）に向ける。作業ツリーと index とコミットは変えない。戻す関数を返す
const REVIEW_BRANCH = 'refs/heads/factory-review';
export function showDiffFrom(projectId: number, base: string | null): () => void {
  const orig = git(projectId, ['symbolic-ref', 'HEAD']);
  try { git(projectId, ['update-ref', '-d', REVIEW_BRANCH]); } catch { /* なければよい */ }
  if (base) git(projectId, ['update-ref', REVIEW_BRANCH, base]);
  git(projectId, ['symbolic-ref', 'HEAD', REVIEW_BRANCH]);
  return () => {
    git(projectId, ['symbolic-ref', 'HEAD', orig]);
    try { git(projectId, ['update-ref', '-d', REVIEW_BRANCH]); } catch { /* なければよい */ }
  };
}
// FR-101 差分の行数（足した行と消した行の合計。base が null なら、まだ何もない状態から）。処理の規模に使う（B-116）
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
export function diffLines(projectId: number, base: string | null): number {
  if (!fs.existsSync(path.join(dir(projectId), '.git'))) return 0;
  return git(projectId, ['diff', '--numstat', base ?? EMPTY_TREE]).split('\n').reduce((n, line) => {
    const [a, d] = line.split('\t');
    return n + (Number(a) || 0) + (Number(d) || 0); // バイナリは「-」で数えない
  }, 0);
}
export function stagedFiles(projectId: number): string[] {
  return git(projectId, ['diff', '--cached', '--name-only']).split('\n').filter(Boolean);
}

// 失敗した AI の処理の途中の変更を捨てて、直前の履歴（HEAD）に戻す
export function discard(projectId: number): void {
  git(projectId, ['reset', '-q', '--hard', 'HEAD']);
  git(projectId, ['clean', '-q', '-fd']);
}

// BR-18 履歴の時点の状態に戻す（その後のファイルは消える。戻す前の状態も履歴に残る）
export function restore(projectId: number, sha: string): void {
  git(projectId, ['restore', '--source', sha, '--staged', '--worktree', '--', '.']);
}

// ===== GitHub（B-167）。設定のタブ「GitHub」の値を store.ts が configureGithub で渡す =====
type GithubConfig = { enabled: boolean; org: string; secretRef: string; version: string; useProxy: boolean };
let github: GithubConfig = { enabled: true, org: GITHUB_ORG, secretRef: 'factory/github', version: '', useProxy: false }; // まだ保存していなければ .env の値（B-167 より前と同じ）
// B-163 git の push に渡すプロキシの URL（loadGithubToken で読んでおく。push は同期で動くため）
let gitProxy: string | null = null;
// B-166 GitHub の API を呼ぶか（AWS の環境か、テストの GitHub の API のモックがあるとき）
const githubApi = (): boolean => INFRA_MODE === 'aws' || !!GITHUB_API_URL;
// B-163 GitHub の API。プロキシを通すときは、AI と同じ CONNECT の通り道を開く fetch を渡す
const octokit = (auth: string, useProxy = github.useProxy) => new Octokit({ auth, ...(GITHUB_API_URL ? { baseUrl: GITHUB_API_URL } : {}), request: { fetch: fetchVia(useProxy) } });
let token: { version: string; value: string } | null = null;
export function configureGithub(c: GithubConfig): void {
  github = c;
  if (token && token.version !== c.version) token = null; // 保存し直したらトークンを読み直す
}
export const githubEnabled = (): boolean => github.enabled;
// トークンを保存し直したときは、保存の日時が同じ秒でも読み直す
export function forgetGithubToken(): void { token = null; }
async function githubToken(): Promise<string> {
  if (token?.version === github.version) return token.value;
  const value = (await getSecret(github.secretRef)).trim();
  token = { version: github.version, value };
  return value;
}
// 起動したときなどに、push より先にトークンを読んでおく（push は同期で動くため）
export async function loadGithubToken(): Promise<void> {
  gitProxy = github.enabled ? await gitProxyUrl(github.useProxy) : null;
  if (INFRA_MODE === 'aws' && github.enabled) await githubToken();
}

// B-166 GitHub に接続できるか（トークンを読めて、Organization を読めるか）。できなければ理由を投げる
async function reachGithub(): Promise<string> {
  const value = await githubToken().catch((e: unknown) => { throw new Error(`トークンを読めません（${e instanceof Error ? e.message : String(e)}）`); });
  if (!value) throw new Error('トークンが入っていません');
  await octokit(value).orgs.get({ org: github.org }).catch((e: unknown) => { throw new Error(githubReason(e)); });
  return value;
}
// B-166 起動したときと保存したときの GitHub の状態（GET /api/admin/github の problem）。使わないときと、API を呼ばないときは null
let problem: string | null = null;
export const githubProblem = (): string | null => problem;
export async function checkGithub(): Promise<string | null> {
  problem = null;
  if (!github.enabled || !githubApi()) return null;
  try { await reachGithub(); } catch (e) { problem = (e as Error).message; }
  return problem;
}
// B-166 「内容のチェック」の AI の作業の前に、GitHub に接続でき、同じ名前のリポジトリがないことを確かめる（リポジトリを作るのは AI の作業の後）
export async function preflightGithub(folder: string): Promise<void> {
  if (!github.enabled || !githubApi()) return;
  const value = await reachGithub();
  const found = await octokit(value).repos.get({ owner: github.org, repo: folder }).then(() => true, (e: unknown) => {
    if ((e as { status?: number }).status === 404) return false;
    throw new Error(githubReason(e));
  });
  if (found) throw new Error(`同じ名前のリポジトリ（${github.org}/${folder}）が GitHub にあります`);
}
// B-164 GitHub に届かなかったときは、わけを分けて出す。届いたときは GitHub が返した状態コード
function githubReason(e: unknown): string {
  const status = (e as { status?: number }).status;
  return netReason(e) ?? (status ? `GitHub が ${status} を返しました` : (e instanceof Error ? e.message : String(e)));
}

// BR-29・B-157 トークンは宛先にも .git/config にも書かず、push のときだけ環境変数で git に渡す（引数に出さないので、ログにも出ない）
function authEnv(): NodeJS.ProcessEnv | null {
  if (INFRA_MODE !== 'aws') return process.env;
  if (!token?.value) return null;
  const basic = Buffer.from(`x-access-token:${token.value}`).toString('base64');
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader', GIT_CONFIG_VALUE_0: `Authorization: Basic ${basic}` };
  // B-163 プロキシを通すときは、同じく環境変数で git の http.proxy を渡す（パスワードを引数に出さない）
  if (gitProxy) Object.assign(env, { GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_1: 'http.https://github.com/.proxy', GIT_CONFIG_VALUE_1: gitProxy });
  return env;
}

export function push(projectId: number): void {
  if (!github.enabled) return; // FR-127 GitHub を使わないときは、作業場所のコミットだけ
  const env = authEnv();
  if (!env) { log(`GitHub のトークンを読めていないので push しませんでした project=${projectId}`); return; }
  try {
    run('git', ['push', '-q', 'origin', 'main'], { cwd: dir(projectId), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env });
  } catch {
    // push に失敗しても作業場所のコミットは残し、次の操作で push し直す
  }
}

const githubUrl = (folder: string) => `https://github.com/${github.org}/${folder}.git`;

// FR-19 プロジェクト名と同じ名前のリポジトリを作り、それまでの履歴をすべて push する（GitHub を使うときだけ呼ぶ。FR-127）
export async function createRemote(projectId: number, folder: string): Promise<string> {
  const remotes = git(projectId, ['remote']);
  if (INFRA_MODE === 'aws') {
    const repo = await octokit(await githubToken()).repos.createInOrg({ org: github.org, name: folder, private: true });
    if (remotes.includes('origin')) git(projectId, ['remote', 'set-url', 'origin', githubUrl(folder)]);
    else git(projectId, ['remote', 'add', 'origin', githubUrl(folder)]);
    push(projectId);
    return repo.data.html_url;
  }
  const bare = path.join(REMOTES, `${folder}.git`);
  if (!remotes.includes('origin')) setAside(bare); // BR-29 このプロジェクトのものではない
  if (!fs.existsSync(bare)) {
    fs.mkdirSync(bare, { recursive: true });
    run('git', ['init', '-q', '--bare', '-b', 'main', bare], { encoding: 'utf8' });
  }
  if (!remotes.includes('origin')) git(projectId, ['remote', 'add', 'origin', bare]);
  push(projectId);
  return bare;
}

// FR-127 接続を確かめる（トークンで Organization を読めるか）。ローカルの代わりでは、いつも接続できたとする
// B-163 入れた「プロキシを通す」のとおりに確かめる。B-164 届かないときは、わけを分けて出す
export async function testGithub(org: string, value: string, useProxy: boolean): Promise<{ ok: boolean; message: string }> {
  if (!githubApi()) return { ok: true, message: '接続できました。' };
  try {
    await octokit(value, useProxy).orgs.get({ org });
    return { ok: true, message: '接続できました。' };
  } catch (e) {
    return { ok: false, message: githubReason(e) };
  }
}

// B-157 B-167 より前に宛先にトークンを書いた作業場所は、トークンのない宛先に書き直す（起動したとき）
export function scrubRemoteTokens(): void {
  if (!fs.existsSync(WORKSPACES)) return;
  for (const name of fs.readdirSync(WORKSPACES)) {
    const m = /^p(\d+)$/.exec(name);
    if (!m) continue;
    const cfg = path.join(WORKSPACES, name, '.git', 'config');
    if (!fs.existsSync(cfg) || !fs.readFileSync(cfg, 'utf8').includes('x-access-token:')) continue;
    const url = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: dir(Number(m[1])), encoding: 'utf8' }).trim(); // 値はログに出さない
    const clean = url.replace(/^https:\/\/x-access-token:[^@]*@/, 'https://');
    git(Number(m[1]), ['remote', 'set-url', 'origin', clean]);
    log(`宛先からトークンを消しました ${name}`);
  }
}

// BR-32 プロジェクトを削除するとき、リポジトリは消さずに名前を変えて残し、同じプロジェクト名を空ける（B-051）。GitHub を使わないときは何もしない（FR-127）
export async function retireRemote(folder: string, newName: string): Promise<void> {
  if (!github.enabled) return;
  if (INFRA_MODE === 'aws') {
    await octokit(await githubToken()).repos.update({ owner: github.org, repo: folder, name: newName });
    return;
  }
  const bare = path.join(REMOTES, `${folder}.git`);
  if (fs.existsSync(bare)) fs.renameSync(bare, path.join(REMOTES, `${newName}.git`));
}

export function removeDir(projectId: number): void {
  fs.rmSync(dir(projectId), { recursive: true, force: true });
}

export function remoteFiles(folder: string): string[] {
  const bare = path.join(REMOTES, `${folder}.git`);
  if (!fs.existsSync(bare)) return [];
  try {
    return run('git', ['ls-tree', '-r', '--name-only', '-z', 'main'], { cwd: bare, encoding: 'utf8' }).split('\0').filter(Boolean);
  } catch {
    return [];
  }
}

export function remoteCommitCount(folder: string): number {
  const bare = path.join(REMOTES, `${folder}.git`);
  if (!fs.existsSync(bare)) return 0;
  try {
    return Number(run('git', ['rev-list', '--count', 'main'], { cwd: bare, encoding: 'utf8' }).trim());
  } catch {
    return 0;
  }
}

// ===== バックログ（プロジェクトの docs/backlog.md を正とする） =====
const BACKLOG = 'docs/backlog.md';
const LINE = /^- \*\*(B-\d{3,})\*\* (.+?)(?: — (.+))?$/;

export function readBacklog(projectId: number): BacklogItem[] {
  const text = read(projectId, BACKLOG);
  const section = text.split('## 機能の拡張')[1]?.split('\n## ')[0] ?? '';
  return section.split('\n').map((l) => LINE.exec(l.trim())).filter((m): m is RegExpExecArray => !!m).map((m) => ({ no: m[1], text: m[2] }));
}

export function allBacklogNumbers(projectId: number): number[] {
  return [...read(projectId, BACKLOG).matchAll(/\*\*B-(\d{3,})\*\*/g)].map((m) => Number(m[1]));
}

export function addBacklog(projectId: number, no: string, text: string): void {
  let doc = read(projectId, BACKLOG) || '# バックログ\n\n## 機能の拡張\n\n## 要件の確認\n';
  const line = `- **${no}** ${text.replace(/\s+/g, ' ').trim()} — 未着手`;
  const [head, rest] = doc.split('## 機能の拡張');
  const next = rest.indexOf('\n## ');
  const body = next >= 0 ? rest.slice(0, next) : rest;
  const tail = next >= 0 ? rest.slice(next) : '';
  doc = `${head}## 機能の拡張${body.replace(/\n*$/, '')}\n${line}\n${tail}`;
  write(projectId, BACKLOG, doc);
}

export function removeBacklog(projectId: number, no: string): void {
  const doc = read(projectId, BACKLOG).split('\n').filter((l) => !l.includes(`**${no}**`)).join('\n');
  write(projectId, BACKLOG, doc);
}

// ===== 文書の節（## 見出しから次の ## まで） =====
// 節の始まりと終わり。own なら見出しの行そのものを探し、次の ## か ### の見出しの前まで（B-184 4. の見出しごとのタブ。節が重ならない）。
// own でなければ、次の ## の見出しの前まで（5. の実装計画）
function sectionRange(text: string, heading: string, own: boolean): [number, number] {
  if (!own) {
    const start = text.indexOf(heading);
    if (start < 0) return [-1, -1];
    return [start, text.indexOf('\n## ', start + heading.length)];
  }
  const lines = text.split('\n');
  let pos = 0, start = -1, code = false;
  for (const l of lines) {
    if (/^```/.test(l)) code = !code;
    else if (!code && start < 0 && l.trimEnd() === heading) start = pos;
    else if (!code && start >= 0 && /^#{2,3} \S/.test(l)) return [start, pos - 1];
    pos += l.length + 1;
  }
  return [start, -1];
}

export function readSection(projectId: number, file: string, heading: string, own = false): string {
  const text = read(projectId, file);
  const [start, end] = sectionRange(text, heading, own);
  if (start < 0) return '';
  return text.slice(start, end < 0 ? undefined : end).trim();
}

export function writeSection(projectId: number, file: string, heading: string, body: string, own = false): void {
  const text = read(projectId, file);
  const [start, end] = sectionRange(text, heading, own);
  const content = body.startsWith(heading) ? body : `${heading}\n\n${body}`;
  if (start < 0) {
    write(projectId, file, `${text.replace(/\n*$/, '')}\n\n${content}\n`);
    return;
  }
  write(projectId, file, text.slice(0, start) + content.trim() + '\n' + (end < 0 ? '' : text.slice(end)));
}

// AI が動かすコマンドは、作業場所だけを入れた隔離のコンテナの中で動かす（docs/security.md 7.4.）
// B-168 Linux の Docker は -v で入れたフォルダの持ち主をそのまま見せるので、root のソフトウェアファウンドリが作ったファイルに worker（10001）が書けない。
// コンテナを動かす前に、中身を worker の持ち物にする。.git/ は root のまま（AI が置いたフックをソフトウェアファウンドリの git が root で動かさないように。BR-29）。
// いちばん上のフォルダは root のまま、グループを worker にして書けるようにし、sticky で .git/ の名前を変えさせない。root でないとき（開発のパソコン）は何もしない
export const SANDBOX_UID = 10001;
export function shareWithSandbox(target: string): void {
  if (process.getuid?.() !== 0 || !fs.existsSync(target)) return;
  const walk = (p: string): void => {
    for (const e of fs.readdirSync(p, { withFileTypes: true })) {
      const child = path.join(p, e.name);
      fs.lchownSync(child, SANDBOX_UID, SANDBOX_UID);
      if (e.isDirectory()) walk(child);
    }
  };
  for (const e of fs.readdirSync(target, { withFileTypes: true })) {
    if (e.name === '.git') continue;
    const child = path.join(target, e.name);
    fs.lchownSync(child, SANDBOX_UID, SANDBOX_UID);
    if (e.isDirectory()) walk(child);
  }
  fs.chownSync(target, 0, SANDBOX_UID);
  fs.chmodSync(target, 0o1775);
}

// 最長 15 分かかるので、待つあいだもほかの要求に答えるように非同期で流す（B-119）
export function runInSandbox(projectId: number, command: string[]): Promise<string> {
  ensureIgnore(projectId);
  shareWithSandbox(dir(projectId));
  return runAsync('docker', ['run', '--rm', '--memory', '1g', '--cpus', '1', '--network', 'factory-sandbox', '-v', `${dir(projectId)}:/work`, '-w', '/work', SANDBOX_IMAGE, ...command], {
    timeout: 15 * 60_000,
  });
}

// B-063 AI（SDK の CLI）を、作業場所だけを /work に入れた隔離のコンテナで動かす。SDK とは標準入出力でやり取りする
// 環境変数は値を引数に書かず（ps で見えないように）、docker の環境から -e 名前 で渡す。ソフトウェアファウンドリの環境変数は渡さない
const aiName = (projectId: number) => `${CONTAINER_PREFIX}-ai-p${projectId}`;
export function spawnAiInSandbox(projectId: number, args: string[], env: Record<string, string>): ChildProcessWithoutNullStreams {
  ensureIgnore(projectId);
  shareWithSandbox(dir(projectId));
  stopAiInSandbox(projectId);
  const names = Object.keys(env);
  const dockerArgs = ['run', '-i', '--rm', '--init', '--name', aiName(projectId), '--memory', '2g', '--cpus', '1', '--network', 'factory-sandbox',
    '-v', `${dir(projectId)}:/work`, '-w', '/work', ...names.flatMap((n) => ['-e', n]), SANDBOX_IMAGE, 'claude', ...args];
  log(`$ docker run ${aiName(projectId)} claude（環境変数 ${names.join('・')}）`, 'cmd');
  const child = spawn('docker', dockerArgs, { stdio: 'pipe', env: { PATH: process.env.PATH, HOME: process.env.HOME, DOCKER_HOST: process.env.DOCKER_HOST, ...env } });
  // 誤りの出力は読み続け（詰まらないように）、止まったときだけ最後の 300 文字を出す
  let tail = '';
  child.stderr.on('data', (d: Buffer) => { tail = (tail + d.toString('utf8')).slice(-300); });
  child.on('exit', (code) => { if (code) log(`AI のコンテナが止まりました（${code}）${tail.trim()}`, 'error'); });
  return child;
}
export function stopAiInSandbox(projectId: number): void {
  try { run('docker', ['rm', '-f', aiName(projectId)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch { /* なければよい */ }
}
// バックエンドを起動したときに、前に動いていた AI のコンテナを止める
export function stopAllAiInSandbox(): void {
  const ids = run('docker', ['ps', '-aq', '--filter', `name=${CONTAINER_PREFIX}-ai-`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).split('\n').filter(Boolean);
  if (ids.length) run('docker', ['rm', '-f', ...ids], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}
// B-063 中継を待ち受けるアドレスと、AI のコンテナから見たそのアドレス（docs/design-architecture.md）
// Docker Desktop（開発のパソコン）はホストの 127.0.0.1 に host.docker.internal で届く。Linux の Docker は隔離のネットワークの出入り口で待ち受ける
export function relayAddress(): { listen: string; fromContainer: string } {
  const os = run('docker', ['info', '-f', '{{.OperatingSystem}}'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (/Docker Desktop/i.test(os)) return { listen: '127.0.0.1', fromContainer: 'host.docker.internal' };
  const gw = run('docker', ['network', 'inspect', 'factory-sandbox', '-f', '{{range .IPAM.Config}}{{.Gateway}} {{end}}'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim().split(/\s+/)[0];
  if (!gw) throw new Error('隔離のネットワーク factory-sandbox の出入り口のアドレスが分かりません');
  return { listen: gw, fromContainer: gw };
}

// 作ったアプリのテストを、同じイメージの使い捨てのコンテナで流す（B-026）
const APP_TEST = 'cd app && (npm ci --no-audit --no-fund || npm install --no-audit --no-fund) && npm test';

// BR-37 テストの段階で流すテスト。作ったアプリが app/test-results/ に出した JUnit XML のテストケースを返す（B-040）
// 前の結果を使わないように、コンテナの中で消してから流す（作業場所のファイルはコンテナの利用者が書くため）
export interface TestCaseResult { name: string; failure: string | null; }
const RESULTS = 'app/test-results';
export async function runAppTests(projectId: number): Promise<TestCaseResult[]> {
  let status = 0;
  try {
    await runInSandbox(projectId, ['sh', '-c', `rm -rf ${RESULTS} && ${APP_TEST}`]);
  } catch (e) {
    status = (e as { status?: number }).status ?? -1; // テストが通らなくても 0 以外で終わるので、XML があれば読む
  }
  const files = list(projectId, RESULTS).filter((f) => f.endsWith('.xml'));
  // BR-20 理由には終了コードだけを入れる（テストの出力に業務データが入りうるため）
  if (!files.length) throw new Error(`作ったアプリのテストを流せませんでした（${RESULTS}/ に JUnit XML がありません。npm test の終了コード ${status}）`);
  return files.flatMap((f) => parseJunit(read(projectId, `${RESULTS}/${f}`)));
}

// JUnit XML の <testcase> を読む。<failure>・<error> があれば通らなかったものとし、メッセージの 1 行目を理由にする。<skipped> も通らなかったものとする（B-071。ライブラリは足さない）
const SKIPPED = 'テストが飛ばされました';
const unescapeXml = (t: string) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const attr = (attrs: string, name: string) => new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`).exec(attrs);
export function parseJunit(xml: string): TestCaseResult[] {
  const out: TestCaseResult[] = [];
  for (const m of xml.matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const a = attr(m[1], 'name');
    const name = unescapeXml((a?.[2] ?? a?.[3] ?? '').trim());
    const f = /<(failure|error)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/.exec(m[2] ?? '');
    let failure: string | null = null;
    if (f) {
      const msg = attr(f[2], 'message');
      const text = unescapeXml(msg?.[2] ?? msg?.[3] ?? (f[3] ?? '').replace(/<!\[CDATA\[|\]\]>/g, ''));
      failure = text.split('\n').map((l) => l.trim()).find(Boolean)?.slice(0, 200) ?? '通りませんでした';
    }
    else if (/<skipped\b/.test(m[2] ?? '')) failure = SKIPPED; // B-071 飛ばしたテストは確かめていないので通らない
    out.push({ name, failure });
  }
  return out;
}
