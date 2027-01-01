// Run with:  node --test tests/own-currency.test.mjs
// No fixed currency in the app: "Total spent" uses the seller's own currency, and no screen text names a sign or a currency. Test data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { oldTables } from './old-tables.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let chromium = null;
try { chromium = createRequire(import.meta.url)('playwright').chromium; } catch (e) {
  try { chromium = createRequire('/opt/node-tools/node_modules/')('playwright').chromium; } catch (e2) { chromium = null; }
}
const skip = chromium ? false : 'Playwright is not installed';
const html = oldTables('index.html', fs.readFileSync(path.join(root, 'index.html'), 'utf8'));

function makeServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0];
      const file = path.join(root, f);
      if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' });
      res.end(oldTables(file, fs.readFileSync(file)));
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}
let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });



test('no fixed currency sign or name in the texts of the screens', () => {
  assert.ok(!/raise the price of X to \$|\d dollars|placeholder="[^"]*\b(USD|EUR|GBP|IQD)\b/i.test(html)); assert.ok(!/fmtMoney = [^\n]*'\$'/.test(html));
});
test('customer profile: Total spent in the currency of the seller; a changed currency is read again; unknown = the number alone', { skip }, async () => {
  const page = await browser.newPage({ serviceWorkers: 'block' }); let label = 'USD'; await page.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const j = (x) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }, body: JSON.stringify(x) }); return /rest\/v1\/customers\?phone/.test(u) ? j([{ name: 'Test', total_spent: 1234.5, total_orders: 1 }]) : /rest\/v1\/seller_sales_config/.test(u) ? j([{ currency_label: label }]) : j([]); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(600); await page.evaluate(() => { SELLER_CHAT_ID = 'web_s1'; });
  const spent = () => page.evaluate(async () => { cachedSellerCurrency = null; await openProfile('000'); return [...document.querySelectorAll('#profile-content .profile-row')].find((r) => r.textContent.startsWith('Total spent')).querySelector('.value').textContent; });
  for (const [l, want] of [['USD', '$1,234.5'], ['KWD', 'KWD 1,234.5'], ['IQD', 'IQD 1,234.5'], ['EUR', '\u20ac1,234.5'], ['Test <b>coins</b>', 'TEST <B>COINS</B> 1,234.5'], ['', '1,234.5']]) { label = l; assert.equal(await spent(), want); }
  assert.equal(await page.evaluate(async () => { bizLoadedFor = null; cachedSellerCurrency = 'USD'; w1BsTable = async () => ({ ok: true }); const e = document.createElement('input'); e.dataset.key = 'currency_label'; e.dataset.table = 'seller_sales_config'; e.value = 'EUR'; await saveBizField(e); return cachedSellerCurrency; }), null); await page.close();
});
