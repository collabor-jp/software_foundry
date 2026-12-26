import { useCallback, useEffect, useState } from 'react';
import type { BacklogView, DesignSystem } from '../../../shared/types';
import { api } from '../api';
import { Foot, Button, Check, Dialog, Req, useApp } from '../components/ui';
import type { StepProps } from '../projects/ProjectFrame';
import { DocPane, EditButtons, type FixMode } from './FixPanel';
import { openPreview } from './Step5';
import { PrototypeFix, SYSTEMS } from './Step3';

// SC-11 6. アプリ改善
export function Step6({ p, reload }: StepProps) {
  const { fail, run } = useApp();
  const [bl, setBl] = useState<BacklogView | null>(null);
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false); // B-134 デザインシステムの選び直し
  const [ds, setDs] = useState<DesignSystem | null>(null);
  const imp = p.currentImprovement;
  const load = useCallback(async () => { try { setBl(await api.get<BacklogView>(`/projects/${p.id}/backlog`)); } catch (e) { fail(e); } }, [p.id, fail]);
  useEffect(() => { void load(); }, [load, p]);

  async function add() {
    setBusy(true);
    try {
      const v = await api.post<BacklogView>(`/projects/${p.id}/backlog`, { text: text.trim() });
      setAdding(false);
      setText('');
      setBl(v);
      await reload();
    } catch (e) { fail(e); }
    setBusy(false);
  }
  async function pick(no: string) {
    setBusy(true);
    try { await api.post(`/projects/${p.id}/improvements`, { backlogNo: no }); } catch (e) { fail(e); } // B-182 計画は段階「プロトタイプで確認」の「次へ」で立てる
    setBusy(false);
    await reload();
  }

  // FR-46 その他の修正: 選んだデザインシステムでアプリの見た目を直す項目をバックログに足し、それに取り組む（B-134）
  async function redesign() {
    if (!ds) return;
    setPicking(false);
    setBusy(true);
    try { await api.post(`/projects/${p.id}/improvements/design-system`, { designSystem: ds }); } catch (e) { fail(e); }
    setBusy(false);
    await reload();
  }
  const nowSys = SYSTEMS.find((x) => x.key === p.designSystem);

  if (!bl) return null;
  if (p.stage === 1 && imp) return <ProtoStage p={p} reload={reload} />; // B-182 段階「プロトタイプで確認」
  if (p.stage === 2 && imp) return <PlanStage p={p} reload={reload} />;
  if ((p.stage === 3 || p.stage === 4) && imp) return <BuiltStage p={p} reload={reload} />; // B-144 段階「動作確認」「修正」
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
      <h3 className="mb-2 mt-6 text-[15px]">その他の修正</h3>
      <table data-testid="other-fixes">
        <thead><tr><th className="w-24" /><th>項目</th><th className="w-36" /></tr></thead>
        <tbody>
          <tr>
            <td className="font-bold">—</td>
            <td><b>デザインシステムを選び直す</b><div className="text-[13px] text-sub">いま: {nowSys ? `${nowSys.name}（${nowSys.by}）` : '—'}。選び直すと、アプリの見た目を選んだデザインシステムに合わせて直す改善として取り組みます。</div></td>
            <td className="text-right"><Button variant="secondary" className="h-8 px-3 text-[13px]" disabled={busy || p.readOnly} onClick={() => { setDs(null); setPicking(true); }}>選び直す</Button></td>
          </tr>
        </tbody>
      </table>
      {picking && (
        <Dialog title="デザインシステムの選び直し" width={760} actions={<><Button variant="gray" onClick={() => setPicking(false)}>やめる</Button><Button ai onClick={redesign} disabled={!ds || busy}>これで取り組む</Button></>}>
          <div className="grid grid-cols-2 gap-3" data-testid="design-systems">
            {SYSTEMS.map((s) => {
              const current = s.key === p.designSystem;
              return (
                <div key={s.key} role="radio" aria-checked={ds === s.key} aria-disabled={current} tabIndex={current ? -1 : 0}
                  onClick={() => !current && setDs(s.key)} onKeyDown={(e) => e.key === 'Enter' && !current && setDs(s.key)}
                  className={`rounded-xl border p-4 ${current ? 'cursor-not-allowed bg-bg opacity-60' : 'cursor-pointer'} ${ds === s.key ? 'border-primary bg-selected' : 'border-line'}`}>
                  <div className="font-bold">{s.name}{current && <span className="ml-2 rounded-full bg-divider px-2 py-0.5 text-[12px] text-sub">いま</span>}</div>
                  <div className="text-[13px] text-sub">{s.by}</div>
                  <p className="mb-0 mt-1.5 text-[12px] leading-[1.5] text-sub">{s.desc}</p>
                </div>
              );
            })}
          </div>
        </Dialog>
      )}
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

// FR-131 段階「プロトタイプで確認」。使うかどうかは業務担当者が決める（「次へ」はいつでも押せる）。「次へ」で AI が計画を立てる（B-182）
function ProtoStage({ p, reload }: StepProps) {
  const { run } = useApp();
  const imp = p.currentImprovement;
  const [busy, setBusy] = useState(false);
  if (!imp) return null;
  async function plan() {
    setBusy(true);
    await run('改善の計画の作成', () => api.post(`/projects/${p.id}/improvements/${imp?.id}/plan`));
    setBusy(false);
    await reload();
  }
  return (
    <div data-testid="proto-confirm">
      <h3 className="mb-1 mt-0 text-[17px]">{imp.backlogNo} {imp.text}</h3>
      <p className="mb-3 mt-0 text-[13px] text-sub">画面と動きを先にプロトタイプで確認するときは、直したいことを確かめて「プロトタイプの修正」を押します。使わないときは、そのまま「次へ」を押します（「次へ」で、AI が修正の計画を作ります）</p>
      <PrototypeFix key={imp.id} p={p} reload={reload} initial={imp.text} />
      <Foot><Button nav ai onClick={plan} disabled={busy || p.readOnly}>次へ</Button></Foot>
    </div>
  );
}

function PlanStage({ p, reload }: StepProps) {
  const { fail, run } = useApp();
  const imp = p.currentImprovement;
  const [mode, setMode] = useState<FixMode>(null);
  const editing = mode !== null;
  const [busy, setBusy] = useState(false);
  if (!imp) return null;

  async function save(full: string) {
    setBusy(true);
    try {
      await api.put(`/projects/${p.id}/improvements/${imp?.id}/plan`, { full });
      setMode(null);
    } catch (e) { fail(e); }
    setBusy(false);
    await reload();
  }
  async function fix(ask: string) {
    setBusy(true);
    const r = await run('改善の計画の修正', () => api.post(`/projects/${p.id}/improvements/${imp?.id}/plan/fixes`, { text: ask }));
    setBusy(false);
    if (r) setMode(null);
    await reload();
  }
  async function approve() {
    setBusy(true);
    await run('改善の作成', () => api.post(`/projects/${p.id}/improvements/${imp?.id}/approve`));
    setBusy(false);
    await reload();
  }

  return (
    <div className="flex flex-1 flex-col rounded-xl border border-line p-5">
      <h3 className="mb-2 mt-0 text-[17px]">{imp.backlogNo} の計画</h3>
      <p className="mt-0 text-sub">{imp.text}</p>
      <DocPane key={`${imp.id}-${mode}`} full={imp.planFull} mode={mode} fullLabel="計画の全文" askLabel="計画で直したいこと" askRows={3} askButton="計画の修正" busy={busy} onSave={save} onAsk={fix} onCancel={() => setMode(null)} />
      <Foot left={<>{!editing && <EditButtons onPick={setMode} disabled={p.readOnly} />}<span className="text-[13px] text-sub">計画を {imp.planFixes} 回直しました（履歴に残っています）</span></>}>
        <Button ai onClick={approve} disabled={busy || editing || p.readOnly}>この計画で進める</Button>
      </Foot>
    </div>
  );
}

// B-144 段階「動作確認」「修正」（5. と同じ形。✓ は記録し、次に進む段階は修正の段階で選ぶ。BR-14）
function BuiltStage({ p, reload }: StepProps) {
  const { fail, run } = useApp();
  const imp = p.currentImprovement;
  const [next, setNext] = useState<'review' | 'another' | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  if (!imp) return null;
  const fixing = p.stage === 4; // 段階「修正」（B-182 で 1 つずれた）

  async function check(v: boolean) {
    try { await api.put(`/projects/${p.id}/improvements/${imp?.id}/check`, { checked: v }); } catch (e) { fail(e); }
    if (!v) setNext(null);
    await reload();
  }
  async function toFix() {
    setBusy(true);
    try { await api.post(`/projects/${p.id}/stage`, { next: 'fix' }); } catch (e) { fail(e); }
    setBusy(false);
    await reload();
  }
  async function fixPreview() {
    setBusy(true);
    const r = await run('アプリの修正', () => api.post(`/projects/${p.id}/preview/fixes`, { text: text.trim() }));
    setBusy(false);
    if (r) { setText(''); setNext(null); } // 直すと ✓ と選んだ段階が外れる（BR-14）
    await reload();
  }
  async function go() {
    setBusy(true);
    try {
      await api.post(`/projects/${p.id}/improvements/${imp?.id}/next`, { next });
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
  const preview = <Button variant="secondary" disabled={p.readOnly} onClick={() => openPreview(p, run, reload)}>プレビューを開く ↗</Button>;
  return (
    <div data-testid={fixing ? 'imp-fix' : 'imp-check'}>
      <h3 className="mb-3 mt-0 text-[17px]">{imp.backlogNo} {imp.text}</h3>
      {fixing ? (
        <div className="flex gap-4">
          <label className="flex-1">
            <span className="mb-1 block font-bold">アプリで直したいこと<Req /></span>
            <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="例: 申請の一覧に差し戻しの理由を出す" />
          </label>
          <div className="flex w-56 flex-col gap-2 pt-7">
            <Button ai disabled={!text.trim() || busy || p.readOnly} onClick={fixPreview}>アプリの修正</Button>
            {preview}
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-4 rounded-xl border border-line p-5">
          <span>改善をプレビューで開いて、触って確かめてください。</span>
          {preview}
        </div>
      )}
      <div className="mt-4">
        <Check label={<>プレビューで動きを確かめた<Req /></>} checked={imp.checked} onChange={check} disabled={!p.previewOpened || p.readOnly} />
        {!p.previewOpened && <div className="mt-1 text-[13px] text-sub">プレビューを開いて動作確認をしてください</div>}
      </div>
      {fixing ? (
        <>
          <div className="mb-2 mt-4 font-bold">次に進む段階<Req /></div>
          <div className="grid grid-cols-2 gap-3">
            {option('review', 'レビューとテストへ進む', 'レビューと、受け入れテスト・スモークテストをしてから、リリースします')}
            {option('another', '次の修正に取り組む', 'まだリリースせず、バックログから次の 1 件を選びます。いくつかの修正をまとめてリリースするとき')}
          </div>
          <Foot><Button nav onClick={go} disabled={!next || !imp.checked || busy || p.readOnly}>選んだ段階へ進む</Button></Foot>
        </>
      ) : (
        <Foot><Button nav onClick={toFix} disabled={!imp.checked || !p.previewOpened || busy || p.readOnly}>次へ</Button></Foot>
      )}
    </div>
  );
}
