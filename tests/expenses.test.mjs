// Run with:  node --test tests/expenses.test.mjs
// Expenses window, behind switch W1_XP (OFF). The seller-manage door is faked with the shapes of AGENT1's branch; test data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { withDoorQuestion } from './door-question.mjs';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let chromium = null;
try { chromium = createRequire(import.meta.url)('playwright').chromium; } catch (e) { try { chromium = createRequire('/opt/node-tools/node_modules/')('playwright').chromium; } catch (e2) { chromium = null; } }
const skip = chromium ? false : 'Playwright is not installed';
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await new Promise((resolve) => { const s = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(fs.readFileSync(file)); }); s.listen(0, '127.0.0.1', () => resolve(s)); }); base = 'http://127.0.0.1:' + server.address().port; browser = withDoorQuestion(await chromium.launch()); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

const ROWS = [{ expenseId: 'e-1', day: '2026-12-20', amount: 12.5, currency: 'USD', text: '12.50 USD', category: 'fuel', note: '<b>Test</b> note' }, { expenseId: 'e-2', day: '2026-12-19', amount: 50000, currency: 'IQD', text: '50000 IQD', category: null, note: null }];
const LIST = { ok: true, from: null, to: null, count: 2, totals: [{ currency: 'USD', text: '12.50 USD', count: 1 }, { currency: 'IQD', text: '50000 IQD', count: 1 }], byCategory: [{ category: 'fuel', totals: [{ text: '12.50 USD' }] }, { category: null, totals: [{ text: '50000 IQD' }] }], expenses: ROWS, notShown: 0 };
const CARD = [{ label: 'Amount', after: '7.250 KWD' }, { label: 'Currency', after: 'KWD' }, { label: 'Day', after: 'Saturday, 26 December 2026' }, { label: 'For', after: 'rent' }, { label: 'Note', after: '(none)' }];
async function open(flag, more) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } }); const calls = [];
  await page.route('**/*', async (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (u.endsWith('/webhook/seller-manage')) { const b = JSON.parse(route.request().postData()); calls.push(b); let a = more ? await more(b, calls) : null; if (a === 'lost') return route.abort('connectionreset'); if (typeof a === 'number') return route.fulfill({ status: a, headers: h, body: 'x' });
      a = a || (b.action === 'expenses_list' ? LIST : b.action === 'apply' ? { ok: true, applied: true, undoId: 'undo-1234' } : b.action === 'undo' ? { ok: true, undone: true } : { ok: true, proposalId: 'p-1', card: CARD }); return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: JSON.stringify(a) }); }
    return route.fulfill({ status: u.includes('/webhook/') ? 404 : 200, contentType: 'application/json', headers: h, body: '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(600);
  await page.evaluate((f) => { getValidAuthToken = async function () { return 'test-token'; }; W1_XP.flag = f; w1XpOpen(); }, flag); await page.waitForTimeout(300);
  const tap = async (n, i) => { await page.evaluate(([k, x]) => document.querySelectorAll('[data-w1xp="' + k + '"]')[x || 0].click(), [n, i]); await page.waitForTimeout(250); };
  const txt = (s) => page.evaluate((q) => { const e = document.querySelector(q); return e ? e.textContent : null; }, s); const has = (n) => page.evaluate((k) => document.querySelectorAll('[data-w1xp="' + k + '"]').length, n); return { page, calls, tap, txt, has };
}
const real = (calls, a) => calls.filter((c) => c.action === a);
test('switch OFF, ASCII, one address, no seller id, no currency or market named, no own money maths', () => {
  assert.match(html, /const W1_XP = \{ flag: false,/); const js = html.slice(html.indexOf('w1-expenses:js:start'), html.indexOf('w1-expenses:js:end')); assert.equal([...js].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.equal((js.match(/https:\/\/sparklly/g) || []).length, 1); assert.ok(!/innerHTML|rest\/v1|localStorage|seller_id|chat_id|parseFloat|toFixed|\b(IQD|USD|EUR|GBP)\b/i.test(js));
});
test('OFF: no row in Settings, does not open, no call', { skip }, async () => { const { page, calls } = await open(false); assert.equal(await page.evaluate(() => !!document.getElementById('w1xp-overlay') || !!document.getElementById('w1xp-entry')), false); assert.equal(calls.length, 0); await page.close(); });
test('list: this month first, one total for each currency, never one mixed number; text of a note is never code', { skip }, async () => {
  const { page, calls, txt, has, tap } = await open(true); assert.deepEqual(calls, [{ action: 'expenses_list', period: 'this_month', token: 'test-token' }]); const t = await txt('#w1xp-totals'); assert.match(t, /Total: 12\.50 USD[\s\S]*Total: 50000 IQD[\s\S]*own total/); assert.match(t, /fuel: 12\.50 USD[\s\S]*Not named: 50000 IQD/);
  assert.equal(await has('edit'), 2); assert.match(await txt('[data-expense="e-1"]'), /<b>Test<\/b> note/); assert.equal(await page.evaluate(() => document.querySelectorAll('#w1xp-body b').length), 0);
  await tap('period-all'); assert.equal(calls[1].period, 'all'); await tap('period-dates'); assert.equal(calls.length, 2, 'dates are asked first'); await page.fill('#w1xp-in-from', '2026-12-01'); await tap('show'); assert.deepEqual(calls[2], { action: 'expenses_list', from: '2026-12-01', token: 'test-token' }); await tap('done'); assert.equal(await page.evaluate(() => document.getElementById('w1xp-overlay').classList.contains('open')), false); await page.close();
});
test('add: nothing is saved before the tap on the full card; saved once; then Undo, once', { skip }, async () => {
  const { page, calls, tap, txt, has } = await open(true); await tap('add'); await tap('next'); assert.match(await txt('#w1xp-note'), /amount first/); await page.fill('#w1xp-in-amount', '\u0667\u066b\u0662\u0665\u0660'); await page.fill('#w1xp-in-currency', 'KWD'); await page.fill('#w1xp-in-category', 'rent'); await tap('next');
  assert.deepEqual(real(calls, 'expense_add'), [{ action: 'expense_add', amount: '7.25', currency: 'KWD', category: 'rent', token: 'test-token' }]); assert.match(await txt('#w1xp-preview'), /Amount: 7\.250 KWD[\s\S]*Day: Saturday, 26 December 2026[\s\S]*Nothing is saved yet/); assert.equal(real(calls, 'apply').length, 0);
  await page.evaluate(() => { const b = document.querySelector('[data-w1xp="confirm"]'); b.click(); b.click(); }); await page.waitForTimeout(500); assert.deepEqual(real(calls, 'apply'), [{ action: 'apply', proposalId: 'p-1', token: 'test-token' }]); assert.match(await txt('#w1xp-said'), /Saved/);
  await page.evaluate(() => { const b = document.querySelector('[data-w1xp="undo"]'); b.click(); b.click(); }); await page.waitForTimeout(500); assert.deepEqual(real(calls, 'undo'), [{ action: 'undo', undoId: 'undo-1234', token: 'test-token' }]); assert.match(await txt('#w1xp-said'), /Undone/); assert.equal(await has('undo'), 0); await page.close();
});
test('going back from the card keeps what was typed and saves nothing', { skip }, async () => { const { page, calls, tap } = await open(true); await tap('add'); await page.fill('#w1xp-in-amount', '9'); await page.fill('#w1xp-in-note', 'Test words'); await tap('next'); await tap('cancel'); assert.equal(await page.inputValue('#w1xp-in-note'), 'Test words'); assert.equal(await page.inputValue('#w1xp-in-amount'), '9'); assert.equal(real(calls, 'apply').length, 0); await page.close(); });
test('two currencies: the door asks, her real choices are buttons, one tap goes on; the same for the day', { skip }, async () => {
  const no = (error, ids) => ({ ok: false, error, message: 'Test question ' + error, choices: ids.map((id) => ({ id, label: id })) });
  const { page, calls, tap, txt, has } = await open(true, (b) => (b.action !== 'expense_add' ? null : !b.currency ? no('currency_needed', ['USD', 'IQD']) : !b.day ? no('day_needed', ['2026-12-25', '2026-12-26']) : null)); await tap('add'); await page.fill('#w1xp-in-amount', '5'); await tap('next'); assert.match(await txt('#w1xp-note'), /currency_needed/); assert.equal(await has('choice'), 2);
  await tap('choice', 1); assert.match(await txt('#w1xp-note'), /day_needed/); await tap('choice', 0); assert.deepEqual(real(calls, 'expense_add').pop(), { action: 'expense_add', amount: '5', currency: 'IQD', day: '2026-12-25', token: 'test-token' }); assert.equal(await has('confirm'), 1); await page.close();
});
test('change: sends only what is different, an emptied note is cleared, the card shows before and after', { skip }, async () => {
  const { page, calls, tap, txt } = await open(true, (b) => (b.action === 'expense_edit' ? { ok: true, proposalId: 'p-2', card: [{ label: 'Amount', before: '12.50 USD', after: '13.00 USD' }, { label: 'Currency', after: 'USD' }] } : null)); await tap('edit'); await tap('next'); assert.match(await txt('#w1xp-note'), /Change something/); assert.equal(await page.inputValue('#w1xp-in-day'), '2026-12-20');
  await page.fill('#w1xp-in-amount', '13'); await page.fill('#w1xp-in-note', ''); await tap('next'); assert.deepEqual(real(calls, 'expense_edit'), [{ action: 'expense_edit', expenseId: 'e-1', amount: '13', note: '', token: 'test-token' }]); assert.match(await txt('#w1xp-preview'), /Amount: 13\.00 USD \(now: 12\.50 USD\)/); await tap('confirm'); assert.match(await txt('#w1xp-said'), /Changed/); await page.close();
});
test('delete: the card shows what goes; only the tap deletes; Undo is offered', { skip }, async () => {
  const { page, calls, tap, txt, has } = await open(true, (b) => (b.action === 'expense_delete' ? { ok: true, proposalId: 'p-3', card: [{ label: 'Amount', before: '50000 IQD' }] } : null)); await tap('delete', 1); assert.deepEqual(real(calls, 'expense_delete'), [{ action: 'expense_delete', expenseId: 'e-2', token: 'test-token' }]); assert.match(await txt('#w1xp-preview'), /before you delete[\s\S]*Amount: 50000 IQD/); assert.equal(real(calls, 'apply').length, 0);
  await tap('confirm'); assert.equal(real(calls, 'apply')[0].proposalId, 'p-3'); assert.match(await txt('#w1xp-said'), /Deleted/); assert.equal(await has('undo'), 1); await page.close();
});
test('a lost or unclear answer is said as such and never sent again; a plain refusal keeps its own words', { skip }, async () => {
  for (const [a, re] of [['lost', /do not know if it worked/], [{ ok: false, error: 'unconfirmed', message: 'x' }, /do not know if it worked/], [{ ok: false, error: 'changed', message: 'Test: ask again.' }, /Test: ask again/]]) { const { page, calls, tap, txt, has } = await open(true, (b) => (b.action === 'apply' ? a : null)); await tap('delete'); await tap('confirm'); await page.waitForTimeout(300); assert.match(await txt('#w1xp-said'), re); assert.equal(await has('undo'), 0); assert.equal(real(calls, 'apply').length, 1); assert.equal(real(calls, 'expenses_list').length, 2); await page.close(); }
});
test('time zone not known: the days are asked; the door off, a switch off and no connection each have plain words', { skip }, async () => {
  const z = await open(true, (b) => (b.period ? { ok: false, error: 'day_needed', message: 'Test: which days?' } : null)); await z.page.waitForTimeout(200); assert.match(await z.txt('#w1xp-note'), /which days/); assert.equal(await z.page.evaluate(() => !!document.getElementById('w1xp-in-from')), true); await z.page.close();
  for (const [a, re] of [[503, /not available yet/], [{ ok: false, error: 'bad_action', message: 'x' }, /not available yet/], ['lost', /internet connection/], [{ ok: false, error: 'not_logged_in' }, /sign in again/]]) { const { page, txt } = await open(true, () => a); assert.match(await txt('#w1xp-note'), re); await page.close(); }
});
test('closed while saving: a failure is still said, a success opens nothing', { skip }, async () => {
  for (const ok of [true, false]) { const { page, tap } = await open(true, async (b) => { if (b.action !== 'apply') return null; await new Promise((r) => setTimeout(r, 500)); return ok ? null : 'lost'; }); const said = []; page.on('dialog', (d) => { said.push(d.message()); d.accept(); }); await tap('delete'); await page.evaluate(() => { document.querySelector('[data-w1xp="confirm"]').click(); }); await page.waitForTimeout(100); await tap('close'); await page.waitForTimeout(800); assert.equal(said.length, ok ? 0 : 1); assert.equal(await page.evaluate(() => document.getElementById('w1xp-overlay').classList.contains('open')), false); await page.close(); }
});
test('every box and line of the window has its own id', { skip }, async () => { const { page, tap } = await open(true); await tap('edit'); assert.deepEqual(await page.evaluate(() => { const a = [...document.querySelectorAll('[id^="w1xp-"]')].map((e) => e.id); return a.filter((x, i) => a.indexOf(x) !== i); }), []); await page.close(); });
test('a long list comes in parts: "show more" asks for the next one, nothing is drawn twice; the profit line is there', { skip }, async () => {
  const row = (i) => Object.assign({}, ROWS[1], { expenseId: 'n-' + i }); const part = (a, b) => Array.from({ length: b - a }, (_, i) => row(a + i)); let lose = true;
  const { page, calls, tap, txt, has } = await open(true, (b) => { if (b.action !== 'expenses_list') return null; if (!b.skip) return Object.assign({}, LIST, { count: 120, expenses: part(0, 50), notShown: 70 }); if (b.skip === 50 && lose) { lose = false; return 'lost'; } return b.skip === 50 ? Object.assign({}, LIST, { expenses: part(49, 100), notShown: 20 }) : Object.assign({}, LIST, { expenses: part(100, 120), notShown: 0 }); });
  const n = () => page.evaluate(() => document.querySelectorAll('[data-expense]').length); assert.equal(await n(), 50); assert.match(await txt('#w1xp-totals'), /not part of your profit numbers yet/); await tap('more'); assert.match(await txt('#w1xp-note'), /internet connection/); assert.equal(await n(), 50);
  await tap('more'); assert.equal(await n(), 100); await tap('more'); assert.equal(await n(), 120); assert.equal(await has('more'), 0); assert.deepEqual(calls.map((c) => c.skip), [undefined, 50, 50, 100]); assert.ok(calls.every((c) => c.period === 'this_month')); await page.close();
});
test('add: 25.000 in a currency without small coins is asked, the choice goes to the page exactly and is not asked twice; close sends nothing', { skip }, async () => {
  const { page, calls, tap } = await open(true); await tap('add'); await page.fill('#w1xp-in-amount', '25.000'); await page.fill('#w1xp-in-currency', 'IQD'); await tap('next'); assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#w1pq .main')].map((b) => b.textContent)), ['25000 IQD', '25 IQD']);
  await page.click('[data-w1pq="close"]'); await page.waitForTimeout(100); assert.equal(real(calls, 'expense_add').length, 0); await page.fill('#w1xp-in-amount', '12.5'); await tap('next'); await page.click('[data-w1pq="two-1"]'); await page.waitForTimeout(300); assert.deepEqual(real(calls, 'expense_add').map((c) => c.amount), ['12.5']); await tap('cancel'); await tap('next'); assert.equal(await page.locator('#w1pq').count(), 0); assert.equal(real(calls, 'expense_add').length, 2); await page.close();
});
test('a lost answer: the list then shows every day, so the expense cannot be missed; the words follow the language of the app', { skip }, async () => {
  const { page, calls, tap, txt } = await open(true, (b) => (b.action === 'apply' ? 'lost' : null)); await tap('add'); await page.fill('#w1xp-in-amount', '5'); await tap('next'); await tap('confirm'); await page.waitForTimeout(300); assert.match(await txt('#w1xp-said'), /do not know if it worked/); assert.equal(calls.at(-1).period, 'all');
  for (const [l, w] of [['ar', '\u0627\u0644\u0645\u0635\u0627\u0631\u064a\u0641'], ['es', 'Gastos'], ['fr', 'D\u00e9penses'], ['tr', 'Giderler'], ['zz', 'Expenses']]) assert.equal(await page.evaluate((v) => { currentLang = v; return W1_XP_TEXT.title; }, l), w);
  assert.deepEqual(await page.evaluate(() => { const k = (o) => Object.keys(o).sort().join() + Object.keys(o.periods).sort() + Object.keys(o.fields).sort(); return Object.values(W1_XP_WORDS).map(k).filter((x) => x !== k(W1_XP_WORDS.en)).length; }), 0); await page.close();
});
