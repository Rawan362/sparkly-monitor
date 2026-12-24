// Run with:  node --test tests/no-secrets.test.mjs
// This repository is public. No file in it may hold a Supabase service key (a JWT whose role is service_role), a private key block, or a known secret token shape.
// The test prints file names and counts only, never a value.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n').filter((f) => f && !/\.(png|jpe?g|ico|webp|gif|woff2?)$/i.test(f));
const JWT = /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g;
const SHAPES = { 'private key block': /-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'Anthropic key': /sk-ant-[A-Za-z0-9_-]{20,}/, 'GitHub token': /\b(?:ghp|gho|ghs|ghu|ghr)_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}/, 'AWS key id': /\bAKIA[0-9A-Z]{16}\b/, 'Slack token': /\bxox[abprs]-[A-Za-z0-9-]{10,}/, 'Meta access token': /\bEAA[A-Za-z0-9]{40,}/, 'Telegram bot token': /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/ };
const role = (jwt) => { try { const p = jwt.split('.')[1]; return JSON.parse(Buffer.from(p.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')).role; } catch (e) { return ''; } };

test('this file is ASCII', () => {
  assert.equal([...fs.readFileSync(fileURLToPath(import.meta.url), 'utf8')].filter((c) => c.charCodeAt(0) > 127).length, 0);
});

test('no tracked file holds a service_role key or any known secret shape (the anon key is public by design and is allowed)', () => {
  const bad = [];
  for (const f of files) {
    let s; try { s = fs.readFileSync(path.join(root, f), 'utf8'); } catch (e) { continue; }
    for (const j of s.match(JWT) || []) if (role(j) === 'service_role') bad.push(f + ': service_role key');
    for (const [name, re] of Object.entries(SHAPES)) if (re.test(s)) bad.push(f + ': ' + name);
  }
  assert.deepEqual(bad, []);
});

test('the manual send workflow reads its database key from the n8n environment, not from the file', () => {
  const s = fs.readFileSync(path.join(root, 'n8n-workflows/monitor-manual-send-handler.json'), 'utf8');
  JSON.parse(s);
  assert.ok(s.includes('const serviceRoleKey = $env.SUPABASE_SERVICE_KEY;'));
});
