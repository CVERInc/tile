#!/usr/bin/env node
// The pagetile reader under Reduce Motion: a page change the reader makes lands at once — measured in
// a real browser, frame by frame.
//
//   PLAYWRIGHT=/path/to/node_modules/playwright/index.js \
//     node packages/sitetile/real-render/pagetile-turn-calm.smoke.mjs --tile <checkout>
//
// 🩸 With `prefers-reduced-motion: reduce` the 3D turn was already off, and what took its place was a
// smooth horizontal slide of the whole track: scrollLeft travelled from one page to the next over
// half a second or more. Two things made it: the reader asking for `behavior: 'smooth'`, and the
// track's own CSS `scroll-behavior: smooth`, which turns even an `auto` move into a glide. No unit
// test sees the second, so this samples the track's scrollLeft on every animation frame around one
// move and looks at the values it passed through:
//  - Reduce Motion: only the place it left and the place it landed, never a value in between; for an
//    edge click or tap, ArrowRight, the Next button, a thumbnail, the next-chapter panel and the
//    position restored on opening, on a desktop spread and on a phone's single page;
//  - no Reduce Motion, on a book whose turn is a slide: values in between ARE seen. That is the same
//    sampler looking at motion, so the first half can fail; and it is the slide staying as it was.
// The thumbnail strip is sampled the same way, on its own scrollLeft, through a move that re-centres it
// (the book has enough pages for the strip to overflow):
//  - paged mode, Reduce Motion: the strip lands at once; motion allowed: values in between are seen;
//  - scroll mode, Reduce Motion: values in between are still seen. Scroll mode is outside this change,
//    its strip and its page jumps included, so this is the check that it stayed as it was.
// A finger's swipe is the browser's own scrolling and is not looked at here (pagetile-turn-swipe).
import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync, symlinkSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const argv = process.argv.slice(2);
const ti = argv.indexOf('--tile');
const TILE = path.resolve(ti >= 0 ? argv[ti + 1] : path.join(path.dirname(fileURLToPath(import.meta.url)), '../../..'));
const ASTRO = path.join(TILE, 'packages/sitetile/astro');
const FIX = path.join(TILE, 'packages/sitetile/.smoke-pagetile-turn-calm');
const DIST = path.join(FIX, 'dist');

// An RGB PNG of w×h, tinted per page so a screenshot tells the pages apart.
function png(w, h, tint) {
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const gx = Math.floor(x * 4 / w), gy = Math.floor(y * 4 / h), o = y * (w * 3 + 1) + 1 + x * 3;
    raw[o] = (40 + gx * 50 + tint * 23) % 256; raw[o + 1] = 40 + gy * 50; raw[o + 2] = (gx + gy) % 2 ? 200 : 60;
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// A comic: chapter 1 has 41 portrait pages, each its own file — the lone cover (idx 0) and the pairs
// (1,2)(3,4)…(39,40); that many so the thumbnail strip overflows at both widths. Chapter 2 exists so
// chapter 1 ends in the next-chapter panel.
const N = 41;
const BOOK = `---
pagetile-book: true
title: Turn Book
---

# Turns
${Array.from({ length: N }, (_, i) => `\n## Page ${i + 1}\n![[pagetile/tb/p${i + 1}.png]]\n`).join('')}
# After

## After 1
![[pagetile/tb/a1.png]]
`;

rmSync(FIX, { recursive: true, force: true });
cpSync(ASTRO, FIX, { recursive: true, filter: (s) => !/[\\/](node_modules|\.astro|dist-[^\\/]+|\.smoke-[^\\/]+|pagetile)(?:[\\/]|$)/.test(s) });
symlinkSync(path.join(ASTRO, 'node_modules'), path.join(FIX, 'node_modules'), 'dir');
mkdirSync(path.join(FIX, 'pagetile'), { recursive: true });
writeFileSync(path.join(FIX, 'pagetile/turns.book.md'), BOOK);
mkdirSync(path.join(FIX, 'public/pagetile/tb'), { recursive: true });
for (let i = 1; i <= N; i++) writeFileSync(path.join(FIX, `public/pagetile/tb/p${i}.png`), png(600, 900, i));
writeFileSync(path.join(FIX, 'public/pagetile/tb/a1.png'), png(600, 900, 0));
execFileSync('npx', ['astro', 'build', '--outDir', DIST], { cwd: FIX, stdio: 'inherit',
  env: { ...process.env, SITE_ID: 'smoke-site', PLATFORM_ORIGIN: 'https://feelreef.com' } });

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let f = path.join(DIST, p);
  if (!existsSync(f) || !path.extname(f)) f = existsSync(path.join(f, 'index.html')) ? path.join(f, 'index.html') : f;
  if (!existsSync(f)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
  res.end(readFileSync(f));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
const CH1 = origin + '/preview/c1-turns/';

const pw = await import(process.env.PLAYWRIGHT || 'playwright');
const chromium = pw.chromium ?? pw.default?.chromium;
const browser = await chromium.launch();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const DESKTOP = { viewport: { width: 1280, height: 800 } };
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };

// Records every scrollLeft the track shows (seen) and every scrollLeft the thumbnail strip shows
// (strip), one sample per animation frame, from before the page's own scripts run (so the position
// restored on opening is seen too). __calm.mark() starts a new run.
const SAMPLER = () => {
  const c = window.__calm = { seen: [], strip: [], mark() { c.seen = []; c.strip = []; } };
  const tick = () => {
    const t = document.querySelector('.ptr-track');
    if (t) { const v = Math.round(t.scrollLeft); if (c.seen[c.seen.length - 1] !== v) c.seen.push(v); }
    const s = document.querySelector('.ptr-scrub');
    if (s) { const v = Math.round(s.scrollLeft); if (c.strip[c.strip.length - 1] !== v) c.strip.push(v); }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};
// turn: 'slide' serves the same book with the author's slide turn (data-turn="slide"), where a move
// with motion allowed is a slide of the track and not a leaf turning over a track that jumps.
async function open(opts, spread, motion, { turn = 'flip', hash = '' } = {}) {
  const ctx = await browser.newContext({ ...opts, reducedMotion: motion });
  const pg = await ctx.newPage();
  const errors = [];
  pg.on('pageerror', (e) => errors.push(String(e.message || e)));
  if (turn === 'slide') {
    await pg.route(CH1, async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, body: (await res.text()).replace(/class="ptr(?=[ "])/, 'data-turn="slide" class="ptr') });
    });
  }
  await pg.addInitScript(SAMPLER);
  await pg.goto(CH1 + hash, { waitUntil: 'load' });
  if ((await pg.getAttribute('.ptr', 'data-spread')) !== spread) { await pg.click('[data-act="spread"]'); }
  assert.equal(await pg.getAttribute('.ptr', 'data-spread'), spread, `spread ${spread} could not be set`);
  assert.equal(await pg.getAttribute('.ptr', 'data-turn'), turn, `the book's turn is not ${turn}`);
  assert.equal(await pg.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), motion === 'reduce', 'the browser does not report the motion setting asked for');
  return { ctx, pg, errors };
}
const progress = (pg) => pg.evaluate(() => parseInt(document.querySelector('.ptr-progress').textContent, 10));
// Until the reader shows `page` (1-based; or one of [from, to]) and the track, the thumbnail strip and the document have
// stopped moving; polled, not a guessed delay.
async function settle(pg, page, where = '') {
  const ok = await pg.evaluate(async (page) => {
    const t = document.querySelector('.ptr-track'), s = document.querySelector('.ptr-scrub'), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    for (let i = 0, last = '', still = 0; i < 100; i++, await sleep(80)) {
      const p = parseInt(document.querySelector('.ptr-progress').textContent, 10);
      const at = [t.scrollLeft, s.scrollLeft, window.scrollY].join();
      still = at === last ? still + 1 : 0;
      if ((page.length ? p >= page[0] && p <= page[1] : p === page) && still >= 3 && !document.querySelector('.ptr-turn:not(.ptr-peek)')) return true;
      last = at;
    }
    return false;
  }, page);
  assert.ok(ok, `${where}: the reader never came to rest on page ${page} (shows ${await progress(pg)})`);
}
const stageMid = (pg) => pg.evaluate(() => { const r = document.querySelector('.ptr-stage').getBoundingClientRect(); return { left: r.left, right: r.right, y: r.top + r.height / 2, w: r.width }; });
// One move by `how`, sampled: the scrollLeft values the track showed from just before it to rest
// (the strip's are read afterwards with stripSeen). A thumbnail is clicked from inside the page: a
// driver's click would first scroll the strip to the thumbnail itself, and that is not the reader's move.
async function move(pg, how, opts, expectPage, where) {
  const s = await stageMid(pg);
  await pg.mouse.move(s.left + s.w / 2, 2);   // off the pages: nothing lifted, nothing hovered
  await sleep(900);                           // past the reader's own quiet time after the last move
  await pg.evaluate(() => window.__calm.mark());
  await sleep(60);                            // at least one frame at the place it leaves
  if (how === 'key') await pg.keyboard.press('ArrowRight');
  else if (how === 'button') await pg.click('[data-act="next"]');
  else if (how === 'edge') { if (opts.hasTouch) await pg.touchscreen.tap(s.right - 20, s.y); else await pg.mouse.click(s.right - 30, s.y); }
  else if (how.startsWith('thumb:')) await pg.evaluate((i) => document.querySelector(`.ptr-thumb[data-idx="${i}"]`).click(), how.slice(6));
  await settle(pg, expectPage, `${where}, ${how}`);
  return pg.evaluate(() => window.__calm.seen.slice());
}
const stripSeen = (pg) => pg.evaluate(() => window.__calm.strip.slice());
// The strip can only show a move if its thumbnails do not all fit.
const stripRoom = (pg) => pg.evaluate(() => { const s = document.querySelector('.ptr-scrub'); return s.scrollWidth - s.clientWidth; });
// seen = [from, …, to]. What lies strictly between the two ends, in value.
const between = (seen) => { const a = seen[0], b = seen[seen.length - 1], lo = Math.min(a, b) + 1, hi = Math.max(a, b) - 1; return seen.filter((v) => v >= lo && v <= hi); };
const show = (seen) => (seen.length > 8 ? [...seen.slice(0, 4), '…', ...seen.slice(-2)] : seen).join(' → ') + ` (${seen.length} values)`;

let failed = null;
const results = [];
const check = (cond, msg) => { results.push((cond ? 'ok   ' : 'FAIL ') + msg); if (!cond) failed ??= new Error(msg); };
const LAYOUTS = [['desktop 1280×800 spread on', DESKTOP, 'on', 2], ['phone 390×844 single page', PHONE, 'off', 1]];
try {
  for (const [vp, opts, spread, stepBy] of LAYOUTS) {
    // 1. Reduce Motion: every move the reader makes is one jump.
    {
      const where = `${vp}, Reduce Motion`;
      const { ctx, pg, errors } = await open(opts, spread, 'reduce');
      await settle(pg, 1, where);
      let page = 2;                                   // the cover opens onto page 2 either way
      for (const how of ['key', 'edge', 'button']) {
        const seen = await move(pg, how, opts, page, where);
        check(seen.length === 2, `${where}: ${how} moved the track in one jump, no value in between — ${show(seen)}`);
        page += stepBy;
      }
      {
        const seen = await move(pg, `thumb:${N - 1}`, opts, N, where);
        check(seen.length === 2, `${where}: a thumbnail moved the track in one jump — ${show(seen)}`);
        const strip = await stripSeen(pg), room = await stripRoom(pg);
        check(room > 100 && strip.length === 2 && strip[1] > strip[0], `${where}: the thumbnail strip (${room}px to scroll) re-centred in one jump — ${show(strip)}`);
      }
      {
        // past the last page: the next-chapter panel
        await sleep(900);
        await pg.evaluate(() => window.__calm.mark()); await sleep(60);
        await pg.keyboard.press('ArrowRight'); await sleep(1200);
        const seen = await pg.evaluate(() => window.__calm.seen.slice());
        check(seen.length === 2, `${where}: the next-chapter panel came in one jump — ${show(seen)}`);
      }
      check(errors.length === 0, `${where}: no page errors (${errors.join(' | ')})`);
      const hash = await pg.evaluate(() => '#' + document.querySelectorAll('.ptr-page')[6].dataset.page);
      await ctx.close();
      // the position restored on opening (a deep link to page 7)
      const again = await open(opts, spread, 'reduce', { hash });
      await settle(again.pg, 7, `${where}, opened at ${hash}`);
      const seen = await again.pg.evaluate(() => window.__calm.seen.slice());
      const mid = between(seen);
      check(seen[seen.length - 1] > 0 && mid.length === 0, `${where}: opened on page 7 without travelling there — ${show(seen)}`);
      await again.ctx.close();
    }
    // 2. Reduce Motion switched on while the page is open: the next move already jumps.
    {
      const where = `${vp}, Reduce Motion switched on while open`;
      const { ctx, pg } = await open(opts, spread, 'no-preference', { turn: 'slide' });
      await settle(pg, 1, where);
      await move(pg, 'key', opts, 2, where);
      await pg.emulateMedia({ reducedMotion: 'reduce' });
      const seen = await move(pg, 'key', opts, 2 + stepBy, where);
      check(seen.length === 2, `${where}: ArrowRight moved the track in one jump — ${show(seen)}`);
      await ctx.close();
    }
    // 3. The control: motion allowed, a book that slides. The same sampler sees the slide.
    {
      const where = `${vp}, motion allowed, slide turn`;
      const { ctx, pg, errors } = await open(opts, spread, 'no-preference', { turn: 'slide' });
      await settle(pg, 1, where);
      let page = 2;
      for (const how of ['key', 'edge', 'button']) {
        const seen = await move(pg, how, opts, page, where);
        check(between(seen).length >= 3, `${where}: ${how} still slides the track through values in between — ${show(seen)}`);
        page += stepBy;
      }
      {
        await move(pg, `thumb:${N - 1}`, opts, N, where);
        const strip = await stripSeen(pg);
        check(between(strip).length >= 3, `${where}: a thumbnail still slides the thumbnail strip through values in between — ${show(strip)}`);
      }
      check(errors.length === 0, `${where}: no page errors (${errors.join(' | ')})`);
      await ctx.close();
    }
    // 4. Scroll mode is not part of this: with Reduce Motion its thumbnail strip still slides, as before.
    {
      const where = `${vp}, scroll mode, Reduce Motion`;
      const { ctx, pg, errors } = await open(opts, spread, 'reduce');
      await settle(pg, 1, where);
      await pg.keyboard.press('v');
      assert.equal(await pg.getAttribute('.ptr', 'data-mode'), 'scroll', `${where}: scroll mode could not be set`);
      await settle(pg, 1, where);
      // Every picture loaded first, so the long document keeps its height while it is scrolled; then a
      // thumbnail some way along (setup, not measured; the strip is then mid-way, with room both ways), and from there one two pages on: a short jump of the
      // document, and the strip re-centres by two thumbnails.
      await pg.evaluate(async () => {
        const imgs = [...document.querySelectorAll('.ptr-page img')];
        for (const i of imgs) i.loading = 'eager';
        await Promise.all(imgs.map((i) => i.complete || new Promise((r) => { i.onload = i.onerror = r; })));
      });
      await settle(pg, 1, where);
      await move(pg, 'thumb:18', opts, [18, 20], where);
      await move(pg, 'thumb:20', opts, [20, 22], where);
      const strip = await stripSeen(pg), room = await stripRoom(pg);
      check(room > 100 && between(strip).length >= 4, `${where}: the thumbnail strip (${room}px to scroll) still slides through values in between, unchanged — ${show(strip)}`);
      check(errors.length === 0, `${where}: no page errors (${errors.join(' | ')})`);
      await ctx.close();
    }
  }
} catch (e) { results.push('FAIL ' + String(e.message || e)); failed ??= e; } finally {
  for (const r of results) console.log('  ' + r);
  await browser.close(); server.close(); rmSync(FIX, { recursive: true, force: true });
}
if (failed) { console.error(failed); process.exit(1); }
console.log('pagetile-turn-calm smoke: ok');
