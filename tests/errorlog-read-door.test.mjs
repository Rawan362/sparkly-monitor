// Run with:  node --test tests/*.test.mjs
// The seller's own error log reads the Seller Error Log Reads door first (no context column), with the older direct read kept as the fallback.
// The door and the database are faked by the test (vm, no browser): nothing leaves the test.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
function blockOf(name) {
  const a = html.indexOf('// <' + name + ':js:start>');
  const b = html.indexOf('// <' + name + ':js:end>');
  assert.ok(a > 0 && b > a, name + ' block missing');
  return html.slice(a, b);
}
function grab(startText) {
  const a = html.indexOf(startText);
  assert.ok(a > 0, startText + ' missing');
  let depth = 0, i = html.indexOf('{', a);
  for (; i < html.length; i++) {
    if (html[i] === '{') depth++;
    else if (html[i] === '}' && --depth === 0) break;
  }
  return html.slice(a, i + 1);
}
const RENDER = grab('window.renderErrorLog = async function(');

test('the new code and this test file contain only ASCII characters', () => {
  const added = RENDER.split('\n').filter((l) => /door|W3-|w3ErrorLog/.test(l)).join('\n');
  const files = { block: blockOf('w3-errorlog-read-door'), added, test: fs.readFileSync(fileURLToPath(import.meta.url), 'utf8') };
  for (const [name, text] of Object.entries(files)) assert.equal([...text].filter((c) => c.charCodeAt(0) > 127).length, 0, name);
});

test('the older direct read is still in the file; the cache name is untouched; every inline script parses', () => {
  assert.ok(RENDER.includes("'system_errors?seller_id=eq.' + SELLER_CHAT_ID + '&select=source,error_message,context,created_at&order=created_at.desc&limit=100'"));
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/g)].filter((m) => !/type=["'](application\/json|application\/ld\+json|text\/template)/.test(m[1]));
  for (const m of scripts) new vm.Script(m[2]);
});

const ROW = { source: 'send', error_message: 'It failed', created_at: '2026-11-27T10:00:00Z' };
function world(over = {}) {
  const calls = { door: [], rest: [] };
  const box = { innerHTML: '' };
  const sandbox = {
    calls, box, SELLER_CHAT_ID: '111', window: {}, JSON, Date, Object, Promise, String, Array, Error, encodeURIComponent,
    document: { getElementById: () => box }, escapeHtml: (x) => String(x),
    getValidAuthToken: async () => (over.noLogin ? null : 'login-token')
  };
  sandbox.fetch = async (url, init) => {
    calls.door.push({ url, body: JSON.parse(init.body) });
    const a = over.door ? over.door() : { status: 503 };
    if (a.throws) throw new Error('network');
    return { ok: a.status === undefined || (a.status >= 200 && a.status < 300), status: a.status || 200, json: async () => a.body };
  };
  sandbox.sb = async (p) => { calls.rest.push(p); return [Object.assign({ context: { job: 'x' } }, ROW)]; };
  vm.createContext(sandbox);
  vm.runInContext(blockOf('w3-errorlog-read-door').replace(/\bconst /g, 'var ').replace(/\blet /g, 'var ') + '\n' + RENDER, sandbox);
  return sandbox;
}
const run = (w, code) => vm.runInContext(code, w);
const FALLBACKS = [
  ['503', { door: () => ({ status: 503, body: {} }) }], ['404', { door: () => ({ status: 404, body: {} }) }], ['502', { door: () => ({ status: 502, body: {} }) }],
  ['429', { door: () => ({ status: 429, body: {} }) }], ['not_available', { door: () => ({ body: { ok: false, error: 'not_available' } }) }],
  ['a network problem', { door: () => ({ throws: true }) }], ['no login on the device', { noLogin: true }]
];

test('the door rows are shown, the request has the login token, no seller id and no context column, and no direct read is made', async () => {
  const w = world({ door: () => ({ body: { ok: true, table: 'system_errors', count: 1, truncated: false, rows: [ROW] } }) });
  await run(w, 'window.renderErrorLog()');
  assert.equal(JSON.stringify(w.calls.door[0].body), JSON.stringify({ token: 'login-token', action: 'read', table: 'system_errors', select: ['source', 'error_message', 'created_at'], order: [{ column: 'created_at', dir: 'desc' }], limit: 100 }));
  assert.ok(w.calls.door[0].url.endsWith('/webhook/seller-error-log-reads'));
  assert.equal(w.calls.rest.length, 0);
  assert.ok(w.box.innerHTML.includes('It failed') && !w.box.innerHTML.includes('opacity'));
  assert.equal(run(w, 'window._errorLogRows.length'), 1);
});

test('an empty door answer shows the clean message (not the older read)', async () => {
  const w = world({ door: () => ({ body: { ok: true, rows: [] } }) });
  await run(w, 'window.renderErrorLog()');
  assert.equal(w.calls.rest.length, 0);
  assert.ok(w.box.innerHTML.includes('No errors logged'));
});

test('every way the door cannot answer runs the older direct read as before (with its context line)', async () => {
  for (const [name, over] of FALLBACKS) {
    const w = world(over);
    await run(w, 'window.renderErrorLog()');
    assert.equal(w.calls.rest.length, 1, name);
    assert.ok(w.box.innerHTML.includes('opacity'), name);
  }
});

test('a door refusal never falls back: the screen shows its own error, and the sign-in words for a login problem', async () => {
  for (const error of ['not_logged_in', 'no_seller', 'lookup_failed', 'read_failed', 'bad_column']) {
    const w = world({ door: () => ({ body: { ok: false, error } }) });
    await run(w, 'window.renderErrorLog()');
    assert.equal(w.calls.rest.length, 0, error);
    assert.ok(w.box.innerHTML.includes('Could not load the error log'), error);
    assert.ok(w.box.innerHTML.includes(error === 'not_logged_in' ? 'sign out and sign in again' : 'could not be read (' + error + ')'), error);
  }
});

test('after a 429 or 503 the door is left alone for 30 seconds; a refusal, 404 and 502 do not pause it', async () => {
  for (const status of [429, 503]) {
    const w = world({ door: () => ({ status, body: {} }) });
    await run(w, 'window.renderErrorLog()');
    await run(w, 'window.renderErrorLog()');
    assert.equal(w.calls.door.length, 1);
    assert.equal(w.calls.rest.length, 2);
    const left = run(w, 'w3ErrorLogPausedUntil') - Date.now();
    assert.ok(left > 25000 && left <= 30000);
  }
  for (const over of [{ door: () => ({ body: { ok: false, error: 'not_logged_in' } }) }, { door: () => ({ status: 404, body: {} }) }, { door: () => ({ status: 502, body: {} }) }]) {
    const w = world(over);
    await run(w, 'window.renderErrorLog()');
    assert.equal(run(w, 'w3ErrorLogPausedUntil'), 0);
  }
});
