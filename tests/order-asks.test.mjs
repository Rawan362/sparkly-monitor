// Run with:  node --test tests/order-asks.test.mjs
// The "What the AI asks customers" window, behind switch W1_OA (OFF). The door is faked; test data only.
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

test('switch OFF, ASCII, one address, no table access, no seller, product, market or fixed ask named, theme tokens', () => {
  assert.match(html, /const W1_OA = \{ flag: false,/);
  const js = html.slice(html.indexOf('w1-order-asks:js:start'), html.indexOf('w1-order-asks:js:end'));
  const css = js.slice(js.indexOf('w1-order-asks:css:start'), js.indexOf('w1-order-asks:css:end'));
  assert.equal([...js].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok((js.match(/https?:\/\//g) || []).length === 1 && js.includes('/webhook/seller-order-asks'));
  assert.ok(!/innerHTML|rest\/v1|SUPABASE|localStorage/.test(js));
  assert.ok(!/customer name|phone|address|car model|iraq|usa|china|IQD|USD/i.test(js.replace(/Needed for the invoice|Needed by the carrier/g, '')), 'no fixed ask or market');
  assert.ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(css.replace(/var\([^)]*\)/g, '')), 'colours only through tokens');
  assert.ok(!/margin-left|margin-right|padding-left|padding-right|text-align: (left|right)/.test(css));
});

let server; let browser; let base; let on = false;
function makeServer() { return new Promise((resolve) => { const srv = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } let body = fs.readFileSync(file); if (f === '/index.html' && on) body = Buffer.from(body.toString('utf8').replace('const W1_OA = { flag: false', 'const W1_OA = { flag: true')); res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(body); }); srv.listen(0, '127.0.0.1', () => resolve(srv)); }); }
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });
async function open(flag, handler) {
  on = flag; const page = await browser.newPage({ viewport: { width: 900, height: 900 } }); const seen = { bodies: [] };
  await page.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (u.includes('/webhook/seller-order-asks')) { const b = JSON.parse(route.request().postData()); seen.bodies.push(b); const a = handler ? handler(b) : { status: 503, json: { ok: false, error: 'not_ready' } }; return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json) }); }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(500);
  await page.evaluate(() => { getValidAuthToken = async function() { return 'test-token'; }; }); return { page, seen };
}
function makeDoor() {
  let lines = [{ id: 'p1', text: 'Test ask one', on: true, source: 'default', neededBy: 'invoice', reason: 'The invoice needs this.' }, { id: 'p2', text: 'Test ask two', on: true, source: 'default', neededBy: null }, { id: 'x:test extra', text: 'Test extra', on: true, source: 'seller', neededBy: null }];
  return (b) => {
    if (b.action === 'list') return { json: { ok: true, source: 'default', lines } };
    if (b.action === 'add') { lines = lines.concat([{ id: 'x:' + b.text, text: b.text, on: true, source: 'seller', neededBy: null }]); return { json: { ok: true, lines, undoId: 'u-add' } }; }
    if (b.action === 'set') { const l = lines.find((x) => x.id === b.id); if (l.neededBy && b.on === false && !b.confirm) return { json: { ok: false, error: 'needs_confirmation', message: 'The invoice needs this. Turn it off anyway?', choices: [{ id: 'turn_off_anyway' }, { id: 'keep' }] } }; lines = lines.map((x) => x.id === b.id ? { ...x, on: b.on } : x); return { json: { ok: true, lines, undoId: 'u-set' } }; }
    if (b.action === 'remove') { lines = lines.filter((x) => x.id !== b.id); return { json: { ok: true, lines, undoId: 'u-rem' } }; }
    if (b.action === 'undo') { return { json: { ok: true, lines } }; }
  };
}

test('OFF: no button, cannot open, no call', { skip }, async () => {
  const { page, seen } = await open(false); assert.equal(await page.evaluate(() => { w1OaOpen(); return !!document.getElementById('w1oa-overlay') || !!document.getElementById('w1oa-entry'); }), false); assert.equal(seen.bodies.length, 0); await page.close();
});

test('ON: the lines show with where they came from and what needs them; add, turn off, remove and undo send exactly the door fields', { skip }, async () => {
  const { page, seen } = await open(true, makeDoor());
  assert.equal(await page.evaluate(() => !!document.getElementById('w1oa-entry')), true);
  await page.evaluate(() => w1OaOpen()); await page.waitForTimeout(500);
  assert.deepEqual(seen.bodies[0], { token: 'test-token', action: 'list' });
  const items = () => page.evaluate(() => [...document.querySelectorAll('.w1oa-item')].map((i) => i.textContent));
  let it = await items(); assert.equal(it.length, 3); assert.match(it[0], /Test ask one/); assert.match(it[0], /Default/); assert.match(it[0], /Needed for the invoice/); assert.match(it[0], /The invoice needs this\./); assert.match(it[2], /Yours/);
  assert.equal(await page.evaluate(() => document.querySelectorAll('[data-w1oa="remove"]').length), 1, 'only her own lines can be removed');
  await page.fill('#w1oa-new', 'Test new line'); await page.click('#w1oa-add'); await page.waitForTimeout(300);
  assert.deepEqual(seen.bodies.find((b) => b.action === 'add'), { token: 'test-token', action: 'add', text: 'Test new line' }); assert.equal((await items()).length, 4);
  await page.evaluate(() => document.querySelector('[data-line="p2"] [data-w1oa="toggle"]').click()); await page.waitForTimeout(300);
  assert.deepEqual(seen.bodies.filter((b) => b.action === 'set')[0], { token: 'test-token', action: 'set', id: 'p2', on: false }); assert.equal(await page.evaluate(() => document.querySelector('[data-line="p2"] .w1oa-text').classList.contains('off')), true);
  await page.evaluate(() => document.querySelector('[data-line="x:test extra"] [data-w1oa="remove"]').click()); await page.waitForTimeout(300);
  assert.deepEqual(seen.bodies.find((b) => b.action === 'remove'), { token: 'test-token', action: 'remove', id: 'x:test extra' }); assert.equal((await items()).length, 3);
  await page.click('#w1oa-undo'); await page.waitForTimeout(300); assert.deepEqual(seen.bodies.find((b) => b.action === 'undo'), { token: 'test-token', action: 'undo', undoId: 'u-rem' });
  await page.close();
});

test('ON: turning off something the invoice needs shows the door warning with two buttons; Keep changes nothing; Turn it off anyway sends confirm', { skip }, async () => {
  const { page, seen } = await open(true, makeDoor());
  await page.evaluate(() => w1OaOpen()); await page.waitForTimeout(500);
  await page.evaluate(() => document.querySelector('[data-line="p1"] [data-w1oa="toggle"]').click()); await page.waitForTimeout(300);
  assert.match(await page.evaluate(() => document.querySelector('.w1oa-confirm').textContent), /Turn it off anyway\?/);
  await page.evaluate(() => document.querySelector('[data-w1oa="keep"]').click()); assert.equal(await page.evaluate(() => !!document.querySelector('.w1oa-confirm')), false); assert.equal(seen.bodies.filter((b) => b.action === 'set').length, 1);
  await page.evaluate(() => document.querySelector('[data-line="p1"] [data-w1oa="toggle"]').click()); await page.waitForTimeout(300);
  await page.evaluate(() => document.querySelector('[data-w1oa="anyway"]').click()); await page.waitForTimeout(400);
  assert.deepEqual(seen.bodies.filter((b) => b.action === 'set').pop(), { token: 'test-token', action: 'set', id: 'p1', on: false, confirm: true });
  assert.equal(await page.evaluate(() => document.querySelector('[data-line="p1"] .w1oa-text').classList.contains('off')), true); await page.close();
});

test('ON: door off or a refusal shows a plain sentence; Done and the X close', { skip }, async () => {
  const a = await open(true); await a.page.evaluate(() => w1OaOpen()); await a.page.waitForTimeout(500);
  assert.match(await a.page.textContent('#w1oa-note'), /not available yet/); await a.page.click('#w1oa-done'); assert.equal(await a.page.evaluate(() => document.getElementById('w1oa-overlay').classList.contains('open')), false); await a.page.close();
  const b = await open(true, (x) => x.action === 'list' ? makeDoor()(x) : { json: { ok: false, error: 'too_many', message: 'You already have 20 lines. Remove one first.' } });
  await b.page.evaluate(() => w1OaOpen()); await b.page.waitForTimeout(500); await b.page.fill('#w1oa-new', 'Test more'); await b.page.click('#w1oa-add'); await b.page.waitForTimeout(300);
  assert.match(await b.page.textContent('#w1oa-note'), /already have 20 lines/); await b.page.click('#w1oa-close'); assert.equal(await b.page.evaluate(() => document.getElementById('w1oa-overlay').classList.contains('open')), false); await b.page.close();
});
