// Tags that differ only in letter case merge into one tag ONLY where that is provably safe
// (astro/src/lib/tag-identity.mjs); every other group builds exactly as before, with one build
// warning naming the condition it failed. Every check reads the files a real build writes.
//   run: node packages/sitetile/blog-tag-case.test.mjs
//
// Four sites:
//   SAFE      — plain ASCII groups that merge (base and a locale), their old URLs, post URLs,
//               the year/month sidebar, the Blogger label page and the sitemap;
//   UNSAFE    — only groups that must NOT merge (Unicode, blog-tag-slugs, taken paths, a
//               category of the same name), plus single tags that look alike after escaping;
//   NO_DUPES  — no case-only duplicates at all;
//   ROUTES_OFF — a group on a site whose tag links are `?tag=` filters and category chips;
//   LOCALE, RELATIVE — posts of another corpus, or with a relative permalink, at a group's paths.
// UNSAFE, NO_DUPES and ROUTES_OFF must build byte for byte as before this change; set
// TAG_CASE_OUT=<dir> to keep each build's output there and compare it with another tree's.
import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { RENDERER_SUBPATH } from '../build/index.mjs';

const ENGINE = fileURLToPath(new URL('../..', import.meta.url));
const ASTRO = join(ENGINE, RENDERER_SUBPATH);

let passed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message ? e.message : e)); process.exitCode = 1; }
};

const post = (title, date, tags, extra = '') =>
  `---\ntitle: ${title}\npubDate: ${date}\ntags: [${tags.map((t) => JSON.stringify(t)).join(', ')}]\n${extra}---\n\nBody of ${title}.\n`;
const page = (fm, heading) => `---\n${fm}\n---\n\n## ${heading}\n%% sitetile: prose %%\n\nBody.\n`;
const site = (lines) => `---\n${lines.join('\n')}\n---\n`;

const SAFE = {
  '_site.md': site(['brand: Case Safe', 'lang: en', 'packages: blog', 'blog-path: /blog', 'locales: en, fr-FR',
    'blog-tag-routes: true', 'blog-label-routes: true', 'blog-page-size: 1',
    'blog-url-pattern: /posts/%category%/%postname%/']),
  'home.md': page('sitetile-page: home\ntitle: Home\nlayout: sidebar\nsidebar-archive: true', 'Home'),
  'posts/one.md': post('Post one', '2025-12-10', ['macOS']),
  'posts/two.md': post('Post two', '2026-01-05', ['macos']),
  'posts/three.md': post('Post three', '2026-01-20', ['macOS']),
  'posts/four.md': post('Post four', '2026-02-01', ['Big Data']),
  'posts/five.md': post('Post five', '2026-02-02', ['Big Data', 'big data']),
  'posts/six.md': post('Post six', '2026-02-03', ['big data']),
  'posts/fr-fr/one.md': post('Article un', '2026-03-01', ['Linux']),
  'posts/fr-fr/two.md': post('Article deux', '2026-03-02', ['Linux']),
  'posts/fr-fr/three.md': post('Article trois', '2026-03-03', ['linux']),
  // finding 6 (round 4): with the category routes off, a tag chip never links a category
  'posts/n1.md': post('Post note-a', '2026-04-01', ['Notes'], 'categories: [Notes]\n'),
  'posts/n2.md': post('Post note-b', '2026-04-02', ['notes'], 'categories: [notes]\n'),
};

// finding 4 (round 4): posts whose permalinks are a group's merged archive and its pager page.
// LOCALE — the group is in fr-fr, the posts are in the default blog.
// RELATIVE — every post in the default blog, the permalinks written without a leading slash.
const owned = (brand, group, at) => ({
  '_site.md': site([`brand: ${brand}`, 'lang: en', 'packages: blog', 'blog-path: /blog', 'locales: en, fr-FR',
    'blog-tag-routes: true', 'blog-page-size: 1']),
  'home.md': page('sitetile-page: home\ntitle: Home', 'Home'),
  [`posts/${group}p1.md`]: post('Post blue', '2025-04-01', ['Blue']),
  [`posts/${group}p2.md`]: post('Post red', '2025-04-02', ['BLUE']),
  'posts/p3.md': post('Post story', '2025-04-03', ['misc'], `permalink: ${at}tag/blue/\n`),
  'posts/p4.md': post('Post old', '2025-04-04', ['misc'], `permalink: ${at}tag/blue/page/2/\n`),
});
const LOCALE = owned('Case Locale', 'fr-fr/', '/fr-fr/');
const RELATIVE = owned('Case Relative', '', '');

const UNSAFE = {
  '_site.md': site(['brand: Case Unsafe', 'lang: en', 'packages: blog', 'blog-path: /blog', 'locales: en, fr-FR',
    'blog-tag-routes: true', 'blog-label-routes: true', 'blog-category-routes: true', 'blog-page-size: 1',
    'blog-tag-slugs: News=updates | Updates=news | Acme=shared | Other=shared | one=same | ONE=same | oNe=ONE-A | MacOS=My-Platform']),
  'home.md': page('sitetile-page: home\ntitle: Home', 'Home'),
  // finding 1: a single Unicode tag, a Greek case pair (also a Blogger label), a locale CJK pair
  'posts/u1.md': post('Post dotted', '2025-01-01', ['İ']),
  'posts/u2.md': post('Post upper greek', '2025-01-02', ['ΟΔΟΣ']),
  'posts/u3.md': post('Post lower greek', '2025-01-03', ['οδος']),
  'posts/fr-fr/u4.md': post('Article upper', '2025-01-04', ['測試API#']),
  'posts/fr-fr/u5.md': post('Article lower', '2025-01-05', ['測試api#']),
  // finding 2: mappings that would swap archives, and a conflicting pair of mappings
  'posts/m1.md': post('Post m-one', '2025-02-01', ['updates']),
  'posts/m2.md': post('Post m-two', '2025-02-02', ['news']),
  'posts/m3.md': post('Post m-three', '2025-02-03', ['NEWS']),
  'posts/m4.md': post('Post m-four', '2025-02-04', ['Other']),
  'posts/m5.md': post('Post m-five', '2025-02-05', ['ACME']),
  'posts/m6.md': post('Post m-six', '2025-02-06', ['Acme']),
  // finding 3: escaping (C# and a literal c%23 are different tags); J + combining caron vs ǰ
  'posts/e1.md': post('Post e-one', '2025-03-01', ['C#']),
  'posts/e2.md': post('Post e-two', '2025-03-02', ['c%23']),
  'posts/e3.md': post('Post e-three', '2025-03-03', ['C#']),
  'posts/e4.md': post('Post e-four', '2025-03-04', ['J̌']),
  'posts/e5.md': post('Post e-five', '2025-03-05', ['ǰ']),
  // finding 4: posts already published at the merged archive's paths
  'posts/p1.md': post('Post blue', '2025-04-01', ['Blue']),
  'posts/p2.md': post('Post red', '2025-04-02', ['BLUE']),
  'posts/p3.md': post('Post story', '2025-04-03', ['misc'], 'permalink: /tag/blue/\n'),
  'posts/p4.md': post('Post old', '2025-04-04', ['misc'], 'permalink: /tag/blue/page/2/\n'),
  'posts/p5.md': post('Post apple', '2025-04-05', ['apple']),
  'posts/p6.md': post('Post Apple', '2025-04-06', ['Apple']),
  'posts/p7.md': post('Post third', '2025-04-07', ['misc'], 'permalink: /tag/apple/page/2/\n'),
  // finding 6: a category with the group's name
  'posts/c1.md': post('Post cat-a', '2025-05-01', ['Notes'], 'categories: [Notes]\n'),
  'posts/c2.md': post('Post cat-b', '2025-05-02', ['notes'], 'categories: [notes]\n'),
  // finding 8: NFC/NFD spellings competing for one directory; mapped spellings sharing a slug
  'posts/b1.md': post('Post b-one', '2025-06-01', ['Café']),
  'posts/b2.md': post('Post b-two', '2025-06-02', ['Café']),
  'posts/b3.md': post('Post b-three', '2025-06-03', ['café']),
  'posts/b4.md': post('Post b-four', '2025-06-04', ['café']),
  'posts/b5.md': post('Post b-five', '2025-06-05', ['café']),
  'posts/b6.md': post('Post b-six', '2025-06-06', ['one']),
  'posts/b7.md': post('Post b-seven', '2025-06-07', ['ONE']),
  'posts/b8.md': post('Post b-eight', '2025-06-08', ['oNe']),
  'posts/b9.md': post('Post b-nine', '2025-06-09', ['oNe']),
  // finding 9: a mapped spelling and its case twin
  'posts/s1.md': post('Post s-one', '2025-07-01', ['MacOS']),
  'posts/s2.md': post('Post s-two', '2025-07-02', ['macos']),
};

const NO_DUPES = {
  '_site.md': site(['brand: Case None', 'lang: en', 'packages: blog', 'blog-path: /blog',
    'blog-tag-routes: true', 'blog-label-routes: true', 'blog-category-routes: true', 'blog-page-size: 1',
    'blog-tag-slugs: Log=updates', 'blog-url-pattern: /posts/%category%/%postname%/']),
  'home.md': page('sitetile-page: home\ntitle: Home\nlayout: sidebar\nsidebar-archive: true', 'Home'),
  'posts/a.md': post('Post a', '2025-01-01', ['Astro', 'notes']),
  'posts/b.md': post('Post b', '2025-01-02', ['Astro', 'updates']),
  'posts/c.md': post('Post c', '2025-01-03', ['Log', 'C#'], 'categories: [Astro]\n'),
};

const ROUTES_OFF = {
  '_site.md': site(['brand: Case Off', 'lang: en', 'packages: blog', 'blog-path: /blog',
    'blog-category-routes: true', 'blog-search: false', 'inbox-bubble-search: off']),
  'home.md': page('sitetile-page: home\ntitle: Home', 'Home'),
  'posts/a.md': post('Post a', '2025-01-01', ['News'], 'categories: [News]\n'),
  'posts/b.md': post('Post b', '2025-01-02', ['news'], 'categories: [news]\n'),
  'posts/c.md': post('Post c', '2025-01-03', ['Misc']),
  'posts/d.md': post('Post d', '2025-01-04', ['misc']),
};

function build(name, ir) {
  const work = mkdtempSync(join(tmpdir(), 'tile-tag-case-'));
  const irDir = join(work, 'ir');
  for (const [rel, body] of Object.entries(ir)) {
    mkdirSync(dirname(join(irDir, rel)), { recursive: true });
    writeFileSync(join(irDir, rel), body);
  }
  const outDir = process.env.TAG_CASE_OUT ? join(process.env.TAG_CASE_OUT, name) : join(work, 'out');
  const r = spawnSync(process.execPath, [join(ENGINE, 'packages/build/cli.mjs'), irDir, outDir, '--site-url', 'https://example.com', '--engine', ENGINE], { encoding: 'utf8' });
  const read = (rel) => (existsSync(join(outDir, rel)) ? readFileSync(join(outDir, rel), 'utf8') : null);
  return { r, outDir, read, log: `${r.stdout}\n${r.stderr}` };
}
const REFRESH = /http-equiv="refresh" content="0;url=([^"]*)"/;
const refreshOf = (html) => (html && (REFRESH.exec(html) || [])[1]) ?? null;
function htmlFiles(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) htmlFiles(join(dir, e.name), out);
    else if (e.name.endsWith('.html')) out.push(join(dir, e.name));
  }
  return out;
}
const realPage = (read, rel) => {
  const html = read(rel);
  assert.ok(html, `${rel} was not written`);
  assert.equal(refreshOf(html), null, `${rel} is a forward, not a page`);
  return html;
};
const forwardOf = (read, rel) => {
  const html = read(rel);
  assert.ok(html, `${rel} was not written`);
  return refreshOf(html);
};
const heading = (html) => (/<h1[^>]*>([^<]*)<\/h1>/.exec(html) || [])[1];
const entries = (html) => [...html.matchAll(/<h2 class="bl-title p-name">([^<]*)<\/h2>/g)].map((m) => m[1]);
const warningsIn = (log) => log.split('\n').filter((l) => l.includes('[sitetile] tag archive'));
const noForwards = (outDir) => {
  const forwards = htmlFiles(outDir).filter((f) => refreshOf(readFileSync(f, 'utf8')));
  assert.deepEqual(forwards.map((f) => f.slice(outDir.length)), [], 'a forward was written');
};

if (!existsSync(join(ASTRO, 'node_modules'))) {
  console.log(`  · blog-tag-case END-TO-END SKIPPED — no ${RENDERER_SUBPATH}/node_modules (run npm install there)`);
} else {
  // ── SAFE: groups that merge ──
  const S = build('safe', SAFE);
  await test('SAFE builds', () => assert.equal(S.r.status, 0, S.log.slice(-2000)));
  await test('macOS/macos merge: one archive at /tag/macos/, headed by the majority spelling, listing all three posts', () => {
    const pages = [1, 2, 3].map((n) => realPage(S.read, n === 1 ? 'tag/macos/index.html' : `tag/macos/page/${n}/index.html`));
    assert.deepEqual(pages.map(heading), ['macOS', 'macOS', 'macOS']);
    assert.deepEqual(pages.flatMap(entries), ['Post three', 'Post two', 'Post one']);
    assert.equal(S.read('tag/macos/page/4/index.html'), null);
    assert.match(S.read('sitemap.xml'), /<loc>https:\/\/example\.com\/tag\/macos\/<\/loc>/);
    assert.doesNotMatch(S.read('sitemap.xml'), /\/tag\/macOS\//);
    assert.deepEqual(warningsIn(S.log), []);
  });
  await test('the old /tag/macOS/ and its own pager page forward; no page it never had is invented', () => {
    assert.equal(forwardOf(S.read, 'tag/macOS/index.html'), '/tag/macos/');
    assert.equal(forwardOf(S.read, 'tag/macOS/page/2/index.html'), '/tag/macos/page/2/');
    assert.equal(S.read('tag/macOS/page/3/index.html'), null);
  });
  await test('a group with a space merges; its forward target is encoded', () => {
    assert.equal(heading(realPage(S.read, 'tag/big data/index.html')), 'Big Data');
    assert.equal(forwardOf(S.read, 'tag/Big Data/index.html'), '/tag/big%20data/');
    assert.equal(forwardOf(S.read, 'tag/Big Data/page/2/index.html'), '/tag/big%20data/page/2/');
  });
  await test('a locale merges its own group and forwards its own old URL', () => {
    assert.equal(heading(realPage(S.read, 'fr-fr/tag/linux/index.html')), 'Linux');
    assert.equal(forwardOf(S.read, 'fr-fr/tag/Linux/index.html'), '/fr-fr/tag/linux/');
  });
  await test('chips show one spelling and link the merged archive; post URLs keep the tag as written', () => {
    realPage(S.read, 'posts/macos/two/index.html');
    assert.equal(S.read('posts/macOS/two/index.html'), null);
    const listing = realPage(S.read, 'tag/macos/page/2/index.html'); // Post two's card
    assert.match(listing, /<a class="bl-tag p-category" href="\/tag\/macos\/">macOS</);
    assert.doesNotMatch(listing, /class="bl-tag p-category"[^>]*>macos</);
  });
  // finding 5
  await test('the year/month sidebar links each post at the URL that was written', () => {
    const home = S.read('index.html');
    assert.match(home, /href="\/posts\/macos\/two\/"/);
    assert.doesNotMatch(home, /href="\/posts\/macOS\/two\/"/);
  });
  // finding 7
  await test('the old Blogger label page stays a real page listing what it listed, canonical on the merged label', () => {
    const old = realPage(S.read, 'search/label/macos/index.html');
    assert.deepEqual(entries(old), ['Post two']);
    assert.match(old, /<link rel="canonical" href="https:\/\/example\.com\/search\/label\/macOS\/"/);
    assert.equal(S.read('search/label/macos/page/2/index.html'), null);
    const merged = [1, 2, 3].map((n) => realPage(S.read, n === 1 ? 'search/label/macOS/index.html' : `search/label/macOS/page/${n}/index.html`));
    assert.deepEqual(merged.flatMap(entries), ['Post three', 'Post two', 'Post one']);
  });
  await test('finding 6: with the category routes off, Notes/notes merges like any tag', () => {
    assert.equal(heading(realPage(S.read, 'tag/notes/index.html')), 'Notes');
    assert.equal(forwardOf(S.read, 'tag/Notes/index.html'), '/tag/notes/');
    assert.equal(S.read('category/Notes/index.html'), null);
  });

  // ── LOCALE and RELATIVE: a post written at the merged archive's paths keeps them ──
  for (const [name, ir, root] of [['locale', LOCALE, 'fr-fr/'], ['relative', RELATIVE, '']]) {
    const O = build(name, ir);
    await test(`finding 4 (${name}): the posts keep /${root}tag/blue/ and its page 2; the group stays separate with one warning`, () => {
      assert.equal(O.r.status, 0, O.log.slice(-2000));
      noForwards(O.outDir);
      assert.match(realPage(O.read, `${root}tag/blue/index.html`), /Post story/);
      assert.notEqual(heading(O.read(`${root}tag/blue/index.html`)), 'Blue');
      assert.match(realPage(O.read, `${root}tag/blue/page/2/index.html`), /Post old/);
      assert.deepEqual(entries(realPage(O.read, `${root}tag/Blue/index.html`)), ['Post blue']);
      assert.deepEqual(entries(realPage(O.read, `${root}tag/BLUE/index.html`)), ['Post red']);
      assert.doesNotMatch(O.log, /Could not render/);
      const w = warningsIn(O.log);
      assert.equal(w.length, 1, JSON.stringify(w));
      assert.match(w[0], new RegExp(`"Blue", "BLUE".*\\(c\\) /${root}tag/blue/ is also the post "p3"`));
    });
  }

  // ── UNSAFE: every group keeps its old pages, with one accurate warning ──
  const U = build('unsafe', UNSAFE);
  await test('UNSAFE builds (finding 1: no Unicode redirect is attempted)', () => assert.equal(U.r.status, 0, U.log.slice(-2000)));
  await test('UNSAFE writes no forward at all', () => noForwards(U.outDir));
  await test('finding 1: Unicode tags keep their own pages', () => {
    realPage(U.read, 'tag/İ/index.html');
    assert.equal(heading(realPage(U.read, 'search/label/ΟΔΟΣ/index.html')), 'ΟΔΟΣ');
    assert.equal(heading(realPage(U.read, 'search/label/οδος/index.html')), 'οδος');
    assert.equal(heading(realPage(U.read, 'fr-fr/tag/測試API%23/index.html')), '測試API#');
    assert.equal(heading(realPage(U.read, 'fr-fr/tag/測試api%23/index.html')), '測試api#');
  });
  await test('finding 2: blog-tag-slugs groups keep their archives and owners', () => {
    const at = (rel) => { const h = realPage(U.read, rel); return [heading(h), entries(h)]; };
    assert.deepEqual(at('tag/news/index.html'), ['news', ['Post m-two']]);
    assert.deepEqual(at('tag/NEWS/index.html'), ['NEWS', ['Post m-three']]);
    assert.deepEqual(at('tag/updates/index.html'), ['updates', ['Post m-one']]);
    assert.equal(U.read('tag/updates/page/2/index.html'), null);
    assert.deepEqual(at('tag/ACME/index.html'), ['ACME', ['Post m-five']]);
  });
  await test('finding 3: C# and a literal c%23 stay two archives with their own pages', () => {
    const upper = [realPage(U.read, 'tag/C%23/index.html'), realPage(U.read, 'tag/C%23/page/2/index.html')];
    assert.deepEqual(upper.map(heading), ['C#', 'C#']);
    assert.deepEqual(upper.flatMap(entries), ['Post e-three', 'Post e-one']);
    const lower = realPage(U.read, 'tag/c%23/index.html');
    assert.deepEqual([heading(lower), entries(lower)], ['c%23', ['Post e-two']]);
  });
  await test('finding 4: posts at /tag/blue/ and /tag/apple/page/2/ keep their URLs', () => {
    assert.match(realPage(U.read, 'tag/blue/index.html'), /Post story/);
    assert.notEqual(heading(U.read('tag/blue/index.html')), 'Blue');
    assert.match(U.read('tag/blue/page/2/index.html'), /Post old/);
    assert.match(U.read('tag/apple/page/2/index.html'), /Post third/);
    assert.equal(heading(realPage(U.read, 'tag/Blue/index.html')), 'Blue');
    assert.equal(heading(realPage(U.read, 'tag/BLUE/index.html')), 'BLUE');
    assert.doesNotMatch(U.log, /Could not render `\/tag\/(blue|apple)/);
  });
  await test('finding 6: category chips keep their own archives', () => {
    assert.match(realPage(U.read, 'category/notes/index.html'), /<a class="bl-tag p-category" href="\/category\/notes\/">notes</);
    assert.match(realPage(U.read, 'category/Notes/index.html'), /<a class="bl-tag p-category" href="\/category\/Notes\/">Notes</);
  });
  await test('finding 8: no pager page is invented for spellings that shared a directory', () => {
    assert.equal(U.read('tag/Café/page/2/index.html'), null);
    assert.equal(U.read('search/label/Café/page/2/index.html'), null);
    assert.equal(U.read('tag/same/page/2/index.html'), null);
    realPage(U.read, 'tag/ONE-A/page/2/index.html');
  });
  await test('finding 9: a mapped tag keeps its slug as written, and its case twin is not merged into it', () => {
    assert.equal(heading(realPage(U.read, 'tag/My-Platform/index.html')), 'MacOS');
    assert.equal(heading(realPage(U.read, 'tag/macos/index.html')), 'macos');
  });
  await test('one warning per unsafe group, naming the condition it failed', () => {
    const w = warningsIn(U.log);
    const one = (re) => assert.equal(w.filter((l) => re.test(l)).length, 1, `${re}: ${JSON.stringify(w)}`);
    one(/"ΟΔΟΣ", "οδος".*\(a\)/);
    one(/fr-fr\/: the tags "測試API#", "測試api#".*\(a\)/);
    one(/"J̌", "ǰ".*\(a\)/);
    one(/"Café", "Café", "café".*\(a\)/);
    one(/"news", "NEWS".*\(b\) blog-tag-slugs has "News=updates"/);
    one(/"ACME", "Acme".*\(b\) blog-tag-slugs has "Acme=shared"/);
    one(/"one", "ONE", "oNe".*\(b\)/);
    one(/"MacOS", "macos".*\(b\) blog-tag-slugs has "MacOS=My-Platform"/);
    one(/"Blue", "BLUE".*\(c\) \/tag\/blue\/ is also the post "p3"/);
    one(/"apple", "Apple".*\(c\) \/tag\/apple\/page\/2\/ is also the post "p7"/);
    one(/"Notes", "notes".*\(c\) a category/);
    assert.equal(w.length, 11, JSON.stringify(w));
    assert.ok(w.every((l) => l.includes('stay separate, as before this change')));
  });

  // ── NO_DUPES and ROUTES_OFF: nothing to merge, nothing changes ──
  const N = build('no-dupes', NO_DUPES);
  await test('NO_DUPES builds with no forward and no warning; single tags keep their own slug', () => {
    assert.equal(N.r.status, 0, N.log.slice(-2000));
    noForwards(N.outDir);
    assert.deepEqual(warningsIn(N.log), []);
    assert.equal(heading(realPage(N.read, 'tag/Astro/index.html')), 'Astro');
    assert.equal(N.read('tag/astro/index.html'), null);
  });
  const R = build('routes-off', ROUTES_OFF);
  await test('ROUTES_OFF: chips keep their category archives and ?tag= filters, with a warning per group', () => {
    assert.equal(R.r.status, 0, R.log.slice(-2000));
    const index = realPage(R.read, 'blog/index.html');
    assert.match(index, /<a class="bl-tag p-category" href="\/category\/news\/">news</);
    assert.match(index, /<a class="bl-tag p-category" href="\/category\/News\/">News</);
    assert.match(index, /<a class="bl-tag p-category" href="\/blog\?tag=misc">misc</);
    assert.match(index, /<a class="bl-tag p-category" href="\/blog\?tag=Misc">Misc</);
    const w = warningsIn(R.log);
    assert.equal(w.length, 2, JSON.stringify(w));
    assert.ok(w.some((l) => /"Misc", "misc".*\(c\) the tag and label archives are off/.test(l)), JSON.stringify(w));
  });
}

console.log(`\nblog-tag-case: ${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
