// Run with:  node --test tests/new-customer-price.test.mjs
// Choice in Settings: the price of a customer who is not saved yet, behind switch W1_NPR (OFF). The seller-order-asks door is faked with the shapes and words of P1's branch; test data only.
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

const CHOICES = [['ask', 'Ask once, else retail', 'Test hint ask.'], ['retail', 'Always retail', 'Test hint retail.'], ['wholesale', 'Always wholesale', 'Test hint wholesale.']].map(([id, label, hint]) => ({ id, label, hint }));
function door(start) {   // remembers like the real one: nothing saved = the default
  let saved = start || null; const view = () => ({ ok: true, value: saved || 'ask', source: saved ? 'seller' : 'default', words: 'x', choices: CHOICES });
  return { view, answer: (b) => { if (b.action === 'new_customer_price_get') return view(); if (b.action === 'new_customer_price_set') { if (!b.confirm) return { ok: false, error: 'needs_confirmation', message: 'Test: change it?', words: 'Test words.', value: b.value, needs: 'confirm' }; const u = 'w1:' + (saved || '-'); saved = b.value; return { ...view(), undoId: u }; } if (b.action === 'undo') { saved = b.undoId === 'w1:-' ? null : b.undoId.slice(3); return { ...view(), undoId: 'w1:x' }; } return { ok: false, error: 'bad_action', message: 'x' }; } };
}
async function open(flag, more, start) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } }); const calls = []; const d = door(start);
  await page.route('**/*', async (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (u.endsWith('/webhook/seller-order-asks')) { const b = JSON.parse(route.request().postData()); calls.push(b); let a = more ? more(b, d, calls) : null; if (a === 'lost') return route.abort('connectionreset'); if (typeof a === 'number') return route.fulfill({ status: a, headers: h, body: 'x' }); return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: JSON.stringify(a || d.answer(b)) }); }
    return route.fulfill({ status: u.includes('/webhook/') ? 404 : 200, contentType: 'application/json', headers: h, body: '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(600);
  await page.evaluate(async (f) => { getValidAuthToken = async function () { return 'test-token'; }; W1_NPR.flag = f; if (f) await w1SpcLoad(W1_NPR); }, flag); await page.waitForTimeout(200);
  const tap = async (n, i) => { await page.evaluate(([k, x]) => document.querySelectorAll('[data-w1npr="' + k + '"]')[x || 0].click(), [n, i]); await page.waitForTimeout(300); };
  const txt = (s) => page.evaluate((q) => { const e = document.querySelector(q); return e ? e.textContent : null; }, s); const picked = () => page.evaluate(() => { const e = document.querySelector('[data-w1npr="choice"]:checked'); return e ? e.value : null; }); const shown = () => page.evaluate(() => { const e = document.getElementById('w1npr-row'); return !!e && e.style.display !== 'none'; }); return { page, calls, tap, txt, picked, shown };
}
test('OFF: no row and no call, also when Settings is read', { skip }, async () => {
  assert.match(html, /const W1_NPR = \{ flag: false,/); const { page, calls } = await open(false); await page.evaluate(async () => { try { await loadBizSettings(); } catch (e) { /* no login in this test */ } }); await page.waitForTimeout(200); assert.equal(await page.evaluate(() => !!document.getElementById('w1npr-row')), false); assert.equal(calls.length, 0); await page.close();
});
test('ON: it stands under "What do you sell at?"; the default is named and nothing is ticked; a shop that sells wholesale only is named so', { skip }, async () => {
  const { page, calls, txt, picked, shown } = await open(true); assert.deepEqual(calls, [{ action: 'new_customer_price_get', token: 'test-token' }]); assert.equal(await shown(), true); assert.equal(await picked(), null); assert.match(await txt('#w1npr-src'), /default: Ask once, else retail\. You have not chosen yet/); assert.equal(await txt('#w1npr-title'), 'Price for customers you have not saved yet');
  assert.equal(await page.evaluate(() => !!document.getElementById('w1npr-row').previousElementSibling.querySelector('#biz-selling-type')), true); await page.close();
  const w = await open(true, (b, d) => ({ ...d.view(), value: 'wholesale', source: 'selling_type' })); assert.equal(await w.picked(), null); assert.match(await w.txt('#w1npr-src'), /default: Always wholesale\./); await w.page.close();
});
test('a change is saved only after Yes, once; Undo brings the default back, once', { skip }, async () => {
  const { page, calls, tap, txt, picked } = await open(true); await tap('choice', 2); assert.match(await txt('#w1npr-msg'), /Test words\. Test: change it\?/); assert.equal(calls.filter((c) => c.confirm).length, 0);
  await page.evaluate(() => { const b = document.querySelector('[data-w1npr="yes"]'); b.click(); b.click(); }); await page.waitForTimeout(400); assert.deepEqual(calls.filter((c) => c.confirm), [{ action: 'new_customer_price_set', value: 'wholesale', confirm: true, token: 'test-token' }]); assert.equal(await picked(), 'wholesale'); assert.match(await txt('#w1npr-msg'), /Saved/);
  await page.evaluate(() => { const b = document.querySelector('[data-w1npr="undo"]'); b.click(); b.click(); }); await page.waitForTimeout(400); assert.deepEqual(calls.filter((c) => c.action === 'undo'), [{ action: 'undo', undoId: 'w1:-', token: 'test-token' }]); assert.equal(await picked(), null); await page.close();
});
test('No keeps what is saved; a refusal and a lost answer show only what is saved; an off door hides the row', { skip }, async () => {
  const n = await open(true, null, 'retail'); await n.tap('choice', 0); await n.tap('no'); assert.equal(await n.picked(), 'retail'); assert.equal(n.calls.filter((c) => c.confirm).length, 0); await n.page.close();
  const a = await open(true, (b) => (b.confirm ? { ok: false, error: 'not_saved', message: 'Test: not saved.' } : null), 'retail'); await a.tap('choice', 2); await a.tap('yes'); assert.match(await a.txt('#w1npr-msg'), /Test: not saved/); assert.equal(await a.picked(), 'retail'); await a.page.close();
  const l = await open(true, (q, d) => { if (!q.confirm) return null; d.answer(q); return 'lost'; }, 'retail'); await l.tap('choice', 2); await l.tap('yes'); assert.match(await l.txt('#w1npr-msg'), /what you see now is what is saved/); assert.equal(await l.picked(), 'wholesale'); assert.equal(l.calls.filter((c) => c.confirm).length, 1); await l.page.close();
  for (const x of [503, { ok: false, error: 'bad_action', message: 'x' }]) { const o = await open(true, () => x); assert.equal(await o.shown(), false); await o.page.close(); }
});
test('the other languages have every word: title, question, each choice and its hint', { skip }, async () => {
  const { page, txt, tap } = await open(true); const got = await page.evaluate(() => ['ar', 'es', 'fr', 'tr'].map((l) => Object.keys((W1_SPC_WORDS[l] || {}).new_customer_price || {}).sort().join())); const want = ['title', 'sure', ...CHOICES.flatMap((c) => [c.id, c.id + 'Hint'])].sort().join(); assert.deepEqual(got, [want, want, want, want]);
  await page.evaluate(async () => { currentLang = 'es'; await w1SpcLoad(W1_NPR); }); assert.match(await txt('#w1npr-title'), /^Precio para clientes/); assert.ok(!/Test hint|retail/.test(await txt('#w1npr-opts'))); await tap('choice', 1); assert.match(await txt('#w1npr-msg'), /precio minorista[\s\S]*\u00bfCambiarlo\?/); await page.close();
});
