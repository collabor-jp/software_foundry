import { useCallback, useEffect, useState } from 'react';
import type { Me, ProjectCard, ProjectView } from '../../../shared/types';
import { api } from '../api';
import { Button, ConfirmTable, Dialog, PhaseLabel, useApp, usePassword } from '../components/ui';
import { dateTime } from '../format';

// SC-01 プロジェクトの一覧
export function ProjectList() {
  const { fail, navigate } = useApp();
  const openAiSettings = useCallback(() => navigate('/admin/ai'), [navigate]);
  const [cards, setCards] = useState<ProjectCard[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [archived, setArchived] = useState(false); // FR-100 アーカイブしたプロジェクトも表示する
  const [removing, setRemoving] = useState<ProjectCard | null>(null); // FR-106 削除の確認のダイアログ
  const pw = usePassword(); // BR-33
  const load = useCallback(() => { api.get<ProjectCard[]>(`/projects${archived ? '?archived=1' : ''}`).then(setCards, fail); }, [fail, archived]);
  useEffect(load, [load]);
  const [me, setMe] = useState<Me | null>(null); // BR-43 設定が済むまでプロジェクトを作らせない。ログインの後に接続を確かめても分かるよう、開くたびに取る（B-099）
  useEffect(() => { api.get<Me>('/auth/me').then(setMe, fail); }, [fail]);
  const notReady = me !== null && !me.aiReady;

  async function restore(c: ProjectCard) {
    try {
      await api.post(`/projects/${c.id}/restore`);
      load();
    } catch (e) {
      fail(e);
    }
  }

  async function remove(c: ProjectCard) {
    setBusy(true);
    try {
      await api.delete(`/projects/${c.id}`, { password: pw.password });
      setRemoving(null);
      load();
    } catch (e) {
      pw.fail(e);
    } finally {
      setBusy(false);
    }
  }

  async function create() {
    setBusy(true);
    try {
      const p = await api.post<ProjectView>('/projects');
      navigate(`/projects/${p.id}`);
    } catch (e) {
      fail(e);
      setBusy(false);
    }
  }

  return (
    <section>
      <div className="mb-5 flex items-end justify-between">
        <div>
          <h1 className="m-0 text-[24px]">ホーム</h1>
        </div>
        <div className="flex items-center gap-4">
          <label className="flex cursor-pointer items-center gap-2"><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} className="h-5 w-5 accent-primary" />アーカイブしたプロジェクトを表示</label>
          <Button onClick={create} disabled={busy || !me || notReady}>＋ 新しいプロジェクト</Button>
        </div>
      </div>
      {notReady && (
        <div className="mb-4 flex items-center gap-4 rounded-lg border border-warn bg-[#FFF6EB] px-4 py-2 font-bold text-warn-text" data-testid="setup-needed">
          {me?.role === 'admin' ? <>
            <span className="flex-1">システム管理の「生成AIプロバイダ」で生成 AI の接続を確かめると、プロジェクトを作れます。</span>
            <Button variant="secondary" onClick={openAiSettings}>システム管理を開く</Button>
          </> : <span>ソフトウェアファウンドリの設定が済んでいないため、プロジェクトを作れません。管理者に設定を頼んでください</span>} {/* MSG-E54（BR-43。B-099） */}
        </div>
      )}
      {cards && cards.length === 0 && <p className="text-faint">まだプロジェクトがありません。「＋ 新しいプロジェクト」から始めます。</p>}
      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))' }}>
        {cards?.map((c) => (
          <article key={c.id} className="rounded-xl border border-line bg-white p-5" data-testid="project-card">
            <div className="flex flex-wrap gap-1.5">
              <PhaseLabel phase={c.phase} label={c.phaseLabel} />
              {c.archived && <span className="inline-block rounded-full bg-line px-2.5 py-0.5 text-[12px] font-bold text-sub">アーカイブ済み</span>}
            </div>
            <h2 className="mb-0.5 mt-2 overflow-hidden text-ellipsis whitespace-nowrap text-[17px]">{c.appName}</h2>
            {/* FR-11 1 行に 1 つ（B-042） */}
            <div className="text-[12px] text-sub" data-testid="card-folder">プロジェクト名 {c.folder || '（まだありません）'}</div>
            <div className="text-[12px] text-sub" data-testid="card-started">作成日時 {dateTime(c.startedAt)}</div>
            <div className="text-[12px] text-sub" data-testid="card-updated">最終更新 {dateTime(c.updatedAt)}</div>
            <div className="my-3 flex gap-1" aria-label="進み具合">
              {c.stepsDone.map((d, i) => <span key={i} className={`h-1.5 flex-1 rounded-full ${d ? 'bg-primary' : i + 1 === c.step ? 'bg-progress' : 'bg-line'}`} />)}
            </div>
            <div className="text-[13px]">いまのステップ: {c.stepName}</div>
            <div className="text-[12px] text-sub">{c.note}</div>
            <div className="mt-3 flex justify-end gap-2">{c.archived
              ? <><Button variant="secondary" onClick={() => restore(c)}>通常のプロジェクトに戻す</Button><Button variant="danger" onClick={() => { pw.reset(); setRemoving(c); }}>削除</Button></>
              : <Button variant="secondary" onClick={() => navigate(`/projects/${c.id}`)}>選択</Button>}</div>
          </article>
        ))}
      </div>
      {removing && (
        // BR-33 確かめる入力はパスワードだけ（B-114）
        <Dialog title="プロジェクトの削除" width={560} actions={<><Button variant="gray" onClick={() => setRemoving(null)}>キャンセル</Button><Button variant="danger" onClick={() => remove(removing)} disabled={busy || !pw.password}>削除</Button></>}>
          <p className="mt-0">削除すると元に戻せません。</p>
          {/* docs/design-features.md SC-01 の確かめる内容の表（B-075・B-114） */}
          <ConfirmTable rows={[
            { cat: '消えるもの', item: 'アプリ名', val: removing.appName || '—' },
            { cat: '消えるもの', item: 'プロジェクト名', val: removing.folder || '—' },
            { cat: '消えるもの', item: 'ソフトウェアファウンドリのデータ', val: 'ファイル・質問・履歴・ステップの時間・処理の記録。利用状況からも消えます' },
            removing.refs.appUrl && { cat: '消えるもの', item: '公開中のアプリ', val: `${removing.refs.appUrl} と、このプロジェクトに登録したアプリのパス` },
            removing.refs.repoName && { cat: '名前を変えて残るもの', item: 'GitHub のリポジトリ', val: `${removing.refs.repoName} → ${removing.refs.repoName}-deleted-日時` },
            removing.refs.appDataName && { cat: '名前を変えて残るもの', item: '作ったアプリのデータのフォルダ', val: `${removing.refs.appDataName} → ${removing.refs.appDataName}-deleted-日時` },
          ]} />
          {pw.field}
        </Dialog>
      )}
    </section>
  );
}
