// Run with:  node --test tests/public-pages.test.mjs
// The public pages Meta App Review needs: privacy, terms of service and data deletion instructions (all load without a login, no script), the 1024 icon,
// and the old icons unchanged. Static checks plus a real page load with an empty browser (no login, no storage).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let chromium = null;
try { chromium = createRequire(import.meta.url)('playwright').chromium; } catch (e) {
  try { chromium = createRequire('/opt/node-tools/node_modules/')('playwright').chromium; } catch (e2) { chromium = null; }
}
const skip = chromium ? false : 'Playwright is not installed';
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const PAGES = ['privacy.html', 'terms.html', 'data-deletion.html'];
const USE = 'Sparkly AI helps small online sellers answer customers on WhatsApp. Sellers can also connect their own Meta ad account to see how their ads perform and, if they choose, to create and manage paused ads from a chat, always with a preview and their own confirmation. The app only reads and changes the ad account and Page the seller connects, and only for that seller.';

test('this file and the three pages are ASCII only (symbols are written as entities), the pages have no script and no login code', () => {
  assert.ok(read('tests/public-pages.test.mjs').split('').every((c) => c.charCodeAt(0) < 128));
  for (const p of PAGES) {
    const h = read(p);
    assert.ok(h.split('').every((c) => c.charCodeAt(0) < 128), p + ' is ASCII');
    assert.equal(/<script|onclick=|sparkly_auth_token|localStorage/i.test(h), false, p + ' has no script');
    assert.ok(/<title>[^<]+Sparkly AI<\/title>/.test(h) && /<h1>/.test(h), p + ' has a title and a heading');
  }
});

test('privacy: the ads and Facebook login section is there, Telegram is gone, the deletion wording matches the Settings row, and the business use description is the approved draft', () => {
  const h = read('privacy.html'); const app = read('index.html');
  assert.ok(/Facebook login and Meta ads data/.test(h));
  for (const w of ['Connect Facebook', 'Manage', 'Confirm', 'Disconnect', 'Business Integrations', 'encrypted']) assert.ok(h.includes(w), w);
  assert.equal(/telegram/i.test(h), false, 'no Telegram');
  assert.equal(/Delete my account/.test(h), false, 'the old wording is gone');
  assert.ok(h.includes('Delete my business data'));
  assert.ok(app.includes('<span id="settings-label-delete">Delete my business data</span>'), 'the Settings row says the same words');
  assert.ok(h.includes(USE) && read('terms.html').includes(USE), 'the approved business use description is used word for word');
  assert.ok(h.includes('href="data-deletion.html"') && h.includes('href="terms.html"'));
});

test('data deletion instructions follow the real Delete my business screen, and terms cover the ads manager', () => {
  const d = read('data-deletion.html'); const app = read('index.html');
  for (const w of ['Delete my business data', 'Start deletion request', 'Download my data', 'Cancel the request', 'Delete now', 'Undo the deletion', 'Disconnect']) { assert.ok(d.includes(w), w); assert.ok(app.includes(w) || w === 'Delete my business data', w + ' is a real button word'); }
  assert.ok(/monitor\.sparklly\.site/.test(d) && /rawanduski135@gmail\.com/.test(d));
  const t = read('terms.html');
  for (const w of ['Ads manager', 'Confirm', 'Acceptable use', 'Your account', 'privacy.html', 'data-deletion.html']) assert.ok(t.includes(w), w);
});

test('icons: a 1024 x 1024 icon is added and the 192, 512, maskable and apple icons are byte for byte unchanged', () => {
  const dims = (f) => { const b = fs.readFileSync(path.join(root, f)); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
  assert.deepEqual(dims('icons/icon-1024.png'), [1024, 1024]);
  assert.deepEqual(dims('icons/icon-192.png'), [192, 192]); assert.deepEqual(dims('icons/icon-512.png'), [512, 512]);
  const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(path.join(root, f))).digest('hex');
  assert.equal(sha('icons/icon-192.png'), 'd1269cd5e77ac8c894c987d252ee8f855a9a74b07708ef1c363e419534487910');
  assert.equal(sha('icons/icon-512.png'), '6d4442e13580b55a0b0216c65a4046852e1729d3558507edae2ebd16746429e5');
  assert.equal(sha('icons/icon-512-maskable.png'), '6fabd4cb863d21e78a8041dc5c6a2e892dd2cf23a720b4daf677ea6db8001058');
  assert.equal(sha('icons/apple-touch-icon.png'), 'cd0f836256ee9bc1cf05fde2889eb9865c13f452e11f77fb0f1fe4a441318756');
});

function makeServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0];
      const file = path.join(root, f);
      if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : f.endsWith('.png') ? 'image/png' : 'application/octet-stream' });
      res.end(fs.readFileSync(file));
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}
test('a visitor with no login and no storage can open each page, read its heading, follow the links between them and see no sideways scroll at 360 and 1280 px', { skip }, async () => {
  const server = await makeServer(); const base = 'http://127.0.0.1:' + server.address().port; const browser = await chromium.launch();
  try {
    for (const size of [{ width: 360, height: 800 }, { width: 1280, height: 800 }]) {
      const page = await browser.newPage({ serviceWorkers: 'block', viewport: size });
      const bad = []; page.on('pageerror', (e) => bad.push(String(e))); page.on('response', (r) => { if (r.status() >= 400) bad.push(r.status() + ' ' + r.url()); });
      for (const [p, h1] of [['privacy.html', 'Privacy Policy'], ['terms.html', 'Terms of Service'], ['data-deletion.html', 'Data deletion instructions']]) {
        const r = await page.goto(base + '/' + p); assert.equal(r.status(), 200, p);
        assert.equal(await page.$eval('h1', (e) => e.textContent), h1);
        assert.ok((await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)), p + ' no sideways scroll at ' + size.width);
        const links = await page.$$eval('a[href$=".html"]', (a) => a.map((x) => x.getAttribute('href')));
        for (const l of links) { const rr = await page.request.get(base + '/' + l); assert.equal(rr.status(), 200, p + ' links to ' + l); }
      }
      assert.deepEqual(bad, []); await page.close();
    }
  } finally { await browser.close(); server.close(); }
});
