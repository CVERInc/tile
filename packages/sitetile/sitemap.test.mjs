// A sitemap may only list URLs the build actually emits.
//   run: node packages/sitetile/sitemap.test.mjs
//
// 🩸 2026-08-06. The platform published no sitemap, and reef-mcp's robotsFor() deliberately left out
// the `Sitemap:` line with the reason written down: "these sites do not generate a sitemap … and
// a Cloudflare-managed robots.txt already points at one that answers 200 with HTML because
// it does not exist". That reasoning was correct and the conclusion was half of one — the fix was to
// build the file, not to keep quiet about it. Tenants migrate here from WordPress and Blogger, which
// both publish a sitemap automatically, so arriving cost them one, silently.
//
// The risk this file guards is the sitemap version of the hreflang defect it sits next to: listing a
// URL that does not exist. So every assertion below is about NOT claiming something.

import assert from 'node:assert/strict';
import { contentUrls, tagUrls, categoryUrls, canonicalPath, isoDay } from './astro/src/lib/sitemap.mjs';
import * as sitemap from './astro/src/lib/sitemap.mjs';

let passed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message ? e.message : e)); process.exitCode = 1; }
};

const META = { locales: 'en-US, ja-JP, ko-KR, zh-TW' };
const GLOB = {
  '/b/content/home.md': 'page',
  '/b/content/about.md': 'page',
  '/b/content/legal/terms.md': 'page',
  '/b/content/ja-jp/home.md': 'page',
  '/b/content/ja-jp/about.md': 'page',
  '/b/content/zh-tw.md': 'page',              // the build's <loc>/home.md → <loc>.md collapse
  '/b/content/_site.md': 'data',
  '/b/content/_theme.md': 'data',
  '/b/content/ja-jp/_site.md': 'data',
  '/b/content/notes.md': 'NOT-A-PAGE',
};
const isPage = (raw) => raw !== 'NOT-A-PAGE';

// tile#438: the list views print a date Date cannot read "as written", so the same value reaches the
// sitemap endpoint, where toISOString() on it threw a RangeError and failed the build.
test('🔴 tile#438: isoDay reads a post date as a day, and an unreadable one as nothing', () => {
  assert.equal(isoDay('2026-01-03'), '2026-01-03');
  assert.equal(isoDay('2026-01-03T10:00:00Z'), '2026-01-03');
  assert.equal(isoDay('2020年1月5日'), '', 'not a RangeError');
  assert.equal(isoDay('not a date'), '');
  assert.equal(isoDay(''), '');
  assert.equal(isoDay(undefined), '');
});

test('locale homes collapse to their locale root, the default home to /', () => {
  const urls = contentUrls(GLOB, META, isPage);
  assert.ok(urls.includes('/'), 'content/home.md → /');
  assert.ok(urls.includes('/ja-jp/'), 'content/ja-jp/home.md → /ja-jp/');
  assert.ok(urls.includes('/zh-tw/'), 'the collapsed content/zh-tw.md form too');
  assert.ok(!urls.includes('/ja-jp/home'), 'never the literal /home path');
});

test('ordinary and nested pages keep their path', () => {
  const urls = contentUrls(GLOB, META, isPage);
  // directory form throughout — the shape the build serves and the canonical declares
  assert.ok(urls.includes('/about/'));
  assert.ok(urls.includes('/ja-jp/about/'));
  assert.ok(urls.includes('/legal/terms/'));
});

test('🔴 site DATA is never a URL', () => {
  const urls = contentUrls(GLOB, META, isPage);
  for (const bad of ['/_site', '/_theme', '/ja-jp/_site']) {
    assert.ok(!urls.includes(bad), `${bad} is config, not a page`);
  }
});

test('🔴 a file the router would skip is not listed either', () => {
  // isPage mirrors isSiteFile in the real route. If the sitemap used a laxer rule than the router,
  // it would advertise a URL that 404s — the exact failure this file exists to prevent.
  assert.ok(!contentUrls(GLOB, META, isPage).includes('/notes/'));
  assert.ok(contentUrls(GLOB, META).includes('/notes/'), 'and the control: with no predicate it IS listed');
});

test('🔴 tag archives appear only when the site turned the routes on', () => {
  const posts = [{ tags: ['archive', 'diary'] }, { tags: ['diary'] }];
  assert.deepEqual(tagUrls(posts, {}), [], 'off by default — the routes emit nothing, so neither may we');
  assert.deepEqual(tagUrls(posts, { 'blog-tag-routes': 'false' }), [], 'explicitly off');
  assert.deepEqual(tagUrls(posts, { 'blog-tag-routes': true }), ['/tag/archive/', '/tag/diary/']);
});

test('tag archives honour the site\'s base and slug map', () => {
  const posts = [{ tags: ['研究筆記 RESEARCH'] }];
  const out = tagUrls(posts, { 'blog-tag-routes': true, 'blog-tag-base': '/label' }, { '研究筆記 RESEARCH': 'research' });
  assert.deepEqual(out, ['/label/research/'], 'slug, not display name — the route is slug-keyed');
});

test('🔴 category archives appear only when the site turned the routes on — categoryUrls existed for tags only until this feature, a bare gap on any base-locale site that DID turn them on', () => {
  const posts = [{ categories: ['press', 'diary'] }, { categories: ['diary'] }];
  assert.deepEqual(categoryUrls(posts, {}), [], 'off by default — the routes emit nothing, so neither may we');
  assert.deepEqual(categoryUrls(posts, { 'blog-category-routes': 'false' }), [], 'explicitly off');
  assert.deepEqual(categoryUrls(posts, { 'blog-category-routes': true }), ['/category/diary/', '/category/press/']);
});

test('category archives honour the site\'s own base', () => {
  const out = categoryUrls([{ categories: ['staff'] }], { 'blog-category-routes': true, 'blog-category-base': '/classification' });
  assert.deepEqual(out, ['/classification/staff/']);
});

test('a CJK category slug is URL-encoded, like the route emits it', () => {
  const out = categoryUrls([{ categories: ['深空眠'] }], { 'blog-category-routes': true });
  assert.equal(out.length, 1);
  assert.ok(!/[^\x00-\x7F]/.test(out[0]), `must be encoded for a sitemap, got ${out[0]}`);
  assert.equal(decodeURI(out[0]), '/category/深空眠/');
});

test('a CJK tag with no slug entry is URL-encoded, like the route emits it', () => {
  const out = tagUrls([{ tags: ['路障'] }], { 'blog-tag-routes': true });
  assert.equal(out.length, 1);
  assert.ok(!/[^\x00-\x7F]/.test(out[0]), `must be encoded for a sitemap, got ${out[0]}`);
  assert.equal(decodeURI(out[0]), '/tag/路障/');
});

test('no duplicates, stable order', () => {
  const a = contentUrls(GLOB, META, isPage);
  assert.deepEqual(a, [...new Set(a)], 'a URL listed twice is a crawl-budget bug');
  assert.deepEqual(a, [...a].sort(), 'sorted, so a diff of two builds is readable');
});

test('🔴 every entry is the CANONICAL url, not one that redirects to it', () => {
  // Caught on the first live build of this file: 238 of 238 entries were 308s to the trailing-slash
  // form, and each disagreed with the canonical on the page it pointed at. A sitemap is a list of
  // canonical URLs or it is a list of guesses.
  assert.equal(canonicalPath('/about'), '/about/');
  assert.equal(canonicalPath('/devlog/a-post'), '/devlog/a-post/');
  assert.equal(canonicalPath('/'), '/', 'the root is already canonical');
  assert.equal(canonicalPath('/ja-jp/'), '/ja-jp/', 'and an already-slashed path is left alone');
  assert.equal(canonicalPath('/rss.xml'), '/rss.xml', 'a real FILE has no directory form');
  assert.equal(canonicalPath('/og/tag/x.png'), '/og/tag/x.png');
  for (const u of contentUrls(GLOB, META, isPage)) {
    assert.ok(u.endsWith('/'), `${u} must be the directory form the build actually serves`);
  }
});

// ---- a list too long for one file ---------------------------------------------------------------
const ORIGIN = 'https://example.com';
const locsOf = (xml) => [...xml.matchAll(/<loc>https:\/\/example\.com([^<]*)<\/loc>/g)].map((m) => m[1]);
/** `pages` page addresses, and `posts` posts one a day from 1990-01-01, newest first as the blog lists them. */
const dayOf = (i) => new Date(Date.UTC(1990, 0, 1 + i)).toISOString().slice(0, 10);
const list = (pages, posts) => [
  ...Array.from({ length: pages }, (_, i) => ({ loc: `/p${i}/` })),
  ...Array.from({ length: posts }, (_, i) => ({ loc: `/devlog/n${i}/`, lastmod: dayOf(i), post: true })).reverse(),
];
/** Every file the two routes write for a list: { 'sitemap.xml': xml, 'sitemap-1.xml': xml, … }. */
const filesOf = (entries) => ({
  'sitemap.xml': sitemap.sitemapXml(entries, ORIGIN),
  ...Object.fromEntries(sitemap.sitemapPartPaths(entries).map(({ params, props }) => [`sitemap-${params.n}.xml`, sitemap.urlsetXml(props.entries, ORIGIN)])),
});

test('9,999 and 10,000 addresses: one sitemap.xml in the list\'s own order, and no numbered part', () => {
  for (const n of [9_999, 10_000]) {
    const entries = list(20, n - 20);
    const files = filesOf(entries);
    assert.deepEqual(Object.keys(files), ['sitemap.xml'], `${n}: the numbered route has no path`);
    assert.ok(files['sitemap.xml'].includes('<urlset '), `${n}: a plain sitemap`);
    assert.deepEqual(locsOf(files['sitemap.xml']), entries.map((e) => e.loc));
  }
});

test('the one-file format: escaped address, a readable date as its day, any other left out', () => {
  assert.equal(sitemap.sitemapXml([{ loc: '/a&b/' }, { loc: '/devlog/x/', lastmod: '2026-01-03T10:00:00Z', post: true }, { loc: '/devlog/y/', lastmod: 'soon', post: true }], ORIGIN),
    '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + '  <url>\n    <loc>https://example.com/a&amp;b/</loc>\n  </url>\n'
    + '  <url>\n    <loc>https://example.com/devlog/x/</loc>\n    <lastmod>2026-01-03</lastmod>\n  </url>\n'
    + '  <url>\n    <loc>https://example.com/devlog/y/</loc>\n  </url>\n</urlset>\n');
});

test('10,001 addresses: sitemap.xml is an index of parts, and every address is in exactly one', () => {
  const entries = list(20, 9_981);
  const files = filesOf(entries);
  assert.deepEqual(Object.keys(files), ['sitemap.xml', 'sitemap-1.xml', 'sitemap-2.xml']);
  assert.ok(files['sitemap.xml'].includes('<sitemapindex '));
  assert.deepEqual(locsOf(files['sitemap.xml']), ['/sitemap-1.xml', '/sitemap-2.xml']);
  assert.deepEqual(locsOf(files['sitemap-1.xml']), entries.slice(0, 20).map((e) => e.loc), 'what is not a post comes first, in its own order');
  const posts = locsOf(files['sitemap-2.xml']);
  assert.deepEqual([posts[0], posts.at(-1)], ['/devlog/n0/', '/devlog/n9980/'], 'posts oldest first');
  assert.deepEqual([...locsOf(files['sitemap-1.xml']), ...posts].sort(), entries.map((e) => e.loc).sort(), 'the whole list, each address once');
});

test('a part holds at most 10,000 addresses, and posts start in a part of their own', () => {
  const files = filesOf(list(10_001, 10_001));
  assert.deepEqual(Object.values(files).slice(1).map((xml) => locsOf(xml).length), [10_000, 1, 10_000, 1]);
  assert.ok(locsOf(files['sitemap-2.xml'])[0].startsWith('/p'));
  assert.ok(locsOf(files['sitemap-3.xml'])[0].startsWith('/devlog/'));
});

test('posts of one day are ordered by address, an undated post comes first', () => {
  const same = [['/zh-tw/devlog/b/', '2026-01-02'], ['/devlog/b/', '2026-01-02'], ['/devlog/a/', '2026-01-03'], ['/devlog/u/', '']]
    .map(([loc, lastmod]) => ({ loc, lastmod, post: true }));
  const { parts, pages } = sitemap.sitemapParts([...list(10_000, 0), ...same]);
  assert.equal(pages, 1);
  assert.deepEqual(parts[1].map((e) => e.loc), ['/devlog/u/', '/devlog/b/', '/zh-tw/devlog/b/', '/devlog/a/']);
});

test('above the limit, a new post changes the last part and the index only', () => {
  const changed = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((f) => a[f] !== b[f]);
  // the last part has room: it alone changes
  assert.deepEqual(changed(filesOf(list(20, 15_000)), filesOf(list(20, 15_001))), ['sitemap-3.xml']);
  // the last part is full: the post opens the next one, and the index names it
  assert.deepEqual(changed(filesOf(list(20, 20_000)), filesOf(list(20, 20_001))), ['sitemap.xml', 'sitemap-4.xml']);
});

test('sitemapEntries: pages, then each edition\'s index, posts and archives; a repeated address counts once', () => {
  const blog = {
    blogBase: (m) => m['blog-path'], postUrl: (p, m) => `${m['blog-path']}/${p.slug}`,
    postHasPage: (p) => !p.elsewhere, tagSlugMap: () => ({}),
  };
  const on = { 'blog-tag-routes': true, 'blog-category-routes': true };
  const out = sitemap.sitemapEntries(['/', '/about/', '/devlog/'], [
    { prefix: '', meta: { ...on, 'blog-path': '/devlog' }, posts: [{ slug: 'a', date: '2026-01-02', tags: ['t'], categories: ['c'] }, { slug: 'off', elsewhere: true }] },
    { prefix: '/ja-jp', meta: { ...on, 'blog-path': '/ja-jp/devlog' }, posts: [{ slug: 'a', tags: ['t'] }] },
    { prefix: '/ko-kr', meta: { ...on, 'blog-path': '/ko-kr/devlog' }, posts: [] },
  ], blog);
  assert.deepEqual(out.map((e) => e.loc), ['/', '/about/', '/devlog/', '/devlog/a/', '/tag/t/', '/category/c/',
    '/ja-jp/devlog/', '/ja-jp/devlog/a/', '/ja-jp/tag/t/']);
  assert.deepEqual(out.filter((e) => e.post), [{ loc: '/devlog/a/', lastmod: '2026-01-02', post: true }, { loc: '/ja-jp/devlog/a/', lastmod: '', post: true }]);
});

console.log(`\n${passed} passed`);
