// Older pages get the login of the person (field token), each behind its own switch (W1_LT). ON: only Connect WhatsApp.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let chromium = null;
try { chromium = createRequire(import.meta.url)('playwright').chromium; } catch (e) { try { chromium = createRequire('/opt/node-tools/node_modules/')('playwright').chromium; } catch (e2) { chromium = null; } }
const skip = chromium ? false : 'Playwright is not installed';
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await new Promise((resolve) => { const s = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(fs.readFileSync(file)); }); s.listen(0, '127.0.0.1', () => resolve(s)); }); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });
const KEYS = ['onboarding', 'newConversation', 'testMode', 'adminChat', 'signupCallback'];
async function open(on, token) {
  const page = await browser.newPage({ serviceWorkers: 'block' }); const calls = []; const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
  await page.route('**/*', (route) => { const q = route.request(); const u = q.url(); if (u.startsWith(base)) return route.continue(); if (q.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h }); if (u.includes('/webhook/')) calls.push([u.split('/webhook/')[1], q.postData()]); return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '{}' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(400); await page.evaluate(([o, k, tk]) => { SELLER_CHAT_ID = 'web_s1'; k.forEach((x) => { W1_LT[x] = o; }); W1_LT_PICK.waitMs = 150; w1HasStoredLogin = () => true; window.getValidAuthToken = getValidAuthToken = async () => { if (tk === 'throw') throw new Error('other shop'); return tk; }; }, [on, KEYS, token]); calls.length = 0;
  const all = async () => { await page.evaluate(async () => { for (const u of Object.values(W1_LT_URLS)) await fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"chatId":"web_s1","n":1}' }); }); return calls.filter((c) => /"n":1/.test(c[1] || '')).map((c) => c[1]); };
  return { page, calls, all };
}
test('only Connect WhatsApp is ON in the code, ASCII only', () => { const js = html.slice(html.indexOf('w1-login-token:js:start'), html.indexOf('w1-login-token:js:end')); assert.ok(!/[^\x00-\x7f]/.test(js) && !/localStorage/.test(js)); for (const k of KEYS) assert.match(js, new RegExp('const W1_LT = \\{[^}]*\\b' + k + ': ' + (k === 'signupCallback'))); });
test('OFF: every call goes out exactly as before', { skip }, async () => { const x = await open(false, 'test-token'); assert.deepEqual(await x.all(), KEYS.map(() => '{"chatId":"web_s1","n":1}')); await x.page.close(); });
test('ON: the login is added and nothing else changes; no login or a login of another shop = as before; other pages are untouched', { skip }, async () => {
  const x = await open(true, 'test-token'); assert.deepEqual(await x.all(), KEYS.map(() => '{"chatId":"web_s1","n":1,"token":"test-token"}')); x.calls.length = 0; await x.page.evaluate(() => fetch('https://sparklly.site/webhook/seller-counts', { method: 'POST', body: '{"n":1}' })); assert.equal(x.calls.find((c) => c[0] === 'seller-counts')[1], '{"n":1}'); await x.page.close();
  for (const t of [null, 'throw']) { const y = await open(true, t); assert.deepEqual(await y.all(), KEYS.map(() => '{"chatId":"web_s1","n":1}')); await y.page.close(); }
});
test('ON: the real first sign-up chat sends the login with its own fields', { skip }, async () => {
  const x = await open(true, 'test-token'); await x.page.evaluate(() => sendOnboardingTurn('Test')); const c = x.calls.filter((k) => k[0] === 'web-onboarding-chat').map((k) => JSON.parse(k[1])); assert.equal(c.length, 1); assert.equal(c[0].token, 'test-token'); assert.equal(c[0].chatId, 'web_s1'); assert.equal(c[0].userText, 'Test'); await x.page.close();
});
test('ON: Connect WhatsApp sends the login and the number picked in the window of Meta; a message from elsewhere is ignored; a refusal is shown in words', { skip }, async () => {
  const x = await open(true, 'test-token'); const said = []; x.page.on('dialog', (d) => { said.push(d.message()); d.accept(); });
  const run = (origin, data) => x.page.evaluate(async ([o, d]) => { window.FB = { login: (done) => { window.dispatchEvent(new MessageEvent('message', { origin: o, data: JSON.stringify(d) })); done({ authResponse: { code: 'test-code' } }); } }; launchWhatsAppSignup(); await new Promise((ok) => setTimeout(ok, 600)); }, [origin, data]);
  const ids = { phone_number_id: '1000000001', waba_id: '2000000002' }; const fin = { type: 'WA_EMBEDDED_SIGNUP', event: 'FINISH', data: ids }; const got = () => x.calls.filter((c) => c[0] === 'whatsapp-signup-callback').map((c) => JSON.parse(c[1])).pop();
  await run('https://www.facebook.com', fin); assert.deepEqual(got(), { code: 'test-code', seller_id: 'web_s1', ...ids, token: 'test-token' }); assert.ok(said.length === 1 && /Could not connect/.test(said[0]));
  for (const [o, d] of [['https://notfacebook.com', fin], ['https://www.facebook.com', { ...fin, data: { phone_number_id: 'x', waba_id: '2000000002' } }], ['https://www.facebook.com', { ...fin, event: 'CANCEL' }]]) { await run(o, d); assert.deepEqual(got(), { code: 'test-code', seller_id: 'web_s1', token: 'test-token' }, o); }
  await x.page.close();
});
test('ON: without a normal login the seller is told before the window of Meta opens', { skip }, async () => {
  const x = await open(true, null); const said = []; x.page.on('dialog', (d) => { said.push(d.message()); d.accept(); }); const n = await x.page.evaluate(() => { let opened = 0; window.FB = { login: () => { opened++; } }; w1HasStoredLogin = () => false; launchWhatsAppSignup(); const a = opened; w1HasStoredLogin = () => true; launchWhatsAppSignup(); return [a, opened, Object.keys(W1_LT_LOGIN).length]; }); assert.deepEqual(n, [0, 1, 5]); assert.equal(said.length, 1); assert.match(said[0], /sign in on this device/); await x.page.close();
});
test('ON: a refusal of the test chat or the admin chat is shown with its reason, and the chat keeps what was said before', { skip }, async () => {
  const x = await open(true, 'test-token'); await x.page.route('**/webhook/web-*', (r) => (r.request().method() === 'OPTIONS' ? r.fallback() : r.fulfill({ status: 429, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ success: false, code: 'busy', error: 'Test reason.' }) })));
  const got = await x.page.evaluate(async () => { const said = []; renderTmMessage = (m) => said.push(m); renderAdminMessage = (m) => said.push(m); renderObMessage = (m) => said.push(m); tmHistory = [{ role: 'user', content: 'a' }]; adminChatHistory = [{ role: 'user', content: 'b' }]; document.getElementById('tm-input').value = 'Test'; await sendTestModeMessage(); showAdminTyping = () => {}; hideAdminTyping = () => {}; await sendAdminChatTurn('Test'); await sendOnboardingTurn('Test'); return [said.filter((m) => m === 'Test reason.').length, tmHistory.length > 0, adminChatHistory.length > 0]; });
  assert.deepEqual(got, [3, true, true]); await x.page.close();
});
