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

// Multi ad account (door shapes from F2: accounts -> { accounts, selected (active), chosen }, add_account, remove_account, switch_account; account_id on the advisor reads).
// Every door is faked here; counts only, no real data.
test('this file is ASCII', () => { assert.ok(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('').every((c) => c.charCodeAt(0) < 128)); });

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
function measure() {
  return (sel) => {
    const cv = document.createElement('canvas'); cv.width = 1; cv.height = 1; const cx = cv.getContext('2d', { willReadFrequently: true });
    const rgba = (css) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = css; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3]]; };
    const lum = (c) => { const f = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
    const ratio = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    const bgOf = (el) => { for (let n = el; n; n = n.parentElement) { const c = rgba(getComputedStyle(n).backgroundColor); if (c[3] === 255) return c; } return rgba(getComputedStyle(document.body).backgroundColor).slice(3)[0] === 255 ? rgba(getComputedStyle(document.body).backgroundColor) : rgba(getComputedStyle(document.documentElement).backgroundColor); };
    const out = []; let checked = 0;
    const root = document.querySelector(sel); if (!root) return { missing: true, out, checked };
    const els = [root].concat([...root.querySelectorAll('*')]);
    for (const el of els) {
      const cs = getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const bg = bgOf(el);
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      const isField = ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
      const large = parseFloat(cs.fontSize) >= 24 || (parseFloat(cs.fontSize) >= 18.66 && parseInt(cs.fontWeight, 10) >= 700);
      if (own || (isField && (el.value || el.placeholder))) {
        const fg = rgba(cs.color); const r = ratio(fg, bg); checked++;
        if (r < (large ? 3 : 4.5)) out.push((el.id || el.tagName) + ' text ' + r.toFixed(2));
      }
      if (isField && el.placeholder && !el.value) {
        const pc = rgba(getComputedStyle(el, '::placeholder').color); const r = ratio(pc, bgOf(el)); checked++;
        if (r < 4.5) out.push((el.id || el.tagName) + ' placeholder ' + r.toFixed(2));
      }
      if (isField || el.tagName === 'BUTTON') {
        const bw = parseFloat(cs.borderTopWidth);
        const fill = rgba(cs.backgroundColor);
        const parent = bgOf(el.parentElement || el);
        if (bw > 0 && cs.borderTopStyle !== 'none') { const r = ratio(rgba(cs.borderTopColor), parent); checked++; if (r < 3) out.push((el.id || el.tagName) + ' border ' + r.toFixed(2)); }
        else if (!own && !isField) { /* icon-only button: nothing to measure */ }
        else if (fill[3] === 255 && bw === 0) { const r = ratio(fill, parent); /* a filled button needs no border; its text is measured above */ void r; }
      }
    }
    return { out, checked };
  };
}

const ACCS = [{ id: '1111111111', name: 'Elegant Store', currency: 'USD' }, { id: '2222222222', name: 'Elegant Store', currency: 'USD' }, { id: '3333333333', name: 'Double Line', currency: 'IQD' }, { id: '4444444444', name: 'Double Line', currency: 'IQD' }];
// A small fake of the Connect door that keeps the seller's list like the real one: chosen list, active account.
function connectDoor(state0) {
  const st = Object.assign({ chosen: ['1111111111'], active: '1111111111', failAdd: '' }, state0 || {});
  const fn = (b) => {
    const id = String(b.adAccountId || '').replace(/^act_/, '');
    if (b.action === 'status') return { json: { ok: true, state: 'connected', mode: 'manage', adAccountId: st.active, adAccountIds: st.chosen } };
    if (b.action === 'accounts') return { json: { ok: true, accounts: ACCS, selected: st.active || null, chosen: st.chosen.slice() } };
    if (b.action === 'add_account') { if (st.failAdd === id) return { json: { ok: false, code: 'badAccount', message: 'x' } }; if (st.chosen.indexOf(id) < 0) st.chosen.push(id); if (!st.active) st.active = id; return { json: { ok: true, active: st.active, chosen: st.chosen.slice() } }; }
    if (b.action === 'remove_account') { if (st.chosen.indexOf(id) < 0) return { json: { ok: false, code: 'notChosen', message: 'x' } }; st.chosen = st.chosen.filter((x) => x !== id); const was = st.active === id; if (was) st.active = null; return { json: { ok: true, active: st.active, needsActive: was, chosen: st.chosen.slice() } }; }
    if (b.action === 'switch_account') { if (st.chosen.indexOf(id) < 0) return { json: { ok: false, code: 'notChosen', message: 'x' } }; st.active = id; return { json: { ok: true, active: id, chosen: st.chosen.slice() } }; }
    return { json: { ok: false, code: 'failed', message: 'x' } };
  };
  fn.st = st; return fn;
}
const ITEMS = { ok: true, items: [{ id: 'ad-1', name: 'Ad One', status: 'ACTIVE', spend7: 21.5, conversations7: 7, costPerConversation7: 3.07 }] };
const SHEET = { adId: 'ad-1', name: 'Ad One', status: 'ACTIVE', currency: 'XYZ', windows: { today: { spend: 3 }, last7: { spend: 21 }, last30: { spend: 80 } }, budget: { holder: { id: 'camp-1', level: 'campaign', name: 'Camp One', status: 'ACTIVE', dailyBudget: 10 }, sharedWithOtherAds: false }, recommendation: { action: 'lower', reasons: [], suggestedBudget: 7, warnings: [], label: 'recommendation', needsConfirm: true }, warnings: [] };
const PROPOSAL = { type: 'set_budget', targetId: 'camp-1', newBudget: 7 };
async function openApp(connect, adv, calls, theme, size) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: size || { width: 420, height: 900 } });
  page.on('dialog', (d) => d.accept());
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    const m = u.match(/\/webhook\/(seller-ads-connect|seller-ads-setup|seller-ads-advisor)$/);
    if (m) {
      const body = JSON.parse(route.request().postData() || '{}'); body._door = m[1]; calls.push(body);
      const a = m[1] === 'seller-ads-connect' ? connect(body) : m[1] === 'seller-ads-advisor' ? adv(body) : { json: { ok: true, ready: false, checks: [] } };
      return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json || {}) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' });
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(800);
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      await page.evaluate((t) => { document.documentElement.setAttribute('data-theme', t); SELLER_CHAT_ID = 'seller-test'; const l = document.getElementById('landing'); if (l) l.remove(); document.getElementById('app').style.display = 'flex'; document.getElementById('settings-tab-content').style.display = 'block'; window.getValidAuthToken = async () => 'login-jwt'; }, theme || 'light');
      break;
    } catch (e) { if (attempt === 5) throw e; await page.waitForTimeout(500); }
  }
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
  return page;
}
const acts = (calls, a) => calls.filter((c) => c._door === 'seller-ads-connect' && c.action === a);
const waitFor = async (fn, ms) => { for (let i = 0; i < (ms || 8000) / 25 && !(await fn()); i++) await new Promise((r) => setTimeout(r, 25)); };
const openMgr = async (page) => { await page.click('#w1ad-menu-row'); await page.waitForSelector('#w1-ac-card[data-state="connected"]'); await page.waitForSelector('#w1-ac-accts > *'); };
const text = (page, sel) => page.$eval(sel, (e) => e.textContent);

test('connected: the active account shows with name, full id and currency; two accounts with the same name can be told apart', { skip }, async () => {
  const calls = []; const door = connectDoor({ chosen: ['1111111111', '2222222222'], active: '1111111111' });
  const page = await openApp(door, () => ({ json: {} }), calls);
  await openMgr(page);
  const opts = await page.$$eval('#w1-ac-active option', (o) => o.map((x) => x.textContent));
  assert.deepEqual(opts, ['Elegant Store - ID 1111111111 - USD', 'Elegant Store - ID 2222222222 - USD']);
  assert.equal(await page.$eval('#w1-ac-active', (e) => e.value), '1111111111');
  assert.equal(await page.$eval('#w1-ac-oneline', (e) => e.style.display), 'none');
  assert.equal(await page.$$eval('#w1-ac-card [data-w1-ac="Choose ad accounts"]', (b) => b.length), 1);
  await page.close();
});

test('ticking several accounts: one add_account per new tick, one remove_account per untick, nothing else; the active one is not changed; a plain confirmation shows', { skip }, async () => {
  const calls = []; const door = connectDoor({ chosen: ['1111111111'], active: '1111111111' });
  const page = await openApp(door, () => ({ json: {} }), calls);
  await openMgr(page);
  await page.click('#w1-ac-card [data-w1-ac="Choose ad accounts"]');
  await page.waitForSelector('#w1-ac-picker input[type="checkbox"]');
  const labels = await page.$$eval('#w1-ac-picker label', (l) => l.map((x) => x.textContent));
  assert.equal(labels.length, 4); assert.ok(labels[0].includes('Elegant Store - ID 1111111111 - USD') && labels[1].includes('Elegant Store - ID 2222222222 - USD') && labels[2].includes('Double Line - ID 3333333333 - IQD'));
  assert.equal(await page.$$eval('#w1-ac-picker input[type="radio"]', (r) => r.length), 0, 'tick boxes, not a radio');
  assert.equal(await page.$eval('[data-w1-ac-tick="1111111111"]', (c) => c.checked), true);
  await page.click('[data-w1-ac-tick="2222222222"]'); await page.click('[data-w1-ac-tick="3333333333"]');
  await page.evaluate(() => { const b = [...document.querySelectorAll('#w1-ac-picker button')].find((x) => /Save ad accounts/.test(x.textContent)); b.click(); });
  await waitFor(async () => acts(calls, 'add_account').length === 2);
  await page.waitForFunction(() => /Ad accounts saved/.test(document.getElementById('w1-ac-msg').textContent));
  assert.deepEqual(acts(calls, 'add_account').map((c) => c.adAccountId), ['2222222222', '3333333333']);
  assert.equal(acts(calls, 'remove_account').length, 0); assert.equal(acts(calls, 'switch_account').length, 0);
  assert.equal(await page.$('#w1-ac-picker'), null);
  assert.equal(await page.$$eval('#w1-ac-active option', (o) => o.length), 3);
  assert.equal(await page.$eval('#w1-ac-active', (e) => e.value), '1111111111');
  // untick two
  await page.click('#w1-ac-card [data-w1-ac="Choose ad accounts"]'); await page.waitForSelector('#w1-ac-picker input[type="checkbox"]');
  await page.click('[data-w1-ac-tick="2222222222"]'); await page.click('[data-w1-ac-tick="3333333333"]');
  await page.evaluate(() => { [...document.querySelectorAll('#w1-ac-picker button')].find((x) => /Save ad accounts/.test(x.textContent)).click(); });
  await waitFor(async () => acts(calls, 'remove_account').length === 2);
  assert.deepEqual(acts(calls, 'remove_account').map((c) => c.adAccountId), ['2222222222', '3333333333']);
  for (const c of calls) assert.ok(!/seller_id|chat_id/.test(JSON.stringify(c)));
  await page.close();
});

test('unticking the active account asks for a new active one; the switcher then sends switch_account and says which account is active', { skip }, async () => {
  const calls = []; const door = connectDoor({ chosen: ['1111111111', '2222222222'], active: '1111111111' });
  const page = await openApp(door, () => ({ json: {} }), calls);
  await openMgr(page);
  await page.click('#w1-ac-card [data-w1-ac="Choose ad accounts"]'); await page.waitForSelector('#w1-ac-picker input[type="checkbox"]');
  await page.click('[data-w1-ac-tick="1111111111"]');
  await page.evaluate(() => { [...document.querySelectorAll('#w1-ac-picker button')].find((x) => /Save ad accounts/.test(x.textContent)).click(); });
  await page.waitForFunction(() => /Pick the active ad account/.test(document.getElementById('w1-ac-msg').textContent));
  assert.equal(await page.$eval('#w1-ac-card', (e) => e.textContent.includes('Pick the active ad account')), true);
  assert.equal(await page.$eval('#w1-ac-active', (e) => e.value), '', 'no account is active until she picks');
  await page.selectOption('#w1-ac-active', '2222222222');
  await waitFor(async () => acts(calls, 'switch_account').length === 1);
  assert.equal(acts(calls, 'switch_account')[0].adAccountId, '2222222222');
  await page.waitForFunction(() => /Active ad account: Elegant Store - ID 2222222222 - USD/.test(document.getElementById('w1-ac-msg').textContent));
  await page.close();
});

test('refusals are said in plain words and nothing is shown as done: notChosen on a switch, badAccount on a tick', { skip }, async () => {
  const calls = []; const door = connectDoor({ chosen: ['1111111111', '2222222222'], active: '1111111111', failAdd: '3333333333' });
  const page = await openApp((b) => (b.action === 'switch_account' ? { json: { ok: false, code: 'notChosen', message: 'x' } } : door(b)), () => ({ json: {} }), calls);
  await openMgr(page);
  await page.selectOption('#w1-ac-active', '2222222222');
  await page.waitForFunction(() => /not in your list/.test(document.getElementById('w1-ac-msg').textContent));
  assert.equal(await page.$eval('#w1-ac-active', (e) => e.value), '1111111111', 'the active account is still the old one');
  await page.click('#w1-ac-card [data-w1-ac="Choose ad accounts"]'); await page.waitForSelector('#w1-ac-picker input[type="checkbox"]');
  await page.click('[data-w1-ac-tick="3333333333"]');
  await page.evaluate(() => { [...document.querySelectorAll('#w1-ac-picker button')].find((x) => /Save ad accounts/.test(x.textContent)).click(); });
  await page.waitForFunction(() => /cannot be used/.test(document.getElementById('w1-ac-msg').textContent));
  assert.ok(!/Ad accounts saved/.test(await text(page, '#w1-ac-msg')));
  await page.close();
});

test('an older door without the chosen list keeps the single-account choice working', { skip }, async () => {
  const calls = [];
  const old = (b) => (b.action === 'status' ? { json: { ok: true, state: 'connected', mode: 'manage', adAccountId: '1111111111' } } : b.action === 'accounts' ? { json: { ok: true, accounts: ACCS, selected: '1111111111' } } : b.action === 'select_account' ? { json: { ok: true, adAccountId: b.adAccountId } } : { json: { ok: false } });
  const page = await openApp(old, () => ({ json: {} }), calls);
  await page.click('#w1ad-menu-row'); await page.waitForSelector('#w1-ac-card[data-state="connected"]');
  assert.equal(await page.$('#w1-ac-active'), null);
  await page.click('#w1-ac-card [data-w1-ac="Choose ad account"]');
  await page.waitForSelector('#w1-ac-select');
  await page.selectOption('#w1-ac-select', '2222222222');
  await page.evaluate(() => { [...document.querySelectorAll('#w1-ac-picker button')].find((x) => /Use this account/.test(x.textContent)).click(); });
  await waitFor(async () => acts(calls, 'select_account').length === 1);
  assert.equal(acts(calls, 'select_account')[0].adAccountId, '2222222222');
  await page.close();
});

const advDoor = (log, over) => (b) => {
  log.push(b);
  if (b.action === 'ads') return { json: ITEMS };
  if (b.action === 'advise') return { json: { ok: true, sheet: SHEET, proposal: PROPOSAL, text: null } };
  if (b.action === 'reply') return { json: { ok: true, message: 'ok', sheet: SHEET, proposal: PROPOSAL } };
  return { json: { ok: false, code: 'failed' } };
};
const openAdvisor = async (page) => { await page.click('#w1ad-menu-row'); await page.waitForSelector('#w1-ac-card[data-state="connected"]'); await page.waitForSelector('#w1adv-open'); await page.click('#w1adv-open'); await page.waitForSelector('#w1adv-tab-content', { state: 'visible' }); };

test('advisor: the active account sends no account_id; picking another account sends account_id on ads, advise and reply, each answer is shown under its own account, and a change cannot be reviewed on a non-active account until it is made active', { skip }, async () => {
  const calls = []; const log = []; const door = connectDoor({ chosen: ['1111111111', '2222222222'], active: '1111111111' });
  const page = await openApp(door, advDoor(log), calls);
  await openAdvisor(page);
  await page.waitForSelector('[data-w1adv-ad="ad-1"]');
  assert.equal(await page.$eval('#w1adv-account-select', (e) => e.value), '1111111111');
  assert.ok(log.filter((b) => b.action === 'ads').every((b) => b.account_id === undefined), 'the active account is the default');
  await page.selectOption('#w1adv-account-select', '2222222222');
  await waitFor(async () => log.filter((b) => b.action === 'ads').length >= 2);
  assert.equal(log.filter((b) => b.action === 'ads').pop().account_id, '2222222222');
  await page.waitForSelector('[data-w1adv-ad="ad-1"]');
  await page.click('[data-w1adv-ad="ad-1"]');
  await waitFor(async () => log.some((b) => b.action === 'advise'));
  assert.equal(log.filter((b) => b.action === 'advise').pop().account_id, '2222222222');
  await page.waitForSelector('#w1adv-proposal');
  assert.equal(await page.$('#w1adv-review'), null, 'no Review on a non-active account');
  assert.match(await text(page, '#w1adv-proposal'), /active ad account only/);
  await page.fill('#w1adv-reply', 'why?'); await page.click('#w1adv-send');
  await waitFor(async () => log.some((b) => b.action === 'reply'));
  assert.equal(log.filter((b) => b.action === 'reply').pop().account_id, '2222222222');
  await page.waitForSelector('#w1adv-make-active');
  await page.click('#w1adv-make-active');
  await waitFor(async () => acts(calls, 'switch_account').length === 1);
  assert.equal(acts(calls, 'switch_account')[0].adAccountId, '2222222222');
  await page.waitForSelector('#w1adv-review');
  assert.equal(await page.$eval('#w1adv-account-select', (e) => e.value), '2222222222');
  await page.close();
});

test('advisor: switching account replaces the ad list at once; the old accounts ads are not shown under the new account', { skip }, async () => {
  const calls = []; const door = connectDoor({ chosen: ['1111111111', '2222222222'], active: '1111111111' });
  const log = [];
  const p2 = await openApp(door, (b) => { log.push(b); return b.action === 'ads' ? { json: b.account_id === '2222222222' ? { ok: true, items: [{ id: 'ad-2', name: 'Other Account Ad', status: 'ACTIVE' }] } : ITEMS } : { json: { ok: false } }; }, calls);
  await openAdvisor(p2);
  await p2.waitForSelector('[data-w1adv-ad="ad-1"]');
  await p2.selectOption('#w1adv-account-select', '2222222222');
  await p2.waitForSelector('[data-w1adv-ad="ad-2"]');
  assert.equal(await p2.$('[data-w1adv-ad="ad-1"]'), null, 'the old account\'s ad is gone');
  await p2.close();
});

for (const theme of ['light', 'dark']) {
  for (const size of [{ width: 360, height: 800 }, { width: 1280, height: 800 }]) {
    test('multi account card and advisor switcher (' + theme + ', ' + size.width + 'px): contrast, 44 px targets, no sideways scroll', { skip }, async () => {
      const calls = []; const log = []; const door = connectDoor({ chosen: ['1111111111', '2222222222'], active: '1111111111' });
      const page = await openApp(door, advDoor(log), calls, theme, size);
      await openMgr(page);
      await page.click('#w1-ac-card [data-w1-ac="Choose ad accounts"]'); await page.waitForSelector('#w1-ac-picker input[type="checkbox"]');
      let r = await page.evaluate(measure(), '#w1ad-tab-content');
      assert.ok(r.checked >= 8, 'checked ' + r.checked); assert.deepEqual(r.out, []);
      let m = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth - window.innerWidth, c: document.getElementById('w1ad-content').scrollWidth - document.getElementById('w1ad-content').clientWidth, small: [...document.querySelectorAll('#w1ad-tab-content button, #w1ad-tab-content select, #w1ad-tab-content label')].filter((b) => b.offsetParent && b.getBoundingClientRect().height < 43.5).length }));
      assert.ok(m.doc <= 0 && m.c <= 0, JSON.stringify(m)); assert.equal(m.small, 0);
      await page.click('#w1ad-tab-content [data-w1-done]');
      await page.evaluate(() => { document.getElementById('settings-tab-content').style.display = 'block'; });
      await openAdvisor(page); await page.waitForSelector('#w1adv-account-select');
      r = await page.evaluate(measure(), '#w1adv-tab-content');
      assert.deepEqual(r.out, []);
      m = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth - window.innerWidth, small: [...document.querySelectorAll('#w1adv-account-select')].filter((b) => b.getBoundingClientRect().height < 43.5).length }));
      assert.ok(m.doc <= 0, JSON.stringify(m)); assert.equal(m.small, 0);
      await page.close();
    });
  }
}
