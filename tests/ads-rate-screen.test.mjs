// Run with:  node --test tests/ads-rate-screen.test.mjs
// The Your rate card (Business settings, Ads section): order and ad account currency, the rate, when it was last updated, and the warnings. The door is faked: nothing leaves the test.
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
  const s = html.indexOf('w1-ads-rate-screen:js:start'); const e = html.indexOf('w1-ads-rate-screen:js:end');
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


const day = (n) => new Date(Date.now() - n * 86400000).toISOString();
const RATE = (over) => ({ ok: true, rate: Object.assign({ orderCurrency: 'IQD', adCurrency: 'USD', value: 1320, updatedAt: day(2), ageDays: 2, old: false, note: null }, over || {}) });
const OLD_NOTE = 'This exchange rate is 8 days old. It is still used. Update it if the rate has changed.';
const FLOW = (over) => (b) => {
  if (over && over[b.action]) return over[b.action];
  if (b.action === 'rate') return { json: RATE() };
  if (b.action === 'set_rate') return { json: RATE({ value: b.value, updatedAt: new Date().toISOString() }) };
  return { json: { ok: false, code: 'unknown' } };
};

async function openApp(answer, calls, token) {
  const page = await browser.newPage({ viewport: { width: 420, height: 900 } });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (/\/webhook\/seller-ads-conversions$/.test(u)) {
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
const load = async (page) => { await page.evaluate(() => w1RtLoad()); };
const visible = (page) => page.$eval('#w1-rt-card', (e) => e.style.display !== 'none').catch(() => false);
const text = (page) => page.$eval('#w1-rt-card', (e) => e.textContent);
const has = (page, id) => page.$$eval('#' + id, (l) => l.length).then((n) => n === 1);
const typeRate = (page, v) => page.evaluate((x) => { document.getElementById('w1-rt-input').value = x; }, v);
const save = (page) => page.evaluate(() => document.getElementById('w1-rt-save').click());
const acts = (calls, a) => calls.filter((c) => c.action === a);

test('the parser: thousands and decimal marks, spaces, and everything that is not a plain positive number', () => {
  const s = html.indexOf('function w1RtParse'); const e = html.indexOf('function w1RtFmt');
  const parse = new Function(html.slice(s, e) + '; return w1RtParse;')();
  const cases = [['1320', 1320], ['1,320', 1320], ['1 320', 1320], ['1.320', 1320], ['1,320.5', 1320.5], ['1.320,5', 1320.5], ['1320.5', 1320.5], ['1320,5', 1320.5], ['0.0007', 0.0007], ['1,320,000', null],
    ['0.0001', 0.0001], ['1,000,000', 1000000], ['1000001', null], ['0.00009', null], ['0', null], ['', null], ['abc', null], ['-5', null], ['12a', null], ['1e5', null], ['  ', null], ['9999999999', null], ['1.2.3', null]];
  for (const [i, o] of cases) assert.equal(parse(i), o, JSON.stringify(i));
});

test('nothing is shown before the first read; the card shows both currencies, the rate and when it was last updated; the read body is token and action only', { skip }, async () => {
  const calls = [];
  const { page, errors } = await openApp(FLOW(), calls);
  assert.equal(await visible(page), false);
  await load(page);
  assert.equal(await visible(page), true);
  assert.deepEqual(calls, [{ token: 'login-jwt', action: 'rate' }]);
  assert.equal(await page.$eval('#w1-rt-order', (e) => e.textContent), 'IQD');
  assert.equal(await page.$eval('#w1-rt-ad', (e) => e.textContent), 'USD');
  assert.equal(await page.$eval('#w1-rt-input', (e) => e.value), (1320).toLocaleString(undefined, { maximumFractionDigits: 6 }));
  assert.match(await text(page), /1 USD = /);
  assert.match(await page.$eval('#w1-rt-updated', (e) => e.textContent), /Last updated: .*\(2 days ago\)/);
  assert.equal(await has(page, 'w1-rt-warn-none'), false); assert.equal(await has(page, 'w1-rt-warn-old'), false);
  assert.deepEqual(errors, []);
});

test('no rate set: the clear warning (an alert), no last-updated date, and the box is empty', { skip }, async () => {
  for (const rate of [{ value: null, updatedAt: null }, { value: 0, updatedAt: day(1) }, { value: 'x' }]) {
    const { page } = await openApp(FLOW({ rate: { json: RATE(rate) } }), []);
    await load(page);
    assert.equal(await page.$eval('#w1-rt-warn-none', (e) => e.textContent), 'Your conversions are sent without a value until you add your rate.');
    assert.equal(await page.$eval('#w1-rt-warn-none', (e) => e.getAttribute('role')), 'alert');
    assert.equal(await page.$eval('#w1-rt-input', (e) => e.value), '');
    assert.equal(await page.$eval('#w1-rt-updated', (e) => e.textContent), 'Last updated: Never set');
  }
});

test('a rate older than 7 days: the milder warning (a note) shows the door\'s own note; not the clear one; the door\'s old flag decides, and the date is the fallback when it is missing', { skip }, async () => {
  let { page } = await openApp(FLOW({ rate: { json: RATE({ updatedAt: day(8), ageDays: 8, old: true, note: OLD_NOTE }) } }), []);
  await load(page);
  assert.equal(await page.$eval('#w1-rt-warn-old', (e) => e.textContent), OLD_NOTE);
  assert.equal(await page.$eval('#w1-rt-warn-old', (e) => e.getAttribute('role')), 'note');
  assert.equal(await has(page, 'w1-rt-warn-none'), false);
  assert.match(await page.$eval('#w1-rt-updated', (e) => e.textContent), /\(8 days ago\)/);
  ({ page } = await openApp(FLOW({ rate: { json: RATE({ updatedAt: day(8), ageDays: 8, old: true, note: null }) } }), []));
  await load(page);
  assert.match(await page.$eval('#w1-rt-warn-old', (e) => e.textContent), /more than 7 days old/);
  ({ page } = await openApp(FLOW({ rate: { json: RATE({ updatedAt: day(7), ageDays: 7, old: false }) } }), []));
  await load(page);
  assert.equal(await has(page, 'w1-rt-warn-old'), false);
  ({ page } = await openApp(FLOW({ rate: { json: { ok: true, rate: { orderCurrency: 'IQD', adCurrency: 'USD', value: 1320, updatedAt: day(9) } } } }), []));
  await load(page);
  assert.match(await page.$eval('#w1-rt-warn-old', (e) => e.textContent), /more than 7 days old/);
  ({ page } = await openApp(FLOW({ rate: { json: RATE({ updatedAt: 'not a date', ageDays: null, old: false }) } }), []));
  await load(page);
  assert.equal(await has(page, 'w1-rt-warn-old'), false);
  assert.equal(await page.$eval('#w1-rt-updated', (e) => e.textContent), 'Last updated: Never set');
});

test('saving: the typed rate is parsed and sent once (a double click too); the card shows the answer\'s rate and a fresh date, and the warnings go away', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW({ rate: { json: RATE({ value: null, updatedAt: null }) } }), calls);
  await load(page);
  await typeRate(page, '1,320.5');
  await page.evaluate(() => { const b = document.getElementById('w1-rt-save'); b.click(); b.click(); });
  await page.waitForFunction(() => /Rate saved/.test(document.getElementById('w1-rt-msg').textContent));
  assert.deepEqual(acts(calls, 'set_rate'), [{ token: 'login-jwt', action: 'set_rate', value: 1320.5 }]);
  assert.equal(await has(page, 'w1-rt-warn-none'), false);
  assert.match(await page.$eval('#w1-rt-updated', (e) => e.textContent), /\(today\)/);
  assert.equal(await page.$eval('#w1-rt-input', (e) => e.value), (1320.5).toLocaleString(undefined, { maximumFractionDigits: 6 }));
});

test('saving a number that is not a rate sends nothing; a refused save, 429 and a lost connection show plain words and are never resent', { skip }, async () => {
  let calls = [];
  let t = await openApp(FLOW(), calls);
  await load(t.page);
  for (const bad of ['', '0', 'abc', '-3']) { await typeRate(t.page, bad); await save(t.page); assert.match(await t.page.$eval('#w1-rt-msg', (e) => e.textContent), /between 0.0001 and 1,000,000/); }
  assert.equal(acts(calls, 'set_rate').length, 0);
  for (const [a, re] of [[{ json: { ok: false, code: 'badValue', message: 'door words' } }, /not valid/], [{ status: 429 }, /Too many tries/], [{ abort: true }, /Nothing was resent/], [{ json: { ok: false, code: 'readOnly' } }, /Manage connection/], [{ json: { ok: false, code: 'badRate', message: 'door words' } }, /between 0.0001 and 1,000,000/], [{ json: { ok: false, code: 'noOrderCurrency' } }, /currency of your orders/], [{ json: { ok: false, code: 'noAdCurrency' } }, /your ad account currency yet/], [{ json: { ok: false, code: 'sameCurrency' } }, /same currency/], [{ json: { ok: false, code: 'adCurrencyNotListed' } }, /not on Meta's list of supported ad currencies/], [{ json: { ok: true } }, /Something went wrong/]]) {
    calls = [];
    t = await openApp(FLOW({ set_rate: a }), calls);
    await load(t.page); await typeRate(t.page, '1300'); await save(t.page);
    await t.page.waitForFunction((s) => new RegExp(s).test(document.getElementById('w1-rt-msg').textContent), re.source);
    assert.equal(acts(calls, 'set_rate').length, 1);
    assert.doesNotMatch(await t.page.$eval('#w1-rt-msg', (e) => e.textContent), /door words/);
  }
});

test('the door says rate null (none set): the clear warning, a box with a plain label and the note that the currencies are worked out on saving; the same currency needs no rate', { skip }, async () => {
  const calls = [];
  let { page } = await openApp(FLOW({ rate: { json: { ok: true, rate: null } }, set_rate: { json: RATE({ value: 1320, updatedAt: new Date().toISOString(), ageDays: 0 }) } }), calls);
  await load(page);
  assert.equal(await visible(page), true);
  assert.equal(await page.$eval('#w1-rt-warn-none', (e) => e.getAttribute('role')), 'alert');
  assert.match(await text(page), /1 unit of your ad account currency = /); assert.match(await text(page), /units of your order currency/);
  assert.match(await text(page), /worked out by Sparkly when you save your rate/);
  assert.equal(await page.$eval('#w1-rt-order', (e) => e.textContent), 'worked out when you save');
  await typeRate(page, '1,320'); await save(page);
  await page.waitForFunction(() => /Rate saved/.test(document.getElementById('w1-rt-msg').textContent));
  assert.deepEqual(acts(calls, 'set_rate'), [{ token: 'login-jwt', action: 'set_rate', value: 1320 }]);
  assert.equal(await page.$eval('#w1-rt-order', (e) => e.textContent), 'IQD');
  assert.match(await text(page), /1 USD = /);
  assert.equal(await has(page, 'w1-rt-warn-none'), false);
  ({ page } = await openApp(FLOW({ rate: { json: RATE({ orderCurrency: 'USD', adCurrency: 'USD', value: null, updatedAt: null, ageDays: null }) } }), []));
  await load(page);
  assert.match(await text(page), /use the same currency, so no rate is needed/);
  assert.equal(await has(page, 'w1-rt-warn-none'), false); assert.equal(await has(page, 'w1-rt-input'), false);
});

test('door off (503, 404, 502, not_available, not_ready, refused connection), no login, an odd answer: hidden, one call, no retry; no seller id in any body', { skip }, async () => {
  for (const a of [{ status: 503, json: { code: 'not_ready' } }, { status: 404 }, { status: 502 }, { json: { ok: false, code: 'not_available' } }, { abort: true }, { json: { ok: true } }, { json: { ok: false, code: 'notConnected' } }, { json: { ok: false, code: 'login' } }]) {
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
  await load(t.page); await typeRate(t.page, '1300'); await save(t.page); await t.page.waitForFunction(() => /Rate saved/.test(document.getElementById('w1-rt-msg').textContent));
  for (const c of c2) assert.ok(!('seller_id' in c) && !('chat_id' in c) && !('sellerId' in c));
});
