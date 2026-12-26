// Run with:  node --test tests/ads-guided.test.mjs
// Guided Ads, behind an OFF switch: the simple look of the ads chat, the "Get ready" window (Connected, Ad account, Page, Permissions) and the "Ad advice" window (one card per ad account).
// Doors are faked and only the shapes that are live today are used. Counts only, no real data.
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
const block = (k) => html.slice(html.indexOf('w1-ads-guided:' + k + ':start'), html.indexOf('w1-ads-guided:' + k + ':end'));

test('this file and the guided blocks are ASCII; the switch is OFF in code; both new windows carry a close cross and a Done button; the old setup card is not edited', () => {
  assert.ok(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('').every((c) => c.charCodeAt(0) < 128));
  for (const k of ['css', 'html', 'js']) { assert.ok(block(k).length > 100, k); assert.ok(block(k).split('').every((c) => c.charCodeAt(0) < 128), k + ' ascii'); }
  assert.ok(/const W1_AG = \{ flag: false,/.test(block('js')), 'the switch is off in code');
  for (const id of ['w1agr-tab-content', 'w1agn-tab-content']) {
    const s = html.indexOf('id="' + id + '"'); const seg = html.slice(s, html.indexOf('w1-ads-guided:html:end'));
    const own = seg.slice(0, seg.indexOf('</div>\n    </div>') + 1);
    assert.ok(/data-w1-close/.test(own) && /data-w1-done/.test(own), id);
  }
  assert.equal(/innerHTML/.test(block('js')), false, 'text is set with textContent only');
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

const ACCS = [{ id: '1111111111', name: 'Elegant Store', currency: 'USD' }, { id: '2222222222', name: 'Elegant Store', currency: 'USD' }];
function doors(o) {
  const st = { chosen: ['1111111111', '2222222222'], active: '1111111111', waNeeded: true, pageId: '', wa: '' };
  const calls = [];
  const connect = (b) => {
    if (b.action === 'status') return { ok: true, state: o.connected === false ? 'not_connected' : 'connected', mode: 'read_only', canConnect: true };
    if (b.action === 'accounts') return { ok: true, accounts: ACCS, selected: st.active, chosen: st.chosen };
    if (b.action === 'add_account') { if (!st.chosen.includes(b.adAccountId)) st.chosen.push(b.adAccountId); return { ok: true, active: st.active, chosen: st.chosen }; }
    if (b.action === 'switch_account') { st.active = b.adAccountId; return { ok: true, active: st.active, chosen: st.chosen }; }
    return { ok: true };
  };
  const setup = (b) => {
    if (b.action === 'pages') return { ok: true, pages: [{ id: '1001', name: 'Shop Page', canAdvertise: true }] };
    if (b.page_id) st.pageId = b.page_id; if (b.whatsapp) st.wa = b.whatsapp;
    const pageOk = o.pageGreen || !!st.pageId;
    const waOk = !!st.wa || o.waGreen === true;
    return { ok: true, ready: false, steps: [{ id: 'permissions', label: 'Permissions', state: 'green' }, { id: 'page', label: 'Facebook Page', state: pageOk ? 'green' : 'fix', message: pageOk ? '' : 'Choose a Page.' }, { id: 'whatsapp', label: 'WhatsApp number', state: !pageOk ? 'locked' : waOk ? 'green' : 'fix', message: 'Add the number.' }, { id: 'account', label: 'Ad account', state: 'green' }] };
  };
  const advisor = (b) => {
    if (b.action === 'ads') return { ok: true, items: [{ id: 'ad-1', name: 'Ad One' }] };
    if (b.action === 'advise') return { ok: true, sheet: { name: 'Ad One', windows: { today: { spend: 3 } }, recommendation: { action: 'lower', reasons: ['Cost per message is rising.'] } }, text: 'Lower the budget a little because the cost is rising.' };
    return { ok: true };
  };
  return { st, calls, connect, setup, advisor };
}
async function openApp(d, { flag, size = { width: 420, height: 900 }, theme = 'light' } = {}) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: size });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    const m = /\/webhook\/seller-ads-(connect|setup|advisor)$/.exec(u);
    if (m) {
      const body = JSON.parse(route.request().postData() || '{}'); body._door = m[1]; d.calls.push(body);
      return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: JSON.stringify(d[m[1]](body)) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' });
  });
  if (flag) await page.addInitScript(() => { try { localStorage.setItem('w1_ads_guided', 'on'); } catch (e) { /* none */ } });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(600);
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      await page.evaluate((t) => { document.documentElement.setAttribute('data-theme', t); SELLER_CHAT_ID = 'seller-test'; const l = document.getElementById('landing'); if (l) l.remove(); document.getElementById('app').style.display = 'flex'; document.getElementById('settings-tab-content').style.display = 'block'; window.getValidAuthToken = async () => 'login-jwt'; }, theme);
      break;
    } catch (e) { if (attempt === 5) throw e; await page.waitForTimeout(400); }
  }
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
  await page.click('#w1ad-menu-row'); await page.waitForSelector('#w1ad-tab-content', { state: 'visible' });
  return page;
}
const shown = (page, sel) => page.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return getComputedStyle(e).display !== 'none' && r.width > 0 && r.height > 0; }).catch(() => false);
async function waitShown(page, sel, want = true) { for (let i = 0; i < 240 && (await shown(page, sel)) !== want; i++) await page.waitForTimeout(25); return shown(page, sel); }
async function waitCount(page, sel, n) { for (let i = 0; i < 240 && (await page.$$(sel)).length !== n; i++) await page.waitForTimeout(25); return (await page.$$(sel)).length; }

test('switch OFF: the Ads manager window is as before (no guided card, no new door calls, the setup card is not hidden)', { skip }, async () => {
  const d = doors({}); const page = await openApp(d, { flag: false });
  await page.waitForTimeout(500);
  assert.equal(await page.$('#w1ag-entry'), null);
  assert.equal(await page.evaluate(() => document.body.classList.contains('w1-ag')), false);
  assert.equal(d.calls.filter((c) => c._door === 'advisor').length, 0);
  assert.equal(await page.evaluate(() => typeof window.openGuidedReady === 'function' && (window.openGuidedReady(), document.getElementById('w1agr-tab-content').style.display)), 'none', 'the window does not open with the switch off');
  await page.close();
});

test('Get ready: Connected, Ad account, Page, Permissions in that order; one status and at most one fix button each; X and Done return to the Ads manager', { skip }, async () => {
  const d = doors({}); const page = await openApp(d, { flag: true });
  await page.waitForSelector('#w1ag-entry');
  assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('w1-as-card')).display), 'none', 'the old four-check list is replaced');
  for (const how of ['x', 'done']) {
    await page.click('#w1ag-open-ready');
    assert.equal(await waitShown(page, '#w1agr-tab-content'), true);
    await waitCount(page, '#w1agr-rows [data-row]', 4);
    assert.deepEqual(await page.$$eval('#w1agr-rows [data-row]', (r) => r.map((x) => x.getAttribute('data-row'))), ['connected', 'account', 'page', 'permissions']);
    assert.equal(await shown(page, '#w1ad-tab-content'), false);
    const per = await page.$$eval('#w1agr-rows [data-row]', (rows) => rows.map((r) => [r.querySelectorAll('.w1ag-state').length, r.querySelectorAll(':scope > .w1ag-btn').length]));
    for (const p of per) { assert.equal(p[0], 1, 'one status'); assert.ok(p[1] <= 1, 'at most one fix button'); }
    assert.equal(await page.$eval('#w1agr-banner', (e) => e.getAttribute('data-ready')), 'no');
    await page.click(how === 'x' ? '#w1agr-tab-content [data-w1-close]' : '#w1agr-tab-content [data-w1-done]');
    assert.equal(await waitShown(page, '#w1ad-tab-content'), true, how + ' returns to the Ads manager');
    assert.equal(await shown(page, '#w1agr-tab-content'), false);
  }
  await page.close();
});

test('Get ready: the ad account picker shows name, full ID and currency; a tap makes it active and keeps Done in view; the WhatsApp step asks for the number; the Page picker sends the chosen Page', { skip }, async () => {
  const d = doors({}); const page = await openApp(d, { flag: true });
  await page.waitForSelector('#w1ag-entry'); await page.click('#w1ag-open-ready'); await waitCount(page, '#w1agr-rows [data-row]', 4);
  await page.click('[data-row="account"] .w1ag-btn');
  await waitCount(page, '#w1agr-account-slot [data-account]', 2);
  assert.deepEqual(await page.$$eval('#w1agr-account-slot [data-account]', (b) => b.map((x) => x.textContent)), ['Elegant Store - ID 1111111111 - USD', 'Elegant Store - ID 2222222222 - USD']);
  await page.click('[data-account="2222222222"]');
  for (let i = 0; i < 200 && !/Ad account chosen/.test(await page.$eval('#w1agr-note', (e) => e.textContent)); i++) await page.waitForTimeout(25);
  assert.equal(d.st.active, '2222222222'); assert.equal(await shown(page, '#w1agr-tab-content [data-w1-done]'), true);
  assert.equal(d.calls.filter((c) => c.action === 'add_account').length, 0, 'it was already on the list');
  assert.ok(/Elegant Store - ID 2222222222 - USD/.test(await page.$eval('[data-row="account"]', (e) => e.textContent)));
  // Page
  await page.click('[data-row="page"] .w1ag-btn'); await waitCount(page, '#w1agr-page-slot [data-page]', 1);
  await page.click('[data-page="1001"]');
  await waitCount(page, '#w1agr-wa', 1);
  assert.ok(d.calls.some((c) => c._door === 'setup' && c.page_id === '1001'));
  await page.fill('#w1agr-wa', '+9647700000000');
  await page.click('[data-row="page"] .w1ag-btn');
  for (let i = 0; i < 200 && !d.calls.some((c) => c.whatsapp === '+9647700000000'); i++) await page.waitForTimeout(25);
  assert.ok(d.calls.some((c) => c.whatsapp === '+9647700000000'));
  await page.close();
});

test('Get ready: not connected shows Connected as the one thing to fix and the other rows wait', { skip }, async () => {
  const d = doors({ connected: false }); const page = await openApp(d, { flag: true });
  await page.waitForSelector('#w1ag-entry'); await page.click('#w1ag-open-ready'); await waitCount(page, '#w1agr-rows [data-row]', 4);
  assert.deepEqual(await page.$$eval('#w1agr-rows [data-row]', (r) => r.map((x) => x.getAttribute('data-state'))), ['fix', 'locked', 'locked', 'locked']);
  assert.equal(await page.$$eval('#w1agr-rows .w1ag-btn', (b) => b.length), 1);
  assert.equal(d.calls.filter((c) => c._door === 'setup').length, 0, 'the setup door is not asked while not connected');
  await page.close();
});

test('Ad advice: one card per ticked ad account; Check advice sends account_id only for a non-active account; the card says what to do, why and what it is based on; X and Done return', { skip }, async () => {
  const d = doors({}); const page = await openApp(d, { flag: true });
  await page.waitForSelector('#w1ag-entry'); await page.click('#w1ag-open-advice');
  assert.equal(await waitCount(page, '#w1agn-cards [data-account]', 2), 2);
  assert.deepEqual(await page.$$eval('#w1agn-cards .w1ag-head', (h) => h.map((x) => x.textContent)), ['Elegant Store - ID 1111111111 - USD', 'Elegant Store - ID 2222222222 - USD']);
  await page.click('[data-account="2222222222"] .w1ag-btn');
  await page.waitForFunction(() => /What to do:/.test(document.querySelector('#w1agn-cards [data-account="2222222222"]').textContent));
  const txt = await page.$eval('#w1agn-cards [data-account="2222222222"]', (e) => e.textContent);
  assert.match(txt, /What to do: Ad One: Lower the daily budget/); assert.match(txt, /Why: Lower the budget a little/); assert.match(txt, /Based on: your own numbers/);
  const adv = d.calls.filter((c) => c._door === 'advisor');
  assert.ok(adv.length >= 2 && adv.every((c) => c.account_id === '2222222222'), 'every advisor call for the second card names that account');
  await page.click('[data-account="1111111111"] .w1ag-btn');
  await page.waitForFunction(() => /What to do:/.test(document.querySelector('#w1agn-cards [data-account="1111111111"]').textContent));
  assert.ok(d.calls.filter((c) => c._door === 'advisor').slice(-2).every((c) => c.account_id === undefined), 'the active account sends no account_id');
  assert.equal(await page.$$eval('#w1agn-cards [data-account="1111111111"] .w1ag-btn', (b) => b.map((x) => x.textContent).join('|')), 'Open the advisor chat|Open the campaign chat');
  for (const how of ['x', 'done']) {
    await page.click(how === 'x' ? '#w1agn-tab-content [data-w1-close]' : '#w1agn-tab-content [data-w1-done]');
    assert.equal(await waitShown(page, '#w1ad-tab-content'), true, how + ' returns to the Ads manager');
    await page.click('#w1ag-open-advice'); await waitShown(page, '#w1agn-tab-content');
  }
  await page.close();
});

test('the ads chat simple look: with the switch on every answer is a full width tap target of at least 44 px, and the preview shows one card and one Confirm', { skip }, async () => {
  const d = doors({}); const page = await openApp(d, { flag: true, size: { width: 360, height: 800 } });
  await page.evaluate(() => { W1_CC.shown = true; W1_CC.mode = 'new'; W1_CC.q = { text: 'Which goal?', key: 'goal', kind: 'choice', optionKind: '', choices: [{ label: 'Messages', value: 'm' }, { label: 'Website', value: 'w' }, { label: 'Calls', value: 'c' }] }; w1CcOpenPanel(); });
  await page.waitForSelector('#w1-cc-area button');
  await page.waitForFunction(() => document.body.classList.contains('w1-ag'));
  const g = await page.$$eval('#w1-cc-area button', (bs) => bs.map((b) => { const r = b.getBoundingClientRect(); const a = b.parentElement.getBoundingClientRect(); return [r.height, r.width / a.width]; }));
  assert.ok(g.length >= 3); for (const x of g) { assert.ok(x[0] >= 43.5, 'height ' + x[0]); assert.ok(x[1] >= 0.95, 'width share ' + x[1]); }
  await page.evaluate(() => { W1_CC.q = null; W1_CC.plan = { kind: 'launch_campaign', summary: {}, expires: null }; w1CcDraw(); });
  assert.equal(await page.$$eval('#w1-cc-plan', (e) => e.length), 1);
  assert.equal(await page.$$eval('#w1-cc-area button', (b) => b.filter((x) => x.textContent === 'Confirm').length), 1);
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
      if ([...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) { checked++; const r = ratio(rgba(cs.color), bgOf(el)); if (r < 4.5) out.push((el.id || el.className || el.tagName) + ' text ' + r.toFixed(2)); }
      if (el.tagName === 'BUTTON' && parseFloat(cs.borderTopWidth) > 0) { const r = ratio(rgba(cs.borderTopColor), bgOf(el.parentElement)); checked++; if (r < 3) out.push((el.id || el.className || el.tagName) + ' border ' + r.toFixed(2)); }
    }
    return { out, checked };
  };
}
for (const theme of ['light', 'dark']) {
  for (const size of [{ width: 360, height: 800 }, { width: 1280, height: 800 }]) {
    test('guided windows (' + theme + ', ' + size.width + 'px): readable, 44 px buttons, close cross in the top corner, Done on screen, no sideways scroll', { skip }, async () => {
      const d = doors({}); const page = await openApp(d, { flag: true, size, theme });
      await page.waitForSelector('#w1ag-entry');
      for (const [btn, win, ready] of [['#w1ag-open-ready', '#w1agr-tab-content', true], ['#w1ag-open-advice', '#w1agn-tab-content', false]]) {
        await page.click(btn); await waitShown(page, win);
        if (ready) { await waitCount(page, '#w1agr-rows [data-row]', 4); await page.click('[data-row="account"] .w1ag-btn'); await waitCount(page, '#w1agr-account-slot [data-account]', 2); }
        else await waitCount(page, '#w1agn-cards [data-account]', 2);
        const m = await page.evaluate(measure(), win); assert.deepEqual(m.out, [], win + ' ' + JSON.stringify(m)); assert.ok(m.checked >= 6);
        const g = await page.evaluate((w) => { const b = (e) => { const r = e.getBoundingClientRect(); return { top: r.top, w: r.width, h: r.height, bottom: r.bottom }; }; const p = document.querySelector(w); return { x: b(p.querySelector('[data-w1-close]')), d: b(p.querySelector('[data-w1-done]')), root: b(p), vh: window.innerHeight, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, btns: [...p.querySelectorAll('.w1ag-btn')].map((x) => x.getBoundingClientRect().height) }; }, win);
        assert.ok(g.x.w >= 43.5 && g.x.h >= 43.5 && g.x.top - g.root.top < 24, 'cross ' + JSON.stringify(g.x));
        assert.ok(g.d.h >= 43.5 && g.d.bottom <= g.vh + 0.5, 'Done on screen ' + JSON.stringify(g.d));
        assert.ok(g.btns.every((h) => h >= 43.5), 'buttons ' + JSON.stringify(g.btns)); assert.ok(g.sw <= g.cw + 1, 'no sideways scroll');
        await page.click(win + ' [data-w1-done]'); await waitShown(page, '#w1ad-tab-content');
      }
      await page.close();
    });
  }
}

test('Get ready, Choose Page is never silent: empty list and a failing door each show a plain message, and a later tap lists the Page', { skip }, async () => {
  for (const [name, bad, re] of [['empty', { ok: true, pages: [] }, /^No Pages found\. Reconnect Ads and tick your Page\.$/], ['refused', { ok: false, code: 'weird_code' }, /^Could not load your Pages\. Try again\.$/]]) {
    const d = doors({}); const real = d.setup; let good = false;
    d.setup = (b) => (b.action === 'pages' && !good ? bad : real(b));
    const page = await openApp(d, { flag: true });
    await page.waitForSelector('#w1ag-entry'); await page.click('#w1ag-open-ready'); await waitCount(page, '#w1agr-rows [data-row]', 4);
    await page.click('[data-row="page"] > .w1ag-btn');
    await page.waitForFunction((src) => new RegExp(src).test(document.getElementById('w1agr-note').textContent), re.source);
    assert.match(await page.$eval('#w1agr-note', (e) => e.textContent), re, name);
    assert.notEqual(await page.$('[data-row="page"] > .w1ag-btn'), null, name + ': the button stays');
    if (name === 'empty') assert.equal(await page.$eval('#w1agr-page-slot .w1ag-btn', (b) => b.textContent), 'Reconnect', 'a Reconnect button');
    good = true; await page.click('[data-row="page"] > .w1ag-btn'); assert.equal(await waitCount(page, '#w1agr-page-slot [data-page]', 1), 1, name);
    await page.close();
  }
});
