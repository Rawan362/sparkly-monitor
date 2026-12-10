// Run with:  node --test tests/inbox-select.test.mjs
// Inbox window: select and delete, the same way as the Notifications window (trash icon in the header, Select all, Delete, Cancel, a checkbox on
// every item), with a confirm box that says how many items and that it cannot be undone. The door and the Inbox read door are faked by the test:
// nothing leaves the test; the token is a made-up word; the questions are made-up words.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let chromium = null;
try { chromium = createRequire(import.meta.url)('playwright').chromium; } catch (e) {
  try { chromium = createRequire('/opt/node-tools/node_modules/')('playwright').chromium; } catch (e2) { chromium = null; }
}
const skip = chromium ? false : 'Playwright is not installed';
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const sha = (a, b) => { const i = html.indexOf(a); const j = html.indexOf(b, i) + b.length; return crypto.createHash('sha256').update(html.slice(i, j)).digest('hex').slice(0, 16); };

test('this file and the new blocks are ASCII; no innerHTML, storage or direct table write in the new code; the only door action is deleteInbox, to the Seller Inbox Delete door path', () => {
  assert.ok(html.includes("const SELLER_INBOX_DELETE_URL = 'https://sparklly.site/webhook/seller-inbox-delete';"));
  assert.equal([...fs.readFileSync(fileURLToPath(import.meta.url), 'utf8')].filter((c) => c.charCodeAt(0) > 127).length, 0);
  for (const k of ['js', 'css']) {
    const a = html.indexOf('w1-inbox-select:' + k + ':start'); const b = html.indexOf('w1-inbox-select:' + k + ':end');
    assert.ok(a > 0 && b > a, k);
    const block = html.slice(a, b);
    assert.ok(!/[^\x00-\x7f]/.test(block), k + ' ASCII');
    if (k === 'js') {
      assert.ok(!/innerHTML|localStorage|sessionStorage|console\.|\/rest\/v1\/|SUPABASE_ANON_KEY|seller_id|SELLER_CHAT_ID/.test(block));
      assert.deepEqual([...new Set((block.match(/action: '[A-Za-z]+'/g) || []))], ["action: 'deleteInbox'"]);
    }
  }
  assert.ok(Number((fs.readFileSync(path.join(root, 'sw.js'), 'utf8').match(/sparkly-shell-v(\d+)'/) || [])[1]) >= 344);
});

test('the Notifications window is byte for byte what it was: its screen, its styles, its code and its door block', () => {
  assert.equal(sha('<div id="seller-notifications-tab-content"', '<div id="test-mode-tab-content"'), 'd22c29c4453f77f8');
  assert.equal(sha('  /* \u2550\u2550\u2550 NOTIFICATIONS \u2550\u2550\u2550 */', '.notification-item-delete-btn {'), 'eef384e71838c738');
  assert.equal(sha('async function loadNotifications() {', 'window.deleteSelectedNotifications = async function() {'), '32048432b7855835');
  assert.equal(sha('<!-- w1-notifications-door:js:start -->', '<!-- w1-notifications-door:js:end -->'), '38efcc83e641bda9');
});

function makeServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0];
      const file = path.join(root, f);
      if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' });
      res.end(fs.readFileSync(file));
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}
let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await makeServer(); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

const Q = (n) => ({ id: 100 + n, phone_number: '9647000000' + n, question: 'Question number ' + n, kind: 'question', status: 'pending', department: 'manager', created_at: '2030-01-01T00:00:00Z' });
const T = 'made-up-token';
async function open(ctl, size, theme) {
  ctl = Object.assign({ n: 3, door: (b) => ({ status: 200, json: { ok: true, deleted: b.ids.length, undoId: 'u1' } }) }, ctl || {});
  const door = []; const ndoor = []; const direct = []; const state = { rows: [], reads: [] };
  for (let i = 1; i <= ctl.n; i++) state.rows.push(Q(i));
  const page = await browser.newPage({ viewport: size || { width: 420, height: 900 } });
  await page.route('**/*', (route) => {
    const u = route.request().url(); const m = route.request().method();
    if (u.startsWith(base)) return route.continue();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (m === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    const json = (status, obj) => route.fulfill({ status, contentType: 'application/json', headers: h, body: JSON.stringify(obj) });
    if (/\/webhook\/seller-inbox-read$/.test(u)) { const b = JSON.parse(route.request().postData() || '{}'); state.reads.push(b.action + (b.id !== undefined ? ':' + b.id : ''));
      if (b.action === 'notifications' && state.notifs) return json(200, { ok: true, notifications: state.notifs });
      if (b.action === 'question' && state.qa) { const x = state.qa[String(b.id)]; return x ? json(x.status || 200, x.json) : json(200, { ok: false, error: 'no_question' }); }
      return json(200, b.action === 'inboxList' ? { ok: true, questions: state.rows } : { ok: true }); }
    if (/\/webhook\/seller-inbox-delete$/.test(u)) {
      const b = JSON.parse(route.request().postData() || '{}'); door.push(b);
      const a = ctl.door(b, state);
      if (a === 'abort') return route.abort();
      if (a.after) a.after(state, b);
      return a.raw !== undefined ? route.fulfill({ status: a.status || 200, contentType: 'text/plain', headers: h, body: a.raw }) : json(a.status || 200, a.json);
    }
    if (/\/webhook\/seller-notifications$/.test(u)) { ndoor.push(JSON.parse(route.request().postData() || '{}')); return json(200, { ok: true, count: 2, undoId: 'u9' }); }
    if (m !== 'GET' && /\/rest\/v1\//.test(u)) { direct.push({ method: m, url: u }); return route.fulfill({ status: 204, headers: h, body: '' }); }
    return json(200, []);
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(800);
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      await page.evaluate(([th, fl]) => {
        SELLER_CHAT_ID = 'web_s1'; window.getValidAuthToken = async () => 'made-up-token';
        const l = document.getElementById('login-overlay'); if (l) l.remove(); document.querySelectorAll('[id*="land"], [class*="land-"]').forEach((el) => { el.style.display = 'none'; });
        document.getElementById('app').style.display = 'flex'; if (th) document.documentElement.setAttribute('data-theme', th);
        document.getElementById('chats-tab-content').style.display = 'none';
        window.checkInboxDot = async () => {}; W1_IB.flag = !!fl;
      }, [theme || '', ctl.flag !== false]);
      break;
    } catch (e) { if (attempt === 5) throw e; await page.waitForTimeout(500); }
  }
  await page.evaluate(() => openSellerInbox());
  await page.waitForSelector('#inbox-list .inbox-item');
  return { page, door, ndoor, direct, state, ctl };
}
const tap = (page, sel) => page.evaluate((q) => document.querySelector(q).click(), sel);
const shown = (page, sel) => page.evaluate((q) => { const e = document.querySelector(q); return !!(e && getComputedStyle(e).display !== 'none' && e.getClientRects().length); }, sel);
const note = (page) => page.evaluate(() => { const b = document.getElementById('w1-nf-note'); return b && b.style.display !== 'none' ? document.getElementById('w1-nf-note-msg').textContent : ''; });
const checked = (page) => page.$$eval('#inbox-list .inbox-item-checkbox', (b) => b.map((c) => c.checked));

test('the Inbox as before: items open their detail on a tap, no select row, and the trash icon sits where the empty space was', { skip }, async () => {
  const { page } = await open();
  assert.equal(await page.$$eval('#inbox-list .inbox-item', (n) => n.length), 3);
  assert.equal(await shown(page, '#inbox-select-row'), false);
  assert.equal(await page.$eval('#inbox-select-btn', (b) => b.title), 'Select multiple to delete');
  assert.equal(await page.$$eval('#inbox-list .inbox-item-checkbox', (c) => c.filter((x) => x.getClientRects().length).length), 0, 'checkboxes are hidden outside select mode');
  await page.evaluate(() => document.querySelector('#inbox-list .inbox-item').click());
  assert.equal(await shown(page, '#inbox-detail'), true, 'a tap still opens the item');
  await page.close();
});

test('switch OFF (as shipped): the Inbox is exactly as before: no trash icon, no select row, no checkboxes, a tap opens the item, nothing is sent', { skip }, async () => {
  assert.match(html, /const W1_IB = \{ flag: false,/);
  const { page, door, ndoor } = await open({ flag: false });
  assert.equal(await page.$('#inbox-select-btn'), null); assert.equal(await page.$('#inbox-select-row'), null); assert.equal(await page.$$eval('#inbox-list .inbox-item-checkbox', (c) => c.length), 0);
  assert.equal(await page.$$eval('#inbox-list .inbox-item .w1ib-body', (c) => c.length), 0, 'the items are not rebuilt');
  await page.evaluate(() => document.querySelector('#inbox-list .inbox-item').click());
  assert.equal(await shown(page, '#inbox-detail'), true);
  assert.deepEqual(door, []); assert.deepEqual(ndoor, []);
  await page.close();
});

test('select mode: the trash icon enters it, a tap selects and marks an item (and does not open it), Select all, Delete off until something is selected, Cancel leaves it', { skip }, async () => {
  const { page, door } = await open();
  await tap(page, '#inbox-select-btn');
  assert.equal(await shown(page, '#inbox-select-row'), true);
  assert.equal(await page.$eval('#inbox-delete-selected-btn', (b) => b.disabled), true);
  assert.equal(await page.$$eval('#inbox-list .inbox-item-checkbox', (c) => c.filter((x) => x.getClientRects().length).length), 3);
  await page.click('#inbox-list .inbox-item:nth-child(2) .w1ib-body');
  assert.deepEqual(await checked(page), [false, true, false]);
  assert.equal(await page.$eval('#inbox-list .inbox-item:nth-child(2)', (e) => e.classList.contains('w1ib-selected')), true, 'a selected item is marked');
  assert.equal(await shown(page, '#inbox-detail'), false, 'a tap in select mode does not open the item');
  assert.equal(await page.$eval('#inbox-delete-selected-btn', (b) => b.disabled), false);
  await page.click('#inbox-list .inbox-item:nth-child(2) .inbox-item-checkbox');
  assert.deepEqual(await checked(page), [false, false, false]); assert.equal(await page.$eval('#inbox-delete-selected-btn', (b) => b.disabled), true);
  await page.click('#inbox-select-all-label');
  assert.deepEqual(await checked(page), [true, true, true]); assert.equal(await page.$$eval('#inbox-list .w1ib-selected', (e) => e.length), 3);
  await page.click('#inbox-select-all-label');
  assert.deepEqual(await checked(page), [false, false, false]);
  await page.click('#inbox-list .inbox-item:nth-child(1) .w1ib-body'); await tap(page, '#inbox-cancel-select-btn');
  assert.equal(await shown(page, '#inbox-select-row'), false); assert.deepEqual(await checked(page), [false, false, false]);
  assert.equal(await page.$$eval('#inbox-list .inbox-item-checkbox', (c) => c.filter((x) => x.getClientRects().length).length), 0);
  assert.deepEqual(door, []);
  await page.close();
});

test('delete asks first with the exact count and "cannot be undone"; Cancel sends nothing; Confirm sends the ids once with the login only, then the list reloads and select mode closes', { skip }, async () => {
  const { page, door, direct, state } = await open({ door: (b, s) => ({ json: { ok: true, deleted: b.ids.length, undoId: 'u1' }, after: (st) => { st.rows = st.rows.filter((r) => !b.ids.includes(String(r.id))); } }) });
  await tap(page, '#inbox-select-btn');
  await page.click('#inbox-list .inbox-item:nth-child(1) .w1ib-body');
  await tap(page, '#inbox-delete-selected-btn');
  assert.equal(await shown(page, '#w1ib-confirm'), true);
  assert.equal(await page.$eval('#w1ib-text', (e) => e.textContent), '1 item will be deleted. This cannot be undone.');
  assert.deepEqual(door, [], 'nothing is sent before Confirm');
  await tap(page, '#w1ib-cancel');
  assert.equal(await shown(page, '#w1ib-confirm'), false); assert.deepEqual(door, []); assert.deepEqual(await checked(page), [true, false, false], 'the selection is kept');
  await page.click('#inbox-list .inbox-item:nth-child(3) .w1ib-body'); await tap(page, '#inbox-delete-selected-btn');
  assert.equal(await page.$eval('#w1ib-text', (e) => e.textContent), '2 items will be deleted. This cannot be undone.');
  await page.evaluate(() => { const b = document.getElementById('w1ib-go'); b.click(); b.click(); });
  await page.waitForFunction(() => document.querySelectorAll('#inbox-list .inbox-item').length === 1);
  assert.deepEqual(door, [{ token: T, action: 'deleteInbox', ids: ['101', '103'] }], 'one call, the ids, the login only');
  assert.deepEqual(direct, [], 'no direct write');
  assert.equal(await note(page), 'Inbox items deleted.');
  assert.equal(await shown(page, '#inbox-select-row'), false); assert.equal(await shown(page, '#w1ib-confirm'), false);
  assert.equal(state.rows.length, 1);
  await page.close();
});

test('everything selected clears the whole list and says it is empty in the Inbox\'s own words', { skip }, async () => {
  const { page, door } = await open({ door: (b) => ({ json: { ok: true, deleted: b.ids.length }, after: (st) => { st.rows = []; } }) });
  await tap(page, '#inbox-select-btn'); await page.click('#inbox-select-all-label'); await tap(page, '#inbox-delete-selected-btn');
  assert.equal(await page.$eval('#w1ib-text', (e) => e.textContent), '3 items will be deleted. This cannot be undone.');
  await tap(page, '#w1ib-go');
  await page.waitForSelector('#inbox-empty-msg');
  assert.match(await page.$eval('#inbox-empty-msg', (e) => e.textContent), /Nothing waiting/);
  assert.deepEqual(door[0].ids, ['101', '102', '103']);
  await page.close();
});

const FAILS = [
  ['door off (503)', () => ({ status: 503, json: { ok: false } }), /^Deleting is not available yet\. Nothing was deleted\.$/],
  ['door says not available', () => ({ json: { ok: false, code: 'not_available' } }), /^Deleting is not available yet\. Nothing was deleted\.$/],
  ['too many tries (429)', () => ({ status: 429, json: { ok: false } }), /^Too many tries\. Please try again in a moment\.$/],
  ['connection lost', () => 'abort', /^Could not reach the server\. Nothing was deleted\.$/],
  ['not an answer we can read', () => ({ raw: 'not json' }), /^The server answered in a way we could not read\. Nothing was deleted\.$/],
  ['not logged in', () => ({ json: { ok: false, code: 'not_logged_in' } }), /^Please sign out and sign in again, then try once more\.$/],
  ['too many selected', () => ({ json: { ok: false, code: 'too_many' } }), /^Too many at once\. Select 500 or fewer and try again\.$/],
  ['the door\'s own reason', () => ({ json: { ok: false, code: 'weird', message: 'This item is locked by another job.' } }), /^This item is locked by another job\.$/],
  ['no reason given', () => ({ json: { ok: false } }), /^We could not delete them\. Nothing was deleted\.$/]
];
test('every failure shows its own plain reason, keeps the selection and the list, and writes nothing the older way', { skip }, async () => {
  for (const [name, door, re] of FAILS) {
    const { page, direct } = await open({ door });
    await tap(page, '#inbox-select-btn'); await page.click('#inbox-list .inbox-item:nth-child(1) .w1ib-body'); await tap(page, '#inbox-delete-selected-btn'); await tap(page, '#w1ib-go');
    await page.waitForFunction(() => { const b = document.getElementById('w1-nf-note'); return b && b.style.display !== 'none' && b.textContent.length > 0; });
    assert.match(await note(page), re, name);
    assert.equal(await shown(page, '#w1ib-confirm'), false, name);
    assert.deepEqual(await checked(page), [true, false, false], name + ': the selection is kept');
    assert.equal(await page.$$eval('#inbox-list .inbox-item', (n) => n.length), 3, name);
    assert.deepEqual(direct, [], name);
    await page.close();
  }
});

test('an item that is already gone: nothing is deleted, the reason is plain and the list is refreshed', { skip }, async () => {
  const { page } = await open({ door: () => ({ json: { ok: false, code: 'no_question', message: 'x' }, after: (st) => { st.rows = st.rows.slice(1); } }) });
  await tap(page, '#inbox-select-btn'); await page.click('#inbox-list .inbox-item:nth-child(1) .w1ib-body'); await tap(page, '#inbox-delete-selected-btn'); await tap(page, '#w1ib-go');
  await page.waitForFunction(() => document.querySelectorAll('#inbox-list .inbox-item').length === 2);
  assert.equal(await note(page), 'One of these items is no longer in your Inbox. Nothing was deleted. The list was refreshed.');
  await page.close();
});

test('leaving the Inbox or opening an item leaves select mode; the Notifications window and its door are not touched by the Inbox code', { skip }, async () => {
  const { page, door } = await open();
  await tap(page, '#inbox-select-btn'); await page.evaluate(() => closeSellerInbox());
  assert.equal(await shown(page, '#inbox-select-row'), false);
  await page.evaluate(() => openSellerInbox()); await page.waitForSelector('#inbox-list .inbox-item');
  assert.equal(await shown(page, '#inbox-select-row'), false); assert.equal(await page.$$eval('#inbox-list .inbox-item-checkbox', (c) => c.filter((x) => x.getClientRects().length).length), 0);
  await tap(page, '#inbox-select-btn'); await page.evaluate(() => openInboxDetail({ id: 1, phone_number: '1', question: 'q', kind: 'question', status: 'pending' }));
  assert.equal(await shown(page, '#inbox-select-row'), false);
  const n = await page.evaluate(() => ({ btn: !!document.getElementById('notifications-select-btn'), row: !!document.getElementById('notifications-select-row'), inboxIds: document.querySelectorAll('#seller-notifications-tab-content [id^="inbox-"]').length, w1ib: document.querySelectorAll('#seller-notifications-tab-content [id^="w1ib-"]').length }));
  assert.deepEqual(n, { btn: true, row: true, inboxIds: 0, w1ib: 0 });
  assert.deepEqual(door, []);
  await page.close();
});

const NOTE = (id, qid, type) => ({ id, type: type || 'customer_question', title: 'Title ' + id, message: 'Message ' + id, is_read: false, created_at: '2030-01-01T00:00:00Z', question_id: qid });
async function showNotifs(page) { await page.evaluate(() => { document.getElementById('seller-notifications-tab-content').style.display = 'flex'; }); await page.evaluate(() => { loadNotifications(); }); }
test('a notification whose Inbox card was deleted is hidden; answered, still-open, unclear and other notifications stay; with the switch off nothing is hidden and no extra read is made', { skip }, async () => {
  const notifs = [NOTE(1, 101), NOTE(2, 555), NOTE(3, 556), NOTE(4, 557), NOTE(5, 558), NOTE(6, null, 'daily_summary')];
  const qa = { '556': { json: { ok: true, question: { id: 556, status: 'answered' } } }, '557': { json: { ok: false, error: 'weird_code' } }, '558': { status: 503, json: { ok: false } } };
  const { page, state } = await open({ n: 1 }); state.notifs = notifs; state.qa = qa;
  await showNotifs(page); await page.waitForFunction(() => document.querySelectorAll('#notifications-list .notification-item').length > 0);
  await page.waitForFunction(() => !document.querySelector('[data-w1qid="555"]'));
  const ids = await page.$$eval('#notifications-list .notification-item', (e) => e.map((x) => x.getAttribute('data-id')));
  assert.deepEqual(ids, ['1', '3', '4', '5', '6'], 'only the gone one (555) is hidden');
  assert.ok(!state.reads.includes('question:101'), 'a card that is still open is not asked about');
  // switch off: nothing hidden, no question reads, no marker added
  const off = await open({ n: 1, flag: false }); off.state.notifs = notifs; off.state.qa = qa;
  await showNotifs(off.page); await off.page.waitForFunction(() => document.querySelectorAll('#notifications-list .notification-item').length === 6);
  await off.page.waitForTimeout(500);
  assert.equal(await off.page.$$eval('#notifications-list [data-w1qid]', (e) => e.length), 0);
  assert.deepEqual(off.state.reads.filter((x) => /^question/.test(x)), []);
  await page.close(); await off.page.close();
});
test('when every notification card is gone the list says there is nothing here; a door that is off hides nothing', { skip }, async () => {
  const { page, state } = await open({ n: 1 }); state.notifs = [NOTE(1, 700), NOTE(2, 701)]; state.qa = {};
  await showNotifs(page); await page.waitForFunction(() => !!document.getElementById('notifications-empty-msg'));
  assert.match(await page.$eval('#notifications-empty-msg', (e) => e.textContent), /^Nothing here yet/);
  await page.close();
  const b = await open({ n: 1 }); b.state.notifs = [NOTE(1, 700), NOTE(2, 701)]; b.state.qa = { '700': { status: 503, json: {} }, '701': { status: 404, json: {} } };
  await showNotifs(b.page); await b.page.waitForFunction(() => document.querySelectorAll('#notifications-list .notification-item').length === 2); await b.page.waitForTimeout(500);
  assert.equal(await b.page.$$eval('#notifications-list .notification-item', (e) => e.length), 2); await b.page.close();
});

test('the bell dot follows the filtered list: off when every unread notification is about a deleted card, on when a real one remains, untouched when unsure or the switch is off', { skip }, async () => {
  const dotOn = (page) => page.evaluate(() => document.getElementById('bc-notifications-dot').classList.contains('has-pending'));
  const run = async (opts, notifs, qa, flag) => {
    const o = await open({ n: 1, flag }); o.state.notifs = notifs; o.state.qa = qa;
    await o.page.evaluate((hasUnread) => { window.w3DotsGet = async () => ({ notifications: hasUnread }); document.getElementById('bc-notifications-dot').classList.remove('has-pending'); }, true);
    await o.page.evaluate(() => { checkNotificationsDot(); }); await o.page.waitForTimeout(900);
    return o;
  };
  // only a gone card: dot off
  let o = await run({}, [NOTE(1, 555), NOTE(2, 556)], {}, true); assert.equal(await dotOn(o.page), false, 'all gone'); await o.page.close();
  // a gone card and an unread plain notification: dot stays
  o = await run({}, [NOTE(1, 555), NOTE(2, null, 'daily_summary')], {}, true); assert.equal(await dotOn(o.page), true, 'a real one remains'); await o.page.close();
  // a card that is still open: dot stays
  o = await run({}, [NOTE(1, 101)], {}, true); assert.equal(await dotOn(o.page), true, 'open card'); await o.page.close();
  // unsure (door refuses): dot stays
  o = await run({}, [NOTE(1, 555)], { '555': { json: { ok: false, error: 'weird_code' } } }, true); assert.equal(await dotOn(o.page), true, 'refused'); await o.page.close();
  // switch off: dot exactly as the older code left it, no extra reads
  o = await run({}, [NOTE(1, 555)], {}, false); assert.equal(await dotOn(o.page), true, 'switch off'); assert.deepEqual(o.state.reads.filter((r) => /^(notifications|question)/.test(r)), []); await o.page.close();
});

test('the Notifications window still deletes the way it did: select mode, Delete and the door call are unchanged', { skip }, async () => {
  const { page, ndoor } = await open();
  await page.evaluate(() => {
    window.loadNotifications = async () => {}; window.checkNotificationsDot = async () => {};
    const list = document.getElementById('notifications-list'); list.innerHTML = '<input type="checkbox" class="notification-item-checkbox" data-id="21" checked><input type="checkbox" class="notification-item-checkbox" data-id="22" checked>';
    enterNotificationsSelectMode();
  });
  assert.equal(await shown(page, '#notifications-select-row'), false, 'its select row is inside its own hidden panel');
  await page.evaluate(() => deleteSelectedNotifications());
  assert.deepEqual(ndoor, [{ token: T, action: 'deleteSelected', ids: [21, 22] }]);
  assert.equal(await note(page), 'Notifications deleted.');
  await page.close();
});

for (const theme of ['light', 'dark']) for (const size of [{ width: 360, height: 800 }, { width: 1280, height: 800 }]) {
  test('layout (' + theme + ', ' + size.width + 'px): header icon, select row, marked items and the confirm box fit, no sideways scroll, Confirm and Cancel are 44 px', { skip }, async () => {
    const { page } = await open({}, size, theme);
    await tap(page, '#inbox-select-btn'); await page.click('#inbox-select-all-label'); await tap(page, '#inbox-delete-selected-btn');
    const r = await page.evaluate(() => {
      const box = (s) => { const e = document.querySelector(s); const b = e.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom, w: b.width, h: b.height }; };
      const vw = document.documentElement.clientWidth;
      return { vw, sx: document.documentElement.scrollWidth > vw + 1, sel: box('#inbox-select-btn'), row: box('#inbox-select-row'), card: box('#w1ib-confirm .w1ib-box'), yes: box('#w1ib-go'), no: box('#w1ib-cancel'),
        selected: document.querySelectorAll('#inbox-list .w1ib-selected').length, bg: getComputedStyle(document.querySelector('#inbox-list .w1ib-selected')).backgroundColor };
    });
    assert.equal(r.sx, false);
    for (const k of ['sel', 'row', 'card']) assert.ok(r[k].l >= -0.5 && r[k].r <= r.vw + 0.5, k + ' inside the screen ' + JSON.stringify(r[k]));
    assert.ok(r.yes.h >= 43.5 && r.no.h >= 43.5 && r.yes.w >= 43.5, 'big buttons');
    assert.equal(r.selected, 3); assert.notEqual(r.bg, 'rgba(0, 0, 0, 0)');
    await page.close();
  });
}
