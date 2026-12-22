import { expect, test } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// B-146 イメージを作る手順（infra/build-images.sh）が、入口のパス（BASE_PATH）の形を AWS に触る前に確かめる
// aws の偽物は、呼ばれたら記録して失敗する（AWS と Docker は使わない。docs/implementation.md「テストの方針」）
function build(basePath: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-build-'));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.mkdirSync(path.join(dir, 'infra'));
  const log = path.join(dir, 'aws.log');
  fs.writeFileSync(path.join(bin, 'aws'), '#!/usr/bin/env bash\necho "$*" >> "$AWS_LOG"\nexit 1\n', { mode: 0o755 });
  // Windows で取り出すと改行が CRLF になるので、bash に渡す前に LF にする
  const script = path.join(dir, 'infra', 'build-images.sh');
  fs.writeFileSync(script, fs.readFileSync('infra/build-images.sh', 'utf8').replace(/\r\n/g, '\n'));
  const r = spawnSync('bash', [script], { encoding: 'utf8', env: { ...process.env, BASE_PATH: basePath,
    PATH: `${bin}${path.delimiter}${process.env.PATH}`, AWS_LOG: log } });
  return { code: r.status, out: r.stdout + r.stderr, aws: fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '' };
}

test('AC-211 入口のパスの形が誤っていると、AWS に触る前に理由を出して止まる。正しい形なら先に進む', () => {
  for (const bad of ['software_foundry', '/software_foundry/', '/', '/soft ware', '/a;b', '/a/../b']) {
    const r = build(bad);
    expect(r.code, bad).not.toBe(0);
    expect(r.out, bad).toContain('入口のパス');
    expect(r.aws, bad).toBe('');
  }
  for (const good of ['/software_foundry', '/factory', '/apps/factory-1']) {
    const r = build(good);
    expect(r.out, good).not.toContain('入口のパス');
    expect(r.aws, good).toContain('sts get-caller-identity');
  }
});
