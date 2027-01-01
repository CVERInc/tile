// A folder's home.md is the folder's own address, whichever way the Site is built.
//   run: node packages/sitetile/content-home-address.test.mjs   (globbed into scripts/test.sh)
//
// The build command stages `zh-tw/home.md` as `content/zh-tw.md`; a build straight from
// `astro/content/` reads the folder as it is. Both must publish the same pages at the same addresses,
// with the same canonical, language alternates and sitemap. Built here both ways from one source and
// compared. The same builds check that `/preview/` is the book's page only on a Site with a book, and
// that a tag archive never takes the address of a folder's home.md.
//
// The builds need the renderer's dependencies and SAY SO when they are absent.

import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as lingo from './locale.mjs';
import { contentUrls } from './astro/src/lib/sitemap.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ASTRO = join(HERE, 'astro');
const ENGINE = join(HERE, '../..');

let passed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message ? e.message : e)); process.exitCode = 1; }
};

const page = (kind, title, { lang = 'en', extra = '', body = `About ${title}.` } = {}) =>
  `---\nsitetile-page: ${kind}\ntitle: ${title}\nlang: ${lang}\n${extra}---\n\n## ${title}\n\n${body}\n`;
const LIST = (name) => `- [${name}](/about)`;
const IR = {
  '_site.md': '---\nsitetile-page: _site\ntitle: Paper Cranes\nbrand: Paper Cranes\nlocales: en, zh-TW\ngenerator: Example Builder\n---\n',
  'home.md': page('home', 'Root home', { body: LIST('Root popular') }),
  'about.md': page('page', 'About', { body: '[Guide](/docs) and [home](/).' }),
  'zh-tw/home.md': page('home', '紙鶴', { lang: 'zh-TW', extra: 'generator: Another Builder\n' }),
  'zh-tw/about.md': page('page', '關於', { lang: 'zh-TW', body: '[指南](/docs)與[首頁](/)。' }),
  // A plain folder whose name sorts before `home.md`, translated, and one that holds a `content` folder.
  'docs/home.md': page('page', 'Guide', { body: LIST('Guide popular') }),
  'docs/content/parts.md': page('page', 'Parts'),
  'docs/home/home.md': page('page', 'Folding at home'),
  'zh-tw/docs/home.md': page('page', '指南', { lang: 'zh-TW' }),
};
const ADDRESSES = ['/', '/about/', '/docs/', '/docs/content/parts/', '/docs/home/', '/zh-tw/', '/zh-tw/about/', '/zh-tw/docs/'];

// ── the modules ──────────────────────────────────────────────────────────────────────────────────
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === '@sitetile') return { url: pathToFileURL(join(HERE, 'site-core.js')).href, shortCircuit: true };
    return next(spec, ctx);
  },
});
const { contentPageRel, localeEditions } = await import('./astro/src/lib/locale-editions.mjs');
const { footerWidgets, homeSections } = await import('./astro/src/lib/blog.mjs');
const glob = (files) => Object.fromEntries(Object.keys(files).sort().map((rel) => [`../../content/${rel}`, files[rel]]));
const FILES = glob(IR);

await test('the router and the sitemap give every content file one and the same address', () => {
  const routed = Object.entries(FILES).map(([p, raw]) => contentPageRel(p, raw)).filter((rel) => rel !== null);
  assert.deepEqual(routed.map((rel) => (rel === 'home' ? '/' : `/${rel}/`)).sort(), ADDRESSES);
  assert.deepEqual(contentUrls(FILES, { locales: 'en, zh-TW' }), ADDRESSES);
  // No list of languages is needed: the rule is about folders.
  assert.deepEqual(contentUrls(FILES, {}), ADDRESSES);
});

await test('a home in a language folder is that edition, as the one-file form is', () => {
  const { 'zh-tw/home.md': home, ...rest } = IR;
  assert.equal(localeEditions(FILES)?.homesByRel['zh-tw']?.title, '紙鶴');
  assert.equal(localeEditions(glob({ ...rest, 'zh-tw.md': home }))?.homesByRel['zh-tw']?.title, '紙鶴');
});

await test('alternates: a folder page is found in both forms, in every language', () => {
  const at = (subPath, contentRels) => lingo.alternateLocales({ locales: ['en', 'zh-TW'], defaultLocale: 'en', subPath, contentRels });
  assert.deepEqual(at('docs', lingo.contentRelsOf(FILES)), ['en', 'zh-TW']);
  assert.deepEqual(at('docs', new Set(['home', 'docs', 'zh-tw/docs'])), ['en', 'zh-TW']);
  assert.deepEqual(at('', lingo.contentRelsOf(FILES)), ['en', 'zh-TW']);
  assert.deepEqual(at('docs/content/parts', lingo.contentRelsOf(FILES)), ['en']);
  // zh-tw/docs/home.md is the page /zh-tw/docs/, not a translation of /docs/home/.
  assert.deepEqual(at('docs/home', lingo.contentRelsOf(FILES)), ['en']);
});

await test('the Site\'s home is content/home.md, not the home.md of a folder that sorts before it', () => {
  assert.equal(footerWidgets(FILES).popular.items[0].label, 'Root popular');
  assert.deepEqual(homeSections(FILES).map((s) => s.title), ['Root home']);
  const { 'home.md': root, ...folders } = IR;
  assert.equal(footerWidgets(glob(folders)), null);
  assert.deepEqual(homeSections(glob(folders)), []);
});

// ── the two builds ───────────────────────────────────────────────────────────────────────────────
const walk = (dir) => (existsSync(dir) ? readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? walk(p) : [p];
}) : []);
const write = (dir, files) => {
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), body);
  }
  return dir;
};
const result = (r, outDir) => ({
  code: r.status,
  log: `${r.stdout || ''}\n${r.stderr || ''}`,
  files: Object.fromEntries(walk(outDir).map((p) => [relative(outDir, p), p])),
  read(rel) { return readFileSync(join(outDir, rel), 'utf8'); },
});
const TIMEOUT = 240_000;
const work = mkdtempSync(join(tmpdir(), 'content-home-'));

/** The build command: packages/build/cli.mjs over an IR directory. */
function buildByCommand(name, files, book) {
  const ir = write(join(work, name, 'ir'), files);
  const outDir = join(work, name, 'out');
  const books = book ? ['--pagetile', write(join(work, name, 'books'), { 'a.book.md': book })] : [];
  return result(spawnSync(process.execPath, [join(ENGINE, 'packages/build/cli.mjs'), ir, outDir, '--site-url', 'https://example.com', '--engine', ENGINE, ...books],
    { encoding: 'utf8', timeout: TIMEOUT }), outDir);
}

/** `astro build` with the same files placed in content/ as they are. */
function buildDirect(name, files, book, posts = {}) {
  const dir = mkdtempSync(join(HERE, '.smoke-content-home-'));
  try {
    cpSync(ASTRO, dir, { recursive: true, filter: (src) => !/[\\/](node_modules|\.astro|dist[^\\/]*)(?:[\\/]|$)/.test(src) });
    symlinkSync(join(ASTRO, 'node_modules'), join(dir, 'node_modules'), 'dir');
    for (const folder of ['content', 'blog', 'public']) {
      rmSync(join(dir, folder), { recursive: true, force: true });
      mkdirSync(join(dir, folder));
    }
    write(join(dir, 'content'), files);
    write(join(dir, 'blog'), posts);
    if (book) write(join(dir, 'pagetile'), { 'a.book.md': book });
    const outDir = join(work, name, 'out');
    return result(spawnSync('npx', ['astro', 'build', '--outDir', outDir],
      { cwd: dir, encoding: 'utf8', timeout: TIMEOUT, env: { ...process.env, SITE_URL: 'https://example.com', SITE_ID: '' } }), outDir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const PDF_BOOK = '---\ntitle: Folding Notes\nsource: pdf\nfile: /notes.pdf\n---\n';
const BOOK = '---\ntitle: Folding Notes\n---\n\n# First fold\n\nFold the sheet in half.\n';
const built = (b) => { assert.equal(b.code, 0, b.log.slice(-2000)); return b; };
const htmlOf = (b) => Object.keys(b.files).filter((f) => f.endsWith('.html')).sort();
const canonicalOf = (html) => (/<link rel="canonical" href="([^"]*)"/.exec(html) || [])[1];
const alternatesOf = (html) => [...html.matchAll(/<link rel="alternate" hreflang="([^"]*)" href="([^"]*)"/g)].map((m) => `${m[1]} ${m[2]}`);
const sitemapOf = (b) => [...b.read('sitemap.xml').matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]).sort();

if (!existsSync(join(ASTRO, 'node_modules'))) {
  console.log('  · content-home-address BUILT HALF SKIPPED — no packages/sitetile/astro/node_modules (run npm install there)');
} else {
  const command = buildByCommand('command', IR);
  // The pdf book changes no page: the reader does not show one yet.
  const direct = buildDirect('direct', IR, PDF_BOOK);

  await test('🔴 both builds publish the same pages, byte for byte', () => {
    assert.deepEqual(htmlOf(built(direct)), htmlOf(built(command)));
    for (const rel of htmlOf(command)) assert.equal(direct.read(rel), command.read(rel), rel);
  });

  await test('🔴 every page is at its folder\'s address, with its canonical, alternates and sitemap line', () => {
    for (const b of [built(command), built(direct)]) {
      for (const at of ADDRESSES) assert.equal(canonicalOf(b.read(`${at.slice(1)}index.html`)), `https://example.com${at}`);
      assert.deepEqual(htmlOf(b).filter((f) => /(^|\/)home\//.test(f)), ['docs/home/index.html']);
      assert.deepEqual(sitemapOf(b), ADDRESSES.map((at) => `https://example.com${at}`).sort());
      for (const [en, zh] of [['/', '/zh-tw/'], ['/about/', '/zh-tw/about/'], ['/docs/', '/zh-tw/docs/']]) {
        for (const at of [en, zh]) {
          const alternates = alternatesOf(b.read(`${at.slice(1)}index.html`));
          for (const href of [en, zh]) assert.ok(alternates.some((a) => a.endsWith(` https://example.com${href}`)), `${at} names ${href}: ${alternates}`);
        }
      }
      assert.ok(b.files['zh-tw/404.html'], 'the translated edition has its own 404');
    }
  });

  await test('the build log names the file that is there', () => {
    assert.match(direct.log, /generator in content\/zh-tw\/home\.md is IGNORED/);
    assert.doesNotMatch(direct.log, /content\/zh-tw\.md/);
  });

  await test('🔴 no /preview/ on a Site without a book the reader shows; a pdf book is still named in the log', () => {
    for (const b of [built(command), built(direct)]) assert.deepEqual(Object.keys(b.files).filter((f) => f.startsWith('preview')), []);
    assert.match(direct.log, /the book "Folding Notes" declares `source: pdf`/);
    assert.doesNotMatch(command.log, /pagetile: the book/);
  });

  await test('/preview/ and its chapters are there on a Site with a book', () => {
    const b = built(buildByCommand('book', IR, BOOK));
    assert.match(b.read('preview/index.html'), /<h1[^>]*>Folding Notes<\/h1>/);
    assert.equal(Object.keys(b.files).filter((f) => f.startsWith('preview/') && f.endsWith('.html')).length, 2);
    // One page per Site, not one per language, so it offers no other language.
    assert.match(b.read('index.html'), /id="signet-locale-banner"/);
    assert.doesNotMatch(b.read('preview/index.html'), /id="signet-locale-banner"/);
  });

  // The author's own page named `preview`, in both forms of the file.
  const OWN = page('page', 'Early look', { body: 'Cranes of next spring.' });
  const conflicts = (b) => b.log.split('\n').filter((l) => /conflict|could not render/i.test(l));
  await test('🔴 without a book, a page of the Site\'s own named `preview` is published at /preview/', () => {
    for (const b of [buildByCommand('own', { ...IR, 'preview.md': OWN }), buildByCommand('own-folder', { ...IR, 'preview/home.md': OWN }),
      buildDirect('own-direct', { ...IR, 'preview/home.md': OWN }, PDF_BOOK)]) {
      assert.match(built(b).read('preview/index.html'), /Cranes of next spring\./);
      assert.equal(canonicalOf(b.read('preview/index.html')), 'https://example.com/preview/');
      assert.ok(sitemapOf(b).includes('https://example.com/preview/'));
      assert.deepEqual(conflicts(b), []);
    }
  });

  await test('with a book, /preview/ stays the book\'s page', () => {
    const html = built(buildByCommand('own-book', { ...IR, 'preview.md': OWN }, BOOK)).read('preview/index.html');
    assert.match(html, /<h1[^>]*>Folding Notes<\/h1>/);
    assert.doesNotMatch(html, /Cranes of next spring/);
  });

  await test('🔴 tags that differ only in case do not merge onto the address of a folder\'s home.md', () => {
    const post = (title, tag) => `---\ntitle: ${title}\npubDate: 2026-01-0${title.length}\ntags: ["${tag}"]\n---\n\nBody.\n`;
    const b = built(buildDirect('tags', {
      ...IR,
      '_site.md': IR['_site.md'].replace('locales:', 'packages: blog\nblog-path: /blog\nblog-tag-routes: true\nlocales:'),
      'tag/paper/home.md': page('page', 'All about paper'),
    }, '', { 'one.md': post('One', 'Paper'), 'three.md': post('Three', 'paper') }));
    const warnings = b.log.split('\n').filter((l) => l.includes('[sitetile] tag archive'));
    assert.equal(warnings.length, 1, `the tags merged without a word: ${warnings}`);
    assert.match(warnings[0], /the page content\/tag\/paper\/home\.md/);
  });

  await test('🔴 two files for one address stop the build, and the message names both', () => {
    const b = buildDirect('twice', { ...IR, 'zh-tw.md': page('home', '紙鶴二', { lang: 'zh-TW' }) });
    assert.notEqual(b.code, 0, 'one of the two pages was dropped without a word');
    assert.match(b.log, /content\/zh-tw\/home\.md and content\/zh-tw\.md are both the page at \/zh-tw\//);
  });
}

console.log(`\n${passed} passed`);
if (process.exitCode) console.error('FAILED');
