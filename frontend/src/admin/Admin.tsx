import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { ConsoleLine, ProjectView, AiProvider, AiSettingInput, AiSettingView, AiTestResult, GithubSettingInput, GithubSettingView, ProxySettingInput, ProxySettingView, Role, UsageView, UserCreated, UserView } from '../../../shared/types';
import { api, ApiError, apiUrl, BASE } from '../api';
import { Button, Card, Check, Dialog, PasswordDialog, Req, Tabs, useApp } from '../components/ui';
import { dateTime, hours } from '../format';

const STEP_COLS = ['1. 初期設定・情報入力', '2. 企画インタビュー', '3. プロトタイピング', '4. 要件定義・設計', '5. アプリ作成', '6. アプリ改善'];

// システム管理のタブ（B-028 で分けた「設定」を B-193 でまとめた）。プロキシは生成AIプロバイダより前（接続でプロキシを通すかを選ぶ前に入れるため。B-170）
const ADMIN_TABS = [
  { key: 'usage', label: '利用状況' }, { key: 'console', label: 'コンソール' }, { key: 'proxy', label: 'プロキシ' },
  { key: 'ai', label: '生成AIプロバイダ' }, { key: 'github', label: 'GitHub' }, { key: 'users', label: '利用者リスト' },
];
function usePickTab(): (key: string) => void {
  const { navigate } = useApp();
  return useCallback((key: string) => navigate(`/admin/${key}`), [navigate]);
}

// SC-13・SC-16 システム管理の 利用状況・コンソール
// projectId: /admin/console/:projectId で開くアプリのタブ（フッタの「コンソールで見る」から。B-139）
export function Admin({ tab, projectId }: { tab: string; projectId: number | null }) {
  const pick = usePickTab();
  const t = tab === 'console' ? 'console' : 'usage';
  return (
    <section>
      <h1 className="mb-3 mt-0 text-[24px]">システム管理</h1>
      <Tabs label="システム管理" value={t} onChange={pick} tabs={ADMIN_TABS} />
      <div className="mt-4">{t === 'usage' ? <Usage /> : <Console key={projectId ?? 0} first={projectId} />}</div>
    </section>
  );
}

// SC-22・SC-14・SC-23・SC-15 システム管理の プロキシ・生成AIプロバイダ・GitHub・利用者リスト（B-162・B-170・B-193。デプロイ先は B-108 でなくした）
export function Settings({ tab }: { tab: string }) {
  const pick = usePickTab();
  const t = tab === 'users' || tab === 'proxy' || tab === 'github' ? tab : 'ai';
  // B-166 GitHub に接続できないときは、どのタブでも注意の枠を出す（タブを移るたびと、GitHub・プロキシを保存したときに取り直す）
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(0);
  useEffect(() => { api.get<GithubSettingView>('/admin/github').then((g) => setProblem(g.problem), () => undefined); }, [t, saved]);
  const changed = () => setSaved((n) => n + 1);
  return (
    <section>
      <h1 className="mb-3 mt-0 text-[24px]">システム管理</h1>
      <Tabs label="システム管理" value={t} onChange={pick} tabs={ADMIN_TABS} />
      {problem && <div className="mt-4 rounded-lg border border-warn bg-[#FFF6EB] px-4 py-2 font-bold text-warn-text" data-testid="github-problem">GitHub に接続できません。「GitHub」のタブで確かめてください。（{problem}）</div>}
      <div className="mt-4">{t === 'ai' ? <AiSettings /> : t === 'proxy' ? <ProxySettings onSaved={changed} /> : t === 'github' ? <GithubSettings onSaved={changed} /> : <Users />}</div>
    </section>
  );
}

// FR-05・FR-140 期間（どちらも任意）で数え直し、いまの期間の表を CSV に書き出す（BR-48。B-009）
function Usage() {
  const { fail, navigate } = useApp();
  const [u, setU] = useState<UsageView | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const query = (f: string, t: string) => new URLSearchParams({ ...(f ? { from: f } : {}), ...(t ? { to: t } : {}) }).toString();
  const sum = useCallback((f: string, t: string) => { api.get<UsageView>(`/admin/usage?${query(f, t)}`).then(setU, fail); }, [fail]);
  useEffect(() => sum('', ''), [sum]);
  if (!u) return null;
  const periodErr = from && to && from > to ? '始めの日は終わりの日より前にしてください' : '';
  // ダウンロードは集計した期間（画面の表と同じ行）で書き出す
  const csvHref = apiUrl(`/admin/usage.csv?${query(u.from ?? '', u.to ?? '')}`);
  const stat = (label: string, value: string) => (
    <Card className="flex-1"><div className="text-[13px] text-sub">{label}</div><div className="mt-1 text-[22px] font-bold">{value}</div></Card>
  );
  return (
    <div>
      <p className="mt-0 text-sub">フェーズとステップごとの、始めから終わりまでの時間です。時間がかかっているステップを見つけて、手助けに使います。</p>
      <div className="mb-4 flex flex-wrap items-center gap-2" data-testid="usage-period">
        <span className="font-bold">期間</span>
        <input type="date" aria-label="始めの日" value={from} onChange={(e) => setFrom(e.target.value)} aria-invalid={!!periodErr} />
        <span>〜</span>
        <input type="date" aria-label="終わりの日" value={to} onChange={(e) => setTo(e.target.value)} aria-invalid={!!periodErr} />
        <Button onClick={() => sum(from, to)} disabled={!!periodErr}>集計する</Button>
        {periodErr
          ? <Button variant="secondary" className="ml-auto" disabled>CSV に書き出す</Button>
          : <a href={csvHref} download className="ml-auto inline-flex h-10 items-center rounded-full bg-selected px-5 text-[14px] font-bold text-green no-underline">CSV に書き出す</a>}
        {periodErr && <div className="basis-full text-[13px] text-error">{periodErr}</div>}
      </div>
      <div className="mb-4 flex gap-4" data-testid="usage-stats">
        {stat('初版をリリースしたプロジェクト', `${u.releasedCount} / ${u.projectCount}`)}
        {stat('リリースまでの時間（平均）', u.avgReleaseHours === null ? '—' : `${u.avgReleaseHours.toFixed(1)} 時間`)}
        {stat('いちばん時間がかかっているステップ', u.slowestStep ?? '—')}
        {stat('使い続けられたアプリ', String(u.continuedCount))}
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

// SC-14 接続設定：名前を付けた接続の一覧。接続はウィザードで作り・直し、使う接続を選ぶ（FR-06〜FR-08・FR-121。B-109・B-170）
const PROVIDERS: [AiProvider, string, string][] = [
  ['anthropic', 'Anthropic（Claude）', 'Anthropic の Claude API に直接つなぎます'],
  ['foundry', 'Microsoft Foundry', '社内のゲートウェイにつなぎます（接続方式は次で選びます）'],
];
const providerLabel = (p: AiProvider) => PROVIDERS.find((x) => x[0] === p)?.[1] ?? p;
// B-170 状態は短い語にし、確かめた日時かエラーの理由は次の行に出す（列が横に長くならないように）
const statusOf = (s: AiSettingView) => (s.verifiedAt ? ['接続済み', dateTime(s.verifiedAt)] : s.verifyError ? ['接続エラー', s.verifyError] : ['未確認', '']);
function AiSettings() {
  const { fail } = useApp();
  const [list, setList] = useState<AiSettingView[] | null>(null);
  const [proxy, setProxy] = useState(false); // 「プロキシを通す」は、プロキシを保存してあるときだけ出す（B-170）
  const [wizard, setWizard] = useState<AiSettingView | 'new' | null>(null);
  const [asking, setAsking] = useState<{ kind: 'use' | 'test' | 'delete'; s: AiSettingView } | null>(null); // BR-33
  const load = useCallback(() => api.get<AiSettingView[]>('/admin/ai-settings').then(setList, fail), [fail]);
  useEffect(() => { void load(); api.get<ProxySettingView | null>('/admin/proxy').then((p) => setProxy(!!p), fail); }, [load, fail]);
  if (!list) return null;
  const active = list.find((s) => s.active);
  async function send(kind: 'use' | 'test' | 'delete', s: AiSettingView, password: string) {
    if (kind === 'use') await api.post(`/admin/ai-settings/${s.id}/activate`, { password }); // FR-121 次に始める AI の処理から使う
    else if (kind === 'delete') await api.delete(`/admin/ai-settings/${s.id}`, { password });
    else await api.post<AiTestResult>(`/admin/ai-settings/${s.id}/test`, { password }); // 結果は記録され、状態の列に出る
    setAsking(null);
    await load();
  }
  return (
    <div>
      {!active?.verifiedAt && <div className="mb-4 rounded-lg border border-warn bg-[#FFF6EB] px-4 py-2 font-bold text-warn-text" data-testid="ai-setup">接続を確かめると、プロジェクトで AI を使えるようになります。</div>}
      <p className="mb-4 mt-0 text-sub">ソフトウェアファウンドリの設定の生成 AI の接続を、「新しいAIプロバイダの追加」から作り、名前を付けて保存します。いくつでも作れて、そのうち 1 つを使います。どのプロジェクトもこれを使います。作ったアプリの中で使う AI は、作ったアプリの側で設定します。</p>
      <Card testId="ai-card-factory" className="flex flex-col gap-4">
        <div className="flex items-start gap-3">
          <div className="flex-1">
            <h3 className="m-0 text-[16px]">接続するAIプロバイダ</h3>
          </div>
          <Button onClick={() => setWizard('new')}>新しいAIプロバイダの追加</Button>
        </div>
        {list.length === 0 ? <p className="m-0 text-faint">まだ接続がありません。「新しいAIプロバイダの追加」から作ってください。</p> : (
          <table data-testid="ai-list" className="w-full">
            <thead><tr><th>接続名</th><th>接続先</th><th>モデル</th><th>状態</th><th className="text-right">操作</th></tr></thead>
            <tbody>
              {list.map((s) => (
                <tr key={s.id} data-testid="ai-row">
                  <td className="font-bold"><span data-testid="ai-name">{s.name}</span>{s.active && <span className="ml-1.5 rounded-full bg-[#E7F5E9] px-2 py-px text-[11px] font-bold text-green" data-testid="ai-active">使用中</span>}</td>
                  <td>{providerLabel(s.provider)}{s.apiFormat === 'anthropic' && <div className="text-[11px] text-faint">Anthropic の形</div>}{s.useProxy && <div className="text-[11px] text-faint">プロキシを通す</div>}</td>
                  <td>{s.model}</td>
                  <td data-testid="ai-status">
                    {/* B-148 状態はピルで出す（接続済み＝緑、接続エラー＝赤、未確認＝灰色） */}
                    <span data-testid="ai-status-pill" className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-[13px] font-bold ${s.verifiedAt ? 'bg-selected text-green' : s.verifyError ? 'bg-[#FDECEA] text-error' : 'bg-divider text-sub'}`}>{statusOf(s)[0]}</span>
                    {statusOf(s)[1] && <div className="text-[11px] text-faint">{statusOf(s)[1]}</div>}
                  </td>
                  <td>
                    <div className="flex justify-end gap-1.5 whitespace-nowrap">
                      {/* FR-121 接続できたと記録されていて、まだ使っていないときだけ（BR-26） */}
                      {/* B-170 出さないボタンも場所を空けておき、行ごとに位置がずれないようにする */}
                      <Button variant="secondary" className={s.active ? 'invisible' : ''} onClick={() => setAsking({ kind: 'use', s })} disabled={!s.verifiedAt}>この接続を使う</Button>
                      <Button variant="gray" onClick={() => setAsking({ kind: 'test', s })}>接続確認</Button>
                      <Button variant="gray" onClick={() => setWizard(s)}>修正</Button>
                      <Button variant="gray" className={s.active ? 'invisible' : ''} onClick={() => setAsking({ kind: 'delete', s })}>削除</Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {wizard && <AiWizard s={wizard === 'new' ? null : wizard} proxy={proxy} onClose={() => setWizard(null)} onSaved={async () => { setWizard(null); await load(); }} />}
      {asking && <PasswordDialog onCancel={() => setAsking(null)} onSubmit={(pw) => send(asking.kind, asking.s, pw)}>
        {asking.kind === 'delete' && <p className="m-0">接続「{asking.s.name}」を削除します。元に戻せません。</p>}
      </PasswordDialog>}
    </div>
  );
}

// Anthropic で選べるモデル（接続できて、一覧を取れなかったとき。B-172）
const MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'];
const STEPS = ['接続先', '接続の情報', '接続の確認', '接続名'];
// B-170 ウィザード（1 接続先 › 2 接続の情報 › 3 接続の確認 › 4 接続名）。直すときは接続先を変えずに 2. から
function AiWizard({ s, proxy, onClose, onSaved }: { s: AiSettingView | null; proxy: boolean; onClose: () => void; onSaved: () => Promise<void> }) {
  const [step, setStep] = useState(s ? 2 : 1);
  const [provider, setProvider] = useState<AiProvider>(s?.provider ?? 'anthropic');
  const foundry = provider === 'foundry';
  // B-159 Microsoft Foundry は、エンドポイントと API バージョンも入れる。デプロイ名は確かめるときに取り、取れないときだけ入れる（B-170）
  const [f, setF] = useState<Omit<AiSettingInput, 'password'>>({ endpoint: s?.endpoint ?? '', model: s?.provider === 'anthropic' ? s.model : '', apiKey: '',
    apiVersion: s?.apiVersion ?? '', apiFormat: s?.apiFormat ?? 'openai', deployments: '', useProxy: s?.useProxy ?? false, name: s?.name ?? '' });
  const chat = f.apiFormat !== 'anthropic'; // B-170 Microsoft Foundry の接続方式が Azure OpenAI の形か
  const [dep, setDep] = useState(s?.provider === 'foundry' ? s.model : ''); // B-170 Microsoft Foundry の使うデプロイ（3. で、確かめて取った一覧から選ぶ）
  const [tried, setTried] = useState(false);
  const [asking, setAsking] = useState(false);
  const [checked, setChecked] = useState<{ r: AiTestResult; password: string } | null>(null); // 3. で確かめた結果と、そのときのパスワード（保存で使う。B-087）
  const [saveError, setSaveError] = useState<string[] | null>(null);
  const [loaded, setLoaded] = useState<string[] | null>(null); // 確かめて取った一覧（値を直しても残す。保存したものは s.models）
  const [busy, setBusy] = useState(false);
  // 値を変えたら、確かめ直すまで 4. に進めない。エンドポイントかデプロイ名を変えたら、使うデプロイは確かめ直して選び直す（B-170）
  const set = (k: keyof typeof f, v: string | boolean) => { setChecked(null); if (k === 'endpoint' || k === 'deployments' || k === 'apiFormat') setDep(''); setF((x) => ({ ...x, [k]: v })); };
  const models = loaded ?? (s?.provider === 'anthropic' ? s.models : null);
  const errs: Record<string, string> = foundry
    ? {
        endpoint: /^https:\/\//.test(f.endpoint ?? '') ? '' : 'https:// で始まる URL を入れてください',
        apiVersion: !chat || !f.apiVersion?.trim() || /^\d{4}-\d{2}-\d{2}(-preview)?$/.test(f.apiVersion.trim()) ? '' : '2024-10-21 の形で入れてください',
      }
    : {};
  errs.apiKey = s || f.apiKey ? '' : 'API キーを入れてください';
  const name = (f.name ?? '').trim();
  const nameErr = name && name.length <= 50 ? '' : '接続名を入れてください（50 文字まで）';
  const body = (password: string): AiSettingInput => ({ ...f, provider, apiKey: f.apiKey || undefined, name, password, ...(foundry ? { model: dep } : {}),
    ...(foundry ? (chat ? {} : { apiVersion: undefined }) : { endpoint: undefined, apiVersion: undefined, apiFormat: undefined, deployments: undefined }), ...(s ? { id: s.id } : {}) });
  async function test(password: string) {
    const r = await api.post<AiTestResult>('/admin/ai-settings/test', body(password));
    if (r.models) setLoaded(r.models); // B-087 取ってきた一覧を選択肢にする（選んでいるモデルが一覧になくても残す）
    if (r.ok && foundry && r.model) setDep(r.model); // B-170 確かめたデプロイを選んでおく
    if (r.ok && !foundry && r.model) { const m = r.model; setF((x) => ({ ...x, model: m })); } // B-172 確かめたモデルを選んでおく（選び直しても確かめ直さない）
    setChecked({ r, password });
    setAsking(false);
  }
  // FR-08 バックエンドが同じ情報で確かめ直し、接続できたときだけ保存する（BR-26）
  async function save() {
    setTried(true);
    if (nameErr || !checked) return;
    setBusy(true);
    try {
      if (s) await api.put(`/admin/ai-settings/${s.id}`, body(checked.password));
      else await api.post('/admin/ai-settings', body(checked.password));
      await onSaved();
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      if (e.status === 422 && e.field !== 'password') { setChecked({ r: { ok: false, message: `${e.message}（${e.details.join('、')}）` }, password: checked.password }); setStep(3); }
      else setSaveError([e.message, ...e.details]);
    }
    setBusy(false);
  }
  function next() {
    if (step === 2) { setTried(true); if (!Object.values(errs).every((e) => !e)) return; setTried(false); }
    if (step === 3 && !checked?.r.ok) return;
    if (step === 4) { void save(); return; }
    setStep(step + 1);
  }
  const field = (label: string, k: string, control: ReactNode, required = true) => (
    <label className="block">
      <span className="mb-1 block font-bold">{label}{required && <Req />}</span>
      {control}
      {tried && errs[k] && <span className="text-[13px] text-error">{errs[k]}</span>}
    </label>
  );
  const input = (label: string, k: keyof typeof f, type = 'text', placeholder = '', required = true) => field(label, k,
    <input type={type} aria-label={label} className="w-full" value={(f[k] as string) ?? ''} placeholder={placeholder} onChange={(e) => set(k, e.target.value)} aria-invalid={tried && !!errs[k]} name={`${provider}-${k}`} />, required);
  return (
    <>
      <Dialog title={s ? '接続を直す' : '新しいAIプロバイダの追加'} width={560} actions={<>
        <Button variant="gray" onClick={onClose}>キャンセル</Button>
        {step > (s ? 2 : 1) && <Button variant="gray" onClick={() => setStep(step - 1)}>← 前へ</Button>}
        <Button onClick={next} disabled={busy || (step === 3 && !checked?.r.ok)}>{step === 4 ? '保存する' : '次へ →'}</Button>
      </>}>
        <div className="flex flex-col gap-4">
          <ol aria-label="ウィザードの段階" className="m-0 flex list-none flex-wrap gap-2 p-0 text-[13px]">
            {STEPS.map((l, i) => <li key={l} aria-current={step === i + 1 ? 'step' : undefined} className={step === i + 1 ? 'font-bold text-green' : 'text-faint'}>{i + 1} {l}{i < 3 ? ' ›' : ''}</li>)}
          </ol>
          {step === 1 && (
            <div role="radiogroup" aria-label="接続先" className="flex gap-3">
              {PROVIDERS.map(([k, l, d]) => (
                <button key={k} type="button" role="radio" aria-checked={provider === k} onClick={() => { setProvider(k); setChecked(null); }}
                  className={`flex-1 cursor-pointer rounded-xl border-2 p-3.5 text-left ${provider === k ? 'border-primary bg-[#F1F9F2]' : 'border-line bg-white'}`}>
                  <div className="text-[14px] font-bold">{l}</div><div className="mt-1 text-[12px] text-sub">{d}</div>
                </button>
              ))}
            </div>
          )}
          {step === 2 && (
            <>
              {/* B-170 ゲートウェイの窓口に合わせて、接続方式を選ぶ */}
              {foundry && field('接続方式', 'apiFormat',
                <select aria-label="接続方式" className="w-full" value={f.apiFormat} onChange={(e) => set('apiFormat', e.target.value)} name="foundry-apiFormat">
                  <option value="openai">Azure OpenAI の形（/openai/deployments/…/chat/completions）</option>
                  <option value="anthropic">Anthropic の形（/v1/messages）</option>
                </select>)}
              {foundry && input('エンドポイント', 'endpoint', 'text', chat ? 'https://（ゲートウェイ）' : 'https://（ゲートウェイ）/proxyanthropic')}
              {input('API キー', 'apiKey', 'password', s ? '●●●●●●●●（保存済み）' : foundry ? '' : 'sk-ant-…', !s)}
              {foundry ? (
                <>
                  {chat && input('API バージョン', 'apiVersion', 'text', '空なら 2024-10-21', false)}
                  {input('デプロイ名', 'deployments', 'text', 'claude-opus-5,claude-sonnet-5', false)}
                  <span className="-mt-3 block text-[12px] text-faint">デプロイの一覧を取れないときだけ入れます（コンマ区切り）</span>
                </>
              ) : null}
              {proxy && <Check label={<span className="font-bold">プロキシを通す</span>} checked={!!f.useProxy} onChange={(v) => set('useProxy', v)} />}
            </>
          )}
          {step === 3 && (
            <>
              <p className="m-0 text-sub">入れた情報で、{foundry ? 'Microsoft Foundry' : 'Anthropic'} に短い問い合わせを送ります。接続できたら、次へ進めます。</p>
              <div className="flex items-center gap-3">
                <Button variant="secondary" onClick={() => setAsking(true)} disabled={asking}>接続を確かめる</Button>
                {checked && <span className={`text-[13px] font-bold ${checked.r.ok ? 'text-green' : 'text-error'}`} data-testid="ai-wizard-status" role="status">{checked.r.ok ? '接続できました' : checked.r.message}</span>}
              </div>
              {/* B-170 Microsoft Foundry は、確かめて取ったデプロイ名の一覧から使うデプロイを選ぶ（保存するときにバックエンドが確かめ直す） */}
              {foundry && checked?.r.ok && (
                <label className="block">
                  <span className="mb-1 block font-bold">使うデプロイ<Req /></span>
                  <select aria-label="使うデプロイ" className="w-full" value={dep} onChange={(e) => setDep(e.target.value)} name="foundry-model">
                    {[...new Set([...(loaded ?? []), ...(dep ? [dep] : [])])].map((m) => <option key={m}>{m}</option>)}
                  </select>
                </label>
              )}
              {/* B-172 Anthropic は、API キーで接続できた後に、取ったモデルの一覧から選ぶ（B-087・B-109 選んでいるモデルが一覧になくても残す） */}
              {!foundry && checked?.r.ok && (
                <label className="block">
                  <span className="mb-1 block font-bold">モデル<Req /></span>
                  <select aria-label="モデル" className="w-full" value={f.model} onChange={(e) => { const m = e.target.value; setF((x) => ({ ...x, model: m })); }} name="anthropic-model">
                    {[...new Set([...(models ?? MODELS), ...(f.model ? [f.model] : [])])].map((m) => <option key={m}>{m}</option>)}
                  </select>
                </label>
              )}
            </>
          )}
          {step === 4 && (
            <label className="block">
              <span className="mb-1 block font-bold">接続名<Req /></span>
              <input type="text" aria-label="接続名" className="w-full" value={f.name ?? ''} maxLength={50} placeholder="社内ゲートウェイ（本番）" onChange={(e) => { setSaveError(null); setF((x) => ({ ...x, name: e.target.value })); }} aria-invalid={tried && !!nameErr} name="ai-name" />
              {tried && nameErr && <span className="text-[13px] text-error">{nameErr}</span>}
              {saveError && <span className="block text-[13px] text-error" data-testid="ai-save-error">{saveError.join('　')}</span>}
              <span className="block text-[12px] text-faint">50 文字まで。ほかの接続と同じ名前は付けられません。</span>
            </label>
          )}
        </div>
      </Dialog>
      {asking && <PasswordDialog onCancel={() => setAsking(false)} onSubmit={test} />}
    </>
  );
}

// SC-22 プロキシ：AI サービスにつなぐときに通すプロキシ（1 つだけ。通すかは接続ごとにウィザードで選ぶ。FR-126。B-162・B-170）
function ProxySettings({ onSaved }: { onSaved: () => void }) {
  const { fail } = useApp();
  const [p, setP] = useState<ProxySettingView | null | undefined>(undefined);
  const [saved, setSaved] = useState(false); // 保存すると入力欄を作り直すので、知らせはここで持つ
  useEffect(() => { api.get<ProxySettingView | null>('/admin/proxy').then(setP, fail); }, [fail]);
  if (p === undefined) return null;
  return <ProxyForm key={p?.updatedAt ?? 'none'} p={p} saved={saved} onSaved={(r) => { setSaved(true); setP(r); onSaved(); }} />;
}
function ProxyForm({ p, saved, onSaved }: { p: ProxySettingView | null; saved: boolean; onSaved: (p: ProxySettingView | null) => void }) {
  const [f, setF] = useState({ host: p?.host ?? '', port: p ? String(p.port) : '', username: p?.username ?? '', proxyPassword: '' });
  const [useAuth, setUseAuth] = useState(!!p?.username); // B-165 認証を使うときだけ ID とパスワードを入れる
  const [tried, setTried] = useState(false);
  const [asking, setAsking] = useState(false);
  const host = f.host.trim();
  const port = /^\d{1,5}$/.test(f.port.trim()) ? Number(f.port.trim()) : 0;
  const user = f.username.trim();
  const errs: Record<keyof typeof f, string> = {
    host: !host || (host.length <= 253 && /^[A-Za-z0-9.-]+$/.test(host)) ? '' : 'ホスト名か IP アドレスを入れてください',
    port: !host || (port >= 1 && port <= 65535) ? '' : '1〜65535 のポート番号を入れてください',
    username: !host || !useAuth || (user && user.length <= 128 && !user.includes(':')) ? '' : 'ユーザ ID を入れてください（: を含まない 128 文字まで）',
    proxyPassword: !host || !useAuth || f.proxyPassword || p?.hasPassword ? '' : 'パスワードを入れてください',
  };
  const ok = Object.values(errs).every((e) => !e);
  async function send(password: string) {
    const body: ProxySettingInput = { host, port, useAuth, username: useAuth ? user : undefined, proxyPassword: useAuth && f.proxyPassword ? f.proxyPassword : undefined, password };
    const r = await api.put<ProxySettingView | null>('/admin/proxy', body);
    setAsking(false);
    onSaved(r);
  }
  const input = (label: string, k: keyof typeof f, type = 'text', placeholder = '', disabled = false, className = 'block') => (
    <label className={className}>
      <span className="mb-1 block font-bold">{label}</span>
      <input type={type} aria-label={label} className="w-full" value={f[k]} placeholder={placeholder} autoComplete="off" name={`proxy-${k}`} disabled={disabled}
        inputMode={k === 'port' ? 'numeric' : undefined} onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value }))} aria-invalid={tried && !!errs[k]} />
      {tried && errs[k] && <span className="text-[13px] text-error">{errs[k]}</span>}
    </label>
  );
  return (
    <div>
      <p className="mb-4 mt-0 text-sub">ソフトウェアファウンドリのサーバから AI サービスと GitHub につなぐときに通すプロキシを入れます。プロキシを通すかどうかは、「生成AIプロバイダ」の接続ごとと、「GitHub」で選びます。</p>
      <Card testId="proxy-card" className="flex max-w-[720px] flex-col gap-4">
        <h3 className="m-0 text-[16px]">プロキシ</h3>
        <div className="flex gap-3">
          {input('プロキシホスト', 'host', 'text', 'proxy.example-corp.com', false, 'block flex-1')}
          {input('ポート番号', 'port', 'text', '8080', false, 'block w-[140px]')}
        </div>
        <Check label={<span className="font-bold">プロキシの認証を使う</span>} checked={useAuth} onChange={setUseAuth} />
        {input('ユーザ ID', 'username', 'text', '', !useAuth)}
        {input('パスワード', 'proxyPassword', 'password', useAuth && p?.hasPassword ? '●●●●●●●●（保存済み）' : '', !useAuth)}
        <div className="flex items-center justify-between gap-2 border-t border-divider pt-4">
          <span className={`text-[13px] font-bold ${saved ? 'text-green' : 'text-sub'}`} data-testid="proxy-status">
            {saved ? '保存しました。プロキシを通す接続は、「生成AIプロバイダ」で接続を確かめ直してください。' : p ? `保存しました（${dateTime(p.updatedAt)}）` : 'プロキシを使っていません'}
          </span>
          <Button onClick={() => { setTried(true); if (ok) setAsking(true); }} disabled={asking}>保存する</Button>
        </div>
      </Card>
      {asking && <PasswordDialog onCancel={() => setAsking(false)} onSubmit={send} />}
    </div>
  );
}

// SC-23 GitHub：プロジェクトのリポジトリを置く Organization とトークン、使うかどうか（FR-127。B-167）
function GithubSettings({ onSaved }: { onSaved: () => void }) {
  const { fail } = useApp();
  const [g, setG] = useState<GithubSettingView | undefined>(undefined);
  const [hasProxy, setHasProxy] = useState(false); // B-163 「プロキシを通す」は、プロキシを保存してあるときだけ出す
  const [status, setStatus] = useState<{ ok: boolean; message: string } | null>(null); // 保存すると入力欄を作り直すので、知らせはここで持つ
  useEffect(() => {
    api.get<GithubSettingView>('/admin/github').then(setG, fail);
    api.get<ProxySettingView | null>('/admin/proxy').then((p) => setHasProxy(!!p), fail);
  }, [fail]);
  if (g === undefined) return null;
  return <GithubForm key={g.updatedAt ?? 'none'} g={g} hasProxy={hasProxy} status={status} onDone={(r, s) => { setStatus(s); if (r) { setG(r); onSaved(); } }} />;
}
const ORG_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
function GithubForm({ g, hasProxy, status, onDone }: { g: GithubSettingView; hasProxy: boolean; status: { ok: boolean; message: string } | null; onDone: (g: GithubSettingView | null, s: { ok: boolean; message: string }) => void }) {
  const [enabled, setEnabled] = useState(g.enabled);
  const [useProxy, setUseProxy] = useState(g.useProxy);
  const [f, setF] = useState({ org: g.org ?? '', token: '' });
  const [tried, setTried] = useState(false);
  const [asking, setAsking] = useState<'test' | 'save' | null>(null);
  const org = f.org.trim();
  const errs = (kind: 'test' | 'save'): Record<keyof typeof f, string> => {
    const on = kind === 'test' || enabled;
    return {
      org: (on || org) && !ORG_RE.test(org) ? 'Organization の名前を入れてください（英数字と - の 39 文字まで）' : '',
      token: on && !f.token.trim() && !g.hasToken ? 'トークンを入れてください' : '',
    };
  };
  const [shown, setShown] = useState<'test' | 'save'>('save');
  const e = errs(shown);
  function ask(kind: 'test' | 'save') {
    setTried(true); setShown(kind);
    if (Object.values(errs(kind)).every((x) => !x)) setAsking(kind);
  }
  async function send(kind: 'test' | 'save', password: string) {
    const body: GithubSettingInput = { enabled, org, token: f.token.trim() || undefined, useProxy: hasProxy && useProxy, password };
    if (kind === 'test') {
      const r = await api.post<{ ok: boolean; message: string }>('/admin/github/test', body);
      setAsking(null);
      onDone(null, r);
    } else {
      const r = await api.put<GithubSettingView>('/admin/github', body);
      setAsking(null);
      // B-166 保存した後に確かめ直して、接続できなければ理由を出す
      onDone(r, r.enabled && r.problem ? { ok: false, message: `保存しましたが、GitHub に接続できません。（${r.problem}）` } : { ok: true, message: '保存しました。' });
    }
  }
  const input = (label: string, k: keyof typeof f, type: string, placeholder: string) => (
    <label className="block">
      <span className="mb-1 block font-bold">{label}{enabled && <Req />}</span>
      <input type={type} aria-label={label} className="w-full" value={f[k]} placeholder={placeholder} autoComplete="off" name={`github-${k}`} disabled={!enabled}
        onChange={(ev) => setF((x) => ({ ...x, [k]: ev.target.value }))} aria-invalid={tried && !!e[k]} />
      {tried && e[k] && <span className="text-[13px] text-error">{e[k]}</span>}
    </label>
  );
  return (
    <div>
      <p className="mb-4 mt-0 text-sub">プロジェクトのファイルと履歴を置く GitHub のリポジトリの接続を入れます。使わないときは、ファイルと履歴はソフトウェアファウンドリのサーバにだけ残り、GitHub からは引き継げません。</p>
      <Card testId="github-card" className="flex max-w-[720px] flex-col gap-4">
        <h3 className="m-0 text-[16px]">GitHub</h3>
        <Check label={<span className="font-bold">GitHub のリポジトリを使う</span>} checked={enabled} onChange={setEnabled} />
        {input('Organization', 'org', 'text', 'example-corp')}
        {input('トークン', 'token', 'password', g.hasToken ? '●●●●●●●●（保存済み）' : '')}
        {hasProxy && <Check label={<span className="font-bold">プロキシを通す</span>} checked={useProxy} onChange={setUseProxy} disabled={!enabled} />}
        <div className="flex items-center justify-between gap-2 border-t border-divider pt-4">
          <span className={`text-[13px] font-bold ${status ? (status.ok ? 'text-green' : 'text-error') : g.enabled && g.problem ? 'text-error' : 'text-sub'}`} data-testid="github-status">
            {status ? status.message : g.enabled && g.problem ? `GitHub に接続できません。（${g.problem}）` : !g.updatedAt ? 'まだ保存していません（.env の Organization を使っています）'
              : !g.enabled ? 'GitHub を使っていません。ファイルと履歴はソフトウェアファウンドリのサーバにだけ残ります。' : `保存しました（${dateTime(g.updatedAt)}）`}
          </span>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => ask('test')} disabled={!!asking || !enabled}>接続を確かめる</Button>
            <Button onClick={() => ask('save')} disabled={!!asking}>保存する</Button>
          </div>
        </div>
      </Card>
      {asking && <PasswordDialog onCancel={() => setAsking(null)} onSubmit={(pw) => send(asking, pw)} />}
    </div>
  );
}

// SC-15 利用者リスト（FR-03・FR-134〜FR-138。B-002）
type UserAction = { kind: 'edit' | 'password' | 'disable' | 'enable' | 'transfer' | 'totp'; u: UserView; name?: string; role?: Role; toUserId?: number };
const smallBtn = 'rounded-full border border-line bg-white px-3 py-1 text-[13px] text-sub hover:bg-bg whitespace-nowrap';
function Users() {
  const { fail, me } = useApp();
  const [list, setList] = useState<UserView[]>([]);
  const [loginId, setLoginId] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<Role>('member');
  const [tried, setTried] = useState(false);
  const [created, setCreated] = useState<UserCreated | null>(null);
  const [asking, setAsking] = useState(false); // BR-33 パスワードを入れ直してから登録する
  const [editing, setEditing] = useState<UserAction | null>(null); // 「修正」「プロジェクトの付け替え」のダイアログ（B-002）
  const [confirm, setConfirm] = useState<UserAction | null>(null); // パスワードの確認のダイアログに渡す操作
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
  // BR-33 パスワードを入れ直した後に送る
  async function send(a: UserAction, password: string) {
    if (a.kind === 'totp') setList(await api.post<UserView[]>(`/admin/users/${a.u.id}/totp-reset`, { password }));
    else if (a.kind === 'edit') setList(await api.patch<UserView[]>(`/admin/users/${a.u.id}`, { name: a.name, role: a.role, password }));
    else if (a.kind === 'disable' || a.kind === 'enable') setList(await api.patch<UserView[]>(`/admin/users/${a.u.id}`, { disabled: a.kind === 'disable', password }));
    else if (a.kind === 'transfer') setList(await api.post<UserView[]>(`/admin/users/${a.u.id}/transfer`, { toUserId: a.toUserId, password }));
    else { setCreated(await api.post<UserCreated>(`/admin/users/${a.u.id}/password-reset`, { password })); load(); }
    setConfirm(null);
  }
  const who = (u: UserView) => `${u.name}（${u.loginId}）`;
  const confirmText: Record<UserAction['kind'], (u: UserView) => string> = {
    totp: (u) => `${who(u)}の 2 段階認証を初期化します。この人のログインは切れ、次のログインで認証アプリに登録し直してもらいます。`,
    edit: (u) => `${who(u)}の氏名と役割を保存します。役割を変えると、この人のログインは切れます。`,
    password: (u) => `${who(u)}のパスワードを再発行します。前のパスワードは使えなくなり、この人のログインは切れます。`,
    disable: (u) => `${who(u)}を無効にします。この人のログインは切れ、ログインできなくなります。`,
    enable: (u) => `${who(u)}を有効に戻します。`,
    transfer: (u) => `${u.name}が作ったプロジェクト ${u.projects} 件を、選んだ人に付け替えます。`,
  };
  // 出さないボタンの場所も空けておく（SC-14 と同じ。B-002）
  const op = (show: boolean, label: string, onClick: () => void) => (
    <button type="button" className={`${smallBtn} ${show ? '' : 'invisible'}`} onClick={onClick} disabled={!show} tabIndex={show ? 0 : -1}>{label}</button>
  );
  const editName = editing?.name ?? '';
  const editErr = editing?.kind === 'edit' && !(editName.trim() && editName.trim().length <= 50) ? '氏名を入れてください' : '';
  const targets = editing ? list.filter((u) => u.id !== editing.u.id && u.status !== '無効') : [];

  return (
    <div>
      <div className="mb-4 under-header overflow-clip rounded-xl border border-line bg-white"> {/* B-098 */}
        <table data-testid="users">
          <thead><tr><th>ログイン ID</th><th>氏名</th><th>役割</th><th>登録した日</th><th>状態</th><th>2 段階認証</th><th className="text-right">作ったプロジェクト</th><th>操作</th></tr></thead>
          <tbody>{list.map((u) => {
            const off = u.status === '無効';
            return (
              <tr key={u.id} data-login={u.loginId} className={off ? 'text-faint' : ''}><td>{u.loginId}</td><td>{u.name}</td><td>{u.role === 'admin' ? '管理者' : '業務担当者'}</td><td>{u.createdOn}</td><td>{u.status}</td>
                <td>{u.totp ? '登録済み' : '未登録'}</td><td className="text-right">{u.projects}</td>
                <td><div className="flex flex-wrap gap-1.5">
                  {op(true, '修正', () => setEditing({ kind: 'edit', u, name: u.name, role: u.role }))}
                  {op(true, 'パスワードの再発行', () => setConfirm({ kind: 'password', u }))}
                  {op(u.totp, '2 段階認証の初期化', () => setConfirm({ kind: 'totp', u }))}
                  {op(u.projects > 0, 'プロジェクトの付け替え', () => setEditing({ kind: 'transfer', u }))}
                  {op(u.id !== me.id, off ? '有効に戻す' : '無効にする', () => setConfirm({ kind: off ? 'enable' : 'disable', u }))}
                </div></td></tr>
            );
          })}</tbody>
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
      {editing?.kind === 'edit' && (
        <Dialog title="利用者を直す" actions={<><Button variant="gray" onClick={() => setEditing(null)}>キャンセル</Button><Button onClick={() => { setConfirm({ ...editing, name: editName.trim() }); setEditing(null); }} disabled={!!editErr}>保存する</Button></>}>
          <div className="mb-4"><span className="mb-1 block font-bold">ログイン ID</span>{editing.u.loginId}</div>
          <label className="mb-4 block"><span className="mb-1 block font-bold">氏名<Req /></span>
            <input type="text" name="editName" className="w-full" value={editName} onChange={(e) => setEditing({ ...editing, name: e.target.value })} aria-invalid={!!editErr} />
            {editErr && <span className="text-[13px] text-error">{editErr}</span>}</label>
          <div><span className="mb-1 block font-bold">役割<Req /></span>
            <div className="flex h-10 items-center gap-4">
              {([['member', '業務担当者'], ['admin', '管理者']] as [Role, string][]).map(([k, l]) => (
                <label key={k} className="flex cursor-pointer items-center gap-1.5"><input type="radio" name="editRole" className="accent-primary" checked={editing.role === k} disabled={editing.u.id === me.id} onChange={() => setEditing({ ...editing, role: k })} />{l}</label>
              ))}
            </div>
            {editing.u.id === me.id && <span className="text-[13px] text-sub">自分の役割は変えられません</span>}</div>
        </Dialog>
      )}
      {editing?.kind === 'transfer' && (
        <Dialog title="プロジェクトの付け替え" actions={<><Button variant="gray" onClick={() => setEditing(null)}>キャンセル</Button><Button onClick={() => { setConfirm(editing); setEditing(null); }} disabled={!editing.toUserId}>付け替える</Button></>}>
          <p className="mt-0">{confirmText.transfer(editing.u)}</p>
          <label className="block"><span className="mb-1 block font-bold">付け替え先<Req /></span>
            <select name="transferTo" className="w-full" value={editing.toUserId ?? ''} onChange={(e) => setEditing({ ...editing, toUserId: Number(e.target.value) || undefined })}>
              <option value="">選んでください</option>
              {targets.map((u) => <option key={u.id} value={u.id}>{who(u)}</option>)}
            </select></label>
        </Dialog>
      )}
      {confirm && (
        <PasswordDialog onCancel={() => setConfirm(null)} onSubmit={(password) => send(confirm, password)}>
          <p className="mt-0">{confirmText[confirm.kind](confirm.u)}</p>
        </PasswordDialog>
      )}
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
