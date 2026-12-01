// Run with:  node --test tests/shipping-import-screen.test.mjs
// The Import parcels card (Business settings): file or pasted list, columns and status words, counts, one save tap. The door is faked: nothing leaves the test.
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
  const s = html.indexOf('w1-shipping-import-screen:js:start'); const e = html.indexOf('w1-shipping-import-screen:js:end');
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


const FID = '33333333-3333-4333-8333-333333333333';
const PRE = { ok: true, rows: 3, headers: ['Waybill', 'State', 'Town'], pastedList: false, columns: { trackingNumber: 'Waybill', rawStatus: 'State', location: 'Town' }, columnsMissing: [], statuses: { counts: { 'In <b>transit</b>': 2, Done: 1 }, entries: [{ status: 'in_transit', values: ['In <b>transit</b>'] }], unmapped: ['Done'] } };
const CHECK = { ok: true, stats: { rows: 3, imported: 3, skippedNoTracking: 0, duplicates: 1, unknownStatus: 0, badMoney: 0, badCurrency: 0, badDate: 0, unclearCollected: 0 }, columns: { trackingNumber: 'Waybill', rawStatus: 'State', location: 'Town' }, statusWords: { 'In <b>transit</b>': 'in_transit', Done: 'delivered' }, unknownStatusTexts: [], sample: [], confirmToken: 'imp-tok', expiresAt: '2030-01-01T00:00:00Z' };
const FLOW = (over) => (b, url) => {
  const key = url.endsWith('shipping-reads') ? 'reads' : b.action;
  if (over && over[key]) return over[key];
  return { json: ({
    reads: { ok: true, connections: [{ id: FID, label: 'Old sheet', route: 'file', state: 'connected' }, { id: 'x', label: 'API one', route: 'api', state: 'connected' }] },
    status: { ok: true, ready: true },
    preview: PRE,
    start: { ok: true, connection: { id: 'cc', label: b.label, state: 'draft' } },
    check: CHECK,
    commit: { ok: true, state: 'connected', version: 1, stats: {}, saved: { saved: 3, failed: 0, linkedToOrder: 1 }, unknownStatusTexts: [] },
    reimport: { ok: true, stats: {}, saved: { saved: 2, failed: 1 }, unknownStatusTexts: ['Zzz'] }
  }[key]) || { ok: false, error: 'bad_action', message: 'x' } };
};

async function openApp(answer, calls, token) {
  const page = await browser.newPage({ viewport: { width: 420, height: 900 } });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (/\/webhook\/shipping-(import|reads)$/.test(u)) {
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
const load = async (page) => { await page.evaluate(() => w1SiLoad()); };
const visible = (page) => page.$eval('#w1-si-card', (e) => e.style.display !== 'none').catch(() => false);
const text = (page) => page.$eval('#w1-si-card', (e) => e.textContent);
const msg = (page) => page.$eval('#w1-si-msg', (e) => e.textContent);
const fill = (page, id, v) => page.evaluate(([i, x]) => { const e = document.getElementById(i); e.value = x; e.dispatchEvent(new Event('change')); }, [id, v]);
const strip = (c) => { const o = { ...c }; delete o._door; return o; };
const sent = (calls, a) => calls.filter((c) => c._door === 'shipping-import' && c.action === a).map(strip);
const waitText = (page, re) => page.waitForFunction((s) => new RegExp(s).test(document.getElementById('w1-si-card').textContent), re.source);
const CSV = 'Waybill,State,Town\nT1,In transit,A\nT2,Done,B\n';

test('ASCII, no storage use, no seller id in the block', () => {
  const s = html.indexOf('w1-shipping-import-screen:js:start'); const e = html.indexOf('w1-shipping-import-screen:js:end');
  const block = html.slice(s, e);
  assert.ok(!/localStorage|sessionStorage|indexedDB|innerHTML/.test(block.replace(/\/\/.*$/gm, '')));
});

test('hidden before the probe; the probe is the read-only status action of the door; the card then shows start and earlier file imports only', { skip }, async () => {
  const calls = [];
  const { page, errors } = await openApp(FLOW(), calls);
  assert.equal(await visible(page), false);
  await load(page);
  assert.equal(await visible(page), true);
  assert.deepEqual(sent(calls, 'status'), [{ token: 'login-jwt', action: 'status' }]);
  assert.equal(sent(calls, 'preview').length, 0);
  const t = await text(page);
  assert.match(t, /Old sheet/); assert.doesNotMatch(t, /API one/);
  assert.deepEqual(errors, []);
});

test('the whole path: start, file chosen, columns and words shown (proposals editable), counts shown, one tap to save; nothing saved before; commit repeats exactly what check returned', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW(), calls);
  await load(page);
  await fill(page, 'w1-si-label', 'My sheet');
  await tap(page, '[data-w1-si="Start"]');
  await page.waitForSelector('#w1-si-file');
  assert.deepEqual(sent(calls, 'start'), [{ token: 'login-jwt', action: 'start', label: 'My sheet' }]);
  await page.setInputFiles('#w1-si-file', { name: 'a.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) });
  await tap(page, '[data-w1-si="Read the file"]');
  await waitText(page, /Which column is which/);
  assert.deepEqual(sent(calls, 'preview').pop(), { token: 'login-jwt', action: 'preview', connection_id: 'cc', text: CSV });
  assert.equal(await page.$eval('#w1-si-col-0', (e) => e.value), 'Waybill');
  assert.equal(await page.$eval('#w1-si-word-0', (e) => e.value), 'in_transit');
  assert.equal(await page.$eval('#w1-si-word-1', (e) => e.value), '');
  assert.equal(await page.$$eval('#w1-si-card b', (l) => l.length), 0);
  await fill(page, 'w1-si-word-1', 'delivered');
  await tap(page, '[data-w1-si="Check and show the counts"]');
  await waitText(page, /The counts for this file/);
  assert.deepEqual(sent(calls, 'check'), [{ token: 'login-jwt', action: 'check', connection_id: 'cc', text: CSV, columns: { trackingNumber: 'Waybill', rawStatus: 'State', location: 'Town' }, status_words: { 'In <b>transit</b>': 'in_transit', Done: 'delivered' } }]);
  assert.match(await text(page), /Parcels to save: 3/); assert.match(await text(page), /Repeated tracking numbers: 1/);
  assert.equal(sent(calls, 'commit').length, 0);
  assert.equal(await page.$eval('[data-w1-si="Save the parcels"]', (e) => e.disabled), true);
  await page.evaluate(() => { const c = document.getElementById('w1-si-ok'); c.checked = true; c.dispatchEvent(new Event('change')); });
  await page.evaluate(() => { const b = document.querySelector('[data-w1-si="Save the parcels"]'); b.click(); b.click(); });
  await waitText(page, /Parcels saved: 3/);
  assert.deepEqual(sent(calls, 'commit'), [{ token: 'login-jwt', action: 'commit', connection_id: 'cc', text: CSV, columns: CHECK.columns, status_words: CHECK.statusWords, confirm_token: 'imp-tok', seller_confirmed: true }]);
});

test('a pasted list of tracking numbers has no columns to choose and no status words', { skip }, async () => {
  const calls = [];
  const pre = { ok: true, rows: 2, headers: ['tracking'], pastedList: true, columns: {}, columnsMissing: [], statuses: null };
  const { page } = await openApp(FLOW({ preview: { json: pre } }), calls);
    await load(page);
  await fill(page, 'w1-si-label', 'List'); await tap(page, '[data-w1-si="Start"]'); await page.waitForSelector('#w1-si-paste');
  await fill(page, 'w1-si-paste', 'T1\nT2');
  await tap(page, '[data-w1-si="Read the file"]');
  await waitText(page, /A list of tracking numbers/);
  assert.equal(await page.$$eval('#w1-si-col-0', (l) => l.length), 0);
  await tap(page, '[data-w1-si="Check and show the counts"]');
  await waitText(page, /The counts for this file/);
  assert.deepEqual(sent(calls, 'check'), [{ token: 'login-jwt', action: 'check', connection_id: 'cc', text: 'T1\nT2' }]);
});

test('the tracking column is required before check; a file over 2 MB or an empty choice is refused on the screen with no call', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW(), calls);
  await load(page);
  await fill(page, 'w1-si-label', 'X'); await tap(page, '[data-w1-si="Start"]'); await page.waitForSelector('#w1-si-file');
  await tap(page, '[data-w1-si="Read the file"]');
  assert.match(await msg(page), /Choose a file or paste a list first/);
  await page.setInputFiles('#w1-si-file', { name: 'big.csv', mimeType: 'text/csv', buffer: Buffer.alloc(2 * 1024 * 1024 + 10, 'a') });
  await tap(page, '[data-w1-si="Read the file"]');
  await page.waitForFunction(() => /too big/.test(document.getElementById('w1-si-msg').textContent));
  assert.equal(sent(calls, 'preview').length, 0);
  await page.setInputFiles('#w1-si-file', { name: 'a.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) });
  await tap(page, '[data-w1-si="Read the file"]');
  await waitText(page, /Which column is which/);
  await fill(page, 'w1-si-col-0', '');
  await tap(page, '[data-w1-si="Check and show the counts"]');
  assert.match(await msg(page), /Please choose this column/);
  assert.equal(sent(calls, 'check').length, 0);
});

test('refusals in plain words; commit refusals, 429 and a lost connection are never resent', { skip }, async () => {
  for (const a of [{ json: { ok: false, error: 'token_invalid', message: 'door words' } }, { json: { ok: false, error: 'bad_columns' } }, { status: 429 }, { abort: true }, { json: { ok: false, error: 'config_invalid' } }]) {
    const calls = [];
    const { page } = await openApp(FLOW({ commit: a }), calls);
    await load(page);
    await fill(page, 'w1-si-label', 'X'); await tap(page, '[data-w1-si="Start"]'); await page.waitForSelector('#w1-si-file');
    await page.setInputFiles('#w1-si-file', { name: 'a.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) });
    await tap(page, '[data-w1-si="Read the file"]'); await waitText(page, /Which column is which/);
    await tap(page, '[data-w1-si="Check and show the counts"]'); await waitText(page, /The counts/);
    await page.evaluate(() => { const c = document.getElementById('w1-si-ok'); c.checked = true; c.dispatchEvent(new Event('change')); });
    await tap(page, '[data-w1-si="Save the parcels"]');
    await page.waitForFunction(() => { const m = document.getElementById('w1-si-msg'); return m && /\S/.test(m.textContent) && !/Working/.test(m.textContent); });
    assert.equal(sent(calls, 'commit').length, 1);
    assert.doesNotMatch(await msg(page), /door words/);
  }
});

test('a newer file for an earlier spreadsheet connection: reimport once, counts and unexplained statuses shown', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW(), calls);
  await load(page);
  await tap(page, '[data-w1-si="Import a newer file"]');
  await page.waitForSelector('#w1-si-paste');
  await fill(page, 'w1-si-paste', CSV);
  await tap(page, '[data-w1-si="Read the file"]');
  await waitText(page, /Parcels saved: 2/);
  assert.deepEqual(sent(calls, 'reimport'), [{ token: 'login-jwt', action: 'reimport', connection_id: FID, text: CSV }]);
  const t = await text(page);
  assert.match(t, /could not be saved: 1/); assert.match(t, /Zzz/);
});

test('door off (503, 404, 502, not_available, not_ready, refused connection), no login, login refusals: hidden; no seller id in any body', { skip }, async () => {
  for (const a of [{ status: 503, json: { code: 'not_ready' } }, { status: 404 }, { status: 502 }, { json: { ok: false, error: 'not_available' } }, { abort: true }, { json: { ok: false, error: 'not_logged_in' } }, { json: { ok: false, error: 'no_seller' } }, { json: { ok: true } }, { json: { ok: false, error: 'bad_action' } }]) {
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
  await load(t.page);
  await fill(t.page, 'w1-si-label', 'X'); await tap(t.page, '[data-w1-si="Start"]'); await t.page.waitForSelector('#w1-si-file');
  for (const c of c2) assert.ok(!('seller_id' in c) && !('chat_id' in c) && !('sellerId' in c));
});
