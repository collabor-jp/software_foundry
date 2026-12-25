// サンプルデータ（data/sample/seed.json）を DB_PATH のデータベースに入れる。入っていれば消して入れ直す
process.env.FAKE_DELAY_MS = '0';
import fs from 'node:fs';
import path from 'node:path';
import type { AiSetting, Density, Project, Question, Step } from '../../shared/types.js';
import { APPS_DIR, BASE_PATH, BUILDS_DIR, DB_PATH, INFRA_MODE, PROXY_DIR, REMOTES, WORKSPACES } from './config.js';
import { removeAllApps } from './apps.js';
import { db, find, insert, update } from './db.js';
import { hashPassword } from './auth.js';
import { putSecret } from './aws.js';
import { readSheets } from './files.js';
import { nowIso } from './dates.js';
import * as ws from './workspace.js';
import { fake } from './ai/fake.js';
import type { AiTask } from './ai/types.js';

// BR-29 サンプル（偽の AI で作った架空のプロジェクトと利用者）は、AWS の環境に入れない。最初の管理者は npm run create-admin（FR-102）
if (INFRA_MODE === 'aws') {
  console.error('AWS の環境（INFRA_MODE=aws）には、サンプルデータを入れません。最初の管理者は npm run create-admin で作ってください');
  process.exit(1);
}

const SAMPLE = path.resolve('../data/sample');
interface SeedProject { folder: string; appName: string; owner: string; startedOn: string; upTo: 'input' | 'prototype' | 'review' | 'improve'; draft: string[]; data: string[]; density?: Density; fixes?: string[]; hours: number[]; }
const seed = JSON.parse(fs.readFileSync(path.join(SAMPLE, 'seed.json'), 'utf8')) as {
  password: string; users: { loginId: string; name: string; role: 'admin' | 'member' }[];
  aiSettings?: (Partial<AiSetting> & { apiKey: string })[]; projects: SeedProject[];
};

const TABLES = ['proposals', 'review_items', 'findings', 'improvements', 'releases', 'step_times', 'history', 'questions', 'data_sheets', 'project_files', 'job_events', 'jobs', 'projects', 'ai_settings', 'sessions', 'users'];
db.pragma('foreign_keys = OFF');
for (const t of TABLES) db.prepare(`DELETE FROM ${t}`).run();
db.pragma('foreign_keys = ON');
// 前のデータベースの公開中のアプリも消す（B-039）
removeAllApps();
for (const d of [WORKSPACES, REMOTES, APPS_DIR, BUILDS_DIR]) fs.rmSync(d, { recursive: true, force: true });
// 振り分けのフォルダはリバースプロキシがマウントしているので、フォルダは残して中身だけ消す（消すと、マウントが消したフォルダを指したままになる）
for (const f of fs.existsSync(PROXY_DIR) ? fs.readdirSync(PROXY_DIR) : []) fs.rmSync(`${PROXY_DIR}/${f}`, { force: true });

const userIds = new Map<string, number>();
const pw = hashPassword(seed.password);
for (const u of seed.users) userIds.set(u.loginId, insert('users', { loginId: u.loginId, name: u.name, role: u.role, passwordHash: pw, mustChangePassword: false, createdOn: '2026-11-01' }));
const admin = userIds.get('yamamoto') ?? 1;
// サンプルに生成 AI の設定は入れない。テストは e2e/seed-ai.json を SEED_AI で渡す（BR-26）
const aiSettings = process.env.SEED_AI ? (JSON.parse(fs.readFileSync(process.env.SEED_AI, 'utf8')) as typeof seed.aiSettings) ?? [] : seed.aiSettings ?? [];
for (const [i, s] of aiSettings.entries()) {
  const secretRef = `factory/ai/c${i + 1}`; // B-170 接続ごと
  await putSecret(secretRef, s.apiKey);
  insert('ai_settings', { id: i + 1, name: s.name ?? `接続 ${i + 1}`, provider: s.provider, active: s.active ?? i === 0, useProxy: s.useProxy ?? false, endpoint: s.endpoint ?? null, model: s.model, secretRef, updatedBy: admin, updatedAt: nowIso(), verifiedAt: process.env.SEED_AI ? nowIso() : null });
}

const setting = { id: 0, name: 'fake', provider: 'anthropic', active: true, endpoint: null, model: 'fake', models: null, useProxy: false, updatedBy: admin, updatedAt: '' } as AiSetting;

for (const sp of seed.projects) {
  let clock = new Date(`${sp.startedOn}T09:00:00+09:00`).getTime();
  const at = () => nowIso(new Date(clock));
  const id = insert('projects', { folder: sp.folder, appName: sp.appName, ownerId: userIds.get(sp.owner), startedAt: at(), updatedAt: at() });
  const p = () => find<Project>('projects', { id })[0];
  const ai = (task: AiTask) => fake.run(setting, '', { id, folder: sp.folder, appName: sp.appName, designSystem: p().designSystem, protoVersion: p().protoVersion }, task, '', { enter: async () => undefined, activity: async () => undefined, add: async () => undefined, edited: async () => undefined });
  const record = (text: string) => {
    const pr = p();
    const sha = ws.commit(id, text);
    insert('history', { projectId: id, at: at(), step: pr.step, stage: pr.stage, text, commitSha: sha,
      snapshot: { step: pr.step, stage: pr.stage, checked: pr.checked, density: pr.density, designSystem: pr.designSystem, protoVersion: pr.protoVersion, previewOpened: pr.previewOpened, failingAcceptance: pr.failingAcceptance, releasedVersion: pr.releasedVersion, reviewRound: pr.reviewRound, testRound: pr.testRound } });
    clock += 5 * 60_000;
  };
  // ステップの時間：hours の i 番目をステップ i+1 にかけた時間とする
  let stepStart = at();
  const nextStep = (step: number) => {
    const h = sp.hours[step - 2] ?? 0.5;
    clock = new Date(stepStart).getTime() + h * 3_600_000;
    insert('step_times', { projectId: id, step: step - 1, startedAt: stepStart, endedAt: at() });
    stepStart = at();
    update('projects', { id }, { step, stage: 0, previewOpened: false });
    record(`${step - 1}. を終えました`);
  };

  ws.init(id);
  record('プロジェクトを始めました');
  for (const [kind, files] of [['draft', sp.draft], ['data', sp.data]] as const) {
    for (const f of files) {
      const buf = fs.readFileSync(path.join(SAMPLE, f));
      ws.write(id, `${kind === 'draft' ? 'docs/アプリ原案' : 'data/業務データ'}/${f}`, buf);
      const fid = insert('project_files', { projectId: id, kind, fileName: f, size: buf.length, uploadedAt: at() });
      if (kind === 'data') for (const s of await readSheets(f, buf)) insert('data_sheets', { fileId: fid, sheet: s.sheet, columns: s.columns, rowCount: s.rowCount });
    }
  }
  if (sp.draft.length || sp.data.length) record('アプリ原案と業務データを置きました');
  if (sp.upTo === 'input') {
    insert('step_times', { projectId: id, step: 1, startedAt: stepStart });
    continue;
  }
  ws.write(id, '.factory/estimate.json', JSON.stringify({ unknowns: 7 }));
  await ws.createRemote(id, sp.folder);
  update('projects', { id }, { checked: true, repoUrl: path.join(REMOTES, `${sp.folder}.git`) });
  record('内容をチェックしました');
  nextStep(2);

  const qs = (await ai({ kind: 'questions', count: 3 })).questions ?? [];
  qs.forEach((q, i) => insert('questions', { projectId: id, scene: 'interview', no: i + 1, category: q.category, text: q.text, options: q.options, answer: q.options[0], answeredAt: at() }));
  update('projects', { id }, { density: sp.density, stage: 2 });
  const answered = find<Question>('questions', { projectId: id, scene: 'interview' });
  await ai({ kind: 'planningDocs', answers: answered.map((q) => ({ q: q.text, a: q.answer ?? '' })) });
  ws.write(id, '.factory/planning-docs.json', JSON.stringify({ at: at() })); // B-129 段階「企画書の作成」で作った
  update('projects', { id }, { stage: 3 });
  record(`企画インタビューに答えました（${answered.length} 問）`);
  nextStep(3);

  update('projects', { id }, { designSystem: 'spindle' });
  await ai({ kind: 'prototype', designSystem: 'spindle', version: 1 });
  update('projects', { id }, { protoVersion: 1, stage: 3 }); // B-131 段階「プロトタイプの修正」
  record('プロトタイプの版 1（Spindle）');
  for (const [i, fix] of (sp.fixes ?? []).entries()) {
    await ai({ kind: 'prototype', designSystem: 'spindle', version: i + 2, fix });
    update('projects', { id }, { protoVersion: i + 2 });
    record(`プロトタイプの版 ${i + 2}（${fix}）`);
  }
  if (sp.upTo === 'prototype') {
    insert('step_times', { projectId: id, step: 3, startedAt: stepStart });
    continue;
  }
  nextStep(4);

  const specs = await ai({ kind: 'specs', answers: [] });
  (specs.items ?? []).forEach((it, idx) => insert('review_items', { projectId: id, kind: 'specs', idx, title: it.title, path: `${it.path}#${it.heading}`, summary: it.summary, points: it.points }));
  update('projects', { id }, { stage: (specs.items ?? []).length - 1 });
  record('要件定義書・設計書を作り、5 つの内容を確かめました');
  nextStep(5);

  const plan = await ai({ kind: 'plan' });
  (plan.items ?? []).forEach((it, idx) => insert('review_items', { projectId: id, kind: 'plan', idx, title: it.title, path: `${it.path}#${it.heading}`, summary: it.summary, points: it.points }));
  await ai({ kind: 'build', note: '初版' });
  update('projects', { id }, { stage: 4, previewOpened: true, reviewRound: 1 }); // B-135 5. の段階「レビュー」は 4
  record('初版を作り、プレビューで確かめました');
  const review = await ai({ kind: 'review' });
  for (const f of review.findings ?? []) insert('findings', { projectId: id, round: 1, kind: 'review', code: f.code, text: f.text, why: f.why, isAcceptance: false, action: 'fix' });
  record(`レビューをしました（指摘 ${(review.findings ?? []).length} 件）`);
  if (sp.upTo === 'review') {
    insert('step_times', { projectId: id, step: 5, startedAt: stepStart });
    continue;
  }
  for (const f of find<{ id: number }>('findings', { projectId: id })) update('findings', { id: f.id }, { result: '修正済み' });
  // 初版 v1.0.0 と改善 v1.1.0 をデプロイしてリリースした状態にする（コンテナは起動しない。次に「デプロイする」と起動する。B-039）
  const publicName = sp.folder.toLowerCase().replace(/_/g, '-');
  update('projects', { id }, { publicName, publicPath: `${BASE_PATH}/apps/${publicName}` });
  for (const [i, v] of ['v1.0.0', 'v1.1.0'].entries()) {
    const rid = insert('releases', { projectId: id, version: v, imageTag: `${publicName}-${v}`, deployedAt: at(), opened: true, checked: true, releasedAt: at() });
    if (i === 0) {
      record(`版 ${v} をリリースしました`);
      nextStep(6);
    } else {
      ws.addBacklog(id, 'B-005', '休日出勤を別の列で集計する');
      insert('improvements', { projectId: id, backlogNo: 'B-005', text: '休日出勤を別の列で集計する', status: 'released', planFull: 'B-005 の計画', checked: true, next: 'review', releaseId: rid });
      ws.removeBacklog(id, 'B-005');
      update('projects', { id }, { releasedVersion: v, stage: 0, reviewRound: 0 });
      record(`版 ${v} をリリースしました`);
    }
  }
  clock += (sp.hours[5] ?? 1) * 3_600_000;
  insert('step_times', { projectId: id, step: 6, startedAt: stepStart, endedAt: at() });
  insert('step_times', { projectId: id, step: 6, startedAt: at() });
  update('projects', { id }, { step: 6 as Step });
}
// サンプルのプロジェクトは、いまのステップまでの説明を見せたものとする（BR-31）
for (const p of find<Project>('projects')) update('projects', { id: p.id }, { introSeen: Array.from({ length: p.step }, (_, i) => (i + 1) as Step) });
console.log(`サンプルデータを入れました: ${DB_PATH}`);
