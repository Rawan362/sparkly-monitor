// Run with:  node --test tests/order-currency.test.mjs
// The shop currency next to shipping prices and order totals, behind switch W1_CUL (OFF). Storage is faked; test data only.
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
    if (u.includes('/webhook/seller-invoice-again')) { const b = JSON.parse(route.request().postData()); calls.push(b); const a = o.door ? await o.door(b) : { status: 503, json: { ok: false } }; if (a === 'lost') return route.abort(); return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json) }); }
    if (u.includes('/webhook/')) return route.fulfill({ status: 404, headers: h, body: '' });
    reads.push(route.request().method() + ' ' + u); let rows = []; if (u.includes('/rest/v1/')) rows = (o.rows && o.rows(u)) || [];
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: JSON.stringify(rows) });
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(500);
  await page.evaluate((f) => { getValidAuthToken = async function () { return 'test-token'; }; W1_CUL.flag = f; }, flag); reads.length = 0; calls.length = 0;
  return { page, calls, reads };
}
const js = html.slice(html.indexOf('w1-order-currency:js:start'), html.indexOf('w1-order-currency:js:end'));
test('switch OFF, ASCII, writes nothing, names no currency', () => {
  assert.match(js, /const W1_CUL = \{ flag: false,/); assert.equal([...js].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok(!/innerHTML|PATCH|POST|localStorage|\b(IQD|USD|EUR|GBP|KWD)\b/.test(js));
});
const ORDERS = [
  { id: 'o1', phone: 'Test customer', product_name: 'Test item', order_total: 12.5, shipping_cost: 2, order_status: 'PENDING', created_at: '2026-12-01T10:00:00Z' },
  { id: 'o2', phone: 'Test customer', product_name: 'Test item', order_total: 40, shipping_cost: 0, order_status: 'AWAITING_SHIPPING', created_at: '2026-12-01T10:00:00Z', rate_snapshot: { from: 'eur', to: 'USD', rate: 1, op: 'multiply' } }
];
const rowsFor = (cur) => (u) => { if (u.includes('seller_sales_config')) return [{ currency_label: cur }]; if (u.includes('/orders?')) return ORDERS; if (u.includes('seller_notifications')) return [{ id: 7, type: 'invoice_shipping', order_id: 'o2', title: 'Test', message: 'Test', is_read: false, created_at: '2026-12-01T10:00:00Z' }]; return []; };
const all = (page, sel) => page.evaluate((s) => Array.from(document.querySelectorAll(s)).map((e) => e.textContent.trim()), sel);
async function visit(page) {
  const out = {}; await page.evaluate(async () => { await loadOrders(); }); await page.waitForTimeout(250); out.list = await all(page, '#orders-list .order-card-total');
  await page.evaluate(async () => { await openOrderDetail('o1'); }); await page.waitForTimeout(250); out.detail = await page.evaluate(() => Array.from(document.querySelectorAll('#order-detail-fields .order-detail-row')).map((r) => r.textContent.trim()).filter((t) => /^(Total|Shipping|Amount Received)/.test(t)));
  await page.evaluate(async () => { await loadOrdersBox(); }); await page.waitForTimeout(250); out.box = await all(page, '#orders-box-list .ob-money'); out.boxInput = await page.evaluate(() => { const i = document.querySelector('#orders-box-list input[type="number"]'); return i && i.nextSibling.className === 'w1cul-cur' ? i.nextSibling.textContent : ''; });
  await page.evaluate(async () => { await loadNotifications(); }); await page.waitForTimeout(250); out.notice = await page.evaluate(() => { const i = document.getElementById('ship-input-7'); return i && i.nextElementSibling.className === 'w1cul-cur' ? i.nextElementSibling.textContent : (i ? '' : 'no box'); });
  await page.evaluate(async () => { await openOrderCreateForm(); }); await page.waitForTimeout(250); out.form = await page.evaluate(() => document.getElementById('oc-shipping-cost').parentNode.querySelector('label').textContent.trim());
  return out;
}
test('OFF: every place is as before', { skip }, async () => { const { page } = await open(false, { rows: rowsFor('usd') }); const o = await visit(page); assert.deepEqual(o.list, ['12.5', '40']); assert.deepEqual(o.detail, ['Shipping2', 'Total12.5', 'Amount ReceivedNot recorded']); assert.equal(o.boxInput, ''); assert.equal(o.notice, ''); assert.equal(o.form, 'Shipping cost'); assert.equal(await page.evaluate(() => document.querySelectorAll('.w1cul-cur').length), 0); await page.close(); });
test('ON: the shop currency at all places; an order that saved its rate keeps its own currency; nothing is written', { skip }, async () => {
  const { page, reads } = await open(true, { rows: rowsFor('usd') }); const o = await visit(page);
  assert.deepEqual(o.list, ['12.5 USD', '40 EUR']); assert.deepEqual(o.detail, ['Shipping2 USD', 'Total12.5 USD', 'Amount ReceivedNot recorded']); assert.match(o.box[0], /12\.5\s*USD.* 2\s*USD/); assert.match(o.box[1], /40\s*EUR/); assert.equal(o.boxInput, 'EUR'); assert.equal(o.notice, 'USD'); assert.equal(o.form, 'Shipping cost USD');
  await page.evaluate(() => { renderOrdersList(); renderOrdersList(); }); await page.waitForTimeout(200); assert.equal(await page.evaluate(() => document.querySelectorAll('#orders-list .w1cul-cur').length), 2, 'never twice');
  await page.evaluate(async () => { await openEditOrder('o2'); }); await page.waitForTimeout(400); assert.equal(await page.evaluate(() => document.getElementById('oc-shipping-cost').parentNode.querySelector('label').textContent.trim()), 'Shipping cost EUR');
  assert.ok(reads.every((r) => r.startsWith('GET ')), 'reads only'); await page.close();
});
test('ON: any currency label works; no currency saved shows nothing, never a guess; the shipping price sent is the typed number only', { skip }, async () => {
  const a = await open(true, { rows: rowsFor('Test dinar') }); assert.equal((await visit(a.page)).list[0], '12.5 Test dinar'); await a.page.close();
  const b = await open(true, { rows: rowsFor('') }); const o = await visit(b.page); assert.equal(o.list[0], '12.5'); assert.equal(o.notice, ''); assert.equal(o.form, 'Shipping cost');
  const sent = await b.page.evaluate(async () => { let got = null; const keep = w1OrRun; w1OrRun = async (a, x) => { got = [a, x]; return { ok: true, json: async () => [{}] }; }; window.alert = () => {}; await loadOrdersBox(); const i = document.querySelector('#orders-box-list input[type="number"]'); i.value = '3'; await submitBoxShipping('o2', i, false, null); w1OrRun = keep; return got; });
  assert.deepEqual(sent, ['submitShipping', { orderId: 'o2', shippingCost: 3 }]); await b.page.close();
});
