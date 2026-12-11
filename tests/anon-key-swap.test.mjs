// Run with:  node --test tests/anon-key-swap.test.mjs
// The web app's public Supabase key lives in exactly one constant in index.html and one in ads-connect.html. This test keeps them the same value, keeps every use going
// through the constant (no copy of the key anywhere else), and after the move to the new publishable key checks that no legacy JWT-shaped key is left in either page.
// It prints names and counts only, never the key.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const DEF = /(?:const|var|let)\s+SUPABASE_ANON_KEY\s*=\s*'([^']+)'/g;
const JWT = /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g;

test('this file is ASCII', () => {
  assert.equal([...fs.readFileSync(fileURLToPath(import.meta.url), 'utf8')].filter((c) => c.charCodeAt(0) > 127).length, 0);
});

test('each page defines the key once, both pages hold the same value, and the key is written nowhere else', () => {
  const vals = {};
  for (const f of ['index.html', 'ads-connect.html']) {
    const s = read(f); const defs = [...s.matchAll(DEF)];
    assert.equal(defs.length, 1, f + ': one definition');
    vals[f] = defs[0][1];
    assert.equal(s.split(vals[f]).length - 1, 1, f + ': the key text appears only in its definition');
  }
  assert.equal(vals['index.html'], vals['ads-connect.html'], 'both pages use the same key');
});

test('once the key is the new publishable key, no legacy JWT-shaped key is left in either page; the older key must still be an anon-role key', () => {
  for (const f of ['index.html', 'ads-connect.html']) {
    const s = read(f); const v = [...s.matchAll(DEF)][0][1];
    if (/^sb_publishable_[A-Za-z0-9_-]{20,}$/.test(v)) assert.deepEqual(s.match(JWT) || [], [], f + ': no legacy JWT left');
    else {
      assert.ok(JWT.test(v) || /^eyJ/.test(v), f + ': still the older key');
      const p = v.split('.')[1]; const role = JSON.parse(Buffer.from(p.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')).role;
      assert.equal(role, 'anon', f + ': the older key must be the anon role, never a service key');
    }
    JWT.lastIndex = 0;
  }
});
