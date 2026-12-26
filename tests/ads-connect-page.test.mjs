// Run with:  node --test tests/ads-connect-page.test.mjs
// The hidden page ads-connect.html (the return address of the Facebook login for the Connect door, port 5110). Doors are faked; counts only, no real data.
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
const page_html = fs.readFileSync(path.join(root, 'ads-connect.html'), 'utf8');

test('the page is plain ASCII, has no innerHTML, no key or secret, and is not linked from the app, the service worker shell or the manifest', () => {
  assert.equal([...page_html].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok(!/innerHTML|document\.write|eval\(/.test(page_html));
  assert.ok(!/service_role|client_secret|app_secret|META_APP_SECRET/i.test(page_html));
  assert.ok(!/EAA[A-Za-z0-9]{20}/.test(page_html));
  assert.ok(/Content-Security-Policy/.test(page_html));
  assert.ok(/name="robots" content="noindex/.test(page_html));
  for (const f of ['index.html', 'sw.js', 'manifest.json']) assert.ok(!/ads-connect\.html/.test(fs.readFileSync(path.join(root, f), 'utf8')), f);
  assert.ok(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('').every((c) => c.charCodeAt(0) < 128));
});

function makeServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const f = req.url.split('?')[0];
      const file = path.join(root, f);
      if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': 'text/html' }); res.end(fs.readFileSync(file));
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}
let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const goodToken = () => 'h.' + b64({ exp: Math.floor(Date.now() / 1000) + 3600 }) + '.s';
const ACCOUNTS = { ok: true, accounts: [{ id: '111', name: 'Shop One', currency: 'USD' }, { id: '222', name: 'Shop Two', currency: 'EUR' }], selected: null };

async function open(door, query, opts) {
  const o = opts || {}; const calls = []; const fb = []; const renewals = [];
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: o.size || { width: 420, height: 900 } });
  page.on('dialog', (d) => d.accept());
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (/\/webhook\/seller-ads-connect$/.test(u)) {
      const body = JSON.parse(route.request().postData() || '{}'); calls.push(body);
      const a = door(body);
      if (a.abort) return route.abort('connectionrefused');
      return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json || {}) });
    }
    if (/\/auth\/v1\/token/.test(u)) { renewals.push(1); return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: JSON.stringify({ access_token: goodToken(), refresh_token: 'r2' }) }); }
    if (/facebook\.com/.test(u)) { fb.push(u); return route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>facebook</body></html>' }); }
    return route.fulfill({ status: 200, body: '' });
  });
  await page.addInitScript(([tok, theme, rt]) => { try { if (tok) localStorage.setItem('sparkly_auth_token', tok); if (rt) localStorage.setItem('sparkly_refresh_token', rt); if (theme) localStorage.setItem('sparkly_theme', theme); } catch (e) { /* none */ } }, [o.token === undefined ? goodToken() : o.token, o.theme || null, o.refresh || null]);
  await page.goto(base + '/ads-connect.html' + (query || ''));
  return { page, calls, fb, renewals };
}
const acts = (calls, a) => calls.filter((c) => c.action === a);
const cardText = (page) => page.$eval('#card', (e) => e.textContent);
const waitCard = (page, re) => page.waitForFunction((s) => new RegExp(s).test(document.getElementById('card').textContent), re.source);

const NOT_CONN = { ok: true, state: 'not_connected', access: 'allowed', canConnect: true, connected: false };
const CONN = { ok: true, state: 'connected', access: 'allowed', connected: true, mode: 'read_only' };

test('not connected: the button starts a read-only login and goes to Facebook\'s own page; no token or password is shown', { skip }, async () => {
  const { page, calls, fb } = await open((b) => ({ json: b.action === 'status' ? NOT_CONN : b.action === 'start' ? { ok: true, url: 'https://www.facebook.com/dialog/oauth?x=1', mode: 'read_only', scopes: ['ads_read'] } : { ok: false, code: 'unknown', message: 'x' } }));
  await waitCard(page, /Connect Facebook \(read-only\)/);
  await page.click('button.main');
  await page.waitForFunction(() => location.hostname.indexOf('facebook.com') >= 0);
  assert.equal(acts(calls, 'start').length, 1); assert.equal(acts(calls, 'start')[0].mode, 'read_only');
  assert.ok(fb.length >= 1);
  await page.close();
});

test('a start answer that is not a Facebook address is refused and nothing is opened', { skip }, async () => {
  const { page } = await open((b) => ({ json: b.action === 'status' ? NOT_CONN : { ok: true, url: 'https://evil.example/login', mode: 'read_only' } }));
  await waitCard(page, /Connect Facebook/); await page.click('button.main');
  await page.waitForFunction(() => /not valid/.test(document.getElementById('msg').textContent));
  assert.ok(page.url().startsWith(base));
  await page.close();
});

test('coming back from Facebook: code and state are sent once and removed from the address; the ad accounts are listed; picking one is sent; the token is never on the page', { skip }, async () => {
  let selected = null;
  const door = (b) => ({ json: b.action === 'callback' ? { ok: true, connected: true, mode: 'read_only', downgraded: false } : b.action === 'accounts' ? Object.assign({}, ACCOUNTS, { selected }) : b.action === 'select_account' ? (selected = b.adAccountId, { ok: true, adAccountId: b.adAccountId }) : CONN });
  const { page, calls } = await open(door, '?code=abc123&state=st.sig');
  await waitCard(page, /Choose the ad account/);
  assert.equal(page.url().includes('code='), false); assert.equal(page.url().includes('state='), false);
  assert.equal(acts(calls, 'callback').length, 1);
  assert.deepEqual([acts(calls, 'callback')[0].code, acts(calls, 'callback')[0].state], ['abc123', 'st.sig']);
  assert.match(await cardText(page), /Shop One - ID 111 - USD/); assert.match(await cardText(page), /Connected/); assert.match(await cardText(page), /Read-only/);
  assert.match(await cardText(page), /Shop Two - ID 222 - EUR/);
  const tok = await page.evaluate(() => localStorage.getItem('sparkly_auth_token'));
  assert.equal((await page.content()).includes(tok), false);
  await page.click('.acct >> nth=1');
  await page.waitForFunction(() => /Ad account chosen/.test(document.getElementById('msg').textContent));
  assert.equal(acts(calls, 'select_account')[0].adAccountId, '222');
  assert.equal(await page.$eval('.acct >> nth=1', (e) => e.getAttribute('aria-pressed')), 'true');
  await page.reload(); await page.waitForTimeout(300);
  assert.equal(acts(calls, 'callback').length, 1);
  await page.close();
});

test('Disconnect asks once, sends disconnect, and goes back to the Connect button', { skip }, async () => {
  const { page, calls } = await open((b) => ({ json: b.action === 'accounts' ? ACCOUNTS : b.action === 'disconnect' ? { ok: true, connected: false, metaRevoked: true } : CONN }));
  await waitCard(page, /Disconnect/);
  await page.click('text=Disconnect');
  await waitCard(page, /Connect Facebook \(read-only\)/);
  assert.equal(acts(calls, 'disconnect').length, 1);
  assert.match(await page.$eval('#msg', (e) => e.textContent), /Disconnected/);
  await page.close();
});

test('waiting for approval, declined at Facebook, a refused return, a lost connection and a signed-out visitor are each shown calmly and never resent', { skip }, async () => {
  let r = await open((b) => ({ json: { ok: true, state: 'waiting_for_approval', canConnect: false, message: 'Waiting for approval.' } }));
  await waitCard(r.page, /Waiting for approval/); assert.equal(await r.page.$('button.main'), null); await r.page.close();
  r = await open((b) => ({ json: b.action === 'callback' ? { ok: true, connected: false, state: 'declined', message: 'The connection was not completed.' } : NOT_CONN }), '?state=s&error=access_denied');
  await r.page.waitForFunction(() => /not completed/.test(document.getElementById('msg').textContent));
  assert.ok(await r.page.$('button.main')); assert.equal(acts(r.calls, 'callback')[0].error, 'denied'); assert.equal(acts(r.calls, 'callback').length, 1); await r.page.close();
  r = await open((b) => ({ json: b.action === 'callback' ? { ok: false, code: 'badState', message: 'This connection link is not valid or has expired. Start again.' } : NOT_CONN }), '?code=c&state=s');
  await r.page.waitForFunction(() => /not valid or has expired/.test(document.getElementById('msg').textContent)); assert.equal(acts(r.calls, 'callback').length, 1); await r.page.close();
  r = await open((b) => (b.action === 'status' ? NOT_CONN : { abort: true }));
  await waitCard(r.page, /Connect Facebook/); await r.page.click('button.main');
  await r.page.waitForFunction(() => /No answer/.test(document.getElementById('msg').textContent)); assert.equal(acts(r.calls, 'start').length, 1); await r.page.close();
  r = await open(() => ({ json: NOT_CONN }), '', { token: '' });
  await waitCard(r.page, /sign-in has ended/); assert.equal(r.calls.length, 0); await r.page.close();
});

for (const theme of ['light', 'dark']) {
  for (const size of [{ width: 360, height: 800 }, { width: 1280, height: 900 }]) {
    test('layout (' + theme + ', ' + size.width + 'px): text and border contrast, buttons at least 44 px, no sideways scroll', { skip }, async () => {
      const door = (b) => ({ json: b.action === 'accounts' ? Object.assign({}, ACCOUNTS, { selected: '111' }) : CONN });
      const { page } = await open(door, '', { size, theme });
      await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
      await waitCard(page, /Choose the ad account/);
      await page.evaluate(() => { document.getElementById('msg').textContent = 'Something to read.'; document.getElementById('msg').className = 'bad'; });
      const r = await page.evaluate(() => {
        const cv = document.createElement('canvas'); cv.width = 1; cv.height = 1; const cx = cv.getContext('2d', { willReadFrequently: true });
        const rgba = (css) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = css; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3]]; };
        const bgOf = (el) => { for (let n = el; n; n = n.parentElement) { const c = rgba(getComputedStyle(n).backgroundColor); if (c[3] === 255) return c; } return rgba('#fff'); };
        const lum = (c) => { const f = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
        const ratio = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
        const txt = (sel) => { const e = document.querySelector(sel); return ratio(rgba(getComputedStyle(e).color), bgOf(e)); };
        const out = { sub: txt('.sub'), good: txt('.good'), tag: txt('.tag'), msg: txt('#msg'), h2: txt('h2'), acct: txt('.acct') };
        const a = document.querySelector('.acct'); out.edge = ratio(rgba(getComputedStyle(a).borderTopColor), bgOf(a.parentElement));
        out.heights = Array.from(document.querySelectorAll('button')).map((b) => b.getBoundingClientRect().height);
        out.scroll = document.documentElement.scrollWidth <= window.innerWidth + 1;
        return out;
      });
      for (const k of ['sub', 'good', 'tag', 'msg', 'h2', 'acct']) assert.ok(r[k] >= 4.5, k + ' ' + JSON.stringify(r));
      assert.ok(r.edge >= 3 && r.heights.every((h) => h >= 44) && r.scroll, JSON.stringify(r));
      await page.close();
    });
  }
}

test('an old saved login is renewed once the way the app does it, then used; with nothing saved the page asks the visitor to sign in and sends nothing', { skip }, async () => {
  const old = 'h.' + b64({ exp: Math.floor(Date.now() / 1000) - 10 }) + '.s';
  const r = await open(() => ({ json: NOT_CONN }), '', { token: old, refresh: 'r1' });
  await waitCard(r.page, /Connect Facebook \(read-only\)/);
  assert.equal(r.renewals.length, 1); assert.equal(r.calls.length, 1);
  await r.page.close();
});

test('Standing rule: the page has a close cross in the top corner and a Done button; after "Ad account chosen." both stay visible and both lead back to Settings > Ads manager', { skip }, async () => {
  let selected = null;
  const door = (b) => ({ json: b.action === 'callback' ? { ok: true, connected: true, mode: 'read_only', downgraded: false } : b.action === 'accounts' ? Object.assign({}, ACCOUNTS, { selected }) : b.action === 'select_account' ? { ok: true, adAccountId: b.adAccountId } : b.action === 'status' ? CONN : { ok: false } });
  for (const size of [{ width: 360, height: 700 }, { width: 1280, height: 800 }]) {
    const { page } = await open(door, '', { size });
    await waitCard(page, /Choose the ad account/);
    await page.click('.acct >> nth=1');
    await page.waitForFunction(() => /Ad account chosen/.test(document.getElementById('msg').textContent));
    const r = await page.evaluate(() => {
      const box = (e) => { const b = e.getBoundingClientRect(); return { top: b.top, left: b.left, right: b.right, bottom: b.bottom, w: b.width, h: b.height }; };
      const x = document.querySelector('[data-w1-close]'); const d = document.querySelector('[data-w1-done]');
      return { x: box(x), d: box(d), xHref: x.getAttribute('href'), dHref: d.getAttribute('href'), dText: d.textContent, xLabel: x.getAttribute('aria-label'), vw: window.innerWidth, vh: window.innerHeight, doc: document.documentElement.scrollWidth - window.innerWidth };
    });
    assert.equal(r.xHref, '/#ads-manager'); assert.equal(r.dHref, '/#ads-manager');
    assert.equal(r.dText, 'Done'); assert.equal(r.xLabel, 'Close');
    assert.ok(r.x.w >= 44 && r.x.h >= 44 && r.x.top < 20 && (r.x.right > r.vw - 20 || r.x.left < 20), 'the cross is in the top corner: ' + JSON.stringify(r.x));
    assert.ok(r.d.w >= 44 && r.d.h >= 44 && r.d.bottom <= r.vh && r.d.top >= 0, 'Done is on screen');
    assert.ok(r.doc <= 0, 'no sideways scroll');
    await page.close();
  }
});
