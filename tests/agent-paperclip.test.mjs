// Run with:  node --test tests/*.test.mjs
// Agent chat: a file from the paperclip goes to the Agent together with the text (switch W1_PC, OFF until the server part is live).
// The Agent, the Seller Files page and the storage are faked: nothing leaves the test, no customer data.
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
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const PUT = 'https://files.test/put'; const PUB = 'https://qfmmoobwzuhiimmjixes.supabase.co/storage/v1/object/public/chat-media/';
const STORE = 'https://files.test/web_s1/';
const PHOTO = '\ud83d\uddbcATTACH:Photo|'; const FILE = '\ud83d\udcceATTACH:'; const VIDEO = '\ud83c\udfa5ATTACH:';

let server; let browser; let base;
test.before(async () => {
  if (!chromium) return;
  server = http.createServer((req, res) => { const f = path.join(root, req.url.split('?')[0] === '/' ? 'index.html' : req.url.split('?')[0]); if (!f.startsWith(root) || !fs.existsSync(f)) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'text/javascript' }); res.end(fs.readFileSync(f)); });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok)); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch();
});
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

// s.answer(body, n): { status, json | text } or 'abort' for the chat page; s.rows: the saved messages; s.gone: the storage has deleted its files.
async function open(s, phone) {
  const x = { files: [], puts: [], turns: [], sent: [], dialogs: [], errors: [], popups: 0 };
  const page = x.page = await browser.newPage(Object.assign({ serviceWorkers: 'block' }, phone ? { viewport: { width: 375, height: 700 }, isMobile: true, hasTouch: true } : { viewport: { width: 1100, height: 800 } }));
  page.on('dialog', (d) => { x.dialogs.push(d.message()); d.accept(); }); page.on('pageerror', (e) => x.errors.push(e.message)); page.on('popup', () => { x.popups++; });
  await page.route('**/*', (route) => {
    const u = route.request().url(); if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (u.startsWith(STORE)) return s.gone ? route.fulfill({ status: 404, headers: h, body: '' }) : /\.csv$/.test(u) ? route.fulfill({ status: 200, headers: h, contentType: 'application/octet-stream', body: 'name,price\n<b>Test</b>,5' }) : route.fulfill({ status: 200, headers: h, contentType: /\.(jpg|png)$/.test(u) ? 'image/png' : 'application/octet-stream', body: Buffer.from(PNG, 'base64') });
    if (/\/webhook\/web-business-chat$/.test(u)) { const b = JSON.parse(route.request().postData()); x.sent.push(b); const a = s.answer(b, x.sent.length); return a === 'abort' ? route.abort() : route.fulfill({ status: a.status || 200, headers: h, contentType: a.text ? 'text/html' : 'application/json', body: a.text || JSON.stringify(a.json) }); }
    const json = (o) => route.fulfill({ status: o.status || 200, headers: h, contentType: 'application/json', body: JSON.stringify(o.json) });
    if (/\/webhook\/seller-files$/.test(u)) { const b = JSON.parse(route.request().postData()); x.files.push(b); return s.filesOff ? json({ status: 503, json: {} }) : json({ json: { ok: true, path: 'web_s1/inbox-answers/' + x.files.length + '-a', uploadUrl: PUT, publicUrl: PUB + 'web_s1/inbox-answers/' + x.files.length + '-a' } }); }
    if (u === PUT) { x.puts.push([route.request().headers()['content-type'], route.request().postDataBuffer().length]); return s.putFails ? route.abort() : json({ json: {} }); }
    if (u === PUB + 'web_s1/inbox-answers/3-a') return undefined;   // a video that is still loading: there is no real one here
    if (u.startsWith(PUB)) return route.fulfill({ status: 200, headers: h, contentType: 'image/png', body: Buffer.from(PNG, 'base64') });
    if (/\/webhook\/seller-agent$/.test(u)) { const b = JSON.parse(route.request().postData()); if (!b.action) return json({ json: {} }); x.turns.push(b); const o = s.agent ? s.agent(b, x.turns.length) : { json: { ok: true, reply: 'What is this file for?', cards: [] } }; return o === 'abort' ? route.abort() : json(o); }
    return route.fulfill({ status: 200, headers: h, contentType: 'application/json', body: '[]' });
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(500);
  await page.evaluate((rows) => {
    SELLER_CHAT_ID = 'web_s1'; window.getValidAuthToken = async () => 'made-up-token'; window.loadBusinessChatConversationList = async () => {}; window.w1AiBlocked = () => false;
    window.w3BizRead = async (what) => (what === 'messages' ? { ok: true, messages: window.__rows } : null); window.__rows = rows; window.__saved = []; window.triggerBlobDownload = (b, n) => window.__saved.push([n, b.size]);
    ['login-overlay', 'landing'].forEach((id) => { const l = document.getElementById(id); if (l) l.remove(); }); document.querySelectorAll('auth-guard').forEach((e) => e.remove());
    // the chat alone on the screen, with its real parents
    let e = document.getElementById('business-chat-tab-content'); while (e && e !== document.body) { e.style.display = 'flex'; e.style.visibility = 'visible'; e = e.parentElement; }
    document.getElementById('business-chat-tab-content').style.cssText += ';position:fixed;inset:0;z-index:9000;background:#fff'; activeConversationId = 'c1'; showBcEmptyState(false); if (innerWidth < 768) document.getElementById('bc-conv-sidebar').classList.add('collapsed');   // as the app does when a chat is opened on a phone
  }, s.rows || []);
  await page.evaluate((on) => { W1_AT.flag = true; W1_PC.flag = on; }, s.on !== false); return x;
}
const stage = (x, kind, name, type, text) => x.page.evaluate(([k, n, t, w, png]) => { document.getElementById('bc-input').value = w || ''; stageBcAttachment('data:' + t + ';base64,' + (k === 'document' ? btoa('name,price\nTest,5') : png), t, k, n); }, [kind, name, type, text, PNG]);
const send = (x) => x.page.evaluate(() => sendBusinessChatMessage());
const reopen = (x, rows) => x.page.evaluate(async (r) => { window.__rows = r; await openExistingBusinessConversation('c1'); }, rows);
const row = (content) => ({ role: 'user', content, created_at: '2026-12-28T08:00:00Z' });
const bubble = (x, i) => x.page.locator('#bc-messages .msg-wrap.user').nth(i || 0).locator('.ob-msg');
const viewer = (x) => x.page.evaluate(() => { const o = document.getElementById('photo-viewer-overlay'); return { open: o.classList.contains('open'), src: document.getElementById('photo-viewer-img').getAttribute('src'), file: (document.getElementById('w1am-file') || {}).textContent || '' }; });
const loaded = (loc) => loc.evaluate(async (i) => { for (let n = 0; n < 40 && !(i.complete && i.naturalWidth); n++) await new Promise((ok) => setTimeout(ok, 50)); return i.naturalWidth; });
const ok = (url) => ({ json: { reply: 'Seen.', chatHistory: [], attachmentUrl: url } });

const turn = (b) => { const o = { ...b }; delete o.token; delete o.utcOffsetMinutes; return o; };

test('the block is ASCII, OFF as shipped; OFF: a file goes the older way and the Seller Files page is not asked', { skip }, async () => {
  const b = html.slice(html.indexOf('w1-agent-paperclip:js:start'), html.indexOf('w1-agent-paperclip:js:end')); assert.ok(b.length > 1000 && !/[^\x00-\x7f]/.test(b)); assert.match(b, /W1_PC = \{ flag: false/);
  const x = await open({ on: false, answer: () => ok(STORE + '1-bizchat.jpg') }); await stage(x, 'image', 'a.jpg', 'image/jpeg', 'Hi'); await send(x); assert.deepEqual([x.sent.length, x.turns.length, x.files.length], [1, 0, 0]); await x.page.close();
});

for (const phone of [false, true]) test('photo without text, photo with text, photo first and text later, text first and photo later' + (phone ? ' (phone)' : '') + ': each is one turn to the Agent, the picture is in the message', { skip }, async () => {
  const x = await open({}, phone); const ref = (n, kind, name, text) => ({ action: 'turn', text, conversationId: 'c1', mediaRef: 'web_s1/inbox-answers/' + n + '-a', mediaKind: kind, fileName: name });
  await stage(x, 'image', 'one.png', 'image/png', ''); await send(x); assert.deepEqual(turn(x.turns[0]), ref(1, 'picture', 'one.png', '')); assert.ok(await loaded(bubble(x).locator('img'))); assert.match(await x.page.locator('.msg-wrap.assistant').last().innerText(), /What is this file for/);
  await stage(x, 'image', 'two.png', 'image/png', 'Make an ad with this'); await send(x); assert.deepEqual(turn(x.turns[1]), ref(2, 'picture', 'two.png', 'Make an ad with this')); assert.equal((await bubble(x, 1).innerText()).trim(), 'Make an ad with this');
  await x.page.evaluate(() => { document.getElementById('bc-input').value = 'Use it for an ad'; }); await send(x); assert.deepEqual(turn(x.turns[2]), { action: 'turn', text: 'Use it for an ad', conversationId: 'c1' });   // the file of an earlier message is not sent again
  await stage(x, 'video', 'clip.mp4', 'video/mp4', ''); await send(x); assert.deepEqual(turn(x.turns[3]), ref(3, 'video', 'clip.mp4', ''));
  await stage(x, 'document', 'list.pdf', 'application/pdf', 'Read'); await send(x); assert.deepEqual(turn(x.turns[4]), ref(4, 'file', 'list.pdf', 'Read'));
  assert.deepEqual(x.files.map((f) => [f.action, f.kind, f.contentType]), [['signUpload', 'inboxAnswer', 'image/png'], ['signUpload', 'inboxAnswer', 'image/png'], ['signUpload', 'inboxAnswer', 'video/mp4'], ['signUpload', 'inboxAnswer', 'application/pdf']]); assert.equal(x.puts.length, 4);
  assert.equal(x.sent.length, 0); assert.deepEqual(x.errors, []); await x.page.close();
});

test('old chat opened again: the picture, video and file from the saved lines, the lines are hidden; only the folder of this shop is drawn', { skip }, async () => {
  const x = await open({}); await reopen(x, [row('Make an ad\nmedia ref web_s1/inbox-answers/1-a (picture)\nfile name: one.png'), row('media ref web_s1/inbox-answers/2-a (picture)'), row('Look\nmedia ref web_s1/inbox-answers/3-a (video)\nfile name: clip.mp4'), row('media ref web_s1/inbox-answers/4-a (file)\nfile name: my list.pdf'), row('media ref web_s2/inbox-answers/5-a (picture)'), row('media ref web_s1/inbox-answers/../../web_s2/6-a (picture)'), row('What is a media ref (picture)?'), { ...row('media ref web_s1/inbox-answers/7-a (picture)'), role: 'assistant' }]);
  assert.equal(await bubble(x).locator('img').getAttribute('src'), PUB + 'web_s1/inbox-answers/1-a'); assert.ok(await loaded(bubble(x).locator('img'))); assert.equal((await bubble(x).innerText()).trim(), 'Make an ad'); assert.equal((await bubble(x, 1).innerText()).trim(), '');
  await bubble(x).locator('img').click(); assert.ok((await viewer(x)).open); await x.page.keyboard.press('Escape');
  assert.equal(await bubble(x, 2).locator('video').count(), 1); assert.match(await bubble(x, 3).innerText(), /my list\.pdf/); for (const i of [4, 5]) { assert.equal(await bubble(x, i).locator('img').count(), 0); assert.match(await bubble(x, i).innerText(), /This was not saved/); }
  assert.equal(await bubble(x, 6).innerText(), 'What is a media ref (picture)?'); assert.equal(await x.page.locator('.msg-wrap.assistant img').count(), 0); assert.deepEqual(x.errors, []); await x.page.close();
});

test('a failed upload, no answer, a file the Agent refuses: said in the message, "Try again" goes on without a second upload where possible', { skip }, async () => {
  const s = { putFails: true, agent: (b, n) => (n === 1 ? 'abort' : n === 2 ? { json: { ok: false, error: 'bad_file', message: 'This file did not arrive.' } } : { json: { ok: true, reply: 'Seen.', cards: [] } }) }; const x = await open(s); const n = x.page.locator('.w1am-note'); const idle = () => x.page.waitForFunction(() => !W1_AT.busy && !document.getElementById('bc-send-btn').disabled);
  await stage(x, 'image', 'a.png', 'image/png', 'Hi'); await send(x); assert.match(await n.innerText(), /Nothing was sent/); assert.equal(x.turns.length, 0);
  s.putFails = false; await n.locator('button').click(); await n.getByText('No answer came back').waitFor(); await idle(); assert.equal(x.files.length, 2);
  await n.locator('button').click(); await n.getByText('This file did not arrive.').waitFor(); await idle(); assert.equal(x.files.length, 2);
  await n.locator('button').click(); await x.page.getByText('Seen.').waitFor(); assert.equal(x.files.length, 3); assert.equal(await n.count(), 0); assert.equal(await x.page.locator('.msg-wrap.user').count(), 1); assert.deepEqual(x.errors, []); await x.page.close();
});

test('the chat is changed while the file is uploaded: nothing goes to the Agent; a type the Seller Files page does not take, and an Agent that is off, go the older way with the file', { skip }, async () => {
  const s = { answer: () => ok(STORE + '1-bizchat.jpg') }; const x = await open(s); await x.page.evaluate(() => { const f = w1AfUpload; window.__go = null; const h = new Promise((r) => { window.__go = r; }); w1AfUpload = async function () { const r = await f.apply(this, arguments); await h; return r; }; });
  await stage(x, 'image', 'a.png', 'image/png', 'Hi'); const d = send(x); await x.page.waitForTimeout(300); await x.page.evaluate(() => { activeConversationId = 'c2'; document.getElementById('bc-messages').innerHTML = ''; window.__go(); }); await d; assert.equal(x.turns.length, 0); assert.match(await x.page.locator('#bc-messages').innerText(), /the chat was changed/);
  await stage(x, 'document', 'a.csv', 'text/csv', 'Hi'); await send(x); assert.deepEqual([x.sent.length, x.turns.length, x.files.length], [1, 0, 1]); assert.equal(x.sent[0].attachmentFileName, 'a.csv');
  s.agent = () => ({ status: 503, json: {} }); await stage(x, 'image', 'b.png', 'image/png', 'Hi'); await send(x); assert.equal(x.sent.length, 2); assert.match(x.sent[1].attachmentBase64, /^data:image/); assert.deepEqual(x.errors, []); await x.page.close();
});

test('Enter while the assistant answers, and a busy or refusing Agent: said in the message, "Try again" sends it once without a second upload', { skip }, async () => {
  const s = { agent: (b, n) => (n === 1 ? { status: 429, json: {} } : n === 2 ? { json: { ok: false, error: 'failed', message: 'Test reason.' } } : { json: { ok: true, reply: 'Seen.', cards: [] } }) }; const x = await open(s); const n = x.page.locator('.w1am-note'); const idle = () => x.page.waitForFunction(() => !W1_AT.busy && !document.getElementById('bc-send-btn').disabled);
  await x.page.evaluate(() => { W1_AT.busy = true; }); await stage(x, 'image', 'a.png', 'image/png', 'Hi'); await send(x); assert.match(await n.innerText(), /not sent yet/); assert.deepEqual([x.files.length, x.turns.length], [0, 0]); await x.page.evaluate(() => { W1_AT.busy = false; });
  await n.locator('button').click(); await x.page.waitForFunction(() => !W1_AT.busy && document.querySelector('.w1am-note')); await idle(); assert.match(await n.innerText(), /not sent yet/); assert.equal(x.turns.length, 1);
  await n.locator('button').click(); await n.getByText('Test reason.').waitFor(); await idle(); await n.locator('button').click(); await x.page.getByText('Seen.').waitFor(); assert.deepEqual([x.files.length, x.turns.length, x.sent.length], [1, 3, 0]); assert.equal(await n.count(), 0); assert.deepEqual(x.errors, []); await x.page.close();
});

test('the chat is changed while the Agent answers and the Agent is off: the file does not go the older way into the other chat', { skip }, async () => {
  const x = await open({ agent: () => ({ status: 503, json: {} }) }); await x.page.evaluate(() => { const f = w1AtCall; const h = new Promise((r) => { window.__go = r; }); w1AtCall = async function () { const r = await f.apply(this, arguments); await h; return r; }; });
  await stage(x, 'image', 'a.png', 'image/png', 'Hi'); const d = send(x); await x.page.waitForTimeout(400); await x.page.evaluate(() => { activeConversationId = 'c2'; document.getElementById('bc-messages').innerHTML = ''; window.__go(); }); await d;
  assert.deepEqual([x.turns.length, x.sent.length], [1, 0]); assert.match(await x.page.locator('#bc-messages').innerText(), /the chat was changed/); assert.equal(await x.page.evaluate(() => document.getElementById('bc-send-btn').disabled), false); assert.deepEqual(x.errors, []); await x.page.close();
});

test('a long name keeps its ending, and a saved message with two files shows no path', { skip }, async () => {
  const x = await open({}); await stage(x, 'image', 'a'.repeat(130) + '.jpg', 'image/jpeg', 'Make an ad'); await send(x);
  const name = x.files[0].fileName; assert.ok(name.length <= 100 && name.endsWith('.jpg'), name); assert.deepEqual(x.errors, []); await x.page.close();
  const y = await open({}); await reopen(y, [row('A\nmedia ref web_s1/inbox-answers/1-a (picture)\nfile name: a.png\nmedia ref web_s1/inbox-answers/2-a (picture)\nfile name: c.png')]);
  assert.doesNotMatch(await bubble(y).innerText(), /media ref|file name|web_s1/); assert.deepEqual(y.errors, []); await y.page.close();
});
test('OFF: a saved message with a file line and an attached picture keeps the words it had before (no paperclip layout)', { skip }, async () => {
  const x = await open({ on: false, answer: () => ok(STORE + '1-bizchat.jpg') });
  await x.page.evaluate((t) => renderBcMessage(t, 'user'), 'media ref web_s1/inbox-answers/1-a (picture)\n' + PHOTO + STORE + '1.jpg');
  const shown = await bubble(x).innerText(); assert.ok(!shown.includes('media ref'), shown); await x.page.close();
});
