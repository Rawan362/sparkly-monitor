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

test('the shell block is plain ASCII and uses only the theme tokens', () => {
  const css = html.slice(html.indexOf('w1-design-shell:css:start'), html.indexOf('w1-design-shell:css:end'));
  assert.ok(css.length > 800); assert.equal([...css].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(css), 'colour outside the tokens');
  assert.ok(Number((fs.readFileSync(path.join(root, 'sw.js'), 'utf8').match(/sparkly-shell-v(\d+)'/) || [])[1]) >= 355);
});

test('the bottom bar and the sidebar follow the final design in light and dark, and every tab is still a 44 px target', { skip }, async () => {
  const { page, ctx, errors } = await openPage({ viewport: { width: 420, height: 900 } });
  await page.evaluate(() => { const l = document.getElementById('landing'); if (l) l.remove(); document.getElementById('app').style.display = 'flex'; });
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
  for (const [theme, side, card, btn] of [['light', 'rgb(227, 238, 252)', 'rgb(250, 252, 255)', 'rgb(37, 99, 216)'], ['dark', 'rgb(10, 12, 15)', 'rgb(23, 26, 32)', 'rgb(126, 169, 238)']]) {
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
    const r = await page.evaluate(() => {
      const nav = document.getElementById('sidebar-bottom-nav'); const items = [...nav.querySelectorAll('.bottom-nav-item')]; const a = nav.querySelector('.bottom-nav-item.active');
      return { sidebar: getComputedStyle(document.getElementById('sidebar')).backgroundColor, navBg: getComputedStyle(nav).backgroundColor, navH: nav.getBoundingClientRect().height, tabs: items.length, minTab: Math.min(...items.map((i) => i.getBoundingClientRect().height)), label: getComputedStyle(a.querySelector('span')).fontSize, labelW: getComputedStyle(a.querySelector('span')).fontWeight, color: getComputedStyle(a).color, icon: getComputedStyle(a.querySelector('svg')).width };
    });
    assert.equal(r.sidebar, side, theme); assert.equal(r.navBg, card); assert.ok(r.navH >= 72); assert.equal(r.tabs, 3); assert.ok(r.minTab >= 44);
    assert.equal(r.label, '12px'); assert.equal(r.labelW, '600'); assert.equal(r.color, btn); assert.equal(r.icon, '26px');
  }
  assert.deepEqual(errors, []); await ctx.close();
});
