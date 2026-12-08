// The words, names, dates and banner a site gets for the four editions (en-US, ja-JP, zh-TW, ko-KR)
// and Simplified Chinese, pinned byte for byte.
//   run: node --test packages/sitetile/locale-editions-golden.test.mjs
//   rewrite the golden (only on purpose): UPDATE_GOLDEN=1 node --test packages/sitetile/locale-editions-golden.test.mjs
//
// reef#4389 teaches the renderer languages beyond the editions — their names, months and banner
// matching come from Intl instead of a table. That work must not move one byte of what an edition
// site renders today, so this golden was written from the code BEFORE that change and every later
// change is held to it. It covers every spelling a site writes for an edition (data code, URL form,
// BCP-47 tag, bare subtag, a region the edition absorbs), a few values that are not tags at all, and
// sites that mix an edition with a language outside the four but give that language no banner copy.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as L from './locale.mjs';
import { badgeMonths, sidebarCopy } from './astro/src/lib/chrome-copy.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const GOLDEN = join(HERE, 'locale-editions-golden.json');

const SPELLINGS = [
  'en-US', 'en-us', 'en', 'EN', 'en-GB', 'en-AU',
  'ja-JP', 'ja-jp', 'ja', 'ja-JP-u-ca-japanese',
  'zh-TW', 'zh-tw', 'zh-Hant', 'zh-Hant-TW', 'zh', 'zh-HK', 'zh-MO',
  'zh-CN', 'zh-cn', 'zh-Hans', 'zh-SG', 'zh-Hans-CN',
  'ko-KR', 'ko-kr', 'ko',
  // Not edition spellings, and not tags a language outside the four is written as: they must read
  // exactly as before (the English row, the code as written).
  '', 'ja_JP', 'xx-XX', 'jpn', 'iw', 'tl',
];

const SITES = [
  'en-US, ja-JP, zh-TW, ko-KR',
  'zh-TW, en-US',
  'en-US, zh-TW',
  'ja-JP, ko-KR',
  'zh-TW, zh-CN',
  'zh-TW, zh-CN, en-US, ja-JP, ko-KR',
  'en, zh-Hant',
  // A language outside the four with no banner copy of its own: the editions' options, and that
  // language's option, are what they were.
  'en-US, de, zh-TW',
  'zh-TW, pt-BR, ja-JP',
];

const ui = (l) => {
  const u = L.uiCopy(l);
  const out = {};
  for (const [k, v] of Object.entries(u)) {
    if (typeof v === 'string' || Array.isArray(v)) out[k] = v;
  }
  out.month = Array.from({ length: 12 }, (_, i) => u.month(i + 1));
  out.monthShort = Array.from({ length: 12 }, (_, i) => u.monthShort(i + 1));
  out.pageSuffix = u.pageSuffix(2);
  out.shareTo = u.shareTo('Facebook');
  out.count = u.count('Tags', 3);
  return out;
};

function snapshot() {
  const spellings = {};
  for (const s of SPELLINGS) {
    const side = sidebarCopy({ lang: s });
    spellings[s] = {
      label: L.label(s),
      toBcp47: L.toBcp47(s),
      prefixes: L.prefixes(s),
      prefixesBesideSimplified: L.prefixes(s, ['zh-TW', 'zh-CN']),
      bannerCopy: L.bannerCopy(s),
      languageCopy: L.languageCopy(s),
      ui: ui(s),
      dateHeading: [L.dateHeading(s, 2026, 7), L.dateHeading(s, 2026, 12), L.dateHeading(s, 2026), L.dateHeading(s, '2025', '03')],
      badgeMonths: badgeMonths(s),
      sidebar: { recent: side.recent, tags: side.tags, archive: side.archive, search: side.search, monthYear: side.monthYear(2026, 7), month: side.month(7) },
    };
  }
  const sites = {};
  for (const locales of SITES) {
    const list = L.parseLocales(locales);
    const banners = {};
    for (const lang of list) {
      banners[lang] = L.suggestionBanner({ locales, lang, defaultLocale: list[0], altLocales: list });
    }
    sites[locales] = {
      lingoEnabled: L.lingoEnabled({ locales }),
      labels: list.map((l) => L.label(l)),
      banners,
      overridesNone: L.bannerOverrides({}, locales),
      overridesEdition: L.bannerOverrides({ [`locales-banner-${list[1]}-prompt`]: 'P', [`locales-banner-${list[0]}-dismiss`]: 'D' }, locales),
    };
  }
  return { spellings, sites };
}

test('the editions render byte-identically to the golden (written before reef#4389)', () => {
  const now = JSON.stringify(snapshot(), null, 2) + '\n';
  if (process.env.UPDATE_GOLDEN === '1') writeFileSync(GOLDEN, now);
  const was = readFileSync(GOLDEN, 'utf8');
  assert.equal(now, was);
});

test('the golden is not empty and met every spelling and site (so it cannot pass by never asking)', () => {
  const g = JSON.parse(readFileSync(GOLDEN, 'utf8'));
  assert.deepEqual(Object.keys(g.spellings), SPELLINGS);
  assert.deepEqual(Object.keys(g.sites), SITES);
  assert.equal(g.spellings['ja-JP'].ui.month[6], '7月');
  assert.equal(g.spellings['zh-TW'].label, '繁體中文');
  assert.ok(g.sites['zh-TW, en-US'].banners['zh-TW'].options.length > 0);
});
