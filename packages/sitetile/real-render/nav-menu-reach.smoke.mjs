#!/usr/bin/env node
// Every row of the open phone menu can be reached, in both `nav-mobile` modes, whatever sits above
// the header — measured in a real browser.
//
//   PLAYWRIGHT=/path/to/node_modules/playwright/index.js \
//     node packages/sitetile/real-render/nav-menu-reach.smoke.mjs --tile <checkout> \
//       [--engine chromium|webkit] [--shots <dir>]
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
//     row is, with about one row (44px) free under it;
//   · at no scroll position is a row the element under a point of the header's row (fullscreen);
//   · three rows in fullscreen stay centred on the screen;
//   · a bar that goes away while the menu is open, or that has scrolled away under a sticky header,
//     is no longer counted.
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
const ASTRO = path.join(TILE, 'packages/sitetile/astro');
const FIX = path.join(TILE, 'packages/sitetile/.smoke-nav-menu-reach');
const DIST = path.join(FIX, 'dist');

const PARA = 'A paragraph long enough to wrap at every width this smoke measures, so the page grows tall. '.repeat(4);
const BODY = Array.from({ length: 8 }, (_, i) => `## Section ${i + 1}\n%% sitetile: prose %%\n${PARA}\n\n${PARA}\n`).join('\n');
const nav = (n) => Array.from({ length: n }, (_, i) => `Page ${i + 1} /p${i + 1}`).join(' | ');
const write = (rel, fm) => {
  const slug = path.basename(rel);
  writeFileSync(path.join(FIX, 'content', rel + '.md'), `---\nsitetile-page: ${slug === 'ja-jp' ? 'home' : slug}\ntitle: ${slug}\n${fm}---\n\n${BODY}`);
};
// Both languages for every page, so a visitor whose browser asks for the other one gets the bar.
const page = (slug, fm) => { write(slug, fm); write(slug === 'home' ? 'ja-jp' : `ja-jp/${slug}`, fm); };

// A sibling of astro/ at the same depth (the config's aliases are relative to its own location).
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

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  let f = path.join(DIST, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!existsSync(f) || !path.extname(f)) f = existsSync(path.join(f, 'index.html')) ? path.join(f, 'index.html') : f;
  if (!existsSync(f)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
  res.end(readFileSync(f));
});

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

const failures = [], ran = [], unlaunched = [];
let cases = 0;

async function measure(browser, engine) {
  const shot = async (pg, name) => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    await pg.screenshot({ path: path.join(SHOTS, `${name}.${engine}.png`) });
  };
  const run = async (name, locale, route, fn) => {
    cases += 1;
    const ctx = await browser.newContext({ viewport: VIEW, locale, reducedMotion: 'reduce', hasTouch: true, isMobile: true });
    try {
      const pg = await ctx.newPage();
      const errors = [];
      pg.on('pageerror', (e) => errors.push(String(e.message || e)));
      await pg.goto(origin + route, { waitUntil: 'load' });
      await frames(pg);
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
    want(free >= ROW - 1 && free <= ROW * 1.5, `${free}px are free under the last row, not about ${ROW}`);
    must(!wrong.length, wrong.join('; '));
    return f;
  };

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
    });
  }

  await run('dropdown, 3 rows: the panel is only as tall as its rows', 'en-US', '/few/', async (pg) => {
    const f = await openMenu(pg);
    await shot(pg, 'dropdown-3');
    must(near(f.panel.t, f.header.b) && f.scrollMax <= 0 && f.firstUnder && f.lastUnder, 'the short dropdown is wrong', f);
    must(near(f.panel.b - f.last.b, ROW, 3), `${f.panel.b - f.last.b}px under the last row, not about ${ROW}`);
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

let fatal = null, origin = '';
try {
  execFileSync('npx', ['astro', 'build', '--outDir', DIST], { cwd: FIX, stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, SITE_ID: 'smoke-site', PLATFORM_ORIGIN: 'https://feelreef.com' } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${server.address().port}`;
  const pw = await import(process.env.PLAYWRIGHT || 'playwright');
  for (const engine of arg('--engine') ? [arg('--engine')] : ['chromium', 'webkit']) {
    let browser;
    try { browser = await (pw[engine] ?? pw.default?.[engine]).launch(); } catch (e) { unlaunched.push(`${engine} (${String(e.message).split('\n')[0]})`); continue; }
    try { await measure(browser, engine); } finally { await browser.close(); }
    ran.push(engine);
  }
} catch (e) { fatal = e; } finally {
  server.close(); rmSync(FIX, { recursive: true, force: true });
}
for (const u of unlaunched) console.log(`  not run: ${u}`);
if (fatal) { console.error(fatal); process.exit(1); }
if (!ran.length) { console.error('nav-menu-reach smoke: no engine launched'); process.exit(1); }
console.log(`nav-menu-reach smoke: ${cases - failures.length}/${cases} cases passed (${ran.join(', ')})`);
if (failures.length) { for (const f of failures) console.error(`  ✗ ${f}`); process.exit(1); }
console.log(`nav-menu-reach smoke: ok (${ran.join(', ')})`);
