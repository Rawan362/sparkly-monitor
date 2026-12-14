// Run with:  node --test tests/ads-numbers.test.mjs
// The ad numbers window, behind switch W1_NUM (OFF). Test data only.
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

test('switch OFF, ASCII, no currency or market word, one address (the advisor door), theme tokens', () => {
  assert.match(html, /const W1_NUM = \{ flag: false,/);
  const js = html.slice(html.indexOf('w1-ads-numbers:js:start'), html.indexOf('w1-ads-numbers:js:end'));
  const css = html.slice(html.indexOf('w1-ads-numbers:css:start'), html.indexOf('w1-ads-numbers:css:end'));
  for (const b of [js, css]) assert.equal([...b].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok(!/\b(IQD|USD|dollar|dinar|iraq|arabic|english)\b/i.test(js));
  assert.ok((js.match(/https?:\/\//g) || []).length === 1 && js.includes('/webhook/seller-ads-advisor-tracking'));
  assert.ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(css.replace(/var\([^)]*\)/g, '')), 'colours only through tokens');
  assert.ok(!/margin-left|margin-right|padding-left|padding-right|text-align: (left|right)/.test(css));
});

let server; let browser; let base; let on = false;
function makeServer() { return new Promise((resolve) => { const srv = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } let body = fs.readFileSync(file); if (f === '/index.html' && on) body = Buffer.from(body.toString('utf8').replace('const W1_NUM = { flag: false', 'const W1_NUM = { flag: true')); res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(body); }); srv.listen(0, '127.0.0.1', () => resolve(srv)); }); }
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });
async function open(flag, doorStatus, doorBody) {
  on = flag; const page = await browser.newPage({ viewport: { width: 900, height: 800 } }); const seen = { bodies: [] };
  await page.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h }); if (u.includes('/webhook/seller-ads-advisor-tracking')) { seen.bodies.push(route.request().postData()); return route.fulfill({ status: doorStatus || 200, contentType: 'application/json', headers: h, body: JSON.stringify(doorBody || { ok: false, code: 'not_available' }) }); } return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(500);
  await page.evaluate(() => { getValidAuthToken = async function() { return 'test-token'; }; }); return { page, seen };
}

test('OFF: no button, cannot open', { skip }, async () => {
  const { page } = await open(false); assert.equal(await page.evaluate(() => { w1NumOpen(); return !!document.getElementById('w1num-overlay') || !!document.getElementById('w1num-entry'); }), false); await page.close();
});

const DOOR = { ok: true, from: '2026-12-01', to: '2026-12-07', currency: 'TST', mixedCurrency: 1, costMissing: 2, truncated: true, total: 3, counts: { ads: 2, adsets: 1, campaigns: 1, accounts: 1 }, levels: { ad: [{ id: 'a1', name: 'Test ad one', numbers: { spend: 120.5, messages: 14, customers: 3, orders: 3, sales: 450, productCost: 100, shippingSeller: 10, returns: 0, returnsValue: 0, pending: 0, profit: 240, roas: 3.73, roi: 1.9, costPerCustomer: 40 } }, { id: 'a2', name: 'Test ad two', numbers: { spend: 10, messages: 0, customers: 0, orders: 0, sales: 0, profit: -10, roas: null } }], adset: [{ id: 's1', name: 'Test set', numbers: { spend: 130.5, messages: 14, customers: 3, orders: 3, sales: 450, profit: 230, roas: 3.45 } }], campaign: [], account: [] } };

test('ON: the entry button opens the window, shows the four tabs, the numbers with the door\'s currency, warnings, and "-" for numbers that cannot be computed', { skip }, async () => {
  const { page, seen } = await open(true, 200, DOOR);
  assert.equal(await page.evaluate(() => { const b = document.getElementById('w1num-entry'); return !!b && b.parentNode.id === 'w1adv-header-row'; }), true);
  await page.evaluate(() => w1NumOpen()); await page.waitForTimeout(400);
  const r = await page.evaluate(() => ({ tabs: [...document.querySelectorAll('.w1num-tab')].map((t) => t.textContent), rows: [...document.querySelectorAll('#w1num-tbody tr')].map((tr) => [...tr.children].map((td) => td.textContent)), warn: document.getElementById('w1num-warn').textContent, h: [...document.querySelectorAll('#w1num-box button, #w1num-box input')].map((e) => Math.round(e.getBoundingClientRect().height)) }));
  assert.deepEqual(r.tabs, ['Ads', 'Ad sets', 'Campaigns', 'Accounts']);
  assert.equal(r.rows.length, 2); assert.equal(r.rows[0][0], 'Test ad one'); assert.equal(r.rows[0][1], '121 TST'); assert.equal(r.rows[0][7], '3.73'); assert.equal(r.rows[1][7], '-');
  assert.match(r.warn, /biggest rows/); assert.match(r.warn, /another currency/); assert.match(r.warn, /costs are missing/);
  assert.ok(r.h.every((x) => x >= 44), r.h.join(','));
  assert.deepEqual(JSON.parse(seen.bodies[0]), { token: 'test-token', action: 'numbers' });
  await page.click('.w1num-tab[data-level="campaign"]'); assert.match(await page.textContent('#w1num-tbody'), /No numbers/);
  await page.fill('#w1num-from', '2026-12-05'); await page.fill('#w1num-to', '2026-12-01'); await page.click('#w1num-range .w1num-btn'); assert.match(await page.textContent('#w1num-note'), /Use dates like/);
  await page.fill('#w1num-to', '2026-12-07'); await page.click('#w1num-range .w1num-btn'); await page.waitForTimeout(300);
  assert.deepEqual(JSON.parse(seen.bodies[seen.bodies.length - 1]), { token: 'test-token', action: 'numbers', from: '2026-12-05', to: '2026-12-07' });
  await page.click('#w1num-done'); assert.equal(await page.evaluate(() => document.getElementById('w1num-overlay').classList.contains('open')), false);
  await page.close();
});

test('ON: door not live and "not ready yet" give a plain note, not a broken table', { skip }, async () => {
  for (const [status, body, re] of [[503, { ok: false, code: 'not_available' }, /not available yet/], [200, { ok: false, code: 'noNumbers' }, /not ready yet/]]) {
    const { page } = await open(true, status, body); await page.evaluate(() => w1NumOpen()); await page.waitForTimeout(400);
    assert.match(await page.textContent('#w1num-note'), re); await page.close();
  }
  on = false;
});
