#!/usr/bin/env node
// The label of an action button, under the CSS a site's theme can write — read in a real browser.
//
//   PLAYWRIGHT=/path/to/node_modules/playwright/index.js \
//     node packages/sitetile/real-render/action-label.smoke.mjs --tile <checkout>
//
// The three controls: `<button class="st-runtime-action">`, `<a class="st-runtime-action">` and the
// form success card's `.st-form-success-again a`. Three promises, all measured here as the exact
// colour the label is painted in and the exact background it sits on:
//   · a theme's GENERAL link rule (`a`, `html a`, `main a`) leaves the label in the accent-ink
//     token on the button fill: it does not turn the label into the fill's own colour;
//   · a rule a theme AIMS at the button (`button`, `.st-runtime-action`, `a.st-runtime-action`,
//     `.st-form-success-again a`), directly or nested in a layer of the site's own, gets the
//     background AND the colour it wrote;
//   · the label and the background always come from the SAME place: a weak rule that sets both
//     (`a { background: none; color: … }`) never ends up with its background under our label.
// 🩸 The first promise was once kept with `-webkit-text-fill-color` on the base rules, which broke
// the second: no `color` a site wrote could reach the label, so a white button with dark text came
// out white on white. Then with `color: var(--gd-accent-ink)` in the theme layer, which broke the
// third the same way. Painted fill, `color` and background are all asserted.
//
// The rows marked LIMIT pin what the rule cannot do today (see the block comment above the rule in
// styles/action-label.css). They are not passes: each asserts the exact unwanted state, so the day one of them
// changes this file goes red and the row is rewritten on purpose. They are counted apart from the
// promises in the last line. Each of the four limits where a link rule outranks this one is
// followed by a "way out" row: the rule a site writes to get its button back, which is a promise.
//
// `--table` prints one line per row and control: label, background, contrast ratio.
//
// No build: the page is this checkout's site.css and action-label.css between the layer statement the renderer emits
// and a theme in `@layer reef.theme`, the way SiteLayout.astro emits them. Every row runs with the
// theme BEFORE and AFTER site.css, and with both layer statements, so the result does not hang on
// source order. The run takes `--out` (the matrix runner passes it) and writes nothing.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const ti = argv.indexOf('--tile');
const TILE = path.resolve(ti >= 0 ? argv[ti + 1] : path.join(path.dirname(fileURLToPath(import.meta.url)), '../../..'));
// What the build ships as one stylesheet: site.css, then the sheet that holds the rule measured
// here (SiteLayout.astro imports them in this order).
const STYLES = path.join(TILE, 'packages/sitetile/astro/src/styles');
const SITE_CSS = `${readFileSync(path.join(STYLES, 'site.css'), 'utf8')}\n${readFileSync(path.join(STYLES, 'action-label.css'), 'utf8')}`;

const LAYER_ORDERS = [
  '@layer reef.base, reef.theme, reef.responsive;',
  '@layer reef.base, reef.corals, reef.theme, reef.responsive;',
];
// Tokens no default carries, so a label that matches one of them was painted from the token.
const TOKENS = ':root{--gd-accent:#0a58ca;--gd-btn-fill:#0a58ca;--gd-accent-ink:#fefefe;--gd-accent-deep:#084298}';
const INK = 'rgb(254, 254, 254)', ACCENT = 'rgb(10, 88, 202)', CLEAR = 'rgba(0, 0, 0, 0)', DEEP = 'rgb(8, 66, 152)';
const DARK = 'rgb(17, 17, 17)', WHITE = 'rgb(255, 255, 255)', COAL = 'rgb(34, 34, 34)';
const THEMED = [INK, ACCENT];           // [label, background] of an untouched button
const OUTLINE = [ACCENT, CLEAR];
const OUTLINE_CSS = '{background:transparent;color:var(--gd-accent);border:1px solid}';
const PAIR_CSS = '{background:#fff;color:#111}';
const PAIR = [DARK, WHITE];

const LINKED = [ACCENT, ACCENT];        // the link colour on the button fill: the label is gone
const AIMED = '.st-runtime-action,.st-form-success-again a';

// [what the theme writes, CSS, expected [label, background] of: button, a, again, options]
// Options: `unlayered` is CSS in a <style> of its own outside every layer (what an embed brings);
// `nav` puts the three controls inside `<nav class="rf-nav">` instead of `<main>`.
const ROWS = [
  ['tokens only', '', THEMED, THEMED, THEMED],
  ['a general link colour: a', 'a{color:var(--gd-accent)}', THEMED, THEMED, THEMED],
  ['a general link colour: html a', 'html a{color:var(--gd-accent)}', THEMED, THEMED, THEMED],
  ['a general link colour: main a', 'main a{color:var(--gd-accent)}', THEMED, THEMED, THEMED],
  ['a general link colour with a hover colour', 'html a{color:var(--gd-accent)}a:hover{color:#000}', THEMED, THEMED, THEMED],
  ['button: white with dark text', 'button{background:#fff;color:#111}', [DARK, WHITE], THEMED, THEMED],
  ['.st-runtime-action: outline', `.st-runtime-action${OUTLINE_CSS}`, OUTLINE, OUTLINE, THEMED],
  ['a.st-runtime-action: outline', `a.st-runtime-action${OUTLINE_CSS}`, THEMED, OUTLINE, THEMED],
  ['.st-form-success-again a: outline', `.st-form-success-again a${OUTLINE_CSS}`, THEMED, THEMED, OUTLINE],
  ['button, .st-runtime-action: dark with white text', 'button,.st-runtime-action{background:#222;color:#fff}', [WHITE, COAL], [WHITE, COAL], THEMED],
  ['a general link colour AND white buttons with dark text',
    'html a{color:var(--gd-accent)}.st-runtime-action,.st-form-success-again a{background:#fff;color:#111}',
    [DARK, WHITE], [DARK, WHITE], [DARK, WHITE]],
  // A site that keeps its rules in a layer of its own, inside the theme. `revert-layer` rolls back
  // to that layer, so the site's pair stands.
  ['the site\'s own @layer: white buttons with dark text', `@layer x{.st-runtime-action,.st-form-success-again a${PAIR_CSS}}`, PAIR, PAIR, PAIR],
  ['the site\'s own @layer: outline', `@layer x{.st-runtime-action,.st-form-success-again a${OUTLINE_CSS}}`, OUTLINE, OUTLINE, OUTLINE],
  // A link reset sets background and colour together. Colour and background both go back to the
  // button's own: with the colour alone this row is the label on a cleared background.
  ['a link reset: a{background:none;color}', 'a{background:none;color:var(--gd-accent)}', THEMED, THEMED, THEMED],
  // LIMIT (a whole button, but not the site's): a weak pair loses to the rule, so the link forms
  // show the default button where the site wrote white with dark text.
  ['LIMIT main a: white with dark text gives the default button', `main a${PAIR_CSS}`, THEMED, THEMED, THEMED],
  // LIMIT: `:where()` aimed at the button counts nothing, so the link forms show the default
  // button; the <button> form, which the rule does not select, shows the site's pair.
  ['LIMIT :where() aimed at the buttons: only the <button> form takes the pair',
    `:where(.st-runtime-action,.st-form-success-again a)${PAIR_CSS}`, PAIR, THEMED, THEMED],
  // LIMIT: `a:link` (0,1,1) outranks the rule (0,0,3), so the link colour reaches the label.
  ['LIMIT a:link, a:visited{color}: the label of a link-form button takes the link colour',
    'a:link,a:visited{color:var(--gd-accent)}', THEMED, LINKED, LINKED],
  ['way out of a:link: a rule aimed at the button that outranks it',
    `a:link,a:visited{color:var(--gd-accent)}a.st-runtime-action:any-link,.st-form-success-again a:any-link${PAIR_CSS}`,
    THEMED, PAIR, PAIR],
  // LIMIT: a link rule scoped by a class (0,1,1) outranks the rule the same way. Read inside the nav.
  ['LIMIT .rf-nav a{color}: the label of a link-form button in the nav takes the link colour',
    '.rf-nav a{color:var(--gd-accent)}', THEMED, LINKED, LINKED, { nav: true }],
  ['way out of .rf-nav a: a rule aimed at the button that outranks it',
    `.rf-nav a{color:var(--gd-accent)}.rf-nav a.st-runtime-action,.rf-nav .st-form-success-again a${PAIR_CSS}`,
    THEMED, PAIR, PAIR, { nav: true }],
  // LIMIT: `!important` on a link rule beats every normal declaration, this rule's and the
  // site's own normal rule aimed at the button alike. The <button> form, which a link rule does
  // not select, takes the site's label colour (here and in the next LIMIT row).
  ['LIMIT !important on a general link colour: a normal rule aimed at the button does not reach the label',
    `html a{color:var(--gd-accent)!important}${AIMED}{color:#fff}`, [WHITE, ACCENT], LINKED, LINKED],
  ['way out of !important: !important on the rule aimed at the button',
    `html a{color:var(--gd-accent)!important}${AIMED}{background:#fff!important;color:#111!important}`, PAIR, PAIR, PAIR],
  // LIMIT: CSS outside every layer outranks all layered rules, this one and the theme's.
  ['LIMIT a link colour outside every layer: a rule aimed at the button in the theme does not reach the label',
    `${AIMED}{color:#fff}`, [WHITE, ACCENT], LINKED, LINKED, { unlayered: 'html a{color:var(--gd-accent)}' }],
  ['way out of CSS outside every layer: the rule aimed at the button, outside every layer too',
    '', PAIR, PAIR, PAIR, { unlayered: `html a{color:var(--gd-accent)}${AIMED}${PAIR_CSS}` }],
];

// The same reading with the pointer ON the control. [what the theme writes, CSS, expected
// [label, background] of the hovered control: button, a, again].
const HOVERED = [INK, DEEP];            // an untouched button under the pointer
const HOVER_ROWS = [
  ['hover, a general link colour: a', 'a{color:var(--gd-accent)}', HOVERED, HOVERED, HOVERED],
  ['hover, a rule aimed at the button with its own hover',
    `.st-runtime-action,.st-form-success-again a${PAIR_CSS}.st-runtime-action:hover,.st-form-success-again a:hover{background:#222;color:#fff}`,
    [WHITE, COAL], [WHITE, COAL], [WHITE, COAL]],
  // LIMIT, and the one that costs a reader the label: `a:hover` (0,1,1) outranks the rule (0,0,3),
  // so while the pointer is on a link-form button the label takes the theme's hover colour. When
  // that is the colour the button's own hover background uses, the label is gone: contrast 1.
  // No selector that also loses to a site's `.st-runtime-action` (0,1,0) can outrank `a:hover`.
  ['LIMIT hover, a theme with a:hover{color}: the label of a link-form button is unreadable',
    'a{color:var(--gd-accent)}a:hover{color:var(--gd-accent-deep)}', HOVERED, [DEEP, DEEP], [DEEP, DEEP]],
];

const CONTROLS = '<div class="st-runtime">'
  + '<button id="button" class="st-runtime-action">Pay</button><a id="a" href="/x" class="st-runtime-action">Back</a></div>'
  + '<p class="st-form-success-again"><a id="again" href="/y">Again</a></p>';
// In the nav the inline style keeps the menu laid out and in the flow at any width: only the
// colours are read.
const body = (nav) => `<body data-theme-custom="x">${nav
  ? `<nav class="rf-nav" style="display:block;position:static">${CONTROLS}</nav><main></main>`
  : `<main>${CONTROLS}</main>`}</body>`;
const IDS = ['button', 'a', 'again'];

const pw = await import(process.env.PLAYWRIGHT || 'playwright');
const chromium = pw.chromium ?? pw.default?.chromium;
const browser = await chromium.launch();
const TABLE = argv.includes('--table');
// WCAG contrast of the label on what is behind it (a clear background shows the page: white).
const luminance = (rgb) => {
  const [r, g, b] = rgb.match(/[\d.]+/g).slice(0, 3).map((v) => { const c = Number(v) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (label, background) => {
  const [hi, lo] = [luminance(label), luminance(background === CLEAR ? WHITE : background)].sort((x, y) => y - x);
  return ((hi + 0.05) / (lo + 0.05)).toFixed(2);
};
const tableLine = (name, id, got) => {
  if (TABLE) console.log(`  ${name} | <${id}> | label ${got.fill} | background ${got.background} | contrast ${contrast(got.fill, got.background)}`);
};
let promised = 0, limitReadings = 0;
const isLimit = (name) => name.startsWith('LIMIT');
// Every row is read before the run fails, so one run names every row a change breaks.
const failures = [];
const same = (got, want, message) => {
  try { assert.deepEqual(got, want, message); } catch { failures.push(`${message}: got ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`); }
};
const count = (name) => { if (isLimit(name)) limitReadings += 1; else promised += 1; };
try {
  const page = await browser.newPage();
  const load = async (layerOrder, themeFirst, siteCss, themeCss, extra = '', { unlayered = '', nav = false } = {}) => {
    const theme = `<style>@layer reef.theme{${TOKENS}${themeCss}}</style>`;
    const site = `<style>${siteCss}</style>`;
    const outside = unlayered ? `<style>${unlayered}</style>` : '';
    await page.setContent(`<!doctype html><style>${layerOrder}</style>${themeFirst ? theme + site : site + theme}${outside}${extra}${body(nav)}`);
  };
  const paint = (ids) => page.evaluate((list) => Object.fromEntries(list.map((id) => {
    const el = document.getElementById(id);
    const s = getComputedStyle(el);
    return [id, { fill: s.webkitTextFillColor, color: s.color, background: s.backgroundColor, hovered: el.matches(':hover') }];
  })), ids);
  const read = async (layerOrder, themeFirst, siteCss, themeCss, options) => {
    await page.mouse.move(0, 0);
    await load(layerOrder, themeFirst, siteCss, themeCss, '', options);
    const got = await paint(IDS);
    for (const id of IDS) {
      assert.equal(got[id].hovered, false, `the <${id}> control is under the pointer in a row that reads it at rest`);
      delete got[id].hovered;
    }
    return got;
  };
  // The pointer is really moved onto the control; the reading is refused unless :hover matches.
  // Transitions are switched off (outside every layer) so the value read is the settled one.
  const readHovered = async (layerOrder, themeFirst, siteCss, themeCss, id) => {
    await load(layerOrder, themeFirst, siteCss, themeCss, '<style>*{transition:none!important}</style>');
    await page.hover(`#${id}`);
    const got = (await paint([id]))[id];
    assert.equal(got.hovered, true, `the pointer did not reach the <${id}> control`);
    delete got.hovered;
    return got;
  };

  for (const layerOrder of LAYER_ORDERS) {
    for (const themeFirst of [true, false]) {
      const where = `${themeFirst ? 'theme before site.css' : 'theme after site.css'}, ${layerOrder}`;
      for (const [name, css, forButton, forA, forAgain, options] of ROWS) {
        const expected = [forButton, forA, forAgain];
        const got = await read(layerOrder, themeFirst, SITE_CSS, css, options);
        IDS.forEach((id, i) => {
          const [label, background] = expected[i];
          same(got[id], { fill: label, color: label, background },
            `${name} (${where}): the <${id}> control is not painted as expected`);
          if (layerOrder === LAYER_ORDERS[0] && themeFirst) tableLine(name, id, got[id]);
          count(name);
        });
      }
      for (const [name, css, ...expected] of HOVER_ROWS) {
        for (const [i, id] of IDS.entries()) {
          const got = await readHovered(layerOrder, themeFirst, SITE_CSS, css, id);
          const [label, background] = expected[i];
          same(got, { fill: label, color: label, background },
            `${name} (${where}): the hovered <${id}> control is not painted as expected`);
          if (layerOrder === LAYER_ORDERS[0] && themeFirst) tableLine(name, id, got);
          count(name);
        }
      }
    }
  }

  if (failures.length) {
    for (const line of failures) console.error(`not ok — ${line}`);
    assert.fail(`${failures.length} of ${promised + limitReadings} readings are not as expected (listed above)`);
  }

  // 🔴 CONTROL: the general-link rows above are only worth something if a link colour really does
  // reach these labels once the rule that answers it is gone. Same page, that one block removed.
  const without = SITE_CSS.replace(/@layer reef\.theme \{\s*html body[^{}]*\{[^{}]*\}\s*\}/, '');
  assert.notEqual(without, SITE_CSS, 'control: the stylesheets carry no `@layer reef.theme { html body … }` block to remove');
  const bare = await read(LAYER_ORDERS[0], true, without, 'html a{color:var(--gd-accent)}');
  assert.equal(bare.a.color, ACCENT, 'control: without the rule, a general link colour must reach the <a> action label');
  assert.equal(bare.again.color, ACCENT, 'control: without the rule, a general link colour must reach the send-again label');
  assert.equal(bare.button.color, INK, 'control: a link colour never selects the <button> form');
  const reset = await read(LAYER_ORDERS[0], true, without, 'a{background:none;color:var(--gd-accent)}');
  assert.equal(reset.a.background, CLEAR, 'control: without the rule, a link reset must clear the background of the <a> action');
  assert.equal(reset.again.background, CLEAR, 'control: without the rule, a link reset must clear the send-again background');
} finally {
  await browser.close();
}
const limitRows = [...ROWS, ...HOVER_ROWS].filter(([name]) => isLimit(name)).length;
console.log(`action-label.smoke: ok — ${promised} controls as promised; ${limitReadings} readings in ${limitRows} LIMIT rows (known limits, not passes)`
  + ` (${ROWS.length} themes at rest + ${HOVER_ROWS.length} hovered, × 2 source orders × ${LAYER_ORDERS.length} layer statements)`);
