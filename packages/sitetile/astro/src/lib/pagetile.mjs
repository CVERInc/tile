// REEF with Pagetile — sitetile-side render helpers for a paged comic/book.
// Reuses the family's book-core.js model VERBATIM (parse/serialize/flatten — the same
// engine the pagetile web host's authoring editor uses). This file adds ONLY the read-only reader
// projection (prev/next, chapter table of contents, image URL resolution) — it does NOT
// reimplement parsing, per the family rule (one model, every surface consumes it).
import { parseBook, flattenPages, isPhotobook, isFlowPage, pdfSource, PHOTOBOOK_SOURCE } from '../../../../../packages/pagetile/book-core.js';
// Relative, not the `@sitetile` alias, so plain `node` can still import this file (pagetile-blurb.test.mjs).
import { bracketMatches, replaceMatches, BRACKET_SHAPES } from '../../../site-core.js';

// A pagetile image src is repo-relative (`pagetile/ch1/p01.jpg`, matching the family's
// `![[name]]` convention). The reader serves it from /pagetile/... in public/ (staged there
// by build-deploy-sitetile.sh --assets, alongside the book.md staged separately by --pagetile
// into astro/pagetile/ — the book file itself is never served, only its image references are).
function toPublicSrc(src) {
  const s = String(src || '').replace(/^\/+/, '');
  return '/' + s;
}

// loadBook: raw book markdown (glob-imported) → { book, flat, chapters }.
//   flat      = [{ id, title, chapterTitle, chapterId, index, imageSrc, caption, prev, next }]
//   chapters  = [{ id, title, firstPageId, pageCount }]   (table of contents for /preview index)
export function loadBook(raw) {
  const book = parseBook(String(raw || ''));
  const rawFlat = flattenPages(book);
  const flat = rawFlat.map((entry, i) => {
    const page = entry.page;
    const lead = page.images && page.images[0];
    const chPages = entry.chapter.pages;
    const nextLead = rawFlat[i + 1] && rawFlat[i + 1].page.images && rawFlat[i + 1].page.images[0];
    return {
      id: page.id,
      title: page.title || `Page ${i + 1}`,
      chapterId: entry.chapter.id,
      chapterTitle: entry.chapter.title,
      index: i,
      // per-chapter position for the reader's "3 / 21" counter
      pageInChapter: chPages.indexOf(page) + 1,
      chapterPageCount: chPages.length,
      imageSrc: lead ? toPublicSrc(lead.src) : '',
      // the NEXT page's image, for a <link rel="prefetch"> so page-turns feel instant
      nextImageSrc: nextLead ? toPublicSrc(nextLead.src) : '',
      caption: page.caption || '',
      prev: rawFlat[i - 1] ? rawFlat[i - 1].page.id : null,
      next: rawFlat[i + 1] ? rawFlat[i + 1].page.id : null,
    };
  });
  const chapters = (book.chapters || []).map((c) => {
    const firstLead = c.pages[0] && c.pages[0].images && c.pages[0].images[0];
    return {
      id: c.id,
      title: c.title,
      firstPageId: c.pages[0] ? c.pages[0].id : null,
      pageCount: c.pages.length,
      // first page's image doubles as the chapter-card thumbnail on /preview
      coverSrc: firstLead ? toPublicSrc(firstLead.src) : '',
    };
  });
  return { title: book.title, flat, chapters };
}

// loadFirstBook: convenience for the common case (one site = one book). `glob` is the
// import.meta.glob() result from the calling .astro page (kept as a param so this stays a
// plain testable function, no import.meta usage inside a .mjs).
export function loadFirstBook(glob) {
  const entries = Object.values(glob);
  if (!entries.length) return null;
  return loadBook(entries[0]);
}

// ── pagetile reader v2 (Kindle-grade, per-chapter) ───────────────────────────
// loadReaderBook: raw book markdown → everything the per-chapter reader route needs.
// Unlike loadBook (per-page), this groups by chapter and carries the book-level reading
// mode + direction (frontmatter), plus GLOBAL page indices so the reader can show overall
// "page N / total · X%". The reader loads one chapter's full page list into the DOM and
// switches paged⇄scroll client-side.
//   { title, direction: 'ltr'|'rtl', mode: 'paged'|'scroll', totalPages,
//     chapters: [{ id, title, index, pageCount, startGlobalIndex, coverSrc,
//                  pages: [{ id, pageInChapter, globalIndex, imageSrc, caption }] }] }
//   + a book with `back-cover: true` only: backCover: true (its last page stands alone in a spread)
//   + a photobook only: source: 'photobook' on the book, { kind, focus } on each page ('' = undeclared)
//   + a flow page only (any book): kind: 'flow', and its caption is the reflowable text
// A book's one-line blurb, with at most ONE inline `[label](href)` — split into the three pieces a
// template can render without ever handing raw markup to the page.
//
// The first shape of this took a separate `link-label`/`link-href` pair, which could only ever put
// the link at the END of the line. That is not a style limitation, it is a sentence the author
// cannot write: "New chapters land on Patreon first." has words on BOTH sides of the link. A data
// model that quietly rewrites someone's sentence is the same defect as hardcoding it, one step
// further from where anyone would look for it.
//
// Deliberately one link and no other markdown: this is a single line of chrome, not prose. `href`
// is restricted to http(s), a site-root path, or a fragment — the blurb comes from a file the site
// owner controls, but `javascript:` in a link the RENDERER emits is our failure, not theirs.
export function parseBlurb(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  // The first `[label](href)`: what /^([\s\S]*?)\[([^\]]+)\]\(([^)\s]+)\)([\s\S]*)$/ found, read by
  // site-core's bracketMatches with MD_LINK (/\[([^\]]+)\]\(([^)\s]+)\)/g), whose first match is the
  // leftmost. 🩸 The lazy prefix tried every `[` in turn and read each one's label to its end, so a
  // blurb of thousands of `[` was quadratic; bracketMatches reads each run once.
  const m = bracketMatches(text, BRACKET_SHAPES.MD_LINK)[0];
  if (!m) return { before: text, link: null, after: '' };
  const href = m[2];
  const safe = /^(https?:\/\/|\/|#)/i.test(href);
  if (!safe) return { before: text, link: null, after: '' };
  return { before: text.slice(0, m.index), link: { label: m[1], href }, after: text.slice(m.index + m[0].length) };
}

// The text a photobook shows with a page's picture: the page's caption as plain text, its line breaks
// kept. The book format takes an image line out of the caption only when the line is exactly one
// embed, so an indented embed, one inside a sentence or a fence, and a linked one are still in there.
// They are not words: the embed goes, and so does a line that held nothing else. Everything else the
// author wrote stays as written, a `kind:` line outside the vocabulary included (book-core keeps
// those as visible text on purpose). '' when no words are left.
// An HTML comment (`<!-- … -->`, over several lines too) is not for readers: it goes the way of a
// picture. One that is never closed stays visible, so its author sees it; only the text up to the
// last closer is searched, which keeps a run of openers linear. `--!>` closes one and `<!-->` is an
// empty one, as in site-core.
const RE_IMG_TAG = /<img\b[^<>]*>/gi;
export function captionText(caption) {
  const text = String(caption || '');
  const end = Math.max(text.lastIndexOf('-->') + 3, text.lastIndexOf('--!>') + 4);
  const lines = [];
  for (const line of (text.slice(0, end).replace(/<!--(?:-*>|[\s\S]*?--!?>)/g, '<img>') + text.slice(end)).split('\n')) {
    const bare = replaceMatches(replaceMatches(line, BRACKET_SHAPES.WIKI_IMAGE, () => ''), BRACKET_SHAPES.DESC_IMAGE, () => '').replace(RE_IMG_TAG, '');
    if (bare !== line && /^\s*(?:\[\s*\]\([^)]*\)\s*)?$/.test(bare)) continue;   // nothing left, or the link that was round the picture
    lines.push(bare === line ? line : bare.replace(/(\S)[ \t]{2,}/g, '$1 '));   // no gap where the picture was
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// A pdf book (reef#2280, `source: pdf` + `file:`): the declaration is carried as `pdf: { file,
// problem }` and NOTHING else changes. This renderer does not read a PDF yet, so it invents no
// pages for one: the chapters are whatever `##` pages the book has, usually none. An empty reader
// with no explanation would be a lie by omission, so the reason goes to `opts.report` — the pages
// pass build-log.mjs's warnOncePerBuild, the same sink Hero.astro hands site-core. With no sink the
// function prints nothing, as before. Deliberately NOT `source: 'pdf'` on the projection: that key
// reaches the reader's markup as data-source, and nothing should be able to style or script a
// PDF reader that does not exist.
function pdfNotice(title, pdf) {
  const what = `[sitetile] pagetile: the book "${title || 'untitled'}" declares \`source: pdf\``;
  const why = 'This renderer does not read a PDF yet, so the PDF is not shown in the reader; only image pages written in the book file, if any, are.';
  if (pdf.problem === 'missing') return `${what} but has no \`file:\` line. ${why}`;
  if (pdf.problem === 'invalid') return `${what}, but its \`file:\` is not a path on this site ending in .pdf (for example /assets/book.pdf). ${why}`;
  return `${what} (file: ${pdf.file}). ${why}`;
}

export function loadReaderBook(raw, opts) {
  const book = parseBook(String(raw || ''));
  const meta = book.meta || {};
  const direction = String(meta.direction || 'ltr').trim().toLowerCase() === 'rtl' ? 'rtl' : 'ltr';
  const mode = String(meta.mode || 'paged').trim().toLowerCase() === 'scroll' ? 'scroll' : 'paged';
  // What the preview landing says about this book, declared BY the book. The renderer supplies the
  // interstitial and the chapter list; it must not supply the words. A content notice is the
  // clearest case: whether a book needs one, and what it should say, is the author's call about
  // their own work and their own jurisdiction — an engine that ships a default has decided both.
  // Absent `notice` means no interstitial at all, not an empty one.
  const notice = String(meta.notice || '').trim();
  const blurb = parseBlurb(meta.blurb);
  // A photobook's pages carry what the author declared of their composition; the rest is decided
  // by reader.js from the photo itself (book-core resolveLayout). Added ONLY for a photobook, so a
  // comic's projection is the same object it was before the vocabulary existed (pagetile-photobook.test.mjs).
  const photobook = isPhotobook(book);
  let g = 0;
  const chapters = (book.chapters || []).map((c, ci) => {
    const startGlobalIndex = g;
    const pages = (c.pages || []).map((p, pi) => {
      const lead = p.images && p.images[0];
      const imageSrc = lead ? toPublicSrc(lead.src) : '';
      const entry = {
        id: p.id,
        pageInChapter: pi + 1,
        globalIndex: g,
        imageSrc,
        // downscaled scrubber thumbnail: `/pagetile/…` → `/pagetile-thumbs/…` (built alongside the
        // assets by the site's thumb step; if absent the scrubber simply shows no image).
        thumbSrc: imageSrc.replace(/^\/pagetile\//, '/pagetile-thumbs/'),
        caption: p.caption || '',
      };
      if (photobook) { entry.kind = p.kind || ''; entry.focus = p.focus || ''; }
      // A flow page (reef#2279) says so, and its `caption` is the text the reader reflows. Only a flow
      // page gets the key, so a comic's projection stays the object it was (pagetile-photobook.test.mjs).
      else if (isFlowPage(p)) entry.kind = p.kind;
      g += 1;
      return entry;
    });
    const firstLead = c.pages[0] && c.pages[0].images && c.pages[0].images[0];
    return {
      id: c.id,
      title: c.title,
      index: ci,
      pageCount: pages.length,
      startGlobalIndex,
      coverSrc: firstLead ? toPublicSrc(firstLead.src) : '',
      pages,
    };
  });
  const out = { title: book.title, direction, mode, totalPages: g, chapters, notice, blurb };
  if (photobook) out.source = PHOTOBOOK_SOURCE;
  // Added ONLY when the author asks for it, like source: every other book's projection is unchanged.
  if (String(meta['back-cover'] || '').trim().toLowerCase() === 'true') out.backCover = true;
  const pdf = pdfSource(book);
  if (pdf) {
    out.pdf = pdf;
    if (opts && typeof opts.report === 'function') opts.report(pdfNotice(book.title, pdf));
  }
  return out;
}

// loadFirstReaderBook: the one-site-one-book convenience, mirroring loadFirstBook.
export function loadFirstReaderBook(glob, opts) {
  const entries = Object.values(glob);
  if (!entries.length) return null;
  return loadReaderBook(entries[0], opts);
}
