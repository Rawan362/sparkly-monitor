// Run with:  node --test tests/closed-tables.test.mjs
// Closed tables, behind switch W1_CT (OFF): with it on no table address leaves the app. The server pages are faked; test data only.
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


const ORDER = { id: 'o1', phone: '100', order_total: 8, amount_received: 0, order_status: 'PENDING', product_name: 'Test A', created_at: '2026-01-01T00:00:00Z', payments: [] };
const ROWS = { orders: [ORDER], order_items: [{ order_id: 'o1', product_id: 'p1', product_name: 'Test A', quantity: 1, unit_price: 8, line_total: 8 }], customers: [{ id: 'c1', phone: '100', name: 'Test Customer' }], seller_products: [{ id: 'p1', product_name: 'Test A', product_code: 'T1', sell_unit: 'piece', retail_price: 8 }] };
const CLOSED = /rest\/v1\/(orders|order_items|customers|seller_products|conversations|client_status|call_recordings|media_device_receipts|debt_payments)\b/;
// o.door(name, body): an answer object, a number (HTTP status), 'lost', or null for the normal answer.
async function open(on, o) {
  o = o || {}; const doors = []; const tables = []; const dialogs = []; const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } }); page.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
  await page.route('**/*', (route) => {
    const q = route.request(); const u = q.url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; const json = (s, x) => route.fulfill({ status: s, contentType: 'application/json', headers: h, body: JSON.stringify(x) });
    if (q.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h }); const t = CLOSED.exec(u); if (t) { tables.push(q.method() + ' ' + t[1]); return json(200, ROWS[t[1]] || []); }
    const d = /\/webhook\/([a-z-]+)$/.exec(u); if (!d || q.method() !== 'POST') return json(200, []); const b = JSON.parse(q.postData() || '{}'); if (!b.action) return json(200, { ok: false, error: 'not_logged_in' }); const a = o.door ? o.door(d[1], b) : null; doors.push([d[1], b]);
    if (a === 'lost') return route.abort('connectionreset'); if (typeof a === 'number') return json(a, {}); if (a) return json(200, a); const read = (r) => ({ ok: true, table: r.table, count: 1, rows: ROWS[r.table] || [] });
    if (d[1] === 'seller-orders-reads') return json(200, b.action === 'batch' ? { ok: true, results: b.reads.map(read) } : read(b)); if (['seller-product-writes', 'seller-chat-flags'].includes(d[1])) return json(200, { ok: true, undoId: 'u1' }); return json(404, {});
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(500);
  await page.evaluate(([f, login]) => { SELLER_CHAT_ID = 'web_s1'; window.getValidAuthToken = async () => (login ? 'test-token' : null); W1_CT.flag = f; W1_DR.on = {}; W1_RD.pausedUntil = 0; w3ChatsPausedUntil = 0; [W1_OR, W1_CU, W1_CH].forEach((s) => { s.fallback = false; }); }, [on, !o.noLogin]);
  doors.length = 0; tables.length = 0; const reads = () => doors.filter((x) => x[0] === 'seller-orders-reads').flatMap((x) => (x[1].action === 'batch' ? x[1].reads : [x[1]])); const txt = (s) => page.evaluate((x) => document.querySelector(x).textContent, s); return { page, doors, tables, dialogs, reads, txt };
}
test('switch OFF, ASCII, no seller id is sent, every table of the list is known', () => {
  assert.match(html, /const W1_CT = \{ flag: false,/); const js = html.slice(html.indexOf('w1-closed-tables:js:start'), html.indexOf('w1-closed-tables:js:end')); assert.ok(!/[^\x00-\x7f]/.test(js) && !/setItem|innerHTML|SUPABASE_ANON_KEY/.test(js));
});
test('OFF: the screens read the tables exactly as before and the new page is never asked', { skip }, async () => {
  const x = await open(false); await x.page.evaluate(async () => { await loadOrders(); await openOrderDetail('o1'); await loadCustomersList(); await loadProducts(); }); assert.ok(['GET orders', 'GET order_items', 'GET customers', 'GET seller_products'].every((t) => x.tables.includes(t))); assert.equal(x.reads().length, 0); await x.page.close();
});
test('ON: orders, order details, customers, products, new sale, edit, invoice and the Orders box work and no table is touched', { skip }, async () => {
  const x = await open(true); await x.page.evaluate(async () => { await loadOrders(); await openOrderDetail('o1'); }); assert.match(await x.txt('#orders-list'), /Test A/); assert.match(await x.txt('#order-detail-fields'), /Test A/);
  await x.page.evaluate(async () => { await loadCustomersList(); await loadProducts(); }); assert.match(await x.txt('#products-list'), /Test A/); assert.equal(await x.page.evaluate(() => customersCache.length), 1);
  await x.page.evaluate(async () => { await openOrderCreateForm(); await openEditOrder('o1'); await openInvoiceView('o1'); await loadOrdersBox(); await loadDebts(); await loadReports(); }); await x.page.waitForTimeout(300); assert.match(await x.txt('#invoice-content'), /Test A/); assert.deepEqual(x.tables, []);
  assert.ok(x.reads().every((r) => !/seller_id|chat_id/.test(JSON.stringify(r)))); assert.deepEqual(x.reads()[0], { token: 'test-token', action: 'read', table: 'orders', filters: [], order: [{ column: 'created_at', dir: 'desc' }], limit: 200 }); assert.ok(x.doors.some((d) => d[1].action === 'batch')); await x.page.close();
});
test('ON: a page that is off, refuses or does not answer: plain words, nothing from the table', { skip }, async () => {
  for (const a of [503, 502, 'lost', { ok: false, error: 'not_available', message: 'x' }, { ok: false, error: 'read_failed', message: 'Test refusal.' }]) { const x = await open(true, { door: () => a }); await x.page.evaluate(() => loadOrders()); assert.match(await x.txt('#orders-list'), /Could not load orders/); assert.deepEqual(x.tables, []); await x.page.close(); }
});
test('ON: no login on this device: nothing is read from a table', { skip }, async () => { const x = await open(true, { noLogin: true }); const m = await x.page.evaluate(async () => { try { await fetch(SUPABASE_URL + '/rest/v1/orders?id=eq.o1&select=*'); return ''; } catch (e) { return e.message; } }); assert.match(m, /sign in again/); assert.deepEqual([x.tables, x.doors], [[], []]); await x.page.close(); });
test('ON: a product is added, changed and deleted through its page, without the columns the server sets', { skip }, async () => {
  const x = await open(true); await x.page.evaluate(async () => { const f = (q, m, b) => fetch(SUPABASE_URL + '/rest/v1/seller_products' + q, { method: m, body: b ? JSON.stringify(b) : undefined }); await f('', 'POST', { chat_id: 'web_s1', product_name: 'Test B', created_at: 'x', updated_at: 'x' }); await f('?id=eq.p1', 'PATCH', { product_name: 'Test C', updated_at: 'x' }); await f('?id=eq.p1', 'DELETE'); });
  assert.deepEqual(x.doors.map((d) => [d[0], d[1]]), [['seller-product-writes', { token: 'test-token', action: 'save', product: { product_name: 'Test B' } }], ['seller-product-writes', { token: 'test-token', action: 'save', productId: 'p1', product: { product_name: 'Test C' } }], ['seller-product-writes', { token: 'test-token', action: 'delete', productId: 'p1' }]]); assert.deepEqual(x.tables, []); await x.page.close();
});
test('ON: pin, mute and favorite go to their page; a failure is said', { skip }, async () => {
  const x = await open(true); await x.page.evaluate(() => { loadConversations = async () => {}; return updateClientStatusField('100', 'pinned', true); }); assert.deepEqual(x.doors[0], ['seller-chat-flags', { token: 'test-token', action: 'setChatFlag', phone: '100', flag: 'pinned', value: true }]); await x.page.close();
  const y = await open(true, { door: () => 503 }); await y.page.evaluate(() => { loadConversations = async () => {}; return updateClientStatusField('100', 'muted', true); }); assert.match(await y.txt('#w1-ch-note-msg'), /Nothing was changed/); assert.deepEqual(y.tables, []); await y.page.close();
});
test('ON: an order change whose page is away is not written to the table; the next tap asks the page again', { skip }, async () => {
  let away = true; const x = await open(true, { door: (n) => (n === 'seller-orders' ? (away ? 502 : { ok: true, count: 1 }) : null) }); const go = () => x.page.evaluate(async () => { try { await w1OrRun('saveInvoiceNote', { orderId: 'o1', note: 'Test' }, () => fetch(SUPABASE_URL + '/rest/v1/orders?id=eq.o1', { method: 'PATCH', body: '{}' })); return 'saved'; } catch (e) { return e.message; } });
  assert.match(await go(), /check before you try again/); away = false; assert.equal(await go(), 'saved'); assert.deepEqual(x.tables, []); await x.page.close();
});
test('ON: chats: the list and an open chat never fall back to the tables; the messages beside an Inbox question come from the chat page', { skip }, async () => {
  const x = await open(true, { door: (n, b) => (n === 'seller-chats-read' && b.action === 'thread' ? { ok: true, rows: [{ role: 'user', message: 'Test 1' }, { role: 'assistant', message: 'Test 2' }], calls: [] } : n === 'seller-chats-read' ? 503 : null) });
  await x.page.evaluate(async () => { try { await loadConversations(); } catch (e) { /* the screen keeps what it shows */ } }); assert.deepEqual(x.tables, []); await x.page.evaluate(() => { w3ChatsPausedUntil = 0; });
  assert.deepEqual(await x.page.evaluate(() => sb('conversations?phone_number=eq.100&seller_id=eq.web_s1&select=role,message&order=timestamp.desc&limit=1')), [{ role: 'user', message: 'Test 1' }]); assert.deepEqual(x.tables, []); await x.page.close();
});
// The findings of the fresh review of 26 Dec.
const csv = (page, rows) => page.evaluate((r) => { W1_CT.gapMs = 20; window.Papa = { parse: (f, o) => o.complete({ data: f.rows }) }; return Promise.all(r.map((x) => new Promise((ok) => bulkImportProductsFromCsv({ name: 'a.csv', rows: x }, { onUserMessage() {}, onTypingStart() {}, onTypingEnd() {}, onResult: ok })))); }, rows);
const sentRows = (x) => x.doors.filter((d) => d[0] === 'seller-product-writes').map((d) => [d[1].product.product_name, d[1].product.sell_unit]);
test('ON: a product file: each row keeps its own unit ("piece" when there is none), once each, with the real reason of every row', { skip }, async () => {
  const x = await open(true, { door: (d, b) => (d === 'seller-product-writes' && b.product.product_name === 'Test C' ? { ok: false, error: 'bad_input', message: 'Test refusal.' } : null) });
  const out = await csv(x.page, [[{ product_name: 'Test A', retail_price: '5', unit: 'kg' }, { product_name: 'Test A', sell_unit: 'carton' }, { product_name: 'Test A' }, { product_name: 'Test C' }, { product_name: '' }]]);
  assert.deepEqual(sentRows(x), [['Test A', 'kg'], ['Test A', 'carton'], ['Test A', 'piece'], ['Test C', 'piece']]); assert.equal(x.doors.find((d) => d[0] === 'seller-product-writes')[1].product.retail_price, 5); assert.equal(out[0], '3 products were added from your file. 1 had no product name. 1 could not be saved: Test refusal. 1 without a unit, saved with "piece".'); assert.deepEqual(x.tables, []); await x.page.close();
});
test('ON: two product files at once: one after the other, nothing lost; a page that is away stops the file after three rows', { skip }, async () => {
  const many = (n, p) => Array.from({ length: n }, (_, i) => ({ product_name: p + i, unit: 'kg' })); const x = await open(true); const out = await csv(x.page, [many(10, 'A'), many(4, 'B')]); assert.deepEqual(sentRows(x).map((r) => r[0]), [...many(10, 'A'), ...many(4, 'B')].map((r) => r.product_name)); assert.deepEqual(out, ['10 products were added from your file.', '4 products were added from your file.']); await x.page.close();
  const y = await open(true, { door: () => 503 }); const z = await csv(y.page, [many(9, 'A')]); assert.equal(sentRows(y).length, 3); assert.match(z[0], /^0 products were added from your file\. 9 could not be saved: /); await y.page.close();
});
test('ON: the pace is counted over all files: eight at once, then one at a time, also for a second file', { skip }, async () => {
  const x = await open(true); const at = []; await x.page.exposeFunction('__at', () => { at.push(Date.now()); }); await x.page.evaluate(async () => { W1_CT.gapMs = 150; for (let i = 0; i < 8; i++) { await w1CtTurn(); await __at(); } for (let i = 0; i < 5; i++) { await w1CtTurn(); await __at(); } }); assert.ok(at[7] - at[0] < 150 * 7, 'the first eight do not wait'); assert.ok(at[12] - at[0] >= 150 * 5 - 20, 'the second file waits: ' + (at[12] - at[0])); await x.page.close();
});
test('ON: order lines the Orders box could not read are said; a failed pin says nothing on an order that was read well', { skip }, async () => {
  const x = await open(true, { door: (d, b) => (d === 'seller-orders-reads' && b.action === 'batch' ? { ok: true, results: b.reads.map((r) => (r.table === 'order_items' ? { ok: false, error: 'read_failed' } : { ok: true, table: r.table, rows: r.table === 'orders' ? [ORDER] : [] })) } : d === 'seller-chat-flags' ? 503 : null) });
  await x.page.evaluate(() => loadOrdersBox()); assert.match(await x.txt('#orders-box-list'), /could not be loaded right now/); await x.page.close();
  const y = await open(true, { door: (d) => (d === 'seller-chat-flags' ? 503 : null) }); await y.page.evaluate(async (o) => { loadConversations = async () => {}; allLoadedOrders = [o]; await Promise.all([openOrderDetail('o1'), updateClientStatusField('100', 'pinned', true)]); }, ORDER); assert.equal(await y.page.locator('.w1ct-fail').count(), 0); await y.page.close();
});
test('ON: a product that is in orders is deleted only after the second question', { skip }, async () => {
  const door = (d, b) => (d === 'seller-product-writes' && b.action === 'delete' && !b.confirmOrderLines ? { ok: false, error: 'needs_confirm', message: 'Test: 2 order lines use it.', orderLines: 2 } : null); const del = (x) => x.page.evaluate(() => { currentEditingProductId = 'p1'; return deleteCurrentProduct(); }); const sent = (x) => x.doors.filter((d) => d[0] === 'seller-product-writes').map((d) => !!d[1].confirmOrderLines);
  const x = await open(true, { door }); await del(x); assert.deepEqual(sent(x), [false, true]); assert.match(x.dialogs[1], /2 order lines/); await x.page.close();
  const y = await open(true, { door }); await y.page.evaluate(() => { let n = 0; window.confirm = () => ++n === 1; }); await del(y); assert.deepEqual(sent(y), [false]); assert.match(y.dialogs[0], /The product was kept/); await y.page.close();
});
test('ON: delete one message and the text of a voice message go to their page; a refusal is said', { skip }, async () => {
  const x = await open(true, { door: (d, b) => (b.action === 'transcript' ? { ok: true, transcript: 'Test words' } : b.action === 'deleteMessage' ? { ok: true, undoId: 'u1' } : null) }); const go = (p) => p.evaluate(async () => { activePhone = '100'; const r = await sb('conversations?id=eq.m1&seller_id=eq.web_s1&select=transcript&limit=1').catch((e) => e.message); await fetch(SUPABASE_URL + '/rest/v1/conversations?id=eq.m1', { method: 'DELETE' }).catch(() => {}); return r; });
  assert.deepEqual(await go(x.page), [{ transcript: 'Test words' }]); assert.deepEqual(x.doors.map((d) => [d[0], d[1].action, d[1].id, d[1].phone]), [['seller-chats-read', 'transcript', 'm1', undefined], ['seller-chats', 'deleteMessage', 'm1', '100']]); assert.match(await x.page.textContent('#w1-ch-note'), /Deleted from Sparkly.*Undo/); await x.page.click('#w1-ch-undo-btn'); await x.page.waitForTimeout(200); assert.deepEqual(x.doors.filter((d) => d[1].action === 'undo').map((d) => [d[0], d[1].undoId]), [['seller-chats', 'u1']]); await x.page.close();
  const y = await open(true, { door: () => ({ ok: false, error: 'bad_action', message: 'Test refusal.' }) }); await go(y.page); assert.match(await y.txt('#w1-ch-note-msg'), /Test refusal/); assert.deepEqual(y.tables, []); await y.page.close();
});
test('ON: what could not be read is never shown as empty or as good news: chats, alerts, new sale, order lines', { skip }, async () => {
  const x = await open(true, { door: () => 503 }); await x.page.evaluate(async () => { conversations = []; await loadConversations().catch(() => {}); await loadAlerts(); }); const no = /could not be loaded right now/;
  assert.match(await x.txt('#convo-list'), no); assert.match(await x.txt('#alerts-list'), no); assert.ok(!/All good/.test(await x.txt('#alerts-list'))); await x.page.evaluate(() => openOrderCreateForm()); assert.match(await x.txt('#pos-product-grid'), no);
  await x.page.evaluate((o) => { allLoadedOrders = [o]; return openOrderDetail('o1'); }, ORDER); assert.match(await x.txt('#order-detail-fields'), no); await x.page.close();
});
test('ON: archive, block, star and clear while the page is away: said', { skip }, async () => {
  for (const f of ["updateClientStatusField('100', 'blocked', true)", "clearChatNow('100')", "toggleStarMessage('m1', 'conversations')"]) { const x = await open(true, { door: () => 503 }); await x.page.evaluate((s) => { loadConversations = async () => {}; loadThread = async () => {}; return Promise.resolve(eval(s)).catch(() => {}); }, f); assert.ok((await x.txt('#w1-ch-note-msg')).length > 20 || x.dialogs.length, f); assert.deepEqual(x.tables, [], f); await x.page.close(); }
});
test('ON: a device that never had a login is asked once to sign in, in the language of the app; a linked device or a broken connection is not', { skip }, async () => {
  const run = (x, link) => x.page.evaluate(async (l) => { w1CtReload = () => {}; if (l) localStorage.setItem('sparkly_session_linked', '1'); currentLang = 'es'; await loadOrders(); SELLER_CHAT_ID = 'web_s1'; await loadOrders(); }, link);
  const x = await open(true, { noLogin: true }); await run(x, false); assert.equal(x.dialogs.length, 1); assert.match(x.dialogs[0], /^Este dispositivo/); await x.page.close(); const y = await open(true, { noLogin: true }); await run(y, true); assert.equal(y.dialogs.length, 0); await y.page.close();
});
