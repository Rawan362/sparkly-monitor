// Run with:  node --test tests/my-rules.test.mjs
// The My rules window (the rules the seller taught the AI), behind switch W1_MR (ON). Test data only.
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

test('switch ON, ASCII, one address (the rules door), theme tokens, no table access, nothing hardcoded for a seller, language or field', () => {
  assert.match(html, /const W1_MR = \{ flag: true,/);
  const js = html.slice(html.indexOf('w1-my-rules:js:start'), html.indexOf('w1-my-rules:js:end'));
  const css = html.slice(html.indexOf('w1-my-rules:css:start'), html.indexOf('w1-my-rules:css:end'));
  for (const b of [js, css]) assert.equal([...b].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok((js.match(/https?:\/\//g) || []).length === 1 && js.includes('/webhook/seller-process-rules'));
  assert.ok(!/rest\/v1|SUPABASE/.test(js), 'no direct table access');
  assert.ok(!/ask_name|ask_city|ask_phone|iraq|arabic|IQD|USD/i.test(js), 'no fixed field or market');
  assert.ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(css.replace(/var\([^)]*\)/g, '')), 'colours only through tokens');
  assert.ok(!/margin-left|margin-right|padding-left|padding-right|text-align: (left|right)/.test(css));
});

let server; let browser; let base; let on = false;
function makeServer() { return new Promise((resolve) => { const srv = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } let body = fs.readFileSync(file); if (f === '/index.html' && !on) body = Buffer.from(body.toString('utf8').replace('const W1_MR = { flag: true', 'const W1_MR = { flag: false')); res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(body); }); srv.listen(0, '127.0.0.1', () => resolve(srv)); }); }
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });
async function open(flag, handler) {
  on = flag; const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 900, height: 900 } }); const seen = { bodies: [] };
  await page.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h }); if (u.includes('/webhook/seller-process-rules')) { const b = JSON.parse(route.request().postData()); if (!b.action) return route.fulfill({ status: handler ? 200 : 503, contentType: 'application/json', headers: h, body: '{}' });   /* the app only asks if the page is on */ seen.bodies.push(b); const a = handler ? handler(b) : { status: 503, json: { ok: false, error: 'not_available' } }; return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json) }); } return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(500);
  await page.evaluate(() => { getValidAuthToken = async function() { return 'test-token'; }; }); return { page, seen };
}


test('OFF: no button, cannot open', { skip }, async () => {
  const { page } = await open(false); assert.equal(await page.evaluate(() => { w1MrOpen(); return !!document.getElementById('w1mr-overlay') || !!document.getElementById('w1mr-entry'); }), false); await page.close();
});

test('ON: list in plain words; add, edit, strict, remove (preview then confirm with the digest) and undo send exactly the door fields', { skip }, async () => {
  let rules = [{ id: 'r1', topic: 'topic_a', text: 'Test rule one', product: '', strict: false, compiled: true }, { id: 'r2', topic: 'topic_b', text: 'Test rule two', product: 'Test product', strict: false, compiled: false }]; let n = 3; const used = [];
  const { page, seen } = await open(true, (b) => {
    if (b.action === 'list') return { json: { ok: true, count: rules.length, rules, guidelines: [] } };
    if (b.action === 'add') { const r = { id: 'r' + n++, topic: 'rule_x', text: b.text, product: b.product || '', strict: false, compiled: false }; rules = [r, ...rules]; return { json: { ok: true, count: 1, undoId: 'u-add', rule: r } }; }
    if (b.action === 'edit') { rules = rules.map((r) => r.id === b.ruleId ? { ...r, text: b.text } : r); return { json: { ok: true, count: 1, undoId: 'u-edit' } }; }
    if (b.action === 'set_strict') { rules = rules.map((r) => r.id === b.ruleId ? { ...r, strict: b.strict } : r); return { json: { ok: true, count: 1, strict: b.strict, undoId: 'u-strict' } }; }
    if (b.action === 'remove') { if (!b.confirm) return { json: { ok: true, preview: true, digest: 'dg1', willRemove: { rule: b.ruleId, preparedCopies: 0 } } }; if (b.digest !== 'dg1') return { json: { ok: false, error: 'changed' } }; rules = rules.filter((r) => r.id !== b.ruleId); return { json: { ok: true, removed: true, count: 1, undoId: 'u-rem' } }; }
    if (b.action === 'undo') { used.push(b.undoId); return { json: { ok: true, message: 'ok', count: 1 } }; }
  });
  assert.equal(await page.evaluate(() => !!document.getElementById('w1mr-entry')), true);
  await page.evaluate(() => w1MrOpen()); await page.waitForTimeout(400);
  const items = () => page.evaluate(() => [...document.querySelectorAll('.w1mr-item')].map((i) => i.textContent));
  let it = await items(); assert.equal(it.length, 2); assert.match(it[0], /Test rule one/); assert.match(it[0], /Strict: off/); assert.doesNotMatch(it[0], /not prepared/); assert.match(it[1], /Product: Test product/); assert.match(it[1], /has not prepared this yet/); assert.doesNotMatch(it[1], /Strict:/);
  await page.click('#w1mr-addbtn'); await page.click('#w1mr-save'); assert.match(await page.textContent('#w1mr-note'), /at least 5/);
  await page.fill('#w1mr-ftext', 'Test new rule text'); await page.fill('#w1mr-fproduct', 'Test item'); await page.click('#w1mr-save'); await page.waitForTimeout(300);
  assert.deepEqual(seen.bodies.find((b) => b.action === 'add'), { token: 'test-token', action: 'add', text: 'Test new rule text', product: 'Test item' });
  assert.equal((await items()).length, 3); assert.match((await items())[0], /Test new rule text/);
  await page.click('.w1mr-item[data-rule="r1"] .w1mr-btn'); assert.equal(await page.inputValue('#w1mr-ftext'), 'Test rule one'); await page.fill('#w1mr-ftext', 'Test rule one changed'); await page.click('#w1mr-save'); await page.waitForTimeout(300);
  assert.deepEqual(seen.bodies.find((b) => b.action === 'edit'), { token: 'test-token', action: 'edit', text: 'Test rule one changed', ruleId: 'r1' });
  await page.evaluate(() => [...document.querySelectorAll('.w1mr-item[data-rule="r1"] button')].find((b) => /^Strict/.test(b.textContent)).click()); await page.waitForTimeout(300);
  assert.deepEqual(seen.bodies.find((b) => b.action === 'set_strict'), { token: 'test-token', action: 'set_strict', ruleId: 'r1', strict: true });
  assert.match((await items()).find((x) => /changed/.test(x)), /Strict: on/);
  await page.evaluate(() => [...document.querySelectorAll('.w1mr-item[data-rule="r2"] button')].find((b) => b.textContent === 'Remove').click());
  await page.evaluate(() => [...document.querySelectorAll('.w1mr-item[data-rule="r2"] button')].find((b) => /^Yes/.test(b.textContent)).click()); await page.waitForTimeout(400);
  const rem = seen.bodies.filter((b) => b.action === 'remove'); assert.equal(rem.length, 2); assert.deepEqual(rem[0], { token: 'test-token', action: 'remove', ruleId: 'r2' }); assert.deepEqual(rem[1], { token: 'test-token', action: 'remove', ruleId: 'r2', confirm: true, digest: 'dg1' });
  assert.equal((await items()).length, 2);
  await page.click('#w1mr-undo'); await page.waitForTimeout(300); assert.deepEqual(used, ['u-rem']); assert.equal(await page.evaluate(() => document.getElementById('w1mr-undo').style.display), 'none');
  await page.close();
});

test('ON: door off or refused shows a plain word and changes nothing; a long text is not cut; Done and the X close', { skip }, async () => {
  const a = await open(true); await a.page.evaluate(() => w1MrOpen()); await a.page.waitForTimeout(400);
  assert.match(await a.page.textContent('#w1mr-note'), /not available yet/); assert.equal(await a.page.evaluate(() => document.querySelectorAll('.w1mr-item').length), 0);
  await a.page.click('#w1mr-done'); assert.equal(await a.page.evaluate(() => document.getElementById('w1mr-overlay').classList.contains('open')), false); await a.page.close();
  const long = 'Test '.repeat(200).trim();
  const b = await open(true, (x) => x.action === 'list' ? { json: { ok: true, rules: [{ id: 'r9', text: long, product: '', strict: false, compiled: true }] } } : { json: { ok: false, error: 'topic_exists' } });
  await b.page.evaluate(() => w1MrOpen()); await b.page.waitForTimeout(400);
  assert.equal(await b.page.evaluate(() => document.querySelector('.w1mr-text').textContent.length), long.length);
  await b.page.click('#w1mr-addbtn'); await b.page.fill('#w1mr-ftext', 'Test again please'); await b.page.click('#w1mr-save'); await b.page.waitForTimeout(300);
  assert.match(await b.page.textContent('#w1mr-note'), /already have a rule on this point/); await b.page.click('#w1mr-close'); assert.equal(await b.page.evaluate(() => document.getElementById('w1mr-overlay').classList.contains('open')), false); await b.page.close();
});

test('a lost answer to a change is never called "not available" or "nothing was changed"; a half-saved change is said', { skip }, async () => {
  let mode = ''; const one = { id: 'r1', topic: 'topic_a', text: 'Test rule one', product: null, strict: false, compiled: true };
  const { page } = await open(true, (b) => (b.action === 'list' ? { json: { ok: true, rules: [one] } } : mode === 'half' ? { json: { ok: false, error: 'half_saved', message: 'x' } } : { json: null }));
  await page.evaluate(() => w1MrOpen()); await page.waitForSelector('[data-rule="r1"]'); const note = () => page.locator('p#w1mr-note').innerText();
  const save = async () => { await page.evaluate(async () => { w1MrForm(W1_MR.rules[0]); document.getElementById('w1mr-ftext').value = 'Test rule changed'; await w1MrSave(); }); return note(); };
  assert.match(await save(), /did not get a confirmation/); mode = 'half'; assert.match(await save(), /Only a part of this may be saved/);
  await page.evaluate(() => { const f = window.fetch; window.fetch = function (u) { return /seller-process-rules/.test(String(u)) ? Promise.reject(new TypeError('lost')) : f.apply(this, arguments); }; }); assert.match(await save(), /did not get a confirmation/); await page.close();
});

test('phone: the message after Save is in view; a change that stopped half way gives Undo; too long is said; a tap outside keeps the typed text', { skip }, async () => {
  let mode = 'long'; const list = Array.from({ length: 8 }, (_, i) => ({ id: 'r' + i, topic: 't' + i, text: 'Test rule number ' + i + ' with some more words to make it longer on a phone', product: null, strict: false, compiled: true }));
  const { page, seen } = await open(true, (b) => (b.action === 'list' ? { json: { ok: true, rules: list } } : mode === 'long' ? { json: { ok: false, error: 'bad_input', field: 'text', reason: 'too_long', message: 'x' } } : mode === 'half' ? { json: { ok: false, error: 'save_failed', message: 'x', undoId: 'u-1' } } : mode === '502' ? { status: 502, json: {} } : { json: { ok: true, message: 'x' } }));
  await page.setViewportSize({ width: 360, height: 640 }); await page.evaluate(() => w1MrOpen()); await page.waitForSelector('[data-rule="r7"]'); await page.evaluate(() => { w1MrForm(null); document.getElementById('w1mr-ftext').value = 'A new test rule'; });
  const save = async () => { await page.locator('#w1mr-save').click(); await page.waitForFunction(() => !W1_MR.busy); const n = page.locator('p#w1mr-note'); const b = await n.boundingBox(); assert.ok(b.y >= 0 && b.y + b.height <= 640, 'in view ' + JSON.stringify(b)); return n.innerText(); };
  assert.match(await save(), /too long/); mode = '502'; assert.match(await save(), /did not get a confirmation/); mode = 'half'; assert.match(await save(), /Tap Undo to put it back/);
  await page.evaluate(() => { const o = document.getElementById('w1mr-overlay'); o.dispatchEvent(new MouseEvent('click', { bubbles: true })); }); assert.equal(await page.evaluate(() => document.getElementById('w1mr-overlay').classList.contains('open') && document.getElementById('w1mr-ftext').value), 'A new test rule');
  mode = 'ok'; await page.locator('#w1mr-undo').click(); await page.waitForFunction(() => !W1_MR.busy); assert.deepEqual(seen.bodies.filter((b) => b.action === 'undo').map((b) => b.undoId), ['u-1']); await page.close();
});

test('a rule that applies only to something shows it on its own and keeps it when the text is edited; a rule for one customer is not called a product', { skip }, async () => {
  const { page, seen } = await open(true, (b) => (b.action === 'list' ? { json: { ok: true, rules: [{ id: 'r1', text: 'Test rule one\n[applies only to: Test group]', product: null, compiled: true }, { id: 'r2', text: 'Test rule two', product: 'customer:000', compiled: true }, { id: 'r3', text: 'Test rule three [applies to everything except: Shoe [red]]', product: null, compiled: true }] } } : { json: { ok: true, count: 1, undoId: 'u' } }));
  await page.evaluate(() => w1MrOpen()); await page.waitForSelector('[data-rule="r2"]'); const one = page.locator('[data-rule="r1"]'); assert.equal(await one.locator('.w1mr-text').innerText(), 'Test rule one'); assert.match(await one.innerText(), /Applies only to: Test group/); const two = await page.locator('[data-rule="r2"]').innerText(); assert.match(two, /Customer: 000/); assert.ok(!/Product/.test(two));
  await one.getByText('Edit').click(); assert.equal(await page.inputValue('#w1mr-ftext'), 'Test rule one'); await page.fill('#w1mr-ftext', 'Test rule changed'); await page.locator('#w1mr-save').click(); await page.waitForFunction(() => !W1_MR.busy); assert.equal(seen.bodies.find((b) => b.action === 'edit').text, 'Test rule changed\n[applies only to: Test group]');
  const three = page.locator('[data-rule="r3"]'); assert.equal(await three.locator('.w1mr-text').innerText(), 'Test rule three'); assert.match(await three.innerText(), /Applies to everything except: Shoe \[red\]/); await three.getByText('Edit').click(); await page.fill('#w1mr-ftext', 'Test rule three new'); await page.locator('#w1mr-save').click(); await page.waitForFunction(() => !W1_MR.busy); assert.equal(seen.bodies.filter((b) => b.action === 'edit')[1].text, 'Test rule three new\n[applies to everything except: Shoe [red]]');
  await page.evaluate(() => { w1MrForm(null); document.getElementById('w1mr-ftext').value = 'Another test rule'; }); await page.locator('#w1mr-save').click(); await page.waitForFunction(() => !W1_MR.busy); assert.equal(seen.bodies.find((b) => b.action === 'add').text, 'Another test rule'); await page.close();
});

test('the answer to a new rule is lost, and so is the check after it: it may be saved, and that is said', { skip }, async () => {
  const { page } = await open(true, (b) => (b.action === 'list' ? { json: { ok: true, rules: [] } } : { json: { ok: true } })); await page.evaluate(() => w1MrOpen()); await page.waitForTimeout(300); let sent = 0;
  await page.route('**/webhook/seller-process-rules', (route) => { if (route.request().method() === 'OPTIONS') return route.fallback(); const b = JSON.parse(route.request().postData()); if (b.action === 'add') { sent++; return route.abort(); } return sent ? route.abort() : route.fallback(); });
  await page.evaluate(async () => { w1MrForm(null); document.getElementById('w1mr-ftext').value = 'A new test rule'; await w1MrSave(); }); assert.equal(sent, 1); assert.match(await page.locator('p#w1mr-note').innerText(), /did not get a confirmation/); await page.close();
});

test('turn off and on: only when the server sends paused rules; a paused rule shows as off; last corrected is shown', { skip }, async () => {
  let paused = []; let rules = [{ id: 'r1', topic: 'a', text: 'Test rule one', product: null, strict: false, compiled: true, lastCorrected: '2026-03-05T10:00:00Z' }];
  const { page, seen } = await open(true, (b) => {
    if (b.action === 'list') return { json: { ok: true, rules, paused, guidelines: [] } };
    if (b.action === 'pause') { paused = [{ id: 'r1', topic: 'a', text: 'Test rule one', product: null }]; rules = []; return { json: { ok: true, undoId: 'u1' } }; }
    if (b.action === 'resume') { rules = [{ id: 'r1', topic: 'a', text: 'Test rule one', product: null, strict: false, compiled: true, lastCorrected: null }]; paused = []; return { json: { ok: true, undoId: 'u2' } }; }
    return { json: { ok: true } };
  });
  await page.evaluate(() => w1MrOpen()); await page.waitForSelector('[data-rule="r1"]');
  assert.match(await page.textContent('[data-rule="r1"]'), /Last corrected an answer: .*2026/);
  await page.click('[data-w1mr="pause"]'); await page.waitForSelector('[data-paused="r1"]');
  assert.match(await page.textContent('[data-paused="r1"]'), /Off - the AI does not follow this rule/);
  assert.equal(await page.locator('[data-rule="r1"]').count(), 0);
  assert.deepEqual(seen.bodies.find((b) => b.action === 'pause'), { token: 'test-token', action: 'pause', ruleId: 'r1' });
  await page.click('[data-w1mr="resume"]'); await page.waitForSelector('[data-rule="r1"]');
  assert.equal(await page.locator('[data-paused]').count(), 0);
  assert.doesNotMatch(await page.textContent('[data-rule="r1"]'), /Last corrected/);
  await page.close();
});
test('no paused list from the server: no on/off button', { skip }, async () => {
  const { page } = await open(true, () => ({ json: { ok: true, rules: [{ id: 'r1', topic: 'a', text: 'Test rule one', product: null, strict: false, compiled: true }] } }));
  await page.evaluate(() => w1MrOpen()); await page.waitForSelector('[data-rule="r1"]');
  assert.equal(await page.locator('[data-w1mr="pause"]').count(), 0);
  await page.close();
});
