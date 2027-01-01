// Run with:  node --test tests/customer-price-and-waiting.test.mjs
// Customer profile: a promised price (switch W1_CP, OFF). After the AI is turned on: who is waiting (switch W1_WL, OFF). The door is faked; test data only.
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



async function open(on, door) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } }); const calls = []; const dialogs = []; page.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
  await page.route('**/*', (route) => { const q = route.request(); const u = q.url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; const json = (s, o) => route.fulfill({ status: s, contentType: 'application/json', headers: h, body: JSON.stringify(o) }); if (q.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (u.endsWith('/webhook/seller-customers')) { const b = JSON.parse(q.postData()); calls.push(b); const a = door(b, calls); return a ? json(200, a) : json(503, {}); } if (/rest\/v1\/seller_products/.test(u)) return json(200, [{ id: 'p1', product_name: 'Test A' }, { id: 'p2', product_name: 'Test B' }]); return json(u.includes('/webhook/') ? 404 : 200, []); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(500);
  await page.evaluate((f) => { SELLER_CHAT_ID = 'web_s1'; window.getValidAuthToken = async () => 'test-token'; W1_CP.flag = f; W1_WL.flag = f; W1_CU.fallback = false; loadConversations = async () => {}; loadThread = async () => {}; startLessonIfNeeded = () => {}; }, on); calls.length = 0;
  const txt = (s) => page.evaluate((x) => { const e = document.querySelector(x); return e ? e.textContent : null; }, s); const tap = async (s) => { await page.evaluate((x) => document.querySelector(x).click(), s); await page.waitForTimeout(300); };
  const profile = async () => { await page.evaluate(() => openProfile('100')); await page.waitForTimeout(400); }; const allOn = async () => { await page.evaluate(() => saveBotSetting('global_ai_active', 'true')); await page.waitForTimeout(400); }; return { page, calls, dialogs, txt, tap, profile, allOn };
}
const P1 = { id: 'x1', productId: 'p1', product: 'Test A', price: '8', currency: 'KWD', unit: 'box', text: '8.000 KWD' };
const get = (s, prices) => ({ ok: true, prices: prices || [], currencies: ['KWD', 'EUR'], suggestion: s });
const READY = { ready: true, amounts: [{ text: '8 KWD', price: '8', currency: 'KWD' }], products: [{ id: 'p1', name: 'Test A', unit: 'box' }], text: 'Test question?' };
test('switches OFF, ASCII, no direct write, no seller id in a door call, no currency named', () => { for (const [a, n] of [['W1_CP', 'w1-customer-price'], ['W1_WL', 'w1-waiting-customers']]) { assert.ok(html.includes('const ' + a + ' = { flag: false,')); const js = html.slice(html.indexOf(n + ':js:start'), html.indexOf(n + ':js:end')); assert.ok(!/[^\x00-\x7f]/.test(js) && !/innerHTML|localStorage|\b(IQD|USD|EUR|GBP|KWD)\b/.test(js) && !/method:/.test(js)); } });
test('OFF: the profile and turning the AI on ask the door nothing new', { skip }, async () => { const x = await open(false, () => ({ ok: true })); await x.profile(); await x.allOn(); await x.page.evaluate(() => resumeAI('100')); await x.page.waitForTimeout(300); assert.equal(x.calls.filter((c) => /price|waiting/.test(c.action)).length, 0); assert.equal(await x.txt('#w1cp'), null); await x.page.close(); });
test('price: nothing is shown when the door is off, is not there, or has nothing to say', { skip }, async () => { for (const a of [{ ok: false, error: 'price_off', message: 'x' }, null, get(null)]) { const x = await open(true, () => a); await x.profile(); assert.equal(await x.txt('#w1cp'), null); await x.page.close(); } });
test('price: one tap on Yes saves exactly what the door asked; then the card is read again and shows it; Remove asks first', { skip }, async () => {
  let saved = false; const x = await open(true, (b) => { if (b.action === 'priceGet') return saved ? get(null, [P1]) : get(READY); if (b.action === 'priceSave') { saved = true; return { ok: true, price: P1, message: 'Test confirmed.' }; } if (b.action === 'priceRemove') { saved = false; return { ok: true, message: 'Test removed.' }; } });
  await x.profile(); assert.match(await x.txt('#w1cp'), /Test question\?/); await x.tap('[data-w1cp="yes"]'); assert.deepEqual(x.calls[1], { token: 'test-token', action: 'priceSave', phone: '100', productId: 'p1', price: '8', currency: 'KWD' }); assert.match(await x.txt('#w1cp'), /8\.000 KWD for one box of Test A[\s\S]*Test confirmed\./);
  await x.tap('[data-w1cp="remove"]'); assert.match(x.dialogs[0], /Remove this special price/); assert.equal(x.calls.find((c) => c.action === 'priceRemove').priceId, 'x1'); assert.match(await x.txt('#w1cp'), /Test removed\./); await x.page.close();
});
test('price: what is not certain is chosen by the seller; nothing is sent before all three are there; a refusal shows the words of the door', { skip }, async () => {
  const x = await open(true, (b) => (b.action === 'priceGet' ? get({ ready: false, amounts: [{ text: '25k', price: null, currency: null }], products: [], text: 'Test choose.' }) : { ok: false, error: 'bad_price', message: 'Test bad price.' })); await x.profile(); assert.match(await x.txt('#w1cp'), /You wrote: 25k/); assert.equal(await x.page.evaluate(() => document.getElementById('w1cp-price').value + document.getElementById('w1cp-product').value + document.getElementById('w1cp-currency').value), '');
  await x.tap('[data-w1cp="save"]'); assert.equal(x.calls.length, 1); assert.match(await x.txt('#w1cp'), /Choose the product, the price and the currency first/); await x.page.selectOption('#w1cp-product', 'p2'); await x.page.fill('#w1cp-price', '1,5'); await x.page.selectOption('#w1cp-currency', 'EUR'); await x.tap('[data-w1cp="save"]'); assert.deepEqual(x.calls[1], { token: 'test-token', action: 'priceSave', phone: '100', productId: 'p2', price: '1.5', currency: 'EUR' }); assert.match(await x.txt('#w1cp'), /Test bad price\./); await x.page.close();
});
test('price: "No special price" is priceSkip; another customer opened meanwhile gets no card of the first', { skip }, async () => {
  const x = await open(true, (b) => (b.action === 'priceGet' ? get(b.phone === '100' ? READY : null) : { ok: true, message: 'Test fine.' })); await x.profile(); await x.tap('[data-w1cp="skip"]'); assert.deepEqual(x.calls[1], { token: 'test-token', action: 'priceSkip', phone: '100' }); await x.page.evaluate(async () => { openProfile('100'); await openProfile('200'); }); await x.page.waitForTimeout(400); assert.equal(await x.txt('#w1cp'), null); await x.page.close();
});
const C = (n, o) => Object.assign({ phone: String(100 + n), name: 'Test ' + n, messages: n, waitingSince: '2026-12-24T10:00:00Z', canAnswer: true, reason: null, message: null }, o || {});
const waits = (list, more) => (b) => (b.action === 'waitingList' ? Object.assign({ ok: true, customers: list, atOnce: 10, incomplete: false }, more) : b.action === 'waitingAnswer' ? { ok: true, started: 1, results: b.phones.map((p, i) => (i ? { phone: p, started: false, reason: 'not_waiting', message: 'Test somebody answered.' } : { phone: p, started: true })), message: 'Test about a minute.' } : { ok: true });
test('waiting: AI on for everybody shows the list and sends nothing by itself; one tap answers the ticked ones; each result is shown', { skip }, async () => {
  const x = await open(true, waits([C(1), C(2), C(3, { canAnswer: false, reason: 'too_old', message: 'Test too old.' })])); await x.allOn(); assert.match(await x.txt('#w1wl-list'), /Test 11 message, since[\s\S]*Test 22 messages, since[\s\S]*Test too old\./); assert.equal(x.calls.filter((c) => c.action === 'waitingAnswer').length, 0); assert.equal(await x.txt('#w1wl-go'), 'Let the AI answer (2)');
  await x.tap('#w1wl-go'); assert.deepEqual(x.calls.filter((c) => c.action === 'waitingAnswer'), [{ token: 'test-token', action: 'waitingAnswer', phones: ['101', '102'] }]); assert.match(await x.txt('#w1wl-list'), /The AI is answering\.[\s\S]*Test somebody answered\./); assert.equal(await x.txt('#w1wl-note'), 'Test about a minute.'); assert.equal(await x.page.evaluate(() => document.getElementById('w1wl-go').disabled), true); await x.tap('#w1wl-done'); assert.equal(await x.txt('#w1wl-overlay'), null); await x.page.close();
});
test('waiting: at most as many as the door allows; turning the AI off asks nothing', { skip }, async () => {
  const x = await open(true, waits([1, 2, 3, 4].map((n) => C(n)), { atOnce: 3 })); await x.page.evaluate(() => saveBotSetting('global_ai_active', 'false')); await x.page.waitForTimeout(300); assert.equal(x.calls.filter((c) => c.action === 'waitingList').length, 0); await x.allOn(); assert.match(await x.txt('#w1wl-go'), /\(3\)/); await x.page.evaluate(() => document.querySelectorAll('#w1wl-list input')[3].click()); assert.match(await x.txt('#w1wl-note'), /at most this many answers: 3/); assert.match(await x.txt('#w1wl-go'), /\(3\)/); await x.page.close();
});
test('waiting: AI on for one chat shows only that customer, and nothing when that one is not waiting', { skip }, async () => { const x = await open(true, waits([C(1), C(2)])); await x.page.evaluate(() => { W1_CH.fallback = true; return resumeAI('+102'); }); await x.page.waitForTimeout(400); const t = await x.txt('#w1wl-list'); assert.ok(/Test 2/.test(t) && !/Test 1/.test(t)); await x.tap('#w1wl-close'); await x.page.evaluate(() => resumeAI('999')); await x.page.waitForTimeout(400); assert.equal(await x.txt('#w1wl-overlay'), null); await x.page.close(); });
test('waiting: off or empty shows nothing; a read problem is said in the words of the door; a refused tap keeps the list', { skip }, async () => {
  for (const a of [{ ok: false, error: 'waiting_off', message: 'x' }, { ok: true, customers: [] }]) { const x = await open(true, (b) => (b.action === 'waitingList' ? a : { ok: true })); await x.allOn(); assert.equal(await x.txt('#w1wl-overlay'), null); await x.page.close(); }
  const r = await open(true, (b) => (b.action === 'waitingList' ? { ok: false, error: 'read_failed', message: 'Test read problem.' } : { ok: true })); await r.allOn(); assert.equal(await r.txt('#w1wl-note'), 'Test read problem.'); await r.page.close();
  const y = await open(true, (b) => (b.action === 'waitingAnswer' ? { ok: false, error: 'ai_not_ready', message: 'Test not ready.' } : waits([C(1)])(b))); await y.allOn(); await y.tap('#w1wl-go'); assert.equal(await y.txt('#w1wl-note'), 'Test not ready.'); assert.match(await y.txt('#w1wl-go'), /\(1\)/); await y.page.close();
});
test('price: digits of any alphabet and a comma decimal are understood; an unclear comma stays; a refusal keeps what was typed; no currency says what to do', { skip }, async () => {
  const x = await open(true, (b) => (b.action === 'priceGet' ? get({ ready: false, amounts: [], products: [], text: 'Test choose.' }) : { ok: false, error: 'bad_price', message: 'Test bad price.' }));
  assert.deepEqual(await x.page.evaluate(() => ['1,5', '\u0661\u0662\u066b\u0665', '\u06f1\u06f2', '\u0967\u0968', '1,500', ' 0.250 ', '1090'].map(w1CpNum)), ['1.5', '12.5', '12', '12', '1,500', '0.250', '1090']);
  await x.profile(); await x.page.selectOption('#w1cp-product', 'p2'); await x.page.fill('#w1cp-price', '1,500'); await x.page.selectOption('#w1cp-currency', 'EUR'); await x.tap('[data-w1cp="save"]'); assert.equal(x.calls.length, 1); assert.match(await x.txt('#w1cp'), /Which price do you mean\? *1500 EUR1\.5 EUR/); await x.page.fill('#w1cp-price', '1.255'); assert.equal(await x.page.locator('[data-w1cp="two-0"]').count(), 0); await x.tap('[data-w1cp="save"]'); assert.match(await x.txt('#w1cp'), /1255 EUR1\.255 EUR/); await x.page.selectOption('#w1cp-currency', { index: 0 }); assert.equal(await x.page.locator('[data-w1cp="two-0"]').count(), 0); await x.page.selectOption('#w1cp-currency', 'EUR'); await x.page.fill('#w1cp-price', '1,500'); await x.tap('[data-w1cp="save"]'); await x.tap('[data-w1cp="two-0"]'); assert.equal(x.calls[1].price, '1500'); assert.match(await x.txt('#w1cp'), /Test bad price/);
  assert.deepEqual(await x.page.evaluate(() => ['25.000', '1,500', '0.250', '12.5', '1.250.000', '1250'].map((v) => [w1CpTwo(v), w1CpNum(v)])), [[['25000', '25'], '25.000'], [['1500', '1.5'], '1,500'], [null, '0.250'], [null, '12.5'], [null, '1250000'], [null, '1250']]);
  assert.deepEqual(await x.page.evaluate(() => ['product', 'price', 'currency'].map((k) => document.getElementById('w1cp-' + k).value)), ['p2', '1,500', 'EUR']); await x.page.close();
  const y = await open(true, () => Object.assign(get({ ready: false, amounts: [], products: [], text: 'Test choose.' }), { currencies: [] })); await y.profile(); assert.match(await y.txt('#w1cp'), /Choose the currency you sell in first/); await y.page.close();
});
