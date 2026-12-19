// The files a site-runtime release contains: one entry per script the renderer emits today that
// reads NO per-site value. Each entry is built from the source the renderer already uses — the same
// module file Astro bundles, or the same text constant the layout inlines — so the runtime and the
// inline copy cannot be two implementations. The three inline texts that exist only inside .astro
// files are copied to ./src and held identical to their originals by build.test.mjs.
//
// An entry is one of:
//   { name, kind: 'module',  file }                    an existing module, bundled as it is
//   { name, kind: 'module',  contents, resolveDir }    a few lines of glue, bundled with what it imports
//   { name, kind: 'classic', text }                    a parser-blocking script, written as it is
//
// `row` is the row of reef#4008's sizing table (TILE-SIZING.md section 1) the entry stands for.
//
// NOT HERE YET, on purpose:
//   · youtube-line.js, blog-archive.js and pagetile-reader.js: each assigns a `src` property — an
//     iframe's (the YouTube swap), an <img>'s (the reader's page faces, flow-view.js's cover) and a
//     plain attribute object's (packages/emit/card-img.mjs, which blog-archive bundles). The runtime
//     scan refuses `.src =` on anything, by design, because minified code cannot show which element
//     it is. Shipping them needs scan exceptions beyond the one sized for the bubble loader, or a
//     rewrite of the sources; neither is this package's decision to make.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ANNOUNCE_GUARD_SCRIPT } from '../sitetile/astro/src/lib/announce.mjs';
import { INBOX_FORM_SCRIPT } from '../sitetile/inbox-form-script.js';
import { inboxFormModule, bubbleLoaderModule, headScript } from './glue.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ASTRO = path.join(HERE, '../sitetile/astro');
const SRC_PACKAGES = path.join(ASTRO, 'src/packages');
const CORALS = path.join(HERE, '../dynamic-corals');

const pkg = (dir, file = `${dir}.js`) => path.join(SRC_PACKAGES, dir, file);
const coral = (name) => path.join(CORALS, name, `${name}-client.mjs`);

export const ENTRIES = Object.freeze([
  // before first paint, in <head> right after #rf-site-data: a classic script, never a module
  { row: 4, name: 'head.js', kind: 'classic', text: headScript() },
  // before first paint, at the card's own position: a classic script, never a module
  { row: 9, name: 'announce-guard.js', kind: 'classic', text: ANNOUNCE_GUARD_SCRIPT },

  { row: 8, name: 'preload-release.js', kind: 'module', file: path.join(HERE, 'src/preload-release.js') },
  { row: 10, name: 'hero-parallax.js', kind: 'module', file: coral('hero-parallax') },
  { row: 12, name: 'carousel.js', kind: 'module', file: coral('carousel') },
  { row: 12, name: 'carousel-hero.js', kind: 'module', file: coral('carousel-hero') },
  { row: 25, name: 'grid-masonry.js', kind: 'module', file: coral('grid-masonry') },
  { row: 25, name: 'grid-filter.js', kind: 'module', file: coral('grid-filter') },
  { row: 13, name: 'inbox-form.js', kind: 'module', contents: inboxFormModule(INBOX_FORM_SCRIPT), resolveDir: HERE },
  { row: 14, name: 'inbox-bubble-loader.js', kind: 'module', contents: bubbleLoaderModule(), resolveDir: path.join(ASTRO, 'src/lib') },
  { row: 16, name: 'bleedblend.js', kind: 'module', file: pkg('bleedblend', 'auto.mjs') },
  { row: 17, name: 'announce-card.js', kind: 'module', file: pkg('announce-card') },
  // an npm dependency of the renderer: whatever version its lockfile resolves, exactly as Astro bundles it
  { row: 17, name: 'locale-banner.js', kind: 'module', contents: "import '@cvernet/signet/locale-banner.js';\n", resolveDir: ASTRO },
  { row: 17, name: 'theme-toggle.js', kind: 'module', file: pkg('theme-toggle') },
  { row: 17, name: 'blog-search.js', kind: 'module', file: pkg('blog-search') },
  { row: 3, name: 'canonical-redirect.js', kind: 'module', file: path.join(HERE, 'src/canonical-redirect.js') },
  { row: 17, name: 'header-actions.js', kind: 'module', file: pkg('header-actions') },
  { row: 17, name: 'header-actions-cart.js', kind: 'module', file: pkg('header-actions', 'header-actions-cart.js') },
  { row: 17, name: 'appbar.js', kind: 'module', file: pkg('appbar') },
  { row: 17, name: 'header-overlay.js', kind: 'module', file: pkg('header-overlay') },
  { row: 20, name: 'age-gate.js', kind: 'module', file: path.join(HERE, 'src/age-gate.js') },
  { row: 21, name: 'language-chooser.js', kind: 'module', file: path.join(HERE, 'src/language-chooser.js') },
  { row: 22, name: 'preview-gate.js', kind: 'module', file: path.join(HERE, 'src/preview-gate.js') },
  { row: 24, name: 'label-filter.js', kind: 'module', file: path.join(HERE, 'src/label-filter.js') },
]);
