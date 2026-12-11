// Run with:  node --test tests/*.test.mjs
// Customers export screen (build chat W1). Inert (flag off). The door is answered by the test: nothing leaves the test.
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
  const start = html0.indexOf('w1-customers-export-screen:' + kind + ':start');
  const end = html0.indexOf('w1-customers-export-screen:' + kind + ':end');
  assert.ok(start > 0 && end > start, 'marked block missing: ' + kind);
  return html0.slice(start, end);
}

test('the new code and this test file are ASCII only, the flag is off, and no direct database call, seller id, console log or main chat function is used', () => {
  const files = { 'this test file': fs.readFileSync(fileURLToPath(import.meta.url), 'utf8') };
  for (const k of ['css', 'html', 'row', 'js']) files['block ' + k] = marked(k);
  for (const [name, text] of Object.entries(files)) assert.equal([...text].filter((c) => c.charCodeAt(0) > 127).length, 0, name);
  const js = marked('js');
  assert.ok(/const W1_CE = \{ flag: false,/.test(js));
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

const CSV = { ok: true, format: 'csv', count: 2, truncated: false, columns: ['name', 'phone'], fileName: 'customers-2026-12-03.csv', csv: 'name,phone\r\nA,1\r\nB,2\r\n' };
async function open(answer, calls, flag) {
  const page = await browser.newPage({ viewport: { width: 420, height: 900 }, acceptDownloads: true });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (/\/webhook\/seller-customers-export$/.test(u)) {
      const body = JSON.parse(route.request().postData() || '{}');
      calls.push(body);
      const a = (answer && answer(body)) || { json: body.action === 'count' ? { ok: true, count: 2, truncated: false } : body.action === 'export' ? CSV : { ok: false, error: 'bad_action' } };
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
        if (f) { W1_CE.flag = true; w1GateRegister('ce-menu-row', W1_CE_URL, 'availability'); }
      }, !!flag);
      break;
    } catch (e) { if (i === 5) throw e; await page.waitForTimeout(500); }
  }
  return { page, errors };
}
const tap = (page, sel) => page.evaluate((s) => document.querySelector(s).click(), sel);
async function show(page) {
  await page.evaluate(async () => { await w1GateProbe('ce-menu-row'); });
  await tap(page, '#ce-menu-row');
  await page.waitForSelector('#ce-export');
}
const real = (calls) => calls.filter((c) => c.action !== 'availability');

test('with the flag off the row is hidden, nothing is called and the screen does not open', { skip }, async () => {
  const calls = [];
  const { page, errors } = await open(null, calls, false);
  assert.equal(await page.$eval('#ce-menu-row', (e) => getComputedStyle(e).display), 'none');
  await page.evaluate(() => openCustomersExport());
  assert.equal(await page.$eval('#ce-tab-content', (e) => e.style.display), 'none');
  assert.equal(calls.length, 0);
  assert.deepEqual(errors, []);
  await page.close();
});

test('the row appears only after the door answers; a 503 keeps it hidden', { skip }, async () => {
  const a = await open(() => ({ status: 503, json: { code: 'not_ready' } }), [], true);
  await a.page.evaluate(async () => { await w1GateProbe('ce-menu-row'); });
  assert.equal(await a.page.$eval('#ce-menu-row', (e) => getComputedStyle(e).display), 'none');
  await a.page.close();
  const b = await open(null, [], true);
  await b.page.evaluate(async () => { await w1GateProbe('ce-menu-row'); });
  assert.notEqual(await b.page.$eval('#ce-menu-row', (e) => getComputedStyle(e).display), 'none');
  await b.page.close();
});

test('count shows only the number; a truncated list is said in words', { skip }, async () => {
  const calls = [];
  const { page } = await open((b) => b.action === 'count' ? { json: { ok: true, count: 20000, truncated: true } } : null, calls, true);
  await show(page);
  await tap(page, '#ce-count');
  await page.waitForFunction(() => /Customers: /.test(document.getElementById('ce-msg').textContent));
  assert.match(await page.$eval('#ce-msg', (e) => e.textContent), /longer than one file/);
  assert.deepEqual(real(calls), [{ token: 'test-token', action: 'count' }]);
  await page.close();
});

test('CSV download: one export call, a file with the Excel mark and the door text, its name kept safe, and no customer rows on the screen', { skip }, async () => {
  const calls = [];
  const { page, errors } = await open((b) => b.action === 'export' ? { json: Object.assign({}, CSV, { fileName: '../customers-2026-12-03.csv' }) } : null, calls, true);
  await show(page);
  const dl = page.waitForEvent('download');
  await tap(page, '#ce-export');
  const d = await dl;
  assert.equal(d.suggestedFilename(), 'customers-2026-12-03.csv');
  const buf = fs.readFileSync(await d.path());
  assert.equal(buf.slice(0, 3).toString('hex'), 'efbbbf');
  assert.equal(buf.slice(3).toString('utf8'), CSV.csv);
  await page.waitForFunction(() => /File saved/.test(document.getElementById('ce-msg').textContent));
  assert.deepEqual(real(calls), [{ token: 'test-token', action: 'export', format: 'csv' }]);
  assert.ok(!/A,1|B,2/.test(await page.$eval('#ce-content', (e) => e.textContent)));
  assert.deepEqual(errors, []);
  await page.close();
});

test('JSON download uses the rows from the door; an empty list, a refusal and a 503 save nothing', { skip }, async () => {
  const calls = [];
  const { page } = await open((b) => b.action === 'export' ? { json: { ok: true, format: 'json', count: 1, truncated: false, columns: ['name'], rows: [{ name: 'A' }] } } : null, calls, true);
  await show(page);
  await page.selectOption('#ce-format', 'json');
  const dl = page.waitForEvent('download');
  await tap(page, '#ce-export');
  const d = await dl;
  assert.equal(JSON.parse(fs.readFileSync(await d.path(), 'utf8'))[0].name, 'A');
  assert.equal(real(calls)[0].format, 'json');
  await page.close();
  for (const [ans, re] of [[{ json: { ok: true, format: 'csv', count: 0, csv: '' } }, /no customers/], [{ json: { ok: false, error: 'read_failed', message: 'x' } }, /Nothing was saved/], [{ status: 503, json: {} }, /not available yet/]]) {
    const { page: p } = await open((b) => b.action === 'export' ? ans : null, [], true);
    await show(p);
    let downloaded = false; p.on('download', () => { downloaded = true; });
    await tap(p, '#ce-export');
    await p.waitForFunction((src) => new RegExp(src).test(document.getElementById('ce-msg').textContent), re.source);
    assert.equal(downloaded, false);
    await p.close();
  }
});
