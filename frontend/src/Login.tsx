import { useState, type FormEvent } from 'react';
import type { Me } from '../../shared/types';
import { api } from './api';
import { Button, Req } from './components/ui';

// SC-00 ログイン。仮のパスワードのとき（と、メニューから開いたとき）はパスワードの変更
export function Login({ me, onDone, fail, change }: { me: Me | null; onDone: (m: Me, msg?: string) => void; fail: (e: unknown) => void; change?: boolean }) {
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const changing = change || !!me?.mustChangePassword;

  const errs = changing
    ? { current: current ? '' : 'パスワードを入れてください', next: next.length >= 12 ? '' : '12 文字以上にしてください', again: again === next ? '' : '新しいパスワードと同じにしてください' }
    : { loginId: loginId ? '' : 'ログイン ID を入れてください', password: password ? '' : 'パスワードを入れてください' };
  const ok = Object.values(errs).every((e) => !e);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (!ok || busy) return;
    setBusy(true);
    try {
      if (changing) {
        await api.post('/auth/password', { currentPassword: current, newPassword: next });
        onDone(await api.get<Me>('/auth/me'), 'パスワードを変えました');
      } else {
        onDone(await api.post<Me>('/auth/login', { loginId, password }));
      }
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  const field = (label: string, value: string, set: (v: string) => void, type: string, err: string | undefined, name: string) => (
    <label className="mb-4 block">
      <span className="mb-1 block font-bold">{label}<Req /></span>
      <input type={type} name={name} aria-label={label} value={value} onChange={(e) => set(e.target.value)} aria-invalid={tried && !!err} className="w-full" autoComplete={type === 'password' ? (name === 'password' || name === 'current' ? 'current-password' : 'new-password') : 'username'} />
      {tried && err && <span className="mt-1 block text-[13px] text-error">{err}</span>}
    </label>
  );

  return (
    <main className="flex justify-center px-6 pt-16">
      <form onSubmit={submit} className="w-[400px] rounded-xl border border-line bg-white p-8" noValidate>
        <h1 className="mb-6 mt-0 text-[20px]">{changing ? 'パスワードの変更' : 'ログイン'}</h1>
        {changing && !change && <p className="mt-0 text-sub">仮のパスワードでログインしました。新しいパスワードに変えてください。</p>}
        {changing ? (
          <>
            {field('現在のパスワード', current, setCurrent, 'password', errs.current, 'current')}
            {field('新しいパスワード', next, setNext, 'password', errs.next, 'new')}
            {field('新しいパスワード（確かめ）', again, setAgain, 'password', errs.again, 'again')}
          </>
        ) : (
          <>
            {field('ログイン ID', loginId, setLoginId, 'text', errs.loginId, 'loginId')}
            {field('パスワード', password, setPassword, 'password', errs.password, 'password')}
          </>
        )}
        <div className="flex justify-end"><Button type="submit" disabled={busy}>{changing ? 'パスワードを変える' : 'ログイン'}</Button></div>
      </form>
    </main>
  );
}
