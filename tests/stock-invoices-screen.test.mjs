// Run with:  node --test tests/*.test.mjs
// Stock and invoices screen (build chat W1). Inert (flag off). The stock door is answered by the test: nothing leaves the test and nothing is saved.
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
const html0 = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
function marked(kind) {
  const start = html0.indexOf('w1-stock-invoices-screen:' + kind + ':start');
  const end = html0.indexOf('w1-stock-invoices-screen:' + kind + ':end');
  assert.ok(start > 0 && end > start, 'marked block missing: ' + kind);
  return html0.slice(start, end);
}

test('the new code and this test file are ASCII only, the flag is off, and no direct database call or main chat function is used', () => {
  const files = { 'this test file': fs.readFileSync(fileURLToPath(import.meta.url), 'utf8') };
  for (const k of ['css', 'html', 'row', 'js']) files['block ' + k] = marked(k);
  for (const [name, text] of Object.entries(files)) assert.equal([...text].filter((c) => c.charCodeAt(0) > 127).length, 0, name);
  const js = marked('js');
  assert.ok(/const W1_SI = \{ flag: false,/.test(js));
  assert.ok(!/innerHTML|SUPABASE_URL|rest\/v1|seller_id|chat_id/.test(js));
  assert.ok(!/openAhmadChat|sendAiMessage|aiChat/i.test(js));
});

function makeServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0];
      const file = path.join(root, f);
      if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' });
      res.end(fs.readFileSync(file));
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}
let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

const LIST = { ok: true, products: [{ id: 'p1', name: 'Lamp', quantity: 3, threshold: 5, low: true }], untracked: [{ id: 'p2', name: 'Desk' }], defaultThreshold: 5 };
const INVOICE = { ok: true, orderId: 'o1', invoice: { lines: [{ name: 'Lamp', quantity: 2, total: 20 }], subtotal: 20, discount: 0, tax: 0, total: 20, amountPaid: 0, balanceDue: 20, currency: 'USD', currencyDigits: 2 } };

async function open(answer, calls, opts) {
  opts = opts || {};
  const page = await browser.newPage({ viewport: { width: 420, height: 900 } });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (/\/webhook\/seller-stock-invoices$/.test(u)) {
      const body = JSON.parse(route.request().postData() || '{}');
      calls.push(body);
      const a = (answer && answer(body)) || { json: body.action === 'stockList' ? LIST : body.action === 'availability' ? { ok: true } : { ok: false, error: 'bad_action' } };
      return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json || {}) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' });
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));
  await page.goto(base + '/index.html');
  await page.waitForLoadState('load');
  await page.waitForTimeout(800);
  for (let i = 0; i < 6; i++) {
    try {
      await page.evaluate((flag) => {
        SELLER_CHAT_ID = 'seller-test';
        document.getElementById('app').style.display = 'flex';
        document.querySelectorAll('[id*="land"], [class*="land-"]').forEach((el) => { el.style.display = 'none'; });
        window.getValidAuthToken = async () => 'test-token';
        document.getElementById('settings-tab-content').style.display = 'block';
        if (flag) { W1_SI.flag = true; w1GateRegister('si-menu-row', SELLER_STOCK_URL, 'availability'); }
      }, !!opts.flag);
      break;
    } catch (e) { if (i === 5) throw e; await page.waitForTimeout(500); }
  }
  return { page, errors };
}
const tap = (page, sel) => page.evaluate((s) => document.querySelector(s).click(), sel);
async function show(page) {
  await page.evaluate(async () => { await w1GateProbe('si-menu-row'); });
  await tap(page, '#si-menu-row');
  await page.waitForSelector('#si-stock-rows [data-si-product]');
}

test('with the flag off the row is hidden, nothing is called, and the screen does not open', { skip }, async () => {
  const calls = [];
  const { page, errors } = await open(null, calls);
  assert.equal(await page.$eval('#si-menu-row', (e) => getComputedStyle(e).display), 'none');
  await page.evaluate(() => openStockInvoices());
  assert.equal(await page.$eval('#si-tab-content', (e) => e.style.display), 'none');
  assert.equal(calls.filter((c) => /^(stock|invoice)/.test(c.action)).length, 0);
  assert.deepEqual(errors, []);
  await page.close();
});

test('the row appears only after the door answers; a 503 keeps it hidden', { skip }, async () => {
  const calls = [];
  const a = await open(() => ({ status: 503, json: {} }), calls, { flag: true });
  await a.page.evaluate(async () => { await w1GateProbe('si-menu-row'); });
  assert.equal(await a.page.$eval('#si-menu-row', (e) => getComputedStyle(e).display), 'none');
  await a.page.close();
  const b = await open(null, [], { flag: true });
  await b.page.evaluate(async () => { await w1GateProbe('si-menu-row'); });
  assert.notEqual(await b.page.$eval('#si-menu-row', (e) => getComputedStyle(e).display), 'none');
  await b.page.close();
});

test('stock: the list shows, a quantity needs one Confirm, stockSet is sent once with the exact id and number, and a bad number sends nothing', { skip }, async () => {
  const calls = [];
  const { page, errors } = await open((b) => b.action === 'stockSet' ? { json: { ok: true } } : null, calls, { flag: true });
  await show(page);
  assert.equal(await page.$$eval('#si-stock-rows [data-si-product]', (n) => n.length), 2);
  await page.fill('[data-si-product="p1"] input', '-2');
  await tap(page, '[data-si-product="p1"] button');
  assert.match(await page.$eval('#si-stock-msg', (e) => e.textContent), /whole number/);
  assert.equal(calls.filter((c) => c.action === 'stockSet').length, 0);
  await page.fill('[data-si-product="p1"] input', '9');
  await tap(page, '[data-si-product="p1"] button');
  assert.equal(await page.$eval('#si-confirm', (e) => getComputedStyle(e).display), 'flex');
  assert.equal(calls.filter((c) => c.action === 'stockSet').length, 0);
  await tap(page, '#si-confirm-go');
  await page.waitForFunction(() => /Stock saved/.test(document.getElementById('si-stock-msg').textContent));
  const sets = calls.filter((c) => c.action === 'stockSet');
  assert.equal(sets.length, 1);
  assert.equal(sets[0].productId, 'p1'); assert.equal(sets[0].quantity, 9); assert.equal(sets[0].token, 'test-token');
  assert.ok(!('seller_id' in sets[0]) && !('chat_id' in sets[0]));
  assert.deepEqual(errors, []);
  await page.close();
});

test('invoice: lines, one Confirm, invoiceCreate sent once with the exact request, totals shown, then locked until a new invoice', { skip }, async () => {
  const calls = [];
  const { page, errors } = await open((b) => b.action === 'invoiceCreate' ? { json: INVOICE } : null, calls, { flag: true });
  await show(page);
  await tap(page, '#si-create');
  assert.match(await page.$eval('#si-invoice-msg', (e) => e.textContent), /at least one product/);
  await page.selectOption('#si-product', 'p1');
  await page.fill('#si-line-qty', '2');
  await tap(page, '#si-add');
  await page.selectOption('#si-pricing', 'retail');
  await page.selectOption('#si-payment', 'partial');
  await page.fill('#si-paid', '5');
  await page.fill('#si-discount', '10');
  await page.fill('#si-cname', 'Test Customer');
  await tap(page, '#si-create');
  assert.equal(calls.filter((c) => c.action === 'invoiceCreate').length, 0);
  await tap(page, '#si-confirm-go');
  await page.waitForFunction(() => /Invoice created/.test(document.getElementById('si-invoice-msg').textContent));
  const sent = calls.filter((c) => c.action === 'invoiceCreate');
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].items, [{ productId: 'p1', quantity: 2 }]);
  assert.equal(sent[0].pricingMode, 'retail'); assert.equal(sent[0].paymentStatus, 'partial');
  assert.equal(sent[0].amountPaid, 5); assert.equal(sent[0].discountPercent, 10); assert.equal(sent[0].customerName, 'Test Customer');
  assert.ok(!('customerPhone' in sent[0]));
  assert.match(await page.$eval('#si-invoice-result', (e) => e.textContent), /Total: 20\.00 USD/);
  assert.equal(await page.$eval('#si-create', (e) => e.disabled), true);
  await tap(page, '#si-new');
  assert.equal(await page.$eval('#si-create', (e) => e.disabled), false);
  assert.equal(await page.$$eval('#si-lines [data-si-line]', (n) => n.length), 0);
  assert.deepEqual(errors, []);
  await page.close();
});

test('invoice refusals: a door message is shown and the form can be fixed; an unconfirmed answer locks the form and never resends', { skip }, async () => {
  const calls = [];
  let mode = 'refuse';
  const { page } = await open((b) => b.action === 'invoiceCreate'
    ? { json: mode === 'refuse' ? { ok: false, error: 'paid_too_much', message: 'Paid is too much.' } : { ok: false, error: 'unconfirmed' } } : null, calls, { flag: true });
  await show(page);
  await page.selectOption('#si-product', 'p2'); await tap(page, '#si-add');
  await tap(page, '#si-create'); await tap(page, '#si-confirm-go');
  await page.waitForFunction(() => /Paid is too much/.test(document.getElementById('si-invoice-msg').textContent));
  assert.equal(await page.$eval('#si-create', (e) => e.disabled), false);
  mode = 'unconfirmed';
  await tap(page, '#si-create'); await tap(page, '#si-confirm-go');
  await page.waitForFunction(() => /Do not try again/.test(document.getElementById('si-invoice-msg').textContent));
  assert.equal(await page.$eval('#si-create', (e) => e.disabled), true);
  assert.equal(calls.filter((c) => c.action === 'invoiceCreate').length, 2);
  await page.evaluate(() => w1SiAskInvoice());
  assert.equal(calls.filter((c) => c.action === 'invoiceCreate').length, 2);
  await page.close();
});

test('invoice from an order is a read: it needs an order number and shows the totals', { skip }, async () => {
  const calls = [];
  const { page } = await open((b) => b.action === 'invoiceFromOrder' ? { json: INVOICE } : null, calls, { flag: true });
  await show(page);
  await tap(page, '#si-show');
  assert.match(await page.$eval('#si-order-msg', (e) => e.textContent), /order number/);
  await page.fill('#si-order', 'o1'); await tap(page, '#si-show');
  await page.waitForFunction(() => /Total/.test(document.getElementById('si-order-result').textContent));
  const c = calls.filter((x) => x.action === 'invoiceFromOrder');
  assert.equal(c.length, 1); assert.equal(c[0].orderId, 'o1');
  await page.close();
});
