// Run with:  node --test tests/*.test.mjs
// Agent chat: a photo, video or file is shown in the message itself, live and when the chat is opened again; a failed upload is said and can be
// tried again. What is sent does not change. Everything outside is faked: nothing leaves the test, no customer data.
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
  const x = { sent: [], dialogs: [], errors: [], popups: 0 };
  const page = x.page = await browser.newPage(Object.assign({ serviceWorkers: 'block' }, phone ? { viewport: { width: 375, height: 700 }, isMobile: true, hasTouch: true } : { viewport: { width: 1100, height: 800 } }));
  page.on('dialog', (d) => { x.dialogs.push(d.message()); d.accept(); }); page.on('pageerror', (e) => x.errors.push(e.message)); page.on('popup', () => { x.popups++; });
  await page.route('**/*', (route) => {
    const u = route.request().url(); if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (u.startsWith(STORE)) return s.gone ? route.fulfill({ status: 404, headers: h, body: '' }) : /\.csv$/.test(u) ? route.fulfill({ status: 200, headers: h, contentType: 'application/octet-stream', body: 'name,price\n<b>Test</b>,5' }) : route.fulfill({ status: 200, headers: h, contentType: /\.(jpg|png)$/.test(u) ? 'image/png' : 'application/octet-stream', body: Buffer.from(PNG, 'base64') });
    if (/\/webhook\/web-business-chat$/.test(u)) { const b = JSON.parse(route.request().postData()); x.sent.push(b); const a = s.answer(b, x.sent.length); return a === 'abort' ? route.abort() : route.fulfill({ status: a.status || 200, headers: h, contentType: a.text ? 'text/html' : 'application/json', body: a.text || JSON.stringify(a.json) }); }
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
  return x;
}
const stage = (x, kind, name, type, text) => x.page.evaluate(([k, n, t, w, png]) => { document.getElementById('bc-input').value = w || ''; stageBcAttachment('data:' + t + ';base64,' + (k === 'document' ? btoa('name,price\nTest,5') : png), t, k, n); }, [kind, name, type, text, PNG]);
const send = (x) => x.page.evaluate(() => sendBusinessChatMessage());
const reopen = (x, rows) => x.page.evaluate(async (r) => { window.__rows = r; await openExistingBusinessConversation('c1'); }, rows);
const row = (content) => ({ role: 'user', content, created_at: '2026-12-28T08:00:00Z' });
const bubble = (x, i) => x.page.locator('#bc-messages .msg-wrap.user').nth(i || 0).locator('.ob-msg');
const viewer = (x) => x.page.evaluate(() => { const o = document.getElementById('photo-viewer-overlay'); return { open: o.classList.contains('open'), src: document.getElementById('photo-viewer-img').getAttribute('src'), file: (document.getElementById('w1am-file') || {}).textContent || '' }; });
const loaded = (loc) => loc.evaluate(async (i) => { for (let n = 0; n < 40 && !(i.complete && i.naturalWidth); n++) await new Promise((ok) => setTimeout(ok, 50)); return i.naturalWidth; });
const ok = (url) => ({ json: { reply: 'Seen.', chatHistory: [], attachmentUrl: url } });

test('the new block is ASCII, keeps no login and calls no server page of its own', () => {
  const b = html.slice(html.indexOf('w1-agent-media:js:start'), html.indexOf('w1-agent-media:js:end'));
  assert.ok(b.length > 1000 && !/[^\x00-\x7f]/.test(b) && !/webhook|rest\/v1|localStorage|target="_blank"|console\./.test(b));
});

for (const phone of [false, true]) test('photo with and without text' + (phone ? ' (phone)' : '') + ': the picture at once, kept after the answer, big inside the app; what is sent is the same as before', { skip }, async () => {
  let go; const wait = new Promise((r) => { go = r; }); const x = await open({ answer: () => ok(STORE + '1-bizchat.jpg') }, phone);
  await x.page.evaluate(() => { const f = window.fetch; window.__hold = new Promise((r) => { window.__go = r; }); window.fetch = async function (u) { if (/web-business-chat/.test(String(u))) await window.__hold; return f.apply(this, arguments); }; });
  await stage(x, 'image', 'one.jpg', 'image/jpeg', 'Is this <b>right</b>?'); const done = send(x); const img = bubble(x).locator('img');
  await img.waitFor(); assert.equal(x.sent.length, 0); assert.ok(await loaded(img)); const first = await img.getAttribute('src'); assert.match(first, /^data:image/);   // before any answer
  assert.equal((await bubble(x).innerText()).trim(), 'Is this <b>right</b>?'); assert.equal(await bubble(x).locator('b').count(), 0);
  await x.page.evaluate(() => window.__go()); await done; go(); await wait;
  assert.equal(await img.getAttribute('src'), first); assert.equal(await bubble(x).locator('a[target]').count(), 0); assert.equal(await x.page.locator('.w1am-note').count(), 0);
  const { token, ...b } = x.sent[0]; assert.equal(token, 'made-up-token');
  assert.deepEqual(b, { chatId: 'web_s1', userText: 'Is this <b>right</b>?', chatHistory: [], conversationId: 'c1', attachmentBase64: first, attachmentMimeType: 'image/jpeg', attachmentKind: 'image', attachmentFileName: 'one.jpg' });
  if (phone) await img.tap(); else await img.click(); let v = await viewer(x); assert.ok(v.open && v.src === first);
  if (phone) await x.page.locator('#photo-viewer-close').tap(); else await x.page.locator('#photo-viewer-close').click(); v = await viewer(x); assert.equal(v.open, false);
  const box = await img.boundingBox(); assert.ok(box.x >= 0 && box.x + box.width <= (phone ? 375 : 1100));
  await stage(x, 'image', 'two.jpg', 'image/jpeg', ''); await send(x); assert.ok(await loaded(bubble(x, 1).locator('img'))); assert.equal((await bubble(x, 1).innerText()).trim(), ''); assert.equal(x.sent[1].userText, '');
  assert.equal(x.popups, 0); assert.deepEqual(x.errors, []); await x.page.close();
});

test('opened again: the picture with its text; when the server has deleted it, the copy of this device; without a copy it is said', { skip }, async () => {
  const s = { answer: () => ok(STORE + '2-bizchat.jpg') }; const x = await open(s); await stage(x, 'image', 'a.jpg', 'image/jpeg', 'Hello'); await send(x);
  await x.page.waitForFunction(async (u) => !!(await getLocalMediaBlob(u)), STORE + '2-bizchat.jpg');
  const rows = [row('Hello\n' + PHOTO + STORE + '2-bizchat.jpg'), { role: 'assistant', content: 'Seen ' + PHOTO + STORE + 'x.jpg', created_at: '2026-12-28T08:00:01Z' }, row('\n' + PHOTO + STORE + '3-bizchat.jpg'), row('\n' + PHOTO)];
  await reopen(x, rows); assert.equal(await bubble(x).locator('img').getAttribute('src'), STORE + '2-bizchat.jpg'); assert.ok(await loaded(bubble(x).locator('img'))); assert.equal((await bubble(x).innerText()).trim(), 'Hello');
  assert.equal(await x.page.locator('.msg-wrap.assistant img').count(), 0); assert.match(await bubble(x, 2).innerText(), /This was not saved/);
  await bubble(x).locator('img').click(); assert.equal((await viewer(x)).src, STORE + '2-bizchat.jpg'); await x.page.keyboard.press('Escape'); assert.equal((await viewer(x)).open, false);
  s.gone = true; await x.page.evaluate(async (u) => { const db = await openMediaDB(); await new Promise((r) => { const t = db.transaction('media', 'readwrite'); t.objectStore('media').delete(u); t.oncomplete = r; }); }, STORE + '3-bizchat.jpg');
  // an address this page has not loaded yet: the browser's own memory cannot stand in for the copy
  await x.page.evaluate(async ([from, to]) => cacheMediaLocally(to, await getLocalMediaBlob(from)), [STORE + '2-bizchat.jpg', STORE + '9-bizchat.jpg']); await reopen(x, rows.map((r) => ({ ...r, content: r.content.replace('2-bizchat', '9-bizchat').replace('3-bizchat', '10-bizchat') })));
  await bubble(x, 1).getByText('No longer on the server').waitFor(); await x.page.waitForFunction(() => /^blob:/.test(document.querySelector('.msg-wrap.user img').src)); assert.ok(await loaded(bubble(x).locator('img')));
  assert.deepEqual(x.errors, []); await x.page.close();
});

test('video: a small player at once and when opened again; file: a card with its name, opened inside the app when possible, else saved', { skip }, async () => {
  const s = { answer: (b) => ok(STORE + (b.attachmentKind === 'video' ? '4-bizchat.mp4' : '5-bizchat.csv')) }; const x = await open(s);
  await x.page.evaluate(() => { HTMLMediaElement.prototype.load = function () {}; });
  await stage(x, 'video', 'clip.mp4', 'video/mp4', 'Look'); await send(x); const v = bubble(x).locator('video'); assert.equal(await v.count(), 1); assert.ok(await v.evaluate((e) => e.controls && e.playsInline)); assert.equal((await bubble(x).innerText()).trim(), 'Look');
  const name = "price's \"list\" <i>.csv"; await stage(x, 'document', name, 'text/csv', ''); await send(x); assert.match(await bubble(x, 1).innerText(), /price's "list" <i>\.csv/); assert.equal(await bubble(x, 1).locator('i').count(), 0);
  await bubble(x, 1).locator('a').click(); await x.page.waitForSelector('#w1am-file'); let w = await viewer(x); assert.ok(w.open && /name,price\nTest,5/.test(w.file)); await x.page.locator('#photo-viewer-close').click(); w = await viewer(x); assert.ok(!w.open && !w.file);
  await reopen(x, [row('Look\n' + VIDEO + 'clip.mp4|' + STORE + '4-bizchat.mp4'), row('\n' + FILE + name + '|' + STORE + '5-bizchat.csv'), row('\n' + FILE + 'offer.docx|' + STORE + '6-bizchat.docx'), row('\n' + FILE + 'offer.pdf|' + STORE + '7-bizchat.pdf'), row('\n' + FILE + 'bad.txt|javascript:alert(1)')]);
  await bubble(x, 1).locator('a').click(); await x.page.waitForSelector('#w1am-file'); assert.match((await viewer(x)).file, /<b>Test<\/b>,5/); await x.page.keyboard.press('Escape');
  await bubble(x, 2).locator('a').click(); await x.page.waitForFunction(() => window.__saved.length === 1); assert.equal((await x.page.evaluate(() => window.__saved))[0][0], 'offer.docx'); assert.equal((await viewer(x)).open, false);
  await x.page.evaluate(() => Object.defineProperty(navigator, 'pdfViewerEnabled', { value: true, configurable: true })); await bubble(x, 3).locator('a').click(); await x.page.waitForSelector('iframe#w1am-file'); assert.equal(await x.page.evaluate(() => window.__saved.length), 1); await x.page.keyboard.press('Escape');
  assert.match(await bubble(x, 4).innerText(), /bad\.txt[\s\S]*This was not saved/); assert.equal(await x.page.locator('#bc-messages a[target], #bc-messages a[href^="http"]').count(), 0);
  s.gone = true; await x.page.evaluate(async (u) => { const db = await openMediaDB(); await new Promise((r) => { const t = db.transaction('media', 'readwrite'); t.objectStore('media').delete(u); t.oncomplete = r; }); }, STORE + '6-bizchat.docx'); await bubble(x, 2).locator('a').click(); await bubble(x, 2).getByText('No longer on the server').waitFor();
  assert.equal(x.popups, 0); assert.deepEqual(x.errors, []); await x.page.close();
});

test('failed upload: said in plain words in the message, "Try again" sends the same once more; too big has no "Try again"; words in five languages', { skip }, async () => {
  const s = { answer: (b, n) => (n === 1 ? 'abort' : n === 2 ? { status: 503, json: { error: 'not_ready' } } : n === 3 ? { json: { reply: 'Seen.', chatHistory: [], attachmentUrl: null } } : n === 5 ? { status: 413, text: '<html>too large</html>' } : ok(STORE + '8-bizchat.jpg')) }; const x = await open(s);
  const n = x.page.locator('.w1am-note'); const answers = () => x.page.locator('.msg-wrap.assistant').count(); await stage(x, 'image', 'a.jpg', 'image/jpeg', 'Add this'); await send(x);
  assert.match(await n.innerText(), /did not finish/); assert.equal(await answers(), 0); assert.equal(await bubble(x).locator('img').count(), 1);
  await n.locator('button').click(); await n.waitFor(); assert.match(await n.innerText(), /did not finish/); assert.equal(x.sent.length, 2); assert.equal(await answers(), 0);
  await n.locator('button').click(); await n.getByText('could not be saved').waitFor(); assert.equal(await answers(), 1);
  await x.page.waitForFunction(() => !document.getElementById('bc-send-btn').disabled); await x.page.evaluate(() => { document.getElementById('bc-send-btn').disabled = true; }); await n.locator('button').click(); assert.equal(x.sent.length, 3); await x.page.evaluate(() => { document.getElementById('bc-send-btn').disabled = false; });   // not while an answer is being written
  await n.locator('button').click(); await x.page.waitForFunction(() => document.querySelectorAll('.msg-wrap.assistant').length === 2 && !document.querySelector('.w1am-note')); assert.equal(await x.page.locator('.msg-wrap.user').count(), 1);
  assert.equal(x.sent.length, 4); for (const b of x.sent) assert.deepEqual({ ...b, chatHistory: 0 }, { ...x.sent[0], chatHistory: 0 });
  await x.page.waitForFunction(() => !document.getElementById('bc-send-btn').disabled); await stage(x, 'image', 'b.jpg', 'image/jpeg', ''); await send(x); assert.match(await n.innerText(), /too big/); assert.equal(await n.locator('button').count(), 0);
  // a message of only text keeps its old words
  s.answer = () => 'abort'; await x.page.evaluate(() => { W1_AT.flag = false; document.getElementById('bc-input').value = 'Hi'; }); await send(x); assert.match(await x.page.locator('.msg-wrap.assistant').last().innerText(), /Something went wrong/); assert.equal(await bubble(x, 2).innerText(), 'Hi');
  const words = await x.page.evaluate(() => { const k = Object.keys(W1_AM_WORDS.en).sort().join(); return Object.keys(W1_AM_WORDS).filter((l) => Object.keys(W1_AM_WORDS[l]).sort().join() === k && Object.values(W1_AM_WORDS[l]).every(Boolean)).sort().join(); }); assert.equal(words, 'ar,en,es,fr,tr');
  assert.deepEqual(x.errors, []); await x.page.close();
});

test('a saved text can never run code: an address with a coded quote is not used', { skip }, async () => {
  const x = await open({}); const bad = "a.png?&#39;);window.__x=1;(&#39;"; await reopen(x, [row('\n' + PHOTO + STORE + bad), row('\n' + VIDEO + 'a.mp4|' + STORE + bad), row('\n' + FILE + 'a.pdf|' + STORE + bad)]); await x.page.waitForTimeout(400);
  assert.equal(await x.page.evaluate(() => window.__x), undefined); assert.equal(await x.page.locator('#bc-messages .msg-wrap img, #bc-messages .msg-wrap video').count(), 0); for (const i of [0, 1, 2]) assert.match(await bubble(x, i).innerText(), /This was not saved/); assert.deepEqual(x.errors, []); await x.page.close();
});
