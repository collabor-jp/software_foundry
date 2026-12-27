import { useState } from 'react';
import type { ProjectView } from '../../../shared/types';
import { api } from '../api';
import { Button, ConfirmTable, Dialog, Tabs, useApp } from '../components/ui';
import { AppAiCard } from './AppAiCard';
import { AppLogs } from './AppLogs';
import { History } from './History';
import { Jobs } from './Jobs';
import { RepoFiles } from './RepoFiles';

const WORD = 'アーカイブ';
const AI_NOTE = '作ったアプリの中で使う生成 AI の接続です。プレビューと公開中のアプリに渡します。ソフトウェアファウンドリが使う接続とは別です。';

// SC-17 プロジェクトの管理（「一般」はアーカイブ。B-082。「一般」「履歴」「処理の履歴」「公開中のアプリのログ」「ファイル」のタブ。B-003・B-047・B-060・B-130）
type ManageTab = 'general' | 'history' | 'jobs' | 'logs' | 'files';
const MANAGE_TABS: ManageTab[] = ['general', 'history', 'jobs', 'logs', 'files'];
// tab: URL の /projects/:id/manage/タブ で開くタブ（フッタの「処理の履歴を見る」から。B-139）
export function Manage({ p, onClose, onRestored, reload, tab: first }: { p: ProjectView; onClose: () => void; onRestored: () => Promise<void>; reload: () => Promise<void>; tab?: string }) {
  const { fail, navigate } = useApp();
  const [tab, setTab] = useState<ManageTab>(MANAGE_TABS.find((t) => t === first) ?? 'general');
  const [confirm, setConfirm] = useState(false);
  const [word, setWord] = useState('');
  const [busy, setBusy] = useState(false);
  const name = p.appName || '（アプリ名はまだありません）';

  async function archive() {
    setBusy(true);
    try {
      await api.post(`/projects/${p.id}/archive`);
      navigate('/');
    } catch (e) {
      fail(e);
      setBusy(false);
    }
  }

  return (
    <div className="flex h-full flex-col p-6" data-testid="manage">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="m-0 text-[18px]">プロジェクトの管理</h2>
        <Button variant="gray" onClick={onClose}>× 閉じて作業に戻る</Button>
      </div>
      <Tabs label="プロジェクトの管理" value={tab} onChange={setTab} tabs={[{ key: 'general', label: '一般' }, { key: 'history', label: `履歴（${p.historyCount}）` }, { key: 'jobs', label: '処理の履歴' }, { key: 'logs', label: '公開中のアプリのログ' }, { key: 'files', label: 'ファイル' }]} />
      <div className="mt-4 min-h-0 flex-1">
        {tab === 'general' ? (
          <>
            <dl className="m-0 mb-5 grid grid-cols-[140px_1fr] gap-y-2">
              <dt className="text-sub">プロジェクト名</dt><dd className="m-0">{p.folder || '（まだありません）'}</dd>
              <dt className="text-sub">アプリ名</dt><dd className="m-0">{name}</dd>
              <dt className="text-sub">作った人</dt><dd className="m-0">{p.ownerName}</dd>
            </dl>
            {/* B-194 「生成 AI の利用」を選んだプロジェクトだけ。どのステップでも入れ直せる（FR-141） */}
            {p.appFeatures.includes('ai') && <div className="mb-5"><AppAiCard project={p} note={AI_NOTE} onSaved={reload} /></div>}
            <div className="flex flex-wrap items-center gap-4 rounded-xl border border-[#F2B8B2] px-5 py-4">
              <div className="min-w-[320px] flex-1">
                <div className="text-[15px] font-bold">アーカイブ</div>
                <div className="mt-1 text-[13px] text-sub">要らなくなったプロジェクトを一覧に出さなくします。データと GitHub のリポジトリは消えず、一覧の「アーカイブしたプロジェクトを表示」から戻せます。</div>
              </div>
              <Button variant="danger" disabled={p.readOnly} onClick={() => { setWord(''); setConfirm(true); }}>アーカイブ</Button>
            </div>
          </>
        ) : tab === 'history' ? (
          <History p={p} onRestored={onRestored} />
        ) : tab === 'jobs' ? (
          <Jobs p={p} />
        ) : tab === 'logs' ? (
          <AppLogs p={p} />
        ) : (
          <RepoFiles p={p} />
        )}
      </div>
      {confirm && (
        <Dialog title="プロジェクトのアーカイブ" width={560} actions={<><Button variant="gray" onClick={() => setConfirm(false)}>キャンセル</Button><Button variant="danger" onClick={archive} disabled={busy || word !== WORD}>アーカイブ</Button></>}>
          {/* docs/design-features.md SC-17 の確かめる内容の表（B-075・B-114） */}
          <ConfirmTable rows={[
            { cat: '一覧に出さなくなるもの', item: 'アプリ名', val: name },
            { cat: '一覧に出さなくなるもの', item: 'プロジェクト名', val: p.folder || '—' },
            p.refs.appUrl && { cat: '止めるもの', item: '公開中のアプリ', val: `${p.refs.appUrl}。戻すと動かし直します` },
            { cat: '残るもの', item: 'ソフトウェアファウンドリのデータ', val: 'ファイル・質問・履歴など' },
            p.refs.repoName && { cat: '残るもの', item: 'GitHub のリポジトリ', val: p.refs.repoName },
            { cat: '戻し方', item: '通常のプロジェクトに戻す', val: '一覧の「アーカイブしたプロジェクトを表示」から「通常のプロジェクトに戻す」' },
          ]} />
          <label className="block">
            <span className="mb-1 block">確かめるため、「{WORD}」と入れてください</span>
            <input type="text" value={word} onChange={(e) => setWord(e.target.value)} aria-label="確かめの言葉" className="w-full" />
          </label>
        </Dialog>
      )}
    </div>
  );
}
