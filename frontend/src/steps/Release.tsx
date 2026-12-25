import { useState } from 'react';
import { api } from '../api';
import { Button, Check, Dialog, useApp } from '../components/ui';
import type { StepProps } from '../projects/ProjectFrame';
import { ReviewStatusTable, TraceTable } from './ReviewTest';

const nums = (v: string | null) => /^v(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/.exec(v ?? '')?.slice(1).map(Number);
function versionAbove(v: string, last: string | null): boolean {
  const a = nums(v);
  const b = nums(last);
  if (!a) return false;
  return !b || (a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) > 0;
}

// B-138 見るボタン。見るべきときは注意の色にして、押すように促す
function LookButton({ warn, onClick, children }: { warn: boolean; onClick: () => void; children: string }) {
  return (
    <button type="button" onClick={onClick} data-warn={warn || undefined}
      className={`inline-flex h-10 cursor-pointer items-center whitespace-nowrap rounded-full px-5 text-[14px] font-bold ${warn ? 'border-0 bg-warn text-white' : 'border border-primary bg-white text-green'}`}>
      {warn ? `! ${children}` : children}
    </button>
  );
}

// SC-10 段階「リリース」。作ったアプリをデプロイし、公開した URL を開いて確かめてからリリースする（B-039）
export function ReleaseStage({ p, reload }: StepProps) {
  const { run, fail } = useApp();
  const rel = p.currentRelease;
  const [busy, setBusy] = useState(false);
  const [skipping, setSkipping] = useState(false);
  const [tracing, setTracing] = useState(false); // FR-123 トレーサビリティ（B-103）
  const [reviewing, setReviewing] = useState(false); // B-138 レビュー状況
  // B-138 押したらすぐ ✓ を映し、保存の後は読み直した値に合わせる
  const [acks, setAcks] = useState({ reviewAck: p.reviewAck, testAck: p.testAck });
  const [ackOf, setAckOf] = useState(p);
  if (ackOf !== p) { setAckOf(p); setAcks({ reviewAck: p.reviewAck, testAck: p.testAck }); }
  // 6. のデプロイする前だけ、版の番号を直せ、スキップできる
  const canPick = p.step === 6 && !rel && !p.readOnly;
  // BR-16 6. は、デプロイする前に版の番号を直せる。前にリリースした版より大きい vX.Y.Z（判定はバックエンド。B-093）
  const [version, setVersion] = useState(p.nextVersion);
  const vNorm = version.trim().startsWith('v') ? version.trim() : `v${version.trim()}`;
  const versionError = canPick && !versionAbove(vNorm, p.releasedVersion) ? `vX.Y.Z の形で、前の版（${p.releasedVersion}）より大きい番号にしてください` : '';

  async function deploy() {
    setBusy(true);
    await run('アプリのデプロイ', () => api.post(`/projects/${p.id}/releases`, canPick ? { version: vNorm } : {})); // BR-34 公開する URL はソフトウェアファウンドリが決める（B-097）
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
  // BR-42 レビューとテストの状況を確かめた ✓（デプロイする前だけ。B-138）
  async function ack(body: { reviewAck?: boolean; testAck?: boolean }) {
    setAcks((a) => ({ ...a, ...body }));
    try { await api.put(`/projects/${p.id}/release-checks`, body); } catch (e) { fail(e); }
    await reload();
  }
  // 見るべきとき（レビューを省いた・指摘が残る・通らない受け入れ条件が残る）は「見る」ボタンを注意の色にする（B-138）
  const reviewWarn = p.reviewSkipped || p.reviewLeft.length > 0;
  const testWarn = p.failingAcceptance > 0;
  const reviewState = p.reviewSkipped ? 'この版はレビューを省いています（6. のレビューをスキップしました）'
    : p.reviewLeft.length > 0 ? `残したままのレビューの指摘が ${p.reviewLeft.length} 件あります` : 'すべての指摘を対処しました';
  const testState = testWarn ? `通らない受け入れ条件が ${p.failingAcceptance} 件あります` : 'すべての受け入れ条件が通りました';
  const acked = p.reviewAck && p.testAck;

  return (
    <div>
      {p.failingAcceptance > 0 && (
        <div className="mb-4 rounded-xl border-2 border-warn bg-[#FFF8F0] p-4" data-testid="failing-acceptance">
          <div className="font-bold text-warn-text">! 通らない受け入れ条件が {p.failingAcceptance} 件あります。業務担当者が確かめてからリリースします。</div>
          <ul className="mb-2 mt-1">{(rel?.failingAcceptance ?? []).map((f) => <li key={f.id}><b>{f.code}</b> {f.text}</li>)}</ul>
          {rel && <Check label="通らない受け入れ条件を確かめた" checked={rel.acceptanceAck} onChange={(v) => check({ acceptanceAck: v })} disabled={p.readOnly} />}
        </div>
      )}
      <h3 className="mb-2 mt-0 text-[15px]">レビューとテストの状況</h3>
      <table data-testid="release-status">
        <thead><tr><th className="w-24">項目</th><th>状況</th><th className="w-56">見る</th><th className="w-60">確かめた</th></tr></thead>
        <tbody>
          <tr data-row="review">
            <td className="font-bold">レビュー</td>
            <td className={reviewWarn ? 'font-bold text-warn-text' : ''} data-testid={p.reviewSkipped ? 'review-skipped' : p.reviewLeft.length ? 'review-left' : undefined}>{reviewState}</td>
            <td><LookButton warn={reviewWarn} onClick={() => setReviewing(true)}>レビュー状況を見る</LookButton></td>
            <td><Check label="レビューの状況を確かめた" checked={acks.reviewAck} onChange={(v) => ack({ reviewAck: v })} disabled={!!rel || p.readOnly} /></td>
          </tr>
          <tr data-row="test">
            <td className="font-bold">テスト</td>
            <td className={testWarn ? 'font-bold text-warn-text' : ''}>{testState}</td>
            <td><LookButton warn={testWarn} onClick={() => setTracing(true)}>トレーサビリティを見る</LookButton></td>
            <td><Check label="テストの状況を確かめた" checked={acks.testAck} onChange={(v) => ack({ testAck: v })} disabled={!!rel || p.readOnly} /></td>
          </tr>
        </tbody>
      </table>
      {tracing && (
        <Dialog title="トレーサビリティ" width={960} actions={<Button variant="secondary" onClick={() => setTracing(false)}>閉じる</Button>}>
          <TraceTable projectId={p.id} />
        </Dialog>
      )}
      {reviewing && (
        <Dialog title="レビュー状況" width={860} actions={<Button variant="secondary" onClick={() => setReviewing(false)}>閉じる</Button>}>
          <ReviewStatusTable p={p} />
        </Dialog>
      )}
      <h3 className="mb-2 mt-5 text-[15px]">デプロイの情報</h3>
      <table data-testid="deploy-info">
        <thead><tr><th className="w-40">項目</th><th>内容</th></tr></thead>
        <tbody>
          <tr>
            <td className="font-bold">版の番号</td>
            <td>{canPick ? (
              <label>
                <input type="text" name="version" aria-label="版の番号" className="w-32" value={version} onChange={(e) => setVersion(e.target.value)} aria-invalid={!!versionError} />
                {versionError && <span className="ml-2 text-[13px] text-error">{versionError}</span>}
              </label>
            ) : <b>{rel?.version ?? p.nextVersion}</b>}</td>
          </tr>
          {/* FR-81 公開する URL はソフトウェアファウンドリが決め、入力欄は置かない（BR-34。B-097） */}
          <tr><td className="font-bold">公開する URL</td><td><b data-testid="publish-url">{p.publishUrl}</b></td></tr>
          <tr><td className="font-bold">公開の範囲</td><td className="text-sub">社内のネットワークから誰でも開けます。デプロイすると、いま公開しているアプリがこの版に入れ替わります。</td></tr>
        </tbody>
      </table>
      {!rel && (
        <div className="mt-3 flex items-center justify-end gap-2">
          {!acked && <span className="text-[13px] text-sub">レビューとテストの状況を確かめて、2 つの ✓ を付けるとデプロイできます</span>}
          {canPick && <Button nav variant="secondary" onClick={() => setSkipping(true)} disabled={busy}>スキップ（次の修正に取り組む）</Button>}
          <Button onClick={deploy} disabled={busy || p.readOnly || !!versionError || !acked} className="w-40">デプロイする</Button>
        </div>
      )}
      {skipping && (
        <Dialog title="リリースのスキップ" actions={<><Button variant="secondary" onClick={() => setSkipping(false)}>やめる</Button><Button onClick={skip}>スキップする</Button></>}>
          <p className="my-0">この修正はリリースせず、次回のリリースでまとめて公開します。次回のリリースの前に、レビューとテストをもう一度行います。</p>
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
