// Run with:  node --test tests/not-sure.test.mjs
// Honest words when a save is not certain (switch W1_NS): not_confirmed and savedInChat: false. The server pages are faked; test data only.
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

const block = html.slice(html.indexOf('w1-not-sure:js:start'), html.indexOf('w1-not-sure:js:end'));
const GENERAL = 'I could not see this change in your saved data the way you asked for it, so I am not calling it done. It may be saved, fully or in part. Look at it before you do it again.';
const OURS = 'It is not certain that this was saved. It may be saved, fully or in part. Look at it before you do it again.';
const NO = { ok: false, error: 'not_confirmed', code: 'not_confirmed', message: GENERAL };
// answers: the last part of the address -> the answer of the page
async function open(answers, on = true) {
  const calls = []; const dialogs = []; const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } }); page.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
  await page.route('**/*', (route) => {
    const q = route.request(); const u = q.url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; const json = (s, x) => route.fulfill({ status: s, headers: h, contentType: 'application/json', body: JSON.stringify(x) });
    if (q.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h }); if (!u.includes('/webhook/')) return json(200, []); const name = u.split('/').pop(); const b = JSON.parse(q.postData() || '{}'); calls.push([name, b]); const a = answers[name]; const x = typeof a === 'function' ? a(b) : a; if (x === 'page') return route.fulfill({ status: 504, headers: h, contentType: 'text/html', body: '<html>Test</html>' }); return json(200, x || { ok: false, error: 'not_logged_in' });
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(300); await page.evaluate((f) => { SELLER_CHAT_ID = 'web_s1'; window.getValidAuthToken = async () => 'test-token'; W1_NS.flag = f; }, on); calls.length = 0; dialogs.length = 0; return { page, calls, dialogs, of: (n) => calls.filter((c) => c[0] === n) };
}
test('ASCII, five languages, no seller id, no table', () => { assert.match(html, /const W1_NS = \{ flag: (true|false),/); assert.ok(!/[^\x00-\x7f]/.test(block) && !/seller_id|chat_id=|innerHTML|SUPABASE|console\./.test(block)); assert.equal((block.match(/ unsure: '/g) || []).length, 5); });
test('the old assistant chat is gone from the page', () => { assert.ok(!/ahmadChat|AhmadChat|AHMAD_CHAT|sendAhmad|webhook\/business-chat'/.test(html)); });
test('every screen with its own words says "not certain" and never "Nothing was changed"', { skip }, async () => {
  const x = await open({ 'seller-ads': NO }); const got = await x.page.evaluate(async () => { await w1AcctCall('confirm', {}); const r = { ok: false, code: 'not_confirmed', error: 'not_confirmed' }; return [axErrorText(r), bkErrorText(r), w1AcctErrorText(r), w1LocErrorText(r), w1AcErrorText(r), w1AcgErrorText(r), W1_MR_TEXT.errors.not_confirmed, W1_MD_TEXT.errors.not_confirmed]; });
  assert.deepEqual(got, Array(8).fill(OURS)); await x.page.close();
  const y = await open({ 'seller-model-picker': (b) => (b.action === 'save' ? NO : { ok: true, models: [] }) }); assert.equal(await y.page.evaluate(async () => { w1MpDraw = () => {}; await w1MpSave('m'); return W1_MP.msg; }), OURS); await y.page.close();
  const z = await open({ 'seller-process-rules': NO }); assert.equal(await z.page.evaluate(() => { const f = Object.keys(window).find((k) => /^w1Mr(Call|Door)/.test(k)); return window[f]('add', {}).then(() => '', (e) => e.message); }), OURS); await z.page.close();
});
test('the words stand alone without "Could not save", in the language of the app; what the page adds is kept', { skip }, async () => {
  const x = await open({ 'seller-customers': NO, 'answer-inbox-question': { success: false, code: 'not_confirmed', error: 'Test: look at the card.' }, 'seller-calling-settings': { ok: false, error: 'not_confirmed', detail: 'Test choice.', message: 'Test choice.' } });
  await x.page.evaluate(async () => { try { await w1CuTry('saveName', {}); } catch (e) { alert('Could not save: ' + e.message); } alert('Another text'); const r = await (await fetch(ANSWER_INBOX_WEBHOOK_URL, { method: 'POST', body: '{}' })).json(); alert('Something went wrong: ' + r.error); const b = document.createElement('button'); await toggleCalling(b); currentLang = 'es'; try { await w1CuTry('saveName', {}); } catch (e) { alert('x: ' + e.message); } });
  assert.deepEqual(x.dialogs.slice(0, 4), [OURS, 'Another text', OURS + '\n\nTest: look at the card.', OURS + '\n\nTest choice.']); assert.match(x.dialogs[4], /^No es seguro/); assert.equal(x.of('seller-customers').filter((c) => c[1].action === 'saveName').length, 2); await x.page.close();
});
test('a sent message that is not in the chat: said once, stays until it is closed, the answer stays a success and nothing is sent again', { skip }, async () => {
  const x = await open({ 'seller-send-text': { success: true, waMessageId: 'm1', savedInChat: false, note: 'x' }, 'seller-send-media': [{ success: true, savedInChat: false }], 'seller-send-voice': { success: true, waMessageId: 'm2' } });
  const go = (n) => x.page.evaluate(async (k) => { const e = document.getElementById('w1ns-note'); if (e) e.remove(); const j = await (await fetch('https://sparklly.site/webhook/' + k, { method: 'POST', body: '{}' })).json(); const n = document.getElementById('w1ns-note'); return [(Array.isArray(j) ? j[0] : j).success, n ? n.firstChild.textContent : '']; }, n);
  const said = 'The message was sent, but it is not shown in your chat here. Do not send it again: the customer would get it twice.'; assert.deepEqual(await go('seller-send-text'), [true, said]); assert.deepEqual(await go('seller-send-media'), [true, said]); await x.page.click('#w1ns-note button'); assert.equal(await x.page.$('#w1ns-note'), null); assert.deepEqual(await go('seller-send-voice'), [true, '']); assert.equal(x.calls.length, 3); await x.page.close();
});
test('Undo is offered for a chat change that is not certain', { skip }, async () => {
  const x = await open({ 'seller-chats': Object.assign({ undoId: 'u-1' }, NO) }); const got = await x.page.evaluate(async () => { try { await w1ChTry('setFlag', {}); } catch (e) { w1ChNote(e.message, true); } return [document.getElementById('w1-ch-note-msg').textContent, W1_CH.undoId]; }); assert.deepEqual(got, [OURS, 'u-1']); await x.page.close();
});
test('calling: an unsure first switching on is not repeated by itself, also after a new start; another shop is not touched', { skip }, async () => {
  const x = await open({ 'seller-calling-settings': (b) => (b.action === 'get' ? { ok: true, connected: true, enabled: false, onboarded: true, choice: null } : Object.assign({ detail: 'x' }, NO)) }); const sets = () => x.of('seller-calling-settings').filter((c) => c[1].action === 'set').length;
  await x.page.evaluate(async () => { await refreshCallingStatus(); await refreshCallingStatus(); }); assert.equal(sets(), 1); assert.equal(await x.page.evaluate(() => localStorage.getItem('w1_calling_unsure')), 'web_s1'); await x.page.evaluate(async () => { SELLER_CHAT_ID = 'web_s2'; await refreshCallingStatus(); SELLER_CHAT_ID = 'web_s1'; await refreshCallingStatus(); }); assert.equal(sets(), 2); await x.page.close();
});
test('an inbox answer that was saved but not delivered shows the warning and never "Sent to this customer"', { skip }, async () => {
  const x = await open({ 'answer-inbox-question': { success: true, warning: 'Test warning.' } }); await x.page.evaluate(async () => { const r = await (await fetch(ANSWER_INBOX_WEBHOOK_URL, { method: 'POST', body: '{}' })).json(); if (r.warning) window.__w = r.warning; }); assert.equal(await x.page.evaluate(() => window.__w), 'Test warning.'); await x.page.close();
  const f = html.slice(html.indexOf('const answerToken = await w1InboxToken();')).slice(0, 1200); assert.match(f, /if \(W1_NS\.flag && data\.warning\) alert\(String\(data\.warning\)\.slice\(0, 500\)\);[^\n]*\n\s*else if \(finalScope/);
});
test('OFF: the answers and the words are as before', { skip }, async () => {
  const x = await open({ 'seller-customers': NO, 'seller-send-text': { success: true, savedInChat: false } }, false); const got = await x.page.evaluate(async () => { let m = ''; try { await w1CuTry('saveName', {}); } catch (e) { m = e.message; } await fetch('https://sparklly.site/webhook/seller-send-text', { method: 'POST', body: '{}' }); return [m, !!document.getElementById('w1ns-note'), w1AcctErrorText({ code: 'not_confirmed' }) === W1_ACCT_TEXT.failed]; }); assert.deepEqual(got, [GENERAL, false, true]); await x.page.close();
});
test('an order payment that is not certain: the order is read again and the box is empty, so a second tap adds nothing', { skip }, async () => {
  const x = await open({ 'seller-orders': NO }); await x.page.evaluate(async () => { window.__opened = 0; currentOrderId = 'o1'; refreshLoadedOrder = async () => {}; openOrderDetail = async () => { window.__opened++; }; const real = window.fetch; window.fetch = (u, o) => (/rest\/v1\/orders/.test(String(u)) ? Promise.resolve(new Response('[{"order_total":100,"amount_received":0,"payments":[]}]')) : real(u, o)); const old = document.getElementById('order-amount-received-input'); if (old) old.remove(); document.body.insertAdjacentHTML('beforeend', '<input id="order-amount-received-input" value="20"><button id="t-save">Save</button>'); const b = document.getElementById('t-save'); await saveAmountReceived(b); await saveAmountReceived(b); });
  assert.deepEqual(x.dialogs, [OURS, 'Enter the amount first.']); assert.equal(x.of('seller-orders').filter((c) => c[1].action === 'recordPayment').length, 1); assert.equal(await x.page.evaluate(() => window.__opened), 1); await x.page.close();
});
test('an adjustment that was saved but not delivered is never said as sent, on the card and in the message', { skip }, async () => {
  const x = await open({ 'answer-inbox-question': { success: true, warning: 'Test warning.' } }); const note = await x.page.evaluate(async () => { W1_IC.flag = false; let said = ''; agentSaveResolutions = async () => {}; agentCloseCard = async (q, a) => { said = a; }; closeInboxDetail = () => {}; loadInboxList = async () => {}; checkInboxDot = async () => {}; inboxCurrentQuestion = { id: 1, phone_number: '1', meta: {} }; agentScope = 'customer'; agentDraftReady = true; const put = (i, v) => { let e = document.getElementById(i); if (!e) { e = document.createElement('textarea'); e.id = i; document.body.appendChild(e); } if (e.type === 'checkbox') e.checked = true; else e.value = v; }; put('inbox-agent-adjust-text', 'Test rule'); put('inbox-agent-draft', 'Test message'); document.getElementById('inbox-agent-send').checked = true; await agentSaveAdjust(); return said; });
  assert.ok(x.dialogs.includes('Test warning.'), x.dialogs.join('|')); assert.ok(!/was sent to the customer/.test(x.dialogs.join('|'))); assert.match(note, /Message for the customer: Test message/); assert.ok(!/Sent to the customer/.test(note)); await x.page.close();
});
test('a first message that is not certain: its own words, and Send stays off', { skip }, async () => {
  const x = await open({ 'start-new-conversation': { success: false, code: 'not_confirmed', error: 'x' } }); const got = await x.page.evaluate(async () => { W1_NCL.flag = false; fetchDeliveryContext = async () => null; openNewConversationModal(); newConversationVerifiedNumber = '100200300'; await sendNewConversationTemplate(); return [document.getElementById('new-conversation-send-status').textContent, document.getElementById('new-conversation-send-btn').disabled]; }); assert.deepEqual(got, ['It is not certain that the message was sent. Look at the chat before you send it again.', true]); await x.page.close();
});
test('the bar of a new version waits until the note was closed', { skip }, async () => {
  const x = await open({}); const got = await x.page.evaluate(() => { W1_RL.touched = true; w1RlNew(false); const has = (i) => !!document.getElementById(i); const a = has('w1rl'); w1NsNote('Test'); const b = has('w1rl'); w1RlBar(); const c = has('w1rl'); document.querySelector('#w1ns-note button').click(); return [a, b, c, has('w1rl'), has('w1ns-note')]; }); assert.deepEqual(got, [true, false, false, true, false]); await x.page.close();
});
const SLOW = { ok: false, error: 'unconfirmed', message: 'Test too slow.' }; const UNKNOWN = { ok: false, error: 'save_failed', unknown: true, message: 'Test unknown.' }; const PARTIAL = { ok: false, error: 'partial', message: 'Test partial.' };
const LOST = { ok: false, error: 'unsure', message: 'No answer came back.' };
const payBox = async (x, id) => x.page.evaluate(async (open) => { window.__read = []; window.__opened = 0; currentOrderId = open; refreshLoadedOrder = async (i) => { window.__read.push(i); }; openOrderDetail = async () => { window.__opened++; }; const real = window.fetch; window.fetch = (u, o) => (/rest\/v1\/orders/.test(String(u)) ? Promise.resolve(new Response('[{"order_total":100,"amount_received":0,"payments":[]}]')) : real(u, o)); const old = document.getElementById('order-amount-received-input'); if (old) old.remove(); document.body.insertAdjacentHTML('beforeend', '<input id="order-amount-received-input" value="20"><button id="t-save">Save</button>'); }, id);
for (const [name, answer] of [['lost', LOST], ['unknown', UNKNOWN], ['too slow', SLOW], ['not readable', 'page']]) test('a payment, answer ' + name + ': handled the same way; an order closed meanwhile is still read again', { skip }, async () => {
  const x = await open({ 'seller-orders': answer }); await payBox(x, 'o1'); await x.page.evaluate(async () => { const b = document.getElementById('t-save'); await saveAmountReceived(b); await saveAmountReceived(b); });
  assert.equal(x.of('seller-orders').filter((c) => c[1].action === 'recordPayment').length, 1); assert.equal(x.dialogs[1], 'Enter the amount first.'); assert.ok(!/Nothing was changed/.test(x.dialogs[0]), x.dialogs[0]);
  const got = await x.page.evaluate(async () => { window.__read = []; window.__opened = 0; document.getElementById('order-amount-received-input').value = '7'; currentOrderId = 'o2'; await recordOrderPayment('o1', 'add', 5).catch(() => {}); return [window.__read, window.__opened, document.getElementById('order-amount-received-input').value]; }); assert.deepEqual(got, [['o1'], 0, '7']); await x.page.close();
});
test('No to "is this a payment?" is not an uncertain save: the amount stays', { skip }, async () => {
  const x = await open({ 'seller-orders': { ok: false, error: 'confirm_payment', message: 'Test question?', seen: { waiting: false, total: 100, amount: 20 } } }); await payBox(x, 'o1'); const got = await x.page.evaluate(async () => { w1SfAsk = async () => 'no'; W1_SF.told = null; await recordOrderPayment('o1', 'add', 20).catch(() => {}); return [window.__read, document.getElementById('order-amount-received-input').value]; }); assert.deepEqual(got, [[], '20']); await x.page.close();
});
const sell = (x, taps, edit) => x.page.evaluate(async ([n, id]) => {
  window.__asked = []; w1SfAsk = async (a) => { window.__asked.push(a); return window.__say; }; document.getElementById('oc-phone').value = '100200300'; currentEditingOrderId = id; currentPaymentMethod = 'cash'; confirmedAmountPaid = 0; currentOrderCart = [{ product_id: null, product_name: 'Test One', unit_price: 10, quantity: 1 }]; for (let i = 0; i < n; i++) await saveManualOrder(); return window.__asked;
}, [taps, edit || null]);
for (const [name, answer] of [['not certain', NO], ['lost', LOST], ['unknown', UNKNOWN], ['too slow', SLOW], ['partial', PARTIAL], ['not readable', 'page']]) test('a new sale, answer ' + name + ': a second tap asks first and sends nothing on Go back', { skip }, async () => {
  const x = await open({ 'seller-orders': answer }); const sent = () => x.of('seller-orders').filter((c) => c[1].action === 'saveOrder').length;
  await x.page.evaluate(() => { window.__say = ''; }); assert.deepEqual(await sell(x, 3), ['This sale may be saved already.', 'This sale may be saved already.']); assert.equal(sent(), 1);
  await x.page.evaluate(() => { window.__say = 'again'; }); await x.page.evaluate(() => saveManualOrder()); assert.equal(sent(), 2);
  await x.page.evaluate(async () => { window.__say = ''; await openOrderCreateForm(); }); assert.deepEqual(await sell(x, 1), []); assert.equal(sent(), 3);   // another sale is not asked about
  await x.page.evaluate(() => openOrderCreateForm()); assert.deepEqual(await sell(x, 2, 'o9'), []); assert.equal(sent(), 5); await x.page.close();
});
test('a new sale that was clearly refused can be saved again without a question', { skip }, async () => {
  const x = await open({ 'seller-orders': { ok: false, error: 'bad_input', message: 'Test refusal' } }); assert.deepEqual(await sell(x, 2), []); assert.equal(x.of('seller-orders').filter((c) => c[1].action === 'saveOrder').length, 2); await x.page.close();
});
test('Update was tapped while something was being sent: a note that comes then stops the reload', { skip }, async () => {
  const x = await open({}); const got = await x.page.evaluate(async () => { let n = 0; w1RlReload = () => { n++; }; W1_RL.touched = true; W1_RL.lookMs = 20; W1_RL.quietMs = 60; w1RlNew(false); W1_RL.writes = 1; document.querySelector('[data-w1rl="now"]').click(); await new Promise((r) => setTimeout(r, 100)); w1NsNote('Test'); W1_RL.writes = 0; await new Promise((r) => setTimeout(r, 400)); const a = n; document.querySelector('#w1ns-note button').click(); document.querySelector('[data-w1rl="now"]').click(); await new Promise((r) => setTimeout(r, 400)); return [a, n]; }); assert.deepEqual(got, [0, 1]); await x.page.close();
});
test('an order that is being changed right now: own short words in the language of the app, no "Could not save", and the seller can try again', { skip }, async () => {
  let error = 'order_busy'; const x = await open({ 'seller-orders': () => ({ ok: false, error, message: 'Test words of the door.' }) }); await payBox(x, 'o1');
  const save = () => x.page.evaluate(() => saveAmountReceived(document.getElementById('t-save'))); await save(); error = 'lock_failed'; await save(); await x.page.evaluate(() => { currentLang = 'es'; }); error = 'order_busy'; await save();
  assert.deepEqual(x.dialogs, ['This order is being changed right now. Nothing was saved. Wait a minute, look at the order again, then try again.', 'We could not check if this order is being changed right now. Nothing was saved. Try again in a moment.', 'Este pedido se est\u00e1 cambiando ahora mismo. No se guard\u00f3 nada. Espera un minuto, mira el pedido otra vez e int\u00e9ntalo de nuevo.']);
  assert.equal(await x.page.evaluate(() => document.getElementById('order-amount-received-input').value), '20'); await x.page.evaluate(() => { currentLang = 'en'; window.__say = ''; }); const sent = () => x.of('seller-orders').filter((c) => c[1].action === 'saveOrder').length;
  assert.deepEqual(await sell(x, 3, 'o1'), ['This order may be different now.', 'This order may be different now.']); assert.equal(sent(), 1);   // the old products are never sent again
  const loaded = await x.page.evaluate(async () => { const got = []; openEditOrder = async (id) => { got.push(id); W1_NS.stale = ''; }; window.__say = 'load'; await saveManualOrder(); return got; }); assert.deepEqual(loaded, ['o1']); assert.equal(sent(), 1); error = 'lock_failed'; await x.page.evaluate(() => { currentEditingOrderId = null; W1_NS.stale = ''; }); assert.deepEqual(await sell(x, 2, 'o1'), []); assert.equal(sent(), 3); await x.page.close();
});
test('an Undo that met a running change keeps its button for a second try; another refusal does not', { skip }, async () => {
  let error = 'order_busy'; const x = await open({ 'seller-orders': (b) => (b.action === 'undo' && error ? { ok: false, error, message: 'x' } : { ok: true, count: 1 }) }); const state = () => x.page.evaluate(async () => { await w1OrUndo(); return [W1_OR.undoId, document.getElementById('w1-or-undo-btn').style.display, document.getElementById('w1-or-note-msg').textContent]; });
  await x.page.evaluate(() => { loadOrders = async () => {}; checkOrdersBox = async () => {}; w1OrOffer('setStatus', { undoId: 'u1' }); }); const a = await state(); assert.deepEqual(a.slice(0, 2), ['u1', '']); assert.match(a[2], /being changed right now/); error = ''; assert.deepEqual((await state()).slice(0, 2), ['', 'none']); assert.equal(x.of('seller-orders').filter((c) => c[1].action === 'undo').length, 2);
  error = 'changed'; await x.page.evaluate(() => w1OrOffer('setStatus', { undoId: 'u2' })); assert.deepEqual((await state()).slice(0, 2), ['', 'none']); await x.page.close();
});
test('Edit order sends what the form was opened with; another order by now is not saved over and is loaded again', { skip }, async () => {
  let answer = { ok: false, error: 'changed', changedSince: true, message: 'Test words of the door.' }; const x = await open({ 'seller-orders': () => answer }); const saves = () => x.of('seller-orders').filter((c) => c[1].action === 'saveOrder').map((c) => c[1].seen);
  const load = (order, items) => x.page.evaluate(async ([o, i]) => { window.__asked = []; window.__say = ''; w1SfAsk = async (a) => { window.__asked.push(a); return window.__say; }; openOrdersPanel = async () => {}; if (!window.__real) window.__real = window.fetch; window.fetch = (u, q) => (/rest\/v1\/orders\?id/.test(String(u)) ? Promise.resolve(new Response(JSON.stringify([o]))) : /rest\/v1\/order_items/.test(String(u)) ? Promise.resolve(new Response(JSON.stringify(i))) : window.__real(u, q)); await openEditOrder('o1'); }, [order, items]);
  const o = { id: 'o1', phone: '100200300', order_total: 20, order_status: 'PENDING', payment_method: 'Cash', amount_received: 5, product_name: 'Test One', quantity: 2, shipping_cost: 3, discount_type: 'percent', discount_value: 10, discount_amount: 2, delivery_address: 'Test street' };
  const read = { order_total: 20, order_status: 'PENDING', amount_received: 5, shipping_cost: 3, discount_type: 'percent', discount_value: 10, discount_amount: 2, delivery_address: 'Test street', phone: '100200300', payment_method: 'Cash' };
  await load(o, [{ product_id: null, product_name: 'Test One', unit_price: 10, quantity: 2, line_total: 20 }]); await x.page.evaluate(async () => { currentOrderCart[0].quantity = 5; document.getElementById('oc-delivery_address').value = 'Typed'; document.getElementById('oc-shipping-cost').value = '9'; await saveManualOrder(); await saveManualOrder(); });
  assert.deepEqual(saves(), [{ ...read, lines: [{ product_name: 'Test One', quantity: 2 }] }]); assert.deepEqual(x.dialogs, ['This order was changed after you opened it here. Nothing of yours was saved. Load the order again.']); assert.deepEqual(await x.page.evaluate(() => window.__asked), ['This order may be different now.']);
  answer = { ok: false, error: 'bad_input', message: 'x' }; await load({ ...o, order_total: null, discount_type: null, delivery_address: undefined }, []); await x.page.evaluate(() => saveManualOrder()); const { delivery_address, ...rest } = read; assert.equal(delivery_address, 'Test street'); assert.deepEqual(saves()[1], { ...rest, order_total: null, discount_type: null, lines: [] });   // an older order without lines
  await load(o, { message: 'Test: could not be read' }); await x.page.evaluate(() => saveManualOrder()); assert.equal(saves()[2], undefined);   // lines that were not read are never sent as "no lines"
  await x.page.evaluate(() => openOrderCreateForm()); await sell(x, 1); assert.equal(saves()[3], undefined);
  answer = { ok: true, unchanged: true }; const n = x.dialogs.length; await load(o, []); assert.equal(await x.page.evaluate(async () => { let opened = ''; openOrderDetail = async (id) => { opened = id; }; loadOrders = async () => {}; await saveManualOrder(); return opened; }), 'o1'); assert.equal(x.dialogs.length, n); await x.page.close();   // the same save once more: shown as saved
});
test('Edit order: a first save without an answer, then "changed": never said that nothing was saved', { skip }, async () => {
  let answer = LOST; const x = await open({ 'seller-orders': () => answer }); await x.page.evaluate(() => openOrderCreateForm()); assert.deepEqual(await sell(x, 1, 'o1'), []); answer = { ok: false, error: 'changed', changedSince: true, message: 'x' }; await sell(x, 1, 'o1');
  assert.match(x.dialogs[1], /That may be your own first save/); assert.ok(!/Nothing of yours/.test(x.dialogs[1])); await x.page.evaluate(async () => { w1SfAsk = async (a, b) => { window.__help = b; return ''; }; await saveManualOrder(); }); assert.match(await x.page.evaluate(() => window.__help), /That may be your own first save/);
  await x.page.evaluate(() => openOrderCreateForm()); await sell(x, 1, 'o2'); assert.match(x.dialogs[2], /Nothing of yours was saved/); await x.page.close();
});
