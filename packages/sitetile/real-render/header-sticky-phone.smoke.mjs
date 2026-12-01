#!/usr/bin/env node
// `header-sticky: true` on a phone: the header stays, the menu opens under it, and the language
// suggestion bar gives way — measured in a real browser (reef#4096).
//
//   PLAYWRIGHT=/path/to/node_modules/playwright/index.js \
//     node packages/sitetile/real-render/header-sticky-phone.smoke.mjs --tile <checkout> \
//       [--engine chromium|webkit] [--shots <dir>]
//
// 🩸 Two things were wrong on a site that turned `header-sticky` on, both below 64rem.
//   1 · A page with a menu collapses it by default (`nav-mobile: hamburger`), and that mode's
//       `position: relative` on the header outranked `body[data-header-sticky] .rf-header`. Measured
//       at 390 wide after a 2500px scroll: header `relative`, top -2500. The owner asked for a fixed
//       header and did not ask per device.
//   2 · On a multilingual site the language suggestion bar is sticky at top 0 with z-index 50, and
//       the sticky header is at top 0 with z-index 20: for as long as the bar is shown it covers the
//       top of the header. Two stuck rows also cost a 390-wide screen both heights for good.
// Decided: the header stays; the bar scrolls away with the page (position relative, z-index kept).
// A site without `header-sticky` keeps both behaviours exactly as they were, and that is measured
// here too, on the same pages with the one key removed.
//
// Measured at 390×844, after scrolling 2500px and then opening the menu with a real pointer click:
//   · dropdown mode: the header's top is 0, the open panel starts at the header's bottom edge and
//     ends inside the viewport, and its last link can be scrolled to and is the element under its
//     own centre point;
//   · fullscreen mode: the same, with the panel covering the viewport and the control that closes
//     it still under the pointer;
//   · opening the menu sets `overflow: hidden` on <body>. Whether that moves a sticky header is a
//     browser fact, not something the stylesheet says, so it is read here: the scroll offset and
//     the header's top, before and after the click, and again after closing;
//   · an overlay header (a page that leads with an entrance hero) on a `header-sticky` site: the
//     same computed position with the menu's mode set either way — this change does not reach it;
//   · the language bar, with and without the bleedblend package (which carries a sticky rule of its
//     own for the same element): on a `header-sticky` page it is `relative`, sits above the header
//     at the top of the page, and is off screen after the scroll while the header is at 0; on a
//     page without `header-sticky` it is `sticky` and still at 0 after the scroll.
// Every case is run and every failure is listed; the exit status is non-zero if any failed.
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
const ASTRO = path.join(TILE, 'packages/sitetile/astro');
const FIX = path.join(TILE, 'packages/sitetile/.smoke-header-sticky-phone');
const DIST = path.join(FIX, 'dist');

const PARA = 'A paragraph long enough to wrap at every width this smoke measures, so the page grows tall. '.repeat(4);
const LONG = Array.from({ length: 24 }, (_, i) => `## Section ${i + 1}\n%% sitetile: prose %%\n${PARA}\n\n${PARA}\n`).join('\n');
const HERO = '## A page that leads with an entrance hero\n%% sitetile: hero enter %%\n\nThe header floats over this.\n\n';
// More links than a phone screen holds, so "can be scrolled to its end" is a real question.
const NAV = Array.from({ length: 26 }, (_, i) => `Page ${String.fromCharCode(65 + i)} /p${i + 1}`).join(' | ');
const write = (rel, fm, body) => {
  const file = path.join(FIX, 'content', rel + '.md');
  mkdirSync(path.dirname(file), { recursive: true });
  const slug = path.basename(rel);
  writeFileSync(file, `---\nsitetile-page: ${slug === 'ja-jp' ? 'home' : slug}\ntitle: ${slug}\nnav: ${NAV}\n${fm}---\n\n${body}`);
};
// Every page exists in both languages, so every page offers the language bar to a visitor whose
// browser asks for the other one.
const page = (slug, fm, body = LONG) => { write(slug, fm, body); write(slug === 'home' ? 'ja-jp' : `ja-jp/${slug}`, fm, body); };

// A sibling of astro/ at the same depth (the config's aliases are relative to its own location).
rmSync(FIX, { recursive: true, force: true });
cpSync(ASTRO, FIX, { recursive: true, filter: (s) => !/[\\/](node_modules|\.astro|dist-[^\\/]+|\.smoke-[^\\/]+)(?:[\\/]|$)/.test(s) });
symlinkSync(path.join(ASTRO, 'node_modules'), path.join(FIX, 'node_modules'), 'dir');
rmSync(path.join(FIX, 'content'), { recursive: true, force: true });
rmSync(path.join(FIX, 'blog'), { recursive: true, force: true });
mkdirSync(path.join(FIX, 'content/ja-jp'), { recursive: true });
mkdirSync(path.join(FIX, 'blog'), { recursive: true });
writeFileSync(path.join(FIX, 'content/_site.md'), '---\nsitetile-page: _site\ntitle: Header sticky phone site\nlocales: en-US, ja-JP\nfooter: Footer text\n---\n');
writeFileSync(path.join(FIX, 'content/ja-jp/_site.md'), '---\nsitetile-page: _site\ntitle: Header sticky phone site\n---\n');
page('home', 'header-sticky: true\n');
page('plain', '');
page('full', 'header-sticky: true\nnav-mobile: fullscreen\n');
page('full-plain', 'nav-mobile: fullscreen\n');
page('bleed', 'header-sticky: true\npackages: bleedblend\n');
page('bleed-plain', 'packages: bleedblend\n');
page('overlay', 'header-sticky: true\n', HERO + LONG);
page('overlay-full', 'header-sticky: true\nnav-mobile: fullscreen\n', HERO + LONG);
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
const ENGINES = arg('--engine') ? [arg('--engine')] : ['chromium', 'webkit'];
const ran = [], unlaunched = [], failures = [];
let cases = 0;
let fatal = null;
const near = (a, b, tol = 0.5) => Math.abs(a - b) <= tol;
const VIEW = { width: 390, height: 844 };
const SCROLL = 2500;

const frames = (pg) => pg.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
const scrollTo = async (pg, y) => { await pg.evaluate((to) => window.scrollTo(0, to), y); await frames(pg); };
const facts = (pg) => pg.evaluate(() => {
  const rect = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { t: r.top, b: r.bottom, l: r.left, r: r.right, h: r.height, w: r.width, cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; };
  const under = (r, owner) => { if (!r || r.cy < 0 || r.cy > innerHeight - 1) return false; const e = document.elementFromPoint(r.cx, r.cy); return !!e && owner.contains(e); };
  const header = document.querySelector('.rf-header');
  const nav = document.querySelector('.rf-nav');
  const burger = document.querySelector('.rf-nav-hamburger');
  const bar = document.querySelector('.locale-banner');
  const links = nav ? [...nav.querySelectorAll('a')] : [];
  const last = links[links.length - 1] || null;
  const first = links[0] || null;
  const h = rect(header), n = rect(nav), bg = rect(burger), ba = rect(bar);
  const barShown = !!bar && !bar.hidden && getComputedStyle(bar).display !== 'none';
  return {
    y: scrollY, vh: innerHeight, vw: innerWidth, scrollH: document.documentElement.scrollHeight,
    header: h, headerPos: getComputedStyle(header).position, headerUnder: under(h, header),
    headerOverlay: header.classList.contains('rf-header--overlay'),
    bodyOverflow: getComputedStyle(document.body).overflow, htmlOverflow: getComputedStyle(document.documentElement).overflow,
    open: !!document.getElementById('rf-nav-toggle')?.checked,
    nav: n, navDisplay: nav && getComputedStyle(nav).display, navPos: nav && getComputedStyle(nav).position,
    navScrollTop: nav && nav.scrollTop, navScrollH: nav && nav.scrollHeight, navClientH: nav && nav.clientHeight,
    first: rect(first), firstUnder: !!first && under(rect(first), first),
    last: rect(last), lastUnder: !!last && under(rect(last), last), links: links.length,
    burger: bg, burgerUnder: !!burger && under(bg, burger),
    bar: barShown ? ba : null, barPos: bar && getComputedStyle(bar).position, barZ: bar && getComputedStyle(bar).zIndex,
  };
});
// A real pointer click at the control's centre. Not locator.click(): that scrolls the target into
// view first, and whether the control is still on screen after the scroll is the question.
const clickBurger = async (pg, f) => { await pg.mouse.click(f.burger.cx, f.burger.cy); await frames(pg); };
const navToEnd = async (pg) => { await pg.evaluate(() => { const n = document.querySelector('.rf-nav'); n.scrollTop = n.scrollHeight; }); await frames(pg); };
const shot = async (pg, engine, name) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await pg.screenshot({ path: path.join(SHOTS, `${name}.${engine}.png`) });
};

async function measure(browser, engine) {
  const tag = `390×844 [${engine}]`;
  const run = async (name, fn) => {
    cases += 1;
    try { await fn(); console.log(`  ok   ${name} @ ${tag}`); }
    catch (e) { failures.push(`${name} @ ${tag}: ${e.message}`); console.log(`  FAIL ${name} @ ${tag}\n       ${e.message}`); }
  };
  const must = (ok, msg, f) => { if (!ok) throw new Error(f ? `${msg} — ${JSON.stringify(f)}` : msg); };
  // `locale` decides whether the language bar is offered: the pages are en-US, so an en-US
  // visitor sees none and a ja-JP visitor sees it.
  const open = async (locale) => {
    const ctx = await browser.newContext({ viewport: VIEW, locale, reducedMotion: 'reduce', hasTouch: true, isMobile: engine !== 'firefox' });
    const pg = await ctx.newPage();
    const errors = [];
    pg.on('pageerror', (e) => errors.push(String(e.message || e)));
    return { ctx, pg, errors };
  };

  // ── 1 · the header and its menu, no language bar in the way ─────────────────────────────────
  {
    const { ctx, pg, errors } = await open('en-US');

    for (const [route, mode] of [['/', 'hamburger'], ['/full/', 'fullscreen']]) {
      await pg.goto(origin + route, { waitUntil: 'load' });
      await scrollTo(pg, SCROLL);
      let f = await facts(pg);
      const closed = f;
      await shot(pg, engine, `${mode}-sticky-scrolled-closed`);

      await run(`${route} (${mode}, header-sticky) scrolled ${SCROLL}: the header is sticky at top 0 and on screen`, async () => {
        must(f.scrollH > SCROLL + f.vh * 2, `the fixture page is not long enough (${f.scrollH}px)`);
        must(near(f.y, SCROLL), `the page is at scrollY ${f.y}, not ${SCROLL}`, f);
        must(f.headerPos === 'sticky', `the header is position: ${f.headerPos}, not sticky`, { top: f.header.t, y: f.y });
        must(near(f.header.t, 0), `the header's top is ${f.header.t}, not 0`, { pos: f.headerPos, y: f.y });
        must(f.headerUnder, 'the point at the header\'s centre is not the header');
        must(f.burgerUnder, 'the menu control is not under its own centre point', f.burger);
      });

      // Open it where the control actually is. If the header scrolled away there is nothing to
      // click, and every case below fails on that fact rather than on a simulated click.
      const reachable = f.burgerUnder;
      if (reachable) await clickBurger(pg, f);
      f = await facts(pg);
      await shot(pg, engine, `${mode}-sticky-scrolled-open`);

      await run(`${route} (${mode}) menu opened after the scroll: <body> is overflow hidden and the header did not move`, async () => {
        must(reachable, `the menu control was off screen after the scroll (header top ${closed.header.t}), so it could not be opened`);
        must(f.open, 'the click did not open the menu', f);
        must(f.bodyOverflow === 'hidden', `<body> computed overflow is ${f.bodyOverflow}, not hidden`);
        must(near(f.y, closed.y), `opening the menu moved the page from scrollY ${closed.y} to ${f.y}`);
        must(f.headerPos === 'sticky', `the header is position: ${f.headerPos} with the menu open`);
        must(near(f.header.t, 0), `with <body> overflow hidden the header's top is ${f.header.t}, not 0`, { y: f.y, html: f.htmlOverflow });
        console.log(`       measured: scrollY ${closed.y} → ${f.y}, header top ${closed.header.t} → ${f.header.t}, body overflow ${f.bodyOverflow}, html overflow ${f.htmlOverflow}`);
      });

      await run(`${route} (${mode}) menu opened after the scroll: the whole panel is on screen`, async () => {
        must(f.open && f.navDisplay !== 'none', `the menu is not shown (open ${f.open}, display ${f.navDisplay})`);
        must(f.links === 26, `the fixture menu has ${f.links} links, not 26`);
        must(f.nav.b <= f.vh + 0.5, `the panel's bottom is at ${f.nav.b}, below the ${f.vh}px viewport`, f.nav);
        must(near(f.nav.l, 0) && near(f.nav.r, f.vw), `the panel spans ${f.nav.l}–${f.nav.r}, not the ${f.vw}px viewport`);
        if (mode === 'hamburger') {
          must(near(f.nav.t, f.header.b, 1.5), `the panel's top is ${f.nav.t}, not the header's bottom edge (${f.header.b})`, f.nav);
          must(f.nav.t >= 0, `the panel starts above the viewport (${f.nav.t})`);
          must(f.firstUnder, 'the first link is not under its own centre point', f.first);
        } else {
          must(near(f.nav.t, 0) && near(f.nav.b, f.vh), `the fullscreen panel is ${f.nav.t}–${f.nav.b}, not the viewport 0–${f.vh}`, f.nav);
          must(f.navPos === 'fixed', `the fullscreen panel is position: ${f.navPos}`);
        }
        must(f.burgerUnder, 'the control that closes the menu is not under its own centre point', f.burger);
      });

      await run(`${route} (${mode}) menu opened after the scroll: the panel scrolls to its last link`, async () => {
        must(f.open && f.navDisplay !== 'none', `the menu is not shown (open ${f.open}, display ${f.navDisplay})`);
        must(f.navScrollH > f.navClientH + 1, `the fixture menu does not overflow its panel (${f.navScrollH} in ${f.navClientH}) — it measures nothing`);
        must(!f.lastUnder, 'the last link is already reachable before scrolling — the fixture measures nothing');
        await navToEnd(pg);
        const g = await facts(pg);
        await shot(pg, engine, `${mode}-sticky-scrolled-open-menu-end`);
        must(g.navScrollTop > 0, 'the panel did not scroll', g);
        must(g.last.b <= g.nav.b + 0.5 && g.last.b <= g.vh + 0.5, `the last link's bottom is at ${g.last.b}; panel bottom ${g.nav.b}, viewport ${g.vh}`);
        must(g.lastUnder, 'scrolled to its end, the last link is not under its own centre point', g.last);
        must(near(g.y, closed.y) && near(g.header.t, 0), `scrolling the panel moved the page or the header (scrollY ${g.y}, header top ${g.header.t})`);
      });

      await run(`${route} (${mode}) closed again: the header is still at top 0 where the page was`, async () => {
        must(f.open, 'the menu never opened, so closing it measures nothing');
        const g0 = await facts(pg);
        await clickBurger(pg, g0);
        const g = await facts(pg);
        must(!g.open, 'the second click did not close the menu', g);
        must(g.bodyOverflow !== 'hidden', `<body> is still overflow ${g.bodyOverflow}`);
        must(near(g.y, closed.y), `the page is at scrollY ${g.y}, was ${closed.y}`);
        must(g.headerPos === 'sticky' && near(g.header.t, 0), `the header is ${g.headerPos} at top ${g.header.t}`);
      });
    }

    // A page without header-sticky: the header leaves with the page, in both modes, as before.
    for (const [route, mode] of [['/plain/', 'hamburger'], ['/full-plain/', 'fullscreen']]) {
      await run(`${route} (${mode}, no header-sticky) scrolled ${SCROLL}: the header scrolled away with the page`, async () => {
        await pg.goto(origin + route, { waitUntil: 'load' });
        let f = await facts(pg);
        must(f.headerPos === (mode === 'hamburger' ? 'relative' : 'static'), `at rest the header is position: ${f.headerPos}`);
        await scrollTo(pg, SCROLL);
        f = await facts(pg);
        must(near(f.y, SCROLL) && near(f.header.t, -SCROLL), `the header's top is ${f.header.t} at scrollY ${f.y}`);
      });
    }

    // An overlay header on a header-sticky site. The rule this change edits never applied to it
    // (`:not(.rf-header--overlay)`), so its position must not depend on the menu's mode.
    await run('/overlay/ and /overlay-full/ (overlay header, header-sticky): the same position in both menu modes, before and after the scroll', async () => {
      const seen = [];
      for (const route of ['/overlay/', '/overlay-full/']) {
        await pg.goto(origin + route, { waitUntil: 'load' });
        let f = await facts(pg);
        must(f.headerOverlay, `${route}: the header is not an overlay header — the fixture measures nothing`);
        const rest = { pos: f.headerPos, top: f.header.t };
        await scrollTo(pg, SCROLL);
        f = await facts(pg);
        seen.push({ route, rest, scrolled: { pos: f.headerPos, top: f.header.t } });
      }
      console.log(`       measured: ${JSON.stringify(seen)}`);
      must(JSON.stringify(seen[0].rest) === JSON.stringify(seen[1].rest) && JSON.stringify(seen[0].scrolled) === JSON.stringify(seen[1].scrolled),
        'the overlay header differs between the two menu modes', seen);
      must(seen[0].rest.pos === 'sticky' && near(seen[0].scrolled.top, 0), 'the overlay header on a header-sticky site is no longer sticky at top 0', seen[0]);
    });

    if (errors.length) failures.push(`${tag}: page errors — ${errors.join(' | ')}`);
    await ctx.close();
  }

  // ── 2 · the language bar, offered to a visitor whose browser asks for the other language ────
  {
    const { ctx, pg, errors } = await open('ja-JP');

    for (const [route, what] of [['/', 'no bleedblend'], ['/bleed/', 'bleedblend']]) {
      await run(`${route} (header-sticky, ${what}): the language bar scrolls away and the header stays at top 0`, async () => {
        await pg.goto(origin + route, { waitUntil: 'load' });
        await frames(pg);
        let f = await facts(pg);
        await shot(pg, engine, `lingo-bar-sticky-${what.replace(' ', '-')}-top`);
        must(f.bar, 'the language bar is not shown — the fixture measures nothing', { barPos: f.barPos });
        must(f.barZ === '50', `the bar's z-index is ${f.barZ}, not 50`);
        must(near(f.bar.t, 0), `at the top of the page the bar's top is ${f.bar.t}, not 0`);
        must(near(f.header.t, f.bar.b), `at the top of the page the header's top (${f.header.t}) is not the bar's bottom edge (${f.bar.b}) — one covers the other`);
        must(f.headerUnder, 'at the top of the page the point at the header\'s centre is not the header');
        must(f.barPos === 'relative', `the bar is position: ${f.barPos}, not relative`);
        const barH = f.bar.h;
        await scrollTo(pg, SCROLL);
        f = await facts(pg);
        await shot(pg, engine, `lingo-bar-sticky-${what.replace(' ', '-')}-scrolled`);
        must(f.bar && f.bar.b < 0, `after the scroll the bar's bottom is at ${f.bar && f.bar.b} — it is still on screen`, f.bar);
        must(near(f.bar.t, -SCROLL), `the bar's top is ${f.bar.t} at scrollY ${f.y} — it did not scroll with the page`);
        must(f.headerPos === 'sticky' && near(f.header.t, 0), `the header is ${f.headerPos} at top ${f.header.t}, not sticky at 0`);
        must(f.headerUnder && f.burgerUnder, 'the header or its menu control is not under its own centre point', { header: f.header, burger: f.burger });
        console.log(`       measured: bar ${barH}px, header ${f.header.h}px; after the scroll bar top ${f.bar.t}, header top ${f.header.t}`);
      });
    }

    for (const [route, what] of [['/plain/', 'no bleedblend'], ['/bleed-plain/', 'bleedblend']]) {
      await run(`${route} (no header-sticky, ${what}): the language bar is still sticky at top 0`, async () => {
        await pg.goto(origin + route, { waitUntil: 'load' });
        await frames(pg);
        let f = await facts(pg);
        must(f.bar, 'the language bar is not shown — the fixture measures nothing', { barPos: f.barPos });
        must(f.barPos === 'sticky' && f.barZ === '50', `the bar is position: ${f.barPos}, z-index ${f.barZ}`);
        await scrollTo(pg, SCROLL);
        f = await facts(pg);
        must(f.bar && near(f.bar.t, 0), `after the scroll the bar's top is ${f.bar && f.bar.t}, not 0`);
        must(near(f.header.t, -SCROLL + f.bar.h), `the header's top is ${f.header.t} at scrollY ${f.y}`);
      });
    }

    if (errors.length) failures.push(`${tag}: page errors — ${errors.join(' | ')}`);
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
} catch (e) { fatal = e; } finally {
  server.close(); rmSync(FIX, { recursive: true, force: true });
}
for (const u of unlaunched) console.log(`  not run: ${u}`);
if (fatal) { console.error(fatal); process.exit(1); }
if (!ran.length) { console.error('header-sticky-phone smoke: no engine launched'); process.exit(1); }
console.log(`header-sticky-phone smoke: ${cases - failures.length}/${cases} cases passed (${ran.join(', ')})`);
if (failures.length) { for (const f of failures) console.error(`  ✗ ${f}`); process.exit(1); }
console.log(`header-sticky-phone smoke: ok (${ran.join(', ')})`);
