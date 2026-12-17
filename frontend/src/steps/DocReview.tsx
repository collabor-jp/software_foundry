import { useCallback, useEffect, useState } from 'react';
import type { JobView, ProjectView, ProposalView, ReviewItemView, ReviewKind } from '../../../shared/types';
import { api } from '../api';
import { Button, Check, Dialog, Stepper, Tabs, useApp } from '../components/ui';

// 作った文書と計画を、全文・サマリのタブで見て、直接か生成 AI に頼んで直す（4. の 4 つの内容と 5. の実装計画で共通。FR-20）
export function DocReview({ p, kind, reload, last }: { p: ProjectView; kind: ReviewKind; reload: () => Promise<void>; last: { label: string; onClick: () => void; disabled: boolean } }) {
  const { fail, run, notify } = useApp();
  const [items, setItems] = useState<ReviewItemView[]>([]);
  const [idx, setIdx] = useState(0);
  const [view, setView] = useState<'full' | 'summary'>('summary');
  const [how, setHow] = useState<'direct' | 'ai'>('direct');
  const [full, setFull] = useState('');
  const [ask, setAsk] = useState('');
  const [proposal, setProposal] = useState<ProposalView | null>(null);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);

  const load = useCallback(async () => {
    try {
      const list = await api.get<ReviewItemView[]>(`/projects/${p.id}/reviews/${kind}`);
      setItems(list);
      return list;
    } catch (e) {
      fail(e);
      return [];
    }
  }, [p.id, kind, fail]);
  useEffect(() => {
    void load().then((list) => {
      const first = list.findIndex((i) => !i.checked);
      setIdx(first < 0 ? Math.max(list.length - 1, 0) : first);
    });
  }, [load]);
  const it = items[idx];
  useEffect(() => { setFull(it?.full ?? ''); setTried(false); }, [it?.full, it?.id]);
  if (!it) return null;

  const after = async () => { await load(); await reload(); };
  async function check(v: boolean) {
    try { await api.put(`/projects/${p.id}/reviews/${kind}/${idx}/check`, { checked: v }); } catch (e) { fail(e); }
    await after();
  }
  async function saveFull() {
    setTried(true);
    if (!full.trim()) return;
    setBusy(true);
    try {
      await api.put(`/projects/${p.id}/reviews/${kind}/${idx}`, { full });
      notify('success', `${it.title}を保存しました`);
    } catch (e) { fail(e); }
    setBusy(false);
    await after();
  }
  async function askAi() {
    setBusy(true);
    const r = await run(kind === 'specs' ? 'AI が修正内容を考えています' : 'AI が実装計画を直しています', () => api.post(`/projects/${p.id}/reviews/${kind}/${idx}/${kind === 'specs' ? 'proposals' : 'fixes'}`, { text: ask.trim() }));
    setBusy(false);
    if (r && kind === 'specs') setProposal(((r as JobView).result?.proposal as ProposalView) ?? null);
    else if (r) { setAsk(''); notify('success', '実装計画を直しました'); }
    await after();
  }
  async function apply() {
    if (!proposal) return;
    setBusy(true);
    try {
      await api.post(`/projects/${p.id}/reviews/specs/${idx}/proposals/${proposal.id}/apply`);
      setProposal(null);
      setAsk('');
      notify('success', `${it.title}に反映しました`);
    } catch (e) { fail(e); }
    setBusy(false);
    await after();
  }

  const isLast = idx === items.length - 1;
  return (
    <div className="rounded-xl border border-line p-5" data-testid={`review-${kind}`}>
      {kind === 'plan' && <div className="mb-3"><Stepper small names={items.map((i) => i.title)} current={idx} done={(i) => items[i].checked} /></div>}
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
      <Tabs label="直し方" value={how} onChange={setHow} tabs={[{ key: 'direct', label: '直接内容を修正' }, { key: 'ai', label: '生成 AI に依頼' }]} />
      <div className="mt-3">
        {how === 'direct' ? (
          <div>
            <textarea rows={6} value={full} onChange={(e) => setFull(e.target.value)} disabled={it.locked} aria-label="全文" aria-invalid={tried && !full.trim()} />
            {tried && !full.trim() && <span className="text-[13px] text-error">全文を空にはできません</span>}
            <div className="mt-2 flex justify-end"><Button variant="secondary" disabled={it.locked || busy || full === it.full} onClick={saveFull}>保存する</Button></div>
          </div>
        ) : (
          <div>
            <textarea rows={kind === 'specs' ? 2 : 3} value={ask} onChange={(e) => setAsk(e.target.value)} disabled={it.locked} aria-label={kind === 'specs' ? '業務に合わないところ' : '実装計画で直したいこと'}
              placeholder={kind === 'specs' ? '業務に合わないところを書きます' : '実装計画で直したいことを書きます'} />
            <div className="mt-2 flex justify-end"><Button ai variant="secondary" disabled={it.locked || busy || !ask.trim()} onClick={askAi}>{kind === 'specs' ? '修正内容を提案' : '計画の修正'}</Button></div>
          </div>
        )}
        {it.locked && <p className="mb-0 mt-1 text-[12px] text-sub">直すときは「内容を確認」の ✓ を外します。</p>}
      </div>
      <div className="mt-4 flex items-center justify-between border-t border-line pt-4">
        <Check label="内容を確認" checked={it.checked} onChange={check} disabled={p.readOnly} />
        <div className="flex gap-2">
          <Button variant="gray" disabled={idx === 0} onClick={() => setIdx(idx - 1)}>前へ</Button>
          {isLast ? <Button onClick={last.onClick} disabled={last.disabled}>{last.label}</Button>
            : <Button onClick={() => setIdx(idx + 1)} disabled={!it.checked}>次へ</Button>}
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
          <p className="mb-0 text-[13px] text-warn-text">反映すると、この内容の「確かめた」の ✓ は外れます。</p>
        </Dialog>
      )}
    </div>
  );
}
