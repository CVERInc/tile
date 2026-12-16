// Tags that differ only in letter case are ONE tag: one archive page at a lowercase slug, shown
// under the spelling most posts use, with every old cased URL forwarded to it.
//   run: node packages/sitetile/blog-tag-case.test.mjs
//
// The rule lives in astro/src/lib/tag-identity.mjs (identity, display name, slug) and
// astro/src/lib/blog.mjs (tagForwards / labelForwards). The route checks run each tag route's
// REAL getStaticPaths (only Astro's glob input is replaced, as in blog-tag-prototype-names.test.mjs);
// the end-to-end block builds a site and reads the files the build wrote.
import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { RENDERER_SUBPATH } from '../build/index.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ENGINE = fileURLToPath(new URL('../..', import.meta.url));
const ASTRO = join(ENGINE, RENDERER_SUBPATH);
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === '@sitetile') return { url: pathToFileURL(join(HERE, 'site-core.js')).href, shortCircuit: true };
    return next(spec, ctx);
  },
});
const blog = await import('./astro/src/lib/blog.mjs');
const { tagUrls } = await import('./astro/src/lib/sitemap.mjs');

let passed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message ? e.message : e)); process.exitCode = 1; }
};

// ── fixtures ──
const post = (date, tags) => `---\ntitle: Post ${date}\npubDate: ${date}\ntags: [${tags.join(', ')}]\n---\n\nBody.\n`;
const corpus = (rows, dir = '/s/blog') => Object.fromEntries(rows.map(([date, tags], i) => [`${dir}/p${i}.md`, post(date, tags)]));
const META = { lang: 'en-US', 'blog-tag-routes': 'true' };

// Each tag route's real path generator (see blog-tag-prototype-names.test.mjs, which this mirrors).
function loadRoute(route) {
  const source = readFileSync(new URL(`./astro/src/pages/${route}`, import.meta.url), 'utf8');
  const imports = source.match(/import \{ ([^}]+) \} from '[^']+\/lib\/blog\.mjs';/);
  const generator = source.match(/export (function getStaticPaths\(\) \{[\s\S]*?\n\})\n\nconst /);
  assert.ok(imports && generator, `cannot extract path generator: ${route}`);
  return new Function('blog', 'glob',
    `const { ${imports[1]} } = blog; return (${generator[1].replaceAll('import.meta.glob', 'glob')})();`);
}
const run = (route, { meta = META, base = {}, locale = {} } = {}) => {
  const site = `---\n${Object.entries(meta).map(([k, v]) => `${k}: ${v}`).join('\n')}\n---\n`;
  const glob = (pattern) => {
    if (pattern.endsWith('blog/*/*.md')) return locale;
    if (pattern.endsWith('blog/*.md')) return base;
    if (/content\/\*\*?\/?\*?\.md$/.test(pattern)) return { '/s/content/_site.md': site };
    throw new Error(`unexpected glob: ${pattern}`);
  };
  return loadRoute(route)(blog, glob);
};
const pages = (paths) => paths.filter((p) => !p.props.forward);
const forwards = (paths) => paths.filter((p) => p.props.forward);

// macOS on two posts, macos on one: macOS is the majority spelling.
const MAJORITY = corpus([['2024-03-01', ['macos']], ['2024-02-01', ['macOS']], ['2024-01-01', ['macOS', 'Astro']]]);

// ── identity, display name ──
await test('🔴 macOS and macos on different posts are ONE tag, shown as the majority spelling everywhere', () => {
  const posts = blog.allPosts(MAJORITY);
  for (const p of posts) assert.ok(!p.tags.includes('macos'), `a post still shows "macos": ${JSON.stringify(p.tags)}`);
  assert.deepEqual(posts.map((p) => p.tags), [['macOS'], ['macOS'], ['macOS', 'Astro']]);
  assert.deepEqual(Object.keys(blog.corpusTagCounts(posts)).sort(), ['Astro', 'macOS'], 'the tag cloud has one entry per tag');
  assert.equal(blog.corpusTagCounts(posts).macOS, 3);
});
await test('🔴 a tie goes to the earliest post\'s spelling, by the blog\'s own date order', () => {
  const older = blog.allPosts(corpus([['2024-05-01', ['macos']], ['2024-01-01', ['macOS']]]));
  assert.deepEqual(older.map((p) => p.tags), [['macOS'], ['macOS']], 'the older post wrote macOS');
  const newer = blog.allPosts(corpus([['2024-05-01', ['macOS']], ['2024-01-01', ['macos']]]));
  assert.deepEqual(newer.map((p) => p.tags), [['macos'], ['macos']], 'the older post wrote macos');
});
await test('a post that lists both spellings counts once and keeps one chip', () => {
  const posts = blog.allPosts(corpus([['2024-02-01', ['MACOS']], ['2024-01-01', ['macOS', 'macos']]]));
  assert.deepEqual(posts.map((p) => p.tags), [['macOS'], ['macOS']], 'a three-way tie (one post each) → the earliest post\'s first spelling');
  assert.deepEqual(posts[1].tagsAsWritten, ['macOS', 'macos']);
});
await test('Unicode: NFC/NFD and Greek merge; ß and dotted İ stay simple lowercasing (no full case folding)', () => {
  const nfd = 'Café', nfc = 'café';
  const posts = blog.allPosts(corpus([
    ['2024-06-01', [nfd]], ['2024-05-01', [nfc]], ['2024-04-01', ['ΟΔΟΣ']], ['2024-03-01', ['οδος']],
    ['2024-02-01', ['STRASSE', 'İstanbul']], ['2024-01-01', ['straße', 'istanbul']],
  ]));
  const routed = [...blog.routedTags(posts, META)].sort();
  assert.equal(routed.filter((s) => s.normalize('NFC') === 'café').length, 1, 'NFC and NFD spellings are one tag');
  assert.equal(routed.filter((s) => s === 'οδος').length, 1, 'Greek upper and lower case are one tag');
  assert.ok(routed.includes('strasse') && routed.includes('straße'), 'STRASSE and straße stay two tags');
  assert.ok(routed.includes('istanbul') && routed.includes('i̇stanbul'), 'İstanbul and istanbul stay two tags');
});
await test('a site with no case-only duplicates keeps its posts exactly as parsed', () => {
  const posts = blog.allPosts(corpus([['2024-02-01', ['Astro', '貓']], ['2024-01-01', ['Astro']]]));
  assert.deepEqual(posts.map((p) => p.tags), [['Astro', '貓'], ['Astro']]);
  assert.ok(posts.every((p) => !('tagsAsWritten' in p)));
});

// ── archive routes ──
await test('🔴 two posts tagged macOS and macos produce ONE tag page, at /tag/macos/, headed "macOS"', () => {
  const paths = run('tag/[slug]/index.astro', { base: MAJORITY });
  assert.deepEqual(pages(paths).map((p) => [p.params.slug, p.props.tag]), [['macos', 'macOS'], ['astro', 'Astro']]);
  const page = pages(paths)[0];
  assert.equal(page.props.posts.filter((p) => p.tags.includes(page.props.tag)).length, 3, 'all three posts are on the one page');
});
await test('🔴 the old /tag/macOS/ (and /tag/Astro/) are forwards to the lowercase page; /tag/macos/ is the page itself', () => {
  const paths = run('tag/[slug]/index.astro', { base: MAJORITY });
  assert.deepEqual(forwards(paths).map((p) => [p.params.slug, p.props.forward]),
    [['macOS', '/tag/macos/'], ['Astro', '/tag/astro/']]);
});
await test('old cased pager URLs forward page by page', () => {
  const paths = run('tag/[slug]/page/[n].astro', { base: MAJORITY, meta: { ...META, 'blog-page-size': '1' } });
  assert.deepEqual(pages(paths).map((p) => `${p.params.slug}/${p.params.n}`), ['macos/2', 'macos/3']);
  assert.deepEqual(forwards(paths).map((p) => [`${p.params.slug}/${p.params.n}`, p.props.forward]),
    [['macOS/2', '/tag/macos/page/2/']], 'the old macOS archive had two posts: pages 1 and 2 only');
});
await test('every chip links the lowercase page', () => {
  assert.equal(blog.tagHref(META, 'macOS'), '/tag/macos/');
  assert.equal(blog.tagHref({ ...META, locales: 'en-US, fr-FR', lang: 'fr-FR' }, 'macOS'), '/fr-fr/tag/macos/');
});
await test('blog-tag-slugs matches a tag by identity; a cased slug is kept as written (its lowercase form could be another tag)', () => {
  const meta = { ...META, 'blog-tag-slugs': 'MacOS=Mac-OS' };
  const paths = run('tag/[slug]/index.astro', { base: MAJORITY, meta });
  assert.deepEqual(pages(paths)[0].params.slug, 'Mac-OS');
  assert.deepEqual(forwards(paths).map((p) => [p.params.slug, p.props.forward]),
    [['macos', '/tag/Mac-OS/'], ['macOS', '/tag/Mac-OS/'], ['Astro', '/tag/astro/']], 'every spelling\'s old URL forwards');
  assert.equal(blog.tagHref(meta, 'macOS'), '/tag/Mac-OS/');
  const lower = { ...META, 'blog-tag-slugs': 'MacOS=mac-os' };
  assert.equal(pages(run('tag/[slug]/index.astro', { base: MAJORITY, meta: lower }))[0].params.slug, 'mac-os');
  assert.equal(blog.tagHref({ ...META, 'blog-tag-slugs': 'macOS=MACOS' }, 'macOS'), '/tag/macos/', 'a slug that is the tag\'s own name is lowercased');
});

// ── sitemap ──
await test('🔴 the sitemap lists one URL per tag, the lowercase one', () => {
  const posts = blog.allPosts(MAJORITY);
  assert.deepEqual(tagUrls(posts, META, blog.tagSlugMap(META)), ['/tag/astro/', '/tag/macos/']);
});

// ── locale corpora ──
const LOCALE_META = { ...META, locales: 'en-US, fr-FR' };
const LOCALE = corpus([['2024-03-01', ['MacOS']], ['2024-02-01', ['MacOS']], ['2024-01-01', ['macOS']]], '/s/blog/fr-fr');
await test('🔴 a locale corpus merges its own tags by the same rule, under its own majority spelling', () => {
  const paths = run('[...loc]/tag/[slug]/index.astro', { meta: LOCALE_META, base: MAJORITY, locale: LOCALE });
  assert.deepEqual(pages(paths).map((p) => [p.params.loc, p.params.slug, p.props.tag]), [['fr-fr', 'macos', 'MacOS']]);
  assert.deepEqual(forwards(paths).map((p) => [p.params.slug, p.props.forward]),
    [['MacOS', '/fr-fr/tag/macos/'], ['macOS', '/fr-fr/tag/macos/']]);
  assert.deepEqual(blog.allPosts(LOCALE).map((p) => p.tags), [['MacOS'], ['MacOS'], ['MacOS']]);
});
await test('a locale\'s pager forwards its old cased pages too', () => {
  const paths = run('[...loc]/tag/[slug]/page/[n].astro', { meta: { ...LOCALE_META, 'blog-page-size': '1' }, base: MAJORITY, locale: LOCALE });
  assert.deepEqual(pages(paths).map((p) => `${p.params.loc}/${p.params.slug}/${p.params.n}`), ['fr-fr/macos/2', 'fr-fr/macos/3']);
  // MacOS had two posts (pages 1-2), macOS one (page 1 only): only URLs that existed are forwarded.
  assert.deepEqual(forwards(paths).map((p) => [`${p.params.slug}/${p.params.n}`, p.props.forward]),
    [['MacOS/2', '/fr-fr/tag/macos/page/2/']]);
});

// ── Blogger label pages (keyed by the label as written) ──
await test('label pages: one page per tag under its display name; the merged spelling forwards to it', () => {
  const meta = { lang: 'en-US', 'blog-label-routes': 'true' };
  const paths = run('search/label/[tag]/index.astro', { meta, base: MAJORITY });
  assert.deepEqual(pages(paths).map((p) => p.params.tag), ['macOS', 'Astro']);
  assert.deepEqual(forwards(paths).map((p) => [p.params.tag, p.props.forward]), [['macos', '/search/label/macOS/']]);
});

// ── end to end: what the build writes ──
const page = (fm, heading) => `---\n${fm}\n---\n\n## ${heading}\n%% sitetile: prose %%\n\nBody.\n`;
const IR = {
  '_site.md': '---\nbrand: Tag Case Test\nlang: en\npackages: blog\nblog-path: /blog\nblog-tag-routes: true\n---\n',
  'home.md': page('sitetile-page: home\ntitle: Home', 'Home'),
  'posts/one.md': post('2026-01-01', ['macOS']),
  'posts/two.md': post('2026-01-02', ['macOS']),
  'posts/three.md': post('2026-01-03', ['macos']),
};
if (!existsSync(join(ASTRO, 'node_modules'))) {
  console.log(`  · blog-tag-case END-TO-END SKIPPED — no ${RENDERER_SUBPATH}/node_modules (run npm install there)`);
} else {
  const work = mkdtempSync(join(tmpdir(), 'tile-tag-case-'));
  const irDir = join(work, 'ir');
  for (const [rel, body] of Object.entries(IR)) {
    mkdirSync(dirname(join(irDir, rel)), { recursive: true });
    writeFileSync(join(irDir, rel), body);
  }
  const outDir = join(work, 'out');
  const r = spawnSync(process.execPath, [join(ENGINE, 'packages/build/cli.mjs'), irDir, outDir, '--site-url', 'https://example.com', '--engine', ENGINE], { encoding: 'utf8' });
  const read = (rel) => (existsSync(join(outDir, rel)) ? readFileSync(join(outDir, rel), 'utf8') : null);
  await test('build: the fixture builds', () => {
    assert.equal(r.status, 0, `astro build failed:\n${`${r.stdout}\n${r.stderr}`.slice(-1500)}`);
  });
  await test('🔴 build: /tag/macos/ is the one page, headed macOS, listing all three posts', () => {
    const html = read('tag/macos/index.html');
    assert.ok(html, 'tag/macos/index.html was not written');
    assert.doesNotMatch(html, /http-equiv="refresh"/);
    assert.match(html, />macOS</);
    for (const t of ['Post 2026-01-01', 'Post 2026-01-02', 'Post 2026-01-03']) assert.ok(html.includes(t), `${t} is missing`);
    assert.doesNotMatch(html, />macos</, 'a chip still shows the minority spelling');
  });
  await test('🔴 build: /tag/macOS/ is a forward to /tag/macos/ — 0-second refresh, noindex, canonical to the target', () => {
    const html = read('tag/macOS/index.html');
    assert.ok(html, 'tag/macOS/index.html was not written');
    assert.match(html, /<meta http-equiv="refresh" content="0;url=\/tag\/macos\/">/);
    assert.match(html, /<meta name="robots" content="noindex">/);
    assert.match(html, /<link rel="canonical" href="https:\/\/example\.com\/tag\/macos\/">/);
  });
  await test('🔴 build: sitemap.xml lists the tag once, at its lowercase URL', () => {
    const sitemap = read('sitemap.xml') || '';
    assert.equal((sitemap.match(/\/tag\//g) || []).length, 1, sitemap);
    assert.match(sitemap, /<loc>https:\/\/example\.com\/tag\/macos\/<\/loc>/);
  });
}

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
