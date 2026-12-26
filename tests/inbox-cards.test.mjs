// Run with:  node --test tests/closed-tables.test.mjs
// Closed tables, behind switch W1_CT (OFF): with it on no table address leaves the app. The server pages are faked; test data only.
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
let server; let browser; let base;
test.before(async () => { if (!chromium) return; server = await new Promise((resolve) => { const s = http.createServer((req, res) => { const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]; const file = path.join(root, f); if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(fs.readFileSync(file)); }); s.listen(0, '127.0.0.1', () => resolve(s)); }); base = 'http://127.0.0.1:' + server.address().port; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });


const TABLES = /rest\/v1\/(pending_questions|rule_resolutions|seller_learned_answers)/;
const Q = { id: 7, phone_number: '100', question: 'Test question', department: 'sales', meta: { breaks: [{ id: '00000000-0000-4000-8000-000000000001', topic: 'Test topic' }, { id: 5, topic: '' }] } };
async function open(on, o) {
  o = o || {}; const calls = []; const dialogs = []; const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } }); page.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
  await page.route('**/*', (route) => {
    const q = route.request(); const u = q.url(); if (u.startsWith(base)) return route.continue(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }; if (q.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h }); const json = (s, x) => route.fulfill({ status: s, contentType: 'application/json', headers: h, body: JSON.stringify(x) });
    const t = TABLES.exec(u); if (t) { if (q.method() !== 'GET') calls.push([t[1], JSON.parse(q.postData())]); return json(200, []); } const d = /\/webhook\/([a-z-]+)$/.exec(u); if (!d || !['seller-inbox-cards', 'answer-inbox-question'].includes(d[1])) return json(200, []);
    const b = JSON.parse(q.postData()); if (!b.token && d[1] === 'seller-inbox-cards') return json(200, { ok: false, error: 'not_logged_in' }); calls.push([d[1], b]); const a = d[1] === 'seller-inbox-cards' ? o.cards : o.send; if (a === 'lost') return route.abort('connectionreset'); if (typeof a === 'number') return json(a, {}); return json(200, a || (d[1] === 'seller-inbox-cards' ? { ok: true, count: 1, undoId: 'undo-test-1' } : { success: true }));
  });
  await page.goto(base + '/index.html'); await page.waitForLoadState('load'); await page.waitForTimeout(400);
  await page.evaluate(([f, q]) => { SELLER_CHAT_ID = 'web_s1'; window.getValidAuthToken = async () => 'test-token'; W1_IC.flag = f; inboxCurrentQuestion = q; agentScope = 'all'; window.timesClosed = 0; const c = closeInboxDetail; window.closeInboxDetail = closeInboxDetail = () => { window.timesClosed++; c(); }; }, [on, Q]); calls.length = 0; return { page, calls, dialogs };
}
const adjust = (x, send, text) => x.page.evaluate(([s, t]) => { document.getElementById('inbox-agent-adjust-text').value = t; document.getElementById('inbox-agent-send').checked = s; if (s) { agentDraftReady = true; document.getElementById('inbox-agent-draft').value = 'Test message'; } return agentSaveAdjust(); }, [send, text || 'Test rule']);
const names = (x) => x.calls.map((c) => c[0] + (c[1].action ? ':' + c[1].action : ''));
const RULES = [{ guidelineId: '00000000-0000-4000-8000-000000000001', topic: 'Test topic', decision: 'good', instruction: null }, { guidelineId: null, topic: null, decision: 'good', instruction: null }];
test('switch OFF, ASCII, five languages', () => { const js = html.slice(html.indexOf('w1-inbox-cards:js:start'), html.indexOf('w1-inbox-cards:js:end')); assert.match(js, /const W1_IC = \{ flag: false,/); assert.ok(!/[^\x00-\x7f]/.test(js) && !/SUPABASE_ANON_KEY|innerHTML|seller_id/.test(js)); assert.equal((js.match(/^  (en|ar|es|fr|tr): \{/gm) || []).length, 5); });
test('OFF: every card is saved exactly as before and the page is never asked', { skip }, async () => {
  const x = await open(false); await x.page.evaluate(() => agentDecide('good')); assert.deepEqual(names(x), ['rule_resolutions', 'pending_questions']); assert.deepEqual(x.calls[1][1], { status: 'answered', answer: 'Good (all)', answer_scope: 'all_customers' });
  x.calls.length = 0; await x.page.evaluate((q) => { inboxCurrentQuestion = q; }, Q); await adjust(x, true); assert.deepEqual(names(x), ['answer-inbox-question', 'rule_resolutions', 'pending_questions']); assert.match(x.calls[2][1].answer, /^Adjusted \(all\): Test rule Sent to the customer: Test message$/);
  x.calls.length = 0; await x.page.evaluate(async (q) => { inboxCurrentQuestion = q; await inboxDismissAlert(); inboxCurrentQuestion = q; lessonScope = 'all_customers'; document.getElementById('inbox-lesson-text').value = 'Test way'; await submitLesson(); }, Q); assert.deepEqual(names(x), ['pending_questions', 'seller_learned_answers', 'pending_questions']); await x.page.close();
});
test('ON: Good, Got it, the lesson and its start go to the page in one call each, no table is written', { skip }, async () => {
  const x = await open(true); await x.page.evaluate(() => agentDecide('good')); assert.deepEqual(x.calls, [['seller-inbox-cards', { token: 'test-token', action: 'closeCard', id: 7, answer: 'Good (all)', scope: 'all_customers', rules: RULES }]]);
  x.calls.length = 0; await x.page.evaluate(async (q) => { inboxCurrentQuestion = q; await inboxDismissAlert(); inboxCurrentQuestion = q; lessonScope = 'all_customers'; document.getElementById('inbox-lesson-text').value = 'Test way'; await submitLesson(); inboxCurrentQuestion = q; lessonScope = 'this_customer'; await submitLesson(); w3InboxRead = async () => ({ ok: true, question: q }); openSellerInboxFromChats = async () => {}; w3QuestionRows = async () => []; await startLessonIfNeeded('100'); }, Q);
  assert.deepEqual(x.calls.map((c) => { const b = { ...c[1] }; delete b.token; return b; }), [{ action: 'dismissAlert', id: 7 }, { action: 'submitLesson', id: 7, scope: 'all_customers', answer: 'Test way', summary: 'Test question', department: 'sales' }, { action: 'submitLesson', id: 7, scope: 'this_customer', answer: '(solved in the chat)' }, { action: 'startLesson', phone: '100' }]); assert.ok(x.calls.every((c) => c[0] === 'seller-inbox-cards')); await x.page.close();
});
test('ON: one customer and a group: the page gets the scope and the group', { skip }, async () => {
  const x = await open(true); await x.page.evaluate(async (q) => { agentScope = 'customer'; await agentDecide('good'); inboxCurrentQuestion = q; agentScope = 'group'; agentPrepareGroup = async () => 12; await agentDecide('good'); }, Q); assert.deepEqual(x.calls.map((c) => [c[1].scope, c[1].groupId]), [['this_customer', undefined], ['group', 12]]); await x.page.close();
});
test('ON: send and save: the rule first, then the message, once each', { skip }, async () => {
  const x = await open(true); await adjust(x, true); assert.deepEqual(names(x), ['seller-inbox-cards:closeCard', 'answer-inbox-question']); assert.equal(x.calls[0][1].rules[0].instruction, 'Test rule'); assert.equal(x.calls[1][1].answerText, 'Test message'); assert.match(x.dialogs.join(), /correction was sent/); assert.equal(await x.page.evaluate(() => window.timesClosed), 1); await x.page.close();
});
test('ON: the message fails after the rule was saved: said, card closed, nothing twice; the save fails: nothing is sent', { skip }, async () => {
  for (const [send, words] of [[{ success: true, warning: 'Test warning' }, /do not know if the message reached[\s\S]*Test warning/], [{ success: false, error: 'x' }, /was not sent/], ['lost', /do not know if the message reached/], [502, /do not know if the message reached/]]) { const x = await open(true, { send }); await adjust(x, true); assert.equal(x.dialogs.length, 1); assert.match(x.dialogs[0], words); assert.equal(await x.page.evaluate(() => window.timesClosed), 1); assert.deepEqual(names(x), ['seller-inbox-cards:closeCard', 'answer-inbox-question']); await x.page.close(); }
  for (const [cards, words] of [[503, /Nothing was changed/], [{ ok: false, error: 'card_closed', message: 'x' }, /already answered. The message was not sent/], [{ ok: false, error: 'changed', message: 'Test refusal.' }, /Test refusal/]]) { const x = await open(true, { cards }); await adjust(x, true); assert.match(x.dialogs.join(), words); assert.deepEqual(names(x), ['seller-inbox-cards:closeCard']); assert.equal(await x.page.evaluate(() => window.timesClosed), 0); await x.page.close(); }
});
test('ON: Undo puts a saved card back; a text that is too long is said before anything is sent', { skip }, async () => {
  const x = await open(true); await x.page.evaluate(() => agentDecide('good')); await x.page.click('#w1-ic-undo'); await x.page.waitForFunction(() => /undone/.test(document.getElementById('w1-ic-note').textContent)); assert.deepEqual(x.calls[1][1], { token: 'test-token', action: 'undo', undoId: 'undo-test-1' }); x.calls.length = 0; x.dialogs.length = 0;
  await x.page.evaluate((q) => { inboxCurrentQuestion = q; }, Q); await adjust(x, false, 'x'.repeat(2001)); assert.match(x.dialogs.join(), /at most 2000 characters/); assert.deepEqual(x.calls, []); await x.page.close();
});
test('ON: a long text in a script with big letters is measured before sending; the limit said does fit', { skip }, async () => {
  const x = await open(true); const n = await x.page.evaluate(async (q) => { inboxCurrentQuestion = q; lessonScope = 'all_customers'; const b = document.getElementById('inbox-lesson-text'); b.value = '\u0628'.repeat(3990); await submitLesson(); return 0; }, Q); assert.equal(n, 0); assert.deepEqual(x.calls, []); const max = Number(/at most (\d+)/.exec(x.dialogs.join())[1]); assert.ok(max > 3000 && max < 3990);
  await x.page.evaluate(async ([q, m]) => { inboxCurrentQuestion = q; document.getElementById('inbox-lesson-text').value = '\u0628'.repeat(m); await submitLesson(); }, [Q, max]); assert.equal(x.calls.length, 1); assert.ok(Buffer.byteLength(JSON.stringify(x.calls[0][1])) <= 8000); await x.page.close();
});
test('ON: groups: the older table is not written when the page for groups is off; more than 20 rules are said', { skip }, async () => {
  const x = await open(true); const groups = []; x.page.on('request', (r) => { if (/customer_group/.test(r.url()) && r.method() === 'POST') groups.push(1); }); await x.page.evaluate(async () => { w1SwTry = async () => null; agentScope = 'group'; const s = document.getElementById('inbox-agent-group-select'); s.innerHTML = '<option value="3">T</option>'; s.value = '3'; await agentDecide('good'); window.prompt = () => 'Test'; await agentNewGroup(); }); assert.deepEqual([x.calls, groups], [[], []]); assert.equal(x.dialogs.filter((d) => /Nothing was changed/.test(d)).length, 2);
  await x.page.evaluate(async (q) => { agentScope = 'all'; inboxCurrentQuestion = Object.assign({}, q, { meta: { breaks: Array.from({ length: 21 }, () => ({ topic: 'T' })) } }); await agentDecide('good'); }, Q); assert.equal(x.calls[0][1].rules.length, 20); assert.match(x.dialogs.join(), /more than 20 rules/); await x.page.close();
});
test('ON: Undo waits for the message box; a lesson that could not be started still opens its form', { skip }, async () => {
  const x = await open(true); await x.page.evaluate(() => { const real = setTimeout; window.long = 0; window.setTimeout = (f, ms, ...a) => { if (ms === 10000) window.long = window.boxDone ? 1 : -1; return real(f, ms, ...a); }; window.alert = () => { window.boxDone = true; }; return agentDecide('good'); }); await x.page.waitForTimeout(100); assert.equal(await x.page.evaluate(() => window.long), 1); await x.page.close();
  const y = await open(true, { cards: 503 }); const status = await y.page.evaluate(async (q) => { let s = ''; w3InboxRead = async () => ({ ok: true, question: q }); openSellerInboxFromChats = async () => {}; w3QuestionRows = async () => [Object.assign({ status: 'pending' }, q)]; openInboxDetail = window.openInboxDetail = (c) => { s = c.status; }; await startLessonIfNeeded('100'); return s; }, Q); assert.equal(status, 'lesson'); await y.page.close();
});
test('ON: a card with many rules with long names in big letters can still be saved with Good', { skip }, async () => {
  const x = await open(true); await x.page.evaluate(async (q) => { inboxCurrentQuestion = Object.assign({}, q, { meta: { breaks: Array.from({ length: 20 }, () => ({ id: '00000000-0000-4000-8000-000000000001', topic: '\u0628'.repeat(300) })) } }); await agentDecide('good'); }, Q); assert.equal(x.calls.length, 1); assert.equal(x.calls[0][1].rules.length, 20); assert.ok(Buffer.byteLength(JSON.stringify(x.calls[0][1])) <= 8000); await x.page.close();
});
