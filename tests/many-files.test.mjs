// Run with:  node --test tests/many-files.test.mjs
// Ad files in the Agent chat: no "media id" on screen; several files behind switch W1_MF (OFF). Server pages are faked; test data only.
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
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = withDoorQuestion(await chromium.launch()); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

const T = 'made-up-token';
const REPLY = (over) => Object.assign({ ok: true, conversationId: 'conv-1', reply: 'Done, I raised the price.', cards: [] }, over || {});
async function open(ctl, size, theme) {
  ctl = Object.assign({ flag: true, door: () => ({ json: REPLY() }), delay: 0, ads: () => ({ json: { ok: false, code: 'not_available' }, status: 503 }) }, ctl || {});
  const adsCalls = []; const files = [];
  const door = []; const old = []; const page = await browser.newPage({ serviceWorkers: 'block', viewport: size || { width: 420, height: 900 } });
  await page.route('**/*', async (route) => {
    const u = route.request().url(); const m = route.request().method();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (m === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    const json = (status, obj) => route.fulfill({ status, contentType: 'application/json', headers: h, body: JSON.stringify(obj) });
    if (/\/webhook\/seller-agent$/.test(u)) {
      const b = JSON.parse(route.request().postData() || '{}'); door.push(b);
      if (ctl.delay) await new Promise((r) => setTimeout(r, ctl.delay));
      const a = ctl.door(b, door.length);
      if (a === 'abort') return route.abort();
      return a.raw !== undefined ? route.fulfill({ status: a.status || 200, contentType: 'text/plain', headers: h, body: a.raw }) : json(a.status || 200, a.json);
    }
    if (/\/webhook\/seller-ads-chat$/.test(u)) { const b = JSON.parse(route.request().postData() || '{}'); adsCalls.push(b); const a = await ctl.ads(b); return json(a.status || 200, a.json); }
    if (/\/webhook\/seller-files$/.test(u)) { const b = JSON.parse(route.request().postData() || '{}'); files.push(b); return json(200, { ok: true, path: 'web_s1/v.mp4', uploadUrl: 'https://files.test/put', publicUrl: 'https://files.test/v.mp4' }); }
    if (u === 'https://files.test/put') { files.push(m); return json(200, {}); }
    if (/\/webhook\/web-business-chat$/.test(u)) { old.push(JSON.parse(route.request().postData() || '{}')); return json(200, { reply: 'older reply', chatHistory: [] }); }
    return json(200, []);
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(800);
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      await page.evaluate(([th, fl]) => {
        SELLER_CHAT_ID = 'web_s1'; window.getValidAuthToken = async () => 'made-up-token';
        const l = document.getElementById('login-overlay'); if (l) l.remove(); document.querySelectorAll('[id*="land"], [class*="land-"]').forEach((el) => { el.style.display = 'none'; });
        document.getElementById('app').style.display = 'flex'; if (th) document.documentElement.setAttribute('data-theme', th);
        document.getElementById('chats-tab-content').style.display = 'none'; document.getElementById('business-chat-tab-content').style.display = 'flex'; document.getElementById('app').classList.add('wide-panel-mode');
        window.__r = []; ['loadProducts', 'loadOrders', 'loadOrdersBox', 'loadInboxList', 'checkInboxDot', 'loadConversations', 'loadBizSettings', 'loadBusinessChatConversationList'].forEach((n) => { window[n] = async () => { window.__r.push(n); }; });
        window.goToChats = () => { window.__chat = ['goToChats']; }; window.selectConvo = (p) => { window.__chat.push(p); };
        W1_AT.flag = true; if (!fl) W1_AA.flag = false; w1AtApply(); showBcEmptyState(false);
      }, [theme || '', ctl.flag]);
      break;
    } catch (e) { if (attempt === 5) throw e; await page.waitForTimeout(500); }
  }
  return { page, door, old, ctl, adsCalls, files };
}

const CARD = { type: 'attach_request', kind: 'picture_or_video', note: 'Attach for the ad.' };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const file = (name) => ({ name, mimeType: 'image/png', buffer: PNG });
const ID = (n) => 'abcdef0123456789abcdef012345678' + n;
async function start(many, ads) {
  let n = 0;
  const x = await open({ ads: ads || (() => { n++; return { json: { ok: true, media: { id: ID(n), kind: 'image', state: 'ready' } } }; }), door: (b, k) => ({ json: k === 1 ? REPLY({ cards: [CARD] }) : REPLY({ reply: 'ok' }) }) });
  await x.page.evaluate((m) => { const side = document.getElementById('bc-conv-sidebar'); if (side) side.style.display = 'none'; W1_MF.flag = m; return window.sendBusinessChatTurn('make an ad'); }, many);
  await x.page.waitForSelector('[data-card="attach_request"]');
  return x;
}
const chatText = (p) => p.evaluate(() => document.querySelector('#bc-messages').textContent);
const mine = (p) => p.evaluate(() => [...document.querySelectorAll('#bc-messages .msg-wrap.user')].pop().textContent);

test('switch OFF, ASCII', () => {
  const js = html.slice(html.indexOf('w1-many-files:js:start'), html.indexOf('w1-many-files:js:end'));
  assert.match(js, /const W1_MF = \{ flag: false,/); assert.match(js, /^[\x00-\x7f]*$/);
});
test('one file: her message shows the picture and its name; the Agent still gets the id', { skip }, async () => {
  const { page, door } = await start(false);
  await page.setInputFiles('[data-w1aa="file"]', file('pump.png'));
  await page.waitForFunction(() => document.querySelector('#bc-messages .w1mf-sent'));
  assert.match(await mine(page), /pump\.png/); assert.doesNotMatch(await chatText(page), /media id|abcdef0123/);
  await page.waitForTimeout(300);
  assert.ok(JSON.stringify(door[1]).includes(ID(1)));
  // Copy and Edit never bring the id back; the name and picture are still there after a reload of the screen.
  const last = await page.evaluate(async (id) => {
    let copied = ''; navigator.clipboard.writeText = async (v) => { copied = v; };
    W1_MF.seen = {}; renderBcMessage('media id ' + id + ' (picture)', 'user');
    const w = [...document.querySelectorAll('#bc-messages .msg-wrap.user')].pop();
    w.querySelector('.msg-action-btn[title="Copy"]').click();
    return { copied, edit: !!w.querySelector('.msg-action-btn[title="Edit"]'), text: w.querySelector('.ob-msg').textContent, img: !!w.querySelector('.ob-msg img') };
  }, ID(1));
  assert.deepEqual(last, { copied: 'pump.png', edit: false, text: 'pump.png', img: true });
  await page.evaluate(() => { renderBcMessage('media id abcdef0123456789abcdef0123456789 (video)', 'user'); });
  assert.match(await mine(page), /Video/); assert.doesNotMatch(await mine(page), /abcdef|media id/);
  await page.evaluate(() => { renderBcMessage('please use this\nmedia ref web_s1/inbox-answers/123_abc.jpg (picture)\nfile name: pump two.jpg', 'user'); });
  assert.match(await mine(page), /pump two\.jpg/); assert.match(await mine(page), /please use this/); assert.doesNotMatch(await mine(page), /media ref|inbox-answers|file name/);
  await page.evaluate(() => { renderBcMessage('file name: typed by me', 'user'); }); assert.match(await mine(page), /file name: typed by me/);
  await page.close();
});
test('several files: choose three, remove one, one message with both, no id on screen', { skip }, async () => {
  const { page, door, adsCalls } = await start(true);
  assert.equal(await page.locator('[data-w1mf="file"]').evaluate((e) => e.multiple), true);
  await page.setInputFiles('[data-w1mf="file"]', [file('one.png'), file('two.png'), file('three.png')]);
  assert.equal(await page.locator('.w1mf-item').count(), 3);
  await page.locator('.w1mf-item').nth(1).locator('button').click();
  assert.equal(await page.locator('.w1mf-item').count(), 2); assert.equal(adsCalls.length, 0);
  await page.click('[data-w1mf="send"]');
  await page.waitForFunction(() => document.querySelector('#bc-messages .w1mf-sent'));
  await page.waitForTimeout(300);
  assert.equal(adsCalls.length, 2);
  const sent = JSON.stringify(door[1]);
  assert.ok(sent.includes(ID(1)) && sent.includes(ID(2)), sent);
  assert.match(await mine(page), /one\.png.*three\.png/s); assert.doesNotMatch(await chatText(page), /media id|abcdef0123|two\.png/);
  await page.close();
});
test('several files: a refused one keeps its reason, the other is not uploaded twice; at most ten', { skip }, async () => {
  let n = 0;
  const { page, door, adsCalls } = await start(true, () => { n++; return { json: n === 2 ? { ok: false, message: 'This picture is too small.' } : { ok: true, media: { id: 'id-' + n, kind: 'image', state: 'ready' } } }; });
  await page.setInputFiles('[data-w1mf="file"]', [file('a.png'), file('b.png')]);
  await page.click('[data-w1mf="send"]');
  await page.waitForFunction(() => /too small/.test(document.querySelectorAll('.w1mf-item')[1].textContent)); await page.waitForTimeout(300);
  assert.equal(door.length, 1, 'nothing is sent while a file failed');
  await page.click('[data-w1mf="send"]'); await page.waitForFunction(() => document.querySelector('#bc-messages .w1mf-sent'));
  assert.equal(adsCalls.length, 3);
  await page.close();
  const y = await start(true);
  await y.page.setInputFiles('[data-w1mf="file"]', Array.from({ length: 12 }, (_, i) => file('f' + i + '.png')));
  assert.equal(await y.page.locator('.w1mf-item').count(), 10); assert.match(await chatText(y.page), /at most 10 files/);
  await y.page.close();
});

test('too big: the size and today\u2019s real limit are said, nothing is uploaded; processing is waited for', { skip }, async () => {
  const { page, adsCalls } = await start(false);
  await page.setInputFiles('[data-w1aa="file"]', { name: 'big.png', mimeType: 'image/png', buffer: Buffer.alloc(9 * 1024 * 1024) });
  await page.waitForFunction(() => /MB/.test(document.querySelector('[data-card="attach_request"] .w1at-msg').textContent));
  assert.equal(await page.evaluate(() => document.querySelector('[data-card="attach_request"] .w1at-msg').textContent), 'This photo is 9 MB, too big. Today the most is 8 MB.');
  assert.equal(adsCalls.length, 0);
  assert.match(await page.evaluate(() => w1MfTooBig({ type: 'video/mp4', size: 85 * 1024 * 1024 })), /This video is 85 MB, too big\. Today the most is 30 MB\./);
  assert.ok(await page.evaluate(() => W1_CC_DOOR.media.pollMax >= 1200));
  await page.close();
});

test('long processing: Cancel frees the buttons; a removed card stops asking', { skip }, async () => {
  const { page, adsCalls, door } = await start(false, () => ({ json: { ok: true, media: { id: 'v1', kind: 'image', state: 'processing' } } }));
  await page.evaluate(() => { W1_CC_DOOR.media.pollMs = 100; });
  await page.setInputFiles('[data-w1aa="file"]', file('a.png'));
  await page.click('[data-w1mf="cancel"]');
  await page.waitForFunction(() => !W1_AA.busy);
  assert.equal(door.length, 1, 'nothing is sent');
  await page.setInputFiles('[data-w1aa="file"]', file('b.png'));
  await page.waitForSelector('[data-w1mf="cancel"]');
  await page.evaluate(() => { document.querySelector('[data-card="attach_request"]').remove(); });
  await page.waitForFunction(() => !W1_AA.busy);
  const n = adsCalls.length; await page.waitForTimeout(500); assert.equal(adsCalls.length, n);
  await page.close();
});
