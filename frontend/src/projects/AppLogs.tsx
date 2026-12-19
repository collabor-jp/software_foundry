import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppLogView, ProjectView } from '../../../shared/types';
import { api } from '../api';
import { Button, useApp } from '../components/ui';

// SC-20 公開中のアプリのログ（プロジェクトの管理のタブ。FR-112・B-060）
export function AppLogs({ p }: { p: ProjectView }) {
  const { fail } = useApp();
  const [view, setView] = useState<AppLogView | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const load = useCallback(() => api.get<AppLogView>(`/projects/${p.id}/app-logs`).then(setView, fail), [p.id, fail]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; }, [view]);

  const empty = !view ? '' : !view.deployed ? 'まだデプロイしていません' : view.lines.length ? '' : 'ログはまだありません';
  return (
    <div data-testid="app-logs">
      <div className="mb-4 flex items-center gap-3">
        <p className="m-0 flex-1 text-[13px] text-sub">公開中のアプリが出したログの最後の 500 行です。デプロイで入れ替えると、前の版のログはここから消えます。</p>
        <Button variant="gray" onClick={load}>読み直す</Button>
      </div>
      <div ref={box} className="h-[480px] overflow-auto rounded-md bg-[#1E1E1E] px-3.5 py-2.5 font-mono text-[13px] leading-[1.6]">
        {empty ? <div className="text-[#B5B8BA]">{empty}</div> : view?.lines.map((l, i) => (
          <div key={i} className="whitespace-pre-wrap break-all text-white"><span className="text-[#8A9096]">{l.at.slice(0, 19).replace('T', ' ')}</span> {l.text}</div>
        ))}
      </div>
    </div>
  );
}
