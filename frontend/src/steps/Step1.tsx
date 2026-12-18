import { useEffect, useRef, useState } from 'react';
import type { FileKind, ProjectFileView, ProjectView } from '../../../shared/types';
import { api } from '../api';
import { Req, useApp } from '../components/ui';
import type { StepProps } from '../projects/ProjectFrame';

const FOLDER_HINT = '半角英数字と _・- のみ（空白・日本語は利用不可）';
const APP_HINT = '\\ / : * ? " < > | は含められません';
const FOLDER_ERR = '半角英数字と _・- だけにしてください（空白・日本語は使えません）';
const APP_ERR = 'アプリ名に \\ / : * ? " < > | は使えません';

// SC-03 1. 情報入力
export function Step1({ p, reload }: StepProps) {
  const { fail, run, notify } = useApp();
  const [folder, setFolder] = useState(p.folder);
  const [appName, setAppName] = useState(p.appName);
  const [showReq, setShowReq] = useState(false);
  // 「内容をチェックする ✓」: 入れかけの名前を先に保存し、バックエンドでチェックする（必須と一意の判断はバックエンド）
  useEffect(() => {
    const on = async () => {
      setShowReq(true);
      if (!(await save(folder.trim(), appName.trim()))) return;
      const r = await run('内容をチェックしています', () => api.post(`/projects/${p.id}/check`));
      if (r) notify('success', '内容をチェックしました。次のステップへ進めます');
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

  // 種別ごと（アプリ原案が先）に置いた順。p.files は置いた順
  const files = [...p.files.filter((f) => f.kind === 'draft'), ...p.files.filter((f) => f.kind === 'data')];
  return (
    <div>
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
    </div>
  );
}

function Drop({ p, kind, title, hint, accept, reload }: { p: ProjectView; kind: FileKind; title: string; hint: string; accept: string; reload: () => Promise<void> }) {
  const { fail, notify } = useApp();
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
      const out = await api.upload<ProjectFileView[]>(`/projects/${p.id}/files`, form);
      notify('success', `${title}を置きました（${out.filter((f) => f.kind === kind).length} 件）`);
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
