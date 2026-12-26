// The feed carries the 50 newest posts, newest first.
//   run: node packages/sitetile/feed-newest-50.test.mjs   (globbed into scripts/test.sh)
//
// The first half calls buildFeedBody with parsed posts. The second half builds a two-language site
// and reads the files a visitor gets; it needs the renderer's dependencies and says so without them.

import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { buildSite, RENDERER_SUBPATH } from '../build/index.mjs';
import { FEED_ALIASES, FEED_PATH, feedIcon, feedXml } from './astro/src/lib/feed.mjs';

registerHooks({
  resolve(spec, ctx, next) {
    if (spec === '@sitetile') return { url: new URL('./site-core.js', import.meta.url).href, shortCircuit: true };
    return next(spec, ctx);
  },
});
const { allPosts, feedDescription, feedTitle, listedPosts } = await import('./astro/src/lib/blog.mjs');
const { buildFeedBody } = await import('./astro/src/lib/public-artifacts.mjs');

const ENGINE = fileURLToPath(new URL('../..', import.meta.url));
let passed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message ? e.message : e)); process.exitCode = 1; }
};

const ORIGIN = 'https://example.com';
const META = { title: 'Example', lang: 'en', description: 'Notes & news', 'blog-path': '/journal', 'blog-author': 'Ada', 'blog-unlisted-categories': 'aside' };
const slugOf = (n) => 'p' + String(n).padStart(2, '0');
// Post n is one day newer than post n - 1.
const dayOf = (n) => new Date(Date.UTC(2026, 0, n)).toISOString().slice(0, 10);
const md = (title, date, extra = '') => `---\ntitle: ${title}\n${date ? `date: ${date}\n` : ''}description: About ${title}\n${extra}---\n\nBody of ${title}.\n`;
const range = (n) => Array.from({ length: n }, (_, i) => i + 1);
const corpus = (n) => allPosts(Object.fromEntries(range(n).map((i) => [`/blog/${slugOf(i)}.md`, md(slugOf(i), dayOf(i))])));
const titles = (xml) => [...xml.matchAll(/<item>\s*<title>([^<]*)<\/title>/g)].map((m) => m[1]);
const newestFirst = (from, to) => range(from).slice(to - 1).reverse().map(slugOf);

// The whole document for exactly these posts in exactly this order, written without buildFeedBody.
const documentOf = (posts) => feedXml({
  title: feedTitle(META),
  link: ORIGIN + '/journal',
  description: feedDescription(META),
  language: 'en',
  selfUrl: ORIGIN + FEED_PATH,
  buildDate: new Date(posts[0].date).toUTCString(),
  image: feedIcon(META, ORIGIN),
  items: posts.map((p) => ({ title: p.title, url: `${ORIGIN}/journal/${p.slug}`, description: p.description, date: p.date, author: 'Ada' })),
});

for (const n of [49, 50]) {
  await test(`${n} posts, newest first: every post, in the document's usual bytes`, () => {
    const posts = corpus(n);
    const xml = buildFeedBody(posts, META, ORIGIN);
    assert.deepEqual(titles(xml), newestFirst(n, 1));
    assert.equal(xml, documentOf(posts));
  });
}

await test('51 posts: only the oldest is dropped, and nothing else in the document changes', () => {
  const posts = corpus(51);
  const xml = buildFeedBody(posts, META, ORIGIN);
  assert.deepEqual(titles(xml), newestFirst(51, 2));
  assert.equal(xml, documentOf(posts.slice(0, 50)));
});

await test('posts given in another order come out newest first, and the oldest is the one dropped', () => {
  const posts = corpus(51);
  const given = [...posts].reverse();
  const before = [...given];
  assert.equal(buildFeedBody(given, META, ORIGIN), buildFeedBody(posts, META, ORIGIN));
  assert.deepEqual(titles(buildFeedBody(given, META, ORIGIN)), newestFirst(51, 2));
  assert.deepEqual(given, before, "the caller's list keeps its own order");
});

await test('the order is by instant: an offset counts, a tie keeps the given order, undated posts come last', () => {
  const post = (slug, date) => ({ slug, title: slug, date, description: '' });
  const given = [
    post('undated', ''), post('words', 'Coming soon'),
    post('tie-b', '2026-03-01'), post('tie-a', '2026-03-01T08:00+08:00'),
    post('old', '1950-01-01'),
    post('later-instant', '2026-02-28T23:30:00-03:00'), // the earlier written day, the later instant
  ];
  assert.deepEqual(titles(buildFeedBody(given, META, ORIGIN)), ['later-instant', 'tie-b', 'tie-a', 'old', 'undated', 'words']);
});

await test('undated posts are the first to go when dated posts fill the feed', () => {
  const undated = allPosts({ '/blog/undated.md': md('undated', '') });
  const at = (n) => titles(buildFeedBody([...undated, ...corpus(n)], META, ORIGIN));
  assert.deepEqual(at(49), [...newestFirst(49, 1), 'undated']);
  assert.deepEqual(at(50), newestFirst(50, 1));
});

await test('an unlisted post neither enters the feed nor takes one of the 50 places', () => {
  const hidden = allPosts({ '/blog/hidden.md': md('hidden', '2027-01-01', 'categories: [aside]\n') });
  const listed = listedPosts([...hidden, ...corpus(51)], META);
  assert.deepEqual(titles(buildFeedBody(listed, META, ORIGIN)), newestFirst(51, 2));
});

if (!existsSync(join(ENGINE, RENDERER_SUBPATH, 'node_modules'))) {
  console.log(`  · feed-newest-50 END-TO-END SKIPPED — no ${RENDERER_SUBPATH}/node_modules (run npm install there)`);
} else {
  const work = mkdtempSync(join(tmpdir(), 'feed-newest-50-'));
  const irDir = join(work, 'ir'), outDir = join(work, 'out');
  const write = (rel, body) => {
    mkdirSync(dirname(join(irDir, rel)), { recursive: true });
    writeFileSync(join(irDir, rel), body);
  };
  const home = (lang) => `---\nsitetile-page: home\ntitle: Example\nlang: ${lang}\n---\n\n## Example\n%% sitetile: prose %%\n\nA fixture page.\n`;
  write('_site.md', '---\nbrand: Example\nlocales: en, zh-TW\npackages: lingo, blog\nblog-unlisted-categories: aside\n---\n');
  write('home.md', home('en'));
  write('zh-tw/home.md', home('zh-TW'));
  for (const i of range(51)) {
    write(`posts/${slugOf(i)}.md`, md(slugOf(i), dayOf(i)));
    write(`posts/zh-tw/${slugOf(i)}.md`, md('translated-' + slugOf(i), dayOf(i), 'lang: zh-TW\n'));
  }
  write('posts/hidden.md', md('hidden', '2027-01-01', 'categories: [aside]\n'));
  const built = await buildSite({ irDir, engineDir: ENGINE, outDir, siteUrl: ORIGIN });
  await test('two languages, built: 50 default-language items, no translation, no unlisted post', () => {
    assert.equal(built.code, 0, 'the fixture site did not build');
    const read = (rel) => readFileSync(join(outDir, rel), 'utf8');
    assert.match(read('zh-tw/devlog/p51/index.html'), /translated-p51/, 'the fixture stopped building translations');
    assert.ok(existsSync(join(outDir, 'devlog/p01/index.html')), 'a post outside the feed keeps its page');
    assert.ok(existsSync(join(outDir, 'devlog/hidden/index.html')), 'the unlisted post was built');
    assert.deepEqual(titles(read('rss.xml')), newestFirst(51, 2));
    assert.doesNotMatch(read('rss.xml'), /translated-|zh-tw|hidden/);
  });
  await test('two languages, built: each alias answers with the body of /rss.xml', () => {
    const rules = new Map(readFileSync(join(outDir, '_redirects'), 'utf8').split('\n')
      .map((line) => line.trim().split(/\s+/)).filter((r) => r.length === 3 && r[0][0] === '/').map(([from, to]) => [from, to]));
    for (const alias of [...FEED_ALIASES, '/rss']) {
      assert.ok(!existsSync(join(outDir, alias)), `${alias} has a file of its own`);
      assert.equal(rules.get(alias), FEED_PATH, `${alias} leads to ${FEED_PATH}`);
      assert.deepEqual(titles(readFileSync(join(outDir, rules.get(alias)), 'utf8')), newestFirst(51, 2));
    }
  });
}

console.log(`${process.exitCode ? '✗' : '✓'} feed-newest-50: ${passed} passed`);
