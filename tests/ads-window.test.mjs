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
import { withDoorQuestion } from './door-question.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let chromium = null;
try { chromium = createRequire(import.meta.url)('playwright').chromium; } catch (e) {
  try { chromium = createRequire('/opt/node-tools/node_modules/')('playwright').chromium; } catch (e2) { chromium = null; }
}
const skip = chromium ? false : 'Playwright is not installed';
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const block = (n, k) => html.slice(html.indexOf(n + ':' + k + ':start'), html.indexOf(n + ':' + k + ':end'));



test('the Ads manager blocks are plain ASCII, use no innerHTML and no seller id; this file is ASCII', () => {
  for (const k of ['css', 'html', 'row', 'js']) { const b = block('w1-ads-window', k); assert.ok(b.length > 40, k); assert.equal([...b].filter((c) => c.charCodeAt(0) > 127).length, 0, k); }
  const js = block('w1-ads-window', 'js').replace(/\/\/.*$/gm, '');
  assert.ok(!/innerHTML|seller_id|chat_id|\/rest\/v1\//.test(js));
  assert.ok(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('').every((c) => c.charCodeAt(0) < 128));
});

test('the Ads manager row is in the Settings menu after Shipping; the ads cards are inside the window and no longer inside Business settings', () => {
  const a = html.indexOf('id="w1sh-menu-row"'); const b = html.indexOf('id="w1ad-menu-row"'); const c = html.indexOf('id="settings-label-account"');
  assert.ok(a > 0 && b > a && b < c);
  const win = html.indexOf('id="w1ad-tab-content"'); const biz = html.indexOf('id="business-tab-content"');
  const winEnd = html.indexOf('w1-ads-window:html:end');
  for (const id of ['w1-ac-card', 'w1-as-card']) { const i = html.indexOf('id="' + id + '"'); assert.ok(i > win && i < winEnd, id + ' is in the Ads window'); assert.equal(html.split('id="' + id + '"').length, 2); }
  assert.ok(!/window\.loadBizSettings[^;]*w1AcLoad/.test(block('w1-ads-connect-screen', 'js')));
  assert.ok(biz > 0);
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
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = withDoorQuestion(await chromium.launch()); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

const ST = { nc: { ok: true, state: 'not_connected', canConnect: true }, waiting: { ok: true, state: 'waiting_for_approval', canConnect: false, message: 'Waiting for approval.' }, na: { ok: false, code: 'not_available' } };
async function openApp(theme, answer, calls, size, token) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: size || { width: 420, height: 900 } });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (/\/webhook\/seller-ads-(connect|setup)$/.test(u)) {
      const body = JSON.parse(route.request().postData() || '{}'); body._door = u.split('/').pop(); calls.push(body);
      const a = answer(body, calls.length);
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
      await page.evaluate(([t, tok]) => {
        document.documentElement.setAttribute('data-theme', t);
        SELLER_CHAT_ID = 'seller-test';
        const landing = document.getElementById('landing'); if (landing) landing.remove();
        document.getElementById('app').style.display = 'flex';
        document.getElementById('settings-tab-content').style.display = 'block';
        window.getValidAuthToken = async () => tok;
      }, [theme, token === undefined ? 'login-jwt' : token]);
      break;
    } catch (e) { if (attempt === 5) throw e; await page.waitForTimeout(500); }
  }
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
  return page;
}
const open = async (page) => { await page.click('#w1ad-menu-row'); await page.waitForSelector('#w1ad-tab-content', { state: 'visible' }); };
const status = (calls) => calls.filter((c) => c.action === 'status');
const waitFor = async (fn, ms) => { for (let i = 0; i < (ms || 8000) / 25 && !(await fn()); i++) await new Promise((r) => setTimeout(r, 25)); };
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

test('nothing is asked until the window is opened; opening it reads the status once and shows Connect Facebook Ads; Back returns to Settings', { skip }, async () => {
  const calls = []; const page = await openApp('light', () => ({ json: ST.nc }), calls);
  await page.waitForTimeout(300);
  assert.equal(calls.length, 0);
  await page.evaluate(() => { document.getElementById('settings-tab-content').style.display = 'none'; document.getElementById('business-tab-content').style.display = 'flex'; });
  await page.evaluate(() => loadBizSettings()).catch(() => {});
  await page.waitForTimeout(400);
  assert.equal(calls.length, 0, 'Business settings does not ask the ads doors');
  assert.equal(await page.$('#business-tab-content #w1-ac-card'), null);
  await page.evaluate(() => { document.getElementById('business-tab-content').style.display = 'none'; document.getElementById('settings-tab-content').style.display = 'block'; });
  await open(page);
  await page.waitForSelector('#w1-ac-card[data-state="not_connected"]');
  assert.equal(status(calls).length, 1);
  assert.equal(await page.$$eval('#w1-ac-card button[data-w1-ac="Connect Facebook Ads"]', (b) => b.length), 1);
  assert.equal(await page.$eval('#w1ad-notice', (e) => e.textContent), '');
  await page.click('#w1ad-header-row button');
  assert.equal(await page.$eval('#w1ad-tab-content', (e) => e.style.display), 'none');
  assert.equal(await page.$eval('#settings-tab-content', (e) => e.style.display), 'block');
  await page.close();
});

test('a seller outside the open group (door says not_available) sees Waiting for Meta verification, with no Connect button; a seller with access waiting sees the same', { skip }, async () => {
  for (const a of [ST.na, ST.waiting]) {
    const calls = []; const page = await openApp('light', () => ({ json: a }), calls);
    await open(page);
    await page.waitForSelector('#w1-ac-waiting', { state: 'visible' });
    assert.match(await page.$eval('#w1-ac-waiting', (e) => e.textContent), /Waiting for Meta verification/);
    assert.equal(await page.$$eval('#w1-ac-card button', (b) => b.length), 0);
    await page.close();
  }
});

test('door off, sign-in ended, too many tries: a plain notice and a Refresh button; Refresh asks again and the card appears', { skip }, async () => {
  for (const [ans, re, tok] of [[{ status: 503, json: {} }, /not switched on/, undefined], [{ json: ST.nc }, /sign-in has ended/, null], [{ status: 429, json: {} }, /Too many tries/, undefined], [{ abort: true }, /could not be loaded/, undefined]]) {
    const calls = []; let good = false;
    const page = await openApp('light', () => (good ? { json: ST.nc } : ans), calls, null, tok);
    await open(page);
    await page.waitForSelector('#w1ad-retry');
    assert.match(await page.$eval('#w1ad-notice', (e) => e.textContent), re);
    assert.equal(await page.$eval('#w1-ac-card', (e) => e.style.display), 'none');
    good = true; await page.evaluate(() => { window.getValidAuthToken = async () => 'login-jwt'; });
    await page.click('#w1ad-retry');
    await page.waitForSelector('#w1-ac-card[data-state="not_connected"]');
    assert.equal(await page.$eval('#w1ad-notice', (e) => e.textContent), '');
    assert.equal(await page.$('#w1ad-retry'), null);
    await page.close();
  }
});

test('a connected seller sees the Ads setup checklist in the same window', { skip }, async () => {
  const calls = [];
  const page = await openApp('light', (b) => (b._door === 'seller-ads-connect' ? { json: { ok: true, state: 'connected', mode: 'manage', adAccountId: 'act_1' } } : { json: { ok: true, ready: false, checks: [] } }), calls);
  await open(page);
  await page.waitForSelector('#w1-ac-card[data-state="connected"]');
  await waitFor(async () => calls.some((c) => c._door === 'seller-ads-setup'));
  assert.ok(calls.some((c) => c._door === 'seller-ads-setup'));
  assert.ok(await page.$('#w1ad-mount #w1-as-card'));
  await page.close();
});

test('the history, alerts and ad expert opener cards are drawn inside the Ads manager window, after the window is opened, and never in Business settings', { skip }, async () => {
  const hits = []; const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } });
  const H = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  const CH = { reportMetrics: ['spend'], digestMetrics: ['spend'], alertMetrics: ['ctr'], alertConditions: ['above', 'below'], maxAlertRules: 2 };
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: H });
    const m = u.match(/\/webhook\/seller-ads-(connect|setup|changes|extras|chat)$/);
    let json = [];
    if (m) {
      hits.push(m[1]);
      json = m[1] === 'connect' ? { ok: true, state: 'not_connected', canConnect: true } : m[1] === 'changes' ? { ok: true, history: [] } : m[1] === 'extras' ? { ok: true, metrics: ['spend'], digest: { enabled: false, metrics: [] }, alerts: [], rulesChecked: false, choices: CH } : { ok: true, fields: [] };
    }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: H, body: JSON.stringify(json) });
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(800);
  await page.evaluate(() => { SELLER_CHAT_ID = 'seller-test'; const l = document.getElementById('landing'); if (l) l.remove(); document.getElementById('app').style.display = 'flex'; document.getElementById('business-tab-content').style.display = 'flex'; window.getValidAuthToken = async () => 'login-jwt'; });
  await page.evaluate(() => loadBizSettings()).catch(() => {});
  await page.waitForTimeout(500);
  assert.deepEqual(hits, [], 'Business settings asks no ads door');
  await page.evaluate(() => { document.getElementById('business-tab-content').style.display = 'none'; document.getElementById('settings-tab-content').style.display = 'block'; });
  await open(page);
  await waitFor(async () => hits.includes('changes') && hits.includes('extras') && hits.includes('chat'), 8000);
  for (const d of ['connect', 'changes', 'extras', 'chat']) assert.ok(hits.includes(d), d + ' was asked when the window opened');
  await waitFor(async () => !!(await page.$('#w1ad-mount #w1-acg-card')) && !!(await page.$('#w1ad-mount #w1-al-card')), 8000);
  assert.ok(await page.$('#w1ad-mount #w1-acg-card'), 'history card in the window');
  assert.ok(await page.$('#w1ad-mount #w1-al-card'), 'alerts card in the window');
  await waitFor(async () => !!(await page.$('#w1ad-mount #w1-cc-open-card')), 8000);
  assert.ok(await page.$('#w1ad-mount #w1-cc-open-card'), 'ad expert opener in the window');
  assert.equal(await page.$('#business-tab-content #w1-acg-card, #business-tab-content #w1-al-card, #business-tab-content #w1-cc-open-card'), null);
  await page.close();
});

for (const theme of ['light', 'dark']) {
  for (const size of [{ width: 360, height: 800 }, { width: 1280, height: 800 }]) {
    test('Ads manager window (' + theme + ', ' + size.width + 'px): contrast, buttons at least 44 px, no sideways scroll', { skip }, async () => {
      const calls = []; const page = await openApp(theme, () => ({ json: ST.nc }), calls, size);
      await open(page);
      await page.waitForSelector('#w1-ac-card[data-state="not_connected"]');
      let r = await page.evaluate(measure(), '#w1ad-tab-content');
      assert.ok(r.checked >= 5, 'checked ' + r.checked); assert.deepEqual(r.out, []);
      const m = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth - window.innerWidth, c: document.getElementById('w1ad-content').scrollWidth - document.getElementById('w1ad-content').clientWidth, small: [...document.querySelectorAll('#w1ad-tab-content button')].filter((b) => b.offsetParent && b.getBoundingClientRect().height < 43.5).length }));
      assert.ok(m.doc <= 0 && m.c <= 0, JSON.stringify(m)); assert.equal(m.small, 0);
      await page.evaluate(() => { window.getValidAuthToken = async () => null; W1_AC.off = false; });
      await page.close();
    });
  }
}
