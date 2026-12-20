import { useState } from 'react';
import { api } from '../api';
import { Button, Check, Dialog, useApp } from '../components/ui';
import type { StepProps } from '../projects/ProjectFrame';
import { TraceTable } from './ReviewTest';

const nums = (v: string | null) => /^v(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/.exec(v ?? '')?.slice(1).map(Number);
function versionAbove(v: string, last: string | null): boolean {
  const a = nums(v);
  const b = nums(last);
  if (!a) return false;
  return !b || (a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) > 0;
}

// SC-10 段階「リリース」。作ったアプリをデプロイし、公開した URL を開いて確かめてからリリースする（B-039）
export function ReleaseStage({ p, reload }: StepProps) {
  const { run, fail } = useApp();
  const rel = p.currentRelease;
  const [busy, setBusy] = useState(false);
  const [skipping, setSkipping] = useState(false);
  const [tracing, setTracing] = useState(false); // FR-123 トレーサビリティ（B-103）
  // 6. のデプロイする前だけ、版の番号を直せ、スキップできる
  const canPick = p.step === 6 && !rel && !p.readOnly;
  // BR-16 6. は、デプロイする前に版の番号を直せる。前にリリースした版より大きい vX.Y.Z（判定はバックエンド。B-093）
  const [version, setVersion] = useState(p.nextVersion);
  const vNorm = version.trim().startsWith('v') ? version.trim() : `v${version.trim()}`;
  const versionError = canPick && !versionAbove(vNorm, p.releasedVersion) ? `vX.Y.Z の形で、前の版（${p.releasedVersion}）より大きい番号にしてください` : '';

  async function deploy() {
    setBusy(true);
    await run('アプリのデプロイ', () => api.post(`/projects/${p.id}/releases`, canPick ? { version: vNorm } : {})); // BR-34 公開する URL はファクトリーが決める（B-097）
    setBusy(false);
    await reload();
  }
  // BR-40 6. のデプロイする前だけ、リリースをスキップして、いまの修正を次のリリースでまとめて出す（B-094）
  async function skip() {
    setSkipping(false);
    try { await api.post(`/projects/${p.id}/releases/skip`); } catch (e) { fail(e); }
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
      {p.reviewSkipped && <div className="mb-3 text-[13px] font-bold text-warn-text" data-testid="review-skipped">この版はレビューを省いています（6. のレビューをスキップしました）</div>}
      {p.reviewLeft.length > 0 && (
        <div className="mb-3 text-[13px] text-warn-text" data-testid="review-left">
          <b>残したままのレビューの指摘が {p.reviewLeft.length} 件あります</b>
          <ul className="my-1">{p.reviewLeft.map((f) => <li key={f.id}><b>{f.code}</b> {f.text}</li>)}</ul>
        </div>
      )}
      {p.failingAcceptance > 0 && (
        <div className="mb-4 rounded-xl border-2 border-warn bg-[#FFF8F0] p-4" data-testid="failing-acceptance">
          <div className="font-bold text-warn-text">! 通らない受け入れ条件が {p.failingAcceptance} 件あります。業務担当者が確かめてからリリースします。</div>
          <ul className="mb-2 mt-1">{(rel?.failingAcceptance ?? []).map((f) => <li key={f.id}><b>{f.code}</b> {f.text}</li>)}</ul>
          {rel && <Check label="通らない受け入れ条件を確かめた" checked={rel.acceptanceAck} onChange={(v) => check({ acceptanceAck: v })} disabled={p.readOnly} />}
        </div>
      )}
      <div className="mb-2 flex justify-end"><Button variant="secondary" onClick={() => setTracing(true)}>トレーサビリティを見る</Button></div>
      {tracing && (
        <Dialog title="トレーサビリティ" width={860} actions={<Button variant="secondary" onClick={() => setTracing(false)}>閉じる</Button>}>
          <TraceTable projectId={p.id} />
        </Dialog>
      )}
      {canPick ? (
        <label className="mb-3 block text-sub">版の番号 <input type="text" name="version" className="ml-1 w-32" value={version} onChange={(e) => setVersion(e.target.value)} aria-invalid={!!versionError} />
          {versionError && <span className="ml-2 text-[13px] text-error">{versionError}</span>}</label>
      ) : <div className="mb-3 text-sub">版の番号 <b className="text-ink">{rel?.version ?? p.nextVersion}</b></div>}
      <div className="flex gap-6">
        <div className="flex-1">
          {/* FR-81 公開する URL はファクトリーが決め、入力欄は置かない（BR-34。B-097） */}
          <div className="text-sub">公開する URL <b className="text-ink" data-testid="publish-url">{p.publishUrl}</b></div>
          <p className="mb-0 mt-3 text-[13px] text-sub">社内のネットワークから誰でも開けます。デプロイすると、いま公開しているアプリがこの版に入れ替わります。</p>
        </div>
        <div className="flex items-start gap-2">
          {canPick && <Button variant="secondary" onClick={() => setSkipping(true)} disabled={busy}>スキップ（次の修正に取り組む）</Button>}
          {!rel && <Button onClick={deploy} disabled={busy || p.readOnly || !!versionError} className="w-40">デプロイする</Button>}
        </div>
      </div>
      {skipping && (
        <Dialog title="リリースのスキップ" actions={<><Button variant="secondary" onClick={() => setSkipping(false)}>やめる</Button><Button onClick={skip}>スキップする</Button></>}>
          <p className="my-0">この修正はリリースせず、次のリリースでまとめて出します。次のリリースの前に、レビューとテストをもう一度します。</p>
        </Dialog>
      )}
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
