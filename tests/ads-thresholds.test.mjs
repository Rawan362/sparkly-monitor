// Run with:  node --test tests/ads-thresholds.test.mjs
// The advisor thresholds window, behind switch W1_TH (OFF). Numbers only; the door call is set later.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let chromium = null;
try { chromium = createRequire(import.meta.url)('playwright').chromium; } catch (e) { try { chromium = createRequire('/opt/node-tools/node_modules/')('playwright').chromium; } catch (e2) { chromium = null; } }
const skip = chromium ? false : 'Playwright is not installed';
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

test('switch OFF, ASCII, no currency or market word, no address of its own', () => {
  assert.match(html, /const W1_TH = \{ flag: false, call: null, busy: false,/);
  const js = html.slice(html.indexOf('w1-ads-thresholds:js:start'), html.indexOf('w1-ads-thresholds:js:end'));
  const css = html.slice(html.indexOf('w1-ads-thresholds:css:start'), html.indexOf('w1-ads-thresholds:css:end'));
  for (const b of [js, css]) assert.equal([...b].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok(!/\b(IQD|USD|dollar|dinar|iraq|arabic|english)\b/i.test(js), 'no currency, market or language word');
  assert.ok((js.match(/https?:\/\//g) || []).length === 1 && js.includes('/webhook/seller-ads-advisor-tracking'), 'one address: the advisor door');
  assert.ok(!/margin-left|margin-right|padding-left|padding-right|text-align: (left|right)/.test(css));
});

let server; let browser; let base; let on = false;
function makeServer() { return new Promise((resolve) => { const srv = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } let body = fs.readFileSync(file); if (f === '/index.html' && on) body = Buffer.from(body.toString('utf8').replace('const W1_TH = { flag: false', 'const W1_TH = { flag: true')); res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(body); }); srv.listen(0, '127.0.0.1', () => resolve(srv)); }); }
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });
async function open(flag) {
  on = flag; const page = await browser.newPage({ viewport: { width: 900, height: 800 } });
  await page.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h }); if (u.includes('/webhook/')) return route.fulfill({ status: 503, contentType: 'application/json', headers: h, body: '{"ok":false,"code":"not_available"}' }); return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(500); return page;
}

test('OFF: it cannot open', { skip }, async () => {
  const page = await open(false); await page.evaluate(() => w1ThOpen());
  assert.equal(await page.evaluate(() => !!document.getElementById('w1th-overlay')), false); await page.close();
});

test('ON, door not live (503): offered defaults as hints, a plain note, Done closes; targets 44 px and up', { skip }, async () => {
  const page = await open(true); await page.evaluate(() => { getValidAuthToken = async function() { return 'test-token'; }; return w1ThOpen(); });
  const r = await page.evaluate(() => ({ ph: ['waitDays', 'editMessages', 'scaleUpRoas', 'scaleDownRoas'].map((k) => document.getElementById('w1th-' + k).placeholder), note: document.getElementById('w1th-note').textContent, mins: [...document.querySelectorAll('#w1th-box input, #w1th-box button')].map((e) => Math.round(e.getBoundingClientRect().height)), open: document.getElementById('w1th-overlay').classList.contains('open') }));
  assert.deepEqual(r.ph, ['3', '10', '3', '1.5']); assert.match(r.note, /not available/); assert.ok(r.mins.every((h) => h >= 44), r.mins.join(',')); assert.equal(r.open, true);
  await page.click('#w1th-done'); assert.equal(await page.evaluate(() => document.getElementById('w1th-overlay').classList.contains('open')), false); await page.close();
});

test('ON with a door: loads the saved values, rejects bad numbers, saves the four values (empty = default as null)', { skip }, async () => {
  const page = await open(true);
  const r = await page.evaluate(async () => {
    const calls = []; W1_TH.call = async function (action, extra) { calls.push([action, extra]); if (action === 'get_thresholds') return { ok: true, settings: { waitDays: 5, editMessages: 12, scaleUpRoas: 4, scaleDownRoas: 2 }, defaults: { waitDays: 3, editMessages: 10, scaleUpRoas: 3, scaleDownRoas: 1.5 } }; return { ok: true }; };
    await w1ThOpen(); const loaded = ['waitDays', 'editMessages', 'scaleUpRoas', 'scaleDownRoas'].map((k) => document.getElementById('w1th-' + k).value);
    document.getElementById('w1th-editMessages').value = '2.5'; await w1ThSave(); const bad1 = document.getElementById('w1th-note').textContent; const savedBefore = calls.filter((c) => c[0] === 'save_thresholds').length;
    document.getElementById('w1th-editMessages').value = '12'; document.getElementById('w1th-scaleDownRoas').value = '5'; await w1ThSave(); const bad2 = document.getElementById('w1th-note').textContent;
    document.getElementById('w1th-scaleDownRoas').value = '2'; document.getElementById('w1th-waitDays').value = ''; await w1ThSave();
    return { loaded, bad1, bad2, savedBefore, last: calls[calls.length - 1], open: document.getElementById('w1th-overlay').classList.contains('open') };
  });
  assert.deepEqual(r.loaded, ['5', '12', '4', '2']); assert.match(r.bad1, /Check the numbers/); assert.match(r.bad2, /Check the numbers/); assert.equal(r.savedBefore, 0);
  assert.equal(r.last[0], 'save_thresholds'); assert.deepEqual(r.last[1].values, { editMessages: 12, scaleUpRoas: 4, scaleDownRoas: 2 }); assert.equal(r.open, false);
  await page.close(); on = false;
});

test('ON: the advisor window gets a Thresholds button; OFF: the header is unchanged', { skip }, async () => {
  let page = await open(false);
  assert.equal(await page.evaluate(() => !!document.getElementById('w1th-entry')), false); await page.close();
  page = await open(true);
  const r = await page.evaluate(() => { const b = document.getElementById('w1th-entry'); return { has: !!b, inHeader: !!b && b.parentNode.id === 'w1adv-header-row' }; });
  assert.deepEqual(r, { has: true, inHeader: true }); await page.close(); on = false;
});
