// PDF.js for a site whose book is a PDF, copied into the build output after the build.
//
// A site without a PDF book gets no PDF.js file at all. That is why this is a copy and not an
// import: the bundler writes a chunk for every `import()` it can see, on every site, whether or not
// a page of that site reaches it, and PDF.js with its worker is about 1.9 MB.
//
// The book is the one the reader shows: the first pagetile/*.book.md by name (the route's glob, and
// loadFirstReaderBook). It counts when book-core accepts its `source: pdf` and `file:`; a book whose
// `file:` is missing or refused has nothing for PDF.js to open. Whether the PDF itself is in the
// output is not asked: the reader says "not found" by itself, and it needs PDF.js to do so.
//
// What is copied, to the folder src/packages/pagetile-reader/pdfjs-assets.js names:
//   • the library and its worker, from the package's `legacy/` build. The default build calls
//     functions only the newest browsers have (Map.getOrInsertComputed, Math.sumPrecise,
//     Promise.try) and stops at once where they are missing; legacy/ is the same code with them
//     filled in;
//   • cmaps/ (CJK text without embedded fonts), standard_fonts/, iccs/ (CMYK colour);
//   • wasm/, the image decoders (JPEG 2000, JBIG2, colour profiles) and their JavaScript fallbacks,
//     but not QuickJS, which only runs scripts found inside a PDF;
//   • every licence file that comes with those;
//   • LICENSE-core-js.txt: the legacy/ scripts contain parts of core-js, and pdfjs-dist does not carry
//     its licence text. It is the LICENSE of the core-js package, a dev dependency for this one file,
//     which has to be the version the scripts contain.
import * as nodeFs from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseBook, pdfSource } from '../../pagetile/book-core.js';
import { PDFJS_DIR, PDFJS_VERSION } from './src/packages/pagetile-reader/pdfjs-assets.js';

const FILES = {
  LICENSE: 'LICENSE',
  'legacy/build/pdf.min.mjs': 'pdf.min.mjs',
  'legacy/build/pdf.worker.min.mjs': 'pdf.worker.min.mjs',
};
const FOLDERS = ['cmaps', 'iccs', 'standard_fonts', 'wasm'];
const SCRIPTING = /^(?:quickjs|LICENSE_(?:PDFJS_)?QUICKJS)/;

/** The path of the PDF the site's book is made of, or '' when its book is not a usable PDF book. */
export function sitePdfFile(bookDir) {
  const { existsSync, readdirSync, readFileSync, statSync } = nodeFs;
  if (!existsSync(bookDir)) return '';
  // Files only, as the route's glob: a folder with a book's name is not a book.
  const isFile = (n) => statSync(join(bookDir, n), { throwIfNoEntry: false })?.isFile() === true;
  const first = readdirSync(bookDir).filter((n) => n.endsWith('.book.md') && !n.startsWith('.') && isFile(n)).sort()[0];
  if (!first) return '';
  return pdfSource(parseBook(readFileSync(join(bookDir, first), 'utf8')))?.file || '';
}

const REPAIR = 'Run npm ci in the renderer, or change PDFJS_VERSION in pdfjs-assets.js together with package.json.';
const CORE_JS_REPAIR = 'Run npm ci in the renderer with its dev dependencies, or pin core-js in package.json to the version the scripts contain.';
const CORE_JS_LICENSE = 'LICENSE-core-js.txt';
// The record core-js keeps of itself, as the minified scripts have it: {version:"1.2.3",mode:…,copyright:…}
const CORE_JS_RECORD = /\bversion:\s*["']([^"']+)["'],\s*mode:/g;

/** The path of an installed package's package.json; `missing` is the message when there is none. */
function manifestOf(resolve, name, missing) {
  try {
    return resolve(`${name}/package.json`);
  } catch (err) {
    if (err?.code !== 'MODULE_NOT_FOUND') throw err;
    throw new Error(missing, { cause: err });
  }
}

/** The path of the core-js licence, once the installed core-js is the one inside each of `scripts`. */
function coreJsLicense(scripts, { resolve, fs }) {
  const embedded = new Set();
  for (const script of scripts) {
    const found = [...fs.readFileSync(script, 'utf8').matchAll(CORE_JS_RECORD)].map((m) => m[1]);
    if (!found.length) throw new Error(`PDF.js: ${basename(script)} does not say which core-js it contains, so its licence cannot be matched.`);
    for (const v of found) embedded.add(v);
  }
  const wanted = [...embedded].join(' and ');
  const manifest = manifestOf(resolve, 'core-js',
    `PDF.js: the package core-js is not installed, but its licence has to go with the scripts, which contain core-js ${wanted}. ${CORE_JS_REPAIR}`);
  const { version } = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  if (version !== wanted) {
    throw new Error(`PDF.js: core-js ${version} is installed, but the scripts contain core-js ${wanted}. ${CORE_JS_REPAIR}`);
  }
  return join(dirname(manifest), 'LICENSE');
}

/**
 * Copy PDF.js into `<outDir>/<PDFJS_DIR>/`.
 *
 * The files go to a folder beside it first, and that folder takes the name only when every file is
 * there: a copy that fails leaves nothing at an address the reader loads from.
 *
 * `resolve` and `fs` are the installed packages and the disk; a test passes its own.
 */
export function copyPdfjs(outDir, { resolve = createRequire(import.meta.url).resolve, fs = nodeFs } = {}) {
  const manifest = manifestOf(resolve, 'pdfjs-dist',
    `PDF.js: the package pdfjs-dist is not installed, but the reader asks for ${PDFJS_VERSION}. ${REPAIR}`);
  const { version } = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  if (version !== PDFJS_VERSION) {
    throw new Error(`PDF.js: version ${version} is installed, but the reader asks for ${PDFJS_VERSION}. ${REPAIR}`);
  }
  const from = dirname(manifest);
  const license = coreJsLicense(Object.keys(FILES).filter((src) => src.endsWith('.mjs')).map((src) => join(from, src)), { resolve, fs });
  const to = join(outDir, PDFJS_DIR);
  const staging = `${to}.incomplete`;
  fs.rmSync(staging, { recursive: true, force: true });
  try {
    fs.mkdirSync(staging, { recursive: true });
    for (const [src, name] of Object.entries(FILES)) fs.copyFileSync(join(from, src), join(staging, name));
    fs.copyFileSync(license, join(staging, CORE_JS_LICENSE));
    for (const folder of FOLDERS) {
      fs.cpSync(join(from, folder), join(staging, folder), { recursive: true, filter: (src) => !SCRIPTING.test(basename(src)) });
    }
    fs.rmSync(to, { recursive: true, force: true });
    fs.renameSync(staging, to);
  } catch (err) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw err;
  }
}

/** Astro integration: runs after the static output is written. `io` is copyPdfjs's, for a test. */
export function pdfjsPass(io) {
  let bookDir;
  return {
    name: 'sitetile-pdfjs',
    hooks: {
      'astro:config:done': ({ config }) => { bookDir = fileURLToPath(new URL('pagetile/', config.root)); },
      'astro:build:done': ({ dir }) => { if (sitePdfFile(bookDir)) copyPdfjs(fileURLToPath(dir), io); },
    },
  };
}
