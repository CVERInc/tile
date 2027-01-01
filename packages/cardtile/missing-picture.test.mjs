// A picture the card does not hold draws nothing — never an empty `<img src="">`.
//
// `resolveAsset` answers '' (not null) for an `asset:` id the card's `## assets` lane does not carry.
// The slideshow filtered its pictures with `!= null`, so every missing one survived as a slide:
// a two-id `slides` cell with both ids missing was drawn as two `<img src="">` figures, prev/next
// arrows and two dots — on the wall a 78px box of arrows around nothing. An empty src is not "no
// image" either: per HTML it resolves to the CURRENT DOCUMENT, so the browser fetches the page as a
// picture and fails. The same file already draws nothing for a `feature` and a `profile` with no
// picture; this holds the rest of the cells to that rule, on one page that names a missing id in
// every place a picture can go.
//   run: node packages/cardtile/missing-picture.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCard } from './card-core.js';
import { renderGrid, renderPage } from './card-render.mjs';
import { CELL_TYPES, UNIVERSAL } from './ai-ops.mjs';
import { PICTURE_PARAMS } from './card-save.mjs';

test('PICTURE_PARAMS covers every tile parameter the renderer resolves as a picture', () => {
  // Probe one field at a time so an unrelated setting cannot mask a lookup.
  // A video needs a source, and only bubbles with slides draw a background.
  const defaults = { video: { yt: 'abcdefghijk' }, slides: { images: 'https://example.com/a.png' } };
  for (const [type, def] of Object.entries(CELL_TYPES)) {
    const pictures = new Set();
    for (const kind of def.params?.kind?.options ?? [undefined]) {
      for (const name of Object.keys({ ...UNIVERSAL, ...def.params })) {
        const params = { ...defaults[type], kind, [name]: 'asset:probe' };
        const cell = { type, params, body: '[Link](https://example.com)' };
        const assets = { get probe() { pictures.add(name); return undefined; } };
        renderGrid({ cols: 6, cells: [cell] }, { assets });
      }
    }
    assert.deepEqual(new Set(PICTURE_PARAMS[type]), pictures, type);
  }
});

const card = (lines) => '---\ncard-page: x\n---\n\n## grid\n\n' + lines.join('\n') + '\n';
const grid = (lines, ctx = {}) => renderGrid(parseCard(card(lines)), ctx);
const URL1 = 'https://i.example/1.png';

test('a `slides` cell whose pictures are all missing draws nothing live, and the unset outline in the editor', () => {
  for (const line of [
    '- [ ] %% card: slides w=6 images="asset:gone-a,asset:gone-b" %%',
    '- [ ] %% card: slides w=6 kind=bubbles images="asset:gone-a" %%',
    // a list that names nothing is the same as one whose names are all missing
    '- [ ] %% card: slides kind=slider w=6 %%',
  ]) {
    const live = grid([line]);
    assert.doesNotMatch(live, /data-coral-type="slides"/, `live, a cell was drawn for: ${line}`);
    assert.doesNotMatch(live, /<figure|st-slide-nav|st-slider-dots/, `live, a slide or its arrows were drawn for: ${line}`);
    const edit = grid([line], { editIndex: true });
    assert.match(edit, /class="st-cell [^"]*st-cell-unset[^"]*" data-span="6x1" data-w="6" data-cell="0"/, `edit, no outline to tap for: ${line}`);
    assert.match(edit, /\+ Add a picture/, `edit, the outline does not say what is missing: ${line}`);
    assert.doesNotMatch(edit, /<img|<figure/, `edit, a picture element was drawn for: ${line}`);
  }
});

test('a `slides` cell with one missing picture and one real one is a single slide, with no arrows and no dots', () => {
  const html = grid([`- [ ] %% card: slides w=6 images="asset:gone-a,${URL1}" %%`]);
  assert.equal((html.match(/<figure/g) || []).length, 1, 'the missing picture is still a slide');
  assert.match(html, new RegExp(`<img src="${URL1}"`));
  assert.doesNotMatch(html, /src=""/);
  assert.doesNotMatch(html, /class="st-slider-dots"/, 'dots for one slide');
  assert.match(html, /\.st-slide-nav,\.st-slider-dots\{display:none\}/, 'arrows on one slide read as broken');
});

test('🔴 no `src=""` anywhere on a page that names a missing picture in every place a picture can go', () => {
  const lines = [
    '- [ ] %% card: profile w=6 avatar=asset:gone %% Tagline',
    '- [ ] %% card: feature w=3 img=asset:gone href=https://example.org/ %%',
    '- [ ] %% card: feature w=6 img=asset:gone title=Missing cta=Go href=https://example.org/ %% NEW',
    '- [ ] %% card: link w=6 iconimg=asset:gone %% [Read](https://example.org/read)',
    '- [ ] %% card: video w=6 poster=asset:gone yt=dQw4w9WgXcQ %%',
    '- [ ] %% card: slides w=6 images="asset:gone-a,asset:gone-b" %%',
    `- [ ] %% card: slides w=6 images="asset:gone-a,${URL1}" %%`,
    '- [ ] %% card: slides kind=bubbles images="asset:gone-a,asset:gone-b" %%',
    `- [ ] %% card: slides kind=bubbles images="asset:gone-a,${URL1}" %%`,
  ];
  const model = parseCard(card(lines));
  assert.equal(model.cells.length, lines.length, 'CONTROL: every line parses to a cell');
  for (const ctx of [{}, { editIndex: true }]) {
    const html = renderPage(model, ctx);
    const empties = [...html.matchAll(/<[a-z]+[^>]*\bsrc=""[^>]*>/g)].map((m) => m[0].slice(0, 120));
    assert.deepEqual(empties, [], `${ctx.editIndex ? 'editor' : 'live'}: elements with an empty src`);
  }
  // CONTROL: the page is not empty — the real picture and the copy are on it
  const live = renderPage(model);
  assert.match(live, new RegExp(`src="${URL1}"`));
  assert.match(live, /Missing/);
});

test('a link whose `iconimg` is missing falls back to its mark, as a refused one does', () => {
  const missing = grid(['- [ ] %% card: link w=6 iconimg=asset:gone %% [Read](https://example.org/read)']);
  const none = grid(['- [ ] %% card: link w=6 %% [Read](https://example.org/read)']);
  assert.doesNotMatch(missing, /class="[^"]*st-cell-icon-art/, 'the missing picture was still drawn as the icon');
  assert.equal(missing, none, 'a missing iconimg should draw exactly what no iconimg draws');
});
