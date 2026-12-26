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


async function openPage(opts) {
  const ctx = await browser.newContext(Object.assign({ serviceWorkers: 'block', viewport: { width: 1280, height: 800 } }, opts || {}));
  const page = await ctx.newPage();
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' });
  });
  const errors = []; page.on('pageerror', (e) => errors.push(String(e.message)));
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(700);
  return { page, ctx, errors };
}
const tok = (page, name) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);

const LIGHT = { '--page': '#EEF5FF', '--card': '#FAFCFF', '--text': '#12263F', '--text-quiet': '#4D6180', '--line': '#D3E3F7', '--soft-blue': '#E1ECFC', '--blue-text': '#1D4FB0', '--button': '#2563D8', '--button-text': '#FFFFFF', '--blue-border': '#2563D855', '--sidebar': '#E3EEFC', '--nav-selected': '#D3E3F7',
  '--badge-amber-text': '#8A5A12', '--badge-amber-bg': '#FBF1DC', '--badge-amber-border': '#B7791F55', '--badge-red-text': '#99312B', '--badge-red-bg': '#FBE6E4', '--badge-red-border': '#C2413A55', '--badge-green-text': '#1F6045', '--badge-green-bg': '#E4F1EA', '--badge-green-border': '#2E7D5B55', '--badge-quiet-border': '#4D618055', '--sand-text': '#8A5A2B', '--sand-bg': '#FBF1E4', '--sand-line': '#D9A066',
  '--quiet': '#4D6180', '--blue': '#2563D8', '--on-blue': '#FFFFFF', '--needs-border': '#B7791F55', '--problem-text': '#99312B', '--done-bg': '#E4F1EA' };
const DARK = { '--page': '#0F1115', '--card': '#171A20', '--text': '#D5DAE2', '--text-quiet': '#9AA3B2', '--line': '#262B35', '--soft-blue': '#1C2740', '--blue-text': '#B4CBF0', '--button': '#7EA9EE', '--button-text': '#0B0E14', '--blue-border': '#7EA9EE55', '--sidebar': '#0A0C0F', '--nav-selected': '#1E2430',
  '--badge-amber-text': '#F3C46B', '--badge-amber-bg': '#3A2F14', '--badge-amber-border': '#B7791F55', '--badge-red-text': '#FF9B94', '--badge-red-bg': '#4A1F2A', '--badge-red-border': '#C2413A55', '--badge-green-text': '#7DDBB0', '--badge-green-bg': '#12392F', '--badge-green-border': '#2E7D5B55', '--badge-quiet-border': '#9AA3B255', '--sand-text': '#F0C99A', '--sand-bg': '#2B2218', '--sand-line': '#E3B07A',
  '--quiet': '#9AA3B2', '--blue': '#7EA9EE', '--on-blue': '#0B0E14', '--needs-border': '#B7791F55', '--problem-text': '#FF9B94', '--done-bg': '#12392F' };

test('the theme tokens, the type scale, shapes and motion are defined once, with the exact values', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const block = html.slice(html.indexOf('w1-design-tokens:start'), html.indexOf('w1-design-tokens:end'));
  assert.ok(block.length > 2000);
  assert.equal([...block].filter((c) => c.charCodeAt(0) > 127).length, 0);
  for (const m of ['--ease: cubic-bezier(0.2, 0.8, 0.2, 1)', '--dur-list: 500ms', '--dur-push: 320ms', '--dur-sheet: 320ms', '--dur-badge: 240ms', '--dur-nora-ring: 3600ms']) assert.ok(block.includes(m), m);
  for (const [n, px] of [['small', 12], ['body', 14], ['item', 16], ['large', 18], ['title', 24], ['screen', 34], ['screen-web', 40]]) assert.ok(block.includes('--t-' + n + ': ' + px + 'px'), 'size ' + px);
  for (const m of ['--r-card: 22px', '--r-row-card: 16px', '--r-sheet: 28px', '--tap: 44px', '--nav-h: 72px', '--badge-h: 22px', '--sidebar-w: 240px']) assert.ok(block.includes(m), m);
  assert.ok(html.includes('family=Newsreader') && html.includes('family=Inter') && !html.includes('Fraunces'));
  assert.ok(Number((fs.readFileSync(path.join(root, 'sw.js'), 'utf8').match(/sparkly-shell-v(\d+)'/) || [])[1]) >= 352);
});

test('light (Ice) and dark theme tokens are exact, and the old names follow them', { skip }, async () => {
  const { page, ctx, errors } = await openPage({ colorScheme: 'light' });
  await page.evaluate(() => { document.documentElement.setAttribute('data-theme', 'light'); });
  for (const [k, v] of Object.entries(LIGHT)) assert.equal((await tok(page, k)).toUpperCase(), v, 'light ' + k);
  const old = await page.evaluate(() => { const c = document.createElement('div'); document.body.appendChild(c); const r = {}; for (const [n, p] of [['--bg', 'backgroundColor'], ['--panel', 'backgroundColor'], ['--accent', 'backgroundColor'], ['--border', 'backgroundColor'], ['--text-muted', 'color']]) { c.style[p] = 'var(' + n + ')'; r[n] = getComputedStyle(c)[p]; } return r; });
  assert.deepEqual(old, { '--bg': 'rgb(238, 245, 255)', '--panel': 'rgb(250, 252, 255)', '--accent': 'rgb(37, 99, 216)', '--border': 'rgb(211, 227, 247)', '--text-muted': 'rgb(77, 97, 128)' });
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; }' });
  await page.evaluate(() => { document.documentElement.setAttribute('data-theme', 'dark'); });
  for (const [k, v] of Object.entries(DARK)) assert.equal((await tok(page, k)).toUpperCase(), v, 'dark ' + k);
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(15, 17, 21)');
  assert.deepEqual(errors, []); await ctx.close();
});

test('quiet text and every badge text pass 4.5 to 1 on their backgrounds, light and dark', { skip }, async () => {
  const { page, ctx } = await openPage();
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
    const worst = await page.evaluate(() => {
      const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      const rgba = (c) => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = '#000'; cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); return [...cv.getImageData(0, 0, 1, 1).data]; };
      const lum = (c) => { const f = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
      const v = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
      const ratio = (a, b) => { const x = lum(rgba(a)); const y = lum(rgba(b)); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
      const pairs = [['--text-quiet', '--page'], ['--text-quiet', '--card'], ['--text-quiet', '--sidebar'], ['--text', '--page'], ['--text', '--card'], ['--blue-text', '--soft-blue'], ['--button-text', '--button'],
        ['--badge-amber-text', '--badge-amber-bg'], ['--badge-red-text', '--badge-red-bg'], ['--badge-green-text', '--badge-green-bg'], ['--sand-text', '--sand-bg'], ['--badge-blue-text', '--badge-blue-bg']];
      return pairs.map(([a, b]) => [a + ' on ' + b, ratio(v(a), v(b))]).filter((x) => x[1] < 4.5);
    });
    assert.deepEqual(worst, [], theme);
  }
  await ctx.close();
});

test('Follow phone follows the phone setting and changes with it; Light and Dark ignore it', { skip }, async () => {
  const { page, ctx } = await openPage({ colorScheme: 'dark' });
  await page.evaluate(() => { appearanceMode = 'system'; applyTheme(); });
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForFunction(() => document.documentElement.getAttribute('data-theme') === 'light');
  await page.evaluate(() => { appearanceMode = 'dark'; applyTheme(); });
  await page.emulateMedia({ colorScheme: 'dark' }); await page.emulateMedia({ colorScheme: 'light' });
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), 'dark');
  assert.equal(await page.evaluate(() => APPEARANCE_OPTIONS.map((o) => o.label).join('|')), 'Light|Dark|Follow phone');
  assert.equal(await page.evaluate(() => document.querySelector('meta[name="theme-color"]').getAttribute('content')), '#0F1115');
  await ctx.close();
});

test('reduced motion: every animation and transition is off; with normal motion they are not forced off', { skip }, async () => {
  const a = await openPage({ reducedMotion: 'reduce' });
  const r = await a.page.evaluate(() => { const bad = []; for (const el of document.querySelectorAll('*')) { const s = getComputedStyle(el); if ((s.animationName !== 'none' && s.animationDuration !== '0s') || s.transitionDuration.split(',').some((d) => d.trim() !== '0s')) bad.push(el.id || el.className || el.tagName); } return bad.slice(0, 5); });
  assert.deepEqual(r, []); await a.ctx.close();
  const b = await openPage({ reducedMotion: 'no-preference' });
  const any = await b.page.evaluate(() => [...document.querySelectorAll('*')].some((el) => getComputedStyle(el).transitionDuration.split(',').some((d) => d.trim() !== '0s')));
  assert.equal(any, true); await b.ctx.close();
});
