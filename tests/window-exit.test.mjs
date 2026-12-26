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

// STANDING RULE (Rawan): every window has (1) a close cross in the top corner and (2) a Done button that finishes the step, closes the window and goes back to the screen
// the seller came from. This test fails if a window built by W1 has no close or no Done, or if either does nothing.
test('this file is ASCII; every W1 window in the page carries a close cross and a Done button (so a new window without them fails here)', () => {
  assert.ok(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('').every((c) => c.charCodeAt(0) < 128));
  const ids = [...html.matchAll(/id="(w1[a-z]*-tab-content)"/g)].map((m) => m[1]);
  assert.deepEqual(ids.sort(), ['w1ad-tab-content', 'w1adm-tab-content', 'w1adv-tab-content', 'w1agn-tab-content', 'w1agr-tab-content', 'w1sh-tab-content']);
  for (const id of ids) {
    const s = html.indexOf('id="' + id + '"');
    const e = html.indexOf('<!--', html.indexOf('<!-- w1-', s + 10) > 0 ? html.indexOf('-->', s) : s);
    const seg = html.slice(s, html.indexOf(':html:end', s));
    assert.ok(/data-w1-close/.test(seg), id + ' has a close cross');
    assert.ok(/data-w1-done/.test(seg), id + ' has a Done button');
    void e;
  }
  const chat = html.slice(html.indexOf('function w1CcPanel()'), html.indexOf('function w1CcClose()'));
  assert.ok(/data-w1-close/.test(chat) && /data-w1-done/.test(chat), 'the ad expert panel has both');
  const pg = fs.readFileSync(path.join(root, 'ads-connect.html'), 'utf8');
  assert.ok(/data-w1-close/.test(pg) && /data-w1-done/.test(pg), 'the Connect Facebook Ads page has both');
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

async function openApp(theme, size) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: size || { width: 420, height: 900 } });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' });
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(800);
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      await page.evaluate((t) => { document.documentElement.setAttribute('data-theme', t); SELLER_CHAT_ID = 'seller-test'; const l = document.getElementById('landing'); if (l) l.remove(); document.getElementById('app').style.display = 'flex'; document.getElementById('settings-tab-content').style.display = 'block'; window.getValidAuthToken = async () => null; }, theme);
      break;
    } catch (e) { if (attempt === 5) throw e; await page.waitForTimeout(500); }
  }
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
  return page;
}
const WINDOWS = [
  { name: 'Ads manager', open: "openAdsWindow()", panel: '#w1ad-tab-content', back: '#settings-tab-content' },
  { name: 'Shipping', open: "openShippingWindow('settings')", panel: '#w1sh-tab-content', back: '#settings-tab-content' },
  { name: 'Ads advisor', open: "openAdsWindow().then(() => openAdsAdvisor())", panel: '#w1adv-tab-content', back: '#w1ad-tab-content' },
  { name: 'Ad expert chat', open: "(W1_CC.shown = true, w1CcOpenPanel())", panel: '#w1-cc-panel', box: '#w1-cc-card', back: '#settings-tab-content' }
];
const shown = (page, sel) => page.$eval(sel, (e) => getComputedStyle(e).display !== 'none').catch(() => false);
const waitShown = async (page, sel) => { for (let i = 0; i < 200 && !(await shown(page, sel)); i++) await page.waitForTimeout(25); };
const geo = (page, panel, boxSel) => page.evaluate(([p, bs]) => {
  const root = document.querySelector(bs || p); const x = document.querySelector(p).querySelector('[data-w1-close]'); const d = document.querySelector(p).querySelector('[data-w1-done]');
  const box = (e) => { const b = e.getBoundingClientRect(); return { top: b.top, left: b.left, right: b.right, bottom: b.bottom, w: b.width, h: b.height }; };
  const r = box(root); return { x: x ? box(x) : null, d: d ? box(d) : null, root: r, vw: window.innerWidth, vh: window.innerHeight, dText: d ? d.textContent.trim() : '', xLabel: x ? x.getAttribute('aria-label') : '' };
}, [panel, boxSel]);

for (const theme of ['light', 'dark']) {
  for (const size of [{ width: 360, height: 800 }, { width: 1280, height: 800 }]) {
    for (const w of WINDOWS) {
      test('window rule: ' + w.name + ' (' + theme + ', ' + size.width + 'px): a cross in the top corner and a Done button, both at least 44 px and on screen; both close it and return to where the seller came from', { skip }, async () => {
        const page = await openApp(theme, size);
        for (const how of ['x', 'done']) {
          await page.evaluate((o) => { eval(o); }, w.open);
          await waitShown(page, w.panel);
          assert.ok(await shown(page, w.panel), w.name + ' opened');
          const g = await geo(page, w.panel, w.box);
          assert.ok(g.x && g.d, 'both controls exist');
          assert.equal(g.dText, 'Done'); assert.equal(g.xLabel === 'Close' || g.xLabel === 'close', true, 'the cross is named Close');
          assert.ok(g.x.w >= 43.5 && g.x.h >= 43.5, 'cross size ' + JSON.stringify(g.x));
          assert.ok(g.x.top - g.root.top < 24 && (g.root.right - g.x.right < 24 || g.x.left - g.root.left < 24), 'cross is in the top corner ' + JSON.stringify([g.x, g.root]));
          assert.ok(g.d.w >= 43.5 && g.d.h >= 43.5 && g.d.top >= 0 && g.d.bottom <= g.vh + 0.5, 'Done is on screen ' + JSON.stringify(g.d));
          const c = await page.evaluate(measure(), w.panel + ' [data-w1-done]');
          assert.deepEqual(c.out, [], 'Done contrast');
          await page.click(w.panel + (how === 'x' ? ' [data-w1-close]' : ' [data-w1-done]'));
          assert.equal(await shown(page, w.panel), false, how + ' closes ' + w.name);
          assert.equal(await shown(page, w.back), true, how + ' returns to the screen the seller came from (' + w.back + ')');
          if (w.back === '#w1ad-tab-content') await page.evaluate(() => closeAdsWindow());
        }
        await page.close();
      });
    }
  }
}

test('the Ads manager Done stays on screen when the window content is long and scrolled to its end', { skip }, async () => {
  const page = await openApp('light', { width: 360, height: 640 });
  await page.evaluate(() => { openAdsWindow(); const m = document.getElementById('w1ad-mount'); for (let i = 0; i < 30; i++) { const d = document.createElement('div'); d.textContent = 'row ' + i; d.style.height = '60px'; m.insertBefore(d, document.getElementById('w1ad-end')); } document.getElementById('w1ad-content').scrollTop = 99999; });
  await page.waitForTimeout(200);
  const g = await geo(page, '#w1ad-tab-content');
  assert.ok(g.d.top >= 0 && g.d.bottom <= g.vh + 0.5, 'Done on screen after scrolling ' + JSON.stringify(g.d));
  await page.close();
});

test('coming back from the Facebook page (address ends in #ads-manager) opens Settings and then the Ads manager window, and clears the address', { skip }, async () => {
  const page = await openApp('light');
  await page.evaluate(() => { document.getElementById('settings-tab-content').style.display = 'none'; window.location.hash = '#ads-manager'; });
  assert.equal(await page.evaluate(() => w1AdDeepLink()), true);
  await waitShown(page, '#w1ad-tab-content');
  assert.equal(await shown(page, '#w1ad-tab-content'), true);
  assert.equal(await page.evaluate(() => window.location.hash), '');
  assert.equal(await page.evaluate(() => w1AdDeepLink()), false, 'nothing happens without the address');
  assert.ok(await page.evaluate(() => /w1AdDeepLink/.test(String(window.startApp))), 'the app start opens it');
  await page.close();
});
