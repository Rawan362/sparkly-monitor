// Run with:  node --test tests/customer-note.test.mjs
// Customer profile: the seller's note and what the AI remembers (switch W1_CNM, OFF). Door faked; test data only.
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
test('switch OFF, ASCII, one webhook address, no seller id, no table access', () => {
  assert.match(html, /const W1_CNM = \{ flag: false,/);
  const js = html.slice(html.indexOf('w1-customer-note:js:start'), html.indexOf('w1-customer-note:js:end'));
  assert.equal([...js].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.deepEqual(js.match(/https?:\/\/[^'"\s]+/g), ['https://sparklly.site/webhook/seller-customers']);
  assert.ok(!/innerHTML|localStorage|rest\/v1|seller_id|chat_id|debugLog|console/i.test(js));
  const css = js.slice(js.indexOf(':css:start'), js.indexOf(':css:end')); assert.ok(!/#[0-9a-fA-F]{3,8}\b(?=[;\s])|rgba?\(/.test(css.replace(/^#w1cnm/gm, '')));
});
let server; let browser; let base;
test.before(async () => {
  if (!chromium) return;
  server = await new Promise((ok) => { const s = http.createServer((q, r) => { const u = q.url.split('?')[0]; const f = path.join(root, u === '/' ? '/index.html' : u); if (!f.startsWith(root) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': f.endsWith('.html') ? 'text/html' : f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' }); r.end(fs.readFileSync(f)); }); s.listen(0, '127.0.0.1', () => ok(s)); });
  base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch();
});
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });
// A small copy of the door with one customer.
function door(s, a) {
  let v = { sellerNote: s, aiNote: a }; let n = 1; const undo = {};
  return (b) => {
    if (b.action === 'memoryGet') return { json: { ok: true, exists: !!(v.sellerNote || v.aiNote), sellerNote: v.sellerNote, aiNote: v.aiNote, digest: 'd' + n } };
    if (b.action === 'undo') { v = undo[b.undoId]; n++; return { json: { ok: true } }; }
    if (b.digest !== 'd' + n) return { json: { ok: false, error: 'changed', message: 'Test: it changed.' } };
    if (/price/.test(b.sellerNote || '')) return { json: { ok: false, error: 'note_has_price', message: 'Test: no prices here.' } };
    undo['u' + n] = v; const id = 'u' + n; n++;
    v = b.action === 'memoryDelete' ? { sellerNote: '', aiNote: '' } : { sellerNote: b.sellerNote ?? v.sellerNote, aiNote: b.aiNote ?? v.aiNote }; return { json: { ok: true, undoId: id, digest: 'd' + n, sellerNote: v.sellerNote, aiNote: v.aiNote } };
  };
}
// An empty question (no action) is the app asking whether the door is on; it changes nothing and is not counted.
async function open(flag, handler) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 400, height: 850 } }); const calls = [];
  await page.route('**/*', (route) => {
    const q = route.request(); const u = q.url(); if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (q.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    const send = (a) => route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json || {}) });
    if (u.includes('/webhook/seller-customers')) { const b = JSON.parse(q.postData()); if (!b.action) return send({ status: handler ? 200 : 503 }); calls.push(b); return send(handler ? handler(b) : { status: 503 }); }
    if (u.includes('/webhook/')) return send({ status: 404 });
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' });
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(500);
  await page.evaluate((f) => { getValidAuthToken = async function () { return 'test-token'; }; W1_CNM.flag = f; }, flag); return { page, calls };
}
const tap = async (page, name, i) => { await page.evaluate(([n, k]) => document.querySelectorAll('[data-w1cnm="' + n + '"]')[k].click(), [name, i || 0]); await page.waitForTimeout(250); };
const PHONE = '10000000001';
const show = async (page, p) => { await page.evaluate((x) => openProfile(x), p || PHONE); await page.waitForTimeout(300); };
const type = (page, k, v) => page.evaluate(([i, t]) => { const e = document.getElementById('w1cnm-' + i); e.value = t; e.dispatchEvent(new Event('input')); }, [k, v]);
const val = (page, k) => page.evaluate((i) => { const e = document.getElementById('w1cnm-' + i); return e ? e.value : null; }, k);
const msg = (page) => page.evaluate(() => { const e = document.getElementById('w1cnm-msg'); return e ? e.textContent : null; });
const has = (page, n) => page.evaluate((x) => !!document.querySelector('[data-w1cnm="' + x + '"]'), n);

test('OFF: the profile is as before and the door is not called; door off or note_off: no box', { skip }, async () => {
  const a = await open(false, door('x', 'y')); await show(a.page); assert.equal(await val(a.page, 'sellerNote'), null); assert.ok(await a.page.evaluate(() => !!document.getElementById('profile-body'))); assert.equal(a.calls.length, 0); await a.page.close();
  for (const h of [undefined, () => ({ json: { ok: false, error: 'note_off', message: 'x' } })]) { const b = await open(true, h); await show(b.page); assert.equal(await b.page.evaluate(() => !!document.getElementById('w1cnm')), false); assert.equal(await b.page.evaluate(() => W1_CU.fallback), false); await b.page.close(); }
});
test('ON: both notes are shown; Save sends only the changed one; Undo puts it back', { skip }, async () => {
  const { page, calls } = await open(true, door('likes tea', 'asked twice')); await show(page); assert.deepEqual(calls[0], { token: 'test-token', action: 'memoryGet', phone: PHONE });
  assert.equal(await val(page, 'sellerNote'), 'likes tea'); assert.equal(await val(page, 'aiNote'), 'asked twice');
  await tap(page, 'save'); assert.equal(calls.length, 1); assert.match(await msg(page), /Nothing was changed/);
  await type(page, 'sellerNote', 'likes coffee'); await tap(page, 'save'); assert.deepEqual(calls[1], { token: 'test-token', action: 'memorySave', phone: PHONE, digest: 'd1', sellerNote: 'likes coffee' }); assert.equal(await msg(page), 'Saved.'); assert.equal(await val(page, 'sellerNote'), 'likes coffee');
  await tap(page, 'undo'); assert.deepEqual(calls[3], { token: 'test-token', action: 'undo', undoId: 'u1' }); assert.equal(await val(page, 'sellerNote'), 'likes tea'); assert.equal(await has(page, 'undo'), false);
  await type(page, 'aiNote', ''); await tap(page, 'save'); assert.equal(calls.find((c) => 'aiNote' in c).aiNote, ''); assert.ok(await page.evaluate(() => [...document.querySelectorAll('#w1cnm button')].every((b) => parseFloat(getComputedStyle(b).minHeight) >= 44))); await page.close();
});
test('ON: Delete asks first; Keep sends nothing; Yes deletes and can be undone', { skip }, async () => {
  const { page, calls } = await open(true, door('a', 'b')); await show(page); await tap(page, 'delete'); await tap(page, 'no'); assert.equal(calls.length, 1);
  await tap(page, 'delete'); await tap(page, 'yes'); assert.deepEqual(calls[1], { token: 'test-token', action: 'memoryDelete', phone: PHONE, digest: 'd1' }); assert.equal(await val(page, 'aiNote'), ''); assert.equal(await has(page, 'delete'), false); await tap(page, 'undo'); assert.equal(await val(page, 'aiNote'), 'b'); await page.close();
});
test('ON: a refusal shows the words of the door and keeps what was typed; "changed" offers Load again', { skip }, async () => {
  const d = door('a', 'b'); const { page } = await open(true, d); await show(page); await type(page, 'sellerNote', 'price 5'); await tap(page, 'save'); assert.equal(await msg(page), 'Test: no prices here.'); assert.equal(await val(page, 'sellerNote'), 'price 5'); assert.equal(await has(page, 'again'), false);
  d({ action: 'memorySave', digest: 'd1', aiNote: 'new from AI' }); await type(page, 'sellerNote', 'c'); await tap(page, 'save'); assert.equal(await msg(page), 'Test: it changed.'); assert.equal(await val(page, 'sellerNote'), 'c');
  await tap(page, 'again'); assert.equal(await val(page, 'aiNote'), 'new from AI'); assert.equal(await val(page, 'sellerNote'), 'c'); assert.match(await msg(page), /still in the box/); await tap(page, 'use'); assert.equal(await val(page, 'sellerNote'), 'a'); await page.close();
});
test('ON: a failed read offers Load again and nothing to save; a lost answer is never called saved or unchanged', { skip }, async () => {
  let bad = true; const d = door('a', 'b'); const a = await open(true, (b) => (bad ? { json: { ok: false, error: 'read_failed', message: 'Test: not read.' } } : d(b))); await show(a.page); assert.equal(await msg(a.page), 'Test: not read.'); assert.equal(await has(a.page, 'save'), false); bad = false; await tap(a.page, 'again'); assert.equal(await val(a.page, 'aiNote'), 'b'); await a.page.close();
  const e = door('a', 'b'); const c = await open(true, (b) => (b.action === 'memorySave' ? { json: [] } : e(b))); await show(c.page); await type(c.page, 'aiNote', 'z'); await tap(c.page, 'save'); assert.match(await msg(c.page), /cannot tell if it was saved/); assert.ok(await has(c.page, 'again')); assert.equal(c.calls.filter((x) => x.action === 'memorySave').length, 1); await c.page.close();
});
test('ON: a slow answer never lands in the profile of another customer; typed text survives a redraw', { skip }, async () => {
  const { page } = await open(true, (b) => ({ json: { ok: true, exists: true, sellerNote: 'note ' + b.phone, aiNote: '', digest: 'd' } }));
  await page.evaluate(() => { const real = w1CnmCall; w1CnmCall = async function (a, x) { const r = await real(a, x); if (x.phone === '10000000001') await new Promise((ok) => setTimeout(ok, 500)); return r; }; });
  await page.evaluate(() => { openProfile('10000000001'); }); await page.waitForTimeout(200); await show(page, '10000000002'); await page.waitForTimeout(600); assert.equal(await val(page, 'sellerNote'), 'note 10000000002'); assert.equal(await page.evaluate(() => document.querySelectorAll('#w1cnm').length), 1);
  await type(page, 'sellerNote', 'half typed'); await show(page, '10000000002'); assert.equal(await val(page, 'sellerNote'), 'half typed'); await page.close();
});
test('ON: no Undo when its copy was not kept; deleting a customer says when the note is still there', { skip }, async () => {
  const d = door('a', 'b'); const { page } = await open(true, (b) => (b.action === 'memorySave' ? { json: { ok: true, undoSaved: false } } : d(b))); await show(page); await type(page, 'aiNote', 'z'); await tap(page, 'save'); assert.equal(await msg(page), 'Saved. Undo is not available for this change.'); assert.equal(await has(page, 'undo'), false);
  const bar = (r) => page.evaluate((x) => { w1CuOffer(x); return document.getElementById('w1-cu-note-msg').textContent; }, r);
  assert.equal(await bar({ undoId: 'u', noteDeleted: false, message: 'Test: the note is still there.' }), 'Customer deleted. Test: the note is still there.'); assert.equal(await bar({ undoId: 'u', noteDeleted: true }), 'Customer deleted.');
  await page.evaluate(() => { W1_CNM.flag = false; }); assert.equal(await bar({ undoId: 'u', noteDeleted: false, message: 'x' }), 'Customer deleted.'); await page.close();
});
test('ON: the card shows the lines of the door in order as plain text with no edit control and is never sent back; no list or an odd one draws nothing', { skip }, async () => {
  const d = door('a', 'b'); let card = [{ label: 'Orders', value: 'Test: 2 x <b>Mug</b>\nPaid' }, { label: 'Older orders', value: 3 }, { label: 'Empty', value: '' }, null, { value: 'No label' }];
  const { page, calls } = await open(true, (b) => { const r = d(b); if (b.action === 'memoryGet') r.json.card = card; return r; }); await show(page);
  const facts = () => page.evaluate(() => [...document.querySelectorAll('.w1cnm-fact')].map((f) => [...f.children].map((c) => c.textContent)));
  assert.deepEqual(await facts(), [['Orders', 'Test: 2 x <b>Mug</b>\nPaid'], ['Older orders', '3'], ['No label']]); assert.equal(await page.evaluate(() => document.querySelectorAll('.w1cnm-fact input, .w1cnm-fact textarea, .w1cnm-fact button, .w1cnm-fact b').length), 0);
  await type(page, 'sellerNote', 'c'); await tap(page, 'save'); assert.deepEqual(Object.keys(calls[1]).sort(), ['action', 'digest', 'phone', 'sellerNote', 'token']); assert.equal((await facts()).length, 3);
  for (const x of [undefined, [], 'x', [{ label: 'a' }]]) { card = x; await show(page); assert.equal((await facts()).length, 0); assert.ok(!/Customer card/.test(await page.evaluate(() => document.getElementById('w1cnm').textContent))); assert.equal(await val(page, 'aiNote'), 'b'); } await page.close();
});
test('ON: when the orders cannot be read the words of the door are shown and the notes still work', { skip }, async () => {
  const d = door('a', 'b'); const { page } = await open(true, (b) => { const r = d(b); if (b.action === 'memoryGet') r.json.cardMessage = 'Test: orders not read.'; return r; }); await show(page);
  assert.equal(await page.evaluate(() => document.querySelector('.w1cnm-said').textContent), 'Test: orders not read.'); assert.equal(await page.evaluate(() => document.querySelectorAll('.w1cnm-fact').length), 0); assert.equal(await val(page, 'aiNote'), 'b'); assert.ok(await has(page, 'save')); await page.close();
});
test('ON: with the shared words helper the box uses the words of the seller and runs right to left; a lost answer offers Load again', { skip }, async () => {
  const d = door('a', 'b'); const { page } = await open(true, (b) => (b.action === 'memorySave' ? { json: { ok: false, error: 'unsure', message: 'Test: not sure it was saved.' } } : d(b)));
  await page.evaluate(() => { window.w1Words = async function (tables) { tables.cnm.save = 'T-save'; return { translated: true, rtl: true }; }; }); await show(page);
  assert.equal(await page.evaluate(() => document.querySelector('[data-w1cnm="save"]').textContent), 'T-save'); assert.equal(await page.evaluate(() => document.getElementById('w1cnm').dir), 'rtl');
  await type(page, 'aiNote', 'z'); await tap(page, 'save'); assert.equal(await msg(page), 'Test: not sure it was saved.'); assert.ok(await has(page, 'again')); await page.close();
});
// A save that answers only when the test lets it, so the seller can act while it is on its way.
const hold = (page) => page.evaluate(() => { const real = w1CnmCall; window.release = null; w1CnmCall = async function (a, x) { const r = await real(a, x); if (a === 'save') await new Promise((ok) => { window.release = ok; }); return r; }; });
const release = async (page) => { await page.evaluate(() => window.release()); await page.waitForTimeout(400); };
test('ON: nothing can be typed over while a save runs; another customer can still be saved; the same one is told to wait', { skip }, async () => {
  const { page, calls } = await open(true, door('a', 'b')); await show(page); await hold(page); await type(page, 'sellerNote', 'first'); await tap(page, 'save');
  assert.equal(await page.evaluate(() => document.getElementById('w1cnm-sellerNote').readOnly), true); await tap(page, 'save'); assert.match(await msg(page), /Still saving/);
  await show(page); assert.equal(await msg(page), 'Saving...'); const first = await page.evaluate(() => { window.first = window.release; return true; }); assert.ok(first);
  await show(page, '10000000002'); await type(page, 'sellerNote', 'for the second'); await tap(page, 'save'); assert.equal(calls.filter((c) => c.action === 'memorySave').length, 2);
  await show(page); await page.evaluate(() => window.first()); await page.waitForTimeout(400); assert.equal(await msg(page), 'Saved.'); assert.equal(await page.evaluate(() => document.getElementById('w1cnm-sellerNote').readOnly), false); await page.close();
});
test('ON: a refusal that arrives after the seller left is said when the customer is opened again', { skip }, async () => {
  const { page } = await open(true, door('a', 'b')); await show(page); await hold(page); await type(page, 'sellerNote', 'price 5'); await tap(page, 'save');
  const said = []; page.on('dialog', (x) => { said.push(x.message()); x.accept(); }); await page.evaluate(() => closeProfile()); await release(page); assert.deepEqual(said, ['A note was not saved for ' + PHONE + '. Test: no prices here.']); await show(page); assert.equal(await msg(page), 'Not saved: Test: no prices here.'); assert.equal(await val(page, 'sellerNote'), 'price 5'); await page.close();
});
test('ON: typed text survives a change by the AI, an Undo and a lost re-read', { skip }, async () => {
  const d = door('a', 'b'); let off = false; const { page } = await open(true, (b) => (off && b.action === 'memoryGet' ? { status: 502 } : d(b))); await show(page);
  await type(page, 'sellerNote', 'long typed text'); await page.evaluate(() => closeProfile()); d({ action: 'memorySave', digest: 'd1', aiNote: 'new from AI' }); await show(page);
  assert.equal(await val(page, 'sellerNote'), 'long typed text'); assert.match(await msg(page), /still in the box/);
  await tap(page, 'save'); await type(page, 'sellerNote', 'newer words'); await tap(page, 'undo'); assert.equal(await val(page, 'sellerNote'), 'newer words');
  off = true; await tap(page, 'save'); assert.equal(await msg(page), 'Saved.'); assert.equal(await val(page, 'sellerNote'), 'newer words'); assert.equal(await page.evaluate(() => document.getElementById('w1cnm-sellerNote').readOnly), false); assert.ok(await has(page, 'undo')); await tap(page, 'delete'); await tap(page, 'yes'); assert.equal(await msg(page), 'Deleted.'); assert.equal(await val(page, 'sellerNote'), ''); await page.close();
});
test('ON: when the door does not know if it saved, the seller is offered Load again', { skip }, async () => {
  for (const error of ['unconfirmed', 'save_failed']) { const d = door('a', 'b'); const { page } = await open(true, (b) => (b.action === 'memorySave' ? { json: { ok: false, error, message: 'Test: maybe.' } } : d(b))); await show(page); await type(page, 'aiNote', 'z'); await tap(page, 'save'); assert.ok(await has(page, 'again')); assert.equal(await val(page, 'aiNote'), 'z'); await page.close(); }
});
test('ON: the same customer opened again while a save runs, with a slow profile, still gets the box and the result', { skip }, async () => {
  for (const [typed, expected] of [['price 5', 'Not saved: Test: no prices here.'], ['v2', 'Saved.']]) {
    const { page } = await open(true, door('a', 'b')); await show(page); await hold(page); await type(page, 'sellerNote', typed); await tap(page, 'save');
    await page.evaluate(() => { const f = window.fetch; window.fetch = async function (u) { if (String(u).includes('customers?')) await new Promise((ok) => setTimeout(ok, 900)); return f.apply(this, arguments); }; });
    await page.evaluate((p) => { openProfile(p); }, PHONE); await page.waitForTimeout(100); await release(page); await page.waitForTimeout(900);
    assert.equal(await msg(page), expected); assert.equal(await val(page, 'sellerNote'), typed); await page.close();
  }
});
test('ON: a save whose read back fails keeps Saved and Undo; a lost answer is never called not saved', { skip }, async () => {
  let fail = false; const d = door('a', 'b'); const a = await open(true, (b) => (fail && b.action === 'memoryGet' ? { json: { ok: false, error: 'read_failed', message: 'Test: not read.' } } : d(b))); await show(a.page); await type(a.page, 'aiNote', 'z'); fail = true; await tap(a.page, 'save'); assert.equal(await msg(a.page), 'Saved.'); assert.ok(await has(a.page, 'undo')); await a.page.close();
  const e = door('a', 'b'); const c = await open(true, (b) => (b.action === 'memorySave' ? (e(b), { json: [] }) : e(b))); await show(c.page); await hold(c.page); await type(c.page, 'sellerNote', 'v2'); await tap(c.page, 'save');
  const said = []; c.page.on('dialog', (x) => { said.push(x.message()); x.accept(); }); await c.page.evaluate(() => closeProfile()); await release(c.page); assert.match(said[0], /^We do not know if a note was saved/); await show(c.page); assert.doesNotMatch(await msg(c.page), /Not saved/);
  e({ action: 'memorySave', digest: 'd2', sellerNote: 'v3 other device' }); await show(c.page); assert.equal(await val(c.page, 'sellerNote'), 'v3 other device'); await c.page.close();
});
test('ON: Undo still works in the box shown when the notes cannot be read back', { skip }, async () => {
  let fail = false; const d = door('a', 'b'); const { page, calls } = await open(true, (b) => { if (fail && b.action === 'memoryGet') return { json: { ok: false, error: 'read_failed', message: 'Test: not read.' } }; const r = d(b); if (b.action === 'memorySave') delete r.json.digest; return r; });
  await show(page); await type(page, 'aiNote', 'z'); fail = true; await tap(page, 'save'); assert.match(await msg(page), /^Saved\. Test: not read\./); await tap(page, 'undo'); assert.equal(calls.filter((c) => c.action === 'undo').length, 1); assert.match(await msg(page), /Test: not read/); await page.close();
});
