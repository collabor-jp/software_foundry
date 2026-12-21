import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { JobView, Phase, ProjectView, StepIntro } from '../../../shared/types';
import { api } from '../api';
import { Button, Dialog, JobModal, JobProgress, Stepper, useApp, AiBlocked, FootSlot } from '../components/ui';
import { PHASE_LABEL } from '../format';
import { Manage } from './Manage';
import { Step1 } from '../steps/Step1';
import { Step2 } from '../steps/Step2';
import { Step3 } from '../steps/Step3';
import { Step4 } from '../steps/Step4';
import { Step5 } from '../steps/Step5';
import { Step6 } from '../steps/Step6';
import { ReviewStage, TestStage } from '../steps/ReviewTest';
import { ReleaseStage } from '../steps/Release';

const STEPS = ['初期設定・情報入力', '企画インタビュー', 'プロトタイピング', '要件定義・設計', 'アプリ作成', 'アプリ改善'];
const PHASES = [{ phase: '0→1' as const, steps: [1, 2, 3] }, { phase: '1→10' as const, steps: [4, 5] }, { phase: '10→100' as const, steps: [6] }];

export interface StepProps { p: ProjectView; reload: () => Promise<void>; }

// SC-02 プロジェクトの中（共通の枠）
export function ProjectFrame({ id, manage, manageTab }: { id: number; manage: boolean; manageTab?: string }) {
  const { fail, navigate, jobOpen } = useApp();
  const [p, setP] = useState<ProjectView | null>(null);
  const [folded, setFolded] = useState(false);
  const [confirm3, setConfirm3] = useState(false);
  const [busy, setBusy] = useState(false);
  const [introAgain, setIntroAgain] = useState(false);
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);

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

  // FR-104 canAdvance（バックエンドが判定）が同じステップのまま false から true に変わったら、紙吹雪を出す（B-045）
  const prev = useRef<{ step: number; canAdvance: boolean } | null>(null);
  const [pendingBurst, setPendingBurst] = useState<number | null>(null);
  const [burst, setBurst] = useState<{ spots: number; key: number } | null>(null);
  const endBurst = useCallback(() => setBurst(null), []);
  useEffect(() => {
    if (!p) return;
    const was = prev.current;
    prev.current = { step: p.step, canAdvance: p.canAdvance };
    if (!p.canAdvance) setPendingBurst(null);
    else if (was && was.step === p.step && !was.canAdvance && !p.readOnly && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) setPendingBurst(p.step);
  }, [p]);
  // 処理中のモーダルの後ろで出ると見えないため、「OK」で閉じてから出す
  useEffect(() => {
    if (pendingBurst === null || jobOpen) return;
    setBurst({ spots: pendingBurst, key: Date.now() });
    setPendingBurst(null);
  }, [pendingBurst, jobOpen]);

  // FR-101 手動で進めているときも、開き直したら動いている処理の処理中のモーダルを出し直す（作った人だけ。B-120）
  const [resumeId, setResumeId] = useState<number | null>(null);
  const autoRunning = p?.autoStatus === 'running' || p?.autoStatus === 'stopping';
  useEffect(() => {
    if (p?.runningJobId && !p.readOnly && !autoRunning && !jobOpen) setResumeId((id) => id ?? p.runningJobId);
  }, [p, autoRunning, jobOpen]);
  const endResume = useCallback(async () => { setResumeId(null); await reload(); }, [reload]);

  if (!p) return null;

  async function advance() {
    if (!p) return;
    setBusy(true);
    try {
      await api.post<ProjectView>(`/projects/${id}/advance`);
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
  // 段階の画面はバックエンドの stageKey で選ぶ（5. と 6. で段階の番号が違う。B-135）
  if (p.stageKey === 'review') body = <ReviewStage {...props} />;
  else if (p.stageKey === 'test') body = <TestStage {...props} />;
  else if (p.stageKey === 'release') body = <ReleaseStage {...props} />;
  else body = [<Step1 {...props} />, <Step2 {...props} />, <Step3 {...props} />, <Step4 {...props} />, <Step5 {...props} />, <Step6 {...props} />][p.step - 1];

  // 一番下のボタンの帯：ステップの画面が <Foot> で出す部品と、「次のステップへ進む →」（最後の段階だけ。B-085・B-125）
  const lastStage = (p.step === 1 && p.stage === stageNames.length - 1) || (p.step === 2 && p.stage === 3) || (p.step === 3 && p.stage === 3) || p.stageKey === 'release';
  const showAdvance = p.step !== 4 && lastStage;
  // FR-09 1. の段階「プロジェクト名・アプリ名」では、接続の注意を出さない（B-076・B-082）
  const showAiNotice = !p.aiReady && !(p.step === 1 && p.stage === 0);
  const onAdvance = () => (p.step === 3 ? setConfirm3(true) : advance());
  // FR-114 自動モードで進めているあいだは、作った人には自動モードの処理中のモーダルを出す（B-058）
  const autoActive = (p.autoStatus === 'running' || p.autoStatus === 'stopping') && !p.readOnly;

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
                <div key={s} className={`flex items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] ${folded ? 'flex-col' : ''} ${now ? 'bg-primary font-bold text-white' : ''}`} aria-current={now ? 'step' : undefined} title={STEPS[s - 1]}>
                  <span className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[12px] font-bold ${now ? 'bg-white text-primary' : done ? 'bg-selected text-green' : 'bg-divider text-faint'}`}>{done ? '✓' : s}</span>
                  {!folded && <span className={`flex-1 ${!now && !done ? 'text-faint' : ''}`}>{STEPS[s - 1]}</span>}
                  {/* B-125 「説明を見る」は、いまのステップの行にだけ出す（ほかのステップの説明は開かない） */}
                  {now && !manage && <IntroLink folded={folded} onClick={() => setIntroAgain(true)} />}
                </div>
              );
            })}
          </div>
        ))}
        {!folded && <p className="mb-0 mt-3 border-t border-line pt-3 text-[12px] text-sub">終えたステップには戻れません。前の状態に戻すときは、ヘッダーの「プロジェクトの管理」の「履歴」から戻します。</p>}
      </aside>

      <section className="relative flex h-[calc(100vh-137px)] min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-line bg-white">
        {burst && !manage && <Confetti key={burst.key} spots={burst.spots} onEnd={endBurst} />}
        {manage ? (
          <Manage key={manageTab} tab={manageTab} p={p} reload={reload} onClose={() => navigate(`/projects/${id}`)} onRestored={async () => { navigate(`/projects/${id}`); await reload(); }} />
        ) : (
          <>
            <div className="pj flex flex-1 flex-col overflow-auto p-6">
              {p.readOnly && <div className="mb-4 rounded-lg border border-warn bg-[#FFF6EB] px-4 py-2 font-bold text-warn-text" data-testid="readonly">読むだけで開いています（作った人: {p.ownerName}）</div>}
              {stageNames.length > 0 && <div className="mb-3"><Stepper names={stageNames} current={p.step === 4 ? Math.min(p.stage, stageNames.length - 1) : p.stage} /></div>}
              <AutoNotice p={p} reload={reload} />
              {p.guide && <div className="mb-5 rounded-lg border border-line bg-white px-4 py-2.5 text-[13px]"><span data-testid="guide"><b>ガイド：</b>{p.guide}</span></div>}
              {showAiNotice && <div className="mb-4 rounded-lg border border-warn bg-[#FFF6EB] px-4 py-2 font-bold text-warn-text" data-testid="ai-not-ready">生成 AI の接続が確認できていません。管理者に設定を頼んでください</div>} {/* MSG-E43（FR-09。B-082・B-110） */}
              <AiBlocked.Provider value={!p.aiReady}>
                <FootSlot.Provider value={{ el: slot, readOnly: p.readOnly }}>
                  {/* B-125 中身（4.・5. の全文と表示など）を枠の高さいっぱいに伸ばせるよう、縦に並べて残りの高さを渡す */}
                  <fieldset disabled={p.readOnly} className="m-0 flex min-w-0 flex-[1_0_auto] flex-col border-0 p-0">{body}</fieldset>
                </FootSlot.Provider>
              </AiBlocked.Provider>
            </div>
            {/* B-125 ボタンの帯。段階を移るボタンを右下に、その段階の操作を左端に置く。置くボタンがないときは出さない */}
            <div className="hidden items-center gap-2 border-t border-line px-6 py-3 has-[button]:flex" data-testid="action-bar">
              <div ref={setSlot} className="contents" />
              {showAdvance && <Button nav className="ml-auto" onClick={onAdvance} disabled={p.readOnly || !p.canAdvance || busy}>次のステップへ進む →</Button>}
            </div>
          </>
        )}
      </section>

      {/* FR-103 ステップのはじめの説明。自動で出すかはバックエンドが決める（BR-31） */}
      {autoActive && !manage && <AutoModal id={id} onEnd={reload} />}
      {resumeId !== null && !autoActive && <ResumeModal jobId={resumeId} onEnd={endResume} />}

      {!manage && !autoActive && (p.showIntro || introAgain) && (
        <IntroDialog intro={p.intro} phase={p.phase} ok={introAgain ? '閉じる' : '始める'} busy={busy}
          onClose={async () => {
            if (introAgain) { setIntroAgain(false); return; }
            setBusy(true);
            try { await api.post<ProjectView>(`/projects/${id}/intro`); } catch (e) { fail(e); } finally { setBusy(false); }
            await reload();
          }} />
      )}

      {confirm3 && (
        <Dialog title="プロトタイピングの終了確認" actions={<><Button variant="gray" onClick={() => setConfirm3(false)}>もう少し直す</Button><Button onClick={advance} disabled={busy}>確認</Button></>}>
          {/* FR-47 いまの版のプロトタイプを開いて確かめたかを主に示す（B-042） */}
          {p.previewOpened
            ? <p className="mt-0" data-testid="proto-opened">いまの版のプロトタイプを開いて確かめました。</p>
            : (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-warn px-3.5 py-3" data-testid="proto-not-opened">
                <span className="flex-1 font-bold text-warn-text">まだいまの版のプロトタイプを開いていません。開いて確かめてください</span>
                <PrototypeLink p={p} reload={reload} />
              </div>
            )}
          <p className="mb-0 text-[13px] text-sub">足りない機能や細かい直しは、4. 要件定義・設計や 10→100 で足せます。</p>
        </Dialog>
      )}
    </div>
  );
}

// FR-114 自動モードを止める（処理が動いていれば、その処理が終わってから止まる）
async function stopAuto(id: number): Promise<void> {
  await api.post<ProjectView>(`/projects/${id}/auto/stop`);
}

// FR-114 自動モードの処理中のモーダル。プロジェクトと動いている処理を 1 秒ごとに取り直し、止まるか質問を待つと閉じる（B-058）
function AutoModal({ id, onEnd }: { id: number; onEnd: () => Promise<void> }) {
  const { fail } = useApp();
  const [v, setV] = useState<ProjectView | null>(null);
  const [job, setJob] = useState<JobView | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const pv = await api.get<ProjectView>(`/projects/${id}`);
        if (!alive) return;
        setV(pv);
        if (pv.autoStatus !== 'running' && pv.autoStatus !== 'stopping') { void onEnd(); return; }
        if (pv.runningJobId) { const j = await api.get<JobView>(`/jobs/${pv.runningJobId}`); if (alive) setJob(j); }
      } catch (e) { fail(e); }
      if (alive) timer = setTimeout(tick, 1000);
    };
    timer = setTimeout(tick, 0);
    return () => { alive = false; clearTimeout(timer); };
  }, [id, onEnd, fail]);

  async function stop() {
    setBusy(true);
    try { await stopAuto(id); setV((x) => (x ? { ...x, autoStatus: 'stopping' } : x)); } catch (e) { fail(e); }
    setBusy(false);
  }
  const stageName = v?.stageNames[v.stage];
  return (
    <Dialog title="自動モードで進めています" width={560}>
      <div data-testid="auto-modal">
        <p className="mb-3 mt-0 text-center font-bold" data-testid="auto-now">いま: {v ? `${v.step}. ${v.stepName}${stageName ? `（${stageName}）` : ''}` : '準備しています'}</p>
        <JobProgress job={job} />
        <div className="mt-4 flex items-center justify-end gap-3">
          {v?.autoStatus === 'stopping'
            ? <span className="text-[13px] font-bold text-sub" data-testid="auto-stopping">いまの処理が終わったら止めます</span>
            : <Button variant="gray" onClick={stop} disabled={busy}>自動モードを止める</Button>}
        </div>
      </div>
    </Dialog>
  );
}

// FR-101 開き直したときの処理中のモーダル。1 秒ごとに取り直し、終わったら「OK」で閉じる。開いたときにもう終わっていれば出さない（B-120）
function ResumeModal({ jobId, onEnd }: { jobId: number; onEnd: () => Promise<void> }) {
  const { fail } = useApp();
  const [job, setJob] = useState<JobView | null>(null);
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let first = true;
    const tick = async () => {
      try {
        const j = await api.get<JobView>(`/jobs/${jobId}`);
        if (!alive) return;
        if (first && j.status !== 'running') { void onEnd(); return; }
        first = false;
        setJob(j);
        if (j.status !== 'running') return;
      } catch (e) { fail(e); void onEnd(); return; }
      timer = setTimeout(tick, 1000);
    };
    void tick();
    return () => { alive = false; clearTimeout(timer); };
  }, [jobId, onEnd, fail]);
  if (!job) return null;
  return <JobModal job={job} title={job.title} onClose={() => { void onEnd(); }} />;
}

// FR-114 自動モードの知らせ（ステップの画面の上。リリースすると出さない）
function AutoNotice({ p, reload }: StepProps) {
  const { fail } = useApp();
  if (!p.autoStatus || p.step > 5) return null;
  const text = {
    running: '自動モードで進めています',
    stopping: '自動モードで進めています',
    waiting: '自動モード：質問に答えると、自動で続きます',
    stopped: `自動モードを止めました（${p.autoReason ?? ''}）。ここから手で続けます`,
    done: '自動モード：デプロイしました。公開した URL を開いて確かめ、✓ を付けてリリースしてください',
  }[p.autoStatus];
  return (
    <div className={`mb-4 flex items-center gap-3 rounded-lg border px-4 py-2 font-bold ${p.autoStatus === 'stopped' ? 'border-warn bg-[#FFF6EB] text-warn-text' : 'border-primary bg-selected text-green'}`} data-testid="auto-notice">
      <span className="flex-1">{text}</span>
      {p.autoStatus === 'waiting' && !p.readOnly && (
        <Button variant="gray" onClick={() => { stopAuto(p.id).then(reload, fail); }}>自動モードを止める</Button>
      )}
    </div>
  );
}

const CONFETTI_COLORS = ['#298737', '#8BC34A', '#FFC107', '#FF7043', '#29B6F6', '#AB47BC'];
const CONFETTI_PER_SPOT = 24;
const CONFETTI_MS = 2500;

// FR-104 枠の下端の、ステップの番号の数だけの箇所から紙吹雪を吹き出す。操作は止めず、読み上げない（B-045）
function Confetti({ spots, onEnd }: { spots: number; onEnd: () => void }) {
  useEffect(() => { const t = setTimeout(onEnd, CONFETTI_MS); return () => clearTimeout(t); }, [onEnd]);
  const pieces = useMemo(() => Array.from({ length: spots * CONFETTI_PER_SPOT }, (_, i) => {
    const angle = (Math.random() - 0.5) * 1.4;
    const size = () => `${6 + Math.floor(Math.random() * 5)}px`;
    return {
      left: `${((Math.floor(i / CONFETTI_PER_SPOT) + 1) * 100) / (spots + 1)}%`, width: size(), height: size(),
      background: CONFETTI_COLORS[i % CONFETTI_COLORS.length], animationDelay: `${Math.round(Math.random() * 120)}ms`,
      '--dx': `${Math.round(Math.sin(angle) * 260)}px`, '--up': `${-Math.round(220 + Math.random() * 200)}px`, '--r': `${Math.round(360 + Math.random() * 540)}deg`,
    };
  }), [spots]);
  return (
    <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden" aria-hidden="true" data-testid="confetti" data-spots={spots}>
      {pieces.map((s, i) => <span key={i} className="confetti-piece" style={s as CSSProperties} />)}
    </div>
  );
}

// FR-103 いまのステップの説明を開き直す。畳んだメニューでは小さな「?」にする（B-125）
function IntroLink({ folded, onClick }: { folded: boolean; onClick: () => void }) {
  return folded
    ? <button type="button" className="h-5 w-5 cursor-pointer rounded-full border border-white bg-transparent p-0 text-[12px] font-bold leading-none text-white" aria-label="説明を見る" title="説明を見る" onClick={onClick}>?</button>
    : <button type="button" className="cursor-pointer whitespace-nowrap border-0 bg-transparent p-0 text-[12px] font-normal text-white underline" onClick={onClick}>説明を見る</button>;
}

// 確認のダイアログと見分けられるように、ヘッダーを緑にし、段階の流れを縦の線でつなぐ（B-044）
function IntroDialog({ intro, phase, ok, busy, onClose }: { intro: StepIntro; phase: Phase; ok: string; busy: boolean; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30" role="dialog" aria-modal="true" aria-label={intro.title} data-testid="intro">
      <div className="flex max-h-[90vh] w-[560px] flex-col overflow-hidden rounded-2xl bg-white shadow-xl">
        <div className="bg-primary px-6 py-4 text-white">
          <div className="text-[12px]">{PHASE_LABEL[phase]}</div>
          <div className="text-[18px] font-bold">{intro.title}</div>
        </div>
        <div className="flex flex-col gap-3.5 overflow-auto px-6 py-5">
          <p className="m-0">{intro.summary}</p>
          <div className="font-bold">流れ</div>
          <ol className="m-0 list-none p-0">
            {intro.flow.map((f, i) => (
              <li key={f.name} className="flex gap-3">
                <div className="flex flex-col items-center">
                  <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-selected text-[13px] font-bold text-green">{i + 1}</span>
                  {i < intro.flow.length - 1 && <span className="min-h-2 w-0.5 flex-1 bg-selected" />}
                </div>
                <div className="pb-2.5">
                  <div className="font-bold">{f.name}</div>
                  <div className="text-[13px] text-sub">{f.text}</div>
                </div>
              </li>
            ))}
          </ol>
          <div className="rounded-lg bg-bg px-3.5 py-2.5 text-[13px]">次のステップへ進むには: {intro.done}</div>
        </div>
        <div className="flex justify-end px-6 pb-5"><Button onClick={onClose} disabled={busy}>{ok}</Button></div>
      </div>
    </div>
  );
}

const PROTO_WAIT_MS = 60_000;
const PROTO_NOT_OPENED = 'プロトタイプを開けませんでした。少し待ってから、もう一度「プロトタイプを開く ↗」を押してください'; // MSG-E53（画面で判断する）

// FR-43 押したときに空のタブを開き（後から開くとポップアップとして止められるため）、開けるようになるまで処理中のモーダルで待つ（B-132）
export function PrototypeLink({ p, reload }: StepProps) {
  const { fail } = useApp();
  const [waiting, setWaiting] = useState<{ started: number; error: boolean } | null>(null);
  const [now, setNow] = useState(Date.now());
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []); // StrictMode の付け直しでも true に戻す
  if (!p.prototypeUrl) return null;
  const url = p.prototypeUrl;

  async function open() {
    const tab = window.open('about:blank', '_blank');
    if (tab) tab.opener = null;
    const started = Date.now();
    const ready = () => fetch(url, { method: 'HEAD', credentials: 'same-origin' }).then((r) => r.ok, () => false);
    let shown = false;
    while (!(await ready())) {
      if (!alive.current) { tab?.close(); return; }
      if (Date.now() - started >= PROTO_WAIT_MS) { tab?.close(); setWaiting({ started, error: true }); return; }
      if (!shown) { shown = true; setWaiting({ started, error: false }); }
      setNow(Date.now());
      await new Promise((r) => setTimeout(r, 1000));
    }
    if (tab) tab.location.href = url;
    else window.open(url, '_blank', 'noopener');
    setWaiting(null);
    if (!p.readOnly) api.post(`/projects/${p.id}/prototype/opened`).then(reload, fail);
  }

  const sec = waiting ? Math.floor((now - waiting.started) / 1000) : 0;
  return (
    <>
      <button type="button" onClick={open} disabled={!!waiting && !waiting.error} className="inline-flex h-10 cursor-pointer items-center justify-center rounded-full border-0 bg-selected px-4 font-bold text-green">プロトタイプを開く ↗</button>
      {waiting && (
        <Dialog title="プロトタイプを開く" actions={waiting.error ? <Button onClick={() => setWaiting(null)}>閉じる</Button> : undefined}>
          <div className="flex flex-col items-center gap-3 py-2" data-testid="proto-waiting">
            {waiting.error
              ? <p className="m-0 font-bold text-error">{PROTO_NOT_OPENED}</p>
              : (
                <>
                  <span aria-hidden="true" className="h-12 w-12 animate-spin rounded-full border-4 border-selected border-t-primary" />
                  <span className="text-[14px] text-sub">経過 {Math.floor(sec / 60)} 分 {sec % 60} 秒</span>
                  <span className="font-bold text-green">プロトタイプを準備しています</span>
                </>
              )}
          </div>
        </Dialog>
      )}
    </>
  );
}

export function CheckButton({ p }: StepProps) {
  return <Button ai variant="secondary" disabled={p.readOnly} onClick={() => window.dispatchEvent(new CustomEvent('factory:check'))}>内容をチェックする ✓</Button>;
}
