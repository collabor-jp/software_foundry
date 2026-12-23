import { useCallback, useEffect, useState } from 'react';
import type { InterviewView, QuestionView } from '../../../shared/types';
import { api } from '../api';
import { Button, useApp } from '../components/ui';
import type { StepProps } from '../projects/ProjectFrame';
import { DocReview } from './DocReview';
import { QaLog, QuestionCard, type Answer } from './Questions';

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

  async function generate() {
    setBusy(true);
    await run('要件定義書・設計書の作成', () => api.post(`/projects/${p.id}/specs`));
    setBusy(false);
    await load();
    await reload();
  }
  async function answer(q: QuestionView, a: Answer) {
    setBusy(true);
    const call = () => api.post(`/projects/${p.id}/specs/answers`, { questionId: q.id, ...a });
    // 自動モードでは、最後の答えの後の処理は自動モードの処理中のモーダルで見せる（B-058）
    if (p.autoStatus === 'waiting') await call().catch(fail);
    else await run('要件定義書・設計書の作成', call);
    setBusy(false);
    await load();
    await reload();
  }
  async function advance() {
    setBusy(true);
    try { await api.post(`/projects/${p.id}/advance`); } catch (e) { fail(e); }
    setBusy(false);
    await reload();
  }

  if (made === null || !qs) return null;
  if (!made) {
    if (qs.total > 0) {
      return (
        <div>
          <p className="mt-0 text-sub">要件定義書・設計書を作るのに足りない業務の判断があります。答えると、AI が文書を作ります。</p>
          <QuestionCard iv={qs} onAnswer={answer} disabled={busy || p.readOnly} lastLabel="要件定義書・設計書の作成" />
          <QaLog iv={qs} open={open} onToggle={() => setOpen(!open)} title="答えた質問" />
        </div>
      );
    }
    return (
      <div className="flex items-center justify-between rounded-xl border border-line p-5">
        <span>0→1 フェーズで作成した企画書・プロトタイプ・業務データ・インタビュー記録から、要件定義書・設計書を作成します。</span>
        <Button ai onClick={generate} disabled={busy || p.readOnly}>要件定義書・設計書を作る</Button>
      </div>
    );
  }
  return <DocReview p={p} kind="specs" reload={reload} last={{ label: '次のステップへ進む →', onClick: advance, disabled: busy || !p.canAdvance || p.readOnly }} />;
}
