import { useEffect, useState } from 'react';
import type { JobEvent, JobSummary, ProjectView } from '../../../shared/types';
import { api } from '../api';
import { useApp } from '../components/ui';
import { dateTime } from '../format';

const STATE = { done: { label: '済み', cls: 'text-[#237B31]' }, failed: { label: '失敗', cls: 'text-[#D91C0B]' }, running: { label: '処理中', cls: 'text-sub' } };

function took(j: JobSummary): string {
  if (!j.finishedAt) return '';
  const sec = Math.max(0, Math.round((Date.parse(j.finishedAt) - Date.parse(j.startedAt)) / 1000));
  return `${Math.floor(sec / 60)} 分 ${sec % 60} 秒`;
}

// SC-18 処理の履歴（プロジェクトの管理のタブ。FR-105・B-047）
export function Jobs({ p }: { p: ProjectView }) {
  const { fail } = useApp();
  const [rows, setRows] = useState<JobSummary[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  const [events, setEvents] = useState<JobEvent[]>([]);
  useEffect(() => { api.get<JobSummary[]>(`/projects/${p.id}/jobs`).then(setRows, fail); }, [p.id, fail]);

  async function toggle(j: JobSummary) {
    if (open === j.id) { setOpen(null); return; }
    try {
      setEvents(j.hasEvents ? await api.get<JobEvent[]>(`/projects/${p.id}/jobs/${j.id}/events`) : []);
      setOpen(j.id);
    } catch (e) {
      fail(e);
    }
  }

  return (
    <div className="flex h-full flex-col" data-testid="jobs">
      <h3 className="m-0 mb-1 text-[16px]">処理の履歴（{rows.length}）</h3>
      <p className="mt-0 text-sub">AI の処理と、そのとき AI が読み書きしたファイルを確かめられます。行を押すと開きます。</p>
      <div className="min-h-0 flex-1 overflow-auto rounded-lg border border-[#D8D9DA]">
        {rows.map((j) => (
          <div key={j.id} className="border-b border-[#EBECED]">
            <button type="button" aria-expanded={open === j.id} onClick={() => toggle(j)} className="flex w-full items-center gap-4 border-none bg-transparent px-4 py-2.5 text-left text-[14px]">
              <span aria-hidden="true" className="w-3 text-sub">{open === j.id ? '▼' : '▶'}</span>
              <span className="whitespace-nowrap text-sub">{dateTime(j.startedAt)}</span>
              <span className="flex-1 font-bold">{j.title}</span>
              <span className={`whitespace-nowrap text-[12px] font-bold ${STATE[j.status].cls}`}>{STATE[j.status].label}</span>
              <span className="w-20 whitespace-nowrap text-right text-sub">{took(j)}</span>
            </button>
            {j.error && <div className="px-4 pb-2 pl-11 text-[13px] text-[#D91C0B]">{j.error}</div>}
            {open === j.id && (
              <div className="mx-4 mb-3 rounded-md bg-[#1E1E1E] px-3.5 py-2.5 font-mono text-[13px] leading-[1.6]">
                {events.length ? events.map((e) => (
                  <div key={e.id} className={e.level === 'line' ? 'text-white' : 'pl-6 text-[#B5B8BA]'}>
                    <span className="text-[#8A9096]">{e.at.slice(11, 19)}</span> {e.text}
                  </div>
                )) : <div className="text-[#B5B8BA]">細かい内容の記録はありません</div>}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
