// reef#4008 T5: with SCRIPT_BASE set, the layout, the section components and the system pages load
// the renderer's own scripts from `<SCRIPT_BASE>/site-runtime/<version>/` instead of inlining them
// or bundling them into the site's own `/_astro/`. This file builds two real sites that way and
// reads every <script> a browser would run on every page they wrote.
//   run: node packages/sitetile/script-base-layout.test.mjs
//
// What a page may carry in that mode:
//   · a runtime tag: `src` exactly `<SCRIPT_BASE>/site-runtime/<version>/<a file of ENTRIES>`,
//     `type="module"` for a module entry and no `type` for a classic (parser-blocking) one;
//   · a script the site's AUTHOR wrote (an embed). Never rewritten, never removed: the fixture has
//     exactly one, and this file fails if it stops seeing it — that is the control that shows the
//     audit reads what is on the page rather than what the layout meant to write;
//   · one of the scripts listed under NOT SWITCHED YET, which have no runtime entry to point at.
// Anything else is a script of the renderer's own that still runs from the page, and fails.
//
// NOT SWITCHED YET (packages/site-runtime/entries.mjs says why: each assigns a `src` property, which
// the runtime scan refuses, and whether to except or rewrite them is not decided):
//   · the YouTube line's click-to-play script (inline, the exact YOUTUBE_LINE_SCRIPT text);
//   · the blog archive island (one module script on a page that carries the `data-bl-copy` block);
//   · the book reader (pages/preview/[chapter].astro; only the book's own page is checked here).
// They are pinned by shape and by count below, so the list cannot grow unseen, and the day one of
// them gets a runtime entry this file goes red until its allowance is deleted.
import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

import { RUNTIME_VERSION } from './astro/src/lib/site-data.mjs';
import { YOUTUBE_LINE_SCRIPT } from './youtube-line-script.js';
import { INBOX_FORM_SCRIPT } from './inbox-form-script.js';
import { ENTRIES } from '../site-runtime/entries.mjs';
import { buildSite, RENDERER_SUBPATH } from '../build/index.mjs';
import { inboxFormTag, moveInlineScripts } from './astro/script-base-pass.mjs';

const ENGINE = fileURLToPath(new URL('../..', import.meta.url));
const ASTRO = join(ENGINE, RENDERER_SUBPATH);
const NO_ASTRO_DEPS = !existsSync(join(ASTRO, 'node_modules'))
  && 'SKIPPED — no packages/sitetile/astro/node_modules';
const SCRIPT_BASE = 'https://scripts.example.net/corals';
const RUNTIME_PREFIX = `${SCRIPT_BASE}/site-runtime/${RUNTIME_VERSION}/`;
const KIND = new Map(ENTRIES.map((e) => [e.name, e.kind]));
const DATA_TYPES = new Set(['application/ld+json', 'application/json', 'importmap', 'speculationrules']);

const parse5 = () => createRequire(join(ASTRO, 'package.json'))('parse5');

/** Every *.html under `dir`, as sorted `/`-separated relative paths. */
function htmlFiles(dir) {
  const out = [];
  (function walk(abs, rel) {
    for (const name of readdirSync(abs)) {
      const p = join(abs, name);
      const r = rel ? `${rel}/${name}` : name;
      if (statSync(p).isDirectory()) walk(p, r);
      else if (name.endsWith('.html')) out.push(r);
    }
  })(dir, '');
  return out.sort();
}

/** The scripts of one page a browser runs, in tree order: `{ src, type, text }`. A <template>'s
 *  contents are inert and are not walked. */
function executableScripts(html, parse) {
  const out = [];
  (function walk(node) {
    if (node.tagName === 'script') {
      const attr = (n) => node.attrs.find((a) => a.name === n)?.value;
      const type = (attr('type') ?? '').trim().toLowerCase().split(';')[0];
      if (!DATA_TYPES.has(type)) out.push({ src: attr('src') ?? null, type, attrs: node.attrs.map((a) => a.name).sort(), text: node.childNodes.map((c) => c.value ?? '').join('') });
    }
    for (const c of node.childNodes || []) walk(c);
  })(parse(html));
  return out;
}

/**
 * Sort every executable script of a built site into what it is.
 * @returns {{ runtime: Map<string, string[]>, owner: object[], waiting: object[], stray: string[], pages: string[] }}
 */
function audit(dist) {
  const { parse } = parse5();
  const res = { runtime: new Map(), owner: [], waiting: [], stray: [], pages: htmlFiles(dist), forms: [] };
  for (const page of res.pages) {
    const html = readFileSync(join(dist, page), 'utf8');
    const hasBlogCopy = /<script type="application\/json" data-bl-copy/.test(html);
    let archive = 0;
    const formTags = [];
    for (const s of executableScripts(html, parse)) {
      const say = s.src ? `src ${s.src}` : `inline (${s.text.length} chars) ${JSON.stringify(s.text.trim().slice(0, 60))}`;
      if (s.src && s.src.startsWith(RUNTIME_PREFIX)) {
        const file = s.src.slice(RUNTIME_PREFIX.length);
        const kind = KIND.get(file);
        if (!kind) { res.stray.push(`${page}: ${say} — not a file of the runtime's entry list`); continue; }
        if (s.text !== '') { res.stray.push(`${page}: ${say} — a runtime tag with text of its own`); continue; }
        const wantAttrs = kind === 'module' ? ['src', 'type'] : ['src'];
        if ((kind === 'module') !== (s.type === 'module') || JSON.stringify(s.attrs) !== JSON.stringify(wantAttrs)) {
          res.stray.push(`${page}: ${say} — a ${kind} entry written as <script ${s.attrs.join(' ')}> type=${JSON.stringify(s.type)}`);
          continue;
        }
        if (!res.runtime.has(file)) res.runtime.set(file, []);
        res.runtime.get(file).push(page);
        if (file === 'inbox-form.js') formTags.push(s);
        continue;
      }
      if (!s.src && s.type === '' && s.text === YOUTUBE_LINE_SCRIPT) { res.waiting.push({ page, what: 'youtube-line' }); continue; }
      if (s.type === 'module' && hasBlogCopy && archive === 0 && (!s.src || s.src.startsWith('/_astro/'))) {
        archive++;
        res.waiting.push({ page, what: 'blog-archive' });
        continue;
      }
      if (s.src && !s.src.startsWith('/')) { res.owner.push({ page, src: s.src }); continue; }
      res.stray.push(`${page}: ${say}`);
    }
    const sections = (html.match(/class="[^"]*\bst-form-section\b[^"]*"[^>]*\sdata-inbox-copy=|data-inbox-copy="[^"]*"[^>]*class="[^"]*\bst-form-section\b/g) || []).length;
    res.forms.push({ page, sections, tags: formTags.length });
  }
  return res;
}

const failText = (list) => `\n  ${list.slice(0, 40).join('\n  ')}${list.length > 40 ? `\n  … and ${list.length - 40} more` : ''}`;

// ── Build 1: the renderer's own fixture (astro/content, astro/blog), as the smoke builds it ────────
let ownBuild = null;
function buildOwnFixture() {
  if (ownBuild) return ownBuild;
  const out = join(mkdtempSync(join(tmpdir(), 't5-own-')), 'dist');
  const r = spawnSync('npx', ['astro', 'build', '--outDir', out], {
    cwd: ASTRO, encoding: 'utf8',
    env: { ...process.env, SITE_ID: 'smoke-site', PLATFORM_ORIGIN: 'https://platform.example', SCRIPT_BASE },
  });
  assert.equal(r.status, 0, `astro build of the renderer's own fixture failed:\n${(r.stdout + r.stderr).slice(-3000)}`);
  return (ownBuild = out);
}

// ── Build 2: a site that turns on what that fixture does not ───────────────────────────────────────
let featureBuild = null;
async function buildFeatureSite() {
  if (featureBuild) return featureBuild;
  const root = mkdtempSync(join(tmpdir(), 't5-features-'));
  const irDir = join(root, 'ir');
  const outDir = join(root, 'out');
  mkdirSync(join(irDir, 'posts'), { recursive: true });
  writeFileSync(join(irDir, '_site.md'), [
    '---',
    'title: Feature Site',
    'lang: en-US',
    'locales: en-US, zh-TW',
    'packages: pwa, blog, bleedblend',
    'nav: Home /',
    'color-scheme: toggle',
    'age-gate: true',
    'age-gate-key: feature-gate',
    'blog-canonical-redirects: p,cat',
    'blog-search: true',
    'blog-label-routes: true',
    'header-actions: Cart=cart toggle cart',
    'header-actions-cart-guild: feature-cart',
    '---',
    '',
  ].join('\n'));
  writeFileSync(join(irDir, 'home.md'), [
    '---', 'sitetile-page: home', 'title: Home', '---', '',
    '## Wall', '%% sitetile: grid cols=3 pack=masonry %%', '### One', 'First.', '', '### Two', 'Second.', '',
    '## Shelf', '%% sitetile: grid cols=3 filter=All %%', '### Red [Warm]', 'A.', '', '### Blue [Cool]', 'B.', '',
    '##', '%% sitetile: carousel layout=hero %%', '### Dawn', '![Hills](/dawn.svg)', '### Dusk', '![Water](/dusk.svg)', '',
  ].join('\n'));
  // The only blog post has no image. A posts carousel must use the filtered slide count.
  const empty = '##\n%% sitetile: carousel layout=hero %%\n';
  const single = empty + '### Dawn\n![Hills](/dawn.svg)\n';
  for (const [slug, body] of Object.entries({
    empty, posts: empty.replace('hero', 'hero posts=3'), single,
    later: empty + '\n' + single,
    headed: single.replace('##\n', '## Gallery\n'),
    literal: '## Example\n%% sitetile: embed %%\n<code>data-dynamic-coral="carousel-hero"</code>\n',
    embed: '##\n%% sitetile: embed %%\n<section data-dynamic-coral="carousel-hero"><div class="st-car-viewport"></div></section>\n',
  })) {
    writeFileSync(join(irDir, slug + '.md'), [
      '---', 'sitetile-page: home', 'header: overlay', '---', '', body,
      '## Studies', '%% sitetile: hero layers=/dusk.svg %%', '',
    ].join('\n'));
  }
  writeFileSync(join(irDir, 'posts', 'first-post.md'), [
    '---', 'title: "First post"', 'description: "A post with a label."', 'pubDate: 2026-01-02', 'tags: ["alpha"]', '---', '',
    'Body of the first post.', '',
  ].join('\n'));
  const prev = process.env.SCRIPT_BASE;
  process.env.SCRIPT_BASE = SCRIPT_BASE;
  try {
    const res = await buildSite({ irDir, engineDir: ENGINE, outDir, siteId: 'feature-site', siteUrl: 'https://site.example' });
    assert.equal(res.code, 0, 'astro build of the feature site failed');
  } finally {
    if (prev === undefined) delete process.env.SCRIPT_BASE;
    else process.env.SCRIPT_BASE = prev;
  }
  return (featureBuild = outDir);
}

// ── Build 3: a site with a book, for the book's page (/preview/) ───────────────────────────────────
let bookBuild = null;
async function buildBookSite() {
  if (bookBuild) return bookBuild;
  const root = mkdtempSync(join(tmpdir(), 't5-book-'));
  const irDir = join(root, 'ir');
  const pagetileDir = join(root, 'books');
  const outDir = join(root, 'out');
  mkdirSync(irDir);
  mkdirSync(pagetileDir);
  writeFileSync(join(irDir, 'home.md'), '---\nsitetile-page: home\ntitle: Home\n---\n\n## Home\n\nA home page.\n');
  writeFileSync(join(pagetileDir, 'folds.book.md'), '---\ntitle: Folds\n---\n\n# One\n\nA page.\n');
  const prev = process.env.SCRIPT_BASE;
  process.env.SCRIPT_BASE = SCRIPT_BASE;
  try {
    const res = await buildSite({ irDir, engineDir: ENGINE, outDir, pagetileDir, siteId: 'book-site', siteUrl: 'https://site.example' });
    assert.equal(res.code, 0, 'astro build of the book site failed');
  } finally {
    if (prev === undefined) delete process.env.SCRIPT_BASE;
    else process.env.SCRIPT_BASE = prev;
  }
  return (bookBuild = outDir);
}

test('T5: with SCRIPT_BASE set, the book\'s page runs no renderer script from the page', { skip: NO_ASTRO_DEPS }, async () => {
  const a = audit(await buildBookSite());
  assert.deepEqual(a.runtime.get('preview-gate.js'), ['preview/index.html']);
  assert.deepEqual(a.stray.filter((s) => s.startsWith('preview/index.html')), []);
});

test('T5: with SCRIPT_BASE set, no page of the renderer\'s own fixture runs a renderer script from the page', { skip: NO_ASTRO_DEPS }, () => {
  const a = audit(buildOwnFixture());
  assert.ok(a.pages.length >= 30, `expected the whole fixture, got ${a.pages.length} pages`);
  assert.deepEqual(a.stray, [], `renderer scripts that do not come from the script base:${failText(a.stray)}`);
  // the control: the one script the fixture's author wrote is still there, as written
  assert.equal(a.owner.length, 1, `expected exactly one author-written script, saw ${JSON.stringify(a.owner)}`);
  assert.equal(a.owner[0].page, 'forms/index.html');
  assert.ok(!a.owner[0].src.startsWith(SCRIPT_BASE), 'the author\'s script must not be rewritten to the script base');
  // what is still on the page, by name and by count
  const waiting = a.waiting.map((w) => w.what).sort();
  assert.deepEqual([...new Set(waiting)], ['youtube-line'], `not-switched-yet scripts on this fixture: ${JSON.stringify(a.waiting)}`);
  assert.equal(waiting.length, 1);
  for (const file of ['announce-card.js', 'announce-guard.js', 'carousel.js', 'header-actions-cart.js', 'header-actions.js',
    'header-overlay.js', 'hero-parallax.js', 'inbox-bubble-loader.js', 'inbox-form.js', 'language-chooser.js',
    'locale-banner.js', 'preload-release.js']) {
    assert.ok(a.runtime.has(file), `the fixture no longer exercises ${file}`);
  }
  assert.equal(a.runtime.get('header-overlay.js').length, a.pages.length, 'header-overlay.js is on every page');
});

test('T5: an inbox form page loads inbox-form.js once, however many forms it has, and no inline copy remains', { skip: NO_ASTRO_DEPS }, () => {
  const dist = buildOwnFixture();
  const a = audit(dist);
  const withForms = a.forms.filter((f) => f.sections > 0);
  assert.ok(withForms.length >= 2, 'the fixture has pages with inbox forms');
  assert.ok(withForms.some((f) => f.sections > 1), 'the fixture has a page with more than one inbox form');
  for (const f of a.forms) assert.equal(f.tags, f.sections > 0 ? 1 : 0, `${f.page}: ${f.sections} inbox form section(s), ${f.tags} inbox-form.js tag(s)`);
  for (const page of a.pages) {
    assert.ok(!readFileSync(join(dist, page), 'utf8').includes("document.currentScript.closest('.st-form-section')"), `${page} still carries the inline form script`);
  }
});

test('T5: the announce guard stays a classic script directly after its card', { skip: NO_ASTRO_DEPS }, () => {
  const html = readFileSync(join(buildOwnFixture(), 'announce-card/index.html'), 'utf8');
  assert.match(html, new RegExp(`</aside>\\s*<script src="${RUNTIME_PREFIX.replace(/[.]/g, '\\.')}announce-guard\\.js"></script>`));
});

test('T5: with SCRIPT_BASE set, a site with the remaining features on runs no renderer script from the page', { skip: NO_ASTRO_DEPS }, async () => {
  const a = audit(await buildFeatureSite());
  assert.deepEqual(a.stray, [], `renderer scripts that do not come from the script base:${failText(a.stray)}`);
  assert.deepEqual(a.owner, []);
  assert.deepEqual([...new Set(a.waiting.map((w) => w.what))], ['blog-archive'], `not-switched-yet scripts on this site: ${JSON.stringify(a.waiting)}`);
  for (const file of ['age-gate.js', 'appbar.js', 'bleedblend.js', 'blog-search.js', 'canonical-redirect.js', 'carousel-hero.js', 'grid-filter.js',
    'grid-masonry.js', 'head.js', 'label-filter.js', 'theme-toggle.js']) {
    assert.ok(a.runtime.has(file), `the feature site does not exercise ${file}`);
  }
});

test('only a leading headingless carousel with slides replaces the header script', { skip: NO_ASTRO_DEPS }, async () => {
  const dist = await buildFeatureSite();
  const owners = {};
  for (const slug of ['empty', 'posts', 'later', 'headed', 'single', 'embed', 'literal']) {
    const html = readFileSync(join(dist, slug, 'index.html'), 'utf8');
    assert.match(html, /data-page="home"/);
    assert.match(html, /data-header="overlay"/);
    assert.match(html, /class="[^"]*st-hero-layered/);
    const count = (html.match(/class="st-car-cell /g) || []).length;
    assert.equal(count, ['later', 'headed', 'single'].includes(slug) ? 1 : 0, slug);
    if (slug === 'empty' || slug === 'posts') {
      assert.ok(html.includes('data-dynamic-coral="carousel"'), slug);
      assert.ok(html.includes(RUNTIME_PREFIX + 'carousel.js'), slug);
      assert.ok(!html.includes('carousel-hero'), slug);
    }
    owners[slug] = html.split(RUNTIME_PREFIX + 'header-overlay.js').length - 1;
  }
  assert.deepEqual(owners, { empty: 1, posts: 1, later: 1, headed: 1, single: 0, embed: 1, literal: 1 });
});

test('literal markup and an incomplete embed do not load the hero carousel sheet', { skip: NO_ASTRO_DEPS }, async () => {
  const dist = await buildFeatureSite();
  const read = slug => readFileSync(join(dist, slug, 'index.html'), 'utf8');
  assert.match(read('single'), /\.st-car-hero\b/);
  for (const slug of ['literal', 'embed']) {
    const html = read(slug);
    assert.ok(html.includes('data-dynamic-coral="carousel-hero"'), slug);
    assert.ok(!html.includes('.st-car-hero'), slug + ' gained the slideshow sheet');
  }
});

test('a standalone carousel needs live markup and an executable client', { skip: NO_ASTRO_DEPS }, async () => {
  const { firstCarouselHero } = await import('./astro/src/lib/carousel-hero.mjs');
  const { embed } = JSON.parse(readFileSync(join(ENGINE, 'packages/dynamic-corals/carousel-hero/metadata.json'), 'utf8'));
  assert.deepEqual(firstCarouselHero(embed), { leading: true });
  assert.deepEqual(firstCarouselHero('<section>' + embed + '</section>'), { leading: false });
  assert.equal(firstCarouselHero('<template>' + embed + '</template>'), null);
  assert.equal(firstCarouselHero('<!--' + embed + '-->'), null);
  assert.equal(firstCarouselHero(embed.replace('<script ', '<script type="application/json" ')), null);
  assert.equal(firstCarouselHero(embed.replace('<script ', '<script nomodule ')), null);
});

test('T5: between them the three builds load every entry of the runtime', { skip: NO_ASTRO_DEPS }, async () => {
  const seen = new Set([...audit(buildOwnFixture()).runtime.keys(), ...audit(await buildFeatureSite()).runtime.keys(),
    ...audit(await buildBookSite()).runtime.keys()]);
  assert.deepEqual([...seen].sort(), ENTRIES.map((e) => e.name).sort());
});

// The bundler still WRITES a file under /_astro/ for a processed script whose branch no page
// rendered (measured: it bundles every script it finds in the source, rendered or not). Those files
// are on no page, and a policy that names only the script base does not allow them as a source.
// What is pinned here is that no page LOADS one — other than the blog archive island's.
test('T5: with SCRIPT_BASE set, the only script file of the site\'s own that a page loads is the blog archive island\'s', { skip: NO_ASTRO_DEPS }, async () => {
  for (const dist of [buildOwnFixture(), await buildFeatureSite()]) {
    const loaded = new Set();
    for (const page of htmlFiles(dist)) for (const m of readFileSync(join(dist, page), 'utf8').matchAll(/<script[^>]*\ssrc="(\/[^"]*)"/g)) loaded.add(m[1]);
    assert.ok(loaded.size <= 1, `pages load ${JSON.stringify([...loaded])}`);
    for (const f of loaded) assert.match(f, /^\/_astro\/SiteLayout\.astro_astro_type_script_[A-Za-z0-9_.-]+\.js$/);
  }
});

// ── The build-time pass, on its own ────────────────────────────────────────────────────────────────

const FORM_INLINE = `<script>${INBOX_FORM_SCRIPT}</script>`;
const TAG = inboxFormTag(SCRIPT_BASE, RUNTIME_VERSION);
const page = (body) => Buffer.from(`<!DOCTYPE html><html><head><title>t</title></head><body>${body}</body></html>`, 'utf8');

test('pass: the tag it writes is the module tag of inbox-form.js under the script base', () => {
  assert.equal(TAG, `<script type="module" src="${RUNTIME_PREFIX}inbox-form.js"></script>`);
});

test('pass: every exact inline copy goes, the first becomes the module tag, every other byte stays', () => {
  const { parse } = parse5();
  const before = page(`<section class="st-form-section" data-inbox-copy="{}">é${FORM_INLINE}</section><p>mid — ü</p><section class="st-form-section" data-inbox-copy="{}">${FORM_INLINE}</section>`);
  const after = moveInlineScripts(before, parse, [{ text: INBOX_FORM_SCRIPT, tag: TAG }]);
  assert.equal(after.toString('utf8'), page(`<section class="st-form-section" data-inbox-copy="{}">é${TAG}</section><p>mid — ü</p><section class="st-form-section" data-inbox-copy="{}"></section>`).toString('utf8'));
});

test('pass: a page without the script is returned as the same bytes', () => {
  const { parse } = parse5();
  const before = page('<p>nothing here</p><script>var a = 1;</script>');
  assert.ok(moveInlineScripts(before, parse, [{ text: INBOX_FORM_SCRIPT, tag: TAG }]).equals(before));
});

test('pass: only a real, attribute-less <script> element with exactly that text is touched', () => {
  const { parse } = parse5();
  const cases = [
    `<!-- ${FORM_INLINE} -->`,                                             // a comment
    `<textarea>${FORM_INLINE}</textarea>`,                                 // text of a textarea
    `<template>${FORM_INLINE}</template>`,                                 // inert template contents
    `<script type="text/plain">${INBOX_FORM_SCRIPT}</script>`,             // has an attribute
    `<script>${INBOX_FORM_SCRIPT} </script>`,                              // one more character
    `<script>${INBOX_FORM_SCRIPT.replace('st-form-section', 'st-form-sectioN')}</script>`,
  ];
  for (const c of cases) {
    const before = page(c);
    assert.ok(moveInlineScripts(before, parse, [{ text: INBOX_FORM_SCRIPT, tag: TAG }]).equals(before), `changed: ${c.slice(0, 50)}`);
  }
});
