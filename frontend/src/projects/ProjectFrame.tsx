import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { ProjectView } from '../../../shared/types';
import { api, ApiError } from '../api';
import { Button, Dialog, Stepper, useApp } from '../components/ui';
import { PHASE_LABEL } from '../format';
import { History } from './History';
import { Step1 } from '../steps/Step1';
import { Step2 } from '../steps/Step2';
import { Step3 } from '../steps/Step3';
import { Step4 } from '../steps/Step4';
import { Step5 } from '../steps/Step5';
import { Step6 } from '../steps/Step6';
import { ReviewStage, TestStage } from '../steps/ReviewTest';
import { ReleaseStage } from '../steps/Release';

const STEPS = ['情報入力', '企画インタビュー', 'プロトタイピング', '要件定義・設計', 'アプリ作成', 'アプリ改善'];
const PHASES = [{ phase: '0→1' as const, steps: [1, 2, 3] }, { phase: '1→10' as const, steps: [4, 5] }, { phase: '10→100' as const, steps: [6] }];

export interface StepProps { p: ProjectView; reload: () => Promise<void>; }

// SC-02 プロジェクトの中（共通の枠）
export function ProjectFrame({ id }: { id: number }) {
  const { fail, notify, navigate } = useApp();
  const [p, setP] = useState<ProjectView | null>(null);
  const [folded, setFolded] = useState(false);
  const [history, setHistory] = useState(false);
  const [confirm3, setConfirm3] = useState(false);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    try {
      const v = await api.get<ProjectView>(`/projects/${id}`);
      setP(v);
      window.dispatchEvent(new CustomEvent('factory:crumb', { detail: v.appName }));
    } catch (e) {
      fail(e);
      navigate('/');
    }
  }, [id, fail, navigate]);
  useEffect(() => { void reload(); return () => { window.dispatchEvent(new CustomEvent('factory:crumb', { detail: null })); }; }, [reload]);

  if (!p) return null;

  async function advance() {
    if (!p) return;
    setBusy(true);
    try {
      const v = await api.post<ProjectView>(`/projects/${id}/advance`);
      if (p.step >= 5) notify('success', `版 ${v.releasedVersion} をリリースしました`);
      setConfirm3(false);
      await reload();
    } catch (e) {
      fail(e);
      await reload();
    } finally {
      setBusy(false);
    }
  }

  const stageNames = p.stageNames;
  const props: StepProps = { p, reload };
  let body: ReactNode;
  if ((p.step === 5 || p.step === 6) && p.stage === 3) body = <ReviewStage {...props} />;
  else if ((p.step === 5 || p.step === 6) && p.stage === 4) body = <TestStage {...props} />;
  else if ((p.step === 5 || p.step === 6) && p.stage === 5) body = <ReleaseStage {...props} />;
  else body = [<Step1 {...props} />, <Step2 {...props} />, <Step3 {...props} />, <Step4 {...props} />, <Step5 {...props} />, <Step6 {...props} />][p.step - 1];

  // 一番下のボタンの帯：「内容をチェックする ✓」（1. だけ）と「次のステップへ進む →」（最後の段階だけ）
  const lastStage = p.step === 1 || (p.step === 2 && p.stage === 2) || (p.step === 3 && p.stage === 1) || ((p.step === 5 || p.step === 6) && p.stage === 5);
  const showBar = p.step !== 4 && lastStage;
  const onAdvance = () => (p.step === 3 ? setConfirm3(true) : advance());

  return (
    <div className="flex items-start gap-4">
      <aside className={`sticky top-[88px] shrink-0 rounded-xl border border-line bg-white ${folded ? 'w-16 px-2 py-4' : 'w-[280px] p-4'}`} aria-label="フェーズとステップ">
        <div className="mb-2 flex items-center justify-between">
          {!folded && <span className="text-[14px] font-bold">フェーズとステップ</span>}
          <button type="button" className="h-7 w-7 cursor-pointer rounded-full bg-bg text-sub" onClick={() => setFolded(!folded)} aria-label={folded ? 'メニューを開く' : 'メニューを畳む'}>{folded ? '›' : '‹'}</button>
        </div>
        {PHASES.map((ph) => (
          <div key={ph.phase} className="mb-2">
            {!folded && <div className="mb-1 mt-2 text-[14px] font-bold text-sub">{PHASE_LABEL[ph.phase]}</div>}
            {ph.steps.map((s) => {
              const now = s === p.step;
              const done = s < p.step;
              return (
                <div key={s} className={`flex items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] ${now ? 'bg-primary font-bold text-white' : ''}`} aria-current={now ? 'step' : undefined} title={STEPS[s - 1]}>
                  <span className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[12px] font-bold ${now ? 'bg-white text-primary' : done ? 'bg-selected text-green' : 'bg-divider text-faint'}`}>{done ? '✓' : s}</span>
                  {!folded && <span className={!now && !done ? 'text-faint' : ''}>{STEPS[s - 1]}</span>}
                </div>
              );
            })}
          </div>
        ))}
        <div className="mt-3 border-t border-line pt-3">
          <Button variant="gray" onClick={() => setHistory(true)} className={folded ? 'w-12 px-0' : 'w-full'}>{folded ? '履' : `履歴（${p.historyCount}）`}</Button>
          {!folded && <p className="mb-0 mt-2 text-[12px] text-sub">終えたステップには戻れません。前の状態に戻すときは「履歴」から戻します。</p>}
        </div>
      </aside>

      <section className="flex h-[calc(100vh-137px)] min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-line bg-white">
        {history ? (
          <History p={p} onClose={() => setHistory(false)} onRestored={async () => { setHistory(false); await reload(); }} />
        ) : (
          <>
            <div className="flex-1 overflow-auto p-6">
              {p.readOnly && <div className="mb-4 rounded-lg border border-warn bg-[#FFF6EB] px-4 py-2 font-bold text-warn-text" data-testid="readonly">読むだけで開いています（作った人: {p.ownerName}）</div>}
              {stageNames.length > 0 && <div className="mb-3"><Stepper names={stageNames} current={p.step === 4 ? Math.min(p.stage, 3) : p.stage} /></div>}
              {p.guide && <div className="mb-5 rounded-lg border border-line bg-white px-4 py-2.5 text-[13px]" data-testid="guide"><b>ガイド：</b>{p.guide}</div>}
              <fieldset disabled={p.readOnly} className="m-0 min-w-0 border-0 p-0">{body}</fieldset>
            </div>
            {showBar && (
              <div className="flex items-center justify-between border-t border-line px-6 py-3">
                <div>{p.step === 1 && <CheckButton p={p} reload={reload} />}</div>
                <Button onClick={onAdvance} disabled={p.readOnly || !p.canAdvance || busy}>次のステップへ進む →</Button>
              </div>
            )}
          </>
        )}
      </section>

      {confirm3 && (
        <Dialog title="プロトタイピングを終えますか？" actions={<><Button variant="gray" onClick={() => setConfirm3(false)}>もう少し直す</Button><Button onClick={advance} disabled={busy}>確認</Button></>}>
          <dl className="m-0 grid grid-cols-[120px_1fr] gap-y-1">
            <dt className="text-sub">版の数</dt><dd className="m-0">版 {p.protoVersion}</dd>
            <dt className="text-sub">デザインシステム</dt><dd className="m-0">{DS[p.designSystem ?? 'spindle']}</dd>
            <dt className="text-sub">直した回数</dt><dd className="m-0">{Math.max(p.protoVersion - 1, 0)} 回</dd>
          </dl>
          {p.prototypeUrl && <p className="mb-0"><a href={p.prototypeUrl} target="_blank" rel="noreferrer">プロトタイプを開く ↗</a></p>}
        </Dialog>
      )}
    </div>
  );
}

export const DS: Record<string, string> = { apple: 'Human Interface Guidelines', material: 'Material Design', digital: 'デジタル庁 Design System', spindle: 'Spindle' };

function CheckButton({ p, reload }: StepProps) {
  const { run, notify, fail } = useApp();
  return (
    <Button variant="secondary" disabled={p.readOnly} onClick={async () => {
      if (p.checkError.length) {
        fail(new ApiError(422, '必須項目（プロジェクト名・アプリ名）を正しく入れると進めます', p.checkError));
        window.dispatchEvent(new CustomEvent('factory:show-errors'));
        return;
      }
      const r = await run('内容をチェックしています', () => api.post(`/projects/${p.id}/check`));
      if (r) notify('success', '内容をチェックしました。次のステップへ進めます');
      await reload();
    }}>内容をチェックする ✓</Button>
  );
}
