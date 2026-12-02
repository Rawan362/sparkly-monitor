// Run with:  node --test tests/ads-chat-screen.test.mjs
// The ad campaign chat (AI chat side): one question at a time, one summary, three confirm taps then a separate turn-on tap. The door is faked: nothing leaves the test.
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
  const s = html.indexOf('w1-ads-chat-screen:js:start'); const e = html.indexOf('w1-ads-chat-screen:js:end');
  assert.ok(s > 0 && e > s);
  const block = html.slice(s, e);
  for (const t of [block, fs.readFileSync(fileURLToPath(import.meta.url), 'utf8')]) assert.equal([...t].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok(!/\/rest\/v1\//.test(block));
  assert.ok(!/seller_id|chat_id|innerHTML/.test(block.replace(/\/\/.*$/gm, '')));
  assert.ok(/W1_CC\s*=\s*\{ flag: false/.test(block));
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


const SUMMARY = { lines: ['Goal: messages to WhatsApp', 'Shown to: everyone, any age'], budget: { amount: 10, currency: 'USD' }, dailyLimit: { amount: 50, currency: 'USD' }, maxAdded: { amount: 10, currency: 'USD' }, dates: 'From 1 Jan to 5 Jan',
  creates: [{ kind: 'campaign', name: 'Camp A' }, { kind: 'adset', name: 'Set A' }, { kind: 'ad', name: 'Ad A' }], notDone: 'Nothing runs and nothing is spent until you turn it on in a separate step.' };
const Q1 = { step: 'ask', question: { id: 'gender', text: 'Show to everyone, or only men or only women?', kind: 'choice', choices: [{ value: 'all', label: 'Everyone' }, { value: 'men', label: 'Only men' }, { value: 'women', label: 'Only women' }] }, missing: ['gender', 'age'] };
const H = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };

async function openApp(handler, calls) {
  const page = await browser.newPage({ viewport: { width: 420, height: 900 } });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: H });
    if (/\/webhook\/seller-ads-chat$/.test(u)) {
      const ct = route.request().headers()['content-type'] || '';
      let body;
      if (/multipart/.test(ct)) { const raw = route.request().postData() || ''; body = { _multipart: true, action: (raw.match(/name="action"\r\n\r\n([^\r]+)/) || [])[1], hasFile: /name="file"/.test(raw), raw: raw.length }; }
      else body = JSON.parse(route.request().postData() || '{}');
      calls.push(body);
      const a = handler(body, calls.length) || {};
      if (a.abort) return route.abort('connectionrefused');
      return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: H, body: JSON.stringify(a.json && a.json.ok === undefined ? Object.assign({ ok: true }, a.json) : (a.json || {})) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: H, body: '[]' });
  });
  const errors = []; page.on('pageerror', (e) => errors.push(String(e.message)));
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(800);
  for (let i = 0; i < 6; i++) {
    try { await page.evaluate(() => { SELLER_CHAT_ID = 'seller-test'; document.getElementById('app').style.display = 'flex'; window.getValidAuthToken = async () => 'login-jwt'; }); break; } catch (e) { if (i === 5) throw e; await page.waitForTimeout(500); }
  }
  return { page, errors };
}
const tap = (page, label) => page.evaluate((l) => { const b = [...document.querySelectorAll('#w1-cc-panel button')].find((x) => x.textContent === l && !x.disabled); if (!b) throw new Error('no button ' + l); b.click(); }, label);
const settle = (page) => page.waitForTimeout(250);
const opened = async (handler, calls) => { const r = await openApp(handler, calls); await r.page.evaluate(async () => { W1_CC.flag = true; await w1CcProbe(); w1CcOpenPanel(); }); return r; };
const area = (page) => page.$eval('#w1-cc-body', (e) => e.textContent);
const STATUS = (b) => (b.action === 'status' ? { json: { ok: true } } : null);

test('flag OFF: nothing is asked and nothing is shown', { skip }, async () => {
  const calls = []; const { page } = await openApp(() => ({ json: { ok: true } }), calls);
  await page.evaluate(async () => { await w1CcProbe(); w1CcOpenPanel(); });
  assert.deepEqual(calls, []);
  assert.equal(await page.$('#w1-cc-panel'), null); assert.equal(await page.$('#w1-cc-open-card'), null);
});

test('door off (503, not_ready, refused connection) shows nothing and is not asked again', { skip }, async () => {
  for (const a of [{ status: 503 }, { json: { ok: false, error: 'not_ready' } }, { abort: true }]) {
    const calls = []; const { page } = await openApp(() => a, calls);
    await page.evaluate(async () => { W1_CC.flag = true; await w1CcProbe(); await w1CcProbe(); });
    assert.equal(await page.$('#w1-cc-open-card'), null);
    if (!a.abort) assert.equal(calls.length, 1);
  }
});

test('one plain question at a time, with its progress; the answer is sent with the draft; the seller is never in the body', { skip }, async () => {
  const calls = [];
  const { page, errors } = await opened((b) => STATUS(b) || (b.answer ? { json: { step: 'ask', question: { id: 'age', text: 'Which ages?', kind: 'text' }, missing: ['age'], draft: { gender: 'all' } } } : { json: Q1 }), calls);
  await page.click('text=New campaign'); await settle(page);
  assert.match(await area(page), /Show to everyone, or only men or only women\?/);
  assert.equal(await page.$$eval('#w1-cc-question', (l) => l.length), 1);
  assert.match(await page.$eval('#w1-cc-progress', (e) => e.textContent), /2 settings still to answer/);
  await tap(page, 'Only men'); await settle(page);
  const chat = calls.filter((c) => c.action === 'chat');
  assert.equal(chat.length, 2); assert.equal(chat[1].answer.id, 'gender'); assert.equal(chat[1].answer.value, 'men'); assert.equal(chat[1].mode, 'new');
  assert.match(await area(page), /Which ages\?/); assert.equal(await page.$$eval('#w1-cc-question', (l) => l.length), 1);
  assert.equal(await page.$$eval('#w1-cc-progress', (e) => e[0].textContent), '1 setting still to answer');
  for (const c of calls) { assert.equal(c.token, 'login-jwt'); assert.ok(!('seller_id' in c) && !('chat_id' in c)); }
  assert.deepEqual(errors, []);
});

test('never silent: a question with no text, a bad step and a summary with a missing setting all say so', { skip }, async () => {
  const seq = [{ step: 'ask', question: { id: 'x', text: '' }, missing: ['x'] }, { step: 'wat' }, { step: 'summary', summary: SUMMARY, missing: ['age'], question: { id: 'age', text: 'Which ages?', kind: 'text' } }];
  for (const [i, r] of seq.entries()) {
    const { page } = await opened((b) => STATUS(b) || { json: r }, []);
    await page.click('text=New campaign'); await settle(page);
    const t = await area(page);
    if (i < 2) assert.match(t, /A setting is missing but the question could not be shown/);
    else { assert.match(t, /Still needed before the summary: age/); assert.match(t, /Which ages\?/); assert.equal(await page.$('#w1-cc-summary'), null); }
  }
});

test('a typed secret is refused here and never sent; a door secret_in_chat removes the bubble', { skip }, async () => {
  const calls = [];
  const { page } = await opened((b) => STATUS(b) || (b.answer ? { json: { ok: false, error: 'secret_in_chat' } } : { json: { step: 'ask', question: { id: 'name', text: 'Name?', kind: 'text' }, missing: ['name'] } }), calls);
  await page.click('text=New campaign'); await settle(page);
  const before = calls.length;
  await page.fill('#w1-cc-input', 'my token is EAA' + 'B'.repeat(30)); await tap(page, 'Send'); await settle(page);
  assert.equal(calls.length, before); assert.match(await area(page), /looks like a key or a password/); assert.ok(!(await area(page)).includes('EAAB'));
  await page.fill('#w1-cc-input', 'Summer sale'); await tap(page, 'Send'); await settle(page);
  assert.equal(calls.length, before + 1); assert.ok(!(await area(page)).includes('Summer sale')); assert.match(await area(page), /looks like a key or a password/);
});

test('an empty answer asks the same question again out loud', { skip }, async () => {
  const calls = []; const { page } = await opened((b) => STATUS(b) || { json: { step: 'ask', question: { id: 'n', text: 'Name?', kind: 'text' }, missing: ['n'] } }, calls);
  await page.click('text=New campaign'); await settle(page); const n = calls.length;
  await tap(page, 'Send'); await settle(page);
  assert.equal(calls.length, n); assert.equal((await area(page)).split('Waiting for your answer: Name?').length - 1 >= 2, true);
});

test('a suggested default needs a tap and is shown as a suggestion', { skip }, async () => {
  const calls = []; const { page } = await opened((b) => STATUS(b) || (b.answer ? { json: { step: 'ask', question: { id: 'z', text: 'Next?', kind: 'text' }, missing: ['z'] } } : { json: { step: 'ask', question: { id: 'budget', text: 'Daily budget?', kind: 'number', suggested: '5' }, missing: ['budget'] } }), calls);
  await page.click('text=New campaign'); await settle(page);
  assert.match(await area(page), /Suggested: 5/);
  assert.equal(calls.filter((c) => c.answer).length, 0);
  await tap(page, 'Use this'); await settle(page);
  assert.equal(calls.filter((c) => c.answer)[0].answer.value, '5');
});

function flow(extra) {
  const state = { confirms: 0, prepares: [] };
  const h = (b) => {
    if (b.action === 'status') return { json: { ok: true } };
    if (b.action === 'chat') return { json: { step: 'summary', summary: SUMMARY, missing: [], draft: { d: 1 } } };
    if (b.action === 'prepare') { state.prepares.push(b.object); return { json: { ok: true, confirmToken: 'tok-' + b.object, expiresAt: new Date(Date.now() + 300000).toISOString(), summary: { lines: ['Creates ' + b.object + ', paused'], budget: SUMMARY.budget, dailyLimit: SUMMARY.dailyLimit } } }; }
    if (b.action === 'confirm') { state.confirms++; const k = b.confirmToken.replace('tok-', ''); const e = extra && extra(k, state); if (e) return e; return { json: { ok: true, status: 'done', verified: true, createdId: k === 'turn_on' ? '' : '1000' + state.confirms } }; }
    return { json: { ok: false, error: 'x' } };
  };
  return { h, state };
}

test('summary shows the exact budget and daily limit; three create taps in order, then a separate turn-on tap; each confirm sent once', { skip }, async () => {
  const calls = []; const { h, state } = flow(); const { page, errors } = await opened(h, calls);
  await page.click('text=New campaign'); await settle(page);
  const sum = await page.$eval('#w1-cc-summary', (e) => e.textContent);
  assert.match(sum, /Daily budget: 10 USD/); assert.match(sum, /Your daily limit: 50 USD/); assert.match(sum, /Nothing runs and nothing is spent/);
  assert.equal(await page.$eval('[data-w1-cc-step="adset"] button', (b) => b.disabled), true);
  assert.equal(await page.$eval('[data-w1-cc-step="turn_on"] button', (b) => b.disabled), true);
  for (const label of ['Create the campaign', 'Create the ad set', 'Create the ad']) {
    await tap(page, label); await settle(page);
    assert.ok(await page.$('#w1-cc-plan')); assert.match(await page.$eval('#w1-cc-plan-budget', (e) => e.textContent), /10 USD/);
    assert.equal(state.confirms, ['Create the campaign', 'Create the ad set', 'Create the ad'].indexOf(label));
    await tap(page, 'Confirm'); await settle(page);
  }
  assert.deepEqual(state.prepares, ['campaign', 'adset', 'ad']); assert.equal(state.confirms, 3);
  assert.match(await page.$eval('[data-w1-cc-step="ad"]', (e) => e.textContent), /Done and checked/);
  assert.equal(state.prepares.includes('turn_on'), false);
  await tap(page, 'Turn it on'); await settle(page);
  assert.match(await page.$eval('#w1-cc-plan-limit', (e) => e.textContent), /50 USD/);
  await tap(page, 'Confirm'); await settle(page);
  assert.deepEqual(state.prepares, ['campaign', 'adset', 'ad', 'turn_on']); assert.equal(state.confirms, 4);
  assert.deepEqual(errors, []);
});

test('a failed or unverified step is never resent and never called done; the chat says what exists and offers a new tap', { skip }, async () => {
  const calls = []; const { h, state } = flow((k) => (k === 'adset' ? { json: { ok: true, status: 'done', verified: false } } : null)); const { page } = await opened(h, calls);
  await page.click('text=New campaign'); await settle(page);
  await tap(page, 'Create the campaign'); await settle(page); await tap(page, 'Confirm'); await settle(page);
  await tap(page, 'Create the ad set'); await settle(page); await tap(page, 'Confirm'); await settle(page);
  assert.equal(state.confirms, 2);
  assert.match(await page.$eval('[data-w1-cc-step="adset"]', (e) => e.textContent), /Not done/);
  assert.match(await page.$eval('#w1-cc-exists', (e) => e.textContent), /What exists now: campaign\./);
  assert.match(await area(page), /the check did not show it/);
  await page.waitForTimeout(500); assert.equal(state.confirms, 2);
  assert.equal(await page.$eval('[data-w1-cc-step="ad"] button', (b) => b.disabled), true);
  await tap(page, 'Try this step again'); await settle(page); await tap(page, 'Confirm'); await settle(page);
  assert.equal(state.confirms, 3);
});

test('a 429 or a network failure on a confirm is not resent; refusals show their plain words', { skip }, async () => {
  for (const [r, re] of [[{ status: 429, json: {} }, /Too many tries/], [{ abort: true }, /Nothing was resent/], [{ json: { ok: false, error: 'overCap' } }, /daily spending limit/]]) {
    const calls = []; const { h, state } = flow((k) => (k === 'campaign' ? r : null)); const { page } = await opened(h, calls);
    await page.click('text=New campaign'); await settle(page);
    await tap(page, 'Create the campaign'); await settle(page); await tap(page, 'Confirm'); await settle(page);
    assert.match(await area(page), re); assert.equal(calls.filter((c) => c.action === 'confirm').length, 1);
  }
});

test('media is picked in the app and uploaded by the app; only the opaque media id reaches the chat', { skip }, async () => {
  const calls = [];
  const { page } = await opened((b) => {
    if (b.action === 'status') return { json: { ok: true } };
    if (b._multipart) return { json: { ok: true, mediaId: 'm-1', state: 'ready' } };
    if (b.answer) return { json: { step: 'summary', summary: SUMMARY, missing: [] } };
    return { json: { step: 'ask', question: { id: 'media', text: 'Pick a picture or video', kind: 'media' }, missing: ['media'] } };
  }, calls);
  await page.click('text=New campaign'); await settle(page);
  assert.ok(await page.$('#w1-cc-file'));
  assert.equal(await page.$('#w1-cc-input'), null);
  await page.setInputFiles('#w1-cc-file', { name: 'a.gif', mimeType: 'image/gif', buffer: Buffer.from('x') });
  await tap(page, 'Choose a file'); await settle(page);
  assert.match(await page.$eval('#w1-cc-media-state', (e) => e.textContent), /Choose a JPG or PNG/);
  assert.equal(calls.filter((c) => c._multipart).length, 0);
  await page.setInputFiles('#w1-cc-file', { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('x') });
  await tap(page, 'Choose a file'); await page.waitForTimeout(500);
  const up = calls.filter((c) => c._multipart); assert.equal(up.length, 1); assert.equal(up[0].action, 'upload_media'); assert.equal(up[0].hasFile, true);
  const chatWith = calls.filter((c) => c.answer); assert.equal(chatWith.length, 1); assert.deepEqual(chatWith[0].answer.value, { mediaId: 'm-1' });
  assert.ok(!JSON.stringify(chatWith[0]).includes('a.png'));
  assert.ok(await page.$('#w1-cc-summary'));
});

test('change one I already have: pick it, see the exact change, one tap; delete needs the extra tick; confirm sent once', { skip }, async () => {
  const calls = []; let confirms = 0;
  const { page } = await opened((b) => {
    if (b.action === 'status') return { json: { ok: true } };
    if (b.action === 'list') return { json: { ok: true, step: 'pick', items: [{ id: '123456', name: 'Camp A', level: 'campaign', status: 'ACTIVE' }, { id: 'bad id', name: 'x' }] } };
    if (b.action === 'prepare') return { json: { ok: true, confirmToken: 't', expiresAt: new Date(Date.now() + 300000).toISOString(), summary: { lines: ['Delete Camp A for good'], irreversible: b.change.type === 'remove' } } };
    if (b.action === 'confirm') { confirms++; return { json: { ok: true, status: 'done', verified: true } }; }
    return { json: { ok: false } };
  }, calls);
  await page.click('text=Change one I already have'); await settle(page);
  assert.equal(await page.$$eval('#w1-cc-area button', (l) => l.filter((b) => /Camp A|x/.test(b.textContent)).length), 1);
  await tap(page, 'Camp A (ACTIVE)'); await settle(page);
  const names = await page.$$eval('#w1-cc-area button', (l) => l.map((b) => b.textContent));
  assert.ok(names.includes('Pause') && !names.includes('Resume'));
  await tap(page, 'Delete'); await settle(page);
  assert.equal(await page.$eval('#w1-cc-plan button', (b) => b.disabled), true);
  await page.evaluate(() => { const a = document.getElementById('w1-cc-ack'); a.checked = true; a.dispatchEvent(new Event('change')); });
  await tap(page, 'Confirm'); await settle(page);
  assert.equal(confirms, 1);
  const prep = calls.find((c) => c.action === 'prepare'); assert.deepEqual(prep.change, { type: 'remove', targetId: '123456' });
  const conf = calls.find((c) => c.action === 'confirm'); assert.equal(conf.acknowledgeIrreversible, true);
});

test('its own card in the Ads section, shown only after the door answered; the main AI chat is not touched; a turn limit stops the chat', { skip }, async () => {
  const block = html.slice(html.indexOf('w1-ads-chat-screen:js:start'), html.indexOf('w1-ads-chat-screen:js:end'));
  assert.ok(!/ahmad|openAhmadChat|renderAhmadChatPanel|assistantLog/i.test(block));
  const calls = []; const { page } = await openApp((b) => (b.action === 'status' ? { json: { ok: true } } : { json: Q1 }), calls);
  await page.evaluate(async () => { const h = document.createElement('div'); h.id = 'biz-save-hint'; document.body.appendChild(h); W1_CC.flag = true; await w1CcProbe(); });
  assert.equal(await page.$eval('#w1-cc-open-card', (e) => e.style.display), '');
  await page.evaluate(() => { W1_CC.maxTurns = 1; });
  await tap(page, 'Open the campaign chat').catch(async () => { await page.evaluate(() => [...document.querySelectorAll('#w1-cc-open-card button')][0].click()); });
  await page.click('text=New campaign'); await settle(page);
  await page.evaluate(() => { W1_CC.q = { id: 'g', text: 'Q', kind: 'choice', choices: [{ value: 'a', label: 'A' }], suggested: '' }; w1CcDraw(); });
  await tap(page, 'A'); await settle(page);
  assert.match(await area(page), /reached its limit of questions/); assert.equal(calls.filter((c) => c.action === 'chat').length, 1);
});
