import { useCallback, useEffect, useState } from 'react';
import type { Density, InterviewView, QuestionView } from '../../../shared/types';
import { api, isJob } from '../api';
import { Button, useApp } from '../components/ui';
import type { StepProps } from '../projects/ProjectFrame';
import { QaLog, QuestionCard, type Answer } from './Questions';

const DENSITIES: { key: Density; name: string; note: string }[] = [
  { key: 'min', name: '最小', note: 'プロトタイプを作り始めるのに要ることだけ' },
  { key: 'std', name: '標準', note: '最小に加え、プロトタイピングの間に書くこと' },
  { key: 'full', name: 'しっかり', note: '標準に加え、1→10 で要る業務の判断' },
];

// SC-04 2. 企画インタビュー
export function Step2({ p, reload }: StepProps) {
  const { fail, run } = useApp();
  const [iv, setIv] = useState<InterviewView | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { try { setIv(await api.get<InterviewView>(`/projects/${p.id}/interview`)); } catch (e) { fail(e); } }, [p.id, fail]);
  useEffect(() => { void load(); }, [load, p]);
  if (!iv) return null;

  const after = async () => { await load(); await reload(); };
  async function choose(d: Density | null) {
    setBusy(true);
    await run('質問の作成', () => api.post(`/projects/${p.id}/interview/density`, { density: d }));
    setBusy(false);
    await after();
  }
  async function start() {
    setBusy(true);
    try { await api.post(`/projects/${p.id}/interview/start`); } catch (e) { fail(e); }
    setBusy(false);
    await after();
  }
  async function answer(q: QuestionView, a: Answer) {
    setBusy(true);
    const call = () => api.post(`/projects/${p.id}/interview/answers`, { questionId: q.id, ...a });
    // 自動モードでは、最後の答えの後の処理は自動モードの処理中のモーダルで見せる（B-058）
    const out = p.autoStatus === 'waiting' ? await call().catch((e: unknown) => { fail(e); return null; }) : await run('企画書の作成', call);
    setBusy(false);
    if (out && !isJob(out) && 'questions' in (out as object) && (out as InterviewView).left === 0) setOpen(true);
    if (out && 'status' in (out as object)) setOpen(true);
    await after();
  }

  if (p.stage === 0) {
    return (
      <div className="grid grid-cols-3 gap-4" data-testid="density">
        {DENSITIES.map((d) => (
          <button key={d.key} type="button" disabled={busy || p.readOnly} onClick={() => choose(d.key)}
            className={`cursor-pointer rounded-xl border p-5 text-left disabled:cursor-not-allowed ${iv.density === d.key ? 'border-primary bg-primary text-white' : 'border-line bg-white hover:border-primary'}`}>
            <div className="text-[16px] font-bold">{d.name}（{iv.densityCounts[d.key]} 問）</div>
            <div className={`mt-1 text-[13px] ${iv.density === d.key ? '' : 'text-sub'}`}>{d.note}</div>
          </button>
        ))}
      </div>
    );
  }
  if (p.stage === 1) {
    return (
      <div>
        <table data-testid="question-list">
          <thead><tr><th className="w-16 text-right">番号</th><th className="w-36">カテゴリー</th><th>質問</th></tr></thead>
          <tbody>{iv.questions.map((q) => (
            <tr key={q.id}><td className="text-right">{q.no}</td><td><span className="rounded-full bg-bg px-2 py-0.5 text-[12px] font-bold text-sub">{q.category}</span></td><td>{q.text}</td></tr>
          ))}</tbody>
        </table>
        <div className="foot flex justify-between">
          <Button variant="gray" disabled={busy} onClick={() => choose(null)}>← 密度を選び直す</Button>
          <Button ai disabled={busy} onClick={start}>質問を開始する</Button>
        </div>
      </div>
    );
  }
  return (
    <div>
      {iv.left > 0 ? <QuestionCard iv={iv} onAnswer={answer} disabled={busy || p.readOnly} /> : <p className="font-bold text-green">すべての質問に答えました（{iv.total} 問）。</p>}
      <QaLog iv={iv} open={open || iv.left === 0} onToggle={() => setOpen(!open)} />
    </div>
  );
}
