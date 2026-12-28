// Run with:  node --test tests/agent-ads.test.mjs
// Agent chat ads cards (Connect Facebook button, attach a picture or video), behind switch W1_AA (ON). The Agent door and the ads upload door are faked; test data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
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
const sha = (a, b) => { const i = html.indexOf(a); const j = html.indexOf(b, i) + b.length; return crypto.createHash('sha256').update(html.slice(i, j)).digest('hex').slice(0, 16); };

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
const say = async (page, text) => { await page.fill('#bc-input', text); await page.evaluate(() => { sendBusinessChatMessage(); }); };
const waitWraps = (page, n) => page.waitForFunction((k) => document.querySelectorAll('#bc-messages .msg-wrap').length >= k && !document.getElementById('bc-typing-indicator'), n);
const lastAssist = (page) => page.evaluate(() => { const w = [...document.querySelectorAll('#bc-messages .msg-wrap.assistant')].pop(); return w ? { text: w.querySelector('.ob-msg').textContent, cards: [...w.querySelectorAll('.w1at-card')].map((c) => c.getAttribute('data-card')) } : null; });
const tapBtn = (page, kind) => page.evaluate((k) => document.querySelector('[data-w1at="' + k + '"]').click(), kind);


const lines = (page) => page.evaluate(() => [...document.querySelectorAll('[data-w1acl]')].map((e) => e.textContent));
const LINK = (url) => ({ type: 'link_button', label: 'Connect Facebook', url, note: 'Log in to Facebook to connect your ads.' });

test('switch OFF: the new card types draw no button, one plain line says so', { skip }, async () => {
  const { page } = await open({ flag: false, door: () => ({ json: REPLY({ cards: [LINK('https://www.facebook.com/login'), { type: 'attach_request', kind: 'picture', note: 'x' }] }) }) });
  await say(page, 'connect'); await waitWraps(page, 2);
  assert.deepEqual((await lastAssist(page)).cards, []); assert.deepEqual(await lines(page), ['This button is not available yet.']); await page.close();
});

test('ON: Connect Facebook opens only an https Meta login address in a new tab, never shows the address, then "I have connected" sends a normal message', { skip }, async () => {
  const { page, door } = await open({ door: (b, n) => ({ json: n === 1 ? REPLY({ cards: [LINK('https://www.facebook.com/v20.0/dialog/oauth?x=1'), LINK('http://www.facebook.com/login'), LINK('https://evil.example.com/login')] }) : REPLY({ reply: 'Thanks, checking.' }) }) });
  await say(page, 'set up my ads'); await waitWraps(page, 2);
  assert.deepEqual((await lastAssist(page)).cards, ['link_button', 'link_button', 'link_button']);
  assert.ok(!(await page.evaluate(() => document.querySelector('#bc-messages').textContent)).includes('facebook.com'), 'the address is never shown');
  await page.context().route('https://www.facebook.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: 'ok' }));
  const btns = await page.$$('[data-w1aa="link"]');
  const [popup] = await Promise.all([page.context().waitForEvent('page'), btns[0].evaluate((e) => e.click())]);
  assert.match(popup.url(), /^https:\/\/www\.facebook\.com\//); await popup.close();
  assert.match(await page.evaluate(() => document.querySelector('.w1at-msg').textContent), /opened in a new tab/);
  await btns[1].evaluate((e) => e.click()); await btns[2].evaluate((e) => e.click());
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('.w1at-msg')].filter((m) => /cannot be opened/.test(m.textContent)).length), 2);
  await page.evaluate(() => document.querySelector('[data-w1aa="done"]').click()); await page.waitForTimeout(400); await waitWraps(page, 4);
  assert.equal(door.length, 2); assert.equal(door[1].text, 'I have connected Facebook.'); assert.deepEqual(Object.keys(door[1]).sort(), ['action', 'text', 'token', 'utcOffsetMinutes']);
  await page.close();
});

test('ON: attach a picture uploads it by the ads upload and sends the Agent only the media id and kind (no file bytes); a wrong type or a refused upload sends nothing', { skip }, async () => {
  const { page, door, adsCalls } = await open({ ads: (b) => ({ json: { ok: true, media: { id: 'media-7', kind: 'image', state: 'ready' } } }), door: (b, n) => ({ json: n === 1 ? REPLY({ cards: [{ type: 'attach_request', kind: 'picture', note: 'Attach the picture for the ad.' }] }) : REPLY({ reply: 'Got the picture.' }) }) });
  await say(page, 'make an ad'); await waitWraps(page, 2);
  assert.deepEqual((await lastAssist(page)).cards, ['attach_request']);
  await page.setInputFiles('[data-w1aa="file"]', { name: 'a.gif', mimeType: 'image/gif', buffer: Buffer.from('x') }); await page.waitForTimeout(400);
  assert.match(await page.evaluate(() => document.querySelector('[data-card="attach_request"] .w1at-msg').textContent), /Choose a JPG or PNG/); assert.equal(adsCalls.length, 0); assert.equal(door.length, 1);
  await page.setInputFiles('[data-w1aa="file"]', { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('x') }); await page.waitForTimeout(800); await waitWraps(page, 4);
  assert.equal(adsCalls.length, 1); assert.equal(adsCalls[0].action, 'upload_media'); assert.equal(adsCalls[0].fileName, 'a.png');
  assert.equal(door.length, 2); assert.equal(door[1].text, 'media id media-7 (picture)'); assert.equal(door[1].mediaId, 'media-7'); assert.equal(door[1].mediaKind, 'picture'); assert.ok(!JSON.stringify(door[1]).includes('eA=='), 'no file bytes to the Agent');
  assert.equal((await lastAssist(page)).text, 'Got the picture.');
  await page.close();
});

test('ON: upload door off: a plain note, nothing sent to the Agent', { skip }, async () => {
  const { page, door } = await open({ door: (b, n) => ({ json: REPLY({ cards: [{ type: 'attach_request', kind: 'picture', note: 'x' }] }) }) });
  await say(page, 'make an ad'); await waitWraps(page, 2);
  await page.setInputFiles('[data-w1aa="file"]', { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('x') }); await page.waitForTimeout(600);
  assert.match(await page.evaluate(() => document.querySelector('[data-card="attach_request"] .w1at-msg').textContent), /not available yet/); assert.equal(door.length, 1);
  await page.close();
});

test('ON: the review card (existing confirm card) has a real Confirm button, shows the daily spend rows given, a daily limit row only when sent, and Confirm calls apply once', { skip }, async () => {
  const mk = (limit) => ({ type: 'confirm', proposalId: 'p-1', summary: 'Create 1 paused ad', changes: [{ label: 'Total daily spend', after: '25 TST' }].concat(limit ? [{ label: 'Daily limit', after: '100 TST' }] : []), expiresAt: '2099-01-01T00:00:00Z', irreversible: false });
  for (const limit of [false, true]) {
    const { page, door } = await open({ door: (b) => ({ json: b.action === 'apply' ? REPLY({ reply: 'Created, paused.', cards: [] }) : REPLY({ cards: [mk(limit)] }) }) });
    await say(page, 'go'); await waitWraps(page, 2);
    const txt = await page.evaluate(() => document.querySelector('[data-card="confirm"]').textContent);
    assert.match(txt, /Total daily spend/); assert.equal(/Daily limit/.test(txt), limit);
    await page.evaluate(() => document.querySelector('[data-w1at="confirm"]').click()); await page.waitForTimeout(400);
    assert.equal(door.filter((b) => b.action === 'apply').length, 1); assert.equal(door.find((b) => b.action === 'apply').proposalId, 'p-1');
    await page.close();
  }
});

test('ON: a "picture or video" request accepts a picture and sends the same fields', { skip }, async () => {
  const { page, door } = await open({ ads: () => ({ json: { ok: true, media: { id: 'media-9', kind: 'image', state: 'ready' } } }), door: (b, n) => ({ json: n === 1 ? REPLY({ cards: [{ type: 'attach_request', kind: 'picture_or_video', note: 'x' }] }) : REPLY({ reply: 'ok' }) }) });
  await say(page, 'ad'); await waitWraps(page, 2);
  assert.match(await page.evaluate(() => document.querySelector('[data-w1aa="attach"]').textContent), /picture or video/);
  await page.setInputFiles('[data-w1aa="file"]', { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('x') }); await page.waitForTimeout(800);
  assert.equal(door[1].text, 'media id media-9 (picture)'); assert.equal(door[1].mediaKind, 'picture'); await page.close();
});

test('ON in the shipped page; a card the app does not know, or a file for something else, gets one plain line in the language of the app and never the ads upload; known cards get none', { skip }, async () => {
  assert.match(html, /const W1_AA = \{ flag: true,/);
  const cards = [[LINK('https://www.facebook.com/login'), { type: 'something_new', x: 1 }, { type: 'attach_request', purpose: 'invoice_logo', kind: 'picture', note: 'x' }], [{ type: 'attach_request', kind: 'video' }, { type: 'choices', question: 'Which?', options: [{ label: 'A' }] }], [{ type: 'other' }], []];
  const { page } = await open({ door: (b, n) => ({ json: REPLY({ cards: cards[n - 1] }) }) });
  await say(page, 'one'); await waitWraps(page, 2); assert.deepEqual((await lastAssist(page)).cards, ['link_button']); assert.equal((await lines(page)).length, 1); assert.equal(await page.locator('[data-w1aa="file"]').count(), 0);
  await say(page, 'two'); await waitWraps(page, 4); assert.deepEqual((await lastAssist(page)).cards.sort(), ['attach_request', 'choices']); assert.equal((await lines(page)).length, 1);
  await page.evaluate(() => { currentLang = 'ar'; }); await say(page, 'three'); await waitWraps(page, 6); const l = await lines(page); assert.equal(l.length, 2); assert.match(l[1], /[\u0600-\u06ff]/);
  await say(page, 'four'); await waitWraps(page, 8); assert.equal((await lines(page)).length, 2); assert.equal(await page.evaluate(() => Object.keys(W1_ACL_WORDS).sort().join()), 'ar,en,es,fr,tr'); await page.close();
});

test('a picture with any name is accepted by the upload page (same rule as there); a file that is ready while the assistant still answers goes after that answer', { skip }, async () => {
  const rule = /^[A-Za-z0-9._ -]{1,80}\.(jpg|jpeg|png)$/i;
  const ctl = { ads: () => ({ json: { ok: true, media: { id: 'media-7', kind: 'image', state: 'ready' } } }), door: (b, n) => ({ json: n === 1 ? REPLY({ cards: [{ type: 'attach_request', kind: 'picture' }, { type: 'attach_request', kind: 'picture' }, { type: 'attach_request', kind: 'picture' }] }) : REPLY({ reply: 'ok' }) }) };
  const { page, door, adsCalls } = await open(ctl); await say(page, 'ad'); await waitWraps(page, 2); const f = page.locator('[data-w1aa="file"]');
  await f.nth(0).setInputFiles({ name: 'WhatsApp Image 2026-12-28 at 10.05.12 (1).jpeg', mimeType: 'image/jpeg', buffer: Buffer.from('x') }); await waitWraps(page, 4);
  await f.nth(1).setInputFiles({ name: '\u0635\u0648\u0631\u0629.png', mimeType: 'image/png', buffer: Buffer.from('x') }); await waitWraps(page, 6);
  assert.deepEqual(adsCalls.map((c) => rule.test(c.fileName)), [true, true]); assert.match(adsCalls[0].fileName, /^WhatsApp Image .*\.jpg$/); assert.match(adsCalls[1].fileName, /\.png$/);
  await page.evaluate(() => { W1_AT.busy = true; }); await f.nth(2).setInputFiles({ name: 'a'.repeat(200) + '.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('x') }); await page.waitForTimeout(700); assert.equal(adsCalls.length, 3); assert.ok(rule.test(adsCalls[2].fileName)); assert.equal(door.length, 3);
  await page.evaluate(() => { W1_AT.busy = false; }); await waitWraps(page, 8); assert.equal(door.length, 4); assert.equal(door[3].mediaId, 'media-7'); await page.close();
});

test('a video goes to the own storage first, then its address to the ads upload; the app waits until Facebook has prepared it, then the assistant gets the id', { skip }, async () => {
  const { page, door, adsCalls, files } = await open({ ads: (b) => ({ json: { ok: true, media: { id: '123456', kind: 'video', state: b.action === 'media_status' ? 'ready' : 'processing' } } }), door: (b, n) => ({ json: n === 1 ? REPLY({ cards: [{ type: 'attach_request', kind: 'picture_or_video' }] }) : REPLY({ reply: 'ok' }) }) });
  await page.evaluate(() => { W1_CC_DOOR.media.pollMs = 50; }); await say(page, 'ad'); await waitWraps(page, 2); await page.setInputFiles('[data-w1aa="file"]', { name: 'clip.mp4', mimeType: 'video/mp4', buffer: Buffer.from('x') }); await waitWraps(page, 4);
  assert.equal(files[0].action, 'signUpload'); assert.equal(files[1], 'PUT'); assert.deepEqual(adsCalls.map((c) => c.action), ['upload_media', 'media_status']); assert.equal(adsCalls[0].kind, 'video'); assert.equal(adsCalls[0].fileUrl, 'https://files.test/v.mp4'); assert.equal(adsCalls[1].mediaId, '123456');
  assert.equal(door[1].mediaId, '123456'); assert.equal(door[1].mediaKind, 'video'); await page.close();
});

test('the chat is changed while the file is uploaded, or while the assistant still answers: nothing goes into the other chat and it is said', { skip }, async () => {
  for (const when of ['upload', 'answer']) {
    let go; const hold = new Promise((r) => { go = r; });
    const { page, door, adsCalls } = await open({ ads: async () => { if (when === 'upload') await hold; return { json: { ok: true, media: { id: 'media-7', kind: 'image', state: 'ready' } } }; }, door: () => ({ json: REPLY({ cards: [{ type: 'attach_request', kind: 'picture' }] }) }) });
    await say(page, 'ad'); await waitWraps(page, 2); if (when === 'answer') await page.evaluate(() => { W1_AT.busy = true; });
    await page.setInputFiles('[data-w1aa="file"]', { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('x') }); if (when === 'answer') await page.getByText('after the answer').waitFor(); else await page.waitForTimeout(300);
    await page.evaluate(() => { activeConversationId = 'other'; document.getElementById('bc-messages').innerHTML = ''; }); go(); await page.getByText('the chat was changed or opened again').waitFor();
    await page.evaluate(() => { W1_AT.busy = false; }); await page.waitForTimeout(400); assert.equal(adsCalls.length, 1); assert.equal(door.length, 1); assert.equal(await page.evaluate(() => W1_AT.extra), null); await page.close();
  }
});
