import { useState } from 'react';
import type { ProjectView } from '../../../shared/types';
import { api } from '../api';
import { Button, Dialog, Tabs, useApp, usePassword } from '../components/ui';
import { AppLogs } from './AppLogs';
import { History } from './History';
import { Jobs } from './Jobs';

const WORD = 'アーカイブ';

// SC-17 プロジェクトの管理（「一般」「履歴」「処理の履歴」「公開中のアプリのログ」のタブ。B-003・B-047・B-060）
export function Manage({ p, onClose, onRestored }: { p: ProjectView; onClose: () => void; onRestored: () => Promise<void> }) {
  const { navigate } = useApp();
  const pw = usePassword(); // BR-33
  const [tab, setTab] = useState<'general' | 'history' | 'jobs' | 'logs'>('general');
  const [confirm, setConfirm] = useState(false);
  const [word, setWord] = useState('');
  const [busy, setBusy] = useState(false);
  const name = p.appName || '（アプリ名はまだありません）';

  async function archive() {
    setBusy(true);
    try {
      await api.post(`/projects/${p.id}/archive`, { password: pw.password });
      navigate('/');
    } catch (e) {
      pw.fail(e);
      setBusy(false);
    }
  }

  return (
    <div className="flex h-full flex-col p-6" data-testid="manage">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="m-0 text-[18px]">プロジェクトの管理</h2>
        <Button variant="gray" onClick={onClose}>× 閉じて作業に戻る</Button>
      </div>
      <Tabs label="プロジェクトの管理" value={tab} onChange={setTab} tabs={[{ key: 'general', label: '一般' }, { key: 'history', label: `履歴（${p.historyCount}）` }, { key: 'jobs', label: '処理の履歴' }, { key: 'logs', label: '公開中のアプリのログ' }]} />
      <div className="mt-4 min-h-0 flex-1">
        {tab === 'general' ? (
          <>
            <dl className="m-0 mb-5 grid grid-cols-[140px_1fr] gap-y-2">
              <dt className="text-sub">プロジェクト名</dt><dd className="m-0">{p.folder || '（まだありません）'}</dd>
              <dt className="text-sub">アプリ名</dt><dd className="m-0">{name}</dd>
              <dt className="text-sub">作った人</dt><dd className="m-0">{p.ownerName}</dd>
            </dl>
            <div className="flex flex-wrap items-center gap-4 rounded-xl border border-[#F2B8B2] px-5 py-4">
              <div className="min-w-[320px] flex-1">
                <div className="text-[15px] font-bold">アーカイブ</div>
                <div className="mt-1 text-[13px] text-sub">要らなくなったプロジェクトを一覧に出さなくします。データと GitHub のリポジトリは消えず、一覧の「アーカイブしたプロジェクトを表示」から戻せます。</div>
              </div>
              <Button variant="danger" disabled={p.readOnly} onClick={() => { setWord(''); pw.reset(); setConfirm(true); }}>アーカイブ</Button>
            </div>
          </>
        ) : tab === 'history' ? (
          <History p={p} onRestored={onRestored} />
        ) : tab === 'jobs' ? (
          <Jobs p={p} />
        ) : (
          <AppLogs p={p} />
        )}
      </div>
      {confirm && (
        <Dialog title="プロジェクトのアーカイブ" actions={<><Button variant="gray" onClick={() => setConfirm(false)}>キャンセル</Button><Button variant="danger" onClick={archive} disabled={busy || word !== WORD || !pw.password}>アーカイブ</Button></>}>
          <p className="mt-0">一覧に出さなくなります。データと GitHub のリポジトリは消えず、一覧の「アーカイブしたプロジェクトを表示」から戻せます。</p>
          <dl className="m-0 mb-3 grid grid-cols-[110px_1fr] gap-y-1">
            <dt className="text-sub">アプリ名</dt><dd className="m-0">{name}</dd>
            <dt className="text-sub">プロジェクト名</dt><dd className="m-0">{p.folder || '—'}</dd>
          </dl>
          <label className="block">
            <span className="mb-1 block">確かめるため、「{WORD}」と入れてください</span>
            <input type="text" value={word} onChange={(e) => setWord(e.target.value)} aria-label="確かめの言葉" className="w-full" />
          </label>
          {pw.field}
        </Dialog>
      )}
    </div>
  );
}
