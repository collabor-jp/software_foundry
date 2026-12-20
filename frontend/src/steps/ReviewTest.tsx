import { useCallback, useEffect, useState } from 'react';
import type { FindingAction, FindingKind, FindingView, ReviewRange, ReviewTarget, TestCaseKind, TestCaseView } from '../../../shared/types';
import { api } from '../api';
import { Button, Check, Dialog, Empty, Req, Tabs, useApp } from '../components/ui';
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

// 指摘の表（番号・内容・理由・対処）。レビューとテストで共通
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
                <td>
                  {f.result ? <ResultPill f={f} /> : (
                    <div className="flex gap-1" role="radiogroup" aria-label={`${f.code} の対処`}>
                      {(['fix', 'skip'] as const).map((a) => (
                        <button key={a} type="button" role="radio" aria-checked={choose(f) === a} disabled={!f.editable || p.readOnly}
                          onClick={() => setActions({ ...actions, [f.id]: a })}
                          className={`h-8 cursor-pointer rounded-full px-3 text-[13px] font-bold disabled:cursor-not-allowed ${choose(f) === a ? 'bg-primary text-white' : 'bg-divider text-sub'} ${!f.editable ? 'opacity-60' : ''}`}>
                          {a === 'fix' ? '修正' : '修正しない'}
                        </button>
                      ))}
                    </div>
                  )}
                  {f.isAcceptance && !f.result && <div className="mt-1 text-[12px] text-sub">受け入れ条件は「修正」のまま変えられません</div>}
                </td>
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

// SC-09 段階「テスト」。「テストの作成」→ テストケースを確かめて直す →「テストの実行」→ 結果の表（B-090）
export function TestStage({ p, reload }: StepProps) {
  const { run, fail } = useApp();
  const { list, load } = useFindings(p, 'test');
  const [busy, setBusy] = useState(false);
  const started = p.testRound > 0;

  async function create() {
    setBusy(true);
    await run('テストの作成', () => api.post(`/projects/${p.id}/tests`, { tests: FIXED, limited: false }));
    setBusy(false);
    await reload();
  }
  async function execute() {
    setBusy(true);
    await run('テストの実行', () => api.post(`/projects/${p.id}/tests/run`));
    setBusy(false);
    await load();
    await reload();
  }
  async function next() {
    try { await api.post(`/projects/${p.id}/stage`, { next: 'release' }); } catch (e) { fail(e); }
    await reload();
  }

  if (started) return <FindingsTable p={p} reload={reload} kind="test" list={list} load={load} done={p.testDone} nextLabel="次へ" onNext={next} />;
  if (p.testsCreated) return <TestCases p={p} reload={reload} busy={busy} onRun={execute} />;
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

// FR-115 テストケースを種類ごとのタブで確かめて直す。受け入れテストは直すだけ、スモークテストは足す・直す・消す（BR-38）
const CASE_TABS: { key: TestCaseKind; name: string }[] = [{ key: 'acceptance', name: '受け入れテスト' }, { key: 'smoke', name: 'スモークテスト' }];
const MAX_CASE_TEXT = 1000;
function TestCases({ p, busy, onRun }: StepProps & { busy: boolean; onRun: () => void }) {
  const { fail } = useApp();
  const [cases, setCases] = useState<TestCaseView[]>([]);
  const [tab, setTab] = useState<TestCaseKind>('acceptance');
  const [editing, setEditing] = useState<{ code: string | null; text: string } | null>(null); // code が null なら足す
  const [removing, setRemoving] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const loadCases = useCallback(async () => {
    try { setCases(await api.get<TestCaseView[]>(`/projects/${p.id}/test-cases`)); } catch (e) { fail(e); }
  }, [p.id, fail]);
  useEffect(() => { void loadCases(); }, [loadCases]);

  async function save() {
    if (!editing) return;
    setSaving(true);
    try {
      if (editing.code) await api.put(`/projects/${p.id}/test-cases/${editing.code}`, { text: editing.text.trim() });
      else await api.post(`/projects/${p.id}/test-cases`, { text: editing.text.trim() });
      setEditing(null);
      await loadCases();
    } catch (e) { fail(e); }
    setSaving(false);
  }
  async function remove() {
    if (!removing) return;
    setSaving(true);
    try { await api.delete(`/projects/${p.id}/test-cases/${removing}`); setRemoving(null); await loadCases(); } catch (e) { fail(e); }
    setSaving(false);
  }

  const shown = cases.filter((c) => c.kind === tab);
  const tooLong = (editing?.text.length ?? 0) > MAX_CASE_TEXT;
  return (
    <div>
      <Tabs label="テストの種類" value={tab} onChange={setTab} tabs={CASE_TABS.map((t) => ({ key: t.key, label: `${t.name}（${cases.filter((c) => c.kind === t.key).length}）` }))} />
      {tab === 'smoke' && <div className="mt-3 flex justify-end"><Button variant="secondary" className="h-8 px-3 text-[13px]" disabled={p.readOnly} onClick={() => setEditing({ code: null, text: '' })}>＋ スモークテストの追加</Button></div>}
      <table data-testid="test-cases" className="mt-3">
        <thead><tr><th className="w-24">番号</th><th>確かめること</th><th className="w-40" /></tr></thead>
        <tbody>
          {shown.length === 0 && <tr><td colSpan={3} className="text-faint">テストケースはありません</td></tr>}
          {shown.map((c) => (
            <tr key={c.code} data-code={c.code}>
              <td className="font-bold">{c.code}</td>
              <td className="whitespace-pre-wrap">{c.text}</td>
              <td className="text-right">
                <div className="flex justify-end gap-1">
                  <Button variant="secondary" className="h-8 px-3 text-[13px]" disabled={p.readOnly} onClick={() => setEditing({ code: c.code, text: c.text })}>直す</Button>
                  {c.kind === 'smoke' && <Button variant="gray" className="h-8 px-3 text-[13px]" disabled={p.readOnly} onClick={() => setRemoving(c.code)}>消す</Button>}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="foot flex justify-end"><Button ai onClick={onRun} disabled={busy || p.readOnly}>テストの実行</Button></div>
      {editing && (
        <Dialog title={editing.code ? `テストケース ${editing.code} を直す` : 'スモークテストの追加'}
          actions={<><Button variant="gray" onClick={() => setEditing(null)}>やめる</Button><Button onClick={save} disabled={saving || !editing.text.trim() || tooLong}>保存する</Button></>}>
          <label className="block">
            <span className="mb-1 block font-bold">確かめること<Req /></span>
            <textarea rows={4} value={editing.text} onChange={(e) => setEditing({ ...editing, text: e.target.value })} aria-invalid={tooLong} />
            {tooLong && <span className="text-[13px] text-error">{MAX_CASE_TEXT.toLocaleString()} 文字までにしてください</span>}
          </label>
        </Dialog>
      )}
      {removing && (
        <Dialog title="このテストケースを消しますか？"
          actions={<><Button variant="gray" onClick={() => setRemoving(null)}>やめる</Button><Button variant="danger" onClick={remove} disabled={saving}>消す</Button></>}>
          <p className="m-0">{removing} を一覧から消します。「テストの実行」で、テストのコードからも消えます。</p>
        </Dialog>
      )}
    </div>
  );
}
