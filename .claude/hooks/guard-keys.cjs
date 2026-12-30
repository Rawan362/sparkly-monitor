// PreToolUse: block `git push` when a key is in the files or in a commit that is not pushed yet.
const { execFileSync } = require('node:child_process');
const path = require('node:path');

let input = {};
try {
  input = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
} catch {
  process.exit(0);
}
const command = input.tool_input?.command ?? '';
if (!/\bgit\s+(-C\s+\S+\s+)?push\b/.test(command)) process.exit(0);
const root = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
try {
  execFileSync('node', [path.join(root, 'scripts', 'security', 'check-secrets.cjs')], { cwd: root, stdio: 'pipe' });
} catch (e) {
  process.stderr.write(`Push blocked.\n${e.stderr ?? e.message}`);
  process.exit(2);
}
