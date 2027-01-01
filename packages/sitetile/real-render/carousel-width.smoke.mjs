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
// A card's width is measured at 360, 390, 700 and 1280 for default, cols=2, 3 and 6, and for a
// carousel of two cards: most of the row with part of the next on a phone, two and part of a third
// up to 48rem, and one of the `cols` fractions on a wider screen. The arrows land on a card.
// With `start=N` the row rests on the start of card N from the first frame, without a slide, at those
// widths, right to left as well, and again when the row or its cards change size, also while the row is
// hidden; the arrows go from
// card to card; a row the visitor has moved stays where it is; a `start=` near or past the last card
// rests at the end of the row. A row that has been moved also stays where it is when its cards slide in or
// grow under the pointer, when its gap has changed, or when it was moved together with a new size.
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
const oi = argv.indexOf('--out');
const SHOTS = oi >= 0 ? path.join(path.resolve(argv[oi + 1]), 'carousel-shots') : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const N = 60;
// An image with real intrinsic pixels (600×400), so each cell's min-content width is the image's.
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400" viewBox="0 0 600 400"><rect width="600" height="400" fill="#8aa"/></svg>';
const cells = Array.from({ length: N }, (_, i) => `### Cell ${i + 1}\n![Picture ${i + 1}](/img/pic-${i % 6}.svg)\nCaption ${i + 1}.`).join('\n\n');
const carousel = (params = '') => `## Carousel\n%% sitetile: carousel${params} %%\n${cells}\n`;
const themed = (css) => `${carousel()}\n##\n%% sitetile: embed %%\n<style>${css}</style>\n`;
const PAGES = {
  row: carousel(),
  cols2: carousel(' cols=2'),
  cols3: carousel(' cols=3'),
  cols6: carousel(' cols=6'),
  start2: carousel(' cols=3 start=2'),
  start59: carousel(' cols=3 start=59'),
  start99: carousel(' cols=3 start=99'),
  // cards as wide as their picture, which loads late
  'start-late': `${carousel(' start=2')}\n##\n%% sitetile: embed %%\n<style>.st-carousel .st-car-cell { flex: 0 0 auto; } .st-car-cell .st-gal-fig, .st-car-cell img { width: auto; max-width: none; aspect-ratio: auto; }</style>\n`,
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
writeFileSync(path.join(FIX, 'content/_site.md'), '---\nsitetile-page: _site\ntitle: Carousel width site\nlang: en-US\nheader: overlay\n---\n');
for (const [slug, body] of Object.entries(PAGES)) page(slug, body);
page('pair', `##\n%% sitetile: carousel cols=2 %%\n${cells.split('\n\n### Cell 3\n')[0]}\n`);
const heroFixture = path.join(TILE, 'packages/sitetile/fixtures/carousel-hero');
// Exercise inheritance from _site.md and an explicit page override.
const heroPage = readFileSync(path.join(heroFixture, 'home.md'), 'utf8');
writeFileSync(path.join(FIX, 'content/home.md'), heroPage.replace('header: overlay\n', '') +
  '\n## Studies\n%% sitetile: hero layers=/dusk.svg %%\n');
writeFileSync(path.join(FIX, 'content/manual.md'), heroPage.replace('header: overlay', 'header: solid').replace('autoplay=5', 'start=1'));
// Inline scripts run before the deferred carousel module. Simulate a visitor already
// using a link in the native row before the start=1 enhancement takes effect.
writeFileSync(path.join(FIX, 'content/focused.md'), heroPage.replace('autoplay=5', 'start=1') + `
##
%% sitetile: embed %%
<script>
  const link = document.querySelector('.st-car-cell a');
  link.focus();
  window.focusedBeforeMount = !link.closest('.st-car-hero') && document.activeElement === link;
</script>
`);
// Exercise the layout slot directly. A normal embed would wrap the raw section.
// A later complete carousel loads the module but cannot lend the first one its controls.
const parts = {
  prev: '<button class="st-car-prev"></button>',
  track: '<div class="st-car-track"><div class="st-car-cell"></div></div>',
  next: '<button class="st-car-next"></button>',
};
const missingParts = [...Object.keys(parts), 'script', 'cell'];
for (const missing of missingParts) {
  const raw = Object.entries(parts).filter(([key]) => key !== missing).map(([key, html]) =>
    key === 'track' && missing === 'cell' ? '<div class="st-car-track"></div>' : html).join('');
  writeFileSync(path.join(FIX, 'src/pages', 'missing-' + missing + '.astro'), `---
import SiteLayout from '../layouts/SiteLayout.astro';
import Carousel from '../components/sections/Carousel.astro';
---
<SiteLayout meta={{ 'sitetile-page': 'home', header: 'overlay' }}>
  <section data-dynamic-coral="carousel-hero"><div class="st-car-viewport">${raw}</div></section>
  ${missing === 'script' ? '' : `<Carousel section={{ id: 'later', params: 'layout=hero', cells: [{ title: 'Dawn', body: '' }] }} />`}
  <section class="st-hero-layered"></section>
</SiteLayout>
`);
}
for (const image of ['dawn.svg', 'dusk.svg']) cpSync(path.join(heroFixture, image), path.join(FIX, 'public', image));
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

// A hero and a row share the same page. Exercise the markup and scripts that Astro shipped.
async function measureHero(browser, viewport, where) {
  const fallback = await browser.newPage({ viewport, javaScriptEnabled: false });
  await fallback.goto(origin);
  assert.equal(await fallback.locator('.rf-header--overlay').count(), 0, where + ' no overlay without the slideshow');
  assert.ok(await fallback.locator('.st-car-track').first().evaluate(track =>
    track.children.length === 3 && track.scrollWidth > track.clientWidth &&
    getComputedStyle(track).overflowX === 'auto' &&
    [...track.children].every(c => !c.inert && getComputedStyle(c).opacity === '1' && c.offsetWidth > 0)
  ), where + ' native row with scripting disabled');
  if (SHOTS) await fallback.screenshot({ path: path.join(SHOTS, 'fallback-' + where.replace(/\W+/g, '-') + '.png') });
  await fallback.close();

  const page = await browser.newPage({ viewport, reducedMotion: 'no-preference' });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.install();
  await page.goto(origin);
  const hero = page.locator('.st-car-hero');
  const dots = hero.locator('.st-car-dots button');
  const header = page.locator('.rf-header');
  const transparent = () => header.evaluate(h => getComputedStyle(h).backgroundColor === 'rgba(0, 0, 0, 0)');
  assert.ok(await transparent(), where + ' transparent header');
  assert.equal((await hero.boundingBox()).y, 0, where + ' image behind the header');
  await page.evaluate(() => window.scrollTo(0, 120));
  // The other hero's header client also schedules a frame after scrolling.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.waitForSelector('.rf-header.is-solid');
  assert.ok(!await transparent(), where + ' solid header after scroll');
  assert.equal((await header.boundingBox()).y, 0);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForSelector('.rf-header:not(.is-solid)');
  assert.ok(await transparent(), where + ' transparent again at top');
  assert.deepEqual(await dots.evaluateAll(nodes => nodes.map(n => n.getAttribute('aria-label'))), ['Dawn', 'Dusk', 'Hills']);
  assert.ok(await hero.locator('.st-car-dots').evaluate(strip => strip.clientWidth === strip.scrollWidth),
    where + ' all three indicators fit without scrolling');
  const state = async (index) => {
    assert.deepEqual(await hero.locator('.st-car-cell').evaluateAll(nodes => nodes.map(n => n.inert)),
      [0, 1, 2].map(i => i !== index), where + ' inert');
    assert.deepEqual(await dots.evaluateAll(nodes => nodes.map(n => n.getAttribute('aria-current'))),
      [0, 1, 2].map(i => String(i === index)), where + ' current dot');
  };
  await state(0);
  assert.ok(await hero.locator('.st-car-track').evaluate(track => {
    const box = track.getBoundingClientRect();
    const image = track.querySelector('img').getBoundingClientRect();
    return !track.style.height && box.width === innerWidth && box.height === innerHeight &&
      image.width === box.width && image.height === box.height &&
      [...track.children].every(c => c.getBoundingClientRect().top === box.top) &&
      getComputedStyle(track.children[1]).opacity === '0';
  }), where + ' stacked slides fill the viewport');
  assert.ok(await page.locator('[data-dynamic-coral="carousel"] .st-car-track').evaluate(t =>
    t.style.height && t.scrollWidth > t.clientWidth), where + ' ordinary row keeps its own runtime');
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'hero-' + where.replace(/\W+/g, '-') + '.png') });

  if (viewport.width === 390) {
    const menu = header.locator('.rf-nav-hamburger');
    assert.ok(await menu.isVisible(), where + ' mobile menu button');
    const paint = await menu.evaluate(button => [
      getComputedStyle(button.querySelector('.rf-nav-glyph-open svg')).stroke,
      getComputedStyle(button).backgroundColor,
    ]);
    console.log('  mobile menu stroke and background', paint);
    assert.deepEqual(paint, ['rgb(31, 45, 61)', 'rgb(255, 255, 255)'], where + ' dark menu ink on an opaque button');
  }

  const tick = () => page.clock.fastForward(5000);
  await hero.hover();
  await tick();
  await state(1);
  assert.ok(await hero.locator('.st-car-cell').evaluateAll(nodes => nodes.every(n =>
    getComputedStyle(n).transitionProperty === 'opacity' && parseFloat(getComputedStyle(n).transitionDuration) > 0
  )), where + ' cross-fade');
  await hero.locator('.st-car-cell').nth(1).focus();
  await tick();
  await state(1);
  await page.locator('.rf-logo').focus();
  await tick();
  await state(2);
  const hide = hidden => page.evaluate(value => {
    Object.defineProperty(document, 'hidden', { value, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
  await hide(true);
  await tick();
  await state(2);
  await hide(false);
  await tick();
  await state(0);
  await hero.evaluate(root => root.pause());
  await tick();
  await state(0);
  await hero.evaluate(root => root.play());
  await tick();
  await state(1);

  // Escape stops rotation after focus leaves; play still respects focus and live preferences.
  await dots.nth(1).focus();
  await page.keyboard.press('Escape');
  await page.locator('.rf-logo').focus();
  await tick();
  await state(1);
  await dots.nth(1).focus();
  await hero.evaluate(root => root.play());
  await tick();
  await state(1);
  await page.locator('.rf-logo').focus();
  await tick();
  await state(2);
  const changeMotion = async reducedMotion => {
    // The synthetic clock can advance before the browser delivers a real media change.
    await page.evaluate(() => {
      window.__carouselMotionChanged = new Promise(resolve =>
        matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', () => resolve(), { once: true }));
    });
    await page.emulateMedia({ reducedMotion });
    await page.evaluate(() => window.__carouselMotionChanged);
  };
  await changeMotion('reduce');
  await tick();
  await state(2);
  await changeMotion('no-preference');
  await tick();
  await state(0);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await tick();
  await state(0);
  await hero.locator('.st-car-prev').click();
  await state(2);
  assert.equal(await hero.locator('.st-car-cell').first().evaluate(n => getComputedStyle(n).opacity), '0', where + ' reduced motion');
  await hero.locator('.st-car-next').click();
  await state(0);
  await dots.nth(1).click();
  await state(1);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.locator('.rf-logo').focus();
  await tick();
  await state(1);
  await page.goto(origin + '/manual/');
  await tick();
  await state(1);
  assert.ok(!await transparent(), where + ' no overlay without opt-in');
  assert.equal(await page.locator('.rf-header--overlay').count(), 0);
  // Programmatic clicks leave focus where it was, as do some pointer clicks.
  for (const [selector, index] of [['.st-car-next', 2], ['.st-car-prev', 1], ['.st-car-dots button', 0]]) {
    const moved = await hero.evaluate((root, selector) => {
      const current = root.querySelector('.st-car-cell:not([inert])');
      const link = current.matches('a') ? current : current.querySelector('a');
      link.focus();
      if (document.activeElement !== link) throw new Error('Slide link did not receive focus');
      const control = root.querySelector(selector);
      control.click();
      return document.activeElement === control && !document.activeElement.closest('[inert]');
    }, selector);
    assert.ok(moved, where + ' focus moved to ' + selector);
    await state(index);
  }

  await page.goto(origin + '/focused/');
  assert.ok(await page.evaluate(() => window.focusedBeforeMount), where + ' focused the native row');
  const retained = await hero.evaluate(root => {
    const first = root.querySelector('.st-car-cell');
    return !first.inert && first.contains(document.activeElement);
  });
  assert.ok(retained, where + ' kept focus on mount');
  await state(0);

  const rtl = await page.evaluate(() => {
    document.documentElement.dir = 'rtl';
    const x = el => el.getBoundingClientRect().left;
    const prevOnRight = root => x(root.querySelector('.st-car-prev')) > x(root.querySelector('.st-car-next'));
    const hero = document.querySelector('.st-car-hero');
    const dots = hero.querySelector('.st-car-dots');
    return {
      row: prevOnRight(document.querySelector('[data-dynamic-coral="carousel"]')),
      hero: prevOnRight(hero),
      dots: x(dots.firstElementChild) > x(dots.lastElementChild),
      glyphs: [...hero.querySelectorAll('.st-car-nav svg')].map(svg => Math.sign(svg.getScreenCTM().a)),
    };
  });
  console.log('  RTL geometry', rtl);
  assert.deepEqual(rtl, { row: true, hero: true, dots: true, glyphs: [1, -1] }, where + ' RTL controls');

  for (const missing of missingParts) {
    await page.goto(origin + '/missing-' + missing + '/');
    assert.equal(await page.locator('#later.st-car-hero').count(), missing === 'script' ? 0 : 1);
    assert.equal(await page.locator('.rf-main > :first-child.st-car-hero').count(), 0);
    assert.equal(await page.locator('.rf-header--overlay:not(.rf-header--carousel)').count(), 1,
      where + ' missing ' + missing + ' keeps the layered header');
  }
  assert.deepEqual(errors, [], where + ' hero page errors');
  await page.close();
  console.log('  hero and native fallback ' + where);
}

// [page, cards a wide screen fits in the row]
const CARD_PAGES = [['row', 5], ['cols2', 2], ['cols3', 3], ['cols6', 5], ['pair', 2]];
async function measureCards(browser, engine) {
  for (const width of [360, 390, 700, 1280]) {
    const ctx = await browser.newContext({ viewport: { width, height: 844 }, reducedMotion: 'reduce' });
    const pg = await ctx.newPage();
    for (const [slug, cols] of CARD_PAGES) {
      const where = `/${slug}/ @ ${width} [${engine}]`;
      await pg.goto(`${origin}/${slug}/`, { waitUntil: 'load' });
      await facts(pg);
      const c = await pg.evaluate(() => {
        const track = document.querySelector('.st-car-track'), t = track.getBoundingClientRect();
        const [a, b] = [...track.children].map((el) => el.getBoundingClientRect());
        return { track: track.clientWidth, card: a.width, peek: t.right - b.left,
          page: document.documentElement.scrollWidth };
      });
      const want = width <= 640 ? c.track * 0.8 : width <= 768 && cols > 2 ? c.track * 0.4 : c.track / cols - 8;
      console.log(`  ${where}: row ${c.track}, card ${c.card.toFixed(1)}`);
      if (Math.abs(c.card - want) > 1) { wrong.push(`${where}: card ${c.card.toFixed(1)}px, expected ${want.toFixed(1)}px`); continue; }
      assert.ok(c.page <= width, `${where}: the page scrolls sideways`);
      if (width <= 640) assert.ok(c.peek >= 16 && c.peek < c.card / 2, `${where}: ${c.peek}px of the next card shows`);
      // `next` rests with a card at the start of the row, or at the end of the row
      await pg.locator('.st-car-next').click();
      await pg.waitForFunction(() => {
        const track = document.querySelector('.st-car-track'), left = track.getBoundingClientRect().left;
        return track.scrollLeft > 1 && (track.scrollLeft >= track.scrollWidth - track.clientWidth - 1 ||
          [...track.children].some((el) => Math.abs(el.getBoundingClientRect().left - left) <= 1));
      }, null, { timeout: 5000 });
      await pg.locator('.st-car-prev').click();
      await pg.waitForFunction(() => document.querySelector('.st-car-track').scrollLeft <= 1, null, { timeout: 5000 });
    }
    await ctx.close();
  }
}

// The row is moved for the first time, then gets a new width: it stays where it was moved to.
async function measureMoved(browser, engine) {
  const SLIDE = '@keyframes in { from { transform: translateX(60px); opacity: 0; } } .st-car-cell { animation: in .4s both; } .st-car-cell:nth-child(even) { animation-delay: .1s; }';
  const GROW = '.st-car-cell:hover { transform: scale(1.08); }';
  const by = (px) => (pg) => pg.evaluate((left) => document.querySelector('.st-car-track').scrollBy({ left, behavior: 'instant' }), px);
  const arrow = (pg) => pg.click('.st-car-prev');
  const wheel = async (pg) => {
    const at = await pg.evaluate(() => { const r = document.querySelector('.st-car-track').getBoundingClientRect(); return [r.right - 60, r.top + 40]; });
    await pg.mouse.move(...at);
    await pg.waitForTimeout(100);
    await pg.mouse.wheel(-60, 0);
  };
  for (const width of [390, 1280]) for (const [name, slug, css, move] of [
    ['cards slide in, arrow', 'start2', SLIDE, arrow], ['cards slide in, arrow', 'start99', SLIDE, arrow],
    ['cards slide in, wheel', 'start2', SLIDE, wheel], ['cards grow under the pointer, wheel', 'start99', GROW, wheel],
    ['the gap changed', 'start2', '.st-car-track { gap: 1em; }', async (pg) => {
      await pg.evaluate(() => { document.querySelector('.st-car-track').style.fontSize = '30px'; });
      await facts(pg);
      await by(120)(pg);
    }],
    ['together with a new size', 'start2', '', (pg) => pg.evaluate(() => {
      const t = document.querySelector('.st-car-track');
      t.scrollBy({ left: 120, behavior: 'instant' });
      t.children[7].style.flexBasis = '500px';
    })],
  ]) {
    const where = `/${slug}/ @ ${width} [${engine}], ${name}`;
    const ctx = await browser.newContext({ viewport: { width, height: 844 }, reducedMotion: 'no-preference' });
    const pg = await ctx.newPage();
    await pg.route('**/' + slug + '/', async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, body: (await res.text()).replace('</head>', () => `<style>@layer reef.theme { ${css} }</style></head>`) });
    });
    await pg.goto(`${origin}/${slug}/`, { waitUntil: 'load' });
    await pg.evaluate(() => document.querySelector('.st-carousel').scrollIntoView({ behavior: 'instant' }));
    await pg.waitForTimeout(700);
    // at rest once the position has held for ten frames
    const at = () => pg.evaluate(() => new Promise((done) => { const t = document.querySelector('.st-car-track'); let last = NaN, held = 0;
      const look = () => { held = t.scrollLeft === last ? held + 1 : 0; last = t.scrollLeft; if (held >= 10) done(last); else requestAnimationFrame(look); }; look(); }));
    const first = await at();
    if (slug === 'start2') {
      const off = await pg.evaluate(() => { const t = document.querySelector('.st-car-track'); return t.children[2].getBoundingClientRect().left - t.getBoundingClientRect().left; });
      if (Math.abs(off) > 1) wrong.push(`${where}: opens ${off}px from the card`);
    }
    await move(pg);
    const moved = await at();
    if (Math.abs(moved - first) < 40) wrong.push(`${where}: still at ${moved} after the move`);
    await pg.setViewportSize({ width: width - 10, height: 844 });
    const then = await at();
    // a row of 60 cards is shorter in a narrower window and can end before that place
    const end = await pg.evaluate(() => { const t = document.querySelector('.st-car-track'); return t.scrollWidth - t.clientWidth; });
    if (Math.abs(then - Math.min(moved, end)) > 1) wrong.push(`${where}: moved back from ${moved} to ${then} by a new width`);
    await ctx.close();
  }
}

async function measureStart(browser, engine) {
  for (const width of [360, 390, 700, 1280]) for (const dir of ['ltr', 'rtl']) for (const slug of ['start2', 'start59', 'start99', 'start-late', 'row']) {
    const where = `/${slug}/ ${dir} @ ${width} [${engine}]`;
    const expect = (ok, what) => { if (!ok) wrong.push(`${where}: ${what}`); };
    const ctx = await browser.newContext({ viewport: { width, height: 844 }, reducedMotion: 'no-preference' });
    const pg = await ctx.newPage();
    let release = () => {};
    if (slug === 'start-late') {
      const held = new Promise((r) => { release = r; });
      await pg.route('**/img/*', async (route) => { await held; await route.continue(); });
    }
    // The direction is there before the page's modules run. `seen` holds where the row was on every frame.
    await pg.addInitScript((d) => {
      document.addEventListener('readystatechange', () => { document.documentElement.dir = d; });
      window.seen = [];
      const look = () => { const t = document.querySelector('.st-car-track'); if (t) window.seen.push(Math.round(t.scrollLeft)); requestAnimationFrame(look); };
      requestAnimationFrame(look);
    }, dir);
    // which card is at the start of the row, and the state of the arrows
    const state = () => pg.evaluate(async () => {
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
      const track = document.querySelector('.st-car-track'), edge = getComputedStyle(track).direction === 'rtl' ? 'right' : 'left';
      const at = track.getBoundingClientRect()[edge], off = [...track.children].map((c) => Math.abs(c.getBoundingClientRect()[edge] - at));
      const near = off.indexOf(Math.min(...off));
      return { card: near, off: off[near], left: track.scrollLeft, end: Math.abs(track.scrollLeft) >= track.scrollWidth - track.clientWidth - 1,
        prev: !document.querySelector('.st-car-prev').disabled, next: !document.querySelector('.st-car-next').disabled };
    });
    const on = (s, card) => s.card === card && s.off <= 1;
    const press = async (which) => {
      await pg.evaluate((w) => document.querySelector(`.st-car-${w}`).click(), which);
      // smooth: at rest once the position has held for ten frames
      await pg.evaluate(() => new Promise((done) => { const t = document.querySelector('.st-car-track'); let last = NaN, held = 0;
        const look = () => { held = t.scrollLeft === last ? held + 1 : 0; last = t.scrollLeft; if (held >= 10) done(); else requestAnimationFrame(look); }; look(); }));
      return state();
    };
    await pg.goto(`${origin}/${slug}/`, { waitUntil: slug === 'start-late' ? 'commit' : 'load' });
    await pg.waitForFunction(() => document.querySelector('.st-car-has-overflow .st-car-track'));
    let s = await state();
    if (slug === 'row') {
      expect(s.left === 0 && !s.prev, `without start= the row rests at ${s.left}`);
    } else if (slug === 'start59' || slug === 'start99') {
      expect(s.end && s.prev && !s.next, `not at the end of the row: ${JSON.stringify(s)}`);
    } else {
      expect(on(s, 2) && s.prev && s.next, `opens on ${JSON.stringify(s)}`);
      const seen = [...new Set(await pg.evaluate(() => window.seen))].filter((x) => x !== 0);
      expect(seen.length === 1, `the row moved while the page loaded: ${seen.join(', ')}`);
      if (slug === 'start-late') {
        const before = await pg.evaluate(() => document.querySelector('.st-car-track').scrollWidth);
        release();
        await pg.waitForFunction((w) => document.querySelector('.st-car-track').scrollWidth > w + 200, before);
        await facts(pg);
        s = await state();
        expect(on(s, 2), `after the pictures: ${JSON.stringify(s)}`);
      } else {
        await pg.setViewportSize({ width: width - 30, height: 844 });
        s = await state();
        expect(on(s, 2), `after a narrower window: ${JSON.stringify(s)}`);
        await pg.setViewportSize({ width, height: 844 });
        expect(on(await state(), 2), 'after the first width again');
        // hidden, as in a closed tab, while the window gets another width
        const hide = (on) => pg.evaluate((h) => { document.querySelector('.st-carousel').style.display = h ? 'none' : ''; }, on);
        await hide(true);
        await state();
        await pg.setViewportSize({ width: width - 30, height: 844 });
        await state();
        await hide(false);
        s = await state();
        expect(on(s, 2), `shown again in a narrower window: ${JSON.stringify(s)}`);
        await pg.setViewportSize({ width, height: 844 });
        await state();
        s = await press('next');
        const card = s.card;
        expect(card > 2 && s.off <= 1, `next: ${JSON.stringify(s)}`);
        // moved by the visitor: a new width leaves the position alone
        await pg.setViewportSize({ width: width - 30, height: 844 });
        const after = await state();
        expect(after.left === s.left, `moved back from ${s.left} to ${after.left} by a new width`);
        await pg.setViewportSize({ width, height: 844 });
        s = await press('prev');
        expect(on(s, 2), `previous: ${JSON.stringify(s)}`);
      }
    }
    release();
    await ctx.close();
  }
}

async function measure(browser, engine) {
  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 860 }]) {
    const vp = `${viewport.width}×${viewport.height} [${engine}]`;
    const ctx = await browser.newContext({ viewport, reducedMotion: 'reduce' });
    const pg = await ctx.newPage();
    const errors = [];
    pg.on('pageerror', (e) => errors.push(String(e.message || e)));
    for (const slug of Object.keys(PAGES)) {
      const route = `/${slug}/`;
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
    await measureHero(browser, viewport, vp);
  }
}

try {
  for (const engine of ENGINES) {
    let browser;
    try { browser = await types[engine].launch(); } catch (e) { unlaunched.push(`${engine} (${String(e.message).split('\n')[0]})`); continue; }
    try { await measure(browser, engine); await measureCards(browser, engine); await measureStart(browser, engine); await measureMoved(browser, engine); } finally { await browser.close(); }
    ran.push(engine);
  }
  assert.deepEqual(wrong, [], 'a carousel widened the page, a card has the wrong width, or a row rests in the wrong place');
} catch (e) { failed = e; } finally {
  server.close(); rmSync(FIX, { recursive: true, force: true });
}
for (const u of unlaunched) console.log(`  not run: ${u}`);
if (failed) { console.error(failed); process.exit(1); }
if (!ran.length) { console.error('carousel-width smoke: no engine launched'); process.exit(1); }
console.log(`carousel-width smoke: ok (${ran.join(', ')})`);
