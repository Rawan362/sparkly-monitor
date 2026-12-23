// Run with:  node --test tests/package-size.test.mjs
// Package size on the product form, behind switch W1_PSZ (OFF). Both shipping doors are faked; test data only.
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
async function open(flag, handler) {
  const page = await browser.newPage({ viewport: { width: 420, height: 900 } }); const calls = [];
  await page.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (u.includes('/webhook/shipping-reads') || u.includes('/webhook/shipping-carrier-api')) { const b = JSON.parse(route.request().postData()); calls.push(b); const a = handler ? handler(b) : { status: 503, json: { ok: false, code: 'not_ready' } }; return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json) }); }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(600);
  await page.evaluate((f) => { getValidAuthToken = async function() { return 'test-token'; }; W1_PSZ.flag = f; }, flag);
  return { page, calls };
}
test('switch OFF, ASCII, two doors only, no seller id, no company, size or currency named', () => {
  assert.match(html, /const W1_PSZ = \{ flag: false,/);
  const js = html.slice(html.indexOf('w1-package-size:js:start'), html.indexOf('w1-package-size:js:end'));
  assert.equal([...js].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.equal((js.match(/https:\/\/sparklly/g) || []).length, 2);
  assert.ok(!/innerHTML|rest\/v1|localStorage|seller_id|chat_id|alwaseet|\b(small|medium|large|IQD|USD|EUR|GBP)\b/i.test(js));
});
const C1 = { id: '11111111-1111-4111-8111-111111111111', label: 'Test company A', route: 'x', state: 'connected' };
const C2 = { id: '22222222-2222-4222-8222-222222222222', label: 'Test company B', route: 'x', state: 'connected' };
const LIST = [{ id: 's1', name: 'Test size one' }, { id: 's2', name: 'Test size two' }];
function makeDoor(conns, over) {
  let size = 's1'; const by = (id) => LIST.find((x) => x.id === id) || null;
  return (b) => {
    if (b.action === 'connections') return { json: { ok: true, count: conns.length, connections: conns } };
    const o = over && over(b); if (o) return o;
    if (b.action === 'productSize') return { json: { ok: true, productId: b.productId, size: by(size), choices: LIST } };
    const previous = by(size); size = b.sizeId; return { json: { ok: true, productId: b.productId, size: by(size), previous, choices: LIST } };
  };
}
const edit = async (page, p) => { await page.evaluate((x) => { openProductForm(x); }, p); await page.waitForTimeout(500); };
const has = (page) => page.evaluate(() => !!document.getElementById('w1psz-box'));
const txt = (page, id) => page.evaluate((i) => document.getElementById(i).textContent, id);
const pick = (page, v) => page.evaluate((x) => { document.getElementById('w1psz-size').value = x; document.getElementById('w1psz-save').click(); }, v);
const P = { id: 'p-1', product_name: 'Test product' };
test('OFF: the product form is as before, no door call', { skip }, async () => { const { page, calls } = await open(false, makeDoor([C1])); await edit(page, P); assert.equal(await has(page), false); assert.equal(calls.length, 0); assert.equal(await page.evaluate(() => document.getElementById('pf-product_name').value), 'Test product'); await page.close(); });
test('ON: shows the choices of the door and the saved size; Save, Undo and "no size" send exactly the door fields', { skip }, async () => {
  const { page, calls } = await open(true, makeDoor([Object.assign({}, C2, { state: 'draft' }), C1])); await edit(page, P);
  assert.deepEqual(calls, [{ token: 'test-token', action: 'connections' }, { token: 'test-token', action: 'productSize', connectionId: C1.id, productId: 'p-1' }]);
  assert.equal(await page.evaluate(() => document.getElementById('w1psz-size').value), 's1'); assert.equal(await page.evaluate(() => document.querySelectorAll('#w1psz-size option').length), 3); assert.equal(await page.evaluate(() => !!document.getElementById('w1psz-conn')), false);
  await pick(page, 's1'); await page.waitForTimeout(200); assert.equal(calls.length, 2, 'nothing changed sends nothing');
  await pick(page, 's2'); await page.waitForTimeout(300); assert.deepEqual(calls[2], { token: 'test-token', action: 'setProductSize', connectionId: C1.id, productId: 'p-1', sizeId: 's2' }); assert.match(await txt(page, 'w1psz-msg'), /saved/);
  await page.evaluate(() => document.getElementById('w1psz-undo').click()); await page.waitForTimeout(300); assert.equal(calls[3].sizeId, 's1'); assert.match(await txt(page, 'w1psz-msg'), /Put back/); assert.equal(await page.evaluate(() => document.getElementById('w1psz-undo').style.display), 'none');
  await pick(page, ''); await page.waitForTimeout(300); assert.equal(calls[4].sizeId, null);
  for (const id of ['w1psz-size', 'w1psz-save']) assert.equal(await page.evaluate((i) => getComputedStyle(document.getElementById(i)).minHeight, id), '44px');
  await page.evaluate(() => closeProductForm()); assert.equal(await has(page), false); await page.close();
});
test('ON: hidden for a new product, with no connected company, and while either door is off', { skip }, async () => {
  const a = await open(true, makeDoor([C1])); await edit(a.page, null); assert.equal(await has(a.page), false); assert.equal(a.calls.length, 0); await a.page.close();
  const b = await open(true, makeDoor([])); await edit(b.page, P); assert.equal(await has(b.page), false); await b.page.close();
  const c = await open(true); await edit(c.page, P); assert.equal(await has(c.page), false); await c.page.close();
  for (const e of ['not_enabled', 'not_offered']) { const d = await open(true, makeDoor([C1], () => ({ json: { ok: false, error: e, message: 'x' } }))); await edit(d.page, P); assert.equal(await has(d.page), false); await d.page.close(); }
});
test('ON: two companies can be chosen between; the note is shown and no false Undo is offered; a refused save says why and keeps the old size', { skip }, async () => {
  const over = (b) => b.action === 'productSize' && b.connectionId === C2.id ? { json: { ok: true, size: null, note: 'Test note: saved for another company.', choices: LIST } } : null;
  const { page, calls } = await open(true, makeDoor([C1, C2], over)); await edit(page, P);
  await page.evaluate((v) => { const s = document.getElementById('w1psz-conn'); s.value = v; s.dispatchEvent(new Event('change')); }, C2.id); await page.waitForTimeout(400);
  assert.equal(calls[2].connectionId, C2.id); assert.match(await txt(page, 'w1psz-note'), /Test note/);
  await pick(page, 's2'); await page.waitForTimeout(300); assert.equal(calls[3].connectionId, C2.id); assert.equal(await page.evaluate(() => document.getElementById('w1psz-undo').style.display), 'none'); await page.close();
  const r = await open(true, makeDoor([C1], (b) => b.action === 'setProductSize' ? { json: { ok: false, error: 'not_saved', message: 'Test: could not be saved.' } } : null)); await edit(r.page, P); await pick(r.page, 's2'); await r.page.waitForTimeout(300);
  assert.match(await txt(r.page, 'w1psz-msg'), /could not be saved/); assert.equal(await r.page.evaluate(() => W1_PSZ.size), 's1'); await r.page.close();
});
test('ON: a slow answer for one product never appears on the next one', { skip }, async () => {
  const { page } = await open(true, makeDoor([C1])); await page.evaluate(() => { openProductForm({ id: 'p-1', product_name: 'a' }); openProductForm({ id: 'p-2', product_name: 'b' }); }); await page.waitForTimeout(600);
  assert.equal(await page.evaluate(() => W1_PSZ.productId), 'p-2'); assert.equal(await page.evaluate(() => document.querySelectorAll('#w1psz-box').length), 1); await page.close();
});
