import { useState } from 'react';
import { api } from '../api';
import { Button, Check, Req, Tabs, useApp } from '../components/ui';
import type { StepProps } from '../projects/ProjectFrame';

// SC-10 段階「リリース」
export function ReleaseStage({ p, reload }: StepProps) {
  const { run, notify, fail } = useApp();
  const rel = p.currentRelease;
  const [tab, setTab] = useState<'windows' | 'aws'>('windows');
  const [displayName, setDisplayName] = useState(rel?.displayName ?? p.appName);
  const [bucket, setBucket] = useState(rel?.bucket ?? 'factory-release');
  const [certificate, setCertificate] = useState(rel?.certificate ?? '');
  const [installDir, setInstallDir] = useState(rel?.installDir ?? '%LOCALAPPDATA%\\Programs');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const locked = !!rel;

  const errs = {
    displayName: !displayName.trim() ? 'アプリの表示名を入れてください' : /[\\/:*?"<>|]/.test(displayName) ? 'アプリ名に \\ / : * ? " < > | は使えません' : '',
    bucket: /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) ? '' : 'S3 のバケットの名前の形にしてください',
    installDir: installDir.trim() ? '' : 'インストール先を入れてください',
  };

  async function make() {
    setTried(true);
    if (Object.values(errs).some(Boolean)) return;
    setBusy(true);
    const r = await run('配布版を作っています', () => api.post(`/projects/${p.id}/releases`, { target: 'windows', displayName: displayName.trim(), bucket, certificate: certificate.trim() || null, installDir: installDir.trim() }));
    setBusy(false);
    if (r) notify('success', '配布版ができました。ダウンロードして確かめてください');
    await reload();
  }
  async function check(body: { checked?: boolean; acceptanceAck?: boolean }) {
    if (!rel) return;
    try { await api.put(`/projects/${p.id}/releases/${rel.id}/check`, body); } catch (e) { fail(e); }
    await reload();
  }

  const field = (label: string, v: string, set: (s: string) => void, err: string, name: string, optional?: boolean) => (
    <label className="block">
      <span className="mb-1 block font-bold">{label}<Req optional={optional} /></span>
      <input type="text" name={name} className="w-full" value={v} onChange={(e) => set(e.target.value)} disabled={locked || p.readOnly} aria-invalid={tried && !!err} />
      {tried && err && <span className="text-[13px] text-error">{err}</span>}
    </label>
  );

  return (
    <div>
      {p.failingAcceptance > 0 && (
        <div className="mb-4 rounded-xl border-2 border-warn bg-[#FFF8F0] p-4" data-testid="failing-acceptance">
          <div className="font-bold text-warn-text">! 通らない受け入れ条件が {p.failingAcceptance} 件あります。業務担当者が確かめてからリリースします。</div>
          <ul className="mb-2 mt-1">{(rel?.failingAcceptance ?? []).map((f) => <li key={f.id}><b>{f.code}</b> {f.text}</li>)}</ul>
          {rel && <Check label="通らない受け入れ条件を確かめた" checked={rel.acceptanceAck} onChange={(v) => check({ acceptanceAck: v })} disabled={p.readOnly} />}
        </div>
      )}
      <div className="mb-2 flex items-center justify-between">
        <Tabs label="リリースする先" value={tab} onChange={setTab} tabs={[{ key: 'windows', label: <>Windows（配布版）{rel?.checked ? ' ✓' : ''}</> }, { key: 'aws', label: 'AWS（デプロイ）' }]} />
        <span className="text-sub">版の番号 <b className="text-ink">{rel?.version ?? p.nextVersion}</b></span>
      </div>
      {tab === 'windows' ? (
        <div className="flex gap-6">
          <div className="grid flex-1 grid-cols-2 gap-4">
            {field('アプリの表示名', displayName, setDisplayName, errs.displayName, 'displayName')}
            {field('置き場（S3 のバケット）', bucket, setBucket, errs.bucket, 'bucket')}
            {field('コード署名の証明書', certificate, setCertificate, '', 'certificate', true)}
            {field('インストール先', installDir, setInstallDir, errs.installDir, 'installDir')}
          </div>
          <div className="w-64 pt-7">
            {!rel ? <Button onClick={make} disabled={busy || p.readOnly} className="w-full">配布版を作る</Button> : (
              <div className="flex flex-col gap-3">
                <a href={`/api/projects/${p.id}/releases/${rel.id}/download`} download onClick={() => setTimeout(() => void reload(), 800)}
                  className="inline-flex h-10 items-center justify-center rounded-full bg-selected px-4 text-[13px] font-bold text-green no-underline" data-testid="download">⤓ {rel.fileName}</a>
                <Check label={rel.checkLabel} checked={rel.checked} onChange={(v) => check({ checked: v })} disabled={!rel.downloaded || p.readOnly} hint="ダウンロードしてから付けられます" />
                {!rel.downloaded && <span className="text-[12px] text-sub">ダウンロードしてから確かめます</span>}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-line p-4">
          <p className="mt-0 text-sub">AWS へのデプロイは 10→100 で作ります。いまは入れられません。</p>
          <div className="grid grid-cols-2 gap-4 opacity-60">
            {['AWS アカウント ID', 'リージョン', '環境', '公開する URL の名前', 'アクセスできる人'].map((l) => (
              <label key={l} className="block"><span className="mb-1 block font-bold">{l}</span><input type="text" className="w-full" disabled /></label>
            ))}
          </div>
          <div className="mt-3 flex justify-end"><Button disabled>デプロイする</Button></div>
        </div>
      )}
      {locked && <p className="mb-0 mt-3 text-[13px] text-sub">作った後は、上の情報は変えられません</p>}
    </div>
  );
}
