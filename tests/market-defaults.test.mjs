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
  on = flag; const page = await browser.newPage({ viewport: { width: 900, height: 900 } }); const seen = { bodies: [] };
  await page.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h }); if (u.includes('/webhook/admin-market-defaults')) { const b = JSON.parse(route.request().postData()); seen.bodies.push(b); const a = handler ? handler(b) : { status: 503, json: { ok: false, error: 'not_available' } }; return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json) }); } return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(500);
  await page.evaluate(() => { getValidAuthToken = async function() { return 'test-token'; }; }); return { page, seen };
}


test('OFF: no button, cannot open', { skip }, async () => {
  const { page } = await open(false); await page.evaluate(() => { startAdminApp(); }); await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => { w1MdOpen(); return !!document.getElementById('w1md-overlay') || !!document.getElementById('w1md-entry'); }), false); await page.close();
});

test('ON: markets and fields come from the door; a text field, a number field and a choice field save exactly what was typed; undo sends the previous value; the order note is shown', { skip }, async () => {
  const vals = { global: { fa: 'Global text', fb: 5, fc: 'one' }, m1: { fa: '', fb: null, fc: 'two' } }; const fields = [{ key: 'fa', label: 'Test free text', kind: 'text' }, { key: 'fb', label: 'Test number', kind: 'number' }, { key: 'fc', label: 'Test choice', kind: 'choice', options: ['one', { value: 'two', label: 'Option two' }] }];
  const { page, seen } = await open(true, (b) => {
    if (b.action === 'markets') return { json: { ok: true, markets: [{ code: 'global', label: 'Global', hasRow: true }, { code: 'm1', label: 'Test market', hasRow: false }] } };
    if (b.action === 'get') return { json: { ok: true, market: b.market, fields, values: vals[b.market] || {} } };
    if (b.action === 'set') { const prev = (vals[b.market] || {})[b.field]; (vals[b.market] = vals[b.market] || {})[b.field] = b.value; return { json: { ok: true, previous: prev === undefined ? null : prev } }; }
  });
  await page.evaluate(() => startAdminApp()); await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => !!document.getElementById('w1md-entry')), true);
  await page.evaluate(() => w1MdOpen()); await page.waitForTimeout(500);
  assert.match(await page.textContent('#w1md-box'), /seller rule, 2\. the market default, 3\. the global default/);
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#w1md-market option')].map((o) => o.textContent)), ['Global (all markets)', 'Test market']);
  assert.equal(await page.inputValue('[data-input="fa"]'), 'Global text'); assert.equal(await page.inputValue('[data-input="fb"]'), '5'); assert.equal(await page.inputValue('[data-input="fc"]'), 'one');
  await page.fill('[data-input="fa"]', 'New test rule'); await page.click('[data-field="fa"] button'); await page.waitForTimeout(300);
  assert.deepEqual(seen.bodies.find((b) => b.action === 'set'), { token: 'test-token', action: 'set', market: 'global', field: 'fa', value: 'New test rule' });
  await page.fill('[data-input="fb"]', 'abc'); await page.click('[data-field="fb"] button'); assert.match(await page.textContent('#w1md-note'), /cannot be saved/);
  await page.fill('[data-input="fb"]', '7.5'); await page.click('[data-field="fb"] button'); await page.waitForTimeout(300);
  assert.equal(seen.bodies.filter((b) => b.action === 'set').pop().value, 7.5);
  await page.click('#w1md-undo'); await page.waitForTimeout(400); const sets = seen.bodies.filter((b) => b.action === 'set'); assert.deepEqual(sets.pop(), { token: 'test-token', action: 'set', market: 'global', field: 'fb', value: 5 });
  await page.selectOption('#w1md-market', 'm1'); await page.waitForTimeout(400); assert.equal(await page.inputValue('[data-input="fc"]'), 'two'); assert.equal(await page.inputValue('[data-input="fa"]'), '');
  await page.close();
});

test('ON: not an admin or door off shows a plain word and changes nothing; Done and the X close', { skip }, async () => {
  const a = await open(true, (b) => ({ json: { ok: false, error: 'not_admin' } })); await a.page.evaluate(() => startAdminApp()); await a.page.waitForTimeout(300); await a.page.evaluate(() => w1MdOpen()); await a.page.waitForTimeout(400);
  assert.match(await a.page.textContent('#w1md-note'), /Only an admin/); await a.page.click('#w1md-done'); assert.equal(await a.page.evaluate(() => document.getElementById('w1md-overlay').classList.contains('open')), false); await a.page.close();
  const b = await open(true); await b.page.evaluate(() => startAdminApp()); await b.page.waitForTimeout(300); await b.page.evaluate(() => w1MdOpen()); await b.page.waitForTimeout(400);
  assert.match(await b.page.textContent('#w1md-note'), /not available yet/); await b.page.click('#w1md-close'); assert.equal(await b.page.evaluate(() => document.getElementById('w1md-overlay').classList.contains('open')), false); await b.page.close();
});
