// Run with:  node --test tests/closed-tables.test.mjs
// Closed tables, behind switch W1_CT (OFF): with it on no table address leaves the app. The server pages are faked; test data only.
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


async function send(on, answer, after) {
  const page = await browser.newPage({ serviceWorkers: 'block' }); let sends = 0; await page.route('**/*', (route) => { const q = route.request(); const u = q.url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (q.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (u.endsWith('/webhook/start-new-conversation')) { sends++; if (answer === 'lost') return route.abort('connectionreset'); if (typeof answer === 'number') return route.fulfill({ status: answer, headers: h, body: '<html>' }); return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: JSON.stringify(answer) }); } return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(400);
  await page.evaluate(([f, a]) => { SELLER_CHAT_ID = 'web_s1'; W1_NCL.flag = f; fetchDeliveryContext = async () => ({ byId: {} }); window._newConvWaitMs = 50; window._newConvPollMs = 10; if (a) loadConversations = async () => { throw new Error('x'); }; openNewConversationModal(); document.getElementById('new-conversation-phone-input').value = '100200300'; newConversationVerifiedNumber = '100200300'; }, [on, !!after]); sends = 0;
  await page.evaluate(() => sendNewConversationTemplate()); await page.waitForTimeout(1500); const r = await page.evaluate(() => [document.getElementById('new-conversation-modal').style.display === 'none' ? document.getElementById('w1-ch-note-msg').textContent : document.getElementById('new-conversation-send-status').textContent, document.getElementById('new-conversation-send-btn').disabled]); await page.close(); return [...r, sends];
}
test('switch OFF, ASCII, five languages', () => { const js = html.slice(html.indexOf('w1-new-chat-lost:js:start'), html.indexOf('w1-new-chat-lost:js:end')); assert.match(js, /const W1_NCL = \{ flag: false,/); assert.ok(!/[^\x00-\x7f]/.test(js)); assert.equal((js.match(/^  (en|ar|es|fr|tr): \{/gm) || []).length, 5); });
test('OFF: as before', { skip }, async () => { const r = await send(false, 'lost'); assert.match(r[0], /please try again/); assert.deepEqual(r.slice(1), [false, 1]); });
test('ON: no answer, a cut answer, or a failure after the yes: said that it may be sent, Send stays off, sent once', { skip }, async () => { for (const [a, after] of [['lost'], [{ success: false, error: 'x', maybeSent: true }], [504], [500]]) { const r = await send(true, a, after); assert.match(r[0], /do not know if the message was sent/, String(a)); assert.deepEqual(r.slice(1), [true, 1]); } });
test('ON: a page that is off or says no: nothing was sent, the button works again', { skip }, async () => { for (const [a, w] of [[503, /please try again/], [404, /please try again/], [{ success: false, error: 'Test refusal.' }, /Test refusal/]]) { const r = await send(true, a); assert.match(r[0], w); assert.deepEqual(r.slice(1), [false, 1]); } });
test('ON: the page said yes and something failed after it: said as sent; no connection: nothing left this device', { skip }, async () => {
  const r = await send(true, { success: true, waMessageId: 'w1' }, true); assert.match(r[0], /message was sent/); assert.deepEqual(r.slice(1), [true, 1]);
  const page = await browser.newPage({ serviceWorkers: 'block' }); await page.goto(base + '/index.html'); const x = await page.evaluate(async () => { SELLER_CHAT_ID = 'web_s1'; W1_NCL.flag = true; fetchDeliveryContext = async () => null; Object.defineProperty(navigator, 'onLine', { get: () => false }); window.fetch = async () => { throw new TypeError('x'); }; newConversationVerifiedNumber = '100200300'; await sendNewConversationTemplate(); return [document.getElementById('new-conversation-send-status').textContent, w1NclState(w1NclId('100200300'))]; }); assert.match(x[0], /please try again/); assert.equal(x[1], ''); await page.close();
});
test('ON: closing the window while it is sent, or after a lost answer: the same number is not sent again without a warning', { skip }, async () => {
  const page = await browser.newPage({ serviceWorkers: 'block' }); await page.goto(base + '/index.html'); await page.waitForTimeout(300);
  const x = await page.evaluate(async () => {
    SELLER_CHAT_ID = 'web_s1'; W1_NCL.flag = true; fetchDeliveryContext = async () => null; loadConversations = async () => {}; let sends = 0; let fail; const out = []; window.fetch = async (u, o) => { if (String(u) !== START_NEW_CONVERSATION_URL) return new Response('[]'); const b = JSON.parse(o.body); if (b.action === 'check') return new Response('{"success":true,"isValidWhatsApp":true}'); sends++; return new Promise((ok, no) => { fail = no; }); };
    const el = (i) => document.getElementById(i); const see = () => [el('new-conversation-send-status').textContent, el('new-conversation-send-btn').disabled, sends]; const check = async (n) => { openNewConversationModal(); el('new-conversation-phone-input').value = n; await checkNewConversationNumber(); };
    await check('100200300'); out.push(see()); const first = sendNewConversationTemplate(); await new Promise((r) => setTimeout(r, 50)); closeNewConversationModal(); await check('100200300'); out.push(see()); await sendNewConversationTemplate(); out.push(see());
    await check('100200400'); out.push(see()); fail(new TypeError('x')); await first; out.push(see()); await check('100200300'); out.push(see()); SELLER_CHAT_ID = 'web_s2'; out.push(w1NclState(w1NclId('100200300'))); return out;
  });
  assert.deepEqual(x[0], ['', false, 0]); assert.match(x[1][0], /still being sent/); assert.deepEqual(x[1].slice(1), [true, 1]); assert.deepEqual(x[2].slice(1), [true, 1]); assert.deepEqual(x[3], ['', false, 1]); assert.deepEqual(x[4], ['', false, 1]); assert.match(x[5][0], /already tried/); assert.deepEqual(x[5].slice(1), [false, 1]); assert.equal(x[6], ''); await page.close();
});
test('ON: a refused second try keeps the warning; a second tab is warned at Send; 00 before the number is the same number; signing out and a day later leave nothing', { skip }, async () => {
  const page = await browser.newPage({ serviceWorkers: 'block' }); await page.goto(base + '/index.html'); await page.waitForTimeout(300);
  const x = await page.evaluate(async () => {
    SELLER_CHAT_ID = 'web_s1'; W1_NCL.flag = true; fetchDeliveryContext = async () => null; loadConversations = async () => {}; let sends = 0; const out = []; window.fetch = async (u) => { if (String(u) !== START_NEW_CONVERSATION_URL) return new Response('[]'); sends++; return new Response('{"success":false,"error":"Test refusal."}'); };
    const el = (i) => document.getElementById(i); const id = w1NclId('100200300'); openNewConversationModal(); newConversationVerifiedNumber = '100200300';
    w1NclSet(id, 'unsure'); await sendNewConversationTemplate(); out.push([/already tried/.test(el('new-conversation-send-status').textContent), el('new-conversation-send-btn').disabled, sends]); await sendNewConversationTemplate(); out.push([el('new-conversation-send-status').textContent, sends, w1NclState(id)]);
    out.push(w1NclId('00100200300') === id); clearAllAuthStorage(); out.push(localStorage.getItem(W1_NCL.key)); localStorage.setItem(W1_NCL.key, JSON.stringify({ [id]: { state: 'unsure', at: Date.now() - 90000000 } })); return out; });
  assert.deepEqual(x, [[true, false, 0], ['Test refusal.', 1, 'unsure'], true, null]); await page.reload(); await page.waitForTimeout(500); assert.equal(await page.evaluate(() => localStorage.getItem('w1_new_chat_unsure')), null); await page.close();
});
test('ON: after a sent one a second tab or a new check says so before it costs again; signing out during a send leaves nothing', { skip }, async () => {
  const page = await browser.newPage({ serviceWorkers: 'block' }); await page.goto(base + '/index.html'); await page.waitForTimeout(300);
  const x = await page.evaluate(async () => {
    SELLER_CHAT_ID = 'web_s1'; W1_NCL.flag = true; window._newConvWaitMs = 30; window._newConvPollMs = 10; fetchDeliveryContext = async () => null; loadConversations = async () => {}; selectConvo = () => {}; let sends = 0; let hold = null; const out = []; window.fetch = async (u) => { if (String(u) !== START_NEW_CONVERSATION_URL) return new Response('[]'); sends++; if (hold) await hold; return new Response('{"success":true}'); };
    const st = () => document.getElementById('new-conversation-send-status').textContent; const id = w1NclId('100200300'); openNewConversationModal(); newConversationVerifiedNumber = '100200300'; await sendNewConversationTemplate(); out.push([sends, w1NclState(id)]);
    openNewConversationModal(); await sendNewConversationTemplate(); out.push([sends, /already sent a first message/.test(st())]); let go; hold = new Promise((r) => { go = r; }); const second = sendNewConversationTemplate(); await new Promise((r) => setTimeout(r, 50)); clearAllAuthStorage(); go(); await second; out.push([sends, localStorage.getItem(W1_NCL.key)]); return out; });
  assert.deepEqual(x, [[1, 'sent'], [1, true], [2, null]]); await page.close();
});
test('ON: a second one that WhatsApp refuses does not wipe what is known about the first', { skip }, async () => {
  const page = await browser.newPage({ serviceWorkers: 'block' }); await page.goto(base + '/index.html'); await page.waitForTimeout(300);
  const x = await page.evaluate(async () => { SELLER_CHAT_ID = 'web_s1'; W1_NCL.flag = true; const out = []; loadConversations = async () => {}; fetchDeliveryContext = async () => ({ byId: { m1: { status: 'failed', error_code: 131000 } } }); window.fetch = async (u) => new Response(String(u) === START_NEW_CONVERSATION_URL ? '{"success":true,"waMessageId":"m1"}' : '[]'); const id = w1NclId('100200300'); openNewConversationModal(); newConversationVerifiedNumber = '100200300';
    for (const before of ['sent', 'unsure', '']) { w1NclSet(id, before); w1NclSeen(id, true); document.getElementById('new-conversation-send-btn').disabled = false; await sendNewConversationTemplate(); out.push([document.getElementById('new-conversation-send-status').textContent, w1NclState(id)]); } return out; });
  assert.deepEqual(x.map((r) => r[1]), ['sent', 'unsure', '']); assert.ok(x.every((r) => /could not deliver/.test(r[0]))); await page.close();
});
