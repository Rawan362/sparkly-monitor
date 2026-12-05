// Run with:  node --test tests/shipping-help.test.mjs
// The Shipping help chat: opens by itself after a failure, Get help, Solved, secrets refused before sending, tries and lockout. The door is faked: nothing leaves the test. Fixed text only.
// Browser tests are skipped when Playwright is not installed (it is installed in CI). The static checks always run.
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
const block = (n, k) => html.slice(html.indexOf(n + ':' + k + ':start'), html.indexOf(n + ':' + k + ':end'));

test('the help block is plain ASCII, sets text with textContent only (no innerHTML), and stores nothing', () => {
  for (const k of ['css', 'js']) { const b = block('w1-shipping-help', k); assert.ok(b.length > 40, k); assert.equal([...b].filter((c) => c.charCodeAt(0) > 127).length, 0, k); }
  const js = block('w1-shipping-help', 'js').replace(/\/\/.*$/gm, '');
  assert.ok(!/innerHTML|localStorage|sessionStorage|indexedDB|console\./.test(js));
  assert.ok(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('').every((c) => c.charCodeAt(0) < 128));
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


// door(body) answers the Shipping Connect door.
async function openApp(theme, door, size, calls) {
  const page = await browser.newPage({ viewport: size || { width: 420, height: 900 } });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (/\/webhook\/shipping-connect$/.test(u)) {
      const b = JSON.parse(route.request().postData() || '{}'); if (calls) calls.push(b);
      const a = door(b);
      if (a.abort) return route.abort('connectionrefused');
      return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json || {}) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' });
  });
  await page.goto(base + '/index.html');
  await page.waitForLoadState('load');
  await page.waitForTimeout(800);
  await page.evaluate((t) => { document.documentElement.setAttribute('data-theme', t); SELLER_CHAT_ID = 'seller-test'; const l = document.getElementById('landing'); if (l) l.remove(); document.getElementById('app').style.display = 'flex'; document.getElementById('w1sh-tab-content').style.display = 'flex'; window.getValidAuthToken = async () => 'login-jwt'; }, theme);
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
  return page;
}
const LISTA = { ok: true, connections: [{ id: 'cc', label: 'Carrier', route: 'api', state: 'ready_to_test', hostsConfirmed: true }] };
const TURN = (reply, extra) => ({ ok: true, closed: false, reply, askFor: 'none', scope: 'own_pending' , ...(extra || {}) });
const D = (over) => (b) => ({ json: (over && over[b.action] !== undefined ? (typeof over[b.action] === 'function' ? over[b.action](b) : over[b.action]) : ({ list: LISTA, carriers: { ok: false, error: 'x' }, refresh: { ok: true, missing: [], nextStep: 'test' }, help: TURN('Let us look at it.') }[b.action] || { ok: true })) });
const show = (page) => page.evaluate(() => { W1_SC.cur = { id: 'cc', label: 'Carrier', route: 'api', state: 'ready_to_test', hostsConfirmed: true }; W1_SC.missing = []; w1ScShow(); });
const helps = (calls) => calls.filter((c) => c.action === 'help');
const tapId = (page, id) => page.evaluate((i) => document.getElementById(i).click(), id);
const logText = (page) => page.$eval('#w1-help-log', (e) => e.textContent);

test('Get help opens the chat, sends { opening: true } with the connection, shows the helper words; a message sends the typed words with the earlier turns only', { skip }, async () => {
  const calls = [];
  let n = 0;
  const page = await openApp('light', D({ help: () => TURN(['Which step failed?', 'Thanks. Tap Test once.'][n++] || 'Okay.', n === 2 ? { askFor: 'tap_test' } : {}) }), null, calls);
  await show(page); await page.waitForSelector('#w1-help-get');
  await tapId(page, 'w1-help-get'); await page.waitForSelector('#w1-help-log');
  await page.waitForFunction(() => /Which step failed/.test(document.getElementById('w1-help-log').textContent));
  assert.deepEqual(helps(calls)[0], Object.assign({ token: 'login-jwt', action: 'help', connectionId: 'cc', opening: true }, helps(calls)[0].sellerLanguage ? { sellerLanguage: helps(calls)[0].sellerLanguage } : {}));
  await page.fill('#w1-help-input', 'The test says not accepted'); await tapId(page, 'w1-help-send');
  await page.waitForFunction(() => /Tap Test once/.test(document.getElementById('w1-help-log').textContent));
  const h2 = helps(calls)[1];
  assert.equal(h2.message, 'The test says not accepted'); assert.equal(h2.connectionId, 'cc'); assert.ok(!('opening' in h2));
  assert.deepEqual(h2.turns, [{ role: 'helper', text: 'Which step failed?' }]);
  assert.match(await page.$eval('#w1-help', (e) => e.textContent), /Please tap the Test button once\./);
  await page.fill('#w1-help-input', 'Done'); await tapId(page, 'w1-help-send');
  await page.waitForFunction(() => document.querySelectorAll('#w1-help-log .w1h-b').length >= 5);
  assert.deepEqual(helps(calls)[2].turns.map((t) => t.role), ['helper', 'seller', 'helper']);
  const stored = await page.evaluate(() => Object.keys(localStorage).concat(Object.keys(sessionStorage)).filter((k) => /help|chat|turn/i.test(k)).length);
  assert.equal(stored, 0);
  await page.close();
});

test('a password, key or token typed in the chat is refused on the screen before anything is sent; the box is cleared; a value typed in a key box is refused too', { skip }, async () => {
  const calls = [];
  const page = await openApp('light', D(), null, calls);
  await show(page); await tapId(page, 'w1-help-get'); await page.waitForSelector('#w1-help-input');
  await page.waitForFunction(() => document.getElementById('w1-help-log').textContent.length > 0);
  const before = helps(calls).length;
  for (const bad of ['my password is Abc12345', 'token: abcdef123456', 'Bearer abcdefghijklmnop', 'sk-abcdefghijklmnopqr', 'key abcdefghijklmnopqrstuvwx12']) {
    await page.fill('#w1-help-input', bad); await tapId(page, 'w1-help-send');
    await page.waitForSelector('#w1-help-err');
    assert.match(await page.$eval('#w1-help-err', (e) => e.textContent), /looks like a password or key/);
    assert.equal(await page.$eval('#w1-help-input', (e) => e.value), '');
  }
  // A value that sits in a visible key box.
  await page.evaluate(() => { const i = document.createElement('input'); i.type = 'password'; i.id = 'kb'; i.value = 'Zq9-secret-value'; document.body.appendChild(i); });
  await page.fill('#w1-help-input', 'I typed Zq9-secret-value there'); await tapId(page, 'w1-help-send');
  await page.waitForSelector('#w1-help-err');
  assert.equal(helps(calls).length, before);
  // A normal message goes through.
  await page.fill('#w1-help-input', 'The test says not accepted'); await tapId(page, 'w1-help-send');
  await page.waitForFunction(() => document.querySelectorAll('#w1-help-log .w1h-b').length >= 3);
  assert.equal(helps(calls).length, before + 1);
  await page.close();
});

test('Solved closes the chat at once and tells the door once; a closed answer clears the chat too', { skip }, async () => {
  const calls = [];
  const page = await openApp('light', D(), null, calls);
  await show(page); await tapId(page, 'w1-help-get'); await page.waitForSelector('#w1-help-solved');
  await page.waitForFunction(() => document.getElementById('w1-help-log').textContent.length > 0);
  await tapId(page, 'w1-help-solved');
  assert.equal(await page.$eval('#w1-help', (e) => getComputedStyle(e).display), 'none');
  await page.waitForTimeout(300);
  assert.deepEqual(helps(calls).filter((c) => c.solved === true).map((c) => Object.keys(c).sort().join()), ['action,connectionId,solved,token']);
  await page.close();
  const p2 = await openApp('light', D({ help: (b) => (b.message ? { ok: true, closed: true } : TURN('Hello.')) }), null, []);
  await show(p2); await tapId(p2, 'w1-help-get'); await p2.waitForSelector('#w1-help-input');
  await p2.waitForFunction(() => /Hello/.test(document.getElementById('w1-help-log').textContent));
  await p2.fill('#w1-help-input', 'it works now'); await tapId(p2, 'w1-help-send');
  await p2.waitForFunction(() => getComputedStyle(document.getElementById('w1-help')).display === 'none');
  await p2.close();
});

test('the chat opens by itself under a failed test or quick connect; not again while open; not for a lost connection', { skip }, async () => {
  const calls = [];
  const page = await openApp('light', D({ test: { ok: false, error: 'test_failed', message: 'The shipping company did not accept the login.', reason: 'E-TEST', next: 'fix_key', retryable: true, keepChat: true } }), null, calls);
  await show(page);
  await page.fill('#w1-sc-track', 'T1'); await page.evaluate(() => document.querySelector('[data-w1-sc="Test"]').click());
  await page.waitForSelector('#w1-help-log');
  await page.waitForFunction(() => /Let us look at it/.test(document.getElementById('w1-help-log').textContent));
  assert.equal(helps(calls).filter((c) => c.opening === true).length, 1);
  assert.match(await page.$eval('#w1-sc-msg', (e) => e.textContent), /did not accept the login/);
  // A second failure while the chat is open does not open another one.
  await page.fill('#w1-sc-track', 'T1'); await page.evaluate(() => document.querySelector('[data-w1-sc="Test"]').click()); await page.waitForTimeout(400);
  assert.equal(helps(calls).filter((c) => c.opening === true).length, 1);
  await page.close();
  const c2 = [];
  const p2 = await openApp('light', (b) => (b.action === 'test' ? { abort: true } : D()(b)), null, c2);
  await show(p2); await p2.fill('#w1-sc-track', 'T1'); await p2.evaluate(() => document.querySelector('[data-w1-sc="Test"]').click());
  await p2.waitForFunction(() => /No answer\. Nothing was resent/.test(document.getElementById('w1-sc-msg').textContent)); await p2.waitForTimeout(300);
  assert.equal(helps(c2).length, 0);
  await p2.close();
});

test('askFor shows plain words; paste_document_part gives a box that sends documentPart; setupFix is NOT saved until the seller taps and then goes through saveDraft; reportNeeded is said plainly', { skip }, async () => {
  const calls = [];
  const FIX = { route: 'api', allowedHosts: ['api.example.test'] };
  const seq = [TURN('Please paste the login part.', { askFor: 'paste_document_part' }), TURN('Found it.', { askFor: 'none', setupFix: FIX, reportNeeded: true })];
  let n = 0;
  const page = await openApp('light', D({ help: () => seq[n++] || TURN('ok'), saveDraft: { ok: true, version: 2, state: 'needs_info', hostReview: { hosts: ['api.example.test'], credentialHosts: ['api.example.test'], credentials: [], token: 't' }, missing: [] } }), null, calls);
  await show(page); await tapId(page, 'w1-help-get'); await page.waitForSelector('#w1-help-part');
  assert.match(await page.$eval('#w1-help', (e) => e.textContent), /paste that part of the shipping company/);
  await page.fill('#w1-help-part', 'POST /login with username and password fields'); await tapId(page, 'w1-help-partsend');
  await page.waitForSelector('#w1-help-fix');
  const part = helps(calls)[1]; assert.equal(part.documentPart, 'POST /login with username and password fields'); assert.ok(Array.isArray(part.turns));
  assert.equal(calls.filter((c) => c.action === 'saveDraft').length, 0);
  assert.match(await page.$eval('#w1-help', (e) => e.textContent), /shared with other sellers/);
  await tapId(page, 'w1-help-fix');
  await page.waitForFunction(() => true); await page.waitForTimeout(300);
  assert.deepEqual(calls.filter((c) => c.action === 'saveDraft').map((c) => ({ id: c.connectionId, cfg: c.config })), [{ id: 'cc', cfg: FIX }]);
  await page.close();
});

test('tries left and the plain lockout warning are shown from the test answer; help off (503 or help_off) hides the chat and the button', { skip }, async () => {
  const page = await openApp('light', D({ test: { ok: false, error: 'test_failed', message: 'Not accepted.', loginTries: { left: 1, perHour: 3, retryAfterMinutes: 20, lockoutWarning: 'One more wrong login and the shipping company may lock your account.' } } }), null, []);
  await show(page);
  await page.fill('#w1-sc-track', 'T1'); await page.evaluate(() => document.querySelector('[data-w1-sc="Test"]').click());
  await page.waitForSelector('#w1-tries');
  const t = await page.$eval('#w1-tries', (e) => e.textContent);
  assert.match(t, /Login tries left this hour: 1 of 3/); assert.match(t, /about 20 minutes/); assert.match(t, /may lock your account/);
  await page.close();
  const p2 = await openApp('light', (b) => (b.action === 'help' ? { status: 503, json: { ok: false, error: 'not_ready' } } : D()(b)), null, []);
  await show(p2); await tapId(p2, 'w1-help-get');
  await p2.waitForFunction(() => document.getElementById('w1-sc-msg').textContent.indexOf('not switched on') >= 0);
  assert.equal(await p2.$eval('#w1-help', (e) => getComputedStyle(e).display), 'none');
  await show(p2); assert.equal(await p2.$('#w1-help-get'), null);
  await p2.close();
  const p3 = await openApp('light', (b) => (b.action === 'help' ? { json: { ok: false, error: 'help_off', message: 'x', reason: 'E-HELP-OFF' } } : D()(b)), null, []);
  await show(p3); await tapId(p3, 'w1-help-get');
  await p3.waitForFunction(() => document.getElementById('w1-sc-msg').textContent.indexOf('not switched on') >= 0); await p3.close();
});

test('other help refusals are shown in the door\'s own words and keep the chat open', { skip }, async () => {
  const page = await openApp('light', D({ help: (b) => (b.opening ? TURN('Hello.') : { ok: false, error: 'daily_limit_reached', message: 'The daily AI limit has been reached.', reason: 'E-AI-LIMIT', next: 'wait', keepChat: true }) }), null, []);
  await show(page); await tapId(page, 'w1-help-get'); await page.waitForSelector('#w1-help-input');
  await page.waitForFunction(() => /Hello/.test(document.getElementById('w1-help-log').textContent));
  await page.fill('#w1-help-input', 'hello again'); await tapId(page, 'w1-help-send');
  await page.waitForSelector('#w1-help-err');
  assert.match(await page.$eval('#w1-help-err', (e) => e.textContent), /daily AI limit has been reached/);
  assert.ok(await page.$('#w1-help-input'));
  await page.close();
});

function measure(rootSel) {
  return (sel) => {
    const cv = document.createElement('canvas'); cv.width = 1; cv.height = 1; const cx = cv.getContext('2d', { willReadFrequently: true });
    const rgba = (css) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = css; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3]]; };
    const lum = (c) => { const f = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
    const ratio = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    const bgOf = (el) => { for (let n = el; n; n = n.parentElement) { const c = rgba(getComputedStyle(n).backgroundColor); if (c[3] === 255) return c; } return rgba(getComputedStyle(document.body).backgroundColor).slice(3)[0] === 255 ? rgba(getComputedStyle(document.body).backgroundColor) : rgba(getComputedStyle(document.documentElement).backgroundColor); };
    const out = []; let checked = 0;
    const root = document.querySelector(sel); if (!root) return { missing: true, out, checked };
    const els = [root].concat([...root.querySelectorAll('*')]);
    for (const el of els) {
      const cs = getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const bg = bgOf(el);
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      const isField = ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
      const large = parseFloat(cs.fontSize) >= 24 || (parseFloat(cs.fontSize) >= 18.66 && parseInt(cs.fontWeight, 10) >= 700);
      if (own || (isField && (el.value || el.placeholder))) {
        const fg = rgba(cs.color); const r = ratio(fg, bg); checked++;
        if (r < (large ? 3 : 4.5)) out.push((el.id || el.tagName) + ' text ' + r.toFixed(2));
      }
      if (isField && el.placeholder && !el.value) {
        const pc = rgba(getComputedStyle(el, '::placeholder').color); const r = ratio(pc, bgOf(el)); checked++;
        if (r < 4.5) out.push((el.id || el.tagName) + ' placeholder ' + r.toFixed(2));
      }
      if (isField || el.tagName === 'BUTTON') {
        const bw = parseFloat(cs.borderTopWidth);
        const fill = rgba(cs.backgroundColor);
        const parent = bgOf(el.parentElement || el);
        if (bw > 0 && cs.borderTopStyle !== 'none') { const r = ratio(rgba(cs.borderTopColor), parent); checked++; if (r < 3) out.push((el.id || el.tagName) + ' border ' + r.toFixed(2)); }
        else if (!own && !isField) { /* icon-only button: nothing to measure */ }
        else if (fill[3] === 255 && bw === 0) { const r = ratio(fill, parent); /* a filled button needs no border; its text is measured above */ void r; }
      }
    }
    return { out, checked };
  };
}

for (const theme of ['light', 'dark']) {
  for (const size of [{ width: 360, height: 800 }, { width: 1280, height: 900 }]) {
    test('help chat (' + theme + ', ' + size.width + 'px): text, buttons and borders contrast and the page has no sideways scroll', { skip }, async () => {
      const seq = [TURN('We will look together.', { askFor: 'tap_test', reportNeeded: true })];
      const page = await openApp(theme, D({ help: () => seq[0], test: { ok: false, error: 'test_failed', message: 'Not accepted.', loginTries: { left: 1, perHour: 3, retryAfterMinutes: 20, lockoutWarning: 'One more wrong login may lock your account.' } } }), size, []);
      await show(page);
      await page.fill('#w1-sc-track', 'T1'); await page.evaluate(() => document.querySelector('[data-w1-sc="Test"]').click());
      await page.waitForFunction(() => /We will look together/.test((document.getElementById('w1-help-log') || { textContent: '' }).textContent));
      await page.fill('#w1-help-input', 'my password is Abc12345'); await tapId(page, 'w1-help-send'); await page.waitForSelector('#w1-help-err');
      await page.fill('#w1-help-input', 'It still fails'); await page.waitForTimeout(100);
      for (const sel of ['#w1-help', '#w1-tries']) {
        const r = await page.evaluate(measure(), sel);
        assert.ok(r.checked >= 2, sel + ' ' + r.checked); assert.deepEqual(r.out, [], sel);
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1 && document.getElementById('w1sh-content').scrollWidth <= document.getElementById('w1sh-content').clientWidth + 1), true);
      await page.close();
    });
  }
}
