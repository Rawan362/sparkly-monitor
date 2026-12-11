// Run with:  node --test tests/*.test.mjs
// Business settings: the 14 assistant (bot) settings are saved through the Seller Bot Settings door instead of straight to the table.
// The door and the database are faked by the test: nothing leaves the test. If Playwright is not installed (it is installed in CI),
// the browser tests are skipped. The text scan always runs.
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

// ---- Browser tests ----
function makeServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0];
      const file = path.join(root, f);
      if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' });
      res.end(fs.readFileSync(file));
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}
const state = { settings: [] };
let server; let browser; let base;
test.before(async () => {
  if (!chromium) return;
  server = await makeServer();
  base = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch();
});
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

// `answer(body)` can override a door answer. `direct` collects writes that go straight to bot_settings.
async function openBusiness(answer, calls, direct, token, flag) {
  const page = await browser.newPage({ viewport: { width: 420, height: 900 } });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (/\/webhook\/seller-bot-settings$/.test(u)) {
      const body = JSON.parse(route.request().postData() || '{}');
      calls.push(body);
      let a = answer && answer(body);
      if (!a) {
        if (body.action === 'get') a = { json: { ok: true, action: 'get', settings: state.settings } };
        else if (body.action === 'set') a = { json: { ok: true, action: 'set', changed: true, key: body.key, before: '30', after: String(body.value) } };
        else a = { status: 503, json: {} };   // the newer actions (setBotKey, setSalesConfig, ...) are not available in these tests: the older direct save runs, as these tests prove
      }
      return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json || {}) });
    }
    if (/\/rest\/v1\/bot_settings/.test(u) && route.request().method() === 'POST') {
      direct.push(JSON.parse(route.request().postData() || '{}'));
      return route.fulfill({ status: 201, headers: h, body: '' });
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
        bizLoadedFor = 'seller-test';
        document.getElementById('app').style.display = 'flex';
        document.querySelectorAll('[id*="land"], [class*="land-"]').forEach((el) => { el.style.display = 'none'; });
        window.getValidAuthToken = async () => tok;
        window.__alerts = [];
        window.alert = (m) => { window.__alerts.push(String(m)); };
        document.getElementById('business-tab-content').style.display = 'flex';
      }, token === undefined ? 'test-token' : token);
      break;
    } catch (e) { if (attempt === 5) throw e; await page.waitForTimeout(500); }
  }
  return { page, errors };
}
const setsOf = (c) => c;

const ITEM = { key: 'invoice_send_delay_minutes', group: 'orders', kind: 'int', value: null, effective: '5', min: 1, max: 1440 };
async function open(flag, answer) {
  state.settings = [ITEM];
  const calls = []; const direct = [];
  const r = await openBusiness(answer, calls, direct);
  if (flag) await r.page.evaluate(async () => { W1_INV.flag = true; await loadBizSettings(); });
  else await r.page.evaluate(async () => { await loadBizSettings(); });
  await r.page.waitForTimeout(300);
  return Object.assign(r, { calls, direct });
}
const sets = (calls) => calls.filter((c) => c.action === 'set');

test('the new block, the cache bump and this file are ASCII only; the switch is OFF in the file', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const s = html.indexOf('w1-invoice-delay:js:start'); const e = html.indexOf('w1-invoice-delay:js:end');
  assert.ok(s > 0 && e > s);
  const cs = html.indexOf('w1-invoice-delay:css:start'); const ce = html.indexOf('w1-invoice-delay:css:end');
  assert.ok(cs > 0 && ce > cs);
  for (const [n, t] of Object.entries({ js: html.slice(s, e), css: html.slice(cs, ce), test: fs.readFileSync(fileURLToPath(import.meta.url), 'utf8') })) {
    assert.equal([...t].filter((c) => c.charCodeAt(0) > 127).length, 0, n);
  }
  assert.ok(html.slice(s, e).includes('const W1_INV = { flag: false,'));
  assert.ok(!/sellerId|chat_id|SELLER_CHAT_ID/.test(html.slice(s, e)));
  assert.ok(Number((fs.readFileSync(path.join(root, 'sw.js'), 'utf8').match(/sparkly-shell-v(\d+)'/) || [])[1]) >= 350);
});

test('switch OFF: nothing is drawn and the door is not asked for this setting', { skip }, async () => {
  const { page, calls, errors } = await open(false);
  assert.equal(await page.evaluate(() => !!document.getElementById('w1-inv-box') || !!document.getElementById('w1-inv-label')), false);
  assert.equal(sets(calls).length, 0);
  assert.deepEqual(errors, []);
});

test('switch ON: the field shows the default 5 when never set, and 5 is not sent', { skip }, async () => {
  const { page, calls, errors } = await open(true);
  assert.equal(await page.inputValue('#w1-inv-input'), '5');
  assert.equal(await page.isDisabled('#w1-inv-input'), false);
  assert.equal(await page.textContent('#w1-inv-label'), 'Orders');
  assert.equal(sets(calls).length, 0);
  assert.deepEqual(errors, []);
});

test('saving a whole number sends token, key and value only, shows Saved and an Undo that restores the old value', { skip }, async () => {
  const { page, calls } = await open(true, (b) => b.action === 'set' ? { json: { ok: true, action: 'set', changed: true, key: b.key, before: b.value === '5' ? '12' : null, after: String(b.value) } } : null);
  await page.fill('#w1-inv-input', '12');
  await page.dispatchEvent('#w1-inv-input', 'change');
  await page.waitForFunction(() => document.getElementById('w1-inv-msg').textContent === 'Saved.');
  assert.deepEqual(sets(calls), [{ token: 'test-token', action: 'set', key: 'invoice_send_delay_minutes', value: '12' }]);
  assert.ok(calls.every((c) => !('sellerId' in c) && !('chat_id' in c)));
  assert.equal(await page.inputValue('#w1-inv-input'), '12');
  const undo = page.locator('#w1-bot-undo-btn');
  await undo.waitFor({ timeout: 3000 });
  await undo.click();
  await page.waitForFunction(() => document.getElementById('w1-inv-input').value === '5');
  assert.deepEqual(sets(calls).map((c) => c.value), ['12', '5']);
});

test('a value outside 1 to 1440 or not a whole number is refused here, nothing is sent, the old value returns', { skip }, async () => {
  const { page, calls } = await open(true);
  for (const bad of ['0', '1441', '-3', '2.5', '']) {
    await page.evaluate((v) => { const i = document.getElementById('w1-inv-input'); i.type = 'text'; i.value = v; }, bad);
    await page.evaluate(() => w1InvSave());
    assert.equal(await page.textContent('#w1-inv-msg'), 'Enter a whole number from 1 to 1440.', bad);
    assert.equal(await page.inputValue('#w1-inv-input'), '5');
  }
  assert.equal(sets(calls).length, 0);
});

test('door refusals show a plain message and put the old value back', { skip }, async () => {
  for (const code of ['bad_value', 'not_saved']) {
    const { page } = await open(true, (b) => b.action === 'set' ? { json: { ok: false, error: code, message: 'Refused: ' + code } } : null);
    await page.fill('#w1-inv-input', '9');
    await page.dispatchEvent('#w1-inv-input', 'change');
    await page.waitForFunction(() => /^Refused/.test(document.getElementById('w1-inv-msg').textContent));
    assert.equal(await page.inputValue('#w1-inv-input'), '5');
  }
});

test('door off (503) on read: the field stays disabled with "not available yet"; the same when the door does not know the key', { skip }, async () => {
  const a = await open(true, () => ({ status: 503, json: {} }));
  assert.equal(await a.page.isDisabled('#w1-inv-input'), true);
  assert.match(await a.page.textContent('#w1-inv-msg'), /not available yet/);
  state.settings = [];
  const calls = []; const direct = [];
  const b = await openBusiness(null, calls, direct);
  await b.page.evaluate(async () => { W1_INV.flag = true; await loadBizSettings(); });
  await b.page.waitForTimeout(300);
  assert.equal(await b.page.isDisabled('#w1-inv-input'), true);
  assert.match(await b.page.textContent('#w1-inv-msg'), /not available yet/);
});

test('layout: 44 px field, no sideways scroll at 360 and 1280, light and dark; the Orders card sits before Follow-up sequence', { skip }, async () => {
  const { page } = await open(true);
  for (const w of [360, 1280]) for (const scheme of ['light', 'dark']) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.emulateMedia({ colorScheme: scheme });
    const r = await page.evaluate(() => {
      const i = document.getElementById('w1-inv-input').getBoundingClientRect(); const b = document.getElementById('w1-inv-box').getBoundingClientRect();
      return { h: i.height, right: b.right, vw: document.documentElement.clientWidth, sx: document.documentElement.scrollWidth };
    });
    assert.ok(r.h >= 44, 'height ' + r.h); assert.ok(r.right <= r.vw + 1); assert.ok(r.sx <= r.vw + 1);
  }
  const order = await page.evaluate(() => {
    const l = [...document.querySelectorAll('#business-tab-content .settings-section-label')].map((x) => x.textContent.trim());
    return [l.indexOf('Orders'), l.findIndex((t) => /^Follow-up sequence/.test(t))];
  });
  assert.ok(order[0] >= 0 && (order[1] < 0 || order[0] < order[1]));
});

test('the other settings still save through the door as before', { skip }, async () => {
  const { page, calls } = await open(true);
  await page.evaluate(() => { const el = document.getElementById('biz-broadcast-interval'); el.value = '45'; return saveBizField(el); });
  assert.deepEqual(sets(calls).map((c) => [c.key, c.value]), [['broadcast_interval', '45']]);
});
