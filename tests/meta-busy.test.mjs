// Run with:  node --test tests/meta-busy.test.mjs
// Ads setup and Ads changes when Meta is busy (switch W1_MB, OFF). Doors faked; test data only.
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

test('switch OFF, ASCII, no address, no seller id', () => {
  assert.match(html, /const W1_MB = \{ flag: false,/); const js = html.slice(html.indexOf('w1-meta-busy:js:start'), html.indexOf('w1-meta-busy:js:end'));
  assert.equal([...js].filter((c) => c.charCodeAt(0) > 127).length, 0); assert.ok(!/https?:|innerHTML|localStorage|fetch\(|seller_id|chat_id/.test(js));
});
function makeServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0];
      const file = path.join(root, f);
      if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(fs.readFileSync(file));
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}
let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

const CHECK = (over) => Object.assign({ ok: true, ready: false, steps: [
  { id: 'permissions', label: 'Permissions', state: 'green', code: 'ok', message: 'All permissions are given.' },
  { id: 'page', label: 'Facebook Page', state: 'fix', code: 'page_not_chosen', message: 'Choose the Page you advertise for.' },
  { id: 'whatsapp', label: 'WhatsApp number', state: 'locked', code: 'wa_not_chosen', message: 'Choose the Page first.' },
  { id: 'account', label: 'Ad account', state: 'todo', code: 'acct_not_chosen', message: 'Choose your ad account.' }], banner: { code: 'not_ready', message: 'Not ready yet: one step needs a fix.' } }, over || {});
const BUSY = (s, x) => ({ json: Object.assign({ ok: false, code: 'meta_busy', message: 'Test: Facebook is busy.', retryAfterSeconds: s }, x) });
const HIST = { json: { ok: true, history: [] } };
async function open(flag, setup, changes) {
  const page = await browser.newPage({ viewport: { width: 420, height: 900 } }); const calls = [];
  await page.route('**/*', (route) => {
    const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    const f = /\/webhook\/seller-ads-setup$/.test(u) ? setup : /\/webhook\/seller-ads-changes$/.test(u) ? changes : null;
    if (f) { const b = JSON.parse(route.request().postData()); calls.push(b); return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: JSON.stringify(f(b).json) }); }
    if (u.includes('/webhook/')) return route.fulfill({ status: 404, headers: h, body: '{}' });
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' });
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(600);
  await page.evaluate((x) => { getValidAuthToken = async function () { return 'test-token'; }; W1_MB.flag = x; }, flag); return { page, calls };
}
const txt = (page, s) => page.evaluate((q) => { const e = document.querySelector(q); return e ? e.textContent : null; }, s);
const shown = (page) => page.evaluate(() => document.getElementById('w1-as-card').style.display !== 'none');
const off = (page, s) => page.evaluate((q) => { const e = document.querySelector(q); return e ? e.disabled : null; }, s);

test('OFF: both screens behave as before (setup hidden on a busy first check, the older words on changes, nothing held)', { skip }, async () => {
  const { page, calls } = await open(false, () => BUSY(60), (b) => (b.action === 'history' ? HIST : BUSY(60))); await page.evaluate(() => w1AsLoad()); assert.equal(await shown(page), false);
  await page.evaluate(async () => { await w1AcgLoad(false); await w1AcgPrepare({ type: 'set_cap', newCap: 5 }); }); assert.equal(await txt(page, '#w1-acg-msg'), 'Something went wrong. Nothing was changed.'); assert.equal(await page.evaluate(() => document.querySelectorAll('[data-w1-mb]').length), 0);
  const n = calls.length; await page.evaluate(() => w1AcgPrepare({ type: 'set_cap', newCap: 5 })); assert.equal(calls.length, n + 1); await page.close();
});
test('ON, setup: a busy first check shows the words with Try again, held until the wait is over; nothing is sent by itself', { skip }, async () => {
  let n = 0; const { page, calls } = await open(true, () => (n++ ? { json: CHECK() } : BUSY(2)), () => HIST); await page.evaluate(() => w1AsLoad());
  assert.equal(await shown(page), true); assert.equal(await txt(page, '#w1-as-msg'), 'Test: Facebook is busy.'); assert.equal(await off(page, '[data-w1-as="Try again"]'), true);
  await page.evaluate(() => w1AsRun({})); assert.equal(calls.length, 1); await page.waitForTimeout(2300); assert.equal(calls.length, 1); assert.equal(await off(page, '[data-w1-as="Try again"]'), false);
  await page.evaluate(() => document.querySelector('[data-w1-as="Try again"]').click()); await page.waitForTimeout(400); assert.equal(calls.length, 2); assert.equal(await page.evaluate(() => document.querySelectorAll('#w1-as-card [data-step]').length), 4); await page.close();
});
test('ON, setup: a later busy check keeps the ticks, is not red, and the Page list says why too', { skip }, async () => {
  let busy = false; const { page } = await open(true, () => (busy ? BUSY(60) : { json: CHECK() }), () => HIST); await page.evaluate(() => w1AsLoad()); const steps = () => page.evaluate(() => [...document.querySelectorAll('#w1-as-card [data-step]')].map((s) => s.getAttribute('data-state')).join());
  const before = await steps(); busy = true; await page.evaluate(() => w1AsRun({})); assert.equal(await steps(), before); assert.equal(await txt(page, '#w1-as-msg'), 'Test: Facebook is busy.'); assert.ok(!/danger/.test(await page.evaluate(() => document.getElementById('w1-as-msg').style.color))); assert.equal(await off(page, '[data-w1-as="Check again"]'), true);
  await page.evaluate(() => w1AsPages()); assert.match(await txt(page, '#w1-as-picker'), /Test: Facebook is busy\./); await page.close();
});
test('ON, changes: the words of the door, the buttons held and freed; another refusal keeps its own words', { skip }, async () => {
  let a = BUSY(2); const { page, calls } = await open(true, () => ({ json: CHECK() }), (b) => (b.action === 'history' ? HIST : a)); await page.evaluate(async () => { await w1AcgLoad(false); await w1AcgPrepare({ type: 'set_cap', newCap: 5 }); });
  const set = await page.evaluate(() => '[data-w1-acg="' + W1_ACG_TEXT.capGo + '"]'); assert.equal(await txt(page, '#w1-acg-msg'), 'Test: Facebook is busy.'); assert.equal(await off(page, set), true); assert.equal(await page.evaluate(() => document.querySelector('[data-w1-acg="' + W1_ACG_TEXT.refresh + '"]').disabled), false);
  const n = calls.length; await page.evaluate(() => w1AcgPrepare({ type: 'set_cap', newCap: 5 })); assert.equal(calls.length, n); await page.waitForTimeout(2300); assert.equal(calls.length, n); assert.equal(await off(page, set), false);
  a = { json: { ok: false, code: 'failed', message: 'door words' } }; await page.evaluate(() => w1AcgPrepare({ type: 'set_cap', newCap: 5 })); assert.equal(calls.length, n + 1); assert.equal(await txt(page, '#w1-acg-msg'), 'Something went wrong. Nothing was changed.'); await page.close();
});
test('ON, changes: a busy Confirm is sent once, says why, and holds the buttons drawn after it', { skip }, async () => {
  const { page, calls } = await open(true, () => ({ json: CHECK() }), (b) => (b.action === 'history' ? HIST : BUSY(60))); await page.evaluate(async () => { await w1AcgLoad(false); W1_ACG.plan = { confirmToken: 'tok', summary: {} }; await w1AcgConfirm(null, null); });
  assert.equal(calls.filter((c) => c.action === 'confirm').length, 1); assert.equal(await txt(page, '#w1-acg-msg'), 'Test: Facebook is busy.'); assert.equal(await page.evaluate(() => document.querySelector('[data-w1-acg="' + W1_ACG_TEXT.capGo + '"]').disabled), true); await page.close();
});
