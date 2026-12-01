// Run with:  node --test tests/shipping-actions-screen.test.mjs
// The Change a parcel card (Business settings): prepare, one Confirm tap, never resent. The door is faked: nothing leaves the test.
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
  const s = html.indexOf('w1-shipping-actions-screen:js:start'); const e = html.indexOf('w1-shipping-actions-screen:js:end');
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


const CONNS = { ok: true, count: 2, connections: [{ id: '11111111-1111-4111-8111-111111111111', label: 'Carrier A', route: 'api', state: 'connected' }, { id: '22222222-2222-4222-8222-222222222222', label: 'Carrier B', route: 'mcp', state: 'draft' }] };
const CID = '11111111-1111-4111-8111-111111111111';
const FLOW = (over) => (b, url) => {
  const key = url.endsWith('shipping-reads') ? 'reads' : (b.op || b.action);
  if (over && over[key]) return over[key];
  return { json: ({ reads: CONNS, supported: { ok: true, actions: ['cancel', 'reschedule', 'changeAddress'] }, prepare: { ok: true, confirmToken: 'ct-1', expiresAt: '2030-01-02T10:05:00Z', preview: { action: b.action, needs: [] } }, confirm: { ok: true, outcome: 'done' } }[key]) || { ok: false, error: 'bad_input', message: 'x' } };
};

async function openApp(answer, calls, token) {
  const page = await browser.newPage({ viewport: { width: 420, height: 900 } });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (/\/webhook\/shipping-(actions|reads)$/.test(u)) {
      const body = JSON.parse(route.request().postData() || '{}');
      calls.push(Object.assign({ _door: u.split('/').pop() }, body));
      const a = answer(body, u);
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
const load = async (page) => { await page.evaluate(() => w1SaLoad()); };
const visible = (page) => page.$eval('#w1-sa-card', (e) => e.style.display !== 'none').catch(() => false);
const text = (page) => page.$eval('#w1-sa-card', (e) => e.textContent);
const msg = (page) => page.$eval('#w1-sa-msg', (e) => e.textContent);
const fill = (page, id, v) => page.evaluate(([i, x]) => { const e = document.getElementById(i); e.value = x; e.dispatchEvent(new Event('change')); }, [id, v]);
const sent = (calls, op) => calls.filter((c) => c._door === 'shipping-actions' && c.op === op);
const strip = (c) => { const o = { ...c }; delete o._door; return o; };

test('nothing is shown before the first read', { skip }, async () => {
  const { page } = await openApp(FLOW(), [], undefined);
  assert.equal(await visible(page), false);
});

test('only connected shipping companies are asked what they support; the card shows them and what they can change', { skip }, async () => {
  const calls = [];
  const { page, errors } = await openApp(FLOW(), calls);
  await load(page);
  assert.equal(await visible(page), true);
  assert.deepEqual(calls.map(strip), [{ token: 'login-jwt', action: 'connections' }, { token: 'login-jwt', op: 'supported', connectionId: CID }]);
  assert.equal(await page.$$eval('#w1-sa-conn option', (l) => l.length), 1);
  assert.deepEqual(await page.$$eval('#w1-sa-action option', (l) => l.map((o) => o.value)), ['cancel', 'reschedule', 'changeAddress']);
  assert.deepEqual(errors, []);
});

test('nothing supported or nothing connected: hidden', { skip }, async () => {
  let t = await openApp(FLOW({ supported: { json: { ok: true, actions: [] } } }), []);
  await load(t.page); assert.equal(await visible(t.page), false);
  t = await openApp(FLOW({ reads: { json: { ok: true, connections: [{ id: CID, label: 'x', route: 'api', state: 'draft' }] } } }), []);
  await load(t.page); assert.equal(await visible(t.page), false);
});

test('prepare checks the form first, then asks the door; nothing is sent before Confirm; one Confirm sends the token once', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW(), calls);
  await load(page);
  await tap(page, '[data-w1-sa="Continue"]');
  assert.match(await msg(page), /Type the tracking number/);
  await fill(page, 'w1-sa-tracking', 'TRK1');
  await fill(page, 'w1-sa-action', 'reschedule');
  await tap(page, '[data-w1-sa="Continue"]');
  assert.match(await msg(page), /Choose the new delivery date/);
  await fill(page, 'w1-sa-date', '2030-02-03');
  await fill(page, 'w1-sa-reason', 'Customer asked');
  await tap(page, '[data-w1-sa="Continue"]');
  await page.waitForSelector('#w1-sa-confirm');
  assert.deepEqual(strip(sent(calls, 'prepare')[0]), { token: 'login-jwt', op: 'prepare', connectionId: CID, action: 'reschedule', trackingNumber: 'TRK1', date: '2030-02-03', reason: 'Customer asked' });
  assert.equal(sent(calls, 'confirm').length, 0);
  const t = await text(page);
  assert.match(t, /Choose a new delivery date/); assert.match(t, /TRK1 \(Carrier A\)/); assert.match(t, /2030-02-03/);
  await page.evaluate(() => { const b = document.querySelector('[data-w1-sa="Confirm"]'); b.click(); b.click(); });
  await page.waitForFunction(() => /Done\./.test(document.getElementById('w1-sa-msg').textContent));
  assert.deepEqual(strip(sent(calls, 'confirm')[0]), { token: 'login-jwt', op: 'confirm', confirmToken: 'ct-1', connectionId: CID, action: 'reschedule', trackingNumber: 'TRK1', date: '2030-02-03', reason: 'Customer asked' });
  assert.equal(sent(calls, 'confirm').length, 1);
  assert.equal(await page.$$eval('#w1-sa-confirm', (l) => l.length), 0);
});

test('change address sends the address; cancel sends neither date nor address; Cancel on the confirm screen sends nothing', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW(), calls);
  await load(page);
  await fill(page, 'w1-sa-tracking', 'TRK2');
  await fill(page, 'w1-sa-action', 'changeAddress');
  await fill(page, 'w1-sa-address', 'Street 1, Town');
  await tap(page, '[data-w1-sa="Continue"]');
  await page.waitForSelector('#w1-sa-confirm');
  assert.deepEqual(strip(sent(calls, 'prepare').pop()), { token: 'login-jwt', op: 'prepare', connectionId: CID, action: 'changeAddress', trackingNumber: 'TRK2', addressText: 'Street 1, Town' });
  await tap(page, '[data-w1-sa="Cancel"]');
  assert.equal(await page.$$eval('#w1-sa-confirm', (l) => l.length), 0);
  assert.equal(sent(calls, 'confirm').length, 0);
  await fill(page, 'w1-sa-action', 'cancel');
  await fill(page, 'w1-sa-date', '2030-02-03');
  await tap(page, '[data-w1-sa="Continue"]');
  await page.waitForSelector('#w1-sa-confirm');
  assert.deepEqual(strip(sent(calls, 'prepare').pop()), { token: 'login-jwt', op: 'prepare', connectionId: CID, action: 'cancel', trackingNumber: 'TRK2' });
});

test('outcomes in plain words: only "done" is said as done; the others are not', { skip }, async () => {
  for (const [outcome, re, bad] of [['done', /^Done\./, false], ['not_sent', /Nothing was sent/, true], ['sent_not_verified', /has not confirmed it yet/, true], ['failed', /Check the parcel/, true]]) {
    const calls = [];
    const { page } = await openApp(FLOW({ confirm: { json: { ok: true, outcome } } }), calls);
    await load(page);
    await fill(page, 'w1-sa-tracking', 'TRK3');
    await tap(page, '[data-w1-sa="Continue"]'); await page.waitForSelector('#w1-sa-confirm');
    await tap(page, '[data-w1-sa="Confirm"]');
    await page.waitForFunction(() => /\S/.test(document.getElementById('w1-sa-msg').textContent) && !/Working/.test(document.getElementById('w1-sa-msg').textContent));
    assert.match(await msg(page), re);
    assert.equal(sent(calls, 'confirm').length, 1);
  }
});

test('refusals on prepare show plain words and open no confirm screen; refusals, 429 and a lost connection on Confirm are never resent', { skip }, async () => {
  for (const code of ['not_supported', 'no_such_parcel', 'parcel_closed', 'bad_values']) {
    const { page } = await openApp(FLOW({ prepare: { json: { ok: false, error: code, message: 'door words' } } }), []);
    await load(page); await fill(page, 'w1-sa-tracking', 'T');
    await tap(page, '[data-w1-sa="Continue"]');
    await page.waitForFunction(() => /\S/.test(document.getElementById('w1-sa-msg').textContent) && !/Working/.test(document.getElementById('w1-sa-msg').textContent));
    assert.equal(await page.$$eval('#w1-sa-confirm', (l) => l.length), 0);
    assert.doesNotMatch(await msg(page), /door words/);
  }
  for (const a of [{ json: { ok: false, error: 'token_expired', message: 'door words' } }, { json: { ok: false, error: 'token_used' } }, { json: { ok: false, error: 'busy' } }, { status: 429 }, { abort: true }, { status: 503, json: { code: 'not_ready' } }]) {
    const calls = [];
    const { page } = await openApp(FLOW({ confirm: a }), calls);
    await load(page); await fill(page, 'w1-sa-tracking', 'T');
    await tap(page, '[data-w1-sa="Continue"]'); await page.waitForSelector('#w1-sa-confirm');
    await tap(page, '[data-w1-sa="Confirm"]');
    await page.waitForFunction(() => /\S/.test(document.getElementById('w1-sa-msg').textContent) && !/Working/.test(document.getElementById('w1-sa-msg').textContent));
    assert.equal(sent(calls, 'confirm').length, 1);
    assert.doesNotMatch(await msg(page), /door words/);
  }
});

test('the parcel view button fills the tracking number; closed parcels get no button; without the card nothing is added', { skip }, async () => {
  const { page } = await openApp(FLOW(), []);
  await load(page);
  const out = await page.evaluate(() => {
    const a = document.createElement('div'); window.w1ShDetailExtra(a, { trackingNumber: 'TRK9', status: 'in_transit' });
    const b = document.createElement('div'); window.w1ShDetailExtra(b, { trackingNumber: 'TRK8', status: 'delivered' });
    a.querySelector('button').click();
    return [a.children.length, b.children.length, document.getElementById('w1-sa-tracking').value];
  });
  assert.deepEqual(out, [1, 0, 'TRK9']);
  const t = await openApp(FLOW(), []);
  assert.equal(await t.page.evaluate(() => { const a = document.createElement('div'); window.w1ShDetailExtra(a, { trackingNumber: 'TRK9', status: 'in_transit' }); return a.children.length; }), 0);
});

test('either door off (503, 404, 502, not_available, not_ready, refused connection), no login: hidden; no body carries a seller id', { skip }, async () => {
  for (const a of [{ status: 503, json: { code: 'not_ready' } }, { status: 404 }, { status: 502 }, { json: { ok: false, error: 'not_available' } }, { abort: true }]) {
    const { page, errors } = await openApp(() => a, []);
    await load(page); await load(page);
    assert.equal(await visible(page), false);
    assert.deepEqual(errors, []);
  }
  const { page } = await openApp(FLOW({ supported: { status: 503, json: { code: 'not_ready' } } }), []);
  await load(page);
  assert.equal(await visible(page), false);
  const calls = [];
  const t = await openApp(FLOW(), calls, null);
  await load(t.page);
  assert.equal(await visible(t.page), false);
  assert.equal(calls.length, 0);
  const c2 = [];
  const u = await openApp(FLOW(), c2);
  await load(u.page); await fill(u.page, 'w1-sa-tracking', 'T'); await tap(u.page, '[data-w1-sa="Continue"]'); await u.page.waitForSelector('#w1-sa-confirm');
  for (const c of c2) assert.ok(!('seller_id' in c) && !('chat_id' in c) && !('sellerId' in c));
});
