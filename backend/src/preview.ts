import type { Request, Response } from 'express';
import type { Project, User } from '../../shared/types.js';
import { currentUser } from './auth.js';
import * as data from './db.js';
import * as ws from './workspace.js';

// プロトタイプと作ったアプリのプレビューを返す（ローカルではパスで分ける）。作った人と管理者だけが開ける
export function servePreview(req: Request, res: Response): void {
  const user = currentUser(req) as User | undefined;
  const id = Number(req.params.id);
  const p = data.findOne<Project>('projects', { id });
  if (!user || !p || (p.ownerId !== user.id && user.role !== 'admin')) {
    res.status(404).send('見つかりません');
    return;
  }
  const file = req.params.kind === 'prototype' ? 'docs/プロトタイプ_画面イメージ/index.html' : 'app/index.html';
  const html = ws.read(id, file);
  if (!html) {
    res.status(404).send('まだできていません');
    return;
  }
  res.setHeader('Content-Security-Policy', "default-src 'self' 'unsafe-inline' data:; frame-ancestors 'none'");
  res.type('html').send(html);
}
