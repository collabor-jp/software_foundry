import { useCallback, useEffect, useMemo, useState } from 'react';
import type { JobView, Me } from '../../shared/types';
import { api, ApiError, BASE, isJob, waitJob } from './api';
import { Ctx, Footer, JobModal, type AppCtx } from './components/ui';
import { Header } from './components/Header';
import { Login } from './Login';
import { ProjectList } from './projects/ProjectList';
import { ProjectFrame } from './projects/ProjectFrame';
import { Admin, Settings } from './admin/Admin';

// 画面の中のパス（/projects/1 など）。URL では BASE（/factory）の下に置く（B-056）
const here = () => window.location.pathname.slice(BASE.length) || '/';
function usePath(): [string, (p: string) => void] {
  const [path, setPath] = useState(here);
  useEffect(() => {
    const on = () => setPath(here());
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);
  const navigate = useCallback((p: string) => {
    window.history.pushState(null, '', BASE + p);
    setPath(p);
  }, []);
  return [path, navigate];
}

export function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null); // フッターはエラーだけ（B-042）
  const [job, setJob] = useState<{ title: string; view: JobView | null } | null>(null);
  const [path, navigate] = usePath();

  useEffect(() => {
    api.get<Me>('/auth/me').then(setMe, () => setMe(null));
    const out = () => setMe(null);
    window.addEventListener('factory:logout', out);
    return () => window.removeEventListener('factory:logout', out);
  }, []);

  const showError = useCallback((text: string) => setError(text), []);
  const fail = useCallback((e: unknown) => {
    const err = e instanceof ApiError ? e : new ApiError(0, '処理に失敗しました。');
    setError(err.details.length ? `${err.message}（${err.details.join('・')}）` : err.message);
  }, []);
  useEffect(() => {
    const clear = () => setError(null);
    window.addEventListener('factory:act', clear);
    return () => window.removeEventListener('factory:act', clear);
  }, []);

  const run = useCallback(async <T,>(title: string, call: () => Promise<T>, opts?: { modal?: boolean }): Promise<T | JobView | null> => {
    try {
      if (opts?.modal) setJob({ title, view: null });
      const out = await call();
      if (!isJob(out)) { if (opts?.modal) setJob(null); return out; }
      setJob({ title, view: null });
      // FR-101 終わっても失敗しても、処理中のモーダルは「OK」を押すまで開いておく（結果は後ろの画面に出す）
      const done = await waitJob(out.jobId, (v) => setJob({ title, view: v }));
      if (done.status === 'failed') {
        setError(done.error ?? 'AI の処理が途中で止まりました。もう一度お試しください。');
        return null;
      }
      if (done.result?.error) setError(done.result.error); // MSG-E45
      return done;
    } catch (e) {
      setJob(null);
      fail(e);
      return null;
    }
  }, [fail]);

  const refreshMe = useCallback(() => { api.get<Me>('/auth/me').then(setMe, () => undefined); }, []);
  const jobOpen = job !== null;
  const ctx = useMemo<AppCtx | null>(() => (me ? { me, showError, fail, run, navigate, refreshMe, jobOpen } : null), [me, showError, fail, run, navigate, refreshMe, jobOpen]);

  // FR-09 生成 AI の接続が確認できていなければ、管理者は設定の「接続設定（AIプロバイダー）」を開く
  const adminBlocked = !!me && !me.mustChangePassword && me.role === 'admin' && !me.aiReady;
  useEffect(() => {
    if (adminBlocked && path !== '/settings/ai' && path !== '/password') { window.history.replaceState(null, '', `${BASE}/settings/ai`); navigate('/settings/ai'); }
  }, [adminBlocked, path, navigate]);

  if (me === undefined) return null;
  if (!me || me.mustChangePassword || !ctx) {
    return (
      <>
        <Header me={null} path={path} navigate={navigate} onLogout={() => setMe(null)} />
        <Login me={me ?? null} onDone={(m) => { setMe(m); navigate('/'); }} fail={fail} />
        <Footer error={error} />
      </>
    );
  }

  const projectMatch = /^\/projects\/(\d+)(\/manage)?/.exec(path);
  const adminMatch = /^\/admin(?:\/(\w+))?/.exec(path);
  const settingsMatch = /^\/settings(?:\/(\w+))?/.exec(path);
  return (
    <Ctx.Provider value={ctx}>
      <Header me={me} path={path} navigate={navigate} onLogout={() => { setMe(null); setError(null); }} />
      <main className="mx-auto max-w-[1440px] px-6 pb-14 pt-6">
        {path === '/password' ? <Login me={me} change fail={fail} onDone={(m) => { setMe(m); navigate('/'); }} />
          : !me.aiReady && me.role !== 'admin' ? <div className="rounded-lg border border-warn bg-[#FFF6EB] px-4 py-3 font-bold text-warn-text" data-testid="ai-not-ready">生成 AI の接続が確認できていません。管理者に設定を頼んでください</div>
          : projectMatch ? <ProjectFrame key={projectMatch[1]} id={Number(projectMatch[1])} manage={!!projectMatch[2]} />
          : adminMatch && me.role === 'admin' ? <Admin tab={adminMatch[1] ?? 'usage'} />
          : settingsMatch && me.role === 'admin' ? <Settings tab={settingsMatch[1] ?? 'ai'} />
          : <ProjectList />}
      </main>
      {job && <JobModal job={job.view} title={job.title} onClose={() => setJob(null)} />}
      <Footer error={error} />
    </Ctx.Provider>
  );
}
