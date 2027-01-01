#!/usr/bin/env node
// grid, gallery and people `cols=N` — how many columns the block actually lays out, measured in a real
// browser.
//
//   PLAYWRIGHT=/path/to/node_modules/playwright/index.js \
//     node packages/sitetile/real-render/grid-cols.smoke.mjs --tile <checkout> [--engine chromium|webkit]
//
// 🩸 `cols=` reached the page only as `data-cols`, and the stylesheet answered it for exactly one
// value: `data-cols="2"` widened the minimum track to 22rem. Every grid was otherwise
// `repeat(auto-fit, minmax(16rem, 1fr))`, so the column count came from the viewport and never from
// the author. Measured at 1280 wide: `cols=3` with six cells laid out 4 + 2, `cols=2` laid out 3 + 1
// — one column more than asked, both. The README promises `cols=N`, collapsing on small screens.
//
// The assertion is the visible outcome: the number of distinct card left edges in the first row,
// against `min(N, what fits)`, where "what fits" is the same auto-fit count the stylesheet's track
// minimum gives (16rem; 22rem for cols=2). A grid with no `cols=` is the control: it keeps the
// auto-fit count it always had.
// `gallery` answered `cols=` the same way (only `data-cols="2"`, the same 22rem minimum), and its cells
// are the same `.st-gal-cell` cards grid's `cards=image` lays out, so it is measured by the same rule
// at the same widths. A cell container that is not the block's own child (an embed's markup inside a
// block with `data-cols="1"`) is not that block's, and keeps the auto-fit count.
// `people` lays out tracks of a set width (13rem; 20rem for cols=2, 16rem for cols=3), so at 1440 wide
// `cols=3` laid out four people in a row. It is measured by the same rule with its own track widths, flat
// and grouped (each group is a row of its own).
// 🩸 The first cap for people raised the track to just over 1/(N+1) of the row, as grid's does. Grid's
// tracks are `1fr` and already filled the row; people's are a set width, so that cap WAS a wider card:
// 320 → 396px for cols=2, 256 → 297px for cols=3, 208 → 238px for cols=4 at 1280, also for a block
// with fewer than N people. `cols=` now changes only how many people share a row. PEOPLE_WAS holds
// what the stylesheet before any cap rendered (first-row count of a long roster, card width, card left
// edge) per `cols` and viewport; each block of N−1, N, N+1 and 13 people is held to it.
// 🩸 The second cap was a `max-width` on the cells box. A theme that sets only its own columns kept them,
// but its `1fr` tracks then filled a narrower box: a narrower card, on a site that never asked for a cap.
// The cap now lives in `grid-template-columns` alone (a container query on the section), so a theme's
// columns replace all of it. THEMES below are pages with a theme stylesheet of their own, each held to
// THEME_WAS: the same page on the stylesheet before any cap.
// An untitled collection item's badge is measured here too: it sits where a titled item's badge does
// (ITEM_BADGE_WAS: a titled item's badge, from its card's right and top edges, before the change).
//
// Engines: with no --engine it runs in chromium AND webkit, and names any engine this Playwright
// cannot launch (one Playwright install often carries only one of them). A run where NO engine
// launched fails. Lives beside the real-render matrix (same needs: a built site, Playwright,
// installed renderer deps) and runs from the same gated block in scripts/test.sh.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync, symlinkSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
const TILE = path.resolve(opt('--tile') || path.join(path.dirname(fileURLToPath(import.meta.url)), '../../..'));
const ENGINES = opt('--engine') ? [opt('--engine')] : ['chromium', 'webkit'];
const ASTRO = path.join(TILE, 'packages/sitetile/astro');
const FIX = path.join(TILE, 'packages/sitetile/.smoke-grid-cols');
const DIST = path.join(FIX, 'dist');

const cells = (n) => Array.from({ length: n }, (_, i) => `### Cell ${i + 1}\nBody ${i + 1}.`).join('\n\n');
// id → [cols, cell count, extra params, block]. `cols` null = no `cols=` at all (the control).
const GRIDS = {
  'g-none': [null, 8, ''],
  'g-1': [1, 3, ''],
  'g-2': [2, 4, ''],
  'g-3': [3, 6, 'eyebrow="OUR SERVICES"'],
  'g-3-image': [3, 6, 'cards=image'],
  'g-4': [4, 8, ''],
  'g-6': [6, 12, ''],
  // a site that widens the card gap on `.st-cells` itself, leaving --gd-gap alone: cols=3 must
  // still lay out 3 (a share computed from --gd-gap would leave room for only 2 here)
  'g-3-gap': [3, 6, ''],
  // gallery: the same N values, the same widths
  'ga-none': [null, 8, '', 'gallery'],
  'ga-1': [1, 3, '', 'gallery'],
  'ga-2': [2, 4, '', 'gallery'],
  'ga-3': [3, 6, '', 'gallery'],
  'ga-4': [4, 8, '', 'gallery'],
  'ga-6': [6, 12, '', 'gallery'],
  // a gallery a theme widens to the grid's 80rem (the default --gd-maxw, 72ch, fits two 16rem
  // columns at most, so the default page above only ever shows cols=1 changing)
  'gw-none': [null, 8, '', 'gallery'],
  'gw-1': [1, 3, '', 'gallery'],
  'gw-2': [2, 4, '', 'gallery'],
  'gw-3': [3, 6, '', 'gallery'],
  'gw-4': [4, 8, '', 'gallery'],
  'gw-6': [6, 12, '', 'gallery'],
  // people: a flat roster, and a grouped one (`####` people under a `###` group)
  'p-none': [null, 8, '', 'people'],
  'p-1': [1, 3, '', 'people'],
  'p-2': [2, 5, '', 'people'],
  'p-3': [3, 7, '', 'people'],
  'p-4': [4, 9, '', 'people'],
  'p-5': [5, 9, '', 'people'],
  'p-6': [6, 12, '', 'people'],
  'pg-3': [3, 7, '', 'people', false, 'grouped'],
  // the gap widened on `.st-people-cells` itself: still three
  'p-3-gap': [3, 7, '', 'people'],
  // NESTED: a cell container that is not the block's own child (an embed's markup inside a block
  // with `data-cols="1"`). `cols=` is the block's, so this one keeps the plain auto-fit count.
  'n-g': [1, 4, '', 'grid', 'nested'],
  'n-ga': [1, 4, '', 'gallery', 'nested'],
};
// people `cols=N` with N−1, N, N+1 and 13 people → `pc-<N>-<people>`
const PEOPLE_COUNTS = [2, 3, 4].flatMap((n) => [n - 1, n, n + 1, 13].map((k) => [`pc-${n}-${k}`, n, k]));
// Measured once in chromium on the stylesheet before `cols=` capped anything, with this file's page:
// viewport → [first-row count of 13 people, card width, first card's left edge], per `cols`.
const PEOPLE_LEFT = { 1440: 128, 1280: 48, 1024: 40.953125, 768: 30.71875, 390: 16 };
const was = (wide, fit) => Object.fromEntries([1440, 1280, 1024, 768, 390].map((w, i) => [w, [fit[i], wide, PEOPLE_LEFT[w]]]));
const PEOPLE_WAS = { 2: was(320, [3, 3, 2, 2, 1]), 3: was(256, [4, 4, 3, 2, 1]), 4: was(208, [5, 5, 4, 3, 1]) };
// Only cols=2 and cols=3 differ from the 13rem tracks measured for cols=4.
const peopleBaseline = (n, width) => PEOPLE_WAS[n === 2 || n === 3 ? n : 4][width];
const ROSTERS = [...PEOPLE_COUNTS, ...['p-none', 'p-1'].map((id) => [id, ...GRIDS[id].slice(0, 2)])];
// viewport → a titled item's badge: [card right − badge right, badge top − card top]
const ITEM_BADGE_WAS = Object.fromEntries([1440, 1280, 1024, 768, 390].map((w) => [w, [25, 25]]));
// Pages with a theme stylesheet (in the theme's own layer, at a theme's plain specificity).
// slug → [the theme's CSS, the people counts per `cols`, how it is held to THEME_WAS]:
//   'same'   the theme sets its own columns: first-row count, card width, the row's left and right edges
//            and the page height are what they were
//   'centre' the theme only centres the default tracks: the card is as wide. Where no more than N tracks
//            fitted, count and edges are what they were. Where more fitted the cap acts, as it does in
//            the default theme: N in the row, centred on the line a full row was centred on
//   'capped' the theme makes an ancestor and the group a query container of their own: the default cap
//            still holds (PEOPLE_WAS)
const THEMES = {
  fr2: ['.st-people-cells { grid-template-columns: repeat(2, minmax(0, 1fr)); }', (n) => (n === 2 ? [3, 13] : []), 'same'],
  fr3: ['.st-people-cells { grid-template-columns: repeat(3, minmax(0, 1fr)); }', (n) => (n === 3 ? [4, 13] : []), 'same'],
  fr4: ['.st-people-cells { grid-template-columns: repeat(4, minmax(0, 1fr)); }', (n) => (n === 4 ? [5, 13] : []), 'same'],
  fit: ['.st-people-cells { grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); }', (n) => [n + 1, 13], 'same'],
  mid: ['.st-people-cells { justify-content: center; }', (n) => [n, n + 1, 13], 'centre'],
  box: ['.rf-main, .st-people-group { container-type: inline-size; }', (n) => (n === 3 ? [13, 'g7'] : []), 'capped'],
};
const themeBlocks = (slug) => [2, 3, 4].flatMap((n) => THEMES[slug][1](n).map((k) => [`${slug}-${n}-${k}`, n, k]));
// the first person of each block has a portrait, so the square frame is measured too
const portrait = (md) => md.replace('Body 1.', '![Portrait](/portrait.svg)\n\nBody 1.');
const themePage = (slug) => themeBlocks(slug).map(([id, n, k]) => `## ${id}\n%% sitetile: people cols=${n} %%\n`
  + portrait(k === 'g7' ? '### Group\n' + cells(7).replaceAll('### ', '#### ') : cells(k)) + '\n').join('\n')
  + `\n##\n%% sitetile: embed %%\n<style>@layer reef.theme { ${THEMES[slug][0]} }</style>\n`;
// Measured once in chromium on the stylesheet before `cols=` capped anything, with this file's pages:
// slug → viewport → { block → [first-row count, card width, row left edge, row right edge], h: page height }.
// The run prints what it measured in this shape ("measured themes").
// The page heights of fr2, fr3, fr4 and fit were measured again when the text of the cards became larger.
const THEME_WAS = {
  fr2: {
    1440: {h: 2632, 'fr2-2-3': [2,576,128,1312], 'fr2-2-13': [2,576,128,1312]},
    1280: {h: 2632, 'fr2-2-3': [2,576,48,1232], 'fr2-2-13': [2,576,48,1232]},
    1024: {h: 2351, 'fr2-2-3': [2,458.25,40.953125,983.046875], 'fr2-2-13': [2,458.25,40.953125,983.046875]},
    768: {h: 2067, 'fr2-2-3': [2,343.6875,30.71875,737.28125], 'fr2-2-13': [2,343.6875,30.71875,737.28125]},
    390: {h: 1683, 'fr2-2-3': [2,171,16,374], 'fr2-2-13': [2,171,16,374]},
  },
  fr3: {
    1440: {h: 2056, 'fr3-3-4': [3,373.328125,128,1312], 'fr3-3-13': [3,373.328125,128,1312]},
    1280: {h: 2056, 'fr3-3-4': [3,373.328125,48,1232], 'fr3-3-13': [3,373.328125,48,1232]},
    1024: {h: 1870, 'fr3-3-4': [3,296.96875,40.953125,983.046875], 'fr3-3-13': [3,296.96875,40.953125,983.046875]},
    768: {h: 1679, 'fr3-3-4': [3,222.71875,30.71875,737.28125], 'fr3-3-13': [3,222.71875,30.71875,737.28125]},
    390: {h: 1419, 'fr3-3-4': [3,108.65625,16,373.984375], 'fr3-3-13': [3,108.65625,16,373.984375]},
  },
  fr4: {
    1440: {h: 1767, 'fr4-4-5': [4,272,128,1312], 'fr4-4-13': [4,272,128,1312]},
    1280: {h: 1767, 'fr4-4-5': [4,272,48,1232], 'fr4-4-13': [4,272,48,1232]},
    1024: {h: 1629, 'fr4-4-5': [4,216.328125,40.953125,983.046875], 'fr4-4-13': [4,216.328125,40.953125,983.046875]},
    768: {h: 1486, 'fr4-4-5': [4,162.25,30.71875,737.28125], 'fr4-4-13': [4,162.25,30.71875,737.28125]},
    390: {h: 1287, 'fr4-4-5': [4,77.5,16,374], 'fr4-4-13': [4,77.5,16,374]},
  },
  fit: {
    1440: {h: 4293, 'fit-2-3': [3,373.328125,128,1312], 'fit-2-13': [4,272,128,1312], 'fit-3-4': [4,272,128,1312], 'fit-3-13': [4,272,128,1312], 'fit-4-5': [4,272,128,1312], 'fit-4-13': [4,272,128,1312]},
    1280: {h: 4293, 'fit-2-3': [3,373.328125,48,1232], 'fit-2-13': [4,272,48,1232], 'fit-3-4': [4,272,48,1232], 'fit-3-13': [4,272,48,1232], 'fit-4-5': [4,272,48,1232], 'fit-4-13': [4,272,48,1232]},
    1024: {h: 4590, 'fit-2-3': [3,296.96875,40.953125,983.046875], 'fit-2-13': [3,296.96875,40.953125,983.046875], 'fit-3-4': [3,296.96875,40.953125,983.046875], 'fit-3-13': [3,296.96875,40.953125,983.046875], 'fit-4-5': [3,296.96875,40.953125,983.046875], 'fit-4-13': [3,296.96875,40.953125,983.046875]},
    768: {h: 5338, 'fit-2-3': [2,343.6875,30.71875,737.28125], 'fit-2-13': [2,343.6875,30.71875,737.28125], 'fit-3-4': [2,343.6875,30.71875,737.28125], 'fit-3-13': [2,343.6875,30.71875,737.28125], 'fit-4-5': [2,343.6875,30.71875,737.28125], 'fit-4-13': [2,343.6875,30.71875,737.28125]},
    390: {h: 6916, 'fit-2-3': [1,358,16,374], 'fit-2-13': [1,358,16,374], 'fit-3-4': [1,358,16,374], 'fit-3-13': [1,358,16,374], 'fit-4-5': [1,358,16,374], 'fit-4-13': [1,358,16,374]},
  },
  mid: {
    1440: {h: 5402, 'mid-2-2': [2,320,208,880], 'mid-2-3': [3,320,208,1232], 'mid-2-13': [3,320,208,1232], 'mid-3-3': [3,256,160,992], 'mid-3-4': [4,256,160,1280], 'mid-3-13': [4,256,160,1280], 'mid-4-4': [4,208,136,1064], 'mid-4-5': [5,208,136,1304], 'mid-4-13': [5,208,136,1304]},
    1280: {h: 5402, 'mid-2-2': [2,320,128,800], 'mid-2-3': [3,320,128,1152], 'mid-2-13': [3,320,128,1152], 'mid-3-3': [3,256,80,912], 'mid-3-4': [4,256,80,1200], 'mid-3-13': [4,256,80,1200], 'mid-4-4': [4,208,56,984], 'mid-4-5': [5,208,56,1224], 'mid-4-13': [5,208,56,1224]},
    1024: {h: 5877, 'mid-2-2': [2,320,179.203125,844.796875], 'mid-2-3': [2,320,179.203125,844.796875], 'mid-2-13': [2,320,179.203125,844.796875], 'mid-3-3': [3,256,102.40625,921.59375], 'mid-3-4': [3,256,102.40625,921.59375], 'mid-3-13': [3,256,102.40625,921.59375], 'mid-4-4': [4,208,57.609375,966.390625], 'mid-4-5': [4,208,57.609375,966.390625], 'mid-4-13': [4,208,57.609375,966.390625]},
    768: {h: 6091, 'mid-2-2': [2,320,54.40625,713.59375], 'mid-2-3': [2,320,54.40625,713.59375], 'mid-2-13': [2,320,54.40625,713.59375], 'mid-3-3': [2,256,118.40625,649.59375], 'mid-3-4': [2,256,118.40625,649.59375], 'mid-3-13': [2,256,118.40625,649.59375], 'mid-4-4': [3,208,52.8125,715.1875], 'mid-4-5': [3,208,52.8125,715.1875], 'mid-4-13': [3,208,52.8125,715.1875]},
    390: {h: 7989, 'mid-2-2': [1,320,35,355], 'mid-2-3': [1,320,35,355], 'mid-2-13': [1,320,35,355], 'mid-3-3': [1,256,67,323], 'mid-3-4': [1,256,67,323], 'mid-3-13': [1,256,67,323], 'mid-4-4': [1,208,91,299], 'mid-4-5': [1,208,91,299], 'mid-4-13': [1,208,91,299]},
  },
};
const near = (a, b) => Math.abs(a - b) <= 0.5;
const nestedHtml = (id, block) => {
  const [cols, n] = GRIDS[id];
  const box = block === 'grid' ? 'st-cells' : 'st-gal-cells', cell = block === 'grid' ? 'st-cell' : 'st-gal-cell';
  return `<section class="st-${block}" data-cols="${cols}"><h2>${id}</h2><div class="st-nest"><div class="${box}">`
    + Array.from({ length: n }, (_, i) => `<div class="${cell}"><p>Cell ${i + 1}</p></div>`).join('') + '</div></div></section>';
};
const blockOf = (id) => GRIDS[id][3] || 'grid';
const BOX = { grid: '> .st-cells', gallery: '> .st-gal-cells', people: '.st-people-cells' };
// the block's own track minimum, in rem
const baseTrack = (block, asked) => (block === 'people' ? { 2: 20, 3: 16 }[asked] || 13 : asked === 2 ? 22 : 16);
const page = Object.entries(GRIDS).filter(([, g]) => !g[4]).map(([id, [cols, n, extra, block = 'grid', , grouped]]) =>
  `## ${id}\n%% sitetile: ${block}${cols ? ` cols=${cols}` : ''}${extra ? ' ' + extra : ''} %%\n${grouped ? '### Group\n' + cells(n).replaceAll('### ', '#### ') : cells(n)}\n`).join('\n')
  + PEOPLE_COUNTS.map(([id, n, k]) => `\n## ${id}\n%% sitetile: people cols=${n} %%\n${cells(k)}\n`).join('')
  + '\n## c-badge\n%% sitetile: collection %%\n### Group\n#### Titled →/a "New"\nBody.\n\n#### →/b "New"\nBody.\n\n#### Other →/c "New"\nBody.\n'
  + '\n##\n%% sitetile: embed %%\n<style>section.st-grid[id$="-g-3-gap"] .st-cells { gap: 5rem; } section.st-people[id$="-p-3-gap"] .st-people-cells { gap: 5rem; } section.st-gallery[id*="-gw-"] { max-width: 80rem; }</style>\n'
  + Object.entries(GRIDS).filter(([, g]) => g[4]).map(([id, g]) => nestedHtml(id, g[3])).join('\n') + '\n';

rmSync(FIX, { recursive: true, force: true });
cpSync(ASTRO, FIX, { recursive: true, filter: (s) => !/[\\/](node_modules|\.astro|dist-[^\\/]+|\.smoke-[^\\/]+)(?:[\\/]|$)/.test(s) });
symlinkSync(path.join(ASTRO, 'node_modules'), path.join(FIX, 'node_modules'), 'dir');
rmSync(path.join(FIX, 'content'), { recursive: true, force: true });
rmSync(path.join(FIX, 'blog'), { recursive: true, force: true });
mkdirSync(path.join(FIX, 'content'), { recursive: true });
mkdirSync(path.join(FIX, 'blog'), { recursive: true });
writeFileSync(path.join(FIX, 'content/_site.md'), '---\nsitetile-page: _site\ntitle: Grid cols site\nlang: en-US\n---\n');
writeFileSync(path.join(FIX, 'content/home.md'), `---\nsitetile-page: home\ntitle: Grid cols\nlang: en-US\n---\n\n## Lead\nFirst.\n\n${page}`);
mkdirSync(path.join(FIX, 'public'), { recursive: true });
writeFileSync(path.join(FIX, 'public/portrait.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#888"/></svg>');
for (const slug of Object.keys(THEMES)) writeFileSync(path.join(FIX, `content/${slug}.md`), `---\nsitetile-page: ${slug}\ntitle: ${slug}\nlang: en-US\n---\n\n## Lead\nFirst.\n\n${themePage(slug)}`);
execFileSync('npx', ['astro', 'build', '--outDir', DIST], { cwd: FIX, stdio: 'inherit',
  env: { ...process.env, SITE_ID: 'smoke-site', PLATFORM_ORIGIN: 'https://feelreef.com' } });

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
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
let failed = null;
const rows = [];
const wrong = [];
const unlaunched = [];
let ran = 0;

const seen = { people: {}, badge: {}, themes: {}, narrow: {} };   // the last engine's numbers, printed for whoever re-pins the tables above
async function measurePeopleThresholds(pg, engine) {
  // Measure the section's content box at the default gap and again without a gap.
  // Only the latter would fit N+1 just above the threshold if the cap were missing.
  const thresholds = [[2, 960], [3, 1024], [4, 1040], [5, 1248], [6, 1456]];
  const facts = await pg.evaluate((thresholds) => {
    const results = [];
    for (const [n, threshold] of thresholds) {
      const sec = document.querySelector(`section.st-people[data-cols="${n}"]`);
      const box = sec.querySelector('.st-people-cells');
      Object.assign(sec.style, { maxWidth: 'none', boxSizing: 'content-box' });
      for (const gap of [32, 0]) {
        box.style.columnGap = gap === 0 ? '0px' : '';
        for (const width of [threshold - 1, threshold + 1]) {
          sec.style.width = width + 'px';
          const rect = sec.getBoundingClientRect(), style = getComputedStyle(sec);
          const left = rect.left + parseFloat(style.paddingLeft), right = rect.right - parseFloat(style.paddingRight);
          const cards = [...box.children].map((c) => c.getBoundingClientRect());
          if (cards.length <= n) throw new Error(`cols=${n} needs at least ${n + 1} people to exercise the cap`);
          const row = cards.filter((r) => r.top === cards[0].top);
          results.push({ n, width, gap, actualGap: parseFloat(getComputedStyle(box).columnGap), content: right - left,
            count: row.length, min: Math.min(...cards.map((r) => r.width)), max: Math.max(...cards.map((r) => r.width)),
            overflow: Math.max(0, ...row.map((r) => Math.max(left - r.left, r.right - right))) });
        }
      }
    }
    return results;
  }, thresholds);
  for (const f of facts) {
    const [, wide] = peopleBaseline(f.n, 1440);
    const ok = near(f.content, f.width) && f.actualGap === f.gap && f.count === f.n
      && near(f.min, wide) && near(f.max, wide) && f.overflow === 0;
    const line = `[${engine}] cols=${f.n} content=${f.content}/${f.width}px gap=${f.actualGap}/${f.gap}px first-row=${f.count} card=${f.min}..${f.max}px was=${wide}px overflow=${f.overflow}px`;
    rows.push(`${ok ? '  ' : '✗ '}${line}`);
    if (!ok) wrong.push(line);
  }
}

async function measure(browser, engine) {
  for (const width of [1440, 1280, 1024, 768, 390]) {
    const pg = await (await browser.newContext({ viewport: { width, height: 900 } })).newPage();
    await pg.goto(origin + '/', { waitUntil: 'load' });
    const facts = await pg.evaluate((ids) => ids.map(([id, block, nested, boxSel]) => {
      const sec = [...document.querySelectorAll(`section.st-${block}`)].find((s) => s.querySelector(':scope > h2')?.textContent.trim() === id);
      const box = sec.querySelector((nested ? ':scope > .st-nest ' : ':scope ') + boxSel);
      // what fits is asked of the row the box sits in (for people: the section, or the group)
      const host = block === 'people' ? box.parentElement : box;
      const cs = getComputedStyle(box), hs = getComputedStyle(host);
      const lefts = new Set([...box.children].map((c) => Math.round(c.getBoundingClientRect().left)));
      const top = Math.round(box.children[0].getBoundingClientRect().top);
      const firstRow = [...box.children].filter((c) => Math.round(c.getBoundingClientRect().top) === top).length;
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      return { id, dataCols: sec.getAttribute('data-cols'), content: host.clientWidth - parseFloat(hs.paddingLeft) - parseFloat(hs.paddingRight),
        gap: parseFloat(cs.columnGap) || 0, rem, cols: lefts.size, firstRow, track: parseFloat(cs.gridTemplateColumns) };
    }), Object.keys(GRIDS).map((id) => [id, blockOf(id), !!GRIDS[id][4], BOX[blockOf(id)]]));
    for (const f of facts) {
      const asked = GRIDS[f.id][4] ? null : GRIDS[f.id][0];
      const minTrack = Math.min(f.content, baseTrack(blockOf(f.id), asked) * f.rem);
      const fits = Math.max(1, Math.floor((f.content + f.gap) / (minTrack + f.gap) + 1e-6));
      const want = asked ? Math.min(asked, fits) : fits;
      const ok = f.cols === want && f.firstRow === want && (blockOf(f.id) !== 'people' || near(f.track, baseTrack('people', asked) * f.rem));
      rows.push(`${ok ? '  ' : '✗ '}[${engine}] ${String(width).padStart(4)}  ${f.id.padEnd(9)} data-cols=${JSON.stringify(f.dataCols).padEnd(4)} columns=${f.cols} first-row=${f.firstRow} want=${want} track=${Math.round(f.track)}px`);
      if (!ok) wrong.push(`${engine} ${width}px ${f.id}: ${f.cols} columns (first row ${f.firstRow}, track ${Math.round(f.track)}px), want ${want} (asked ${asked ?? 'none'}, ${fits} fit)`);
    }
    const counts = await pg.evaluate((ids) => ids.map((id) => {
      const sec = [...document.querySelectorAll('section.st-people')].find((s) => s.querySelector(':scope > h2')?.textContent.trim() === id);
      // Omitted cols can render as data-cols="". Also exercise a truly absent attribute.
      const originalContainer = getComputedStyle(sec).containerType;
      if (id === 'p-none') sec.removeAttribute('data-cols');
      const r = [...sec.querySelector('.st-people-cells').children].map((c) => c.getBoundingClientRect());
      return { id, originalContainer, container: getComputedStyle(sec).containerType, firstRow: r.filter((x) => Math.round(x.top) === Math.round(r[0].top)).length, left: r[0].left,
        min: Math.min(...r.map((x) => x.width)), max: Math.max(...r.map((x) => x.width)) };
    }), ROSTERS.map(([id]) => id));
    for (const f of counts) {
      const [, n, k] = ROSTERS.find(([id]) => id === f.id);
      const [fit, wide, left] = peopleBaseline(n, width);
      const want = Math.min(k, fit, n ?? fit);
      const ok = f.firstRow === want && near(f.min, wide) && near(f.max, wide) && near(f.left, left)
        && f.originalContainer === f.container && f.container === (n >= 2 ? 'inline-size' : 'normal');
      const line = `[${engine}] ${String(width).padStart(4)}  ${f.id.padEnd(9)} first-row=${f.firstRow} want=${want} card=${f.min}..${f.max}px was=${wide}px left=${f.left} was=${left} container=${f.originalContainer}/${f.container}`;
      rows.push(`${ok ? '  ' : '✗ '}${line}`);
      if (!ok) wrong.push(line);
      if (k === 13) (seen.people[n] ||= {})[width] = [f.firstRow, f.min, f.left];
    }
    if (width === 1280) {
      // Even one person moves when the centred grid no longer reserves empty tracks.
      const card = await pg.evaluate(() => {
        const box = document.querySelector('.st-people[data-cols="1"] .st-people-cells');
        box.replaceChildren(box.firstElementChild);
        box.style.justifyContent = 'center';
        const { left, right, width } = box.firstElementChild.getBoundingClientRect();
        return { left, right, width };
      });
      const ok = near(card.width, peopleBaseline(1, width)[1]) && near(card.left, 536) && near(card.right, 744);
      const line = `[${engine}] ${width}  centred cols=1 card=${card.width}px row=${card.left}..${card.right} want=536..744`;
      rows.push(`${ok ? '  ' : '✗ '}${line}`);
      if (!ok) wrong.push(line);
    }
    const badge = await pg.evaluate(() => {
      const sec = [...document.querySelectorAll('section.st-collection')].find((s) => s.querySelector('h2')?.textContent.trim() === 'c-badge');
      return [...sec.querySelectorAll('.st-item')].map((c) => {
        const card = c.getBoundingClientRect(), b = c.querySelector('.st-item-badges').getBoundingClientRect();
        return { titled: !!c.querySelector('h2, h3, h4'), right: card.right - b.right, top: b.top - card.top, width: b.width };
      });
    });
    const [wasRight, wasTop] = ITEM_BADGE_WAS[width];
    const [titled, untitled, other] = badge;
    const badgeOk = titled.titled && !untitled.titled && other.titled
      && near(untitled.right, titled.right) && near(untitled.right, other.right) && near(untitled.width, titled.width)
      && near(titled.right, wasRight) && near(titled.top, wasTop) && near(other.right, wasRight) && near(other.top, wasTop);
    rows.push(`${badgeOk ? '  ' : '✗ '}[${engine}] ${String(width).padStart(4)}  c-badge   from card right: titled=${titled.right} untitled=${untitled.right} titled=${other.right} was=${wasRight}; from card top: titled=${titled.top} untitled=${untitled.top} was=${wasTop}`);
    if (!badgeOk) wrong.push(`${engine} ${width}px c-badge: badge from card right, titled ${titled.right} / untitled ${untitled.right} / titled ${other.right} (a titled one was ${wasRight}); titled from card top ${titled.top} (was ${wasTop})`);
    seen.badge[width] = [titled.right, titled.top, untitled.right, untitled.top];
    for (const slug of Object.keys(THEMES)) {
      const r = await pg.goto(`${origin}/${slug}/`, { waitUntil: 'load' });
      assert.equal(r.status(), 200, `/${slug}/ is served`);
      const got = await pg.evaluate((ids) => ({ h: document.documentElement.scrollHeight, blocks: ids.map((id) => {
        const sec = [...document.querySelectorAll('section.st-people')].find((s) => s.querySelector(':scope > h2')?.textContent.trim() === id);
        const r = [...sec.querySelector('.st-people-cells').children].map((c) => c.getBoundingClientRect());
        const row = r.filter((x) => Math.round(x.top) === Math.round(r[0].top));
        const fig = sec.querySelector('.st-person-fig')?.getBoundingClientRect() || { width: NaN, height: NaN };
        return { id, count: row.length, min: Math.min(...r.map((x) => x.width)), max: Math.max(...r.map((x) => x.width)),
          left: Math.min(...row.map((x) => x.left)), right: Math.max(...row.map((x) => x.right)), figW: fig.width, figH: fig.height };
      }) }), themeBlocks(slug).map(([id]) => id));
      const how = THEMES[slug][2], wasPage = THEME_WAS[slug]?.[width] || {};
      const mine = ((seen.themes[slug] ||= {})[width] = { h: got.h });
      for (const f of got.blocks) {
        const [, n] = themeBlocks(slug).find(([id]) => id === f.id);
        mine[f.id] = [f.count, f.min, f.left, f.right];
        const [wasCount, wasCard, wasLeft, wasRight] = how === 'capped'
          ? [Math.min(n, PEOPLE_WAS[n][width][0]), PEOPLE_WAS[n][width][1], PEOPLE_WAS[n][width][2], NaN] : wasPage[f.id] || [];
        const full = wasPage[`${slug}-${n}-13`] || [];   // a long roster: its first row is every track that fitted
        const square = near(f.figW, f.min) && near(f.figH, f.figW);   // the portrait frame is the card's width, and square
        const card = near(f.min, wasCard) && near(f.max, wasCard);
        const ok = square && card && (how === 'same' ? f.count === wasCount && near(f.left, wasLeft) && near(f.right, wasRight) && near(got.h, wasPage.h)
          : how === 'centre' ? (full[0] > n ? f.count === n && near(f.left + f.right, full[2] + full[3]) : f.count === wasCount && near(f.left, wasLeft) && near(f.right, wasRight))
          : f.count === wasCount && near(f.left, wasLeft));
        const line = `first-row=${f.count} card=${f.min}..${f.max}px row=${f.left}..${f.right} frame=${f.figW}x${f.figH} page=${got.h}; was first-row=${wasCount} card=${wasCard}px row=${wasLeft}..${wasRight} page=${wasPage.h}`;
        rows.push(`${ok ? '  ' : '✗ '}[${engine}] ${String(width).padStart(4)}  ${f.id.padEnd(9)} ${line}`);
        if (!ok) wrong.push(`${engine} ${width}px theme page ${f.id}: ${line}`);
      }
    }
    await pg.close();
  }
  // a phone narrower than one cols=2 track: how wide the page scrolls (printed, for whoever compares stylesheets)
  const pg = await (await browser.newContext({ viewport: { width: 320, height: 900 } })).newPage();
  await pg.goto(origin + '/', { waitUntil: 'load' });
  seen.narrow = await pg.evaluate(() => {
    const sec = [...document.querySelectorAll('section.st-people')].find((s) => s.querySelector(':scope > h2')?.textContent.trim() === 'p-2');
    const c = sec.querySelector('.st-person').getBoundingClientRect();
    return { scrollWidth: document.documentElement.scrollWidth, card: [c.left, c.right] };
  });
  // Leave room for the widest threshold plus section padding.
  await pg.setViewportSize({ width: 1600, height: 900 });
  await measurePeopleThresholds(pg, engine);
  await pg.close();
}

try {
  for (const engine of ENGINES) {
    let browser;
    try { browser = await types[engine].launch(); } catch (e) { unlaunched.push(`${engine} (${String(e.message).split('\n')[0]})`); continue; }
    ran++;
    try { await measure(browser, engine); } finally { await browser.close(); }
  }
  console.log(rows.join('\n'));
  console.log('measured people (cols → viewport → [first row of 13, card width, left edge]): ' + JSON.stringify(seen.people));
  console.log('measured themes: ' + JSON.stringify(seen.themes));
  console.log('measured at 320 wide (page scroll width, the first cols=2 card left..right): ' + JSON.stringify(seen.narrow));
  console.log('measured badge (viewport → titled [from card right, from card top], untitled [same]): ' + JSON.stringify(seen.badge));
  for (const u of unlaunched) console.log(`· NOT RUN in ${u}`);
  assert.ok(ran, 'grid-cols smoke: no engine launched');
  assert.deepEqual(wrong, [], 'a grid, gallery or people block laid out a column count other than min(cols, what fits), a people card changed width or place (also under the own columns of a theme), or an item badge moved');
  console.log(`grid-cols smoke: ok (${ENGINES.filter((e) => !unlaunched.some((u) => u.startsWith(e))).join(', ')})`);
} catch (e) { failed = e; } finally {
  server.close(); rmSync(FIX, { recursive: true, force: true });
}
if (failed) { console.error(failed); process.exit(1); }
