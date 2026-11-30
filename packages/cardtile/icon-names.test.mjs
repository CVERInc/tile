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
import assert from 'node:assert/strict';
import test from 'node:test';
import { ICON_NAMES } from './serve/icon-names.mjs';
import { ICONS } from './serve/card-assets.mjs';
import { CELL_TYPES } from './ai-ops.mjs';
import { cardAdvice } from './card-save.mjs';
import { parseCard } from './card-core.js';

const cardOf = (...cells) => ['---', 'card-page: t', 'title: Tester', '---', '', '## grid', '', ...cells, ''].join('\n');
const unknownIcon = (md) => cardAdvice(parseCard(md), {}).find((a) => a.code === 'unknown_icon');

test('🔴 ICON_NAMES is exactly the drawn marks that ship, sorted (the zero-drift ruler)', () => {
  // Both files are written by gen-assets.mjs from icons.json. A hand edit to either one goes red here.
  assert.deepEqual(ICON_NAMES, Object.keys(ICONS).sort());
  assert.ok(ICON_NAMES.length > 0, 'setup: no icons at all');
  assert.ok(Object.isFrozen(ICON_NAMES), 'a shared list must not be pushed to by a consumer');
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
