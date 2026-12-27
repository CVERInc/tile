// Guard: the row of values of a native product sold in options (`[data-native-options]`) takes the
// theme's tokens, wraps, and reaches no other page; the listing's "Choose options" link reads as Buy.
//   run: node packages/sitetile/native-options-presentation.test.mjs   (globbed by scripts/test.sh)

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const BODY = readFileSync(join(HERE, 'astro', 'src', 'styles', 'site.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

console.log('native-options-presentation');

let passed = 0;
function test(name, fn) {
  try { fn(); passed += 1; console.log(`  ok  ${name}`); }
  catch (e) { console.error(`  FAIL ${name}\n       ${e.message}`); process.exitCode = 1; }
}
const RULES = [...BODY.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1].trim(), css: m[2], index: m.index }));
const OPTIONS = RULES.filter((r) => r.selector.includes('[data-native-options]'));

test('every rule is scoped under .st-runtime with :where(), so a theme rule wins', () => {
  assert.ok(OPTIONS.length >= 6);
  for (const r of OPTIONS) assert.ok(r.selector.startsWith('.st-runtime :where('), r.selector);
});

test('colours come from the theme, the row wraps and a long label breaks inside its box', () => {
  for (const r of OPTIONS) assert.doesNotMatch(r.css, /#[0-9a-f]{3,8}\b|rgb\(/i, r.selector);
  assert.match(OPTIONS.find((r) => r.selector.includes('> ul')).css, /flex-wrap:\s*wrap/);
  const box = OPTIONS.find((r) => r.selector.includes('li > :is(a, span)'));
  assert.match(box.css, /overflow-wrap:\s*anywhere/);
  assert.match(box.css, /min-height:\s*2\.75rem/);
  assert.match(OPTIONS.find((r) => r.selector.includes(' li)')).css, /max-width:\s*100%/);
});

test('the picked value and keyboard focus are both visible', () => {
  assert.match(OPTIONS.find((r) => r.selector.includes('[aria-current]')).css, /border-color:\s*var\(--gd-text\)/);
  assert.match(OPTIONS.find((r) => r.selector.includes(':focus-visible')).css, /outline:\s*2px solid var\(--gd-accent\)/);
});

test('folded with the picture, the row is gone', () => {
  assert.match(OPTIONS.find((r) => r.selector.includes('[hidden]')).css, /display:\s*none/);
});

test('the listing link keeps the button\'s ink over the card link colour', () => {
  const link = RULES.find((r) => r.selector === '.st-native-card a.dc-native-buy');
  const card = RULES.find((r) => r.selector === '.st-native-card a');
  assert.ok(link && card, 'both rules exist');
  assert.match(card.css, /color:\s*inherit/);
  assert.match(link.css, /color:\s*var\(--gd-accent-ink, #fff\)/);
  assert.ok(link.index > card.index);
});

console.log(`native-options-presentation: ${passed} passed`);
