// Run with:  node --test tests/shipping-choice.test.mjs
// Shipping price choice in Settings, behind switch W1_SPC (OFF). The seller-order-asks door is faked with the shapes of AGENT1's branch; test data only.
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

const CHOICES = [{ id: 'auto', label: 'Automatic', hint: 'Test hint one.' }, { id: 'ask', label: 'Ask me every time', hint: '<b>Test</b> hint two.' }];
function door(start) {   // remembers like the real one: nothing saved = the default
  let saved = null; const view = () => ({ ok: true, value: saved || 'auto', source: saved ? 'seller' : 'default', choices: CHOICES, ...(saved === 'ask' ? {} : { note: 'Test note about invoices.' }) }); if (start) saved = start;
  return { view, answer: (b) => { if (b.action === 'shipping_price_mode_get') return view(); if (b.action === 'shipping_price_mode_set') { if (!b.confirm) return { ok: false, error: 'needs_confirmation', message: 'Test: change it?', words: 'Test words.', value: b.value }; const u = 'p1:' + (saved || '-'); saved = b.value; return { ...view(), undoId: u }; } if (b.action === 'undo') { saved = b.undoId === 'p1:-' ? null : b.undoId.slice(3); return { ...view(), undoId: 'p1:x' }; } return { ok: false, error: 'bad_action', message: 'x' }; } };
}
async function open(flag, more, start) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } }); const calls = []; const d = door(start);
  await page.route('**/*', async (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (u.endsWith('/webhook/seller-order-asks')) { const b = JSON.parse(route.request().postData()); calls.push(b); let a = more ? more(b, d, calls) : null; if (a === 'lost') return route.abort('connectionreset'); if (typeof a === 'number') return route.fulfill({ status: a, headers: h, body: 'x' }); return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: JSON.stringify(a || d.answer(b)) }); }
    return route.fulfill({ status: u.includes('/webhook/') ? 404 : 200, contentType: 'application/json', headers: h, body: '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(600);
  await page.evaluate(async (f) => { getValidAuthToken = async function () { return 'test-token'; }; W1_SPC.flag = f; if (f) await w1SpcLoad(W1_SPC); }, flag); await page.waitForTimeout(200);
  const tap = async (n, i) => { await page.evaluate(([k, x]) => document.querySelectorAll('[data-w1spc="' + k + '"]')[x || 0].click(), [n, i]); await page.waitForTimeout(300); };
  const txt = (s) => page.evaluate((q) => { const e = document.querySelector(q); return e ? e.textContent : null; }, s); const picked = () => page.evaluate(() => { const e = document.querySelector('[data-w1spc="choice"]:checked'); return e ? e.value : null; }); const shown = () => page.evaluate(() => { const e = document.getElementById('w1spc-row'); return !!e && e.style.display !== 'none'; }); return { page, calls, tap, txt, picked, shown };
}
test('switch OFF, ASCII, one address, no seller id, no currency or market named', () => {
  assert.match(html, /const W1_SPC = \{ flag: false,/); const js = html.slice(html.indexOf('w1-shipping-choice:js:start'), html.indexOf('w1-shipping-choice:js:end')); assert.equal([...js].filter((c) => c.charCodeAt(0) > 127).length, 0); assert.equal((js.match(/https:\/\/sparklly/g) || []).length, 1); assert.ok(!/innerHTML|rest\/v1|localStorage|seller_id|chat_id|\b(IQD|USD|EUR|GBP)\b/i.test(js.replace(/SELLER_CHAT_ID/g, '')));   // the open shop is only compared on the screen; the exact calls below show that no id is sent
});
test('OFF: no row and no call, also when Settings is read', { skip }, async () => { const { page, calls } = await open(false); await page.evaluate(async () => { try { await loadBizSettings(); } catch (e) { /* no login in this test */ } }); await page.waitForTimeout(200); assert.equal(await page.evaluate(() => !!document.getElementById('w1spc-row')), false); assert.equal(calls.length, 0); await page.close(); });
test('ON: Settings shows it beside the reply settings; nothing chosen = the default is named and nothing is ticked; label, hint and note as the door says them', { skip }, async () => {
  const { page, calls, txt, picked, shown } = await open(true); assert.deepEqual(calls, [{ action: 'shipping_price_mode_get', token: 'test-token' }]); assert.equal(await shown(), true); assert.equal(await picked(), null); assert.match(await txt('#w1spc-src'), /default: Automatic\. You have not chosen yet/); assert.equal(await txt('#w1spc-more'), 'Test note about invoices.'); assert.match(await txt('#w1spc-opts'), /Test hint one[\s\S]*Ask me every time[\s\S]*<b>Test<\/b>/); assert.equal(await page.evaluate(() => document.querySelectorAll('#w1spc-row b').length), 0);
  assert.equal(await page.evaluate(() => document.getElementById('w1spc-row').previousElementSibling.id), 'biz-reply-delay-hint'); await page.close();
});
test('a change is saved only after Yes, once; Undo brings the default back, once', { skip }, async () => {
  const { page, calls, tap, txt, picked } = await open(true); await tap('choice', 1); assert.match(await txt('#w1spc-msg'), /Test words\. Test: change it\?/); assert.equal(calls.filter((c) => c.confirm).length, 0);
  await page.evaluate(() => { const b = document.querySelector('[data-w1spc="yes"]'); b.click(); b.click(); }); await page.waitForTimeout(400); assert.deepEqual(calls.filter((c) => c.confirm), [{ action: 'shipping_price_mode_set', value: 'ask', confirm: true, token: 'test-token' }]); assert.equal(await picked(), 'ask'); assert.match(await txt('#w1spc-msg'), /Saved/); assert.equal(await txt('#w1spc-src'), ''); assert.equal(await txt('#w1spc-more'), '');
  await page.evaluate(() => { const b = document.querySelector('[data-w1spc="undo"]'); b.click(); b.click(); }); await page.waitForTimeout(400); assert.deepEqual(calls.filter((c) => c.action === 'undo'), [{ action: 'undo', undoId: 'p1:-', token: 'test-token' }]); assert.equal(await picked(), null); assert.match(await txt('#w1spc-msg'), /Undone/); assert.equal(await page.evaluate(() => document.querySelectorAll('[data-w1spc="undo"]').length), 0); await page.close();
});
test('No keeps what is saved', { skip }, async () => { const { page, calls, tap, picked } = await open(true, null, 'ask'); assert.equal(await picked(), 'ask'); await tap('choice', 0); await tap('no'); assert.equal(await picked(), 'ask'); assert.equal(calls.filter((c) => c.confirm).length, 0); await page.close(); });
test('a refusal keeps the door\'s words, a lost answer is read again: the screen shows only what is saved', { skip }, async () => {
  const a = await open(true, (b) => (b.confirm ? { ok: false, error: 'not_saved', message: 'Test: not saved.' } : null), 'auto'); await a.tap('choice', 1); await a.tap('yes'); assert.match(await a.txt('#w1spc-msg'), /Test: not saved/); assert.equal(await a.picked(), 'auto'); await a.page.close();
  const b = await open(true, (q, d) => { if (!q.confirm) return null; d.answer(q); return 'lost'; }, 'auto'); await b.tap('choice', 1); await b.tap('yes'); assert.match(await b.txt('#w1spc-msg'), /what you see now is what is saved/); assert.equal(await b.picked(), 'ask'); assert.equal(b.calls.filter((c) => c.confirm).length, 1); await b.page.close();
  const c = await open(true, (q, d, all) => (all.some((x) => x.confirm) ? 'lost' : null), 'auto'); await c.tap('choice', 1); await c.tap('yes'); assert.match(await c.txt('#w1spc-msg'), /do not know if the change was saved/); await c.page.close();
});
test('door off or its switch off: hidden; the database did not answer: said, with Try again', { skip }, async () => {
  for (const a of [503, { ok: false, error: 'bad_action', message: 'x' }]) { const { page, shown } = await open(true, () => a); assert.equal(await shown(), false); await page.close(); }
  let n = 0; const { page, shown, txt, tap, picked } = await open(true, () => (n++ ? null : { ok: false, error: 'lookup_failed', message: 'Test: could not read.' }), 'ask'); assert.equal(await shown(), true); assert.match(await txt('#w1spc-msg'), /could not read/); await tap('again'); assert.equal(await picked(), 'ask'); assert.equal(await txt('#w1spc-msg'), ''); await page.close();
});
test('the words follow the language of the app, also the question; an unknown new choice keeps the words of the door; another shop sees nothing of the last one', { skip }, async () => {
  const { page, calls, txt, tap, picked } = await open(true, null, 'ask'); assert.equal(await picked(), 'ask'); await page.evaluate(async () => { currentLang = 'es'; await w1SpcLoad(W1_SPC); }); assert.equal(await txt('#w1spc-title'), 'Precio de env\u00edo de los pedidos'); assert.match(await txt('#w1spc-opts'), /Autom\u00e1tico[\s\S]*Preguntarme cada vez/); const n = calls.length;
  await tap('choice', 0); assert.match(await txt('#w1spc-msg'), /\u00bfCambiarlo\?S\u00ed, cambiarlo/); assert.equal(calls.length, n + 1); assert.equal(await page.evaluate(() => w1SpcSay(W1_SPC, 'new_one', 'Door words')), 'Door words'); assert.equal(await page.evaluate(() => { const k = (o) => Object.keys(o).filter((x) => !/_(mode|price)$/.test(x)).sort().join(); return Object.values(W1_SPC_WORDS).filter((o) => k(o) !== k(W1_SPC_WORDS.en)).length; }), 0);
  await page.evaluate(() => { SELLER_CHAT_ID = 'web_s2'; w1SpcBuild(W1_SPC); }); assert.equal(await txt('#w1spc-opts'), ''); await page.close();
});
test('a device without a login: the row stays hidden and nothing is asked', { skip }, async () => {
  const { page, calls, shown } = await open(true); const n = calls.length; await page.evaluate(async () => { getValidAuthToken = async () => null; await w1SpcLoad(W1_SPC); }); assert.equal(await shown(), false); assert.equal(calls.length, n); await page.close();
});
