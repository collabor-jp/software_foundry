import { Button, Req, useApp } from '../components/ui';
import { useCallback, useState } from 'react';
import type { AppAiSettingView } from '../../../shared/types';
import { PROVIDER_NAMES } from './appAiNames';
import { api } from '../api';

const FIELD = 'mb-1 block font-bold';
const STAMP_LENGTH = 16;
interface Form { provider: string; endpoint: string; apiKey: string; model: string }
const formOf = (view: AppAiSettingView): Form => ({ provider: view.provider ?? 'anthropic', endpoint: view.endpoint ?? '', apiKey: '', model: view.model ?? '' });
function stateText(saved: boolean, view: AppAiSettingView): string {
  if (saved) {
    return '保存しました。';
  }
  if (view.updatedAt) {
    return `保存しました（${view.updatedAt.slice(0, STAMP_LENGTH).replace('T', ' ')}）`;
  }
  return 'まだ入れていません';
}

// FR-141 作ったアプリの生成 AI の接続の入力欄（docs/design-features.md SC-17 の入力項目。B-194）。
// 入力の判定と保存はバックエンド。API キーは保存した後は伏せ字で、値を受け取らない（BR-20）
export function AppAiForm({ projectId, view, onSaved }: { projectId: number; view: AppAiSettingView; onSaved: () => Promise<void> }): React.JSX.Element {
  const { fail } = useApp();
  const [form, setForm] = useState<Form>(() => formOf(view));
  const [current, setCurrent] = useState(view);
  const [busy, setBusy] = useState(false);
  const onField = useCallback((event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>): void => {
    const { name, value } = event.target;
    setForm((prev) => ({ ...prev, [name]: value }));
  }, []);
  const save = useCallback(async (): Promise<void> => {
    setBusy(true);
    try {
      const next = await api.put<AppAiSettingView>(`/projects/${projectId}/app-ai`, form);
      setCurrent(next);
      setForm(formOf(next));
      await onSaved();
    } catch (error) {
      fail(error);
    }
    setBusy(false);
  }, [projectId, form, onSaved, fail]);
  const saved = current.updatedAt !== view.updatedAt;
  return (
    <>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3">
        <label className="block"><span className={FIELD}>接続先<Req /></span>
          <select name="provider" className="w-full" value={form.provider} onChange={onField}>
            <option value="anthropic">{PROVIDER_NAMES.anthropic}</option><option value="foundry">{PROVIDER_NAMES.foundry}</option>
          </select>
        </label>
        {form.provider === 'foundry' && (
          <label className="block"><span className={FIELD}>エンドポイント<Req /></span>
            <input type="text" name="endpoint" className="w-full" placeholder="https://（ゲートウェイ）/proxyanthropic" value={form.endpoint} onChange={onField} />
          </label>
        )}
        <label className="block"><span className={FIELD}>API キー<Req /></span>
          <input type="password" name="apiKey" className="w-full" autoComplete="off" placeholder={current.hasKey ? '●●●●●●●●（保存済み）' : ''} value={form.apiKey} onChange={onField} />
        </label>
        <label className="block"><span className={FIELD}>モデル<Req /></span>
          <input type="text" name="model" className="w-full" placeholder="例: claude-sonnet-5-5" value={form.model} onChange={onField} />
        </label>
      </div>
      <div className="mt-3 flex items-center gap-3">
        <span className={`flex-1 text-[13px] ${saved ? 'text-green' : 'text-sub'}`} data-testid="app-ai-state">{stateText(saved, current)}</span>
        <Button disabled={busy} onClick={save}>保存する</Button>
      </div>
    </>
  );
}
