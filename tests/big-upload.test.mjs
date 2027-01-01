// Run with:  node --test tests/big-upload.test.mjs
// Big video upload in pieces, behind switch W1_BU (OFF). Server pages are faked; test data only.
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
  const js = html.slice(html.indexOf('w1-big-upload:js:start'), html.indexOf('w1-big-upload:js:end'));
  assert.match(js, /const W1_BU = \{ flag: false,/); assert.match(js, /^[\x00-\x7f]*$/);
});
const PIECE = 1000, SIZE = 2500;
const VIDEO = { name: 'long.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(SIZE, 7) };
function bigDoor(log, opts) {
  let fail = opts.fail || 0;
  return (b) => {
    if (b.action === 'upload_limits') return { json: opts.off ? { ok: false, code: 'unknown' } : { ok: true, pieceBytes: PIECE, video: { types: ['mp4', 'mov'], maxBytes: opts.max === undefined ? null : opts.max }, image: { types: ['jpg'], maxBytes: 100 } } };
    log.push(b.action === 'video_piece' ? 'piece@' + b.offset + ':' + Buffer.from(b.dataBase64, 'base64').length : b.action);
    if (b.action === 'video_start') return { json: { ok: true, upload: { sessionId: 's1', videoId: 'v1', start: 0, end: PIECE } } };
    if (b.action === 'video_piece') { if (b.offset === PIECE && fail-- > 0) return { status: 502, json: {} }; const n = Math.min(SIZE, b.offset + PIECE); return { json: { ok: true, start: n, end: Math.min(SIZE, n + PIECE) } }; }
    if (b.action === 'video_finish') return { json: { ok: true, media: { id: 'vid9', kind: 'video', state: 'ready' } } };
    return { json: { ok: true } };
  };
}
const attach = async (opts) => {
  const log = []; const x = await start(false); const answer = bigDoor(log, opts);
  await x.page.evaluate(() => { W1_BU.flag = true; window.__stored = 0; });
  await x.page.route(await x.page.evaluate(() => W1_CC_DOOR.url), (route) => { const a = answer(route.request().postDataJSON()); route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(a.json) }); });
  await x.page.setInputFiles('[data-w1aa="file"]', VIDEO);
  return { ...x, log };
};
const cardText = (p) => p.evaluate(() => document.querySelector('[data-card="attach_request"] .w1at-msg').textContent);
test('pieces in order; a lost connection waits for Continue and sends the same piece again', { skip }, async () => {
  const { page, door, log } = await attach({ fail: 1 });
  await page.waitForSelector('[data-w1bu="go"]'); assert.match(await cardText(page), /Connection lost at 40%/);
  await page.click('[data-w1bu="go"]');
  await page.waitForFunction(() => document.querySelector('#bc-messages .w1mf-sent'));
  assert.deepEqual(log, ['video_start', 'piece@0:1000', 'piece@1000:1000', 'piece@1000:1000', 'piece@2000:500', 'video_finish']);
  await page.waitForTimeout(300); assert.ok(JSON.stringify(door[1]).includes('vid9'));
  assert.equal(await page.evaluate(() => W1_CC_DOOR.media.maxVideoMB), 30);
  await page.close();
});
test('Cancel tells the server and sends nothing; a too big file or an off server', { skip }, async () => {
  const a = await attach({ fail: 9 });
  await a.page.click('[data-w1bu="cancel"]'); await a.page.waitForFunction(() => !W1_AA.busy);
  assert.equal(a.log.at(-1), 'video_cancel'); assert.equal(await cardText(a.page), 'Upload cancelled.'); assert.equal(a.door.length, 1);
  await a.page.close();
  const b = await attach({ max: 2048 });
  await b.page.waitForFunction(() => /too big/.test(document.querySelector('[data-card="attach_request"] .w1at-msg').textContent));
  assert.deepEqual(b.log, []); await b.page.close();
  const c = await attach({ off: true });
  await c.page.waitForFunction(() => !W1_AA.busy && document.querySelector('[data-card="attach_request"] .w1at-msg').textContent.length > 0);
  assert.ok(!c.log.includes('video_start'), c.log.join()); await c.page.close();
});

test('the card disappears while the connection is lost: freed and cancelled; a second upload meanwhile is refused', { skip }, async () => {
  const { page, log } = await attach({ fail: 9 });
  await page.waitForSelector('[data-w1bu="go"]');
  const second = await page.evaluate(async () => { const box = document.createElement('div'); document.body.appendChild(box); const r = await w1AaUpload(new File(['x'], 'b.mp4', { type: 'video/mp4' }), 'video', box); return [r, box.textContent, W1_CC_DOOR.media.maxVideoMB === Infinity]; });
  assert.deepEqual(second, [null, 'Another upload is still running.', true]);
  await page.evaluate(() => document.querySelector('[data-card="attach_request"]').remove());
  await page.waitForFunction(() => !W1_AA.busy && !W1_BU.job);
  assert.equal(log.at(-1), 'video_cancel'); assert.equal(await page.evaluate(() => W1_CC_DOOR.media.maxVideoMB), 30);
  await page.close();
});
test('Ads chat screen: pieces, and Close while the connection is lost frees it', { skip }, async () => {
  const log = []; const x = await start(false); const answer = bigDoor(log, { fail: 9 });
  await x.page.evaluate(() => { W1_BU.flag = true; });
  await x.page.route(await x.page.evaluate(() => W1_CC_DOOR.url), (route) => { const a = answer(route.request().postDataJSON()); route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(a.json) }); });
  await x.page.evaluate(([size]) => {
    const box = document.createElement('div'); box.id = 'w1-cc-media-state'; document.body.appendChild(box);
    const input = { files: [new File([new Uint8Array(size)], 'ad.mp4', { type: 'video/mp4' })] }; W1_CC.busy = false; W1_CC.mediaLocked = false; window.__done = false;
    w1CcUpload(input).then(() => { window.__done = true; });
  }, [SIZE]);
  await x.page.waitForSelector('[data-w1bu="go"]');
  assert.equal(await x.page.evaluate(() => W1_CC.busy), true);
  await x.page.evaluate(() => w1CcClose());
  await x.page.waitForFunction(() => window.__done && !W1_CC.busy && !W1_BU.job);
  assert.equal(log.at(-1), 'video_cancel');
  await x.page.close();
});

test('a busy server: the same photo is sent again, only with the switch on', { skip }, async () => {
  let n = 0;
  const x = await start(false, () => ({ json: ++n < 3 ? { ok: false, code: 'busy' } : { ok: true, media: { id: 'p1', kind: 'image', state: 'ready' } } }));
  await x.page.evaluate(() => { W1_BU.waitMs = 50; });
  assert.equal(await x.page.evaluate(async () => (await w1CcPost('upload_media', {})).code), 'busy'); assert.equal(n, 1);
  assert.equal(await x.page.evaluate(async () => { W1_BU.flag = true; return (await w1CcPost('upload_media', {})).media.id; }), 'p1'); assert.equal(n, 3);
  await x.page.close();
});

test('photo limit comes from the server too', { skip }, async () => {
  const x = await start(false);
  await x.page.evaluate(() => { W1_BU.flag = true; });
  await x.page.route(await x.page.evaluate(() => W1_CC_DOOR.url), (route) => { const b = route.request().postDataJSON(); route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b.action === 'upload_limits' ? { ok: true, pieceBytes: 1000, video: { types: ['mp4'], maxBytes: null }, image: { types: ['png'], maxBytes: 30 * 1048576 } } : { ok: true, media: { id: 'ph9', kind: 'image', state: 'ready' } }) }); });
  const run = (mb) => x.page.evaluate(async (n) => { const box = document.createElement('div'); document.body.appendChild(box); const r = await w1AaUpload(new File([new Uint8Array(n * 1048576)], 'p.png', { type: 'image/png' }), 'picture', box); return [r, box.textContent, W1_CC_DOOR.media.maxImageMB]; }, mb);
  const ok = await run(9); assert.equal(ok[0], 'ph9'); assert.equal(ok[2], 8);
  const no = await run(31); assert.equal(no[0], null); assert.match(no[1], /31 MB, too big\. Today the most is 30 MB/);
  await x.page.close();
});

test('a server that is not ready (503) is busy for an upload: the same photo is sent again; with the switch off nothing changes', { skip }, async () => {
  let n = 0;
  const x = await start(false, () => (++n < 3 ? { status: 503, json: {} } : { json: { ok: true, media: { id: 'p1', kind: 'image', state: 'ready' } } }));
  assert.equal(await x.page.evaluate(async () => (await w1CcPost('upload_media', {})).off), true); assert.equal(n, 1);
  await x.page.evaluate(() => { W1_BU.flag = true; W1_BU.waitMs = 20; });
  assert.equal(await x.page.evaluate(async () => (await w1CcPost('upload_media', {})).ok), true); assert.equal(n, 3);
  await x.page.close();
});

test('a large photo shows how far it is; a kind the server lists as video goes as video; the chooser does not narrow the kinds', { skip }, async () => {
  const x = await start(false); const seen = [];
  await x.page.route(await x.page.evaluate(() => W1_CC_DOOR.url), (route) => {
    const b = route.request().postDataJSON(); seen.push(b.action);
    const json = b.action === 'upload_limits' ? { ok: true, pieceBytes: 4194304, video: { types: ['mp4', 'mov', 'gif'], maxBytes: null }, image: { types: ['jpg', 'png'], maxBytes: 31457280 } }
      : b.action === 'upload_media' ? { ok: true, media: { id: 'p1', kind: 'image', state: 'ready' } }
      : b.action === 'video_start' ? { ok: true, upload: { sessionId: 's1', videoId: 'v1', start: 0, end: b.size } }
      : b.action === 'video_piece' ? { ok: true, start: 1e9, end: 1e9 } : { ok: true, media: { id: 'vid9', kind: 'video', state: 'ready' } };
    route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(json) });
  });
  const out = await x.page.evaluate(async () => {
    W1_BU.flag = true; const msg = document.createElement('div'); document.body.appendChild(msg); const words = [];
    new MutationObserver(() => words.push(msg.textContent)).observe(msg, { childList: true, subtree: true, characterData: true });
    const photo = await w1AaUpload(new File([new Uint8Array(9 * 1048576)], 'a.jpg', { type: 'image/jpeg' }), '', msg);
    const gif = await w1AaUpload(new File([new Uint8Array(64)], 'b.gif', { type: 'image/gif' }), '', msg);
    const card = document.querySelector('[data-card="attach_request"]'); const f = card.querySelector('input[type="file"]');
    f.addEventListener('click', (e) => e.preventDefault()); f.click();
    return { photo, gif, shown: words.some((w) => /Uploading \d+%/.test(w)), accept: f.accept };
  });
  assert.deepEqual(out, { photo: 'p1', gif: 'vid9', shown: true, accept: '' });
  assert.ok(seen.includes('video_start'), 'the GIF went as a video');
  await x.page.close();
});

test('a video kind the browser does not call video goes as video when listed; Meta\'s own reason is shown when it refuses', { skip }, async () => {
  const x = await start(false);
  await x.page.route(await x.page.evaluate(() => W1_CC_DOOR.url), (route) => {
    const b = route.request().postDataJSON();
    const json = b.action === 'upload_limits' ? { ok: true, pieceBytes: 4194304, video: { types: ['mp4', 'mkv'], maxBytes: null }, image: { types: ['jpg'], maxBytes: 31457280 } }
      : b.action === 'video_start' ? { ok: true, upload: { sessionId: 's1', videoId: 'v1', start: 0, end: b.size } }
      : b.action === 'video_piece' ? { ok: true, start: 1e9, end: 1e9 }
      : b.action === 'video_finish' ? { ok: true, media: { id: 'vid9', kind: 'video', state: 'processing' } }
      : { ok: true, media: { id: 'vid9', kind: 'video', state: 'failed' }, message: 'Test reason from Meta.' };
    route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(json) });
  });
  const out = await x.page.evaluate(async () => {
    W1_BU.flag = true; W1_CC_DOOR.media.pollMs = 20; const msg = document.createElement('div'); document.body.appendChild(msg);
    const id = await w1AaUpload(new File([new Uint8Array(64)], 'c.mkv', { type: '' }), '', msg);
    return { id, text: msg.textContent };
  });
  assert.deepEqual(out, { id: null, text: 'Test reason from Meta.' });
  await x.page.close();
});

test('no clear answer from Facebook: the same piece goes again by itself, nothing is cancelled', { skip }, async () => {
  const log = []; const x = await start(false); const answer = bigDoor(log, {}); let unsure = 1;
  await x.page.evaluate(() => { W1_BU.flag = true; W1_BU.waitMs = 20; });
  await x.page.route(await x.page.evaluate(() => W1_CC_DOOR.url), (route) => {
    const b = route.request().postDataJSON(); const a = answer(b);
    const j = b.action === 'video_piece' && b.offset === PIECE && unsure-- > 0 ? { ok: false, code: 'unconfirmed', message: 'Send the same piece again.' } : a.json;
    route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(j) });
  });
  await x.page.setInputFiles('[data-w1aa="file"]', VIDEO);
  await x.page.waitForFunction(() => document.querySelector('#bc-messages .w1mf-sent'));
  assert.deepEqual(log, ['video_start', 'piece@0:1000', 'piece@1000:1000', 'piece@1000:1000', 'piece@2000:500', 'video_finish']);
  await x.page.close();
});
test('a piece as big as the real ones keeps its Cancel button and the percent of the whole video', { skip }, async () => {
  const x = await start(false); const size = 3000000; let held = null;
  await x.page.evaluate(() => { W1_BU.flag = true; });
  await x.page.route(await x.page.evaluate(() => W1_CC_DOOR.url), (route) => {
    const b = route.request().postDataJSON(); const ok = (j) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(j) });
    if (b.action === 'upload_limits') return ok({ ok: true, pieceBytes: size, video: { types: ['mp4'], maxBytes: null }, image: {} });
    if (b.action === 'video_start') return ok({ ok: true, upload: { sessionId: 's1', videoId: 'v1', start: 0, end: size } });
    if (b.action === 'video_piece') { held = route; return; }   // stays unanswered: the screen is "sending"
    return ok({ ok: true });
  });
  await x.page.setInputFiles('[data-w1aa="file"]', { name: 'big.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(size, 7) });
  for (let i = 0; i < 100 && !held; i++) await x.page.waitForTimeout(100);
  await x.page.waitForTimeout(200);
  assert.equal(await x.page.locator('[data-w1bu="cancel"]').count(), 1);
  assert.match(await cardText(x.page), /Uploading 0%/);
  await x.page.close();
});
