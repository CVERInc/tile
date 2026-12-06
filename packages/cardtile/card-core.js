// cardtile — heterogeneous widget GRID as a Markdown SSOT (the REEF with Card content model).
//
// 🔴 SCOPE: tile monorepo package. The production feelreef Card (block-JSON) is a SEPARATE thing and
// is NOT touched. This is the markdown-substrate model the family points at (Blog flowtile / Site
// sitetile / Card cardtile, all "markdown 當底材、編輯器投影結構", see [[site-ir-markdown-substrate]]).
//
// Reuse, don't rebuild:
//   - tugtile board-core  → the markdown↔cards MACHINE (one `## ` lane holds the cells, `- [ ]` cards,
//     fence-guard, frontmatter/pre·post preserved, exact round-trip).
//   - sitetile parseParams → the typed-marker PARAM parser (`type w=2 h=1 cta="x"→/y`).
//
// Model = a FLAT, ordered list of typed cells + a column count. The 2D grid is a RENDER-time PACK of
// that flat list into a `cols`-wide grid honouring each cell's w×h span (first-fit, no overlap = the
// 1×1–3×3 防醜 grid: you can't author gaps or collisions). Reorder = reorder the flat list.
//
// On-disk shape (one Card page = one markdown file):
//   ---
//   card-page: aster
//   cols: 3
//   ---
//   ## grid                              ← one lane carries the ordered cells (board-core needs a lane)
//   - [ ] %% card: text w=3 %% Hi, I'm **Aster**.       ← short body inline after the marker
//   - [ ] %% card: button w=1 %% [Patreon](https://…)
//   - [ ] %% card: events w=1 h=2 %%                    ← heavy widget: fenced-JSON body on tab续行
//   	```
//   	{"source":"discord:guild123","show_count":3}
//   	```
//
// 🔴 Fenced-JSON / body indentation rule (formalised): a cell's body is stored DE-INDENTED in the
// model. cellToRaw prefixes EXACTLY ONE tab to every body line; board-core strips exactly one leading
// tab (it prefers \t over spaces in its de-indent), so a fence's ``` and any inner JSON space-indent
// survive verbatim AND never sit at column 0 — therefore a body `## x`, `- [ ] y`, or ``` can never be
// mis-read as a lane heading / new card / lane-level fence. Round-trip safe.

// 🩸 These two used to be VENDORED COPIES — three files pulled out of the public repo by
// scripts/fetch-tile.sh, pinned by blob hash in a lock, checked by a drift script and an
// integrity test. That whole apparatus existed for one reason: the public repo was somewhere
// else on the disk. It is a submodule now (engine/, pinned by commit like every other repo in
// the portfolio), so the copies and the machinery that kept them honest are both gone.
import { parseFile, serializeFile } from '../tugtile/board-core.js';
import { parseParams, splitFrontmatter } from '../sitetile/site-core.js';

// 🔴 A Card is SIX columns. Not a default — the number. `cols:` used to be a frontmatter knob with
// a default of 3, and every card ever written set it to 6, because 6 is what makes the bento's base
// unit a square at card width. A knob nobody turns is a decision pretending to be a preference: it
// costs a line in every card, a branch in the renderer, and a way for a card to arrive malformed.
// If a different width is ever genuinely wanted, that is a new layout, not a number.
const DEFAULT_COLS = 6;
// Span ceiling. Raised 3→6 (2026-07-28) because a real card on its own domain
// is a 6-col grid with a full-width (w=6) profile banner + 3×2 / 2×2 tiles — the
// substrate must carry the card spec, not shrink it to a demo-stage cap. 防醜 is
// preserved regardless: packGrid still clamps w to `cols` and guarantees no gaps /
// no overlap, so a cell can never overflow the grid or collide.
const SPAN_MAX = 6;
const DEFAULT_LANE = 'grid';

// marker + body, body either INLINE after the closing %% (button/link) or on the following lines
// (prose / fenced JSON). [1]='tile' when the marker is spelled `cardtile:`, [2]=inner(type+params),
// [3]=same-line trailing, [4]=following lines.
//
// 🔴 TWO SPELLINGS OF ONE MARKER, for a short while (docs/VOCABULARY.md, "Lines and lanes on disk").
// `%% cardtile: <type>` names the family namespace the way `%% sitetile:` does and is where the
// marker is going; `%% card: <type>` is what every stored file says today and what cellToRaw still
// writes for a new line. Both read as the same cell. A cell read from a `cardtile:` line carries
// `marker: 'cardtile'` so that writing it back does not change its line; a cell read from a
// `card:` line carries nothing, so its shape is what it always was. Exactly these two words: the
// colon follows the word directly, so `cardtiles:`, `card-page:` and `sitetile:` are not this.
//
// 🩸 It was one regex, /^%%\s*card(tile)?:\s*(.*?)\s*%%[ \t]*([^\n]*)\n?([\s\S]*)$/. Its `(.*?)\s*%%` re-read a
// run of whitespace once for every character in it, so a marker holding 40,000 spaces between two
// words cost seconds on every parse. cardMarker() returns the same four groups, reading the text once:
// the head is anchored; the inner ends at the whitespace before the FIRST `%%` after the head, and may
// not hold a line break (`.` matched none); the rest of that line and the lines after it follow.
const RE_CARD_MARKER = /^%%\s*card(tile)?:\s*/;
const RE_WS = /\s/;
const RE_LINE_BREAK = /[\n\r\u2028\u2029]/;
function assertSingleLine(value) {
  if (RE_LINE_BREAK.test(String(value))) throw new TypeError('Cards field must not contain a line break.');
}
function cardMarker(text) {
  const head = RE_CARD_MARKER.exec(text);
  if (!head) return null;
  const from = head[0].length;
  const close = text.indexOf('%%', from);
  if (close === -1) return null;
  let end = close;
  while (end > from && RE_WS.test(text.charAt(end - 1))) end--;
  const inner = text.slice(from, end);
  if (RE_LINE_BREAK.test(inner)) return null;
  let at = close + 2;
  while (at < text.length && (text.charAt(at) === ' ' || text.charAt(at) === '\t')) at++;
  const nl = text.indexOf('\n', at);
  return [text, head[1], inner, nl === -1 ? text.slice(at) : text.slice(at, nl), nl === -1 ? '' : text.slice(nl + 1)];
}

const clampSpan = (v, max) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return 1;
  return Math.min(max, Math.max(1, Math.floor(n)));
};

// 🔴 THE OLD NAME OF THE CAROUSEL (reef#2725, 2026-10-31). `embed` was a fossil: an image
// carousel built for one card borrowed the family's generic word, and Site's `embed` meant "paste
// HTML" the whole time. `embed` means that now, and the carousel is `slides`.
//
// Every card already written keeps rendering what it rendered, with no change to its file, and the
// mapping is decided by the cell's SHAPE, not by a list of cards: the old renderer drew something
// only for `kind=slider` / `kind=bubbles` and returned '' for every embed without a `kind=` (the
// "generic embed" was removed for splicing its body unescaped). So
//   · `embed` WITH a `kind=` token  → the carousel, read as `slides` — exactly the cells that ever
//     drew a carousel, plus `kind=<anything else>` / `kind=""` / a valueless `kind=`, which drew
//     nothing then and draw nothing now (the renderer gives a legacy cell no default kind);
//   · `embed` WITHOUT one           → HTML. Every such cell rendered NOTHING before, so no carousel
//     anybody has ever seen can change by this.
// Read once, here, so every reader of the model — renderer, both editors, the board, an agent —
// sees `slides` and none of them has to know the old spelling exists.
//
// 🔴 "A `kind=` token" is an ASSIGNMENT of the NAME `kind`, found on parseParams' OWN token stream.
// Not "the params object has a kind": parseParams DROPS a valueless `kind=` (so a blank legacy cell
// would have become HTML and run its old body) and KEEPS a bare `kind` flag (which is not a `kind=`).
// And not a search of the raw string either — r2 did that, with quoted values blanked, and it is a
// different stream: it found `kind=` inside a URL's query (`note=https://x/?kind=slider`, one value
// to parseParams) and blanked away a real `kind=` after a stray quote (`note=a" kind=slider`).
//
// So this walks the param string with parseParams' own name/value regex (sitetile/site-core.js),
// widened only to also CONSUME a `=` that has no value after it — which leaves the token stream
// exactly as parseParams scans it — and every value is consumed whole, so nothing inside a value is
// ever read as a name. `kind` counts when it is followed by `=`, or by spaces and then `=` (`kind =x`:
// parseParams' own key test allows the space; such a cell drew nothing before and draws nothing now).
//
// cellToRaw below carries a VERBATIM copy (it is cut out of this file into an import-free module);
// embed-html.test.mjs checks the copy, this function and parseParams agree.
function kindAssigned(raw) {
  const s = String(raw || '');
  const re = /\b(\w[\w-]*)(?:(=)("[^"]*"(?:→\S+)?|\S+)?)?/g;
  let m;
  while ((m = re.exec(s))) if (m[1] === 'kind' && (m[2] || /^\s*=/.test(s.slice(re.lastIndex)))) return true;
  return false;
}
const legacySlides = (word, rawParams) => word === 'embed' && kindAssigned(rawParams);

// one tugtile card's text → a typed cell. No marker = a plain text widget (whole text is the body).
function extractCell(text) {
  const m = cardMarker(text || '');
  if (!m) return { type: 'text', params: {}, rawParams: '', body: (text || '').trim() };
  const sp = /^(\S+)\s*([\s\S]*)$/.exec(m[2].trim());
  const word = sp ? sp[1] : 'text';
  const rawParams = sp ? sp[2].trim() : '';
  const params = parseParams(rawParams);
  // trimEnd(), not .replace(/\s+$/, ''): the regex restarts at every character of a whitespace run that
  // is not at the end. Both strip the same class — everything `\s` matches.
  const body = (m[3] + (m[4] ? '\n' + m[4] : '')).trimEnd();
  // `marker` remembers a line written `%% cardtile:`, the same way `spelled` below remembers a word
  const cell = { type: word, params, rawParams, body: body.replace(/^\n+/, ''), ...(m[1] ? { marker: 'cardtile' } : {}) };
  // `spelled` remembers the word on disk, so writing the cell back does not rewrite the file
  if (legacySlides(word, rawParams)) return { ...cell, type: 'slides', spelled: word };
  return cell;
}

// a typed cell → one tugtile `- [ ] …` card block. Short single-line body stays inline after the
// marker; multi-line body (prose / fenced JSON) goes on tab-indented续行 (the indentation rule above).
//
// 🔴 SELF-CONTAINED, deliberately — reef-mcp cuts this function out of this file verbatim
// (apps/reef-mcp/scripts/card-syntax.mjs) into a module with no imports, so it may not call a helper.
// A `slides` cell read from an old `embed kind=…` line is written back as `embed` — but only while it
// still carries a `kind=` token, by EXACTLY the test extractCell uses — `kindAssigned`, copied in
// verbatim because this function may not call out. Without one the old word would come back as
// HTML, so the cell is written by its real name instead.
// The marker is written as the line had it: `%% cardtile:` for a cell read from such a line
// (`marker: 'cardtile'`, see RE_CARD_MARKER), `%% card:` for every other cell, new ones included.
function cellToRaw(cell) {
  function kindAssigned(raw) {
    const s = String(raw || '');
    const re = /\b(\w[\w-]*)(?:(=)("[^"]*"(?:→\S+)?|\S+)?)?/g;
    let m;
    while ((m = re.exec(s))) if (m[1] === 'kind' && (m[2] || /^\s*=/.test(s.slice(re.lastIndex)))) return true;
    return false;
  }
  const word = cell.type === 'slides' && cell.spelled === 'embed' && kindAssigned(cell.rawParams) ? 'embed' : cell.type;
  const marker = '%% ' + (cell.marker === 'cardtile' ? 'cardtile' : 'card') + ': ' + word + (cell.rawParams ? ' ' + cell.rawParams : '') + ' %%';
  // Marker fields occupy one line; bodies may span several.
  if (/[\n\r\u2028\u2029]/.test(marker)) throw new TypeError('Cards field must not contain a line break.');
  const body = cell.body || '';
  if (!body) return '- [ ] ' + marker;
  const lines = body.split(/\r\n|\r|\n/);
  if (lines.length === 1) return '- [ ] ' + marker + ' ' + body;
  return '- [ ] ' + marker + lines.map((l) => '\n\t' + l).join('');
}

// A BACK lane (`## back: about`, formerly `## drawer: about`, see RE_DRAWER_LANE) holds cells shown in an overlay over the card face, opened by a
// `[label](#about)` link. This is how a Card gains depth WITHOUT gaining pages:
//   one markdown file · one store row · one URL (a #hash at most) · ONE LEVEL DEEP.
// 🔴 Drawers are LEAVES: they cannot open other drawers and cannot nest (enforced at render). Without
// a navigation graph you cannot build a site out of them — that structural impossibility, not a rule
// anyone has to remember, is what keeps a free Card from creeping into being a free Site.
// A drawer may carry a display title after an ASCII `|`:  `## drawer: stockists | 寄售店家資訊`.
// The id is what `[label](#stockists)` targets and what the hash deep-links; the title is what the
// overlay shows AND its accessible name — a role="dialog" with no name is a dialog a screen reader
// announces as nothing. Previously that heading was a `section` cell sitting inside the drawer,
// which is why removing the section cell had to answer this rather than drop it.
// The ASSETS lane: `## assets` holds the card's images, base64-encoded, one per line, addressed by
// the sha256 of their bytes. This is what makes a Card ONE FILE — read it, change it, write it back,
// and the pictures came along. The alternative (object storage plus URLs) is cheaper in bytes and
// much worse where it counts: an agent editing a card would have to upload bytes, mint a URL, write
// a reference and collect orphans afterwards, which is four operations and a garbage-collection
// problem where markdown gives one read and one write. Binary is exactly where the "markdown is the
// agent's native substrate" bet either holds or leaks.
//
// 🔴 Assets are hoisted OUT of `cells` and `blocks` into `model.assets`. That is not tidiness: a
// reader that walks the cells — an editor, an agent, a diff — never has a megabyte of base64 in
// front of it, and can hand back a modified card without ever having held the blobs.
// On disk each asset is an ordinary cell of type `asset` — the same `- [ ] %% card: … %%` machine as
// everything else, so nothing new had to learn to read or write it:
//   ## assets
//   - [ ] %% card: asset id=sha256-462fe2371720dccb mime=image/webp %% UklGRg…
const RE_ASSET_LANE = /^assets$/i;

// The avatar's RASTER COPY (reef#1092). An avatar is almost always webp, and the two places that
// show a card's picture outside the card — a link preview's og:image and iOS's home-screen icon —
// want a PNG. The Worker does not transcode (card-icon.mjs says why), so the copy is made where the
// avatar is encoded anyway (assets/embed.mjs, both editors) and stored beside it as an ordinary
// asset whose id is the avatar's id plus `.png`:
//   - [ ] %% card: asset id=sha256-462fe2371720dccb mime=image/webp %% UklGRg…
//   - [ ] %% card: asset id=sha256-462fe2371720dccb.png mime=image/png %% iVBORw…
// 🔴 Bound BY NAME to the exact bytes it was made from, not by a param on the profile cell. A new
// avatar has a new id, so a stale copy cannot outlive the picture it shows — it simply stops being
// found, and the card falls back to the badge until a new copy is made. No new field in the format,
// so an old card is already a valid card, and put_asset needs no new argument.
const RASTER_COPY_SUFFIX = '.png';
const rasterCopyId = (id) => String(id || '') + RASTER_COPY_SUFFIX;
/** The avatar id a raster copy belongs to, or null when `id` is not a copy. */
const rasterCopyOwner = (id) => {
  const s = String(id || '');
  return s.length > RASTER_COPY_SUFFIX.length && s.endsWith(RASTER_COPY_SUFFIX) ? s.slice(0, -RASTER_COPY_SUFFIX.length) : null;
};

// 🔴 A BACK is what the card shows when it turns over (reef#2725, 2026-11-02). It was called a DRAWER, after the
// overlay it used to open as; the overlay became the card's other side, and a word that names the old picture
// misleads every author and every agent that reads it. `## back: about` is the word now. `## drawer: about` is
// still read, and a lane remembers which word it was written with (`spelled`) so serializing never rewrites
// a file behind its author's back: the old word leaves through one deliberate migration, not through a save.
// New lanes are written as `back`. The model keeps its `drawers` field for now; that name is internal.
const RE_DRAWER_LANE = /^(back|drawer)\s*:\s*(.+)$/i;
const splitDrawer = (title) => {
  const m = RE_DRAWER_LANE.exec(String(title || '').trim());
  if (!m) return null;
  const bar = m[2].indexOf('|');
  const id = (bar < 0 ? m[2] : m[2].slice(0, bar)).trim().toLowerCase().replace(/\s+/g, '-');
  return { id, title: bar < 0 ? '' : m[2].slice(bar + 1).trim(), spelled: m[1].toLowerCase() };
};
const drawerId = (title) => (splitDrawer(title) || {}).id ?? null;

// parseCard: markdown → { pre, post, cols, lane, blocks:[{label,cells}], cells:[Cell], drawers:[…] }.
//
// A non-drawer lane is a BENTO BLOCK — one titled section of the card face, packed independently.
// The first lane is the face itself and carries no label (`## grid`); every lane after it shows its
// title, so `## English` is a section heading and nothing else has to be.
//
// This replaces a `section` CELL that existed only to say "a new block starts here": a heading
// wearing a cell's clothes, taking `w=6 h=1` of a grid it was not really part of. The lane machine
// was already here, doing exactly this job for drawers.
//
// 🔴 `blocks` holds RANGES into `cells`, not its own cell arrays. There is exactly one array of
// cells, so the existing mutation paths (`model.cells[i] = setSpan(...)`, reorder) keep working.
// The first version gave each block its own list and the two aliased the same objects — assigning
// through `cells[i]` updated one view and not the other, and serialize silently wrote the stale
// cell back out. Two views over one truth is a fork with extra steps.
function parseCard(md) {
  const m = parseFile(md);
  const { meta } = splitFrontmatter((m.pre || '') + '\n');
  const cells = [];
  const blocks = [];
  const drawers = [];
  let faceLane = null;
  const assets = {};
  for (const col of m.columns) {
    const laneTitle = String(col.title || '').trim();
    if (RE_ASSET_LANE.test(laneTitle)) {
      for (const t of col.tiles) {
        const c = extractCell(t.text);
        // an `id` with no value is a bare flag (true), and `id="a"→b` a link object: neither names an
        // asset, so the line is passed over like one with no id at all (it used to throw on .trim())
        const id = typeof c.params.id === 'string' ? c.params.id.trim() : '';
        // an asset is hoisted out of its line, so the line's marker spelling rides on the entry
        if (c.type === 'asset' && id) assets[id] = { mime: c.params.mime || 'image/webp', b64: (c.body || '').trim(), ...(c.marker ? { marker: c.marker } : {}) };
      }
      continue;                                    // never a cell, never a block
    }
    const d = splitDrawer(col.title);
    const laneCells = col.tiles.map((t) => extractCell(t.text));
    if (d) { drawers.push({ id: d.id, title: d.title, cells: laneCells, ...(d.spelled === 'drawer' ? { spelled: 'drawer' } : {}) }); continue; }
    // the first face lane names itself (`grid`) and shows no label; later lanes are titled sections
    const label = faceLane == null ? '' : String(col.title || '').trim();
    if (faceLane == null) faceLane = col.title;
    blocks.push({ label, start: cells.length, count: laneCells.length });
    // one push per cell, not push(...laneCells): spreading a lane passes every cell as an argument and overflows
    // the call stack around 10^5 cells, while a card under CARD_MAX_BYTES can hold ~877k one-line text cells.
    for (const c of laneCells) cells.push(c);
  }
  if (!blocks.length) blocks.push({ label: '', start: 0, count: 0 });
  return {
    pre: m.pre || '',
    post: m.post || '',
    cols: DEFAULT_COLS,          // a Card is six columns. See the note on DEFAULT_COLS.
    lane: faceLane != null ? faceLane : DEFAULT_LANE,
    blocks,
    cells,
    drawers,
    assets,
  };
}

// serializeCard: model → markdown. One canonical face lane + one lane per drawer. Idempotent.
function serializeCard(model) {
  const laneOf = (title, cells) => {
    // Headings follow the file reader; Unicode separators remain ordinary heading text.
    if (/[\r\n]/.test(String(title))) throw new TypeError('Cards heading must not contain a line break.');
    return {
      header: '## ' + title,
      title,
      lead: [],
      tiles: (cells || []).map((c) => ({ raw: cellToRaw(c), text: '', check: ' ', block: null })),
    };
  };
  // one lane per bento block (the first is the face and keeps the card's lane name), then the
  // drawers. Round-trips: a labelled block came from `## <label>` and goes back out the same way.
  const cells = model.cells || [];
  const blocks = model.blocks && model.blocks.length
    ? model.blocks
    : [{ label: '', start: 0, count: cells.length }];
  const columns = blocks.map((b, i) =>
    laneOf(i === 0 ? (model.lane || DEFAULT_LANE) : (b.label || DEFAULT_LANE),
           cells.slice(b.start, b.start + b.count)));
  for (const d of model.drawers || []) columns.push(laneOf((d.spelled === 'drawer' ? 'drawer' : 'back') + ': ' + d.id + (d.title ? ' | ' + d.title : ''), d.cells));
  // the blobs go LAST, so a human opening the file reads the card before the bytes
  const assetIds = Object.keys(model.assets || {});
  if (assetIds.length) {
    columns.push(laneOf('assets', assetIds.sort().map((id) => ({
      type: 'asset',
      rawParams: `id=${id} mime=${model.assets[id].mime}`,
      params: { id, mime: model.assets[id].mime },
      body: model.assets[id].b64,
      ...(model.assets[id].marker === 'cardtile' ? { marker: 'cardtile' } : {}),
    }))));
  }
  return serializeFile({ pre: model.pre || '', columns, archive: '', post: model.post || '', eol: '\n' });
}

// mergeAssets(existing, staged) → a new assets map: `staged` ({ id: { mime, b64 } }) laid over
// `existing`. An id the lane already holds takes the staged bytes and KEEPS the marker its line was
// written with (see parseCard: the spelling rides on the entry); a new id is a new line and gets
// no marker, so serializeCard writes it in the current spelling. Every writer that puts pictures
// into a model goes through here: a plain spread of `{ mime, b64 }` over an entry is how a
// re-chosen picture respelled a line nobody had edited.
//
// An id is whatever name the API takes, `__proto__` and `constructor` among them. Each is DEFINED
// on the result as its own entry: assigning `out['__proto__'] = …` would set the map's prototype
// and list nothing. And "already holds" is asked of the map's own entries, so a name every object
// inherits is not read as an asset.
function mergeAssets(existing, staged) {
  const out = {};
  const own = (o, id) => Object.prototype.hasOwnProperty.call(o, id);
  const put = (id, value) => Object.defineProperty(out, id, { value, enumerable: true, writable: true, configurable: true });
  for (const id of Object.keys(existing || {})) put(id, existing[id]);
  for (const id of Object.keys(staged || {})) {
    const { marker: _unused, ...bytes } = staged[id];
    const marker = own(out, id) && out[id] && out[id].marker;
    put(id, { ...bytes, ...(marker ? { marker } : {}) });
  }
  return out;
}

// packGrid: the 2D PROJECTION. First-fit pack of the flat cell list into a `cols`-wide grid honouring
// w (col-span) and h (row-span). Returns { placements:[{cell,index,row,col,w,h,type}], rows, cols }.
// A row-spanning (h>1) cell truly occupies cells in the next row(s); later cells flow around it. No
// overlap, no manual gaps — the 防醜 guarantee.
//
// EVERY cell is placed. There is no row cap and no overflow: the search always ends, because the
// first row below everything placed so far is empty and any cell fits there (w is clamped to cols).
// So the grid is at most sum(h) rows tall, and that bound comes from the input, not from a constant.
// A `r > 10000` "safety" cap used to stop the search instead, and every cell past row 10,000 was
// left out of `placements` without a word: 40,000 width-2 cells in six columns came back as 30,003
// (tile#362), and the renderer, which iterates `placements`, dropped the rest from the page.
//
// 🔴 The placement is EXACTLY the old first fit: each cell takes the lowest row, then the leftmost
// column, where its w×h rectangle is free. That is not a skyline. A later small cell can fill a
// hole left above a taller or wider one, and a per-column-height packer would put it lower, so it
// would change real layouts. What made the old loop O(n²) was that every cell started its search
// at row 0. Cells are only ever added, so a position that was not free for a given shape (w, h)
// stays not free, and the next cell of that shape cannot land before the last one did. Each shape
// keeps a cursor at its last placement and resumes from there. There are at most
// SPAN_MAX × SPAN_MAX shapes, and each cursor only moves forward, so the whole pack is linear in
// the number of cells. card-core.test.js checks the output against the old loop.
function packGrid(model) {
  const cols = Math.max(1, model.cols || DEFAULT_COLS);
  const occ = [];                                   // occ[r][c] = occupied?
  const ensureRow = (r) => { while (occ.length <= r) occ.push(new Array(cols).fill(false)); };
  const fits = (r, c, w, h) => {
    if (c + w > cols) return false;
    for (let dr = 0; dr < h; dr++) { ensureRow(r + dr); for (let dc = 0; dc < w; dc++) if (occ[r + dr][c + dc]) return false; }
    return true;
  };
  const mark = (r, c, w, h) => { for (let dr = 0; dr < h; dr++) { ensureRow(r + dr); for (let dc = 0; dc < w; dc++) occ[r + dr][c + dc] = true; } };

  const cursor = new Map();                         // `${w}x${h}` → { row, col } of that shape's last placement
  const placements = [];
  (model.cells || []).forEach((cell, index) => {
    const w = Math.min(clampSpan(cell.params.w, SPAN_MAX), cols);   // can't be wider than the grid
    const h = clampSpan(cell.params.h, SPAN_MAX);
    const key = w + 'x' + h;
    const from = cursor.get(key) || { row: 0, col: 0 };
    let r = from.row, c = from.col;
    for (;; r++, c = 0) {                          // ends: a row below every placed cell is empty
      ensureRow(r);
      while (c < cols && !fits(r, c, w, h)) c++;
      if (c < cols) break;
    }
    mark(r, c, w, h);
    cursor.set(key, { row: r, col: c });
    placements.push({ cell, index, row: r, col: c, w, h, type: cell.type });
  });
  return { placements, rows: occ.length, cols };
}

// set/remove a `key=value` token in a rawParams string, preserving other params + their order.
//
// 🔴 The VALUE grammar is parseParams's, not `\S+`. A quoted value may contain spaces
// (`title="Two Words"`, and the link form `cta="Label"→/href`), and a `\S+` pattern matches only
// `title="Two` — so setting an existing quoted param used to replace half of it and leave the rest
// as a stray bare word, which parseParams then reads as a boolean flag. It never came up because
// nothing wrote params programmatically until there was an editor. An editor is where this class of
// thing surfaces: hand-written files carry the shapes the code paths never exercised.
const VAL = '("[^"]*"(?:→\\S+)?|\\S+)';
const tokenRe = (key) => new RegExp('(^|\\s)' + key + '=' + VAL);

/** quote a value if it needs it, so a token round-trips through parseParams unchanged */
function quoteParam(v) {
  assertSingleLine(v);
  const s = String(v);
  if (s === '') return '""';
  return /[\s"]/.test(s) ? '"' + s.replace(/"/g, '') + '"' : s;
}

function setToken(rp, key, val) {
  for (const value of [rp, key, val]) assertSingleLine(value);
  const re = tokenRe(key);
  if (re.test(rp)) return rp.replace(re, (m, pre) => pre + key + '=' + val);
  return (rp ? rp + ' ' : '') + key + '=' + val;
}
function removeToken(rp, key) {
  return rp.replace(tokenRe(key), '').replace(/^\s+|\s+$/g, '').replace(/\s{2,}/g, ' ');
}

// setSpan: PURE — return a new cell with its WIDTH set (clamped 1..SPAN_MAX, and to maxW=cols).
// Writes BOTH params (the parsed map) AND rawParams (what serializeCard emits), so the resize
// survives round-trip.
//
// 🔴 It no longer writes `h`, and the third argument is ignored rather than removed so existing
// callers keep working instead of silently passing maxW into the wrong slot. There is ONE layout
// model now (74f83d8): a cell's height comes from its content, and the renderer sets `grid-row:auto`,
// so an authored `h` means nothing. A drag-to-resize gesture was the one remaining path that could
// write the dead token back into a creator's file, where it would serialise cleanly, read as "just a
// span" in review, and do nothing at all. An editor is exactly where a retired parameter comes back.
//
// Any `h` ALREADY in someone's file is left where it is — round-tripping their card byte-for-byte is
// the promise the editor stands on, and quietly rewriting tokens we no longer like would break it.
// We stop writing new ones; we do not go through anybody's card deleting things.
function setSpan(cell, w, _hIgnored, maxW) {
  const cw = Math.min(clampSpan(w, SPAN_MAX), maxW || SPAN_MAX);
  const rp = setToken(cell.rawParams || '', 'w', String(cw));
  return { ...cell, rawParams: rp, params: parseParams(rp) };
}

// normalizeCell: {type, rawParams, body} → the cell a re-parse of the FILE would produce.
//
// An editor that hands back a cell object it built itself is asserting that the reader agrees with
// it. This runs the assertion instead: serialize the cell into a one-lane document and parse that
// document, so what the editor stores is, by construction, what reading the file back gives.
//
// 🔴 It goes through parseCard, NOT extractCell. cellToRaw emits a whole tugtile line — the
// `- [ ] ` prefix and the one-tab body indent are board-core's, and extractCell has never seen
// either. cardtile-w did exactly that for its first hour: every form save turned a `link` cell into
// a `text` cell whose body was the literal text `- [ ] %% card: link … %%`, silently, with a form
// that had read and written every param correctly. The params were never the hard part; the
// boundary between two parsers was.
function normalizeCell(cell) {
  return parseCard('## ' + DEFAULT_LANE + '\n' + cellToRaw(cell) + '\n').cells[0];
}

// setTitle: PURE — the card's NAME, which is the frontmatter `title:` and not a cell at all.
//
// 🔴 This exists because the name was the one thing a visitor could not change. The renderer draws
// `ctx.name` from frontmatter, the profile form had no field for it, and its hint said 「名字來自
// frontmatter 的 title」 — an instruction to go and edit something the sandbox deliberately hides.
//
// 🔴 ONE LINE. `model.pre` is everything before the first lane: the frontmatter block AND whatever
// prose an author put under it. The rewrite is scoped to the frontmatter fence (`---` … `---`) so a
// sentence beginning "title:" in someone's lead paragraph is not silently a field. If there is no
// fence, or no `title:` in it, one is inserted at the top of the block and nothing else moves —
// round-tripping a creator's file byte-for-byte apart from the line they changed is the promise.
function setTitle(model, name) {
  assertSingleLine(name);
  const pre = String(model.pre || '');
  const line = 'title: ' + String(name == null ? '' : name).trim();
  const fence = /^---\r?\n([\s\S]*?)(\r?\n)---[ \t]*$/m.exec(pre);
  if (!fence) return { ...model, pre: '---\n' + line + '\n---\n' + (pre ? '\n' + pre.replace(/^\n+/, '') : '') };
  const inner = fence[1];
  const next = /^title:.*$/m.test(inner)
    ? inner.replace(/^title:.*$/m, line)
    : (inner ? line + '\n' + inner : line);
  return { ...model, pre: pre.slice(0, fence.index) + '---\n' + next + fence[2] + '---' + pre.slice(fence.index + fence[0].length) };
}

// reorder: PURE flat-list move (drag → drop). Returns a new model with cell moved from→to (clamped).
function reorder(model, from, to) {
  const cells = (model.cells || []).slice();
  if (from < 0 || from >= cells.length) return model;
  const [moved] = cells.splice(from, 1);
  const dest = Math.min(Math.max(0, to), cells.length);
  cells.splice(dest, 0, moved);
  return { ...model, cells };
}

/**
 * A card's byte ceiling: the one HARD limit there is — a KV value is 25 MiB (serve/card-api.mjs stores
 * the card as one, and refuses a save over it). Not a number picked for embeds: assets/embed.mjs tells
 * how a made-up budget refused a real creator twice, and this is the line it settled on.
 */
const CARD_MAX_BYTES = 25 * 1024 * 1024;

/** UTF-8 length — what the ceiling is measured in (a `中` is 3 bytes and 1 code unit) */
const utf8Length = (s) => {
  let n = 0;
  const str = String(s || '');
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length && (str.charCodeAt(i + 1) & 0xfc00) === 0xdc00) { n += 4; i++; }
    else n += 3;
  }
  return n;
};

/**
 * embedsOverCeiling(model, cardBytes, max) → one sentence per `embed` cell that puts the card over its
 * ceiling, naming the cell; [] when the card fits, or when it does not and no embed is why.
 *
 * "Why" is measured, not guessed: an embed is named when its HTML alone is over the ceiling, or when
 * the card WITHOUT it would fit. A card that is over because of its pictures does not get told its
 * three-line embed is the problem.
 */
function embedsOverCeiling(model, cardBytes, max = CARD_MAX_BYTES) {
  if (cardBytes <= max) return [];
  const out = [];
  const lanes = [['', model.cells || []], ...(model.drawers || []).map((d) => [`drawer "${d.id}" `, d.cells || []])];
  for (const [where, cells] of lanes) {
    cells.forEach((c, i) => {
      if (c.type !== 'embed') return;
      const b = utf8Length(c.body);
      if (b > max || cardBytes - b <= max) {
        out.push(`The embed at ${where}#${i + 1} is ${b} bytes of HTML — ${b > max ? 'more than the card\'s whole ceiling of ' + max + ' bytes on its own' : 'without it the card would fit under its ceiling of ' + max + ' bytes'}.`);
      }
    });
  }
  return out;
}

export { parseCard, serializeCard, packGrid, reorder, setSpan, extractCell, cellToRaw, clampSpan };
export { CARD_MAX_BYTES, utf8Length, embedsOverCeiling, kindAssigned };
// the param primitives, exported for cardtile-w. 🔴 The editor must not carry its own copy of this
// grammar — two implementations of "what a param looks like" is how a form starts writing tokens the
// parser reads differently, on somebody's only copy of their file.
export { setToken, removeToken, quoteParam, normalizeCell, setTitle, assertSingleLine };
export { rasterCopyId, rasterCopyOwner, mergeAssets };
