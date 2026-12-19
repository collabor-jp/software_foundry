import { useEffect, useRef, useState } from 'react';
import type { AutoInputs, Density, DesignSystem, FileKind, ProjectFileView, ProjectView } from '../../../shared/types';
import { api } from '../api';
import { Button, Req, useApp } from '../components/ui';
import { CheckButton, type StepProps } from '../projects/ProjectFrame';
import { SYSTEMS } from './Step3';

const FOLDER_HINT = '半角英数字と _・- のみ（空白・日本語は利用不可）';
const APP_HINT = '\\ / : * ? " < > | は含められません';
const FOLDER_ERR = '半角英数字と _・- だけにしてください（空白・日本語は使えません）';
const APP_ERR = 'アプリ名に \\ / : * ? " < > | は使えません';
const NAME_RE = /^[a-z][a-z0-9-]{2,29}$/; // BR-34（判定はバックエンド。ここは入力の形だけ）
const NAME_ERR = '英小文字で始まる 3〜30 文字の英小文字・数字・- にしてください';

// SC-03 1. 初期設定・情報入力。段階はプロジェクト名・アプリ名 → アプリ原案・業務データ → 進め方 →（自動モードのときだけ）前もって入れる値（B-072・B-076・B-082）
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

  const folderErr = folder && !/^[A-Za-z0-9_-]+$/.test(folder) ? FOLDER_ERR : showReq && !folder ? 'プロジェクト名を入れてください' : '';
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
            <thead><tr><th className="w-28">種別</th><th>ファイル</th><th>シート</th><th>列の名前</th><th className="w-24 text-right">行の数</th></tr></thead>
            <tbody>
              {files.flatMap((f) => f.kind === 'draft'
                ? [<tr key={f.id}><td>アプリ原案</td><td>{f.fileName}</td><td>—</td><td>—</td><td className="text-right">—</td></tr>]
                : f.sheets.map((s) => (
                  <tr key={s.id}><td>業務データ</td><td>{f.fileName}</td><td>{s.sheet}</td><td>{s.columns.join('・')}</td><td className="text-right">{s.rowCount.toLocaleString()}</td></tr>
                )))}
            </tbody>
          </table>
        )}
        </>
      )}
      {p.stage >= 2 && <AutoMode p={p} reload={reload} part={p.stage === 2 ? 'mode' : 'inputs'} />}
      <div className="mt-6 flex items-center gap-2">
        {/* B-085 「内容をチェックする ✓」は「前へ」「次へ」と同じ行の左端に置く（段階「アプリ原案・業務データ」だけ） */}
        <div className="flex-1">{p.stage === 1 && <CheckButton p={p} reload={reload} />}</div>
        {p.stage > 0 && <Button variant="gray" disabled={busy || p.readOnly} onClick={() => move(p.stage - 1)}>前へ</Button>}
        {/* BR-05 チェックが済むまで先へ進めない（判定はバックエンド。B-076・B-082） */}
        {p.stage < p.stageNames.length - 1 && <Button disabled={busy || p.readOnly || (p.stage === 1 && !p.checked)} onClick={() => move(p.stage + 1)}>次へ</Button>}
      </div>
    </div>
  );
}

// FR-113 進め方（段階「進め方」）と、自動モードで前もって入れる値（段階「前もって入れる値」。B-058・B-076）
function AutoMode({ p, reload, part }: StepProps & { part: 'mode' | 'inputs' }) {
  const { fail } = useApp();
  const [mode, setMode] = useState(p.autoMode);
  const [inputs, setInputs] = useState<AutoInputs>(p.autoInputs ?? { density: 'std', designSystem: null, publicName: p.publish.publicName, publicPath: '' });
  // 入れたものの形の誤りは項目の下に赤字で出す。足りない値と重なりは「次のステップへ進む →」でバックエンドが MSG-E51 で返す（B-076）
  const nameErr = !NAME_RE.test(inputs.publicName) ? NAME_ERR : '';
  const dsErr = p.checkError.includes('デザインシステムを選んでください') ? 'デザインシステムを選んでください' : '';

  async function save(m: boolean, next: AutoInputs) {
    setMode(m);
    setInputs(next);
    try {
      await api.patch<ProjectView>(`/projects/${p.id}`, { folder: p.folder, appName: p.appName, auto: { mode: m, inputs: m ? next : p.autoInputs } });
      await reload();
    } catch (e) { fail(e); }
  }
  const set = (patch: Partial<AutoInputs>) => save(mode, { ...inputs, ...patch });
  const choices = [{ value: '', label: `${p.publish.appsBase}${inputs.publicName || '（公開する URL の名前）'}/` }, ...p.publish.paths.map((x) => ({ value: x, label: `${x}/（管理者が登録したパス）` }))];

  if (part === 'mode') return (
    <div data-testid="auto-mode">
      <h3 className="mb-2 mt-0 text-[15px]">進め方</h3>
      <div className="flex gap-6" role="radiogroup" aria-label="進め方">
        <label className="inline-flex cursor-pointer items-center gap-1.5"><input type="radio" name="mode" className="accent-primary" checked={!mode} onChange={() => save(false, inputs)} />手動で進める</label>
        <label className="inline-flex cursor-pointer items-center gap-1.5"><input type="radio" name="mode" className="accent-primary" checked={mode} onChange={() => save(true, inputs)} />自動モード</label>
      </div>
      <p className="mb-2.5 mt-1.5 text-[12px] text-sub">自動モードでは、2. の質問と 4. の足りない業務の判断の質問に答えるほかは、デプロイして公開した URL が出るまで自動で進めます。プロトタイプ・要件定義書・実装計画は、後から履歴と画面で見直せます</p>
    </div>
  );
  return (
    <div data-testid="auto-inputs">
      <h3 className="mb-2 mt-0 text-[15px]">前もって入れる値</h3>
        <div className="grid grid-cols-2 gap-4 rounded-xl border border-line p-4">
          <label className="block">
            <span className="mb-1 block font-bold">密度<Req /></span>
            <select className="w-full" value={inputs.density} onChange={(e) => set({ density: e.target.value as Density })}>
              <option value="min">最小</option><option value="std">標準</option><option value="full">しっかり</option>
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block font-bold">作るアプリのデザインシステム<Req /></span>
            <select className="w-full" value={inputs.designSystem ?? ''} aria-invalid={!!dsErr} onChange={(e) => set({ designSystem: (e.target.value || null) as DesignSystem | null })}>
              <option value="">選んでください</option>
              {SYSTEMS.map((s) => <option key={s.key} value={s.key}>{s.by} {s.name}</option>)}
            </select>
            {dsErr && <span className="mt-1 block text-[12px] text-error">{dsErr}</span>}
          </label>
          <label className="block">
            <span className="mb-1 block font-bold">公開する URL の名前<Req /></span>
            <input type="text" name="publicName" className="w-full" value={inputs.publicName} aria-invalid={!!nameErr}
              onChange={(e) => setInputs({ ...inputs, publicName: e.target.value })} onBlur={() => set({ publicName: inputs.publicName.trim() })} />
            <span className={`mt-1 block text-[12px] ${nameErr ? 'text-error' : 'text-sub'}`}>{nameErr || '英小文字で始まる 3〜30 文字の英小文字・数字・-'}</span>
          </label>
          <label className="block">
            <span className="mb-1 block font-bold">公開するパス<Req /></span>
            <select className="w-full" value={inputs.publicPath} onChange={(e) => set({ publicPath: e.target.value })}>
              {choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
          </label>
        </div>
    </div>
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
