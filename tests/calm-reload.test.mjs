// The app takes a new version only when nothing can be lost (W1_RL). These tests need the service worker, so they open their pages with it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

let chromium = null;
try {
  const require = createRequire(import.meta.url);
  chromium = require('playwright').chromium;
} catch (e) {
  try {
    const require = createRequire('/opt/node-tools/node_modules/');
    chromium = require('playwright').chromium;
  } catch (e2) { chromium = null; }
}
const skip = chromium ? false : 'Playwright is not installed';

const HOLD = '\u23F3 pending:';
const PHONE = '96470000001';
const OTHER = '96470000002';
const T0 = Date.parse('2026-11-02T08:00:00Z');

const sw = { late: 0, version: 1, on: true };
function makeServer() {
  return new Promise((resolve) => {
    const srv = http.createServer(async (req, res) => { if (req.url.startsWith('/sw.js')) { if (sw.late) await new Promise((r) => setTimeout(r, sw.late)); res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(fs.readFileSync(path.join(root, 'sw.js'), 'utf8') + '\n// ' + sw.version); return; }
      if (req.url.split('?')[0] === '/index.html') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(html.replace(/(const W1_RL = \{ flag: )\w+/, '$1' + sw.on)); return; }
      const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0];
      const file = path.join(root, f);
      if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' });
      res.end(fs.readFileSync(file));
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}


class World {
  constructor() { this.reqs = []; this.receipts = {}; this.t0 = Date.now(); this.n = 0; this.noWaId = false; }
  now() { return Date.now() - this.t0; }
  /** receipt for a message id: status appears `afterMs` after the message was accepted */
  setReceipt(id, status, afterMs) { this.receipts[id] = { status, at: Date.now() + afterMs }; }
  answer(url, method, postData) {
    if (method === 'POST' && /\/webhook\/seller-send-(text|media|voice|location)$/.test(url)) {
      const kind = url.split('seller-send-')[1];
      const id = 'wamid.' + kind + (++this.n);
      let phone = null; try { phone = JSON.parse(postData || '{}').phone; } catch (e) { /* not json */ }
      this.reqs.push({ kind, at: this.now(), id, phone });
      if (kind === 'location' && this.failLocation) return { success: false, reason: 'Location refused by test' };
      if (!this.receipts[id] && this.defaultReceipt) this.setReceipt(id, this.defaultReceipt.status, this.defaultReceipt.afterMs);
      return this.noWaId ? { success: true } : { success: true, waMessageId: id };
    }
    const m = url.match(/message_status\?wa_message_id=eq\.([^&]+)/);
    if (m) {
      const r = this.receipts[decodeURIComponent(m[1])];
      this.polls = (this.polls || 0) + 1;
      return r && Date.now() >= r.at ? [{ status: r.status }] : [];
    }
    if (url.includes('/rest/v1/client_status')) return [{ phone_number: PHONE, ai_active: true, ai_typing_until: null }];
    return [];
  }
}

async function boot(browser, world, base) {
  const page = await browser.newPage({ viewport: { width: 420, height: 800 } });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: JSON.stringify(world.answer(u, route.request().method(), route.request().postData())) });
  });
  await page.addInitScript(() => { Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: (ok) => setTimeout(() => ok({ coords: { latitude: 36.2, longitude: 44.0 } }), window.__geoDelay || 0) } }); });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));
  page.on('dialog', (d) => { errors.push('dialog: ' + d.message()); d.dismiss(); });
  await page.goto(base + '/index.html');
  await page.waitForLoadState('load');
  await page.waitForTimeout(300);
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      await page.evaluate((phone) => {
        SELLER_CHAT_ID = 'seller-test';
        document.getElementById('app').style.display = 'flex';
        document.querySelectorAll('[id*="land"], [class*="land-"]').forEach((el) => { el.style.display = 'none'; });
        window.getValidAuthToken = async () => 'test-token';
        window._sellerPnid = 'pnid-1';
        selectConvo(phone);
      }, PHONE);
      break;
    } catch (e) { if (attempt === 5) throw e; await page.waitForTimeout(500); }
  }
  await page.waitForFunction(() => !!document.getElementById('reply-text'));
  return { page, errors };
}

const sendText = (page, text) => page.evaluate(async ({ phone, text }) => { document.getElementById('reply-text').value = text; await sendReply(phone); }, { phone: PHONE, text });
const sendMedia = (page, kind) => page.evaluate(async ({ phone, kind }) => {
  window._stagedAttachment = { dataUrl: 'data:application/octet-stream;base64,AAAA', mimeType: kind === 'video' ? 'video/mp4' : kind === 'image' ? 'image/jpeg' : 'application/pdf', kind, fileName: 'x' };
  document.getElementById('reply-text').value = '';
  await sendReply(phone);
}, { phone: PHONE, kind });
const sendVoice = (page) => page.evaluate(({ phone }) => { sendVoiceNote(phone, 'data:audio/webm;base64,AAAA'); }, { phone: PHONE });
const kinds = (w) => w.reqs.map((r) => r.kind);
const waitFor = async (cond, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (cond()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error('timed out waiting'); };

let server; let browser; let base; const wait = (ms) => new Promise((r) => setTimeout(r, ms));
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });
async function start(first, on) {
  sw.on = on; sw.version = 1; sw.late = first ? 1500 : 0; const w = new World(); const ctx = await browser.newContext({ serviceWorkers: 'allow', viewport: { width: 420, height: 800 } });
  if (!first) { const p = await ctx.newPage(); await p.goto(base + '/index.html'); await p.waitForFunction(() => !!navigator.serviceWorker.controller); await wait(800); await p.close(); }
  const { page } = await boot({ newPage: () => ctx.newPage() }, w, base); await page.evaluate(() => { window.same = 1; if (typeof W1_RL !== 'undefined') { W1_RL.calmMs = 300; W1_RL.lookMs = 100; } });
  const release = async () => { sw.version++; await page.evaluate(() => { navigator.serviceWorker.getRegistration().then((r) => { r.update(); }); }); };
  const kept = () => page.evaluate(() => window.same === 1).catch(() => false); return { page, w, release, kept, end: () => ctx.close() };
}
test('switch OFF in the code; the block is ASCII and asks nobody', () => {
  assert.match(html, /const W1_RL = \{ flag: false,/); const js = html.slice(html.indexOf('w1-calm-reload:js:start'), html.indexOf('w1-calm-reload:js:end')); assert.ok(!/[^\x00-\x7f]/.test(js) && !/SUPABASE|webhook|localStorage/.test(js));
});
test('OFF: the first visit reloads once, as before', { skip }, async () => { const x = await start(true, false); await wait(3000); assert.equal(await x.kept(), false); await x.end(); });
test('ON: the first visit does not reload; typed text stays', { skip }, async () => {
  const x = await start(true, true); await x.page.fill('#reply-text', 'typed words'); await wait(3500); assert.equal(await x.page.evaluate(() => !!navigator.serviceWorker.controller), true); assert.equal(await x.kept(), true); assert.equal(await x.page.inputValue('#reply-text'), 'typed words'); await x.end();
});
test('ON: a new version is taken when nothing is going on', { skip }, async () => { const x = await start(false, true); await wait(400); await x.release(); await wait(2500); assert.equal(await x.kept(), false); await x.end(); });
test('ON: a new version waits while text is typed, and is taken once the text is gone', { skip }, async () => {
  const x = await start(false, true); await x.page.fill('#reply-text', 'typed words'); await x.release(); await wait(2500); assert.equal(await x.kept(), true); assert.equal(await x.page.evaluate(() => W1_RL.due), true); assert.equal(await x.page.inputValue('#reply-text'), 'typed words');
  await x.page.fill('#reply-text', ''); await wait(1500); assert.equal(await x.kept(), false); await x.end();
});
test('ON: a text that waits behind a video is sent before the new version is taken', { skip }, async () => {
  const x = await start(false, true); x.w.defaultReceipt = { status: 'sent', afterMs: 3000 }; await sendMedia(x.page, 'video'); await sendText(x.page, 'waiting words'); await x.release(); await wait(1800); assert.equal(await x.kept(), true); assert.deepEqual(kinds(x.w), ['media']);
  await waitFor(() => x.w.reqs.length >= 2); assert.deepEqual(kinds(x.w), ['media', 'text']); await wait(2500); assert.equal(await x.kept(), false); assert.equal(x.w.reqs.length, 2); await x.end();
});
test('ON: a running save, a chosen file or a recording holds the new version back; reading does not', { skip }, async () => {
  const x = await start(false, true); await wait(400); const free = () => x.page.evaluate(() => w1RlFree()); await x.page.evaluate(() => { W1_RL.writes = 0; }); assert.equal(await free(), true);
  for (const [on, off] of [["window._stagedAttachment = {}", "window._stagedAttachment = null"], ["mediaRecorder = { state: 'recording' }", "mediaRecorder = { state: 'inactive' }"], ["_sendPending['1'] = 1", "_sendPending['1'] = 0"], ["W1_RL.writes++", "W1_RL.writes--"], ["bcStagedAttachment = {}", "bcStagedAttachment = null"], ["W1_AV.rec = { state: 'recording' }", "W1_AV.rec = null"], ["drafts['2'] = 'hello'", "delete drafts['2']"], ["document.getElementById('bc-input').value = 'dictated'", "document.getElementById('bc-input').value = ''"]]) { await x.page.evaluate(on); assert.equal(await free(), false, on); await x.page.evaluate(off); }
  assert.deepEqual(await x.page.evaluate(async () => { const n = W1_RL.writes; const p = fetch('/manifest.json', { method: 'POST', body: '{}' }); const during = W1_RL.writes - n; await p; await null; const q = fetch('/manifest.json'); const read = W1_RL.writes - n; await q; return [during, read, W1_RL.writes - n]; }), [1, 0, 0]); await x.end();
});
test('ON: the window of Meta and the call after it hold the new version back; a word in a search box or a saved setting does not', { skip }, async () => {
  const x = await start(false, true); await wait(400); const free = () => x.page.evaluate(() => w1RlFree());
  await x.page.evaluate(() => { w1HasStoredLogin = () => true; window.alert = () => {}; window.FB = { login: (done) => { window.finish = () => done({ authResponse: { code: 'test-code' } }); } }; W1_LT_PICK.waitMs = 700; launchWhatsAppSignup(); });
  await x.release(); await wait(2000); assert.equal(await x.kept(), true); assert.equal(await x.page.evaluate(() => W1_RL.due), true); await x.page.evaluate(() => { W1_RL.calmMs = 0; window.finish(); }); await wait(300); assert.equal(await x.kept(), true); assert.equal(await free(), false); await wait(2500); assert.equal(await x.kept(), false); await x.end();
  const y = await start(false, true); await wait(400); const ok = await y.page.evaluate(async () => { const type = (e, v) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); W1_RL.touched = 0; }; const f = document.createElement('div'); f.style.cssText = 'position:fixed;top:0;left:0;z-index:99999'; f.innerHTML = '<input id="t-search"><input id="t-set" data-key="ai_name"><input type="checkbox" id="t-tick">'; document.body.appendChild(f); const out = [w1RlFree()]; type(document.getElementById('t-search'), 'word'); out.push(w1RlFree()); const s = document.getElementById('t-set'); type(s, 'Test'); out.push(w1RlFree()); bizLoadedFor = SELLER_CHAT_ID; window.saveBotSetting = saveBotSetting = async () => {}; await saveBizField(s); W1_RL.writes = 0; out.push(w1RlFree()); const t = document.getElementById('t-tick'); t.checked = true; t.dispatchEvent(new Event('input', { bubbles: true })); W1_RL.touched = 0; out.push(w1RlFree()); f.remove(); out.push(w1RlFree()); return out; });
  assert.deepEqual(ok, [true, true, false, true, false, true]); await y.end();
});
