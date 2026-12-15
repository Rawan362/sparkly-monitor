// Run with:  node --test tests/menu.test.mjs
// The web left menu (final design), behind switch W1_MENU (OFF).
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

test('switch OFF, ASCII blocks, no name hardcoded, theme tokens only', () => {
  assert.match(html, /const W1_MENU = \{ flag: false, built: false \};/);
  const js = html.slice(html.indexOf('w1-menu:js:start'), html.indexOf('w1-menu:js:end'));
  const css = html.slice(html.indexOf('w1-menu:css:start'), html.indexOf('w1-menu:css:end'));
  for (const b of [js, css]) assert.equal([...b].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok(!/Nora|Ahmad/.test(js), 'no AI name in the menu code');
  assert.ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(css));
  assert.ok(!/margin-left|margin-right|padding-left|padding-right|text-align: (left|right)|border-left|border-right/.test(css));
});

let server; let browser; let base; let flagOn = false;
function makeServer() { return new Promise((resolve) => { const srv = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } let body = fs.readFileSync(file); if (f === '/index.html' && flagOn) body = Buffer.from(body.toString('utf8').replace('const W1_MENU = { flag: false', 'const W1_MENU = { flag: true')); res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(body); }); srv.listen(0, '127.0.0.1', () => resolve(srv)); }); }
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

async function open(on, width) {
  flagOn = on;
  const page = await browser.newPage({ viewport: { width, height: 800 } });
  await page.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h }); return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(600);
  await page.evaluate(() => { const l = document.getElementById('landing'); if (l) l.remove(); document.getElementById('app').style.display = 'flex'; });
  return page;
}

test('OFF: no menu, the old bottom bar stays', { skip }, async () => {
  const page = await open(false, 1280);
  const r = await page.evaluate(() => ({ menu: !!document.getElementById('w1-menu'), bar: getComputedStyle(document.getElementById('sidebar-bottom-nav')).display, cls: document.body.classList.contains('w1-menu-on') }));
  assert.equal(r.menu, false); assert.notEqual(r.bar, 'none'); assert.equal(r.cls, false); await page.close();
});

test('ON at 1280: 7 rows in order, 240 wide, 42 high rows, AI reads "AI" without a name and the seller\'s name with one, no bottom bar; RTL puts it on the right', { skip }, async () => {
  const page = await open(true, 1280);
  const r = await page.evaluate(() => { const m = document.getElementById('w1-menu'); const rows = [...m.querySelectorAll('.w1m-row')]; return { ids: rows.map((x) => x.dataset.id), w: Math.round(m.getBoundingClientRect().width), h: rows.map((x) => Math.round(x.getBoundingClientRect().height)), first: rows[0].querySelector('.w1m-label').textContent, bar: getComputedStyle(document.getElementById('sidebar-bottom-nav')).display, svg: Math.round(rows[0].querySelector('svg').getBoundingClientRect().width) }; });
  assert.deepEqual(r.ids, ['ai', 'chats', 'orders', 'shipping', 'products', 'ads', 'settings']);
  assert.equal(r.w, 240); assert.ok(r.h.every((x) => x === 42)); assert.equal(r.first, 'AI'); assert.equal(r.bar, 'none'); assert.equal(r.svg, 24);
  await page.evaluate(() => { AI_NAME = 'Testname'; w1MenuRefresh(); });
  assert.equal(await page.evaluate(() => document.querySelector('#w1-menu .w1m-row[data-id="ai"] .w1m-label').textContent), 'Testname');
  await page.evaluate(() => { document.documentElement.setAttribute('dir', 'rtl'); currentLang = 'ar'; AI_NAME = null; w1MenuRefresh(); });
  const rtl = await page.evaluate(() => ({ x: document.getElementById('w1-menu').getBoundingClientRect().left, first: document.querySelector('#w1-menu .w1m-row .w1m-label').textContent }));
  assert.ok(rtl.x > 400, 'menu on the right in RTL, got ' + rtl.x); assert.notEqual(rtl.first, 'AI');
  await page.close();
});

test('ON: a click marks the row active and calls its opener; under 721 px the old bottom bar stays', { skip }, async () => {
  let page = await open(true, 1280);
  const r = await page.evaluate(() => { let called = ''; window.openProductsPanel = function() { called = 'products'; }; document.querySelector('#w1-menu .w1m-row[data-id="products"]').click(); return { called, active: [...document.querySelectorAll('#w1-menu .w1m-row.active')].map((x) => x.dataset.id), colour: getComputedStyle(document.querySelector('#w1-menu .w1m-row.active')).fontWeight }; });
  assert.equal(r.called, 'products'); assert.deepEqual(r.active, ['products']); assert.equal(r.colour, '600'); await page.close();
  page = await open(true, 600);
  const n = await page.evaluate(() => ({ menu: getComputedStyle(document.getElementById('w1-menu')).display, bar: getComputedStyle(document.getElementById('sidebar-bottom-nav')).display }));
  assert.equal(n.menu, 'none'); assert.notEqual(n.bar, 'none'); await page.close(); flagOn = false;
});
