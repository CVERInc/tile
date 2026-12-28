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

test('🔴 its words are never of two languages: a language only one of the two tables speaks gets English for all of them', () => {
  // the words a page in `tag` shows: the footer's word (the bar says it too) and the bar's close button's name
  const wordsOf = (tag) => { const m = /data-close="([^"]*)"><summary>([^<]*)<\/summary>/.exec(languageSwitch(['en-US', 'ja-JP', tag], tag)); return { word: m[2], close: m[1] }; };
  const english = wordsOf('en-US');
  assert.deepEqual(english, { word: 'Language', close: 'Close' });
  // every language either table speaks, and some neither does
  const tags = ['en-US', 'en-GB', 'zh-TW', 'zh-HK', 'zh-CN', 'ja-JP', 'ko-KR', 'de', 'de-AT', 'fr', 'fr-CA', 'es', 'es-419', 'pt', 'pt-BR', 'ar', 'it', 'nl'];
  const whole = [];
  for (const tag of tags) {
    const w = wordsOf(tag);
    const inEnglish = [w.word === english.word, w.close === english.close];
    assert.equal(inEnglish[0], inEnglish[1], `${tag}: "${w.word}" beside "${w.close}"`);
    if (!inEnglish[0]) whole.push(tag);
  }
  assert.deepEqual(whole, ['zh-TW', 'zh-HK', 'zh-CN', 'ja-JP', 'ko-KR'], 'CONTROL: the languages both tables speak keep their own words');
});

test('its words are the served file’s language’s; a language the tables do not both speak gets English', () => {
  const T = [['en-US', 'Language', 'Close', 'ltr'], ['zh-TW', '語言', '關閉', 'ltr'], ['zh-CN', '语言', '关闭', 'ltr'], ['ja-JP', '言語', '閉じる', 'ltr'], ['ko-KR', '언어', '닫기', 'ltr'],
    ['de', 'Language', 'Close', 'ltr'], ['ar', 'Language', 'Close', 'rtl']];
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
function browse(tags, served, languages, { store = new Map(), path = '/t', search = '', pile = null, session = new Map() } = {}) {
  const on = {};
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
  const document = { currentScript: { previousElementSibling: seg }, documentElement: { classList: { contains: (c) => c === 'deck' && !!pile }, hasAttribute: (k) => k === 'data-cardtile-rev' && !!(pile && pile.rev),
    getAttribute: (k) => (k === 'data-cardtile-rev' && pile && pile.rev ? pile.rev : null) }, body,
    createElement: node, addEventListener: (k, f) => { on[k] = f; }, querySelectorAll: () => [], querySelector: () => own };
  const kv = (m) => ({ getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) });
  vm.runInNewContext(SWITCH_JS, { document, window: pile ? { __deckCur: () => pile.cur } : {}, navigator: { languages }, location: { pathname: path, search }, localStorage: kv(store), sessionStorage: kv(session) });
  assert.equal(body.children.length, 0, 'nothing before the page is parsed');
  on.DOMContentLoaded();
  const bar = body.children[0] || null;
  /** a plain press on the link to `tag` → the place the page left for the next one (null: none) */
  const press = (tag) => { links.find((a) => a.attrs.hreflang === tag).listeners.click({}); const s = session.get('reef-card-window'); return s == null ? null : JSON.parse(s); };
  return { bar, offered: bar ? bar.children[1].attrs.hreflang : null, own: own.attrs.href, store, shown: () => body.children.length, press, session };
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
  // a later window opened by its own address does not know which tile of the Cards its first one is
  assert.equal(browse(tags, 'en-US', ['en'], { pile: { cur: 6, rev: 'abc' }, search: '?w=3&r=abc&lang=en-US' }).press('ja-JP'), null);
  assert.equal(browse(tags, 'en-US', ['en'], { pile: { cur: 0, rev: 'abc' } }).press('ja-JP'), null, 'the first tile needs no place');
  // arriving: before the deck reads it, a page served in windows makes the place one of its own first window
  // (the kind the deck takes there: languages-page.test.mjs); a page served whole leaves it as it is
  const arrive = (pile, search = '?lang=en-US', left = place) => kept(browse(tags, 'en-US', ['en'], { pile, search, session: new Map([['reef-card-window', JSON.stringify(left)]]) }).session);
  assert.deepEqual(arrive({ cur: 0, rev: 'abc' }), { p: '/t', rev: 'abc', w: 1, i: 6 });
  assert.deepEqual(arrive({ cur: 0 }), place, 'CONTROL: a page served whole');
  assert.equal(arrive({ cur: 0, rev: 'abc' }, '?w=2&r=abc&lang=en-US'), null, 'a later window is not where that tile is');
  const own = { p: '/t', rev: 'old', w: 2, i: 6 };
  assert.deepEqual(arrive({ cur: 0, rev: 'abc' }, '?lang=en-US', own), own, 'CONTROL: the deck\'s own place (a changed revision) is not touched');
  assert.deepEqual(arrive({ cur: 0, rev: 'abc' }, '?lang=en-US', { ...place, p: '/other' }), { ...place, p: '/other' }, 'CONTROL: other Cards\' place');
});
