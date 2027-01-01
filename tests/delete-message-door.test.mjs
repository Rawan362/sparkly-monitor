// Run with:  node --test tests/delete-message-door.test.mjs
// Deleting one message through the Seller Chats door, behind switch W1_DM (OFF). The door and the database are faked; made-up data only.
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
let server; let browser; let base;
test.before(async () => {
  if (!chromium) return;
  server = await new Promise((resolve) => {
    const s = http.createServer((req, res) => {
      const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f);
      if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'text/javascript' }); res.end(fs.readFileSync(file));
    });
    s.listen(0, '127.0.0.1', () => resolve(s));
  });
  base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch();
});
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

async function run(flag, door, directStatus) {
  const doors = []; const direct = [];
  const page = await browser.newPage({ serviceWorkers: 'block' });
  page.on('dialog', (d) => d.accept());
  await page.route('**/*', (route) => {
    const q = route.request(); const u = q.url(); if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    const json = (status, body) => route.fulfill({ status, headers: h, contentType: 'application/json', body: JSON.stringify(body) });
    if (q.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (/\/webhook\/seller-chats$/.test(u)) { const b = JSON.parse(q.postData() || '{}'); if (b.action === 'deleteMessage') doors.push(b); return json(door.status, door.json); }
    if (/rest\/v1\/conversations/.test(u) && q.method() === 'DELETE') { direct.push(u); return json(directStatus || 200, []); }
    return json(200, []);
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load');
  await page.evaluate((on) => { W1_DM.flag = on; SELLER_CHAT_ID = 'web_s1'; activePhone = '100'; window.getValidAuthToken = async () => 'made-up-token'; window.loadThread = async () => {}; deleteMessage('m1', 'conversations'); window._sheetActions[1](); }, flag);
  await page.waitForTimeout(500);
  const note = await page.evaluate(() => { const e = document.getElementById('w1-ch-note'); return e && e.style.display !== 'none' ? e.textContent : ''; });
  await page.close();
  return { doors, direct, note };
}

test('the switch is off and this file is ASCII', () => {
  assert.match(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), /const W1_DM = \{ flag: false \};/);
  assert.equal([...fs.readFileSync(fileURLToPath(import.meta.url), 'utf8')].filter((c) => c.charCodeAt(0) > 127).length, 0);
});
test('OFF: the older direct delete, the door is not asked', { skip }, async () => {
  const x = await run(false, { status: 200, json: { ok: true } });
  assert.equal(x.doors.length, 0); assert.equal(x.direct.length, 1);
});
test('ON: the door deletes and offers Undo; nothing goes to the table', { skip }, async () => {
  const x = await run(true, { status: 200, json: { ok: true, undoId: 'u1' } });
  assert.deepEqual(x.doors.map((b) => [b.action, b.phone, b.id]), [['deleteMessage', '100', 'm1']]);
  assert.equal(x.direct.length, 0); assert.match(x.note, /Undo/);
});
test('ON: a refusal of the door is said and nothing goes to the table', { skip }, async () => {
  const x = await run(true, { status: 200, json: { ok: false, error: 'no_message', message: 'Made-up refusal.' } });
  assert.equal(x.direct.length, 0); assert.match(x.note, /Made-up refusal\./);
});
test('ON: the door is away and the table refuses: the seller is told', { skip }, async () => {
  const x = await run(true, { status: 503, json: {} }, 403);
  assert.equal(x.direct.length, 1); assert.match(x.note, /Nothing was changed/);
});
