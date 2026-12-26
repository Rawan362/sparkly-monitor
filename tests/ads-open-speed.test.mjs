// Run with:  node --test tests/ads-open-speed.test.mjs
// Opening Settings > Ads manager starts its reads together (before, one after another); cards keep their old order. Test data only.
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
let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await new Promise((resolve) => { const srv = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(fs.readFileSync(file)); }); srv.listen(0, '127.0.0.1', () => resolve(srv)); }); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

test('the Ads manager reads start together: same calls, about one answer time instead of the sum, cards in their fixed order', { skip }, async () => {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } }); const calls = []; let t0 = 0; const LAT = 300;
  await page.route('**/*', async (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h }); if (/webhook/.test(u)) calls.push([Math.round(performance.now() - t0), u.replace(/^https?:\/\/[^/]+/, '')]); await new Promise((r) => setTimeout(r, LAT)); return route.fulfill({ status: /webhook/.test(u) ? 503 : 200, contentType: 'application/json', headers: h, body: /webhook/.test(u) ? JSON.stringify({ ok: false, code: 'not_available' }) : '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(600);
  await page.evaluate(() => { getValidAuthToken = async function () { return 'test-token'; }; });
  t0 = performance.now(); calls.length = 0;
  const ms = await page.evaluate(async () => {
    const end = w1AdAnchor(); ['w1-al-card', 'w1-acg-card', 'w1adv-entry'].forEach((id) => { if (!document.getElementById(id)) { const d = document.createElement('div'); d.id = id; end.parentNode.insertBefore(d, end); } });
    const a = performance.now(); await w1AdLoad(true); return Math.round(performance.now() - a);
  });
  assert.equal(calls.length, 4, JSON.stringify(calls));
  assert.ok(Math.max(...calls.map((c) => c[0])) < 250, 'all four started together: ' + calls.map((c) => c[0]).join(','));
  assert.ok(ms < 3 * LAT, 'one answer time, not the sum: ' + ms);
  const order = await page.evaluate(() => { const ids = ['w1adv-entry', 'w1-acg-card', 'w1-al-card']; const kids = [...document.getElementById('w1ad-end').parentNode.children].map((e) => e.id); return ids.map((i) => kids.indexOf(i)); });
  assert.ok(order.every((n) => n >= 0) && order.every((n, i) => i === 0 || n > order[i - 1]), 'fixed order: ' + order.join(','));
  await page.close();
});
