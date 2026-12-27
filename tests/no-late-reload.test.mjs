// On a first visit the service worker takes over and the app reloads once. Every test page is a first visit, so on a slow machine that
// reload fell into the middle of a test. The browser tests therefore open their pages without it; only calm-reload.test.mjs is about that reload.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const dir = new URL('./', import.meta.url);
test('every browser test opens its pages without the service worker', () => {
  const wrong = [];
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.mjs') && !['no-late-reload.test.mjs', 'calm-reload.test.mjs'].includes(n))) {
    const t = fs.readFileSync(new URL(f, dir), 'utf8');
    for (const m of t.matchAll(/browser\w*\.new(?:Page|Context)\((.{0,60})/g)) if (!m[1].includes("serviceWorkers: 'block'")) wrong.push(f + ': ' + m[0]);
  }
  assert.deepEqual(wrong, []);
});
