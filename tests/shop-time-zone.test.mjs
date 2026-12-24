// Run with:  node --test tests/shop-time-zone.test.mjs
// The seller's own time zone (switch W1_STZ, OFF): Business settings, after first-time setup, the notice and the reports. Door faked; test data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let chromium = null;
try { chromium = createRequire(import.meta.url)('playwright').chromium; } catch (e) { try { chromium = createRequire('/opt/node-tools/node_modules/')('playwright').chromium; } catch (e2) { chromium = null; } }
const skip = chromium ? false : 'Playwright is not installed';
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
test('switch OFF, ASCII, one webhook address, no fixed seller, market or default zone', () => {
  assert.match(html, /const W1_STZ = \{ flag: false,/);
  const js = html.slice(html.indexOf('w1-shop-time-zone:js:start'), html.indexOf('w1-shop-time-zone:js:end'));
  assert.equal([...js].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.deepEqual(js.match(/https?:\/\/[^'"\s]+/g), ['https://sparklly.site/webhook/seller-order-asks']);
  assert.ok(!/innerHTML|localStorage|seller_id|chat_id|Baghdad|iraq|\+03|UTC\+/i.test(js));
  const css = js.slice(js.indexOf(':css:start'), js.indexOf(':css:end')); assert.ok(!/#[0-9a-fA-F]{3,8}\b(?=[;\s])|rgba?\(/.test(css));
});
let server; let browser; let base;
test.before(async () => {
  if (!chromium) return;
  server = await new Promise((ok) => { const s = http.createServer((q, r) => { const u = q.url.split('?')[0]; const f = path.join(root, u === '/' ? '/index.html' : u); if (!f.startsWith(root) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': f.endsWith('.html') ? 'text/html' : f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' }); r.end(fs.readFileSync(f)); }); s.listen(0, '127.0.0.1', () => ok(s)); });
  base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch();
});
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });
// A small copy of the door: nothing is stored without confirm.
function door(first) {
  let v = first || null; const view = () => ({ ok: true, answered: v !== null, value: v, localTime: v ? 'Thursday 11:40' : null });
  return (b) => {
    if (b.action === 'time_zone_get') return { json: view() };
    if (b.action === 'time_zone_undo') { v = b.undoId === 'z1:-' ? null : b.undoId.slice(3); return { json: Object.assign(view(), { undoId: 'z1:x' }) }; }
    if (!/^[A-Z]\w+\//.test(b.value)) return { json: { ok: false, error: 'bad_value', message: 'Test: not a time zone we know.' } };
    if (b.confirm !== true) return { json: { ok: false, error: 'needs_confirmation', value: b.value, message: 'Test: is it 11:40 there?', needs: 'confirm' } };
    const before = v; v = b.value; return { json: Object.assign(view(), { undoId: 'z1:' + (before || '-') }) };
  };
}
async function open(flag, handler, reports) {
  const page = await browser.newPage({ viewport: { width: 400, height: 850 }, timezoneId: 'America/Bogota' }); const calls = [];
  await page.route('**/*', (route) => {
    const q = route.request(); const u = q.url(); if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (q.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    const send = (a) => route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json || {}) });
    if (u.includes('/webhook/seller-order-asks')) { const b = JSON.parse(q.postData()); calls.push(b); return send(handler ? handler(b) : { status: 503 }); }
    if (u.includes('/webhook/seller-reports') && reports) return send({ json: reports });
    if (u.includes('/webhook/')) return send({ status: 404 });
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' });
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(500);
  await page.evaluate((f) => { getValidAuthToken = async function () { return 'test-token'; }; W1_STZ.flag = f; }, flag); return { page, calls };
}
const tap = async (page, name, i) => { await page.evaluate(([n, k]) => document.querySelectorAll('[data-w1stz="' + n + '"]')[k].click(), [name, i || 0]); await page.waitForTimeout(250); };
const type = (page, v) => page.evaluate((t) => { document.querySelector('[data-w1stz="place"]').value = t; }, v);
const txt = (page, s) => page.evaluate((q) => { const e = document.querySelector(q); return e ? e.textContent : null; }, s);
const load = async (page) => { await page.evaluate(() => w1StzLoad()); await page.waitForTimeout(200); };
const NOTICE = { id: 7, type: 'system_alert', title: 'Which time zone is your shop in?', message: 'x' };

test('OFF: no field, no setup step, no notice tap, no report button, no door call', { skip }, async () => {
  const { page, calls } = await open(false, door(), { ok: false, error: 'time_zone_needed', message: 'Test: choose first.' });
  await page.evaluate(async () => { await loadBizSettings(); startOnboardingChat(); document.getElementById('onboarding-overlay').style.display = 'flex'; }); await page.evaluate(() => { document.getElementById('onboarding-overlay').style.display = 'none'; openSalesScreen(); }); await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => document.querySelectorAll('#w1stz-row, #w1stz-win, [data-w1stz]').length), 0); assert.equal(await page.evaluate((n) => w1NoticeTap(n), NOTICE), ''); assert.match(await txt(page, '#sr-content'), /Test: choose first\./); assert.equal(calls.length, 0); await page.close();
});
test('Settings: nothing chosen is said plainly, the phone zone is only offered; saved only after Yes; Undo puts it back', { skip }, async () => {
  const { page, calls } = await open(true, door()); await page.evaluate(() => loadBizSettings()); await page.waitForTimeout(400);
  assert.match(await txt(page, '#w1stz-row'), /Shop time zone.*Not chosen yet\./); assert.equal(await page.evaluate(() => document.querySelector('[data-w1stz="place"]').value), ''); assert.ok(calls.every((c) => c.action === 'time_zone_get'));
  const n = calls.length; await tap(page, 'phone'); assert.deepEqual(calls[n], { token: 'test-token', action: 'time_zone_set', value: 'America/Bogota' });
  assert.equal(await txt(page, '#w1stz-row .w1stz-msg'), 'Test: is it 11:40 there?'); assert.match(await txt(page, '.w1stz-now'), /Not chosen/);
  await tap(page, 'no'); assert.equal(calls.length, n + 1); await tap(page, 'phone'); await tap(page, 'yes');
  assert.deepEqual(calls[n + 2], { token: 'test-token', action: 'time_zone_set', value: 'America/Bogota', confirm: true }); assert.equal(await txt(page, '.w1stz-now'), 'Your shop is in America/Bogota. It is now Thursday 11:40 there.'); assert.equal(await txt(page, '#w1stz-row .w1stz-msg'), 'Saved.');
  await tap(page, 'undo'); assert.deepEqual(calls[n + 3], { token: 'test-token', action: 'time_zone_undo', undoId: 'z1:-' }); assert.match(await txt(page, '.w1stz-now'), /Not chosen/); await page.close();
});
test('Settings: a typed city finds its zone, several matches become buttons, an unknown word shows the words of the door', { skip }, async () => {
  const { page, calls } = await open(true, door('Europe/Paris')); await load(page);
  await type(page, 'sao paulo'); await tap(page, 'next'); assert.equal(calls.at(-1).value, 'America/Sao_Paulo');
  const n = calls.length; await type(page, 'america indiana'); await tap(page, 'next'); assert.equal(calls.length, n); assert.match(await txt(page, '#w1stz-row .w1stz-msg'), /Which one/); const picks = await page.evaluate(() => [...document.querySelectorAll('[data-w1stz="pick"]')].map((b) => b.textContent)); assert.ok(picks.length > 1); await tap(page, 'pick', 1); assert.equal(calls.at(-1).value, picks[1]);
  await type(page, 'zzz'); await tap(page, 'next'); assert.equal(calls.at(-1).value, 'zzz'); assert.match(await txt(page, '#w1stz-row .w1stz-msg'), /not a time zone we know/);
  const m = calls.length; await type(page, ''); await tap(page, 'next'); assert.equal(calls.length, m); assert.match(await txt(page, '#w1stz-row .w1stz-msg'), /Type your city/);
  assert.ok(await page.evaluate(() => { document.getElementById('business-tab-content').style.display = 'flex'; return [...document.querySelectorAll('#w1stz-row button')].every((b) => parseFloat(getComputedStyle(b).minHeight) >= 44); })); await page.close();
});
test('Door not live: no field. A failed read says so and offers nothing to save. A lost answer is not called "nothing changed"', { skip }, async () => {
  const a = await open(true); await load(a.page); assert.equal(await txt(a.page, '#w1stz-row'), null); await a.page.close();
  const b = await open(true, () => ({ json: { ok: false, error: 'lookup_failed', message: 'Test: could not read.' } })); await load(b.page); assert.match(await txt(b.page, '#w1stz-row'), /Test: could not read\./); assert.equal(await txt(b.page, '[data-w1stz="next"]'), null); await b.page.close();
  const ok = door(); const c = await open(true, (x) => (x.confirm ? { json: [] } : ok(x))); await load(c.page); await tap(c.page, 'phone'); await tap(c.page, 'yes'); assert.match(await txt(c.page, '#w1stz-row .w1stz-msg'), /cannot tell if it was saved/); assert.equal(c.calls.filter((x) => x.confirm).length, 1); await c.page.close();
});
test('First-time setup: asked after the setup chat ends, with X and Not now; not after Skip, not when answered, not when the door is off', { skip }, async () => {
  const finish = async (page, how) => { await page.evaluate((h) => { document.getElementById('onboarding-overlay').style.display = 'flex'; startOnboardingChat(); if (h === 'skip') skipOnboarding(); else document.getElementById('onboarding-overlay').style.display = 'none'; }, how); await page.waitForTimeout(400); };
  const a = await open(true, door()); await finish(a.page); assert.match(await txt(a.page, '#w1stz-card'), /Which time zone is your shop in\?/); assert.equal(await txt(a.page, '#w1stz-win [data-w1stz="done"]'), 'Not now');
  await tap(a.page, 'phone'); await tap(a.page, 'yes'); assert.equal(await txt(a.page, '#w1stz-win [data-w1stz="done"]'), 'Done'); await tap(a.page, 'close'); assert.equal(await txt(a.page, '#w1stz-win'), null); await finish(a.page); assert.equal(await txt(a.page, '#w1stz-win'), null); await a.page.close();
  const b = await open(true, door()); await finish(b.page, 'skip'); assert.equal(await txt(b.page, '#w1stz-win'), null); await finish(b.page); await tap(b.page, 'done'); assert.equal(await txt(b.page, '#w1stz-win'), null); assert.ok(b.calls.every((c) => c.action === 'time_zone_get')); await b.page.close();
  const c = await open(true); await finish(c.page); assert.equal(await txt(c.page, '#w1stz-win'), null); await c.page.close();
});
test('Notice: only the time zone notice leads to the field; other notices keep their tap', { skip }, async () => {
  const { page } = await open(true, door()); assert.equal(await page.evaluate((n) => w1NoticeTap(n), NOTICE), 'w1StzFromNotice(7)');
  assert.equal(await page.evaluate((n) => w1NoticeTap(n), Object.assign({}, NOTICE, { title: 'Other' })), ''); assert.equal(await page.evaluate(() => w1NoticeTap({ id: 3, type: W1_NOTICE_OPENS_CHATS[0] })), 'w1OpenChatsFromNotice(3)');
  assert.match(await page.evaluate((n) => renderNotificationItem(n), NOTICE), /w1StzFromNotice\(7\)/);
  await page.evaluate(() => w1StzFromNotice(7)); await page.waitForTimeout(400); assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('business-tab-content')).display), 'flex'); assert.ok(await txt(page, '#w1stz-row')); await page.close();
});
test('Reports: the refusal keeps its words and a button opens the field; another refusal has no button', { skip }, async () => {
  const a = await open(true, door(), { ok: false, error: 'time_zone_needed', message: 'Test: choose first.' }); await a.page.evaluate(() => openSalesScreen()); await a.page.waitForTimeout(400);
  assert.match(await txt(a.page, '#sr-content'), /Test: choose first\./); await tap(a.page, 'report'); await a.page.waitForTimeout(400); assert.ok(await txt(a.page, '#w1stz-row')); assert.equal(await a.page.evaluate(() => document.getElementById('sr-tab-content').style.display), 'none'); await a.page.close();
  const b = await open(true, door(), { ok: false, error: 'read_failed', message: 'Test: read failed.' }); await b.page.evaluate(() => openSalesScreen()); await b.page.waitForTimeout(400); assert.match(await txt(b.page, '#sr-content'), /Test: read failed\./); assert.equal(await txt(b.page, '[data-w1stz="report"]'), null); await b.page.close();
});
