// Run with:  node --test tests/shipment-tracking.test.mjs
// Parcels window (read-only), behind switch W1_TRK (OFF). The shipping reads door is faked; test data only.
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
async function open(flag, handler) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } }); const calls = [];
  await page.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (u.includes('/webhook/shipping-reads')) { const b = JSON.parse(route.request().postData()); calls.push(b); const a = handler ? handler(b) : { status: 503, json: { ok: false, code: 'not_ready' } }; return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json) }); }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(600);
  await page.evaluate((f) => { getValidAuthToken = async function() { return 'test-token'; }; W1_TRK.flag = f; }, flag);
  return { page, calls };
}
test('switch OFF, ASCII, read-only, one address, no seller id, no currency named', () => {
  assert.match(html, /const W1_TRK = \{ flag: false,/);
  const js = html.slice(html.indexOf('w1-tracking:js:start'), html.indexOf('w1-tracking:js:end'));
  assert.equal([...js].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok((js.match(/https:\/\/sparklly/g) || []).length === 1 && js.includes('/webhook/shipping-reads'));
  assert.ok(!/innerHTML|rest\/v1|localStorage|seller_id|chat_id|\b(IQD|USD|EUR|GBP)\b|prepare|confirm/.test(js));
});
const S = (id, st, extra) => Object.assign({ shipmentId: id, orderId: 'T-' + id, route: 'x', status: st, statusLabel: 'Label ' + st, trackingNumber: 'TN' + id, flags: {}, updatedAt: '2026-12-01T10:00:00Z' }, extra || {});
const door = (b) => {
  if (b.action === 'list') return { json: { ok: true, count: 3, truncated: b.limit === 50 && !b.open, shipments: [S('1', 'in_transit', { location: 'Test city' }), S('2', 'refused', { reason: 'x' }), S('3', 'delivered')] } };
  if (b.action === 'detail') return { json: { ok: true, shipment: S(b.shipment_id, 'failed_attempt', { reason: 'Nobody home', cod: { amount: '10.500', currency: 'KWD', collected: false } }), events: [{ status: 'in_transit', statusLabel: 'On the way', location: 'Test hub', at: '2026-12-01T09:00:00Z' }] } };
};
const txt = (page, sel) => page.evaluate((s) => document.querySelector(s).textContent, sel);
test('OFF: no entry, cannot open, no door call', { skip }, async () => { const { page, calls } = await open(false, door); assert.equal(await page.evaluate(() => { w1TrkOpen(); return !!document.getElementById('w1trk-overlay') || !!document.getElementById('w1trk-entry'); }), false); assert.equal(calls.length, 0); await page.close(); });
test('ON: On the way sends open:true; Problems keeps only problem parcels; All lists all; opening one shows its steps and cash; Back returns; no seller id', { skip }, async () => {
  const { page, calls } = await open(true, door); await page.evaluate(() => w1TrkOpen()); await page.waitForTimeout(500);
  assert.deepEqual(calls[0], { token: 'test-token', action: 'list', open: true, limit: 50 }); assert.match(await txt(page, '#w1trk-body'), /Label in_transit/);
  await page.evaluate(() => document.querySelector('[data-tab="problems"]').click()); await page.waitForTimeout(400); const p = await txt(page, '#w1trk-body'); assert.match(p, /Label refused/); assert.ok(!/Label in_transit|Label delivered/.test(p));
  await page.evaluate(() => document.querySelector('[data-tab="all"]').click()); await page.waitForTimeout(400); assert.match(await txt(page, '#w1trk-body'), /Label delivered/); assert.match(await txt(page, '#w1trk-body'), /Only the newest are shown/);
  await page.evaluate(() => document.querySelector('[data-w1trk="row"]').click()); await page.waitForTimeout(400); assert.deepEqual(calls[calls.length - 1], { token: 'test-token', action: 'detail', shipment_id: '1' });
  const d = await txt(page, '#w1trk-body'); assert.match(d, /Nobody home/); assert.match(d, /Cash to collect: 10\.500 KWD/); assert.match(d, /On the way \| Test hub/);
  await page.click('#w1trk-back'); await page.waitForTimeout(400); assert.match(await txt(page, '#w1trk-body'), /Label delivered/); assert.ok(!JSON.stringify(calls).match(/seller|chat_id/));
  await page.click('#w1trk-done'); assert.equal(await page.evaluate(() => document.getElementById('w1trk-overlay').classList.contains('open')), false); await page.close();
});
test('ON: door off or refusing says the plain reason; empty list says so', { skip }, async () => {
  const a = await open(true); await a.page.evaluate(() => w1TrkOpen()); await a.page.waitForTimeout(400); assert.match(await txt(a.page, '#w1trk-note'), /not available yet/); await a.page.close();
  const b = await open(true, () => ({ json: { ok: false, error: 'read_failed', message: 'The parcels could not be read right now.' } })); await b.page.evaluate(() => w1TrkOpen()); await b.page.waitForTimeout(400); assert.match(await txt(b.page, '#w1trk-note'), /could not be read right now/); await b.page.close();
  const c = await open(true, () => ({ json: { ok: true, count: 0, truncated: false, shipments: [] } })); await c.page.evaluate(() => w1TrkOpen()); await c.page.waitForTimeout(400); assert.match(await txt(c.page, '#w1trk-body'), /No parcels to show here/); await c.page.close();
});
