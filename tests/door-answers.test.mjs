// Run with:  node --test tests/door-answers.test.mjs
// What the app does when a server page is off, says "not available", loses an answer, or the internet is gone; switch W1_DR (OFF) off and on.
// Every server is faked; test data only.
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
try { chromium = createRequire(import.meta.url)('playwright').chromium; } catch (e) {
  try { chromium = createRequire('/opt/node-tools/node_modules/')('playwright').chromium; } catch (e2) { chromium = null; }
}
const skip = chromium ? false : 'Playwright is not installed';
const html = oldTables('index.html', fs.readFileSync(path.join(root, 'index.html'), 'utf8'));

function makeServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0];
      const file = path.join(root, f);
      if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' });
      res.end(oldTables(file, fs.readFileSync(file)));
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}
let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });



// The debt payment stands here for any save with an older way, so its own switch W1_DP is off in this file (tests/debt-payment-once.test.mjs has it on).
// mode: 'nocors' (no readable answer, but the server is there), 'cors503', 'na' (not_available), 'lost' (the door is on, the answer of a real call is lost), 'offline' (nothing answers), 'ok'.
async function open(flag, mode) {
  const real = []; const asked = []; const direct = []; const alerts = []; const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } }); page.on('dialog', (d) => { alerts.push(d.message()); d.accept(); });
  const st = { mode };
  await page.route('**/*', (route) => { const q = route.request(); const u = q.url(); const m = q.method(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; const json = (s, o) => route.fulfill({ status: s, contentType: 'application/json', headers: h, body: JSON.stringify(o) });
    if (u.startsWith('https://sparklly.site/')) {
      if (st.mode === 'offline') return route.abort('internetdisconnected'); if (m === 'HEAD') return route.fulfill({ status: 200, body: '' }); if (m === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
      const name = u.split('/webhook/')[1]; if (!st.watch) return json(404, {}); const b = JSON.parse(q.postData() || '{}'); (Object.keys(b).length ? real : asked).push(name);
      if (st.mode === 'nocors') return route.abort('failed');   // the fake browser layer adds the permission headers itself; the real rules are tested below
      if (st.mode === 'cors503') return json(503, { code: 'not_ready' }); if (!Object.keys(b).length) return json(200, { ok: false, error: 'not_logged_in', message: 'x' });
      if (st.mode === 'na') return json(200, { ok: false, error: 'not_available', message: 'x' }); if (st.mode === 'lost') return route.abort('connectionreset'); return json(200, { ok: true, count: 1 });
    }
    if (st.watch && m === 'PATCH' && /rest\/v1\/orders/.test(u)) { direct.push(u); return json(200, [{ id: 1 }]); } return json(200, []); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(500);
  await page.evaluate((f) => { SELLER_CHAT_ID = 'web_s1'; window.getValidAuthToken = async () => 'made-up-token'; window.loadOrdersBox = async () => {}; W1_DR.flag = f; W1_DP.flag = false; W1_DR.on = {}; W1_SL.waitMs = 50; W1_SW.pausedUntil = 0; W1_OR.fallback = false; }, flag); st.watch = true;
  const run = () => page.evaluate(async () => {
    const t = async (f) => { try { return await f(); } catch (e) { return e.message; } };
    return { order: await t(async () => (await w1OrRun('setStatus', { orderId: 'o1', status: 'SHIPPED' }, async () => 'older')) === 'older' ? 'older' : 'door'), debt: await t(async () => (await w1SwTry('logDebtPayment', { phone: '100', amount: 5 })) === null ? 'older' : 'door'), report: await t(async () => { const r = await callSellerReports('list', {}); return r.ok ? 'door' : r.error; }) };
  });
  return { page, st, real, asked, direct, alerts, run };
}
const NET = 'Could not reach the server. Check your internet connection and try again.'; const LOST = 'No answer came back, so we do not know yet if this was saved. Reload and check before you try again.';
test('switch ON (Rawan\'s yes, 25 Dec), ASCII, no seller id, every door address of the app is in a list or left out on purpose', () => {
  assert.match(html, /const W1_DR = \{\s+flag: true,/); const js = html.slice(html.indexOf('w1-door-answers:js:start'), html.indexOf('w1-door-answers:js:end')); assert.ok(!/[^\x00-\x7f]/.test(js) && !/seller_id|chat_id|SELLER_CHAT_ID/.test(js));
  const named = new Set([...html.matchAll(/https:\/\/sparklly\.site\/webhook\/([a-z0-9-]+)/g)].map((m) => m[1])); const left = ['seller-send-text', 'seller-send-voice', 'seller-send-media', 'seller-send-location', 'seller-update-profile', 'seller-update-profile-photo', 'web-admin-chat', 'business-chat', 'answer-inbox-question', 'web-business-chat', 'web-onboarding-chat', 'start-new-conversation', 'web-test-mode-chat', 'whatsapp-signup-callback', 'seller-client-logs'];
  assert.deepEqual([...named].filter((n) => !js.includes("'" + n + "'") && !left.includes(n)), []);
});
const WANT = {   // mode: [switch OFF, switch ON]
  nocors: [{ order: NET, debt: 'older', report: 'network' }, { order: 'older', debt: 'older', report: 'not_available' }],
  cors503: [{ order: 'older', debt: 'older', report: 'not_available' }, { order: 'older', debt: 'older', report: 'not_available' }],
  na: [{ order: 'older', debt: 'older', report: 'not_available' }, { order: 'older', debt: 'older', report: 'not_available' }],
  lost: [{ order: NET, debt: 'older', report: 'network' }, { order: LOST, debt: LOST, report: 'network' }],
  offline: [{ order: NET, debt: 'older', report: 'network' }, { order: NET, debt: 'older', report: 'network' }],
  ok: [{ order: 'door', debt: 'door', report: 'door' }, { order: 'door', debt: 'door', report: 'door' }]
};
for (const mode of Object.keys(WANT)) for (const flag of [false, true]) test(mode + ', switch ' + (flag ? 'ON' : 'OFF'), { skip }, async () => {
  const x = await open(flag, mode); assert.deepEqual(await x.run(), WANT[mode][flag ? 1 : 0]); const saves = x.real.filter((n) => n !== 'seller-reports').length;
  if (!flag) assert.equal(x.asked.length, 0); else if (mode === 'nocors' || mode === 'cors503') assert.equal(saves, 0, 'nothing was sent before the older way ran'); else if (mode !== 'offline') assert.equal(saves, 2); await x.page.close();
});
test('ON: a door is asked once, then used; after a lost answer it is asked again', { skip }, async () => { const x = await open(true, 'ok'); await x.run(); await x.run(); assert.equal(x.asked.filter((n) => n === 'seller-orders').length, 1); x.st.mode = 'lost'; await x.run(); x.st.mode = 'ok'; await x.run(); assert.equal(x.asked.filter((n) => n === 'seller-orders').length, 2); await x.page.close(); });
test('ON: the lost answer is said in the language of the app, English when there is no text for it', { skip }, async () => { const x = await open(true, 'lost'); const say = (l) => x.page.evaluate(async (v) => { currentLang = v; try { await w1OrCall('setStatus', { orderId: 'o1' }); } catch (e) { return e.message; } }, l); assert.match(await say('ar'), /[\u0600-\u06ff]/); assert.match(await say('tr'), /^Yan\u0131t gelmedi/); assert.match(await say('fr'), /^Aucune/); assert.match(await say('es'), /^No lleg/); assert.equal(await say('xx'), LOST); await x.page.close(); });
test('ON: a lost Agent answer keeps the words of the Agent chat and does not go to the older chat', { skip }, async () => { const x = await open(true, 'lost'); const r = await x.page.evaluate(async () => { W1_AT.pausedUntil = 0; return w1AtCall('turn', {}); }); assert.equal(r.code, 'network'); assert.ok(!r.off); await x.page.close(); });
test('ON: shipping price while the orders door is off without CORS: saved the older way with the first tap, once', { skip }, async () => { const x = await open(true, 'nocors'); await x.page.evaluate(async () => { document.body.insertAdjacentHTML('beforeend', '<input id="bx" value="3"><button id="bb">x</button>'); await submitBoxShipping('o1', document.getElementById('bx'), false, document.getElementById('bb')); }); assert.match(x.alerts[0], /^Saved\./); assert.deepEqual([x.direct.length, x.real.length], [1, 0]); await x.page.close(); });

// The browser's own rules, with a real second server and nothing faked in between: the page is served with that server's address in place of the live one.
for (const flag of [false, true]) test('real browser rules: a door that is off answers 503 without the permission headers, switch ' + (flag ? 'ON' : 'OFF'), { skip }, async () => {
  const seen = []; let up = false; const far = await new Promise((ok) => { const s = http.createServer((q, r) => { let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => { if (q.url.startsWith('/webhook/')) { if (up) seen.push(q.method + ' ' + b); if (up === 'on') { r.writeHead(q.method === 'OPTIONS' ? 204 : 200, { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'content-type': 'application/json' }); r.end(q.method === 'OPTIONS' ? '' : JSON.stringify({ ok: true, count: 1 })); return; } r.writeHead(503); r.end('{}'); return; } r.writeHead(200, { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'content-type': 'application/json' }); r.end('[]'); }); }); s.listen(0, '127.0.0.1', () => ok(s)); });
  const at = 'http://127.0.0.1:' + far.address().port + '/'; const near = await new Promise((ok) => { const s = http.createServer((q, r) => { if (q.url !== '/') { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': 'text/html' }); r.end(html.replaceAll('https://sparklly.site/', at).replace(/https:\/\/[a-z]+\.supabase\.co/g, at.slice(0, -1))); }); s.listen(0, '127.0.0.1', () => ok(s)); });
  const page = await browser.newPage({ serviceWorkers: 'block' }); try {
    await page.goto('http://127.0.0.1:' + near.address().port + '/', { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(500); up = true;
    const run = () => page.evaluate(async (f) => { window.getValidAuthToken = async () => 'made-up-token'; W1_DR.flag = f; W1_DR.on = {}; W1_OR.fallback = false; try { return await w1OrRun('setStatus', { orderId: 'o1', status: 'SHIPPED' }, async () => 'older') === 'older' ? 'older' : 'door'; } catch (e) { return e.message; } }, flag);
    seen.length = 0; assert.equal(await run(), flag ? 'older' : NET); assert.ok(seen.length > 0 && !seen.some((x) => x.startsWith('POST')), 'the browser never sent the save');
    up = 'on'; seen.length = 0; assert.equal(await run(), 'door'); assert.equal(seen.filter((x) => x.includes('setStatus')).length, 1);
  } finally { await page.close(); far.close(); near.close(); far.closeAllConnections(); near.closeAllConnections(); }
});

test('chats door: archive, block, AI pause, clear and the forwarded mark use the older way when it is off (ON); a lost answer never does', { skip }, async () => {
  const go = (x) => x.page.evaluate(async () => { const out = []; for (const [a, b] of [['setFlag', { field: 'archived', value: true }], ['setFlag', { field: 'blocked', value: true }], ['setAi', { active: false }], ['clearCheck', {}], ['markForwarded', { waMessageId: 'w1' }]]) { W1_CH.fallback = false; try { out.push((await w1ChTry(a, Object.assign({ phone: '100' }, b))) === null ? 'older' : 'door'); } catch (e) { out.push(e.message); } } return out; });
  const off = await open(false, 'nocors'); assert.deepEqual(await go(off), Array(5).fill(NET)); await off.page.close();
  const on = await open(true, 'nocors'); assert.deepEqual(await go(on), Array(5).fill('older')); assert.equal(on.real.length, 0); await on.page.close();
  const lost = await open(true, 'lost'); assert.deepEqual(await go(lost), Array(5).fill(LOST)); await lost.page.close();
});
