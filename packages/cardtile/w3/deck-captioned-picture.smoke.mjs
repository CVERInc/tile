// A picture with words of its own (`title`, `cta`, a body): the words are laid out UNDER the picture, inside the tile, and
// nothing is painted over the picture — measured in a real browser, in the three views, on a light theme and a dark one.
//
// 🩸 Why it exists: the tile used to carry a dark gradient, white words and a shadow, made for words that sat on a picture
// cut to fill the tile. The picture was later fitted whole inside the tile and that set stayed: the gradient turned the
// lower half of a light tile black, square-cornered outside the tile's rounded ones, and on the wall the words covered
// the picture (a `w=3` one almost entirely).
//
//   held, for every specimen in every view and theme:
//   · no gradient layer: nothing in the tile but the picture and its words, and no element of it paints a gradient;
//   · the title is the theme's ink (`--cp-ink`, resolved in the same tile) and neither it nor the eyebrow has a shadow;
//   · the words are in flow, after the picture, and start at or below its lower edge;
//   · the tile (the wall) or its side's scroll (a pile) holds the whole of the picture, the words and the button;
//   · the picture is at least MIN px on each side: at no `w`, `w=2`, `w=3` and `w=6`, at 390 px wide and at 1280.
//
//   PLAYWRIGHT=/path/to/playwright/index.js node packages/cardtile/w3/deck-captioned-picture.smoke.mjs [<base URL>]
//   … --engine chromium|webkit   (default chromium)
//   … --table                    print each tile, picture and words box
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
const TABLE = args.includes('--table');
const SHOTS = opt('--shots');
const MIN = 20;   // px: the smallest side a picture may be drawn with, as in deck-wall-width.smoke.mjs

const pw = await import(process.env.PLAYWRIGHT || 'playwright');
const lib = pw.default ?? pw;

const pic = (w, h) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#c03"/></svg>`;
const WIDE = 'img=http://card.test/_p/1600x900.svg', TALL = 'img=http://card.test/_p/900x1200.svg';
const LINK = 'cta="Read more" href=https://example.org/';
const LONG = 'title="A very long heading that nobody cut down before it was published, so that it takes many lines on a phone and still has to be read to its very end, wherever it is shown"';
const THREE = 'title="Blackberry shortcake collection"';
const SPEC = [
  ...['', 'w=2 ', 'w=3 ', 'w=6 '].map((w) => [`title + button, ${w.trim() || 'no w'}`, `feature ${w}${WIDE} title="Spring menu" ${LINK} %%`]),
  ['3:4 picture, w=6', `feature w=6 ${TALL} title="Spring menu" ${LINK} %%`],
  ['long title, w=3', `feature w=3 ${WIDE} ${LONG} ${LINK} %%`],
  ['long title over a 3:4 picture, w=6', `feature w=6 ${TALL} ${LONG} ${LINK} %%`],
  ['eyebrow, w=6', `feature w=6 ${WIDE} title="Spring menu" ${LINK} %% NEW`],
  ['a sentence of body text, w=6', `feature w=6 ${WIDE} title="Spring menu" ${LINK} %% Every dish on this page is made the same morning, from what the market had.`],
  ['title only, w=3', `feature w=3 ${WIDE} ${THREE} %%`],
  ['body only, w=6', `feature w=6 ${WIDE} %% Available until noon`],
  ['button only, w=6', `feature w=6 ${WIDE} ${LINK} %%`],
  ['no picture, w=6', `feature w=6 title="Spring menu" ${LINK} %% NEW`],
];
const file = (fm) => ['---', 'card-page: m', 'title: Specimen', ...fm, '---', '', '## grid', '',
  // a text tile between two breaks the grid into runs, so on the wall each specimen's height is its own
  ...SPEC.flatMap(([, md], i) => [`- [ ] %% card: ${md}`, `- [ ] %% card: text %% ${i}`]), ''].join('\n');
const FILES = {};
for (const theme of ['light', 'dark']) for (const [view, id] of [['wall', 'wall'], ['stack', 'stack'], ['list', 'list']]) FILES[`${view}-${theme}`] = file([`view: ${id}`, `theme: ${theme}`]);
const store = { get: async (h) => FILES[h] ?? null, async getWithMetadata(k) { return { value: await this.get(k), metadata: null }; } };

let browser;
try { browser = await lib[ENGINE].launch(); } catch (e) { console.log(`💥 ${ENGINE} did not launch: ${String(e && e.message || e).split('\n')[0]}`); process.exit(2); }
console.log(`deck-captioned-picture smoke — ${ENGINE} ${browser.version()}`);

const failures = [];
let passes = 0;
const check = (name, ok, detail = '') => { if (ok) passes++; else { failures.push(`${name}${detail ? ' — ' + detail : ''}`); console.log(`   🔴 ${name}${detail ? ' — ' + detail : ''}`); } return ok; };

async function open(handle, [vw, vh]) {
  const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if (u.host !== 'card.test') return route.abort();
    const m = /^\/_p\/(\d+)x(\d+)\.svg$/.exec(u.pathname);
    if (m) return route.fulfill({ contentType: 'image/svg+xml', body: pic(+m[1], +m[2]) });
    const r = await worker.fetch(new Request('http://x' + u.pathname + u.search), { CARDS: store, PREVIEW: 'true' });
    const headers = Object.fromEntries(r.headers); delete headers['content-length'];
    return route.fulfill({ status: r.status, headers, body: Buffer.from(await r.arrayBuffer()) });
  });
  await page.goto('http://card.test/' + handle);
  await page.waitForFunction(() => window.__deckBoot === 'ready' || !!document.querySelector('.deck-seg button'), null, { timeout: 15000 });
  await page.waitForTimeout(1800);   // the deal is over
  await page.mouse.move(2, 2);
  await page.evaluate(() => {
    window.__caption = async (cell, side) => {
      const img = cell.querySelector('img.st-gal-img'), body = cell.querySelector('.st-gal-body'), title = cell.querySelector('.st-gal-title'), brow = cell.querySelector('.st-gal-eyebrow');
      if (img) { img.loading = 'eager'; await img.decode(); }
      const box = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; };
      const probe = document.createElement('span'); probe.style.color = 'var(--cp-ink)'; cell.appendChild(probe);
      const ink = getComputedStyle(probe).color;
      probe.style.color = 'var(--cp-muted)';
      const muted = getComputedStyle(probe).color; probe.remove();
      // where the content may be: the tile on the wall; on a pile, everything the side can scroll to
      if (side) side.scrollTop = 0;
      const s = side && box(side), k = side ? s.height / side.offsetHeight : 1;
      const room = side ? { top: s.top, bottom: s.top + side.scrollHeight * k, left: s.left, right: s.right } : box(cell);
      const c = box(cell), i = img && box(img), b = box(body);
      const button = body.querySelector('.st-gal-cta');
      const range = document.createRange();
      if (title) range.selectNodeContents(title);
      const holds = (x) => x.top >= room.top - 1 && x.bottom <= room.bottom + 1 && x.left >= room.left - 1 && x.right <= room.right + 1;
      return { cell: c, img: i, body: b, ink, muted, title: title && getComputedStyle(title).color, brow: brow && getComputedStyle(brow).color,
        lines: range.getClientRects().length, button: button && box(button), padding: parseFloat(getComputedStyle(body).paddingLeft),
        shadows: [title, brow].filter(Boolean).map((e) => getComputedStyle(e).textShadow),
        layer: !!cell.querySelector('.st-gal-scrim'), painted: [cell, ...cell.querySelectorAll('*')].filter((e) => /gradient/.test(getComputedStyle(e).backgroundImage)).map((e) => String(e.className)),
        position: getComputedStyle(body).position, after: !img || !!(img.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING), under: !i || b.top >= i.bottom - 0.5,
        holds: (!i || holds(i)) && holds(b) && [...body.children].every((el) => holds(box(el))) };
    };
  });
  return { ctx, page };
}
const size = (b) => b ? `${Math.round(b.width)} × ${Math.round(b.height)}` : '—';
const rows = [];
function hold(view, [label, md], m, phoneWall = false) {
  const name = `${view}: ${label}`;
  const where = `tile ${size(m.cell)}, picture ${size(m.img)}, words ${size(m.body)}, button ${size(m.button)}` +
    (m.img ? `; the words start ${Math.round(m.body.top - m.img.bottom)} px under the picture's lower edge` : '');
  rows.push(`| ${name} | ${size(m.cell)} | ${size(m.img)} | ${size(m.body)} |`);
  check(`${name}: nothing is painted over the picture`, !m.layer && m.painted.length === 0, JSON.stringify([m.layer, m.painted]));
  check(`${name}: the expected words and button are present`, !!m.title === md.includes('title=') && !!m.brow === md.includes('%% ') &&
    !!m.button === md.includes('cta=') && (!m.button || (m.button.width > 0 && m.button.height > 0)), where);
  if (phoneWall && md.includes(THREE)) check(`${name}: the phone heading spans three lines`, m.lines === 3, String(m.lines));
  check(`${name}: the title and eyebrow use the theme's ink and muted colour, with no shadow`,
    (!m.title || m.title === m.ink) && (!m.brow || m.brow === m.muted) && m.shadows.every((s) => s === 'none'),
    JSON.stringify({ title: m.title, ink: m.ink, brow: m.brow, muted: m.muted, shadows: m.shadows }));
  check(`${name}: the words are in flow, after the picture and under it`, m.position === 'static' && m.after && m.under, `${m.position}; ${where}`);
  check(`${name}: the picture and the words are all there to be read`, m.holds, where);
  if (md.includes('img=')) check(`${name}: the picture is at least ${MIN} px on each side`, m.img && m.img.width >= MIN && m.img.height >= MIN, where);
  else check(`${name}: the words keep their padding without a picture`, !m.img && m.padding > 0, where);
}
const inks = {};
// the two themes side by side: nearly all of a run is waiting for the page to settle
await Promise.all(['light', 'dark'].map(async (theme) => {
  for (const [name, vp] of [['phone', [390, 844]], ['desktop', [1280, 800]]]) {
    const { ctx, page } = await open(`wall-${theme}`, vp);
    const n = await page.evaluate(() => document.querySelectorAll('main .st-gal-cell').length);
    if (check(`wall, ${theme}, ${name}: CONTROL: every specimen is on the wall`, n === SPEC.length, String(n))) for (let i = 0; i < n; i++) {
      const m = await page.evaluate((i) => { const c = document.querySelectorAll('main .st-gal-cell')[i]; c.scrollIntoView({ block: 'center' }); return window.__caption(c, null); }, i);
      inks[theme] = m.ink; hold(`wall, ${theme}, ${name}`, SPEC[i], m, name === 'phone');
      if (SHOTS && !m.img) await page.locator('main .st-gal-cell').nth(i).screenshot({ path: `${SHOTS}/no-picture-${theme}-${name}.png` });
    }
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/captioned-wall-${theme}-${name}.png`, fullPage: true });
    await ctx.close();
  }
  for (const view of ['stack', 'list']) {
    const { ctx, page } = await open(`${view}-${theme}`, [390, 844]);
    for (let i = 0; i < SPEC.length; i++) {
      await page.evaluate((i) => window.__deckJump(i), i * 2); await page.waitForTimeout(700);
      const m = await page.evaluate(([i, list]) => { const c = list ? document.querySelectorAll('.deck-stack > .deck-card')[i] : document.querySelector('.deck-card.is-top'); const side = c.querySelector('.deck-front'); return window.__caption(side.querySelector(':scope > .st-gal-cell'), side); }, [i * 2, view === 'list']);
      hold(`${view}, ${theme}`, SPEC[i], m);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/captioned-${view}-${theme}-${i}.png` });
    }
    await ctx.close();
  }
}));
check('CONTROL: the two themes have different inks (the ink compared with is not one fixed colour)', !!inks.light && !!inks.dark && inks.light !== inks.dark, JSON.stringify(inks));
await browser.close();
if (TABLE) console.log(`\n| tile | tile, CSS px | picture | words |\n|---|---:|---:|---:|\n${rows.sort().join('\n')}\n`);
if (failures.length) { console.log(`\n${passes} passed, ${failures.length} failed\n` + failures.map((f) => '🔴 ' + f).join('\n')); process.exit(1); }
console.log(`\n✅ ${passes} checks`);
