// Run with:  node --test tests/debt-payment-once.test.mjs
// A debt payment is logged once, whatever breaks; switch W1_DP (OFF), which needs W1_DR ON. Everything is faked; test data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { oldTables } from './old-tables.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let chromium = null;
try { chromium = createRequire(import.meta.url)('playwright').chromium; } catch (e) {
  try { chromium = createRequire('/opt/node-tools/node_modules/')('playwright').chromium; } catch (e2) { chromium = null; }
}
const skip = chromium ? false : 'Playwright is not installed';
const html = oldTables('index.html', fs.readFileSync(path.join(root, 'index.html'), 'utf8'));

function makeServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0];
      const file = path.join(root, f);
      if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' });
      res.end(oldTables(file, fs.readFileSync(file)));
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}
let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });



// c.log(n, body): what happens to the n-th payment call: 'ok', 'lost' (saved, answer lost), 'break' (not saved, answer lost), 'late' (saved a moment later, answer lost), 'off'. c.older(n): the older insert. c.order(n): the order call.
async function open(on, c) {
  const rows = [{ amount: 5, payment_date: '2026-01-01T00:00:00Z' }]; const calls = []; const older = []; const orders = []; const alerts = []; const st = { readable: true };
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } }); page.on('dialog', (d) => { alerts.push(d.message()); d.accept(); });
  await page.route('**/*', (route) => { const q = route.request(); const u = q.url(); const m = q.method(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; const json = (s, o) => route.fulfill({ status: s, contentType: 'application/json', headers: h, body: JSON.stringify(o) });
    if (m === 'OPTIONS') return route.fulfill({ status: 204, headers: h }); if (m === 'HEAD') return route.fulfill({ status: 200, body: '' }); const row = (a) => rows.push({ amount: a, payment_date: new Date().toISOString() });
    if (/webhook\/seller-(small-writes|orders)$/.test(u)) { const b = JSON.parse(q.postData()); const small = u.endsWith('writes'); if (small && c.off) return route.abort('failed'); if (!b.action) return json(200, { ok: false, error: 'not_logged_in' });
      if (!small) { orders.push(b); return json(200, c.order && c.order(orders.length) === 'fail' ? { ok: false, error: 'read_failed', message: 'Test order refusal.' } : { ok: true, count: 1 }); }
      if (b.action !== 'logDebtPayment') return json(200, { ok: true }); calls.push(b); const w = c.log ? c.log(calls.length, b) : 'ok'; if (w === 'ok' || w === 'lost') row(b.amount); if (w === '502save') { row(b.amount); return json(502, {}); } if (w === 'late') setTimeout(() => row(b.amount), 150); if (w === 'gone') { setTimeout(() => row(b.amount), 2600); return route.abort('connectionreset'); } if (w === 'failed') { setTimeout(() => row(b.amount), 1200); return json(200, { ok: false, error: 'save_failed', message: 'Test failed.' }); } if (w === 'refuse') return json(200, { ok: false, error: 'bad_input', message: 'Test refusal.' }); return w === 'ok' ? json(200, { ok: true, count: 1 }) : route.abort('connectionreset'); }
    if (/rest\/v1\/debt_payments/.test(u)) { if (m === 'POST') { const b = JSON.parse(q.postData()); older.push(b); const w = c.older ? c.older(older.length) : 'ok'; if (w !== 'break') row(b.amount); return w === 'ok' ? route.fulfill({ status: 201, headers: h, body: '' }) : route.abort('connectionreset'); } return st.readable ? json(200, rows) : json(500, {}); }
    if (/rest\/v1\/orders/.test(u) && m === 'GET') return json(200, [{ id: 'o1', order_total: 50, amount_received: 0, payments: [] }]); return json(u.includes('/webhook/') ? 404 : 200, []); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(500);
  await page.evaluate((f) => { SELLER_CHAT_ID = 'web_s1'; window.getValidAuthToken = async () => 'made-up-token'; renderDebtDetail = async () => {}; loadDebts = async () => {}; W1_DR.flag = true; W1_DP.flag = f; W1_DP.waitMs = 400; W1_DR.on = {}; W1_SW.pausedUntil = 0; const e = document.getElementById('debt-payment-amount-input'); if (e) e.remove(); const b = document.getElementById('debt-record-payment-btn'); if (b) b.remove(); document.body.insertAdjacentHTML('beforeend', '<input id="debt-payment-amount-input" value="5"><button id="debt-record-payment-btn">x</button>'); currentDebtDetailPhone = '100'; currentDebtDetailOrders = [{ id: 'o1', order_total: 50, remaining: 50 }]; }, on);
  const pay = () => page.evaluate(() => recordDebtPayment()); return { page, st, rows, calls, older, orders, alerts, pay };
}
test('switch ON (Rawan\'s rule of 26 Dec: on for all shops), ASCII; it needs the door answers switch too', () => { assert.match(html, /const W1_DP = \{ flag: true,/); const js = html.slice(html.indexOf('w1-debt-once:js:start'), html.indexOf('w1-debt-once:js:end')); assert.ok(!/[^\x00-\x7f]/.test(js)); assert.ok(js.includes('W1_DP.flag && W1_DR.flag')); });
test('OFF: the call is as today (no one-time id)', { skip }, async () => { const x = await open(false, {}); await x.pay(); assert.deepEqual(x.calls, [{ token: 'made-up-token', action: 'logDebtPayment', phone: '100', amount: 5 }]); await x.page.close(); });
test('normal: one row, with a one-time id; a second equal payment later is a new one with a new id', { skip }, async () => { const x = await open(true, {}); await x.pay(); await x.pay(); assert.equal(x.rows.length, 3); assert.match(x.calls[0].requestId, /^[A-Za-z0-9-]{8,64}$/); assert.notEqual(x.calls[0].requestId, x.calls[1].requestId); assert.deepEqual([x.alerts.length, x.orders.length], [0, 2]); await x.page.close(); });
for (const how of ['lost', 'late']) test('the answer is lost but the payment is saved (' + how + '): found by reading, the orders are updated, one row', { skip }, async () => { const x = await open(true, { log: () => how }); await x.pay(); assert.deepEqual([x.rows.length, x.calls.length, x.older.length, x.orders.length, x.alerts.length], [2, 1, 0, 1, 0]); await x.page.close(); });
test('the answer is lost and nothing was saved: says so, sends nothing by itself; the next tap sends the same id, one row', { skip }, async () => { const x = await open(true, { log: (n) => (n === 1 ? 'break' : 'ok') }); await x.pay(); assert.match(x.alerts[0], /The payment is not saved/); assert.deepEqual([x.rows.length, x.calls.length, x.older.length, x.orders.length], [1, 1, 0, 0]); await x.pay(); assert.equal(x.rows.length, 2); assert.equal(x.calls[1].requestId, x.calls[0].requestId); await x.page.close(); });
test('the answer is lost and the payments cannot be read: "do not know yet"; the next tap reads first and does not save again', { skip }, async () => {
  const x = await open(true, { log: () => { x.st.readable = false; return 'lost'; } }); await x.pay(); assert.match(x.alerts[0], /do not know yet if the payment was saved/); await x.pay(); assert.match(x.alerts[1], /do not know yet/); assert.equal(x.calls.length, 1);
  x.st.readable = true; await x.pay(); assert.deepEqual([x.rows.length, x.calls.length, x.orders.length, x.alerts.length], [2, 1, 1, 2]); await x.page.close();
});
test('the payments cannot be read before the first try: nothing is sent', { skip }, async () => { const x = await open(true, {}); x.st.readable = false; await x.pay(); assert.match(x.alerts[0], /not saved/); assert.equal(x.calls.length + x.older.length, 0); await x.page.close(); });
test('the door is off: the older way saves once; its lost answer is checked too', { skip }, async () => { const x = await open(true, { off: true }); await x.pay(); assert.deepEqual([x.rows.length, x.older.length, x.calls.length, x.alerts.length], [2, 1, 0, 0]); await x.page.close(); const y = await open(true, { off: true, older: () => 'lost' }); await y.pay(); assert.deepEqual([y.rows.length, y.older.length, y.alerts.length], [2, 1, 0]); await y.page.close(); });
test('the payment is logged but the order update fails: the next tap goes on with the orders and does not log it again', { skip }, async () => { const x = await open(true, { order: (n) => (n === 1 ? 'fail' : 'ok') }); await x.pay(); assert.match(x.alerts[0], /Test order refusal/); await x.pay(); assert.deepEqual([x.rows.length, x.calls.length, x.orders.length, x.alerts.length], [2, 1, 2, 1]); await x.page.close(); });
test('a refusal is shown in the words of the door', { skip }, async () => { const x = await open(true, { log: () => 'refuse' }); await x.pay(); assert.match(x.alerts[0], /Test refusal\./); assert.equal(x.rows.length, 1); await x.page.close(); });
test('the door saved the payment and then broke (502): found by reading, no second row', { skip }, async () => { const x = await open(true, { log: () => '502save' }); await x.pay(); assert.deepEqual([x.rows.length, x.older.length, x.orders.length], [2, 0, 1]); await x.page.close(); });
test('another customer is opened while the payment is saved: only the orders of the first customer are updated', { skip }, async () => {
  const x = await open(true, { log: () => 'late' }); await x.page.evaluate(() => { const p = recordDebtPayment(); currentDebtDetailPhone = '200'; currentDebtDetailOrders = [{ id: 'other', order_total: 9, remaining: 9 }]; return p; }); assert.deepEqual([x.orders.length, JSON.stringify(x.orders).includes('other')], [1, false]); await x.page.close();
});
test('logged, but the second order failed; the screen is opened again: the seller is asked, only the rest is used, no second row', { skip }, async () => {
  const x = await open(true, { order: (n) => (n === 2 ? 'fail' : 'ok') }); await x.page.evaluate(() => { currentDebtDetailOrders = [{ id: 'o1', order_total: 3, remaining: 3 }, { id: 'o2', order_total: 50, remaining: 50 }]; }); await x.pay(); assert.match(x.alerts[0], /Test order refusal/);
  await x.page.evaluate(() => { currentDebtDetailOrders = [{ id: 'o2', order_total: 50, remaining: 50 }]; window.__set = []; recordOrderPayment = async (...a) => { window.__set.push(a); }; }); await x.pay(); assert.match(x.alerts[1], /payment of 5 [\s\S]*already saved, but the invoices were not all updated\. 2 of it is not on the invoices yet/); assert.deepEqual(await x.page.evaluate(() => window.__set), [['o2', 'set', 2]]); assert.deepEqual([x.rows.length, x.calls.length], [2, 1]); await x.page.close();
});
test('the login has ended: says sign in again', { skip }, async () => { const x = await open(true, {}); x.st.readable = false; await x.page.evaluate(() => { window.getValidAuthToken = async () => null; }); await x.pay(); assert.match(x.alerts[0], /sign in again/); assert.equal(x.calls.length, 0); await x.page.close(); });
test('a refused try is over: after the screen is opened again nothing is asked and the new payment gets a new id', { skip }, async () => {
  const x = await open(true, { log: (n) => (n === 1 ? 'refuse' : 'ok') }); await x.pay(); x.rows.push({ amount: 5, payment_date: '2026-01-02T00:00:00Z' }); await x.page.evaluate(() => { currentDebtDetailOrders = currentDebtDetailOrders.slice(); }); await x.pay(); assert.deepEqual([x.alerts.length, x.calls.length, x.orders.length], [1, 2, 1]); assert.notEqual(x.calls[0].requestId, x.calls[1].requestId); await x.page.close();
});
test('"save failed" is not certain: when the payment lands later and the screen is opened again, the seller is asked and no second row is made', { skip }, async () => {
  const x = await open(true, { log: () => 'failed' }); await x.pay(); assert.match(x.alerts[0], /Test failed/); await x.page.waitForTimeout(1000); await x.page.evaluate(() => { currentDebtDetailOrders = currentDebtDetailOrders.slice(); }); await x.pay(); assert.match(x.alerts[1], /already saved/); assert.deepEqual([x.rows.length, x.calls.length], [2, 1]); await x.page.close();
});
test('no answer, then "sign in again", then the first try lands late: the seller is asked, no second row', { skip }, async () => {
  const x = await open(true, { log: (n) => (n === 1 ? 'gone' : 'refuse') }); await x.pay(); await x.pay(); await x.page.waitForTimeout(2600); await x.page.evaluate(() => { currentDebtDetailOrders = currentDebtDetailOrders.slice(); }); const n = x.calls.length; await x.pay(); assert.match(x.alerts.at(-1), /already saved/); assert.deepEqual([x.rows.length, x.calls.length], [2, n]); await x.page.close();
});
