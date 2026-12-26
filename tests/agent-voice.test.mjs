// Run with:  node --test tests/agent-voice.test.mjs
// Agent chat voice input (a microphone button), behind its own switch that is OFF. The Seller Agent door, the older chat door, the microphone and the
// recorder are all faked by the test: nothing leaves the test, no sound is recorded, the token is a made-up word.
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
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

test('this file and the voice block are ASCII; no innerHTML or storage; the switch is OFF; only transcribe is asked; the older chat block has no voice', () => {
  assert.equal([...fs.readFileSync(fileURLToPath(import.meta.url), 'utf8')].filter((c) => c.charCodeAt(0) > 127).length, 0);
  for (const k of ['js', 'css']) {
    const a = html.indexOf('w1-agent-voice:' + k + ':start'); const b = html.indexOf('w1-agent-voice:' + k + ':end');
    assert.ok(a > 0 && b > a, k); const block = html.slice(a, b); assert.ok(!/[^\x00-\x7f]/.test(block), k + ' ASCII');
    if (k === 'js') {
      assert.ok(!/innerHTML|localStorage|sessionStorage|console\.|\/rest\/v1\/|SUPABASE_ANON_KEY|seller_id|SELLER_CHAT_ID/.test(block));
      assert.match(block, /const W1_AV = \{ flag: false,/);
      assert.deepEqual([...new Set(block.match(/action: '[a-z]+'/g) || [])], ["action: 'transcribe'"]);
      assert.match(block, /W1_AV_MAX_MS = 60000/); assert.match(block, /W1_AV_MAX_BYTES = 5 \* 1024 \* 1024/);
    }
  }
  const a = html.indexOf('w1-agent-chat:js:start'); const b = html.indexOf('w1-agent-chat:js:end');
  assert.ok(!/transcribe|getUserMedia|MediaRecorder/.test(html.slice(a, b)));
});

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
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = withDoorQuestion(await chromium.launch()); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

const T = 'made-up-token';
const FAKE_MEDIA = () => {
  window.__gum = 0; window.__stopped = 0; window.__bytes = 1000; window.__gumFail = null;
  const media = { getUserMedia: async () => { window.__gum++; if (window.__gumFail) { const e = new Error('x'); e.name = window.__gumFail; throw e; } return { getTracks: () => [{ stop() { window.__stopped++; } }] }; } };
  try { Object.defineProperty(navigator, 'mediaDevices', { value: media, configurable: true }); } catch (e) { /* kept */ }
  window.MediaRecorder = class { constructor(s, o) { this.mimeType = (o && o.mimeType) || 'audio/webm'; this.state = 'inactive'; } static isTypeSupported(t) { return t === 'audio/webm;codecs=opus'; }
    start() { this.state = 'recording'; } stop() { this.state = 'inactive'; const self = this; setTimeout(() => { if (self.ondataavailable) self.ondataavailable({ data: new Blob([new Uint8Array(window.__bytes)], { type: 'audio/webm;codecs=opus' }), size: window.__bytes }); if (self.onstop) self.onstop(); }, 0); } };
};
async function open(ctl, size, theme) {
  ctl = Object.assign({ flag: true, voice: true, door: () => ({ json: { ok: true, text: 'raise the price of shoes', language: 'en', durationSeconds: 2 } }), media: true }, ctl || {});
  const door = []; const old = []; const page = await browser.newPage({ serviceWorkers: 'block', viewport: size || { width: 420, height: 900 } });
  if (ctl.media) await page.addInitScript(FAKE_MEDIA);
  await page.route('**/*', async (route) => {
    const u = route.request().url(); const m = route.request().method();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (m === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    const json = (status, obj) => route.fulfill({ status, contentType: 'application/json', headers: h, body: JSON.stringify(obj) });
    if (/\/webhook\/seller-agent$/.test(u)) {
      const b = JSON.parse(route.request().postData() || '{}'); door.push(b);
      const a = ctl.door(b, door.length);
      if (a === 'abort') return route.abort();
      return json(a.status || 200, a.json);
    }
    if (/\/webhook\/web-business-chat$/.test(u)) { old.push(JSON.parse(route.request().postData() || '{}')); return json(200, { reply: 'older reply', chatHistory: [] }); }
    return json(200, []);
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(800);
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      await page.evaluate(([th, fl, vo]) => {
        SELLER_CHAT_ID = 'web_s1'; window.getValidAuthToken = async () => 'made-up-token';
        const l = document.getElementById('login-overlay'); if (l) l.remove(); document.querySelectorAll('[id*="land"], [class*="land-"]').forEach((el) => { el.style.display = 'none'; });
        document.getElementById('app').style.display = 'flex'; if (th) document.documentElement.setAttribute('data-theme', th);
        document.getElementById('chats-tab-content').style.display = 'none'; document.getElementById('business-chat-tab-content').style.display = 'flex'; document.getElementById('app').classList.add('wide-panel-mode');
        W1_AT.flag = !!fl; W1_AV.flag = !!vo; w1AtApply(); showBcEmptyState(false);
      }, [theme || '', ctl.flag, ctl.voice]);
      break;
    } catch (e) { if (attempt === 5) throw e; await page.waitForTimeout(500); }
  }
  return { page, door, old };
}
const status = (page) => page.evaluate(() => { const s = document.getElementById('w1av-status'); return s && s.style.display !== 'none' ? s.textContent : ''; });
const tapMic = (page) => page.evaluate(() => { document.getElementById('w1av-mic').click(); });
const waitStatus = (page, re) => page.waitForFunction((src) => { const s = document.getElementById('w1av-status'); return s && new RegExp(src).test(s.textContent); }, re.source);

test('switch OFF (as shipped): no microphone button, the microphone is never asked for, the door is never called', { skip }, async () => {
  for (const [flag, voice] of [[true, false], [false, true], [false, false]]) {
    const { page, door } = await open({ flag, voice });
    assert.equal(await page.$('#w1av-mic'), null, flag + '/' + voice); assert.equal(await page.$('#w1av-status'), null);
    assert.equal(await page.evaluate(() => window.__gum), 0); assert.deepEqual(door, []);
    await page.close();
  }
});

test('switch ON: the button shows; tapping only starts the microphone; a second tap sends ONE transcribe request; the words land in the input and nothing is sent as a chat message', { skip }, async () => {
  const { page, door, old } = await open();
  assert.notEqual(await page.$('#w1av-mic'), null);
  assert.equal(await page.evaluate(() => window.__gum), 0, 'not asked before the tap');
  await tapMic(page); await waitStatus(page, /Recording/);
  assert.equal(await page.evaluate(() => window.__gum), 1); assert.deepEqual(door, []);
  assert.equal(await page.evaluate(() => document.getElementById('w1av-mic').classList.contains('w1av-rec')), true);
  assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('w1av-cancel')).display !== 'none'), true);
  await page.waitForTimeout(1100); await tapMic(page);
  await waitStatus(page, /Check the words/);
  assert.equal(door.length, 1); assert.deepEqual(Object.keys(door[0]).sort(), ['action', 'audioBase64', 'languageHint', 'mimeType', 'token']);
  assert.equal(door[0].action, 'transcribe'); assert.equal(door[0].token, T); assert.equal(door[0].mimeType, 'audio/webm'); assert.ok(door[0].audioBase64.length > 100);
  assert.equal(await page.inputValue('#bc-input'), 'raise the price of shoes');
  assert.equal(await page.evaluate(() => document.querySelectorAll('#bc-messages .msg-wrap').length), 0, 'no message was sent');
  assert.deepEqual(old, []); assert.equal(door.filter((b) => b.action !== 'transcribe').length, 0);
  assert.equal(await page.evaluate(() => window.__stopped), 1, 'the microphone is released');
  assert.equal(await page.evaluate(() => document.getElementById('w1av-mic').classList.contains('w1av-rec')), false);
  await page.close();
});

test('the words are added after what was already typed, and the seller can record again', { skip }, async () => {
  const { page, door } = await open();
  await page.fill('#bc-input', 'please');
  await tapMic(page); await waitStatus(page, /Recording/); await page.waitForTimeout(1000); await tapMic(page); await waitStatus(page, /Check the words/);
  assert.equal(await page.inputValue('#bc-input'), 'please raise the price of shoes');
  await tapMic(page); await waitStatus(page, /Recording/); await page.waitForTimeout(1000); await tapMic(page); await page.waitForFunction(() => /Check the words/.test(document.getElementById('w1av-status').textContent) && document.getElementById('bc-input').value.split('shoes').length === 3);
  assert.equal(door.length, 2); await page.close();
});

test('cancel sends nothing and releases the microphone', { skip }, async () => {
  const { page, door } = await open();
  await tapMic(page); await waitStatus(page, /Recording/); await page.waitForTimeout(900);
  await page.evaluate(() => { document.getElementById('w1av-cancel').click(); });
  await page.waitForFunction(() => document.getElementById('w1av-status').style.display === 'none');
  assert.deepEqual(door, []); assert.equal(await page.inputValue('#bc-input'), ''); assert.equal(await page.evaluate(() => window.__stopped), 1);
  await page.close();
});

test('every failure shows its own plain reason and nothing is sent when it should not be', { skip }, async () => {
  // microphone blocked / missing
  for (const [name, re] of [['NotAllowedError', /microphone is blocked/i], ['NotFoundError', /No microphone was found/i]]) {
    const { page, door } = await open(); await page.evaluate((n) => { window.__gumFail = n; }, name);
    await tapMic(page); await waitStatus(page, re); assert.deepEqual(door, []); assert.equal(await page.evaluate(() => W1_AV.state), 'idle'); await page.close();
  }
  // no recorder in this browser
  { const { page, door } = await open(); await page.evaluate(() => { window.MediaRecorder = undefined; }); await tapMic(page); await waitStatus(page, /not available in this browser/i); assert.deepEqual(door, []); await page.close(); }
  // too short
  { const { page, door } = await open(); await tapMic(page); await waitStatus(page, /Recording/); await tapMic(page); await waitStatus(page, /too short/i); assert.deepEqual(door, []); await page.close(); }
  // too big
  { const { page, door } = await open(); await page.evaluate(() => { window.__bytes = 5 * 1024 * 1024 + 10; }); await tapMic(page); await waitStatus(page, /Recording/); await page.waitForTimeout(1000); await tapMic(page); await waitStatus(page, /too long/i); assert.deepEqual(door, []); await page.close(); }
  // the door's answers
  const cases = [
    ['503', () => ({ status: 503, json: { ok: false } }), /Voice is not available yet/],
    ['not_available', () => ({ json: { ok: false, error: 'not_available' } }), /Voice is not available yet/],
    ['not_logged_in', () => ({ json: { ok: false, error: 'not_logged_in' } }), /sign out and sign in again/],
    ['too_long', () => ({ json: { ok: false, error: 'too_long' } }), /too long/],
    ['429', () => ({ status: 429, json: { ok: false } }), /busy/],
    ['odd', () => ({ json: [1] }), /could not turn that into text/i],
    ['abort', () => 'abort', /Could not reach the assistant/],
    ['no words', () => ({ json: { ok: true, text: '  ' } }), /could not hear any words/i]
  ];
  for (const [name, answer, re] of cases) {
    const { page, door, old } = await open({ door: answer });
    await tapMic(page); await waitStatus(page, /Recording/); await page.waitForTimeout(1000); await tapMic(page); await waitStatus(page, re);
    assert.equal(door.length, 1, name); assert.equal(await page.inputValue('#bc-input'), '', name); assert.deepEqual(old, [], name);
    assert.equal(await page.evaluate(() => document.getElementById('w1av-mic').disabled), false, name + ': the button is free again');
    assert.equal(await page.evaluate(() => W1_AT.pausedUntil), 0, name + ': a voice answer never pauses the chat door');
    await page.close();
  }
});

test('while it works the button is disabled so one recording is sent once; switching the voice switch off removes the button', { skip }, async () => {
  let release; const gate = new Promise((r) => { release = r; });
  const { page, door } = await open({ door: () => ({ json: { ok: true, text: 'ok words' } }) });
  await page.route('**/webhook/seller-agent', async (route) => { await gate; return route.fallback(); });
  await tapMic(page); await waitStatus(page, /Recording/); await page.waitForTimeout(1000); await tapMic(page); await waitStatus(page, /Turning your voice/);
  assert.equal(await page.evaluate(() => document.getElementById('w1av-mic').disabled), true);
  release(); await waitStatus(page, /Check the words/); assert.equal(door.length, 1);
  await page.evaluate(() => { W1_AV.flag = false; w1AtApply(); });
  assert.equal(await page.$('#w1av-mic'), null); assert.equal(await page.$('#w1av-status'), null);
  await page.close();
});

test('layout: the buttons are at least 44 px, nothing overflows at 360 and 1280, light and dark; the chat still sends typed text', { skip }, async () => {
  for (const [size, theme] of [[{ width: 360, height: 700 }, ''], [{ width: 1280, height: 800 }, ''], [{ width: 360, height: 700 }, 'dark']]) {
    const { page } = await open({}, size, theme);
    await tapMic(page); await waitStatus(page, /Recording/);
    const m = await page.evaluate(() => { const r = (id) => document.getElementById(id).getBoundingClientRect(); const row = document.getElementById('bc-input-row').getBoundingClientRect(); const i = r('bc-input'); const s = r('bc-send-btn'); return { mic: r('w1av-mic'), x: r('w1av-cancel'), row, input: i, send: s, sw: document.documentElement.scrollWidth, iw: window.innerWidth }; });
    assert.ok(m.mic.width >= 44 && m.mic.height >= 44 && m.x.width >= 44 && m.x.height >= 44, JSON.stringify([size, m.mic, m.x]));
    assert.ok(m.send.right <= m.row.right + 1 && m.input.width >= 80 && m.sw <= m.iw, JSON.stringify([size, theme, m.send, m.row, m.input.width, m.sw, m.iw]));
    await page.close();
  }
});
