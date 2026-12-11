// Run with:  node --test tests/shipping-window.test.mjs
// The Shipping window: its own screen in Settings (row "Shipping"), with the location line, the connected shipping companies and "Connect a new shipping company"
// (the list for the country, then "My carrier isn't here"). Doors are faked. Counts only, no real data. Light and dark contrast, phone and wide layouts.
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


async function openPage(opts) {
  const ctx = await browser.newContext(Object.assign({ viewport: { width: 1280, height: 800 } }, opts || {}));
  const page = await ctx.newPage();
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' });
  });
  const errors = []; page.on('pageerror', (e) => errors.push(String(e.message)));
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(700);
  return { page, ctx, errors };
}


const CARRIERS = [{ id: 'c1', name: 'Zebra Express', hint: 'Hint one' }, { id: 'c2', name: 'Quokka Post' }, { id: 'bad' }, { name: 'no id' }];
async function openIt(flag, theme, size) {
  const { page, ctx, errors } = await openPage({ viewport: size || { width: 420, height: 900 } });
  await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme || 'light');
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
  await page.evaluate((f) => { W1_SO.flag = f; window.__calls = []; window.__fail = {}; }, flag);
  return { page, ctx, errors };
}
// The page-side doors are fakes: they record every call (names and bodies) so the tests can see what would be sent.
const START = (extra) => `(() => {
  const L = (n, a) => window.__calls.push([n, JSON.parse(JSON.stringify(a))]);
  return w1SoOpen(Object.assign({ title: 'Zebra screen',
    carriers: async () => { L('carriers', []); if (window.__fail.carriers) return window.__fail.carriers; return { ok: true, carriers: window.__list || ${JSON.stringify(CARRIERS)} }; },
    prepare: async (id) => { L('prepare', [id]); if (window.__fail.prepare) { const f = window.__fail.prepare; window.__fail.prepare = null; return f; }
      if (id === 'c2') return { ok: true, mode: 'new', questions: [{ id: 'n1', text: 'First new question', type: 'text', required: true }, { id: 'n2', text: 'Second new question', type: 'number', min: 1 }, { id: 'n3', text: 'Your own token', type: 'secret', required: true }] };
      return { ok: true, mode: 'known', rows: [{ id: 'r1', label: 'Row label one', value: 'Value one' }, { id: 'r2', label: 'Row label two', value: 'Value two' }], questions: [{ id: 's1', text: 'Your own login', type: 'secret', required: true }] }; },
    chat: async (id, text, hist) => { L('chat', [id, text, hist]); if (window.__fail.chat) return window.__fail.chat; return { ok: true, reply: 'Reply to ' + text, rows: [{ id: 'r1', label: 'Row label one', value: 'Changed value' }, { id: 'r2', label: 'Row label two', value: 'Value two' }] }; },
    confirm: async (id, body) => { L('confirm', [id, body]); if (window.__fail.confirm) return window.__fail.confirm; return { ok: true, message: 'All saved.' }; }
  }, ${extra || '{}'})); })()`;
const calls = (page) => page.evaluate(() => window.__calls);

test('the block is ASCII, has no company, country, currency or price word, never logs or stores, and keeps every colour and size in its tokens block', () => {
  const b = (k) => html.slice(html.indexOf('w1-shipping-onboard:' + k + ':start'), html.indexOf('w1-shipping-onboard:' + k + ':end'));
  const js = b('js'); const css = b('css'); const tokens = b('tokens');
  assert.ok(js.length > 6000 && css.length > 1500 && tokens.length > 500);
  for (const [n, x] of Object.entries({ js, css, tokens, test: fs.readFileSync(fileURLToPath(import.meta.url), 'utf8') })) assert.equal([...x].filter((c) => c.charCodeAt(0) > 127).length, 0, n);
  assert.ok(!/waseet|iraq|dinar|iqd|baghdad|arab|currency|country|price|\$/i.test(js.replace(/\$\{|\$\(/g, '') + css), 'a market word is in the screen code');
  assert.ok(js.includes('const W1_SO = { flag: false,'));
  assert.ok(!/sellerId|chat_id|SELLER_CHAT_ID|innerHTML|console\.|localStorage|sessionStorage|debugLog|logError/.test(js), 'logging or storing');
  assert.ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(css), 'colour outside tokens');
  assert.ok(!/[0-9]px/.test(css.replace(/@media \(min-width: 900px\)/, '')), 'size outside tokens');
  assert.ok(!/margin-left|margin-right|padding-left|padding-right|text-align: (left|right)|border-left|border-right|\bleft:|\bright:/.test(css), 'physical direction');
});

test('switch OFF: nothing opens, nothing is drawn, no door is called', { skip }, async () => {
  const { page, ctx, errors } = await openIt(false);
  assert.equal(await page.evaluate(START()), false);
  assert.equal(await page.evaluate(() => !!document.getElementById('w1so-back')), false);
  assert.deepEqual(await calls(page), []); assert.deepEqual(errors, []); await ctx.close();
});

test('the list is rendered from data only; the seller chooses, nothing can be added; empty, loading and error states', { skip }, async () => {
  const { page, ctx, errors } = await openIt(true);
  await page.evaluate(START()); await page.waitForSelector('[data-w1so-carrier]');
  assert.deepEqual(await page.$$eval('[data-w1so-carrier]', (e) => e.map((x) => x.getAttribute('data-w1so-carrier') + ':' + x.querySelector('.name').textContent)), ['c1:Zebra Express', 'c2:Quokka Post']);
  assert.equal(await page.$$eval('#w1so-body input, #w1so-body textarea', (e) => e.length), 0, 'no way to add a company');
  assert.equal(await page.textContent('#w1so-title'), 'Zebra screen');
  await page.evaluate(() => { window.__list = []; w1SoList(); });
  await page.waitForFunction(() => /no shipping companies/.test(document.getElementById('w1so-wrap').textContent));
  await page.evaluate(() => { window.__fail.carriers = { ok: false, error: 'not_available' }; w1SoList(); });
  await page.waitForFunction(() => /not available yet/.test(document.getElementById('w1so-wrap').textContent));
  await page.evaluate(() => { window.__fail.carriers = { ok: false, message: 'Door says: try later.' }; w1SoList(); });
  await page.waitForFunction(() => /Door says/.test(document.getElementById('w1so-wrap').textContent));
  await page.evaluate(() => { window.__fail.carriers = null; window.__list = null; }); await page.click('#w1so-retry'); await page.waitForSelector('[data-w1so-carrier]');
  assert.deepEqual(errors, []); await ctx.close();
});

test('a known company: the Confirm window shows the default answers, the seller changes things in the chat, then taps Confirm; the secret never goes to the chat, the list or the log', { skip }, async () => {
  const { page, ctx } = await openIt(true);
  await page.evaluate(START()); await page.click('[data-w1so-carrier="c1"]'); await page.waitForSelector('#w1so-rows');
  assert.deepEqual(await page.$$eval('.w1so-row', (e) => e.map((x) => x.querySelector('.k').textContent + '=' + x.querySelector('.v').textContent)), ['Row label one=Value one', 'Row label two=Value two']);
  assert.equal(await page.getAttribute('#w1sq-q-0', 'type'), 'password');
  assert.equal(await page.getAttribute('#w1sq-q-0', 'autocomplete'), 'off');
  await page.fill('#w1sq-q-0', 'SECRET-123');
  await page.fill('#w1so-chat-input', 'please change row one'); await page.click('#w1so-chat-send');
  await page.waitForFunction(() => document.querySelectorAll('.w1so-msg').length === 2);
  assert.deepEqual(await page.$$eval('.w1so-msg', (e) => e.map((x) => x.className.replace('w1so-msg ', '') + ':' + x.textContent)), ['me:please change row one', 'them:Reply to please change row one']);
  assert.match(await page.textContent('[data-w1so-row="r1"] .v'), /Changed value/);
  await page.fill('#w1so-chat-input', 'second message'); await page.click('#w1so-chat-send'); await page.waitForFunction(() => document.querySelectorAll('.w1so-msg').length === 4);
  const c = await calls(page);
  assert.deepEqual(c.filter((x) => x[0] === 'chat').map((x) => x[1][2].map((h) => h.role)), [[], ['seller', 'assistant']]);
  await page.click('#w1so-confirm'); await page.waitForSelector('#w1so-done');
  const conf = (await calls(page)).filter((x) => x[0] === 'confirm');
  assert.deepEqual(conf, [['confirm', ['c1', { answers: { r1: 'Changed value', r2: 'Value two' }, secrets: { s1: 'SECRET-123' } }]]]);
  assert.ok(!JSON.stringify(c.filter((x) => x[0] === 'chat')).includes('SECRET'), 'the secret never reaches the chat');
  assert.ok(!(await page.evaluate(() => document.getElementById('w1so-back').textContent)).includes('SECRET'), 'the secret is not shown');
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('#w1so-back input[type="password"]')].every((i) => i.value === '')), true);
  assert.match(await page.textContent('#w1so-wrap'), /All saved\./);
  await ctx.close();
});

test('Confirm needs the seller\'s own details; a refused confirm shows the backend message and still empties the hidden box; chat errors show a plain line', { skip }, async () => {
  const { page, ctx } = await openIt(true);
  await page.evaluate(START()); await page.click('[data-w1so-carrier="c1"]'); await page.waitForSelector('#w1so-rows');
  await page.click('#w1so-confirm'); assert.match(await page.textContent('#w1so-secrets'), /This answer is needed\./);
  assert.equal((await calls(page)).filter((x) => x[0] === 'confirm').length, 0);
  await page.fill('#w1sq-q-0', 'SECRET-9'); await page.evaluate(() => { window.__fail.confirm = { ok: false, message: 'Backend refused.' }; });
  await page.click('#w1so-confirm'); await page.waitForFunction(() => /Backend refused\./.test(document.getElementById('w1so-msg').textContent));
  assert.equal(await page.inputValue('#w1sq-q-0'), ''); assert.equal(await page.isDisabled('#w1so-confirm'), false);
  await page.evaluate(() => { window.__fail.chat = { ok: false }; }); await page.fill('#w1so-chat-input', 'hello'); await page.click('#w1so-chat-send');
  await page.waitForFunction(() => /could not be sent/.test(document.getElementById('w1so-msg').textContent)); await ctx.close();
});

test('a company without a chat door shows no chat; a failed prepare shows an error and Try again works', { skip }, async () => {
  const { page, ctx } = await openIt(true);
  await page.evaluate(START("{ chat: null }")); await page.evaluate(() => { window.__fail.prepare = { ok: false, message: 'Not now.' }; });
  await page.click('[data-w1so-carrier="c1"]'); await page.waitForFunction(() => /Not now\./.test(document.getElementById('w1so-wrap').textContent));
  await page.click('#w1so-retry'); await page.waitForSelector('#w1so-rows');
  assert.equal(await page.$$eval('#w1so-chat-input', (e) => e.length), 0); await ctx.close();
});

test('a brand-new company: the questions come one by one, with progress, Back, required checks; the secret goes only in the secrets part', { skip }, async () => {
  const { page, ctx } = await openIt(true);
  await page.evaluate(START()); await page.click('[data-w1so-carrier="c2"]'); await page.waitForSelector('#w1so-q');
  assert.equal(await page.textContent('.w1so-progress'), '1 / 3'); assert.match(await page.textContent('#w1so-q'), /First new question/);
  assert.equal(await page.$$eval('#w1so-q .w1sq-field', (e) => e.length), 1);
  await page.click('#w1so-next'); assert.match(await page.textContent('#w1so-q'), /This answer is needed\./); assert.equal(await page.textContent('.w1so-progress'), '1 / 3');
  await page.fill('#w1sq-q-0', 'Answer one'); await page.click('#w1so-next');
  assert.equal(await page.textContent('.w1so-progress'), '2 / 3'); await page.fill('#w1sq-q-0', '4'); await page.click('#w1so-next');
  assert.equal(await page.textContent('#w1so-next'), 'Confirm'); assert.equal(await page.getAttribute('#w1sq-q-0', 'type'), 'password');
  await page.click('#w1so-back-btn'); assert.equal(await page.textContent('.w1so-progress'), '2 / 3'); assert.equal(await page.inputValue('#w1sq-q-0'), '4');
  await page.click('#w1so-next'); await page.fill('#w1sq-q-0', 'TOKEN-77'); await page.click('#w1so-next'); await page.waitForSelector('#w1so-done');
  assert.deepEqual((await calls(page)).filter((x) => x[0] === 'confirm'), [['confirm', ['c2', { answers: { n1: 'Answer one', n2: 4 }, secrets: { n3: 'TOKEN-77' } }]]]);
  assert.ok(!(await page.evaluate(() => document.getElementById('w1so-back').textContent)).includes('TOKEN')); await ctx.close();
});

test('layout: 44 px or more targets, no sideways scroll, at 360 and 1280, light and dark; right-to-left flips', { skip }, async () => {
  for (const theme of ['light', 'dark']) for (const w of [360, 1280]) {
    const { page, ctx } = await openIt(true, theme, { width: w, height: 900 });
    await page.evaluate(START()); await page.click('[data-w1so-carrier="c1"]'); await page.waitForSelector('#w1so-chat-input');
    const r = await page.evaluate(() => ({ small: [...document.querySelectorAll('#w1so-back button, #w1so-back input')].filter((e) => { const h = e.getBoundingClientRect().height; return h > 0 && h < 44; }).length, sx: document.documentElement.scrollWidth - document.documentElement.clientWidth, over: [...document.querySelectorAll('#w1so-back *')].filter((e) => e.getBoundingClientRect().right > document.documentElement.clientWidth + 1).length, bg: getComputedStyle(document.getElementById('w1so-back')).backgroundColor }));
    assert.equal(r.small, 0, theme + w); assert.ok(r.sx <= 1); assert.equal(r.over, 0, 'overflow');
    assert.equal(r.bg, theme === 'dark' ? 'rgb(15, 17, 21)' : 'rgb(238, 245, 255)');
    if (w === 360 && theme === 'light') {
      await page.evaluate(() => { document.documentElement.dir = 'rtl'; });
      assert.ok(await page.evaluate(() => document.getElementById('w1so-x').getBoundingClientRect().left < document.getElementById('w1so-back-btn').getBoundingClientRect().left), 'header flips');
    }
    await ctx.close();
  }
});
