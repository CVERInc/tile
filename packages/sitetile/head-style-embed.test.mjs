// reef#5308 — a page-style embed is the page's own stylesheet, not a section.
//   run: node packages/sitetile/head-style-embed.test.mjs   (globbed into scripts/test.sh)
//
// An `embed` coral whose body is ONLY <style>…</style> blocks and/or <link rel="stylesheet"> tags
// (allowlisted attributes and ASCII whitespace, no HTML comments) used to render inline as `<section class="st-embed">`,
// take a positional id (`s<N>`) and the section padding. Put at the top of a page it moved every
// later anchor (`#s2` → `#s3`, links from outside and KAITO's citations); put at the bottom its
// rules arrived after first paint. Now:
//   1. it goes into <head>, last, after the theme block, verbatim and unlayered;
//   2. no <section>, no id is drawn for it, and it takes no `s<N>` number: the other sections'
//      ids are exactly the ids of the same page without it;
//   3. any other byte in the body (text, a <div>, a <script>, a non-stylesheet <link>, an unclosed
//      <style>) leaves it a normal embed, rendered as before;
//   4. the source still round-trips, and the section keeps an id (`style-<k>`) the editors can
//      address it by.
// Unit half on site-core; end-to-end half on what a real build WROTE (skipped, and says so, when
// the renderer's dependencies are absent — same shape as site-embed.test.mjs).

import '../../test/lib/test-tmp.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { RENDERER_SUBPATH } from '../build/index.mjs';
import { parseSite, serializeSite, renderSiteToHtml, isHeadStyleEmbed, pageH1Index } from './site-core.js';

const ENGINE = fileURLToPath(new URL('../..', import.meta.url));
const ASTRO = join(ENGINE, RENDERER_SUBPATH);

let passed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message ? e.message : e)); process.exitCode = 1; }
};

const STYLE = '.contact-form{border:3px solid rebeccapurple}';
const FM = '---\nsitetile-page: contact\ntitle: Contact\nlang: en\n---\n\n';
const HERO = '## Reach us\n%% sitetile: hero %%\n\nWe answer within a day.\n';
const FORM = '## Contact form\n\nWrite to us.\n';
const TAIL = '##\n\nUntitled closing words.\n';
const styleEmbed = (body, params = '') => `##\n%% sitetile: embed${params} %%\n${body}\n`;
const join2 = (...blocks) => FM + blocks.join('\n');

const withoutEmbed = join2(HERO, FORM, TAIL);
const ids = (md) => parseSite(md).sections.map((s) => s.id);
const sectionTags = (html) => [...html.matchAll(/<section\b[^>]*>/g)].map((m) => m[0]);
const sectionIds = (html) => sectionTags(html).map((t) => (/\bid="([^"]*)"/.exec(t) || [])[1]).filter(Boolean);

const embedOf = (body) => ({ type: 'embed', body });

await test('the predicate accepts only simple stylesheets and ASCII whitespace', () => {
  const yes = [
    `<style>${STYLE}</style>`,
    `\n  <style media="screen">${STYLE}</style>\n\n<STYLE>a{b:c}</STYLE >\n`,
    '<link rel="stylesheet" href="/x.css">',
    "<link href='/x.css' rel='stylesheet' />",
    '<link rel=stylesheet href=/x.css>',
    '<LINK HREF="/x.css" media="screen and (color)" crossorigin integrity="sha256-x=" referrerpolicy=no-referrer type="text/css" REL = "StyleSheet"/>',
    '<StYle MEDIA=print type="text/css" nonce="x=">/*İ*/</sTYle\t>',
    '<style>a{}</style/>',
    `<style>a::after{content:"<div>"}</style>`,
  ];
  for (const b of yes) assert.equal(isHeadStyleEmbed(embedOf(b)), true, `expected page-style: ${JSON.stringify(b)}`);
  for (const b of ['', '   ']) assert.equal(isHeadStyleEmbed(embedOf(b)), false);
  assert.equal(isHeadStyleEmbed({ type: 'prose', body: `<style>${STYLE}</style>` }), false, 'only the embed coral');
});

await test('comments, ambiguous tags and mixed markup stay verbatim in a numbered embed section', () => {
  const no = [
    '<!-- only a comment -->',
    `<!-- page-only rules --><style>${STYLE}</style><!-- end -->`,
    '<style>/*<!--*/</style>',
    '<!-- --!><script>alert(1)</script>--><style>a{}</style>',
    '<!--><script>alert(1)</script>--><style>a{}</style>',
    '<!---><script>alert(1)</script>--><style>a{}</style>',
    '<style>/*</stylex>*/<!--</style><script>alert(1)</script>-->',
    '<style>/*</stylex>',
    '<style>/*</stylex>*/</style>',
    '<style></style\u00a0>',
    '<style></style title=">">',
    '<style>/*' + 'İ'.repeat(32) + '*/</style><script>alert(1)</script>',
    '<style>a{content:"</style><script>1</script>"}</style>',
    '<link rel="stylesheet" title="><!--"><script>alert(1)</script>-->',
    '<link rel="icon" title=" rel=stylesheet " onload="alert(1)">',
    '<link rel=stylesheet href=/x.css onload=alert(1)>',
    '<link rel=stylesheet href="/x>y.css">',
    '<link href=" rel=stylesheet ">',
    '<link rel=stylesheet title="X">',
    '<link rel="alternate stylesheet">',
    '<link rel=" stylesheet ">',
    '<link rel=stylesheet/>',
    '<link rel=icon REL=stylesheet>',
    '<link\u00a0rel=stylesheet>',
    '<style onerror="alert(1)"></style>',
    '<style onload=alert(1)></style>',
    '<style media="a>b"></style>',
    '<style id="x"></style>',
    `<style>${STYLE}</style><div>hi</div>`,
    `<style>${STYLE}</style>text`,
    `<style>${STYLE}</style><script>1</script>`,
    '<link rel="preload" href="/f.woff2" as="font">',
    '<link rel="stylesheetx" href="/x.css">',
    `<style>${STYLE}`,
    `<style>${STYLE}</style><!-- unclosed`,
    '<styles>a{}</styles>',
  ];
  for (const body of no) {
    assert.equal(isHeadStyleEmbed(embedOf(body)), false, body);
    const site = parseSite(join2(styleEmbed(body), HERO));
    assert.deepEqual(site.sections.map((s) => s.id), ['s1', 's2-reach-us'], body);
    assert.ok(renderSiteToHtml(site).startsWith(`<section class="st-embed" id="s1">${body}</section>`), body);
  }
});

await test('repeated <style> blocks do not rescan the whole body for each closing tag', () => {
  // About 480 KiB, or 15 GiB of lowercasing if the scan restarts per block.
  const section = embedOf('<style></style>'.repeat(32768));
  const start = performance.now();
  assert.equal(isHeadStyleEmbed(section), true);
  const ms = performance.now() - start;
  assert.ok(ms < 2000, `32768 styles took ${ms.toFixed(1)} ms`);
});

await test('heading ownership skips leading page styles and keeps source indices', () => {
  const css = styleEmbed('<style>a{}</style>');
  const site = parseSite(join2(css, css, HERO, FORM));
  assert.equal(pageH1Index(site.sections), 2);
  assert.match(renderSiteToHtml(site), /<h1\b[^>]*>Reach us<\/h1>/);
  const bare = '##\n%% sitetile: hero %%\nPicture band.\n';
  assert.equal(pageH1Index(parseSite(join2(css, bare, css, FORM)).sections), 3);
  assert.equal(pageH1Index(parseSite(join2(css, styleEmbed('<div>Hi</div>'), HERO)).sections), 1);
  assert.equal(pageH1Index(parseSite(join2(css)).sections), -1);
});

await test('a page-style embed takes no s<N>: the other ids are the ids of the page without it', () => {
  const base = ids(withoutEmbed);
  assert.deepEqual(base, ['s1-reach-us', 's2-contact-form', 's3']);
  for (const md of [
    join2(styleEmbed(`<style>${STYLE}</style>`), HERO, FORM, TAIL),
    join2(HERO, styleEmbed(`<style>${STYLE}</style>`), FORM, TAIL),
    join2(HERO, FORM, TAIL, styleEmbed(`<style>${STYLE}</style>`)),
  ]) {
    const got = parseSite(md).sections;
    assert.deepEqual(got.filter((s) => !isHeadStyleEmbed(s)).map((s) => s.id), base);
    assert.deepEqual(got.filter(isHeadStyleEmbed).map((s) => s.id), ['style-1']);
  }
  // two of them, titled or not: each its own addressable id, still no s<N>
  const two = parseSite(join2(styleEmbed('<style>a{}</style>'), HERO, '## Page CSS\n%% sitetile: embed %%\n<link rel="stylesheet" href="/p.css">\n', FORM, TAIL)).sections;
  assert.deepEqual(two.map((s) => s.id), ['style-1', 's1-reach-us', 'style-2-page-css', 's2-contact-form', 's3']);
});

await test('a mixed embed is a normal embed: section, id, and it still takes its number', () => {
  const md = join2(styleEmbed(`<style>${STYLE}</style><div class="note">Hello</div>`), HERO, FORM, TAIL);
  assert.deepEqual(ids(md), ['s1', 's2-reach-us', 's3-contact-form', 's4']);
  const html = renderSiteToHtml(parseSite(md));
  assert.match(html, /<section class="st-embed" id="s1"><style>/);
  assert.deepEqual(sectionIds(html), ['s1', 's2-reach-us', 's3-contact-form', 's4']);
});

await test('the reference renderer: no <section> and no id for it, its CSS ahead of every section', () => {
  const md = join2(HERO, styleEmbed(`<style>${STYLE}</style>`, ' wide'), FORM, TAIL);
  const html = renderSiteToHtml(parseSite(md));
  assert.doesNotMatch(html, /st-embed/);
  assert.doesNotMatch(html, /id="style-/);
  assert.deepEqual(sectionIds(html), sectionIds(renderSiteToHtml(parseSite(withoutEmbed))));
  assert.ok(html.startsWith(`<style>${STYLE}</style>\n<section`), 'the page CSS leads the output, verbatim');
  // the sidebar shell too: the CSS stays outside the layout, no section for it
  const side = renderSiteToHtml(parseSite(md.replace('lang: en\n', 'lang: en\nlayout: sidebar\n')));
  assert.ok(side.startsWith(`<style>${STYLE}</style>\n<div class="st-sidebar-layout">`));
  assert.doesNotMatch(side, /st-embed/);
});

await test('the source round-trips unchanged', () => {
  const md = join2(styleEmbed(`<style>${STYLE}</style>`), styleEmbed(`<!-- page-only -->\n<style>${STYLE}</style>`), HERO, FORM, TAIL);
  const once = serializeSite(parseSite(md));
  assert.equal(serializeSite(parseSite(once)), once);
  assert.deepEqual(parseSite(once).sections.map((s) => [s.id, s.type, s.body]), parseSite(md).sections.map((s) => [s.id, s.type, s.body]));
});

if (!existsSync(join(ASTRO, 'node_modules'))) {
  console.log(`  · head-style-embed END-TO-END SKIPPED — no ${RENDERER_SUBPATH}/node_modules (run npm install there)`);
} else {
  const work = mkdtempSync(join(tmpdir(), 'tile-head-style-embed-'));
  const walk = (d) => (existsSync(d) ? readdirSync(d) : []).flatMap((n) => {
    const p = join(d, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
  const buildOne = (name, files) => {
    const irDir = join(work, name, 'ir');
    for (const [rel, body] of Object.entries(files)) {
      mkdirSync(dirname(join(irDir, rel)), { recursive: true });
      writeFileSync(join(irDir, rel), body);
    }
    const outDir = join(work, name, 'out');
    const themeFile = join(work, name, 'theme.css');
    writeFileSync(themeFile, THEME_CSS);
    const r = spawnSync(process.execPath, [join(ENGINE, 'packages/build/cli.mjs'), irDir, outDir, '--site-url', 'https://example.com', '--engine', ENGINE, '--theme', themeFile], { encoding: 'utf8', timeout: 300_000 });
    const html = Object.fromEntries(walk(outDir).filter((p) => p.endsWith('.html')).map((p) => [relative(outDir, p), readFileSync(p, 'utf8')]));
    return { code: r.status, log: `${r.stdout || ''}\n${r.stderr || ''}`, html };
  };
  const THEME = '---\nbrand: Tsuru Paper\ntheme: custom\n---\n';
  const THEME_CSS = '.rf-head{outline:1px solid teal}';
  const LINK = '<link rel="stylesheet" href="/page-only.css">';
  const MIXED = `<style>.mixed{color:red}</style><div class="mixed">Mixed</div>`;
  const home = '---\nsitetile-page: home\ntitle: Tsuru Paper\nlang: en\n---\n\n## Paper cranes\n%% sitetile: hero %%\n\nA fixture page.\n';
  const site = (contact) => ({ '_site.md': THEME, 'home.md': home, 'contact.md': contact });
  try {
    const built = {
      withStyle: buildOne('withStyle', site(join2(styleEmbed(`<style>${STYLE}</style>\n${LINK}`), HERO, FORM, TAIL))),
      without: buildOne('without', site(withoutEmbed)),
      mixed: buildOne('mixed', site(join2(HERO, styleEmbed(MIXED), FORM, TAIL, styleEmbed('<style>.mixed{color:blue}</style>')))),
    };
    for (const [name, b] of Object.entries(built)) assert.equal(b.code, 0, `astro build failed for ${name}:\n${b.log.slice(-1200)}`);
    const pageOf = (b) => {
      const k = Object.keys(b.html).find((p) => /(^|\/)contact(\/index)?\.html$/.test(p));
      assert.ok(k, `no contact page in ${Object.keys(b.html).join(', ')}`);
      return b.html[k];
    };
    const mainOf = (html) => {
      const m = /<main\b[^>]*>([\s\S]*)<\/main>/.exec(html);
      assert.ok(m, 'no <main>');
      return m[1];
    };

    await test('built: the page CSS is in <head>, last, after the theme block, verbatim', () => {
      const html = pageOf(built.withStyle);
      const headEnd = html.indexOf('</head>');
      const at = html.indexOf(`<style>${STYLE}</style>`);
      assert.ok(at > 0 && at < headEnd, 'the <style> is inside <head>');
      const linkAt = html.indexOf(LINK);
      assert.ok(linkAt > at && linkAt < headEnd, 'the <link rel=stylesheet> follows it, inside <head>');
      const themeAt = html.indexOf('@layer reef.theme {');
      assert.ok(themeAt > 0 && html.indexOf(THEME_CSS) > themeAt, 'the theme block is on the page');
      assert.ok(html.indexOf(THEME_CSS) < at, 'after the theme block');
      assert.equal(html.split(STYLE).length, 2, 'emitted exactly once');
      assert.doesNotMatch(html.slice(at - 40, at), /@layer/, 'unlayered: not wrapped in a layer block');
    });

    await test('built: no <section> and no id stand for it; the other ids match the page without it', () => {
      const main = mainOf(pageOf(built.withStyle));
      assert.doesNotMatch(main, /st-embed/);
      assert.doesNotMatch(main, /\.contact-form\{/);
      assert.deepEqual(sectionIds(main), sectionIds(mainOf(pageOf(built.without))));
      assert.deepEqual(sectionIds(main).slice(0, 3), ['s1-reach-us', 's2-contact-form', 's3']);
    });

    await test('built: a page style before the hero preserves its single h1', () => {
      for (const page of [built.withStyle, built.without]) {
        const main = mainOf(pageOf(page));
        assert.equal(main.match(/<h1\b/g)?.length, 1);
        assert.match(main, /<h1\b[^>]*>Reach us<\/h1>/);
      }
    });

    await test('built: a mixed embed stays inline, after even a later-authored page style', () => {
      const main = mainOf(pageOf(built.mixed));
      assert.ok(main.includes(`<section class="st-embed" id="s2">${MIXED}</section>`), 'inline, verbatim, its own id');
      assert.deepEqual(sectionIds(main).slice(0, 4), ['s1-reach-us', 's2', 's3-contact-form', 's4']);
      const head = pageOf(built.mixed).slice(0, pageOf(built.mixed).indexOf('</head>'));
      assert.match(head, /<style>\.mixed\{color:blue\}<\/style>/);
      assert.doesNotMatch(head, /\.mixed\{color:red\}/);
    });
  } finally { /* test-tmp removes the work tree */ }
}

console.log(`head-style-embed: ${passed} passed`);
