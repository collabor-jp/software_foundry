import { useState } from 'react';
import type { DesignSystem, FixNeedsLayout } from '../../../shared/types';
import { api } from '../api';
import { Foot, Button, Req, useApp } from '../components/ui';
import { PrototypeLink, type StepProps } from '../projects/ProjectFrame';

export const SYSTEMS: { key: DesignSystem; name: string; by: string; url: string }[] = [
  { key: 'apple', name: 'Human Interface Guidelines', by: 'Apple', url: 'https://developer.apple.com/design/human-interface-guidelines' },
  { key: 'material', name: 'Material Design', by: 'Google', url: 'https://m3.material.io' },
  { key: 'digital', name: 'Design System', by: 'デジタル庁', url: 'https://design.digital.go.jp' },
  { key: 'spindle', name: 'Spindle', by: 'CyberAgent', url: 'https://spindle.ameba.design' },
];
const LAYOUTS = ['結論＋3つの根拠', '比較表', 'Before / After', 'ステップ型', '分岐フロー', 'ガントチャート', 'スイムレーン', '2軸マトリクス', '折れ線グラフ', '横棒ランキング', '階層ツリー', '課題→対策型', 'ダッシュボード', '検索＋テーブル', 'カンバン', 'ステップフォーム', '一覧＋詳細', 'カレンダー', '承認ワークフロー', 'ステータス表示'];

// SC-05 3. プロトタイピング（段階は デザインシステムの選択 → プロトタイプの作成 → プロトタイプの修正。B-131）
export function Step3({ p, reload }: StepProps) {
  const { run, fail } = useApp();
  const [ds, setDs] = useState<DesignSystem | null>(p.designSystem ?? SYSTEMS[0].key); // FR-41 最初は先頭を選んでおく（B-097）
  const [choosing, setChoosing] = useState(false); // 段階「プロトタイプの修正」で、デザインシステムを選び直しているとき
  const [text, setText] = useState('');
  const [layouts, setLayouts] = useState<number[] | null>(null);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);

  async function call(fn: () => Promise<unknown>) {
    setBusy(true);
    try { await fn(); } catch (e) { fail(e); }
    setBusy(false);
    await reload();
  }
  // FR-41・FR-42 段階を移る（B-131）
  const choose = (d: DesignSystem | null) => call(() => api.put(`/projects/${p.id}/design-system`, { designSystem: d }));
  const toFix = () => call(() => api.post(`/projects/${p.id}/prototype/next`));
  async function create() {
    setBusy(true);
    await run('プロトタイプの作成', () => api.post(`/projects/${p.id}/prototype`));
    setBusy(false);
    await reload();
  }
  // FR-46 直した内容を残したまま、デザインシステムだけを変える
  async function change() {
    if (!ds) return;
    setBusy(true);
    const r = await run('プロトタイプの作成', () => api.post(`/projects/${p.id}/prototype/design-system`, { designSystem: ds }));
    setBusy(false);
    if (r) setChoosing(false);
    await reload();
  }
  async function fix(layout?: string) {
    setBusy(true);
    const r = await run('プロトタイプの修正', () => api.post<FixNeedsLayout | { jobId: number }>(`/projects/${p.id}/prototype/fixes`, { text: text.trim(), layout }));
    setBusy(false);
    if (r && 'needsLayout' in (r as object)) {
      setLayouts((r as FixNeedsLayout).suggested);
      return;
    }
    if (r) { setText(''); setLayouts(null); setAll(false); }
    await reload();
  }

  if (p.stage === 1) {
    const sys = SYSTEMS.find((x) => x.key === p.designSystem);
    return p.protoVersion === 0 ? (
      <div data-testid="proto-create">
        <p className="mt-0">デザインシステム: <b>{sys ? `${sys.name}（${sys.by}）` : '—'}</b></p>
        <p className="mb-0 text-[13px] text-sub">「プロトタイプの作成」を押すと、AI が企画書からプロトタイプを作ります。</p>
        <Foot left={<Button variant="gray" disabled={busy} onClick={() => choose(null)}>← デザインシステムを選び直す</Button>}>
          <Button ai disabled={busy} onClick={create}>プロトタイプの作成</Button>
        </Foot>
      </div>
    ) : (
      <div data-testid="proto-create">
        <p className="mt-0">プロトタイプの版 {p.protoVersion} ができました。別のタブで開いて触ってみてください。</p>
        <PrototypeLink p={p} reload={reload} />
        <Foot><Button disabled={busy} onClick={toFix}>次へ</Button></Foot>
      </div>
    );
  }

  if (p.stage === 0 || choosing) {
    const first = p.stage === 0;
    return (
      <div>
        <h3 className="mb-3 mt-0 text-[15px]">作るアプリのデザインシステム<Req /></h3>
        <div className="grid grid-cols-4 gap-4" data-testid="design-systems">
          {SYSTEMS.map((s) => (
            <div key={s.key} role="radio" aria-checked={ds === s.key} tabIndex={0} onClick={() => setDs(s.key)} onKeyDown={(e) => e.key === 'Enter' && setDs(s.key)}
              className={`cursor-pointer rounded-xl border p-4 ${ds === s.key ? 'border-primary bg-selected' : 'border-line bg-white'}`}>
              <div className="font-bold">{s.name}</div>
              <div className="text-[13px] text-sub">{s.by}</div>
              <a href={s.url} target="_blank" rel="noreferrer" className="text-[13px]" onClick={(e) => e.stopPropagation()}>参照 ↗</a>
            </div>
          ))}
        </div>
        <Foot left={!first && <Button variant="gray" onClick={() => setChoosing(false)}>← 変えずに戻る</Button>}>
          {first
            ? <Button disabled={!ds || busy} onClick={() => choose(ds)}>次へ</Button>
            : <Button ai disabled={!ds || busy || ds === p.designSystem} onClick={change}>デザインシステムを変える</Button>}
        </Foot>
      </div>
    );
  }

  const tooLong = text.length > 4000;
  return (
    <div>
      <div className="mb-2 text-[13px] text-sub">いまの版: <b className="text-ink">版 {p.protoVersion}</b></div>
      <div className="flex gap-4">
        <label className="flex-1">
          <span className="mb-1 block font-bold">直したいこと<Req /></span>
          <textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} aria-invalid={tooLong} placeholder="例: 返却予定日を過ぎた行を赤くする" />
          {tooLong && <span className="text-[13px] text-error">4,000 文字までにしてください</span>}
        </label>
        <div className="flex w-56 flex-col gap-2 pt-7">
          <Button ai disabled={!text.trim() || tooLong || busy || !!layouts} onClick={() => fix()}>プロトタイプの修正</Button>
          <PrototypeLink p={p} reload={reload} />
        </div>
      </div>
      {layouts && (
        <div className="mt-4 rounded-xl border border-line p-4" data-testid="layouts">
          <div className="mb-2 font-bold">画面構成を選んでください</div>
          <div className="grid grid-cols-3 gap-2">
            {(all ? LAYOUTS.map((_, i) => i) : layouts).map((i) => (
              <button key={i} type="button" disabled={busy} onClick={() => fix(LAYOUTS[i])}
                className={`cursor-pointer rounded-xl border bg-white p-3 text-left ${i === layouts[0] ? 'border-2 border-primary' : 'border-line'}`}>
                <span className="mr-1 text-[12px] font-bold text-green">{i === layouts[0] ? 'AI のおすすめ' : layouts.includes(i) ? 'AI の候補' : ''}</span>
                <span className="text-sub">{i + 1}.</span> {LAYOUTS[i]}
              </button>
            ))}
          </div>
          <div className="mt-2 flex justify-between">
            <Button variant="gray" onClick={() => setAll(!all)}>{all ? 'おすすめだけを見る' : 'すべての型を見る'}</Button>
            <Button variant="gray" onClick={() => { setLayouts(null); setAll(false); }}>やめる</Button>
          </div>
        </div>
      )}
      <Foot left={<Button variant="gray" onClick={() => setChoosing(true)}>← デザインシステムを選び直す</Button>} />
    </div>
  );
}
