// The check that stops a push with a key. The keys here are built from pieces, so this file itself holds none.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { find } = createRequire(import.meta.url)('../scripts/security/check-secrets.cjs');
const mixed = 'q7Rk2LmZ9xWv4TnB6cYd8HsJ3pGf5VaE';
const jwt = role => ['{"alg":"HS256"}', `{"role":"${role}"}`, 'signature-of-this-token'].map(p => Buffer.from(p).toString('base64url')).join('.');

test('a secret key is found, the public ones pass', () => {
  for (const key of [jwt('service_role'), `sb_${'secret'}_${mixed}`, `const appSecret = '${mixed}';`]) assert.equal(find(key).length, 1);
  for (const open of [jwt('anon'), `const SUPABASE_ANON_KEY = 'sb_publishable_${mixed}';`]) assert.deepEqual(find(open), []);
});
