// Run with:  node --test tests/ads-changes-screen.test.mjs
// The Approved changes card (Business settings, Ads section): confirm screen, one confirm tap, history, Remove needs the extra tick. The door is faked: nothing leaves the test.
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
  const s = html.indexOf('w1-ads-changes-screen:js:start'); const e = html.indexOf('w1-ads-changes-screen:js:end');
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


const HIST = { ok: true, history: [
  { id: 'h1', at: '2030-01-02T10:00:00Z', type: 'pause', level: 'campaign', targetName: 'Camp <b>One</b>', before: { status: 'ACTIVE', dailyBudget: null, name: null }, after: { status: 'PAUSED', dailyBudget: null, name: null }, maxDailyAmount: 0, currency: 'USD', outcome: 'done', verified: true, undone: false, canUndo: true },
  { id: 'h2', at: '2030-01-01T10:00:00Z', type: 'remove', level: 'ad', targetName: 'Old ad', before: { status: 'PAUSED', dailyBudget: null, name: null }, after: { status: 'DELETED', dailyBudget: null, name: null }, maxDailyAmount: 0, currency: 'USD', outcome: 'unverified', verified: false, undone: false, canUndo: false }
] };
const PREP = (over) => ({ ok: true, confirmToken: 'ct-1', expiresAt: '2030-01-02T10:05:00Z', summary: Object.assign({ type: 'set_budget', level: 'campaign', targetId: '111', targetName: 'Camp A', before: { status: 'ACTIVE', dailyBudget: 20, name: null }, after: { status: null, dailyBudget: 30, name: null, objective: null }, currency: 'USD', maxDailyAmount: 10, totalDailyAfter: 80, dailyCap: 100, irreversible: false, warnings: [] }, over || {}) });
const FLOW = (over) => (b) => {
  if (over && over[b.action]) return over[b.action];
  return { json: ({ history: HIST, prepare: PREP(), confirm: { ok: true, status: 'done', verified: true, summary: {} } }[b.action]) || { ok: false, code: 'unknown' } };
};

async function openApp(answer, calls, token, promptText) {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } });
  page.on('dialog', (d) => (d.type() === 'prompt' ? d.accept(promptText === undefined ? '' : promptText) : d.accept()));
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (/\/webhook\/seller-ads-changes$/.test(u)) {
      const body = JSON.parse(route.request().postData() || '{}');
      calls.push(body);
      const a = answer(body, calls.length);
      if (a.abort) return route.abort('connectionrefused');
      return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json || {}) });
    }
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
        document.getElementById('business-tab-content').style.display = 'flex'; document.getElementById('w1ad-tab-content').style.display = 'flex';
        window.getValidAuthToken = async () => tok;
      }, token === undefined ? 'login-jwt' : token);
      break;
    } catch (e) { if (attempt === 5) throw e; await page.waitForTimeout(500); }
  }
  return { page, errors };
}
const tap = (page, sel) => page.evaluate((q) => document.querySelector(q).click(), sel);
const load = async (page) => { await page.evaluate(() => w1AcgLoad(false)); };
const visible = (page) => page.$eval('#w1-acg-card', (e) => e.style.display !== 'none').catch(() => false);
const text = (page) => page.$eval('#w1-acg-card', (e) => e.textContent);
const msg = (page) => page.$eval('#w1-acg-msg', (e) => e.textContent);
const acts = (calls, a) => calls.filter((c) => c.action === a);
const fill = (page, id, v) => page.evaluate(([i, x]) => { const e = document.getElementById(i); e.value = x; e.dispatchEvent(new Event('change')); }, [id, v]);
const prep = (page, change) => page.evaluate((c) => w1AcgPrepare(c), change);

test('nothing is shown before the first read', { skip }, async () => {
  const { page } = await openApp(FLOW(), []);
  assert.equal(await visible(page), false);
});

test('history: exact body, outcomes in words, names as text, Undo only where the door says canUndo', { skip }, async () => {
  const calls = [];
  const { page, errors } = await openApp(FLOW(), calls);
  await load(page);
  assert.equal(await visible(page), true);
  assert.deepEqual(calls, [{ token: 'login-jwt', action: 'history' }]);
  const t = await text(page);
  assert.match(t, /Camp <b>One<\/b>/); assert.match(t, /Done and checked/); assert.match(t, /Not verified/);
  assert.equal(await page.$$eval('#w1-acg-card b', (l) => l.length), 0);
  assert.equal(await page.$$eval('[data-w1-acg="Undo"]', (l) => l.length), 1);
  assert.deepEqual(errors, []);
});

test('prepare shows the exact maximum daily amount and the totals; nothing is written; one Confirm sends the token once', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW(), calls);
  await load(page);
  await prep(page, { type: 'set_budget', targetId: '111', newBudget: 30 });
  await page.waitForSelector('#w1-acg-confirm');
  assert.deepEqual(acts(calls, 'prepare'), [{ token: 'login-jwt', action: 'prepare', change: { type: 'set_budget', targetId: '111', newBudget: 30 } }]);
  assert.equal(acts(calls, 'confirm').length, 0);
  assert.equal(await page.$eval('#w1-acg-max', (e) => e.textContent), 'The most this can add to your daily spending: 10 USD');
  assert.equal(await page.$eval('#w1-acg-total', (e) => e.textContent), 'Your total daily spending after this: 80 USD');
  assert.match(await text(page), /Your daily limit: 100 USD/);
  await page.evaluate(() => { const b = document.querySelector('[data-w1-acg="Confirm"]'); b.click(); b.click(); });
  await page.waitForFunction(() => /Done\./.test(document.getElementById('w1-acg-msg').textContent));
  assert.deepEqual(acts(calls, 'confirm'), [{ token: 'login-jwt', action: 'confirm', confirmToken: 'ct-1' }]);
  assert.equal(await page.$$eval('#w1-acg-confirm', (l) => l.length), 0);
  assert.equal(acts(calls, 'history').length, 2);
});

test('Cancel sends nothing and clears the confirm screen', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW(), calls);
  await load(page);
  await prep(page, { type: 'pause', targetId: '111' });
  await page.waitForSelector('#w1-acg-confirm');
  await tap(page, '[data-w1-acg="Cancel"]');
  assert.equal(await page.$$eval('#w1-acg-confirm', (l) => l.length), 0);
  assert.equal(acts(calls, 'confirm').length, 0);
});

test('Remove needs the extra tick: Confirm is off until it is ticked, and the body carries acknowledgeIrreversible', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW({ prepare: { json: PREP({ type: 'remove', irreversible: true, maxDailyAmount: 0, totalDailyAfter: null, after: { status: 'DELETED' }, warnings: ['Removing cannot be undone.'] }) } }), calls);
  await load(page);
  await prep(page, { type: 'remove', targetId: '111' });
  await page.waitForSelector('#w1-acg-ack');
  assert.equal(await page.$eval('[data-w1-acg="Confirm"]', (e) => e.disabled), true);
  await page.evaluate(() => { document.querySelector('[data-w1-acg="Confirm"]').disabled = false; document.querySelector('[data-w1-acg="Confirm"]').click(); });
  await page.waitForFunction(() => /Tick the box/.test(document.getElementById('w1-acg-msg').textContent));
  assert.equal(acts(calls, 'confirm').length, 0);
  await page.evaluate(() => { const a = document.getElementById('w1-acg-ack'); a.checked = true; a.dispatchEvent(new Event('change')); });
  assert.equal(await page.$eval('[data-w1-acg="Confirm"]', (e) => e.disabled), false);
  await tap(page, '[data-w1-acg="Confirm"]');
  await page.waitForFunction(() => /Done\./.test(document.getElementById('w1-acg-msg').textContent));
  assert.deepEqual(acts(calls, 'confirm'), [{ token: 'login-jwt', action: 'confirm', confirmToken: 'ct-1', acknowledgeIrreversible: true }]);
});

test('a refused or unclear confirm is shown in plain words and is never sent again', { skip }, async () => {
  for (const code of ['stale', 'badToken', 'alreadyUsed', 'unverified', 'unconfirmed', 'overCap', 'recordFailed', 'refused']) {
    const calls = [];
    const { page } = await openApp(FLOW({ confirm: { json: { ok: false, code, message: 'door words' } } }), calls);
    await load(page);
    await prep(page, { type: 'pause', targetId: '111' });
    await page.waitForSelector('#w1-acg-confirm');
    await tap(page, '[data-w1-acg="Confirm"]');
    await page.waitForFunction(() => /\S/.test(document.getElementById('w1-acg-msg').textContent) && !/Working/.test(document.getElementById('w1-acg-msg').textContent));
    assert.equal(acts(calls, 'confirm').length, 1, code);
    assert.doesNotMatch(await msg(page), /door words/);
    assert.equal(await page.$$eval('#w1-acg-confirm', (l) => l.length), 0);
  }
});

test('429 and a lost connection on Confirm: shown, not resent', { skip }, async () => {
  for (const a of [{ status: 429 }, { abort: true }]) {
    const calls = [];
    const { page } = await openApp(FLOW({ confirm: a }), calls);
    await load(page);
    await prep(page, { type: 'pause', targetId: '111' });
    await page.waitForSelector('#w1-acg-confirm');
    await tap(page, '[data-w1-acg="Confirm"]');
    await page.waitForFunction(() => /\S/.test(document.getElementById('w1-acg-msg').textContent) && !/Working/.test(document.getElementById('w1-acg-msg').textContent));
    assert.equal(acts(calls, 'confirm').length, 1);
  }
});

test('a prepare refusal shows plain words and opens no confirm screen', { skip }, async () => {
  for (const code of ['readOnly', 'noCap', 'overCap', 'notFound', 'lifetimeBudget', 'noChange']) {
    const calls = [];
    const { page } = await openApp(FLOW({ prepare: { json: { ok: false, code, message: 'door words' } } }), calls);
    await load(page);
    await prep(page, { type: 'set_budget', targetId: '111', newBudget: 5 });
    await page.waitForFunction(() => /\S/.test(document.getElementById('w1-acg-msg').textContent) && !/Working/.test(document.getElementById('w1-acg-msg').textContent));
    assert.equal(await page.$$eval('#w1-acg-confirm', (l) => l.length), 0);
    assert.doesNotMatch(await msg(page), /door words/);
  }
});

test('Undo prepares an undo of that history item; row buttons follow the row status and ask for the number or name', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW(), calls, undefined, '25');
  await load(page);
  await tap(page, '[data-w1-acg="Undo"]');
  await page.waitForSelector('#w1-acg-confirm');
  assert.deepEqual(acts(calls, 'prepare'), [{ token: 'login-jwt', action: 'prepare', change: { type: 'undo', historyId: 'h1' } }]);
  const names = await page.evaluate(() => { const d = document.createElement('div'); w1ArRowExtra(d, { id: '123', status: 'ACTIVE', dailyBudget: 10 }, 'campaigns'); return [...d.querySelectorAll('button')].map((b) => b.textContent); });
  assert.deepEqual(names, ['Pause', 'Change budget', 'Rename', 'Remove']);
  const names2 = await page.evaluate(() => { const d = document.createElement('div'); w1ArRowExtra(d, { id: '123', status: 'PAUSED', dailyBudget: null }, 'ads'); return [...d.querySelectorAll('button')].map((b) => b.textContent); });
  assert.deepEqual(names2, ['Resume', 'Rename', 'Remove']);
  const none = await page.evaluate(() => { const d = document.createElement('div'); w1ArRowExtra(d, { id: 'x<1', status: 'ACTIVE' }, 'ads'); return d.children.length; });
  assert.equal(none, 0);
});

test('door off (503, 404, 502, not_available, refused connection): hidden, one call, no retry', { skip }, async () => {
  for (const a of [{ status: 503, json: { code: 'not_ready' } }, { status: 404 }, { status: 502 }, { json: { ok: false, code: 'not_available' } }, { abort: true }]) {
    const calls = [];
    const { page, errors } = await openApp(() => a, calls);
    await load(page); await load(page);
    assert.equal(await visible(page), false);
    if (!a.abort) assert.equal(calls.length, 1);
    assert.deepEqual(errors, []);
  }
});

test('no login: hidden and no call; not connected: hidden; no body carries a seller id; row buttons are absent while the card is hidden', { skip }, async () => {
  let calls = [];
  let t = await openApp(FLOW(), calls, null);
  await load(t.page);
  assert.equal(await visible(t.page), false);
  assert.equal(calls.length, 0);
  assert.equal(await t.page.evaluate(() => { const d = document.createElement('div'); w1ArRowExtra(d, { id: '123', status: 'ACTIVE' }, 'ads'); return d.children.length; }), 0);
  t = await openApp(() => ({ json: { ok: false, code: 'notConnected' } }), []);
  await load(t.page);
  assert.equal(await visible(t.page), false);
  calls = [];
  t = await openApp(FLOW(), calls);
  await load(t.page); await prep(t.page, { type: 'pause', targetId: '111' }); await t.page.waitForSelector('#w1-acg-confirm');
  for (const c of calls) assert.ok(!('seller_id' in c) && !('chat_id' in c) && !('sellerId' in c));
});

test('history shows the door\'s amount fields; a null maximum is shown as unknown, never as zero', { skip }, async () => {
  const h = { ok: true, history: [{ id: 'h9', at: '2030-01-02T10:00:00Z', finishedAt: '2030-01-02T10:00:05Z', type: 'set_budget', level: 'campaign', targetName: null, before: { status: null, amount: 20 }, after: { status: null, amount: 30 }, maxDailyAmount: 10, currency: 'USD', outcome: 'done', verified: true, undone: false, canUndo: false }] };
  const { page } = await openApp(FLOW({ history: { json: h } }), []);
  await load(page);
  const t = await text(page);
  assert.match(t, /Daily budget: 20 USD/); assert.match(t, /Daily budget: 30 USD/); assert.match(t, /: unknown/);
  const { page: p2 } = await openApp(FLOW({ prepare: { json: PREP({ maxDailyAmount: null, totalDailyAfter: null, dailyCap: null, currency: null }) } }), []);
  await load(p2); await prep(p2, { type: 'pause', targetId: '111' }); await p2.waitForSelector('#w1-acg-confirm');
  assert.equal(await p2.$eval('#w1-acg-max', (e) => e.textContent), 'The most this can add to your daily spending: ?');
});

test('the daily limit: a number first, then prepare set_cap and the same confirm screen; refusals have their own words', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW({ prepare: { json: PREP({ type: 'set_cap', targetName: null, maxDailyAmount: 100, totalDailyAfter: null, dailyCap: 100 }) } }), calls);
  await load(page);
  await fill(page, 'w1-acg-cap', 'abc');
  await tap(page, '[data-w1-acg="Continue"]');
  assert.match(await msg(page), /Type a number above zero/);
  assert.equal(acts(calls, 'prepare').length, 0);
  await fill(page, 'w1-acg-cap', '100,5');
  await tap(page, '[data-w1-acg="Continue"]');
  await page.waitForSelector('#w1-acg-confirm');
  assert.deepEqual(acts(calls, 'prepare'), [{ token: 'login-jwt', action: 'prepare', change: { type: 'set_cap', newCap: 100.5 } }]);
  assert.match(await text(page), /Set your daily spending limit/);
  for (const code of ['capCurrency', 'capNotSaved']) {
    const { page: p } = await openApp(FLOW({ prepare: { json: { ok: false, code, message: 'door words' } } }), []);
    await load(p); await prep(p, { type: 'set_budget', targetId: '111', newBudget: 5 });
    await p.waitForFunction(() => /\S/.test(document.getElementById('w1-acg-msg').textContent) && !/Working/.test(document.getElementById('w1-acg-msg').textContent));
    const m = await msg(p);
    assert.doesNotMatch(m, /door words/); assert.doesNotMatch(m, /Something went wrong/);
  }
});

// ---- unsupported currency: a visible notice, amount controls off, the others keep working (fake answers: F2's final reason code and fields are not reported yet) ----
const NOTICE = 'Your ad account currency is not in the list Facebook gives us, so amounts cannot be changed here.';
const notice = (page) => page.$eval('#w1-acg-notice', (e) => e.textContent).catch(() => null);

test('a refused amount action shows the door\'s plain-words message in a visible notice (not a small line) for set budget, resume, launch and set limit', { skip }, async () => {
  for (const change of [{ type: 'set_budget', targetId: '111', newBudget: 5 }, { type: 'resume', targetId: '111' }, { type: 'launch_campaign', name: 'N', objective: 'X', dailyBudget: 5 }, { type: 'set_cap', newCap: 50 }]) {
    const calls = [];
    const { page } = await openApp(FLOW({ prepare: { json: { ok: false, code: 'unknownCurrency', message: NOTICE } } }), calls);
    await load(page);
    assert.equal(await notice(page), null);
    await prep(page, change);
    await page.waitForSelector('#w1-acg-notice');
    const n = await notice(page);
    assert.match(n, /Amounts cannot be changed for this ad account/); assert.ok(n.includes(NOTICE));
    assert.match(n, /Meta's list of supported ad currencies/);
    assert.equal(await page.$eval('#w1-acg-notice', (e) => e.getAttribute('role')), 'alert');
    assert.equal(await msg(page), '');
    assert.equal(await page.$$eval('#w1-acg-confirm', (l) => l.length), 0);
    assert.equal(acts(calls, 'confirm').length, 0);
  }
});

test('a confirm refused for the currency shows the same notice and is not resent', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW({ confirm: { json: { ok: false, code: 'unknownCurrency', message: NOTICE } } }), calls);
  await load(page); await prep(page, { type: 'resume', targetId: '111' }); await page.waitForSelector('#w1-acg-confirm');
  await tap(page, '[data-w1-acg="Confirm"]');
  await page.waitForSelector('#w1-acg-notice');
  assert.ok((await notice(page)).includes(NOTICE));
  assert.equal(acts(calls, 'confirm').length, 1);
});

test('when the account currency is known to be unsupported the notice is there before anything is typed: the limit box and the budget and resume buttons are off, pause, rename and remove still work', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW({ history: { json: { ...HIST, currencySupported: false, currencyNotice: NOTICE } } }), calls);
  await load(page);
  assert.ok((await notice(page)).includes(NOTICE));
  assert.equal(await page.$eval('#w1-acg-cap', (e) => e.disabled), true);
  assert.equal(await page.$eval('[data-w1-acg="Continue"]', (e) => e.disabled), true);
  const rows = await page.evaluate(() => {
    const out = {};
    for (const [st, key] of [['ACTIVE', 'a'], ['PAUSED', 'p']]) { const d = document.createElement('div'); w1ArRowExtra(d, { id: '123', status: st, dailyBudget: 10 }, 'campaigns'); out[key] = [...d.querySelectorAll('button')].map((b) => b.textContent + ':' + b.disabled); }
    return out;
  });
  assert.deepEqual(rows.a, ['Pause:false', 'Change budget:true', 'Rename:false', 'Remove:false']);
  assert.deepEqual(rows.p, ['Resume:true', 'Change budget:true', 'Rename:false', 'Remove:false']);
  await prep(page, { type: 'pause', targetId: '111' });
  await page.waitForSelector('#w1-acg-confirm');
  assert.equal(acts(calls, 'prepare').length, 1);
});

test('with a supported currency there is no notice and the controls are on; the default words are used when the door sends none', { skip }, async () => {
  const { page } = await openApp(FLOW(), []);
  await load(page);
  assert.equal(await notice(page), null);
  assert.equal(await page.$eval('#w1-acg-cap', (e) => e.disabled), false);
  const { page: p2 } = await openApp(FLOW({ prepare: { json: { ok: false, code: 'unknownCurrency' } } }), []);
  await load(p2); await prep(p2, { type: 'set_budget', targetId: '111', newBudget: 5 }); await p2.waitForSelector('#w1-acg-notice');
  assert.match(await notice(p2), /not on Meta's list of supported ad currencies/);
  assert.equal(await p2.$eval('#w1-acg-cap', (e) => e.disabled), true);
});

test('the notice names the seller\'s currency code and says it is not on Meta\'s list; a short version sits right at the budget controls before anything is typed', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW({ history: { json: { ...HIST, currencySupported: false, currency: 'IQD' } } }), calls);
  await load(page);
  const n = await notice(page);
  assert.match(n, /Your ad account currency \(IQD\) is not on Meta's list of supported ad currencies\./);
  assert.match(n, /You can still read your ads, pause, rename and remove/);
  const short = await page.$eval('#w1-acg-short', (e) => e.textContent);
  assert.equal(short, 'Not available: IQD is not on Meta\'s list of supported ad currencies.');
  const near = await page.evaluate(() => { const s = document.getElementById('w1-acg-short'); const cap = document.getElementById('w1-acg-cap'); return cap.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING ? 'after-cap' : 'before'; });
  assert.equal(near, 'after-cap');
  const title = await page.evaluate(() => { const d = document.createElement('div'); w1ArRowExtra(d, { id: '123', status: 'ACTIVE', dailyBudget: 10 }, 'campaigns'); return [...d.querySelectorAll('button')].filter((b) => b.disabled).map((b) => b.title); });
  assert.deepEqual(title, ['Not available: IQD is not on Meta\'s list of supported ad currencies.']);
});

test('a refusal carrying the currency shows the code, the sentence and the door\'s own message; without a code the sentence still stands', { skip }, async () => {
  let { page } = await openApp(FLOW({ prepare: { json: { ok: false, code: 'unknownCurrency', message: 'Setting a budget was refused. Use Meta Ads Manager instead.', currency: 'IQD', refusedAction: 'set_budget', why: 'currency_not_supported_for_amounts', instead: 'meta_ads_manager', stillWorks: ['read', 'pause', 'rename', 'remove'] } } }), []);
  await load(page); await prep(page, { type: 'set_budget', targetId: '111', newBudget: 5 }); await page.waitForSelector('#w1-acg-notice');
  let n = await notice(page);
  assert.match(n, /\(IQD\) is not on Meta's list of supported ad currencies/); assert.ok(n.includes('Setting a budget was refused. Use Meta Ads Manager instead.'));
  assert.equal(await page.$eval('#w1-acg-short', (e) => e.textContent), 'Not available: IQD is not on Meta\'s list of supported ad currencies.');
  assert.equal(await page.$eval('#w1-acg-cap', (e) => e.disabled), true);
  ({ page } = await openApp(FLOW({ prepare: { json: { ok: false, code: 'unknownCurrency', message: 'x y', currency: 'not-a-code' } } }), []));
  await load(page); await prep(page, { type: 'resume', targetId: '111' }); await page.waitForSelector('#w1-acg-notice');
  n = await notice(page);
  assert.match(n, /Your ad account currency is not on Meta's list of supported ad currencies/); assert.doesNotMatch(n, /not-a-code/);
  assert.equal(await page.$eval('#w1-acg-short', (e) => e.textContent), 'Not available: your ad account currency is not on Meta\'s list of supported ad currencies.');
});

test('pause, rename and remove still prepare while amounts are blocked', { skip }, async () => {
  const calls = [];
  const { page } = await openApp(FLOW({ history: { json: { ...HIST, currencySupported: false, currency: 'IQD' } } }), calls);
  await load(page);
  for (const c of [{ type: 'pause', targetId: '111' }, { type: 'rename', targetId: '111', newName: 'N' }, { type: 'remove', targetId: '111' }]) {
    await prep(page, c); await page.waitForSelector('#w1-acg-confirm');
    await tap(page, '[data-w1-acg="Cancel"]');
  }
  assert.deepEqual(acts(calls, 'prepare').map((c) => c.change.type), ['pause', 'rename', 'remove']);
});

// ---- F2's final names (PR 392): currency, currencySupported, currencyNotice, message ----
const F2_NOTICE = "Your ad account currency (IQD) is not on Meta's list of supported ad currencies, so a safe amount can't be sent.";
const F2_MESSAGE = 'Setting a daily budget was not done. ' + F2_NOTICE + ' Please set the budget in Meta Ads Manager instead. Reading your ads, pause, rename and remove still work here.';
const F2_REFUSAL = { ok: false, code: 'unknownCurrency', message: F2_MESSAGE, refusedAction: 'set_budget', currency: 'IQD', currencySupported: false, currencyNotice: F2_NOTICE, why: 'currency_not_supported_for_amounts', instead: 'meta_ads_manager', stillWorks: ['read', 'pause', 'rename', 'remove'] };

test('F2 final refusal: the door\'s message is shown as it is, once (it already holds the currency and the sentence), with the short version at the budget controls', { skip }, async () => {
  const { page } = await openApp(FLOW({ prepare: { json: F2_REFUSAL } }), []);
  await load(page); await prep(page, { type: 'set_budget', targetId: '111', newBudget: 5 }); await page.waitForSelector('#w1-acg-notice');
  const n = await notice(page);
  assert.ok(n.includes(F2_MESSAGE));
  assert.equal(n.split("is not on Meta's list of supported ad currencies").length - 1, 1);
  assert.match(n, /Please set the budget in Meta Ads Manager instead/);
  assert.equal(await page.$eval('#w1-acg-short', (e) => e.textContent), "Not available: IQD is not on Meta's list of supported ad currencies.");
  assert.equal(await page.$eval('#w1-acg-cap', (e) => e.disabled), true);
});

test('F2 final fields in history rows and in the prepared summary switch the notice on before anything is typed; a supported account (currencySupported true, notice null) shows none', { skip }, async () => {
  const rows = { ...HIST, history: HIST.history.map((h) => ({ ...h, currency: 'IQD', currencySupported: false, currencyNotice: F2_NOTICE })) };
  let { page } = await openApp(FLOW({ history: { json: rows } }), []);
  await load(page);
  assert.ok((await notice(page)).includes('(IQD) is not on Meta\'s list of supported ad currencies'));
  assert.equal(await page.$eval('#w1-acg-cap', (e) => e.disabled), true);
  ({ page } = await openApp(FLOW({ prepare: { json: PREP({ currency: 'IQD', currencySupported: false, currencyNotice: F2_NOTICE, maxDailyAmount: null, totalDailyAfter: null, dailyCap: null }) } }), []));
  await load(page); await prep(page, { type: 'pause', targetId: '111' }); await page.waitForSelector('#w1-acg-confirm');
  assert.ok((await notice(page)).includes('(IQD)'));
  assert.equal(await page.$eval('[data-w1-acg="Confirm"]', (e) => e.disabled), false);
  const ok = { ...HIST, history: HIST.history.map((h) => ({ ...h, currency: 'USD', currencySupported: true, currencyNotice: null })) };
  ({ page } = await openApp(FLOW({ history: { json: ok } }), []));
  await load(page);
  assert.equal(await notice(page), null);
  assert.equal(await page.$eval('#w1-acg-cap', (e) => e.disabled), false);
});

test('F2 refusal with currency null: the sentence without a code and the door\'s message', { skip }, async () => {
  const { page } = await openApp(FLOW({ prepare: { json: { ...F2_REFUSAL, currency: null, message: 'Setting a daily budget was not done.', currencyNotice: null } } }), []);
  await load(page); await prep(page, { type: 'set_cap', newCap: 5 }); await page.waitForSelector('#w1-acg-notice');
  const n = await notice(page);
  assert.match(n, /Your ad account currency is not on Meta's list of supported ad currencies/); assert.match(n, /Setting a daily budget was not done/);
});

test('F2 extra fields: why, instead and stillWorks are shown as words next to the door\'s message (as it is); unknown values are ignored', { skip }, async () => {
  const { page } = await openApp(FLOW({ prepare: { json: F2_REFUSAL } }), []);
  await load(page); await prep(page, { type: 'set_budget', targetId: '111', newBudget: 5 }); await page.waitForSelector('#w1-acg-notice');
  const n = await notice(page);
  assert.ok(n.includes(F2_MESSAGE));
  assert.match(n, /Reason: amounts cannot be sent safely for this currency/);
  assert.match(n, /Still works here: reading your ads, pause, rename, remove\./);
  assert.equal(n.split('Meta Ads Manager').length - 1, 1, 'the "instead" line is not repeated when the message already says it');
  const { page: p2 } = await openApp(FLOW({ prepare: { json: { ...F2_REFUSAL, message: '', currencyNotice: null, why: 'weird', instead: 'meta_ads_manager', stillWorks: ['read', 'fly'], refusedAction: 'launch_campaign' } } }), []);
  await load(p2); await prep(p2, { type: 'launch_campaign', name: 'N', objective: 'X', dailyBudget: 5 }); await p2.waitForSelector('#w1-acg-notice');
  const m = await notice(p2);
  assert.match(m, /Launching a campaign was not done/); assert.match(m, /Please do this in Meta Ads Manager instead/); assert.match(m, /Still works here: reading your ads\./);
  assert.doesNotMatch(m, /weird|fly/);
});
