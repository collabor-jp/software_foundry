// hook の共通の処理。リンターを、変えた行だけに当てる（既存の違反は、触ったところから順に直す。docs/coding-conventions.md 6.8.）
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const ROOT = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const WIN = process.platform === 'win32';
const MAX_BUFFER = 67_108_864;
const SHOW_CHARS = 500;
const CODE = /\.(?:ts|tsx|mts|js|mjs|cjs|jsx)$/u;
const DOC = /\.md$/u;
const DOC_SKIP = /^(?:docs\/プロトタイプ_|docs\/アプリ原案\/|docs\/質疑の記録\.md|data\/|node_modules\/)/u;
const CODE_SKIP = /(?:^|\/)(?:node_modules|dist|data|\.work|test-results|docs)\//u;
const HUNK = /^@@ -\d+(?:,\d+)? \+(?<start>\d+)(?:,(?<count>\d+))? @@/gmu;
// 秘密の値の形（API キー・GitHub のトークン・AWS のアクセスキー・秘密鍵）。BR-24・CLAUDE.md「禁止事項」
const SECRETS = [/sk-ant-[\w-]{20,}/u, /gh[pousr]_[A-Za-z0-9]{30,}/u, /github_pat_\w{30,}/u, /AKIA[0-9A-Z]{16}/u, /-----BEGIN [A-Z ]*PRIVATE KEY-----/u];

export function readStdin() {
  try {
    return JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
  } catch {
    return {};
  }
}

// node_modules/.bin のコマンドを、引数を配列で流す（Windows は .cmd のため shell を通す）
export function bin(name, args) {
  const cmd = path.join(ROOT, 'node_modules', '.bin', WIN ? `${name}.cmd` : name);
  return spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: MAX_BUFFER, shell: WIN });
}

function git(args) {
  try {
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: MAX_BUFFER, stdio: 'pipe' });
  } catch {
    return '';
  }
}

export const rel = (file) => path.relative(ROOT, path.resolve(ROOT, file)).split(path.sep).join('/');

// HEAD から足した・変えた行の番号（1 から）。Git にまだないファイルは null（全部の行）
export function changedLines(file) {
  const name = rel(file);
  if (!git(['ls-files', '--', name]).trim()) {
    return null;
  }
  const lines = new Set();
  for (const hunk of git(['diff', '-U0', 'HEAD', '--', name]).matchAll(HUNK)) {
    const start = Number(hunk.groups.start);
    const count = hunk.groups.count === undefined ? 1 : Number(hunk.groups.count);
    for (let line = start; line < start + count; line += 1) {
      lines.add(line);
    }
  }
  return lines;
}

// 作業ツリーで HEAD から変わったファイル（消したものと、Git が無視するものを除く）
export function changedFiles() {
  const entries = git(['status', '--porcelain', '-uall', '-z']).split('\0').filter(Boolean);
  // 名前を変えたときは、元の名前が次に続く
  const olds = new Set(entries.flatMap((entry, index) => (entry.startsWith('R') ? [index + 1] : [])));
  return entries.filter((entry, index) => !olds.has(index) && !entry.slice(0, 'XY'.length).includes('D'))
    .map((entry) => entry.slice('XY '.length))
    .filter((file) => fs.existsSync(path.join(ROOT, file)));
}

// package.json の依存は、docs/implementation.md「技術スタック」に書いたものだけ（CLAUDE.md「技術選定上の制約」）
function checkPackage(name) {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, name), 'utf8'));
  const impl = fs.readFileSync(path.join(ROOT, 'docs/implementation.md'), 'utf8');
  return Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })
    .filter((dep) => !dep.startsWith('@types/') && !impl.includes(`\`${dep}\``) && !impl.includes(`\`${dep}@`))
    .map((dep) => `${name}: 依存の「${dep}」が docs/implementation.md の「技術スタック」にない。表にないライブラリは足さない。必要なら、理由を説明して利用者の承認を得て、先に表に足す`);
}

function secrets(name, text, hit) {
  return text.split('\n').flatMap((line, index) => (hit(index + 1) && SECRETS.some((re) => re.test(line))
    ? [`${name}:${index + 1} 秘密の値（API キー・トークン・鍵）をファイルに書かない（CLAUDE.md「禁止事項」・BR-24）`]
    : []));
}

function oxlint(name, hit) {
  const result = bin('oxlint', ['-c', '.oxlintrc.json', '--format=json', `./${name}`]);
  try {
    return JSON.parse(result.stdout).diagnostics
      .map((diag) => ({ diag, line: diag.labels?.[0]?.span?.line ?? 1 }))
      .filter(({ line }) => hit(line))
      .map(({ diag, line }) => `${name}:${line} [oxlint ${diag.code}] ${diag.message}${diag.help ? ` → ${diag.help}` : ''}`);
  } catch {
    return [`${name}: oxlint を動かせなかった: ${(result.stderr || result.stdout).slice(0, SHOW_CHARS)}`];
  }
}

function astGrep(name, hit) {
  const result = bin('ast-grep', ['scan', '--json=stream', `./${name}`]);
  try {
    return result.stdout.split('\n').filter((line) => line.startsWith('{'))
      .map((line) => JSON.parse(line))
      .filter((diag) => hit(diag.range.start.line + 1))
      .map((diag) => `${name}:${diag.range.start.line + 1} [ast-grep ${diag.ruleId}] ${diag.message}`);
  } catch {
    return [`${name}: ast-grep を動かせなかった: ${(result.stderr || result.stdout || String(result.error)).slice(0, SHOW_CHARS)}`];
  }
}

function textlint(name, hit) {
  const result = bin('textlint', ['--format', 'json', `./${name}`]);
  try {
    return JSON.parse(result.stdout).flatMap((file) => file.messages)
      .filter((msg) => hit(msg.line))
      .map((msg) => `${name}:${msg.line} [textlint ${msg.ruleId}] ${msg.message}（npx textlint --fix ${name} で直せる）`);
  } catch {
    return [`${name}: textlint を動かせなかった: ${(result.stderr || result.stdout).slice(0, SHOW_CHARS)}`];
  }
}

function collect(name, hit) {
  const problems = secrets(name, fs.readFileSync(path.join(ROOT, name), 'utf8'), hit);
  if (/(?:^|\/)package\.json$/u.test(name)) {
    problems.push(...checkPackage(name));
  }
  if (CODE.test(name) && !CODE_SKIP.test(name)) {
    problems.push(...oxlint(name, hit), ...astGrep(name, hit));
  }
  if (DOC.test(name) && !DOC_SKIP.test(name)) {
    problems.push(...textlint(name, hit));
  }
  return problems;
}

// 1 つのファイルを検査し、変えた行の問題を文字列の配列で返す
export function lintFile(file) {
  const name = rel(file);
  if (name.startsWith('..') || !fs.existsSync(path.join(ROOT, name))) {
    return [];
  }
  const only = changedLines(name);
  if (only !== null && only.size === 0) {
    return [];
  }
  return collect(name, (line) => only === null || only.has(line));
}
