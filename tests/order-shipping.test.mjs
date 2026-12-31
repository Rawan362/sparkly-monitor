// Run with:  node --test tests/order-shipping.test.mjs
// Order shipping window, behind switch W1_OS (OFF). The three shipping doors are faked; test data only.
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

const PDF = Buffer.from('%PDF-1.4 test').toString('base64'); const C1 = 'c-1'; const C2 = 'c-2';
const ORDERS = [{ orderId: 'T-1', status: 'waiting', label: { state: 'none' } },
  { orderId: 'T-2', status: 'problem', trackingNumber: 'TN2', connectionId: C1, cod: { amount: '10.500', currency: 'KWD' }, problem: { code: 'refused', reason: 'Test reason', actions: [] }, carrierMoney: { fee: '2', cash: '10.500', currency: 'KWD', final: false, notes: ['Test fee note.'] } },
  { orderId: 'T-3', status: 'sent', trackingNumber: 'TN3', connectionId: C2 }];
const HELP = (fixes, over) => Object.assign({ ok: true, trackingNumber: 'TN2', status: { code: 'refused', text: 'Test status.' }, problem: { code: 'refused', text: 'Test problem.', reason: 'Test reason' }, fixes, notes: ['Test note.'], contact: { known: true, message: 'TN2', text: 'Test contact.', ways: [{ kind: 'whatsapp', value: '+100', href: 'https://wa.me/100?text=TN2' }, { kind: 'url', value: 'bad', href: 'javascript:alert(1)' }] } }, over);
const FIX = { date: { id: 'reschedule', text: 'New date.', door: 'shipping-actions', body: { op: 'prepare', action: 'reschedule', connectionId: C1, trackingNumber: 'TN2' }, asks: ['date'] }, back: { id: 'mark_returned', text: 'Mark returned.', door: 'shipping/carrier-api', body: { action: 'markReturnedPrepare', connectionId: C1, trackingNumber: 'TN2' }, asks: [] },
  edit: { id: 'edit', text: 'Edit order.', door: 'shipping/carrier-api', body: { action: 'editPrepare', connectionId: C1, carrierId: 'TN2' }, asks: ['changes'] }, evil: { id: 'evil', text: 'Evil.', door: 'seller-orders', body: { action: 'x' }, asks: [] } };
async function open(flag, more) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } }); const calls = [];
  await page.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(base) || u.startsWith('blob:')) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    const m = u.match(/webhook\/(shipping-(?:order-flow|carrier-api|actions))$/); if (m) { const b = JSON.parse(route.request().postData()); calls.push([m[1], b]); let a = more ? more(b, m[1]) : null; if (a === 'lost') return route.abort('connectionreset'); if (!a && m[1] === 'shipping-order-flow') a = { ok: true, count: 3, counts: { waiting: 1, sent: 1, on_the_way: 0, delivered: 0, problem: 1 }, truncated: false, orders: b.filter === 'all' ? ORDERS : ORDERS.filter((o) => o.status === b.filter) }; return route.fulfill({ status: a ? 200 : 404, contentType: 'application/json', headers: h, body: JSON.stringify(a || {}) }); }
    return route.fulfill({ status: u.includes('/webhook/') ? 404 : 200, contentType: 'application/json', headers: h, body: '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(600);
  await page.evaluate((f) => { getValidAuthToken = async function () { return 'test-token'; }; W1_OS.flag = f; w1OsOpen(); }, flag); await page.waitForTimeout(400);
  const tap = async (n, i) => { await page.evaluate(([k, x]) => document.querySelectorAll('[data-w1os="' + k + '"]')[x || 0].click(), [n, i]); await page.waitForTimeout(300); };
  const txt = (s) => page.evaluate((q) => { const e = document.querySelector(q); return e ? e.textContent : null; }, s); const has = (n) => page.evaluate((k) => document.querySelectorAll('[data-w1os="' + k + '"]').length, n); return { page, calls, tap, txt, has };
}
test('switch OFF, ASCII, one door address, no currency or shipping company named', () => {
  assert.match(html, /const W1_OS = \{ flag: false,/); const js = html.slice(html.indexOf('w1-order-shipping:js:start'), html.indexOf('w1-order-shipping:js:end')); assert.equal([...js].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.equal((js.match(/https:\/\/sparklly/g) || []).length, 1); assert.ok(!/innerHTML|localStorage|waseet|\b(IQD|USD|EUR|GBP)\b/i.test(js));
});
test('OFF: does not open, no call', { skip }, async () => { const { page, calls } = await open(false); assert.equal(await page.evaluate(() => !!document.getElementById('w1os-overlay') || !!document.getElementById('w1os-entry')), false); assert.equal(calls.length, 0); await page.close(); });
test('list: counts on the tabs, problem, money and fee note; a waiting order has no print or help; the tab sends its filter', { skip }, async () => {
  const { page, calls, tap, txt, has } = await open(true); assert.deepEqual(calls[0], ['shipping-order-flow', { action: 'list', filter: 'all', limit: 50, token: 'test-token' }]); const b = await txt('#w1os-body');
  for (const re of [/refused the parcel/, /Test reason/, /Cash to collect: 10\.500 KWD/, /charges: 2 KWD \(can still change\)/, /Test fee note/]) assert.match(b, re); assert.match(await txt('#w1os-tabs'), /Problem \(1\)/); assert.equal(await has('print'), 2);
  await tap('tab-sent'); assert.equal(calls[1][1].filter, 'sent'); assert.match(await txt('#w1os-body'), /T-3/); await page.close();
});
test('print: one call for each shipping company; what is there opens, what is missing says why; a bad link gets no button', { skip }, async () => {
  const pack = (b) => b.action !== 'printPack' ? null : b.connectionId === C1 ? { ok: true, message: 'Test all good.', orders: [{ orderId: 'T-2', pdfBase64: PDF, pages: ['label', 'invoice'], link: 'https://carrier.test/l', invoiceUrl: 'https://store.test/i.pdf', notes: ['Test cash note.'], problems: [] }] } : { ok: true, orders: [{ orderId: 'T-3', pdfBase64: null, pages: [], link: 'javascript:x', invoiceUrl: 'https://store.test/j.pdf', notes: [], problems: [{ code: 'no_parcel_id', message: 'Test no label.' }] }] };
  const { page, calls, tap, txt, has } = await open(true, pack); assert.equal(await page.evaluate(() => document.querySelector('[data-w1os="print-many"]').disabled), true); await page.evaluate(() => document.querySelectorAll('#w1os-body input[type=checkbox]').forEach((c) => c.click())); await tap('print-many');
  const p = calls.filter((c) => c[1].action === 'printPack').map((c) => c[1]); assert.deepEqual(p.map((x) => [x.connectionId, x.orderIds]), [[C1, ['T-2']], [C2, ['T-3']]]); assert.match(await txt('#w1os-body'), /Test cash note[\s\S]*Test no label/); assert.equal(await has('pdf'), 1); assert.equal(await has('own-label'), 1); assert.equal(await has('invoice'), 1);
  assert.equal(await page.evaluate(async () => (await (await fetch(document.querySelector('[data-w1os="pdf"]').href)).text()).slice(0, 5)), '%PDF-'); await tap('back'); assert.match(await txt('#w1os-body'), /T-1/); await page.close();
});
test('print switched off at the door says so', { skip }, async () => { const { page, tap, txt } = await open(true, (b) => (b.action === 'printPack' ? { ok: false, error: 'bad_action', message: 'x' } : null)); await tap('print'); assert.match(await txt('#w1os-body'), /not available yet/); await page.close(); });
test('help: only fixes this screen knows get a button; contact links are safe', { skip }, async () => {
  const { page, tap, txt, has } = await open(true, (b) => (b.action === 'parcelHelp' ? HELP([FIX.date, FIX.edit, FIX.evil]) : null)); await tap('help'); assert.match(await txt('#w1os-body'), /Test problem\.[\s\S]*Test note\.[\s\S]*Test contact\./); assert.equal(await has('fix-reschedule'), 1); assert.equal(await has('fix-edit') + await has('fix-evil'), 0); assert.equal(await has('way'), 1); await page.close();
});
test('new date: asked first, previewed, sent once with the same words and the token; the answer of the door is shown', { skip }, async () => {
  const { page, calls, tap, txt } = await open(true, (b) => (b.action === 'parcelHelp' ? HELP([FIX.date]) : b.op === 'prepare' ? { ok: true, confirmToken: 'tok', preview: { action: 'reschedule', needs: ['date'] } } : b.op === 'confirm' ? { ok: true, outcome: 'done', message: 'Test done.' } : null));
  await tap('help'); await tap('fix-reschedule'); await tap('next'); assert.match(await txt('#w1os-note'), /every box/); await page.fill('#w1os-in-0', '2026-12-30'); await tap('next'); assert.match(await txt('#w1os-body'), /New delivery date: 2026-12-30[\s\S]*sent to the shipping company when you confirm/); assert.equal(calls.filter((c) => c[1].op === 'confirm').length, 0);
  await page.evaluate(() => { const b = document.querySelector('[data-w1os="confirm"]'); b.click(); b.click(); }); await page.waitForTimeout(500); const c = calls.filter((x) => x[1].op === 'confirm'); assert.equal(c.length, 1); assert.deepEqual(c[0], ['shipping-actions', { op: 'confirm', action: 'reschedule', connectionId: C1, trackingNumber: 'TN2', date: '2026-12-30', confirmToken: 'tok', token: 'test-token' }]); assert.equal(await txt('#w1os-note'), 'Test done.'); await page.close();
});
test('mark returned: says it closes the parcel and nothing is sent; a lost answer is "we do not know", never sent again', { skip }, async () => {
  const { page, calls, tap, txt } = await open(true, (b) => (b.action === 'parcelHelp' ? HELP([FIX.back]) : b.action === 'markReturnedPrepare' ? { ok: true, token: 'tk', preview: { action: 'mark_returned', closes: true, feeLines: ['Test return fee.'] } } : b.action === 'markReturnedConfirm' ? 'lost' : null));
  await tap('help'); await tap('fix-mark_returned'); assert.match(await txt('#w1os-body'), /Test return fee\.[\s\S]*Nothing is sent to the shipping company/); await tap('confirm'); await page.waitForTimeout(300); assert.match(await txt('#w1os-note'), /do not know if it worked/); assert.equal(calls.filter((c) => c[1].action === 'markReturnedConfirm').length, 1); await page.close();
});
const EDIT = { id: 'edit', text: 'Edit order.', door: 'shipping/carrier-api', body: { action: 'editPrepare', connectionId: C1, carrierId: 'TN2' }, asks: ['changes'], fields: [{ id: 'client_name', label: 'Customer name', format: 'text' }, { id: 'city_id', label: 'City', format: 'text', optionsFrom: 'cities' }, { id: 'region_id', label: 'Area', format: 'text', optionsFrom: 'regions' }, { id: 'pieces', label: 'Number of pieces', format: 'integer' }] };
const editDoor = (over) => (b) => (b.action === 'parcelHelp' ? HELP([EDIT]) : b.action === 'reference' ? { ok: true, items: b.kind === 'cities' ? [{ id: '7', name: 'Test city' }] : [{ id: '70', name: 'Test area of ' + b.values.city_id }] } : over(b));
test('edit: only filled boxes are sent; lists come from the door; a new city needs its area; preview old to new with names; Confirm sends the same changes once', { skip }, async () => {
  const { page, calls, tap, txt } = await open(true, editDoor((b) => (b.action === 'editPrepare' ? { ok: true, token: 'tk', preview: { changes: [{ field: 'city_id', old: '5', new: '7' }, { field: 'region_id', new: '70' }], costNotice: 'Test cost.', contactsCarrier: true } } : b.action === 'editConfirm' ? { ok: true, outcome: 'edited', message: 'Test changed.' } : null)));
  await tap('help'); await tap('fix-edit'); await tap('next'); assert.match(await txt('#w1os-note'), /at least one box/); assert.equal(await page.evaluate(() => document.getElementById('w1os-in-2').disabled), true); await page.selectOption('#w1os-in-1', '7'); await page.waitForTimeout(200); await tap('next'); assert.match(await txt('#w1os-note'), /marked as needed\. Area/); assert.equal(calls.filter((c) => c[1].action === 'editPrepare').length, 0);
  await page.selectOption('#w1os-in-2', '70'); await tap('next'); assert.match(await txt('#w1os-body'), /City: 5 \u2192 Test city[\s\S]*Area: Test area of 7[\s\S]*Test cost\./); await tap('confirm'); await page.waitForTimeout(300); const c = calls.filter((x) => x[1].action === 'editConfirm'); assert.equal(c.length, 1); assert.deepEqual(c[0][1], { action: 'editConfirm', connectionId: C1, carrierId: 'TN2', changes: { city_id: '7', region_id: '70' }, confirmToken: 'tk', token: 'test-token' }); assert.equal(await txt('#w1os-note'), 'Test changed.'); await page.close();
});
test('edit: details the shipping company did not show are asked in the same form, with what was typed; the support number is shown when it is too late', { skip }, async () => {
  let n = 0; const { page, calls, tap, txt } = await open(true, editDoor((b) => (b.action !== 'editPrepare' ? null : ++n === 1 ? { ok: false, error: 'details_unreadable', fields: ['pieces'], message: 'Test say these too.' } : { ok: false, error: 'contact_carrier', message: 'Test too late.', supportNumber: '100200' })));
  await tap('help'); await tap('fix-edit'); await page.fill('#w1os-in-0', 'Test'); await tap('next'); await page.waitForFunction(() => document.querySelector('#w1os-note').textContent !== 'Loading...'); assert.equal(await txt('#w1os-note'), 'Test say these too.'); assert.match(await txt('#w1os-body'), /Number of pieces \(needed\)/); assert.equal(await page.evaluate(() => document.getElementById('w1os-in-0').value), 'Test'); await tap('next'); assert.match(await txt('#w1os-note'), /marked as needed\. Number of pieces/);
  await page.fill('#w1os-in-3', '2'); await tap('next'); await page.waitForFunction(() => document.querySelector('#w1os-note').textContent !== 'Loading...'); assert.deepEqual(calls.filter((c) => c[1].action === 'editPrepare')[1][1].changes, { client_name: 'Test', pieces: '2' }); assert.equal(await txt('#w1os-note'), 'Test too late. 100200'); await page.close();
});
test('edit: a list that cannot be loaded says why and the other boxes still work; warnings are shown on the order', { skip }, async () => {
  const { page, tap, txt } = await open(true, (b) => (b.action === 'list' ? { ok: true, counts: {}, orders: [Object.assign({}, ORDERS[1], { warnings: ['Test order cancelled.'] })] } : b.action === 'parcelHelp' ? HELP([EDIT]) : b.action === 'reference' ? { ok: false, error: 'carrier_failed', message: 'Test no list.' } : null)); assert.match(await txt('#w1os-body'), /Test order cancelled\./); await tap('help'); await tap('fix-edit'); assert.match(await txt('#w1os-body'), /Test no list\./); assert.equal(await page.evaluate(() => !!document.getElementById('w1os-in-0') && !document.getElementById('w1os-in-1')), true); await page.close();
});
test('refusals are shown in the words of the door; Done and X close', { skip }, async () => {
  const { page, tap, txt } = await open(true, (b) => (b.action === 'list' ? { ok: false, error: 'read_failed', message: 'Test refusal.' } : null)); assert.equal(await txt('#w1os-note'), 'Test refusal.'); const isOpen = () => page.evaluate(() => document.getElementById('w1os-overlay').classList.contains('open')); await tap('done'); assert.equal(await isOpen(), false); await page.evaluate(() => w1OsOpen()); await tap('close'); assert.equal(await isOpen(), false); await page.close();
});
test('each order says who and what it is, from the seller\'s own orders; not readable: the rows stay', { skip }, async () => {
  const { page, tap } = await open(true); const who = () => page.evaluate(() => [...document.querySelectorAll('#w1os-body .w1os-who')].map((e) => e.parentNode.getAttribute('data-order') + ':' + e.textContent)); assert.deepEqual(await who(), []);
  await page.evaluate(() => { window.__u = []; w1RdFetch = async (u) => { window.__u.push(u); return { ok: true, json: async () => [{ id: 'T-3', phone: '100', product_name: 'Test <b>B' }, { id: 'T-1', phone: '200', product_name: 'Test A' }] }; }; }); await tap('tab-all'); assert.deepEqual(await who(), ['T-1:200 | Test A', 'T-3:100 | Test <b>B']);
  assert.match(await page.evaluate(() => window.__u[0]), /seller_id=eq\.[^&]*&id=in\.\(T-1,T-2,T-3\)/); await page.close();
});
