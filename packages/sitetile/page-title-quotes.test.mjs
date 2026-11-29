// A quoted page title means the text inside the quotes — on a PAGE as it already did on a post.
//   run: node packages/sitetile/page-title-quotes.test.mjs   (globbed into scripts/test.sh)
//
// 🩸 `title: "About Us"` on a page rendered `<title>&quot;About Us&quot; …`, the quotes included.
// Posts never did: the blog reader (fmStr in lib/blog.mjs) strips them. The page model, parseSite
// over splitFrontmatter in site-core.js, kept them verbatim — so the same line meant two different
// titles depending on which folder the file sat in. Quoting is the natural thing to write (it is
// what YAML means, and what a title with a colon in it needs), so it was not rare.
//
// The rule is the one chrome-copy's unquote() already uses: ONE pair of MATCHING surrounding quotes,
// nothing inside them touched. It is the PAGE model's rule, for `title:` ONLY (parseSite asks
// splitFrontmatter for it; every other key, and all of `_site.md`, stays verbatim):
// the bare reader stays verbatim, because test/family-contract.test.mjs pins it to agree with
// pagetile's book reader, quotes included. A post's reading stays exactly what it was, and
// serializeSite writes back whatever a re-read of the title would otherwise lose.
import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { RENDERER_SUBPATH } from '../build/index.mjs';
import { splitFrontmatter, parseSite, serializeSite } from './site-core.js';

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

let passed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message ? e.message : e)); process.exitCode = 1; }
};

const fm = (line) => `---\nsitetile-page: about\n${line}\n---\n\n## About\n%% sitetile: prose %%\n\nBody.\n`;
const pageMeta = (line) => parseSite(fm(line)).meta;
const readTitle = (v) => pageMeta(`title: ${v}`).title;

// ── the reader ───────────────────────────────────────────────────────────────────────────────
await test('🔴 a double-quoted page title is the text inside the quotes', () => {
  assert.equal(readTitle('"About Us"'), 'About Us');
  assert.equal(parseSite(fm('title: "About Us"')).title, 'About Us');
});
await test('🔴 a single-quoted page title likewise', () => {
  assert.equal(readTitle("'About Us'"), 'About Us');
  assert.equal(parseSite(fm("title: 'About Us'")).title, 'About Us');
});
await test('🔴 inner quotes are content: only the outer pair goes', () => {
  assert.equal(readTitle('"Say "hi" now"'), 'Say "hi" now');
  assert.equal(readTitle('"Say "hi""'), 'Say "hi"');
  assert.equal(readTitle(`"It's here"`), "It's here");
  assert.equal(readTitle(`"'Quoted'"`), "'Quoted'");
});
await test('🔴 quoting keeps the whitespace inside, and "" is an empty value', () => {
  assert.equal(readTitle('" About Us "'), ' About Us ');
  assert.equal(readTitle('""'), '');
});
// The rule is the page TITLE's, and only the title's. 🩸 It first applied to every single-line key
// on a page, so a page's `description: "…"`, `font: "Inter"`, a quoted chrome label — any key the
// title fix was never about — changed meaning too. Each of those keys is read by its own consumer
// (archivePrefixes' unquote, blogLabel, the layout), exactly as it was before the title fix.
await test('🔴 every key but title reads verbatim on a page, quotes included', () => {
  const m = parseSite(fm('title: "About Us"\ndescription: "A page"\nfont: \'Inter\'\nblog-tag-prefix: "Posts tagged "\nsep: "|"')).meta;
  assert.equal(m.title, 'About Us');
  assert.equal(m.description, '"A page"');
  assert.equal(m.font, "'Inter'");
  assert.equal(m['blog-tag-prefix'], '"Posts tagged "');
  assert.equal(m.sep, '"|"');
});
await test('a value that is not one matching pair is left exactly as written', () => {
  assert.equal(readTitle('About Us'), 'About Us');
  assert.equal(readTitle(`"mismatched'`), `"mismatched'`);
  assert.equal(readTitle('"open only'), '"open only');
  assert.equal(readTitle("It's mine"), "It's mine");
  assert.equal(readTitle('"'), '"');
  assert.equal(pageMeta('font: "Inter", sans-serif').font, '"Inter", sans-serif');
});
await test('a quoted "|" title is a value, not a block scalar; block scalars are untouched', () => {
  const m = parseSite('---\ntitle: "|"\nnav: |\n  "Home"\n  About\n---\n').meta;
  assert.equal(m.title, '|');
  assert.equal(m.nav, '"Home"\nAbout', 'lines inside a block are verbatim');
  assert.equal(parseSite('---\ntitle: |\n  "Only"\n---\n').meta.title, '"Only"', 'a one-line block scalar title is a block, not a quoted value');
});
await test('the bare reader stays verbatim — the family contract with the book reader', () => {
  assert.equal(splitFrontmatter(fm('title: "About Us"')).meta.title, '"About Us"');
  assert.equal(splitFrontmatter(fm('title: "About Us"'), { unquote: ['title'] }).meta.title, 'About Us');
});

// ── a post stays as today ────────────────────────────────────────────────────────────────────
await test('a post reads every title exactly as it did', () => {
  // Pinned from the reader as it was before this change (fmStr over the verbatim value).
  const post = (t) => blog.parsePost('x', `---\ntitle: ${t}\ndate: 2026-01-01\n---\nBody.\n`).title;
  assert.equal(post('"About Us"'), 'About Us');
  assert.equal(post("'About Us'"), 'About Us');
  assert.equal(post('"Say "hi" now"'), 'Say "hi" now');
  assert.equal(post('"Say "hi""'), 'Say "hi"');
  assert.equal(post(`"'Quoted'"`), "'Quoted'");
  assert.equal(post(`"mismatched'`), 'mismatched');
});

// ── the site layer (`_site.md`) stays verbatim ───────────────────────────────────────────────
// A decision, pinned. loadSite/siteMeta read `_site.md` with the bare reader, as the family contract
// says (the book reader's twin, quotes included). The post reader's rule (fmStr) is not applied to the
// site layer anywhere: it reads POST frontmatter, and the one site key it reads (`blog-categories`)
// goes through fmStr at its consumer. Quote-sensitive site keys are unquoted by their own consumer
// (archivePrefixes' unquote: `blog-label-prefix: "Posts tagged "`), which a loader-level strip would
// pre-empt — and double-strip a value written `""x""`.
await test('_site.md values reach the blog verbatim; their consumers do any unquoting', () => {
  const site = blog.loadSite({ '/x/content/_site.md': '---\ntitle: "Quote Co"\nblog-label-prefix: "Posts tagged "\nblog-rss-label: "Feed"\n---\n' });
  assert.equal(site.title, '"Quote Co"');
  assert.equal(site['blog-label-prefix'], '"Posts tagged "');
  assert.equal(site['blog-rss-label'], '"Feed"');
  assert.deepEqual(blog.siteMeta({ '/x/content/_site.md': '---\ntitle: "Quote Co"\n---\n' }).title, '"Quote Co"');
});

// ── serializeSite round-trips ────────────────────────────────────────────────────────────────
await test('🔴 serialize → parse gives back every title a quoted source meant', () => {
  for (const t of ['"About Us"', `"'Quoted'"`, '"Say "hi""', '"|"', '">2-"', '" padded "', "'x'"]) {
    const once = parseSite(fm(`title: ${t}`));
    const again = parseSite(serializeSite(once));
    assert.equal(again.title, once.title, `title: ${t}`);
    assert.deepEqual(again.meta, once.meta, `title: ${t}`);
  }
  assert.equal(parseSite(fm('title: "|"')).title, '|');
  assert.equal(parseSite(fm('title: ">2-"')).title, '>2-');
});
await test('🔴 serialize writes every other key back exactly as written — no quotes added', () => {
  const lines = ['blog-tag-prefix: "Posts tagged "', `a: "'Quoted'"`, 'b: "Say "hi""', 'c: "|"', 'e: ""', 'f: plain', "g: 'x'"];
  const src = `---\nsitetile-page: about\ntitle: About Us\n${lines.join('\n')}\n---\n\n## About\n%% sitetile: prose %%\nBody.\n`;
  assert.equal(serializeSite(parseSite(src)), src);
});
await test('serialize is a fixpoint after the first save, and an unquoted page is byte-identical', () => {
  const quoted = fm('title: "About Us"');
  const s1 = serializeSite(parseSite(quoted));
  assert.equal(serializeSite(parseSite(s1)), s1);
  // In the exact shape serializeSite emits (site-core-roundtrip.test.mjs's ruler 1), so equality
  // is about the frontmatter and not a negotiation about the body's blank lines.
  const plain = '---\nsitetile-page: about\ntitle: About Us\n---\n\n## About\n%% sitetile: prose %%\nBody.\n';
  assert.equal(serializeSite(parseSite(plain)), plain);
});

// ── the rendered page ────────────────────────────────────────────────────────────────────────
const page = (slug, title) => `---\nsitetile-page: ${slug}\ntitle: ${title}\n---\n\n## Heading\n%% sitetile: prose %%\n\nBody.\n`;
const IR = {
  '_site.md': '---\nbrand: Quote Test\nlang: en\npackages: blog\n---\n',
  'home.md': page('home', 'Home'),
  'about.md': page('about', '"About Us"'),
  'single.md': page('single', "'Single Quoted'"),
  'inner.md': page('inner', '"The "Best" Day"'),
  'posts/q.md': '---\ntitle: "A Quoted Post"\ndate: 2026-01-01\n---\nBody.\n',
};

if (!existsSync(join(ASTRO, 'node_modules'))) {
  console.log(`  · page-title-quotes END-TO-END SKIPPED — no ${RENDERER_SUBPATH}/node_modules (run npm install there)`);
} else {
  const work = mkdtempSync(join(tmpdir(), 'tile-title-quotes-'));
  let read;
  try {
    const irDir = join(work, 'ir');
    for (const [rel, body] of Object.entries(IR)) {
      mkdirSync(dirname(join(irDir, rel)), { recursive: true });
      writeFileSync(join(irDir, rel), body);
    }
    const outDir = join(work, 'out');
    const r = spawnSync(process.execPath, [join(ENGINE, 'packages/build/cli.mjs'), irDir, outDir, '--site-url', 'https://example.com', '--engine', ENGINE], { encoding: 'utf8' });
    assert.equal(r.status, 0, `astro build failed:\n${`${r.stdout}\n${r.stderr}`.slice(-1500)}`);
    read = (rel) => (existsSync(join(outDir, rel)) ? readFileSync(join(outDir, rel), 'utf8') : null);
  } catch (e) { read = () => { throw e; }; }
  const titleOf = (rel) => {
    const html = read(rel);
    assert.ok(html, `${rel} was not written`);
    return (/<title>([^<]*)<\/title>/.exec(html) || [])[1];
  };

  await test('🔴 rendered: title: "About Us" → <title>About Us…, no &quot;', () => {
    const t = titleOf('about/index.html');
    assert.match(t, /^About Us\b/);
    assert.doesNotMatch(t, /&quot;|&#34;|"/);
  });
  await test("🔴 rendered: title: 'Single Quoted' → <title>Single Quoted…", () => {
    assert.match(titleOf('single/index.html'), /^Single Quoted\b/);
  });
  await test('🔴 rendered: inner quotes survive, the outer pair does not', () => {
    assert.match(titleOf('inner/index.html'), /^The (&quot;|&#34;|")Best(&quot;|&#34;|") Day\b/);
  });
  await test('rendered: a quoted post title is what it was', () => {
    assert.match(titleOf('devlog/q/index.html'), /^A Quoted Post\b/);
  });
  rmSync(work, { recursive: true, force: true });
}

console.log(`\npage-title-quotes: ${passed} passed`);
