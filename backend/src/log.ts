import fs from 'node:fs';
import { AsyncLocalStorage } from 'node:async_hooks';
import path from 'node:path';
import { execFileSync, spawn, type ExecFileSyncOptions } from 'node:child_process';
import type { ConsoleKind, ConsoleLine } from '../../shared/types.js';
import { LOG_FILE } from './config.js';

// ログにはパスワード・API キー・業務データとアプリ原案の中身・AI への問い合わせの本文を出さない（docs/security.md 7.3.）
// 直近の行はメモリにも持ち、システム管理の「コンソール」で見せる（FR-10）
fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });

const KEEP = 2000;
type Line = Omit<ConsoleLine, 'appName' | 'folder'>; // アプリ名とプロジェクト名は見せるときに付ける（store.ts）
const lines: Line[] = [];
let seq = 0;

// B-139 プロジェクトの API と処理の中で記録した行に、そのプロジェクトを付ける（非同期の呼び出しにも引き継ぐ）
const scope = new AsyncLocalStorage<number>();
export const withProject = <T>(projectId: number, fn: () => T): T => scope.run(projectId, fn);

export function log(message: string, kind: ConsoleKind = 'info', projectId: number | null = scope.getStore() ?? null): void {
  const at = new Date();
  const line = `${at.toISOString()} ${kind === 'info' ? '' : `[${kind}] `}${projectId ? `[p${projectId}] ` : ''}${message}`;
  console.log(line);
  fs.appendFileSync(LOG_FILE, line + '\n');
  lines.push({ no: ++seq, at: at.toISOString(), kind, text: message, projectId });
  if (lines.length > KEEP) lines.splice(0, lines.length - KEEP);
}

// 誤りの文とスタックトレース
export function logError(context: string, e: unknown): void {
  const err = e instanceof Error ? e : new Error(String(e));
  log(`${context}: ${err.name}: ${err.message}\n${(err.stack ?? '').split('\n').slice(1).join('\n')}`, 'error');
}

export function consoleAfter(no: number): Line[] {
  return lines.filter((l) => l.no > no);
}

const shownOf = (args: string[], cwd: unknown) => ({
  cwd: cwd ? ` (${path.basename(String(cwd))})` : '',
  shown: args.map((a) => (/[\s"]/.test(a) ? JSON.stringify(a.length > 120 ? `${a.slice(0, 120)}…` : a) : a)).join(' '),
});

// コマンドを実行し、コマンドと終了コードを記録する。出力は記録しない（業務データの中身を含みうるため）
export function run(cmd: string, args: string[], opts: ExecFileSyncOptions & { encoding: 'utf8' }): string;
export function run(cmd: string, args: string[], opts: ExecFileSyncOptions & { encoding: 'buffer' }): Buffer; // 中身をそのまま返す（B-130 のファイルと zip）
export function run(cmd: string, args: string[], opts: ExecFileSyncOptions & { encoding: 'utf8' | 'buffer' }): string | Buffer {
  const { cwd, shown } = shownOf(args, opts.cwd);
  const started = Date.now();
  try {
    const out = execFileSync(cmd, args, opts) as string | Buffer;
    log(`$ ${cmd} ${shown}${cwd} → 0 (${Date.now() - started}ms)`, 'cmd');
    return out;
  } catch (e) {
    const x = e as { status?: number; stderr?: Buffer | string };
    log(`$ ${cmd} ${shown}${cwd} → ${x.status ?? 'error'} (${Date.now() - started}ms)\n${String(x.stderr ?? '').trim().slice(0, 2000)}`, 'cmd'); // 失敗を呼び出し側で扱うこともあるので cmd のまま
    throw e;
  }
}

// B-119 時間のかかるコマンド（隔離のコンテナでのテスト・イメージの作成・push）は、待つあいだもほかの要求に答えるように非同期で流す
// 記録の仕方と、失敗したときの誤り（status・stderr）の形は run と同じにする。input は標準入力に書く（docker login のパスワード）
export function runAsync(cmd: string, args: string[], opts: { input?: string; timeout?: number } = {}): Promise<string> {
  const { shown } = shownOf(args, null);
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'], timeout: opts.timeout });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => { stdout += d.toString('utf8'); });
    child.stderr.on('data', (d: Buffer) => { stderr += d.toString('utf8'); });
    child.stdin.end(opts.input ?? '');
    let settled = false; // error と close の両方が来ても 1 回だけ記録する
    const fail = (status: number | null, message: string) => {
      if (settled) return;
      settled = true;
      log(`$ ${cmd} ${shown} → ${status ?? 'error'} (${Date.now() - started}ms)\n${stderr.trim().slice(0, 2000)}`, 'cmd');
      reject(Object.assign(new Error(message), { status, stderr }));
    };
    child.on('error', (e) => fail(null, e.message));
    child.on('close', (code, signal) => {
      if (code === 0 && !settled) {
        settled = true;
        log(`$ ${cmd} ${shown} → 0 (${Date.now() - started}ms)`, 'cmd');
        resolve(stdout);
      } else fail(code, `Command failed: ${cmd} ${shown}${signal ? `（${signal}）` : ''}\n${stderr}`);
    });
  });
}
