import { useCallback, useEffect, useState } from 'react';
import type { AiProvider, AiSource, ProjectAiSettingInput, ProjectAiSettingView, ProjectView } from '../../../shared/types';
import { api, ApiError } from '../api';
import { MODELS } from '../admin/Admin';
import { Button, Card, PasswordDialog, Req, useApp } from '../components/ui';
import { dateTime } from '../format';

const PROVIDER: Record<AiProvider, string> = { foundry: 'Microsoft Foundry（Azure 上の Claude）', anthropic: 'Anthropic（Claude）' };

// SC-03 の段階「生成 AI の接続」と SC-17 で共通の「生成 AI の接続のカード」（BR-38・FR-115。B-076）
export function AiConnection({ p, onSaved }: { p: ProjectView; onSaved: () => Promise<void> }) {
  const { fail } = useApp();
  const [s, setS] = useState<ProjectAiSettingView | null>(null);
  const load = useCallback(() => api.get<ProjectAiSettingView>(`/projects/${p.id}/ai-setting`).then(setS, fail), [p.id, fail]);
  useEffect(() => { void load(); }, [load]);
  if (!s) return null;
  return <ConnCard key={`${s.source}-${s.verifiedAt}`} p={p} s={s} onSaved={async () => { await load(); await onSaved(); }} />;
}

function ConnCard({ p, s, onSaved }: { p: ProjectView; s: ProjectAiSettingView; onSaved: () => Promise<void> }) {
  const { fail, run } = useApp();
  const [source, setSource] = useState<AiSource>(s.source ?? 'factory');
  const [f, setF] = useState({ provider: s.provider ?? 'anthropic' as AiProvider, endpoint: s.endpoint ?? '', model: s.model ?? MODELS[0], apiKey: '' });
  const [tried, setTried] = useState(false);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const own = source === 'own';
  const errs: Record<string, string> = !own ? {} : {
    endpoint: f.provider === 'foundry' && !/^https:\/\//.test(f.endpoint) ? 'https:// で始まる URL を入れてください' : '',
    model: f.model.trim() ? '' : 'モデル（デプロイ名）を入れてください',
    apiKey: (s.source === 'own' && s.hasKey) || f.apiKey ? '' : 'API キーを入れてください',
  };
  const ok = Object.values(errs).every((e) => !e);
  const busy = p.readOnly || !!p.runningJobId;

  async function send(password: string) {
    const body: ProjectAiSettingInput = own ? { source, ...f, endpoint: f.provider === 'foundry' ? f.endpoint : undefined, apiKey: f.apiKey || undefined, password } : { source, password };
    let err: unknown = null;
    await run('接続の確認', async () => { try { await api.put(`/projects/${p.id}/ai-setting`, body); } catch (e) { err = e; } }, { modal: true });
    if (err instanceof ApiError && err.field === 'password') throw err; // BR-33 ダイアログを閉じずに MSG-E48
    setAsking(false);
    // 接続できない（MSG-E41・MSG-E43）はカードの状態に出し、ほかはフッターに出す
    if (err instanceof ApiError && err.status === 422) setError(err.message);
    else if (err) fail(err);
    else { setError(null); await onSaved(); }
  }

  const status = error ?? (s.verifiedAt ? `接続できました（${dateTime(s.verifiedAt)}）` : s.verifyError ? `接続できませんでした（${s.verifyError}）` : s.source ? '未確認' : '未設定');
  const input = (label: string, k: 'endpoint' | 'apiKey' | 'model', type = 'text', placeholder = '') => (
    <label className="mb-3 block">
      <span className="mb-1 block font-bold">{label}<Req /></span>
      <input type={type} aria-label={label} className="w-full" value={f[k]} placeholder={placeholder} autoComplete="off" disabled={busy}
        onChange={(e) => setF({ ...f, [k]: e.target.value })} aria-invalid={tried && !!errs[k]} />
      {tried && errs[k] && <span className="text-[13px] text-error">{errs[k]}</span>}
    </label>
  );
  return (
    <Card testId="ai-connection" className="max-w-[720px]">
      <h3 className="m-0 text-[16px]">生成 AI の接続</h3>
      <p className="mt-0 text-[13px] text-sub">このプロジェクトの AI の処理（内容のチェックから 6. まで）が使う生成 AI です</p>
      <div className="mb-3" role="radiogroup" aria-label="使う接続">
        <span className="mb-1 block font-bold">使う接続<Req /></span>
        <label className="flex cursor-pointer items-center gap-1.5"><input type="radio" name="ai-source" className="accent-primary" checked={!own} disabled={busy} onChange={() => setSource('factory')} />ファクトリーの設定を使う</label>
        <div className="mb-1 ml-6 text-[12px] text-sub">{s.factory ? `${PROVIDER[s.factory.provider]}・${s.factory.model}（${s.factory.verifiedAt ? '接続できています' : '管理者が、まだ接続を確かめていません'}）` : '管理者が、まだ設定していません'}</div>
        <label className="flex cursor-pointer items-center gap-1.5"><input type="radio" name="ai-source" className="accent-primary" checked={own} disabled={busy} onChange={() => setSource('own')} />このプロジェクトの接続を入れる</label>
      </div>
      {own && (
        <>
          <div className="mb-3">
            <span className="mb-1 block font-bold">生成 AI<Req /></span>
            <div className="flex gap-4">
              {(Object.keys(PROVIDER) as AiProvider[]).map((k) => (
                <label key={k} className="flex cursor-pointer items-center gap-1.5"><input type="radio" name="ai-provider" className="accent-primary" checked={f.provider === k} disabled={busy}
                  onChange={() => setF({ ...f, provider: k, model: k === 'anthropic' && !MODELS.includes(f.model) ? MODELS[0] : f.model })} />{PROVIDER[k]}</label>
              ))}
            </div>
          </div>
          {f.provider === 'foundry' && input('ベース URL', 'endpoint', 'text', 'https://（リソース名）.services.ai.azure.com/anthropic')}
          {input('API キー', 'apiKey', 'password', s.source === 'own' && s.hasKey ? '●●●●●●●●（保存済み）' : '')}
          {f.provider === 'foundry' ? input('モデル（デプロイ名）', 'model') : (
            <label className="mb-3 block">
              <span className="mb-1 block font-bold">モデル<Req /></span>
              <select aria-label="モデル" className="w-full" value={f.model} disabled={busy} onChange={(e) => setF({ ...f, model: e.target.value })}>
                {MODELS.map((m) => <option key={m}>{m}</option>)}
              </select>
            </label>
          )}
        </>
      )}
      <div className="flex items-center justify-between border-t border-[#EBECED] pt-3">
        <span className={`text-[13px] font-bold ${!error && s.verifiedAt ? 'text-green' : error || s.verifyError ? 'text-error' : 'text-sub'}`} data-testid="ai-connection-status">{status}</span>
        <Button disabled={busy || asking} onClick={() => { setTried(true); if (ok) setAsking(true); }}>接続を確かめて保存する</Button>
      </div>
      {asking && <PasswordDialog onCancel={() => setAsking(false)} onSubmit={send} />}
    </Card>
  );
}
