/**
 * Stops a push that carries a key. Looks at every tracked file and at every line added by commits that are not on the server yet (a key taken
 * out again in a later commit is still in the history that would be pushed). Prints places and kinds, never a value. No dependency, no network.
 *
 *   node scripts/security/check-secrets.cjs                  tracked files + commits not pushed yet
 *   node scripts/security/check-secrets.cjs --range A..B     tracked files + the commits of that range (CI)
 *   node scripts/security/check-secrets.cjs --push           git's pre-push: every branch being pushed, as git names it on stdin
 *   node scripts/security/check-secrets.cjs --branches       every local branch's commits not pushed yet
 *
 * A value that is plainly made up (holds "test", "fake", "example", "1234" and the like) passes. Anything else that is not a real key goes into
 * allowed-keys.json as {"file", "hash"} with the hash this script prints; never put the value anywhere.
 * Limit: a short password or PIN looks like any other word and is not found.
 */
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const MADE_UP = /test|fake|dummy|example|sample|placeholder|not.?a.?real|xxxx|0000|1234|abcd|\.\.\./i;

const serviceKey = (jwt) => {
  try {
    return JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8')).role === 'service_role';
  } catch {
    return false;
  }
};
const random = (v) => {
  if (!/[0-9]/.test(v) || !/[A-Za-z]/.test(v)) return false;
  const n = new Map();
  for (const c of v) n.set(c, (n.get(c) ?? 0) + 1);
  return [...n.values()].reduce((e, k) => e - (k / v.length) * Math.log2(k / v.length), 0) >= 3.3;
};

/** [kind, pattern with the value in group 1 (or the whole match), extra condition] */
const RULES = [
  ['database service key', /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, serviceKey],
  ['database secret key', /sb_secret_[A-Za-z0-9_-]{20,}/g],
  ['database account token', /sbp_[a-f0-9]{40}/g],
  ['AI provider key', /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,}/g],
  ['Meta token', /\bEAA[A-Za-z0-9]{60,}/g],
  ['Telegram bot token', /\b[0-9]{8,10}:AA[A-Za-z0-9_-]{33}\b/g],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})/g],
  ['cloud access key', /\b(?:AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35})\b/g],
  ['chat app token', /\bxox[abprs]-[A-Za-z0-9-]{20,}/g],
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----(?:\\n|\s)*[A-Za-z0-9+/]{40,}/g],
  ['database address with password', /postgres(?:ql)?:\/\/[^\s:'"/]+:([^\s@'"<>[\]${}]{8,})@/g],
  [
    'key written into the code',
    /(?:KEY|SECRET|TOKEN|PASSWORD|PASSWD)[A-Z0-9_]*["']?\s*(?:[:=,]|\|\||\?\?)\s*["']([A-Za-z0-9+/_-]{20,})["']/gi,
    random
  ]
];

const hashOf = (v) => createHash('sha256').update(v).digest('hex').slice(0, 16);

/** The keys of one piece of text: [{kind, line, hash}]. */
function find(text) {
  const out = [];
  for (const [kind, pattern, also] of RULES)
    for (const m of text.matchAll(pattern)) {
      const value = m[1] ?? m[0];
      // a service key is read from its content, so a made-up looking word in it says nothing
      if (kind !== 'database service key' && MADE_UP.test(value)) continue;
      if (value.startsWith('sb_publishable_')) continue; // public by design
      if (also && !also(value)) continue;
      out.push({ kind, line: text.slice(0, m.index).split('\n').length, hash: hashOf(value) });
    }
  return out;
}

function main(argv, root = process.cwd()) {
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', maxBuffer: 1024 * 1024 * 512 });
  let allowed = [];
  try {
    allowed = JSON.parse(fs.readFileSync(path.join(root, 'scripts', 'security', 'allowed-keys.json'), 'utf8'));
  } catch {
    // no list, nothing is allowed
  }
  const ok = (file, hash) => allowed.some((a) => a.file === file && a.hash === hash);
  const found = [];
  for (const file of git('ls-files', '-z').split('\0').filter(Boolean)) {
    let text;
    try {
      text = fs.readFileSync(path.join(root, file), 'utf8');
    } catch {
      continue; // removed, or a submodule
    }
    for (const f of find(text)) if (!ok(file, f.hash)) found.push({ ...f, file });
  }
  const at = argv.indexOf('--range');
  let range = at >= 0 ? [argv[at + 1]] : ['HEAD', '--not', '--remotes'];
  if (argv.includes('--branches')) range = ['HEAD', '--branches', '--not', '--remotes'];
  if (argv.includes('--push')) {
    // "<local ref> <local sha> <remote ref> <remote sha>" per ref; an all-zero local sha deletes a branch and adds nothing
    const tips = fs
      .readFileSync(0, 'utf8')
      .split('\n')
      .map((l) => l.split(' ')[1])
      .filter((sha) => sha && !/^0+$/.test(sha));
    if (tips.length) range = [...tips, '--not', '--remotes'];
  }
  // --cc: also what was written while a merge was resolved
  const log = git('log', '-p', '--cc', '--no-color', '--unified=0', '--format=%x01%h', ...range, '--');
  for (const commit of log.split('\x01').slice(1)) {
    const id = commit.slice(0, commit.indexOf('\n'));
    for (const part of commit.split(/\ndiff --(?:git|cc|combined) /).slice(1)) {
      const file = /^\+\+\+ b\/(.*)$/m.exec(part)?.[1];
      if (!file) continue;
      const added = part.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++ '));
      for (const f of find(added.map((l) => l.slice(1)).join('\n')))
        if (!ok(file, f.hash)) found.push({ kind: f.kind, hash: f.hash, file, commit: id });
    }
  }
  return found;
}

module.exports = { find, main };

if (require.main === module) {
  const found = main(process.argv.slice(2));
  for (const f of found)
    console.error(`KEY: ${f.kind} in ${f.file}${f.commit ? ` (commit ${f.commit})` : `:${f.line}`} [hash ${f.hash}]`);
  if (found.length) {
    console.error(
      `${found.length} place(s) look like a key. Nothing may be pushed with a key: take it out of every commit that is not pushed yet,` +
        ' and replace the key if it ever left this computer.'
    );
    process.exit(1);
  }
  console.log('No key found.');
}
