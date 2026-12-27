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
//   · the picture is at least MIN px on each side: at no `w`, `w=2`, `w=3` and `w=6`, at 390 px wide and at 1280;
//   · the picture meets the tile's top, left and right edges (its inner edges, inside the border), whole and in its own
//     proportions, and only the words are padded;
//   · the button is no wider than the room the words have, and its label stays inside it;
//   · the page does not scroll sideways.
//   Then, on the wall: the same tiles on the page without the deck's stylesheet and in the editor's canvas, right to left,
//   with square corners and with large ones, a picture that never arrives, and the keyboard's focus ring on each side.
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
import worker, { renderCardHTML } from '../serve/card-worker.mjs';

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
  ['long button, no w', `feature ${WIDE} title="Spring menu" cta="Reserve a table for this evening" href=https://example.org/ %%`],
  ['long words, no w', `feature ${WIDE} title="Reservierungsbestätigung" cta="Reservierungsbestätigung" href=https://example.org/ %%`],
  ['no link, w=2', `feature w=2 ${WIDE} title="Spring menu" %%`],
  ['very tall picture, w=3', `feature w=3 img=http://card.test/_p/300x1500.svg title="Spring menu" ${LINK} %%`],
  ['very wide picture, w=6', `feature w=6 img=http://card.test/_p/2400x240.svg title="Spring menu" ${LINK} %%`],
  ['a picture that never arrives, w=3', `feature w=3 img=http://card.test/_p/gone.svg title="Spring menu" ${LINK} %%`],
  ['a picture that never arrives, w=6', `feature w=6 img=http://card.test/_p/gone.svg title="Spring menu" ${LINK} %%`],
  ['no picture, w=6', `feature w=6 title="Spring menu" ${LINK} %% NEW`],
];
const GONE = '/gone.svg';
const file = (fm) => ['---', 'card-page: m', 'title: Specimen', ...fm, '---', '', '## grid', '',
  // a text tile between two breaks the grid into runs, so on the wall each specimen's height is its own
  ...SPEC.flatMap(([, md], i) => [`- [ ] %% card: ${md}`, `- [ ] %% card: text %% ${i}`]), ''].join('\n');
const FILES = {};
for (const theme of ['light', 'dark']) for (const [view, id] of [['wall', 'wall'], ['stack', 'stack'], ['list', 'list']]) FILES[`${view}-${theme}`] = file([`view: ${id}`, `theme: ${theme}`]);
// the same file as two other places draw it: the page without the deck (its stylesheet and script), and the editor's canvas
const OWN = {};
for (const theme of ['light', 'dark']) for (const [name, ctx] of [['plain', { deck: false }], ['editor', { editIndex: true }]]) OWN[`${name}-${theme}`] = renderCardHTML(FILES[`wall-${theme}`], { handle: 'm', ...ctx });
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
    if (u.pathname.endsWith(GONE)) return route.fulfill({ status: 404, body: '' });
    const own = OWN[u.pathname.slice(1)];
    if (own) return route.fulfill({ contentType: 'text/html; charset=utf-8', body: own });
    const r = await worker.fetch(new Request('http://x' + u.pathname + u.search), { CARDS: store, PREVIEW: 'true' });
    const headers = Object.fromEntries(r.headers); delete headers['content-length'];
    return route.fulfill({ status: r.status, headers, body: Buffer.from(await r.arrayBuffer()) });
  });
  await page.goto('http://card.test/' + handle);
  if (!OWN[handle]) {
    await page.waitForFunction(() => window.__deckBoot === 'ready' || !!document.querySelector('.deck-seg button'), null, { timeout: 15000 });
    await page.waitForTimeout(1800);   // the deal is over
  }
  await page.mouse.move(2, 2);
  await page.evaluate(() => {
    window.__caption = async (cell, side) => {
      const img = cell.querySelector('img.st-gal-img'), body = cell.querySelector('.st-gal-body'), title = cell.querySelector('.st-gal-title'), brow = cell.querySelector('.st-gal-eyebrow');
      if (img) { img.loading = 'eager'; await img.decode().catch(() => {}); }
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
      // the tile's inside: its box less its border, at the scale the pile draws it
      const cs = getComputedStyle(cell), scale = c.width / cell.offsetWidth, edge = (side) => parseFloat(cs[`border${side}Width`]) * scale;
      const inner = { top: c.top + edge('Top'), left: c.left + edge('Left'), right: c.right - edge('Right') };
      const pad = getComputedStyle(body), column = { left: b.left + parseFloat(pad.paddingLeft) * scale, right: b.right - parseFloat(pad.paddingRight) * scale };
      // the ink of the words, line by line: a box says nothing of a word that hangs out of it
      const lines = (el) => { const g = document.createRange(); g.selectNodeContents(el); return [...g.getClientRects()].filter((x) => x.width > 0); };
      const within = (x, y) => x.left >= y.left - 0.6 && x.right <= y.right + 0.6;
      const holds = (x) => x.top >= room.top - 1 && x.bottom <= room.bottom + 1 && x.left >= room.left - 1 && x.right <= room.right + 1;
      return { drawn: !!img && img.naturalWidth > 0, inner, gaps: i && [i.left - inner.left, inner.right - i.right, i.top - inner.top],
        shape: img && img.naturalWidth ? i.height - i.width * img.naturalHeight / img.naturalWidth : 0,
        column, aside: [column.left - inner.left, inner.right - column.right], strays: [title, brow, button].filter(Boolean).filter((el) => !lines(el).every((x) => within(x, column))).map((el) => el.className),
        buttonIn: !button || (within(box(button), column) && lines(button).every((x) => within(x, box(button)))),
        sideways: document.scrollingElement.scrollWidth - innerWidth,
        cell: c, img: i, body: b, ink, muted, title: title && getComputedStyle(title).color, brow: brow && getComputedStyle(brow).color,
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
  const px = (n) => (Math.round(n * 10) / 10 + 0).toFixed(1);
  rows.push(`| ${name} | ${size(m.cell)} | ${px(m.inner.right - m.inner.left)} | ${m.img ? px(m.img.width) : '—'} | ${m.gaps ? m.gaps.map(px).join(' / ') : '—'} | ${size(m.img)} | ${size(m.body)} | ${m.button ? `${px(m.button.width)} of ${px(m.column.right - m.column.left)}` : '—'} | ${m.sideways} |`);
  check(`${name}: nothing is painted over the picture`, !m.layer && m.painted.length === 0, JSON.stringify([m.layer, m.painted]));
  check(`${name}: the expected words and button are present`, !!m.title === md.includes('title=') && !!m.brow === md.includes('%% ') &&
    !!m.button === md.includes('cta=') && (!m.button || (m.button.width > 0 && m.button.height > 0)), where);
  if (phoneWall && md.includes(THREE)) check(`${name}: the phone heading spans three lines`, m.lines === 3, String(m.lines));
  check(`${name}: the title and eyebrow use the theme's ink and muted colour, with no shadow`,
    (!m.title || m.title === m.ink) && (!m.brow || m.brow === m.muted) && m.shadows.every((s) => s === 'none'),
    JSON.stringify({ title: m.title, ink: m.ink, brow: m.brow, muted: m.muted, shadows: m.shadows }));
  check(`${name}: the words are in flow, after the picture and under it`, m.position === 'static' && m.after && m.under, `${m.position}; ${where}`);
  check(`${name}: the picture and the words are all there to be read`, m.holds, where);
  check(`${name}: the page does not scroll sideways`, m.sideways <= 0, `${m.sideways} px`);
  if (md.includes('img=')) {
    check(`${name}: the button is no wider than the words' room, and its label is inside it`, m.buttonIn, JSON.stringify([m.button, m.column]));
    check(`${name}: no word reaches out of the words' room`, m.strays.length === 0, m.strays.join(', '));
    check(`${name}: the words keep room on both sides, the same on each`, Math.min(...m.aside) > 5 && Math.abs(m.aside[0] - m.aside[1]) < 1, JSON.stringify(m.aside));
  }
  if (md.includes(GONE)) { check(`${name}: a picture that never arrives leaves no blank`, !m.drawn && m.img.height < 1, where); return; }
  if (md.includes('img=')) {
    check(`${name}: the picture meets the tile's left, right and top edges`, m.gaps.every((x) => Math.abs(x) < 0.6), JSON.stringify(m.gaps));
    check(`${name}: the picture is whole, in its own proportions`, m.drawn && Math.abs(m.shape) < 1, `${m.shape} px off; ${where}`);
  }
  if (md.includes('img=')) check(`${name}: the picture is at least ${MIN} px on each side`, m.img && m.img.width >= MIN && m.img.height >= MIN, where);
  else check(`${name}: the words keep their padding without a picture`, !m.img && m.padding > 0, where);
}
const inks = {};
const CELLS = '.st-cells .st-gal-cell';
const nth = (page, i) => page.evaluate(([q, i]) => { const c = document.querySelectorAll(q)[i]; c.scrollIntoView({ block: 'center', behavior: 'instant' }); return window.__caption(c, null); }, [CELLS, i]);
/** where the tile is in the window, in whole pixels */
const boxOf = (page, i) => page.evaluate(([q, i]) => { const r = document.querySelectorAll(q)[i].getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }; }, [CELLS, i]);
/** the pixels of a part of the window: [r, g, b] at a point of it */
async function pixels(page, clip) {
  const png = (await page.screenshot({ clip })).toString('base64');
  const { w, h, d } = await page.evaluate(async (b64) => {
    const im = new Image(); im.src = 'data:image/png;base64,' + b64; await im.decode();
    const cv = document.createElement('canvas'); cv.width = im.width; cv.height = im.height;
    const g = cv.getContext('2d'); g.drawImage(im, 0, 0);
    return { w: im.width, h: im.height, d: [...g.getImageData(0, 0, im.width, im.height).data] };
  }, png);
  return { w, h, at: (x, y) => d.slice((y * w + x) * 4, (y * w + x) * 4 + 3) };
}
const isPicture = ([r, g, b]) => r > 180 && g < 40 && b < 90;   // #c03, what every picture here is made of
const W6 = SPEC.findIndex(([label]) => label === 'title + button, w=6');

async function wall(theme, where, name, vp) {
  const { ctx, page } = await open(`${where}-${theme}`, vp);
  const n = await page.evaluate((q) => document.querySelectorAll(q).length, CELLS);
  if (check(`${where}, ${theme}, ${name}: CONTROL: every specimen is on the wall`, n === SPEC.length, String(n))) {
    for (let i = 0; i < n; i++) {
      const m = await nth(page, i);
      inks[theme] = m.ink; hold(`${where}, ${theme}, ${name}`, SPEC[i], m, where === 'wall' && name === 'phone');
      if (SHOTS && where === 'wall' && !m.img) await page.locator(CELLS).nth(i).screenshot({ path: `${SHOTS}/no-picture-${theme}-${name}.png` });
    }
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/captioned-${where}-${theme}-${name}.png`, fullPage: true });
    if (name === 'phone') { await focus(`${where}, ${theme}`, page); await corners(`${where}, ${theme}`, page); await rightToLeft(`${where}, ${theme}`, page); }
  }
  await ctx.close();
}
async function focus(name, page) {
  await nth(page, W6);
  const b = await boxOf(page, W6), clip = { x: b.x - 6, y: b.y - 6, width: b.width + 12, height: b.height + 12 };
  const before = await pixels(page, clip);
  await page.keyboard.press('Shift');   // the ring is for a keyboard: the browser has to have seen one
  const on = await page.evaluate(([q, i]) => { const a = document.querySelectorAll(q)[i].querySelector('a.st-gal-link'); a.focus({ preventScroll: true }); return a.matches(':focus-visible'); }, [CELLS, W6]);
  await page.waitForTimeout(350);
  const after = await pixels(page, clip);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/focus-${name.replace(/\W+/g, '-')}.png`, clip });
  const moved = (x, y) => before.at(x, y).some((v, k) => Math.abs(v - after.at(x, y)[k]) > 24);
  // each side: of the lines across it, how many meet a changed pixel within 10 px of the edge of the photograph, corners aside
  const share = (to, meets) => { let hit = 0; for (let k = 40; k < to; k++) if (meets(k)) hit++; return hit / (to - 40); };
  const deep = [...Array(10).keys()], { w, h } = after;
  const sides = { top: share(w - 40, (x) => deep.some((d) => moved(x, d))), bottom: share(w - 40, (x) => deep.some((d) => moved(x, h - 1 - d))),
    left: share(h - 40, (y) => deep.some((d) => moved(d, y))), right: share(h - 40, (y) => deep.some((d) => moved(w - 1 - d, y))) };
  check(`${name}: the keyboard's focus ring is seen along all four sides of the tile`, on && Math.min(...Object.values(sides)) > 0.95, JSON.stringify([on, sides]));
  await page.evaluate(() => document.activeElement.blur());
}
async function corners(name, page) {
  // is the picture there, d px in and d px down from the tile's two top corners
  const probe = async () => { await nth(page, W6); const p = await pixels(page, await boxOf(page, W6)); return (d) => [isPicture(p.at(d, d)), isPicture(p.at(p.w - 1 - d, d))]; };
  const all = (pair, v) => pair.every((x) => x === v);
  const own = await probe();
  check(`${name}: the picture's top corners are cut by the tile's`, all(own(3), false) && all(own(9), true), JSON.stringify([own(3), own(9)]));
  const tag = await page.addStyleTag({ content: '.st-card .st-cell.st-gal-cell{border-radius:48px!important}' });
  const large = await probe();
  check(`${name}: …by large ones too`, all(large(9), false) && all(large(20), true), JSON.stringify([large(9), large(20)]));
  await tag.evaluate((e) => e.remove());
  await page.evaluate(() => document.querySelectorAll('.st-card').forEach((c) => c.classList.add('st-card-square')));
  const square = await probe();
  check(`${name}: …and a tile with square ones has a square picture`, all(square(3), true), JSON.stringify(square(3)));
}
async function rightToLeft(name, page) {
  await page.evaluate(() => { document.documentElement.dir = 'rtl'; });
  for (const i of [0, W6]) {
    const m = await nth(page, i);
    check(`${name}, right to left: ${SPEC[i][0]}: the picture still meets the tile's edges`, m.gaps.every((x) => Math.abs(x) < 0.6), JSON.stringify(m.gaps));
    check(`${name}, right to left: ${SPEC[i][0]}: the button starts at the right and stays in the words' room`, m.buttonIn && Math.abs(m.column.right - m.button.right) < 1, JSON.stringify([m.button, m.column]));
  }
}
async function pile(theme, view) {
  const { ctx, page } = await open(`${view}-${theme}`, [390, 844]);
  for (let i = 0; i < SPEC.length; i++) {
    await page.evaluate((i) => window.__deckJump(i), i * 2); await page.waitForTimeout(700);
    const m = await page.evaluate(([i, list]) => { const c = list ? document.querySelectorAll('.deck-stack > .deck-card')[i] : document.querySelector('.deck-card.is-top'); const side = c.querySelector('.deck-front'); return window.__caption(side.querySelector(':scope > .st-gal-cell'), side); }, [i * 2, view === 'list']);
    hold(`${view}, ${theme}`, SPEC[i], m);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/captioned-${view}-${theme}-${i}.png` });
  }
  await ctx.close();
}
// the places side by side: nearly all of a run is waiting for a page to settle
await Promise.all(['light', 'dark'].flatMap((theme) => [pile(theme, 'stack'), pile(theme, 'list'),
  (async () => { for (const where of ['wall', 'plain', 'editor']) for (const [name, vp] of [['phone', [390, 844]], ['desktop', [1280, 800]]]) await wall(theme, where, name, vp); })()]));
check('CONTROL: the two themes have different inks (the ink compared with is not one fixed colour)', !!inks.light && !!inks.dark && inks.light !== inks.dark, JSON.stringify(inks));
await browser.close();
if (TABLE) console.log(`\n| tile | tile, CSS px | inner width | picture width | picture to the tile's left / right / top edge | picture | words | button, of the room it has | sideways scroll |\n|---|---:|---:|---:|---:|---:|---:|---:|---:|\n${rows.sort().join('\n')}\n`);
if (failures.length) { console.log(`\n${passes} passed, ${failures.length} failed\n` + failures.map((f) => '🔴 ' + f).join('\n')); process.exit(1); }
console.log(`\n✅ ${passes} checks`);
