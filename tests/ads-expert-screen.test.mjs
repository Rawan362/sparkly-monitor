// Run with:  node --test tests/ads-expert-screen.test.mjs
// The Ads advice card (Business settings, Ads section): the ads expert report, read and advise only. The door is faked: nothing leaves the test.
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
  const s = html.indexOf('w1-ads-expert-screen:js:start'); const e = html.indexOf('w1-ads-expert-screen:js:end');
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

const REPORT = {
  currency: 'USD', windowDays: 30,
  labels: { fact: 'Reported by Meta, or confirmed by your delivered orders.', calculated: 'Arithmetic on facts.', estimate: 'Depends on the ad-to-product link, which is not proof.', recommendation: 'Advice only. Nothing changes until you press the confirm button on the exact action.' },
  assumptions: ['Orders and ads use the same currency.', 'Only delivered orders count.'],
  totals: { spend: 100, adsWithSpend: 3, linkedAds: 2, unknownAds: 1 },
  unattributed: { adIds: ['9'], spend: 12, note: 'Spend of ads with no linked product. It is not spread over other ads.' },
  ranking: [{ kind: 'ad', adIds: ['1'], names: ['Ad <i>One</i>'], product: 'Shirt', spend: 40, deliveredOrders: 5, revenue: 300, calculatedProfit: 80, costsComplete: true, basis: 'single_ad_for_product', label: 'estimate' },
            { kind: 'product_group', adIds: ['2', '3'], names: ['Ad Two', 'Ad Three'], product: 'Hat', spend: 30, deliveredOrders: 1, revenue: 20, calculatedProfit: null, costsComplete: false, basis: 'shared_product_all_ads_together', label: 'estimate' }],
  wasting: [{ adId: '4', name: 'Ad Four', reason: 'spend_no_conversations', label: 'fact', detail: 'Spent money and no conversation started.' }],
  messagesNoOrders: [{ adId: '5', name: 'Ad Five', reason: 'x', label: 'estimate', detail: 'Messages but no delivered orders for its product.' }],
  rising: [], unusual: [],
  creatives: [{ type: 'image', ads: 2, spend: 50, conversations: 5, costPerConversation: 10, label: 'fact' }],
  creativeNote: 'Small samples are not proof of a winning creative.',
  recommendations: [
    { adIds: ['1'], names: ['Ad One'], action: 'scale', reasons: ['positive_profit_on_delivered_orders'], label: 'recommendation', evidence: {}, warnings: ['More budget does not guarantee the same results.'], needsConfirm: true },
    { adIds: ['4'], names: ['Ad Four'], action: 'reduce_or_pause', reasons: ['spend_no_conversations', 'brand_new_reason_code'], label: 'recommendation', evidence: {}, warnings: [], needsConfirm: true }
  ]
};
const OK = () => ({ json: { ok: true, sources: ['marketing'], range: 'last_30d', report: REPORT } });

async function openApp(answer, calls, token) {
  const page = await browser.newPage({ viewport: { width: 420, height: 900 } });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (/\/webhook\/seller-ads-expert$/.test(u)) {
      const body = JSON.parse(route.request().postData() || '{}');
      calls.push(body);
      const a = answer(body, calls.length);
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
const load = async (page) => { await page.evaluate(() => w1AeLoad(false)); };
const visible = (page) => page.$eval('#w1-ae-card', (e) => e.style.display !== 'none').catch(() => false);
const text = (page) => page.$eval('#w1-ae-card', (e) => e.textContent);

test('nothing is shown before the first read', { skip }, async () => {
  const { page } = await openApp(OK, []);
  assert.equal(await visible(page), false);
});

test('report: exact body; every item carries a label word; names are text only; unknown reason codes are readable', { skip }, async () => {
  const calls = [];
  const { page, errors } = await openApp(OK, calls);
  await load(page);
  assert.equal(await visible(page), true);
  assert.deepEqual(calls, [{ token: 'login-jwt', action: 'analyze', range: 'last_30d' }]);
  assert.equal(await page.$$eval('#w1-ae-card i', (l) => l.length), 0);
  const t = await text(page);
  assert.match(t, /Ad <i>One<\/i>/);
  assert.match(t, /Cannot be told/);
  assert.match(t, /Some product costs are missing/);
  assert.match(t, /brand new reason code/);
  assert.match(t, /More budget does not guarantee/);
  assert.match(t, /Orders and ads use the same currency/);
  const labels = await page.$$eval('#w1-ae-body [data-w1-ae-label]', (l) => l.map((e) => e.getAttribute('data-w1-ae-label')));
  for (const k of ['fact', 'calculated', 'estimate', 'recommendation']) assert.ok(labels.includes(k), 'label ' + k);
  // every item row (not the legend) has a badge: ranking 2 + wasting 1 + messages 1 + creative 1 + unattributed 1 + advice 2 = 8 plus the 4 legend lines
  assert.equal(labels.length, 12);
  for (const l of labels) assert.ok(['fact', 'calculated', 'estimate', 'recommendation'].includes(l));
  assert.deepEqual(errors, []);
});

test('there is no button that changes anything: only the period list and Refresh', { skip }, async () => {
  const { page } = await openApp(OK, []);
  await load(page);
  const names = await page.$$eval('#w1-ae-card button', (l) => l.map((b) => b.textContent));
  assert.deepEqual(names, ['Refresh']);
});

test('changing the period asks again with that period', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(OK, calls);
  await load(page);
  await page.evaluate(() => { const s = document.getElementById('w1-ae-window'); s.value = '7'; s.dispatchEvent(new Event('change')); });
  await page.waitForTimeout(400);
  assert.equal(calls.pop().range, 'last_7d');
});

test('door off (503, 404, 502, not_available, refused connection): hidden, one call, no retry', { skip }, async () => {
  for (const a of [{ status: 503, json: { code: 'not_ready' } }, { status: 404 }, { status: 502 }, { json: { ok: false, code: 'not_available' } }, { abort: true }]) {
    const calls = [];
    const { page, errors } = await openApp(() => a, calls);
    await load(page); await load(page);
    assert.equal(await visible(page), false);
    if (!a.abort) assert.equal(calls.length, 1);
    assert.deepEqual(errors, []);
  }
});

test('not connected, no ad account, login refusal, a missing report: hidden', { skip }, async () => {
  for (const j of [{ ok: false, code: 'notConnected' }, { ok: false, code: 'noAccount' }, { ok: false, code: 'login' }, { ok: true }]) {
    const { page } = await openApp(() => ({ json: j }), []);
    await load(page);
    assert.equal(await visible(page), false);
  }
});

test('no login: hidden and no call', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(OK, calls, null);
  await load(page);
  assert.equal(await visible(page), false);
  assert.equal(calls.length, 0);
});

test('a refusal after the card is shown gives a plain message; 429 pauses and is not resent; no body carries a seller id', { skip }, async () => {
  let calls = [];
  let n = 0;
  let t = await openApp(() => (++n === 1 ? OK() : { json: { ok: false, code: 'unavailable', message: 'door words' } }), calls);
  await load(t.page);
  await t.page.evaluate(() => w1AeLoad(true));
  await t.page.waitForFunction(() => /Facebook did not answer/.test(document.getElementById('w1-ae-msg').textContent));
  assert.equal(await visible(t.page), true);
  assert.doesNotMatch(await text(t.page), /door words/);
  calls = []; n = 0;
  t = await openApp(() => (++n === 1 ? OK() : { status: 429 }), calls);
  await load(t.page);
  await t.page.evaluate(() => w1AeLoad(true));
  await t.page.waitForFunction(() => /Too many tries/.test(document.getElementById('w1-ae-msg').textContent));
  await t.page.evaluate(() => w1AeLoad(true));
  assert.equal(calls.length, 2);
  for (const c of calls) assert.ok(!('seller_id' in c) && !('chat_id' in c) && !('sellerId' in c));
});
