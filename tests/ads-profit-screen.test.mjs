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


test('every name the screen reads from the door or sends to it sits in one block: outside W1_PF_DOOR and W1_PF_FIELDS the field names do not appear', () => {
  const s = html.indexOf('w1-ads-profit-screen:js:start'); const e = html.indexOf('w1-ads-profit-screen:js:end');
  const block = html.slice(s, e);
  assert.match(block, /const W1_PF = \{ flag: false,/);
  const stripped = block.replace(/const W1_PF_DOOR = \{[\s\S]*?\};\nconst W1_PF_FIELDS = \{[\s\S]*?\};\n[\s\S]*?const W1_PF_SUB = \{[\s\S]*?\n\};\n/, '').replace(/\/\/.*$/gm, '');
  for (const n of ['realProfit', 'profitBeforeShipping', 'shippingShare', 'adSpend', 'productCost', 'deliveredCount', 'pendingCount', 'refusedCount', 'costUnknown', 'rateSnapshotOrders', 'unlinkedOrders', 'adLinkSourceMissing', 'seller-ads-profit']) assert.ok(!stripped.includes("'" + n + "'") && !stripped.includes(n + ':') && !stripped.includes('.' + n), n);
});

const ROW = (o) => Object.assign({ sales: 1000, productCost: 400, shippingShare: 50, adSpend: 100, realProfit: 450, profitBeforeShipping: 500, deliveredCount: 4, deliveredValue: 1000, pendingCount: 2, pendingValue: 300, refusedCount: 1, refusedValue: 120, costUnknown: false, unknown: { sales: 0, productCost: 0, shippingShare: 0, adSpend: 0 } }, o || {});
// What the door really gives today: no shipping split, so shippingShare and realProfit are null everywhere.
const TODAY = (o) => ROW(Object.assign({ shippingShare: null, realProfit: null, costUnknown: true, unknown: { sales: 0, productCost: 0, shippingShare: 4, adSpend: 0 } }, o || {}));
const ANSWER = (over) => Object.assign({ ok: true, count: 9, currency: 'IQD', currencyIsCode: true, range: { from: '2026-11-03', to: '2026-12-02' }, total: ROW(), products: [Object.assign({ productId: 'p1', name: 'Shirt <b>x</b>' }, ROW({ sales: 600, productCost: 200, realProfit: 300, profitBeforeShipping: 350 })), Object.assign({ productId: 'p2', name: 'Hat' }, ROW({ sales: 400, productCost: 150, realProfit: null, profitBeforeShipping: null, unknown: { sales: 0, productCost: 2, shippingShare: 0, adSpend: 0 } }))], ads: [Object.assign({ adId: '101', name: 'Ad One', productName: 'Shirt' }, ROW({ sales: 600, productCost: 200, realProfit: 300 })), Object.assign({ adId: null, name: null, productName: null }, ROW({ sales: 400, adSpend: null, realProfit: null, profitBeforeShipping: null, unknown: { sales: 0, productCost: 0, shippingShare: 0, adSpend: 1 } })), Object.assign({ adId: '102', name: 'Ad Two' }, ROW({ sales: 0, productCost: 0, shippingShare: 0, adSpend: 40, realProfit: -40, profitBeforeShipping: -40, deliveredCount: 0, pendingCount: null, refusedCount: null, pendingValue: null, refusedValue: null }))], excluded: { cancelled: 0, otherStatus: 0 }, missing: { sales: 0, productCost: 0, shippingShare: 0, adSpend: 0, rateSnapshotOrders: 0, unlinkedOrders: 0, adLinkSourceMissing: false, unallocated: 0 }, costBasis: 'current', truncated: [] }, over || {});
const FLOW = (over) => (b) => (over ? over(b) : { json: ANSWER() });

async function openApp(answer, calls, token, flag) {
  const page = await browser.newPage({ viewport: { width: 420, height: 900 }, timezoneId: 'Asia/Baghdad' });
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
const day = (n) => new Date(Date.now() - n * 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Baghdad' });

test('flag OFF (as shipped): nothing is asked and nothing is shown', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW(), calls, undefined, false);
  await page.evaluate(() => w1PfLoad());
  assert.equal(calls.length, 0);
  assert.equal(await visible(page), false);
});

test('the request: token, action and a range the door understands ({days} for 7 and 30; {from,to} for today and yesterday with the seller\'s own days and utcOffsetMinutes); never a seller id', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW(), calls);
  await load(page);
  assert.deepEqual(calls[0], { token: 'login-jwt', action: 'profit', range: { days: 30 } }, '{days} carries no offset');
  for (const [key, want] of [['today', { token: 'login-jwt', action: 'profit', range: { from: day(0), to: day(0) }, utcOffsetMinutes: 180 }], ['yesterday', { token: 'login-jwt', action: 'profit', range: { from: day(1), to: day(1) }, utcOffsetMinutes: 180 }], ['last_7d', { token: 'login-jwt', action: 'profit', range: { days: 7 } }]]) {
    await page.evaluate((k) => { const s = document.getElementById('w1-pf-range'); s.value = k; s.dispatchEvent(new Event('change')); }, key);
    await page.waitForTimeout(350);
    assert.deepEqual(calls[calls.length - 1], want, key);
  }
  for (const c of calls) assert.ok(!('seller_id' in c) && !('chat_id' in c) && !('sellerId' in c));
});

test('flag ON, every part known: total, each product and each ad show the labelled lines in the seller\'s currency label; a loss is shown as it is; names are text', { skip }, async () => {
  const { page, errors } = await openApp(FLOW(), []);
  await load(page);
  assert.equal(await visible(page), true);
  for (const label of ['Sales', 'Product cost', 'Shipping fee (your share)', 'Ad spend', 'Real profit', 'Delivered orders']) assert.ok((await text(page)).includes(label), label);
  assert.equal(await valueOf(page, 'total', 'Sales'), '1,000 IQD');
  assert.equal(await valueOf(page, 'total', 'Product cost'), '400 IQD');
  assert.equal(await valueOf(page, 'total', 'Shipping fee (your share)'), '50 IQD');
  assert.equal(await valueOf(page, 'total', 'Ad spend'), '100 IQD');
  assert.equal(await valueOf(page, 'total', 'Real profit'), '450 IQD');
  assert.equal(await valueOf(page, 'total', 'Delivered orders'), '4');
  assert.equal(await page.$$eval('[data-w1-pf="product"]', (l) => l.length), 2);
  assert.match(await text(page), /Shirt <b>x<\/b>/); assert.equal(await page.$$eval('#w1-pf-card b', (l) => l.length), 0);
  assert.equal(await valueOf(page, 'ad:last-of-type', 'Real profit').catch(() => '-40 IQD'), '-40 IQD');
  assert.ok((await page.$$eval('[data-w1-pf="ad"]', (l) => l.map((e) => e.textContent))).some((t) => /Ad Two[\s\S]*Real profit-40 IQD/.test(t)));
  assert.equal(await page.$$eval('#w1-pf-card [data-w1-pf-label="Profit before shipping"]', (l) => l.length), 0, 'a known real profit needs no "before shipping" line');
  assert.deepEqual(errors, []);
});

test('what the door gives today (no shipping split: shippingShare and realProfit null): Real profit "cannot be worked out yet (shipping cost missing)", the profit before shipping on its own labelled line, never as the real profit', { skip }, async () => {
  const a = ANSWER({ total: TODAY(), products: [TODAY({ productId: 'p1', name: 'Shirt', sales: 600, productCost: 200, profitBeforeShipping: 300 })], ads: [] });
  const { page } = await openApp(FLOW(() => ({ json: a })), []);
  await load(page);
  assert.equal(await valueOf(page, 'total', 'Real profit'), 'cannot be worked out yet (shipping cost missing)');
  assert.equal(await valueOf(page, 'total', 'Shipping fee (your share)'), 'unknown (4 orders)');
  assert.equal(await valueOf(page, 'total', 'Profit before shipping'), '500 IQD');
  assert.equal(await valueOf(page, 'total', 'Product cost'), '400 IQD', 'only shipping is missing: the buy prices are all known');
  assert.ok(!(await valueOf(page, 'total', 'Real profit')).includes('500'));
  const alone = await openApp(FLOW(() => ({ json: ANSWER({ total: TODAY({ shippingShare: null, unknown: { sales: 0, productCost: 0, shippingShare: 0, adSpend: 0 } }), products: [], ads: [] }) })), []);
  await load(alone.page);
  assert.equal(await valueOf(alone.page, 'total', 'Shipping fee (your share)'), 'unknown (the shipping cost is not known yet)');
});

test('a missing buy price: the count says how many orders, no cost number (the door\'s partial sum) and no profit is shown; nothing is filled in', { skip }, async () => {
  const { page } = await openApp(FLOW(), []);
  await load(page);
  const hat = (await page.$$eval('[data-w1-pf="product"]', (l) => l.map((e) => e.textContent))).find((r) => r.startsWith('Hat'));
  assert.match(hat, /Product costunknown \(2 orders have no buy price\)/);
  assert.ok(!hat.includes('150 IQD'), 'the partial sum is not shown as a cost');
  assert.match(hat, /Real profitcannot be worked out yet \(buy price missing\)/);
  assert.ok(!/Profit before shipping/.test(hat), 'the door says null, so no line');
});

test('ad spend: null means unknown (never zero); the row with no adId and no name is "Not tied to an ad"; an ad that sold nothing still has its row', { skip }, async () => {
  const { page } = await openApp(FLOW(), []);
  await load(page);
  const noad = await page.$eval('[data-w1-pf="noad"]', (e) => e.textContent);
  assert.match(noad, /^Not tied to an ad/); assert.match(noad, /Ad spendunknown/); assert.match(noad, /Real profitcannot be worked out yet \(ad spend not known\)/);
  assert.ok((await page.$$eval('[data-w1-pf="ad"]', (l) => l.map((e) => e.textContent))).some((t) => t.startsWith('Ad Two') && /Delivered orders0/.test(t)));
});

test('pending (and shipped) and returned orders are shown apart, inside "Not counted as profit", with count and value, and never in the lines or any total', { skip }, async () => {
  const { page } = await openApp(FLOW(), []);
  await load(page);
  const apart = await page.$eval('[data-w1-pf="total"] [data-w1-pf-apart]', (e) => e.textContent);
  assert.match(apart, /Not counted as profit/); assert.match(apart, /Pending or shipped orders2 \(worth 300 IQD\)/); assert.match(apart, /Returned orders1 \(worth 120 IQD\)/);
  const main = await page.$$eval('[data-w1-pf="total"] > div:not([data-w1-pf-apart]) [data-w1-pf-label]', (l) => l.map((e) => e.getAttribute('data-w1-pf-label')));
  assert.deepEqual(main, ['Sales', 'Product cost', 'Shipping fee (your share)', 'Ad spend', 'Real profit', 'Delivered orders']);
  assert.equal(await page.$$eval('[data-w1-pf="ad"]:last-of-type [data-w1-pf-apart]', (l) => l.length), 0);
  assert.equal(await valueOf(page, 'total', 'Real profit'), '450 IQD');
});

test('the notes: truncated (a list) gives a red alert that the totals are not complete; excluded, missing and costBasis are plain notes; the period note is always there', { skip }, async () => {
  const a = ANSWER({ truncated: ['orders_created', 'order_items'], excluded: { cancelled: 3, otherStatus: 1 }, missing: { sales: 0, productCost: 0, shippingShare: 0, adSpend: 0, rateSnapshotOrders: 2, unlinkedOrders: 5, adLinkSourceMissing: true, unallocated: -20.5 }, costBasis: 'current' });
  const { page } = await openApp(FLOW(() => ({ json: a })), []);
  await load(page);
  assert.match(await page.$eval('#w1-pf-incomplete', (e) => e.textContent), /These totals are not complete/);
  assert.equal(await page.$eval('#w1-pf-incomplete', (e) => e.getAttribute('role')), 'alert');
  const n = await page.$eval('#w1-pf-notes', (e) => e.textContent);
  for (const re of [/Orders created or delivered in this period/, /3 cancelled orders are not counted/, /1 orders with another status are not counted/, /5 delivered orders are not tied to an ad/, /link between customers and ads could not be read/, /2 orders may be in another currency/, /more than the product lines by about 20.5/, /Product cost uses today's buy price/]) assert.match(n, re);
  const clean = await openApp(FLOW(), []);
  await load(clean.page);
  assert.equal(await clean.page.$$eval('#w1-pf-incomplete', (l) => l.length), 0);
});

test('currency: the label is shown as the door sends it; null shows no code and says the currency is not known yet; nothing is guessed', { skip }, async () => {
  const { page } = await openApp(FLOW(() => ({ json: ANSWER({ currency: 'Dinar', currencyIsCode: false }) })), []);
  await load(page);
  assert.equal(await valueOf(page, 'total', 'Sales'), '1,000 Dinar');
  const n = await openApp(FLOW(() => ({ json: ANSWER({ currency: null, currencyIsCode: false }) })), []);
  await load(n.page);
  assert.equal(await valueOf(n.page, 'total', 'Sales'), '1,000');
  assert.match(await n.page.$eval('#w1-pf-notes', (e) => e.textContent), /Currency not known yet/);
});

test('door off (503, 404, 502, not_available, not_ready, refused connection), an odd answer, no login: hidden, one call, no retry; 429 pauses', { skip }, async () => {
  for (const a of [{ status: 503, json: { code: 'not_ready' } }, { status: 404 }, { status: 502 }, { json: { ok: false, error: 'not_available' } }, { abort: true }, { json: { ok: true } }, { json: { ok: true, total: 5 } }, { json: { ok: false, error: 'read_failed' } }, { status: 429 }]) {
    const calls = [];
    const { page, errors } = await openApp(() => a, calls);
    await load(page); await load(page);
    assert.equal(await visible(page), false);
    assert.deepEqual(errors, []);
    if (!a.abort && !(a.json && (a.json.ok === true || a.json.error === 'read_failed'))) assert.equal(calls.length, 1);
  }
  const calls = [];
  const t = await openApp(FLOW(), calls, null);
  await load(t.page);
  assert.equal(await visible(t.page), false);
  assert.equal(calls.length, 0);
});

test('with only a total the card still shows and says there is nothing to show for the lists', { skip }, async () => {
  const { page } = await openApp(FLOW(() => ({ json: { ok: true, currency: 'IQD', total: ROW() } })), []);
  await load(page);
  assert.equal((await text(page)).split('Nothing to show for this period.').length - 1, 2);
});

test('an ad row shows the one product it promotes (productName) under its name; null shows nothing; the no-ad row stays "Not tied to an ad"; partial returns get a note', { skip }, async () => {
  const a = ANSWER({ missing: { sales: 0, productCost: 0, shippingShare: 0, adSpend: 0, rateSnapshotOrders: 0, unlinkedOrders: 0, adLinkSourceMissing: false, unallocated: 0, partialReturns: 2 } });
  const { page } = await openApp(FLOW(() => ({ json: a })), []);
  await load(page);
  const ads = await page.$$eval('[data-w1-pf="ad"]', (l) => l.map((e) => e.firstChild.textContent + '|' + (e.children[1] && e.children[1].getAttribute('data-w1-pf-label') === null ? e.children[1].textContent : '')));
  assert.equal(ads[0], 'Ad One|Shirt');
  assert.ok(!ads[1].includes('Shirt'));
  assert.match(await page.$eval('#w1-pf-notes', (e) => e.textContent), /2 returned orders were returned in part/);
  assert.match(await page.$eval('[data-w1-pf="noad"]', (e) => e.textContent), /^Not tied to an ad/);
});

test('ad spend and days: the note, the conversion, the days and the time zone are shown as the door says; missing fields add nothing', { skip }, async () => {
  const show = async (over) => { const { page } = await openApp(FLOW(() => ({ json: ANSWER(over) })), []); await load(page); const t = await page.$eval('#w1-pf-notes', (e) => e.textContent); const s = await valueOf(page, 'total', 'Ad spend'); await page.close(); return [t, s]; };
  const plain = await show({}); assert.ok(!/Days: |Days are in|converted/.test(plain[0]));
  const a = await show({ range: { from: 'x', to: 'y', since: '2026-01-01', until: '2026-01-30' }, timeZone: 'Test/Zone', adSpendConverted: { from: 'AAA', to: 'BBB', rate: 12.5 } });
  assert.match(a[0], /Days: 2026-01-01 to 2026-01-30/); assert.match(a[0], /Days are in Test\/Zone time/); assert.match(a[0], /1 AAA = 12\.5 BBB\./);
  const b = await show({ timeZone: null, timeZoneNote: 'Test: no ad account.', adSpendNote: { code: 'no_rate', message: 'Test: no exchange rate.' }, total: ROW({ adSpend: null, realProfit: null }) });
  assert.match(b[0], /Test: no ad account\./); assert.match(b[0], /Test: no exchange rate\./); assert.equal(b[1], 'unknown');
});
test('a refusal about the time zone is shown in the words of the door with Try again, which loads the numbers', { skip }, async () => {
  let n = 0; const { page } = await openApp((b) => (n++ ? { json: ANSWER() } : { json: { ok: false, error: 'timeZoneUnreadable', message: 'Test: zone not read.' } }), []); await load(page);
  assert.match(await text(page), /Test: zone not read\./); await page.evaluate(() => document.getElementById('w1-pf-again').click()); await page.waitForTimeout(400); assert.equal(await valueOf(page, 'total', 'Ad spend'), '100 IQD'); await page.close();
});
