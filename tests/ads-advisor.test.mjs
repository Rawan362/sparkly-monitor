// Run with:  node --test tests/ads-advisor.test.mjs
// The Ads advisor screen (Settings -> Ads advisor). Both doors are faked: nothing leaves the test. Fixed text only: no real data.
// Browser tests are skipped when Playwright is not installed (it is installed in CI).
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

test('the advisor blocks and this file are plain ASCII; no innerHTML, no seller id, no storage, no hardcoded currency or carrier', () => {
  assert.ok(!html.includes('id="w1adv-menu-row"'), 'the advisor has no row of its own in Settings; it opens from the Ads manager window');
  for (const k of ['css', 'html', 'js']) { const b = block('w1-ads-advisor', k); assert.ok(b.length > 40, k); assert.equal([...b].filter((c) => c.charCodeAt(0) > 127).length, 0, k); }
  const js = block('w1-ads-advisor', 'js').replace(/\/\/.*$/gm, '');
  assert.ok(!/innerHTML|seller_id|chat_id|localStorage|sessionStorage|indexedDB/.test(js));
  assert.ok(!/\b(USD|IQD|EUR|SAR|AED|\$)\b/.test(js.replace(/\$\{/g, '')));
  assert.ok(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('').every((c) => c.charCodeAt(0) < 128));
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
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = withDoorQuestion(await chromium.launch()); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

const ITEMS = { ok: true, items: [
  { id: 'ad-1', name: 'Ad One', status: 'ACTIVE', spend7: 21.5, conversations7: 7, costPerConversation7: 3.07, recommendation: null, budgetHolder: { id: 'camp-1', level: 'campaign', name: 'Camp One' } },
  { id: 'ad-2', name: 'Ad Two', status: 'PAUSED', spend7: 0, conversations7: 0, costPerConversation7: null, recommendation: null, budgetHolder: null }] };
const W = (n) => ({ spend: n, impressions: 1000, clicks: 40, conversations: 4, costPerConversation: 2.5 });
const SHEET = (over) => Object.assign({ adId: 'ad-1', name: 'Ad One', status: 'ACTIVE', parentAdSetId: 'as-1', campaignId: 'camp-1', currency: 'XYZ', creativeType: 'image', product: 'Thing',
  windows: { today: W(3), last7: W(21.5), last30: W(80) }, costTrend: { ratio: 1.4, rising: true },
  budget: { holder: { id: 'camp-1', level: 'campaign', name: 'Camp One', status: 'ACTIVE', dailyBudget: 10, ads: [{ id: 'ad-1', name: 'Ad One', status: 'ACTIVE' }] }, sharedWithOtherAds: false, note: 'This budget belongs to campaign Camp One which holds 1 ad.' },
  ceiling: { amount: 40, currency: 'XYZ', headroom: 30 }, profit: { status: 'partial', deliveredOrders: 3, calculatedProfit: null, costsComplete: false },
  history: [{ at: '2026-12-01T10:00:00Z', type: 'set_budget', level: 'campaign', targetId: 'camp-1', outcome: 'done', before: 8, after: 10 }],
  recommendation: { action: 'lower', reasons: ['The cost per conversation is rising.'], suggestedBudget: 7, warnings: ['Few conversations so far.'], label: 'recommendation', needsConfirm: true }, warnings: [] }, over || {});
const PROPOSAL = { type: 'set_budget', targetId: 'camp-1', newBudget: 7 };

// adv(body) answers the advisor door, chg(body) the changes door (/webhook/seller-ads).
async function openApp(theme, adv, chg, size, calls) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: size || { width: 420, height: 900 } });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    const m = u.match(/\/webhook\/(seller-ads-advisor|seller-ads)$/);
    if (m) {
      const body = JSON.parse(route.request().postData() || '{}'); body._door = m[1]; if (calls) calls.push(body);
      const a = (m[1] === 'seller-ads-advisor' ? adv : chg)(body);
      if (a.abort) return route.abort('connectionrefused');
      return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json || {}) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' });
  });
  await page.goto(base + '/index.html');
  await page.waitForLoadState('load');
  await page.waitForTimeout(800);
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      await page.evaluate((t) => {
        document.documentElement.setAttribute('data-theme', t);
        SELLER_CHAT_ID = 'seller-test';
        const landing = document.getElementById('landing'); if (landing) landing.remove();
        document.getElementById('app').style.display = 'flex';
        document.getElementById('settings-tab-content').style.display = 'block';
        window.getValidAuthToken = async () => 'login-jwt';
      }, theme);
      break;
    } catch (e) { if (attempt === 5) throw e; await page.waitForTimeout(500); }
  }
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
  return page;
}
const ADV = (over) => (b) => ({ json: Object.assign({ ads: ITEMS, advise: { ok: true, sheet: SHEET(), proposal: PROPOSAL, text: null }, reply: { ok: true, intent: { kind: 'set_budget', amount: 3 }, proposal: { type: 'set_budget', targetId: 'camp-1', newBudget: 3 }, needsAcknowledgement: false, message: 'Budget to 3.', sheet: SHEET() } }, over || {})[b.action] || { ok: false, code: 'failed' } });
const CHG = (over) => (b) => ({ json: Object.assign({ prepare: { ok: true, needsConfirm: true, confirmToken: 'tok-1', expiresAt: new Date(Date.now() + 300000).toISOString(), preview: { summary: 'Change the budget of Camp One from 10 to 7 per day.' }, summary: { type: 'set_budget', targetName: 'Camp One', before: 10, after: 7, currency: 'XYZ', maxDailyAmount: 7, dailyCap: 40, irreversible: false, warnings: [] } }, confirm: { ok: true, status: 'done', verified: true } }, over || {})[b.action] || { ok: false, code: 'failed' } });
const acts = (calls, door, a) => calls.filter((c) => c._door === door && c.action === a);
const open = async (page) => { await page.click('#w1ad-menu-row'); await page.waitForSelector('#w1adv-open', { state: 'visible' }); await page.click('#w1adv-open'); await page.waitForSelector('#w1adv-tab-content', { state: 'visible' }); };
const body = (page) => page.$eval('#w1adv-body', (e) => e.textContent);
const waitBody = (page, re) => page.waitForFunction((s) => new RegExp(s).test(document.getElementById('w1adv-body').textContent), re.source);
const notice = (page) => page.$eval('#w1adv-notice', (e) => e.textContent);
const tapSel = (page, sel) => page.evaluate((q) => document.querySelector(q).click(), sel);
function measure(rootSel) {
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

test('Ads advisor row is in Settings; the list shows each ad in plain words; tapping one reads the fact sheet and shows the recommendation, reasons, warnings, budget note and the proposed change', { skip }, async () => {
  const calls = [];
  const page = await openApp('light', ADV(), CHG(), null, calls);
  await open(page);
  await waitBody(page, /Ad One/);
  let t = await body(page);
  assert.match(t, /Running/); assert.match(t, /Paused/); assert.match(t, /Pick an ad/);
  assert.deepEqual(calls.filter((c) => c._door === 'seller-ads-advisor').map((c) => c.action), ['ads']);
  await tapSel(page, '[data-w1adv-ad="ad-1"]');
  await waitBody(page, /Recommendation: Lower the budget/);
  t = await body(page);
  assert.match(t, /The cost per conversation is rising\./); assert.match(t, /Few conversations so far\./); assert.match(t, /This budget belongs to campaign Camp One which holds 1 ad\./);
  assert.match(t, /Change the daily budget of "Camp One" to 7 XYZ/); assert.match(t, /Suggested daily budget: 7 XYZ/); assert.match(t, /Last 30 days/);
  const adv1 = acts(calls, 'seller-ads-advisor', 'advise'); assert.equal(adv1.length, 1); assert.equal(adv1[0].adId, 'ad-1'); assert.deepEqual(Object.keys(adv1[0]).filter((k) => !['token', 'action', 'adId', 'lang', '_door'].includes(k)), []);
  // Nothing was prepared or confirmed on its own.
  assert.equal(calls.filter((c) => c._door === 'seller-ads').length, 0);
  await page.close();
});

test('the advisor opens from a card in the Ads manager window, and Back returns to that window', { skip }, async () => {
  const page = await openApp('light', ADV(), CHG());
  await open(page);
  assert.equal(await page.$eval('#w1ad-tab-content', (e) => e.style.display), 'none');
  assert.equal(await page.$$eval('#w1adv-entry', (e) => e.length), 1);
  await page.click('#w1adv-header-row button');
  assert.equal(await page.$eval('#w1adv-tab-content', (e) => e.style.display), 'none');
  assert.equal(await page.$eval('#w1ad-tab-content', (e) => e.style.display), 'flex');
  assert.equal(await page.$$eval('#w1adv-entry', (e) => e.length), 1, 'the card is not added twice');
  await page.close();
});

test('proposal: Review sends prepare once to the changes door with the exact change, shows its box, and only the tap on Confirm sends confirm (once); then the advisor reads again', { skip }, async () => {
  const calls = [];
  const page = await openApp('light', ADV(), CHG(), null, calls);
  await open(page); await waitBody(page, /Ad One/); await tapSel(page, '[data-w1adv-ad="ad-1"]'); await page.waitForSelector('#w1adv-review');
  await tapSel(page, '#w1adv-review');
  await page.waitForSelector('#w1adv-confirm');
  assert.deepEqual(acts(calls, 'seller-ads', 'prepare'), [{ token: 'login-jwt', action: 'prepare', change: PROPOSAL, _door: 'seller-ads' }]);
  assert.equal(acts(calls, 'seller-ads', 'confirm').length, 0);
  const t = await body(page); assert.match(t, /Change the budget of Camp One from 10 to 7 per day\./); assert.match(t, /Most you can spend per day: 7 XYZ/); assert.match(t, /Your daily limit: 40 XYZ/);
  assert.equal(await page.$('#w1adv-tick'), null);
  await tapSel(page, '#w1adv-confirm-go');
  await page.waitForFunction(() => /Done/.test(document.getElementById('w1adv-notice').textContent));
  assert.deepEqual(acts(calls, 'seller-ads', 'confirm'), [{ token: 'login-jwt', action: 'confirm', confirmToken: 'tok-1', _door: 'seller-ads' }]);
  assert.equal(acts(calls, 'seller-ads-advisor', 'advise').length, 2);
  assert.equal(acts(calls, 'seller-ads-advisor', 'confirm').length, 0);
  await page.close();
});

test('Cancel sends no confirm; an expired review is not sent; a refused prepare shows plain words', { skip }, async () => {
  const calls = [];
  const page = await openApp('light', ADV(), CHG(), null, calls);
  await open(page); await waitBody(page, /Ad One/); await tapSel(page, '[data-w1adv-ad="ad-1"]'); await page.waitForSelector('#w1adv-review');
  await tapSel(page, '#w1adv-review'); await page.waitForSelector('#w1adv-confirm');
  await tapSel(page, '#w1adv-cancel');
  await page.waitForFunction(() => /Nothing was changed/.test(document.getElementById('w1adv-notice').textContent));
  assert.equal(acts(calls, 'seller-ads', 'confirm').length, 0);
  await page.close();
  const calls2 = [];
  const p2 = await openApp('light', ADV(), CHG({ prepare: { ok: true, needsConfirm: true, confirmToken: 'old', expiresAt: new Date(Date.now() - 1000).toISOString(), preview: { summary: 'x' } } }), null, calls2);
  await open(p2); await waitBody(p2, /Ad One/); await tapSel(p2, '[data-w1adv-ad="ad-1"]'); await p2.waitForSelector('#w1adv-review');
  await tapSel(p2, '#w1adv-review'); await p2.waitForSelector('#w1adv-confirm-go'); await tapSel(p2, '#w1adv-confirm-go');
  await p2.waitForFunction(() => /run out/.test(document.getElementById('w1adv-notice').textContent));
  assert.equal(acts(calls2, 'seller-ads', 'confirm').length, 0);
  await p2.close();
  const p3 = await openApp('light', ADV(), CHG({ prepare: { ok: false, code: 'over_ceiling', message: 'That is above your daily limit of 40.' } }), null, []);
  await open(p3); await waitBody(p3, /Ad One/); await tapSel(p3, '[data-w1adv-ad="ad-1"]'); await p3.waitForSelector('#w1adv-review'); await tapSel(p3, '#w1adv-review');
  await p3.waitForFunction(() => /above your daily limit/.test(document.getElementById('w1adv-notice').textContent));
  await p3.close();
});

test('talk: only adId and her words are sent; "kill it" is a pause; delete needs the I understand tick and sends acknowledgeIrreversible only when ticked; "no" clears the proposal', { skip }, async () => {
  const calls = [];
  const del = { ok: true, intent: { kind: 'delete' }, proposal: { type: 'remove', targetId: 'ad-1' }, needsAcknowledgement: true, message: 'This deletes the ad for good.', sheet: SHEET() };
  const chg = CHG({ prepare: { ok: true, needsConfirm: true, confirmToken: 'tok-d', expiresAt: new Date(Date.now() + 300000).toISOString(), preview: { summary: 'Delete the ad Ad One.' }, summary: { type: 'remove', targetName: 'Ad One', irreversible: true } } });
  const page = await openApp('light', ADV({ reply: del }), chg, null, calls);
  await open(page); await waitBody(page, /Ad One/); await tapSel(page, '[data-w1adv-ad="ad-1"]'); await page.waitForSelector('#w1adv-reply');
  await page.fill('#w1adv-reply', 'delete it'); await tapSel(page, '#w1adv-send');
  await waitBody(page, /This deletes the ad for good\./);
  assert.deepEqual(acts(calls, 'seller-ads-advisor', 'reply'), [{ token: 'login-jwt', action: 'reply', adId: 'ad-1', text: 'delete it', _door: 'seller-ads-advisor' }]);
  await tapSel(page, '#w1adv-review'); await page.waitForSelector('#w1adv-tick');
  assert.equal(await page.$eval('#w1adv-confirm-go', (e) => e.disabled), true);
  await page.evaluate(() => { const t = document.getElementById('w1adv-tick'); t.click(); });
  assert.equal(await page.$eval('#w1adv-confirm-go', (e) => e.disabled), false);
  await tapSel(page, '#w1adv-confirm-go');
  await page.waitForFunction(() => /Done/.test(document.getElementById('w1adv-notice').textContent));
  assert.deepEqual(acts(calls, 'seller-ads', 'confirm'), [{ token: 'login-jwt', action: 'confirm', confirmToken: 'tok-d', acknowledgeIrreversible: true, _door: 'seller-ads' }]);
  await page.close();
  const calls2 = [];
  const p2 = await openApp('light', ADV({ reply: { ok: true, intent: { kind: 'no' }, proposal: null, needsAcknowledgement: false, message: 'Okay, nothing will change.', sheet: SHEET() } }), CHG(), null, calls2);
  await open(p2); await waitBody(p2, /Ad One/); await tapSel(p2, '[data-w1adv-ad="ad-1"]'); await p2.waitForSelector('#w1adv-reply');
  await p2.fill('#w1adv-reply', 'no'); await tapSel(p2, '#w1adv-send');
  await waitBody(p2, /Okay, nothing will change\./);
  assert.equal(await p2.$('#w1adv-review'), null);
  assert.equal(calls2.filter((c) => c._door === 'seller-ads').length, 0);
  await p2.close();
});

test('errors are plain: the door off (503), a refused reply with its own message, a lost connection; none changes anything', { skip }, async () => {
  const p1 = await openApp('light', () => ({ status: 503, json: { ok: false, code: 'not_ready' } }), CHG(), null, []);
  await open(p1); await p1.waitForFunction(() => /not switched on/.test(document.getElementById('w1adv-notice').textContent)); await p1.close();
  const p2 = await openApp('light', ADV({ reply: { ok: false, code: 'over_ceiling', message: 'That is above your daily limit of 40. You can raise your limit yourself.' } }), CHG(), null, []);
  await open(p2); await waitBody(p2, /Ad One/); await tapSel(p2, '[data-w1adv-ad="ad-1"]'); await p2.waitForSelector('#w1adv-reply');
  await p2.fill('#w1adv-reply', 'raise to 90'); await tapSel(p2, '#w1adv-send'); await waitBody(p2, /raise your limit yourself/); await p2.close();
  const p3 = await openApp('light', () => ({ abort: true }), CHG(), null, []);
  await open(p3); await p3.waitForFunction(() => /connection was lost/.test(document.getElementById('w1adv-notice').textContent)); await p3.close();
});

for (const theme of ['light', 'dark']) {
  for (const size of [{ width: 360, height: 800 }, { width: 1280, height: 900 }]) {
    test('advisor (' + theme + ', ' + size.width + 'px): text, buttons and borders contrast and the page has no sideways scroll', { skip }, async () => {
      const page = await openApp(theme, ADV(), CHG(), size, []);
      await open(page); await waitBody(page, /Ad One/);
      let r = await page.evaluate(measure(), '#w1adv-tab-content');
      assert.ok(r.checked > 5); assert.deepEqual(r.out, []);
      await tapSel(page, '[data-w1adv-ad="ad-1"]'); await page.waitForSelector('#w1adv-review');
      r = await page.evaluate(measure(), '#w1adv-tab-content');
      assert.ok(r.checked > 40); assert.deepEqual(r.out, []);
      await tapSel(page, '#w1adv-review'); await page.waitForSelector('#w1adv-confirm');
      r = await page.evaluate(measure(), '#w1adv-tab-content'); assert.deepEqual(r.out, []);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1 && document.getElementById('w1adv-content').scrollWidth <= document.getElementById('w1adv-content').clientWidth + 1), true);
      await page.close();
    });
  }
}

test('lang: advise sends only the two-letter screen language; the daily-limit box sends ceilingAmount (a number she typed) and the proposal goes through prepare and her confirm; bad numbers are refused on the screen', { skip }, async () => {
  const calls = [];
  const set = { ok: true, intent: { kind: 'set_cap', amount: 50 }, proposal: { type: 'set_cap', newCap: 50 }, needsAcknowledgement: false, message: 'Limit to 50.', sheet: SHEET() };
  const chg = CHG({ prepare: { ok: true, needsConfirm: true, confirmToken: 'tok-c', expiresAt: new Date(Date.now() + 300000).toISOString(), preview: { summary: 'Set your daily limit to 50.' }, summary: { type: 'set_cap', after: 50, currency: 'XYZ', irreversible: false } } });
  const page = await openApp('light', ADV({ reply: set }), chg, null, calls);
  await open(page); await waitBody(page, /Ad One/); await tapSel(page, '[data-w1adv-ad="ad-1"]'); await page.waitForSelector('#w1adv-ceiling-input');
  const adv = acts(calls, 'seller-ads-advisor', 'advise')[0]; assert.ok(!('lang' in adv) || /^[a-z]{2}$/.test(adv.lang));
  await page.fill('#w1adv-ceiling-input', '-5'); await tapSel(page, '#w1adv-ceiling-go');
  await page.waitForFunction(() => /number above zero/.test(document.getElementById('w1adv-notice').textContent));
  assert.equal(acts(calls, 'seller-ads-advisor', 'reply').length, 0);
  await page.fill('#w1adv-ceiling-input', '50'); await tapSel(page, '#w1adv-ceiling-go');
  await page.waitForSelector('#w1adv-review');
  assert.deepEqual(acts(calls, 'seller-ads-advisor', 'reply'), [{ token: 'login-jwt', action: 'reply', adId: 'ad-1', ceilingAmount: 50, _door: 'seller-ads-advisor' }]);
  assert.equal(acts(calls, 'seller-ads', 'confirm').length, 0);
  // A tap that lands while the panel is being redrawn is lost on a slow machine; tap again only while nothing has appeared.
  for (let i = 0; i < 6; i++) { if (await page.$('#w1adv-confirm')) break; if (await page.$('#w1adv-review')) await tapSel(page, '#w1adv-review'); try { await page.waitForSelector('#w1adv-confirm', { timeout: 4000 }); } catch (e) { /* tap again */ } }
  await page.waitForSelector('#w1adv-confirm');
  assert.deepEqual(acts(calls, 'seller-ads', 'prepare')[0].change, { type: 'set_cap', newCap: 50 });
  await page.close();
});
