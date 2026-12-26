// Run with:  node --test tests/closed-tables.test.mjs
// Closed tables, behind switch W1_CT (OFF): with it on no table address leaves the app. The server pages are faked; test data only.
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
test.before(async () => { if (!chromium) return; server = await new Promise((resolve) => { const s = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(fs.readFileSync(file)); }); s.listen(0, '127.0.0.1', () => resolve(s)); }); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });


async function send(on, answer, after) {
  const page = await browser.newPage({ serviceWorkers: 'block' }); let sends = 0; await page.route('**/*', (route) => { const q = route.request(); const u = q.url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (q.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (u.endsWith('/webhook/start-new-conversation')) { sends++; if (answer === 'lost') return route.abort('connectionreset'); if (typeof answer === 'number') return route.fulfill({ status: answer, headers: h, body: '<html>' }); return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: JSON.stringify(answer) }); } return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(400);
  await page.evaluate(([f, a]) => { SELLER_CHAT_ID = 'web_s1'; W1_NCL.flag = f; fetchDeliveryContext = async () => ({ byId: {} }); window._newConvWaitMs = 50; window._newConvPollMs = 10; if (a) loadConversations = async () => { throw new Error('x'); }; openNewConversationModal(); document.getElementById('new-conversation-phone-input').value = '100200300'; newConversationVerifiedNumber = '100200300'; }, [on, !!after]); sends = 0;
  await page.evaluate(() => sendNewConversationTemplate()); await page.waitForTimeout(1500); const r = await page.evaluate(() => [document.getElementById('new-conversation-send-status').textContent, document.getElementById('new-conversation-send-btn').disabled]); await page.close(); return [...r, sends];
}
test('switch OFF, ASCII, five languages', () => { const js = html.slice(html.indexOf('w1-new-chat-lost:js:start'), html.indexOf('w1-new-chat-lost:js:end')); assert.match(js, /const W1_NCL = \{ flag: false \};/); assert.ok(!/[^\x00-\x7f]/.test(js)); assert.equal((js.match(/^  (en|ar|es|fr|tr): '/gm) || []).length, 5); });
test('OFF: as before', { skip }, async () => { const r = await send(false, 'lost'); assert.match(r[0], /please try again/); assert.deepEqual(r.slice(1), [false, 1]); });
test('ON: no answer, a cut answer, or a failure after the yes: said that it may be sent, Send stays off, sent once', { skip }, async () => { for (const [a, after] of [['lost'], [{ success: false, error: 'x', maybeSent: true }], [504], [500], [{ success: true, waMessageId: 'w1' }, true]]) { const r = await send(true, a, after); assert.match(r[0], /do not know if the message was sent/, String(a)); assert.deepEqual(r.slice(1), [true, 1]); } });
test('ON: a page that is off or says no: nothing was sent, the button works again', { skip }, async () => { for (const [a, w] of [[503, /please try again/], [404, /please try again/], [{ success: false, error: 'Test refusal.' }, /Test refusal/]]) { const r = await send(true, a); assert.match(r[0], w); assert.deepEqual(r.slice(1), [false, 1]); } });
