// Run with:  node --test tests/admin-ask-defaults.test.mjs
// The admin window for the platform "when to ask" defaults, behind switch W1_ASK (OFF). Test data only.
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

test('switch OFF, ASCII, no currency or market word, one address (the admin door), theme tokens', () => {
  assert.match(html, /const W1_ASK = \{ flag: false,/);
  const js = html.slice(html.indexOf('w1-ask-defaults:js:start'), html.indexOf('w1-ask-defaults:js:end'));
  const css = html.slice(html.indexOf('w1-ask-defaults:css:start'), html.indexOf('w1-ask-defaults:css:end'));
  for (const b of [js, css]) assert.equal([...b].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok((js.match(/https?:\/\//g) || []).length === 1 && js.includes('/webhook/admin-ask-defaults'));
  assert.ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(css.replace(/var\([^)]*\)/g, '')));
  assert.ok(!/margin-left|margin-right|padding-left|padding-right|text-align: (left|right)/.test(css));
});

let server; let browser; let base; let on = false;
function makeServer() { return new Promise((resolve) => { const srv = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } let body = fs.readFileSync(file); if (f === '/index.html' && on) body = Buffer.from(body.toString('utf8').replace('const W1_ASK = { flag: false', 'const W1_ASK = { flag: true')); res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(body); }); srv.listen(0, '127.0.0.1', () => resolve(srv)); }); }
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });
async function open(flag, handler) {
  on = flag; const page = await browser.newPage({ viewport: { width: 900, height: 800 } }); const seen = [];
  await page.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h }); if (u.includes('/webhook/admin-ask-defaults')) { const body = JSON.parse(route.request().postData()); seen.push(body); const out = handler(body); return route.fulfill({ status: out.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(out.body) }); } return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(500);
  await page.evaluate(() => { loadValidAuthToken = async function() { return 'test-admin-token'; }; document.getElementById('w1adm-rows') && 0; W1_ADM.on = true; const l = document.getElementById('landing'); if (l) l.remove(); document.getElementById('app').style.display = 'flex'; w1AdmDrawRows(); document.getElementById('w1adm-tab-content').style.display = 'flex'; });
  return { page, seen };
}

test('OFF: no row, cannot open', { skip }, async () => {
  const { page } = await open(false, () => ({ body: { ok: false } }));
  assert.equal(await page.evaluate(() => !!document.getElementById('w1adm-askwhen') || !!window.w1AskOpen && window.w1AskOpen() === true), false); await page.close();
});

test('ON: a row in the admin settings opens the window, loads the four values, saves one change at a time, puts the old value back on a refusal', { skip }, async () => {
  let fail = false;
  const { page, seen } = await open(true, (b) => b.action === 'get' ? { body: { ok: true, columnsReady: true, values: { name: 'start', phone: 'order', city: null, other: 'never' } } } : (fail ? { body: { ok: false, error: 'not_saved', message: 'It was not saved.' } } : { body: { ok: true, field: b.field, value: b.value, previous: null, columnsReady: true } }));
  assert.equal(await page.evaluate(() => !!document.getElementById('w1adm-askwhen')), true);
  await page.click('#w1adm-askwhen'); await page.waitForTimeout(400);
  const r = await page.evaluate(() => ({ vals: ['name', 'phone', 'city', 'other'].map((k) => document.getElementById('w1ask-' + k).value), opts: [...document.getElementById('w1ask-name').options].map((o) => o.value), h: [...document.querySelectorAll('#w1ask-box select, #w1ask-box button')].map((e) => Math.round(e.getBoundingClientRect().height)) }));
  assert.deepEqual(r.vals, ['start', 'order', '', 'never']); assert.deepEqual(r.opts, ['', 'start', 'order', 'never']); assert.ok(r.h.every((x) => x >= 44), r.h.join(','));
  await page.selectOption('#w1ask-city', 'order'); await page.waitForTimeout(300);
  assert.deepEqual(seen[seen.length - 1], { token: 'test-admin-token', action: 'set', field: 'city', value: 'order' });
  assert.match(await page.textContent('#w1ask-note'), /Saved/);
  await page.selectOption('#w1ask-name', ''); await page.waitForTimeout(300);
  assert.deepEqual(seen[seen.length - 1], { token: 'test-admin-token', action: 'set', field: 'name', value: '' });
  fail = true; await page.selectOption('#w1ask-phone', 'never'); await page.waitForTimeout(300);
  assert.equal(await page.inputValue('#w1ask-phone'), 'order'); assert.match(await page.textContent('#w1ask-note'), /not saved/i);
  await page.click('#w1ask-done'); assert.equal(await page.evaluate(() => document.getElementById('w1ask-overlay').classList.contains('open')), false);
  await page.close();
});

test('ON: door not live (503) and not_available give a plain note', { skip }, async () => {
  for (const out of [{ status: 503, body: { ok: false, error: 'not_ready' } }, { body: { ok: false, error: 'not_available' } }]) {
    const { page } = await open(true, () => out); await page.click('#w1adm-askwhen'); await page.waitForTimeout(400);
    assert.match(await page.textContent('#w1ask-note'), /not available yet/); await page.close();
  }
  on = false;
});
