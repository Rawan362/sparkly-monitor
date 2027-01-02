// Run with:  node --test tests/invoice-again.test.mjs
// Failed invoice on the order, behind switch W1_INA (OFF). P1's door and the storage are faked; test data only.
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
  const o = opts || {}; const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } }); const calls = []; const reads = [];
  await page.route('**/*', async (route) => {
    const u = route.request().url(); if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (u.includes('/webhook/seller-invoice-again')) { const b = JSON.parse(route.request().postData()); calls.push(b); const a = o.door ? await o.door(b) : { status: 503, json: { ok: false } }; if (a === 'lost') return route.abort(); return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json) }); }
    if (u.includes('/webhook/')) return route.fulfill({ status: 404, headers: h, body: '' });
    reads.push(route.request().method() + ' ' + u); let rows = []; if (u.includes('/rest/v1/')) rows = (o.rows && o.rows(u)) || [];
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: JSON.stringify(rows) });
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(500);
  await page.evaluate((f) => { getValidAuthToken = async function () { return 'test-token'; }; W1_INA.flag = f; W1_INA.pollMs = 150; }, flag); reads.length = 0; calls.length = 0;
  return { page, calls, reads };
}
const js = html.slice(html.indexOf('w1-invoice-again:js:start'), html.indexOf('w1-invoice-again:js:end'));
test('switch OFF, ASCII, one address, no seller id, names no currency', () => {
  assert.match(js, /const W1_INA = \{ flag: false,/); assert.equal([...js].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.equal((js.match(/https:\/\/sparklly/g) || []).length, 1); assert.ok(!/innerHTML|rest\/v1|localStorage|seller_id|chat_id|\b(IQD|USD|EUR|GBP|KWD)\b/.test(js));
});
const hex = (n) => String(n).padStart(32, '0');
const ORDERS = ['o1', 'o2'].map((id) => ({ id, phone: 'Test ' + id, product_name: 'Test item', order_total: 10, order_status: 'PENDING', created_at: '2026-12-01T10:00:00Z' }));
const rows = (u) => (u.includes('/orders?') ? ORDERS : []);
const failed = (x) => ({ json: Object.assign({ ok: true, orderId: 'o1', state: 'failed', canRetry: true, reasonText: 'Test reason.', nextStep: 'Test next step.', missing: [], total: 12.5, currency: 'KWD', willSendToCustomer: true, sendNote: 'Test send note.', confirmToken: '11111111111111111111111111111111' }, x || {}) });
const list = (b) => ({ json: { ok: true, orders: b.orderIds.map((id) => ({ orderId: id, state: id === 'o1' ? 'failed' : 'not_expected' })) } });
const show = async (page, id) => { await page.evaluate(async (i) => { await loadOrders(); await openOrderDetail(i); }, id || 'o1'); await page.waitForTimeout(300); };
const box = (page) => page.evaluate(() => { const b = document.getElementById('w1ina-box'); return b ? b.textContent : null; });
const tap = async (page, t) => { await page.evaluate((x) => { const b = Array.from(document.querySelectorAll('#w1ina-box button')).find((e) => e.textContent === x); if (!b) throw new Error('no button ' + x); b.click(); }, t); await page.waitForTimeout(100); };
const of = (calls, a) => calls.filter((c) => c.action === a);
test('OFF: no mark, no box, no door call', { skip }, async () => { const { page, calls } = await open(false, { rows, door: () => failed() }); await show(page); await page.evaluate(async () => { await loadOrdersBox(); }); assert.equal(await box(page), null); assert.equal(await page.evaluate(() => document.querySelectorAll('.w1ina-mark').length), 0); assert.equal(calls.length, 0); await page.close(); });
test('ON: only the order the door calls failed gets a mark, in the list and in the Orders box, with one call each', { skip }, async () => {
  const { page, calls } = await open(true, { rows, door: (b) => (b.action === 'list' ? list(b) : failed()) }); await page.evaluate(async () => { await loadOrders(); }); await page.waitForTimeout(300); assert.deepEqual(calls, [{ token: 'test-token', action: 'list', orderIds: ['o1', 'o2'] }]);
  assert.deepEqual(await page.evaluate(() => Array.from(document.querySelectorAll('#orders-list .order-card')).map((c) => !!c.querySelector('.w1ina-mark'))), [true, false]);
  await page.evaluate(async () => { await loadOrdersBox(); }); await page.waitForTimeout(300); assert.equal(await page.evaluate(() => Array.from(document.querySelectorAll('#orders-box-list .w1ina-mark')).map((m) => m.closest('.ob-card').getAttribute('data-order-id')).join()), 'o1'); assert.equal(calls.length, 2); await page.close();
});
test('ON: reason, total and the send note come first; nothing is made before "Yes"; then it waits and shows the invoice', { skip }, async () => {
  let made = false; const door = (b) => { if (b.action === 'list') return list(b); if (b.action === 'make') { made = true; return { json: { ok: true, state: 'in_progress', invoiceUrl: null, sentToCustomer: false, message: 'x' } }; } return made ? { json: { ok: true, state: 'made', invoiceUrl: 'https://example.test/i.pdf' } } : failed(); };
  const { page, calls } = await open(true, { rows, door }); await show(page); let t = await box(page); assert.match(t, /Test reason\./); assert.match(t, /Test next step\./); assert.match(t, /Total: KWD 12\.5/);
  await tap(page, 'Make invoice again'); t = await box(page); assert.match(t, /also sent to the customer on WhatsApp/); assert.equal(of(calls, 'make').length, 0);
  await tap(page, 'Cancel'); assert.equal(of(calls, 'make').length, 0); await tap(page, 'Make invoice again');
  await page.evaluate(() => { const y = document.querySelector('#w1ina-box .w1ina-main'); y.click(); y.click(); }); await page.waitForTimeout(700);
  assert.deepEqual(of(calls, 'make'), [{ token: 'test-token', action: 'make', orderId: 'o1', confirmToken: '11111111111111111111111111111111' }]); assert.match(await box(page), /The invoice is made\./); assert.equal(await page.evaluate(() => document.querySelector('#w1ina-box a').getAttribute('href')), 'https://example.test/i.pdf'); await page.close();
});
test('ON: a missing shipping price is typed next to the currency, checked, and the same price is sent; free shipping sends 0', { skip }, async () => {
  const door = (b) => { if (b.action === 'list') return list(b); if (b.action === 'make') return { json: { ok: true, state: 'made', invoiceUrl: null } }; return b.shippingCost === undefined ? failed({ canRetry: false, confirmToken: null, missing: [{ field: 'shipping', label: 'Test shipping price' }] }) : failed({ total: 10 + b.shippingCost, confirmToken: hex(b.shippingCost), shippingQuestion: b.shippingCost > 100 ? 'Test: are you sure about this price?' : '' }); };
  const { page, calls } = await open(true, { rows, door }); await show(page); let t = await box(page); assert.match(t, /Missing: the shipping price \(0 if it is free\) \(KWD\)/); assert.match(t, /KWD/); assert.ok(!/Make invoice again/.test(t));
  await tap(page, 'Use this price'); assert.match(await box(page), /Type the shipping price first/); assert.equal(of(calls, 'check').length, 1);
  await page.evaluate(() => { document.getElementById('w1ina-ship').value = '3'; }); await tap(page, 'Use this price'); await page.waitForTimeout(200); assert.match(await box(page), /Total: KWD 13/);
  assert.ok(!/are you sure/.test(await box(page))); await page.evaluate(() => { document.getElementById('w1ina-ship').value = '5000'; }); await tap(page, 'Use this price'); await page.waitForTimeout(200); assert.match(await box(page), /Test: are you sure about this price\?/); assert.match(await box(page), /Make invoice again/, 'asks, never blocks');
  await tap(page, 'Free shipping'); await page.waitForTimeout(200); assert.equal(of(calls, 'check')[3].shippingCost, 0); assert.match(await box(page), /Total: KWD 10/);
  await tap(page, 'Make invoice again'); await tap(page, 'Yes, make the invoice'); await page.waitForTimeout(200); assert.deepEqual(of(calls, 'make'), [{ token: 'test-token', action: 'make', orderId: 'o1', shippingCost: 0, confirmToken: hex(0) }]); await page.close();
});
test('ON: "changed" shows the new total and asks again; "make_off" says why without a button; canRetry false has no button', { skip }, async () => {
  let n = 0; const a = await open(true, { rows, door: (b) => (b.action === 'list' ? list(b) : b.action === 'make' ? { json: { ok: false, code: 'changed', message: 'Test: the order changed.' } } : failed(n++ ? { total: 99, confirmToken: '22222222222222222222222222222222' } : {})) }); await show(a.page); await tap(a.page, 'Make invoice again'); await tap(a.page, 'Yes, make the invoice'); await a.page.waitForTimeout(300);
  assert.match(await box(a.page), /total changed since you checked it/); assert.match(await box(a.page), /Total: KWD 99/); assert.equal(of(a.calls, 'make').length, 1); await a.page.close();
  const b = await open(true, { rows, door: (x) => (x.action === 'list' ? list(x) : x.action === 'make' ? { json: { ok: false, code: 'make_off', message: 'Test: not switched on.' } } : failed()) }); await show(b.page); await tap(b.page, 'Make invoice again'); await tap(b.page, 'Yes, make the invoice'); await b.page.waitForTimeout(200); assert.equal(await box(b.page), 'Making an invoice again is not available yet.'); await b.page.close();
  const c = await open(true, { rows, door: (x) => (x.action === 'list' ? list(x) : failed({ canRetry: false, confirmToken: null })) }); await show(c.page); assert.match(await box(c.page), /Test reason/); assert.equal(await c.page.evaluate(() => document.querySelectorAll('#w1ina-box button').length), 0); await c.page.close();
});
test('ON: a lost answer is never sent twice, only looked at again', { skip }, async () => {
  let made = false; const { page, calls } = await open(true, { rows, door: (b) => { if (b.action === 'list') return list(b); if (b.action === 'make') { made = true; return 'lost'; } return made ? { json: { ok: true, state: 'made', invoiceUrl: null } } : failed(); } });
  await show(page); await tap(page, 'Make invoice again'); await tap(page, 'Yes, make the invoice'); await page.waitForTimeout(600); assert.equal(of(calls, 'make').length, 1); assert.match(await box(page), /already sent to the customer/); await page.close();
});
test('ON: a normal order and a door that is off show nothing; a slow answer never lands on another order', { skip }, async () => {
  const a = await open(true, { rows, door: (b) => (b.action === 'list' ? list(b) : { json: { ok: true, state: 'not_expected' } }) }); await show(a.page); assert.equal(await box(a.page), null); await a.page.close();
  const b = await open(true, { rows }); await show(b.page); assert.equal(await box(b.page), null); assert.equal(await b.page.evaluate(() => document.querySelectorAll('.w1ina-mark').length), 0); assert.equal(b.calls.filter((c) => c.action).length, 1, 'no repeated calls while off'); await b.page.close();
  const c = await open(true, { rows, door: async (x) => { if (x.action === 'list') return list(x); if (x.orderId === 'o1') { await new Promise((r) => setTimeout(r, 400)); return failed(); } return { json: { ok: true, state: 'not_expected' } }; } }); await c.page.evaluate(async () => { await loadOrders(); await openOrderDetail('o1'); await openOrderDetail('o2'); }); await c.page.waitForTimeout(700); assert.equal(await box(c.page), null); await c.page.close();
});
test('ON: a lost "make" on a door that then looks off never empties the box and is never sent twice', { skip }, async () => {
  let dead = false; const door = (b) => { if (!b.action) return { status: 503, json: {} }; if (dead) return { status: 503, json: {} }; if (b.action === 'list') return list(b); if (b.action === 'make') { dead = true; return 'lost'; } return failed(); };
  const { page, calls } = await open(true, { rows, door }); await show(page); await tap(page, 'Make invoice again'); await tap(page, 'Yes, make the invoice'); await page.waitForTimeout(900); assert.match(await box(page), /not known yet/); assert.equal(of(calls, 'make').length, 1); await page.close();
});
test('ON: no login and no answer in time are said in words', { skip }, async () => {
  const a = await open(true, { rows, door: (b) => (b.action === 'list' ? list(b) : failed()) }); await show(a.page); await tap(a.page, 'Make invoice again'); await a.page.evaluate(() => { getValidAuthToken = async () => null; }); await tap(a.page, 'Yes, make the invoice'); await a.page.waitForTimeout(200); assert.match(await box(a.page), /Sign in again\. Nothing was sent/); assert.equal(of(a.calls, 'make').length, 0); await a.page.close();
  let slow = false; const b = await open(true, { rows, door: async (x) => { if (x.action === 'list') return list(x); if (x.action === 'make') { slow = true; await new Promise((r) => setTimeout(r, 1500)); return 'lost'; } return slow ? { json: { ok: true, state: 'made', invoiceUrl: null } } : failed(); } }); await b.page.evaluate(() => { W1_INA.waitMs = 300; }); await show(b.page); await tap(b.page, 'Make invoice again'); await tap(b.page, 'Yes, make the invoice'); await b.page.waitForTimeout(1200); assert.match(await box(b.page), /already sent to the customer/); assert.equal(of(b.calls, 'make').length, 1); await b.page.close();
});
test('ON: "25.000" is asked, never guessed; a typed price is used before the yes question', { skip }, async () => {
  const door = (b) => (b.action === 'list' ? list(b) : failed(b.shippingCost === undefined ? { canRetry: false, confirmToken: null, missing: [{ field: 'shipping', label: 'x' }], total: null } : { total: 10 + b.shippingCost }));
  const { page, calls } = await open(true, { rows, door }); await show(page); await page.evaluate(() => { document.getElementById('w1ina-ship').value = '25.000'; }); await tap(page, 'Use this price'); await page.waitForSelector('#w1pq'); assert.equal(of(calls, 'check').length, 1); await page.click('[data-w1pq="close"]'); await page.waitForTimeout(100); assert.match(await box(page), /The price was not used/); assert.equal(of(calls, 'check').length, 1);
  await page.evaluate(() => { document.getElementById('w1ina-ship').value = '3'; }); await tap(page, 'Use this price'); await page.waitForTimeout(200); await page.evaluate(() => { document.getElementById('w1ina-ship').value = '4'; }); await tap(page, 'Make invoice again'); await page.waitForTimeout(300); assert.equal(of(calls, 'check').at(-1).shippingCost, 4); assert.match(await box(page), /Total: KWD 14/); assert.equal(of(calls, 'make').length, 0); await page.close();
});
test('ON: a gave-up order shows one send button; making switched off shows the total; Arabic words; a failed list says so', { skip }, async () => {
  const waiting = (u) => (u.includes('/orders?') ? [Object.assign({}, ORDERS[0], { order_status: 'AWAITING_SHIPPING', shipping_cost: 2 })] : []);
  const a = await open(true, { rows: waiting, door: (b) => (b.action === 'list' ? list(b) : failed()) }); await show(a.page); await a.page.waitForTimeout(300); assert.equal(await a.page.evaluate(() => { const x = document.getElementById('w1sf-box'); return !x || getComputedStyle(x).display === 'none'; }), true); await a.page.close();
  const b = await open(true, { rows, door: (x) => (x.action === 'list' ? list(x) : failed({ canRetry: false, confirmToken: null })) }); await show(b.page); assert.match(await box(b.page), /12\.5.*not available yet/s); assert.equal(await b.page.evaluate(() => document.querySelectorAll('#w1ina-box button').length), 0); await b.page.close();
  const c = await open(true, { rows, door: (x) => (x.action === 'list' ? list(x) : failed()) }); await c.page.evaluate(() => { currentLang = 'ar'; }); await show(c.page); assert.match(await box(c.page), /[\u0600-\u06ff]/); await c.page.close();
  const d = await open(true, { rows, door: () => ({ json: { ok: false, code: 'read_failed', message: 'x' } }) }); await d.page.evaluate(async () => { await loadOrders(); }); await d.page.waitForTimeout(300); assert.match(await d.page.evaluate(() => document.getElementById('orders-list').textContent), /Could not check for failed invoices/); await d.page.close();
});
const oldBox = (page) => page.evaluate(() => { const x = document.getElementById('w1sf-box'); return x ? getComputedStyle(x).display : 'gone'; });
const waitingRows = (u) => (u.includes('/orders?') ? [Object.assign({}, ORDERS[0], { order_status: 'AWAITING_SHIPPING', shipping_cost: 2 })] : []);
test('ON: a waiting order never gets the old send button back while the invoice is made, and its price can still be corrected', { skip }, async () => {
  const { page } = await open(true, { rows: waitingRows, door: (b) => (b.action === 'list' ? list(b) : b.action === 'make' || b.shippingCost === 99 ? { json: { ok: true, state: 'in_progress' } } : failed()) });
  await page.evaluate(() => { W1_INA.pollMs = 60000; }); await show(page); assert.ok(await page.evaluate(() => !!document.getElementById('w1ina-ship'))); await tap(page, 'Make invoice again'); await tap(page, 'Yes, make the invoice'); await page.waitForTimeout(300);
  assert.match(await box(page), /being made/); assert.notEqual(await oldBox(page), 'block'); await page.close();
});
test('ON: a finished invoice never redraws the open order over what she typed, and leaving early drops the old mark', { skip }, async () => {
  let made = false; const door = (b) => { if (b.action === 'list') return made ? { json: { ok: true, orders: [] } } : list(b); if (b.action === 'make') { made = true; return { json: { ok: true, state: 'in_progress' } }; } return made ? { json: { ok: true, state: 'made', invoiceUrl: null } } : failed(); };
  const { page } = await open(true, { rows, door }); await page.evaluate(() => { W1_INA.pollMs = 600; }); await show(page); await tap(page, 'Make invoice again'); await tap(page, 'Yes, make the invoice');
  await page.evaluate(() => { document.getElementById('order-detail-fields').appendChild(Object.assign(document.createElement('input'), { id: 'typed', value: '12' })); }); await page.waitForTimeout(1200);
  assert.match(await box(page), /already sent/); assert.equal(await page.evaluate(() => document.getElementById('typed').value), '12');
  await page.evaluate(() => { closeOrderDetail(); }); await page.waitForTimeout(400); assert.equal(await page.evaluate(() => document.querySelectorAll('#orders-list .w1ina-mark').length), 0); await page.close();
});
test('ON: a door that fails on her tap answers in words and does not hide failed invoices for a minute', { skip }, async () => {
  let down = false; const { page } = await open(true, { rows, door: (b) => (down ? { status: 503, json: {} } : b.action === 'list' ? list(b) : failed({ canRetry: false, confirmToken: null, total: null, missing: [{ field: 'shipping', label: 'x' }] })) });
  await show(page); down = true; await page.evaluate(() => { document.getElementById('w1ina-ship').value = '4'; }); await tap(page, 'Use this price'); await page.waitForTimeout(300); assert.match(await box(page), /could not be checked/);
  down = false; await show(page); assert.match(await box(page), /Missing/); await page.close();
});
test('ON: cancelled meanwhile says why, and the door sentences follow the seller language', { skip }, async () => {
  let n = 0; const closed = 'An invoice can be made again only while the order is still pending.';
  const a = await open(true, { rows, door: (b) => (b.action === 'list' ? list(b) : b.action === 'make' ? { json: { ok: false, code: 'changed', message: 'x' } } : n++ ? { json: { ok: true, state: 'not_expected', reasonText: closed } } : failed()) });
  await show(a.page); await tap(a.page, 'Make invoice again'); await tap(a.page, 'Yes, make the invoice'); await a.page.waitForTimeout(300); assert.equal(await box(a.page), closed); await a.page.close();
  const b = await open(true, { rows, door: (x) => (x.action === 'list' ? list(x) : failed({ reasonText: closed, nextStep: '', shippingQuestion: 'The shipping price is 50 KWD, more than the items on this order (10 KWD). Are you sure?' })) });
  await b.page.evaluate(() => { currentLang = 'es'; }); await show(b.page); assert.match(await box(b.page), /mientras el pedido siga pendiente.*El precio de env\u00edo es 50 KWD/s); await b.page.close();
});
test('ON: reopening a waiting order during the check never shows the old send button; a marked order with a failing door answers in words', { skip }, async () => {
  let slow = 0; const { page } = await open(true, { rows: waitingRows, door: async (b) => { if (b.action === 'list') return list(b); if (b.action === 'make') return { json: { ok: true, state: 'in_progress' } }; if (slow) await new Promise((r) => setTimeout(r, 1500)); return failed(); } });
  await page.evaluate(() => { W1_INA.pollMs = 60000; }); await show(page); await tap(page, 'Make invoice again'); await tap(page, 'Yes, make the invoice'); slow = 1; await page.evaluate(() => { closeOrderDetail(); openOrderDetail('o1'); }); await page.waitForTimeout(500); assert.notEqual(await oldBox(page), 'block'); await page.close();
  const b = await open(true, { rows, door: (x) => (x.action === 'list' ? list(x) : { status: 503, json: {} }) }); await b.page.evaluate(async () => { await loadOrders(); }); await b.page.waitForTimeout(300); await show(b.page); assert.match(await box(b.page), /could not be checked/); await b.page.close();
});
test('ON: after the invoice is made the open order shows the new total', { skip }, async () => {
  let made = false; const now = () => (u) => (u.includes('/orders?') ? [Object.assign({}, ORDERS[0], { order_total: made ? 23 : 20 })] : []);
  const { page } = await open(true, { rows: now(), door: (b) => { if (b.action === 'list') return list(b); if (b.action === 'make') { made = true; return { json: { ok: true, state: 'in_progress' } }; } return made ? { json: { ok: true, state: 'made', invoiceUrl: null } } : failed(); } });
  await show(page); await tap(page, 'Make invoice again'); await tap(page, 'Yes, make the invoice'); await page.waitForTimeout(900); const why = await page.evaluate(() => JSON.stringify({ shown: document.getElementById('order-detail-view').getClientRects().length, inputs: Array.from(document.querySelectorAll('#order-detail-fields input, #order-detail-fields textarea')).map((i) => [i.id, i.type, i.value, i.defaultValue, i === document.activeElement]) })); assert.match(await page.evaluate(() => document.getElementById('order-detail-fields').textContent), /23/, why); assert.match(await box(page), /already sent/); await page.close();
});
