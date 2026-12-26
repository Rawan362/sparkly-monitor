// Run with:  node --test tests/order-waiting.test.mjs
// "Ask me first": order changes that wait for the seller, behind switch W1_OCW (OFF). The server page is faked; test data only.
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

const W = { orderId: 'o1', changeId: 'c-1', seen: 'seen-1', askedAt: '2026-01-01T10:00:00Z', cancel: false, before: '2 x Test One', wanted: '1 x Test One, 1 x Test Two', total: 20.5, newTotal: 31, shipping: 5, currency: 'USD', answering: false };
// a(body, n): the answer of the page (an object, a number = HTTP status, 'lost'); null = the normal one.
async function open(on, a, list) {
  const calls = []; const dialogs = []; const st = { list: list || [W] }; const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } }); page.on('dialog', (d) => { dialogs.push(d.message()); st.dismiss ? d.dismiss() : d.accept(); });
  await page.route('**/*', async (route) => {
    const q = route.request(); const u = q.url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; const json = (s, x) => route.fulfill({ status: s, headers: h, contentType: 'application/json', body: JSON.stringify(x) });
    if (q.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h }); if (/rest\/v1\/orders\?/.test(u)) return json(200, [{ id: 'o1', phone: '100', product_name: 'Test One', order_total: 20.5, order_status: 'PENDING', created_at: '2026-01-01T00:00:00Z' }]); if (!u.endsWith('/webhook/seller-order-changes')) return json(200, []);
    const b = JSON.parse(q.postData() || '{}'); if (!b.action) return json(200, { ok: false, error: 'not_logged_in' }); calls.push(b); if (st.wait) await new Promise((ok) => setTimeout(ok, st.wait)); const x = a ? a(b, calls.length, st) : null; if (x === 'lost') return route.abort('connectionreset'); if (typeof x === 'number') return json(x, {}); if (x) return json(200, x);
    if (b.action === 'waiting') return json(200, { ok: true, count: st.list.length, waiting: st.list }); st.list = []; return json(200, { ok: true, done: true, outcome: 'done', cancelled: b.changeId === 'c-9', customerTold: true, amounts: { currency: 'USD', old_total: 20.5, new_total: 31, shipping: 5, paid: null }, message: 'x' });
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(400);
  await page.evaluate((f) => { SELLER_CHAT_ID = 'web_s1'; window.getValidAuthToken = async () => 'test-token'; document.getElementById('app').style.display = 'flex'; const l = document.getElementById('landing'); if (l) l.remove(); W1_OCW.flag = f; const p = document.getElementById('orders-box-tab-content'); p.style.display = 'block'; for (let e = p.parentElement; e; e = e.parentElement) if (getComputedStyle(e).display === 'none') e.style.display = 'block'; }, on);
  const calm = async () => { for (let n = 0, i = 0; n < 3 && i < 100; i++) { await page.waitForTimeout(40); n = await page.evaluate(() => !W1_OCW.busy) ? n + 1 : 0; } }; const box = async () => { await page.evaluate(() => loadOrdersBox()); await page.waitForTimeout(150); await calm(); };
  const txt = () => page.evaluate(() => (document.getElementById('w1ocw') || { textContent: '' }).textContent); const tap = async (n) => { await page.evaluate((k) => document.querySelector('[data-w1ocw="' + k + '"]').click(), n); await page.waitForTimeout(100); }; return { page, calls, dialogs, st, box, txt, tap, calm };
}
const answers = (x) => x.calls.filter((c) => c.action === 'answer');
test('switch OFF, ASCII, no seller id, nothing hardcoded', () => {
  assert.match(html, /const W1_OCW = \{ flag: false,/); const js = html.slice(html.indexOf('w1-order-waiting:js:start'), html.indexOf('w1-order-waiting:js:end')); assert.ok(!/[^\x00-\x7f]/.test(js) && !/seller_id|chat_id|innerHTML|localStorage|console\.|USD|IQD/.test(js));
});
test('OFF: the page is never asked and nothing is shown', { skip }, async () => { const x = await open(false); await x.box(); assert.equal(x.calls.length, 0); assert.equal(await x.txt(), ''); await x.page.close(); });
test('ON: the card shows before, wanted, total and shipping; Yes is sent once, also with a double tap; the message of the page is shown', { skip }, async () => {
  const x = await open(true); await x.box(); const t = await x.txt(); for (const w of ['A customer wants to change an order', 'Now: 2 x Test One', 'The customer wants: 1 x Test One, 1 x Test Two', 'Total now: 20.50 USD', 'Total after the change: 31.00 USD', 'Shipping now: 5.00 USD']) assert.ok(t.includes(w), w);
  await x.page.evaluate(() => { const b = document.querySelector('[data-w1ocw="yes"]'); b.click(); b.click(); }); await x.page.waitForTimeout(300); await x.calm(); assert.deepEqual(answers(x), [{ token: 'test-token', action: 'answer', orderId: 'o1', changeId: 'c-1', seen: 'seen-1', yes: true, newTotal: 31 }]); assert.equal(await x.txt(), 'The order is changed. New total: 31.00 USD. The customer was told.\u2715'); assert.equal(x.dialogs.length, 0);
  await x.tap('close'); assert.equal(await x.txt(), ''); await x.page.close();
});
test('ON: No is sent as no; a wish to cancel asks once more before Yes', { skip }, async () => {
  const x = await open(true, (b) => (b.action === 'answer' ? { ok: true, outcome: 'declined', customerTold: false, message: 'x' } : null)); await x.box(); await x.tap('no'); await x.calm(); assert.equal(answers(x)[0].yes, false); assert.match(await x.txt(), /The order stays as it was\. The customer could not be told/); await x.page.close();
  const y = await open(true, null, [Object.assign({}, W, { cancel: true, wanted: 'x' })]); await y.box(); assert.match(await y.txt(), /wants to cancel an order.*Cancel the whole order/); y.st.dismiss = true; await y.tap('yes'); await y.calm(); assert.equal(answers(y).length, 0); y.st.dismiss = false; await y.tap('yes'); await y.calm(); assert.equal(answers(y).length, 1); assert.equal(y.dialogs.length, 2); await y.page.close();
});
test('ON: the shipping price is asked with the two prices, then the same answer goes again with the choice', { skip }, async () => {
  const x = await open(true, (b) => (b.action === 'answer' && !b.shipping ? { ok: false, error: 'needs_shipping', message: 'Test: which price?', choices: [{ shipping: 'keep', amount: 5, currency: 'USD' }, { shipping: 'rule', amount: null, currency: 'USD' }] } : null)); await x.box(); await x.tap('yes'); await x.calm(); assert.match(await x.txt(), /Which price is right for the changed order\?Keep the price of this order: 5\.00 USDUse your shipping rule: not set yet/);
  await x.tap('ship-rule'); await x.calm(); assert.deepEqual(answers(x).map((a) => [a.changeId, a.yes, a.shipping]), [['c-1', true, undefined], ['c-1', true, 'rule']]); assert.match(await x.txt(), /The order is changed/); await x.page.close();
});
test('ON: not done, answered already, still saving, no answer: the words of the page or plain words, never "done"; the list is read again', { skip }, async () => {
  for (const [a, want] of [[{ ok: false, error: 'not_done', message: 'First.\nTest reason.', checkParcel: true }, /^Compare the order and the parcel before the driver picks it up\.The change was not made\. Your answer is kept, so you can try again\.\nTest reason\./], [{ ok: false, error: 'not_waiting', message: 'x' }, /not waiting any more/], [{ ok: false, error: 'still_working', message: 'x' }, /still being saved/], ['lost', /do not know yet if your answer was saved/], [502, /do not know yet/], [{ ok: true, done: false, outcome: 'too_late', customerTold: true, message: 'x' }, /already on its way.*The customer was told/]]) {
    const x = await open(true, (b) => (b.action === 'answer' ? a : null)); await x.box(); await x.tap('yes'); await x.page.waitForTimeout(200); await x.calm(); assert.match(await x.txt(), want); assert.ok(!/is changed|is cancelled/.test(await x.txt())); assert.equal(answers(x).length, 1); assert.equal(x.calls.at(-1).action, 'waiting'); await x.page.close();
  }
});
test('ON: a change that is being saved has no Yes or No; off for this shop shows nothing and is not asked again at once; a failed read is said', { skip }, async () => {
  const x = await open(true, null, [Object.assign({}, W, { answering: true, total: null, newTotal: null, shipping: null, currency: '' })]); await x.box(); assert.match(await x.txt(), /Total after the change: not known yet/); assert.match(await x.txt(), /is being saved/); assert.match(await x.txt(), /Total now: not set yet/); assert.equal(await x.page.locator('[data-w1ocw="yes"]').count(), 0); await x.page.close();
  const y = await open(true, () => ({ ok: false, error: 'not_available', message: 'x' })); await y.box(); await y.box(); assert.equal(await y.txt(), ''); assert.equal(y.calls.length, 1); await y.page.close();
  const z = await open(true, () => ({ ok: false, error: 'read_failed', message: 'x' })); await z.box(); await z.box(); assert.match(await z.txt(), /could not be loaded/); assert.equal((await z.txt()).match(/could not be loaded/g).length, 1); await z.page.close();
});
test('ON: another shop signs in while an answer is on its way: nothing of the first shop is shown', { skip }, async () => {
  const x = await open(true); await x.box(); x.st.wait = 500; await x.tap('yes'); await x.page.evaluate(() => { SELLER_CHAT_ID = 'web_s2'; }); x.st.list = []; await x.box(); await x.page.waitForTimeout(900); assert.equal(await x.txt(), ''); await x.page.close();
});
test('ON: a cancelled order with money already paid is said; an answer without known fields shows the words of the page', { skip }, async () => {
  const x = await open(true, (b) => (b.action === 'answer' ? { ok: true, done: true, outcome: 'done', cancelled: true, customerTold: true, amounts: { currency: 'IQD', old_total: 30000, new_total: 0, paid: 10000 } } : null), [Object.assign({}, W, { cancel: true, newTotal: 0 })]); await x.box(); assert.ok(!/after the change/.test(await x.txt())); await x.tap('yes'); await x.calm(); assert.match(await x.txt(), /^The order is cancelled\. The customer was told\. The customer already paid 10,000 IQD\./); await x.page.close();
  const y = await open(true, (b) => (b.action === 'answer' ? { ok: true, done: false, outcome: 'new_kind', message: 'Test words.' } : null)); await y.box(); await y.tap('yes'); await y.calm(); assert.match(await y.txt(), /Test words/); await y.page.close();
});
test('ON: the words follow the language of the app', { skip }, async () => {
  const x = await open(true); for (const [l, w] of [['ar', /[\u0600-\u06ff]/], ['es', /Un cliente quiere cambiar/], ['fr', /Un client veut modifier/], ['tr', /Bir m\u00fc\u015fteri/], ['xx', /A customer wants/]]) { await x.page.evaluate((v) => { currentLang = v; w1OcwDraw(); }, l).catch(() => {}); if (l !== 'xx') { await x.box().catch(() => {}); assert.match(await x.txt(), w); } } await x.page.close();
});
test('ON: a tap on a notice that names an order opens the waiting card, or the order when nothing waits; other notices and OFF as before', { skip }, async () => {
  const x = await open(true); const r = await x.page.evaluate(async () => { const out = [w1NoticeTap({ id: 7, type: 'system_alert', order_id: 'o1' }), w1NoticeTap({ id: 7, type: 'system_alert' }), w1NoticeTap({ id: 7, type: 'invoice_shipping', order_id: 'o1' }), w1NoticeTap({ id: 7, type: 'customer_needs_you', order_id: 'o1' })]; W1_OCW.flag = false; out.push(w1NoticeTap({ id: 7, type: 'system_alert', order_id: 'o1' })); W1_OCW.flag = true; return out; }); assert.deepEqual(r, ["w1OcwNotice(7, 'o1')", '', '', 'w1OpenChatsFromNotice(7)', '']);
  const at = () => x.page.evaluate(() => [getComputedStyle(document.getElementById('orders-box-tab-content')).display !== 'none', currentOrderId, !!document.querySelector('#w1ocw [data-w1ocw-order="o1"]')]); await x.page.evaluate(() => w1OcwNotice(7, 'o1')); await x.calm(); assert.deepEqual(await at(), [true, null, true]);
  x.st.list = []; await x.page.evaluate(() => w1OcwNotice(7, 'o1')); await x.page.waitForTimeout(200); assert.deepEqual((await at()).slice(0, 2), [false, 'o1']); await x.page.close();
});
test('ON: "Mark shipped" takes away the card of the order, not the waiting card; a device without a login sees no note and nothing is asked', { skip }, async () => {
  const x = await open(true); await x.box(); const n = await x.page.evaluate(async () => { window.w1OrRun = w1OrRun = async () => ({ ok: true, json: async () => [{}] }); const q = () => [document.querySelectorAll('#w1ocw .w1ocw-card').length, document.querySelectorAll('#orders-box-list [data-order-id="o1"]').length]; const a = q(); await markBoxOrderShipped('o1', null, false); return [a, q()]; }); assert.deepEqual(n[0], [1, 1]); assert.equal(n[1][1], 0); assert.equal(n[1][0], 1); await x.page.close();
  const y = await open(true); await y.page.evaluate(() => { window.getValidAuthToken = getValidAuthToken = async () => null; }); await y.box(); assert.equal(await y.txt(), ''); assert.equal(y.calls.length, 0); await y.page.close();
});
test('ON: the word of the card goes back with every answer; what is not sure is never said as done, and the list is read again', { skip }, async () => {
  for (const [error, tap, want] of [['maybe_saved', 'yes', /not clear if the change was saved\. The customer heard nothing/], ['already_saved', 'no', /earlier Yes already changed this order/]]) { const x = await open(true, (b) => (b.action === 'answer' ? { ok: false, error, message: 'x' } : null)); await x.box(); await x.tap(tap); await x.calm(); assert.equal(answers(x)[0].seen, 'seen-1'); assert.match(await x.txt(), want); assert.ok(!/order is changed\./.test(await x.txt())); assert.equal(await x.page.locator('[data-w1ocw="no"]').count(), error === 'already_saved' ? 0 : 1); assert.equal(await x.page.locator('[data-w1ocw="yes"]').count(), 1); assert.equal(x.calls.at(-1).action, 'waiting'); await x.page.close(); }
});
test('ON: the prices the page already knows stand on the card with their totals; a price chosen before is named and Yes uses it; a Yes that was cut off is said', { skip }, async () => {
  const choices = [{ shipping: 'keep', amount: 5, currency: 'USD', newTotal: 16 }, { shipping: 'rule', amount: 7, currency: 'USD', newTotal: 18 }]; const x = await open(true, null, [Object.assign({}, W, { choices, shippingChosen: null })]); await x.box(); const t = await x.txt(); assert.match(t, /Keep the price of this order: 5\.00 USD \(total 16\.00 USD\)/); assert.match(t, /Use your shipping rule: 7\.00 USD \(total 18\.00 USD\)/); assert.equal(await x.page.locator('[data-w1ocw="yes"]').count(), 0); await x.tap('ship-rule'); await x.calm(); assert.deepEqual([answers(x)[0].seen, answers(x)[0].shipping], ['seen-1', 'rule']); await x.page.close();
  const y = await open(true, null, [Object.assign({}, W, { choices, shippingChosen: 'keep', newTotal: 16, maybeSaved: true })]); await y.box(); assert.match(await y.txt(), /Total after the change: 16\.00 USD[\s\S]*Shipping price you chose: 5\.00 USD[\s\S]*earlier Yes to this change was cut off/); await y.tap('yes'); await y.calm(); assert.equal(answers(y)[0].shipping, undefined); assert.equal(answers(y)[0].yes, true); await y.page.close();
});
test('ON: a price asked for an older state of the order is never offered for the new one; a chosen price without an amount is named; the other price can still be picked; finishing asks no price', { skip }, async () => {
  const choices = [{ shipping: 'keep', amount: 5, currency: 'USD', newTotal: 15 }, { shipping: 'rule', amount: 7, currency: 'USD', newTotal: 17 }];
  const x = await open(true, (b) => (b.action === 'answer' ? { ok: false, error: 'needs_shipping', message: 'x', choices } : null)); await x.box(); await x.tap('yes'); await x.calm(); assert.match(await x.txt(), /total 15\.00/); x.st.list = [Object.assign({}, W, { seen: 'seen-2', total: 90, shipping: 6 })]; await x.page.evaluate(() => w1OcwLoad(true)); await x.calm(); assert.ok(!/total 15\.00/.test(await x.txt())); assert.equal(await x.page.locator('[data-w1ocw="ship-keep"]').count(), 0); assert.equal(await x.page.locator('[data-w1ocw="yes"]').count(), 1); await x.page.close();
  for (const c of [[], [choices[0], { shipping: 'rule', amount: null, currency: 'USD', newTotal: null }]]) { const y = await open(true, null, [Object.assign({}, W, { shippingChosen: 'rule', choices: c, newTotal: null })]); await y.box(); assert.match(await y.txt(), /Shipping price you chose: Use your shipping rule/); await y.page.close(); }
  const z = await open(true, null, [Object.assign({}, W, { shippingChosen: 'keep', choices })]); await z.box(); assert.equal(await z.page.locator('[data-w1ocw="yes"]').count(), 1); await z.tap('ship-rule'); await z.calm(); assert.equal(answers(z)[0].shipping, 'rule'); await z.page.close();
  const v = await open(true, null, [Object.assign({}, W, { maybeSaved: true, shippingChosen: null, choices })]); await v.box(); assert.equal(await v.page.locator('[data-w1ocw="yes"]').count(), 1); assert.equal(await v.page.locator('[data-w1ocw^="ship-"]').count(), 0); await v.page.close();
});
test('ON: a Yes takes back the total that stood on the card, a No does not; other_total, edited_since and another answer have their own words', { skip }, async () => {
  const choices = [{ shipping: 'keep', amount: 5, currency: 'USD', newTotal: 15 }, { shipping: 'rule', amount: null, currency: 'USD', newTotal: null }];
  const go = async (w, name, a) => { const x = await open(true, a || null, [Object.assign({}, W, w)]); await x.box(); await x.tap(name); await x.calm(); const r = [answers(x)[0], await x.txt(), x.calls.filter((c) => c.action === 'waiting').length]; await x.page.close(); return r; };
  assert.equal((await go({}, 'yes'))[0].newTotal, 31); assert.equal((await go({ newTotal: null }, 'yes'))[0].newTotal, null); assert.equal((await go({ choices }, 'ship-keep'))[0].newTotal, 15); assert.equal((await go({ choices }, 'ship-rule'))[0].newTotal, null); assert.ok(!('newTotal' in (await go({}, 'no'))[0]));
  const o = await go({}, 'yes', (b) => (b.action === 'answer' ? { ok: false, error: 'other_total', newTotal: 33, message: 'x' } : null)); assert.match(o[1], /nothing was saved.*Total of now: 33\.00 USD/); assert.equal(o[2], 2);
  const e = await go({}, 'yes', (b, n, st) => { if (b.action !== 'answer') return null; st.list = []; return { ok: false, error: 'edited_since', order: { lines: '3 x Test $& One', total: 40 }, message: 'x' }; }); assert.match(e[1], /Please write to them yourself\. The order now: 3 x Test \$& One\. Total: 40\.00 USD/);
  const f = await go({}, 'yes', (b, n, st) => { if (b.action !== 'answer') return null; st.list = []; return { ok: true, done: true, outcome: 'done', otherAnswer: true, message: 'x' }; }); assert.match(f[1], /Another answer is finishing this/); assert.ok(!/could not be told/.test(f[1]));
});
test('ON: opening the orders again within seconds does not ask the page again; "Look again", and an answer do; a failed reading waits ten seconds', { skip }, async () => {
  const x = await open(true); const n = () => x.calls.filter((c) => c.action === 'waiting').length; await x.box(); await x.box(); assert.equal(n(), 1); await x.page.evaluate(() => w1OcwLoad(true)); assert.equal(n(), 2); await x.page.evaluate(() => { W1_OCW.readAt = 0; }); await x.box(); assert.equal(n(), 3); await x.tap('yes'); await x.calm(); await x.page.waitForTimeout(150); assert.equal(n(), 4); await x.page.close();
  const y = await open(true, (b) => (b.action === 'waiting' ? { ok: false, error: 'failed' } : null)); await y.box(); await y.box(); assert.equal(y.calls.length, 1); await y.page.evaluate(() => { W1_OCW.readAt -= 10001; }); await y.box(); assert.equal(y.calls.length, 2); await y.page.close();
});
