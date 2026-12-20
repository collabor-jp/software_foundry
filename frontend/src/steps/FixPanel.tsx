import { useState } from 'react';
import { Button } from '../components/ui';
import { Markdown } from '../components/Markdown';

export type FixMode = 'direct' | 'ai' | null;

// 文書と計画を、左に全文・右に Markdown の表示で並べ、「直接編集」「生成AIで編集」を押したときだけ直す（4.・5.・6. で共通。FR-20。B-054・B-072）。
// 「キャンセル」は書いたことを捨てて読む形に戻す
export function DocPane({ full, mode, fullLabel, askLabel, askPlaceholder, askRows, askButton, onSave, onAsk, onCancel, busy }: {
  full: string; mode: FixMode; fullLabel: string; askLabel: string; askPlaceholder?: string; askRows: number; askButton: string;
  onSave: (full: string) => void; onAsk: (ask: string) => void; onCancel: () => void; busy: boolean;
}) {
  const [draft, setDraft] = useState(full);
  const [ask, setAsk] = useState('');
  const [tried, setTried] = useState(false);
  const direct = mode === 'direct';
  const cancel = <Button variant="gray" onClick={onCancel} disabled={busy}>キャンセル</Button>;
  const box = 'min-h-[320px] flex-1 overflow-auto rounded-lg p-4'; // B-125 枠の高さいっぱいに伸ばす

  function save() {
    setTried(true);
    if (draft.trim()) onSave(draft);
  }
  return (
    <div className="flex flex-1 flex-col">
      <div className="grid flex-1 grid-cols-2 gap-3">
        <div className="flex min-w-0 flex-col">
          <div className="mb-1 text-[12px] font-bold text-sub">全文</div>
          {direct
            ? <textarea className={`${box} block resize-y border-primary`} value={draft} onChange={(e) => setDraft(e.target.value)} aria-label={fullLabel} aria-invalid={tried && !draft.trim()} />
            : <div className={`${box} whitespace-pre-wrap bg-bg`} data-testid="doc-body">{full}</div>}
          {direct && tried && !draft.trim() && <span className="text-[13px] text-error">全文を空にはできません</span>}
        </div>
        <div className="flex min-w-0 flex-col">
          <div className="mb-1 text-[12px] font-bold text-sub">表示</div>
          <div className={`${box} border border-line`}><Markdown text={direct ? draft : full} /></div>
        </div>
      </div>
      {direct && <div className="mt-2 flex justify-end gap-2">{cancel}<Button variant="secondary" disabled={busy || draft === full} onClick={save}>保存する</Button></div>}
      {mode === 'ai' && (
        <div className="mt-3" data-testid="fix-panel">
          <textarea rows={askRows} value={ask} onChange={(e) => setAsk(e.target.value)} aria-label={askLabel} placeholder={askPlaceholder} />
          <div className="mt-2 flex justify-end gap-2">{cancel}<Button ai variant="secondary" disabled={busy || !ask.trim()} onClick={() => onAsk(ask.trim())}>{askButton}</Button></div>
        </div>
      )}
    </div>
  );
}

// 読む形のときだけ、ボタンの帯の左に出す
export function EditButtons({ onPick, disabled }: { onPick: (m: 'direct' | 'ai') => void; disabled?: boolean }) {
  return (
    <div className="flex gap-2">
      <Button variant="secondary" onClick={() => onPick('direct')} disabled={disabled}>直接編集</Button>
      <Button ai variant="secondary" onClick={() => onPick('ai')} disabled={disabled}>生成AIで編集</Button>
    </div>
  );
}
