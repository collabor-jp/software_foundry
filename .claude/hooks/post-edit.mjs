// PostToolUse（Edit・Write・MultiEdit）: 編集したファイルの、変えた行にリンターをかける。
// 問題があれば exit 2 で直し方を返し、AI が直すまで繰り返す（docs/implementation.md「5.6. ハーネス」）
import { lintFile, readStdin } from './lib.mjs';

const file = readStdin().tool_input?.file_path;
const problems = file ? lintFile(file) : [];
if (problems.length > 0) {
  process.stderr.write(`リンターの指摘（変えた行だけ）。すべて直してから続ける:\n${problems.join('\n')}\n`);
  process.exitCode = 2;
}
