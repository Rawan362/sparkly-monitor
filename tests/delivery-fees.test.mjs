// Run with:  node --test tests/delivery-fees.test.mjs
// The delivery fees window (the seller's own fees by parcel type and shipping company), behind switch W1_FE (OFF). Test data only.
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

test('switch OFF, ASCII, no currency, market or amount hardcoded, one address (the fees door), theme tokens, no table access', () => {
  assert.match(html, /const W1_FE = \{ flag: false,/);
  const js = html.slice(html.indexOf('w1-delivery-fees:js:start'), html.indexOf('w1-delivery-fees:js:end'));
  const css = html.slice(html.indexOf('w1-delivery-fees:css:start'), html.indexOf('w1-delivery-fees:css:end'));
  for (const b of [js, css]) assert.equal([...b].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok(!/\b(IQD|USD|dollar|dinar|iraq|arabic|english|5000|5,000)\b/i.test(js));
  assert.ok((js.match(/https?:\/\//g) || []).length === 1 && js.includes('/webhook/shipping-fees'));
  assert.ok(!/rest\/v1|SUPABASE/.test(js), 'no direct table access');
  assert.ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(css.replace(/var\([^)]*\)/g, '')), 'colours only through tokens');
  assert.ok(!/margin-left|margin-right|padding-left|padding-right|text-align: (left|right)/.test(css));
});

let server; let browser; let base; let on = false;
function makeServer() { return new Promise((resolve) => { const srv = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } let body = fs.readFileSync(file); if (f === '/index.html' && on) body = Buffer.from(body.toString('utf8').replace('const W1_FE = { flag: false', 'const W1_FE = { flag: true')); res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(body); }); srv.listen(0, '127.0.0.1', () => resolve(srv)); }); }
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });
async function open(flag, handler) {
  on = flag; const page = await browser.newPage({ viewport: { width: 900, height: 900 } }); const seen = { bodies: [] };
  await page.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h }); if (u.includes('/webhook/shipping-fees')) { const b = JSON.parse(route.request().postData()); seen.bodies.push(b); const a = handler ? handler(b) : { status: 503, json: { ok: false, error: 'not_available' } }; return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json) }); } return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(500);
  await page.evaluate(() => { getValidAuthToken = async function() { return 'test-token'; }; }); return { page, seen };
}

test('OFF: no button, cannot open', { skip }, async () => {
  const { page } = await open(false); assert.equal(await page.evaluate(() => { w1FeOpen(); return !!document.getElementById('w1fe-overlay') || !!document.getElementById('w1fe-entry'); }), false); await page.close();
});

test('ON: list with the door currency; add, edit, remove and undo send exactly what the seller typed; currency never sent', { skip }, async () => {
  let fees = [{ id: 'f1', parcelType: 'Normal parcel', carrier: 'co1', amount: 1500, currency: 'TST' }, { id: 'f2', parcelType: 'Big parcel', carrier: null, amount: 40, currency: 'TST' }]; let n = 3;
  const { page, seen } = await open(true, (b) => {
    if (b.action === 'list') return { json: { ok: true, fees, currency: 'TST', carriers: [{ key: 'co1', name: 'Test Express' }] } };
    if (b.action === 'add') { if (fees.some((f) => f.parcelType === b.parcelType && f.carrier === b.carrier)) return { json: { ok: false, error: 'duplicate', message: 'x' } }; const f = { id: b.id || 'f' + n++, parcelType: b.parcelType, carrier: b.carrier, amount: b.amount, currency: 'TST' }; fees = [...fees, f]; return { json: { ok: true, fee: f } }; }
    if (b.action === 'edit') { const i = fees.findIndex((f) => f.id === b.id); const prev = fees[i]; fees = fees.map((f) => f.id === b.id ? { ...f, parcelType: b.parcelType, carrier: b.carrier, amount: b.amount } : f); return { json: { ok: true, fee: fees[i], previous: prev } }; }
    if (b.action === 'remove') { const prev = fees.find((f) => f.id === b.id); fees = fees.filter((f) => f.id !== b.id); return { json: { ok: true, previous: prev } }; }
  });
  assert.equal(await page.evaluate(() => { const b = document.getElementById('w1fe-entry'); return !!b && b.parentNode === document.getElementById('w1sh-mount').parentNode; }), true);
  await page.evaluate(() => w1FeOpen()); await page.waitForTimeout(400);
  const items = () => page.evaluate(() => [...document.querySelectorAll('.w1fe-item')].map((i) => i.textContent.replace(/(Edit|Remove)/g, '').trim()));
  const first = await items(); assert.equal(first.length, 2); assert.match(first[0], /Normal parcel/); assert.match(first[0], /1,500 TST/); assert.match(first[0], /Test Express/); assert.match(first[1], /Any company/);
  const h = await page.evaluate(() => [...document.querySelectorAll('#w1fe-box button')].filter((e) => e.offsetParent !== null).map((e) => Math.round(e.getBoundingClientRect().height))); assert.ok(h.every((x) => x >= 44), h.join(','));
  await page.click('#w1fe-addbtn'); await page.click('#w1fe-save'); assert.match(await page.textContent('#w1fe-note'), /Type a parcel type/);
  await page.fill('#w1fe-parcel', 'Small parcel'); await page.fill('#w1fe-amount', '0'); await page.click('#w1fe-save'); assert.match(await page.textContent('#w1fe-note'), /above zero/);
  await page.fill('#w1fe-amount', '12.5'); await page.selectOption('#w1fe-company', 'co1'); await page.click('#w1fe-save'); await page.waitForTimeout(300);
  const add = seen.bodies.find((b) => b.action === 'add'); assert.deepEqual(add, { token: 'test-token', action: 'add', parcelType: 'Small parcel', amount: 12.5, carrier: 'co1' }); assert.equal((await items()).length, 3);
  await page.click('.w1fe-item:nth-child(1) .w1fe-btn:nth-of-type(1)'); await page.fill('#w1fe-amount', '2000'); await page.click('#w1fe-save'); await page.waitForTimeout(300);
  const ed = seen.bodies.find((b) => b.action === 'edit'); assert.deepEqual(ed, { token: 'test-token', action: 'edit', id: 'f1', parcelType: 'Normal parcel', amount: 2000, carrier: 'co1' });
  await page.click('#w1fe-undo'); await page.waitForTimeout(300); const un = seen.bodies.filter((b) => b.action === 'edit')[1]; assert.equal(un.amount, 1500); assert.equal(un.id, 'f1');
  await page.click('.w1fe-item:nth-child(2) .w1fe-btn:nth-of-type(2)'); await page.click('.w1fe-confirm .w1fe-btn:nth-of-type(1)'); await page.waitForTimeout(300);
  assert.deepEqual(seen.bodies.find((b) => b.action === 'remove'), { token: 'test-token', action: 'remove', id: 'f2' }); assert.equal((await items()).length, 2);
  await page.click('#w1fe-undo'); await page.waitForTimeout(300); assert.deepEqual(seen.bodies.filter((b) => b.action === 'add')[1], { token: 'test-token', action: 'add', id: 'f2', parcelType: 'Big parcel', amount: 40, carrier: null }); assert.equal((await items()).length, 3);
  await page.click('#w1fe-addbtn'); await page.fill('#w1fe-parcel', 'Small parcel'); await page.fill('#w1fe-amount', '3'); await page.selectOption('#w1fe-company', 'co1'); await page.click('#w1fe-save'); await page.waitForTimeout(300);
  assert.match(await page.textContent('#w1fe-note'), /already have a fee/);
  assert.ok(seen.bodies.every((b) => !('currency' in b)), 'the web never sends a currency');
  await page.click('#w1fe-done'); assert.equal(await page.evaluate(() => document.getElementById('w1fe-overlay').classList.contains('open')), false);
  await page.close();
});

test('ON: door not live gives a plain note and no Add', { skip }, async () => {
  const { page } = await open(true); await page.evaluate(() => w1FeOpen()); await page.waitForTimeout(400);
  assert.match(await page.textContent('#w1fe-note'), /not available yet/); assert.equal(await page.evaluate(() => document.getElementById('w1fe-addbtn').disabled), true); on = false; await page.close();
});

test('ON: no currency set and other door words give plain sentences', { skip }, async () => {
  for (const [err, re] of [['no_currency', /Set your currency first/], ['too_many', /most delivery fees/]]) {
    const { page } = await open(true, (b) => b.action === 'list' ? { json: { ok: true, fees: [], currency: '', carriers: [] } } : { json: { ok: false, error: err, message: 'x' } });
    await page.evaluate(() => w1FeOpen()); await page.waitForTimeout(400); await page.click('#w1fe-addbtn'); await page.fill('#w1fe-parcel', 'A'); await page.fill('#w1fe-amount', '5'); await page.click('#w1fe-save'); await page.waitForTimeout(300);
    assert.match(await page.textContent('#w1fe-note'), re); await page.close();
  }
  on = false;
});
