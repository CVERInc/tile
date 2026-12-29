// Sitemap helpers — deliberately OUT of the route file so a plain `node` test can import them.
// The route imports `@sitetile`, an alias only Vite resolves; a pure function parked behind an
// alias is a function nothing can test, and untested derivation is exactly what produced the
// hreflang defect this sitemap sits next to. `isPage` and `slugMap` are injected for the same
// reason — importing them would drag `@sitetile` back in transitively through blog.mjs, which is
// how the alias got in here the first time.
import { toUrlLocale, parseLocales, localesSourceOf } from '../packages/lingo/locale.mjs';
import { isoDay } from '../../../../emit/post-date.mjs';

export { isoDay };

/** Canonical form of a site path: directory-style, with the trailing slash.
 *
 *  🩸 caught on the first live build of this very file. The sitemap listed `/about` and
 *  `/devlog/<slug>`, both of which 308 to the trailing-slash form — so 238 of 238 entries were
 *  redirects, and every one of them disagreed with the `<link rel="canonical">` on the page it
 *  pointed at. That is the same defect this whole round has been about (two declarations about one
 *  URL, differing), committed by the fix for it. A sitemap is a list of canonical URLs or it is a
 *  list of guesses. */
export function canonicalPath(p) {
  const s = String(p || '/');
  if (!s.startsWith('/')) return s;                 // absolute URLs and oddities pass through
  if (s === '/' || s.endsWith('/')) return s;
  if (/\.[a-z0-9]{1,8}$/i.test(s)) return s;        // a real file (rss.xml) has no directory form
  return s + '/';
}

/** The extensions old sites served pages under. A copy of the site worker's PAGE_EXTENSIONS
 *  (dynamic-corals/square-shop/shop-function-template.js, which cannot be imported);
 *  html-addresses.test.mjs compares the two. */
export const PAGE_EXTENSIONS = new Set(['html', 'htm', 'php', 'asp', 'aspx', 'jsp', 'shtml', 'cfm']);

/** The address a page declares for itself, from the path it is rendered under. The build renders
 *  `/2023/11/x.html` as a folder, so that path ends in a slash the address does not have (the site
 *  worker answers the page without it). Any other path, `/about/` or `/v1.2/`, is the address. */
export function pageAddress(pathname) {
  const ext = /\.([a-z]+)\/$/i.exec(pathname);
  return ext && PAGE_EXTENSIONS.has(ext[1].toLowerCase()) ? pathname.slice(0, -1) : pathname;
}

/** content/**.md → the URL path the root catch-all emits for it, mirroring [...path].astro's rules:
 *  `_site`/`_theme` are site data; non-site files are not pages; `home` is the locale root; a
 *  locale's own home collapses to `/<loc>/`. Anything this gets wrong shows up as a 404 in the
 *  sitemap, which is why it copies the router rather than inventing a second convention. */
export function contentUrls(glob, siteMetaObj = {}, isPage = () => true) {
  const locales = parseLocales(siteMetaObj.locales, localesSourceOf(siteMetaObj));
  const urlLocales = new Set(locales.map((l) => toUrlLocale(l)));
  const out = [];
  for (const [path, raw] of Object.entries(glob || {})) {
    if (/(^|\/)_(site|theme)\.md$/.test(path)) continue;
    if (typeof raw === 'string' && !isPage(raw)) continue;
    const rel = String(path).split('/content/')[1];
    if (!rel) continue;
    const bare = rel.replace(/\.md$/, '');
    if (bare === 'home') { out.push('/'); continue; }
    const segs = bare.split('/');
    // content/<loc>/home.md → /<loc>/ ; the build also collapses it to content/<loc>.md, so a bare
    // single segment that IS a locale code is that locale's home too.
    if (segs.length === 2 && segs[1] === 'home' && urlLocales.has(segs[0])) { out.push(`/${segs[0]}/`); continue; }
    if (segs.length === 1 && urlLocales.has(segs[0])) { out.push(`/${segs[0]}/`); continue; }
    out.push(canonicalPath(`/${bare}`));
  }
  return [...new Set(out)].sort();
}

// round 5 (R4-P1-1, "term-archive URLs"): `blog-tag-base`/`blog-category-base` are documented
// site-level fields, read verbatim below into a `<loc>` this file emits — the same shape as every
// other R4-P1-1 finding. This module deliberately imports NO `@sitetile` alias (see the file's own
// header — plain `node` must be able to test it), so it cannot call site-core.js's safeHref/
// isSafeHref the way blog.mjs's categoryBase()/tagBase() now do for the SAME two fields. A plain
// scheme check, no entity-decoding pass, is the right-sized policy for THIS value specifically —
// unlike a markdown link/image destination, a term-archive base is never author-typed through
// cssmd's entity pipeline, so there is no entity-obfuscated form of it to catch. Same allowlist as
// isSafeHref; kept in sync by hand since the two can't share code without breaking this file's own
// no-alias contract.
const SITEMAP_SAFE_BASE_URL = 'http://sitetile.invalid/';
const SITEMAP_SAFE_SCHEMES = new Set(['http:', 'https:', 'mailto:', 'tel:', 'sms:', 'ftp:', 'ftps:']);
function safeBasePath(raw, fallback) {
  try {
    return SITEMAP_SAFE_SCHEMES.has(new URL(raw, SITEMAP_SAFE_BASE_URL).protocol) ? raw : fallback;
  } catch {
    return fallback;
  }
}

/** Tag archive paths — only when the site turned the routes on, because otherwise they 404. */
export function tagUrls(postList, siteMetaObj = {}, slugMap = {}) {
  const on = siteMetaObj['blog-tag-routes'] != null && String(siteMetaObj['blog-tag-routes']) !== 'false';
  if (!on) return [];
  const base = safeBasePath(String(siteMetaObj['blog-tag-base'] || '/tag').replace(/\/$/, ''), '/tag');
  const seen = new Set();
  for (const p of postList) for (const t of p.tags || []) if (t) seen.add((Object.hasOwn(slugMap, t) && slugMap[t]) || t);
  return [...seen].sort().map((slug) => `${base}/${encodeURI(slug)}/`);
}

/** Category archive paths — the same "only when the site turned the routes on" rule as tagUrls,
 *  gated on `blog-category-routes` (mirrors pages/category/[slug]/index.astro's own getStaticPaths
 *  gate, and its locale sibling's). Until this feature, category archives were the one blog term
 *  the sitemap never listed at all — tagUrls existed, this did not — a bare gap, not a locale one:
 *  a base-locale site with `blog-category-routes: true` published pages the sitemap never named. */
export function categoryUrls(postList, siteMetaObj = {}) {
  const on = siteMetaObj['blog-category-routes'] != null && String(siteMetaObj['blog-category-routes']) !== 'false';
  if (!on) return [];
  const base = safeBasePath(String(siteMetaObj['blog-category-base'] || '/category').replace(/\/$/, ''), '/category');
  const seen = new Set();
  for (const p of postList) for (const c of p.categories || []) if (c) seen.add(c);
  return [...seen].sort().map((slug) => `${base}/${encodeURI(slug)}/`);
}

/** Every address the sitemap names, once each, in order: the content pages, then per blog edition
 *  its index, its posts and its term archives. A post's entry carries `post: true`.
 *    contentPaths — contentUrls()
 *    editions     — [{ prefix, posts, meta }], the default edition first (prefix ''), then one per
 *                   translated blog (prefix `/<loc>`, meta already locale-prefixed); listed posts only
 *    blog         — { blogBase, postUrl, postHasPage, tagSlugMap } from blog.mjs, injected (file header)
 *  The locale prefix goes on the archive paths HERE, not inside tagUrls/categoryUrls: those build
 *  from meta['blog-tag-base']/['blog-category-base'], which stays the site-wide (unprefixed) value
 *  on a locale's meta too, and the physical archive route is a literal `/<loc>/category/…`
 *  directory (pages/[...loc]/category/[slug]/…) whatever blog-category-base says. */
export function sitemapEntries(contentPaths, editions, { blogBase, postUrl, postHasPage, tagSlugMap }) {
  const entries = contentPaths.map((loc) => ({ loc }));
  for (const { prefix, posts, meta } of editions) {
    if (!posts.length) continue;
    entries.push({ loc: canonicalPath(blogBase(meta) || `${prefix}/`) });
    // #31: a post whose permalink points off this site has no page here, and a sitemap may only
    // name URLs on its own host — so it is left out, not written as origin + permalink.
    for (const p of posts) if (postHasPage(p, meta)) entries.push({ loc: canonicalPath(postUrl(p, meta)), lastmod: p.date || '', post: true });
    for (const u of tagUrls(posts, meta, tagSlugMap(meta))) entries.push({ loc: prefix + u });
    for (const u of categoryUrls(posts, meta)) entries.push({ loc: prefix + u });
  }
  const seen = new Set();
  return entries.filter((e) => e.loc && !seen.has(e.loc) && seen.add(e.loc));
}

// Up to this many addresses /sitemap.xml is the whole list. Above it, /sitemap.xml is an index of
// /sitemap-<n>.xml files that hold at most this many each (the protocol allows 50,000).
export const SITEMAP_LIMIT = 10_000;

/** The entry list cut into parts: `{ parts, pages }`, where the first `pages` parts hold everything
 *  that is not a post and the rest hold the posts of every language. No parts up to the limit.
 *  Posts run oldest first (day, then address) and start in a part of their own, so publishing a new
 *  post changes the last part and leaves the others as they were. An undated post sorts first. */
export function sitemapParts(entries) {
  if (entries.length <= SITEMAP_LIMIT) return { parts: [], pages: 0 };
  const cut = (list) => Array.from({ length: Math.ceil(list.length / SITEMAP_LIMIT) },
    (_, i) => list.slice(i * SITEMAP_LIMIT, (i + 1) * SITEMAP_LIMIT));
  const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const pages = cut(entries.filter((e) => !e.post));
  const posts = entries.filter((e) => e.post)
    .map((e) => ({ e, day: isoDay(e.lastmod) }))
    .sort((a, b) => order(a.day, b.day) || order(a.e.loc, b.e.loc))
    .map(({ e }) => e);
  return { parts: [...pages, ...cut(posts)], pages: pages.length };
}

/** getStaticPaths for /sitemap-<n>.xml: one path per part, so none up to the limit. */
export function sitemapPartPaths(entries) {
  return sitemapParts(entries).parts.map((part, i) => ({ params: { n: String(i + 1) }, props: { entries: part } }));
}

const esc = (s) => String(s || '').replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));

/** A sitemap file naming `entries`. noindex-pass.mjs reads and rewrites this exact format. */
export function urlsetXml(entries, origin) {
  const body = entries.map((e) => {
    const day = isoDay(e.lastmod);
    const lastmod = day ? `\n    <lastmod>${day}</lastmod>` : '';
    return `  <url>\n    <loc>${esc(origin + e.loc)}</loc>${lastmod}\n  </url>`;
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${body}
</urlset>\n`;
}

/** The index over `/sitemap-<n>.xml`, one line of it a comment with the counts sitemapParts gave:
 *  noindex-pass.mjs learns from it that the file is this index (and not one a site put in public/)
 *  and where the posts start. `numbers`: the parts that exist, every one by default. */
export function sitemapIndexXml(origin, { parts, pages }, numbers = Array.from({ length: parts }, (_, i) => i + 1)) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
<!-- parts: ${parts}, without posts: ${pages} -->
${numbers.map((n) => `  <sitemap>\n    <loc>${esc(`${origin}/sitemap-${n}.xml`)}</loc>\n  </sitemap>`).join('\n')}
</sitemapindex>\n`;
}

/** The counts written in a sitemapIndexXml file, or null for any other file. */
export function sitemapIndexCounts(xml) {
  const m = /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<sitemapindex xmlns="[^"]*">\n<!-- parts: (\d+), without posts: (\d+) -->\n/.exec(xml);
  return m && { parts: Number(m[1]), pages: Number(m[2]) };
}

/** /sitemap.xml: the whole list up to the limit, the index of its parts above it. */
export function sitemapXml(entries, origin) {
  const { parts, pages } = sitemapParts(entries);
  return parts.length ? sitemapIndexXml(origin, { parts: parts.length, pages }) : urlsetXml(entries, origin);
}
