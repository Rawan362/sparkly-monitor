// Run with:  node --test tests/invoice-switch.test.mjs
// "Send invoices to customers": the existing Auto invoices toggle with a plain description, behind switch W1_IS (OFF).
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

test('switch is OFF, block is ASCII, the toggle keeps its existing key and table', () => {
  assert.match(html, /const W1_IS = \{ flag: false \};/);
  const blk = html.slice(html.indexOf('w1-invoice-switch:js:start'), html.indexOf('w1-invoice-switch:js:end'));
  assert.equal([...blk].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok(html.includes('id="biz-toggle-pos_auto_invoice" data-key="auto_invoice_active" data-table="pos_settings"'));
  assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(html.slice(html.indexOf('w1-invoice-switch:css:start'), html.indexOf('w1-invoice-switch:css:end'))));
});

let server; let browser; let base; let flagOn = false;
function makeServer() { return new Promise((resolve) => { const srv = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } let body = fs.readFileSync(file); if (f === '/index.html' && flagOn) body = Buffer.from(body.toString('utf8').replace('const W1_IS = { flag: false };', 'const W1_IS = { flag: true };')); res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(body); }); srv.listen(0, '127.0.0.1', () => resolve(srv)); }); }
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

async function open(on) {
  flagOn = on;
  const page = await browser.newPage({ viewport: { width: 420, height: 900 } });
  await page.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h }); return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(500);
  return page;
}

test('OFF: the row is unchanged; ON: new title and a plain description under it, same toggle', { skip }, async () => {
  let page = await open(false);
  assert.equal(await page.evaluate(() => document.querySelector('#biz-toggle-pos_auto_invoice').closest('.biz-row').querySelector('.biz-title').textContent), 'Auto invoices');
  assert.equal(await page.evaluate(() => !!document.getElementById('w1-is-note')), false);
  await page.close();
  page = await open(true);
  const r = await page.evaluate(() => { const b = document.querySelector('#biz-toggle-pos_auto_invoice'); const row = b.closest('.biz-row'); const n = document.getElementById('w1-is-note'); return { title: row.querySelector('.biz-title').textContent, note: n && n.textContent, adjacent: row.nextElementSibling === n, key: b.dataset.key, table: b.dataset.table }; });
  assert.equal(r.title, 'Send invoices to customers'); assert.match(r.note, /On:.*Off:/); assert.ok(r.adjacent); assert.equal(r.key, 'auto_invoice_active'); assert.equal(r.table, 'pos_settings');
  await page.close(); flagOn = false;
});
