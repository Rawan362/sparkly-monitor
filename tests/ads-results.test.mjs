// Run with:  node --test tests/ads-results.test.mjs
// Ads results window (read-only), behind switch W1_ARS (OFF). The ads read door is faked; test data only.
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
test('switch OFF, ASCII, one address, read-only (no write action), no seller id, no currency named, tokens only', () => {
  assert.match(html, /const W1_ARS = \{ flag: false,/);
  const js = html.slice(html.indexOf('w1-ads-results:js:start'), html.indexOf('w1-ads-results:js:end'));
  assert.equal([...js].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok((js.match(/https:\/\/sparklly/g) || []).length === 1 && js.includes('/webhook/seller-ads-read'));
  assert.ok(!/innerHTML|rest\/v1|localStorage|seller_id|chat_id|\b(IQD|USD|EUR|GBP)\b|prepare|confirm/.test(js));
  const css = js.slice(js.indexOf('w1-ads-results:css:start'), js.indexOf('w1-ads-results:css:end'));
  assert.ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(css.replace(/var\([^)]*\)/g, '')));
});
let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await new Promise((resolve) => { const s = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(fs.readFileSync(file)); }); s.listen(0, '127.0.0.1', () => resolve(s)); }); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });
async function open(flag, handler) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } }); const calls = [];
  await page.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (u.includes('/webhook/seller-ads-read')) { const b = JSON.parse(route.request().postData()); calls.push(b); const a = handler ? handler(b) : { status: 503, json: { ok: false, code: 'not_ready' } }; return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json) }); }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(600);
  await page.evaluate((f) => { getValidAuthToken = async function() { return 'test-token'; }; W1_ARS.flag = f; }, flag);
  return { page, calls };
}
const M = (s, c, cp) => ({ spend: s, impressions: 1000, clicks: 50, conversations: c, costPerConversation: cp });
const door = (b) => {
  if (b.action === 'overview') return { json: { ok: true, source: 'marketing', range: b.range, currency: 'KWD', meta: Object.assign({ label: 'Reported by Meta' }, M(12.5, 5, 2.5)), business: b.range === 'yesterday' ? null : { label: 'Your own orders', note: 'Kept apart from Meta.', deliveredOrders: 3, revenue: 90, calculatedProfit: { label: 'Calculated profit', value: 40 } }, businessNote: 'Yesterday is not counted yet.' } };
  if (b.action === 'campaigns') return { json: { ok: true, currency: 'KWD', currencySupported: true, rows: [{ id: '111', name: 'Test campaign', status: 'ACTIVE', level: 'campaign', dailyBudget: 4, lifetimeBudget: null, metrics: M(8, 3, 2.667) }] } };
  if (b.action === 'adsets') return { json: { ok: true, currency: 'KWD', rows: [{ id: '222', name: 'Test ad set', status: 'ACTIVE', level: 'adset', dailyBudget: null, lifetimeBudget: null, parentId: b.parentId, metrics: M(8, 3, 2.667) }] } };
  if (b.action === 'ads') return { json: { ok: true, currency: 'KWD', amountsHiddenReason: { reason: 'x', currency: 'KWD', message: 'Amounts are not shown for this currency.' }, rows: [{ id: '333', name: 'Test ad', status: 'PAUSED', level: 'ad', dailyBudget: null, lifetimeBudget: null, parentId: b.parentId, metrics: M(8, 3, null) }] } };
  if (b.action === 'ad_detail') return { json: { ok: true, currency: 'KWD', ad: { id: b.adId, name: 'Test ad', status: 'PAUSED', metrics: M(8, 3, 2.667), creative: { title: 'Test headline', body: 'Test body', type: 'image', thumbnailUrl: 'javascript:alert(1)' } }, linkedProduct: 'unknown', attribution: 'unknown', orders: null, ordersNote: 'We cannot tell which orders came from this ad.' } };
};
const txt = (page, sel) => page.evaluate((s) => document.querySelector(s).textContent, sel);
test('OFF: no entry, cannot open, no door call', { skip }, async () => { const { page, calls } = await open(false, door); assert.equal(await page.evaluate(() => { w1ArsOpen(); return !!document.getElementById('w1ars-overlay') || !!document.getElementById('w1ars-entry'); }), false); assert.equal(calls.length, 0); await page.close(); });
test('ON: overview shows Meta numbers and own orders apart, in the account currency (3 decimals); drilling sends exactly the door fields and no seller id', { skip }, async () => {
  const { page, calls } = await open(true, door); await page.evaluate(() => w1ArsOpen()); await page.waitForTimeout(500);
  assert.deepEqual(calls[0], { token: 'test-token', action: 'overview', range: 'last_7d' });
  const t = await txt(page, '#w1ars-body'); assert.match(t, /Reported by Meta/); assert.match(t, /12\.500 KWD/); assert.match(t, /Your own orders/); assert.match(t, /Delivered orders/); assert.match(t, /Kept apart from Meta\./);
  await page.evaluate(() => document.querySelector('[data-w1ars="campaigns"]').click()); await page.waitForTimeout(400); assert.deepEqual(calls[1], { token: 'test-token', action: 'campaigns', range: 'last_7d' });
  assert.match(await txt(page, '#w1ars-body'), /Test campaign/); assert.match(await txt(page, '#w1ars-body'), /Daily budget: 4\.000 KWD/);
  await page.evaluate(() => document.querySelector('[data-w1ars="row"]').click()); await page.waitForTimeout(400); assert.deepEqual(calls[2], { token: 'test-token', action: 'adsets', range: 'last_7d', parentId: '111' });
  await page.evaluate(() => document.querySelector('[data-w1ars="row"]').click()); await page.waitForTimeout(400); assert.deepEqual(calls[3], { token: 'test-token', action: 'ads', range: 'last_7d', parentId: '222' });
  assert.match(await txt(page, '#w1ars-body'), /Amounts are not shown for this currency\./);
  await page.evaluate(() => document.querySelector('[data-w1ars="row"]').click()); await page.waitForTimeout(400); assert.deepEqual(calls[4], { token: 'test-token', action: 'ad_detail', range: 'last_7d', adId: '333' });
  const d = await txt(page, '#w1ars-body'); assert.match(d, /Test headline/); assert.match(d, /We cannot tell which orders came from this ad\./); assert.equal(await page.evaluate(() => document.querySelectorAll('#w1ars-body img').length), 0, 'no non-https picture');
  await page.click('#w1ars-back'); await page.waitForTimeout(400); assert.equal(calls[5].action, 'ads'); assert.match(await txt(page, '#w1ars-body'), /Test ad/);
  assert.ok(!JSON.stringify(calls).match(/seller|chat_id/)); await page.close();
});
test('ON: yesterday shows the door note instead of orders; the period choice reloads; Done and X close', { skip }, async () => {
  const { page, calls } = await open(true, door); await page.evaluate(() => w1ArsOpen()); await page.waitForTimeout(400);
  await page.evaluate(() => { const s = document.getElementById('w1ars-range'); s.value = 'yesterday'; s.dispatchEvent(new Event('change')); }); await page.waitForTimeout(400);
  assert.deepEqual(calls[1], { token: 'test-token', action: 'overview', range: 'yesterday' }); assert.match(await txt(page, '#w1ars-body'), /Yesterday is not counted yet\./); assert.ok(!/Delivered orders/.test(await txt(page, '#w1ars-body')));
  await page.click('#w1ars-done'); assert.equal(await page.evaluate(() => document.getElementById('w1ars-overlay').classList.contains('open')), false);
  await page.evaluate(() => w1ArsOpen()); await page.waitForTimeout(300); await page.click('#w1ars-close'); assert.equal(await page.evaluate(() => document.getElementById('w1ars-overlay').classList.contains('open')), false); await page.close();
});
test('ON: refusals say the plain reason and next step; the door not ready says not available yet', { skip }, async () => {
  const a = await open(true, () => ({ json: { ok: false, code: 'notConnected', message: 'x' } })); await a.page.evaluate(() => w1ArsOpen()); await a.page.waitForTimeout(400); assert.match(await txt(a.page, '#w1ars-note'), /Facebook is not connected yet/); await a.page.close();
  const b = await open(true, () => ({ json: { ok: false, code: 'refused', message: 'x', why: 'Meta refused this request.', next: 'Try again tomorrow.' } })); await b.page.evaluate(() => w1ArsOpen()); await b.page.waitForTimeout(400); assert.match(await txt(b.page, '#w1ars-note'), /Meta refused this request\. Try again tomorrow\./); await b.page.close();
  const c = await open(true); await c.page.evaluate(() => w1ArsOpen()); await c.page.waitForTimeout(400); assert.match(await txt(c.page, '#w1ars-note'), /not available yet/); await c.page.close();
});
test('ON: the ad account time zone is named when the door sends it; missing or null shows no line; a note is shown as it is', { skip }, async () => {
  const zone = async (x) => { const { page } = await open(true, (b) => ({ json: Object.assign({}, door(b).json, x) })); await page.evaluate(() => w1ArsOpen()); await page.waitForTimeout(400); const t = await page.evaluate(() => { const z = document.querySelector('.w1ars-zone'); return z ? z.textContent : null; }); await page.close(); return t; };
  assert.equal(await zone({ timeZone: 'Test/Zone' }), "Days are in Test/Zone time, your ad account's time zone."); assert.equal(await zone({}), null); assert.equal(await zone({ timeZone: null }), null); assert.equal(await zone({ timeZone: null, timeZoneNote: 'Test note.' }), 'Test note.');
});
test('ON: an unreadable time zone shows the words of the door and Try again, which asks the same thing again', { skip }, async () => {
  let n = 0; const { page, calls } = await open(true, (b) => (n++ ? door(b) : { json: { ok: false, code: 'timeZoneUnreadable', message: 'Test: zone not read.', why: 'x' } })); await page.evaluate(() => w1ArsOpen()); await page.waitForTimeout(400);
  assert.equal(await txt(page, '#w1ars-note'), 'Test: zone not read.'); await page.evaluate(() => document.querySelector('.w1ars-retry').click()); await page.waitForTimeout(400); assert.deepEqual(calls[1], calls[0]); assert.match(await txt(page, '#w1ars-body'), /Reported by Meta/); assert.equal(await page.evaluate(() => W1_ARS.stack.length), 1); await page.close();
});
test('ON: the first and last day are shown when the door sends them, one day once, nothing when missing or odd', { skip }, async () => {
  const days = async (x) => { const { page } = await open(true, (b) => ({ json: Object.assign({}, door(b).json, { timeZone: 'Test/Zone' }, x) })); await page.evaluate(() => w1ArsOpen()); await page.waitForTimeout(400); const t = await page.evaluate(() => { const z = document.querySelector('.w1ars-days'); return z ? z.textContent : null; }); await page.close(); return t; };
  assert.equal(await days({ since: '2026-01-02', until: '2026-01-08' }), '2026-01-02 to 2026-01-08'); assert.equal(await days({ since: '2026-01-08', until: '2026-01-08' }), '2026-01-08'); assert.equal(await days({}), null); assert.equal(await days({ since: 'x', until: null }), null);
});
