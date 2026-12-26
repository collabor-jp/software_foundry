import { useEffect, useState } from 'react';
import type { ProjectView, RepoFile } from '../../../shared/types';
import { api, apiUrl } from '../api';
import { useApp } from '../components/ui';

const MAX_SHOW = 1024 * 1024; // 中身を出すのは 1 MB まで（FR-124）
const NOT_SHOWN = 'ここでは中身を表示できません。「すべてをダウンロード（zip）」で落として開いてください';
const fileUrl = (id: number, path: string) => `/projects/${id}/repo/file?path=${encodeURIComponent(path)}`;

// 文字のファイル（UTF-8 として読めて、NUL を含まない）だけを文字にする
function asText(buf: ArrayBuffer): string | null {
  if (buf.byteLength > MAX_SHOW) return null;
  try {
    const t = new TextDecoder('utf-8', { fatal: true }).decode(buf);
    return t.includes('\0') ? null : t;
  } catch {
    return null;
  }
}

// B-175 フォルダの木の 1 行。dir はフォルダの末尾に / を付けたパス
type Row = { depth: number; name: string } & ({ dir: string } | { file: RepoFile });
// 開いているフォルダの中だけをたどる。同じフォルダの中は、フォルダが先、それぞれ名前の順
function treeRows(files: RepoFile[], open: Set<string>): Row[] {
  const rows: Row[] = [];
  const walk = (prefix: string, depth: number) => {
    const inside = files.filter((f) => f.path.startsWith(prefix));
    const dirs = [...new Set(inside.map((f) => f.path.slice(prefix.length)).filter((r) => r.includes('/')).map((r) => r.split('/')[0]))].sort();
    for (const d of dirs) {
      const dir = `${prefix}${d}/`;
      rows.push({ depth, name: d, dir });
      if (open.has(dir)) walk(dir, depth + 1);
    }
    for (const f of inside.filter((x) => !x.path.slice(prefix.length).includes('/')).sort((a, b) => (a.path < b.path ? -1 : 1))) rows.push({ depth, name: f.path.slice(prefix.length), file: f });
  };
  walk('', 0);
  return rows;
}

// SC-21 プロジェクトの管理「ファイル」（FR-124。B-130・B-175）
export function RepoFiles({ p }: { p: ProjectView }) {
  const { fail } = useApp();
  const [files, setFiles] = useState<RepoFile[] | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set()); // はじめはすべて閉じている（開き方は記録しない）
  const [sel, setSel] = useState<string | null>(null);
  const [body, setBody] = useState<string | null>(null);
  useEffect(() => { api.get<RepoFile[]>(`/projects/${p.id}/repo/files`).then(setFiles, fail); }, [p.id, fail]);

  async function pick(f: RepoFile) {
    setSel(f.path);
    setBody(null);
    if (f.size > MAX_SHOW) { setBody(NOT_SHOWN); return; }
    try { setBody(asText(await api.bytes(fileUrl(p.id, f.path))) ?? NOT_SHOWN); } catch (e) { fail(e); }
  }
  const toggle = (dir: string) => setOpen((o) => { const n = new Set(o); if (n.has(dir)) n.delete(dir); else n.add(dir); return n; });

  return (
    <div data-testid="repo-files">
      <div className="mb-4 flex items-center gap-3">
        <p className="m-0 flex-1 text-[13px] text-sub">アプリを作るために作ったファイルです（プロジェクトのリポジトリの最新の状態）。フォルダを押すと開き、ファイルを押すと中身が出ます。</p>
        <a href={apiUrl(`/projects/${p.id}/repo/archive`)} download className="inline-flex h-10 items-center rounded-full border border-line bg-white px-4 text-[14px] font-bold text-ink no-underline">すべてをダウンロード（zip）</a>
      </div>
      <div className="flex items-start gap-4">
        <div role="tree" aria-label="ファイル" className="h-[480px] w-[420px] shrink-0 overflow-auto rounded-lg border border-line bg-white py-1.5">
          {treeRows(files ?? [], open).map((r) => {
            const isDir = 'dir' in r;
            const on = !isDir && sel === r.file.path;
            return (
              <div key={isDir ? r.dir : r.file.path} role="treeitem" tabIndex={0} aria-expanded={isDir ? open.has(r.dir) : undefined} aria-selected={isDir ? undefined : on}
                onClick={() => (isDir ? toggle(r.dir) : pick(r.file))} onKeyDown={(e) => { if (e.key === 'Enter') { if (isDir) toggle(r.dir); else void pick(r.file); } }}
                style={{ paddingLeft: 12 + r.depth * 16 }} className={`flex cursor-pointer items-center gap-1.5 whitespace-nowrap py-1 pr-3 text-[13px] ${on ? 'bg-selected' : ''}`}>
                <span aria-hidden="true" className="w-3 text-[11px] text-faint">{isDir ? (open.has(r.dir) ? '▾' : '▸') : ''}</span>
                <span aria-hidden="true">{isDir ? '📁' : '📄'}</span>
                <span className={`min-w-0 flex-1 overflow-hidden text-ellipsis ${isDir ? 'font-bold' : ''}`}>{r.name}</span>
                {!isDir && <span className="text-[12px] text-faint">{(r.file.size / 1024).toFixed(1)} KB</span>}
              </div>
            );
          })}
        </div>
        <pre data-testid="repo-file-body" className={`m-0 h-[480px] min-w-0 flex-1 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-line bg-white px-3.5 py-2.5 font-mono text-[13px] leading-[1.6] ${sel && body !== NOT_SHOWN ? 'text-ink' : 'text-sub'}`}>
          {sel ? (body ?? '') : '左の一覧からファイルを選んでください'}
        </pre>
      </div>
    </div>
  );
}
