// Run with:  node --test tests/ads-conversions-screen.test.mjs
// The Conversions card (Business settings, Ads section): the enable switch (off by default), dataset id, counts and latest events. The door is faked: nothing leaves the test.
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
  const s = html.indexOf('w1-ads-conversions-screen:js:start'); const e = html.indexOf('w1-ads-conversions-screen:js:end');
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


const STATUS = { ok: true, enabled: false, datasetSet: false, canSend: true, byType: { order: 3, delivered_order: 2 }, byStatus: { pending: 1, skipped: 4 } };
const EVENTS = { ok: true, events: [{ type: 'order', occurredAt: '2030-01-02T00:00:00Z', adId: null, product: 'Shirt <b>x</b>', value: 25, currency: 'USD', status: 'skipped', statusCode: 'no_click_id' }] };
const FLOW = (over) => (b) => {
  if (over && over[b.action]) return over[b.action];
  return { json: ({ status: STATUS, events: EVENTS, settings: { ok: true, enabled: true, datasetSet: true } }[b.action]) || { ok: false, code: 'unknown' } };
};

async function openApp(answer, calls, token) {
  const page = await browser.newPage({ viewport: { width: 420, height: 900 } });
  page.on('dialog', (d) => d.accept());
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (/\/webhook\/seller-ads-conversions$/.test(u)) {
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
const tap = (page, sel) => page.evaluate((q) => document.querySelector(q).click(), sel);
const load = async (page) => { await page.evaluate(() => w1CvLoad()); };
const visible = (page) => page.$eval('#w1-cv-card', (e) => e.style.display !== 'none').catch(() => false);
const text = (page) => page.$eval('#w1-cv-card', (e) => e.textContent);
const acts = (calls, a) => calls.filter((c) => c.action === a);
const setOn = (page, dataset) => page.evaluate((d) => { document.getElementById('w1-cv-enable').checked = true; document.getElementById('w1-cv-dataset').value = d; }, dataset);

test('nothing is shown before the first read', { skip }, async () => {
  const { page } = await openApp(FLOW(), []);
  assert.equal(await visible(page), false);
});

test('status and events are read with token and action only; the switch is OFF by default; counts and events are text only', { skip }, async () => {
  const calls = [];
  const { page, errors } = await openApp(FLOW(), calls);
  await load(page);
  assert.equal(await visible(page), true);
  assert.deepEqual(calls, [{ token: 'login-jwt', action: 'status' }, { token: 'login-jwt', action: 'events' }]);
  assert.equal(await page.$eval('#w1-cv-enable', (e) => e.checked), false);
  const t = await text(page);
  assert.match(t, /Order: 3/); assert.match(t, /Delivered order: 2/); assert.match(t, /Not sent: 4/); assert.match(t, /USD/);
  assert.doesNotMatch(t, /Shirt/);
  assert.equal(await page.$$eval('#w1-cv-card b', (l) => l.length), 0);
  assert.deepEqual(errors, []);
});

test('turning on needs a dataset id; a bad id is refused on the screen without any call', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW(), calls);
  await load(page);
  await page.evaluate(() => { document.getElementById('w1-cv-enable').checked = true; });
  await tap(page, '[data-w1-cv="Save"]');
  assert.match(await page.$eval('#w1-cv-msg', (e) => e.textContent), /Enter the dataset id/);
  await setOn(page, '12ab');
  await tap(page, '[data-w1-cv="Save"]');
  assert.match(await page.$eval('#w1-cv-msg', (e) => e.textContent), /digits only/);
  assert.equal(acts(calls, 'settings').length, 0);
});

test('Save sends settings once with the dataset id and enabled after the seller says yes; Refuse sends nothing', { skip }, async () => {
  let calls = [];
  let t = await openApp(FLOW(), calls);
  t.page.removeAllListeners('dialog'); t.page.on('dialog', (d) => d.dismiss());
  await load(t.page);
  await setOn(t.page, '12345');
  await tap(t.page, '[data-w1-cv="Save"]');
  await t.page.waitForTimeout(200);
  assert.equal(acts(calls, 'settings').length, 0);
  assert.equal(await t.page.$eval('#w1-cv-enable', (e) => e.checked), false);
  calls = [];
  t = await openApp(FLOW(), calls);
  await load(t.page);
  await setOn(t.page, '12345');
  await tap(t.page, '[data-w1-cv="Save"]');
  await t.page.waitForFunction(() => /Saved/.test(document.getElementById('w1-cv-msg').textContent));
  assert.deepEqual(acts(calls, 'settings'), [{ token: 'login-jwt', action: 'settings', enabled: true, datasetId: '12345' }]);
  assert.equal(await t.page.$eval('#w1-cv-enable', (e) => e.checked), true);
});

test('turning off sends enabled false and no dataset id when none is typed', { skip }, async () => {
  const calls = [];
  const on = { status: { json: { ...STATUS, enabled: true, datasetSet: true } }, settings: { json: { ok: true, enabled: false, datasetSet: true } } };
  const { page } = await openApp(FLOW(on), calls);
  await load(page);
  await page.evaluate(() => { document.getElementById('w1-cv-enable').checked = false; });
  await tap(page, '[data-w1-cv="Save"]');
  await page.waitForFunction(() => /Saved/.test(document.getElementById('w1-cv-msg').textContent));
  assert.deepEqual(acts(calls, 'settings'), [{ token: 'login-jwt', action: 'settings', enabled: false }]);
});

test('a read-only connection cannot change anything: switch and Save are disabled', { skip }, async () => {
  const { page } = await openApp(FLOW({ status: { json: { ...STATUS, canSend: false } } }), []);
  await load(page);
  assert.equal(await page.$eval('#w1-cv-enable', (e) => e.disabled), true);
  assert.equal(await page.$eval('[data-w1-cv="Save"]', (e) => e.disabled), true);
  assert.match(await text(page), /Manage connection/);
});

test('a refusal or 429 on Save shows plain words, puts the switch back and is never sent again', { skip }, async () => {
  for (const a of [{ json: { ok: false, code: 'readOnly', message: 'door words' } }, { status: 429 }, { json: { ok: false, code: 'failed' } }]) {
    const calls = [];
    const { page } = await openApp(FLOW({ settings: a }), calls);
    await load(page);
    await setOn(page, '999');
    await tap(page, '[data-w1-cv="Save"]');
    await page.waitForFunction(() => { const m = document.getElementById('w1-cv-msg').textContent; return m && m !== 'Saved.'; });
    assert.equal(await page.$eval('#w1-cv-enable', (e) => e.checked), false);
    assert.doesNotMatch(await text(page), /door words/);
    assert.equal(acts(calls, 'settings').length, 1);
  }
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

test('not connected or login refusal on the status read: hidden; no login: hidden and no call; no body has a seller id', { skip }, async () => {
  for (const code of ['notConnected', 'login', 'wrongSeller']) {
    const { page } = await openApp(() => ({ json: { ok: false, code } }), []);
    await load(page);
    assert.equal(await visible(page), false);
  }
  const calls = [];
  const { page } = await openApp(FLOW(), calls, null);
  await load(page);
  assert.equal(await visible(page), false);
  assert.equal(calls.length, 0);
  const c2 = [];
  const t = await openApp(FLOW(), c2);
  await load(t.page);
  for (const c of c2) assert.ok(!('seller_id' in c) && !('chat_id' in c) && !('sellerId' in c));
});
