import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const block = html.slice(html.indexOf('// <w1-no-marks:js:start>'), html.indexOf('// <w1-no-marks:js:end>'));
const ctx = {}; vm.createContext(ctx); vm.runInContext(block, ctx);
const shown = (message, role = 'assistant') => ctx.w1NoMarks({ role, message }).message;

test('the server marks never show in the shop messages', () => {
  assert.equal(shown('Your order is in. [ORDER_CONFIRMED]'), 'Your order is in.');
  assert.equal(shown('One moment.\n[ASK_SELLER: is size [L] in stock?]'), 'One moment.');
  assert.equal(shown('[UPSELL_OFFERED]Would you like two?[BUMP_OFFERED]'), 'Would you like two?');
  assert.equal(shown('[SOME_NEW_MARK: x] Hello'), 'Hello');
  assert.equal(shown('[ORDER_CONFIRMED]'), '');
});

test('ordinary brackets and the customer\u2019s own text stay', () => {
  for (const t of ['[Voice note sent]', 'Size [XL] left', '[PHOTO]', 'a [note_1] b']) assert.equal(shown(t), t);
  assert.equal(shown('I typed [ORDER_CONFIRMED]', 'user'), 'I typed [ORDER_CONFIRMED]');
});

test('the bubble and the chat list both use it', () => {
  assert.match(html, /w1NoMarks\(c\)/);
});

test('quotes, mark-only rows and a photo with a mark', () => {
  assert.equal(ctx.w1CleanRow({ role: 'user', message: 'ok', reply_to_text: 'Sure [ORDER_CONFIRMED]' }).reply_to_text, 'Sure');
  assert.equal(ctx.w1HasWords({ role: 'assistant', message: '[ORDER_CONFIRMED]' }), false);
  assert.equal(ctx.w1HasWords({ role: 'assistant', message: '' }), true);
  assert.equal(shown('\uD83D\uDDBC\uFE0F Photo: https://x.test/a.jpg | [ORDER_CONFIRMED]'), '\uD83D\uDDBC\uFE0F Photo: https://x.test/a.jpg');
  assert.equal((html.match(/\.filter\(w1HasWords\)\.map\(w1CleanRow\)/g) || []).length, 3);
});
