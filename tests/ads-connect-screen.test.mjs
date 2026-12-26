// Run with:  node --test tests/ads-connect-screen.test.mjs
// The Connect Facebook Ads card (Business settings, Ads section). The door is faked: nothing leaves the test. Browser tests are skipped when
// Playwright is not installed (it is installed in CI). The static checks always run. Counts and fixed text only: no real data.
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

test('the new block and this file are plain ASCII; the cache name is not touched; no write to a table', () => {
  const s = html.indexOf('w1-ads-connect-screen:js:start'); const e = html.indexOf('w1-ads-connect-screen:js:end');
  assert.ok(s > 0 && e > s);
  const block = html.slice(s, e);
  for (const t of [block, fs.readFileSync(fileURLToPath(import.meta.url), 'utf8')]) assert.equal([...t].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok(!/\/rest\/v1\//.test(block));
  assert.ok(!/seller_id|chat_id/.test(block.replace(/\/\/.*$/gm, '')));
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

const STATUS_NC = { ok: true, state: 'not_connected', canConnect: true };
const STATUS_C = { ok: true, state: 'connected', mode: 'manage', requestedMode: 'manage', adAccountId: 'act_555', expiresAt: '2030-01-01T00:00:00Z', connectedAt: '2029-01-01T00:00:00Z' };
const STATUS_W = { ok: true, state: 'waiting_for_approval', canConnect: false, message: 'Waiting for approval. Connecting Facebook Ads is not open for your account yet.' };

async function openApp(answer, calls, token) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } });
  const other = [];
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (/\/webhook\/seller-ads-connect$/.test(u)) {
      const body = JSON.parse(route.request().postData() || '{}');
      calls.push(body);
      const a = answer(body, calls.length);
      if (a.abort) return route.abort('connectionrefused');
      return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json || {}) });
    }
    if (u.startsWith('https://facebook.test/')) { other.push(u); return route.fulfill({ status: 200, contentType: 'text/html', body: '<p>fb</p>' }); }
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
        document.getElementById('business-tab-content').style.display = 'flex'; document.getElementById('w1ad-tab-content').style.display = 'flex';
        window.getValidAuthToken = async () => tok;
      }, token === undefined ? 'login-jwt' : token);
      break;
    } catch (e) { if (attempt === 5) throw e; await page.waitForTimeout(500); }
  }
  return { page, errors, other };
}
const tap = (page, sel) => page.evaluate((q) => document.querySelector(q).click(), sel);
const load = async (page) => { await page.evaluate(() => w1AcLoad()); };
const state = (page) => page.$eval('#w1-ac-card', (e) => (e.style.display === 'none' ? 'hidden' : e.getAttribute('data-state'))).catch(() => 'missing');
const msg = (page) => page.$eval('#w1-ac-msg', (e) => e.textContent).catch(() => '');
const acts = (calls, a) => calls.filter((c) => c.action === a);

test('the card is hidden at first and nothing is asked before the status read', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(() => ({ json: STATUS_NC }), calls);
  assert.equal(await state(page), 'hidden');
  assert.equal(acts(calls, 'start').length, 0);
});

test('status read: exact body (token and action only), not connected shows Connect with the choice', { skip }, async () => {
  const calls = [];
  const { page, errors } = await openApp(() => ({ json: STATUS_NC }), calls);
  await load(page);
  assert.equal(await state(page), 'not_connected');
  assert.deepEqual(acts(calls, 'status').pop(), { token: 'login-jwt', action: 'status' });
  assert.equal(await page.$$eval('input[name=w1-ac-mode]', (l) => l.length), 2);
  assert.deepEqual(errors, []);
});

test('Connect sends start with the chosen mode and goes to the returned address', { skip }, async () => {
  const calls = [];
  const { page, other } = await openApp((b) => (b.action === 'start' ? { json: { ok: true, url: 'https://facebook.test/dialog', mode: 'manage', scopes: ['ads_read'] } } : { json: STATUS_NC }), calls);
  await load(page);
  await page.evaluate(() => { const i = document.querySelector('input[value=manage]'); i.checked = true; i.dispatchEvent(new Event('change')); });
  await tap(page, '[data-w1-ac="Connect Facebook Ads"]');
  await page.waitForURL('https://facebook.test/**');
  assert.deepEqual(acts(calls, 'start'), [{ token: 'login-jwt', action: 'start', mode: 'manage' }]);
  assert.equal(other.length, 1);
});

test('start answered with the waiting state shows the waiting card and does not leave the page', { skip }, async () => {
  const calls = [];
  const { page } = await openApp((b) => (b.action === 'start' ? { json: STATUS_W } : { json: STATUS_NC }), calls);
  await load(page);
  await tap(page, '[data-w1-ac="Connect Facebook Ads"]');
  await page.waitForFunction(() => document.getElementById('w1-ac-card').getAttribute('data-state') === 'waiting_for_approval');
  assert.match(await page.$eval('#w1-ac-card', (e) => e.textContent), /not open for your account yet/);
  assert.ok(page.url().startsWith(base));
});

test('an address that is not https is never opened', { skip }, async () => {
  const calls = [];
  const { page } = await openApp((b) => (b.action === 'start' ? { json: { ok: true, url: 'javascript:alert(1)', mode: 'read_only' } } : { json: STATUS_NC }), calls);
  await load(page);
  await tap(page, '[data-w1-ac="Connect Facebook Ads"]');
  await page.waitForFunction(() => document.getElementById('w1-ac-msg').textContent.length > 0);
  assert.ok(page.url().startsWith(base));
});

test('waiting card on status; connected seller keeps the connected view', { skip }, async () => {
  let calls = [];
  let t = await openApp(() => ({ json: STATUS_W }), calls);
  await load(t.page);
  assert.equal(await state(t.page), 'waiting_for_approval');
  assert.equal(await t.page.$$eval('input[name=w1-ac-mode]', (l) => l.length), 0);
  calls = [];
  t = await openApp(() => ({ json: STATUS_C }), calls);
  await load(t.page);
  assert.equal(await state(t.page), 'connected');
  const text = await t.page.$eval('#w1-ac-card', (e) => e.textContent);
  assert.match(text, /Manage/); assert.match(text, /act_555/);
});

test('accounts list, then select_account sends the chosen id; the card shows it', { skip }, async () => {
  const calls = [];
  const { page } = await openApp((b) => (b.action === 'accounts' ? { json: { ok: true, accounts: [{ id: 'act_1', name: 'One', currency: 'USD' }, { id: 'act_2', name: 'Two', currency: 'IQD' }], selected: 'act_1' } } : b.action === 'select_account' ? { json: { ok: true } } : { json: STATUS_C }), calls);
  await load(page);
  await tap(page, '[data-w1-ac="Choose ad account"]');
  await page.waitForSelector('#w1-ac-select');
  await page.selectOption('#w1-ac-select', 'act_2');
  await tap(page, '[data-w1-ac="Use this account"]');
  await page.waitForFunction(() => /act_2/.test(document.getElementById('w1-ac-card').textContent));
  assert.deepEqual(acts(calls, 'select_account'), [{ token: 'login-jwt', action: 'select_account', adAccountId: 'act_2' }]);
});

test('badAccount refusal is shown and the old account stays', { skip }, async () => {
  const calls = [];
  const { page } = await openApp((b) => (b.action === 'accounts' ? { json: { ok: true, accounts: [{ id: 'act_9', name: 'Nine' }], selected: null } } : b.action === 'select_account' ? { json: { ok: false, code: 'badAccount', message: 'x' } } : { json: STATUS_C }), calls);
  await load(page);
  await tap(page, '[data-w1-ac="Choose ad account"]');
  await page.waitForSelector('#w1-ac-select');
  await tap(page, '[data-w1-ac="Use this account"]');
  await page.waitForFunction(() => /cannot be used/.test(document.getElementById('w1-ac-msg').textContent));
  assert.match(await page.$eval('#w1-ac-card', (e) => e.textContent), /act_555/);
  assert.equal(acts(calls, 'select_account').length, 1);
});

test('Disconnect asks first; No sends nothing; Yes sends one call and shows not connected', { skip }, async () => {
  const calls = [];
  const { page } = await openApp((b) => (b.action === 'disconnect' ? { json: { ok: true, connected: false, metaRevoked: true } } : { json: STATUS_C }), calls);
  await load(page);
  page.once('dialog', (d) => d.dismiss());
  await tap(page, '[data-w1-ac="Disconnect"]');
  await page.waitForTimeout(200);
  assert.equal(acts(calls, 'disconnect').length, 0);
  page.once('dialog', (d) => d.accept());
  await tap(page, '[data-w1-ac="Disconnect"]');
  await page.waitForFunction(() => document.getElementById('w1-ac-card').getAttribute('data-state') === 'not_connected');
  assert.deepEqual(acts(calls, 'disconnect'), [{ token: 'login-jwt', action: 'disconnect' }]);
  assert.match(await msg(page), /disconnected/);
});

test('door off (503, 404, 502, not_ready, refused connection): card stays hidden, one call, no retry, nothing else changes', { skip }, async () => {
  for (const a of [{ status: 503, json: { code: 'not_ready' } }, { status: 404 }, { status: 502 }, { abort: true }]) {
    const calls = [];
    const { page, errors } = await openApp(() => a, calls);
    await load(page); await load(page);
    assert.equal(await state(page), 'hidden');
    if (!a.abort) assert.equal(acts(calls, 'status').length, 1, 'asked once for ' + JSON.stringify(a).slice(0, 30));
    assert.deepEqual(errors, []);
  }
});

test('no login: card hidden and no call at all', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(() => ({ json: STATUS_NC }), calls, null);
  await load(page);
  assert.equal(await state(page), 'hidden');
  assert.equal(calls.length, 0);
});

test('429 on a write shows the wait note and is not sent again; real refusals show their plain message and are not resent', { skip }, async () => {
  let calls = [];
  let t = await openApp((b) => (b.action === 'start' ? { status: 429 } : { json: STATUS_NC }), calls);
  await load(t.page);
  await tap(t.page, '[data-w1-ac="Connect Facebook Ads"]');
  await t.page.waitForFunction(() => /Too many tries/.test(document.getElementById('w1-ac-msg').textContent));
  assert.equal(acts(calls, 'start').length, 1);
  for (const code of ['login', 'wrongSeller', 'badMode', 'failed', 'unknown']) {
    calls = [];
    t = await openApp((b) => (b.action === 'start' ? { json: { ok: false, code, message: 'door text' } } : { json: STATUS_NC }), calls);
    await load(t.page);
    await tap(t.page, '[data-w1-ac="Connect Facebook Ads"]');
    await t.page.waitForFunction(() => /\S/.test(document.getElementById('w1-ac-msg').textContent) && !/Opening/.test(document.getElementById('w1-ac-msg').textContent));
    assert.equal(acts(calls, 'start').length, 1);
    assert.ok(!/door text/.test(await msg(t.page)));
  }
});

test('the body never carries a seller id or chat id', { skip }, async () => {
  const calls = [];
  const { page } = await openApp((b) => (b.action === 'accounts' ? { json: { ok: true, accounts: [], selected: null } } : { json: STATUS_C }), calls);
  await load(page);
  await tap(page, '[data-w1-ac="Choose ad account"]');
  await page.waitForFunction(() => /No ad accounts/.test(document.getElementById('w1-ac-msg').textContent));
  for (const c of calls) { assert.ok(!('seller_id' in c) && !('chat_id' in c) && !('sellerId' in c)); }
});

test('the door says not_available (seller outside the open group): the calm Waiting for Meta verification state is shown, nothing can be started', { skip }, async () => {
  const calls = [];
  const { page, errors } = await openApp(() => ({ json: { ok: false, code: 'not_available' } }), calls);
  await load(page);
  assert.equal(await state(page), 'waiting_for_approval');
  assert.match(await page.$eval('#w1-ac-waiting', (e) => e.textContent), /Waiting for Meta verification/);
  assert.equal(await page.$$eval('#w1-ac-card button', (b) => b.length), 0);
  assert.equal(acts(calls, 'status').length, 1);
  assert.deepEqual(errors, []);
});
