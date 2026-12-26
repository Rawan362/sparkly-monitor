// Run with:  node --test tests/cancelled-parcel.test.mjs
// "Deleted" on a cancelled order whose parcel is still at the shipping company, behind switch W1_CXP (OFF). The doors are faked with the shapes of F3a's branch; test data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { withDoorQuestion } from './door-question.mjs';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let chromium = null;
try { chromium = createRequire(import.meta.url)('playwright').chromium; } catch (e) { try { chromium = createRequire('/opt/node-tools/node_modules/')('playwright').chromium; } catch (e2) { chromium = null; } }
const skip = chromium ? false : 'Playwright is not installed';
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await new Promise((resolve) => { const s = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(fs.readFileSync(file)); }); s.listen(0, '127.0.0.1', () => resolve(s)); }); base = 'http://127.0.0.1:' + server.address().port; browser = withDoorQuestion(await chromium.launch()); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

const DEL = 'Test: delete the parcel in the own app.'; const TOOK = 'Test: the driver has it, call them.';
async function open(flag, o = {}) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } }); const calls = []; const st = { state: 'delete_it', said: null, ...o };
  await page.route('**/*', async (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    const m = u.match(/webhook\/(shipping-reads|shipping-carrier-api)$/); if (!m) return route.fulfill({ status: u.includes('/webhook/') ? 404 : 200, contentType: 'application/json', headers: h, body: '[]' });
    const b = JSON.parse(route.request().postData()); calls.push([m[1], b]); let a = o.answer ? o.answer(b, st, calls) : null; if (a === 'lost') return route.abort('connectionreset'); if (typeof a === 'number') return route.fulfill({ status: a, headers: h, body: 'x' });
    if (!a) a = b.action === 'connections' ? { ok: true, connections: [{ id: 'c-1', state: 'connected' }, { id: 'c-2', state: 'disabled' }] }
      : b.action === 'cancelledParcels' ? { ok: true, parcels: b.connectionId === 'c-2' && !st.said ? [{ orderId: 'T-1', trackingNumber: 'TN1', state: st.state, message: st.state === 'picked_up' ? TOOK : DEL }] : [] }
        : b.action === 'undo' ? (st.said = null, { ok: true, message: 'Test: open again.' }) : st.state === 'picked_up' && !b.called ? { ok: false, error: 'picked_up', message: 'Test: not deleted, the driver has it.' } : (st.said = b.called ? 'called' : 'deleted', { ok: true, state: 'closed', message: 'Test: saved, no more reminders.', undoId: 'cparcel:c-2:T-1' });
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: JSON.stringify(a) }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(600);
  await page.evaluate((f) => { getValidAuthToken = async function () { return 'test-token'; }; W1_CXP.flag = f; allLoadedOrders = [{ id: 'T-1', order_status: 'CANCELLED', order_total: 5 }, { id: 'T-2', order_status: 'CONFIRMED', order_total: 5 }, { id: 'T-3', order_status: 'CANCELLED', order_total: 5 }]; }, flag);
  const show = async (id) => { await page.evaluate((i) => window.openOrderDetail(i), id); await page.waitForTimeout(350); }; await show(o.first || 'T-1');
  const tap = async (n) => { await page.evaluate((k) => { const b = document.querySelector('[data-w1cxp="' + k + '"]'); b.click(); b.click(); }, n); await page.waitForTimeout(350); }; const txt = () => page.evaluate(() => { const e = document.getElementById('w1cxp-box'); return e ? e.textContent : null; }); const has = (n) => page.evaluate((k) => document.querySelectorAll('[data-w1cxp="' + k + '"]').length, n);
  return { page, calls, show, tap, txt, has, st, of: (a) => calls.filter((c) => c[1].action === a).map((c) => c[1]) };
}
test('switch OFF, ASCII, no seller id, no currency, market or shipping company named', () => {
  assert.match(html, /const W1_CXP = \{ flag: false,/); const js = html.slice(html.indexOf('w1-cancelled-parcel:js:start'), html.indexOf('w1-cancelled-parcel:js:end')); assert.equal([...js].filter((c) => c.charCodeAt(0) > 127).length, 0); assert.ok(!/innerHTML|rest\/v1|localStorage|seller_id|chat_id|waseet|https:\/\/|\b(IQD|USD|EUR|GBP)\b/i.test(js));
});
test('OFF: the order looks as before and nothing is asked', { skip }, async () => { const { page, calls, txt } = await open(false); assert.equal(await txt(), null); assert.equal(calls.length, 0); await page.close(); });
test('ON: only a cancelled order is checked, at every company also a disconnected one; an order without such a parcel shows nothing', { skip }, async () => {
  const { page, calls, show, txt, of } = await open(true, { first: 'T-2' }); assert.equal(calls.length, 0); assert.equal(await txt(), null); await show('T-3'); assert.deepEqual(of('cancelledParcels').map((b) => b.connectionId), ['c-1', 'c-2']); assert.equal(await txt(), null); await page.close();
});
test('Deleted: the door\'s words, one tap saved once, then Undo opens it again', { skip }, async () => {
  const { page, tap, txt, has, of } = await open(true); assert.match(await txt(), /Test: delete the parcel[\s\S]*Parcel number: TN1/); assert.equal(await page.evaluate(() => document.getElementById('order-detail-fields').firstChild.id), 'w1cxp-box'); assert.equal(await has('called'), 0);
  await tap('deleted'); assert.deepEqual(of('parcelDeleted'), [{ action: 'parcelDeleted', connectionId: 'c-2', orderId: 'T-1', token: 'test-token' }]); assert.match(await txt(), /no more reminders/); assert.equal(await has('deleted'), 0);
  await tap('undo'); assert.deepEqual(of('undo'), [{ action: 'undo', undoId: 'cparcel:c-2:T-1', token: 'test-token' }]); assert.match(await txt(), /Test: open again[\s\S]*Test: delete the parcel/); assert.equal(await has('deleted'), 1); await page.close();
});
test('the driver has it: "I called the company"', { skip }, async () => { const { page, tap, txt, has, of } = await open(true, { state: 'picked_up' }); assert.match(await txt(), /the driver has it, call them/); assert.equal(await has('deleted'), 0); await tap('called'); assert.equal(of('parcelDeleted')[0].called, true); assert.match(await txt(), /saved/); await page.close(); });
test('taken by the driver between the look and the tap: the refusal is said and the right button comes', { skip }, async () => { const { page, tap, txt, has, st } = await open(true); st.state = 'picked_up'; await tap('deleted'); assert.match(await txt(), /not deleted, the driver has it[\s\S]*call them/); assert.equal(await has('called'), 1); assert.equal(await has('deleted'), 0); await page.close(); });
test('a lost answer is said as such, sent once, and what is saved is read again', { skip }, async () => {
  const { page, tap, txt, of } = await open(true, { answer: (b, st) => { if (b.action !== 'parcelDeleted') return null; st.said = 'deleted'; return 'lost'; } }); await tap('deleted'); assert.match(await txt(), /do not know if this was saved/); assert.equal(of('parcelDeleted').length, 1); assert.equal(of('cancelledParcels').length, 4); await page.close();
});
test('door off, its switch off, or not on for this seller: nothing; one company cannot be read: said, with Try again', { skip }, async () => {
  for (const a of [503, { ok: false, error: 'bad_action', message: 'x' }, { ok: false, error: 'not_enabled', message: 'x' }, { ok: false, error: 'not_available', message: 'x' }]) { const { page, txt } = await open(true, { answer: (b) => (b.action === 'cancelledParcels' ? a : null) }); assert.equal(await txt(), null); await page.close(); }
  let n = 0; const { page, txt, tap, has } = await open(true, { answer: (b) => (b.action === 'cancelledParcels' && n++ < 2 ? { ok: false, error: 'failed', message: 'x' } : null) }); assert.match(await txt(), /could not check/); await tap('again'); assert.equal(await has('deleted'), 1); await page.close();
});
test('another order opened meanwhile: the late answer is not drawn there', { skip }, async () => {
  const { page, txt, show } = await open(true, { first: 'T-2' }); await page.evaluate(() => { window.openOrderDetail('T-1'); }); await show('T-2'); await page.waitForTimeout(300); assert.equal(await txt(), null); await page.close();
});
test('the list is older than the refusal: the driver has it, so the button is "I called the company" at once', { skip }, async () => {
  const { page, tap, txt, has, of } = await open(true, { answer: (b) => (b.action === 'parcelDeleted' && !b.called ? { ok: false, error: 'picked_up', message: 'Test: not deleted, the driver has it.' } : null) }); await tap('deleted'); assert.match(await txt(), /the driver has it[\s\S]*Call the shipping company/i); assert.equal(await has('called'), 1); assert.equal(await has('deleted'), 0); await tap('called'); assert.equal(of('parcelDeleted').at(-1).called, true); assert.match(await txt(), /saved/); await page.close();
});
test('cancelled just now in the app: the order opens again with the box; without a parcel the list stays; an order opened meanwhile is not covered', { skip }, async () => {
  const cancel = async (id, more) => { const x = await open(true, { first: 'T-2' }); await x.page.evaluate(async ([i, m]) => { window.confirm = () => true; document.getElementById('app').style.display = 'flex'; const l = document.getElementById('landing'); if (l) l.remove(); const tab = document.getElementById('orders-tab-content'); tab.style.display = 'flex'; for (let e = tab.parentElement; e; e = e.parentElement) if (getComputedStyle(e).display === 'none') e.style.display = 'block';
    allLoadedOrders = [{ id: i, order_status: 'CONFIRMED', order_total: 5 }, { id: 'T-9', order_status: 'CONFIRMED', order_total: 1 }]; window.w1OrRun = w1OrRun = async () => ({ ok: true }); window.loadOrders = loadOrders = async () => { allLoadedOrders = [{ id: i, order_status: 'CANCELLED', order_total: 5 }, { id: 'T-9', order_status: 'CONFIRMED', order_total: 1 }]; }; await window.openOrderDetail(i); await window.updateOrderStatus('CANCELLED'); if (m) await window.openOrderDetail('T-9'); }, [id, more]); await x.page.waitForTimeout(700); const at = await x.page.evaluate(() => currentOrderId); const t = await x.txt(); await x.page.close(); return [at, t]; };
  const a = await cancel('T-1'); assert.equal(a[0], 'T-1'); assert.match(a[1], /delete the parcel/); assert.deepEqual(await cancel('T-3'), [null, null]); assert.equal((await cancel('T-1', true))[0], 'T-9');
});
test('a device without a login shows nothing; the words follow the language of the app', { skip }, async () => {
  const { page, show, txt, tap } = await open(true, { first: 'T-2' }); await page.evaluate(() => { currentLang = 'es'; }); await show('T-1'); assert.match(await txt(), /en la aplicaci\u00f3n de la empresa/); await tap('deleted'); assert.match(await txt(), /^Guardado/); await page.evaluate(() => { currentLang = 'en'; getValidAuthToken = async () => null; }); await show('T-2'); await show('T-1'); assert.equal(await txt(), null); await page.close();
});
test('a tap on the notice opens its order with the box; a notice about more than one opens the cancelled orders; OFF: as before', { skip }, async () => {
  const { page, txt } = await open(true, { first: 'T-2' }); const r = await page.evaluate(async () => {
    window.loadOrders = loadOrders = async () => { allLoadedOrders = [{ id: 'T-1', order_status: 'CANCELLED', order_total: 5 }, { id: 'T-2', order_status: 'CONFIRMED', order_total: 5 }]; renderOrdersList(); }; const n = (o) => w1NoticeTap(Object.assign({ id: 7, type: 'cancelled_parcel_open' }, o)); const out = { one: n({ order_id: "T-1');x('" }), many: n({}), other: w1NoticeTap({ id: 7, type: 'overdue_orders' }) };
    await w1CxpNotice(7, 'T-1'); await new Promise((ok) => setTimeout(ok, 400)); out.at = currentOrderId; out.chat = document.getElementById('business-chat-tab-content').style.display; W1_CXP.flag = false; out.off = n({}); W1_CXP.flag = true; return out; });
  assert.equal(r.one, "w1CxpNotice(7, 'T-1x')"); assert.equal(r.many, "w1CxpNotice(7, '')"); assert.equal(r.other, ''); assert.equal(r.off, ''); assert.equal(r.at, 'T-1'); assert.equal(r.chat, 'none'); assert.match(await txt(), /delete the parcel/);
  await page.evaluate(() => w1CxpNotice(7, '')); await page.waitForTimeout(200); assert.deepEqual(await page.evaluate(() => [currentOrderId, currentOrderStatusFilter, document.querySelectorAll('#orders-list > .order-card').length]), ['T-1', 'CANCELLED', 1]); await page.close();
});
