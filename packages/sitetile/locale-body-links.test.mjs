// A site-internal link in the text of a translated page keeps the reader in that language.
//   run: node packages/sitetile/locale-body-links.test.mjs   (globbed into scripts/test.sh)
//
// `[About](/about)` on a page under /zh-tw/ was rendered as written, so it opened the DEFAULT
// language's /about even where /zh-tw/about had been built. The rule held here: the link takes the
// page's language prefix when that language has the page, and is left exactly as written when it does
// not — a detour through the other language, never a 404. A link to the page's own original is left as
// written too: with the prefix it would open the page it is on.
//
// Three halves: the pure rule (locale.mjs), the reference renderer (site-core.js), and a real build
// read back from disk, where "the page exists" is asked of the files the build wrote. The build needs
// the renderer's dependencies and SAYS SO when they are absent, like form-home-locale.test.mjs.

import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildSite, RENDERER_SUBPATH } from '../build/index.mjs';
import { parseSite, renderSiteToHtml } from './site-core.js';
import * as lingo from './locale.mjs';

const ENGINE = fileURLToPath(new URL('../..', import.meta.url));

let passed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message ? e.message : e)); process.exitCode = 1; }
};

// ── the rule ─────────────────────────────────────────────────────────────────────────────────────
const LOCALES = 'en, zh-TW, ja';
const PAGES = new Set(['home', 'about', 'only-en', 'legal/terms', 'shop', '關於', 'r&d',
  'zh-tw', 'zh-tw/about', 'zh-tw/legal/terms', 'zh-tw/shop', 'zh-tw/language', 'zh-tw/checkout/done', 'zh-tw/關於', 'zh-tw/r&d',
  'ja/about']);
const BUILT = (path, loc) => loc === 'zh-tw' && path.replace(/\/$/, '') === '/devlog/both';
const rule = (pathname = '/zh-tw/links/', over = {}) => lingo.localeLinkPrefix({ locales: LOCALES, pathname, pages: PAGES, built: BUILT, ...over });
const at = (href, pathname) => { const of = rule(pathname); return (of ? of(href) : '') + href; };

await test('🔴 a page the language has → its prefix; query, anchor and slashes stay the author\'s', () => {
  assert.equal(at('/about'), '/zh-tw/about');
  assert.equal(at('/about/'), '/zh-tw/about/');
  assert.equal(at('/about?x=1#y'), '/zh-tw/about?x=1#y');
  assert.equal(at('/legal/terms#top'), '/zh-tw/legal/terms#top');
  assert.equal(at('/'), '/zh-tw/');
  assert.equal(at('/#news'), '/zh-tw/#news');
  assert.equal(at('/about', '/ja/x/'), '/ja/about');
});

await test('a CJK page is found in either spelling of its address', () => {
  assert.equal(at('/關於'), '/zh-tw/關於');
  assert.equal(at('/%E9%97%9C%E6%96%BC'), '/zh-tw/%E9%97%9C%E6%96%BC');
});

await test('🔴 a page the language does not have → as written', () => {
  for (const href of ['/only-en', '/nowhere', '/About', '/legal', '/about/more']) assert.equal(at(href), href);
  assert.equal(at('/', '/ja/about/'), '/', 'ja has pages but no home');
});

await test('🔴 a page in a folder named `home` is not the language\'s home', () => {
  const of = rule('/zh-tw/about/', { pages: new Set(['home', 'zh-tw/about', 'zh-tw/home']) });
  assert.deepEqual(['/', '/home'].map((href) => of(href) + href), ['/', '/zh-tw/home']);
});

await test('🔴 a generated blog page counts where the blog says it is built', () => {
  assert.equal(at('/devlog/both'), '/zh-tw/devlog/both');
  assert.equal(at('/devlog/both', '/ja/about/'), '/devlog/both');
  assert.equal(at('/devlog/solo'), '/devlog/solo');
});

// The archive pages are file routes: written under /category and /tag whatever the Site's
// `blog-category-base` / `blog-tag-base` say (those two settings shape the LINKS the blog draws, not
// where the pages land). blog.mjs reads the model layer as `@sitetile`, an Astro build alias plain
// node cannot resolve — the same seam blog-locale-archives.test.mjs teaches the resolver.
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === '@sitetile') return { url: pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), 'site-core.js')).href, shortCircuit: true };
    return next(spec, ctx);
  },
});
const { localeBuilds } = await import('./astro/src/lib/blog.mjs');

await test('🔴 custom archive bases: a link written with the base stays as written, a link to the built /category or /tag page takes the prefix', () => {
  const meta = { 'blog-category-routes': 'true', 'blog-tag-routes': 'true', 'blog-category-base': '/topics', 'blog-tag-base': '/labels' };
  const posts = [{ categories: ['news'], tags: ['paper'] }];
  const built = localeBuilds([{ locale: 'zh-TW', url: 'zh-tw', meta, posts, listed: posts }], () => []);
  const of = lingo.localeLinkPrefix({ locales: LOCALES, pathname: '/zh-tw/links/', pages: PAGES, built });
  const out = (href) => of(href) + href;
  assert.deepEqual(['/topics/news', '/labels/paper/', '/category/news', '/tag/paper/', '/category/none'].map(out),
    ['/topics/news', '/labels/paper/', '/zh-tw/category/news', '/zh-tw/tag/paper/', '/category/none']);
});

await test('everything that is not a plain site page stays as written', () => {
  for (const href of ['/zh-tw/about', '/ja/about', '/en/about', 'https://example.com/about', '//example.com/about', '/\\example.com/about',
    'mailto:hi@example.com', 'tel:+100', '#about', '?x=1', 'about', './about', '../about', '/files/about.pdf', '/%E0%A4%A', '']) {
    assert.equal(at(href), href);
  }
});

await test('🔴 the chooser, the storefront and its checkout and result pages keep their address even where a page is there', () => {
  for (const href of ['/language', '/language?return=%2F', '/shop', '/shop/', '/checkout/done']) assert.equal(at(href), href);
});

await test('a default-language page, a one-language site and an undeclared folder have no rule at all', () => {
  for (const pathname of ['/', '/about/', '/en/about/', '/ko/about/', undefined]) assert.equal(lingo.localeLinkPrefix({ locales: LOCALES, pathname, pages: PAGES }), null);
  assert.equal(rule('/zh-tw/links/', { locales: 'zh-TW' }), null);
  assert.equal(rule('/zh-tw/links/', { locales: '' }), null);
});

await test('🔴 a link to the page\'s own original stays as written, however it is spelled', () => {
  for (const href of ['/about', '/about/', '/about?x=1', '/about/?x=1', '/%61bout', '/%61bout/?x=1']) {
    for (const pathname of ['/zh-tw/about/', 'zh-tw/about']) assert.equal(at(href, pathname), href, pathname);
  }
  for (const href of ['/關於', '/%E9%97%9C%E6%96%BC', '/%e9%97%9c%e6%96%bc/']) {
    for (const pathname of ['/zh-tw/關於/', '/zh-tw/%E9%97%9C%E6%96%BC/']) assert.equal(at(href, pathname), href, pathname);
  }
  assert.equal(at('/legal/terms', '/zh-tw/legal/terms/'), '/legal/terms');
  for (const href of ['/', '/?x=1']) assert.equal(at(href, '/zh-tw/'), href, 'the home');
  assert.equal(at('/devlog/both', '/zh-tw/devlog/both'), '/devlog/both', 'a post');
  assert.equal(at('/legal/terms', '/zh-tw/about/'), '/zh-tw/legal/terms', 'CONTROL: another page');
  assert.equal(at('/', '/zh-tw/about/'), '/zh-tw/', 'CONTROL: the home, from another page');
});

await test('🔴 with a #fragment it is a jump inside this page and takes the prefix', () => {
  assert.equal(at('/about#team', '/zh-tw/about/'), '/zh-tw/about#team');
  assert.equal(at('/about/?x=1#team', '/zh-tw/about/'), '/zh-tw/about/?x=1#team');
  assert.equal(at('/#news', '/zh-tw/'), '/zh-tw/#news');
});

await test('🔴 a page whose address does not name its language is told which one it is in', () => {
  const of = rule('/moved-zh', { locale: 'zh-tw' });
  assert.equal(of('/about'), '/zh-tw');
  assert.equal(of('/moved-zh'), '');
});

await test('withLocaleLinks: only the href of an <a> changes, and a script is stepped over', () => {
  const html = '<a class="x" data-href="/about" href="/about?a=1&amp;b=2" aria-label="a > b">/about</a> <a href="/r&amp;d">r</a>'
    + '<img src="/about"><form action="/about"></form><script>s = \'<a href="/about">\'</script><code>&lt;a href="/about"&gt;</code>';
  assert.equal(lingo.withLocaleLinks(html, rule()), html
    .replace(' href="/about?a=1', ' href="/zh-tw/about?a=1').replace('<a href="/r&amp;d">', '<a href="/zh-tw/r&amp;d">'));
  assert.equal(lingo.withLocaleLinks(html, null), html);
});

await test('🔴 withLocaleLinks: a `<script` or `<a` inside an attribute starts nothing', () => {
  const real = '<script>s = \'<a href="/about">\'</script>';
  const html = `<img alt="a <script b" src="/i.png"><a href="/about" aria-label="see <script > it">1</a><img alt="<a x"><a href="/about">2</a>${real}<a href="/about">3</a>`;
  assert.equal(lingo.withLocaleLinks(html, rule()), html.replace(/(<a href=")(\/about"(?: aria-label="[^"]*")?>\d)/g, '$1/zh-tw$2'));
});

// ── one page with a link in every block an author can write one in ───────────────────────────────
const EVERY_BLOCK = `
## [Title](/about)
%% sitetile: hero cta="Go"→/about %%
Hero [text](/about).

[One](/about) [Two](/only-en)

## Prose
Text [about](/about?x=1#y), [english only](/only-en), [prefixed](/zh-tw/about), [out](https://example.com/about),
[mail](mailto:hi@example.com), [file](/files/a.pdf), [here](#prose), [chooser](/language), [store](/shop), and \`[code](/about)\`.

- [item](/about)

> [quote](/about)

| a |
|---|
| [cell](/about) |

[![pic](/img/a.png)](/about)

## Grid
%% sitetile: grid more="All=/about" %%
### Cell →/about "Open" [Act →/about]
Body.
### Plain
[link](/about)

## Gallery
%% sitetile: gallery %%
### Shot →/about
![s](/img/a.png)

## Carousel
%% sitetile: carousel more="All=/about" %%
### Slide →/about
![s](/img/a.png)

## Call
%% sitetile: cta button="Now"→/about %%
[Later](/about)

## Works
%% sitetile: collection link="More"→/about %%
### Group
#### Item →/about "b"
Text.
learn: /about

## Steps
%% sitetile: timeline %%
### First
[step](/about)

## Follow
%% sitetile: social %%
[Join](/about)

## Tags
%% sitetile: tagcloud %%
- [Tag](/about)

## Questions
%% sitetile: faq %%
### Q
[answer](/about)

## Team
%% sitetile: people %%
### Ann →/about
Bio.
### Bo
links: Site=/about

## Blogroll
%% sitetile: links %%
- [Friend](/about) — note

## Write
%% sitetile: form action=inbox thanks=/about %%
[before](/about)

### Email {email}

## Raw
%% sitetile: embed %%
<p><a id="raw" href="/about">raw</a></p>
`;
const page = (id, lang, body, more = '') => `---\nsitetile-page: ${id}\ntitle: ${id} ${lang}\nlang: ${lang}\n${more}---\n${body}`;
const hrefs = (html) => [...html.matchAll(/<a\s[^>]*?\bhref="([^"]*)"/g)].map((m) => m[1]);
const count = (list, v) => list.filter((x) => x === v).length;
const sectionOf = (html, title) => html.split('<section ').find((s) => s.includes(`>${title}<`)) || '';
// Every block above must show its translated link, so a renderer path that is missed is named.
const BLOCKS = ['Prose', 'Grid', 'Gallery', 'Carousel', 'Call', 'Works', 'Steps', 'Follow', 'Tags', 'Questions', 'Team', 'Blogroll', 'Write'];
const checkBlocks = (html) => {
  for (const title of BLOCKS) {
    const list = hrefs(sectionOf(html, title));
    assert.equal(count(list, '/about'), 0, `${title}: still links to the default language`);
    assert.equal(list.some((h) => h.startsWith('/zh-tw/about')), true, `${title}: no translated link (${list.join(' ')})`);
  }
  const all = hrefs(html);
  for (const kept of ['/only-en', 'https://example.com/about', 'mailto:hi@example.com', '/files/a.pdf', '#prose', '/language', '/shop']) {
    assert.equal(all.includes(kept), true, `${kept} was changed`);
  }
  assert.equal(all.includes('/zh-tw/about?x=1#y'), true, 'query and anchor');
  assert.equal(all.some((h) => h.includes('/zh-tw/zh-tw')), false, 'prefixed twice');
  assert.equal(html.includes('<a id="raw" href="/about">'), true, 'an embed is passed through as written');
  assert.equal(html.includes('name="thanks_to" value="/about"'), true, 'a form\'s thanks= is posted as written');
};

// ── the reference renderer ───────────────────────────────────────────────────────────────────────
const RELS = new Set(['home', 'about', 'only-en', 'links', 'shop', 'zh-tw', 'zh-tw/about', 'zh-tw/links', 'zh-tw/shop']);
const DOC = parseSite(page('links', 'zh-TW', EVERY_BLOCK, 'locales: en, zh-TW\n'));

await test('🔴 renderSiteToHtml: every block of a translated page, when the site\'s pages are handed in', () => {
  checkBlocks(renderSiteToHtml(DOC, { path: '/zh-tw/links/', contentRels: RELS }));
});

await test('renderSiteToHtml: a default-language page, and a render with nothing measured, are as written', () => {
  const written = renderSiteToHtml(DOC, { path: '/links/' });
  assert.equal(renderSiteToHtml(DOC, { path: '/links/', contentRels: RELS }), written);
  assert.equal(count(hrefs(renderSiteToHtml(DOC, { path: '/zh-tw/links/' })), '/zh-tw/about?x=1#y'), 0);
});

await test('🔴 renderSiteToHtml: a link to the page\'s own original is as written', () => {
  const doc = parseSite(page('about', 'zh-TW', '\n## Own\n[en](/about) [other](/links) [jump](/about#own)\n', 'locales: en, zh-TW\n'));
  assert.deepEqual(hrefs(renderSiteToHtml(doc, { path: '/zh-tw/about/', contentRels: RELS })), ['/about', '/zh-tw/links', '/zh-tw/about#own']);
});

await test('🔴 renderSiteToHtml: a folder\'s home.md is the folder\'s own address', () => {
  const doc = parseSite(page('about', 'zh-TW', '\n## Own\n[home](/) [docs](/docs)\n', 'locales: en, zh-TW\n'));
  const at = (...files) => hrefs(renderSiteToHtml(doc, { path: '/zh-tw/about/', contentRels: lingo.contentRelsOf(Object.fromEntries(files.map((f) => [`/content/${f}.md`, '']))) }));
  assert.deepEqual(at('home', 'zh-tw/about', 'zh-tw/home', 'zh-tw/docs/home'), ['/zh-tw/', '/zh-tw/docs']);
  assert.deepEqual(at('home', 'zh-tw/about', 'zh-tw/home/home'), ['/', '/docs']);
});

await test('🔴 renderSiteToHtml: a gallery alt that says `<script>` does not hide the links after it', () => {
  const cell = (alt) => `### Shot →/about\n![${alt}](/img/a.png)\n`;
  const doc = parseSite(page('links', 'zh-TW', `\n## Alt\n%% sitetile: gallery %%\n${cell('an opening <script> tag')}${cell('plain')}${cell('a closing </script> tag')}`, 'locales: en, zh-TW\n'));
  const html = renderSiteToHtml(doc, { path: '/zh-tw/links/', contentRels: RELS });
  assert.equal(html.includes('alt="an opening <script> tag"') && html.includes('alt="a closing </script> tag"'), true, 'CONTROL: a gallery alt no longer holds a bare `<`');
  assert.deepEqual(hrefs(html), ['/zh-tw/about', '/zh-tw/about', '/zh-tw/about']);
});

// ── the real half: IR in, HTML out ───────────────────────────────────────────────────────────────
const post = (title, body, more = '') => `---\ntitle: ${title}\npubDate: 2026-02-01\n${more}---\n\n${body}\n`;
const POST_BODY = '[about](/about) [english only](/only-en) [both](/devlog/both) [solo](/devlog/solo/) [index](/devlog)\n[news](/category/news) [old](/category/old/) [tag](/tag/paper/) `[code](/about)`';
const SITE = {
  '_site.md': '---\nbrand: Crane Paper\nlang: en\nlocales: en, zh-TW\npackages: blog\nblog-category-routes: true\nblog-tag-routes: true\nnav: About /about\n---\n',
  'home.md': page('home', 'en', '\n## Home\nText [about](/about).\n'),
  'about.md': page('about', 'en', '\n## About\n[home](/)\n'),
  'only-en.md': page('only-en', 'en', '\n## Only\nText.\n'),
  'shop.md': page('shop', 'en', '\n## Shop\nText.\n'),
  'links.md': page('links', 'en', EVERY_BLOCK),
  'zh-tw/home.md': page('home', 'zh-TW', '\n## 首頁\n[關於](/about) [文章](/devlog/both) [只有英文](/devlog/solo) [English](/)\n'),
  'zh-tw/about.md': page('about', 'zh-TW', '\n## 關於\n[home](/) [Read this in English](/about) [slash](/about/) [query](/about?x=1) [escaped](/%61bout) [jump](/about#x)\n'),
  'zh-tw/shop.md': page('shop', 'zh-TW', '\n## 商店\nText.\n'),
  'zh-tw/links.md': page('links', 'zh-TW', EVERY_BLOCK),
  'posts/both.md': post('Both', POST_BODY, 'categories: [news]\ntags: [paper]\n'),
  'posts/solo.md': post('Solo', 'Text.', 'categories: [old]\ntags: [ink]\n'),
  'posts/zh-tw/both.md': post('兩種語言', POST_BODY, 'tags: [paper]\n'),
  // A translated post at an address of its own, with no language in front of it.
  'posts/moved.md': post('Moved', 'Text.'),
  'posts/zh-tw/moved.md': post('搬家', '[about](/about) [both](/devlog/both) [self](/moved-zh)', 'permalink: /moved-zh\n'),
};

if (!existsSync(join(ENGINE, RENDERER_SUBPATH, 'node_modules'))) {
  console.log(`  · locale-body-links END-TO-END SKIPPED — no ${RENDERER_SUBPATH}/node_modules (run npm install there)`);
} else {
  const work = mkdtempSync(join(tmpdir(), 'tile-locale-links-'));
  const irDir = join(work, 'ir');
  const outDir = join(work, 'out');
  for (const [rel, body] of Object.entries(SITE)) {
    mkdirSync(dirname(join(irDir, rel)), { recursive: true });
    writeFileSync(join(irDir, rel), body);
  }
  process.env.SITETILE_AGENT_ARTIFACTS = '1';
  const r = await buildSite({ irDir, engineDir: ENGINE, outDir, siteUrl: 'https://example.com' });
  assert.equal(r.code, 0, 'astro build failed for the fixture');
  const read = (rel, file = 'index.html') => readFileSync(join(outDir, rel, file), 'utf8');
  const exists = (href) => existsSync(join(outDir, href.split(/[?#]/)[0], 'index.html'));
  const main = (rel) => read(rel).split('<main')[1].split('</main>')[0];
  const bodyOf = (rel) => read(rel).split('<div class="bl-body e-content">')[1].split('</div>')[0];

  await test('🔴 built page: every block of a translated page', () => checkBlocks(main('zh-tw/links')));

  await test('🔴 built pages: every link that was given the prefix opens a page this build wrote', () => {
    const given = [...hrefs(main('zh-tw/links')), ...hrefs(main('zh-tw')), ...hrefs(main('zh-tw/about')), ...hrefs(bodyOf('zh-tw/devlog/both'))].filter((h) => h.startsWith('/zh-tw/'));
    assert.equal(given.includes('/zh-tw/about') && given.includes('/zh-tw/devlog'), true, 'no link was given the prefix');
    assert.deepEqual(given.filter((h) => !exists(h)), []);
    assert.equal(exists('/zh-tw/only-en'), false, 'CONTROL: the fixture grew a zh-tw/only-en page');
  });

  await test('🔴 built page: home and blog links on a content page; its own original stays', () => {
    assert.deepEqual(hrefs(main('zh-tw')), ['/zh-tw/about', '/zh-tw/devlog/both', '/devlog/solo', '/']);
    assert.deepEqual(hrefs(main('zh-tw/about')), ['/zh-tw/', '/about', '/about/', '/about?x=1', '/%61bout', '/zh-tw/about#x']);
  });

  await test('🔴 built post: its own text, by what the blog of that language builds; its own original stays', () => {
    assert.deepEqual(hrefs(bodyOf('zh-tw/devlog/both')), ['/zh-tw/about', '/only-en', '/devlog/both', '/devlog/solo/', '/zh-tw/devlog',
      '/zh-tw/category/news', '/category/old/', '/zh-tw/tag/paper/']);
    assert.deepEqual(hrefs(bodyOf('moved-zh')), ['/zh-tw/about', '/zh-tw/devlog/both', '/moved-zh'], 'a translated post at an address without the language');
  });

  await test('the default language is as written, in pages and posts', () => {
    assert.deepEqual(hrefs(main('about')), ['/']);
    assert.equal(hrefs(main('links')).some((h) => h.startsWith('/zh-tw/') && h !== '/zh-tw/about'), false);
    assert.deepEqual(hrefs(bodyOf('devlog/both')), ['/about', '/only-en', '/devlog/both', '/devlog/solo/', '/devlog', '/category/news', '/category/old/', '/tag/paper/']);
  });

  await test('the markdown twin carries the author\'s text, links as written', () => {
    assert.equal(read('zh-tw/links', 'index.md').includes('[about](/about?x=1#y)'), true);
    assert.equal(read('zh-tw/devlog/both', 'index.md').includes('[about](/about)'), true);
  });
}

console.log(`\n${passed} passed${process.exitCode ? ' — WITH FAILURES' : ''}`);
