// The files a members-only post shows join that post in the members-only list, decided AFTER the
// build, over the files it wrote.
//
// A post marked `visibility: private` is listed in reef-verdict.json (src/pages/reef-verdict.json.js)
// and the site worker serves it only after the membership verdict. Its pictures and attachments are
// ordinary files the site's own media copied into public/, served to anyone holding the address.
// This pass adds to the same list every such file that a members-only page shows or links and that
// nothing public in the same build names. There is no second marker: the post's own
// `visibility: private` is the only one, and a file is members-only because of where it is named.
//
// OFF unless the build is asked: it runs only when REEF_MEMBERS_FILES is exactly `1`. Any other
// value, or none, leaves the output byte for byte what it is without this pass, and a narrowed
// render (REEF_ONLY_POSTS) is not refused. A platform that serves the list through a members gate
// sets the input on every build once that gate also answers a file correctly.
//
// It reads the output, like noindex-pass.mjs, never a model of it:
//   • the list itself — nothing to do when it lists no path;
//   • the candidates: each file of the output that came from public/ (the renderer's own and the
//     site's media), except what is never a member's file — /_astro/, /_reef/, /og/ and
//     /.well-known/ (the worker gates none of them: a split build refuses a gated path there), pages,
//     scripts, styles, source maps, fonts, web manifests, the platform files (_headers, _redirects,
//     _routes.json, robots.txt, sitemaps, the feed, llms*.txt, ads.txt) and the root icons. A file
//     held in a separate file store is in public/ as a pointer (../stored-file.mjs) and is a
//     candidate under the name it is served by, chosen by the same rules as a file;
//   • the members-only side: the HTML of each listed page, parsed (parse5), read for `src`,
//     `srcset`, `poster`, `href`, `data`, the `content` of an image or video <meta>, and `url()` in a
//     `style` attribute or a <style> element. A relative, root-absolute or own-origin absolute
//     address counts, resolved against the page's address with and without its trailing slash;
//   • the public side, DELIBERATELY WIDE (missing one here takes a picture off a public page): every
//     other text file of the output, every file of the site's own content/ (pages, settings, product
//     copy), the target on the site itself of any `_redirects` rule (a 200 rewrite or a 3xx redirect:
//     a public page showing the old address shows this file), and a plain `exclude` entry of the
//     site's own `_routes.json` that is the file, `/` or a whole-segment parent of it (Pages serves
//     those without the worker, and the build refuses a gated site whose exclude names a gated path).
//     The target on the Site of a rule in the site's query-string redirect table also counts, when
//     the build is given that table (REEF_QUERY_REDIRECTS, the file the Worker emitter compiles).
//     A mention counts in any spelling, on any host: each text is also read with the platform's
//     decodings (HTML character references from the HTML Standard's whole table, JavaScript string
//     escapes, CSS escapes, percent-decoding, TAB, LF and CR removed) applied in every order until it
//     stops changing, at most three rounds and SCAN_TEXTS_CAP texts per file (a file that reaches
//     the cap is named in the build log). Outside a parsed reference, any occurrence of a file's
//     name keeps every file of that name public, whatever folder is written before it. A reference
//     with a base (in an HTML page, a CSS file or markdown) also counts as the URL parser resolves it
//     against every address the file is served at, with and without a trailing slash, and the page's
//     <base>. A `_redirects` target with a
//     placeholder or splat keeps every file under its literal prefix. `_headers` is not a public
//     place; neither are the list, reef-posts.json or the members-only pages.
//
// The files are keyed the way the worker keys a request (square-shop verdictPathKey): the file's
// own name, decoded, case kept, in Unicode NFC. A file whose name the worker's list reads as
// another address (`#` and `?` are read as part of a page route's spelling) stays public and is
// reported with that reason.
//
// Result: `paths` is the post paths as they were, in their order, then the members-only file paths,
// sorted. `files: { gated, public: [{ path, because }] }` is for the build log; readers of the list
// read `paths` only.
//
// Cost: each text file is read once, decoded into at most SCAN_TEXTS_CAP spellings, and each
// spelling scanned once for the names of every file still in question at the same time (one
// automaton over those names), never once per file.
//
// WHY a post-build hook: production runs a plain `npx astro build` and nothing after it.
// WHY last in astro.config.mjs: every other pass has written its files by then.
import { writeFileAtomicSync } from '../write-file-atomic.mjs';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { servedNameOf, storedFilesOf, STORED_SUFFIX } from '../stored-file.mjs';
import { NAMED_REFS, LEGACY_NAMES } from './named-refs.generated.mjs';
// parse5 on first use, as noindex-pass.mjs does: importing this file needs no node_modules.
let parse5;
const parseHtml = (html) => (parse5 ||= createRequire(import.meta.url)('parse5')).parse(html);

export const ACTIVATION = 'REEF_MEMBERS_FILES';
export const VERDICT_FILE = 'reef-verdict.json';
/** Says that this pass reads stored-file pointers. A builder looks for this literal in the source of
 *  this file before it builds a site that holds pointers: a renderer without it would leave a
 *  members-only stored file out of the list. Do not rename it. */
export const STORED_POINTERS_MARKER = 'members-files-stored-pointers';
/** The input naming the site's query-string redirect table: the same file the Worker emitter is
 *  given as --query-redirects. The table never reaches the build's content/ or output. */
export const QUERY_REDIRECTS_INPUT = 'REEF_QUERY_REDIRECTS';
const QUERY_REDIRECTS_PLACE = '_query-redirects.md';

const NEVER_UNDER = ['_astro/', '_reef/', 'og/', '.well-known/'];
const NEVER_EXT = /\.(?:html?|xhtml|m?js|cjs|css|map|woff2?|ttf|otf|eot|webmanifest)$/i;
const NEVER_NAME = /^(?:_headers|_redirects|_routes\.json|robots\.txt|sitemap[^/]*\.xml|rss\.xml|llms[^/]*\.txt|ads\.txt)$/i;
const ROOT_ICON = /^(?:favicon[^/]*|apple-touch-icon[^/]*|android-chrome-[^/]*|mstile-[^/]*|safari-pinned-tab\.svg|manifest\.json)$/i;
/** The output files read as public places (text). `.shtml` and `.xht` are pages too: the static
 *  asset upload answers them as text/html and application/xhtml+xml. */
export const TEXT_EXT = /\.(?:html?|shtml|xht|xhtml|css|m?js|cjs|json|jsonld|map|xml|xsl|svg|txt|webmanifest|md|markdown|rss|atom)$/i;
/** Output files that are never a public place, or are read by their own rule. */
const NOT_A_PLACE = new Set([VERDICT_FILE, 'reef-posts.json', '_headers', '_redirects', '_routes.json']);

/** Every file under `dir`, as `/`-separated paths relative to it, sorted. */
function filesUnder(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  (function walk(d, prefix) {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      let st;
      try { st = statSync(p); } catch { continue; }
      if (st.isDirectory()) walk(p, prefix + name + '/');
      else if (st.isFile()) out.push(prefix + name);
    }
  })(dir, '');
  return out.sort();
}

/** A request path → the name of the file the asset server looks up: decoded once (the literal path
 *  when that fails), empty and `.` segments dropped, `..` resolved, in NFC. The worker's
 *  verdictPathKey, without its directory-index folding (a file is never an index page here). */
export function fileKey(pathname) {
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch { decoded = pathname; }
  const segs = [];
  for (const s of decoded.split('/')) {
    if (s === '' || s === '.') continue;
    if (s === '..') { segs.pop(); continue; }
    segs.push(s);
  }
  return ('/' + segs.join('/')).normalize();
}

/** The key the worker's baked rule ends up with for a list entry: square-shop normalizeGatedPath
 *  (NFC, `#` → %23, `?` → %3F, every `%` literal, space and controls escaped), the URL parser, then
 *  the rule key (decoded). An entry is only a members-only FILE when this is the file's own key. */
export function gateKeyOf(entry) {
  const named = entry.normalize().replace(/#/g, '%23').replace(/\?/g, '%3F');
  const literal = named.replace(/%/g, '%25')
    .replace(/[\x00-\x20\x7F]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'));
  let p;
  try { p = new URL(literal, 'http://site.invalid').pathname; } catch { return null; }
  if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
  if (p.endsWith('/index.html')) p = p.slice(0, -'/index.html'.length) || '/';
  return fileKey(p);
}

/** Is `rel` (relative to the output) a file a member's post can be gated for? */
export function isCandidate(rel) {
  if (NEVER_UNDER.some((d) => rel.startsWith(d))) return false;
  const name = rel.slice(rel.lastIndexOf('/') + 1);
  if (NEVER_EXT.test(name) || NEVER_NAME.test(name)) return false;
  return !(rel === name && ROOT_ICON.test(name));
}

/** The output file of a listed page path, or null: the name Astro writes for it (NFC, `#` → %23,
 *  `?` → %3F), as a file or as its directory's index.html. */
function pageFileOf(dir, path) {
  const rel = String(path).normalize().replace(/#/g, '%23').replace(/\?/g, '%3F').split('/').filter(Boolean).join('/');
  const isFile = (r) => { try { return statSync(join(dir, r)).isFile(); } catch { return false; } };
  if (rel && isFile(rel)) return rel;
  const index = (rel ? rel + '/' : '') + 'index.html';
  return isFile(index) ? index : null;
}

// ── the members-only side ────────────────────────────────────────────────────────────────────────

const MEDIA_META = /image|video/i;
const attrOf = (el, name) => el.attrs.find((a) => a.name === name)?.value;

/** The URLs of a `srcset`: each candidate's URL, descriptors skipped (HTML's own split). */
export function srcsetUrls(value) {
  const s = String(value);
  const out = [];
  let i = 0;
  while (i < s.length) {
    while (i < s.length && /[\s,]/.test(s[i])) i++;
    let j = i;
    while (j < s.length && !/\s/.test(s[j])) j++;
    let url = s.slice(i, j);
    i = j;
    if (url.endsWith(',')) url = url.replace(/,+$/, '');
    else {
      let depth = 0;
      for (; i < s.length; i++) {
        const c = s[i];
        if (c === '(') depth++;
        else if (c === ')') depth = Math.max(0, depth - 1);
        else if (c === ',' && !depth) { i++; break; }
      }
    }
    if (url) out.push(url);
  }
  return out;
}

// A hex escape beyond U+10FFFF (or zero) is U+FFFD, as CSS reads it; it never throws.
const CSS_ESCAPE = /\\(?:([0-9a-fA-F]{1,6})[\t\n\f\r ]?|(.))/gs;
const cssUnescape = (s) => s.replace(CSS_ESCAPE, (_, hex, ch) => {
  if (!hex) return ch;
  const cp = parseInt(hex, 16);
  return String.fromCodePoint(cp && cp <= 0x10ffff ? cp : 0xfffd);
});
const CSS_URL = /url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|((?:[^)\s\\]|\\.)*))\s*\)/gis;
// The unquoted form also takes a hex escape with the one space that ends it (`url(a\2e jpg)`).
const CSS_URL_HEX = /url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|((?:[^)\s\\]|\\[0-9a-fA-F]{1,6}[\t\n\f\r ]?|\\.)*))\s*\)/gis;
/** The addresses of every `url()` in a piece of CSS. `hexSpace: false` is the members side's
 *  reading, which does not take a hex escape's ending space in an unquoted `url()`: reading more
 *  there could only gate more files. */
export function cssUrls(css, { hexSpace = true } = {}) {
  const out = [];
  for (const m of String(css).matchAll(hexSpace ? CSS_URL_HEX : CSS_URL)) {
    out.push(cssUnescape(m[1] ?? m[2] ?? m[3] ?? ''));
  }
  return out;
}

const HTML_NS = 'http://www.w3.org/1999/xhtml';
/** Every address a page's HTML shows or links, as written. A <template>'s contents included.
 *  `found.base`, when given, is set to the href of the page's base as a browser picks it: the first
 *  HTML <base> with an href, outside any <template> and outside <svg> or other foreign markup.
 *  `hexSpace` as in cssUrls. */
export function addressesOf(html, found = {}, { hexSpace = true } = {}) {
  const out = [];
  (function walk(node, inDocument) {
    for (const c of node.childNodes || []) {
      if (c.attrs) {
        if (inDocument && c.tagName === 'base' && c.namespaceURI === HTML_NS && found.base === undefined && attrOf(c, 'href') !== undefined) found.base = attrOf(c, 'href');
        for (const a of c.attrs) {
          if (a.name === 'src' || a.name === 'poster' || a.name === 'href' || a.name === 'data') out.push(a.value);
          else if (a.name === 'srcset') out.push(...srcsetUrls(a.value));
          else if (a.name === 'style') out.push(...cssUrls(a.value, { hexSpace }));
        }
        if (c.tagName === 'meta' && MEDIA_META.test(['name', 'property', 'itemprop'].map((k) => attrOf(c, k) || '').join(' '))) {
          const content = attrOf(c, 'content');
          if (content) out.push(content);
        }
        if (c.tagName === 'style') for (const t of c.childNodes || []) if (t.nodeName === '#text') out.push(...cssUrls(t.value, { hexSpace }));
      }
      walk(c, inDocument);
      if (c.content) walk(c.content, false);
    }
  })(parseHtml(html), true);
  return out;
}

/** The file keys a listed page names, on this site's own origin. */
function membersKeys(dir, rel, origin) {
  const segs = rel.split('/');
  const enc = (parts) => parts.map(encodeURIComponent).join('/');
  const bases = rel.endsWith('index.html')
    ? [`/${enc(segs.slice(0, -1))}${segs.length > 1 ? '/' : ''}`, ...(segs.length > 1 ? [`/${enc(segs.slice(0, -1))}`] : [])]
    : [`/${enc(segs)}`];
  const keys = new Set();
  for (const raw of addressesOf(readFileSync(join(dir, rel), 'utf8'), {}, { hexSpace: false })) {
    const ref = raw.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '');
    if (!ref) continue;
    for (const base of bases) {
      let u;
      try { u = new URL(ref, new URL(base, origin)); } catch { continue; }
      if ((u.protocol === 'http:' || u.protocol === 'https:') && u.host === origin.host) keys.add(fileKey(u.pathname));
    }
  }
  return keys;
}

// ── the public side ──────────────────────────────────────────────────────────────────────────────

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", sol: '/', percnt: '%', num: '#', quest: '?', period: '.', lpar: '(', rpar: ')', nbsp: ' ', colon: ':', equals: '=', bsol: '\\' };
/** HTML character references and JSON / JS string escapes, decoded, in NFC. */
function unescaped(text) {
  let t = text;
  if (t.includes('&')) {
    t = t.replace(/&(?:#[xX]([0-9a-fA-F]+)|#([0-9]+)|([A-Za-z]+));?/g, (m, hex, dec, name) => {
      const cp = hex ? parseInt(hex, 16) : dec ? parseInt(dec, 10) : null;
      if (cp !== null) return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
      return NAMED_ENTITIES[name] ?? NAMED_ENTITIES[name.toLowerCase()] ?? m;
    });
  }
  if (t.includes('\\')) {
    t = t.replace(/\\u\{([0-9a-fA-F]+)\}|\\u([0-9a-fA-F]{4})|\\x([0-9a-fA-F]{2})|\\([/\\'"])/g, (m, braced, u, x, ch) => {
      if (ch) return ch;
      const cp = parseInt(braced || u || x, 16);
      return cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
    });
  }
  return t.normalize();
}
/** Every run of percent escapes that decodes, decoded. */
const percentDecoded = (t) => t.replace(/(?:%[0-9A-Fa-f]{2})+/g, (m) => { try { return decodeURIComponent(m); } catch { return m; } }).normalize();
/** CSS escapes decoded, and every TAB, LF and CR removed (the URL parser drops them from inside an
 *  address), a JS `\t`, `\n` or `\r` escape included. */
const unbroken = (t) => cssUnescape(t.replace(/\\[tnr]/g, '')).replace(/[\t\n\r]/g, '').normalize();

// The platform's decodings, each one layer, for the closure below.
/** Numeric references 128-159 are the windows-1252 characters (HTML tokenizer, "numeric character
 *  reference end state"); the five undefined slots stay the control character. */
const C1_REFS = { 128: 8364, 130: 8218, 131: 402, 132: 8222, 133: 8230, 134: 8224, 135: 8225, 136: 710, 137: 8240, 138: 352, 139: 8249, 140: 338, 142: 381, 145: 8216, 146: 8217, 147: 8220, 148: 8221, 149: 8226, 150: 8211, 151: 8212, 152: 732, 153: 8482, 154: 353, 155: 8250, 156: 339, 158: 382, 159: 376 };
const LEGACY_MAX = Math.max(0, ...[...LEGACY_NAMES].map((n) => n.length));
/** HTML character references, one layer: every name of the whole table with its `;`, the longest
 *  legacy name without it (read wide: also where an attribute would leave it, the text as written
 *  is scanned too), numeric references with or without `;`. */
function htmlRefs(t) {
  if (!t.includes('&')) return t;
  return t.replace(/&(?:#[xX]([0-9a-fA-F]+);?|#([0-9]+);?|([A-Za-z][A-Za-z0-9]*)(;?))/g, (m, hex, dec, name, semi) => {
    if (name === undefined) {
      const cp = parseInt(hex ?? dec, hex !== undefined ? 16 : 10);
      if (!(cp > 0 && cp <= 0x10ffff) || (cp >= 0xd800 && cp <= 0xdfff)) return '\uFFFD';
      return String.fromCodePoint(Object.hasOwn(C1_REFS, cp) ? C1_REFS[cp] : cp);
    }
    if (semi && Object.hasOwn(NAMED_REFS, name)) return NAMED_REFS[name];
    for (let k = Math.min(name.length, LEGACY_MAX); k >= 2; k--) {
      const pre = name.slice(0, k);
      if (LEGACY_NAMES.has(pre)) return NAMED_REFS[pre] + name.slice(k) + semi;
    }
    return m;
  });
}
const JS_SINGLE = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' };
/** JavaScript string escapes as the language reads them: `\u{…}`, `\uXXXX`, `\xXX`, legacy octal,
 *  a line continuation, the single-character escapes, and an identity escape (`\e` is `e`). */
function jsEscapes(t) {
  if (!t.includes('\\')) return t;
  return t.replace(/\\(?:u\{([0-9a-fA-F]+)\}|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|([0-3][0-7]{0,2}|[4-7][0-7]?)|(\r\n|[\n\r\u2028\u2029])|([^]))/g,
    (m, braced, u, x, oct, line, ch) => {
      if (line !== undefined) return '';
      if (oct !== undefined) return String.fromCharCode(parseInt(oct, 8));
      if (ch !== undefined) return JS_SINGLE[ch] ?? ch;
      if (braced !== undefined) { const cp = parseInt(braced, 16); return cp <= 0x10ffff ? String.fromCodePoint(cp) : m; }
      return String.fromCharCode(parseInt(u ?? x, 16));
    });
}
/** Percent escapes: a run that is UTF-8 decoded whole; any other run has its ASCII escapes decoded. */
const percentEach = (t) => (!t.includes('%') ? t : t.replace(/(?:%[0-9A-Fa-f]{2})+/g, (m) => {
  try { return decodeURIComponent(m); } catch { return m.replace(/%[0-7][0-9A-Fa-f]/g, (e) => String.fromCharCode(parseInt(e.slice(1), 16))); }
}));
const DECODINGS = [htmlRefs, jsEscapes, cssUnescape, percentEach, (t) => t.replace(/[\t\n\r]/g, '')];
/** The most spellings of one file the scan reads. Three rounds of five decodings can make at most
 *  155 from one text; a page holding every kind of escape makes about 25. */
export const SCAN_TEXTS_CAP = 64;
/** The most text one file's spellings may hold, in UTF-16 code units (JavaScript string length:
 *  the byte count of an ASCII text, half the bytes of a text held two bytes per character). */
export const SCAN_BYTES_BUDGET = 64 * 2 ** 20;
/** The most decoding work the whole build may do, summed over every public file: each text the five
 *  decodings are applied to costs `decodingCost`. Measured on this pass, a text dense with escapes or
 *  line breaks takes up to about 30 times longer per character to decode and scan than one without,
 *  so a character a decoding acts on (`&`, `\`, `%`, TAB, LF, CR) costs SCAN_ESCAPE_WEIGHT more. */
export const SCAN_BUILD_BUDGET = 256 * 2 ** 20;
export const SCAN_ESCAPE_WEIGHT = 32;
/** What applying the five decodings to `t` costs against SCAN_BUILD_BUDGET: its length, plus
 *  SCAN_ESCAPE_WEIGHT for each `&`, `\`, `%`, TAB, LF and CR in it. */
export function decodingCost(t) {
  let escapes = 0;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c === 38 || c === 92 || c === 37 || c === 9 || c === 10 || c === 13) escapes++;   // & \ % TAB LF CR
  }
  return t.length + SCAN_ESCAPE_WEIGHT * escapes;
}

/** The four plain spellings of a text, the reading the scan has always made: as written, HTML-
 *  unescaped, then percent-decoded, then CSS-unescaped with breaks removed. Always made and scanned. */
export function plainSpellings(raw) {
  const t1 = unescaped(raw);
  const t2 = percentDecoded(t1);
  return new Set([raw, t1, t2, unbroken(t2)]);
}

/** Every spelling of a public text the scan reads: the four plain spellings, then each decoding
 *  applied to each text so far, every order, until nothing changes, at most three rounds.
 *
 *  The bounds, as rules (a platform's pre-publish check mirrors them). `held` is the sum of the
 *  lengths of the distinct texts made, the four plain spellings included; `build.spent` carries
 *  across the files of one build. The four plain spellings are always made, whatever their length.
 *  Then, for each text `t` whose turn it is to be decoded (the text as written first, then each
 *  round's new texts in the order they were made):
 *    1. if held + t.length > SCAN_BYTES_BUDGET, stop: `bounded` is true;
 *    2. else if build.spent + decodingCost(t) > SCAN_BUILD_BUDGET, stop: `buildSpent` is true;
 *    3. else build.spent += decodingCost(t), and each of the five decodings is applied to `t`; a
 *       result not made before is a new text, unless SCAN_TEXTS_CAP texts are already made or
 *       held + its length > SCAN_BYTES_BUDGET, which stops it with `bounded` true.
 *  `bounded` is the per-file bound, `buildSpent` the build's; when neither stops it, both are false.
 *  Whatever stops it, every text made so far is returned and scanned. */
export function spellings(raw, build = { spent: 0 }) {
  const texts = plainSpellings(raw);
  let held = 0;
  for (const t of texts) held += t.length;
  const stop = (bounded) => ({ texts, bounded, buildSpent: !bounded });
  const decoded = new Set([raw]);   // the texts the decodings have been or will be applied to
  let frontier = [raw];
  for (let round = 0; round < 3 && frontier.length; round++) {
    const next = [];
    for (const t of frontier) {
      if (held + t.length > SCAN_BYTES_BUDGET) return stop(true);
      const cost = decodingCost(t);
      if (build.spent + cost > SCAN_BUILD_BUDGET) return stop(false);
      build.spent += cost;
      for (const decode of DECODINGS) {
        const u = decode(t).normalize();
        if (decoded.has(u)) continue;
        if (!texts.has(u)) {
          if (texts.size >= SCAN_TEXTS_CAP || held + u.length > SCAN_BYTES_BUDGET) return stop(true);
          texts.add(u);
          held += u.length;
        }
        decoded.add(u);
        next.push(u);
      }
    }
    frontier = next;
  }
  return { texts, bounded: false, buildSpent: false };
}

/** A multi-word matcher (Aho–Corasick over UTF-16 code units): every occurrence of every word in
 *  one pass over a text. */
function matcher(words) {
  const next = [new Map()];
  const fail = [0];
  const out = [[]];
  words.forEach((w, id) => {
    let s = 0;
    for (let i = 0; i < w.length; i++) {
      let t = next[s].get(w[i]);
      if (t === undefined) { t = next.length; next.push(new Map()); fail.push(0); out.push([]); next[s].set(w[i], t); }
      s = t;
    }
    out[s].push(id);
  });
  const queue = [...next[0].values()];
  for (let q = 0; q < queue.length; q++) {
    const s = queue[q];
    for (const [c, t] of next[s]) {
      let f = fail[s];
      while (f && !next[f].has(c)) f = fail[f];
      const g = next[f].get(c);
      fail[t] = g !== undefined && g !== t ? g : 0;
      out[t] = out[t].concat(out[fail[t]]);
      queue.push(t);
    }
  }
  return (text, onHit) => {
    let s = 0;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      while (s && !next[s].has(c)) s = fail[s];
      s = next[s].get(c) ?? 0;
      if (out[s].length) for (const id of out[s]) onHit(id, i + 1 - words[id].length);
    }
  };
}

const NAME_CHAR = /[\p{L}\p{N}\p{M}._~%-]/u;

/** Public files whose references have a base: pages (HTML, markdown) and CSS. */
const MARKUP = /\.(?:x?html?|md|markdown)$/i;
const MARKDOWN = /\.(?:md|markdown)$/i;
const CSS = /\.css$/i;

/** The addresses a reference in a public file resolves against. A page (HTML or a markdown twin):
 *  its address with and without the trailing slash, and with its extension when it has one, since
 *  the server answers more than one of them. A content/ page (`home`) is the renderer's page of it:
 *  `a/b.md` is /a/b/, `home.md` its folder's. Any other file: its own address. */
function servedBases(rel, { home = false } = {}) {
  const segs = rel.split('/');
  const enc = (parts) => parts.map(encodeURIComponent).join('/');
  if (!MARKUP.test(rel)) return ['/' + enc(segs)];
  const last = segs[segs.length - 1].replace(MARKUP, '');
  const folder = last === 'index' || (home && last === 'home') ? segs.slice(0, -1) : [...segs.slice(0, -1), last];
  const at = enc(folder);
  const bases = at ? [`/${at}/`, `/${at}`] : ['/'];
  if (folder.length === segs.length) bases.push('/' + enc(segs));
  return bases;
}

/** The references a markdown text links or shows: inline links and images, reference definitions,
 *  autolinks, and the addresses of any HTML in it; each also without markdown's backslash escapes. */
function markdownRefs(text) {
  const out = [];
  for (const m of text.matchAll(/\]\(\s*(<[^>\n]*>|[^\s)]+)/g)) out.push(m[1]);
  for (const m of text.matchAll(/^ {0,3}\[[^\]\n]+\]:\s*(<[^>\n]*>|\S+)/gm)) out.push(m[1]);
  for (const m of text.matchAll(/<([a-z][a-z0-9+.-]*:[^\s<>]*)>/gi)) out.push(m[1]);
  const refs = out.map((r) => r.replace(/^<|>$/g, ''));
  refs.push(...addressesOf(text));
  return [...refs, ...refs.map((r) => r.replace(/\\([!-/:-@[-`{-~])/g, '$1'))];
}

/** The file keys a public file names by an address a browser resolves: every reference with a base
 *  (an HTML page's src, srcset, href, poster, data, media <meta> and url(); a CSS file's url(); a
 *  markdown link or image), resolved with the URL parser against every address the file is served
 *  at and the page's <base>, then keyed as a request (decoded, empty and dot segments dropped).
 *  Counted by path on any host. A file with no base (scripts, JSON, other text) yields none. */
function resolvedKeys(rel, raw, { home = false } = {}) {
  let refs;
  const found = {};
  if (/\.x?html?$/i.test(rel)) refs = addressesOf(raw, found);
  else if (CSS.test(rel)) refs = cssUrls(raw);
  else if (MARKDOWN.test(rel)) refs = markdownRefs(unescaped(raw));
  else return [];
  const bases = [];
  for (const b of servedBases(rel, { home })) {
    const u = new URL(b, 'https://site.invalid');
    bases.push(u);
    if (found.base !== undefined) { try { bases.push(new URL(found.base.trim(), u)); } catch { /* the page's own address only */ } }
  }
  const keys = new Set();
  for (const raw0 of refs) {
    const ref = String(raw0).replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '');
    if (!ref) continue;
    for (const base of bases) {
      let u;
      try { u = new URL(ref, base); } catch { continue; }
      if (u.protocol === 'http:' || u.protocol === 'https:') keys.add(fileKey(u.pathname));
    }
  }
  return keys;
}

const REDIRECT_STATUSES = new Set([200, 301, 302, 303, 307, 308]);

/** Each rule of `_redirects` as Cloudflare reads it, by its target on the Site itself: `[stored
 *  path, status]`. A target on another host is skipped. */
function* redirectRules(text, origin) {
  for (const line of String(text).split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const tokens = t.replace(/\s+#.*$/, '').split(/\s+/);
    if (tokens.length < 2 || tokens.length > 3) continue;
    const [, to, statusToken = '302'] = tokens;
    const status = Number(statusToken);
    if (!REDIRECT_STATUSES.has(status)) continue;
    let stored;
    if (to.startsWith('/')) {
      try { stored = new URL(`//${to}`, 'relative://').pathname; } catch { continue; }
    } else {
      let u;
      try { u = new URL(to); } catch { continue; }
      if (!origin || (u.protocol !== 'http:' && u.protocol !== 'https:') || u.host !== origin.host) continue;
      stored = u.pathname;
    }
    yield [stored, status];
  }
}

/** `_redirects` as Cloudflare reads it (the platform's rewrite gate reads it the same way): the
 *  file keys a rule sends a public address to, whatever its status (a 200 rewrite serves the file;
 *  a 301, 302, 303, 307 or 308 redirect, or a rule with no status, which is a 302, sends the browser
 *  to it), each with the rule's status. Only a target on the Site itself counts: a path, or a full
 *  address on `origin`, by its path. Keys as the rule stores the target and as a request resolves it. */
export function redirectTargets(text, origin) {
  const keys = new Map();
  for (const [stored, status] of redirectRules(text, origin)) {
    keys.set(fileKey(stored), status);
    try { keys.set(fileKey(new URL(stored, 'https://site.invalid/').pathname), status); } catch { /* the stored key only */ }
  }
  return keys;
}

const PLACEHOLDER = /:[A-Za-z_]|\*/;
/** The rules of `_redirects` whose target holds a placeholder or a splat (`/media/:splat`,
 *  `/o/:name`): a public address can reach any file under the target's literal prefix, cut at the
 *  last `/` before the first placeholder. `[{ prefix, key, status }]`, `key` the prefix as a file
 *  key (`/` for the root prefix, which covers every file). */
export function redirectPrefixes(text, origin) {
  const out = [];
  for (const [stored, status] of redirectRules(text, origin)) {
    const at = stored.search(PLACEHOLDER);
    if (at < 0) continue;
    const prefix = stored.slice(0, stored.lastIndexOf('/', at) + 1) || '/';
    out.push({ prefix, key: fileKey(prefix), status });
  }
  return out;
}

/** The site's own `_routes.json`: its `exclude` entries without a `*`, keyed and case-folded as the
 *  platform's routes gate reads them, each with its `.html`/`.htm` stem. [] when it does not parse. */
export function routeExcludes(text) {
  let routes;
  try { routes = JSON.parse(text); } catch { return []; }
  const exclude = routes && Array.isArray(routes.exclude) ? routes.exclude : [];
  return exclude.filter((r) => typeof r === 'string' && r.startsWith('/') && !r.includes('*')).map((r) => {
    const key = fileKey(r).toLowerCase();
    return { rule: r, keys: [key, key.replace(/\.html?$/, '')] };
  });
}
/** Does an exclude entry send this file past the worker, or make the routes gate refuse it? */
function excludeCovers(ex, fileKeyLower) {
  return ex.keys.some((k) => k === '/' || k === fileKeyLower || fileKeyLower.startsWith(k + '/') || k.startsWith(fileKeyLower + '/'));
}

/**
 * The whole pass over an output dir. Returns null when it has nothing to do (no list, or a list with
 * no path), else what it wrote: `{ paths, files: { gated, public } }`.
 *
 * @param {string} dir  the build's output directory
 * @param {object} o
 * @param {string} [o.publicDir]   the renderer's public/ (the site's media overlaid on it)
 * @param {string} [o.contentDir]  the renderer's content/ (the site's pages, settings, product copy)
 * @param {string} [o.site]        the site's own origin (Astro `site`)
 * @param {string} [o.onlyPosts]   REEF_ONLY_POSTS: a narrowed render is refused
 * @param {string} [o.queryRedirects]  the path of the site's query-string redirect table (the file
 *                                 the Worker emitter reads as --query-redirects); every target on
 *                                 the Site itself is a public place
 */
export function applyMembersFiles(dir, { publicDir, contentDir, site = 'https://example.com', onlyPosts, queryRedirects } = {}) {
  const listFile = join(dir, VERDICT_FILE);
  if (!existsSync(listFile)) return null;
  let list;
  try { list = JSON.parse(readFileSync(listFile, 'utf8')); } catch { return null; }
  const postPaths = list && Array.isArray(list.paths) ? list.paths : [];
  if (!postPaths.length) return null;
  if (onlyPosts) {
    throw new Error('This site has members-only posts, so a full render is needed: a build that renders only some posts '
      + `(REEF_ONLY_POSTS) cannot tell which files only the members-only posts show. Build again without REEF_ONLY_POSTS, or without ${ACTIVATION}=1.`);
  }
  const origin = new URL(site);

  // The candidates, by key.
  const candidates = new Map();
  const publicFiles = filesUnder(publicDir);
  storedFilesOf(publicDir, publicFiles);   // refuses a broken pointer, and a name held both ways
  for (const rel of publicFiles) {
    const served = servedNameOf(rel) ?? rel;
    if (!isCandidate(served)) continue;
    let st;
    try { st = statSync(join(dir, rel)); } catch { continue; }
    if (st.isFile()) candidates.set(fileKey('/' + served.split('/').map(encodeURIComponent).join('/')), served);
  }

  // The members-only side.
  const pageFiles = new Set();
  const named = new Set();
  for (const p of postPaths) {
    const rel = typeof p === 'string' ? pageFileOf(dir, p) : null;
    if (!rel || pageFiles.has(rel)) continue;
    pageFiles.add(rel);
    for (const k of membersKeys(dir, rel, origin)) if (candidates.has(k)) named.add(k);
  }

  const kept = new Map();   // key → because
  const open = new Map();   // key → { dir, name } still in question
  for (const key of [...named].sort()) {
    if (gateKeyOf(key) !== key) {
      kept.set(key, /[#?]/.test(key)
        ? 'its name holds # or ?, which the members list reads as part of a page address, not a file name'
        : 'its name is read by the members list as another address');
      continue;
    }
    const cut = key.lastIndexOf('/');
    open.set(key, { name: key.slice(cut + 1) });
  }
  const keep = (key, because) => { if (open.delete(key)) kept.set(key, because); };
  const bounded = [];   // public places whose spellings reached SCAN_TEXTS_CAP or SCAN_BYTES_BUDGET
  let buildSpentAt = null;   // the public place at which the build reached SCAN_BUILD_BUDGET

  // The public side: the platform files read by their own rules first, then every text.
  if (open.size && existsSync(join(dir, '_routes.json'))) {
    for (const ex of routeExcludes(readFileSync(join(dir, '_routes.json'), 'utf8'))) {
      for (const key of [...open.keys()]) if (excludeCovers(ex, key.toLowerCase())) keep(key, `_routes.json excludes ${ex.rule}, which is served without the members check`);
    }
  }
  if (open.size && existsSync(join(dir, '_redirects'))) {
    for (const [key, status] of redirectTargets(readFileSync(join(dir, '_redirects'), 'utf8'), origin)) {
      keep(key, status === 200 ? '_redirects rewrites a public address to it (200)' : `_redirects redirects a public address to it (${status})`);
    }
    for (const { prefix, key: under, status } of redirectPrefixes(readFileSync(join(dir, '_redirects'), 'utf8'), origin)) {
      for (const key of [...open.keys()]) {
        if (under !== '/' && !key.startsWith(under + '/')) continue;
        keep(key, status === 200 ? `_redirects rewrites public addresses to anything under ${prefix} (200)` : `_redirects redirects public addresses to anything under ${prefix} (${status})`);
      }
    }
  }
  if (open.size && queryRedirects) {
    let text;
    try { text = readFileSync(queryRedirects, 'utf8'); } catch {
      throw new Error(`The site's query-string redirect table (${QUERY_REDIRECTS_INPUT}=${queryRedirects}) cannot be read, so the files it sends visitors to cannot be kept public. Build again with a readable table, or without ${ACTIVATION}=1.`);
    }
    for (const [key, status] of redirectTargets(text, origin)) keep(key, `${QUERY_REDIRECTS_PLACE} redirects a public address to it (${status})`);
  }
  const outputFiles = filesUnder(dir);
  if (open.size) {
    // A public text file is read below for the names in it, and a pointer has none of its text.
    const unread = outputFiles.find((rel) => rel.endsWith(STORED_SUFFIX) && TEXT_EXT.test(servedNameOf(rel)));
    if (unread) throw new Error(`${unread}: the build has to read ${servedNameOf(unread)} to know which files it shows, so it cannot be a stored file; put the file itself in public/`);
  }
  const places = [
    ...filesUnder(contentDir).map((rel) => ({ file: join(contentDir, rel), place: 'content/' + rel, rel, home: true })),
    ...outputFiles.filter((rel) => TEXT_EXT.test(rel) && !NOT_A_PLACE.has(rel) && !pageFiles.has(rel))
      .map((rel) => ({ file: join(dir, rel), place: rel, rel, home: false })),
  ];
  if (open.size) {
    const byName = new Map();
    for (const [key, f] of open) byName.set(f.name, [...(byName.get(f.name) || []), key]);
    const words = [...byName.keys()];
    const scan = matcher(words);
    // The fallback, for text outside a parsed reference. Its rule, as one sentence:
    // outside a parsed reference, any occurrence of a file's name in public text keeps every file of that name public
    // Each text is read in every spelling `spellings` makes; a file that reaches a bound is still
    // scanned in every spelling made so far. Once the build has reached SCAN_BUILD_BUDGET, every
    // later place is read in its four plain spellings only (`spellings` explains both rules).
    const build = { spent: 0 };
    for (const { file, place } of places) {
      if (!open.size) break;
      const raw = readFileSync(file, 'utf8');
      let texts;
      if (buildSpentAt) texts = plainSpellings(raw);
      else {
        const r = spellings(raw, build);
        texts = r.texts;
        if (r.bounded) bounded.push(place);
        if (r.buildSpent) buildSpentAt = place;
      }
      for (const text of texts) {
        scan(text, (id, start) => {
          const before = start ? text[start - 1] : '';
          if (before && NAME_CHAR.test(before)) return;
          for (const key of byName.get(words[id])) keep(key, `${place} names it`);
        });
      }
    }
  }
  // Then every reference with a base, resolved as a browser resolves it (`./a.jpg`, `../a.jpg`,
  // encoded dots, empty and dot segments, backslashes, a query or fragment after the name).
  for (const { file, place, rel, home } of places) {
    if (!open.size) break;
    for (const key of resolvedKeys(rel, readFileSync(file, 'utf8'), { home })) keep(key, `${place} names it`);
  }

  const gated = [...open.keys()].sort();
  const result = {
    paths: [...new Set([...postPaths, ...gated])],
    files: { gated, public: [...kept].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([path, because]) => ({ path, because })) },
  };
  writeFileAtomicSync(listFile, JSON.stringify({ ...list, ...result }));
  // For the build log only, never written to the list.
  Object.defineProperty(result, 'bounded', { value: bounded });
  Object.defineProperty(result, 'buildSpentAt', { value: buildSpentAt });
  return result;
}

/** Astro integration: registered last, so every other pass has written its files. */
export function membersFilesPass() {
  let publicDir;
  let contentDir;
  let site;
  return {
    name: 'sitetile-members-files',
    hooks: {
      'astro:config:done': ({ config }) => {
        publicDir = fileURLToPath(config.publicDir);
        contentDir = fileURLToPath(new URL('content/', config.root));
        site = config.site || undefined;
      },
      'astro:build:done': ({ dir, logger }) => {
        if (process.env[ACTIVATION] !== '1') return;
        const started = Date.now();
        const r = applyMembersFiles(fileURLToPath(dir), { publicDir, contentDir, site, onlyPosts: process.env.REEF_ONLY_POSTS, queryRedirects: process.env[QUERY_REDIRECTS_INPUT] || undefined });
        if (!r) return;
        const msg = `members-only files: ${r.files.gated.length} gated, ${r.files.public.length} kept public (${Date.now() - started} ms)`;
        logger ? logger.info(msg) : console.log(msg);
        for (const place of r.bounded) {
          const warn = `members-only files: ${place} has more spellings than the scan reads (${SCAN_TEXTS_CAP} texts or ${SCAN_BYTES_BUDGET} characters); the names in the spellings read so far were counted`;
          logger ? logger.warn(warn) : console.warn(warn);
        }
        if (r.buildSpentAt) {
          const warn = `members-only files: the build's decodings reached their budget (${SCAN_BUILD_BUDGET}) at ${r.buildSpentAt}; it was scanned in the spellings made so far, and every file read after it in its four plain spellings only`;
          logger ? logger.warn(warn) : console.warn(warn);
        }
      },
    },
  };
}
