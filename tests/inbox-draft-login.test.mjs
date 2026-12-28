// Run with:  node --test tests/*.test.mjs
// Inbox, rule card: "Writing the message" sends the person's own login, and a refusal is shown as an error, never as a message for the customer.
// The chat page is faked by the test: nothing leaves the test; the token is a made-up word.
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



async function open(answer, login) {
  const calls = []; const alerts = []; const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } }); page.on('dialog', (d) => { alerts.push(d.message()); d.accept(); });
  await page.route('**/*', (route) => {
    const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    const json = (o) => route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: JSON.stringify(o) });
    if (/\/webhook\/web-business-chat$/.test(u)) { calls.push(JSON.parse(route.request().postData())); return json(answer); } return json([]);
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(800);
  await page.evaluate((tk) => { SELLER_CHAT_ID = 'web_s1'; window.getValidAuthToken = async () => { if (tk === 'throw') throw new Error('other shop'); return tk; }; inboxCurrentQuestion = { id: 1, meta: { customer_text: 'Test', wrong_text: 'Test' } }; agentDraftReady = false; document.getElementById('inbox-agent-adjust-text').value = 'Test'; document.getElementById('inbox-agent-send').checked = true; document.getElementById('inbox-agent-draft').value = ''; return agentSaveAdjust(); }, login);
  const draft = await page.evaluate(() => [document.getElementById('inbox-agent-draft').value, agentDraftReady, document.getElementById('inbox-agent-save-btn').disabled]); await page.close(); return { calls, alerts, draft };
}
test('the draft call carries the login; the draft is shown', { skip }, async () => {
  const r = await open({ reply: 'Test draft' }, 'made-up-token'); assert.equal(r.calls.length, 1); assert.equal(r.calls[0].token, 'made-up-token'); assert.equal(r.calls[0].action, 'compose_correction'); assert.equal(r.calls[0].chatId, 'web_s1'); assert.deepEqual(r.draft, ['Test draft', true, false]); assert.equal(r.alerts.length, 0);
});
test('no login on this device: the call goes without a token, as before', { skip }, async () => {
  for (const l of [null, 'throw']) { const r = await open({ reply: 'Test draft' }, l); assert.equal(r.calls.length, 1); assert.equal('token' in r.calls[0], false); assert.equal(r.draft[0], 'Test draft'); }
});
test('a refusal is shown as an error and never becomes the message for the customer', { skip }, async () => {
  const r = await open({ reply: 'Test sign in again.', error: 'login_unchecked' }, 'made-up-token'); assert.deepEqual(r.draft, ['', false, false]); assert.match(r.alerts.join(), /Test sign in again\./);
});
test('every call to the web business chat page can carry the login', () => {
  assert.equal((html.match(/fetch\(BUSINESS_CHAT_WEBHOOK_URL/g) || []).length, 3); assert.match(html, /draftBody\.token = draftToken/); assert.equal((html.match(/payload\.token = authToken/g) || []).length, 2);   // the draft, the older turn, and a message with a file
});
