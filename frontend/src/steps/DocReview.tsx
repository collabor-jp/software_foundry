import { useCallback, useEffect, useState } from 'react';
import type { JobView, ProjectView, ProposalView, ReviewItemView, ReviewKind } from '../../../shared/types';
import { api } from '../api';
import { Foot, Button, Dialog, Stepper, useApp } from '../components/ui';
import { DocPane, EditButtons, type FixMode } from './FixPanel';

// 作った文書と計画を、全文と Markdown の表示で読み、「直接編集」「生成AIで編集」を押したときだけ直す（4. の要件定義書・設計書と 5. の実装計画で共通。FR-20。B-054・B-072）
// 4. は段階（要件定義書・データモデル設計書・テスト項目）ごとに、見出しのタブで切り替える（FR-52。B-184）
export function DocReview({ p, kind, reload, last }: { p: ProjectView; kind: ReviewKind; reload: () => Promise<void>; last: { label: string; onClick: () => void; disabled: boolean } }) {
  const { fail, run } = useApp();
  const [items, setItems] = useState<ReviewItemView[]>([]);
  // 4. はいまの段階を記録する（BR-06）。タブと 5. の実装計画の内容は画面だけの状態
  const [idx, setIdx] = useState(kind === 'specs' ? p.stage : 0);
  const [tab, setTab] = useState(0);
  const [mode, setMode] = useState<FixMode>(null);
  const editing = mode !== null;
  const [proposal, setProposal] = useState<ProposalView | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setItems(await api.get<ReviewItemView[]>(`/projects/${p.id}/reviews/${kind}`)); } catch (e) { fail(e); }
  }, [p.id, kind, fail]);
  useEffect(() => { void load(); }, [load]);
  const groupCount = kind === 'specs' ? new Set(items.map((x) => x.group)).size : items.length;
  const pos = Math.min(idx, Math.max(groupCount - 1, 0)); // 4. は段階、5. は内容の位置
  const tabs = kind === 'specs' ? items.filter((x) => x.group === pos) : [];
  const it = kind === 'specs' ? tabs[Math.min(tab, tabs.length - 1)] : items[pos];
  if (!it) return null;

  const after = async () => { await load(); await reload(); };
  async function move(to: number) {
    setIdx(to);
    setTab(0);
    if (kind !== 'specs' || p.readOnly) return;
    try { await api.put(`/projects/${p.id}/reviews/specs/current`, { index: to }); } catch (e) { fail(e); }
    await reload();
  }
  async function saveFull(full: string) {
    setBusy(true);
    try {
      await api.put(`/projects/${p.id}/reviews/${kind}/${it.idx}`, { full });
      setMode(null);
    } catch (e) { fail(e); }
    setBusy(false);
    await after();
  }
  async function askAi(ask: string) {
    setBusy(true);
    const r = await run(kind === 'specs' ? '修正内容の提案' : '実装計画の修正', () => api.post(`/projects/${p.id}/reviews/${kind}/${it.idx}/${kind === 'specs' ? 'proposals' : 'fixes'}`, { text: ask }));
    setBusy(false);
    if (r && kind === 'specs') setProposal(((r as JobView).result?.proposal as ProposalView) ?? null);
    else if (r) setMode(null);
    await after();
  }
  async function apply() {
    if (!proposal) return;
    setBusy(true);
    try {
      await api.post(`/projects/${p.id}/reviews/specs/${it.idx}/proposals/${proposal.id}/apply`);
      setProposal(null);
      setMode(null);
    } catch (e) { fail(e); }
    setBusy(false);
    await after();
  }

  const isLast = pos === groupCount - 1;
  return (
    <div className="flex flex-1 flex-col rounded-xl border border-line p-5" data-testid={`review-${kind}`}>
      {kind === 'plan' && <div className="mb-3"><Stepper small names={items.map((i) => i.title)} current={pos} done={(i) => i < pos} /></div>}
      <div className="mb-3 flex items-center justify-between">
        <h3 className="m-0 text-[17px]">{kind === 'specs' ? p.stageNames[pos + 2] : it.title}</h3>
        <span className="text-sub">{pos + 1} / {groupCount}</span>
      </div>
      {kind === 'specs' && (
        <div className="mb-3 flex flex-wrap border-b border-line" role="tablist" aria-label="見出し" data-testid="doc-tabs">
          {tabs.map((x, t) => {
            const sel = x.id === it.id;
            return (
              <button key={x.id} type="button" role="tab" aria-selected={sel} disabled={editing} onClick={() => setTab(t)}
                className={`cursor-pointer border-0 border-b-[3px] bg-transparent px-3 py-1.5 text-[13px] font-bold disabled:cursor-default ${sel ? 'border-primary text-green' : 'border-transparent text-sub'}`}>{x.title}</button>
            );
          })}
        </div>
      )}
      <DocPane key={`${it.id}-${mode}`} full={it.full} mode={mode} fullLabel="全文" busy={busy} onSave={saveFull} onAsk={askAi} onCancel={() => setMode(null)}
        askLabel={kind === 'specs' ? '業務に合わないところ' : '実装計画で直したいこと'} askRows={kind === 'specs' ? 2 : 3}
        askPlaceholder={kind === 'specs' ? '業務に合わないところを書きます' : '実装計画で直したいことを書きます'} askButton={kind === 'specs' ? '修正内容を提案' : '計画の修正'} />
      <Foot left={!editing && <EditButtons onPick={setMode} disabled={p.readOnly} />}>
        <Button nav variant="gray" disabled={pos === 0 || editing} onClick={() => move(pos - 1)}>前へ</Button>
        {isLast ? <Button nav onClick={last.onClick} disabled={last.disabled || editing}>{last.label}</Button>
          : <Button nav onClick={() => move(pos + 1)} disabled={editing}>次へ</Button>}
      </Foot>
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
