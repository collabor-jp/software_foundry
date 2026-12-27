import type { AppAiSettingView, ProjectView } from '../../../shared/types';
import { useEffect, useState } from 'react';
import { AppAiForm } from './AppAiForm';
import { PROVIDER_NAMES } from './appAiNames';
import { api } from '../api';
import { useApp } from '../components/ui';

// FR-141 保存した接続を取る（API キーは入力済みかどうかだけ。BR-20。B-194）
function useAppAiView(projectId: number): AppAiSettingView | null {
  const { fail } = useApp();
  const [view, setView] = useState<AppAiSettingView | null>(null);
  useEffect(() => {
    const load = async (): Promise<void> => {
      try {
        setView(await api.get<AppAiSettingView>(`/projects/${projectId}/app-ai`));
      } catch (error) {
        fail(error);
      }
    };
    load();
  }, [projectId, fail]);
  return view;
}

// FR-141 作ったアプリの生成 AI の接続（SC-03 の段階「汎用的な機能」と SC-17 の「一般」。B-194）。
// 読むだけで開いたときは、接続先とモデルだけを出す（BR-20）
export function AppAiCard({ project, note, onSaved }: { project: ProjectView; note: string; onSaved: () => Promise<void> }): React.JSX.Element {
  const view = useAppAiView(project.id);
  return (
    <div className="mt-3 rounded-xl border border-line bg-white px-5 py-4" data-testid="app-ai">
      <div className="text-[15px] font-bold">作ったアプリの生成 AI の接続</div>
      <div className="mb-3 mt-1 text-[13px] text-sub">{note}</div>
      {project.readOnly ? (
        <dl className="m-0 grid grid-cols-[140px_1fr] gap-y-2">
          <dt className="text-sub">接続先</dt><dd className="m-0">{view?.provider ? PROVIDER_NAMES[view.provider] : 'まだ入れていません'}</dd>
          <dt className="text-sub">モデル</dt><dd className="m-0">{view?.model ?? '—'}</dd>
        </dl>
      ) : view && <AppAiForm projectId={project.id} view={view} onSaved={onSaved} />}
    </div>
  );
}
