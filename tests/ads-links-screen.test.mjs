// Run with:  node --test tests/ads-links-screen.test.mjs
// The ad-to-product link card (Business settings, Ads section): list, prepare, one confirm tap. The door is faked: nothing leaves the test.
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
  const s = html.indexOf('w1-ads-links-screen:js:start'); const e = html.indexOf('w1-ads-links-screen:js:end');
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


const LIST = { ok: true, source: 'marketing', ads: [
  { id: '101', name: 'Ad <i>One</i>', status: 'ACTIVE', spend: 40, conversations: 4, product: 'Shirt', offerDetails: 'Free delivery' },
  { id: '102', name: 'Ad Two', status: 'PAUSED', spend: 10, conversations: 0, product: null, offerDetails: null }], products: ['Shirt', 'Hat'], linked: 1, unlinkedWithSpend: 1 };
const PREP = (over) => ({ ok: true, confirmToken: 'lt-1', expiresAt: '2030-01-02T10:05:00Z', summary: Object.assign({ type: 'set_link', adId: '102', adName: 'Ad Two', before: null, after: { product: 'Hat', offerDetails: null }, effects: ['The ads expert will judge this ad by orders of Hat.'] }, over || {}) });
const FLOW = (over) => (b) => {
  if (over && over[b.action]) return over[b.action];
  return { json: ({ list: LIST, prepare: PREP(), confirm: { ok: true, status: 'done', verified: true, adId: '102', product: 'Hat' } }[b.action]) || { ok: false, code: 'unknown', message: 'x' } };
};

async function openApp(answer, calls, token) {
  const page = await browser.newPage({ viewport: { width: 420, height: 900 } });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (/\/webhook\/seller-ads-links$/.test(u)) {
      const body = JSON.parse(route.request().postData() || '{}');
      calls.push(body);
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
const tapN = (page, label, n) => page.evaluate(([l, i]) => document.querySelectorAll('[data-w1-al="' + l + '"]')[i].click(), [label, n]);
const load = async (page) => { await page.evaluate(() => w1AlLoad()); };
const visible = (page) => page.$eval('#w1-al-card', (e) => e.style.display !== 'none').catch(() => false);
const text = (page) => page.$eval('#w1-al-card', (e) => e.textContent);
const msg = (page) => page.$eval('#w1-al-msg', (e) => e.textContent);
const fill = (page, id, v) => page.evaluate(([i, x]) => { const e = document.getElementById(i); e.value = x; e.dispatchEvent(new Event('change')); }, [id, v]);
const acts = (calls, a) => calls.filter((c) => c.action === a);

test('nothing is shown before the first read; the list shows each ad with its product or "unknown" and the count with no link', { skip }, async () => {
  const calls = [];
  const { page, errors } = await openApp(FLOW(), calls);
  assert.equal(await visible(page), false);
  await load(page);
  assert.deepEqual(calls, [{ token: 'login-jwt', action: 'list' }]);
  const t = await text(page);
  assert.match(t, /Ad <i>One<\/i>/); assert.match(t, /Product: Shirt/); assert.match(t, /Product: Not linked \(unknown\)/); assert.match(t, /no product linked: 1/);
  assert.equal(await page.$$eval('#w1-al-card i', (l) => l.length), 0);
  assert.equal(await page.$eval('#w1-al-details-0', (e) => e.value), 'Free delivery');
  assert.deepEqual(errors, []);
});

test('set link: a product is required; prepare sends the product and details only when changed; the confirm screen shows the door\'s effects; one Confirm sends the token once', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW(), calls);
  await load(page);
  await tapN(page, 'Set link', 1);
  assert.match(await msg(page), /Choose a product first/);
  assert.equal(acts(calls, 'prepare').length, 0);
  await fill(page, 'w1-al-product-1', 'Hat');
  await tapN(page, 'Set link', 1);
  await page.waitForSelector('#w1-al-confirm');
  assert.deepEqual(acts(calls, 'prepare'), [{ token: 'login-jwt', action: 'prepare', change: { type: 'set_link', adId: '102', product: 'Hat' } }]);
  assert.match(await text(page), /The ads expert will judge this ad by orders of Hat/);
  assert.equal(acts(calls, 'confirm').length, 0);
  await page.evaluate(() => { const b = document.querySelector('[data-w1-al="Confirm"]'); b.click(); b.click(); });
  await page.waitForFunction(() => /Done\. The link was saved/.test(document.getElementById('w1-al-msg').textContent));
  assert.deepEqual(acts(calls, 'confirm'), [{ token: 'login-jwt', action: 'confirm', confirmToken: 'lt-1' }]);
  assert.equal(acts(calls, 'list').length, 2);
});

test('details: changed text is sent, cleared text is sent as null, untouched text is left out', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW(), calls);
  await load(page);
  await fill(page, 'w1-al-details-0', 'Free delivery today');
  await tapN(page, 'Set link', 0); await page.waitForSelector('#w1-al-confirm');
  assert.deepEqual(acts(calls, 'prepare').pop().change, { type: 'set_link', adId: '101', product: 'Shirt', offerDetails: 'Free delivery today' });
  await tap(page, '[data-w1-al="Cancel"]');
  await fill(page, 'w1-al-details-0', '   ');
  await tapN(page, 'Set link', 0); await page.waitForFunction(() => acts => true);
  await page.waitForTimeout(300);
  assert.deepEqual(acts(calls, 'prepare').pop().change, { type: 'set_link', adId: '101', product: 'Shirt', offerDetails: null });
  await tap(page, '[data-w1-al="Cancel"]').catch(() => {});
  await fill(page, 'w1-al-details-0', 'Free delivery');
  await tapN(page, 'Set link', 0); await page.waitForTimeout(300);
  assert.deepEqual(acts(calls, 'prepare').pop().change, { type: 'set_link', adId: '101', product: 'Shirt' });
});

test('remove link is offered only for linked ads and goes through the same two steps; Cancel sends nothing', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW({ prepare: { json: PREP({ type: 'remove_link', adId: '101', adName: 'Ad One', before: { product: 'Shirt', offerDetails: null }, after: null }) } }), calls);
  await load(page);
  assert.equal(await page.$$eval('[data-w1-al="Remove link"]', (l) => l.length), 1);
  await tap(page, '[data-w1-al="Remove link"]');
  await page.waitForSelector('#w1-al-confirm');
  assert.deepEqual(acts(calls, 'prepare'), [{ token: 'login-jwt', action: 'prepare', change: { type: 'remove_link', adId: '101' } }]);
  await tap(page, '[data-w1-al="Cancel"]');
  assert.equal(await page.$$eval('#w1-al-confirm', (l) => l.length), 0);
  assert.equal(acts(calls, 'confirm').length, 0);
});

test('only "done" with verified is said as done; unverified, unconfirmed and every refusal are plain words and the confirm is never resent', { skip }, async () => {
  for (const a of [{ json: { ok: false, code: 'unverified', message: 'door words' } }, { json: { ok: false, code: 'unconfirmed' } }, { json: { ok: false, code: 'stale' } }, { json: { ok: false, code: 'alreadyUsed' } }, { json: { ok: true, status: 'done', verified: false } }, { status: 429 }, { abort: true }]) {
    const calls = [];
    const { page } = await openApp(FLOW({ confirm: a }), calls);
    await load(page); await fill(page, 'w1-al-product-1', 'Hat'); await tapN(page, 'Set link', 1); await page.waitForSelector('#w1-al-confirm');
    await tap(page, '[data-w1-al="Confirm"]');
    await page.waitForFunction(() => /\S/.test(document.getElementById('w1-al-msg').textContent) && !/Working/.test(document.getElementById('w1-al-msg').textContent));
    assert.doesNotMatch(await msg(page), /^Done\./); assert.doesNotMatch(await msg(page), /door words/);
    assert.equal(acts(calls, 'confirm').length, 1);
  }
});

test('prepare refusals show plain words and open no confirm screen', { skip }, async () => {
  for (const code of ['noProduct', 'notFound', 'badText', 'noChange', 'noLink']) {
    const { page } = await openApp(FLOW({ prepare: { json: { ok: false, code, message: 'door words' } } }), []);
    await load(page); await fill(page, 'w1-al-product-1', 'Hat'); await tapN(page, 'Set link', 1);
    await page.waitForFunction(() => /\S/.test(document.getElementById('w1-al-msg').textContent) && !/Working/.test(document.getElementById('w1-al-msg').textContent));
    assert.equal(await page.$$eval('#w1-al-confirm', (l) => l.length), 0);
    assert.doesNotMatch(await msg(page), /door words/);
  }
});

test('door off (503, 404, 502, not_available, not_ready, refused connection), no login, not connected: hidden; no seller id in any body', { skip }, async () => {
  for (const a of [{ status: 503, json: { code: 'not_ready' } }, { status: 404 }, { status: 502 }, { json: { ok: false, code: 'not_available' } }, { abort: true }, { json: { ok: false, code: 'notConnected' } }, { json: { ok: false, code: 'login' } }]) {
    const calls = [];
    const { page, errors } = await openApp(() => a, calls);
    await load(page); await load(page);
    assert.equal(await visible(page), false);
    assert.deepEqual(errors, []);
  }
  const calls = [];
  let t = await openApp(FLOW(), calls, null);
  await load(t.page);
  assert.equal(await visible(t.page), false);
  assert.equal(calls.length, 0);
  const c2 = [];
  t = await openApp(FLOW(), c2);
  await load(t.page); await fill(t.page, 'w1-al-product-1', 'Hat'); await tapN(t.page, 'Set link', 1); await t.page.waitForSelector('#w1-al-confirm');
  for (const c of c2) assert.ok(!('seller_id' in c) && !('chat_id' in c) && !('sellerId' in c));
});
