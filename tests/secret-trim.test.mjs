// Run with:  node --test tests/secret-trim.test.mjs
// Spaces in secret boxes: trimmed in key, username, ID and token boxes; only a warning in password boxes. Fixed text only: no real secrets.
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

test('the trim block is plain ASCII and local only: no innerHTML, no storage, no network, no logging', () => {
  for (const k of ['css', 'js']) { const b = block('w1-secret-trim', k); assert.ok(b.length > 40, k); assert.equal([...b].filter((c) => c.charCodeAt(0) > 127).length, 0, k); }
  const js = block('w1-secret-trim', 'js').replace(/\/\/.*$/gm, '');
  assert.ok(!/innerHTML|localStorage|sessionStorage|indexedDB|fetch\(|XMLHttpRequest|sendBeacon|console\.|getValidAuthToken/.test(js));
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

async function openApp(theme, size, calls) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: size || { width: 420, height: 900 } });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (/\/webhook\/shipping-connect$/.test(u)) { const b = JSON.parse(route.request().postData() || '{}'); if (calls) calls.push(b); return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: JSON.stringify(b.action === 'setCredential' ? { ok: true, name: b.name, state: 'needs_info', missing: ['pass'] } : { ok: true }) }); }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' });
  });
  await page.goto(base + '/index.html');
  await page.waitForLoadState('load');
  await page.waitForTimeout(800);
  await page.evaluate((t) => { document.documentElement.setAttribute('data-theme', t); const l = document.getElementById('landing'); if (l) l.remove(); document.getElementById('app').style.display = 'flex'; document.getElementById('w1sh-tab-content').style.display = 'flex'; window.getValidAuthToken = async () => 'login-jwt'; }, theme);
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
  return page;
}
const WARN = 'There is a space at the start or end. Is that right?';
const showKeys = (page) => page.evaluate(() => {
  W1_SC.cur = { id: 'cc', label: 'X', route: 'api', state: 'needs_info', hostsConfirmed: true }; W1_SC.missing = ['user', 'pass'];
  W1_SC.hostReview = { credentials: [{ name: 'user', label: 'Merchant username' }, { name: 'pass', label: 'Merchant password' }] }; w1ScShow();
});
const tap = (page, sel) => page.evaluate((q) => document.querySelector(q).click(), sel);

test('shipping keys: the username box is trimmed (saved without the edge spaces, inner spaces kept); the password box is never changed and shows the warning', { skip }, async () => {
  const calls = [];
  const page = await openApp('light', null, calls);
  await showKeys(page); await page.waitForSelector('#w1-sc-key-1[data-w1-trim]');
  assert.equal(await page.$eval('#w1-sc-key-0', (e) => e.getAttribute('data-w1-kind')), 'trim');
  assert.equal(await page.$eval('#w1-sc-key-1', (e) => e.getAttribute('data-w1-kind')), 'password');
  await page.fill('#w1-sc-key-0', '  my user  '); await page.focus('#w1-sc-key-0'); await page.evaluate(() => document.getElementById('w1-sc-key-0').blur());
  assert.equal(await page.$eval('#w1-sc-key-0', (e) => e.value), 'my user');
  await page.fill('#w1-sc-key-1', ' p w '); await page.evaluate(() => document.getElementById('w1-sc-key-1').blur());
  assert.equal(await page.$eval('#w1-sc-key-1', (e) => e.value), ' p w ');
  assert.equal(await page.$$eval('.w1trim-warn', (l) => l.length), 1);
  assert.equal(await page.$eval('.w1trim-warn', (e) => e.textContent), WARN);
  assert.equal(await page.$$eval('#w1-sc-key-0 ~ .w1trim-warn, #w1-sc-key-0 + .w1eye-btn ~ .w1trim-warn', (l) => l.length), 0);
  // Saving sends the trimmed username and the password exactly as typed.
  await page.fill('#w1-sc-key-0', '   my user   ');
  await tap(page, '#w1-sc-key-0 ~ [data-w1-sc="Save key"], [data-w1-sc="Save key"]');
  await page.waitForFunction(() => true); await page.waitForTimeout(300);
  const sent = calls.filter((c) => c.action === 'setCredential');
  assert.equal(sent.length, 1); assert.equal(sent[0].name, 'user'); assert.equal(sent[0].value, 'my user');
  await page.close();
  const calls2 = [];
  const p2 = await openApp('light', null, calls2);
  await showKeys(p2); await p2.waitForSelector('#w1-sc-key-1[data-w1-trim]');
  await p2.fill('#w1-sc-key-1', '  keep me  ');
  await p2.evaluate(() => { const b = [...document.querySelectorAll('[data-w1-sc="Save key"]')][1]; b.click(); });
  await p2.waitForTimeout(300);
  const s2 = calls2.filter((c) => c.action === 'setCredential'); assert.equal(s2.length, 1); assert.equal(s2[0].name, 'pass'); assert.equal(s2[0].value, '  keep me  ');
  await p2.close();
});

test('the warning appears while typing a password with an edge space and goes away when it is fixed; it never changes the value; inner spaces do not warn', { skip }, async () => {
  const page = await openApp('light');
  await page.evaluate(() => { const h = document.createElement('div'); h.id = 'eh'; h.style.cssText = 'position:fixed;top:60px;left:10px;right:10px;z-index:99999;background:var(--panel);padding:10px;'; document.body.appendChild(h); const i = document.createElement('input'); i.id = 'login-password-x'; i.type = 'password'; h.appendChild(i); });
  await page.waitForSelector('#login-password-x[data-w1-trim]');
  assert.equal(await page.$eval('#login-password-x', (e) => e.getAttribute('data-w1-kind') || 'by-id'), 'by-id');
  await page.type('#login-password-x', 'ab cd');
  assert.equal(await page.$$eval('.w1trim-warn', (l) => l.length), 0);
  await page.type('#login-password-x', ' ');
  assert.equal(await page.$eval('.w1trim-warn', (e) => e.textContent), WARN);
  assert.equal(await page.$eval('#login-password-x', (e) => e.value), 'ab cd ');
  await page.press('#login-password-x', 'Backspace');
  assert.equal(await page.$$eval('.w1trim-warn', (l) => l.length), 0);
  await page.close();
});

test('key and token boxes elsewhere (AI key, Engine key) are trim boxes; login and sign-up passwords are password boxes; a pasted key loses its edge spaces', { skip }, async () => {
  const page = await openApp('light');
  await page.evaluate(() => { showLoginScreen(); const h = document.createElement('div'); h.style.cssText = 'position:fixed;top:0;left:0;z-index:99999;'; h.innerHTML = '<input id="ai-w-key" type="password" placeholder="sk-ant-api03-..."><input id="eng-key" type="password" placeholder="sk-ant-api03-...">'; document.body.appendChild(h); });
  await page.waitForSelector('#eng-key[data-w1-trim]');
  assert.equal(await page.evaluate(() => ['ai-w-key', 'eng-key'].map((i) => w1SecretKind(document.getElementById(i))).join()), 'trim,trim');
  assert.equal(await page.evaluate(() => ['login-password2', 'login-password'].map((i) => w1SecretKind(document.getElementById(i))).join()), 'password,password');
  await page.evaluate(() => { const e = document.getElementById('eng-key'); e.focus(); e.value = '  sk-test-1  '; e.dispatchEvent(new Event('paste')); });
  await page.waitForFunction(() => document.getElementById('eng-key').value === 'sk-test-1');
  await page.close();
});

for (const theme of ['light', 'dark']) {
  for (const size of [{ width: 360, height: 800 }, { width: 1280, height: 900 }]) {
    test('warning (' + theme + ', ' + size.width + 'px): its text contrasts at least 4.5:1 with the card, and there is no sideways scroll', { skip }, async () => {
      const page = await openApp(theme, size);
      await showKeys(page); await page.waitForSelector('#w1-sc-key-1[data-w1-trim]');
      await page.fill('#w1-sc-key-1', ' x '); await page.waitForSelector('.w1trim-warn');
      const r = await page.evaluate(() => {
        const w = document.querySelector('.w1trim-warn'); const cv = document.createElement('canvas'); cv.width = 1; cv.height = 1; const cx = cv.getContext('2d', { willReadFrequently: true });
        const rgba = (css) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = css; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3]]; };
        const bgOf = (el) => { for (let n = el; n; n = n.parentElement) { const c = rgba(getComputedStyle(n).backgroundColor); if (c[3] === 255) return c; } return rgba(getComputedStyle(document.body).backgroundColor); };
        const lum = (c) => { const f = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
        const x = lum(rgba(getComputedStyle(w).color)); const y = lum(bgOf(w));
        const ib = document.getElementById('w1-sc-key-1').getBoundingClientRect(); const wb = w.getBoundingClientRect();
        return { ratio: (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05), below: wb.top >= ib.bottom - 1, scroll: document.documentElement.scrollWidth <= window.innerWidth + 1, text: w.textContent };
      });
      assert.ok(r.ratio >= 4.5, JSON.stringify(r)); assert.ok(r.below, JSON.stringify(r)); assert.ok(r.scroll); assert.equal(r.text, WARN);
      await page.close();
    });
  }
}
