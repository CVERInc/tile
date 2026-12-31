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
//    box, and scrolled to the line, it rests in;
//  - real input, sent through the browser and not from a script in the page: a mouse wheel, a finger (CDP
//    touch events) and the keyboard scroll a text longer than its box, and a tap, a click, a sideways
//    swipe and the arrow keys on it still do what they do on the rest of the page;
//  - a book read right to left: only the order of its pages is reversed. Each paragraph keeps the direction
//    of its own words, at rest, on a turning page, in the scroll view, without script and in a flow chapter;
//  - a chapter that also has a `kind: flow` page, which flow-view.js draws: the same text, the same input.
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
// The same photos in a chapter with a flow page in it.
const FLOW_BOOK = book('source: photobook\n', [['Cover', 'land', SHORT], ['Long', 'port', LONG], ['Bare', 'port', ''], ['Wide long', 'land', LONG]])
  + `\n## Letter\nkind: flow\n${LONG}\n`;
// Read right to left: the pages in the same places, and one whose paragraphs go both ways.
const HEBREW = 'אור ראשון מעל הנמל, לפני שהסירות יצאו לדרך.', MIXED = `${HEBREW}\n${SHORT}`;
const RTL_PAGES = [...PAGES.slice(0, 5), ['Mat mixed', 'port', MIXED], ['Full mixed', 'land', MIXED], ['Mat short', 'port', SHORT], ['Back', 'land', SHORT]];
const RTL_BOOK = book('source: photobook\nback-cover: true\ndirection: rtl\n', RTL_PAGES) + FLOW_BOOK.slice(FLOW_BOOK.indexOf('# One')).replace('# One', '\n# Two').replace(SHORT, MIXED);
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
    const want = `${img}${text ? `<figcaption class="ptr-words" dir="auto">${escaped(text)}</figcaption>` : ''}`;
    assert.ok(f.includes(want), `page ${i + 1}: built as ${f}`);
    if (!text) assert.ok(!/ptr-words|figcaption/.test(f), `page ${i + 1} has no text and yet ${f}`);
  });
  console.log('  built HTML: texts with their pictures, a page without text and a comic unchanged');

  // ── in a browser ──
  const FLOW_DIST = build('flow', FLOW_BOOK), RTL_DIST = build('rtl', RTL_BOOK);
  let served = DIST;
  const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };
  server = http.createServer((req, res) => {
    let f = path.join(served, decodeURIComponent(new URL(req.url, 'http://x').pathname));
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

  async function open(viewport, { mode = 'paged', spread = 'off', script = true, dark = false, touch = false, chapter = 'c1-one' } = {}) {
    const ctx = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch, javaScriptEnabled: script, colorScheme: dark ? 'dark' : 'light' });
    const pg = await ctx.newPage(), errors = [];
    pg.on('pageerror', (e) => errors.push(String(e.message || e)));
    if (script) await pg.addInitScript(([m, s]) => { localStorage.setItem('ptr-mode:words', m); localStorage.setItem('ptr-spread:words', s); }, [mode, spread]);
    await pg.goto(url.replace('c1-one', chapter), { waitUntil: 'load' });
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
    // at rest: the page lies wholly on the stage, and neither the track nor the document (the press may
    // have scrolled it to the thumbnail) has moved for three looks
    for (let n = 0, last = '', still = 0; n < 100; n++, await pg.waitForTimeout(60)) {
      const { x, on } = await pg.evaluate((i) => {
        const t = document.querySelector('.ptr-track'), s = t.getBoundingClientRect(), b = document.querySelector(`.ptr-page[data-idx="${i}"]`).getBoundingClientRect();
        return { x: t.scrollLeft + ' ' + scrollY, on: b.left >= s.left - 1 && b.right <= s.right + 1 };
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
    // on the stage, not on the screen: the turn may scroll the document
    const box = (b) => { const s = document.querySelector('.ptr-stage').getBoundingClientRect(); return { left: b.left - s.left, top: b.top - s.top, width: b.width, height: b.height }; };
    // the photo's box, the text's box, and the box of its lines: the same box may wrap them otherwise
    const wordsOf = (el) => {
      if (!el) return null;
      const w = el.querySelector('.ptr-words'), lines = document.createRange();
      if (w) lines.selectNodeContents(w);
      return { img: box(el.querySelector('img').getBoundingClientRect()), words: w && { ...box(w.getBoundingClientRect()), lines: box(lines.getBoundingClientRect()), runs: [...lines.getClientRects()].map(box), line: w.scrollTop, text: w.textContent } };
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
    assert.equal(copy.runs.length, rest.runs.length, `${where}: the lines of the text are broken otherwise`);
    copy.runs.forEach((c, i) => near(c, rest.runs[i], `${where}: line ${i + 1} of the text`));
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

  // Forward and back over the pages with text; the text of page 2 scrolled where it is long enough
  async function turns(pg, where, spread) {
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
  }

  for (const [vp, viewport] of [['phone', { width: 390, height: 844 }], ['desktop', { width: 1440, height: 900 }]]) {
    for (const spread of ['off', 'on']) {
      if (vp === 'phone' && spread === 'on') continue;
      const where = `${vp} ${spread === 'on' ? 'spread' : 'single'}`, name = where.replace(' ', '-');
      const { ctx, pg, errors } = await open(viewport, { spread });
      assert.equal(await pg.getAttribute('.ptr', 'data-spread'), spread);
      paged(await measure(pg), where);
      for (const i of spread === 'on' ? [0, 1, 3, 5, 7, 8] : [0, 1, 2, 3, 4, 5, 6, 7]) { await goTo(pg, i); await shot(pg, `${name}-p${i + 1}`); }
      await turns(pg, where, spread);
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

  // ── real input on a text longer than its box ──
  const wrong = [];
  const check = (good, what) => { if (!good) wrong.push(what); };
  // the text of page `idx` (or of the page flow-view.js drew), the page the reader is on, and the
  // copy of that text on a page lifted over it: a copy that keeps another line hides that the text moved
  const look = (pg, sel) => pg.evaluate((sel) => {
    const w = document.querySelector(sel), b = w && w.getBoundingClientRect();
    return { at: document.querySelector('.ptr-progress').textContent, full: document.body.classList.contains('ptr-immersive'),
      box: b && { left: b.left, top: b.top, right: b.right, bottom: b.bottom }, line: w && w.scrollTop, over: w && w.scrollHeight - w.clientHeight,
      covers: w ? [...document.querySelectorAll('.ptr-leaf-front .ptr-words')].filter((c) => c.textContent === w.textContent).map((c) => c.scrollTop) : [] };
  }, sel);
  // Where the zone `z` and the text overlap: a point to tap that is on both.
  const zonePoint = (pg, sel, z) => pg.evaluate(([sel, z]) => {
    const w = document.querySelector(sel).getBoundingClientRect(), t = document.querySelector('.ptr-tap-' + z).getBoundingClientRect();
    const l = Math.max(w.left, t.left), r = Math.min(w.right, t.right);
    return r - l > 8 ? { x: (l + r) / 2, y: w.top + w.height * 0.6 } : null;
  }, [sel, z]);
  const settle = (pg) => pg.waitForTimeout(900);   // longer than a turn (620 ms)
  // a wheel answers when the browser gets to it: wait for the text to have moved (3 s at most) and come to rest
  const scrolled = async (pg, sel) => {
    await pg.waitForFunction((s) => document.querySelector(s).scrollTop > 10, sel, { timeout: 3000 }).catch(() => {});
    await pg.waitForTimeout(400);
  };
  // a finger, as CDP sends it: down, twelve moves, up
  async function drag(pg, from, to) {
    const cdp = await pg.context().newCDPSession(pg);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
    for (let k = 1; k <= 12; k++) { await pg.waitForTimeout(16); await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: Math.round(from.x + (to.x - from.x) * k / 12), y: Math.round(from.y + (to.y - from.y) * k / 12) }] }); }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach(); await settle(pg);
  }
  const mid = (b, fx = 0.5) => ({ x: Math.round(b.left + (b.right - b.left) * fx), y: Math.round((b.top + b.bottom) / 2) });
  // Each zone under the text: what a tap there does is what the zone does. `reset` puts the page back.
  async function zones(pg, sel, where, press, reset) {
    let n = 0;
    for (const z of ['back', 'center', 'fwd']) {
      await reset();
      const p = await zonePoint(pg, sel, z), was = await look(pg, sel);
      if (!p) continue;
      n++;
      await press(p); await settle(pg);
      const now = await look(pg, sel), page = (l) => parseInt(l.at, 10);
      const good = z === 'center' ? now.full && now.at === was.at : !now.full && (z === 'fwd' ? page(now) > page(was) : page(now) < page(was));
      check(good, `${where}, ${z} zone: ${was.at} → ${now.at}${now.full ? ', full screen' : ''}`);
      if (now.full) { await pg.keyboard.press('Escape'); await settle(pg); }
    }
    assert.ok(n, `${where}: no zone under the text`);
  }
  const DESK = { width: 1440, height: 900 }, PHONE = { width: 390, height: 844 };
  const words = (i) => `.ptr-page[data-idx="${i}"] .ptr-words`;
  for (const spread of ['off', 'on']) {
    const layout = spread === 'on' ? 'spread' : 'single';
    {
      const { ctx, pg, errors } = await open(DESK, { spread });
      for (const [i, kind] of [[1, 'mat'], [2, 'full']]) for (const fx of [0.2, 0.8]) {
        const where = `desktop ${layout}, ${kind}, wheel at ${fx} of the text`;
        await goTo(pg, i); await pg.evaluate((s) => { document.querySelector(s).scrollTop = 0; }, words(i));
        const was = await look(pg, words(i)), p = mid(was.box, fx);
        assert.ok(was.over > 20, `${where}: the text fits, nothing to scroll`);
        await pg.mouse.move(p.x, p.y - 4); await pg.mouse.move(p.x, p.y);
        await pg.waitForTimeout(400);   // long enough for the page under the mouse to lift
        const lifted = (await look(pg, words(i))).covers.length;
        await pg.mouse.wheel(0, 20); await scrolled(pg, words(i));
        const now = await look(pg, words(i));
        check(now.line > 10 && now.at === was.at, `${where}: scrolled to ${now.line}, ${was.at} → ${now.at}`);
        check(now.covers.every((c) => Math.abs(c - now.line) <= 1), `${where}: a lifted copy lies over it at line ${now.covers}, the text is at ${now.line}`);
        // the page a click would turn lifts; going back to the cover of a spread slides, and lifts nothing
        if (spread === 'on' ? i === 2 : fx > 0.5) assert.ok(lifted, `${where}: no page lifted, so nothing was tested over a lifted one`);
        await pg.mouse.move(5, 5); await pg.waitForTimeout(400);
      }
      for (const [i, kind] of [[1, 'mat'], [2, 'full']]) await zones(pg, words(i), `desktop ${layout}, ${kind}, click on the text`, (p) => pg.mouse.click(p.x, p.y), () => goTo(pg, i));
      // the keyboard: Tab reaches the texts of the pages in view and never one that would move the book
      const seen = [];
      await goTo(pg, 2);
      const start = await look(pg, words(2));
      await pg.focus('.ptr-back');
      for (let n = 0; n < 12; n++) {
        await pg.keyboard.press('Tab');
        const f = await pg.evaluate(() => { const a = document.activeElement; return a.matches('.ptr-tap') ? 'tap' : a.matches('.ptr-words') ? a.closest('.ptr-page').dataset.idx : ''; });
        if (f === 'tap') break;
        if (!f) continue;
        seen.push(+f);
        await pg.waitForTimeout(300);
        await shot(pg, `desktop-${layout}-focus-p${+f + 1}`);
        const was = await look(pg, words(f));
        await pg.keyboard.press('ArrowUp'); await pg.keyboard.press('ArrowDown'); await pg.keyboard.press('ArrowDown'); await pg.waitForTimeout(300);
        const now = await look(pg, words(f));
        check(now.line !== was.line, `desktop ${layout}, keyboard: ↓ did not scroll the text of page ${+f + 1} (${was.line} → ${now.line})`);
      }
      await settle(pg);
      const want = spread === 'on' ? [1, 2] : [2], end = await look(pg, words(2));
      check(String(seen) === String(want), `desktop ${layout}, keyboard: Tab went to the texts of pages ${seen.map((n) => n + 1)}, in view with a long text ${want.map((n) => n + 1)}`);
      check(end.at === start.at, `desktop ${layout}, keyboard: Tab moved the book, ${start.at} → ${end.at}`);
      await goTo(pg, 2); await pg.focus(words(2)); await pg.keyboard.press('ArrowRight'); await settle(pg);
      check(parseInt((await look(pg, words(2))).at, 10) > 3, `desktop ${layout}, keyboard: → on a focused text did not turn the page`);
      assert.deepEqual(errors, [], `desktop ${layout}, input: page errors`);
      await ctx.close();
    }
    {
      const { ctx, pg, errors } = await open(PHONE, { spread, touch: true });
      for (const [i, kind] of [[1, 'mat'], [2, 'full']]) {
        const where = `phone ${layout}, ${kind}`, reset = () => goTo(pg, i);
        await reset();
        const was = await look(pg, words(i)), p = mid(was.box);
        assert.ok(was.over > 60, `${where}: the text fits, nothing to scroll`);
        await drag(pg, { x: p.x, y: p.y + 40 }, { x: p.x, y: p.y - 40 });
        const now = await look(pg, words(i));
        check(now.line > 30 && now.at === was.at && !now.full, `${where}, a finger up over the text: scrolled to ${now.line}, ${was.at} → ${now.at}`);
        await zones(pg, words(i), `${where}, tap on the text`, (q) => pg.touchscreen.tap(q.x, q.y), reset);
        await reset();
        const y = mid((await look(pg, words(i))).box).y;
        await drag(pg, { x: Math.min(was.box.right - 10, 350), y }, { x: 20, y });
        const next = await look(pg, words(i));
        check(parseInt(next.at, 10) > parseInt(was.at, 10), `${where}, a swipe that starts on the text: ${was.at} → ${next.at}`);
      }
      await zones(pg, words(3), `phone ${layout}, tap on a text that fits`, (q) => pg.touchscreen.tap(q.x, q.y), () => goTo(pg, 3));
      assert.deepEqual(errors, [], `phone ${layout}, input: page errors`);
      await ctx.close();
    }
    console.log(`  ${layout}: wheel, finger, tap, click, swipe and keys on a long text: ${wrong.length ? 'WRONG' : 'ok'}`);
  }

  // ── a book read right to left ──
  served = RTL_DIST;
  // Which way each paragraph of the drawn texts runs, from where its characters lie: its second letter
  // against its first, and its full stop against the letter before it.
  const reads = (pg, sel) => pg.evaluate((sel) => [...document.querySelectorAll(sel)].flatMap((w) => {
    const node = w.firstChild, text = node.data, x = (i) => { const r = document.createRange(); r.setStart(node, i); r.setEnd(node, i + 1); return r.getBoundingClientRect().left; };
    let at = 0;
    return text.split('\n').map((para) => {
      const s = at, e = at + para.length - 1; at = e + 2;
      const way = (a, b) => (x(b) > x(a) ? 'ltr' : 'rtl');
      return { para: para.slice(0, 12), want: /[\u0590-\u05ff]/.test(para) ? 'rtl' : 'ltr', letters: way(s, s + 1), stop: way(e - 1, e) };
    });
  }), sel);
  const crooked = [];
  const straight = async (pg, sel, where, n) => {
    const ps = await reads(pg, sel);
    assert.ok(ps.length >= n, `${where}: ${ps.length} paragraphs drawn`);
    for (const p of ps) if (p.letters !== p.want || p.stop !== p.want) crooked.push(`${where}: ${JSON.stringify(p)}`);
  };
  for (const [vp, viewport] of [['phone', PHONE], ['desktop', DESK]]) {
    for (const spread of vp === 'phone' ? ['off'] : ['off', 'on']) {
      const where = `rtl, ${vp} ${spread === 'on' ? 'spread' : 'single'}`, { ctx, pg, errors } = await open(viewport, { spread });
      await straight(pg, '.ptr-track .ptr-words', `${where}, at rest`, 20);
      try { await turns(pg, where, spread); } catch (e) { crooked.push(e.message); }
      const order = await pg.evaluate(() => ['0', '1'].map((i) => document.querySelector(`.ptr-page[data-idx="${i}"]`).getBoundingClientRect().left));
      assert.ok(order[1] < order[0], `${where}: the pages no longer run from right to left`);
      for (const i of [1, 5]) { await goTo(pg, i); await shot(pg, `rtl-${vp}-${spread === 'on' ? 'spread' : 'single'}-p${i + 1}`); }
      assert.ok(await turn(pg, 'next', 0.2)); await shot(pg, `rtl-${vp}-${spread === 'on' ? 'spread' : 'single'}-turn-from-p6-at-20`); await land(pg);
      assert.deepEqual(errors, [], `${where}: page errors`);
      await ctx.close();
    }
    for (const [name, how, sel] of [['scroll', { mode: 'scroll' }, '.ptr-words'], ['without script', { script: false }, '.ptr-words'], ['flow chapter', { chapter: 'c2-two' }, '.ptr-flow-page .ptr-words']]) {
      const { ctx, pg } = await open(viewport, how);
      if (how.chapter) { await pg.waitForSelector(sel); await shot(pg, `rtl-${vp}-flow`); }
      if (name !== 'without script') await straight(pg, sel, `rtl, ${vp}, ${name}`, 2);
      else await straight(pg, sel, `rtl, ${vp}, ${name}`, 20);
      await ctx.close();
    }
    console.log(`  rtl book, ${vp}: ${crooked.length ? 'WRONG' : 'every paragraph runs its own way, at rest and on a turning page'}`);
  }
  assert.deepEqual(crooked, [], 'a book read right to left');

  // ── the same in a chapter flow-view.js draws ──
  served = FLOW_DIST;
  const DRAWN = '.ptr-flow-page .ptr-words';
  for (const [vp, viewport, touch] of [['phone', PHONE, true], ['desktop', DESK, false]]) {
    const { ctx, pg, errors } = await open(viewport, { touch });
    await pg.waitForSelector('.ptr[data-flow="on"]');
    const show = async (i) => {   // Prev to the first page, then Next to page i
      while (!(await pg.isDisabled('[data-act="prev"]'))) await pg.click('[data-act="prev"]');
      for (let n = 0; n < i; n++) await pg.click('[data-act="next"]');
      await pg.waitForFunction(() => { const im = document.querySelector('.ptr-flow-fixed'); return !im || im.complete; });
      await pg.waitForTimeout(250);
    };
    for (const [i, text, shape, name] of [[0, SHORT, 1.5, 'short'], [1, LONG, 2 / 3, 'long'], [2, '', 2 / 3, 'bare'], [3, LONG, 1.5, 'wide-long']]) {
      const where = `${vp}, flow chapter, page ${i + 1}`;
      await show(i);
      const m = await pg.evaluate(() => {
        const box = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height }; };
        const s = document.querySelector('.ptr-flow-page'), w = s.querySelector('.ptr-words');
        return { page: box(s), img: box(s.querySelector('img')), words: box(w), text: w ? w.textContent : '', n: s.children.length };
      });
      await shot(pg, `${vp}-flow-${name}`);
      check(m.text === text && m.n === (text ? 2 : 1), `${where}: ${m.n} elements, text ${JSON.stringify(m.text.slice(0, 40))}`);
      if (!text || !m.words) continue;
      const inside = (b) => b.left >= m.page.left - 1 && b.right <= m.page.right + 1 && b.top >= m.page.top - 1 && b.bottom <= m.page.bottom + 1;
      check(inside(m.img) && inside(m.words) && m.words.top >= m.img.bottom - 1 && m.img.width > 100 && Math.abs(m.img.width / m.img.height - shape) < 0.02, `${where}: ${JSON.stringify(m)}`);
      const press = (p) => (touch ? pg.touchscreen.tap(p.x, p.y) : pg.mouse.click(p.x, p.y));
      if (i !== 0) {
        const was = await look(pg, DRAWN), p = mid(was.box);
        if (was.over > 20) {
          if (touch) await drag(pg, { x: p.x, y: p.y + 40 }, { x: p.x, y: p.y - 40 });
          else { await pg.mouse.move(p.x, p.y); await pg.mouse.wheel(0, 20); await scrolled(pg, DRAWN); }
          const now = await look(pg, DRAWN);
          check(now.line > 10 && now.at === was.at && !now.full, `${where}, ${touch ? 'finger' : 'wheel'}: scrolled to ${now.line}, ${was.at} → ${now.at}`);
          await pg.click('[data-act="immersive"]'); await pg.waitForTimeout(400);
          const full = await look(pg, DRAWN);
          check(full.full && Math.abs(full.line - Math.min(now.line, full.over)) <= 1, `${where}: full screen moved the text from line ${now.line} to ${full.line}`);
          await pg.keyboard.press('Escape'); await pg.waitForTimeout(400);
          await pg.focus('[data-act="immersive"]');
          const reached = () => pg.evaluate((s) => document.activeElement === document.querySelector(s), DRAWN);
          for (let n = 0; n < 5 && !(await reached()); n++) await pg.keyboard.press('Tab');
          const lines = [];   // ↓ then ↑: one of them moves it wherever it stands
          for (const k of ['ArrowDown', 'ArrowUp']) { await pg.keyboard.press(k); await pg.waitForTimeout(400); lines.push((await look(pg, DRAWN)).line); }
          check(await reached() && lines[0] !== lines[1], `${where}, keyboard: Tab, ↓ and ↑ did not reach and scroll the text (${lines})`);
        } else check(false, `${where}: the text fits (${was.over}), nothing to scroll`);
      } else {
        const p = await pg.evaluate((s) => { const b = document.querySelector(s).getBoundingClientRect(); return document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2).className; }, DRAWN);
        check(/ptr-tap/.test(p), `${where}: a text that fits takes the pointer (${p})`);
      }
      if (i !== 0) await zones(pg, DRAWN, `${where}, ${touch ? 'tap' : 'click'} on the text`, press, () => show(i));
    }
    assert.deepEqual(errors, [], `${vp}, flow chapter: page errors`);
    await ctx.close();
    console.log(`  ${vp}, flow chapter: text under its picture, input on it: ${wrong.length ? 'WRONG' : 'ok'}`);
  }
  assert.deepEqual(wrong, [], 'input or flow chapter');
  console.log('photobook-words smoke: ok');
} catch (e) { failed = e; } finally {
  if (browser) await browser.close();
  if (server) server.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
}
if (failed) { console.error(failed); process.exit(1); }
