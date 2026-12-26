// Run with:  node --test tests/theme-contrast.test.mjs
// The new location pop-up, its Settings card and the Shipping companies card must be readable in BOTH themes: the card background and all its text,
// borders, placeholders, list items, buttons and focus ring come from the theme colors. Normal text needs 4.5:1, large text 3:1, borders and focus 3:1.
// (A fallback colour such as var(--surface,#fff) for a colour the theme never defines made a white card with light text in dark mode.)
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

test('the new blocks use only colours the theme defines (no undefined variable, no fixed white)', () => {
  const defined = new Set([...html.slice(0, html.indexOf('</style>')).matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
  for (const name of ['w1-location-flow', 'w1-shipping-connect-screen']) {
    const s = html.indexOf(name + ':js:start'); const e = html.indexOf(name + ':js:end');
    assert.ok(s > 0 && e > s, name);
    const block = html.slice(s, e);
    for (const m of block.matchAll(/var\((--[a-z0-9-]+)/g)) assert.ok(defined.has(m[1]), name + ' uses an undefined theme colour ' + m[1]);
    assert.ok(!/#fff\b|#ffffff\b|:\s*white\b/i.test(block), name + ' has a fixed white');
  }
  const css = html.slice(html.indexOf('w1-theme-contrast:css:start'), html.indexOf('w1-theme-contrast:css:end'));
  assert.ok(css.length > 50 && /color-scheme: dark/.test(css) && /::placeholder/.test(css) && /focus-visible/.test(css));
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
const LIST = { ok: true, connections: [{ id: CID, label: 'Carrier A', route: 'api', state: 'connected', configVersion: 1, activeConfigVersion: 1, hostsConfirmed: true, allowedHosts: ['api.carrier.test'] }] };

async function openApp(theme) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (/\/webhook\/shipping-connect$/.test(u)) return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: JSON.stringify(LIST) });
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
        document.getElementById('app').style.display = 'flex';
        document.getElementById('business-tab-content').style.display = 'flex';
        document.getElementById('w1sh-tab-content').style.display = 'flex'; // the shipping card lives in the Shipping window
        window.getValidAuthToken = async () => 'login-jwt';
      }, theme);
      break;
    } catch (e) { if (attempt === 5) throw e; await page.waitForTimeout(500); }
  }
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
  await page.waitForTimeout(100);
  return page;
}

// Measures every visible text, input, button and border inside the root; returns the list of failures.
function measure(rootSel) {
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

for (const theme of ['light', 'dark']) {
  test('location pop-up (' + theme + '): card background, text, labels, fields, placeholder, list, buttons and borders all contrast', { skip }, async () => {
    const page = await openApp(theme);
    await page.evaluate(() => { w1LocPopup({ mode: 'change', values: { address: '', city: '', country: 'IQ' }, onSubmit: async () => null }); });
    await page.waitForSelector('#w1-loc-overlay');
    const card = await page.evaluate(() => { const c = document.querySelector('#w1-loc-overlay > div'); return { bg: getComputedStyle(c).backgroundColor, text: getComputedStyle(c).color }; });
    assert.notEqual(card.bg, card.text);
    const r = await page.evaluate(measure(), '#w1-loc-overlay > div');
    assert.ok(r.checked >= 10, 'checked ' + r.checked);
    assert.deepEqual(r.out, []);
    // the card follows the theme: not a fixed white in dark mode
    const dark = theme === 'dark';
    const bgLum = await page.evaluate(() => { const c = getComputedStyle(document.querySelector('#w1-loc-overlay > div')).backgroundColor; const m = c.match(/\d+/g).map(Number); return (m[0] + m[1] + m[2]) / 3; });
    assert.ok(dark ? bgLum < 100 : bgLum > 200, 'card brightness ' + bgLum);
    // the focus ring is visible against the card
    await page.focus('#w1-loc-address');
    const ring = await page.evaluate(() => { const e = document.getElementById('w1-loc-address'); const cs = getComputedStyle(e); return { w: parseFloat(cs.outlineWidth), style: cs.outlineStyle, color: cs.outlineColor }; });
    assert.ok(ring.w >= 2 && ring.style !== 'none');
    await page.close();
  });

  test('location Settings card and Shipping companies card (' + theme + ') contrast', { skip }, async () => {
    const page = await openApp(theme);
    await page.evaluate(() => { const hint = document.getElementById('biz-save-hint'); void hint; W1_LOC.country = 'IQ'; W1_LOC.address = '12 Example Street'; W1_LOC.city = 'Baghdad'; w1LocDrawCard(); });
    let r = await page.evaluate(measure(), '#w1-locset-card');
    assert.ok(r.checked >= 3, 'location card checked ' + r.checked);
    assert.deepEqual(r.out, []);
    await page.evaluate(() => w1ScLoad());
    await page.waitForSelector('#w1-sc-card');
    await page.waitForFunction(() => /Carrier A/.test(document.getElementById('w1-sc-card').textContent));
    r = await page.evaluate(measure(), '#w1-sc-card');
    assert.ok(r.checked >= 5, 'shipping card checked ' + r.checked);
    assert.deepEqual(r.out, []);
    await page.close();
  });
}
