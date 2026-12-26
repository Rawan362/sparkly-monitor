// Run with:  node --test tests/sale-rounding.test.mjs
// Sale form: each line, discount and total rounded to the decimals of the seller's currency (switch W1_LR, OFF). Made-up amounts only; the saved order is caught in the page.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let chromium = null;
try { chromium = createRequire(import.meta.url)('playwright').chromium; } catch (e) {
  try { chromium = createRequire('/opt/node-tools/node_modules/')('playwright').chromium; } catch (e2) { chromium = null; }
}
const skip = chromium ? false : 'Playwright is not installed';
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

function makeServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0];
      const file = path.join(root, f);
      if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' });
      res.end(fs.readFileSync(file));
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}
let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });



async function open() {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 1200, height: 900 } }); await page.route('**/*', (route) => (route.request().url().startsWith(base) ? route.continue() : route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '[]' })));
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(600);
  await page.evaluate(() => {
    window.__sale = async (o) => {   // fills the form as the screen does and catches what would be saved
      W1_LR.flag = o.on; SELLER_CHAT_ID = 'web_s1'; cachedSellerCurrency = o.currency; const real = window.fetch; const J = (x) => new Response(JSON.stringify(x), { status: 200 });
      window.fetch = async (u) => (o.saved && /\/orders\?id=eq\./.test(u) ? J([o.saved.order]) : o.saved && /\/order_items\?order_id=eq\./.test(u) ? J(o.saved.items) : J([])); let out = null;
      try {
        if (o.saved) await openEditOrder(o.saved.order.id); else await openOrderCreateForm();
        if (o.lines) { currentOrderCart = o.lines.map((l) => ({ product_id: 'p', product_name: 'Test', unit_price: l[0], quantity: l[1], discount_type: l[2] ? 'percent' : null, discount_value: l[2] || 0 })); currentInvoiceDiscount = o.order ? { type: 'percent', value: o.order } : { type: null, value: 0 }; }
        if (o.ship !== undefined) document.getElementById('oc-shipping-cost').value = String(o.ship); renderOrderCart(); selectPaymentMethod('cash'); if (o.paid !== undefined) document.getElementById('pm-amount-paid').value = String(o.paid); if (!o.saved || o.pay) confirmPayment(); else closePaymentModal();
        document.getElementById('oc-phone').value = '000'; w1OrSave = async (p, cart) => { const keep = w1OrTry; w1OrTry = async (a, b) => { out = b; return { orderId: 'x' }; }; try { return await window.__save(p, cart); } finally { w1OrTry = keep; } };
        const shown = document.getElementById('pos-grand-total').textContent; await saveManualOrder(); return { total: out.order.order_total, ship: out.order.shipping_cost, discount: out.order.discount_amount, paid: out.order.amount_received, lines: out.items.map((i) => [i.line_total, i.discount_amount, i.unit_price]), shown };
      } finally { window.fetch = real; }
    }; window.__save = w1OrSave; window.alert = (t) => { window.__alert = t; }; loadOrders = async () => {}; openOrderDetail = async () => {}; openInvoiceView = async () => {};
  });
  return page;
}
const sale = (page, o) => page.evaluate((x) => window.__sale(x), o);
const A = { currency: 'USD', lines: [[12.99, 3, 10]] }; const B = { currency: 'USD', lines: [[12.99, 3, 10], [4.35, 1, 50]], order: 15, ship: 2.5 }; const C = { currency: 'IQD', lines: [[1250, 3, 7], [333, 1.5]], order: 5, ship: 1000 };

test('OFF by default: the amounts are exactly as before', { skip }, async () => {
  assert.match(html, /W1_LR = \{ flag: false/); const p = await open(); const a = await sale(p, { ...A, on: false }); assert.ok(Math.abs(a.total - 35.073) < 1e-9 && a.total !== 35.07); const c = await sale(p, { ...C, on: false }); assert.ok(Math.abs(c.total - 4787.65) < 0.2 && c.total !== 4788); await p.close();
});
test('ON: the three agreed examples; the price of one is never changed; paid in full is the total', { skip }, async () => {
  const p = await open(); let r = await sale(p, { ...A, on: true }); assert.deepEqual([r.lines, r.total, r.paid], [[[38.97, 3.9, 12.99]], 35.07, 35.07]); assert.match(r.shown, /35\.07$/);
  r = await sale(p, { ...B, on: true }); assert.deepEqual([r.lines, r.discount, r.ship, r.total, r.paid], [[[38.97, 3.9, 12.99], [4.35, 2.18, 4.35]], 5.59, 2.5, 34.15, 34.15]);
  r = await sale(p, { ...C, on: true }); assert.deepEqual([r.lines, r.discount, r.total], [[[3750, 263, 1250], [500, 0, 333]], 199, 4788]); await p.close();
});
test('ON: the decimals come from the currency (3 for KWD, 0 for JPY, a label that is no known code or no currency at all is not rounded); a part payment is rounded', { skip }, async () => {
  const p = await open(); for (const [currency, want] of [['KWD', 1.001], ['JPY', 1], ['Test money', 1.0007], ['', 1.0007]]) assert.equal((await sale(p, { on: true, currency, lines: [[1.0007, 1]] })).total, want, currency); assert.equal((await sale(p, { ...A, on: true, paid: 10.005 })).paid, 10.01); await p.close();
});
const OLD = { order: { id: 'o-1', phone: '000', order_total: 37.573, shipping_cost: 2.5, discount_type: null, discount_value: 0, discount_amount: 0, amount_received: 37.573, payment_method: 'Cash', order_status: 'PENDING' }, items: [{ product_id: 'p', product_name: 'Test', unit_price: 12.99, quantity: 3, line_total: 38.97, discount_type: 'percent', discount_value: 10, discount_amount: 3.897 }] };
test('ON: an old order that is saved again without a change keeps its money; a new shipping price changes only the shipping; a changed line is rounded', { skip }, async () => {
  const p = await open(); let r = await sale(p, { on: true, currency: 'USD', saved: OLD }); assert.deepEqual([r.total, r.paid, r.ship, r.lines], [37.573, 37.573, 2.5, [[38.97, 3.897, 12.99]]]); r = await sale(p, { on: true, currency: 'USD', saved: OLD, pay: true }); assert.equal(r.paid, 37.573);
  r = await sale(p, { on: true, currency: 'USD', saved: OLD, ship: 3 }); assert.deepEqual([r.total, r.lines[0][1]], [38.07, 3.897]); r = await sale(p, { on: true, currency: 'USD', saved: OLD, lines: [[12.99, 3, 10]], order: 5 }); assert.deepEqual([r.lines, r.discount, r.total], [[[38.97, 3.9, 12.99]], 1.75, 35.82]); await p.close();
});
