// The check that stops a push with a key. The keys here are built from pieces, so this file itself holds none.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

// inside a git hook GIT_DIR points at the real repository; the git commands below must never reach it
for (const k of Object.keys(process.env)) if (k.startsWith('GIT_')) delete process.env[k];

const { find } = createRequire(import.meta.url)('../scripts/security/check-secrets.cjs');
const mixed = 'q7Rk2LmZ9xWv4TnB6cYd8HsJ3pGf5VaE';
const jwt = role => ['{"alg":"HS256"}', `{"role":"${role}"}`, 'signature-of-this-token'].map(p => Buffer.from(p).toString('base64url')).join('.');

test('a secret key is found, the public ones pass', () => {
  for (const key of [jwt('service_role'), `sb_${'secret'}_${mixed}`, `const appSecret = '${mixed}';`]) assert.equal(find(key).length, 1);
  for (const open of [jwt('anon'), `const SUPABASE_ANON_KEY = 'sb_publishable_${mixed}';`]) assert.deepEqual(find(open), []);
});

test('a key on another branch, and one written while resolving a merge, are found before a push', async () => {
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
  const { execFileSync, spawnSync } = await import('node:child_process');
  const { tmpdir } = await import('node:os');
  const { join, resolve } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'keys-'));
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.invalid', ...a], { cwd: dir, encoding: 'utf8' }).trim();
  const put = text => { writeFileSync(join(dir, 'a.txt'), text); git('add', 'a.txt'); };
  const scan = (tip) => spawnSync('node', [resolve('scripts/security/check-secrets.cjs'), '--push'], { cwd: dir, input: `refs/heads/x ${tip} refs/heads/x ${'0'.repeat(40)}\n` }).status;
  git('init', '-q', '-b', 'main');
  put('one\n'); git('commit', '-qm', '1');
  git('checkout', '-q', '-b', 'other'); put(`sb_${'secret'}_${mixed}\n`); git('commit', '-qm', '2'); put('two\n'); git('commit', '-qm', '3');
  git('checkout', '-q', 'main');
  assert.equal(scan(git('rev-parse', 'main')), 0);
  assert.equal(scan(git('rev-parse', 'other')), 1);
  git('checkout', '-q', '-b', 'side'); put('side\n'); git('commit', '-qm', '4');
  git('checkout', '-q', 'main'); put('main\n'); git('commit', '-qm', '5');
  spawnSync('git', ['merge', 'side'], { cwd: dir });
  put(`sb_${'secret'}_${mixed}\n`); git('commit', '-qm', 'merge'); put('clean\n'); git('commit', '-qm', '6');
  assert.equal(scan(git('rev-parse', 'main')), 1);
  rmSync(dir, { recursive: true, force: true });
});
