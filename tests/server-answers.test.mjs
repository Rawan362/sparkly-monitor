// Run with:  node --test tests/*.test.mjs
// What a server page says besides yes or no (switch W1_SV, OFF): "older ones are not shown" and Undo on an answer that was not confirmed.
// Every server page is faked by the test: nothing leaves the test; the token is a made-up word.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let chromium = null;
try { chromium = createRequire(import.meta.url)('playwright').chromium; } catch (e) {
  try { chromium = createRequire('/opt/node-tools/node_modules/')('playwright').chromium; } catch (e2) { chromium = null; }
}
const skip = chromium ? false : 'Playwright is not installed';
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

function makeServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0];
      const file = path.join(root, f);
      if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' });
      res.end(fs.readFileSync(file));
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}
let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });


async function open(on, answer) {
  const calls = []; const direct = []; const alerts = []; const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } }); page.on('dialog', (d) => { alerts.push(d.message()); d.accept(); });
  await page.route('**/*', (route) => {
    const u = route.request().url(); const m = route.request().method(); if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (m === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    const json = (o) => route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: JSON.stringify(o) }); const d = /\/webhook\/(seller-(?:chats|chats-read|business-read|business-chats|business-messages))$/.exec(u);
    if (d) { const b = JSON.parse(route.request().postData() || '{}'); const a = answer(d[1], b); if (a) { calls.push([d[1], b]); return json(a); } return json({ ok: false, error: 'refused' }); }
    if (/\/rest\/v1\//.test(u) && m !== 'GET') direct.push(m); return json([]);
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(800);
  await page.evaluate((f) => { SELLER_CHAT_ID = 'web_s1'; window.getValidAuthToken = async () => 'made-up-token'; W1_SV.flag = f; activePhone = null; w3ChatListCursor = null; W1_CH.fallback = false; W1_BC.paused = { chats: 0, messages: 0 }; w3ChatsPausedUntil = 0; w3BizPausedUntil = 0; }, on);
  return { page, calls, direct, alerts };
}
const LIST = (more) => ({ ok: true, cursor: 'c1', conversations: [{ phone_number: 'test-1', message: 'Test', role: 'user', timestamp: '2026-01-01T10:00:00Z', channel: 'whatsapp' }], clientStatus: [], customers: [], calls: [], ...(more ? { more: true } : {}) });
const count = (page, sel) => page.evaluate((s) => document.querySelectorAll(s).length, sel);
const LOST = { ok: false, error: 'unconfirmed', message: 'Test not confirmed.', undoId: 'u-1' };

test('the block is ASCII, ON for all shops and has no address, key or direct write of its own', () => {
  const a = html.indexOf('w1-server-answers:js:start'); const b = html.indexOf('w1-server-answers:js:end'); assert.ok(a > 0 && b > a); const block = html.slice(a, b);
  assert.ok(!/[^\x00-\x7f]/.test(block)); assert.match(block, /W1_SV = \{ flag: true/); assert.ok(!/fetch\(|https?:|SUPABASE|console\./.test(block));
});
test('chat list: one line when older ones were left out; it stays when nothing changed, goes when the list is whole; OFF: no line', { skip }, async () => {
  for (const on of [true, false]) {
    let next = LIST(true); const { page } = await open(on, (d, b) => (d === 'seller-chats-read' && b.action === 'chatList' ? next : null));
    await page.evaluate(() => loadConversations()); assert.equal(await count(page, '#w1-sv-chats'), on ? 1 : 0); await page.evaluate(() => renderConvoList()); assert.equal(await count(page, '#w1-sv-chats'), on ? 1 : 0);
    next = { ok: true, changed: false }; await page.evaluate(() => loadConversations()); assert.equal(await count(page, '#w1-sv-chats'), on ? 1 : 0);
    next = LIST(false); await page.evaluate(() => loadConversations()); assert.equal(await count(page, '#w1-sv-chats'), 0); await page.close();
  }
});
test('business chat: the line stands above the messages, only in the chat it belongs to', { skip }, async () => {
  const { page } = await open(true, (d, b) => (d === 'seller-business-read' && b.action === 'messages' ? { ok: true, messages: [{ role: 'user', content: 'Test', created_at: '2026-01-01T10:00:00Z' }], ...(b.conversationId === 'c1' ? { more: true } : {}) } : null));
  await page.evaluate(() => openExistingBusinessConversation('c1')); assert.equal(await page.evaluate(() => document.getElementById('bc-messages').firstChild.id), 'w1-sv-messages');
  await page.evaluate(() => openExistingBusinessConversation('c2')); assert.equal(await count(page, '#w1-sv-messages'), 0); await page.close();
});
test('customer chats: archive, clear and the AI switch without a confirmation offer Undo; Undo sends that id once; OFF: the message without Undo', { skip }, async () => {
  for (const on of [true, false]) {
    const { page, calls, direct } = await open(on, (d, b) => (d !== 'seller-chats' ? null : b.action === 'undo' ? { ok: true } : b.action === 'clearCheck' ? { ok: true, count: 1, digest: 'd' } : LOST));
    const shown = () => page.evaluate(() => [document.getElementById('w1-ch-note-msg').textContent, document.getElementById('w1-ch-undo-btn').style.display]);
    await page.evaluate(() => updateClientStatusField('test-1', 'archived', true)); assert.deepEqual(await shown(), ['Test not confirmed.', on ? '' : 'none']);
    if (on) { await page.evaluate(() => w1ChUndo()); assert.deepEqual(calls.filter((c) => c[1].action === 'undo').map((c) => c[1].undoId), ['u-1']); assert.equal((await shown())[1], 'none'); }
    await page.evaluate(() => clearChatNow('test-1')); assert.deepEqual(await shown(), ['Test not confirmed.', on ? '' : 'none']);
    if (on) { await page.evaluate(() => { document.getElementById('w1-ch-note-msg').textContent = ''; return pauseAI('test-1'); }); assert.deepEqual(await shown(), ['Test not confirmed.', '']); }
    assert.equal(direct.length, 0); await page.close();
  }
});
test('business chats: a rename without a confirmation offers Undo at the same page; another refusal never does', { skip }, async () => {
  let say = LOST; const { page, calls, direct } = await open(true, (d, b) => (d !== 'seller-business-chats' ? null : b.action === 'undo' ? { ok: true } : say));
  const go = () => page.evaluate(() => w1BcRun('chats', 'rename', { conversationId: 'c1', title: 'Test' }, () => { throw new Error('direct'); }).catch(() => {})); const btn = () => page.evaluate(() => document.getElementById('w1-bc-undo-btn').style.display);
  await go(); assert.equal(await btn(), ''); await page.evaluate(() => w1BcUndo()); assert.deepEqual(calls.filter((c) => c[1].action === 'undo').map((c) => [c[0], c[1].undoId]), [['seller-business-chats', 'u-1']]);
  say = { ok: false, error: 'save_failed', message: 'Test not confirmed.', undoId: 'u-2' }; await go(); assert.equal(await btn(), 'none'); assert.equal(direct.length, 0); await page.close();
});
test('Undo while the first change is still running: the message is shown, the button stays with the same id, the list is read again; then Undo works', { skip }, async () => {
  let busy = true; const undo = () => (busy ? { ok: false, error: 'busy', message: 'Test still working.' } : { ok: true });
  const { page, calls } = await open(true, (d, b) => (d === 'seller-chats-read' ? LIST(false) : d === 'seller-business-read' && b.action === 'conversations' ? { ok: true, conversations: [] } : d !== 'seller-chats' && d !== 'seller-business-chats' ? null : b.action === 'undo' ? undo() : LOST));
  const note = (n) => page.evaluate((x) => [document.getElementById(x + '-note-msg').textContent, document.getElementById(x + '-undo-btn').style.display], n); const undos = (d) => calls.filter((c) => c[0] === d && c[1].action === 'undo').map((c) => c[1].undoId);
  const lists = () => calls.filter((c) => c[1].action === 'chatList').length; const before = lists(); await page.evaluate(() => updateClientStatusField('test-1', 'archived', true)); await page.waitForTimeout(200); assert.ok(lists() > before);
  await page.evaluate(() => w1ChUndo()); assert.deepEqual(await note('w1-ch'), ['Test still working.', '']);
  await page.evaluate(() => w1BcRun('chats', 'rename', { conversationId: 'c1', title: 'Test' }, () => {}).catch(() => {})); await page.evaluate(() => w1BcUndo()); assert.deepEqual(await note('w1-bc'), ['Test still working.', '']);
  busy = false; await page.evaluate(() => w1ChUndo()); await page.evaluate(() => w1BcUndo()); assert.deepEqual(undos('seller-chats'), ['u-1', 'u-1']); assert.deepEqual(undos('seller-business-chats'), ['u-1', 'u-1']); assert.equal((await note('w1-ch'))[1], 'none'); assert.equal((await note('w1-bc'))[1], 'none'); await page.close();
});
