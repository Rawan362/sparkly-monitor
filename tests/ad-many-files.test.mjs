// Run with:  node --test tests/ad-many-files.test.mjs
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

const PNG = (name) => ({ name, mimeType: 'image/png', buffer: Buffer.alloc(64, 1) });
const ASK = { ok: true, manyFiles: true, step: 'ask', gap: { key: 'media', question: 'Pick' }, remaining: 2, draft: {} };
const DRAFT2 = { dailyBudget: 10, names: { campaign: 'C', adset: 'S', ad: 'A' }, media: { id: 'id1', kind: 'image' }, moreFiles: [{ id: 'id2', kind: 'image' }], filesAs: 'separate' };
function door(extra) {
  let n = 0;
  return (b) => {
    if (b.action === 'checklist') return { json: { fields: [] } };
    if (b.action === 'upload_media') return { json: { ok: true, media: { id: 'id' + (++n), kind: 'image', state: 'ready' } } };
    if (b.action === 'next') return { json: ASK };
    if (b.action === 'answer' && b.key === 'files') return { json: { ok: true, manyFiles: true, step: 'ask', gap: { key: 'filesAs', question: 'Carousel or separate?', options: [{ id: 'carousel', label: 'One carousel' }, { id: 'separate', label: 'A separate ad each' }] }, remaining: 1, draft: { media: b.value[0], moreFiles: b.value.slice(1) } } };
    if (b.action === 'answer' && b.key === 'filesAs') return { json: { ok: true, manyFiles: true, step: 'summary', summary: SUMMARY, remaining: 0, draft: DRAFT2 } };
    return extra(b);
  };
}
const flag = (page) => page.evaluate(() => { W1_MF.flag = true; });

test('switch off: one file only', { skip }, async () => {
  const calls = []; const { page } = await opened(door(() => ({ json: { ok: true } })), calls);
  await page.click('text=New campaign'); await settle(page);
  assert.equal(await page.$eval('#w1-cc-file', (e) => e.multiple), false);
  await page.close();
});
test('two files: previews, remove, one answer with the list; separate ads are made by one Confirm', { skip }, async () => {
  const calls = [];
  const { page } = await opened(door((b) => {
    if (b.action === 'prepare_chain') return { json: { ok: true, confirmToken: 'tok', summary: { status: 'PAUSED', currency: 'USD', maxDailyAmount: 10, dailyCap: 50, warnings: ['One Confirm makes 2 ads.'], steps: [{ level: 'campaign', name: 'C', dailyBudget: 10 }, { level: 'adset', name: 'S' }, { level: 'ad', name: 'A 1' }, { level: 'ad', name: 'A 2' }] } } };
    if (b.action === 'confirm_chain') return { json: { ok: true, status: 'done', verified: true, steps: [{ level: 'campaign', id: 'c1' }, { level: 'adset', id: 's1' }, { level: 'ad', id: 'a1' }, { level: 'ad', id: 'a2' }] } };
    return { json: { ok: true } };
  }), calls);
  await flag(page); await page.click('text=New campaign'); await settle(page);
  assert.equal(await page.$eval('#w1-cc-file', (e) => e.multiple), true);
  await page.setInputFiles('#w1-cc-file', [PNG('a.png'), PNG('b.png'), PNG('c.png')]);
  await tap(page, 'Choose a file'); await settle(page);
  assert.equal(await page.locator('.w1am-item').count(), 3);
  await page.locator('.w1am-item').nth(2).locator('button').evaluate((e) => e.click());
  assert.equal(calls.filter((c) => c.action === 'upload_media').length, 0);
  await page.locator('[data-w1am="send"]').evaluate((e) => e.click()); await settle(page);
  assert.equal(calls.filter((c) => c.action === 'upload_media').length, 2);
  assert.deepEqual(calls.find((c) => c.key === 'files').value, [{ id: 'id1', kind: 'image' }, { id: 'id2', kind: 'image' }]);
  await tap(page, 'A separate ad each'); await settle(page);
  assert.equal(await page.locator('[data-w1-cc-step]').count(), 0);
  await page.locator('[data-w1am="all"]').evaluate((e) => e.click()); await settle(page);
  assert.match(await page.textContent('#w1am-plan'), /Ad: A 1.*Ad: A 2.*Most per day: 10 USD/s);
  assert.equal(calls.filter((c) => c.action === 'confirm_chain').length, 0, 'nothing is made before Confirm');
  await page.locator('[data-w1am="confirm"]').evaluate((e) => e.click()); await settle(page);
  const sent = calls.find((c) => c.action === 'confirm_chain');
  assert.equal(sent.confirmToken, 'tok'); assert.deepEqual(sent.change, { draft: DRAFT2 }); assert.equal(calls.filter((c) => c.action === 'confirm_chain').length, 1);
  assert.match(await page.textContent('#w1-cc-body'), /Everything was made, and it is paused\./);
  assert.match(await page.textContent('#w1am-turnall'), /all 2 ads/);
  assert.equal(await page.locator('[data-w1am="all"]').count(), 0);
  assert.deepEqual(await page.evaluate(() => [W1_CC.steps.campaign, W1_CC.steps.ad, W1_CC.steps.turn_on]), ['done', 'done', 'todo']);
  await page.close();
});

test('a failed or unclear Confirm can never be sent again; only the campaign is offered for removal; files stay if the answer is lost', { skip }, async () => {
  for (const reply of [{ json: { ok: false, code: 'adFailed', message: 'It stopped at the ad.', done: [{ level: 'campaign', id: 'c1' }, { level: 'adset', id: 's1' }] } }, { status: 500, json: { nothing: 1 } }]) {
    const calls = []; let lost = 1;
    const base = door((b) => {
      if (b.action === 'prepare_chain') return { json: { ok: true, confirmToken: 'tok', summary: { currency: 'USD', steps: [{ level: 'campaign', name: 'C' }] } } };
      if (b.action === 'confirm_chain') return reply;
      return { json: { ok: true } };
    });
    const { page } = await opened((b) => (b.action === 'answer' && b.key === 'files' && lost-- > 0 ? { json: { ok: false, code: 'failed' } } : base(b)), calls);
    await flag(page); await page.click('text=New campaign'); await settle(page);
    await page.setInputFiles('#w1-cc-file', [PNG('a.png'), PNG('b.png')]); await tap(page, 'Choose a file'); await settle(page);
    await page.locator('[data-w1am="send"]').evaluate((e) => e.click()); await settle(page);
    assert.equal(await page.locator('.w1am-item').count(), 2, 'the files stay');
    await page.locator('[data-w1am="send"]').evaluate((e) => e.click()); await settle(page);
    assert.equal(calls.filter((c) => c.action === 'upload_media').length, 2, 'not uploaded twice');
    await tap(page, 'A separate ad each'); await settle(page);
    await page.locator('[data-w1am="all"]').evaluate((e) => e.click()); await settle(page);
    await page.locator('[data-w1am="confirm"]').evaluate((e) => e.click()); await settle(page);
    assert.equal(await page.locator('#w1am-stopped').count(), 1);
    assert.equal(await page.locator('[data-w1am="all"], [data-w1-cc-step]').count(), 0);
    await page.evaluate(() => { w1CcStepsInit(); w1CcDraw(); });
    assert.equal(await page.locator('[data-w1am="all"], [data-w1-cc-step]').count(), 0);
    const made = await page.evaluate(() => W1_CC.created.map((m) => m.kind));
    assert.deepEqual(made, reply.json.done ? ['campaign'] : []);
    assert.equal(calls.filter((c) => c.action === 'confirm_chain').length, 1);
    await page.close();
  }
});

test('closing the screen while files upload leaves nothing stuck', { skip }, async () => {
  const calls = []; const { page } = await opened(door(() => ({ json: { ok: true } })), calls);
  await flag(page); await page.click('text=New campaign'); await settle(page);
  await page.setInputFiles('#w1-cc-file', [PNG('a.png'), PNG('b.png')]); await tap(page, 'Choose a file'); await settle(page);
  await page.evaluate(() => { const up = window.w1AaUpload; window.w1AaUpload = async function () { w1CcClose(); return up.apply(this, arguments); }; });
  await page.locator('[data-w1am="send"]').evaluate((e) => e.click()); await settle(page);
  assert.deepEqual(await page.evaluate(() => [W1_CC.busy, W1_AM.sending]), [false, false]);
  await page.close();
});

test('an old card makes nothing and a new one can be asked for; a lost answer never says nothing was changed', { skip }, async () => {
  for (const [reply, again] of [[{ json: { ok: false, code: 'badToken' } }, true], [{ status: 502, json: {} }, false]]) {
    const calls = [];
    const { page } = await opened(door((b) => {
      if (b.action === 'prepare_chain') return { json: { ok: true, confirmToken: 'tok', expiresAt: '2030-01-01T00:00:00Z', summary: { currency: 'USD', steps: [{ level: 'campaign', name: 'C' }] } } };
      if (b.action === 'confirm_chain') return reply;
      return { json: { ok: true } };
    }), calls);
    await flag(page); await page.click('text=New campaign'); await settle(page);
    await page.setInputFiles('#w1-cc-file', [PNG('a.png'), PNG('b.png')]); await tap(page, 'Choose a file'); await settle(page);
    await page.locator('[data-w1am="send"]').evaluate((e) => e.click()); await settle(page);
    await tap(page, 'A separate ad each'); await settle(page);
    await page.locator('[data-w1am="all"]').evaluate((e) => e.click()); await settle(page);
    assert.match(await page.textContent('#w1am-plan'), /Valid until /);
    await page.locator('[data-w1am="confirm"]').evaluate((e) => e.click()); await settle(page);
    assert.equal(await page.locator('[data-w1am="all"]').count(), again ? 1 : 0);
    if (!again) {
      assert.doesNotMatch(await area(page), /Nothing was changed/);
      assert.equal(await page.locator('#w1am-stopped').count(), 1);
      assert.equal(await page.locator('#w1-cc-steps button', { hasText: 'Start again' }).count(), 1);
    }
    await page.close();
  }
});

test('a made campaign is never offered again; a sent Confirm is still warned about after Start again', { skip }, async () => {
  for (const [reply, made] of [[{ json: { ok: false, code: 'badToken', stoppedAt: 'adset', done: [{ level: 'campaign', id: 'c1' }] } }, true], [{ status: 502, json: {} }, false]]) {
    const calls = [];
    const { page } = await opened(door((b) => {
      if (b.action === 'prepare_chain') return { json: { ok: true, confirmToken: 'tok', summary: { currency: 'USD', steps: [{ level: 'campaign', name: 'C' }] } } };
      if (b.action === 'confirm_chain') return reply;
      return { json: { ok: true } };
    }), calls);
    await flag(page);
    const toCard = async () => {
      await settle(page);
      await page.setInputFiles('#w1-cc-file', [PNG('a.png'), PNG('b.png')]); await tap(page, 'Choose a file'); await settle(page);
      await page.locator('[data-w1am="send"]').evaluate((e) => e.click()); await settle(page);
      await tap(page, 'A separate ad each'); await settle(page);
    };
    await page.click('text=New campaign'); await toCard();
    await page.locator('[data-w1am="all"]').evaluate((e) => e.click()); await settle(page);
    await page.locator('[data-w1am="confirm"]').evaluate((e) => e.click()); await settle(page);
    assert.equal(await page.locator('[data-w1am="all"]').count(), 0);
    const again = page.locator('#w1-cc-steps button', { hasText: 'Start again' });
    assert.equal(await again.count(), made ? 0 : 1, 'no Start again beside a half-made campaign');
    if (!made) {
      await again.evaluate((e) => e.click()); await toCard();
      // the pictures get new ids in this pretend server; the draft it returns is the same one
      assert.equal(await page.locator('#w1am-sentbefore').count(), 1);
    }
    await page.close();
  }
});
