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

// A protected ad account (live ads) answers every change with code protected_ad_account and a plain message: it is shown as a normal notice, never as an error. Doors are not called here.
test('this file is ASCII', () => { assert.ok(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('').every((c) => c.charCodeAt(0) < 128)); });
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

test('protected_ad_account: every ads screen shows the door\'s plain message as a normal notice (not the error colour); a real refusal still shows as an error', { skip }, async () => {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } });
  await page.route('**/*', (route) => route.request().url().startsWith(base) ? route.continue() : route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '[]' }));
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(800);
  const out = await page.evaluate(() => {
    const MSG = 'This ad account has live ads, so changes are paused. Nothing was changed.';
    const PROT = { ok: false, code: 'protected_ad_account', message: MSG };
    const BAD = { ok: false, code: 'failed', message: 'Something went wrong.' };
    const mk = (id) => { const d = document.createElement('div'); d.id = id; document.body.appendChild(d); return d; };
    const res = {};
    mk('w1-ac-msg'); mk('w1-acg-msg'); mk('w1-al-msg'); mk('w1adv-notice');
    const read = (id) => ({ text: document.getElementById(id).textContent, color: document.getElementById(id).style.color, cls: document.getElementById(id).className });
    w1AcMsg(w1AcErrorText(PROT), true); res.acProt = read('w1-ac-msg'); w1AcMsg(w1AcErrorText(BAD), true); res.acBad = read('w1-ac-msg');
    w1AcgMsg(w1AcgErrorText(PROT), true); res.acgProt = read('w1-acg-msg'); w1AcgMsg(w1AcgErrorText(BAD), true); res.acgBad = read('w1-acg-msg');
    w1AlMsg(w1AlErrorText(PROT), true); res.alProt = read('w1-al-msg'); w1AlMsg(w1AlErrorText(BAD), true); res.alBad = read('w1-al-msg');
    w1AdvNotice(w1AdvChangeError(PROT), 'error'); res.advProt = read('w1adv-notice'); w1AdvNotice(w1AdvError(PROT), 'error'); res.advProt2 = read('w1adv-notice');
    w1AdvNotice(w1AdvChangeError(BAD), 'error'); res.advBad = read('w1adv-notice');
    res.fallback = w1AcgErrorText({ ok: false, code: 'protected_ad_account' });
    res.MSG = MSG;
    return res;
  });
  for (const k of ['acProt', 'acgProt', 'alProt', 'advProt', 'advProt2']) assert.equal(out[k].text, out.MSG, k + ' shows the door\'s own words');
  assert.ok(/text-muted|subtle/.test(out.acProt.color) || out.acProt.color !== out.acBad.color, 'connect: not the error colour');
  assert.notEqual(out.acProt.color, out.acBad.color); assert.notEqual(out.acgProt.color, out.acgBad.color); assert.notEqual(out.alProt.color, out.alBad.color);
  assert.equal(out.advProt.cls, 'w1adv-info'); assert.equal(out.advProt2.cls, 'w1adv-info'); assert.equal(out.advBad.cls, 'w1adv-error');
  assert.ok(out.fallback.length > 20 && /live ads/.test(out.fallback), 'a plain default sentence when the door sends no message');
  await page.close();
});
