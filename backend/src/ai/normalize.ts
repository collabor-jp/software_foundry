import { log } from '../log.js';
import { usesJson, type AiOutput, type AiTask, type FindingDraft, type QuestionDraft, type ReviewItemDraft } from './types.js';

// AI の結果を、使う前に確かめる。使えない項目は捨て、処理で要る項目が欠けていたら失敗にする（docs/design-architecture.md）。質問の category だけは表示の分類なので補う
// 本物の AI は、指示した形と少し違う JSON を返すことがあるため
const CATEGORIES = ['業務の流れ', '業務ルール', '初版の範囲', '使う人と場面'];
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);
// B-183 画面が「未決事項にする」を付け、4. は実施するフェーズを別に選ぶので、同じ意味の選択肢は捨てる
const UNDECIDED_RE = /未決/;
const PHASE_RE = /1→10|10→100|1 →10|初版に入れる|バックログ/;
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : []);

export function normalize(task: AiTask, raw: unknown): AiOutput {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const notes: string[] = [];
  const out: AiOutput = {};
  if (r.unknowns !== undefined) out.unknowns = Math.max(0, Math.round(Number(r.unknowns)) || 0);
  // B-177 ファイルごとの分析結果。名前か要約が空のものは捨てる（なくても失敗にしない）
  if (r.files !== undefined) {
    const src = list(r.files);
    out.files = src.map((f) => ({ name: str(f.name), summary: str(f.summary) })).filter((f) => f.name && f.summary);
    notes.push(`files ${out.files.length} 件（捨てた ${src.length - out.files.length}）`);
  }
  if (r.questions !== undefined) {
    const src = list(r.questions);
    let filled = 0;
    out.questions = src.map((q): QuestionDraft | null => {
      const text = str(q.text ?? q.question);
      if (!text) return null;
      let category = str(q.category);
      if (!category) { category = task.kind === 'specsQuestions' ? '業務ルール' : CATEGORIES[0]; filled++; }
      const options = strs(q.options ?? q.choices).filter((o) => !UNDECIDED_RE.test(o) && !(task.kind === 'specsQuestions' && PHASE_RE.test(o)));
      return { category, text, options: options.slice(0, 6) };
    }).filter((q): q is QuestionDraft => !!q);
    notes.push(`questions ${out.questions.length} 件（捨てた ${src.length - out.questions.length}・category を補った ${filled}）`);
  }
  if (r.items !== undefined) {
    const src = list(r.items);
    out.items = src.map((it): ReviewItemDraft | null => {
      const title = str(it.title);
      if (!title) return null;
      return { title, path: str(it.path) || 'docs/PRD.md', heading: str(it.heading) || `## ${title}` };
    }).filter((x): x is ReviewItemDraft => !!x);
    notes.push(`items ${out.items.length} 件（捨てた ${src.length - out.items.length}）`);
  }
  if (r.changes !== undefined) {
    out.changes = list(r.changes).map((c) => ({ where: str(c.where), before: str(c.before), after: str(c.after) })).filter((c) => c.before || c.after);
    notes.push(`changes ${out.changes.length} 件`);
  }
  if (r.findings !== undefined) {
    const src = list(r.findings);
    out.findings = src.map((f, i): FindingDraft | null => {
      const text = str(f.text);
      if (!text) return null;
      const code = str(f.code) || `${task.kind === 'review' ? 'CR' : 'T'}-${i + 1}`;
      return { code, text, why: str(f.why), isAcceptance: f.isAcceptance === true || /^AC-\d+/.test(code) };
    }).filter((x): x is FindingDraft => !!x);
    notes.push(`findings ${out.findings.length} 件（捨てた ${src.length - out.findings.length}）`);
  }
  if (typeof r.full === 'string') { out.full = r.full; notes.push(`full ${r.full.length} 文字`); }
  if (typeof r.planFull === 'string') { out.planFull = r.planFull; notes.push(`planFull ${r.planFull.length} 文字`); }
  log(`AI の結果 kind=${task.kind}: ${notes.join('・') || '項目なし'}`, 'ai');
  // BR-29 処理で要る項目が欠けていたら、決まった値で補わずに処理を失敗にする（作った覚えのない中身を出さないため）
  const missing = (usesJson(task) ? REQUIRED[task.kind] ?? [] : []).filter(([key, nonEmpty]) => {
    const v = out[key];
    return v === undefined || (nonEmpty && (Array.isArray(v) || typeof v === 'string') && v.length === 0);
  }).map(([key]) => key);
  if (missing.length) throw new Error(`AI の結果に ${missing.join('・')} がありませんでした`);
  return out;
}

// 処理ごとに要る項目と、空を認めないか（docs/design-architecture.md「バックエンドの処理の記録」）
const REQUIRED: Partial<Record<AiTask['kind'], [keyof AiOutput, boolean][]>> = {
  estimate: [['unknowns', false]],
  questions: [['questions', true]],
  specsQuestions: [['questions', false]],
  plan: [['items', true]],
  proposal: [['changes', true], ['full', true]],
  sectionFix: [['full', true]],
  review: [['findings', false]],
  improvePlan: [['planFull', true]],
};
