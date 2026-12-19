import { Marked } from 'marked';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const SAFE_URL = /^https?:\/\//i;

// FR-20 全文の Markdown を整形して出す（B-072）。AI が書いた文なので、中の HTML は文字のまま出し、
// リンクは http・https だけを開ける。画像は外から読み込まずに代わりの文字だけを出す
const md = new Marked({
  gfm: true,
  async: false,
  renderer: {
    html({ text }) { return esc(text); },
    link({ href, title, tokens }) {
      const inner = this.parser.parseInline(tokens);
      return SAFE_URL.test(href) ? `<a href="${esc(href)}" target="_blank" rel="noreferrer"${title ? ` title="${esc(title)}"` : ''}>${inner}</a>` : inner;
    },
    image({ text }) { return esc(text); },
  },
});

export function Markdown({ text }: { text: string }) {
  return <div className="md" data-testid="doc-view" dangerouslySetInnerHTML={{ __html: md.parse(text) as string }} />;
}
