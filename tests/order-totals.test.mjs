// Run with:  node --test tests/order-totals.test.mjs
// Orders list and order details: the total in the second currency beside the main total, switch W1_OT (OFF). All data faked; test values only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let chromium = null;
try { chromium = createRequire(import.meta.url)('playwright').chromium; } catch (e) { try { chromium = createRequire('/opt/node-tools/node_modules/')('playwright').chromium; } catch (e2) { chromium = null; } }
const skip = chromium ? false : 'Playwright is not installed';
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
test('switch OFF, ASCII, no currency named, no seller or market named; the two old screens are not edited (hash)', () => {
  assert.match(html, /const W1_OT = \{ flag: true,/);
  const js = html.slice(html.indexOf('w1-order-totals:js:start'), html.indexOf('w1-order-totals:js:end'));
  assert.equal([...js].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok(!/\b(IQD|USD|EUR|GBP)\b|innerHTML|localStorage/.test(js));
  const fn = (h, head) => { const i = h.indexOf(head); let d = 0; let j = h.indexOf('{', i); for (; j < h.length; j++) { if (h[j] === '{') d++; else if (h[j] === '}') { d--; if (d === 0) break; } } return h.slice(i, j + 1); };
  let base = ''; try { base = execSync('git show origin/main:index.html', { cwd: root, maxBuffer: 1 << 28 }).toString('utf8'); } catch (e) { base = ''; }
  if (base) for (const h of ['function renderOrdersList(', 'window.openOrderDetail = async function(']) assert.equal(crypto.createHash('sha256').update(fn(html, h)).digest('hex'), crypto.createHash('sha256').update(fn(base, h)).digest('hex'), h + ' unchanged');
});
let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await new Promise((resolve) => { const s = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(fs.readFileSync(file)); }); s.listen(0, '127.0.0.1', () => resolve(s)); }); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });
async function open(flag, cfgRow, rounding) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } }); const calls = [];
  await page.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (u.includes('/webhook/shipping-fees')) { calls.push(JSON.parse(route.request().postData())); return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: JSON.stringify(rounding || { ok: true, mode: 'exact', step: null }) }); }
    if (u.includes('/rest/v1/seller_sales_config')) return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: JSON.stringify(cfgRow ? [cfgRow] : []) });
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(600);
  await page.evaluate((f) => { SELLER_CHAT_ID = 'web_s1'; getValidAuthToken = async function() { return 'test-token'; }; W1_OT.flag = f; W1_OT.cfg = null;
    allLoadedOrders = [{ id: 'o1', phone: '+000', order_total: 8, order_status: 'PENDING', product_name: 'Test', created_at: '2026-01-01T00:00:00Z' }, { id: 'o2', phone: '+111', order_total: 20, order_status: 'SHIPPED', product_name: 'Test', created_at: '2026-01-02T00:00:00Z', rate_snapshot: { rate: 2.5, op: 'divide', to: 'BHD' } }];
    currentOrderStatusFilter = ''; currentOrderPhoneFilter = null; }, flag);
  return { page, calls };
}
const alts = (page) => page.evaluate(() => [...document.querySelectorAll('#orders-list .order-card')].map((c) => (c.querySelector('.w1ot-alt') || { textContent: '' }).textContent));
const CFG = { currency_label: 'EUR', show_alt_currency_in_pos: true, alt_currency_label: 'KWD', alt_currency_rate: 2, alt_currency_operation: 'divide' };
test('OFF: the list is exactly the old one, no extra line, no door call', { skip }, async () => {
  const { page, calls } = await open(false, CFG); await page.evaluate(() => renderOrdersList()); await page.waitForTimeout(400);
  assert.deepEqual(await alts(page), ['', '']); assert.equal(calls.length, 0); await page.close();
});
test('ON: each order shows its own second-currency total (saved rate on the order wins, else the seller rate); 3-decimal currencies keep 3 decimals', { skip }, async () => {
  const { page } = await open(true, CFG); await page.evaluate(() => renderOrdersList()); await page.waitForTimeout(600);
  assert.deepEqual(await alts(page), ['Total in KWD: 4.000', 'Total in BHD: 8.000']); await page.close();
});
test('ON: rounding up to a step is applied once to the final total; second currency off or missing rate shows nothing', { skip }, async () => {
  const a = await open(true, { currency_label: 'EUR', show_alt_currency_in_pos: true, alt_currency_label: 'JPY', alt_currency_rate: 480, alt_currency_operation: 'multiply' }, { ok: true, mode: 'up', step: '100' });
  await a.page.evaluate(() => { allLoadedOrders[1].rate_snapshot = null; renderOrdersList(); }); await a.page.waitForTimeout(600);
  assert.deepEqual(await alts(a.page), ['Total in JPY: 3,900', 'Total in JPY: 9,600']); assert.deepEqual(a.calls[0], { token: 'test-token', action: 'roundingGet' }); await a.page.close();
  const b = await open(true, { show_alt_currency_in_pos: false, alt_currency_label: 'KWD', alt_currency_rate: 2 }); await b.page.evaluate(() => renderOrdersList()); await b.page.waitForTimeout(500); assert.deepEqual(await alts(b.page), ['', '']); assert.equal(b.calls.length, 0); await b.page.close();
  const c = await open(true, { currency_label: 'EUR', show_alt_currency_in_pos: true, alt_currency_label: 'KWD', alt_currency_rate: 0 }); await c.page.evaluate(() => { allLoadedOrders[1].rate_snapshot = null; renderOrdersList(); }); await c.page.waitForTimeout(500); assert.deepEqual(await alts(c.page), ['', '']); await c.page.close();
});
test('ON: with a status filter the line stays on the right order; the order details get a row under Total', { skip }, async () => {
  const { page } = await open(true, CFG); await page.evaluate(() => { currentOrderStatusFilter = 'SHIPPED'; renderOrdersList(); }); await page.waitForTimeout(600);
  assert.deepEqual(await alts(page), ['Total in BHD: 8.000']);
  await page.evaluate(() => { document.getElementById('order-detail-fields').innerHTML = '<div class="order-detail-row"><span class="label">Total</span><span class="value">8</span></div>'; currentOrderId = 'o1'; return w1OtDecorateDetail('o1'); }); await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => document.querySelector('#order-detail-fields .w1ot-alt .value').textContent), '4.000'); await page.close();
});
test('ON: the total of one order never lands on another; an old order keeps its own main currency; the invoice shows the same rounded total', { skip }, async () => {
  const { page } = await open(true, { currency_label: 'IQD', show_alt_currency_in_pos: true, alt_currency_label: 'IQD', alt_currency_rate: 1500, alt_currency_operation: 'multiply' }, { ok: true, mode: 'up', step: '250' });
  assert.equal(await page.evaluate(async () => { document.getElementById('order-detail-fields').innerHTML = '<div class="order-detail-row"><span class="label">Total</span></div>'; currentOrderId = 'o2'; await w1OtDecorateDetail('o1'); return document.querySelectorAll('#order-detail-fields .w1ot-alt').length; }), 0);
  const o = { id: 'o9', order_total: 12.5, rate_snapshot: { rate: 1500, op: 'multiply', from: 'USD', to: 'IQD' } }; const z = await page.evaluate(async (q) => { const c = await w1OtLoadCfg(); return [w1OtText(q, c), w1OtText(Object.assign({}, q, { order_total: 10.82 }), c), buildOneInvoiceHtml(Object.assign({ created_at: '2026-01-01T00:00:00Z' }, q, { order_total: 10.82 }), [], 'a4', '$', 'Test', await fetchInvoiceConfig())]; }, o);
  assert.deepEqual(z.slice(0, 2), ['Total in IQD: 18,750', 'Total in IQD: 16,250']); assert.match(z[2], /Total in IQD<\/span><span>16,250 IQD/); assert.match(z[2], /Remaining in IQD<\/span><span>16,250 IQD/); await page.close();
});
test('ON: a rounding that cannot be read: no second amount in the list or on the invoice; a page that is off means no rounding; Remaining is rounded like the total', { skip }, async () => {
  const C2 = { currency_label: 'USD', show_alt_currency_in_pos: true, alt_currency_label: 'IQD', alt_currency_rate: 1500, alt_currency_operation: 'multiply' }; const look = (page) => page.evaluate(async () => { const q = { id: 'o9', order_total: 10.82, amount_received: 5, created_at: '2026-01-01T00:00:00Z', rate_snapshot: { rate: 1500, op: 'multiply', from: 'USD', to: 'IQD' } }; const f = await fetchInvoiceConfig(); return [w1OtText(q, W1_OT.cfg), buildOneInvoiceHtml(q, [], 'a4', '$', 'Test', f)]; });
  const a = await open(true, C2, { ok: false, error: 'read_failed' }); let z = await look(a.page); assert.equal(z[0], ''); assert.ok(!/(Total|Remaining) in IQD|converted to/.test(z[1])); await a.page.close();
  const b = await open(true, C2, { ok: false, error: 'not_available' }); z = await look(b.page); assert.equal(z[0], 'Total in IQD: 16,230'); await b.page.close();
  const c = await open(true, C2, { ok: true, mode: 'up', step: '250' }); z = await look(c.page); assert.match(z[1], /Total in IQD<\/span><span>16,250 IQD[\s\S]*Remaining in IQD<\/span><span>8,750 IQD/); await c.page.close();
});
test('ON: a device without a login shows no amount it cannot be sure of; the same currency twice shows nothing; a calculation tail does not matter; 12.5 is not rounded', { skip }, async () => {
  const { page } = await open(true, CFG); await page.evaluate(async () => { getValidAuthToken = async () => null; W1_OT.cfg = null; await w1OtDecorateList(); renderOrdersList(); }); await page.waitForTimeout(300); assert.deepEqual(await alts(page), ['', '']); assert.equal(await page.evaluate(() => W1_OT.cfg.unread), true); await page.close();
  const y = await open(true, CFG); const r = await y.page.evaluate(() => { const c = { show: true, main: 'EUR', label: 'KWD', rate: 2, op: 'divide', mode: 'exact', step: 0 }; const at = (t, m) => w1OtText({ order_total: t }, Object.assign({}, c, m)); return [at(30.299999999999997) !== '' && at(30.299999999999997) === at(30.3), at(100, { label: 'eur' }), at(12.5, { main: 'IQD', label: 'USD', op: 'multiply' }) === at(13, { main: 'IQD', label: 'USD', op: 'multiply' })]; }); assert.deepEqual(r.slice(0, 2), [true, '']); assert.equal(r[2], false); await y.page.close();
});
