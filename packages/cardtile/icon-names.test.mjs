// The built-in mark names an author may write as `icon=`, as the agent door reads them.
//
//   node --test packages/cardtile/icon-names.test.mjs
//
// 🩸 `icon=` takes the keys of ICONS (serve/card-assets.mjs). Nothing an agent can read listed them:
// the param's `hint` is the human editor's sentence ("leave empty to use that site's own icon"), and
// an unknown name falls through to the site's favicon with no word said (link-marks `overrideMark`).
// An agent that wrote `icon=shopping` got a card that answered 200 and drew the wrong mark.
//
// The names go out through an AGENT-ONLY field on the param def (`names`, plus an English `note`),
// the same precedent as `spelling` and the settings' `note`: no form shows them. The human `hint`
// stays the i18n key it was, byte for byte.
//
// 🔴 The list is a literal IN ai-ops.mjs, not an import. reef-mcp vendors ai-ops.mjs as one file,
// verbatim, with nothing beside it (its vendor script copies it alone as "pure data, no imports"),
// so an import here would be ERR_MODULE_NOT_FOUND on the agent door the day it is re-vendored. The
// first test below holds the literal to the marks that ship; the second loads the file the way the
// vendor copy is loaded.
import '../../test/lib/test-tmp.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ICONS } from './serve/card-assets.mjs';
import { CELL_TYPES, ICON_NAMES } from './ai-ops.mjs';
import { cardAdvice } from './card-save.mjs';
import { parseCard } from './card-core.js';
import { renderGrid, renderDrawers } from './card-render.mjs';

const cardOf = (...cells) => ['---', 'card-page: t', 'title: Tester', '---', '', '## grid', '', ...cells, ''].join('\n');
const unknownIcon = (md) => cardAdvice(parseCard(md), {}).find((a) => a.code === 'unknown_icon');

test('🔴 ICON_NAMES is exactly the drawn marks that ship, sorted (the zero-drift ruler)', () => {
  // ICONS is written by gen-assets.mjs from icons.json; a mark added or renamed there goes red here
  // until ai-ops.mjs says the same.
  assert.deepEqual(ICON_NAMES, Object.keys(ICONS).sort());
  assert.ok(ICON_NAMES.length > 0, 'setup: no icons at all');
  assert.ok(Object.isFrozen(ICON_NAMES), 'a shared list must not be pushed to by a consumer');
});

test('🔴 ai-ops.mjs loads when it is copied alone, as reef-mcp vendors it, and still carries the names', async () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const dir = fs.mkdtempSync(join(tmpdir(), 'ai-ops-alone-'));
  try {
    const copy = join(dir, 'ai-ops.mjs');
    fs.copyFileSync(join(here, 'ai-ops.mjs'), copy);
    const alone = await import(pathToFileURL(copy).href);
    assert.deepEqual(alone.CELL_TYPES.link.params.icon.names, ICON_NAMES);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('🔴 the link cell\'s `icon` param carries the names for the agent door; the human hint is untouched', () => {
  const icon = CELL_TYPES.link.params.icon;
  assert.deepEqual(icon.names, ICON_NAMES);
  assert.equal(typeof icon.note, 'string');
  assert.match(icon.note, /unknown name/i);
  // the human editor's copy is visible UI in nine locales: it stays the key it was
  assert.equal(icon.hint, 'type.link.icon.hint');
  assert.equal(icon.label, 'type.link.icon.label');
});

test('🔴 advice: a link cell naming a mark that does not ship is reported; a real name is not', () => {
  const bad = unknownIcon(cardOf('- [ ] %% card: link w=3 icon=shopping %% [Shop](https://shop.example/)'));
  assert.ok(bad, 'icon=shopping said nothing');
  assert.deepEqual(bad.where, [{ cell: 'link', icon: 'shopping' }]);
  for (const name of ICON_NAMES) assert.ok(bad.say.includes(name), `say does not list ${name}: ${bad.say}`);
  // CONTROL: a name that ships, and a link with no icon at all
  assert.equal(unknownIcon(cardOf('- [ ] %% card: link w=3 icon=shop %% [Shop](https://shop.example/)')), undefined);
  assert.equal(unknownIcon(cardOf('- [ ] %% card: link w=3 %% [Shop](https://shop.example/)')), undefined);
});

test('🔴 advice: a social line naming a mark that does not ship is reported, by the line\'s cell', () => {
  const md = cardOf(
    '- [ ] %% card: social w=6 %% [IG](https://instagram.example/me) icon=instagram',
    '\t[Shop](https://shop.example/) icon=shopping',
    '\thttps://other.example/ icon=nope',
    '- [ ] %% card: link w=3 icon=tiktok %% [T](https://t.example/)',
  );
  const bad = unknownIcon(md);
  assert.ok(bad, 'the social lines said nothing');
  assert.deepEqual(bad.where, [
    { cell: 'social', icon: 'shopping' },
    { cell: 'social', icon: 'nope' },
    { cell: 'link', icon: 'tiktok' },
  ]);
  // CONTROL: the same card with every name corrected says nothing
  assert.equal(unknownIcon(md.replace('icon=shopping', 'icon=shop').replace('icon=nope', 'icon=x').replace('icon=tiktok', 'icon=threads')), undefined);
});

// 🩸 Round 1 (review of 3e92db2): the advice read `model.cells` only, but `renderDrawers` draws each
// back lane's link and social cells through the same `renderGrid`, so an unknown name behind the card
// fell back with no word said. And the advice trimmed the name where the renderer does not.
const backOf = (...cells) => cardOf('- [ ] %% card: link w=3 %% [Home](https://home.example/)', '', '## back: more | More', '', ...cells);

test('🔴 advice: an unknown icon= in a BACK lane is reported, link cell and social line alike', () => {
  const md = backOf(
    '- [ ] %% card: link w=3 icon=shopping %% [Shop](https://shop.example/)',
    '- [ ] %% card: social w=6 %% [IG](https://instagram.example/me) icon=nope',
  );
  assert.equal(parseCard(md).drawers.length, 1, 'setup: the back lane did not parse as a lane');
  const bad = unknownIcon(md);
  assert.ok(bad, 'the back lane said nothing');
  assert.deepEqual(bad.where, [{ cell: 'link', icon: 'shopping' }, { cell: 'social', icon: 'nope' }]);
  // CONTROL: corrected names in the back lane say nothing
  assert.equal(unknownIcon(md.replace('icon=shopping', 'icon=shop').replace('icon=nope', 'icon=x')), undefined);
});

test('🔴 advice: a padded icon=" shop " is reported, because the renderer does not trim it either', () => {
  const md = cardOf('- [ ] %% card: link w=3 icon=" shop " %% [Shop](https://shop.example/)');
  assert.equal(parseCard(md).cells[0].params.icon, ' shop ', 'setup: the parser no longer keeps the padding');
  const bad = unknownIcon(md);
  assert.ok(bad, 'icon=" shop " said nothing');
  assert.deepEqual(bad.where, [{ cell: 'link', icon: ' shop ' }]);
  assert.ok(bad.say.includes('icon=" shop "'), `the padding is invisible in say: ${bad.say}`);
});

// The one guarantee the two tests above are instances of: for every icon= the advice sees, it reports
// exactly when the card does NOT draw that mark. Read off the real render, front and back.
test('🔴 advice and render agree on every icon= (front, back, padded, inherited key)', () => {
  const names = [...ICON_NAMES, ' shop ', 'shop ', 'shopping', 'constructor', 'toString', '_default'];
  for (const name of names) {
    for (const where of ['front', 'back']) {
      const cell = `- [ ] %% card: link w=3 icon="${name}" %% [Shop](https://shop.example/)`;
      const md = where === 'front' ? cardOf(cell) : backOf(cell);
      const model = parseCard(md);
      const ctx = { icons: ICONS };
      const html = renderGrid(model, ctx) + renderDrawers(model, ctx);
      const drawn = Object.prototype.hasOwnProperty.call(ICONS, name) && html.includes(ICONS[name]);
      const reported = !!unknownIcon(md);
      assert.equal(reported, !drawn, `${where} icon="${name}": drawn=${drawn} reported=${reported}`);
    }
  }
});
