import { useCallback, useEffect, useState } from 'react';
import type { PreviewView, ReviewItemView } from '../../../shared/types';
import { api } from '../api';
import { Foot, Button, Check, Req, useApp, type AppCtx } from '../components/ui';
import type { StepProps } from '../projects/ProjectFrame';
import { DocReview } from './DocReview';

// SC-07 5. アプリ作成（実装計画・アプリ作成・動作確認・修正）
export function Step5({ p, reload }: StepProps) {
  const { fail, run } = useApp();
  const [items, setItems] = useState<ReviewItemView[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState('');

  const load = useCallback(async () => {
    try { setItems(await api.get<ReviewItemView[]>(`/projects/${p.id}/reviews/plan`)); } catch (e) { fail(e); }
  }, [p.id, fail]);
  useEffect(() => { void load(); }, [load, p]);

  async function plan() {
    setBusy(true);
    await run('実装計画の作成', () => api.post(`/projects/${p.id}/plan`));
    setBusy(false);
    await load();
    await reload();
  }
  async function build() {
    setBusy(true);
    await run('アプリの作成', () => api.post(`/projects/${p.id}/build`));
    setBusy(false);
    await reload();
  }
  async function fixPreview() {
    setBusy(true);
    const r = await run('アプリの修正', () => api.post(`/projects/${p.id}/preview/fixes`, { text: text.trim() }));
    setBusy(false);
    if (r) setText('');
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
    return <DocReview p={p} kind="plan" reload={async () => { await load(); await reload(); }} last={{ label: 'この実装計画で作る', onClick: build, disabled: busy || p.readOnly }} />;
  }
  if (p.stage === 1) return <p className="text-sub">AI がアプリを作っています。終わるまでお待ちください。</p>;
  return <PreviewCheck p={p} reload={reload} text={text} setText={setText} onFix={fixPreview} onOk={ok} busy={busy} />;
}

// B-026 プレビューのコンテナを起動して（処理中のモーダル）、返った URL を別のタブで開く
export async function openPreview(p: { id: number }, run: AppCtx['run'], after: () => Promise<void>) {
  // 起動に時間がかかってもポップアップを防がれないよう、押したときに先にタブを開き、起動してから URL を入れる
  const w = window.open('', '_blank');
  w?.document.write('<p style="font-family:sans-serif">プレビューを起動しています…</p>');
  const v = await run('プレビューの起動', () => api.post<PreviewView>(`/projects/${p.id}/preview/opened`), { modal: true });
  if (v && 'url' in v) {
    if (w) { w.opener = null; w.location.href = v.url; }
    await after();
  } else w?.close();
}

function PreviewCheck({ p, reload, text, setText, onFix, onOk, busy }: StepProps & { text: string; setText: (s: string) => void; onFix: () => void; onOk: () => void; busy: boolean }) {
  const { run } = useApp();
  // B-125 押し間違いを防ぐ画面だけの確認で、記録しない。直してプレビューを開き直すまでは外す（BR-09 の判定はバックエンド）
  const [checked, setChecked] = useState(false);
  useEffect(() => { if (!p.previewOpened) setChecked(false); }, [p.previewOpened]);
  return (
    <div>
      <div className="flex gap-4">
        <label className="flex-1">
          <span className="mb-1 block font-bold">アプリで直したいこと<Req /></span>
          <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="例: 一覧を返却予定日の順に並べる" />
        </label>
        <div className="flex w-56 flex-col gap-2 pt-7">
          <Button variant="secondary" disabled={p.readOnly} onClick={() => openPreview(p, run, reload)}>プレビューを開く ↗</Button>
          <Button ai disabled={!text.trim() || busy} onClick={onFix}>アプリの修正</Button>
        </div>
      </div>
      <div className="mt-4">
        <Check label={<>アプリの動作を確かめた<Req /></>} checked={checked && p.previewOpened} onChange={setChecked} disabled={!p.previewOpened || p.readOnly} />
        {!p.previewOpened && <div className="mt-1 text-[13px] text-sub">プレビューを開いて動作確認をしてください</div>}
      </div>
      <Foot>
        <Button disabled={!p.previewOpened || !checked || busy} onClick={onOk}>次へ</Button>
      </Foot>
    </div>
  );
}
