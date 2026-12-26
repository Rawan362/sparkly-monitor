// Run with:  node --test tests/secret-eye.test.mjs
// The eye button on every secret box: hidden by default, Show / Hide on tap, local only. Fixed text only: no real secrets.
// Browser tests are skipped when Playwright is not installed (it is installed in CI). The static checks always run.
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

test('the eye block is plain ASCII and local only: no innerHTML, no storage, no network, no logging, never reads the value', () => {
  for (const k of ['css', 'js']) { const b = block('w1-secret-eye', k); assert.ok(b.length > 40, k); assert.equal([...b].filter((c) => c.charCodeAt(0) > 127).length, 0, k); }
  const js = block('w1-secret-eye', 'js').replace(/\/\/.*$/gm, '');
  assert.ok(!/innerHTML|localStorage|sessionStorage|indexedDB|fetch\(|XMLHttpRequest|sendBeacon|console\.|\.value\s*[^=\s=]|getValidAuthToken/.test(js.replace(/input\.value === ''/g, '')));
  assert.ok(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('').every((c) => c.charCodeAt(0) < 128));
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

async function openApp(theme, size, seen) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: size || { width: 420, height: 900 } });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    if (seen) seen.push({ url: u, body: route.request().postData() || '' });
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' });
  });
  await page.goto(base + '/index.html');
  await page.waitForLoadState('load');
  await page.waitForTimeout(800);
  await page.evaluate((t) => { document.documentElement.setAttribute('data-theme', t); const l = document.getElementById('landing'); if (l) l.remove(); }, theme);
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
  return page;
}
const SECRET = 'not-a-real-secret-123';
const addBox = (page, attrs) => page.evaluate((a) => {
  let host = document.getElementById('eye-host');
  if (!host) { host = document.createElement('div'); host.id = 'eye-host'; host.style.cssText = 'position:fixed;top:60px;left:10px;right:10px;z-index:99999;background:var(--panel);padding:10px;'; document.body.appendChild(host); }
  const i = document.createElement('input'); i.id = a.id; if (a.type) i.type = a.type; if (a.secret) i.setAttribute('data-w1-secret', '1'); i.style.cssText = 'width:100%;padding:8px;'; host.appendChild(i); return true;
}, attrs);

test('every password box gets the eye, hidden by default; boxes drawn later get it too; a data-w1-secret box opts in; plain boxes get none', { skip }, async () => {
  const page = await openApp('light');
  await addBox(page, { id: 'b-pass', type: 'password' }); await addBox(page, { id: 'b-opt', type: 'text', secret: true }); await addBox(page, { id: 'b-plain', type: 'text' });
  await page.waitForSelector('#b-pass[data-w1-eye]'); await page.waitForSelector('#b-opt[data-w1-eye]');
  assert.equal(await page.$('#b-plain[data-w1-eye]'), null);
  assert.equal(await page.$eval('#b-pass', (e) => e.type), 'password');
  assert.equal(await page.$eval('#b-pass ~ .w1eye-btn', (e) => e.getAttribute('aria-label')), 'Show');
  assert.equal(await page.$eval('#b-pass ~ .w1eye-btn', (e) => e.getAttribute('aria-pressed')), 'false');
  // Every password box in the whole page (the login forms too) is covered once the screen is drawn.
  await page.evaluate(() => showLoginScreen()); await page.waitForTimeout(300);
  const left = await page.evaluate(() => [...document.querySelectorAll('input[type="password"]')].filter((i) => i.getAttribute('data-w1-eye') !== '1').length);
  assert.equal(left, 0);
  assert.ok(await page.evaluate(() => document.querySelectorAll('#login-card .w1eye-btn').length) >= 2);
  await page.close();
});

test('tap shows what was typed, tap again hides; the label says Hide then Show; the value is untouched and nothing is sent, stored or logged because of it', { skip }, async () => {
  const seen = []; const logs = [];
  const page = await openApp('light', null, seen);
  page.on('console', (m) => logs.push(m.text()));
  await addBox(page, { id: 'b-pass', type: 'password' }); await page.waitForSelector('#b-pass[data-w1-eye]');
  await page.fill('#b-pass', SECRET);
  const before = await page.evaluate(() => JSON.stringify([Object.keys(localStorage).length, Object.keys(sessionStorage).length]));
  await page.click('#b-pass ~ .w1eye-btn');
  assert.equal(await page.$eval('#b-pass', (e) => e.type), 'text');
  assert.equal(await page.$eval('#b-pass', (e) => e.value), SECRET);
  assert.equal(await page.$eval('#b-pass ~ .w1eye-btn', (e) => e.getAttribute('aria-label')), 'Hide');
  assert.equal(await page.$eval('#b-pass ~ .w1eye-btn', (e) => e.getAttribute('aria-pressed')), 'true');
  await page.click('#b-pass ~ .w1eye-btn');
  assert.equal(await page.$eval('#b-pass', (e) => e.type), 'password');
  assert.equal(await page.$eval('#b-pass ~ .w1eye-btn', (e) => e.getAttribute('aria-label')), 'Show');
  assert.equal(await page.evaluate(() => JSON.stringify([Object.keys(localStorage).length, Object.keys(sessionStorage).length])), before);
  assert.ok(!seen.some((x) => x.body.includes(SECRET) || x.url.includes(SECRET)));
  assert.ok(!logs.some((x) => x.includes(SECRET)));
  // Keyboard: the button is a real button and works with Enter.
  await page.focus('#b-pass ~ .w1eye-btn'); await page.keyboard.press('Enter');
  assert.equal(await page.$eval('#b-pass', (e) => e.type), 'text');
  await page.close();
});

test('the box is hidden again when its step closes (no longer shown), when the page is hidden, and when it is cleared', { skip }, async () => {
  const page = await openApp('light');
  await addBox(page, { id: 'b-pass', type: 'password' }); await page.waitForSelector('#b-pass[data-w1-eye]');
  await page.fill('#b-pass', SECRET); await page.click('#b-pass ~ .w1eye-btn');
  assert.equal(await page.$eval('#b-pass', (e) => e.type), 'text');
  await page.evaluate(() => { document.getElementById('eye-host').style.display = 'none'; });
  await page.waitForFunction(() => document.getElementById('b-pass').type === 'password');
  await page.evaluate(() => { document.getElementById('eye-host').style.display = ''; });
  await page.waitForTimeout(200); await page.click('#b-pass ~ .w1eye-btn');
  assert.equal(await page.$eval('#b-pass', (e) => e.type), 'text');
  await page.evaluate(() => w1EyeHideAll());
  assert.equal(await page.$eval('#b-pass', (e) => e.type), 'password');
  await page.click('#b-pass ~ .w1eye-btn'); await page.fill('#b-pass', '');
  assert.equal(await page.$eval('#b-pass', (e) => e.type), 'password');
  await page.close();
});

test('the shipping keys step and the quick login boxes get the eye and are hidden by default', { skip }, async () => {
  const page = await openApp('light');
  await page.evaluate(() => { document.getElementById('app').style.display = 'flex'; document.getElementById('w1sh-tab-content').style.display = 'flex'; W1_SC.cur = { id: 'cc', label: 'X', route: 'api', state: 'needs_info', hostsConfirmed: true }; W1_SC.missing = ['user', 'pass']; w1ScShow(); });
  await page.waitForSelector('#w1-sc-key-1[data-w1-eye]');
  assert.equal(await page.$eval('#w1-sc-key-1', (e) => e.type), 'password');
  await page.click('#w1-sc-key-1 ~ .w1eye-btn');
  assert.equal(await page.$eval('#w1-sc-key-1', (e) => e.type), 'text');
  // Drawing the step again (it closed and opened) gives a fresh, hidden box.
  await page.evaluate(() => w1ScShow()); await page.waitForSelector('#w1-sc-key-1[data-w1-eye]');
  assert.equal(await page.$eval('#w1-sc-key-1', (e) => e.type), 'password');
  await page.close();
});

for (const theme of ['light', 'dark']) {
  for (const size of [{ width: 360, height: 800 }, { width: 1280, height: 900 }]) {
    test('eye (' + theme + ', ' + size.width + 'px): the button is at least 44 x 48, inside the box, its icon contrasts 3:1 with the box, and there is no sideways scroll', { skip }, async () => {
      const page = await openApp(theme, size);
      await page.evaluate(() => { document.getElementById('app').style.display = 'flex'; document.getElementById('w1sh-tab-content').style.display = 'flex'; W1_SC.cur = { id: 'cc', label: 'X', route: 'api', state: 'needs_info', hostsConfirmed: true }; W1_SC.missing = ['user']; w1ScShow(); });
      await page.waitForSelector('#w1-sc-key-0[data-w1-eye]');
      for (const pressed of [false, true]) {
        if (pressed) await page.click('#w1-sc-key-0 ~ .w1eye-btn');
        const r = await page.evaluate(() => {
          const i = document.getElementById('w1-sc-key-0'); const b = i.parentNode.querySelector('.w1eye-btn'); const ib = i.getBoundingClientRect(); const bb = b.getBoundingClientRect();
          const cv = document.createElement('canvas'); cv.width = 1; cv.height = 1; const cx = cv.getContext('2d', { willReadFrequently: true });
          const rgba = (css) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = css; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2]]; };
          const lum = (c) => { const f = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
          const x = lum(rgba(getComputedStyle(b).color)); const y = lum(rgba(getComputedStyle(i).backgroundColor));
          return { w: bb.width, h: bb.height, inside: bb.left >= ib.left - 1 && bb.right <= ib.right + 1 && bb.top >= ib.top - 1 && bb.bottom <= ib.bottom + 1, ratio: (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05), scroll: document.documentElement.scrollWidth <= window.innerWidth + 1 };
        });
        assert.ok(r.w >= 48 - 0.5 && r.h >= 44 - 0.5, JSON.stringify(r)); assert.ok(r.inside, JSON.stringify(r)); assert.ok(r.ratio >= 3, JSON.stringify(r)); assert.ok(r.scroll);
      }
      await page.close();
    });
  }
}
