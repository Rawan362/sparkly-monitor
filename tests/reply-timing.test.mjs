// Run with:  node --test tests/reply-timing.test.mjs
// The reply timing test window (variants with shares), behind switch W1_AB (OFF). Test data only.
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

test('switch OFF, ASCII, no currency or market word, one address (the timing door), theme tokens, no table writes', () => {
  assert.match(html, /const W1_AB = \{ flag: false,/);
  const js = html.slice(html.indexOf('w1-reply-timing:js:start'), html.indexOf('w1-reply-timing:js:end'));
  const css = html.slice(html.indexOf('w1-reply-timing:css:start'), html.indexOf('w1-reply-timing:css:end'));
  for (const b of [js, css]) assert.equal([...b].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok(!/\b(IQD|USD|dollar|dinar|iraq|arabic|english)\b/i.test(js));
  assert.ok((js.match(/https?:\/\//g) || []).length === 1 && js.includes('/webhook/seller-reply-timing'));
  assert.ok(!/rest\/v1|SUPABASE/.test(js), 'no direct table access');
  assert.ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(css.replace(/var\([^)]*\)/g, '')), 'colours only through tokens');
  assert.ok(!/margin-left|margin-right|padding-left|padding-right|text-align: (left|right)/.test(css));
});

let server; let browser; let base; let on = false;
function makeServer() { return new Promise((resolve) => { const srv = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } let body = fs.readFileSync(file); if (f === '/index.html' && on) body = Buffer.from(body.toString('utf8').replace('const W1_AB = { flag: false', 'const W1_AB = { flag: true')); res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(body); }); srv.listen(0, '127.0.0.1', () => resolve(srv)); }); }
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });
async function open(flag, handler) {
  on = flag; const page = await browser.newPage({ viewport: { width: 900, height: 900 } }); const seen = { bodies: [] };
  await page.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h }); if (u.includes('/webhook/seller-reply-timing')) { const b = JSON.parse(route.request().postData()); seen.bodies.push(b); const a = handler ? handler(b) : { status: 503, json: { ok: false, error: 'not_available' } }; return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json) }); } return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(500);
  await page.evaluate(() => { getValidAuthToken = async function() { return 'test-token'; }; }); return { page, seen };
}
const V = (key, share, first = 30) => ({ key, label: key.toUpperCase(), firstWaitSeconds: first, windowSeconds: 600, fastWaitSeconds: 10, sharePercent: share });

test('OFF: no button, cannot open', { skip }, async () => {
  const { page } = await open(false); assert.equal(await page.evaluate(() => { w1AbOpen(); return !!document.getElementById('w1ab-overlay') || !!document.getElementById('w1ab-entry'); }), false); await page.close();
});

test('ON: button next to Reply delay; shares shown, last read-only and calculated live; save sends the shares; undo sends the previous', { skip }, async () => {
  let store = [V('a', 30), V('b', 20), V('c', 50)];
  const { page, seen } = await open(true, (b) => {
    if (b.action === 'get') return { json: { ok: true, columnsReady: true, enabled: true, variants: store, totalPercent: 100 } };
    const prev = store; store = b.variants; return { json: { ok: true, variants: store, previous: prev } };
  });
  assert.equal(await page.evaluate(() => { const b = document.getElementById('w1ab-entry'); return !!b && b.parentNode === document.getElementById('biz-reply-delay').parentNode; }), true);
  await page.evaluate(() => w1AbOpen()); await page.waitForTimeout(400);
  const shares = () => page.evaluate(() => [...document.querySelectorAll('.w1ab-var input[data-field="sharePercent"]')].map((i) => [i.value, i.readOnly]));
  assert.deepEqual(await shares(), [['30', false], ['20', false], ['50', true]]);
  assert.match(await page.textContent('#w1ab-total'), /100%/);
  const h = await page.evaluate(() => [...document.querySelectorAll('#w1ab-box button, #w1ab-box input')].filter((e) => e.offsetParent !== null).map((e) => Math.round(e.getBoundingClientRect().height))); assert.ok(h.every((x) => x >= 44), h.join(','));
  await page.fill('.w1ab-var[data-index="1"] input[data-field="sharePercent"]', '15');
  assert.deepEqual((await shares())[2], ['55', true]);
  await page.click('#w1ab-save'); await page.waitForTimeout(300);
  const set = seen.bodies.find((b) => b.action === 'set');
  assert.equal(set.token, 'test-token'); assert.deepEqual(set.variants.map((v) => v.sharePercent), [30, 15, 55]); assert.equal(set.variants.length, 3);
  assert.match(await page.textContent('#w1ab-note'), /Saved/);
  await page.click('#w1ab-undo'); await page.waitForTimeout(300);
  const undo = seen.bodies.filter((b) => b.action === 'set')[1]; assert.deepEqual(undo.variants.map((v) => v.sharePercent), [30, 20, 50]);
  await page.click('#w1ab-done'); assert.equal(await page.evaluate(() => document.getElementById('w1ab-overlay').classList.contains('open')), false);
  await page.close();
});

test('ON: bad shares block Save (0, 100 with two variants, over 100), one variant is 100, add and remove work, max 6', { skip }, async () => {
  const { page, seen } = await open(true, (b) => b.action === 'get' ? { json: { ok: true, columnsReady: true, enabled: false, variants: [V('a', 100)], totalPercent: 100 } } : { json: { ok: true, variants: b.variants, previous: [V('a', 100)] } });
  await page.evaluate(() => w1AbOpen()); await page.waitForTimeout(400);
  assert.match(await page.textContent('#w1ab-note'), /not switched on yet/);
  assert.equal(await page.evaluate(() => document.querySelectorAll('.w1ab-var').length), 1);
  assert.equal(await page.evaluate(() => document.querySelector('.w1ab-var input[data-field="sharePercent"]').value), '100');
  await page.click('#w1ab-add'); await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => document.getElementById('w1ab-save').disabled), true, 'first share empty blocks save');
  const first = '.w1ab-var[data-index="0"] input[data-field="sharePercent"]'; const lastSel = '.w1ab-var[data-index="1"] input[data-field="sharePercent"]';
  for (const bad of ['0', '100', 'abc']) { await page.fill(first, bad); assert.equal(await page.evaluate(() => document.getElementById('w1ab-save').disabled), true, bad); }
  await page.fill(first, '60'); assert.equal(await page.inputValue(lastSel), '40'); assert.equal(await page.evaluate(() => document.getElementById('w1ab-save').disabled), false);
  await page.fill('.w1ab-var[data-index="0"] input[data-field="firstWaitSeconds"]', '4000'); assert.equal(await page.evaluate(() => document.getElementById('w1ab-save').disabled), true, 'timing over 3600');
  await page.fill('.w1ab-var[data-index="0"] input[data-field="firstWaitSeconds"]', '30');
  for (let i = 0; i < 6; i++) await page.click('#w1ab-add').catch(() => {});
  assert.equal(await page.evaluate(() => document.querySelectorAll('.w1ab-var').length), 6); assert.equal(await page.evaluate(() => document.getElementById('w1ab-add').disabled), true);
  await page.evaluate(() => { W1_AB.variants.splice(1); w1AbDraw(); });
  assert.equal(await page.evaluate(() => document.querySelector('.w1ab-var input[data-field="sharePercent"]').value), '100');
  assert.equal(seen.bodies.filter((b) => b.action === 'set').length, 0, 'blocked saves send nothing');
  await page.close();
});

test('ON: door not live, not ready and a refused save give a plain note and change nothing', { skip }, async () => {
  for (const [h, re] of [[() => ({ status: 503, json: { ok: false, error: 'not_available' } }), /not available yet/], [() => ({ json: { ok: true, columnsReady: false, variants: [] } }), /not available yet/]]) {
    const { page } = await open(true, h); await page.evaluate(() => w1AbOpen()); await page.waitForTimeout(400);
    assert.match(await page.textContent('#w1ab-note'), re); assert.equal(await page.evaluate(() => document.getElementById('w1ab-save').disabled), true); await page.close();
  }
  const { page } = await open(true, (b) => b.action === 'get' ? { json: { ok: true, columnsReady: true, enabled: true, variants: [V('a', 100)] } } : { json: { ok: false, error: 'not_saved', message: 'x' } });
  await page.evaluate(() => w1AbOpen()); await page.waitForTimeout(400); await page.click('#w1ab-save'); await page.waitForTimeout(300);
  assert.match(await page.textContent('#w1ab-note'), /Could not save/); assert.equal(await page.evaluate(() => document.getElementById('w1ab-undo').style.display), 'none');
  on = false; await page.close();
});

test('ON: Results part shows counts per variant with the door words, "Not enough data yet" as given, dates up to 92 days, nothing customer-specific', { skip }, async () => {
  const ROWS = [{ key: 'a', label: 'A', setSharePercent: 60, actualSharePercent: 58.5, chats: 12, wroteBack: 9, orders: 2 }, { key: 'b', label: 'B', setSharePercent: 40, actualSharePercent: 41.5, chats: 8, wroteBack: 5, orders: null }];
  const { page, seen } = await open(true, (b) => b.action === 'get' ? { json: { ok: true, columnsReady: true, enabled: true, variants: [V('a', 60), V('b', 40)] } } : { json: { ok: true, from: b.from, to: b.to, truncated: true, totalChats: 20, enough: false, message: 'Not enough data yet', variants: ROWS } });
  await page.evaluate(() => w1AbOpen()); await page.waitForTimeout(400);
  const ths = await page.evaluate(() => [...document.querySelectorAll('#w1ab-res-table th')].map((t) => t.textContent)); assert.deepEqual(ths, ['', 'Set share (%)', 'Actual share (%)', 'Chats', 'Wrote back', 'Orders']);
  await page.fill('#w1ab-res-from', '2026-01-01'); await page.fill('#w1ab-res-to', '2026-06-01'); await page.click('#w1ab-res-go');
  assert.match(await page.textContent('#w1ab-res-note'), /at most 92 days/); assert.equal(seen.bodies.filter((b) => b.action === 'results').length, 0, 'bad range sends nothing');
  await page.fill('#w1ab-res-from', '2026-12-01'); await page.fill('#w1ab-res-to', '2026-12-07'); await page.click('#w1ab-res-go'); await page.waitForTimeout(300);
  assert.deepEqual(seen.bodies.filter((b) => b.action === 'results')[0], { token: 'test-token', action: 'results', from: '2026-12-01', to: '2026-12-07' });
  const rows = await page.evaluate(() => [...document.querySelectorAll('#w1ab-res-body tr')].map((tr) => [...tr.children].map((td) => td.textContent)));
  assert.deepEqual(rows, [['Variant A', '60', '58.5', '12', '9', '2'], ['Variant B', '40', '41.5', '8', '5', '-']]);
  const note = await page.textContent('#w1ab-res-note'); assert.match(note, /Not enough data yet/); assert.match(note, /Only part/); assert.match(note, /Chats counted: 20/);
  assert.ok((await page.evaluate(() => [...document.querySelectorAll('#w1ab-res-range input, #w1ab-res-go')].map((e) => Math.round(e.getBoundingClientRect().height)))).every((x) => x >= 44));
  await page.close();
  const p2 = await open(true, (b) => b.action === 'get' ? { json: { ok: true, columnsReady: true, enabled: true, variants: [V('a', 100)] } } : { status: 503, json: { ok: false, error: 'not_available' } });
  await p2.page.evaluate(() => w1AbOpen()); await p2.page.waitForTimeout(400); await p2.page.click('#w1ab-res-go'); await p2.page.waitForTimeout(300);
  assert.match(await p2.page.textContent('#w1ab-res-note'), /not available yet/); on = false; await p2.page.close();
});
