// PreToolUse（Bash）: CLAUDE.md の「禁止事項」「コミット」「判断の原則」の決まりを、コマンドを流す前に確かめる
import { readStdin } from './lib.mjs';

// git の前のオプション（-C ディレクトリ・-c 設定）を読み飛ばす
const GIT = String.raw`\bgit\s+(?:-[Cc]\s+\S+\s+)*`;
const git = (rest, flags = 'u') => new RegExp(`${GIT}${rest}`, flags);

const RULES = [
  {
    decision: 'deny',
    reason: '履歴の書き換え（rebase・force push）はしない（CLAUDE.md「禁止事項」）。push が失敗したら、エラーの全文を報告して止まる',
    test: (cmd) => git(String.raw`rebase\b`).test(cmd) || git(String.raw`pull\b[^|;&]*\s--rebase\b`).test(cmd)
      || git(String.raw`push\b[^|;&]*\s(?:--force\b|--force-with-lease\b|-f\b|\+\S)`).test(cmd),
  },
  {
    decision: 'deny',
    reason: 'git add -A・git add .・git commit -a は使わない。コミットするファイルを名前で指定する（CLAUDE.md「禁止事項」の「無関係なファイルをコミットしない」）',
    test: (cmd) => git(String.raw`add\s+(?:--\s+)?(?:-A\b|--all\b|\.(?:\s|$)|:/)`).test(cmd) || git(String.raw`commit\b[^|;&'"]*\s(?:-[A-Za-z]*a[A-Za-z]*|--all)\b`).test(cmd),
  },
  {
    decision: 'deny',
    reason: 'コミットメッセージは「<type>: <何をしたかを日本語で>」（type は feat・fix・docs・refactor・test・chore）にする（CLAUDE.md「コミット」）',
    test: (cmd) => {
      if (!git(String.raw`commit\b`).test(cmd) || /--amend\b/u.test(cmd)) {
        return false;
      }
      const found = /<<\s*'?EOF'?\s*\n(?<heredoc>[^\n]*)/u.exec(cmd) ?? /\s(?:-m\s*|--message[=\s])(?:"(?<double>[^"\n]*)|'(?<single>[^'\n]*)|(?<bare>[^\s"'][^\s;&|]*))/u.exec(cmd);
      const subject = found ? (found.groups.heredoc ?? found.groups.double ?? found.groups.single ?? found.groups.bare ?? '').trim() : null;
      return subject !== null && !/^(?:feat|fix|docs|refactor|test|chore): \S/u.test(subject);
    },
  },
  {
    decision: 'ask',
    reason: 'push は、利用者が「push する」と答えたときだけ行う（CLAUDE.md「push の確認」）',
    test: (cmd) => git(String.raw`push\b`).test(cmd),
  },
  {
    decision: 'ask',
    reason: 'ライブラリの追加・版の変更は、理由を説明して利用者の承認を得てから行う（CLAUDE.md「技術選定上の制約」）',
    test: (cmd) => /\bnpm\s+(?:i|install|add)\s+[^-|;&\s]/u.test(cmd.replaceAll(/\s--prefix[=\s]\S+/gu, '').replaceAll(/\s--?[A-Za-z-]+(?:=\S+)?/gu, '')) || /\bnpm\s+(?:update|upgrade)\b/u.test(cmd),
  },
  {
    decision: 'ask',
    reason: 'データ損失を伴う操作（データベース・作業場所・バックアップ・リポジトリの削除や、変更の取り消し）は、実行前に利用者に確かめる（CLAUDE.md「判断の原則」）',
    test: (cmd) => /\brm\b[^|;&]*(?:\bdata(?:\/(?:app\.db|workspaces|backup|remotes)\b|\/?(?=\s|$))|\.git\b)/u.test(cmd)
      || /\bgh\s+repo\s+delete\b/u.test(cmd)
      || /\b(?:DROP\s+TABLE|DELETE\s+FROM)\b/iu.test(cmd)
      || git(String.raw`(?:reset\s+--hard|clean\s+-[a-z]*f|checkout\s+(?:--\s|\.(?:\s|$))|restore\s|stash\s+(?:drop|clear)\b|branch\s+-D\b)`).test(cmd),
  },
];

const command = String(readStdin().tool_input?.command ?? '');
const rule = RULES.find((item) => item.test(command));
if (rule) {
  const output = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: rule.decision, permissionDecisionReason: rule.reason } };
  process.stdout.write(JSON.stringify(output));
}
