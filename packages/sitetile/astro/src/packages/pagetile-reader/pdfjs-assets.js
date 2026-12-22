// Where a PDF book's reader finds PDF.js. Pure: no DOM, no node, safe in a browser bundle.
//
// PDF.js is not bundled. pdfjs-pass.mjs copies it into the build output, and only when the site has
// a PDF book; the reader loads it from these addresses at run time. A plain `import('pdfjs-dist')`
// would make the bundler write PDF.js chunks into every site's output, whether a page uses them or
// not, so nothing under src/ may import the package.
//
// The folder carries the version, so an address always means the same bytes. PDFJS_VERSION is the
// version pinned in package.json; the pass refuses to copy any other.
export const PDFJS_VERSION = '6.5.438';

/** The folder in the build output, relative to its root. Under _astro/ because, like everything
 *  there, it is the renderer's own and never changes at a given address. */
export const PDFJS_DIR = `_astro/pdfjs-${PDFJS_VERSION}`;

const at = (path) => `/${PDFJS_DIR}/${path}`;

/** The module to `import()`. In a script the bundler reads, import it through a variable or with
 *  `@vite-ignore`: it is a file of the output, not a module of the source. */
export const PDFJS_LIBRARY_URL = at('pdf.min.mjs');
/** `GlobalWorkerOptions.workerSrc`. */
export const PDFJS_WORKER_URL = at('pdf.worker.min.mjs');
/** The resource options of `getDocument`. PDF.js requires the trailing slash on each. */
export const PDFJS_RESOURCE_URLS = Object.freeze({
  cMapUrl: at('cmaps/'),
  iccUrl: at('iccs/'),
  standardFontDataUrl: at('standard_fonts/'),
  wasmUrl: at('wasm/'),
});
