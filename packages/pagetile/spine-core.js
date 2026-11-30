// pagetile — the spine: a site read as a book (platform-free, no DOM, no imports).
//
// A book is a SCOPE (which pages) plus a reading ORDER (the spine). This file builds the one book
// every site has without being asked: the whole site.
//
//   scope = every page of the site. Nothing is filtered by the platform: no page is judged "not
//           content". A page leaves the book only when its owner says so, in that page's own
//           frontmatter: `book: false`.
//   order = the site's navigation (the `nav:` menu), read depth-first, the way the menu reads:
//           a parent, then its children in menu order. The home page is the root the menu hangs
//           from, so it opens the book wherever the menu names it, or whether it does (with the
//           menu's label when it has one). What the menu does not name follows it, in an order
//           that does not depend on the order the caller listed the pages in:
//             1. the POSTS the menu does not name, oldest → newest (BY DATE, below). A book starts
//                from the oldest post: the product owner's ruling, 2026-11-30, reef#2281 ("it is a
//                book, so it starts from the oldest"). The ruling was said of a tag's book (question
//                3); that the whole-site book's unnamed posts run the same way (question 5) is read
//                from the same sentence, not ruled one by one. A post the menu names keeps its menu
//                place.
//             2. then every other page the menu does not name, by path. Posts come first because
//                they are the body the book is read for; the unnamed pages that are not posts are
//                typically a legal page, a thank-you page, an old landing page: back matter.
//
// Inputs are what sitetile already produces, passed in rather than imported, so this file stays
// importable from any host:
//   pages = [{ path, meta, date }]
//                                path: the page's URL path as the sitemap spells it ('/', '/about/');
//                                meta: that page's frontmatter (splitFrontmatter in sitetile/site-core.js)
//                                date: ONLY for a post — the post's date as the blog builder parsed it
//                                (parsePost's `date` in sitetile/astro/src/lib/blog.mjs, '' when the
//                                post has none). A page with a `date` string is a post; a page with no
//                                `date` field is not. Anything else (a number, a Date, null) throws: it
//                                would silently turn a post into a page. This file never reads a date
//                                from `meta`: that would be a second reading of frontmatter.
//   nav   = [{ label, href, children }]   the menu tree (navMenuOf in sitetile/chrome-links.mjs)
//
// Output:
//   Spine = { entries: [Entry], excluded: [path] }
//   Entry = { path, depth, navLabel, title }
//     depth    the menu depth (0 = top bar); 0 for a page the menu does not name
//     navLabel the label the menu shows for it; '' when the menu does not name it
//     title    the page's own `title:`; '' when it has none
//   excluded = the pages whose owner unchecked them, in the place they would have had, so an
//              editor can list them as unchecked rather than make them vanish.
//
//   home  = (optional, `{ home }`) this book's home page path; default '/'. For a translated book
//           it is that locale's home as the site spells it ('/fr/'): compute it with
//           localeHomePath({ locales, pathname, contentRels }) in sitetile/locale.mjs, the function
//           the logo and footer read. It is passed in, not derived here, because deriving it needs
//           the site's locales and content files, which this file is not given. Returned paths are
//           never rewritten: the French home stays '/fr/'.
//
// One spine is one locale's book: the caller passes that locale's pages, nav and home.
//
// WITHHELD — "nothing is filtered" has one hard edge: a book never holds a page an anonymous visitor
// cannot read. The page list a caller naturally reaches for (the sitemap's) lists members-only posts:
// their card is public, their bytes are behind the membership verdict. So before anything else, a
// page is withheld when either of these says so:
//   gated      = (REQUIRED) an array of path strings: the paths the build hands to the membership
//                verdict (reef-verdict.json's `paths`, getGatedPaths in
//                sitetile/astro/src/pages/reef-verdict.json.js, i.e. gatedPostPaths in
//                sitetile/astro/src/lib/blog.mjs). It is the ONLY privacy reader here: gatedPostPaths
//                decides with isPrivatePost over the post as the builder parsed it (quoted keys and
//                values, duplicate keys, CRLF), and a translated post inherits its base post's privacy
//                there while its own frontmatter says nothing. This file never reads `visibility:`
//                from a page's meta: that would be a second reading of frontmatter, and a weaker one.
//                Pass `[]` for a site with no members-only post; anything but an array of strings
//                (undefined, null, a string, a Set, the verdict object itself) throws.
//   redirected = (optional) an array of the `from` column of the site's path redirect rules
//                (`_redirects`): a redirect answers that address before the page does. `*` and `:name`
//                match the way that grammar reads them. Query rules are not passed: they leave the bare
//                page alone. Anything but an array of strings throws.
// Both sides are compared through one normaliser (pageKey below), so every spelling the site worker
// and the static server answer as one page is one page here: the directory spelling, an explicit
// `/index.html`, an encoded separator, a run of slashes, a dot segment, any escape. pageKey only
// MATCHES: an entry's `path` is the page's own path as the caller passed it (the sitemap's spelling,
// canonicalPath's directory form), never the decoded key, so `/q%3Fa/` stays `/q%3Fa/` and is not
// turned into `/q?a/`, which a browser would ask for as `/q`. A page path whose escape does not
// decode is withheld. Case is kept: a case-different path is another page (see
// pageKey). A withheld page is in neither `entries` nor `excluded`: it is not the owner's to tick.
// When one spelling of a page is withheld, every spelling of it is. The menu still walks through a
// withheld item to its children.
// The caller still owns two edges this file cannot see: an unlisted post (pass the listed corpus,
// listedPosts) and an unclaimed content file (contentUrls with isSiteFile, as sitemap.xml does).
//
// A SCOPED book (buildTagSpine): the posts carrying one tag — the tag archive's own selection,
// `p.tags.includes(tag)` over the listed corpus — oldest → newest (BY DATE, below), with the same
// withheld rule and the same `book: false`. The archive lists them newest → oldest (allPosts); the
// book reads them the other way: the product owner's ruling, 2026-11-30, reef#2281, question 3.
//
// BY DATE — one rule for every post order here, total and the same on every machine:
//   - a post with a readable date comes before one without, oldest instant first;
//   - posts at the same instant, and posts with no readable date, go by path (the entry's spelling,
//     compared by UTF-16 code unit: no locale, no ICU).
// A date is READ as an instant, not compared as text: the builder's own list sorts the strings with
// localeCompare, which puts `2024-1-5` after every `2024-01-…` and an offset where its characters
// fall. Readable: `YYYY-M-D`, optionally followed (after `T` or a space) by `HH:MM`, `:SS`, fractional
// seconds (ignored) and a zone (`Z`, `±HH:MM`, `±HHMM`). No zone means UTC (never the machine's own
// time zone), and a date alone is 00:00 UTC. Anything else — an impossible day (`2024-02-30`), another
// spelling (`01/02/2024`), '' — is no date. Undated posts go last because a book should not open on
// the page with the least sense of when it was written; ordering them by path keeps the result
// independent of the caller's order.

const OPT_OUT_KEY = 'book';
const HOME = '/';

// bookFlag: a page's `book:` value → is the page in the book? The grammar is noindex's
// (sitetile/astro/src/lib/noindex.mjs, noindexFlag): only `false`, any case, says no. Absent, empty
// or any other value keeps the page in, because "in" is the default the owner did not change.
function bookFlag(v) {
  if (v === false) return false;
  if (v == null || v === true) return true;
  return String(v).trim().toLowerCase() !== 'false';
}

// pageKey: THE normaliser. A site path (a page's, a nav href, a verdict path, a redirect `from`) → the
// identity of the page it names. Every comparison in this file goes through it, on both sides.
// It is the site worker's normalizeVerdictPath (packages/dynamic-corals/square-shop/
// shop-function-template.js: `%2F` is `/`, the directory spelling and the explicit `/index.html` are
// the page), plus what the URL parser and the static server make of a path before either compares it,
// so neither side has to guess the other's spelling:
//   - query and fragment are dropped; `\` is `/` (how the URL parser reads an http path)
//   - every escape is decoded, once, per segment (decodeURIComponent): `%2B` is `+`, `%26` is `&`
//   - runs of `/` collapse, `.` and `..` segments resolve (never above the root)
//   - a last segment `index.html` names its directory
//   - case is KEPT. The worker gates by exact comparison (pathMatchesRule: `===`), its emitter
//     (emit-shop-function.mjs, normalizeSitePath) does not fold case, and the renderer writes one
//     directory per route on a case-sensitive file system, from the same postUrl() that writes the
//     verdict's paths. So `/Devlog/Paid/` is not the members-only post's address, and folding it here
//     would withhold a page the site serves.
// → '/', '/devlog/paid', '/rss.xml' (no trailing slash but the root's); '' when it names no page of
//   this site (external or protocol-relative URL, relative href, a scheme, `#`); null when an escape
//   does not decode (the caller withholds: fail closed).
function pageKey(href) {
  const s = String(href == null ? '' : href).trim().replace(/\\/g, '/');
  if (!s.startsWith('/') || s.startsWith('//')) return '';
  let p = s.replace(/[?#].*$/, '');
  p = p.replace(/%2f/gi, '/');
  p = p.replace(/\/{2,}/g, '/');
  const segs = [];
  for (const raw of p.split('/').slice(1)) {
    let seg;
    try { seg = decodeURIComponent(raw); } catch { return null; }
    if (seg === '.') continue;
    if (seg === '..') { segs.pop(); continue; }
    segs.push(seg);
  }
  if (segs[segs.length - 1] === '') segs.pop();
  if (segs[segs.length - 1] === 'index.html') segs.pop();
  return '/' + segs.join('/');
}

// ownPath: a page's path as the caller passed it → the spelling its entry carries: the sitemap's
// (canonicalPath in sitetile/astro/src/lib/sitemap.mjs: directory form with a trailing slash, unless
// the last segment is a file). Nothing is decoded or resolved here; that is pageKey's job, and only
// for matching.
function ownPath(path) {
  const s = String(path).trim();
  if (s === HOME || s.endsWith('/') || /\.[a-z0-9]{1,8}$/i.test(s)) return s;
  return s + '/';
}

// spinePath: a nav href → the page path it names, spelled the way the sitemap spells a page (ownPath's
// directory form). '' when it names no page of this site or does not decode (pageKey). The path's
// shape is resolved (query and fragment dropped, `\` is `/`, slash runs, dot segments, a last
// `index.html`), so `/about#team`, `/about`, `/about//` and `/about/index.html` are all `/about/`.
// Escapes are read the way decodeURI reads them, `%25` included: one that would decode to a reserved
// character (`%3F`, `%23`, `%2F`, `%26`, `%2B`, ...) or to `%` stays escaped, so the spelling still
// names the same page (`/q%3Fa` is `/q%3Fa/`, not `/q?a/`); `/caf%C3%A9` is `/café/`. The book itself
// does not spell entries with this: an entry is the page's own path (ownPath).
function spinePath(href) {
  if (!pageKey(href)) return '';
  const s = String(href).trim().replace(/\\/g, '/').replace(/[?#].*$/, '').replace(/\/{2,}/g, '/');
  const segs = [];
  for (const raw of s.split('/').slice(1)) {
    let seg;
    try { seg = decodeURI(raw.replace(/%25/gi, '%2525')); } catch { return ''; }
    if (seg === '.') continue;
    if (seg === '..') { segs.pop(); continue; }
    segs.push(seg);
  }
  if (segs[segs.length - 1] === '') segs.pop();
  if (segs[segs.length - 1] === 'index.html') segs.pop();
  return ownPath('/' + segs.join('/'));
}

// keysOf: a path the build wrote as TEXT (a verdict path, a redirect `from`) → the page keys it can
// name. Such a path is not a URL: `/devlog/100%` is a slug with a percent sign in it, while
// `/devlog/caf%C3%A9` can be an author's escaped permalink. Both readings go through pageKey: as
// written, and literally (every `%` its own character, which always decodes).
function keysOf(text) {
  return [...new Set([pageKey(text), pageKey(text.replace(/%/g, '%25'))].filter(Boolean))];
}

// pathList: an option that must be an array of strings → that array; anything else throws, so a
// missing or mistyped list can never read as "nothing to withhold".
function pathList(value, name) {
  if (!Array.isArray(value) || !value.every((v) => typeof v === 'string')) {
    throw new TypeError(`spine: \`${name}\` must be an array of path strings`
      + (name === 'gated' ? " (the verdict's `paths`; pass [] for a site with no members-only post)" : ''));
  }
  return value;
}

// gatedKeys: the verdict's paths → the set of page keys they gate. A path that names no page of this
// site is not a verdict path: it throws rather than gate nothing.
function gatedKeys(gated) {
  const keys = new Set();
  for (const g of pathList(gated, 'gated')) {
    const ks = keysOf(g);
    if (!ks.length) throw new TypeError(`spine: \`gated\` holds ${JSON.stringify(g)}, which is not a site path`);
    ks.forEach((k) => keys.add(k));
  }
  return keys;
}

// redirectMatcher: the `from` column of the site's path redirect rules → (page key) → answered by a
// redirect? A literal `from` names one page in any spelling (pageKey). `*` matches any run of
// characters and `:name` one path segment, as the `_redirects` grammar reads them. A `from` with a
// query or fragment is a query rule and shadows no page; an off-site `from` names none here.
function redirectMatcher(rules) {
  const exact = new Set();
  const patterns = [];
  for (const r of pathList(rules, 'redirected')) {
    const s = r.trim();
    if (/[?#]/.test(s)) continue;
    for (const key of keysOf(s)) {
      if (!/\*|\/:[A-Za-z]/.test(key)) { exact.add(key); continue; }
      const re = key.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\/:[A-Za-z]\w*/g, '/[^/]+');
      patterns.push(new RegExp('^' + re + '$'));
    }
  }
  return (key) => exact.has(key) || patterns.some((re) => re.test(key) || (key !== HOME && re.test(key + '/')));
}

// publicPages: pages → Map(page key → { path, meta, tags, date }) of the pages a book may hold: one entry
// per page (its first spelling wins, and `path` is that spelling: ownPath), none of them withheld
// (see WITHHELD above). Input order is kept.
function publicPages(pages, { gated, redirected = [] }) {
  const gatedSet = gatedKeys(gated);
  const shadowed = redirectMatcher(redirected);
  const byKey = new Map();
  const withheld = new Set();
  for (const pg of pages || []) {
    // '' names no page of this site; null does not decode and is withheld (fail closed): neither
    // enters the book.
    const key = pageKey(pg && pg.path);
    if (!key) continue;
    if (gatedSet.has(key) || shadowed(key)) { withheld.add(key); continue; }
    const date = postDate(pg);
    if (!byKey.has(key)) byKey.set(key, { path: ownPath(pg.path), meta: pg.meta || {}, tags: pg.tags, date });
  }
  for (const key of withheld) byKey.delete(key);
  return byKey;
}

const titleOf = (meta) => (meta.title == null ? '' : String(meta.title));

// postDate: a page's `date` field → the string to read, or undefined when the page is not a post.
// The one page field this file type-checks (see Inputs above).
function postDate(pg) {
  const d = pg ? pg.date : undefined;
  if (d === undefined || typeof d === 'string') return d;
  throw new TypeError(`spine: a page's \`date\` must be a string (the post's parsed date, '' for none) or absent; ${JSON.stringify(String(pg.path))} has ${Object.prototype.toString.call(d)}`);
}

// dateKey: a post's date string → ms since the epoch (UTC), or null when it is no readable date
// (see BY DATE). The string is never handed to Date.parse: that reads a date-time with no zone in the
// machine's own time zone, and accepts spellings that differ by engine.
const DATE_RE = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/i;
function dateKey(date) {
  const m = DATE_RE.exec(String(date).trim());
  if (!m) return null;
  const [y, mo, d, h, mi, sec] = m.slice(1, 7).map((v) => (v === undefined ? 0 : Number(v)));
  if (mo < 1 || mo > 12 || h > 23 || mi > 59 || sec > 59) return null;
  const t = new Date(0);
  t.setUTCFullYear(y, mo - 1, d); // not Date.UTC: there a year below 100 means 19xx
  if (t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null; // 2024-02-30 rolled over
  t.setUTCHours(h, mi, sec, 0);
  const zone = m[7] ? m[7].toUpperCase() : 'Z';
  if (zone === 'Z') return t.getTime();
  const z = /^([+-])(\d{2}):?(\d{2})$/.exec(zone);
  if (Number(z[2]) > 23 || Number(z[3]) > 59) return null;
  return t.getTime() - (z[1] === '-' ? -1 : 1) * (Number(z[2]) * 60 + Number(z[3])) * 60000;
}

const byPath = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

// byDate: { path, when } → oldest first (see BY DATE); `when` is dateKey's, read once per post.
function byDate(a, b) {
  if (a.when !== b.when) {
    if (a.when === null) return 1;
    if (b.when === null) return -1;
    return a.when - b.when;
  }
  return byPath(a, b);
}

// buildSiteSpine: pages + nav + what is withheld (+ this book's home path) → the whole-site spine.
// Pure. `gated` is required (see WITHHELD).
function buildSiteSpine(pages, nav, { home = HOME, gated, redirected } = {}) {
  // keyed by pageKey: a menu href, the home path and a page meet there; an entry is spelled with the
  // page's own path.
  const book = publicPages(pages, { gated, redirected });

  const entries = [];
  const excluded = [];
  const placed = new Set();
  const place = (key, depth, navLabel) => {
    if (!book.has(key) || placed.has(key)) return;
    placed.add(key);
    const { path, meta } = book.get(key);
    if (!bookFlag(meta[OPT_OUT_KEY])) { excluded.push(path); return; }
    entries.push({ path, depth, navLabel, title: titleOf(meta) });
  };

  // The home page opens the book wherever the menu names it, or whether it does: it is the root
  // the menu hangs from, not one of its items. It keeps the label of the first menu item that
  // names it, and that item's later place in the walk is skipped (place() places a path once).
  // An unchecked home page goes to `excluded` here, so nothing else is pulled to the front.
  const homeKey = pageKey(home);
  let homeLabel = '';
  (function findHome(items) {
    if (!homeKey) return false;
    for (const it of items || []) {
      if (!it) continue;
      if (pageKey(it.href) === homeKey) { homeLabel = it.label == null ? '' : String(it.label); return true; }
      if (findHome(it.children)) return true;
    }
    return false;
  })(nav);
  if (homeKey) place(homeKey, 0, homeLabel);

  (function walk(items, depth) {
    for (const it of items || []) {
      if (!it) continue;
      place(pageKey(it.href), depth, it.label == null ? '' : String(it.label));
      walk(it.children, depth + 1);
    }
  })(nav, 0);

  // the rest: the posts oldest first, then the other pages by the spelling the entry carries
  const rest = [...book].filter(([key]) => !placed.has(key)).map(([key, pg]) => ({ key, path: pg.path, date: pg.date }));
  const posts = rest.filter((r) => r.date !== undefined).map((r) => ({ ...r, when: dateKey(r.date) })).sort(byDate);
  const others = rest.filter((r) => r.date === undefined).sort(byPath);
  posts.concat(others).forEach(({ key }) => place(key, 0, ''));
  return { entries, excluded };
}

// buildTagSpine: pages + one tag + what is withheld → that tag's book. Pure. `gated` is required.
//   pages = [{ path, meta, tags }]   tags: the post's parsed list (parsePost in sitetile's blog.mjs);
//                                    anything but an array is no tags — this file never re-reads the
//                                    tag grammar. Pass the LISTED corpus; its order does not matter.
//                                    date: the post's parsed date (see Inputs); absent reads as none.
//   tag   = the tag as posts carry it (the archive's `tag`, not its URL slug), matched exactly.
// Output: the site spine's shape — { entries: [{ path, depth: 0, navLabel: '', title }], excluded }.
function buildTagSpine(pages, tag, { gated, redirected } = {}) {
  const book = publicPages(pages, { gated, redirected });
  const entries = [];
  const excluded = [];
  const want = tag == null ? '' : String(tag);
  if (!want) return { entries, excluded };
  const chosen = [...book.values()].filter(({ tags }) => Array.isArray(tags) && tags.includes(want))
    .map((pg) => ({ ...pg, when: pg.date === undefined ? null : dateKey(pg.date) })).sort(byDate);
  for (const { path, meta } of chosen) {
    if (!bookFlag(meta[OPT_OUT_KEY])) { excluded.push(path); continue; }
    entries.push({ path, depth: 0, navLabel: '', title: titleOf(meta) });
  }
  return { entries, excluded };
}

export { buildSiteSpine, buildTagSpine, bookFlag, spinePath, OPT_OUT_KEY };
