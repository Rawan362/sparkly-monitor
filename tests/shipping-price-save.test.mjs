// Run with:  node --test tests/shipping-price-save.test.mjs
// The shipping price: the card id is sent as text; with switch W1_DR (OFF) a lost answer is checked on the order first and never saved twice.
// The door and Supabase are faked; test data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { withDoorQuestion } from './door-question.mjs';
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
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = withDoorQuestion(await chromium.launch()); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });


const WAIT = { order_status: 'AWAITING_SHIPPING', shipping_cost: null, shipping_confirmed: false }; const DONE = (c) => ({ order_status: 'AWAITING_SHIPPING', shipping_cost: c, shipping_confirmed: true });
// ctl.door(body): 'lost' or { status, json }. ctl.read(n): the order row at the n-th read, or null (cannot be read). ctl.patch(n): rows changed by a direct save, or 'lost'.
async function open(flag, ctl) {
  const door = []; const direct = []; const reads = []; const alerts = []; const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } }); page.on('dialog', (d) => { alerts.push(d.message()); d.accept(); });
  await page.route('**/*', (route) => { const u = route.request().url(); const m = route.request().method(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; const json = (s, o) => route.fulfill({ status: s, contentType: 'application/json', headers: h, body: JSON.stringify(o) });
    if (m === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (/webhook\/seller-orders$/.test(u)) { door.push(JSON.parse(route.request().postData())); const a = ctl.door(door[door.length - 1]); return a === 'lost' ? route.abort('connectionreset') : json(a.status, a.json); }
    if (/rest\/v1\/orders\?id=eq\./.test(u)) { if (m === 'PATCH') { direct.push({ url: decodeURIComponent(u), body: JSON.parse(route.request().postData()) }); const p = ctl.patch ? ctl.patch(direct.length) : 1; return p === 'lost' ? route.abort('connectionreset') : json(200, p ? [{ id: 1 }] : []); } reads.push(u); const o = ctl.read ? ctl.read(reads.length) : null; return o ? json(200, [o]) : json(500, {}); }
    return json(u.includes('/webhook/') ? 404 : 200, []); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(600);
  await page.evaluate((f) => { SELLER_CHAT_ID = 'web_s1'; window.getValidAuthToken = async () => 'made-up-token'; window.loadOrdersBox = async () => {}; window.loadNotifications = async () => {}; window.checkNotificationsDot = () => {}; W1_DR.flag = f; W1_DR.on['seller-orders'] = Date.now(); W1_SL.waitMs = 50; const l = document.getElementById('login-overlay'); if (l) l.remove(); document.body.insertAdjacentHTML('beforeend', '<input id="ship-input-7" value="4.5"><button id="bb">x</button>'); }, flag);
  const card = () => page.evaluate(() => submitShippingPrice(7, 'o1', false)); const box = () => page.evaluate(() => submitBoxShipping('o1', document.getElementById('ship-input-7'), false, document.getElementById('bb'))); return { page, door, direct, reads, alerts, card, box };
}
const OK = { status: 200, json: { ok: true, count: 1, notificationMarked: true } }; const lost = () => 'lost';
test('switch ON (approved by Rawan, 25 Dec), ASCII; the card id is text', () => { assert.match(html, /const W1_DR = \{\s+flag: true,/); const js = html.slice(html.indexOf('w1-shipping-lost:js:start'), html.indexOf('w1-shipping-lost:js:end')); assert.ok(!/[^\x00-\x7f]/.test(js)); assert.ok(html.includes('notificationId: String(notifId)')); });
test('the card sends its number id as text, switch OFF or ON; one call, no direct save, no message', { skip }, async () => { for (const f of [false, true]) { const x = await open(f, { door: () => OK }); await x.card(); assert.deepEqual(x.door, [{ token: 'made-up-token', action: 'submitShipping', orderId: 'o1', shippingCost: 4.5, notificationId: '7' }]); assert.deepEqual([x.direct.length, x.reads.length, x.alerts.length], [0, 0, 0]); await x.page.close(); } });
test('OFF: a lost answer says what it says today and saves nothing', { skip }, async () => { const x = await open(false, { door: lost }); await x.box(); assert.match(x.alerts[0], /^Could not save the shipping price: Could not reach the server/); assert.deepEqual([x.direct.length, x.reads.length], [0, 0]); await x.page.close(); });
test('ON: lost answer but the price is on the order: says saved, no second save', { skip }, async () => { const x = await open(true, { door: lost, read: () => DONE(4.5) }); await x.box(); assert.match(x.alerts[0], /^Saved\./); assert.deepEqual([x.door.length, x.direct.length], [1, 0]); await x.page.close(); });
test('ON: the first save lands a moment later: the second read sees it', { skip }, async () => { const x = await open(true, { door: lost, read: (n) => (n === 1 ? WAIT : DONE('4.5')) }); await x.box(); assert.match(x.alerts[0], /^Saved\./); assert.deepEqual([x.reads.length, x.direct.length], [2, 0]); await x.page.close(); });
test('ON: not saved: says so and saves nothing by itself; the next tap saves once, only when no price is confirmed', { skip }, async () => {
  const x = await open(true, { door: lost, read: () => WAIT }); await x.box(); assert.match(x.alerts[0], /^The shipping price is not saved, and nothing was sent/); assert.equal(x.direct.length, 0);
  await x.box(); assert.match(x.alerts[1], /^Saved\./); assert.deepEqual([x.door.length, x.direct.length], [1, 1]); assert.match(x.direct[0].url, /seller_id=eq\.web_s1&order_status=eq\.AWAITING_SHIPPING&or=\(shipping_confirmed\.is\.null,shipping_confirmed\.is\.false\)/); assert.deepEqual(x.direct[0].body, { shipping_cost: 4.5, shipping_confirmed: true }); await x.page.close();
});
test('ON: the first save lands just before the second one: no row changes, and it says saved', { skip }, async () => { const x = await open(true, { door: lost, read: (n) => (n <= 3 ? WAIT : DONE(4.5)), patch: () => 0 }); await x.box(); await x.box(); assert.match(x.alerts[1], /^Saved\./); assert.equal(x.direct.length, 1); await x.page.close(); });
test('ON: the order cannot be read, or the second save is lost too: "we do not know yet", nothing sent by itself', { skip }, async () => {
  const x = await open(true, { door: lost }); await x.box(); await x.box(); assert.ok(x.alerts.length === 2 && x.alerts.every((a) => /^No answer came back/.test(a))); assert.equal(x.direct.length, 0); await x.page.close();
  const y = await open(true, { door: lost, read: () => WAIT, patch: () => 'lost' }); await y.card(); await y.card(); assert.match(y.alerts[1], /^No answer came back/); await y.page.close();
});
test('ON: another price is there, or the order is no longer waiting: plain words, no save', { skip }, async () => { const x = await open(true, { door: lost, read: () => DONE(9) }); await x.box(); assert.equal(x.alerts[0], 'This order already has a shipping price: 9'); await x.page.close(); const y = await open(true, { door: lost, read: () => ({ order_status: 'SHIPPED', shipping_cost: 1, shipping_confirmed: null }) }); await y.box(); assert.match(y.alerts[0], /already completed/); assert.equal(y.direct.length, 0); await y.page.close(); });
test('ON: a clear refusal is shown as before with no read; a door that answers "not available" uses the older save as before', { skip }, async () => {
  const x = await open(true, { door: () => ({ status: 200, json: { ok: false, error: 'bad_input', message: 'Test refusal.' } }) }); await x.box(); assert.equal(x.alerts[0], 'Could not save the shipping price: Test refusal.'); assert.deepEqual([x.reads.length, x.direct.length], [0, 0]); await x.page.close();
  const y = await open(true, { door: () => ({ status: 503, json: {} }) }); await y.box(); assert.match(y.alerts[0], /^Saved\./); assert.equal(y.direct.length, 1); assert.ok(!y.direct[0].url.includes('&or=')); await y.page.close();
});
