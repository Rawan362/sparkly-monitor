// Run with:  node --test tests/price-question.test.mjs
// A typed amount with two meanings is asked, behind switch W1_PQ (OFF). Test data only.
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
let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await new Promise((resolve) => { const s = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(fs.readFileSync(file)); }); s.listen(0, '127.0.0.1', () => resolve(s)); }); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

async function open(on, currency = 'IQD') {
  const page = await browser.newPage({ viewport: { width: 420, height: 900 } }); const alerts = []; page.on('dialog', (d) => { alerts.push(d.message()); d.accept(); });
  await page.route('**/*', async (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, contentType: 'application/json', body: '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(300);
  await page.evaluate(([f, c]) => { SELLER_CHAT_ID = 'web_s1'; cachedSellerCurrency = c; W1_PQ.flag = f; const l = document.getElementById('landing'); if (l) l.remove(); document.getElementById('app').style.display = 'flex'; }, [on, currency]);
  // type into a field as a seller does (the field may be in a closed window)
  const type = (id, v) => page.evaluate(([i, t]) => { const e = document.getElementById(i); e.value = t; e.dispatchEvent(new Event('input', { bubbles: true })); }, [id, v]);
  const choices = () => page.evaluate(() => [...document.querySelectorAll('#w1pq [data-w1pq^="two"]')].map((b) => b.textContent)); const tap = async (n) => { await page.click('[data-w1pq="' + n + '"]'); await page.waitForTimeout(80); };
  return { page, alerts, type, choices, tap };
}
test('switch OFF, ASCII only, no currency or seller in the code', () => {
  assert.match(html, /const W1_PQ = \{ flag: false,/); const js = html.slice(html.indexOf('w1-price-question:js:start'), html.indexOf('w1-price-question:js:end')); assert.ok(!/[^\x00-\x7f]/.test(js) && !/seller_id|chat_id|innerHTML|localStorage|console\.|IQD|dinar/.test(js));
});
test('the reader: one meaning, two meanings, or not an amount', { skip }, async () => {
  const x = await open(false); const read = (v, c) => x.page.evaluate(([a, b]) => { const r = w1PqRead(a, b); return r.two || r.value || 'bad'; }, [v, c]);
  for (const [v, c, want] of [['12.5', 'IQD', ['12500', '12.5']], ['12,5', 'IQD', ['12500', '12.5']], ['12.75', 'IQD', ['12750', '12.75']], ['12.5', 'USD', '12.5'], ['12.5', 'KWD', '12.5'], ['12.5', '', '12.5'], ['12.00', 'IQD', '12'], ['25.000', 'USD', ['25000', '25']], ['1,500', 'USD', ['1500', '1.5']], ['0.250', 'KWD', '0.25'], ['1.250.000', 'IQD', '1250000'], ['1,250,000', 'IQD', '1250000'], ['1,250.50', 'USD', '1250.5'], ['1.250,50', 'EUR', '1250.5'], ['50 000', 'IQD', '50000'], ['$50', 'USD', '50'], ['Rs. 500', 'INR', '500'], ['50 USD', 'USD', '50'], ['.5', 'USD', '0.5'], ['0', 'USD', '0'], ['100', 'USD', '100'], ['\u0661\u0662\u066b\u0665', 'USD', '12.5'], ['\u0661\u0662\u0665\u0660\u0660', 'IQD', '12500'], ['\u0967\u0968', 'INR', '12'], ['\u0667\u066b\u0662\u0665\u0660', 'KWD', '7.25'], ['2 for 100', 'USD', 'bad'], ['abc', 'USD', 'bad'], ['-5', 'USD', 'bad'], ['1.2.3', 'USD', 'bad']]) assert.deepEqual(await read(v, c), want, v + ' ' + c);
  await x.page.close();
});
test('OFF: a product is saved as before and nothing is asked; ON: 12.5 is asked, each choice is saved exactly, close saves nothing', { skip }, async () => {
  const go = async (on, v, pick) => {
    const x = await open(on); await x.page.evaluate(() => openProductForm(null)); for (const [k, t] of [['pf-product_name', 'Test'], ['pf-product_code', 'T1'], ['pf-sell_unit', 'piece'], ['pf-retail_price', v]]) await x.type(k, t); const sent = []; x.page.on('request', (q) => { if (/seller_products|product-writes/.test(q.url()) && q.method() !== 'GET' && q.method() !== 'OPTIONS') sent.push(q.postData()); });
    await x.page.evaluate(() => { saveProductForm(); saveProductForm(); }); await x.page.waitForTimeout(200); const c = await x.choices(); if (pick) { await x.tap(pick); await x.page.waitForTimeout(200); } const field = await x.page.inputValue('#pf-retail_price').catch(() => ''); const m = sent.map((s) => /"retail_price":\s*"?([\d.]+)/.exec(s || '')).filter(Boolean).map((k) => k[1]); await x.page.close(); return { c, saved: m, field };
  };
  const off = await go(false, '12.5'); assert.deepEqual(off.c, []); assert.equal(off.saved[0], '12.5');
  const a = await go(true, '12.5', 'two-1'); assert.deepEqual(a.c, ['12500 IQD', '12.5 IQD']); assert.deepEqual(a.saved, ['12.5']); assert.deepEqual((await go(true, '12.5', 'two-0')).saved, ['12500']); const n = await go(true, '12.5', 'close'); assert.deepEqual(n.saved, []); assert.equal(n.field, '12.5');
});
test('ON: a price that was already saved is never asked; an amount that cannot be read is said and not saved', { skip }, async () => {
  const x = await open(true); await x.page.evaluate(() => openProductForm({ id: 'p1', product_name: 'T', product_code: 'T1', sell_unit: 'piece', retail_price: 12.5 })); await x.page.evaluate(() => { saveProductForm(); }); await x.page.waitForTimeout(150); assert.equal(await x.page.locator('#w1pq').count(), 0); await x.page.close();
  const y = await open(true); await y.page.evaluate(() => { window.hits = 0; }); await y.type('oc-shipping-cost', 'abc'); await y.page.evaluate(() => { selectPaymentMethod('cash'); }); await y.page.waitForTimeout(100); assert.match(await y.page.textContent('#w1pq'), /could not be read.*abc/); await y.tap('close'); assert.equal(await y.page.evaluate(() => document.getElementById('pos-payment-modal').style.display), 'none'); await y.page.close();
});
test('ON: shipping is asked before the payment window shows the total; a percent discount is not asked; a fixed one is', { skip }, async () => {
  const x = await open(true); await x.page.evaluate(() => { currentOrderCart = [{ product_id: 'p', product_name: 'T', unit_price: 1000, quantity: 1 }]; }); await x.type('oc-shipping-cost', '5.000'); await x.page.evaluate(() => { selectPaymentMethod('cash'); }); await x.page.waitForTimeout(100); assert.deepEqual(await x.choices(), ['5000 IQD', '5 IQD']); await x.tap('two-0'); assert.equal(await x.page.inputValue('#pm-amount-paid'), '6000');
  await x.page.evaluate(() => { confirmPayment(); }); await x.page.waitForTimeout(80); assert.equal(await x.page.locator('#w1pq').count(), 0); await x.page.evaluate(() => { discountModalTarget = 'invoice'; document.getElementById('pd-discount-type').value = 'percent'; }); await x.type('pd-discount-value', '12.5'); await x.page.evaluate(() => { confirmDiscount(); }); await x.page.waitForTimeout(80); assert.equal(await x.page.locator('#w1pq').count(), 0); assert.equal(await x.page.evaluate(() => currentInvoiceDiscount.value), 12.5);
  await x.page.evaluate(() => { discountModalTarget = 'invoice'; document.getElementById('pd-discount-type').value = 'fixed'; }); await x.type('pd-discount-value', '0.5'); await x.page.evaluate(() => { confirmDiscount(); }); await x.page.waitForTimeout(80); assert.deepEqual(await x.choices(), ['500 IQD', '0.5 IQD']); await x.page.keyboard.press('Escape'); assert.equal(await x.page.evaluate(() => currentInvoiceDiscount.value), 12.5); await x.page.close();
});
test('ON: shipping in a notice, an amount received, a return: the choice goes into the field and the save runs once; another order meanwhile saves nothing', { skip }, async () => {
  const x = await open(true); await x.page.evaluate(() => { allLoadedOrders = [{ id: 'o1', order_total: 50000 }, { id: 'o2', order_total: 1 }]; currentOrderId = 'o1'; const h = document.createElement('div'); h.innerHTML = '<input type="number" step="any" id="ship-input-7"><input id="order-amount-received-input"><button id="tb">Save</button>'; document.body.appendChild(h); window.w1OrRun = async (a, b) => { (window.ran = window.ran || []).push([a, b.shippingCost]); return { ok: true, json: async () => [{}], door: { notificationMarked: true } }; }; window.recordOrderPayment = async (id, m, n) => { (window.paid = window.paid || []).push([id, n]); }; });
  await x.type('ship-input-7', '5.000'); await x.page.evaluate(() => { submitShippingPrice(7, 'o1', false); }); await x.page.waitForTimeout(100); await x.tap('two-0'); assert.equal(await x.page.inputValue('#ship-input-7'), '5000'); await x.type('order-amount-received-input', '7,5'); await x.page.evaluate(() => { saveAmountReceived(document.getElementById('tb')); }); await x.page.waitForTimeout(100); await x.tap('two-1'); await x.page.waitForTimeout(150); assert.deepEqual(await x.page.evaluate(() => window.paid), [['o1', 7.5]]);
  await x.type('order-amount-received-input', '9.000'); await x.page.evaluate(() => { window.paid = []; saveAmountReceived(document.getElementById('tb')); }); await x.page.waitForTimeout(100); await x.page.evaluate(() => { currentOrderId = 'o2'; }); await x.tap('two-0'); await x.page.waitForTimeout(150); assert.deepEqual(await x.page.evaluate(() => window.paid), []); await x.page.close();
});
