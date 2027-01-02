/**
 * REEF with Lingo — the site-install locale helpers, vendored from
 * reef apps/feelreef/src/lib/lingo/types.ts (the seam contract). Lingo's
 * designed install into a Site = three deliberately-distinct representations
 * (memory lingo-url-locale-codes):
 *   • DATA  — canonical mixed-case full code: en-US / ja-JP / zh-TW / ko-KR
 *   • URL   — lowercase full code in the path: /en-us/ /ja-jp/ …
 *   • ATTR  — BCP-47 for <html lang> + hreflang: en / ja / zh-Hant / ko
 *             (standards-correct: zh-Hant, NEVER zh-TW — the one place
 *              abbreviation is right). This is what a live Lingo site's <head> emits.
 * Never ABBREVIATE the data/URL code (no bare `zh`/`en`).
 */
// The table itself (editions and their tags) is locale-tags.mjs: a leaf a browser bundle can import.
import { LINGO_LOCALES, SIMPLIFIED, EDITION_TAGS, urlLocaleOfTag, siteLangTag } from './locale-tags.mjs';
export { LINGO_LOCALES, urlLocaleOfTag, siteLangTag };
const LINGO_BCP47 = Object.fromEntries(LINGO_LOCALES.map((l) => [l, EDITION_TAGS[l]]));
export const LINGO_LABELS = {
  'en-US': 'English', 'ja-JP': '日本語', 'zh-TW': '繁體中文', 'ko-KR': '한국어',
};
// 🩸 2026-08-06. This matched the DATA code only, and every consumer of it was being handed
// `meta.lang` — which sites write as a BCP-47 tag, because it is what goes in <html lang>. A site
// declares `lang: zh-Hant`; _canon returned null; every locale-keyed default fell through to
// en-US. Caught by building that site's preview before its own next build did: its sidebar read
// "All posts / Recent posts / Tags" and its date badges "Nov" where live says 所有貼文 and 11月.
// A Taiwanese site would have quietly become an English one, and nothing on the reference site
// could ever have shown it — that site writes the data code, so N was 1 and the wall was
// untested, not passed.
//
// So: accept every form a site actually writes. Data code (zh-TW), URL form (zh-tw), the BCP-47
// tag this project itself emits (zh-Hant), and the bare subtag (zh) — resolved in that order,
// most specific first, because `zh` alone must not outrank an explicit zh-Hant.
const _BCP47_TO_DATA = Object.fromEntries(Object.entries(LINGO_BCP47).map(([d, b]) => [b.toLowerCase(), d]));
const _SUBTAG_TO_DATA = Object.fromEntries(LINGO_LOCALES.map((l) => [l.split('-')[0].toLowerCase(), l]));
const _canon = (raw) => {
  const lc = String(raw || '').trim().toLowerCase();
  if (!lc) return null;
  const exact = LINGO_LOCALES.find((l) => l.toLowerCase() === lc);
  if (exact) return exact;
  if (_BCP47_TO_DATA[lc]) return _BCP47_TO_DATA[lc];
  // zh-Hant-TW / en-GB / ja-JP-u-ca-japanese — take the longest prefix that resolves.
  const parts = lc.split('-');
  for (let n = parts.length - 1; n >= 1; n--) {
    const head = parts.slice(0, n).join('-');
    if (_BCP47_TO_DATA[head]) return _BCP47_TO_DATA[head];
    const hit = LINGO_LOCALES.find((l) => l.toLowerCase() === head);
    if (hit) return hit;
  }
  return _SUBTAG_TO_DATA[parts[0]] || null;
};
// Simplified Chinese is its own EDITION (identity zh-CN, attr zh-Hans), not a copy table: a Chinese
// tag is Simplified when it has no Hant script and has a Hans script or a CN/SG region. Everything
// else Chinese (zh-TW, zh-Hant*, zh-HK, zh-MO, bare zh) stays zh-TW. _canon is untouched on
// purpose — uiCopy/dateHeading still key their chrome copy by it, so a Simplified spelling keeps
// reading the zh-TW row — and _ident is what the identity-bearing helpers below ask instead.
const _isSimplified = (raw) => {
  const p = String(raw || '').trim().toLowerCase().split('-');
  return p[0] === 'zh' && !p.includes('hant') && (p.includes('hans') || p.includes('cn') || p.includes('sg'));
};
const _ident = (raw) => (_isSimplified(raw) ? SIMPLIFIED : _canon(raw));
/** mixed-case data code → lowercase URL form (zh-TW → zh-tw). */
export function toUrlLocale(locale) { return String(locale).toLowerCase(); }
/** any locale-ish string → BCP-47 attr tag (zh-TW / zh-tw → zh-Hant); unknown passes through. */
export function toBcp47(code) { const f = _ident(code); return f ? EDITION_TAGS[f] : String(code); }
/** A language beyond the editions, as Intl knows it — or null. reef#4389: a site may declare any
 *  locale code (`pt-BR`, `de`, `th`) and the build makes its pages, but every word the renderer
 *  writes itself was keyed by the editions alone, so the /language page listed `pt-BR` as a code and
 *  a German archive said "March". What Intl already knows — the language's own name, its month names,
 *  its month-and-year order — is taken from Intl, never from a table here.
 *
 *  Only a tag Intl both accepts in the spelling the site wrote (canonical: `iw` and `jpn` are aliases
 *  of other codes, and stay as written) and has locale DATA for. A tag without data would fall back
 *  to the build machine's own default locale, which is no answer at all. The editions never reach
 *  this: they keep their own rows, byte for byte (locale-editions-golden.test.mjs). */
const _intlTag = (raw) => {
  const tag = String(raw ?? '').trim();
  if (!tag || _ident(tag)) return null;
  try {
    const canonical = Intl.getCanonicalLocales(tag)[0];
    if (!canonical || canonical.toLowerCase() !== tag.toLowerCase()) return null;
    return Intl.DateTimeFormat.supportedLocalesOf([canonical])[0] === canonical ? canonical : null;
  } catch { return null; }
};
/** A language's name for itself (`Deutsch`, `Português (Brasil)`, `ไทย`), first letter cased as that
 *  language cases it — it is a row in a list, not a word mid-sentence. null when Intl has none. */
const _autonym = (raw) => {
  const tag = _intlTag(raw);
  if (!tag) return null;
  try {
    const name = new Intl.DisplayNames([tag], { type: 'language' }).of(tag);
    if (!name) return null;
    const [first, ...rest] = name;
    return first.toLocaleUpperCase(tag) + rest.join('');
  } catch { return null; }
};
/** human label for the locale picker. */
export function label(locale) { const f = _ident(locale); return f ? (f === SIMPLIFIED ? '简体中文' : LINGO_LABELS[f]) : (_autonym(locale) ?? String(locale)); }

/** A frontmatter list (`a, b , c`) or an array → trimmed, non-empty entries. */
const _list = (v) => (Array.isArray(v) ? v : String(v || '').split(','))
  .map((s) => String(s).trim()).filter(Boolean);

/** `locales:` as a site writes it → the site's locale list. THE one parser: every reader of
 *  `locales` (layout, chooser route, blog, sitemap, verdict, inbox bubble) calls this, because each
 *  entry becomes a URL path segment (`/<lowercased>/`) and a directory in the build.
 *
 *  🩸 reef#1910. There were eleven copies of `split(',').map(trim).filter(Boolean)`, and the
 *  frontmatter reader is deliberately not YAML — it hands the value over verbatim. So
 *  `locales: [zh-TW, en-US]` built a directory named `en-us]`, `"zh-TW, en-US"` one named `en-us"`,
 *  and `ko/kr` a nested `ko/kr/language/`; `../kiln` failed the build on a routing error that never
 *  mentioned the line that caused it.
 *
 *  Three rules, in this order:
 *    1. list punctuation around an entry (`[ ] " '`) is dropped — the three spellings above are
 *       unambiguous, and an empty entry (a trailing comma) is skipped as it always was;
 *    2. what is left must be letters, digits and single hyphens — anything else THROWS a
 *       LocaleListError naming the entry, rather than becoming a path;
 *    3. an entry whose URL form is already listed (`zh-TW, zh-tw`, or the same code twice) is one
 *       directory written twice — the first spelling is kept.
 *
 *  What an author types without seeing it is not a mistake to fail a build over:
 *    • `，` (U+FF0C) and `、` (U+3001) separate entries exactly like `,` — they are what a Chinese
 *      or Japanese keyboard produces for a comma, and neither can be part of a code;
 *    • whitespace of every kind (no-break and ideographic space included) and invisible format
 *      characters (zero-width space, BOM, joiners, direction marks) AROUND an entry are dropped
 *      with the list punctuation. INSIDE an entry they are still refused: `zh<U+200B>-TW` is not
 *      a spelling of zh-TW anybody meant to write.
 *  Still refused, with a hint: `zh_TW` (the message offers `zh-TW`), and a trailing `# comment` —
 *  this frontmatter has no comments for any key, so stripping one here alone would teach a rule
 *  that is false on the next line.
 *
 *  `source` is the file the value was written in (`content/_site.md`, `content/about.md`), for the
 *  error message — see localesSourceOf. */
const _LOCALE_CODE = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/;
const _LOCALE_SEPARATORS = /[,，、]/;
// An entry's padding: a leading run of the first class, a trailing run of the second.
// 🩸 This was one `replace(/^[\s\p{Cf}\["']+|[\s\p{Cf}\]"']+$/gu, '')`, whose `$` branch is tried at
// every position: a run of spaces or quotes INSIDE an entry was re-walked once per character
// (sitetile/whitespace-run-cost.test.mjs). The leading run keeps its anchored regex; the trailing
// one is found by walking back a code point at a time (`\p{Cf}` has characters outside the BMP).
const _LOCALE_LEAD = /^[\s\p{Cf}\["']+/u;
const _LOCALE_TAIL_ONE = /^[\s\p{Cf}\]"']$/u;
function _stripLocalePadding(item) {
  const s = item.replace(_LOCALE_LEAD, '');
  let end = s.length;
  while (end > 0) {
    const pair = end >= 2 && (s.charCodeAt(end - 1) & 0xFC00) === 0xDC00 && (s.charCodeAt(end - 2) & 0xFC00) === 0xD800;
    const from = end - (pair ? 2 : 1);
    if (!_LOCALE_TAIL_ONE.test(s.slice(from, end))) break;
    end = from;
  }
  return s.slice(0, end);
}
// A path without its leading and trailing slashes, the same walk (was `replace(/^\/+|\/+$/g, '')`).
function _bareSlashes(p) {
  let start = 0, end = p.length;
  while (start < end && p[start] === '/') start++;
  while (end > start && p[end - 1] === '/') end--;
  return p.slice(start, end);
}
// The layout's two path cuts, on every page it renders (SiteLayout.astro: the page's bare path, and
// the og:image card path without its trailing slashes).
// Both walk in from the ends: `$` in a regex is tried from every slash of a run INSIDE the path.
export const bareSlashes = (p) => _bareSlashes(String(p));
export const withoutTrailingSlashes = (s) => { const t = String(s); let e = t.length; while (e > 0 && t[e - 1] === '/') e--; return t.slice(0, e); };
/** An entry as the message shows it: quoted, with every character that is not printable ASCII
 *  written as `\u{…}` — the character that broke the build is often one nobody can see. */
const _visible = (s) => `"${[...String(s)].map((ch) => {
  const cp = ch.codePointAt(0);
  if (ch === '\\' || ch === '"') return `\\${ch}`;
  return cp >= 0x20 && cp <= 0x7e ? ch : `\\u{${cp.toString(16).toUpperCase().padStart(4, '0')}}`;
}).join('')}"`;
const _localeHint = (entry) => {
  if (entry.includes('#')) return ' This frontmatter has no comments: remove the `#` and what follows it.';
  const hyphenated = entry.replace(/_/g, '-');
  if (hyphenated !== entry && _LOCALE_CODE.test(hyphenated)) return ` Did you mean ${_visible(hyphenated)}?`;
  return '';
};
export class LocaleListError extends Error {
  constructor(entry, source = '') {
    super(`sitetile: locales entry ${_visible(entry)} is not a locale code — a code is letters, `
      + `digits and hyphens only (en-US, zh-TW), because each one becomes a URL path segment.${_localeHint(entry)} `
      + (source ? `Fix the \`locales:\` line in ${source}.`
        : 'Fix the `locales:` line where it is written (the site config, or the page\'s own frontmatter).'));
    this.name = 'LocaleListError';
    this.entry = entry;
    this.source = source;
  }
}
export function parseLocales(v, source = '') {
  const out = [];
  for (const item of (Array.isArray(v) ? v : String(v ?? '').split(_LOCALE_SEPARATORS))) {
    const s = _stripLocalePadding(String(item ?? ''));
    if (!s) continue;
    if (!_LOCALE_CODE.test(s)) throw new LocaleListError(s, source);
    if (!out.some((seen) => seen.toLowerCase() === s.toLowerCase())) out.push(s);
  }
  return out;
}

/** Which file a meta object's `locales` was written in — carried ON the object, because by the time
 *  anything parses it the object is `{ ...siteConfig, ...pageFrontmatter }` and the value alone no
 *  longer says whose it is.
 *
 *  🩸 reef#1910. A page may write its own `locales:`, and it reaches the same parser. The
 *  error said "fix the site config" for a line that was in `content/about.md`.
 *
 *  A symbol key, so it is no frontmatter key (nothing lists, renders or serialises it) and an
 *  object spread carries it exactly as it carries `locales` itself: the later object's wins, and
 *  an object that has no `locales` of its own has no tag to overwrite the earlier one with. */
const _LOCALES_SOURCE = Symbol('sitetile.localesSource');
export function tagLocalesSource(meta, file) {
  if (meta && Object.prototype.hasOwnProperty.call(meta, 'locales')) meta[_LOCALES_SOURCE] = String(file || '');
  return meta;
}
export function localesSourceOf(meta) { return (meta && meta[_LOCALES_SOURCE]) || ''; }

/** A PAGE's own frontmatter, before it is merged over the site config: tag its `locales` with the
 *  page's file — or, when that value is not a locale list, WARN and drop it, so the page reads the
 *  site's list as if it had written none. Returns the warning (or null), for tests.
 *
 *  An illegal `locales` in the SITE layer fails the build (parseLocales throws); the same value on
 *  one page does not. A page's `locales` only ever steers that page's own head and footer links —
 *  one odd line in one page is not a reason to take the whole site's build down, and dropped here
 *  it never reaches anything that makes a path of it. `site` is the site-config meta the page
 *  merges over (or null), only to say what the page falls back to.
 *
 *  Once per file: the chooser route reads the home pages too, and a log that says a thing twice
 *  reads as two problems. */
const _warnedPageLocales = new Set();
export function pageLocalesOrWarn(meta, file, site = null) {
  if (!meta || !Object.prototype.hasOwnProperty.call(meta, 'locales')) return null;
  try {
    parseLocales(meta.locales, file);
    tagLocalesSource(meta, file);
    return null;
  } catch (e) {
    if (!(e instanceof LocaleListError)) throw e;
    delete meta.locales;
    const siteFile = localesSourceOf(site);
    const msg = `sitetile: locales entry ${_visible(e.entry)} in ${file} is not a locale code — a code is `
      + `letters, digits and hyphens only (en-US, zh-TW).${_localeHint(e.entry)} This page's own \`locales:\` line is IGNORED: `
      + (siteFile ? `the page uses the site's list from ${siteFile}.` : 'the page is treated as declaring none.');
    if (!_warnedPageLocales.has(file)) { _warnedPageLocales.add(file); console.warn(msg); }
    return msg;
  }
}

/** The site's DEFAULT locale — the one that lives at `/`. THE one definition:
 *  the first entry of `locales`, else `fallback` (the language of a site that declares none).
 *
 *  🩸 reef#1910. Nine places derived this inline and they did not all agree on the first
 *  preference: the layout, the chooser, the blog link helpers and the verdict took `locales[0]`;
 *  the 404's language took the site config's own `lang:` first. On a site where the two differ the
 *  404 was rendered as a non-default-locale page of a site whose every other route said otherwise.
 *  `locales[0]` is the rule the URLs already obey (it is what decides which locale is unprefixed),
 *  so it is the first preference everywhere; `fallback` is each caller's own second answer. */
export function defaultLocaleOf(locales, fallback = '') {
  return parseLocales(locales)[0] || String(fallback || '').trim();
}

/** The sentence for a site whose ROOT home page says one language while `locales` puts another
 *  first — or null when they agree (or either is silent). `locales[0]` wins; this only says so.
 *
 *  🩸 reef#1910. "The first locale lives at `/`" was a rule nothing stated and nothing
 *  checked: `locales: en-US, zh-TW` over a Chinese home page built `<html lang="zh-Hant">` at `/`
 *  with `hreflang="en" href="/"` beside it, and a chooser whose Chinese row went to a `/zh-tw/`
 *  nobody had written. The build was green and silent.
 *
 *  It then said "put the home page's language first in locales" — the owner still had to work out
 *  the spelling and find the file. It prints the line to write now, in the file `source` names
 *  (localesSourceOf), and the other way out with its two paths. */
export function rootLangMismatch({ locales = [], rootLang = '', source = '' } = {}) {
  const list = parseLocales(locales);
  const first = list[0];
  const lang = String(rootLang || '').trim();
  if (!first || !lang || sameLocale(first, lang)) return null;
  const home = localeOf(list, lang);
  const line = `locales: ${[home, ...list.filter((l) => l !== home)].join(', ')}`;
  return `sitetile: the home page says lang: ${lang}, but locales lists ${first} first — and the `
    + `first locale is the one served at "/". ${first} wins: hreflang, x-default and the language `
    + `chooser all treat "/" as ${first}, and ${lang} is expected under /${toUrlLocale(home)}/. `
    + `To make "/" the ${home} home, change the \`locales:\` line${source ? ` in ${source}` : ''} to: ${line}. `
    + `To keep ${first} at "/", move this page to content/${toUrlLocale(home)}/home.md and write an ${first} home page at content/home.md.`;
}

/** Is the Lingo install on for this site? — the ONE definition; every gate calls this.
 *
 *  🩸 2026-10-11. This was `packages.includes('lingo')`, copied into SiteLayout and the /language
 *  route, while the platform's own docs told owners "the second language is free, no Lingo module
 *  needed" and nothing on the platform ever wrote `packages: lingo`. A site that declared
 *  `locales: en, zh-TW` exactly as told got the un-installed path: hreflang to /en/ and /zh-TW/
 *  (both 404), no footer Language link, no /language page — worse than staying monolingual.
 *
 *  Owner ruling 2026-10-10: the switch is the owner DECLARING a second language — `locales` with
 *  two or more entries. Free, but never forced on a one-language site. `packages: lingo` is still
 *  honoured (sites that already carry it keep working) but is no longer required. */
export function lingoEnabled({ packages = [], locales = [] } = {}) {
  return _list(packages).includes('lingo') || _distinct(parseLocales(locales)).length > 1;
}

/** Do two locale spellings name the same locale? `en` / `en-US` / `en-us` all do; so do `zh-Hant`
 *  and `zh-TW`. Unknown codes fall back to a case-insensitive comparison.
 *
 *  🩸 2026-10-11. The /language route compared the root home's `lang:` to `locales[0]` with `===`,
 *  and SiteLayout compared `toUrlLocale(lang)` to the default's URL form — an unwritten rule that
 *  the two must be spelled identically. `locales: en-US` + `lang: en` (both correct) produced a
 *  chooser at /en-us/language and a footer link to /en/language, both 404. */
export function sameLocale(a, b) {
  const ca = _ident(a), cb = _ident(b);
  if (ca && cb) return ca === cb;
  return String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
}

/** A locale list with each LOCALE kept once — first spelling wins. `zh-TW, zh-TW` and
 *  `zh-TW, zh-tw` are one language written twice, not a second one; counting entries instead
 *  switched the install on for a one-language site and built it a chooser with two identical rows
 *  and a hreflang pointing at /zh-tw/zh-tw/. (A function declaration: lingoEnabled, above, calls
 *  it, and sameLocale is hoisted the same way.) */
function _distinct(list) {
  const out = [];
  for (const l of list) if (!out.some((seen) => sameLocale(seen, l))) out.push(l);
  return out;
}

/** The entry of `locales` that a page's `lang:` means (so `lang: zh-Hant` → `zh-TW`), or `lang`
 *  itself when none does. URL prefixes must be derived from THIS, never from the raw `lang:`. */
export function localeOf(locales, lang) {
  return parseLocales(locales).find((l) => sameLocale(l, lang)) || lang;
}

/** navigator.language prefixes that map to each locale (for the suggestion banner). */
const LINGO_PREFIXES = { 'en-US': ['en'], 'ja-JP': ['ja'], 'zh-TW': ['zh'], 'ko-KR': ['ko'] };
const SIMPLIFIED_PREFIXES = ['zh-cn', 'zh-sg', 'zh-hans'];
const TRADITIONAL_PREFIXES = ['zh-tw', 'zh-hant', 'zh-hk', 'zh-mo'];
/** `declared` = the site's locales: with a Simplified edition among them, zh-TW stops claiming bare
 *  `zh` (a Simplified browser on the Simplified page must not be offered Traditional).
 *
 *  A locale beyond the editions (reef#4389) is matched by its own declared tag, not a table: its
 *  language subtag (`pt-BR` → `pt`, so a `pt-PT` browser is offered it too, the way zh-TW claims every
 *  `zh`) — or, when another declared locale is in the same language (`pt-BR, pt-PT`), its whole tag,
 *  so each one claims only its own browsers. The banner compares these as lowercase prefixes. */
export function prefixes(locale, declared = []) {
  const f = _ident(locale);
  if (f === SIMPLIFIED) return SIMPLIFIED_PREFIXES;
  if (f === 'zh-TW' && declared.some(_isSimplified)) return TRADITIONAL_PREFIXES;
  if (f) return LINGO_PREFIXES[f];
  const tag = String(locale ?? '').trim().toLowerCase();
  if (!_LOCALE_CODE.test(tag)) return [];
  const lang = tag.split('-')[0];
  const sibling = declared.some((d) => !sameLocale(d, tag) && String(d ?? '').trim().toLowerCase().split('-')[0] === lang);
  return [sibling ? tag : lang];
}

/** Per-locale suggestion-banner copy — each option speaks ITS OWN language (Signet pattern). */
const LINGO_BANNER = {
  'en-US': { prompt: 'Easier to read in English?', continue: 'Okay', dismiss: 'This is fine' },
  'zh-TW': { prompt: '改用台灣華語讀也許更順？', continue: '好啊', dismiss: '先不用沒關係' },
  [SIMPLIFIED]: { prompt: '改用简体中文阅读也许更顺？', continue: '好啊', dismiss: '先不用没关系' },
  'ja-JP': { prompt: '日本語の方が読みやすいかも？', continue: 'いいね', dismiss: '大丈夫です' },
  'ko-KR': { prompt: '한국어로 읽는 것이 더 편하십니까?', continue: '네', dismiss: '괜찮습니다' },
};
export function bannerCopy(locale) { const f = _ident(locale); return f ? LINGO_BANNER[f] : { prompt: '', continue: '', dismiss: '' }; }

/** The banner's three sentences, overridden per locale from the SITE layer (reef#1888).
 *
 *  A site wanted a more formal register than the defaults and had no setting for it — the only
 *  way was per-page JS, which is the kind of patch that breaks on the next release. The override
 *  opens TEXT only (never style), as flat keys in the `locales` family, because every site-layer
 *  key is a flat scalar and `locales` itself is one:
 *    locales-banner-<locale>-prompt | locales-banner-<locale>-continue | locales-banner-<locale>-dismiss
 *  <locale> is spelled any way `locales` accepts (zh-TW, zh-tw, zh-Hant). The sentence is the one
 *  shown to a visitor whose browser prefers <locale> — like the defaults, it speaks THAT language.
 *
 *  Unset ⇒ the default. Blank ⇒ the default (a blank button is worse than the default one). A key
 *  that is not one of the three fields, or names a locale the site does not declare, is IGNORED
 *  and reported in `warnings` — a typo in a banner sentence must never fail a build.
 *  Returns { copy: { <data-locale>: { prompt?, continue?, dismiss? } }, warnings: string[] }. */
export const BANNER_OVERRIDE_PREFIX = 'locales-banner-';
export const BANNER_FIELDS = ['prompt', 'continue', 'dismiss'];
const _warned = new Set();
/** One line per distinct warning per build — the layout runs once per page. */
export function warnOnce(msg) { if (_warned.has(msg)) return; _warned.add(msg); console.warn(msg); }
export const BANNER_MAX_CHARS = 120;   // graphemes
/** Reserved meta key: the banner keys the PAGE's own frontmatter wrote (set by the page route). */
export const BANNER_PAGE_KEYS = 'locales-banner-page-keys';
/** The page route's half (tile#128 r2-1). `own` = the page's frontmatter, `siteConfig` = loadSite()
 *  for this page (base _site.md + its locale _site.md — the site layer), `merged` = own over it.
 *  Puts every banner key back to the site layer's value and records which ones the page wrote, so
 *  `page-level` is decided by where a key came from, never by whether its value differs. */
export function siteLayerBannerMeta(own, siteConfig, merged) {
  const out = merged || {};
  const cfg = siteConfig || {};
  const keys = Object.keys(own || {}).filter((k) => k.startsWith(BANNER_OVERRIDE_PREFIX) && k !== BANNER_PAGE_KEYS);
  for (const k of keys) { if (Object.prototype.hasOwnProperty.call(cfg, k)) out[k] = cfg[k]; else delete out[k]; }
  if (keys.length) out[BANNER_PAGE_KEYS] = keys; else delete out[BANNER_PAGE_KEYS];
  return out;
}
const _graphemes = (t) => (typeof Intl !== 'undefined' && Intl.Segmenter)
  ? [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(t)].map((x) => x.segment)
  : [...t];
/** `meta` = the site layer as the layout sees it (after siteLayerBannerMeta): base + locale
 *  _site.md values, plus BANNER_PAGE_KEYS naming the keys a page wrote (ignored, `page-level`). */
export function bannerOverrides(meta, locales) {
  const copy = {};
  const warnings = [];
  const findings = [];   // { key, reason, dropped? } — the same verdicts as `warnings`, for reef verify_site
  const note = (reason, key, msg, extra) => { findings.push({ key, reason, ...(extra || {}) }); warnings.push(`[${reason}] ${msg}`); };
  if (!meta || typeof meta !== 'object') return { copy, warnings, findings };
  for (const key of (Array.isArray(meta[BANNER_PAGE_KEYS]) ? meta[BANNER_PAGE_KEYS] : [])) {
    note('page-level', key, `\`${key}\` in a page's frontmatter is ignored: the banner sentences are set in _site.md (or a locale's own _site.md).`);
  }
  let declared = [];
  try { declared = parseLocales(locales); } catch { declared = []; }
  // reef#4389: a locale beyond the editions IS offered the banner — in the owner's own three
  // sentences, there being no default copy in its language. The warning below is for the keys of
  // such a locale that are set but cannot be shown because one of the three is missing; it is
  // decided once the whole layer has been read, and slotted back where the key was met.
  const pending = [];
  for (const key of Object.keys(meta)) {
    if (!key.startsWith(BANNER_OVERRIDE_PREFIX) || key === BANNER_PAGE_KEYS) continue;
    const rest = key.slice(BANNER_OVERRIDE_PREFIX.length);
    const m = rest.match(/^(.+)-([a-z]+)$/i);
    const field = m ? m[2].toLowerCase() : '';
    if (!m || !BANNER_FIELDS.includes(field)) {
      note('unknown-field', key, `\`${key}\` is ignored: a banner key ends in one of ${BANNER_FIELDS.join(', ')} (e.g. ${BANNER_OVERRIDE_PREFIX}zh-tw-prompt).`);
      continue;
    }
    const loc = declared.find((l) => sameLocale(l, m[1]));
    if (!loc) {
      note('undeclared-locale', key, `\`${key}\` is ignored: "${m[1]}" is not one of this site's locales (${declared.join(', ') || 'none declared'}).`);
      continue;
    }
    if (!_ident(loc)) pending.push({ key, loc, at: findings.length });
    const raw = meta[key];
    const text = (typeof raw === 'string' || typeof raw === 'number') ? String(raw).replace(/\s+/g, ' ').trim() : '';
    if (!text) continue;
    let cut = text;
    const g = _graphemes(text);
    if (g.length > BANNER_MAX_CHARS) {
      cut = g.slice(0, BANNER_MAX_CHARS).join('');
      const dropped = g.slice(BANNER_MAX_CHARS).join('');
      note('too-long', key, `\`${key}\` is longer than ${BANNER_MAX_CHARS} characters and was cut; dropped: "${[..._graphemes(dropped)].slice(0, 20).join('')}${_graphemes(dropped).length > 20 ? '…' : ''}".`, { dropped });
    }
    const id = _ident(loc) || loc;
    (copy[id] ||= {})[field] = cut;
  }
  for (let i = pending.length - 1; i >= 0; i--) {
    const { key, loc, at } = pending[i];
    if (BANNER_FIELDS.every((f) => copy[loc]?.[f])) continue;
    findings.splice(at, 0, { key, reason: 'banner-unsupported-locale' });
    warnings.splice(at, 0, `[banner-unsupported-locale] The language banner setting "${key}" isn't shown yet. ${loc} has no built-in banner sentences, so the banner appears only once all three (prompt, continue, dismiss) are written.`);
  }
  return { copy, warnings, findings };
}

/** The suggestion banner's config for ONE page, or null when the page has nothing to suggest.
 *
 *  `altLocales` is the MEASURED set — the locales this page really exists in, the same list its
 *  hreflang tags and the footer link's `?has=` are built from. The options are that set minus the
 *  page being read.
 *
 *  🩸 2026-10-11. Options were `locales` minus the current one: every DECLARED language, existing
 *  or not. A page written only in the default language still asked a visitor whose browser spoke
 *  the other one whether they would rather read it there, and the button went to a 404. The page
 *  already knew better — two lines above, hreflang and `?has=` read the measured set. Third
 *  consumer of one fact, and the only one still guessing.
 *
 *  `routeLocales` is a SECOND measurement of the same fact, from a generated blog route: the
 *  locales whose build emits this same url (lib/blog.mjs → blogSwitchLocales). It is added to
 *  the content one, never used instead of it.
 *
 *  🩸 2026-10-11, the same day. The layout let the route's answer REPLACE the content one. On a
 *  root-mounted blog `/` is the blog index; a second language with no posts yet but a home page
 *  of its own was known to the content measurement (the page emitted hreflang to it) and not to
 *  the route's — so that site's home page lost its banner while its other edition existed. Each
 *  measurement says "this page exists there" and each is true, so the answer is the union.
 *
 *  No options → null, so the page ships neither the banner markup nor its script. */
export function suggestionBanner({ locales = [], lang = '', defaultLocale = '', altLocales = [], routeLocales = null, copy = null } = {}) {
  const declared = parseLocales(locales);
  if (declared.length < 2) return null;
  const pageLocale = localeOf(locales, lang);
  const fromContent = _list(altLocales);
  // No route measurement → the content set exactly as given (an archive route hands its own list
  // there, in its own order). With one → the union, in `locales` order, each locale once.
  const exists = Array.isArray(routeLocales)
    ? declared.filter((l) => routeLocales.includes(l) || fromContent.includes(l))
    : fromContent;
  const options = exists.filter((l) => !sameLocale(l, pageLocale))
    .map((l) => {
      // tile#128 r1: each sentence falls back on its own — override → that locale's default → en.
      const own = (copy && copy[_ident(l) || l]) || {};
      const def = bannerCopy(l); const en = LINGO_BANNER['en-US'];
      const pick = (f) => own[f] || def[f] || en[f];
      // reef#4389: beyond the editions there is no default sentence in that language, so its browsers
      // are matched only when the owner wrote all three — never shown the English fallback.
      const offered = _ident(l) || BANNER_FIELDS.every((f) => own[f]);
      return { id: toUrlLocale(l), match: offered ? prefixes(l, declared) : [], prompt: pick('prompt'), continue: pick('continue'), dismiss: pick('dismiss') };
    });
  if (!options.length) return null;
  return {
    current: toUrlLocale(pageLocale),
    defaultLocale: toUrlLocale(defaultLocale),
    hrefStrategy: 'prefix',
    excludePath: '/language',
    options,
  };
}

/** Copy for the `/language` chooser page — each locale in ITS OWN language:
 *  word = the page title / heading; prompt = the lead sentence; current/switch = the per-row action. */
const LINGO_LANGUAGE = {
  'en-US': { word: 'Language', prompt: 'Pick the language you would like to use on this site.', current: 'Current', switch: 'Switch' },
  'zh-TW': { word: '語言', prompt: '請選擇你想在此網站使用的語言。', current: '目前', switch: '切換' },
  [SIMPLIFIED]: { word: '语言', prompt: '请选择你想在此网站使用的语言。', current: '当前', switch: '切换' },
  'ja-JP': { word: '言語', prompt: 'このサイトで使う言語を選んでください。', current: '現在', switch: '切り替え' },
  'ko-KR': { word: '언어', prompt: '이 사이트에서 사용하고 싶은 언어를 선택해 주세요.', current: '현재', switch: '변경' },
};
export function languageCopy(locale) { const f = _ident(locale); return f ? LINGO_LANGUAGE[f] : LINGO_LANGUAGE['en-US']; }

/** Which locales genuinely have THIS page — the input to hreflang.
 *
 *  An hreflang that points at a 404 is worse than no hreflang at all: search engines discard the
 *  whole reciprocal cluster rather than the one bad link. Until 2026-08-06 the layout advertised
 *  every configured locale for every page, which is true for content pages (authored per locale)
 *  and false for everything the build GENERATES — a blog index, its posts, tag/category/author/date
 *  archives, search. Measured on a live site: /devlog, 79 posts, /search and 62 tag pages each
 *  advertised ja/ko/zh-Hant, all 404 — about 429 dead declarations on a 244-page site, while /oss
 *  (a real four-locale content page) was correct. So the defect was never i18n; it was asserting
 *  existence without checking it.
 *
 *  Existence IS checkable: a content page lives at content/<sub>.md for the default locale and
 *  content/<urlLocale>/<sub>.md for the others. Generated routes have no content file in ANY
 *  locale, so they fall out to [] — which is the right answer, not a special case.
 *
 *  `all: true` is the one honest override, for a route that fans out per locale WITHOUT a content
 *  file behind it (pages/[...loc]/language.astro). It is opt-IN so that forgetting it costs a
 *  missing alternate, never a dead one.
 */
export function alternateLocales({ locales = [], defaultLocale = '', subPath = '', contentRels = null, all = false } = {}) {
  const list = Array.isArray(locales) ? locales.filter(Boolean) : [];
  if (all) return [...list];
  // By address: a folder's page is `<folder>/home.md` or, as the build command stages it, `<folder>.md`.
  const has = new Set([...(contentRels || [])].map(_folderHome));
  const base = _bareSlashes(String(subPath || '')) || 'home';
  return list.filter((l) => {
    if (l === defaultLocale) return has.has(base);
    const loc = toUrlLocale(l);
    return has.has(base === 'home' ? loc : `${loc}/${base}`);
  });
}

/** "Home", for a page at `pathname`: the home of the locale that page's URL sits under. `/` for a
 *  default-locale page (and for every page of a site that declares no locales), `/<url-locale>/`
 *  under any other declared locale. The header logo, the sidebar logo and the footer mark all read
 *  this; so does the inbox form's success card.
 *
 *  It reads the BUILT PATH, not the page's `lang:` — the prefix a visitor is standing under is the
 *  one fact that cannot disagree with the URL they came from.
 *
 *  `contentRels` (contentRelsOf's set) makes it MEASURED: the locale prefix is used only when that
 *  locale's home CONTENT FILE exists in the set, `/` otherwise. It is a measurement of content
 *  files, not of built pages: a file that exists but is never built into a page (a `home.md` with
 *  no `sitetile-page:`) still counts, exactly as it does for hreflang. Leave `contentRels` out and
 *  the prefix alone decides.
 *
 *  🩸 reef#1891. The success card's "Back to homepage" was a literal `/` one line below a
 *  "Send another" link that carried the locale, so a visitor who had just written in one language
 *  was sent to the other one's home. The logo already had the right answer, inline in the layout
 *  where the card could not reach it — the fix is that there is one of it now, not a second. */
export function localeHomePath({ locales = [], pathname = '/', contentRels = null } = {}) {
  const list = parseLocales(locales);
  const defaultLocale = defaultLocaleOf(list);
  const first = _bareSlashes(String(pathname || '/')).split('/')[0];
  if (!first || first === toUrlLocale(defaultLocale)) return '/';
  if (!list.some((l) => toUrlLocale(l) === first)) return '/';
  // Same measurement as hreflang, `?has=` and the suggestion banner: does this locale have a home?
  if (contentRels != null && !alternateLocales({ locales: list, defaultLocale, contentRels })
    .some((l) => toUrlLocale(l) === first)) return '/';
  return `/${first}/`;
}

/** Addresses that keep the spelling the author wrote in every language: the language chooser, the
 *  storefront and its checkout and result pages, and the platform's own endpoints. */
const UNPREFIXED_ROUTES = new Set(['language', 'shop', 'cart', 'checkout', 'subscribe', 'api', 'cdn-cgi', '__reef']);
const _ATTR_CHARS = { '&#39;': "'", '&quot;': '"', '&lt;': '<', '&gt;': '>', '&amp;': '&' };
const _attrText = (s) => s.replace(/&(?:#39|quot|lt|gt|amp);/g, (m) => _ATTR_CHARS[m]);
const _decodedPath = (p) => { try { return decodeURIComponent(p); } catch { return p; } };

/** The prefix an author's link takes on the page at `pathname`: a function (href → '/zh-tw' or ''),
 *  or null when no link on that page can take one (one declared language, or a page of the default).
 *
 *  A link written `/about` in a translated page left the reader in the default language. It gets the
 *  page's own prefix only when that language HAS the page, by one of two measurements: `pages`, the
 *  rel paths of the content pages the build routes ("about", "zh-tw/about"), or `built(path, loc)`,
 *  the generated blog routes (lib/blog.mjs → localeBuilds). Neither knows it → '' and the link stays
 *  as written: a detour through the other language, never a 404. A file, a redirect or a worker's
 *  route is no page in either, so it stays too; so does an address already under a language.
 *
 *  A link to the page's OWN original (`[Read this in English](/about)` on /zh-tw/about/) stays as
 *  written, however it is spelled: with the prefix it would point at the page it is on. With a
 *  #fragment it is a jump to a place in this page, so it takes the prefix like any other link.
 *
 *  `locale` is the language's url form when the address does not say it: a translated post whose
 *  `permalink:` has no language in front. */
export function localeLinkPrefix({ locales = [], pathname = '/', locale = '', pages = null, built = null } = {}) {
  const urls = parseLocales(locales).map(toUrlLocale);
  const here = _decodedPath(_bareSlashes(String(pathname || '/')));
  const loc = locale || here.split('/')[0];
  if (urls.indexOf(loc) < 1) return null;
  const original = here === loc ? '' : here.startsWith(`${loc}/`) ? here.slice(loc.length + 1) : here;
  const has = pages instanceof Set ? pages : new Set(pages || []);
  return (href) => {
    const dest = String(href || '');
    if (dest[0] !== '/' || dest[1] === '/' || dest[1] === '\\') return '';
    const path = dest.split(/[?#]/, 1)[0];
    const bare = _decodedPath(withoutTrailingSlashes(path.slice(1)));
    const first = bare.split('/')[0];
    if (bare === original && !dest.includes('#')) return '';
    if (UNPREFIXED_ROUTES.has(first) || urls.includes(first.toLowerCase())) return '';
    const there = (bare ? has.has(`${loc}/${bare}`) : has.has(loc) || has.has(`${loc}/home`))
      || (!!built && (built(path, loc) || built(`/${bare}`, loc)));
    return there ? `/${loc}` : '';
  };
}

/** The same rule over a section or post body the renderer has already written: only the `href` of an
 *  `<a>` changes, by the prefix in front of it, and the rest of the address (query, anchor, escapes)
 *  is the author's bytes. Every tag is read whole, attributes included, because an attribute may hold
 *  a bare `<`: a gallery picture's alt text escapes only its quotes, so an alt that says `<script>`
 *  must not start a script here. A real script is stepped over to its end. Never hand this an `embed`: that is
 *  the author's own HTML, passed through as written. */
const _LINK_TAG = /<script\b[\s\S]*?<\/script>|(<a(?:\s+[\w:-]+(?:="[^"]*")?)*?\s+href=")(\/[^"]*)("(?:[^>"]|"[^"]*")*>)|<[a-z](?:[^>"]|"[^"]*")*>/g;
export function withLocaleLinks(html, prefixOf) {
  if (!prefixOf) return html;
  return String(html).replace(_LINK_TAG, (tag, head, href, rest) => (href === undefined ? tag : `${head}${prefixOf(_attrText(href))}${href}${rest}`));
}

/** A content file's own path under content/ ("home.md", "ja-jp/home.md"), from its glob key. Cut at
 *  the FIRST `/content/` only: keys are `<prefix>/content/<rel>.md` (`/content/…`, `../../content/…`),
 *  the prefix is never a content dir, and a `content` directory below the root is just a directory
 *  (#143). '' for a key outside content/. */
export function contentFile(key) {
  const s = String(key);
  const at = s.indexOf('/content/');
  return at < 0 ? '' : s.slice(at + '/content/'.length);
}

/** The rel a content file is published at: a folder's `home.md` is the folder's own address
 *  ("ja-jp/home.md" → "ja-jp"), and the root one is "home". The same rule as packages/build/mkpages.mjs. */
export const contentRel = (key) => _folderHome(contentFile(key).replace(/\.md$/, ''));
const _folderHome = (rel) => rel.replace(/\/home$/, '');

/** content/**\/*.md glob keys → the rel paths alternateLocales() matches against, as the files are
 *  named ("home", "about", "ja-jp/about", "ja-jp/home", "legal/terms"). `_site`/`_theme` are site
 *  DATA, not pages — the router skips them, so this must too, or a config file would vouch for a
 *  locale. */
export function contentRelsOf(contentGlob) {
  const out = new Set();
  for (const path of Object.keys(contentGlob || {})) {
    if (/(^|\/)_(site|theme)\.md$/.test(path)) continue;
    const rel = contentFile(path);
    if (rel) out.add(rel.replace(/\.md$/, ''));
  }
  return out;
}

/** Chrome copy for the blog sidebar + archive widgets — the strings a visitor reads that nobody
 *  authored.
 *
 *  🩸 2026-08-06. These were hardcoded Chinese, inline, in THREE components (BlogIndexView,
 *  PostView, ArchiveView) plus DateArchiveView's heading, and only the search placeholder had an
 *  override key. So a Japanese, Korean or English tenant that turned the sidebar on got 最新文章 /
 *  標籤雲 / 所有貼文 and counts wrapped in full-width parentheses. Same family as the fallbacks that
 *  once served the vendor's blog title to every other site: a multi-tenant renderer treating one language
 *  as the default rather than as a choice.
 *
 *  Defaults are keyed by the site's own `lang`, so zh-TW renders byte-identically to before and the
 *  other locales stop borrowing its voice. Per-site overrides sit on top (see sidebarCopy).
 *
 *  The two archive prefixes live here for the same reason and one more: the CJK defaults end in a
 *  FULL-WIDTH colon, which carries its own visual gap, so nobody ever noticed that a Latin prefix
 *  needs a trailing space — and a trailing space is exactly what a site could not write, because
 *  splitFrontmatter trims every value. See unquote() in lib/blog.mjs.
 *
 *  `count` is a formatter, not a string, because the punctuation is part of the language: CJK wraps
 *  in full-width parentheses with no space, Latin uses a space and half-width ones. A template that
 *  hardcodes either is the same defect one layer down.
 */
const EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];
const LINGO_UI = {
  'en-US': { recent: 'Recent posts', tags: 'Tags', archive: 'All posts', search: 'Search…',
    newer: 'Newer', older: 'Older', keepReading: 'Keep reading',
    tagPrefix: 'Posts tagged ', datePrefix: 'Posted in ',
    authorPrefix: 'Posts by ', categoryPrefix: 'Posts in ', pageSuffix: (n) => ` (page ${n})`,
    noMatches: 'No matching posts', clearFilter: '\u2715 Clear filter', monthShort: (n) => (EN_MONTHS[Number(n) - 1] || String(n)).slice(0, 3),
    shareThisPost: 'Share this post', shareTo: (name) => `Share to ${name}`, ageBack: 'Go back', ageConfirm: 'Yes',
    notFoundTitle: 'Page not found', notFoundBody: "That address doesn't exist on this site.", notFoundHome: 'Go to the homepage',
    inboxSent: "Thanks — your message is on its way.", inboxError: 'Could not send — please try again.',
    announceLabel: 'Announcement', announceClose: 'Close', announceEndsIn: 'Ends in ',
    month: (n) => EN_MONTHS[Number(n) - 1] || String(n), countWrap: [' (', ')'] },
  'zh-TW': { recent: '最新文章', tags: '標籤雲', archive: '所有貼文', search: '搜尋......',
    newer: '較新文章', older: '較舊文章', keepReading: '繼續閱讀',
    tagPrefix: '顯示具有以下標籤的文章：', datePrefix: '發表於：',
    authorPrefix: '作者：', categoryPrefix: '分類：', pageSuffix: (n) => `（第 ${n} 頁）`,
    noMatches: '沒有符合的文章', clearFilter: '\u2715 清除篩選', monthShort: (n) => `${Number(n)}月`,
    shareThisPost: '分享這篇文章', shareTo: (name) => `分享到 ${name}`, ageBack: '返回', ageConfirm: '是',
    notFoundTitle: '找不到頁面', notFoundBody: '這個網站上沒有這個網址。', notFoundHome: '回到首頁',
    inboxSent: '訊息已送出，謝謝。', inboxError: '傳送失敗，請再試一次。',
    announceLabel: '公告', announceClose: '關閉', announceEndsIn: '倒數 ',
    month: (n) => `${Number(n)}月`, countWrap: ['（', '）'] },
  'ja-JP': { recent: '最新の記事', tags: 'タグクラウド', archive: 'すべての記事', search: '検索......',
    newer: '新しい記事', older: '古い記事', keepReading: '続きを読む',
    tagPrefix: 'タグ：', datePrefix: '投稿日：',
    authorPrefix: '投稿者：', categoryPrefix: 'カテゴリー：', pageSuffix: (n) => `（${n}ページ目）`,
    noMatches: '一致する記事はありません', clearFilter: '\u2715 絞り込みを解除', monthShort: (n) => `${Number(n)}月`,
    shareThisPost: 'この記事をシェア', shareTo: (name) => `${name}でシェア`, ageBack: '戻る', ageConfirm: 'はい',
    notFoundTitle: 'ページが見つかりません', notFoundBody: 'このサイトにそのアドレスはありません。', notFoundHome: 'ホームへ',
    inboxSent: '送信しました。ありがとうございます。', inboxError: '送信できませんでした。もう一度お試しください。',
    announceLabel: 'お知らせ', announceClose: '閉じる', announceEndsIn: '残り ',
    month: (n) => `${Number(n)}月`, countWrap: ['（', '）'] },
  'ko-KR': { recent: '최근 글', tags: '태그 클라우드', archive: '모든 글', search: '검색...',
    newer: '최신 글', older: '이전 글', keepReading: '계속 읽기',
    tagPrefix: '태그: ', datePrefix: '게시일: ',
    authorPrefix: '작성자: ', categoryPrefix: '카테고리: ', pageSuffix: (n) => ` (${n}페이지)`,
    noMatches: '일치하는 글이 없습니다', clearFilter: '\u2715 필터 해제', monthShort: (n) => `${Number(n)}월`,
    shareThisPost: '이 글 공유', shareTo: (name) => `${name}에 공유`, ageBack: '돌아가기', ageConfirm: '예',
    notFoundTitle: '페이지를 찾을 수 없습니다', notFoundBody: '이 사이트에 해당 주소가 없습니다.', notFoundHome: '홈으로',
    inboxSent: '메시지가 전송되었습니다. 감사합니다.', inboxError: '전송하지 못했습니다. 다시 시도해 주세요.',
    announceLabel: '공지', announceClose: '닫기', announceEndsIn: '남은 시간 ',
    month: (n) => `${Number(n)}월`, countWrap: [' (', ')'] },
};
import { DEFAULT_LANG, inboxFormCopy } from './inbox-form-copy.js';
export { DEFAULT_LANG, inboxFormCopy };


/**
 * The UI copy a site gets when it declares no language — deliberately NOT DEFAULT_LANG.
 *
 * 🩸 2026-08-08. Sweeping nine `|| 'en-US'` literals into one constant, I took this one with them
 * and chrome-copy.test.mjs went red on a line that says exactly why: "no lang → the neutral
 * default, never Chinese". A site that declared nothing must not silently be handed Chinese date
 * badges and sidebar labels; that was decided, tested, and I read it as drift.
 *
 * These answer different questions. `<html lang>` says what language this DOCUMENT is, and must be
 * ONE answer per site or a screen reader changes voice mid-visit. This says which strings to use
 * when nobody has told us — and English is the neutral one. Same literal before, two names now, so
 * the next sweep can tell a decision from a leftover.
 */
export const NEUTRAL_UI_LANG = 'en-US';

/** Month names from Intl for a language beyond the editions (reef#4389) — standalone forms, the way
 *  a month is written on its own ("März", "março"), in UTC so the build's zone cannot move a month. */
const _intlMonth = (tag, width) => (n) => {
  const m = Number(n);
  if (!(m >= 1 && m <= 12)) return String(n);
  return new Intl.DateTimeFormat(tag, { month: width, timeZone: 'UTC' }).format(Date.UTC(2000, m - 1, 1));
};
export function uiCopy(locale) {
  const f = _canon(locale);
  const beyond = f ? null : _intlTag(locale);
  // Beyond the editions only the months are Intl's: every other word here is a fixed sentence that
  // has not been written in that language, and stays the English row's until it is (reef#4389).
  const row = (f && LINGO_UI[f]) || (beyond
    ? { ...LINGO_UI['en-US'], month: _intlMonth(beyond, 'long'), monthShort: _intlMonth(beyond, 'short') }
    : LINGO_UI['en-US']);
  // `count` is DERIVED from countWrap rather than written out per row, because the client-side
  // archive island is handed the PAIR (it cannot receive a function). Two hand-written formatters
  // would be the same string in two places with nothing checking they agree — the defect this whole
  // table exists to end.
  const [open, close] = row.countWrap;
  return { ...row, count: (label, n) => `${label}${open}${n}${close}` };
}


/** The three strings of the 404 page. uiCopy gives a Simplified Chinese edition the zh-TW row (R7 pins
 *  that for the rest of the chrome), but a visitor who mistyped an address must not be told so in
 *  Traditional characters; every other tag reads exactly what uiCopy(locale) returns. */
const NOT_FOUND_SIMPLIFIED = { notFoundTitle: '找不到页面', notFoundBody: '这个网站上没有这个网址。', notFoundHome: '回到首页' };
export function notFoundCopy(locale) {
  const { notFoundTitle, notFoundBody, notFoundHome } = _isSimplified(locale) ? NOT_FOUND_SIMPLIFIED : uiCopy(locale);
  return { notFoundTitle, notFoundBody, notFoundHome };
}


/** The date-archive heading ("July 2026" / "2026 年 7 月"), same reasoning as uiCopy: the ORDER of
 *  year and month is a language fact, not a format string somebody can share between locales. */
export function dateHeading(locale, year, month) {
  const f = _canon(locale);
  const y = String(year);
  // Beyond the editions (reef#4389): Intl's own order and calendar — the same year fmtDate prints on
  // that page, which also asks Intl (Thai counts the Buddhist era there, and so does this).
  const beyond = f ? null : _intlTag(locale);
  const yn = Number(year), mn = month ? Number(month) : 1;
  if (beyond && Number.isInteger(yn) && mn >= 1 && mn <= 12) {
    return new Intl.DateTimeFormat(beyond, { year: 'numeric', ...(month ? { month: 'long' } : {}), timeZone: 'UTC' })
      .format(Date.UTC(yn, mn - 1, 1));
  }
  if (!month) return f === 'en-US' || !f ? y : `${y} 年`;
  const n = Number(month);
  if (f === 'zh-TW') return `${y} 年 ${n} 月`;
  if (f === 'ja-JP') return `${y}年${n}月`;
  if (f === 'ko-KR') return `${y}년 ${n}월`;
  return `${EN_MONTHS[n - 1] || n} ${y}`;
}
