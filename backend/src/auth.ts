import { aiReady } from './ai/provider.js';
import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { Me, User } from '../../shared/types.js';
import { LOCK_MINUTES, LOGIN_MAX_FAIL, PASSWORD_MIN, SESSION_HOURS } from './config.js';
import * as data from './db.js';
import { nowIso, today } from './dates.js';
import { bad, forbidden, unauthorized } from './errors.js';
import { MSG } from './messages.js';

type UserRow = User & { passwordHash: string };
export const COOKIE = 'factory_session';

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

export function login(loginId: string, password: string): { token: string; me: Me } {
  if (!loginId || !password) throw bad(MSG.E10, ['ログイン ID とパスワードを入れてください']);
  const f = failures.get(loginId);
  if (f && f.until > Date.now()) throw unauthorized(MSG.E08);
  const user = data.findOne<UserRow>('users', { loginId });
  if (!user || !verify(password, user.passwordHash)) {
    const n = (f?.n ?? 0) + 1;
    failures.set(loginId, { n, until: n >= LOGIN_MAX_FAIL ? Date.now() + LOCK_MINUTES * 60_000 : 0 });
    throw unauthorized(MSG.E01);
  }
  failures.delete(loginId);
  const token = crypto.randomBytes(32).toString('hex');
  data.insert('sessions', { token, userId: user.id, expiresAt: nowIso(new Date(Date.now() + SESSION_HOURS * 3_600_000)) });
  return { token, me: toMe(user) };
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

export function toMe(u: User): Me {
  return { id: u.id, name: u.name, role: u.role, mustChangePassword: u.mustChangePassword, today: today(), aiReady: aiReady() };
}

function cookieToken(req: Request): string | undefined {
  const raw = req.headers.cookie ?? '';
  const m = raw.split(';').map((s) => s.trim()).find((s) => s.startsWith(COOKIE + '='));
  return m?.slice(COOKIE.length + 1);
}

export function currentUser(req: Request): User | undefined {
  const token = cookieToken(req);
  if (!token) return undefined;
  const s = data.findOne<{ userId: number; expiresAt: string }>('sessions', { token });
  if (!s || s.expiresAt < nowIso()) return undefined;
  return data.findOne<User>('users', { id: s.userId });
}

export function tokenOf(req: Request): string | undefined {
  return cookieToken(req);
}

// ログインしていない人には、どの API も 401 を返す
export function requireLogin(req: Request, res: Response, next: NextFunction): void {
  const user = currentUser(req);
  if (!user) {
    res.status(401).json({ error: cookieToken(req) ? MSG.E02 : MSG.E01 });
    return;
  }
  res.locals.user = user;
  next();
}

export function requirePasswordChanged(user: User): void {
  if (user.mustChangePassword) throw forbidden(MSG.E04);
}

// BR-20 生成 AI の設定・利用者の登録・利用状況は管理者だけ
export function requireAdmin(user: User): void {
  if (user.role !== 'admin') throw forbidden(MSG.E03_ADMIN);
}
