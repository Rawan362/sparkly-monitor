// Run with:  node --test tests/*.test.mjs
// Send an offer screen (build chat W1). Inert (flag off). The door is answered by the test: nothing leaves the test and nothing is sent.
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
const html0 = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
function marked(kind) {
  const start = html0.indexOf('w1-send-offer-screen:' + kind + ':start');
  const end = html0.indexOf('w1-send-offer-screen:' + kind + ':end');
  assert.ok(start > 0 && end > start, 'marked block missing: ' + kind);
  return html0.slice(start, end);
}

test('the new code and this test file are ASCII only, the flag is off, and no direct database call, seller id or main chat function is used', () => {
  const files = { 'this test file': fs.readFileSync(fileURLToPath(import.meta.url), 'utf8') };
  for (const k of ['css', 'html', 'row', 'js']) files['block ' + k] = marked(k);
  for (const [name, text] of Object.entries(files)) assert.equal([...text].filter((c) => c.charCodeAt(0) > 127).length, 0, name);
  const js = marked('js');
  assert.ok(/const W1_SO = \{ flag: false,/.test(js));
  assert.ok(!/innerHTML|SUPABASE_URL|rest\/v1|seller_id|chat_id/.test(js));
  assert.ok(!/openAhmadChat|sendAiMessage|aiChat/i.test(js));
});

function makeServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0];
      const file = path.join(root, f);
      if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' });
      res.end(fs.readFileSync(file));
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}
let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

const PREVIEW = { ok: true, count: 42, excluded: { blocked: 1, declined: 2, invalid: 3 }, dailyCap: 500, remainingToday: 458, canSend: true, digest: 'dig-1' };
async function open(answer, calls, opts) {
  opts = opts || {};
  const page = await browser.newPage({ viewport: { width: 420, height: 900 } });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (/\/webhook\/seller-send-offer$/.test(u)) {
      const body = JSON.parse(route.request().postData() || '{}');
      calls.push(body);
      const a = (answer && answer(body)) || { json: body.action === 'preview' ? PREVIEW : body.action === 'availability' ? { ok: false, error: 'bad_action' } : { ok: false, error: 'bad_action' } };
      return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json || {}) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' });
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));
  await page.goto(base + '/index.html');
  await page.waitForLoadState('load');
  await page.waitForTimeout(800);
  for (let i = 0; i < 6; i++) {
    try {
      await page.evaluate((o) => {
        SELLER_CHAT_ID = 'seller-test';
        document.getElementById('app').style.display = 'flex';
        document.querySelectorAll('[id*="land"], [class*="land-"]').forEach((el) => { el.style.display = 'none'; });
        window.getValidAuthToken = async () => 'test-token';
        document.getElementById('settings-tab-content').style.display = 'block';
        if (o.flag) { W1_SO.flag = true; w1GateRegister('so-menu-row', W1_SO_URL, 'availability'); }
        if (o.upload) window.w1FdUpload = async () => 'https://files.test/chat-media/s/offer.png';
        W1_SO_DOOR.pollMs = 50;
      }, { flag: !!opts.flag, upload: !!opts.upload });
      break;
    } catch (e) { if (i === 5) throw e; await page.waitForTimeout(500); }
  }
  return { page, errors };
}
const tap = (page, sel) => page.evaluate((s) => document.querySelector(s).click(), sel);
async function show(page) {
  await page.evaluate(async () => { await w1GateProbe('so-menu-row'); });
  await tap(page, '#so-menu-row');
  await page.waitForSelector('#so-text');
}
const sends = (calls) => calls.filter((c) => c.action === 'send');

test('with the flag off the row is hidden, nothing is called and the screen does not open', { skip }, async () => {
  const calls = [];
  const { page, errors } = await open(null, calls);
  assert.equal(await page.$eval('#so-menu-row', (e) => getComputedStyle(e).display), 'none');
  await page.evaluate(() => openSendOffer());
  assert.equal(await page.$eval('#so-tab-content', (e) => e.style.display), 'none');
  assert.equal(calls.length, 0);
  assert.deepEqual(errors, []);
  await page.close();
});

test('the row appears only after the door answers; a 503 keeps it hidden', { skip }, async () => {
  const a = await open(() => ({ status: 503, json: { code: 'not_ready' } }), [], { flag: true });
  await a.page.evaluate(async () => { await w1GateProbe('so-menu-row'); });
  assert.equal(await a.page.$eval('#so-menu-row', (e) => getComputedStyle(e).display), 'none');
  await a.page.close();
  const b = await open(null, [], { flag: true });
  await b.page.evaluate(async () => { await w1GateProbe('so-menu-row'); });
  assert.notEqual(await b.page.$eval('#so-menu-row', (e) => getComputedStyle(e).display), 'none');
  await b.page.close();
});

test('preview then send: bad text and bad days send nothing, the exact count is in the confirm box, send is sent once with the digest, status is polled until done', { skip }, async () => {
  const calls = [];
  let polls = 0;
  const { page, errors } = await open((b) => b.action === 'send' ? { json: { ok: true, batchId: 'b1', total: 42, state: 'running' } }
    : b.action === 'status' ? { json: { ok: true, state: ++polls < 2 ? 'running' : 'done', total: 42, sent: 40, failed: 1, windowClosed: 1, skipped: 0 } } : null, calls, { flag: true });
  await show(page);
  await tap(page, '#so-preview-btn');
  assert.match(await page.$eval('#so-msg', (e) => e.textContent), /Type a message/);
  await page.fill('#so-text', 'Big sale');
  await page.selectOption('#so-group', 'recent');
  await page.fill('#so-days', '0');
  await tap(page, '#so-preview-btn');
  assert.match(await page.$eval('#so-msg', (e) => e.textContent), /Days must be/);
  assert.equal(calls.filter((c) => c.action !== 'availability').length, 0);
  await page.fill('#so-days', '14');
  await tap(page, '#so-preview-btn');
  await page.waitForSelector('#so-send');
  const pv0 = calls.filter((c) => c.action === 'preview')[0];
  assert.deepEqual(pv0.audience, { group: 'recent', days: 14 }); assert.equal(pv0.text, 'Big sale'); assert.equal(pv0.token, 'test-token');
  assert.ok(!('seller_id' in pv0) && !('chat_id' in pv0) && !('media' in pv0));
  assert.match(await page.$eval('#so-preview', (e) => e.textContent), /42/);
  await tap(page, '#so-send');
  assert.match(await page.$eval('#so-confirm-summary', (e) => e.textContent), /Send this message to 42 customers/);
  assert.equal(sends(calls).length, 0);
  await tap(page, '#so-confirm-go');
  await page.waitForFunction(() => /Done\./.test(document.getElementById('so-status').textContent));
  assert.equal(sends(calls).length, 1);
  assert.equal(sends(calls)[0].digest, 'dig-1');
  const st = await page.$eval('#so-status', (e) => e.textContent);
  assert.match(st, /Sent: 40/); assert.match(st, /Failed: 1/); assert.match(st, /24 hour window is closed\): 1/);
  assert.deepEqual(errors, []);
  await page.close();
});

test('changed: the new count is shown, nothing is sent until the seller confirms again with the new digest', { skip }, async () => {
  const calls = [];
  let n = 0;
  const { page } = await open((b) => b.action === 'send' ? (++n === 1 ? { json: { ok: false, error: 'changed', message: 'x', count: 40, digest: 'dig-2', canSend: true } } : { json: { ok: true, batchId: 'b2', total: 40, state: 'running' } })
    : b.action === 'status' ? { json: { ok: true, state: 'done', total: 40, sent: 40 } } : null, calls, { flag: true });
  await show(page);
  await page.fill('#so-text', 'Hello'); await tap(page, '#so-preview-btn'); await page.waitForSelector('#so-send');
  await tap(page, '#so-send'); await tap(page, '#so-confirm-go');
  await page.waitForFunction(() => /New number of customers: 40/.test(document.getElementById('so-msg').textContent));
  assert.equal(sends(calls).length, 1);
  await tap(page, '#so-send'); await tap(page, '#so-confirm-go');
  await page.waitForFunction(() => /Done\./.test(document.getElementById('so-status').textContent));
  assert.equal(sends(calls).length, 2); assert.equal(sends(calls)[1].digest, 'dig-2');
  await page.close();
});

test('a lost answer to send locks the screen and never resends; a plain refusal shows the door message and unlocks', { skip }, async () => {
  const calls = [];
  let mode = 'refuse';
  const { page } = await open((b) => b.action === 'send' ? (mode === 'refuse' ? { json: { ok: false, error: 'cap_reached', message: 'Daily limit reached.' } } : { status: 200, json: 'odd' }) : null, calls, { flag: true });
  await show(page);
  await page.fill('#so-text', 'Hello'); await tap(page, '#so-preview-btn'); await page.waitForSelector('#so-send');
  await tap(page, '#so-send'); await tap(page, '#so-confirm-go');
  await page.waitForFunction(() => /Daily limit reached/.test(document.getElementById('so-msg').textContent));
  mode = 'lost';
  await tap(page, '#so-send'); await tap(page, '#so-confirm-go');
  await page.waitForFunction(() => /Do not send again/.test(document.getElementById('so-msg').textContent));
  assert.equal(sends(calls).length, 2);
  await page.evaluate(() => w1SoAskSend());
  assert.equal(await page.$eval('#so-confirm', (e) => getComputedStyle(e).display), 'none');
  assert.equal(sends(calls).length, 2);
  await page.close();
});

test('stop needs its own confirm and is sent once; a file is uploaded first and only its address is sent as media', { skip }, async () => {
  const calls = [];
  const { page } = await open((b) => b.action === 'send' ? { json: { ok: true, batchId: 'b3', total: 5, state: 'running' } }
    : b.action === 'status' ? { json: { ok: true, state: 'running', total: 5, sent: 1 } }
    : b.action === 'stop' ? { json: { ok: true, state: 'stopped', total: 5, sent: 2 } } : null, calls, { flag: true, upload: true });
  await show(page);
  await page.fill('#so-text', 'Look'); 
  await page.setInputFiles('#so-file', { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('x') });
  await page.waitForFunction(() => /a\.png/.test(document.getElementById('so-media-name').textContent));
  await tap(page, '#so-preview-btn'); await page.waitForSelector('#so-send');
  assert.deepEqual(calls.filter((c) => c.action === 'preview')[0].media, { url: 'https://files.test/chat-media/s/offer.png', kind: 'image', fileName: 'a.png' });
  await tap(page, '#so-send'); await tap(page, '#so-confirm-go');
  await page.waitForSelector('#so-stop');
  await tap(page, '#so-stop');
  assert.match(await page.$eval('#so-confirm-summary', (e) => e.textContent), /cannot be taken back/);
  assert.equal(calls.filter((c) => c.action === 'stop').length, 0);
  await tap(page, '#so-confirm-go');
  await page.waitForFunction(() => /Stopped\./.test(document.getElementById('so-status').textContent));
  assert.equal(calls.filter((c) => c.action === 'stop').length, 1);
  assert.equal(calls.filter((c) => c.action === 'stop')[0].batchId, 'b3');
  await page.close();
});

test('without the Seller Files switch a file is refused in words and no media is sent', { skip }, async () => {
  const calls = [];
  const { page } = await open(null, calls, { flag: true });
  await show(page);
  await page.fill('#so-text', 'Hi');
  await page.setInputFiles('#so-file', { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('x') });
  await page.waitForFunction(() => /Sending a file is not available yet/.test(document.getElementById('so-msg').textContent));
  await tap(page, '#so-preview-btn'); await page.waitForSelector('#so-preview .bk-row');
  assert.ok(!('media' in calls.filter((c) => c.action === 'preview')[0]));
  await page.close();
});
