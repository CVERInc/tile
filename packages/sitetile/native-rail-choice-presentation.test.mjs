// Guard: a native buy area with a payment choice (`[data-native-rails]`) reads top to bottom, the
// choice drops the browser's fieldset frame and takes the theme's tokens, and none of it reaches a
// buy area without a choice or the in-page ECPay sheet's own fieldsets (`.st-choices`).
//   run: node packages/sitetile/native-rail-choice-presentation.test.mjs   (globbed by scripts/test.sh)

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const CSS = readFileSync(join(HERE, 'astro', 'src', 'styles', 'site.css'), 'utf8');
const BODY = CSS.replace(/\/\*[\s\S]*?\*\//g, '');

console.log('native-rail-choice-presentation');

let passed = 0;
function test(name, fn) {
  try { fn(); passed += 1; console.log(`  ok  ${name}`); }
  catch (e) { console.error(`  FAIL ${name}\n       ${e.message}`); process.exitCode = 1; }
}

function rulesFor(needle) {
  const out = [];
  for (const m of BODY.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (m[1].includes(needle)) out.push({ selector: m[1].trim(), css: m[2], index: m.index });
  }
  return out;
}

const RAILS = rulesFor('[data-native-rails]');

test('rules exist, all scoped under .st-runtime with :where() so a theme rule wins', () => {
  assert.ok(RAILS.length >= 5, 'expected the layout, frame, legend, row and selected-row rules');
  for (const r of RAILS) {
    assert.ok(r.selector.startsWith('.st-runtime :where('), `not scoped: ${r.selector}`);
  }
});

test('a buy area with a choice stacks as a column of full rows; the rule sits after the base row it overrides', () => {
  const column = RAILS.find((r) => r.selector.includes('.st-native-actions:has(> [data-native-rails])'));
  assert.ok(column, 'no .st-native-actions:has(> [data-native-rails]) rule');
  assert.match(column.css, /flex-direction:\s*column/);
  assert.match(column.css, /align-items:\s*stretch/);
  const base = rulesFor('.st-native-actions').find((r) => r.selector === '.st-native-actions');
  assert.ok(base && base.index < column.index, 'the column rule must come after `.st-native-actions` (equal specificity, later wins)');
});

test('the choice loses the browser frame and takes theme tokens, with min-width 0', () => {
  const frame = RAILS.find((r) => r.selector === '.st-runtime :where([data-native-rails])');
  assert.ok(frame, 'no fieldset reset rule');
  assert.match(frame.css, /border:\s*0/);
  assert.match(frame.css, /padding:\s*0/);
  assert.match(frame.css, /min-width:\s*0/);
  const row = RAILS.find((r) => r.selector.includes('[data-native-rails] > label)'));
  assert.ok(row, 'no row rule');
  for (const token of ['--gd-border', '--gd-bg', '--gd-radius']) assert.ok(row.css.includes(token), `row does not use ${token}`);
  const selected = RAILS.find((r) => r.selector.includes(':has(:checked)'));
  assert.ok(selected && selected.css.includes('--gd-text'), 'the selected row is styled with :has(:checked) and a token');
  for (const r of RAILS) assert.doesNotMatch(r.css, /#[0-9a-f]{3,8}\b|rgb\(/i, `literal colour in ${r.selector}`);
});

test('radios keep their own focus ring: nothing removes the outline on the choice', () => {
  for (const r of RAILS) assert.doesNotMatch(r.css, /outline:\s*(none|0)/, r.selector);
});

test('coupon and email rows only change beside a payment choice', () => {
  const rows = [...rulesFor('[data-native-coupon]'), ...rulesFor('[data-native-email]')].filter((r) => !r.selector.includes('[data-native-email-field]') || r.selector.includes('[data-native-rails]'));
  assert.ok(rows.length > 0);
  for (const r of rows) assert.ok(r.selector.includes('> [data-native-rails])'), `not scoped to a buy area with a choice: ${r.selector}`);
});

test('the ECPay sheet fieldsets (.st-choices) are untouched', () => {
  for (const r of rulesFor('.st-choices')) assert.equal(r.selector.includes('[data-native-rails]'), false, r.selector);
  const sheet = rulesFor('.st-choices').find((r) => r.selector === '.st-runtime :where(.st-choices)');
  assert.ok(sheet && /border:\s*0;\s*padding:\s*0;\s*margin:\s*0;\s*min-width:\s*0;/.test(sheet.css));
});

test('the rules sit inside @layer reef.base', () => {
  const start = BODY.indexOf('@layer reef.base {');
  const end = BODY.indexOf('@layer reef.responsive {');
  assert.ok(start > -1 && end > start);
  for (const r of RAILS) assert.ok(r.index > start && r.index < end, r.selector);
});

console.log(`  ${passed} passed`);
