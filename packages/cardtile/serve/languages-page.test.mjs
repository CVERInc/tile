// tile#304 — the page of a Card in several languages, where it meets the rest of the cardtile worker:
//
//   one language, one page   whatever chose a language (`?lang=` in any spelling, a header in any order, with
//                            or without `?ref=`, the open stage's mirror), the HTML is the same bytes: a
//                            cache, a crawler and a visitor who was sent a link all hold the same page
//   canonical / hreflang     decided by the file served and by nothing else; the main file's own language is
//                            always among the alternates, listed in `locales:` or not
//   windows                  a file past the size tier: the links between its windows keep its language
//   embeds                   an embed's own document is found in the file that drew it
//
// run: node --test packages/cardtile/serve/languages-page.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import worker from './card-worker.mjs';
import { parseCard, serializeCard } from '../card-core.js';
import { ON_DEMAND_TILES, WINDOW_TILES } from './size-tier.mjs';
import { MAIN, JA, save, saveLang, visit, htmlLang, hreflangs, canonicalOf, envWith, withMain, withJapanese } from './languages-harness.mjs';

// the spelling an owner writes who reads `locales:` as "the OTHER languages"
const OTHERS = MAIN.replace('locales: [en-US, ja-JP, zh-TW]', 'locales: [ja-JP]');

test('one language, one page: every request that resolves to a language gets the same bytes', async () => {
  const env = await withJapanese({ CARDS_HOST_OPEN: 'reef.cards' });
  const T = {
    'ja-JP': [['/t?lang=ja-JP'], ['/t?lang=JA_jp'], ['/t?lang=ja'], ['/t?lang=ja-JP&ref=someone'], ['/t', 'ja'], ['/t', 'ja-JP'], ['/t', 'ja,en;q=0.5'],
      ['/t', 'en;q=0.1, JA-jp;q=0.9'], ['/t', 'fr, ja;q=0.2'], ['/t?ref=someone', 'ja'], ['/t?lang=ja-JP', 'en'], ['/t?lang=ja-JP', undefined, 'reef.cards'], ['/t', 'ja', 'reef.cards']],
    'en-US': [['/t'], ['/t', 'en'], ['/t', 'en-GB,ja;q=0.5'], ['/t', 'fr'], ['/t?lang=en-US'], ['/t?lang=en-US', 'ja'], ['/t?lang=EN'], ['/t?lang=fr', 'ja'], ['/t?ref=someone'],
      ['/t', undefined, 'reef.cards'], ['/t?lang=en-US', 'ja', 'reef.cards']],
  };
  for (const [lang, asks] of Object.entries(T)) {
    let first = null;
    for (const [path, al, host] of asks) {
      const v = await visit(env, path, al == null ? {} : { 'accept-language': al }, host);
      const what = `${host || ''}${path} [${al}]`;
      assert.equal(v.status, 200, what);
      assert.equal(htmlLang(v.body), lang, what);
      first ??= v.body;
      assert.equal(v.body, first, `${what} is the ${lang} page, byte for byte`);
    }
  }
  assert.notEqual((await visit(env, '/t?lang=ja')).body, (await visit(env, '/t')).body, 'CONTROL: two languages are two pages');
});

test('canonical: the page of a language file is its `?lang=` address, the main file’s the bare one, however it was chosen', async () => {
  const env = await withJapanese();
  for (const [path, al] of [['/t?lang=ja', undefined], ['/t', 'ja']]) {
    assert.equal(canonicalOf((await visit(env, path, al ? { 'accept-language': al } : {})).body), 'https://card.feelreef.com/t?lang=ja-JP', `${path} [${al}]`);
  }
  for (const path of ['/t', '/t?lang=en-US', '/t?lang=fr']) assert.equal(canonicalOf((await visit(env, path)).body), 'https://card.feelreef.com/t', path);
});

test('the main file’s own language is an alternate whether `locales:` lists it or not', async () => {
  const env = await withMain({}, OTHERS);
  assert.equal((await saveLang(env, 'ja-JP', JA)).status, 200);
  for (const path of ['/t', '/t?lang=ja-JP']) {
    assert.deepEqual(hreflangs((await visit(env, path)).body).map(([t]) => t), ['en-US', 'ja-JP', 'x-default'], path);
  }
});

// ── past the size tier ───────────────────────────────────────────────────────────────────────────

const link = (html, rel) => (new RegExp(`<a rel="${rel}" href="([^"]*)"`).exec(html) || [])[1]?.replaceAll('&amp;', '&');
const LONG = serializeCard(parseCard(['---', 'title: Long', 'lang: en-US', 'locales: [en-US, ja-JP]', '---', '', '## grid', '',
  ...Array.from({ length: ON_DEMAND_TILES + 1 }, (_, i) => `- [ ] %% card: text %% n${i}.`), ''].join('\n')));

test('a file served in windows: the links between them keep its language, for a visitor whose browser asks for another', async () => {
  const env = envWith();
  assert.equal((await save(env, LONG, { create: true })).status, 200);
  assert.equal((await saveLang(env, 'ja-JP', JA.replace(' avatar="asset:pic"', ''))).status, 200);
  const ja = { 'accept-language': 'ja' };
  assert.equal(htmlLang((await visit(env, '/t', ja)).body), 'ja-JP', 'CONTROL: this browser gets the Japanese file');
  const first = await visit(env, '/t?lang=en-US', ja);
  const next = link(first.body, 'next');
  assert.match(next, /^\/t\?w=2&r=[0-9a-f]+&lang=en-US$/);
  const second = await visit(env, next, ja);
  assert.equal(second.status, 200);
  assert.equal(htmlLang(second.body), 'en-US');
  assert.match(second.body, new RegExp(`>n${WINDOW_TILES}\\.<`), 'the second window of the same file');
  assert.equal(link(second.body, 'prev'), '/t?lang=en-US');
  assert.equal(canonicalOf(second.body), 'https://card.feelreef.com/t?w=2');
  assert.deepEqual(hreflangs(second.body), [], 'a window after the first is not a page the other languages have');
  // a revision that is gone sends the reader to the same window of the same language
  const res = await worker.fetch(new Request('https://card.feelreef.com/t?w=2&r=0000&lang=en-US', { headers: ja }), env, {});
  assert.equal(res.status, 302);
  const to = new URL(res.headers.get('location'));
  assert.equal(to.pathname + to.search, next);
});

// ── embeds as documents ──────────────────────────────────────────────────────────────────────────
