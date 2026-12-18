import { useEffect, useState } from 'react';
import type { Me } from '../../../shared/types';
import { api, BASE } from '../api';

// ヘッダー：ロゴ・名前・パンくずリスト（どの画面でも「› プロジェクト」。B-029）・メニュー・利用者
export function Header({ me, path, navigate, onLogout, appName }: { me: Me | null; path: string; navigate: (p: string) => void; onLogout: () => void; appName?: string }) {
  const [open, setOpen] = useState(false);
  const [crumb, setCrumb] = useState<string | null>(null);
  useEffect(() => {
    const on = (e: Event) => setCrumb((e as CustomEvent<string | null>).detail);
    window.addEventListener('factory:crumb', on);
    return () => window.removeEventListener('factory:crumb', on);
  }, []);
  const inProject = path.startsWith('/projects/');
  const projectId = /^\/projects\/(\d+)/.exec(path)?.[1]; // SC-17 プロジェクトの管理（B-003）
  const name = appName ?? crumb;
  const menu = (label: string, to: string, active: boolean) => (
    <button type="button" onClick={() => navigate(to)} className={`h-9 cursor-pointer rounded-full px-4 text-[14px] font-bold ${active ? 'bg-selected text-green' : 'bg-transparent text-sub'}`}>{label}</button>
  );
  return (
    <header className="sticky top-0 z-30 flex h-16 items-center gap-4 border-b border-line bg-white px-6">
      <button type="button" onClick={() => me && me.aiReady && navigate('/')} className="flex cursor-pointer items-center gap-2 border-0 bg-transparent p-0">
        <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-[16px] font-bold text-white">業</span>
        <span className="text-[15px] font-bold text-ink">業務アプリ作成ソフトウェアファクトリー</span>
      </button>
      {me && (
        <nav aria-label="パンくずリスト" className="flex items-center gap-1.5 text-[14px] text-sub">
          ›
          <button type="button" onClick={() => navigate('/')} disabled={!me.aiReady} title={!me.aiReady ? '生成 AI の接続を確かめると使えます' : undefined} aria-current={path === '/' ? 'page' : undefined}
            className={`h-8 rounded-full border-0 px-3 text-[13px] font-bold ${path === '/' ? 'bg-selected text-green' : 'bg-transparent text-sub'} ${!me.aiReady ? 'cursor-not-allowed opacity-40' : 'cursor-pointer'}`}>プロジェクト</button>
          {inProject && <>› <b className="text-ink">{name || '（アプリ名はまだありません）'}</b></>}
        </nav>
      )}
      <div className="flex-1" />
      {me && (
        <>
          <nav className="flex gap-1" aria-label="メニュー">
            {inProject && projectId && menu('プロジェクトの管理', `/projects/${projectId}/manage`, path.endsWith('/manage'))}
            {me.role === 'admin' && menu('管理画面', '/admin', path.startsWith('/admin'))}
            {me.role === 'admin' && menu('設定', '/settings', path.startsWith('/settings'))}
          </nav>
          <div className="relative">
            {/* B-037 名前・役割（日付は出さない）と、その右に人の形のアバター（B-042） */}
            <button type="button" onClick={() => setOpen(!open)} className="flex cursor-pointer items-center gap-2 border-0 bg-transparent text-right text-[13px] leading-tight" aria-haspopup="menu" aria-expanded={open}>
              <span>
                <span className="block font-bold text-ink" data-testid="me-name">{me.name}</span>
                <span className="block text-[12px] text-sub" data-testid="me-role">{me.role === 'admin' ? '管理者' : '業務担当者'}</span>
              </span>
              <span aria-hidden="true" data-testid="avatar" className="flex h-8 w-8 items-center justify-center rounded-full bg-selected">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" className="text-green"><circle cx="12" cy="8" r="4" /><path d="M4 20c0-4 3.6-6 8-6s8 2 8 6z" /></svg>
              </span>
            </button>
            {open && (
              <div role="menu" className="absolute right-0 top-11 z-40 w-44 rounded-xl border border-line bg-white py-1 shadow-lg">
                <button role="menuitem" type="button" className="block w-full cursor-pointer bg-transparent px-4 py-2 text-left" onClick={() => { setOpen(false); navigate('/password'); }}>パスワードの変更</button>
                <button role="menuitem" type="button" className="block w-full cursor-pointer bg-transparent px-4 py-2 text-left" onClick={async () => { setOpen(false); await api.post('/auth/logout').catch(() => undefined); window.history.pushState(null, '', `${BASE}/`); onLogout(); }}>ログアウト</button>
              </div>
            )}
          </div>
        </>
      )}
    </header>
  );
}
