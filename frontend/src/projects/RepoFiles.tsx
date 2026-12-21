import { useEffect, useState } from 'react';
import type { ProjectView, RepoFile } from '../../../shared/types';
import { api, apiUrl } from '../api';
import { useApp } from '../components/ui';

const MAX_SHOW = 1024 * 1024; // 中身を出すのは 1 MB まで（FR-124）
const NOT_SHOWN = 'ここでは中身を表示できません。ダウンロードして開いてください';
const fileUrl = (id: number, path: string, download = false) => `/projects/${id}/repo/file?path=${encodeURIComponent(path)}${download ? '&download=1' : ''}`;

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

// SC-21 プロジェクトの管理「ファイル」（FR-124。B-130）
export function RepoFiles({ p }: { p: ProjectView }) {
  const { fail } = useApp();
  const [files, setFiles] = useState<RepoFile[] | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [body, setBody] = useState<string | null>(null);
  useEffect(() => { api.get<RepoFile[]>(`/projects/${p.id}/repo/files`).then(setFiles, fail); }, [p.id, fail]);

  async function pick(f: RepoFile) {
    setSel(f.path);
    setBody(null);
    if (f.size > MAX_SHOW) { setBody(NOT_SHOWN); return; }
    try { setBody(asText(await api.bytes(fileUrl(p.id, f.path))) ?? NOT_SHOWN); } catch (e) { fail(e); }
  }

  const link = 'inline-flex h-8 items-center rounded-full border border-line bg-white px-3 text-[12px] font-bold text-ink no-underline';
  return (
    <div data-testid="repo-files">
      <div className="mb-4 flex items-center gap-3">
        <p className="m-0 flex-1 text-[13px] text-sub">アプリを作るために作ったファイルです（プロジェクトのリポジトリの最新の状態）。行を押すと中身が出ます。</p>
        <a href={apiUrl(`/projects/${p.id}/repo/archive`)} download className="inline-flex h-10 items-center rounded-full border border-line bg-white px-4 text-[14px] font-bold text-ink no-underline">すべてをダウンロード（zip）</a>
      </div>
      <div className="flex items-start gap-4">
        <div className="max-h-[480px] w-[420px] shrink-0 overflow-auto rounded-lg border border-line">
          <table>
            <thead><tr><th>パス</th><th className="w-[72px] text-right">大きさ</th><th className="w-[110px]" /></tr></thead>
            <tbody>{(files ?? []).map((f) => (
              <tr key={f.path} onClick={() => pick(f)} aria-selected={sel === f.path} className={`cursor-pointer ${sel === f.path ? 'bg-selected' : ''}`}>
                <td className="break-all">{f.path}</td>
                <td className="whitespace-nowrap text-right">{(f.size / 1024).toFixed(1)} KB</td>
                <td><a href={apiUrl(fileUrl(p.id, f.path, true))} download onClick={(e) => e.stopPropagation()} className={link}>ダウンロード</a></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <pre data-testid="repo-file-body" className={`m-0 h-[480px] min-w-0 flex-1 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-line bg-white px-3.5 py-2.5 font-mono text-[13px] leading-[1.6] ${sel && body !== NOT_SHOWN ? 'text-ink' : 'text-sub'}`}>
          {sel ? (body ?? '') : '左の一覧からファイルを選んでください'}
        </pre>
      </div>
    </div>
  );
}
