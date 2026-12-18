import { useContext, useState } from 'react';
import type { AnswerInput, InterviewView, QuestionView } from '../../../shared/types';
import { AiBlocked, Button } from '../components/ui';

export type Answer = Omit<AnswerInput, 'questionId'>;

// 1 問ずつ答えるカード（2. 企画インタビューと、4. の足りない業務の判断で共通）。
// 選択肢は複数選べ、「次へ」で答える。choices の最後は「未決事項にする」（BR-28 の判定はバックエンド）
export function QuestionCard({ iv, onAnswer, disabled }: { iv: InterviewView; onAnswer: (q: QuestionView, a: Answer) => void; disabled?: boolean }) {
  const [draft, setDraft] = useState<Answer & { qid: number }>({ qid: 0, choices: [], free: '' });
  const blocked = useContext(AiBlocked);
  const q = iv.questions.find((x) => x.answer === null);
  if (!q) return null;
  const cur = draft.qid === q.id ? draft : { qid: q.id, choices: [], free: '' };
  const undecided = q.choices[q.choices.length - 1];
  const options = q.choices.slice(0, -1);
  const toggle = (c: string) => {
    const on = cur.choices.includes(c);
    if (c === undecided) setDraft(on ? { ...cur, choices: [] } : { qid: q.id, choices: [c], free: '' });
    else setDraft({ ...cur, choices: on ? cur.choices.filter((x) => x !== c) : [...cur.choices.filter((x) => x !== undecided), c] });
  };
  const setFree = (free: string) => setDraft({ ...cur, free, choices: free.trim() ? cur.choices.filter((x) => x !== undecided) : cur.choices });
  const empty = !cur.choices.length && !cur.free.trim();
  const off = disabled || blocked;
  const card = (c: string) => {
    const on = cur.choices.includes(c);
    return (
      <button key={c} type="button" aria-pressed={on} disabled={off} onClick={() => toggle(c)}
        className={`cursor-pointer rounded-xl border px-4 py-2 text-left disabled:opacity-40 ${on ? 'border-primary bg-primary text-white' : 'border-line bg-white hover:border-primary hover:bg-selected'}`}>{c}</button>
    );
  };
  const pct = iv.total ? Math.round((iv.answered / iv.total) * 100) : 0;
  return (
    <div data-testid="question">
      <div className="mb-1 flex items-center gap-3">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-divider"><div className="h-full bg-primary" style={{ width: `${pct}%` }} /></div>
        <span className="text-[13px] text-sub">残り {iv.left} 問</span>
      </div>
      <div className="text-[13px] text-sub">質問 {q.no} / {iv.total}・{q.category}</div>
      <p className="my-2 text-[16px] font-bold">{q.text}</p>
      <div className="grid grid-cols-2 gap-2">{options.map(card)}</div>
      <div className="mt-5 flex flex-col items-start gap-2 border-t border-dashed border-line pt-4">
        {card(undecided)}
        <div className="flex w-full gap-2">
          <input type="text" className="flex-1" placeholder="選択肢にないときは、ここに書きます（選択肢と一緒でもかまいません）" value={cur.free} onChange={(e) => setFree(e.target.value)} aria-label="自由記述" />
          <Button ai disabled={off || empty} onClick={() => onAnswer(q, { choices: cur.choices, free: cur.free.trim() })}>次へ</Button>
        </div>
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
