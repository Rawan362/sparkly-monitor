// Run with:  node --test tests/connect-by-api.test.mjs
// Connect by API (switch OFF, not placed on any screen): the Meta token only in a password field, sent on each call, never kept, cleared on close;
// last 4 digits only. The door (backend PR 513) is faked by the test: nothing leaves the test, no real token or number is used.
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

test('the new blocks and this file are ASCII; the switch is OFF; nothing is stored; text goes in with textContent; nothing on any screen calls the window', () => {
  assert.equal([...fs.readFileSync(fileURLToPath(import.meta.url), 'utf8')].filter((c) => c.charCodeAt(0) > 127).length, 0);
  for (const k of ['css', 'js']) {
    const a = html.indexOf('w1-connect-by-api:' + k + ':start'), b = html.indexOf('w1-connect-by-api:' + k + ':end');
    assert.ok(a > 0 && b > a, k); assert.equal(/[^\x00-\x7f]/.test(html.slice(a, b)), false, k);
  }
  const a = html.indexOf('w1-connect-by-api:js:start'), b = html.indexOf('w1-connect-by-api:js:end');
  const js = html.slice(a, b);
  assert.ok(/const W1_CBA = \{ flag: false,/.test(js));
  assert.equal(/localStorage|sessionStorage|indexedDB|console\./.test(js), false);
  assert.equal((js.match(/innerHTML/g) || []).length, 1, 'only the fixed close icon');
  assert.equal(html.split('w1CbaOpen').length - 1, js.split('w1CbaOpen').length - 1, 'no other code calls w1CbaOpen');
  assert.ok(Number((fs.readFileSync(path.join(root, 'sw.js'), 'utf8').match(/sparkly-shell-v(\d+)'/) || [])[1]) >= 340);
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

const META = 'EAAfaketokenvalue1234567890';
const answers = (over) => (b) => {
  if (over && over[b.action]) return typeof over[b.action] === 'function' ? over[b.action](b) : over[b.action];
  return { json: ({
    check: { success: true, wabaName: 'My Shop', wabaIdLast4: '4321', numbers: [{ idLast4: '1111', numberLast4: '2222' }] },
    addNumber: { success: true, phoneNumberId: '999000111222', phoneNumberIdLast4: '1222', numberLast4: '0000' },
    requestCode: { success: true, requested: true },
    verifyCode: { success: true, verified: true },
    register: { success: true, connected: true, phoneNumberIdLast4: '1222', wabaIdLast4: '4321', numberLast4: '0000' },
    useTestNumber: { success: true, connected: true, testNumber: true, numberLast4: '5555', note: 'Meta test number: its access token expires in about 24 hours, and the test number can message only up to 5 verified recipients.' }
  }[b.action]) || { success: false, error: 'x', code: 'bad_request' } };
};
async function open(answer, calls, flag, size) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: size || { width: 420, height: 900 } });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (/\/webhook\/connect-by-api$/.test(u)) {
      const body = JSON.parse(route.request().postData() || '{}'); calls.push(body);
      const a = answer(body);
      return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json || {}) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' });
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(800);
  for (let i = 0; i < 6; i++) {
    try { await page.evaluate((f) => { SELLER_CHAT_ID = 'seller-test'; window.getValidAuthToken = async () => 'login-jwt'; W1_CBA.flag = f; }, !!flag); break; }
    catch (e) { if (i === 5) throw e; await page.waitForTimeout(500); }
  }
  return page;
}
const tap = (page, sel) => page.evaluate((q) => document.querySelector(q).click(), sel);
const waitSel = (page, sel) => page.waitForSelector(sel, { state: 'attached', timeout: 5000 });
const fill = (page, id, v) => page.evaluate(([i, x]) => { const e = document.getElementById(i); e.value = x; e.dispatchEvent(new Event('input')); }, [id, v]);
const acts = (calls) => calls.map((c) => c.action);
const say = (page) => page.$eval('#w1cba-msg', (e) => e.textContent);

test('switch OFF: the window does not open and nothing is sent', { skip }, async () => {
  const calls = []; const page = await open(answers(), calls, false);
  assert.equal(await page.evaluate(() => w1CbaOpen()), false);
  assert.equal(await page.$('#w1cba'), null); assert.equal(calls.length, 0); await page.close();
});

test('own number, the whole path: check, add, code by SMS, verify, PIN, register; the token only in a password field, sent on each call, never shown, never stored; last 4 only', { skip }, async () => {
  const calls = []; const page = await open(answers(), calls, true);
  assert.equal(await page.evaluate(() => w1CbaOpen()), true);
  await tap(page, '#w1cba-own'); await waitSel(page, '#w1cba-token');
  assert.equal(await page.$eval('#w1cba-token', (e) => e.type), 'password');
  await tap(page, '#w1cba-check'); assert.match(await say(page), /digits only/, 'the account id must be typed first');
  await fill(page, 'w1cba-waba', '123456789012'); await tap(page, '#w1cba-check');
  await page.waitForTimeout(300); assert.equal(calls.length, 0, 'no token, no call'); assert.match(await say(page), /Type your Meta access token first/);
  await fill(page, 'w1cba-token', META); await tap(page, '#w1cba-check'); await waitSel(page, '#w1cba-addnew');
  let t = await page.$eval('#w1cba-wrap', (e) => e.textContent);
  assert.match(t, /Account: My Shop/); assert.match(t, /2222/); assert.equal(t.includes(META), false);
  await tap(page, '#w1cba-addnew'); await waitSel(page, '#w1cba-number');
  await fill(page, 'w1cba-number', '+15550001234'); await fill(page, 'w1cba-cc', '44'); await fill(page, 'w1cba-vname', 'My Shop');
  await tap(page, '#w1cba-add'); await page.waitForTimeout(200);
  assert.match(await say(page), /start with a plus and the country code/); assert.equal(acts(calls).includes('addNumber'), false, 'a number that does not start with the country code is not sent');
  await fill(page, 'w1cba-cc', '1'); await tap(page, '#w1cba-add'); await waitSel(page, '#w1cba-sms');
  await tap(page, '#w1cba-sms'); await waitSel(page, '#w1cba-code');
  assert.equal(await page.$eval('#w1cba-code', (e) => e.type), 'password');
  await fill(page, 'w1cba-code', '12'); await tap(page, '#w1cba-verify'); await page.waitForTimeout(200); assert.equal(acts(calls).includes('verifyCode'), false, 'a short code is not sent');
  await fill(page, 'w1cba-code', '123456'); await tap(page, '#w1cba-verify'); await waitSel(page, '#w1cba-pin');
  assert.equal(await page.$eval('#w1cba-pin', (e) => e.type), 'password');
  await fill(page, 'w1cba-pin', '654321'); await tap(page, '#w1cba-register'); await waitSel(page, '#w1cba-wrap .ok');
  assert.deepEqual(acts(calls), ['check', 'addNumber', 'requestCode', 'verifyCode', 'register']);
  for (const c of calls) { assert.equal(c.token, 'login-jwt'); assert.equal(c.seller_id, 'seller-test'); assert.equal(c.accessToken, META); }
  assert.deepEqual(calls[1], { action: 'addNumber', seller_id: 'seller-test', token: 'login-jwt', accessToken: META, wabaId: '123456789012', number: '+15550001234', countryCode: '1', verifiedName: 'My Shop' });
  assert.equal(calls[2].phoneNumberId, '999000111222'); assert.equal(calls[2].method, 'SMS'); assert.equal(calls[4].pin, '654321');
  t = await page.$eval('#w1cba-wrap', (e) => e.textContent); assert.match(t, /Connected\. Number ending in 0000\./);
  const dump = await page.evaluate(() => document.body.textContent + JSON.stringify(localStorage) + JSON.stringify(sessionStorage) + JSON.stringify(W1_CBA));
  assert.equal(dump.includes(META), false, 'the token is nowhere in the page, storage or state'); assert.equal(dump.includes('654321'), false, 'the PIN is not kept'); assert.equal(dump.includes('123456\"'), false);
  await tap(page, '#w1cba-done'); assert.equal(await page.$('#w1cba'), null);
  assert.equal(await page.evaluate(() => W1_CBA.pnid + W1_CBA.waba + W1_CBA.step), 'mode', 'closing clears what was kept');
  await page.evaluate(() => w1CbaOpen()); await tap(page, '#w1cba-own'); await waitSel(page, '#w1cba-token');
  assert.equal(await page.$eval('#w1cba-token', (e) => e.value), ''); await page.close();
});

test('an account id that is already added: its phone number id is typed (never listed in full), then the code steps', { skip }, async () => {
  const calls = []; const page = await open(answers(), calls, true);
  await page.evaluate(() => w1CbaOpen()); await tap(page, '#w1cba-own'); await waitSel(page, '#w1cba-token');
  await fill(page, 'w1cba-token', META); await fill(page, 'w1cba-waba', '123456789012'); await tap(page, '#w1cba-check'); await waitSel(page, '#w1cba-useold');
  await tap(page, '#w1cba-useold'); await waitSel(page, '#w1cba-pnid'); await fill(page, 'w1cba-pnid', '77'); await tap(page, '#w1cba-usethis');
  assert.match(await say(page), /digits only/);
  await fill(page, 'w1cba-pnid', '555000111222'); await tap(page, '#w1cba-usethis'); await waitSel(page, '#w1cba-voice');
  await tap(page, '#w1cba-voice'); await waitSel(page, '#w1cba-code');
  assert.deepEqual(calls.filter((c) => c.action === 'requestCode').map((c) => [c.phoneNumberId, c.method]), [['555000111222', 'VOICE']]); await page.close();
});

test('Meta test number: useTestNumber once with the ids and the token, and the note is shown', { skip }, async () => {
  const calls = []; const page = await open(answers(), calls, true);
  await page.evaluate(() => w1CbaOpen()); await tap(page, '#w1cba-test'); await waitSel(page, '#w1cba-usetest');
  assert.match(await page.$eval('#w1cba-wrap', (e) => e.textContent), /expires in about 24 hours/);
  await fill(page, 'w1cba-token', META); await fill(page, 'w1cba-waba', '123456789012'); await fill(page, 'w1cba-pnid', '555000111222');
  await page.evaluate(() => { const b = document.getElementById('w1cba-usetest'); b.click(); b.click(); });
  await waitSel(page, '#w1cba-wrap .ok');
  assert.deepEqual(calls, [{ action: 'useTestNumber', seller_id: 'seller-test', token: 'login-jwt', accessToken: META, wabaId: '123456789012', phoneNumberId: '555000111222' }]);
  const t = await page.$eval('#w1cba-wrap', (e) => e.textContent); assert.match(t, /ending in 5555/); assert.match(t, /5 verified recipients/); await page.close();
});

test('refusals and a door that is off are said in plain words and nothing is repeated', { skip }, async () => {
  const cases = [[{ json: { success: false, error: 'x', code: 'token_rejected' } }, /whatsapp_business_management and whatsapp_business_messaging/], [{ json: { success: false, error: 'x', code: 'rate_limited' } }, /Too many tries/],
    [{ status: 503, json: { code: 'not_ready' } }, /not available yet\. Nothing was changed/], [{ json: { success: false, error: 'Meta said <b>x</b>', code: 'meta_refused' } }, /Meta refused that/], [{ json: { success: false, error: 'x', code: 'unconfirmed' } }, /did not confirm in time/]];
  for (const [ans, re] of cases) {
    const calls = []; const page = await open(() => ans, calls, true);
    await page.evaluate(() => w1CbaOpen()); await tap(page, '#w1cba-own'); await waitSel(page, '#w1cba-token');
    await fill(page, 'w1cba-token', META); await fill(page, 'w1cba-waba', '123456789012'); await tap(page, '#w1cba-check');
    await page.waitForFunction((s) => new RegExp(s).test(document.getElementById('w1cba-msg').textContent), re.source);
    assert.equal(calls.length, 1); assert.doesNotMatch(await page.$eval('#w1cba-wrap', (e) => e.innerHTML), /<b>/); await page.close();
  }
});

test('X and Done both close the window', { skip }, async () => {
  const calls = []; const page = await open(answers(), calls, true);
  for (const sel of ['#w1cba-x', '#w1cba-done']) { await page.evaluate(() => w1CbaOpen()); await waitSel(page, '#w1cba'); await tap(page, sel); assert.equal(await page.$('#w1cba'), null, sel); }
  await page.close();
});

for (const theme of ['light', 'dark']) for (const w of [360, 1280]) {
  test('layout ' + theme + ' ' + w + ': no sideways scroll, 44 px controls, Done on screen', { skip }, async () => {
    const calls = []; const page = await open(answers(), calls, true, { width: w, height: 800 });
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
    await page.evaluate(() => w1CbaOpen()); await tap(page, '#w1cba-own'); await waitSel(page, '#w1cba-token');
    const g = await page.evaluate(() => { const b = document.getElementById('w1cba-body'); const hs = [...document.querySelectorAll('#w1cba button, #w1cba input')].map((e) => e.getBoundingClientRect().height); return { sw: b.scrollWidth, cw: b.clientWidth, hs, db: document.getElementById('w1cba-done').getBoundingClientRect().bottom, vh: innerHeight, dw: document.documentElement.scrollWidth, iw: innerWidth }; });
    assert.ok(g.sw <= g.cw + 1 && g.dw <= g.iw + 1, JSON.stringify(g)); assert.ok(g.hs.length >= 5 && g.hs.every((h) => h >= 43.5), JSON.stringify(g.hs)); assert.ok(g.db <= g.vh + 0.5);
    await page.close();
  });
}

test('Settings row "Connect WhatsApp by API" next to "Connect WhatsApp Number": hidden while the switch is OFF; ON shows it; a seller list hides it from others; tapping opens the window', { skip }, async () => {
  const calls = []; let page = await open(answers(), calls, false);
  await page.evaluate(() => openSettings()); await page.waitForTimeout(200);
  assert.equal(await page.$('#w1cba-row'), null, 'with the switch OFF the row is not even created');
  await page.close();

  page = await open(answers(), calls, true);
  await page.evaluate(() => openSettings());
  assert.equal(await page.$eval('#w1cba-row', (e) => getComputedStyle(e).display !== 'none'), true);
  assert.equal(await page.$eval('#w1cba-row', (e) => e.previousElementSibling.textContent.includes('Connect WhatsApp Number')), true, 'right after the existing connect row');
  assert.equal(await page.$eval('#w1cba-row', (e) => e.textContent.trim()), 'Connect WhatsApp by API');
  await page.evaluate(() => { W1_CBA.only = ['someone-else']; openSettings(); });
  assert.equal(await page.$eval('#w1cba-row', (e) => getComputedStyle(e).display), 'none', 'a seller who is not on the list does not see it');
  await page.evaluate(() => { W1_CBA.only = ['seller-test']; openSettings(); });
  await tap(page, '#w1cba-row'); await waitSel(page, '#w1cba'); assert.equal(calls.length, 0);
  await page.close();
});

test('the four plain steps are named for the seller', { skip }, async () => {
  const calls = []; const page = await open(answers(), calls, true);
  await page.evaluate(() => w1CbaOpen()); await tap(page, '#w1cba-own'); await waitSel(page, '#w1cba-token');
  const titles = [];
  const grab = async () => titles.push(await page.$eval('.w1cba-step', (e) => e.textContent));
  await grab();
  await fill(page, 'w1cba-token', META); await fill(page, 'w1cba-waba', '123456789012'); await tap(page, '#w1cba-check'); await waitSel(page, '#w1cba-addnew'); await grab();
  await tap(page, '#w1cba-addnew'); await waitSel(page, '#w1cba-number'); await fill(page, 'w1cba-number', '+15550001234'); await fill(page, 'w1cba-cc', '1'); await fill(page, 'w1cba-vname', 'Shop');
  await tap(page, '#w1cba-add'); await waitSel(page, '#w1cba-sms'); await tap(page, '#w1cba-sms'); await waitSel(page, '#w1cba-code'); await grab();
  await fill(page, 'w1cba-code', '123456'); await tap(page, '#w1cba-verify'); await waitSel(page, '#w1cba-pin'); await grab();
  assert.deepEqual(titles, ['Step 1: Paste your Meta token', 'Step 2: Add your number', 'Step 3: Enter the code', 'Step 4: Enter a PIN']);
  await page.close();
});
