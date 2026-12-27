#!/usr/bin/env node
// Every row of the open phone menu can be reached, in both `nav-mobile` modes, whatever sits above
// the header — measured in a real browser.
//
//   PLAYWRIGHT=/path/to/node_modules/playwright/index.js \
//     node packages/sitetile/real-render/nav-menu-reach.smoke.mjs --tile <checkout> \
//       [--engine chromium|webkit] [--shots <dir>] [--base <older checkout>]
//
// 🩸 Measured at 390×800 with 28 rows and a 44px bar above the header, before the fix:
//   · dropdown: the panel's height was `100dvh - 4.5rem`, which counts the header and not the bar, so
//     it ended at 844 and its last row could not be scrolled onto the screen (<body> is locked);
//   · fullscreen: `justify-content: center` centred a list taller than the panel, so the first row
//     sat at y = -367, above the start of the scroll range.
//
// Held here, with nothing, a 44px bar and a 97px bar above the header (three heights, so a constant
// written for one of them fails on another), and with the renderer's own language bar:
//   · dropdown: the panel ends at the bottom of the screen; fullscreen: it covers the screen;
//   · at the top of its scroll the first row is on screen below the header, and at the end the last
//     row is, with free space under it;
//   · at no scroll position is a row the element under a point of the header's row (fullscreen);
//   · three rows in fullscreen stay centred on the screen;
//   · a bar that goes away while the menu is open, or that has scrolled away under a sticky header,
//     is no longer counted.
//
// And under a site's own CSS, which outranks the renderer's layer: a table of the declarations a theme
// writes for its desktop row (THEMES), each as the theme layer and as unlayered CSS, in both modes:
//   · 30 rows: every row can be scrolled into view by a visitor and is the element under its centre;
//   · 3 rows: the same, and the list stands where it stood before this menu was given its limits.
//     With --base <checkout of that older commit> every place is compared with a build of it; without
//     it the fullscreen list is held to the centre of the screen wherever the declaration leaves it there;
//   · a menu that slides in rests where the same menu without the movement stands, and is seen moving;
//   · a closed menu shown inline on a wide screen stays one line of links, off the page;
//   · under a header docked at the bottom of the screen, three rows show without scrolling.
//
// 🔴 A headless engine has no collapsing address bar and no safe area: `100lvh - 100svh` and
// `env(safe-area-inset-bottom)` are 0 here. What those two add on a phone is not measured.
// Engines: with no --engine it runs in chromium AND webkit, and names any engine this Playwright
// cannot launch; a run where none launched fails.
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
const BASE = arg('--base') ? path.resolve(arg('--base')) : null;

const PARA = 'A paragraph long enough to wrap at every width this smoke measures, so the page grows tall. '.repeat(4);
const BODY = Array.from({ length: 8 }, (_, i) => `## Section ${i + 1}\n%% sitetile: prose %%\n${PARA}\n\n${PARA}\n`).join('\n');
const nav = (n) => Array.from({ length: n }, (_, i) => `Page ${i + 1} /p${i + 1}`).join(' | ');
// One checkout's fixture site. A sibling of astro/ at the same depth (the config's aliases are relative
// to its own location).
function build(tile) {
  const ASTRO = path.join(tile, 'packages/sitetile/astro');
  const FIX = path.join(tile, 'packages/sitetile/.smoke-nav-menu-reach');
  const DIST = path.join(FIX, 'dist');
  built.push(FIX);
  const write = (rel, fm) => {
    const slug = path.basename(rel);
    writeFileSync(path.join(FIX, 'content', rel + '.md'), `---\nsitetile-page: ${slug === 'ja-jp' ? 'home' : slug}\ntitle: ${slug}\n${fm}---\n\n${BODY}`);
  };
  // Both languages for every page, so a visitor whose browser asks for the other one gets the bar.
  const page = (slug, fm) => { write(slug, fm); write(slug === 'home' ? 'ja-jp' : `ja-jp/${slug}`, fm); };
  rmSync(FIX, { recursive: true, force: true });
  cpSync(ASTRO, FIX, { recursive: true, filter: (s) => !/[\\/](node_modules|\.astro|dist-[^\\/]+|\.smoke-[^\\/]+)(?:[\\/]|$)/.test(s) });
  symlinkSync(path.join(ASTRO, 'node_modules'), path.join(FIX, 'node_modules'), 'dir');
  rmSync(path.join(FIX, 'content'), { recursive: true, force: true });
  rmSync(path.join(FIX, 'blog'), { recursive: true, force: true });
  mkdirSync(path.join(FIX, 'content/ja-jp'), { recursive: true });
  mkdirSync(path.join(FIX, 'blog'), { recursive: true });
  writeFileSync(path.join(FIX, 'content/_site.md'), '---\nsitetile-page: _site\ntitle: Menu site\nlocales: en-US, ja-JP\nfooter: Footer text\n---\n');
  writeFileSync(path.join(FIX, 'content/ja-jp/_site.md'), '---\nsitetile-page: _site\ntitle: Menu site\n---\n');
  page('home', `nav: ${nav(28)}\n`);
  page('few', `nav: ${nav(3)}\n`);
  page('sticky', `nav: ${nav(28)}\nheader-sticky: true\n`);
  page('full', `nav: ${nav(28)}\nnav-mobile: fullscreen\n`);
  page('full-few', `nav: ${nav(3)}\nnav-mobile: fullscreen\n`);
  page('full-sticky', `nav: ${nav(28)}\nnav-mobile: fullscreen\nheader-sticky: true\n`);
  page('full-long', `nav: ${nav(30)}\nnav-mobile: fullscreen\n`);
  page('long', `nav: ${nav(30)}\n`);
  execFileSync('npx', ['astro', 'build', '--outDir', DIST], { cwd: FIX, stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, SITE_ID: 'smoke-site', PLATFORM_ORIGIN: 'https://feelreef.com' } });
  return DIST;
}
const built = [];

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const serve = async (DIST) => {
  const server = http.createServer((req, res) => {
    let f = path.join(DIST, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!existsSync(f) || !path.extname(f)) f = existsSync(path.join(f, 'index.html')) ? path.join(f, 'index.html') : f;
    if (!existsSync(f)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
    res.end(readFileSync(f));
  });
  servers.push(server);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${server.address().port}`;
};
const servers = [];

const VIEW = { width: 390, height: 800 };
const ROW = 44;
const near = (a, b, tol = 1) => Math.abs(a - b) <= tol;
const must = (ok, msg, f) => { if (!ok) throw new Error(f ? `${msg} — ${JSON.stringify(f)}` : msg); };
const frames = (pg) => pg.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
const facts = (pg) => pg.evaluate(() => {
  const rect = (e) => { const r = e.getBoundingClientRect(); return { t: r.top, b: r.bottom, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; };
  const under = (e) => { const r = rect(e); const hit = r.cy >= 0 && r.cy < innerHeight && document.elementFromPoint(r.cx, r.cy); return !!hit && e.contains(hit); };
  const header = document.querySelector('.rf-header'), panel = document.querySelector('.rf-nav');
  const links = [...panel.querySelectorAll('a')], first = links[0], last = links[links.length - 1];
  const bar = document.querySelector('.locale-banner');
  // Which rows are the element under a point of the header's own row, sampled every 4px.
  const h = rect(header), through = new Set();
  for (let y = Math.max(0, h.t) + 2; y < h.b - 1; y += 4) for (let x = 4; x < innerWidth; x += 12) {
    const a = document.elementFromPoint(x, y)?.closest('.rf-nav a');
    if (a) through.add(a.textContent.trim());
  }
  return {
    vh: innerHeight, y: scrollY, open: document.getElementById('rf-nav-toggle').checked, links: links.length,
    header: h, panel: rect(panel), scrollTop: panel.scrollTop, scrollMax: panel.scrollHeight - panel.clientHeight,
    first: rect(first), firstUnder: under(first), last: rect(last), lastUnder: under(last), through: [...through],
    burger: rect(document.querySelector('.rf-nav-hamburger')), bar: bar && !bar.hidden ? rect(bar).h : 0,
  };
});
const panelTo = async (pg, y) => { await pg.evaluate((to) => { document.querySelector('.rf-nav').scrollTop = to; }, y); await frames(pg); };
const openMenu = async (pg) => {
  const f = await facts(pg);
  await pg.mouse.click(f.burger.cx, f.burger.cy); // a real click where the control is, not one that scrolls to it
  await frames(pg);
  const g = await facts(pg);
  must(g.open, 'the click did not open the menu', f.burger);
  return g;
};
const addBar = (pg, height) => pg.evaluate((h) => {
  if (!h) return;
  const bar = document.createElement('div');
  bar.id = 'bar-above';
  bar.style.cssText = `flex:none;height:${h}px;background:#246`;
  document.body.prepend(bar);
}, height);

// What a theme writes for its desktop row, or for the links in it. The first three are the ones that were
// found to bring the fault back. `off`: with three rows the older menu did not stand in the centre of the
// fullscreen panel (or could not be used at all), so only --base can say anything about the place.
// The third entry: `mode` where the declaration means something in one mode only, `still` the same theme
// without its movement, `closed` with its `screen` for a menu nobody opens, `whole` when three rows must
// show without scrolling.
const SLIDE = 'animation:in .5s';
const DRAWER = '.rf-nav{inset:0 0 0 auto;width:75vw;padding-top:5rem;justify-content:flex-start}';
const CORNER = '.rf-nav{left:auto;right:1rem;width:14rem}';
const WIDE = { width: 820, height: 1100 };
const INLINE = '@media(min-width:48rem){.rf-nav{display:flex;position:static;flex-direction:row;padding:0}.rf-nav a{font-size:1rem}.rf-nav-hamburger{display:none}}';
const THEMES = [
  ['.rf-nav{justify-content:center}'],
  ['.rf-nav{border:0}'],
  ['.rf-nav a{margin:0}'],
  ['.rf-nav{justify-content:flex-end}', 'off'], ['.rf-nav{justify-content:flex-start}', 'off'],
  ['.rf-nav{justify-content:flex-start;align-items:center}', 'off'], ['.rf-nav{justify-content:space-between}', 'off'], ['.rf-nav{justify-content:space-evenly}'],
  ['.rf-nav{display:flex}'], ['.rf-nav{display:flex;align-items:center;gap:18px}'],
  ['.rf-nav{position:relative}', 'off'], ['.rf-nav{position:static}', 'off'], ['.rf-nav{position:sticky;top:0}', 'off'],
  ['.rf-nav{position:absolute}', 'off'],
  ['.rf-nav{position:absolute;left:50%;transform:translateX(-50%)}', 'off'],
  ['.rf-nav{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%)}', 'off'],
  ['.rf-nav{overflow:hidden}'], ['.rf-nav{overflow:visible}'], ['.rf-nav{overflow-x:auto;overflow-y:hidden}'],
  ['.rf-nav{height:4rem}', 'off'], ['.rf-nav{height:100%}'], ['.rf-nav{min-height:100vh}'], ['.rf-nav{max-height:none}'],
  ['.rf-nav{height:4rem;overflow:visible}', 'off'], ['.rf-nav{height:auto}'],
  ['.rf-nav{height:1rem;padding:0}', 'off'], ['.rf-nav{max-height:4rem}', 'off'],
  ['.rf-nav{padding:0}'], ['.rf-nav{padding:1rem 2rem}'], ['.rf-nav{padding-bottom:0}', 'off'],
  ['.rf-nav{gap:0}'], ['.rf-nav{gap:2.5rem}'],
  ['.rf-nav{align-items:center}'], ['.rf-nav{align-items:stretch}'], ['.rf-nav{align-items:flex-end}'],
  ['.rf-nav{flex-direction:row}', 'off'], ['.rf-nav{flex-wrap:wrap}'], ['.rf-nav{flex-flow:row wrap}', 'off'],
  ['.rf-nav{inset:auto}', 'off'], ['.rf-nav{top:0}'], ['.rf-nav{top:4rem}', 'off'], ['.rf-nav{bottom:auto}', 'off'],
  ['.rf-nav{transform:translateY(-50%)}', 'off'], ['.rf-nav{transform:translateY(-2px)}', 'off'], ['.rf-nav{transform:none}'],
  ['.rf-nav{margin:0}'], ['.rf-nav{margin:0 auto}'], ['.rf-nav{margin-top:-1rem}', 'off'], ['.rf-nav{margin-top:6rem}', 'off'],
  ['.rf-nav > a{margin:0}'], ['.rf-nav a{margin:0 1rem}'], ['.rf-nav a{margin:0.5rem 0}'], ['.rf-nav a{margin:auto}', 'off'],
  ['.rf-nav a{padding:0.5rem 1rem}'], ['.rf-nav a{display:block}'], ['.rf-nav a{display:inline-flex;align-items:center;height:3rem}'],
  ['.rf-nav a{position:relative}'], ['.rf-nav a{overflow:hidden}'], ['.rf-nav a{transform:translateY(-1px)}'], ['.rf-nav a{flex:1}', 'off'],
  ['.rf-header{backdrop-filter:blur(10px)}', 'off'],
  // A menu that slides in: it must come to rest where the same menu without the movement stands.
  [`${DRAWER}.rf-nav{${SLIDE}}@keyframes in{from{transform:translateX(100%)}}`, 'off', { mode: 'fullscreen', still: DRAWER }],
  [`${CORNER}.rf-nav{${SLIDE}}@keyframes in{from{transform:translateY(-100%)}}`, 'off', { mode: 'dropdown', still: CORNER }],
  [`${DRAWER}.rf-nav{transition:transform .5s}@starting-style{.rf-nav{transform:translateX(100%)}}`, 'off', { mode: 'fullscreen', still: DRAWER }],
  [`.rf-nav a{${SLIDE}}@keyframes in{from{transform:translateX(150%)}}`, 'off', { still: '.rf-nav a{color:inherit}' }],
  // A nav shown inline on a wide screen, where the menu is closed and has no control to open it.
  [INLINE, 'off', { closed: true, screen: WIDE }],
  // A header docked at the bottom of the screen, whose menu opens upwards.
  ['.rf-header{position:fixed;top:auto;bottom:0;left:0;right:0}.rf-nav{top:auto;bottom:100%}', 'off', { mode: 'dropdown', whole: true }],
];
// Every row, brought into view the way a visitor can: by scrolling a panel that takes a scroll gesture.
// `overflow:hidden` can be scrolled by a script only, so it is left where it stands.
const pressRows = (pg) => pg.evaluate(() => {
  const nav = document.querySelector('.rf-nav'), style = getComputedStyle(nav), out = [], places = [];
  const links = [...nav.querySelectorAll('a')], at = nav.scrollTop;
  const scrolls = /auto|scroll/.test(style.overflowY);
  for (const a of links) {
    let r = a.getBoundingClientRect();
    places.push([r.left, r.top + at, r.width, r.height]);
    if (scrolls) { const box = nav.getBoundingClientRect(); nav.scrollTop += r.top + r.height / 2 - (Math.max(0, box.top) + Math.min(innerHeight, box.bottom)) / 2; r = a.getBoundingClientRect(); }
    const x = r.left + r.width / 2, y = r.top + r.height / 2, hit = document.elementFromPoint(x, y);
    // Under its centre and just inside each edge: a row half behind the logo is not in view.
    const whole = [r.top + 2, y, r.bottom - 2].every((py) => [r.left + 2, x, r.right - 2].every((px) => { const e = document.elementFromPoint(px, py); return e && a.contains(e); }));
    if (!whole) out.push(`${a.textContent.trim()} at ${Math.round(r.top)} (${hit ? hit.className || hit.tagName : 'off screen'})`);
    nav.scrollTop = at;
  }
  const middle = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
  return { out, places, links: links.length, more: nav.scrollHeight - nav.clientHeight, covers: !!middle && nav.contains(middle), centre: (places[0][1] + places.at(-1)[1] + places.at(-1)[3]) / 2, vh: innerHeight };
});
// Compare with unclipped link text at the same positions. A tall accent can
// disappear even when the link box and all nine hit points are correct.
async function checkLabelInk(pg, engine) {
  await pg.addStyleTag({ content: `
    .rf-nav { gap: 0 }
    .rf-nav a::before, .rf-nav a::after { content: "·" }
    .rf-nav a:focus { outline: 2px solid currentColor }
  ` });
  const samples = [
    ['ÉÀÜÑÅÇ', 'gjpyQ', 'ẤỄỘ'],
    ['العَرَبِيَّة', 'שָׁלוֹם', 'น้ำผึ้ง'],
    ['हिन्दी', '中文', '日本語'],
    ['한국어', '😀🌍', 'ẤỄỘ'],
  ];
  for (const [i, words] of samples.entries()) {
    if (engine === 'chromium' && i === samples.length - 1) await pg.emulateMedia({ forcedColors: 'active' });
    await pg.evaluate(({ words, rtl }) => {
      const nav = document.querySelector('.rf-nav');
      nav.dir = rtl ? 'rtl' : 'ltr';
      const links = nav.querySelectorAll('a');
      links.forEach((a, j) => { a.firstChild.data = words[j]; });
      links[1].focus();
    }, { words, rtl: i === 1 });
    await frames(pg);
    const got = await pressRows(pg);
    must(!got.out.length, 'a label took a neighbouring click', got.out);
    const painted = await pg.screenshot();
    const reference = await pg.addStyleTag({ content: '.rf-nav a { overflow: visible !important } .rf-nav-hit { display: none !important }' });
    await frames(pg);
    must(painted.equals(await pg.screenshot()), 'a fullscreen link changed the visible ink', words);
    await reference.evaluate((el) => el.remove());
  }
}

const failures = [], ran = [], unlaunched = [];
let cases = 0;

async function measure(browser, engine) {
  const shot = async (pg, name) => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    await pg.screenshot({ path: path.join(SHOTS, `${name}.${engine}.png`) });
  };
  const run = async (name, locale, route, fn, javaScriptEnabled = true, viewport = VIEW) => {
    cases += 1;
    const ctx = await browser.newContext({ viewport, locale, javaScriptEnabled, reducedMotion: 'reduce', hasTouch: true, isMobile: true });
    try {
      const pg = await ctx.newPage();
      const errors = [];
      pg.on('pageerror', (e) => errors.push(String(e.message || e)));
      await pg.goto(origin + route, { waitUntil: 'load' });
      if (javaScriptEnabled) await frames(pg);
      await fn(pg);
      must(!errors.length, `page errors: ${errors.join(' | ')}`);
      console.log(`  ok   ${name} [${engine}]`);
    } catch (e) {
      failures.push(`${name} [${engine}]: ${e.message}`);
      console.log(`  FAIL ${name} [${engine}]\n       ${e.message}`);
    } finally { await ctx.close(); }
  };

  // The whole of it for a list longer than the screen. Every wrong fact is named, not the first one.
  const reach = async (pg, mode, name) => {
    const wrong = [];
    const want = (ok, msg) => { if (!ok) wrong.push(msg); };
    let f = await openMenu(pg);
    await shot(pg, `${name}-start`);
    must(f.links === 28, `the fixture menu has ${f.links} rows, not 28`);
    must(f.scrollMax > ROW, `the menu does not outgrow its panel (${f.scrollMax}) — it measures nothing`);
    if (mode === 'dropdown') want(near(f.panel.t, f.header.b), `the panel starts at ${f.panel.t}, not at the header's end ${f.header.b}`);
    else want(near(f.panel.t, 0), `the panel starts at ${f.panel.t}, not at the top of the screen`);
    want(near(f.panel.b, f.vh), `the panel ends at ${f.panel.b} on a ${f.vh}px screen`);
    want(f.scrollTop === 0 && f.first.t >= f.header.b - 1 && f.firstUnder, `at the top of the scroll the first row is at ${f.first.t}; the header ends at ${f.header.b}`);
    const shown = new Set();
    for (let i = 0; i <= 12; i += 1) {
      await panelTo(pg, (f.scrollMax * i) / 12);
      for (const row of (await facts(pg)).through) shown.add(row);
    }
    want(shown.size === 0, `rows show through the header's row while the menu scrolls: ${[...shown].slice(0, 4).join(', ')} (${shown.size})`);
    await panelTo(pg, 1e6);
    f = await facts(pg);
    await shot(pg, `${name}-end`);
    const free = f.vh - f.last.b;
    want(f.lastUnder, `at the end of the scroll the last row is at ${f.last.t}–${f.last.b} and is not under its own centre`);
    want(free >= 12 && free <= ROW, `${free}px are free under the last row`);
    // Measuring again must not move a visitor who is part-way down the list.
    await pg.evaluate(() => window.dispatchEvent(new Event('resize')));
    const again = (await facts(pg)).scrollTop;
    want(near(again, f.scrollTop), `measured again, the menu went from ${f.scrollTop} to ${again}`);
    must(!wrong.length, wrong.join('; '));
    return f;
  };

  // One tab per page and origin; the theme is put in and taken out again, the menu closed in between.
  const themed = async (home, route, layered, css, { screen = VIEW, closed = false, still = '' } = {}) => {
    const reducedMotion = still ? 'no-preference' : 'reduce', key = [home + route, screen.width, reducedMotion].join(' ');
    if (!tabs.has(key)) {
      const pg = await (await browser.newContext({ viewport: screen, locale: 'en-US', reducedMotion, hasTouch: true, isMobile: true })).newPage();
      await pg.goto(home + route, { waitUntil: 'load' });
      tabs.set(key, pg);
    }
    const pg = tabs.get(key);
    // `moving`: read in the same step as the opening, so a slow machine cannot have finished the movement.
    const moving = await pg.evaluate(([text, open]) => {
      const style = document.createElement('style');
      style.id = 'site-theme'; style.textContent = text;
      document.head.append(style);
      if (open) document.querySelector('.rf-nav-hamburger').click();
      return document.querySelector('.rf-nav').getAnimations({ subtree: true }).filter((a) => a.playState === 'running').length;
    }, [layered ? `@layer reef.theme{${css}}` : css, !closed]);
    if (still) await pg.evaluate(() => Promise.all(document.querySelector('.rf-nav').getAnimations({ subtree: true }).map((a) => a.finished)));
    await frames(pg);
    const got = await pressRows(pg);
    await pg.evaluate((open) => { if (open) document.querySelector('.rf-nav-hamburger').click(); document.getElementById('site-theme').remove(); }, !closed);
    return { ...got, moving };
  };
  const tabs = new Map();
  const themeTable = async (mode, short, long) => {
    for (const [css, off, how = {}] of THEMES) for (const layered of [true, false]) {
      if (how.mode && how.mode !== mode) continue;
      cases += 1;
      const name = `${mode}, ${how.closed ? `closed at ${how.screen.width}px, ` : ''}${css} ${layered ? 'as the theme' : 'unlayered'}`;
      const wrong = [];
      const many = await themed(origin, long, layered, css, how), few = await themed(origin, short, layered, css, how);
      must(many.links === 30 && few.links === 3, 'the fixture menus have other lengths');
      if (how.closed) {
        // As the theme layer the nav stays hidden (reef.responsive), and then its rows are all at 0.
        if (few.covers) wrong.push('3 rows: the closed menu covers the page');
        if (!few.places.every((p) => near(p[1], few.places[0][1]))) wrong.push(`3 rows: not in one line: at ${few.places.map((p) => Math.round(p[1])).join(', ')}`);
      } else {
        if (many.out.length) wrong.push(`30 rows: ${many.out.length} out of reach: ${many.out.slice(0, 2).join(', ')}`);
        if (few.out.length) wrong.push(`3 rows: ${few.out.length} out of reach: ${few.out.join(', ')}`);
      }
      if (how.whole && few.more > 0) wrong.push(`3 rows: ${few.more}px of them only by scrolling`);
      if (how.still) for (const [rows, got, route] of [['3', few, short], ['30', many, long]]) {
        const rest = await themed(origin, route, layered, how.still);
        if (!got.moving) wrong.push(`${rows} rows: the movement was ended when the menu opened`);
        if (!got.places.every((p, i) => p.every((v, j) => near(v, rest.places[i][j])))) wrong.push(`${rows} rows: the first one comes to rest at ${JSON.stringify(got.places[0].map(Math.round))}, without the movement it is at ${JSON.stringify(rest.places[0].map(Math.round))}`);
      }
      if (mode === 'fullscreen' && !off && !near(few.centre, few.vh / 2, 1.5)) wrong.push(`3 rows: centred at ${few.centre}, not ${few.vh / 2}`);
      if (baseOrigin) {
        const old = await themed(baseOrigin, short, layered, css, how);
        const same = old.places.every((p, i) => p.every((v, j) => near(v, few.places[i][j])));
        const from = `${JSON.stringify(old.places[0].map(Math.round))} to ${JSON.stringify(few.places[0].map(Math.round))}`;
        if (!same && old.out.length) console.log(`  note ${name} [${engine}]: first of 3 rows moved ${from}; before, out of reach: ${old.out.join(', ')}`);
        else if (!same) wrong.push(`3 rows: the first one moved from ${from}`);
      }
      if (wrong.length) { failures.push(`${name} [${engine}]: ${wrong.join('; ')}`); console.log(`  FAIL ${name} [${engine}]\n       ${wrong.join('\n       ')}`); } else console.log(`  ok   ${name} [${engine}]`);
    }
  };
  await Promise.all([themeTable('dropdown', '/few/', '/long/'), themeTable('fullscreen', '/full-few/', '/full-long/')]);
  for (const pg of tabs.values()) await pg.context().close();

  for (const height of [0, 44, 97]) {
    for (const [mode, route] of [['dropdown', '/'], ['fullscreen', '/full/']]) {
      await run(`${mode}, 28 rows, ${height}px above the header: first and last row in reach`, 'en-US', route, async (pg) => {
        await addBar(pg, height);
        const f = await facts(pg);
        must(near(f.header.t, height), `the header is at ${f.header.t}, not under the ${height}px bar`);
        await reach(pg, mode, `${mode}-28-${height}`);
      });
    }
    await run(`fullscreen, 3 rows, ${height}px above the header: centred on the screen`, 'en-US', '/full-few/', async (pg) => {
      await addBar(pg, height);
      const f = await openMenu(pg);
      await shot(pg, `fullscreen-3-${height}`);
      const centre = (f.first.t + f.last.b) / 2;
      must(near(centre, f.vh / 2, 2), `the list's centre is at ${centre}, not ${f.vh / 2}`, { first: f.first.t, last: f.last.b });
      must(f.scrollMax <= 0, `three rows make the panel scroll (${f.scrollMax})`);
      must(f.firstUnder && f.lastUnder, 'a row is not under its own centre');
      if (height === 0) await checkLabelInk(pg, engine);
    });
  }

  for (const [mode, route] of [['dropdown', '/long/'], ['fullscreen', '/full-long/']]) {
    await run(`${mode}, 30 rows, the page's scripts never ran: every row in reach`, 'en-US', route, async (pg) => {
      await pg.evaluate(() => { document.head.insertAdjacentHTML('beforeend', '<style>.rf-nav{justify-content:center}</style>'); });
      await pg.click('.rf-nav-hamburger');
      const f = await pressRows(pg);
      must(f.links === 30 && !f.out.length, `${f.out.length} of ${f.links} rows out of reach: ${f.out.slice(0, 2).join(', ')}`);
    }, false);
  }

  // The script marks a closed menu too, so only a page without it shows whether the limits themselves
  // are held to an open menu.
  for (const [mode, route] of [['dropdown', '/few/'], ['fullscreen', '/full-few/']]) {
    await run(`${mode}, 3 rows, closed at ${WIDE.width}px, the page's scripts never ran: one line of links, off the page`, 'en-US', route, async (pg) => {
      await pg.evaluate((css) => { document.head.insertAdjacentHTML('beforeend', `<style>${css}</style>`); }, INLINE);
      const f = await pressRows(pg), tops = f.places.map((p) => p[1]);
      must(!f.out.length && !f.covers && tops.every((t) => near(t, tops[0])), 'the closed menu is laid out as a panel', { out: f.out, covers: f.covers, tops });
    }, false, WIDE);
  }

  await run("fullscreen, 3 rows, the page's scripts never ran: centred under the header", 'en-US', '/full-few/', async (pg) => {
    await pg.click('.rf-nav-hamburger');
    const f = await pressRows(pg), end = 72; // 4.5rem, the stylesheet's estimate of the header
    must(!f.out.length && near(f.centre, (end + f.vh) / 2), `the list's centre is at ${f.centre}`, f.out);
  }, false);

  await run("fullscreen, 30 rows, a theme's gradient: one gradient from the top of the screen", 'en-US', '/full-long/', async (pg) => {
    await pg.addStyleTag({ content: '.rf-nav{background:linear-gradient(#fff,#cde)}' });
    await openMenu(pg);
    const origin = await pg.evaluate(() => getComputedStyle(document.querySelector('.rf-nav')).backgroundOrigin);
    must(origin === 'border-box', `the gradient starts at the ${origin}, under the header's row`);
  });

  await run('dropdown, 3 rows: the panel is only as tall as its rows', 'en-US', '/few/', async (pg) => {
    const f = await openMenu(pg);
    await shot(pg, 'dropdown-3');
    must(near(f.panel.t, f.header.b) && f.scrollMax <= 0 && f.firstUnder && f.lastUnder, 'the short dropdown is wrong', f);
    must(near(f.panel.b - f.last.b, 17, 3), `${f.panel.b - f.last.b}px under the last row, not the panel's own 1rem and its line`);
  });

  for (const [mode, route] of [['dropdown', '/'], ['fullscreen', '/full/']]) {
    await run(`${mode}, the language bar above the header: first and last row in reach`, 'ja-JP', route, async (pg) => {
      const f = await facts(pg);
      must(f.bar > 0 && near(f.header.t, f.bar), 'the language bar is not above the header — the fixture measures nothing', { bar: f.bar, header: f.header.t });
      await reach(pg, mode, `${mode}-28-language-bar`);
      console.log(`       measured: language bar ${f.bar}px, header ${f.header.h}px`);
    });
  }

  for (const [mode, route] of [['dropdown', '/sticky/'], ['fullscreen', '/full-sticky/']]) {
    await run(`${mode}, sticky header, the language bar scrolled away: it is not counted`, 'ja-JP', route, async (pg) => {
      must((await facts(pg)).bar > 0, 'the language bar is not shown — the fixture measures nothing');
      await pg.evaluate(() => window.scrollTo(0, 900));
      await frames(pg);
      const f = await facts(pg);
      must(near(f.y, 900) && near(f.header.t, 0), `the header is at ${f.header.t} at scrollY ${f.y}`);
      await reach(pg, mode, `${mode}-28-sticky-scrolled`);
    });
  }

  for (const [mode, route] of [['dropdown', '/'], ['fullscreen', '/full/']]) {
    await run(`${mode}, a 97px bar that goes away while the menu is open: the panel follows`, 'en-US', route, async (pg) => {
      await addBar(pg, 97);
      await openMenu(pg);
      await pg.evaluate(() => document.getElementById('bar-above').remove());
      await frames(pg);
      const f = await facts(pg);
      must(near(f.header.t, 0), `the header is at ${f.header.t} after the bar went away`);
      must(near(f.panel.b, f.vh), `the panel ends at ${f.panel.b} on a ${f.vh}px screen`);
      must(f.first.t - f.header.b >= 0 && f.first.t - f.header.b <= ROW, `the first row starts ${f.first.t - f.header.b}px under the header`);
    });
  }
}

let fatal = null, origin = '', baseOrigin = '';
try {
  origin = await serve(build(TILE));
  if (BASE) baseOrigin = await serve(build(BASE));
  const pw = await import(process.env.PLAYWRIGHT || 'playwright');
  for (const engine of arg('--engine') ? [arg('--engine')] : ['chromium', 'webkit']) {
    let browser;
    try { browser = await (pw[engine] ?? pw.default?.[engine]).launch(); } catch (e) { unlaunched.push(`${engine} (${String(e.message).split('\n')[0]})`); continue; }
    try { await measure(browser, engine); } finally { await browser.close(); }
    ran.push(engine);
  }
} catch (e) { fatal = e; } finally {
  for (const server of servers) server.close();
  for (const dir of built) rmSync(dir, { recursive: true, force: true });
}
for (const u of unlaunched) console.log(`  not run: ${u}`);
if (fatal) { console.error(fatal); process.exit(1); }
if (!ran.length) { console.error('nav-menu-reach smoke: no engine launched'); process.exit(1); }
console.log(`nav-menu-reach smoke: ${cases - failures.length}/${cases} cases passed (${ran.join(', ')})`);
if (failures.length) { for (const f of failures) console.error(`  ✗ ${f}`); process.exit(1); }
console.log(`nav-menu-reach smoke: ok (${ran.join(', ')})`);
