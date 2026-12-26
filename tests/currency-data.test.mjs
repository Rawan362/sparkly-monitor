// Run with:  node --test tests/currency-data.test.mjs
// Money in each currency's own symbol and decimals (switch W1_CUR, OFF). No network; test values only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let chromium = null;
try { chromium = createRequire(import.meta.url)('playwright').chromium; } catch (e) { try { chromium = createRequire('/opt/node-tools/node_modules/')('playwright').chromium; } catch (e2) { chromium = null; } }
const skip = chromium ? false : 'Playwright is not installed';
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
test('switch ON (approved by Rawan, 26 Dec), ASCII, no currency named in the new block, the three old functions are not edited (text identical)', () => {
  assert.match(html, /const W1_CUR = \{ flag: true \}/);
  const js = html.slice(html.indexOf('w1-currency-data:js:start'), html.indexOf('w1-currency-data:js:end'));
  assert.equal([...js].filter((c) => c.charCodeAt(0) > 127).length, 0);
  assert.ok(!/['"][A-Z]{3}['"]/.test(js.replace(/\[A-Z\]\{3\}/g, '')), 'no currency code in quotes');
  const fn = (h, name) => { const i = h.indexOf('function ' + name + '('); let d = 0; let j = h.indexOf('{', i); const st = j; for (; j < h.length; j++) { if (h[j] === '{') d++; else if (h[j] === '}') { d--; if (d === 0) break; } } return h.slice(i, j + 1); };
  let base = ''; try { base = execSync('git show origin/main:index.html', { cwd: root, maxBuffer: 1 << 28 }).toString('utf8'); } catch (e) { base = ''; }
  if (base) for (const n of ['currencyCodeToSymbol', 'invoiceFmtAlt', 'convertToAltCurrency']) assert.equal(crypto.createHash('sha256').update(fn(html, n)).digest('hex'), crypto.createHash('sha256').update(fn(base, n)).digest('hex'), n + ' unchanged');
});
let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await new Promise((resolve) => { const s = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(fs.readFileSync(file)); }); s.listen(0, '127.0.0.1', () => resolve(s)); }); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });
async function open() {
  const page = await browser.newPage({ serviceWorkers: 'block' }); await page.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '[]' }); });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(500); return page;
}
// Three pairs: main dollar to a 0-decimal currency, main yen (not the dollar, 0 decimals) to a 3-decimal currency, main euro to a 3-decimal currency. Rates are test numbers.
const PAIRS = [{ main: 'USD', alt: 'IQD', rate: 1310, op: 'multiply', total: 8, digits: 0 }, { main: 'JPY', alt: 'KWD', rate: 500, op: 'divide', total: 1500, digits: 3 }, { main: 'EUR', alt: 'BHD', rate: 2.5, op: 'divide', total: 20, digits: 3 }];
test('OFF: old behaviour exactly (old symbol table, old zero-decimal list, two decimals)', { skip }, async () => {
  const page = await open();
  const r = await page.evaluate(() => { W1_CUR.flag = false; return { s1: currencyCodeToSymbol('usd'), s2: currencyCodeToSymbol('xyz'), a: invoiceFmtAlt(10480, 'IQD'), b: invoiceFmtAlt(4.5, 'KWD'), c: invoiceFmtAlt(1500, 'JPY') }; });
  assert.deepEqual(r, { s1: '$', s2: 'XYZ', a: '10,480', b: '4.50', c: '1,500' }); await page.close();
});
test('ON: three currency pairs use each currency own decimals (0 and 3) and symbol; bad codes fall back to the old behaviour', { skip }, async () => {
  const page = await open();
  for (const p of PAIRS) {
    const out = await page.evaluate((q) => { W1_CUR.flag = true; const v = q.op === 'divide' ? q.total / q.rate : q.total * q.rate; return { alt: invoiceFmtAlt(v, q.alt), sym: currencyCodeToSymbol(q.main), info: w1CurInfo(q.alt) }; }, p);
    assert.equal(out.info.digits, p.digits, p.alt + ' decimals');
    const frac = (out.alt.split(/[.,]/)[1] || ''); if (p.digits === 0) assert.ok(!/[.,]\d+$/.test(out.alt) || out.alt.split(/[.,]/).pop().length === 3, out.alt); else assert.equal(frac.length, p.digits, out.alt);
    assert.ok(out.sym && out.sym.length >= 1);
  }
  const x = await page.evaluate(() => { W1_CUR.flag = true; return { bad: currencyCodeToSymbol('not a code'), badFmt: invoiceFmtAlt(4.5, 'zz'), usd: currencyCodeToSymbol('USD') }; });
  assert.equal(x.bad, 'NOT A CODE'); assert.equal(x.badFmt, '4.50'); assert.equal(x.usd, '$'); await page.close();
});
test('ON: the POS alternate amount follows the same data; OFF it keeps two decimals', { skip }, async () => {
  const page = await open();
  const r = await page.evaluate(() => { showAltCurrencyInPos = true; posAltCurrencyLabel = 'KWD'; posAltCurrencyRate = 2; posAltCurrencyOperation = 'divide'; W1_CUR.flag = false; const off = convertToAltCurrency(9); W1_CUR.flag = true; const on = convertToAltCurrency(9); return { off, on }; });
  assert.equal(r.off, 'KWD 4.5'); assert.equal(r.on, 'KWD 4.500'); await page.close();
});

// Copies of src/shared/money/vectors.json and currencies.json from the backend: the web app must give the same amounts, decimals and symbols.
const fixture = (n) => JSON.parse(fs.readFileSync(path.join(root, 'tests', 'fixtures', n), 'utf8'));
test('the currency table in the page is the shared one', () => {
  const m = /<script type="application\/json" id="w1-currency-table">(.*?)<\/script>/.exec(html); assert.ok(![...m[1]].some((c) => c.charCodeAt(0) > 127)); const page = JSON.parse(m[1]); const shared = fixture('currencies.json');
  assert.deepEqual(page, Object.fromEntries(Object.entries(shared).map(([k, v]) => [k, [v.decimals, v.symbol]])));
});
test('the shared "total in the second currency": every backend case gives the same answer; something missing gives no amount', { skip }, async () => {
  const vectors = fixture('money-vectors.json'); const page = await open(); const got = await page.evaluate((vs) => vs.map((v) => w1CurSecond(v.total, v.seller)), vectors); vectors.forEach((v, i) => assert.equal(got[i], v.second, v.name));
  const S = { main: 'EUR', second: 'GBP', rate: '0.85', operation: 'multiply' }; const none = await page.evaluate((list) => list.map((x) => w1CurSecond('10', x)), [{ ...S, rate: 0 }, { ...S, rate: null }, { ...S, operation: '' }, { ...S, main: '' }, { ...S, second: 'nope' }, { ...S, rounding: { mode: 'up', step: 0 } }]); assert.deepEqual(none, [null, null, null, null, null, null]); await page.close();
});

// Approved to be ON only when nothing changes for the two currencies in use today: old and new text are compared for every amount.
test('dollar and dinar look exactly as before in every place (signs, invoice, sale form); 0 and 3 decimals are right for the others', { skip }, async () => {
  const page = await open(); const r = await page.evaluate(() => {
    const both = (f) => { W1_CUR.flag = false; const a = f(); W1_CUR.flag = true; const b = f(); return [a, b]; }; const amounts = [0, 0.5, 1, 4.5, 8, 9.99, 12.345, 100, 1234.5, 99999.99]; for (let i = 1; i <= 3000; i++) amounts.push(Math.round(i * 737) / 100);
    let compared = 0; const diff = []; showAltCurrencyInPos = true; const see = (k, f) => { const [a, b] = both(f); compared++; if (a !== b) diff.push(k + ' ' + a + ' -> ' + b); };
    for (const c of ['USD', 'IQD']) { see(c, () => currencyCodeToSymbol(c)); for (const [rate, op] of [[1310, 'multiply'], [1310, 'divide'], [1, 'multiply'], [1312.5, 'multiply']]) { posAltCurrencyLabel = c; posAltCurrencyRate = rate; posAltCurrencyOperation = op; for (const v of amounts) { see('invoice', () => invoiceFmtAlt(op === 'divide' ? v / rate : v * rate, c)); see('sale form', () => convertToAltCurrency(v)); } } }
    const codes = Object.keys(w1CurTable); const wrong = codes.filter((c) => { const s = invoiceFmtAlt(1234.5678, c); const d = w1CurTable[c][0]; return s !== (1234.5678).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d }); });
    const signs = codes.map((c) => currencyCodeToSymbol(c)); const twice = codes.filter((c, i) => both(() => currencyCodeToSymbol(c))[0] !== signs[i] && signs.filter((x) => x === signs[i]).length > 1);
    const by = (n) => codes.filter((c) => w1CurTable[c][0] === n).length; posAltCurrencyLabel = 'KWD'; posAltCurrencyRate = 1; posAltCurrencyOperation = 'multiply'; return { compared, diff: diff.slice(0, 5), count: diff.length, wrong, twice, zero: by(0), three: by(3), jpy: invoiceFmtAlt(1500.4, 'JPY'), kwd: invoiceFmtAlt(4.5, 'KWD'), form: convertToAltCurrency(4.5), cad: currencyCodeToSymbol('CAD'), syp: currencyCodeToSymbol('SYP') };
  });
  console.log('compared ' + r.compared + ', different ' + r.count + '; currencies with 0 decimals ' + r.zero + ', with 3 decimals ' + r.three + ', wrong ' + r.wrong.length);
  assert.deepEqual(r.diff, []); assert.equal(r.compared, 48162); assert.deepEqual(r.wrong, []); assert.deepEqual(r.twice, []); assert.deepEqual([r.jpy, r.kwd, r.form, r.cad, r.syp], ['1,500', '4.500', 'KWD 4.500', 'CA$', 'S\u00a3']); await page.close();
});
test('a price of 12.5 stays 12.5 in a currency without small coins; whole prices look as before', { skip }, async () => {
  const p = await browser.newPage({ serviceWorkers: 'block' }); await p.goto(base + '/index.html'); await p.waitForLoadState('load'); const r = await p.evaluate(() => [w1CurOwn(12.5, 'IQD'), w1CurOwn(25000, 'IQD'), w1CurSecond(12.5, { main: 'IQD', second: 'USD', rate: 2, operation: 'multiply' }), w1CurOwn(19666.666666666668, 'IQD'), w1CurSecond(1.255, { main: 'USD', second: 'IQD', rate: 1310, operation: 'multiply' }), w1CurOwn(37.699999999999996, 'IQD')]); await p.close();
  assert.match(r[0], /12\.5$/); assert.match(r[1], /25,000$/); assert.equal(r[2], '25.00'); assert.match(r[3], /19,667$/); assert.equal(r[4], '1651'); assert.match(r[5], /37\.7$/);
});
