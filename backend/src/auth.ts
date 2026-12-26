import { aiReady } from './ai/provider.js';
import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { Me, TotpSetup, User } from '../../shared/types.js';
import { BASE_PATH, INFRA_MODE, LOCK_MINUTES, LOGIN_MAX_FAIL, PASSWORD_MIN, SESSION_HOURS } from './config.js';
import * as data from './db.js';
import { nowIso } from './dates.js';
import { bad, forbidden, rule, unauthorized, wrongPassword } from './errors.js';
import { MSG } from './messages.js';
import QRCode from 'qrcode';

type UserRow = User & { passwordHash: string; totpSecret: string | null; totpEnabled: boolean };
export const COOKIE = 'factory_session';
// B-056 ソフトウェアファウンドリのパスの下だけに送る（同じホスト名の社内のほかのアプリには送らない）
export const COOKIE_OPTIONS = { httpOnly: true, secure: INFRA_MODE === 'aws', sameSite: 'lax' as const, path: BASE_PATH };

export function hashPassword(pw: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${crypto.scryptSync(pw, salt, 64).toString('hex')}`;
}

function verify(pw: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  const actual = crypto.scryptSync(pw, salt, 64);
  return crypto.timingSafeEqual(actual, Buffer.from(hash, 'hex'));
}

export function temporaryPassword(): string {
  return crypto.randomBytes(12).toString('base64url');
}

const failures = new Map<string, { n: number; until: number }>();
// 誤り（パスワード・2 段階認証のコード）を、ログインの失敗として数える（5 回で 15 分ログインさせない）
function countFailure(loginId: string): void {
  const n = (failures.get(loginId)?.n ?? 0) + 1;
  failures.set(loginId, { n, until: n >= LOGIN_MAX_FAIL ? Date.now() + LOCK_MINUTES * 60_000 : 0 });
}
const locked = (loginId: string): boolean => (failures.get(loginId)?.until ?? 0) > Date.now();

export function login(loginId: string, password: string): { token: string; me: Me } {
  if (!loginId || !password) throw bad(MSG.E10, ['ログイン ID とパスワードを入れてください']);
  if (locked(loginId)) throw unauthorized(MSG.E08);
  const user = data.findOne<UserRow>('users', { loginId });
  // BR-46 無効にした利用者も、パスワードの誤りと同じ文言で断る（ログイン ID があるかを外から分からせない。B-002）
  if (!user || !verify(password, user.passwordHash) || user.disabled) {
    countFailure(loginId);
    throw unauthorized(MSG.E01);
  }
  // BR-45 失敗の数は、2 段階認証のコードを確かめるまで消さない（コードの誤りも続けて数える）
  const token = crypto.randomBytes(32).toString('hex');
  data.insert('sessions', { token, userId: user.id, expiresAt: nowIso(new Date(Date.now() + SESSION_HOURS * 3_600_000)), totpOk: false });
  return { token, me: toMe(user, false) };
}

// ===== 2 段階認証（BR-45。B-152）。RFC 6238 の TOTP（HMAC-SHA1・30 秒・6 桁）を node:crypto で確かめる =====
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32(buf: Buffer): string {
  let bits = '';
  for (const b of buf) bits += b.toString(2).padStart(8, '0');
  return (bits.match(/.{1,5}/g) ?? []).map((c) => B32[parseInt(c.padEnd(5, '0'), 2)]).join('');
}
function unbase32(s: string): Buffer {
  const bits = s.replace(/=+$/, '').toUpperCase().split('').map((c) => B32.indexOf(c).toString(2).padStart(5, '0')).join('');
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
}
export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', unbase32(secret)).update(counter).digest();
  const off = h[h.length - 1] & 0xf;
  return String((h.readUInt32BE(off) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
// 前後 1 つの時間の窓（30 秒）のずれまで受け付ける
function totpMatches(secret: string, code: string): boolean {
  const now = Math.floor(Date.now() / 30_000);
  return [-1, 0, 1].some((d) => crypto.timingSafeEqual(Buffer.from(totpCode(secret, now + d)), Buffer.from(code)));
}
const ISSUER = 'ソフトウェアファウンドリ';

// 登録の画面の QR コードと鍵。登録するまでは同じ鍵を返す（開き直しても認証アプリに入れた鍵が使える）
export async function totpSetup(user: User): Promise<TotpSetup> {
  const row = data.findOne<UserRow>('users', { id: user.id }) as UserRow;
  if (row.totpEnabled) throw rule(MSG.E23, ['2 段階認証は登録済みです']);
  const secret = row.totpSecret ?? base32(crypto.randomBytes(20));
  if (!row.totpSecret) data.update('users', { id: user.id }, { totpSecret: secret });
  const label = encodeURIComponent(`${ISSUER}:${row.loginId}`);
  const uri = `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(ISSUER)}&algorithm=SHA1&digits=6&period=30`;
  return { qr: await QRCode.toDataURL(uri, { margin: 1, width: 200 }), secret };
}
// コードを確かめ、セッションを確かめ済みにする。登録していなければ、確かめられたときに登録する
export function verifyTotp(user: User, token: string | undefined, code: unknown): Me {
  const row = data.findOne<UserRow>('users', { id: user.id }) as UserRow;
  if (locked(row.loginId)) throw unauthorized(MSG.E08);
  const c = typeof code === 'string' ? code.trim() : '';
  if (!/^\d{6}$/.test(c)) throw bad(MSG.E10, ['認証アプリの 6 桁のコードを入れてください']);
  if (!row.totpSecret || !totpMatches(row.totpSecret, c)) {
    countFailure(row.loginId);
    throw unauthorized(locked(row.loginId) ? MSG.E08 : MSG.E55);
  }
  failures.delete(row.loginId);
  data.tx(() => {
    if (!row.totpEnabled) data.update('users', { id: row.id }, { totpEnabled: true });
    data.update('sessions', { token }, { totpOk: true });
  });
  return toMe(data.findOne<User>('users', { id: row.id }) as User, true);
}
// FR-134 初期化する（鍵を消し、その利用者のログインを切る）
export function resetTotp(userId: number): void {
  data.tx(() => {
    data.update('users', { id: userId }, { totpSecret: null, totpEnabled: false });
    data.remove('sessions', { userId });
  });
}

// BR-33 元に戻せない操作と、権限・設定の操作の前に、パスワードを入れ直させる。プレビューや社内のほかのアプリの
// JavaScript は同じオリジンでソフトウェアファウンドリの API を呼べるが、パスワードは知らないため（B-056）。誤りはログインの失敗と同じに数える
export function requireReauth(user: User, password: unknown): void {
  const row = data.findOne<UserRow>('users', { id: user.id });
  const f = failures.get(user.loginId);
  if (f && f.until > Date.now()) throw wrongPassword(MSG.E08);
  if (typeof password !== 'string' || !password) throw wrongPassword(MSG.E48); // 入れていないだけなら、失敗に数えない
  if (!row || !verify(password, row.passwordHash)) {
    const n = (f?.n ?? 0) + 1;
    failures.set(user.loginId, { n, until: n >= LOGIN_MAX_FAIL ? Date.now() + LOCK_MINUTES * 60_000 : 0 });
    throw wrongPassword(MSG.E48);
  }
  failures.delete(user.loginId);
}

export function logout(token: string | undefined): void {
  if (token) data.remove('sessions', { token });
}

export function changePassword(user: User, current: string, next: string): void {
  const row = data.findOne<UserRow>('users', { id: user.id });
  if (!row || !verify(current ?? '', row.passwordHash)) throw bad(MSG.E10, ['現在のパスワードが違います']);
  if (!next || next.length < PASSWORD_MIN) throw bad(MSG.E10, [`新しいパスワードは ${PASSWORD_MIN} 文字以上にしてください`]);
  data.update('users', { id: user.id }, { passwordHash: hashPassword(next), mustChangePassword: false });
}

// totpOk: このセッションで 2 段階認証のコードを確かめたか（BR-45。B-152）
export function toMe(u: User, totpOk: boolean): Me {
  const totp = totpOk ? null : (u as UserRow).totpEnabled ? 'verify' : 'setup';
  return { id: u.id, name: u.name, role: u.role, mustChangePassword: u.mustChangePassword, aiReady: aiReady(), totp }; // B-082 管理者のログインで接続設定を開くため
}

function cookieToken(req: Request): string | undefined {
  const raw = req.headers.cookie ?? '';
  const m = raw.split(';').map((s) => s.trim()).find((s) => s.startsWith(COOKIE + '='));
  return m?.slice(COOKIE.length + 1);
}

function session(req: Request): { user: User; totpOk: boolean } | undefined {
  const token = cookieToken(req);
  if (!token) return undefined;
  const s = data.findOne<{ userId: number; expiresAt: string; totpOk: boolean }>('sessions', { token });
  if (!s || s.expiresAt < nowIso()) return undefined;
  const user = data.findOne<User>('users', { id: s.userId });
  return user && !user.disabled ? { user, totpOk: s.totpOk } : undefined; // B-002 無効にした利用者のセッションは使わせない
}
// 2 段階認証のコードを確かめたセッションの人だけ（プレビューなどの中継も、これで確かめる。BR-45）
export function currentUser(req: Request): User | undefined {
  const s = session(req);
  return s?.totpOk ? s.user : undefined;
}

export function tokenOf(req: Request): string | undefined {
  return cookieToken(req);
}

// BR-45 2 段階認証のコードを確かめる前に使える API
const BEFORE_TOTP = new Set(['/auth/me', '/auth/totp/setup', '/auth/totp', '/auth/logout']);
// ログインしていない人には、どの API も 401 を返す
export function requireLogin(req: Request, res: Response, next: NextFunction): void {
  const s = session(req);
  if (!s) {
    res.status(401).json({ error: cookieToken(req) ? MSG.E02 : MSG.E01 });
    return;
  }
  if (!s.totpOk && !BEFORE_TOTP.has(req.path)) {
    res.status(401).json({ error: MSG.E56 });
    return;
  }
  res.locals.user = s.user;
  res.locals.totpOk = s.totpOk;
  next();
}

export function requirePasswordChanged(user: User): void {
  if (user.mustChangePassword) throw forbidden(MSG.E04);
}

// BR-20 生成 AI の設定・利用者の登録・利用状況は管理者だけ
export function requireAdmin(user: User): void {
  if (user.role !== 'admin') throw forbidden(MSG.E03_ADMIN);
}
