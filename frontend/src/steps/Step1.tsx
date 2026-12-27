import { useEffect, useRef, useState } from 'react';
import type { AppFeature, AutoInputs, Density, FileKind, ProjectFileView, ProjectView } from '../../../shared/types';
import { api } from '../api';
import { Foot, Button, Req, useApp } from '../components/ui';
import { CheckButton, type StepProps } from '../projects/ProjectFrame';
import { AppAiCard } from '../projects/AppAiCard';
import { NextButton } from './NextButton';

const FOLDER_HINT = '英字で始まる 3〜30 文字の半角英数字と _・- のみ（空白・日本語は利用不可）';
const APP_HINT = '\\ / : * ? " < > | は含められません';
const FOLDER_ERR = '英字で始まる 3〜30 文字の半角英数字と _・- にしてください（空白・日本語は使えません）';
const APP_ERR = 'アプリ名に \\ / : * ? " < > | は使えません';
const AI_NOTE = '作ったアプリの中で使う生成 AI の接続を入れます。プレビューと公開中のアプリに渡します。ソフトウェアファウンドリが使う接続とは別です。保存すると「次へ」を押せます';

// SC-03 1. 初期設定・情報入力。段階はプロジェクト名・アプリ名 → アプリ原案・業務データ → 汎用的な機能 → 実行モード →（自動モードのときだけ）事前設定（B-072・B-076・B-082・B-097・B-181）
export function Step1({ p, reload }: StepProps) {
  const { fail, run } = useApp();
  const [busy, setBusy] = useState(false);
  const [folder, setFolder] = useState(p.folder);
  const [appName, setAppName] = useState(p.appName);
  const [showReq, setShowReq] = useState(false);
  // 「内容をチェックする ✓」: 入れかけの名前を先に保存し、バックエンドでチェックする（必須と一意の判断はバックエンド）
  useEffect(() => {
    const on = async () => {
      setShowReq(true);
      if (!(await save(folder.trim(), appName.trim()))) return;
      await run('内容のチェック', () => api.post(`/projects/${p.id}/check`));
      await reload();
    };
    window.addEventListener('factory:check', on);
    return () => window.removeEventListener('factory:check', on);
  });

  const folderErr = folder && !/^[A-Za-z][A-Za-z0-9_-]{2,29}$/.test(folder) ? FOLDER_ERR : showReq && !folder ? 'プロジェクト名を入れてください' : '';
  const appErr = /[\\/:*?"<>|]/.test(appName) ? APP_ERR : showReq && !appName.trim() ? 'アプリ名を入れてください' : '';

  async function save(f: string, a: string): Promise<boolean> {
    if (f === p.folder && a === p.appName) return true;
    if ((f && !/^[A-Za-z0-9_-]+$/.test(f)) || /[\\/:*?"<>|]/.test(a)) return true;
    try {
      await api.patch<ProjectView>(`/projects/${p.id}`, { folder: f, appName: a });
      await reload();
      return true;
    } catch (e) {
      fail(e);
      return false;
    }
  }

  // 入れかけの名前を保存してから段階を移り、いまの段階をバックエンドに記録する（BR-05）
  async function move(to: number) {
    setBusy(true);
    if (await save(folder.trim(), appName.trim())) {
      try { await api.put(`/projects/${p.id}/stage/current`, { index: to }); } catch (e) { fail(e); }
      await reload();
    }
    setBusy(false);
  }

  // 種別ごと（アプリ原案が先）に置いた順。p.files は置いた順
  const files = [...p.files.filter((f) => f.kind === 'draft'), ...p.files.filter((f) => f.kind === 'data')];
  // B-194 「生成 AI の利用」を選んでいて、作ったアプリの生成 AI の接続をまだ保存していない
  const aiMissing = p.appFeatures.includes('ai') && !p.appAiSaved;
  return (
    <div>
      {p.stage === 0 && (
        <div className="mb-5 grid grid-cols-2 gap-5">
          <label className="block">
            <span className="mb-1 block font-bold">プロジェクト名<Req /></span>
            <input type="text" name="folder" className="w-full" placeholder="例: equipment_inventory" value={folder} aria-invalid={!!folderErr} disabled={!!p.repoUrl && p.checked}
              onChange={(e) => setFolder(e.target.value)} onBlur={() => save(folder.trim(), appName.trim())} />
            <span className={`mt-1 block text-[12px] ${folderErr ? 'text-error' : 'text-sub'}`}>{folderErr || FOLDER_HINT}</span>
          </label>
          <label className="block">
            <span className="mb-1 block font-bold">アプリ名<Req /></span>
            <input type="text" name="appName" className="w-full" placeholder="例: 備品管理アプリ" value={appName} aria-invalid={!!appErr}
              onChange={(e) => setAppName(e.target.value)} onBlur={() => save(folder.trim(), appName.trim())} />
            <span className={`mt-1 block text-[12px] ${appErr ? 'text-error' : 'text-sub'}`}>{appErr || APP_HINT}</span>
          </label>
        </div>
      )}
      {p.stage === 1 && (
        <>
        <div className="mb-5 grid grid-cols-2 gap-5">
          <Drop p={p} kind="draft" title="アプリ原案" hint=".docx・.pdf・.md（複数ファイルのアップロードが可能。1 ファイル 20 MB まで）" accept=".docx,.pdf,.md" reload={reload} />
          <Drop p={p} kind="data" title="業務データ" hint=".xlsx・.csv（複数ファイルのアップロードが可能。1 ファイル 20 MB まで）" accept=".xlsx,.csv" reload={reload} />
        </div>
        <h3 className="mb-2 text-[15px]">アップロード済みファイル</h3>
        {files.length === 0 ? <p className="text-faint">ファイルはありません</p> : (
          <table data-testid="files-table">
            <thead><tr><th className="w-24">種別</th><th>ファイル</th><th>シート</th><th>列の名前</th><th className="w-20 text-right">行の数</th><th className="w-[24%]">分析結果</th><th className="w-[22%]">補足説明</th></tr></thead>
            <tbody>{/* B-048 ファイルとシートの ID が同じ一覧のキーで重ならないよう、頭に f・s を付ける */}
              {files.flatMap((f) => {
                // FR-129 分析結果と補足説明は、ファイルごとに 1 つ（シートが複数あるときは行をまとめる。B-177）
                const rows = f.kind === 'draft' ? [null] : f.sheets.length ? f.sheets : [null];
                const span = rows.length;
                const fileCells = (
                  <>
                    <td rowSpan={span} className={`text-[13px] ${f.analysis ? '' : 'text-faint'}`} data-testid="file-analysis">{f.analysis ?? '—'}</td>
                    <td rowSpan={span}><FileNote p={p} fileId={f.id} fileName={f.fileName} note={f.note} reload={reload} /></td>
                  </>
                );
                return rows.map((s, i) => s === null
                  ? <tr key={`f${f.id}`}><td>{f.kind === 'draft' ? 'アプリ原案' : '業務データ'}</td><td>{f.fileName}</td><td>—</td><td>—</td><td className="text-right">—</td>{fileCells}</tr>
                  : <tr key={`s${s.id}`}><td>業務データ</td><td>{f.fileName}</td><td>{s.sheet}</td><td>{s.columns.join('・')}</td><td className="text-right">{s.rowCount.toLocaleString()}</td>{i === 0 && fileCells}</tr>);
              })}
            </tbody>
          </table>
        )}
        </>
      )}
      {p.stage === 2 && <Features p={p} reload={reload} />}
      {p.stage >= 3 && <AutoMode p={p} reload={reload} part={p.stage === 3 ? 'mode' : 'inputs'} />}
      {/* B-085 「内容をチェックする ✓」は「前へ」「次へ」と同じ帯の左端に置く（段階「アプリ原案・業務データ」だけ。B-125） */}
      <Foot left={p.stage === 1 && <CheckButton p={p} reload={reload} />}>
        {p.stage > 0 && <Button nav variant="gray" disabled={busy || p.readOnly} onClick={() => move(p.stage - 1)}>前へ</Button>}
        {/* BR-05 チェックが済むまで先へ進めない（判定はバックエンド。B-076・B-082） */}
        {p.stage < p.stageNames.length - 1 && <NextButton to={p.stage + 1} disabled={busy || p.readOnly || (p.stage === 1 && !p.checked) || (p.stage === 2 && aiMissing)} onMove={move} />}
      </Foot>
    </div>
  );
}

// FR-130 作るアプリの汎用的な機能。名前と説明は画面の定数で、データにはキーを持つ（B-181）。
// ログイン画面が要る機能を選ぶとログイン画面も選び、ログイン画面を外すとそれらも外して送る（選び方の手助け。断るかどうかの判定はバックエンド。BR-44）
const FEATURES: { key: AppFeature; name: string; desc: string; needsLogin?: boolean }[] = [
  { key: 'login', name: 'ログイン画面', desc: 'ID とパスワードでログインしてから使います' },
  { key: 'totp', needsLogin: true, name: '二段階認証（Google Authenticator）', desc: 'ログインのときに、スマホの Google Authenticator の 6 桁のコードも入れます（ログイン画面が要ります）' },
  { key: 'users', needsLogin: true, name: '利用者の管理', desc: '管理者が、アプリを使う人を登録します（ログイン画面が要ります）' },
  { key: 'roles', needsLogin: true, name: '役割による権限', desc: '管理者と一般の利用者で、できる操作を分けます（ログイン画面が要ります）' },
  { key: 'audit', name: '操作の記録', desc: '誰が・いつ・何をしたかを記録し、一覧で見られるようにします' },
  { key: 'csv', name: 'CSV の書き出し', desc: '一覧の内容を CSV ファイルに書き出します' },
  // B-194 選んだら、その場で作ったアプリの生成 AI の接続を入れる（FR-141）
  { key: 'ai', name: '生成 AI の利用', desc: 'アプリの中で生成 AI を使います。使う接続をこの場で入れます' },
];
function Features({ p, reload }: StepProps) {
  const { fail } = useApp();
  const [busy, setBusy] = useState(false);
  async function toggle(key: AppFeature, on: boolean) {
    setBusy(true);
    try {
      const needs = FEATURES.find((f) => f.key === key)?.needsLogin;
      const next = on ? [...p.appFeatures, key, ...(needs ? ['login' as const] : [])]
        : p.appFeatures.filter((k) => k !== key && !(key === 'login' && FEATURES.find((f) => f.key === k)?.needsLogin));
      await api.put<ProjectView>(`/projects/${p.id}/features`, { features: [...new Set(next)] });
      await reload();
    } catch (e) { fail(e); }
    setBusy(false);
  }
  return (
    <div data-testid="app-features">
      <h3 className="mb-1 mt-0 text-[15px]">汎用的な機能</h3>
      <p className="mb-2.5 mt-0 text-[12px] text-sub">作るアプリに入れる機能を選びます（選ばなくてもかまいません）。選んだ機能は、企画書・プロトタイプ・要件定義書・アプリに入ります</p>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-2">
        {FEATURES.map((f) => {
          const on = p.appFeatures.includes(f.key);
          return (
            <label key={f.key} className={`flex cursor-pointer items-start gap-2 rounded-xl border p-3 ${on ? 'border-primary bg-[#F3FAF4]' : 'border-line bg-white'}`}>
              <input type="checkbox" className="mt-[3px] accent-primary" checked={on} disabled={busy || p.readOnly} onChange={(e) => void toggle(f.key, e.target.checked)} />
              <span><span className="block text-[14px] font-bold">{f.name}</span><span className="block text-[12px] leading-normal text-sub">{f.desc}</span></span>
            </label>
          );
        })}
      </div>
      {/* B-194 保存するまで「次へ」を押せない（BR-05。判定はバックエンド） */}
      {p.appFeatures.includes('ai') && <AppAiCard project={p} note={AI_NOTE} onSaved={reload} />}
    </div>
  );
}

// FR-113 実行モード（段階「実行モード」）と、自動モードの事前設定（段階「事前設定」。B-058・B-076・B-097）
function AutoMode({ p, reload, part }: StepProps & { part: 'mode' | 'inputs' }) {
  const { fail } = useApp();
  const [mode, setMode] = useState(p.autoMode);
  const [inputs, setInputs] = useState<AutoInputs>({ density: p.autoInputs?.density ?? 'std' });

  async function save(m: boolean, next: AutoInputs) {
    setMode(m);
    setInputs(next);
    try {
      await api.patch<ProjectView>(`/projects/${p.id}`, { folder: p.folder, appName: p.appName, auto: { mode: m, inputs: m ? next : p.autoInputs } });
      await reload();
    } catch (e) { fail(e); }
  }
  const set = (patch: Partial<AutoInputs>) => save(mode, { ...inputs, ...patch });

  if (part === 'mode') return (
    <div data-testid="auto-mode">
      <h3 className="mb-2 mt-0 text-[15px]">実行モード</h3>
      <div className="flex gap-6" role="radiogroup" aria-label="実行モード">
        <label className="inline-flex cursor-pointer items-center gap-1.5"><input type="radio" name="mode" className="accent-primary" checked={!mode} onChange={() => save(false, inputs)} />手動で進める</label>
        <label className="inline-flex cursor-pointer items-center gap-1.5"><input type="radio" name="mode" className="accent-primary" checked={mode} onChange={() => save(true, inputs)} />自動モード</label>
      </div>
      <p className="mb-2.5 mt-1.5 text-[12px] text-sub">自動モードでは、2. の質問と 4. の足りない業務の判断の質問に答えるほかは、デプロイして公開した URL が出るまで自動で進めます。プロトタイプ・要件定義書・実装計画は、後から履歴と画面で見直せます</p>
    </div>
  );
  return (
    <div data-testid="auto-inputs">
      <h3 className="mb-2 mt-0 text-[15px]">事前設定</h3>
        <div className="grid grid-cols-2 gap-4 rounded-xl border border-line p-4">
          <label className="block">
            <span className="mb-1 block font-bold">密度<Req /></span>
            <select className="w-full" value={inputs.density} onChange={(e) => set({ density: e.target.value as Density })}>
              <option value="min">最小</option><option value="std">標準</option><option value="full">しっかり</option>
            </select>
          </label>
        </div>
    </div>
  );
}

// FR-129 補足説明。欄を離れると保存する（変えていなければ送らない）。チェック済みは外さない（B-177）
const NOTE_MAX = 1000;
function FileNote({ p, fileId, fileName, note, reload }: StepProps & { fileId: number; fileName: string; note: string | null }) {
  const { fail } = useApp();
  const [text, setText] = useState(note ?? '');
  const tooLong = text.length > NOTE_MAX;
  async function save() {
    if (tooLong || text.trim() === (note ?? '')) return;
    try {
      await api.put<ProjectFileView[]>(`/projects/${p.id}/files/${fileId}/note`, { note: text });
      await reload();
    } catch (e) { fail(e); }
  }
  return (
    <>
      <textarea rows={2} aria-label={`${fileName}の補足説明`} className="text-[13px]" value={text} disabled={p.readOnly} placeholder="例: 2025 年度の実績です" aria-invalid={tooLong}
        onChange={(e) => setText(e.target.value)} onBlur={() => void save()} />
      {tooLong && <span className="text-[12px] text-error">1,000 文字までにしてください</span>}
    </>
  );
}

function Drop({ p, kind, title, hint, accept, reload }: { p: ProjectView; kind: FileKind; title: string; hint: string; accept: string; reload: () => Promise<void> }) {
  const { fail } = useApp();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);

  async function send(list: FileList | null) {
    if (!list?.length || p.readOnly) return;
    const form = new FormData();
    form.append('kind', kind);
    for (const f of Array.from(list)) form.append('files', f, f.name);
    setBusy(true);
    try {
      await api.upload<ProjectFileView[]>(`/projects/${p.id}/files`, form);
      await reload();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  return (
    <div onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); void send(e.dataTransfer.files); }}
      className={`rounded-xl border-2 border-dashed p-4 ${over ? 'border-primary bg-selected' : 'border-line'}`} data-testid={`drop-${kind}`}>
      <div className="mb-1 font-bold">{title}<Req optional /></div>
      <div className="mb-2 text-[12px] text-sub">{hint}</div>
      <button type="button" disabled={busy || p.readOnly} onClick={() => input.current?.click()} className="cursor-pointer rounded-full bg-selected px-4 py-1.5 text-[13px] font-bold text-green disabled:opacity-40">ファイルを選ぶ・ここにドロップ</button>
      <input ref={input} type="file" multiple accept={accept} className="hidden" aria-label={`${title}のファイル`} onChange={(e) => send(e.target.files)} />
    </div>
  );
}
