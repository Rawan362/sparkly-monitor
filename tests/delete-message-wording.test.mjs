// Run with:  node --test tests/delete-message-wording.test.mjs
// "Delete from Sparkly" on a message: the button says what it does, and a customer message shows one line first. Requests faked; test data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { oldTables } from './old-tables.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let chromium = null;
try { chromium = createRequire(import.meta.url)('playwright').chromium; } catch (e) {
  try { chromium = createRequire('/opt/node-tools/node_modules/')('playwright').chromium; } catch (e2) { chromium = null; }
}
const skip = chromium ? false : 'Playwright is not installed';
function makeServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0];
      const file = path.join(root, f);
      if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(oldTables(file, fs.readFileSync(file)));
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}
let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });


async function open() {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } }); const deletes = []; const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  await page.route('**/*', (route) => {
    const q = route.request(); if (q.url().startsWith(base)) return route.continue();
    if (q.method() === 'DELETE') deletes.push(new URL(q.url()).pathname.split('/').pop() + new URL(q.url()).search);
    if (q.url().includes('/webhook/')) return route.fulfill({ status: 404, headers: h, body: '{}' });
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' });
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(600);
  const tap = async (table, answer) => {
    const said = []; const on = (d) => { said.push(d.message()); return answer ? d.accept() : d.dismiss(); }; page.on('dialog', on);
    await page.evaluate((t) => deleteMessage('test-1', t), table); const labels = await page.evaluate(() => [...document.querySelectorAll('#action-sheet-items .action-sheet-item')].map((e) => e.textContent.trim()));
    await page.evaluate(() => [...document.querySelectorAll('#action-sheet-items .action-sheet-item')][1].click()); await page.waitForTimeout(200); page.off('dialog', on); return { said, labels };
  };
  return { page, deletes, tap };
}
const LINE = 'The customer can still see this message on WhatsApp.';
test('a customer message: new words, one line first; Cancel deletes nothing, OK deletes that one message', { skip }, async () => {
  const { page, deletes, tap } = await open(); const no = await tap('conversations', false);
  assert.deepEqual(no.labels, ['Delete for me', 'Delete from Sparkly', 'Cancel']); assert.deepEqual(no.said, [LINE]); assert.deepEqual(deletes, []);
  const yes = await tap('conversations', true); assert.deepEqual(yes.said, [LINE]); assert.deepEqual(deletes, ['conversations?id=eq.test-1']); await page.close();
});
test('a message of the assistant chat has no customer: no WhatsApp line, deleted as before', { skip }, async () => {
  const { page, deletes, tap } = await open(); const r = await tap('seller_web_chat_log', false); assert.deepEqual(r.said, []); assert.deepEqual(deletes, ['seller_web_chat_log?id=eq.test-1']); await page.close();
});
test('the old words are gone', () => { assert.ok(!fs.readFileSync(path.join(root, 'index.html'), 'utf8').includes('Delete for everyone')); });
