// Run with:  node --test tests/*.test.mjs
// Agent chat file cards (switch W1_AF, OFF): Inbox answer file, invoice logo, WhatsApp profile photo, and the download of the seller's own data.
// Every server page is faked by the test: nothing leaves the test; the token is a made-up word; test data only.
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



async function open(on, cards, o) {
  o = o || {}; const calls = []; const puts = []; const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } });
  await page.route('**/*', (route) => {
    const u = route.request().url(); const m = route.request().method(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (m === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    const json = (x, status) => route.fulfill({ status: status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(x) }); const d = /\/webhook\/(seller-files|seller-customers-export|seller-delete-business)$/.exec(u);
    if (d) { const b = JSON.parse(route.request().postData() || '{}'); if (b.action === 'request') return json({ ok: false }); calls.push([d[1], b]); if (o.off) return json({}, 503); if (o.answer) return json(o.answer); return json(d[1] === 'seller-files' ? { ok: true, path: 'web_s1/test/file-1', uploadUrl: 'https://storage.example.com/put/1' } : d[1] === 'seller-customers-export' ? { ok: true, csv: 'name\r\nTest\r\n', fileName: 'customers-2026-01-01.csv', truncated: !!o.part } : { ok: true, export: { test: 1 } }); }
    if (u.startsWith('https://storage.example.com/')) { const b = route.request().postDataBuffer(); puts.push({ m, type: route.request().headers()['content-type'], start: b ? [...b.subarray(0, 3)] : [] }); return route.fulfill({ status: o.putFails ? 500 : 200, headers: h, body: '' }); } return json([]);
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(800);
  await page.evaluate(([f, c]) => { SELLER_CHAT_ID = 'web_s1'; window.getValidAuthToken = async () => 'made-up-token'; W1_AT.flag = true; W1_AF.flag = f; window.__said = []; window.sendBusinessChatTurn = async (t) => { window.__said.push(t); }; window.__saved = []; w1AfSaveFile = (t, y, n) => { window.__saved.push([t, y, n]); }; const w = document.createElement('div'); w.id = 'test-wrap'; document.body.appendChild(w); w1AtAddCards(w, c); }, [on, cards]);
  const pick = async (file) => { await page.setInputFiles('#test-wrap input[type=file]', file); await page.waitForTimeout(500); }; const tap = async () => { await page.evaluate(() => document.querySelector('#test-wrap [data-w1af="go"]').click()); await page.waitForTimeout(300); };
  const text = () => page.evaluate(() => document.getElementById('test-wrap').textContent); const said = () => page.evaluate(() => window.__said); const saved = () => page.evaluate(() => window.__saved);
  return { page, calls, puts, pick, tap, text, said, saved };
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const attach = (purpose, kind) => [{ type: 'attach_request', purpose, kind, note: 'Test note' }];

test('OFF by default, ASCII, no seller id; OFF shows one plain line and no button', { skip }, async () => {
  const js = html.slice(html.indexOf('w1-agent-files:js:start'), html.indexOf('w1-agent-files:js:end')); assert.match(js, /W1_AF = \{ flag: false/); assert.ok(!/[^\x00-\x7f]/.test(js) && !/SELLER_CHAT_ID|seller_id|SUPABASE|console\./.test(js));
  const r = await open(false, [...attach('invoice_logo', 'picture'), { type: 'download_request', what: 'customers' }]); assert.equal(await r.text(), 'This button is not available yet.'); assert.equal(await r.page.locator('.w1at-card').count(), 0); await r.page.close();
});
test('Inbox answer: the file goes to storage with its own type, then one message with the path, the kind and the file name', { skip }, async () => {
  for (const [kind, name, mime, want] of [['file', 'Test list.pdf', 'application/pdf', 'application/pdf'], ['voice', 'test.webm', 'audio/webm;codecs=opus', 'audio/webm'], ['picture', 'test.png', 'image/png', 'image/png']]) {
    const r = await open(true, attach('inbox_answer', kind)); await r.pick({ name, mimeType: mime, buffer: PNG }); assert.deepEqual(r.calls, [['seller-files', { token: 'made-up-token', action: 'signUpload', kind: 'inboxAnswer', fileName: name, contentType: want, size: PNG.length }]]); assert.deepEqual([r.puts.length, r.puts[0].m, r.puts[0].type], [1, 'PUT', want]);
    assert.deepEqual(await r.said(), ['media ref web_s1/test/file-1 (' + kind + ')\nfile name: ' + name]); await r.page.close();
  }
});
test('logo becomes a PNG for the logo folder, the profile photo a JPEG; the message holds only the path and the kind', { skip }, async () => {
  for (const [purpose, folder, type, start] of [['invoice_logo', 'invoiceLogo', 'image/png', [137, 80, 78]], ['whatsapp_profile_photo', 'inboxAnswer', 'image/jpeg', [255, 216, 255]]]) {
    const r = await open(true, attach(purpose, 'picture')); await r.pick({ name: 'test.webp', mimeType: 'image/png', buffer: PNG }); assert.equal(r.calls[0][1].kind, folder); assert.equal(r.calls[0][1].contentType, type); assert.deepEqual(r.puts[0].start, start); assert.deepEqual(await r.said(), ['media ref web_s1/test/file-1 (picture)']); await r.page.close();
  }
});
test('a wrong type, a picture that cannot be read, a door that is off, a refusal and a failed upload: a plain reason and no message', { skip }, async () => {
  const cases = [[attach('inbox_answer', 'file'), { name: 'test.html', mimeType: 'text/html', buffer: PNG }, {}, /does not fit here/, 0], [attach('invoice_logo', 'picture'), { name: 'test.png', mimeType: 'image/png', buffer: Buffer.from('not a picture') }, {}, /cannot be read/, 0], [attach('inbox_answer', 'picture'), { name: 'a.png', mimeType: 'image/png', buffer: PNG }, { off: true }, /not available yet/, 1], [attach('inbox_answer', 'picture'), { name: 'a.png', mimeType: 'image/png', buffer: PNG }, { answer: { ok: false, error: 'x', message: 'Test refused.' } }, /Test refused\./, 1], [attach('inbox_answer', 'picture'), { name: 'a.png', mimeType: 'image/png', buffer: PNG }, { putFails: true }, /could not be uploaded/, 1]];
  for (const [cards, file, o, want, n] of cases) { const r = await open(true, cards, o); await r.pick(file); assert.match(await r.text(), want); assert.equal(r.calls.length, n); assert.deepEqual(await r.said(), []); await r.page.close(); }
});
test('download: nothing is asked before the tap; the file is saved on the device and nothing goes into the chat', { skip }, async () => {
  let r = await open(true, [{ type: 'download_request', what: 'customers' }], { part: true }); assert.equal(r.calls.length, 0); await r.tap(); assert.deepEqual(r.calls, [['seller-customers-export', { token: 'made-up-token', action: 'export', format: 'csv' }]]); assert.deepEqual(await r.saved(), [['\ufeffname\r\nTest\r\n', 'text/csv;charset=utf-8', 'customers-2026-01-01.csv']]); assert.match(await r.text(), /saved on this device\. The list is longer/); assert.deepEqual(await r.said(), []); await r.page.close();
  r = await open(true, [{ type: 'download_request', what: 'business_data' }]); await r.tap(); assert.equal(r.calls[0][1].action, 'download'); const f = (await r.saved())[0]; assert.deepEqual([f[0], f[1]], ['{"test":1}', 'application/json']); assert.deepEqual(await r.said(), []); await r.page.close();
  r = await open(true, [{ type: 'download_request', what: 'customers' }], { off: true }); await r.tap(); assert.match(await r.text(), /not available yet/); assert.equal((await r.saved()).length, 0); await r.page.close();
});
test('a card with an unknown purpose or an unknown download shows one plain line and no button', { skip }, async () => { const r = await open(true, [...attach('other', 'picture'), ...attach('constructor', 'picture'), { type: 'download_request', what: 'orders' }]); assert.equal(await r.text(), 'This button is not available yet.'); assert.equal(await r.page.locator('.w1at-card').count(), 0); await r.page.close(); });
test('a card for "a file" takes every kind the Agent asks for', { skip }, async () => {
  for (const [name, mime] of [['a.png', 'image/png'], ['a.mp4', 'video/mp4'], ['a.ogg', 'audio/ogg'], ['a.m4a', 'audio/x-m4a'], ['a.pdf', 'application/pdf']]) { const r = await open(true, attach('inbox_answer', 'file')); await r.pick({ name, mimeType: mime, buffer: PNG }); assert.deepEqual(await r.said(), ['media ref web_s1/test/file-1 (file)\nfile name: ' + name]); await r.page.close(); }
});
test('the file waits for an answer that is being written; it never goes into another chat', { skip }, async () => {
  const r = await open(true, attach('inbox_answer', 'file')); await r.page.evaluate(() => { W1_AT.busy = true; }); await r.pick({ name: 'a.png', mimeType: 'image/png', buffer: PNG }); assert.deepEqual(await r.said(), []); assert.match(await r.text(), /after the answer/); await r.page.evaluate(() => { W1_AT.busy = false; }); await r.page.waitForTimeout(500); assert.equal((await r.said()).length, 1); await r.page.close();
  const y = await open(true, attach('inbox_answer', 'file')); await y.page.evaluate(() => { W1_AT.busy = true; }); await y.pick({ name: 'a.png', mimeType: 'image/png', buffer: PNG }); await y.page.evaluate(() => { activeConversationId = 'other'; W1_AT.busy = false; }); await y.page.waitForTimeout(500); assert.deepEqual(await y.said(), []); assert.match(await y.page.evaluate(() => document.getElementById('bc-messages').textContent), /the chat was changed or opened again/); await y.page.close();
});
