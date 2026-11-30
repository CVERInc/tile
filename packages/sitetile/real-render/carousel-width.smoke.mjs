#!/usr/bin/env node
// A carousel's track scrolls inside the page; it never makes the page wider — measured in a real browser.
//
//   PLAYWRIGHT=/path/to/node_modules/playwright/index.js \
//     node packages/sitetile/real-render/carousel-width.smoke.mjs --tile <checkout> [--engine chromium|webkit]
//
// 🩸 A carousel of ~60 image cells on a phone made the whole page scroll sideways. `.st-car-track`
// is a flex item of `.st-car-viewport`, and the viewport is a flex or grid item as soon as a theme
// lays the section out as a grid or a row. Both kept the default `min-width: auto`, whose value is
// the box's min-content width: for the track, all of its cells laid end to end. The base stylesheet
// alone hid this, because there the track is a scroll container (automatic minimum 0) and the
// viewport is an ordinary block. A theme that broke either one let the row out. Measured at 390×844
// with 60 cells: the page was 6289px wide, the track 6185px.
//   · the track clips instead of scrolling (`overflow-x: clip` is not a scroll container), or
//   · the section is `display: grid`, or a wrapping flex row (the viewport becomes a grid/flex item).
//
// Measured here, at 390×844 and 1280×860, on pages with one carousel of 60 cells that each carry
// a 600×400 image: default cols, cols=2, with a heading and a "view all" link, and the three theme
// layouts above (each one is a page with its own `<style>` in an embed block):
//   · `document.documentElement.scrollWidth <= innerWidth` — the page does not scroll sideways;
//   · the track's and the viewport's clientWidth are no wider than the window;
//   · the track still overflows (`scrollWidth > clientWidth`) — the cells are all there in one row,
//     not wrapped or dropped.
// Not covered, on purpose: an ancestor that shrinks to fit its content (a centred flex column, an
// inline-block, a table). There the carousel takes the width of about one cell's image whatever
// the cell count, and no `min-width` on the carousel's own boxes changes that.
// Engines: with no --engine it runs in chromium AND webkit, and names any engine this Playwright
// cannot launch; a run where none launched fails.
// Lives beside the other real-render smokes for the same reasons and runs from the same gated block.
import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync, symlinkSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const ti = argv.indexOf('--tile');
const TILE = path.resolve(ti >= 0 ? argv[ti + 1] : path.join(path.dirname(fileURLToPath(import.meta.url)), '../../..'));
const ASTRO = path.join(TILE, 'packages/sitetile/astro');
const FIX = path.join(TILE, 'packages/sitetile/.smoke-carousel-width');
const DIST = path.join(FIX, 'dist');

const N = 60;
// An image with real intrinsic pixels (600×400), so each cell's min-content width is the image's.
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400" viewBox="0 0 600 400"><rect width="600" height="400" fill="#8aa"/></svg>';
const cells = Array.from({ length: N }, (_, i) => `### Cell ${i + 1}\n![Picture ${i + 1}](/img/pic-${i % 6}.svg)\nCaption ${i + 1}.`).join('\n\n');
const carousel = (params = '') => `## Carousel\n%% sitetile: carousel${params} %%\n${cells}\n`;
const themed = (css) => `${carousel()}\n##\n%% sitetile: embed %%\n<style>${css}</style>\n`;
const PAGES = {
  home: carousel(),
  cols2: carousel(' cols=2'),
  headed: carousel(' cols=3 more="View all=/all" eyebrow="PICTURES"'),
  // theme layouts that take away what hid the defect in the base stylesheet
  'track-clip': themed('.st-car-track { overflow-x: clip; }'),
  'section-grid': themed('.st-carousel { display: grid; }'),
  'section-row': themed('.st-carousel { display: flex; flex-wrap: wrap; }'),
};
const page = (slug, body) => writeFileSync(path.join(FIX, 'content', slug + '.md'),
  `---\nsitetile-page: ${slug}\ntitle: ${slug}\nlang: en-US\n---\n\n## Lead\nFirst.\n\n${body}`);

// A sibling of astro/ at the same depth (the config's aliases are relative to its own location).
rmSync(FIX, { recursive: true, force: true });
cpSync(ASTRO, FIX, { recursive: true, filter: (s) => !/[\\/](node_modules|\.astro|dist-[^\\/]+|\.smoke-[^\\/]+)(?:[\\/]|$)/.test(s) });
symlinkSync(path.join(ASTRO, 'node_modules'), path.join(FIX, 'node_modules'), 'dir');
rmSync(path.join(FIX, 'content'), { recursive: true, force: true });
rmSync(path.join(FIX, 'blog'), { recursive: true, force: true });
mkdirSync(path.join(FIX, 'content'), { recursive: true });
mkdirSync(path.join(FIX, 'blog'), { recursive: true });
mkdirSync(path.join(FIX, 'public/img'), { recursive: true });
for (let i = 0; i < 6; i++) writeFileSync(path.join(FIX, `public/img/pic-${i}.svg`), SVG);
writeFileSync(path.join(FIX, 'content/_site.md'), '---\nsitetile-page: _site\ntitle: Carousel width site\nlang: en-US\n---\n');
for (const [slug, body] of Object.entries(PAGES)) page(slug, body);
execFileSync('npx', ['astro', 'build', '--outDir', DIST], { cwd: FIX, stdio: 'inherit',
  env: { ...process.env, SITE_ID: 'smoke-site', PLATFORM_ORIGIN: 'https://feelreef.com' } });

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  let f = path.join(DIST, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!existsSync(f) || !path.extname(f)) f = existsSync(path.join(f, 'index.html')) ? path.join(f, 'index.html') : f;
  if (!existsSync(f)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
  res.end(readFileSync(f));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;

const pw = await import(process.env.PLAYWRIGHT || 'playwright');
const types = { chromium: pw.chromium ?? pw.default?.chromium, webkit: pw.webkit ?? pw.default?.webkit };
const ei = argv.indexOf('--engine');
const ENGINES = ei >= 0 ? [argv[ei + 1]] : ['chromium', 'webkit'];
const ran = [], unlaunched = [], wrong = [];
let failed = null;

const facts = (pg) => pg.evaluate(async () => {
  // every image loaded, so each cell carries its image's real width when we measure. The cells are
  // `loading="lazy"` and most sit off-screen in the track, so they are made eager first; a `decode()`
  // on an image that never starts loading would otherwise wait forever. Bounded either way.
  for (const im of document.images) im.loading = 'eager';
  const loaded = (im) => im.complete && im.naturalWidth ? Promise.resolve()
    : new Promise((done) => { im.addEventListener('load', done, { once: true }); im.addEventListener('error', done, { once: true }); });
  await Promise.race([Promise.all([...document.images].map(loaded)), new Promise((done) => setTimeout(done, 10000))]);
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  const track = document.querySelector('.st-car-track'), vp = document.querySelector('.st-car-viewport');
  return {
    innerWidth, docScroll: document.documentElement.scrollWidth,
    cells: track ? track.children.length : 0,
    images: [...document.images].filter((im) => im.closest('.st-car-track') && im.naturalWidth === 600).length,
    track: track && { client: track.clientWidth, scroll: track.scrollWidth },
    viewport: vp && { client: vp.clientWidth },
  };
});

async function measure(browser, engine) {
  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 860 }]) {
    const vp = `${viewport.width}×${viewport.height} [${engine}]`;
    const ctx = await browser.newContext({ viewport, reducedMotion: 'reduce' });
    const pg = await ctx.newPage();
    const errors = [];
    pg.on('pageerror', (e) => errors.push(String(e.message || e)));
    for (const slug of Object.keys(PAGES)) {
      const route = slug === 'home' ? '/' : `/${slug}/`;
      await pg.goto(origin + route, { waitUntil: 'load' });
      const f = await facts(pg);
      const where = `${route} @ ${vp}`;
      // the fixture itself: the cells and their images are really there
      assert.equal(f.cells, N, `${where}: the track has ${f.cells} cells, not ${N}`);
      assert.equal(f.images, N, `${where}: ${f.images} of ${N} cell images loaded at 600px — the fixture measures nothing`);
      const bad = [];
      if (f.docScroll > f.innerWidth) bad.push(`page scrollWidth ${f.docScroll} > innerWidth ${f.innerWidth}`);
      if (f.track.client > f.innerWidth) bad.push(`.st-car-track clientWidth ${f.track.client} > ${f.innerWidth}`);
      if (f.viewport.client > f.innerWidth) bad.push(`.st-car-viewport clientWidth ${f.viewport.client} > ${f.innerWidth}`);
      if (!(f.track.scroll > f.track.client)) bad.push(`the track does not scroll (scrollWidth ${f.track.scroll}, clientWidth ${f.track.client})`);
      console.log(`  ${bad.length ? '✗' : ' '} ${where}: page ${f.docScroll}/${f.innerWidth}, track ${f.track.client} (scrolls ${f.track.scroll}), viewport ${f.viewport.client}`);
      if (bad.length) wrong.push(`${where}: ${bad.join('; ')}`);
    }
    assert.deepEqual(errors, [], `${vp}: page errors`);
    await ctx.close();
  }
}

try {
  for (const engine of ENGINES) {
    let browser;
    try { browser = await types[engine].launch(); } catch (e) { unlaunched.push(`${engine} (${String(e.message).split('\n')[0]})`); continue; }
    try { await measure(browser, engine); } finally { await browser.close(); }
    ran.push(engine);
  }
  assert.deepEqual(wrong, [], 'a carousel widened the page instead of scrolling inside its track');
} catch (e) { failed = e; } finally {
  server.close(); rmSync(FIX, { recursive: true, force: true });
}
for (const u of unlaunched) console.log(`  not run: ${u}`);
if (failed) { console.error(failed); process.exit(1); }
if (!ran.length) { console.error('carousel-width smoke: no engine launched'); process.exit(1); }
console.log(`carousel-width smoke: ok (${ran.join(', ')})`);
