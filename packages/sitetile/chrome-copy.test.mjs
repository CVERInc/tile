// The chrome a visitor reads must speak the site's language, and live in ONE place.
//   run: node packages/sitetile/chrome-copy.test.mjs
//
// 🩸 2026-08-06. The blog sidebar's headings were Chinese string literals written inline in THREE
// components (BlogIndexView, PostView, ArchiveView), the archive counts were wrapped in full-width
// parentheses for everyone, DateArchiveView hardcoded `2026 年 7 月`, and the tag/date subhead
// prefixes appeared in FOUR more routes. Only the search placeholder had an override key. A
// Japanese, Korean or English tenant that turned the sidebar on read 最新文章 / 標籤雲 / 所有貼文.
//
// Underneath it was the same shape twice over:
//   • a multi-tenant renderer treating one language as the default rather than as a choice — the
//     family that once served the vendor's blog title to every other site;
//   • the same string in N places with nothing checking they agree, so a fix could land in one copy
//     and read as done.
//
// And one thing nobody could express at all: splitFrontmatter trims every value, so `Posts tagged `
// — a prefix whose trailing space is the whole point — was unwritable. The CJK default hid that for
// months because a full-width colon carries its own gap.

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { uiCopy, dateHeading, LINGO_LOCALES, NEUTRAL_UI_LANG } from './astro/src/packages/lingo/locale.mjs';
import { unquote, archivePrefixes, dateBadgeParts } from './astro/src/lib/chrome-copy.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, 'astro/src');

// blog.mjs imports the model layer as `@sitetile`, an Astro build alias plain node cannot resolve —
// same seam blog-date-format.test.mjs already teaches the resolver, needed here only for the
// fmtDate CJK-locale-gating behavioural check below.
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === '@sitetile') {
      return { url: pathToFileURL(join(HERE, 'site-core.js')).href, shortCircuit: true };
    }
    return next(spec, ctx);
  },
});
const { fmtDate, siteMeta, blogViewLang, siteDefaultLang, LOCALE_VIEW } = await import('./astro/src/lib/blog.mjs');

// Every `fmtDate(...)` call in `src` that does not pass a language as its third argument.
// tile#36: a `[^)]*` regex split on `,` stopped at the first `)` and counted commas inside a nested
// call as arguments, and any non-empty third argument passed — `undefined` included. So the call is
// read with its parentheses balanced, split on top-level commas only, and the third argument must
// actually name a lang (`meta.lang`, `metaL.lang`, `lang`…), not merely exist.
function fmtDateCallsMissingLang(src) {
  const bad = [];
  for (const m of src.matchAll(/\bfmtDate\(/g)) {
    const args = [];
    let depth = 0, cur = '', i = m.index + m[0].length;
    for (; i < src.length; i++) {
      const c = src[i];
      if (c === '(' || c === '[' || c === '{') depth++;
      else if (c === ')' || c === ']' || c === '}') { if (depth === 0) break; depth--; }
      else if (c === ',' && depth === 0) { args.push(cur); cur = ''; continue; }
      cur += c;
    }
    args.push(cur);
    if (args.length !== 3 || !/\blang\b/.test(args[2])) bad.push(`fmtDate(${args.join(',')})`);
  }
  return bad;
}

let passed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message ? e.message : e)); process.exitCode = 1; }
};

// tile#196: a formatter keeps the platform name in the locale's natural word order.
test('article share names cover every engine UI locale', () => {
  const names = {
    'en-US': ['Share to Facebook', 'Share this post'],
    'zh-TW': ['分享到 Facebook', '分享這篇文章'],
    'ja-JP': ['Facebookでシェア', 'この記事をシェア'],
    'ko-KR': ['Facebook에 공유', '이 글 공유'],
  };
  for (const lang of LINGO_LOCALES) {
    assert.ok(names[lang], `add share-copy expectations for ${lang}`);
    const [expected, nav] = names[lang];
    assert.equal(uiCopy(lang).shareTo('Facebook'), expected, lang);
    assert.equal(uiCopy(lang).shareTo('X'), expected.replace('Facebook', 'X'), lang);
    assert.equal(uiCopy(lang).shareThisPost, nav, lang);
  }
});
test('article share names follow the existing locale aliases', () => {
  for (const [alias, canonical] of [['zh-Hant', 'zh-TW'], ['zh-tw', 'zh-TW'], ['ja', 'ja-JP'], ['ko', 'ko-KR'], ['en-GB', 'en-US']]) {
    assert.equal(uiCopy(alias).shareTo('Facebook'), uiCopy(canonical).shareTo('Facebook'), alias);
  }
});
test('article share names use neutral English for absent or unsupported locales', () => {
  for (const lang of [undefined, '', 'xx-XX', 'fr-FR']) {
    assert.equal(uiCopy(lang).shareTo('Facebook'), 'Share to Facebook');
  }
});

// Evaluate both actual article prop expressions, so a disconnected branch fails in CI.
function articleLanguages(meta, viewFiles) {
  const view = readFileSync(join(SRC, 'components/PostView.astro'), 'utf8');
  const expressions = [...view.matchAll(/<PostArticle\s+lang=\{([^}]+)\}/g)];
  assert.equal(expressions.length, 2, 'both article branches must pass a language');
  return expressions.map(([, expression]) => new Function(
    'meta', 'viewFiles', 'blogViewLang', 'siteDefaultLang', 'LOCALE_VIEW', 'NEUTRAL_UI_LANG',
    `return (${expression});`)(meta, viewFiles, blogViewLang, siteDefaultLang, LOCALE_VIEW, NEUTRAL_UI_LANG));
}

// Execute the component's actual copy initializer so CI covers its fallback, not a duplicate.
function articleShareCopy(meta, lang) {
  const article = readFileSync(join(SRC, 'components/PostArticle.astro'), 'utf8');
  const initializer = article.match(/const\s*\{\s*shareTo,\s*shareThisPost\s*\}\s*=\s*([^;]+);/);
  assert.ok(initializer, 'PostArticle must resolve link and navigation copy together');
  return new Function('uiCopy', 'meta', 'lang', 'NEUTRAL_UI_LANG', `return (${initializer[1]});`)(
    uiCopy, meta, lang, NEUTRAL_UI_LANG);
}
for (const [config, expectedLang, expectedLabel, expectedNav] of [
  [null, 'zh-Hant', 'Share to Facebook', 'Share this post'],
  ['', 'zh-Hant', 'Share to Facebook', 'Share this post'],
  ['locales: zh-TW, en-US', 'zh-TW', '分享到 Facebook', '分享這篇文章'],
  ['lang: ja-JP\nlocales: en-US, ja-JP', 'en-US', 'Share to Facebook', 'Share this post'],
]) {
  const name = config === null ? 'no _site.md / no language' : config || '_site.md without language';
  test(`article share copy respects declared language: ${name.replaceAll('\n', '; ')}`, () => {
    const files = config === null ? {} : { '../../content/_site.md': `---\n${config}\n---\n` };
    const meta = siteMeta(files);
    const lang = blogViewLang(meta, files);
    assert.equal(lang, expectedLang);
    for (const articleLang of articleLanguages(meta, files)) {
      const copy = articleShareCopy(meta, articleLang);
      assert.equal(copy.shareTo('Facebook'), expectedLabel, `${name}: share label must respect neutral UI fallback`);
      assert.equal(copy.shareThisPost, expectedNav, `${name}: navigation label must respect neutral UI fallback`);
    }
  });
}
// Page frontmatter is also a language declaration, even when site metadata is silent.
for (const [name, config, homeLang, pageLang, expectedLang, expectedLabel, expectedNav] of [
  ['site without language, Japanese pages', 'title: Share fixture', 'ja-JP', 'ja-JP', 'ja-JP', 'Facebookでシェア', 'この記事をシェア'],
  ['no site, neutral home, Chinese pages', null, '', 'zh-TW', 'zh-TW', '分享到 Facebook', '分享這篇文章'],
  ['no site, Chinese home', null, 'zh-TW', 'zh-TW', 'zh-TW', '分享到 Facebook', '分享這篇文章'],
]) {
  test(`article share copy respects page language: ${name}`, () => {
    const page = lang => `---\nsitetile-page: true\n${lang ? `lang: ${lang}\n` : ''}---\n`;
    const files = {
      '../../content/home.md': page(homeLang),
      '../../content/about.md': page(pageLang),
      ...(config === null ? {} : { '../../content/_site.md': `---\n${config}\n---\n` }),
    };
    const meta = siteMeta(files);
    const lang = blogViewLang(meta, files);
    assert.equal(lang, expectedLang);
    for (const articleLang of articleLanguages(meta, files)) {
      const copy = articleShareCopy(meta, articleLang);
      assert.equal(copy.shareTo('Facebook'), expectedLabel, `${name}: share label must follow page-declared language`);
      assert.equal(copy.shareThisPost, expectedNav, `${name}: navigation label must follow page-declared language`);
    }
  });
}
test('both PostView branches pass the resolved language to article share copy', () => {
  const view = readFileSync(join(SRC, 'components/PostView.astro'), 'utf8');
  const article = readFileSync(join(SRC, 'components/PostArticle.astro'), 'utf8');
  const markup = view.split('---').slice(2).join('---').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
  const tags = [...markup.matchAll(/<(?:SiteLayout|PostArticle)\b[^>]*>/g)];
  assert.equal(tags.length, 3, 'document layout and both article branches must be checked');
  assert.match(tags[0][0], /lang=\{blogViewLang\(meta, viewFiles\)\}/,
    'document language keeps its document fallback');
  for (const lang of articleLanguages({ lang: 'ja-JP', locales: 'en-US, ja-JP', [LOCALE_VIEW]: true }, {})) {
    const copy = articleShareCopy({}, lang);
    assert.equal(copy.shareTo('Facebook'), 'Facebookでシェア', 'locale view must preserve its own language');
  }
  assert.match(article, /const\s*\{[^}]*\blang\b[^}]*\}\s*=\s*Astro.props/);
  assert.match(article, /const\s*\{\s*shareTo,\s*shareThisPost\s*\}\s*=\s*uiCopy\([^;]*\blang\b[^;]*\)/,
    'share copy must consume the resolved lang prop');
});

const walk = (dir) => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  if (statSync(p).isDirectory()) return n === 'node_modules' ? [] : walk(p);
  return /\.(astro|mjs|js)$/.test(n) ? [p] : [];
});
// Comments are allowed to contain CJK — they explain the defect. Strip them before looking.
const stripComments = (t) => t
  .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '')
  .replace(/([^:])\/\/[^\n'"`]*$/gm, '$1');
const CJK = /[一-鿿぀-ヿ가-힯]/;

test('every locale has a full set of chrome copy', () => {
  for (const l of LINGO_LOCALES) {
    const u = uiCopy(l);
    for (const k of ['recent', 'tags', 'archive', 'search', 'tagPrefix', 'datePrefix']) {
      assert.ok(u[k] && String(u[k]).trim(), `${l} is missing ${k}`);
    }
    assert.equal(typeof u.month, 'function');
    assert.equal(typeof u.count, 'function');
  }
});

test('🔴 zh-TW is byte-identical to what shipped before — this fix changes no live Chinese site', () => {
  const u = uiCopy('zh-TW');
  assert.equal(u.recent, '最新文章');
  assert.equal(u.tags, '標籤雲');
  assert.equal(u.archive, '所有貼文');
  assert.equal(u.search, '搜尋......');
  assert.equal(u.count(u.month('07'), 41), '7月（41）', 'full-width parens, no space');
  assert.equal(u.count(2015, 128), '2015（128）', 'and the same for a year row');
  assert.equal(dateHeading('zh-TW', 2026, 7), '2026 年 7 月');
  assert.equal(u.tagPrefix, '顯示具有以下標籤的文章：');
  assert.equal(u.datePrefix, '發表於：');
});

test('🔴 no other locale borrows Chinese', () => {
  for (const l of ['en-US', 'ko-KR']) {
    const u = uiCopy(l);
    for (const k of ['recent', 'tags', 'archive', 'search', 'tagPrefix', 'datePrefix']) {
      assert.ok(!/[一-鿿]/.test(String(u[k])), `${l}.${k} still reads Chinese: ${u[k]}`);
    }
  }
  assert.equal(dateHeading('en-US', 2026, 7), 'July 2026', 'and the order is a language fact');
  assert.equal(dateHeading('ko-KR', 2026, 7), '2026년 7월');
});

test('punctuation belongs to the language, not the template', () => {
  assert.equal(uiCopy('en-US').count('July', 41), 'July (41)', 'space + half-width');
  assert.equal(uiCopy('ja-JP').count('7月', 41), '7月（41）', 'no space + full-width');
});

test('🔴 a Latin prefix keeps its trailing space — the thing that was unwritable', () => {
  assert.equal(uiCopy('en-US').tagPrefix, 'Posts tagged ');
  assert.ok(uiCopy('en-US').tagPrefix.endsWith(' '), 'or the tag name collides with the word');
  assert.equal(uiCopy('en-US').tagPrefix + 'archive', 'Posts tagged archive');
});

test('an unknown locale falls back to English, never to Chinese', () => {
  assert.deepEqual(uiCopy('xx-XX').recent, uiCopy('en-US').recent);
  assert.equal(dateHeading('', 2026, 7), 'July 2026');
});

test('🔴 the strings exist in exactly ONE place', () => {
  const offenders = [];
  for (const f of walk(SRC)) {
    if (f.endsWith('packages/lingo/locale.mjs')) continue;       // the table itself
    const body = stripComments(readFileSync(f, 'utf8'));
    for (const s of ['最新文章', '標籤雲', '所有貼文', '搜尋......', '顯示具有以下標籤的文章', '發表於']) {
      if (body.includes(s)) offenders.push(`${relative(SRC, f)}: ${s}`);
    }
    if (/\d\s*月（/.test(body)) offenders.push(`${relative(SRC, f)}: hardcoded 月（…）`);
  }
  assert.deepEqual(offenders, [], `chrome copy escaped the table:\n${offenders.join('\n')}`);
});

test('🔴 the whole renderer carries no other CJK UI literal', () => {
  // Structural, not a denylist: any CJK string sitting in JSX text or an attribute is chrome
  // somebody hardcoded. The lingo tables are the exception because being per-language IS their job.
  // A file that carries its OWN complete locale table is not the defect this looks for — it is the
  // fix, applied locally. Collection.astro owns section-specific copy (GitHub / learn-more) and maps
  // all four locales, so its Korean string is Korean on purpose. The allowlist is explicit rather
  // than a pattern match, so adding to it is a decision somebody makes on the record — and each
  // entry must still PROVE it maps every locale, or it is just a hardcode with a friend.
  // lib/appbar.mjs (reef#2790) owns the installed-app bar's one word,「More」, in the same four.
  // packages/pagetile-reader/pdf-strings.js owns every string of the PDF book reader, in the same four.
  const OWNS_A_TABLE = ['components/sections/Collection.astro', 'lib/appbar.mjs', 'packages/pagetile-reader/pdf-strings.js'];
  // fmtDate's `cjk-full` / `cjk-md` branches ARE Chinese, and that is the feature: they are named
  // date formats a site opts into with `blog-date-format`. What would make them a defect is being
  // reachable without asking — so rather than exempt the file, prove the shape: every CJK format
  // sits behind a `case` label, and the DEFAULT branch is not one of them.
  const blog = readFileSync(join(SRC, 'lib/blog.mjs'), 'utf8');
  const fmt = blog.slice(blog.indexOf('export function fmtDate('), blog.indexOf('// footerWidgets'));
  // Behavioural, not structural (a P3-4 fix): the default branch, and an explicit CJK format on a
  // non-CJK page locale, must stay neutral — never a CJK literal — regardless of which expression
  // renders it. A regex pinned to the exact source text would break on every reshuffle of this
  // function that changes nothing it guards, which is exactly what P1's RangeError guard did.
  assert.ok(!CJK.test(fmtDate('2024-07-13', undefined)), 'no format, no lang → must not be CJK');
  assert.ok(!CJK.test(fmtDate('2024-07-13', undefined, 'en-US')), 'no format, en-US lang → must not be CJK');
  assert.ok(!CJK.test(fmtDate('2024-07-13', 'cjk-full', 'en-US')), 'explicit CJK format on an en-US page → must not be CJK');
  assert.ok(CJK.test(fmtDate('2024-07-13', 'cjk-full', 'ja-JP')), 'explicit CJK format on a ja-JP page → must stay CJK');
  for (const line of fmt.split('\n')) {
    if (!CJK.test(line) || /^\s*(\/\/|\*)/.test(line)) continue;
    assert.ok(/case '/.test(line) || /case '/.test(fmt.slice(0, fmt.indexOf(line))),
      `CJK in fmtDate outside a case branch: ${line.trim()}`);
  }
  const CASE_ONLY = ['lib/blog.mjs'];
  for (const rel of OWNS_A_TABLE) {
    const body = readFileSync(join(SRC, rel), 'utf8');
    for (const l of ['zh-tw', 'ja-jp', 'ko-kr']) {
      assert.ok(body.toLowerCase().includes(`'${l}'`), `${rel} claims a locale table but has no ${l} row`);
    }
  }
  const offenders = [];
  for (const f of walk(SRC)) {
    if (f.includes('/packages/lingo/')) continue;
    if (OWNS_A_TABLE.some((rel) => f.endsWith(rel))) continue;
    // A test of a table quotes the table. This one file, by name: no other test file is exempt.
    if (f.endsWith('/packages/pagetile-reader/pdf-strings.test.mjs')) continue;
    if (CASE_ONLY.some((rel) => f.endsWith(rel))) continue;   // proven above, branch by branch
    const body = stripComments(readFileSync(f, 'utf8'));
    for (const m of body.matchAll(/(?:>|['"`])([^<>'"`]{0,60})/g)) {
      if (CJK.test(m[1])) offenders.push(`${relative(SRC, f)}: ${m[1].trim().slice(0, 40)}`);
    }
  }
  assert.deepEqual(offenders, [], `hardcoded CJK chrome:\n${[...new Set(offenders)].join('\n')}`);
});

test('🔴 unquote is how a site says "this whitespace is mine"', () => {
  // splitFrontmatter trims every value, so `Posts tagged ` is unwritable bare and leaks its quotes
  // if the reader does not unquote. Trimming before unquoting would undo the whole point.
  assert.equal(unquote('"Posts tagged "'), 'Posts tagged ');
  assert.equal(unquote("'Posts tagged '"), 'Posts tagged ');
  assert.equal(unquote('Posts tagged'), 'Posts tagged', 'unquoted values pass through');
  assert.equal(unquote('"mismatched\''), '"mismatched\'', 'only a MATCHED pair counts');
  assert.equal(unquote('""'), '', 'an explicit empty string is expressible');
  assert.equal(unquote(null), '');
});

test('🔴 archivePrefixes: locale default, site override, and the override may be blank-ish', () => {
  assert.equal(archivePrefixes({ lang: 'en-US' }).tag, 'Posts tagged ');
  assert.equal(archivePrefixes({ lang: 'zh-TW' }).date, '發表於：');
  assert.equal(archivePrefixes({ lang: 'en-US', 'blog-label-prefix': '"Filed under "' }).tag, 'Filed under ');
  assert.equal(archivePrefixes({ lang: 'en-US', 'blog-label-prefix': '' }).tag, 'Posts tagged ',
    'an empty value is not an override — it falls back rather than rendering a bare tag name');
  for (const k of ['tag', 'date', 'author', 'category']) {
    assert.ok(archivePrefixes({ lang: 'ko-KR' })[k], `ko-KR is missing ${k}`);
  }
});

test('🔴 the date badge is SHORT, and it is the site\'s language', () => {
  // The badge is a compact chip. A full month heading in it ("July 2026") is a different string
  // wearing the same name — the mistake that made this assertion necessary.
  assert.equal(dateBadgeParts('2026-07-14', 'en-US').month, 'Jul');
  assert.equal(dateBadgeParts('2026-07-14', 'zh-TW').month, '7月', 'unchanged for the CJK sites');
  assert.equal(dateBadgeParts('2026-07-14', 'ko-KR').month, '7월');
  assert.equal(dateBadgeParts('2026-07-14').month, 'Jul', 'no lang → the neutral default, never Chinese');
  assert.equal(dateBadgeParts('nonsense', 'en-US').month, '');
});

test('🔴 every dateBadgeParts call site passes the language', () => {
  // The signature gained a parameter. A call site that forgets it silently renders English months on
  // a Chinese site — a regression with no error, which is why this counts call sites structurally.
  const bad = [];
  for (const f of walk(SRC)) {
    for (const m of stripComments(readFileSync(f, 'utf8')).matchAll(/dateBadgeParts\(([^)]*)\)/g)) {
      if (!/,/.test(m[1]) && !/^s\b|^s,/.test(m[1].trim())) bad.push(`${relative(SRC, f)}: dateBadgeParts(${m[1]})`);
    }
  }
  assert.deepEqual(bad, [], `call sites missing the lang argument:\n${bad.join('\n')}`);
});

test('🔴 (P3-3) every fmtDate call site passes the language', () => {
  // Same shape as the dateBadgeParts guard above, for the same reason: fmtDate's third argument
  // (lang) is what gates a CJK format to CJK page locales (P2-1). A call site that forgets it
  // silently falls to fmtDate's own "no locale known" default — no error, a regression nobody sees
  // until a report comes in — so this counts call sites structurally rather than trusting review.
  const bad = [];
  for (const f of walk(SRC)) {
    for (const call of fmtDateCallsMissingLang(stripComments(readFileSync(f, 'utf8')))) {
      bad.push(`${relative(SRC, f)}: ${call}`);
    }
  }
  assert.deepEqual(bad, [], `call sites missing the lang argument:\n${bad.join('\n')}`);
});

test('🔴 (tile#36) the fmtDate call-site guard sees a nested comma and an explicit undefined', () => {
  // The guard above is only as good as its reading of a call. These are the shapes that must fail it.
  const missing = (src) => fmtDateCallsMissingLang(src).length;
  assert.equal(missing('fmtDate(p.date, dateFormat, meta.lang)'), 0, 'the shape all current call sites use');
  assert.equal(missing('fmtDate(p.date, pick(a, b), meta.lang)'), 0, 'a nested call that DOES pass lang');
  assert.equal(missing('fmtDate(p.date, dateFormat)'), 1, 'two arguments');
  assert.equal(missing('fmtDate(p.date, pick(a, b))'), 1, 'a nested comma in the second argument is not a third argument');
  assert.equal(missing('fmtDate(p.date, dateFormat, undefined)'), 1, 'an explicit undefined passes no language');
  assert.equal(missing('fmtDate(p.date, dateFormat, )'), 1, 'an empty third argument');
});

test('🔴 the locale a SITE writes is a BCP-47 tag, not the data code', () => {
  // 🩸 A site declares `lang: zh-Hant`, because that is what belongs in <html lang>. The table was
  // keyed by the data code, so every default fell through to English on a Taiwanese site — measured
  // on its own preview: sidebar "All posts / Recent posts / Tags" where live says 所有貼文 / 最新文章
  // / 標籤雲, and date badges "Nov" where live says 11月. The reference site writes en-US, so nothing on the
  // site I was verifying against could ever have shown it. N was 1, and the wall was untested.
  for (const wild of ['zh-Hant', 'zh-hant', 'zh-Hant-TW', 'zh-tw', 'zh']) {
    assert.equal(uiCopy(wild).archive, '所有貼文', `${wild} must resolve to Traditional Chinese`);
    assert.equal(dateBadgeParts('2026-11-02', wild).month, '11月', `${wild} date badge`);
  }
  assert.equal(uiCopy('ja').archive, uiCopy('ja-JP').archive, 'bare subtags too');
  assert.equal(uiCopy('ko').archive, uiCopy('ko-KR').archive);
  assert.equal(uiCopy('en-GB').archive, 'All posts', 'and a region we do not carry falls to its language');
});

test('🔴 a more specific tag still outranks its bare subtag', () => {
  // `zh` alone resolving to Traditional Chinese is a choice this project already made elsewhere
  // (LINGO_PREFIXES maps zh → zh-TW). What must not happen is a prefix match beating an exact one.
  assert.equal(uiCopy('zh-Hant').archive, uiCopy('zh-TW').archive);
  assert.equal(uiCopy('ja-JP').archive, 'すべての記事', 'exact data code, unchanged');
  assert.equal(uiCopy('nope').archive, 'All posts', 'an unknown tag still falls to English, never to Chinese');
});

console.log(`\n${passed} passed`);
