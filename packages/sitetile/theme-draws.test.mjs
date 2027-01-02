// Which parts a theme draws itself, read from its rules (astro/src/lib/theme-draws.mjs).
//   run: node packages/sitetile/theme-draws.test.mjs   (globbed into scripts/test.sh)
//
// Both mistakes show on a published site. A theme that draws the light/dark icon and is not recognised gets the
// base icon on top of its own; one that is taken for it by mistake loses the base icon, and its button is empty.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { themeDraws } from './astro/src/lib/theme-draws.mjs';

const each = (want, list) => { for (const css of list) assert.equal(themeDraws(css), want, css.slice(0, 200)); };

test('a theme that draws the light/dark icon', () => each('icon', [
  '.rf-theme-toggle-icon::before { content: "x"; }',
  '.rf-theme-toggle-icon { width: 18px; background: gold; }',
  '#rf-theme-toggle::before { content: "x"; }',
  '[data-theme="dark"] .rf-theme-toggle:before { content: "x"; }',
  '.rf-theme-toggle::BEFORE { content: "x" }',
  '.rf-theme-toggle::after { content: ""; box-shadow: inset 6px 0 gold; }',
  '[id="rf-theme-toggle"]::before { content: "x"; }',
  '.rf\\-theme-toggle::before { content: "x"; }',
  '.rf-theme-toggle > span { display: block; background: gold; }',
  '.rf-theme-toggle span { border: 2px solid; }',
  '.rf-theme-toggle > * { mask: var(--moon); }',
  '.rf-nav a, .rf-theme-toggle::before, .x { content: "x"; }',
  ':is(.rf-theme-toggle, .x)::before { content: "x"; }',
  ':is(.x, .rf-theme-toggle)::before { content: "x"; }',
  '.rf-theme-toggle:is(.a, .b)::after { content: "x"; }',
  '.rf-theme-toggle:not(.a, .b)::before { content: "x"; }',
  '[class*="theme-toggle"]::before { content: "x"; }',
  '.rf-theme-toggle[data-x="{"]::before { content: "x"; }',
  '.rf-theme-toggle { border: 0; background: url(/moon.svg) }',
  '.rf-theme-toggle { background: url(data:image/svg+xml;base64,AAAA) no-repeat; }',
  '.rf-theme-toggle { background: radial-gradient(circle, #000 40%, gold 42%); }',
  '.rf-theme-toggle { background-image: image-set("/m.png" 1x); }',
  ':root { --moon: url("/m.svg"); } .rf-theme-toggle { background: var(--moon); }',
  '.rf-theme-toggle { --a: "}"; &::before { content: "x"; } }',
  '.rf-nav { .rf-theme-toggle { & > span { background: gold; } } }',
  '.a, .rf-theme-toggle { color: red; @media (min-width: 1px) { &::before { content: "x"; } } }',
  '@layer a { @supports (mask: none) { .rf-theme-toggle-icon { mask: url("data:image/svg+xml,{;}"); } } }',
]));

test('a theme that only adjusts the button, or is about something else', () => each('', [
  '', '.rf-theme-toggle', '.rf-theme-toggle {', '}}', '.rf-nav a::before { content: "x"; }',
  '.rf-theme-toggle { border-radius: 4px; color: red; background: #fff; box-shadow: 0 1px 2px #000; }',
  ':root { --paper: #fff; } .rf-theme-toggle { background: var(--paper); }',
  '.rf-theme-toggle-icon { color: gold; width: 1.5rem; border-radius: 4px; border-color: gold; transition: transform .2s; }',
  '.rf-theme-toggle:hover .rf-theme-toggle-icon { transform: rotate(180deg); }',
  '.rf-theme-toggle:hover, .rf-nav a::before { content: "x"; }',
  '.rf-nav > *:not(.rf-theme-toggle)::after { content: ""; border-bottom: 1px solid; }',
  '.rf-nav:has(.rf-theme-toggle) a::before { content: "x"; }',
  '.rf-nav:has(> .rf-theme-toggle) { background: url(/bar.png); }',
  '.rf-theme-toggle + a::before { content: "|"; }',
  '.rf-theme-toggle::after { content: none; background: none; }',
  '.rf-theme-toggle:focus-visible::after { content: ""; outline: 2px solid; }',
  '.rf-theme-toggle { cursor: url(/c.cur), pointer; } .x { background: url(/x.svg); }',
  '.rf-theme-toggle:is(:hover, :focus)::after { content: ""; background: #eee; }',
  '.rf-theme-toggle { &:hover { &::after { content: ""; background: #eee; } } }',
  '.rf-theme-toggle-icon { border: 0 solid red; background: transparent none; mask: none !important; }',
  '.accordion-toggle-icon::before { content: "+"; }', '.theme-toggle::before, #dark-theme-toggle { content: "x"; }', '.toggle-icon { background: red; }',
  '.rf-theme-toggle-icons, .rf-theme-toggle-label::before { content: "x"; }',
  '.x::before { content: ".rf-theme-toggle-icon{background:red}"; }',
]));

test('a theme that numbers the steps itself', () => each('steps', [
  '.st-ordered { list-style: none; }', '.st-ordered { padding: 0; list-style-type: none !important }', '.st-ordered > li { list-style: none; }',
  '.a, .st-ord-item { display: flex; gap: 1em; }', '.st-ordered li { display: grid; }', '.st-ordered { li { display: block; } }',
  '.st-ord-item::marker { content: ""; }', '.st-ord-num { display: none; }', '.st-ord-num { float: left }',
  '.st-ord-item { padding-left: 2em; .st-ord-num { position: absolute; } }', '.st-ord-item > span { position: absolute; left: 0; }', '.st-ordered > li > span { position: absolute; }',
  '[class^="st-ord-"] { display: inline; }',
]));

test('a theme that only adjusts the steps keeps the base look, which shows each number once', () => each('', [
  '.st-ord-num { color: #c60; font-size: 20px; display: inline-block; position: relative; }', '.st-ord-item { margin-bottom: 2rem; position: relative; }',
  '.st-ordered { display: flex; flex-direction: column; gap: 2rem; list-style: decimal; }', '.st-ord-body span { position: absolute; }',
  '.st-ord-body a { display: inline-block; }', '.st-ord-body li { list-style: none; }', '.st-ord-item li { list-style: none; }', '.st-ordered ul li { display: flex; }', '.st-ord-item span { float: right; }', '.st-prose ol:not(.st-ordered) { list-style: none; }',
  '.st-ord-item::before, .st-ord-item:after { content: ""; display: block; }',
  'ol { list-style: none; }', '.st-ordered-list, .st-order { display: flex; }',
]));

test('a theme that lays out the rows of a timeline itself', () => each('timeline', [
  '.st-tl-row { display: grid; grid-template-columns: 90px 1fr; }', '.st-timeline .st-tl-year { float: left; }', '.st-tl-row + .st-tl-row { margin-top: 3rem; }',
  '.st-tl-rows { border-left: 2px solid; }', '.st-tl-row::before { content: ""; }', '.st-tl-body p { margin: 0; }', '[class^="st-tl-"] { display: flex; }', '[class*="tl-row"] { display: flex; }', '.st-timeline:not([data-style="zigzag"]) .st-tl-row { display: flex; }',
  '.st-timeline { .st-tl-row { display: flex; } }', '@media (min-width: 40em) { .x, .st-tl-row { display: flex; } }',
]));

test('a theme that only colours or sets the type of a timeline', () => each('', [
  '.st-tl-year { color: #c33; font-size: 1.4rem; font-weight: 700; letter-spacing: .1em; text-transform: uppercase; }', '.st-tl-body a { color: red; }',
  '.st-timeline { padding: 4rem; background: #eee; }', '.st-timeline h2 { margin: 0; }', '.st-tl-year { --a: 1; }', '.x:not(.st-tl-row) { display: flex; }',
  '.st-timeline[data-style="zigzag"] .st-tl-row { padding: 2rem; }', '.st-tl-dot { background: red; width: 9px; }',
]));

test('a theme that draws the tail of a dialogue bubble', () => each('tail', [
  '.st-bubble::after { border-right-color: #0a5; }', '.st-turn[data-side="left"] .st-bubble::before { border-right-color: red; }', '.st-bubble:before, .x { display: none; }', '[class*="bubble"]::after { top: 0; }',
  '.st-bubble { background: #0a5; &::after { display: none; } }', '.st-dialogue :is(.st-bubble, .x)::after { content: none; }',
]));

test('a theme that only paints the bubble, or what is in it', () => each('', [
  '.st-bubble { background: #0a5; border: 2px solid #063; border-radius: 12px; }', '.st-bubble a::after { content: "x"; }', '.st-bubble p { margin: 0; }', '.st-bubbles::after { content: "x"; }',
  '.st-turn::after { content: "x"; }',
]));

test('both, and a long theme is read in one pass', () => {
  assert.equal(themeDraws('.st-ord-num { float: left; } .rf-theme-toggle::before { content: "x"; }'), 'icon steps');
  assert.equal(themeDraws('.st-bubble::after { top: 0; } .st-tl-row { display: flex; }'), 'timeline tail');
  for (const piece of ['.rf-theme-toggle { color: red; }\n', '.rf-theme-toggle {', '.rf-theme-toggle:hover, ', '.rf-theme-toggle:hover .x ', ':is(', '::before ', '[class="', 'url(', '--', '\\"', '"', '\\', '.st-ordered li, ', '.st-tl-row { color: red; }', '.st-bubble, ', ':not(']) {
    const css = piece.repeat(Math.ceil(200000 / piece.length)), at = performance.now();
    themeDraws(css);
    assert.ok(performance.now() - at < 2000, `${JSON.stringify(piece)}: ${Math.round(performance.now() - at)} ms`);
  }
});
