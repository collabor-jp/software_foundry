import { useEffect, useState, type FormEvent } from 'react';
import type { Me, TotpSetup } from '../../shared/types';
import { api } from './api';
import { Button, Req } from './components/ui';

// SC-00 ログイン。パスワードの後は 2 段階認証（B-152）、仮のパスワードのとき（と、メニューから開いたとき）はパスワードの変更
export function Login({ me, onDone, fail, change, onLogout }: { me: Me | null; onDone: (m: Me) => void; fail: (e: unknown) => void; change?: boolean; onLogout?: () => void }) {
  if (me?.totp && !change) return <Totp mode={me.totp} onDone={onDone} fail={fail} onLogout={onLogout ?? (() => undefined)} />;
  return <PasswordForm me={me} onDone={onDone} fail={fail} change={change} />;
}

// BR-45・FR-133 2 段階認証。登録していなければ QR コードと鍵を出して登録し、登録済みならコードだけを聞く（B-152）
function Totp({ mode, onDone, fail, onLogout }: { mode: 'setup' | 'verify'; onDone: (m: Me) => void; fail: (e: unknown) => void; onLogout: () => void }) {
  const [setup, setSetup] = useState<TotpSetup | null>(null);
  const [code, setCode] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (mode === 'setup') api.get<TotpSetup>('/auth/totp/setup').then(setSetup, fail); }, [mode, fail]);
  const err = /^\d{6}$/.test(code.trim()) ? '' : '認証アプリの 6 桁のコードを入れてください';
  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (err || busy) return;
    setBusy(true);
    try {
      onDone(await api.post<Me>('/auth/totp', { code: code.trim() }));
    } catch (x) {
      fail(x);
    } finally {
      setBusy(false);
    }
  }
  async function cancel() {
    await api.post('/auth/logout').catch(() => undefined);
    onLogout();
  }
  return (
    <main className="flex justify-center px-6 pt-16">
      <form onSubmit={submit} className="w-[400px] rounded-xl border border-line bg-white p-8" noValidate>
        <h1 className="mb-6 mt-0 text-[20px]">{mode === 'setup' ? '2 段階認証の登録' : '2 段階認証'}</h1>
        <p className="mt-0 text-sub">{mode === 'setup' ? 'スマートフォンの認証アプリ（Google Authenticator など）で QR コードを読み取り、出てきた 6 桁のコードを入れてください。' : '認証アプリ（Google Authenticator など）に出ている 6 桁のコードを入れてください。'}</p>
        {mode === 'setup' && setup && (
          <div className="mb-4 text-center">
            <img src={setup.qr} alt="2 段階認証の QR コード" width={200} height={200} className="mx-auto block" />
            <p className="mb-1 mt-2 text-[13px] text-sub">QR コードを読めないときは、この鍵を手で入れてください</p>
            <p className="m-0 font-mono text-[14px] font-bold" data-testid="totp-secret">{setup.secret.match(/.{1,4}/g)?.join(' ')}</p>
          </div>
        )}
        <label className="mb-4 block">
          <span className="mb-1 block font-bold">認証アプリのコード<Req /></span>
          <input type="text" name="code" aria-label="認証アプリのコード" inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={code} onChange={(e) => setCode(e.target.value)} aria-invalid={tried && !!err} className="w-full" autoFocus />
          {tried && err && <span className="mt-1 block text-[13px] text-error">{err}</span>}
        </label>
        <div className="flex justify-end gap-2">
          <Button variant="gray" onClick={() => void cancel()}>キャンセル</Button>
          <Button type="submit" disabled={busy}>{mode === 'setup' ? '登録する' : '確かめる'}</Button>
        </div>
      </form>
    </main>
  );
}

function PasswordForm({ me, onDone, fail, change }: { me: Me | null; onDone: (m: Me) => void; fail: (e: unknown) => void; change?: boolean }) {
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
        onDone(await api.get<Me>('/auth/me'));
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
