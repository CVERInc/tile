// PDF.js reaches a site whose book is a PDF, and no other site (astro/pdfjs-pass.mjs).
//   run: node packages/sitetile/pdfjs-delivery.test.mjs   (globbed into scripts/test.sh)
//
// The build half runs real `astro build`s through the CLI and reads what they wrote. "No PDF.js" is
// asked of the bytes of every file, not of names: a bundler gives a chunk a name of its own.
import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as nodeFs from 'node:fs';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { RENDERER_SUBPATH } from '../build/index.mjs';
import { copyPdfjs, pdfjsPass, sitePdfFile } from './astro/pdfjs-pass.mjs';
import {
  PDFJS_DIR, PDFJS_LIBRARY_URL, PDFJS_RESOURCE_URLS, PDFJS_VERSION, PDFJS_WORKER_URL,
} from './astro/src/packages/pagetile-reader/pdfjs-assets.js';

const ENGINE = fileURLToPath(new URL('../..', import.meta.url));
const ASTRO = join(ENGINE, RENDERER_SUBPATH);
const work = mkdtempSync(join(tmpdir(), 'pdfjs-delivery-'));

const writeTree = (root, files) => {
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), body);
  }
  return root;
};
const filesOf = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(dir.length + 1)).sort();

const book = (...lines) => ['---', 'pagetile-book: true', 'title: Field notes', ...lines, '---', ''].join('\n');
const COMIC = `${book()}# One\n\n## P1\n![[pagetile/p1.png]]\n`;
const PDF_BOOK = book('source: pdf', 'file: /field-notes.pdf');

test('the version the reader asks for is the one package.json pins, exactly', () => {
  assert.equal(JSON.parse(readFileSync(join(ASTRO, 'package.json'), 'utf8')).dependencies['pdfjs-dist'], PDFJS_VERSION);
});

test('which book counts: the one the reader shows, when its PDF source is valid', () => {
  let n = 0;
  const file = (books) => sitePdfFile(writeTree(join(work, `books-${n++}`), { 'x.txt': '', ...books }));
  assert.equal(file({ 'a.book.md': PDF_BOOK }), '/field-notes.pdf');
  assert.equal(file({ 'a.book.md': COMIC }), '');
  assert.equal(file({ 'a.book.md': book('source: photobook', 'file: /field-notes.pdf') }), '');
  assert.equal(file({ 'a.book.md': book('source: pdf') }), '', 'no file:');
  assert.equal(file({ 'a.book.md': book('source: pdf', 'file: https://elsewhere.example/a.pdf') }), '', 'a refused file:');
  assert.equal(file({ 'a.book.md': COMIC, 'b.book.md': PDF_BOOK }), '', 'the reader shows the first book only');
  assert.equal(file({ 'a.book.md': PDF_BOOK, 'b.book.md': COMIC }), '/field-notes.pdf');
  assert.equal(file({ 'notes.md': PDF_BOOK }), '', 'not a book file');
  assert.equal(sitePdfFile(join(work, 'no-such-folder')), '');
});

test('🔴 a folder named like a book is not a book, as for the glob of the route', () => {
  const dir = writeTree(join(work, 'books-folder'), { 'a.book.md/x.txt': '', 'b.book.md': PDF_BOOK });
  assert.equal(sitePdfFile(dir), '/field-notes.pdf', 'the first book FILE counts');
  assert.equal(sitePdfFile(writeTree(join(work, 'books-folder-only'), { 'a.book.md/x.txt': '' })), '');
});

const notFound = () => Object.assign(new Error('Cannot find module'), { code: 'MODULE_NOT_FOUND' });
// Installed packages of the test's own, as the `resolve` that finds them: the pinned PDF.js unless told
// otherwise, its two scripts with the record core-js leaves in them, and core-js (null: not installed).
const CORE = '1.2.3';
const fakePackages = (name, { version = PDFJS_VERSION, coreJs = CORE, library = CORE, worker = CORE } = {}) => {
  const script = (v) => `x.push({version:"${v}",mode:e?"pure":"global",copyright:"©"})`;
  const root = writeTree(join(work, name), {
    'pdfjs-dist/package.json': JSON.stringify({ name: 'pdfjs-dist', version }),
    'pdfjs-dist/LICENSE': 'licence',
    'pdfjs-dist/legacy/build/pdf.min.mjs': library && script(library),
    'pdfjs-dist/legacy/build/pdf.worker.min.mjs': worker && script(worker),
    'pdfjs-dist/cmaps/a.bcmap': 'a',
    'pdfjs-dist/iccs/a.icc': 'a',
    'pdfjs-dist/standard_fonts/a.pfb': 'a',
    'pdfjs-dist/wasm/a.wasm': 'a',
    'pdfjs-dist/wasm/quickjs-eval.js': 'never copied',
    ...(coreJs && {
      'core-js/package.json': JSON.stringify({ name: 'core-js', version: coreJs }),
      'core-js/LICENSE': 'the licence of core-js',
    }),
  });
  return (id) => { if (existsSync(join(root, id))) return join(root, id); throw notFound(); };
};
const outOf = (name) => { const out = join(work, name); mkdirSync(join(out, '_astro'), { recursive: true }); return out; };
const FOLDER = PDFJS_DIR.slice('_astro/'.length);

test('🔴 another installed version: a clear refusal, and nothing written', () => {
  const out = outOf('out-version');
  const resolve = fakePackages('pkg-version', { version: '0.0.1' });
  assert.throws(() => copyPdfjs(out, { resolve }), (err) => {
    assert.match(err.message, /^PDF\.js: version 0\.0\.1 is installed, but the reader asks for /);
    assert.ok(err.message.includes(PDFJS_VERSION) && err.message.includes('npm ci'));
    return true;
  });
  assert.deepEqual(filesOf(out), []);
  assert.deepEqual(readdirSync(join(out, '_astro')), []);
});

test('🔴 no installed package: the same clear refusal, and nothing written', () => {
  const out = outOf('out-missing');
  const resolve = () => { throw notFound(); };
  assert.throws(() => copyPdfjs(out, { resolve }), (err) => {
    assert.match(err.message, /^PDF\.js: the package pdfjs-dist is not installed, but the reader asks for /);
    assert.ok(err.message.includes(PDFJS_VERSION) && err.message.includes('npm ci'));
    return true;
  });
  assert.deepEqual(readdirSync(join(out, '_astro')), []);
  const other = new Error('disk');
  assert.throws(() => copyPdfjs(out, { resolve: () => { throw other; } }), (err) => err === other, 'any other failure is passed on as it is');
});

test('the copy of a whole package: the folder, and no folder beside it', () => {
  const out = outOf('out-whole');
  writeTree(join(out, PDFJS_DIR), { 'stale.txt': 'from an earlier run' });
  copyPdfjs(out, { resolve: fakePackages('pkg-whole') });
  assert.deepEqual(readdirSync(join(out, '_astro')), [FOLDER]);
  assert.deepEqual(filesOf(join(out, PDFJS_DIR)),
    ['LICENSE', 'LICENSE-core-js.txt', 'cmaps/a.bcmap', 'iccs/a.icc', 'pdf.min.mjs', 'pdf.worker.min.mjs', 'standard_fonts/a.pfb', 'wasm/a.wasm']);
  assert.equal(readFileSync(join(out, PDFJS_DIR, 'LICENSE-core-js.txt'), 'utf8'), 'the licence of core-js');
});

test('🔴 core-js of another version than the scripts contain: a clear refusal, and nothing written', () => {
  const refused = (name, io, message) => {
    const out = outOf(`out-${name}`);
    assert.throws(() => copyPdfjs(out, { resolve: fakePackages(`pkg-${name}`, io) }), (err) => {
      assert.match(err.message, message);
      return true;
    });
    assert.deepEqual(readdirSync(join(out, '_astro')), []);
  };
  refused('core-other', { coreJs: '1.2.4' }, /^PDF\.js: core-js 1\.2\.4 is installed, but the scripts contain core-js 1\.2\.3\. .*npm ci/);
  refused('core-worker', { worker: '1.2.4' }, /^PDF\.js: core-js 1\.2\.3 is installed, but the scripts contain core-js 1\.2\.3 and 1\.2\.4\. /);
  refused('core-unsaid', { worker: '' }, /^PDF\.js: pdf\.worker\.min\.mjs does not say which core-js it contains/);
});

test('🔴 no installed core-js: a clear refusal, and nothing written', () => {
  const out = outOf('out-core-missing');
  assert.throws(() => copyPdfjs(out, { resolve: fakePackages('pkg-core-missing', { coreJs: null }) }), (err) => {
    assert.match(err.message, /^PDF\.js: the package core-js is not installed, .* contain core-js 1\.2\.3\. .*npm ci/);
    return true;
  });
  assert.deepEqual(readdirSync(join(out, '_astro')), []);
});

test('🔴 a copy that fails half-way: the build step throws and no folder is left', () => {
  const site = writeTree(join(work, 'site-half'), { 'pagetile/a.book.md': PDF_BOOK });
  const out = outOf('out-half');
  const resolve = fakePackages('pkg-half');
  let copied = 0;
  const boom = new Error('ENOSPC: no space left on device');
  const fs = { ...nodeFs, cpSync: (...args) => { if (++copied === 3) throw boom; return nodeFs.cpSync(...args); } };
  const { hooks } = pdfjsPass({ resolve, fs });
  hooks['astro:config:done']({ config: { root: pathToFileURL(`${site}/`) } });
  assert.throws(() => hooks['astro:build:done']({ dir: pathToFileURL(`${out}/`) }), (err) => err === boom);
  assert.equal(copied, 3, 'two folders were copied before the failure');
  assert.equal(existsSync(join(out, PDFJS_DIR)), false, 'no versioned folder');
  assert.deepEqual(readdirSync(join(out, '_astro')), [], 'and nothing beside it');
});

if (!existsSync(join(ASTRO, 'node_modules'))) {
  console.log(`  · pdfjs-delivery END-TO-END SKIPPED — no ${RENDERER_SUBPATH}/node_modules (run npm install there)`);
} else {
  const build = (name, bookText) => {
    const dir = writeTree(join(work, name), {
      'ir/_site.md': '---\nbrand: Book Test\nlang: en\n---\n',
      'ir/home.md': '---\nsitetile-page: home\ntitle: Home\n---\n\n## Home\n%% sitetile: prose %%\n\nHello.\n',
      'books/main.book.md': bookText,
      'assets/field-notes.pdf': '%PDF-1.4\n%%EOF\n',
    });
    const out = join(dir, 'out');
    const r = spawnSync(process.execPath, [join(ENGINE, 'packages/build/cli.mjs'), join(dir, 'ir'), out,
      '--assets', join(dir, 'assets'), '--pagetile', join(dir, 'books'), '--site-url', 'https://book.example', '--engine', ENGINE], { encoding: 'utf8' });
    assert.equal(r.status, 0, `the build failed:\n${`${r.stdout}\n${r.stderr}`.slice(-1500)}`);
    return out;
  };
  // Texts the library and the worker keep when they are minified or bundled, whatever the file is called.
  const MARKS = ['No "GlobalWorkerOptions.workerSrc" specified', 'Invalid PDF structure', 'pdfjsVersion'];
  const pdfjsIn = (out) => filesOf(out).filter((rel) => /pdf[._-]?js|pdf\.worker|\.bcmap$|\.pfb$/i.test(rel)
    || MARKS.some((m) => readFileSync(join(out, rel)).includes(m)));

  test('🔴 a comic-only site gets no PDF.js file', () => {
    const out = build('comic', COMIC);
    assert.ok(existsSync(join(out, 'preview/one/index.html')) || filesOf(out).some((f) => /^preview\/[^/]+\/index\.html$/.test(f)), 'the comic has its reader page');
    assert.deepEqual(pdfjsIn(out), []);
  });

  test('a site with a PDF book gets the versioned folder: library, worker, resources, licences', () => {
    const out = build('pdf', PDF_BOOK);
    const under = `${PDFJS_DIR}/`;
    assert.ok(PDFJS_DIR.endsWith(`-${PDFJS_VERSION}`));
    for (const rel of pdfjsIn(out)) assert.ok(rel.startsWith(under), `${rel} is outside ${under}`);
    const text = (url) => readFileSync(join(out, url), 'utf8');
    assert.ok(text(PDFJS_LIBRARY_URL).includes(`pdfjsVersion = ${PDFJS_VERSION}`), 'the library is the pinned version');
    assert.ok(text(PDFJS_WORKER_URL).includes(`pdfjsVersion = ${PDFJS_VERSION}`), 'the worker is the same version');
    const got = filesOf(join(out, PDFJS_DIR));
    for (const rel of ['LICENSE', 'cmaps/LICENSE', 'cmaps/UniCNS-UTF16-H.bcmap', 'cmaps/UniJIS-UTF16-H.bcmap',
      'iccs/LICENSE', 'standard_fonts/LICENSE_FOXIT', 'standard_fonts/LICENSE_LIBERATION', 'standard_fonts/LiberationSans-Regular.ttf',
      'wasm/openjpeg.wasm', 'wasm/openjpeg_nowasm_fallback.js', 'wasm/LICENSE_OPENJPEG',
      'wasm/jbig2.wasm', 'wasm/jbig2_nowasm_fallback.js', 'wasm/LICENSE_JBIG2', 'wasm/qcms_bg.wasm', 'wasm/LICENSE_QCMS']) {
      assert.ok(got.includes(rel), `${rel} is copied`);
    }
    assert.ok(readFileSync(join(out, PDFJS_DIR, 'LICENSE-core-js.txt')).equals(readFileSync(join(ASTRO, 'node_modules/core-js/LICENSE'))),
      'the licence of core-js, which is inside the two scripts, byte for byte');
    for (const url of Object.values(PDFJS_RESOURCE_URLS)) {
      assert.match(url, /^\/.*\/$/, 'PDF.js wants the trailing slash');
      assert.ok(existsSync(join(out, url)), `${url} exists`);
    }
    assert.deepEqual(got.filter((f) => /quickjs|sandbox|\.map$/i.test(f)), [], 'nothing the reader never loads');
  });
}
