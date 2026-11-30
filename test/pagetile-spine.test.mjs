#!/usr/bin/env node
// pagetile — the whole-site spine (a site read as a book). Pure Node, no npm, no DOM.
//
// What this pins:
//   1. Unfiltered by default: every page the site has is in the book. The platform does not decide
//      which pages "are content".
//   2. `book: false` in a page's own frontmatter removes exactly that page, and nothing else — not
//      the pages under it in the navigation, not a page that merely links to it.
//   3. Reading order follows the site's navigation (`nav:`), depth-first, the way the menu reads.
//   4. Pages the navigation does not name come after it, in one stable order whatever order the
//      caller listed them in.
//   5. A nav href is matched to a page the way the sitemap spells a page's URL (canonicalPath),
//      so `/about`, `/about/` and `/about/#team` are the same page.
//   6. The home page always opens the book, wherever the menu names it (or whether it does), and
//      for a translated book that is the locale's home (`/fr/`), passed in by the caller.
//   7. A book starts from the oldest post (reef#2281): the posts the menu does not name run oldest →
//      newest, after the menu and before the other pages it does not name; a post the menu names
//      keeps its menu place. Dates are read as instants, not as strings, so `2024-1-5` and a
//      timezone offset sort where they fall in time. Same instant → by path; no readable date →
//      after every dated post, by path. The caller's order never changes the book.
//   8. A tag's book runs oldest → newest too (the site's lists run newest → oldest), by the same rule.
//
// Run: node test/pagetile-spine.test.mjs
import { buildSiteSpine as buildSpine, buildTagSpine as buildTag, bookFlag, spinePath } from '../packages/pagetile/spine-core.js';
import { navMenuOf } from '../packages/sitetile/chrome-links.mjs';
import { canonicalPath, contentUrls } from '../packages/sitetile/astro/src/lib/sitemap.mjs';
import { localeHomePath } from '../packages/sitetile/locale.mjs';

let pass = 0, fail = 0;
// This file pins order and `book: false`, not what is withheld (test/pagetile-spine-public.test.mjs):
// every book here is of a site with no members-only post, which a caller says with `gated: []`.
const buildSiteSpine = (pages, nav, opts = {}) => buildSpine(pages, nav, { gated: [], ...opts });
const buildTagSpine = (pages, tag, opts = {}) => buildTag(pages, tag, { gated: [], ...opts });
const eq = (a, b, msg) => { const ok = JSON.stringify(a) === JSON.stringify(b); if (ok) pass++; else { fail++; console.error('FAIL:', msg, '\n  got:', JSON.stringify(a), '\n  exp:', JSON.stringify(b)); } };

const page = (path, meta = {}) => ({ path, meta });
const paths = (spine) => spine.entries.map((e) => e.path);

// A small site: a home page, a nested menu, two pages the menu does not name.
const NAV = navMenuOf([
  '- Home /',
  '- About /about',
  '  - Team /about/team',
  '  - History /about/history/',
  '- Work #',
  '  - Shop /shop',
  '- Elsewhere https://example.com/',
].join('\n'));
const PAGES = [
  page('/'), page('/about/'), page('/about/team/'), page('/about/history/'),
  page('/shop/'), page('/press/'), page('/legal/'),
];

// ── 1. unfiltered by default ──────────────────────────────────────────────────────────────────
{
  const s = buildSiteSpine(PAGES, NAV);
  eq(paths(s).slice().sort(), PAGES.map((p) => p.path).sort(), '1: every page of the site is in the book');
  eq(s.excluded, [], '1: nothing is left out unless the owner said so');
  // a page the platform might be tempted to call "not content" is still in
  const s2 = buildSiteSpine([page('/'), page('/form-thanks/', { title: 'Thanks' }), page('/404-like/', { noindex: 'true' })], []);
  eq(paths(s2), ['/', '/404-like/', '/form-thanks/'], '1: a thank-you page and a noindex page are pages too — no judgement');
  eq(paths(buildSiteSpine(PAGES)), ['/', '/about/', '/about/history/', '/about/team/', '/legal/', '/press/', '/shop/'], '1: a site with no nav: still every page');
}

// ── 2. the owner's opt-out removes exactly that page ──────────────────────────────────────────
{
  const all = paths(buildSiteSpine(PAGES, NAV));
  const off = PAGES.map((p) => (p.path === '/about/' ? page(p.path, { book: 'false' }) : p));
  const s = buildSiteSpine(off, NAV);
  eq(paths(s), all.filter((p) => p !== '/about/'), '2: `book: false` removes that page and only that page (its nav children stay)');
  eq(s.excluded, ['/about/'], '2: the unchecked page is reported, so an editor can show it unchecked');
  const offRest = PAGES.map((p) => (p.path === '/press/' ? page(p.path, { book: 'false' }) : p));
  eq(paths(buildSiteSpine(offRest, NAV)), all.filter((p) => p !== '/press/'), '2: a page outside the nav can be unchecked too');
  // the reading grammar is noindex's: only `false` says no; anything else (or nothing) keeps the page in
  eq([false, 'false', ' FALSE ', 'False'].map(bookFlag), [false, false, false, false], '2: `false` in any case/whitespace is the opt-out');
  eq([undefined, null, '', 'true', true, 'yes', 'off', '"false"'].map(bookFlag), [true, true, true, true, true, true, true, true],
    '2: absent, empty or any other value keeps the page in the book');
  eq(paths(buildSiteSpine([page('/', { book: 'true' }), page('/a/', { book: '' })], [])), ['/', '/a/'], '2: `book: true` and an empty value are "in"');
  const s3 = buildSiteSpine(PAGES, NAV.concat(navMenuOf('Again /about')));
  eq(paths(s3).filter((p) => p === '/about/').length, 1, '2: a page the nav names twice is in the book once');
}

// ── 3. order follows the navigation ───────────────────────────────────────────────────────────
{
  const s = buildSiteSpine(PAGES, NAV);
  eq(paths(s).slice(0, 5), ['/', '/about/', '/about/team/', '/about/history/', '/shop/'],
    '3: the menu order, depth-first — a parent, then its children in the order the menu lists them');
  eq(s.entries.slice(0, 5).map((e) => e.depth), [0, 0, 1, 1, 1], '3: depth is the menu depth (a label-only group still nests its children)');
  eq(s.entries.slice(0, 5).map((e) => e.navLabel), ['Home', 'About', 'Team', 'History', 'Shop'], '3: a nav entry keeps the label the menu shows');
  // reorder the menu → the book reorders with it (the home page still opens it: see 6)
  const nav2 = navMenuOf('Shop /shop | About /about | Home /');
  eq(paths(buildSiteSpine(PAGES, nav2)).slice(0, 3), ['/', '/shop/', '/about/'], '3: reordering the menu reorders the book after its home page');
  // nav items that are not pages of this site are not pages of the book
  eq(paths(s).some((p) => /example\.com|#/.test(p)), false, '3: an external link or a label-only item is not a page');
  const navOff = navMenuOf('Blog /blog | About /about');
  eq(paths(buildSiteSpine([page('/about/')], navOff)), ['/about/'], '3: a nav item with no page behind it (a generated route) is skipped');
}

// ── 4. pages not in the navigation come after it, in a stable order ───────────────────────────
{
  const s = buildSiteSpine(PAGES, NAV);
  eq(paths(s).slice(5), ['/legal/', '/press/'], '4: the pages the menu does not name follow it, by path');
  eq(s.entries.slice(5).map((e) => [e.depth, e.navLabel]), [[0, ''], [0, '']], '4: they sit at depth 0 with no nav label');
  const shuffled = [PAGES[6], PAGES[3], PAGES[0], PAGES[5], PAGES[2], PAGES[4], PAGES[1]];
  eq(buildSiteSpine(shuffled, NAV), s, '4: the caller\'s page order does not change the book');
  // the home page is the root of the hierarchy: first, even when the menu does not name it
  eq(paths(buildSiteSpine(PAGES, navMenuOf('Shop /shop | About /about'))).slice(0, 3), ['/', '/shop/', '/about/'],
    '4: an unnamed home page opens the book (the menu hangs under it)');
  eq(paths(buildSiteSpine([page('/b/'), page('/a/')], navMenuOf('B /b'))), ['/b/', '/a/'], '4: no home page: nothing is invented');
}

// ── 5. matching a nav href to a page ──────────────────────────────────────────────────────────
{
  const cases = ['/', '/about', '/about/', '/rss.xml', '/a/b', '/caf%C3%A9'];
  eq(cases.map(spinePath), cases.map((c) => canonicalPath(decodeURI(c))), '5: a nav href is spelled the way the sitemap spells a page (canonicalPath)');
  eq(['/about#team', '/about/?ref=nav', '/about?x#y'].map(spinePath), ['/about/', '/about/', '/about/'], '5: query and fragment do not make another page');
  eq(['#', '', 'https://example.com/about', '//example.com/x', 'mailto:a@b.c', 'about', '/%E0%A4%A'].map(spinePath), ['', '', '', '', '', '', ''],
    '5: no same-site path (or an undecodable one) → not a page');
  eq(paths(buildSiteSpine([page('/café/'), page('/about/')], navMenuOf('About /about#team | Café /caf%C3%A9'))), ['/about/', '/café/'],
    '5: a fragment link and a percent-encoded link both find their page');
  // the page list's own spelling is normalised the same way, so `/about` and `/about/` are one page
  eq(paths(buildSiteSpine([page('/about'), page('/about/')], [])), ['/about/'], '5: one page, two spellings → one entry');
  eq(buildSiteSpine([page('/x/', { title: 'X' })], []).entries[0], { path: '/x/', depth: 0, navLabel: '', title: 'X' }, '5: an entry\'s whole shape');
  eq(buildSiteSpine(null, null), { entries: [], excluded: [] }, '5: no pages, no nav → an empty book, not a throw');
}

// ── 6. the home page always opens the book ────────────────────────────────────────────────────
{
  // the menu names the home page last: it still opens the book, once, with the menu's label
  const s = buildSiteSpine([page('/'), page('/about/')], navMenuOf('About /about | Home /'));
  eq(paths(s), ['/', '/about/'], '6: a home page the menu names last still opens the book');
  eq(s.entries[0], { path: '/', depth: 0, navLabel: 'Home', title: '' }, '6: it keeps the label the menu gives it, at depth 0');
  eq(paths(s).filter((p) => p === '/').length, 1, '6: its later menu place is not a second entry');
  // nested under another item: still first, still at depth 0, and the item it sat under keeps its place
  const nested = buildSiteSpine([page('/'), page('/about/'), page('/shop/')], navMenuOf(['- About /about', '  - Start /', '- Shop /shop'].join('\n')));
  eq(nested.entries.map((e) => [e.path, e.depth, e.navLabel]), [['/', 0, 'Start'], ['/about/', 0, 'About'], ['/shop/', 0, 'Shop']],
    '6: a home page nested in the menu opens the book at depth 0, with its menu label');

  // a translated book: the caller says which page is this book's home; URLs are not rewritten
  const frPages = [page('/fr/'), page('/fr/about/')];
  const frNav = navMenuOf('About /fr/about');
  eq(paths(buildSiteSpine(frPages, frNav, { home: '/fr/' })), ['/fr/', '/fr/about/'], '6: a locale home opens that locale\'s book');
  eq(paths(buildSiteSpine(frPages, navMenuOf('About /fr/about | Accueil /fr/'), { home: '/fr' })), ['/fr/', '/fr/about/'],
    '6: a locale home named last by the menu, passed in either spelling, still opens the book');
  // end to end with sitetile's own derivations: the sitemap's page URLs and the logo's home link
  const site = { locales: 'en, fr' };
  const urls = contentUrls({ '/content/home.md': '', '/content/about.md': '', '/content/fr/home.md': '', '/content/fr/about.md': '' }, site);
  const fr = urls.filter((u) => u.startsWith('/fr/')).map((u) => page(u));
  const home = localeHomePath({ locales: site.locales, pathname: '/fr/about/' });
  eq([fr.map((p) => p.path), home], [['/fr/', '/fr/about/'], '/fr/'], '6: the sitemap spells the French pages, localeHomePath names their home');
  eq(paths(buildSiteSpine(fr, frNav, { home })), ['/fr/', '/fr/about/'], '6: those two derivations together give the French book its opening page');
  eq(paths(buildSiteSpine(urls.filter((u) => !u.startsWith('/fr/')).map((u) => page(u)), navMenuOf('About /about'),
    { home: localeHomePath({ locales: site.locales, pathname: '/about/' }) })), ['/', '/about/'], '6: the default locale\'s home is `/`');

  // the owner unchecked the home page: it is left out like any page, and nothing else is forced first
  const off = buildSiteSpine([page('/', { book: 'false' }), page('/about/'), page('/shop/')], navMenuOf('Shop /shop | About /about | Home /'));
  eq(paths(off), ['/shop/', '/about/'], '6: an unchecked home page leaves the book; the menu order opens it instead');
  eq(off.excluded, ['/'], '6: the unchecked home page is reported once');
}

// ── 7. the whole-site book starts from the oldest post (reef#2281) ────────────────────────────
// A post is a page the caller passes a `date` string with (parsePost's `date`: '' when the post has
// none). A page with no `date` field is not a post.
const post = (path, date, meta = {}) => ({ path, meta, date });
// shuffle: a fixed permutation (reverse, then odd indexes first), so every run sees the same input
const shuffle = (xs) => { const r = xs.slice().reverse(); return r.filter((_, i) => i % 2).concat(r.filter((_, i) => !(i % 2))); };
{
  const SITE = [
    page('/'), page('/about/'), page('/blog/'), page('/legal/'),
    post('/blog/a-late/', '2025-03-01'), post('/blog/b-early/', '2024-01-05'), post('/blog/c-mid/', '2024-06-30'),
    post('/blog/d-pinned/', '2023-01-01'),
  ];
  const SNAV = navMenuOf('About /about | Blog /blog | Pinned /blog/d-pinned');
  const s = buildSiteSpine(SITE, SNAV);
  eq(paths(s), ['/', '/about/', '/blog/', '/blog/d-pinned/', '/blog/b-early/', '/blog/c-mid/', '/blog/a-late/', '/legal/'],
    '7: after the menu, the posts it does not name run oldest → newest, then the other pages by path');
  eq(paths(s).slice(3, 4), ['/blog/d-pinned/'], '7: a post the menu names keeps its menu place (the menu decides, not the date)');
  eq(buildSiteSpine(shuffle(SITE), SNAV), s, '7: the caller\'s order does not change the book');
  eq(buildSiteSpine(SITE.slice().reverse(), SNAV), s, '7: newest-first input (the blog list\'s order) gives the same book');
  eq(s.entries.slice(4, 7).map((e) => [e.depth, e.navLabel]), [[0, ''], [0, ''], [0, '']], '7: unnamed posts sit at depth 0 with no nav label');
  // a post with no date is still a post: it sits after the dated ones, before the pages that are not posts
  eq(paths(buildSiteSpine([page('/a-page/'), post('/p/a-nodate/', ''), post('/p/c/', '2024-01-01'), post('/p/b-nodate/', 'someday')], [])),
    ['/p/c/', '/p/a-nodate/', '/p/b-nodate/', '/a-page/'], '7: posts with no readable date follow the dated ones, by path; then the other pages');
}
{
  // same instant → by path, whichever order they came in
  const same = [post('/p/z/', '2024-02-02'), post('/p/zz-first/', '2024-02-01'), post('/p/m/', '2024-02-02')];
  eq(paths(buildSiteSpine(same, [])), ['/p/zz-first/', '/p/m/', '/p/z/'], '7: same date → by path');
  eq(paths(buildSiteSpine(shuffle(same), [])), ['/p/zz-first/', '/p/m/', '/p/z/'], '7: same date → by path, whatever the input order');
  // dates are instants, not strings: a string sort puts `2024-1-5` after every `2024-01-…`
  const fmts = [post('/p/a/', '2024-01-05T10:00:00+08:00'), post('/p/b/', '2024-01-05T01:00:00Z'), post('/p/c/', '2024-1-5'), post('/p/d/', '2024-01-04')];
  eq(paths(buildSiteSpine(fmts, [])), ['/p/d/', '/p/c/', '/p/b/', '/p/a/'],
    '7: unpadded dates, a time and a timezone offset sort by the instant they name (date only = 00:00 UTC)');
  eq(paths(buildSiteSpine([post('/p/a/', '2024-01-05T01:00:00Z'), post('/p/b/', '2024-01-05T08:30:00+08:00'), post('/p/c/', '2024-01-04T22:00:00-0500')], [])),
    ['/p/b/', '/p/a/', '/p/c/'], '7: an offset is applied, east and west: 08:30+08:00 is 00:30Z, and 22:00-05:00 is 03:00Z the next day');
  eq(paths(buildSiteSpine([post('/p/a/', '2024-01-05 09:30'), post('/p/b/', '2024-01-05T09:00')], [])), ['/p/b/', '/p/a/'],
    '7: a time with no zone is read as UTC, the same on every machine; a space may separate date and time');
  eq(paths(buildSiteSpine([post('/p/a/', '2024-02-30'), post('/p/b/', '2024-13-01'), post('/p/c/', '2030-01-01'), post('/p/d/', '01/02/2024')], [])),
    ['/p/c/', '/p/a/', '/p/b/', '/p/d/'], '7: an impossible or unknown date is no date: after the dated posts, by path');
  // `book: false`: left out, and reported in the place it would have had
  const off = [post('/p/w/', '2024-09-01', { book: 'false' }), post('/p/x/', '2024-05-01', { book: 'false' }), post('/p/y/', '2024-07-01')];
  const so = buildSiteSpine(off, []);
  eq([paths(so), so.excluded], [['/p/y/'], ['/p/x/', '/p/w/']], '7: unticked posts are reported in their oldest-first place');
  // the contract: `date` is a string or absent; anything else would silently make a post a page
  eq([1704412800000, new Date(0), null, ['2024-01-01']].map((d) => {
    try { buildSiteSpine([post('/p/a/', d)], []); return 'no throw'; } catch (e) { return e instanceof TypeError ? 'TypeError' : e.message; }
  }), ['TypeError', 'TypeError', 'TypeError', 'TypeError'], '7: a `date` that is not a string (or absent) throws');
}

// ── 8. a tag's book runs oldest → newest (reef#2281) ──────────────────────────────────────────
{
  const tagged = (path, date, tags = ['t'], meta = {}) => ({ path, meta, tags, date });
  // the corpus as the site lists it: newest first
  const CORPUS = [tagged('/p/new/', '2025-05-01'), tagged('/p/mid/', '2025-03-01'), tagged('/p/other/', '2025-02-01', ['u']), tagged('/p/old/', '2024-12-31')];
  const s = buildTagSpine(CORPUS, 't');
  eq(paths(s), ['/p/old/', '/p/mid/', '/p/new/'], '8: a tag book opens on its oldest post (the list runs newest first)');
  eq(buildTagSpine(shuffle(CORPUS), 't'), s, '8: the caller\'s order does not change the tag book');
  eq(paths(buildTagSpine([tagged('/p/b/', '2024-01-01'), tagged('/p/nodate/', ''), tagged('/p/a/', '2024-01-01'), tagged('/p/c/', '2023-06-01'), tagged('/p/absent/')], 't')),
    ['/p/c/', '/p/a/', '/p/b/', '/p/absent/', '/p/nodate/'], '8: same date → by path; no date (empty or absent) last, by path');
  const off = buildTagSpine([tagged('/p/new/', '2025-05-01', ['t'], { book: 'false' }), tagged('/p/mid/', '2025-03-01'), tagged('/p/old/', '2024-01-01', ['t'], { book: 'false' })], 't');
  eq([paths(off), off.excluded], [['/p/mid/'], ['/p/old/', '/p/new/']], '8: unticked posts are reported in their oldest-first place');
}

console.log(`\npagetile spine: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
