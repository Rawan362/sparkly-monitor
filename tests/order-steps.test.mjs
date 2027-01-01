// Run with:  node --test tests/order-steps.test.mjs
// Order steps window, behind switch W1_STP (OFF). The shipping-stages door is faked; test data only.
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
async function open(flag, handler, words) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } }); const calls = []; const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (u.includes('/webhook/shipping-stages')) { const b = JSON.parse(route.request().postData()); calls.push(b); const a = handler ? handler(b) : { status: 503, json: { ok: false, code: 'not_ready' } }; return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json) }); }
    if (u.includes('/webhook/seller-screen-words') && words) { const sent = JSON.parse(route.request().postData()).words; return route.fulfill({ contentType: 'application/json', headers: h, body: JSON.stringify({ ok: true, words: words(sent) }) }); }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(600);
  await page.evaluate((f) => { getValidAuthToken = async function() { return 'test-token'; }; W1_STP.flag = f; }, flag);
  return { page, calls, errors };
}
test('switch OFF, ASCII, one address, door answers list, no seller id, no currency named', () => {
  assert.ok(html.slice(html.indexOf('const W1_DR = {'), html.indexOf('const W1_DR_LOST')).includes("'shipping-stages'"));
  assert.match(html, /const W1_STP = \{ flag: false,/);
  const js = html.slice(html.indexOf('w1-steps:js:start'), html.indexOf('w1-steps:js:end'));
  assert.equal([...js].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok((js.match(/https:\/\/sparklly/g) || []).length === 1 && js.includes('/webhook/shipping-stages'));
  assert.ok(!/innerHTML|rest\/v1|localStorage|seller_id|chat_id|\b(IQD|USD|EUR|GBP)\b/.test(js));
});
function makeDoor() {
  const own = { autoSend: false };
  const defaults = { sendAfter: 'invoice_approved', reviewBeforeInvoice: false, autoSend: false };
  const cur = () => Object.assign({}, defaults, own);
  return (b) => {
    if (b.action === 'get') return { json: { ok: true, settings: cur(), own: Object.assign({}, own), defaults, options: [{ value: 'invoice_sent', label: 'Test: when the invoice reaches the customer', example: 'e' }, { value: 'invoice_approved', label: 'Test: after the customer approves' }, { value: 'seller_ok', label: 'Test: after I approve' }, { value: 'manual', label: 'Test: never by itself' }] } };
    if (b.action === 'set') { const prev = Object.assign({}, own); if (b.sendAfter === 'bad') return { json: { ok: false, error: 'bad_value', message: 'That value is not allowed.' } }; for (const k of ['sendAfter', 'reviewBeforeInvoice', 'autoSend']) { if (k in b) { if (b[k] === null) delete own[k]; else own[k] = b[k]; } } return { json: { ok: true, settings: cur(), own: Object.assign({}, own), previous: prev } }; }
  };
}
const val = (page, sel, prop) => page.evaluate(([s, p]) => document.querySelector(s)[p], [sel, prop]);
test('OFF: no entry, cannot open, no door call', { skip }, async () => { const { page, calls } = await open(false, makeDoor()); assert.equal(await page.evaluate(() => { w1StpOpen(); return !!document.getElementById('w1stp-overlay') || !!document.getElementById('w1stp-entry'); }), false); assert.equal(calls.length, 0); await page.close(); });
test('ON: shows her values and the default marks; Save sends only what changed; Undo puts it back (null for a setting she had not chosen); no seller id', { skip }, async () => {
  const { page, calls } = await open(true, makeDoor()); await page.evaluate(() => w1StpOpen()); await page.waitForTimeout(500);
  assert.deepEqual(calls[0], { token: 'test-token', action: 'get' }); assert.equal(await val(page, '#w1stp-sendafter', 'value'), 'invoice_approved'); assert.equal(await val(page, '#w1stp-auto', 'checked'), false); assert.equal(await page.evaluate(() => document.querySelectorAll('#w1stp-sendafter option').length), 4); assert.match(await page.evaluate(() => document.querySelector('#w1stp-sendafter option').textContent), /^Test:/);
  assert.equal(await val(page, '#w1stp-sendafter-src', 'textContent'), 'Default'); assert.equal(await val(page, '#w1stp-auto-src', 'textContent'), 'Your choice'); assert.equal(await page.evaluate(() => document.querySelectorAll('#w1stp-box input[type=checkbox]').length), 1); assert.notEqual(await page.evaluate(() => document.getElementById('w1stp-noeffect').style.display), 'none');
  await page.evaluate(() => { document.getElementById('w1stp-sendafter').value = 'seller_ok'; document.getElementById('w1stp-auto').checked = true; }); await page.click('#w1stp-save', { force: true }); await page.waitForTimeout(400);
  assert.deepEqual(calls[1], { token: 'test-token', action: 'set', sendAfter: 'seller_ok', autoSend: true }); assert.match(await val(page, '#w1stp-note', 'textContent'), /Saved\./); assert.equal(await val(page, '#w1stp-sendafter-src', 'textContent'), 'Your choice');
  await page.click('#w1stp-undo', { force: true }); await page.waitForTimeout(400); assert.deepEqual(calls[2], { token: 'test-token', action: 'set', sendAfter: null, autoSend: false }); assert.equal(await val(page, '#w1stp-sendafter', 'value'), 'invoice_approved'); assert.equal(await val(page, '#w1stp-auto', 'checked'), false);
  assert.ok(!JSON.stringify(calls).match(/seller_id|"seller"|chat_id/)); await page.click('#w1stp-done'); assert.equal(await page.evaluate(() => document.getElementById('w1stp-overlay').classList.contains('open')), false); await page.close();
});
test('ON: nothing changed sends nothing; a refusal shows the door words; door off says not available yet', { skip }, async () => {
  const a = await open(true, makeDoor()); await a.page.evaluate(() => w1StpOpen()); await a.page.waitForTimeout(400); await a.page.click('#w1stp-save', { force: true }); await a.page.waitForTimeout(300); assert.equal(a.calls.length, 1); await a.page.close();
  const b = await open(true, (x) => x.action === 'get' ? makeDoor()(x) : { json: { ok: false, error: 'not_saved', message: 'The setting could not be saved, so nothing was changed.' } }); await b.page.evaluate(() => w1StpOpen()); await b.page.waitForTimeout(400); await b.page.evaluate(() => { document.getElementById('w1stp-auto').checked = true; }); await b.page.click('#w1stp-save', { force: true }); await b.page.waitForTimeout(400); assert.match(await val(b.page, '#w1stp-note', 'textContent'), /nothing was changed/); await b.page.close();
  const c = await open(true); await c.page.evaluate(() => w1StpOpen()); await c.page.waitForTimeout(400); assert.match(await val(c.page, '#w1stp-note', 'textContent'), /not available yet/); await c.page.close();
});

const works = [{ value: 'customer_yes', label: 'Door: as soon as the customer says yes' }, { value: 'manual', label: 'Test: never by itself' }];
const stuck = (b) => { const a = makeDoor()(b); if (b.action === 'get') a.json.cannotWork = [{ value: 'invoice_approved', reason: 'no_invoice', message: 'Door: you send no invoice.', choices: works }]; return a; };
test('ON: a choice that can never happen shows the reason and the choices that work; tapping one picks it and Save sends it', { skip }, async () => {
  const { page, calls, errors } = await open(true, stuck); await page.evaluate(() => w1StpOpen()); await page.waitForTimeout(500);
  assert.match(await val(page, '#w1stp-why', 'textContent'), /Door: you send no invoice\./); assert.equal(await page.evaluate(() => document.querySelectorAll('#w1stp-sendafter option').length), 5);
  await page.click('[data-w1stp-choice="customer_yes"]'); assert.equal(await val(page, '#w1stp-sendafter', 'value'), 'customer_yes'); assert.equal(await page.evaluate(() => document.getElementById('w1stp-why').style.display), 'none');
  await page.click('#w1stp-save', { force: true }); await page.waitForTimeout(400); assert.deepEqual(calls[1], { token: 'test-token', action: 'set', sendAfter: 'customer_yes' }); assert.deepEqual(errors, []); await page.close();
});
test('ON: words in the language of the seller (choices, reason, menu), right-to-left read from the letters', { skip }, async () => {
  const he = (t) => Object.fromEntries(Object.entries(t).map(([k]) => [k, '\u05d0\u05d1 ' + k.replace(/[^a-z_]/gi, ' ').length]));
  const { page, errors } = await open(true, stuck, he); await page.evaluate(() => w1StpOpen()); await page.waitForTimeout(600);
  assert.equal(await page.evaluate(() => document.getElementById('w1stp-box').getAttribute('dir')), 'rtl');
  for (const sel of ['#w1stp-title', '#w1stp-sendafter option', '#w1stp-why p', '[data-w1stp-choice="customer_yes"]', '#w1stp-save']) { const t = await val(page, sel, 'textContent'); assert.match(t, /\u05d0/, sel); assert.doesNotMatch(t, /Door|Test:/, sel); }
  assert.deepEqual(errors, []); await page.close();
});
test('ON: a Save with no answer says it may or may not be saved, never that nothing changed', { skip }, async () => {
  const { page } = await open(true, (b) => b.action === 'get' ? makeDoor()(b) : { status: 502, json: 'bad gateway' }); await page.evaluate(() => w1StpOpen()); await page.waitForTimeout(500);
  await page.evaluate(() => { document.getElementById('w1stp-auto').checked = true; }); await page.click('#w1stp-save', { force: true }); await page.waitForTimeout(600);
  assert.match(await val(page, '#w1stp-note', 'textContent'), /what is saved/); assert.equal(await val(page, '#w1stp-save', 'disabled'), false); await page.close();
});

test('ON: after a lost answer the screen shows what is saved; when it cannot be read, Save sends what is on screen', { skip }, async () => {
  for (const readable of [true, false]) {
    const door = makeDoor(); let lost = false;
    const { page, calls } = await open(true, (b) => { if (b.action === 'set' && !lost) { lost = true; door(b); return { status: 502, json: 'x' }; } if (lost && b.action === 'get' && !readable) return { status: 503, json: 'x' }; return door(b); });
    await page.evaluate(() => w1StpOpen()); await page.waitForTimeout(500); await page.check('#w1stp-auto'); await page.click('#w1stp-save', { force: true }); await page.waitForTimeout(600);
    if (readable) { assert.equal(await val(page, '#w1stp-auto', 'checked'), true); } else { assert.match(await val(page, '#w1stp-note', 'textContent'), /may or may not/); }
    await page.uncheck('#w1stp-auto'); await page.click('#w1stp-save', { force: true }); await page.waitForTimeout(500); assert.equal(calls.at(-1).action, 'set'); assert.equal(calls.at(-1).autoSend, false, 'readable ' + readable); await page.close();
  }
});
test('ON: no answer in time ends with words; controls are locked while saving; Escape still closes after Save; Save with no change says so', { skip }, async () => {
  const { page } = await open(true, makeDoor()); await page.evaluate(() => w1StpOpen()); await page.waitForTimeout(500);
  await page.click('#w1stp-save', { force: true }); assert.match(await val(page, '#w1stp-note', 'textContent'), /Nothing to change/);
  await page.evaluate(() => { const real = window.fetch; window.fetch = (u, i) => String(u).includes('shipping-stages') && i.body.includes('"set"') ? new Promise((ok, no) => i.signal.addEventListener('abort', () => no(new DOMException('x', 'AbortError')))) : real(u, i); W1_STP.waitMs = 800; });
  await page.check('#w1stp-auto'); await page.click('#w1stp-save'); assert.equal(await val(page, '#w1stp-sendafter', 'disabled'), true); await page.waitForTimeout(1500);
  assert.equal(await val(page, '#w1stp-sendafter', 'disabled'), false); assert.match(await val(page, '#w1stp-note', 'textContent'), /what is saved/); assert.equal(await val(page, '#w1stp-auto', 'checked'), false);
  await page.keyboard.press('Escape'); assert.equal(await page.evaluate(() => document.getElementById('w1stp-overlay').classList.contains('open')), false); await page.close();
});
