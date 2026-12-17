import { useContext, useState } from 'react';
import type { InterviewView, QuestionView } from '../../../shared/types';
import { AiBlocked, Button } from '../components/ui';

// 1 問ずつ答えるカード（2. 企画インタビューと、4. の足りない業務の判断で共通）
export function QuestionCard({ iv, onAnswer, disabled }: { iv: InterviewView; onAnswer: (q: QuestionView, a: string) => void; disabled?: boolean }) {
  const [free, setFree] = useState('');
  const blocked = useContext(AiBlocked);
  const q = iv.questions.find((x) => x.answer === null);
  if (!q) return null;
  const pct = iv.total ? Math.round((iv.answered / iv.total) * 100) : 0;
  return (
    <div data-testid="question">
      <div className="mb-1 flex items-center gap-3">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-divider"><div className="h-full bg-primary" style={{ width: `${pct}%` }} /></div>
        <span className="text-[13px] text-sub">残り {iv.left} 問</span>
      </div>
      <div className="text-[13px] text-sub">質問 {q.no} / {iv.total}・{q.category}</div>
      <p className="my-2 text-[16px] font-bold">{q.text}</p>
      <div className="mb-3 grid grid-cols-2 gap-2">
        {q.choices.map((c) => (
          <button key={c} type="button" disabled={disabled || blocked} onClick={() => { onAnswer(q, c); setFree(''); }}
            className="cursor-pointer rounded-xl border border-line bg-white px-4 py-2 text-left hover:border-primary hover:bg-selected disabled:opacity-40">{c}</button>
        ))}
      </div>
      <div className="flex gap-2">
        <input type="text" className="flex-1" placeholder="選択肢にないときは、ここに書きます" value={free} onChange={(e) => setFree(e.target.value)} aria-label="自由記述" />
        <Button ai variant="secondary" disabled={disabled || !free.trim()} onClick={() => { onAnswer(q, free.trim()); setFree(''); }}>自由記述で回答</Button>
      </div>
    </div>
  );
}

export function QaLog({ iv, open, onToggle, title = 'インタビュー記録' }: { iv: InterviewView; open: boolean; onToggle: () => void; title?: string }) {
  const answered = iv.questions.filter((q) => q.answer !== null).sort((a, b) => (a.answeredAt ?? '').localeCompare(b.answeredAt ?? ''));
  return (
    <div className="mt-5 rounded-xl border border-line">
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full cursor-pointer items-center justify-between bg-transparent px-4 py-2.5 font-bold">
        {title}（{answered.length} 件）<span className="text-sub">{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <table>
          <thead><tr><th>質問</th><th>答え</th></tr></thead>
          <tbody>{answered.map((q) => <tr key={q.id}><td>{q.text}</td><td>{q.answer}</td></tr>)}</tbody>
        </table>
      )}
    </div>
  );
}
