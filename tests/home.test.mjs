// Run with:  node --test tests/home.test.mjs
// The web Home (Today), behind switch W1_HOME (OFF). Existing doors only; test data only.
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

test('switch OFF, ASCII, no new door, tokens only', () => {
  assert.match(html, /const W1_HOME = \{ flag: false,/);
  const js = html.slice(html.indexOf('w1-home:js:start'), html.indexOf('w1-home:js:end'));
  const css = html.slice(html.indexOf('w1-home:css:start'), html.indexOf('w1-home:css:end'));
  for (const b of [js, css]) assert.equal([...b].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok(!/https?:\/\//.test(js), 'no web address of its own: only the existing readers');
  assert.ok(!/Nora|Ahmad/.test(js));
  assert.ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(css));
  assert.ok(!/margin-left|margin-right|padding-left|padding-right|text-align: (left|right)/.test(css));
});

let server; let browser; let base; let flags = { home: false, menu: false };
function makeServer() { return new Promise((resolve) => { const srv = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } let body = fs.readFileSync(file); if (f === '/index.html') { let t = body.toString('utf8'); if (flags.home) t = t.replace('const W1_HOME = { flag: false', 'const W1_HOME = { flag: true'); if (flags.menu) t = t.replace('const W1_MENU = { flag: false', 'const W1_MENU = { flag: true'); body = Buffer.from(t); } res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(body); }); srv.listen(0, '127.0.0.1', () => resolve(srv)); }); }
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

async function open(f) {
  flags = f;
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h }); return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(600);
  await page.evaluate(() => { const l = document.getElementById('landing'); if (l) l.remove(); document.getElementById('app').style.display = 'flex'; });
  return page;
}

test('OFF: no Home row, no Home screen', { skip }, async () => {
  const page = await open({ home: false, menu: true });
  const r = await page.evaluate(() => ({ rows: [...document.querySelectorAll('#w1-menu .w1m-row')].map((x) => x.dataset.id), open: (function () { openW1Home(); return getComputedStyle(document.getElementById('w1-home-tab-content')).display; })() }));
  assert.ok(!r.rows.includes('home')); assert.equal(r.open, 'none'); await page.close();
});

test('ON: Home is the first menu row; needs-you shows questions oldest first then chats, 5 at most; orders listed', { skip }, async () => {
  const page = await open({ home: true, menu: true });
  const r = await page.evaluate(async () => {
    w1MeGet = async function() { return { hasSeller: true, businessNameShort: 'Test Shop' }; };
    const qs = []; for (let i = 0; i < 4; i++) qs.push({ id: 'q' + i, question: 'Test question ' + i, department: 'sales', created_at: '2026-12-0' + (4 - i) + 'T10:00:00Z' });
    w3InboxRead = async function() { return { ok: true, questions: qs }; };
    w3ChatsRead = async function() { return { ok: true, conversations: [{ phone_number: '+10000000001', role: 'user', message: 'Test hello', timestamp: '2026-12-05T10:00:00Z' }, { phone_number: '+10000000002', role: 'user', message: 'Test second', timestamp: '2026-12-06T10:00:00Z' }, { phone_number: '+10000000003', role: 'assistant', message: 'Test reply', timestamp: '2026-12-06T11:00:00Z' }], clientStatus: [{ phone_number: '+10000000001', ai_active: false }, { phone_number: '+10000000002', ai_active: false }, { phone_number: '+10000000003', ai_active: false }], customers: [{ phone: '+10000000001', name: 'Test Customer' }] }; };
    w1SrSb = async function() { return [{ id: 'o1', phone: '+10000000009', order_total: 1500, order_status: 'PENDING' }]; };
    const first = document.querySelector('#w1-menu .w1m-row').dataset.id;
    document.querySelector('#w1-menu .w1m-row[data-id="home"]').click();
    await new Promise((r) => setTimeout(r, 400));
    const titles = [...document.querySelectorAll('#w1h-needs .w1h-row-title')].map((x) => x.textContent);
    return { first, greet: document.getElementById('w1h-greeting').textContent, titles, orders: [...document.querySelectorAll('#w1h-orders .w1h-row-title')].map((x) => x.textContent), display: getComputedStyle(document.getElementById('w1-home-tab-content')).display, rowH: Math.min(...[...document.querySelectorAll('.w1h-row')].map((x) => x.getBoundingClientRect().height)) };
  });
  assert.equal(r.first, 'home'); assert.match(r.greet, /^Good (morning|afternoon|evening), Test Shop$/); assert.equal(r.display, 'flex');
  assert.equal(r.titles.length, 5); assert.deepEqual(r.titles.slice(0, 4), ['Test question 3', 'Test question 2', 'Test question 1', 'Test question 0']); assert.equal(r.titles[4], 'Test Customer');
  assert.deepEqual(r.orders, ['+10000000009']); assert.ok(r.rowH >= 44);
  await page.close();
});

test('ON: empty states, and a plain note when nothing could be read', { skip }, async () => {
  const page = await open({ home: true, menu: false });
  const r = await page.evaluate(async () => {
    w1MeGet = async function() { throw new Error('x'); };
    w3InboxRead = async function() { return { ok: true, questions: [] }; };
    w3ChatsRead = async function() { return { ok: true, conversations: [], clientStatus: [], customers: [] }; };
    w1SrSb = async function() { return []; };
    openW1Home(); await new Promise((r) => setTimeout(r, 300));
    const empty = { greet: document.getElementById('w1h-greeting').textContent, needs: document.getElementById('w1h-needs').textContent, orders: document.getElementById('w1h-orders').textContent };
    w3InboxRead = async function() { return null; }; w3ChatsRead = async function() { return null; }; w1SrSb = async function() { throw new Error('x'); };
    await w1HomeLoad();
    return { empty, needsErr: document.getElementById('w1h-needs').textContent, ordersErr: document.getElementById('w1h-orders').textContent };
  });
  assert.match(r.empty.greet, /^Good (morning|afternoon|evening)$/); assert.equal(r.empty.needs, 'Nothing needs you right now.'); assert.equal(r.empty.orders, 'No orders yet.');
  assert.match(r.needsErr, /could not read/); assert.match(r.ordersErr, /could not read/);
  await page.close(); flags = { home: false, menu: false };
});
