// A missing picture, and a slideshow of mixed shapes — measured in a real browser, with the deck's stylesheet loaded.
//
//   flat     A `feature` with words (`title`, `cta`, a body) and no picture to put them on — `img=` names an `asset:`
//            the card does not hold — is drawn with no picture at all. Its words must sit INSIDE its own tile. They did not:
//            card.css placed `.st-gal-body` `position:absolute;bottom:0` (it was written to sit over a picture), so with
//            no picture the tile had no content in flow, the link was 0 px tall, and the words hung above the tile —
//            69 px up on a phone, over the social row before it, because deck.css lets a feature's box overflow.
//            Measured on the wall (no `w`, `w=3`, `w=6`, at a phone and a desktop), in the stack and in the list: the
//            body's box lies inside the tile's. The look is held with it: ink from the card's ground (`--cp-ink`), no
//            shadow. (With a picture the tile is drawn by the same rules: deck-captioned-picture.smoke.mjs.)
//   slides   A `slides` cell whose pictures are all missing draws nothing (no frame, no arrows); one with a missing
//            picture and a real one is one slide with no controls. No element on the page has `src=""`.
//   track    emit/carousel.mjs: "The first slide's natural height sets the track; the rest are covered into it".
//            A banner followed by a portrait: the track is as tall as the banner as drawn, and the portrait is drawn
//            in that height — not the track stretched to the portrait, with a blank under the banner.
//
//   PLAYWRIGHT=/path/to/playwright/index.js node packages/cardtile/w3/deck-missing-picture.smoke.mjs [<base URL>]
//   … --engine chromium|webkit   (default chromium)
//   … --shots <folder>           photograph each view into it, to be looked at
//
// The base URL scripts/test.sh hands every browser smoke is accepted and not used: the pages are the cardtile worker's
// own (serve/card-worker.mjs, answered in-process through page.route), with the generated deck assets production serves.
// Exits 1 on any failure, 2 when the browser does not launch.
import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import worker from '../serve/card-worker.mjs';

const args = process.argv.slice(2);
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] || '' : '');
const ENGINE = opt('--engine') || 'chromium';
const SHOTS = opt('--shots');

const pw = await import(process.env.PLAYWRIGHT || 'playwright');
const lib = pw.default ?? pw;

const pic = (w, h) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#c03"/></svg>`;
const SOCIAL = '- [ ] %% card: social w=6 %%\n\t[instagram](https://instagram.com/a)\n\t[youtube](https://youtube.com/@a)\n\t[github](https://github.com/a)';
const FLAT = (w) => `- [ ] %% card: feature ${w}img=asset:gone title="Missing cover" cta="Read more" href=https://example.org/ %% NEW`;
const BANNER_THEN_PORTRAIT = (w) => `- [ ] %% card: slides ${w}images="http://card.test/_p/1600x500.svg,http://card.test/_p/900x1200.svg" %%`;
const ALL_MISSING = '- [ ] %% card: slides w=6 images="asset:gone-a,asset:gone-b" %%';
const MIXED = '- [ ] %% card: slides w=6 images="asset:gone-a,http://card.test/_p/1200x1200.svg" %%';
const WALL = [SOCIAL, FLAT(''), FLAT('w=3 '), FLAT('w=6 '), ALL_MISSING, MIXED, BANNER_THEN_PORTRAIT('w=6 '), BANNER_THEN_PORTRAIT('w=3 ')];
const PILE = [FLAT('w=6 '), BANNER_THEN_PORTRAIT('w=6 '), ALL_MISSING, MIXED, SOCIAL];
const file = (fm, tiles) => ['---', 'card-page: m', 'title: Specimen', ...fm, '---', '', '## grid', '', ...tiles, ''].join('\n');
const FILES = { wall: file(['view: wall'], WALL), stack: file([], PILE), list: file(['view: list'], PILE) };
const store = { get: async (h) => FILES[h] ?? null, async getWithMetadata(k) { return { value: await this.get(k), metadata: null }; } };

let browser;
try { browser = await lib[ENGINE].launch(); } catch (e) { console.log(`💥 ${ENGINE} did not launch: ${String(e && e.message || e).split('\n')[0]}`); process.exit(2); }
console.log(`deck-missing-picture smoke — ${ENGINE} ${browser.version()}`);

const failures = [];
let passes = 0;
const check = (name, ok, detail = '') => { if (ok) { passes++; console.log(`   ✓ ${name}`); } else { failures.push(`${name}${detail ? ' — ' + detail : ''}`); console.log(`   🔴 ${name}${detail ? ' — ' + detail : ''}`); } return ok; };

async function open(handle, [vw, vh]) {
  const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if (u.host !== 'card.test') return route.abort();
    const m = /^\/_p\/(\d+)x(\d+)\.svg$/.exec(u.pathname);
    if (m) return route.fulfill({ contentType: 'image/svg+xml', body: pic(+m[1], +m[2]) });
    if (/^\/_icon\//.test(u.pathname)) return route.fulfill({ contentType: 'image/svg+xml', body: pic(8, 8) });
    const r = await worker.fetch(new Request('http://x' + u.pathname + u.search), { CARDS: store, PREVIEW: 'true' });
    const headers = Object.fromEntries(r.headers); delete headers['content-length'];
    return route.fulfill({ status: r.status, headers, body: Buffer.from(await r.arrayBuffer()) });
  });
  await page.goto('http://card.test/' + handle);
  await page.waitForFunction(() => window.__deckBoot === 'ready' || !!document.querySelector('.deck-seg button'), null, { timeout: 15000 });
  await page.waitForTimeout(1800);   // the deal is over
  await page.mouse.move(2, 2);
  // every picture loaded, so a slide's height is its picture's and not a lazy 0
  await page.evaluate(() => Promise.all([...document.querySelectorAll('img')].map((im) => { im.loading = 'eager'; return Promise.race([im.decode().catch(() => {}), new Promise((r) => setTimeout(r, 2000))]); })));
  await page.waitForTimeout(150);
  await page.evaluate(() => {
    const box = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; };
    // a flat feature: where its words are against its tile, and what they are painted with
    window.__flat = (cell) => {
      const body = cell.querySelector('.st-gal-body'), title = cell.querySelector('.st-gal-title');
      const c = box(cell), b = box(body);
      const probe = document.createElement('span'); probe.style.color = 'var(--cp-ink)'; cell.appendChild(probe);
      const ink = getComputedStyle(probe).color; probe.remove();
      return { cell: c, body: b, down: b.top >= c.top - 0.5 && b.bottom <= c.bottom + 0.5, across: b.left >= c.left - 0.5 && b.right <= c.right + 0.5,
        centred: Math.abs((b.left + b.right) / 2 - (c.left + c.right) / 2) <= 1,
        above: Math.round(c.top - b.top), picture: !!cell.querySelector('img'),
        titleInk: getComputedStyle(title).color, groundInk: ink, shadow: getComputedStyle(title).textShadow };
    };
    // a slideshow: the track against its first slide, and each slide's picture as drawn
    window.__slider = (cell) => {
      const track = cell.querySelector('.st-slider-track'); const figs = [...cell.querySelectorAll('.st-slider figure')];
      return { track: box(track).height, slides: figs.map((f) => ({ fig: box(f).height, img: box(f.querySelector('img')).height, w: box(f.querySelector('img')).width })),
        arrows: [...cell.querySelectorAll('.st-slide-nav')].filter((a) => getComputedStyle(a).display !== 'none').length, dots: cell.querySelectorAll('.st-slide-dot').length };
    };
    window.__empties = () => [...document.querySelectorAll('[src=""]')].map((e) => e.outerHTML.slice(0, 100));
    window.__slidesCount = () => document.querySelectorAll('[data-coral-type="slides"]').length;
    window.__FLAT = '.st-gal-cell:has(.st-gal-body):not(:has(.st-gal-img))';   // a feature with words and no picture
    window.__kindOf = (c) => (c.matches(window.__FLAT) ? 'flat' : c.dataset.coralType);
  });
  return { ctx, page };
}
const jump = async (page, i) => { await page.evaluate((i) => window.__deckJump(i), i); await page.waitForTimeout(700); };
const r1 = (x) => Math.round(x * 10) / 10;
// 🔴 `narrow`: a one-column tile on the wall (50 px on a phone) is narrower than the words, whatever this fix does —
// deck.css pads every feature that is not bare `28px 24px` (item 6a's leaked rule, a separate change), which leaves it
// a content box of 2 px. There the words are held to the tile's height and to its middle, and how far they reach past
// its sides is printed, not passed: a ruler that skipped the tile would say nothing at all about it.
const flatOk = (name, f, narrow = false) => {
  const where = `tile ${r1(f.cell.width)}×${r1(f.cell.height)} at (${r1(f.cell.left)}, ${r1(f.cell.top)}); words ${r1(f.body.width)}×${r1(f.body.height)} at (${r1(f.body.left)}, ${r1(f.body.top)}) — ${f.above}px above the tile`;
  if (narrow) {
    check(`${name}: the words of a feature with no picture lie within its tile's height, centred on it`, f.down && f.centred, where);
    console.log(`     (one column: the words reach ${r1(Math.max(0, f.cell.left - f.body.left))} px past each side — ${where})`);
  } else check(`${name}: the words of a feature with no picture lie inside its own tile`, f.down && f.across, where);
  check(`${name}: … and keep the flat look (no picture, ground ink, no shadow)`, !f.picture && f.titleInk === f.groundInk && f.shadow === 'none', JSON.stringify({ picture: f.picture, titleInk: f.titleInk, groundInk: f.groundInk, shadow: f.shadow }));
};
// the first slide sets the track; every slide is drawn in that height
const trackOk = (name, s) => check(`${name}: a banner then a portrait — the track is as tall as the banner, and the portrait is covered into it`,
  s.slides.length === 2 && Math.abs(s.track - s.slides[0].img) <= 1 && Math.abs(s.slides[0].img - s.slides[0].w * 500 / 1600) <= 1.5 && s.slides.every((x) => Math.abs(x.fig - s.track) <= 1 && Math.abs(x.img - s.track) <= 1),
  `track ${r1(s.track)}; slides ${JSON.stringify(s.slides.map((x) => ({ fig: r1(x.fig), img: r1(x.img), w: r1(x.w) })))}`);
const pageOk = async (name, page, slidesExpected) => {
  check(`${name}: no element has src=""`, (await page.evaluate(() => window.__empties())).length === 0, JSON.stringify(await page.evaluate(() => window.__empties())));
  check(`${name}: a slideshow whose pictures are all missing is not drawn (no frame, no arrows)`, (await page.evaluate(() => window.__slidesCount())) === slidesExpected, `${await page.evaluate(() => window.__slidesCount())} slides cells, ${slidesExpected} expected`);
};

// ── the wall ───────────────────────────────────────────────────────────────────────────────────────────────────────
for (const [size, vp] of [['phone', [390, 844]], ['desktop', [1280, 800]]]) {
  console.log(`\nthe wall (${size})`);
  const { ctx, page } = await open('wall', vp);
  const flats = await page.evaluate(() => [...document.querySelectorAll('main ' + window.__FLAT)].map((c) => [c.dataset.w, window.__flat(c)]));
  check(`wall (${size}): CONTROL — three flat features on the wall`, flats.length === 3, String(flats.length));
  for (const [w, f] of flats) flatOk(`wall (${size}) w=${w}`, f, w === '1');
  await pageOk(`wall (${size})`, page, 3);
  // known by their pictures, not by position: before the fix the all-missing cell is on the page too
  const sliders = (sel) => page.evaluate((sel) => [...document.querySelectorAll('main [data-coral-type="slides"]')].filter((c) => c.querySelector(sel)).map((c) => [c.dataset.w, window.__slider(c)]), sel);
  const [mixed] = await sliders('img[src*="1200x1200"]');
  const btp = await sliders('img[src*="1600x500"]');
  check(`wall (${size}): CONTROL — the mixed slideshow and two banner-then-portrait ones are on the wall`, !!mixed && btp.length === 2);
  check(`wall (${size}): a missing picture and a real one is one slide, with no arrows and no dots`, !!mixed && mixed[1].slides.length === 1 && mixed[1].arrows === 0 && mixed[1].dots === 0, JSON.stringify(mixed));
  for (const [w, s] of btp) trackOk(`wall (${size}) w=${w}`, s);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/missing-wall-${size}.png`, fullPage: true });
  await ctx.close();
}

// ── the stack and the list ─────────────────────────────────────────────────────────────────────────────────────────
for (const view of ['stack', 'list']) {
  console.log(`\nthe ${view} (phone)`);
  const { ctx, page } = await open(view, [390, 844]);
  const at = async (i, fn) => {
    if (view === 'stack') await jump(page, i);
    else { await page.evaluate((i) => document.querySelectorAll('.deck-stack > .deck-card')[i].scrollIntoView({ block: 'center' }), i); await page.waitForTimeout(400); }
    return page.evaluate(([i, list, fn]) => { const c = list ? document.querySelectorAll('.deck-stack > .deck-card')[i] : document.querySelector('.deck-card.is-top'); return window[fn](c.querySelector('.deck-front > .st-cell')); }, [i, view === 'list', fn]);
  };
  const kinds = [await at(0, '__kindOf'), await at(1, '__kindOf')];
  check(`${view}: CONTROL — the pile opens with the flat feature, then the banner-then-portrait slideshow`, JSON.stringify(kinds) === '["flat","slides"]', JSON.stringify(kinds));
  flatOk(view, await at(0, '__flat'));
  trackOk(view, await at(1, '__slider'));
  await pageOk(view, page, 2);
  if (SHOTS) { await at(0, '__flat'); await page.screenshot({ path: `${SHOTS}/missing-${view}-flat.png` }); await at(1, '__slider'); await page.screenshot({ path: `${SHOTS}/missing-${view}-slides.png` }); }
  await ctx.close();
}

await browser.close();
console.log(`\n${passes} passed, ${failures.length} failed`);
if (failures.length) { console.log('\n' + failures.map((f) => '🔴 ' + f).join('\n')); process.exit(1); }
