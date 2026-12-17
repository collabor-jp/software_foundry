import { useCallback, useEffect, useState } from 'react';
import type { AiProvider, AiSettingInput, AiSettingView, AiTarget, AiTestResult, Role, UsageView, UserCreated, UserView } from '../../../shared/types';
import { api } from '../api';
import { Button, Card, Dialog, Req, Tabs, useApp } from '../components/ui';
import { dateTime, hours } from '../format';

const STEP_COLS = ['1. 情報入力', '2. 企画インタビュー', '3. プロトタイピング', '4. 要件定義・設計', '5. アプリ作成', '6. アプリ改善'];

// SC-13〜SC-15 管理画面
export function Admin({ tab }: { tab: string }) {
  const { navigate } = useApp();
  const t = (['usage', 'ai', 'users'].includes(tab) ? tab : 'usage') as 'usage' | 'ai' | 'users';
  return (
    <section>
      <h1 className="mb-3 mt-0 text-[24px]">管理画面</h1>
      <Tabs label="管理画面" value={t} onChange={(k) => navigate(`/admin/${k}`)} tabs={[{ key: 'usage', label: '利用状況' }, { key: 'ai', label: '生成 AI の設定' }, { key: 'users', label: '利用者' }]} />
      <div className="mt-4">{t === 'usage' ? <Usage /> : t === 'ai' ? <AiSettings /> : <Users />}</div>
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
                <td><a href={`/projects/${r.projectId}`} onClick={(e) => { e.preventDefault(); navigate(`/projects/${r.projectId}`); }}>{r.appName}</a></td>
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
  const { fail, refreshMe } = useApp();
  const [list, setList] = useState<AiSettingView[] | null>(null);
  const load = useCallback(() => { api.get<AiSettingView[]>('/admin/ai-settings').then(setList, fail); refreshMe(); }, [fail, refreshMe]);
  useEffect(load, [load]);
  if (!list) return null;
  const ready = list.every((s) => s.verifiedAt);
  return (
    <div>
      {!ready && <div className="mb-3 rounded-lg border border-warn bg-[#FFF6EB] px-4 py-2 font-bold text-warn-text" data-testid="ai-setup">2 つの生成 AI の接続を確かめると、プロジェクトを使えるようになります。</div>}
      <p className="mt-0 text-sub">ファクトリーが使う AI と、作ったアプリの中で使う AI を選び、接続の情報を入れます。</p>
      <div className="grid grid-cols-2 gap-4">
        {list.map((s) => <AiCard key={`${s.target}-${s.updatedAt}-${s.verifiedAt}-${s.verifyError}`} s={s} onSaved={load} />)}
      </div>
      <p className="text-[12px] text-sub">API キーは保存すると伏せ字で表示し、画面には出しません。設定は、この企業のすべてのプロジェクトに使います。</p>
    </div>
  );
}

const TITLE: Record<AiTarget, [string, string]> = {
  factory: ['ファクトリーが使う AI', '要件定義書・設計書やアプリを作るときに使います'],
  app: ['作ったアプリの中で使う AI', '業務担当者が作ったアプリが、業務の中で呼び出します'],
};
function AiCard({ s, onSaved }: { s: AiSettingView; onSaved: () => void }) {
  const { fail, notify } = useApp();
  const [f, setF] = useState<AiSettingInput>({ provider: s.provider, endpoint: s.endpoint ?? '', deployment: s.deployment ?? '', apiVersion: s.apiVersion ?? '2025-04-01-preview', model: s.model ?? 'claude-opus-5-5', apiKey: '' });
  const [status, setStatus] = useState<AiTestResult | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof AiSettingInput, v: string) => setF({ ...f, [k]: v });
  const errs: Record<string, string> = f.provider === 'aoai'
    ? { endpoint: /^https:\/\//.test(f.endpoint ?? '') ? '' : 'https:// で始まる URL を入れてください', deployment: f.deployment?.trim() ? '' : 'デプロイ名を入れてください', apiVersion: f.apiVersion?.trim() ? '' : 'API バージョンを入れてください' }
    : {};
  errs.apiKey = s.hasKey || f.apiKey ? '' : 'API キーを入れてください';
  const ok = Object.values(errs).every((e) => !e);

  async function send(kind: 'test' | 'save') {
    setTried(true);
    if (!ok) return;
    setBusy(true);
    try {
      const body = { ...f, apiKey: f.apiKey || undefined };
      if (kind === 'test') {
        setStatus(await api.post<AiTestResult>(`/admin/ai-settings/${s.target}/test`, body));
        onSaved();
      } else {
        // 保存すると「未確認」に戻るので、保存した設定のまま続けて接続を確かめる（BR-26）
        await api.put(`/admin/ai-settings/${s.target}`, body);
        notify('success', '生成 AI の設定を保存しました');
        await api.post<AiTestResult>(`/admin/ai-settings/${s.target}/test`, { ...body, apiKey: undefined }).catch(() => undefined);
        setStatus(null);
        onSaved();
      }
    } catch (e) { fail(e); }
    setBusy(false);
  }
  const input = (label: string, k: keyof AiSettingInput, type = 'text', placeholder = '') => (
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
          {([['aoai', 'AOAI（Azure OpenAI）'], ['anthropic', 'Anthropic（Claude）']] as [AiProvider, string][]).map(([k, l]) => (
            <label key={k} className="flex cursor-pointer items-center gap-1.5"><input type="radio" name={`${s.target}-provider`} className="accent-primary" checked={f.provider === k} onChange={() => setF({ ...f, provider: k })} />{l}</label>
          ))}
        </div>
      </div>
      {f.provider === 'aoai' ? (
        <>
          {input('エンドポイント', 'endpoint', 'text', 'https://（リソース名）.openai.azure.com/')}
          {input('API キー', 'apiKey', 'password', s.hasKey ? '●●●●●●●●（保存済み）' : '')}
          {input('デプロイ名', 'deployment')}
          {input('API バージョン', 'apiVersion')}
        </>
      ) : (
        <>
          {input('API キー', 'apiKey', 'password', s.hasKey ? '●●●●●●●●（保存済み）' : '')}
          <label className="mb-3 block">
            <span className="mb-1 block font-bold">モデル<Req /></span>
            <select aria-label="モデル" className="w-full" value={f.model} onChange={(e) => set('model', e.target.value)} name={`${s.target}-model`}>
              {['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'].map((m) => <option key={m}>{m}</option>)}
            </select>
          </label>
        </>
      )}
      <div className="flex items-center justify-between">
        <span className={`text-[13px] font-bold ${(status ? status.ok : s.verifiedAt) ? 'text-green' : (status || s.verifyError) ? 'text-error' : 'text-sub'}`} data-testid={`ai-status-${s.target}`}>{status ? (status.ok ? (s.verifiedAt ? `接続できました（${dateTime(s.verifiedAt)}）` : '接続できました（保存すると使えるようになります）') : status.message)
          : s.verifiedAt ? `接続できました（${dateTime(s.verifiedAt)}）` : s.verifyError ? `接続できませんでした（${s.verifyError}）` : s.hasKey ? '未確認' : '未設定'}</span>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => send('test')} disabled={busy}>接続を確かめる</Button>
          <Button onClick={() => send('save')} disabled={busy}>保存する</Button>
        </div>
      </div>
    </Card>
  );
}

function Users() {
  const { fail, notify } = useApp();
  const [list, setList] = useState<UserView[]>([]);
  const [loginId, setLoginId] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<Role>('member');
  const [tried, setTried] = useState(false);
  const [created, setCreated] = useState<UserCreated | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => { api.get<UserView[]>('/admin/users').then(setList, fail); }, [fail]);
  useEffect(load, [load]);
  const errs = { loginId: /^[A-Za-z0-9_.@-]{3,64}$/.test(loginId) ? '' : '半角英数字と _ - . @ で 3〜64 文字にしてください', name: name.trim() && name.trim().length <= 50 ? '' : '氏名を入れてください' };

  async function add() {
    setTried(true);
    if (errs.loginId || errs.name) return;
    setBusy(true);
    try {
      setCreated(await api.post<UserCreated>('/admin/users', { loginId, name: name.trim(), role }));
      notify('success', '利用者を登録しました');
      setLoginId(''); setName(''); setRole('member'); setTried(false);
      load();
    } catch (e) { fail(e); }
    setBusy(false);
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
          <div className="pt-7"><Button onClick={add} disabled={busy}>登録する</Button></div>
        </div>
      </Card>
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
