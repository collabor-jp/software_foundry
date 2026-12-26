import { useCallback, useEffect, useState } from 'react';
import type { Density, InterviewView, QuestionView } from '../../../shared/types';
import { api } from '../api';
import { Foot, Button, useApp } from '../components/ui';
import type { StepProps } from '../projects/ProjectFrame';
import { QaLog, QaTable, QuestionCard, RefineBox, answeredOf, type Answer } from './Questions';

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
    // 最後の答えでも企画書は作らない（段階「プロトタイプ企画書の作成」で作る。B-129）。自動モードでは、答え終わると自動で続く（B-058）
    // 次の質問を読み直すまでは押せないままにする。前の質問のカードを押させないため（AC-283。B-191）
    const out = await api.post<InterviewView>(`/projects/${p.id}/interview/answers`, { questionId: q.id, ...a }).catch((error: unknown) => {
      fail(error);
      return null;
    });
    if (out?.left === 0) {
      setOpen(true);
    }
    await after();
    setBusy(false);
  }
  async function finish() {
    setBusy(true);
    try { await api.post(`/projects/${p.id}/interview/finish`); } catch (e) { fail(e); }
    setBusy(false);
    await after();
  }
  async function makeDocs() {
    setBusy(true);
    await run('プロトタイプ企画書の作成', () => api.post(`/projects/${p.id}/interview/planning-docs`));
    setBusy(false);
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
          <thead><tr><th className="w-16 text-right">番号</th><th className="w-36">カテゴリ</th><th>質問</th></tr></thead>
          <tbody>{iv.questions.map((q) => (
            <tr key={q.id}><td className="text-right">{q.no}</td><td><span className="rounded-full bg-bg px-2 py-0.5 text-[12px] font-bold text-sub">{q.category}</span></td><td>{q.text}</td></tr>
          ))}</tbody>
        </table>
        <RefineBox url={`/projects/${p.id}/interview/questions/refine`} disabled={busy || p.readOnly} onDone={after} />
        <Foot left={<Button nav variant="gray" disabled={busy} onClick={() => choose(null)}>← 密度を選び直す</Button>}>
          <Button nav ai disabled={busy} onClick={start}>質問を開始する</Button>
        </Foot>
      </div>
    );
  }
  if (p.stage === 2) {
    return (
      <div>
        {iv.left > 0 ? <QuestionCard iv={iv} onAnswer={answer} disabled={busy || p.readOnly} /> : (
          <>
            <p className="mt-0 font-bold text-green">すべての質問に答えました（{iv.total} 問）。</p>
            <Foot><Button nav disabled={busy} onClick={finish}>次へ</Button></Foot>
          </>
        )}
        <QaLog iv={iv} open={open || iv.left === 0} onToggle={() => setOpen(!open)} />
      </div>
    );
  }
  // 段階「プロトタイプ企画書の作成」（FR-35。B-129）。作ったかは canAdvance（バックエンド）で見る
  const answered = answeredOf(iv);
  return (
    // 説明の文・開いたままのインタビュー記録・右下のボタンを 1 つの枠に入れる（B-151）
    <div data-testid="planning-docs" className="rounded-xl border border-line p-5">
      <p className="m-0">回答をもとに、AI がプロトタイプ企画書とインタビュー記録を作成します。</p>
      <h3 className="mb-2 mt-4 text-[14px]">インタビュー記録（{answered.length} 件）</h3>
      <div className="rounded-lg border border-line">
        <QaTable answered={answered} />
      </div>
      <div className="mt-4 flex items-center justify-end gap-4">
        {p.canAdvance && <span className="font-bold text-green">企画書の初期版とインタビュー記録を作りました。</span>}
        <Button ai disabled={busy || p.canAdvance} onClick={makeDocs}>プロトタイプ企画書の作成</Button>
      </div>
    </div>
  );
}
