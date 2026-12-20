// Run under UTC, Pacific/Kiritimati and America/Adak to exercise both sides of midnight.
import '../../test/lib/test-tmp.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { entryDateHtml } from '../emit/entry-date.mjs';
import { listMarkdownBody } from './astro/src/lib/agent-markdown.mjs';
import { feedXml, latestBuildDate } from './astro/src/lib/feed.mjs';
import { isoDay } from './astro/src/lib/sitemap.mjs';
import { settleTagCase } from './astro/src/lib/tag-identity.mjs';
import { pageGraph } from './astro/src/lib/structured-data.mjs';

registerHooks({
  resolve(spec, ctx, next) {
    if (spec === '@sitetile') return { url: new URL('./site-core.js', import.meta.url).href, shortCircuit: true };
    return next(spec, ctx);
  },
});
const { allPosts, parsePost, groupByArchive, postUrl, searchIndex, fmtDate, carouselPostDate, dateBadgeParts } =
  await import('./astro/src/lib/blog.mjs');

const here = fileURLToPath(new URL('.', import.meta.url));
const needsRenderer = { skip: !existsSync(join(here, 'astro/node_modules')) && 'requires the renderer dependencies' };

const article = (datePublished) => pageGraph({ kind: 'article', siteName: 'Example', datePublished });
function omitted(date) {
  const items = [{ date }];
  assert.equal(isoDay(date), '');
  assert.equal(latestBuildDate(items), '');
  assert.doesNotMatch(feedXml({ items }), /<pubDate>/);
  assert.ok(!('datePublished' in article(date)));
}

test('dates are strings or Date objects, never coerced numbers, arrays or booleans', () => {
  for (const date of [2026, 0, true, false, ['2026-03-01'], {}, null, undefined, new Date(NaN)]) omitted(date);
  assert.equal(isoDay(new Date(0)), '1970-01-01');
});

test('missing and empty dates cannot move the latest item to the epoch', () => {
  const items = [null, {}, ...[null, '', '  ', false, 0].map((date) => ({ date }))];
  assert.equal(latestBuildDate(items), '');
  assert.equal(latestBuildDate([...items, { date: '1969-12-31' }]), 'Wed, 31 Dec 1969 00:00:00 GMT');
});

test('years must stay in 0001 through 9999 before and after applying an offset', () => {
  for (const date of ['0000-01-01', '-000001-01-01', '+010000-01-01', '10000-01-01',
    new Date('0000-01-01'), new Date('+010000-01-01'), '9999-12-31T23:59:00-03:00']) omitted(date);
  for (const day of ['0001-01-01', '0099-12-31', '9999-12-31']) {
    assert.equal(isoDay(day), day);
    assert.equal(isoDay(latestBuildDate([{ date: day }])), day);
  }
});

test('complete dates without a zone use the written day and UTC clock everywhere', () => {
  for (const date of ['2024-02-29', '2024/2/29', '02/29/2024', '29/02/2024', 'February 29, 2024', '29 Feb 2024',
    '2024-02-29T00:01', '2024-02-29 23:59:00']) {
    assert.equal(isoDay(date), '2024-02-29');
    assert.equal(fmtDate(date, 'ymd-slash'), '2024/02/29');
    assert.equal(fmtDate(date, undefined, 'en'), 'February 29, 2024');
    assert.equal(carouselPostDate(date), '24/2/29');
    assert.equal(dateBadgeParts(date, 'en').day, '29');
    assert.match(entryDateHtml(date, { badge: true }), /bl-date-day">29</);
    assert.match(entryDateHtml(date, { format: 'ymd-slash' }), />2024\/02\/29</);
  }
  assert.equal(latestBuildDate([{ date: '2024/2/29' }]), 'Thu, 29 Feb 2024 00:00:00 GMT');
  assert.equal(latestBuildDate([{ date: '2024-02-29T23:59' }]), 'Thu, 29 Feb 2024 23:59:00 GMT');
});

test('a calendar day can be absent from the local time zone', () => {
  // Pacific/Kiritimati skipped this entire day.
  const day = '1994-12-31';
  assert.equal(fmtDate(day, 'ymd-slash'), '1994/12/31');
  assert.equal(fmtDate(day, undefined, 'en'), 'December 31, 1994');
  assert.match(entryDateHtml(day, { badge: true }), /bl-date-day">31</);
});

test('an explicit offset preserves the written day and the RSS instant', () => {
  const date = '2024-03-01T00:30:45+02:00';
  assert.equal(isoDay(date), '2024-03-01');
  assert.equal(isoDay('Thu, 29 Feb 2024 22:30:45 GMT'), '2024-02-29');
  assert.equal(article(date).datePublished, '2024-03-01');
  const items = [{ date }, { date: new Date('2024-02-29T12:00Z') }];
  assert.equal(latestBuildDate(items), 'Thu, 29 Feb 2024 22:30:45 GMT');
  assert.match(feedXml({ items }), /<pubDate>Thu, 29 Feb 2024 22:30:45 GMT<\/pubDate>/);
});

test('partials, ambiguous numbers, impossible days and trailing text never supply a day', () => {
  for (const date of ['2026', '2026-12', '20261201', '5', '12.5', '12/01/2026', 'March 2026',
    '2023-02-29', '2024-04-31', '2024-00-12', 'Fri, 29 Feb 2024 22:30:45 GMT', '2024-02-02 extra', '2024-01-01\n',
    '2024-02-29T24:00', '2024-02-29T12:00+24:00', '2025-03-45 12:00']) omitted(date);
});

test('machine fields omit free text while a plain list can display it', () => {
  const post = { title: 'Post', slug: 'post', href: '/post', date: 'Draft <soon>' };
  assert.ok(!('datePublished' in article(post.date)));
  assert.equal(searchIndex([post])[0].d, '');
  assert.equal(listMarkdownBody({ items: [post] }), '- [Post](/post)');
  assert.equal(entryDateHtml(post.date, {}), '<time class="bl-date">Draft &lt;soon&gt;</time>');
});

test('unusable dates yield neither a badge nor a carousel date', () => {
  for (const date of ['later', '2024-02', '2024-02-31', 2024, null, new Date(NaN)]) {
    assert.equal(entryDateHtml(date, { badge: true }), '');
    assert.equal(carouselPostDate(date, { 'blog-date-format': 'ymd-slash' }), '');
    assert.equal(carouselPostDate(date), '');
  }
});

test('archive groups require complete days but URL tokens follow the original spelling', () => {
  const pattern = { 'blog-url-pattern': '/%year%/%monthnum%/%day%/%hour%/%postname%' };
  const stamp = new Date('2024-03-01T07:00:00+08:00');
  const cases = [
    ['2025-03', '/post'],
    ['2025-03-45 12:00', '/2025/03/45/12/post'],
    ['March 1, 2024', '/post'],
    ['2024-02-29T23:30:00-03:00', '/2024/02/29/23/post'],
    ['2024-03-01T07:00:00+08:00', '/2024/03/01/07/post'],
    ['2024-3-1 7:00', '/2024/03/01/07/post'],
    // A Date string has a local clock but no leading year-month-day.
    [stamp, `/${String(stamp.getHours()).padStart(2, '0')}/post`],
  ];
  for (const [date, url] of cases) {
    const post = { date, slug: 'post' };
    assert.equal(postUrl(post, pattern), url);
    assert.equal(postUrl(post, { 'blog-url-pattern': '/news/%postname%' }), '/news/post');
  }
  const posts = cases.map(([date]) => ({ date, slug: 'post' }));
  assert.deepEqual(groupByArchive(posts).map((y) => [y.year, y.count]), [['2024', 4]]);
});

test('cards, archive groups and search filters use the written day across UTC boundaries', () => {
  for (const [date, day] of [
    ['2024-02-29T23:30:00-03:00', '2024-02-29'],
    ['2024-03-01T07:00:00+08:00', '2024-03-01'],
    ['2025-01-01 00:01+0800', '2025-01-01'],
    ['December 31, 2024 23:59-03:00', '2024-12-31'],
    [new Date('2024-03-01T07:00:00+08:00'), '2024-02-29'],
  ]) {
    const [year, month, number] = day.split('-');
    const posts = [{ date, slug: 'post', title: 'Post', href: '/post' }];
    assert.equal(isoDay(date), day);
    assert.equal(article(date).datePublished, day);
    assert.equal(searchIndex(posts)[0].d, day);
    assert.equal(listMarkdownBody({ items: posts }), `- [Post](/post) — ${day}`);
    assert.deepEqual(groupByArchive(posts).map((y) => [y.year, y.months[0].month]), [[year, month]]);
    assert.equal(fmtDate(date, 'ymd-slash'), day.replaceAll('-', '/'));
    assert.equal(carouselPostDate(date), `${year.slice(2)}/${+month}/${+number}`);
    assert.equal(dateBadgeParts(date, 'en').day, String(+number));
    for (const spec of [{ badge: true }, { format: 'ymd-slash' }, { format: 'intl', tag: 'en' }]) {
      assert.equal(entryDateHtml(date, spec), entryDateHtml(day, spec));
    }
  }
});

test('tag spelling ties respect the same date groups as the list', () => {
  for (const [a, b] of [['2024-02-29', '29 Feb 2024'], ['later', 'unknown']]) {
    const posts = [{ date: a, tags: ['News'] }, { date: b, tags: ['news'] }];
    settleTagCase({ posts, listed: posts, tagRoot: '/tag' });
    assert.deepEqual(posts.map((p) => p.tags), [['News'], ['News']]);
  }
});

test('dates sort newest first with equal and missing dates in glob order', needsRenderer, () => {
  const dates = { z: 'later', older: 'December 31, 2023', b: '', a: 'unknown', newest: '2024-01-02',
    same: 'January 2, 2024', early: '0001-01-01', partial: '2026' };
  const glob = Object.fromEntries(Object.entries(dates).map(([slug, date]) =>
    [slug + '.md', `---\ndate: ${date}\n---\nBody.\n`]));
  assert.deepEqual(allPosts(glob).map((p) => p.slug), ['newest', 'same', 'older', 'early', 'z', 'b', 'a', 'partial']);
});

test('post frontmatter keeps explicit line breaks for validation and unquotes single lines', needsRenderer, () => {
  const read = (field) => parsePost('post', `---\n${field}\n---\nBody.\n`).date;
  assert.equal(isoDay(read('date: |+\n  2026-03-05')), '');
  assert.equal(isoDay(read('pubDate: "2026-03-05"')), '2026-03-05');
  assert.equal(isoDay(read("date: '2026-03-05'")), '2026-03-05');
});

test('rendered posts and archives', needsRenderer, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'post-dates-'));
  const ir = join(dir, 'ir'), out = join(dir, 'out');
  mkdirSync(join(ir, 'posts'), { recursive: true });
  const settings = ['brand: Example', 'lang: en', 'packages: blog', 'blog-date-routes: true', 'blog-search: true', 'blog-date-format: cjk-badge'];
  const build = (related, dest) => {
    writeFileSync(join(ir, '_site.md'), ['---', ...settings, 'blog-related: ' + related, '---', ''].join('\n'));
    execFileSync(process.execPath, [join(here, '../build/cli.mjs'), ir, dest], { stdio: 'pipe' });
  };
  writeFileSync(join(ir, 'home.md'), '---\nsitetile-page: home\ntitle: Home\n---\n');
  const dates = { full: '2024-02-29', text: 'Coming soon', partial: '2031-07', broken: '|\n  2029-01-01\n  later',
    named: 'March 1, 2024', offset: '2024-12-31T23:30:00-03:00', impossible: '2024-02-31' };
  for (const [slug, date] of Object.entries(dates)) {
    writeFileSync(join(ir, 'posts', slug + '.md'), `---\ntitle: ${slug}\ndate: ${date}\ntags: [${['full', 'text'].includes(slug) ? 'pair' : 'others'}]\n---\nBody.\n`);
  }
  build(0, out);
  const read = (file) => readFileSync(join(out, file), 'utf8');
  const page = (slug) => read('devlog/' + slug + '/index.html');
  await t.test('a multiline date keeps its post in the sitemap without a lastmod', () => {
    assert.match(read('sitemap.xml'), /\/devlog\/broken\/<\/loc>\s*<\/url>/);
  });
  await t.test('the head includes only validated days in both metadata formats', () => {
    for (const slug of ['text', 'partial', 'broken', 'impossible']) {
      assert.doesNotMatch(page(slug), /article:published_time|datePublished/);
    }
    assert.match(page('named'), /property="article:published_time" content="2024-03-01"/);
    assert.match(page('named'), /"datePublished":"2024-03-01"/);
  });
  await t.test('the sitemap and feed date only the complete posts', () => {
    const sitemap = read('sitemap.xml'), rss = read('rss.xml');
    assert.equal((sitemap.match(/<lastmod>/g) || []).length, 3);
    assert.equal((rss.match(/<item>/g) || []).length, Object.keys(dates).length);
    assert.equal((rss.match(/<pubDate>/g) || []).length, 3);
    assert.match(rss, /<lastBuildDate>Wed, 01 Jan 2025 02:30:00 GMT<\/lastBuildDate>/);
  });
  await t.test('an offset crossing New Year keeps the post in its written year and month', () => {
    for (const path of ['2024', '2024/12', 'devlog']) {
      assert.match(read(path + '/index.html'), /data-ym="2024-12">\s*<a [^>]*href="\/devlog\/offset"/);
    }
    assert.ok(!existsSync(join(out, '2025')));
    assert.match(page('offset'), /<time class="bl-date">December 31, 2024<\/time>/);
    assert.match(page('offset'), /property="article:published_time" content="2024-12-31"/);
    assert.match(page('offset'), /"datePublished":"2024-12-31"/);
    assert.equal(JSON.parse(read('search-index.json')).find((p) => p.u === '/devlog/offset').d, '2024-12-31');
    assert.match(read('sitemap.xml'), /\/devlog\/offset\/<\/loc>\s*<lastmod>2024-12-31<\/lastmod>/);
    assert.match(read('rss.xml'), /<pubDate>Wed, 01 Jan 2025 02:30:00 GMT<\/pubDate>/);
  });
  await t.test('both card layouts keep visible text and omit invalid datetime attributes', () => {
    assert.match(page('full'), /<time>Coming soon<\/time>/);
    assert.match(page('text'), /<time datetime="2024-02-29">/);
    const related = join(dir, 'related');
    build(3, related);
    const html = readFileSync(join(related, 'devlog/full/index.html'), 'utf8');
    assert.match(html, /bl-related/);
    assert.match(html, /<time>Coming soon<\/time>/);
  });
  await t.test('only valid months get routes, members and filter keys', () => {
    for (const year of ['2029', '2031']) assert.ok(!existsSync(join(out, year)));
    assert.match(read('2024/03/index.html'), /href="\/devlog\/named"/);
    assert.doesNotMatch(read('2024/02/index.html'), /href="\/devlog\/impossible"/);
    assert.doesNotMatch(read('devlog/index.html'), /data-ym="2031-07"|bl-date-day"><\/span>/);
  });
});
