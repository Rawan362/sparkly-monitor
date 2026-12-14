// Run with:  node --test tests/design-lists.test.mjs
// Conversations and Orders lists in the final design: only colours, sizes and the badge look change.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let chromium = null;
try { chromium = createRequire(import.meta.url)('playwright').chromium; } catch (e) { try { chromium = createRequire('/opt/node-tools/node_modules/')('playwright').chromium; } catch (e2) { chromium = null; } }
const skip = chromium ? false : 'Playwright is not installed';
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

test('the lists block is ASCII, uses only theme tokens, no physical direction, cache bumped, row markup unchanged', () => {
  const css = html.slice(html.indexOf('w1-design-lists:css:start'), html.indexOf('w1-design-lists:css:end'));
  assert.ok(css.length > 1500); assert.equal([...css].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(css), 'colour outside the tokens');
  assert.ok(!/margin-left|margin-right|padding-left|padding-right|text-align: (left|right)|border-left|border-right/.test(css));
  assert.ok(Number((fs.readFileSync(path.join(root, 'sw.js'), 'utf8').match(/sparkly-shell-v(\d+)'/) || [])[1]) >= 356);
  assert.ok(html.includes('class="order-status-pill order-status-${o.order_status || \'PENDING\'}"'));
});

function makeServer() { return new Promise((resolve) => { const srv = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(fs.readFileSync(file)); }); srv.listen(0, '127.0.0.1', () => resolve(srv)); }); }
let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

test('list rows and all five order badges follow the final tokens in light and dark (test data only)', { skip }, async () => {
  const page = await browser.newPage({ viewport: { width: 420, height: 900 } });
  await page.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h }); return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' }); });
  const errors = []; page.on('pageerror', (e) => errors.push(String(e.message)));
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(700);
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
  await page.evaluate(() => {
    const box = document.createElement('div'); box.id = 'w1-test-box';
    box.innerHTML = '<div class="convo-item"><div class="convo-avatar" style="background:#ff0000">TA</div><div><span class="convo-phone">Test customer</span><span class="convo-preview">Test preview</span><span class="unread-badge"></span></div></div>'
      + ['PENDING', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'RETURN'].map((s) => '<div class="order-card"><div class="order-card-main"><div class="order-card-phone">Test</div></div><div class="order-card-right"><div class="order-card-total">1,000</div><span class="order-status-pill order-status-' + s + '">' + s + '</span></div></div>').join('')
      + '<button class="order-filter-pill active">All</button><button class="order-filter-pill">Other</button>'
      + '<i id="p-soft" style="background:var(--soft-blue)"></i><i id="p-amber" style="background:var(--badge-amber-bg)"></i><i id="p-green" style="background:var(--badge-green-bg)"></i><i id="p-red" style="background:var(--badge-red-bg)"></i><i id="p-btn" style="background:var(--button)"></i>';
    document.body.appendChild(box);
  });
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
    const r = await page.evaluate(() => {
      const cs = (sel, prop) => getComputedStyle(document.querySelector(sel))[prop];
      const pills = [...document.querySelectorAll('.order-status-pill')];
      return { avatarBg: cs('.convo-avatar', 'backgroundColor'), soft: cs('#p-soft', 'backgroundColor'), avatarSize: cs('.convo-avatar', 'width'), title: cs('.convo-phone', 'fontSize') + '/' + cs('.convo-phone', 'fontWeight'), dot: cs('.unread-badge', 'width'),
        pend: cs('.order-status-PENDING', 'backgroundColor'), amber: cs('#p-amber', 'backgroundColor'), deliv: cs('.order-status-DELIVERED', 'backgroundColor'), green: cs('#p-green', 'backgroundColor'), red: cs('.order-status-RETURN', 'backgroundColor'), redT: cs('#p-red', 'backgroundColor'),
        pillH: pills.map((p) => Math.round(p.getBoundingClientRect().height)), pillSize: cs('.order-status-pill', 'fontSize'), pillRadius: cs('.order-status-pill', 'borderTopLeftRadius'), pillBorder: pills.every((p) => getComputedStyle(p).borderTopWidth === '1px'),
        chipActive: cs('#w1-test-box .order-filter-pill.active', 'backgroundColor'), btn: cs('#p-btn', 'backgroundColor'), chipH: Math.round(document.querySelector('#w1-test-box .order-filter-pill').getBoundingClientRect().height), rowH: document.querySelector('#w1-test-box .order-card').getBoundingClientRect().height };
    });
    assert.equal(r.avatarBg, r.soft, theme); assert.equal(r.avatarSize, '44px'); assert.equal(r.title, '16px/600'); assert.equal(r.dot, '10px');
    assert.equal(r.pend, r.amber); assert.equal(r.deliv, r.green); assert.equal(r.red, r.redT);
    assert.deepEqual(r.pillH, [22, 22, 22, 22, 22]); assert.equal(r.pillSize, '12px'); assert.equal(r.pillRadius, '999px'); assert.equal(r.pillBorder, true);
    assert.equal(r.chipActive, r.btn); assert.equal(r.chipH, 36); assert.ok(r.rowH >= 44);
  }
  assert.deepEqual(errors, []); await page.close();
});
