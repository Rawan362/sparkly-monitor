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
  assert.ok(/const W1_SU = \{ flag: false,/.test(block), 'switch OFF');
  assert.equal(/innerHTML|localStorage|sessionStorage|console\./.test(block), false);
  assert.ok(Number((fs.readFileSync(path.join(root, 'sw.js'), 'utf8').match(/sparkly-shell-v(\d+)'/) || [])[1]) >= 341);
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
    signupPreview: { ok: true, preview: { kind: 'form', fields: (Object.keys(b.details || {})).map((k) => ({ name: k, label: k, value: /pass/i.test(k) ? '********' : b.details[k] })), line: 'To activate your account, Fast Ship\'s admin receives your username, password and our server address.', companyNeedsAddress: { value: 'Relay street 1', via: 'relay' }, nothingSentYet: true } },
    signupConfirm: { ok: true, sent: true, alreadySent: false, deliveryStatus: 'accepted' },
    signupDelivery: { ok: true, deliveryStatus: 'delivered' }
  }[b.action]) || { ok: false, error: 'bad_action', message: 'x' } };
};
async function openApp(answer, calls, flag) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } });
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
  assert.equal(await page.$eval('#w1su-line', (e) => e.textContent), 'To activate your account, Fast Ship\'s admin receives your username, password and our server address.', 'ONE plain line');
  assert.match(t, /My Shop/); assert.doesNotMatch(t, /pw-123456/, 'a secret value is never shown back'); assert.doesNotMatch(t, /\$|cost|price/i, 'no cost is shown (the door sends none)');
  assert.equal(await page.$eval('#w1su-card', (e) => !!e.closest('[role="alert"]') || e.getAttribute('role') === 'alert'), false, 'not a warning banner');
  assert.equal(await page.$$eval('#w1su-card button', (b) => b.filter((x) => x.textContent === 'Confirm').length), 1, 'ONE Confirm');
  assert.equal(await page.$eval('#w1su-confirm', (b) => b.disabled), false);
  assert.equal(acts(calls, 'signupConfirm').length, 0, 'nothing is sent before the tap');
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

// ---- Admin view only: the "Shipping settings" window ----
const ADM = (over) => base_answers(Object.assign({
  adminContactList: { json: { ok: true, contacts: [{ kind: 'carrier_admin', carrierKey: 'api.carrier.test', number: '964***1234', at: '2030-01-02T00:00:00Z' }] } },
  adminContactPropose: (b) => ({ json: { ok: true, needsConfirm: true, confirmToken: 'ct-1', change: { kind: b.kind, carrierKey: b.carrierKey || '', current: '964***1234', next: '964***9999' } } }),
  adminContactConfirm: { json: { ok: true, saved: true } }
}, over || {}));
const wrapAnswers = (f) => (b) => { const a = f(b); return a && a.json ? a : { json: a.json || a }; };
async function openAdmin(over, calls, flag, adm) {
  const page = await openApp(typeof over === 'function' ? over : wrapAnswers((b) => { const o = (over || {})[b.action]; return o ? (typeof o === 'function' ? o(b) : o) : base_answers()(b); }), calls, flag);
  await page.evaluate((a) => { W1_ADM.on = !!a; document.getElementById('w1adm-tab-content'); }, !!adm);
  return page;
}

test('Shipping settings: not offered to a seller or with the switch OFF; w1SaOpen refuses and sends nothing', { skip }, async () => {
  for (const [flag, adm] of [[false, true], [true, false], [false, false]]) {
    const calls = []; const page = await openAdmin(ADM(), calls, flag, adm);
    assert.equal(await page.evaluate(() => window.w1SaOpen()), false);
    assert.equal(await page.$('#w1sa'), null);
    assert.equal(calls.filter((c) => /^adminContact/.test(c.action)).length, 0);
    await page.close();
  }
});

test('Shipping settings: list, change, "Are you sure?", confirm sends the token; close X and Done both close; no raw number echoed besides the masked one', { skip }, async () => {
  const calls = []; const page = await openAdmin({
    adminContactList: { json: { ok: true, contacts: [{ kind: 'carrier_admin', carrierKey: 'api.carrier.test', number: '964***1234', at: '2030-01-02T00:00:00Z' }] } },
    adminContactPropose: (b) => ({ json: { ok: true, needsConfirm: true, confirmToken: 'ct-1', change: { kind: b.kind, carrierKey: b.carrierKey || '', current: '964***1234', next: '964***9999' } } }),
    adminContactConfirm: { json: { ok: true, saved: true } }
  }, calls, true, true);
  assert.equal(await page.evaluate(() => window.w1SaOpen()), true);
  await waitSel(page, '#w1sa-change-0');
  assert.match(await page.$eval('#w1sa-wrap', (e) => e.textContent), /api\.carrier\.test admin WhatsApp number[\s\S]*964\*\*\*1234/);
  await tap(page, '#w1sa-change-0'); await waitSel(page, '#w1sa-value');
  await page.evaluate(() => { const e = document.getElementById('w1sa-value'); e.value = '9647700009999'; });
  await tap(page, '#w1sa-review'); await waitSel(page, '#w1sa-yes');
  assert.equal(acts(calls, 'adminContactConfirm').length, 0, 'nothing saved before the answer');
  assert.match(await page.$eval('#w1sa-wrap', (e) => e.textContent), /Are you sure\?[\s\S]*964\*\*\*9999/);
  assert.deepEqual(acts(calls, 'adminContactPropose').map((c) => [c.kind, c.carrierKey, c.value]), [['carrier_admin', 'api.carrier.test', '9647700009999']]);
  await page.evaluate(() => { const b = document.getElementById('w1sa-yes'); b.click(); b.click(); });
  await page.waitForFunction(() => /Saved\./.test(document.getElementById('w1sa-msg').textContent));
  assert.deepEqual(acts(calls, 'adminContactConfirm').map((c) => c.confirmToken), ['ct-1'], 'one confirm only');
  assert.doesNotMatch(await page.evaluate(() => document.getElementById('w1sa').textContent), /9647700009999/);
  await tap(page, '#w1sa-x'); assert.equal(await page.$('#w1sa'), null);
  await page.evaluate(() => window.w1SaOpen()); await waitSel(page, '#w1sa-done'); await tap(page, '#w1sa-done'); assert.equal(await page.$('#w1sa'), null);
  await page.close();
});

test('Shipping settings: refusals and a door that is off show plain words and change nothing; bad input is stopped before sending', { skip }, async () => {
  const calls = []; const page = await openAdmin({
    adminContactList: { json: { ok: true, contacts: [] } },
    adminContactPropose: { json: { ok: false, code: 'admin_contacts_bad', message: 'x' } }
  }, calls, true, true);
  await page.evaluate(() => window.w1SaOpen()); await waitSel(page, '#w1sa-platform');
  await tap(page, '#w1sa-platform'); await waitSel(page, '#w1sa-value');
  await page.evaluate(() => { document.getElementById('w1sa-value').value = 'abc'; }); await tap(page, '#w1sa-review');
  assert.match(await page.$eval('#w1sa-msg', (e) => e.textContent), /Digits only/); assert.equal(acts(calls, 'adminContactPropose').length, 0);
  await page.evaluate(() => { document.getElementById('w1sa-value').value = '123456789012'; }); await tap(page, '#w1sa-review');
  await page.waitForFunction(() => /not valid/.test(document.getElementById('w1sa-msg').textContent));
  assert.equal(acts(calls, 'adminContactConfirm').length, 0);
  await page.close();
  const c2 = []; const p2 = await openAdmin({ adminContactList: { status: 503, json: { ok: false } } }, c2, true, true);
  await p2.evaluate(() => window.w1SaOpen()); await p2.waitForFunction(() => /Not available yet\. Nothing was changed\./.test(document.getElementById('w1sa-msg').textContent));
  await p2.close();
});

test('Shipping settings: fits at 360 and 1280, light and dark, no sideways scroll, 44 px controls', { skip }, async () => {
  for (const w of [360, 1280]) for (const theme of ['light', 'dark']) {
    const calls = []; const page = await openAdmin(ADM(), calls, true, true);
    await page.setViewportSize({ width: w, height: 800 });
    await page.evaluate((t) => { document.documentElement.setAttribute('data-theme', t); return window.w1SaOpen(); }, theme); await waitSel(page, '#w1sa-change-0');
    const r = await page.evaluate(() => ({ sx: document.documentElement.scrollWidth > innerWidth, small: [...document.querySelectorAll('#w1sa button')].filter((b) => b.getBoundingClientRect().height < 43.5 || b.getBoundingClientRect().width < 43.5).map((b) => b.id || b.textContent) }));
    assert.equal(r.sx, false); assert.deepEqual(r.small, []);
    await page.close();
  }
});

test('Shipping settings: the row shows in the admin Settings only with the switch on', { skip }, async () => {
  assert.ok(/id = 'w1adm-shipping'/.test(html) && /W1_SU\.flag/.test(html.slice(html.indexOf('w1AdmDrawRows = function') - 200, html.indexOf('w1AdmDrawRows = function') + 600)));
});
