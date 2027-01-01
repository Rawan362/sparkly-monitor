// Run with:  node --test tests/expenses-profit.test.mjs
// "Profit after expenses" in the Expenses window, behind switch W1_XPP (OFF). Both doors are faked; test data only.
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
const LIST = { ok: true, from: '2026-12-01', to: '2026-12-10', count: 1, totals: [{ currency: 'USD', text: '5 USD', count: 1 }], byCategory: [], expenses: [{ expenseId: 'e-1', day: '2026-12-02', text: '5 USD' }], notShown: 0 };
const EXP = { currency: 'USD', total: 5, afterExpenses: { profitBeforeShipping: 20, realProfit: 12.5 }, problems: [] };
async function open(flag, answer, list) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } }); const calls = []; const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    const json = (j, status) => route.fulfill({ status: status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(j) });
    if (u.endsWith('/webhook/seller-manage')) return json(list || LIST);
    if (u.endsWith('/webhook/seller-ads-profit')) { calls.push(JSON.parse(route.request().postData())); return typeof answer === 'number' ? json({ code: 'not_ready' }, answer) : json(answer); }
    return json([], u.includes('/webhook/') ? 404 : 200); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(600);
  await page.evaluate((f) => { getValidAuthToken = async function () { return 'test-token'; }; W1_XP.flag = true; W1_XPP.flag = f; w1XpOpen(); }, flag); await page.waitForTimeout(900);
  const text = await page.evaluate(() => { const e = document.getElementById('w1xp-totals'); return e ? e.textContent : ''; });
  return { page, calls, errors, text };
}
test('switch OFF, ASCII, no currency named, no own money maths, door in the answers list', () => {
  assert.match(html, /const W1_XPP = \{ flag: false \}/);
  const js = html.slice(html.indexOf('w1-expenses-profit:js:start'), html.indexOf('w1-expenses-profit:js:end'));
  assert.equal([...js].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok(!/innerHTML|rest\/v1|localStorage|seller_id|chat_id|parseFloat|toFixed|\b(IQD|USD|EUR|GBP)\b/.test(js));
  assert.ok(html.slice(html.indexOf('const W1_DR = {'), html.indexOf('const W1_DR_LOST')).includes("'seller-ads-profit'"));
});
test('OFF: no profit call, the old line stays', { skip }, async () => { const a = await open(false, { ok: true, expenses: EXP }); assert.equal(a.calls.length, 0); assert.match(a.text, /not part of your profit/); await a.page.close(); });
test('ON: same days as the list; total and profit from the door', { skip }, async () => {
  const a = await open(true, { ok: true, expenses: EXP }); assert.deepEqual(a.calls[0].range, { from: '2026-12-01', to: '2026-12-10' }); assert.equal(a.calls[0].action, 'profit'); assert.equal(typeof a.calls[0].utcOffsetMinutes, 'number');
  assert.match(a.text, /Expenses counted: 5 USD.*Profit after expenses: 12\.5 USD/); assert.doesNotMatch(a.text, /not part of your profit/); assert.deepEqual(a.errors, []); await a.page.close();
});
test('ON: shipping not known is said; nothing known is never shown as 0; the door question is shown', { skip }, async () => {
  const a = await open(true, { ok: true, expenses: { ...EXP, afterExpenses: { profitBeforeShipping: 20, realProfit: null } } }); assert.match(a.text, /shipping cost not taken off: 20 USD/); await a.page.close();
  const b = await open(true, { ok: true, expenses: { currency: 'USD', total: null, afterExpenses: { profitBeforeShipping: null, realProfit: null }, problems: [{ code: 'other_currency', message: 'What is it in USD?' }] } }); assert.match(b.text, /not known yet.*What is it in USD\?/); assert.doesNotMatch(b.text, /Expenses counted|: 0/); await b.page.close();
  const c = await open(true, { ok: true, expenses: { ...EXP, afterExpenses: { profitBeforeShipping: null, realProfit: null } } }); assert.match(c.text, /A cost is still missing/); await c.page.close();
});
test('ON: server switch off or door off keeps the old line; a failure says so; one open end asks nothing', { skip }, async () => {
  for (const answer of [{ ok: true }, 503]) { const a = await open(true, answer); assert.match(a.text, /not part of your profit/); await a.page.close(); }
  const b = await open(true, 500); assert.match(b.text, /could not be read/); await b.page.close();
  const c = await open(true, { ok: true, expenses: EXP }, { ...LIST, from: null, to: null }); assert.equal(c.calls.length, 0); assert.match(c.text, /not part of your profit/); await c.page.close();
});

test('ON: too many orders is said next to the profit; the ad spend reason from the door is shown', { skip }, async () => {
  const a = await open(true, { ok: true, truncated: ['orders_created'], expenses: { ...EXP, total: 1250000 } }); assert.match(a.text, /Profit after expenses: 12\.5 USD.*not complete/); assert.match(a.text, /Expenses counted: 1,250,000 USD/); await a.page.close();
  const b = await open(true, { ok: true, truncated: [], adSpendNote: { message: 'Door: the ad account has no rate.' }, expenses: { ...EXP, afterExpenses: { profitBeforeShipping: null, realProfit: null } } }); assert.match(b.text, /Door: the ad account has no rate\./); assert.doesNotMatch(b.text, /not complete|cost is still missing/); await b.page.close();
});
