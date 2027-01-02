// Run with:  node --test tests/delivery-price.test.mjs
// Delivery price form (switch W1_DVP, default OFF): all products in the Shipping window, one product in the product form. The door is faked; test data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { withDoorQuestion } from './door-question.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let chromium = null;
try { chromium = createRequire(import.meta.url)('playwright').chromium; } catch (e) {
  try { chromium = createRequire('/opt/node-tools/node_modules/')('playwright').chromium; } catch (e2) { chromium = null; }
}
const skip = chromium ? false : 'Playwright is not installed';
let server; let browser; let base;
test.before(async () => {
  if (!chromium) return;
  server = await new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f);
      if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' }); res.end(fs.readFileSync(file));
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
  base = 'http://127.0.0.1:' + server.address().port; browser = withDoorQuestion(await chromium.launch());
});
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

const GEN = { ok: true, type: 'ask_seller', text: 'you are asked for the shipping price each time', note: 'Test note.', currencies: ['AAA', 'BBB'] };
const FEE = { ok: true, productId: 'p1', productName: 'Test item', amount: null, currency: null, pieces: 1, hasBrackets: false, currencies: ['AAA'] };
async function open({ flag = true, answers = {}, size } = {}) {
  const sent = []; const errors = [];
  const def = { generalGet: GEN, flatGet: { ok: true, mode: 'ask_seller', amount: null, currency: 'AAA' }, productFeeGet: FEE,
    generalSet: (b) => b.confirm ? { ok: true, type: b.type, text: 'new', undoId: 'g1:x' } : { ok: false, error: 'needs_confirmation', before: 'asked each time', after: '3 AAA per piece', note: 'Example note', seen: 'S1' },
    productFeeSet: (b) => b.confirm ? { ok: true, undoId: 'p1:x' } : { ok: false, error: 'needs_confirmation', before: null, after: b.amount === null ? null : { amount: b.amount, currency: b.currency, pieces: b.pieces }, note: 'Mixed note' },
    flatSet: { ok: true, fee: { amount: '5', currency: 'AAA' }, undoId: 'l1:x' }, undo: { ok: true, message: 'Put back.' } };
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: size || { width: 390, height: 780 } });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/*', async (route) => {
    const u = route.request().url(); if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    const json = (status, obj) => route.fulfill({ status, contentType: 'application/json', headers: h, body: JSON.stringify(obj) });
    if (/\/webhook\/shipping-fees$/.test(u)) {
      const b = JSON.parse(route.request().postData() || '{}'); if (!b.action) return json(200, {});
      sent.push(b); let a = b.action in answers ? answers[b.action] : def[b.action];
      if (typeof a === 'function') a = a(b); if (a === 'abort') return route.abort();
      if (a === 'hang') return;
      if (a && a.wait) { await new Promise((r) => setTimeout(r, a.wait)); a = a.then; }
      return json(200, a || { ok: false, error: 'bad_action' });
    }
    return json(200, []);
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(800);
  await page.evaluate((fl) => {
    SELLER_CHAT_ID = 'web_s1'; window.getValidAuthToken = async () => 'made-up-token';
    const l = document.getElementById('login-overlay'); if (l) l.remove(); document.querySelectorAll('[id*="land"], [class*="land-"]').forEach((el) => { el.style.display = 'none'; });
    W1_DVP.flag = fl; document.getElementById('app').style.display = 'flex';
  }, flag);
  const general = async () => { await page.evaluate(() => { openShippingWindow('settings'); }); await page.waitForTimeout(900); };
  const product = async () => { await page.evaluate(() => { document.getElementById('profile-overlay').classList.add('open'); openProductsPanel && openProductsPanel(); openProductForm({ id: 'p1', product_name: 'Test item' }); }); await page.waitForTimeout(900); };
  const text = (id) => page.evaluate((i) => { const e = document.getElementById(i); return e ? e.textContent : null; }, id);
  const writes = () => sent.filter((b) => /Set$|^undo$/.test(b.action));
  const click = async (sel) => { await page.evaluate((s) => document.querySelector(s).click(), sel); await page.waitForTimeout(700); };
  const put = (sel, v) => page.evaluate(([s, val]) => { const e = document.querySelector(s); e.value = val; e.dispatchEvent(new Event('change')); }, [sel, v]);
  return { page, sent, errors, general, product, text, writes, click, put };
}

test('switch off (the default): no card and no call', { skip }, async () => {
  assert.match(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), /const W1_DVP = \{ flag: false,/);
  const t = await open({ flag: false }); await t.general(); await t.product();
  assert.equal(await t.text('w1dvp-general'), null); assert.equal(await t.text('w1dvp-product'), null); assert.equal(t.sent.filter((b) => /Get$|Set$/.test(b.action) && b.action !== 'roundingGet').length, 0);
  assert.deepEqual(t.errors, []); await t.page.close();
});

test('all products: price per piece is shown before and after, saved only after yes with the seen code; undo', { skip }, async () => {
  const t = await open(); await t.general();
  assert.match(await t.text('w1dvp-general'), /Delivery price for all products.*you are asked.*Test note/s);
  await t.put('#w1dvp-how', 'per_unit'); await t.put('#w1dvp-currency', 'BBB');
  await t.click('#w1dvp-save'); assert.match(await t.text('w1dvp-general'), /above zero/); assert.equal(t.writes().length, 0);
  await t.put('#w1dvp-amount', '\u0663'); await t.put('#w1dvp-pieces', '12'); await t.click('#w1dvp-save');
  assert.deepEqual(t.writes().map((b) => [b.type, b.amount, b.currency, b.pieces, b.confirm]), [['per_unit', '3', 'BBB', 12, undefined]]);
  assert.match(await t.text('w1dvp-general'), /From: asked each time.*To: 3 AAA per piece.*Example note/s);
  await t.click('#w1dvp-no'); assert.equal(t.writes().length, 1);
  await t.click('#w1dvp-save'); await t.click('#w1dvp-yes');
  const last = t.writes().at(-1); assert.equal(last.confirm, true); assert.equal(last.seen, 'S1'); assert.match(await t.text('w1dvp-general'), /Saved\./);
  await t.click('#w1dvp-undo'); assert.deepEqual([t.writes().at(-1).action, t.writes().at(-1).undoId], ['undo', 'g1:x']); assert.match(await t.text('w1dvp-general'), /Put back\./);
  assert.deepEqual(t.errors, []); await t.page.close();
});

test('all products: free and off send no price; one price per order asks first', { skip }, async () => {
  const t = await open(); await t.general();
  for (const v of ['free', 'ask_seller']) {
    await t.put('#w1dvp-how', v); await t.click('#w1dvp-save'); const b = t.writes().at(-1);
    assert.deepEqual([b.type, 'amount' in b, 'currency' in b], [v, false, false]); await t.click('#w1dvp-no');
  }
  const n = t.writes().length; await t.put('#w1dvp-how', 'one'); await t.put('#w1dvp-amount', '5'); await t.click('#w1dvp-save');
  assert.equal(t.writes().length, n); assert.match(await t.text('w1dvp-general'), /To: One price per order: 5 AAA/);
  await t.click('#w1dvp-yes'); assert.deepEqual([t.writes().at(-1).action, t.writes().at(-1).amount, t.writes().at(-1).replace], ['flatSet', '5', true]);
  await t.page.close();
});

test('one product: own price, free and general price are previewed and then saved', { skip }, async () => {
  const t = await open(); await t.product();
  assert.match(await t.text('w1dvp-product'), /Delivery price for this product.*Use the general price/s);
  for (const [how, want] of [['own', ['4', 'AAA', 2]], ['free', ['0', 'AAA', 1]], ['general', [null, undefined, undefined]]]) {
    await t.put('#w1dvp-phow', how); if (how === 'own') { await t.put('#w1dvp-pamount', '4'); await t.put('#w1dvp-ppieces', '2'); }
    await t.click('#w1dvp-psave'); let b = t.writes().at(-1);
    assert.deepEqual([b.productId, b.amount, b.currency, b.pieces, b.confirm], ['p1', ...want, undefined]);
    await t.click('#w1dvp-yes'); b = t.writes().at(-1); assert.equal(b.confirm, true); assert.equal(b.amount, want[0]);
  }
  assert.deepEqual(t.errors, []); await t.page.close();
});

test('a part that is switched off on the server is not shown; a lost save says so; quantity prices are not touched', { skip }, async () => {
  const off = await open({ answers: { generalGet: { ok: false, error: 'bad_action' }, productFeeGet: { ok: false, error: 'not_available' } } });
  await off.general(); await off.product(); assert.equal(await off.text('w1dvp-general'), null); assert.equal(await off.text('w1dvp-product'), null); await off.page.close();
  const noFlat = await open({ answers: { flatGet: { ok: false, error: 'bad_action' } } }); await noFlat.general();
  assert.equal(await noFlat.page.evaluate(() => !!document.querySelector('#w1dvp-how option[value="one"]')), false); await noFlat.page.close();
  const lost = await open({ answers: { flatSet: 'abort' } }); await lost.general();
  await lost.put('#w1dvp-how', 'one'); await lost.put('#w1dvp-amount', '5'); await lost.click('#w1dvp-save'); await lost.click('#w1dvp-yes');
  assert.match(await lost.text('w1dvp-general'), /did not get a confirmation/); assert.doesNotMatch(await lost.text('w1dvp-general'), /Saved\./); await lost.page.close();
  const br = await open({ answers: { productFeeGet: Object.assign({}, FEE, { hasBrackets: true }) } }); await br.product();
  assert.match(await br.text('w1dvp-product'), /by quantity/); assert.equal(await br.page.evaluate(() => !!document.getElementById('w1dvp-psave')), false); await br.page.close();
});

test('a late answer never lands on another product', { skip }, async () => {
  const t = await open({ answers: { productFeeSet: (b) => b.confirm ? { wait: 1500, then: { ok: true, undoId: 'p1:x' } } : { ok: false, error: 'needs_confirmation', before: null, after: null } } });
  await t.product(); await t.put('#w1dvp-phow', 'free'); await t.click('#w1dvp-psave'); await t.page.evaluate(() => document.getElementById('w1dvp-yes').click());
  await t.page.evaluate(() => openProductForm({ id: 'p2', product_name: 'Other' })); await t.page.waitForTimeout(2200);
  const text = await t.text('w1dvp-product'); assert.notEqual(text, null); assert.doesNotMatch(text, /Saved\.|Undo/); await t.page.close();
});

test('one save at a time; no answer is never called "nothing was saved"', { skip }, async () => {
  const t = await open({ answers: { flatSet: 'hang' } }); await t.general();
  await t.put('#w1dvp-how', 'one'); await t.put('#w1dvp-amount', '5'); await t.click('#w1dvp-save'); await t.click('#w1dvp-yes');
  assert.equal(await t.page.evaluate(() => [...document.querySelectorAll('#w1dvp-general [data-w1dvp="form"] button, #w1dvp-general select')].every((e) => e.disabled)), true);
  await t.page.close();
  const off = await open({ answers: { flatSet: { ok: false, error: 'not_available' } } }); await off.general();
  await off.put('#w1dvp-how', 'one'); await off.put('#w1dvp-amount', '5'); await off.click('#w1dvp-save'); await off.click('#w1dvp-yes');
  assert.match(await off.text('w1dvp-general'), /did not get a confirmation/); assert.doesNotMatch(await off.text('w1dvp-general'), /Nothing was saved/); await off.page.close();
});

test('the saved way is never replaced on screen by another one; an old card is not left usable', { skip }, async () => {
  const flat = Object.assign({}, GEN, { type: 'flat', text: '5 AAA per order' });
  const bad = await open({ answers: { generalGet: flat, flatGet: 'abort' } }); await bad.general();
  assert.match(await bad.text('w1dvp-general'), /5 AAA per order/); assert.equal(await bad.page.evaluate(() => !!document.getElementById('w1dvp-save')), false); await bad.page.close();
  const off = await open({ answers: { generalGet: flat, flatGet: { ok: false, error: 'bad_action' } } }); await off.general();
  assert.equal(await off.page.evaluate(() => document.getElementById('w1dvp-how').value), ''); await off.click('#w1dvp-save'); assert.equal(off.writes().length, 0); await off.page.close();
  let slow = false; const st = await open({ answers: { generalGet: () => slow ? 'hang' : GEN } }); await st.general(); slow = true;
  await st.page.evaluate(() => { openShippingWindow('settings'); }); await st.page.waitForTimeout(500); assert.equal(await st.text('w1dvp-general'), null); await st.page.close();
});

test('a decimal comma is a decimal point only where the device writes it so, and never makes 15 of 1,5', { skip }, async () => {
  const t = await open(); await t.general();
  const read = (lang) => t.page.evaluate((l) => { Object.defineProperty(navigator, 'language', { get: () => l, configurable: true }); return [w1DvpNum('1,5'), w1DvpNum('\u0661\u066b\u0665')]; }, lang);
  assert.deepEqual(await read('fr-FR'), ['1.5', '1.5']); assert.deepEqual(await read('en-US'), ['1,5', '1.5']); await t.page.close();
});

test('in another language an unconfirmed or failed save is never called "nothing was saved"', { skip }, async () => {
  for (const error of ['unconfirmed', 'failed']) {
    const t = await open({ answers: { flatSet: { ok: false, error, message: 'English server text' } } }); await t.general();
    await t.page.evaluate(() => { Object.defineProperty(navigator, 'language', { get: () => 'es-ES' }); });
    await t.put('#w1dvp-how', 'one'); await t.put('#w1dvp-amount', '5'); await t.click('#w1dvp-save'); await t.click('#w1dvp-yes');
    const text = await t.text('w1dvp-general'); assert.match(text, /No recibimos confirmaci/); assert.doesNotMatch(text, /No se guard|English server text/); await t.page.close();
  }
});

test('the card reads right to left in a right-to-left app language, left to right otherwise', { skip }, async () => {
  const t = await open(); await t.general();
  const dir = () => t.page.evaluate(() => document.getElementById('w1dvp-general').dir);
  assert.equal(await dir(), 'ltr');
  await t.page.evaluate(() => { currentLang = 'ar'; openShippingWindow('settings'); }); await t.page.waitForTimeout(900);
  assert.equal(await dir(), 'rtl'); await t.page.close();
});
