// The small type on a `people` card stays readable: role 13px, description 15px, link 14px.
//   run: node --test packages/sitetile/people-type-size.test.mjs   (globbed by scripts/test.sh)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const CSS = readFileSync(new URL('./astro/src/styles/site.css', import.meta.url), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '');

/** Every font-size any rule of the stylesheet gives `cls` itself (the last compound of a selector). */
function sizesOf(cls) {
  const out = [];
  for (const [, selectors, body] of CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!selectors.split(',').some((s) => new RegExp(`\\.${cls}(?![\\w-])[^\\s>+~]*$`).test(s.trim()))) continue;
    for (const [, value] of body.matchAll(/(?:^|;)\s*font-size:\s*([^;]+)/g)) out.push(value.trim());
  }
  return out;
}

test('people card: role, description and link sizes, each set in one place', () => {
  assert.deepEqual(sizesOf('st-person-role'), ['0.8125rem']);
  assert.deepEqual(sizesOf('st-person-body'), ['0.9375rem']);
  assert.deepEqual(sizesOf('st-person-link'), ['0.875rem']);
  assert.deepEqual(sizesOf('st-person-name'), ['1rem']);
});
