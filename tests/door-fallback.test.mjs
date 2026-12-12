// Run with:  node --test tests/door-fallback.test.mjs
// A door that cannot be reached at all falls back to the older direct path when the switch is ON; with the switch OFF nothing changes.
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

test('the switch exists, is OFF, and the block is ASCII', () => {
  assert.match(html, /const W1_DF = \{ flag: false \};/);
  const blk = html.slice(html.indexOf('w1-door-fallback:js:start'), html.indexOf('w1-door-fallback:js:end'));
  assert.equal([...blk].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.equal((html.match(/if \(W1_DF\.flag\) throw w1\w+NotAvailable\(\)/g) || []).length, 10);
});

function makeServer() { return new Promise((resolve) => { const srv = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(fs.readFileSync(file)); }); srv.listen(0, '127.0.0.1', () => resolve(srv)); }); }
let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

// mode: 'blocked' = the door answers with no CORS headers (the browser throws), 'html' = a web page instead of JSON
async function run(mode, flag, fnName, call) {
  const page = await browser.newPage();
  await page.route('**/*', (route) => {
    const u = route.request().url(); if (u.startsWith(base)) return route.continue();
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (u.includes('/webhook/')) {
      if (mode === 'blocked') return route.fulfill({ status: 500, contentType: 'text/plain', body: 'error' });
      return route.fulfill({ status: 200, contentType: 'text/html', headers: cors, body: '<html>no</html>' });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: '[]' });
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(600);
  const out = await page.evaluate(async ({ flag, call }) => {
    W1_DF.flag = flag; getValidAuthToken = async function() { return 'test-token'; };
    let direct = 0; let msg = null; let res = null;
    try { res = await eval(call)(function() { direct++; return { ok: true, status: 204 }; }); } catch (e) { msg = String(e && e.message); }
    return { direct, msg, ok: res && res.ok };
  }, { flag, call });
  await page.close(); return out;
}

const CALLS = {
  orders: "(function(d){ return w1OrDelete('00000000-0000-0000-0000-000000000001', d); })",
  customers: "(function(d){ return w1CuDelete('00000000-0000-0000-0000-000000000002', d); })",
};

for (const [name, call] of Object.entries(CALLS)) {
  for (const mode of ['blocked', 'html']) {
    test(`${name}, door unreachable (${mode}): switch ON runs the older path; switch OFF still shows the error`, { skip }, async () => {
      const on = await run(mode, true, name, call);
      assert.equal(on.direct, 1, 'older path ran'); assert.equal(on.msg, null);
      const off = await run(mode, false, name, call);
      assert.equal(off.direct, 0); assert.ok(off.msg && off.msg.length > 0, 'the old error stays');
    });
  }
}

test('a real refusal from a live door is never hidden, even with the switch ON', { skip }, async () => {
  for (const flag of [true, false]) {
    const page = await browser.newPage();
    await page.route('**/*', (route) => {
      const u = route.request().url(); if (u.startsWith(base)) return route.continue();
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      if (u.includes('/webhook/')) return route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify({ ok: false, error: 'bad_input', message: 'Refused by the door.' }) });
      return route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: '[]' });
    });
    await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(600);
    const out = await page.evaluate(async (flag) => {
      W1_DF.flag = flag; getValidAuthToken = async function() { return 'test-token'; };
      let direct = 0; let msg = null;
      try { await w1OrDelete('00000000-0000-0000-0000-000000000001', function() { direct++; return { ok: true, status: 204 }; }); } catch (e) { msg = String(e && e.message); }
      return { direct, msg };
    }, flag);
    assert.equal(out.direct, 0, 'the older path must not run after a real refusal'); assert.equal(out.msg, 'Refused by the door.');
    await page.close();
  }
});
