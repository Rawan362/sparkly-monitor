// Run with:  node --test tests/rules-extras.test.mjs
// My rules extras (the defaults that apply to the seller, read only; an optional "applies only to" note), behind switch W1_MS (OFF). Test data only.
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

test('switch OFF, ASCII, read only (one address, no write call), no fixed field or market, nothing stored', () => {
  assert.match(html, /const W1_MS = \{ flag: false,/);
  const js = html.slice(html.indexOf('w1-rules-extras:js:start'), html.indexOf('w1-rules-extras:js:end'));
  assert.equal([...js].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok((js.match(/https?:\/\//g) || []).length === 1 && js.includes('/webhook/seller-market-defaults'));
  assert.ok(!/innerHTML|localStorage|rest\/v1|SUPABASE/.test(js));
  assert.ok(!/ask_name|ask_city|ask_phone|default_ask|iraq|usa|china|IQD|USD/i.test(js));
  assert.equal((js.match(/fetch\(/g) || []).length, 1);
});

let server; let browser; let base; let on = false;
function makeServer() { return new Promise((resolve) => { const srv = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } let body = fs.readFileSync(file); if (f === '/index.html') { let t = body.toString('utf8').replace('const W1_MR = { flag: false', 'const W1_MR = { flag: true'); if (on) t = t.replace('const W1_MS = { flag: false', 'const W1_MS = { flag: true'); body = Buffer.from(t); } res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(body); }); srv.listen(0, '127.0.0.1', () => resolve(srv)); }); }
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });
async function open(flag, defaults) {
  on = flag; const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 900, height: 900 } }); const seen = { rules: [], defaults: 0 };
  await page.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (u.includes('/webhook/seller-market-defaults')) { seen.defaults++; const a = defaults ? defaults() : { status: 503, json: { ok: false, error: 'not_available' } }; return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json) }); }
    if (u.includes('/webhook/seller-process-rules')) { const b = JSON.parse(route.request().postData()); seen.rules.push(b); const j = b.action === 'list' ? { ok: true, rules: [] } : { ok: true, count: 1, undoId: 'u1' }; return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: JSON.stringify(j) }); }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(500);
  await page.evaluate(() => { getValidAuthToken = async function() { return 'test-token'; }; }); return { page, seen };
}

test('OFF: no defaults section, no scope field, no call to the defaults door; adding a rule sends the text unchanged', { skip }, async () => {
  const { page, seen } = await open(false);
  await page.evaluate(() => w1MrOpen()); await page.waitForTimeout(400);
  assert.equal(seen.defaults, 0); assert.equal(await page.evaluate(() => document.getElementById('w1mr-defaults').children.length), 0); assert.equal(await page.evaluate(() => !!document.getElementById('w1mr-fscope')), false);
  await page.click('#w1mr-addbtn'); await page.fill('#w1mr-ftext', 'Test rule text'); await page.click('#w1mr-save'); await page.waitForTimeout(300);
  assert.equal(seen.rules.find((b) => b.action === 'add').text, 'Test rule text'); await page.close();
});

test('ON: the defaults that apply show read only with where each came from; an optional note is added to the end of a new rule', { skip }, async () => {
  const { page, seen } = await open(true, () => ({ json: { ok: true, market: 'XX', values: { custom_rules: 'Test default rule', sales_tone: null, other_area: '<b>Plain</b> text' }, source: 'market', fieldSources: { custom_rules: 'market', other_area: 'global' }, order: ['seller_rule', 'market', 'global'] } }));
  await page.evaluate(() => w1MrOpen()); await page.waitForTimeout(500);
  assert.equal(seen.defaults, 1);
  const items = await page.evaluate(() => [...document.querySelectorAll('[data-default]')].map((i) => i.textContent));
  assert.equal(items.length, 2); assert.match(items[0], /Test default rule/); assert.match(items[0], /Custom rules: From your market/); assert.match(items[1], /<b>Plain<\/b> text/); assert.match(items[1], /From the global default/);
  assert.equal(await page.evaluate(() => document.querySelectorAll('#w1mr-defaults b').length), 0);
  assert.equal(await page.evaluate(() => document.querySelectorAll('#w1mr-defaults button, #w1mr-defaults input, #w1mr-defaults textarea').length), 0, 'read only');
  await page.click('#w1mr-addbtn'); await page.fill('#w1mr-ftext', 'Test rule text'); await page.fill('#w1mr-fscope', 'Test brand [x]'); await page.click('#w1mr-save'); await page.waitForTimeout(300);
  assert.equal(seen.rules.find((b) => b.action === 'add').text, 'Test rule text\n[applies only to: Test brand x]');
  await page.click('#w1mr-addbtn'); await page.fill('#w1mr-ftext', 'Second rule text'); await page.fill('#w1mr-fscope', ''); await page.click('#w1mr-save'); await page.waitForTimeout(300);
  assert.equal(seen.rules.filter((b) => b.action === 'add')[1].text, 'Second rule text'); await page.close();
});

test('ON: door off, refused or empty shows a plain sentence and the rules list still works', { skip }, async () => {
  const a = await open(true); await a.page.evaluate(() => w1MrOpen()); await a.page.waitForTimeout(500);
  assert.match(await a.page.textContent('#w1mr-defaults'), /not available yet/); assert.equal(await a.page.evaluate(() => document.getElementById('w1mr-overlay').classList.contains('open')), true); await a.page.close();
  const b = await open(true, () => ({ json: { ok: true, market: null, values: {}, source: 'none', fieldSources: {}, order: [] } })); await b.page.evaluate(() => w1MrOpen()); await b.page.waitForTimeout(500);
  assert.match(await b.page.textContent('#w1mr-defaults'), /no defaults saved yet/); await b.page.close();
  const c = await open(true, () => ({ json: { ok: false, error: 'lookup_failed' } })); await c.page.evaluate(() => w1MrOpen()); await c.page.waitForTimeout(500);
  assert.match(await c.page.textContent('#w1mr-defaults'), /could not load the defaults/); await c.page.close();
});
