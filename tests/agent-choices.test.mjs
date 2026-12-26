// Run with:  node --test tests/agent-choices.test.mjs
// Agent chat choice buttons, behind switch W1_CHO (OFF). The Agent door is faked; test data only.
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
  const adsCalls = [];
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
        W1_AT.flag = true; W1_CHO.flag = !!fl; w1AtApply(); showBcEmptyState(false);
      }, [theme || '', ctl.flag]);
      break;
    } catch (e) { if (attempt === 5) throw e; await page.waitForTimeout(500); }
  }
  return { page, door, old, ctl, adsCalls };
}
const say = async (page, text) => { await page.fill('#bc-input', text); await page.evaluate(() => { sendBusinessChatMessage(); }); };
const waitWraps = (page, n) => page.waitForFunction((k) => document.querySelectorAll('#bc-messages .msg-wrap').length >= k && !document.getElementById('bc-typing-indicator'), n);
const lastAssist = (page) => page.evaluate(() => { const w = [...document.querySelectorAll('#bc-messages .msg-wrap.assistant')].pop(); return w ? { text: w.querySelector('.ob-msg').textContent, cards: [...w.querySelectorAll('.w1at-card')].map((c) => c.getAttribute('data-card')) } : null; });
const tapBtn = (page, kind) => page.evaluate((k) => document.querySelector('[data-w1at="' + k + '"]').click(), kind);



const CH = (over) => Object.assign({ type: 'choices', question: 'Which product is this ad for?', options: [{ label: 'Test product A' }, { label: 'Test product B', value: 'product B (id 2)' }, { label: 'The whole business' }] }, over || {});

test('switch ON for all sellers, ASCII, no network of its own, no HTML', () => {
  assert.match(html, /const W1_CHO = \{ flag: true \}/);
  const js = html.slice(html.indexOf('w1-agent-choices:js:start'), html.indexOf('w1-agent-choices:js:end'));
  assert.equal([...js].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok(!/innerHTML|fetch\(|XMLHttpRequest|localStorage|rest\/v1/.test(js));
});

test('switch OFF: a choices card is ignored (nothing drawn)', { skip }, async () => {
  const { page } = await open({ flag: false, door: () => ({ json: REPLY({ cards: [CH()] }) }) });
  await say(page, 'make an ad'); await waitWraps(page, 2); assert.deepEqual((await lastAssist(page)).cards, []); await page.close();
});

test('ON: the question and the real options show as tap buttons; a tap sends ONE normal message (the value, or the label) and then the buttons are locked', { skip }, async () => {
  const { page, door } = await open({ door: (b, n) => ({ json: n === 1 ? REPLY({ cards: [CH()] }) : REPLY({ reply: 'Thanks, using product B.' }) }) });
  await say(page, 'make an ad'); await waitWraps(page, 2);
  assert.deepEqual((await lastAssist(page)).cards, ['choices']);
  assert.match(await page.evaluate(() => document.querySelector('[data-card="choices"]').textContent), /Which product is this ad for\?/);
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('[data-w1cho="choice"]')].map((b) => b.textContent)), ['Test product A', 'Test product B', 'The whole business']);
  assert.ok(await page.evaluate(() => [...document.querySelectorAll('[data-w1cho="choice"]')].every((b) => b.getBoundingClientRect().height >= 44)));
  await page.evaluate(() => document.querySelectorAll('[data-w1cho="choice"]')[1].click()); await page.waitForTimeout(500); await waitWraps(page, 4);
  assert.equal(door.length, 2); assert.equal(door[1].text, 'product B (id 2)'); assert.deepEqual(Object.keys(door[1]).sort(), ['action', 'conversationId', 'text', 'token', 'utcOffsetMinutes'].filter((k) => k in door[1]).sort());
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('[data-w1cho="choice"]')].every((b) => b.disabled)), true);
  await page.evaluate(() => document.querySelectorAll('[data-w1cho="choice"]')[0].click()); await page.waitForTimeout(300); assert.equal(door.length, 2, 'no second send after the tap');
  assert.equal((await lastAssist(page)).text, 'Thanks, using product B.');
  await page.close();
});

test('ON: odd cards are safe: no options draws nothing; more than 8 options keeps 8; tags and long labels are plain text', { skip }, async () => {
  const many = Array.from({ length: 12 }, (_, i) => ({ label: 'Option ' + i }));
  const { page } = await open({ door: () => ({ json: REPLY({ cards: [CH({ options: [] }), CH({ options: many, question: '<b>Pick</b>' })] }) }) });
  await say(page, 'go'); await waitWraps(page, 2);
  assert.equal(await page.evaluate(() => document.querySelectorAll('[data-card="choices"]').length), 1);
  assert.equal(await page.evaluate(() => document.querySelectorAll('[data-w1cho="choice"]').length), 8);
  assert.equal(await page.evaluate(() => document.querySelectorAll('[data-card="choices"] b').length), 0);
  await page.close();
});
