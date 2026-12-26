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
  const [error, setErrorState] = useState<{ text: string; trace: boolean } | null>(null); // フッタはエラーだけ（B-042）。trace: 処理の内容を見るリンクを出す（B-139）
  const setError = useCallback((text: string | null, trace = false) => setErrorState(text === null ? null : { text, trace }), []);
  const [job, setJob] = useState<{ title: string; view: JobView | null } | null>(null);
  const [path, navigate] = usePath();

  useEffect(() => {
    api.get<Me>('/auth/me').then(setMe, () => setMe(null));
    const out = () => setMe(null);
    window.addEventListener('factory:logout', out);
    return () => window.removeEventListener('factory:logout', out);
  }, []);

  const showError = useCallback((text: string) => setError(text), [setError]);
  const fail = useCallback((e: unknown) => {
    const err = e instanceof ApiError ? e : new ApiError(0, '処理に失敗しました。');
    setError(err.details.length ? `${err.message}（${err.details.join('・')}）` : err.message, err.status === 0 || err.status >= 500);
  }, [setError]);
  useEffect(() => {
    const clear = () => setError(null);
    window.addEventListener('factory:act', clear);
    return () => window.removeEventListener('factory:act', clear);
  }, [setError]);

  const run = useCallback(async <T,>(title: string, call: () => Promise<T>, opts?: { modal?: boolean }): Promise<T | JobView | null> => {
    try {
      if (opts?.modal) setJob({ title, view: null });
      const out = await call();
      if (!isJob(out)) { if (opts?.modal) setJob(null); return out; }
      setJob({ title, view: null });
      // FR-101 終わっても失敗しても、処理中のモーダルは「OK」を押すまで開いておく（結果は後ろの画面に出す）
      const done = await waitJob(out.jobId, (v) => setJob({ title, view: v }));
      if (done.status === 'failed') {
        setError(done.error ?? 'AI の処理が途中で止まりました。もう一度お試しください。', true);
        return null;
      }
      if (done.result?.error) setError(done.result.error, true); // MSG-E45
      return done;
    } catch (e) {
      setJob(null);
      fail(e);
      return null;
    }
  }, [fail, setError]);

  const jobOpen = job !== null;
  // FR-09 管理者は、生成 AI の接続が確認できていなければ、ログインしたときにシステム管理の「生成AIプロバイダ」を開く（B-193）。
  // 止めはしない（ほかの画面にも移れる）。業務担当者は一覧を出し、プロジェクトの中で MSG-E43 を出す（B-076・B-082）
  const loggedIn = useCallback((user: Me) => { setMe(user); navigate(user.role === 'admin' && !user.totp && !user.mustChangePassword && !user.aiReady ? '/admin/ai' : '/'); }, [navigate]);
  const ctx = useMemo<AppCtx | null>(() => (me ? { me, showError, fail, run, navigate, jobOpen } : null), [me, showError, fail, run, navigate, jobOpen]);

  if (me === undefined) return null;
  if (!me || me.totp || me.mustChangePassword || !ctx) {
    return (
      <>
        <Header me={null} path={path} navigate={navigate} onLogout={() => setMe(null)} />
        <Login me={me ?? null} onDone={loggedIn} fail={fail} onLogout={() => setMe(null)} />
        <Footer error={error?.text ?? null} />
      </>
    );
  }

  const projectMatch = /^\/projects\/(\d+)(\/manage(?:\/(\w+))?)?/.exec(path);
  // B-193 システム管理の 利用状況・コンソール は Admin、プロキシ・生成AIプロバイダ・GitHub・利用者リスト は Settings
  const adminMatch = /^\/admin(?:\/(?<tab>usage|console)(?:\/(?<pid>\d+))?)?$/u.exec(path);
  // B-139 処理の失敗とバックエンドの誤りから、管理者はコンソール（プロジェクトの中ならそのアプリのタブ）へ、業務担当者はそのプロジェクトの処理の履歴へ（BR-02 コンソールは管理者だけ）
  const pid = projectMatch?.[1];
  const link = !error?.trace ? null
    : me.role === 'admin' ? { label: 'コンソールで見る', onClick: () => navigate(pid ? `/admin/console/${pid}` : '/admin/console') }
    : pid ? { label: '処理の履歴を見る', onClick: () => navigate(`/projects/${pid}/manage/jobs`) } : null;
  const settingsMatch = /^\/admin\/(?<tab>proxy|ai|github|users)$/u.exec(path);
  return (
    <Ctx.Provider value={ctx}>
      <Header me={me} path={path} navigate={navigate} onLogout={() => { setMe(null); setError(null); }} />
      <main className="px-6 pb-14 pt-6">
        {path === '/password' ? <Login me={me} change fail={fail} onDone={loggedIn} />
          : projectMatch ? <ProjectFrame key={projectMatch[1]} id={Number(projectMatch[1])} manage={!!projectMatch[2]} manageTab={projectMatch[3]} />
          : adminMatch && me.role === 'admin' ? <Admin tab={adminMatch[1] ?? 'usage'} projectId={adminMatch[2] ? Number(adminMatch[2]) : null} />
          : settingsMatch && me.role === 'admin' ? <Settings tab={settingsMatch[1] ?? 'ai'} />
          : <ProjectList />}
      </main>
      {job && <JobModal job={job.view} title={job.title} onClose={() => setJob(null)} />}
      <Footer error={error?.text ?? null} link={link} />
    </Ctx.Provider>
  );
}
