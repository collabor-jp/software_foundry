import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { JobView, Me, Phase } from '../../../shared/types';
import { ApiError } from '../api';
import { PHASE_CLASS } from '../format';

// ===== アプリ全体で使う状態（ログインしている人・知らせ・AI の処理） =====
export interface AppCtx {
  me: Me;
  showError: (text: string) => void; // フッターに出すのはエラーだけ（B-042）
  fail: (e: unknown) => void;
  // 操作を送り、202 なら処理中のモーダルを出して終わるまで待つ。失敗したら null
  run: <T>(title: string, call: () => Promise<T>, opts?: { modal?: boolean }) => Promise<T | JobView | null>; // modal: 処理の番号を待たずに、すぐ処理中のモーダルを出す
  navigate: (path: string) => void;
  jobOpen: boolean; // 処理中のモーダルが開いている（紙吹雪を「OK」で閉じた後に出すため。B-045）
}
export const Ctx = createContext<AppCtx | null>(null);
// 生成 AI の接続が確認できていないあいだは、AI を使う操作のボタン（ai）を押せなくする（FR-09）
export const AiBlocked = createContext(false);

// B-125 ボタンの帯（中身の枠の下端）。ステップの画面は <Foot> で帯に部品を出す。読むだけで開いたときは押せなくする
export const FootSlot = createContext<{ el: HTMLElement | null; readOnly: boolean }>({ el: null, readOnly: false });
export function Foot({ left, children }: { left?: ReactNode; children?: ReactNode }) {
  const { el, readOnly } = useContext(FootSlot);
  if (!el) return null;
  return createPortal(
    <fieldset disabled={readOnly} className="m-0 contents border-0 p-0">
      <div className="flex flex-1 items-center gap-3">{left}</div>
      {children}
    </fieldset>,
    el,
  );
}
export const useApp = () => useContext(Ctx) as AppCtx;

type Variant = 'primary' | 'secondary' | 'gray' | 'danger';
const VARIANT: Record<Variant, string> = {
  primary: 'bg-primary text-white',
  secondary: 'bg-selected text-green',
  gray: 'bg-divider text-sub',
  danger: 'bg-error text-white',
};

// nav: 段階・ステップを移るボタン。その画面に留まる操作と見分けられるように、二重線の枠を付ける（FR-125。B-136）
export function Button({ children, onClick, variant = 'primary', disabled: off, type = 'button', title, className = '', ai = false, nav = false }: {
  children: ReactNode; onClick?: () => void; variant?: Variant; disabled?: boolean; type?: 'button' | 'submit'; title?: string; className?: string; ai?: boolean; nav?: boolean;
}) {
  const blocked = useContext(AiBlocked);
  const disabled = off || (ai && blocked);
  const frame = nav ? `border-[3px] border-double ${variant === 'primary' ? 'border-green-hover' : 'border-faint'}` : '';
  return (
    <button type={type} title={title} onClick={onClick} disabled={disabled} data-nav={nav || undefined}
      className={`inline-flex h-10 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full px-5 text-[14px] font-bold ${VARIANT[variant]} ${frame} ${disabled ? 'cursor-not-allowed opacity-40' : 'cursor-pointer'} ${className}`}>
      {children}
    </button>
  );
}

export function PhaseLabel({ phase, label }: { phase: Phase; label?: string }) {
  return <span className={`inline-block rounded-full px-2.5 py-0.5 text-[12px] font-bold ${PHASE_CLASS[phase]}`}>{label ?? phase}</span>;
}

export function Dialog({ title, children, actions, width = 480 }: { title: string; children: ReactNode; actions?: ReactNode; width?: number }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30" role="dialog" aria-modal="true" aria-label={title}>
      <div className="max-h-[90vh] overflow-hidden rounded-2xl bg-white shadow-xl" style={{ width }}>
        <div className="bg-bg px-6 py-3 text-[16px] font-bold">{title}</div>
        <div className="max-h-[calc(90vh-130px)] overflow-auto px-6 py-4">{children}</div>
        {actions && <div className="flex justify-end gap-2 px-6 pb-5">{actions}</div>}
      </div>
    </div>
  );
}

// アーカイブ・削除の確認のダイアログの確かめる内容。カテゴリー・項目・内容の表（null の行は出さない。B-075・B-114）
export type ConfirmRow = { cat: string; item: string; val: string } | null | false | '' | undefined;
export function ConfirmTable({ rows }: { rows: ConfirmRow[] }) {
  const shown = rows.filter((r): r is { cat: string; item: string; val: string } => !!r);
  const cell = 'border-b border-line px-2.5 py-1.5 align-top';
  return (
    <table className="mb-3 w-full border-collapse text-[13px]" aria-label="確かめる内容">
      <thead><tr>{['カテゴリー', '項目', '内容'].map((h) => <th key={h} scope="col" className={`${cell} bg-bg text-left font-bold`}>{h}</th>)}</tr></thead>
      <tbody>
        {shown.map((r, i) => (
          <tr key={`${r.cat}-${r.item}`}>
            {/* 同じカテゴリーの 2 行目からは空ける */}
            <td className={`${cell} whitespace-nowrap font-bold`}>{i > 0 && shown[i - 1].cat === r.cat ? '' : r.cat}</td>
            <td className={`${cell} text-sub`}>{r.item}</td>
            <td className={`${cell} break-all`}>{r.val}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ===== BR-33・FR-108 パスワードの入れ直し（B-056） =====
// パスワードの誤りはダイアログの欄の下に出し、ほかの誤りはフッターに出す
export function usePassword() {
  const { fail } = useApp();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  return {
    password,
    reset: () => { setPassword(''); setError(null); },
    // 戻り値: パスワードの誤りだったか
    fail: (e: unknown): boolean => {
      if (e instanceof ApiError && e.field === 'password') { setError(e.message); return true; }
      fail(e);
      return false;
    },
    field: (
      <label className="mt-3 block">
        <span className="mb-1 block">確かめるため、ログインのパスワードを入れてください</span>
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} aria-label="パスワード" autoComplete="current-password" className="w-full" aria-invalid={!!error} />
        {error && <span className="text-[13px] text-error">{error}</span>}
      </label>
    ),
  };
}

// 確認のダイアログがない操作（利用者の登録・生成 AI の接続の保存と削除・接続を確かめる）の前に出す。children は確かめる内容（B-170）
export function PasswordDialog({ onCancel, onSubmit, children }: { onCancel: () => void; onSubmit: (password: string) => Promise<void>; children?: ReactNode }) {
  const pw = usePassword();
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    try {
      await onSubmit(pw.password);
    } catch (e) {
      if (!pw.fail(e)) onCancel();
    }
    setBusy(false);
  }
  return (
    <Dialog title="パスワードの確認" actions={<><Button variant="gray" onClick={onCancel}>キャンセル</Button><Button onClick={go} disabled={busy || !pw.password}>続ける</Button></>}>
      {children}
      {pw.field}
    </Dialog>
  );
}

// 処理中のモーダル（円の進み具合と、いまの作業を 1 行ずつ）
// FR-101 経過時間（1 秒ごとに数え直す）
function useElapsed(startedAt: string | undefined, finishedAt: string | null | undefined): string {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const end = finishedAt ? new Date(finishedAt).getTime() : now; // 終わったら止める
  const sec = startedAt ? Math.max(0, Math.floor((end - new Date(startedAt).getTime()) / 1000)) : 0;
  return `経過 ${Math.floor(sec / 60)} 分 ${sec % 60} 秒`;
}

// FR-101 終わっても失敗しても閉じず、「OK」で閉じる
export function JobModal({ job, title, onClose }: { job: JobView | null; title: string; onClose: () => void }) {
  return (
    <Dialog title={job?.title ?? title} width={560}>
      <JobProgress job={job}>
        {/* B-125 「OK」の場所を処理中から空けておき、終わってもモーダルの大きさを変えない（AC-181） */}
        <div className={`flex w-full justify-end ${!!job && job.status !== 'running' ? '' : 'invisible'}`} data-testid="job-ok">
          <Button onClick={onClose} disabled={!job || job.status === 'running'}>OK</Button>
        </div>
      </JobProgress>
    </Dialog>
  );
}

// 処理中のモーダルの中身（ふつうの処理と、自動モードで共通。B-058）
export function JobProgress({ job, children }: { job: JobView | null; children?: ReactNode }) {
  const finished = !!job && job.status !== 'running';
  const pct = job?.status === 'done' ? 100 : job?.percent ?? 0;
  const elapsed = useElapsed(job?.startedAt, finished ? job?.finishedAt : null);
  const c = 2 * Math.PI * 50;
  const now = job?.status === 'done' ? '終わりました' : job?.status === 'failed' ? '途中で止まりました' : job?.lines.find((l) => l.state === 'now')?.text ?? '準備しています';
  return (
      <div className="flex flex-col items-center gap-3.5" data-testid="job-modal">
        <div className="relative h-[120px] w-[120px]">
          <svg width="120" height="120" viewBox="0 0 120 120" aria-label={`${pct}%`} role="img">
            <circle cx="60" cy="60" r="50" fill="none" stroke="#E7F5E9" strokeWidth="10" />
            {/* 進み具合が変わらないあいだも、処理が止まっていないことを示す、回り続ける弧。終わったら消す（B-037） */}
            {!finished && (
              <g className="animate-spin [animation-duration:1.2s]" style={{ transformOrigin: '60px 60px' }} data-testid="job-spinner">
                <circle cx="60" cy="60" r="58" fill="none" stroke="#298737" strokeWidth="3" strokeLinecap="round" strokeDasharray="60 305" opacity="0.55" />
              </g>
            )}
            <circle cx="60" cy="60" r="50" fill="none" stroke="#298737" strokeWidth="10" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - pct / 100)} transform="rotate(-90 60 60)" style={{ transition: 'stroke-dashoffset .6s' }} />
          </svg>
          <div className="absolute inset-0 flex items-center justify-center text-[22px] font-bold">{pct}%</div>
        </div>
        <div className="text-[13px] text-sub" data-testid="job-elapsed">{elapsed}</div>
        <div aria-live="polite" className={`text-center text-[14px] font-bold ${job?.status === 'failed' ? 'text-error' : 'text-green'}`}>{now}</div>
        <ul className="m-0 flex w-full list-none flex-col gap-1 p-0 text-[13px]">
          {(job?.lines ?? []).map((l, k) => (
            <li key={k} className={l.state === 'todo' ? 'text-faint' : l.state === 'now' ? 'font-bold' : 'text-sub'}>
              <span className="mr-1.5 inline-block w-3 text-primary">{l.state === 'done' ? '✓' : l.state === 'now' ? '▶' : ''}</span>{l.text}
              {l.state === 'now' && job?.activity && <div className="ml-[18px] truncate text-[12px] font-normal text-sub" data-testid="job-activity">{job.activity}</div>}
            </li>
          ))}
          {/* B-125 対象の行が出ていないときも、その高さを空けておく */}
          {!((job?.lines ?? []).some((l) => l.state === 'now') && job?.activity) ? <li aria-hidden="true" className="invisible -mt-1 ml-[18px] text-[12px]">&nbsp;</li> : null}
        </ul>
        {job?.status === 'failed' && <div className="w-full text-[13px] text-error" data-testid="job-error">{job.error ?? 'AI の処理が途中で止まりました。もう一度お試しください。'}</div>}
        {children}
      </div>
  );
}

// フッターはエラーの専用の場所。成功・お知らせ・注意は出さない（B-042）
// link: 処理の失敗とバックエンドの誤りのときの、処理の内容を見るリンク（B-139）
export function Footer({ error, link }: { error: string | null; link?: { label: string; onClick: () => void } | null }) {
  return (
    <footer className="fixed inset-x-0 bottom-0 z-40 flex h-8 items-center justify-center gap-2 border-t border-line bg-white" role="status" data-testid="notice">
      {error && (
        <>
          <span className="inline-flex h-[18px] w-[18px] items-center justify-center rounded-full bg-error text-[12px] font-bold text-white">×</span>
          <span className="text-[13px] font-bold text-error" data-kind="error">{error}</span>
          {link && <button type="button" onClick={link.onClick} className="cursor-pointer border-0 bg-transparent p-0 text-[13px] text-green underline" data-testid="notice-link">{link.label}</button>}
        </>
      )}
    </footer>
  );
}

// 番号の丸と名前を横に線でつなぐ。状態は丸の色と ✓ で示す
export function Stepper({ names, current, done, small }: { names: string[]; current: number; done?: (i: number) => boolean; small?: boolean }) {
  return (
    <ol className={`m-0 flex list-none items-center p-0 ${small ? 'gap-2' : 'gap-3'}`} aria-label="段階" data-testid={small ? 'mini-stepper' : 'stepper'}>
      {names.map((n, i) => {
        const isDone = done ? done(i) : i < current;
        const isNow = i === current;
        return (
          <li key={n} className="flex items-center gap-2" aria-current={isNow ? 'step' : undefined}>
            {i > 0 && <span className={`h-0.5 ${small ? 'w-4' : 'w-6'} ${isDone || isNow ? 'bg-primary' : 'bg-line'}`} />}
            <span className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-[12px] font-bold ${isNow ? 'bg-primary text-white' : isDone ? 'bg-selected text-green' : 'bg-divider text-faint'}`}>{isDone && !isNow ? '✓' : i + 1}</span>
            <span className={`text-[13px] ${isNow ? 'font-bold' : isDone ? '' : 'text-faint'}`}>{n}</span>
          </li>
        );
      })}
    </ol>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange, label }: { tabs: { key: T; label: ReactNode }[]; value: T; onChange: (k: T) => void; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="flex gap-1 border-b border-line">
      {tabs.map((t) => (
        <button key={t.key} role="tab" aria-selected={value === t.key} onClick={() => onChange(t.key)} type="button"
          className={`-mb-px cursor-pointer border-b-2 bg-transparent px-4 py-2 text-[14px] ${value === t.key ? 'border-primary font-bold text-green' : 'border-transparent text-sub'}`}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Req({ optional }: { optional?: boolean }) {
  return <span className={`ml-1.5 rounded px-1.5 py-px text-[11px] font-bold ${optional ? 'bg-divider text-sub' : 'bg-error text-white'}`}>{optional ? '任意' : '必須'}</span>;
}

export function Card({ children, className = '', testId }: { children: ReactNode; className?: string; testId?: string }) {
  return <div className={`rounded-xl border border-line bg-white p-5 ${className}`} data-testid={testId}>{children}</div>;
}

export function Check({ label, checked, onChange, disabled, hint }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; hint?: string }) {
  return (
    <label className={`inline-flex items-center gap-2 ${disabled ? 'opacity-40' : 'cursor-pointer'}`} title={hint}>
      <input type="checkbox" className="h-4 w-4 accent-primary" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="text-faint">{children}</p>;
}
