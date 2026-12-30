// An Inbox card in plain parts, behind switch W1_IP (OFF). Server pages are faked; test data only.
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
test.before(async () => {
  if (!chromium) return;
  server = await new Promise((resolve) => { const s = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; try { res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'text/javascript' }); res.end(fs.readFileSync(path.join(root, f))); } catch (e) { res.writeHead(404); res.end(); } }); s.listen(0, '127.0.0.1', () => resolve(s)); });
  base = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch();
});
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

const CARD = { id: 7, kind: 'rule_alert', status: 'pending', phone_number: '100', created_at: '2026-01-01T00:00:00Z', question: 'NORMAL (soft) rule "Test topic" was broken [SYSTEM NOTE: internal]', meta: { customer_text: 'Test words [ok]', final_text: 'Test answer [ORDER_CONFIRMED]', held: false, breaks: [{ topic: 'Test topic' }] } };
const OLD = { id: 8, kind: 'question', status: 'pending', phone_number: '101', created_at: '2026-01-01T00:00:00Z', question: 'Is it in stock? [SELLER RULES CHECK - obey [one] rule]' };

async function open(on, logOff) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } });
  await page.route('**/*', (route) => {
    const u = route.request().url(); if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    const json = (body) => route.fulfill({ status: 200, headers: h, contentType: 'application/json', body: JSON.stringify(body) });
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (/seller-inbox-read$/.test(u)) { const b = JSON.parse(route.request().postData()); if (b.action === 'aiLog') return json(logOff ? { ok: false, error: 'bad_action' } : { ok: true, entries: [{ id: 1, created_at: '2026-01-01T00:00:00Z', phone_number: '100', topic: 'Test topic', wrong_text: 'Wrong [ORDER_CONFIRMED]', final_text: 'Right' }] }); return json(b.action === 'inboxList' ? { ok: true, questions: [CARD, OLD] } : { ok: true }); }
    return json([]);
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(400);
  await page.evaluate(async (f) => { SELLER_CHAT_ID = 'web_s1'; window.getValidAuthToken = async () => 'test-token'; W1_IP.flag = f; await loadInboxList(); }, on);
  return page;
}
const listText = (p) => p.evaluate(() => [...document.querySelectorAll('.inbox-item-question')].map((e) => e.textContent));
const detail = (p, q) => p.evaluate((c) => { openInboxDetail(c); return document.getElementById('inbox-detail-question').textContent; }, q);

test('switch OFF and ASCII', () => {
  const js = html.slice(html.indexOf('w1-inbox-plain:js:start'), html.indexOf('w1-inbox-plain:js:end'));
  assert.match(js, /const W1_IP = \{ flag: false,/); assert.match(js, /^[\x00-\x7f]*$/);
});
test('OFF: the list and the card are as before', { skip }, async () => {
  const p = await open(false);
  assert.deepEqual(await listText(p), [CARD.question, OLD.question]);
  assert.match(await detail(p, CARD), /SYSTEM NOTE/);
  await p.close();
});
test('ON: the customer\u2019s words, the answer and what to do; no system text', { skip }, async () => {
  const p = await open(true);
  assert.deepEqual(await listText(p), ['Test words [ok]', 'Is it in stock?']);
  const text = await detail(p, CARD);
  for (const part of ['What the customer wrote:\nTest words [ok]', 'What the AI answered:\nTest answer\n', 'Rule: Test topic', 'What you need to do:\nChoose below']) assert.ok(text.includes(part), part + ' / ' + text);
  assert.doesNotMatch(text, /SYSTEM|ORDER_CONFIRMED|was broken/);
  const held = await detail(p, { ...CARD, meta: { ...CARD.meta, held: true } });
  assert.match(held, /held back/); assert.match(held, /Open the chat and answer the customer\./); assert.doesNotMatch(held, /Choose below/);
  const plain = await detail(p, { ...CARD, meta: { ...CARD.meta, held: true, breaks: [] } }); assert.match(plain, /Open the chat and answer the customer\./);
  const whole = await p.evaluate((c) => { openInboxDetail(c); return document.getElementById('inbox-detail').textContent; }, CARD);
  assert.doesNotMatch(whole, /SYSTEM NOTE|ORDER_CONFIRMED/);
  assert.match(await detail(p, { ...CARD, kind: 'chat_needed', status: 'lesson' }), /You solved/);
  const old = await detail(p, OLD);
  assert.match(old, /Is it in stock\?/); assert.doesNotMatch(old, /SELLER RULES|obey/);
  await p.close();
});

test('AI log: hidden while the server does not answer it, else a window with X and Done', { skip }, async () => {
  const off = await open(true, true); await off.waitForTimeout(300); assert.equal(await off.locator('#w1ip-open').count(), 0); await off.close();
  const p = await open(true); await p.waitForFunction(() => !!document.getElementById('w1ip-open'));
  await p.evaluate(() => document.getElementById('w1ip-open').click()); await p.waitForTimeout(400);
  assert.equal(await p.locator('#w1ip-log').count(), 0, 'no window when the Inbox is not on screen');
  await p.evaluate(() => { for (let e = document.getElementById('inbox-list'); e && e !== document.body; e = e.parentElement) e.style.setProperty('display', 'block', 'important'); });
  for (const close of ['w1ip-x', 'w1ip-done']) {
    await p.evaluate(() => document.getElementById('w1ip-open').click()); await p.waitForFunction(() => !!document.getElementById('w1ip-log'));
    const text = await p.evaluate(() => document.getElementById('w1ip-log').textContent);
    assert.ok(text.includes('The AI first wrote:\nWrong') && text.includes('The customer got:\nRight'), text); assert.doesNotMatch(text, /ORDER_CONFIRMED/);
    await p.evaluate((id) => document.getElementById(id).click(), close); assert.equal(await p.locator('#w1ip-log').count(), 0);
  }
  await p.close();
});
