#!/usr/bin/env node
// The header that floats over a leading hero: above the hero, below the announcement band — measured
// in a real browser.
//
//   PLAYWRIGHT=/path/to/node_modules/playwright/index.js \
//     node packages/sitetile/real-render/hero-header.smoke.mjs --tile <checkout> [--shots <dir>]
//
// Measured at 1280, 390 and 360 wide, for a layered hero (`hero layers=`) and an entrance hero:
//   · every part of the header is what a pointer meets at its place, over the hero and over a section
//     that has scrolled under the header;
//   · with `announce:` the band is readable, the header starts at its lower edge while the band is on
//     screen and at the top of the window after it, also when the band changes height, and the header
//     does not move while the page loads;
//   · without a band the header is at the top of the window, also with a note of the site's own embed at the
//     end of the page;
//   · the line under a layered hero's title has the light colour of that block, other heroes keep theirs;
//   · the open menu, the announcement card and a sticky header keep their places;
//   · a theme's own `top`, `z-index`, text colour and `.is-solid` paint win;
//   · a header that a theme docks at the bottom of the window stays there, and a band that a theme puts
//     at the bottom of the window or of the page does not move the header;
//   · a language banner under the band pushes the header down as well, for as long as it is shown;
//   · the sticky sidebar and the shop's sticky cart stop below the floating header and can be read to
//     their last row, also under a header that is higher than usual or that a theme fixes only once it is
//     solid; a sticky or docked header leaves them where they are, and a theme's own `top` wins.
// Every check is run and every failure is listed.
import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync, symlinkSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const arg = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
const TILE = path.resolve(arg('--tile') || path.join(path.dirname(fileURLToPath(import.meta.url)), '../../..'));
const SHOTS = arg('--shots') ? path.resolve(arg('--shots')) : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ASTRO = path.join(TILE, 'packages/sitetile/astro');
const FIX = path.join(TILE, 'packages/sitetile/.smoke-hero-header');
const DIST = path.join(FIX, 'dist');

// A sibling of astro/ at the same depth (the config's aliases are relative to its own location).
rmSync(FIX, { recursive: true, force: true });
cpSync(ASTRO, FIX, { recursive: true, filter: (s) => !/[\\/](node_modules|\.astro|dist-[^\\/]+|\.smoke-[^\\/]+)(?:[\\/]|$)/.test(s) });
symlinkSync(path.join(ASTRO, 'node_modules'), path.join(FIX, 'node_modules'), 'dir');
rmSync(path.join(FIX, 'content'), { recursive: true, force: true });
rmSync(path.join(FIX, 'blog'), { recursive: true, force: true });
mkdirSync(path.join(FIX, 'content'), { recursive: true });
mkdirSync(path.join(FIX, 'blog'), { recursive: true });
mkdirSync(path.join(FIX, 'public/img'), { recursive: true });
const svg = (name, body) => writeFileSync(path.join(FIX, `public/img/${name}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800">${body}</svg>`);
svg('back', '<rect width="1200" height="800" fill="#27466b"/>');
svg('front', '<circle cx="600" cy="560" r="220" fill="#c78b4a"/>');
writeFileSync(path.join(FIX, 'content/_site.md'), '---\nsitetile-page: _site\ntitle: Hero header site\nlang: en-US\n---\n');

const LAYERED = '## Out on the open water\n%% sitetile: hero layers=/img/back.svg|/img/front.svg cta="Go"→/other %%\nA line over the picture.\n';
const ENTRANCE = '## A page that opens with a picture\n%% sitetile: hero enter bg=/img/back.svg %%\nA line under the title.\n';
const FLAT = '## A plain hero\n%% sitetile: hero %%\nA line under the title.\n';
const SLIDES = '##\n%% sitetile: carousel layout=hero %%\n### Dawn\n![Dawn](/img/back.svg)\nFirst light\n### Dusk\n![Dusk](/img/front.svg)\nLast light\n';
const ROW = `## Pictures\n%% sitetile: carousel cols=3 %%\n${Array.from({ length: 8 }, (_, i) => `### Card ${i + 1}\nA short text.`).join('\n\n')}\n`;
const TEXT = `## After\n%% sitetile: prose %%\n${Array.from({ length: 12 }, () => 'Text below the hero, a paragraph for the page to scroll. '.repeat(5)).join('\n\n')}\n`;
const BAND = 'announce: The spring workshop opens in May\n';
const LONG = 'announce: The spring workshop opens in May, places are few and the boats are small, so write to us early and say which day suits you\n';
// The shop's own coral, from this checkout; its catalog is answered below.
const SHOP = '## Shop\n%% sitetile: embed %%\n<div data-dynamic-coral="square-shop" data-site-id="harbour" data-cart="1" data-api-base="/shop-api"></div><script type="module" src="/square-shop.js"></script>\n\n';
cpSync(path.join(TILE, 'packages/dynamic-corals/square-shop/square-shop.js'), path.join(FIX, 'public/square-shop.js'));
const ITEMS = Array.from({ length: 40 }, (_, i) => ({ variation_id: `V${i + 1}`, name: `Rope ${i + 1}`, display_price: 10 + i, currency: 'USD', variants: [], image_url: '/img/front.svg' }));
const SIDE = `layout: sidebar\nsidebar-search: Find\nsidebar-nav: Sections: ${Array.from({ length: 40 }, (_, i) => `Part ${i + 1}=/other`).join('; ')}\n`;
const PAGES = {
  band: [BAND, LAYERED], long: [LONG, LAYERED], bare: ['', LAYERED],
  entrance: [BAND, ENTRANCE], 'entrance-bare': ['', ENTRANCE],
  sticky: [`${BAND}header-sticky: true\n`, LAYERED],
  card: [`${BAND}announce-until: 2099-12-01T00:00:00Z\n`, LAYERED],
  flat: ['', FLAT],
  side: [`${BAND}${SIDE}`, ENTRANCE], 'side-bare': [SIDE, LAYERED], 'side-sticky': [`${SIDE}header-sticky: true\n`, LAYERED],
  // more links than fit in one line of the header
  'side-links': [`${SIDE}nav: ${Array.from({ length: 24 }, (_, i) => `Department ${i + 1} /other`).join(' | ')}\n`, LAYERED],
  shop: [BAND, `${ENTRANCE}\n${SHOP}`], 'shop-bare': ['', `${LAYERED}\n${SHOP}`],
  // the slideshow's header floats on the home page only; `?bare` serves that page without its band
  home: [`header: overlay\n${BAND}`, `${SLIDES}\n${SHOP}`],
  other: ['', ''],
};
for (const [slug, [fm, hero]] of Object.entries(PAGES)) writeFileSync(path.join(FIX, `content/${slug}.md`),
  `---\nsitetile-page: ${slug}\ntitle: ${slug}\nbrand: Harbour Works\n${/^nav:/m.test(fm) ? '' : 'nav: Guide /other | Gallery /other\n'}nav-mobile: hamburger\nheader-cta: Start building=/other\n${fm}---\n\n${hero}\n${ROW}\n${TEXT}`);
execFileSync('npx', ['astro', 'build', '--outDir', DIST], { cwd: FIX, stdio: 'inherit',
  env: { ...process.env, SITE_ID: 'smoke-site', PLATFORM_ORIGIN: 'https://feelreef.com' } });

// `?theme=<name>` serves the page with that theme in the layer the layout uses for a site's own
// theme, so it is there before any script runs; `&own` adds the mark of a theme that paints everything.
const THEMES = {
  top: '.rf-header--overlay { top: 48px; }',
  level: '.rf-header--overlay { z-index: 40; }',
  solid: '.rf-header--overlay { background: transparent; border-color: transparent; } .rf-header--overlay.is-solid { background: rgb(10, 20, 30); }',
  both: '.rf-header--overlay { top: 48px; z-index: 40; background: transparent; } .rf-header--overlay.is-solid { background: rgb(10, 20, 30); }',
  words: '.st-hero p { color: rgb(1, 2, 3); }',
  dock: '.rf-header { bottom: 0; }',
  bandfoot: '.rf-announce { position: fixed; bottom: 0; left: 0; right: 0; }',
  bandlast: '.rf-announce { order: 99; }',
  bandstuck: '.rf-announce { position: sticky; top: 0; z-index: 30; }',
  tall: '.rf-header { min-height: 130px; }',
  late: '.rf-header--overlay { position: absolute; } .rf-header--overlay.is-solid { position: fixed; min-height: 110px; }',
  sidetop: '.st-sidebar { top: 100px; }',
  carttop: '.dc-square-shop-cart { top: 120px; }',
};
// the classes the layout gives the language banner: the scripts find it by those
const BANNER = readFileSync(path.join(ASTRO, 'src/layouts/SiteLayout.astro'), 'utf8').match(/class="(locale-banner [^"]*)"/)[1];
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/shop-api/api/v2/shop/catalog') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ connected: true, items: ITEMS }));
    return;
  }
  let f = path.join(DIST, decodeURIComponent(url.pathname));
  if (!existsSync(f) || !path.extname(f)) f = existsSync(path.join(f, 'index.html')) ? path.join(f, 'index.html') : f;
  if (!f.startsWith(DIST) || !existsSync(f)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
  const theme = THEMES[url.searchParams.get('theme')], bare = url.searchParams.has('bare'), banner = url.searchParams.has('banner'), note = url.searchParams.has('note');
  if (!theme && !bare && !banner && !note) { res.end(readFileSync(f)); return; }
  let html = readFileSync(f, 'utf8').replace('</head>', () => `<style>@layer reef.theme { ${theme || ''} }</style></head>`);
  if (bare) html = html.replace(/<div class="rf-announce".*?<\/div>/s, '');
  // in the place of the language banner that a site in several languages has, and stuck like it
  if (banner) html = html.replace(/<div class="rf-announce".*?<\/div>/s, (m) => `${m}<div class="${BANNER}" style="position: sticky; top: 0; z-index: 50; flex: none; height: 60px"></div>`);
  // a site's own `embed:` is the last thing in the page
  if (note) html = html.replace('</body>', () => '<div role="note" style="position: fixed; top: 120px; left: 0; width: 40px; height: 90px">Note</div></body>');
  // a site that lets its theme reach the shop's cart declares so, and its page then says this
  if (url.searchParams.has('layered')) html = html.replace('<html', '<html data-dynamic-coral-css="layered"').replace('@layer reef.base, reef.theme', '@layer reef.base, reef.corals, reef.theme');
  if (url.searchParams.has('own')) html = html.replace('<body', '<body data-theme-custom');
  res.end(html);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;

const pw = await import(process.env.PLAYWRIGHT || 'playwright');
const browser = await (pw.chromium ?? pw.default?.chromium).launch();
const failures = [];
let checks = 0;
const check = (ok, msg) => { checks += 1; if (!ok) { failures.push(msg); console.log(`  ✗ ${msg}`); } };
const near = (a, b) => Math.abs(a - b) <= 1;
const frames = (pg) => pg.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
const scrollTo = async (pg, y) => { await pg.evaluate((to) => scrollTo({ top: to, behavior: 'instant' }), y); await frames(pg); };
const shot = (pg, name) => SHOTS && pg.screenshot({ path: path.join(SHOTS, `${name}.png`) });

const facts = (pg) => pg.evaluate(() => {
  const header = document.querySelector('.rf-header'), band = document.querySelector('.rf-announce');
  const h = header.getBoundingClientRect(), b = band?.getBoundingClientRect();
  const at = (x, y) => document.elementFromPoint(x, y);
  // the header's parts, each at its centre, and the header's own lower edge
  const covered = ['.rf-logo', '.rf-header-cta', '.rf-nav-link', '.rf-nav-hamburger'].filter((s) => {
    const r = header.querySelector(s)?.getBoundingClientRect();
    return r && r.width > 0 && !header.contains(at(r.x + r.width / 2, r.y + r.height / 2));
  });
  for (const x of [8, innerWidth / 2, innerWidth - 8]) if (!header.contains(at(x, h.bottom - 4))) covered.push(`lower edge at ${x}`);
  const cs = getComputedStyle(header);
  // 50ch in the line's own type: the width every hero's line has
  const ch50 = (e) => { const p = e.cloneNode(); p.style.maxWidth = '50ch'; e.after(p); const w = getComputedStyle(p).maxWidth; p.remove(); return w; };
  const lead = [...document.querySelectorAll('.st-hero p')].find((p) => !/eyebrow/.test(p.className));
  return { top: h.top, bottom: h.bottom, covered, z: cs.zIndex, position: cs.position, background: cs.backgroundColor,
    solid: header.classList.contains('is-solid'),
    band: b && { bottom: b.bottom, height: b.height,
      readable: b.bottom <= 0 || [0.25, 0.5, 0.75].every((k) => band.contains(at(b.width / 2, Math.max(0, b.y) + (b.bottom - Math.max(0, b.y)) * k))) },
    lead: lead && getComputedStyle(lead).color, leadMax: lead && getComputedStyle(lead).maxWidth, fifty: lead && ch50(lead) };
});

for (const width of [1280, 390, 360]) {
  const open = async (url) => {
    const ctx = await browser.newContext({ viewport: { width, height: width > 600 ? 900 : 800 }, reducedMotion: 'reduce' });
    const pg = await ctx.newPage();
    pg.on('pageerror', (e) => failures.push(`${url} @ ${width}: page error ${e.message}`));
    // Where the header is on every frame from the first one that has it.
    await pg.addInitScript(() => { window.tops = []; const look = () => { const e = document.querySelector('.rf-header'); if (e) window.tops.push(e.getBoundingClientRect().top); requestAnimationFrame(look); }; requestAnimationFrame(look); });
    await pg.goto(origin + url, { waitUntil: 'load' });
    await frames(pg);
    return { ctx, pg };
  };

  for (const slug of ['band', 'long', 'bare', 'entrance', 'entrance-bare', 'slides', 'slides-bare']) {
    const { ctx, pg } = await open({ slides: '/', 'slides-bare': '/?bare' }[slug] ?? `/${slug}/`);
    const where = `/${slug}/ @ ${width}`;
    let f = await facts(pg);
    const end = f.band?.bottom ?? 0;
    check(f.position === 'fixed', `${where}: the header is ${f.position}`);
    check(near(f.top, end), `${where}: the header starts at ${f.top}, the band ends at ${end}`);
    check(!f.covered.length, `${where}: covered: ${f.covered.join(', ')}`);
    if (f.band) {
      check(f.band.readable, `${where}: the band is covered`);
      const tops = await pg.evaluate(() => window.tops);
      check(tops.every((t) => near(t, end)), `${where}: the header moved while the page loaded: ${[...new Set(tops.map(Math.round))].join(', ')}`);
      if (slug === 'long' && width < 600) check(f.band.height > 50, `${where}: the band has one line, the page measures nothing`);
    }
    if (slug.startsWith('slides')) check(f.z === '20', `${where}: the slideshow's header has level ${f.z}`);
    else if (!slug.startsWith('entrance')) check(f.lead === 'rgb(217, 208, 236)' && f.leadMax === f.fifty, `${where}: the line is ${f.lead}, at most ${f.leadMax} wide, 50ch is ${f.fifty}`);
    await shot(pg, `${slug}-${width}`);
    if (f.band) {
      await scrollTo(pg, 10);
      f = await facts(pg);
      check(near(f.top, end - 10) && f.band.readable, `${where}, scrolled 10: the header starts at ${f.top}, the band ends at ${f.band.bottom}`);
      await pg.evaluate(() => { document.querySelector('.rf-announce').insertAdjacentHTML('beforeend', '<div class="more">One more line<br>and another</div>'); });
      await frames(pg);
      f = await facts(pg);
      check(near(f.top, f.band.bottom) && f.top > end, `${where}, a taller band: the header starts at ${f.top}, the band ends at ${f.band.bottom}`);
      await pg.evaluate(() => { document.querySelector('.rf-announce .more').remove(); });
    }
    await scrollTo(pg, 300);
    f = await facts(pg);
    check(near(f.top, 0) && !f.covered.length, `${where}, past the band: the header starts at ${f.top}, covered: ${f.covered.join(', ')}`);
    await shot(pg, `${slug}-${width}-scrolled`);
    // the row's arrows are raised inside their section; under the header they stay under it
    const arrow = await pg.evaluate(() => {
      const r = document.querySelector('[data-dynamic-coral="carousel"] .st-car-next').getBoundingClientRect();
      scrollTo({ top: scrollY + r.y + r.height / 2 - 30, behavior: 'instant' });
      return r.x + r.width / 2;
    });
    await frames(pg);
    check(await pg.evaluate((x) => !!document.elementFromPoint(x, 30).closest('.rf-header'), arrow), `${where}: a carousel's arrow lies over the header`);
    if (width < 1024) {
      await scrollTo(pg, 0);
      await pg.evaluate(() => document.querySelector('.rf-nav-hamburger').click());
      await frames(pg);
      const link = await pg.evaluate(() => [...document.querySelectorAll('#rf-nav .rf-nav-link')].every((a) => {
        const r = a.getBoundingClientRect(); return a.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }));
      check(link, `${where}: the open menu is covered`);
      await shot(pg, `${slug}-${width}-menu`);
    }
    await ctx.close();
  }

  // what this repair does not reach
  for (const [slug, want] of [['sticky', { position: 'sticky', z: '20' }], ['flat', { position: width < 1024 ? 'relative' : 'static', z: 'auto' }]]) {
    const { ctx, pg } = await open(`/${slug}/`);
    const f = await facts(pg);
    check(Object.keys(want).every((k) => f[k] === want[k]), `/${slug}/ @ ${width}: ${JSON.stringify(f)}, expected ${JSON.stringify(want)}`);
    if (slug === 'sticky') check(near(f.top, f.band.bottom) && f.band.readable, `/sticky/ @ ${width}: the header starts at ${f.top}, the band ends at ${f.band.bottom}`);
    if (slug === 'flat') check(f.lead === await pg.evaluate(() => { const e = document.createElement('i'); e.style.color = 'var(--gd-muted)'; document.body.append(e); return getComputedStyle(e).color; }), `/flat/ @ ${width}: the line is ${f.lead}`);
    await ctx.close();
  }
  {
    const { ctx, pg } = await open('/card/');
    const f = await facts(pg);
    const card = await pg.evaluate(() => +getComputedStyle(document.querySelector('.rf-announce-card')).zIndex);
    check(card > +f.z && near(f.top, 0), `/card/ @ ${width}: card ${card}, header ${f.z} at ${f.top}`);
    await ctx.close();
  }

  // where a theme puts the header or the band, and the language banner, for both scripts that float the header
  for (const page of ['/band/', '/']) {
    for (const theme of ['dock', 'bandfoot', 'bandlast']) {
      const { ctx, pg } = await open(`${page}?theme=${theme}`);
      const where = `${page} with theme ${theme} @ ${width}`, high = await pg.evaluate(() => innerHeight);
      for (const y of [0, 300, 1e6]) {
        await scrollTo(pg, y);
        const f = await facts(pg);
        if (theme === 'dock') check(near(f.bottom, high) && f.bottom - f.top < 120, `${where}, scrolled ${y}: the header is at ${f.top} to ${f.bottom} of ${high}`);
        else check(near(f.top, 0) && !f.covered.length, `${where}, scrolled ${y}: the header starts at ${f.top}, covered: ${f.covered.join(', ')}`);
      }
      await ctx.close();
    }
    {
      const { ctx, pg } = await open(`${page}?bare&note`);
      for (const y of [0, 300]) {
        await scrollTo(pg, y);
        const f = await facts(pg);
        check(!f.band && near(f.top, 0), `${page} without a band, with a note of its own @ ${width}, scrolled ${y}: the header starts at ${f.top}`);
      }
      await ctx.close();
    }
    const { ctx, pg } = await open(`${page}?banner`);
    const ends = () => pg.evaluate(() => ['.rf-announce', '.locale-banner'].map((s) => document.querySelector(s).getBoundingClientRect().bottom));
    for (const y of [0, 15, 300]) {
      await scrollTo(pg, y);
      const f = await facts(pg), [, banner] = await ends();
      check(near(f.top, banner) && !f.covered.length, `${page} with a banner @ ${width}, scrolled ${y}: the header starts at ${f.top}, the banner ends at ${banner}`);
    }
    await scrollTo(pg, 0);
    await pg.evaluate(() => { document.querySelector('.locale-banner').style.display = 'none'; });
    await frames(pg);
    const f = await facts(pg), [band] = await ends();
    check(near(f.top, band), `${page} @ ${width}, the banner dismissed: the header starts at ${f.top}, the band ends at ${band}`);
    await ctx.close();
  }

  // a theme's own rules, with and without the mark of a theme that paints everything
  for (const own of ['', '&own']) {
    for (const [slug, theme, rest, past] of [
      ['band', 'top', { top: 48 }, { top: 48 }], ['bare', 'top', { top: 48 }, { top: 48 }],
      ['band', 'level', { z: '40' }, { z: '40', top: 0 }],
      ['band', 'solid', { solid: false, background: 'rgba(0, 0, 0, 0)' }, { solid: true, background: 'rgb(10, 20, 30)' }],
      ['bare', 'solid', { solid: false, background: 'rgba(0, 0, 0, 0)' }, { solid: true, background: 'rgb(10, 20, 30)' }],
      ['band', 'both', { top: 48, z: '40', solid: false }, { top: 48, z: '40', solid: true }],
      ['bare', 'both', { top: 48, z: '40', solid: false }, { top: 48, z: '40', solid: true }],
      ['band', 'words', { lead: 'rgb(1, 2, 3)' }, {}],
    ]) {
      const { ctx, pg } = await open(`/${slug}/?theme=${theme}${own}`);
      const where = `/${slug}/ with theme ${theme}${own} @ ${width}`;
      const name = `theme-${theme}${own.replace('&', '-')}-${slug}-${width}`;
      for (const [y, want] of [[0, rest], [width > 600 ? 850 : 750, past]]) {
        await scrollTo(pg, y);
        const f = await facts(pg);
        check(Object.keys(want).every((k) => f[k] === want[k]), `${where}, scrolled ${y}: ${JSON.stringify(f)}, expected ${JSON.stringify(want)}`);
        check(!f.covered.length, `${where}, scrolled ${y}: covered: ${f.covered.join(', ')}`);
        await shot(pg, `${name}-${y ? 'past' : 'rest'}`);
      }
      await ctx.close();
    }
  }
}

// the sticky sidebar and the shop's sticky cart under a floating header
{
  const open = async (url, width) => {
    const ctx = await browser.newContext({ viewport: { width, height: 800 }, reducedMotion: 'reduce' });
    const pg = await ctx.newPage();
    pg.on('pageerror', (e) => failures.push(`${url} @ ${width}: page error ${e.message}`));
    await pg.goto(origin + url, { waitUntil: 'load' });
    await frames(pg);
    return { ctx, pg };
  };
  // Where the header, the sticky box and one of its parts are, and whether that part is in reach.
  const see = (pg, box, part) => pg.evaluate(([b, p]) => {
    const r = (e) => { const q = e.getBoundingClientRect(); return { top: q.top, bottom: q.bottom }; };
    const el = [...document.querySelectorAll(`${b} ${p}`)].at(-1), q = el.getBoundingClientRect(), x = q.x + Math.min(q.width / 2, 20);
    const shown = [q.y + 3, q.bottom - 3].every((y) => el.contains(document.elementFromPoint(x, y)));
    return { header: r(document.querySelector('.rf-header')), box: r(document.querySelector(b)), part: r(el), shown,
      top: getComputedStyle(document.querySelector(b)).top };
  }, [box, part]);
  const clear = (f, gap, where) => {
    check(f.shown, `${where}: ${JSON.stringify(f.part)} is covered, the header ends at ${f.header.bottom}`);
    check(near(f.box.top, f.header.top + Math.max(72, f.header.bottom - f.header.top) + gap), `${where}: the sticky box starts at ${f.box.top}, the header is at ${f.header.top} to ${f.header.bottom}`);
  };

  // 769 is the smallest width at which the sidebar stands beside the page
  for (const width of [1280, 769]) {
    for (const url of ['/side/', '/side-bare/', '/side/?theme=bandstuck']) {
      const { ctx, pg } = await open(url, width);
      for (const y of [0, 15, 300, 900]) {
        await scrollTo(pg, y);
        clear(await see(pg, '.st-sidebar', 'input'), 0, `${url} @ ${width}, scrolled ${y}, the search field`);
        if (!y || y === 300) await shot(pg, `${url.replace(/\W+/g, '-')}${width}-${y}`);
      }
      await pg.evaluate(() => { document.querySelector('.st-sidebar').scrollTop = 1e6; });
      const f = await see(pg, '.st-sidebar', 'li a');
      check(f.shown && f.part.bottom <= 800, `${url} @ ${width}: the last row of the sidebar is at ${JSON.stringify(f.part)}`);
      await ctx.close();
    }
    // a header higher than its usual 4.5rem, and one that a theme fixes only once it is solid: one scroll, no second
    for (const url of ['/side-links/', '/side/?theme=late']) {
      const { ctx, pg } = await open(url, width);
      await scrollTo(pg, 900);
      const f = await see(pg, '.st-sidebar', 'input');
      if (url !== '/side-links/' || width > 1024) check(f.header.bottom - f.header.top > 85, `${url} @ ${width}: the header is at ${JSON.stringify(f.header)}, the page measures nothing`);
      clear(f, 0, `${url} @ ${width}, the search field`);
      await shot(pg, `${url.replace(/\W+/g, '-')}${width}`);
      await ctx.close();
    }
    for (const [url, top] of [['/side-sticky/', '0px'], ['/side/?theme=dock', '0px'], ['/side/?theme=sidetop', '100px']]) {
      const { ctx, pg } = await open(url, width);
      for (const y of [0, 300]) {
        await scrollTo(pg, y);
        const f = await see(pg, '.st-sidebar', 'input');
        check(f.top === top, `${url} @ ${width}, scrolled ${y}: the sidebar has top ${f.top}, expected ${top}`);
      }
      await ctx.close();
    }
  }

  const beside = (pg) => pg.evaluate(() => document.querySelector('.dc-square-shop-cart').getBoundingClientRect().top < document.querySelector('.dc-square-shop-grid').getBoundingClientRect().bottom);
  for (const wide of [true, false]) {
    for (const url of ['/shop/', '/shop-bare/', '/', '/shop/?theme=bandstuck', '/shop/?theme=late', '/?theme=tall', '/?theme=late', '/shop/?theme=dock', '/shop/?layered&theme=carttop']) {
      const { ctx, pg } = await open(url, wide ? 1280 : 641);
      await pg.waitForSelector('.dc-square-shop-grid .dc-square-shop-buy');
      let width = wide ? 1280 : 641;
      // in a narrow window the cart is under the products; the first width with room for both beside each other
      while (!await beside(pg) && width < 1000) await pg.setViewportSize({ width: ++width, height: 800 });
      const where = `${url} @ ${width}`;
      const add = (n) => pg.evaluate((k) => { for (let i = 0; i < k; i++) document.querySelectorAll('.dc-square-shop-grid .dc-square-shop-card')[i].querySelector('.dc-square-shop-buy').click(); }, n);
      await add(1);
      await pg.waitForSelector('.dc-square-shop-checkout');
      const start = await pg.evaluate(() => document.querySelector('.dc-square-shop-grid').getBoundingClientRect().top + scrollY);
      await scrollTo(pg, start + 400);
      const f = await see(pg, '.dc-square-shop-cart', '.dc-square-shop-cart-h');
      if (url.includes('dock')) check(f.top === '16px', `${where}: the cart has top ${f.top} under a docked header`);
      else if (url.includes('carttop')) check(f.top === '120px', `${where}: the cart has top ${f.top}, expected the theme's 120px`);
      else clear(f, 16, `${where}, the cart's heading`);
      await shot(pg, `cart${url.replace(/\W+/g, '-')}${width}`);
      if (!url.includes('?')) {
        await pg.evaluate(() => document.querySelectorAll('.dc-square-shop-grid .dc-square-shop-card').forEach((card, i) => { if (i && i < 20) card.querySelector('.dc-square-shop-buy').click(); }));
        await frames(pg);
        await pg.evaluate(() => { scrollTo({ top: scrollY + document.querySelector('.dc-square-shop-layout').getBoundingClientRect().bottom - innerHeight, behavior: 'instant' }); });
        await frames(pg);
        const end = await see(pg, '.dc-square-shop-cart', '.dc-square-shop-checkout');
        check(end.box.bottom - end.box.top > 800 && end.shown && end.part.bottom <= 800, `${where}: with twenty lines the cart is at ${JSON.stringify(end.box)}, its button at ${JSON.stringify(end.part)}`);
      }
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
rmSync(FIX, { recursive: true, force: true });
if (failures.length) { console.error(`hero-header smoke: ${failures.length} of ${checks} checks failed\n  ${failures.join('\n  ')}`); process.exit(1); }
console.log(`hero-header smoke: ok (${checks} checks)`);
