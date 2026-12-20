// Languages beyond the four editions (reef#4389): a site may declare `locales: en-US, pt-BR, de, th`
// and the build has always produced those pages — but the renderer's own words only knew the
// editions. The /language page listed `pt-BR` as a raw code, the archive said "March" on a German
// page, and the suggestion banner never matched a German browser even when the owner had written
// the banner's three sentences in German.
//   run: node --test packages/sitetile/locale-beyond-editions.test.mjs
//
// The rule: what Intl already knows comes from Intl — a language's name for itself, month names, a
// month-and-year heading. A fixed sentence (the /language page's heading and lead, the banner's
// default copy, the sidebar's words) is NOT invented here: those stay English until they are written
// (NEEDS-COPY, reef#4389), and the banner is offered in such a language only in the owner's own words.
// The editions themselves are held byte-for-byte by locale-editions-golden.test.mjs.

import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from './locale.mjs';
import { badgeMonths, sidebarCopy } from './astro/src/lib/chrome-copy.mjs';

const fmt = (tag, opts, d) => new Intl.DateTimeFormat(tag, { timeZone: 'UTC', ...opts }).format(d);

test('a language beyond the editions is named in its own language, from Intl', () => {
  assert.equal(L.label('de'), 'Deutsch');
  assert.equal(L.label('pt-BR'), 'Português (Brasil)');
  assert.equal(L.label('fr-FR'), 'Français (France)');
  assert.equal(L.label('th'), 'ไทย');
  assert.equal(L.label('ar'), 'العربية');
  // Its first letter is capitalised as that language capitalises it (a menu entry, not mid-sentence).
  assert.equal(L.label('tr'), 'Türkçe');
});

test('a code Intl has no data for, or that is not a tag, is still shown as written', () => {
  for (const s of ['xx-XX', 'ja_JP', 'qaa', '']) assert.equal(L.label(s), s, JSON.stringify(s));
  // An alias spelling is not renamed to the language it aliases (iw is not silently "עברית").
  assert.equal(L.label('iw'), 'iw');
});

test('months and the month heading come from Intl; the sidebar words stay English until written', () => {
  const de = L.uiCopy('de');
  assert.equal(de.month(3), 'März');
  assert.equal(de.month(12), 'Dezember');
  assert.equal(de.monthShort(3), fmt('de', { month: 'short' }, Date.UTC(2026, 2, 1)));
  assert.equal(L.dateHeading('de', 2026, 7), 'Juli 2026');
  assert.equal(L.dateHeading('pt-BR', '2025', '03'), 'março de 2025');
  // The heading's year is the same year fmtDate prints on that page (Intl's calendar for the language).
  assert.equal(L.dateHeading('th', 2026, 7), fmt('th', { year: 'numeric', month: 'long' }, Date.UTC(2026, 6, 1)));
  assert.equal(L.dateHeading('th', 2026), fmt('th', { year: 'numeric' }, Date.UTC(2026, 0, 1)));
  assert.equal(L.dateHeading('de', 2026), '2026');
  assert.deepEqual(badgeMonths('de'), Array.from({ length: 12 }, (_, i) => fmt('de', { month: 'short' }, Date.UTC(2026, i, 1))));
  const side = sidebarCopy({ lang: 'de' });
  assert.equal(side.month(7), 'Juli');
  assert.equal(side.monthYear(2026, 7), 'Juli 2026');
  // NEEDS-COPY: no German sentence exists for these, so they are the English row's, exactly.
  const en = L.uiCopy('en-US');
  for (const k of ['recent', 'tags', 'archive', 'search', 'newer', 'older', 'notFoundTitle', 'tagPrefix']) assert.equal(de[k], en[k], k);
  assert.equal(de.count('Tags', 3), en.count('Tags', 3));
  assert.deepEqual(L.languageCopy('de'), L.languageCopy('en-US'));
});

test('a value that is not a tag, or that Intl has no data for, keeps the English months', () => {
  for (const s of ['xx-XX', 'ja_JP', 'jpn', 'iw', undefined, '']) {
    assert.equal(L.uiCopy(s).month(3), 'March', String(s));
    assert.equal(L.dateHeading(s, 2026, 7), 'July 2026', String(s));
  }
});

test('the banner matches a browser by the declared tag: its language, or the whole tag when two share one', () => {
  assert.deepEqual(L.prefixes('de', ['en-US', 'de']), ['de']);
  assert.deepEqual(L.prefixes('pt-BR', ['en-US', 'pt-BR']), ['pt']);
  assert.deepEqual(L.prefixes('th', ['ja-JP', 'th']), ['th']);
  assert.deepEqual(L.prefixes('pt-BR', ['pt-BR', 'pt-PT']), ['pt-br']);
  assert.deepEqual(L.prefixes('pt-PT', ['pt-BR', 'pt-PT']), ['pt-pt']);
  assert.deepEqual(L.prefixes('PT-br', ['pt-BR']), ['pt']);
  for (const s of ['', 'ja_JP', 'a b']) assert.deepEqual(L.prefixes(s, [s]), [], JSON.stringify(s));
});

const DE_COPY = {
  'locales-banner-de-prompt': 'Lieber auf Deutsch lesen?',
  'locales-banner-de-continue': 'Ja',
  'locales-banner-de-dismiss': 'Nein danke',
};

test('🔴 the owner\'s three sentences for a language beyond the editions are offered to that language\'s browsers', () => {
  const locales = 'en-US, de';
  const { copy, findings, warnings } = L.bannerOverrides(DE_COPY, locales);
  assert.deepEqual(warnings, []);
  assert.deepEqual(findings, [], 'nothing to warn about: the sentences are used');
  const b = L.suggestionBanner({ locales, lang: 'en-US', defaultLocale: 'en-US', altLocales: ['en-US', 'de'], copy });
  assert.deepEqual(b.options, [{ id: 'de', match: ['de'], prompt: 'Lieber auf Deutsch lesen?', continue: 'Ja', dismiss: 'Nein danke' }]);
});

test('🔴 without all three of the owner\'s sentences that language is never matched — no English sentence is shown to it', () => {
  const locales = 'en-US, de';
  for (const drop of [null, ...Object.keys(DE_COPY)]) {
    const meta = drop === null ? {} : Object.fromEntries(Object.entries(DE_COPY).filter(([k]) => k !== drop));
    const { copy, findings, warnings } = L.bannerOverrides(meta, locales);
    const b = L.suggestionBanner({ locales, lang: 'en-US', defaultLocale: 'en-US', altLocales: ['en-US', 'de'], copy });
    assert.deepEqual(b.options[0].match, [], `missing ${drop}`);
    assert.deepEqual(warnings, Object.keys(meta).map((key) =>
      `[banner-unsupported-locale] The language banner setting "${key}" isn't shown yet. de has no built-in banner sentences, so the banner appears only once all three (prompt, continue, dismiss) are written.`));
    if (drop !== null) assert.ok(findings.every((f) => f.reason === 'banner-unsupported-locale') && findings.length === 2, `missing ${drop}`);
  }
});

test('the banner on a page in a language beyond the editions still offers the editions, in their own words', () => {
  const locales = 'en-US, de';
  const b = L.suggestionBanner({ locales, lang: 'de', defaultLocale: 'en-US', altLocales: ['en-US', 'de'] });
  assert.equal(b.current, 'de');
  assert.deepEqual(b.options, [{ id: 'en-us', match: ['en'], ...L.bannerCopy('en-US') }]);
});
