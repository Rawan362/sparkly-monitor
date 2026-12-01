// Run with:  node --test tests/ads-connect.test.mjs
// The plain return page ads-connect.html (the Facebook Ads connect redirect address). The door, the login service and the saved login are faked:
// nothing leaves the test. If Playwright is not installed (it is installed in CI) the browser tests are skipped. The static checks always run.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let chromium = null;
try { chromium = createRequire(import.meta.url)('playwright').chromium; } catch (e) {
  try { chromium = createRequire('/opt/node-tools/node_modules/')('playwright').chromium; } catch (e2) { chromium = null; }
}
const skip = chromium ? false : 'Playwright is not installed';
const page = fs.readFileSync(path.join(root, 'ads-connect.html'), 'utf8');
const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const DOOR = 'https://sparklly.site/webhook/seller-ads-connect';
const ORIGIN = 'https://monitor.sparklly.site';

function jwt(expSec) {
  const b = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return b({ alg: 'HS256' }) + '.' + b({ exp: expSec }) + '.sig';
}
const GOOD = jwt(Math.floor(Date.now() / 1000) + 3600);
const OLD = jwt(Math.floor(Date.now() / 1000) - 3600);

test('the page is plain ASCII, has no external script and a strict content policy', () => {
  assert.equal([...page].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.equal([...fs.readFileSync(fileURLToPath(import.meta.url), 'utf8')].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok(!/<script[^>]+src=/i.test(page));
  assert.ok(page.includes("default-src 'none'") && page.includes("base-uri 'none'") && page.includes("form-action 'none'"));
  assert.ok(page.includes('name="referrer" content="no-referrer"'));
  assert.ok(!/console\.|localStorage\.removeItem|\.clear\(/.test(page));
});

test('the embedded public login settings equal the ones in index.html', () => {
  const url = index.match(/const SUPABASE_URL = '([^']+)'/)[1];
  const key = index.match(/const SUPABASE_ANON_KEY = '([^']+)'/)[1];
  assert.ok(page.includes("var SUPABASE_URL = '" + url + "'"));
  assert.ok(page.includes("var SUPABASE_ANON_KEY = '" + key + "'"));
  assert.ok(page.includes('connect-src https://sparklly.site ' + url));
});

test('the service worker file is untouched by this page (no cache name bump)', () => {
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  assert.ok(!sw.includes('ads-connect'));
});

async function open(search, opts = {}) {
  const browser = await chromium.launch();
  const ctx = await browser.newContext();
  const pg = await ctx.newPage();
  const calls = { door: [], supa: [], other: [] };
  const answer = opts.door || (() => ({ status: 200, json: { ok: true, connected: true } }));
  await pg.route('**/*', async (route) => {
    const req = route.request();
    const u = req.url();
    if (u === ORIGIN + '/ads-connect.html' || u.startsWith(ORIGIN + '/ads-connect.html?')) return route.fulfill({ status: 200, contentType: 'text/html', body: page });
    if (u === DOOR) {
      calls.door.push(JSON.parse(req.postData()));
      const a = await answer(calls.door.length);
      if (a.abort) return route.abort('connectionrefused');
      return route.fulfill({ status: a.status, contentType: 'application/json', body: JSON.stringify(a.json || {}) });
    }
    if (u.includes('/auth/v1/token')) {
      calls.supa.push(JSON.parse(req.postData()));
      const r = opts.refresh || { status: 400, json: {} };
      return route.fulfill({ status: r.status, contentType: 'application/json', body: JSON.stringify(r.json) });
    }
    calls.other.push(u);
    return route.abort();
  });
  await pg.addInitScript((s) => { try { for (const k of Object.keys(s)) localStorage.setItem(k, s[k]); } catch (e) {} }, opts.storage === undefined ? { sparkly_auth_token: GOOD } : opts.storage);
  await pg.goto(ORIGIN + '/ads-connect.html' + search);
  if (!opts.noWait) await pg.waitForFunction(() => document.body.getAttribute('data-state') !== 'connecting', null, { timeout: 5000 }).catch(() => {});
  const st = async () => pg.evaluate(() => ({ state: document.body.dataset.state, title: document.getElementById('title').textContent, msg: document.getElementById('msg').textContent, retry: !document.getElementById('retry').hidden, url: location.pathname + location.search }));
  return { browser, pg, calls, st };
}

test('connected: posts code and state with the login, nothing else, and cleans the address', { skip }, async () => {
  const t = await open('?code=abc123&state=st.1');
  try {
    assert.deepEqual(t.calls.door, [{ token: GOOD, action: 'callback', state: 'st.1', code: 'abc123' }]);
    const s = await t.st();
    assert.equal(s.state, 'connected'); assert.equal(s.url, '/ads-connect.html'); assert.equal(s.retry, false);
    assert.deepEqual(t.calls.other, []);
  } finally { await t.browser.close(); }
});

test('read-only result is told calmly', { skip }, async () => {
  const t = await open('?code=a&state=b', { door: () => ({ status: 200, json: { ok: true, connected: true, downgraded: true } }) });
  try { assert.match((await t.st()).msg, /read but not changed/); } finally { await t.browser.close(); }
});

test('waiting for approval and not completed (declined) show the door message and no retry', { skip }, async () => {
  let t = await open('?code=a&state=b', { door: () => ({ status: 200, json: { ok: true, connected: false, state: 'waiting_for_approval', message: 'Waiting for approval. Connecting Facebook Ads is not open for your account yet. We will tell you when it is.' } }) });
  try { const s = await t.st(); assert.equal(s.state, 'waiting'); assert.equal(s.retry, false); assert.match(s.msg, /not open for your account yet/); } finally { await t.browser.close(); }
  t = await open('?error=access_denied&state=b', { door: () => ({ status: 200, json: { ok: true, connected: false, state: 'declined', message: 'The connection was not completed.' } }) });
  try { const s = await t.st(); assert.equal(s.state, 'declined'); assert.equal(s.retry, false); assert.deepEqual(t.calls.door, [{ token: GOOD, action: 'callback', state: 'b', error: 'access_denied' }]); } finally { await t.browser.close(); }
});

test('error in the address wins over a code and the code is not sent', { skip }, async () => {
  const t = await open('?code=zzz&error=access_denied&state=b');
  try { assert.equal(t.calls.door.length, 1); assert.equal('code' in t.calls.door[0], false); assert.equal(t.calls.door[0].error, 'access_denied'); } finally { await t.browser.close(); }
});

test('nothing to finish: no code, no state or nothing at all makes no call', { skip }, async () => {
  for (const q of ['', '?state=only', '?code=only']) {
    const t = await open(q);
    try { assert.equal((await t.st()).state, 'nothing'); assert.equal(t.calls.door.length, 0); assert.equal(t.calls.supa.length, 0); } finally { await t.browser.close(); }
  }
});

test('door off (503, 404, 502, refused connection): calm, one call, nothing saved, no loop', { skip }, async () => {
  for (const d of [{ status: 503 }, { status: 404 }, { status: 502 }, { abort: true }]) {
    const t = await open('?code=a&state=b', { door: () => d });
    try {
      const s = await t.st();
      assert.ok(s.state === 'off' || s.state === 'error', 'state ' + s.state);
      await t.pg.waitForTimeout(300);
      assert.equal(t.calls.door.length, 1);
      assert.equal(await t.pg.evaluate(() => localStorage.getItem('sparkly_auth_token')), GOOD);
      assert.equal(await t.pg.evaluate(() => localStorage.length), 1);
    } finally { await t.browser.close(); }
  }
});

test('door answers not_available: calm "not available yet"', { skip }, async () => {
  const t = await open('?code=a&state=b', { door: () => ({ status: 200, json: { ok: false, code: 'not_available', message: 'x' } }) });
  try { assert.equal((await t.st()).state, 'off'); } finally { await t.browser.close(); }
});

test('429 shows a wait note with Try again, and the retry posts once more', { skip }, async () => {
  const t = await open('?code=a&state=b', { door: (n) => (n === 1 ? { status: 429 } : { status: 200, json: { ok: true, connected: true } }) });
  try {
    let s = await t.st(); assert.equal(s.state, 'busy'); assert.equal(s.retry, true);
    await t.pg.click('#retry');
    await t.pg.waitForFunction(() => document.body.dataset.state === 'connected');
    assert.equal(t.calls.door.length, 2);
  } finally { await t.browser.close(); }
});

test('failed answer offers a retry; invalid or expired link offers none and says start again', { skip }, async () => {
  let t = await open('?code=a&state=b', { door: () => ({ status: 200, json: { ok: false, code: 'failed', message: 'Something went wrong. Nothing was changed.' } }) });
  try { const s = await t.st(); assert.equal(s.state, 'error'); assert.equal(s.retry, true); } finally { await t.browser.close(); }
  for (const code of ['badState', 'noCode', 'metaRefused']) {
    t = await open('?code=a&state=b', { door: () => ({ status: 200, json: { ok: false, code, message: 'Start again.' } }) });
    try { const s = await t.st(); assert.equal(s.state, 'startagain'); assert.equal(s.retry, false); } finally { await t.browser.close(); }
  }
});

test('a login refusal from the door asks to sign in and is not retried', { skip }, async () => {
  const t = await open('?code=a&state=b', { door: () => ({ status: 200, json: { ok: false, code: 'login', message: 'Please sign in again.' } }) });
  try { const s = await t.st(); assert.equal(s.state, 'signin'); assert.equal(s.retry, false); assert.equal(t.calls.door.length, 1); } finally { await t.browser.close(); }
});

test('no saved login: asks to sign in and makes no door call', { skip }, async () => {
  const t = await open('?code=a&state=b', { storage: {} });
  try { assert.equal((await t.st()).state, 'signin'); assert.equal(t.calls.door.length, 0); } finally { await t.browser.close(); }
});

test('expired login is renewed with the refresh token and both saved tokens are replaced', { skip }, async () => {
  const fresh = jwt(Math.floor(Date.now() / 1000) + 3600);
  const t = await open('?code=a&state=b', { storage: { sparkly_auth_token: OLD, sparkly_refresh_token: 'r1' }, refresh: { status: 200, json: { access_token: fresh, refresh_token: 'r2' } } });
  try {
    assert.deepEqual(t.calls.supa, [{ refresh_token: 'r1' }]);
    assert.equal(t.calls.door[0].token, fresh);
    assert.equal(await t.pg.evaluate(() => localStorage.getItem('sparkly_refresh_token')), 'r2');
    assert.equal(await t.pg.evaluate(() => localStorage.getItem('sparkly_auth_token')), fresh);
    assert.equal((await t.st()).state, 'connected');
  } finally { await t.browser.close(); }
});

test('expired login and a refused renewal: asks to sign in, no door call', { skip }, async () => {
  const t = await open('?code=a&state=b', { storage: { sparkly_auth_token: OLD, sparkly_refresh_token: 'r1' } });
  try { assert.equal((await t.st()).state, 'signin'); assert.equal(t.calls.door.length, 0); assert.equal(await t.pg.evaluate(() => localStorage.getItem('sparkly_refresh_token')), 'r1'); } finally { await t.browser.close(); }
});

test('oversized values are never posted', { skip }, async () => {
  const t = await open('?code=' + 'x'.repeat(5000) + '&state=b');
  try { assert.equal((await t.st()).state, 'startagain'); assert.equal(t.calls.door.length, 0); } finally { await t.browser.close(); }
});
