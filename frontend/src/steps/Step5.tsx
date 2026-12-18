import { useCallback, useEffect, useState } from 'react';
import type { JobView, PreviewView, ReviewItemView } from '../../../shared/types';
import { api } from '../api';
import { Button, Req, useApp, type AppCtx } from '../components/ui';
import type { StepProps } from '../projects/ProjectFrame';
import { DocReview } from './DocReview';

// SC-07 5. アプリ作成（実装計画・アプリ作成・動作確認）
export function Step5({ p, reload }: StepProps) {
  const { fail, run, notify } = useApp();
  const [items, setItems] = useState<ReviewItemView[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState('');

  const load = useCallback(async () => {
    try { setItems(await api.get<ReviewItemView[]>(`/projects/${p.id}/reviews/plan`)); } catch (e) { fail(e); }
  }, [p.id, fail]);
  useEffect(() => { void load(); }, [load, p]);

  async function plan() {
    setBusy(true);
    await run('AI が実装計画を立てています', () => api.post(`/projects/${p.id}/plan`));
    setBusy(false);
    await load();
    await reload();
  }
  async function build() {
    setBusy(true);
    const r = await run('AI がアプリを作っています', () => api.post(`/projects/${p.id}/build`));
    setBusy(false);
    notifyBuilt(notify, r, '初版ができました。プレビューで触って確かめてください');
    await reload();
  }
  async function fixPreview() {
    setBusy(true);
    const r = await run('AI がプレビューを直しています', () => api.post(`/projects/${p.id}/preview/fixes`, { text: text.trim() }));
    setBusy(false);
    if (r) setText('');
    notifyBuilt(notify, r, 'プレビューを直しました。もう一度開いて確かめてください');
    await reload();
  }
  async function ok() {
    setBusy(true);
    try { await api.post(`/projects/${p.id}/stage`, { next: 'review' }); } catch (e) { fail(e); }
    setBusy(false);
    await reload();
  }

  if (!items) return null;
  if (p.stage === 0 && items.length === 0) {
    return (
      <div className="flex items-center justify-between rounded-xl border border-line p-5">
        <span>要件定義書・設計書から、AI が実装計画を立てます。</span>
        <Button ai onClick={plan} disabled={busy || p.readOnly}>実装計画を立てる</Button>
      </div>
    );
  }
  if (p.stage === 0) {
    const allChecked = items.length === 3 && items.every((i) => i.checked);
    return <DocReview p={p} kind="plan" reload={async () => { await load(); await reload(); }} last={{ label: 'この実装計画で作る', onClick: build, disabled: busy || !allChecked || p.readOnly }} />;
  }
  if (p.stage === 1) return <p className="text-sub">AI がアプリを作っています。終わるまでお待ちください。</p>;
  return <PreviewCheck p={p} reload={reload} text={text} setText={setText} onFix={fixPreview} onOk={ok} busy={busy} />;
}

// AI が作り終えた知らせ。プレビューが起動しないままなら、バックエンドが返す注意（MSG-35）を出す（FR-64）
export function notifyBuilt(notify: AppCtx['notify'], r: unknown, success: string) {
  if (!r) return;
  const res = (r as JobView).result;
  if (res?.notice === 'warning' && res.message) notify('warning', res.message);
  else notify('success', success);
}

// B-026 プレビューのコンテナを起動して（処理中のモーダル）、返った URL を別のタブで開く
export async function openPreview(p: { id: number }, run: AppCtx['run'], after: () => Promise<void>) {
  // 起動に時間がかかってもポップアップを防がれないよう、押したときに先にタブを開き、起動してから URL を入れる
  const w = window.open('', '_blank');
  w?.document.write('<p style="font-family:sans-serif">プレビューを起動しています…</p>');
  const v = await run('プレビューを起動しています', () => api.post<PreviewView>(`/projects/${p.id}/preview/opened`), { modal: true });
  if (v && 'url' in v) {
    if (w) { w.opener = null; w.location.href = v.url; }
    await after();
  } else w?.close();
}

function PreviewCheck({ p, reload, text, setText, onFix, onOk, busy }: StepProps & { text: string; setText: (s: string) => void; onFix: () => void; onOk: () => void; busy: boolean }) {
  const { fail, run } = useApp();
  return (
    <div>
      <div className="flex gap-4">
        <label className="flex-1">
          <span className="mb-1 block font-bold">プレビューで直したいこと<Req /></span>
          <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="例: 一覧を返却予定日の順に並べる" />
        </label>
        <div className="flex w-56 flex-col gap-2 pt-7">
          <Button ai disabled={!text.trim() || busy} onClick={onFix}>プレビューの修正</Button>
          <Button variant="secondary" disabled={p.readOnly} onClick={() => openPreview(p, run, reload)}>プレビューを開く ↗</Button>
        </div>
      </div>
      <div className="mt-4 flex items-center justify-end gap-3">
        {!p.previewOpened && <span className="text-[13px] text-sub">プレビューを開くと押せます</span>}
        <Button disabled={!p.previewOpened || busy} onClick={onOk}>プレビューの動作確認（OK）</Button>
      </div>
    </div>
  );
}
