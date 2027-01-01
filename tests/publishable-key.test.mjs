// Run with:  node --test tests/publishable-key.test.mjs
// The web app uses the publishable key only: no legacy JWT key anywhere, and the key is never sent as a bearer token.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { oldTables } from './old-tables.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const NEW = 'sb_publishable_C4cKddAsdshMNCbb3Qj3xw_Govmt4r-';
let chromium = null;
try { chromium = createRequire(import.meta.url)('playwright').chromium; } catch (e) { try { chromium = createRequire('/opt/node-tools/node_modules/')('playwright').chromium; } catch (e2) { chromium = null; } }
const skip = chromium ? false : 'Playwright is not installed';
const JWT = /eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/;

test('no JWT-shaped key in any tracked text file; both pages hold the publishable key once', () => {
  const files = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n').filter((f) => f && !/\.(png|jpe?g|ico|webp|woff2?)$/i.test(f));
  const bad = files.filter((f) => { try { return JWT.test(fs.readFileSync(path.join(root, f), 'utf8')); } catch (e) { return false; } });
  assert.deepEqual(bad, []);
  for (const f of ['index.html', 'ads-connect.html']) {
    const t = fs.readFileSync(path.join(root, f), 'utf8');
    assert.equal(t.split(NEW).length - 1, 1, f);
    assert.ok(new RegExp("SUPABASE_ANON_KEY = '" + NEW + "'").test(t), f);
  }
});

test('the key is never sent in an Authorization bearer header', () => {
  const t = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.ok(!/Bearer '\s*\+\s*SUPABASE_ANON_KEY/.test(t));
  assert.ok(!/Authorization[^\n]{0,40}sb_publishable_/.test(t));
  assert.ok((t.match(/apikey: SUPABASE_ANON_KEY/g) || []).length >= 100, 'reads still send the key as apikey');
});

let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await new Promise((resolve) => { const srv = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(oldTables(file, fs.readFileSync(file))); }); srv.listen(0, '127.0.0.1', () => resolve(srv)); }); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

test('in the browser: requests to the database carry the publishable key as apikey and no bearer made of it', { skip }, async () => {
  const page = await browser.newPage({ serviceWorkers: 'block' }); const seen = [];
  await page.route('**/*', (route) => { const r = route.request(); const u = r.url(); if (u.startsWith(base)) return route.continue(); if (/supabase\.co/.test(u)) seen.push(r.headers()); return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, body: '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(500);
  await page.evaluate(async () => { try { await fetch(SUPABASE_URL + '/rest/v1/orders?select=id&limit=1', { headers: { apikey: SUPABASE_ANON_KEY } }); } catch (e) { /* the fake answers */ } });
  await page.waitForTimeout(200);
  assert.ok(seen.length >= 1);
  for (const h of seen) { assert.ok(!h.authorization || !h.authorization.includes('sb_publishable_'), 'key as bearer'); if (h.apikey) assert.equal(h.apikey, NEW); }
  assert.equal(await page.evaluate(() => SUPABASE_ANON_KEY), NEW);
  await page.close();
});
