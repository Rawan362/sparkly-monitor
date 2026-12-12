// Run with:  node --test tests/delete-errors.test.mjs
// A delete that the database refuses must say so on the screen and must not look like it worked.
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

test('the delete-errors block is ASCII and every fire-and-forget delete is now checked', () => {
  const blk = html.slice(html.indexOf('w1-delete-errors:js:start'), html.indexOf('w1-delete-errors:js:end'));
  assert.ok(blk.length > 300); assert.equal([...blk].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok(!/localStorage|console\.|SUPABASE_ANON_KEY/.test(blk));
  const cc = html.slice(html.indexOf('async function clearChatNow'), html.indexOf('async function clearChatNow') + 700);
  assert.ok(cc.includes('w1DelCheck(await fetch(') && cc.includes('w1DelSay(e); return;'));
  assert.ok(!/catch \(e\) \{\}\n  if \(activePhone === phone\)/.test(html));
  const dn = html.slice(html.indexOf('window.deleteOneNotification'), html.indexOf('window.deleteOneNotification') + 900);
  assert.ok(dn.includes('w1DelCheck(await w1NfRun') && dn.includes('w1DelSay'));
});

function makeServer() { return new Promise((resolve) => { const srv = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(fs.readFileSync(file)); }); srv.listen(0, '127.0.0.1', () => resolve(srv)); }); }
let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

async function openPage(deleteStatus) {
  const page = await browser.newPage({ viewport: { width: 420, height: 900 } });
  const seen = { deletes: 0, dialogs: [] };
  page.on('dialog', async (d) => { seen.dialogs.push(d.message()); await d.accept(); });
  await page.route('**/*', (route) => {
    const u = route.request().url(); if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    const m = route.request().method();
    if (m === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    if (m === 'DELETE') { seen.deletes++; return route.fulfill({ status: deleteStatus, contentType: 'application/json', headers: h, body: deleteStatus >= 400 ? '{"message":"refused"}' : '' }); }
    if (u.includes('/webhook/')) return route.fulfill({ status: 503, contentType: 'application/json', headers: h, body: '{"ok":false,"error":"not_available"}' });
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' });
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(700);
  return { page, seen };
}

test('clear chat: a refused delete says so and keeps the chat open; an accepted one still leaves it', { skip }, async () => {
  for (const [status, expectSay] of [[409, true], [204, false]]) {
    const { page, seen } = await openPage(status);
    await page.evaluate(() => { activePhone = '+10000000001'; window.__left = 0; window.goToChats = function() { window.__left++; }; window.loadConversations = async function() {}; });
    await page.evaluate(() => clearChatNow('+10000000001'));
    const left = await page.evaluate(() => window.__left);
    assert.equal(seen.deletes, 1);
    if (expectSay) { assert.equal(seen.dialogs.length, 1); assert.match(seen.dialogs[0], /Could not delete/); assert.equal(left, 0); }
    else { assert.equal(seen.dialogs.length, 0); assert.equal(left, 1); }
    await page.close();
  }
});

test('delete one notification: a refused delete says so; an accepted one stays quiet', { skip }, async () => {
  for (const [status, expectSay] of [[409, true], [204, false]]) {
    const { page, seen } = await openPage(status);
    await page.evaluate(() => { window.loadNotifications = async function() {}; window.checkNotificationsDot = async function() {}; });
    await page.evaluate(() => deleteOneNotification('11111111-1111-1111-1111-111111111111'));
    assert.equal(seen.deletes, 1);
    assert.equal(seen.dialogs.length, expectSay ? 1 : 0);
    if (expectSay) assert.match(seen.dialogs[0], /Could not delete/);
    await page.close();
  }
});

test('delete a business chat: a refused delete says so; an accepted one stays quiet', { skip }, async () => {
  for (const [status, expectSay] of [[409, true], [204, false]]) {
    const { page, seen } = await openPage(status);
    await page.evaluate(() => { window.loadBusinessChatConversationList = async function() {}; });
    await page.evaluate(() => deleteBusinessConversation('22222222-2222-2222-2222-222222222222'));
    assert.equal(seen.deletes, 1);
    assert.equal(seen.dialogs.length, expectSay ? 1 : 0);
    await page.close();
  }
});
