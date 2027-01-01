// Run with:  node --test tests/ads-tracking.test.mjs
// Ads results: Today status and rejected ads, behind switch W1_ART (OFF). The doors are faked; test data only.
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
async function open(flag, handler, g) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } }); const calls = [];
  await page.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (u.includes('/webhook/seller-ads-read') || u.includes('/webhook/seller-ads-reports')) { const b = JSON.parse(route.request().postData()); calls.push(b); const a = handler ? handler(b) : { status: 503, json: { ok: false, code: 'not_ready' } }; return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json) }); }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(600);
  await page.evaluate(([f, g]) => { getValidAuthToken = async function() { return 'test-token'; }; W1_ARS.flag = f; W1_ART.flag = !!g; }, [flag, g]);
  return { page, calls };
}
test('switch OFF, ASCII, read-only, one address, no seller id', () => {
  assert.match(html, /const W1_ART = \{ flag: false \}/);
  const js = html.slice(html.indexOf('w1-ads-tracking:js:start'), html.indexOf('w1-ads-tracking:js:end'));
  assert.equal([...js].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok((js.match(/https:\/\/sparklly/g) || []).length === 1 && js.includes('/webhook/seller-ads-reports'));
  assert.ok(!/innerHTML|rest\/v1|localStorage|seller_id|chat_id|\b(IQD|USD|EUR|GBP)\b|prepare|confirm/.test(js));
});
const M = (s, c, cp) => ({ spend: s, impressions: 1, clicks: 1, conversations: c, costPerConversation: cp });
const door = (b) => {
  if (b.action === 'overview') return { json: { ok: true, currency: 'KWD', meta: Object.assign({ label: 'Reported by Meta' }, M(1, 1, 1)), business: null, businessNote: 'n' } };
  if (b.action === 'status_today') return { json: { ok: true, currency: 'KWD', numbers: M(2.5, 4, 0.625), text: 'Door sentence, English only.', ads: { total: 3, active: 2, paused: 0, inReview: 0, rejected: 1, needsPayment: 0, other: 0 }, adSets: { checked: 2, learning: 1, outOfBudget: 0 }, next: ['Door next step.'] } };
  if (b.action === 'rejected') return { json: { ok: true, count: 2, ads: [{ id: '1', name: 'Test ad one', status: 'REJECTED', why: ['Test policy reason.'], next: 'Edit the text and send it again.' }, { id: '2', name: 'Test ad two', status: 'REJECTED', why: ['Meta did not give a reason for this ad.'], next: 'Door next.' }] } };
};
const txt = (page, sel) => page.evaluate((s) => document.querySelector(s).textContent, sel);
test('both switches OFF or W1_ART OFF: nothing extra, no reports call', { skip }, async () => {
  const { page, calls } = await open(true, door, false); await page.evaluate(() => w1ArsOpen()); await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => !!document.getElementById('w1art-today') || !!document.querySelector('[data-w1art]')), false); assert.ok(calls.every((c) => c.action === 'overview')); await page.close();
});
test('ON: Today shows the plain text, the counts and the next steps; Rejected ads lists each with the reason and what to do, and says when Meta gave no reason; Back returns', { skip }, async () => {
  const { page, calls } = await open(true, door, true); await page.evaluate(() => w1ArsOpen()); await page.waitForTimeout(600);
  assert.deepEqual(calls.find((c) => c.action === 'status_today'), { token: 'test-token', action: 'status_today' });
  const t = await txt(page, '#w1art-today'); assert.doesNotMatch(t, /Door sentence|Door next/); assert.match(t, /2\.500 KWDSpent/); assert.match(t, /4Conversations/); assert.match(t, /Active: 2/); assert.match(t, /Rejected: 1/); assert.match(t, /Learning: 1/); assert.match(t, /Open Rejected ads to see why\./);
  await page.evaluate(() => document.querySelector('[data-w1art="rejected"]').click()); await page.waitForTimeout(500); assert.deepEqual(calls.find((c) => c.action === 'rejected'), { token: 'test-token', action: 'rejected' });
  const r = await txt(page, '#w1ars-body'); assert.match(r, /Test ad one/); assert.match(r, /Why: Test policy reason\./); assert.match(r, /What to do: Change the ad as the reason says/); assert.match(r, /Meta gave no reason for this one\./);
  await page.click('#w1ars-back'); await page.waitForTimeout(500); assert.match(await txt(page, '#w1ars-body'), /Reported by Meta/); await page.close();
});
test('ON: the reports door off (bad_action) leaves the Ads results window as it was', { skip }, async () => {
  const { page } = await open(true, (b) => b.action === 'overview' ? door(b) : { json: { ok: false, code: 'bad_action', message: 'x' } }, true); await page.evaluate(() => w1ArsOpen()); await page.waitForTimeout(600);
  assert.equal(await page.evaluate(() => !!document.getElementById('w1art-today')), false); assert.match(await txt(page, '#w1ars-body'), /Reported by Meta/); await page.close();
});
test('ON: when the ad account time zone cannot be read, Today says so and Try again fills it', { skip }, async () => {
  let n = 0; const { page } = await open(true, (b) => (b.action === 'status_today' && !n++ ? { json: { ok: false, code: 'timeZoneUnreadable', message: 'Test: zone not read.' } } : door(b)), true); await page.evaluate(() => w1ArsOpen()); await page.waitForTimeout(500);
  assert.match(await txt(page, '#w1art-today'), /Test: zone not read\./); await page.evaluate(() => document.querySelector('#w1art-today .w1ars-retry').click()); await page.waitForTimeout(400); assert.match(await txt(page, '#w1art-today'), /Active: 2/); await page.close();
});
