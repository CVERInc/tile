import { defineConfig } from 'astro/config';
import { fileURLToPath } from 'node:url';
import { noPublicCopyPlugin, publicAfterBuild } from './public-dir.mjs';
// Files held in a separate file store: their pointers in public/ are checked before the build, and
// the address of each is kept free of a generated file after it.
import { storedFilesPass } from './stored-files-pass.mjs';

// sitetile's Astro renderer. Static output, zero UNACCOUNTED client JS (native View Transitions are
// pure CSS; the only client JS is the self-gating PE set the smoke's allowlist names — see SiteLayout). The model layer (site-core.js) is aliased as `@sitetile` so the
// per-type components share ONE source of truth with the reference renderer + the test suite.
import { reefComponentsLayer } from './reef-components-layer.mjs';
// The build owns dist/_headers: the site's own rules first, then `/*.svg` as an attachment.
import { svgAttachmentHeaders } from './svg-attachment-headers.mjs';
// One 404.html per declared locale (reef#2112): `<loc>/404/index.html` → `<loc>/404.html`,
// because Cloudflare Pages reads a locale's 404 only at that path and Astro only writes the ROOT
// 404 as a bare file. Here, not in packages/build: production runs a plain `npx astro build`.
import { locale404Pages } from './locale-404.mjs';
// reef#2554: noindex is decided over the files the build wrote — each page's robots meta and
// sitemap.xml — after locale-404 has put every file where it will be served.
import { noindexPass } from './noindex-pass.mjs';
// reef#2874: the markdown twins of generated list routes (blog index, archives, their pages, the
// language chooser), written over the files the build wrote and added to the worker's route map.
import { agentListTwins } from './agent-list-twins.mjs';
// The files a members-only post shows join it in the members-only list, over the files the build
// wrote. Last, so every other pass has written its files; off unless REEF_MEMBERS_FILES=1.
import { membersFilesPass } from './members-files-pass.mjs';
// A circle stays a circle under `corner: squircle`. The squircle rule in site.css names classes, so
// a class that is also a full radius somewhere (the round hero image: `.st-hero .st-figure .st-img`
// at 50%) was drawn as a rounded square in Chromium. signet's plugin reads the stylesheet at build
// time and adds `corner-shape: round` beside every full `border-radius`, so there is no list to keep.
import roundCorners from '@cvernet/signet/postcss-round-corners';
// SCRIPT_BASE names a separate origin for the renderer's own scripts (see the module). It is read
// here, before any page is rendered, so that a value that is neither empty nor exactly
// `https://<host>/corals` stops the build before a page is rendered instead of being taken as off.
// This call is the process's ONE read of the setting: its outcome is kept, and every later
// `scriptBase()` / `runtimeSrc()` in this build answers from it, whatever `process.env` says by then.
import { scriptBase } from './src/lib/script-base.mjs';
// With SCRIPT_BASE set, the inline script an inbox form section carries is taken out of the built
// pages and replaced by the runtime's module tag (see the module). Unset, the pass does nothing.
// Before the list twins and the members-files pass, which stay the last two (the latter wants every
// other pass to have written its files; members-files-pass.test.mjs pins that order).
import { scriptBasePass } from './script-base-pass.mjs';
// PDF.js, copied into the output only when the site's book is a PDF (see the module). It must not be
// imported by a page: the bundler would then write it into every site's output.
import { pdfjsPass } from './pdfjs-pass.mjs';

scriptBase();

// Default: Vite copies public/ as usual. SITETILE_LINK_PUBLIC=1 opts into hard links
// for regular files and preserves symlinks without following them. Use only when the
// caller removes/restores the staged public/ after building, before consuming dist/.
// Until then, output writers must replace files atomically to protect public/.
const linkPublic = process.env.SITETILE_LINK_PUBLIC === '1';

export default defineConfig({
  integrations: [publicAfterBuild(linkPublic), storedFilesPass(), svgAttachmentHeaders(), locale404Pages(), noindexPass(), scriptBasePass(), pdfjsPass(), agentListTwins(), membersFilesPass()],
  // Absolute-URL base for the site being rendered. Lingo emits ABSOLUTE hreflang/canonical
  // from this (a real <head> uses absolute URLs). Per-build overridable via SITE_URL so the ONE
  // renderer stays general across sites; the fallback is a placeholder, never a real host — a
  // build that forgets SITE_URL should be obviously wrong, not quietly somebody else's domain.
  site: process.env.SITE_URL || 'https://example.com',
  output: 'static',
  compressHTML: true,
  vite: {
    plugins: [reefComponentsLayer(), noPublicCopyPlugin(linkPublic)],
    css: { postcss: { plugins: [roundCorners()] } },
    resolve: {
      alias: {
        '@sitetile': fileURLToPath(new URL('../site-core.js', import.meta.url)),
        // REEF with PWA — the shared, framework-agnostic manifest model (root packages/pwa,
        // also consumed by cardtile). Same out-of-dir alias pattern as @sitetile.
        '@pwa': fileURLToPath(new URL('../../pwa/pwa-core.mjs', import.meta.url)),
        // The site icon set (favicon / apple-touch-icon) — pure model, zero deps, shared by the
        // three icon routes AND by SiteLayout's <head>, so the files and the links that name them
        // cannot disagree. Same out-of-dir alias pattern as @sitetile / @pwa.
        '@icons': fileURLToPath(new URL('../icon-core.mjs', import.meta.url)),
        // The shared section emitter (tile-lab#52) — pure `(section, params, ctx) → HTML`, which
        // the section components call through set:html. Same out-of-dir alias pattern.
        '@emit': fileURLToPath(new URL('../../emit', import.meta.url)),
      },
    },
  },
});
