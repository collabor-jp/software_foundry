import { useCallback, useEffect, useState } from 'react';
import type { FindingAction, FindingKind, FindingView, ReviewRange, ReviewTarget, TestCaseKind, TestCaseView, TestResultView, TestStatus, TraceRow } from '../../../shared/types';
import { api } from '../api';
import { Button, Check, Dialog, Empty, Tabs, useApp } from '../components/ui';
import type { StepProps } from '../projects/ProjectFrame';

function useFindings(p: StepProps['p'], kind: FindingKind) {
  const { fail } = useApp();
  const [list, setList] = useState<FindingView[]>([]);
  const load = useCallback(async () => {
    try { setList((await api.get<FindingView[]>(`/projects/${p.id}/findings`)).filter((f) => f.kind === kind)); } catch (e) { fail(e); }
  }, [p.id, kind, fail]);
  useEffect(() => { void load(); }, [load, p]);
  return { list, load };
}

// 直した後の結果のピル（B-089）。修正済みは緑、修正できずは注意の色、修正しない（B-NNN）は灰色
function ResultPill({ f }: { f: FindingView }) {
  const color = f.action === 'skip' ? 'bg-divider text-sub' : f.result === '修正できず' ? 'bg-[#FFF6EB] text-warn-text' : 'bg-selected text-green';
  return <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-[12px] font-bold ${color}`} data-testid="result-pill">{f.result}</span>;
}

// 対処（「修正」「修正しない」）。直した後は結果のピル。レビューとテストで共通
function ActionCell({ f, value, readOnly, onPick }: { f: FindingView; value: FindingAction; readOnly: boolean; onPick: (a: FindingAction) => void }) {
  if (f.result) return <ResultPill f={f} />;
  return (
    <>
      <div className="flex gap-1" role="radiogroup" aria-label={`${f.code} の対処`}>
        {(['fix', 'skip'] as const).map((a) => (
          <button key={a} type="button" role="radio" aria-checked={value === a} disabled={!f.editable || readOnly}
            onClick={() => onPick(a)}
            className={`h-8 cursor-pointer rounded-full px-3 text-[13px] font-bold disabled:cursor-not-allowed ${value === a ? 'bg-primary text-white' : 'bg-divider text-sub'} ${!f.editable ? 'opacity-60' : ''}`}>
            {a === 'fix' ? '修正' : '修正しない'}
          </button>
        ))}
      </div>
      {f.isAcceptance && <div className="mt-1 text-[12px] text-sub">受け入れ条件は「修正」のまま変えられません</div>}
    </>
  );
}

// 指摘の表（番号・内容・理由・対処）。レビューで使う
function FindingsTable({ p, kind, list, reload, load, done, nextLabel, onNext, note }: StepProps & { kind: FindingKind; list: FindingView[]; load: () => Promise<void>; done: boolean; nextLabel: string; onNext: () => void; note?: string }) {
  const { run } = useApp();
  const [actions, setActions] = useState<Record<number, FindingAction>>({});
  const [busy, setBusy] = useState(false);
  const choose = (f: FindingView) => actions[f.id] ?? f.action;
  const open = list.some((f) => f.result === null);

  async function apply() {
    setBusy(true);
    await run(kind === 'review' ? 'レビューの指摘の修正' : 'テストの結果の修正',
      () => api.post(`/projects/${p.id}/findings/apply`, { kind, actions: list.filter((f) => f.editable).map((f) => ({ id: f.id, action: choose(f) })) }));
    setBusy(false);
    setActions({});
    await load();
    await reload();
  }

  return (
    <div>
      {note && <p className="mb-3 mt-0 text-[13px] text-sub" data-testid="review-previous">{note}</p>}
      {list.length === 0 ? <Empty>指摘はありませんでした。</Empty> : (
        <table data-testid={`findings-${kind}`}>
          <thead><tr>{kind === 'review' && <th className="w-44">分類</th>}<th className="w-20">番号</th><th>内容</th><th>理由</th><th className="w-64">対処</th></tr></thead>
          <tbody>
            {list.map((f) => (
              <tr key={f.id} data-code={f.code}>
                {kind === 'review' && <td>{f.categoryName}</td>}
                <td className="font-bold">{f.code}</td>
                <td>{f.text}</td>
                <td className="text-sub">{f.why}</td>
                <td><ActionCell f={f} value={choose(f)} readOnly={p.readOnly} onPick={(a) => setActions({ ...actions, [f.id]: a })} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="foot flex justify-end gap-2">
        {/* BR-41 もう一度のレビューで指摘が残れば、もう一度「修正する」か、残したまま「次へ」を選べる（B-101） */}
        {open && <Button ai onClick={apply} disabled={busy || p.readOnly}>修正する</Button>}
        {done && <Button onClick={onNext} disabled={p.readOnly}>{nextLabel}</Button>}
      </div>
    </div>
  );
}

// SC-08 段階「レビュー」
export function ReviewStage({ p, reload }: StepProps) {
  const { run, fail } = useApp();
  const { list, load } = useFindings(p, 'review');
  const [busy, setBusy] = useState(false);
  const started = p.reviewRound > 0;
  const prev = p.reviewPrevious;
  // BR-12 6. は対象を 1 つ以上と、差分の範囲を選ぶ。5. はいつもすべて（B-092）
  const canPick = p.step === 6;
  const [kinds, setKinds] = useState<ReviewTarget[]>(['code', 'security']);
  const [range, setRange] = useState<ReviewRange>('release');
  const [skipping, setSkipping] = useState(false);
  const toggle = (k: ReviewTarget, on: boolean) => setKinds((ks) => (on ? [...ks, k] : ks.filter((x) => x !== k)));

  async function start() {
    setBusy(true);
    await run('レビュー', () => api.post(`/projects/${p.id}/review`, canPick ? { kinds, range } : {}));
    setBusy(false);
    await load();
    await reload();
  }
  // BR-12 6. は、レビューを始める前ならスキップしてテストに進める（B-095）
  async function skip() {
    setSkipping(false);
    try { await api.post(`/projects/${p.id}/review/skip`); } catch (e) { fail(e); }
    await reload();
  }
  async function next() {
    try { await api.post(`/projects/${p.id}/stage`, { next: 'test' }); } catch (e) { fail(e); }
    await reload();
  }

  return (
    <div>
      {!started && (
        <div className="flex items-start justify-between rounded-xl border border-line p-5">
          <div>
            <div className="mb-2 font-bold">レビューの対象</div>
            <div className="flex flex-col gap-1">
              <Check label="コードのレビュー" checked={!canPick || kinds.includes('code')} onChange={(v) => toggle('code', v)} disabled={!canPick || p.readOnly} />
              <Check label="セキュリティのレビュー" checked={!canPick || kinds.includes('security')} onChange={(v) => toggle('security', v)} disabled={!canPick || p.readOnly} />
            </div>
            {canPick && kinds.length === 0 && <p className="mb-0 mt-1 text-[13px] text-error">レビューの対象を 1 つ以上選んでください</p>}
            {canPick && (
              <fieldset className="mt-4 border-0 p-0">
                <legend className="mb-2 font-bold">差分の範囲</legend>
                <div className="flex flex-col gap-1">
                  {([['release', '前にリリースした版から'], ['improvement', 'いまの修正だけ'], ['all', 'すべてのコード']] as [ReviewRange, string][]).map(([k, l]) => (
                    <label key={k} className="inline-flex cursor-pointer items-center gap-2"><input type="radio" name="reviewRange" className="accent-primary" checked={range === k} onChange={() => setRange(k)} disabled={p.readOnly} />{l}</label>
                  ))}
                </div>
              </fieldset>
            )}
          </div>
          <div className="flex items-start gap-2">
            {canPick && <Button variant="secondary" onClick={() => setSkipping(true)} disabled={busy || p.readOnly}>スキップ（テストへ進む）</Button>}
            <Button ai onClick={start} disabled={busy || p.readOnly || (canPick && kinds.length === 0)}>レビューを始める</Button>
          </div>
        </div>
      )}
      {skipping && (
        <Dialog title="レビューのスキップ" actions={<><Button variant="secondary" onClick={() => setSkipping(false)}>やめる</Button><Button onClick={skip}>スキップする</Button></>}>
          <p className="my-0">コードとセキュリティのレビューをしないで、テストに進みます。見つからないままの問題が残るおそれがあります。</p>
        </Dialog>
      )}
      {started && <FindingsTable p={p} reload={reload} kind="review" list={list} load={load} done={p.reviewDone} nextLabel="次へ" onNext={next} note={prev ? `もう一度レビューしました。前の回の指摘 ${prev.total} 件のうち、直ったもの ${prev.fixed} 件・残ったもの ${prev.left} 件・修正しないもの ${prev.skipped} 件です。` : undefined} />}
    </div>
  );
}

const QUADRANTS = [
  { q: 'Q1', title: '小さなコードが正しく動くか', how: '自動', tests: ['コンポーネントテスト', 'コンポーネント統合テスト', 'API テスト'] },
  { q: 'Q2', title: 'ビジネスの期待どおりに動くか', how: '自動＋手動', tests: ['機能テスト', '実例', 'ユーザーストーリーテスト', 'UX テスト', 'シミュレーション'] },
  { q: 'Q3', title: 'ユーザーにとって使いものになるか', how: '手動', tests: ['探索的テスト', 'ユーザビリティテスト', '受け入れテスト（いつも含める）'] },
  { q: 'Q4', title: '製品の品質特性を満たすか', how: 'ツール', tests: ['スモークテスト', '非機能テスト（ユーザビリティを除く）'] },
];
const FIXED = ['受け入れテスト（いつも含める）', 'スモークテスト'];

// SC-09 段階「テスト」。「テストの作成」→ テストケースを確かめる →「テストの実行」→ 同じ表に行ごとの結果（B-090・B-103）
export function TestStage({ p, reload }: StepProps) {
  const { run, fail } = useApp();
  const [busy, setBusy] = useState(false);

  async function create() {
    setBusy(true);
    await run('テストの作成', () => api.post(`/projects/${p.id}/tests`, { tests: FIXED, limited: false }));
    setBusy(false);
    await reload();
  }
  async function next() {
    try { await api.post(`/projects/${p.id}/stage`, { next: 'release' }); } catch (e) { fail(e); }
    await reload();
  }

  if (p.testsCreated || p.testRound > 0) return <TestCases p={p} reload={reload} onNext={next} />;
  return (
    <div>
      {p.step === 6 && <div className="mb-3"><Check label="今回の修正が影響する範囲に限ったテストだけにする（10→100）" checked={false} onChange={() => undefined} disabled /></div>}
      <p className="mt-0 text-[13px] text-sub">いまは、受け入れテスト（いつも含める）のほかのテストは選べません。スモークテストも含めます（ほかのテストを選べるようにするのは 10→100 で対応します）。</p>
      <div className="grid grid-cols-2 gap-3" data-testid="quadrants">
        {QUADRANTS.map((q) => (
          <div key={q.q} className="rounded-xl border border-line p-4">
            <div className="font-bold">{q.q} {q.title}<span className="ml-2 text-[12px] font-normal text-sub">（{q.how}）</span></div>
            <div className="mt-2 flex flex-col gap-1">
              {q.tests.map((t) => <Check key={t} label={t} checked={FIXED.includes(t)} onChange={() => undefined} disabled />)}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-4 flex justify-end"><Button ai onClick={create} disabled={busy || p.readOnly}>テストの作成</Button></div>
    </div>
  );
}

// 結果のピル（B-103）。通過は緑、通らない・テストなしは赤、未実施は灰色
const STATUS: Record<TestStatus | 'notRun', { label: string; cls: string }> = {
  passed: { label: '通過', cls: 'bg-selected text-green' },
  failed: { label: '通らない', cls: 'bg-[#FDECEA] text-[#B3261E]' },
  missing: { label: 'テストなし', cls: 'bg-[#FDECEA] text-[#B3261E]' },
  notRun: { label: '未実施', cls: 'bg-divider text-sub' },
};
function StatusPill({ s }: { s: TestStatus | 'notRun' }) {
  return <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-[12px] font-bold ${STATUS[s].cls}`} data-testid="status-pill">{STATUS[s].label}</span>;
}

// FR-123 トレーサビリティマトリクス（テストの段階のタブと、リリースの段階のダイアログ。B-103）
export function TraceTable({ projectId }: { projectId: number }) {
  const { fail } = useApp();
  const [rows, setRows] = useState<TraceRow[] | null>(null);
  useEffect(() => { api.get<TraceRow[]>(`/projects/${projectId}/traceability`).then(setRows, fail); }, [projectId, fail]);
  if (!rows) return null;
  return (
    <table data-testid="traceability">
      <thead><tr><th className="w-40">要件 ID</th><th>受け入れ条件</th><th className="w-28">テストケース</th><th className="w-36">種類</th><th className="w-28">状態</th></tr></thead>
      <tbody>
        {rows.length === 0 && <tr><td colSpan={5} className="text-faint">受け入れ条件はありません</td></tr>}
        {rows.map((r) => (
          <tr key={r.code} data-code={r.code}>
            <td>{r.requirements.join('・') || '—'}</td>
            <td><b>{r.code}</b> {r.text}</td>
            <td>{r.testCase ?? '—'}</td>
            <td>{r.kind === 'acceptance' ? '受け入れテスト' : 'スモークテスト'}</td>
            <td><StatusPill s={r.status} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// FR-115・FR-116・FR-75 テストケースを種類ごとのタブで確かめ、流した後は同じ表に行ごとの結果と対処を出す。
// テストケースは読むだけ。直すのは 4. の受け入れ条件とテスト項目（BR-38。B-102・B-103）
const CASE_TABS: { key: TestCaseKind; name: string }[] = [{ key: 'acceptance', name: '受け入れテスト' }, { key: 'smoke', name: 'スモークテスト' }];
type Tab = TestCaseKind | 'trace';
function TestCases({ p, reload, onNext }: StepProps & { onNext: () => void }) {
  const { run, fail, jobOpen } = useApp();
  const ran = p.testRound > 0;
  const [cases, setCases] = useState<TestCaseView[]>([]);
  const [results, setResults] = useState<TestResultView[]>([]);
  const [tab, setTab] = useState<Tab>('acceptance');
  const [actions, setActions] = useState<Record<number, FindingAction>>({});
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState(false); // 流し終わったら、処理中のダイアログを閉じた後にまとめを出す（FR-122）
  const load = useCallback(async () => {
    try {
      if (ran) setResults(await api.get<TestResultView[]>(`/projects/${p.id}/test-results`));
      else setCases(await api.get<TestCaseView[]>(`/projects/${p.id}/test-cases`));
    } catch (e) { fail(e); }
  }, [p.id, ran, fail]);
  useEffect(() => { void load(); }, [load, p]);

  async function execute() {
    setBusy(true);
    const done = await run('テストの実行', () => api.post(`/projects/${p.id}/tests/run`));
    setBusy(false);
    if (done) setSummary(true);
    await reload();
  }
  const findings = results.flatMap((r) => (r.finding ? [r.finding] : []));
  const choose = (f: FindingView) => actions[f.id] ?? f.action;
  async function apply() {
    setBusy(true);
    const done = await run('テストの結果の修正',
      () => api.post(`/projects/${p.id}/findings/apply`, { kind: 'test', actions: findings.filter((f) => f.editable).map((f) => ({ id: f.id, action: choose(f) })) }));
    setBusy(false);
    setActions({});
    if (done) setSummary(true);
    await load();
    await reload();
  }

  const count = (k: TestCaseKind) => (ran ? results : cases).filter((c) => c.kind === k).length;
  const tabs = [...CASE_TABS.map((t) => ({ key: t.key as Tab, label: `${t.name}（${count(t.key)}）` })), { key: 'trace' as Tab, label: 'トレーサビリティ' }];
  const open = findings.some((f) => f.result === null);
  return (
    <div>
      <Tabs label="テストの種類" value={tab} onChange={setTab} tabs={tabs} />
      <div className="mt-3">
        {tab === 'trace' ? <TraceTable key={`${p.testRound}-${p.updatedAt}`} projectId={p.id} /> : ran ? (
          <table data-testid="test-cases">
            <thead><tr><th className="w-20">番号</th><th>確かめること</th><th className="w-28">結果</th><th>理由</th><th className="w-64">対処</th></tr></thead>
            <tbody>
              {results.filter((r) => r.kind === tab).map((r) => (
                <tr key={r.id} data-code={r.code}>
                  <td className="font-bold">{r.code}</td>
                  <td className="whitespace-pre-wrap">{!r.listed && r.status !== 'missing' ? `一覧にないテスト: ${r.text}` : r.text}</td>
                  <td><StatusPill s={r.status} /></td>
                  <td className="text-sub">{r.status === 'passed' ? '' : r.why}</td>
                  <td>{r.finding ? <ActionCell f={r.finding} value={choose(r.finding)} readOnly={p.readOnly} onPick={(a) => setActions({ ...actions, [r.finding!.id]: a })} /> : <span className="text-faint">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table data-testid="test-cases">
            <thead><tr><th className="w-24">番号</th><th>確かめること</th></tr></thead>
            <tbody>
              {cases.filter((c) => c.kind === tab).length === 0 && <tr><td colSpan={2} className="text-faint">テストケースはありません</td></tr>}
              {cases.filter((c) => c.kind === tab).map((c) => (
                <tr key={c.code} data-code={c.code}>
                  <td className="font-bold">{c.code}</td>
                  <td className="whitespace-pre-wrap">{c.text}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div className="foot flex justify-end gap-2">
        {!ran && <Button ai onClick={execute} disabled={busy || p.readOnly}>テストの実行</Button>}
        {ran && open && <Button ai onClick={apply} disabled={busy || p.readOnly}>修正する</Button>}
        {ran && p.testDone && <Button onClick={onNext} disabled={p.readOnly}>次へ</Button>}
      </div>
      {summary && !jobOpen && ran && results.length > 0 && (
        <Dialog title="テストの結果" actions={<Button onClick={() => setSummary(false)}>閉じる</Button>}>
          <table data-testid="test-summary">
            <thead><tr><th>種類</th><th>通過</th><th>通らない</th><th>テストなし</th></tr></thead>
            <tbody>
              {CASE_TABS.map((t) => {
                const n = (s: TestStatus) => results.filter((r) => r.kind === t.key && r.status === s).length;
                return <tr key={t.key} data-kind={t.key}><td className="font-bold">{t.name}</td><td className="font-bold text-green">{n('passed')}</td><td className="font-bold text-[#B3261E]">{n('failed')}</td><td className="font-bold text-[#B3261E]">{n('missing')}</td></tr>;
              })}
            </tbody>
          </table>
        </Dialog>
      )}
    </div>
  );
}
