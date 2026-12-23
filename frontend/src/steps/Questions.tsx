import { useContext, useState } from 'react';
import type { AnswerInput, InterviewView, QuestionView } from '../../../shared/types';
import { Foot, AiBlocked, Button } from '../components/ui';

export type Answer = Omit<AnswerInput, 'questionId'>;

// 1 問ずつ答えるカード（2. 企画インタビューと、4. の足りない業務の判断で共通）。
// 選択肢は複数選べ、「次へ」で答える。choices の最後は「未決事項にする」（BR-28 の判定はバックエンド）
// 「← 前の質問」で答えた質問に戻って答え直せる。すべてに答えた後はカードを出さない（BR-30）
// lastLabel: 最後の質問（答えるとすべてに答え終わる質問）のボタンの名前。4. では「要件定義書・設計書の作成」（B-146）
export function QuestionCard({ iv, onAnswer, disabled, lastLabel }: { iv: InterviewView; onAnswer: (q: QuestionView, a: Answer) => void; disabled?: boolean; lastLabel?: string }) {
  const [draft, setDraft] = useState<Answer & { qid: number }>({ qid: 0, choices: [], free: '' });
  const [backTo, setBackTo] = useState<number | null>(null);
  const blocked = useContext(AiBlocked);
  const first = iv.questions.find((x) => x.answer === null);
  if (!first) return null;
  const q = iv.questions.find((x) => x.id === backTo && x.answer !== null) ?? first;
  const prev = iv.questions[iv.questions.indexOf(q) - 1];
  const cur = draft.qid === q.id ? draft : { qid: q.id, ...splitAnswer(q) };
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
  const finishing = q.answer === null && iv.questions.filter((x) => x.answer === null).length === 1;
  const pct = iv.total ? Math.round((iv.answered / iv.total) * 100) : 0;
  const next = () => { setBackTo(null); onAnswer(q, { choices: cur.choices, free: cur.free.trim() }); };
  // B-086 見出しは本文と同じ 14px の太字。下を 12px 空ける
  const section = (title: string) => <div className="mb-3 text-[14px] font-bold text-sub">{title}</div>;
  return (
    <div data-testid="question">
      <div className="mb-1 flex items-center gap-3">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-divider"><div className="h-full bg-primary" style={{ width: `${pct}%` }} /></div>
        <span className="text-[13px] text-sub">残り {iv.left} 問</span>
      </div>
      <div className="text-[13px] text-sub">質問 {q.no} / {iv.total}・{q.category}</div>
      <p className="mb-4 mt-2 text-[16px] font-bold">{q.text}</p>
      {/* ①②③ は等しい幅の列にして、左からこの順に横に並べる（B-072） */}
      <div className="grid grid-cols-3">
        <div className="min-w-0 pr-4">
          {section('① 選択肢から選ぶ（複数選べます）')}
          <div className="flex flex-col gap-2">{options.map(card)}</div>
        </div>
        <div className="min-w-0 border-l border-dashed border-line px-4">
          {section('② 文で答える・指定する')}
          <input type="text" className="w-full" placeholder="選択肢にないときは、ここに書きます（選択肢と一緒でもかまいません）" value={cur.free} onChange={(e) => setFree(e.target.value)} aria-label="自由記述" />
        </div>
        <div className="flex min-w-0 flex-col items-start border-l border-dashed border-line pl-4">
          {section('③ 未決事項にする')}
          {card(undecided)}
        </div>
      </div>
      <Foot left={prev && <Button nav variant="secondary" disabled={off} onClick={() => setBackTo(prev.id)}>← 前の質問</Button>}>
        <Button nav ai disabled={off || empty} onClick={next}>{finishing && lastLabel ? lastLabel : '次へ'}</Button>
      </Foot>
    </div>
  );
}

export const answeredOf = (iv: InterviewView) => iv.questions.filter((q) => q.answer !== null).sort((a, b) => a.no - b.no);

export function QaTable({ answered }: { answered: QuestionView[] }) {
  return (
    <table>
      <thead><tr><th>質問</th><th>答え</th></tr></thead>
      <tbody>{answered.map((q) => <tr key={q.id}><td>{q.text}</td><td>{q.answer}</td></tr>)}</tbody>
    </table>
  );
}

export function QaLog({ iv, open, onToggle, title = 'インタビュー記録' }: { iv: InterviewView; open: boolean; onToggle: () => void; title?: string }) {
  const answered = answeredOf(iv);
  return (
    <div className="mt-5 rounded-xl border border-line">
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full cursor-pointer items-center justify-between bg-transparent px-4 py-2.5 font-bold">
        {title}（{answered.length} 件）<span className="text-sub">{open ? '▲' : '▼'}</span>
      </button>
      {open && <QaTable answered={answered} />}
    </div>
  );
}

// 保存した答え（選択肢を choices の順に「、」でつなぎ、最後に自由記述）を、選択肢と自由記述に分け直す
function splitAnswer(q: QuestionView): Answer {
  let rest = q.answer ?? '';
  const choices: string[] = [];
  for (const c of q.choices) {
    if (rest === c || rest.startsWith(`${c}、`)) { choices.push(c); rest = rest.slice(c.length + 1); }
  }
  return { choices, free: rest };
}
