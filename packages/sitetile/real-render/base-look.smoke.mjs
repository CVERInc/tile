#!/usr/bin/env node
// Five blocks have a finished look with no theme at all — measured in a real browser.
//
//   PLAYWRIGHT=/path/to/node_modules/playwright/index.js \
//     node packages/sitetile/real-render/base-look.smoke.mjs --tile <checkout>
//
//   · the light/dark button (`color-scheme: toggle`): the size, ring and ink of the other round header
//     buttons, with an icon drawn in it, on a wide screen and in the open phone menu;
//   · numbered steps (`prose ordered`): one number, on the first line of its title, and every title
//     at the same left edge, two-digit numbers included; a screen reader gets a list whose items
//     each have their number once;
//   · hero word rows (`hero marquee=`): inside the hero, above its background and behind its
//     content, in every layout that has them, over a backdrop a theme draws in `::before` too, and
//     faint enough that the lead keeps a 4.5:1 contrast over them, light and dark.
//   · a plain `timeline`: the years in one gutter, the texts beside them on one edge, no year cut inside a
//     word, and nothing wider than the screen; `style=zigzag` keeps its own layout;
//   · the tail of a dialogue bubble: the bubble's own fill and border, in whatever colour a theme gives it.
// A theme's own rule wins over each of them, and a theme that draws the button's icon has the button to itself, one that
// styles the steps the steps, one that lays out the rows of a timeline the rows, one that draws the tail the tail. On a site whose theme does all its own painting, the
// first two and the faintness stay the theme's; the rows are held in place there as well.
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
const FIX = path.join(TILE, 'packages/sitetile/.smoke-base-look');
const DIST = path.join(FIX, 'dist');

// A sibling of astro/ at the same depth (the config's aliases are relative to its own location).
rmSync(FIX, { recursive: true, force: true });
cpSync(ASTRO, FIX, { recursive: true, filter: (s) => !/[\\/](node_modules|\.astro|dist-[^\\/]+|\.smoke-[^\\/]+)(?:[\\/]|$)/.test(s) });
symlinkSync(path.join(ASTRO, 'node_modules'), path.join(FIX, 'node_modules'), 'dir');
rmSync(path.join(FIX, 'content'), { recursive: true, force: true });
rmSync(path.join(FIX, 'blog'), { recursive: true, force: true });
mkdirSync(path.join(FIX, 'content'), { recursive: true });
mkdirSync(path.join(FIX, 'blog'), { recursive: true });
writeFileSync(path.join(FIX, 'content/_site.md'), '---\nsitetile-page: _site\ntitle: Base look site\nlang: en-US\n---\n');
const STEPS = Array.from({ length: 11 }, (_, i) => `### Step ${i + 1}\nWhat to do in this step.\n`).join('\n');
const home = (mode) => `---
sitetile-page: ${mode === 'hamburger' ? 'home' : mode}
title: Base look
lang: en-US
nav: One /one | Two /two
nav-mobile: ${mode}
color-scheme: toggle
header-actions: Search = magnifier link /search
---

## A hero with moving words behind it
%% sitetile: hero layout=split marquee="Boats|Ropes|Tides" cta="Start"→/start %%
A lead line under the title.

## Steps
%% sitetile: prose ordered %%
${STEPS}`;
writeFileSync(path.join(FIX, 'content/home.md'), home('hamburger'));
writeFileSync(path.join(FIX, 'content/fullscreen.md'), home('fullscreen'));
writeFileSync(path.join(FIX, 'content/rows.md'), `---
sitetile-page: rows
title: Base look
lang: en-US
---

## History
%% sitetile: timeline %%
### 2011
The shop opens.
### September 2019 to March 2021
More room, and a text that is long enough to run over more than one line at every width that is measured here.
### 2024
- One
- Two

## Turns
%% sitetile: timeline style=zigzag %%
### 2020
Founded.
### 2024
Expanded.

## Talk

> **ANN**
> Where does this go?

> **BOB**
> Over there.
`);
// The hero with rows and a picture, in both layouts.
mkdirSync(path.join(FIX, 'public'), { recursive: true });
writeFileSync(path.join(FIX, 'public/blue.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="400" height="200" fill="#0000ff"/></svg>');
for (const layout of ['split', 'bubble']) writeFileSync(path.join(FIX, `content/${layout}.md`), `---
sitetile-page: ${layout}
title: Base look
lang: en-US
---

## A hero with a picture
%% sitetile: hero layout=${layout} marquee="Boats|Ropes|Tides" cta="Start"→/start %%
A lead line under the title.

![Blue](/blue.svg)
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
const near = (a, b, tol = 1) => Math.abs(a - b) <= tol;

const theme = (css) => `@layer reef.theme { ${css} }`;
const DARK = theme(':root { --gd-bg: #14161a; --gd-surface: #1d2026; --gd-text: #eef1f5; --gd-muted: #a3adb8; --gd-border: #353a43; }');
// `own`: the marker the layout puts on <body> for a theme that does all its own painting.
const open = async (width, { url = '/', css = [], own = false } = {}) => {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
  const pg = await ctx.newPage();
  await pg.goto(origin + url, { waitUntil: 'load' });
  if (own) await pg.evaluate(() => document.body.setAttribute('data-theme-custom', ''));
  for (const c of css) await pg.addStyleTag({ content: c });
  return { ctx, pg };
};
const box = (pg, sel) => pg.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect();
  return { x: r.x, y: r.y, w: r.width, h: r.height, r: r.right, b: r.bottom }; }, sel);
const style = (pg, sel, props) => pg.evaluate(([s, ps]) => { const c = getComputedStyle(document.querySelector(s));
  return Object.fromEntries(ps.map((p) => [p, c[p]])); }, [sel, props]);
// Viewport pixels, decoded in the page (no PNG dependency here).
const pixels = async (pg, points) => {
  const png = (await pg.screenshot()).toString('base64');
  return pg.evaluate(async ([data, pts]) => {
    const img = new Image(); img.src = `data:image/png;base64,${data}`; await img.decode();
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    return pts.map(([x, y]) => [...g.getImageData(Math.round(x), Math.round(y), 1, 1).data.slice(0, 3)]);
  }, [png, points]);
};
// What a screen reader gets for a list: its role, and per item the texts and markers in it.
const readOut = async (pg, sel) => {
  const cdp = await pg.context().newCDPSession(pg);
  const { nodes } = await cdp.send('Accessibility.getFullAXTree');
  const { root } = await cdp.send('DOM.getDocument');
  const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: sel });
  const { node } = await cdp.send('DOM.describeNode', { nodeId });
  const byId = new Map(nodes.map((n) => [n.nodeId, n]));
  const kids = (n) => n.childIds.map((id) => byId.get(id)).filter(Boolean);
  const texts = (n) => [...(!n.ignored && ['ListMarker', 'StaticText'].includes(n.role?.value) ? [n.name.value.trim()] : []),
    ...(n.role?.value === 'ListMarker' ? [] : kids(n).flatMap(texts))];
  const list = nodes.find((n) => n.backendDOMNodeId === node.backendNodeId);
  return { role: list.role?.value, items: kids(list).filter((n) => n.role?.value === 'listitem').map(texts) };
};
const rgb = (s) => s.match(/[\d.]+/g).slice(0, 3).map(Number);
const lum = (c) => { const [r, g, b] = c.map((v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
const same = (a, b) => a.every((v, i) => near(v, b[i], 3));

try {
  // ── the light/dark button ──
  for (const [name, css] of [['light', []], ['dark', [DARK]]]) {
    const { ctx, pg } = await open(1280, { css });
    const PROPS = ['width', 'height', 'borderTopWidth', 'borderTopStyle', 'borderTopColor', 'borderTopLeftRadius', 'color', 'cursor'];
    const t = await style(pg, '.rf-theme-toggle', PROPS), n = await style(pg, '.rf-ha-btn', PROPS);
    for (const p of PROPS) check(t[p] === n[p], `button, ${name}: ${p} is ${t[p]}, the next header button has ${n[p]}`);
    check((await style(pg, '.rf-theme-toggle', ['backgroundColor'])).backgroundColor === 'rgba(0, 0, 0, 0)', `button, ${name}: it has a fill of its own`);
    const b = await box(pg, '.rf-theme-toggle'), i = await box(pg, '.rf-theme-toggle-icon'), a = await box(pg, '.rf-nav a');
    check(near(i.w, 18) && near(i.h, 18), `button, ${name}: the icon is ${i.w}x${i.h}, not 18x18`);
    check(near(i.x + i.w / 2, b.x + b.w / 2) && near(i.y + i.h / 2, b.y + b.h / 2), `button, ${name}: the icon is not in its middle`);
    check(near(a.y + a.h / 2, b.y + b.h / 2), `button, ${name}: it is not level with the links beside it`);
    const [left, right] = await pixels(pg, [[i.x + 5, i.y + 9], [i.x + 13, i.y + 9]]);
    check(same(left, rgb(t.color)) !== same(right, rgb(t.color)), `button, ${name}: the icon is not half filled (${left} / ${right})`);
    await ctx.close();
  }
  for (const [url, label, css, ink] of [
    ['/', 'dropdown', [], '.rf-nav a'],
    ['/fullscreen', 'fullscreen', [theme(':root { --gd-nav-panel: #10202c; --gd-nav-panel-ink: #ffffff; }')], '.rf-nav a'],
  ]) {
    const { ctx, pg } = await open(390, { url, css });
    await pg.click('.rf-nav-hamburger');
    const b = await box(pg, '.rf-theme-toggle'), i = await box(pg, '.rf-theme-toggle-icon'), a = await box(pg, '.rf-nav a');
    check(near(b.w, 36) && near(b.h, 36) && near(i.w, 18), `phone menu, ${label}: the button is ${b.w}x${b.h} with a ${i.w} wide icon`);
    check(near(b.x, a.x), `phone menu, ${label}: the button starts at ${b.x}, the links at ${a.x}`);
    await pg.hover('.rf-nav a');
    const inkOf = async (s) => (await style(pg, s, ['color'])).color;
    if (label === 'fullscreen') check(await inkOf('.rf-theme-toggle') === 'rgb(255, 255, 255)', `phone menu, ${label}: the button does not take the panel's ink`);
    const before = await pg.evaluate(() => document.documentElement.dataset.theme);
    await pg.click('.rf-theme-toggle');
    check(await pg.evaluate(() => document.documentElement.dataset.theme) !== before, `phone menu, ${label}: a press does not switch the scheme`);
    if (label === 'fullscreen') check(await inkOf('.rf-theme-toggle') === 'rgb(255, 255, 255)', `phone menu, ${label}: under the pointer the button loses the panel's ink`);
    await ctx.close();
  }

  // ── numbered steps ──
  for (const width of [1280, 390]) {
    const { ctx, pg } = await open(width);
    const s = await pg.evaluate(() => {
      const textBox = (e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getClientRects()[0]; };
      return {
        left: document.querySelector('.st-ordered').getBoundingClientRect().x,
        overflow: document.documentElement.scrollWidth - innerWidth,
        items: [...document.querySelectorAll('.st-ord-item')].map((li) => {
          const n = li.querySelector('.st-ord-num'), h = li.querySelector('h2'), nr = textBox(n), hr = textBox(h);
          const nc = getComputedStyle(n), hc = getComputedStyle(h);
          return { display: getComputedStyle(li).display, n: [nr.x, nr.right, nr.bottom], h: [hr.x, hr.bottom],
            lines: n.getClientRects().length, type: [nc, hc].map((c) => [c.fontSize, c.fontWeight, c.fontFamily, c.color].join()) };
        }),
      };
    });
    check(s.items.length === 11, `steps @${width}: ${s.items.length} items`);
    check(s.overflow <= 0, `steps @${width}: the page scrolls sideways`);
    s.items.forEach((it, i) => {
      const at = `steps @${width}, step ${i + 1}`;
      check(it.display !== 'list-item', `${at}: the browser draws a second number`);
      check(near(it.n[2], it.h[1]), `${at}: the number is not on the title's line (${it.n[2]} / ${it.h[1]})`);
      check(near(it.n[0], s.left), `${at}: the number does not start at the text's left edge`);
      check(it.h[0] - it.n[1] >= 4, `${at}: the number runs into the title`);
      check(near(it.h[0], s.items[0].h[0]), `${at}: the title starts at ${it.h[0]}, the first one at ${s.items[0].h[0]}`);
      check(it.type[0] === it.type[1], `${at}: the number's type is ${it.type[0]}, the title's ${it.type[1]}`);
    });
    const read = await readOut(pg, '.st-ordered');
    check(read.role === 'list' && read.items.length === 11, `steps @${width}: a screen reader gets a ${read.role} of ${read.items.length} items`);
    read.items.forEach((texts, i) => {
      const n = texts.filter((t) => t === `${i + 1}.`).length;
      check(n === 1, `steps @${width}, step ${i + 1}: a screen reader gets its number ${n} times (${texts.join(' | ')})`);
    });
    await ctx.close();
  }

  // ── hero word rows ──
  for (const width of [1280, 390]) for (const own of [false, true]) {
    const at = `word rows @${width}${own ? ', theme paints for itself' : ''}`;
    const { ctx, pg } = await open(width, { own, css: [theme('.st-hero-marquee { background: rgb(255, 0, 0); }')] });
    const h = await box(pg, '.st-hero'), m = await box(pg, '.st-hero-marquee'), c = await box(pg, '.st-hero-cta');
    check(['x', 'y', 'w', 'h'].every((k) => near(h[k], m[k])), `${at}: the rows cover ${JSON.stringify(m)}, the hero ${JSON.stringify(h)}`);
    const [ground, button] = await pixels(pg, [[h.x + 6, h.y + 6], [c.x + c.w / 2, c.y + 5]]);
    check(same(ground, [255, 0, 0]), `${at}: the rows are hidden by the hero's background (${ground})`);
    check(same(button, rgb((await style(pg, '.st-hero-cta', ['backgroundColor'])).backgroundColor)), `${at}: the rows are painted over the button (${button})`);
    check(await pg.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.st-hero-cta'), [c.x + c.w / 2, c.y + c.h / 2]), `${at}: a click does not reach the button`);
    await ctx.close();
  }
  for (const url of ['/split', '/bubble']) for (const width of [1280, 390]) for (const own of [false, true]) {
    const at = `word rows, ${url.slice(1)} with a picture @${width}${own ? ', theme paints for itself' : ''}`;
    const { ctx, pg } = await open(width, { url, own, css: [theme('.st-hero-marquee { background: rgb(255, 0, 0); }')] });
    const h = await box(pg, '.st-hero'), a = await box(pg, '.st-hero-art img'), c = await box(pg, '.st-hero-cta');
    const [ground, picture, button] = await pixels(pg, [[h.x + 6, h.y + 6], [a.x + a.w / 2, a.y + a.h / 2], [c.x + c.w / 2, c.y + 5]]);
    check(same(ground, [255, 0, 0]), `${at}: the rows are hidden (${ground})`);
    check(same(picture, [0, 0, 255]), `${at}: the rows are painted over the picture (${picture})`);
    check(same(button, rgb((await style(pg, '.st-hero-cta', ['backgroundColor'])).backgroundColor)), `${at}: the rows are painted over the button (${button})`);
    await ctx.close();
  }
  // A theme with a backdrop of its own, its text lifted over it and its own words.
  const BACKDROP = theme(`.st-hero { position: relative; } .st-hero-text { position: relative; z-index: 1; }
    .st-hero::before { content: ""; position: absolute; inset: 0; background: linear-gradient(120deg, #dfe9f5, #f5e9df); }
    .st-hero-marquee { color: rgba(0, 0, 0, .15); font-size: 60px; }`);
  for (const width of [1280, 390]) for (const own of [false, true]) {
    const at = `word rows over a theme's backdrop @${width}${own ? ', theme paints for itself' : ''}`;
    const { ctx, pg } = await open(width, { own, css: [BACKDROP] });
    const m = await box(pg, '.st-hero-marquee'), c = await box(pg, '.st-hero-cta');
    const row = await box(pg, '.st-hero-marquee-row');
    const grid = Array.from({ length: 400 }, (_, i) => [m.x + 2 + (i % 40) * (m.w - 4) / 40, row.y + 4 + Math.floor(i / 40) * (row.h - 8) / 10]);
    const shown = await pixels(pg, [...grid, [c.x + c.w / 2, c.y + 5]]);
    await pg.addStyleTag({ content: theme('.st-hero-marquee { visibility: hidden; }') });
    const without = await pixels(pg, grid);
    const inked = without.filter((p, i) => !same(p, shown[i])).length;
    check(inked > 20, `${at}: the backdrop covers the words (${inked} of 400 points have ink)`);
    check(same(shown.at(-1), rgb((await style(pg, '.st-hero-cta', ['backgroundColor'])).backgroundColor)), `${at}: the words are painted over the button`);
    await ctx.close();
  }
  // The darkest a word can make the ground under the lead is the word's own ink as a solid fill.
  for (const [name, css] of [['light', []], ['dark', [DARK]]]) {
    const { ctx, pg } = await open(1280, { css: [...css, theme('.st-hero-marquee { background: currentColor; }')] });
    const h = await box(pg, '.st-hero');
    const [[under]] = [await pixels(pg, [[h.x + 6, h.y + 6]])];
    const bg = rgb((await style(pg, '.st-hero', ['backgroundColor'])).backgroundColor);
    const lead = contrast(rgb((await style(pg, '.st-hero p', ['color'])).color), under);
    check(!same(under, bg), `word rows, ${name}: nothing of them can be seen`);
    check(lead >= 4.5, `word rows, ${name}: the lead has ${lead.toFixed(2)}:1 over them`);
    await ctx.close();
  }

  // ── a theme that draws the icon itself ──
  // The layout says so on <body>. The button, its icon and the links are then what they are on a page where
  // the base button's rules do not exist at all, to the pixel.
  for (const width of [1280, 390]) {
    const seen = [];
    for (const way of ['said', 'absent']) {
      const { ctx, pg } = await open(width, { css: [theme('.rf-theme-toggle { border: 0; background: none; } .rf-theme-toggle-icon::before { content: "x"; font-size: 16px; }')] });
      if (way === 'said') await pg.evaluate(() => document.body.setAttribute('data-theme-draws', 'icon'));
      else {
        const gone = await pg.evaluate(() => {
          let n = 0;
          const walk = (g) => { for (let i = g.cssRules.length; i--;) { const r = g.cssRules[i];
            if (r.selectorText?.includes('~="icon"')) { g.deleteRule(i); n += 1; } else if (r.cssRules?.length) walk(r); } };
          for (const sheet of document.styleSheets) walk(sheet);
          return n;
        });
        check(gone === 6, `own icon @ ${width}: ${gone} rules of the base button were found`);
      }
      if (width < 1000) await pg.click('.rf-nav-hamburger');
      const i = await style(pg, '.rf-theme-toggle-icon', ['borderTopWidth', 'backgroundImage']);
      check(i.borderTopWidth === '0px' && i.backgroundImage === 'none', `own icon @ ${width}, ${way}: the base icon is drawn with it`);
      seen.push(JSON.stringify([await box(pg, '.rf-theme-toggle'), await box(pg, '.rf-nav a')]) + (await pg.screenshot()).toString('base64'));
      await ctx.close();
    }
    check(seen[0] === seen[1], `own icon @ ${width}: the button or the links are not as the theme made them`);
  }

  // ── a theme that draws the steps itself ──
  // The distances below were measured with this theme before the base look had any rule for the steps.
  for (const [width, want] of [[1280, '0 0 80 | 0 0 32 | 40 0 40 | 0 96 80 | 0 96 32 | 40 96 40 | 0 192 80 | 0 192 32 | 40 192 40'], [390, '0 0 68 | 0 0 32 | 40 0 30 | 0 84 68 | 0 84 32 | 40 84 30 | 0 169 68 | 0 169 32 | 40 169 30']]) {
    const { ctx, pg } = await open(width, { css: [theme('.st-ordered { list-style: none; margin: 0; padding: 0; } .st-ord-item { position: relative; padding-left: 40px; } .st-ord-num { position: absolute; left: 0; top: 0; font-size: 20px; line-height: 32px; }')] });
    await pg.evaluate(() => document.body.setAttribute('data-theme-draws', 'steps'));
    const items = await pg.evaluate(() => { const top = document.querySelector('.st-ordered').getBoundingClientRect();
      return [...document.querySelectorAll('.st-ord-item')].slice(0, 3).flatMap((li) => [li, li.querySelector('.st-ord-num'), li.querySelector('h2')].map((e) => {
        const r = e.getBoundingClientRect(); return [r.x - top.x, r.y - top.y, r.height].map(Math.round).join(' '); })); });
    check(items.join(' | ') === want, `own steps @ ${width}: ${items.join(' | ')}`);
    await ctx.close();
  }

  // ── a plain timeline ──
  const rows = (pg, sel) => pg.evaluate((s) => ({ overflow: document.documentElement.scrollWidth - innerWidth, rows: [...document.querySelectorAll(`${s} .st-tl-row`)].map((row) => {
    const r = (e) => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, r: b.right, b: b.bottom }; };
    return { year: r(row.querySelector('.st-tl-year')), body: r(row.querySelector('.st-tl-body')), first: r(row.querySelector('.st-tl-body > *')) }; }) }), sel);
  const PLAIN = '.st-timeline:not([data-style])', ZIGZAG = '.st-timeline[data-style="zigzag"]';
  for (const width of [1280, 390, 360]) for (const [name, css] of [['no theme', []], ['large years', [theme('.st-tl-year { font-size: 1.5rem; color: #c33; }')]]]) {
    const { ctx, pg } = await open(width, { url: '/rows', css });
    const t = await rows(pg, PLAIN), at = `timeline @${width}, ${name}`;
    check(t.rows.length === 3 && t.overflow <= 0, `${at}: ${t.rows.length} rows, ${t.overflow}px too wide`);
    for (const [i, r] of t.rows.entries()) {
      check(near(r.year.x, t.rows[0].year.x) && near(r.body.x, t.rows[0].body.x), `${at}, row ${i + 1}: it is not on the others' edges`);
      check(r.year.r <= r.body.x && near(r.year.y, r.first.y, 2), `${at}, row ${i + 1}: the text is not beside its year`);
      check(!i || r.year.y > Math.max(t.rows[i - 1].year.b, t.rows[i - 1].body.b), `${at}, row ${i + 1}: it touches the row above`);
    }
    // the years' lines break between words only
    const cut = await pg.evaluate(() => [...document.querySelectorAll('.st-timeline:not([data-style]) .st-tl-year')].flatMap((e) => {
      const text = document.createTreeWalker(e, NodeFilter.SHOW_TEXT).nextNode(), range = document.createRange();
      return [...text.data.matchAll(/\S+/g)].filter((m) => { range.setStart(text, m.index); range.setEnd(text, m.index + m[0].length); return range.getClientRects().length > 1; }).map((m) => m[0]); }));
    check(!cut.length, `${at}: cut inside a word: ${cut.join(', ')}`);
    const z = await rows(pg, ZIGZAG);
    check(z.rows.every((r) => near(r.year.x, r.body.x) && r.body.y >= r.year.b), `${at}: the zigzag's text is not under its year`);
    await ctx.close();
  }
  // A theme that lays out the rows: as it was on a page without the base columns.
  {
    const { ctx, pg } = await open(1280, { url: '/rows', css: [theme('.st-tl-row { display: flex; gap: 40px; } .st-tl-year { flex: 0 0 100px; }')] });
    await pg.evaluate(() => document.body.setAttribute('data-theme-draws', 'timeline'));
    const t = await rows(pg, PLAIN);
    check(t.rows.every((r) => near(r.body.x - r.year.x, 140)), 'own timeline: the text is not where the theme puts it');
    check((await style(pg, '.st-tl-rows', ['display'])).display === 'block' && (await style(pg, '.st-tl-year', ['overflowWrap'])).overflowWrap === 'normal', 'own timeline: the base rules are on');
    await ctx.close();
  }

  // ── the tail of a dialogue bubble ──
  // Read from the picture: 3px outside the bubble is inside the tail, clear of its outline.
  const tails = async (pg) => {
    await pg.evaluate(() => document.querySelector('.st-dialogue').scrollIntoView({ block: 'center' }));
    const at = await pg.evaluate(() => ['left', 'right'].map((side) => { const b = document.querySelector(`.st-turn[data-side="${side}"] .st-bubble`), r = b.getBoundingClientRect();
      const y = r.y + parseFloat(getComputedStyle(b).borderTopWidth) + parseFloat(getComputedStyle(b, '::before').top) + 6;
      return [[side === 'left' ? r.x - 2 : r.right + 1, y], [r.x + 12, r.y + 4]]; }));
    return pixels(pg, at.flat());
  };
  for (const [name, css] of [['no theme', ''], ['dark', DARK], ['one fill', '.st-bubble { background: #00aa55; border-color: #006633; }'],
    ['a fill for each side', '.st-bubble { background: #00aa55; border-color: #006633; } .st-turn[data-side="right"] .st-bubble { background: #ffdd66; }'], ['no border', '.st-bubble { background: #dddddd; border: 0; }'],
    ['a picture', '.st-bubble { background: linear-gradient(#336699, #336699); border: 0; }'], ['a fill clipped to the padding', '.st-bubble { background: #336699; background-clip: padding-box; }']]) {
    const { ctx, pg } = await open(390, { url: '/rows', css: css ? [css.startsWith('@') ? css : theme(css)] : [] });
    const [lt, lb, rt, rb] = await tails(pg);
    check(same(lt, lb), `tail, ${name}: left is ${lt}, its bubble ${lb}`);
    check(same(rt, rb), `tail, ${name}: right is ${rt}, its bubble ${rb}`);
    await ctx.close();
  }
  {
    const { ctx, pg } = await open(390, { url: '/rows', css: [theme('.st-bubble { background: #00aa55; } .st-turn[data-side="left"] .st-bubble::after { border-right-color: #ff0000; }')] });
    await pg.evaluate(() => document.body.setAttribute('data-theme-draws', 'tail'));
    check(same((await tails(pg))[0], [255, 0, 0]), 'own tail: it is not in the theme\'s colour');
    await ctx.close();
  }

  // ── a theme's own rules win ──
  {
    const { ctx, pg } = await open(1280, { css: [theme('.rf-theme-toggle { width: 50px; border-radius: 3px; } .st-ord-item { display: block; } .st-ord-num { font-size: 11px; } .st-hero-marquee { color: rgb(1, 2, 3); }')] });
    const t = await style(pg, '.rf-theme-toggle', ['width', 'borderTopLeftRadius']);
    check(t.width === '50px' && t.borderTopLeftRadius === '3px', 'a theme cannot restyle the button');
    check((await style(pg, '.st-ord-item', ['display'])).display === 'block' && (await style(pg, '.st-ord-num', ['fontSize'])).fontSize === '11px', 'a theme cannot restyle the steps');
    check((await style(pg, '.st-hero-marquee-row', ['color'])).color === 'rgb(1, 2, 3)', 'a theme cannot colour the word rows');
    await ctx.close();
  }
  for (const own of [false, true]) {
    const { ctx, pg } = await open(1280, { url: '/split', own, css: [theme('.st-hero-text { z-index: 1; } .st-hero-text, .st-hero-art { grid-area: 1 / 1; } .st-hero-art img { width: 100%; height: 400px; }')] });
    const c = await box(pg, '.st-hero-cta');
    check(await pg.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.st-hero-cta'), [c.x + c.w / 2, c.y + c.h / 2]), `a theme cannot lift the hero's text over its picture (${own ? 'own' : 'base'} paint)`);
    await pg.addStyleTag({ content: theme('.st-hero-text { z-index: 3; } .st-hero-art { z-index: 7; }') });
    check((await style(pg, '.st-hero-text', ['zIndex'])).zIndex === '3' && (await style(pg, '.st-hero-art', ['zIndex'])).zIndex === '7', `a theme cannot order the hero's text and picture (${own ? 'own' : 'base'} paint)`);
    await ctx.close();
  }
  {
    const { ctx, pg } = await open(1280, { own: true });
    check((await style(pg, '.rf-theme-toggle', ['borderTopLeftRadius'])).borderTopLeftRadius === '0px', 'a theme that paints for itself gets the base button');
    check((await style(pg, '.st-ord-item', ['display'])).display === 'list-item', 'a theme that paints for itself gets the base steps');
    check((await style(pg, '.st-hero-marquee', ['color'])).color === (await style(pg, '.st-hero', ['color'])).color, 'a theme that paints for itself gets the base faintness');
    await pg.goto(`${origin}/rows`, { waitUntil: 'load' });
    await pg.evaluate(() => document.body.setAttribute('data-theme-custom', ''));
    check((await style(pg, '.st-tl-rows', ['display'])).display === 'block', 'a theme that paints for itself gets the base timeline');
    await ctx.close();
  }
} finally {
  await browser.close(); server.close(); rmSync(FIX, { recursive: true, force: true });
}
if (failures.length) { console.error(`base-look smoke: ${failures.length} of ${checks} checks failed`); process.exit(1); }
console.log(`base-look smoke: ok (${checks} checks)`);
