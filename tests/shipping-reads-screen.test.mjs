// Run with:  node --test tests/shipping-reads-screen.test.mjs
// The Shipments card (Business settings): counts, problems, cash on delivery, the list and one parcel, read only. The door is faked: nothing leaves the test.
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
  const s = html.indexOf('w1-shipping-reads-screen:js:start'); const e = html.indexOf('w1-shipping-reads-screen:js:end');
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


const SHIP = (n, over) => Object.assign({ shipmentId: '00000000-0000-4000-8000-00000000000' + n, orderId: 'o' + n, route: 'api', status: 'in_transit', rawStatus: 'carrier <b>text</b>', flags: [], trackingNumber: 'TRK' + n, updatedAt: '2030-01-0' + n + 'T10:00:00Z', location: 'Hub ' + n }, over || {});
const SUMMARY = { ok: true, count: 3, truncated: false, byStatus: { in_transit: 2, delivered: 1 }, flagged: { stuck: 1 }, cod: [{ currency: 'IQD', toCollect: '125.50', toCollectCount: 2, collected: '10.00', collectedCount: 1 }], badAmounts: 1 };
const LIST = { ok: true, count: 2, truncated: false, shipments: [SHIP(1, { flags: ['stuck'], cod: { amount: '50.00', currency: 'IQD', collected: false } }), SHIP(2)] };
const DETAIL = { ok: true, count: 1, shipment: SHIP(1, { reason: 'Customer away', expectedAt: '2030-02-01T00:00:00Z', flags: ['delayed'] }), events: [{ status: 'picked_up', rawStatus: 'PU', location: 'A', occurredAt: '2030-01-01T09:00:00Z', source: 'poll' }] };
const CONNS = { ok: true, count: 1, connections: [{ id: 'c1', label: 'My carrier', route: 'api', state: 'connected', connectedAt: '2030-01-01T00:00:00Z' }] };
const FLOW = (over) => (b) => {
  if (over && over[b.action]) return over[b.action];
  return { json: ({ summary: SUMMARY, list: LIST, detail: DETAIL, connections: CONNS }[b.action]) || { ok: false, error: 'bad_input', message: 'x' } };
};

async function openApp(answer, calls, token) {
  const page = await browser.newPage({ viewport: { width: 420, height: 900 } });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (/\/webhook\/shipping-reads$/.test(u)) {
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
const load = async (page) => { await page.evaluate(() => w1ShLoad()); };
const visible = (page) => page.$eval('#w1-sh-card', (e) => e.style.display !== 'none').catch(() => false);
const text = (page) => page.$eval('#w1-sh-card', (e) => e.textContent);
const acts = (calls, a) => calls.filter((c) => c.action === a);

test('nothing is shown before the first read', { skip }, async () => {
  const { page } = await openApp(FLOW(), []);
  assert.equal(await visible(page), false);
});

test('summary, list and connections: exact bodies, plain words, counts, cash per currency, names as text only', { skip }, async () => {
  const calls = [];
  const { page, errors } = await openApp(FLOW(), calls);
  await load(page);
  assert.equal(await visible(page), true);
  assert.deepEqual(acts(calls, 'summary'), [{ token: 'login-jwt', action: 'summary' }]);
  assert.deepEqual(acts(calls, 'list'), [{ token: 'login-jwt', action: 'list', limit: 50, open: true }]);
  assert.deepEqual(acts(calls, 'connections'), [{ token: 'login-jwt', action: 'connections' }]);
  const t = await text(page);
  assert.match(t, /On the way: 2/); assert.match(t, /Delivered: 1/); assert.match(t, /Stuck: 1/);
  assert.match(t, /To collect \(IQD\)125\.50 \(2 parcels\)/); assert.match(t, /Some amounts could not be read/);
  assert.match(t, /TRK1/); assert.match(t, /Cash on delivery: 50\.00 IQD/); assert.match(t, /My carrier/);
  assert.equal(await page.$$eval('#w1-sh-card b', (l) => l.length), 0);
  assert.deepEqual(errors, []);
});

test('the filter asks for that status or all; Open shows one parcel with its history; Back returns', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW(), calls);
  await load(page);
  await page.evaluate(() => { const s = document.getElementById('w1-sh-filter'); s.value = 'delivered'; s.dispatchEvent(new Event('change')); });
  await page.waitForFunction(() => true); await page.waitForTimeout(400);
  assert.deepEqual(acts(calls, 'list').pop(), { token: 'login-jwt', action: 'list', limit: 50, status: 'delivered' });
  await page.evaluate(() => { const s = document.getElementById('w1-sh-filter'); s.value = 'all'; s.dispatchEvent(new Event('change')); });
  await page.waitForTimeout(400);
  assert.deepEqual(acts(calls, 'list').pop(), { token: 'login-jwt', action: 'list', limit: 50 });
  await tap(page, '[data-w1-sh="Open"]');
  await page.waitForFunction(() => /Customer away/.test(document.getElementById('w1-sh-card').textContent));
  assert.deepEqual(acts(calls, 'detail'), [{ token: 'login-jwt', action: 'detail', shipment_id: '00000000-0000-4000-8000-000000000001' }]);
  const t = await text(page);
  assert.match(t, /Delayed/); assert.match(t, /Picked up \(PU\)/); assert.match(t, /History/);
  await tap(page, '[data-w1-sh="Back"]');
  await page.waitForFunction(() => /Parcels by status/.test(document.getElementById('w1-sh-card').textContent));
});

test('Show more asks for parcels older than the last one shown and adds them', { skip }, async () => {
  const calls = [];
  const first = { ok: true, truncated: true, shipments: [SHIP(1)] };
  const second = { ok: true, truncated: false, shipments: [SHIP(2)] };
  let n = 0;
  const { page } = await openApp((b) => (b.action === 'list' ? { json: ++n === 1 ? first : second } : FLOW()(b)), calls);
  await load(page);
  await tap(page, '[data-w1-sh="Show more"]');
  await page.waitForFunction(() => /TRK2/.test(document.getElementById('w1-sh-card').textContent));
  assert.deepEqual(acts(calls, 'list').pop(), { token: 'login-jwt', action: 'list', limit: 50, open: true, before: '2030-01-01T10:00:00Z' });
  assert.equal(await page.$$eval('[data-w1-sh="Show more"]', (l) => l.length), 0);
});

test('a parcel the door cannot open gives plain words and the list stays', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW({ detail: { json: { ok: false, error: 'not_found', message: 'door words' } } }), calls);
  await load(page);
  await tap(page, '[data-w1-sh="Open"]');
  await page.waitForFunction(() => document.getElementById('w1-sh-msg') && /could not be opened/.test(document.getElementById('w1-sh-msg').textContent));
  assert.equal(await visible(page), true);
  assert.doesNotMatch(await text(page), /door words/);
});

test('door off (503, 404, 502, not_available, not_ready, refused connection) or tables missing: hidden, one call, no retry', { skip }, async () => {
  for (const a of [{ status: 503, json: { code: 'not_ready' } }, { status: 404 }, { status: 502 }, { json: { ok: false, error: 'not_available' } }, { json: { ok: false, code: 'not_ready' } }, { abort: true }, { json: { ok: false, error: 'read_failed', message: 'x' } }]) {
    const calls = [];
    const { page, errors } = await openApp(() => a, calls);
    await load(page);
    assert.equal(await visible(page), false);
    if (!a.abort && !(a.json && a.json.error === 'read_failed')) { await load(page); assert.equal(calls.length, 1); }
    assert.deepEqual(errors, []);
  }
});

test('login refusal or no login: hidden; no login makes no call; no body carries a seller id', { skip }, async () => {
  for (const error of ['not_logged_in', 'no_seller', 'lookup_failed']) {
    const { page } = await openApp(() => ({ json: { ok: false, error, message: 'x' } }), []);
    await load(page);
    assert.equal(await visible(page), false);
  }
  const calls = [];
  let t = await openApp(FLOW(), calls, null);
  await load(t.page);
  assert.equal(await visible(t.page), false);
  assert.equal(calls.length, 0);
  const c2 = [];
  t = await openApp(FLOW(), c2);
  await load(t.page);
  for (const c of c2) assert.ok(!('seller_id' in c) && !('chat_id' in c) && !('sellerId' in c) || ('shipment_id' in c));
  for (const c of c2) assert.ok(!('chat_id' in c) && !('sellerId' in c));
});

test('429 pauses the screen for 30 seconds and it is not asked again', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(() => ({ status: 429 }), calls);
  await load(page); await load(page);
  assert.equal(await visible(page), false);
  assert.equal(calls.length, 1);
});

test('the shipping actions screen can add its button to the parcel view through w1ShDetailExtra; without it nothing is added', { skip }, async () => {
  const { page } = await openApp(FLOW(), []);
  await page.evaluate(() => { window.w1ShDetailExtra = (body, s) => { const b = document.createElement('button'); b.setAttribute('data-extra', s.trackingNumber); body.appendChild(b); }; });
  await load(page);
  await tap(page, '[data-w1-sh="Open"]');
  await page.waitForFunction(() => /Customer away/.test(document.getElementById('w1-sh-card').textContent));
  assert.equal(await page.$$eval('[data-extra="TRK1"]', (l) => l.length), 1);
  const { page: p2 } = await openApp(FLOW(), []);
  await load(p2);
  await tap(p2, '[data-w1-sh="Open"]');
  await p2.waitForFunction(() => /Customer away/.test(document.getElementById('w1-sh-card').textContent));
  assert.equal(await p2.$$eval('[data-extra]', (l) => l.length), 0);
});
