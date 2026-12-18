import { useState } from 'react';
import { api } from '../api';
import { Button, Check, Req, useApp } from '../components/ui';
import type { StepProps } from '../projects/ProjectFrame';

const NAME_RE = /^[a-z][a-z0-9-]{2,29}$/; // BR-34（判定はバックエンド。ここは入力の形だけ）

// SC-10 段階「リリース」。作ったアプリをデプロイし、公開した URL を開いて確かめてからリリースする（B-039）
export function ReleaseStage({ p, reload }: StepProps) {
  const { run, fail } = useApp();
  const rel = p.currentRelease;
  const pub = p.publish;
  const [name, setName] = useState(pub.publicName);
  const [path, setPath] = useState(pub.locked ? pub.paths[0] : ''); // 空は既定の /factory/apps/{名前}
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const off = pub.locked || !!rel || p.readOnly;
  const nameErr = NAME_RE.test(name.trim()) ? '' : '英小文字で始まる 3〜30 文字の英小文字・数字・- にしてください';
  const choices = pub.locked ? [{ value: pub.paths[0], label: `${pub.paths[0]}/` }]
    : [{ value: '', label: `${pub.appsBase}${name.trim() || '（公開する URL の名前）'}/` }, ...pub.paths.map((x) => ({ value: x, label: `${x}/（管理者が登録したパス）` }))];

  async function deploy() {
    setTried(true);
    if (nameErr) return;
    setBusy(true);
    await run('アプリのデプロイ', () => api.post(`/projects/${p.id}/releases`, { publicName: name.trim(), publicPath: path }));
    setBusy(false);
    await reload();
  }
  async function open() {
    if (!rel?.url) return;
    const w = window.open('', '_blank');
    try {
      await api.post(`/projects/${p.id}/releases/${rel.id}/opened`);
    } catch (e) {
      w?.close();
      fail(e);
      return;
    }
    if (w) { w.opener = null; w.location.href = rel.url; }
    await reload();
  }
  async function check(body: { checked?: boolean; acceptanceAck?: boolean }) {
    if (!rel) return;
    try { await api.put(`/projects/${p.id}/releases/${rel.id}/check`, body); } catch (e) { fail(e); }
    await reload();
  }

  return (
    <div>
      {p.failingAcceptance > 0 && (
        <div className="mb-4 rounded-xl border-2 border-warn bg-[#FFF8F0] p-4" data-testid="failing-acceptance">
          <div className="font-bold text-warn-text">! 通らない受け入れ条件が {p.failingAcceptance} 件あります。業務担当者が確かめてからリリースします。</div>
          <ul className="mb-2 mt-1">{(rel?.failingAcceptance ?? []).map((f) => <li key={f.id}><b>{f.code}</b> {f.text}</li>)}</ul>
          {rel && <Check label="通らない受け入れ条件を確かめた" checked={rel.acceptanceAck} onChange={(v) => check({ acceptanceAck: v })} disabled={p.readOnly} />}
        </div>
      )}
      <div className="mb-3 text-sub">版の番号 <b className="text-ink">{rel?.version ?? p.nextVersion}</b></div>
      <div className="flex gap-6">
        <div className="flex-1">
          <div className="grid grid-cols-2 gap-4">
            <label className="block">
              <span className="mb-1 block font-bold">公開する URL の名前<Req /></span>
              <input type="text" name="publicName" className="w-full" value={name} placeholder="例: bihin" onChange={(e) => setName(e.target.value)} disabled={off} aria-invalid={tried && !!nameErr} />
              {tried && nameErr && <span className="text-[13px] text-error">{nameErr}</span>}
            </label>
            <label className="block">
              <span className="mb-1 block font-bold">公開するパス<Req /></span>
              <select name="publicPath" className="w-full" value={path} onChange={(e) => setPath(e.target.value)} disabled={off}>
                {choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
            </label>
          </div>
          <p className="mb-0 mt-3 text-[13px] text-sub">社内のネットワークから誰でも開けます。デプロイすると、いま公開しているアプリがこの版に入れ替わります。</p>
          {pub.locked && <p className="mb-0 mt-1 text-[13px] text-sub">初めてデプロイした後は、公開する URL の名前と公開するパスは変えられません</p>}
        </div>
        <div className="w-64 pt-7">
          {!rel && <Button onClick={deploy} disabled={busy || p.readOnly} className="w-full">デプロイする</Button>}
        </div>
      </div>
      {rel?.url && (
        <div className="mt-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3 rounded-xl bg-[#F5F6F6] p-4">
            <span>URL: <b data-testid="public-url">{rel.url}</b></span>
            <Button variant="secondary" onClick={open} disabled={p.readOnly}>開く ↗</Button>
          </div>
          <Check label={rel.checkLabel} checked={rel.checked} onChange={(v) => check({ checked: v })} disabled={!rel.opened || p.readOnly} hint="開いてから付けられます" />
          {!rel.opened && <span className="text-[12px] text-sub">「開く ↗」で開いてから確かめます</span>}
        </div>
      )}
    </div>
  );
}
