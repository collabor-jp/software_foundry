import fs from 'node:fs';
import path from 'node:path';
import { LOG_FILE } from './config.js';

// ログにはパスワード・API キー・業務データとアプリ原案の中身・AI への問い合わせの本文を出さない（docs/security.md 7.3.）
fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });

export function log(message: string): void {
  const line = `${new Date().toISOString()} ${message}`;
  console.log(line);
  fs.appendFileSync(LOG_FILE, line + '\n');
}
