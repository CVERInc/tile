// Every site with posts says where its feed is: in the head of each page, and as a link on the blog.
// A language with posts of its own has its own feed, and its pages name that one.
//   run: node packages/sitetile/feed-links.test.mjs   (globbed into scripts/test.sh)
//
// Built sites, read as files. It needs the renderer's dependencies and says so without them.

import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { canReadFeeds, readFeed } from '../../test/lib/read-feed.mjs';
import { buildSite, RENDERER_SUBPATH } from '../build/index.mjs';

const ENGINE = fileURLToPath(new URL('../..', import.meta.url));
const ORIGIN = 'https://example.com';
let passed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message ? e.message : e)); process.exitCode = 1; }
};

const page = (title, extra = '') => `---\nsitetile-page: x\ntitle: ${title}\n${extra}---\n\n## ${title}\n%% sitetile: prose %%\n\nA fixture page.\n`;
const post = (title, n, extra = '') => `---\ntitle: ${title}\ndate: 2026-05-0${n}\ntags: [notes]\n${extra}---\n\nBody of ${title}.\n`;

// The head's feed link, and the blog's own one. Each list holds every match, so one too many shows.
const headFeeds = (html) => [...html.split('</head>')[0].matchAll(/<link rel="alternate" type="application\/rss\+xml"[^>]*? href="([^"]*)"/g)].map((m) => m[1]);
const blogFeeds = (html) => [...html.matchAll(/<a class="bl-rss" href="([^"]*)"/g)].map((m) => m[1]);

if (!canReadFeeds) {
  console.log(`  · feed-links SKIPPED — no ${RENDERER_SUBPATH}/node_modules (run npm install there)`);
} else {
  const work = mkdtempSync(join(tmpdir(), 'feed-links-'));
  const build = async (name, files) => {
    const irDir = join(work, name, 'ir'), outDir = join(work, name, 'out');
    for (const [rel, body] of Object.entries(files)) {
      mkdirSync(dirname(join(irDir, rel)), { recursive: true });
      writeFileSync(join(irDir, rel), body);
    }
    const built = await buildSite({ irDir, engineDir: ENGINE, outDir, siteUrl: ORIGIN });
    assert.equal(built.code, 0, `the ${name} fixture did not build`);
    return { has: (rel) => existsSync(join(outDir, rel)), read: (rel) => readFileSync(join(outDir, rel), 'utf8') };
  };

  // Posts at the site's root, and no `packages: blog`: the posts alone make it a blog.
  const root = await build('root', {
    '_site.md': '---\ntitle: Example\nblog-path: /\nblog-page-size: 2\n---\n',
    'home.md': page('Example'),
    'about.md': page('About'),
    'posts/one.md': post('One', 1), 'posts/two.md': post('Two', 2), 'posts/three.md': post('Three', 3),
  });
  test('posts without `packages: blog`: every page names the feed in its head, once', () => {
    for (const rel of ['index.html', 'page/2/index.html', 'about/index.html', 'one/index.html']) {
      assert.deepEqual(headFeeds(root.read(rel)), [`${ORIGIN}/rss.xml`], rel);
    }
  });
  test('a blog at the root links its feed on its first page, after the list, and still on the next one', () => {
    const home = root.read('index.html');
    assert.deepEqual(blogFeeds(home), ['/rss.xml']);
    assert.ok(home.indexOf('class="bl-rss"') > home.indexOf('class="bl-pager"'), 'after the pager');
    assert.ok(!home.includes('class="bl-head"'), 'the home still has no archive heading');
    assert.deepEqual(blogFeeds(root.read('page/2/index.html')), ['/rss.xml']);
  });

  const none = await build('none', { '_site.md': '---\ntitle: Example\n---\n', 'home.md': page('Example') });
  test('a site without posts names no feed', () => {
    assert.deepEqual(headFeeds(none.read('index.html')), []);
    assert.deepEqual(blogFeeds(none.read('index.html')), []);
  });

  // Three languages: posts in two of them, pages only in the third.
  const isoDay = (n) => new Date(Date.UTC(2026, 0, n)).toISOString().slice(0, 10);
  const dated = (title, n, extra = '') => `---\ntitle: ${title}\ndate: ${isoDay(n)}\ntags: [notes]\n${extra}---\n\nBody of ${title}.\n`;
  const many = Array.from({ length: 51 }, (_, i) => i + 1);
  const two = await build('languages', {
    '_site.md': '---\ntitle: Example\nlocales: en, zh-TW, fr-FR\npackages: lingo, blog\nblog-tag-routes: true\nblog-page-size: 10\nblog-author: Ada\nblog-unlisted-categories: aside\n---\n',
    'home.md': page('Example', 'lang: en\n'),
    'zh-tw/_site.md': '---\ntitle: 範例\nblog-title: 筆記\n---\n',
    'zh-tw/home.md': page('範例', 'lang: zh-TW\n'),
    'fr-fr/home.md': page('Exemple', 'lang: fr-FR\n'),
    'posts/members.md': dated('Members', 60, 'visibility: private\ndescription: HIDDEN-EN\n'),
    'posts/aside.md': dated('Aside', 61, 'categories: [aside]\n'),
    'posts/p1.md': dated('First', 1),
    'posts/zh-tw/colon.md': dated('Notes: part two', 2, 'layout: post\n'),   // not strict YAML, and a key Astro's own Markdown acts on
    'posts/zh-tw/members.md': dated('會員', 60, 'description: HIDDEN-ZH\n'),   // private by its English original
    'posts/zh-tw/aside.md': dated('旁白', 61),                                   // unlisted by its English original
    ...Object.fromEntries(many.map((n) => [`posts/zh-tw/p${n}.md`, dated(`第${n}篇`, n)])),
  });
  const EN = `${ORIGIN}/rss.xml`, ZH = `${ORIGIN}/zh-tw/rss.xml`;
  test('a language with posts has a feed: its own newest 50, its own address, its own language', () => {
    const feed = readFeed(two.read('zh-tw/rss.xml'));
    assert.equal(feed.self, ZH);
    assert.equal(feed.channel.language, 'zh-Hant');
    assert.equal(feed.channel.link, `${ORIGIN}/zh-tw/devlog`);
    assert.deepEqual(feed.items.map((i) => i.title), ['會員', ...many.slice(2).reverse().map((n) => `第${n}篇`)]);
    assert.equal(feed.items[1].link, `${ORIGIN}/zh-tw/devlog/p51`);
    assert.equal(feed.items[1].description, 'Body of 第51篇.');
  });
  test('🔴 a translation of a private post gives its feed no text, and an unlisted one is not in it', () => {
    const xml = two.read('zh-tw/rss.xml');
    assert.equal(readFeed(xml).items[0].description, '');
    assert.doesNotMatch(xml, /HIDDEN|Body of 會員|旁白|aside/);
  });
  test('the default language keeps its feed, with no translation in it', () => {
    const feed = readFeed(two.read('rss.xml'));
    assert.equal(feed.self, EN);
    assert.deepEqual(feed.items.map((i) => i.title), ['Members', 'First']);
    assert.ok(!two.read('rss.xml').includes('HIDDEN'));
  });
  test('each page names the feed of its own language, in the head and on the blog', () => {
    for (const [rel, want] of [
      ['index.html', EN], ['devlog/index.html', EN], ['devlog/p1/index.html', EN], ['tag/notes/index.html', EN],
      ['zh-tw/index.html', ZH], ['zh-tw/devlog/index.html', ZH], ['zh-tw/devlog/page/2/index.html', ZH],
      ['zh-tw/devlog/p1/index.html', ZH], ['zh-tw/tag/notes/index.html', ZH], ['zh-tw/language/index.html', ZH],
    ]) assert.deepEqual(headFeeds(two.read(rel)), [want], rel);
    for (const rel of ['devlog/index.html', 'tag/notes/index.html']) assert.deepEqual(blogFeeds(two.read(rel)), ['/rss.xml'], rel);
    for (const rel of ['zh-tw/devlog/index.html', 'zh-tw/devlog/page/2/index.html', 'zh-tw/tag/notes/index.html']) {
      assert.deepEqual(blogFeeds(two.read(rel)), ['/zh-tw/rss.xml'], rel);
    }
  });
  test('🔴 a translation whose front matter is not strict YAML still builds, with its title', () => {
    assert.match(two.read('zh-tw/devlog/colon/index.html'), /<h1[^>]*>Notes: part two<\/h1>/);
  });
  test('a language without posts has no feed of its own, and its pages name the site\'s', () => {
    assert.ok(!two.has('fr-fr/rss.xml'));
    assert.deepEqual(headFeeds(two.read('fr-fr/index.html')), [EN]);
  });

  // Posts in a translation only, and no `packages: blog`: this renderer builds no blog pages here.
  const alone = await build('translation-only', {
    '_site.md': '---\ntitle: Example\nlocales: en, zh-TW\npackages: lingo\n---\n',
    'home.md': page('Example', 'lang: en\n'),
    'zh-tw/home.md': page('範例', 'lang: zh-TW\n'),
    'posts/zh-tw/p1.md': dated('第一篇', 1),
  });
  test('a site whose blog pages are not built has no language feed, and names none', () => {
    assert.ok(!alone.has('zh-tw/devlog/p1/index.html') && !alone.has('zh-tw/rss.xml'));
    assert.deepEqual(headFeeds(alone.read('zh-tw/index.html')), []);
  });
}

console.log(`${process.exitCode ? '✗' : '✓'} feed-links: ${passed} passed`);
