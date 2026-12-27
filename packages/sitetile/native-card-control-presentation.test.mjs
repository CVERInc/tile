// Guard: on a native shop listing the control of a card (Buy, "Choose options", a disabled Buy) is the
// last thing in the card and stands on its bottom, so the controls of one row are on one line. What
// stands before it (payment choice, email or address field, status line) stays together with it.
//   run: node packages/sitetile/native-card-control-presentation.test.mjs   (globbed by scripts/test.sh)

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const BODY = readFileSync(join(HERE, 'astro', 'src', 'styles', 'site.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

console.log('native-card-control-presentation');

let passed = 0;
function test(name, fn) {
  try { fn(); passed += 1; console.log(`  ok  ${name}`); }
  catch (e) { console.error(`  FAIL ${name}\n       ${e.message}`); process.exitCode = 1; }
}
const RULES = [...BODY.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1].trim(), css: m[2] }));
const rule = (selector) => RULES.find((r) => r.selector === selector) || { css: '' };

test('the card is a column whose free space goes under the product link and nowhere else', () => {
  assert.match(rule('.st-native-card').css, /display:\s*flex;\s*flex-direction:\s*column/);
  assert.match(rule('.st-native-card > a:first-child').css, /margin-bottom:\s*auto/);
  const free = RULES.filter((r) => /margin(-top|-bottom|-block[a-z-]*)?:\s*[^;]*auto|flex-grow|justify-content/.test(r.css) && r.selector.includes('.st-native-card'));
  assert.deepEqual(free.map((r) => r.selector), ['.st-native-card > a:first-child'], 'one place takes the free space, so the rest stays together');
});

test('the control is last, after a status line that is written behind it', () => {
  assert.match(rule('.st-native-card > .dc-native-buy').css, /order:\s*1\b/);
  const ordered = RULES.filter((r) => /(^|[;\s])order:/.test(r.css) && r.selector.includes('.st-native'));
  assert.deepEqual(ordered.map((r) => r.selector), ['.st-native-card > .dc-native-buy'], 'nothing else is moved; the product page keeps its order');
});

test('cards of other kinds are left alone', () => {
  assert.match(rule('.st-cell').css, /padding/);
  assert.doesNotMatch(rule('.st-cell').css, /(^|[;\s])(display|order|margin[a-z-]*):/);
});

console.log(`native-card-control-presentation: ${passed} passed`);
