// Run with:  node --test tests/files-door.test.mjs
// Seller Files door: inbox attachment upload, invoice logo upload and Media backup list. Flag OFF = old direct calls. The door is faked: nothing leaves the test.
// Browser tests are skipped when Playwright is not installed (it is installed in CI). The static checks always run. Fixed text only: no real data.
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

test('the new block and this file are plain ASCII; no seller id, no table address, no innerHTML', () => {
  const s = html.indexOf('w1-files-door:js:start'); const e = html.indexOf('w1-files-door:js:end');
  assert.ok(s > 0 && e > s);
  const block = html.slice(s, e);
  for (const t of [block, fs.readFileSync(fileURLToPath(import.meta.url), 'utf8')]) assert.equal([...t].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok(!/\/rest\/v1\//.test(block));
  assert.ok(!/seller_id|chat_id|innerHTML|SUPABASE_ANON_KEY/.test(block.replace(/\/\/.*$/gm, '')));
  assert.ok(/W1_FD = \{ flag: false/.test(block));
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


const H = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const SIGNED = 'https://files.example.test/signed/one?token=SECRETSIGN';
const PUB = 'https://files.example.test/public/chat-media/s/inbox-answers/1-a.png';
const PNG = [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 255, 255, 63, 0, 5, 254, 2, 254, 167, 53, 129, 132, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130];

async function openApp(door, ev) {
  const page = await browser.newPage({ viewport: { width: 420, height: 900 } });
  const logs = []; page.on('console', (m) => logs.push(m.text())); const errors = []; page.on('pageerror', (e) => errors.push(String(e.message)));
  await page.route('**/*', (route) => {
    const u = route.request().url(); const m = route.request().method();
    if (u.startsWith(base)) return route.continue();
    if (m === 'OPTIONS') return route.fulfill({ status: 204, headers: H });
    if (/\/webhook\/seller-files$/.test(u)) {
      const body = JSON.parse(route.request().postData() || '{}'); ev.push({ t: 'door', body });
      const a = door(body, ev.filter((e) => e.t === 'door').length) || {};
      if (a.abort) return route.abort('connectionrefused');
      return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: H, body: JSON.stringify(a.json && a.json.ok === undefined ? Object.assign({ ok: true }, a.json) : (a.json || {})) });
    }
    if (u.startsWith('https://files.example.test/signed/')) { ev.push({ t: 'put', method: m, ct: route.request().headers()['content-type'], size: (route.request().postDataBuffer() || Buffer.alloc(0)).length }); return route.fulfill({ status: ev.putStatus || 200, headers: H, body: '' }); }
    if (/\/storage\/v1\/object\/list\/chat-media/.test(u)) { ev.push({ t: 'direct-list' }); return route.fulfill({ status: 200, contentType: 'application/json', headers: H, body: JSON.stringify([{ name: '1-old.png', created_at: '2026-01-01T00:00:00Z' }]) }); }
    if (/\/storage\/v1\/object\/chat-media\//.test(u) && m === 'POST') { ev.push({ t: 'direct-upload', ct: route.request().headers()['content-type'], path: u.split('/chat-media/')[1] }); return route.fulfill({ status: 200, contentType: 'application/json', headers: H, body: '{}' }); }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: H, body: '[]' });
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(800);
  for (let i = 0; i < 6; i++) {
    try { await page.evaluate(() => { SELLER_CHAT_ID = 'seller-test'; document.getElementById('app').style.display = 'flex'; window.getValidAuthToken = async () => 'login-jwt'; window.saveInvoiceLogoUrl = async (u) => { window.__logoUrl = u; }; window.setInvoiceLogoPreview = () => {}; }); break; } catch (e) { if (i === 5) throw e; await page.waitForTimeout(500); }
  }
  return { page, logs, errors };
}
const SIGN = (extra) => (b) => (b.action === 'signUpload' ? { json: Object.assign({ path: 'p', uploadUrl: SIGNED, publicUrl: PUB, contentType: b.contentType }, extra || {}) } : { json: { files: [{ name: '2-door.png', created_at: '2026-02-02T00:00:00Z' }] } });
const inbox = (page, name, type) => page.evaluate(async ([n, t]) => { await handleInboxFileSelect({ target: { files: [new File(['hello'], n, { type: t })] } }); return { att: inboxAttachedFile ? inboxAttachedFile.url : null, status: document.getElementById('inbox-upload-status').textContent }; }, [name, type]);
const logo = (page) => page.evaluate(async (bytes) => { await uploadInvoiceLogo({ files: [new File([new Uint8Array(bytes)], 'l.png', { type: 'image/png' })], value: '' }); return { url: window.__logoUrl || null, status: document.getElementById('biz-invoice-logo-status').textContent }; }, PNG);
const media = (page) => page.evaluate(async () => { await renderMediaBackup(); return { items: (window._mediaBackupItems || []).map((i) => i.name), text: document.getElementById('media-backup-content').textContent }; });
const on = (page) => page.evaluate(() => { W1_FD.flag = true; });

test('flag OFF: the three screens use the old direct calls and the door is never asked', { skip }, async () => {
  const ev = []; const { page, errors } = await openApp(() => ({ json: {} }), ev);
  const i = await inbox(page, 'a b.png', 'image/png'); const l = await logo(page); const m = await media(page);
  assert.equal(ev.filter((e) => e.t === 'door').length, 0);
  assert.equal(ev.filter((e) => e.t === 'direct-upload').length, 2); assert.match(ev.find((e) => e.t === 'direct-upload').path, /^seller-test\/inbox-answers\/\d+-a_b\.png$/);
  assert.equal(ev.filter((e) => e.t === 'direct-list').length, 1); assert.deepEqual(m.items, ['1-old.png']);
  assert.ok(i.att.includes('/storage/v1/object/public/chat-media/seller-test/inbox-answers/')); assert.ok(l.url.includes('/invoice-logo/'));
  assert.deepEqual(errors, []);
});

test('flag ON, inbox: one signUpload with the exact body, then PUT straight to the signed address; the public address is used; no direct upload', { skip }, async () => {
  const ev = []; const { page } = await openApp(SIGN(), ev); await on(page);
  const r = await inbox(page, 'a b.png', 'image/png');
  const doors = ev.filter((e) => e.t === 'door');
  assert.deepEqual(doors.map((d) => d.body), [{ token: 'login-jwt', action: 'signUpload', kind: 'inboxAnswer', fileName: 'a b.png', contentType: 'image/png', size: 5 }]);
  assert.deepEqual(ev.filter((e) => e.t === 'put').map((e) => [e.method, e.ct, e.size]), [['PUT', 'image/png', 5]]);
  assert.equal(ev.filter((e) => e.t === 'direct-upload').length, 0); assert.equal(r.att, PUB);
});

test('flag ON, logo: signUpload kind invoiceLogo with the blob type and size, PUT, and the public address is saved', { skip }, async () => {
  const ev = []; const { page } = await openApp(SIGN(), ev); await on(page);
  const r = await logo(page);
  const b = ev.find((e) => e.t === 'door').body;
  assert.equal(b.kind, 'invoiceLogo'); assert.equal(b.contentType, 'image/png'); assert.ok(b.size > 0); assert.ok(!('fileName' in b));
  assert.equal(ev.filter((e) => e.t === 'put').length, 1); assert.equal(ev.filter((e) => e.t === 'direct-upload').length, 0); assert.equal(r.url, PUB);
});

test('flag ON, Media backup: list asks only for the action; the door list is shown; no direct list', { skip }, async () => {
  const ev = []; const { page } = await openApp(SIGN(), ev); await on(page);
  const m = await media(page);
  assert.deepEqual(ev.filter((e) => e.t === 'door').map((d) => d.body), [{ token: 'login-jwt', action: 'list' }]);
  assert.deepEqual(m.items, ['2-door.png']); assert.equal(ev.filter((e) => e.t === 'direct-list').length, 0);
});

test('door off (503, refused connection, not_available): nothing was sent, so the old direct call is used once; the door is not asked again', { skip }, async () => {
  for (const a of [{ status: 503 }, { abort: true }, { json: { ok: false, code: 'not_available' } }]) {
    const ev = []; const { page } = await openApp(() => a, ev); await on(page);
    const r = await inbox(page, 'a.png', 'image/png'); await logo(page); const m = await media(page);
    assert.equal(ev.filter((e) => e.t === 'door').length, 1); assert.equal(ev.filter((e) => e.t === 'direct-upload').length, 2); assert.equal(ev.filter((e) => e.t === 'direct-list').length, 1);
    assert.deepEqual(m.items, ['1-old.png']); assert.ok(r.att.includes('/chat-media/seller-test/'));
  }
});

test('writes: 429, a refusal, a login refusal and a failed PUT show a plain message, are never resent and never fall back to the direct upload', { skip }, async () => {
  const cases = [[{ status: 429, json: {} }, /Too many tries/], [{ json: { ok: false, code: 'bad_type', message: 'That kind of file is not allowed.' } }, /not allowed/], [{ json: { ok: false, code: 'too_big' } }, /too big/], [{ json: { ok: false, code: 'not_logged_in' } }, /sign in again/], [{ json: { ok: false, code: 'save_failed' } }, /Something went wrong/]];
  for (const [a, re] of cases) {
    const ev = []; const { page } = await openApp(() => a, ev); await on(page);
    const r = await inbox(page, 'a.png', 'image/png');
    assert.match(r.status, re); assert.equal(r.att, null); assert.equal(ev.filter((e) => e.t === 'door').length, 1); assert.equal(ev.filter((e) => e.t === 'direct-upload').length, 0); assert.equal(ev.filter((e) => e.t === 'put').length, 0);
    const l = await logo(page); assert.match(l.status, re); assert.equal(ev.filter((e) => e.t === 'direct-upload').length, 0);
  }
  const ev = []; ev.putStatus = 500; const { page } = await openApp(SIGN(), ev); await on(page);
  const r = await inbox(page, 'a.png', 'image/png');
  assert.match(r.status, /could not be saved/); assert.equal(ev.filter((e) => e.t === 'put').length, 1); assert.equal(ev.filter((e) => e.t === 'direct-upload').length, 0);
});

test('a 429 pauses the door for 30 seconds: a later list uses the old direct list; an unusable signed address saves nothing', { skip }, async () => {
  const ev = []; const { page } = await openApp(() => ({ status: 429, json: {} }), ev); await on(page);
  const m = await media(page); assert.deepEqual(m.items, ['1-old.png']); assert.equal(ev.filter((e) => e.t === 'door').length, 1);
  const ev2 = []; const o = await openApp(SIGN({ uploadUrl: 'http://files.example.test/x' }), ev2); await on(o.page);
  const r = await inbox(o.page, 'a.png', 'image/png'); assert.match(r.status, /cannot be used/); assert.equal(ev2.filter((e) => e.t === 'put').length, 0);
});

test('a door refusal on the list shows its message and does not fall back; the signed address is never in the page or the console', { skip }, async () => {
  const ev = []; const { page, logs } = await openApp((b) => (b.action === 'list' ? { json: { ok: false, code: 'read_failed', message: 'The files could not be read.' } } : SIGN()(b)), ev); await on(page);
  const m = await media(page); assert.match(m.text, /The files could not be read\./); assert.equal(ev.filter((e) => e.t === 'direct-list').length, 0);
  await inbox(page, 'a.png', 'image/png');
  const text = await page.evaluate(() => document.body.innerText);
  assert.ok(!text.includes('SECRETSIGN') && !logs.join(' ').includes('SECRETSIGN'));
});
