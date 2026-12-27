import type { AppAiSettingView, Project } from '../../shared/types.js';
import { log, logError } from './log.js';
import { rerunApp } from './apps.js';
import { saveAppAi } from './appAi.js';
import { stopPreview } from './preview.js';

// FR-141 作ったアプリの生成 AI の接続を保存し直したら、動いているプレビューを止め（次に開くと新しい接続で起動する）、
// 公開中のアプリを新しい接続で動かし直す（B-194）。権限と「生成 AI の利用」を選んだかは呼ぶ側で確かめる
export async function saveAppAiAndRestart(project: Project, input: unknown): Promise<AppAiSettingView> {
  const view = await saveAppAi(project.id, input);
  // BR-20 API キーはログに出さない
  log(`作ったアプリの生成 AI の接続を保存しました project=${project.id}`);
  stopPreview(project.id, '作ったアプリの生成 AI の接続を変えたため');
  if (project.publicPath && !project.archivedAt) {
    try {
      await rerunApp(project);
    } catch (error) {
      logError(`公開中のアプリを新しい接続で動かし直せませんでした project=${project.id}`, error);
    }
  }
  return view;
}
