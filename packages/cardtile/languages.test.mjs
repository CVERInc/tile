// tile#304 — the pure rules of a Card in several languages (languages.mjs): what a tag is, which
// listed language a request gets, which keys a language file may carry, and the file that is served.
// The store, the API and the Worker are in serve/languages.test.mjs.
//
// run: node --test packages/cardtile/languages.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normaliseTag, matchTag, readLocales, languagesOf, localesRefusal, languageFileRefusal, storedLanguageFile,
  composeLanguage, chooseLanguage, fenceKeys, PER_LANGUAGE_KEYS, WHOLE_CARD_KEYS, FENCE_ONLY_KEYS, LOCALES_KEY, MAX_LOCALES,
} from './languages.mjs';
import { CLAIM_KEYS } from './claim.mjs';
import { pickAcceptLanguage, localeFromAcceptLanguage } from './w/sandbox-i18n.mjs';
import { parseCard, serializeCard } from './card-core.js';
import { DECK_KEYS, frontOf, openingView } from './w3/deck-page.mjs';

const GIF = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const MAIN = serializeCard(parseCard([
  '---', 'card-page: t', 'title: Aster', 'lang: en-US', 'locales: [en-US, ja-JP, zh-TW]', 'accent: #c0392b',
  'views: stack wall', 'back: "#about"', '---', '', '## grid', '',
  '- [ ] %% card: profile w=6 avatar="asset:pic" %% Illustrator.',
  '- [ ] %% card: link w=6 back=#about %% [Shop](https://example.com/shop)', '',
  '## back: about | About', '', '- [ ] %% card: text w=6 %% About me.', '',
  '## assets', '', `- [ ] %% card: asset id=pic mime=image/gif %% ${GIF}`, '',
].join('\n')));
const JA = [
  '---', 'title: アスター', 'lang: ja-JP', '---', '', '## grid', '',
  '- [ ] %% card: profile w=6 avatar="asset:pic" %% イラストレーター。',
  '- [ ] %% card: link w=6 back=#about %% [ショップ](https://example.com/shop)', '',
  '## back: about | 自己紹介', '', '- [ ] %% card: text w=6 %% 自己紹介です。', '',
].join('\n');

// ── tags ─────────────────────────────────────────────────────────────────────────────────────────

test('normaliseTag: validation and normalisation table', () => {
  const T = [
    // [input, canonical | null, why]
    ['en-US', 'en-US', 'already canonical'],
    ['EN-us', 'en-US', 'case: language lower, region upper'],
    ['zh-hant-tw', 'zh-Hant-TW', 'case: script Title'],
    ['zh_TW', 'zh-TW', 'underscore read as hyphen'],
    [' ja ', 'ja', 'surrounding space'],
    ['es-419', 'es-419', 'a numeric region stays'],
    ['sl-rozaj-biske', 'sl-rozaj-biske', 'variants lower'],
    ['zh-TW', 'zh-TW', 'zh-TW is not rewritten to zh-Hant-TW (no aliasing)'],
    ['', null, 'empty'],
    ['*', null, 'wildcard'],
    ['e', null, 'one-letter language'],
    ['english', null, 'too long a language subtag'],
    ['en-', null, 'trailing hyphen'],
    ['en--US', null, 'empty subtag'],
    ['en-x-private', null, 'private-use singleton'],
    ['de-u-co-phonebk', null, 'extension singleton'],
    ['<script>', null, 'markup'],
    ['ja;q=1', null, 'a header range is not a tag'],
    ['a'.repeat(2) + '-abcdefgh'.repeat(4), null, 'over 35 characters'],
    [42, null, 'not a string'],
  ];
  for (const [input, want, why] of T) assert.equal(normaliseTag(input), want, `${JSON.stringify(input)}: ${why}`);
});

test('matchTag: exact, then lookup, then same language — never across Chinese scripts', () => {
  const C = ['en-US', 'ja-JP', 'zh-TW', 'pt'];
  const T = [
    // [requested, candidates, served | null, rule]
    ['ja-JP', C, 'ja-JP', 'exact'],
    ['JA-jp', C, 'ja-JP', 'exact after normalisation'],
    ['ja', C, 'ja-JP', 'same language'],
    ['en-GB', C, 'en-US', 'same language, other region'],
    ['pt-BR', C, 'pt', 'lookup: pt-BR → pt'],
    ['zh-Hant-TW', C, 'zh-TW', 'same language, same script (Hant named vs implied by TW)'],
    ['zh-HK', C, 'zh-TW', 'same language, region-implied script Hant = Hant'],
    ['zh-CN', C, null, 'zh-CN (Hans) is never served zh-TW (Hant)'],
    ['zh-Hans', C, null, 'explicit Hans, same refusal'],
    ['zh', C, 'zh-TW', 'bare zh names no script: the first zh candidate'],
    ['fr', C, null, 'unlisted'],
    ['*', C, null, 'wildcard'],
    ['en;q=1', C, null, 'malformed'],
    ['zh-CN', ['zh-TW', 'zh'], 'zh', 'lookup reaches a bare zh before the same-language pass'],
    ['zh-Hant-TW', ['zh-Hant', 'zh-TW'], 'zh-Hant', 'lookup: zh-Hant-TW → zh-Hant before same-language'],
    ['en', ['en-GB', 'en-US'], 'en-GB', 'same language: the first listed wins'],
  ];
  for (const [req, cands, want, rule] of T) assert.equal(matchTag(req, cands), want, `${req} in [${cands}]: ${rule}`);
});

// ── the main file's list ─────────────────────────────────────────────────────────────────────────

test('readLocales / languagesOf: the forms of the line, dedup, and the main file’s own language', () => {
  const fm = (line, extra = '') => `---\ntitle: x\n${extra}${line}\n---\n\n## grid\n`;
  assert.deepEqual(readLocales(fm('locales: [en-US, ja-JP]')).tags, ['en-US', 'ja-JP']);
  assert.deepEqual(readLocales(fm('locales: en-US ja-JP')).tags, ['en-US', 'ja-JP']);
  assert.deepEqual(readLocales(fm('locales: "en-US", \'ja-jp\'')).tags, ['en-US', 'ja-JP']);
  assert.deepEqual(readLocales(fm('locales: [ja-JP, JA-jp, ja_JP]')).tags, ['ja-JP'], 'duplicates after normalisation collapse');
  assert.deepEqual(readLocales(fm('locales: [en-US, b@d!, ja]')), { tags: ['en-US', 'ja'], invalid: ['b@d!'], raw: true });
  assert.deepEqual(readLocales(fm('locales: [en-US, bad]')).tags, ['en-US', 'bad'], 'a well-formed tag nobody uses is still a tag: shape is the rule, not a registry');
  assert.deepEqual(readLocales(fm('theme: dark')), { tags: [], invalid: [], raw: false });
  assert.deepEqual(readLocales('## grid\nlocales: [ja]\n'), { tags: [], invalid: [], raw: false }, 'only the fence is read, never a line in the body');
  assert.deepEqual(languagesOf(MAIN), { listed: ['en-US', 'ja-JP', 'zh-TW'], main: 'en-US', files: ['ja-JP', 'zh-TW'] });
  const many = Array.from({ length: MAX_LOCALES + 3 }, (_, i) => `x${String.fromCharCode(97 + i)}`);
  assert.equal(languagesOf(fm(`locales: ${many.join(' ')}`)).listed.length, MAX_LOCALES, 'the cap holds on read too');
});

test('localesRefusal: a main save is refused for a malformed entry or too many — and never without the line', () => {
  assert.equal(localesRefusal(MAIN), null);
  assert.equal(localesRefusal('---\ntitle: x\n---\n'), null, 'CONTROL: no line, no refusal');
  for (const lang of ['', 'lang: chinese (tw)\n']) assert.equal(localesRefusal(`---\n${lang}locales: [ja-JP]\n---\n`)?.error, 'cards_locales_no_lang', lang);
  assert.equal(localesRefusal('---\nlocales: []\n---\n'), null, 'CONTROL: an empty list is one language');
  const bad = localesRefusal('---\nlocales: [en-US, en_US_POSIX!]\n---\n');
  assert.equal(bad.error, 'cards_locales_invalid');
  assert.deepEqual(bad.entries, ['en_US_POSIX!']);
  const tags = Array.from({ length: MAX_LOCALES + 1 }, (_, i) => `x${String.fromCharCode(97 + i)}`);
  assert.equal(localesRefusal(`---\nlocales: [${tags.join(', ')}]\n---\n`).error, 'cards_locales_too_many');
  assert.equal(localesRefusal(`---\nlang: xa\nlocales: [${tags.slice(0, MAX_LOCALES).join(', ')}]\n---\n`), null, 'CONTROL: exactly the cap is allowed');
});

// ── a language file ──────────────────────────────────────────────────────────────────────────────

test('languageFileRefusal: only title and lang; lang must be the tag', () => {
  assert.equal(languageFileRefusal(JA, 'ja-JP'), null);
  assert.equal(languageFileRefusal('## grid\n\n- [ ] %% card: text w=6 %% x\n', 'ja-JP'), null, 'no fence at all is fine');
  for (const key of [...WHOLE_CARD_KEYS, 'some-unknown-key']) {
    const r = languageFileRefusal(JA.replace('lang: ja-JP', `lang: ja-JP\n${key}: x`), 'ja-JP');
    assert.equal(r && r.error, 'cards_language_key_refused', key);
    assert.equal(r.key, key);
  }
  const two = languageFileRefusal(JA.replace('lang: ja-JP', 'lang: ja-JP\naccent: #000\nviews: wall'), 'ja-JP');
  assert.deepEqual(two.keys, ['accent', 'views']);
  // a key line OUTSIDE the fence is read by the Worker's frontmatter reader too: refused, named
  const prose = languageFileRefusal(JA.replace('\n## grid', '\naccent: #ff0000\n\n## grid'), 'ja-JP');
  assert.equal(prose && prose.error, 'cards_language_key_refused');
  assert.equal(prose.key, 'accent');
  assert.equal(prose.where, 'body');
  assert.equal(languageFileRefusal(JA.replace('\n## grid', '\nThe accent: warm.\n\n## grid'), 'ja-JP'), null, 'CONTROL: prose that is not a key line');
  assert.equal(languageFileRefusal(JA.replace('イラストレーター。', 'イラストレーター。\naccent: #ff0000'), 'ja-JP'), null, 'CONTROL: inside a lane the line is the tile’s (indented when stored)');
  assert.equal(languageFileRefusal(JA, 'zh-TW').error, 'cards_language_lang_mismatch');
  assert.equal(languageFileRefusal(JA.replace('lang: ja-JP', 'lang: JA_jp'), 'ja-JP'), null, 'the same tag in another spelling is the tag');
});

test('🔴 composeLanguage: a language page is in effect what the main page is, key by key: set in the fence, after it, or not at all', () => {
  // what is IN EFFECT on a page of `md`, by the page's own reader of that key: the deck's keys through
  // w3/deck-page.mjs frontOf (the fence only), every other one as card-worker.mjs `frontmatter` reads it
  // (the first `key: value` line anywhere in the file)
  const inEffect = (md, k) => (DECK_KEYS.includes(k)
    ? (frontOf(md).split('\n').find((l) => l.startsWith(`${k}:`)) || '').slice(k.length + 1).trim()
    : new RegExp('^' + k + ':\\s*(.+)$', 'm').exec(md)?.[1]?.trim() || '');
  assert.deepEqual([...FENCE_ONLY_KEYS].sort(), [...DECK_KEYS].sort(), 'the keys read from the fence only are the deck\'s');
  const value = { views: 'wall', view: 'wall', back: '#details', theme: 'dark', accent: '#c0392b' };
  const keys = [...WHOLE_CARD_KEYS.filter((k) => k !== LOCALES_KEY && !CLAIM_KEYS.includes(k)), 'title'];
  assert.equal(keys.length, 15, 'CONTROL: every look, deck and footer key, and the title');
  const ja = ['---', 'lang: ja-JP', '---', '', '## grid', '', '- [ ] %% card: text w=6 %% こんにちは。', ''].join('\n');
  const mainWith = (fence, after) => ['---', 'card-page: t', 'lang: en-US', 'locales: [en-US, ja-JP]', ...fence, '---', '', ...after, '',
    '## grid', '', '- [ ] %% card: text w=6 %% Hello.', ''].join('\n');
  const seen = { fence: 0, after: 0, afterIgnored: 0, absent: 0 };
  for (const k of keys) {
    const line = `${k}: ${value[k] || `v-${k}`}`, v = line.slice(k.length + 2);
    for (const [where, main] of [['fence', mainWith([line], [])], ['after', mainWith([], [line])], ['absent', mainWith([], [])]]) {
      const served = composeLanguage(main, ja, 'ja-JP');
      assert.equal(inEffect(served, k), inEffect(main, k), `${k} set ${where}: the Japanese page and the main page`);
      // CONTROLS: the main page's own answer is the one this case is about
      if (where === 'fence') { assert.equal(inEffect(main, k), v, k); seen.fence++; }
      if (where === 'absent') { assert.equal(inEffect(main, k), '', k); seen.absent++; }
      if (where === 'after') { assert.equal(inEffect(main, k), DECK_KEYS.includes(k) ? '' : v, k); seen[DECK_KEYS.includes(k) ? 'afterIgnored' : 'after']++; }
    }
  }
  assert.deepEqual(seen, { fence: 15, after: 12, afterIgnored: 3, absent: 15 });
  // the deck's three together, after the fence: the main page offers every view and opens the pile; so does the Japanese
  const main = mainWith([], ['views: wall', 'view: wall', 'back: #details']);
  assert.deepEqual(openingView(main), { view: 'stack', views: ['stack', 'list', 'wall'] }, 'CONTROL: the main page ignores them there');
  assert.deepEqual(openingView(composeLanguage(main, ja, 'ja-JP')), openingView(main));
  assert.equal(frontOf(composeLanguage(main, ja, 'ja-JP')), frontOf(main), 'no default back the main page does not have');
});

test('storedLanguageFile drops an assets lane the caller sent (assets are the main file’s)', () => {
  const fat = `${JA}\n## assets\n\n- [ ] %% card: asset id=other mime=image/gif %% ${GIF}\n`;
  const stored = storedLanguageFile(fat);
  assert.deepEqual(parseCard(stored).assets, {});
  assert.equal(stored, storedLanguageFile(JA), 'the same file with or without a lane');
});

test('🔴 composeLanguage: a whole-Cards key the main file sets after its fence is in effect in every language', () => {
  // the page's reader, as card-worker.mjs reads a key: the first `key: value` line anywhere in the file
  const pageReads = (md, k) => new RegExp('^' + k + ':\\s*(.+)$', 'm').exec(md)?.[1]?.trim() || '';
  const main = ['---', 'card-page: t', 'lang: en-US', 'locales: [en-US, ja-JP]', '---', '', 'title: Aster', 'accent: #c0392b', 'views: stack wall', '',
    '## grid', '', '- [ ] %% card: text w=6 %% Hello.', ''].join('\n');
  const ja = ['---', 'lang: ja-JP', '---', '', '## grid', '', '- [ ] %% card: text w=6 %% こんにちは。', ''].join('\n');
  assert.equal(pageReads(main, 'accent'), '#c0392b', 'CONTROL: the main page is drawn in that colour');
  const served = composeLanguage(main, ja, 'ja-JP');
  for (const k of ['accent', 'title']) assert.equal(pageReads(served, k), pageReads(main, k), `${k} in the Japanese page`);
  // (`views:` there is not in effect on the main page: the deck reads the fence only. The next test holds every key.)
  assert.equal(pageReads(served, 'lang'), 'ja-JP');
  assert.match(served, /こんにちは。/);
  assert.doesNotMatch(served, /Hello\./, 'the main file\'s tiles are not served');
  // a key the fence sets is the fence's, and the language file's own title stays its own
  const both = composeLanguage(main.replace('lang: en-US', 'lang: en-US\naccent: #111111'), ja.replace('lang: ja-JP', 'lang: ja-JP\ntitle: アスター'), 'ja-JP');
  assert.equal(pageReads(both, 'accent'), '#111111');
  assert.equal(pageReads(both, 'title'), 'アスター');
  assert.equal((both.match(/^accent:/gm) || []).length, 1);
  // the claim and the language list are the fence's alone: a line of the body does not become one
  const body = composeLanguage(main.replace('title: Aster', 'title: Aster\nlocales: [fr]\ncard: other'), ja, 'ja-JP');
  assert.deepEqual(fenceKeys(body).filter((k) => k === 'locales' || k === 'card'), ['locales']);
  assert.match(body, /^locales: \[en-US, ja-JP\]$/m);
});

test('composeLanguage: whole-Card keys and assets from the main file, words and lanes from the language file', () => {
  const served = composeLanguage(MAIN, storedLanguageFile(JA), 'ja-JP');
  const keys = fenceKeys(served);
  assert.deepEqual(keys, ['card-page', 'locales', 'accent', 'views', 'back', 'title', 'lang']);
  assert.match(served, /^title: アスター$/m);
  assert.match(served, /^lang: ja-JP$/m);
  assert.match(served, /^accent: #c0392b$/m);
  assert.deepEqual(parseCard(served).assets, parseCard(MAIN).assets, 'one assets lane for every language');
  assert.match(served, /イラストレーター/);
  assert.doesNotMatch(served, /Illustrator/);
  // a key the language file should not carry is IGNORED on read (refused on write)
  const sneaky = composeLanguage(MAIN, JA.replace('lang: ja-JP', 'lang: ja-JP\naccent: #000000\nviews: wall\ncard-page: someone-else'), 'ja-JP');
  assert.match(sneaky, /^accent: #c0392b$/m);
  assert.doesNotMatch(sneaky, /#000000|views: wall|someone-else/);
  // no title in the language file → the main file's
  const untitled = composeLanguage(MAIN, JA.replace('title: アスター\n', ''), 'ja-JP');
  assert.match(untitled, /^title: Aster$/m);
  // its title is read as the main file's is: every character after `title:`, quotes included
  for (const t of ['"A" and "B"', "'Tis the season'"]) {
    assert.ok(composeLanguage(MAIN, JA.replace('title: アスター', `title: ${t}`), 'ja-JP').split('\n').includes(`title: ${t}`), t);
  }
  // the served file is an ordinary card file: it round-trips
  assert.equal(serializeCard(parseCard(served)), served);
});

test('key classification: per-language and whole-Card are disjoint', () => {
  assert.deepEqual(PER_LANGUAGE_KEYS.filter((k) => WHOLE_CARD_KEYS.includes(k)), []);
});

// ── the choice ───────────────────────────────────────────────────────────────────────────────────

test('pickAcceptLanguage is the walk localeFromAcceptLanguage always made (same answers, other matcher)', () => {
  for (const h of ['', 'ja', 'ja;q=0,en', 'en;q=0.1,ja', 'fr,zh-CN;q=0.9,zh-TW;q=0.8', '*', 'xx;q=abc,de']) {
    assert.equal(localeFromAcceptLanguage(h), pickAcceptLanguage(h, (t) => ({ ja: 'ja', en: 'en', 'zh-cn': 'zh-Hans', 'zh-tw': 'zh', de: 'de', fr: 'fr' })[t.toLowerCase()] || null) || 'en', h);
  }
});

test('chooseLanguage: the resolution table (query, header, listed, unlisted, malformed)', () => {
  const pick = (q, al) => chooseLanguage(MAIN, { query: q, acceptLanguage: al }, pickAcceptLanguage);
  const T = [
    // [query, Accept-Language, file tag | null (main), by, why]
    [null, null, null, null, 'nothing said → main'],
    [null, 'ja-JP,en;q=0.5', 'ja-JP', 'header', 'header, listed'],
    [null, 'ja', 'ja-JP', 'header', 'header, same language'],
    [null, 'fr,ja;q=0.2', 'ja-JP', 'header', 'header: the unlisted range is skipped, the next one served'],
    [null, 'ja;q=0,zh-TW', 'zh-TW', 'header', 'q=0 excludes'],
    [null, 'ja;q=0.5,zh-Hant;q=0.9', 'zh-TW', 'header', 'the higher q wins over header order'],
    [null, 'en-GB,ja;q=0.9', null, 'header', 'header matches the main file’s own language → main'],
    [null, 'zh-CN', null, null, 'Simplified is never served Traditional → main'],
    [null, '*', null, null, 'wildcard → main'],
    [null, 'garbage;;;,,', null, null, 'malformed header → main'],
    ['ja-JP', 'zh-TW', 'ja-JP', 'query', '?lang= before the header'],
    ['zh-tw', null, 'zh-TW', 'query', '?lang= normalised'],
    ['en-US', 'ja', null, 'query', '?lang= naming the main file’s language → main, header not asked'],
    ['fr', 'ja', null, 'query', '?lang= unlisted → main, header not asked (the visitor said which)'],
    ['', 'ja', 'ja-JP', 'header', 'empty ?lang= is ignored'],
    ['<x>', 'ja', 'ja-JP', 'header', 'malformed ?lang= is ignored'],
  ];
  for (const [q, al, tag, by, why] of T) {
    const got = pick(q, al);
    assert.equal(got.tag, tag, `${why} (tag)`);
    assert.equal(got.by, by, `${why} (by)`);
  }
});

test('chooseLanguage with `files`: only languages that have a file (and the main file’s own) are candidates', () => {
  // MAIN lists en-US (its own), ja-JP and zh-TW
  const pick = (q, al, files) => chooseLanguage(MAIN, { query: q, acceptLanguage: al, files }, pickAcceptLanguage);
  assert.equal(pick('zh-TW', null, ['ja-JP']).tag, null, 'listed with no file: the main file');
  assert.equal(pick('zh-TW', null, ['ja-JP']).matched, null, 'and nothing matched (no canonical names it)');
  assert.equal(pick(null, 'zh-TW,ja;q=0.5', ['ja-JP']).tag, 'ja-JP', 'the header walks on to a language that has one');
  assert.equal(pick(null, 'zh-TW,ja;q=0.5', null).tag, 'zh-TW', 'CONTROL: without `files`, every listed tag is a candidate');
  assert.equal(pick('en-US', null, []).matched, 'en-US', 'the main file’s own language stays a candidate');
  assert.equal(pick(null, 'ja', []).tag, null);
});

test('chooseLanguage: a Card with no locales: never chooses, whatever is asked', () => {
  const plain = MAIN.replace(/^locales:.*\n/m, '');
  for (const [q, al] of [[null, 'ja'], ['ja-JP', null], ['en-US', 'zh-TW']]) {
    assert.deepEqual(chooseLanguage(plain, { query: q, acceptLanguage: al }, pickAcceptLanguage), { tag: null, matched: null, by: null });
  }
});

test('chooseLanguage: the main file’s own language comes before the others when it is not listed among them', () => {
  // en-US is the Card's own language: a reader of plain English is not sent to the British file
  const md = MAIN.replace('locales: [en-US, ja-JP, zh-TW]', 'locales: [en-GB, ja-JP]');
  assert.deepEqual(chooseLanguage(md, { acceptLanguage: 'en' }, pickAcceptLanguage), { tag: null, matched: 'en-US', by: 'header' });
  assert.equal(chooseLanguage(md, { acceptLanguage: 'en-GB' }, pickAcceptLanguage).tag, 'en-GB', 'CONTROL: exact still wins');
  const listed = MAIN.replace('locales: [en-US, ja-JP, zh-TW]', 'locales: [en-GB, en-US]');
  assert.equal(chooseLanguage(listed, { acceptLanguage: 'en' }, pickAcceptLanguage).tag, 'en-GB', 'CONTROL: listed, the order written decides');
});

test('chooseLanguage: the main file’s lang: need not be listed to be a candidate', () => {
  const md = MAIN.replace('locales: [en-US, ja-JP, zh-TW]', 'locales: [ja-JP]');
  assert.deepEqual(chooseLanguage(md, { acceptLanguage: 'en-AU,ja;q=0.5' }, pickAcceptLanguage), { tag: null, matched: 'en-US', by: 'header' });
  assert.deepEqual(chooseLanguage(md, { acceptLanguage: 'ja' }, pickAcceptLanguage), { tag: 'ja-JP', matched: 'ja-JP', by: 'header' });
});
