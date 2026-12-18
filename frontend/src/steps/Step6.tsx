import { useCallback, useEffect, useState } from 'react';
import type { BacklogView } from '../../../shared/types';
import { api } from '../api';
import { Button, Check, Dialog, Req, Tabs, useApp } from '../components/ui';
import type { StepProps } from '../projects/ProjectFrame';
import { notifyBuilt, openPreview } from './Step5';

// SC-11 6. アプリ改善
export function Step6({ p, reload }: StepProps) {
  const { fail, run, notify } = useApp();
  const [bl, setBl] = useState<BacklogView | null>(null);
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const imp = p.currentImprovement;
  const load = useCallback(async () => { try { setBl(await api.get<BacklogView>(`/projects/${p.id}/backlog`)); } catch (e) { fail(e); } }, [p.id, fail]);
  useEffect(() => { void load(); }, [load, p]);

  async function add() {
    setBusy(true);
    try {
      const v = await api.post<BacklogView>(`/projects/${p.id}/backlog`, { text: text.trim() });
      notify('success', `バックログに ${v.items[v.items.length - 1]?.no} を足しました`);
      setAdding(false);
      setText('');
      setBl(v);
      await reload();
    } catch (e) { fail(e); }
    setBusy(false);
  }
  async function pick(no: string) {
    setBusy(true);
    await run('AI が計画を立てています', () => api.post(`/projects/${p.id}/improvements`, { backlogNo: no }));
    setBusy(false);
    await reload();
  }

  if (!bl) return null;
  if (p.stage === 1 && imp) return <PlanStage p={p} reload={reload} />;
  if (p.stage === 2 && imp) return <BuiltStage p={p} reload={reload} />;
  return (
    <div>
      {bl.pending.length > 0 && <div className="mb-3 rounded-lg bg-row-selected px-4 py-2 text-[13px]" data-testid="pending">まだリリースしていない修正: {bl.pending.map((i) => `${i.backlogNo} ${i.text}`).join('・')}</div>}
      <div className="mb-2 flex items-center justify-between">
        <h3 className="m-0 text-[15px]">バックログ</h3>
        <Button variant="secondary" onClick={() => setAdding(true)} disabled={p.readOnly}>＋ バックログの追加</Button>
      </div>
      <table data-testid="backlog">
        <thead><tr><th className="w-24">B 番号</th><th>項目</th><th className="w-36" /></tr></thead>
        <tbody>
          {bl.items.length === 0 && <tr><td colSpan={3} className="text-faint">バックログはありません。「＋ バックログの追加」で足します。</td></tr>}
          {bl.items.map((b) => (
            <tr key={b.no}>
              <td className="font-bold">{b.no}</td><td>{b.text}</td>
              <td className="text-right"><Button variant="secondary" ai className="h-8 px-3 text-[13px]" disabled={busy || p.readOnly} onClick={() => pick(b.no)}>これに取り組む</Button></td>
            </tr>
          ))}
        </tbody>
      </table>
      {adding && (
        <Dialog title="バックログの追加" actions={<><Button variant="gray" onClick={() => setAdding(false)}>やめる</Button><Button onClick={add} disabled={busy || !text.trim() || text.length > 1000}>追加する</Button></>}>
          <label className="block">
            <span className="mb-1 block font-bold">新しい要望<Req /></span>
            <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} aria-invalid={text.length > 1000} />
            {text.length > 1000 && <span className="text-[13px] text-error">1,000 文字までにしてください</span>}
          </label>
        </Dialog>
      )}
    </div>
  );
}

function PlanStage({ p, reload }: StepProps) {
  const { fail, run, notify } = useApp();
  const imp = p.currentImprovement;
  const [view, setView] = useState<'full' | 'summary'>('summary');
  const [how, setHow] = useState<'direct' | 'ai'>('direct');
  const [full, setFull] = useState(imp?.planFull ?? '');
  const [ask, setAsk] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { setFull(imp?.planFull ?? ''); }, [imp?.planFull]);
  if (!imp) return null;
  const lines = imp.planFull.split('\n');

  async function save() {
    setBusy(true);
    try { await api.put(`/projects/${p.id}/improvements/${imp?.id}/plan`, { full }); notify('success', '計画を保存しました'); } catch (e) { fail(e); }
    setBusy(false);
    await reload();
  }
  async function fix() {
    setBusy(true);
    const r = await run('AI が計画を直しています', () => api.post(`/projects/${p.id}/improvements/${imp?.id}/plan/fixes`, { text: ask.trim() }));
    setBusy(false);
    if (r) { setAsk(''); notify('success', '計画を直しました'); }
    await reload();
  }
  async function approve() {
    setBusy(true);
    const r = await run('AI が改善を作っています', () => api.post(`/projects/${p.id}/improvements/${imp?.id}/approve`));
    setBusy(false);
    notifyBuilt(notify, r, `${imp?.backlogNo} を作りました。プレビューで確かめてください`);
    await reload();
  }

  return (
    <div className="rounded-xl border border-line p-5">
      <h3 className="mb-2 mt-0 text-[17px]">{imp.backlogNo} の計画</h3>
      <p className="mt-0 text-sub">{imp.text}</p>
      <Tabs label="表示" value={view} onChange={setView} tabs={[{ key: 'full', label: '全文' }, { key: 'summary', label: 'サマリ' }]} />
      <div className="my-3 rounded-lg bg-bg p-4" data-testid="plan-body">
        {view === 'summary' ? <ul className="m-0">{lines.slice(1).map((l) => <li key={l}>{l.replace(/^\d+\.\s*/, '')}</li>)}</ul> : <div className="whitespace-pre-wrap">{imp.planFull}</div>}
      </div>
      <Tabs label="直し方" value={how} onChange={setHow} tabs={[{ key: 'direct', label: '直接内容を修正' }, { key: 'ai', label: '生成 AI に依頼' }]} />
      <div className="mt-3">
        {how === 'direct' ? (
          <><textarea rows={6} value={full} onChange={(e) => setFull(e.target.value)} aria-label="計画の全文" aria-invalid={!full.trim()} />
            {!full.trim() && <span className="text-[13px] text-error">全文を空にはできません</span>}
            <div className="mt-2 flex justify-end"><Button variant="secondary" onClick={save} disabled={busy || !full.trim() || full === imp.planFull}>保存する</Button></div></>
        ) : (
          <><textarea rows={3} value={ask} onChange={(e) => setAsk(e.target.value)} aria-label="計画で直したいこと" />
            <div className="mt-2 flex justify-end"><Button ai variant="secondary" onClick={fix} disabled={busy || !ask.trim()}>計画の修正</Button></div></>
        )}
      </div>
      <div className="mt-4 flex items-center justify-between border-t border-line pt-4">
        <span className="text-[13px] text-sub">計画を {imp.planFixes} 回直しました（履歴に残っています）</span>
        <Button ai onClick={approve} disabled={busy || p.readOnly}>この計画で進める</Button>
      </div>
    </div>
  );
}

function BuiltStage({ p, reload }: StepProps) {
  const { fail, notify, run } = useApp();
  const imp = p.currentImprovement;
  const [next, setNext] = useState<'review' | 'another' | null>(null);
  const [busy, setBusy] = useState(false);
  if (!imp) return null;

  async function check(v: boolean) {
    try { await api.put(`/projects/${p.id}/improvements/${imp?.id}/check`, { checked: v }); } catch (e) { fail(e); }
    if (!v) setNext(null);
    await reload();
  }
  async function go() {
    setBusy(true);
    try {
      await api.post(`/projects/${p.id}/improvements/${imp?.id}/next`, { next });
      if (next === 'another') notify('success', `${imp?.backlogNo} をリリース待ちに入れました。次の 1 件を選びます`);
    } catch (e) { fail(e); }
    setBusy(false);
    await reload();
  }

  const option = (key: 'review' | 'another', label: string, note: string) => (
    <label className={`flex items-start gap-2 rounded-xl border p-3 ${next === key ? 'border-primary bg-selected' : 'border-line'} ${imp.canChooseNext ? 'cursor-pointer' : 'opacity-40'}`}>
      <input type="radio" name="next" className="mt-1 accent-primary" checked={next === key} disabled={!imp.canChooseNext || p.readOnly} onChange={() => setNext(key)} />
      <span><b>{label}</b><br /><span className="text-[13px] text-sub">{note}</span></span>
    </label>
  );
  return (
    <div className="rounded-xl border border-line p-5">
      <h3 className="mb-3 mt-0 text-[17px]">{imp.backlogNo} {imp.text}</h3>
      <div className="mb-4 flex items-center gap-4">
        <Button variant="secondary" disabled={p.readOnly} onClick={() => openPreview(p, run, reload)}>プレビューを開く ↗</Button>
        <Check label={<>プレビューで動きを確かめた<Req /></>} checked={imp.checked} onChange={check} disabled={!p.previewOpened || p.readOnly} />
      </div>
      <div className="mb-2 font-bold">次に進む段階<Req /></div>
      <div className="grid grid-cols-2 gap-3">
        {option('review', 'レビューとテストへ進む', '選んだテストとレビューをしてから、リリースします')}
        {option('another', '次の修正に取り組む', 'まだリリースせず、バックログから次の 1 件を選びます。いくつかの修正をまとめてリリースするとき')}
      </div>
      <div className="mt-4 flex justify-end"><Button onClick={go} disabled={!next || !imp.checked || busy || p.readOnly}>選んだ段階へ進む</Button></div>
    </div>
  );
}
