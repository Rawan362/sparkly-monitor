// Run with:  node --test tests/location-flow.test.mjs
// The location flow: address, city and country in a pop-up (all required, the country from a searchable list), the order on sign-up (location, then the business name, then the app),
// the one-time pop-up for sellers who already exist, and the Settings card. The doors and the login system are faked (the real Seller Location door shape is not final): nothing leaves the test.
// The sign-up and login changes sit behind the switch W1_LOC.on (off in the code): both settings are tested. Browser tests are skipped when Playwright is not installed.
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

test('the location block is plain ASCII, has the switch OFF, a country list of all countries and no seller id', () => {
  const s = html.indexOf('w1-location-flow:js:start'); const e = html.indexOf('w1-location-flow:js:end');
  assert.ok(s > 0 && e > s);
  const block = html.slice(s, e);
  for (const t of [block, fs.readFileSync(fileURLToPath(import.meta.url), 'utf8')]) assert.equal([...t].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.match(block, /const W1_LOC = \{ list: null, on: false,/);
  const codes = [...block.matchAll(/\['([A-Z]{2})', '/g)].map((m) => m[1]);
  assert.ok(codes.length >= 245, 'countries: ' + codes.length);
  assert.equal(new Set(codes).size, codes.length);
  for (const c of ['IQ', 'US', 'GB', 'DE', 'FR', 'EG', 'SA', 'AE', 'TR', 'IN', 'BR', 'JP', 'NG', 'ZA']) assert.ok(codes.includes(c), c);
  assert.ok(!/seller_id|chat_id|innerHTML/.test(block.replace(/\/\/.*$/gm, '')));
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

const USER = { id: '11111111-2222-3333-4444-555555555555', identities: [{}] };
const SIGNED = () => ({ access_token: 'new-login-jwt', refresh_token: 'rt', user: USER });
const LOC = { address: 'Street 1', city: 'Baghdad', country: 'IQ', countryName: 'Iraq' };
const GET_LOC = (loc) => ({ json: { ok: true, hasLocation: true, needsLocation: false, location: loc } });
const GET_NONE = { json: { ok: true, hasLocation: false, needsLocation: true, location: null } };
// `loc(body, n)` answers the location door; `own(body)` answers the own-row door.
async function openApp(opts) {
  const o = Object.assign({ loc: () => GET_LOC(LOC), own: () => ({ json: { ok: true, hasSeller: true, chatId: 'web_x' } }), auth: {}, on: true, token: 'login-jwt' }, opts || {});
  const calls = { loc: [], own: [] };
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    const json = (status, body) => route.fulfill({ status, contentType: 'application/json', headers: h, body: JSON.stringify(body) });
    if (/\/webhook\/seller-location$/.test(u)) {
      const body = JSON.parse(route.request().postData() || '{}'); calls.loc.push(body);
      if (o.abortLoc) return route.abort('connectionrefused');
      const a = o.loc(body, calls.loc.length); return json(a.status || 200, a.json || {});
    }
    if (/\/webhook\/seller-own-row$/.test(u)) { const body = JSON.parse(route.request().postData() || '{}'); calls.own.push(body); const a = o.own(body); return json(a.status || 200, a.json || {}); }
    if (/\/auth\/v1\/signup/.test(u)) return json(200, o.auth.signup || SIGNED());
    if (/\/auth\/v1\/token/.test(u)) return o.auth.token ? json(200, o.auth.token) : json(400, { error: 'invalid_grant' });
    if (/\/rest\/v1\/admin_users/.test(u)) return json(200, []);
    return json(200, []);
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));
  await page.goto(base + '/index.html');
  await page.waitForLoadState('load');
  await page.waitForTimeout(800);
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      await page.evaluate(([on, tok]) => {
        W1_LOC.on = on; window.__started = 0; window.__adminStarted = false;
        window.w1LocStartApp = () => { window.__started++; };
        window.startAdminApp = () => { window.__adminStarted = true; };
        window.getValidAuthToken = async () => tok;
        SELLER_CHAT_ID = 'web_x';
      }, [o.on, o.token]);
      break;
    } catch (e) { if (attempt === 5) throw e; await page.waitForTimeout(500); }
  }
  return { page, errors, calls };
}
const started = (page) => page.evaluate(() => window.__started);
const popup = (page) => page.$('#w1-loc-overlay').then((e) => !!e);
const fill = (page, id, v) => page.evaluate(([i, x]) => { const e = document.getElementById(i); e.value = x; e.dispatchEvent(new Event('input')); }, [id, v]);
const pick = (page, code) => page.evaluate((c) => document.querySelector('#w1-loc-list [data-code="' + c + '"]').click(), code);
const submit = (page) => page.evaluate(() => document.getElementById('w1-loc-go').click());
const errText = (page) => page.$eval('#w1-loc-error', (e) => e.textContent);
const fillAll = async (page, loc) => { await fill(page, 'w1-loc-address', loc.address); await fill(page, 'w1-loc-city', loc.city); await fill(page, 'w1-loc-country', loc.name); await pick(page, loc.country); };

test('switch OFF (as shipped): the sign-up form still asks for the business name, the app starts at once and the location door is never asked', { skip }, async () => {
  const { page, calls } = await openApp({ on: false });
  await page.evaluate(() => showSignUpScreen());
  assert.equal(await page.$$eval('#signup-business', (l) => l.length), 1);
  await page.evaluate(() => startApp());
  assert.equal(await started(page), 1);
  assert.equal(await popup(page), false);
  assert.equal(calls.loc.length, 0);
});

test('switch ON, a seller who already exists with no location: one pop-up before the app; required fields; the country is searched and picked from the list; one save; then the app', { skip }, async () => {
  const { page, calls, errors } = await openApp({ loc: (b) => (b.action === 'get' ? GET_NONE : { json: { ok: true, location: { address: b.address, city: b.city, country: b.country } } }) });
  await page.evaluate(() => startApp());
  await page.waitForSelector('#w1-loc-overlay');
  assert.equal(await started(page), 0, 'the app waits for the pop-up');
  assert.deepEqual(calls.loc.filter((c) => c.action === 'get'), [{ token: 'login-jwt', action: 'get' }]);
  await submit(page); assert.match(await errText(page), /type your address/);
  await fill(page, 'w1-loc-address', 'Street 1, Block 2'); await submit(page); assert.match(await errText(page), /type your city/);
  await fill(page, 'w1-loc-city', 'Baghdad'); await submit(page); assert.match(await errText(page), /choose your country from the list/);
  await fill(page, 'w1-loc-country', 'Iraq');
  assert.equal(await page.$$eval('#w1-loc-list [data-code]', (l) => l.length), 1);
  assert.equal(await page.$eval('#w1-loc-list [data-code]', (e) => e.getAttribute('data-code')), 'IQ');
  await fill(page, 'w1-loc-country', 'zzzz'); assert.match(await page.$eval('#w1-loc-list', (e) => e.textContent), /No country matches/);
  await fill(page, 'w1-loc-country', 'Iraq'); await submit(page); assert.match(await errText(page), /choose your country from the list/);
  assert.equal(calls.loc.filter((c) => c.action === 'save').length, 0);
  await pick(page, 'IQ');
  await page.evaluate(() => { const b = document.getElementById('w1-loc-go'); b.click(); b.click(); });
  await page.waitForFunction(() => window.__started === 1);
  assert.deepEqual(calls.loc.filter((c) => c.action === 'save'), [{ token: 'login-jwt', action: 'save', address: 'Street 1, Block 2', city: 'Baghdad', country: 'IQ' }]);
  assert.equal(await popup(page), false);
  assert.deepEqual(errors, []);
});

test('the list has every country: a search finds a name anywhere in it, and a two letter code finds the code', { skip }, async () => {
  const { page } = await openApp({ loc: () => (GET_NONE) });
  await page.evaluate(() => startApp()); await page.waitForSelector('#w1-loc-overlay');
  assert.ok((await page.$$eval('#w1-loc-list [data-code]', (l) => l.length)) >= 245);
  await fill(page, 'w1-loc-country', 'united');
  assert.deepEqual(await page.$$eval('#w1-loc-list [data-code]', (l) => l.map((e) => e.getAttribute('data-code')).sort()), ['AE', 'GB', 'UM', 'US']);
  await fill(page, 'w1-loc-country', 'tr');
  assert.ok((await page.$$eval('#w1-loc-list [data-code]', (l) => l.map((e) => e.getAttribute('data-code')))).includes('TR'));
});

test('the seller already has a location: no pop-up, the app starts, the door is asked once', { skip }, async () => {
  const { page, calls } = await openApp();
  await page.evaluate(() => startApp());
  await page.waitForFunction(() => window.__started === 1);
  assert.equal(await popup(page), false);
  assert.deepEqual(calls.loc, [{ token: 'login-jwt', action: 'get' }]);
});

test('fail open: door off (503, 404, 502, not_available, not_ready, refused connection), an odd answer, or no login token: the app starts as before and the door is not asked again', { skip }, async () => {
  for (const loc of [() => ({ status: 503, json: { code: 'not_ready' } }), () => ({ status: 404 }), () => ({ status: 502 }), () => ({ json: { ok: false, error: 'not_available' } }), () => ({ json: { ok: true } }), () => ({ json: { nonsense: 1 } })]) {
    const { page, calls } = await openApp({ loc });
    await page.evaluate(() => startApp());
    await page.waitForFunction(() => window.__started === 1);
    assert.equal(await popup(page), false);
    await page.evaluate(() => startApp());
    await page.waitForFunction(() => window.__started === 2);
  }
  let t = await openApp({ abortLoc: true });
  await t.page.evaluate(() => startApp()); await t.page.waitForFunction(() => window.__started === 1);
  assert.equal(await popup(t.page), false);
  t = await openApp({ token: null });
  await t.page.evaluate(() => startApp()); await t.page.waitForFunction(() => window.__started === 1);
  assert.equal(t.calls.loc.length, 0);
});

test('a save the door refuses stays on the pop-up with plain words and is not repeated by itself; 429 too', { skip }, async () => {
  for (const [save, re] of [[{ json: { ok: false, error: 'bad_input', message: 'door words' } }, /check the address/], [{ status: 429 }, /Too many tries/], [{ json: { ok: false, error: 'failed' } }, /nothing was changed/]]) {
    const { page, calls } = await openApp({ loc: (b) => (b.action === 'get' ? GET_NONE : save) });
    await page.evaluate(() => startApp()); await page.waitForSelector('#w1-loc-overlay');
    await fillAll(page, { address: 'Street 1', city: 'Baghdad', name: 'Iraq', country: 'IQ' });
    await submit(page);
    await page.waitForFunction((s) => new RegExp(s).test(document.getElementById('w1-loc-error').textContent), re.source);
    assert.equal(calls.loc.filter((c) => c.action === 'save').length, 1);
    assert.equal(await started(page), 0);
    assert.equal(await popup(page), true);
    assert.doesNotMatch(await errText(page), /door words/);
  }
});

test('switch ON, a new sign-up with a login token: no business name on the form; the location pop-up comes first, then the business name pop-up, then the app; the location is saved once the seller exists', { skip }, async () => {
  const own = (b) => (b.action === 'me' ? { json: { ok: true, hasSeller: false } } : b.action === 'createSeller' ? { json: { ok: true, created: true, chatId: 'web_' + USER.id } } : { json: { ok: false, error: 'bad_action', message: 'x' } });
  const loc = (b) => (b.action === 'get' ? { json: { ok: false, error: 'no_seller', message: 'x' } } : { json: { ok: true, location: { address: b.address, city: b.city, country: b.country } } });
  const { page, calls } = await openApp({ own, loc, auth: { signup: SIGNED() } });
  await page.evaluate(() => { showSignUpScreen(); });
  assert.equal(await page.$$eval('#signup-business', (l) => l.length), 0);
  await page.evaluate(() => { document.getElementById('signup-email').value = 'a@example.test'; document.getElementById('signup-password').value = 'long-enough-password'; doSignUp(); });
  await page.waitForSelector('#w1-loc-overlay');
  assert.equal(await page.$$eval('#w1-business-name', (l) => l.length), 0, 'the business name comes second');
  await fillAll(page, { address: 'Street 9', city: 'Basra', name: 'Iraq', country: 'IQ' });
  await submit(page);
  await page.waitForSelector('#w1-business-name');
  assert.equal(calls.own.filter((c) => c.action === 'createSeller').length, 0);
  assert.equal(await popup(page), false);
  await page.evaluate(() => { document.getElementById('w1-business-name').value = 'Corner Shop'; w1SubmitBusinessName(); });
  await page.waitForFunction(() => window.__started === 1);
  assert.deepEqual(calls.own.filter((c) => c.action === 'createSeller'), [{ token: 'new-login-jwt', action: 'createSeller', businessName: 'Corner Shop' }]);
  assert.deepEqual(calls.loc.filter((c) => c.action === 'save'), [{ token: 'login-jwt', action: 'save', address: 'Street 9', city: 'Basra', country: 'IQ' }]);
});

test('switch ON, a new sign-up while the location door is off: the business name is still asked, the app starts, nothing is blocked', { skip }, async () => {
  const own = (b) => (b.action === 'me' ? { json: { ok: true, hasSeller: false } } : b.action === 'createSeller' ? { json: { ok: true, created: true, chatId: 'web_' + USER.id } } : { json: { ok: false, error: 'bad_action', message: 'x' } });
  const { page } = await openApp({ own, loc: () => ({ status: 503, json: { code: 'not_ready' } }), auth: { signup: SIGNED() } });
  await page.evaluate(() => { showSignUpScreen(); document.getElementById('signup-email').value = 'a@example.test'; document.getElementById('signup-password').value = 'long-enough-password'; doSignUp(); });
  await page.waitForSelector('#w1-business-name');
  assert.equal(await popup(page), false);
  await page.evaluate(() => { document.getElementById('w1-business-name').value = 'Corner Shop'; w1SubmitBusinessName(); });
  await page.waitForFunction(() => window.__started === 1);
});

test('switch ON, a sign-up whose email is not confirmed yet: told to confirm; no name is kept (it is asked later)', { skip }, async () => {
  const { page, calls } = await openApp({ auth: { signup: { user: USER, id: USER.id, identities: [{}] } } });
  await page.evaluate(() => { showSignUpScreen(); document.getElementById('signup-email').value = 'a@example.test'; document.getElementById('signup-password').value = 'long-enough-password'; doSignUp(); });
  await page.waitForFunction(() => /Check a@example.test/.test((document.getElementById('login-ok') || {}).textContent || ''));
  assert.equal(await page.evaluate(() => localStorage.getItem('sparkly_pending_business')), null);
  assert.equal(calls.loc.length + calls.own.length, 0);
});

test('Settings: the location card shows the saved place only after the door answered; Change opens the pop-up filled in; a new country is saved once; Cancel sends nothing; door off shows nothing', { skip }, async () => {
  const { page, calls } = await openApp({ on: false, loc: (b) => (b.action === 'get' ? GET_LOC(LOC) : { json: { ok: true, location: { address: b.address, city: b.city, country: b.country } } }) });
  assert.equal(await page.$$eval('#w1-locset-card', (l) => l.length), 0);
  await page.evaluate(() => w1LocSettingsLoad());
  await page.waitForSelector('#w1-locset-line', { state: 'attached' });
  assert.equal(await page.$eval('#w1-locset-line', (e) => e.textContent), 'Street 1, Baghdad, Iraq');
  await page.evaluate(() => document.getElementById('w1-locset-change').click());
  await page.waitForSelector('#w1-loc-overlay');
  assert.equal(await page.$eval('#w1-loc-address', (e) => e.value), 'Street 1');
  assert.equal(await page.$eval('#w1-loc-country', (e) => e.value), 'Iraq');
  await page.evaluate(() => document.getElementById('w1-loc-cancel').click());
  assert.equal(await popup(page), false);
  assert.equal(calls.loc.filter((c) => c.action === 'save').length, 0);
  await page.evaluate(() => document.getElementById('w1-locset-change').click());
  await page.waitForSelector('#w1-loc-overlay');
  await fill(page, 'w1-loc-country', 'Turkey'); await pick(page, 'TR');
  await submit(page);
  await page.waitForFunction(() => /Turkey/.test(document.getElementById('w1-locset-line').textContent));
  assert.deepEqual(calls.loc.filter((c) => c.action === 'changeCountry'), [{ token: 'login-jwt', action: 'changeCountry', country: 'TR' }]);
  assert.equal(calls.loc.filter((c) => c.action === 'save').length, 0, 'only the country changed: address and city are not sent');
  const off = await openApp({ on: false, loc: () => ({ status: 503, json: { code: 'not_ready' } }) });
  await off.page.evaluate(() => w1LocSettingsLoad());
  await off.page.waitForTimeout(300);
  assert.equal(await off.page.$$eval('#w1-locset-card', (l) => l.length), 0);
});

test('the door\'s own list of countries is used when it answers (so only what the door accepts can be picked); Kosovo is not in the list of this file', { skip }, async () => {
  assert.ok(!/\['XK', /.test(html));
  const loc = (b) => (b.action === 'get' ? GET_NONE : b.action === 'countries' ? { json: { ok: true, count: 3, countries: [{ code: 'IQ', name: 'Iraq' }, { code: 'EG', name: 'Egypt' }, ...Array.from({ length: 120 }, (_, i) => ({ code: String.fromCharCode(65 + (i % 26)) + String.fromCharCode(65 + Math.floor(i / 26)), name: 'Zed ' + i })).filter((c) => !['IQ', 'EG'].includes(c.code))] } } : { json: { ok: true, location: {} } });
  const { page, calls } = await openApp({ loc });
  await page.evaluate(() => startApp()); await page.waitForSelector('#w1-loc-overlay');
  assert.deepEqual(calls.loc.map((c) => c.action).slice(0, 2), ['get', 'countries']);
  await fill(page, 'w1-loc-country', 'france');
  assert.match(await page.$eval('#w1-loc-list', (e) => e.textContent), /No country matches/);
  await fill(page, 'w1-loc-country', 'egypt');
  assert.equal(await page.$$eval('#w1-loc-list [data-code]', (l) => l.length), 1);
});

test('a refusal with field and reason is worded for that field; too long and line breaks are refused on the screen with no call; changed and unconfirmed say to look again', { skip }, async () => {
  for (const [save, re] of [[{ json: { ok: false, error: 'bad_input', field: 'city', reason: 'too_long', message: 'door words' } }, /city is too long/], [{ json: { ok: false, error: 'bad_input', field: 'address', reason: 'bad_chars' } }, /plain text without line breaks/], [{ json: { ok: false, error: 'bad_input', field: 'country', reason: 'unknown_country' } }, /choose your country/], [{ json: { ok: false, error: 'changed' } }, /changed meanwhile/], [{ json: { ok: false, error: 'unconfirmed' } }, /could not be confirmed/]]) {
    const { page, calls } = await openApp({ loc: (b) => (b.action === 'get' ? GET_NONE : save) });
    await page.evaluate(() => startApp()); await page.waitForSelector('#w1-loc-overlay');
    await fillAll(page, { address: 'Street 1', city: 'Baghdad', name: 'Iraq', country: 'IQ' });
    await submit(page);
    await page.waitForFunction((s) => new RegExp(s).test(document.getElementById('w1-loc-error').textContent), re.source);
    assert.equal(calls.loc.filter((c) => c.action === 'save').length, 1);
    assert.doesNotMatch(await errText(page), /door words/);
  }
  const { page, calls } = await openApp({ loc: () => GET_NONE });
  await page.evaluate(() => startApp()); await page.waitForSelector('#w1-loc-overlay');
  await fillAll(page, { address: 'x'.repeat(201), city: 'Baghdad', name: 'Iraq', country: 'IQ' }); await submit(page);
  assert.match(await errText(page), /address is too long/);
  await fillAll(page, { address: 'Street 1', city: 'y'.repeat(101), name: 'Iraq', country: 'IQ' }); await submit(page);
  assert.match(await errText(page), /city is too long/);
  await fillAll(page, { address: 'Street\u00001', city: 'Baghdad', name: 'Iraq', country: 'IQ' }); await submit(page);
  assert.match(await errText(page), /plain text without line breaks/);
  assert.equal(calls.loc.filter((c) => c.action === 'save').length, 0);
});

test('settings: a change of the address or the city sends save; a country change with no saved location falls back to save; only the country sends changeCountry', { skip }, async () => {
  const { page, calls } = await openApp({ on: false, loc: (b) => (b.action === 'get' ? GET_LOC(LOC) : b.action === 'changeCountry' ? { json: { ok: false, error: 'no_location', needsLocation: true, message: 'x' } } : b.action === 'save' ? GET_LOC({ address: b.address, city: b.city, country: b.country, countryName: 'x' }) : { json: { ok: false, error: 'bad_action' } }) });
  await page.evaluate(() => w1LocSettingsLoad()); await page.waitForSelector('#w1-locset-line', { state: 'attached' });
  await page.evaluate(() => document.getElementById('w1-locset-change').click()); await page.waitForSelector('#w1-loc-overlay');
  await fill(page, 'w1-loc-city', 'Basra'); await submit(page);
  await page.waitForFunction(() => /Basra/.test(document.getElementById('w1-locset-line').textContent));
  assert.deepEqual(calls.loc.filter((c) => c.action === 'save'), [{ token: 'login-jwt', action: 'save', address: 'Street 1', city: 'Basra', country: 'IQ' }]);
  await page.evaluate(() => document.getElementById('w1-locset-change').click()); await page.waitForSelector('#w1-loc-overlay');
  await fill(page, 'w1-loc-country', 'Turkey'); await pick(page, 'TR'); await submit(page);
  await page.waitForFunction(() => /Turkey/.test(document.getElementById('w1-locset-line').textContent));
  assert.equal(calls.loc.filter((c) => c.action === 'changeCountry').length, 1);
  assert.equal(calls.loc.filter((c) => c.action === 'save').length, 2, 'no_location falls back to save');
});
