// The app takes a new version only when nothing can be lost (W1_RL). These tests need the service worker, so they open their pages with it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { oldTables } from './old-tables.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = oldTables('index.html', fs.readFileSync(path.join(root, 'index.html'), 'utf8'));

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
      res.end(oldTables(file, fs.readFileSync(file)));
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
  const { page } = await boot({ newPage: () => ctx.newPage() }, w, base); await page.evaluate(() => { window.same = 1; if (typeof W1_RL !== 'undefined') { W1_RL.lookMs = 100; } });
  const release = async () => { sw.version++; await page.evaluate(() => { navigator.serviceWorker.getRegistration().then((r) => { r.update(); }); }); };
  const kept = () => page.evaluate(() => window.same === 1).catch(() => false); return { page, w, release, kept, end: () => ctx.close() };
}
test('switch OFF in the code; the block is ASCII and asks nobody', () => {
  assert.match(html, /const W1_RL = \{ flag: true,/); const js = html.slice(html.indexOf('w1-calm-reload:js:start'), html.indexOf('w1-calm-reload:js:end')); assert.ok(!/[^\x00-\x7f]/.test(js) && !/SUPABASE|webhook|localStorage/.test(js));
});
test('OFF: the first visit reloads once, as before', { skip }, async () => { const x = await start(true, false); await wait(3000); assert.equal(await x.kept(), false); await x.end(); });
test('ON: the first visit does not reload; typed text stays', { skip }, async () => {
  const x = await start(true, true); await x.page.fill('#reply-text', 'typed words'); await wait(3500); assert.equal(await x.page.evaluate(() => !!navigator.serviceWorker.controller), true); assert.equal(await x.kept(), true); assert.equal(await x.page.inputValue('#reply-text'), 'typed words'); await x.end();
});
const bar = (x) => x.page.evaluate(() => { const b = document.getElementById('w1rl'); return b ? b.firstChild.textContent : ''; }).catch(() => 'gone');
test('ON: a page nobody touched takes the new version by itself', { skip }, async () => { const x = await start(false, true); await wait(400); await x.release(); await wait(2500); assert.equal(await x.kept(), false); await x.end(); });
test('ON: a touched page is never loaded again by itself; the bar says it, Later hides it and it comes back, Update loads', { skip }, async () => {
  const x = await start(false, true); await x.page.keyboard.press('Shift'); await x.page.evaluate(() => { currentOrderCart = [{ product_id: 'p', quantity: 1 }]; W1_RL.laterMs = 1500; }); await x.release(); await wait(2500); assert.equal(await x.kept(), true); assert.match(await bar(x), /^A new version is ready\. Text you have not sent/);
  await x.page.click('[data-w1rl=later]'); assert.equal(await bar(x), ''); await wait(400); assert.equal(await x.kept(), true); await x.page.waitForSelector('#w1rl'); const size = await x.page.evaluate(() => { const b = document.getElementById('w1rl').getBoundingClientRect(); return b.left >= 0 && b.right <= window.innerWidth; }); assert.equal(size, true);
  await x.page.click('[data-w1rl=now]'); await wait(3000); assert.equal(await x.kept(), false); await x.end();
});
test('ON: Update waits for a text behind a video, then loads', { skip }, async () => {
  const x = await start(false, true); await x.page.keyboard.press('Shift'); x.w.defaultReceipt = { status: 'sent', afterMs: 4000 }; await sendMedia(x.page, 'video'); await sendText(x.page, 'waiting words'); await x.release(); await x.page.waitForSelector('#w1rl'); await x.page.click('[data-w1rl=now]'); await wait(500); assert.match(await bar(x), /still being sent/); assert.equal(await x.kept(), true);
  await waitFor(() => x.w.reqs.length >= 2); assert.deepEqual(kinds(x.w), ['media', 'text']); await wait(9000); assert.equal(await x.kept(), false); assert.equal(x.w.reqs.length, 2); await x.end();
});
test('ON: the words exist in five languages; only calls that change something count as sending', { skip }, async () => {
  const x = await start(false, true); await wait(400); assert.deepEqual(await x.page.evaluate(() => Object.keys(W1_RL_WORDS).map((l) => { currentLang = l; return ['ready', 'now', 'later', 'wait'].every((k) => w1RlText(k)); })), [true, true, true, true, true]);
  assert.deepEqual(await x.page.evaluate(async () => { const n = W1_RL.writes; const p = fetch('/manifest.json', { method: 'POST', body: '{}' }); const during = W1_RL.writes - n; await p; await null; W1_RL.busyAt = 0; const q = fetch('/manifest.json'); const read = W1_RL.writes - n; await q; return [during, read, W1_RL.writes - n]; }), [1, 0, 0]); await x.end();
});
test('ON: a save of several steps with a pause between them is not cut; a click without a pointer counts as a touch', { skip }, async () => {
  const x = await start(false, true); await wait(400); assert.equal(await x.page.evaluate(() => { document.body.click(); return W1_RL.touched; }), true); await x.release(); await x.page.waitForSelector('#w1rl');
  await x.page.evaluate(() => { const post = (n) => fetch('/manifest.json?' + n, { method: 'POST', body: '{}' }); (async () => { await post(1); await new Promise((r) => setTimeout(r, 900)); sessionStorage.setItem('steps', '1'); await post(2); sessionStorage.setItem('steps', '2'); })(); document.querySelector('[data-w1rl=now]').click(); }); await wait(5000); assert.equal(await x.kept(), false); assert.equal(await x.page.evaluate(() => sessionStorage.getItem('steps')), '2'); await x.end();
});
test('ON: the pages the app asks all the time do not hold Update back; a slow read between two steps of a save does', { skip }, async () => {
  const x = await start(false, true); await wait(400); await x.page.keyboard.press('Shift'); await x.release(); await x.page.waitForSelector('#w1rl');
  const n = await x.page.evaluate(async () => { const at = W1_RL.writes; const out = []; W1_RL.busyAt = 0; for (const u of ['seller-chats-read', 'seller-delivery-marks', 'seller-counts', 'seller-orders-reads']) { fetch('https://sparklly.site/webhook/' + u, { method: 'POST', body: '{}' }).catch(() => {}); out.push(W1_RL.writes - at); } W1_RL.busyAt = Date.now(); const busy = W1_RL.busyAt; await fetch('/manifest.json?s').catch(() => {}); out.push(W1_RL.writes - at, W1_RL.busyAt === busy); W1_RL.steps = 1; return out; }); assert.deepEqual(n, [0, 0, 0, 0, 0, true]);   // a read starts no new wait
  await x.page.evaluate(() => { W1_RL.longestMs = 1000; W1_RL.quietMs = 60000; W1_RL.busyAt = 0; }); await x.page.click('[data-w1rl=now]'); await wait(3500); assert.equal(await x.kept(), false); await x.end();
});
