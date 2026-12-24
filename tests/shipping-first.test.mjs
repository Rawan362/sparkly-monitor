// Run with:  node --test tests/*.test.mjs
// Order window (switch W1_SF, OFF): the shipping price first on an order that waits for it, and one question before an unusual payment is saved.
// The orders page and the database are faked by the test: nothing leaves the test; the token is a made-up word.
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

function makeServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0];
      const file = path.join(root, f);
      if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' });
      res.end(fs.readFileSync(file));
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}
let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });



async function open(on, order, answer) {
  const calls = []; const alerts = []; const page = await browser.newPage({ viewport: { width: 390, height: 844 } }); page.on('dialog', (d) => { alerts.push(d.message()); d.accept(); });
  const o = Object.assign({ id: 'o1', order_status: 'AWAITING_SHIPPING', shipping_confirmed: null, order_total: 8, amount_received: 0, payments: [] }, order || {});
  await page.route('**/*', (route) => {
    const u = route.request().url(); const m = route.request().method(); if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (m === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    const json = (x) => route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: JSON.stringify(x) });
    if (/\/webhook\/seller-orders$/.test(u)) { const b = JSON.parse(route.request().postData() || '{}'); calls.push(b); const a = answer ? answer(b) : { ok: true, count: 1 }; if (a.ok && b.action === 'submitShipping') o.shipping_confirmed = true; if (a.ok && b.action === 'recordPayment') o.amount_received = b.amountReceived; return json(a); }
    if (/\/rest\/v1\/orders\?id=eq\./.test(u) && m === 'GET') return json([o]); if (m !== 'GET' && /\/rest\/v1\/orders/.test(u)) calls.push({ action: 'direct' }); return json([]);
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(800);
  await page.evaluate(([f, x]) => { SELLER_CHAT_ID = 'web_s1'; window.getValidAuthToken = async () => 'made-up-token'; W1_SF.flag = f; allLoadedOrders = [x]; window.loadOrdersBox = async () => {}; window.loadOrders = async () => {}; return openOrderDetail('o1'); }, [on, o]);
  const pay = (v) => page.evaluate((x) => { document.getElementById('order-amount-received-input').value = x; window.__p = saveAmountReceived(document.querySelector('#order-amount-received-field button')); }, v);
  const tap = async (sel) => { await page.evaluate((s) => document.querySelector(s).click(), sel); await page.waitForTimeout(250); }; const has = (sel) => page.evaluate((s) => !!document.querySelector(s), sel); const did = () => calls.filter((c) => c.action !== 'ensureRateSnapshot').map((c) => [c.action, c.action === 'submitShipping' ? c.shippingCost : c.amountReceived]);
  return { page, calls, alerts, pay, tap, has, did };
}

test('the block is ASCII, OFF by default and has no address, key or direct write of its own', () => {
  const a = html.indexOf('w1-shipping-first:js:start'); const b = html.indexOf('w1-shipping-first:js:end'); assert.ok(a > 0 && b > a); const block = html.slice(a, b);
  assert.ok(!/[^\x00-\x7f]/.test(block)); assert.match(block, /W1_SF = \{ flag: false/); assert.ok(!/fetch\(|https?:|SUPABASE|console\./.test(block));
});
test('OFF: no new box, a payment is saved at once as before', { skip }, async () => {
  const { page, pay, has, did } = await open(false); assert.equal(await has('#w1sf-box'), false); await pay('12'); await page.waitForTimeout(400); assert.equal(await has('#w1sf-ask'), false); assert.deepEqual(did(), [['recordPayment', 12]]); await page.close();
});
test('ON: the shipping price is the first thing in the window; Send invoice saves it once as the shipping price; then the window says it is saved', { skip }, async () => {
  const { page, tap, has, did } = await open(true); assert.equal(await page.evaluate(() => document.getElementById('order-detail-fields').firstChild.id), 'w1sf-box');
  await tap('[data-w1sf="send"]'); assert.deepEqual(did(), []); await page.evaluate(() => { document.getElementById('w1sf-price').value = '12'; }); await tap('[data-w1sf="send"]'); await page.waitForTimeout(300); assert.deepEqual(did(), [['submitShipping', 12]]); assert.equal(await has('#w1sf-price'), false); assert.match(await page.textContent('#w1sf-box'), /price is saved/); await page.close();
});
test('a refused price keeps what was typed; free shipping sends zero; other orders have no box', { skip }, async () => {
  let r = await open(true, {}, () => ({ ok: false, error: 'save_failed', message: 'Test refused.' })); await r.page.evaluate(() => { document.getElementById('w1sf-price').value = '12'; }); await r.tap('[data-w1sf="send"]'); assert.equal(await r.page.evaluate(() => document.getElementById('w1sf-price').value), '12'); assert.match(r.alerts.join(), /Test refused\./); assert.equal(await r.page.evaluate(() => document.querySelector('[data-w1sf="send"]').disabled), false); await r.page.close();
  r = await open(true); await r.tap('[data-w1sf="free"]'); assert.deepEqual(r.did(), [['submitShipping', 0]]); await r.page.close();
  r = await open(true, { order_status: 'PENDING' }); assert.equal(await r.has('#w1sf-box'), false); await r.page.close();
});
test('12 typed as a payment on a waiting order of 8: one question; nothing is saved before the answer; each answer does only what it says', { skip }, async () => {
  for (const [answer, want] of [['payment', [['recordPayment', 12]]], ['shipping', [['submitShipping', 12]]], ['cancel', []]]) {
    const { page, pay, tap, has, did } = await open(true); await pay('12'); await page.waitForTimeout(250); assert.match(await page.textContent('#w1sf-ask'), /Is 12 a payment you received, or the shipping price\?[\s\S]*no shipping price yet[\s\S]*Only 8 is still open/); assert.deepEqual(did(), []);
    await tap('[data-w1sf-answer="' + answer + '"]'); await page.waitForTimeout(300); assert.equal(await has('#w1sf-ask'), false); assert.deepEqual(did(), want); await page.close();
  }
});
test('another order: up to the open amount and corrections are saved without a question; more is asked, also when a status button would save it', { skip }, async () => {
  for (const [v, asks] of [['5', false], ['-2', false], ['8', false], ['8.5', true]]) { const { page, pay, has } = await open(true, { order_status: 'PENDING', order_total: 10, amount_received: 2 }); await pay(v); await page.waitForTimeout(300); assert.equal(await has('#w1sf-ask'), asks, v); await page.close(); }
  const { page, tap, did } = await open(true, { order_status: 'PENDING', order_total: 10, amount_received: 2 }); await page.evaluate(() => { document.getElementById('order-amount-received-input').value = '50'; updateOrderStatus('DELIVERED'); }); await page.waitForTimeout(250); assert.match(await page.textContent('#w1sf-ask'), /Did you really receive 50\?[\s\S]*Only 8 is still open/); await tap('#w1sf-ask button'); assert.deepEqual(did(), []);
  await page.evaluate(() => { updateOrderStatus('DELIVERED'); }); await page.waitForTimeout(250); await tap('[data-w1sf-answer="payment"]'); await page.waitForTimeout(300); assert.deepEqual(did().map((x) => x[0]), ['recordPayment', 'setStatus']); await page.close();
});
test('the server asks too: the same question is not asked twice; another one is shown; Yes sends exactly what it saw; No saves nothing', { skip }, async () => {
  const asks = (seen) => (b) => (b.action !== 'recordPayment' ? { ok: true } : JSON.stringify(b.confirmPayment) === JSON.stringify(seen()) ? { ok: true, count: 1 } : { ok: false, error: 'confirm_payment', message: 'Test really ' + seen().total + '?', seen: seen() });
  let now = { amount: 12, total: 8, waiting: true }; let r = await open(true, {}, asks(() => now)); await r.pay('12'); await r.page.waitForTimeout(250); await r.tap('[data-w1sf-answer="payment"]'); await r.page.waitForTimeout(400);
  assert.equal(await r.has('#w1sf-ask'), false); assert.deepEqual(r.calls.filter((c) => c.action === 'recordPayment').map((c) => c.confirmPayment || null), [null, now]); assert.equal(r.alerts.length, 0); await r.page.close();
  // the total changed in between: the server's own question; then it changes once more
  now = { amount: 12, total: 9, waiting: true }; r = await open(true, {}, asks(() => now)); await r.pay('12'); await r.page.waitForTimeout(250); await r.tap('[data-w1sf-answer="payment"]'); await r.page.waitForTimeout(300); assert.match(await r.page.textContent('#w1sf-ask'), /Test really 9\?/);
  now = { amount: 12, total: 7, waiting: true }; await r.tap('[data-w1sf-answer="payment"]'); await r.page.waitForTimeout(300); assert.match(await r.page.textContent('#w1sf-ask'), /Test really 7\?/);
  await r.tap('[data-w1sf-answer="price"]'); await r.page.waitForTimeout(300); assert.match(r.alerts.join(), /nothing was saved/); assert.equal(r.did().filter((x) => x[0] === 'submitShipping').length, 0); assert.equal(await r.page.evaluate(() => document.getElementById('order-amount-received-input').value), '12'); await r.page.close();
  // "Paid in full" has no question of its own: the server's is shown, No saves nothing
  now = { amount: 8, total: 8, waiting: true }; r = await open(true, {}, asks(() => now)); await r.page.evaluate(() => { markPaidFully(document.createElement('button')); }); await r.page.waitForTimeout(300); assert.match(await r.page.textContent('#w1sf-ask'), /Test really 8\?/); await r.tap('[data-w1sf-answer="cancel"]'); await r.page.waitForTimeout(200); assert.equal(r.did().length, 1); assert.match(r.alerts.join(), /nothing was saved/); await r.page.close();
  // the server also sees something the question here did not say (now above the total, because another payment came in): its question is shown
  now = { amount: 5, total: 8, waiting: true }; r = await open(true, {}, asks(() => now)); await r.pay('5'); await r.page.waitForTimeout(250); assert.doesNotMatch(await r.page.textContent('#w1sf-ask'), /still open/); now = { amount: 9, total: 8, waiting: true }; await r.tap('[data-w1sf-answer="payment"]'); await r.page.waitForTimeout(300); assert.match(await r.page.textContent('#w1sf-ask'), /Test really 8\?/); await r.page.close();
});
test('Debts: a payment up to the total of a waiting order is not asked about again (it is already in the payment list); above the total it is', { skip }, async () => {
  for (const [value, asks] of [[8, false], [9, true]]) {
    const r = await open(true, {}, (b) => (b.action !== 'recordPayment' || b.confirmPayment ? { ok: true } : { ok: false, error: 'confirm_payment', message: 'Test?', seen: { amount: b.amountReceived, total: 8, waiting: true } }));
    await r.page.evaluate((v) => { W1_SW.pausedUntil = Date.now() + 60000; currentDebtDetailOrders = [{ id: 'o1', order_total: v, amount_received: 0, remaining: v }]; currentDebtDetailPhone = 'test-1'; [['input', 'debt-payment-amount-input'], ['button', 'debt-record-payment-btn']].forEach(([tag, id]) => { if (!document.getElementById(id)) { const e = document.createElement(tag); e.id = id; document.body.appendChild(e); } }); document.getElementById('debt-payment-amount-input').value = String(v); recordDebtPayment(); }, value); await r.page.waitForTimeout(700);
    assert.equal(await r.has('#w1sf-ask'), asks, String(value)); assert.equal(r.calls.filter((c) => c.action === 'recordPayment' && c.confirmPayment).length, asks ? 0 : 1); await r.page.close();
  }
});
