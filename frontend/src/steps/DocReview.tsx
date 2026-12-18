import { useCallback, useEffect, useState } from 'react';
import type { JobView, ProjectView, ProposalView, ReviewItemView, ReviewKind } from '../../../shared/types';
import { api } from '../api';
import { Button, Dialog, Stepper, Tabs, useApp } from '../components/ui';
import { FixPanel } from './FixPanel';

// 作った文書と計画を、全文・サマリのタブで読み、「修正」を押したときだけ直す（4. の 4 つの内容と 5. の実装計画で共通。FR-20。B-054）
export function DocReview({ p, kind, reload, last }: { p: ProjectView; kind: ReviewKind; reload: () => Promise<void>; last: { label: string; onClick: () => void; disabled: boolean } }) {
  const { fail, run } = useApp();
  const [items, setItems] = useState<ReviewItemView[]>([]);
  // 4. はいまの内容を段階として持つ（BR-06）。5. の実装計画は画面だけの状態
  const [idx, setIdx] = useState(kind === 'specs' ? p.stage : 0);
  const [view, setView] = useState<'full' | 'summary'>('summary');
  const [editing, setEditing] = useState(false);
  const [proposal, setProposal] = useState<ProposalView | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setItems(await api.get<ReviewItemView[]>(`/projects/${p.id}/reviews/${kind}`)); } catch (e) { fail(e); }
  }, [p.id, kind, fail]);
  useEffect(() => { void load(); }, [load]);
  const it = items[idx];
  if (!it) return null;

  const after = async () => { await load(); await reload(); };
  async function move(to: number) {
    setIdx(to);
    if (kind !== 'specs' || p.readOnly) return;
    try { await api.put(`/projects/${p.id}/reviews/specs/current`, { index: to }); } catch (e) { fail(e); }
    await reload();
  }
  async function saveFull(full: string) {
    setBusy(true);
    try {
      await api.put(`/projects/${p.id}/reviews/${kind}/${idx}`, { full });
      setEditing(false);
    } catch (e) { fail(e); }
    setBusy(false);
    await after();
  }
  async function askAi(ask: string) {
    setBusy(true);
    const r = await run(kind === 'specs' ? '修正内容の提案' : '実装計画の修正', () => api.post(`/projects/${p.id}/reviews/${kind}/${idx}/${kind === 'specs' ? 'proposals' : 'fixes'}`, { text: ask }));
    setBusy(false);
    if (r && kind === 'specs') setProposal(((r as JobView).result?.proposal as ProposalView) ?? null);
    else if (r) setEditing(false);
    await after();
  }
  async function apply() {
    if (!proposal) return;
    setBusy(true);
    try {
      await api.post(`/projects/${p.id}/reviews/specs/${idx}/proposals/${proposal.id}/apply`);
      setProposal(null);
      setEditing(false);
    } catch (e) { fail(e); }
    setBusy(false);
    await after();
  }

  const isLast = idx === items.length - 1;
  return (
    <div className="rounded-xl border border-line p-5" data-testid={`review-${kind}`}>
      {kind === 'plan' && <div className="mb-3"><Stepper small names={items.map((i) => i.title)} current={idx} done={(i) => i < idx} /></div>}
      <div className="mb-2 flex items-center justify-between">
        <h3 className="m-0 text-[17px]">{it.title}</h3>
        <span className="text-sub">{idx + 1} / {items.length}</span>
      </div>
      <Tabs label="表示" value={view} onChange={setView} tabs={[{ key: 'full', label: '全文' }, { key: 'summary', label: 'サマリ' }]} />
      <div className="my-3 max-h-[260px] overflow-auto rounded-lg bg-bg p-4" data-testid="doc-body">
        {view === 'summary' ? (
          <>
            <p className="mt-0">{it.summary}</p>
            <ul className="mb-0">{it.points.map((pt) => <li key={pt}>{pt}</li>)}</ul>
          </>
        ) : <div className="whitespace-pre-wrap">{it.full}</div>}
      </div>
      {editing && (
        <FixPanel key={it.id} original={it.full} fullLabel="全文" busy={busy} onSave={saveFull} onAsk={askAi} onCancel={() => setEditing(false)}
          askLabel={kind === 'specs' ? '業務に合わないところ' : '実装計画で直したいこと'} askRows={kind === 'specs' ? 2 : 3}
          askPlaceholder={kind === 'specs' ? '業務に合わないところを書きます' : '実装計画で直したいことを書きます'} askButton={kind === 'specs' ? '修正内容を提案' : '計画の修正'} />
      )}
      <div className="mt-4 flex items-center justify-between border-t border-line pt-4">
        <div>{!editing && <Button variant="secondary" onClick={() => setEditing(true)} disabled={p.readOnly}>修正</Button>}</div>
        <div className="flex gap-2">
          <Button variant="gray" disabled={idx === 0 || editing} onClick={() => move(idx - 1)}>前へ</Button>
          {isLast ? <Button onClick={last.onClick} disabled={last.disabled || editing}>{last.label}</Button>
            : <Button onClick={() => move(idx + 1)} disabled={editing}>次へ</Button>}
        </div>
      </div>
      {proposal && (
        <Dialog title="修正内容の提案" width={760} actions={<><Button variant="gray" onClick={() => setProposal(null)}>反映しない</Button><Button onClick={apply} disabled={busy}>OK。反映する</Button></>}>
          <p className="mt-0 text-sub">依頼: {proposal.ask}</p>
          {proposal.changes.map((c, i) => (
            <div key={i} className="mb-3">
              <div className="mb-1 font-bold">{c.where}</div>
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-lg border border-line p-3"><div className="mb-1 text-[12px] font-bold text-sub">Before</div><div className="whitespace-pre-wrap">{c.before}</div></div>
                <div className="rounded-lg border border-primary p-3"><div className="mb-1 text-[12px] font-bold text-green">After</div><div className="whitespace-pre-wrap">{c.after}</div></div>
              </div>
            </div>
          ))}
        </Dialog>
      )}
    </div>
  );
}
