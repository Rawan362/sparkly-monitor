// Run with:  node --test tests/shipping-window.test.mjs
// The Shipping window: its own screen in Settings (row "Shipping"), with the location line, the connected shipping companies and "Connect a new shipping company"
// (the list for the country, then "My carrier isn't here"). Doors are faked. Counts only, no real data. Light and dark contrast, phone and wide layouts.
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
const block = (n, k) => html.slice(html.indexOf(n + ':' + k + ':start'), html.indexOf(n + ':' + k + ':end'));

test('the new blocks are plain ASCII, use no innerHTML and no seller id; the old words "Something went wrong" are gone from the shipping and location blocks', () => {
  for (const k of ['css', 'html', 'row', 'biz', 'js']) { const b = block('w1-shipping-window', k); assert.ok(b.length > 40, k); assert.equal([...b].filter((c) => c.charCodeAt(0) > 127).length, 0, k); }
  const js = block('w1-shipping-window', 'js').replace(/\/\/.*$/gm, '');
  assert.ok(!/innerHTML|seller_id|chat_id/.test(js));
  for (const n of ['w1-shipping-connect-screen', 'w1-location-flow', 'w1-shipping-window']) assert.ok(!/Something went wrong/.test(block(n, 'js')), n);
  assert.ok(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('').every((c) => c.charCodeAt(0) < 128));
});

test('the Shipping row is in the Settings menu right after Business settings; Business settings has only the small link, no shipping card', () => {
  const a = html.indexOf('id="settings-label-business-row"'); const b = html.indexOf('id="w1sh-menu-row"'); const c = html.indexOf('id="settings-label-account"');
  assert.ok(a > 0 && b > a && b < c);
  assert.ok(html.indexOf('id="w1sh-biz-link"') > html.indexOf('id="business-tab-content"'));
  assert.ok(!/window\.loadBizSettings = async function \(\) \{\s*const out = await prev\.apply\(this, arguments\);\s*try \{ if \(!W1_SC\.shown\)/.test(html));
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


const ORDERS = [
  { orderId: 'ord-1001', status: 'delivered', trackingNumber: 'TRK1', label: { state: 'ready' }, updatedAt: '2026-12-10T10:00:00Z' },
  { orderId: 'ord-1002', status: 'problem', trackingNumber: 'TRK2', connectionId: 'c1', problem: { code: 'wrong_address', reason: 'Address not found', actions: [{ action: 'cancel', available: true, via: 'carrier_api' }, { action: 'change_address', available: true, via: 'carrier_api' }, { action: 'mark_returned', available: false, via: 'local' }] }, label: { state: 'none' }, cod: { amount: '25.50', currency: 'USD' } },
  { orderId: 'ord-1003', status: 'waiting', label: { state: 'draft' } },
  { orderId: 'ord-1004', status: 'on_the_way', trackingNumber: 'TRK4', label: { state: 'none' } },
  { orderId: 'ord-1005', status: 'sent', label: { state: 'none' } }
];
const LIST = { ok: true, counts: { waiting: 1, sent: 1, on_the_way: 1, delivered: 1, problem: 1 }, truncated: false, orders: ORDERS };
async function openApp(theme, answer, calls, size) {
  const page = await browser.newPage({ viewport: size || { width: 420, height: 900 } });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    const m = u.match(/\/webhook\/([a-z-]+)$/);
    if (m) {
      const body = JSON.parse(route.request().postData() || '{}'); body._door = m[1]; calls.push(body);
      let a = answer(body);
      if (!a) a = m[1] === 'shipping-connect' ? { json: { ok: true, connections: [] } } : m[1] === 'seller-location' ? { json: { ok: true, hasLocation: false, needsLocation: true, location: null } } : { status: 503, json: {} };
      return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json || {}) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' });
  });
  const errors = []; page.on('pageerror', (e) => errors.push(String(e.message)));
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(800);
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      await page.evaluate((t) => {
        document.documentElement.setAttribute('data-theme', t); SELLER_CHAT_ID = 'seller-test';
        const landing = document.getElementById('landing'); if (landing) landing.remove();
        document.getElementById('app').style.display = 'flex'; document.getElementById('settings-tab-content').style.display = 'block';
        window.getValidAuthToken = async () => 'login-jwt';
      }, theme);
      break;
    } catch (e) { if (attempt === 5) throw e; await page.waitForTimeout(500); }
  }
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
  return { page, errors };
}
const flowCalls = (calls) => calls.filter((c) => c._door === 'shipping-order-flow');
async function show(flag, answer, theme, size) {
  const calls = [];
  const r = await openApp(theme || 'light', answer || ((b) => (b._door === 'shipping-order-flow' && b.action === 'list' ? { json: LIST } : null)), calls, size);
  if (flag) await r.page.evaluate(() => { W1_SF.flag = true; });
  await r.page.click('#w1sh-menu-row'); await r.page.waitForSelector('#w1sh-tab-content', { state: 'visible' });
  if (flag) await r.page.waitForSelector('#w1sf-list, #w1sf-root .w1sf-note', { timeout: 5000 });
  return Object.assign(r, { calls });
}

test('the new block is ASCII only, the switch is OFF, no seller id, every colour is in the tokens block', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const js = html.slice(html.indexOf('w1-shipping-flow:js:start'), html.indexOf('w1-shipping-flow:js:end'));
  const css = html.slice(html.indexOf('w1-shipping-flow:css:start'), html.indexOf('w1-shipping-flow:css:end'));
  const tokens = html.slice(html.indexOf('w1-shipping-flow:tokens:start'), html.indexOf('w1-shipping-flow:tokens:end'));
  assert.ok(js.length > 1000 && css.length > 500 && tokens.length > 500);
  for (const [n, x] of Object.entries({ js, css, tokens, test: fs.readFileSync(fileURLToPath(import.meta.url), 'utf8') })) assert.equal([...x].filter((c) => c.charCodeAt(0) > 127).length, 0, n);
  assert.ok(js.includes('const W1_SF = { flag: false,'));
  assert.ok(!/sellerId|chat_id|SELLER_CHAT_ID/.test(js));
  assert.ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(css), 'colour outside tokens');
  assert.ok(!/[0-9]px/.test(css.replace(/@media \(min-width: 900px\)/, '').replace(/minmax\(320px/, '').replace(/font-size: 22px/, '')), 'size outside tokens');
  assert.ok(!/margin-left|margin-right|padding-left|padding-right|text-align: (left|right)|border-left|border-right|\bleft:|\bright:/.test(css), 'physical direction used');
  assert.ok(Number((fs.readFileSync(path.join(root, 'sw.js'), 'utf8').match(/sparkly-shell-v(\d+)'/) || [])[1]) >= 351);
});

test('switch OFF: nothing is drawn and no door of this screen is called', { skip }, async () => {
  const { page, calls, errors } = await show(false);
  assert.equal(await page.evaluate(() => !!document.getElementById('w1sf-root')), false);
  assert.equal(calls.filter((c) => c._door === 'shipping-order-flow' || c._door === 'shipping-labels').length, 0);
  assert.deepEqual(errors, []);
});

test('switch ON: list asked with token only, counts, words, problems first, Fix only on problems, Print label only when a label exists', { skip }, async () => {
  const { page, calls, errors } = await show(true);
  assert.deepEqual(flowCalls(calls).map((c) => [c.token, c.action]), [['login-jwt', 'list']]);
  assert.ok(flowCalls(calls).every((c) => !('sellerId' in c) && !('chat_id' in c)));
  const words = await page.$$eval('#w1sf-chips .w1sf-chip', (e) => e.map((x) => x.textContent));
  assert.deepEqual(words, ['Problem1', 'Waiting1', 'Sent1', 'On the way1', 'Delivered1']);
  const order = await page.$$eval('.w1sf-card', (e) => e.map((x) => x.getAttribute('data-w1sf-order')));
  assert.deepEqual(order, ['ord-1002', 'ord-1003', 'ord-1005', 'ord-1004', 'ord-1001']);
  assert.equal(await page.$$eval('[data-w1sf-fix]', (e) => e.length), 1);
  assert.deepEqual(await page.$$eval('[data-w1sf-print]', (e) => e.map((x) => x.getAttribute('data-w1sf-print'))), ['ord-1003', 'ord-1001']);
  assert.match(await page.textContent('[data-w1sf-order="ord-1002"]'), /The address looks wrong or incomplete\./);
  assert.match(await page.textContent('[data-w1sf-order="ord-1002"]'), /Cash on delivery: 25\.50 USD/);
  await page.click('[data-w1sf-chip="delivered"]');
  assert.deepEqual(await page.$$eval('.w1sf-card', (e) => e.map((x) => x.getAttribute('data-w1sf-order'))), ['ord-1001']);
  assert.deepEqual(errors, []);
});

test('Print label asks Door B with the order id and opens the PDF', { skip }, async () => {
  const answer = (b) => b._door === 'shipping-order-flow' ? { json: LIST } : b._door === 'shipping-labels' ? { json: { ok: true, label: { state: 'ready', source: 'carrier', contentType: 'application/pdf', pdfBase64: Buffer.from('%PDF-1.4 test').toString('base64') } } } : null;
  const { page, calls } = await show(true, answer);
  await page.evaluate(() => { window.__opened = []; URL.createObjectURL = (b) => { window.__opened.push(b.type + ':' + b.size); return 'blob:test'; }; HTMLAnchorElement.prototype.click = function () { window.__opened.push('click:' + this.target); }; });
  await page.click('[data-w1sf-print="ord-1001"]');
  await page.waitForFunction(() => window.__opened.length === 2);
  assert.deepEqual(await page.evaluate(() => window.__opened), ['application/pdf:13', 'click:_blank']);
  assert.deepEqual(calls.filter((c) => c._door === 'shipping-labels').map((c) => [c.action, c.orderId, c.token]), [['draft', 'ord-1001', 'login-jwt']]);
});

test('Fix sheet: only available actions, nothing is sent until Confirm, then the list is read again', { skip }, async () => {
  let listed = 0;
  const answer = (b) => b._door === 'shipping-order-flow' ? (listed++, { json: LIST }) : b._door === 'shipping-actions' ? (b.op === 'prepare' ? { json: { ok: true, confirmToken: 'ct-1', message: 'This will cancel the shipment.' } } : { json: { ok: true } }) : null;
  const { page, calls } = await show(true, answer);
  await page.click('[data-w1sf-fix="ord-1002"]');
  await page.waitForSelector('#w1sf-sheet-back.open');
  assert.deepEqual(await page.$$eval('[data-w1sf-action]', (e) => e.map((x) => x.getAttribute('data-w1sf-action') + ':' + x.disabled)), ['cancel:false', 'change_address:false']);
  await page.click('[data-w1sf-action="cancel"]');
  await page.waitForSelector('[data-w1sf-confirm="cancel"]');
  assert.deepEqual(calls.filter((c) => c._door === 'shipping-actions').map((c) => c.op), ['prepare']);
  await page.click('[data-w1sf-confirm="cancel"]');
  await page.waitForFunction(() => /Done\./.test(document.getElementById('w1sf-sheet-body').textContent));
  assert.deepEqual(calls.filter((c) => c._door === 'shipping-actions').map((c) => [c.op, c.confirmToken]), [['prepare', undefined], ['confirm', 'ct-1']]);
  await page.waitForFunction(() => true); assert.ok(listed >= 2);
  await page.click('#w1sf-sheet-x'); assert.equal(await page.evaluate(() => document.getElementById('w1sf-sheet-back').classList.contains('open')), false);
});

test('change address: the new address goes with the prepare step as addressText, Confirm sends only the token', { skip }, async () => {
  const answer = (b) => b._door === 'shipping-order-flow' ? { json: LIST } : b._door === 'shipping-actions' ? (b.op === 'prepare' ? { json: { ok: true, confirmToken: 'ct-2', preview: 'New address: 5 Test Road' } } : { json: { ok: true } }) : null;
  const { page, calls } = await show(true, answer);
  await page.click('[data-w1sf-fix="ord-1002"]');
  await page.click('[data-w1sf-action="change_address"]');
  await page.click('#w1sf-address-next');
  assert.match(await page.textContent('#w1sf-sheet-body'), /Please type the new address\./);
  assert.equal(calls.filter((c) => c._door === 'shipping-actions').length, 0);
  await page.fill('#w1sf-address', '5 Test Road');
  await page.click('#w1sf-address-next');
  await page.waitForSelector('[data-w1sf-confirm="change_address"]');
  assert.match(await page.textContent('#w1sf-sheet-body'), /New address: 5 Test Road/);
  await page.click('[data-w1sf-confirm="change_address"]');
  await page.waitForFunction(() => /Done\./.test(document.getElementById('w1sf-sheet-body').textContent));
  assert.deepEqual(calls.filter((c) => c._door === 'shipping-actions').map((c) => [c.op, c.action, c.connectionId, c.trackingNumber, c.addressText, c.confirmToken]), [['prepare', 'changeAddress', 'c1', 'TRK2', '5 Test Road', undefined], ['confirm', undefined, undefined, undefined, undefined, 'ct-2']]);
});

test('actions without a door yet (mark returned, message the company, change phone) show as coming soon and send nothing', { skip }, async () => {
  const o = JSON.parse(JSON.stringify(ORDERS)); o[1].problem.actions = [{ action: 'mark_returned', available: true }, { action: 'message_carrier', available: true }, { action: 'change_phone', available: true }];
  const { page, calls } = await show(true, (b) => b._door === 'shipping-order-flow' ? { json: Object.assign({}, LIST, { orders: o }) } : null);
  await page.click('[data-w1sf-fix="ord-1002"]');
  assert.deepEqual(await page.$$eval('[data-w1sf-action]', (e) => e.map((x) => x.disabled && /coming soon/.test(x.textContent))), [true, true, true]);
  assert.equal(calls.filter((c) => c._door === 'shipping-actions' || c._door === 'shipping-send-order').length, 0);
});

test('door off (503) and refusals show a plain message, no list', { skip }, async () => {
  const a = await show(true, (b) => b._door === 'shipping-order-flow' ? { status: 503, json: {} } : null);
  assert.match(await a.page.textContent('#w1sf-root'), /not available yet/);
  assert.equal(await a.page.$$eval('.w1sf-card', (e) => e.length), 0);
  const b = await show(true, (x) => x._door === 'shipping-order-flow' ? { json: { ok: false, error: 'not_found', message: 'Nothing found for you.' } } : null);
  assert.match(await b.page.textContent('#w1sf-root'), /Nothing found for you\./);
});

test('layout: 44 px or more touch targets, no sideways scroll, readable status words, at 360 and 1280, light and dark', { skip }, async () => {
  for (const theme of ['light', 'dark']) for (const w of [360, 1280]) {
    const { page } = await show(true, null, theme, { width: w, height: 900 });
    const r = await page.evaluate(() => {
      const small = [...document.querySelectorAll('#w1sf-root button')].filter((b) => b.getBoundingClientRect().height < 44).length;
      const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      const rgba = (c) => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = '#000'; cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); return [...cv.getImageData(0, 0, 1, 1).data]; };
      const lum = (c) => { const f = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
      let worst = 99;
      for (const p of document.querySelectorAll('.w1sf-pill, .w1sf-chip')) { const a = lum(rgba(getComputedStyle(p).color)); const b = lum(rgba(getComputedStyle(p).backgroundColor)); worst = Math.min(worst, (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)); }
      return { small, worst, sx: document.documentElement.scrollWidth - document.documentElement.clientWidth, over: [...document.querySelectorAll('#w1sf-root .w1sf-card')].filter((c) => c.getBoundingClientRect().right > document.documentElement.clientWidth + 1).length };
    });
    assert.equal(r.small, 0, theme + w); assert.ok(r.worst >= 4.5, 'contrast ' + r.worst + ' ' + theme); assert.ok(r.sx <= 1, 'scroll'); assert.equal(r.over, 0);
  }
});

test('right-to-left: the colour strip and the padding flip, nothing overflows', { skip }, async () => {
  const { page } = await show(true);
  await page.evaluate(() => { document.documentElement.dir = 'rtl'; });
  const r = await page.evaluate(() => { const c = document.querySelector('.w1sf-card'); const s = getComputedStyle(c); const b = getComputedStyle(c, '::before'); return { pl: parseFloat(s.paddingLeft), pr: parseFloat(s.paddingRight), bl: b.left, br: b.right, sx: document.documentElement.scrollWidth - document.documentElement.clientWidth }; });
  assert.ok(r.pr > r.pl, 'padding follows the direction'); assert.equal(r.br, '0px'); assert.ok(r.sx <= 1);
});
