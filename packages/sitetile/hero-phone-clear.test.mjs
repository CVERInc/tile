// `phone=clear` on a `layers=` hero: on a phone held upright the front picture stands clear of the text.
//   run: node packages/sitetile/hero-phone-clear.test.mjs   (globbed into scripts/test.sh)
//
// It is an option because it moves and shrinks the picture of a cover that is already published. What has to
// hold is that a hero without it is untouched: no attribute from either renderer, and no phone rule in
// site.css that could reach it. real-render/layered-hero.smoke.mjs measures both heroes in a browser.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseSite, parseParams, renderSiteToHtml, heroVariant, inlineHtml, bodyHtml } from './site-core.js';
import { emitHero } from '../emit/hero.mjs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const LAYERS = 'layers=/back.png|/front.png';
const page = (params) => `---\nsitetile-page: home\ntitle: T\n---\n\n## Title\n%% sitetile: hero ${params} %%\nBody.\n`;
const string = (params) => /<section class="st-hero[^>]*>/.exec(renderSiteToHtml(parseSite(page(params))))[0];
const emitted = (params) => {
  const pm = parseParams(params), v = heroVariant(pm);
  return /<section class="st-hero[^>]*>/.exec(emitHero({ id: 'h', type: 'hero', title: 'Title', params, body: 'Body.' },
    { media: 'avatar', layout: v.layout, marqueeWords: [], enter: false, layerList: v.layerList, parallax: false, logo: v.logo, logoPos: v.logoPos,
      phoneClear: v.phoneClear, bgOk: null, owner: true }, { inline: inlineHtml, block: bodyHtml }))[0];
};

test('only a hero that asks for it carries the attribute, in both renderers', () => {
  for (const html of [string, emitted]) {
    for (const value of ['clear', 'CLEAR', '" clear "']) assert.match(html(`${LAYERS} phone=${value}`), /\sdata-phone="clear"/, value);
    for (const rest of ['', ' clear', ' phone', ' phone=behind']) assert.doesNotMatch(html(LAYERS + rest), /data-phone/, rest);
    assert.doesNotMatch(html('phone=clear bg=/x.png'), /data-phone/, 'a hero without layers has no front picture');
  }
});

test('Hero.astro hands the option on', () => {
  const src = read('./astro/src/components/sections/Hero.astro');
  assert.match(src, /heroVariant\(\{[^}]*\bphone: pm\.phone\b/);
  assert.match(src, /emitHero\(section, \{[^}]*\bphoneClear: variant\.phoneClear\b/);
});

test('🔴 no media rule for a layered hero reaches one without the option', () => {
  const css = read('./astro/src/styles/site.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const open = [], found = [];
  for (const m of css.matchAll(/([^{};]*)([{};])/g)) {
    if (m[2] === '}') open.pop();
    if (m[2] !== '{') continue;
    const at = m[1].trim();
    if (open.some((o) => /^@media[^{]*max-width/.test(o)) && /st-hero-(layer|stage|overlay)/.test(at)) found.push(at);
    open.push(at);
  }
  assert.ok(found.length >= 8, `the phone rules are gone: ${found.length}`);
  for (const sel of found) assert.ok(sel.includes('[data-phone="clear"]'), sel);
});
