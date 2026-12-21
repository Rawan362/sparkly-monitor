// Run with:  node --test tests/rounding.test.mjs
// Settings: optional rounding of the second-currency amount (exact / up / down to a step), switch W1_RND (OFF). Saves and reads faked; test data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let chromium = null;
try { chromium = createRequire(import.meta.url)('playwright').chromium; } catch (e) { try { chromium = createRequire('/opt/node-tools/node_modules/')('playwright').chromium; } catch (e2) { chromium = null; } }
const skip = chromium ? false : 'Playwright is not installed';
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
test('switch OFF, ASCII, no currency, country or rate typed in, no fixed step, tokens only', () => {
  assert.match(html, /const W1_RND = \{ flag: false,/);
  const js = html.slice(html.indexOf('w1-rounding:js:start'), html.indexOf('w1-rounding:js:end'));
  assert.equal([...js].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok(!/\b(IQD|USD|EUR|GBP)\b|innerHTML|localStorage/.test(js));
  const css = js.slice(js.indexOf('w1-rounding:css:start'), js.indexOf('w1-rounding:css:end'));
  assert.ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(css.replace(/var\([^)]*\)/g, '')));
});
let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await new Promise((resolve) => { const s = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(fs.readFileSync(file)); }); s.listen(0, '127.0.0.1', () => resolve(s)); }); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });
async function open(flag, saved, failSave) {
  const page = await browser.newPage({ viewport: { width: 420, height: 900 } }); const posts = []; let reads = 0;
  await page.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const m = route.request().method(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (m === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (u.includes('/rest/v1/seller_sales_config') && m === 'GET' && u.includes('alt_currency_rounding')) { reads++; return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: JSON.stringify(saved) }); }
    if (u.includes('/rest/v1/seller_sales_config') && m === 'POST') { posts.push(JSON.parse(route.request().postData())); return route.fulfill({ status: failSave ? 500 : 201, headers: h, body: '' }); }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(600);
  await page.evaluate((f) => { SELLER_CHAT_ID = 'web_s1'; W1_RND.flag = f; w1BsTable = async function (t, c, v, direct) { const r = await direct(); if (!r.ok) throw new Error('save'); return r; }; w1SrFetch = function (u, i) { return fetch(u, i); }; }, flag);
  return { page, posts, reads: () => reads };
}
test('rounding helper: up and down to a step, exact when no step or mode', { skip }, async () => {
  const { page } = await open(false, []);
  assert.deepEqual(await page.evaluate(() => [w1RndRound(16225, 'up', 250), w1RndRound(16225, 'down', 1000), w1RndRound(16225, 'exact', 250), w1RndRound(16225, 'up', 0), w1RndRound(16250, 'up', 250)]), [16250, 16000, 16225, 16225, 16250]); await page.close();
});
test('OFF: no row and no read', { skip }, async () => { const { page, reads } = await open(false, []); await page.evaluate(() => w1RndLoad()); await page.waitForTimeout(300); assert.equal(await page.evaluate(() => !!document.getElementById('w1rnd-row')), false); assert.equal(reads(), 0); await page.close(); });
test('ON: default is exact with no step box; choosing up asks for the step first, then saves step and mode; example shows', { skip }, async () => {
  const { page, posts } = await open(true, [{}]);
  await page.evaluate(() => w1RndLoad()); await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => document.getElementById('w1rnd-mode').value), 'exact'); assert.equal(await page.evaluate(() => document.getElementById('w1rnd-step-wrap').style.display), 'none');
  await page.evaluate(() => { const s = document.getElementById('w1rnd-mode'); s.value = 'up'; s.dispatchEvent(new Event('change')); }); await page.waitForTimeout(200); assert.equal(posts.length, 0); assert.match(await page.textContent('#w1rnd-msg'), /Type the step first/);
  await page.evaluate(() => { const i = document.getElementById('w1rnd-step'); i.value = '250'; i.dispatchEvent(new Event('change')); }); await page.waitForTimeout(400);
  assert.deepEqual(posts.map((p) => Object.keys(p).sort()), [['alt_currency_rounding_step', 'chat_id'], ['alt_currency_rounding_mode', 'chat_id']]); assert.equal(posts[1].alt_currency_rounding_mode, 'up'); assert.equal(posts[0].alt_currency_rounding_step, 250);
  assert.match(await page.textContent('#w1rnd-example'), /becomes/); await page.close();
});
test('ON: saved choice shows; a bad step and a failed save say so plainly', { skip }, async () => {
  const a = await open(true, [{ alt_currency_rounding_mode: 'down', alt_currency_rounding_step: 1000 }]); await a.page.evaluate(() => w1RndLoad()); await a.page.waitForTimeout(400);
  assert.equal(await a.page.evaluate(() => document.getElementById('w1rnd-mode').value), 'down'); assert.equal(await a.page.evaluate(() => document.getElementById('w1rnd-step').value), '1000');
  await a.page.evaluate(() => { const i = document.getElementById('w1rnd-step'); i.value = 'abc'; i.dispatchEvent(new Event('change')); }); await a.page.waitForTimeout(200); assert.match(await a.page.textContent('#w1rnd-msg'), /above zero/); assert.equal(a.posts.length, 0); await a.page.close();
  const b = await open(true, [{}], true); await b.page.evaluate(() => w1RndLoad()); await b.page.waitForTimeout(400);
  await b.page.evaluate(() => { const s = document.getElementById('w1rnd-mode'); W1_RND.step = 250; s.value = 'down'; s.dispatchEvent(new Event('change')); }); await b.page.waitForTimeout(300); assert.match(await b.page.textContent('#w1rnd-msg'), /Nothing was changed/); await b.page.close();
});
