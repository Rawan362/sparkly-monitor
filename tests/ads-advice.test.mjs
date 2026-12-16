// Run with:  node --test tests/ads-advice.test.mjs
// The ad advice list, behind switch W1_ADC (OFF). Test data only.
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
  assert.match(html, /const W1_ADC = \{ flag: false,/);
  const js = html.slice(html.indexOf('w1-ads-advice:js:start'), html.indexOf('w1-ads-advice:js:end'));
  const css = html.slice(html.indexOf('w1-ads-advice:css:start'), html.indexOf('w1-ads-advice:css:end'));
  for (const b of [js, css]) assert.equal([...b].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok(!/\b(IQD|USD|dollar|dinar|iraq|arabic|english)\b/i.test(js));
  assert.ok((js.match(/https?:\/\//g) || []).length === 1 && js.includes('/webhook/seller-ads-advisor-tracking'));
  assert.ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(css.replace(/var\([^)]*\)/g, '')), 'colours only through tokens');
  assert.ok(!/margin-left|margin-right|padding-left|padding-right|text-align: (left|right)/.test(css));
});

let server; let browser; let base; let on = false;
function makeServer() { return new Promise((resolve) => { const srv = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } let body = fs.readFileSync(file); if (f === '/index.html' && on) body = Buffer.from(body.toString('utf8').replace('const W1_ADC = { flag: false', 'const W1_ADC = { flag: true')); res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(body); }); srv.listen(0, '127.0.0.1', () => resolve(srv)); }); }
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });
async function open(flag, doorStatus, doorBody) {
  on = flag; const page = await browser.newPage({ viewport: { width: 900, height: 800 } }); const seen = { bodies: [] };
  await page.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h }); if (u.includes('/webhook/seller-ads-advisor-tracking')) { seen.bodies.push(route.request().postData()); return route.fulfill({ status: doorStatus || 200, contentType: 'application/json', headers: h, body: JSON.stringify(doorBody || { ok: false, code: 'not_available' }) }); } return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(500);
  await page.evaluate(() => { getValidAuthToken = async function() { return 'test-token'; }; }); return { page, seen };
}

test('OFF: no button, cannot open', { skip }, async () => {
  const { page } = await open(false); assert.equal(await page.evaluate(() => { w1AdcOpen(); return !!document.getElementById('w1adc-overlay') || !!document.getElementById('w1adc-entry'); }), false); await page.close();
});

const used = { spend: 120.5, sales: 450, profit: 240, roas: 3.73, messages: 14, orders: 3 };
const DOOR = { ok: true, connected: true, from: '2026-12-01', to: '2026-12-07', truncated: true, notices: [{ accountId: 'act_test', count: 2, items: [{ level: 'ad', id: 'a1', name: 'Test ad one', advice: { action: 'scale_up', reason: 'profit_good', used } }, { level: 'campaign', id: 'c1', name: 'Test campaign', advice: { action: 'pause', reason: 'spend_no_sales', used: { spend: 10 } } }], noBudget: 2, unreliable: 1, budgetRead: true }] };

test('ON: button opens the list with the action, reason, numbers, small warnings and the only-recommends note; one "notice" call', { skip }, async () => {
  const { page, seen } = await open(true, 200, DOOR);
  assert.equal(await page.evaluate(() => { const b = document.getElementById('w1adc-entry'); return !!b && b.parentNode.id === 'w1adv-header-row'; }), true);
  await page.evaluate(() => w1AdcOpen()); await page.waitForTimeout(400);
  const r = await page.evaluate(() => ({ items: [...document.querySelectorAll('.w1adc-item')].map((i) => i.textContent), warn: document.getElementById('w1adc-warn').textContent, note: document.getElementById('w1adc-note').textContent, h: [...document.querySelectorAll('#w1adc-box button')].map((e) => Math.round(e.getBoundingClientRect().height)) }));
  assert.equal(r.items.length, 2); assert.match(r.items[0], /Test ad one/); assert.match(r.items[0], /Scale up/); assert.match(r.items[0], /Profit is good/); assert.match(r.items[0], /ROAS 3\.73/);
  assert.match(r.items[1], /Pause/); assert.match(r.items[1], /ROAS -/);
  assert.match(r.warn, /daily budget/); assert.match(r.warn, /currency conversion/); assert.match(r.warn, /biggest items/);
  assert.match(r.note, /only recommends/); assert.ok(r.h.every((x) => x >= 44), r.h.join(','));
  assert.deepEqual(JSON.parse(seen.bodies[0]), { token: 'test-token', action: 'notice' });
  await page.click('#w1adc-done'); assert.equal(await page.evaluate(() => document.getElementById('w1adc-overlay').classList.contains('open')), false);
  await page.close();
});

test('ON: not connected, empty list and door not live each give a plain note', { skip }, async () => {
  for (const [status, body, re] of [[200, { ok: true, connected: false, notices: [] }, /Choose an ad account/], [200, { ok: true, connected: true, notices: [{ accountId: 'x', items: [] }] }, /No advice/], [503, { ok: false, code: 'not_available' }, /not available yet/], [200, { ok: false, code: 'noNotice' }, /not available yet/]]) {
    const { page } = await open(true, status, body); await page.evaluate(() => w1AdcOpen()); await page.waitForTimeout(400);
    assert.match(await page.textContent('#w1adc-note'), re); await page.close();
  }
  on = false;
});
