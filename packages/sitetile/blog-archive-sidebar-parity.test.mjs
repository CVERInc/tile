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
  rmSync(work, { recursive: true, force: true });
}

console.log(`\nblog-archive-sidebar-parity: ${passed} passed`);
