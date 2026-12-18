import { useState } from 'react';
import { Button, Tabs } from '../components/ui';

// 「修正」を押したときだけ出す直し方（4.・5.・6. で共通。FR-20。B-054）。「キャンセル」は書いたことを捨てて読む形に戻す
export function FixPanel({ original, fullLabel, askLabel, askPlaceholder, askRows, askButton, onSave, onAsk, onCancel, busy }: {
  original: string; fullLabel: string; askLabel: string; askPlaceholder?: string; askRows: number; askButton: string;
  onSave: (full: string) => void; onAsk: (ask: string) => void; onCancel: () => void; busy: boolean;
}) {
  const [how, setHow] = useState<'direct' | 'ai'>('ai');
  const [full, setFull] = useState(original);
  const [ask, setAsk] = useState('');
  const [tried, setTried] = useState(false);
  const cancel = <Button variant="gray" onClick={onCancel} disabled={busy}>キャンセル</Button>;

  function save() {
    setTried(true);
    if (full.trim()) onSave(full);
  }
  return (
    <div className="mt-3" data-testid="fix-panel">
      <Tabs label="直し方" value={how} onChange={setHow} tabs={[{ key: 'direct', label: '直接内容を修正' }, { key: 'ai', label: '生成 AI に依頼' }]} />
      <div className="mt-3">
        {how === 'direct' ? (
          <div>
            <textarea rows={6} value={full} onChange={(e) => setFull(e.target.value)} aria-label={fullLabel} aria-invalid={tried && !full.trim()} />
            {tried && !full.trim() && <span className="text-[13px] text-error">全文を空にはできません</span>}
            <div className="mt-2 flex justify-end gap-2">{cancel}<Button variant="secondary" disabled={busy || full === original} onClick={save}>保存する</Button></div>
          </div>
        ) : (
          <div>
            <textarea rows={askRows} value={ask} onChange={(e) => setAsk(e.target.value)} aria-label={askLabel} placeholder={askPlaceholder} />
            <div className="mt-2 flex justify-end gap-2">{cancel}<Button ai variant="secondary" disabled={busy || !ask.trim()} onClick={() => onAsk(ask.trim())}>{askButton}</Button></div>
          </div>
        )}
      </div>
    </div>
  );
}
