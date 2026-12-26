// Run with:  node --test tests/*.test.mjs
// The Engine screen's model picker (seller and admin view share the screen). Two switches, both OFF: W1_MP.flag (the picker) and W1_MP.flag2
// (three separate lists). The Model Picker door is faked by the test: nothing leaves the test and no key value is used.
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

test('the new blocks and this test contain only ASCII, both switches are OFF in the file, the block syntax is valid', () => {
  assert.equal([...fs.readFileSync(fileURLToPath(import.meta.url), 'utf8')].filter((c) => c.charCodeAt(0) > 127).length, 0);
  for (const k of ['css', 'js']) {
    const a = html.indexOf('w1-model-picker:' + k + ':start'), b = html.indexOf('w1-model-picker:' + k + ':end');
    assert.ok(a > 0 && b > a, k);
    const block = html.slice(a, b);
    assert.equal(/[^\x00-\x7f]/.test(block), false, k + ' ascii');
    if (k === 'js') {
      assert.ok(/const W1_MP = \{ flag: false, flag2: false,/.test(block), 'both switches are OFF');
      assert.equal(/innerHTML\s*=\s*[^;]*(m\.name|m\.id|d\.|r\.)/.test(block.replace(/x\.innerHTML = '<svg[^;]*;/, '')), false, 'door text goes in with textContent only');
      assert.equal(/console\./.test(block), false);
    }
  }
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  assert.ok(Number((sw.match(/sparkly-shell-v(\d+)'/) || [])[1]) >= 337, 'cache version updated');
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
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

const MODELS = [{ id: 'm-small', name: 'Small', priced: true }, { id: 'm-big', name: 'Big', priced: true, tier: 'Highest cost' }, { id: 'm-new', name: 'Newest', priced: false }];
// opts: connected, door(body) -> answer object, flag, flag2, theme, size
async function open(opts = {}) {
  const calls = { door: [] };
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: opts.size || { width: 420, height: 900 } });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    const json = (obj) => route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: JSON.stringify(obj) });
    const b = (() => { try { return JSON.parse(route.request().postData() || '{}'); } catch (e) { return {}; } })();
    if (/\/webhook\/seller-model-picker$/.test(u)) { calls.door.push(b); return json(opts.door ? opts.door(b, calls) : { ok: true, models: MODELS, current: { chat: null }, default: 'm-small', costNote: 'Larger models cost more per message' }); }
    if (/\/webhook\/seller-engine-reads$/.test(u)) return json({ ok: true, rows: [] });
    if (/\/functions\/v1\/anthropic-connect$/.test(u)) return json(b.action === 'status' ? { connected: opts.connected !== false, admin_connected: false, key_hint: 'xxxx' } : { ok: true, state: opts.connected === false ? 'no_key' : 'ready' });
    return json([]);
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(600);
  if (opts.theme) await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), opts.theme);
  await page.evaluate((o) => {
    SELLER_CHAT_ID = 'web_s1'; document.getElementById('app').style.display = 'flex';
    document.querySelectorAll('[id*="land"], [class*="land-"]').forEach((el) => { el.style.display = 'none'; });
    window.getValidAuthToken = async () => 'test-token';
    W1_MP.flag = !!o.flag; W1_MP.flag2 = !!o.flag2;
  }, { flag: !!opts.flag, flag2: !!opts.flag2 });
  await page.evaluate(() => { openEnginePanel(); });
  return { page, calls };
}
const waitFor = async (page, sel, want = true) => { for (let i = 0; i < 160; i++) { if ((await page.$(sel) !== null) === want) return true; await page.waitForTimeout(25); } return false; };
const text = (page, sel) => page.$eval(sel, (e) => e.textContent);

test('switch OFF: nothing is drawn, nothing is sent to the door and the Engine screen has no new X or Done', { skip }, async () => {
  const { page, calls } = await open({ flag: false, flag2: true });
  await waitFor(page, '#engine-content .eng-conn');
  await page.waitForTimeout(300);
  assert.equal(await page.$('#w1mp'), null); assert.equal(await page.$('#w1mp2'), null);
  assert.equal(await page.$('#engine-tab-content [data-w1-close]'), null); assert.equal(await page.$('#engine-tab-content [data-w1-done]'), null);
  assert.equal(calls.door.length, 0);
  await page.close();
});

test('switch ON: the model list, the cost line, the default line, Save, the current mark, X and Done', { skip }, async () => {
  const state = { cur: null };
  const { page, calls } = await open({ flag: true, door: (b) => {
    if (b.action === 'save') { const prev = state.cur; state.cur = b.model; return { ok: true, model: b.model, previous: prev }; }
    if (b.action === 'reset') { state.cur = null; return { ok: true, model: null }; }
    return { ok: true, models: MODELS, current: { chat: state.cur }, default: 'm-small', costNote: 'Larger models cost more per message' };
  } });
  assert.equal(await waitFor(page, '#w1mp .w1mp-opt'), true);
  assert.equal(await text(page, '#w1mp h3'), 'Model');
  assert.equal(await text(page, '#w1mp .w1mp-note'), 'Larger models cost more per message');
  assert.equal(await text(page, '#w1mp-status'), 'Using the default');
  assert.equal(await page.$$eval('#w1mp .w1mp-opt', (b) => b.length), 3);
  assert.equal(await page.$eval('#w1mp-save', (b) => b.disabled), true, 'Save waits for a different choice');
  assert.ok((await text(page, '#w1mp [data-model="m-big"]')).includes('Highest cost'), 'the tier shows only because the backend sent it');
  assert.equal((await text(page, '#w1mp [data-model="m-small"]')).includes('Highest cost'), false);
  assert.ok((await text(page, '#w1mp [data-model="m-new"]')).includes('No price is known'), 'a model without a price shows a plain warning');
  assert.equal(calls.door.every((c) => c.token === 'test-token' && typeof c.action === 'string' && c.seller_id === undefined), true);
  await page.click('#w1mp [data-model="m-big"]');
  assert.equal(await page.$eval('#w1mp [data-model="m-big"]', (b) => b.getAttribute('aria-checked')), 'true');
  await page.click('#w1mp-save');
  assert.equal(await waitFor(page, '#w1mp-reset'), true);
  assert.equal(await text(page, '#w1mp-status'), 'Saved');
  assert.ok(calls.door.some((c) => c.action === 'save' && c.model === 'm-big'));
  assert.ok((await text(page, '#w1mp [data-model="m-big"]')).includes('Current choice'), 'the current choice is marked');
  await page.click('#w1mp-reset');
  assert.equal(await waitFor(page, '#w1mp-reset', false), true);
  assert.ok(calls.door.some((c) => c.action === 'reset'));
  assert.equal(await text(page, '#w1mp-status'), 'Saved');
  // X and Done close the Engine screen
  for (const sel of ['[data-w1-close]', '[data-w1-done]']) {
    await page.click('#engine-tab-content ' + sel);
    assert.equal(await page.$eval('#engine-tab-content', (e) => getComputedStyle(e).display), 'none', sel);
    await page.evaluate(() => { openEnginePanel(); }); await waitFor(page, '#w1mp .w1mp-opt');
  }
  await page.close();
});

test('states in plain words: no key, key cannot list models, chosen model gone, door not live, load failure', { skip }, async () => {
  let r = await open({ flag: true, connected: false });
  assert.equal(await waitFor(r.page, '#w1mp .w1mp-state'), true);
  assert.equal(await text(r.page, '#w1mp .w1mp-state'), 'Add your key first');
  assert.equal(r.calls.door.length, 0, 'no key: the door is not asked'); await r.page.close();

  r = await open({ flag: true, door: () => ({ ok: false, code: 'models_unavailable', message: 'x' }) });
  assert.equal(await waitFor(r.page, '#w1mp-retry'), true);
  assert.ok((await text(r.page, '#w1mp .w1mp-state')).startsWith('Your key cannot list models'));
  await r.page.close();

  r = await open({ flag: true, door: () => ({ ok: true, models: MODELS, current: { chat: 'm-removed' }, default: 'm-small', costNote: 'Larger models cost more per message' }) });
  assert.equal(await waitFor(r.page, '#w1mp .w1mp-opt'), true);
  assert.equal(await text(r.page, '#w1mp-status'), 'Your chosen model is no longer available, using the default.');
  assert.equal(await r.page.$$eval('#w1mp [aria-checked="true"]', (b) => b.length), 0);
  await r.page.close();

  r = await open({ flag: true, door: () => ({ ok: false, code: 'not_available', message: 'x' }) });
  await waitFor(r.page, '#engine-content .eng-conn'); await r.page.waitForTimeout(400);
  assert.equal(await r.page.$('#w1mp'), null, 'a door that is not live draws nothing');
  await r.page.close();

  r = await open({ flag: true, door: () => ({ ok: false, code: 'failed', message: 'x' }) });
  assert.equal(await waitFor(r.page, '#w1mp-retry'), true);
  assert.equal(await text(r.page, '#w1mp .w1mp-state'), 'Could not load the models. Try again in a moment.');
  await r.page.close();
});

test('save failure keeps the old choice and says nothing was changed', { skip }, async () => {
  const { page } = await open({ flag: true, door: (b) => b.action === 'save' ? { ok: false, code: 'not_in_list', message: 'x' } : { ok: true, models: MODELS, current: { chat: 'm-small' }, default: 'm-small', costNote: 'Larger models cost more per message' } });
  await waitFor(page, '#w1mp .w1mp-opt');
  await page.click('#w1mp [data-model="m-big"]'); await page.click('#w1mp-save');
  for (let i = 0; i < 80 && (await text(page, '#w1mp-status').catch(() => '')) !== 'Could not save. Nothing was changed.'; i++) await page.waitForTimeout(25);
  assert.equal(await text(page, '#w1mp-status'), 'Could not save. Nothing was changed.');
  await page.close();
});

test('second step: its own switch; three lists start at "Same as my main model"; saving needs the door to take separate models', { skip }, async () => {
  let r = await open({ flag: true, flag2: false });
  await waitFor(r.page, '#w1mp .w1mp-opt'); assert.equal(await r.page.$('#w1mp2'), null, 'second switch off: no lists'); await r.page.close();

  r = await open({ flag: true, flag2: true });
  assert.equal(await waitFor(r.page, '#w1mp2 select'), true);
  assert.deepEqual(await r.page.$$eval('#w1mp2 label', (l) => l.map((x) => x.textContent)), ['Customer chats', 'Admin chat', 'Ads advisor']);
  assert.deepEqual(await r.page.$$eval('#w1mp2 select', (s) => s.map((x) => x.options[x.selectedIndex].textContent)), ['Same as my main model', 'Same as my main model', 'Same as my main model']);
  assert.equal(await r.page.$eval('#w1mp2-save', (b) => b.disabled), true, 'the door does not take separate models yet');
  assert.equal(await r.page.$$eval('#w1mp2 select', (s) => s.every((x) => x.disabled)), true);
  await r.page.close();

  r = await open({ flag: true, flag2: true, door: (b) => b.action === 'save' ? { ok: true } : { ok: true, models: MODELS, current: { chat: null }, default: 'm-small', costNote: 'x', purposes: ['customer', 'admin', 'ads'] } });
  assert.equal(await waitFor(r.page, '#w1mp2 select'), true);
  await r.page.selectOption('#w1mp2-ads', 'm-big');
  await r.page.click('#w1mp2-save');
  for (let i = 0; i < 80 && !r.calls.door.some((c) => c.action === 'save'); i++) await r.page.waitForTimeout(25);
  const s = r.calls.door.find((c) => c.action === 'save');
  assert.deepEqual(s.purposes, { customer: '', admin: '', ads: 'm-big' });
  await r.page.close();
});

for (const theme of ['light', 'dark']) for (const size of [{ width: 360, height: 800 }, { width: 1280, height: 800 }]) {
  test('layout ' + theme + ' ' + size.width + ': no sideways scroll, 44 px controls, X and Done reachable', { skip }, async () => {
    const { page } = await open({ flag: true, flag2: true, theme, size });
    assert.equal(await waitFor(page, '#w1mp2 select'), true);
    const g = await page.evaluate(() => {
      const c = document.getElementById('engine-content');
      const hs = [...document.querySelectorAll('#w1mp button, #w1mp2 select, #w1mp2 button, #engine-tab-content [data-w1-close], #engine-tab-content [data-w1-done]')].map((e) => e.getBoundingClientRect().height);
      const d = document.querySelector('#engine-tab-content [data-w1-done]').getBoundingClientRect();
      return { sw: c.scrollWidth, cw: c.clientWidth, hs, doneBottom: d.bottom, vh: innerHeight, dw: document.documentElement.scrollWidth, iw: innerWidth };
    });
    assert.ok(g.sw <= g.cw + 1 && g.dw <= g.iw + 1, 'no sideways scroll ' + JSON.stringify([g.sw, g.cw, g.dw, g.iw]));
    assert.ok(g.hs.length >= 8 && g.hs.every((h) => h >= 43.5), 'controls ' + JSON.stringify(g.hs));
    assert.ok(g.doneBottom <= g.vh + 0.5, 'Done is on screen');
    await page.close();
  });
}
