#!/usr/bin/env node
// `header-sticky: true` keeps the header in place on a long page — measured in a real browser.
//
//   PLAYWRIGHT=/path/to/node_modules/playwright/index.js \
//     node packages/sitetile/real-render/header-sticky.smoke.mjs --tile <checkout> [--engine chromium|webkit]
//
// 🩸 The header was `position: sticky` and still scrolled away after one screen. Sticky positioning
// only holds inside the element's containing block, which for the header is <body> — and base
// had `html, body { height: 100%; }`, so <body> was exactly one viewport tall however long the page
// was; everything below it was overflow. Measured on a site with header-sticky at 1280×860 after a
// 2500px scroll: header top -1729, html and body both 860px tall, the document several thousand.
// Removing the site's own styles changed nothing; it was base. Measured here, at 1280×860 and 390×844:
//   · a long page with header-sticky: scrolled 2500px, and scrolled to the very end, the header's
//     top is 0 and the point at its centre is the header (it is on screen, not under something);
//   · the same page without header-sticky: the header scrolls away exactly as far as the page did;
//   · a short page, with and without header-sticky: the footer's bottom is the viewport's bottom and
//     the page does not scroll (the "footer at the bottom of a short page" the flex body is for);
//   · a short page in the sidebar layout: the two-column shell still fills the main area
//     (`.st-sidebar-layout { min-height: 100% }` resolves against it);
//   · the root box is still one viewport tall, because a background a theme puts on <body> is
//     painted on the canvas and sized and positioned against that box.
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
const FIX = path.join(TILE, 'packages/sitetile/.smoke-header-sticky');
const DIST = path.join(FIX, 'dist');

// Long enough to be several screens at both widths, so a 2500px scroll is well inside it.
const PARA = 'A paragraph long enough to wrap at every width this smoke measures, so the page grows tall. '.repeat(4);
const LONG = Array.from({ length: 24 }, (_, i) => `## Section ${i + 1}\n%% sitetile: prose %%\n${PARA}\n\n${PARA}\n`).join('\n');
const SHORT = '## Short\n%% sitetile: prose %%\nOne line.\n';
// A nav, kept inline at every width (`nav-mobile: none`), so the header is an ordinary header row.
const page = (slug, fm, body) => writeFileSync(path.join(FIX, 'content', slug + '.md'),
  `---\nsitetile-page: ${slug}\ntitle: ${slug}\nlang: en-US\nnav-mobile: none\nnav: |\n  Home=/ | About=/about\n${fm}---\n\n${body}`);

// A sibling of astro/ at the same depth (the config's aliases are relative to its own location).
rmSync(FIX, { recursive: true, force: true });
cpSync(ASTRO, FIX, { recursive: true, filter: (s) => !/[\\/](node_modules|\.astro|dist-[^\\/]+|\.smoke-[^\\/]+)(?:[\\/]|$)/.test(s) });
symlinkSync(path.join(ASTRO, 'node_modules'), path.join(FIX, 'node_modules'), 'dir');
rmSync(path.join(FIX, 'content'), { recursive: true, force: true });
rmSync(path.join(FIX, 'blog'), { recursive: true, force: true });
mkdirSync(path.join(FIX, 'content'), { recursive: true });
mkdirSync(path.join(FIX, 'blog'), { recursive: true });
writeFileSync(path.join(FIX, 'content/_site.md'), '---\nsitetile-page: _site\ntitle: Header sticky site\nlang: en-US\nfooter: Footer text\n---\n');
page('home', 'header-sticky: true\n', LONG);
page('plain', '', LONG);
page('short', 'header-sticky: true\n', SHORT);
page('short-plain', '', SHORT);
page('sidebar-short', 'layout: sidebar\nsidebar-nav: Links;One=/;Two=/about\n', SHORT);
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
const ei = argv.indexOf('--engine');
const ENGINES = ei >= 0 ? [argv[ei + 1]] : ['chromium', 'webkit'];
const ran = [], unlaunched = [];
let failed = null;
const near = (a, b) => Math.abs(a - b) <= 0.5;

// Scroll the document and wait for two frames, so the sticky offset has been applied when we read it.
const scrollTo = (pg, y) => pg.evaluate((to) => new Promise((done) => {
  window.scrollTo(0, to === 'end' ? document.documentElement.scrollHeight : to);
  requestAnimationFrame(() => requestAnimationFrame(() => done()));
}), y);
const facts = (pg) => pg.evaluate(() => {
  const box = (s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { t: r.top, b: r.bottom, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; };
  const header = document.querySelector('.rf-header');
  const h = box('.rf-header');
  const hit = document.elementFromPoint(h.cx, Math.max(0, Math.min(innerHeight - 1, h.cy)));
  return {
    y: scrollY, vh: innerHeight, scrollH: document.documentElement.scrollHeight,
    html: box('html'), body: box('body'), header: h, main: box('.rf-main'), footer: box('.rf-footer'),
    sidebarLayout: box('.st-sidebar-layout'),
    headerHit: !!hit && header.contains(hit), hit: hit && (hit.tagName + '.' + hit.className),
    position: getComputedStyle(header).position,
  };
});

async function measure(browser, engine) {
  for (const viewport of [{ width: 1280, height: 860 }, { width: 390, height: 844 }]) {
    const vp = `${viewport.width}×${viewport.height} [${engine}]`;
    const ctx = await browser.newContext({ viewport, reducedMotion: 'reduce' });
    const pg = await ctx.newPage();
    const errors = [];
    pg.on('pageerror', (e) => errors.push(String(e.message || e)));

    // 1 · header-sticky, long page: the header stays at the top, on screen, however far you go.
    await pg.goto(origin + '/', { waitUntil: 'load' });
    let f = await facts(pg);
    assert.equal(f.position, 'sticky', `/ @ ${vp}: header-sticky did not make the header sticky — ${JSON.stringify(f)}`);
    assert.ok(f.scrollH > 2500 + f.vh * 2, `/ @ ${vp}: the fixture page is not long enough to measure (${f.scrollH}px)`);
    assert.ok(near(f.html.h, f.vh), `/ @ ${vp}: the root box is ${f.html.h}px, not one viewport (${f.vh}px) — a body background's canvas paint would move — ${JSON.stringify(f)}`);
    for (const to of [2500, 'end']) {
      await scrollTo(pg, to);
      f = await facts(pg);
      const where = `/ @ ${vp}, scrolled to ${to} (scrollY ${f.y})`;
      assert.ok(f.y >= 2500, `${where}: the page did not scroll — ${JSON.stringify(f)}`);
      assert.ok(near(f.header.t, 0), `${where}: the sticky header's top is ${f.header.t}, not 0 (body ${f.body.h}px tall in a ${f.scrollH}px document) — ${JSON.stringify(f)}`);
      assert.equal(f.headerHit, true, `${where}: the point at the header's centre is not the header (got ${f.hit})`);
    }
    console.log(`  / @ ${vp}: header top ${f.header.t} at scrollY ${f.y} of ${f.scrollH}`);

    // 2 · no header-sticky, the same long page: the header scrolls away with the page, as before.
    await pg.goto(origin + '/plain/', { waitUntil: 'load' });
    await scrollTo(pg, 2500);
    f = await facts(pg);
    assert.notEqual(f.position, 'sticky', `/plain/ @ ${vp}: a page without header-sticky has a sticky header`);
    assert.ok(near(f.y, 2500) && near(f.header.t, -2500), `/plain/ @ ${vp}: the header did not scroll away with the page (top ${f.header.t} at scrollY ${f.y})`);
    console.log(`  /plain/ @ ${vp}: header top ${f.header.t} at scrollY ${f.y}`);

    // 3 · short pages: the footer sits at the bottom of the viewport and nothing scrolls.
    for (const route of ['/short/', '/short-plain/', '/sidebar-short/']) {
      await pg.goto(origin + route, { waitUntil: 'load' });
      f = await facts(pg);
      const where = `${route} @ ${vp}`;
      assert.ok(near(f.scrollH, f.vh), `${where}: a short page scrolls (${f.scrollH}px in a ${f.vh}px viewport) — ${JSON.stringify(f)}`);
      assert.ok(near(f.footer.b, f.vh), `${where}: the footer's bottom is at ${f.footer.b}, not the viewport's bottom (${f.vh}) — ${JSON.stringify(f)}`);
      assert.ok(near(f.body.h, f.vh), `${where}: the body is ${f.body.h}px on a short page, not one viewport (${f.vh}px)`);
      if (f.sidebarLayout) {
        assert.ok(near(f.sidebarLayout.h, f.main.h), `${where}: the sidebar layout is ${f.sidebarLayout.h}px, not the main area's ${f.main.h}px — ${JSON.stringify(f)}`);
      }
      console.log(`  ${where}: footer bottom ${f.footer.b} of ${f.vh}${f.sidebarLayout ? `, sidebar layout ${f.sidebarLayout.h}/${f.main.h}` : ''}`);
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
} catch (e) { failed = e; } finally {
  server.close(); rmSync(FIX, { recursive: true, force: true });
}
for (const u of unlaunched) console.log(`  not run: ${u}`);
if (failed) { console.error(failed); process.exit(1); }
if (!ran.length) { console.error('header-sticky smoke: no engine launched'); process.exit(1); }
console.log(`header-sticky smoke: ok (${ran.join(', ')})`);
