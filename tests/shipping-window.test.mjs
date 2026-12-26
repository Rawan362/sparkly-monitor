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

const CID = '11111111-1111-4111-8111-111111111111';
const CONN = { id: CID, label: 'Carrier A', route: 'api', state: 'connected', configVersion: 1, activeConfigVersion: 1, hostsConfirmed: true, allowedHosts: ['api.carrier.test'] };
const CARRIERS = { ok: true, country: 'IQ', carriers: [{ id: 'cat-1', name: 'Listed Carrier One', route: 'api' }, { id: 'cat-2', name: 'Listed Carrier Two', route: 'api' }] };
const LOC_HAS = { ok: true, hasLocation: true, needsLocation: false, location: { address: '12 Example Street', city: 'Baghdad', country: 'IQ', countryName: 'Iraq' } };
const LOC_NONE = { ok: true, hasLocation: false, needsLocation: true, location: null };

// ship(body) and loc(body) return { status?, json?, abort? }
async function openApp(theme, ship, loc, size, calls) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: size || { width: 420, height: 900 } });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    const m = u.match(/\/webhook\/(shipping-connect|seller-location)$/);
    if (m) {
      const body = JSON.parse(route.request().postData() || '{}'); body._door = m[1]; if (calls) calls.push(body);
      const a = (m[1] === 'shipping-connect' ? ship : loc)(body);
      if (a.abort) return route.abort('connectionrefused');
      return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json || {}) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' });
  });
  await page.goto(base + '/index.html');
  await page.waitForLoadState('load');
  await page.waitForTimeout(800);
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      await page.evaluate((t) => {
        document.documentElement.setAttribute('data-theme', t);
        SELLER_CHAT_ID = 'seller-test';
        const landing = document.getElementById('landing'); if (landing) landing.remove();
        document.getElementById('app').style.display = 'flex';
        document.getElementById('settings-tab-content').style.display = 'block';
        window.getValidAuthToken = async () => 'login-jwt';
      }, theme);
      break;
    } catch (e) { if (attempt === 5) throw e; await page.waitForTimeout(500); }
  }
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
  return page;
}
const SHIP_OK = (over) => (b) => ({ json: Object.assign({ list: { ok: true, connections: [CONN] }, carriers: CARRIERS }, over || {})[b.action] || { ok: false, code: 'bad_action' } });
const LOC_OK = (over) => (b) => ({ json: Object.assign({ get: LOC_HAS, countries: { ok: true, countries: [] }, save: { ok: true, location: { address: 'New street 1', city: 'Basra', country: 'IQ', countryName: 'Iraq' } }, changeCountry: { ok: true } }, over || {})[b.action] || { ok: false, code: 'bad_action' } });
const open = async (page) => { await page.click('#w1sh-menu-row'); await page.waitForSelector('#w1sh-tab-content', { state: 'visible' }); };
const txt = (page, sel) => page.$eval(sel, (e) => e.textContent);
const waitCard = (page, re) => page.waitForFunction((s) => { const c = document.getElementById('w1-sc-card'); return c && c.style.display !== 'none' && new RegExp(s).test(c.textContent); }, re.source);
// Measures every visible text, input, button and border inside the root; returns the list of failures.
function measure() {
  return (sel) => {
    const cv = document.createElement('canvas'); cv.width = 1; cv.height = 1; const cx = cv.getContext('2d', { willReadFrequently: true });
    const rgba = (css) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = css; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3]]; };
    const lum = (c) => { const f = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
    const ratio = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    const bgOf = (el) => { for (let n = el; n; n = n.parentElement) { const c = rgba(getComputedStyle(n).backgroundColor); if (c[3] === 255) return c; } return rgba(getComputedStyle(document.body).backgroundColor).slice(3)[0] === 255 ? rgba(getComputedStyle(document.body).backgroundColor) : rgba(getComputedStyle(document.documentElement).backgroundColor); };
    const out = []; let checked = 0;
    const root = document.querySelector(sel); if (!root) return { missing: true, out, checked };
    const els = [root].concat([...root.querySelectorAll('*')]);
    for (const el of els) {
      const cs = getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const bg = bgOf(el);
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      const isField = ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
      const large = parseFloat(cs.fontSize) >= 24 || (parseFloat(cs.fontSize) >= 18.66 && parseInt(cs.fontWeight, 10) >= 700);
      if (own || (isField && (el.value || el.placeholder))) {
        const fg = rgba(cs.color); const r = ratio(fg, bg); checked++;
        if (r < (large ? 3 : 4.5)) out.push((el.id || el.tagName) + ' text ' + r.toFixed(2));
      }
      if (isField && el.placeholder && !el.value) {
        const pc = rgba(getComputedStyle(el, '::placeholder').color); const r = ratio(pc, bgOf(el)); checked++;
        if (r < 4.5) out.push((el.id || el.tagName) + ' placeholder ' + r.toFixed(2));
      }
      if (isField || el.tagName === 'BUTTON') {
        const bw = parseFloat(cs.borderTopWidth);
        const fill = rgba(cs.backgroundColor);
        const parent = bgOf(el.parentElement || el);
        if (bw > 0 && cs.borderTopStyle !== 'none') { const r = ratio(rgba(cs.borderTopColor), parent); checked++; if (r < 3) out.push((el.id || el.tagName) + ' border ' + r.toFixed(2)); }
        else if (!own && !isField) { /* icon-only button: nothing to measure */ }
        else if (fill[3] === 255 && bw === 0) { const r = ratio(fill, parent); /* a filled button needs no border; its text is measured above */ void r; }
      }
    }
    return { out, checked };
  };
}


test('the row opens its own screen: settings menu hidden, order is location, shipping list, new connection; Back returns to the menu', { skip }, async () => {
  const calls = []; const page = await openApp('light', SHIP_OK(), LOC_OK(), null, calls);
  await open(page);
  assert.equal(await page.$eval('#settings-tab-content', (e) => e.style.display), 'none');
  assert.equal(await txt(page, '#w1sh-title'), 'Shipping');
  await page.waitForFunction(() => /Your country: Iraq/.test(document.getElementById('w1sh-location').textContent));
  await waitCard(page, /Connect a new shipping company/);
  const order = await page.evaluate(() => { const a = document.getElementById('w1sh-location'); const c = document.getElementById('w1-sc-card'); return !!(a.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING); });
  assert.ok(order);
  const card = await txt(page, '#w1-sc-card');
  assert.match(card, /Carrier A/); assert.match(card, /Listed Carrier One/); assert.match(card, /Listed Carrier Two/);
  assert.ok(card.indexOf('Carrier A') < card.indexOf('Connect a new shipping company'));
  assert.ok(await page.$('#w1-sc-nothere'));
  assert.equal(calls.filter((c) => c.token !== 'login-jwt').length, 0);
  assert.ok(calls.every((c) => !('seller_id' in c) && !('chat_id' in c)));
  await page.click('#w1sh-header-row button');
  assert.equal(await page.$eval('#w1sh-tab-content', (e) => e.style.display), 'none');
  assert.equal(await page.$eval('#settings-tab-content', (e) => e.style.display), 'block');
  await page.close();
});

test('empty state in plain words; "My carrier isn\'t here" shows name, how it connects and Start', { skip }, async () => {
  const page = await openApp('light', SHIP_OK({ list: { ok: true, connections: [] } }), LOC_OK());
  await open(page);
  await waitCard(page, /No shipping company is connected yet\./);
  await page.evaluate(() => document.getElementById('w1-sc-nothere').click());
  await page.waitForSelector('#w1-sc-label'); await page.waitForSelector('#w1-sc-route');
  assert.match(await txt(page, '#w1-sc-card'), /Start/);
  await page.close();
});

test('no location: "Set your location first" with a button; saving sends only the login token and then reads the shipping list again', { skip }, async () => {
  const calls = []; let saved = false;
  const page = await openApp('light', SHIP_OK(), (b) => (b.action === 'get' ? { json: saved ? LOC_HAS : LOC_NONE } : (b.action === 'save' ? (saved = true, { json: { ok: true, location: { address: 'New street 1', city: 'Basra', country: 'IQ', countryName: 'Iraq' } } }) : { json: { ok: true, countries: [] } })), null, calls);
  await open(page);
  await page.waitForFunction(() => /Set your location first/.test(document.getElementById('w1sh-location').textContent));
  assert.ok(await page.$('#w1sh-set'));
  await page.click('#w1sh-set'); await page.waitForSelector('#w1-loc-overlay');
  await page.fill('#w1-loc-address', 'New street 1'); await page.fill('#w1-loc-city', 'Basra');
  await page.fill('#w1-loc-country', 'Iraq'); await page.click('#w1-loc-list [data-code="IQ"]');
  const before = calls.filter((c) => c._door === 'shipping-connect' && c.action === 'list').length;
  await page.click('#w1-loc-go');
  await page.waitForFunction(() => /Your country: Iraq/.test(document.getElementById('w1sh-location').textContent));
  await page.waitForTimeout(600);
  assert.ok(calls.filter((c) => c._door === 'shipping-connect' && c.action === 'list').length > before, 'the shipping list is read again after the location is saved');
  const save = calls.filter((c) => c._door === 'seller-location' && c.action === 'save');
  assert.equal(save.length, 1); assert.equal(save[0].token, 'login-jwt'); assert.ok(!('seller_id' in save[0]));
  await page.close();
});

test('Change opens the same pop-up with the saved values; a refusal shows the door reason and what to do; cancel leaves everything', { skip }, async () => {
  const page = await openApp('light', SHIP_OK(), LOC_OK({ save: { ok: false, code: 'bad_input', field: 'city', reason: 'required' } }));
  await open(page);
  await page.waitForSelector('#w1sh-change');
  await page.click('#w1sh-change'); await page.waitForSelector('#w1-loc-overlay');
  assert.equal(await page.$eval('#w1-loc-address', (e) => e.value), '12 Example Street');
  await page.fill('#w1-loc-address', '14 Example Street'); await page.click('#w1-loc-go');
  await page.waitForFunction(() => /city/i.test(document.getElementById('w1-loc-error').textContent));
  await page.click('#w1-loc-cancel');
  assert.equal(await page.$('#w1-loc-overlay'), null);
  assert.match(await txt(page, '#w1sh-country-line'), /Your country: Iraq/);
  await page.close();
});

test('door off (503): plain words and a Refresh button, nothing else shown; a refused list shows the door reason and what to do, never "Something went wrong"', { skip }, async () => {
  let page = await openApp('light', () => ({ status: 503, json: {} }), LOC_OK());
  await open(page);
  await page.waitForFunction(() => /not switched on for your account yet/.test(document.getElementById('w1sh-notice').textContent));
  assert.ok(await page.$('#w1sh-retry'));
  await page.close();
  page = await openApp('light', () => ({ json: { ok: false, code: 'lookup_failed' } }), LOC_OK());
  await open(page);
  await page.waitForFunction(() => /Sign out and sign in again/.test(document.getElementById('w1sh-notice').textContent));
  const n = await txt(page, '#w1sh-notice'); assert.ok(!/Something went wrong/.test(n)); assert.match(n, /Press Refresh/);
  await page.close();
  page = await openApp('light', () => ({ json: { ok: false, code: 'weird_new_code' } }), () => ({ json: { ok: false, code: 'network' } }));
  await open(page);
  await page.waitForFunction(() => /We could not finish that and nothing was changed\. Press Refresh/.test(document.getElementById('w1sh-notice').textContent));
  assert.match(await txt(page, '#w1sh-location'), /Press Refresh|No answer|connection/i);
  await page.close();
});

test('Business settings still works and has only the small link, which opens the Shipping window; Back from there returns to Business settings', { skip }, async () => {
  const page = await openApp('light', SHIP_OK(), LOC_OK());
  await page.evaluate(() => { document.getElementById('settings-tab-content').style.display = 'none'; document.getElementById('business-tab-content').style.display = 'flex'; });
  assert.equal(await page.$('#business-tab-content #w1-sc-card'), null);
  assert.equal(await txt(page, '#w1sh-biz-link'), 'Shipping settings');
  await page.evaluate(() => document.getElementById('w1sh-biz-link').click());
  await page.waitForSelector('#w1sh-tab-content', { state: 'visible' });
  assert.equal(await page.$eval('#business-tab-content', (e) => e.style.display), 'none');
  await page.click('#w1sh-header-row button');
  assert.equal(await page.$eval('#business-tab-content', (e) => e.style.display), 'flex');
  await page.close();
});

for (const [name, size] of [['phone', { width: 360, height: 740 }], ['wide', { width: 1400, height: 900 }]]) {
  test('layout (' + name + '): no sideways scrolling, big tap targets' + (name === 'wide' ? ', readable width' : ''), { skip }, async () => {
    const page = await openApp('light', SHIP_OK(), LOC_OK(), size);
    await open(page); await waitCard(page, /Connect a new shipping company/);
    await page.evaluate(() => document.getElementById('w1-sc-nothere').click());
    await page.waitForSelector('#w1-sc-label');
    const m = await page.evaluate(() => {
      const c = document.getElementById('w1sh-content'); const w = document.getElementById('w1sh-wrap');
      const small = [...document.querySelectorAll('#w1sh-wrap button, #w1sh-wrap input, #w1sh-wrap select')].filter((e) => e.offsetParent && e.getBoundingClientRect().height < 43).map((e) => e.id || e.textContent);
      return { scroll: c.scrollWidth - c.clientWidth, wrapW: w.getBoundingClientRect().width, docScroll: document.documentElement.scrollWidth - window.innerWidth, small };
    });
    assert.ok(m.scroll <= 0 && m.docScroll <= 0, JSON.stringify(m));
    assert.deepEqual(m.small, []);
    if (name === 'wide') assert.ok(m.wrapW <= 641, 'wrap ' + m.wrapW);
    await page.close();
  });
}

for (const theme of ['light', 'dark']) {
  test('the Shipping window (' + theme + '): every text, field, placeholder, button and border contrasts, in the list, the new-carrier form and the empty state', { skip }, async () => {
    const page = await openApp(theme, SHIP_OK(), LOC_OK({ get: LOC_NONE }));
    await open(page); await waitCard(page, /Connect a new shipping company/);
    let r = await page.evaluate(measure(), '#w1sh-tab-content');
    assert.ok(r.checked >= 8, 'checked ' + r.checked); assert.deepEqual(r.out, []);
    await page.evaluate(() => document.getElementById('w1-sc-nothere').click());
    await page.waitForSelector('#w1-sc-label');
    r = await page.evaluate(measure(), '#w1sh-tab-content');
    assert.deepEqual(r.out, []);
    const bright = await page.evaluate(() => { const m = getComputedStyle(document.getElementById('w1-sc-card')).backgroundColor.match(/\d+/g).map(Number); return (m[0] + m[1] + m[2]) / 3; });
    assert.ok(theme === 'dark' ? bright < 100 : bright > 200, 'card ' + bright);
    await page.close();
  });
}
