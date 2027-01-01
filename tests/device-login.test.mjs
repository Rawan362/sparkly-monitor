// Run with:  node --test tests/device-login.test.mjs
// The login of a device linked with a code, behind switch W1_DL (OFF). The server pages are faked; test data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { oldTables } from './old-tables.mjs';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let chromium = null;
try { chromium = createRequire(import.meta.url)('playwright').chromium; } catch (e) { try { chromium = createRequire('/opt/node-tools/node_modules/')('playwright').chromium; } catch (e2) { chromium = null; } }
const skip = chromium ? false : 'Playwright is not installed';
const html = oldTables('index.html', fs.readFileSync(path.join(root, 'index.html'), 'utf8'));
let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await new Promise((resolve) => { const s = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(oldTables(file, fs.readFileSync(file))); }); s.listen(0, '127.0.0.1', () => resolve(s)); }); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

const SEEN = /rest\/v1\/device_link_codes/;
// o.link(body): the answer of the Device Link page (an object, a number = HTTP status, or 'lost'); o.linked: this device was linked before.
async function open(on, o) {
  o = o || {}; const doors = []; const tables = []; const dialogs = []; const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } }); const page = await ctx.newPage(); page.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
  await page.route('**/*', (route) => {
    const q = route.request(); const u = q.url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; const json = (s, x) => route.fulfill({ status: s, headers: h, contentType: 'application/json', body: JSON.stringify(x) });
    if (q.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h }); if (SEEN.test(u)) { tables.push(q.method()); return json(q.method() === 'POST' ? 201 : 200, []); }
    const d = /\/webhook\/([a-z-]+)$/.exec(u); if (!d || q.method() !== 'POST') return json(200, []); const b = JSON.parse(q.postData() || '{}'); if (!b.action) return json(200, { ok: false, error: 'not_logged_in' }); doors.push([d[1], b]);
    if (d[1] === 'seller-device-link') { const a = o.link ? o.link(b, doors) : null; if (a === 'lost') return route.abort('connectionreset'); if (typeof a === 'number') return json(a, {}); if (a) return json(200, a); if (b.action === 'create') return json(200, { ok: true, code: 'ABCDEFGH2345', secret: 'test-secret', expiresInSeconds: 600 }); if (b.action === 'status') return json(200, { ok: true, state: 'approved' }); if (b.action === 'token') return json(200, { ok: true, token: 'dl1.test.' + doors.filter((x) => x[1].action === 'token').length, expiresInSeconds: 600 }); return json(200, { ok: true }); }
    if (d[1] === 'seller-sessions') { const a = o.sessions ? o.sessions(b) : null; return json(200, a || { ok: true, active: true, sessions: [] }); } if (d[1] === 'seller-own-row') return json(200, { ok: true, chatId: o.owner || 'web_s1', hasSeller: true, onboardingDone: true, whatsappConnected: true }); return json(200, { ok: true });
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(400);
  await page.evaluate(([f, linked]) => { W1_DL.flag = f; W1_DL.everyMs = 50; window.__started = 0; startApp = () => { window.__started++; }; w4LinkedPausedUntil = 0; if (linked) { SELLER_CHAT_ID = 'web_s1'; localStorage.setItem('sparkly_seller_chat_id', 'web_s1'); localStorage.setItem('sparkly_session_token', 'device-secret-000001'); localStorage.setItem('sparkly_session_linked', '1'); } }, [on, !!o.linked]);
  doors.length = 0; tables.length = 0; dialogs.length = 0; const link = (a) => doors.filter((x) => x[0] === 'seller-device-link' && (!a || x[1].action === a)).map((x) => x[1]); return { page, doors, tables, dialogs, link, close: () => ctx.close() };
}
const signedIn = (page, token) => page.evaluate((k) => { SELLER_CHAT_ID = 'web_s1'; getValidAuthToken = async () => k; renderDevicesList = async () => {}; }, token);
test('switch OFF, ASCII; the one-time secret and the login are never stored', () => {
  assert.match(html, /const W1_DL = \{ flag: false,/); const js = html.slice(html.indexOf('w1-device-login:js:start'), html.indexOf('w1-device-login:js:end')); assert.ok(!/[^\x00-\x7f]/.test(js)); assert.deepEqual([...js.matchAll(/setItem\(([^)]*)\)/g)].map((m) => m[1]), ["'sparkly_session_token', mine", "W4_LINKED_FLAG, '1'", "W1_SESSW_FLAG, '1'"]); assert.ok(!/console\.|debugLog|SUPABASE/.test(js));
});
test('OFF: linking uses the older way and a linked device has no login, exactly as before', { skip }, async () => {
  const x = await open(false, { linked: true }); assert.equal(await x.page.evaluate(() => getValidAuthToken()), null); await x.page.evaluate(() => openNewDeviceLinkScreen()); assert.equal(x.tables[0], 'POST'); assert.equal(x.link().length, 0); await x.close();
});
test('ON, the new device: a code from the server, approved, registered, its own login, the app starts; no seller id is sent and the code table is not touched', { skip }, async () => {
  let n = 0; const x = await open(true, { link: (b) => (b.action === 'status' && ++n < 3 ? { ok: true, state: 'waiting' } : null) }); await x.page.evaluate(() => openNewDeviceLinkScreen()); assert.equal(await x.page.evaluate(() => document.getElementById('link-code-display').textContent), 'ABCDEFGH2345'); await x.page.waitForFunction(() => window.__started === 1);
  assert.deepEqual(x.link().map((b) => b.action), ['create', 'status', 'status', 'status', 'token']); const claim = x.doors.find((d) => d[1].action === 'claimLinked')[1]; assert.equal(claim.code, 'ABCDEFGH2345'); assert.equal(claim.sessionToken, x.link('token')[0].sessionToken); assert.ok(claim.sessionToken.length >= 16);
  assert.ok(!/seller_id|web_s1/.test(JSON.stringify(x.doors))); assert.deepEqual(x.tables, []); assert.deepEqual(await x.page.evaluate(async () => [SELLER_CHAT_ID, localStorage.getItem('sparkly_session_linked'), await getValidAuthToken(), JSON.stringify(localStorage).includes('dl1.') || JSON.stringify(localStorage).includes('test-secret')]), ['web_s1', '1', 'dl1.test.1', false]); assert.equal(x.dialogs.length, 0); await x.close();
});
test('ON, the new device: an expired code, a refused registration or no login: said, nothing is kept, the app does not start', { skip }, async () => {
  const a = await open(true, { link: (b) => (b.action === 'status' ? { ok: false, error: 'invalid_code' } : null) }); await a.page.evaluate(() => openNewDeviceLinkScreen()); await a.page.waitForTimeout(500); assert.match(a.dialogs[0], /expired/); assert.equal(a.link('status').length, 1); await a.close();
  for (const o of [{ sessions: (b) => (b.action === 'claimLinked' ? { ok: false, error: 'invalid_code' } : null) }, { link: (b) => (b.action === 'token' ? { ok: false, error: 'invalid_session' } : null) }]) { const x = await open(true, o); await x.page.evaluate(() => openNewDeviceLinkScreen()); await x.page.waitForTimeout(700); assert.match(x.dialogs[0], /could not be linked/); assert.deepEqual(await x.page.evaluate(() => [window.__started, localStorage.getItem('sparkly_session_token'), localStorage.getItem('sparkly_seller_chat_id')]), [0, null, null]); assert.equal(x.doors.some((d) => d[1].action === 'logoutLinked'), !o.sessions); await x.close(); }
});
test('ON, the new device: the page is off = the older way; no answer = said; closing the window stops asking', { skip }, async () => {
  const a = await open(true, { link: () => 503 }); await a.page.evaluate(() => openNewDeviceLinkScreen()); assert.equal(a.tables[0], 'POST'); await a.close();
  const b = await open(true, { link: () => 'lost' }); await b.page.evaluate(() => openNewDeviceLinkScreen()); assert.match(b.dialogs[0], /Could not reach the server/); assert.deepEqual(b.tables, []); await b.close();
  const c = await open(true, { link: (q) => (q.action === 'status' ? { ok: true, state: 'waiting' } : null) }); await c.page.evaluate(() => openNewDeviceLinkScreen()); await c.page.waitForTimeout(300); await c.page.evaluate(() => closeLinkDeviceFlow()); await c.page.waitForTimeout(150); const n = c.link('status').length; assert.ok(n >= 2); await c.page.waitForTimeout(400); assert.equal(c.link('status').length, n); await c.close();
});
test('ON, a linked device: one login for many calls at the same time, renewed after its time, another seller refused, a removed device has none', { skip }, async () => {
  const x = await open(true, { linked: true }); assert.deepEqual(await x.page.evaluate(async () => Promise.all([getValidAuthToken(), getValidAuthToken(), getValidAuthToken()])), ['dl1.test.1', 'dl1.test.1', 'dl1.test.1']); assert.deepEqual(x.link('token'), [{ action: 'token', sessionToken: 'device-secret-000001' }]);
  assert.equal(await x.page.evaluate(() => { W1_DL.at -= W1_DL.renewMs + 1; return getValidAuthToken(); }), 'dl1.test.2'); await x.close();
  const y = await open(true, { linked: true, owner: 'web_other' }); assert.match(await y.page.evaluate(async () => { try { return 'token ' + await getValidAuthToken(); } catch (e) { return e.message; } }), /does not match this account/); await y.close();
  const z = await open(true, { linked: true, link: () => ({ ok: false, error: 'invalid_session' }), sessions: () => ({ ok: true, active: false }) }); assert.equal(await z.page.evaluate(() => getValidAuthToken()), null); assert.equal((await z.page.evaluate(() => w1SessionsCall('heartbeat', { sessionToken: localStorage.getItem('sparkly_session_token') }))).active, false); assert.equal(z.doors.at(-1)[1].action, 'heartbeatLinked'); await z.close();
});
test('ON, a linked device: a short break of the page keeps the running login; after it ends there is none', { skip }, async () => {
  let off = false; const x = await open(true, { linked: true, link: () => (off ? 503 : null) }); await x.page.evaluate(() => getValidAuthToken()); off = true; assert.equal(await x.page.evaluate(() => { W1_DL.at -= W1_DL.renewMs + 1; return getValidAuthToken(); }), 'dl1.test.1'); assert.equal(await x.page.evaluate(() => { W1_DL.pausedUntil = 0; W1_DL.at -= 300000; return getValidAuthToken(); }), null); await x.close();
});
test('ON: a device with a normal login is not touched', { skip }, async () => {
  const x = await open(true, { linked: true }); await x.page.evaluate(() => { localStorage.setItem('sparkly_auth_token', 'x'); return getValidAuthToken().catch(() => null); }); assert.equal(x.link().length, 0); await x.close();
});
test('ON, the signed-in phone: approves with its own login and no seller id; each refusal in plain words; a 6-character code goes the older way', { skip }, async () => {
  const x = await open(true); await signedIn(x.page, 'test-token'); await x.page.evaluate(() => { navigator.mediaDevices.getUserMedia = async () => { throw new Error('no camera'); }; return openDeviceScanner(); }); await x.page.fill('#scanner-manual-input', 'abcd-efgh-2345'); await x.page.evaluate(() => submitManualScanCode());
  assert.deepEqual(x.link(), [{ action: 'approve', token: 'test-token', code: 'ABCDEFGH2345' }]); assert.equal(x.dialogs.length, 2); assert.deepEqual(x.tables, []); await x.page.evaluate(() => claimDeviceCode('ABC234')); assert.deepEqual([x.link().length, x.tables[0]], [1, 'GET']); await x.close();
  for (const [a, want] of [[{ ok: false, error: 'invalid_code' }, /not valid or has expired/], [{ ok: false, error: 'unconfirmed' }, /No answer came back/], ['lost', /No answer came back/], [503, /not available right now/], [{ ok: false, error: 'not_logged_in' }, /sign in again/]]) { const y = await open(true, { link: () => a }); await signedIn(y.page, 'test-token'); await y.page.evaluate(() => claimDeviceCode('ABCDEFGH2345')); assert.match(y.dialogs[1], want); assert.deepEqual([y.link().length, y.tables.length], [1, 0]); await y.close(); }
});
// The findings of the fresh review of 26 Dec.
test('ON, the new device: closed while it registers: another sign-in stays, and this device leaves the list again', { skip }, async () => {
  const x = await open(true); await x.page.evaluate(() => { const old = w4LinkedPost; w4LinkedPost = async (a, b, k) => { if (a === 'claimLinked') await new Promise((ok) => setTimeout(ok, 600)); return old(a, b, k); }; return openNewDeviceLinkScreen(); }); await x.page.waitForTimeout(250);
  await x.page.evaluate(() => { closeLinkDeviceFlow(); SELLER_CHAT_ID = 'web_other'; localStorage.setItem('sparkly_seller_chat_id', 'web_other'); }); await x.page.waitForTimeout(900); assert.deepEqual(await x.page.evaluate(() => [SELLER_CHAT_ID, localStorage.getItem('sparkly_seller_chat_id'), window.__started]), ['web_other', 'web_other', 0]); assert.ok(x.doors.some((d) => d[1].action === 'logoutLinked')); await x.close();
});
test('ON, a linked device that was signed out elsewhere sees it at the next check, also while its login still runs', { skip }, async () => {
  let out = false; const x = await open(true, { linked: true, sessions: (b) => (b.action === 'heartbeatLinked' ? { ok: true, active: !out } : null) }); assert.equal(await x.page.evaluate(async () => { await getValidAuthToken(); w1SessionSignedOutHere = () => { window.__out = 1; }; return w1SessionCheck(true); }), 'ok'); out = true; assert.equal(await x.page.evaluate(() => w1SessionCheck(true)), 'signed_out'); await x.close();
});
test('ON, a linked device: "not logged in" from a page gets one new login and one more try, never a loop; the owner check waits after a failure', { skip }, async () => {
  const x = await open(true, { linked: true }); const seen = []; await x.page.route('**/webhook/test-page', (r) => { seen.push(JSON.parse(r.request().postData()).token); return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'not_logged_in' }) }); });
  await x.page.evaluate(async () => { const k = await getValidAuthToken(); W1_DL.at -= 6000; await fetch('https://sparklly.site/webhook/test-page', { method: 'POST', body: JSON.stringify({ token: k, action: 'x' }) }); }); assert.deepEqual(seen, ['dl1.test.1', 'dl1.test.2']); await x.close();
  const y = await open(true, { linked: true, owner: 'web_other' }); await y.page.evaluate(async () => { for (let i = 0; i < 4; i++) await getValidAuthToken().catch(() => {}); }); assert.equal(y.link('token').length, 1); await y.close();
});
test('ON: with the tables closed, a linking page that is off never uses the older way; the words follow the language of the app', { skip }, async () => {
  const x = await open(true, { link: () => 503 }); await x.page.evaluate(() => { W1_CT.flag = true; currentLang = 'fr'; return openNewDeviceLinkScreen(); }); assert.match(x.dialogs[0], /^La liaison/); assert.deepEqual(x.tables, []); await x.close();
});
test('ON, a linked device: four calls at the same moment with an ended login all get the new one', { skip }, async () => {
  const x = await open(true, { linked: true }); await x.page.route('**/webhook/test-page', (r) => { const old = JSON.parse(r.request().postData()).token === 'dl1.test.1'; return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify(old ? { ok: false, error: 'not_logged_in' } : { ok: true }) }); });
  const out = await x.page.evaluate(async () => { const k = await getValidAuthToken(); W1_DL.at -= 6000; return Promise.all([1, 2, 3, 4].map(async () => (await (await fetch('https://sparklly.site/webhook/test-page', { method: 'POST', body: JSON.stringify({ token: k, action: 'x' }) })).json()).ok)); }); assert.deepEqual(out, [true, true, true, true]); assert.equal(x.link('token').length, 2); await x.close();
});
