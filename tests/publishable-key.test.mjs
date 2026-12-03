// Run with:  node --test tests/publishable-key.test.mjs
// The Supabase public key constant: empty = legacy key as before; a publishable key goes only as apikey and never as Authorization. Fake values only.
// Browser tests are skipped when Playwright is not installed (it is installed in CI). The static checks always run. Fixed text only: no real data.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let chromium = null;
try { chromium = createRequire(import.meta.url)('playwright').chromium; } catch (e) {
  try { chromium = createRequire('/opt/node-tools/node_modules/')('playwright').chromium; } catch (e2) { chromium = null; }
}
const skip = chromium ? false : 'Playwright is not installed';
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');


const FAKE = 'sb_publishable_FAKE_TEST_VALUE_ONLY';
function makeServer(newKey) {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0];
      const file = path.join(root, f);
      if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
      let data = fs.readFileSync(file);
      if (f === '/index.html' && newKey) data = Buffer.from(String(data).replace("const SUPABASE_PUBLISHABLE_KEY = '';", "const SUPABASE_PUBLISHABLE_KEY = '" + newKey + "';"));
      res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' });
      res.end(data);
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}
let browser;
test.before(async () => { if (chromium) browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); });

test('the committed constant is empty, no sb_ key value is in the file, and the wrapper only runs for a publishable key', () => {
  assert.ok(html.includes("const SUPABASE_PUBLISHABLE_KEY = '';"));
  assert.ok(!/sb_publishable_[A-Za-z0-9_]{8,}/.test(html));   // the prefix only, never a key value
  assert.ok(!/sb_secret_/.test(html));
  assert.equal(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('').filter((c) => c.charCodeAt(0) > 127).length, 0);
});

async function run(newKey) {
  const srv = await makeServer(newKey); const base = 'http://127.0.0.1:' + srv.address().port; const seen = [];
  const page = await browser.newPage();
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    seen.push({ url: u, h: route.request().headers() });
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '[]' });
  });
  const errors = []; page.on('pageerror', (e) => errors.push(String(e.message)));
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(800);
  const key = await page.evaluate(() => SUPABASE_ANON_KEY); const sbUrl = await page.evaluate(() => SUPABASE_URL);
  seen.length = 0;
  await page.evaluate(async () => {
    await sb('probe_table?select=id');
    await fetch(SUPABASE_URL + '/rest/v1/own?x=1', { method: 'POST', headers: { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer user-login-token', 'Content-Type': 'application/json' }, body: '{}' });
    await fetch(SUPABASE_URL + '/rest/v1/plain', { method: 'POST', headers: { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + SUPABASE_ANON_KEY }, body: '{}' });
    await fetch('https://other.example.test/x', { headers: { Authorization: 'Bearer ' + SUPABASE_ANON_KEY } });
  });
  await srv.close(); await page.close();
  return { key, sbUrl, seen, errors };
}

test('empty constant: the legacy key goes as apikey and as Authorization, exactly as before', { skip }, async () => {
  const r = await run('');
  assert.ok(!r.key.startsWith('sb_publishable_'));
  const probe = r.seen.find((s) => /probe_table/.test(s.url));
  assert.equal(probe.h.apikey, r.key); assert.equal(probe.h.authorization, 'Bearer ' + r.key);
  assert.equal(r.seen.find((s) => /\/plain$/.test(s.url)).h.authorization, 'Bearer ' + r.key);
  assert.deepEqual(r.errors, []);
});

test('with a publishable key: it is the apikey, it is never an Authorization; a person login token and other hosts are untouched', { skip }, async () => {
  const r = await run(FAKE);
  assert.equal(r.key, FAKE);
  const probe = r.seen.find((s) => /probe_table/.test(s.url)); assert.equal(probe.h.apikey, FAKE); assert.equal(probe.h.authorization, undefined);
  assert.equal(r.seen.find((s) => /\/plain$/.test(s.url)).h.authorization, undefined);
  const own = r.seen.find((s) => /\/own\?/.test(s.url)); assert.equal(own.h.apikey, FAKE); assert.equal(own.h.authorization, 'Bearer user-login-token');
  const other = r.seen.find((s) => /other\.example\.test/.test(s.url)); assert.equal(other.h.authorization, 'Bearer ' + FAKE);
  assert.deepEqual(r.errors, []);
});
