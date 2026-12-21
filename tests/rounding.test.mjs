// Run with:  node --test tests/rounding.test.mjs
// Settings: optional rounding of the second-currency amount (exact / up / down to a step), switch W1_RND (OFF). The delivery-fees door is faked; test data only.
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
test('switch OFF, ASCII, one address, no table access, no currency, country or rate typed in, tokens only', () => {
  assert.match(html, /const W1_RND = \{ flag: false,/);
  const js = html.slice(html.indexOf('w1-rounding:js:start'), html.indexOf('w1-rounding:js:end'));
  assert.equal([...js].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok(!/\b(IQD|USD|EUR|GBP)\b|innerHTML|localStorage|rest\/v1/.test(js)); assert.ok((js.match(/https:\/\/sparklly/g) || []).length === 1 && js.includes('/webhook/shipping-fees'));
  const css = js.slice(js.indexOf('w1-rounding:css:start'), js.indexOf('w1-rounding:css:end'));
  assert.ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(css.replace(/var\([^)]*\)/g, '')));
});
let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await new Promise((resolve) => { const s = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(fs.readFileSync(file)); }); s.listen(0, '127.0.0.1', () => resolve(s)); }); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });
async function open(flag, handler) {
  const page = await browser.newPage({ viewport: { width: 420, height: 900 } }); const calls = [];
  await page.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (u.includes('/webhook/shipping-fees')) { const b = JSON.parse(route.request().postData()); calls.push(b); const a = handler ? handler(b) : { status: 503, json: { ok: false } }; return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json) }); }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(600);
  await page.evaluate((f) => { SELLER_CHAT_ID = 'web_s1'; getValidAuthToken = async function() { return 'test-token'; }; W1_RND.flag = f; }, flag);
  return { page, calls };
}
const door = (state) => (b) => { if (b.action === 'roundingGet') return { json: { ok: true, mode: state.mode, step: state.step, isDefault: !state.mode || state.mode === 'exact', example: '' } }; if (b.action === 'roundingSet') { if (b.mode !== 'exact' && !(Number(b.step) > 0)) return { json: { ok: false, error: 'bad_step', message: 'The step must be a number above zero.' } }; state.mode = b.mode; state.step = b.step || null; return { json: { ok: true, setting: { mode: state.mode, step: state.step }, previous: { mode: 'exact', step: null, wasDefault: true } } }; } };
const change = (page, id, v) => page.evaluate(([i, val]) => { const e = document.getElementById(i); e.value = val; e.dispatchEvent(new Event('change')); }, [id, v]);
test('rounding helper: up and down to a step, exact when no step or mode', { skip }, async () => {
  const { page } = await open(false);
  assert.deepEqual(await page.evaluate(() => [w1RndRound(16225, 'up', 250), w1RndRound(16225, 'down', 1000), w1RndRound(16225, 'exact', 250), w1RndRound(16225, 'up', 0), w1RndRound(16250, 'up', 250)]), [16250, 16000, 16225, 16225, 16250]); await page.close();
});
test('OFF: no row and no door call', { skip }, async () => { const { page, calls } = await open(false); await page.evaluate(() => w1RndLoad()); await page.waitForTimeout(300); assert.equal(await page.evaluate(() => !!document.getElementById('w1rnd-row')), false); assert.equal(calls.length, 0); await page.close(); });
test('ON: default is exact with no step box; up asks for the step first, then one set call with token, action, mode and step; example shows', { skip }, async () => {
  const state = { mode: 'exact', step: null }; const { page, calls } = await open(true, door(state));
  await page.evaluate(() => w1RndLoad()); await page.waitForTimeout(400);
  assert.deepEqual(calls[0], { token: 'test-token', action: 'roundingGet' });
  assert.equal(await page.evaluate(() => document.getElementById('w1rnd-mode').value), 'exact'); assert.equal(await page.evaluate(() => document.getElementById('w1rnd-step-wrap').style.display), 'none');
  await change(page, 'w1rnd-mode', 'up'); await page.waitForTimeout(200); assert.equal(calls.length, 1); assert.match(await page.textContent('#w1rnd-msg'), /Type the step first/);
  await change(page, 'w1rnd-step', '250'); await page.waitForTimeout(400);
  assert.deepEqual(calls[1], { token: 'test-token', action: 'roundingSet', mode: 'up', step: '250' }); assert.equal(await page.evaluate(() => document.getElementById('w1rnd-mode').value), 'up');
  assert.match(await page.textContent('#w1rnd-example'), /becomes/); await page.close();
});
test('ON: saved choice shows; a bad step and a refused save say so plainly; door off hides the row', { skip }, async () => {
  const a = await open(true, door({ mode: 'down', step: '1000' })); await a.page.evaluate(() => w1RndLoad()); await a.page.waitForTimeout(400);
  assert.equal(await a.page.evaluate(() => document.getElementById('w1rnd-mode').value), 'down'); assert.equal(await a.page.evaluate(() => document.getElementById('w1rnd-step').value), '1000');
  await change(a.page, 'w1rnd-step', 'abc'); await a.page.waitForTimeout(200); assert.match(await a.page.textContent('#w1rnd-msg'), /above zero/); assert.equal(a.calls.length, 1);
  await a.page.close();
  const b = await open(true, (x) => x.action === 'roundingGet' ? { json: { ok: true, mode: 'exact', step: null } } : { json: { ok: false, error: 'not_saved', message: 'It was not saved. Nothing was changed.' } });
  await b.page.evaluate(() => w1RndLoad()); await b.page.waitForTimeout(300); await b.page.evaluate(() => { W1_RND.step = 250; }); await change(b.page, 'w1rnd-mode', 'down'); await b.page.waitForTimeout(300);
  assert.match(await b.page.textContent('#w1rnd-msg'), /Nothing was changed/); await b.page.close();
  const c = await open(true); await c.page.evaluate(() => w1RndLoad()); await c.page.waitForTimeout(300); assert.equal(await c.page.evaluate(() => { const r = document.getElementById('w1rnd-row'); return !r || r.style.display === 'none'; }), true); await c.page.close();
});
