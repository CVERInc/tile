// Blog archive pages carry the same sidebar as the blog index and the post pages.
//   run: node packages/sitetile/blog-archive-sidebar-parity.test.mjs   (globbed into scripts/test.sh)
//   refresh the golden (only when the index or post sidebar is MEANT to change):
//     BLOG_ARCHIVE_SIDEBAR_GOLDEN=write node packages/sitetile/blog-archive-sidebar-parity.test.mjs
//
// THE GAP: a blog with `blog-sidebar` and `blog-category-sidebar` showed the category list and the
// tag cloud on its index (BlogIndexView) and on its posts (PostView), but its category, tag, month
// and label archives (ArchiveView, and the label route's own copy) showed only search + recent +
// archive. The rail was written out four times and two copies had lost two widgets. A source blog
// shows one sidebar on every page; a reader moving from the index to a category lost the very list
// they had just clicked.
//
// Three promises, three halves:
//   · PARITY — on each archive page the whole <aside> equals the index's, byte for byte (same
//     widgets, same order, same content: the rail describes the site, not the page).
//   · GATING — a category-only site gets a category-only rail everywhere; a site with no sidebar
//     keys gets no rail anywhere.
//   · UNCHANGED — the index and post pages render byte-for-byte what they rendered before the
//     rail was shared (a golden captured from the renderer BEFORE this change).
//
// And a fourth, reef#4130 — FREE CONTENT. A site may write its own blocks into the rail (a photo, a
// line about working together, contact links): `blog-sidebar-blocks` sits above the fixed widgets,
// `blog-sidebar-blocks-after` below them. The value is Markdown; a line holding only `---` ends a
// block; a block whose first line is a heading of any level (`# Title`, `## Title`, …) gets that as
// its title, in plain text. The same three promises
// hold for them: the blocks are on every page the rail is on and identical there, they never turn a
// rail on by themselves, and a site that writes neither key renders the bytes it rendered before.
import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { RENDERER_SUBPATH } from '../build/index.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ENGINE = fileURLToPath(new URL('../..', import.meta.url));
const ASTRO = join(ENGINE, RENDERER_SUBPATH);
const GOLDEN = join(HERE, 'fixtures', 'blog-archive-sidebar');

let passed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message ? e.message : e)); process.exitCode = 1; }
};

// Five posts over two categories and four tags, two months. Unpaginated, so the index's tag cloud
// (the tags of the posts on its page) is the whole site's — the archive rail must match it exactly.
const POSTS = [
  ['seed-trays', '2026-03-20', 'garden', 'seeds, spring'],
  ['bread-starter', '2026-03-12', 'kitchen', 'baking'],
  ['raised-beds', '2026-03-03', 'garden', 'spring, tools'],
  ['rye-loaf', '2026-02-18', 'kitchen', 'baking, seeds'],
  ['pruning', '2026-02-02', 'garden', 'tools'],
];
const posts = Object.fromEntries(POSTS.map(([slug, date, cat, tags]) =>
  [`posts/${slug}.md`, `---\ntitle: ${slug.replace(/-/g, ' ')}\ndate: ${date}\ncategories: [${cat}]\ntags: [${tags}]\n---\nBody of ${slug}.\n`]));
const home = '---\nsitetile-page: home\ntitle: Home\n---\n\n## Home\n%% sitetile: prose %%\n\nBody.\n';
const SITE = (lines) => `---\nbrand: Sidebar Test\nlang: en\n${lines.join('\n')}\n---\n`;
const ROUTES = ['packages: blog', 'blog-title: Field Notes', 'blog-category-routes: true', 'blog-tag-routes: true',
  'blog-date-routes: true', 'blog-label-routes: true'];
const CATEGORIES = ['blog-category-sidebar: true', 'blog-category-title: Topics',
  "blog-categories: 'Garden|3|/category/garden || Kitchen|2|/category/kitchen || All Posts|5|/devlog'"];
const SITES = {
  full: { '_site.md': SITE([...ROUTES, ...CATEGORIES, 'blog-sidebar: true', 'blog-post-sidebar: right', 'blog-search: true']), 'home.md': home, ...posts },
  catonly: { '_site.md': SITE([...ROUTES, ...CATEGORIES, 'blog-post-sidebar: right']), 'home.md': home, ...posts },
  none: { '_site.md': SITE([...ROUTES, "blog-categories: 'Garden|3|/category/garden'"]), 'home.md': home, ...posts },
  // The post rail's opt-in related widget, filled: pins the one slot only a post rail has.
  related: { '_site.md': SITE([...ROUTES, ...CATEGORIES, 'blog-sidebar: true', 'blog-post-sidebar: left', 'blog-sidebar-related: true']), 'home.md': home, ...posts },
};
// reef#4130 — free content. Two blocks above the fixed widgets and two below: an untitled picture, a
// titled block with a mail link, a phone link and a link the engine must refuse, a titled link, and
// an untitled line. The separators are written both ways (with and without blank lines around them).
// 🔴 These lines go FIRST in the frontmatter: the indented `---` must not end it, and if it did
// every key after them (the routes, the sidebar switches) would be lost and every test would say so.
const BLOCKS = [
  'blog-sidebar-blocks: |',
  '  ![Portrait of the author](/img/portrait.jpg)',
  '',
  '  ---',
  '',
  '  ## Work with me',
  '  Write to [the studio](mailto:studio@example.com) or call [555-0100](tel:+15550100).',
  '  Not a [refused link](javascript:void).',
  'blog-sidebar-blocks-after: |',
  '  ## Elsewhere',
  '  [The newsletter](https://example.com/news)',
  '  ---',
  '  Thanks for reading.',
];
const FULL = ['blog-sidebar: true', 'blog-post-sidebar: right', 'blog-search: true'];
Object.assign(SITES, {
  blocks: { '_site.md': SITE([...BLOCKS, ...ROUTES, ...CATEGORIES, ...FULL]), 'home.md': home, ...posts },
  blocksCat: { '_site.md': SITE([...BLOCKS, ...ROUTES, ...CATEGORIES, 'blog-post-sidebar: right']), 'home.md': home, ...posts },
  // No sidebar switch at all — the `none` site plus the two keys.
  blocksNone: { '_site.md': SITE([...BLOCKS, ...ROUTES, "blog-categories: 'Garden|3|/category/garden'"]), 'home.md': home, ...posts },
  // The `full` site plus both keys, written and holding nothing: blank lines and separators only.
  blocksEmpty: { '_site.md': SITE(['blog-sidebar-blocks: |', '  ---', '', '  ---', 'blog-sidebar-blocks-after: |', '', '  ---', ...ROUTES, ...CATEGORIES, ...FULL]), 'home.md': home, ...posts },
  // Two languages. The Japanese edition's own `ja-jp/_site.md` replaces the block above the widgets
  // and says nothing about the one below, which it therefore inherits.
  blocksLocale: {
    '_site.md': SITE(['blog-sidebar-blocks: |', '  ## Hello', '  Written in English.', 'blog-sidebar-blocks-after: |', '  Shared closing line.',
      'locales: en, ja-JP', 'packages: lingo, blog', 'blog-title: Field Notes', 'blog-sidebar: true']),
    'ja-jp/_site.md': '---\nblog-sidebar-blocks: |\n  ## こんにちは\n  日本語で書きました。\n---\n',
    'home.md': home,
    'ja-jp/home.md': '---\nsitetile-page: home\ntitle: ホーム\nlang: ja-JP\n---\n\n## ホーム\n%% sitetile: prose %%\n\n本文。\n',
    'posts/p1.md': '---\ntitle: P1\ndate: 2026-01-02\ntags: [crane]\n---\nBody text.\n',
    'posts/ja-jp/p1.md': '---\ntitle: 折り鶴一\ndate: 2026-01-02\ntags: [crane]\n---\n本文。\n',
  },
});
// reef#4130 fix round — HEADING LEVELS. A block's title is the rail's <h3>; nothing a block's own
// content writes may sit above it. Inside a body the shallowest heading written becomes <h4> and
// the deeper ones follow, stopping at <h6> — with or without a title. So the rail never emits an
// <h1> (the page has exactly one, its own) or an <h2>.
// THE TITLE is a block's first line when that line is a heading of ANY level, and it is plain text
// (blog-sidebar-block-title.test.mjs has the whole rule; here it is drawn on real pages).
const HEADING_BLOCKS = [
  'blog-sidebar-blocks: |',
  '  # Shouted first line',   // a first-line heading of any level is the title
  '  Under it.',
  '  ---',
  '  ## Title A',             // the title
  '  ## Second B',            // a second `## ` is body: the shallowest there
  '  Text.',
  '',                         // a `#` line straight under a paragraph line joins that paragraph
  '  ### Deeper C',
  '  ---',
  '  ## Deep title',
  '  ### deep',               // already below the title, and still the body's shallowest
  '  ---',
  '  ## With a shout',
  '  Text.',
  '',
  '  # X in the body',
  '',
  '  ###### six',             // 1 → 4 is three steps; 6 + 3 stops at 6
  'blog-sidebar-blocks-after: |',
  '  No title here.',
  '',
  '  ### Small',
  '',
  '  ##### Smaller',          // 3 → 4 is one step; 5 → 6
  '  ---',
  '  A line first, so the heading under it is body.',
  '',
  '  ##### Only a deep one',  // the shallowest becomes <h4> from below too
  '  ---',
  '  ```',
  '  # not a heading',
  '  <h1>code</h1>',
  '  ```',
  '  <h2>typed, not markup</h2>',
  '  ---',
  '  # **Loud** [link](https://example.com/x) <b>raw</b>',  // a title is plain text
  '  Under the loud title.',
];
// Pagination and authors: two posts a page, so the index, the garden category and one author each
// run to a second page.
const AUTHORS = { 'seed-trays': 'ana', 'bread-starter': 'ben', 'raised-beds': 'ana', 'rye-loaf': 'ben', pruning: 'ana' };
const authoredPosts = Object.fromEntries(Object.entries(posts).map(([rel, body]) =>
  [rel, body.replace('\ndate:', `\nauthor: ${AUTHORS[rel.slice(6, -3)]}\ndate:`)]));
Object.assign(SITES, {
  blocksHeadings: { '_site.md': SITE([...HEADING_BLOCKS, ...ROUTES, ...CATEGORIES, ...FULL]), 'home.md': home, ...posts },
  blocksPaged: { '_site.md': SITE([...BLOCKS, ...ROUTES, ...CATEGORIES, ...FULL, 'blog-page-size: 2', 'blog-author-routes: true']), 'home.md': home, ...authoredPosts },
});
const INDEX = 'devlog/index.html';
const POST = 'devlog/raised-beds/index.html';
const ARCHIVES = ['category/garden/index.html', 'category/kitchen/index.html', 'tag/spring/index.html',
  '2026/03/index.html', '2026/index.html', 'search/label/baking/index.html'];
const GOLDEN_PAGES = { full: [INDEX, POST], catonly: [INDEX, POST], none: [INDEX, POST], related: [INDEX, POST] };
const goldenName = (site, rel) => `${site}__${rel.replace(/\/index\.html$/, '').replace(/\//g, '__')}.html`;

// The rail: the one <aside class="bl-sidebar…"> on the page (none of its widgets nest an aside).
const rails = (html) => html.match(/<aside class="bl-sidebar[^"]*"[^>]*>[\s\S]*?<\/aside>/g) || [];
const rail = (html, what) => {
  const all = rails(html);
  assert.equal(all.length, 1, `${what}: expected exactly one sidebar, found ${all.length}`);
  return all[0];
};
// Each widget's own name: the first `bl-side-*` class that is not the shared `bl-side-widget`.
const widgets = (aside) => [...aside.matchAll(/class="([^"]*)"/g)]
  .map((m) => m[1].split(/\s+/).find((c) => c.startsWith('bl-side-') && c !== 'bl-side-widget'))
  .filter(Boolean);
const sameBytes = (got, want, what) => {
  if (got === want) return;
  let i = 0; while (i < got.length && got[i] === want[i]) i++;
  assert.fail(`${what}: first difference at char ${i}:\n    want: ${JSON.stringify(want.slice(Math.max(0, i - 80), i + 80))}\n    got:  ${JSON.stringify(got.slice(Math.max(0, i - 80), i + 80))}`);
};

if (!existsSync(join(ASTRO, 'node_modules'))) {
  console.log(`  · blog-archive-sidebar-parity END-TO-END SKIPPED — no ${RENDERER_SUBPATH}/node_modules (run npm install there)`);
} else {
  const work = mkdtempSync(join(tmpdir(), 'tile-archive-sidebar-'));
  const build = (name) => {
    const irDir = join(work, name, 'ir');
    for (const [rel, body] of Object.entries(SITES[name])) {
      mkdirSync(dirname(join(irDir, rel)), { recursive: true });
      writeFileSync(join(irDir, rel), body);
    }
    const outDir = join(work, name, 'out');
    const r = spawnSync(process.execPath, [join(ENGINE, 'packages/build/cli.mjs'), irDir, outDir, '--site-url', 'https://example.com', '--engine', ENGINE], { encoding: 'utf8' });
    assert.equal(r.status, 0, `astro build failed for the ${name} fixture:\n${`${r.stdout}\n${r.stderr}`.slice(-1500)}`);
    return (rel) => (existsSync(join(outDir, rel)) ? readFileSync(join(outDir, rel), 'utf8') : null);
  };
  const built = {};
  for (const name of Object.keys(SITES)) {
    try { built[name] = build(name); } catch (e) { built[name] = e; }
  }
  const page = (name, rel) => {
    if (built[name] instanceof Error) throw built[name];
    const h = built[name](rel);
    assert.ok(h, `${name}: ${rel} was not written`);
    return h;
  };

  if (process.env.BLOG_ARCHIVE_SIDEBAR_GOLDEN === 'write') {
    mkdirSync(GOLDEN, { recursive: true });
    let n = 0;
    for (const [site, rels] of Object.entries(GOLDEN_PAGES)) for (const rel of rels) { writeFileSync(join(GOLDEN, goldenName(site, rel)), page(site, rel)); n++; }
    console.log(`  · wrote ${n} golden pages to ${GOLDEN}`);
  }

  // The fixture means what this file says it means: the index rail carries every widget.
  await test('control: the full site\'s index rail carries categories, search, recent, tag cloud and archive', () => {
    assert.deepEqual(widgets(rail(page('full', INDEX), INDEX)),
      ['bl-side-categories', 'bl-side-search', 'bl-side-recent', 'bl-side-tags', 'bl-side-tagcloud', 'bl-side-archive']);
  });

  // PARITY ────────────────────────────────────────────────────────────────────────────────────
  for (const rel of ARCHIVES) {
    await test(`🔴 full site: ${rel} carries the index's sidebar, byte for byte`, () => {
      const want = rail(page('full', INDEX), INDEX);
      const got = rail(page('full', rel), rel);
      assert.deepEqual(widgets(got), widgets(want), `${rel}: widget set differs from the index`);
      sameBytes(got, want, rel);
    });
  }
  // Whitespace runs collapsed: the post rail has always carried one extra space where its opt-in
  // related widget would sit, and the golden below pins that byte for byte.
  await test('full site: the post rail is the index rail (only its class names it a post rail)', () => {
    const squash = (s) => s.replace(/\s+/g, ' ');
    const want = squash(rail(page('full', INDEX), INDEX));
    const got = squash(rail(page('full', POST), POST).replace('class="bl-sidebar bl-post-sidebar"', 'class="bl-sidebar"'));
    sameBytes(got, want, POST);
  });

  // GATING ────────────────────────────────────────────────────────────────────────────────────
  await test('control: the category-only site\'s index rail is the category list alone', () => {
    assert.deepEqual(widgets(rail(page('catonly', INDEX), INDEX)), ['bl-side-categories']);
  });
  for (const rel of ['category/garden/index.html', 'tag/spring/index.html', '2026/03/index.html', 'search/label/baking/index.html']) {
    await test(`🔴 category-only site: ${rel} shows the category list and nothing the index does not`, () => {
      sameBytes(rail(page('catonly', rel), rel), rail(page('catonly', INDEX), INDEX), rel);
    });
  }
  for (const rel of [INDEX, POST, 'category/garden/index.html', '2026/03/index.html', 'search/label/baking/index.html']) {
    await test(`a site with no sidebar keys: ${rel} has no sidebar`, () => {
      const h = page('none', rel);
      assert.equal(rails(h).length, 0, `${rel}: a sidebar appeared`);
      assert.doesNotMatch(h, /data-sidebar/, `${rel}: the list still reserves a sidebar column`);
    });
  }

  // UNCHANGED ─────────────────────────────────────────────────────────────────────────────────
  await test('control: the related site\'s post rail carries a filled related widget', () => {
    assert.match(rail(page('related', POST), POST), /class="bl-side-widget bl-side-recent bl-side-related"> <h3>Related posts<\/h3> <ul><li><a /);
  });
  for (const [site, rels] of Object.entries(GOLDEN_PAGES)) {
    for (const rel of rels) {
      await test(`${site}: ${rel} is byte-identical to the golden`, () => {
        sameBytes(page(site, rel), readFileSync(join(GOLDEN, goldenName(site, rel)), 'utf8'), `${site} ${rel}`);
      });
    }
  }

  // FREE CONTENT (reef#4130) ──────────────────────────────────────────────────────────────────
  const FIXED = ['bl-side-categories', 'bl-side-search', 'bl-side-recent', 'bl-side-tags', 'bl-side-tagcloud', 'bl-side-archive'];
  const BLOCK = 'bl-side-block';
  const squash = (s) => s.replace(/\s+/g, ' ');
  // Each free block, whole: the <div class="… bl-side-block">…</div> (a block nests no div).
  const blocksOf = (aside) => aside.match(/<div class="[^"]*\bbl-side-block\b[^"]*">[\s\S]*?<\/div>/g) || [];
  await test('🔴 #4130 blocks sit above and below the fixed widgets, in the order they were written', () => {
    const aside = rail(page('blocks', INDEX), INDEX);
    assert.deepEqual(widgets(aside), [BLOCK, BLOCK, ...FIXED, BLOCK, BLOCK]);
    const texts = blocksOf(aside).map((b) => squash(b.replace(/<[^>]+>/g, ' ')).trim());
    assert.deepEqual(texts, ['', 'Work with me Write to the studio or call 555-0100 . Not a refused link.',
      'Elsewhere The newsletter', 'Thanks for reading.']);
  });
  await test('🔴 #4130 a block is the existing widget box plus one class for the site\'s theme, nothing else', () => {
    const aside = rail(page('blocks', INDEX), INDEX);
    const opens = [...aside.matchAll(/<div class="([^"]*\bbl-side-block\b[^"]*)"([^>]*)>/g)];
    assert.equal(opens.length, 4);
    for (const m of opens) { assert.equal(m[1], 'bl-side-widget bl-side-block'); assert.equal(m[2], '', 'a block carries no other attribute'); }
  });
  await test('🔴 #4130 a title is the <h3> the fixed widgets use; a block without one has no heading and no gap for it', () => {
    const aside = rail(page('blocks', INDEX), INDEX);
    const [picture, contact, elsewhere, thanks] = blocksOf(aside);
    assert.match(picture, /^<div class="bl-side-widget bl-side-block"><figure /, 'the untitled picture block opens straight onto its picture');
    assert.match(contact, /^<div class="bl-side-widget bl-side-block"><h3>Work with me<\/h3><p>/);
    assert.match(elsewhere, /^<div class="bl-side-widget bl-side-block"><h3>Elsewhere<\/h3><p>/);
    assert.equal(thanks, '<div class="bl-side-widget bl-side-block"><p>Thanks for reading.</p></div>');
    for (const b of [picture, thanks]) assert.doesNotMatch(b, /<h[1-6]/);
    // Topics, Recent Posts, Tags, Archive — and the two written titles.
    assert.equal((aside.match(/<h3[ >]/g) || []).length, 6);
    assert.doesNotMatch(aside, /##/, 'the title marker is not printed');
  });
  await test('🔴 #4130 a picture keeps the alt text it was given and gets no size, frame or style of its own', () => {
    const [picture] = blocksOf(rail(page('blocks', INDEX), INDEX));
    const img = picture.match(/<img[^>]*>/g) || [];
    assert.equal(img.length, 1);
    assert.match(img[0], / src="\/img\/portrait\.jpg"/);
    assert.match(img[0], / alt="Portrait of the author"/);
    assert.doesNotMatch(img[0], / (?:style|width|height)=/);
  });
  await test('🔴 #4130 contact is text with links: mailto: and tel: are live, a javascript: link is left as its text', () => {
    const aside = rail(page('blocks', INDEX), INDEX);
    assert.match(aside, /<a href="mailto:studio@example\.com">the studio<\/a>/);
    assert.match(aside, /<a href="tel:\+15550100">555-0100<\/a>/);
    assert.match(aside, /<a href="https:\/\/example\.com\/news"[^>]*>The newsletter<\/a>/);
    assert.doesNotMatch(aside, /javascript:/i);
    assert.match(aside, /Not a refused link\./);
    assert.doesNotMatch(aside, /<a[^>]*>refused link/);
  });
  for (const rel of ARCHIVES) {
    await test(`🔴 #4130 ${rel} carries the index's sidebar with its blocks, byte for byte`, () => {
      const got = rail(page('blocks', rel), rel);
      assert.equal(blocksOf(got).length, 4, `${rel}: the blocks are missing`);
      sameBytes(got, rail(page('blocks', INDEX), INDEX), rel);
    });
  }
  await test('🔴 #4130 the post rail carries the same blocks (the index rail, whitespace runs collapsed)', () => {
    const got = rail(page('blocks', POST), POST);
    assert.equal(blocksOf(got).length, 4, 'the post rail lost its blocks');
    sameBytes(squash(got.replace('class="bl-sidebar bl-post-sidebar"', 'class="bl-sidebar"')), squash(rail(page('blocks', INDEX), INDEX)), POST);
  });
  await test('🔴 #4130 take the blocks out and that rail is the full site\'s rail: they add themselves and move nothing', () => {
    for (const rel of [INDEX, POST]) {
      let aside = rail(page('blocks', rel), rel);
      assert.equal(blocksOf(aside).length, 4, `${rel}: the blocks are missing`);
      for (const b of blocksOf(aside)) aside = aside.replace(b, '');
      sameBytes(squash(aside).replace(/> </g, '><'), squash(rail(page('full', rel), rel)).replace(/> </g, '><'), rel);
    }
  });
  // GATING: the blocks appear with the fixed widgets and stay away with them.
  for (const rel of [INDEX, POST, ...ARCHIVES]) {
    await test(`🔴 #4130 a site with no sidebar switch that writes blocks: ${rel} still has no sidebar`, () => {
      const h = page('blocksNone', rel);
      assert.equal(rails(h).length, 0, `${rel}: writing blocks turned a sidebar on`);
      assert.doesNotMatch(h, /data-sidebar/, `${rel}: the list reserves a sidebar column`);
      assert.doesNotMatch(h, /bl-side-block|Work with me|Thanks for reading/, `${rel}: block content reached the page`);
    });
  }
  await test('🔴 #4130 a category-only site: the blocks sit around the category list on the index, its archives and its posts', () => {
    const want = rail(page('blocksCat', INDEX), INDEX);
    assert.deepEqual(widgets(want), [BLOCK, BLOCK, 'bl-side-categories', BLOCK, BLOCK]);
    for (const rel of ['category/garden/index.html', 'tag/spring/index.html', '2026/03/index.html', 'search/label/baking/index.html']) {
      sameBytes(rail(page('blocksCat', rel), rel), want, rel);
    }
    assert.deepEqual(widgets(rail(page('blocksCat', POST), POST)), [BLOCK, BLOCK, 'bl-side-categories', BLOCK, BLOCK]);
  });
  // UNCHANGED: a key that holds nothing draws nothing — not a box, not a space.
  for (const rel of [INDEX, POST]) {
    await test(`🔴 #4130 both keys written and empty: ${rel} is byte-identical to the golden of the site without them`, () => {
      sameBytes(page('blocksEmpty', rel), readFileSync(join(GOLDEN, goldenName('full', rel)), 'utf8'), `blocksEmpty ${rel}`);
    });
  }
  // LANGUAGES: `<locale>/_site.md` layers over `_site.md`, key by key.
  await test('🔴 #4130 a language edition that rewrites one key changes that block, in that language only', () => {
    const JA = 'ja-jp/devlog/index.html';
    const en = rail(page('blocksLocale', INDEX), INDEX);
    const ja = rail(page('blocksLocale', JA), JA);
    assert.match(en, /<h3>Hello<\/h3><p>Written in English\.<\/p>/);
    assert.doesNotMatch(en, /こんにちは|日本語/);
    assert.match(ja, /<h3>こんにちは<\/h3><p>日本語で書きました。<\/p>/);
    assert.doesNotMatch(ja, /Hello|Written in English/);
    for (const aside of [en, ja]) {
      assert.match(aside, /<div class="bl-side-widget bl-side-block"><p>Shared closing line\.<\/p><\/div>/, 'the key the edition did not write is inherited');
      assert.equal(widgets(aside)[0], BLOCK);
      assert.equal(widgets(aside).at(-1), BLOCK);
    }
  });
  // HEADING LEVELS (fix round) ────────────────────────────────────────────────────────────────
  // Every heading tag in a piece of HTML, in order, as [level, text].
  const headings = (html) => [...html.matchAll(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/g)].map((m) => [Number(m[1]), m[2]]);
  const h1Count = (html) => (html.match(/<h1[ >]/g) || []).length;
  const headingBlocks = () => blocksOf(rail(page('blocksHeadings', INDEX), INDEX));
  await test('control: the heading fixture draws its eight blocks', () => {
    assert.equal(headingBlocks().length, 8);
  });
  await test('🔴 `# X` as a block\'s first line is its title: the <h3> every widget title is, and no body heading', () => {
    assert.equal(headingBlocks()[0], '<div class="bl-side-widget bl-side-block"><h3>Shouted first line</h3><p>Under it.</p></div>');
  });
  await test('🔴 a `# ` title holding bold, a link and raw HTML is drawn as the text that was typed', () => {
    const b = headingBlocks()[7];
    assert.equal(b, '<div class="bl-side-widget bl-side-block"><h3>**Loud** [link](https://example.com/x) &lt;b&gt;raw&lt;/b&gt;</h3><p>Under the loud title.</p></div>');
    assert.doesNotMatch(b, /<strong|<a[\s>]|<b>/);
  });
  await test('🔴 #4130 `## A` then `## B`: the first is the <h3> title, the second the body\'s <h4>, a `###` under it <h5>', () => {
    assert.deepEqual(headings(headingBlocks()[1]), [[3, 'Title A'], [4, 'Second B'], [5, 'Deeper C']]);
  });
  await test('🔴 #4130 `### deep` under a title is <h4>', () => {
    assert.deepEqual(headings(headingBlocks()[2]), [[3, 'Deep title'], [4, 'deep']]);
  });
  await test('🔴 #4130 `# X` in a body is <h4>, and what follows it stops at <h6>', () => {
    assert.deepEqual(headings(headingBlocks()[3]), [[3, 'With a shout'], [4, 'X in the body'], [6, 'six']]);
  });
  await test('🔴 #4130 a block with no title: its shallowest heading is <h4> all the same', () => {
    assert.deepEqual(headings(headingBlocks()[4]), [[4, 'Small'], [6, 'Smaller']]);
    assert.deepEqual(headings(headingBlocks()[5]), [[4, 'Only a deep one']], 'a lone deep heading comes up to <h4>');
  });
  await test('🔴 #4130 a `#` line in a code fence and a typed <h1> stay text', () => {
    const b = headingBlocks()[6];
    assert.deepEqual(headings(b), []);
    assert.match(b, /# not a heading/);
    assert.match(b, /&lt;h1&gt;code&lt;\/h1&gt;/);
    assert.match(b, /&lt;h2&gt;typed, not markup&lt;\/h2&gt;/);
  });
  await test('🔴 #4130 a body heading is the tag body rendering writes, at another level: no id, class or attribute', () => {
    const tags = headingBlocks().flatMap((b) => [...b.matchAll(/<h[1-6]([^>]*)>/g)]);
    assert.equal(tags.length, 13);
    for (const m of tags) assert.equal(m[1], '');
  });
  for (const rel of [INDEX, POST, ...ARCHIVES]) {
    await test(`🔴 #4130 heading blocks: ${rel} has exactly one <h1> and its sidebar has no <h1> or <h2>`, () => {
      const h = page('blocksHeadings', rel);
      const aside = rail(h, rel);
      assert.equal(blocksOf(aside).length, 8, `${rel}: the blocks are missing`);
      assert.deepEqual(headings(aside).filter(([lv]) => lv < 3), [], `${rel}: the sidebar carries a heading above <h3>`);
      assert.equal(h1Count(h), 1, `${rel}: the page must have one <h1>`);
    });
  }
  await test('control: the plain blocks fixture has one <h1> a page too', () => {
    for (const rel of [INDEX, POST, ...ARCHIVES]) assert.equal(h1Count(page('blocks', rel)), 1, rel);
  });

  // PAGINATION AND AUTHORS (fix round) ────────────────────────────────────────────────────────
  // A paged index's tag cloud is its own page's tags, so index pages are compared by their blocks;
  // every archive rail describes the whole site and is compared whole.
  const PAGED_INDEX_2 = 'devlog/page/2/index.html';
  const PAGED_CATEGORY = 'category/garden/index.html';
  const PAGED_ARCHIVES = ['category/garden/page/2/index.html', 'author/ana/index.html', 'author/ana/page/2/index.html', 'author/ben/index.html'];
  await test('control: the paged fixture is paged — page 1 links to page 2 and carries the four blocks', () => {
    const h = page('blocksPaged', INDEX);
    assert.match(h, /href="\/devlog\/page\/2\/?"/);
    assert.equal(blocksOf(rail(h, INDEX)).length, 4);
  });
  await test('#4130 page 2 of the index carries the same blocks as page 1, around its fixed widgets', () => {
    const one = rail(page('blocksPaged', INDEX), INDEX);
    const two = rail(page('blocksPaged', PAGED_INDEX_2), PAGED_INDEX_2);
    assert.deepEqual(blocksOf(two), blocksOf(one));
    assert.deepEqual(widgets(two), [BLOCK, BLOCK, ...FIXED, BLOCK, BLOCK]);
    assert.equal(h1Count(page('blocksPaged', PAGED_INDEX_2)), 1);
  });
  for (const rel of PAGED_ARCHIVES) {
    await test(`#4130 ${rel} carries the category archive's sidebar with its blocks, byte for byte`, () => {
      const got = rail(page('blocksPaged', rel), rel);
      assert.deepEqual(blocksOf(got), blocksOf(rail(page('blocksPaged', INDEX), INDEX)), `${rel}: the blocks differ from the index's`);
      sameBytes(got, rail(page('blocksPaged', PAGED_CATEGORY), PAGED_CATEGORY), rel);
      assert.equal(h1Count(page('blocksPaged', rel)), 1, `${rel}: the page must have one <h1>`);
    });
  }
  rmSync(work, { recursive: true, force: true });
}

console.log(`\nblog-archive-sidebar-parity: ${passed} passed`);
