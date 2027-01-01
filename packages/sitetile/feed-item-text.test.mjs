// The text of a feed item: the post's description, else its excerpt, and nothing for a private post.
//   run: node packages/sitetile/feed-item-text.test.mjs   (globbed into scripts/test.sh)
//
// Without a description an item used to arrive in a reader with a title and an empty summary, while
// the same post's list entry showed its excerpt.

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { canReadFeeds, readFeed } from '../../test/lib/read-feed.mjs';

registerHooks({
  resolve(spec, ctx, next) {
    if (spec === '@sitetile') return { url: new URL('./site-core.js', import.meta.url).href, shortCircuit: true };
    return next(spec, ctx);
  },
});
const { allPosts } = await import('./astro/src/lib/blog.mjs');
const { buildFeedBody } = await import('./astro/src/lib/public-artifacts.mjs');

const post = (head, body) => `---\n${head}\n---\n\n${body}\n`;
const posts = allPosts({
  '/blog/described.md': post('title: Described\ndate: 2026-05-04\ndescription: Written by hand.', 'Body of described.'),
  '/blog/plain.md': post('title: Plain\ndate: 2026-05-03', '# A heading\n\nTom & Ada say "x < y" in **bold**.'),
  '/blog/empty.md': post('title: Empty\ndate: 2026-05-02', '![](/img/a.png)'),
  '/blog/members.md': post('title: Members\ndate: 2026-05-01\nvisibility: private\ndescription: SECRET-DESCRIPTION', 'SECRET-BODY words.'),
});
const xml = buildFeedBody(posts, { title: 'Example' }, 'https://example.com');

let passed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message ? e.message : e)); process.exitCode = 1; }
};

test('🔴 a private post gives the feed neither its description nor its body', () => {
  assert.match(xml, /<title>Members<\/title>/, 'control: the item is there');
  assert.doesNotMatch(xml, /SECRET/);
  assert.match(xml.split('<title>Members</title>')[1], /^[\s\S]*?<description><\/description>/);
});

if (!canReadFeeds) {
  console.log('  · feed-item-text PARSED FEED SKIPPED — no packages/sitetile/astro/node_modules (run npm install there)');
} else {
  test('a description wins, a post without one sends its excerpt, a post without words sends nothing', () => {
    assert.deepEqual(Object.fromEntries(readFeed(xml).items.map((i) => [i.title, i.description])), {
      Described: 'Written by hand.',
      Plain: 'Tom & Ada say "x < y" in bold.',
      Empty: '',
      Members: '',
    });
  });
}

console.log(`${process.exitCode ? '✗' : '✓'} feed-item-text: ${passed} passed`);
