// B-190 ハーネス（.claude/hooks/ の hook と、lint/ のリンターのルール）。docs/implementation.md「5.6. ハーネス」
import { execFileSync, spawnSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve('.');
const HOOKS = path.join(ROOT, '.claude', 'hooks');
const WIN = process.platform === 'win32';
const SECRET_LENGTH = 30;
const AUTHOR = ['-c', 'user.name=t', '-c', 'user.email=t@example.com'];

interface HookResult { code: number | null; out: string; err: string }

// 中で Playwright を流す hook に、このテストの Playwright の環境変数を渡さない。ポートは、流れているテストと別のものを見る
const HOOK_ENV = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:PW_|PLAYWRIGHT_|TEST_)/u.test(name))), STOP_HOOK_TEST_PORT: '1' };

// hook を、Claude Code と同じに標準入力に JSON を渡して流す
function hook(name: string, input: object, dir = ROOT): HookResult {
  const result = spawnSync(process.execPath, [path.join(HOOKS, name)], { encoding: 'utf8', env: { ...HOOK_ENV, CLAUDE_PROJECT_DIR: dir }, input: JSON.stringify(input) });
  return { code: result.status, err: result.stderr, out: result.stdout };
}

// コマンドの前の hook の判断（何も返さなければ、そのまま流す）
function decision(command: string): string {
  const result = hook('pre-bash.mjs', { tool_input: { command } });
  return result.out ? (JSON.parse(result.out) as { hookSpecificOutput: { permissionDecision: string } }).hookSpecificOutput.permissionDecision : 'allow';
}

// リンターの設定と node_modules だけを持つ、一時の Git のリポジトリ。前からある違反（==）を 1 行目に置いてコミットする
function tempRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-harness-'));
  for (const file of ['.oxlintrc.json', 'sgconfig.yml', '.textlintrc.json', '.textlintignore']) {
    fs.copyFileSync(path.join(ROOT, file), path.join(dir, file));
  }
  fs.cpSync(path.join(ROOT, 'lint'), path.join(dir, 'lint'), { recursive: true });
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'), WIN ? 'junction' : 'dir');
  fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules\n.claude/state/\n');
  fs.mkdirSync(path.join(dir, 'tools'));
  fs.writeFileSync(path.join(dir, 'tools', 'a.ts'), 'export function same(left: number, right: number): boolean { return left == right; }\n');
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', [...AUTHOR, 'add', '.'], { cwd: dir });
  execFileSync('git', [...AUTHOR, 'commit', '-q', '-m', 'chore: 始める'], { cwd: dir });
  return dir;
}

test('AC-279 編集の後の hook は、変えた行の違反だけを直し方つきで exit 2 で返し、変えていない行の違反では止めない', () => {
  const dir = tempRepo();
  const file = path.join(dir, 'tools', 'a.ts');
  // 変えていない（前からある違反の行だけ）ときは止めない
  expect(hook('post-edit.mjs', { tool_input: { file_path: file } }, dir).code).toBe(0);
  // 変えた行に、ast-grep の独自のルール（no-shell-exec）と Oxlint の違反を足すと止める
  fs.appendFileSync(file, "export function run(arg: string): void { execSync('ls ' + arg); }\n");
  const edited = hook('post-edit.mjs', { tool_input: { file_path: file } }, dir);
  expect(edited.code).toBe(2);
  expect(edited.err).toContain('tools/a.ts:2 [ast-grep no-shell-exec]');
  expect(edited.err).toContain('[oxlint');
  // 1 行目の前からある違反は出さない
  expect(edited.err).not.toContain('tools/a.ts:1 ');
  // 秘密の値と、文書の表記
  const doc = path.join(dir, 'tools', 'b.md');
  fs.writeFileSync(doc, `サーバーに入れる。キーは sk-ant-${'a'.repeat(SECRET_LENGTH)}\n`);
  const written = hook('post-edit.mjs', { tool_input: { file_path: doc } }, dir);
  expect(written.code).toBe(2);
  expect(written.err).toContain('秘密の値');
  expect(written.err).toContain('サーバー => サーバ');
  fs.rmSync(dir, { force: true, recursive: true });
});

test('AC-280 コマンドの前の hook は、履歴の書き換え・まとめての add・形の誤ったコミットメッセージを断り、push・ライブラリの追加・データの削除を利用者に確かめる', () => {
  const denied = ['git push --force origin main', 'git push -f', 'git rebase -i HEAD~3', 'git add -A', 'git add .', 'git commit -am "fix: x"', 'git commit -m "いろいろ直した"', 'git commit --message="wip"', 'git -C . commit -m bad', 'git pull --rebase', 'git push origin +main', 'git add -- .', "git commit -F - <<'EOF'\nupdate stuff\nEOF"];
  const asked = ['git push', 'npm install lodash', 'npm install --save-dev left-pad', 'npm update', 'rm -rf data/workspaces', 'rm data/app.db', 'rm -rf data', 'git reset --hard HEAD~1', 'git checkout .', 'git stash drop', 'npm install -D oxlint@2.0.0', 'npm --prefix backend install lodash'];
  // 決まりどおりのコマンドは止めない
  const allowed = ['git commit -m "feat: B-190 ハーネスを強める"', "git commit -F - <<'EOF'\ndocs: B-190 要件を直す\nEOF", 'git add e2e/harness.spec.ts', 'npm install', 'npx playwright test'];
  expect(denied.map((command) => [command, decision(command)])).toEqual(denied.map((command) => [command, 'deny']));
  expect(asked.map((command) => [command, decision(command)])).toEqual(asked.map((command) => [command, 'ask']));
  expect(allowed.map((command) => [command, decision(command)])).toEqual(allowed.map((command) => [command, 'allow']));
  // 断るときと確かめるときは、CLAUDE.md の決まりの名前を理由に付ける
  const reason = JSON.parse(hook('pre-bash.mjs', { tool_input: { command: 'git push -f' } }).out) as { hookSpecificOutput: { permissionDecisionReason: string } };
  expect(reason.hookSpecificOutput.permissionDecisionReason).toContain('CLAUDE.md「禁止事項」');
});

test('AC-281 ターンの終わりの hook は、変更が通らない間は exit 2 で続けさせ、3 回続けて通らなければ報告して止まらせ、通った変更は流し直さない', () => {
  const dir = tempRepo();
  // 変更がなければ何もしない
  expect(hook('stop.mjs', {}, dir).code).toBe(0);
  const file = path.join(dir, 'tools', 'c.ts');
  fs.writeFileSync(file, "export function run(arg: string): void { execSync('ls ' + arg); }\n");
  const first = hook('stop.mjs', {}, dir);
  expect(first.code).toBe(2);
  expect(first.err).toContain('[ast-grep no-shell-exec]');
  expect(first.err).toContain('1/3 回目');
  expect(hook('stop.mjs', {}, dir).code).toBe(2);
  const third = hook('stop.mjs', {}, dir);
  expect(third.code).toBe(2);
  expect(third.err).toContain('報告して止まる');
  // 4 回目は止まるのを許す
  expect(hook('stop.mjs', {}, dir).code).toBe(0);
  // 直すと通り、同じ変更では流し直さない（通った記録が残る）
  fs.writeFileSync(file, 'export const LIMIT = 1;\n');
  expect(hook('stop.mjs', {}, dir).code).toBe(0);
  expect(fs.existsSync(path.join(dir, '.claude', 'state', 'stop-pass'))).toBe(true);
  fs.rmSync(dir, { force: true, recursive: true });
});

// 一時のリポジトリに、文字のファイルを置く
function put(dir: string, file: string, text: string): void {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), text);
}

test('AC-281 ターンの終わりの hook は、型の検査・受け入れ条件の検査・変えたファイルにかかるテストをかける', () => {
  const dir = tempRepo();
  // 型の誤り（backend・frontend に、本物の tsc を置く）と、型もテストもない受け入れ条件
  for (const side of ['backend', 'frontend']) {
    put(dir, `${side}/tsconfig.json`, '{ "compilerOptions": { "strict": true, "noEmit": true }, "include": ["*.ts"] }\n');
    fs.symlinkSync(path.join(ROOT, side, 'node_modules'), path.join(dir, side, 'node_modules'), WIN ? 'junction' : 'dir');
  }
  put(dir, 'backend/wrong.ts', "export const COUNT: number = 'many';\n");
  put(dir, 'docs/PRD.md', '| BR-01 | 例 | **AC-01** 型を書き忘れた |\n');
  put(dir, 'e2e/trace.mjs', fs.readFileSync(path.join(ROOT, 'e2e', 'trace.mjs'), 'utf8'));
  const found = hook('stop.mjs', {}, dir);
  expect(found.code).toBe(2);
  expect(found.err).toContain('backend: npx tsc --noEmit が通らない');
  expect(found.err).toContain('テストのない受け入れ条件: AC-01');
  expect(found.err).toContain('受け入れ条件の型が');
  // ほかの検査が通ると、変えたテストを流し、通らなければ止める（写した trace.mjs は、前からあるファイルにする）
  fs.rmSync(path.join(dir, 'backend', 'wrong.ts'));
  execFileSync('git', [...AUTHOR, 'add', 'e2e/trace.mjs'], { cwd: dir });
  execFileSync('git', [...AUTHOR, 'commit', '-q', '-m', 'chore: trace を置く'], { cwd: dir });
  put(dir, 'docs/PRD.md', '| BR-01 | 例 | **AC-01** 〔普遍〕ソフトウェアファウンドリは、例を出す |\n');
  put(dir, 'e2e/example.spec.ts', "import { expect, test } from '@playwright/test';\n\ntest('AC-01 わざと通らない', () => {\n  expect(1).toBe(2);\n});\n");
  const failing = hook('stop.mjs', {}, dir);
  expect(failing.err).toContain('npx playwright test --only-changed=HEAD が通らない');
  expect(failing.code).toBe(2);
  fs.rmSync(dir, { force: true, recursive: true });
});

test('AC-282 ast-grep の独自のルールのテストがすべて通る', () => {
  // ルールごとに、ルールのテスト（正しい例と誤った例）がある
  const rules = fs.readdirSync(path.join(ROOT, 'lint', 'ast-grep', 'rules')).map((file) => file.replace(/\.yml$/u, ''));
  const tested = new Set(fs.readdirSync(path.join(ROOT, 'lint', 'ast-grep', 'tests')).map((file) => file.replace(/-test\.yml$/u, '')));
  expect(rules.filter((rule) => !tested.has(rule))).toEqual([]);
  const result = spawnSync(path.join(ROOT, 'node_modules', '.bin', WIN ? 'ast-grep.cmd' : 'ast-grep'), ['test', '--skip-snapshot-tests'], { cwd: ROOT, encoding: 'utf8', shell: WIN });
  expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
  expect(result.stdout).toContain('0 failed');
});
