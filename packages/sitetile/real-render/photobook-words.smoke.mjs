#!/usr/bin/env node
// the text under a photobook page's picture, in the built pagetile reader: HTML first, then a real browser.
//
//   PLAYWRIGHT=/path/to/node_modules/playwright/index.js \
//     node packages/sitetile/real-render/photobook-words.smoke.mjs --tile <checkout> [--shots <dir>]
//
// 🩸 What an author wrote under a photo was parsed, carried to the page and never drawn: only a flow
// page's text had an element. This looks at:
//  - the built HTML: each text is with its picture, escaped, without image markup; a page without text
//    has the markup it always had; and a comic with the same lines has none of it (a literal golden,
//    captured from the renderer before this text was shown);
//  - every layout (phone and desktop; scroll, one page, spread; no script): the text lies in its page's
//    box and its photo keeps its shape. On a mat page it is under the photo, on a full page along the
//    bottom edge over at most 40% of a photo that still fills the page;
//  - a turn, frozen at its start and its end, and a lifted page: each face carries its page's text in the
//    box, and scrolled to the line, it rests in.
// --shots writes a picture of each layout, light and dark, and of a turn half way.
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
const shotsAt = argv.indexOf('--shots');
const SHOTS = shotsAt >= 0 ? path.resolve(argv[shotsAt + 1]) : '';

// An RGB PNG of w×h: a 4×4 colour grid, so a screenshot shows which part of a photo is where.
function png(w, h) {
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const gx = Math.floor(x * 4 / w), gy = Math.floor(y * 4 / h), o = y * (w * 3 + 1) + 1 + x * 3;
    raw[o] = 40 + gx * 60; raw[o + 1] = 40 + gy * 60; raw[o + 2] = (gx + gy) % 2 ? 200 : 60;
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const SHORT = 'First light over the harbour.';
const LONG = Array.from({ length: 6 }, (_, i) => `Paragraph ${i + 1}. We walked along the sea wall until the lamps went out one after another, and nobody said anything for a long while.`).join('\n');
const CJK = '海からの風がまだ冷たい朝、わたしたちは防波堤の先まで歩いて、灯りがひとつずつ消えていくのを黙って見ていました。\n清晨的海風還很冷，我們沿著防波堤走到盡頭，看著燈一盞一盞熄滅，誰也沒有說話，直到第一班船離開港口，浪聲才又回到腳邊，太陽也終於從雲後面露出來。';
const TRICKY = '<b>Bold</b> & "quotes"\nkind: duo\n  ![[pagetile/pb/port.png]]\nSee ![inline](pagetile/pb/port.png) here\n[![linked](pagetile/pb/port.png)](https://example.com/)';

// In a spread (1,2) (3,4) (5,6) are pairs, 7 faces the blank sheet and 8 is the back cover.
const PAGES = [['Cover', 'land', SHORT], ['Mat long', 'port', LONG], ['Full long', 'land', LONG], ['Mat CJK', 'port', CJK], ['Full CJK', 'land', CJK],
  ['Mat bare', 'port', ''], ['Full bare', 'land', ''], ['Mat tricky', 'land', TRICKY, 'mat'], ['Back', 'land', SHORT]];
const book = (head, pages) => `---\npagetile-book: true\ntitle: Words\n${head}---\n\n# One\n${pages.map(([t, f, text, kind]) => `\n## ${t}\n${kind ? `kind: ${kind}\n` : ''}![[pagetile/pb/${f}.png]]\n${text}\n`).join('')}`;

// A site of its own per book: a sibling of astro/ at the same depth (the config's aliases are relative).
const dirs = [];
function build(name, text) {
  const fix = path.join(TILE, 'packages/sitetile/.smoke-photobook-words-' + name);
  dirs.push(fix);
  rmSync(fix, { recursive: true, force: true });
  cpSync(ASTRO, fix, { recursive: true, filter: (s) => !/[\\/](node_modules|\.astro|dist-[^\\/]+|\.smoke-[^\\/]+|pagetile)(?:[\\/]|$)/.test(s) });
  symlinkSync(path.join(ASTRO, 'node_modules'), path.join(fix, 'node_modules'), 'dir');
  mkdirSync(path.join(fix, 'pagetile'), { recursive: true });
  writeFileSync(path.join(fix, 'pagetile/words.book.md'), text);
  mkdirSync(path.join(fix, 'public/pagetile/pb'), { recursive: true });
  for (const [f, w, h] of [['land', 1500, 1000], ['port', 1000, 1500]]) writeFileSync(path.join(fix, `public/pagetile/pb/${f}.png`), png(w, h));
  execFileSync('npx', ['astro', 'build', '--outDir', path.join(fix, 'dist')], { cwd: fix, stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, SITE_ID: 'smoke-site', PLATFORM_ORIGIN: 'https://feelreef.com' } });
  return path.join(fix, 'dist');
}
const chapterHtml = (dist) => readFileSync(path.join(dist, 'preview/c1-one/index.html'), 'utf8');
// Astro's scope attribute is a hash; everything else in the markup is compared as built.
const figures = (html) => [...html.replace(/ data-astro-cid-[a-z0-9]+(?:="[^"]*")?/g, '').matchAll(/<figure class="ptr-page"[\s\S]*?<\/figure>/g)].map((m) => m[0]);
const escaped = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const near = (a, b, where, by = 1) => {
  assert.ok(a && b, `${where}: missing box (${JSON.stringify(a)}, ${JSON.stringify(b)})`);
  const d = Math.max(...['left', 'top', 'width', 'height'].map((k) => Math.abs(a[k] - b[k])));
  assert.ok(d <= by, `${where}: ${JSON.stringify(a)} is not where it rests ${JSON.stringify(b)}`);
};

let failed = null, server = null, browser = null;
try {
  // ── the built HTML ──
  const COMIC_GOLDEN = [['land', 'eager'], ['port', 'eager'], ['port', 'lazy']].map(([f, loading], i) =>
    `<figure class="ptr-page" data-page="c1-one-p${i + 1}" data-idx="${i}"> <img src="/pagetile/pb/${f}.png" alt="Words — One — page ${i + 1}" loading="${loading}" decoding="async"> </figure>`);
  assert.deepEqual(figures(chapterHtml(build('comic', book('', [['A', 'land', SHORT], ['B', 'port', TRICKY], ['C', 'port', '']])))), COMIC_GOLDEN, 'a comic\'s pages are not the markup they were');
  const DIST = build('book', book('source: photobook\nback-cover: true\n', PAGES));
  const figs = figures(chapterHtml(DIST));
  assert.equal(figs.length, PAGES.length);
  const shown = (i) => (PAGES[i][2] === TRICKY ? '<b>Bold</b> & "quotes"\nkind: duo\nSee here' : PAGES[i][2]);
  figs.forEach((f, i) => {
    const text = shown(i), img = `<img src="/pagetile/pb/${PAGES[i][1]}.png" alt="Words — One — page ${i + 1}" loading="${i < 2 ? 'eager' : 'lazy'}" decoding="async">`;
    const want = `${img}${text ? `<figcaption class="ptr-words">${escaped(text)}</figcaption>` : ''}`;
    assert.ok(f.includes(want), `page ${i + 1}: built as ${f}`);
    if (!text) assert.ok(!/ptr-words|figcaption/.test(f), `page ${i + 1} has no text and yet ${f}`);
  });
  console.log('  built HTML: texts with their pictures, a page without text and a comic unchanged');

  // ── in a browser ──
  const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };
  server = http.createServer((req, res) => {
    let f = path.join(DIST, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!path.extname(f)) f = path.join(f, 'index.html');
    if (!existsSync(f)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
    res.end(readFileSync(f));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/preview/c1-one/`;
  const pw = await import(process.env.PLAYWRIGHT || 'playwright');
  browser = await (pw.chromium ?? pw.default?.chromium).launch();
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });

  async function open(viewport, { mode = 'paged', spread = 'off', script = true, dark = false } = {}) {
    const ctx = await browser.newContext({ viewport, javaScriptEnabled: script, colorScheme: dark ? 'dark' : 'light' });
    const pg = await ctx.newPage(), errors = [];
    pg.on('pageerror', (e) => errors.push(String(e.message || e)));
    if (script) await pg.addInitScript(([m, s]) => { localStorage.setItem('ptr-mode:words', m); localStorage.setItem('ptr-spread:words', s); }, [mode, spread]);
    await pg.goto(url, { waitUntil: 'load' });
    if (dark) await pg.addStyleTag({ content: ':root:root { --gd-bg: #14121a; --gd-surface: #211e29; --gd-text: #ece8f2; --gd-border: #37323f; --gd-muted: #a39db0; }' });   // as a site's dark theme sets them
    await pg.evaluate(() => document.querySelectorAll('.ptr-page img').forEach((i) => { i.loading = 'eager'; }));
    for (let n = 0; n < 100 && !(await pg.evaluate(() => [...document.querySelectorAll('.ptr-page img')].every((i) => i.complete && i.naturalWidth > 0))); n++) await pg.waitForTimeout(100);
    if (SHOTS) await pg.evaluate(() => { document.querySelectorAll('.ptr-page img').forEach((i) => { i.decoding = 'sync'; }); });
    return { ctx, pg, errors };
  }
  const measure = (pg) => pg.evaluate(() => {
    const box = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height }; };
    return [...document.querySelectorAll('.ptr-page[data-idx]')].map((f) => {
      const w = f.querySelector('.ptr-words'), im = f.querySelector('img');
      return { kind: f.dataset.kind, page: box(f), img: box(im), shape: im.naturalWidth / im.naturalHeight,
        words: w && { ...box(w), over: w.scrollHeight - w.clientHeight, wide: w.scrollWidth - w.clientWidth } };
    });
  });
  async function goTo(pg, idx) {
    await pg.click(`.ptr-thumb[data-idx="${idx}"]`);
    // at rest: the page lies wholly on the stage and the track has not moved for three looks
    for (let n = 0, last = NaN, still = 0; n < 100; n++, await pg.waitForTimeout(60)) {
      const { x, on } = await pg.evaluate((i) => {
        const t = document.querySelector('.ptr-track'), s = t.getBoundingClientRect(), b = document.querySelector(`.ptr-page[data-idx="${i}"]`).getBoundingClientRect();
        return { x: t.scrollLeft, on: b.left >= s.left - 1 && b.right <= s.right + 1 };
      }, idx);
      still = on && x === last ? still + 1 : 0;
      if (still === 3) return;
      last = x;
    }
    assert.fail(`page ${idx + 1} never came to rest`);
  }
  const shot = async (pg, name) => { if (SHOTS) { await pg.waitForTimeout(200); await pg.screenshot({ path: path.join(SHOTS, name + '.png') }); } };
  // Press Next (or Prev) and hold the turn at `at` of its time.
  const turn = (pg, act, at) => pg.evaluate(async ({ act, at }) => {
    const box = (b) => ({ left: b.left, top: b.top, width: b.width, height: b.height });
    // the photo's box, the text's box, and the box of its lines: the same box may wrap them otherwise
    const wordsOf = (el) => {
      if (!el) return null;
      const w = el.querySelector('.ptr-words'), lines = document.createRange();
      if (w) lines.selectNodeContents(w);
      return { img: box(el.querySelector('img').getBoundingClientRect()), words: w && { ...box(w.getBoundingClientRect()), lines: box(lines.getBoundingClientRect()), line: w.scrollTop, text: w.textContent } };
    };
    const pages = () => [...document.querySelectorAll('.ptr-page[data-idx]')].map(wordsOf);
    const before = pages();
    document.querySelector(`[data-act="${act}"]`).click();
    const L = document.querySelector('.ptr-turn');
    if (!L) return null;
    for (const a of document.getAnimations()) { a.pause(); a.currentTime = at * a.effect.getComputedTiming().endTime; }
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return { front: wordsOf(L.querySelector('.ptr-leaf-front')), stay: wordsOf(L.querySelector('.ptr-leaf-stay')), back: wordsOf(L.querySelector('.ptr-leaf-back')), before, after: pages() };
  }, { act, at });
  const land = (pg) => pg.evaluate(async () => { for (const a of document.getAnimations()) a.finish(); await new Promise((r) => setTimeout(r, 60)); });
  const same = (copy, rest, where) => {
    near(copy.img, rest.img, `${where}: the photo`);
    if (!rest.words) { assert.equal(copy.words, null, `${where}: text on a face whose page has none`); return; }
    [copy, rest] = [copy.words, rest.words];
    near(copy, rest, `${where}: the text`);
    near(copy.lines, rest.lines, `${where}: the lines of the text`);
    assert.equal(copy.text, rest.text, `${where}: another page's text`);
    assert.ok(Math.abs(copy.line - rest.line) <= 1, `${where}: scrolled to ${copy.line}, at rest ${rest.line}`);
  };
  const paged = (M, where) => M.forEach((p, i) => {
    const at = `${where}, page ${i + 1} (${p.kind})`;
    assert.equal(!!p.words, !!PAGES[i][2], `${at}: text drawn`);
    if (p.kind === 'full') near(p.img, p.page, `${at}: the photo fills its page`);
    else assert.ok(p.img.width > 100 && Math.abs(p.img.width / p.img.height - p.shape) < 0.02, `${at}: the photo lost its shape, ${JSON.stringify(p.img)}`);
    if (!p.words) return;
    assert.ok(p.words.left >= p.page.left - 1 && p.words.right <= p.page.right + 1 && p.words.top >= p.page.top && p.words.bottom <= p.page.bottom + 1, `${at}: the text leaves the page, ${JSON.stringify(p)}`);
    assert.ok(p.words.wide <= 0 && p.words.height >= 24, `${at}: the text is cut, ${JSON.stringify(p.words)}`);
    if (p.kind === 'full') assert.ok(Math.abs(p.words.bottom - p.page.bottom) <= 1 && p.words.height <= p.page.height * 0.4 + 1, `${at}: not a band along the bottom edge, ${JSON.stringify(p.words)}`);
    else assert.ok(p.words.top >= p.img.bottom - 1, `${at}: the text lies on the photo, ${JSON.stringify(p)}`);
  });

  for (const [vp, viewport] of [['phone', { width: 390, height: 844 }], ['desktop', { width: 1440, height: 900 }]]) {
    for (const spread of ['off', 'on']) {
      if (vp === 'phone' && spread === 'on') continue;
      const where = `${vp} ${spread === 'on' ? 'spread' : 'single'}`, name = where.replace(' ', '-');
      const { ctx, pg, errors } = await open(viewport, { spread });
      assert.equal(await pg.getAttribute('.ptr', 'data-spread'), spread);
      paged(await measure(pg), where);
      for (const i of spread === 'on' ? [0, 1, 3, 5, 7, 8] : [0, 1, 2, 3, 4, 5, 6, 7]) { await goTo(pg, i); await shot(pg, `${name}-p${i + 1}`); }
      // forward and back over the pages with text; the text of page 2 scrolled where it is long enough
      for (const [from, act] of spread === 'on' ? [[1, 'next'], [3, 'prev'], [3, 'next'], [5, 'next']] : [[0, 'next'], [1, 'next'], [2, 'prev'], [3, 'next'], [5, 'next']]) {
        const forward = act === 'next', to = spread === 'on' ? from + (forward ? 2 : -2) : from + (forward ? 1 : -1);
        for (const at of [0, 1]) {
          await goTo(pg, from);
          await pg.evaluate(() => document.querySelectorAll('.ptr-page .ptr-words').forEach((w) => { w.scrollTop = 40; }));
          const t = await turn(pg, act, at), step = `${where}, ${act} from page ${from + 1} at ${at}`;
          assert.ok(t, `${step}: no turn`);
          if (spread === 'on') {
            // the leaf that lifts, the page it lands on, and the page printed on its back
            const [leaf, stay, back] = forward ? [from + 1, from, to] : [from, from + 1, to + 1];
            same(t.stay, t.before[stay], `${step}, the page it lands on`);
            if (at === 0) same(t.front, t.before[leaf], `${step}, front`); else same(t.back, t.after[back], `${step}, back`);
          } else if (forward && at === 0) same(t.front, t.before[from], `${step}, front`);
          else if (!forward) { same(t.stay, t.before[from], `${step}, the page under it`); if (at === 1) same(t.front, t.after[to], `${step}, front`); }
          await land(pg);
        }
      }
      for (const [from, at] of spread === 'on' ? [[1, 0.2], [1, 0.45], [3, 0.2]] : [[1, 0.5], [2, 0.5]]) {
        await goTo(pg, from);
        await pg.evaluate(() => document.querySelectorAll('.ptr-page .ptr-words').forEach((w) => { w.scrollTop = 0; }));
        assert.ok(await turn(pg, 'next', at)); await shot(pg, `${name}-turn-from-p${from + 1}-at-${at * 100}`); await land(pg);
      }
      // a page the mouse lifts carries its text; the cover of a spread, which slides, does not lift
      if (vp === 'desktop') {
        await goTo(pg, 3);
        await pg.mouse.move(viewport.width * 0.8, 400); await pg.mouse.move(viewport.width * 0.8, 410);
        await pg.waitForTimeout(400);
        const lifted = await pg.evaluate(() => ['.ptr-leaf-front', '.ptr-leaf-stay'].map((s) => document.querySelector('.ptr-peek ' + s + ' .ptr-words')?.textContent ?? null));
        assert.deepEqual(lifted, spread === 'on' ? [CJK, null] : [CJK, CJK], `${where}: the lifted page and the one under it`);
        await shot(pg, `${name}-lifted-p4`);
      }
      assert.deepEqual(errors, [], `${where}: page errors`);
      console.log(`  ${where}: texts in their pages, a turn carries them`);
      await ctx.close();
      if (SHOTS) {
        const d = await open(viewport, { spread, dark: true });
        for (const i of [0, 1, 3]) { await goTo(d.pg, i); await shot(d.pg, `${name}-dark-p${i + 1}`); }
        await d.ctx.close();
      }
    }
    // the scroll view: every text whole, under its photo
    for (const dark of SHOTS ? [false, true] : [false]) {
      const { ctx, pg, errors } = await open(viewport, { mode: 'scroll', dark });
      (await measure(pg)).forEach((p, i) => {
        if (!p.words) return;
        const at = `${vp} scroll, page ${i + 1} (${p.kind})`;
        assert.ok(p.words.top >= p.img.bottom - 1 && p.words.bottom <= p.page.bottom + 1 && p.words.over <= 0 && p.words.wide <= 0, `${at}: ${JSON.stringify(p)}`);
        assert.ok(Math.abs(p.img.width / p.img.height - p.shape) < 0.02, `${at}: the photo lost its shape`);
      });
      if (SHOTS) { await pg.waitForTimeout(500); await pg.screenshot({ path: path.join(SHOTS, `${vp}-scroll${dark ? '-dark' : ''}.png`), fullPage: true }); }
      assert.deepEqual(errors, [], `${vp} scroll: page errors`);
      await ctx.close();
    }
    // no script: no kind has been decided, so each text is under its photo
    const { ctx, pg } = await open(viewport, { script: false });
    paged(await measure(pg), `${vp} without script`);
    await shot(pg, `${vp}-no-script`);
    await ctx.close();
    console.log(`  ${vp}: scroll and no script`);
  }
  console.log('photobook-words smoke: ok');
} catch (e) { failed = e; } finally {
  if (browser) await browser.close();
  if (server) server.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
}
if (failed) { console.error(failed); process.exit(1); }
