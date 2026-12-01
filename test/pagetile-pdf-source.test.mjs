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
//   2. parse → serialize keeps the two values as written and the keys in order; spacing around a
//      value is normalised to `key: value` by the frontmatter reader every book shares.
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

// parsePdfFile: a path on this site, ending in .pdf, written in an ALLOW-LIST of characters.
// The rule (book-core.js, above parsePdfFile) in one place, so each table below is read against it:
//   raw in a segment      ASCII letters, digits, - _ . ~ ; letters, digits and marks of any script
//   percent-escaped only  space ( ) + , & @ = !   and UTF-8 of letters, digits and marks
//   refused               everything else, in either spelling; any trimming; more than 1024 characters
const accepted = {
  '/assets/foo.pdf': '/assets/foo.pdf',                                    // plain
  '/foo.pdf': '/foo.pdf',
  '/assets/sub/dir/Annual%20Report.PDF': '/assets/sub/dir/Annual%20Report.PDF',   // escaped space, upper-case extension
  '/assets/foo.Pdf': '/assets/foo.Pdf',                                    // mixed-case extension
  '/assets/foo.pDF': '/assets/foo.pDF',
  '/assets/年報-2026.pdf': '/assets/年報-2026.pdf',                          // non-ASCII letters, raw
  '/assets/%E5%B9%B4%E5%A0%B1-2026.pdf': '/assets/%E5%B9%B4%E5%A0%B1-2026.pdf',   // the same name, percent-escaped UTF-8
  '/assets/%e5%b9%b4%e5%a0%b1.pdf': '/assets/%e5%b9%b4%e5%a0%b1.pdf',      // lower-case hex
  '/assets/Caf\u00e9-men\u00fc.pdf': '/assets/Caf\u00e9-men\u00fc.pdf',    // precomposed accents
  '/assets/Cafe\u0301.pdf': '/assets/Cafe\u0301.pdf',                      // a combining accent (how some systems store names)
  '/assets/Cafe%CC%81.pdf': '/assets/Cafe%CC%81.pdf',
  '/assets/\u0645\u0644\u0641.pdf': '/assets/\u0645\u0644\u0641.pdf',      // Arabic letters
  '/assets/\u0661\u0662\u0663.pdf': '/assets/\u0661\u0662\u0663.pdf',      // digits of another script
  '/assets/Report%20%282026%29.pdf': '/assets/Report%20%282026%29.pdf',    // "Report (2026).pdf"
  '/assets/a%2Bb%2Cc%26d%40e%3Df%21.pdf': '/assets/a%2Bb%2Cc%26d%40e%3Df%21.pdf',
  '/assets/a_b-c~d.pdf': '/assets/a_b-c~d.pdf',
  '/assets/v1.2/foo.bar.pdf': '/assets/v1.2/foo.bar.pdf',
  '"/assets/foo.pdf"': '/assets/foo.pdf',                                  // one pair of quotes, as frontmatter values may have
  "'/assets/foo.pdf'": '/assets/foo.pdf',
  ['/' + 'a'.repeat(1019) + '.pdf']: '/' + 'a'.repeat(1019) + '.pdf',      // exactly 1024 characters
};
for (const [input, want] of Object.entries(accepted)) t(`parsePdfFile accepts ${String(JSON.stringify(input)).slice(0, 80)}`, parsePdfFile(input), want);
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
  '/assets/foo.pdf/..', '/assets/foo.pdf.', '/assets/foo.pdf/',
  '/assets/my file.pdf', '/assets/fo\no.pdf', '/assets/fo\to.pdf', '/assets/fo\u0000o.pdf',
  '/assets/foo.pdf /assets/bar.pdf',
  '"/assets/foo.pdf', '/assets/foo.pdf"', '"/assets/foo.pdf\'', '""/assets/foo.pdf""',
  '/assets/<script>.pdf', '/assets/"x".pdf',
  // ── the independent review's list: each of these was accepted before the fix round ──
  // percent-escaped separators, dot segments, query, fragment, controls
  '/%5cevil.com/a.pdf', '/%5Cevil.com/a.pdf', '/assets/%5c..%5ca.pdf', '/assets/%2e%2e%2fa.pdf', '/assets/%2E%2E%2Fa.pdf',
  '/assets/a%00.pdf', '/assets/a%3fb.pdf', '/assets/a%3Fb.pdf', '/assets/a%23b.pdf',
  '/assets/a%2fb.pdf', '/assets/a%2Fb.pdf', '/assets/a%2eb.pdf', '/assets/a%2Epdf', '/assets/a%2epdf',
  '/assets/a%25b.pdf', '/assets/a%252e%252e.pdf', '/assets/a%0a.pdf', '/assets/a%0D.pdf', '/assets/a%09.pdf', '/assets/a%7f.pdf', '/assets/a%1b.pdf',
  // …and C1 controls, as UTF-8 escapes or raw
  '/assets/a%C2%80.pdf', '/assets/a%C2%9F.pdf', '/assets/a\u0080.pdf', '/assets/a\u009f.pdf',
  // escapes that are not escapes, or not UTF-8 (a lone byte, an overlong slash, an overlong dot, a surrogate)
  '/assets/a%.pdf', '/assets/a%2.pdf', '/assets/a%zz.pdf', '/assets/a%2g.pdf', '/assets/%',
  '/assets/a%E5.pdf', '/assets/a%FF.pdf', '/assets/a%C0%AF.pdf', '/assets/a%C0%AE.pdf', '/assets/a%ED%A0%80.pdf',
  // an ASCII character that may be written raw is not accepted in disguise
  '/assets/%61.pdf', '/assets/a.%70df', '/assets/a%2Dpdf.pdf', '/%61ssets/a.pdf',
  // ASCII outside the allow-list, raw or escaped
  '/assets/a b.pdf', '/assets/a(b).pdf', '/assets/a+b.pdf', '/assets/a&b.pdf', '/assets/a=b.pdf', '/assets/@a.pdf', '/assets/a!b.pdf', '/assets/a,b.pdf',
  '/assets/a:b.pdf', '/assets/a;b.pdf', '/assets/a*b.pdf', '/assets/a|b.pdf', '/assets/a$b.pdf', "/assets/a'b.pdf", '/assets/a[b].pdf', '/assets/a{b}.pdf', '/assets/a^b.pdf',
  '/assets/a%3Ab.pdf', '/assets/a%3Bb.pdf', '/assets/a%2Ab.pdf', '/assets/a%7Cb.pdf', '/assets/a%24b.pdf', '/assets/a%27b.pdf', '/assets/a%22b.pdf', '/assets/a%3Cb.pdf', '/assets/a%60b.pdf',
  // look-alikes of slash and dot
  '/assets\u2215a.pdf', '/assets\u2044a.pdf', '/assets\uff0fa.pdf', '/assets\u29f8a.pdf', '/assets\uff3ca.pdf',
  '/assets/\uff0e\uff0e/a.pdf', '/assets/a\uff0epdf', '/assets/a\u2024pdf', '/assets/\u2025/a.pdf', '/assets/a\u3002pdf', '/assets/a\u00b7b.pdf',
  '/assets/%E2%88%95a.pdf', '/assets/%EF%BC%8E%EF%BC%8E/a.pdf',
  '/assets/\u2488pdf',                 // "1." as one digit character: its compatibility form holds a dot
  '/assets/\u00bd.pdf',                // "1/2" as one character: its compatibility form holds a slash
  '/assets/a\u0338b.pdf', '/assets/a\u0337b.pdf', '/assets/a\u20e5b.pdf', '/assets/a%CC%B8b.pdf',   // overlays that draw a slash through a letter
  // invisible characters
  '/assets/a\u200bb.pdf', '/assets/a\u200cb.pdf', '/assets/a\u200db.pdf', '/assets/a\u2060b.pdf', '/assets/a\ufeffb.pdf', '/assets/\ufeffa.pdf',
  '/assets/a\u00adb.pdf', '/assets/a\u202eb.pdf', '/assets/a\u2066b.pdf', '/assets/a\u00a0b.pdf', '/assets/a\u3000b.pdf', '/assets/a\u2028b.pdf',
  '/assets/a\u3164b.pdf', '/assets/a\u115fb.pdf', '/assets/a\uffa0b.pdf', '/assets/a\ufe0fb.pdf', '/assets/a\u180eb.pdf',
  '/assets/a%E2%80%8Bb.pdf', '/assets/a%E3%85%A4b.pdf', '/assets/a%C2%A0b.pdf',
  '/assets/a\ud800b.pdf',              // half of a surrogate pair
  '/assets/\ud83d\ude00.pdf',          // not a letter, digit or mark
  // no trimming: whitespace around the value is refused, not removed
  '/assets/a.pdf ', ' /assets/a.pdf', '  /assets/foo.pdf  ', '/assets/a.pdf\n', '\t/assets/a.pdf', '/assets/a.pdf\u00a0', '\ufeff/assets/a.pdf',
  '"/assets/a.pdf "', '" /assets/a.pdf"', ' "/assets/a.pdf"', '"/assets/a.pdf" ', '/assets/a.pdf%20', '/assets/a%20/b.pdf%20',
  // length: 1024 characters is the most
  '/' + 'a'.repeat(1020) + '.pdf', '/' + 'a'.repeat(10000) + '.pdf', '/' + 'a/'.repeat(5000) + 'a.pdf', '"/' + 'a'.repeat(1020) + '.pdf"',
];
for (const input of refused) t(`parsePdfFile refuses ${String(JSON.stringify(input)).slice(0, 80)}`, parsePdfFile(input), '');

// Properties, over generated inputs rather than a hand-picked list.
// (a) every ASCII character, raw and percent-escaped, inside an otherwise good name: the accepted
//     set is exactly the documented one, and a character is never accepted in both spellings.
const RAW_OK = new Set('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.~');
const ESC_OK = new Set(' ()+,&@=!');
const hex2 = (n) => n.toString(16).toUpperCase().padStart(2, '0');
const rawGot = [], escGot = [];
for (let c = 0; c < 128; c++) {
  const ch = String.fromCharCode(c);
  if (ch !== '/' && parsePdfFile('/assets/a' + ch + 'b.pdf')) rawGot.push(ch);   // a raw slash is the separator, not a segment character
  if (parsePdfFile('/assets/a%' + hex2(c) + 'b.pdf') || parsePdfFile('/assets/a%' + hex2(c).toLowerCase() + 'b.pdf')) escGot.push(ch);
}
t('property: the ASCII characters accepted raw are exactly the allow-list', rawGot.join(''), [...RAW_OK].sort().join(''));
t('property: the ASCII characters accepted percent-escaped are exactly the escaped allow-list', escGot.join(''), [...ESC_OK].sort().join(''));
// (b) every single byte 0x80–0xFF escaped on its own is not UTF-8 and is refused
const loneBytes = [];
for (let c = 128; c < 256; c++) if (parsePdfFile('/assets/a%' + hex2(c) + '.pdf')) loneBytes.push(hex2(c));
t('property: no lone high byte is accepted', loneBytes, []);
// (c) whatever is accepted comes back exactly as given, decodes, and its decoded form shows no
//     separator, dot segment, control, query, fragment or percent sign the written form did not
const utf8Escaped = (ch) => [...new TextEncoder().encode(ch)].map((b) => '%' + hex2(b)).join('');
const corpus = [...Object.keys(accepted), ...refused.filter((x) => typeof x === 'string')];
for (let c = 0; c < 0x3100; c++) {
  if (c >= 0xd800 && c <= 0xdfff) continue;
  const ch = String.fromCodePoint(c);
  corpus.push('/assets/a' + ch + 'b.pdf', '/assets/a' + utf8Escaped(ch) + 'b.pdf', '/assets/' + ch + '/b.pdf', '/assets/a.pd' + ch, '/assets/a' + ch + 'pdf');
}
const broken = [];
for (const input of corpus) {
  const out = parsePdfFile(input);
  if (!out) continue;
  let dec = null;
  try { dec = decodeURIComponent(out); } catch { /* stays null */ }
  const unq = input.replace(/^(["'])(.*)\1$/, '$2');
  const ok = out === unq && out.length <= 1024 && dec !== null
    && dec.split('/').length === out.split('/').length
    && !/[\\?#%\u0000-\u001f\u007f-\u009f]/.test(dec)
    && !dec.split('/').slice(1).some((seg) => seg === '' || seg === '.' || seg === '..')
    && dec.split('.').length === out.split('.').length
    && dec.normalize('NFKC').split(/[/.\\]/).length === dec.split(/[/.\\]/).length
    && /^\/.*[^/]\.pdf$/i.test(out) && out.trim() === out && dec.trim() === dec;
  if (!ok) broken.push(input);
}
t('property: nothing accepted decodes to something its written form does not show', broken.slice(0, 5), []);
// (d) a raw non-ASCII character and its percent-escaped UTF-8 always get the same answer
const split = [];
for (let c = 0x80; c < 0x3100; c++) {
  const ch = String.fromCodePoint(c);
  if (!!parsePdfFile('/assets/a' + ch + 'b.pdf') !== !!parsePdfFile('/assets/a' + utf8Escaped(ch) + 'b.pdf')) split.push(c.toString(16));
}
t('property: raw and escaped spellings of a non-ASCII character agree', split.slice(0, 5), []);

// pdfSource: an empty value is 'missing' however it is written; a refused one is 'invalid'
const src = (lines) => pdfSource(parseBook(fm(['source: pdf', ...lines])));
t('pdfSource: `file: ""` is missing, not invalid', src(['file: ""']), { file: '', problem: 'missing' });
t("pdfSource: `file: ''` is missing, not invalid", src(["file: ''"]), { file: '', problem: 'missing' });
t('pdfSource: quotes around nothing but spaces is missing', src(['file: "  "']), { file: '', problem: 'missing' });
t('pdfSource: a model value of spaces only is missing', pdfSource({ meta: { source: 'pdf', file: '   ' } }), { file: '', problem: 'missing' });
t('pdfSource: a value padded inside its quotes is invalid, not repaired', src(['file: "/assets/a.pdf "']), { file: '', problem: 'invalid' });
t('pdfSource: a model value with a trailing space is invalid, not repaired', pdfSource({ meta: { source: 'pdf', file: '/assets/a.pdf ' } }), { file: '', problem: 'invalid' });
t('pdfSource: an escaped separator is invalid', src(['file: /assets/%2e%2e%2fa.pdf']), { file: '', problem: 'invalid' });
t('pdfSource: an over-long path is invalid', src(['file: /' + 'a'.repeat(2000) + '.pdf']), { file: '', problem: 'invalid' });
// The frontmatter reader (older than this source, shared by every book) drops the spacing around an
// UNQUOTED value before the model sees it, so that spacing never reaches parsePdfFile. Pinned, not hidden.
t('pdfSource: spacing around an unquoted value is gone before validation (the frontmatter reader, not the validator)',
  [parseBook(fm(['source: pdf', 'file:   /assets/a.pdf  '])).meta.file, src(['file:   /assets/a.pdf  '])], ['/assets/a.pdf', { file: '/assets/a.pdf', problem: '' }]);

// ── 2. round trip ───────────────────────────────────────────────────────────────────────────
// What round-trips, exactly. The frontmatter reader and writer are older than this source and
// normalise spacing: a book written the way serializeBook writes it (`key: value`, one space, no
// trailing spaces) comes back identical; other spacing around a value is rewritten to that form.
t('a pdf book written in the canonical spacing serializes back to the same text', serializeBook(book), PDF);
const SPACED = fm(['source:pdf', 'file:   /assets/field-notes.pdf  ', 'mode:\tscroll\t']);
t('spacing between the colon and the value, and after the value, is normalised to `key: value`',
  serializeBook(parseBook(SPACED)), fm(['source: pdf', 'file: /assets/field-notes.pdf', 'mode: scroll']));
t('…and that normalised text is a fixed point', serializeBook(parseBook(serializeBook(parseBook(SPACED)))), serializeBook(parseBook(SPACED)));
t('the value itself is kept character for character: quotes, spaces inside them, escapes, case',
  serializeBook(parseBook(fm(['source: pdf', 'file: "/assets/Annual%20Report  x.PDF "']))), fm(['source: pdf', 'file: "/assets/Annual%20Report  x.PDF "']));
t('a frontmatter line that is not `key: value` is not kept (the reader never did keep one)',
  serializeBook(parseBook(fm(['source: pdf', '# a note', 'file: /assets/a.pdf']))), fm(['source: pdf', 'file: /assets/a.pdf']));
t('the same normalisation applies to a book that is not a pdf book: it is the frontmatter\'s, not this source\'s',
  serializeBook(parseBook(fm(['direction:   rtl  ']))), fm(['direction: rtl']));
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
