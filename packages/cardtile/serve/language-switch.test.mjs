// tile#348 — the visitor's language switch: the footer's segment (in the page) and the bar (made in the browser).
//
// The page's half goes through the Worker's own fetch handler; the browser's half (SWITCH_JS) runs here against
// a stand-in document that holds only what it touches. What needs layout, a deck and a real navigation is
// w3/deck-languages.smoke.mjs.
//
// run: node --test packages/cardtile/serve/language-switch.test.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import vm from 'node:vm';
import { languageSwitch, languageNames, dirOf, SWITCH_JS } from './language-switch.mjs';
import { matchTag } from '../languages.mjs';
import { MAIN, PLAIN, JA, saveLang, visit, withMain, withJapanese } from './languages-harness.mjs';

const segment = (html) => (/<details class="st-lang"[\s\S]*?<\/details>/.exec(html) || [''])[0];
const entries = (html) => [...segment(html).matchAll(/<a href="([^"]*)" hreflang="([^"]*)" lang="([^"]*)"( aria-current="true")?><bdi>([^<]*)<\/bdi><\/a>/g)]
  .map(([, href, tag, lang, current, name]) => ({ href, tag, lang, current: !!current, name }));

// ── the segment ──────────────────────────────────────────────────────────────────────────────────

test('the switch lists exactly the languages there is a file for, each at ?lang=, and marks the one served', async () => {
  const env = await withJapanese();
  const row = (tag, name, current) => ({ href: `?lang=${tag}`, tag, lang: tag, current, name });
  assert.deepEqual(entries((await visit(env, '/t')).body), [row('en-US', 'English', true), row('ja-JP', '日本語', false)], 'zh-TW is listed and has no file');
  assert.deepEqual(entries((await visit(env, '/t?lang=ja-JP')).body), [row('en-US', 'English', false), row('ja-JP', '日本語', true)]);
  assert.equal((await saveLang(env, 'zh-TW', JA.replace('lang: ja-JP', 'lang: zh-TW'))).status, 200);
  assert.deepEqual(entries((await visit(env, '/t')).body).map((e) => e.name), ['English', '日本語', '繁體中文'], 'CONTROL: once it has one, it is there');
});

test('no switch where there is nothing to switch to: one language, or languages listed with no file yet', async () => {
  for (const [md, what] of [[PLAIN, 'no locales:'], [MAIN, 'no file yet']]) {
    const { body } = await visit(await withMain({}, md), '/t');
    assert.doesNotMatch(body, /st-lang|st-lingo|reef-lingo/, what);
    assert.match(body, /<footer class="st-footer"><div>[^\n]*?<\/div><\/footer>/, what);
  }
});

test('the switch uses the served language for both words or English for both', () => {
  // the words a page in `tag` shows: the footer's word (the bar says it too) and the bar's close button's name
  const wordsOf = (tag) => { const m = /data-close="([^"]*)"><summary>([^<]*)<\/summary>/.exec(languageSwitch(['en-US', 'ja-JP', tag], tag)); return { word: m[2], close: m[1] }; };
  const english = wordsOf('en-US');
  assert.deepEqual(english, { word: 'Language', close: 'Close' });
  // Every supported language, regional variants and three English fallbacks.
  const tags = ['en-US', 'en-GB', 'zh-TW', 'zh-HK', 'zh-CN', 'ja-JP', 'ko-KR', 'de', 'de-AT', 'fr', 'fr-CA', 'es', 'es-419', 'pt', 'pt-BR', 'ar', 'it', 'nl'];
  const whole = [];
  for (const tag of tags) {
    const w = wordsOf(tag);
    const inEnglish = [w.word === english.word, w.close === english.close];
    assert.equal(inEnglish[0], inEnglish[1], `${tag}: "${w.word}" beside "${w.close}"`);
    if (!inEnglish[0]) whole.push(tag);
  }
  assert.deepEqual(whole, ['zh-TW', 'zh-HK', 'zh-CN', 'ja-JP', 'ko-KR', 'de', 'de-AT', 'fr', 'fr-CA', 'es', 'es-419', 'pt', 'pt-BR'],
    'CONTROL: languages with both words translated');
});

test('the footer label and close button name follow the served file’s language', () => {
  const T = [['en-US', 'Language', 'Close', 'ltr'], ['zh-TW', '語言', '關閉', 'ltr'], ['zh-CN', '语言', '关闭', 'ltr'], ['ja-JP', '言語', '閉じる', 'ltr'], ['ko-KR', '언어', '닫기', 'ltr'],
    ['de', 'Sprache', 'Schließen', 'ltr'], ['fr', 'Langue', 'Fermer', 'ltr'], ['es', 'Idioma', 'Cerrar', 'ltr'],
    ['pt-BR', 'Idioma', 'Fechar', 'ltr'], ['pt-PT', 'Idioma', 'Fechar', 'ltr'], ['ar', 'Language', 'Close', 'rtl']];
  for (const [tag, word, close, dir] of T) {
    const s = segment(languageSwitch(['en-US', 'fr', tag], tag));
    assert.ok(s.startsWith(`<details class="st-lang" dir="${dir}" data-close="${close}"><summary>${word}</summary>`), `${tag}: ${s.slice(0, 120)}`);
  }
});

test('every language is named by itself, and no two entries of one list read alike', () => {
  assert.deepEqual(languageNames(['en-US', 'de', 'pt-BR', 'ar', 'zh-CN']), ['English', 'Deutsch', 'Português (Brasil)', 'العربية', '简体中文']);
  for (const tags of [['en-US', 'en-GB'], ['zh-TW', 'zh-HK'], ['ja', 'ja-JP'], ['sl-rozaj', 'sl-nedis']]) {
    assert.equal(new Set(languageNames(tags)).size, 2, `${tags}: ${languageNames(tags)}`);
  }
});

test('dirOf: the script a tag names, else the one its language is usually written in', () => {
  const T = { ar: 'rtl', 'ar-EG': 'rtl', he: 'rtl', 'fa-IR': 'rtl', ur: 'rtl', 'ku-Arab': 'rtl', 'ar-Latn': 'ltr', 'uz-Latn-UZ': 'ltr', en: 'ltr', 'zh-Hant-TW': 'ltr', '': 'ltr' };
  for (const [tag, dir] of Object.entries(T)) assert.equal(dirOf(tag), dir, tag);
});

test('the page policy names the switch’s script on a page that has it, and says nothing new on one that has not', async () => {
  const hash = `'sha256-${createHash('sha256').update(SWITCH_JS, 'utf8').digest('base64')}'`;
  const policy = async (md) => {
    const env = await withMain({ CARDS_PAGE_CSP: 'enforce' }, md);
    if (md !== PLAIN) assert.equal((await saveLang(env, 'ja-JP', JA)).status, 200);
    const v = await visit(env, '/t');
    return { csp: v.headers.get('content-security-policy'), body: v.body };
  };
  const several = await policy(MAIN), one = await policy(PLAIN);
  assert.ok(several.body.includes(`<script>${SWITCH_JS}</script>`));
  assert.ok(several.csp.includes(hash));
  assert.ok(one.csp && !one.csp.includes(hash));
});

// ── the bar ──────────────────────────────────────────────────────────────────────────────────────

/** SWITCH_JS on a page that lists `tags` and is in `served`, in a browser that prefers `languages` → what it did */
function browse(tags, served, languages, { store = new Map(), path = '/t', search = '', pile = null, wall = null, session = new Map() } = {}) {
  const on = {}, page = pile || wall || {}, went = [], scrolled = [];
  // the wall's tiles, 100 high, tile `wall.at` across the middle of the screen
  const cells = wall ? Array.from({ length: wall.n }, (_, k) => ({ closest: () => null, classList: { contains: () => false },
    getBoundingClientRect: () => ({ top: 350 + (k - wall.at) * 100, bottom: 450 + (k - wall.at) * 100, height: 100 }), scrollIntoView: () => scrolled.push(k) })) : [];
  const next = page.next ? { getAttribute: () => page.next } : null;
  const node = (tag, attrs = {}) => ({
    tag, attrs, children: [], textContent: '', className: '', listeners: {},
    getAttribute(k) { return this.attrs[k] ?? null; }, setAttribute(k, v) { this.attrs[k] = v; },
    addEventListener(k, f) { this.listeners[k] = f; }, append(...c) { this.children.push(...c); },
    remove() { body.children = body.children.filter((c) => c !== this); }, contains: () => false,
    cloneNode() { return Object.assign(node(tag, { ...attrs }), { textContent: this.textContent }); },
  });
  const links = tags.map((t) => node('a', { href: `?lang=${t}`, hreflang: t, ...(t === served ? { 'aria-current': 'true' } : {}) }));
  const word = Object.assign(node('summary'), { textContent: 'WORD' });
  const own = node('a', { href: path });
  const seg = Object.assign(node('details', { 'data-close': 'CLOSE' }), { dir: 'ltr', open: false,
    querySelectorAll: () => links, querySelector: (q) => (q === 'summary' ? word : links.find((a) => a.attrs['aria-current'])) });
  const body = { children: [], appendChild(c) { this.children.push(c); } };
  const document = { currentScript: { previousElementSibling: seg }, documentElement: { classList: { contains: (c) => c === 'deck' && !!pile }, hasAttribute: (k) => k === 'data-cardtile-rev' && !!page.rev,
    getAttribute: (k) => (k === 'data-cardtile-rev' && page.rev ? page.rev : k === 'data-cardtile-starts' && page.rev && page.starts ? page.starts.join(',') : null) }, body,
    createElement: node, addEventListener: (k, f) => { on[k] = f; }, querySelectorAll: () => cells, querySelector: (q) => (/rel="next"/.test(q) ? next : own) };
  const kv = (m) => ({ getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) });
  vm.runInNewContext(SWITCH_JS, { document, window: pile ? { __deckCur: () => pile.cur } : {}, navigator: { languages }, location: { pathname: path, search, replace: (u) => went.push(u) }, URLSearchParams,
    scrollY: wall ? 500 : 0, innerHeight: 800, localStorage: kv(store), sessionStorage: kv(session) });
  assert.equal(body.children.length, 0, 'nothing before the page is parsed');
  on.DOMContentLoaded();
  const bar = body.children[0] || null;
  /** a plain press on the link to `tag` → the place the page left for the next one (null: none) */
  const press = (tag) => { links.find((a) => a.attrs.hreflang === tag).listeners.click({}); const s = session.get('reef-card-window'); return s == null ? null : JSON.parse(s); };
  return { bar, offered: bar ? bar.children[1].attrs.hreflang : null, own: own.attrs.href, store, shown: () => body.children.length, press, session, went, scrolled };
}

test('the bar: shown when the browser’s language has a file and is not the one served; hidden otherwise', () => {
  const tags = ['en-US', 'ja-JP'];
  const T = [
    // [served, navigator.languages, offered, why]
    ['en-US', ['ja'], 'ja-JP', 'a Japanese reader on the English page'],
    ['ja-JP', ['en-GB', 'ja'], 'en-US', 'an English reader on the Japanese page: the main file is a language too'],
    ['en-US', ['fr', 'ja', 'en'], 'ja-JP', 'the first language the Cards are served in, as the server walks them'],
    ['ja-JP', ['ja-JP'], null, 'already theirs'],
    ['en-US', ['en-GB'], null, 'the same language'],
    ['en-US', ['fr', 'de'], null, 'nothing for them'],
    ['en-US', ['*', ''], null, 'not a language'],
  ];
  for (const [served, languages, offered, why] of T) assert.equal(browse(tags, served, languages).offered, offered, why);
});

test('the bar says the segment’s own words, and closing it is remembered in this browser for these Cards', () => {
  const first = browse(['en-US', 'ja-JP'], 'en-US', ['ja']);
  const [word, link, close] = first.bar.children;
  assert.deepEqual([first.bar.attrs['aria-label'], word.textContent, link.attrs.href, close.attrs['aria-label']], ['WORD', 'WORD', '?lang=ja-JP', 'CLOSE']);
  close.onclick();
  assert.equal(first.shown(), 0);
  const { store } = first;
  assert.equal(browse(['en-US', 'ja-JP'], 'en-US', ['ja'], { store }).bar, null, 'the next visit');
  assert.equal(browse(['en-US', 'ja-JP'], 'en-US', ['ja'], { store, path: '/other' }).offered, 'ja-JP', 'CONTROL: other Cards');
});

test('the browser picks by the server’s rule: SWITCH_JS and matchTag agree on every request', () => {
  const lists = [['en-US', 'ja-JP', 'zh-TW'], ['zh-CN', 'zh-TW'], ['zh-Hans', 'zh-Hant', 'en'], ['es-419', 'pt-BR', 'pt-PT', 'sl-rozaj'], ['zh', 'en-GB', 'en-US']];
  const asks = ['en', 'EN-us', 'en_GB', 'en-AU', 'zh', 'zh-CN', 'zh-SG', 'zh-MY', 'zh-HK', 'zh-MO', 'zh-Hant-TW', 'zh-Hans-CN', 'zh-hant', 'ja-JP-osaka', 'es', 'es-MX', 'es-419', 'pt', 'pt-AO',
    'sl', 'sl-nedis', 'fr', '*', '', 'e', 'en-', 'en-x-private', 'de-u-co-phonebk', '<x>', `en-${'a'.repeat(8)}-${'b'.repeat(8)}-${'c'.repeat(8)}-${'d'.repeat(8)}`];
  let hits = 0;
  for (const tags of lists) for (const ask of asks) {
    const want = matchTag(ask, tags);
    assert.equal(browse(tags, null, [ask]).offered, want, `${ask} of ${tags}`);
    if (want) hits++;
  }
  assert.equal(hits, 52, 'CONTROL: how many of them match something');
});

test('the footer’s link to its own page keeps a language that is in the address, and only then', () => {
  assert.equal(browse(['en-US', 'ja-JP'], 'ja-JP', ['ja'], { search: '?lang=ja' }).own, '/t?lang=ja-JP');
  assert.equal(browse(['en-US', 'ja-JP'], 'ja-JP', ['ja'], { search: '?ref=x' }).own, '/t');
});

test('🔴 a language link in a pile carries the tile the visitor is on, out of Cards served in windows and into them', () => {
  const tags = ['en-US', 'ja-JP'], place = { p: '/t', rev: null, lang: 1, i: 6 };
  const kept = (session) => (session.has('reef-card-window') ? JSON.parse(session.get('reef-card-window')) : null);
  // leaving: the place names the tile's number in the Cards, and no revision
  assert.deepEqual(browse(tags, 'ja-JP', ['ja'], { pile: { cur: 6 } }).press('en-US'), place, 'CONTROL: Cards served whole');
  assert.deepEqual(browse(tags, 'en-US', ['en'], { pile: { cur: 6, rev: 'abc' } }).press('ja-JP'), place, 'the first page of Cards served in windows');
  assert.deepEqual(browse(tags, 'en-US', ['en'], { pile: { cur: 6, rev: 'abc' }, search: '?w=1&r=abc&lang=en-US' }).press('ja-JP'), place);
  // a later window whose page does not say where it starts (a page made before it did) leaves none: never a wrong tile
  assert.equal(browse(tags, 'en-US', ['en'], { pile: { cur: 6, rev: 'abc' }, search: '?w=3&r=abc&lang=en-US' }).press('ja-JP'), null);
  assert.equal(browse(tags, 'en-US', ['en'], { pile: { cur: 0, rev: 'abc' } }).press('ja-JP'), null, 'the first tile needs no place');
  // arriving: before the deck reads it, a page served in windows makes the place one of its own first window
  // (the kind the deck takes there: languages-page.test.mjs); a page served whole leaves it as it is
  const arrive = (pile, search = '?lang=en-US', left = place) => kept(browse(tags, 'en-US', ['en'], { pile, search, session: new Map([['reef-card-window', JSON.stringify(left)]]) }).session);
  assert.deepEqual(arrive({ cur: 0, rev: 'abc' }), { p: '/t', rev: 'abc', w: 1, i: 6 });
  assert.deepEqual(arrive({ cur: 0 }), place, 'CONTROL: a page served whole');
  assert.equal(arrive({ cur: 0, rev: 'abc' }, '?w=2&r=abc&lang=en-US'), null, 'a later window is not where a link leads: a place found there is nobody\'s');
  const own = { p: '/t', rev: 'old', w: 2, i: 6 };
  assert.deepEqual(arrive({ cur: 0, rev: 'abc' }, '?lang=en-US', own), own, 'CONTROL: the deck\'s own place (a changed revision) is not touched');
  assert.deepEqual(arrive({ cur: 0, rev: 'abc' }, '?lang=en-US', { ...place, p: '/other' }), { ...place, p: '/other' }, 'CONTROL: other Cards\' place');
});

// ── the place, case by case ───────────────────────────────────────────────────────────────────────
// Each row: the page the visitor is on and the tile that is up there, the language page the link opens, and the
// tile of THAT file the visitor then sees (counted in the whole file).
//   main    origin/main. It has no language switch: another language is reached by its address, which opens
//           the first tile. So 0 in every row, and the floor no row may go under.
//   before  this branch before this test was written (the guard read the address alone: any `w` but 1 was
//           "a later window", on a page served whole too)
//   now     what is asserted
// A file "in windows" is past the size tier: its page carries a revision and the tile each window starts at.
// The deck's half is modelled by `opens` (w3/deck.js: it takes a place of its own path, revision and window,
// and opens the last tile it holds when the place is past it); languages-page.test.mjs runs the real deck.js
// behind the real switch for the rows marked there.
test('🔴 the place a language link carries, case by case: never less than without the switch, and the tile itself wherever the other file has it', () => {
  const tags = ['en-US', 'ja-JP'];
  const whole = (n) => ({ n }), cut = (starts, n) => ({ rev: 'r1', starts, n });
  const W3 = [0, 1000, 2000];
  const T = [
    // [what, view, the page left: file, address, tile up ON THAT PAGE, the page opened: file, main, before, now]
    ['whole → whole', 'pile', whole(1500), '?lang=ja-JP', 6, whole(1500), 0, 6, 6],
    ['whole, first tile → whole', 'pile', whole(1500), '?lang=ja-JP', 0, whole(1500), 0, 0, 0],
    ['whole, opened with a `w` it ignores → whole', 'pile', whole(1500), '?w=2&lang=ja-JP', 6, whole(1500), 0, 0, 6],
    ['whole → whole with fewer tiles', 'pile', whole(1500), '?lang=ja-JP', 900, whole(12), 0, 11, 11],
    ['windows, first (no `w`) → whole', 'pile', cut(W3, 2500), '?lang=ja-JP', 6, whole(1500), 0, 6, 6],
    ['windows, `w=1` → whole', 'pile', cut(W3, 2500), '?w=1&r=r1&lang=ja-JP', 6, whole(1500), 0, 6, 6],
    ['windows, `w=0` (served as the first) → whole', 'pile', cut(W3, 2500), '?w=0&lang=ja-JP', 6, whole(1500), 0, 0, 6],
    ['windows, `w=01` (served as the first) → whole', 'pile', cut(W3, 2500), '?w=01&lang=ja-JP', 6, whole(1500), 0, 6, 6],
    ['windows, `w=x` (served as the first) → whole', 'pile', cut(W3, 2500), '?w=x&lang=ja-JP', 6, whole(1500), 0, 6, 6],
    ['windows, first, read on to tile 1200 → whole', 'pile', cut(W3, 2500), '?lang=ja-JP', 1200, whole(1500), 0, 1200, 1200],
    ['windows, the third opened by its address → whole', 'pile', cut(W3, 2500), '?w=3&r=r1&lang=ja-JP', 6, whole(3000), 0, 0, 2006],
    ['windows, the second, its first tile → whole', 'pile', cut(W3, 2500), '?w=2&r=r1&lang=ja-JP', 0, whole(3000), 0, 0, 1000],
    ['windows, the third → whole with fewer tiles', 'pile', cut(W3, 2500), '?w=3&r=r1&lang=ja-JP', 6, whole(1500), 0, 0, 1499],
    ['whole → windows, a tile of the first', 'pile', whole(1500), '?lang=ja-JP', 6, cut(W3, 2500), 0, 6, 6],
    ['whole → windows, tile 999 (the first window\'s last)', 'pile', whole(1500), '?lang=ja-JP', 999, cut(W3, 2500), 0, 999, 999],
    ['whole → windows, tile 1000 (the second window\'s first)', 'pile', whole(1500), '?lang=ja-JP', 1000, cut(W3, 2500), 0, 999, 1000],
    ['whole → windows, tile 1200', 'pile', whole(1500), '?lang=ja-JP', 1200, cut(W3, 2500), 0, 999, 1200],
    ['whole → windows with fewer tiles', 'pile', whole(5000), '?lang=ja-JP', 4000, cut(W3, 2500), 0, 999, 2499],
    ['windows → windows, the same window', 'pile', cut(W3, 2500), '?lang=ja-JP', 6, cut(W3, 2500), 0, 6, 6],
    ['windows, the third → windows cut alike', 'pile', cut(W3, 2500), '?w=3&r=r1&lang=ja-JP', 6, cut(W3, 2500), 0, 0, 2006],
    ['windows, the third → windows cut elsewhere', 'pile', cut(W3, 2500), '?w=3&r=r1&lang=ja-JP', 6, cut([0, 800, 1600, 2400], 2500), 0, 0, 2006],
    ['whole → windows, one window only', 'pile', whole(1500), '?lang=ja-JP', 1200, cut([0], 900), 0, 899, 899],
    ['wall: whole → whole', 'wall', whole(1500), '?lang=ja-JP', 6, whole(1500), 0, 6, 6],
    ['wall: windows, the third → whole', 'wall', cut(W3, 2500), '?w=3&r=r1&lang=ja-JP', 6, whole(3000), 0, 6, 2006],
    ['wall: whole → windows, tile 1200', 'wall', whole(1500), '?lang=ja-JP', 1200, cut(W3, 2500), 0, 999, 1200],
    ['wall: whole → windows, a tile of the first', 'wall', whole(1500), '?lang=ja-JP', 6, cut(W3, 2500), 0, 6, 6],
  ];
  /** which window an address is, as the Worker reads it (card-worker.mjs: `^[1-9]\d{0,8}$`, else the first; none on a page served whole) */
  const windowAt = (file, search) => { const w = new URLSearchParams(search).get('w'); return file.rev && w != null && /^[1-9]\d{0,8}$/.test(w) ? Number(w) : 1; };
  /** the tiles the page at `search` holds: [the first one's number in the file, how many] */
  const held = (file, search) => { const k = windowAt(file, search), s = file.starts || [0]; return [s[k - 1], (k < s.length ? s[k] : file.n) - s[k - 1]]; };
  const pageOf = (file, search, view, at) => { const [, n] = held(file, search); const next = file.rev && windowAt(file, search) < file.starts.length ? `/t?w=${windowAt(file, search) + 1}&r=${file.rev}&lang=en-US` : null;
    return { search, [view === 'pile' ? 'pile' : 'wall']: { cur: at, at, n, rev: file.rev, starts: file.starts, next } }; };
  const got = [];
  for (const [what, view, from, search, at, to] of T) {
    const session = new Map();
    const source = browse(tags, 'ja-JP', ['ja'], { ...pageOf(from, search, view, at), session });
    source.press('en-US');
    // the link's address, and one more page when the switch asks for another window of the file
    let address = '?lang=en-US', page = browse(tags, 'en-US', ['en'], { ...pageOf(to, address, view, 0), session });
    if (page.went.length) {
      assert.equal(page.went.length, 1, what);
      assert.match(page.went[0], /^\/t\?w=\d+&r=r1&lang=en-US$/, `${what}: the Worker's own address for a window`);
      address = page.went[0].slice(2);
      page = browse(tags, 'en-US', ['en'], { ...pageOf(to, address, view, 0), session });
      assert.deepEqual(page.went, [], `${what}: one more page, never two`);
    }
    const [first, n] = held(to, address), w = windowAt(to, address);
    let local = 0;
    if (view === 'pile') {
      // w3/deck.js, where it reads the place (and uses it up)
      const r = session.has('reef-card-window') ? JSON.parse(session.get('reef-card-window')) : null;
      session.delete('reef-card-window');
      if (r && r.p === '/t' && (r.rev == null ? !to.rev : r.rev === to.rev) && (!to.rev || r.w === w) && r.i >= 0) local = Math.min(r.i, n - 1);
    } else local = page.scrolled.length ? page.scrolled[0] : 0;
    assert.deepEqual([...session.keys()], [], `${what}: nothing is left in the tab`);
    got.push(first + local);
  }
  const col = (k) => Object.fromEntries(T.map((r) => [r[0], r[k]]));
  assert.deepEqual(Object.fromEntries(T.map((r, k) => [r[0], got[k]])), col(8));
  for (const r of T) {
    assert.ok(r[8] >= r[6] && r[8] >= r[7], `${r[0]}: not under origin/main, nor under the branch before`);
    assert.equal(r[8], Math.min(held(r[2], r[3])[0] + r[4], r[5].n - 1), `${r[0]}: the tile itself, or the other file's last`);
  }
  assert.equal(T.filter((r) => r[7] !== r[8]).length, 12, 'CONTROL: the rows that were short before');
});
