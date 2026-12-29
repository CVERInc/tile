// tile#304 — the page of Cards in several languages, where it meets the rest of the cardtile worker:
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
import { makeWindow } from '../w3/mini-dom.mjs';
import { DECK_JS } from './deck-assets.mjs';
import { SWITCH_JS } from './language-switch.mjs';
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

test('saving a file past the size tier: a bad `locales:` is refused, and dropping a file requires confirmation', async () => {
  const env = envWith();
  const bad = await save(env, LONG.replace('locales: [en-US, ja-JP]', 'locales: [en-US, *]'), { create: true });
  assert.equal(bad.status, 422, bad.text);
  assert.equal(bad.json.error, 'cards_locales_invalid');
  assert.equal((await save(env, LONG, { create: true })).status, 200);
  assert.equal((await saveLang(env, 'ja-JP', JA)).status, 200);
  const next = LONG.replace('locales: [en-US, ja-JP]', 'locales: [en-US]');
  const refused = await save(env, next);
  assert.equal(refused.status, 409);
  assert.deepEqual(refused.json.would_remove, ['ja-JP']);
  const drop = await save(env, next, { remove_languages: ['ja-JP'] });
  assert.equal(drop.status, 200, drop.text);
  assert.deepEqual(drop.json.languages_removed, ['ja-JP']);
  assert.equal(htmlLang((await visit(env, '/t?lang=ja-JP')).body), 'en-US');
});

// ── embeds as documents ──────────────────────────────────────────────────────────────────────────

test('an embed only a language file has is found by its own address, whatever language the frame’s request asks', async () => {
  const embed = (words) => ['- [ ] %% card: embed w=6 %%', '\t```', `\t<p>${words}</p>`, '\t```', ''].join('\n');
  const env = envWith({ CARDS_PAGE_CSP: 'enforce' });
  assert.equal((await save(env, `---\ntitle: E\nlang: en-US\nlocales: [ja-JP]\n---\n\n## grid\n\n${embed('hello')}`, { create: true })).status, 200);
  assert.equal((await saveLang(env, 'ja-JP', `## grid\n\n${embed('こんにちは')}`)).status, 200);
  const src = (html) => (/src="([^"]*_embed\/[^"]*)"/.exec(html) || [])[1];
  const frame = async (path) => (await visit(env, path, { 'sec-fetch-dest': 'iframe', 'accept-language': 'fr' })).body;
  const main = src((await visit(env, '/t')).body), ja = src((await visit(env, '/t?lang=ja-JP')).body);
  assert.match(main, /_embed\/[0-9a-f]{64}$/, 'the main file’s frame: the address it always had');
  assert.match(ja, /_embed\/[0-9a-f]{64}\?lang=ja-JP$/);
  assert.match(await frame(main), /hello/);
  assert.match(await frame(ja), /こんにちは/);
  assert.doesNotMatch(await frame(ja.replace('?lang=ja-JP', '')), /こんにちは/, 'CONTROL: the main file does not hold it');
});

// ── the place a language link carries, where one of the two files is served in windows ─────────────
/**
 * The page the worker serves at `path`, in a tab whose sessionStorage is `session`: the switch's own inline
 * script first (as in the page: it is before the deck's script tag), then deck.js over it as a pile. Where
 * the switch asks for another address (a later window), that page is loaded in the same tab, after the deck
 * of the page being left has run too.
 */
async function pile(env, path, session) {
  const url = `https://card.feelreef.com${path}`;
  const ask = (u) => worker.fetch(new Request(u, { redirect: 'manual' }), env, {});
  const html = await (await ask(url)).text();
  const win = makeWindow(html, { url, storage: { 'reef-card-layout': 'deck' }, session });
  const errors = [];
  win.console = { ...console, error: (...a) => errors.push(a.map(String).join(' ')), warn() {} };
  win.document.scrollHeightOf = () => win.innerHeight * 10;
  win.document.rectOf = () => ({ top: 0, left: 0, width: 342, height: 480, bottom: 480, right: 342 });
  const scripts = [...win.document.querySelectorAll('script')];
  const own = scripts.find((x) => x.textContent === SWITCH_JS);
  assert.ok(own, 'CONTROL: the page carries the switch');
  assert.ok(scripts.indexOf(own) < scripts.findIndex((x) => /\/_deck\/deck-/.test(x.getAttribute('src') || '')), 'CONTROL: the switch is before the deck');
  win.location.search = new URL(url).search;
  win.navigator = { languages: ['tlh'] };   // a reader of none of the languages: no bar
  win.document.currentScript = own;
  win.run(SWITCH_JS, 'switch');
  win.document.currentScript = null;
  win.run(DECK_JS, 'deck.js');
  win.document.dispatchEvent(new win.Event('DOMContentLoaded'));
  win.tick(3000);
  if (win.nav.assigns.length) {
    const next = await pile(env, win.nav.assigns[0], session);
    return { ...next, errors: [...errors, ...next.errors], hops: next.hops + 1 };
  }
  const root = win.document.documentElement;
  const top = () => win.document.querySelector('.deck-stack > .deck-card.is-top .deck-front')?.textContent.trim();
  /** the visitor riffles to tile `i` of this page, and presses the link to `tag` → the next page, in the same tab */
  const press = async (i, tag) => {
    win.__deckJump(i); win.tick(1000);
    const a = [...win.document.querySelectorAll('.st-lang a[hreflang]')].find((x) => x.getAttribute('hreflang') === tag);
    a.click();
    return pile(env, `/t${a.getAttribute('href')}`, session);
  };
  return { win, top, press, errors, path, hops: 0, rev: root.getAttribute('data-cardtile-rev'), starts: (root.getAttribute('data-cardtile-starts') || '0').split(',').map(Number) };
}

test('🔴 a language link’s place across the size tier, through the page’s own switch and the real pile: out of the windows, into them, from a later window and into one', async () => {
  const env = envWith();
  assert.equal((await save(env, LONG, { create: true })).status, 200);
  const ja = ['---', 'title: 長い', 'lang: ja-JP', '---', '', '## grid', '', ...Array.from({ length: 1500 }, (_, i) => `- [ ] %% card: text %% j${i}.`), ''].join('\n');
  assert.equal((await saveLang(env, 'ja-JP', ja)).status, 200);
  const tab = new Map();
  const en = await pile(env, '/t?lang=en-US', tab);
  assert.ok(en.rev, 'CONTROL: the main file is served in windows');
  assert.equal(en.top(), 'n0.');
  assert.ok(en.starts.length > 1 && en.starts[1] === WINDOW_TILES, 'CONTROL: the page says where its windows start');
  // out of the windows: the Japanese file is one page
  const out = await en.press(6, 'ja-JP');
  assert.equal(out.rev, null, 'CONTROL: the Japanese file is served whole');
  assert.equal(out.top(), 'j6.', 'out of the windows');
  assert.equal(tab.size, 0, 'the place was kept after it was used');
  // into them, a tile of the first window
  const into = await out.press(7, 'en-US');
  assert.equal(into.top(), 'n7.', 'into the windows');
  assert.equal(into.hops, 0);
  // from a later window, opened by its own address: the tile's number in the whole file
  const second = await pile(env, `/t?w=2&r=${en.rev}&lang=en-US`, tab);
  assert.equal(second.top(), `n${WINDOW_TILES}.`, 'CONTROL: the second window starts there');
  assert.equal((await second.press(6, 'ja-JP')).top(), `j${WINDOW_TILES + 6}.`, 'from a later window');
  // into a later window: one more page, the window that holds the tile
  const far = await out.press(WINDOW_TILES + 200, 'en-US');
  assert.equal(far.top(), `n${WINDOW_TILES + 200}.`, 'into a later window');
  assert.deepEqual([far.hops, far.path], [1, `/t?w=2&r=${en.rev}&lang=en-US`]);
  // a `w` the file does not have windows for (an old address of it): the page served whole ignores it, and so does the place
  const stray = await pile(env, '/t?w=2&lang=ja-JP', tab);
  assert.equal(stray.rev, null);
  assert.equal((await stray.press(6, 'en-US')).top(), 'n6.', 'a page served whole, opened with a window number');
  // a tile the other file does not have: its last
  assert.equal((await far.press(ON_DEMAND_TILES - WINDOW_TILES, 'ja-JP')).top(), 'j1499.');
  assert.equal(tab.size, 0);
  assert.deepEqual([en, out, into, second, far, stray].flatMap((x) => x.errors), []);
});
