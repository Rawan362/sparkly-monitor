// Run with:  node --test tests/send-to-company.test.mjs
// "Send to the shipping company" on a waiting order (switch W1_PS, OFF): a preview, then one confirm. All doors are faked; test data only; no parcel is ever made.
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
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = withDoorQuestion(await chromium.launch()); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });



const ORDERS = [{ orderId: 'T-1', status: 'waiting' }, { orderId: 'T-2', status: 'sent', trackingNumber: 'TN2', connectionId: 'c-1' }];
const ONE = [{ id: 'c-1', label: 'Test company', route: 'api', state: 'connected' }, { id: 'c-8', label: 'Other way', route: 'file', state: 'connected' }, { id: 'c-9', label: 'Not ready', route: 'api', state: 'draft' }];
const READY = { ok: true, step: 'ready', token: 'tok-1', preview: { order: { items: [{ name: 'Test item', quantity: '2' }, { name: null, quantity: '1' }] }, shown: [{ what: 'customer_name', label: 'Name', value: 'Test name' }, { label: 'Address', value: 'Test street' }], cash: { amount: '10.500', currency: 'KWD' }, lines: ['Test rate line.'], costNotice: 'Test cost notice.', feeLines: ['Test fee line.'] } };
async function open(on, answer, companies) {
  const calls = []; const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } });
  await page.route('**/*', (route) => {
    const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    const json = (x, status) => route.fulfill({ status: status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(x) }); const m = /\/webhook\/(shipping-(?:order-flow|reads|carrier-api))$/.exec(u); if (!m) return json([]);
    const b = JSON.parse(route.request().postData() || '{}'); if (m[1] === 'shipping-order-flow') { calls.push(['list']); return json({ ok: true, counts: {}, orders: ORDERS }); } assert.equal(b.token, 'test-login'); calls.push([b.action, b]);
    if (b.action === 'connections') return json({ ok: true, connections: companies || ONE }); const a = answer(b, calls.filter((c) => c[0] === b.action).length); if (a === 'lost') return route.abort(); if (a === 'silent') return undefined; return json(a);
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(600);
  await page.evaluate((f) => { getValidAuthToken = async function () { return 'test-login'; }; W1_OS.flag = true; W1_PS.flag = f; window.__alerts = []; window.alert = (t) => window.__alerts.push(t); w1OsOpen(); }, on); await page.waitForTimeout(300);
  const has = (n) => page.evaluate((k) => document.querySelectorAll('[data-w1os="' + k + '"]').length, n); const tap = async (n, i) => { await page.evaluate(([k, x]) => document.querySelectorAll('[data-w1os="' + k + '"]')[x || 0].click(), [n, i]); await page.waitForTimeout(300); };
  const body = () => page.evaluate(() => document.getElementById('w1os-body').textContent); const note = () => page.evaluate(() => document.getElementById('w1os-note').textContent); const of = (a) => calls.filter((c) => c[0] === a).map((c) => c[1]);
  return { page, calls, has, tap, body, note, of };
}
const flow = (confirm) => (b, n) => (b.action === 'createPrepare' ? READY : typeof confirm === 'function' ? confirm(b, n) : confirm);

test('OFF by default, ASCII, no company, currency or seller id named; OFF = no button and no call', { skip }, async () => {
  const js = html.slice(html.indexOf('w1-send-to-company:js:start'), html.indexOf('w1-send-to-company:js:end')); assert.match(js, /W1_PS = \{ flag: false/); assert.ok(!/[^\x00-\x7f]/.test(js) && !/innerHTML|rest\/v1|localStorage|seller_id|SELLER_CHAT_ID|console\.|\b(IQD|USD|EUR|KWD)\b/.test(js));
  const r = await open(false, () => null); assert.equal(await r.has('sc-send'), 0); assert.deepEqual(r.calls.map((c) => c[0]), ['list']); await r.page.close();
});
test('only a waiting order has the button; one company is used and named; the preview shows everything; nothing is sent before the tap', { skip }, async () => {
  const r = await open(true, flow({ ok: true, outcome: 'created', message: 'Test created.', id: 'P-1', link: 'https://carrier.test/p' })); assert.equal(await r.has('sc-send'), 1); await r.tap('sc-send'); const t = await r.body();
  for (const re of [/T-1/, /Test company/, /2 \u00d7 Test item/, /1 \u00d7 item without a name/, /Name: Test name/, /Address: Test street/, /10\.500 KWD/, /Test rate line/, /Test cost notice/, /Test fee line/]) assert.match(t, re);
  assert.deepEqual(r.of('createPrepare'), [{ action: 'createPrepare', connectionId: 'c-1', orderId: 'T-1', token: 'test-login' }]); assert.equal(r.of('createConfirm').length, 0);
  await r.page.evaluate(() => { const b = document.querySelector('[data-w1os="sc-confirm"]'); b.click(); b.disabled = false; b.click(); }); await r.page.waitForTimeout(500);
  assert.deepEqual(r.of('createConfirm'), [{ action: 'createConfirm', connectionId: 'c-1', orderId: 'T-1', confirmToken: 'tok-1', token: 'test-login' }]); assert.match(await r.body(), /Test created\.[\s\S]*P-1/); assert.equal(await r.has('sc-link'), 1); assert.equal(await r.has('sc-send'), 0); await r.page.close();
});
test('questions in several rounds: nothing is filled in; every answer is kept; Confirm sends the same answers', { skip }, async () => {
  const rounds = [{ city: [{ id: '1', name: 'City one' }, { id: '2', name: 'City two' }], region: [{ id: '77', name: 'Old area' }] }, { region: [{ id: '9', name: 'Area nine' }] }, { rounding: { down: '10', up: '11' } }, { ask: [{ id: 'size', text: 'Test size?', options: [{ id: 's', name: 'Small' }] }, { id: 'word', text: 'Test word?' }] }];
  const r = await open(true, (b, n) => (b.action === 'createPrepare' ? (rounds[n - 1] ? { ok: true, step: 'choose', choose: rounds[n - 1] } : READY) : { ok: true, outcome: 'created', message: 'Test created.', id: 'P-1' })); await r.tap('sc-send');
  assert.equal(await r.page.evaluate(() => document.querySelectorAll('.w1os-in').length), 1); await r.tap('sc-next'); assert.match(await r.note(), /every box/); assert.equal(r.of('createPrepare').length, 1);
  await r.page.selectOption('#w1os-in-0', '2'); await r.tap('sc-next'); await r.page.selectOption('#w1os-in-0', '9'); await r.tap('sc-next'); assert.match(await r.body(), /Down: 10/); await r.page.selectOption('#w1os-in-0', 'up'); await r.tap('sc-next'); await r.page.selectOption('#w1os-in-0', 's'); await r.page.fill('#w1os-in-1', 'Test'); await r.tap('sc-next');
  const p = r.of('createPrepare'); const want = { picks: { city: '2', region: '9' }, extras: { rounding: 'up', size: 's', word: 'Test' } }; assert.deepEqual(p[1].picks, { city: '2' }); assert.deepEqual([p[4].picks, p[4].extras], [want.picks, want.extras]);
  await r.tap('sc-confirm'); const c = r.of('createConfirm'); assert.equal(c.length, 1); assert.deepEqual([c[0].picks, c[0].extras, c[0].confirmToken], [want.picks, want.extras, 'tok-1']); await r.page.close();
});
test('no answer, a lost answer, an unclear one and "no number": the parcel may exist, no second call and no send button again', { skip }, async () => {
  for (const [a, re] of [['silent', /may exist/], ['lost', /may exist/], [{ ok: true, outcome: 'unknown', message: 'Test unclear.' }, /Test unclear/], [{ ok: true, outcome: 'created_no_id', message: 'Test no number.' }, /Test no number/], [{ ok: false, error: 'check_with_carrier', message: 'Test check.' }, /Test check/]]) {
    const r = await open(true, flow(a)); await r.page.evaluate(() => { W1_PS.waitMs = 700; }); await r.tap('sc-send'); await r.tap('sc-confirm'); await r.page.waitForTimeout(a === 'silent' ? 900 : 200); assert.match(await r.body(), re); assert.equal(r.of('createConfirm').length, 1); assert.equal(await r.has('sc-send'), 0); assert.equal(r.calls[r.calls.length - 1][0], 'list'); await r.page.close();
  }
});
test('refused by the company: the reason, and the button is there again after the list is read', { skip }, async () => { const r = await open(true, flow({ ok: true, outcome: 'not_created', message: 'Test refused.' })); await r.tap('sc-send'); await r.tap('sc-confirm'); assert.match(await r.body(), /Test refused/); assert.equal(await r.has('sc-send'), 1); await r.page.close(); });
test('a changed order or an old token: a new preview with the reason, and nothing is confirmed by itself', { skip }, async () => {
  for (const code of ['token_mismatch', 'token_expired', 'token_invalid']) { const r = await open(true, flow({ ok: false, error: code, message: 'Test changed.' })); await r.tap('sc-send'); await r.tap('sc-confirm'); assert.match(await r.note(), /Test changed\. Please look/); assert.equal(await r.has('sc-confirm'), 1); assert.equal(r.of('createPrepare').length, 2); assert.equal(r.of('createConfirm').length, 1); await r.page.close(); }
});
test('two companies: the seller chooses; a company that cannot take orders says so and another one can be chosen; no company says so', { skip }, async () => {
  let r = await open(true, (b) => (b.connectionId === 'c-1' ? { ok: false, error: 'not_supported', message: 'Test cannot.' } : READY), [ONE[0], { id: 'c-2', label: 'Second company', route: 'api', state: 'connected' }]); await r.tap('sc-send'); assert.equal(r.of('createPrepare').length, 0); assert.equal(await r.has('sc-company'), 2);
  await r.tap('sc-company', 0); assert.match(await r.note(), /Test cannot/); assert.equal(await r.has('sc-confirm'), 0); await r.tap('sc-other'); await r.tap('sc-company', 1); assert.match(await r.body(), /Second company/); assert.equal(await r.has('sc-confirm'), 1); await r.page.close();
  r = await open(true, () => null, [ONE[1], ONE[2]]); await r.tap('sc-send'); assert.match(await r.body(), /No shipping company/); assert.equal(await r.has('sc-settings'), 1); assert.equal(r.of('createPrepare').length, 0); await r.page.close();
});
test('the door is off, was already sent, or does not show the details: the reason, and never a Confirm button', { skip }, async () => {
  for (const [a, re] of [[{ ok: false, error: 'not_enabled', message: 'x' }, /not available yet/], [{ ok: false, error: 'already_sent', message: 'Test already.' }, /Test already/], [{ ok: true, step: 'ready', token: 't', preview: { cash: { amount: '1', currency: 'X' } } }, /could not be shown/], [{ ...READY, preview: { ...READY.preview, shown: [...READY.preview.shown, { label: 'Phone', value: '' }] } }, /could not be shown/]]) { const r = await open(true, () => a); await r.tap('sc-send'); assert.match(await r.note(), re); assert.equal(await r.has('sc-confirm'), 0); await r.page.close(); }
});
test('no items in the answer: the preview says so', { skip }, async () => { const r = await open(true, () => ({ ...READY, preview: { ...READY.preview, order: { id: 'T-1', items: [] } } })); await r.tap('sc-send'); assert.match(await r.body(), /items of this order could not be shown/); await r.page.close(); });
