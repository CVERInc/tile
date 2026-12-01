#!/usr/bin/env node
// pagetile PDF source — the SOURCE MODEL only (reef#2280). Pure Node, no npm, no browser.
//
// A book may declare that its pages come from one PDF instead of from image lines:
//
//   ---
//   pagetile-book: true
//   title: Field notes
//   source: pdf
//   file: /assets/field-notes.pdf
//   ---
//
// What exists so far, and what this file holds:
//   1. book-core reads the declaration (isPdfBook / parsePdfFile / pdfSource) and refuses a `file`
//      that is not a path on the site itself — the value ends up in a URL the reader fetches.
//   2. parse → serialize keeps the two frontmatter lines exactly as the author wrote them.
//   3. the renderer does NOT read a PDF yet, and says so in the build log instead of quietly
//      producing an empty reader. Its page output for such a book is what it was before.
//   4. a book that is not a PDF book is untouched: same model, same projection, nothing reported.
//
// NOT here, because it does not exist: opening the PDF, page count, thumbnails, resume. The day
// the reader exists, check 3 below is the one that has to change — it names itself.
//
// Run: node test/pagetile-pdf-source.test.mjs
import {
  parseBook, serializeBook, isBookFile, flattenPages, allImageSrcs, isPhotobook,
  isPdfBook, parsePdfFile, pdfSource, PDF_SOURCE,
} from '../packages/pagetile/book-core.js';
import { loadReaderBook, loadFirstReaderBook } from '../packages/sitetile/astro/src/lib/pagetile.mjs';

let pass = 0;
const fail = [];
const t = (name, got, want) => {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) pass += 1;
  else fail.push(`${name}\n     got  ${g}\n     want ${w}`);
};

const fm = (extra) => ['---', 'pagetile-book: true', 'title: Field notes', ...extra, '---', ''].join('\n');
const PDF = fm(['source: pdf', 'file: /assets/field-notes.pdf']);

// ── 1. the declaration ──────────────────────────────────────────────────────────────────────
const book = parseBook(PDF);
t('the source name is "pdf"', PDF_SOURCE, 'pdf');
t('a pdf book is still a pagetile book', isBookFile(PDF), true);
t('isPdfBook reads the frontmatter', [isPdfBook(book), isPdfBook(parseBook(fm([]))), isPdfBook(parseBook(fm(['source: photobook']))), isPdfBook(null)],
  [true, false, false, false]);
t('a pdf book is not a photobook', isPhotobook(book), false);
t('pdfSource: the file, no problem', pdfSource(book), { file: '/assets/field-notes.pdf', problem: '' });
t('pdfSource: not a pdf book → null, whatever `file` says',
  [pdfSource(parseBook(fm(['file: /assets/a.pdf']))), pdfSource(parseBook(fm(['source: photobook', 'file: /assets/a.pdf']))), pdfSource(null)],
  [null, null, null]);
t('pdfSource: `source: pdf` with no file line', pdfSource(parseBook(fm(['source: pdf']))), { file: '', problem: 'missing' });
t('pdfSource: `source: pdf` with an empty file line', pdfSource(parseBook(fm(['source: pdf', 'file:']))), { file: '', problem: 'missing' });
t('pdfSource: a file that is refused', pdfSource(parseBook(fm(['source: pdf', 'file: https://example.com/a.pdf']))), { file: '', problem: 'invalid' });
t('the source value is exact: PDF / pdf2 are not this source',
  [isPdfBook(parseBook(fm(['source: PDF', 'file: /a.pdf']))), isPdfBook(parseBook(fm(['source: pdf2', 'file: /a.pdf'])))], [false, false]);
t('a pdf book with no page headings has no chapters and no images', [book.chapters.length, flattenPages(book).length, allImageSrcs(book)], [0, 0, []]);

// parsePdfFile: a path on this site, ending in .pdf — and nothing else
const accepted = {
  '/assets/foo.pdf': '/assets/foo.pdf',
  '/foo.pdf': '/foo.pdf',
  '/assets/sub/dir/Annual%20Report.PDF': '/assets/sub/dir/Annual%20Report.PDF',
  '/assets/年報-2026.pdf': '/assets/年報-2026.pdf',
  '"/assets/foo.pdf"': '/assets/foo.pdf',
  "'/assets/foo.pdf'": '/assets/foo.pdf',
  '  /assets/foo.pdf  ': '/assets/foo.pdf',
  '/assets/v1.2/foo.bar.pdf': '/assets/v1.2/foo.bar.pdf',
};
for (const [input, want] of Object.entries(accepted)) t(`parsePdfFile accepts ${JSON.stringify(input)}`, parsePdfFile(input), want);
const refused = [
  '', '   ', null, undefined, 42, {},
  'assets/foo.pdf',                    // not rooted: which directory it is relative to is not decided
  './foo.pdf', '../foo.pdf',
  'https://example.com/a.pdf', 'http://example.com/a.pdf', 'HTTPS://example.com/a.pdf',
  '//example.com/a.pdf',               // protocol-relative: another origin
  '/\\example.com/a.pdf', '\\\\example.com\\a.pdf', '/assets\\foo.pdf',
  'javascript:alert(1)//.pdf', 'data:application/pdf;base64,AAAA.pdf', 'blob:/x.pdf', 'file:///etc/a.pdf',
  '/assets/../secret.pdf', '/assets/./foo.pdf', '/../foo.pdf', '/assets/%2e%2e/foo.pdf', '/assets/%2E./foo.pdf',
  '/assets//foo.pdf',
  '/assets/foo.pdf?x=1', '/assets/foo.pdf#page=2', '/assets/foo?.pdf', '/assets/foo#.pdf',
  '/assets/foo.pdf.exe', '/assets/foo.png', '/assets/foo', '/assets/foopdf', '/assets/.pdf', '/.pdf',
  '/assets/my file.pdf', '/assets/fo\no.pdf', '/assets/fo\to.pdf', '/assets/fo\u0000o.pdf',
  '/assets/foo.pdf /assets/bar.pdf',
  '"/assets/foo.pdf', '/assets/foo.pdf"', '"/assets/foo.pdf\'',
  '/assets/<script>.pdf', '/assets/"x".pdf',
];
for (const input of refused) t(`parsePdfFile refuses ${JSON.stringify(input)}`, parsePdfFile(input), '');

// ── 2. round trip ───────────────────────────────────────────────────────────────────────────
t('a pdf book with no pages serializes back to itself, byte for byte', serializeBook(book), PDF);
t('serialize is idempotent across a re-parse', serializeBook(parseBook(serializeBook(book))), serializeBook(book));
t('the declaration survives a round trip', pdfSource(parseBook(serializeBook(book))), { file: '/assets/field-notes.pdf', problem: '' });
// what the author wrote is kept as written: reading it never rewrites the file
const QUOTED = fm(['direction: rtl', 'source: pdf', 'file: "/assets/field-notes.pdf"', 'mode: scroll']);
t('a quoted file is read without its quotes', pdfSource(parseBook(QUOTED)), { file: '/assets/field-notes.pdf', problem: '' });
t('…and serialized with them, keys in the author\'s order', serializeBook(parseBook(QUOTED)), QUOTED);
const BAD = fm(['source: pdf', 'file: https://example.com/a.pdf']);
t('a refused file is not dropped from the file on a round trip (nothing is swallowed)', serializeBook(parseBook(BAD)), BAD);
// a pdf book that also has image pages: the pages are still pages, exactly as in any book
const MIXED = fm(['source: pdf', 'file: /assets/field-notes.pdf']) + ['', '# One', '', '## Page 1', '![[pagetile/p01.jpg]]', 'kind: full', 'A caption.', ''].join('\n');
const mixed = parseBook(MIXED);
t('image pages in a pdf book parse as in a fixed book (no photobook keys, `kind:` stays caption)',
  mixed.chapters[0].pages[0], { id: 'c1-one-p1', title: 'Page 1', images: [{ src: 'pagetile/p01.jpg', alt: '', embed: 'wikilink' }], caption: 'kind: full\nA caption.' });
t('…and round-trip', serializeBook(mixed), MIXED);

// ── 3. the renderer refuses truthfully ──────────────────────────────────────────────────────
// 🔴 This block is the one that changes when a PDF reader exists. Until then: the projection
// carries the declaration, the page output is what it was, and the build log says why.
const said = [];
const report = (m) => said.push(m);
const rb = loadReaderBook(PDF, { report });
t('projection: the declaration is carried', rb.pdf, { file: '/assets/field-notes.pdf', problem: '' });
t('projection: nothing is invented — no chapters, no pages, no `source` key for the page markup',
  [rb.chapters, rb.totalPages, 'source' in rb], [[], 0, false]);
t('build log: one message', said.length, 1);
t('build log: it names the book, the declaration, the file, and that the PDF is not shown',
  [/Field notes/.test(said[0]), /source: pdf/.test(said[0]), said[0].includes('/assets/field-notes.pdf'), /does not read a PDF yet/.test(said[0]), /not shown/.test(said[0])],
  [true, true, true, true, true]);
t('build log: the message is the engine\'s, prefixed like its others', said[0].startsWith('[sitetile] '), true);

const each = (raw) => { const out = []; const r = loadReaderBook(raw, { report: (m) => out.push(m) }); return { pdf: r.pdf, out }; };
const missing = each(fm(['source: pdf']));
t('no file line: carried as a problem', missing.pdf, { file: '', problem: 'missing' });
t('no file line: the log says which line is absent', [missing.out.length, /no `file:` line/.test(missing.out[0])], [1, true]);
const invalid = each(BAD);
t('refused file: carried as a problem, the value itself is not', invalid.pdf, { file: '', problem: 'invalid' });
t('refused file: the log says what a valid one looks like and does not repeat the refused value',
  [invalid.out.length, /\/assets\/book\.pdf/.test(invalid.out[0]), invalid.out[0].includes('example.com')], [1, true, false]);
const mixedOut = each(MIXED);
t('a pdf book with image pages: the log is still written (the PDF is still not shown)', mixedOut.out.length, 1);
t('…and its image pages project exactly as the same book without the declaration',
  [loadReaderBook(MIXED, { report() {} }).chapters, loadReaderBook(MIXED, { report() {} }).totalPages],
  [loadReaderBook(MIXED.replace('source: pdf\nfile: /assets/field-notes.pdf\n', '')).chapters, 1]);
// no sink given: nothing is printed and nothing throws (the function stays pure for its other callers)
const quiet = [];
const realWarn = console.warn;
console.warn = (...a) => quiet.push(a);
let threw = '';
try { loadReaderBook(PDF); loadReaderBook(PDF, {}); loadReaderBook(PDF, { report: 'nope' }); } catch (e) { threw = String(e); }
console.warn = realWarn;
t('no report sink: silent, no throw', [quiet.length, threw], [0, '']);
const viaGlob = [];
t('loadFirstReaderBook passes the sink through', [loadFirstReaderBook({ 'a.book.md': PDF }, { report: (m) => viaGlob.push(m) }).pdf.file, viaGlob.length], ['/assets/field-notes.pdf', 1]);
t('loadFirstReaderBook with no book is still null', loadFirstReaderBook({}, { report }), null);

// ── 4. every other book is untouched ────────────────────────────────────────────────────────
// Golden captured from the tree BEFORE this source existed (tile 9534ebd), pasted, not computed —
// a golden produced by the code under test agrees with any change to it. `file:` in a comic is
// just a frontmatter line it happens to have.
const COMIC = ['---', 'pagetile-book: true', 'title: Harbour', 'direction: rtl', 'file: /assets/unrelated.pdf', '---', '',
  '# One', '', '## Page 1', '![[pagetile/ch1/p01.jpg]]', 'source: pdf', '', '## Page 2', '![p2](pagetile/ch1/p02.jpg)', ''].join('\n');
const COMIC_READER_GOLDEN = {"title":"Harbour","direction":"rtl","mode":"paged","totalPages":2,"chapters":[{"id":"c1-one","title":"One","index":0,"pageCount":2,"startGlobalIndex":0,"coverSrc":"/pagetile/ch1/p01.jpg","pages":[{"id":"c1-one-p1","pageInChapter":1,"globalIndex":0,"imageSrc":"/pagetile/ch1/p01.jpg","thumbSrc":"/pagetile-thumbs/ch1/p01.jpg","caption":"source: pdf"},{"id":"c1-one-p2","pageInChapter":2,"globalIndex":1,"imageSrc":"/pagetile/ch1/p02.jpg","thumbSrc":"/pagetile-thumbs/ch1/p02.jpg","caption":""}]}],"notice":"","blurb":null};
const COMIC_MODEL_GOLDEN = {"title":"Harbour","meta":{"pagetile-book":"true","title":"Harbour","direction":"rtl","file":"/assets/unrelated.pdf"},"chapters":[{"id":"c1-one","title":"One","pages":[{"id":"c1-one-p1","title":"Page 1","images":[{"src":"pagetile/ch1/p01.jpg","alt":"","embed":"wikilink"}],"caption":"source: pdf"},{"id":"c1-one-p2","title":"Page 2","images":[{"src":"pagetile/ch1/p02.jpg","alt":"p2","embed":"markdown"}],"caption":""}]}]};
const comicSaid = [];
t('comic: model identical to the pre-pdf golden', parseBook(COMIC), COMIC_MODEL_GOLDEN);
t('comic: reader projection identical to the pre-pdf golden (no `pdf` key)', loadReaderBook(COMIC, { report: (m) => comicSaid.push(m) }), COMIC_READER_GOLDEN);
t('comic: serialization identical to its source', serializeBook(parseBook(COMIC)), COMIC);
t('comic: nothing is reported', comicSaid, []);
const pbSaid = [];
const pb = loadReaderBook(fm(['source: photobook', 'file: /assets/a.pdf']) + '# S\n\n## P\n![[a.jpg]]\n', { report: (m) => pbSaid.push(m) });
t('photobook: still a photobook, no `pdf` key, nothing reported', [pb.source, 'pdf' in pb, pbSaid], ['photobook', false, []]);

if (fail.length) {
  console.error(`✗ pagetile pdf source: ${fail.length} failed, ${pass} passed\n  ` + fail.join('\n  '));
  process.exit(1);
}
console.log(`✓ pagetile pdf source: ${pass} passed`);
