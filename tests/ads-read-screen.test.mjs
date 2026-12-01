// Run with:  node --test tests/ads-read-screen.test.mjs
// The Ad results card (Business settings, Ads section): overview, campaigns, ad sets, ads, one ad. The door is faked: nothing leaves the test.
// Browser tests are skipped when Playwright is not installed (it is installed in CI). The static checks always run. Fixed text only: no real data.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let chromium = null;
try { chromium = createRequire(import.meta.url)('playwright').chromium; } catch (e) {
  try { chromium = createRequire('/opt/node-tools/node_modules/')('playwright').chromium; } catch (e2) { chromium = null; }
}
const skip = chromium ? false : 'Playwright is not installed';
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

test('the new block and this file are plain ASCII; no seller id, no table address, no write', () => {
  const s = html.indexOf('w1-ads-read-screen:js:start'); const e = html.indexOf('w1-ads-read-screen:js:end');
  assert.ok(s > 0 && e > s);
  const block = html.slice(s, e);
  for (const t of [block, fs.readFileSync(fileURLToPath(import.meta.url), 'utf8')]) assert.equal([...t].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok(!/\/rest\/v1\//.test(block));
  assert.ok(!/seller_id|chat_id|innerHTML/.test(block.replace(/\/\/.*$/gm, '')));
});

function makeServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0];
      const file = path.join(root, f);
      if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' });
      res.end(fs.readFileSync(file));
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}
let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

const M = (spend, conv) => ({ spend, impressions: 1000, clicks: 50, conversations: conv, costPerConversation: conv ? spend / conv : null });
const OVERVIEW = { ok: true, source: 'marketing', range: 'last_7d', currency: 'USD', meta: { label: 'Reported by Meta (not confirmed by your orders)', ...M(100, 10) },
  business: { label: 'Your own delivered orders (confirmed). Pending orders are not counted', deliveredOrders: 4, revenue: 400, costsComplete: false, calculatedProfit: { label: 'Calculated: revenue minus known product costs minus Meta ad spend', value: 120 } } };
const CAMPAIGNS = { ok: true, range: 'last_7d', level: 'campaign', label: 'Reported by Meta (not confirmed by your orders)', rows: [{ id: '111', name: 'Camp <b>One</b>', status: 'ACTIVE', level: 'campaign', dailyBudget: 20, lifetimeBudget: null, parentId: null, metrics: M(60, 6) }] };
const ADSETS = { ok: true, range: 'last_7d', level: 'adset', rows: [{ id: '222', name: 'Set A', status: 'ACTIVE', level: 'adset', dailyBudget: null, metrics: M(30, 3) }] };
const ADS = { ok: true, range: 'last_7d', level: 'ad', rows: [{ id: '333', name: 'Ad X', status: 'PAUSED', level: 'ad', dailyBudget: null, metrics: M(10, 1) }] };
const DETAIL = { ok: true, range: 'last_7d', label: 'Reported by Meta (not confirmed by your orders)', ad: { id: '333', name: 'Ad X', status: 'PAUSED', metrics: M(10, 1), creative: { type: 'image', title: 'Big sale', body: 'Come today', thumbnailUrl: 'https://img.test/a.png' } }, linkedProduct: 'unknown', attribution: 'unknown', orders: null, ordersNote: 'This ad is not linked to a product, so no orders or profit are shown. Nothing is guessed.' };
const FLOW = (b) => ({ json: ({ overview: OVERVIEW, campaigns: CAMPAIGNS, adsets: ADSETS, ads: ADS, ad_detail: DETAIL }[b.action]) || { ok: false, code: 'unknown', message: 'x' } });

async function openApp(answer, calls, token) {
  const page = await browser.newPage({ viewport: { width: 420, height: 900 } });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (/\/webhook\/seller-ads-read$/.test(u)) {
      const body = JSON.parse(route.request().postData() || '{}');
      calls.push(body);
      const a = answer(body, calls.length);
      if (a.abort) return route.abort('connectionrefused');
      return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json || {}) });
    }
    if (u.startsWith('https://img.test/')) return route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('iVBORw0KGgo=', 'base64') });
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' });
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));
  await page.goto(base + '/index.html');
  await page.waitForLoadState('load');
  await page.waitForTimeout(800);
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      await page.evaluate((tok) => {
        SELLER_CHAT_ID = 'seller-test';
        document.getElementById('app').style.display = 'flex';
        document.getElementById('business-tab-content').style.display = 'flex';
        window.getValidAuthToken = async () => tok;
      }, token === undefined ? 'login-jwt' : token);
      break;
    } catch (e) { if (attempt === 5) throw e; await page.waitForTimeout(500); }
  }
  return { page, errors };
}
const tap = (page, sel) => page.evaluate((q) => document.querySelector(q).click(), sel);
const show = async (page) => { await page.evaluate(() => w1ArShow()); };
const visible = (page) => page.$eval('#w1-ar-card', (e) => e.style.display !== 'none').catch(() => false);
const text = (page) => page.$eval('#w1-ar-card', (e) => e.textContent);
const acts = (calls, a) => calls.filter((c) => c.action === a);

test('nothing is shown or asked before the first read', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW, calls);
  assert.equal(await visible(page), false);
});

test('overview: exact body, labels kept, profit not certain note shown', { skip }, async () => {
  const calls = [];
  const { page, errors } = await openApp(FLOW, calls);
  await show(page);
  assert.equal(await visible(page), true);
  assert.deepEqual(acts(calls, 'overview').pop(), { token: 'login-jwt', action: 'overview', range: 'last_7d' });
  const t = await text(page);
  assert.match(t, /Reported by Meta \(not confirmed by your orders\)/);
  assert.match(t, /Your own delivered orders \(confirmed\)/);
  assert.match(t, /Calculated: revenue minus known product costs/);
  assert.match(t, /profit is not certain/);
  assert.match(t, /USD/);
  assert.deepEqual(errors, []);
});

test('drill down: campaigns, ad sets (parentId), ads (parentId), one ad (adId); Back goes up; names are text only', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW, calls);
  await show(page);
  await tap(page, '[data-w1-ar="Campaigns"]');
  await page.waitForFunction(() => /Camp/.test(document.getElementById('w1-ar-card').textContent));
  assert.equal(await page.$$eval('#w1-ar-card b', (l) => l.length), 0);
  assert.match(await text(page), /Camp <b>One<\/b>/);
  await tap(page, '[data-w1-ar="Ad sets"]');
  await page.waitForFunction(() => /Set A/.test(document.getElementById('w1-ar-card').textContent));
  assert.deepEqual(acts(calls, 'adsets'), [{ token: 'login-jwt', action: 'adsets', range: 'last_7d', parentId: '111' }]);
  await tap(page, '[data-w1-ar="Ads"]');
  await page.waitForFunction(() => /Ad X/.test(document.getElementById('w1-ar-card').textContent));
  assert.deepEqual(acts(calls, 'ads'), [{ token: 'login-jwt', action: 'ads', range: 'last_7d', parentId: '222' }]);
  await tap(page, '[data-w1-ar="Open"]');
  await page.waitForFunction(() => /Big sale/.test(document.getElementById('w1-ar-card').textContent));
  assert.deepEqual(acts(calls, 'ad_detail'), [{ token: 'login-jwt', action: 'ad_detail', range: 'last_7d', adId: '333' }]);
  assert.match(await text(page), /Not linked to a product/);
  assert.match(await text(page), /Nothing is guessed/);
  assert.equal(await page.$$eval('#w1-ar-card img', (l) => l.length), 1);
  await tap(page, '[data-w1-ar="Back"]');
  await page.waitForFunction(() => /Ad X/.test(document.getElementById('w1-ar-card').textContent) && !/Big sale/.test(document.getElementById('w1-ar-card').textContent));
});

test('changing the period asks again with that period', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW, calls);
  await show(page);
  await page.evaluate(() => { const s = document.getElementById('w1-ar-range'); s.value = 'today'; s.dispatchEvent(new Event('change')); });
  await page.waitForFunction(() => true);
  await page.waitForTimeout(300);
  assert.equal(acts(calls, 'overview').pop().range, 'today');
});

test('a thumbnail that is not https is not loaded', { skip }, async () => {
  const calls = [];
  const bad = JSON.parse(JSON.stringify(DETAIL)); bad.ad.creative.thumbnailUrl = 'javascript:alert(1)';
  const { page } = await openApp((b) => (b.action === 'ad_detail' ? { json: bad } : FLOW(b)), calls);
  await show(page);
  await tap(page, '[data-w1-ar="Campaigns"]'); await page.waitForFunction(() => /Camp/.test(document.getElementById('w1-ar-card').textContent));
  await tap(page, '[data-w1-ar="Ad sets"]'); await page.waitForFunction(() => /Set A/.test(document.getElementById('w1-ar-card').textContent));
  await tap(page, '[data-w1-ar="Ads"]'); await page.waitForFunction(() => /Ad X/.test(document.getElementById('w1-ar-card').textContent));
  await tap(page, '[data-w1-ar="Open"]'); await page.waitForFunction(() => /Big sale/.test(document.getElementById('w1-ar-card').textContent));
  assert.equal(await page.$$eval('#w1-ar-card img', (l) => l.length), 0);
});

test('a linked ad shows its product, the orders block and the caution', { skip }, async () => {
  const calls = [];
  const linked = JSON.parse(JSON.stringify(DETAIL));
  linked.linkedProduct = 'Shirt'; linked.ordersNote = undefined;
  linked.orders = { label: 'Your own delivered orders (confirmed). Pending orders are not counted', caution: 'These are all delivered orders of the linked product in the range. They are not proven to come from this ad.', deliveredOrders: 2, revenue: 50, costsComplete: true, calculatedProfit: { value: 20 } };
  const { page } = await openApp((b) => (b.action === 'ad_detail' ? { json: linked } : FLOW(b)), calls);
  await show(page);
  await tap(page, '[data-w1-ar="Campaigns"]'); await page.waitForFunction(() => /Camp/.test(document.getElementById('w1-ar-card').textContent));
  await tap(page, '[data-w1-ar="Ad sets"]'); await page.waitForFunction(() => /Set A/.test(document.getElementById('w1-ar-card').textContent));
  await tap(page, '[data-w1-ar="Ads"]'); await page.waitForFunction(() => /Ad X/.test(document.getElementById('w1-ar-card').textContent));
  await tap(page, '[data-w1-ar="Open"]'); await page.waitForFunction(() => /Shirt/.test(document.getElementById('w1-ar-card').textContent));
  assert.match(await text(page), /not proven to come from this ad/);
  assert.doesNotMatch(await text(page), /profit is not certain/);
});

test('door off (503, 404, 502, not_available, refused connection): card stays hidden, one call, no retry', { skip }, async () => {
  for (const a of [{ status: 503, json: { code: 'not_ready' } }, { status: 404 }, { status: 502 }, { json: { ok: false, code: 'not_available' } }, { abort: true }]) {
    const calls = [];
    const { page, errors } = await openApp(() => a, calls);
    await show(page); await show(page);
    assert.equal(await visible(page), false);
    if (!a.abort) assert.equal(calls.length, 1);
    assert.deepEqual(errors, []);
  }
});

test('not connected or no ad account on the first read: card stays hidden', { skip }, async () => {
  for (const code of ['notConnected', 'noAccount', 'login']) {
    const calls = [];
    const { page } = await openApp(() => ({ json: { ok: false, code, message: 'x' } }), calls);
    await show(page);
    assert.equal(await visible(page), false);
  }
});

test('no login: hidden and no call', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW, calls, null);
  await show(page);
  assert.equal(await visible(page), false);
  assert.equal(calls.length, 0);
});

test('a refusal inside the card is shown in plain words and the card stays; 429 pauses and is not resent', { skip }, async () => {
  let calls = [];
  let t = await openApp((b) => (b.action === 'campaigns' ? { json: { ok: false, code: 'unavailable', message: 'door words' } } : FLOW(b)), calls);
  await show(t.page);
  await tap(t.page, '[data-w1-ar="Campaigns"]');
  await t.page.waitForFunction(() => /Facebook did not answer/.test(document.getElementById('w1-ar-msg').textContent));
  assert.equal(await visible(t.page), true);
  assert.doesNotMatch(await text(t.page), /door words/);
  calls = [];
  t = await openApp((b) => (b.action === 'campaigns' ? { status: 429 } : FLOW(b)), calls);
  await show(t.page);
  await tap(t.page, '[data-w1-ar="Campaigns"]');
  await t.page.waitForFunction(() => /Too many tries/.test(document.getElementById('w1-ar-msg').textContent));
  await show(t.page);
  assert.equal(acts(calls, 'campaigns').length, 1);
});

test('no body ever carries a seller id or chat id', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW, calls);
  await show(page);
  await tap(page, '[data-w1-ar="Campaigns"]');
  await page.waitForFunction(() => /Camp/.test(document.getElementById('w1-ar-card').textContent));
  for (const c of calls) assert.ok(!('seller_id' in c) && !('chat_id' in c) && !('sellerId' in c));
});

test('the Approved changes screen can add its buttons to each row through w1ArRowExtra; without it nothing is added', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW, calls);
  await page.evaluate(() => { window.w1ArRowExtra = (item, row, action) => { const b = document.createElement('button'); b.setAttribute('data-extra', row.id + ':' + action); item.appendChild(b); }; });
  await show(page);
  await tap(page, '[data-w1-ar="Campaigns"]');
  await page.waitForFunction(() => /Camp/.test(document.getElementById('w1-ar-card').textContent));
  assert.equal(await page.$$eval('[data-extra="111:campaigns"]', (l) => l.length), 1);
  const { page: p2 } = await openApp(FLOW, []);
  await show(p2);
  await tap(p2, '[data-w1-ar="Campaigns"]');
  await p2.waitForFunction(() => /Camp/.test(document.getElementById('w1-ar-card').textContent));
  assert.equal(await p2.$$eval('[data-extra]', (l) => l.length), 0);
});

test('amountsHiddenReason: the door\'s message is shown as it is in a visible note on the lists and on one ad, and each hidden budget reads unknown; when it is null nothing changes', { skip }, async () => {
  const MSG = "Amounts are not shown for this currency (IQD): it is not on Meta's list of supported ad currencies.";
  const hidden = { reason: 'currency_not_on_meta_list', currency: 'IQD', message: MSG };
  const flow = (h) => (b) => {
    if (b.action === 'campaigns') return { json: { ...CAMPAIGNS, amountsHiddenReason: h, rows: [{ ...CAMPAIGNS.rows[0], dailyBudget: h ? null : 20 }] } };
    if (b.action === 'adsets') return { json: { ...ADSETS, amountsHiddenReason: h } };
    if (b.action === 'ads') return { json: { ...ADS, amountsHiddenReason: h } };
    if (b.action === 'ad_detail') return { json: { ...DETAIL, amountsHiddenReason: h } };
    return FLOW(b);
  };
  const { page } = await openApp(flow(hidden), []);
  await show(page);
  await tap(page, '[data-w1-ar="Campaigns"]');
  await page.waitForFunction(() => /Camp/.test(document.getElementById('w1-ar-card').textContent));
  assert.equal(await page.$eval('#w1-ar-hidden', (e) => e.textContent), MSG);
  assert.equal(await page.$eval('#w1-ar-hidden', (e) => e.getAttribute('role')), 'note');
  assert.match(await text(page), /Daily budget: unknown \(not shown for this currency\)/);
  await tap(page, '[data-w1-ar="Ad sets"]'); await page.waitForFunction(() => /Set A/.test(document.getElementById('w1-ar-card').textContent));
  assert.equal(await page.$eval('#w1-ar-hidden', (e) => e.textContent), MSG);
  await tap(page, '[data-w1-ar="Ads"]'); await page.waitForFunction(() => /Ad X/.test(document.getElementById('w1-ar-card').textContent));
  assert.equal(await page.$eval('#w1-ar-hidden', (e) => e.textContent), MSG);
  await tap(page, '[data-w1-ar="Open"]'); await page.waitForFunction(() => /Big sale/.test(document.getElementById('w1-ar-card').textContent));
  assert.equal(await page.$eval('#w1-ar-hidden', (e) => e.textContent), MSG);
  assert.match(await text(page), /Daily budget: unknown/);
  assert.match(await text(page), /Spent/);
  const { page: p2 } = await openApp(flow(null), []);
  await show(p2);
  await tap(p2, '[data-w1-ar="Campaigns"]'); await p2.waitForFunction(() => /Camp/.test(document.getElementById('w1-ar-card').textContent));
  assert.equal(await p2.$$eval('#w1-ar-hidden', (l) => l.length), 0);
  assert.match(await text(p2), /Daily budget: 20/);
  assert.doesNotMatch(await text(p2), /not shown for this currency/);
});
