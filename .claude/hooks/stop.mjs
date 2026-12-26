// Stop: ターンの終わりに、HEAD からの変更に検査とテストをかける。通らなければ exit 2 で作業を続けさせる。
// 3 回続けて通らなければ止め、CLAUDE.md「うまくいかないとき」のとおり報告させる（docs/implementation.md「5.6. ハーネス」）
import { ROOT, bin, changedFiles, lintFile, readStdin } from './lib.mjs';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import { once } from 'node:events';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const STATE = path.join(ROOT, '.claude', 'state');
const PASS = path.join(STATE, 'stop-pass');
const FAIL = path.join(STATE, 'stop-fail');
const MAX_FAIL = 3;
const SHOW_LINES = 40;
const WIN = process.platform === 'win32';

const tail = (result) => `${result.stdout ?? ''}${result.stderr ?? ''}`.trim().split('\n').slice(-SHOW_LINES).join('\n');
const anyFile = (files, re) => files.some((file) => re.test(file));

function fingerprint(files) {
  const hash = createHash('sha256');
  for (const file of files.toSorted()) {
    hash.update(file).update(fs.readFileSync(path.join(ROOT, file)));
  }
  return hash.digest('hex');
}

// 型の検査（npx tsc --noEmit。CLAUDE.md「完了条件」）
function typeCheck() {
  return ['backend', 'frontend'].flatMap((dir) => {
    const tsc = path.join(ROOT, dir, 'node_modules', '.bin', WIN ? 'tsc.cmd' : 'tsc');
    const result = spawnSync(tsc, ['--noEmit'], { cwd: path.join(ROOT, dir), encoding: 'utf8', shell: WIN });
    return result.status === 0 ? [] : [`${dir}: npx tsc --noEmit が通らない:\n${tail(result)}`];
  });
}

// テストのない・型のない受け入れ条件（docs/implementation.md「テストの方針」）
async function acceptance() {
  const trace = await import(pathToFileURL(path.join(ROOT, 'e2e', 'trace.mjs')).href);
  const none = trace.untested();
  const problems = none.length > 0 ? [`テストのない受け入れ条件: ${none.join('・')}（e2e/ にテストを足すか、docs/implementation.md「自動テストの外で確かめる受け入れ条件」に手順と期待結果を書く）`] : [];
  return [...problems, ...trace.earsProblems()];
}

async function staticChecks(files) {
  const problems = files.flatMap((file) => lintFile(file));
  if (anyFile(files, /^(?:backend|frontend|shared)\/.*\.tsx?$/u)) {
    problems.push(...typeCheck());
  }
  if (anyFile(files, /^(?:lint\/ast-grep\/|sgconfig\.yml$)/u)) {
    const result = bin('ast-grep', ['test', '--skip-snapshot-tests']);
    if (result.status !== 0) {
      problems.push(`npx ast-grep test が通らない:\n${tail(result)}`);
    }
  }
  if (anyFile(files, /^(?:docs\/PRD\.md|docs\/implementation\.md|e2e\/)/u)) {
    problems.push(...await acceptance());
  }
  return problems;
}

// 変えたテストと、変えたファイルを読み込むテスト（Playwright の --only-changed）
// テストのソフトウェアファウンドリのポート（e2e/ports.ts の BACKEND_PORT）。ほかのテストが流れている間は使えない。
// hook のテスト（AC-281）は、流れているテストとぶつからないよう、環境変数で別のポートを見る
const DEFAULT_TEST_PORT = 13_001;
const TEST_BACKEND_PORT = Number(process.env.STOP_HOOK_TEST_PORT) || DEFAULT_TEST_PORT;
const PORT_TIMEOUT_MS = 500;
async function portInUse(port) {
  const socket = net.connect({ host: '127.0.0.1', port });
  socket.setTimeout(PORT_TIMEOUT_MS, () => socket.destroy(new Error('timeout')));
  try {
    await once(socket, 'connect');
    socket.end();
    return true;
  } catch {
    return false;
  }
}

// 結果は .claude/state/ に書き、全部のテストの結果（test-results/junit.xml）を消さない
async function tests(files) {
  if (!anyFile(files, /^(?:e2e|backend|frontend|shared)\/|^playwright\.config\.ts$/u)) {
    return [];
  }
  if (await portInUse(TEST_BACKEND_PORT)) {
    // 通ったとは記録しない（次のターンの終わりに流し直す）
    process.stderr.write('ほかのテストが流れているので、テストは流さなかった\n');
    return null;
  }
  const result = bin('playwright', ['test', '--only-changed=HEAD', '--pass-with-no-tests', '--reporter=line', `--output=${path.join(STATE, 'test-results')}`]);
  return result.status === 0 ? [] : [`npx playwright test --only-changed=HEAD が通らない（テストを書き換えて通さない。原因を直す）:\n${tail(result)}`];
}

function failed(problems) {
  const count = (fs.existsSync(FAIL) ? Number(fs.readFileSync(FAIL, 'utf8')) || 0 : 0) + 1;
  if (count > MAX_FAIL) {
    // 報告して止まるのを許す
    fs.rmSync(FAIL, { force: true });
    return 0;
  }
  fs.writeFileSync(FAIL, String(count));
  const last = count === MAX_FAIL
    ? `\n${MAX_FAIL} 回続けて通らなかった。これ以上は直さず、CLAUDE.md「うまくいかないとき」のとおり、原因と別の直し方を利用者に報告して止まる。`
    : `\n直してから終える（${count}/${MAX_FAIL} 回目）。`;
  process.stderr.write(`ターンの終わりの検査が通らない:\n${problems.join('\n')}${last}\n`);
  return 2;
}

function passed(print) {
  fs.writeFileSync(PASS, print);
  fs.rmSync(FAIL, { force: true });
  return 0;
}

async function run(files) {
  // 前に通ったときと同じ変更なら、流し直さない
  const print = fingerprint(files);
  fs.mkdirSync(STATE, { recursive: true });
  if (fs.existsSync(PASS) && fs.readFileSync(PASS, 'utf8') === print) {
    return 0;
  }
  const found = await staticChecks(files);
  // テストは時間がかかるので、ほかの検査が通ってから流す
  const problems = found.length > 0 ? found : await tests(files);
  if (problems === null) {
    return 0;
  }
  return problems.length > 0 ? failed(problems) : passed(print);
}

readStdin();
const changed = changedFiles();
try {
  process.exitCode = changed.length > 0 ? await run(changed) : 0;
} catch (error) {
  // hook 自体が落ちたときも、3 回で止める数え方に通す
  fs.mkdirSync(STATE, { recursive: true });
  process.exitCode = failed([`ターンの終わりの hook が失敗した: ${error.stack}`]);
}
