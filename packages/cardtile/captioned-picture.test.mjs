// A picture with words of its own is laid out like one without a picture: the words are in flow, in the theme's ink, with
// no shadow, and nothing is painted over the picture. In all three views, on both themes, live and in the editor.
//
// This holds the markup and the rules that decide it. What a browser makes of them (boxes, computed colours, the
// picture's size on a phone) is w3/deck-captioned-picture.smoke.mjs.
//   run: node packages/cardtile/captioned-picture.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderCardHTML } from './serve/card-worker.mjs';
import { parseCard } from './card-core.js';
import { renderGrid, NATIVE_CSS } from './card-render.mjs';
import { CSS } from './serve/card-assets.mjs';
import { DECK_CSS } from './serve/deck-assets.mjs';
import { EDIT3_JS } from './serve/edit3-assets.mjs';

const PICTURE = 'https://i.example/1.png';
const WORDS = 'title="Spring menu" cta="Read more" href=https://example.org/ %% NEW';
const md = (fm, line) => ['---', 'card-page: x', 'title: T', ...fm, '---', '', '## grid', '', `- [ ] %% card: ${line}`, ''].join('\n');
const cellOf = (html) => /<div class="st-cell st-gal-cell[\s\S]*?<\/(?:a|div)><\/div>/.exec(html)?.[0] ?? '';

/** every rule of a stylesheet whose selector names `cls`, at-rule wrappers or not: [selector, declarations] */
const rules = (css, cls) => [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .filter(([, sel]) => new RegExp(`\\.${cls}(?![\\w-])`).test(sel)).map(([, sel, decl]) => [sel.trim(), decl]);
const SHEETS = { 'card.css': CSS, 'the renderer\'s own rules': NATIVE_CSS, 'deck.css': DECK_CSS };

for (const view of ['wall', 'stack', 'list']) for (const theme of ['light', 'dark']) {
  test(`${view}, ${theme}: a captioned picture with a button is the picture, then its words, and nothing over it`, () => {
    const html = renderCardHTML(md([`view: ${view}`, `theme: ${theme}`], `feature w=6 img=${PICTURE} ${WORDS}`), {});
    assert.match(html, new RegExp(`<html[^>]* data-theme="${theme}"`), 'CONTROL: the theme is on the page');
    assert.match(html, new RegExp(`<html[^>]* data-view="${view}"`), 'CONTROL: the view is on the page');
    assert.ok(!html.includes('st-gal-scrim'), 'the gradient layer is on the page, or a rule for it');
    const cell = cellOf(html);
    assert.match(cell, /<img class="st-gal-img"[^>]*><div class="st-gal-body">/, `the words do not come right after the picture: ${cell}`);
    assert.match(cell, /Spring menu[\s\S]*Read more/);
  });
}

test('the title is the ink token and wears no shadow, whichever sheet speaks last', () => {
  let coloured = 0;
  for (const [name, css] of Object.entries(SHEETS)) for (const [sel, decl] of rules(css, 'st-gal-title')) {
    const colour = /(?:^|;)\s*color:([^;]+)/.exec(decl)?.[1].trim();
    if (colour) { coloured++; assert.equal(colour, 'var(--cp-ink)', `${name}: ${sel}`); }
    const shadow = /(?:^|;)\s*text-shadow:([^;]+)/.exec(decl)?.[1].trim();
    assert.ok(!shadow || shadow === 'none', `${name}: ${sel} gives the title a shadow: ${shadow}`);
  }
  assert.ok(coloured > 0, 'CONTROL: no rule colours the title: this test is reading nothing');
});

test('no sheet lifts the words off the flow or shades the picture', () => {
  let seen = 0;
  for (const [name, css] of Object.entries(SHEETS)) {
    assert.ok(!css.includes('st-gal-scrim'), `${name} still has a rule for the gradient layer`);
    for (const [sel, decl] of rules(css, 'st-gal-body')) { seen++; assert.doesNotMatch(decl, /position:\s*absolute|gradient/, `${name}: ${sel}`); }
  }
  assert.ok(seen > 0, 'CONTROL: no rule for the words: this test is reading nothing');
});

test('one path: with and without a picture the tile differs by the picture and by nothing else', () => {
  const draw = (img, ctx) => cellOf(renderGrid(parseCard(md([], `feature w=6 ${img}${WORDS}`)), ctx));
  for (const ctx of [{}, { editIndex: true }]) {
    const withIt = draw(`img=${PICTURE} `, ctx), without = draw('', ctx);
    assert.ok(withIt.includes('<img') && without.includes('st-gal-body'), 'CONTROL: both are drawn');
    assert.equal(withIt.replace(/<img [^>]*>/, ''), without, ctx.editIndex ? 'editor' : 'live');
  }
});

test('the editor draws it the same: its bundle has no gradient layer either', () => {
  assert.ok(EDIT3_JS.includes('st-gal-body'), 'CONTROL: the bundle carries the renderer');
  assert.ok(!EDIT3_JS.includes('st-gal-scrim'), 'the editor\'s bundle was not generated again');
});

test('no source names the gradient layer any more', () => {
  for (const f of ['./card-render.mjs', './vocabulary.mjs', './serve/card.css', './w3/deck.css', '../emit/grid.mjs']) {
    assert.ok(!readFileSync(new URL(f, import.meta.url), 'utf8').includes('st-gal-scrim'), f);
  }
});
