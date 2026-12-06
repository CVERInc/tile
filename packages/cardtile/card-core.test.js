// cardtile model tests — plain Node. Flat cell list ↔ markdown (board-core + sitetile markers),
// 2D first-fit pack honouring w×h (incl. true row-span), idempotent round-trip, pure reorder.
//   run: node card-core.test.js

import assert from 'node:assert/strict';
import { parseCard, serializeCard, packGrid, reorder, setSpan, clampSpan, cellToRaw, setTitle, setToken, quoteParam } from './card-core.js';

let passed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message ? e.message : e)); process.exitCode = 1; }
};

const F = '```';
const MD = [
  '---', 'card-page: aster', 'title: Aster', '---', '',
  '## grid', '',
  "- [ ] %% card: text w=3 %% Hi, I'm **Aster** — webcomic artist.",
  '- [ ] %% card: image w=1 h=2 %% ![cover](/assets/cover.jpg)',
  '- [ ] %% card: button w=1 %% [Patreon](https://patreon.com/asterdraws)',
  '- [ ] %% card: link w=1 %% [Instagram](https://instagram.com/aster.draws)',
  '- [ ] %% card: events w=2 %%',
  '\t' + F,
  '\t{',
  '\t  "source": "discord:guild123",',
  '\t  "show_count": 3',
  '\t}',
  '\t' + F,
].join('\n') + '\n';

test('serializeCard refuses a multiline asset mime', () => {
  const model = parseCard(MD);
  model.assets = { picture: { mime: 'image/gif\nextra', b64: 'QUJD' } };
  assert.throws(() => serializeCard(model), /line break/i);
});

test('Cards writers refuse line breaks in single-line fields', () => {
  for (const br of ['\n', '\r', '\r\n', '\u2028', '\u2029']) {
    const value = `first${br}second`;
    const headings = [
      (m) => { m.lane = value; },
      (m) => { m.blocks.push({ label: value, start: m.cells.length, count: 0 }); },
      (m) => { m.drawers = [{ id: value, title: 'Details', cells: [] }]; },
      (m) => { m.drawers = [{ id: 'details', title: value, cells: [] }]; },
    ];
    for (const edit of headings) {
      const model = parseCard(MD);
      edit(model);
      if (/[\r\n]/.test(br)) assert.throws(() => serializeCard(model), /line break/i);
      else assert.ok(serializeCard(model).includes(value));
    }
    const edits = [
      (m) => { m.cells[0].type = value; },
      (m) => { m.cells[0].rawParams = `title="${value}"`; },
      (m) => { m.drawers = [{ id: 'details', cells: [{ type: 'text', rawParams: value }] }]; },
      (m) => { m.assets = { [value]: { mime: 'image/png', b64: 'QUJD' } }; },
      (m) => { m.assets = { picture: { mime: value, b64: 'QUJD' } }; },
    ];
    for (const edit of edits) {
      const model = parseCard(MD);
      edit(model);
      assert.throws(() => serializeCard(model), /line break/i);
    }
    assert.throws(() => cellToRaw({ type: value }), /line break/i);
    assert.throws(() => cellToRaw({ type: 'text', rawParams: value }), /line break/i);
    assert.throws(() => setTitle(parseCard(MD), value), /line break/i);
    assert.throws(() => quoteParam(value), /line break/i);
    assert.throws(() => setToken('', 'title', value), /line break/i);
    assert.throws(() => setToken('', value, 'title'), /line break/i);
    assert.throws(() => setToken(value, 'title', 'title'), /line break/i);
  }
});

test('saved headings keep Unicode separators byte for byte', () => {
  for (const br of ['\u2028', '\u2029']) {
    for (const heading of [`Main${br}view`, `back: more | More${br}details`]) {
      const md = `## grid\n\n- [ ] %% card: text %% Hello\n\n\n## ${heading}\n\n- [ ] %% card: text %% Details\n`;
      assert.equal(serializeCard(parseCard(md)), md);
    }
  }
});

test('body and asset lines use the file reader line endings', () => {
  for (const br of ['\r', '\r\n', '\n']) {
    const body = `First${br}Second`;
    assert.equal(cellToRaw({ type: 'text', body }), '- [ ] %% card: text %%\n\tFirst\n\tSecond');
    const model = parseCard('## grid\n- [ ] %% card: text %% Hello\n');
    model.cells[0].body = body;
    model.assets = { picture: { mime: 'image/png', b64: `QUJD${br}REVG` } };
    const out = serializeCard(model);
    assert.ok(!out.includes('\r'));
    const loaded = parseCard(out);
    assert.equal(loaded.cells.length, 1);
    assert.equal(loaded.blocks.length, 1);
    assert.equal(loaded.cells[0].body, 'First\nSecond');
    assert.equal(loaded.assets.picture.b64, 'QUJD\nREVG');
  }
});

test('Cards writers preserve spaces, quoted parameters and multiline document content', () => {
  const model = parseCard(MD);
  model.lane = 'Main view';
  model.pre += '\nIntroductory prose\nAnother line\n';
  model.post = '\nClosing prose\nAnother line\n';
  model.cells[0].rawParams = 'w=3 title="Two words" sub="文字\ttext"';
  model.cells[0].body = 'First paragraph\n\nSecond paragraph';
  model.drawers = [{ id: 'details', title: 'More details', cells: [model.cells[4]] }];
  model.assets = { picture: { mime: 'image/svg+xml', b64: 'QUJD' } };
  const before = structuredClone(model);
  const out = serializeCard(model);
  const loaded = parseCard(out);
  assert.deepEqual(model, before);
  assert.equal(loaded.cells[0].rawParams, model.cells[0].rawParams);
  assert.equal(loaded.cells[0].body, model.cells[0].body);
  assert.equal(loaded.drawers[0].cells[0].body, model.cells[4].body);
  assert.equal(loaded.drawers[0].title, 'More details');
  assert.equal(loaded.lane, 'Main view');
  assert.ok(out.includes(model.pre) && out.includes(model.post));
  assert.equal(quoteParam('Two words'), '"Two words"');
  assert.equal(setToken('w=3', 'title', quoteParam('Two words')), 'w=3 title="Two words"');
  assert.match(setTitle(model, 'Two words').pre, /title: Two words/);
});

// ── parse / model ──────────────────────────────────────────────────────────────────────────────
test('flattens to an ordered cell list (types in document order)', () => {
  const m = parseCard(MD);
  assert.equal(m.cols, 6);
  assert.deepEqual(m.cells.map((c) => c.type), ['text', 'image', 'button', 'link', 'events']);
});

test('span params parsed (w / h)', () => {
  const m = parseCard(MD);
  assert.equal(m.cells[0].params.w, '3');
  assert.equal(m.cells[1].params.w, '1');
  assert.equal(m.cells[1].params.h, '2');
  assert.equal(m.cells[4].params.w, '2');
});

// A Card is six columns — the number, not a knob. `cols:` was a frontmatter field with a default of
// 3 that every real card overrode to 6, so it was a decision wearing a preference's clothes. It is
// now ignored wherever it appears, which is what makes a stray `cols: 2` unable to break a card.
test('a Card is six columns, and a leftover cols: in frontmatter cannot change that', () => {
  assert.equal(parseCard('---\ncard-page: x\n---\n\n## grid\n\n- [ ] %% card: text %% hi\n').cols, 6);
  assert.equal(parseCard('---\ncard-page: x\ncols: 2\n---\n\n## grid\n\n- [ ] %% card: text %% hi\n').cols, 6);
});

// ── fenced-JSON / body indentation rule ──────────────────────────────────────────────────────────
test('heavy widget fenced-JSON body preserved INCL. 2-space internal indent', () => {
  const ev = parseCard(MD).cells[4];
  assert.equal(ev.type, 'events');
  assert.ok(ev.body.startsWith('```') && ev.body.trimEnd().endsWith('```'), 'fenced');
  assert.ok(ev.body.includes('  "source": "discord:guild123"'), '2-space JSON indent survives');
});

test('a body line that LOOKS like a heading/card/fence stays inside the cell (never a new lane/card)', () => {
  const md = ['---', 'card-page: x', '---', '', '## grid', '',
    '- [ ] %% card: text %%', '\t## not a heading', '\t- [ ] not a new card', '\tplain', '',
    '- [ ] %% card: button w=1 %% [Go](/go)'].join('\n') + '\n';
  const m = parseCard(md);
  assert.equal(m.cells.length, 2, 'still 2 cells (the look-alike lines did NOT split anything)');
  assert.ok(m.cells[0].body.includes('## not a heading'), 'heading-like line kept verbatim');
  assert.ok(m.cells[0].body.includes('- [ ] not a new card'), 'card-like line kept verbatim');
});

// ── 2D pack (w col-span + h row-span真排) ────────────────────────────────────────────────────────
test('packGrid: w col-span + h row-span occupy real cells; later cells flow around (no overlap)', () => {
  // pack into 3 columns explicitly — packGrid takes the width as an argument, which is the level
  // where a width belongs now that a Card's own width is fixed.
  const { placements, rows, cols } = packGrid({ ...parseCard(MD), cols: 3 });
  assert.equal(cols, 3);
  const pos = Object.fromEntries(placements.map((p) => [p.type, p]));
  assert.deepEqual({ row: pos.text.row, col: pos.text.col, w: pos.text.w, h: pos.text.h }, { row: 0, col: 0, w: 3, h: 1 });
  assert.deepEqual({ row: pos.image.row, col: pos.image.col, w: pos.image.w, h: pos.image.h }, { row: 1, col: 0, w: 1, h: 2 });  // spans rows 1-2
  assert.deepEqual({ row: pos.button.row, col: pos.button.col }, { row: 1, col: 1 });
  assert.deepEqual({ row: pos.link.row, col: pos.link.col }, { row: 1, col: 2 });
  assert.deepEqual({ row: pos.events.row, col: pos.events.col, w: pos.events.w }, { row: 2, col: 1, w: 2 });  // flows around the row-spanning image
  assert.equal(rows, 3);
});

test('packGrid: no two cells overlap (防醜 — no collisions, no manual gaps)', () => {
  const { placements } = packGrid({ ...parseCard(MD), cols: 3 });
  const seen = new Set();
  for (const p of placements) {
    for (let dr = 0; dr < p.h; dr++) for (let dc = 0; dc < p.w; dc++) {
      const key = (p.row + dr) + ',' + (p.col + dc);
      assert.ok(!seen.has(key), 'overlap at ' + key);
      seen.add(key);
    }
  }
});

test('packGrid: w wider than cols is clamped to cols', () => {
  const m = parseCard('---\ncard-page: x\n---\n\n## grid\n\n- [ ] %% card: text w=3 %% hi\n');
  assert.equal(packGrid({ ...m, cols: 2 }).placements[0].w, 2, 'w=3 clamped to cols=2');
});

// ── packGrid at size (tile#362) ────────────────────────────────────────────────────────────────
// packGrid used to stop searching past row 10,000 and leave the cell out of `placements` without
// saying so. The renderer iterates `placements`, so those cells were missing from the page.
const spanCell = (w, h) => ({ type: 'text', params: { ...(w ? { w: String(w) } : {}), ...(h ? { h: String(h) } : {}) }, rawParams: '', body: '' });

const assertPackedWhole = (g, n) => {
  assert.equal(g.placements.length, n, `${g.placements.length} of ${n} cells placed`);
  const occupied = new Set();
  g.placements.forEach((p, i) => {
    assert.equal(p.index, i, 'placements are in cell order, one per cell');
    for (let dr = 0; dr < p.h; dr++) for (let dc = 0; dc < p.w; dc++) {
      const key = (p.row + dr) * g.cols + (p.col + dc);
      assert.ok(p.col + dc < g.cols && p.row + dr < g.rows, 'inside the grid');
      assert.ok(!occupied.has(key), 'overlap at row ' + (p.row + dr));
      occupied.add(key);
    }
  });
};

test('packGrid places every one of 40,000 width-2 cells (it stopped at 30,003, row 10,000)', () => {
  const n = 40000;
  const g = packGrid({ cells: Array.from({ length: n }, () => spanCell(2)), cols: 6 });
  assertPackedWhole(g, n);
  assert.equal(g.rows, Math.ceil(n / 3), 'three width-2 cells to a six-column row');
  assert.deepEqual([g.placements[n - 1].row, g.placements[n - 1].col], [13333, 0]);
});

test('packGrid places every cell past row 10,000 when cells are tall, not only when there are many', () => {
  // 2,000 full-width h=6 cells = 12,000 rows: under the 5,000-cell mark, still past the old cap
  const n = 2000;
  const g = packGrid({ cells: Array.from({ length: n }, () => spanCell(6, 6)), cols: 6 });
  assertPackedWhole(g, n);
  assert.equal(g.rows, 6 * n);
});

// The old loop, verbatim (row cap included — no input below reaches it). It is the definition
// of where a cell goes; the new packGrid has to agree with it cell for cell, and on `rows`.
function packGridBefore362(model) {
  const cols = Math.max(1, model.cols || 6);
  const occ = [];
  const ensureRow = (r) => { while (occ.length <= r) occ.push(new Array(cols).fill(false)); };
  const fits = (r, c, w, h) => {
    if (c + w > cols) return false;
    for (let dr = 0; dr < h; dr++) { ensureRow(r + dr); for (let dc = 0; dc < w; dc++) if (occ[r + dr][c + dc]) return false; }
    return true;
  };
  const mark = (r, c, w, h) => { for (let dr = 0; dr < h; dr++) { ensureRow(r + dr); for (let dc = 0; dc < w; dc++) occ[r + dr][c + dc] = true; } };
  const placements = [];
  (model.cells || []).forEach((cell, index) => {
    const w = Math.min(clampSpan(cell.params.w, 6), cols);
    const h = clampSpan(cell.params.h, 6);
    let r = 0, done = false;
    while (!done) {
      ensureRow(r);
      for (let c = 0; c < cols; c++) {
        if (fits(r, c, w, h)) { mark(r, c, w, h); placements.push({ cell, index, row: r, col: c, w, h, type: cell.type }); done = true; break; }
      }
      r++;
      if (r > 10000) { done = true; }
    }
  });
  return { placements, rows: occ.length, cols };
}

test('packGrid puts every cell exactly where the old first-fit loop did (holes are back-filled, not a skyline)', () => {
  const same = (model, label) => assert.deepEqual(packGrid(model), packGridBefore362(model), label);
  // every card in the repository the engine has fixtures for
  same(parseCard(MD), 'MD');
  same({ ...parseCard(MD), cols: 3 }, 'MD in three columns');
  same({ cells: [] }, 'empty');
  // a hole above a tall cell that a later small cell fills: a per-column-height packer gets this wrong
  const holes = { cells: [spanCell(4), spanCell(1, 3), spanCell(2), spanCell(1), spanCell(1)], cols: 6 };
  same(holes, 'back-fill');
  assert.deepEqual(packGrid(holes).placements.map((p) => [p.row, p.col]), [[0, 0], [0, 4], [1, 0], [0, 5], [1, 2]]);
  // seeded random models: mixed widths and heights, unparseable spans, 1 to 9 columns
  let s = 362;
  const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) / 2 ** 32);
  for (let k = 0; k < 400; k++) {
    const cols = 1 + Math.floor(rnd() * 9);
    const cells = Array.from({ length: 1 + Math.floor(rnd() * 150) }, () => {
      const c = spanCell(rnd() < 0.85 ? 1 + Math.floor(rnd() * 7) : 0, rnd() < 0.4 ? 1 + Math.floor(rnd() * 4) : 0);
      if (rnd() < 0.03) c.params.w = 'wide';
      return c;
    });
    same({ cells, cols }, 'random model ' + k);
  }
});

// A wall-clock bound, so it is generous: on main these took 133 ms and 2,184 ms on the shared
// test machine, and with the per-shape cursor 0.5 ms and 4.2 ms. The bound fails a quadratic pack
// at 20,000 by an order of magnitude and leaves a linear one two orders of headroom. Best of three,
// so one unlucky scheduling slice does not fail it.
test('packGrid packs 5,000 cells in under 40 ms and 20,000 in under 200 ms (it was quadratic)', () => {
  for (const [n, bound] of [[5000, 40], [20000, 200]]) {
    const cells = Array.from({ length: n }, (_, i) => spanCell(1 + (i % 3)));
    let best = Infinity;
    for (let run = 0; run < 3; run++) {
      const t0 = performance.now();
      const g = packGrid({ cells, cols: 6 });
      best = Math.min(best, performance.now() - t0);
      assert.equal(g.placements.length, n);
    }
    assert.ok(best < bound, `${n} cells took ${best.toFixed(1)} ms (bound ${bound} ms)`);
  }
});

// ── round-trip (idempotent) + reorder ────────────────────────────────────────────────────────────
test('serialize(parse) is a stable fixpoint (idempotent)', () => {
  const once = serializeCard(parseCard(MD));
  assert.equal(serializeCard(parseCard(once)), once);
});

test('round-trip preserves model (cells + 2D pack)', () => {
  const a = parseCard(MD);
  const b = parseCard(serializeCard(a));
  assert.deepEqual(b.cells, a.cells);
  assert.deepEqual(packGrid(b).placements.map((p) => [p.type, p.row, p.col, p.w, p.h]),
                   packGrid(a).placements.map((p) => [p.type, p.row, p.col, p.w, p.h]));
});

test('reorder (drag→drop) is a pure flat-list move; result re-serializes idempotently', () => {
  const m = parseCard(MD);
  const moved = reorder(m, 4, 0);                       // drag events to the front
  assert.deepEqual(moved.cells.map((c) => c.type), ['events', 'text', 'image', 'button', 'link']);
  assert.deepEqual(m.cells.map((c) => c.type), ['text', 'image', 'button', 'link', 'events'], 'original untouched (pure)');
  const out = serializeCard(moved);
  assert.equal(serializeCard(parseCard(out)), out, 'still idempotent after the move');
});

// ── setSpan (③ span-resize commit path) ─────────────────────────────────────────────────────────
test('setSpan: writes w/h into rawParams (and params); survives round-trip', () => {
  const m = parseCard(MD);
  m.cells[2] = setSpan(m.cells[2], 2, 1, m.cols);      // button 1×1 → 2×1
  assert.equal(m.cells[2].rawParams, 'w=2');
  assert.equal(m.cells[2].params.w, '2');
  const re = parseCard(serializeCard(m));
  assert.equal(re.cells[2].params.w, '2', 'w=2 round-trips through markdown');
});

// 🔴 REWRITTEN 2026-07-29. These two used to assert `setSpan(…, h) keeps h` — an assertion of the
// behaviour that was retired in 74f83d8, when `h` left the renderer and all three cards for one
// layout model where height comes from content. The old test would have defended the resurrection of
// a dead token by an editor's resize gesture. The stronger claim now lives in round-trip.test.mjs.
test('setSpan: sets w and never writes h, which the renderer no longer honours', () => {
  const cell = { type: 'events', rawParams: 'w=2 h=2', params: { w: '2', h: '2' }, body: '' };
  assert.equal(setSpan(cell, 3, 3, 6).rawParams, 'w=3 h=2',
    'a resize sets w and leaves an author’s existing h exactly where it was');
  const fresh = { type: 'events', rawParams: 'w=2', params: { w: '2' }, body: '' };
  assert.equal(setSpan(fresh, 3, 3, 6).rawParams, 'w=3', 'no h token is ever introduced');
  const withCta = { type: 'button', rawParams: 'cta="Go"→/x', params: {}, body: '' };
  assert.equal(setSpan(withCta, 2, 1, 3).rawParams, 'cta="Go"→/x w=2', 'other params preserved, w appended');
});

test('setSpan: clamps w to cols and to the 1..6 ceiling', () => {
  const cell = { type: 'text', rawParams: '', params: {}, body: '' };
  assert.equal(setSpan(cell, 9, 1, 2).rawParams, 'w=2', 'w clamped to cols=2');
  assert.equal(setSpan(cell, 9, 9, 5).rawParams, 'w=5', 'w clamped to maxW=5, and no h is written');
  assert.equal(setSpan(cell, 0, 0, 3).rawParams, 'w=1', 'floor at 1×1');
});

// ── clampSpan unit ───────────────────────────────────────────────────────────────────────────────
test('clampSpan: 1..3 ceiling, missing → 1', () => {
  assert.equal(clampSpan('2', 3), 2);
  assert.equal(clampSpan('9', 3), 3);
  assert.equal(clampSpan(undefined, 3), 1);
  assert.equal(clampSpan('0', 3), 1);
});


// ── drawer lanes (depth without pages) ───────────────────────────────────────────────────────────
const DRAWER_MD = [
  '---', 'card-page: x', 'cols: 6', '---', '',
  '## grid', '',
  '- [ ] %% card: link w=2 h=2 %% [About](#about)',
  '',
  '## drawer: about', '',
  '- [ ] %% card: section %% 關於',
  '- [ ] %% card: text w=6 h=2 %% hello',
].join('\n') + '\n';

test('drawer lanes are kept SEPARATE from the card face (not flattened into the grid)', () => {
  const m = parseCard(DRAWER_MD);
  assert.equal(m.cells.length, 1, 'the face holds only its own cells');
  assert.equal(m.drawers.length, 1);
  assert.equal(m.drawers[0].id, 'about');
  assert.equal(m.drawers[0].cells.length, 2);
});

test('drawer id is slugified from the lane title (`## drawer: My Page` → my-page)', () => {
  const m = parseCard('---\ncard-page: x\n---\n\n## grid\n\n- [ ] %% card: text %% hi\n\n## drawer: My Page\n\n- [ ] %% card: text %% x\n');
  assert.equal(m.drawers[0].id, 'my-page');
});

test('a card with drawers round-trips idempotently (face lane + one lane per drawer)', () => {
  const once = serializeCard(parseCard(DRAWER_MD));
  assert.equal(serializeCard(parseCard(once)), once);
  assert.match(once, /^## drawer: about$/m);
  const back = parseCard(once);
  assert.equal(back.drawers.length, 1);
  assert.deepEqual(back.cells.map((c) => c.type), ['link']);
});

test('a card with no drawer lane still parses (drawers is an empty list, not undefined)', () => {
  assert.deepEqual(parseCard(MD).drawers, []);
});

// ── bento blocks come from LANES, not from a `section` cell ─────────────────────────────────────
// `- [ ] %% card: section %% English` was a heading dressed as a cell: it occupied w=6 h=1 of a grid
// it was not part of, and the renderer had to watch the cell stream for it. The lane machine was
// already doing exactly this job for drawers, so a titled lane is the section now.
const BLOCK_MD = [
  '---', 'card-page: x', '---', '',
  '## grid', '', '- [ ] %% card: text %% face', '',
  '## English', '', '- [ ] %% card: link %% [A](https://a.example)', '- [ ] %% card: link %% [B](https://b.example)', '',
  '## 日本語', '', '- [ ] %% card: link %% [C](https://c.example)',
].join('\n') + '\n';

test('a titled lane is a bento block; the first lane is the face and carries no label', () => {
  const m = parseCard(BLOCK_MD);
  assert.deepEqual(m.blocks.map((b) => b.label), ['', 'English', '日本語']);
  assert.deepEqual(m.blocks.map((b) => [b.start, b.count]), [[0, 1], [1, 2], [3, 1]]);
  assert.equal(m.cells.length, 4, 'cells stays one flat ordered stream');
});

test('blocks are RANGES into cells, so mutating a cell through model.cells survives serialize', () => {
  const m = parseCard(BLOCK_MD);
  m.cells[2] = setSpan(m.cells[2], 3, 1, m.cols);          // the second link inside `## English`
  const back = parseCard(serializeCard(m));
  assert.equal(back.cells[2].params.w, '3',
    'an earlier version gave each block its own cell array; the two aliased, and this write was lost');
});

test('blocks round-trip: a labelled lane comes back out as the same heading', () => {
  const once = serializeCard(parseCard(BLOCK_MD));
  assert.equal(serializeCard(parseCard(once)), once, 'idempotent');
  assert.match(once, /^## English$/m);
  assert.match(once, /^## 日本語$/m);
});

test('a drawer can carry a display title after `|`, and it is not part of the id', () => {
  const m = parseCard('---\ncard-page: x\n---\n\n## grid\n\n- [ ] %% card: text %% hi\n\n## drawer: stockists | 寄售店家資訊\n\n- [ ] %% card: text %% x\n');
  assert.equal(m.drawers[0].id, 'stockists', 'the id is what [x](#stockists) targets — unchanged by the title');
  assert.equal(m.drawers[0].title, '寄售店家資訊');
  const once = serializeCard(m);
  assert.match(once, /^## drawer: stockists \| 寄售店家資訊$/m);
  assert.equal(serializeCard(parseCard(once)), once, 'idempotent');
});

// CONTROL: the range/alias test above only means something if writing through model.cells CAN be
// lost. Prove the failure mode is real by rebuilding the shape it used to have.
test('CONTROL: two views over one cell list really do lose a write', () => {
  const shared = [{ type: 'text', rawParams: '', params: {}, body: 'a' }];
  const view = { cells: [...shared], blocks: [{ label: '', cells: shared }] };
  view.cells[0] = { ...view.cells[0], body: 'b' };
  assert.equal(view.blocks[0].cells[0].body, 'a', 'the block view still holds the stale cell');
});



// ── the assets lane: a Card carries its own pictures ────────────────────────────────────────────
const ASSET_MD = [
  '---', 'card-page: x', '---', '',
  '## grid', '',
  '- [ ] %% card: profile avatar=asset:sha256-abc %% hi', '',
  '## assets', '',
  '- [ ] %% card: asset id=sha256-abc mime=image/webp %% UklGRg==',
].join('\n') + '\n';

test('🔴 assets are hoisted OUT of cells and blocks — a reader never holds the blobs', () => {
  const m = parseCard(ASSET_MD);
  assert.deepEqual(m.cells.map((c) => c.type), ['profile'], 'the asset is not a cell');
  assert.deepEqual(m.blocks.map((b) => b.count), [1], 'and not part of any block');
  assert.deepEqual(m.assets, { 'sha256-abc': { mime: 'image/webp', b64: 'UklGRg==' } });
});

test('a card with pictures round-trips, and the assets lane comes last', () => {
  const once = serializeCard(parseCard(ASSET_MD));
  assert.equal(serializeCard(parseCard(once)), once, 'idempotent');
  assert.match(once, /^## assets$/m);
  assert.ok(once.indexOf('## assets') > once.indexOf('## grid'),
    'the bytes go after the card, so a human opening the file reads the card first');
  assert.deepEqual(parseCard(once).assets, parseCard(ASSET_MD).assets);
});

test('a card with no pictures has an empty assets map and emits no lane', () => {
  const m = parseCard(MD);
  assert.deepEqual(m.assets, {});
  assert.ok(!serializeCard(m).includes('## assets'), 'zero cost when unused');
});


console.log('\ncardtile: ' + passed + ' passed' + (process.exitCode ? ', SOME FAILED' : ', all green'));
