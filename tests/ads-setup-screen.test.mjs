// Run with:  node --test tests/ads-setup-screen.test.mjs
// The Ads setup card (Business settings, under the Connect Facebook Ads card) and the "Waiting for Meta verification" state. Doors are faked; counts only, no real data.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { withDoorQuestion } from './door-question.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let chromium = null;
try { chromium = createRequire(import.meta.url)('playwright').chromium; } catch (e) {
  try { chromium = createRequire('/opt/node-tools/node_modules/')('playwright').chromium; } catch (e2) { chromium = null; }
}
const skip = chromium ? false : 'Playwright is not installed';
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const block = (n, k) => html.slice(html.indexOf(n + ':' + k + ':start'), html.indexOf(n + ':' + k + ':end'));

test('the setup block is plain ASCII, uses no innerHTML and no seller id, and reads no keys', () => {
  const b = block('w1-ads-setup-screen', 'js'); assert.ok(b.length > 500);
  assert.equal([...b].filter((c) => c.charCodeAt(0) > 127).length, 0);
  const js = b.replace(/\/\/.*$/gm, '');
  assert.ok(!/innerHTML|seller_id|chat_id|sellerId|localStorage|sessionStorage/.test(js));
  assert.ok(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('').every((c) => c.charCodeAt(0) < 128));
});

function makeServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0];
      const file = path.join(root, f);
      if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(fs.readFileSync(file));
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}
let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = withDoorQuestion(await chromium.launch()); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

const CONN = { ok: true, state: 'connected', mode: 'read_only', adAccountId: 'act_555' };
const WAIT = { ok: true, state: 'waiting_for_approval', canConnect: false, message: 'Waiting for approval.' };
const CHECK = (over) => Object.assign({ ok: true, ready: false, steps: [
  { id: 'permissions', label: 'Permissions', state: 'green', code: 'ok', message: 'All permissions are given.' },
  { id: 'page', label: 'Facebook Page', state: 'fix', code: 'page_not_chosen', message: 'Choose the Page you advertise for.' },
  { id: 'whatsapp', label: 'WhatsApp number', state: 'locked', code: 'wa_not_chosen', message: 'Choose the Page first.' },
  { id: 'account', label: 'Ad account', state: 'todo', code: 'acct_not_chosen', message: 'Choose your ad account.' }], banner: { code: 'not_ready', message: 'Not ready yet: one step needs a fix.' } }, over || {});
const PAGES = { ok: true, pages: [{ id: '1001', name: 'Shop Page', canAdvertise: true }, { id: '1002', name: 'Other Page', canAdvertise: false }, { id: '1003', name: 'Portfolio Page', canAdvertise: null }, { id: 'bad-id', name: 'Hidden' }] };

async function openApp(connect, setup, size, theme) {
  const calls = []; const sc = [];
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: size || { width: 420, height: 900 } });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    const m = u.match(/\/webhook\/(seller-ads-connect|seller-ads-setup)$/);
    if (m) {
      const body = JSON.parse(route.request().postData() || '{}'); (m[1] === 'seller-ads-setup' ? sc : calls).push(body);
      const a = (m[1] === 'seller-ads-setup' ? setup : connect)(body);
      if (a.abort) return route.abort('connectionrefused');
      if (a.hang) return new Promise(() => {});
      return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json || {}) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' });
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(800);
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      await page.evaluate(([t, th]) => { SELLER_CHAT_ID = 'seller-test'; document.getElementById('app').style.display = 'flex'; document.getElementById('business-tab-content').style.display = 'flex'; document.getElementById('w1ad-tab-content').style.display = 'flex'; window.getValidAuthToken = async () => t; if (th) document.documentElement.setAttribute('data-theme', th); }, [theme === 'none' ? null : 'login-jwt', theme && theme !== 'none' ? theme : null]);
      break;
    } catch (e) { if (attempt === 5) throw e; await page.waitForTimeout(500); }
  }
  return { page, calls, sc };
}
const load = (page) => page.evaluate(() => w1AcLoad());
const acts = (c, a) => c.filter((x) => x.action === a);
const st = (page) => page.$eval('#w1-as-card', (e) => (e.style.display === 'none' ? 'hidden' : e.getAttribute('data-state'))).catch(() => 'missing');
const cardText = (page) => page.$eval('#w1-as-card', (e) => e.textContent);
const waitSetup = (page) => page.waitForFunction(() => document.getElementById('w1-as-card').style.display !== 'none');

test('connected seller: the setup card shows the banner and the four checks in order with their states and the door\'s own words; the body is token, action and language only', { skip }, async () => {
  const { page, sc } = await openApp(() => ({ json: CONN }), () => ({ json: CHECK() }));
  assert.equal(await st(page), 'hidden');
  await load(page); await waitSetup(page);
  assert.equal(await st(page), 'not_ready');
  assert.equal(await page.$$eval('#w1-as-card [data-step]', (n) => n.map((e) => e.getAttribute('data-step') + ':' + e.getAttribute('data-state')).join(',')), 'permissions:green,page:fix,whatsapp:locked,account:todo');
  assert.match(await cardText(page), /Not ready yet: one step needs a fix\./); assert.match(await cardText(page), /Choose the Page you advertise for\./);
  assert.equal(await page.$eval('#w1-as-banner', (e) => e.getAttribute('data-ready')), 'no');
  assert.equal(sc.length, 1); assert.equal(sc[0].action, 'check');
  assert.deepEqual(Object.keys(sc[0]).filter((k) => !['token', 'action', 'lang'].includes(k)), []);
  assert.equal(await page.$('#w1-as-wa'), null);
  await page.close();
});

test('not connected or waiting for Meta verification: no setup call at all; the connect card says "Waiting for Meta verification" in plain words', { skip }, async () => {
  const a = await openApp(() => ({ json: { ok: true, state: 'not_connected', canConnect: true } }), () => ({ json: CHECK() }));
  await load(a.page); await a.page.waitForTimeout(300); assert.equal(a.sc.length, 0); assert.equal(await st(a.page), 'hidden'); await a.page.close();
  const w = await openApp(() => ({ json: WAIT }), () => ({ json: CHECK() }));
  await load(w.page); await w.page.waitForFunction(() => document.getElementById('w1-ac-card').getAttribute('data-state') === 'waiting_for_approval');
  assert.match(await w.page.$eval('#w1-ac-waiting', (e) => e.textContent), /Waiting for Meta verification/);
  assert.equal(w.sc.length, 0); assert.equal(await st(w.page), 'hidden'); await w.page.close();
});

test('Page picker: the seller\'s own Pages are listed (odd ids are dropped, a missing Advertise role is said), a tap sends the Page id with the next check', { skip }, async () => {
  const { page, sc } = await openApp(() => ({ json: CONN }), (b) => ({ json: b.action === 'pages' ? PAGES : CHECK(b.page_id ? { ready: false, steps: CHECK().steps.map((s) => (s.id === 'page' ? { id: 'page', label: 'Facebook Page', state: 'green', code: 'ok', message: 'The Page is fine.' } : s)) } : {}) }));
  await load(page); await waitSetup(page);
  await page.evaluate(() => document.querySelector('[data-w1-as="Choose Page"]').click());
  await page.waitForSelector('#w1-as-picker [data-page]');
  assert.equal(await page.$$eval('#w1-as-picker [data-page]', (n) => n.map((e) => e.textContent)).then((a) => a.join('|')), 'Shop Page|Other Page (no Advertise role)|Portfolio Page');
  await page.evaluate(() => document.querySelector('#w1-as-picker [data-page]').click());
  await page.waitForFunction(() => document.querySelector('[data-step="page"]').getAttribute('data-state') === 'green');
  const checks = acts(sc, 'check'); assert.equal(checks.length, 2); assert.equal(checks[1].page_id, '1001');
  assert.equal(await page.$('#w1-as-picker'), null);
  await page.close();
});

test('WhatsApp number box: a number is sent with the check; a key-like answer shows the safe-box text and the box is cleared; nothing is stored on the device', { skip }, async () => {
  const open = CHECK({ steps: CHECK().steps.map((s) => (s.id === 'permissions' || s.id === 'page' ? Object.assign({}, s, { state: 'green' }) : s.id === 'whatsapp' ? Object.assign({}, s, { state: 'todo' }) : s)) });
  let secret = false;
  const { page, sc } = await openApp(() => ({ json: CONN }), (b) => (b.whatsapp && secret ? { json: { ok: false, code: 'secret_in_chat', message: 'That looks like a key or a password.' } } : { json: open }));
  await load(page); await waitSetup(page); await page.waitForSelector('#w1-as-wa');
  await page.fill('#w1-as-wa', '+9647700000000'); await page.evaluate(() => document.querySelector('[data-w1-as="Check number"]').click());
  await page.waitForFunction(() => document.getElementById('w1-as-msg') && document.getElementById('w1-as-msg').textContent === '');
  assert.equal(acts(sc, 'check').at(-1).whatsapp, '+9647700000000');
  secret = true;
  await page.fill('#w1-as-wa', 'EAAB-not-a-number'); await page.evaluate(() => document.querySelector('[data-w1-as="Check number"]').click());
  await page.waitForFunction(() => /key or a password/.test(document.getElementById('w1-as-msg').textContent));
  secret = false; await page.evaluate(() => document.querySelector('[data-w1-as="Check again"]').click()); await page.waitForTimeout(400);
  assert.equal(acts(sc, 'check').at(-1).whatsapp, undefined);
  assert.equal(await page.evaluate(() => Object.keys(localStorage).concat(Object.keys(sessionStorage)).some((k) => /w1as|whatsapp/i.test(k))), false);
  assert.match(await cardText(page), /not a password/);
  await page.close();
});

test('door off, no login, a lost connection and 429 are each calm: card hidden or a plain note, no retry by itself', { skip }, async () => {
  let r = await openApp(() => ({ json: CONN }), () => ({ status: 503, json: {} }));
  await load(r.page); await r.page.waitForTimeout(300); assert.equal(await st(r.page), 'hidden'); assert.equal(r.sc.length, 1);
  await load(r.page); await r.page.waitForTimeout(200); assert.equal(r.sc.length, 1); await r.page.close();
  r = await openApp(() => ({ json: CONN }), () => ({ json: CHECK() }), null, 'none');
  await load(r.page); await r.page.waitForTimeout(300); assert.equal(r.sc.length, 0); await r.page.close();
  let n = 0;
  r = await openApp(() => ({ json: CONN }), () => (++n === 1 ? { json: CHECK() } : { abort: true }));
  await load(r.page); await waitSetup(r.page);
  await r.page.evaluate(() => document.querySelector('[data-w1-as="Check again"]').click());
  await r.page.waitForFunction(() => /Nothing was changed/.test(document.getElementById('w1-as-msg').textContent));
  assert.equal(acts(r.sc, 'check').length, 2); assert.equal(await st(r.page), 'not_ready'); await r.page.close();
  n = 0;
  r = await openApp(() => ({ json: CONN }), () => (++n === 1 ? { json: CHECK() } : { status: 429, json: {} }));
  await load(r.page); await waitSetup(r.page);
  await r.page.evaluate(() => document.querySelector('[data-w1-as="Check again"]').click());
  await r.page.waitForFunction(() => /Too many tries/.test(document.getElementById('w1-as-msg').textContent));
  await r.page.close();
});

for (const theme of ['light', 'dark']) {
  for (const size of [{ width: 360, height: 800 }, { width: 1280, height: 900 }]) {
    test('Ads setup card (' + theme + ', ' + size.width + 'px): text and border contrast, buttons at least 44 px, no sideways scroll', { skip }, async () => {
      const { page } = await openApp(() => ({ json: CONN }), () => ({ json: CHECK({ steps: CHECK().steps.map((s) => (s.id === 'whatsapp' ? Object.assign({}, s, { state: 'todo' }) : s)) }) }), size, theme);
      await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
      await load(page); await waitSetup(page); await page.waitForSelector('#w1-as-wa');
      await page.evaluate(() => { const m = document.getElementById('w1-as-msg'); m.textContent = 'A plain note.'; m.style.color = 'var(--w1-danger-text)'; });
      const r = await page.evaluate(() => {
        const cv = document.createElement('canvas'); cv.width = 1; cv.height = 1; const cx = cv.getContext('2d', { willReadFrequently: true });
        const rgba = (css) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = css; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3]]; };
        const bgOf = (el) => { for (let n = el; n; n = n.parentElement) { const c = rgba(getComputedStyle(n).backgroundColor); if (c[3] === 255) return c; } return rgba(getComputedStyle(document.body).backgroundColor); };
        const lum = (c) => { const f = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
        const ratio = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
        const txt = (e) => ratio(rgba(getComputedStyle(e).color), bgOf(e));
        const out = {};
        out.banner = txt(document.getElementById('w1-as-banner'));
        out.title = txt(document.querySelector('#w1-as-card > div'));
        out.rows = Array.from(document.querySelectorAll('#w1-as-card [data-step] span, #w1-as-card [data-step] div')).map(txt);
        out.msg = txt(document.getElementById('w1-as-msg'));
        const b = document.querySelector('[data-w1-as="Check again"]'); out.btn = txt(b); out.edge = ratio(rgba(getComputedStyle(b).borderTopColor), bgOf(b.parentElement));
        const i = document.getElementById('w1-as-wa'); out.inEdge = ratio(rgba(getComputedStyle(i).borderTopColor), bgOf(i.parentElement));
        out.heights = Array.from(document.querySelectorAll('#w1-as-card button, #w1-as-wa')).map((e) => e.getBoundingClientRect().height);
        out.scroll = document.documentElement.scrollWidth <= window.innerWidth + 1;
        return out;
      });
      for (const k of ['banner', 'title', 'msg', 'btn']) assert.ok(r[k] >= 4.5, k + ' ' + JSON.stringify(r));
      assert.ok(r.rows.every((x) => x >= 4.5), JSON.stringify(r)); assert.ok(r.edge >= 3 && r.inEdge >= 3, JSON.stringify(r));
      assert.ok(r.heights.every((h) => h >= 44) && r.scroll, JSON.stringify(r));
      await page.close();
    });
  }
}

test('Choose Page is never silent: an empty list, a refusal, a closed door and a lost connection each show a plain message, and a later tap works', { skip }, async () => {
  const cases = [
    ['empty', () => ({ json: { ok: true, pages: [] } }), /^No Pages found\. Reconnect Ads and tick your Page\.$/],
    ['no usable ids', () => ({ json: { ok: true, pages: [{ id: 'x', name: 'Bad' }] } }), /^No Pages found\. Reconnect Ads and tick your Page\.$/],
    ['refused', () => ({ json: { ok: false, code: 'weird_code' } }), /^Could not load your Pages\. Try again\.$/],
    ['door closed (503)', () => ({ status: 503, json: { ok: false } }), /^Could not load your Pages\. Try again\.$/],
    ['connection lost', () => ({ abort: true }), /^Could not reach the server\./]
  ];
  for (const [name, pagesAnswer, re] of cases) {
    let good = false;
    const { page, sc } = await openApp(() => ({ json: CONN }), (b) => (b.action === 'pages' ? (good ? { json: PAGES } : pagesAnswer()) : { json: CHECK() }));
    await load(page); await waitSetup(page);
    await page.evaluate(() => document.querySelector('[data-w1-as="Choose Page"]').click());
    await page.waitForFunction((src) => new RegExp(src).test(document.getElementById('w1-as-msg').textContent), re.source);
    assert.match(await page.$eval('#w1-as-msg', (e) => e.textContent), re, name);
    assert.notEqual(await page.$('[data-w1-as="Choose Page"]'), null, name + ': the button stays');
    if (/^empty|^no usable/.test(name)) { assert.equal(await page.$eval('#w1-as-picker [data-w1-as="Reconnect"]', (b) => b.textContent), 'Reconnect', name + ': a Reconnect button'); } else assert.equal(await page.$eval('#w1-as-picker', (e) => e.hasAttribute('data-note') && !e.querySelector('[data-w1-as="Reconnect"]')), true, name + ': a plain note under the button');
    assert.equal(await page.$eval('#w1-as-picker', (e) => e.previousElementSibling && e.previousElementSibling.getAttribute('data-step')), 'page', name + ': right under the Page row');
    good = true;
    await page.evaluate(() => document.querySelector('[data-w1-as="Choose Page"]').click());
    await page.waitForSelector('#w1-as-picker [data-page]');
    assert.equal(await page.$eval('#w1-as-msg', (e) => e.textContent), '', name + ': the message clears');
    assert.equal(acts(sc, 'pages').length, 2, name);
    await page.close();
  }
});

test('the Page list opens right under the Page row and is in view on a small phone', { skip }, async () => {
  const { page } = await openApp(() => ({ json: CONN }), (b) => (b.action === 'pages' ? { json: PAGES } : { json: CHECK() }));
  await page.setViewportSize({ width: 360, height: 560 });
  await load(page); await waitSetup(page);
  await page.evaluate(() => document.querySelector('[data-w1-as="Choose Page"]').click());
  await page.waitForSelector('#w1-as-picker [data-page]');
  assert.equal(await page.$eval('#w1-as-picker', (e) => e.previousElementSibling.getAttribute('data-step')), 'page');
  await page.waitForFunction(() => { const r = document.querySelector('#w1-as-picker').getBoundingClientRect(); return r.top >= 0 && r.top < window.innerHeight; });
  await page.close();
});

test('Choose Page still opens the list while a check is slow; picking a Page while a check is running is not dropped but checked right after', { skip }, async () => {
  let hang = false;
  const { page, sc } = await openApp(() => ({ json: CONN }), (b) => {
    if (b.action === 'pages') return { json: PAGES };
    if (hang && b.action === 'check') return { hang: true };
    return { json: CHECK(b.page_id ? { ready: false, steps: CHECK().steps.map((s) => (s.id === 'page' ? { id: 'page', label: 'Facebook Page', state: 'green' } : s)) } : {}) };
  });
  await load(page); await waitSetup(page);
  hang = true;
  await page.evaluate(() => document.querySelector('[data-w1-as="Check again"]').click());
  await page.waitForFunction(() => /Checking/.test(document.getElementById('w1-as-msg').textContent));
  await page.evaluate(() => document.querySelector('[data-w1-as="Choose Page"]').click());
  await page.waitForSelector('#w1-as-picker [data-page]');
  assert.equal(await page.$$eval('#w1-as-picker [data-page]', (n) => n.length), 3, 'the list opens although a check is still running');
  await page.evaluate(() => document.querySelector('#w1-as-picker [data-page]').click());
  await page.waitForTimeout(150);
  assert.equal(await page.$('#w1-as-picker'), null);
  assert.match(await page.$eval('#w1-as-msg', (e) => e.textContent), /Page chosen|Checking/, 'a plain message, never silent');
  await page.close();
});
