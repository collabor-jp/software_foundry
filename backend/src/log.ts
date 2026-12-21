import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, type ExecFileSyncOptions } from 'node:child_process';
import type { ConsoleKind, ConsoleLine } from '../../shared/types.js';
import { LOG_FILE } from './config.js';

// ログにはパスワード・API キー・業務データとアプリ原案の中身・AI への問い合わせの本文を出さない（docs/security.md 7.3.）
// 直近の行はメモリにも持ち、システム管理の「コンソール」で見せる（FR-10）
fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });

const KEEP = 2000;
const lines: ConsoleLine[] = [];
let seq = 0;

export function log(message: string, kind: ConsoleKind = 'info'): void {
  const at = new Date();
  const line = `${at.toISOString()} ${kind === 'info' ? '' : `[${kind}] `}${message}`;
  console.log(line);
  fs.appendFileSync(LOG_FILE, line + '\n');
  lines.push({ no: ++seq, at: at.toISOString(), kind, text: message });
  if (lines.length > KEEP) lines.splice(0, lines.length - KEEP);
}

// 誤りの文とスタックトレース
export function logError(context: string, e: unknown): void {
  const err = e instanceof Error ? e : new Error(String(e));
  log(`${context}: ${err.name}: ${err.message}\n${(err.stack ?? '').split('\n').slice(1).join('\n')}`, 'error');
}

export function consoleAfter(no: number): ConsoleLine[] {
  return lines.filter((l) => l.no > no);
}

// コマンドを実行し、コマンドと終了コードを記録する。出力は記録しない（業務データの中身を含みうるため）
export function run(cmd: string, args: string[], opts: ExecFileSyncOptions & { encoding: 'utf8' }): string;
export function run(cmd: string, args: string[], opts: ExecFileSyncOptions & { encoding: 'buffer' }): Buffer; // 中身をそのまま返す（B-130 のファイルと zip）
export function run(cmd: string, args: string[], opts: ExecFileSyncOptions & { encoding: 'utf8' | 'buffer' }): string | Buffer {
  const cwd = opts.cwd ? ` (${path.basename(String(opts.cwd))})` : '';
  const shown = args.map((a) => (/[\s"]/.test(a) ? JSON.stringify(a.length > 120 ? `${a.slice(0, 120)}…` : a) : a)).join(' ');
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
