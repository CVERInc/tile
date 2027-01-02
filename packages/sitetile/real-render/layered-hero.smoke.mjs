#!/usr/bin/env node
// Where the front picture of `hero layers=` stands — measured on a built site at 320, 360, 390 and 768
// (phone rules, up to 48rem wide and from 30rem high) and at 769, 1280 and phones on their side.
//
// What must hold:
//   · without `phone=clear` the front picture fills the hero's box from the bottom at every size, a phone's too, and the
//     text stands at the hero's lower or upper edge over it: covers that were published before the option existed
//     stay as they were. The rest is about a hero that has it;
//   · on a phone the front picture's box touches none of the text, with the text below it or, with
//     `logo-pos=top`, above it, also while the parallax script has moved it as far as a pointer can;
//   · the picture stands whole below the floating header, two front layers share one box, and the back
//     picture fills the hero;
//   · the picture keeps a part of the hero, also under a long text or where a theme lets the text fill the
//     screen or the hero end with the text; the hero is one screen high with a title, a wrapped line and two
//     buttons, and higher only for the text and that part; nothing scrolls sideways;
//   · a hero with a back picture alone has none of these rows: a theme's `align-self` on the text and its paint
//     on the stage work on a phone as on a wide screen;
//   · on a wider or lower screen, and with `logo-pos=center` at every width, the picture fills the hero's box
//     from the bottom; a theme's own placing of the layers or the text wins.
//
//   PLAYWRIGHT=<path to playwright> node packages/sitetile/real-render/layered-hero.smoke.mjs --tile <repo> [--shots <dir>]
// Needs packages/sitetile/astro/node_modules. Builds in packages/sitetile/.smoke-layered-hero and removes it.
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
const FIX = path.join(TILE, 'packages/sitetile/.smoke-layered-hero');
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
const svg = (name, w, h, body) => writeFileSync(path.join(FIX, `public/img/${name}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`);
svg('back', 1200, 800, '<rect width="1200" height="800" fill="#27466b"/><path d="M0 520 300 300 620 560 900 360 1200 600V800H0z" fill="#1c3552"/>');
svg('front', 1000, 800, '<circle cx="500" cy="200" r="170" fill="#e8c39a"/><path d="M150 800C150 480 330 400 500 400s350 80 350 400z" fill="#c78b4a"/>');
svg('hat', 1000, 800, '<path d="M300 110h400l-60-100H360z" fill="#b3342f"/>');
svg('tall', 400, 1000, '<circle cx="200" cy="120" r="110" fill="#e8c39a"/><rect x="60" y="250" width="280" height="750" rx="60" fill="#c78b4a"/>');
svg('wide', 1600, 400, '<path d="M0 250h1600l-200 150H200z" fill="#c78b4a"/><path d="M780 0v250h320z" fill="#eee"/>');
svg('logo', 800, 240, '<rect width="800" height="240" rx="40" fill="#f4efe6"/>');
writeFileSync(path.join(FIX, 'content/_site.md'), '---\nsitetile-page: _site\ntitle: Layered hero site\nlang: en-US\n---\n');

const hero = (params, { title = 'Out on the open water', body = 'A line over the picture, long enough to wrap on a phone screen.' } = {}) =>
  `## ${title}\n%% sitetile: hero ${params} cta="Go"→/other %%\n${body}\n`;
const LONG_TITLE = 'Out on the open water with a small boat, two old friends and more weather than anybody had asked for';
const BAND = 'announce: The spring workshop opens in May\n';
const PAGES = {
  plain: ['', hero('phone=clear layers=/img/back.svg|/img/front.svg')],
  band: [BAND, hero('phone=clear layers=/img/back.svg|/img/front.svg')],
  tall: ['', hero('phone=clear layers=/img/back.svg|/img/tall.svg')],
  wide: ['', hero('phone=clear layers=/img/back.svg|/img/wide.svg')],
  pair: ['', hero('phone=clear layers=/img/back.svg|/img/front.svg|/img/hat.svg parallax')],
  long: ['', hero('phone=clear layers=/img/back.svg|/img/front.svg', { title: LONG_TITLE })],
  logo: ['', hero('phone=clear layers=/img/back.svg|/img/front.svg logo=/img/logo.svg parallax')],
  top: ['', hero('phone=clear layers=/img/back.svg|/img/front.svg logo-pos=top')],
  center: ['', hero('phone=clear layers=/img/back.svg|/img/front.svg logo-pos=center')],
  two: ['', hero('phone=clear layers=/img/back.svg|/img/front.svg')],
  single: ['', hero('phone=clear layers=/img/back.svg')],
  'single-long': ['', hero('phone=clear layers=/img/back.svg', { title: LONG_TITLE })],
  // without `phone=clear`: as on a wide screen, at every size
  live: ['', hero('layers=/img/back.svg|/img/front.svg')],
  'live-band': [BAND, hero('layers=/img/back.svg|/img/front.svg')],
  'live-pair': ['', hero('layers=/img/back.svg|/img/front.svg|/img/hat.svg parallax')],
  'live-long': ['', hero('layers=/img/back.svg|/img/front.svg', { title: LONG_TITLE })],
  'live-top': ['', hero('layers=/img/back.svg|/img/front.svg logo-pos=top')],
  other: ['', ''],
};
for (const [slug, [fm, section]] of Object.entries(PAGES)) writeFileSync(path.join(FIX, `content/${slug}.md`),
  `---\nsitetile-page: ${slug}\ntitle: ${slug}\nbrand: Harbour Works\nnav: Guide /other | Gallery /other\nnav-mobile: hamburger\n${fm}---\n\n${section}\n## After\n%% sitetile: prose %%\nText below the hero.\n`);
writeFileSync(path.join(FIX, 'content/home.md'), '---\nsitetile-page: home\ntitle: Home\n---\n\n## Home\nText.\n');
execFileSync('npx', ['astro', 'build', '--outDir', DIST], { cwd: FIX, stdio: 'inherit',
  env: { ...process.env, SITE_ID: 'smoke-site', PLATFORM_ORIGIN: 'https://feelreef.com' } });

// `?theme=<name>` serves the page with that theme in the layer the layout uses for a site's own theme.
const THEMES = {
  // the front picture half a screen high, at the bottom of its area; the text 120px below the hero's top;
  // the front picture over the whole hero on a phone too
  layer: '.st-hero-layer:not(:first-child) { inset: auto 0 0; height: 50svh; transform: none; }',
  text: '.st-hero-overlay { position: absolute; inset: 120px 0 auto; }',
  full: '.st-hero-overlay { min-height: 100svh; align-content: end; }',
  mid: '.st-hero-overlay { align-self: center; }',
  fade: '.st-hero-stage { opacity: .4; }',
  low: '.st-hero-layered { min-height: 0; }',
  whole: '.st-hero-layer:not(:first-child) { grid-row: auto; top: 0; height: 100%; }',
};
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  let f = path.join(DIST, decodeURIComponent(url.pathname));
  if (!existsSync(f) || !path.extname(f)) f = existsSync(path.join(f, 'index.html')) ? path.join(f, 'index.html') : f;
  if (!f.startsWith(DIST) || !existsSync(f)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
  const theme = THEMES[url.searchParams.get('theme')];
  res.end(theme ? readFileSync(f, 'utf8').replace('</head>', () => `<style>@layer reef.theme { ${theme} }</style></head>`) : readFileSync(f));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;

const pw = await import(process.env.PLAYWRIGHT || 'playwright');
const browser = await (pw.chromium ?? pw.default?.chromium).launch();
const failures = [];
let checks = 0;
const check = (ok, msg) => { checks += 1; if (!ok) { failures.push(msg); console.log(`  ✗ ${msg}`); } };
const near = (a, b, d = 1) => Math.abs(a - b) <= d;

// Every box in the hero's own coordinates. `seen` is the part of a front layer's box that its picture
// covers (contain, at the bottom), after the layer's transform.
const facts = (pg) => pg.evaluate(() => {
  const h = document.querySelector('.st-hero-layered').getBoundingClientRect();
  const box = (e) => { const r = e.getBoundingClientRect(); return { l: r.left - h.left, t: r.top - h.top, r: r.right - h.left, b: r.bottom - h.top, w: r.width, h: r.height }; };
  const layers = [...document.querySelectorAll('.st-hero-layer')].map((e) => {
    const b = box(e), k = Math.min(b.w / e.naturalWidth, b.h / e.naturalHeight), w = e.naturalWidth * k, mid = (b.l + b.r) / 2;
    return { ...b, seen: { l: mid - w / 2, r: mid + w / 2, t: b.b - e.naturalHeight * k, b: b.b }, scale: new DOMMatrix(getComputedStyle(e).transform).a };
  });
  return { w: h.width, h: h.height, back: layers[0], fronts: layers.slice(1), overlay: box(document.querySelector('.st-hero-overlay')),
    text: [...document.querySelector('.st-hero-overlay').children].map(box),
    header: document.querySelector('.rf-header').getBoundingClientRect().bottom - h.top, sideways: document.documentElement.scrollWidth - innerWidth, screen: innerHeight };
});
const overText = (f) => f.fronts.some((p) => f.text.some((t) => p.seen.l < t.r && p.seen.r > t.l && p.seen.t < t.b - 0.5 && p.seen.b > t.t + 0.5));
const open = async (url, width, height, reducedMotion = 'no-preference') => {
  const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion });
  const pg = await ctx.newPage();
  pg.on('pageerror', (e) => failures.push(`${url} @ ${width}: page error ${e.message}`));
  await pg.goto(origin + url, { waitUntil: 'load' });
  await pg.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  return { ctx, pg };
};
const r1 = (o) => JSON.stringify(o, (k, v) => (typeof v === 'number' ? Math.round(v * 10) / 10 : v));

for (const [width, height] of [[360, 800], [390, 800], [360, 560], [320, 568], [360, 640], [390, 664], [390, 844], [320, 480], [768, 1024], [769, 1024], [1280, 900], [800, 360], [667, 375], [640, 360], [568, 320], [390, 479]]) {
  const phone = width <= 768 && height >= 480;
  // what the front's row keeps of the hero, with the 72px under the floating header
  const least = phone ? Math.min(192, Math.max(128, height * 0.24)) : 0;
  for (const slug of Object.keys(PAGES).filter((s) => s !== 'other')) for (const motion of slug === 'plain' || slug === 'pair' ? ['no-preference', 'reduce'] : ['no-preference']) {
    const { ctx, pg } = await open(`/${slug}/`, width, height, motion);
    const where = `/${slug}/ @ ${width}x${height}${motion === 'reduce' ? ', reduced motion' : ''}`;
    // a second button, in its own row
    if (slug === 'two') await pg.evaluate(() => { const a = document.querySelector('.st-hero-cta'); a.after(a.cloneNode(true)); });
    const f = await facts(pg), single = slug.startsWith('single'), live = slug.startsWith('live');
    check(f.sideways <= 0, `${where}: the page scrolls sideways by ${f.sideways}`);
    check(f.back.l <= 0 && f.back.t <= 0 && f.back.r >= f.w && f.back.b >= f.h, `${where}: the back picture leaves a gap: ${r1(f.back)} in ${f.w}x${f.h}`);
    check(near(f.h, Math.max(f.screen, f.overlay.h + (single || live || slug === 'center' ? 0 : least))), `${where}: the hero is ${f.h} high, its text ${f.overlay.h}`);
    if ((slug === 'plain' || slug === 'two') && phone && height > 560) check(near(f.h, height), `${where}: the hero is ${f.h} high`);
    check(f.fronts.every((p) => near(p.l, f.fronts[0].l) && near(p.t, f.fronts[0].t) && near(p.w, f.fronts[0].w) && near(p.h, f.fronts[0].h)), `${where}: two front layers have two boxes: ${r1(f.fronts)}`);
    if (live) check(near(slug === 'live-top' ? f.overlay.t : f.h - f.overlay.b, 0), `${where}: the text is at ${r1(f.overlay)} of ${f.h}`);
    if (phone && slug !== 'center' && !single && !live) {
      check(!overText(f), `${where}: the picture ${r1(f.fronts[0].seen)} lies behind the text ${r1(f.text)}`);
      check(f.fronts[0].seen.t > f.header - 2, `${where}: the header ends at ${f.header}, over the picture ${r1(f.fronts[0].seen)}`);
      check(f.fronts[0].seen.b - f.fronts[0].seen.t > 50, `${where}: the picture is ${r1(f.fronts[0].seen)}`);
      check(f.fronts[0].b <= f.h + f.fronts[0].h * 0.05, `${where}: the picture ends at ${f.fronts[0].b} of ${f.h}`);
    } else {
      for (const p of f.fronts) check(near(p.w, f.w * p.scale) && near(p.h, f.h * p.scale) && near((p.t + p.b) / 2, f.h / 2) && near((p.l + p.r) / 2, f.w / 2), `${where}: the front layer ${r1(p)} does not fill the hero ${f.w}x${f.h}`);
    }
    if (SHOTS) await pg.screenshot({ path: path.join(SHOTS, `${slug}-${width}x${height}${motion === 'reduce' ? '-reduced' : ''}.png`) });
    if (phone && motion !== 'reduce' && (slug === 'pair' || slug === 'logo')) {
      // the pointer at the lower edge moves the front layers down as far as it can
      await pg.mouse.move(width / 2, height / 2); await pg.mouse.move(width / 2, height - 2);
      await pg.waitForTimeout(1500);
      const m = await facts(pg);
      check(m.fronts[0].b > f.fronts[0].b + 20, `${where}: the pointer did not move the picture`);
      check(!overText(m), `${where}, moved by the pointer: the picture ${r1(m.fronts[0].seen)} lies behind the text ${r1(m.text)}`);
    }
    await ctx.close();
  }
  for (const slug of ['single', 'single-long', 'live']) for (const theme of ['mid', 'fade']) {
    const { ctx, pg } = await open(`/${slug}/?theme=${theme}`, width, height);
    const f = await facts(pg), where = `/${slug}/ with theme ${theme} @ ${width}x${height}`;
    const stage = await pg.evaluate(() => { const e = document.querySelector('.st-hero-stage'); return { h: e.getBoundingClientRect().height, opacity: getComputedStyle(e).opacity }; });
    if (theme === 'mid') check(near((f.overlay.t + f.overlay.b) / 2, f.h / 2), `${where}: the text is at ${r1(f.overlay)} of ${f.h}`);
    else check(near(stage.h, f.h) && stage.opacity === '0.4', `${where}: the stage that the theme fades is ${r1(stage)}, the hero ${f.h}`);
    if (SHOTS) await pg.screenshot({ path: path.join(SHOTS, `theme-${theme}-${slug}-${width}x${height}.png`) });
    await ctx.close();
  }
  for (const theme of Object.keys(THEMES).filter((t) => t !== 'mid' && t !== 'fade')) {
    const { ctx, pg } = await open(`/plain/?theme=${theme}`, width, height);
    const f = await facts(pg), where = `/plain/ with theme ${theme} @ ${width}x${height}`;
    if (theme === 'full' || theme === 'low') {
      const { ctx: c2, pg: top } = await open(`/top/?theme=${theme}`, width, height);
      for (const [g, page] of [[f, where], [await facts(top), where.replace('plain', 'top')]]) {
        check(near(g.h, (theme === 'full' ? Math.max(g.screen, g.overlay.h) : g.overlay.h) + least), `${page}: the hero is ${g.h} high, its text ${g.overlay.h}`);
        check(g.fronts[0].seen.b - g.fronts[0].seen.t > 50 && (!phone || !overText(g)), `${page}: the picture is ${r1(g.fronts[0].seen)}, the text ${r1(g.text)}`);
      }
      await c2.close();
    } else
    if (theme === 'layer') check(near(f.fronts[0].b, phone ? f.overlay.t : f.h) && near(f.fronts[0].h, height / 2), `${where}: the front layer is ${r1(f.fronts[0])} in ${f.h}`);
    else if (theme === 'whole') check(near(f.fronts[0].h, f.h * f.fronts[0].scale), `${where}: front layer ${r1(f.fronts[0])}, hero ${f.h}`);
    else check(near(f.overlay.t, 120) && near(f.h, height) && near(f.fronts[0].h, (f.h - (phone ? 72 : 0)) * f.fronts[0].scale), `${where}: text ${r1(f.overlay)}, front layer ${r1(f.fronts[0])}, hero ${f.h}`);
    if (SHOTS) await pg.screenshot({ path: path.join(SHOTS, `theme-${theme}-${width}x${height}.png`) });
    await ctx.close();
  }
}
await browser.close();
server.close();
rmSync(FIX, { recursive: true, force: true });
if (failures.length) { console.error(`layered-hero smoke: ${failures.length} of ${checks} checks failed\n  ${failures.join('\n  ')}`); process.exit(1); }
console.log(`layered-hero smoke: ok (${checks} checks)`);
