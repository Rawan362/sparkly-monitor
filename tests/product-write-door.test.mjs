// Run with:  node --test tests/product-write-door.test.mjs
// Product saves through their server page, behind switch W1_PW (OFF). The door and the database are faked; made-up data only.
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
let server; let browser; let base;
test.before(async () => {
  if (!chromium) return;
  server = await new Promise((resolve) => {
    const s = http.createServer((req, res) => {
      const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f);
      if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'text/javascript' }); res.end(fs.readFileSync(file));
    });
    s.listen(0, '127.0.0.1', () => resolve(s));
  });
  base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch();
});
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

async function run(on, o = {}) {
  const doors = []; const direct = []; const reads = [];
  const page = await browser.newPage({ serviceWorkers: 'block' });
  page.on('dialog', (d) => d.accept());
  await page.route('**/*', (route) => {
    const q = route.request(); const u = q.url(); if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    const json = (status, body) => route.fulfill({ status, headers: h, contentType: 'application/json', body: JSON.stringify(body) });
    if (q.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (/\/webhook\/seller-product-writes$/.test(u)) { const b = JSON.parse(q.postData() || '{}'); if (b.action) doors.push(b); return json(o.status || 200, o.json || { ok: true }); }
    if (/rest\/v1\/seller_products/.test(u)) { (q.method() === 'GET' ? reads : direct).push(q.method()); return json(200, []); }
    return json(200, []);
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load');
  const said = await page.evaluate(async ([f, login]) => {
    W1_PW.flag = f; SELLER_CHAT_ID = 'web_s1'; window.getValidAuthToken = async () => (login ? 'made-up-token' : null);
    const at = SUPABASE_URL + '/rest/v1/seller_products'; const errors = [];
    const calls = [[at + '?select=*', 'GET'], [at, 'POST', { product_name: 'Made-up', chat_id: 'web_s1' }], [at + '?id=eq.p1', 'PATCH', { product_name: 'Made-up 2', updated_at: 'x' }], [at + '?id=eq.p1', 'DELETE']];
    for (const [url, method, body] of calls) { try { await fetch(url, { method, body: body ? JSON.stringify(body) : undefined }); } catch (e) { errors.push(e.message); } }
    return errors;
  }, [on, !o.noLogin]);
  await page.close();
  return { doors, direct, reads, said };
}

test('the switch is off and this file is ASCII', () => {
  assert.match(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), /const W1_PW = \{ flag: false \};/);
  assert.equal([...fs.readFileSync(fileURLToPath(import.meta.url), 'utf8')].filter((c) => c.charCodeAt(0) > 127).length, 0);
});
test('OFF: product saves go to the table as before', { skip }, async () => {
  const x = await run(false);
  assert.equal(x.doors.length, 0); assert.deepEqual(x.direct, ['POST', 'PATCH', 'DELETE']); assert.equal(x.reads.length, 1);
});
test('ON: add, change and delete go to the server page, reads stay, nothing is written to the table', { skip }, async () => {
  const x = await run(true);
  assert.deepEqual(x.doors.map((b) => [b.action, b.productId || '', (b.product || {}).product_name || '']), [['save', '', 'Made-up'], ['save', 'p1', 'Made-up 2'], ['delete', 'p1', '']]);
  assert.ok(x.doors.every((b) => !('chat_id' in (b.product || {})) && !('updated_at' in (b.product || {}))));
  assert.deepEqual(x.direct, []); assert.equal(x.reads.length, 1); assert.deepEqual(x.said, []);
});
test('ON: a page that is away, or no sign-in: plain words, nothing written to the table', { skip }, async () => {
  for (const o of [{ status: 503, json: {} }, { noLogin: true }]) {
    const x = await run(true, o);
    assert.deepEqual(x.direct, []); assert.equal(x.said.length, 3); assert.ok(x.said.every((m) => m.length > 10));
  }
});
