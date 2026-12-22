// pagetile — paged/e-book content model (platform-free, no Obsidian, no DOM).
//
// The tile family's 4th content essence: PAGED. Card = one page, Blog = flowing posts,
// Site = source — and pagetile = chapters → pages → images, read in sequence. It is the
// AUTHORING model for paged-content Sites (comics / manga / picture-books / e-books), e.g.
// a Site that deploys to Cloudflare Pages.
//
// Same trick as packages/tugtile/board-core.js: ONE model, parsed/serialized here, consumed by
// every surface. The model is PURE (parse/serialize round-trip, no side effects) so it is
// unit-testable in plain Node — the family discipline. The shared EDITOR engine
// (packages/core/editor-core.js → mountEditor/equipEditor) is reused verbatim for editing a
// page's CAPTION/markdown; this file owns only the paged STRUCTURE the editor doesn't.
//
// ── Storage format (the on-disk truth) ───────────────────────────────────────────────────
// A book is a single Markdown file, human-readable and diff-friendly (the family's "your data
// stays Markdown, not a database" rule). Frontmatter marks it as a pagetile book; `# ` H1
// headings open chapters; `## ` H2 headings open pages; an image embed line places an image on
// the current page; ordinary markdown lines are the page's caption/notes. Reading order = source
// order (chapters top→bottom, pages within a chapter top→bottom). This mirrors tugtile's
// "lanes are ## headings, cards are - [ ] items" — pagetile is the SAME idea one essence over.
//
//   ---
//   pagetile-book: true
//   title: 長得要命的新婚旅行
//   ---
//
//   # Chapter 1 · 出発
//
//   ## Page 1
//   ![[cover.png]]
//   The honeymoon begins.
//
//   ## Page 2
//   ![[p002.png]]
//
// Image embeds accepted (so it round-trips with Obsidian + the web alike, like the editor's
// canonical ![[…]]): `![[name]]` (Obsidian wikilink) and `![alt](src)` (CommonMark). A page may
// hold zero or many images; the first image is the page's lead (cover/thumbnail candidate).
//
// ── Photobook source (reef docs/SPEC-pagetile-photobook-source.md) ─────────────────────────
// A comic or PDF page IS its image. A photobook page is COMPOSED at view time from a photo, a
// layout kind and a focus point, so it needs words the fixed source never had. A book opts in
// with `source: photobook` in its frontmatter, and its pages may then open with two lines:
//
//   ## Harbour
//   kind: full          # full = full-bleed (cropped to the page);  mat = the whole photo on a mat
//   focus: 50% 38%      # the point a crop keeps; default the centre
//   ![[harbour.jpg]]
//
// Both are optional and the absent kind is NOT a third value: the reader decides it from the
// photo's own shape (portrait → mat, landscape → full — `defaultKind`), which is the spec's "make
// the taste the default". They are read only before the page's first caption line, and only in a
// photobook: in every other book they are ordinary caption text, so a comic's model is exactly
// what it was before this vocabulary existed. The spec's other two kinds (`duo`, `text`) are not here
// yet — `kind: duo` stays caption text rather than being guessed at.

// ── Back cover ─────────────────────────────────────────────────────────────────────────────────
// A book of any source may say that its last page is its back cover:
//
//   ---
//   pagetile-book: true
//   direction: rtl
//   back-cover: true
//   ---
//
// In a two-page spread the first page always stands alone, as the cover. With this line the last page
// of the book does too: centred, and it closes and opens the book as the cover does. When
// that leaves the page before it without a partner, the reader puts a blank sheet of paper beside it;
// no page is added to the book. Without the line (or with any value but `true`) the last page is an
// ordinary page. It is ordinary frontmatter, kept in `meta` and written back like `direction` and
// `mode`; the renderer's `loadReaderBook` reads all three.

// ── Flow pages (reef#2279; reef docs/SPEC-pagetile-vision.md "fixed vs flow") ──────────────────
// Every page above is FIXED: the source is the page. A FLOW page is reflowable text whose pages are
// computed at view time from the font size and the viewport (flow-core.js). Any book may hold one;
// it opens with `kind: flow` as its first line, before any image or text:
//
//   ## The crossing
//   kind: flow
//   The ferry left before dawn …
//   ### A heading inside the post      ← `#`/`##` would open a chapter/page, so headings are ###+
//
// Its body (`caption`) is the text, verbatim — image lines stay in place in the text instead of
// moving to `images`. `kind: flow` anywhere else is caption text, so no fixed book's model changes:
// a comic page still has no `kind` key at all.
const FLOW_KIND = 'flow';
const RE_FLOW_HEAD = /^kind:\s*flow\s*$/;

// ── PDF source (reef#2280) ─────────────────────────────────────────────────────────────────────
// A book may say its pages come from ONE PDF instead of from image lines:
//
//   ---
//   pagetile-book: true
//   title: Field notes
//   source: pdf
//   file: /assets/field-notes.pdf
//   ---
//
// A PDF is a FIXED source: its pages are its own, so nothing is computed from the viewport. The
// file is a static asset of the site, fetched by the reader in the visitor's browser. Nothing here
// opens it: this file only reads the declaration (`isPdfBook`, `pdfSource`) and refuses a `file`
// that is not a path on the site itself (`parsePdfFile`). How many pages the PDF has is not known
// to the model. Both lines are ordinary frontmatter: each value is kept in `meta` and written back
// character for character, keys in the author's order. The spacing AROUND a value is not kept: the
// frontmatter reader every book shares normalises a line to `key: value`, so a book round-trips to
// the same text only when it is already written that way. A book of any other source is the model
// it always was.
//
// `##` pages written in a pdf book are still parsed as pages (image lines, caption), like any
// fixed book. What a reader does with them next to the PDF is not decided here.

const FRONTMATTER_KEY = 'pagetile-book';
const PHOTOBOOK_SOURCE = 'photobook';
const PDF_SOURCE = 'pdf';
const LAYOUT_KINDS = ['full', 'mat'];
const DEFAULT_FOCUS = '50% 50%';

// ── Model shape (what parseBook returns / serializeBook consumes) ─────────────────────────
//
//   Book    = { title, meta, chapters: [Chapter] }
//   Chapter = { id, title, pages: [Page] }
//   Page    = { id, title, images: [Image], caption }   // caption = the page's markdown body
//             + { kind, focus } in a photobook only     // '' = not declared (see resolveLayout)
//   Image   = { src, alt, embed }                       // embed: 'wikilink' | 'markdown'
//
// `id` is a stable slug derived from order+title (chapter index, page index) so a reader/preview
// can deep-link a page (#c1-p2) without the title leaking into the URL. `caption` is RAW markdown
// — it is exactly what the shared editor (mountEditor) edits, so the editor needs zero changes.

function slugify(s, fallback) {
  const out = String(s == null ? '' : s).toLowerCase().trim()
    .replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
  return out || fallback;
}

const RE_FENCE = /^\s*(```|~~~)/;
const RE_IMG_WIKI = /^!\[\[([^\]]+?)\]\]\s*$/;                 // ![[name]] (optional |alt after a pipe inside)
const RE_IMG_MD = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\s*$/;  // ![alt](src "title")

// Parse one image-embed line into { src, alt, embed } or null if the line isn't a standalone embed.
function parseImageLine(line) {
  let m = RE_IMG_WIKI.exec(line);
  if (m) { const parts = m[1].split('|'); return { src: parts[0].trim(), alt: (parts[1] || '').trim(), embed: 'wikilink' }; }
  m = RE_IMG_MD.exec(line);
  if (m) return { src: m[2].trim(), alt: (m[1] || '').trim(), embed: 'markdown' };
  return null;
}

// Serialize one image back to the EXACT embed form it came in as (round-trip fidelity, the family rule).
function serializeImage(img) {
  if (img.embed === 'markdown') return '![' + (img.alt || '') + '](' + img.src + ')';
  return '![[' + img.src + (img.alt ? '|' + img.alt : '') + ']]';
}

// parseFocus: "50% 38%" (quotes allowed, as the spec writes it in YAML) → normalized "50% 38%", or
// '' if it isn't two percentages in 0–100. The value reaches a style attribute, so anything that
// is not exactly this shape is refused rather than passed through.
function parseFocus(value) {
  const m = /^\s*["']?\s*(\d{1,3}(?:\.\d+)?)%\s+(\d{1,3}(?:\.\d+)?)%\s*["']?\s*$/.exec(String(value == null ? '' : value));
  if (!m) return '';
  const x = Number(m[1]), y = Number(m[2]);
  if (x > 100 || y > 100) return '';
  return x + '% ' + y + '%';
}

// parseLayoutLine: one photobook page-head line → { kind } | { focus } | null. A line with the right
// key but a value outside the vocabulary is null (it stays caption text, visible, not swallowed).
function parseLayoutLine(line) {
  const m = /^(kind|focus):\s*(.*?)\s*$/.exec(line);
  if (!m) return null;
  if (m[1] === 'kind') return LAYOUT_KINDS.includes(m[2]) ? { kind: m[2] } : null;
  const focus = parseFocus(m[2]);
  return focus ? { focus } : null;
}

// Split a raw file into { meta, body } — a minimal frontmatter reader (key: value pairs only; the
// family avoids a YAML dependency, same as tugtile's frontmatter handling).
function splitFrontmatter(text) {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (!m) return { meta: {}, body: text };
  const meta = {};
  m[1].split('\n').forEach((line) => {
    const kv = /^([\w-]+):\s*(.*)$/.exec(line);
    if (kv) meta[kv[1]] = kv[2].trim();
  });
  return { meta, body: text.slice(m[0].length) };
}

// parseBook: raw Markdown → Book model. Pure. Code fences are respected so a ## inside a fenced
// block is NOT mistaken for a page break (same guard as the editor's tocHeadings).
function parseBook(text) {
  const { meta, body } = splitFrontmatter(String(text || ''));
  const photobook = meta.source === PHOTOBOOK_SOURCE;
  const lines = body.split('\n');
  const chapters = [];
  let chapter = null, page = null, fence = false;
  // a page-head field (image, kind, focus) was consumed: `kind: flow` after it is no longer the first line
  let headTaken = false;
  let captionBuf = [];
  // the page head: layout lines are read only until the caption has said something
  const inPageHead = () => !captionBuf.some((l) => l.trim() !== '');

  const flushCaption = () => {
    if (page) page.caption = captionBuf.join('\n').replace(/\n+$/,'').replace(/^\n+/,'');
    captionBuf = [];
  };
  const newChapter = (title) => { flushCaption(); page = null;
    chapter = { id: '', title: title, pages: [] }; chapters.push(chapter); };
  const newPage = (title) => { flushCaption();
    if (!chapter) newChapter('');   // a page before any chapter → an implicit untitled chapter
    page = { id: '', title: title, images: [], caption: '' }; headTaken = false;
    if (photobook) { page.kind = ''; page.focus = ''; }
    chapter.pages.push(page); };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (RE_FENCE.test(line)) { fence = !fence; if (page) captionBuf.push(line); continue; }
    if (!fence) {
      const hc = /^#\s+(.*)$/.exec(line);   if (hc) { newChapter(hc[1].trim()); continue; }
      const hp = /^##\s+(.*)$/.exec(line);  if (hp) { newPage(hp[1].trim()); continue; }
      // a flow page opens with `kind: flow`, before any image or text (reef#2279; see FLOW below)
      if (page && !headTaken && inPageHead() && RE_FLOW_HEAD.test(line)) { page.kind = FLOW_KIND; headTaken = true; continue; }
      // a flow page's body is reflowable text, verbatim: an image line stays where the author put it
      const img = parseImageLine(line);     if (img && page && page.kind !== FLOW_KIND) { page.images.push(img); headTaken = true; continue; }
      // …and so is a photobook field: once flow begins, `focus:` / `kind:` lines are body text
      if (photobook && page && page.kind !== FLOW_KIND && inPageHead()) {
        // a key the page already has is not read twice — the repeat stays caption, so nothing is lost
        const lay = parseLayoutLine(line);
        if (lay && !page[Object.keys(lay)[0]]) { Object.assign(page, lay); headTaken = true; continue; }
      }
    }
    if (page) captionBuf.push(line);
    // lines before the first page (and not a heading) are book-level preamble → dropped on
    // re-serialize; authoring keeps everything under a page, so this is a non-issue in practice.
  }
  flushCaption();

  // assign stable ids by order
  chapters.forEach((c, ci) => {
    c.id = 'c' + (ci + 1) + (c.title ? '-' + slugify(c.title, '') : '');
    c.pages.forEach((p, pi) => { p.id = c.id + '-p' + (pi + 1); });
  });

  return { title: meta.title || '', meta: meta, chapters: chapters };
}

// serializeBook: Book model → raw Markdown. Round-trips parseBook (modulo whitespace normalization).
function serializeBook(book) {
  const out = [];
  // A flow page's body is the author's text, verbatim (blank-line runs and fenced blank lines
  // included), so the whitespace normalisation at the end must not touch it. Each flow body goes out
  // as a one-line placeholder that the normalisation leaves alone and is put back afterwards; fixed
  // pages produce exactly the output they always have. The placeholder is built from a character
  // run no string in the book contains (titles, meta, images, captions), so it never matches author text.
  const flowBodies = [];
  const strings = [];
  (function collect(v) {
    if (typeof v === 'string') strings.push(v);
    else if (v && typeof v === 'object') Object.keys(v).forEach((k) => { strings.push(k); collect(v[k]); });
  })(book);
  let mark = '\u0000';
  while (strings.some((t) => t.includes(mark))) mark += '\u0000';
  const meta = Object.assign({}, book.meta);
  meta[FRONTMATTER_KEY] = 'true';
  if (book.title) meta.title = book.title;
  out.push('---');
  Object.keys(meta).forEach((k) => out.push(k + ': ' + meta[k]));
  out.push('---', '');
  (book.chapters || []).forEach((c) => {
    out.push('# ' + (c.title || ''), '');
    (c.pages || []).forEach((p) => {
      out.push('## ' + (p.title || ''));
      if (p.kind) out.push('kind: ' + p.kind);
      if (p.focus) out.push('focus: ' + p.focus);
      (p.images || []).forEach((img) => out.push(serializeImage(img)));
      if (p.caption && p.kind === FLOW_KIND) { out.push(mark + flowBodies.length + mark); flowBodies.push(p.caption); }
      else if (p.caption) out.push(p.caption);
      out.push('');
    });
  });
  const text = out.join('\n').replace(/\n{3,}/g, '\n\n').replace(/\s+$/,'') + '\n';
  if (!flowBodies.length) return text;
  return text.replace(new RegExp(mark + '(\\d+)' + mark, 'g'), (_, i) => flowBodies[Number(i)]);
}

// isBookFile: cheap detector for "is this Markdown a pagetile book?" (frontmatter flag), so a host can
// claim/route a file the way tugtile claims kanban files by their frontmatter key.
function isBookFile(text) {
  const { meta } = splitFrontmatter(String(text || ''));
  return meta[FRONTMATTER_KEY] === 'true' || meta[FRONTMATTER_KEY] === true;
}

// ── Photobook composition (the reader resolves each page with these) ─────────────────────
function isPhotobook(book) {
  return !!(book && book.meta && book.meta.source === PHOTOBOOK_SOURCE);
}

// defaultKind: the spec's taste-as-default, from the photo's own pixel size. Landscape → full;
// portrait → mat. A SQUARE photo is neither, and goes on a mat: full-bleed would crop half of it
// on a phone held upright, and a mat loses nothing. '' when the size is not known yet.
function defaultKind(width, height) {
  const w = Number(width), h = Number(height);
  if (!(w > 0) || !(h > 0)) return '';
  return w > h ? 'full' : 'mat';
}

// resolveLayout: a page + its lead photo's size → what the reader draws. A declared kind or focus
// always wins; only what the author left out is decided here. Same answer on a phone and a desktop
// — the viewport changes the crop that `focus` anchors, not the kind.
function resolveLayout(page, size) {
  const s = size || {};
  return { kind: (page && page.kind) || defaultKind(s.width, s.height), focus: (page && page.focus) || DEFAULT_FOCUS };
}

// ── PDF source (the declaration only; see the header) ────────────────────────────────────
function isPdfBook(book) {
  return !!(book && book.meta && book.meta.source === PDF_SOURCE);
}

// parsePdfFile: a `file:` value → the path the reader may fetch, exactly as written, or '' if it is
// refused. The value becomes a URL a visitor's browser requests, so it is judged by an ALLOW-LIST
// and by what it says AFTER percent-decoding; nothing is repaired, trimmed or normalised.
//
//   shape     `/segment/segment/name.pdf`: rooted at the site, no empty segment, no `.` or `..`
//             segment, the last one ending in `.pdf` (any case) after at least one other character.
//             A path that is not rooted is refused: which directory it would be relative to is not
//             decided. One pair of surrounding quotes is allowed, as frontmatter values may have.
//   raw       a segment may hold ASCII letters, digits and `- _ . ~`, and letters, digits and
//             combining marks of any script (Unicode L, N, M).
//   escaped   `%XX` is accepted only for a space and `( ) + , & @ = !` (what file names commonly
//             hold and a URL cannot carry raw), and for the UTF-8 bytes of a character that would
//             be accepted raw. So an escape can never stand for `/ \ . ? # %`, a control character
//             or a NUL, nor hide a character that has a raw spelling (`%61` for `a` is refused).
//             Bytes that are not UTF-8 (a lone byte, an overlong form, a surrogate) are refused.
//   never     in either spelling: whitespace other than an escaped space, control characters,
//             invisible characters (Unicode Default_Ignorable: zero-width, bidi marks, fillers,
//             variation selectors), overlays that draw a slash through a letter, any character
//             whose compatibility form (NFKC) holds something outside L, N, M (the look-alikes of
//             slash and dot are all punctuation or symbols, or decompose to one), and every other
//             ASCII character, which covers a scheme, `//host`, a backslash, a query and a fragment.
//   edges     leading or trailing whitespace is refused, not removed; so is an escaped space at
//             the very end.
//   length    at most PDF_FILE_MAX_LENGTH characters as written (quotes excluded). The engine had
//             no limit for an asset path to borrow, so this one is 1024.
const PDF_FILE_MAX_LENGTH = 1024;
const RE_PDF_RAW_ASCII = /^[A-Za-z0-9\-_.~]$/;
const PDF_ESCAPED_ASCII = ' ()+,&@=!';
const RE_PDF_WORD = /^[\p{L}\p{N}\p{M}]$/u;
const RE_PDF_HIDDEN = /^[\p{Default_Ignorable_Code_Point}\u0337\u0338\u20d2\u20d3\u20e5\u20eb]$/u;

// one character beyond ASCII: a letter, digit or mark that is visible and stays one under NFKC
function pdfWordChar(ch) {
  if (!RE_PDF_WORD.test(ch) || RE_PDF_HIDDEN.test(ch)) return false;
  for (const c of ch.normalize('NFKC')) if (!RE_PDF_WORD.test(c) || RE_PDF_HIDDEN.test(c)) return false;
  return true;
}

// one path segment as written → true when every character, raw or escaped, is on the allow-list
function pdfSegmentOk(seg) {
  if (seg === '' || seg === '.' || seg === '..') return false;
  // raw run | a run of escapes | a stray `%` (which fails below)
  const parts = seg.match(/(?:%[0-9A-Fa-f]{2})+|[^%]+|%/g);
  for (const part of parts) {
    if (part === '%') return false;
    if (part[0] !== '%') {
      for (const ch of part) if (ch.codePointAt(0) < 0x80 ? !RE_PDF_RAW_ASCII.test(ch) : !pdfWordChar(ch)) return false;
      continue;
    }
    let decoded;
    try { decoded = decodeURIComponent(part); } catch (e) { return false; }   // not UTF-8
    for (const ch of decoded) if (ch.codePointAt(0) < 0x80 ? !PDF_ESCAPED_ASCII.includes(ch) : !pdfWordChar(ch)) return false;
  }
  return true;
}

function parsePdfFile(value) {
  if (typeof value !== 'string') return '';
  const q = /^(["'])([\s\S]*)\1$/.exec(value);
  const s = q && value.length > 1 ? q[2] : value;
  if (s.length > PDF_FILE_MAX_LENGTH || s[0] !== '/') return '';
  const segs = s.slice(1).split('/');
  if (!segs.every(pdfSegmentOk)) return '';
  if (!/[^/]\.pdf$/i.test(s)) return '';
  return s;
}

// pdfSource: Book → null when the book is not a pdf book; otherwise { file, problem }, where
// problem is '' (file is usable), 'missing' (no `file:` line, or a value that is empty: nothing,
// only whitespace, or a pair of quotes around nothing or whitespace) or 'invalid' (refused by
// parsePdfFile; `file` is then '', so a refused value never travels further than `meta`).
function pdfSource(book) {
  if (!isPdfBook(book)) return null;
  const raw = book.meta.file;
  if (raw == null) return { file: '', problem: 'missing' };
  const text = String(raw).trim();
  const q = /^(["'])([\s\S]*)\1$/.exec(text);
  if ((q && text.length > 1 ? q[2] : text).trim() === '') return { file: '', problem: 'missing' };
  const file = parsePdfFile(raw);
  return file ? { file, problem: '' } : { file: '', problem: 'invalid' };
}

// ── Reading-order helpers (the reader/preview surface uses these) ─────────────────────────
// flattenPages: Book → [{ chapter, page, index }] in reading order, so a sequential reader can
// page next/prev across chapter boundaries without re-walking the tree.
function flattenPages(book) {
  const flat = [];
  (book.chapters || []).forEach((c) => (c.pages || []).forEach((p) => flat.push({ chapter: c, page: p, index: flat.length })));
  return flat;
}

// pageById: deep-link resolver for the reader (#c1-p2 → its flat index), -1 if missing.
function pageById(book, id) {
  return flattenPages(book).findIndex((e) => e.page.id === id);
}

// allImageSrcs: every image src in reading order — for the build/deploy step (CF Pages) to know which
// assets to copy, and for a thumbnail/cover pass.
function allImageSrcs(book) {
  const srcs = [];
  (book.chapters || []).forEach((c) => (c.pages || []).forEach((p) => (p.images || []).forEach((img) => srcs.push(img.src))));
  return srcs;
}

// ── Flow pages (the engine is flow-core.js, loaded lazily through flow-loader.js) ──────────
// Cheap, library-free questions a fixed reader can ask without pulling the flow engine in.
function isFlowPage(page) { return !!(page && page.kind === FLOW_KIND); }
function hasFlowPages(book) { return flattenPages(book || {}).some((e) => isFlowPage(e.page)); }

export {
  isFlowPage, hasFlowPages,
  parseBook, serializeBook, isBookFile,
  flattenPages, pageById, allImageSrcs,
  parseImageLine, serializeImage, slugify,
  isPhotobook, defaultKind, resolveLayout, parseFocus, parseLayoutLine,
  isPdfBook, parsePdfFile, pdfSource, PDF_SOURCE, PDF_FILE_MAX_LENGTH,
  FRONTMATTER_KEY, PHOTOBOOK_SOURCE, LAYOUT_KINDS, DEFAULT_FOCUS, FLOW_KIND,
};
