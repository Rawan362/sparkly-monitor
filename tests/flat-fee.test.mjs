// Run with:  node --test tests/flat-fee.test.mjs
// Shipping window: one flat delivery fee for all orders, switch W1_FF (OFF). The delivery-fees door is faked; test data only.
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
test('switch OFF, ASCII, one address, no table access, no currency or amount named, a currency is never sent, tokens only', () => {
  assert.match(html, /const W1_FF = \{ flag: false,/);
  const js = html.slice(html.indexOf('w1-flat-fee:js:start'), html.indexOf('w1-flat-fee:js:end'));
  assert.equal([...js].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok(!/\b(IQD|USD|EUR|GBP)\b|innerHTML|localStorage|rest\/v1/.test(js));
  assert.ok((js.match(/https:\/\/sparklly/g) || []).length === 1 && js.includes('/webhook/shipping-fees'));
  assert.ok(!/currency\s*:\s*[^'\s]/.test(js.slice(js.indexOf('async function w1FfSave'), js.indexOf('async function w1FfRemove'))), 'save sends no currency');
  const css = js.slice(js.indexOf('w1-flat-fee:css:start'), js.indexOf('w1-flat-fee:css:end'));
  assert.ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(css.replace(/var\([^)]*\)/g, '')));
});
let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await new Promise((resolve) => { const s = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(fs.readFileSync(file)); }); s.listen(0, '127.0.0.1', () => resolve(s)); }); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });
async function open(flag, handler) {
  const page = await browser.newPage({ viewport: { width: 420, height: 900 } }); const calls = [];
  await page.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (u.includes('/webhook/shipping-fees')) { const b = JSON.parse(route.request().postData()); calls.push(b); const a = handler ? handler(b) : { status: 503, json: { ok: false } }; return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json) }); }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(600);
  await page.evaluate((f) => { SELLER_CHAT_ID = 'web_s1'; getValidAuthToken = async function() { return 'test-token'; }; W1_FF.flag = f; }, flag);
  return { page, calls };
}
function makeDoor(init) {
  const st = { mode: init && init.mode || 'none', amount: init && init.amount || null, currency: 'CUR' };
  return (b) => {
    if (b.action === 'flatGet') return { json: { ok: true, mode: st.mode, amount: st.amount, currency: st.currency } };
    if (b.action === 'flatSet') { if (st.mode === 'per_product' && !b.replace) return { json: { ok: false, error: 'other_mode', message: 'Prices are set per product now. Replace them with one flat fee?' } }; const prev = { shippingType: st.mode, amount: st.amount }; st.mode = 'flat'; st.amount = b.amount; return { json: { ok: true, fee: { amount: st.amount, currency: st.currency }, previous: prev } }; }
    if (b.action === 'flatRemove') { const prev = { shippingType: st.mode, amount: st.amount }; st.mode = 'none'; st.amount = null; return { json: { ok: true, previous: prev } }; }
    if (b.action === 'flatUndo') { st.mode = b.previous.shippingType; st.amount = b.previous.amount; return { json: { ok: true, restored: b.previous } }; }
  };
}
const click = (page, id) => page.evaluate((i) => document.getElementById(i).click(), id);
const typeAmount = (page, v) => page.evaluate((x) => { document.getElementById('w1ff-amount').value = x; }, v);
test('OFF: no card and no door call', { skip }, async () => { const { page, calls } = await open(false); await page.evaluate(() => w1FfLoad()); await page.waitForTimeout(300); assert.equal(await page.evaluate(() => !!document.getElementById('w1ff-card')), false); assert.equal(calls.length, 0); await page.close(); });
test('ON: none set; save sends only token, action and amount (no currency); the door currency is shown; remove then undo sends the door previous back', { skip }, async () => {
  const { page, calls } = await open(true, makeDoor());
  await page.evaluate(() => w1FfLoad()); await page.waitForTimeout(400);
  assert.deepEqual(calls[0], { token: 'test-token', action: 'flatGet' }); assert.match(await page.textContent('#w1ff-line'), /No flat fee/);
  await typeAmount(page, '3'); await click(page, 'w1ff-save'); await page.waitForTimeout(400);
  assert.deepEqual(calls[1], { token: 'test-token', action: 'flatSet', amount: '3' }); assert.match(await page.textContent('#w1ff-line'), /3 CUR/);
  await click(page, 'w1ff-remove'); await page.waitForTimeout(400); assert.deepEqual(calls[2], { token: 'test-token', action: 'flatRemove' }); assert.match(await page.textContent('#w1ff-line'), /No flat fee/);
  await click(page, 'w1ff-undo'); await page.waitForTimeout(500); assert.deepEqual(calls[3], { token: 'test-token', action: 'flatUndo', previous: { shippingType: 'flat', amount: '3' } }); assert.match(await page.textContent('#w1ff-line'), /3 CUR/); await page.close();
});
test('ON: a bad amount is refused before any call; another pricing asks first, Keep changes nothing, Replace sends replace:true', { skip }, async () => {
  const { page, calls } = await open(true, makeDoor({ mode: 'per_product' }));
  await page.evaluate(() => w1FfLoad()); await page.waitForTimeout(400); assert.match(await page.textContent('#w1ff-line'), /another way/);
  await typeAmount(page, 'abc'); await click(page, 'w1ff-save'); await page.waitForTimeout(200); assert.equal(calls.length, 1); assert.match(await page.textContent('#w1ff-msg'), /above zero/);
  await typeAmount(page, '3'); await click(page, 'w1ff-save'); await page.waitForTimeout(400); assert.match(await page.textContent('#w1ff-ask'), /flat fee\?/);
  await click(page, 'w1ff-keep'); assert.equal(await page.evaluate(() => document.getElementById('w1ff-ask').style.display), 'none'); assert.equal(calls.filter((c) => c.action === 'flatSet').length, 1);
  await typeAmount(page, '3'); await click(page, 'w1ff-save'); await page.waitForTimeout(300); await click(page, 'w1ff-replace'); await page.waitForTimeout(400);
  assert.deepEqual(calls.filter((c) => c.action === 'flatSet').pop(), { token: 'test-token', action: 'flatSet', amount: '3', replace: true }); assert.match(await page.textContent('#w1ff-line'), /3 CUR/); await page.close();
});
test('ON: door off hides the card; a refused save shows the door plain reason', { skip }, async () => {
  const a = await open(true); await a.page.evaluate(() => w1FfLoad()); await a.page.waitForTimeout(300); assert.equal(await a.page.evaluate(() => { const c = document.getElementById('w1ff-card'); return !c || c.style.display === 'none'; }), true); await a.page.close();
  const b = await open(true, (x) => x.action === 'flatGet' ? { json: { ok: true, mode: 'none', amount: null, currency: 'CUR' } } : { json: { ok: false, error: 'no_currency', message: 'Set your currency first, then save the fee.' } });
  await b.page.evaluate(() => w1FfLoad()); await b.page.waitForTimeout(300); await typeAmount(b.page, '3'); await click(b.page, 'w1ff-save'); await b.page.waitForTimeout(400);
  assert.match(await b.page.textContent('#w1ff-msg'), /Set your currency first/); await b.page.close();
});
