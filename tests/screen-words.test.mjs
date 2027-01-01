// Run with:  node --test tests/screen-words.test.mjs
// The ads results, today status and parcels windows in the seller's own language (seller-screen-words door). The doors are faked; test data only.
// The words are made-up marks (no real language needed): the screens must show whatever the door answers, in any script.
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
let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await new Promise((resolve) => { const s = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(fs.readFileSync(file)); }); s.listen(0, '127.0.0.1', () => resolve(s)); }); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });
const M = { spend: 2, impressions: 1, clicks: 1, conversations: 1, costPerConversation: 2 };
const doors = {
  'seller-ads-read': (b) => b.action === 'overview' ? { ok: true, currency: 'KWD', timeZone: 'Test/Zone', meta: Object.assign({ label: 'Reported by Meta' }, M), business: null } : { ok: true, currency: 'KWD', rows: [{ id: '1', name: 'Test row', status: 'ACTIVE', metrics: M }] },
  'seller-ads-reports': () => ({ ok: true, currency: 'KWD', numbers: M, ads: { total: 1, active: 1, paused: 0, inReview: 0, rejected: 0, needsPayment: 0 }, adSets: null, adSetsNote: 'x', text: 'Door sentence', next: ['Door next'] }),
  'shipping-reads': () => ({ ok: true, shipments: [{ shipmentId: 's1', orderId: 7, status: 'in_transit', statusLabel: 'Door label', cod: null }] })
};
// words: how the fake words door answers a key; null = the door does not exist (404).
async function open(words) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } }); const asked = []; const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    const json = (s, o) => route.fulfill({ status: s, contentType: 'application/json', headers: h, body: JSON.stringify(o) }); const name = u.split('/webhook/')[1];
    if (name === 'seller-screen-words') { const b = JSON.parse(route.request().postData()); asked.push(b); return words ? json(200, { ok: true, language: 'Test', words: Object.fromEntries(Object.entries(b.words).map(([k, v]) => [k, words(k, v)])), complete: true }) : json(404, {}); }
    if (doors[name]) return json(200, doors[name](JSON.parse(route.request().postData())));
    return json(200, []); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(600);
  await page.evaluate(() => { getValidAuthToken = async () => 'test-token'; W1_ARS.flag = true; W1_ART.flag = true; W1_TRK.flag = true; });
  return { page, asked, errors };
}
const read = (page, id) => page.evaluate((i) => { const e = document.getElementById(i); return { text: e.textContent, dir: e.getAttribute('dir') }; }, id);
const places = (v) => (v.match(/\{\w+\}/g) || []).join('');

test('the words call is off with the screens and sends only fixed words, no seller id', () => {
  const js = html.slice(html.indexOf('w1-screen-words:js:start'), html.indexOf('w1-screen-words:js:end'));
  assert.equal([...js].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok(!/innerHTML|rest\/v1|localStorage|seller_id|chat_id/.test(js));
});

test('ads results and today show the words the door gave, the sent keys fit the door rules', { skip }, async () => {
  const { page, asked, errors } = await open((k, v) => 'X-' + v);
  await page.evaluate(() => w1ArsOpen()); await page.waitForTimeout(600);
  const r = await read(page, 'w1ars-box');
  assert.match(r.text, /X-Ads results/); assert.match(r.text, /X-Spent/); assert.match(r.text, /X-From Meta/); assert.match(r.text, /X-Days are in Test\/Zone time/); assert.match(r.text, /X-Today/); assert.match(r.text, /X-Active: 1/); assert.doesNotMatch(r.text, /Nothing needs fixing/); assert.match(r.text, /X-Learning and used-up budgets/);
  assert.doesNotMatch(r.text, /Door sentence|Door next|Reported by Meta/); assert.equal(r.dir, 'ltr');
  await page.evaluate(() => document.querySelector('[data-w1ars="campaigns"]').click()); await page.waitForTimeout(400);
  assert.match((await read(page, 'w1ars-box')).text, /X-Active/);
  const keys = Object.keys(asked[0].words); assert.ok(keys.length <= 200 && keys.every((k) => /^[A-Za-z0-9_.-]+$/.test(k)));
  assert.ok(Object.values(asked[0].words).join('').length <= 20000); assert.deepEqual(Object.keys(asked[0]).sort(), ['token', 'words']);
  assert.deepEqual(errors, []); await page.close();
});

test('a right-to-left script turns the window right-to-left; a lost placeholder keeps the English line', { skip }, async () => {
  // U+05D0 is a Hebrew letter: any right-to-left script, not only one language.
  const { page } = await open((k, v) => k === 'ars.zone' ? '\u05d0' : v.split(/(\{\w+\})/).map((p) => p[0] === '{' ? p : p.replace(/[A-Za-z]/g, '\u05d0')).join(''));
  await page.evaluate(() => w1ArsOpen()); await page.waitForTimeout(600);
  const r = await read(page, 'w1ars-box'); assert.equal(r.dir, 'rtl'); assert.match(r.text, /Days are in Test\/Zone time/); assert.match(r.text, /\u20662\.000 KWD\u2069/); await page.close();
});

test('parcels: own words for the window and a known status; English again when the door is gone', { skip }, async () => {
  const { page } = await open((k, v) => 'X-' + v);
  await page.evaluate(() => w1TrkOpen()); await page.waitForTimeout(600);
  const r = await read(page, 'w1trk-box'); assert.match(r.text, /X-Parcels/); assert.match(r.text, /X-Order: 7/); assert.match(r.text, /X-On the way/); assert.doesNotMatch(r.text, /Door label/); await page.close();
  const off = await open(null); await off.page.evaluate(() => w1TrkOpen()); await off.page.waitForTimeout(600);
  const o = await read(off.page, 'w1trk-box'); assert.match(o.text, /Parcels/); assert.match(o.text, /Order: 7/); assert.match(o.text, /Door label/); assert.doesNotMatch(o.text, /X-/); assert.deepEqual(off.errors, []); await off.page.close();
});

test('a slow or hanging words door: the window is there at once, a late answer changes nothing, Close cancels', { skip }, async () => {
  const { page, errors } = await open((k, v) => 'X-' + v);
  await page.evaluate(() => { W1_WORDS.waitMs = 300; window.realToken = getValidAuthToken; let n = 0; getValidAuthToken = () => (n++ === 0 ? new Promise(() => {}) : Promise.resolve('test-token')); w1ArsOpen(); });
  assert.match((await read(page, 'w1ars-box')).text, /Loading/);
  await page.evaluate(() => w1ArsOpen()); await page.waitForTimeout(700);
  assert.match((await read(page, 'w1ars-box')).text, /X-Ads results/);
  await page.evaluate(() => { getValidAuthToken = () => new Promise(() => {}); w1ArsOpen(); w1ArsClose(); }); await page.waitForTimeout(600);
  assert.equal(await page.evaluate(() => document.getElementById('w1ars-overlay').classList.contains('open')), false); assert.deepEqual(errors, []); await page.close();
});

test('today says a real error with Try again, and claims nothing it did not read', { skip }, async () => {
  const { page } = await open(null); let n = 0;
  await page.route('**/webhook/seller-ads-reports', (route) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, body: JSON.stringify(n++ ? { ok: true, numbers: {}, ads: { total: 3, other: 3, rejected: 0, needsPayment: 0, active: 0 }, adSets: { learning: 0, outOfBudget: 0 } } : { ok: false, code: 'unavailable', message: 'Test: Meta did not answer.' }) }));
  await page.evaluate(() => w1ArsOpen()); await page.waitForTimeout(600);
  assert.match((await read(page, 'w1art-today')).text, /Test: Meta did not answer\./);
  await page.evaluate(() => document.querySelector('#w1art-today .w1ars-retry').click()); await page.waitForTimeout(500);
  const t = (await read(page, 'w1art-today')).text; assert.match(t, /Other status: 3/); assert.match(t, /another status/); assert.doesNotMatch(t, /Nothing needs fixing|Nothing has been spent/); await page.close();
});

test('the menu line never rewrites an open window; a failed words call keeps the words; a login that throws is said', { skip }, async () => {
  const { page, errors } = await open((k, v) => 'X-' + v);
  await page.evaluate(() => { const row = document.createElement('div'); row.id = 'test-row'; row.appendChild(document.createElement('span')); document.body.appendChild(row); w1ArsOpen(); w1WordsEntry(row, w1ArsTables, () => W1_ARS_TEXT.open, 'w1ars-overlay'); }); await page.waitForTimeout(700);
  assert.match((await read(page, 'w1ars-box')).text, /X-Ads results/);   // the window loaded although the line came into view
  await page.route('**/webhook/seller-screen-words', (route) => route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' } }));
  await page.evaluate(() => w1ArsOpen()); await page.waitForTimeout(600);
  assert.match((await read(page, 'w1ars-box')).text, /X-Ads results/);
  await page.evaluate(() => { getValidAuthToken = async () => { throw new Error('login not confirmed'); }; document.querySelector('[data-w1art="rejected"]').click(); }); await page.waitForTimeout(500);
  assert.doesNotMatch((await read(page, 'w1ars-box')).text, /Loading/); assert.deepEqual(errors, []); await page.close();
});

test('the menu line and the window ask for the same words, so a failed call cannot mix two languages', { skip }, async () => {
  const { page, asked } = await open((k, v) => 'X-' + v);
  await page.evaluate(() => { const row = document.createElement('div'); row.appendChild(document.createElement('span')); document.body.appendChild(row); w1WordsEntry(row, w1ArsTables, () => W1_ARS_TEXT.open, 'w1ars-overlay'); }); await page.waitForTimeout(500);
  await page.route('**/webhook/seller-screen-words', (route) => route.fulfill({ status: 503, headers: { 'access-control-allow-origin': '*' } }));
  await page.evaluate(() => w1ArsOpen()); await page.waitForTimeout(600);
  assert.ok(Object.keys(asked[0].words).some((k) => k.startsWith('art.')));
  const t = (await read(page, 'w1ars-box')).text; assert.match(t, /X-Ads results/); assert.match(t, /X-Active: 1/); await page.close();
});
