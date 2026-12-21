// Run with:  node --test tests/invoice-mode.test.mjs
// Settings choice "Send an invoice to the customer" (three modes from the door), switch W1_INV (OFF). Door faked; test data only.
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
test('switch OFF, ASCII, one address, no table access, no fixed seller or market, tokens only', () => {
  assert.match(html, /const W1_INV = \{ flag: false,/);
  const js = html.slice(html.indexOf('w1-invoice-mode:js:start'), html.indexOf('w1-invoice-mode:js:end'));
  assert.equal([...js].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok((js.match(/https?:\/\/[a-z]/g) || []).length === 1 && js.includes('/webhook/seller-order-asks'));
  assert.ok(!/innerHTML|rest\/v1|localStorage|IQD|USD|iraq/i.test(js));
  const css = js.slice(js.indexOf('w1-invoice-mode:css:start'), js.indexOf('w1-invoice-mode:css:end'));
  assert.ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(css.replace(/var\([^)]*\)/g, '')));
});
let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await new Promise((resolve) => { const s = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(fs.readFileSync(file)); }); s.listen(0, '127.0.0.1', () => resolve(s)); }); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });
const MODES = [{ id: 'auto' }, { id: 'seller_first' }, { id: 'none' }];
async function open(flag, handler) {
  const page = await browser.newPage({ viewport: { width: 420, height: 900 } }); const calls = [];
  await page.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (u.includes('/webhook/seller-order-asks')) { const b = JSON.parse(route.request().postData()); calls.push(b); const a = handler ? handler(b) : { status: 503, json: { ok: false } }; return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json) }); }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(600);
  await page.evaluate((f) => { getValidAuthToken = async function() { return 'test-token'; }; W1_INV.flag = f; }, flag); return { page, calls };
}
test('OFF: no row and no door call', { skip }, async () => { const { page, calls } = await open(false); await page.evaluate(() => w1InvLoad()); await page.waitForTimeout(300); assert.equal(await page.evaluate(() => !!document.getElementById('w1inv-row')), false); assert.equal(calls.length, 0); await page.close(); });
test('ON: three choices with plain hints, the saved one ticked; choosing sends only token, action and mode', { skip }, async () => {
  let mode = 'auto'; const { page, calls } = await open(true, (b) => { if (b.action === 'invoice_mode_set') mode = b.mode; return { json: { ok: true, mode, modes: MODES } }; });
  await page.evaluate(() => w1InvLoad()); await page.waitForTimeout(400);
  assert.deepEqual(calls[0], { token: 'test-token', action: 'invoice_mode_get' });
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#w1inv-row .w1inv-opt')].map((l) => l.querySelector('span span').textContent)), ['Send it automatically', 'Send it to me first', 'No invoice']);
  assert.equal(await page.evaluate(() => document.querySelector('[data-w1inv="mode"]:checked').value), 'auto');
  assert.ok(await page.evaluate(() => [...document.querySelectorAll('#w1inv-row .w1inv-opt')].every((l) => parseFloat(getComputedStyle(l).minHeight) >= 44)));
  await page.evaluate(() => document.querySelectorAll('[data-w1inv="mode"]')[2].click()); await page.waitForTimeout(400);
  assert.deepEqual(calls[1], { token: 'test-token', action: 'invoice_mode_set', mode: 'none' });
  assert.equal(await page.evaluate(() => document.querySelector('[data-w1inv="mode"]:checked').value), 'none'); assert.match(await page.textContent('#w1inv-msg'), /Saved/); await page.close();
});
test('ON: door off hides the row; a refused save says so plainly and shows what is really saved', { skip }, async () => {
  const a = await open(true); await a.page.evaluate(() => w1InvLoad()); await a.page.waitForTimeout(300); assert.equal(await a.page.evaluate(() => { const r = document.getElementById('w1inv-row'); return !r || r.style.display === 'none'; }), true); await a.page.close();
  const b = await open(true, (x) => x.action === 'invoice_mode_get' ? { json: { ok: true, mode: 'auto', modes: MODES } } : { json: { ok: false, error: 'bad', message: 'Seller first needs the review hold to be on.' } });
  await b.page.evaluate(() => w1InvLoad()); await b.page.waitForTimeout(300); await b.page.evaluate(() => document.querySelectorAll('[data-w1inv="mode"]')[1].click()); await b.page.waitForTimeout(500);
  assert.match(await b.page.textContent('#w1inv-msg'), /review hold/); assert.equal(await b.page.evaluate(() => document.querySelector('[data-w1inv="mode"]:checked').value), 'auto'); await b.page.close();
});

test('ON: choosing "No invoice" shows the door question; Keep changes nothing; Yes sends confirm', { skip }, async () => {
  let mode = 'auto'; const { page, calls } = await open(true, (b) => { if (b.action === 'invoice_mode_set') { if (b.mode === 'none' && !b.confirm) return { json: { ok: false, error: 'needs_confirmation', message: 'Customers will get no invoice. Turn it on?' } }; mode = b.mode; } return { json: { ok: true, mode, modes: MODES } }; });
  await page.evaluate(() => w1InvLoad()); await page.waitForTimeout(400);
  await page.evaluate(() => document.querySelectorAll('[data-w1inv="mode"]')[2].click()); await page.waitForTimeout(400);
  assert.match(await page.textContent('#w1inv-msg'), /no invoice/i);
  await page.evaluate(() => document.querySelector('[data-w1inv="no"]').click()); await page.waitForTimeout(300); assert.equal(await page.evaluate(() => document.querySelector('[data-w1inv="mode"]:checked').value), 'auto');
  await page.evaluate(() => document.querySelectorAll('[data-w1inv="mode"]')[2].click()); await page.waitForTimeout(400);
  await page.evaluate(() => document.querySelector('[data-w1inv="yes"]').click()); await page.waitForTimeout(400);
  assert.deepEqual(calls.filter((c) => c.action === 'invoice_mode_set').pop(), { token: 'test-token', action: 'invoice_mode_set', mode: 'none', confirm: true });
  assert.equal(await page.evaluate(() => document.querySelector('[data-w1inv="mode"]:checked').value), 'none'); await page.close();
});
