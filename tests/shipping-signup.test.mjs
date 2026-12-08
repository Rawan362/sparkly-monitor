// Run with:  node --test tests/shipping-signup.test.mjs
// Shipping connect: "Use my existing account" or "Make a new one" (behind a switch that is OFF), then the sign-up details and ONE preview card.
// The door is faked (nothing leaves the test). The door's confirm step, company replies and the waiting-for-activation state are not built yet: nothing here calls them.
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

test('the new block and this file are ASCII, the switch is OFF, text goes in with textContent only, no call for a step the door does not have', () => {
  assert.equal([...fs.readFileSync(fileURLToPath(import.meta.url), 'utf8')].filter((c) => c.charCodeAt(0) > 127).length, 0);
  const a = html.indexOf('w1-shipping-signup:js:start'), b = html.indexOf('w1-shipping-signup:js:end');
  assert.ok(a > 0 && b > a);
  const block = html.slice(a, b);
  assert.equal(/[^\x00-\x7f]/.test(block), false);
  assert.ok(/const W1_SU = \{ flag: false, confirmWired: false,/.test(block), 'switch OFF');
  assert.equal(/innerHTML|localStorage|sessionStorage|console\./.test(block), false);
  assert.equal(/signupConfirm|activation/i.test(block.replace(/\/\/.*$/gm, '').replace(/waiting-for-activation/g, '')), false, 'no call for confirm or activation');
  assert.ok(Number((fs.readFileSync(path.join(root, 'sw.js'), 'utf8').match(/sparkly-shell-v(\d+)'/) || [])[1]) >= 339);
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

const HR = { version: 1, hosts: ['api.carrier.test'], credentialHosts: ['api.carrier.test'], credentials: [{ name: 'apiKey', label: 'API key' }], notInDocument: [], token: 'host-tok', expiresAt: '2030-01-01T00:00:00Z' };
const SIGNUP = { ok: true, choice: 'new', signup: { kind: 'form', fields: [{ name: 'company', label: 'Business name', required: true }, { name: 'phone', label: 'Phone', required: true }, { name: 'password', label: 'Password', required: true }, { name: 'note', label: 'Note', required: false }] }, needsServerAddress: true, nextStep: 'signup_preview' };
const base_answers = (over) => (b) => {
  if (over && over[b.action]) { const o = over[b.action]; return typeof o === 'function' ? o(b) : o; }
  return { json: ({
    list: { ok: true, connections: [] },
    carriers: { ok: true, country: 'IQ', carriers: [{ id: 'c-fast', name: 'Fast Ship', route: 'api', status: 'pending' }] },
    start: { ok: true, connection: { id: 'cc', label: b.label, route: b.route, state: 'draft' } },
    useCarrier: { ok: true, shared: true, carrier: { id: 'c-fast', name: 'Fast Ship', status: 'pending' }, version: 1, state: 'needs_info', hostReview: HR, missing: ['apiKey'] },
    accountChoice: b.choice === 'existing' ? { ok: true, choice: 'existing', nextStep: 'confirm_hosts' } : SIGNUP,
    signupPreview: { ok: true, preview: { kind: 'form', fields: (Object.keys(b.details || {})).map((k) => ({ name: k, label: k, value: b.details[k] })), companyNeedsAddress: { value: 'Relay street 1', via: 'relay' }, nothingSentYet: true } }
  }[b.action]) || { ok: false, error: 'bad_action', message: 'x' } };
};
async function openApp(answer, calls, flag) {
  const page = await browser.newPage({ viewport: { width: 420, height: 900 } });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (/\/webhook\/shipping-connect$/.test(u)) {
      const body = JSON.parse(route.request().postData() || '{}'); calls.push(body);
      const a = answer(body);
      return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json || {}) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' });
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(800);
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      await page.evaluate((f) => {
        SELLER_CHAT_ID = 'seller-test'; document.getElementById('app').style.display = 'flex';
        document.getElementById('business-tab-content').style.display = 'flex'; document.getElementById('w1sh-tab-content').style.display = 'flex';
        window.getValidAuthToken = async () => 'login-jwt'; W1_SU.flag = f;
      }, !!flag);
      break;
    } catch (e) { if (attempt === 5) throw e; await page.waitForTimeout(500); }
  }
  await page.evaluate(() => w1ScLoad());
  return page;
}
const acts = (calls, a) => calls.filter((c) => c.action === a);
const waitSel = (page, sel) => page.waitForSelector(sel, { state: 'attached', timeout: 5000 });
const pick = (page) => page.evaluate(() => { const b = [...document.querySelectorAll('[data-w1-sc]')].find((x) => x.textContent === 'Fast Ship'); b.click(); });
const tap = (page, sel) => page.evaluate((q) => document.querySelector(q).click(), sel);
const cardText = (page) => page.$eval('#w1-sc-card', (e) => e.textContent);
const fillF = (page, i, v) => page.evaluate(([n, x]) => { const e = document.getElementById('w1su-f-' + n); e.value = x; e.dispatchEvent(new Event('input')); }, [i, v]);

test('switch OFF: picking a company goes on exactly as before and the two new actions are never sent', { skip }, async () => {
  const calls = []; const page = await openApp(base_answers(), calls, false);
  await pick(page);
  await page.waitForFunction(() => /address of the shipping company you picked/.test(document.getElementById('w1-sc-card').textContent));
  assert.equal(await page.$('#w1su-existing'), null);
  assert.equal(calls.filter((c) => c.action === 'accountChoice' || c.action === 'signupPreview').length, 0);
  await page.close();
});

test('switch ON: after the company is chosen, one question with two answers; "Use my existing account" sends accountChoice once and goes on with the door\'s nextStep', { skip }, async () => {
  const calls = []; const page = await openApp(base_answers(), calls, true);
  await pick(page); await waitSel(page, '#w1su-existing');
  assert.match(await cardText(page), /Do you already have an account with this shipping company\?/);
  assert.equal(await page.$eval('#w1su-new', (b) => b.textContent), 'Make a new one');
  await page.evaluate(() => { const b = document.getElementById('w1su-existing'); b.click(); b.click(); });
  await page.waitForFunction(() => !document.getElementById('w1su-existing'));
  assert.deepEqual(acts(calls, 'accountChoice'), [{ token: 'login-jwt', action: 'accountChoice', connectionId: 'cc', choice: 'existing' }]);
  assert.equal(calls.some((c) => c.action === 'seller_id' || 'seller_id' in c), false, 'no seller id');
  await page.close();
});

test('"Make a new one": the door\'s fields, secret-looking ones in a secure box, required ones checked before anything is sent, ONE preview card, nothing sent yet, Confirm off', { skip }, async () => {
  const calls = []; const page = await openApp(base_answers(), calls, true);
  await pick(page); await waitSel(page, '#w1su-new'); await tap(page, '#w1su-new');
  await waitSel(page, '#w1su-f-0');
  assert.equal(await page.$$eval('#w1-sc-card input', (i) => i.length), 4);
  assert.equal(await page.$eval('#w1su-f-2', (i) => i.type), 'password');
  assert.equal(await page.$eval('#w1su-f-0', (i) => i.type), 'text');
  await tap(page, '#w1su-preview');
  assert.match(await page.$eval('#w1-sc-msg', (e) => e.textContent), /Please fill in: Business name, Phone, Password/);
  assert.equal(acts(calls, 'signupPreview').length, 0, 'nothing is sent until the required details are typed');
  await fillF(page, 0, 'My Shop'); await fillF(page, 1, '0770000000'); await fillF(page, 2, 'pw-123456');
  await tap(page, '#w1su-preview'); await waitSel(page, '#w1su-card');
  assert.deepEqual(acts(calls, 'signupPreview'), [{ token: 'login-jwt', action: 'signupPreview', connectionId: 'cc', details: { company: 'My Shop', phone: '0770000000', password: 'pw-123456' } }]);
  const t = await page.$eval('#w1su-card', (e) => e.textContent);
  assert.match(t, /Check before anything is sent/); assert.match(t, /My Shop/); assert.match(t, /Nothing has been sent to the company yet\./);
  assert.match(t, /Relay street 1 \(a relay address\)/); assert.doesNotMatch(t, /pw-123456/, 'a secret value is never shown back');
  assert.equal(await page.$$eval('#w1su-card button', (b) => b.filter((x) => x.textContent === 'Confirm').length), 1, 'ONE Confirm');
  assert.equal(await page.$eval('#w1su-confirm', (b) => b.disabled), true);
  await page.evaluate(() => document.getElementById('w1su-confirm').click());
  await page.waitForTimeout(200);
  assert.deepEqual([...new Set(calls.map((c) => c.action))].filter((a) => !['list', 'carriers', 'start', 'useCarrier', 'accountChoice', 'signupPreview'].includes(a)), [], 'no other action was sent');
  await tap(page, '#w1su-edit'); await waitSel(page, '#w1su-f-0');
  assert.equal(await page.$eval('#w1su-f-0', (i) => i.value), 'My Shop', 'Edit keeps what was typed');
  await page.close();
});

const newFlow = async (over) => { const calls = []; const page = await openApp(base_answers(over), calls, true); await pick(page); await waitSel(page, '#w1su-new'); await tap(page, '#w1su-new'); return { page, calls }; };
const typed = async (page) => { await waitSel(page, '#w1su-f-0'); await fillF(page, 0, 'A'); await fillF(page, 1, 'B'); await fillF(page, 2, 'C'); await tap(page, '#w1su-preview'); };

test('refusal: signup_not_offered hides "Make a new one" and says to use the existing account', { skip }, async () => {
  const { page } = await newFlow({ accountChoice: (b) => (b.choice === 'new' ? { json: { ok: false, error: 'signup_not_offered', message: 'x' } } : { json: { ok: true, nextStep: 'confirm_hosts' } }) });
  await page.waitForFunction(() => !document.getElementById('w1su-new'));
  assert.match(await cardText(page), /This company has no sign-up here\. Use your existing account\./);
  assert.equal(await page.$('#w1su-existing') !== null, true); await page.close();
});

test('refusal: details_missing names the fields in words', { skip }, async () => {
  const { page } = await newFlow({ signupPreview: { json: { ok: false, error: 'details_missing', missing: ['phone'] } } });
  await typed(page);
  await page.waitForFunction(() => /Please fill in: Phone/.test(document.getElementById('w1-sc-msg').textContent)); await page.close();
});

test('refusal: signup_address_missing is said in plain words and nothing is sent', { skip }, async () => {
  const { page } = await newFlow({ signupPreview: { json: { ok: false, error: 'signup_address_missing', message: 'x' } } });
  await typed(page);
  await page.waitForFunction(() => /needs an address first\. Nothing was sent\./.test(document.getElementById('w1-sc-msg').textContent)); await page.close();
});

test('a door that is off (503): tapping an answer drops the question and the usual steps go on', { skip }, async () => {
  const calls = []; const page = await openApp(base_answers({ accountChoice: { status: 503, json: {} } }), calls, true);
  await pick(page); await waitSel(page, '#w1su-existing'); await tap(page, '#w1su-existing');
  await page.waitForFunction(() => /address of the shipping company you picked/.test((document.getElementById('w1-sc-card') || {}).textContent || ''), null, { timeout: 5000 });
  assert.equal(await page.$('#w1su-existing'), null);
  await page.close();
});

for (const theme of ['light', 'dark']) for (const w of [360, 1280]) {
  test('layout ' + theme + ' ' + w + ': no sideways scroll, 44 px answers and fields', { skip }, async () => {
    const calls = []; const page = await openApp(base_answers(), calls, true);
    await page.setViewportSize({ width: w, height: 800 }); await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
    await pick(page); await waitSel(page, '#w1su-new'); await tap(page, '#w1su-new'); await waitSel(page, '#w1su-f-0');
    const g = await page.evaluate(() => { const c = document.getElementById('w1sh-content'); const hs = [...document.querySelectorAll('#w1-sc-card button, #w1-sc-card input')].map((e) => e.getBoundingClientRect().height); return { sw: c.scrollWidth, cw: c.clientWidth, hs, dw: document.documentElement.scrollWidth, iw: innerWidth }; });
    assert.ok(g.sw <= g.cw + 1 && g.dw <= g.iw + 1, JSON.stringify(g));
    assert.ok(g.hs.length >= 6 && g.hs.every((h) => h >= 43.5), 'controls ' + JSON.stringify(g.hs));
    await page.close();
  });
}
