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

test('saving a file past the size tier: a bad `locales:` is refused, and a language it drops loses its file', async () => {
  const env = envWith();
  const bad = await save(env, LONG.replace('locales: [en-US, ja-JP]', 'locales: [en-US, *]'), { create: true });
  assert.equal(bad.status, 422, bad.text);
  assert.equal(bad.json.error, 'cards_locales_invalid');
  assert.equal((await save(env, LONG, { create: true })).status, 200);
  assert.equal((await saveLang(env, 'ja-JP', JA)).status, 200);
  const drop = await save(env, LONG.replace('locales: [en-US, ja-JP]', 'locales: [en-US]'));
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
/** the page the worker serves at `path`, then deck.js over it as a pile, in a tab whose sessionStorage is `session` */
async function pile(env, path, session) {
  const url = `https://card.feelreef.com${path}`;
  const ask = (u) => worker.fetch(new Request(u, { redirect: 'manual' }), env, {});
  const win = makeWindow(await (await ask(url)).text(), { url, storage: { 'reef-card-layout': 'deck' }, session });
  const errors = [];
  win.console = { ...console, error: (...a) => errors.push(a.map(String).join(' ')), warn() {} };
  win.document.scrollHeightOf = () => win.innerHeight * 10;
  win.document.rectOf = () => ({ top: 0, left: 0, width: 342, height: 480, bottom: 480, right: 342 });
  const asked = [];
  win.fetch = async (u) => {
    let to = new URL(u, url);
    asked.push(to.pathname + to.search);
    let r = await ask(to.href);
    for (let k = 0; k < 5 && (r.status === 301 || r.status === 302); k++) { to = new URL(r.headers.get('location'), to); r = await ask(to.href); }
    return { ok: r.ok, status: r.status, text: () => r.text() };
  };
  win.run(DECK_JS, 'deck.js');
  win.tick(3000);
  const top = () => win.document.querySelector('.deck-stack > .deck-card.is-top .deck-front')?.textContent.trim();
  return { win, top, asked, errors, rev: win.document.documentElement.getAttribute('data-cardtile-rev') };
}

test('a language link’s place across the size tier: the pile takes what the switch hands it, on a page served whole and on one served in windows', async () => {
  const env = envWith();
  assert.equal((await save(env, LONG, { create: true })).status, 200);
  const ja = ['---', 'title: 長い', 'lang: ja-JP', '---', '', '## grid', '', ...Array.from({ length: 1500 }, (_, i) => `- [ ] %% card: text %% j${i}.`), ''].join('\n');
  assert.equal((await saveLang(env, 'ja-JP', ja)).status, 200);
  const tab = (place) => new Map([['reef-card-window', JSON.stringify(place)]]);
  // out of the windows: the Japanese file is one page, and takes the place as a language link leaves it
  const left = (i) => ({ p: '/t', rev: null, lang: 1, i });
  const out = await pile(env, '/t?lang=ja-JP', tab(left(6)));
  assert.equal(out.rev, null, 'CONTROL: the Japanese file is served whole');
  assert.equal(out.top(), 'j6.');
  // into them: the main file carries a revision. As the link left it, the pile does not take the place…
  const plain = await pile(env, '/t?lang=en-US', tab(left(6)));
  assert.ok(plain.rev, 'CONTROL: the main file is served in windows');
  assert.equal(plain.top(), 'n0.', 'CONTROL: this is why the switch rewrites the place on such a page (language-switch.test.mjs)');
  // …and as the switch rewrites it there (the page's own revision, its first window), it does
  const session = tab({ p: '/t', rev: plain.rev, w: 1, i: 6 });
  const into = await pile(env, '/t?lang=en-US', session);
  assert.equal(into.top(), 'n6.', 'the main file did not open on the tile the visitor was on');
  assert.equal(session.size, 0, 'the place was kept after it was used');
  // a tile after the first window: the last tile of the first window; a tile the other file has not: its last
  assert.equal((await pile(env, '/t?lang=en-US', tab({ p: '/t', rev: plain.rev, w: 1, i: 1200 }))).top(), `n${WINDOW_TILES - 1}.`);
  assert.equal((await pile(env, '/t?lang=ja-JP', tab(left(4000)))).top(), 'j1499.');
  assert.deepEqual([...out.errors, ...plain.errors, ...into.errors], []);
});
