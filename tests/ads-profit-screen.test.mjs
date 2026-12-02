// Run with:  node --test tests/ads-profit-screen.test.mjs
// The Real profit card (Business settings, Ads section): per ad, per product and in total; behind a flag that is OFF in the code. The door is faked: nothing leaves the test.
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

test('the new block and this file are plain ASCII; no seller id, no table address, no innerHTML', () => {
  const s = html.indexOf('w1-ads-profit-screen:js:start'); const e = html.indexOf('w1-ads-profit-screen:js:end');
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


test('every name the screen reads from the door sits in one block: outside W1_PF_DOOR and W1_PF_FIELDS the field names do not appear', () => {
  const s = html.indexOf('w1-ads-profit-screen:js:start'); const e = html.indexOf('w1-ads-profit-screen:js:end');
  const block = html.slice(s, e);
  assert.match(block, /const W1_PF = \{ flag: false,/);
  const stripped = block.replace(/const W1_PF_DOOR = \{[\s\S]*?\};\nconst W1_PF_FIELDS = \{[\s\S]*?\};\n/, '').replace(/\/\/.*$/gm, '');
  for (const n of ['realProfit', 'shippingShare', 'adSpend', 'productCost', 'deliveredOrders', 'pendingOrders', 'refusedOrders', 'costUnknown', 'seller-ads-profit']) assert.ok(!stripped.includes("'" + n + "'") && !stripped.includes(n + ':'), n);
});

const ROW = (o) => Object.assign({ sales: 1000, productCost: 400, shippingShare: 50, adSpend: 100, realProfit: 450, deliveredOrders: 4, pendingOrders: 2, refusedOrders: 1, pendingValue: 300, refusedValue: 120, costUnknown: false }, o || {});
const ANSWER = (over) => Object.assign({ ok: true, currency: 'IQD', total: ROW(), products: [Object.assign({ name: 'Shirt <b>x</b>' }, ROW({ sales: 600, productCost: 200, realProfit: 300 })), Object.assign({ name: 'Hat' }, ROW({ sales: 400, productCost: null, realProfit: 123456, costUnknown: false }))], ads: [Object.assign({ id: '101', name: 'Ad One', product: 'Shirt' }, ROW({ sales: 600, productCost: 200, realProfit: 300 })), Object.assign({ id: '102', name: 'Ad Two', product: null }, ROW({ sales: 0, productCost: 0, shippingShare: 0, adSpend: 40, realProfit: -40, deliveredOrders: 0, pendingOrders: null, refusedOrders: null, pendingValue: null, refusedValue: null }))] }, over || {});
const FLOW = (over) => (b) => (over ? over(b) : { json: ANSWER() });

async function openApp(answer, calls, token, flag) {
  const page = await browser.newPage({ viewport: { width: 420, height: 900 } });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (/\/webhook\/seller-ads-profit$/.test(u)) {
      const body = JSON.parse(route.request().postData() || '{}'); calls.push(body);
      const a = answer(body);
      if (a.abort) return route.abort('connectionrefused');
      return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json || {}) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' });
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));
  await page.goto(base + '/index.html');
  await page.waitForLoadState('load');
  await page.waitForTimeout(800);
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      await page.evaluate(([tok, f]) => {
        SELLER_CHAT_ID = 'seller-test'; W1_PF.flag = f;
        document.getElementById('app').style.display = 'flex';
        document.getElementById('business-tab-content').style.display = 'flex';
        window.getValidAuthToken = async () => tok;
      }, [token === undefined ? 'login-jwt' : token, flag === undefined ? true : flag]);
      break;
    } catch (e) { if (attempt === 5) throw e; await page.waitForTimeout(500); }
  }
  return { page, errors };
}
const load = async (page) => { await page.evaluate(() => w1PfLoad()); };
const visible = (page) => page.$eval('#w1-pf-card', (e) => e.style.display !== 'none').catch(() => false);
const text = (page) => page.$eval('#w1-pf-card', (e) => e.textContent);
const valueOf = (page, scope, label) => page.$eval('[data-w1-pf="' + scope + '"] [data-w1-pf-label="' + label + '"]', (e) => e.textContent);

test('flag OFF (as shipped): nothing is asked and nothing is shown', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW(), calls, undefined, false);
  await page.evaluate(() => loadBizSettings && w1PfLoad());
  assert.equal(calls.length, 0);
  assert.equal(await visible(page), false);
});

test('flag ON: total, each product and each ad show the five labelled lines in the seller\'s currency; the body is token, action and range only; names are text', { skip }, async () => {
  const calls = [];
  const { page, errors } = await openApp(FLOW(), calls);
  await load(page);
  assert.equal(await visible(page), true);
  assert.deepEqual(calls, [{ token: 'login-jwt', action: 'profit', range: 'last_30d' }]);
  for (const label of ['Sales', 'Product cost', 'Shipping fee (your share)', 'Ad spend', 'Real profit', 'Delivered orders']) assert.ok((await text(page)).includes(label), label);
  assert.equal(await valueOf(page, 'total', 'Sales'), '1,000 IQD');
  assert.equal(await valueOf(page, 'total', 'Product cost'), '400 IQD');
  assert.equal(await valueOf(page, 'total', 'Shipping fee (your share)'), '50 IQD');
  assert.equal(await valueOf(page, 'total', 'Ad spend'), '100 IQD');
  assert.equal(await valueOf(page, 'total', 'Real profit'), '450 IQD');
  assert.equal(await page.$$eval('[data-w1-pf="product"]', (l) => l.length), 2);
  assert.equal(await page.$$eval('[data-w1-pf="ad"]', (l) => l.length), 2);
  assert.match(await text(page), /Shirt <b>x<\/b>/); assert.equal(await page.$$eval('#w1-pf-card b', (l) => l.length), 0);
  assert.match(await text(page), /Not linked to a product/);
  assert.equal(await page.$eval('[data-w1-pf="ad"]:last-of-type [data-w1-pf-label="Real profit"]', (e) => e.textContent), '-40 IQD', 'a loss is shown as it is');
  assert.deepEqual(errors, []);
});

test('a missing buy price says "cost unknown" for the cost and no profit is shown: a profit the door sent for that row is not shown, and nothing is filled in', { skip }, async () => {
  const { page } = await openApp(FLOW(), []);
  await load(page);
  const hat = '[data-w1-pf="product"]:nth-of-type(2)';
  const rows = await page.$$eval('[data-w1-pf="product"]', (l) => l.map((e) => e.textContent));
  const hatRow = rows.find((r) => r.startsWith('Hat'));
  assert.match(hatRow, /Product cost\s*cost unknown/); assert.match(hatRow, /Real profit\s*cost unknown, so no profit is shown/);
  assert.ok(!hatRow.includes('123,456') && !hatRow.includes('123456'));
  const withFlag = await openApp(FLOW(() => ({ json: ANSWER({ total: ROW({ productCost: 400, costUnknown: true, realProfit: 999 }) }) })), []);
  await load(withFlag.page);
  assert.equal(await valueOf(withFlag.page, 'total', 'Product cost'), 'cost unknown');
  assert.equal(await valueOf(withFlag.page, 'total', 'Real profit'), 'cost unknown, so no profit is shown');
});

test('pending and refused orders are shown apart, inside "Not counted as profit", with their count and value, and never in the five lines', { skip }, async () => {
  const { page } = await openApp(FLOW(), []);
  await load(page);
  const apart = await page.$eval('[data-w1-pf="total"] [data-w1-pf-apart]', (e) => e.textContent);
  assert.match(apart, /Not counted as profit/); assert.match(apart, /Pending orders2 \(worth 300 IQD\)/); assert.match(apart, /Refused orders1 \(worth 120 IQD\)/);
  const main = await page.$$eval('[data-w1-pf="total"] > div:not([data-w1-pf-apart]) [data-w1-pf-label]', (l) => l.map((e) => e.getAttribute('data-w1-pf-label')));
  assert.deepEqual(main, ['Sales', 'Product cost', 'Shipping fee (your share)', 'Ad spend', 'Real profit', 'Delivered orders']);
  assert.equal(await page.$$eval('[data-w1-pf="ad"]:last-of-type [data-w1-pf-apart]', (l) => l.length), 0, 'no pending or refused numbers: no box');
  assert.equal(await valueOf(page, 'total', 'Real profit'), '450 IQD', 'pending and refused change nothing');
});

test('changing the period asks again with that period; Refresh asks again', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW(), calls);
  await load(page);
  await page.evaluate(() => { const s = document.getElementById('w1-pf-range'); s.value = 'today'; s.dispatchEvent(new Event('change')); });
  await page.waitForTimeout(400);
  assert.equal(calls.pop().range, 'today');
  await page.evaluate(() => document.getElementById('w1-pf-refresh').click());
  await page.waitForTimeout(300);
  assert.equal(calls.length, 2);
});

test('door off (503, 404, 502, not_available, not_ready, refused connection), an odd answer, no login: hidden, one call, no retry; 429 pauses; no seller id', { skip }, async () => {
  for (const a of [{ status: 503, json: { code: 'not_ready' } }, { status: 404 }, { status: 502 }, { json: { ok: false, code: 'not_available' } }, { abort: true }, { json: { ok: true } }, { json: { ok: true, total: 5 } }, { json: { ok: false, code: 'notConnected' } }, { status: 429 }]) {
    const calls = [];
    const { page, errors } = await openApp(() => a, calls);
    await load(page); await load(page);
    assert.equal(await visible(page), false);
    assert.deepEqual(errors, []);
    if (!a.abort && !(a.json && a.json.ok === true) && !(a.json && a.json.code === 'notConnected')) assert.equal(calls.length, 1);
  }
  const calls = [];
  const t = await openApp(FLOW(), calls, null);
  await load(t.page);
  assert.equal(await visible(t.page), false);
  assert.equal(calls.length, 0);
  const c2 = [];
  const u = await openApp(FLOW(), c2);
  await load(u.page);
  for (const c of c2) assert.ok(!('seller_id' in c) && !('chat_id' in c) && !('sellerId' in c));
});

test('with only a total and nothing else the card still shows and says there is nothing to show for the lists', { skip }, async () => {
  const { page } = await openApp(FLOW(() => ({ json: { ok: true, currency: 'IQD', total: ROW() } })), []);
  await load(page);
  assert.equal((await text(page)).split('Nothing to show for this period.').length - 1, 2);
});
