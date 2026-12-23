import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { ConsoleLine, ProjectView, AiProvider, AiSettingInput, AiSettingView, AiTestResult, Role, UsageView, UserCreated, UserView } from '../../../shared/types';
import { api, BASE } from '../api';
import { Button, Card, Dialog, PasswordDialog, Req, Tabs, useApp } from '../components/ui';
import { dateTime, hours } from '../format';

const STEP_COLS = ['1. 初期設定・情報入力', '2. 企画インタビュー', '3. プロトタイピング', '4. 要件定義・設計', '5. アプリ作成', '6. アプリ改善'];

// SC-13・SC-16 システム管理（タブは 利用状況・コンソール の順。B-028）
// projectId: /admin/console/:projectId で開くアプリのタブ（フッタの「コンソールで見る」から。B-139）
export function Admin({ tab, projectId }: { tab: string; projectId: number | null }) {
  const { navigate } = useApp();
  const t = tab === 'console' ? 'console' : 'usage';
  return (
    <section>
      <h1 className="mb-3 mt-0 text-[24px]">システム管理</h1>
      <Tabs label="システム管理" value={t} onChange={(k) => navigate(`/admin/${k}`)} tabs={[{ key: 'usage', label: '利用状況' }, { key: 'console', label: 'コンソール' }]} />
      <div className="mt-4">{t === 'usage' ? <Usage /> : <Console key={projectId ?? 0} first={projectId} />}</div>
    </section>
  );
}

// SC-14・SC-15 設定（タブは 接続設定・利用者リスト の順。B-028。デプロイ先は B-108 でなくした）
export function Settings({ tab }: { tab: string }) {
  const { navigate } = useApp();
  const t = tab === 'users' ? tab : 'ai';
  return (
    <section>
      <h1 className="mb-3 mt-0 text-[24px]">設定</h1>
      <Tabs label="設定" value={t} onChange={(k) => navigate(`/settings/${k}`)} tabs={[{ key: 'ai', label: '接続設定（AIプロバイダ）' }, { key: 'users', label: '利用者リスト' }]} />
      <div className="mt-4">{t === 'ai' ? <AiSettings /> : <Users />}</div>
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
      <div className="under-header overflow-clip rounded-xl border border-line bg-white"> {/* B-098 スクロールの枠にすると見出しが止まらない */}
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

// SC-14 接続設定：プロバイダごとのタブで接続の情報を入れて確かめ、使うプロバイダを選ぶ（FR-06〜FR-08・FR-121。B-109）
const PROVIDERS: [AiProvider, string][] = [['foundry', 'Microsoft Foundry（Azure 上の Claude）'], ['anthropic', 'Anthropic（Claude）']];
function AiSettings() {
  const { fail } = useApp();
  const [list, setList] = useState<AiSettingView[] | null>(null);
  const [tab, setTab] = useState<AiProvider | null>(null);
  const load = useCallback(() => api.get<AiSettingView[]>('/admin/ai-settings').then(setList, fail), [fail]);
  useEffect(() => { void load(); }, [load]);
  if (!list) return null;
  const active = list.find((s) => s.active);
  const open = tab ?? active?.provider ?? 'anthropic'; // はじめは使うプロバイダのタブ
  const s = list.find((x) => x.provider === open) as AiSettingView;
  return (
    <div>
      {!active?.verifiedAt && <div className="mb-4 rounded-lg border border-warn bg-[#FFF6EB] px-4 py-2 font-bold text-warn-text" data-testid="ai-setup">接続を確かめると、プロジェクトで AI を使えるようになります。</div>}
      <p className="mb-4 mt-0 text-sub">ソフトウェアファウンドリの設定の生成 AI の接続の情報を、プロバイダごとに入れて、使うプロバイダを選びます。どのプロジェクトもこれを使います。作ったアプリの中で使う AI は、作ったアプリの側で設定します。</p>
      <Card testId="ai-card-factory" className="flex max-w-[720px] flex-col gap-4">
        <div>
          <h3 className="m-0 text-[16px]">ソフトウェアファウンドリの設定</h3>
          <p className="mb-0 mt-1 text-[13px] text-sub">要件定義書・設計書やアプリを作るときに使います</p>
        </div>
        <Tabs label="プロバイダ" value={open} onChange={setTab} tabs={PROVIDERS.map(([k, l]) => ({ key: k, label: (
          <span className="flex items-center gap-1.5">{l}{list.find((x) => x.provider === k)?.active && <span className="rounded-full bg-[#E7F5E9] px-2 py-px text-[11px] font-bold text-green" data-testid="ai-active">使用中</span>}</span>
        ) }))} />
        <AiForm key={s.provider} s={s} onSaved={load} /> {/* 作り直すのはタブを切り替えたときだけ（読み直しで、入れかけの値を捨てない） */}
      </Card>
    </div>
  );
}

// Anthropic で選べるモデル（接続できたと記録されていて、一覧を取れていないとき）
const MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'];
// B-143 「保存する」は置かず、「このプロバイダを使う」で保存と切り替えを兼ねる。「モデル」は接続できるまで出さない（Microsoft Foundry のデプロイ名は確かめの問い合わせ先なので出す）
function AiForm({ s, onSaved }: { s: AiSettingView; onSaved: () => Promise<void> }) {
  const [f, setF] = useState<Omit<AiSettingInput, 'password'>>({ endpoint: s.endpoint ?? '', model: s.model || 'claude-opus-5-5', apiKey: '' });
  const [status, setStatus] = useState<AiTestResult | null>(null); // いまの入れた情報で確かめた結果（入れた情報を変えると捨てる）
  const [loaded, setLoaded] = useState<string[] | null>(null); // 保存していない情報で確かめて取った一覧（保存したものは s.models）
  const [tried, setTried] = useState(false);
  const [asking, setAsking] = useState<'test' | 'use' | null>(null); // BR-33 パスワードを入れ直してから送る
  const foundry = s.provider === 'foundry';
  // 接続の情報の文字を変えると、確かめた結果を捨てる。一覧からモデルを選び直したときは捨てない（同じ接続の情報で取った一覧のため）
  const set = (k: keyof typeof f, v: string, keep = false) => { setF({ ...f, [k]: v }); if (!keep) setStatus(null); };
  const models = loaded ?? s.models;
  // Microsoft Foundry のデプロイ名は、一覧にないものを入れたら接続の情報を変えたことになる
  const connEdited = !!f.apiKey || (foundry && (f.endpoint !== (s.endpoint ?? '') || (f.model !== s.model && !(models ?? []).includes(f.model ?? ''))));
  const connected = status ? status.ok : !connEdited && !!s.verifiedAt;
  const edited = connEdited || f.model !== s.model;
  const errs: Record<string, string> = foundry
    ? { endpoint: /^https:\/\//.test(f.endpoint ?? '') ? '' : 'https:// で始まる URL を入れてください', model: f.model?.trim() ? '' : 'モデル（デプロイ名）を入れてください' }
    : {};
  errs.apiKey = s.hasKey || f.apiKey ? '' : 'API キーを入れてください';
  const ok = Object.values(errs).every((e) => !e);
  // FR-121 いまの入れた情報で接続できたときだけ押せる。使用中のタブは、入れた情報を変えたときだけ（B-143）
  const canUse = connected && ok && !(s.active && !edited);
  const base = `/admin/ai-settings/${s.provider}`;

  function ask(kind: 'test' | 'use') {
    setTried(true);
    if (ok) setAsking(kind);
  }
  async function send(kind: 'test' | 'use', password: string) {
    const body: AiSettingInput = { ...f, apiKey: f.apiKey || undefined, password };
    if (kind === 'test') {
      // Anthropic のモデルは接続できるまで出さないので、出す前は送らない（保存してあるモデルか既定で確かめる）
      const r = await api.post<AiTestResult>(`${base}/test`, foundry || connected ? body : { ...body, model: undefined });
      await onSaved();
      if (r.models) setLoaded(r.models); // B-087 接続できたら、取ってきた一覧を選択肢にする
      setStatus(r);
    } else {
      await api.post(`${base}/activate`, body); // FR-08・FR-121 確かめ直して、保存して使う。次に始める AI の処理から使う（B-143）
      await onSaved();
      setF((x) => ({ ...x, apiKey: '' })); setStatus(null); setLoaded(null); setTried(false); // 保存した API キーは伏せ字に戻す
    }
    setAsking(null);
  }
  const field = (label: string, k: keyof typeof f, control: ReactNode) => (
    <label className="block">
      <span className="mb-1 block font-bold">{label}<Req /></span>
      {control}
      {tried && errs[k] && <span className="text-[13px] text-error">{errs[k]}</span>}
    </label>
  );
  const input = (label: string, k: keyof typeof f, type = 'text', placeholder = '') => field(label, k,
    <input type={type} aria-label={label} className="w-full" value={(f[k] as string) ?? ''} placeholder={placeholder} onChange={(e) => set(k, e.target.value)} aria-invalid={tried && !!errs[k]} name={`${s.provider}-${k}`} />);
  // B-087・B-109 一覧を取れていれば選ぶ（いま選んでいるモデルが一覧になくても残す）。Microsoft Foundry で取れていなければデプロイ名を入れる
  const select = (label: string) => field(label, 'model',
    <select aria-label={label} className="w-full" value={f.model} onChange={(e) => set('model', e.target.value, true)} name={`${s.provider}-model`}>
      {[...new Set([...(models ?? MODELS), ...(f.model ? [f.model] : [])])].map((m) => <option key={m}>{m}</option>)}
    </select>);
  return (
    <>
      {foundry && input('ベース URL', 'endpoint', 'text', 'https://（リソース名）.services.ai.azure.com/anthropic')}
      {input('API キー', 'apiKey', 'password', s.hasKey ? '●●●●●●●●（保存済み）' : '')}
      {foundry ? (models && connected ? select('モデル（デプロイ名）') : input('モデル（デプロイ名）', 'model')) : connected && select('モデル')}
      <div className="flex items-center justify-between gap-2 border-t border-divider pt-4">
        {/* B-148 状態はピルで出す（接続できました＝緑、接続できませんでした＝赤、未設定・未確認＝灰色） */}
        <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-[13px] font-bold ${connected ? 'bg-selected text-green' : (status || (!connEdited && s.verifyError)) ? 'bg-[#FDECEA] text-error' : 'bg-divider text-sub'}`} data-testid="ai-status-factory">{status ? (status.ok ? (edited || !s.verifiedAt ? '接続できました（「このプロバイダを使う」で保存して使います）' : `接続できました（${dateTime(s.verifiedAt)}）`) : status.message)
          : connEdited ? '未確認' : s.verifiedAt ? `接続できました（${dateTime(s.verifiedAt)}）` : s.verifyError ? `接続できませんでした（${s.verifyError}）` : s.hasKey ? '未確認' : '未設定'}</span>
        <div className="flex items-center gap-2">
          <Button variant="secondary" onClick={() => ask('test')} disabled={!!asking}>接続を確かめる</Button>
          <span aria-hidden="true" className="text-[#B5B8BA]">|</span>
          <Button onClick={() => ask('use')} disabled={!!asking || !canUse}>このプロバイダを使う</Button>
        </div>
      </div>
      {asking && <PasswordDialog onCancel={() => setAsking(null)} onSubmit={(pw) => send(asking, pw)} />}
    </>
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
      <div className="mb-4 under-header overflow-clip rounded-xl border border-line bg-white"> {/* B-098 */}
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

// SC-16 コンソール：バックエンドの処理を tail -f のように流して見る（FR-10）
const KIND_COLOR: Record<ConsoleLine['kind'], string> = { info: 'text-[#C8C8C8]', http: 'text-[#9A9A9A]', cmd: 'text-[#7FD4FF]', ai: 'text-[#8FE388]', error: 'text-[#FF8A80]' };
// B-139 小さなタブ: どのプロジェクトにも結び付かない行（ソフトウェアファウンドリ）と、アプリごとの行
const FACTORY = 0;
// B-140 アプリ名はほかの業務担当者のプロジェクトと同じになることがあるので、環境の中で一意なプロジェクト名を添える（BR-03）
const tabName = (appName: string, folder: string | null) => (folder ? `${appName}（${folder}）` : appName);
function Console({ first }: { first: number | null }) {
  const { fail } = useApp();
  const [lines, setLines] = useState<ConsoleLine[]>([]);
  const [tab, setTab] = useState<number>(first ?? FACTORY);
  const [firstName, setFirstName] = useState<string | null>(null);
  useEffect(() => { if (first) api.get<ProjectView>(`/projects/${first}`).then((v) => setFirstName(tabName(v.appName || `プロジェクト ${first}`, v.folder)), fail); }, [first, fail]);
  const [paused, setPaused] = useState(false);
  const last = useRef(0);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (paused) return;
    let alive = true;
    let busy = false; // B-048 前の取得が終わる前に次を始めると、同じ行を二重に足してキーが重なる
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        const add = (await api.get<ConsoleLine[]>(`/admin/console?after=${last.current}`)).filter((l) => l.no > last.current);
        if (!alive || !add.length) return;
        last.current = add[add.length - 1].no;
        setLines((prev) => [...prev, ...add].slice(-2000));
      } catch (e) { if (alive) fail(e); } finally { busy = false; }
    };
    void tick();
    const t = window.setInterval(tick, 1000);
    return () => { alive = false; window.clearInterval(t); };
  }, [paused, fail]);
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; }, [lines, tab]);
  // アプリのタブは、行の出たアプリと、URL で開いたアプリ（行がまだなくても出す）
  const apps = new Map<number, string>();
  if (first && firstName) apps.set(first, firstName);
  for (const l of lines) if (l.projectId && l.appName) apps.set(l.projectId, tabName(l.appName, l.folder));
  const shown = lines.filter((l) => (l.projectId ?? FACTORY) === tab);
  const time = (iso: string) => new Date(iso).toLocaleTimeString('ja-JP', { hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Asia/Tokyo' }) + '.' + iso.slice(20, 23);
  return (
    <div>
      <p className="mb-2 mt-0 text-sub">バックエンドの処理（受けた API・AI の処理・実行したコマンド・誤りとスタックトレース）を、起きた順に流します。パスワード・API キー・業務データの中身は出しません。</p>
      <div className="mb-2 flex items-end gap-4">
        <div className="min-w-0 flex-1 overflow-x-auto text-[13px] [&_button]:text-[13px]" data-testid="console-tabs">
          <Tabs label="コンソール" value={String(tab)} onChange={(k) => setTab(Number(k))} tabs={[{ key: String(FACTORY), label: 'ソフトウェアファウンドリ' }, ...[...apps].map(([id, name]) => ({ key: String(id), label: name }))]} />
        </div>
        <label className="flex cursor-pointer items-center gap-1.5"><input type="checkbox" className="accent-primary" checked={paused} onChange={(e) => setPaused(e.target.checked)} />一時停止</label>
        <Button variant="gray" onClick={() => setLines([])}>表示を消す</Button>
      </div>
      <div ref={box} data-testid="console" className="h-[calc(100vh-290px)] overflow-auto rounded-lg bg-[#1E1E1E] p-3 font-mono text-[13px] leading-[1.5]">
        {shown.map((l) => (
          <div key={l.no} className={`whitespace-pre-wrap break-all ${KIND_COLOR[l.kind]}`} data-kind={l.kind}>
            <span className="text-[#6A6A6A]">{time(l.at)}</span> <span className="inline-block w-[44px]">{l.kind}</span> {l.text}
          </div>
        ))}
        {!shown.length && <div className="text-[#6A6A6A]">まだ記録がありません</div>}
      </div>
    </div>
  );
}
