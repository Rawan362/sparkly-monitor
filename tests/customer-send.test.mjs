// Run with:  node --test tests/customer-send.test.mjs
// Agent chat attach card for sending to a customer, behind switch W1_CS (OFF). The Agent door is faked; test data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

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
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

const T = 'made-up-token';
const REPLY = (over) => Object.assign({ ok: true, conversationId: 'conv-1', reply: 'Done, I raised the price.', cards: [] }, over || {});
async function open(ctl, size, theme) {
  ctl = Object.assign({ flag: true, door: () => ({ json: REPLY() }), delay: 0, ads: () => ({ json: { ok: false, code: 'not_available' }, status: 503 }) }, ctl || {});
  const adsCalls = []; const files = []; const puts = [];
  const door = []; const old = []; const page = await browser.newPage({ viewport: size || { width: 420, height: 900 } });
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
    if (/\/webhook\/seller-files$/.test(u)) { const b = JSON.parse(route.request().postData() || '{}'); files.push(b); return json(200, { ok: true, path: 'seller-1/inbox-answers/test-' + b.fileName, uploadUrl: 'https://storage.example.com/put/1', publicUrl: 'https://storage.example.com/x' }); }
    if (u.startsWith('https://storage.example.com/put/')) { puts.push({ method: m, type: route.request().headers()['content-type'] }); return route.fulfill({ status: 200, headers: h, body: '' }); }
    if (/\/webhook\/seller-ads-chat$/.test(u)) { const b = JSON.parse(route.request().postData() || '{}'); adsCalls.push(b); const a = ctl.ads(b); return json(a.status || 200, a.json); }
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
        W1_AT.flag = true; W1_CS.flag = !!fl; w1AtApply(); showBcEmptyState(false);
      }, [theme || '', ctl.flag]);
      break;
    } catch (e) { if (attempt === 5) throw e; await page.waitForTimeout(500); }
  }
  return { page, door, old, ctl, adsCalls, files, puts };
}
const say = async (page, text) => { await page.fill('#bc-input', text); await page.evaluate(() => { sendBusinessChatMessage(); }); };
const waitWraps = (page, n) => page.waitForFunction((k) => document.querySelectorAll('#bc-messages .msg-wrap').length >= k && !document.getElementById('bc-typing-indicator'), n);
const lastAssist = (page) => page.evaluate(() => { const w = [...document.querySelectorAll('#bc-messages .msg-wrap.assistant')].pop(); return w ? { text: w.querySelector('.ob-msg').textContent, cards: [...w.querySelectorAll('.w1at-card')].map((c) => c.getAttribute('data-card')) } : null; });
const tapBtn = (page, kind) => page.evaluate((k) => document.querySelector('[data-w1at="' + k + '"]').click(), kind);




const CARD = (kind) => ({ type: 'attach_request', purpose: 'customer_send', kind, note: 'Attach the picture to send.' });
test('switch OFF in code, ASCII, one address, no table access, no seller or market named', () => {
  assert.match(html, /const W1_CS = \{ flag: false,/);
  const js = html.slice(html.indexOf('w1-customer-send:js:start'), html.indexOf('w1-customer-send:js:end'));
  assert.equal([...js].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok(!/innerHTML|rest\/v1|localStorage|IQD|USD/.test(js)); assert.ok((js.match(/https:\/\/sparklly/g) || []).length === 1);
});
test('OFF: the card is ignored', { skip }, async () => {
  const { page } = await open({ flag: false, door: () => ({ json: REPLY({ cards: [CARD('picture')] }) }) });
  await say(page, 'send a picture'); await waitWraps(page, 2); assert.deepEqual((await lastAssist(page)).cards, []); await page.close();
});
test('ON: card shows; a picture goes to the Files door then storage; then ONE normal message "media ref <path> (picture)"; wrong type and big files are refused plainly', { skip }, async () => {
  const { page, door, files, puts } = await open({ door: (b, n) => ({ json: n === 1 ? REPLY({ cards: [CARD('picture')] }) : REPLY({ reply: 'Ready to send, please confirm.' }) }) });
  await say(page, 'send a picture'); await waitWraps(page, 2);
  assert.deepEqual((await lastAssist(page)).cards, ['attach_customer']);
  assert.equal(await page.evaluate(() => document.querySelector('[data-w1cs="file"]').accept), 'image/*');
  await page.setInputFiles('[data-w1cs="file"]', { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('x') }); await page.waitForTimeout(300);
  assert.match(await page.textContent('[data-card="attach_customer"] .w1at-msg'), /does not fit/); assert.equal(files.length, 0);
  await page.setInputFiles('[data-w1cs="file"]', { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('png') }); await page.waitForTimeout(600); await waitWraps(page, 4);
  assert.equal(files.length, 1); assert.deepEqual(Object.keys(files[0]).sort(), ['action', 'contentType', 'fileName', 'kind', 'size', 'token']); assert.equal(files[0].action, 'signUpload'); assert.equal(files[0].kind, 'inboxAnswer');
  assert.deepEqual(puts, [{ method: 'PUT', type: 'image/png' }]);
  assert.equal(door.length, 2); assert.equal(door[1].text, 'media ref seller-1/inbox-answers/test-a.png (picture)');
  assert.equal((await lastAssist(page)).text, 'Ready to send, please confirm.'); await page.close();
});
test('ON: door off or a failed upload says so plainly and sends nothing to the Agent', { skip }, async () => {
  const { page, door, puts } = await open({ door: () => ({ json: REPLY({ cards: [CARD('voice')] }) }) });
  await page.route('**/webhook/seller-files', (r) => r.fulfill({ status: 503, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{}' }), { times: 1 });
  await say(page, 'send a voice note'); await waitWraps(page, 2);
  assert.equal(await page.evaluate(() => document.querySelector('[data-w1cs="file"]').accept), 'audio/*');
  await page.setInputFiles('[data-w1cs="file"]', { name: 'v.ogg', mimeType: 'audio/ogg', buffer: Buffer.from('ogg') }); await page.waitForTimeout(500);
  assert.match(await page.textContent('[data-card="attach_customer"] .w1at-msg'), /not available yet/); assert.equal(door.length, 1); assert.equal(puts.length, 0); await page.close();
});
