import { useContext, useState } from 'react';
import type { AnswerInput, InterviewView, QuestionView, SpecPhase } from '../../../shared/types';
import { api } from '../api';
import { Foot, AiBlocked, Button, useApp } from '../components/ui';

export type Answer = Omit<AnswerInput, 'questionId'>;

// FR-139 質問の表の下の「質問の趣旨」。文に沿って、AI が同じ数の質問に作り直す（2. と 4. で共通。BR-47 の判定はバックエンド。B-004）
const REFINE_MAX = 1000;
export function RefineBox({ url, disabled, onDone }: { url: string; disabled?: boolean; onDone: () => Promise<void> }) {
  const { run } = useApp();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const tooLong = text.length > REFINE_MAX;
  async function refine() {
    setBusy(true);
    const out = await run('質問の更新', () => api.post(url, { text }));
    setBusy(false);
    if (out) setText('');
    await onDone();
  }
  return (
    <div className="mt-4" data-testid="refine">
      <label className="block"><span className="mb-1 block text-[14px] font-bold">質問の趣旨</span>
        <textarea rows={3} className="w-full" value={text} onChange={(e) => setText(e.target.value)} aria-invalid={tooLong} disabled={disabled}
          placeholder="例: 承認の流れを詳しく聞いてほしい。画面の色は聞かなくてよい" /></label>
      {tooLong && <span className="text-[13px] text-error">1,000 文字までにしてください</span>}
      <div className="mt-2 flex justify-end"><Button variant="secondary" ai disabled={disabled || busy || !text.trim() || tooLong} onClick={refine}>質問を更新</Button></div>
    </div>
  );
}

// 1 問ずつ答えるカード（2. 企画インタビューと、4. の足りない業務の判断で共通）。
// 選択肢は複数選べ、「次へ」で答える。choices の最後は「未決事項にする」（BR-28 の判定はバックエンド）
// 「← 前の質問」で答えた質問に戻って答え直せる。すべてに答えた後はカードを出さない（BR-30）
// lastLabel: 最後の質問（答えるとすべてに答え終わる質問）のボタンの名前。4. では「要件定義書・設計書の作成」（B-146）
// withPhase: 4. では ①〜③ の下で実施するフェーズを選ぶ（はじめは 1→10。B-183）
const PHASES: { key: SpecPhase; label: string }[] = [{ key: '1→10', label: '1→10（初版で作る）' }, { key: '10→100', label: '10→100（初版の後の改善で作る）' }];
export function QuestionCard({ iv, onAnswer, disabled, lastLabel, withPhase }: { iv: InterviewView; onAnswer: (q: QuestionView, a: Answer) => void; disabled?: boolean; lastLabel?: string; withPhase?: boolean }) {
  const [draft, setDraft] = useState<Answer & { qid: number }>({ qid: 0, choices: [], free: '' });
  const [backTo, setBackTo] = useState<number | null>(null);
  const blocked = useContext(AiBlocked);
  const first = iv.questions.find((x) => x.answer === null);
  if (!first) return null;
  const q = iv.questions.find((x) => x.id === backTo && x.answer !== null) ?? first;
  const prev = iv.questions[iv.questions.indexOf(q) - 1];
  const cur = draft.qid === q.id ? draft : { qid: q.id, ...splitAnswer(q), phase: q.phase ?? '1→10' };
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
  const next = () => { setBackTo(null); onAnswer(q, { choices: cur.choices, free: cur.free.trim(), ...(withPhase ? { phase: cur.phase ?? '1→10' } : {}) }); };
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
          <textarea rows={5} className="w-full" placeholder="選択肢にないときは、ここに書きます（選択肢と一緒でもかまいません）" value={cur.free} onChange={(e) => setFree(e.target.value)} aria-label="自由記述" />
        </div>
        <div className="flex min-w-0 flex-col items-start border-l border-dashed border-line pl-4">
          {section('③ 未決事項にする')}
          {card(undecided)}
        </div>
      </div>
      {withPhase && (
        <div className="mt-5" data-testid="phase">
          {section('実施するフェーズ')}
          <div className="flex gap-6" role="radiogroup" aria-label="実施するフェーズ">
            {PHASES.map((x) => (
              <label key={x.key} className="inline-flex cursor-pointer items-center gap-1.5">
                <input type="radio" name={`phase-${q.id}`} className="accent-primary" disabled={off} checked={(cur.phase ?? '1→10') === x.key} onChange={() => setDraft({ ...cur, phase: x.key })} />{x.label}
              </label>
            ))}
          </div>
        </div>
      )}
      <Foot left={prev && <Button nav variant="secondary" disabled={off} onClick={() => setBackTo(prev.id)}>← 前の質問</Button>}>
        <Button nav ai disabled={off || empty} onClick={next}>{finishing && lastLabel ? lastLabel : '次へ'}</Button>
      </Foot>
    </div>
  );
}

export const answeredOf = (iv: InterviewView) => iv.questions.filter((q) => q.answer !== null).sort((a, b) => a.no - b.no);

// withPhase: 4. の答えた質問は、実施するフェーズの列も出す（B-183）
export function QaTable({ answered, withPhase }: { answered: QuestionView[]; withPhase?: boolean }) {
  return (
    <table>
      <thead><tr><th>質問</th><th>答え</th>{withPhase && <th className="w-36">実施するフェーズ</th>}</tr></thead>
      <tbody>{answered.map((q) => <tr key={q.id}><td>{q.text}</td><td>{q.answer}</td>{withPhase && <td>{q.phase ?? '—'}</td>}</tr>)}</tbody>
    </table>
  );
}

export function QaLog({ iv, open, onToggle, title = 'インタビュー記録', withPhase }: { iv: InterviewView; open: boolean; onToggle: () => void; title?: string; withPhase?: boolean }) {
  const answered = answeredOf(iv);
  return (
    <div className="mt-5 rounded-xl border border-line">
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full cursor-pointer items-center justify-between bg-transparent px-4 py-2.5 font-bold">
        {title}（{answered.length} 件）<span className="text-sub">{open ? '▲' : '▼'}</span>
      </button>
      {open && <QaTable answered={answered} withPhase={withPhase} />}
    </div>
  );
}

// 保存した答え（選択肢を choices の順に「、」でつなぎ、最後に自由記述）を、選択肢と自由記述に分け直す
function splitAnswer(q: QuestionView): Omit<Answer, 'phase'> {
  let rest = q.answer ?? '';
  const choices: string[] = [];
  for (const c of q.choices) {
    if (rest === c || rest.startsWith(`${c}、`)) { choices.push(c); rest = rest.slice(c.length + 1); }
  }
  return { choices, free: rest };
}
