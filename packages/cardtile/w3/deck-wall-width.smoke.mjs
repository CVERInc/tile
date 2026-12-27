// No tile on the wall draws an invisible picture — measured in a real browser, at every width the parser accepts.
//
// 🩸 Why it exists: a `feature` with a `title` and a `cta` and no `w` is one column of six, about 44 px on a 390 px
// phone. On the wall such a tile had 24 px of padding on each side: more than the column. Its picture was drawn
// 0 × 0, and its words and its button hung out over the neighbouring columns. Nothing failed: the unit suite has no
// layout, and deck-composition.smoke.mjs recorded "0 × 0" in its receipt as a fact. (The picture has since been taken out
// of that padding: it runs to the tile's edges, and one column is too narrow for the words only. A slider still pads its
// picture.)
//
//   feature   with a `title` and a `cta`, a `title` only, a `cta` only, a body only, `label=on`, and bare; at no `w`
//             and `w=1`…`w=6`: the box the picture is drawn in, the tile, and whether anything of the tile (its
//             picture, its words, its button) reaches outside the tile's own box.
//   others    `link`, `social`, `profile`, `video`, `slides`, `embed` at the same widths: the tile, its picture where
//             it has one, and the same question.
//
// Held, at 390 × 844 and 1280 × 800, and at 660, 720 and 760 px wide (either side of the page width at which the wall
// reaches its full 648 px):
//   · every picture a tile has is at least MIN px on each side;
//   · nothing of a `feature`, a `video`, a `slides` or an `embed` reaches outside its tile (a `link`, a `social` and
//     a `profile` are reported in the table and not held: a one-column link cuts its words by design, and a
//     one-column profile is wider than its column — reported, not this file's to decide);
//   · the rule's reach (deck.css, "the wall: a tile is never left without room…"): on a wall narrower than its full width a
//     feature with words and a slider written one column wide take two columns; on the full wall they take one; every
//     other tile takes the columns it was written with at every size;
//   · CONTROL: with the rule taken out of the stylesheet, the one-column slider has no room for its picture again and the
//     titled one-column feature is back in one column (so the ruler is seen failing on the thing it is for).
//
//   PLAYWRIGHT=/path/to/playwright/index.js node packages/cardtile/w3/deck-wall-width.smoke.mjs [<base URL>]
//   … --engine chromium|webkit   (default: every engine this Playwright launches; the ones it could not are named)
//   … --table                    print the measured table (Markdown)
//   … --shots <folder>           photograph the wall into it
//   … --before                   measure with the rule taken out of the stylesheet (what the wall drew before it); no control
//
// The base URL scripts/test.sh hands every browser smoke is accepted and not used: the pages are the cardtile worker's
// own (serve/card-worker.mjs, answered in-process through page.route). Exits 1 on any failure, 2 when no engine launches.
import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import worker from '../serve/card-worker.mjs';

const args = process.argv.slice(2);
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] || '' : '');
const ENGINES = opt('--engine') ? [opt('--engine')] : ['chromium', 'webkit', 'firefox'];
const TABLE = args.includes('--table');
const BEFORE = args.includes('--before');   // measure with the rule taken out of the stylesheet: what the wall drew before it
const CONTROL = !BEFORE;
const SHOTS = opt('--shots');
const MIN = 20;   // px: the smallest side a picture may be drawn with: the side of the smallest glyph the wall draws (a social tile's icon)

const pw = await import(process.env.PLAYWRIGHT || 'playwright');
const lib = pw.default ?? pw;

const pic = (w, h) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#000080"/><rect x="${w / 20}" y="${h / 20}" width="${w * 0.9}" height="${h * 0.9}" fill="#ff0000"/></svg>`;
const IMG = 'img=http://card.test/_p/1600x900.svg';
const WIDTHS = ['', 'w=1', 'w=2', 'w=3', 'w=4', 'w=5', 'w=6'];
const FEATURE = {
  'title + cta': `feature {w} title=Heading cta=Go href=https://example.org/ ${IMG} %%`,
  'title only': `feature {w} title=Heading ${IMG} %%`,
  'cta only': `feature {w} cta=Go href=https://example.org/ ${IMG} %%`,
  'body only': `feature {w} ${IMG} %% Words`,
  'label=on': `feature {w} label=on alt=Label ${IMG} %%`,
  bare: `feature {w} ${IMG} %%`,
};
const OTHER = {
  link: 'link {w} %% [Read the full plan](https://example.org/plan)',
  social: 'social {w} %%\n\t[instagram](https://instagram.com/a)\n\t[youtube](https://youtube.com/@a)\n\t[github](https://github.com/a)',
  profile: 'profile {w} avatar=http://card.test/_p/400x400.svg %% One line.',
  video: 'video {w} yt=dQw4w9WgXcQ %%',
  slides: 'slides {w} kind=slider images=http://card.test/_p/1600x900.svg,http://card.test/_p/900x1200.svg %%',
  embed: 'embed {w} %% <p>One line.</p>',
};
// every specimen: its row in the table, its `w`, the tile as written
const SPEC = [];
for (const [kind, set] of [['feature', FEATURE], ['other', OTHER]]) for (const [name, src] of Object.entries(set)) for (const w of WIDTHS) SPEC.push({ kind, name, w, md: `- [ ] %% card: ${src.replace('{w}', w).replace(/  +/g, ' ')}` });
// 🔴 One tile to a run. Tiles that share a run pack into rows and one tile's height is then its row's; a text tile
// between two breaks the grid into runs (GEOMETRY.fullWidth), so each specimen is measured alone.
const FILE = ['---', 'card-page: m', 'title: Specimen', 'view: wall', '---', '', '## grid', '', ...SPEC.flatMap((s, i) => [s.md, `- [ ] %% card: text %% ${i}`]), ''].join('\n');
const store = { get: async (h) => (h === 'wall' ? FILE : null), async getWithMetadata(k) { return { value: await this.get(k), metadata: null }; } };

const failures = [];
let passes = 0;
const check = (name, ok, detail = '') => { if (ok) passes++; else { failures.push(`${name}${detail ? ' — ' + detail : ''}`); console.log(`   🔴 ${name}${detail ? ' — ' + detail : ''}`); } return ok; };

// `cut`: a pattern taken out of every stylesheet the worker answers with (the control)
async function measure(browser, [vw, vh], cut) {
  const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  let cuts = 0;
  await page.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if (u.host !== 'card.test') return route.abort();
    const m = /^\/_p\/(\d+)x(\d+)\.svg$/.exec(u.pathname);
    if (m) return route.fulfill({ contentType: 'image/svg+xml', body: pic(+m[1], +m[2]) });
    const r = await worker.fetch(new Request('http://x' + u.pathname + u.search), { CARDS: store, PREVIEW: 'true' });
    const headers = Object.fromEntries(r.headers); delete headers['content-length'];
    let body = Buffer.from(await r.arrayBuffer());
    if (cut && /css|html/.test(headers['content-type'] || '')) { const s = body.toString('utf8'); const t = s.split(cut).join(''); if (t !== s) { cuts++; body = Buffer.from(t); } }
    return route.fulfill({ status: r.status, headers, body });
  });
  await page.goto('http://card.test/wall');
  await page.waitForFunction(() => window.__deckBoot === 'ready' || !!document.querySelector('.deck-seg button'), null, { timeout: 15000 });
  await page.waitForTimeout(1500);
  await page.mouse.move(2, 2);
  const out = await page.evaluate(async () => {
    const cells = [...document.querySelectorAll('main .st-cell')].filter((c) => !c.classList.contains('st-prose'));
    const rows = []; const wall = document.querySelector('main .st-cells').getBoundingClientRect().width;
    for (const c of cells) {
      c.scrollIntoView({ block: 'center' });
      // the picture: what the tile is there to show. (A link's and a social tile's icons are not pictures.)
      const im = c.querySelector('img.st-gal-img, .st-figure img, .st-embed-video-poster, .st-embed-video-btn, .st-slider, .st-carousel, iframe');
      for (const g of c.querySelectorAll('img')) { g.loading = 'eager'; await Promise.race([g.decode().catch(() => {}), new Promise((r) => setTimeout(r, 2000))]); }
      const t = c.getBoundingClientRect(), box = (e) => { const r = e.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; };
      // what reaches outside the tile's own box: any element of it that is drawn (and its text), by more than a px
      let spill = 0; const who = [];
      for (const e of c.querySelectorAll('*')) { const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden' || cs.position === 'fixed') continue; const r = e.getBoundingClientRect(); if (!r.width && !r.height) continue;
        // a tile that clips its content (overflow hidden) shows nothing outside: only what is not clipped counts
        let clipped = false; for (let p = e.parentElement; p && p !== c.parentElement; p = p.parentElement) if (getComputedStyle(p).overflowX !== 'visible') { clipped = true; break; }
        if (clipped) continue;
        const d = Math.max(t.left - r.left, r.right - t.right, t.top - r.top, r.bottom - t.bottom); if (d > 1) { spill = Math.max(spill, d); who.push(e.className && typeof e.className === 'string' ? e.className.split(' ')[0] : e.tagName.toLowerCase()); } }
      // words that are cut: an element that holds text and is narrower than its text
      const cutWords = [...c.querySelectorAll('.st-gal-title,.st-gal-cta,.st-cell-title,.st-gal-label,.st-gal-eyebrow,.st-hero-name,.st-hero-bio')].filter((e) => e.textContent.trim() && getComputedStyle(e).display !== 'none' && (e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().width < 1)).map((e) => e.className.split(' ')[0]);
      // the columns the tile was given: the grid's own tracks, from the tile's computed placement
      const grid = c.parentElement, gs = getComputedStyle(grid), tracks = gs.gridTemplateColumns.split(' ').map(parseFloat), gap = parseFloat(gs.columnGap) || 0;
      const gc = getComputedStyle(c), sp = /span (\d+)/.exec(gc.gridColumnStart + ' ' + gc.gridColumnEnd), n = gc.gridColumnEnd === '-1' ? tracks.length : sp ? +sp[1] : 1;
      const given = tracks.slice(0, n).reduce((a, b) => a + b, 0) + gap * (n - 1);
      rows.push({ y: [Math.round(t.top + scrollY), Math.round(t.bottom + scrollY)], type: c.dataset.coralType || '', dataW: c.dataset.w, cols: n, over: Math.round(t.width - given), tile: box(c), pic: im ? box(im) : null, spill: Math.round(spill), who: [...new Set(who)], cutWords });
    }
    return { rows, wall: Math.round(wall) };
  });
  // photographs: the whole wall, and one per kind of tile (its seven widths, top to bottom: no `w`, then 1…6)
  if (SHOTS && (BEFORE || !cut)) { const stem = `${SHOTS}/wall-width-${browser.browserType().name()}-${vw}`; await page.screenshot({ path: `${stem}.png`, fullPage: true });
    if (out.rows.length === SPEC.length) for (let i = 0; i < SPEC.length; i += WIDTHS.length) { const y0 = Math.max(0, out.rows[i].y[0] - 12), y1 = out.rows[i + WIDTHS.length - 1].y[1] + 12;
      await page.screenshot({ path: `${stem}-${SPEC[i].kind === 'feature' ? 'feature-' : ''}${SPEC[i].name.replace(/[^a-z]+/g, '-')}.png`, fullPage: true, clip: { x: 0, y: y0, width: vw, height: y1 - y0 } }); } }
  await ctx.close();
  return { ...out, cuts };
}

// the fix's rule, as deck.css states it: taken out for the control
const RULE = /@container \(max-width:647\.98px\)\{[^{}]*\{grid-column:span 2\}\}/g;
// `below`, `nearly` (a wall of 646 px: 2 px short) and `full`: either side of the page width at which the wall reaches its
// full 648 px and the rule stops
const FULL = 648;
const SIZES = { phone: [390, 844], below: [660, 800], nearly: [720, 800], full: [760, 800], desktop: [1280, 800] };
const fmt = (b) => (b ? `${b[0]} × ${b[1]}` : '—');
let ran = 0;
for (const engine of ENGINES) {
  let browser;
  try { browser = await lib[engine].launch(); } catch (e) { console.log(`   · ${engine} did not launch (${String(e && e.message || e).split('\n')[0].slice(0, 80)}): not run`); continue; }
  ran++;
  console.log(`deck-wall-width smoke — ${engine} ${browser.version()}`);
  const M = {};
  for (const size of Object.keys(SIZES)) {
    const m = M[size] = await measure(browser, SIZES[size], BEFORE ? RULE : null);
    check(`${engine} ${size}: every specimen is on the wall`, m.rows.length === SPEC.length, `${m.rows.length} of ${SPEC.length}`);
    if (m.rows.length !== SPEC.length) continue;
    m.rows.forEach((r, i) => Object.assign(r, SPEC[i]));
    const small = m.rows.filter((r) => r.pic && (r.pic[0] < MIN || r.pic[1] < MIN));
    check(`${engine} ${size}: every picture is drawn at least ${MIN} px on each side, at every \`w\``, small.length === 0, small.map((r) => `${r.name} ${r.w || 'no w'}: ${fmt(r.pic)}`).join('; '));
    const noPic = m.rows.filter((r) => !r.pic && r.name !== 'link' && r.name !== 'social');
    check(`${engine} ${size}: CONTROL: every tile but a link and a social tile has a picture to measure`, noPic.length === 0, noPic.map((r) => `${r.name} ${r.w}`).join('; '));
    const out = m.rows.filter((r) => r.spill > 1 && (r.kind === 'feature' || ['video', 'slides', 'embed'].includes(r.name)));
    check(`${engine} ${size}: nothing of a feature, a video, a slides or an embed reaches outside its tile`, out.length === 0, out.map((r) => `${r.name} ${r.w || 'no w'}: ${r.spill} px (${r.who.join(', ')})`).join('; '));
    // the rule's reach: two columns for a padded tile written at one, only where the wall is narrower than its full width; nothing else moves
    const want = (r) => (r.name === 'bare' || r.name === 'label=on' || ['link', 'social', 'profile', 'video', 'embed'].includes(r.name) || m.wall >= FULL ? Math.max(1, +r.w.slice(2) || 1) : Math.max(2, +r.w.slice(2) || 1));
    const off = m.rows.filter((r) => r.cols !== want(r));
    if (!BEFORE) check(`${engine} ${size}: on a wall of ${m.wall} px a feature with words and a slider written one column wide take ${m.wall >= FULL ? 'one column' : 'two'}, and every other tile the columns it was written with`, off.length === 0, off.map((r) => `${r.name} ${r.w || 'no w'}: ${r.cols}`).join('; '));
    const wide = m.rows.filter((r) => r.over > 1);
    check(`${engine} ${size}: no tile is wider than the columns it was given`, wide.length === 0, wide.map((r) => `${r.name} ${r.w || 'no w'}: ${r.over} px`).join('; '));
  }
  if (CONTROL) {
    const m = await measure(browser, SIZES.phone, RULE);
    const [slides, titled] = ['slides', 'title + cta'].map((name) => m.rows[SPEC.findIndex((s) => s.name === name && s.w === '')]);
    check(`${engine}: CONTROL: with the rule taken out of the stylesheet, a slider with no \`w\` draws its picture under ${MIN} px`, m.cuts > 0 && !!slides && !!slides.pic && (slides.pic[0] < MIN || slides.pic[1] < MIN), `rule found ${m.cuts} times; picture ${slides && fmt(slides.pic)}`);
    check(`${engine}: CONTROL: … and the titled feature with no \`w\` is one column wide`, !!titled && titled.cols === 1, `${titled && titled.cols} columns`);
  }
  if (TABLE) {
    const cell = (r) => `${fmt(r.pic)} in ${fmt(r.tile)}${r.over > 1 ? `, **tile ${r.over} px wider than its ${r.cols} column${r.cols > 1 ? 's' : ''}**` : ''}${r.spill > 1 ? `, **${r.spill} px outside** (${r.who.join(', ')})` : ''}${r.cutWords.length ? `, words cut (${r.cutWords.join(', ')})` : ''}`;
    for (const size of Object.keys(SIZES)) {
      const m = M[size]; if (m.rows.length !== SPEC.length) continue;
      if (BEFORE && !m.cuts) console.log('💥 --before: the rule was not found in the stylesheet');
      console.log(`\n**${engine} ${browser.version()}, ${SIZES[size].join(' × ')}** (wall ${m.wall} px). Each cell: picture in tile, CSS px.\n`);
      console.log(`| tile | ${WIDTHS.map((w) => w || 'no `w`').join(' | ')} |\n|---|${WIDTHS.map(() => '---').join('|')}|`);
      for (const name of [...Object.keys(FEATURE), ...Object.keys(OTHER)]) console.log(`| ${FEATURE[name] ? 'feature, ' : ''}${name} | ${m.rows.filter((r) => r.name === name).map(cell).join(' | ')} |`);
    }
    console.log('');
  }
  await browser.close();
}
if (!ran) { console.log('💥 no engine launched'); process.exit(2); }
if (failures.length) { console.log('\n' + failures.map((f) => '🔴 ' + f).join('\n')); process.exit(1); }
console.log(`\n✅ ${passes} checks`);
