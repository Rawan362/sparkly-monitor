// Run with:  node --test tests/large-shipping.test.mjs
// The question for a shipping price larger than the items total, behind switch W1_LSQ (OFF). The orders door is faked; test data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let chromium = null;
try { chromium = createRequire(import.meta.url)('playwright').chromium; } catch (e) { try { chromium = createRequire('/opt/node-tools/node_modules/')('playwright').chromium; } catch (e2) { chromium = null; } }
const skip = chromium ? false : 'Playwright is not installed';
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await new Promise((resolve) => { const s = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(fs.readFileSync(file)); }); s.listen(0, '127.0.0.1', () => resolve(s)); }); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });
async function open(flag, opts) {
  const o = opts || {}; const page = await browser.newPage({ viewport: { width: 420, height: 900 } }); const calls = []; const reads = [];
  await page.route('**/*', async (route) => {
    const u = route.request().url(); if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (u.includes('/webhook/seller-orders')) { const b = JSON.parse(route.request().postData()); calls.push(b); const a = o.door ? await o.door(b) : { status: 503, json: { ok: false } }; if (a === 'lost') return route.abort(); return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json) }); }
    if (u.includes('/webhook/')) return route.fulfill({ status: 404, headers: h, body: '' });
    reads.push(route.request().method() + ' ' + u); let rows = []; if (u.includes('/rest/v1/')) rows = (o.rows && o.rows(u)) || [];
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: JSON.stringify(rows) });
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(500);
  await page.evaluate((f) => { getValidAuthToken = async function () { return 'test-token'; }; W1_LSQ.flag = f; }, flag); reads.length = 0; calls.length = 0;
  return { page, calls, reads };
}
const js = html.slice(html.indexOf('w1-large-shipping:js:start'), html.indexOf('w1-large-shipping:js:end'));
test('switch OFF, ASCII, no address and no currency of its own', () => { assert.match(js, /const W1_LSQ = \{ flag: false,/); assert.equal([...js].filter((c) => c.charCodeAt(0) > 127).length, 0); assert.ok(!/https?:|innerHTML|fetch\(|\b(IQD|USD|EUR|GBP|KWD)\b/.test(js)); });
const door = (b) => (b.askIfLarge ? { json: { ok: false, error: 'confirm_shipping', message: 'Test: 5000 is more than the items. Are you sure?', shippingCost: 5000, itemsTotal: 4 } } : { json: { ok: true, orderId: 'o1' } });
const run = (page, yes, action) => page.evaluate(async ([y, a]) => { const asked = []; window.confirm = (m) => { asked.push(m); return y; }; let out; try { out = (await w1OrCall(a, { orderId: 'o1', shippingCost: 5000 })).ok; } catch (e) { out = e.message; } return { asked, out }; }, [yes, action || 'submitShipping']);
test('OFF: the request is exactly as before and nothing is asked', { skip }, async () => { const { page, calls } = await open(false, { door }); assert.deepEqual(await run(page, true), { asked: [], out: true }); assert.deepEqual(calls, [{ token: 'test-token', action: 'submitShipping', orderId: 'o1', shippingCost: 5000 }]); await page.close(); });
test('ON: Yes sends the same request without the ask; Cancel saves nothing; both actions ask; other actions are untouched', { skip }, async () => {
  const { page, calls } = await open(true, { door }); let r = await run(page, true); assert.deepEqual(r, { asked: ['Test: 5000 is more than the items. Are you sure?'], out: true });
  assert.deepEqual(calls, [{ token: 'test-token', action: 'submitShipping', orderId: 'o1', shippingCost: 5000, askIfLarge: true }, { token: 'test-token', action: 'submitShipping', orderId: 'o1', shippingCost: 5000 }]);
  calls.length = 0; r = await run(page, false, 'saveOrder'); assert.match(r.out, /nothing was saved/); assert.equal(calls.length, 1); assert.equal(calls[0].askIfLarge, true);
  calls.length = 0; r = await run(page, true, 'setStatus'); assert.deepEqual(r, { asked: [], out: true }); assert.equal('askIfLarge' in calls[0], false); await page.close();
});
test('ON: a door that ignores the field saves at once; another refusal is shown as before; an absent door still falls back', { skip }, async () => {
  const a = await open(true, { door: () => ({ json: { ok: true } }) }); assert.deepEqual(await run(a.page, true), { asked: [], out: true }); assert.equal(a.calls.length, 1); await a.page.close();
  const b = await open(true, { door: () => ({ json: { ok: false, error: 'not_waiting', message: 'Test: already done.' } }) }); assert.deepEqual(await run(b.page, true), { asked: [], out: 'Test: already done.' }); await b.page.close();
  const c = await open(true, {}); assert.equal(await c.page.evaluate(async () => { let d = 0; await w1OrRun('submitShipping', { orderId: 'o1', shippingCost: 1 }, async () => { d++; return { ok: true }; }); return d; }), 1); await c.page.close();
});
