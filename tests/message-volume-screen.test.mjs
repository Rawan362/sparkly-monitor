// Run with:  node --test tests/*.test.mjs
// Message volume screen (build chat W1). Inert (flag off). The door is answered by the test: nothing leaves the test.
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
const html0 = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
function marked(kind) {
  const start = html0.indexOf('w1-message-volume-screen:' + kind + ':start');
  const end = html0.indexOf('w1-message-volume-screen:' + kind + ':end');
  assert.ok(start > 0 && end > start, 'marked block missing: ' + kind);
  return html0.slice(start, end);
}

test('the new code and this test file are ASCII only, the flag is off, and no direct database call, seller id, console log or main chat function is used', () => {
  const files = { 'this test file': fs.readFileSync(fileURLToPath(import.meta.url), 'utf8') };
  for (const k of ['css', 'html', 'row', 'js']) files['block ' + k] = marked(k);
  for (const [name, text] of Object.entries(files)) assert.equal([...text].filter((c) => c.charCodeAt(0) > 127).length, 0, name);
  const js = marked('js');
  assert.ok(/const W1_MV = \{ flag: false,/.test(js));
  assert.ok(!/innerHTML|SUPABASE_URL|rest\/v1|seller_id|chat_id|console\./.test(js));
  assert.ok(!/openAhmadChat|sendAiMessage|aiChat/i.test(js));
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

const VOL = { ok: true, count: 3, range: { from: '2026-11-01', to: '2026-11-03', days: 3 }, utcOffsetMinutes: 180, days: [{ date: '2026-11-01', messages: 10, customers: 4 }, { date: '2026-11-02', messages: 0, customers: 0 }, { date: '2026-11-03', messages: 5, customers: 2 }], total: { messages: 15, customers: 5 }, truncated: false, completeFrom: null };
async function open(answer, calls, flag) {
  const page = await browser.newPage({ viewport: { width: 420, height: 900 }, timezoneId: 'Asia/Baghdad' });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (/\/webhook\/seller-message-volume$/.test(u)) {
      const body = JSON.parse(route.request().postData() || '{}');
      calls.push(body);
      const a = (answer && answer(body)) || { json: body.action === 'volume' ? VOL : { ok: false, error: 'bad_action' } };
      return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json || {}) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' });
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));
  await page.goto(base + '/index.html');
  await page.waitForLoadState('load');
  await page.waitForTimeout(800);
  for (let i = 0; i < 6; i++) {
    try {
      await page.evaluate((f) => {
        SELLER_CHAT_ID = 'seller-test';
        document.getElementById('app').style.display = 'flex';
        document.querySelectorAll('[id*="land"], [class*="land-"]').forEach((el) => { el.style.display = 'none'; });
        window.getValidAuthToken = async () => 'test-token';
        document.getElementById('settings-tab-content').style.display = 'block';
        if (f) { W1_MV.flag = true; w1GateRegister('mv-menu-row', W1_MV_URL, 'availability'); }
      }, !!flag);
      break;
    } catch (e) { if (i === 5) throw e; await page.waitForTimeout(500); }
  }
  return { page, errors };
}
const tap = (page, sel) => page.evaluate((s) => document.querySelector(s).click(), sel);
async function show(page) {
  await page.evaluate(async () => { await w1GateProbe('mv-menu-row'); });
  await tap(page, '#mv-menu-row');
  await page.waitForSelector('#mv-range');
}
const real = (calls) => calls.filter((c) => c.action !== 'availability');

test('with the flag off the row is hidden, nothing is called and the screen does not open', { skip }, async () => {
  const calls = [];
  const { page, errors } = await open(null, calls, false);
  assert.equal(await page.$eval('#mv-menu-row', (e) => getComputedStyle(e).display), 'none');
  await page.evaluate(() => openMessageVolume());
  assert.equal(await page.$eval('#mv-tab-content', (e) => e.style.display), 'none');
  assert.equal(calls.length, 0);
  assert.deepEqual(errors, []);
  await page.close();
});

test('the row appears only after the door answers; a 503 keeps it hidden', { skip }, async () => {
  const a = await open(() => ({ status: 503, json: { code: 'not_ready' } }), [], true);
  await a.page.evaluate(async () => { await w1GateProbe('mv-menu-row'); });
  assert.equal(await a.page.$eval('#mv-menu-row', (e) => getComputedStyle(e).display), 'none');
  await a.page.close();
  const b = await open(null, [], true);
  await b.page.evaluate(async () => { await w1GateProbe('mv-menu-row'); });
  assert.notEqual(await b.page.$eval('#mv-menu-row', (e) => getComputedStyle(e).display), 'none');
  await b.page.close();
});

test('opening asks for the last 30 days with the device offset, and shows the totals and every day with its numbers', { skip }, async () => {
  const calls = [];
  const { page, errors } = await open(null, calls, true);
  await show(page);
  await page.waitForSelector('[data-mv-date]');
  assert.deepEqual(real(calls), [{ token: 'test-token', action: 'volume', range: { days: 30 }, utcOffsetMinutes: 180 }]);
  assert.equal(await page.$$eval('[data-mv-date]', (n) => n.length), 3);
  const t = await page.$eval('#mv-result', (e) => e.textContent);
  assert.match(t, /Messages: 15/); assert.match(t, /Different customers: 5/); assert.match(t, /10 \/ 4/); assert.match(t, /0 \/ 0/);
  assert.equal(await page.$eval('[data-mv-date="2026-11-01"] .mv-fill', (e) => e.style.width), '100%');
  assert.deepEqual(errors, []);
  await page.close();
});

test('a period change asks again: today and yesterday are one local day with the offset, 7 days is a count', { skip }, async () => {
  const calls = [];
  const { page } = await open(null, calls, true);
  await show(page);
  await page.waitForSelector('[data-mv-date]');
  for (const k of ['today', 'yesterday', 'last_7d']) {
    const n = real(calls).length;
    await page.selectOption('#mv-range', k);
    await page.waitForFunction(() => !!document.querySelector('[data-mv-date]'));
    await page.waitForTimeout(200);
    assert.equal(real(calls).length, n + 1);
  }
  const rs = real(calls).map((c) => c.range);
  assert.deepEqual(Object.keys(rs[1]), ['from', 'to']); assert.equal(rs[1].from, rs[1].to); assert.match(rs[1].from, /^\d{4}-\d{2}-\d{2}$/);
  assert.notEqual(rs[1].from, rs[2].from);
  assert.deepEqual(rs[3], { days: 7 });
  assert.ok(real(calls).every((c) => c.utcOffsetMinutes === 180));
  await page.close();
});

test('a truncated answer is said in words with the complete-from time; an empty period says so; refusals are in words', { skip }, async () => {
  const { page } = await open((b) => ({ json: Object.assign({}, VOL, { truncated: true, completeFrom: '2026-11-02T00:00:00Z', days: [], total: { messages: 0, customers: 0 } }) }), [], true);
  await show(page);
  await page.waitForFunction(() => /not complete/.test(document.getElementById('mv-result').textContent));
  assert.match(await page.$eval('#mv-result', (e) => e.textContent), /No messages in this period/);
  await page.close();
  for (const [ans, re] of [[{ status: 503, json: {} }, /not available yet/], [{ json: { ok: false, error: 'read_failed', message: 'x' } }, /Something went wrong/], [{ json: { ok: false, error: 'not_logged_in' } }, /sign out and sign in/]]) {
    const { page: p } = await open((b) => (b.action === 'volume' ? ans : null), [], true);
    await show(p);
    await p.waitForFunction((src) => new RegExp(src).test(document.getElementById('mv-msg').textContent), re.source);
    assert.equal(await p.$$eval('[data-mv-date]', (n) => n.length), 0);
    await p.close();
  }
});
