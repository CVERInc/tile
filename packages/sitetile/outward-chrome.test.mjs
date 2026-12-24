// The new-tab rule in the page chrome: header icons, breadcrumb, sidebar, footer and blog chrome ask
// the one question the blocks ask (site-core's isOutward), on a built site with an address of its own.
//   run: node packages/sitetile/outward-chrome.test.mjs
//
// Needs the renderer's dependencies; names itself SKIPPED without them, like the astro smoke.
import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../build/index.mjs';

const ENGINE = fileURLToPath(new URL('../..', import.meta.url));
if (!existsSync(join(ENGINE, 'packages/sitetile/astro/node_modules'))) {
  console.log('  · outward chrome links SKIPPED — no packages/sitetile/astro/node_modules (run npm install there)');
  process.exit(0);
}

const work = mkdtempSync(join(tmpdir(), 'tile-outward-chrome-'));
const irDir = join(work, 'ir');
const pagetileDir = join(work, 'book');
const outDir = join(work, 'out');
const put = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };

// Every destination names its place, so one address is one link: `out` leaves the site, `own` is the
// site's own address written in full, `tel` is an action.
const out = (k) => `https://elsewhere.example/${k}`;
const own = (k) => `https://www.own.example/${k}`;
const row = (k) => `Out=${out(k)} ; Own=${own(k)} ; Tel=tel:+1555${k}`;
const list = (k) => `- [Out](${out(k)})\n- [Own](${own(k)})\n- [Tel](tel:+1555${k})`;

put(join(irDir, '_site.md'), `---
brand: Example
lang: en-US
locales: en-US
packages: blog
nav: Out ${out('nav')} | Own ${own('nav')} | Tel tel:+1555nav
header-actions: Out = cart link ${out('icon')} ; Own = cart link ${own('icon')} ; Tel = cart link tel:+1555icon
copyright: Example
copyright-href: ${out('copyright')}
language-href: ${out('language')}
blog-category-sidebar: true
blog-categories: Out|1|${out('category')} || Own|1|${own('category')} || Tel|1|tel:+1555category
blog-sidebar-blocks: "[Out](${out('rail')}) [Own](${own('rail')}) [Tel](tel:+1555rail)"
blog-post-cta: Out=${out('post-cta')}
blog-comments-url: ${out('comments')}
---
`);
put(join(irDir, 'home.md'), `---\nsitetile-page: home\ntitle: Example\n---\n\n## Popular\n\n${list('popular')}\n\n## Tags\n%% sitetile: tagcloud %%\n${list('tag')}\n`);
put(join(irDir, 'crumbs.md'), `---
sitetile-page: crumbs
title: Crumbs
layout: sidebar
breadcrumb-label: Here
breadcrumb-trail: ${row('crumb')}
sidebar-nav: Group: ${row('sidebar')}
---

## Crumbs

## Cards
%% sitetile: gallery %%
### Out →${out('gallery')}
Text.

### Own →${own('gallery')}
Text.

### Tel →tel:+1555gallery
Text.

## More

See https://www.own.example/prose and https://elsewhere.example/prose here.
`);
put(join(irDir, 'posts/hello.md'), `---\ntitle: "Hello"\npubDate: 2026-08-14\n---\n\nSee https://www.own.example/post-body here.\n`);
put(join(pagetileDir, 'example.book.md'), `---\npagetile-book: true\ntitle: Book\nblurb: Read [Out](${out('blurb')}) now.\n---\n\n# One\n\n## Page\nWords.\n`);

try {
  const r = await buildSite({ irDir, outDir, pagetileDir, engineDir: ENGINE, siteUrl: 'https://own.example' });
  assert.equal(r.code, 0, 'fixture build must succeed');
  const html = (page) => readFileSync(join(outDir, page, 'index.html'), 'utf8');
  // the opening tag of every link to `href` on a page
  const linksTo = (page, href) => (html(page).match(/<a\b[^>]*>/g) || []).filter((a) => a.includes(` href="${href}"`));
  const check = (page, href, leaves) => {
    const found = linksTo(page, href);
    assert.ok(found.length > 0, `${page}: no link to ${href}`);
    for (const a of found) {
      if (leaves) { assert.match(a, / target="_blank"/, a); assert.match(a, / rel="noopener"/, a); } else assert.doesNotMatch(a, / (?:target|rel)=/, a);
    }
  };

  for (const [name, page, key] of [
    ['nav', 'crumbs', 'nav'], ['header icon', 'crumbs', 'icon'], ['breadcrumb', 'crumbs', 'crumb'], ['sidebar', 'crumbs', 'sidebar'],
    ['footer widget: popular', 'crumbs', 'popular'], ['footer widget: tags', 'crumbs', 'tag'], ['blog sidebar category', 'devlog', 'category'],
    ['blog sidebar block', 'devlog', 'rail'], ['gallery cell', 'crumbs', 'gallery'],
  ]) {
    await test(`${name}: an outward link opens in a new tab; the site's own address and tel: do not`, () => {
      check(page, out(key), true);
      check(page, own(key), false);
      check(page, `tel:+1555${key}`, false);
    });
  }
  await test('copyright: an outward link opens in a new tab', () => check('crumbs', out('copyright'), true));
  await test('blog: the post\'s closing button opens an outward link in a new tab', () => check('devlog/hello', out('post-cta'), true));
  await test('blog: the comments link opens an outward link in a new tab, with the outward arrow', () => {
    check('devlog/hello', out('comments'), true);
    assert.match(html('devlog/hello'), /<a class="bl-comments-link"[^>]*>Comments <span class="signet-arrow signet-arrow--up-right"/);
  });
  await test('book: the blurb\'s outward link opens in a new tab', () => check('preview', out('blurb'), true));
  // The other edition of this same site, wherever it lives.
  await test('the language link stays in the tab', () => check('crumbs', out('language'), false));
  await test('body text knows the site\'s own address, on a page and in a post', () => {
    check('crumbs', own('prose'), false);
    check('crumbs', out('prose'), true);
    check('devlog/hello', own('post-body'), false);
  });
} finally {
  rmSync(work, { recursive: true, force: true });
}
