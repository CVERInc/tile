// Every site with posts says where its feed is: in the head of each page, and as a link on the blog.
//   run: node packages/sitetile/feed-links.test.mjs   (globbed into scripts/test.sh)
//
// Built sites, read as files. It needs the renderer's dependencies and says so without them.

import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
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

if (!existsSync(join(ENGINE, RENDERER_SUBPATH, 'node_modules'))) {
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
}

console.log(`${process.exitCode ? '✗' : '✓'} feed-links: ${passed} passed`);
