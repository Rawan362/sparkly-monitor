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

const QS = [
  { id: 'q_name', text: 'Zebra question: what is the shop name?', type: 'text', default: 'Default shop', required: true },
  { id: 'q_count', text: 'Parcels per day?', type: 'number', min: 1, max: 50, required: false },
  { id: 'q_notes', text: 'Anything else?', type: 'long_text', maxLength: 20 },
  { id: 'q_fast', text: 'Fast delivery?', type: 'yes_no', default: true },
  { id: 'q_mode', text: 'Pick a mode', type: 'choice', options: [{ value: 'a', label: 'Mode A' }, 'b'], required: true },
  { id: 'q_new', text: 'A type from the future', type: 'hologram' },
  { id: '', text: 'no id' }, { id: 'q_notext' }, { id: 'q_name', text: 'repeated id' }
];
async function openIt(flag, theme, size) {
  const { page, ctx, errors } = await openPage({ viewport: size || { width: 420, height: 900 } });
  await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme || 'light');
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
  await page.evaluate((f) => { W1_SQ.flag = f; window.__saved = []; }, flag);
  return { page, ctx, errors };
}
const OPEN = (extra) => `(() => w1SqOpen(Object.assign({ title: 'Zebra title', questions: ${JSON.stringify(QS)}, values: {}, onSave: async (a) => { window.__saved.push(a); return { ok: true }; } }, ${JSON.stringify(extra || {})})))()`;

test('the block is ASCII, has no company, country or currency word of its own, and keeps every colour and size in its tokens block', () => {
  const b = (k) => html.slice(html.indexOf('w1-shipping-questions:' + k + ':start'), html.indexOf('w1-shipping-questions:' + k + ':end'));
  const js = b('js'); const css = b('css'); const tokens = b('tokens');
  assert.ok(js.length > 3000 && css.length > 800 && tokens.length > 500);
  for (const [n, x] of Object.entries({ js, css, tokens, test: fs.readFileSync(fileURLToPath(import.meta.url), 'utf8') })) assert.equal([...x].filter((c) => c.charCodeAt(0) > 127).length, 0, n);
  assert.ok(!/waseet|iraq|dinar|iqd|baghdad|arab|currency|country/i.test(js + css), 'a market word is in the screen code');
  assert.ok(js.includes('const W1_SQ = { flag: false,'));
  assert.ok(!/sellerId|chat_id|SELLER_CHAT_ID|innerHTML/.test(js));
  assert.ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(css), 'colour outside tokens');
  assert.ok(!/[0-9]px/.test(css.replace(/@media \(min-width: 900px\)/, '')), 'size outside tokens');
  assert.ok(!/margin-left|margin-right|padding-left|padding-right|text-align: (left|right)|border-left|border-right|\bleft:|\bright:/.test(css), 'physical direction');
  assert.ok(Number((fs.readFileSync(path.join(root, 'sw.js'), 'utf8').match(/sparkly-shell-v(\d+)'/) || [])[1]) >= 354);
});

test('switch OFF: nothing opens and nothing is drawn', { skip }, async () => {
  const { page, ctx, errors } = await openIt(false);
  assert.equal(await page.evaluate(OPEN()), false);
  assert.equal(await page.evaluate(() => !!document.getElementById('w1sq-back')), false);
  assert.deepEqual(errors, []); await ctx.close();
});

test('the form is built only from the list: texts come from the data, defaults are filled, bad entries are dropped, an unknown type is plain text', { skip }, async () => {
  const { page, ctx, errors } = await openIt(true);
  assert.equal(await page.evaluate(OPEN()), true);
  assert.equal(await page.$$eval('.w1sq-field', (e) => e.map((x) => x.getAttribute('data-w1sq-field')).join(',')), 'q_name,q_count,q_notes,q_fast,q_mode,q_new');
  assert.equal(await page.textContent('#w1sq-title'), 'Zebra title');
  assert.match(await page.textContent('[data-w1sq-field="q_name"] label'), /^Zebra question/);
  assert.equal(await page.inputValue('#w1sq-q-0'), 'Default shop');
  assert.equal(await page.getAttribute('[data-w1sq-field="q_fast"] [data-w1sq-value="yes"]', 'aria-pressed'), 'true');
  assert.equal(await page.getAttribute('#w1sq-q-5', 'type'), 'text');
  assert.equal(await page.getAttribute('#w1sq-q-1', 'type'), 'number');
  assert.deepEqual(errors, []); await ctx.close();
});

test('checks: required, number range, length, choice; messages show under the field and nothing is saved until all pass', { skip }, async () => {
  const { page, ctx } = await openIt(true);
  await page.evaluate(OPEN());
  await page.fill('#w1sq-q-0', ''); await page.fill('#w1sq-q-1', '99'); await page.fill('#w1sq-q-2', 'x'.repeat(25));
  await page.evaluate(() => { document.getElementById('w1sq-q-2').removeAttribute('maxlength'); });
  await page.fill('#w1sq-q-2', 'x'.repeat(25));
  await page.click('#w1sq-save');
  const errs = await page.$$eval('.w1sq-err', (e) => e.map((x) => x.textContent));
  assert.deepEqual(errs, ['This answer is needed.', 'The number is too big.', 'This answer is too long.', '', 'This answer is needed.', '']);
  assert.equal(await page.evaluate(() => window.__saved.length), 0);
  await ctx.close();
});

test('a valid form saves typed answers (numbers as numbers, yes and no as true and false) and shows Saved', { skip }, async () => {
  const { page, ctx } = await openIt(true);
  await page.evaluate(OPEN());
  await page.fill('#w1sq-q-0', 'My shop'); await page.fill('#w1sq-q-1', '7'); await page.click('[data-w1sq-field="q_fast"] [data-w1sq-value="no"]'); await page.click('[data-w1sq-field="q_mode"] [data-w1sq-value="b"]');
  await page.click('#w1sq-save');
  await page.waitForFunction(() => document.getElementById('w1sq-msg').textContent === 'Saved.');
  assert.deepEqual(await page.evaluate(() => window.__saved), [{ q_name: 'My shop', q_count: 7, q_notes: null, q_fast: false, q_mode: 'b', q_new: null }]);
  await ctx.close();
});

test('a refused save shows the message from the backend; a thrown save shows a plain line; Save works again', { skip }, async () => {
  const { page, ctx } = await openIt(true);
  await page.evaluate(OPEN({}).replace('return { ok: true }', "return { ok: false, message: 'Backend says no.' }"));
  await page.fill('#w1sq-q-0', 'A'); await page.click('[data-w1sq-field="q_mode"] [data-w1sq-value="a"]'); await page.click('#w1sq-save');
  await page.waitForFunction(() => document.getElementById('w1sq-msg').textContent === 'Backend says no.');
  assert.equal(await page.isDisabled('#w1sq-save'), false);
  await page.evaluate(() => { W1_SQ.ctx.onSave = async () => { throw new Error('x'); }; });
  await page.click('#w1sq-save');
  await page.waitForFunction(() => /could not be saved/.test(document.getElementById('w1sq-msg').textContent));
  await ctx.close();
});

test('editing later: opened again with the saved answers, the form shows them', { skip }, async () => {
  const { page, ctx } = await openIt(true);
  await page.evaluate(OPEN({ values: { q_name: 'Saved shop', q_count: 3, q_fast: false, q_mode: 'a' } }));
  assert.equal(await page.inputValue('#w1sq-q-0'), 'Saved shop'); assert.equal(await page.inputValue('#w1sq-q-1'), '3');
  assert.equal(await page.getAttribute('[data-w1sq-field="q_fast"] [data-w1sq-value="no"]', 'aria-pressed'), 'true');
  assert.equal(await page.getAttribute('[data-w1sq-field="q_mode"] [data-w1sq-value="a"]', 'aria-pressed'), 'true');
  await page.click('#w1sq-x'); assert.equal(await page.evaluate(() => document.getElementById('w1sq-back').classList.contains('open')), false);
  await ctx.close();
});

test('an empty list shows a plain line and no Save button', { skip }, async () => {
  const { page, ctx } = await openIt(true);
  await page.evaluate(OPEN({ questions: [] }));
  assert.match(await page.textContent('#w1sq-form'), /no questions/);
  assert.equal(await page.isVisible('#w1sq-save'), false); await ctx.close();
});

test('layout: 44 px or more targets, no sideways scroll, at 360 and 1280, light and dark; and right-to-left flips', { skip }, async () => {
  for (const theme of ['light', 'dark']) for (const w of [360, 1280]) {
    const { page, ctx } = await openIt(true, theme, { width: w, height: 900 });
    await page.evaluate(OPEN());
    const r = await page.evaluate(() => ({ small: [...document.querySelectorAll('#w1sq-sheet button, #w1sq-sheet input')].filter((e) => e.getBoundingClientRect().height < 44 && e.getBoundingClientRect().height > 0).length, sx: document.documentElement.scrollWidth - document.documentElement.clientWidth, w: document.getElementById('w1sq-sheet').getBoundingClientRect().width, vw: document.documentElement.clientWidth }));
    assert.equal(r.small, 0, theme + w); assert.ok(r.sx <= 1); assert.ok(r.w <= r.vw + 1);
    if (w === 360 && theme === 'light') {
      await page.evaluate(() => { document.documentElement.dir = 'rtl'; });
      const f = await page.evaluate(() => { return getComputedStyle(document.getElementById('w1sq-sheet')).direction; });
      assert.equal(f, 'rtl');
      assert.ok(await page.evaluate(() => { const x = document.getElementById('w1sq-x').getBoundingClientRect(); const t = document.getElementById('w1sq-title').getBoundingClientRect(); return x.left < t.left; }), 'the close button moves to the start side');
    }
    await ctx.close();
  }
});
