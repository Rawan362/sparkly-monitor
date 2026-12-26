// Run with:  node --test tests/agent-chat.test.mjs
// Agent chat (the Talk to your AI screen), behind a switch that is OFF until the Seller Agent door is live. The door, the older chat door and Supabase are
// faked by the test (the card shapes follow docs/agent-chat-door-contract.md, a draft): nothing leaves the test; the token is a made-up word; no real data.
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

test('this file and the new blocks are ASCII; no innerHTML, storage or direct table write; the switch is ON for all sellers; only turn, apply, cancel and undo are asked; no voice', () => {
  assert.equal([...fs.readFileSync(fileURLToPath(import.meta.url), 'utf8')].filter((c) => c.charCodeAt(0) > 127).length, 0);
  for (const k of ['js', 'css']) {
    const a = html.indexOf('w1-agent-chat:' + k + ':start'); const b = html.indexOf('w1-agent-chat:' + k + ':end');
    assert.ok(a > 0 && b > a, k); const block = html.slice(a, b); assert.ok(!/[^\x00-\x7f]/.test(block), k + ' ASCII');
    if (k === 'js') {
      assert.ok(!/innerHTML|localStorage|sessionStorage|console\.|\/rest\/v1\/|SUPABASE_ANON_KEY|seller_id|SELLER_CHAT_ID/.test(block));
      assert.match(block, /const W1_AT = \{ flag: true,/);
      assert.deepEqual([...new Set((block.match(/w1AtCall\('[a-z]+'/g) || []))].sort(), ["w1AtCall('apply'", "w1AtCall('cancel'", "w1AtCall('turn'", "w1AtCall('undo'"]);
      assert.ok(!/transcribe|getUserMedia|MediaRecorder/.test(block), 'no voice');
      assert.ok(html.includes("const SELLER_AGENT_URL = 'https://sparklly.site/webhook/seller-agent';"));
    }
  }
  assert.ok(Number((fs.readFileSync(path.join(root, 'sw.js'), 'utf8').match(/sparkly-shell-v(\d+)'/) || [])[1]) >= 345);
});

test('the older chat code is byte for byte what it was: its turn, its send, its typing indicator and its input row', () => {
  const TOKEN_LINE = '    try { const authToken = await getValidAuthToken(); if (authToken) payload.token = authToken; } catch (e) { /* the older door ignores the token; send without it */ }\n';
  const i0 = html.indexOf('async function sendBusinessChatTurn('); const j0 = html.indexOf('window.openDebtsPanel = async function() {', i0) + 'window.openDebtsPanel = async function() {'.length;
  const turn = html.slice(i0, j0); assert.equal(turn.split(TOKEN_LINE).length, 2, 'exactly one token line');
  assert.equal(crypto.createHash('sha256').update(turn.replace(TOKEN_LINE, '')).digest('hex').slice(0, 16), '9607a1aba9ac7f0c', 'the older turn is unchanged except for the one token line');
  assert.equal(sha('function showBcTyping() {', 'function hideBcTyping() {'), '821ca28ee6ca8425');
  assert.equal(sha('window.sendBusinessChatMessage = async function() {', 'async function sendBusinessChatTurn('), '76b11f5cb0dfad28');
  const i1 = html.indexOf('<div id="bc-input-row">'); const EXAMPLE = 'raise the price of X to 12...'; const END = '<button id="bc-send-btn" onclick="sendBusinessChatMessage()">Send</button>'; const row = html.slice(i1, html.indexOf(END, i1) + END.length); assert.equal(row.split(EXAMPLE).length, 2, 'one example text, with no currency sign');
  assert.equal(crypto.createHash('sha256').update(row.replace(EXAMPLE, () => 'raise the price of X to $12...')).digest('hex').slice(0, 16), '49c2b9baa99074bf', 'the input row is unchanged except for the currency sign in its example');
});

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
  ctl = Object.assign({ flag: true, door: () => ({ json: REPLY() }), delay: 0 }, ctl || {});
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
        W1_AT.flag = !!fl; w1AtApply(); showBcEmptyState(false);
      }, [theme || '', ctl.flag]);
      break;
    } catch (e) { if (attempt === 5) throw e; await page.waitForTimeout(500); }
  }
  return { page, door, old, ctl };
}
const say = async (page, text) => { await page.fill('#bc-input', text); await page.evaluate(() => { sendBusinessChatMessage(); }); };
const waitWraps = (page, n) => page.waitForFunction((k) => document.querySelectorAll('#bc-messages .msg-wrap').length >= k && !document.getElementById('bc-typing-indicator'), n);
const lastAssist = (page) => page.evaluate(() => { const w = [...document.querySelectorAll('#bc-messages .msg-wrap.assistant')].pop(); return w ? { text: w.querySelector('.ob-msg').textContent, cards: [...w.querySelectorAll('.w1at-card')].map((c) => c.getAttribute('data-card')) } : null; });
const tapBtn = (page, kind) => page.evaluate((k) => document.querySelector('[data-w1at="' + k + '"]').click(), kind);

test('switch OFF (as shipped): the chat goes to the older chat door exactly as before, the seller-agent door is never asked, no new look', { skip }, async () => {
  const { page, door, old } = await open({ flag: false });
  await say(page, 'hello'); await waitWraps(page, 2);
  assert.equal(old.length, 1); assert.equal(old[0].userText, 'hello'); assert.deepEqual(door, []);
  assert.equal(await page.evaluate(() => document.body.classList.contains('w1-at')), false);
  assert.equal(await page.$('.w1at-cards'), null);
  assert.equal((await lastAssist(page)).text, 'older reply');
  await page.close();
});

test('switch ON: a turn sends only the token, action, text and the day offset; a typing indicator with dots shows while it waits; the reply bubble appears; the next turn keeps the conversation id', { skip }, async () => {
  const { page, door, old } = await open({ delay: 400, door: (b, n) => ({ json: REPLY({ conversationId: null, tempId: 'tmp-1', reply: 'Reply ' + n }) }) });
  await say(page, 'raise the price of X');
  await page.waitForSelector('#bc-typing-indicator .w1at-dots i');
  assert.equal(await page.$$eval('#bc-typing-indicator .w1at-dots i', (d) => d.length), 3);
  assert.equal(await page.evaluate(() => document.getElementById('bc-send-btn').disabled), true);
  await waitWraps(page, 2);
  assert.equal(door.length, 1); assert.deepEqual(Object.keys(door[0]).sort(), ['action', 'text', 'token', 'utcOffsetMinutes']);
  assert.equal(door[0].token, T); assert.equal(door[0].action, 'turn'); assert.equal(door[0].text, 'raise the price of X'); assert.ok(Number.isInteger(door[0].utcOffsetMinutes) && door[0].utcOffsetMinutes >= -720 && door[0].utcOffsetMinutes <= 840);
  assert.equal((await lastAssist(page)).text, 'Reply 1'); assert.deepEqual(old, []);
  assert.equal(await page.evaluate(() => document.body.classList.contains('w1-at')), true);
  assert.equal(await page.evaluate(() => document.getElementById('bc-send-btn').disabled), false);
  await say(page, 'and Y'); await waitWraps(page, 4);
  assert.equal(door[1].tempId, 'tmp-1'); assert.equal('conversationId' in door[1], false);
  await page.close();
});

test('the older door request also carries the login token, and still works when there is no token', { skip }, async () => {
  const { page, door, old } = await open({ flag: false });
  await say(page, 'hello'); await waitWraps(page, 2);
  assert.deepEqual(door, []); assert.equal(old.length, 1); assert.equal(old[0].token, T);
  await page.evaluate(() => { window.getValidAuthToken = async () => { throw new Error('x'); }; });
  await say(page, 'again'); await waitWraps(page, 4);
  assert.equal(old.length, 2); assert.equal('token' in old[1], false); assert.equal(old[1].userText, 'again');
  await page.close();
});

test('an attachment still goes the older way', { skip }, async () => {
  const { page, door, old } = await open();
  await page.evaluate(async () => { await sendBusinessChatTurn('with photo', { dataUrl: 'data:image/png;base64,AAAA', mimeType: 'image/png', kind: 'image', fileName: 'a.png' }, null, ''); });
  assert.deepEqual(door, []); assert.equal(old.length, 1);
  await page.close();
});

test('a result card: what changed, an Undo button once; Undo sends the undo id, says Undone and the other screens reload now; the card names no secret', { skip }, async () => {
  const card = { type: 'result', summary: 'Price of Shoes changed', changes: [{ label: 'Shoes price', before: '10', after: '12' }], undoId: 'u-1' };
  const { page, door } = await open({ door: (b) => (b.action === 'undo' ? { json: REPLY({ reply: 'Undone', cards: [] }) } : { json: REPLY({ cards: [card] }) }) });
  await say(page, 'raise the price'); await waitWraps(page, 2);
  assert.deepEqual((await lastAssist(page)).cards, ['result']);
  const t = await page.$eval('.w1at-result', (e) => e.textContent); assert.match(t, /Price of Shoes changed/); assert.match(t, /Shoes price/); assert.match(t, /10 \u2192 12/);
  assert.deepEqual(await page.evaluate(() => window.__r.slice().sort()), ['checkInboxDot', 'loadBizSettings', 'loadConversations', 'loadInboxList', 'loadOrders', 'loadOrdersBox', 'loadProducts'], 'the other screens reload at once');
  await page.evaluate(() => { const b = document.querySelector('[data-w1at="undo"]'); b.click(); b.click(); });
  await page.waitForFunction(() => /Undone/.test(document.querySelector('.w1at-result .w1at-msg').textContent));
  assert.deepEqual(door.filter((b) => b.action === 'undo'), [{ token: T, action: 'undo', undoId: 'u-1' }]);
  assert.equal(await page.$eval('[data-w1at="undo"]', (b) => b.style.display), 'none');
  await page.close();
});

test('Undo that cannot run says why in plain words and keeps nothing hidden', { skip }, async () => {
  const card = { type: 'result', summary: 'Changed', changes: [], undoId: 'u-2' };
  const { page } = await open({ door: (b) => (b.action === 'undo' ? { json: { ok: false, error: 'changed', message: 'The data moved since this change, so nothing was put back.' } } : { json: REPLY({ cards: [card] }) }) });
  await say(page, 'x'); await waitWraps(page, 2); await tapBtn(page, 'undo');
  await page.waitForFunction(() => /nothing was put back/.test(document.querySelector('.w1at-result .w1at-msg').textContent));
  assert.equal(await page.$eval('.w1at-result .w1at-msg', (e) => e.className), 'w1at-msg bad');
  await page.close();
});

const CONFIRM = { type: 'confirm', proposalId: 'p-1', summary: 'Delete these products', count: 14, exactText: 'Delete 14 products named "Old stock".', changes: [{ label: 'Products', before: '40', after: '26' }], expiresAt: '2030-01-01T00:00:00Z', irreversible: true };
test('a confirm card: ONE box with the exact count and text; nothing is applied before Confirm; Cancel sends cancel and nothing else; Confirm sends apply once and shows the result', { skip }, async () => {
  const { page, door } = await open({ door: (b) => (b.action === 'apply' ? { json: REPLY({ reply: 'Done.', cards: [{ type: 'result', summary: '14 products deleted', changes: [], undoId: 'u-9' }] }) } : { json: REPLY({ cards: [CONFIRM] }) }) });
  await say(page, 'delete old stock'); await waitWraps(page, 2);
  assert.equal(await page.$$eval('.w1at-confirm', (e) => e.length), 1);
  const t = await page.$eval('.w1at-confirm', (e) => e.textContent); assert.match(t, /Exactly 14/); assert.match(t, /Delete 14 products named "Old stock"\./); assert.match(t, /cannot be undone/);
  assert.deepEqual(door.map((b) => b.action), ['turn'], 'nothing applied');
  assert.deepEqual(await page.evaluate(() => window.__r), [], 'no screen reloads for a proposal');
  await tapBtn(page, 'cancel');
  await page.waitForFunction(() => /Cancelled\. Nothing was changed\./.test(document.querySelector('.w1at-confirm .w1at-msg').textContent));
  assert.deepEqual(door.map((b) => b.action), ['turn', 'cancel']); assert.equal(door[1].proposalId, 'p-1');
  await say(page, 'again'); await waitWraps(page, 4);
  await page.evaluate(() => { const b = [...document.querySelectorAll('.w1at-confirm [data-w1at="confirm"]')].pop(); b.click(); b.click(); });
  await page.waitForFunction(() => document.querySelectorAll('.w1at-result').length === 1);
  assert.equal(door.filter((b) => b.action === 'apply').length, 1, 'one apply'); assert.deepEqual(door.find((b) => b.action === 'apply'), { token: T, action: 'apply', proposalId: 'p-1' });
  assert.ok((await page.evaluate(() => window.__r)).includes('loadProducts'), 'screens reload after the change ran');
  await page.close();
});

test('a confirm that expired or whose data changed says so in plain words and nothing runs', { skip }, async () => {
  for (const [code, re] of [['expired', /expired/], ['changed', /changed since/]]) {
    const { page } = await open({ door: (b) => (b.action === 'apply' ? { json: { ok: false, error: code, message: '' } } : { json: REPLY({ cards: [CONFIRM] }) }) });
    await say(page, 'x'); await waitWraps(page, 2); await tapBtn(page, 'confirm');
    await page.waitForFunction(() => /\S/.test(document.querySelector('.w1at-confirm .w1at-msg').textContent) && !/Working/.test(document.querySelector('.w1at-confirm .w1at-msg').textContent));
    assert.match(await page.$eval('.w1at-confirm .w1at-msg', (e) => e.textContent), re, code);
    assert.deepEqual(await page.evaluate(() => window.__r), [], code + ': no reload');
    await page.close();
  }
});

test('customer card: name, masked number, stage and the rest; a tap opens that customer\'s chat; without a key it is not tappable; numbers, list and use-screen cards draw', { skip }, async () => {
  const cust = { type: 'customer', name: 'Sara', phoneMasked: '9647*****12', stage: 'Negotiating', wants: 'Red shoes', looked: 'Shoes', offered: 'Free delivery', orders: { count: 2, total: 80, currency: 'USD' }, debt: { total: 15, currency: 'USD' }, next: 'Send the price', summary: 's', chatKey: '9647000000012', lastActivity: 'Today' };
  const numbers = { type: 'numbers', title: 'Orders this week', range: { from: '2030-01-01', to: '2030-01-07' }, rows: [{ label: 'Orders', value: 12 }, { label: 'Sales', value: 340, unit: 'USD' }], note: 'Cancelled orders are not counted.' };
  const list = { type: 'list', title: 'Out of stock', items: [{ label: 'Shoes', detail: '0' }, { label: 'Bag' }], more: 3 };
  const screen = { type: 'use_screen', message: 'Add your key in the secure screen.', screen: 'engine' };
  const { page } = await open({ door: () => ({ json: REPLY({ cards: [cust, { type: 'customer', name: 'Noor', phoneMasked: '9647*****55', stage: 'New' }, numbers, list, screen] }) }) });
  await page.evaluate(() => { window.openEnginePanel = () => { window.__eng = 1; }; });
  await say(page, 'who is Sara'); await waitWraps(page, 2);
  assert.deepEqual((await lastAssist(page)).cards, ['customer', 'customer', 'numbers', 'list', 'use_screen']);
  const c0 = await page.$eval('.w1at-customer', (e) => e.textContent); for (const w of ['Sara', '9647*****12', 'Negotiating', 'Red shoes', 'Free delivery', 'Owes: 15 USD', 'Send the price']) assert.ok(c0.includes(w), w);
  assert.doesNotMatch(await page.evaluate(() => document.getElementById('bc-messages').textContent), /9647000000012/, 'the full number is never drawn');
  await page.evaluate(() => document.querySelectorAll('.w1at-customer')[0].click());
  assert.deepEqual(await page.evaluate(() => window.__chat), ['goToChats', '9647000000012']);
  assert.equal(await page.$$eval('.w1at-customer', (c) => c.map((x) => x.getAttribute('role'))).then((a) => a.join('|')), 'button|', 'no key, no tap');
  assert.match(await page.$eval('.w1at-numbers', (e) => e.textContent), /Orders this week[\s\S]*Orders12[\s\S]*Sales340 USD[\s\S]*Cancelled orders/);
  assert.match(await page.$eval('.w1at-list', (e) => e.textContent), /Out of stock[\s\S]*Shoes0[\s\S]*Bag[\s\S]*and more \(3\)/);
  await tapBtn(page, 'screen'); assert.equal(await page.evaluate(() => window.__eng), 1);
  await page.close();
});

const FAILS = [
  ['not logged in', () => ({ json: { ok: false, error: 'not_logged_in', message: '' } }), /sign out and sign in again/],
  ['no key (the door says where)', () => ({ json: { ok: false, error: 'no_key', message: 'Add your AI key in the Engine screen first.' } }), /Add your AI key in the Engine screen first\./],
  ['key rejected', () => ({ json: { ok: false, error: 'key_rejected', message: '' } }), /key was not accepted/],
  ['no credit', () => ({ json: { ok: false, error: 'no_credit', message: '' } }), /no credit left/],
  ['busy (429)', () => ({ status: 429, json: { ok: false } }), /busy/],
  ['connection lost', () => 'abort', /Could not reach the assistant\. Nothing was changed\./],
  ['unreadable', () => ({ raw: 'not json' }), /answered in a way we could not read/],
  ['an odd code with the door\'s words', () => ({ json: { ok: false, error: 'weird', message: 'The product list is locked right now.' } }), /The product list is locked right now\./],
  ['an odd code without words', () => ({ json: { ok: false, error: 'weird' } }), /could not answer\. Nothing was changed/]
];
test('every failure shows its own plain reason as an assistant message, never a generic one, and nothing reloads', { skip }, async () => {
  for (const [name, door, re] of FAILS) {
    const { page, old } = await open({ door });
    await say(page, 'x'); await waitWraps(page, 2);
    const a = await lastAssist(page); assert.match(a.text, re, name); assert.doesNotMatch(a.text, /Something went wrong/, name);
    assert.deepEqual(old, [], name + ': a refusal is not retried the older way'); assert.deepEqual(await page.evaluate(() => window.__r), [], name);
    await page.close();
  }
});

test('a temporary chat that expired says so plainly and the next message starts a new one', { skip }, async () => {
  const { page, door } = await open({ door: (b, n) => (n === 1 ? { json: REPLY({ conversationId: null, tempId: 'tmp-1' }) } : n === 2 ? { json: { ok: false, code: 'expired', message: 'x' } } : { json: REPLY({ conversationId: null, tempId: 'tmp-2' }) }) });
  await say(page, 'one'); await waitWraps(page, 2);
  await say(page, 'two'); await waitWraps(page, 4);
  assert.equal(door[1].tempId, 'tmp-1');
  assert.match((await lastAssist(page)).text, /expired.*send your message again/i);
  await say(page, 'three'); await waitWraps(page, 6);
  assert.equal('tempId' in door[2], false);
  await page.close();
});

test('door off (503, then not_ready): the older chat answers instead, with one small note', { skip }, async () => {
  for (const door of [() => ({ status: 503, json: { ok: false } }), () => ({ json: { ok: false, error: 'not_ready', message: 'x' } })]) {
    const { page, old } = await open({ door });
    await say(page, 'hi'); await waitWraps(page, 2);
    assert.equal(old.length, 1); assert.equal((await lastAssist(page)).text, 'older reply');
    assert.equal(await page.$$eval('.w1at-note', (n) => n.length), 1); assert.match(await page.$eval('.w1at-note', (n) => n.textContent), /not available yet\. Using the standard chat\./);
    await page.close();
  }
});

for (const theme of ['light', 'dark']) for (const size of [{ width: 360, height: 800 }, { width: 1280, height: 800 }]) {
  test('layout (' + theme + ', ' + size.width + 'px): bubbles and every card fit the screen, no sideways scroll, buttons are 44 px', { skip }, async () => {
    const cards = [{ type: 'result', summary: 'A long summary that has to wrap on a narrow screen without spilling over', changes: [{ label: 'Shoes price', before: '10', after: '12' }], undoId: 'u' }, CONFIRM,
      { type: 'customer', name: 'Sara', phoneMasked: '9647*****12', stage: 'Negotiating', next: 'Send the price', chatKey: '1' }, { type: 'numbers', title: 'Week', rows: [{ label: 'Orders', value: 12 }] }, { type: 'list', title: 'Out', items: [{ label: 'Shoes', detail: '0' }] }, { type: 'use_screen', message: 'Open the secure screen.', screen: 'engine' }];
    const { page } = await open({ door: () => ({ json: REPLY({ reply: 'Here is what I found. '.repeat(8), cards }) }) }, size, theme);
    await say(page, 'show me'); await waitWraps(page, 2);
    const r = await page.evaluate(() => {
      const vw = document.documentElement.clientWidth; const box = document.getElementById('bc-messages');
      const out = [...document.querySelectorAll('#bc-messages .w1at-card, #bc-messages .ob-msg')].map((e) => { const b = e.getBoundingClientRect(); return { r: b.right, l: b.left }; });
      const small = [...document.querySelectorAll('.w1at-btns button')].filter((b) => b.getBoundingClientRect().height < 43.5).length;
      return { vw, sx: document.documentElement.scrollWidth > vw + 1, sxBox: box.scrollWidth > box.clientWidth + 1, out, small };
    });
    assert.equal(r.sx, false, JSON.stringify(r)); assert.equal(r.sxBox, false, await page.evaluate(() => { const box = document.getElementById('bc-messages'); return box.scrollWidth + ' > ' + box.clientWidth + ' ' + [...box.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > box.getBoundingClientRect().right + 1).slice(0, 3).map((e) => e.className + ':' + Math.round(e.getBoundingClientRect().right)).join(','); })); assert.equal(r.small, 0);
    for (const o of r.out) assert.ok(o.l >= -0.5 && o.r <= r.vw + 0.5, JSON.stringify(o));
    await page.close();
  });
}

test('the reply is shown as clean plain text: bold, italic, headings, code marks and list marks are removed, lines kept, and an HTML tag stays as text', { skip }, async () => {
  const raw = '# Title\n\nI **raised** the price of __Item A__ and *kept* the rest.\n\n- first line\n* second line\n+ third `code` line\n\n```\nblock\n```\n<b>not bold</b> <img src=x onerror=alert(1)> 2 * 3 * 4';
  const { page } = await open({ door: () => ({ json: REPLY({ reply: raw }) }) });
  await say(page, 'go'); await waitWraps(page, 2);
  const t = (await lastAssist(page)).text;
  assert.ok(!/\*\*|__|```|`/.test(t), 'no markdown marks left: ' + JSON.stringify(t));
  assert.match(t, /^Title\n\nI raised the price of Item A and kept the rest\./);
  assert.match(t, /\u2022 first line\n\u2022 second line\n\u2022 third code line/);
  assert.ok(t.includes('<b>not bold</b> <img src=x onerror=alert(1)>'), 'tags are shown as text');
  assert.ok(t.includes('2 * 3 * 4'), 'a lone times sign is kept');
  assert.equal(await page.evaluate(() => document.querySelectorAll('#bc-messages b, #bc-messages img').length), 0);
  await page.close();
});
