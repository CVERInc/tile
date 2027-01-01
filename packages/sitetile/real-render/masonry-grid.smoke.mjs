#!/usr/bin/env node
// `grid pack=masonry`: one gap in both directions and whole pictures — measured in a real browser.
//
//   PLAYWRIGHT=/path/to/node_modules/playwright/index.js \
//     node packages/sitetile/real-render/masonry-grid.smoke.mjs --tile <checkout>
//
//   · the space between columns and between the cards of a column is the gap the same grid has
//     without its script, a theme's own gap included (`--gd-gap`, or `gap` on the cards' container);
//   · the columns are equally wide and fill the row exactly, at widths where the gap is a fraction
//     of a pixel too, and the page does not scroll sideways;
//   · a `cards=image` picture has its own shape; until it has loaded, a 4:3 box holds its place;
//   · a theme's own frame or picture shape wins; other grids keep their 4:3 frame.
// Every check is run and every failure is listed.
import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync, symlinkSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const ti = argv.indexOf('--tile');
const TILE = path.resolve(ti >= 0 ? argv[ti + 1] : path.join(path.dirname(fileURLToPath(import.meta.url)), '../../..'));
const ASTRO = path.join(TILE, 'packages/sitetile/astro');
const FIX = path.join(TILE, 'packages/sitetile/.smoke-masonry-grid');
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
const SIZES = [[600, 900], [1200, 500], [600, 600], [900, 600], [500, 1000], [700, 800], [1600, 400]];
SIZES.forEach(([w, h], i) => writeFileSync(path.join(FIX, `public/img/p${i}.svg`),
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#7a9"/></svg>`));
const pictures = SIZES.map((_, i) => `### Picture ${i + 1}\n![Picture ${i + 1}](/img/p${i}.svg)\n${'Caption. '.repeat(i + 1)}`).join('\n\n');
const words = SIZES.map((_, i) => `### Card ${i + 1}\n${'Some words. '.repeat(i * 9 + 3)}`).join('\n\n');
writeFileSync(path.join(FIX, 'content/_site.md'), '---\nsitetile-page: _site\ntitle: Masonry site\nlang: en-US\n---\n');
writeFileSync(path.join(FIX, 'content/home.md'), `---\nsitetile-page: home\ntitle: Masonry\nlang: en-US\n---

## Packed pictures
%% sitetile: grid pack=masonry cards=image %%
${pictures}

## Packed words
%% sitetile: grid pack=masonry %%
${words}

## Plain pictures
%% sitetile: grid cards=image %%
${pictures}

## Gallery
%% sitetile: gallery %%
${pictures}
`);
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
const browser = await (pw.chromium ?? pw.default?.chromium).launch();
const failures = [];
let checks = 0;
const check = (ok, msg) => { checks += 1; if (!ok) { failures.push(msg); console.log(`  ✗ ${msg}`); } };
const near = (a, b, tol = 0.1) => Math.abs(a - b) <= tol;

// Everything measured, per block. `own`: the marker the layout puts on <body> for a theme that does
// all its own painting. `hold`: the pictures never arrive.
async function facts(width, { css = '', own = false, js = true, hold = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, javaScriptEnabled: js });
  const pg = await ctx.newPage();
  if (hold) await pg.route('**/img/*.svg', () => {});
  await pg.route(origin + '/', async (route) => {
    const res = await route.fetch();
    let body = (await res.text()).replaceAll(' loading="lazy"', '');
    if (css) body = body.replace('</head>', `<style>@layer reef.theme { ${css} }</style></head>`);
    if (own) body = body.replace('<body', '<body data-theme-custom=""');
    await route.fulfill({ response: res, body });
  });
  await pg.goto(origin + '/', { waitUntil: hold ? 'domcontentloaded' : 'load' });
  const out = await pg.evaluate(() => {
    const box = (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, r: r.right, b: r.bottom }; };
    const block = (section) => {
      const cells = section.querySelector('.st-cells, .st-gal-cells');
      const cs = getComputedStyle(cells);
      const cards = [...cells.querySelectorAll('.st-cell, .st-gal-cell')].map(box);
      const columns = [...new Set(cards.map((c) => c.x))].sort((a, b) => a - b).map((x) => cards.filter((c) => c.x === x).sort((a, b) => a.y - b.y));
      return { cells: box(cells), gap: [parseFloat(cs.columnGap), parseFloat(cs.rowGap)], columns,
        figures: [...cells.querySelectorAll('.st-gal-fig')].map((f) => { const img = f.querySelector('img'); return { fig: box(f), img: box(img), natural: img.naturalWidth / img.naturalHeight }; }) };
    };
    const [pictures, words, plain] = [...document.querySelectorAll('section.st-grid')].map(block);
    return { overflow: document.documentElement.scrollWidth - innerWidth, pictures, words, plain, gallery: block(document.querySelector('section.st-gallery')) };
  });
  await ctx.close();
  return out;
}
const columnsAt = (width) => (width >= 1400 ? 3 : width >= 992 ? 2 : 1);
function packed(at, b, width, [colGap, rowGap]) {
  check(b.columns.length === columnsAt(width), `${at}: ${b.columns.length} columns`);
  b.columns.forEach((col, i) => {
    check(near(col[0].w, b.columns[0][0].w), `${at}: column ${i + 1} is ${col[0].w} wide, the first ${b.columns[0][0].w}`);
    if (i) check(near(col[0].x - b.columns[i - 1][0].r, colGap), `${at}: ${col[0].x - b.columns[i - 1][0].r}px between columns ${i} and ${i + 1}, not ${colGap}`);
    col.slice(1).forEach((c, k) => check(near(c.y - col[k].b, rowGap), `${at}: ${c.y - col[k].b}px under card ${k + 1} of column ${i + 1}, not ${rowGap}`));
  });
  check(near(b.columns[0][0].x, b.cells.x) && near(b.columns.at(-1)[0].r, b.cells.r), `${at}: the columns run from ${b.columns[0][0].x} to ${b.columns.at(-1)[0].r}, the row from ${b.cells.x} to ${b.cells.r}`);
}
const ratio = (b) => b.w / b.h;
// `frame`: the picture stands in a frame of that ratio, which grows for a taller picture (an
// `aspect-ratio` box does). Without one, the picture has its own shape.
const shapes = (at, b, frame = Infinity) => b.figures.forEach((f, i) => {
  const w = Math.min(f.natural, frame);
  check(near(ratio(f.img), w, 0.02) && near(ratio(f.fig), w, 0.02), `${at}: picture ${i + 1} is drawn ${ratio(f.img).toFixed(2)}:1 in a ${ratio(f.fig).toFixed(2)}:1 frame, not ${w.toFixed(2)}:1`);
});

try {
  for (const width of [1440, 1280, 1399, 1400, 1101, 993, 390, 360]) {
    const f = await facts(width);
    check(f.overflow <= 0, `@${width}: the page scrolls sideways by ${f.overflow}px`);
    // the plain grid's gap is the normal gap
    packed(`pictures @${width}`, f.pictures, width, f.plain.gap);
    packed(`words @${width}`, f.words, width, f.plain.gap);
    shapes(`pictures @${width}`, f.pictures);
    shapes(`plain grid @${width}`, f.plain, 4 / 3);
    shapes(`gallery @${width}`, f.gallery, 4 / 3);
  }
  for (const [css, gap] of [[':root { --gd-gap: 41px; }', [41, 41]], ['.st-cells { gap: 11px 23.5px; }', [23.5, 11]]]) for (const width of [1440, 1280, 390]) {
    const f = await facts(width, { css });
    packed(`a theme with ${css} @${width}`, f.pictures, width, gap);
    check(f.overflow <= 0, `a theme with ${css} @${width}: the page scrolls sideways by ${f.overflow}px`);
  }
  {
    const f = await facts(1280, { js: false });
    shapes('no script', f.pictures);
    check(near(f.pictures.columns[1][0].x - f.pictures.columns[0][0].r, f.plain.gap[0]), 'no script: the columns are not one gap apart');
  }
  for (const width of [1280, 390]) {
    const f = await facts(width, { hold: true });
    f.pictures.figures.forEach((p, i) => check(near(ratio(p.fig), 4 / 3, 0.02), `loading @${width}: picture ${i + 1} holds a place of ${ratio(p.fig).toFixed(2)}:1`));
    f.plain.figures.forEach((p, i) => check(near(ratio(p.fig), 4 / 3, 0.02), `loading @${width}, plain grid: picture ${i + 1} holds a place of ${ratio(p.fig).toFixed(2)}:1`));
  }
  shapes('a theme with its own frame', (await facts(1280, { css: '.st-gal-fig { aspect-ratio: 1; }' })).pictures, 1);
  (await facts(1280, { css: '.st-gal-fig img { aspect-ratio: 2 / 1; object-fit: contain; }' })).pictures.figures
    .forEach((f, i) => check(near(ratio(f.img), 2, 0.02), `a theme with its own picture shape: picture ${i + 1} is drawn ${ratio(f.img).toFixed(2)}:1`));
  {
    const f = await facts(1280, { own: true });
    packed('a theme that paints for itself', f.pictures, 1280, f.plain.gap);
    shapes('a theme that paints for itself', f.pictures);
    shapes('a theme that paints for itself, with its own frame', (await facts(1280, { own: true, css: '.st-gal-fig { aspect-ratio: 1; }' })).pictures, 1);
  }
} finally {
  await browser.close(); server.close(); rmSync(FIX, { recursive: true, force: true });
}
if (failures.length) { console.error(`masonry-grid smoke: ${failures.length} of ${checks} checks failed`); process.exit(1); }
console.log(`masonry-grid smoke: ok (${checks} checks)`);
