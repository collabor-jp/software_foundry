import { log, run } from './log.js';
import fs from 'node:fs';
import path from 'node:path';
import { Octokit } from '@octokit/rest';
import type { BacklogItem } from '../../shared/types.js';
import { GITHUB_ORG, INFRA_MODE, REMOTES, SANDBOX_IMAGE, WORKSPACES } from './config.js';
import { getSecret } from './aws.js';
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
  git(projectId, ['config', 'user.name', 'ファクトリー']);
  git(projectId, ['config', 'user.email', 'factory@localhost']);
  ensureIgnore(projectId);
  git(projectId, ['add', '-A']);
  git(projectId, ['commit', '-q', '--allow-empty', '-m', 'プロジェクトを始めました']);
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

// 失敗した AI の処理の途中の変更を捨てて、直前の履歴（HEAD）に戻す
export function discard(projectId: number): void {
  git(projectId, ['reset', '-q', '--hard', 'HEAD']);
  git(projectId, ['clean', '-q', '-fd']);
}

// BR-18 履歴の時点の状態に戻す（その後のファイルは消える。戻す前の状態も履歴に残る）
export function restore(projectId: number, sha: string): void {
  git(projectId, ['restore', '--source', sha, '--staged', '--worktree', '--', '.']);
}

export function push(projectId: number): void {
  try {
    git(projectId, ['push', '-q', 'origin', 'main']);
  } catch {
    // push に失敗しても作業場所のコミットは残し、次の操作で push し直す
  }
}

// FR-19 プロジェクト名と同じ名前のリポジトリを作る
export async function createRemote(projectId: number, folder: string): Promise<string> {
  const remotes = git(projectId, ['remote']);
  if (INFRA_MODE === 'aws') {
    const token = await getSecret('factory/github');
    const octokit = new Octokit({ auth: token });
    const repo = await octokit.repos.createInOrg({ org: GITHUB_ORG, name: folder, private: true });
    const url = repo.data.html_url;
    if (!remotes.includes('origin')) git(projectId, ['remote', 'add', 'origin', `https://x-access-token:${token}@github.com/${GITHUB_ORG}/${folder}.git`]);
    push(projectId);
    return url;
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

// BR-32 プロジェクトを削除するとき、リポジトリは消さずに名前を変えて残し、同じプロジェクト名を空ける（B-051）
export async function retireRemote(folder: string, newName: string): Promise<void> {
  if (INFRA_MODE === 'aws') {
    const octokit = new Octokit({ auth: await getSecret('factory/github') });
    await octokit.repos.update({ owner: GITHUB_ORG, repo: folder, name: newName });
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
export function readSection(projectId: number, file: string, heading: string): string {
  const text = read(projectId, file);
  const start = text.indexOf(heading);
  if (start < 0) return '';
  const end = text.indexOf('\n## ', start + heading.length);
  return text.slice(start, end < 0 ? undefined : end).trim();
}

export function writeSection(projectId: number, file: string, heading: string, body: string): void {
  const text = read(projectId, file);
  const start = text.indexOf(heading);
  const content = body.startsWith(heading) ? body : `${heading}\n\n${body}`;
  if (start < 0) {
    write(projectId, file, `${text.replace(/\n*$/, '')}\n\n${content}\n`);
    return;
  }
  const end = text.indexOf('\n## ', start + heading.length);
  write(projectId, file, text.slice(0, start) + content.trim() + '\n' + (end < 0 ? '' : text.slice(end)));
}

// AI が動かすコマンドは、作業場所だけを入れた隔離のコンテナの中で動かす（docs/security.md 7.4.）
export function runInSandbox(projectId: number, command: string[]): string {
  ensureIgnore(projectId);
  return run('docker', ['run', '--rm', '--memory', '1g', '--cpus', '1', '--network', 'factory-sandbox', '-v', `${dir(projectId)}:/work`, '-w', '/work', SANDBOX_IMAGE, ...command], {
    encoding: 'utf8', timeout: 15 * 60_000, stdio: ['ignore', 'pipe', 'pipe'],
  });
}

// 作ったアプリのテストを、同じイメージの使い捨てのコンテナで流す（B-026）。通らなくても止めず、結果を返す
export function testAppInSandbox(projectId: number): { ok: boolean; message: string } {
  if (!exists(projectId, 'app/package.json')) return { ok: false, message: 'app/package.json がありません' };
  try {
    runInSandbox(projectId, ['sh', '-c', 'cd app && (npm ci --no-audit --no-fund || npm install --no-audit --no-fund) && npm test']);
    return { ok: true, message: 'テストが通りました' };
  } catch (e) {
    return { ok: false, message: (e as Error).message.split('\n')[0].slice(0, 300) };
  }
}
