// Run with:  node --test tests/admin-view.test.mjs
// The admin login: the admin chat plus a bottom menu (Admin chat, Test Mode, Settings with the Engine screen and "Open my seller view").
// Test Mode and the Engine screen are the seller screens reused. Doors are faked. Counts only, no real data.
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

test('this file is ASCII; the admin block is ASCII, has the three menu entries, a window with a close cross and Done, and reuses the seller screens (no copies)', () => {
  assert.ok(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('').every((c) => c.charCodeAt(0) < 128));
  for (const k of ['css', 'html', 'js']) {
    const s = html.indexOf('w1-admin-view:' + k + ':start'); const e = html.indexOf('w1-admin-view:' + k + ':end');
    assert.ok(s > 0 && e > s, k + ' block');
    assert.ok(html.slice(s, e).split('').every((c) => c.charCodeAt(0) < 128), k + ' ascii');
  }
  const js = html.slice(html.indexOf('w1-admin-view:js:start'), html.indexOf('w1-admin-view:js:end'));
  for (const w of ['W1_ADM_TEXT', "chat: 'Admin chat'", "test: 'Test Mode'", "settings: 'Settings'", 'openTestModeCommon', 'openEnginePanel']) assert.ok(js.includes(w), w);
  assert.equal(/anthropic-connect|sellerKey|sk-ant/.test(js), false, 'no key handling is copied: the Engine screen does it');
  const win = html.slice(html.indexOf('id="w1adm-tab-content"'), html.indexOf('w1-admin-view:html:end'));
  assert.ok(/data-w1-close/.test(win) && /data-w1-done/.test(win));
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

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const TOKEN = b64({ alg: 'none' }) + '.' + b64({ sub: 'u1', email: 'admin@example.com', exp: 4102444800 }) + '.sig';
const SELLER = 'web_u1';

async function openAdmin({ hasSeller = true, theme = 'light', size = { width: 420, height: 900 } } = {}) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: size });
  const calls = { own: [], admin: [], engine: [] };
  await page.route('**/*', async (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    const body = (() => { try { return JSON.parse(route.request().postData() || '{}'); } catch (e) { return {}; } })();
    const send = (j) => route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: JSON.stringify(j) });
    if (u.includes('/webhook/seller-own-row')) { calls.own.push(body.action); return send(body.action === 'me' ? (hasSeller ? { ok: true, hasSeller: true, chatId: SELLER } : { ok: true, hasSeller: false }) : { ok: true }); }
    if (u.includes('/webhook/seller-admin-reads')) return send({ ok: true, isAdmin: true });
    if (u.includes('/webhook/web-admin-chat')) { calls.admin.push(body.chatId); return send({ reply: 'Hello admin', chatHistory: [] }); }
    if (u.includes('/webhook/seller-engine-reads')) {
      // The real door refuses a secret-looking column name: the cache token counts are not on its allowed list.
      if (body.table === 'ai_usage' && Array.isArray(body.select) && body.select.some((c) => /^cache_(read|write)_tokens$/.test(c))) { calls.refused = (calls.refused || 0) + 1; return send({ ok: false, error: 'bad_column', message: 'This column cannot be read here.' }); }
      if (body.table === 'ai_usage') calls.usageSelect = body.select;
      return send({ ok: true, rows: [] });
    }
    if (u.includes('/functions/v1/anthropic-connect')) { calls.engine.push([body.action, body.seller_id]); return send({ connected: false, admin_connected: false, state: 'no_key' }); }
    return send([]);
  });
  await page.addInitScript((t) => { try { localStorage.setItem('sparkly_is_admin', 'true'); localStorage.setItem('sparkly_auth_token', t); localStorage.setItem('sparkly_refresh_token', 'r'); document.documentElement.setAttribute('data-theme', 'x'); } catch (e) { /* none */ } }, TOKEN);
  await page.goto(base + '/index.html'); await page.waitForLoadState('load');
  await page.evaluate((th) => document.documentElement.setAttribute('data-theme', th), theme);
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
  await page.waitForSelector('#w1adm-nav button', { state: 'attached' });
  return { page, calls };
}
const shown = (page, sel) => page.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return getComputedStyle(e).display !== 'none' && r.width > 0 && r.height > 0; }).catch(() => false);
async function waitShown(page, sel, want = true) { for (let i = 0; i < 200 && (await shown(page, sel)) !== want; i++) await page.waitForTimeout(25); return shown(page, sel); }
const tab = (page, k) => page.click('#w1adm-nav [data-w1adm-tab="' + k + '"]');

test('admin login: only the admin chat, a Log out button and the three-entry bottom menu; the seller screens are not there', { skip }, async () => {
  const { page, calls } = await openAdmin();
  assert.equal(await waitShown(page, '#admin-chat-overlay'), true);
  assert.deepEqual(await page.$$eval('#w1adm-nav button', (b) => b.map((x) => x.textContent)), ['Admin chat', 'Test Mode', 'Settings']);
  assert.equal(await page.$eval('#w1adm-nav [data-w1adm-tab="chat"]', (b) => b.getAttribute('aria-current')), 'true');
  assert.equal(await shown(page, '#app'), false);
  assert.ok((await page.$$eval('#admin-chat-header button', (b) => b.map((x) => x.textContent))).includes('Log out'));
  for (let i = 0; i < 100 && !calls.admin.length; i++) await page.waitForTimeout(25);
  assert.equal(calls.admin[0], SELLER, 'the admin chat is sent this login\'s own seller row');
  assert.equal(await shown(page, '#nav-chats'), false);
  await page.close();
});

test('Test Mode: the seller screen opens from the menu with a close cross and a Done; both go back to the admin chat', { skip }, async () => {
  const { page } = await openAdmin();
  for (const how of ['x', 'done']) {
    await tab(page, 'test');
    assert.equal(await waitShown(page, '#test-mode-tab-content'), true);
    assert.equal(await page.$eval('#w1adm-nav [data-w1adm-tab="test"]', (b) => b.getAttribute('aria-current')), 'true');
    assert.equal(await shown(page, '#admin-chat-overlay'), false);
    assert.equal(await page.$$eval('#test-mode-tab-content [data-w1-close]', (e) => e.length), 1);
    await page.click(how === 'x' ? '#test-mode-tab-content [data-w1-close]' : '#test-mode-tab-content [data-w1-done]');
    assert.equal(await waitShown(page, '#admin-chat-overlay'), true, how + ' returns to the admin chat');
    assert.equal(await shown(page, '#test-mode-tab-content'), false);
    assert.equal(await shown(page, '#business-chat-tab-content'), false);
  }
  await page.close();
});

test('Settings: the Engine screen opens (the key is asked for the login\'s own seller row), X and Done return to the admin Settings window; its X and Done return to the admin chat', { skip }, async () => {
  const { page, calls } = await openAdmin();
  await tab(page, 'settings');
  assert.equal(await waitShown(page, '#w1adm-tab-content'), true);
  assert.deepEqual(await page.$$eval('#w1adm-rows button', (b) => b.map((x) => x.id)), ['w1adm-engine', 'w1adm-seller', 'w1adm-logout']);
  for (const how of ['x', 'done']) {
    await page.click('#w1adm-engine');
    assert.equal(await waitShown(page, '#engine-tab-content'), true);
    assert.equal(await shown(page, '#w1adm-tab-content'), false);
    for (let i = 0; i < 100 && !calls.engine.length; i++) await page.waitForTimeout(25);
    await page.click(how === 'x' ? '#engine-tab-content [data-w1-close]' : '#engine-tab-content [data-w1-done]');
    assert.equal(await waitShown(page, '#w1adm-tab-content'), true, how + ' returns to the admin Settings window');
    assert.equal(await shown(page, '#settings-tab-content'), false, 'the seller Settings list is never shown');
  }
  assert.ok(calls.engine.length > 0 && calls.engine.every((c) => c[1] === SELLER), 'every Engine call names this login\'s own seller row: ' + JSON.stringify(calls.engine.map((c) => c[0])));
  await page.click('#w1adm-tab-content [data-w1-close]');
  assert.equal(await waitShown(page, '#admin-chat-overlay'), true);
  await tab(page, 'settings'); await waitShown(page, '#w1adm-tab-content');
  await page.click('#w1adm-tab-content [data-w1-done]');
  assert.equal(await waitShown(page, '#admin-chat-overlay'), true);
  await page.close();
});

test('a login with no seller row: Test Mode and Engine say so in plain words and open nothing; nothing is created', { skip }, async () => {
  const { page, calls } = await openAdmin({ hasSeller: false });
  await waitShown(page, '#admin-chat-overlay');
  await tab(page, 'test');
  assert.equal(await waitShown(page, '#w1adm-tab-content'), true);
  assert.match(await page.$eval('#w1adm-notice', (e) => e.textContent), /no seller row/);
  assert.equal(await shown(page, '#test-mode-tab-content'), false);
  await page.click('#w1adm-engine');
  await page.waitForTimeout(150);
  assert.equal(await shown(page, '#engine-tab-content'), false);
  assert.equal(calls.own.filter((a) => a !== 'me').length, 0, 'no row was created');
  await page.close();
});

test('Open my seller view: the admin flag is cleared, the menu is gone and the normal seller app opens for the same login', { skip }, async () => {
  const { page } = await openAdmin();
  await tab(page, 'settings'); await waitShown(page, '#w1adm-tab-content');
  await page.click('#w1adm-seller');
  assert.equal(await waitShown(page, '#w1adm-nav', false), false);
  assert.equal(await page.evaluate(() => localStorage.getItem('sparkly_is_admin')), null);
  assert.equal(await page.evaluate(() => localStorage.getItem('sparkly_seller_chat_id')), SELLER);
  assert.equal(await page.evaluate(() => document.body.classList.contains('w1-adm')), false);
  assert.equal(await waitShown(page, '#app'), true);
  assert.equal(await shown(page, '#admin-chat-overlay'), false);
  await page.close();
});

function measure() {
  return (sel) => {
    const cv = document.createElement('canvas'); cv.width = 1; cv.height = 1; const cx = cv.getContext('2d', { willReadFrequently: true });
    const rgba = (css) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = css; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3]]; };
    const lum = (c) => { const f = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
    const ratio = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    const bgOf = (el) => { for (let n = el; n; n = n.parentElement) { const c = rgba(getComputedStyle(n).backgroundColor); if (c[3] === 255) return c; } return [255, 255, 255, 255]; };
    const out = []; let checked = 0;
    for (const el of document.querySelectorAll(sel + ', ' + sel + ' *')) {
      const cs = getComputedStyle(el); if (cs.display === 'none') continue;
      if ([...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) { checked++; const r = ratio(rgba(cs.color), bgOf(el)); if (r < 4.5) out.push((el.id || el.tagName) + ' text ' + r.toFixed(2)); }
    }
    return { out, checked };
  };
}

for (const theme of ['light', 'dark']) {
  for (const size of [{ width: 360, height: 800 }, { width: 1280, height: 800 }]) {
    test('admin menu and Settings window (' + theme + ', ' + size.width + 'px): readable, 44 px targets, close cross in the top corner, Done on screen, no sideways scroll', { skip }, async () => {
      const { page } = await openAdmin({ theme, size });
      await waitShown(page, '#admin-chat-overlay');
      const nav = await page.$$eval('#w1adm-nav button', (b) => b.map((x) => { const r = x.getBoundingClientRect(); return [r.width, r.height, r.bottom]; }));
      for (const n of nav) assert.ok(n[0] >= 43.5 && n[1] >= 43.5 && n[2] <= size.height + 0.5, 'nav button ' + JSON.stringify(n));
      let m = await page.evaluate(measure(), '#w1adm-nav'); assert.deepEqual(m.out, [], 'nav ' + JSON.stringify(m)); assert.ok(m.checked >= 3);
      await tab(page, 'settings'); await waitShown(page, '#w1adm-tab-content');
      m = await page.evaluate(measure(), '#w1adm-tab-content'); assert.deepEqual(m.out, [], 'window ' + JSON.stringify(m)); assert.ok(m.checked >= 5);
      const g = await page.evaluate(() => { const b = (e) => { const r = e.getBoundingClientRect(); return { top: r.top, right: r.right, left: r.left, w: r.width, h: r.height, bottom: r.bottom }; }; const p = document.querySelector('#w1adm-tab-content'); return { x: b(p.querySelector('[data-w1-close]')), d: b(p.querySelector('[data-w1-done]')), root: b(p), vh: window.innerHeight, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, rows: [...p.querySelectorAll('.w1adm-row')].map((r) => r.getBoundingClientRect().height) }; });
      assert.ok(g.x.w >= 43.5 && g.x.h >= 43.5 && g.x.top - g.root.top < 24, 'cross ' + JSON.stringify(g.x));
      assert.ok(g.d.h >= 43.5 && g.d.bottom <= g.vh - 55, 'Done is above the menu ' + JSON.stringify([g.d, g.vh]));
      assert.ok(g.rows.every((h) => h >= 43.5)); assert.ok(g.sw <= g.cw + 1, 'no sideways scroll');
      await page.close();
    });
  }
}

test('Settings > Engine: the usage read refused with bad_column does not hide the screen; the Connect control opens the key field for the admin login', { skip }, async () => {
  const { page, calls } = await openAdmin();
  await tab(page, 'settings'); await waitShown(page, '#w1adm-tab-content');
  await page.click('#w1adm-engine');
  assert.equal(await waitShown(page, '#engine-tab-content'), true);
  await page.waitForSelector('#engine-content .eng-conn', { timeout: 5000 });
  const text = await page.$eval('#engine-content', (e) => e.textContent);
  assert.equal(/Could not load|could not be read|bad_column|bad column/i.test(text), false, 'no error on the Engine screen: ' + text.slice(0, 120));
  assert.ok(calls.refused >= 1 && Array.isArray(calls.usageSelect) && !calls.usageSelect.some((c) => /^cache_/.test(c)), 'the refused read was asked again without the cache counts');
  await page.click('#engine-content .eng-btn');
  assert.equal(await waitShown(page, '#eng-key'), true, 'the key field is shown');
  assert.equal(await page.$eval('#eng-key', (e) => e.type), 'password');
  await page.close();
});
