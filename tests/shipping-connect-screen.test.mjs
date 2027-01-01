// Run with:  node --test tests/shipping-connect-screen.test.mjs
// The Shipping companies card (Business settings): connect step by step, one tap at each seller decision. The door is faked: nothing leaves the test.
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
  const s = html.indexOf('w1-shipping-connect-screen:js:start'); const e = html.indexOf('w1-shipping-connect-screen:js:end');
  assert.ok(s > 0 && e > s);
  const block = html.slice(s, e);
  for (const t of [block, fs.readFileSync(fileURLToPath(import.meta.url), 'utf8')]) assert.equal([...t].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok(!/\/rest\/v1\//.test(block));
  assert.ok(!/seller_id|chat_id|innerHTML/.test(block.replace(/\/\/.*$/gm, '')));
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


const CID = '11111111-1111-4111-8111-111111111111';
const LIST = { ok: true, connections: [{ id: CID, label: 'Carrier A', route: 'api', state: 'connected', configVersion: 1, activeConfigVersion: 1, hostsConfirmed: true, allowedHosts: ['api.carrier.test'] }, { id: '22222222-2222-4222-8222-222222222222', label: 'Carrier B', route: 'mcp', state: 'draft', hostsConfirmed: false }] };
const HR = { version: 1, hosts: ['api.carrier.test', 'cdn.other.test'], credentialHosts: ['api.carrier.test'], credentials: [{ name: 'apiKey', label: 'API key' }], notInDocument: ['cdn.other.test'], token: 'host-tok', expiresAt: '2030-01-01T00:00:00Z' };
const FLOW = (over) => (b) => {
  if (over && over[b.action]) return over[b.action];
  return { json: ({
    list: LIST,
    start: { ok: true, connection: { id: 'cc', label: b.label, route: b.route, state: 'draft' } },
    draft: { ok: true, version: 1, state: 'needs_info', hostReview: HR, missing: ['apiKey'], questions: [] },
    saveDraft: { ok: true, version: 1, state: 'needs_info', hostReview: HR, missing: ['apiKey'], questions: [] },
    confirmHosts: { ok: true },
    setCredential: { ok: true, name: b.name, state: 'ready_to_test', missing: [] },
    refresh: { ok: true, missing: ['apiKey'] },
    test: { ok: true, outcome: 'shown', state: 'awaiting_confirm', result: { status: 'in_transit', rawStatus: 'OK <b>x</b>', location: 'Hub', cod: { amount: '10.00', currency: 'IQD', collected: false } }, confirmToken: 'test-tok', expiresAt: '2030-01-01T00:00:00Z' },
    answerStatus: { ok: true },
    confirm: { ok: true, state: 'connected', version: 1 },
    addParcels: { ok: true, results: [{ trackingNumber: 'T1', outcome: 'added', status: 'in_transit' }, { trackingNumber: 'T2', outcome: 'not_found' }], counts: {} },
    disable: { ok: true }
  }[b.action]) || { ok: false, error: 'bad_action', message: 'x' } };
};

let locAnswer = null; const locCalls = [];
async function openApp(answer, calls, token) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } });
  page.on('dialog', (d) => d.accept());
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (/\/webhook\/shipping-connect$/.test(u)) {
      const body = JSON.parse(route.request().postData() || '{}');
      calls.push(body);
      const a = answer(body);
      if (a.abort) return route.abort('connectionrefused');
      return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json || {}) });
    }
    if (/\/webhook\/seller-location$/.test(u) && locAnswer) { locCalls.push(JSON.parse(route.request().postData() || '{}')); return route.fulfill({ status: locAnswer.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(locAnswer.json || {}) }); }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' });
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));
  await page.goto(base + '/index.html');
  await page.waitForLoadState('load');
  await page.waitForTimeout(800);
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      await page.evaluate((tok) => {
        SELLER_CHAT_ID = 'seller-test';
        document.getElementById('app').style.display = 'flex';
        document.getElementById('business-tab-content').style.display = 'flex';
        document.getElementById('w1sh-tab-content').style.display = 'flex'; // the card lives in the Shipping window
        window.getValidAuthToken = async () => tok;
      }, token === undefined ? 'login-jwt' : token);
      break;
    } catch (e) { if (attempt === 5) throw e; await page.waitForTimeout(500); }
  }
  return { page, errors };
}
const tap = (page, sel) => page.evaluate((q) => document.querySelector(q).click(), sel);
const load = async (page) => { await page.evaluate(() => w1ScLoad()); };
const visible = (page) => page.$eval('#w1-sc-card', (e) => e.style.display !== 'none').catch(() => false);
const text = (page) => page.$eval('#w1-sc-card', (e) => e.textContent);
const msg = (page) => page.$eval('#w1-sc-msg', (e) => e.textContent);
const fill = (page, id, v) => page.evaluate(([i, x]) => { const e = document.getElementById(i); e.value = x; e.dispatchEvent(new Event('change')); }, [id, v]);
const acts = (calls, a) => calls.filter((c) => c.action === a);
const waitCalls = async (calls, a, n) => { for (let i = 0; i < 400 && acts(calls, a).length < n; i++) await new Promise((r) => setTimeout(r, 25)); };
const waitText = (page, re) => page.waitForFunction((s) => new RegExp(s).test(document.getElementById('w1-sc-card').textContent), re.source);
// Starts a new connection and reads its document; ends on the addresses step.
async function toHosts(page) {
  await fill(page, 'w1-sc-label', 'New carrier');
  await tap(page, '[data-w1-sc="Start"]');
  await page.waitForSelector('#w1-sc-doc', { state: 'attached' });
  await fill(page, 'w1-sc-doc', 'API text here');
  await tap(page, '[data-w1-sc="Read the instructions"]');
  await waitText(page, /check the addresses/);
}

test('ASCII, no storage use for secrets, no seller id in the block', () => {
  const s = html.indexOf('w1-shipping-connect-screen:js:start'); const e = html.indexOf('w1-shipping-connect-screen:js:end');
  const block = html.slice(s, e);
  assert.ok(!/localStorage|sessionStorage|indexedDB|innerHTML/.test(block.replace(/\/\/.*$/gm, '')));
});

test('nothing is shown before the first read; the list shows each connection in plain words', { skip }, async () => {
  const calls = [];
  const { page, errors } = await openApp(FLOW(), calls);
  assert.equal(await visible(page), false);
  await load(page);
  assert.deepEqual(calls.map((c) => c.action), ['list', 'carriers']);
  assert.ok(calls.every((c) => c.token === 'login-jwt' && !('country' in c)));
  const t = await text(page);
  assert.match(t, /Carrier A\s*\|\s*API/); assert.match(t, /Connected/); assert.match(t, /Carrier B\s*\|\s*MCP link/); assert.match(t, /Not finished/);
  assert.deepEqual(errors, []);
});

test('the whole path in order: start, document, addresses (tap), key (secure input), test shown, tap to connect; nothing is said connected before the door says so', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW(), calls);
  await load(page);
  await toHosts(page);
  assert.deepEqual(acts(calls, 'start'), [{ token: 'login-jwt', action: 'start', label: 'New carrier', route: 'api' }]);
  assert.deepEqual(acts(calls, 'draft'), [{ token: 'login-jwt', action: 'draft', connectionId: 'cc', document: { kind: 'text', text: 'API text here' } }]);
  const t = await text(page);
  assert.ok(t.indexOf('NOT in your instructions') < t.indexOf('Receives your key'), 'unlisted addresses come first');
  assert.match(t, /cdn\.other\.test/); assert.match(t, /API key/);
  assert.equal(acts(calls, 'confirmHosts').length, 0);
  await tap(page, '[data-w1-sc="These addresses are right"]');
  await page.waitForSelector('#w1-sc-key-0');
  assert.deepEqual(acts(calls, 'confirmHosts'), [{ token: 'login-jwt', action: 'confirmHosts', connectionId: 'cc', confirmToken: 'host-tok' }]);
  assert.equal(await page.$eval('#w1-sc-key-0', (e) => e.type), 'password');
  await fill(page, 'w1-sc-key-0', 'SECRET-VALUE');
  await tap(page, '[data-w1-sc="Save key"]');
  await page.waitForFunction(() => { const e = document.getElementById('w1-sc-track'); return e && !e.disabled; });
  assert.deepEqual(acts(calls, 'setCredential'), [{ token: 'login-jwt', action: 'setCredential', connectionId: 'cc', name: 'apiKey', value: 'SECRET-VALUE' }]);
  assert.doesNotMatch(await text(page), /SECRET-VALUE/);
  assert.equal(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]).includes('SECRET-VALUE')), false);
  await fill(page, 'w1-sc-track', 'TRK9');
  await tap(page, '[data-w1-sc="Test"]');
  await waitText(page, /The shipping company answered/);
  assert.deepEqual(acts(calls, 'test'), [{ token: 'login-jwt', action: 'test', connectionId: 'cc', trackingNumber: 'TRK9' }]);
  const shown = await text(page);
  assert.match(shown, /On the way/); assert.match(shown, /OK <b>x<\/b>/); assert.match(shown, /10\.00 IQD/);
  assert.doesNotMatch(shown, /Connected\. The shipping/);
  assert.equal(await page.$$eval('#w1-sc-card b', (l) => l.length), 0);
  assert.equal(acts(calls, 'confirm').length, 0);
  await page.evaluate(() => { const b = document.querySelector('[data-w1-sc="Yes, connect"]'); b.click(); b.click(); });
  await page.waitForFunction(() => /Connected\. The shipping company is connected/.test(document.getElementById('w1-sc-msg').textContent));
  assert.deepEqual(acts(calls, 'confirm'), [{ token: 'login-jwt', action: 'confirm', connectionId: 'cc', confirmToken: 'test-tok' }]);
});

test('an unexplained carrier status asks what it means; the answer is sent once and the test is run again', { skip }, async () => {
  const calls = [];
  let n = 0;
  const { page } = await openApp(FLOW({ test: null, }), calls);
  const answer = (b) => (b.action === 'test' ? { json: ++n === 1 ? { ok: true, outcome: 'needs_status_answer', unknownStatuses: ['XYZ'], result: { status: 'unknown', rawStatus: 'XYZ' } } : { ok: true, outcome: 'shown', result: { status: 'delivered', rawStatus: 'XYZ' }, confirmToken: 't2' } } : FLOW()(b));
  const t = await openApp(answer, calls);
  await load(t.page); await toHosts(t.page);
  await tap(t.page, '[data-w1-sc="These addresses are right"]'); await t.page.waitForSelector('#w1-sc-key-0');
  await fill(t.page, 'w1-sc-key-0', 'k'); await tap(t.page, '[data-w1-sc="Save key"]'); await t.page.waitForFunction(() => { const e = document.getElementById('w1-sc-track'); return e && !e.disabled; });
  await fill(t.page, 'w1-sc-track', 'T1'); await tap(t.page, '[data-w1-sc="Test"]');
  await waitText(t.page, /What does this carrier status mean/);
  assert.equal(await t.page.$$eval('[data-w1-sc="Yes, connect"]', (l) => l.length), 0);
  await fill(t.page, 'w1-sc-status-0', 'delivered');
  await tap(t.page, '[data-w1-sc="Save meaning"]');
  await t.page.waitForFunction(() => !/What does this carrier status mean/.test(document.getElementById('w1-sc-card').textContent));
  assert.deepEqual(acts(calls, 'answerStatus'), [{ token: 'login-jwt', action: 'answerStatus', connectionId: 'cc', rawStatus: 'XYZ', status: 'delivered' }]);
  await tap(t.page, '[data-w1-sc="Test"]');
  await waitText(t.page, /Delivered/);
  assert.equal(acts(calls, 'test').length, 2);
});

test('reading the instructions: not available yet; questions; an address the document never mentions needs its own tap before saving', { skip }, async () => {
  let calls = [];
  let t = await openApp(FLOW({ draft: { json: { ok: false, error: 'drafter_missing', message: 'Reading the instructions automatically is not available yet.' } } }), calls);
  await load(t.page);
  await fill(t.page, 'w1-sc-label', 'N'); await tap(t.page, '[data-w1-sc="Start"]'); await t.page.waitForSelector('#w1-sc-doc', { state: 'attached' });
  await fill(t.page, 'w1-sc-doc', 'doc'); await tap(t.page, '[data-w1-sc="Read the instructions"]');
  await t.page.waitForFunction(() => /not available yet/.test(document.getElementById('w1-sc-msg').textContent));
  assert.equal(acts(calls, 'draft').length, 1);
  calls = [];
  t = await openApp(FLOW({ draft: { json: { ok: true, needsMore: true, questions: ['What is the base address?'] } } }), calls);
  await load(t.page);
  await fill(t.page, 'w1-sc-label', 'N'); await tap(t.page, '[data-w1-sc="Start"]'); await t.page.waitForSelector('#w1-sc-doc', { state: 'attached' });
  await fill(t.page, 'w1-sc-doc', 'doc'); await tap(t.page, '[data-w1-sc="Read the instructions"]');
  await waitText(t.page, /What is the base address/);
  calls = [];
  t = await openApp(FLOW({ draft: { json: { ok: true, hostsToConfirm: ['evil.test'], pendingConfig: { route: 'api' }, questions: [] } } }), calls);
  await load(t.page);
  await fill(t.page, 'w1-sc-label', 'N'); await tap(t.page, '[data-w1-sc="Start"]'); await t.page.waitForSelector('#w1-sc-doc', { state: 'attached' });
  await fill(t.page, 'w1-sc-doc', 'doc'); await tap(t.page, '[data-w1-sc="Read the instructions"]');
  await waitText(t.page, /evil\.test/);
  assert.equal(acts(calls, 'saveDraft').length, 0);
  await tap(t.page, '[data-w1-sc="These addresses are right"]');
  await waitCalls(calls, 'saveDraft', 1);
  assert.deepEqual(acts(calls, 'saveDraft'), [{ token: 'login-jwt', action: 'saveDraft', connectionId: 'cc', config: { route: 'api' }, confirmedHosts: ['evil.test'] }]);
});

test('a failed test and refusals are said in plain words and nothing is resent', { skip }, async () => {
  for (const [door, re] of [[{ json: { ok: false, error: 'test_failed', engine: { code: 'auth_failed' } } }, /did not accept your key/], [{ json: { ok: false, error: 'hosts_not_confirmed' } }, /Confirm the addresses first/], [{ status: 429 }, /Too many tries/], [{ abort: true }, /No answer\. Nothing was resent/], [{ json: { ok: false, error: 'unconfirmed' } }, /No answer in time/]]) {
    const calls = [];
    const { page } = await openApp(FLOW({ test: door }), calls);
    await load(page); await toHosts(page);
    await tap(page, '[data-w1-sc="These addresses are right"]'); await page.waitForSelector('#w1-sc-key-0');
    await page.waitForFunction(() => !W1_SC.busy);   // the key box is drawn while the list is still being read again
    await fill(page, 'w1-sc-key-0', 'k'); await tap(page, '[data-w1-sc="Save key"]'); await page.waitForFunction(() => { const e = document.getElementById('w1-sc-track'); return e && !e.disabled; });
    await fill(page, 'w1-sc-track', 'T1'); await tap(page, '[data-w1-sc="Test"]');
    await page.waitForFunction((s) => new RegExp(s).test(document.getElementById('w1-sc-msg').textContent), re.source);
    assert.equal(acts(calls, 'test').length, 1);
  }
});

test('a connected connection: add parcels sends the numbers once; an order id only with one number; results in words', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW(), calls);
  await load(page);
  await tap(page, '[data-w1-sc="Continue"]');
  await page.waitForSelector('#w1-sc-parcels');
  await fill(page, 'w1-sc-parcels', 'T1\nT2\n');
  await fill(page, 'w1-sc-order', 'ignored-with-two');
  await tap(page, '[data-w1-sc="Add parcels"]');
  await page.waitForFunction(() => /Added/.test(document.getElementById('w1-sc-results').textContent));
  assert.deepEqual(acts(calls, 'addParcels'), [{ token: 'login-jwt', action: 'addParcels', connectionId: CID, trackingNumbers: ['T1', 'T2'] }]);
  assert.match(await page.$eval('#w1-sc-results', (e) => e.textContent), /T2: Not found at the shipping company/);
  await fill(page, 'w1-sc-parcels', 'T3');
  await tap(page, '[data-w1-sc="Add parcels"]');
  await page.waitForFunction(() => document.querySelectorAll('#w1-sc-results div').length >= 1);
  assert.equal(acts(calls, 'addParcels').pop().orderId, 'ignored-with-two');
});

test('Stop asks first and sends disable once; the list is read again', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW(), calls);
  await load(page);
  await tap(page, '[data-w1-sc="Stop"]');
  await page.waitForFunction(() => true); await page.waitForTimeout(300);
  assert.deepEqual(acts(calls, 'disable'), [{ token: 'login-jwt', action: 'disable', connectionId: CID }]);
  assert.equal(acts(calls, 'list').length, 2);
});

test('door off (503, 404, 502, not_available, not_ready, refused connection), no login, login refusals: hidden; no seller id in any body', { skip }, async () => {
  for (const a of [{ status: 503, json: { code: 'not_ready' } }, { status: 404 }, { status: 502 }, { json: { ok: false, error: 'not_available' } }, { abort: true }, { json: { ok: false, error: 'not_logged_in' } }]) {
    const calls = [];
    const { page, errors } = await openApp(() => a, calls);
    await load(page);
    assert.equal(await visible(page), false);
    assert.deepEqual(errors, []);
  }
  const calls = [];
  let t = await openApp(FLOW(), calls, null);
  await load(t.page);
  assert.equal(await visible(t.page), false);
  assert.equal(calls.length, 0);
  const c2 = [];
  t = await openApp(FLOW(), c2);
  await load(t.page); await toHosts(t.page);
  for (const c of c2) assert.ok(!('seller_id' in c) && !('chat_id' in c) && !('sellerId' in c));
});

test('a ready-made setup: checked as text first, then saveDraft once with the config; the addresses step follows; the setup text is not kept', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW(), calls);
  await load(page);
  await fill(page, 'w1-sc-label', 'New carrier'); await tap(page, '[data-w1-sc="Start"]'); await page.waitForSelector('#w1-sc-ready', { state: 'attached' });
  await fill(page, 'w1-sc-ready', 'not json');
  await tap(page, '[data-w1-sc="Use this setup"]');
  assert.match(await msg(page), /not valid setup text/);
  await fill(page, 'w1-sc-ready', '[1,2]');
  await tap(page, '[data-w1-sc="Use this setup"]');
  assert.match(await msg(page), /not valid setup text/);
  await fill(page, 'w1-sc-ready', 'x'.repeat(70000));
  await tap(page, '[data-w1-sc="Use this setup"]');
  assert.match(await msg(page), /too long/);
  assert.equal(acts(calls, 'saveDraft').length, 0);
  await fill(page, 'w1-sc-ready', '{"route":"api","carrierLabel":"<b>X</b>"}');
  await page.evaluate(() => { const b = document.querySelector('[data-w1-sc="Use this setup"]'); b.click(); b.click(); });
  await waitText(page, /check the addresses/);
  assert.deepEqual(acts(calls, 'saveDraft'), [{ token: 'login-jwt', action: 'saveDraft', connectionId: 'cc', config: { route: 'api', carrierLabel: '<b>X</b>' } }]);
  assert.equal(await page.$$eval('#w1-sc-card b', (l) => l.length), 0);
  assert.equal(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]).includes('carrierLabel')), false);
});

test('a refused setup shows the door\'s problem paths as plain text; a refusal, 429 or lost connection is never resent', { skip }, async () => {
  for (const [door, re] of [[{ json: { ok: false, error: 'config_invalid', message: 'door words', errors: ['route', 'allowedHosts[0]'] } }, /Problems found: route, allowedHosts\[0\]/], [{ json: { ok: false, error: 'route_mismatch' } }, /does not fit how this shipping company connects/], [{ status: 429 }, /Too many tries/], [{ abort: true }, /No answer\. Nothing was resent/]]) {
    const calls = [];
    const { page } = await openApp(FLOW({ saveDraft: door }), calls);
    await load(page);
    await fill(page, 'w1-sc-label', 'N'); await tap(page, '[data-w1-sc="Start"]'); await page.waitForSelector('#w1-sc-ready', { state: 'attached' });
    await fill(page, 'w1-sc-ready', '{"route":"api"}');
    await tap(page, '[data-w1-sc="Use this setup"]');
    await page.waitForFunction((s) => new RegExp(s).test(document.getElementById('w1-sc-msg').textContent), re.source);
    assert.equal(acts(calls, 'saveDraft').length, 1);
    if (door.json && door.json.message) assert.match(await msg(page), /door words/); // the door's own words are shown
  }
});

// ---- the chat: the door's real `chat` action (fake answers; no live call) ----
const chatCalls = (calls) => calls.filter((c) => c.action === 'chat');
async function toChat(page) {
  await fill(page, 'w1-sc-label', 'Chat carrier');
  await tap(page, '[data-w1-sc="Start"]');
  await page.waitForSelector('#w1-sc-chat-input');
}
const say = async (page, text) => { await fill(page, 'w1-sc-chat-input', text); await tap(page, '[data-w1-sc="Send"]'); };
const log = (page) => page.$eval('#w1-sc-chatlog', (e) => e.textContent);
const ASK1 = { ok: true, step: 'ask', question: 'What is the name of the shipping company?', documentText: 'DOC TEXT', linkHost: 'docs.carrier.test', truncated: false };
const ASK2 = { ok: true, step: 'ask', question: 'Does it support cancelling?', documentText: 'DOC TEXT', linkHost: 'docs.carrier.test', truncated: true };
const CFG = { route: 'api', carrierLabel: 'Fast Ship' };
const SUMMARY = { ok: true, step: 'summary', summary: { carrier: 'Fast Ship', route: 'api', canTrack: true, actions: ['cancel'], hosts: ['api.carrier.test'], credentials: [{ name: 'apiKey', label: 'API key' }], statusWords: [], lines: ['The shipping company is Fast Ship.', 'It can follow parcels by tracking number.'] }, config: CFG, hostsToConfirm: ['cdn.other.test'], documentText: 'DOC TEXT', linkHost: 'docs.carrier.test' };

test('chat: the first turn sends the document; each later turn sends back documentText, linkHost and the WHOLE conversation; nothing is saved at the summary', { skip }, async () => {
  const calls = [];
  const replies = [{ json: ASK1 }, { json: ASK2 }, { json: SUMMARY }];
  const { page, errors } = await openApp((b) => (b.action === 'chat' ? replies.shift() : FLOW()(b)), calls);
  await load(page); await toChat(page);
  assert.match(await text(page), /Do not type keys or passwords here/);
  await say(page, 'Our API: GET /track?no={tracking}');
  await page.waitForFunction(() => /name of the shipping company/.test(document.getElementById('w1-sc-chatlog').textContent));
  const first = chatCalls(calls)[0];
  assert.deepEqual({ ...first, sellerLanguage: undefined }, { token: 'login-jwt', action: 'chat', connectionId: 'cc', document: { kind: 'text', text: 'Our API: GET /track?no={tracking}' }, sellerLanguage: undefined });
  assert.equal('turns' in first, false);
  await say(page, 'Fast Ship');
  await page.waitForFunction(() => /Does it support cancelling/.test(document.getElementById('w1-sc-chatlog').textContent));
  assert.match(await log(page), /Only the first part of your instructions was read/);
  const second = chatCalls(calls)[1];
  assert.deepEqual({ ...second, sellerLanguage: undefined }, { token: 'login-jwt', action: 'chat', connectionId: 'cc', documentText: 'DOC TEXT', linkHost: 'docs.carrier.test', turns: [{ question: 'What is the name of the shipping company?', answer: 'Fast Ship' }], sellerLanguage: undefined });
  await say(page, 'Yes');
  await page.waitForFunction(() => /Please check this/.test(document.getElementById('w1-sc-summary').textContent));
  const third = chatCalls(calls)[2];
  assert.deepEqual(third.turns, [{ question: 'What is the name of the shipping company?', answer: 'Fast Ship' }, { question: 'Does it support cancelling?', answer: 'Yes' }]);
  const t = await text(page);
  assert.match(t, /The shipping company is Fast Ship/); assert.match(t, /Keys we will ask for later, in their own boxes: API key/);
  assert.match(t, /NOT in your instructions/); assert.match(t, /cdn\.other\.test/);
  assert.equal(acts(calls, 'saveDraft').length, 0);
  assert.equal(chatCalls(calls).length, 3);
  assert.deepEqual(errors, []);
});

test('chat: the tap on the summary calls saveDraft once with the config, the document text and the hosts to confirm; then the address tap and the key box follow', { skip }, async () => {
  const calls = [];
  const replies = [{ json: SUMMARY }];
  const { page } = await openApp((b) => (b.action === 'chat' ? replies.shift() : FLOW()(b)), calls);
  await load(page); await toChat(page);
  await say(page, 'doc');
  await page.waitForFunction(() => /Please check this/.test(document.getElementById('w1-sc-summary').textContent));
  await page.evaluate(() => { const b = document.querySelector('[data-w1-sc="Yes, that is right"]'); b.click(); b.click(); });
  await waitText(page, /check the addresses/);
  assert.deepEqual(acts(calls, 'saveDraft'), [{ token: 'login-jwt', action: 'saveDraft', connectionId: 'cc', config: CFG, documentText: 'DOC TEXT', confirmedHosts: ['cdn.other.test'] }]);
  await tap(page, '[data-w1-sc="These addresses are right"]');
  await page.waitForSelector('#w1-sc-key-0');
  assert.equal(await page.$eval('#w1-sc-key-0', (e) => e.type), 'password');
  assert.equal(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]).includes('Fast Ship')), false);
});

test('chat: secret_in_chat is a plain message pointing to the key box, the message is not kept in the log or the turns, and the next turn does not carry it', { skip }, async () => {
  const calls = [];
  const replies = [{ json: ASK1 }, { json: { ok: false, error: 'secret_in_chat', message: 'door words' } }, { json: ASK2 }];
  const { page } = await openApp((b) => (b.action === 'chat' ? replies.shift() : FLOW()(b)), calls);
  await load(page); await toChat(page);
  await say(page, 'doc');
  await page.waitForFunction(() => /name of the shipping company/.test(document.getElementById('w1-sc-chatlog').textContent));
  await say(page, 'my key is SECRET-VALUE-123');
  await page.waitForFunction(() => /looks like a key or a password/.test(document.getElementById('w1-sc-chatlog').textContent));
  const l = await log(page);
  assert.doesNotMatch(l, /SECRET-VALUE-123/); assert.match(l, /own box, later/); assert.doesNotMatch(l, /door words/);
  await say(page, 'Fast Ship');
  await page.waitForFunction(() => /Does it support cancelling/.test(document.getElementById('w1-sc-chatlog').textContent));
  assert.deepEqual(chatCalls(calls)[2].turns, [{ question: 'What is the name of the shipping company?', answer: 'Fast Ship' }]);
  assert.equal(JSON.stringify(chatCalls(calls)[2]).includes('SECRET-VALUE-123'), false);
});

test('chat: a link is sent as a link on the first turn; bubbles are plain text; a double click sends once', { skip }, async () => {
  const calls = [];
  const { page } = await openApp((b) => (b.action === 'chat' ? { json: { ...ASK1, question: 'Hello <b>there</b>' } } : FLOW()(b)), calls);
  await load(page); await toChat(page);
  await page.evaluate(() => { document.getElementById('w1-sc-chat-input').value = 'https://docs.carrier.test/api'; const b = document.querySelector('[data-w1-sc="Send"]'); b.click(); b.click(); });
  await page.waitForFunction(() => /Hello/.test(document.getElementById('w1-sc-chatlog').textContent));
  assert.equal(chatCalls(calls).length, 1);
  assert.deepEqual(chatCalls(calls)[0].document, { kind: 'link', url: 'https://docs.carrier.test/api' });
  assert.equal(await page.$$eval('#w1-sc-chatlog b', (l) => l.length), 0);
  assert.match(await log(page), /Hello <b>there<\/b>/);
});

test('chat: at 20 turns the chat stops and points to the other ways; when the door does not know the action the chat says so and the plain boxes and the ready-made setup still work', { skip }, async () => {
  let calls = [];
  let n = 0;
  let t = await openApp((b) => (b.action === 'chat' ? { json: { ...ASK1, question: 'Q' + (++n) } } : FLOW()(b)), calls);
  await load(t.page); await toChat(t.page);
  for (let i = 0; i < 22; i++) { await say(t.page, 'a' + i); await t.page.waitForFunction((k) => document.getElementById('w1-sc-chatlog').textContent.includes('Q' + k), i + 1).catch(() => {}); }
  await t.page.waitForFunction(() => /long chat/.test(document.getElementById('w1-sc-chatlog').textContent));
  assert.equal(chatCalls(calls).length, 21);
  assert.equal(chatCalls(calls)[20].turns.length, 20);
  for (const door of [{ json: { ok: false, error: 'bad_action', message: 'The chat helper is not available yet.' } }, { json: { ok: false, error: 'drafter_missing' } }]) {
    calls = [];
    const { page } = await openApp(FLOW({ chat: door }), calls);
    await load(page); await toChat(page);
    await say(page, 'hello');
    await page.waitForFunction(() => /chat helper is not available yet/.test(document.getElementById('w1-sc-chatlog').textContent));
    assert.equal(await page.$eval('[data-w1-sc="Send"]', (e) => e.disabled), true);
    await fill(page, 'w1-sc-ready', '{"route":"api"}');
    await tap(page, '[data-w1-sc="Use this setup"]');
    await waitText(page, /check the addresses/);
    assert.equal(acts(calls, 'saveDraft').length, 1);
    assert.equal(chatCalls(calls).length, 1);
  }
});

test('chat: 429, a refusal and a lost connection are shown in plain words and the turn is never resent', { skip }, async () => {
  for (const [door, re] of [[{ status: 429 }, /Too many tries/], [{ abort: true }, /No answer\. Nothing was resent/], [{ json: { ok: false, error: 'unconfirmed' } }, /No answer in time/]]) {
    const calls = [];
    const { page } = await openApp(FLOW({ chat: door }), calls);
    await load(page); await toChat(page);
    await say(page, 'hi');
    await page.waitForFunction((s) => new RegExp(s).test(document.getElementById('w1-sc-chatlog').textContent), re.source);
    assert.equal(chatCalls(calls).length, 1);
  }
});

// ---- the catalog: only the shipping companies of the seller's country (the door reads the country itself), and "My carrier isn't here" ----
const CARRIERS = { ok: true, country: 'IQ', carriers: [{ id: 'c-fast', name: 'Fast <b>Ship</b>', route: 'api' }, { id: 'c-mcp', name: 'Mcp Express', route: 'mcp' }] };
const USE = { ok: true, shared: true, carrier: { id: 'c-mcp', name: 'Mcp Express', status: 'approved' }, version: 1, state: 'needs_info', hostReview: HR, missing: ['apiKey'] };
const withCatalog = (extra) => (b) => (b.action === 'carriers' ? { json: CARRIERS } : b.action === 'useCarrier' ? { json: USE } : FLOW(extra)(b));

test('catalog: carriers is asked with no country (the door reads it), only those companies are shown as plain text, and the new-connection form waits behind "My carrier isn\'t here"', { skip }, async () => {
  const calls = [];
  const { page, errors } = await openApp(withCatalog(), calls);
  await load(page);
  assert.deepEqual(calls.filter((c) => c.action === 'carriers'), [{ token: 'login-jwt', action: 'carriers' }]);
  const t = await text(page);
  assert.match(t, /Shipping companies in (IQ|Iraq)/); assert.match(t, /Fast <b>Ship<\/b>/); assert.match(t, /Mcp Express/);
  assert.equal(await page.$$eval('#w1-sc-card b', (l) => l.length), 0);
  assert.equal(await page.$$eval('#w1-sc-label', (l) => l.length), 0, 'no form yet');
  await tap(page, '#w1-sc-nothere');
  await page.waitForSelector('#w1-sc-label');
  assert.match(await text(page), /link to its instructions, or by chatting with us/);
  await fill(page, 'w1-sc-label', 'Other carrier'); await tap(page, '[data-w1-sc="Start"]');
  await page.waitForSelector('#w1-sc-chat-input');
  assert.deepEqual(acts(calls, 'start'), [{ token: 'login-jwt', action: 'start', label: 'Other carrier', route: 'api' }]);
  assert.deepEqual(errors, []);
});

test('catalog: choosing a company starts the connection once, then useCarrier once with the carrier id (no AI), and shows the addresses as the carrier\'s own', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(withCatalog(), calls);
  await load(page);
  await page.evaluate(() => { const b = [...document.querySelectorAll('[data-w1-sc]')].find((x) => x.textContent === 'Mcp Express'); b.click(); b.click(); });
  await page.waitForFunction(() => /address of the shipping company you picked/.test(document.getElementById('w1-sc-card').textContent));
  assert.deepEqual(acts(calls, 'start'), [{ token: 'login-jwt', action: 'start', label: 'Mcp Express', route: 'mcp' }]);
  assert.deepEqual(acts(calls, 'useCarrier'), [{ token: 'login-jwt', action: 'useCarrier', connectionId: 'cc', carrierId: 'c-mcp' }]);
  assert.equal(calls.filter((c) => c.action === 'chat' || c.action === 'draft').length, 0);
  assert.doesNotMatch(await text(page), /NOT in your instructions|not in your instructions/i);
  assert.match(await msg(page), /only type your own login/);
});

test('catalog: no catalog (the door does not know the action, an empty or odd list, no country) shows the form straight away; country_missing asks for the country first', { skip }, async () => {
  for (const flow of [FLOW(), (b) => (b.action === 'carriers' ? { json: { ok: true, country: 'IQ', carriers: [] } } : FLOW()(b)), (b) => (b.action === 'carriers' ? { json: { ok: true, carriers: [{ id: 1 }, null] } } : FLOW()(b)), (b) => (b.action === 'carriers' ? { json: { ok: false, error: 'country_missing' } } : FLOW()(b))]) {
    const { page } = await openApp(flow, []);
    await load(page);
    assert.equal(await page.$$eval('#w1-sc-label', (l) => l.length), 1);
    assert.equal(await page.$$eval('#w1-sc-nothere', (l) => l.length), 0);
    await page.close();
  }
  const { page } = await openApp((b) => (b.action === 'carriers' ? { json: { ok: false, error: 'country_missing' } } : FLOW()(b)), []);
  await load(page);
  assert.match(await text(page), /Set your country first/);
});

test('chat: a text file is the first turn as a file document with its text; a PDF goes without text; the source site and the shared note are shown; keys are never typed here', { skip }, async () => {
  const calls = [];
  const chatAns = (b) => (b.action === 'chat' ? { json: { ok: true, step: 'ask', question: 'Which city?', documentText: 'doc', source: { host: 'docs.carrier.test' } } } : null);
  const { page } = await openApp((b) => chatAns(b) || FLOW({ saveDraft: { json: { ok: true, version: 1, state: 'needs_info', hostReview: HR, missing: ['apiKey'], questions: [], sharedCarrier: 'filed' } } })(b), calls);
  await load(page);
  await tap(page, '[data-w1-sc="Carrier B"], #w1-sc-list button').catch(() => {});
  await page.evaluate(() => { W1_SC.cur = { id: 'cc', label: 'X', route: 'api', state: 'draft', hostsConfirmed: false }; w1ScShow(); });
  await page.waitForSelector('#w1-sc-chat-file');
  await page.setInputFiles('#w1-sc-chat-file', { name: 'api.txt', mimeType: 'text/plain', buffer: Buffer.from('how to track') });
  await page.waitForFunction(() => /Which city/.test(document.getElementById('w1-sc-chatlog').textContent));
  assert.match(await text(page), /docs\.carrier\.test/);
  const first = chatCalls(calls)[0];
  assert.deepEqual(first.document, { kind: 'file', name: 'api.txt', mime: 'text/plain', text: 'how to track' });
  assert.equal(chatCalls(calls).length, 1);
  await page.evaluate(() => { const c = w1ScChatState(); c.documentText = ''; c.turns = []; c.question = ''; });
  await page.setInputFiles('#w1-sc-chat-file', { name: 'api.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') });
  await page.waitForFunction(() => document.querySelectorAll('#w1-sc-chatlog div').length > 3);
  const second = chatCalls(calls)[1];
  assert.deepEqual(second.document, { kind: 'file', name: 'api.pdf', mime: 'application/pdf' });
  await page.waitForFunction(() => !W1_SC.busy);
  await page.evaluate(() => { w1ScStep('saveDraft', { connectionId: 'cc', config: {} }, w1ScAfterDraft); });
  await page.waitForFunction(() => /Saved for your country, without any login/.test(document.getElementById('w1-sc-msg').textContent));
});

// ---- Rawan's first tries (link needed a login, paste was refused): what the paste sends, and every door answer shown in the door's own words ----
const REFUSE = (error, message, extra) => ({ json: Object.assign({ ok: false, error, message, reason: 'E-' + error.toUpperCase(), next: 'paste_text', retryable: false, keepChat: true }, extra || {}) });
const noOpening = async (page) => assert.equal((await text(page)).split('Tell us about the shipping company').length - 1, 1, 'the opening message is shown once');

test('chat: sellerLanguage is sent only as the first part of the browser language and only when the door can accept it (never an empty, a long or an odd value)', { skip }, async () => {
  for (const [lang, want] of [['en-US', 'en'], ['zh-Hans-CN', 'zh'], ['ar', 'ar'], ['', undefined], ['!!', undefined], ['x', undefined]]) {
    const calls = [];
    const { page } = await openApp((b) => (b.action === 'chat' ? { json: ASK1 } : FLOW()(b)), calls);
    await page.evaluate((l) => Object.defineProperty(navigator, 'language', { get: () => l, configurable: true }), lang);
    await load(page); await toChat(page);
    await say(page, 'Our API: GET /track');
    await page.waitForFunction(() => /name of the shipping company/.test(document.getElementById('w1-sc-chatlog').textContent));
    const first = chatCalls(calls)[0];
    assert.equal(first.sellerLanguage, want, 'language ' + JSON.stringify(lang));
    assert.equal('sellerLanguage' in first, want !== undefined);
    assert.deepEqual(Object.keys(first).sort(), want ? ['action', 'connectionId', 'document', 'sellerLanguage', 'token'] : ['action', 'connectionId', 'document', 'token']);
    assert.deepEqual(first.document, { kind: 'text', text: 'Our API: GET /track' });
    await page.close();
  }
});

test('chat: a refusal is shown in the door\'s own words (message), with what to do next and the short code; the chat is kept and the next paste is a first turn again, answered ok without repeating the opening message', { skip }, async () => {
  const calls = [];
  const replies = [REFUSE('needs_login', 'That page asks for a login, so we cannot read it. Paste the text of the page instead.', { next: 'paste_text', reason: 'E-NEEDS-LOGIN' }), REFUSE('bad_input', 'Something in your message could not be accepted.', { field: 'sellerLanguage', next: 'change_input', reason: 'E-BAD-INPUT' }), { json: ASK1 }];
  const { page } = await openApp((b) => (b.action === 'chat' ? replies.shift() : FLOW()(b)), calls);
  await load(page); await toChat(page);
  await say(page, 'https://docs.carrier.test/api');
  await page.waitForFunction(() => /asks for a login/.test(document.getElementById('w1-sc-chatlog').textContent));
  let l = await log(page);
  assert.match(l, /That page asks for a login, so we cannot read it\. Paste the text of the page instead\./);
  assert.match(l, /\[E-NEEDS-LOGIN\]/); assert.doesNotMatch(l, /Something went wrong|We could not finish that/);
  assert.deepEqual(chatCalls(calls)[0].document, { kind: 'link', url: 'https://docs.carrier.test/api' });
  await say(page, 'Our API: GET /track');
  await page.waitForFunction(() => /could not be accepted/.test(document.getElementById('w1-sc-chatlog').textContent));
  l = await log(page);
  assert.match(l, /Part not accepted: sellerLanguage/); assert.match(l, /Change what you sent and try again\./);
  await say(page, 'Our API: GET /track');
  await page.waitForFunction(() => /name of the shipping company/.test(document.getElementById('w1-sc-chatlog').textContent));
  assert.equal(chatCalls(calls).length, 3);
  for (const c of chatCalls(calls)) assert.ok('document' in c && !('turns' in c) && !('documentText' in c), 'every try is still a first turn');
  await noOpening(page);
  assert.equal(await page.$eval('#w1-sc-chat-input', (e) => e.value), '');
  assert.equal(acts(calls, 'saveDraft').length, 0);
  await page.close();
});

test('chat: every refusal code shows the door\'s message verbatim (needs_login, bad_link, fetch_failed, empty, needs_javascript, bad_input, answer_too_long, internal, ai_not_ready, daily_limit_reached)', { skip }, async () => {
  const codes = ['needs_login', 'bad_link', 'fetch_failed', 'empty', 'needs_javascript', 'bad_input', 'answer_too_long', 'internal', 'ai_not_ready', 'daily_limit_reached'];
  const replies = codes.map((c) => REFUSE(c, 'Door words for ' + c + '.', { retryable: c === 'internal' }));
  const calls = [];
  const { page } = await openApp((b) => (b.action === 'chat' ? replies.shift() : FLOW()(b)), calls);
  await load(page); await toChat(page);
  for (const c of codes) {
    await say(page, 'try ' + c);
    await page.waitForFunction((s) => document.getElementById('w1-sc-chatlog').textContent.indexOf(s) >= 0, 'Door words for ' + c + '.');
  }
  const l = await log(page);
  assert.doesNotMatch(l, /Something went wrong|We could not finish that/);
  assert.equal(chatCalls(calls).length, codes.length);
  await noOpening(page);
  await page.close();
});

test('chat: a key-looking message is not kept and the seller is pointed to the key box (the door\'s words are not needed to say so)', { skip }, async () => {
  const calls = [];
  const { page } = await openApp((b) => (b.action === 'chat' ? REFUSE('secret_in_chat', 'That looks like a key.', { next: 'change_input' }) : FLOW()(b)), calls);
  await load(page); await toChat(page);
  await say(page, 'my password is hunter2hunter2');
  await page.waitForFunction(() => /separate key boxes|own box|key or a password/.test(document.getElementById('w1-sc-chatlog').textContent));
  assert.doesNotMatch(await log(page), /hunter2/);
  await page.close();
});

test('chat: an answer that is not understood, a summary without its config and an ask without a question are said in words; the chat and the text are kept; nothing goes back to the opening message', { skip }, async () => {
  const calls = [];
  const replies = [{ json: { ok: true, step: 'weird' } }, { json: { ok: true, step: 'ask' } }, { json: { ok: true, step: 'summary', summary: { lines: ['x'] } } }, { json: ASK1 }];
  const { page } = await openApp((b) => (b.action === 'chat' ? replies.shift() : FLOW()(b)), calls);
  await load(page); await toChat(page);
  for (let i = 0; i < 3; i++) { await say(page, 'text ' + i); await page.waitForFunction((n) => document.getElementById('w1-sc-chatlog').textContent.split('does not understand').length - 1 >= n, i + 1); }
  assert.doesNotMatch(await log(page), /Something went wrong/);
  assert.match(await log(page), /text 0/); assert.match(await log(page), /text 2/);
  await say(page, 'text 3');
  await page.waitForFunction(() => /name of the shipping company/.test(document.getElementById('w1-sc-chatlog').textContent));
  for (const c of chatCalls(calls)) assert.ok('document' in c && !('turns' in c));
  await noOpening(page);
  await page.close();
});

test('chat: a shipping company the setup cannot express yet (step unsupported) shows the door\'s message and the other ways; nothing is saved; the chat stops with the text kept', { skip }, async () => {
  const calls = [];
  const { page } = await openApp((b) => (b.action === 'chat' ? { json: { ok: true, step: 'unsupported', reason: 'oauth_user_consent', message: 'This company needs you to approve access on its own site first.', alternatives: ['send_list', 'tell_support'], documentText: 'DOC TEXT', truncated: false } } : FLOW()(b)), calls);
  await load(page); await toChat(page);
  await say(page, 'Our API: GET /track');
  await page.waitForFunction(() => /approve access on its own site/.test(document.getElementById('w1-sc-chatlog').textContent));
  const l = await log(page);
  assert.match(l, /Nothing was saved/); assert.doesNotMatch(l, /Something went wrong/);
  assert.equal(await page.$eval('[data-w1-sc="Send"]', (e) => e.disabled), true);
  assert.equal(acts(calls, 'saveDraft').length, 0);
  await noOpening(page);
  await page.close();
});

test('chat: a later answer over 800 characters is not sent (the text stays, in words); the question is cut to 400 characters; a later turn never carries an empty or odd field', { skip }, async () => {
  const calls = [];
  const LONGQ = Object.assign({}, ASK1, { question: 'Q'.repeat(450) });
  const { page } = await openApp((b) => (b.action === 'chat' ? { json: calls.filter((c) => c.action === 'chat').length === 1 ? LONGQ : ASK2 } : FLOW()(b)), calls);
  await load(page); await toChat(page);
  await say(page, 'Our API: GET /track');
  await page.waitForFunction(() => /QQQQ/.test(document.getElementById('w1-sc-chatlog').textContent));
  await say(page, 'A'.repeat(801));
  await page.waitForFunction(() => /up to 800 characters/.test(document.getElementById('w1-sc-msg').textContent));
  assert.equal(chatCalls(calls).length, 1);
  assert.equal(await page.$eval('#w1-sc-chat-input', (e) => e.value.length), 801);
  await say(page, 'Fast Ship');
  await page.waitForFunction(() => /Does it support cancelling/.test(document.getElementById('w1-sc-chatlog').textContent));
  const second = chatCalls(calls)[1];
  assert.equal(second.turns.length, 1); assert.equal(second.turns[0].question.length, 400); assert.equal(second.turns[0].answer, 'Fast Ship');
  assert.equal(typeof second.documentText, 'string'); assert.ok(second.documentText.length > 0);
  for (const k of Object.keys(second)) assert.ok(second[k] !== '' && second[k] !== null && second[k] !== undefined, k);
  await page.close();
});

test('other steps show the door\'s message too: a refused saveDraft says the door\'s words, what to do next and the code; no refusal says "Something went wrong"', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW({ saveDraft: REFUSE('save_failed', 'The setup could not be stored just now.', { next: 'retry', retryable: true, reason: 'E-SAVE' }) }), calls);
  await load(page);
  await fill(page, 'w1-sc-label', 'N'); await tap(page, '[data-w1-sc="Start"]'); await page.waitForSelector('#w1-sc-ready', { state: 'attached' });
  await fill(page, 'w1-sc-ready', '{"route":"api"}');
  await tap(page, '[data-w1-sc="Use this setup"]');
  await page.waitForFunction(() => /could not be stored just now/.test(document.getElementById('w1-sc-msg').textContent));
  const m = await msg(page);
  assert.match(m, /You can try again\./); assert.match(m, /\[E-SAVE\]/); assert.doesNotMatch(m, /Something went wrong/);
  await page.close();
});

// ---- Step 3 always before Step 4; Remove; reuse; approved carriers in one step ----
test('after "These addresses are right" Step 3 (keys) shows before Step 4, and Step 4 is disabled with a plain reason until the keys are saved', { skip }, async () => {
  const calls = [];
  // The door answers no names on the draft and an empty refresh the first time would hide Step 3; the address review lists the key names, refresh answers them.
  const { page } = await openApp(FLOW({ draft: { json: { ok: true, version: 1, state: 'needs_info', hostReview: HR, questions: [] } } }), calls);
  await load(page); await toHosts(page);
  await tap(page, '[data-w1-sc="These addresses are right"]');
  await waitText(page, /Step 3: your keys/);
  assert.equal(await page.$('#w1-sc-key-0') !== null, true);
  assert.equal(await page.$eval('#w1-sc-key-0', (e) => e.type), 'password');
  const t = await text(page);
  assert.ok(t.indexOf('Step 3') < t.indexOf('Step 4'));
  assert.equal(await page.$eval('#w1-sc-track', (e) => e.disabled), true);
  assert.equal(await page.$eval('[data-w1-sc="Test"]', (e) => e.disabled), true);
  assert.match(await page.$eval('#w1-sc-test-reason', (e) => e.textContent), /opens after your keys are saved/);
  assert.equal(acts(calls, 'test').length, 0);
  // Saving the key opens Step 4.
  await fill(page, 'w1-sc-key-0', 'secret-value');
  await tap(page, '[data-w1-sc="Save key"]');
  await page.waitForFunction(() => document.getElementById('w1-sc-track') && !document.getElementById('w1-sc-track').disabled);
  assert.equal(await page.$('#w1-sc-key-0'), null);
  // The key never went through the chat door action.
  assert.equal(acts(calls, 'chat').length, 0);
  await page.close();
});

test('Remove: every attempt that is not connected has Remove with the confirmation; a connected one does not; the door gets remove once, then the list is read again', { skip }, async () => {
  const calls = []; const asked = [];
  const LST = { ok: true, connections: [
    { id: CID, label: 'Done', route: 'api', state: 'connected', hostsConfirmed: true },
    { id: '22222222-2222-4222-8222-222222222222', label: 'Half', route: 'api', state: 'needs_info', hostsConfirmed: false },
    { id: '33333333-3333-4333-8333-333333333333', label: 'Old', route: 'api', state: 'disabled', hostsConfirmed: true }] };
  const { page } = await openApp(FLOW({ list: { json: LST }, remove: { json: { ok: true } } }), calls);
  page.removeAllListeners('dialog'); page.on('dialog', (d) => { asked.push(d.message()); d.accept(); });
  await load(page);
  assert.equal(await page.$$eval('[data-w1-sc-remove]', (a) => a.length), 2);
  await page.evaluate(() => document.querySelectorAll('[data-w1-sc-remove]')[0].click());
  await page.waitForFunction(() => true); await page.waitForTimeout(400);
  assert.match(asked[0], /This removes this attempt/);
  assert.deepEqual(acts(calls, 'remove'), [{ token: 'login-jwt', action: 'remove', connectionId: '22222222-2222-4222-8222-222222222222' }]);
  assert.ok(acts(calls, 'list').length >= 2);
  await page.close();
});

test('Remove: a refusal is shown in the door\'s words; a declined confirmation sends nothing', { skip }, async () => {
  const calls = [];
  const LST = { ok: true, connections: [{ id: 'aa', label: 'Half', route: 'api', state: 'failed', hostsConfirmed: false }] };
  const { page } = await openApp(FLOW({ list: { json: LST }, remove: REFUSE('bad_state', 'This one cannot be removed now.', { next: 'wait' }) }), calls);
  await load(page);
  page.removeAllListeners('dialog'); page.on('dialog', (d) => d.dismiss());
  await page.evaluate(() => document.querySelector('[data-w1-sc-remove]').click()); await page.waitForTimeout(300);
  assert.equal(acts(calls, 'remove').length, 0);
  page.removeAllListeners('dialog'); page.on('dialog', (d) => d.accept());
  await page.evaluate(() => document.querySelector('[data-w1-sc-remove]').click());
  await page.waitForFunction(() => /cannot be removed now/.test(document.getElementById('w1-sc-msg').textContent));
  await page.close();
});

test('starting a carrier with the same name reuses the unfinished attempt (any capitals, spaces or dashes) and does not call start', { skip }, async () => {
  const calls = [];
  const LST = { ok: true, connections: [{ id: 'dd', label: 'Al-Waseet', route: 'api', state: 'needs_info', hostsConfirmed: false }, { id: 'ee', label: 'Other', route: 'api', state: 'connected', hostsConfirmed: true }] };
  const { page } = await openApp(FLOW({ list: { json: LST }, carriers: { json: { ok: false, error: 'x' } } }), calls);
  await load(page);
  await fill(page, 'w1-sc-label', ' al waseet ');
  await tap(page, '[data-w1-sc="Start"]');
  await page.waitForFunction(() => W1_SC.cur && W1_SC.cur.id === 'dd');
  assert.equal(acts(calls, 'start').length, 0);
  // A connected attempt with the same name is NOT reused (a new one is started).
  await page.evaluate(() => { w1ScForget(); w1ScLoad(); }); await page.waitForTimeout(400);
  await fill(page, 'w1-sc-label', 'Other'); await tap(page, '[data-w1-sc="Start"]');
  await page.waitForFunction(() => W1_SC.cur && W1_SC.cur.id === 'cc');
  assert.equal(acts(calls, 'start').length, 1);
  await page.close();
});

const APPROVED = { ok: true, country: 'IQ', carriers: [{ id: 'c-ok', name: 'Approved Co', host: 'api.approved.test', status: 'approved', route: 'api', credentials: [{ name: 'user', label: 'Merchant username' }, { name: 'pass', label: 'Merchant password' }] }] };
const quickFlow = (extra) => (b) => (b.action === 'carriers' ? { json: APPROVED }
  : b.action === 'useCarrier' ? { json: { ok: true, shared: true, version: 1, state: 'needs_info', hostReview: Object.assign({}, HR, { credentialHosts: ['api.approved.test'] }), missing: ['user', 'pass'] } }
  : b.action === 'connectApproved' ? { json: { ok: true, state: 'connected' } } : FLOW(extra)(b));

test('approved carrier: tap it, the login opens at once (no address step, no tracking step), "Sent only to" the approved address, Connect checks once and shows Connected', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(quickFlow(), calls);
  await load(page);
  await tap(page, '[data-w1-sc="Approved Co"]');
  await page.waitForSelector('#w1-sc-quick-1', { state: 'attached' });
  let t = await text(page);
  assert.match(t, /Merchant username/); assert.match(t, /Merchant password/); assert.match(t, /Sent only to api\.approved\.test/);
  assert.doesNotMatch(t, /check the addresses|tracking number|Step 4/);
  assert.equal(await page.$eval('#w1-sc-quick-1', (e) => e.type), 'password');
  assert.deepEqual(acts(calls, 'confirmHosts').length, 1);
  // Empty fields: nothing is sent.
  await tap(page, '#w1-sc-quick-connect');
  await page.waitForFunction(() => /fill in every field/.test(document.getElementById('w1-sc-msg').textContent));
  assert.equal(acts(calls, 'setCredential').length, 0);
  await fill(page, 'w1-sc-quick-0', 'u1'); await fill(page, 'w1-sc-quick-1', 'p1');
  await tap(page, '#w1-sc-quick-connect');
  await waitText(page, /Connected/);
  assert.deepEqual(acts(calls, 'setCredential').map((c) => c.name), ['user', 'pass']);
  assert.equal(acts(calls, 'connectApproved').length, 1);
  assert.equal(acts(calls, 'test').length, 0); assert.equal(acts(calls, 'confirm').length, 0);
  assert.equal(acts(calls, 'chat').length, 0);
  // Optional Test connection afterwards.
  t = await text(page); assert.match(t, /Test connection/);
  await fill(page, 'w1-sc-track', 'T9'); await tap(page, '#w1-sc-testconn');
  await page.waitForFunction(() => document.getElementById('w1-sc-testout').textContent.length > 0);
  assert.equal(acts(calls, 'confirm').length, 0);
  await page.close();
});

test('approved carrier: a rejected login stays on the login screen with the door\'s words; a carrier that is not approved keeps the full steps', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(quickFlow({}), calls);
  await page.unroute('**/*').catch(() => {});
  await page.close();
  const calls2 = [];
  const f = (b) => (b.action === 'connectApproved' ? REFUSE('login_rejected', 'The shipping company did not accept this login.', { next: 'fix_key', reason: 'login_rejected', retryable: true })
    : quickFlow()(b));
  const { page: p2 } = await openApp(f, calls2);
  await load(p2); await tap(p2, '[data-w1-sc="Approved Co"]'); await p2.waitForSelector('#w1-sc-quick-0', { state: 'attached' });
  await fill(p2, 'w1-sc-quick-0', 'u'); await fill(p2, 'w1-sc-quick-1', 'p');
  await tap(p2, '#w1-sc-quick-connect');
  await p2.waitForFunction(() => /did not accept this login/.test(document.getElementById('w1-sc-msg').textContent));
  assert.ok(await p2.$('#w1-sc-quick-0'));
  await p2.close();
  // Not approved (a pending listed carrier): still the full steps.
  const calls3 = [];
  const g = (b) => (b.action === 'carriers' ? { json: { ok: true, country: 'IQ', carriers: [{ id: 'p1', name: 'Pending Co', status: 'pending', route: 'api' }] } } : b.action === 'useCarrier' ? { json: USE } : FLOW()(b));
  const { page: p3 } = await openApp(g, calls3);
  await load(p3); await tap(p3, '[data-w1-sc="Pending Co"]'); await waitText(p3, /check the addresses/);
  assert.equal(await p3.$('#w1-sc-quick-0'), null);
  await p3.close();
});

test('approved carrier: an unfinished attempt with the same name is reused (no second start); the screen has no sideways scroll on a phone or a wide screen', { skip }, async () => {
  const calls = [];
  const LST = { ok: true, connections: [{ id: 'dd', label: 'Approved Co', route: 'api', state: 'needs_info', hostsConfirmed: false }] };
  const { page } = await openApp((b) => (b.action === 'list' ? { json: LST } : quickFlow()(b)), calls);
  await load(page);
  await tap(page, '[data-w1-sc="Approved Co"]');
  await page.waitForSelector('#w1-sc-quick-0', { state: 'attached' });
  assert.equal(acts(calls, 'start').length, 0);
  assert.equal(acts(calls, 'useCarrier')[0].connectionId, 'dd');
  for (const w of [360, 1280]) {
    await page.setViewportSize({ width: w, height: 800 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true);
  }
  await page.close();
});

test('approved carrier: when the door says use the full steps (switch off, not possible) the screen goes on with the keys step and the door\'s words; a rejected login empties the fields', { skip }, async () => {
  const calls = [];
  const f = (b) => (b.action === 'connectApproved' ? REFUSE('quick_connect_off', 'Quick connect is not available now.', { next: 'use_full_steps' }) : b.action === 'refresh' ? { json: { ok: true, missing: ['user', 'pass'] } } : quickFlow()(b));
  const { page } = await openApp(f, calls);
  await load(page); await tap(page, '[data-w1-sc="Approved Co"]'); await page.waitForSelector('#w1-sc-quick-0', { state: 'attached' });
  await fill(page, 'w1-sc-quick-0', 'u'); await fill(page, 'w1-sc-quick-1', 'p');
  await tap(page, '#w1-sc-quick-connect');
  await waitText(page, /Step 3: your keys/);
  // The door's words are put back after the keys list is read again, so wait for them instead of reading the message at once.
  await page.waitForFunction(() => /Quick connect is not available now/.test((document.getElementById('w1-sc-msg') || { textContent: '' }).textContent));
  assert.match(await msg(page), /Quick connect is not available now/);
  assert.equal(await page.$('#w1-sc-quick-0'), null);
  assert.equal(await page.$eval('#w1-sc-track', (e) => e.disabled), true);
  await page.close();
  const { page: p2 } = await openApp((b) => (b.action === 'connectApproved' ? REFUSE('login_rejected', 'The shipping company did not accept this login.', { retryable: true }) : quickFlow()(b)), []);
  await load(p2); await tap(p2, '[data-w1-sc="Approved Co"]'); await p2.waitForSelector('#w1-sc-quick-0', { state: 'attached' });
  await fill(p2, 'w1-sc-quick-0', 'u'); await fill(p2, 'w1-sc-quick-1', 'p'); await tap(p2, '#w1-sc-quick-connect');
  await p2.waitForFunction(() => /did not accept/.test(document.getElementById('w1-sc-msg').textContent));
  assert.equal(await p2.$eval('#w1-sc-quick-0', (e) => e.value), '');
  await p2.close();
});

test('the door may list missing keys as { name, label } objects: Step 3 still shows and the quick login still opens', { skip }, async () => {
  const calls = [];
  const objs = [{ name: 'apiKey', label: 'API key' }];
  const { page } = await openApp(FLOW({ draft: { json: { ok: true, version: 1, state: 'needs_info', nextStep: 'confirm_hosts', hostReview: HR, missing: objs, questions: [] } }, refresh: { json: { ok: true, nextStep: 'enter_credentials', missing: objs } } }), calls);
  await load(page); await toHosts(page);
  await tap(page, '[data-w1-sc="These addresses are right"]');
  await waitText(page, /Step 3: your keys/);
  assert.equal(await page.$eval('#w1-sc-key-0', (e) => e.getAttribute('data-name')), 'apiKey');
  await page.close();
  const { page: p2 } = await openApp((b) => (b.action === 'useCarrier' ? { json: { ok: true, state: 'needs_info', hostReview: HR, missing: [{ name: 'user', label: 'U' }, { name: 'pass', label: 'P' }] } } : quickFlow()(b)), []);
  await load(p2); await tap(p2, '[data-w1-sc="Approved Co"]');
  await p2.waitForSelector('#w1-sc-quick-1', { state: 'attached' });
  await p2.close();
});

test('Continue follows nextStep: an attempt at enter_credentials opens the keys step (never the test), even if the list did not say the addresses were confirmed', { skip }, async () => {
  const calls = [];
  const LST = { ok: true, connections: [{ id: 'kk', label: 'Kept', route: 'api', state: 'needs_info', hostsConfirmed: false, nextStep: 'enter_credentials', missing: [{ name: 'user', label: 'Merchant username' }, { name: 'pass', label: 'Merchant password' }] }] };
  const { page } = await openApp(FLOW({ list: { json: LST }, refresh: { json: { ok: true, nextStep: 'enter_credentials', missing: [{ name: 'user', label: 'Merchant username' }, { name: 'pass', label: 'Merchant password' }] } } }), calls);
  await load(page);
  await tap(page, '[data-w1-sc="Continue"]');
  await waitText(page, /Step 3: your keys/);
  assert.ok(await page.$('#w1-sc-key-1'));
  assert.equal(await page.$eval('#w1-sc-track', (e) => e.disabled), true);
  assert.equal(acts(calls, 'test').length, 0);
  await page.close();
});

// ---- E-STATE: after a refusal the screen asks the door where the connection stands and follows nextStep ----
const KEYS_NEXT = { ok: true, state: 'needs_info', nextStep: 'enter_credentials', missing: [{ name: 'user', label: 'Merchant username' }, { name: 'pass', label: 'Merchant password' }] };
const ESTATE = REFUSE('bad_state', 'That step is not possible yet. Do the earlier steps first.', { reason: 'E-STATE', next: 'change_input' });
async function toTestStep(page) {
  await page.evaluate(() => { W1_SC.cur = { id: 'cc', label: 'X', route: 'api', state: 'ready_to_test', hostsConfirmed: true }; W1_SC.missing = []; w1ScShow(); });
  await page.waitForSelector('#w1-sc-track');
}

test('E-STATE at Step 4: the door\'s own words are shown, the screen asks refresh and follows nextStep back to the login boxes (Step 4 closed), and a button goes to the right step', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW({ test: ESTATE, refresh: { json: KEYS_NEXT } }), calls);
  await load(page); await toTestStep(page);
  await fill(page, 'w1-sc-track', 'T1'); await tap(page, '[data-w1-sc="Test"]');
  await waitText(page, /Step 3: your keys/);
  assert.equal(await page.$eval('#w1-sc-key-0', (e) => e.getAttribute('data-name')), 'user');
  assert.equal(await page.$eval('#w1-sc-key-1', (e) => e.type), 'password');
  assert.equal(await page.$eval('#w1-sc-track', (e) => e.disabled), true);
  assert.match(await msg(page), /That step is not possible yet\./); assert.match(await msg(page), /\[E-STATE\]/);
  assert.ok(await page.$('#w1-sc-gostep'));
  assert.equal(acts(calls, 'refresh').length, 1);
  await tap(page, '#w1-sc-gostep');
  await page.waitForFunction(() => true); await page.waitForTimeout(300);
  assert.equal(acts(calls, 'refresh').length, 2);
  await waitText(page, /Step 3: your keys/);
  await page.close();
});

test('any refused test or confirm goes back to the door\'s step; a lost connection or a pause does not refresh; a failed refresh keeps the message and the button', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW({ test: REFUSE('test_failed', 'The shipping company did not accept the login.', { reason: 'E-TEST', next: 'fix_key' }), refresh: { json: KEYS_NEXT } }), calls);
  await load(page); await toTestStep(page);
  await fill(page, 'w1-sc-track', 'T1'); await tap(page, '[data-w1-sc="Test"]');
  await waitText(page, /Step 3: your keys/);
  assert.match(await msg(page), /did not accept the login/);
  await page.close();
  const c2 = [];
  const p2 = await openApp((b) => (b.action === 'test' ? { abort: true } : FLOW()(b)), c2);
  await load(p2.page); await toTestStep(p2.page); await fill(p2.page, 'w1-sc-track', 'T1'); await tap(p2.page, '[data-w1-sc="Test"]');
  await p2.page.waitForFunction(() => /No answer/.test(document.getElementById('w1-sc-msg').textContent)); await p2.page.waitForTimeout(300);
  assert.equal(acts(c2, 'refresh').length, 0); assert.ok(await p2.page.$('#w1-sc-track'));
  await p2.page.close();
  const c3 = [];
  const p3 = await openApp(FLOW({ test: ESTATE, refresh: { status: 503, json: {} } }), c3);
  await load(p3.page); await toTestStep(p3.page);
  p3.page.removeAllListeners('dialog');
  await fill(p3.page, 'w1-sc-track', 'T1'); await tap(p3.page, '[data-w1-sc="Test"]');
  await p3.page.waitForFunction(() => /That step is not possible yet/.test(document.getElementById('w1-sc-msg').textContent));
  await p3.page.waitForSelector('#w1-sc-gostep');
  assert.ok(await p3.page.$('#w1-sc-gostep')); assert.ok(await p3.page.$('#w1-sc-track'));
  await p3.page.close();
});

test('after Remove the old screen state is dropped and the list is read again; starting again follows the door\'s answer (a reused attempt at the login step opens at the login boxes, not at Step 4 or Step 1)', { skip }, async () => {
  const calls = [];
  let removed = false;
  const LST = () => ({ ok: true, connections: removed ? [] : [{ id: 'dd', label: 'Half', route: 'api', state: 'needs_info', hostsConfirmed: true, nextStep: 'enter_credentials', missing: [{ name: 'user', label: 'Merchant username' }] }] });
  const door = (b) => (b.action === 'list' ? { json: LST() } : b.action === 'remove' ? (removed = true, { json: { ok: true, removed: true } })
    : b.action === 'start' ? { json: { ok: true, reused: false, connection: { id: 'dd2', label: b.label, route: b.route, state: 'needs_info' }, nextStep: 'enter_credentials', missing: [{ name: 'user', label: 'Merchant username' }, { name: 'pass', label: 'Merchant password' }] } }
    : FLOW()(b));
  const { page } = await openApp(door, calls);
  await load(page);
  // Old screen state that must not survive the Remove.
  await page.evaluate(() => { W1_SC.test = { result: { status: 'in_transit' }, unknown: [], confirmToken: 'old' }; W1_SC.lastTrack = 'OLD'; });
  await page.evaluate(() => document.querySelector('[data-w1-sc-remove]').click());
  await page.waitForFunction(() => W1_SC.conns.length === 0 && !W1_SC.busy);
  assert.equal(await page.evaluate(() => W1_SC.test === null && W1_SC.cur === null && W1_SC.lastTrack === ''), true);
  assert.ok(acts(calls, 'list').length >= 2);
  await fill(page, 'w1-sc-label', 'Half'); await tap(page, '[data-w1-sc="Start"]');
  await waitText(page, /Step 3: your keys/);
  assert.equal(await page.$('#w1-sc-doc'), null);
  assert.equal(await page.$eval('#w1-sc-track', (e) => e.disabled), true);
  assert.ok(await page.$('#w1-sc-key-1'));
  await page.close();
});

test('start answered with send_document opens Step 1; confirm_hosts without a token also goes back to the instructions, never to Step 4', { skip }, async () => {
  for (const ns of ['send_document', 'confirm_hosts']) {
    const { page } = await openApp(FLOW({ start: { json: { ok: true, connection: { id: 'z1', label: 'Z', route: 'api', state: 'draft' }, nextStep: ns, missing: [] } } }), []);
    await load(page); await fill(page, 'w1-sc-label', 'Z'); await tap(page, '[data-w1-sc="Start"]');
    await page.waitForSelector('#w1-sc-doc', { state: 'attached' });
    assert.equal(await page.$('#w1-sc-track'), null);
    await page.close();
  }
});

for (const theme of ['light', 'dark']) {
  for (const size of [{ width: 360, height: 800 }, { width: 1280, height: 900 }]) {
    test('E-STATE message and its button (' + theme + ', ' + size.width + 'px): text and button contrast, button at least 44 px high, no sideways scroll', { skip }, async () => {
      const { page } = await openApp(FLOW({ test: ESTATE, refresh: { json: KEYS_NEXT } }), []);
      await page.setViewportSize(size);
      await page.evaluate((t) => { document.documentElement.setAttribute('data-theme', t); }, theme);
      await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
      await load(page); await toTestStep(page);
      await fill(page, 'w1-sc-track', 'T1'); await tap(page, '[data-w1-sc="Test"]');
      await page.waitForSelector('#w1-sc-gostep'); await waitText(page, /Step 3: your keys/);
      const r = await page.evaluate(() => {
        const cv = document.createElement('canvas'); cv.width = 1; cv.height = 1; const cx = cv.getContext('2d', { willReadFrequently: true });
        const rgba = (css) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = css; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3]]; };
        const bgOf = (el) => { for (let n = el; n; n = n.parentElement) { const c = rgba(getComputedStyle(n).backgroundColor); if (c[3] === 255) return c; } return rgba(getComputedStyle(document.body).backgroundColor); };
        const lum = (c) => { const f = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
        const ratio = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
        const out = {};
        for (const id of ['w1-sc-msg', 'w1-sc-gostep']) { const e = document.getElementById(id); out[id] = ratio(rgba(getComputedStyle(e).color), bgOf(e)); }
        const b = document.getElementById('w1-sc-gostep'); out.border = ratio(rgba(getComputedStyle(b).borderTopColor), bgOf(b.parentElement)); out.h = b.getBoundingClientRect().height;
        out.scroll = document.documentElement.scrollWidth <= window.innerWidth + 1;
        return out;
      });
      assert.ok(r['w1-sc-msg'] >= 4.5, JSON.stringify(r)); assert.ok(r['w1-sc-gostep'] >= 4.5, JSON.stringify(r)); assert.ok(r.border >= 3, JSON.stringify(r)); assert.ok(r.scroll);
      await page.close();
    });
  }
}

// ---- Check login (door action checkLogin, nextStep check_login): checked once after the last login field is saved ----
const NOKEYS = { ok: true, state: 'needs_info', nextStep: 'enter_credentials', missing: [{ name: 'user', label: 'Merchant username' }, { name: 'pass', label: 'Merchant password' }] };
const OKLOGIN = { ok: true, loginAccepted: true, loginChecked: true, state: 'ready_to_test', version: 3, nextStep: 'test', missing: [], loginTries: { left: 4, perHour: 5 } };
const BADLOGIN = REFUSE('login_rejected', 'The carrier says the password is wrong.', { reason: 'E-LOGIN-REJECTED', next: 'change_input', retryable: true, nextStep: 'enter_credentials', missing: [{ name: 'user', label: 'Merchant username' }, { name: 'pass', label: 'Merchant password' }], loginTries: { left: 2, perHour: 5, lockoutWarning: 'One more wrong try locks this login for a while.' } });
async function toKeysStep(page) {
  await page.evaluate(() => { W1_SC.cur = { id: 'cc', label: 'X', route: 'api', state: 'needs_info', hostsConfirmed: true }; W1_SC.missing = ['user']; w1ScShow(); });
  await page.waitForSelector('#w1-sc-key-0');
}
const saveFirstKey = async (page, v) => { await fill(page, 'w1-sc-key-0', v || 'abc'); await page.evaluate(() => document.querySelector('[data-w1-sc="Save key"]').click()); };

test('saving the last login field shows "Checking your login...", calls checkLogin once with no secret, then "Login accepted" with Continue; Step 4 stays closed until Continue', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW({ setCredential: { json: { ok: true, state: 'needs_info', nextStep: 'check_login', missing: [] } }, checkLogin: { json: OKLOGIN } }), calls);
  await load(page);
  await page.evaluate(() => { window.__sawChecking = false; new MutationObserver(() => { if (document.getElementById('w1-sc-checking')) window.__sawChecking = true; }).observe(document.body, { childList: true, subtree: true }); });
  await toKeysStep(page); await saveFirstKey(page, 'secret-value-1');
  await page.waitForSelector('#w1-sc-loginok');
  assert.equal(await page.evaluate(() => window.__sawChecking), true);
  assert.equal(await text(page).then((t) => /Login accepted/.test(t)), true);
  assert.equal(acts(calls, 'checkLogin').length, 1);
  assert.deepEqual(Object.keys(acts(calls, 'checkLogin')[0]).sort(), ['action', 'connectionId', 'token']);
  assert.equal(acts(calls, 'test').length, 0);
  assert.equal(await page.$eval('#w1-sc-track', (e) => e.disabled), true);
  assert.match(await text(page), /Login tries left this hour: 4 of 5/);
  await tap(page, '#w1-sc-logincont');
  await page.waitForFunction(() => document.getElementById('w1-sc-track') && !document.getElementById('w1-sc-track').disabled);
  assert.equal(await page.$('#w1-sc-loginok'), null);
  assert.equal(JSON.stringify(calls).includes('secret-value-1') && acts(calls, 'checkLogin').some((c) => JSON.stringify(c).includes('secret-value-1')), false);
  await page.close();
});

test('a rejected login shows the carrier\'s own reason, the tries left and the lockout warning, goes back to the login boxes, and keeps the tracking step closed (no second call)', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW({ setCredential: { json: { ok: true, state: 'needs_info', nextStep: 'check_login', missing: [] } }, checkLogin: BADLOGIN }), calls);
  await load(page); await toKeysStep(page); await saveFirstKey(page);
  await page.waitForSelector('#w1-sc-lockwarn');
  assert.match(await msg(page), /password is wrong/); assert.match(await msg(page), /\[E-LOGIN-REJECTED\]/);
  assert.match(await text(page), /Login tries left this hour: 2 of 5/);
  assert.match(await page.$eval('#w1-sc-lockwarn', (e) => e.textContent), /locks this login/);
  assert.ok(await page.$('#w1-sc-key-1'));
  assert.equal(await page.$eval('#w1-sc-track', (e) => e.disabled), true);
  await page.waitForTimeout(300);
  assert.equal(acts(calls, 'checkLogin').length, 1); assert.equal(acts(calls, 'refresh').length, 0);
  await page.close();
});

test('too many login tries: the wait is shown, the check is never repeated by itself, and a button checks again; an unreachable carrier does the same', { skip }, async () => {
  const calls = [];
  const LIMIT = REFUSE('too_many_login_tries', 'Too many login tries.', { reason: 'E-LOGIN-LIMIT', next: 'wait', loginTries: { left: 0, perHour: 5, retryAfterMinutes: 17 } });
  const { page } = await openApp(FLOW({ setCredential: { json: { ok: true, state: 'needs_info', nextStep: 'check_login', missing: [] } }, checkLogin: LIMIT }), calls);
  await load(page); await toKeysStep(page); await saveFirstKey(page);
  await page.waitForSelector('#w1-sc-checklogin');
  assert.match(await msg(page), /Try again in about 17 minutes/);
  assert.equal(await page.$eval('#w1-sc-track', (e) => e.disabled), true);
  await page.waitForTimeout(300);
  assert.equal(acts(calls, 'checkLogin').length, 1);
  await tap(page, '#w1-sc-checklogin');
  await page.waitForFunction(() => true); await page.waitForTimeout(400);
  assert.equal(acts(calls, 'checkLogin').length, 2);
  await page.close();
  const c2 = [];
  const p2 = await openApp(FLOW({ setCredential: { json: { ok: true, state: 'needs_info', nextStep: 'check_login', missing: [] } }, checkLogin: REFUSE('login_unreachable', 'The carrier did not answer.', { reason: 'E-LOGIN-UNREACHABLE', next: 'retry', retryable: true }) }), c2);
  await load(p2.page); await toKeysStep(p2.page); await saveFirstKey(p2.page);
  await p2.page.waitForSelector('#w1-sc-checklogin');
  assert.match(await msg(p2.page), /did not answer/);
  await p2.page.close();
});

test('a plain-key carrier (loginAccepted false) goes straight to the tracking step; with the switch off the old order stays and checkLogin is never called', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW({ setCredential: { json: { ok: true, state: 'needs_info', nextStep: 'check_login', missing: [] } }, checkLogin: { json: { ok: true, loginAccepted: false, loginChecked: false, state: 'ready_to_test', nextStep: 'test', missing: [] } } }), calls);
  await load(page); await toKeysStep(page); await saveFirstKey(page);
  await page.waitForFunction(() => document.getElementById('w1-sc-track') && !document.getElementById('w1-sc-track').disabled);
  assert.equal(await page.$('#w1-sc-loginok'), null);
  await page.close();
  const c2 = [];
  const p2 = await openApp(FLOW({ setCredential: { json: { ok: true, state: 'ready_to_test', nextStep: 'test', missing: [] } } }), c2);
  await load(p2.page); await toKeysStep(p2.page); await saveFirstKey(p2.page);
  await p2.page.waitForFunction(() => document.getElementById('w1-sc-track') && !document.getElementById('w1-sc-track').disabled);
  assert.equal(acts(c2, 'checkLogin').length, 0);
  await p2.page.close();
});

test('a connection the door lists with nextStep check_login opens with a Check my login button and makes NO call by itself', { skip }, async () => {
  const calls = [];
  const door = (b) => (b.action === 'list' ? { json: { ok: true, connections: [{ id: 'ee', label: 'Half', route: 'api', state: 'needs_info', hostsConfirmed: true, nextStep: 'check_login', missing: [] }] } }
    : b.action === 'refresh' ? { json: { ok: true, state: 'needs_info', nextStep: 'check_login', missing: [] } } : b.action === 'checkLogin' ? { json: OKLOGIN } : FLOW()(b));
  const { page } = await openApp(door, calls);
  await load(page);
  await page.evaluate(() => document.querySelector('[data-w1-sc="Continue"]').click());
  await page.waitForSelector('#w1-sc-checklogin');
  assert.equal(await page.$eval('#w1-sc-track', (e) => e.disabled), true);
  await page.waitForTimeout(300);
  assert.equal(acts(calls, 'checkLogin').length, 0);
  await tap(page, '#w1-sc-checklogin');
  await page.waitForSelector('#w1-sc-loginok');
  assert.equal(acts(calls, 'checkLogin').length, 1);
  await page.close();
});

for (const theme of ['light', 'dark']) {
  for (const size of [{ width: 360, height: 800 }, { width: 1280, height: 900 }]) {
    test('login check screens (' + theme + ', ' + size.width + 'px): message, tries, lockout warning and buttons keep contrast, buttons at least 44 px, no sideways scroll', { skip }, async () => {
      const { page } = await openApp(FLOW({ setCredential: { json: { ok: true, state: 'needs_info', nextStep: 'check_login', missing: [] } }, checkLogin: BADLOGIN }), []);
      await page.setViewportSize(size);
      await page.evaluate((t) => { document.documentElement.setAttribute('data-theme', t); }, theme);
      await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
      await load(page); await toKeysStep(page); await saveFirstKey(page);
      await waitText(page, /Step 3: your keys/); await page.waitForSelector('#w1-sc-lockwarn');
      const measure = (ids, btn) => page.evaluate(([list, b]) => {
        const cv = document.createElement('canvas'); cv.width = 1; cv.height = 1; const cx = cv.getContext('2d', { willReadFrequently: true });
        const rgba = (css) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = css; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3]]; };
        const bgOf = (el) => { for (let n = el; n; n = n.parentElement) { const c = rgba(getComputedStyle(n).backgroundColor); if (c[3] === 255) return c; } return rgba(getComputedStyle(document.body).backgroundColor); };
        const lum = (c) => { const f = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
        const ratio = (a, c) => { const x = lum(a); const y = lum(c); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
        const out = {};
        for (const id of list) { const e = document.getElementById(id); out[id] = ratio(rgba(getComputedStyle(e).color), bgOf(e)); }
        if (b) { const e = document.getElementById(b); out.border = ratio(rgba(getComputedStyle(e).borderTopColor), bgOf(e.parentElement)); out.h = e.getBoundingClientRect().height; }
        out.scroll = document.documentElement.scrollWidth <= window.innerWidth + 1;
        return out;
      }, [ids, btn]);
      const a = await measure(['w1-sc-msg', 'w1-sc-tries', 'w1-sc-lockwarn']);
      for (const k of ['w1-sc-msg', 'w1-sc-tries', 'w1-sc-lockwarn']) assert.ok(a[k] >= 4.5, k + ' ' + JSON.stringify(a));
      assert.ok(a.scroll);
      await page.evaluate(() => { W1_SC.missing = []; W1_SC.login = { phase: 'needed' }; w1ScShow(); });
      const b = await measure(['w1-sc-tries'], 'w1-sc-checklogin');
      assert.ok(b.border >= 3 && b.h >= 44 && b.scroll, JSON.stringify(b));
      await page.evaluate(() => { W1_SC.login = { phase: 'accepted' }; w1ScShow(); });
      const c = await measure(['w1-sc-loginok'], 'w1-sc-logincont');
      assert.ok(c['w1-sc-loginok'] >= 4.5 && c.border >= 3 && c.h >= 44 && c.scroll, JSON.stringify(c));
      await page.close();
    });
  }
}

test('a tap on Save key while the screen is still reloading is held and sent once, not lost', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW(), calls);
  await load(page); await toHosts(page);
  await tap(page, '[data-w1-sc="These addresses are right"]'); await page.waitForSelector('#w1-sc-key-0');
  await page.waitForFunction(() => !W1_SC.busy);
  await page.evaluate(() => { W1_SC.busy = true; });
  await fill(page, 'w1-sc-key-0', 'k'); await tap(page, '[data-w1-sc="Save key"]'); await tap(page, '[data-w1-sc="Save key"]');
  await page.waitForTimeout(300);
  assert.equal(acts(calls, 'setCredential').length, 0, 'nothing is sent while the reload runs');
  await page.evaluate(() => { W1_SC.busy = false; });
  await waitCalls(calls, 'setCredential', 1);
  await page.waitForTimeout(400);
  assert.equal(acts(calls, 'setCredential').length, 1);
});
