// The text scan reads each public text with the platform's decodings (astro/members-files-pass.mjs):
// HTML character references from the HTML Standard's whole table (named, legacy without `;`, and
// windows-1252 numeric references), JavaScript string escapes as the language reads them, CSS
// escapes, percent-decoding, and TAB, LF and CR removed, in every order, at most three rounds and
// SCAN_TEXTS_CAP texts and SCAN_BYTES_BUDGET characters per file, and SCAN_BUILD_BUDGET of decoding
// per build (past it, the four plain spellings only). A file name spelled in any of these stays public. `.shtml` and
// `.xht` pages are read like any other page.
//   run: node packages/sitetile/members-files-decodings.test.mjs   (globbed into scripts/test.sh)
import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applyMembersFiles, decodingCost, membersFilesPass, plainSpellings, spellings, SCAN_BUILD_BUDGET, SCAN_BYTES_BUDGET, SCAN_ESCAPE_WEIGHT, SCAN_TEXTS_CAP } from './astro/members-files-pass.mjs';
import { NAMED_REFS, LEGACY_NAMES } from './astro/named-refs.generated.mjs';
import { render, OUT } from './astro/gen-named-refs.mjs';

const ORIGIN = 'https://members.example';
const work = mkdtempSync(join(tmpdir(), 'members-files-decodings-'));

const writeTree = (root, files) => {
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), body);
  }
};
const page = (body, head = '') => `<!DOCTYPE html><html><head>${head}</head><body>${body}</body></html>`;

/** A built site whose one members-only post shows `shown`, with `out` written to the output (media
 *  also to public/). Returns the site's dirs. */
function site({ shown, out = {} }) {
  const root = mkdtempSync(join(work, 'site-'));
  const media = Object.fromEntries(shown.map((p) => [p.slice(1), 'x']));
  writeTree(join(root, 'out'), {
    'reef-verdict.json': JSON.stringify({ schemaVersion: 1, paths: ['/devlog/secret'] }),
    'devlog/secret/index.html': page(shown.map((p) => `<img src="${encodeURI(p).replace(/&/g, '&amp;')}">`).join('')),
    ...out,
    ...media,
  });
  writeTree(join(root, 'public'), media);
  mkdirSync(join(root, 'content'), { recursive: true });
  return { root, out: join(root, 'out'), publicDir: join(root, 'public'), contentDir: join(root, 'content') };
}
const run = (o) => {
  const s = site(o);
  return applyMembersFiles(s.out, { publicDir: s.publicDir, contentDir: s.contentDir, site: ORIGIN });
};
const expectPublic = (cases) => {
  for (const [id, shown, out] of cases) {
    const r = run({ shown: [shown], out });
    assert.deepEqual(r.files.gated, [], `${id}: ${shown} stays public`);
  }
};

test('decodings: the named reference table is the generator\'s output, the whole HTML Standard list', () => {
  assert.equal(readFileSync(OUT, 'utf8'), render());
  assert.equal(Object.keys(NAMED_REFS).length, 2125);
  assert.equal(LEGACY_NAMES.size, 106);
  assert.equal(NAMED_REFS.eacute, 'é');
  assert.equal(NAMED_REFS.lowbar, '_');
  assert.equal(NAMED_REFS.NotNestedGreaterGreater, '\u2AA2\u0338');
  for (const n of LEGACY_NAMES) assert.ok(Object.hasOwn(NAMED_REFS, n), n);
});

test('decodings: a name spelled with a named reference from the whole table stays public', () => {
  expectPublic([
    ['&eacute; in the name', '/media/café.jpg', { 'index.html': page('<img data-src="/media/caf&eacute;.jpg">') }],
    ['&lowbar; in the name', '/media/my_pic.jpg', { 'index.html': page('<img data-src="/media/my&lowbar;pic.jpg">') }],
    ['&Tab; inside the name', '/media/a.jpg', { 'index.html': page('<img data-src="/media/a&Tab;.jpg">') }],
    ['a legacy reference with no semicolon in the name', '/media/café.jpg', { 'index.html': page('<img data-src="/media/caf&eacute.jpg">') }],
  ]);
});

test('decodings: a windows-1252 numeric reference in the name stays public', () => {
  expectPublic([
    ['&#146; in the name', '/media/john\u2019s.jpg', { 'index.html': page('<img data-src="/media/john&#146;s.jpg">') }],
    ['&#150 with no semicolon in the name', '/media/a\u2013b.jpg', { 'index.html': page('<img data-src="/media/a&#150b.jpg">') }],
  ]);
});

test('decodings: JavaScript string escapes in the name, as the language reads them, stay public', () => {
  expectPublic([
    ['legacy octal', '/media/a.jpg', { 'app.js': 'img.src="/media/\\141.jpg";' }],
    ['identity escape', '/media/bad.jpg', { 'app.js': 'img.src="/media/ba\\d.jpg";' }],
    ['line continuation', '/media/ab.jpg', { 'app.js': 'img.src="/media/a\\\nb.jpg";' }],
    ['\\u{…} escape', '/media/a.jpg', { 'app.js': 'img.src="/media/\\u{61}.jpg";' }],
  ]);
});

test('decodings: layers in any order (JSON then HTML, CSS then percent, two HTML layers) stay public', () => {
  expectPublic([
    ['JSON \\u0026 then a numeric reference, put on a page as HTML', '/media/café.jpg', { 'data.json': '{"html":"\\u003cimg src=\\"/media/caf\\u0026#233;.jpg\\"\\u003e"}' }],
    ['a CSS-escaped percent sign, decoded by the server', '/media/a.jpg', { 's.css': '.x{background-image:image-set("/media/\\25 61.jpg" 1x)}' }],
    ['srcdoc with two entity layers in the name', '/media/café.jpg', { 'index.html': page('<iframe srcdoc="<img src=&quot;/media/caf&amp;eacute;.jpg&quot;>"></iframe>') }],
  ]);
});

test('decodings: .shtml and .xht pages are read as public places', () => {
  expectPublic([
    ['an .shtml page', '/media/a.jpg', { 'old.shtml': page('<img src="/media/a.jpg">') }],
    ['an .xht page', '/media/b.jpg', { 'old.xht': page('<img src="/media/b.jpg">') }],
  ]);
});

test('decodings: a name no spelling reaches stays members-only', () => {
  const r = run({ shown: ['/media/a.jpg'], out: { 'index.html': page('<img data-src="/media/&amp;#98;.jpg"><img data-src="/media/b&Tab;a.jpeg">'), 'app.js': 'x="/media/\\142.jpg"' } });
  assert.deepEqual(r.files.gated, ['/media/a.jpg']);
});

// Found by a seeded search over order-dependent escape pieces, with no named reference: its
// spellings reach the cap.
const AT_CAP = '&#9;%5C\\5c \\25 \\25 &#92;\t\t%0941amp;\\t%26#38;';

test(`decodings: a text with more spellings than SCAN_TEXTS_CAP (${SCAN_TEXTS_CAP}) is cut there, named, and its names still count`, async () => {
  assert.equal(SCAN_TEXTS_CAP, 64);
  const few = spellings('<p>/media/caf&#233;.jpg</p>');
  assert.equal(few.bounded, false);
  assert.ok(few.texts.has('<p>/media/café.jpg</p>'));
  const many = spellings(AT_CAP);
  assert.equal(many.bounded, true);
  assert.equal(many.texts.size, SCAN_TEXTS_CAP);

  const s = site({ shown: ['/media/a.jpg', '/media/b.jpg'], out: { 'index.html': page(`<p>${AT_CAP}</p><img data-src="/media/a.jpg">`) } });
  const r = applyMembersFiles(s.out, { publicDir: s.publicDir, contentDir: s.contentDir, site: ORIGIN });
  assert.deepEqual(r.files.gated, ['/media/b.jpg']);
  assert.deepEqual(r.bounded, ['index.html']);
  assert.ok(!('bounded' in JSON.parse(readFileSync(join(s.out, 'reef-verdict.json'), 'utf8'))));

  // The build log names it.
  const s2 = site({ shown: ['/media/a.jpg'], out: { 'index.html': page(`<p>${AT_CAP}</p>`) } });
  const pass = membersFilesPass();
  const lines = [];
  const logger = { info: (m) => lines.push(['info', m]), warn: (m) => lines.push(['warn', m]) };
  pass.hooks['astro:config:done']({ config: { publicDir: pathToFileURL(s2.publicDir + '/'), root: pathToFileURL(s2.root + '/'), site: ORIGIN } });
  const before = process.env.REEF_MEMBERS_FILES;
  process.env.REEF_MEMBERS_FILES = '1';
  try { pass.hooks['astro:build:done']({ dir: pathToFileURL(s2.out + '/'), logger }); } finally {
    if (before === undefined) delete process.env.REEF_MEMBERS_FILES; else process.env.REEF_MEMBERS_FILES = before;
  }
  assert.ok(lines.some(([level, m]) => level === 'warn' && m.includes('index.html') && m.includes(`${SCAN_TEXTS_CAP} texts`)), JSON.stringify(lines));
});

/** Runs the pass through its Astro hooks on site `s`; returns the build log lines and the list. */
function viaHook(s) {
  const pass = membersFilesPass();
  const lines = [];
  const logger = { info: (m) => lines.push(['info', m]), warn: (m) => lines.push(['warn', m]) };
  pass.hooks['astro:config:done']({ config: { publicDir: pathToFileURL(s.publicDir + '/'), root: pathToFileURL(s.root + '/'), site: ORIGIN } });
  const before = process.env.REEF_MEMBERS_FILES;
  process.env.REEF_MEMBERS_FILES = '1';
  try { pass.hooks['astro:build:done']({ dir: pathToFileURL(s.out + '/'), logger }); } finally {
    if (before === undefined) delete process.env.REEF_MEMBERS_FILES; else process.env.REEF_MEMBERS_FILES = before;
  }
  return { lines, list: JSON.parse(readFileSync(join(s.out, 'reef-verdict.json'), 'utf8')) };
}
const MiB = 2 ** 20;
// One name per plain spelling (as written is the members post's own; HTML-unescaped, percent-decoded,
// CSS-unescaped), and one only a JavaScript octal escape spells (`\56` is `.`).
const NAMES = '<p>/media/a&#46;jpg /media/b%2Ejpg /media/c\\2e jpg /media/d\\56jpg</p>';

test(`decodings: a text whose spellings would pass SCAN_BYTES_BUDGET (${SCAN_BYTES_BUDGET}) is read in the spellings made so far, never fewer than the four plain ones, and named`, () => {
  assert.equal(SCAN_BYTES_BUDGET, 64 * MiB);
  // 20 MiB whose four plain spellings differ: they hold about 57 MiB, so no decoding fits after them.
  const big = NAMES + 'q&amp;r%41s\tt '.repeat(Math.ceil((20 * MiB) / 15));
  const build = { spent: 0 };
  const r = spellings(big, build);
  assert.equal(r.bounded, true);
  assert.equal(r.buildSpent, false);
  assert.deepEqual([...r.texts], [...plainSpellings(big)]);
  assert.equal(r.texts.size, 4);
  assert.equal(build.spent, 0);

  const s = site({ shown: ['/media/a.jpg', '/media/b.jpg', '/media/c.jpg', '/media/d.jpg'], out: { 'index.html': page(big) } });
  const { lines, list } = viaHook(s);
  assert.deepEqual(list.files.gated, ['/media/d.jpg']);
  assert.ok(!('bounded' in list));
  assert.ok(lines.some(([level, m]) => level === 'warn' && m.includes('index.html has more spellings') && m.includes(`${SCAN_BYTES_BUDGET} characters`)), JSON.stringify(lines));
});

test(`decodings: once the build has spent SCAN_BUILD_BUDGET (${SCAN_BUILD_BUDGET}) on decodings, later files are read in their four plain spellings, and the build log says so`, () => {
  assert.equal(SCAN_BUILD_BUDGET, 256 * MiB);
  assert.equal(SCAN_ESCAPE_WEIGHT, 32);
  assert.equal(decodingCost('ab&\\%'), 5 + 3 * 32);
  assert.equal(decodingCost('a\t\n\r'), 4 + 3 * 32);
  const few = spellings('/media/b&#46;jpg', { spent: SCAN_BUILD_BUDGET });
  assert.equal(few.buildSpent, true);
  assert.equal(few.bounded, false);
  assert.deepEqual([...few.texts], [...plainSpellings('/media/b&#46;jpg')]);
  const fits = { spent: SCAN_BUILD_BUDGET - 3 };
  assert.equal(spellings('abc', fits).buildSpent, false);
  assert.equal(fits.spent, SCAN_BUILD_BUDGET);

  // A 4 MiB run of `&` costs 33 times its length, 132 MiB: the second such page passes the budget.
  const body = '&'.repeat(4 * MiB);
  const s = site({
    shown: ['/media/b.jpg', '/media/c.jpg'],
    out: { 'a0.html': body, 'a1.html': body, 'z.html': page('/media/b&#46;jpg /media/c\\56jpg') },
  });
  const { lines, list } = viaHook(s);
  assert.deepEqual(list.files.gated, ['/media/c.jpg']);
  assert.ok(!('buildSpentAt' in list));
  assert.ok(lines.some(([level, m]) => level === 'warn' && m.includes(`reached their budget (${SCAN_BUILD_BUDGET}) at a1.html`)), JSON.stringify(lines));
  assert.ok(!lines.some(([, m]) => m.includes('more spellings')), JSON.stringify(lines));
});
