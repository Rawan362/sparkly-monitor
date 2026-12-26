// Run with:  node --test tests/market-defaults.test.mjs
// The admin market defaults window (free-text default rules per market), behind switch W1_MD (OFF). Test data only.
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

test('switch OFF, ASCII, one address (the market defaults door), theme tokens, no table access, no fixed scenario field, no market named in code', () => {
  assert.match(html, /const W1_MD = \{ flag: false,/);
  const js = html.slice(html.indexOf('w1-market-defaults:js:start'), html.indexOf('w1-market-defaults:js:end'));
  const css = js.slice(js.indexOf('w1-market-defaults:css:start'), js.indexOf('w1-market-defaults:css:end'));
  assert.equal([...js].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok((js.match(/https?:\/\//g) || []).length === 1 && js.includes('/webhook/admin-market-defaults'));
  assert.ok(!/rest\/v1|SUPABASE/.test(js), 'no direct table access');
  assert.ok(!/ask_name|ask_city|ask_phone|default_ask|custom_rules|iraq|usa|china|IQD|USD/i.test(js), 'no fixed field or market');
  assert.ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(css.replace(/var\([^)]*\)/g, '')), 'colours only through tokens');
  assert.ok(!/margin-left|margin-right|padding-left|padding-right|text-align: (left|right)/.test(css));
});

let server; let browser; let base; let on = false;
function makeServer() { return new Promise((resolve) => { const srv = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } let body = fs.readFileSync(file); if (f === '/index.html' && on) body = Buffer.from(body.toString('utf8').replace('const W1_MD = { flag: false', 'const W1_MD = { flag: true')); res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(body); }); srv.listen(0, '127.0.0.1', () => resolve(srv)); }); }
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });
async function open(flag, handler) {
  on = flag; const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 900, height: 900 } }); const seen = { bodies: [] };
  await page.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h }); if (u.includes('/webhook/admin-market-defaults')) { const b = JSON.parse(route.request().postData()); seen.bodies.push(b); const a = handler ? handler(b) : { status: 503, json: { ok: false, error: 'not_available' } }; return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json) }); } return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(500);
  await page.evaluate(() => { getValidAuthToken = async function() { return 'test-token'; }; }); return { page, seen };
}


test('OFF: no button, cannot open', { skip }, async () => {
  const { page } = await open(false); await page.evaluate(() => { startAdminApp(); }); await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => { w1MdOpen(); return !!document.getElementById('w1md-overlay') || !!document.getElementById('w1md-entry'); }), false); await page.close();
});

test('ON: markets and fields come from the door; any text saves exactly as typed; clearing and undo send the previous text; the order note is shown', { skip }, async () => {
  const vals = { global: { fa: 'Global text', fb: null }, m1: { fa: null, fb: 'Market text' } };
  const { page, seen } = await open(true, (b) => {
    if (b.action === 'markets') return { json: { ok: true, global: true, markets: [{ code: 'm1', name: 'Test market', hasDefaults: false }], fields: ['fa', 'field_two'] } };
    if (b.action === 'get') return { json: { ok: true, market: b.market, exists: true, values: { fa: (vals[b.market] || {}).fa == null ? null : vals[b.market].fa, field_two: (vals[b.market] || {}).fb == null ? null : vals[b.market].fb } } };
    if (b.action === 'set') { const k = b.field === 'fa' ? 'fa' : 'fb'; const prev = (vals[b.market] || {})[k]; (vals[b.market] = vals[b.market] || {})[k] = b.value === '' ? null : b.value; return { json: { ok: true, market: b.market, field: b.field, value: b.value, previous: prev == null ? null : prev } }; }
  });
  await page.evaluate(() => startAdminApp()); await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => !!document.getElementById('w1md-entry')), true);
  await page.evaluate(() => w1MdOpen()); await page.waitForTimeout(500);
  assert.match(await page.textContent('#w1md-box'), /seller rule, 2\. the market default, 3\. the global default/);
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#w1md-market option')].map((o) => o.textContent)), ['Global (all markets)', 'Test market']);
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.w1md-item label')].map((l) => l.firstChild.textContent)), ['Fa', 'Field two']);
  assert.equal(await page.inputValue('[data-input="fa"]'), 'Global text'); assert.equal(await page.inputValue('[data-input="field_two"]'), '');
  await page.fill('[data-input="fa"]', 'New test rule'); await page.click('[data-field="fa"] button'); await page.waitForTimeout(300);
  assert.deepEqual(seen.bodies.find((b) => b.action === 'set'), { token: 'test-token', action: 'set', market: 'global', field: 'fa', value: 'New test rule' });
  await page.fill('[data-input="fa"]', ''); await page.click('[data-field="fa"] button'); await page.waitForTimeout(300);
  assert.equal(seen.bodies.filter((b) => b.action === 'set').pop().value, '');
  await page.click('#w1md-undo'); await page.waitForTimeout(400); assert.deepEqual(seen.bodies.filter((b) => b.action === 'set').pop(), { token: 'test-token', action: 'set', market: 'global', field: 'fa', value: 'New test rule' });
  await page.selectOption('#w1md-market', 'm1'); await page.waitForTimeout(400); assert.equal(await page.inputValue('[data-input="field_two"]'), 'Market text'); assert.equal(await page.inputValue('[data-input="fa"]'), '');
  await page.close();
});

test('ON: not an admin or door off shows a plain word and changes nothing; Done and the X close', { skip }, async () => {
  const a = await open(true, (b) => ({ json: { ok: false, error: 'not_admin' } })); await a.page.evaluate(() => startAdminApp()); await a.page.waitForTimeout(300); await a.page.evaluate(() => w1MdOpen()); await a.page.waitForTimeout(400);
  assert.match(await a.page.textContent('#w1md-note'), /Only an admin/); await a.page.click('#w1md-done'); assert.equal(await a.page.evaluate(() => document.getElementById('w1md-overlay').classList.contains('open')), false); await a.page.close();
  const b = await open(true); await b.page.evaluate(() => startAdminApp()); await b.page.waitForTimeout(300); await b.page.evaluate(() => w1MdOpen()); await b.page.waitForTimeout(400);
  assert.match(await b.page.textContent('#w1md-note'), /not available yet/); await b.page.click('#w1md-close'); assert.equal(await b.page.evaluate(() => document.getElementById('w1md-overlay').classList.contains('open')), false); await b.page.close();
});
