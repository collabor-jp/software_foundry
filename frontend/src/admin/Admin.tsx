import { useCallback, useEffect, useRef, useState } from 'react';
import type { ConsoleLine, AiProvider, AiSettingInput, AiSettingView, AiTarget, AiTestResult, DeployTargetView, Role, UsageView, UserCreated, UserView } from '../../../shared/types';
import { api, BASE } from '../api';
import { Button, Card, Dialog, PasswordDialog, Req, Tabs, useApp } from '../components/ui';
import { dateTime, hours } from '../format';

const STEP_COLS = ['1. 初期設定・情報入力', '2. 企画インタビュー', '3. プロトタイピング', '4. 要件定義・設計', '5. アプリ作成', '6. アプリ改善'];

// SC-13・SC-16 管理画面（タブは 利用状況・コンソール の順。B-028）
export function Admin({ tab }: { tab: string }) {
  const { navigate } = useApp();
  const t = tab === 'console' ? 'console' : 'usage';
  return (
    <section>
      <h1 className="mb-3 mt-0 text-[24px]">管理画面</h1>
      <Tabs label="管理画面" value={t} onChange={(k) => navigate(`/admin/${k}`)} tabs={[{ key: 'usage', label: '利用状況' }, { key: 'console', label: 'コンソール' }]} />
      <div className="mt-4">{t === 'usage' ? <Usage /> : <Console />}</div>
    </section>
  );
}

// SC-14・SC-15・SC-21 設定（タブは 接続設定・利用者リスト・デプロイ先 の順。B-028・B-091）
export function Settings({ tab }: { tab: string }) {
  const { navigate } = useApp();
  const t = tab === 'users' || tab === 'deploy' ? tab : 'ai';
  return (
    <section>
      <h1 className="mb-3 mt-0 text-[24px]">設定</h1>
      <Tabs label="設定" value={t} onChange={(k) => navigate(`/settings/${k}`)} tabs={[{ key: 'ai', label: '接続設定（AIプロバイダー）' }, { key: 'users', label: '利用者リスト' }, { key: 'deploy', label: 'デプロイ先' }]} />
      <div className="mt-4">{t === 'ai' ? <AiSettings /> : t === 'users' ? <Users /> : <DeployTargets />}</div>
    </section>
  );
}

function Usage() {
  const { fail, navigate } = useApp();
  const [u, setU] = useState<UsageView | null>(null);
  useEffect(() => { api.get<UsageView>('/admin/usage').then(setU, fail); }, [fail]);
  if (!u) return null;
  const stat = (label: string, value: string) => (
    <Card className="flex-1"><div className="text-[13px] text-sub">{label}</div><div className="mt-1 text-[22px] font-bold">{value}</div></Card>
  );
  return (
    <div>
      <p className="mt-0 text-sub">フェーズとステップごとの、始めから終わりまでの時間です。時間がかかっているステップを見つけて、手助けに使います。</p>
      <div className="mb-4 flex gap-4" data-testid="usage-stats">
        {stat('初版をリリースしたプロジェクト', `${u.releasedCount} / ${u.projectCount}`)}
        {stat('リリースまでの時間（平均）', u.avgReleaseHours === null ? '—' : `${u.avgReleaseHours.toFixed(1)} 時間`)}
        {stat('いちばん時間がかかっているステップ', u.slowestStep ?? '—')}
      </div>
      <div className="overflow-auto rounded-xl border border-line bg-white">
        <table data-testid="usage-table">
          <thead><tr><th>プロジェクト</th><th>業務担当者</th>{STEP_COLS.map((c) => <th key={c} className="text-right">{c}</th>)}</tr></thead>
          <tbody>
            {u.rows.map((r) => (
              <tr key={r.projectId}>
                <td><a href={`${BASE}/projects/${r.projectId}`} onClick={(e) => { e.preventDefault(); navigate(`/projects/${r.projectId}`); }}>{r.appName}</a></td>
                <td>{r.ownerName}</td>
                {r.cells.map((c, i) => (
                  <td key={i} className={`text-right ${c.inProgress ? 'font-bold text-green' : c.slow ? 'font-bold text-error' : c.hours === null ? 'text-faint' : ''}`}>
                    {c.inProgress ? '進行中' : hours(c.hours)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[12px] text-sub">時間の単位は時間。5. アプリ作成は、レビューとテスト・リリースを含みます。6. の改善は、改善 1 件ごとの合計です。</p>
    </div>
  );
}

function AiSettings() {
  const { fail } = useApp();
  const [list, setList] = useState<AiSettingView[] | null>(null);
  // B-087 接続できたときに取ったモデルの一覧（保存し直してカードを作り直しても残すため、ここで持つ）
  const [models, setModels] = useState<string[] | null>(null);
  const load = useCallback(() => { api.get<AiSettingView[]>('/admin/ai-settings').then(setList, fail); }, [fail]);
  useEffect(load, [load]);
  if (!list) return null;
  const ready = list.every((s) => s.verifiedAt);
  return (
    <div>
      {!ready && <div className="mb-3 rounded-lg border border-warn bg-[#FFF6EB] px-4 py-2 font-bold text-warn-text" data-testid="ai-setup">接続を確かめると、プロジェクトで AI を使えるようになります。</div>}
      <p className="mt-0 text-sub">ファクトリーの設定の生成 AI を選び、接続の情報を入れます。どのプロジェクトもこれを使います。作ったアプリの中で使う AI は、作ったアプリの側で設定します。</p>
      <div className="grid grid-cols-2 gap-4">
        {list.map((s) => <AiCard key={`${s.target}-${s.updatedAt}-${s.verifiedAt}-${s.verifyError}`} s={s} onSaved={load} models={models} onModels={setModels} />)}
      </div>
    </div>
  );
}

// Anthropic で選べるモデル（接続を確かめて一覧を取るまで）。Microsoft Foundry のモデルはデプロイ名なので、Anthropic に切り替えたときにここにないものは先頭に戻す（B-062）
const MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'];
const TITLE: Record<AiTarget, [string, string]> = {
  factory: ['ファクトリーの設定', '要件定義書・設計書やアプリを作るときに使います'],
};
function AiCard({ s, onSaved, models, onModels }: { s: AiSettingView; onSaved: () => void; models: string[] | null; onModels: (m: string[]) => void }) {
  const [f, setF] = useState<Omit<AiSettingInput, 'password'>>({ provider: s.provider, endpoint: s.endpoint ?? '', model: s.model || 'claude-opus-5-5', apiKey: '' });
  const [status, setStatus] = useState<AiTestResult | null>(null);
  const [tried, setTried] = useState(false);
  const [asking, setAsking] = useState<'test' | 'save' | null>(null); // BR-33 パスワードを入れ直してから送る
  const set = (k: keyof typeof f, v: string) => setF({ ...f, [k]: v });
  const errs: Record<string, string> = f.provider === 'foundry'
    ? { endpoint: /^https:\/\//.test(f.endpoint ?? '') ? '' : 'https:// で始まる URL を入れてください', model: f.model?.trim() ? '' : 'モデル（デプロイ名）を入れてください' }
    : {};
  errs.apiKey = s.hasKey || f.apiKey ? '' : 'API キーを入れてください';
  const ok = Object.values(errs).every((e) => !e);

  function ask(kind: 'test' | 'save') {
    setTried(true);
    if (ok) setAsking(kind);
  }
  async function send(kind: 'test' | 'save', password: string) {
    const body: AiSettingInput = { ...f, apiKey: f.apiKey || undefined, password };
    if (kind === 'test') {
      const r = await api.post<AiTestResult>(`/admin/ai-settings/${s.target}/test`, body);
      if (r.models) onModels(r.models); // B-087 接続できたら、取ってきた一覧を選択肢にする
      setStatus(r);
    } else {
      // 保存すると「未確認」に戻るので、保存した設定のまま続けて接続を確かめる（パスワードは 1 回。BR-26・B-087）
      await api.put(`/admin/ai-settings/${s.target}`, body);
      const r = await api.post<AiTestResult>(`/admin/ai-settings/${s.target}/test`, { ...body, apiKey: undefined }).catch(() => undefined);
      if (r?.models) onModels(r.models);
      setStatus(null);
    }
    setAsking(null);
    onSaved();
  }
  const input = (label: string, k: keyof typeof f, type = 'text', placeholder = '') => (
    <label className="mb-3 block">
      <span className="mb-1 block font-bold">{label}<Req /></span>
      <input type={type} aria-label={label} className="w-full" value={(f[k] as string) ?? ''} placeholder={placeholder} onChange={(e) => set(k, e.target.value)} aria-invalid={tried && !!errs[k]} name={`${s.target}-${k}`} />
      {tried && errs[k] && <span className="text-[13px] text-error">{errs[k]}</span>}
    </label>
  );
  return (
    <Card testId={`ai-card-${s.target}`}>
      <h3 className="m-0 text-[16px]">{TITLE[s.target][0]}</h3>
      <p className="mt-0 text-[13px] text-sub">{TITLE[s.target][1]}</p>
      <div className="mb-3">
        <span className="mb-1 block font-bold">生成 AI<Req /></span>
        <div className="flex gap-4">
          {([['foundry', 'Microsoft Foundry（Azure 上の Claude）'], ['anthropic', 'Anthropic（Claude）']] as [AiProvider, string][]).map(([k, l]) => (
            <label key={k} className="flex cursor-pointer items-center gap-1.5"><input type="radio" name={`${s.target}-provider`} className="accent-primary" checked={f.provider === k} onChange={() => setF({ ...f, provider: k, model: k === 'anthropic' && !(models ?? MODELS).includes(f.model ?? '') ? MODELS[0] : f.model })} />{l}</label>
          ))}
        </div>
      </div>
      {f.provider === 'foundry' ? (
        <>
          {input('ベース URL', 'endpoint', 'text', 'https://（リソース名）.services.ai.azure.com/anthropic')}
          {input('API キー', 'apiKey', 'password', s.hasKey ? '●●●●●●●●（保存済み）' : '')}
          {input('モデル（デプロイ名）', 'model')}
        </>
      ) : (
        <>
          {input('API キー', 'apiKey', 'password', s.hasKey ? '●●●●●●●●（保存済み）' : '')}
          <label className="mb-3 block">
            <span className="mb-1 block font-bold">モデル<Req /></span>
            <select aria-label="モデル" className="w-full" value={f.model} onChange={(e) => set('model', e.target.value)} name={`${s.target}-model`}>
              {/* B-087 一覧を取るまでは決まった 3 つ。いま選んでいるモデルが一覧になくても残す */}
              {[...new Set([...(models ?? MODELS), ...(f.model ? [f.model] : [])])].map((m) => <option key={m}>{m}</option>)}
            </select>
          </label>
        </>
      )}
      <div className="flex items-center justify-between">
        <span className={`text-[13px] font-bold ${(status ? status.ok : s.verifiedAt) ? 'text-green' : (status || s.verifyError) ? 'text-error' : 'text-sub'}`} data-testid={`ai-status-${s.target}`}>{status ? (status.ok ? (s.verifiedAt ? `接続できました（${dateTime(s.verifiedAt)}）` : '接続できました（保存すると使えるようになります）') : status.message)
          : s.verifiedAt ? `接続できました（${dateTime(s.verifiedAt)}）` : s.verifyError ? `接続できませんでした（${s.verifyError}）` : s.hasKey ? '未確認' : '未設定'}</span>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => ask('test')} disabled={!!asking}>接続を確かめる</Button>
          <Button onClick={() => ask('save')} disabled={!!asking}>保存する</Button>
        </div>
      </div>
      {asking && <PasswordDialog onCancel={() => setAsking(null)} onSubmit={(pw) => send(asking, pw)} />}
    </Card>
  );
}

function Users() {
  const { fail } = useApp();
  const [list, setList] = useState<UserView[]>([]);
  const [loginId, setLoginId] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<Role>('member');
  const [tried, setTried] = useState(false);
  const [created, setCreated] = useState<UserCreated | null>(null);
  const [asking, setAsking] = useState(false); // BR-33 パスワードを入れ直してから登録する
  const load = useCallback(() => { api.get<UserView[]>('/admin/users').then(setList, fail); }, [fail]);
  useEffect(load, [load]);
  const errs = { loginId: /^[A-Za-z0-9_.@-]{3,64}$/.test(loginId) ? '' : '半角英数字と _ - . @ で 3〜64 文字にしてください', name: name.trim() && name.trim().length <= 50 ? '' : '氏名を入れてください' };

  function ask() {
    setTried(true);
    if (!errs.loginId && !errs.name) setAsking(true);
  }
  async function add(password: string) {
    setCreated(await api.post<UserCreated>('/admin/users', { loginId, name: name.trim(), role, password }));
    setAsking(false);
    setLoginId(''); setName(''); setRole('member'); setTried(false);
    load();
  }

  return (
    <div>
      <div className="mb-4 overflow-auto rounded-xl border border-line bg-white">
        <table data-testid="users">
          <thead><tr><th>ログイン ID</th><th>氏名</th><th>役割</th><th>登録した日</th><th>状態</th></tr></thead>
          <tbody>{list.map((u) => <tr key={u.id}><td>{u.loginId}</td><td>{u.name}</td><td>{u.role === 'admin' ? '管理者' : '業務担当者'}</td><td>{u.createdOn}</td><td>{u.status}</td></tr>)}</tbody>
        </table>
      </div>
      <Card>
        <div className="flex items-start gap-4">
          <label className="block flex-1"><span className="mb-1 block font-bold">ログイン ID<Req /></span>
            <input type="text" name="newLoginId" className="w-full" value={loginId} onChange={(e) => setLoginId(e.target.value)} aria-invalid={tried && !!errs.loginId} />
            {tried && errs.loginId && <span className="text-[13px] text-error">{errs.loginId}</span>}</label>
          <label className="block flex-1"><span className="mb-1 block font-bold">氏名<Req /></span>
            <input type="text" name="newName" className="w-full" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={tried && !!errs.name} />
            {tried && errs.name && <span className="text-[13px] text-error">{errs.name}</span>}</label>
          <div><span className="mb-1 block font-bold">役割<Req /></span>
            <div className="flex h-10 items-center gap-4">
              {([['member', '業務担当者'], ['admin', '管理者']] as [Role, string][]).map(([k, l]) => (
                <label key={k} className="flex cursor-pointer items-center gap-1.5"><input type="radio" name="role" className="accent-primary" checked={role === k} onChange={() => setRole(k)} />{l}</label>
              ))}
            </div></div>
          <div className="pt-7"><Button onClick={ask} disabled={asking}>登録する</Button></div>
        </div>
      </Card>
      {asking && <PasswordDialog onCancel={() => setAsking(false)} onSubmit={add} />}
      {created && (
        <Dialog title="仮のパスワード" actions={<Button onClick={() => setCreated(null)}>閉じる</Button>}>
          <p className="mt-0">{created.user.name}（{created.user.loginId}）の仮のパスワードです。この画面を閉じると、もう表示できません。</p>
          <p className="rounded-lg bg-bg p-3 text-center font-mono text-[18px] font-bold" data-testid="temp-password">{created.temporaryPassword}</p>
          <p className="mb-0 text-[13px] text-sub">初めてログインしたときに、パスワードを変えてもらいます。</p>
        </Dialog>
      )}
    </div>
  );
}

// SC-21 デプロイ先：管理者が ALB の下のパスを登録する。業務担当者は 6. のリリースで選ぶ（FR-117・BR-39。B-091）
const DEPLOY_PATH_RE = /^(\/[a-z0-9][a-z0-9-]*){1,5}\/?$/;
function DeployTargets() {
  const { fail } = useApp();
  const [list, setList] = useState<DeployTargetView[]>([]);
  const [name, setName] = useState('');
  const [path, setPath] = useState('');
  const [tried, setTried] = useState(false);
  const [asking, setAsking] = useState<null | { kind: 'add' } | { kind: 'remove'; id: number }>(null);
  const load = useCallback(() => { api.get<DeployTargetView[]>('/admin/deploy-targets').then(setList, fail); }, [fail]);
  useEffect(load, [load]);
  const p = path.trim();
  const errs = { name: name.trim() && name.trim().length <= 50 ? '' : '名前を入れてください',
    path: DEPLOY_PATH_RE.test(p) && p.length <= 100 && p !== '/factory' && !p.startsWith('/factory/') ? '' : '/ で始まる英小文字・数字・- のパスにしてください（/factory の下は使えません）' };

  function ask() {
    setTried(true);
    if (!errs.name && !errs.path) setAsking({ kind: 'add' });
  }
  async function send(password: string) {
    if (asking?.kind === 'remove') await api.delete(`/admin/deploy-targets/${asking.id}`, { password });
    else {
      await api.post('/admin/deploy-targets', { name: name.trim(), path: p, password });
      setName(''); setPath(''); setTried(false);
    }
    setAsking(null);
    load();
  }

  return (
    <div>
      <p className="mb-4 mt-0 text-sub">作ったアプリを公開できる、ALB の下のパスを登録します。業務担当者は、6. アプリ改善のリリースで、ここから選びます。ALB でこのパスをファクトリーに送る設定は、IT 部門が行います（/factory の下は使えません）。</p>
      <div className="mb-4 overflow-auto rounded-xl border border-line bg-white">
        <table data-testid="deploy-targets">
          <thead><tr><th>名前</th><th>パス</th><th>使っているプロジェクト</th><th /></tr></thead>
          <tbody>{list.map((t) => (
            <tr key={t.id}><td>{t.name}</td><td>{t.path}/</td><td>{t.usedBy ?? '—'}</td>
              <td className="text-right"><Button variant="secondary" onClick={() => setAsking({ kind: 'remove', id: t.id })} disabled={!!t.usedBy || !!asking}>削除</Button></td></tr>
          ))}</tbody>
        </table>
      </div>
      <Card>
        <div className="flex items-start gap-4">
          <label className="block flex-1"><span className="mb-1 block font-bold">名前<Req /></span>
            <input type="text" name="targetName" className="w-full" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={tried && !!errs.name} />
            {tried && errs.name && <span className="text-[13px] text-error">{errs.name}</span>}</label>
          <label className="block flex-1"><span className="mb-1 block font-bold">パス<Req /></span>
            <input type="text" name="targetPath" className="w-full" placeholder="/kashidashi" value={path} onChange={(e) => setPath(e.target.value)} aria-invalid={tried && !!errs.path} />
            {tried && errs.path && <span className="text-[13px] text-error">{errs.path}</span>}</label>
          <div className="pt-7"><Button onClick={ask} disabled={!!asking}>登録する</Button></div>
        </div>
      </Card>
      {asking && <PasswordDialog onCancel={() => setAsking(null)} onSubmit={send} />}
    </div>
  );
}

// SC-16 コンソール：バックエンドの処理を tail -f のように流して見る（FR-10）
const KIND_COLOR: Record<ConsoleLine['kind'], string> = { info: 'text-[#C8C8C8]', http: 'text-[#9A9A9A]', cmd: 'text-[#7FD4FF]', ai: 'text-[#8FE388]', error: 'text-[#FF8A80]' };
function Console() {
  const { fail } = useApp();
  const [lines, setLines] = useState<ConsoleLine[]>([]);
  const [paused, setPaused] = useState(false);
  const last = useRef(0);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (paused) return;
    let alive = true;
    const tick = async () => {
      try {
        const add = await api.get<ConsoleLine[]>(`/admin/console?after=${last.current}`);
        if (!alive || !add.length) return;
        last.current = add[add.length - 1].no;
        setLines((prev) => [...prev, ...add].slice(-2000));
      } catch (e) { if (alive) fail(e); }
    };
    void tick();
    const t = window.setInterval(tick, 1000);
    return () => { alive = false; window.clearInterval(t); };
  }, [paused, fail]);
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; }, [lines]);
  const time = (iso: string) => new Date(iso).toLocaleTimeString('ja-JP', { hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Asia/Tokyo' }) + '.' + iso.slice(20, 23);
  return (
    <div>
      <div className="mb-2 flex items-center gap-4">
        <p className="m-0 flex-1 text-sub">バックエンドの処理（受けた API・AI の処理・実行したコマンド・誤りとスタックトレース）を、起きた順に流します。パスワード・API キー・業務データの中身は出しません。</p>
        <label className="flex cursor-pointer items-center gap-1.5"><input type="checkbox" className="accent-primary" checked={paused} onChange={(e) => setPaused(e.target.checked)} />一時停止</label>
        <Button variant="gray" onClick={() => setLines([])}>表示を消す</Button>
      </div>
      <div ref={box} data-testid="console" className="h-[calc(100vh-290px)] overflow-auto rounded-lg bg-[#1E1E1E] p-3 font-mono text-[13px] leading-[1.5]">
        {lines.map((l) => (
          <div key={l.no} className={`whitespace-pre-wrap break-all ${KIND_COLOR[l.kind]}`} data-kind={l.kind}>
            <span className="text-[#6A6A6A]">{time(l.at)}</span> <span className="inline-block w-[44px]">{l.kind}</span> {l.text}
          </div>
        ))}
        {!lines.length && <div className="text-[#6A6A6A]">まだ記録がありません</div>}
      </div>
    </div>
  );
}
