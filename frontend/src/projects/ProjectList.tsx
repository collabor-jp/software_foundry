import { useEffect, useState } from 'react';
import type { ProjectCard, ProjectView } from '../../../shared/types';
import { api } from '../api';
import { Button, PhaseLabel, useApp } from '../components/ui';

// SC-01 プロジェクトの一覧
export function ProjectList() {
  const { fail, navigate } = useApp();
  const [cards, setCards] = useState<ProjectCard[] | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.get<ProjectCard[]>('/projects').then(setCards, fail); }, [fail]);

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
        <Button onClick={create} disabled={busy}>＋ 新しいプロジェクト</Button>
      </div>
      {cards && cards.length === 0 && <p className="text-faint">まだプロジェクトがありません。「＋ 新しいプロジェクト」から始めます。</p>}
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
            <div className="mt-3 flex justify-end"><Button variant="secondary" onClick={() => navigate(`/projects/${c.id}`)}>開いて続ける</Button></div>
          </article>
        ))}
      </div>
    </section>
  );
}
