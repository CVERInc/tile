#!/usr/bin/env node
// The pagetile reader's page turn and swipe, as a reader meets them — measured in a real browser.
//
//   PLAYWRIGHT=/path/to/node_modules/playwright/index.js \
//     node packages/sitetile/real-render/pagetile-turn-swipe.smoke.mjs --tile <checkout>
//
// 🩸 A live reader checked from outside after the page-turn shipped found two things no unit test could
// (they never load the reader's CSS, its lazy pictures or a pointer):
//  1. On a wide screen (two-page spread) NO forward turn ever turned: 0 of 7 fell back to the flat
//     slide. The next spread's pictures are <img loading="lazy"> beside the viewport in a horizontal
//     track, still unloaded when the reader turned to them, and a turn needs every page it draws
//     decoded. A single page on a phone turned, which is why the first checks passed.
//  2. A finger could not swipe the pages. The three tap zones are buttons laid over the whole stage,
//     siblings of the scrolling track, so whatever touched the page hit a button and never the
//     scroller. A sideways wheel, routed by the same hit-testing, did not move the track either.
// The assertions are what a reader would see: did the leaf turn (a .ptr-turn layer appeared), where
// did the reader land, what does a finger or wheel at a point on the page reach, and does it move.
// A slow picture must still slide, quickly; the phone's single-page turn must keep turning; the
// keyboard, the buttons, the edge taps and the next-chapter panel must keep working. With a mouse, a
// click turns the page it lands on, and the page under a resting mouse lifts (a .ptr-peek layer: a
// hint, never counted as a turn).
// Lives beside photobook-mat.smoke.mjs for the same reasons and runs from the same gated block.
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
const FIX = path.join(TILE, 'packages/sitetile/.smoke-pagetile-turn');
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

// A comic: chapter 1 has 9 portrait pages, each its own file — the lone cover (idx 0) and the pairs
// (1,2)(3,4)(5,6)(7,8). Chapter 2 exists so chapter 1 ends in the next-chapter panel.
const N = 9;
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

// Every turn layer the reader ever inserts is counted, whenever it appears; a lifted page is not a turn.
const COUNT_TURNS = () => {
  window.__turns = 0;
  new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.classList && n.classList.contains('ptr-turn') && !n.classList.contains('ptr-peek')) window.__turns++; })
    .observe(document, { childList: true, subtree: true });
};
const DESKTOP = { viewport: { width: 1280, height: 800 } };
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };

// slow: { 'p6.png': ms } holds those pictures back that long, as a slow network would.
async function open(opts, spread, slow = {}) {
  const ctx = await browser.newContext(opts);
  const pg = await ctx.newPage();
  const errors = [];
  pg.on('pageerror', (e) => errors.push(String(e.message || e)));
  for (const [name, ms] of Object.entries(slow)) {
    await pg.route('**/pagetile/tb/' + name, async (route) => { await sleep(ms); await route.continue(); });
  }
  await pg.addInitScript(COUNT_TURNS);
  await pg.goto(CH1, { waitUntil: 'load' });
  if ((await pg.getAttribute('.ptr', 'data-spread')) !== spread) await pg.click('[data-act="spread"]');
  assert.equal(await pg.getAttribute('.ptr', 'data-spread'), spread, `spread ${spread} could not be set`);
  assert.equal(await pg.getAttribute('.ptr', 'data-turn'), 'flip', 'the page-turn effect is not on by default');
  await settle(pg, 1);
  return { ctx, pg, errors };
}
const progress = (pg) => pg.evaluate(() => parseInt(document.querySelector('.ptr-progress').textContent, 10));
const turns = (pg) => pg.evaluate(() => window.__turns);
// Until the reader shows `page` (1-based) and the track has stopped moving; polled, not a guessed delay.
async function settle(pg, page, where = '') {
  const ok = await pg.evaluate(async (page) => {
    const t = document.querySelector('.ptr-track'), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    for (let i = 0, last = NaN; i < 100; i++, await sleep(80)) {
      const p = parseInt(document.querySelector('.ptr-progress').textContent, 10);
      if (p === page && t.scrollLeft === last && !document.querySelector('.ptr-turn:not(.ptr-peek)')) return true;
      last = t.scrollLeft;
    }
    return false;
  }, page);
  assert.ok(ok, `${where}: the reader never came to rest on page ${page} (shows ${await progress(pg)})`);
}
const stageMid = (pg) => pg.evaluate(() => { const r = document.querySelector('.ptr-stage').getBoundingClientRect(); return { left: r.left, right: r.right, y: r.top + r.height / 2, w: r.width }; });
// One forward turn by `how`; returns whether a leaf turned and the page it ended on.
async function forward(pg, how, expectPage, where) {
  const before = await turns(pg);
  const s = await stageMid(pg);
  if (how === 'key') await pg.keyboard.press('ArrowRight');
  else if (how === 'button') await pg.click('[data-act="next"]');
  else if (how === 'click-edge') await pg.mouse.click(s.right - 30, s.y);
  else if (how === 'tap-edge') await pg.touchscreen.tap(s.right - 20, s.y);
  else if (how === 'tab-enter') { await pg.focus('.ptr-tap-fwd'); await pg.keyboard.press('Enter'); }
  await sleep(700);   // longer than the reader's bounded wait for a picture (350 ms)
  const turned = (await turns(pg)) > before;
  await settle(pg, expectPage, `${where}, ${how}`);
  return turned;
}

let failed = null;
const results = [];
const check = (cond, msg) => { results.push((cond ? 'ok   ' : 'FAIL ') + msg); if (!cond) failed ??= new Error(msg); };
try {
  // 1. Desktop spread, a reader who reads each spread before turning: every forward turn turns.
  {
    const where = 'desktop 1280×800 spread on';
    const { ctx, pg, errors } = await open(DESKTOP, 'on');
    await pg.keyboard.press('ArrowRight');           // the cover opens: to pair (1,2)
    await sleep(700); await settle(pg, 2, where);
    check((await turns(pg)) === 1, `${where}: the cover turned`);
    // The reader itself asks for both neighbouring spreads on arrival, instead of leaving them to the
    // browser's lazy-load distance heuristic. Locally Chromium happened to fetch the adjacent pair; the
    // live check saw it still unloaded 4 s after the spread had settled.
    const lazyLeft = await pg.evaluate(() => [0, 1, 2, 3, 4].filter((i) => document.querySelectorAll('.ptr-page img')[i].loading === 'lazy'));
    check(lazyLeft.length === 0, `${where}: on pair (1,2), the cover and the next pair (3,4) are readied by the reader, not left lazy (still lazy: idx ${lazyLeft.join(',') || 'none'})`);
    const hows = ['key', 'button', 'click-edge'];
    let flipped = 0;
    for (let k = 0; k < hows.length; k++) {
      await sleep(1200);                              // reading the spread
      if (await forward(pg, hows[k], 4 + 2 * k, where)) flipped++;
    }
    check(flipped === hows.length, `${where}: ${flipped} of ${hows.length} forward spread turns turned (key, Next button, edge click)`);
    // and backward, which turned before too
    await sleep(800);
    const b0 = await turns(pg);
    await pg.keyboard.press('ArrowLeft'); await sleep(700); await settle(pg, 6, where);
    check((await turns(pg)) > b0, `${where}: a backward spread turn turned`);
    check(errors.length === 0, `${where}: no page errors (${errors.join(' | ')})`);
    await ctx.close();
  }
  // 2. Desktop spread, a fast reader: the next pair's pictures are still arriving (150 ms late) when
  //    the reader turns again. The turn waits for them, briefly, and turns.
  {
    const where = 'desktop spread, pictures 150 ms late, turned at once';
    const { ctx, pg, errors } = await open(DESKTOP, 'on', { 'p6.png': 150, 'p7.png': 150 });
    await pg.keyboard.press('ArrowRight'); await settle(pg, 2, where);
    await sleep(1200);
    await pg.keyboard.press('ArrowRight');           // (1,2) → (3,4)
    await sleep(50);
    const b0 = await turns(pg);
    await pg.keyboard.press('ArrowRight');           // (3,4) → (5,6) at once
    await sleep(700);
    check((await turns(pg)) > b0, `${where}: the turn onto pictures still arriving turned`);
    await settle(pg, 6, where);
    check(errors.length === 0, `${where}: no page errors (${errors.join(' | ')})`);
    await ctx.close();
  }
  // 3. A genuinely slow picture (5 s): the turn does not wait for it — it slides, within the bound.
  {
    const where = 'desktop spread, pictures 5 s late';
    const { ctx, pg, errors } = await open(DESKTOP, 'on', { 'p6.png': 5000, 'p7.png': 5000 });
    await pg.keyboard.press('ArrowRight'); await settle(pg, 2, where);
    await sleep(1200);
    await pg.keyboard.press('ArrowRight'); await settle(pg, 4, where);
    await sleep(300);
    const b0 = await turns(pg);
    const ms = await pg.evaluate(() => new Promise((res) => {
      const el = document.querySelector('.ptr-progress'), t0 = performance.now();
      const mo = new MutationObserver(() => { if (parseInt(el.textContent, 10) === 6) { mo.disconnect(); res(Math.round(performance.now() - t0)); } });
      mo.observe(el, { childList: true, characterData: true, subtree: true });
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      setTimeout(() => res(-1), 3000);
    }));
    check(ms >= 0 && ms <= 800, `${where}: the reader moved on to page 6 in ${ms} ms (bound 800)`);
    await sleep(700);
    check((await turns(pg)) === b0, `${where}: no leaf was drawn from a picture that had not arrived (slid instead)`);
    await settle(pg, 6, where);
    check(errors.length === 0, `${where}: no page errors (${errors.join(' | ')})`);
    await ctx.close();
  }
  // 4. Phone, single page: edge taps turn (as they did), centre tap toggles full screen, back edge goes back.
  {
    const where = 'phone 390×844 touch, single page';
    const { ctx, pg, errors } = await open(PHONE, 'off');
    let flipped = 0;
    for (let k = 0; k < 3; k++) { await sleep(900); if (await forward(pg, 'tap-edge', 2 + k, where)) flipped++; }
    check(flipped === 3, `${where}: ${flipped} of 3 right-edge taps turned the page`);
    const s = await stageMid(pg);
    await sleep(400);
    await pg.touchscreen.tap(s.left + 20, s.y); await sleep(700); await settle(pg, 3, where);
    check(true, `${where}: a left-edge tap went back to page 3`);
    await pg.touchscreen.tap(s.left + s.w / 2, s.y); await sleep(200);
    const imm = await pg.evaluate(() => document.body.classList.contains('ptr-immersive'));
    check(imm, `${where}: a centre tap entered full screen`);
    await pg.touchscreen.tap(s.left + s.w / 2, s.y); await sleep(200);
    check(!(await pg.evaluate(() => document.body.classList.contains('ptr-immersive'))), `${where}: a second centre tap left full screen`);
    check(errors.length === 0, `${where}: no page errors (${errors.join(' | ')})`);
    await ctx.close();
  }
  // 5. Swipe: what a finger reaches, and whether the track moves under a gesture.
  for (const [vp, opts, spread] of [['phone 390×844', PHONE, 'off'], ['desktop 1280×800', DESKTOP, 'on']]) {
    const where = `${vp} swipe`;
    const { ctx, pg, errors } = await open(opts, spread);
    const s = await stageMid(pg);
    // a finger anywhere on the page — edge, middle, other edge — lands on the scroller
    const hits = await pg.evaluate(({ xs, y }) => xs.map((x) => {
      const e = document.elementFromPoint(x, y);
      return { x: Math.round(x), track: !!(e && e.closest('.ptr-track')), hit: e ? (e.className || e.tagName) : null };
    }), { xs: [s.left + 12, s.left + s.w / 2, s.right - 12], y: s.y });
    check(hits.every((h) => h.track), `${where}: a point on the page hits the track at x = ${hits.map((h) => `${h.x} (${h.track ? 'track' : h.hit})`).join(', ')}`);
    // a sideways wheel / trackpad swipe over the middle of the page moves the track and the page.
    // After the reader's own position jump on load it ignores its page observer for 700 ms (on
    // purpose: the jump must not be overwritten); a reader does not swipe inside that, nor does this.
    await sleep(1000);
    await pg.mouse.move(s.left + s.w / 2, s.y);
    const sl0 = await pg.evaluate(() => document.querySelector('.ptr-track').scrollLeft);
    await pg.mouse.wheel(Math.round(s.w * 0.6), 0);
    await sleep(900);
    const sl1 = await pg.evaluate(() => document.querySelector('.ptr-track').scrollLeft);
    const p1 = await progress(pg);
    check(sl1 > sl0 + 10 && p1 > 1, `${where}: a sideways wheel over the page scrolled the track (scrollLeft ${sl0} → ${sl1}, page ${p1})`);
    check((await turns(pg)) === 0, `${where}: scrolling the track never plays a turn`);
    if (opts.hasTouch) {
      // a real touch drag, as CDP sends it: start on the right of the page, move left, lift
      await pg.evaluate(() => { const t = document.querySelector('.ptr-track'); t.style.scrollBehavior = 'auto'; });
      await sleep(600);
      const before = await pg.evaluate(() => document.querySelector('.ptr-track').scrollLeft);
      const cdp = await ctx.newCDPSession(pg);
      const y = Math.round(s.y), x0 = Math.round(s.right - 40), x1 = Math.round(s.left + 40);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y }] });
      for (let k = 1; k <= 12; k++) { await sleep(16); await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: Math.round(x0 + (x1 - x0) * k / 12), y }] }); }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await sleep(1000);
      const after = await pg.evaluate(() => document.querySelector('.ptr-track').scrollLeft);
      // Headless Chromium does turn this into a scroll of whatever the finger landed on: the track
      // here, a tap-zone button (no scroll at all) before. A fling's momentum and the snap under a real
      // finger are a real phone's to confirm.
      check(after >= before + s.w / 2, `${where}: a CDP touch drag right→left over the page scrolled the track (scrollLeft ${before} → ${after})`);
      await cdp.detach();
    }
    check(errors.length === 0, `${where}: no page errors (${errors.join(' | ')})`);
    await ctx.close();
  }
  // 6. The keyboard and the button paths, and the next-chapter panel's own link.
  {
    const where = 'desktop 1280×800 spread off, keyboard';
    const { ctx, pg, errors } = await open(DESKTOP, 'off');
    await sleep(600);
    await forward(pg, 'tab-enter', 2, where);   // settle() throws if it did not land on page 2
    check(true, `${where}: the focused "Next page" tap zone, pressed with Enter, moved to page 2`);
    await sleep(600);
    await pg.focus('.ptr-tap-back'); await pg.keyboard.press('Enter'); await sleep(700); await settle(pg, 1, where);
    check(true, `${where}: the focused "Previous page" tap zone, pressed with Enter, moved back to page 1`);
    await sleep(600); await forward(pg, 'key', 2, where);
    await sleep(600); await forward(pg, 'button', 3, where);
    check(true, `${where}: ArrowRight and the Next button each moved one page`);
    // to the last page, then past it: the next-chapter panel, whose link a click must still reach
    await pg.click(`.ptr-thumb[data-idx="${N - 1}"]`); await settle(pg, N, where);
    await pg.click('[data-act="next"]'); await sleep(1200);
    const cap = await pg.evaluate(() => {
      const a = document.querySelector('.ptr-endcap-go').getBoundingClientRect();
      const e = document.elementFromPoint(a.left + a.width / 2, a.top + a.height / 2);
      return { inLink: !!(e && e.closest('a.ptr-endcap')), x: a.left + a.width / 2, y: a.top + a.height / 2 };
    });
    check(cap.inLink, `${where}: the next-chapter panel's "Keep reading" is hit by a click`);
    check(errors.length === 0, `${where}: no page errors (${errors.join(' | ')})`);
    // (errors from here on are the navigation's own — the site's view transition reports a skipped
    // transition when a headless page navigates — not the reader's)
    const NEXT = /\/preview\/c2-after(?:[/#?]|$)/;
    await Promise.all([pg.waitForURL(NEXT, { timeout: 5000 }).catch(() => {}), pg.mouse.click(cap.x, cap.y)]);
    check(NEXT.test(pg.url()), `${where}: clicking it opened the next chapter (${pg.url().replace(origin, '')})`);
    await ctx.close();
  }
  // 7. A mouse: on the cover any point opens the book; the page under it lifts; the two sides of the
  //    spine turn their own way; the middle of the page is a page, not a full-screen switch.
  for (const spread of ['on', 'off']) {
    const where = `desktop 1280×800 spread ${spread}, mouse`;
    const { ctx, pg, errors } = await open(DESKTOP, spread);
    const s = await stageMid(pg), mid = s.left + s.w / 2, step = spread === 'on' ? 2 : 1;
    const full = () => pg.evaluate(() => document.body.classList.contains('ptr-immersive'));
    const click = async (x, page) => { await pg.mouse.click(x, s.y); await sleep(900); await settle(pg, page, `${where}, click at ${Math.round(x)}`); };
    await sleep(600);
    // the near half of the cover opens the book in a spread; one page at a time, the far half does
    await click(spread === 'on' ? mid - 40 : mid + 40, 2);
    check((await turns(pg)) === 1, `${where}: a click on the cover turned it`);
    await pg.mouse.move(mid + 60, s.y); await sleep(500);
    check(await pg.evaluate(() => { const l = document.querySelector('.ptr-peek .ptr-leaf'); return !!l && getComputedStyle(l).transform.startsWith('matrix3d'); }), `${where}: the page under the mouse lifted`);
    await click(mid + 60, 2 + step);
    await click(mid - 60, 2);
    check((await turns(pg)) === 3, `${where}: a click just right of the middle turned on, one just left turned back`);
    check(!(await full()), `${where}: no click on a page entered full screen`);
    await pg.mouse.move(s.left + s.w / 2, 2); await sleep(500);
    check(await pg.evaluate(() => !document.querySelector('.ptr-turn') && [...document.querySelectorAll('.ptr-page')].every((p) => !p.style.visibility)), `${where}: with the mouse gone, no layer and no hidden page is left`);
    await pg.keyboard.press('f'); check(await full(), `${where}: f enters full screen`);
    await pg.keyboard.press('f'); await pg.click('[data-act="immersive"]'); check(await full(), `${where}: so does the button`);
    check(errors.length === 0, `${where}: no page errors (${errors.join(' | ')})`);
    await ctx.close();
  }
} catch (e) { failed ??= e; } finally {
  for (const r of results) console.log('  ' + r);
  await browser.close(); server.close(); rmSync(FIX, { recursive: true, force: true });
}
if (failed) { console.error(failed); process.exit(1); }
console.log('pagetile-turn-swipe smoke: ok');
