// Run with:  node --test tests/ads-alerts-screen.test.mjs
// The "Ad alerts and saved choices" card: default metrics, daily digest, alert rules, Undo. Two faked doors (Ads Extras and Ads). Counts only, no real data.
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

test('the alerts block is plain ASCII, uses no innerHTML, no storage and no seller id', () => {
  const b = block('w1-ads-alerts-screen', 'js'); assert.ok(b.length > 800);
  assert.equal([...b].filter((c) => c.charCodeAt(0) > 127).length, 0);
  const js = b.replace(/\/\/.*$/gm, '');
  assert.ok(!/innerHTML|seller_id|chat_id|sellerId|localStorage|sessionStorage/.test(js));
  assert.ok(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('').every((c) => c.charCodeAt(0) < 128));
});

function makeServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0];
      const file = path.join(root, f);
      if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(fs.readFileSync(file));
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}
let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

const CHOICES = { reportMetrics: ['spend', 'clicks', 'ctr'], digestMetrics: ['spend', 'clicks', 'roas'], alertMetrics: ['ctr', 'cpc', 'spend'], alertConditions: ['above', 'below'], maxAlertRules: 2 };
const LIST = (over) => Object.assign({ ok: true, metrics: ['spend'], digest: { enabled: true, metrics: ['spend', 'roas'] }, alerts: [{ metric: 'ctr', condition: 'below', threshold: 2 }], rulesChecked: false, choices: CHOICES }, over || {});
const PREP = (summary, warning) => ({ ok: true, needsConfirm: true, confirmToken: 'tok-1', expiresAt: '2030-01-01T00:00:00Z', preview: { summary, warning } });

async function openApp(extras, ads, size, theme) {
  const ex = []; const ad = [];
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: size || { width: 420, height: 900 } });
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    const m = u.match(/\/webhook\/(seller-ads-extras|seller-ads)$/);
    if (m) {
      const body = JSON.parse(route.request().postData() || '{}'); (m[1] === 'seller-ads' ? ad : ex).push(body);
      const a = (m[1] === 'seller-ads' ? ads : extras)(body);
      if (a.abort) return route.abort('connectionrefused');
      return route.fulfill({ status: a.status || 200, contentType: 'application/json', headers: h, body: JSON.stringify(a.json || {}) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: h, body: '[]' });
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(800);
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      await page.evaluate(([t, th]) => { SELLER_CHAT_ID = 'seller-test'; document.getElementById('app').style.display = 'flex'; document.getElementById('business-tab-content').style.display = 'flex'; document.getElementById('w1ad-tab-content').style.display = 'flex'; window.getValidAuthToken = async () => t; if (th) document.documentElement.setAttribute('data-theme', th); }, [theme === 'none' ? null : 'login-jwt', theme && theme !== 'none' ? theme : null]);
      break;
    } catch (e) { if (attempt === 5) throw e; await page.waitForTimeout(500); }
  }
  return { page, ex, ad };
}
const load = (page) => page.evaluate(() => w1AlLoad());
const acts = (c, a) => c.filter((x) => x.action === a);
const shown = (page) => page.waitForSelector('#w1-al-card [data-w1-al="Add rule"]');
const click = (page, label) => page.evaluate((l) => document.querySelector('[data-w1-al="' + l + '"]').click(), label);
const msg = (page) => page.$eval('#w1-al-msg', (e) => e.textContent);
const waitMsg = (page, re) => page.waitForFunction((s) => new RegExp(s).test((document.getElementById('w1-al-msg') || {}).textContent || ''), re.source);

test('the card is created only from a real list answer; door off, no login and an odd answer show nothing and the door is not asked again', { skip }, async () => {
  let r = await openApp(() => ({ status: 503, json: {} }), () => ({ json: {} }));
  await load(r.page); await r.page.waitForTimeout(250); assert.equal(await r.page.$('#w1-al-card'), null); await load(r.page); assert.equal(r.ex.length, 1); await r.page.close();
  r = await openApp(() => ({ json: LIST() }), () => ({ json: {} }), null, 'none');
  await load(r.page); await r.page.waitForTimeout(250); assert.equal(r.ex.length, 0); assert.equal(await r.page.$('#w1-al-card'), null); await r.page.close();
  r = await openApp(() => ({ json: { ok: true } }), () => ({ json: {} }));
  await load(r.page); await r.page.waitForTimeout(250); assert.equal(await r.page.$('#w1-al-card'), null); await r.page.close();
});

test('the list shows the saved numbers, the digest state, the rules and the plain note that rules are not checked yet; the body is token and action only', { skip }, async () => {
  const { page, ex } = await openApp(() => ({ json: LIST() }), () => ({ json: {} }));
  await load(page); await shown(page);
  assert.deepEqual(Object.keys(ex[0]).sort(), ['action', 'token']);
  const t = await page.$eval('#w1-al-card', (e) => e.textContent);
  assert.match(t, /On: sent every day/); assert.match(t, /Click rate \(CTR\) below 2/); assert.match(t, /nothing checks them yet/);
  assert.equal(await page.$$eval('input[name="w1-al-metric"]:checked', (n) => n.length), 1);
  assert.equal(await page.$$eval('input[name="w1-al-digest"]:checked', (n) => n.length), 2);
  await page.close();
});

test('setting the numbers: prepare goes to the Ads door, the door\'s summary and warning are shown, ONE Confirm sends the token once, then the list is read again', { skip }, async () => {
  let n = 0;
  const { page, ex, ad } = await openApp((b) => ({ json: b.action === 'list' ? (++n, LIST({ metrics: n > 1 ? ['spend', 'clicks'] : ['spend'] })) : {} }), (b) => ({ json: b.action === 'prepare' ? PREP('Save these default numbers: spend, clicks.', 'A warning in full.') : { ok: true, verified: true } }));
  await load(page); await shown(page);
  await page.evaluate(() => { document.querySelector('input[name="w1-al-metric"][value="clicks"]').click(); });
  await click(page, 'Save these numbers');
  await page.waitForSelector('#w1-al-panel [data-w1-al="Confirm"]');
  assert.deepEqual(acts(ad, 'prepare')[0].change, { type: 'set_metrics', metrics: ['spend', 'clicks'] });
  assert.match(await page.$eval('#w1-al-panel', (e) => e.textContent), /Save these default numbers: spend, clicks\./);
  assert.match(await page.$eval('#w1-al-warning', (e) => e.textContent), /A warning in full\./);
  assert.equal(acts(ad, 'confirm').length, 0);
  await click(page, 'Confirm'); await waitMsg(page, /Saved\./);
  assert.equal(acts(ad, 'confirm').length, 1); assert.equal(acts(ad, 'confirm')[0].confirmToken, 'tok-1');
  assert.equal(acts(ex, 'list').length, 2); assert.equal(await page.$$eval('input[name="w1-al-metric"]:checked', (x) => x.length), 2);
  assert.equal(await page.$('#w1-al-panel [data-w1-al="Confirm"]'), null);
  await page.close();
});

test('adding a rule: a missing or bad value is stopped on the screen (no call); a good one is prepared with the exact rule; Cancel changes nothing', { skip }, async () => {
  const { page, ad } = await openApp(() => ({ json: LIST() }), (b) => ({ json: PREP('Add the rule: cost per click above 1.5.') }));
  await load(page); await shown(page);
  await click(page, 'Add rule'); assert.match(await msg(page), /Type a number/); assert.equal(ad.length, 0);
  await page.fill('#w1-al-threshold', 'abc'); await click(page, 'Add rule'); assert.equal(ad.length, 0);
  await page.selectOption('#w1-al-metric-new', 'cpc'); await page.selectOption('#w1-al-cond', 'above'); await page.fill('#w1-al-threshold', '1,5'); await click(page, 'Add rule');
  await page.waitForSelector('#w1-al-panel [data-w1-al="Confirm"]');
  assert.deepEqual(acts(ad, 'prepare')[0].change, { type: 'add_alert_rule', alert: { metric: 'cpc', condition: 'above', threshold: 1.5 } });
  await click(page, 'Cancel'); assert.match(await msg(page), /Nothing was changed/); assert.equal(acts(ad, 'confirm').length, 0);
  await page.close();
});

test('the rule limit is kept on the screen; removing a rule, turning the digest off, clearing the numbers and Undo go through the Extras door with the exact change', { skip }, async () => {
  const L = LIST({ alerts: [{ metric: 'ctr', condition: 'below', threshold: 2 }, { metric: 'spend', condition: 'above', threshold: 50000 }] });
  const { page, ex, ad } = await openApp((b) => ({ json: b.action === 'list' ? L : b.action === 'prepare' ? PREP('Change shown.') : { ok: true } }), () => ({ json: {} }));
  await load(page); await shown(page);
  await page.fill('#w1-al-threshold', '3'); await click(page, 'Add rule'); assert.match(await msg(page), /most rules allowed/); assert.equal(ad.length, 0);
  const prepared = async (label, nth) => { await page.evaluate(([l, i]) => document.querySelectorAll('[data-w1-al="' + l + '"]')[i || 0].click(), [label, nth || 0]); await page.waitForSelector('#w1-al-panel [data-w1-al="Confirm"]'); return acts(ex, 'prepare').at(-1).change; };
  assert.deepEqual(await prepared('Remove', 1), { type: 'remove_alert_rule', alert: { metric: 'spend', condition: 'above', threshold: 50000 } });
  assert.deepEqual(await prepared('Turn it off'), { type: 'turn_off_digest' });
  assert.deepEqual(await prepared('Clear saved numbers'), { type: 'clear_metrics' });
  assert.deepEqual(await prepared('Undo last change'), { type: 'undo_last' });
  await click(page, 'Confirm'); await waitMsg(page, /Saved\./); assert.equal(acts(ex, 'confirm').length, 1);
  await page.close();
});

test('a confirm is sent once whatever the answer: refused, expired, lost connection and 429 each show a plain message and the token is never reused', { skip }, async () => {
  for (const ans of [{ json: { ok: false, code: 'changed_since_preview', message: 'x' } }, { json: { ok: false, code: 'expired', message: 'x' } }, { abort: true }, { status: 429, json: {} }]) {
    const { page, ad } = await openApp(() => ({ json: LIST() }), (b) => (b.action === 'prepare' ? { json: PREP('Change.') } : ans));
    await load(page); await shown(page);
    await page.fill('#w1-al-threshold', '3'); await click(page, 'Add rule'); await page.waitForSelector('#w1-al-panel [data-w1-al="Confirm"]');
    await click(page, 'Confirm'); await waitMsg(page, /nothing|Nothing|ran out|Too many|No answer/);
    await page.waitForTimeout(300);
    assert.equal(acts(ad, 'confirm').length, 1); assert.equal(await page.$('#w1-al-panel [data-w1-al="Confirm"]'), null);
    assert.equal(await page.$eval('#w1-al-msg', (e) => e.style.color !== ''), true);
    await page.close();
  }
});

test('a prepare without a preview or a token is refused on the screen; no body carries a seller id', { skip }, async () => {
  const { page, ex, ad } = await openApp(() => ({ json: LIST() }), (b) => ({ json: b.action === 'prepare' ? { ok: true } : {} }));
  await load(page); await shown(page);
  await page.fill('#w1-al-threshold', '3'); await click(page, 'Add rule'); await waitMsg(page, /Nothing was changed/);
  assert.equal(await page.$('#w1-al-panel [data-w1-al="Confirm"]'), null);
  assert.ok(ex.concat(ad).every((b) => !/seller|chat/i.test(Object.keys(b).join(','))));
  await page.close();
});

for (const theme of ['light', 'dark']) {
  for (const size of [{ width: 360, height: 800 }, { width: 1280, height: 900 }]) {
    test('alerts card (' + theme + ', ' + size.width + 'px): text and border contrast, targets at least 44 px, no sideways scroll', { skip }, async () => {
      const { page } = await openApp(() => ({ json: LIST() }), (b) => ({ json: PREP('Add the rule: spend above 5.', 'A visible warning.') }), size, theme);
      await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
      await load(page); await shown(page);
      await page.fill('#w1-al-threshold', '5'); await click(page, 'Add rule'); await page.waitForSelector('#w1-al-warning');
      await page.evaluate(() => { const m = document.getElementById('w1-al-msg'); m.textContent = 'A plain note.'; m.style.color = 'var(--w1-danger-text)'; });
      const r = await page.evaluate(() => {
        const cv = document.createElement('canvas'); cv.width = 1; cv.height = 1; const cx = cv.getContext('2d', { willReadFrequently: true });
        const rgba = (css) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = css; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3]]; };
        const bgOf = (el) => { for (let n = el; n; n = n.parentElement) { const c = rgba(getComputedStyle(n).backgroundColor); if (c[3] === 255) return c; } return rgba(getComputedStyle(document.body).backgroundColor); };
        const lum = (c) => { const f = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
        const ratio = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
        const txt = (e) => ratio(rgba(getComputedStyle(e).color), bgOf(e));
        const out = {};
        out.texts = Array.from(document.querySelectorAll('#w1-al-card div, #w1-al-card span, #w1-al-card label')).filter((e) => e.children.length === 0 && e.textContent.trim()).map(txt);
        out.warning = txt(document.getElementById('w1-al-warning')); out.msg = txt(document.getElementById('w1-al-msg'));
        const b = document.querySelector('[data-w1-al="Confirm"]'); out.btn = txt(b); out.edge = ratio(rgba(getComputedStyle(b).borderTopColor), bgOf(b.parentElement));
        const i = document.getElementById('w1-al-threshold'); out.inEdge = ratio(rgba(getComputedStyle(i).borderTopColor), bgOf(i.parentElement));
        out.heights = Array.from(document.querySelectorAll('#w1-al-card button, #w1-al-card select, #w1-al-card input[type="text"], #w1-al-card label')).map((e) => e.getBoundingClientRect().height);
        out.scroll = document.documentElement.scrollWidth <= window.innerWidth + 1;
        return out;
      });
      assert.ok(r.texts.every((x) => x >= 4.5), JSON.stringify(r)); assert.ok(r.warning >= 4.5 && r.msg >= 4.5 && r.btn >= 4.5, JSON.stringify(r));
      assert.ok(r.edge >= 3 && r.inEdge >= 3, JSON.stringify(r)); assert.ok(r.heights.every((h) => h >= 43.5) && r.scroll, JSON.stringify(r));
      await page.close();
    });
  }
}
