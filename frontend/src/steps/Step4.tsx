import { useCallback, useEffect, useState } from 'react';
import type { InterviewView, QuestionView } from '../../../shared/types';
import { api } from '../api';
import { Button, Foot, useApp } from '../components/ui';
import type { StepProps } from '../projects/ProjectFrame';
import { DocReview } from './DocReview';
import { QaLog, QuestionCard, RefineBox, type Answer } from './Questions';

// SC-06 4. 要件定義・設計
export function Step4({ p, reload }: StepProps) {
  const { fail, run } = useApp();
  const [made, setMade] = useState<boolean | null>(null);
  const [qs, setQs] = useState<InterviewView | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const items = await api.get<unknown[]>(`/projects/${p.id}/reviews/specs`);
      setMade(items.length > 0);
      setQs(await api.get<InterviewView>(`/projects/${p.id}/specs/questions`));
    } catch (e) { fail(e); }
  }, [p.id, fail]);
  useEffect(() => { void load(); }, [load, p]);

  // B-183 段階「要件・設計に関するインタビュー内容の分析」。質問がなければ、そのまま文書を作る
  async function generate() {
    setBusy(true);
    await run('インタビュー内容の分析', () => api.post(`/projects/${p.id}/specs`));
    setBusy(false);
    await load();
    await reload();
  }
  async function start() {
    setBusy(true);
    try { await api.post(`/projects/${p.id}/specs/start`); } catch (e) { fail(e); }
    setBusy(false);
    await reload();
  }
  async function answer(q: QuestionView, a: Answer) {
    setBusy(true);
    const call = () => api.post(`/projects/${p.id}/specs/answers`, { questionId: q.id, ...a });
    // 次の質問を読み直すまでは押せないままにする。前の質問のカードを押させないため（AC-283。B-191）
    // 自動モードでは、最後の答えの後の処理は自動モードの処理中のモーダルで見せる（B-058）
    await (p.autoStatus === 'waiting' ? call().catch(fail) : run('要件定義書・設計書の作成', call));
    await load();
    await reload();
    setBusy(false);
  }
  async function advance() {
    setBusy(true);
    try { await api.post(`/projects/${p.id}/advance`); } catch (e) { fail(e); }
    setBusy(false);
    await reload();
  }

  if (made === null || !qs) return null;
  if (!made) {
    // 段階「要件・設計に関するインタビュー」（B-183）
    if (p.stage >= 1 && qs.total > 0) {
      return (
        <div>
          <QuestionCard iv={qs} onAnswer={answer} disabled={busy || p.readOnly} lastLabel="要件定義書・設計書の作成" withPhase />
          {qs.left === 0 && (
            <div className="flex items-center justify-between rounded-xl border border-line p-5">
              <span>すべての質問に答えました。要件定義書・設計書を作成します。</span>
              <Button ai onClick={generate} disabled={busy || p.readOnly}>要件定義書・設計書の作成</Button>
            </div>
          )}
          <QaLog iv={qs} open={open} onToggle={() => setOpen(!open)} title="答えた質問" withPhase />
        </div>
      );
    }
    // 段階「要件・設計に関するインタビュー内容の分析」。分析した後は、これから聞く質問の表（B-183）
    if (qs.total > 0) {
      return (
        <div>
          <table data-testid="question-list">
            <thead><tr><th className="w-16 text-right">番号</th><th className="w-36">カテゴリ</th><th>質問</th></tr></thead>
            <tbody>{qs.questions.map((q) => (
              <tr key={q.id}><td className="text-right">{q.no}</td><td><span className="rounded-full bg-bg px-2 py-0.5 text-[12px] font-bold text-sub">{q.category}</span></td><td>{q.text}</td></tr>
            ))}</tbody>
          </table>
          <RefineBox url={`/projects/${p.id}/specs/questions/refine`} disabled={busy || p.readOnly} onDone={async () => { await load(); await reload(); }} />
          <Foot><Button nav ai disabled={busy || p.readOnly} onClick={start}>インタビューを始める</Button></Foot>
        </div>
      );
    }
    return (
      <div className="flex items-center justify-between rounded-xl border border-line p-5">
        <span>企画書・プロトタイプ・業務データ・インタビュー記録から、要件定義書・設計書を作成するために不足している情報を洗い出します。</span>
        <Button ai onClick={generate} disabled={busy || p.readOnly}>インタビュー内容の分析</Button>
      </div>
    );
  }
  return <DocReview p={p} kind="specs" reload={reload} last={{ label: '次のステップへ進む →', onClick: advance, disabled: busy || !p.canAdvance || p.readOnly }} />;
}
