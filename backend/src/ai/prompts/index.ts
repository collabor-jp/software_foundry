import * as ws from '../../workspace.js';
import { dataAsText, draftAsText } from '../../files.js';
import type { AiProject, AiTask } from '../types.js';

// 手順書のスキル（planning-interview・create-prototype・要件定義書と設計書のテンプレート・実装・レビュー・テスト・リリース）を移したプロンプト
const INSTRUCTIONS: Record<AiTask['kind'], string> = {
  estimate: 'アプリ原案と業務データを読み、分かること・分からないこと・資料どうしの食い違いを洗い出す。分からない項目の数を unknowns に入れた JSON を返す。',
  questions: 'プロトタイプ企画書の章立てで足りない情報を、業務担当者に聞く質問にする。カテゴリーは「業務の流れ」「業務ルール」「初版の範囲」「使う人と場面」。questions の JSON を返す。',
  planningDocs: '答えから、docs/プロトタイプ_企画書（アプリ名）.md の初期版と docs/プロトタイプ_インタビュー記録.md を書く。業務と機能のそれぞれの初版の範囲も書く。',
  prototype: '企画書と選んだデザインシステムから、docs/プロトタイプ_画面イメージ/index.html の 1 ファイルでプロトタイプを作る（直す）。決まったことを企画書に、理由をインタビュー記録に書き足す。',
  specsQuestions: '要件定義書・設計書のテンプレートに流し込むのに足りない業務の判断だけを、10 問までの questions の JSON で返す。',
  specs: '企画書・プロトタイプ・業務データ・インタビュー記録・質疑の記録をテンプレートに流し込み、CLAUDE.md と docs/ の 8 つのドキュメントを作る。確かめる 4 つの内容のサマリを items の JSON で返す。',
  proposal: '指定の節を、業務担当者の頼みに合わせて直す箇所を、場所・Before・After の changes の JSON で返す。ファイルは直さない。',
  sectionFix: '指定の節を、業務担当者の頼みに合わせて直した全文を full の JSON で返す。',
  plan: '要件定義書・設計書から実装計画を立て、docs/実装計画.md に書く。作る機能・作らないもの・未決事項の扱いの 3 つのサマリを items の JSON で返す。',
  build: '実装計画と要件定義書・設計書のとおりに、アプリを作る（直す）。受け入れ条件のテストも作る。',
  review: 'コードのレビューとセキュリティのレビューをし、指摘を findings の JSON で返す（番号は SR-n・CR-n）。',
  test: '選んだテストを作って流し、通らなかったものを findings の JSON で返す（受け入れ条件は AC-n で isAcceptance を true）。',
  fix: '対処が「修正」の指摘を直し、受け入れテストを流し直す。まだ通らない受け入れ条件の番号を failing の JSON で返す。',
  improvePlan: 'バックログの 1 件について、要件定義書・設計書を先に直す計画を planFull の JSON で返す。',
};

// 業務データとアプリ原案の中身も、そのまま渡す（BR-24。管理画面で設定した AI サービスにだけ送る）
export async function buildPrompt(project: AiProject, task: AiTask): Promise<string> {
  const parts = [`# 指示\n${INSTRUCTIONS[task.kind]}`, `# プロジェクト\nプロジェクト名: ${project.folder}\nアプリ名: ${project.appName}`];
  for (const f of ws.list(project.id, 'docs/アプリ原案')) {
    const buf = ws.readBuffer(project.id, `docs/アプリ原案/${f}`);
    if (buf) parts.push(`# アプリ原案 ${f}\n${await draftAsText(f, buf).catch(() => '')}`);
  }
  for (const f of ws.list(project.id, 'data/業務データ')) {
    const buf = ws.readBuffer(project.id, `data/業務データ/${f}`);
    if (buf) parts.push(`# 業務データ ${f}\n${await dataAsText(f, buf).catch(() => '')}`);
  }
  parts.push(`# タスク\n${JSON.stringify(task)}`);
  return parts.join('\n\n');
}
