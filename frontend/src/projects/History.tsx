import { useEffect, useState } from 'react';
import type { HistoryView, ProjectView } from '../../../shared/types';
import { api } from '../api';
import { Button, Dialog, PhaseLabel, useApp, usePassword } from '../components/ui';
import { dateTime } from '../format';

// SC-12 履歴（プロジェクトの管理のタブ。B-003）
export function History({ p, onRestored }: { p: ProjectView; onRestored: () => Promise<void> }) {
  const { fail } = useApp();
  const [rows, setRows] = useState<HistoryView[]>([]);
  const [target, setTarget] = useState<HistoryView | null>(null);
  const [busy, setBusy] = useState(false);
  const pw = usePassword(); // BR-33
  useEffect(() => { api.get<HistoryView[]>(`/projects/${p.id}/history`).then(setRows, fail); }, [p.id, fail]);

  async function restore() {
    if (!target) return;
    setBusy(true);
    try {
      await api.post(`/projects/${p.id}/history/${target.id}/restore`, { password: pw.password });
      setTarget(null);
      await onRestored();
    } catch (e) {
      pw.fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex h-full flex-col" data-testid="history">
      <h3 className="m-0 mb-1 text-[16px]">履歴（{rows.length}）</h3>
      <p className="mt-0 text-sub">プロジェクトを直すたびに残した履歴です。前の状態に戻すと、その後の変更は消えます（戻したことも履歴に残ります）。</p>
      <div className="min-h-0 flex-1 overflow-auto">
        <table>
          <thead><tr><th className="w-36">日時</th><th className="w-24">フェーズ</th><th className="w-44">ステップ</th><th>内容</th><th className="w-36" /></tr></thead>
          <tbody>
            {rows.map((h) => (
              <tr key={h.id}>
                <td>{dateTime(h.at)}</td>
                <td><PhaseLabel phase={h.phase} /></td>
                <td>{h.stepName}</td>
                <td>{h.text}</td>
                <td className="text-right">{h.isLatest ? <span className="text-sub">いまの状態</span> : <Button variant="secondary" disabled={p.readOnly} onClick={() => { pw.reset(); setTarget(h); }} className="h-8 px-3 text-[13px]">この状態に戻す</Button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {target && (
        <Dialog title="この状態に戻しますか？" actions={<><Button variant="gray" onClick={() => setTarget(null)}>やめる</Button><Button variant="danger" onClick={restore} disabled={busy || !pw.password}>戻す</Button></>}>
          <dl className="m-0 grid grid-cols-[90px_1fr] gap-y-1">
            <dt className="text-sub">日時</dt><dd className="m-0">{dateTime(target.at)}</dd>
            <dt className="text-sub">フェーズ</dt><dd className="m-0">{target.phase}</dd>
            <dt className="text-sub">ステップ</dt><dd className="m-0">{target.stepName}</dd>
            <dt className="text-sub">内容</dt><dd className="m-0">{target.text}</dd>
          </dl>
          <p className="mb-0 text-[13px] text-sub">この状態より後に行った変更は、現在の状態から削除されます。</p>
          {pw.field}
        </Dialog>
      )}
    </div>
  );
}
