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
  const ctx = await browser.newContext(Object.assign({ viewport: { width: 1280, height: 800 } }, opts || {}));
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

const LIGHT = { '--page': '#EEF5FF', '--sidebar': '#E3EEFC', '--card': '#FAFCFF', '--text': '#12263F', '--quiet': '#4D6180', '--line': '#D3E3F7', '--blue': '#2563D8', '--blue-soft': '#E1ECFC', '--blue-text': '#1D4FB0', '--on-blue': '#FFFFFF', '--nav-selected': '#D3E3F7',
  '--needs-text': '#8A5A12', '--needs-bg': '#FBF1DC', '--needs-border': '#B7791F', '--problem-text': '#99312B', '--problem-bg': '#FBE6E4', '--problem-border': '#C2413A', '--done-text': '#1F6045', '--done-bg': '#E4F1EA', '--done-border': '#2E7D5B', '--sand-text': '#8A5A2B', '--sand-bg': '#FBF1E4', '--sand-border': '#D9A066' };
const DARK = { '--page': '#0F1115', '--sidebar': '#0A0C0F', '--card': '#171A20', '--text': '#D5DAE2', '--quiet': '#9AA3B2', '--line': '#262B35', '--blue': '#7EA9EE', '--blue-soft': '#1C2740', '--blue-text': '#B4CBF0', '--on-blue': '#0B0E14', '--nav-selected': '#1E2430',
  '--needs-text': '#F3C46B', '--needs-bg': '#3A2F14', '--problem-text': '#FF9B94', '--problem-bg': '#4A1F2A', '--done-text': '#7DDBB0', '--done-bg': '#12392F', '--sand-text': '#F0C99A', '--sand-bg': '#2B2218', '--sand-border': '#E3B07A' };

test('the theme tokens, the type scale, shapes and motion are defined once, with the exact values', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const block = html.slice(html.indexOf('w1-design-tokens:start'), html.indexOf('w1-design-tokens:end'));
  assert.ok(block.length > 2000);
  assert.equal([...block].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok(block.includes('--ease: cubic-bezier(.2, .8, .2, 1)') && block.includes('--dur-screen: 320ms') && block.includes('--dur-badge: 240ms') && block.includes('--stagger: 60ms') && block.includes('--dur-ring: 3.6s'));
  for (const n of [12, 14, 16, 18, 24, 34, 40]) assert.ok(block.includes('--fs-' + n + ': ' + n + 'px'), 'size ' + n);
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
      const pairs = [['--quiet', '--page'], ['--quiet', '--card'], ['--quiet', '--sidebar'], ['--text', '--page'], ['--text', '--card'], ['--blue-text', '--blue-soft'], ['--on-blue', '--blue'],
        ['--needs-text', '--needs-bg'], ['--problem-text', '--problem-bg'], ['--done-text', '--done-bg'], ['--sand-text', '--sand-bg']];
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
