import { useCallback, useEffect, useState } from 'react';
import type { ProjectCard, ProjectView } from '../../../shared/types';
import { api } from '../api';
import { Button, PhaseLabel, useApp } from '../components/ui';

// SC-01 プロジェクトの一覧
export function ProjectList() {
  const { fail, navigate, notify } = useApp();
  const [cards, setCards] = useState<ProjectCard[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [archived, setArchived] = useState(false); // FR-100 アーカイブを表示
  const load = useCallback(() => { api.get<ProjectCard[]>(`/projects${archived ? '?archived=1' : ''}`).then(setCards, fail); }, [fail, archived]);
  useEffect(load, [load]);

  async function restore(c: ProjectCard) {
    try {
      await api.post(`/projects/${c.id}/restore`);
      notify('success', `「${c.appName}」を一覧に戻しました`); // MSG-82
      load();
    } catch (e) {
      fail(e);
    }
  }

  async function create() {
    setBusy(true);
    try {
      const p = await api.post<ProjectView>('/projects');
      navigate(`/projects/${p.id}`);
    } catch (e) {
      fail(e);
      setBusy(false);
    }
  }

  return (
    <section>
      <div className="mb-5 flex items-end justify-between">
        <div>
          <h1 className="m-0 text-[24px]">プロジェクト</h1>
          <p className="m-0 mt-1 text-sub">アプリ原案と業務データから、業務アプリを作り、使い始め、改善し続けます。</p>
        </div>
        <div className="flex items-center gap-4">
          <label className="flex cursor-pointer items-center gap-2"><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} className="h-5 w-5 accent-primary" />アーカイブを表示</label>
          <Button onClick={create} disabled={busy}>＋ 新しいプロジェクト</Button>
        </div>
      </div>
      {cards && cards.length === 0 && <p className="text-faint">{archived ? 'アーカイブしたプロジェクトはありません。' : 'まだプロジェクトがありません。「＋ 新しいプロジェクト」から始めます。'}</p>}
      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))' }}>
        {cards?.map((c) => (
          <article key={c.id} className="rounded-xl border border-line bg-white p-5" data-testid="project-card">
            <PhaseLabel phase={c.phase} label={c.phaseLabel} />
            <h2 className="mb-0.5 mt-2 overflow-hidden text-ellipsis whitespace-nowrap text-[17px]">{c.appName}</h2>
            <div className="text-[12px] text-sub">プロジェクト名 {c.folder || '（まだありません）'}・始めた日 {c.startedOn}</div>
            <div className="my-3 flex gap-1" aria-label="進み具合">
              {c.stepsDone.map((d, i) => <span key={i} className={`h-1.5 flex-1 rounded-full ${d ? 'bg-primary' : i + 1 === c.step ? 'bg-progress' : 'bg-line'}`} />)}
            </div>
            <div className="text-[13px]">いまのステップ: {c.stepName}</div>
            <div className="text-[12px] text-sub">{c.note}</div>
            <div className="mt-3 flex justify-end">{archived
              ? <Button variant="secondary" onClick={() => restore(c)}>戻す</Button>
              : <Button variant="secondary" onClick={() => navigate(`/projects/${c.id}`)}>選択</Button>}</div>
          </article>
        ))}
      </div>
    </section>
  );
}
