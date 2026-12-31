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
  assert.ok(/W1_CC\s*=\s*\{ flag: true/.test(block));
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


const SUMMARY = { lines: ['Goal: messages to WhatsApp', 'Shown to: everyone, any age'], budget: { amount: 10, currency: 'USD', maxExtraPerDay: 10 }, dailyLimit: { amount: 50, currency: 'USD' }, dates: 'From 1 Jan to 5 Jan',
  steps: [{ kind: 'campaign', label: 'Campaign: Camp A' }, { kind: 'adset', label: 'Ad set: Set A' }, { kind: 'ad', label: 'Ad: Ad A' }], notDone: 'Nothing runs and nothing is spent until you turn it on in a separate step.' };
const Q1 = { step: 'ask', gap: { key: 'gender', code: 'gender', question: 'Show to everyone, or only men or only women?', options: [{ value: 'all', label: 'Everyone' }, { value: 'men', label: 'Only men' }, { value: 'women', label: 'Only women' }] }, remaining: 2, draft: {} };
const H = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };

async function openApp(handler, calls) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: H });
    const m = u.match(/\/webhook\/seller-ads-(chat|changes)$/);
    if (m) {
      const body = JSON.parse(route.request().postData() || '{}'); body._door = m[1];
      calls.push(body);
      const a = handler(body, calls.length) || {};
      if (a.abort) return route.abort('connectionrefused');
      return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: H, body: JSON.stringify(a.json && a.json.ok === undefined ? Object.assign({ ok: true }, a.json) : (a.json || {})) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: H, body: '[]' });
  });
  page.openCalls = 0; const door = (r) => r.url().includes('/webhook/'); page.on('request', (r) => { if (door(r)) page.openCalls++; }); for (const e of ['requestfinished', 'requestfailed']) page.on(e, (r) => { if (door(r)) page.openCalls--; });
  const errors = []; page.on('pageerror', (e) => errors.push(String(e.message)));
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(800);
  for (let i = 0; i < 6; i++) {
    try { await page.evaluate(() => { SELLER_CHAT_ID = 'seller-test'; document.getElementById('app').style.display = 'flex'; window.getValidAuthToken = async () => 'login-jwt'; }); break; } catch (e) { if (i === 5) throw e; await page.waitForTimeout(500); }
  }
  return { page, errors };
}
const tap = (page, label) => page.evaluate((l) => { const b = [...document.querySelectorAll('#w1-cc-panel button')].find((x) => x.textContent === l && !x.disabled); if (!b) throw new Error('no button ' + l); b.click(); }, label);
// Not only a fixed time (on a slow machine an answer can take longer): until no question to a server page is open and the chat is not busy, twice in a row.
const settle = async (page) => { await page.waitForTimeout(250); for (let calm = 0, n = 0; calm < 2 && n < 200; n++) { calm = page.openCalls === 0 && await page.evaluate(() => !W1_CC.busy) ? calm + 1 : 0; await page.waitForTimeout(50); } };
const opened = async (handler, calls) => { const r = await openApp(handler, calls); await r.page.evaluate(async () => { W1_CC.flag = true; await w1CcProbe(); w1CcOpenPanel(); }); return r; };
const area = (page) => page.$eval('#w1-cc-body', (e) => e.textContent);
const STATUS = (b) => (b.action === 'checklist' ? { json: { fields: [] } } : null);

test('flag OFF (switched off on the screen): nothing is asked and nothing is shown', { skip }, async () => {
  const calls = []; const { page } = await openApp(() => ({ json: { ok: true } }), calls);
  await page.evaluate(async () => { W1_CC.flag = false; await w1CcProbe(); w1CcOpenPanel(); });
  assert.deepEqual(calls, []);
  assert.equal(await page.$('#w1-cc-panel'), null); assert.equal(await page.$('#w1-cc-open-card'), null);
});

test('door off (503, not_ready, refused connection) shows nothing and is not asked again', { skip }, async () => {
  for (const a of [{ status: 503 }, { json: { ok: false, code: 'not_ready' } }, { abort: true }]) {
    const calls = []; const { page } = await openApp(() => a, calls);
    await page.evaluate(async () => { W1_CC.flag = true; await w1CcProbe(); await w1CcProbe(); });
    assert.equal(await page.$('#w1-cc-open-card'), null);
    if (!a.abort) assert.equal(calls.length, 1);
  }
});

test('one plain question at a time, with its progress; the answer is sent with the draft; the seller is never in the body', { skip }, async () => {
  const calls = [];
  const { page, errors } = await opened((b) => STATUS(b) || (b.action === 'answer' ? { json: { step: 'ask', gap: { key: 'ageMin', code: 'ageMin', question: 'Which youngest age?' }, remaining: 1, draft: { gender: 'men' } } } : { json: Q1 }), calls);
  await page.click('text=New campaign'); await settle(page);
  assert.match(await area(page), /Show to everyone, or only men or only women\?/);
  assert.equal(await page.$$eval('#w1-cc-question', (l) => l.length), 1);
  assert.match(await page.$eval('#w1-cc-progress', (e) => e.textContent), /2 settings still to answer/);
  assert.equal(calls.filter((c) => c.action === 'next')[0].draft && Object.keys(calls.filter((c) => c.action === 'next')[0].draft).length, 0);
  await tap(page, 'Only men'); await settle(page);
  const ans = calls.filter((c) => c.action === 'answer'); assert.equal(ans.length, 1);
  assert.equal(ans[0].key, 'gender'); assert.equal(ans[0].value, 'men'); assert.deepEqual(ans[0].draft, {});
  assert.match(await area(page), /Which youngest age\?/); assert.equal(await page.$$eval('#w1-cc-question', (l) => l.length), 1);
  assert.equal(await page.$eval('#w1-cc-progress', (e) => e.textContent), '1 setting still to answer');
  await page.fill('#w1-cc-input', '25'); await tap(page, 'Send'); await settle(page);
  assert.deepEqual(calls.filter((c) => c.action === 'answer')[1].draft, { gender: 'men' });
  for (const c of calls) { assert.equal(c.token, 'login-jwt'); assert.ok(!('seller_id' in c) && !('chat_id' in c)); }
  assert.deepEqual(errors, []);
});

test('never silent: a question with no text, a bad step and a summary with a missing setting all say so', { skip }, async () => {
  const seq = [{ step: 'ask', gap: { key: 'x', question: '' }, remaining: 1 }, { step: 'wat' }, { step: 'summary', summary: SUMMARY, remaining: 1 }];
  for (const r of seq) {
    const { page } = await opened((b) => STATUS(b) || { json: r }, []);
    await page.click('text=New campaign'); await settle(page);
    assert.match(await area(page), /A setting is missing but the question could not be shown/);
    assert.equal(await page.$('#w1-cc-summary'), null);
  }
});

test('a bad value shows the door words and asks the same question again', { skip }, async () => {
  const { page } = await opened((b) => STATUS(b) || (b.action === 'answer' ? { json: { ok: false, code: 'bad_value', key: 'ageMin', message: 'Age must be 18 or more.' } } : { json: { step: 'ask', gap: { key: 'ageMin', question: 'Youngest age?' }, remaining: 1, draft: {} } }), []);
  await page.click('text=New campaign'); await settle(page);
  await page.fill('#w1-cc-input', '9'); await tap(page, 'Send'); await settle(page);
  assert.match(await area(page), /Age must be 18 or more\./); assert.ok(await page.$('#w1-cc-input'));
  assert.match(await page.$eval('#w1-cc-question', (e) => e.textContent), /Youngest age\?/);
});

test('a typed secret is refused here and never sent; a door secret_in_chat removes the bubble', { skip }, async () => {
  const calls = [];
  const { page } = await opened((b) => STATUS(b) || (b.action === 'answer' ? { json: { ok: false, code: 'secret_in_chat' } } : { json: { step: 'ask', gap: { key: 'names', question: 'Name?' }, remaining: 1 } }), calls);
  await page.click('text=New campaign'); await settle(page);
  const before = calls.length;
  await page.fill('#w1-cc-input', 'my token is EAA' + 'B'.repeat(30)); await tap(page, 'Send'); await settle(page);
  assert.equal(calls.length, before); assert.match(await area(page), /looks like a key or a password/); assert.ok(!(await area(page)).includes('EAAB'));
  await page.fill('#w1-cc-input', 'Summer sale'); await tap(page, 'Send'); await settle(page);
  assert.equal(calls.length, before + 1); assert.ok(!(await area(page)).includes('Summer sale')); assert.match(await area(page), /looks like a key or a password/);
});

test('an empty answer asks the same question again out loud', { skip }, async () => {
  const calls = []; const { page } = await opened((b) => STATUS(b) || { json: { step: 'ask', gap: { key: 'names', question: 'Name?' }, remaining: 1 } }, calls);
  await page.click('text=New campaign'); await settle(page); const n = calls.length;
  await tap(page, 'Send'); await settle(page);
  assert.equal(calls.length, n); assert.equal((await area(page)).split('Waiting for your answer: Name?').length - 1 >= 2, true);
});

test('lists the door offers (pages) show as taps; places are searched, then tapped; the chosen id is the answer', { skip }, async () => {
  const calls = [];
  const { page } = await opened((b) => {
    if (b.action === 'checklist') return { json: { fields: [] } };
    if (b.action === 'options') return { json: { items: b.kind === 'pages' ? [{ id: 'p1', label: 'My Page' }] : [{ id: 'pl1', label: 'Baghdad' }] } };
    if (b.action === 'answer') return { json: { step: 'ask', gap: { key: 'ageMin', question: 'Youngest age?' }, remaining: 1 } };
    return { json: { step: 'ask', gap: { key: b.__k || 'page', question: 'Which page?' }, remaining: 3 } };
  }, calls);
  await page.click('text=New campaign'); await settle(page);
  assert.equal(calls.filter((c) => c.action === 'options')[0].kind, 'pages');
  await tap(page, 'My Page'); await settle(page);
  assert.equal(calls.filter((c) => c.action === 'answer')[0].value, 'p1');
  await page.evaluate(() => { W1_CC.q = { key: 'locations', code: 'locations', text: 'Where?', kind: 'text', choices: [], suggested: '', optionKind: 'places' }; w1CcDraw(); });
  await page.fill('#w1-cc-input', 'Bagh'); await tap(page, 'Search'); await settle(page);
  const o = calls.filter((c) => c.action === 'options'); assert.equal(o[1].kind, 'places'); assert.equal(o[1].q, 'Bagh');
  await tap(page, 'Baghdad'); await settle(page);
  assert.equal(calls.filter((c) => c.action === 'answer')[1].value, 'pl1');
});

const DRAFT = { names: { campaign: 'Camp A', adset: 'Set A', ad: 'Ad A' }, dailyBudget: 10, d: 1 };
function flow(extra) {
  const state = { confirms: 0, prepares: [], confirmBodies: [] };
  const h = (b) => {
    if (b.action === 'checklist') return { json: { fields: [] } };
    if (b.action === 'next') return { json: { step: 'summary', summary: SUMMARY, remaining: 0, draft: DRAFT } };
    if (b.action === 'prepare') { state.prepares.push(Object.assign({ door: b._door }, b.change)); return { json: { ok: true, needsConfirm: true, confirmToken: 'tok-' + b.change.type, expiresAt: new Date(Date.now() + 300000).toISOString(), summary: { type: b.change.type, level: 'campaign', targetId: '1', targetName: 'Camp A', before: { status: 'none' }, after: { status: 'PAUSED', dailyBudget: 10, objective: 'MESSAGES' }, currency: 'USD', currencySupported: true, currencyNotice: '', maxDailyAmount: 10, totalDailyAfter: 20, dailyCap: 50, irreversible: false, warnings: ['Created paused.'] } } }; }
    if (b.action === 'confirm') { state.confirms++; state.confirmBodies.push(b); const k = b.confirmToken.replace('tok-', ''); const e = extra && extra(k, state); if (e) return e; return { json: { ok: true, status: 'done', verified: true, createdId: k === 'turn_on' ? undefined : '1000' + state.confirms, steps: k === 'turn_on' ? [{ level: 'adset', status: 'done' }, { level: 'ad', status: 'done' }, { level: 'campaign', status: 'done' }] : undefined } }; }
    return { json: { ok: false, code: 'x' } };
  };
  return { h, state };
}

test('summary shows the exact budget and daily limit; three create taps in order on the changes door, then a separate turn-on tap; each confirm sent once', { skip }, async () => {
  const calls = []; const { h, state } = flow(); const { page, errors } = await opened(h, calls);
  await page.click('text=New campaign'); await settle(page);
  const sum = await page.$eval('#w1-cc-summary', (e) => e.textContent);
  assert.match(sum, /Daily budget: 10 USD/); assert.match(sum, /Your daily limit: 50 USD/); assert.match(sum, /The most this can add to your daily spending: 10 USD/); assert.match(sum, /Nothing runs and nothing is spent/); assert.match(sum, /Campaign: Camp A/);
  assert.equal(await page.$eval('[data-w1-cc-step="adset"] button', (b) => b.disabled), true);
  assert.equal(await page.$eval('[data-w1-cc-step="turn_on"] button', (b) => b.disabled), true);
  for (const label of ['Create the campaign', 'Create the ad set', 'Create the ad']) {
    await tap(page, label); await settle(page);
    assert.ok(await page.$('#w1-cc-plan')); assert.match(await page.$eval('#w1-cc-plan-budget', (e) => e.textContent), /10 USD/);
    assert.equal(state.confirms, ['Create the campaign', 'Create the ad set', 'Create the ad'].indexOf(label));
    await tap(page, 'Confirm'); await settle(page);
  }
  assert.deepEqual(state.prepares.map((p) => p.type), ['launch_campaign', 'create_adset', 'create_ad']);
  assert.ok(state.prepares.every((p) => p.door === 'changes')); assert.equal(state.prepares[0].name, 'Camp A'); assert.equal(state.prepares[0].objective, 'OUTCOME_ENGAGEMENT'); assert.equal(state.prepares[0].dailyBudget, 10); assert.equal(state.prepares[0].draft, undefined);
  assert.deepEqual(state.prepares[1].draft, DRAFT); assert.deepEqual(state.prepares[2].draft, DRAFT);
  // the confirm carries the same change (with the draft for the two create types, whose token holds the draft fingerprint)
  assert.deepEqual(state.confirmBodies.slice(0, 3).map((c) => c.change.type), ['launch_campaign', 'create_adset', 'create_ad']);
  assert.deepEqual(state.confirmBodies[1].change.draft, DRAFT); assert.equal(state.confirmBodies[1].change.parentId, '10001');
  assert.equal(state.prepares[0].parentId, undefined); assert.equal(state.prepares[1].parentId, '10001'); assert.equal(state.prepares[2].parentId, '10002');
  assert.equal(state.confirms, 3);
  assert.match(await page.$eval('[data-w1-cc-step="ad"]', (e) => e.textContent), /Done and checked/);
  await tap(page, 'Turn it on'); await settle(page);
  assert.match(await page.$eval('#w1-cc-plan-limit', (e) => e.textContent), /50 USD/); assert.match(await area(page), /The most this can add to your daily spending: 10 USD/); assert.match(await area(page), /Your total daily spending after this: 20 USD/);
  await tap(page, 'Confirm'); await settle(page);
  assert.match(await area(page), /Checked, in order: adset: Done and checked; ad: Done and checked; campaign: Done and checked\./);
  assert.deepEqual(state.prepares[3], { door: 'changes', type: 'turn_on', targetId: '10001' }); assert.equal(state.confirms, 4);
  assert.deepEqual(errors, []);
});

test('no daily limit in the summary: the box says so and no create tap is offered', { skip }, async () => {
  const { page } = await opened((b) => STATUS(b) || { json: { step: 'summary', summary: Object.assign({}, SUMMARY, { dailyLimit: null }), remaining: 0 } }, []);
  await page.click('text=New campaign'); await settle(page);
  assert.match(await page.$eval('#w1-cc-nolimit', (e) => e.textContent), /Set your daily spending limit first/);
  assert.equal(await page.$eval('[data-w1-cc-step="campaign"] button', (b) => b.disabled), true);
});

test('a failed or unverified step is never resent and never called done; the chat says what exists and offers a new tap', { skip }, async () => {
  const calls = []; const { h, state } = flow((k) => (k === 'create_adset' ? { json: { ok: true, status: 'done', verified: false } } : null)); const { page } = await opened(h, calls);
  await page.click('text=New campaign'); await settle(page);
  await tap(page, 'Create the campaign'); await settle(page); await tap(page, 'Confirm'); await settle(page);
  await tap(page, 'Create the ad set'); await settle(page); await tap(page, 'Confirm'); await settle(page);
  assert.equal(state.confirms, 2);
  assert.match(await page.$eval('[data-w1-cc-step="adset"]', (e) => e.textContent), /Not done/);
  assert.match(await page.$eval('#w1-cc-exists', (e) => e.textContent), /What exists now: campaign\./);
  assert.match(await area(page), /the check did not show it/);
  await page.waitForTimeout(500); await settle(page); assert.equal(state.confirms, 2);
  assert.equal(await page.$eval('[data-w1-cc-step="ad"] button', (b) => b.disabled), true);
  await tap(page, 'Try this step again'); await settle(page); await tap(page, 'Confirm'); await settle(page);
  assert.equal(state.confirms, 3);
});

test('a 429 or a network failure on a confirm is not resent; refusals show their plain words', { skip }, async () => {
  for (const [r, re] of [[{ status: 429, json: {} }, /Too many tries/], [{ abort: true }, /Nothing was resent/], [{ json: { ok: false, code: 'overCap' } }, /daily spending limit/]]) {
    const calls = []; const { h } = flow((k) => (k === 'launch_campaign' ? r : null)); const { page } = await opened(h, calls);
    await page.click('text=New campaign'); await settle(page);
    await tap(page, 'Create the campaign'); await settle(page); await tap(page, 'Confirm'); await settle(page);
    assert.match(await area(page), re); assert.equal(calls.filter((c) => c.action === 'confirm').length, 1);
  }
});

test('media is picked in the app and uploaded by the app (its own action); only the opaque media id reaches the answer', { skip }, async () => {
  const calls = [];
  const { page } = await opened((b) => {
    if (b.action === 'checklist') return { json: { fields: [] } };
    if (b.action === 'upload_media') return { json: { media: { id: 'm-1', kind: 'image', state: 'ready' } } };
    if (b.action === 'answer') return { json: { step: 'summary', summary: SUMMARY, remaining: 0 } };
    return { json: { step: 'ask', gap: { key: 'media', code: 'media', question: 'Pick a picture or video' }, remaining: 1 } };
  }, calls);
  await page.click('text=New campaign'); await settle(page);
  assert.ok(await page.$('#w1-cc-file')); assert.equal(await page.$('#w1-cc-input'), null);
  await page.setInputFiles('#w1-cc-file', { name: 'a.gif', mimeType: 'image/gif', buffer: Buffer.from('x') });
  await tap(page, 'Choose a file'); await settle(page);
  assert.match(await page.$eval('#w1-cc-media-state', (e) => e.textContent), /Choose a JPG or PNG/);
  assert.equal(calls.filter((c) => c.action === 'upload_media').length, 0);
  await page.setInputFiles('#w1-cc-file', { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('x') });
  await tap(page, 'Choose a file'); await page.waitForTimeout(500); await settle(page);
  const up = calls.filter((c) => c.action === 'upload_media'); assert.equal(up.length, 1);
  assert.equal(up[0].fileName, 'a.png'); assert.equal(up[0].mime, 'image/png'); assert.equal(up[0].dataBase64, 'eA==');
  const ans = calls.filter((c) => c.action === 'answer'); assert.equal(ans.length, 1); assert.equal(ans[0].key, 'media'); assert.deepEqual(ans[0].value, { id: 'm-1', kind: 'image' });
  assert.ok(!JSON.stringify(ans[0]).includes('a.png') && !JSON.stringify(ans[0]).includes('eA=='));
  assert.ok(await page.$('#w1-cc-summary'));
});

test('change one I already have: pick it, see the exact change on the changes door, one tap; delete needs the extra tick; confirm sent once', { skip }, async () => {
  const calls = []; let confirms = 0;
  const { page } = await opened((b) => {
    if (b.action === 'checklist') return { json: { fields: [] } };
    if (b.action === 'list') return { json: { step: 'pick', items: [{ id: '123456', name: 'Camp A', level: 'campaign', status: 'ACTIVE' }, { id: 'bad id', name: 'x' }] } };
    if (b.action === 'prepare') return { json: { ok: true, needsConfirm: true, confirmToken: 't', expiresAt: new Date(Date.now() + 300000).toISOString(), summary: { type: b.change.type, targetName: 'Camp A', before: { status: 'ACTIVE' }, after: { status: 'DELETED' }, currency: 'USD', irreversible: b.change.type === 'remove' } } };
    if (b.action === 'confirm') { confirms++; return { json: { ok: true, status: 'done', verified: true } }; }
    return { json: { ok: false } };
  }, calls);
  await page.click('text=Change one I already have'); await settle(page);
  assert.equal(await page.$$eval('#w1-cc-area button', (l) => l.filter((b) => /Camp A|x \(/.test(b.textContent)).length), 1);
  await tap(page, 'Camp A (ACTIVE)'); await settle(page);
  const names = await page.$$eval('#w1-cc-area button', (l) => l.map((b) => b.textContent));
  assert.ok(names.includes('Pause') && !names.includes('Resume'));
  await tap(page, 'Delete'); await settle(page);
  assert.equal(await page.$eval('#w1-cc-plan button', (b) => b.disabled), true);
  await page.evaluate(() => { const a = document.getElementById('w1-cc-ack'); a.checked = true; a.dispatchEvent(new Event('change')); });
  await tap(page, 'Confirm'); await settle(page);
  assert.equal(confirms, 1);
  const prep = calls.find((c) => c.action === 'prepare'); assert.deepEqual(prep.change, { type: 'remove', targetId: '123456' }); assert.equal(prep._door, 'changes');
  const conf = calls.find((c) => c.action === 'confirm'); assert.equal(conf.acknowledgeIrreversible, true); assert.equal(conf._door, 'changes');
});

test('its own card in the Ads section, shown only after the door answered; the main AI chat is not touched; a turn limit stops the chat', { skip }, async () => {
  const block = html.slice(html.indexOf('w1-ads-chat-screen:js:start'), html.indexOf('w1-ads-chat-screen:js:end'));
  assert.ok(!/ahmad|openAhmadChat|renderAhmadChatPanel|assistantLog/i.test(block));
  const calls = []; const { page } = await openApp((b) => (b.action === 'checklist' ? { json: { fields: [] } } : { json: Q1 }), calls);
  await page.evaluate(async () => { const h = document.createElement('div'); h.id = 'biz-save-hint'; document.body.appendChild(h); W1_CC.flag = true; await w1CcProbe(); });
  assert.equal(await page.$eval('#w1-cc-open-card', (e) => e.style.display), '');
  await page.evaluate(() => { W1_CC.maxTurns = 1; [...document.querySelectorAll('#w1-cc-open-card button')][0].click(); });
  await page.click('text=New campaign'); await settle(page);
  await tap(page, 'Everyone'); await settle(page);
  assert.match(await area(page), /reached its limit of questions/); assert.equal(calls.filter((c) => c.action === 'next' || c.action === 'answer').length, 1);
});

test('a video that is processing is polled with media_status until ready; failed stops; nothing is sent to the answer before ready', { skip }, async () => {
  for (const end of ['ready', 'failed']) {
    const calls = []; let polls = 0;
    const { page } = await opened((b) => {
      if (b.action === 'checklist') return { json: { fields: [] } };
      if (b.action === 'upload_media') return { json: { media: { id: 'v-1', kind: 'video', state: 'processing' } } };
      if (b.action === 'media_status') { polls++; return { json: { media: { id: 'v-1', kind: 'video', state: polls < 2 ? 'processing' : end } } }; }
      if (b.action === 'answer') return { json: { step: 'summary', summary: SUMMARY, remaining: 0 } };
      return { json: { step: 'ask', gap: { key: 'media', question: 'Pick a picture or video' }, remaining: 1 } };
    }, calls);
    await page.evaluate(() => { W1_CC_DOOR.media.pollMs = 50; window.w1FdUpload = async () => ({ publicUrl: 'https://files.example.test/public/chat-media/s/v.mp4' }); });
    await page.click('text=New campaign'); await settle(page);
    await page.setInputFiles('#w1-cc-file', { name: 'a.mp4', mimeType: 'video/mp4', buffer: Buffer.from('x') });
    await tap(page, 'Choose a file'); await page.waitForTimeout(700); await settle(page);
    assert.equal(calls.filter((c) => c.action === 'media_status').length, 2);
    assert.equal(calls.find((c) => c.action === 'media_status').mediaId, 'v-1');
    assert.equal(calls.filter((c) => c.action === 'answer').length, end === 'ready' ? 1 : 0);
    if (end === 'failed') assert.match(await page.$eval('#w1-cc-media-state', (e) => e.textContent), /could not be used/);
  }
});

test('a video goes through the Seller Files door and only its https address reaches the chat door; no base64; not available says so; unconfirmed locks the pick button', { skip }, async () => {
  const calls = []; let mode = 'ok';
  const handler = (b) => {
    if (b.action === 'checklist') return { json: { fields: [] } };
    if (b.action === 'upload_media') return mode === 'unconfirmed' ? { json: { ok: false, code: 'unconfirmed', message: 'Facebook gave no clear answer.' } } : { json: { media: { id: 'v-2', kind: 'video', state: 'ready' } } };
    if (b.action === 'answer') return { json: { step: 'summary', summary: SUMMARY, remaining: 0 } };
    return { json: { step: 'ask', gap: { key: 'media', question: 'Pick a picture or video' }, remaining: 1 } };
  };
  const { page } = await opened(handler, calls);
  await page.click('text=New campaign'); await settle(page);
  // the Seller Files helper is missing: nothing is sent and the screen says so
  await page.evaluate(() => { window.w1FdUpload = undefined; });
  await page.setInputFiles('#w1-cc-file', { name: 'a.mp4', mimeType: 'video/mp4', buffer: Buffer.from('x') });
  await tap(page, 'Choose a file'); await settle(page);
  assert.match(await page.$eval('#w1-cc-media-state', (e) => e.textContent), /Video upload is not available yet/); assert.equal(calls.filter((c) => c.action === 'upload_media').length, 0);
  await page.evaluate(() => { window.__fd = []; window.w1FdUpload = async (kind, blob, ct, name) => { window.__fd.push([kind, ct, name, blob.size]); return { publicUrl: 'https://files.example.test/public/chat-media/s/inbox-answers/1-a.mp4' }; }; });
  await tap(page, 'Choose a file'); await page.waitForTimeout(400); await settle(page);
  assert.deepEqual(await page.evaluate(() => window.__fd), [['inboxAnswer', 'video/mp4', 'a.mp4', 1]]);
  const up = calls.filter((c) => c.action === 'upload_media'); assert.equal(up.length, 1);
  assert.equal(up[0].kind, 'video'); assert.equal(up[0].fileUrl, 'https://files.example.test/public/chat-media/s/inbox-answers/1-a.mp4'); assert.ok(!('dataBase64' in up[0]) && !('mime' in up[0]));
  assert.deepEqual(calls.filter((c) => c.action === 'answer')[0].value, { id: 'v-2', kind: 'video' });
  // unconfirmed: message shown, the pick button is locked, a second tap sends nothing
  mode = 'unconfirmed'; const c2 = []; const o = await opened((b) => { c2.push(b.action); return handler(b); }, calls);
  await o.page.click('text=New campaign'); await settle(o.page);
  await o.page.evaluate(() => { window.w1FdUpload = async () => ({ publicUrl: 'https://files.example.test/public/chat-media/s/v.mp4' }); });
  await o.page.setInputFiles('#w1-cc-file', { name: 'a.mp4', mimeType: 'video/mp4', buffer: Buffer.from('x') });
  await tap(o.page, 'Choose a file'); await o.page.waitForTimeout(300);
  assert.match(await o.page.$eval('#w1-cc-media-state', (e) => e.textContent), /Facebook gave no clear answer\..*Check your Facebook media first/);
  assert.equal(await o.page.$eval('#w1-cc-area button[data-w1-cc="Choose a file"]', (b) => b.disabled), true);
  const n = c2.filter((a) => a === 'upload_media').length; await o.page.evaluate(() => [...document.querySelectorAll('#w1-cc-area button')].find((b) => b.textContent === 'Choose a file').click()); await o.page.waitForTimeout(200);
  assert.equal(c2.filter((a) => a === 'upload_media').length, n);
});

test('a picture still goes as base64 with its type; bad_file and too_big show the door words', { skip }, async () => {
  for (const [code, msg] of [['bad_file', 'That picture is damaged.'], ['too_big', '']]) {
    const calls = []; const { page } = await opened((b) => (b.action === 'checklist' ? { json: { fields: [] } } : b.action === 'upload_media' ? { json: { ok: false, code, message: msg } } : { json: { step: 'ask', gap: { key: 'media', question: 'Pick' }, remaining: 1 } }), calls);
    await page.click('text=New campaign'); await settle(page);
    await page.setInputFiles('#w1-cc-file', { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('x') });
    await tap(page, 'Choose a file'); await page.waitForTimeout(300);
    const up = calls.find((c) => c.action === 'upload_media'); assert.equal(up.mime, 'image/png'); assert.equal(up.dataBase64, 'eA=='); assert.ok(!('kind' in up));
    assert.match(await page.$eval('#w1-cc-media-state', (e) => e.textContent), code === 'bad_file' ? /damaged/ : /too big/);
    assert.equal(await page.$eval('#w1-cc-area button[data-w1-cc="Choose a file"]', (b) => b.disabled), false);
  }
});

test('a video over 30 MB (the storage limit) is refused on the screen and nothing is sent; a picture over 8 MB too', { skip }, async () => {
  const calls = []; const { page } = await opened((b) => (b.action === 'checklist' ? { json: { fields: [] } } : { json: { step: 'ask', gap: { key: 'media', question: 'Pick' }, remaining: 1 } }), calls);
  await page.click('text=New campaign'); await settle(page);
  await page.evaluate(() => { window.__fd = 0; window.w1FdUpload = async () => { window.__fd++; return { publicUrl: 'https://files.example.test/p/v.mp4' }; }; });
  await page.setInputFiles('#w1-cc-file', { name: 'big.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(31 * 1024 * 1024) });
  await tap(page, 'Choose a file'); await settle(page);
  assert.match(await page.$eval('#w1-cc-media-state', (e) => e.textContent), /too big/); assert.equal(await page.evaluate(() => window.__fd), 0); assert.equal(calls.filter((c) => c.action === 'upload_media').length, 0);
  await page.setInputFiles('#w1-cc-file', { name: 'big.png', mimeType: 'image/png', buffer: Buffer.alloc(9 * 1024 * 1024) });
  await tap(page, 'Choose a file'); await settle(page);
  assert.match(await page.$eval('#w1-cc-media-state', (e) => e.textContent), /too big/); assert.equal(calls.filter((c) => c.action === 'upload_media').length, 0);
});

test('closing the screen or starting again ends the wait for a processing video: buttons free, no answer into the new draft', { skip }, async () => {
  const calls = []; const processing = { json: { ok: true, media: { id: 'v9', kind: 'video', state: 'processing' } } };
  const { page } = await opened((b) => (b.action === 'checklist' ? { json: { fields: [] } } : b.action === 'upload_media' || b.action === 'media_status' ? processing : { json: { step: 'ask', gap: { key: 'media', question: 'Pick' }, remaining: 1 } }), calls);
  await page.click('text=New campaign'); await settle(page);
  await page.evaluate(() => { W1_CC_DOOR.media.pollMs = 100; window.w1FdUpload = async () => ({ publicUrl: 'https://files.example.test/p/v.mp4' }); });
  await page.setInputFiles('#w1-cc-file', { name: 'a.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(1024) });
  await tap(page, 'Choose a file'); await page.waitForFunction(() => W1_CC.busy);
  await page.waitForTimeout(400); await page.evaluate(() => w1CcClose());
  await page.waitForFunction(() => !W1_CC.busy);
  const n = calls.length; await page.waitForTimeout(500); assert.equal(calls.length, n);
  await page.close();
});

test('a ready answer that arrives after the screen was closed is not put into the draft', { skip }, async () => {
  const calls = [];
  const { page } = await opened((b) => (b.action === 'checklist' ? { json: { fields: [] } } : { json: { step: 'ask', gap: { key: 'media', question: 'Pick' }, remaining: 1 } }), calls);
  await page.click('text=New campaign'); await settle(page);
  await page.evaluate(() => {
    const post = window.w1CcPost;
    window.w1CcPost = async (action, payload) => { if (action !== 'upload_media') return post(action, payload); w1CcClose(); return { ok: true, media: { id: 'late1', kind: 'image', state: 'ready' } }; };
  });
  const before = calls.length;
  await page.setInputFiles('#w1-cc-file', { name: 'a.png', mimeType: 'image/png', buffer: Buffer.alloc(64) });
  await tap(page, 'Choose a file'); await settle(page);
  assert.equal(calls.length, before); assert.equal(await page.evaluate(() => W1_CC.busy), false);
  await page.close();
});

// ---- the final door contract (F2): value shapes, connect and set_cap gaps, the daily limit through the changes door ----
const ASK = (key, extra) => ({ json: { ok: true, step: 'ask', gap: Object.assign({ key, code: 'need_' + key, question: 'Question for ' + key + '?' }, extra || {}), remaining: 1, draft: {} } });

test('answers go in the shape the door checks: numbers as numbers, countries and languages as lists, the audience as broad or interests, names as accept_suggested', { skip }, async () => {
  const seen = [];
  const order = ['ageMin', 'countries', 'language', 'audience', 'names'];
  const calls = [];
  const { page } = await opened((b) => STATUS(b) || (b.action === 'next' ? ASK('ageMin') : (b.action === 'answer' ? (seen.push(b), ASK(order[seen.length] || 'names')) : { json: { ok: false, code: 'x' } })), calls);
  await page.click('text=New campaign'); await settle(page);
  await page.fill('#w1-cc-input', '25'); await tap(page, 'Send'); await settle(page);
  await page.fill('#w1-cc-input', 'iq, sa'); await tap(page, 'Send'); await settle(page);
  await page.fill('#w1-cc-input', 'AR, en'); await tap(page, 'Send'); await settle(page);
  await tap(page, 'Everyone (broad audience)'); await settle(page);
  assert.equal(seen[0].value, 25); assert.equal(typeof seen[0].value, 'number');
  assert.deepEqual(seen[1].value, ['IQ', 'SA']); assert.deepEqual(seen[2].value, ['ar', 'en']); assert.equal(seen[3].value, 'broad');
  await tap(page, 'Use the suggested names'); await settle(page);
  assert.equal(seen[4].value, 'accept_suggested');
});

test('a connect gap shows the hint and Check again asks next once more; nothing is created', { skip }, async () => {
  const calls = [];
  const { page } = await opened((b) => STATUS(b) || (b.action === 'next' ? ASK('connection', { action: 'connect' }) : { json: { ok: false, code: 'x' } }), calls);
  await page.click('text=New campaign'); await settle(page);
  assert.match(await area(page), /Connect Facebook Ads from the Connect card first/);
  await tap(page, 'Check again'); await settle(page);
  assert.equal(calls.filter((c) => c.action === 'next').length, 2);
  assert.equal(calls.filter((c) => c.action === 'prepare' || c.action === 'confirm').length, 0);
});

test('a set_cap gap sets the daily limit through the changes door: prepare, one Confirm with the same change, then the chat asks next again', { skip }, async () => {
  const calls = []; let nexts = 0;
  const { page } = await opened((b) => STATUS(b) || (b.action === 'next' ? (++nexts === 1 ? ASK('dailyLimit', { action: 'set_cap' }) : { json: { step: 'summary', summary: SUMMARY, remaining: 0, draft: DRAFT } })
    : b.action === 'prepare' ? { json: { ok: true, confirmToken: 'tok-cap', expiresAt: new Date(Date.now() + 300000).toISOString(), summary: { type: 'set_cap', currency: 'USD', after: {} } } }
    : b.action === 'confirm' ? { json: { ok: true, status: 'done', verified: true } } : { json: { ok: false, code: 'x' } }), calls);
  await page.click('text=New campaign'); await settle(page);
  await page.fill('#w1-cc-cap', '50'); await tap(page, 'Set the daily limit'); await settle(page);
  const prep = calls.filter((c) => c.action === 'prepare'); assert.equal(prep.length, 1);
  assert.deepEqual(prep[0].change, { type: 'set_cap', newCap: 50 });
  assert.equal(calls.filter((c) => c.action === 'confirm').length, 0);
  await tap(page, 'Confirm'); await settle(page);
  const conf = calls.filter((c) => c.action === 'confirm'); assert.equal(conf.length, 1);
  assert.deepEqual(conf[0].change, { type: 'set_cap', newCap: 50 }); assert.equal(conf[0].confirmToken, 'tok-cap');
  assert.equal(nexts, 2);
  assert.match(await page.$eval('#w1-cc-summary', (e) => e.textContent), /Daily budget: 10 USD/);
});

// ---- Theme contrast of the Ads chat panel (light and dark) ----
// Measures every visible text, input, button and border inside the root; returns the list of failures.
function measureCc() {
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
  test('ads chat panel (' + theme + '): card, question, fields, placeholder, buttons and borders contrast', { skip }, async () => {
    const calls = [];
    const { page } = await opened((b) => STATUS(b) || { json: Q1 }, calls);
    await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
    await page.click('text=New campaign'); await settle(page);
    const card = await page.evaluate(() => getComputedStyle(document.getElementById('w1-cc-card')).backgroundColor);
    const lum = card.match(/\d+/g).map(Number); const bright = (lum[0] + lum[1] + lum[2]) / 3;
    assert.ok(theme === 'dark' ? bright < 100 : bright > 200, 'card brightness ' + bright);
    const r = await page.evaluate(measureCc(), '#w1-cc-card');
    assert.ok(r.checked >= 5, 'checked ' + r.checked);
    assert.deepEqual(r.out, []);
  });
}

test('the "Choose a file" button opens the file chooser and uploads the chosen picture at once', { skip }, async () => {
  const calls = [];
  const { page } = await opened((b) => {
    if (b.action === 'checklist') return { json: { fields: [] } };
    if (b.action === 'upload_media') return { json: { media: { id: 'm-9', kind: 'image', state: 'ready' } } };
    if (b.action === 'answer') return { json: { step: 'summary', summary: SUMMARY, remaining: 0 } };
    return { json: { step: 'ask', gap: { key: 'media', code: 'media', question: 'Pick a picture or video' }, remaining: 1 } };
  }, calls);
  await page.click('text=New campaign'); await settle(page);
  assert.equal(await page.$eval('#w1-cc-file', (e) => getComputedStyle(e).display), 'none');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), tap(page, 'Choose a file')]);
  await chooser.setFiles({ name: 'p.png', mimeType: 'image/png', buffer: Buffer.from('x') }); await page.waitForTimeout(600); await settle(page);
  const up = calls.filter((c) => c.action === 'upload_media'); assert.equal(up.length, 1); assert.equal(up[0].fileName, 'p.png');
  await page.close();
});
