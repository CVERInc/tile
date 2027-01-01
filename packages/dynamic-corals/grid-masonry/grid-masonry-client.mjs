/* sitetile — `pack=masonry` client-side layout.
 *
 * Why this exists: CSS can't do real masonry (each column
 * stacking independently by its own accumulated height) without native `grid-template-rows:
 * masonry` (Firefox-only, not broadly supported). Two CSS approximations were tried and both
 * measurably wrong against a real Wix masonry grid:
 *   - `display:grid` with `grid-auto-flow:row` forces every column in a "row" to the SAME
 *     height (row 2 starts only once the TALLEST column in row 1 finishes) — live's columns
 *     end at genuinely different Y per column.
 *   - CSS multi-column (`column-fill:auto`) fills column 1 completely (in DOM order) before
 *     starting column 2 — also not what live does.
 *
 * 🩸 corrected 2026-07-07: until this date, this file ran the "standard Masonry.js technique"
 * instead — after every image inside had loaded (so heights were final), it measured each
 * `.st-cell`'s rendered height in DOM order and absolute-positioned it into whichever column's
 * accumulated height was currently shortest. Plausible, and *wrong*: pulled live's actual script
 * (the source theme runs Salvattore.js v1.0.9) and there is no offsetHeight/
 * scrollHeight/clientHeight/Math.min anywhere in it. Its column assignment is pure DOM-order
 * parity — card index 0,2,4… (0-based) goes to column 1, 1,3,5… goes to column 2, generalizing
 * to column `i % cols` for any column count (its CSS is literally `:nth-child(2n-1)`/
 * `:nth-child(2n)` for N=2). Our greedy-height version agreed with live for the first couple of
 * rows by coincidence and then diverged (by row 3) the moment two cards' real heights differed,
 * because live never measures anything. Replaced with the same zero-measurement index-parity
 * bucketing below: no offsetHeight, no waiting for images, no absolute positioning/top math —
 * cards are placed into `cols` plain normal-flow column boxes (`position:static`), each column
 * keeping its own cards' relative DOM order.
 *
 * Column count breakpoints mirror the theme's own media queries (must match the numbers in
 * `.st-cells[data-pack="masonry"]`'s CSS, since JS re-derives layout rather than reading
 * computed grid-template-columns which no longer exists once this takes over). `cols` is a
 * plain variable used as `i % cols` — nothing below is hardcoded to a 2-column split, so any
 * breakpoint's column count gets the same parity treatment.
 *
 * Both gaps are the container's own CSS `gap`, the one the grid has without this script, so a
 * theme that sets `--gd-gap` or `gap` moves both. The columns share what is left of the row in
 * CSS (`flex: 1 1 0`), so they always fill it exactly.
 *
 * The grid-masonry dynamic coral, CLIENT source (built into grid-masonry.js by
 * dynamic-corals/build.mjs; sitetile's Grid.astro imports this file and Astro bundles it).
 * Auto-wires every mount — `data-dynamic-coral="grid-masonry"`, which packages/emit/grid.mjs writes
 * on a `pack=masonry` grid's `.st-cells` — on load, resize (debounced), and Astro view
 * transitions (`astro:page-load`). SSR-safe: a no-op when there's no `document`.
 *
 * Was packages/sitetile/astro/src/components/sections/grid-masonry.js until tile-lab#52 phase 2,
 * which moved it here unchanged except for that selector (it used to find
 * `.st-cells[data-pack="masonry"]`).
 */

function columnsFor(width) {
  if (width >= 1400) return 3;
  if (width >= 992) return 2;
  return 1;
}

function layout(container) {
  // Original server-rendered order, captured once in `wire()` before any restructuring — never
  // re-read from `container.children`, since after the first run those are column-wrapper divs,
  // not cells. Re-bucketing from this stable list on every call (including on resize, when the
  // breakpoint's column count can change) keeps this idempotent instead of layering stale
  // wrappers/styles from a previous breakpoint on top of new ones.
  const cells = container.__stCells;
  if (!cells || !cells.length) return;
  // column COUNT follows live's real media queries, which key off the viewport (window),
  // not this container's own (narrower — a fixed 310px sidebar eats into it) width.
  const cols = columnsFor(window.innerWidth);

  // Only the cells a `filter=` pill (the grid-filter coral) left visible are bucketed. The hidden
  // ones stay in the container, after the columns, so the filter can show them again and the next
  // run (a pill press, a resize) re-buckets from the same stable list.
  // 🩸 Until 2026-10-31 every cell was bucketed, shown or not, so a filtered grid kept each
  // visible card in the column its UNFILTERED index chose: three matches at indices 0, 3 and 6
  // stacked in column 1 of 3 with the other two columns empty.
  const shown = cells.filter((cell) => !cell.hidden);
  const hidden = cells.filter((cell) => cell.hidden);

  if (cols === 1) {
    // single column at narrow widths — plain flow, no wrapper divs, no inline layout styles.
    container.style.display = '';
    container.style.flexDirection = '';
    container.style.alignItems = '';
    container.replaceChildren(...cells);
    return;
  }

  // Index-parity bucketing: cell i (0-based, original DOM order) goes to column `i % cols`,
  // matching live's Salvattore.js `:nth-child` assignment exactly. Each column keeps its cards
  // in their original relative order; no height measurement of any kind.
  const wraps = Array.from({ length: cols }, () => {
    const wrap = document.createElement('div');
    wrap.style.display = 'flex';
    wrap.style.flexDirection = 'column';
    wrap.style.rowGap = 'inherit';   // the container's own, as its column gap is
    wrap.style.flex = '1 1 0';
    wrap.style.minWidth = '0';       // a long word or a wide picture does not widen its column
    return wrap;
  });
  shown.forEach((cell, i) => wraps[i % cols].appendChild(cell));
  container.style.display = 'flex';
  container.style.flexDirection = 'row';
  container.style.alignItems = 'flex-start';   // columns end at different heights — don't stretch them to match
  container.replaceChildren(...wraps, ...hidden);
}

function wire(container) {
  if (container.__masonryWired) return;
  container.__masonryWired = true;
  container.__stCells = [...container.children];
  const run = () => layout(container);
  // No image-load wait needed anymore — index-parity placement doesn't measure anything, so it's
  // correct the instant the DOM exists (also removes the old FOUC while waiting for images).
  run();
  // The grid-filter coral changed which cells are shown: lay out the new visible set.
  container.addEventListener('dc-grid-filter-change', run);
  let t;
  window.addEventListener('resize', () => {
    clearTimeout(t);
    t = setTimeout(run, 150);
  });
}

export function init() {
  if (typeof document === 'undefined') return;
  document.querySelectorAll('[data-dynamic-coral="grid-masonry"]').forEach(wire);
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
  document.addEventListener('astro:page-load', init);
}
