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
const project = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
// the folder the push runs in: `cd there && git push` and `git -C there push` push that tree, not the project's
let dir = input.cwd || project;
for (const m of command.matchAll(/(?:^|[;&|(]\s*)cd\s+("[^"]+"|'[^']+'|[^\s;&|)]+)|\bgit\s+-C\s+("[^"]+"|'[^']+'|\S+)/g))
  dir = path.resolve(dir, (m[1] ?? m[2]).replace(/^["']|["']$/g, ''));
try {
  execFileSync('node', [path.join(project, 'scripts', 'security', 'check-secrets.cjs'), '--branches'], {
    cwd: dir,
    stdio: 'pipe'
  });
} catch (e) {
  process.stderr.write(`Push blocked.\n${e.stderr ?? e.message}`);
  process.exit(2);
}
