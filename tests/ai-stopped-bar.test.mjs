// Run with:  node --test tests/ai-stopped-bar.test.mjs
// Red bar while the server has switched the AI off for this shop (switch W1_STOP, default OFF). The settings door is faked; test data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { withDoorQuestion } from './door-question.mjs';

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
    const srv = http.createServer((req, res) => {
      const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f);
      if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' }); res.end(fs.readFileSync(file));
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
  base = 'http://127.0.0.1:' + server.address().port; browser = withDoorQuestion(await chromium.launch());
});
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

const STOP = { at: '2026-12-29T15:30:00Z', reason: 'failed_sends' };
async function open({ flag = true, stopped = STOP, resume = 'ok', size } = {}) {
  const ctl = { stopped, resume, get: 'ok' }; const sent = []; const errors = [];
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: size || { width: 390, height: 780 } });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/*', async (route) => {
    const u = route.request().url(); if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    const json = (status, obj) => route.fulfill({ status, contentType: 'application/json', headers: h, body: JSON.stringify(obj) });
    if (/\/webhook\/seller-customers$/.test(u)) {
      const b = JSON.parse(route.request().postData() || '{}'); if (!String(b.action).startsWith('guard')) return json(200, {});
      sent.push(b);
      if (b.action === 'guardState' && ctl.get === 'hang') return;
      if (b.action === 'guardState') {
        if (ctl.get === 'down') return route.abort();
        const st = ctl.stopped;
        return json(200, st === undefined ? { ok: false, error: 'bad_action' } : st === null ? { ok: true, stopped: false, since: null, reason: null, sentence: '' } : { ok: true, stopped: true, since: st.at, reason: st.reason, sentence: ctl.sentence || '' });
      }
      if (b.action === 'guardResume') {
        if (ctl.resume === 'slow-refused') { await new Promise((r) => setTimeout(r, 700)); return json(200, { ok: false, error: 'save_failed', message: 'Old shop message' }); }
        if (ctl.resume === 'lost') { ctl.stopped = null; return route.abort(); }
        if (ctl.resume === 'refused') return json(200, { ok: false, error: 'save_failed', message: 'Not saved, try later.' });
        ctl.stopped = null; return json(200, { ok: true, message: 'On again.' });
      }
      ctl.sentence = b.sentence; return json(200, { ok: true, message: 'Saved.' });
    }
    return json(200, []);
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(800);
  await page.evaluate((fl) => {
    SELLER_CHAT_ID = 'web_s1'; window.getValidAuthToken = async () => 'made-up-token';
    const l = document.getElementById('login-overlay'); if (l) l.remove(); document.querySelectorAll('[id*="land"], [class*="land-"]').forEach((el) => { el.style.display = 'none'; });
    W1_STOP.flag = fl; document.getElementById('app').style.display = 'flex';
  }, flag);
  await page.waitForTimeout(500);
  const bar = () => page.evaluate(() => { const b = document.getElementById('w1stop-bar'); return b ? b.textContent : null; });
  const top = () => page.evaluate(() => ({ app: document.getElementById('app').getBoundingClientRect().top, bar: (document.getElementById('w1stop-bar') || { offsetHeight: 0 }).offsetHeight, margin: getComputedStyle(document.getElementById('app')).marginTop }));
  return { page, ctl, sent, errors, bar, top };
}

test('switch off (the default): no bar and nothing is asked', { skip }, async () => {
  const src = fs.readFileSync(path.join(root, 'index.html'), 'utf8'); assert.match(src, /const W1_STOP = \{ flag: false,/);
  const { page, sent, bar, errors } = await open({ flag: false });
  await page.evaluate(() => w1StopRead()); await page.waitForTimeout(200);
  assert.equal(await bar(), null); assert.equal(sent.filter((b) => b.action === 'guardState').length, 0); assert.deepEqual(errors, []); await page.close();
});

test('stopped shop: a red bar says it is off, that customers get no answer, since when, why and what to do; it does not cover the app', { skip }, async () => {
  for (const size of [{ width: 390, height: 780 }, { width: 1280, height: 800 }]) {
    const { page, bar, top, errors } = await open({ size });
    const text = await bar(); assert.match(text, /Your AI is OFF\./); assert.match(text, /only one short sentence/); assert.match(text, /Off since .*2026/); assert.match(text, /could not be delivered/); assert.match(text, /answer them yourself/);
    assert.doesNotMatch(text, /still answered/i);
    const t = await top(); assert.ok(t.bar > 40); assert.ok(Math.abs(t.app - t.bar) < 1, 'the app starts under the bar');
    assert.equal(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight), true, 'the page does not scroll');
    assert.equal(await page.evaluate(() => !!document.querySelector('#w1stop-bar .close, #w1stop-bar [aria-label="Close"]')), false);
    assert.deepEqual(errors, []); await page.close();
  }
});

test('not stopped: no bar; a stop that comes later is found, and a failed read never takes the bar away', { skip }, async () => {
  const { page, ctl, bar, top } = await open({ stopped: null });
  assert.equal(await bar(), null); assert.equal((await top()).margin, '0px');
  ctl.stopped = { at: 'not a time', reason: 'something_new' }; await page.evaluate(() => w1StopRead());
  const text = await bar(); assert.match(text, /Your AI is OFF/); assert.doesNotMatch(text, /since|Invalid/);
  ctl.get = 'down'; await page.evaluate(() => w1StopRead()); assert.notEqual(await bar(), null);
  await page.close();
});

test('the owner turns the AI on again with one tap; the bar leaves only when the server says so', { skip }, async () => {
  for (const resume of ['ok', 'lost', 'refused']) {
    const { page, sent, bar, top } = await open({ resume });
    await page.click('#w1stop-on'); await page.click('#w1stop-no'); assert.equal(sent.filter((b) => b.action === 'guardResume').length, 0, 'No sends nothing');
    await page.click('#w1stop-on'); await page.click('#w1stop-yes'); await page.waitForTimeout(700);
    assert.equal(sent.filter((b) => b.action === 'guardResume').length, 1);
    if (resume === 'refused') { assert.match(await bar(), /Not saved, try later/); assert.equal(await page.evaluate(() => document.getElementById('w1stop-on').disabled), false); }
    else { assert.equal(await bar(), null); assert.equal((await top()).margin, '0px'); }
    await page.close();
  }
});

test('Arabic browser: right to left, Arabic words; signing out removes the bar', { skip }, async () => {
  const { page, bar } = await open({});
  await page.evaluate(() => { Object.defineProperty(navigator, 'language', { get: () => 'ar-IQ' }); w1StopRender(); });
  assert.match(await bar(), /\u0627\u0644\u0630\u0643\u0627\u0621/); assert.equal(await page.evaluate(() => document.getElementById('w1stop-bar').dir), 'rtl');
  await page.evaluate(() => { document.getElementById('app').style.display = 'none'; }); await page.waitForTimeout(100);
  assert.equal(await bar(), null); await page.close();
});

test('the bar never covers a full screen or its close button, nor the admin bar at the bottom', { skip }, async () => {
  for (const size of [{ width: 390, height: 780 }, { width: 1280, height: 800 }]) {
    const { page } = await open({ size });
    const hit = (sel) => page.evaluate((q) => { const r = document.querySelector(q).getBoundingClientRect(); const e = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!e && !e.closest('#w1stop-bar'); }, sel);
    assert.equal(await page.evaluate(() => { const b = document.getElementById('w1stop-bar').getBoundingClientRect(); return !!document.elementFromPoint(b.x + 5, b.y + 5).closest('#w1stop-bar'); }), true, 'the bar is seen');
    await page.evaluate(() => { document.getElementById('profile-overlay').classList.add('open'); }); await page.waitForTimeout(500);
    assert.equal(await hit('#profile-close'), true);
    await page.evaluate(() => { document.getElementById('profile-overlay').classList.remove('open'); document.body.classList.add('w1-adm'); w1StopRender(); });
    assert.equal(await page.evaluate(() => Math.round(document.getElementById('app').getBoundingClientRect().bottom)), size.height - 56);
    await page.close();
  }
});

test('an answer without the field, a hung answer and another shop\'s late answer change nothing wrongly', { skip }, async () => {
  const { page, ctl, bar, sent } = await open({});
  ctl.stopped = undefined; await page.evaluate(() => w1StopRead(true)); assert.notEqual(await bar(), null);
  ctl.stopped = { at: '2026-12-29T15:30:00Z', reason: '' }; ctl.get = 'hang';
  await page.evaluate(() => { W1_STOP.waitMs = 800; w1StopRead(true); }); await page.click('#w1stop-on'); await page.click('#w1stop-yes'); await page.waitForTimeout(200);
  assert.equal(sent.filter((b) => b.action === 'guardResume').length, 1, 'the tap is sent at once');
  await page.waitForTimeout(1600); assert.equal(await page.evaluate(() => document.getElementById('w1stop-on').disabled), false);
  assert.match(await bar(), /still off/);
  await page.evaluate(() => { SELLER_CHAT_ID = 'web_other'; w1StopRead(true); }); await page.waitForTimeout(100);
  assert.equal(await bar(), null, 'the other shop never sees this bar');
  await page.close();
});

test('her own sentence for customers: shown, typed without being wiped by a refresh, saved', { skip }, async () => {
  const { page, sent, bar } = await open({});
  await page.click('#w1stop-edit'); await page.fill('#w1stop-text', 'Test sentence'); await page.evaluate(() => w1StopRead(true)); await page.waitForTimeout(300);
  assert.equal(await page.inputValue('#w1stop-text'), 'Test sentence');
  await page.click('#w1stop-save'); await page.waitForTimeout(400);
  assert.equal(sent.find((b) => b.action === 'guardSentence').sentence, 'Test sentence'); assert.match(await bar(), /Saved\./);
  await page.click('#w1stop-edit'); assert.equal(await page.inputValue('#w1stop-text'), 'Test sentence'); await page.click('#w1stop-cancel');
  await page.close();
});

test('typing survives a failed save and a refresh; a late refusal never reaches another shop', { skip }, async () => {
  const { page, ctl, bar } = await open({ size: { width: 360, height: 340 } });
  await page.click('#w1stop-edit'); await page.click('#w1stop-text');
  await page.evaluate(() => { W1_STOP.note = 'Test note'; W1_STOP.busy = true; w1StopRender(); W1_STOP.busy = false; w1StopRender(); });
  await page.click('#w1stop-text'); await page.evaluate(async () => { window.dispatchEvent(new Event('resize')); await w1StopRead(true); });
  assert.equal(await page.evaluate(() => document.activeElement.id), 'w1stop-text');
  assert.equal(await page.evaluate(() => Math.abs(parseFloat(document.body.style.getPropertyValue('--w1stop-h')) - document.getElementById('w1stop-bar').offsetHeight) < 1), true);
  await page.evaluate(() => { document.getElementById('w1stop-cancel').click(); });
  ctl.resume = 'slow-refused'; await page.evaluate(() => { document.getElementById('w1stop-on').click(); document.getElementById('w1stop-yes').click(); SELLER_CHAT_ID = 'web_other'; w1StopRead(true); });
  await page.waitForTimeout(1500); assert.doesNotMatch((await bar()) || '', /Old shop message/);
  await page.close();
});
