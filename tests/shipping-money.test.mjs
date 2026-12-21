// Run with:  node --test tests/shipping-money.test.mjs
// The shipping money card on an order and the monthly money window, behind switch W1_SM (OFF). The door is faked; test data only.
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

test('switch OFF, ASCII, one address, no direct table access, no currency or carrier or market named, theme tokens', () => {
  assert.match(html, /const W1_SM = \{ flag: false,/);
  const js = html.slice(html.indexOf('w1-shipping-money:js:start'), html.indexOf('w1-shipping-money:js:end'));
  const css = js.slice(js.indexOf('w1-shipping-money:css:start'), js.indexOf('w1-shipping-money:css:end'));
  assert.equal([...js].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok((js.match(/https?:\/\//g) || []).length === 1 && js.includes('/webhook/shipping-money'));
  assert.ok(!/innerHTML|rest\/v1|SUPABASE|localStorage/.test(js));
  assert.ok(!/IQD|USD|dollar|dinar|iraq|alwaseet|\b5000\b|5,000/i.test(js));
  assert.ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(css.replace(/var\([^)]*\)/g, '')), 'colours only through tokens');
  assert.ok(!/margin-left|margin-right|padding-left|padding-right|text-align: (left|right)/.test(css));
});

let server; let browser; let base; let on = false;
function makeServer() { return new Promise((resolve) => { const srv = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } let body = fs.readFileSync(file); if (f === '/index.html' && on) body = Buffer.from(body.toString('utf8').replace('const W1_SM = { flag: false', 'const W1_SM = { flag: true')); res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(body); }); srv.listen(0, '127.0.0.1', () => resolve(srv)); }); }
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });
async function open(flag, handler) {
  on = flag; const page = await browser.newPage({ viewport: { width: 900, height: 900 } }); const seen = { bodies: [] };
  await page.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (u.includes('/webhook/shipping-money')) { const b = JSON.parse(route.request().postData()); seen.bodies.push(b); const a = handler ? handler(b) : { status: 503, json: { ok: false } }; return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json) }); }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(500);
  await page.evaluate(() => { getValidAuthToken = async function() { return 'test-token'; }; }); return { page, seen };
}
const ORDER = (over) => Object.assign({ orderId: 'o1', currency: 'TST', expectedFee: '50', carrierFee: '75', difference: '25', collected: '1000', owedToSeller: '925', isFinal: false, changeNote: [{ from: '50', to: '75', date: '2026-01-02' }], payoutGap: true, payoutGapAmount: '10', whoBearsExtra: 'asked' }, over || {});

test('OFF: no entry button, no order card, no call to the door', { skip }, async () => {
  const { page, seen } = await open(false);
  assert.equal(await page.evaluate(() => !!document.getElementById('w1sm-entry')), false);
  await page.evaluate(() => { w1SmAttach('o1'); w1SmOpen(); }); await page.waitForTimeout(300);
  assert.equal(seen.bodies.length, 0); assert.equal(await page.evaluate(() => !!document.getElementById('w1sm-order') || !!document.getElementById('w1sm-overlay')), false); await page.close();
});

test('ON: the order card shows expected vs carrier fee, the plain change note, the gap flag and not-final; the extra is asked with two buttons and saved only after the tap', { skip }, async () => {
  const { page, seen } = await open(true, (b) => b.action === 'orderMoney' ? { json: ORDER() } : b.action === 'setWhoBears' ? { json: { ok: true } } : { json: { ok: false } });
  await page.evaluate(() => { document.getElementById('order-detail-fields').innerHTML = '<p>existing</p>'; w1SmAttach('o1'); }); await page.waitForTimeout(500);
  assert.deepEqual(seen.bodies[0], { token: 'test-token', action: 'orderMoney', orderId: 'o1' });
  const t = await page.evaluate(() => document.getElementById('w1sm-order').textContent);
  assert.match(t, /Fee you expected50 TST/); assert.match(t, /Fee the carrier charged75 TST/); assert.match(t, /Difference25 TST/); assert.match(t, /Not final yet/);
  assert.match(t, /The carrier changed the shipping fee from 50 TST to 75 TST on 2026-01-02\./); assert.match(t, /payout does not match/); assert.match(t, /Gap: 10 TST/); assert.match(t, /Who pays the extra\?/);
  assert.equal(seen.bodies.length, 1, 'nothing is saved before the tap');
  assert.equal(await page.evaluate(() => document.getElementById('order-detail-fields').lastChild.textContent), 'existing');
  await page.evaluate(() => document.querySelectorAll('[data-w1sm="bears"]')[1].click()); await page.waitForTimeout(400);
  assert.deepEqual(seen.bodies[1], { token: 'test-token', action: 'setWhoBears', orderId: 'o1', choice: 'customer' });
  assert.match(await page.evaluate(() => document.getElementById('w1sm-order').textContent), /The customer pays the extra\./); assert.equal(await page.evaluate(() => document.querySelectorAll('[data-w1sm="bears"]').length), 0);
  await page.close();
});

test('ON: a final order with no change shows Final and no question; a refusal shows the door reason in plain words', { skip }, async () => {
  const a = await open(true, () => ({ json: ORDER({ isFinal: true, changeNote: [], payoutGap: false, difference: '0', whoBearsExtra: null }) }));
  await a.page.evaluate(() => w1SmAttach('o1')); await a.page.waitForTimeout(400);
  const t = await a.page.evaluate(() => document.getElementById('w1sm-order').textContent); assert.match(t, /Final/); assert.doesNotMatch(t, /Who pays|Difference|Not final/); await a.page.close();
  const b = await open(true, () => ({ json: { ok: false, reason: 'This order has no carrier parcel yet.' } }));
  await b.page.evaluate(() => w1SmAttach('o1')); await b.page.waitForTimeout(400);
  assert.match(await b.page.evaluate(() => document.getElementById('w1sm-order').textContent), /no carrier parcel yet/); await b.page.close();
  const c = await open(true); await c.page.evaluate(() => w1SmAttach('o1')); await c.page.waitForTimeout(400);
  assert.match(await c.page.evaluate(() => document.getElementById('w1sm-order').textContent), /not available yet/); await c.page.close();
});

test('ON: the month window lists the money lines in the door currency and says how many orders are not final; Done closes', { skip }, async () => {
  const { page, seen } = await open(true, (b) => ({ json: { currency: 'TST', sales: '1000', productCost: '400', finalShippingFees: '100', adSpend: '50', heldByCarrier: '200', realProfit: '450', notFinalCount: 3 } }));
  assert.equal(await page.evaluate(() => !!document.getElementById('w1sm-entry')), true);
  await page.evaluate(() => w1SmOpen()); await page.waitForTimeout(500);
  assert.match(seen.bodies[0].month, /^\d{4}-\d{2}$/); assert.equal(seen.bodies[0].action, 'month');
  const t = await page.evaluate(() => document.getElementById('w1sm-data').textContent);
  for (const [l, v] of [['Sales', '1000'], ['Product cost', '400'], ['Final shipping fees', '100'], ['Ad spend', '50'], ['Money the carrier still holds', '200'], ['Real profit', '450']]) assert.ok(t.includes(l + v + ' TST'), l);
  assert.match(t, /3 orders are still in transit and not final\./);
  await page.fill('#w1sm-month', '2026-01'); await page.waitForTimeout(400); assert.equal(seen.bodies[1].month, '2026-01');
  await page.click('#w1sm-done'); assert.equal(await page.evaluate(() => document.getElementById('w1sm-overlay').classList.contains('open')), false); await page.close();
});
