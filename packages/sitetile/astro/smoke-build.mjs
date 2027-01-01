// smoke-build — re-runnable end-to-end check for the sitetile Astro seam.
// Runs `astro build` on the fixtures (content/home.md — a realistic marketing homepage exercising
// all 5 section types; content/blocks.md — base content blocks; content/markers.md — graduated
// markers the home fixture can't reach: logo hero, block-image figure, whole-cell links;
// content/custom-theme.md — the existing Lilac hand-authored theme) and asserts the rendered output.
// Exits non-zero on any miss.
//   usage: node smoke-build.mjs   (or: npm run smoke)
//
// ISOLATED OUTPUT: builds into dist-smoke/ (gitignored), NEVER dist/ — dist/ is the shared build
// berth that real site builds (recast pipelines pointing this renderer at client content) also
// write to. A smoke that rebuilt dist/ would clobber a sibling session's in-flight site build —
// a shared ruler two workers bend. The smoke owns its own output dir.
//
// JS INVARIANT — zero UNACCOUNTED JS (this file's original wording: "ZERO excess JS"). The
// renderer's doctrine is progressive enhancement: pages are complete server-rendered HTML, and
// the only client JS allowed is the known, self-gating PE set below (each landed with its own
// commit doctrine: opt-in, no-ops when its feature is absent, reduced-motion respected, SEO/AX
// kept). At the invariant's founding (481a7b0) that set was empty, so "zero excess" measured as
// literally zero; the set has since earned members. The sharpened check: every <script> on every
// built page, and every emitted .js chunk, must match a signature in the allowlist — one
// unaccounted script or chunk, or any framework hydration (astro-island), fails the smoke. New
// client JS must be added here CONSCIOUSLY, with its doctrine, or the build goes red.

import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { parse as parseHtml } from 'parse5';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync, readFileSync, readdirSync, rmSync, statSync, existsSync,
  cpSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  checkScriptInventory, writeScriptGolden, scriptByteRanges, GOLDEN_PATH, REGENERATE, REGENERATE_THEN,
  GOLDEN_SWITCH, REFUSED_EXIT, goldenMode, smokeExitCode,
} from './script-inventory.mjs';
import { PLATFORM_RULE, parseRules, writeMergedHeaders } from './svg-attachment-headers.mjs';
import { fileForPath } from './noindex-pass.mjs';
import { bubbleLoaderScript, CORAL_FLOOR } from './src/lib/inbox-bubble-loader.mjs';
import { encodePng, APPLE_TOUCH_PX } from '../icon-core.mjs';
import { PLACEHOLDER_SITE_TITLES } from '../site-core.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const DIST = join(HERE, 'dist-smoke');
const LILAC_SOURCE = join(HERE, '../examples/lilac/theme.css');
const LILAC_STAGED = join(HERE, 'src/themes/lilac.css');

// Every build in this file is a build with SCRIPT_BASE UNSET (src/lib/script-base.mjs): the
// renderer's scripts where they have always been. The builds below inherit this process's
// environment, so a value left in the caller's shell would otherwise decide what this file
// measures — and script-inventory.golden.json is, by definition, the unset build's inventory.
delete process.env.SCRIPT_BASE;
const SCRIPT_GOLDEN_BUILD = { SITE_ID: 'smoke-site', PLATFORM_ORIGIN: 'https://feelreef.com', SCRIPT_BASE: null };

// The regenerate switch (script-inventory.mjs) is settled HERE, before anything is built, staged or
// written: `check` normally, `write` when a person asked for the golden to be rewritten. A value
// that is not `write`, or the switch at all where CI is set, stops the run now. A `write` run can
// never exit 0 — see the end of this file.
let GOLDEN_MODE = 'check';
try { GOLDEN_MODE = goldenMode(process.env); } catch (e) {
  console.error(`❌ sitetile-astro smoke did not run: ${e.message}`);
  process.exit(REFUSED_EXIT);
}

console.log('▸ astro build → dist-smoke/ (themeless + staged Lilac custom-theme fixtures)…');
if (existsSync(LILAC_STAGED)) throw new Error(`refusing to shadow an existing staged theme: ${LILAC_STAGED}`);
copyFileSync(LILAC_SOURCE, LILAC_STAGED);
try {
  execFileSync('npx', ['astro', 'build', '--outDir', DIST], {
    cwd: HERE, stdio: 'inherit',
    env: { ...process.env, SITE_ID: 'smoke-site', PLATFORM_ORIGIN: 'https://feelreef.com' },
  });
} finally {
  rmSync(LILAC_STAGED, { force: true });
}

const html = readFileSync(join(DIST, 'index.html'), 'utf8');
const blocks = readFileSync(join(DIST, 'blocks/index.html'), 'utf8');
const rss = readFileSync(join(DIST, 'rss.xml'), 'utf8');
// forms.md — the `form` coral, which until 2026-08-15 had no rendering test of
// any kind. Two sections: one wired to an inbox, one deliberately not.
const forms = readFileSync(join(DIST, 'forms/index.html'), 'utf8');
// form-thanks.md — its own fixture, not folded into forms.md: several of
// forms.md's own checks count/position-match against an EXACT, fixed number of `<form>`s and
// `action=inbox` sections on that page (e.g. "exactly once", `lastIndexOf`) — adding a `thanks=`
// section there would silently change what those checks are counting. Isolated the same way
// scheme-check.md is its own page rather than a new section bolted onto an existing fixture.
const formThanks = readFileSync(join(DIST, 'form-thanks/index.html'), 'utf8');
// R1-P3-5 (adversarial review, round 1): the `zh-tw` override of this same fixture, SAME
// `thanks=/form-thanks-landing` as the base-locale page — the one page in this repo whose sole
// purpose is pinning the return_to/thanks_to locale asymmetry below.
const formThanksZh = readFileSync(join(DIST, 'zh-tw/form-thanks/index.html'), 'utf8');
// a built post page by slug — walks DIST itself rather than borrowing the script audit's list,
// which is built later in the file (and is that function's local).
const findPost = (slug) => {
  const hits = [];
  (function walk(dir) {
    for (const e of readdirSync(dir)) {
      const f = join(dir, e);
      if (statSync(f).isDirectory()) walk(f);
      else if (e === 'index.html' && dir.endsWith('/' + slug)) hits.push(f);
    }
  })(DIST);
  return hits.length ? readFileSync(hits[0], 'utf8') : '';
};
const signedPost = findPost('a-signed-post');
const unsignedPost = findPost('an-unsigned-post');
const markers = readFileSync(join(DIST, 'markers/index.html'), 'utf8');
const outwardLinks = readFileSync(join(DIST, 'outward-links/index.html'), 'utf8');
const customThemeBuilt = readFileSync(join(DIST, 'custom-theme/index.html'), 'utf8');
const localeExcept = readFileSync(join(DIST, 'zh-tw/blocks/index.html'), 'utf8');
// Lingo × Blog category/tag archive fixture (blog/{a-signed,an-unsigned}-post.md carry
// `categories: ["press"]`; their zh-TW translations, blog/zh-tw/*.md, carry none and inherit it
// by slug). Proves the gap confirmed live on a customer's site 2026-09-02: the base-locale-only
// /category & /tag archives, and the site-wide links that pointed at them regardless of which
// locale was rendering.
const devlogIndex = readFileSync(join(DIST, 'devlog/index.html'), 'utf8');
const zhDevlogIndex = readFileSync(join(DIST, 'zh-tw/devlog/index.html'), 'utf8');
const categoryPress = readFileSync(join(DIST, 'category/press/index.html'), 'utf8');
const zhCategoryPress = readFileSync(join(DIST, 'zh-tw/category/press/index.html'), 'utf8');
const tagFixture = readFileSync(join(DIST, 'tag/fixture/index.html'), 'utf8');
const zhTagFixture = readFileSync(join(DIST, 'zh-tw/tag/fixture/index.html'), 'utf8');
const sitemapXml = readFileSync(join(DIST, 'sitemap.xml'), 'utf8');
// reef#2554 — the noindex fixtures (content/noindex-*.md, content/form-thanks-landing.md).
const noindexPage = (p) => readFileSync(join(DIST, p, 'index.html'), 'utf8');
const ROBOTS_NOINDEX = '<meta name="robots" content="noindex">';
const inSitemap = (p) => sitemapXml.includes(`<loc>https://example.com/${p}/</loc>`);
const siteOff = readFileSync(join(DIST, 'ko-kr/index.html'), 'utf8');
// round 4 (R3-P2-2): scheme-check.md — the hostile fixture the Astro half of the escape-link-
// destinations fix never had. See its own file header for what each slot exercises; the checks
// below live near the icon/JS-accounting checks further down, grouped under their own heading.
const schemeCheck = readFileSync(join(DIST, 'scheme-check/index.html'), 'utf8');
// Safe negative-control seam: mutate only the HTML held by this test process, never source/output.
const customTheme = process.env.SITETILE_SMOKE_REMOVE_CUSTOM_MARKER === '1'
  ? customThemeBuilt.replace(/\sdata-theme-custom(?:="")?/, '')
  : customThemeBuilt;

// -- non-production PLATFORM_ORIGIN: regression coverage for the Inbox transport seam (2026-09-12:
// a generated site on a non-production deployment rendered its Inbox bubble pointing at PRODUCTION). Every build above
// supplies PLATFORM_ORIGIN: 'https://feelreef.com' — the renderer's OWN default — so a regression
// back to that default would be invisible to this file. PLATFORM_ORIGIN is a build-wide env var
// (SiteLayout.astro reads process.env.PLATFORM_ORIGIN once, not per page), so exercising a
// different value needs its own build, not a second read of DIST above.
//
// Reuses the SAME content/src as the primary build — unlike buildHostileBlogFixture() below, this
// needs no different SITE-LEVEL frontmatter, so a full rsync'd sibling tree would be wasted cost;
// only the env differs.
//
// MUST NOT nest inside dist-smoke/ (not just a gitignore convenience — a real invariant two other
// audits in this file depend on): auditScripts() walks DIST recursively to build `pages`, "every
// page THIS build produced", and siteWideSchemeHits(DIST, pages, …) explicitly reuses that same
// list as its own comment says, "one source of 'every page this build produced', not a second one
// that can drift from it". dist-smoke/ must therefore contain EXACTLY one build's output at a
// time — a second build nested inside it silently doubles `pages`, which happened to still pass
// today only because the script allowlist below is host-agnostic, but would have wrongly doubled
// any per-build page-count/uniqueness assertion. So this follows buildHostileBlogFixture()'s own
// convention below: a SIBLING directory outside dist-smoke/ (own .gitignore entry, next to
// packages/sitetile/.smoke-hostile-blog/), not a subdirectory of it. SITE_ID stays 'smoke-site' —
// home.md is on by default (not one of _site.md's inbox-bubble-except pages) — so the bubble
// actually renders; see the positive-control check below.
console.log('▸ astro build → .smoke-nonprod-origin/ (PLATFORM_ORIGIN=https://smoke-nonprod.example — Inbox transport regression coverage)…');
const DIST_NONPROD_ORIGIN = join(HERE, '..', '.smoke-nonprod-origin');
execFileSync('npx', ['astro', 'build', '--outDir', DIST_NONPROD_ORIGIN], {
  cwd: HERE, stdio: 'inherit',
  env: { ...process.env, SITE_ID: 'smoke-site', PLATFORM_ORIGIN: 'https://smoke-nonprod.example' },
});
const nonProdHome = readFileSync(join(DIST_NONPROD_ORIGIN, 'index.html'), 'utf8');

/** The inline bubble loader on a built page, checked as the browser will get it (reef#1921). */
function builtLoaderOk(page, src) {
  // The script opens with the coral floor it needs (reef#1921 round 3) — what a site's HTML is
  // searched for before the coral is rolled back.
  const open = `<script type="module">/*inbox-bubble>=${CORAL_FLOOR}*/(function bubbleLoader(`;
  const at = page.indexOf(open);
  if (at < 0) return false;
  const code = page.slice(at + '<script type="module">'.length, page.indexOf('</script>', at));
  try { new Function(code); } catch { return false; }
  return code.endsWith(`)(${JSON.stringify(src)},window);`) && /\bimport\(src\)/.test(code)
    && !/__vite|__import|require\(/.test(code)
    && code.length <= bubbleLoaderScript(src).length + 256;
}

const occIn = (s, str) => (s.match(new RegExp(str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length;
const occ = (s) => occIn(html, s);

// ---- the accounted client-JS set (signature → the doctrine that earned it) ----
// header-overlay  13896b8: transparent header solidifies past the hero; self-gates (no hero → no-op)
// parallax        697abd1: layered hero damped parallax; opt-in marker, respects reduced-motion
//                 (tile-lab#52: now the hero-parallax dynamic coral, same code, mount selector)
// pv-gate/resume  1f53aff: preview content-notice gate + resume link (reader is a product feature)
// reader chunk    1f53aff: pagetile Kindle-grade reader (paged/scroll/spread/scrubber)
// ha-toggle       header-actions / nav-mobile a11y polish: Escape-to-close + Enter/Space on the
//                 role="button" toggle labels, and close on a link followed in this tab / a history
//                 step back to the page (open/close itself is a pure CSS checkbox). Self-gates:
//                 no [data-ha-toggle] on the page → no-op. Loads once a site has a nav (mobile
//                 hamburger) or a header-actions drawer — the nav fixture is the first to reach it.
// pkg-runtimes    SiteLayout body-end conditional imports (bleedblend et al) — Astro emits the
//                 chunk even when no fixture page opts in; it must stay UNREFERENCED by fixtures.
const ALLOWED_INLINE = [
  // reef#1921: the inline loader, which names the coral's URL and imports it only where it draws.
  ['site inbox bubble loader', '/corals/inbox-bubble/v0/inbox-bubble.js'],
  ['header-overlay', 'rf-header--overlay'],
  // tile-lab#52: the hero-parallax dynamic coral's client, which Hero.astro bundles into the page;
  // its root selector is the mount the emitter writes.
  ['parallax', 'data-dynamic-coral="hero-parallax"'],
  ['pv-gate', 'pv-notice-ok'],
  ['ha-toggle (nav hamburger / drawer a11y)', 'data-ha-toggle'],
  // 🩸 Both Lingo scripts below had NEVER been through this audit. No fixture set `packages:`, so
  // hasLingo was false in every smoke build and the whole locale path — including its client JS —
  // was a different code path from every real Lingo site. "Zero unaccounted JS" was true of a
  // configuration nobody runs. Verified progressive before admitting them, not assumed:
  //   · the banner ships `hidden` from the server and the script only ever un-hides it, so JS-off
  //     leaves no empty shell (checked against the built markup, because a populated-by-JS box
  //     that renders visible-and-empty is exactly the blank-theme-toggle defect)
  //   · /language renders real <a href="/ja-jp/"> anchors; the script decorates, it does not
  //     create the links
  // Signatures are STRING LITERALS, not identifiers — minification renames locals every build.
  ['signet locale banner (Lingo suggest-your-language)', 'signet-locale-banner-dismiss'],
  ['language chooser (/language route)', '[data-language-link]'],
  // form: action=inbox only. Progressive enhancement over a real POST/GET-less static
  // build — the coral cannot read `?inbox=` at build time, so a tiny script toggles the
  // pre-rendered (server-hidden) status line after a real submit redirects back here. A
  // no-JS visitor still gets a working <form method="post" action="/__reef/inbox">; they
  // just don't see the submitting-state / success-card / inline-retry-error swap in — see
  // Form.astro's file-header note on this script, 2026-09-03 owner ruling.
  ['form inbox status (action=inbox only, self-gating on ?inbox= + AJAX submit)', '[data-inbox-success]'],
  // header-actions cart wiring (round 4's scheme-check.md is the first fixture to opt in via
  // header-actions-cart-guild): strictly opt-in and self-gating (no `.rf-header-actions
  // [data-cart-guild]` on the page → no-op) — see header-actions-cart.js's own file header.
  ['header-actions cart wiring (opt-in on header-actions-cart-guild)', 'dc-square-shop-cart:'],
  // rf-preload guard (round 4's scheme-check.md is the first fixture with ANY toggle-type
  // header-action, e.g. the cart drawer above): gated on `toggleActions.length > 0`
  // (SiteLayout.astro), so a page with only `link`-type header-actions never loads it. Removes
  // the `rf-preload` class after the first paint — a double-rAF, not a `DOMContentLoaded`, so it
  // fires after the drawer/overlay CSS this class suppresses has had a frame to settle.
  ['header-actions preload-flash guard (double-rAF rf-preload removal, gated on any toggle header-action)', 'rf-preload'],
  // carousel scroll-snap wiring (round 4's scheme-check.md is the first fixture to use the
  // `carousel` coral at all — round 2 already named it as untested). Self-gates per instance
  // (`dataset.carInit`) and no-ops with zero `.st-carousel` sections on the page. tile-lab#52: the
  // carousel dynamic coral's client, which Carousel.astro bundles into the page (same code; it now
  // finds the `data-dynamic-coral="carousel"` mount the emitter writes on each section).
  ['carousel prev/next + overflow wiring (per-instance self-gating, zero-op with no .st-carousel)', 'carInit'],
  // YouTube line click-to-play (tile#148, youtube-line-script.js): progressive over a real link —
  // JS-off, the poster IS `<a href="…youtube…">`, so the video still opens; the script only swaps
  // that link for a youtube-nocookie iframe on press. Idempotent per page (window.__stYt), and a
  // no-op with no `a.st-video-yt[data-yt]` on the page.
  ['YouTube line click-to-play (swap the poster link for a youtube-nocookie player on press)', 'a.st-video-yt[data-yt]'],
  // reef#2301 announce card (announce-card.md is the fixture). Only a page whose `announce-until`
  // is still ahead at build draws the card, and only that page carries either script. Progressive:
  // JS-off, the card is plain server markup (text + link) and its × ships `hidden`, so nothing dead
  // is shown. The inline guard removes an expired or dismissed card before first paint (a static
  // page outlives its deadline); the module ticks the countdown, removes the card at the deadline,
  // and unhides/wires the ×. Both carry the dismiss-key literal, so one signature admits both.
  ['announce card (deadline guard + countdown/× module, only on a page with a future announce-until)', 'rf-announce-x:'],
  // reef#2790 installed-app bottom bar (packages/appbar/appbar.js): only on a `packages: pwa` site
  // with a `nav:`, and a no-op unless the page runs as an installed app (display-mode: standalone) —
  // in a browser the bar it would switch on is server-rendered `hidden` and stays so, and the header
  // keeps its nav. JS-off in an app: the bar stays hidden and the header nav stays, so nothing is lost.
  ['installed-app bottom bar (standalone only; pwa + nav sites only)', 'data-st-appbar'],
  // Its switch, inline in <head> so the header never flashes (lib/appbar.mjs APPBAR_HEAD_SCRIPT): an
  // installed app at the mobile breakpoint sets html[data-dc-dock-bar], and nothing else. Same sites only.
  ['installed-app bottom bar switch (<head>, before first paint; pwa + nav sites only)', 'data-dc-dock-bar'],
];
const ALLOWED_CHUNKS = [
  ['pagetile reader', 'ptr-mode:'],
  // reef#2279: the reader's flow half, two lazy chunks Vite emits for reader.js's import() — the
  // flow view (its resume key) and the engine it opens through flow-loader (its heading rule, a regex
  // literal the minifier keeps). Emitted on every pagetile build, FETCHED only on a chapter that has
  // a `kind: flow` page; a fixed chapter never requests either.
  ['pagetile flow reader view (import()ed only for a flow chapter)', 'ptr-flow:'],
  ['pagetile flow engine (import()ed only for a flow chapter)', '^#{1,6}\\s/'],
  ['pkg-runtimes (bleedblend canvas)', 'willReadFrequently'],
  // reef#2790: the appbar switch with the corner dock base it imports (see ALLOWED_INLINE above).
  ['installed-app bottom bar (standalone only; pwa + nav sites only)', 'data-st-appbar'],
  // The blog-archive island (`packages: blog` sites; self-gating on ?tag=/?ym=, rebuilds the list
  // from /search-index.json). It was small enough to be inlined, and so never reached this audit;
  // importing the shared card-image helper (packages/emit/card-img.mjs) took it past Vite's inline
  // limit and it is now its own chunk. Verified progressive: the server-rendered list is the JS-off
  // state, and the island only replaces it when a filter param is present.
  ['blog-archive island (packages: blog sites; self-gating on ?tag=/?ym=)', 'data-bl-copy'],
];

// 🩸 2026-08-08. This audit counted <script> TAGS, and a <script type="application/ld+json"> is
// not script — the HTML spec says a script whose type is not a JS MIME type is a data block the
// browser never executes. So the day structured data landed, eight JSON-LD blocks became
// "unaccounted JS" and the smoke went red on correct output. It stayed red, and because
// scripts/test.sh never ran the smoke, every commit still printed ALL GREEN.
//
// The invariant is "zero unaccounted client JS", not "zero <script> elements". A gate that
// measures the tag instead of the behaviour reports a defect nobody can act on — the only
// available action is to delete correct markup or to stop reading the gate, and we did the second.
//
// Excused by TYPE, never by content: an allowlist of MIME types a browser will not execute. Kept
// as an allowlist so a new type has to be admitted deliberately, and the count is printed so the
// excuse can never grow silently — a gate that quietly skips more each release is not a gate.
const DATA_SCRIPT_TYPES = new Set(['application/ld+json', 'application/json', 'importmap', 'speculationrules']);

/** Does the browser EXECUTE this <script>? Empty/absent type and JS MIME types run; everything
 *  else is data. Per HTML spec the type match is ASCII case-insensitive with surrounding
 *  whitespace stripped. */
function executesAsScript(attrs) {
  const m = /\btype\s*=\s*"([^"]*)"/i.exec(attrs) || /\btype\s*=\s*'([^']*)'/i.exec(attrs);
  if (!m) return true;
  const type = m[1].trim().toLowerCase().split(';')[0];
  if (!type || type === 'module') return true;
  return !DATA_SCRIPT_TYPES.has(type);
}

// every built page's scripts, inline or src-referenced, matched against the allowlist
function auditScripts() {
  const pages = [];
  (function walk(dir) {
    for (const e of readdirSync(dir)) {
      const p = join(dir, e);
      if (statSync(p).isDirectory()) walk(p);
      else if (e.endsWith('.html')) pages.push(p);
    }
  })(DIST);
  const unaccounted = [];
  const dataBlocks = [];
  for (const page of pages) {
    const h = readFileSync(page, 'utf8');
    const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/g;
    let m;
    while ((m = re.exec(h))) {
      if (!executesAsScript(m[1])) { dataBlocks.push(m[1].trim()); continue; }
      const src = /src="([^"]+)"/.exec(m[1]);
      const body = src ? (/^https?:\/\//.test(src[1]) ? src[1] : readFileSync(join(DIST, src[1].replace(/^\//, '')), 'utf8')) : m[2];
      const hit = [...ALLOWED_INLINE, ...ALLOWED_CHUNKS].find(([, sig]) => body.includes(sig));
      if (!hit) unaccounted.push(`${page.slice(DIST.length + 1)}: ${(src ? 'src ' + src[1] + ' → ' : '') + body.trim().slice(0, 70)}`);
    }
  }
  return { pages, unaccounted, dataBlocks };
}

/** Count the scripts on one page that the browser will actually run. */
function executableScripts(h) {
  return [...h.matchAll(/<script\b([^>]*)>/g)].filter((m) => executesAsScript(m[1])).length;
}

function auditChunks() {
  const dir = join(DIST, '_astro');
  const bad = [];
  if (existsSync(dir)) for (const e of readdirSync(dir)) {
    if (!e.endsWith('.js')) continue;
    const body = readFileSync(join(dir, e), 'utf8');
    if (!ALLOWED_CHUNKS.some(([, sig]) => body.includes(sig))) bad.push(e);
  }
  return bad;
}

// all CSS the page actually uses — inline <style> + any external stylesheets Astro extracted
// (Astro inlines small CSS but moves larger bundles to /_astro/*.css; both count).
function allCss() {
  let css = html;
  const dir = join(DIST, '_astro');
  if (existsSync(dir)) for (const e of readdirSync(dir)) if (e.endsWith('.css')) css += readFileSync(join(dir, e), 'utf8');
  return css;
}

const { pages, unaccounted, dataBlocks } = auditScripts();
const badChunks = auditChunks();

// ---- the script inventory golden (script-inventory.mjs; script-inventory.golden.json) ----
// Every <script> on every page of the build above — inline ones by the hash of their exact bytes,
// external ones by src, each with its attributes, in source order — and every script file (.js or
// .mjs) the build wrote, compared with the committed golden. The allowlist audit above answers "is every script one
// we know"; this answers "did any script on any page change at all", which is the question a change
// that claims to leave the output alone has to answer. A red run prints the page and the script.
// To accept a difference ON PURPOSE: run this file with the regenerate switch set to `write`. That
// run writes the golden and exits 3 — it is not a check, because the comparison just below is then
// of the build with itself. Read the golden's diff line by line, commit it with the change that
// caused it, and run again without the switch. (The switch was read at the top; refused under CI.)
if (GOLDEN_MODE === 'write') {
  const wrote = writeScriptGolden(DIST, parseHtml, { build: SCRIPT_GOLDEN_BUILD });
  console.log(`▸ ${GOLDEN_SWITCH}=write: wrote ${GOLDEN_PATH} (${JSON.stringify(wrote)}) — this run will not pass; read the file's diff before committing it`);
}
const scriptGolden = checkScriptInventory(DIST, parseHtml, { build: SCRIPT_GOLDEN_BUILD });

// 🔴 The control: the same check, on a COPY of this build with one byte of one inline script
// changed, must fail and must name that page and that script. Without it, a check that had stopped
// reading the pages would look exactly like a check that passes. The copy lives outside this
// checkout and is removed; neither the build output nor any source file is touched.
function scriptGoldenControl() {
  const copy = mkdtempSync(join(tmpdir(), 'sitetile-script-golden-control-'));
  try {
    cpSync(DIST, copy, { recursive: true });
    const clean = checkScriptInventory(copy, parseHtml, { build: SCRIPT_GOLDEN_BUILD });
    const page = 'index.html';
    const bytes = readFileSync(join(copy, page));
    const ranges = scriptByteRanges(bytes, parseHtml);
    // the last inline script on the home page that the browser runs and that has bytes to change
    const target = ranges.filter((r) => !r.external && r.end > r.start).at(-1);
    if (!target) return { clean, flipped: null, target: null, total: ranges.length };
    const at = target.start + Math.floor((target.end - target.start) / 2);
    bytes[at] ^= 0x01;
    writeFileSync(join(copy, page), bytes);
    const flipped = checkScriptInventory(copy, parseHtml, { build: SCRIPT_GOLDEN_BUILD });
    return { clean, flipped, target, total: ranges.length, page };
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}
const scriptGoldenFlip = scriptGoldenControl();

// ---- the icon set (see packages/sitetile/icon-core.mjs) ----
// The model's own unit tests decode the bytes; what only THIS gate can prove is that a real
// `astro build` emits the three routes as files and that the pages link them. The fixtures set no
// `favicon:`, so what is being built here is the born-valid path: a site that configured nothing.
const distFile = (p) => join(DIST, p.replace(/^\//, ''));
// tile#177: the build's own output listing, as root-relative paths — what a URL in rss.xml is
// checked against. Walked lazily (the icon routes are written by the same build as the pages).
let _distFiles = null;
function distFiles() {
  if (_distFiles) return _distFiles;
  const out = new Set();
  (function walk(dir, rel) {
    for (const e of readdirSync(dir)) {
      const p = join(dir, e);
      if (statSync(p).isDirectory()) walk(p, rel + '/' + e);
      else out.add(rel + '/' + e);
    }
  })(DIST, '');
  return (_distFiles = out);
}
const feedImageUrl = (xml) => (/<image>\s*<url>([^<]+)<\/url>/.exec(xml) || [])[1] || '';
/** every icon href every built page claims — the dead-link gate below reads this. */
function claimedIcons() {
  const claimed = new Set();
  for (const page of pages) {
    const h = readFileSync(page, 'utf8');
    for (const m of h.matchAll(/<link rel="(?:icon|apple-touch-icon)"[^>]*href="([^"]+)"/g)) claimed.add(m[1]);
  }
  return [...claimed];
}

// ---- round 4 (R3-P2-2): the disallowed-scheme sweep over a real built page ----
// The astro smoke builds real pages and audits the emitted HTML/JS — the only gate in this repo
// that does — but until now it had no assertion about link/image/form destinations at all
// (grepped: `javascript:|safeHref|safeSrc|scheme` over this file returned nothing). This is
// that missing assertion, run against content/scheme-check.md (see its own file header for what
// every slot exercises) — and it scans the WHOLE page, so a regression anywhere else on this
// page would be caught here too, not just in the fixture's own named slots.
//
// Anchored to actual TAGS (`<[a-zA-Z][^>]*>`), never the raw page text — a prose sentence that
// QUOTES a disallowed destination (this fixture's own explanatory copy does, deliberately, inside
// a `<span class="st-code">`) sits between `>` and `<`, never inside a tag's attribute list, so
// it cannot forge a false hit the way a plain `.includes('javascript:')` over the whole string
// would (verified below: the fixture's own prose is the ONE surviving `javascript:` substring on
// the page, and it must NOT trip this check for the check to be honest — see the "prose does not
// count" test in the checks list).
const DISALLOWED_SCHEME_RE = /^\s*(javascript:|vbscript:|data:text\/html|data:image\/svg\+xml)/i;
// round 5 (R4-P3-4): the scan used to test the RAW attribute text — a scheme obfuscated by HTML
// entities (`javascript&#58;alert(1)`, the fixture's OWN deliberately-carried payload) or by a
// literal tab/CR/LF inside the scheme name (both defeat a naive substring test and both still
// parse to `javascript:` per the URL spec — the exact reasoning isSafeHref's own header gives for
// entity-decoding before its scheme check) survived the scan silently: "under a gate regression
// the scan would report clean on the very payload the fixture was built to carry." Decoding the
// SAME handful of entities isSafeHref decodes (numeric + the 5 named ones), and stripping the 3
// ASCII whitespace bytes a URL parser strips from a scheme, before the prefix test, closes that —
// this is the SCAN reaching parity with the thing it is scanning FOR, not a new policy.
function schemeLooksDisallowed(v) {
  const s = String(v == null ? '' : v)
    .replace(/&#x([0-9a-fA-F]+);?/g, (m, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch { return m; } })
    .replace(/&#(\d+);?/g, (m, d) => { try { return String.fromCodePoint(parseInt(d, 10)); } catch { return m; } })
    .replace(/&(amp|lt|gt|quot|apos);/g, (m, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e]))
    .replace(/[\t\r\n]/g, '');
  return DISALLOWED_SCHEME_RE.test(s);
}
function disallowedSchemeHits(h) {
  const hits = [];
  // href=/src=/action=/data-cart-href — the literal sinks the R3 sweep grepped for.
  //
  // round 5 (R4-P3-4): the ORIGINAL scan used `exec` once per tag — only the FIRST matching
  // attribute was ever tested, so `<a src="/ok" href="javascript:void(0)">` would have been MISSED
  // (latent: no tag in this renderer's output carries two of these attributes today, but the shape
  // — "an existence check that stops at the first match" — is exactly this file's own review
  // vocabulary). Looped with `/g` so every occurrence in a tag is tested, not just the first.
  const attrRe = /\b(?:href|src|action|data-cart-href)="([^"]*)"/g;
  for (const tag of h.match(/<[a-zA-Z][^>]*>/g) || []) {
    attrRe.lastIndex = 0;
    let am;
    while ((am = attrRe.exec(tag))) if (schemeLooksDisallowed(am[1])) hits.push(tag.slice(0, 160));
    // srcset="…, …" — round 5 (R4-P3-4): a comma-separated list of "<url> <descriptor>"
    // candidates. The old `^`-anchored whole-value test could only ever see a hostile FIRST
    // candidate; a later one needs each candidate split out and tested on its own. (No `srcset`
    // is emitted by this renderer today — latent, same as the /g fix above, closed while here.)
    const sm = /\bsrcset="([^"]*)"/.exec(tag);
    if (sm) for (const cand of sm[1].split(',')) if (schemeLooksDisallowed(cand.trim())) hits.push(tag.slice(0, 160));
    // <meta property=og:image|twitter:image|http-equiv=refresh content="…"> — round 5 (R4-P3-1):
    // a DIFFERENT attribute name than the href/src/action/data-cart-href set above, so it needed
    // its own check, not a widened alternation (a `content=` on a non-meta tag is not a sink).
    if (/^<meta\b/i.test(tag)) {
      const cm = /\bcontent="([^"]*)"/.exec(tag);
      if (cm && schemeLooksDisallowed(cm[1])) hits.push(tag.slice(0, 160));
    }
    // style="…url(…)…" — round 5 (R4-P3-4/R4-P3-6): the hero `bg=`/`enter` sink. Matches whether
    // the URL is quoted (this round's own cssUrlString fix) or bare, so the scan survives its own
    // fix rather than being written to only recognise the pre-fix shape.
    const stm = /\bstyle="([^"]*)"/.exec(tag);
    if (stm) {
      const urlRe = /url\(\s*(['"]?)([^'")]*)/gi;
      let um;
      while ((um = urlRe.exec(stm[1]))) if (schemeLooksDisallowed(um[2])) hits.push(tag.slice(0, 160));
    }
  }
  // Inline <script> assignments to `location`/`location.href`/a bare `.href` — the same DOM-sink
  // class as data-cart-href, checked directly in case a future script reads a different
  // attribute the same unsafe way.
  const scriptRe = /<script\b[^>]*>([\s\S]*?)<\/script>/g;
  let sm2;
  while ((sm2 = scriptRe.exec(h))) {
    const assignRe = /(?:location(?:\.href)?|\.href)\s*=\s*([`'"])((?:(?!\1)[\s\S])*)\1/g;
    let am;
    while ((am = assignRe.exec(sm2[1]))) if (schemeLooksDisallowed(am[2])) hits.push('<script> ' + am[0].slice(0, 160));
  }
  return hits;
}

// round 5 (R4-P2-1): disallowedSchemeHits used to be called on exactly ONE fixture page
// (scheme-check.md) — the gate that exists to prevent recurrence of R4-P1-1's class was
// structurally unable to observe it, because R4-P1-1 lived on the BLOG page family the scan never
// looked at. Runs the same scan over EVERY built HTML page (the same `pages` list auditScripts()
// already walks — one source of "every page this build produced", not a second one that can drift
// from it) plus the non-HTML outputs that carry URLs at all: rss.xml/sitemap.xml (text nodes, not
// HTML attributes — a URL-shaped substring test, not the tag-anchored scan above) and the archive
// island's own client corpus (search-index.json, reef-posts.json — both plain JSON, parsed and
// read as data, not scanned as text, since a JSON string value can legitimately CONTAIN the
// substring "javascript:" — e.g. an excerpt that quotes it — without that being a live sink).
function siteWideSchemeHits(distDir, allPages, rssBody, sitemapBody) {
  const hits = [];
  for (const page of allPages) {
    for (const hit of disallowedSchemeHits(readFileSync(page, 'utf8'))) hits.push(`${page.slice(distDir.length + 1)}: ${hit}`);
  }
  // #31: these two files write `origin + url`, so a value built from a hostile or absolute url
  // does not START with its scheme — it starts with the site's origin (`https://example.com` +
  // `javascript:void(0)`). A scan anchored at `^` could only ever see a value nobody emits, which
  // is why it needed a separate, hand-written `includes('javascript:')` per file to catch
  // R4-P1-1. Unanchored now, plus the concatenation shape itself: an authority holding a colon
  // that is not a port (`https://example.comhttps://old-site.example/…`) is two URLs glued
  // together, whatever the second one's scheme is.
  for (const [label, body, tag] of [['rss.xml', rssBody, 'link'], ['sitemap.xml', sitemapBody, 'loc']]) {
    const re = new RegExp(`<${tag}>([^<]*)</${tag}>`, 'g');
    let m;
    while ((m = re.exec(body || ''))) {
      if (/(javascript:|vbscript:)/i.test(m[1]) || /^\s*[a-z][a-z0-9+.-]*:\/\/[^/?#]*:(?!\d)/i.test(m[1])) {
        hits.push(`${label}: <${tag}>${m[1].slice(0, 160)}`);
      }
    }
  }
  for (const file of ['search-index.json', 'reef-posts.json']) {
    const p = join(distDir, file);
    if (!existsSync(p)) continue;
    let rows;
    try { rows = JSON.parse(readFileSync(p, 'utf8')); } catch { hits.push(`${file}: not valid JSON`); continue; }
    for (const row of Array.isArray(rows) ? rows : []) {
      for (const v of [row.u, row.i, row.url]) if (v != null && /^\s*(javascript:|vbscript:)/i.test(String(v))) hits.push(`${file}: ${JSON.stringify(row).slice(0, 160)}`);
    }
  }
  return hits;
}

// round 5 (R4-P2-1): run the widened, site-wide scan ONCE against the primary build, before the
// `checks` array below (each check just reads this precomputed result — re-running a full-site
// regex sweep per assertion would be wasteful, and the failure list should be printed once, not
// once per assertion that reads it).
const siteWideHits = siteWideSchemeHits(DIST, pages, rss, sitemapXml);

// round 5 (R4-P1-1/R4-P2-1): a SEPARATE, isolated Astro build proving the fix on the fields
// R4-P1-1 actually named — `permalink:`, `blog-url-pattern:`, `blog-path:`, plus the term-archive
// `blog-category-base:`/`blog-tag-base:` this round found were the SAME shape (see blog.mjs's
// categoryBase()/tagBase()). These are SITE-level (`_site.md`) fields, so they cannot be exercised
// as a per-page override the way scheme-check.md's other fields are (page frontmatter overrides
// site frontmatter for THAT page only — these fields apply to the whole blog at once, which is
// the R4-P1-1 finding's own point: "one hostile post poisons other posts' pages, the feed, the
// sitemap and the client corpus"). A second astro build, into its own isolated content/blog/
// fixture and its own outDir, is the only way to exercise that without the hostile config leaking
// onto the primary build's ~130 other assertions.
//
// ---- the icon badge receipts (see packages/sitetile/icon-core.mjs) ----
// P3-1 (round 1 review): getStaticPaths() below and `badgeExpected` further down used to be TWO
// hand-kept lists — the reviewer added two kinds straight to getStaticPaths and the smoke stayed
// 177/177, silent about both new pages, because nothing tied the two together. ONE array now
// drives both: it is serialized straight into the generated page's getStaticPaths() (below) AND
// zipped into `badgeExpected` (further down, where the HTML is actually read) — and the built
// `badge-receipt-*` directory set is asserted to equal `Object.keys(badgeExpected)` exactly, so a
// kind that silently failed to build is caught on the OUTPUT side too, not just the source side.
//   [kind, page-props-meta, [[rel, href, generated-or-null], …] the rendered <head> must equal]
const BADGE_KINDS = [
  ['png', { favicon: '/brand/mark.png' },
    [['icon', '/brand/mark.png', null], ['apple-touch-icon', '/brand/mark.png', null]]],
  ['svg', { favicon: '/brand/mark.svg' },
    [['icon', '/brand/mark.svg', null], ['apple-touch-icon', '/apple-touch-icon.png', 'badge']]],
  ['none', {},
    [['icon', '/favicon.ico', 'badge'], ['icon', '/favicon.svg', 'badge'], ['apple-touch-icon', '/apple-touch-icon.png', 'badge']]],
  // 🔴 P2-2 (round 1 review): this fixture declares `packages: pwa` but never runs
  // gen-icons.sh — there is no real public/apple-touch-icon.png anywhere in this build — so
  // tile's own route really did write the badge at /apple-touch-icon.png. Before the fix this
  // read `null` (hasPwa alone zeroed the flag by path-equality); it must now read `badge`.
  ['pwa-svg', { favicon: '/brand/mark.svg', packages: 'pwa' },
    [['icon', '/brand/mark.svg', null], ['apple-touch-icon', '/apple-touch-icon.png', 'badge']]],
  // P2-2 companion: no mark AND packages: pwa AND (still) no real file backing it — every one of
  // the three canonical links is really written by tile this build, so every one carries the badge.
  ['pwa-without', { packages: 'pwa' },
    [['icon', '/favicon.ico', 'badge'], ['icon', '/favicon.svg', 'badge'], ['apple-touch-icon', '/apple-touch-icon.png', 'badge']]],
];
// The reviewer's collision fixture and the PWA-with-a-real-file fixture BOTH need an actual
// public/apple-touch-icon.png on disk — and public/ is shared site-WIDE, so they cannot live in
// the same build as BADGE_KINDS above (that build's 'none'/'pwa-without' cases depend on there
// being NO real file). They get their own sibling site, buildBadgeCollisionFixture() below.
const BADGE_COLLISION_KINDS = [
  // 🔴 P2-1: the owner names their OWN mark `/apple-touch-icon.png` (no PWA at all) — the exact
  // path our fallback would otherwise occupy. A real file sits there (planted below); neither
  // link may carry the badge, and the icon route must not have overwritten the owner's bytes.
  ['collision', { favicon: '/apple-touch-icon.png' },
    [['icon', '/apple-touch-icon.png', null], ['apple-touch-icon', '/apple-touch-icon.png', null]]],
  // gen-icons.sh genuinely ran this time: no mark, `packages: pwa`, and a real
  // public/apple-touch-icon.png on disk. The two generated favicon links still carry the badge —
  // nothing shadows THOSE paths — but apple-touch-icon must not, and must not be overwritten.
  ['pwa-with-own-png', { packages: 'pwa' },
    [['icon', '/favicon.ico', 'badge'], ['icon', '/favicon.svg', 'badge'], ['apple-touch-icon', '/apple-touch-icon.png', null]]],
];
/** Bytes distinguishable from anything tile could draw (not a valid PNG — nothing here decodes
 *  it): proves "the owner's file survived" apart from "tile clobbered it with a badge". */
const REAL_APPLE_TOUCH_BYTES = 'THIS-IS-THE-OWNERS-REAL-APPLE-TOUCH-ICON-NOT-A-TILE-BADGE\n';
/** A site's own two `_headers` rules, planted in the collision fixture's public/. */
const OWNER_HEADERS = '/*\n  X-Frame-Options: DENY\n\n/blog/*\n  Cache-Control: public, max-age=60\n';
/** tile#177 r2: the collision build's site-level `favicon:` — relative on purpose. */
const OWNER_FAVICON_REL = 'brand/mark.png';

// The fixture directory is rsync'd from THIS `astro/` tree (excluding node_modules/.astro/
// dist-*/the fixture dir itself) rather than hand-duplicated, so it can never silently drift from
// the real component tree; node_modules is a SYMLINK (never copied — same install, no second
// `npm install`, and this build never writes into it) back to the real one.
const MIGRATED_PERMALINK = 'https://old-site.example/2019/01/migrated-post/';
function buildHostileBlogFixture() {
  // A SIBLING of `astro/` (not nested inside it — cpSync refuses to copy a directory into its own
  // subtree, and the astro.config.mjs aliases are relative to the config file's OWN location, so
  // this has to sit at the SAME depth under packages/sitetile/ that astro/ itself does for
  // `../site-core.js` etc. to resolve to the same real files).
  const HDIR = join(HERE, '..', '.smoke-hostile-blog');
  const SKIP_RE = /[\\/](node_modules|\.astro|dist-smoke|dist-hostile-blog|\.smoke-hostile-blog|dist-badge-collision|\.smoke-badge-collision|dist-coral-css-declared|\.smoke-coral-css-declared)(?:[\\/]|$)/;
  rmSync(HDIR, { recursive: true, force: true });
  cpSync(HERE, HDIR, { recursive: true, filter: (src) => !SKIP_RE.test(src) });
  symlinkSync(join(HERE, 'node_modules'), join(HDIR, 'node_modules'), 'dir');

  // A minimal, self-contained site — safe `blog-path` (so a reader can tell "reset to nothing
  // configured" apart from "kept the site's own real base"), hostile `blog-url-pattern` (poisons
  // EVERY post, not just the one with its own override — the R4-P1-1 finding's own "one hostile
  // post poisons other posts' pages" shape, here from the site config instead), hostile
  // `blog-category-base`/`blog-tag-base` with the term routes turned on, and `blog-search: true`
  // so search-index.json carries content under the magnifier's own switch (reef#2160: the primary
  // build now carries rows too, through the bubble's switch — see the reef#2160 checks below).
  // It also opts into `inbox-bubble-color`, spelled with odd case and padding, so the built mount
  // carries the accent style here while every primary-build mount stays without one.
  rmSync(join(HDIR, 'content'), { recursive: true, force: true });
  mkdirSync(join(HDIR, 'content'), { recursive: true });
  writeFileSync(join(HDIR, 'content', '_site.md'), `---
sitetile-page: _site
title: Hostile blog site
lang: en-US
blog-path: /diary
blog-url-pattern: javascript:void(0)#%postname%
blog-category-routes: true
blog-tag-routes: true
blog-category-base: javascript:void(0)
blog-tag-base: javascript:void(0)
blog-search: true
inbox-bubble-color:  Accent
---
`, 'utf8');
  writeFileSync(join(HDIR, 'content', 'home.md'), `---
sitetile-page: home
title: Hostile blog site — home
lang: en-US
---

## Home
%% sitetile: prose %%
Home page body.
`, 'utf8');

  rmSync(join(HDIR, 'blog'), { recursive: true, force: true });
  mkdirSync(join(HDIR, 'blog'), { recursive: true });
  // The permalink override — R4-P1-1's "concrete failing input #1".
  writeFileSync(join(HDIR, 'blog', 'hostile-permalink-post.md'), `---
title: Hostile permalink post
pubDate: 2026-01-01
permalink: javascript:void(0)
categories: [team]
tags: [news]
---

Body text for the hostile-permalink post.
`, 'utf8');
  // No permalink of its own — this post's URL comes ENTIRELY from the site's own (hostile)
  // blog-url-pattern, proving the site-level poisoning reaches a post that did nothing wrong.
  writeFileSync(join(HDIR, 'blog', 'safe-post.md'), `---
title: Safe control post
pubDate: 2026-01-02
categories: [team]
tags: [news]
---

Body text for the safe control post — no permalink override of its own.
`, 'utf8');
  // #31: a SAFE absolute permalink — the documented migration case, a post that still lives on
  // the old site. It has no page on this one: the build must not try to emit a route for it
  // (Astro failed the whole build with NoMatchingStaticPathFound), links to it are the URL
  // verbatim, and the sitemap — same-host URLs only, by the protocol — leaves it out rather than
  // writing `origin + permalink`.
  writeFileSync(join(HDIR, 'blog', 'migrated-post.md'), `---
title: Migrated post
pubDate: 2026-01-04
permalink: ${MIGRATED_PERMALINK}
categories: [team]
tags: [news]
---

Body text for the migrated post, which is canonical on the old site.
`, 'utf8');
  // round 5 (R4-P3-2): a post's featured image is its FIRST body image, extracted straight off a
  // markdown regex with no gate — reached a live blog-card <img src> even though the SAME image,
  // in the SAME post's body, is refused by imgTag/isSafeImageSrc. Isolated here (rather than the
  // primary build) because it needs its own post, and this fixture's small, purpose-built corpus
  // makes "the entry still renders, only the image drops" unambiguous to assert.
  writeFileSync(join(HDIR, 'blog', 'svg-image-post.md'), `---
title: SVG featured image post
pubDate: 2026-01-03
categories: [team]
tags: [news]
---

![SVG featured](data:image/svg+xml;base64,PHN2Zz4=)

Body text for the SVG-featured-image post.
`, 'utf8');

  // Render the real SiteLayout with explicit page metadata, isolated from site defaults.
  // P3-1: the getStaticPaths() array below is SERIALIZED from BADGE_KINDS — not hand-copied —
  // so a kind added to one is, structurally, added to the other; the directory-equality assertion
  // near `badgeExpected` closes the loop on the output side.
  writeFileSync(join(HDIR, 'src/pages/badge-receipt-[kind].astro'), `---
import SiteLayout from '../layouts/SiteLayout.astro';
export function getStaticPaths() {
  return ${JSON.stringify(BADGE_KINDS.map(([kind, meta]) => [kind, meta]))}
    .map(([kind, meta]) => ({ params: { kind }, props: { meta } }));
}
---
<SiteLayout title="Badge receipt" meta={Astro.props.meta}><p>Badge receipt</p></SiteLayout>
`);

  const HDIST = join(HDIR, 'dist-hostile-blog');
  execFileSync('npx', ['astro', 'build', '--outDir', HDIST], {
    cwd: HDIR, stdio: 'inherit',
    env: { ...process.env, SITE_ID: 'hostile-blog-smoke', PLATFORM_ORIGIN: 'https://feelreef.com', SITE_URL: 'https://example.com' },
  });
  return HDIST;
}

// The reviewer's collision fixture (an owner's OWN mark set to `/apple-touch-icon.png`) and the
// PWA-with-a-real-file fixture — both need an actual public/apple-touch-icon.png on disk, and
// public/ is shared site-wide, so neither can live in buildHostileBlogFixture()'s build (whose
// 'none'/'pwa-without' cases depend on there being NO real file at that path). Its own sibling
// site, built the same way: rsync'd from `astro/` so it can never drift from the real component
// tree, node_modules SYMLINKED (same install, never written into).
function buildBadgeCollisionFixture() {
  const CDIR = join(HERE, '..', '.smoke-badge-collision');
  const SKIP_RE = /[\\/](node_modules|\.astro|dist-smoke|dist-hostile-blog|\.smoke-hostile-blog|dist-badge-collision|\.smoke-badge-collision|dist-coral-css-declared|\.smoke-coral-css-declared)(?:[\\/]|$)/;
  rmSync(CDIR, { recursive: true, force: true });
  cpSync(HERE, CDIR, { recursive: true, filter: (src) => !SKIP_RE.test(src) });
  symlinkSync(join(HERE, 'node_modules'), join(CDIR, 'node_modules'), 'dir');

  // The real file, planted BEFORE the build — the whole point is that Astro's own
  // public/-beats-route rule shadows tile's apple-touch-icon.png route for this entire site.
  writeFileSync(join(CDIR, 'public/apple-touch-icon.png'), REAL_APPLE_TOUCH_BYTES, 'utf8');
  // …and a site's own `_headers`, which reaches public/ the same way (a file-level replace). The
  // build must keep these two rules first, verbatim, and add `/*.svg` exactly once after them.
  writeFileSync(join(CDIR, 'public/_headers'), OWNER_HEADERS, 'utf8');
  // tile#177 r2: the one build whose SITE configures a raster favicon — RELATIVE, the shape r1
  // swapped for the badge — with a real file behind it. The badge-receipt pages below pass their
  // own explicit meta, so this reaches only the content pages and rss.xml.
  mkdirSync(join(CDIR, 'public/brand'), { recursive: true });
  writeFileSync(join(CDIR, 'public', OWNER_FAVICON_REL), 'OWNER-FAVICON-PNG\n', 'utf8');
  const siteMd = join(CDIR, 'content', '_site.md');
  const withFavicon = readFileSync(siteMd, 'utf8').replace(/^---\n/, `---\nfavicon: ${OWNER_FAVICON_REL}\n`);
  assert.ok(withFavicon.includes(`favicon: ${OWNER_FAVICON_REL}\n`), 'the favicon fixture must actually configure one');
  writeFileSync(siteMd, withFavicon, 'utf8');

  writeFileSync(join(CDIR, 'src/pages/badge-receipt-[kind].astro'), `---
import SiteLayout from '../layouts/SiteLayout.astro';
export function getStaticPaths() {
  return ${JSON.stringify(BADGE_COLLISION_KINDS.map(([kind, meta]) => [kind, meta]))}
    .map(([kind, meta]) => ({ params: { kind }, props: { meta } }));
}
---
<SiteLayout title="Badge receipt" meta={Astro.props.meta}><p>Badge receipt</p></SiteLayout>
`);

  const CDIST = join(CDIR, 'dist-badge-collision');
  execFileSync('npx', ['astro', 'build', '--outDir', CDIST], {
    cwd: CDIR, stdio: 'inherit',
    env: { ...process.env, SITE_ID: 'badge-collision-smoke', PLATFORM_ORIGIN: 'https://feelreef.com', SITE_URL: 'https://example.com' },
  });
  return CDIST;
}

// The declared arm of the dynamic-coral CSS declaration. Same content, same src, same locales as
// the primary build — the ONLY difference is one line added to content/_site.md — because what is
// under test is whether the declaration reaches EVERY page the site emits, which needs the real
// fixture's full route spread (404, tag/category/author archives, search, preview, /language, and
// all four locales), not a minimal site. The tracked fixture is never edited: the site is rsync'd
// the way the other isolated fixtures are and the key is written into the COPY.
//
// It also plants one route that renders SiteLayout with a HAND-BUILT meta object — the shape the
// repo's own badge-receipt fixtures already use. That page is the reason the stamp is resolved
// from the content glob instead of the meta prop: threaded through meta it would come out
// unstamped on a declared site, and one unstamped page is a half-layered site.
function buildCoralCssDeclaredFixture() {
  const DDIR = join(HERE, '..', '.smoke-coral-css-declared');
  const SKIP_RE = /[\\/](node_modules|\.astro|dist-smoke|dist-hostile-blog|\.smoke-hostile-blog|dist-badge-collision|\.smoke-badge-collision|dist-coral-css-declared|\.smoke-coral-css-declared)(?:[\\/]|$)/;
  rmSync(DDIR, { recursive: true, force: true });
  cpSync(HERE, DDIR, { recursive: true, filter: (src) => !SKIP_RE.test(src) });
  symlinkSync(join(HERE, 'node_modules'), join(DDIR, 'node_modules'), 'dir');

  const siteMd = join(DDIR, 'content', '_site.md');
  const declared = readFileSync(siteMd, 'utf8').replace(/^---\n/, '---\ndynamic-coral-css: layered\n');
  assert.ok(declared.includes('dynamic-coral-css: layered'), 'the declared fixture must actually declare');
  writeFileSync(siteMd, declared, 'utf8');

  // A book, so that /preview/ is one of the routes checked for the stamp.
  mkdirSync(join(DDIR, 'pagetile'), { recursive: true });
  writeFileSync(join(DDIR, 'pagetile/fixture.book.md'), '---\ntitle: Fixture Book\n---\n\n# Chapter One\n\nA page of the fixture book.\n');

  writeFileSync(join(DDIR, 'src/pages/handbuilt-meta.astro'), `---
import SiteLayout from '../layouts/SiteLayout.astro';
// A route whose meta never came from siteMeta()/loadSite() — the future route this gate exists for.
---
<SiteLayout title="Hand-built meta" meta={{ lang: 'en-US' }}><p>Hand-built meta</p></SiteLayout>
`);

  const DDIST = join(DDIR, 'dist-coral-css-declared');
  execFileSync('npx', ['astro', 'build', '--outDir', DDIST], {
    cwd: DDIR, stdio: 'inherit',
    env: { ...process.env, SITE_ID: 'coral-css-declared-smoke', PLATFORM_ORIGIN: 'https://feelreef.com', SITE_URL: 'https://example.com' },
  });
  return DDIST;
}

// Separate content keeps placeholder/brand fixtures out of the existing smoke expectations.
function buildBubbleNameFixture(brand, extraSiteLines = '') {
  const dir = mkdtempSync(join(HERE, '..', '.smoke-bubble-name-'));
  try {
    cpSync(HERE, dir, { recursive: true, filter: src => !/[\\/](node_modules|\.astro|dist[^\\/]*)(?:[\\/]|$)/.test(src) });
    symlinkSync(join(HERE, 'node_modules'), join(dir, 'node_modules'), 'dir');
    for (const folder of ['content', 'blog']) {
      rmSync(join(dir, folder), { recursive: true, force: true });
      mkdirSync(join(dir, folder), { recursive: true });
    }
    writeFileSync(join(dir, 'content/_site.md'), `---
sitetile-page: _site
title: Untitled site
${brand ? 'brand: ' + brand + '\n' : ''}${extraSiteLines}lang: en-US
---
`);
    for (const [file, title] of [['home', 'Untitled site'], ['about', 'Example article']]) {
      writeFileSync(join(dir, 'content', file + '.md'), `---
sitetile-page: ${file === 'home' ? 'home' : 'page'}
title: ${title}
lang: en-US
---

## Fixture
Fixture body.
`);
    }
    writeFileSync(join(dir, 'content/hand.md'), `---
sitetile-page: page
title: Hand page
lang: en-US
---

## Hand bubble
%% sitetile: embed %%
<div data-dynamic-coral="inbox-bubble" data-kind="site" data-id="hand-site" data-title="Hand title" data-site-name="Hand identity" data-api-base="https://platform.example"></div><script type="module" src="https://platform.example/corals/inbox-bubble/v0/inbox-bubble.js"></script>
`);
    for (const [file, title, meta] of [
      ['fallback-meta', 'Fallback page', { title: 'Fallback site', 'site-title': 'OG fallback site', lang: 'en-US' }],
      ['fallback-prop', 'Fallback prop', { 'site-title': 'OG fallback prop', lang: 'en-US' }],
      // tile#277 r2: the shape blog/archive/search/404 routes hand the layout — the site config itself
      // (blog.mjs siteMeta), `title` with no `site-title` stash.
      ['unstashed-title', 'Unstashed title', { title: 'Atlas Observatory', brand: 'Atlas', lang: 'en-US' }],
      ['unstashed-footer', 'Unstashed footer', { title: 'Atlas Observatory', 'footer-brand': 'Atlas Footer', lang: 'en-US' }],
      ['unstashed-placeholder', 'Unstashed placeholder', { title: 'Untitled site', brand: 'Atlas', lang: 'en-US' }]
    ]) {
      writeFileSync(join(dir, 'src/pages', file + '.astro'), `---
import SiteLayout from '../layouts/SiteLayout.astro';
---
<SiteLayout title=${JSON.stringify(title)} meta={${JSON.stringify(meta)}}><main>Fixture</main></SiteLayout>
`);
    }
    const dist = join(dir, 'dist-bubble-name');
    execFileSync('npx', ['astro', 'build', '--outDir', dist], {
      cwd: dir, stdio: 'inherit',
      env: { ...process.env, SITE_ID: 'bubble-name', PLATFORM_ORIGIN: 'https://platform.example', SITE_URL: 'https://example.com' },
    });
    return Object.fromEntries([['home', 'index.html'], ...['about', 'hand', 'fallback-meta', 'fallback-prop', 'unstashed-title', 'unstashed-footer', 'unstashed-placeholder'].map(page => [page, page + '/index.html']), ...(extraSiteLines ? [['devlog', 'devlog/index.html']] : [])]
      .map(([key, file]) => [key, readFileSync(join(dist, file), 'utf8')]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const bubbleNamePages = buildBubbleNameFixture('Example Workshop');
const bubbleNameNoBrandPages = buildBubbleNameFixture();
// One site, one name on every route: a `site-title:` written in `_site.md` is the catch-all's reserved
// stash key, not a site-layer key, so it is ignored on content pages AND on the blog index alike.
const siteTitleKeyPages = buildBubbleNameFixture(undefined, 'site-title: Actual Name\npackages: blog\n');
// ── ONE SITE NAME ON EVERY ROUTE (tile#279) ────────────────────────────────────────────────────────
// The property, not one route pair: every HTML document a build emits — content pages, the blog
// index, posts, category/tag archives, search, the 404, the language chooser — carries the same
// og:site_name, the same JSON-LD WebSite/publisher name and the same header brand as every other
// document of the same LOCALE (a locale `_site.md` may name the site in its own language).
function htmlFilesOf(dist) {
  const out = new Map();
  const walk = (rel) => {
    for (const ent of readdirSync(join(dist, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) { if (ent.name !== '_astro') walk(r); }
      else if (ent.name.endsWith('.html')) out.set(r, readFileSync(join(dist, r), 'utf8'));
    }
  };
  walk('');
  return out;
}
function siteNamesOf(html) {
  const og = (html.match(/<meta property="og:site_name" content="([^"]*)">/) || [])[1];
  const ld = jsonLdSiteNames(html).join(' | ');
  const logo = html.match(/<a\b[^>]*class="[^"]*\brf-logo\b[^"]*"[^>]*>([\s\S]*?)<\/a>/);
  const header = logo ? (logo[1].match(/<img\b[^>]*\balt="([^"]*)"/) || [])[1] ?? logo[1].replace(/<[^>]*>/g, '').trim() : undefined;
  // the LAYOUT's site-wide inbox bubble (rendered after the footer, only when the build has a SITE_ID);
  // a mount the author wrote into a page body is the author's own words, not a site-name surface
  const tail = html.slice(html.lastIndexOf('</footer>') + 1 || 0);
  const bubble = html.lastIndexOf('</footer>') < 0 ? null : tail.match(/<div\b[^>]*data-dynamic-coral="inbox-bubble"[^>]*data-kind="site"[^>]*>/);
  const attr = (n) => (bubble ? (bubble[0].match(new RegExp(` ${n}="([^"]*)"`)) || [])[1] : undefined);
  return { og, ld, header, bubbleTitle: attr('data-title'), bubbleName: attr('data-site-name') };
}
const SITE_NAME_FIELDS = ['og', 'ld', 'header', 'bubbleTitle', 'bubbleName'];
// → [] when every locale's documents agree; else one line per (locale, field) naming the values.
function siteNameDisagreements(files, locales) {
  const groups = new Map();
  for (const [rel, html] of files) {
    if (!/<meta property="og:type"/.test(html)) continue; // a redirect stub / non-layout document
    const seg = rel.split('/')[0];
    const loc = locales.includes(seg) ? seg : '';
    const names = siteNamesOf(html);
    // within one document, too: JSON-LD names the site exactly as og:site_name does
    if (names.og !== undefined && names.ld !== names.og) {
      const key = `${loc || '(base)'} og≠ld`;
      if (!groups.has(key)) groups.set(key, new Map([['', '']]));
      groups.get(key).set(`${names.og} / ${names.ld}`, rel);
    }
    for (const field of SITE_NAME_FIELDS) {
      if (names[field] === undefined) continue;
      const key = `${loc || '(base)'} ${field}`;
      if (!groups.has(key)) groups.set(key, new Map());
      const byValue = groups.get(key);
      if (!byValue.has(names[field])) byValue.set(names[field], rel);
    }
  }
  return [...groups].filter(([, byValue]) => byValue.size > 1)
    .map(([key, byValue]) => `${key}: ${[...byValue].map(([v, rel]) => `${JSON.stringify(v)} (${rel})`).join(' vs ')}`);
}
// The reviewer's input (tile#279): a real title, a short brand, and the reserved key written out.
function buildRouteNameFixture(siteMd, extraContent = {}, extraBlog = {}) {
  const dir = mkdtempSync(join(HERE, '..', '.smoke-route-names-'));
  try {
    cpSync(HERE, dir, { recursive: true, filter: src => !/[\\/](node_modules|\.astro|dist[^\\/]*)(?:[\\/]|$)/.test(src) });
    symlinkSync(join(HERE, 'node_modules'), join(dir, 'node_modules'), 'dir');
    for (const folder of ['content', 'blog']) {
      rmSync(join(dir, folder), { recursive: true, force: true });
      mkdirSync(join(dir, folder), { recursive: true });
    }
    writeFileSync(join(dir, 'content/_site.md'), siteMd);
    for (const [file, kind, title] of [['home', 'home', 'Welcome'], ['about', 'page', 'About the observatory']]) {
      writeFileSync(join(dir, 'content', file + '.md'), `---\nsitetile-page: ${kind}\ntitle: ${title}\nlang: en-US\n---\n\n## Fixture\nFixture body.\n`);
    }
    for (const [rel, body] of Object.entries(extraContent)) { mkdirSync(dirname(join(dir, 'content', rel)), { recursive: true }); writeFileSync(join(dir, 'content', rel), body); }
    writeFileSync(join(dir, 'blog/first-light.md'), '---\ntitle: "First light"\ndescription: "Fixture post."\npubDate: 2026-08-03\ncategories: news\ntags: telescopes\n---\nA post body.\n');
    for (const [rel, body] of Object.entries(extraBlog)) { mkdirSync(dirname(join(dir, 'blog', rel)), { recursive: true }); writeFileSync(join(dir, 'blog', rel), body); }
    const dist = join(dir, 'dist-route-names');
    execFileSync('npx', ['astro', 'build', '--outDir', dist], { cwd: dir, stdio: 'inherit', env: { ...process.env, SITE_URL: 'https://example.com', SITE_ID: 'route-names' } });
    return htmlFilesOf(dist);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const routeNamePages = buildRouteNameFixture('---\nsitetile-page: _site\ntitle: Atlas Observatory\nbrand: Atlas\nsite-title: Atlas Observatory\npackages: blog\nblog-search: on\nblog-category-routes: on\nblog-tag-routes: on\nblog-date-routes: on\nlang: en-US\n---\n');
const ROUTE_KINDS = ['index.html', 'about/index.html', 'devlog/index.html', 'devlog/first-light/index.html', '404.html'];
// ── THE SITE NAME IN A PAGE TITLE (reef#3040) ─────────────────────────────────────────────────────
// Every title surface a route carries: <title>, og:title, twitter:title, and the footer line that
// falls back to the title (SiteLayout: no footer links and no copyright → <p>{title}</p>).
function titleSurfacesOf(html) {
  const unesc = (v) => v == null ? v : v.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  const footer = (html.match(/<footer\b[^>]*class="[^"]*\brf-footer\b[^"]*"[^>]*>([\s\S]*?)<\/footer>/) || [])[1];
  return {
    title: unesc((html.match(/<title>([^<]*)<\/title>/) || [])[1]),
    og: unesc((html.match(/<meta property="og:title" content="([^"]*)">/) || [])[1]),
    twitter: unesc((html.match(/<meta name="twitter:title" content="([^"]*)">/) || [])[1]),
    footer: footer == null ? undefined : unesc((footer.match(/<p>([^<]*)<\/p>/) || [])[1]),
  };
}
// The route kinds that append the site's name to their own heading, as built by these fixtures.
const SUFFIX_ROUTES = ['devlog/index.html', 'devlog/first-light/index.html', '404.html', 'tag/telescopes/index.html',
  'category/news/index.html', '2026/index.html', '2026/08/index.html', 'search/index.html'];
const SUFFIX_ROUTES_JA = ['ja-jp/404.html', 'ja-jp/devlog/index.html', 'ja-jp/devlog/first-light/index.html', 'ja-jp/tag/telescopes/index.html', 'ja-jp/category/news/index.html'];
// tile#279 r3 — the argon review's inputs: no title and no brand (footer-brand only; nothing but a
// theme key), a seeded placeholder title beside a footer-brand, and a home page that writes the
// reserved `site-title` itself on a two-locale site (the /language and /<loc>/404 routes read home
// frontmatter OVER the site config).
const SITE_HEAD = '---\nsitetile-page: _site\npackages: blog\nblog-search: on\nblog-category-routes: on\nlang: en-US\n';
const routeNameInputs = {
  'footer-brand only': buildRouteNameFixture(SITE_HEAD + 'footer-brand: HOSHIYA\n---\n'),
  'theme only': buildRouteNameFixture(SITE_HEAD + 'theme: warm\n---\n'),
  'placeholder + footer-brand': buildRouteNameFixture(SITE_HEAD + 'title: Untitled site\nfooter-brand: HOSHIYA\n---\n'),
  // reef#3040: the seeded placeholder is the ONLY name (base and a second locale), with every
  // archive kind routed — the title-suffix check below reads this build.
  'placeholder only (two locales, every archive)': buildRouteNameFixture(
    SITE_HEAD.replace('lang: en-US\n', 'lang: en-US\nlocales: en-US, ja-JP\n') + 'title: Untitled site\nblog-tag-routes: on\nblog-date-routes: on\n---\n',
    { 'ja-jp/_site.md': '---\nsitetile-page: _site\ntitle: 無題のサイト\n---\n', 'ja-jp.md': '---\nsitetile-page: home\ntitle: ようこそ\nlang: ja-JP\n---\n\n## JA\nJA body.\n' },
    { 'ja-jp/first-light.md': '---\ntitle: "初光"\ndescription: "Fixture post."\npubDate: 2026-08-04\ncategories: news\ntags: telescopes\n---\n本文。\n' }),
  'home writes site-title (two locales)': buildRouteNameFixture(SITE_HEAD.replace('lang: en-US\n', 'lang: en-US\nlocales: en-US, ja-JP\n') + 'title: Atlas Observatory\n---\n', {
    'home.md': '---\nsitetile-page: home\ntitle: Welcome\nsite-title: Leaked From Home\nlang: en-US\n---\n\n## Home\nHome body.\n',
    'ja-jp/_site.md': '---\nsitetile-page: _site\ntitle: アトラス天文台\n---\n',
    'ja-jp.md': '---\nsitetile-page: home\ntitle: ようこそ\nsite-title: Leaked From JA Home\nlang: ja-JP\n---\n\n## JA\nJA body.\n',
  }),
};
const bubbleNameAttrs = page => (page.match(/<div\b[^>]*data-dynamic-coral="inbox-bubble"[^>]*>/g) || []).map(tag =>
  Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, key, value]) => [key, value])));
const bubbleNameHeader = page => ((page.match(/<a\b[^>]*class="[^"]*\brf-logo\b[^"]*"[^>]*>([\s\S]*?)<\/a>/) || [])[1] || '').replace(/<[^>]*>/g, '').trim();
// Exercise the existing consumers on the attributes emitted by the real build.
const bubbleNameSource = readFileSync(new URL('../../dynamic-corals/inbox-bubble/inbox-bubble.js', import.meta.url), 'utf8');
const bubbleNameResolveSource = bubbleNameSource.match(/export function resolveSiteName\(el, doc\) \{[\s\S]*?\n\}/)?.[0];
const bubbleNameDialogSource = bubbleNameSource.match(/const askName =[^\n]*\n\tconst openLabel =[^\n]*\n\tconst panelLabel =[^\n]*/)?.[0];
assert.ok(bubbleNameResolveSource && bubbleNameDialogSource, 'both existing bubble naming consumers must be exercised');
const bubbleNameResolve = new Function('el', 'doc', 'location', bubbleNameResolveSource.replace('export ', '') + '\nreturn resolveSiteName(el, doc);');
const bubbleNameDialog = new Function('el', 'copy', 'askOnly', bubbleNameDialogSource + '\nreturn panelLabel;');
function bubbleNameNamesMatch(page, title, siteName) {
  const attrs = bubbleNameAttrs(page);
  assert.equal(attrs.length, 1);
  assert.equal(attrs[0]['data-site-name'], siteName);
  assert.equal(attrs[0]['data-title'], title);
  const el = { getAttribute: name => attrs[0][name] || null };
  assert.equal(bubbleNameResolve(el, { querySelector: () => ({ getAttribute: () => 'Other OG name' }) }, { hostname: 'fallback.example' }), siteName);
  assert.equal(bubbleNameDialog(el, { ask: 'Ask…', title: 'Message' }, true), title);
}
// Every distinct site name the page's JSON-LD carries (WebSite.name and the publisher's name).
function jsonLdSiteNames(page) {
  const names = new Set();
  for (const [, raw] of page.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    const graph = JSON.parse(raw);
    for (const node of graph['@graph'] || [graph]) {
      if (node['@type'] === 'WebSite' && node.name) names.add(node.name);
      if (node.publisher && node.publisher.name) names.add(node.publisher.name);
    }
  }
  return [...names];
}
function bubbleNameNamesFollowHeader(page) {
  const header = bubbleNameHeader(page);
  assert.ok(header, 'a rendered header is the comparison source');
  bubbleNameNamesMatch(page, header, header);
  return header;
}

console.log('▸ astro build → .smoke-hostile-blog/dist-hostile-blog/ (R4-P1-1: site-level blog-path/blog-url-pattern/category-tag-base poisoning)…');
const HDIST = buildHostileBlogFixture();
console.log('▸ astro build → .smoke-badge-collision/dist-badge-collision/ (round 1 review P2-1/P2-2: a real public/apple-touch-icon.png shadowing the route)…');
const CDIST = buildBadgeCollisionFixture();
console.log('▸ astro build → .smoke-coral-css-declared/dist-coral-css-declared/ (the same fixture site, declaring dynamic-coral-css)…');
const DDIST = buildCoralCssDeclaredFixture();

// A site whose `_site.md` sets `favicon:` to a real square PNG in public/, and nothing else about
// icons. 🩸 Before this build existed, such a site served our generated badge at /favicon.ico,
// /favicon.svg and /apple-touch-icon.png, and a manifest naming three PNGs nobody wrote. Every
// other fixture here either sets no site-level favicon or plants a file AT a well-known path, so
// none of them could see it. A minimal site of its own, built the way the hostile-blog one is.
const OWNER_MARK_REL = 'brand/owner-mark.png';
const OWNER_MARK_PX = 96;
const OWNER_MARK_BYTES = (() => {
  const px = new Uint8Array(OWNER_MARK_PX * OWNER_MARK_PX * 4);
  for (let i = 0; i < OWNER_MARK_PX * OWNER_MARK_PX; i++) { px[i * 4] = 200; px[i * 4 + 2] = 40; px[i * 4 + 3] = 255; }
  return encodePng(px, OWNER_MARK_PX);
})();
// `name` picks the sibling directory, `favicon` is the value written into `_site.md` verbatim, and
// `files` are extra public/ files planted before the build. `key` is the `_site.md` key that value
// is written under: `favicon` unless a build is about one of the older marks (`site-logo:`).
function buildOwnerFaviconFixture(name, favicon, files = {}, key = 'favicon') {
  const ODIR = join(HERE, '..', `.smoke-${name}`);
  const SKIP_RE = /[\\/](node_modules|\.astro|dist-[^\\/]*|\.smoke-[^\\/]*)(?:[\\/]|$)/;
  rmSync(ODIR, { recursive: true, force: true });
  cpSync(HERE, ODIR, { recursive: true, filter: (src) => !SKIP_RE.test(src) });
  symlinkSync(join(HERE, 'node_modules'), join(ODIR, 'node_modules'), 'dir');
  for (const d of ['content', 'blog']) {
    rmSync(join(ODIR, d), { recursive: true, force: true });
    mkdirSync(join(ODIR, d), { recursive: true });
  }
  writeFileSync(join(ODIR, 'content', '_site.md'), `---
sitetile-page: _site
brand: Example Studio
lang: en-US
${key}: ${favicon}
---
`, 'utf8');
  writeFileSync(join(ODIR, 'content', 'home.md'), `---
sitetile-page: home
title: Example Studio — home
lang: en-US
---

## Home
%% sitetile: prose %%
Home page body.
`, 'utf8');
  for (const [rel, bytes] of Object.entries({ [OWNER_MARK_REL]: OWNER_MARK_BYTES, ...files })) {
    mkdirSync(join(ODIR, 'public', dirname(rel)), { recursive: true });
    writeFileSync(join(ODIR, 'public', rel), bytes);
  }
  const ODIST = join(ODIR, `dist-${name}`);
  execFileSync('npx', ['astro', 'build', '--outDir', ODIST], {
    cwd: ODIR, stdio: 'inherit',
    env: { ...process.env, SITE_ID: `${name}-smoke`, PLATFORM_ORIGIN: 'https://feelreef.com', SITE_URL: 'https://example.com' },
  });
  return ODIST;
}
console.log('▸ astro build → .smoke-owner-favicon/dist-owner-favicon/ (a site-level `favicon:` PNG reaches the icon files and the manifest)…');
const ODIST = buildOwnerFaviconFixture('owner-favicon', `/${OWNER_MARK_REL}`);
// tile#203 review r1, P2: the same site, QUOTED (the P1 quote split), with an older
// public/apple-touch-icon.png still in place. The hand-placed file is the owner's explicit choice and
// keeps the path (icon-core's PRECEDENCE note); <head> still names the `favicon:` mark.
const STALE_APPLE_TOUCH = (() => {
  const px = new Uint8Array(APPLE_TOUCH_PX * APPLE_TOUCH_PX * 4);
  for (let i = 0; i < APPLE_TOUCH_PX * APPLE_TOUCH_PX; i++) { px[i * 4 + 1] = 160; px[i * 4 + 3] = 255; }
  return encodePng(px, APPLE_TOUCH_PX);
})();
console.log('▸ astro build → .smoke-owner-favicon-handplaced/ (quoted `favicon:` + a hand-placed public/apple-touch-icon.png)…');
const HPDIST = buildOwnerFaviconFixture('owner-favicon-handplaced', `"/${OWNER_MARK_REL}"`, { 'apple-touch-icon.png': STALE_APPLE_TOUCH });
const handPlacedHome = readFileSync(join(HPDIST, 'index.html'), 'utf8');
// tile#203 review r1, P1: a `favicon:` the layout's safeSrc refuses. <head> links the generated
// pair, so the build must write it.
console.log('▸ astro build → .smoke-owner-favicon-malformed/ (`favicon: https://[`, refused by the layout)…');
const MFDIST = buildOwnerFaviconFixture('owner-favicon-malformed', 'https://[');
const malformedHome = readFileSync(join(MFDIST, 'index.html'), 'utf8');
// The two icon configurations the builds above do not cover: an SVG `favicon:`, and a site whose
// only mark is the older `site-logo:` (which <head> links, but which takes no generated file away).
const OWNER_SVG_REL = 'brand/owner-mark.svg';
const OWNER_SVG_BYTES = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><!-- the owner\'s own mark --><rect width="16" height="16" fill="#c82828"/></svg>\n', 'utf8');
console.log('▸ astro build → .smoke-owner-favicon-svg/ (a site-level `favicon:` SVG)…');
const SVGDIST = buildOwnerFaviconFixture('owner-favicon-svg', `/${OWNER_SVG_REL}`, { [OWNER_SVG_REL]: OWNER_SVG_BYTES });
const svgOwnerHome = readFileSync(join(SVGDIST, 'index.html'), 'utf8');
console.log('▸ astro build → .smoke-site-logo-only/ (`site-logo:` a PNG, no `favicon:`)…');
const SLDIST = buildOwnerFaviconFixture('site-logo-only', `/${OWNER_MARK_REL}`, {}, 'site-logo');
const siteLogoHome = readFileSync(join(SLDIST, 'index.html'), 'utf8');
// 🔴 THE ICON INVARIANT, one question asked of every icon configuration this file builds: does
// every `<link rel=icon|apple-touch-icon>` on every page name a file that build wrote, and does
// /favicon.ico exist? 🩸 It was asked per fixture before, with each fixture's own idea of which
// files it should have. The PNG `favicon:` fixture's idea was "no /favicon.ico", so /favicon.ico —
// the one path every browser and crawler requests with no <link> telling it to — answered 404 on
// every site that set a PNG favicon, and the check for that fixture asserted the 404.
// `exists` is handed in so the control below can show the gate firing without a broken build.
function iconInvariantViolations(dist, exists = existsSync) {
  const out = [];
  if (!exists(join(dist, 'favicon.ico'))) out.push('/favicon.ico is not in dist');
  for (const f of allHtmlPages(dist)) {
    const page = f.slice(dist.length);
    for (const [tag] of readFileSync(f, 'utf8').matchAll(/<link\b[^>]*>/g)) {
      const attrs = Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
      if (!['icon', 'apple-touch-icon'].includes(attrs.rel)) continue;
      const href = String(attrs.href || '').split(/[?#]/)[0];
      // Every mark these fixtures configure is a root path, so anything else is unresolvable here.
      if (!/^\/(?!\/)/.test(href)) { out.push(`${page}: ${attrs.rel} → ${attrs.href} is not a root path`); continue; }
      if (!exists(join(dist, decodeURIComponent(href.slice(1))))) out.push(`${page}: ${attrs.rel} → ${href} is not in dist`);
    }
  }
  return out;
}
const ICON_CONFIGS = [['none', DIST], ['png', ODIST], ['png quoted + hand-placed apple-touch', HPDIST],
  ['png refused by safeSrc', MFDIST], ['svg', SVGDIST], ['site-logo only', SLDIST]];
/** The ICO's first directory entry's image, as bytes. */
const icoImage = (b) => b.subarray(b.readUInt32LE(18), b.readUInt32LE(18) + b.readUInt32LE(14));
const ownerHome = readFileSync(join(ODIST, 'index.html'), 'utf8');
const manifestIconSrcs = (dist) => JSON.parse(readFileSync(join(dist, 'manifest.webmanifest'), 'utf8')).icons.map((i) => i.src);
// Every .html the build emitted — not only index.html, because 404.html is exactly the kind of
// page a per-route stamp forgets.
function allHtmlPages(root) {
  const out = [];
  (function walk(d) {
    for (const e of readdirSync(d)) {
      const f = join(d, e);
      if (statSync(f).isDirectory()) walk(f); else if (e.endsWith('.html')) out.push(f);
    }
  })(root);
  return out.sort();
}
// reef#2554 r2 — noindex is decided over every route the build emits, by the page's emitted
// identity, not only over content files. Two minimal sites, the codex r1 review's own inputs: one
// with a /devlog blog whose posts (base and zh-tw) are forms' thanks= targets, plus every spelling
// of a destination that lands on one page (`/./x`, `/x/?q#f`, `/x/index.html`, a `.fr` suffix);
// one with the blog mounted at the root, `noindex: true` on home, and every other page noindex
// too — so its sitemap must come out a valid, empty urlset.
const NOINDEX_PAGE = (name, fm = '', body = '## Body\n%% sitetile: prose %%\nHello.\n') =>
  `---\nsitetile-page: ${name}\ntitle: ${name}\n${fm}---\n\n${body}`;
const NOINDEX_FORM = (target) => `## Contact ${target}\n%% sitetile: form action=inbox thanks="${target}" %%\n### Name\n`;
const NOINDEX_POST = '---\ntitle: Thank you\npubDate: 2026-01-01\n---\nYour response is received.\n';
const NOINDEX_ROUTE_TARGETS = ['/plain/?x=1#top', '/./dot-thanks', '/thanks.zh-tw/', '/zh-tw/thanks/', '/missing',
  '/devlog/thank-post/', '/zh-tw/devlog/thank-post/', '/thanks.fr/', '/index-thanks/index.html', '/kept/?from=order#top'];
function buildNoindexFixture(name, files, { stderr } = {}) {
  const NDIR = join(HERE, '..', `.smoke-${name}`);
  const SKIP_RE = /[\\/](node_modules|\.astro|dist-[^\\/]*|\.smoke-[^\\/]*)(?:[\\/]|$)/;
  rmSync(NDIR, { recursive: true, force: true });
  cpSync(HERE, NDIR, { recursive: true, filter: (src) => !SKIP_RE.test(src) });
  symlinkSync(join(HERE, 'node_modules'), join(NDIR, 'node_modules'), 'dir');
  for (const d of ['content', 'blog']) {
    rmSync(join(NDIR, d), { recursive: true, force: true });
    mkdirSync(join(NDIR, d), { recursive: true });
  }
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(NDIR, dirname(rel)), { recursive: true });
    writeFileSync(join(NDIR, rel), text, 'utf8');
  }
  const NDIST = join(NDIR, `dist-${name}`);
  const opts = {
    cwd: NDIR,
    env: { ...process.env, SITE_ID: `${name}-smoke`, PLATFORM_ORIGIN: 'https://feelreef.com', SITE_URL: 'https://example.com' },
  };
  if (!stderr) { execFileSync('npx', ['astro', 'build', '--outDir', NDIST], { ...opts, stdio: 'inherit' }); return NDIST; }
  // `stderr`: the build's stderr is kept for the checks (and still shown), for a build-log warning.
  const run = spawnSync('npx', ['astro', 'build', '--outDir', NDIST], { ...opts, stdio: ['inherit', 'inherit', 'pipe'], encoding: 'utf8' });
  process.stderr.write(run.stderr || '');
  if (run.status !== 0) throw new Error(`astro build (${name}) exited ${run.status}`);
  stderr.text = run.stderr || '';
  return NDIST;
}
console.log('▸ astro build → .smoke-noindex-routes/ (thanks= targets on blog posts, locale-suffixed and dot/index.html spellings)…');
const NRDIST = buildNoindexFixture('noindex-routes', {
  // A site-layer `noindex:` must not blanket `ordinary` (own frontmatter only).
  'content/_site.md': '---\ntitle: Review\nlocales: en-US, zh-TW\nlang: en-US\nnoindex: true\n---\n',
  'content/home.md': NOINDEX_PAGE('home'),
  'content/zh-tw.md': NOINDEX_PAGE('zh-tw', 'lang: zh-TW\n'),
  'content/contact.md': NOINDEX_PAGE('contact', '', NOINDEX_ROUTE_TARGETS.map(NOINDEX_FORM).join('')),
  ...Object.fromEntries(['plain', 'dot-thanks', 'thanks.zh-tw', 'zh-tw/thanks', 'ordinary', 'index-thanks']
    .map((n) => [`content/${n}.md`, NOINDEX_PAGE(n)])),
  'content/thanks.fr.md': NOINDEX_PAGE('thanks.fr', 'lang: fr\n'),
  'content/kept.md': NOINDEX_PAGE('kept', 'noindex: false\n'),
  'content/explicit.zh-tw.md': NOINDEX_PAGE('explicit.zh-tw', 'noindex: true\n'),
  'blog/thank-post.md': NOINDEX_POST,
  'blog/zh-tw/thank-post.md': NOINDEX_POST,
  'blog/other-post.md': '---\ntitle: Other\npubDate: 2026-01-02\n---\nAn ordinary post.\n',
});
console.log('▸ astro build → .smoke-noindex-root-blog/ (blog mounted at /, home `noindex: true`, every page noindex)…');
const NBDIST = buildNoindexFixture('noindex-root-blog', {
  'content/home.md': NOINDEX_PAGE('home', 'packages: blog\nblog-path: /\nnoindex: true\n'),
  'content/contact.md': NOINDEX_PAGE('contact', 'noindex: true\n', NOINDEX_FORM('/') + NOINDEX_FORM('/post/')),
  'blog/post.md': '---\ntitle: Post\npubDate: 2026-01-01\n---\nHello.\n',
});
// reef#2554 r3 — the codex r2 review's inputs. A page is the file its route is written to: a post
// opting out of (and into) noindex in its own frontmatter; a post at /done/index.html/ that a form
// thanks to exactly, and one at /fin/index.html/ that a form names as /fin/ (a file no route
// writes); a content page at parent/index.html likewise; thanks=/INDEX.HTML, which is not the home
// page; and thanks=/thank%26you/, which is the file thank&you/index.html.
console.log('▸ astro build → .smoke-noindex-identity/ (own flags on posts; identity = the output file)…');
const NIDIST = buildNoindexFixture('noindex-identity', {
  'content/home.md': NOINDEX_PAGE('home'),
  'content/contact.md': NOINDEX_PAGE('contact', '', ['/devlog/kept/', '/done/index.html/', '/fin/', '/parent/', '/INDEX.HTML', '/thank%26you/'].map(NOINDEX_FORM).join('')),
  'content/thank&you.md': NOINDEX_PAGE('thank-you'),
  'content/parent/index.html.md': NOINDEX_PAGE('parent-index'),
  'blog/kept.md': '---\ntitle: Kept\npubDate: 2026-01-01\nnoindex: false\n---\nReceived, and findable.\n',
  'blog/private.md': '---\ntitle: Private\npubDate: 2026-01-02\nnoindex: true\n---\nNot for search.\n',
  'blog/done.md': '---\ntitle: Done\npubDate: 2026-01-03\npermalink: /done/index.html/\n---\nReceived.\n',
  'blog/fin.md': '---\ntitle: Fin\npubDate: 2026-01-04\npermalink: /fin/index.html/\n---\nAn ordinary post.\n',
});
// reef#2554 r4 — the codex r3 review's inputs. A content page and a post routed to ONE file: the
// build writes the post, so the post alone decides that file's head and its sitemap entry
// (noindex-pass.mjs reads the file on disk), and the displaced content page — whatever its own
// noindex: says — decides nothing: `shared` (content false, post true), `thanked` (content
// false, post unflagged but a form's thanks= target), `opened` (content true, post false),
// `hidden` (content false, the post unlisted: nothing at that file is listed). The collision is
// named in the build log. `alone` is an uncollided page beside them.
console.log('▸ astro build → .smoke-noindex-collide/ (content pages and posts routed to one file)…');
const NCLOG = {};
const NCDIST = buildNoindexFixture('noindex-collide', {
  'content/home.md': NOINDEX_PAGE('home', 'blog-unlisted-categories: secret\n'),
  'content/contact.md': NOINDEX_PAGE('contact', '', NOINDEX_FORM('/devlog/thanked/')),
  'content/devlog/shared.md': NOINDEX_PAGE('shared-page', 'noindex: false\n'),
  'content/devlog/thanked.md': NOINDEX_PAGE('thanked-page', 'noindex: false\n'),
  'content/devlog/opened.md': NOINDEX_PAGE('opened-page', 'noindex: true\n'),
  'content/devlog/hidden.md': NOINDEX_PAGE('hidden-page', 'noindex: false\n'),
  'content/alone.md': NOINDEX_PAGE('alone'),
  'blog/shared.md': '---\ntitle: Shared post\npubDate: 2026-01-01\nnoindex: true\n---\nPost.\n',
  'blog/thanked.md': '---\ntitle: Thanked post\npubDate: 2026-01-02\n---\nReceived.\n',
  'blog/opened.md': '---\ntitle: Opened post\npubDate: 2026-01-03\nnoindex: false\n---\nFindable.\n',
  'blog/hidden.md': '---\ntitle: Hidden post\npubDate: 2026-01-04\ncategories: [secret]\n---\nUnlisted.\n',
}, { stderr: NCLOG });
// reef#2554 r5 — the codex r4 review's inputs, one site. `x/y`: a content page `noindex: true` and a
// post at permalink /x//y/ (`noindex: false`) are ONE file, x/y/index.html, and Astro renders the
// content page there (it normalises the request to /x/y/) — so that file is noindex and neither
// spelling is listed. `devlog/shared`: a content page whose form says thanks=/public/ is displaced
// by a post, so the form reaches no HTML and /public/ stays indexed and listed.
console.log('▸ astro build → .smoke-noindex-r4/ (a double-slash alias of one file; a form on a displaced page)…');
const N4DIST = buildNoindexFixture('noindex-r4', {
  'content/home.md': NOINDEX_PAGE('home'),
  'content/x/y.md': NOINDEX_PAGE('xy-page', 'noindex: true\n'),
  'blog/xy.md': '---\ntitle: XY post\npubDate: 2026-01-01\npermalink: /x//y/\nnoindex: false\n---\nPost.\n',
  'content/devlog/shared.md': NOINDEX_PAGE('shared-page', '', NOINDEX_FORM('/public/')),
  'content/public.md': NOINDEX_PAGE('public'),
  'blog/shared.md': '---\ntitle: Shared post\npubDate: 2026-01-02\n---\nPost.\n',
});
// reef#2554 r6 — the codex r5 review's inputs, one site. `embedded` holds an embed whose markup
// spells an inbox form's `thanks_to` for /template-target/ inside an inert <template>, and
// `third-party` a form posting to another service with that field — neither is a form sitetile
// emitted, so /template-target/ stays indexed and listed. `contact`'s real inbox form thanks to
// public/indexable.html, whose own `<meta name="robots" content="index,follow">` is merged, not obeyed.
console.log('▸ astro build → .smoke-noindex-r5/ (thanks_to spellings sitetile never emitted; a permissive robots meta on a thanks target)…');
const N5DIST = buildNoindexFixture('noindex-r5', {
  'content/home.md': NOINDEX_PAGE('home'),
  'content/template-target.md': NOINDEX_PAGE('template-target'),
  'content/embedded.md': NOINDEX_PAGE('embedded', '', '## Embed\n%% sitetile: embed %%\n<template><form action="/__reef/inbox" method="post"><input type="hidden" name="thanks_to" value="/template-target/"></form></template>\n'),
  'content/third-party.md': NOINDEX_PAGE('third-party', '', '## Embed\n%% sitetile: embed %%\n<form action="https://forms.example/submit" method="post"><input type="hidden" name="thanks_to" value="/template-target/"><button>Send</button></form>\n'),
  'content/contact.md': NOINDEX_PAGE('contact', '', NOINDEX_FORM('/indexable.html')),
  'public/indexable.html': '<!DOCTYPE html><html><head><title>Thanks</title><meta name="robots" content="index,follow"></head><body>Thank you.</body></html>',
});
const noindexAt = (dist, p) => readFileSync(join(dist, p, 'index.html'), 'utf8').includes(ROBOTS_NOINDEX);
const xmlEsc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/'/g, '&apos;').replace(/"/g, '&quot;');
const listedAt = (dist, p) => readFileSync(join(dist, 'sitemap.xml'), 'utf8').includes(`<loc>https://example.com${xmlEsc(p)}</loc>`);
/** The two consumers must agree on every page a build emits — read from the output alone: every
 *  <loc> in sitemap.xml names an emitted file (resolved the way a host maps a URL, so `/x//y/` and
 *  `/thanks.fr` name x/y/index.html and thanks.fr/index.html), at most one <loc> per file, and no
 *  listed file carries robots noindex. And no page keeps a render stamp the pass should have removed. */
function noindexDisagreements(dist) {
  const xml = readFileSync(join(dist, 'sitemap.xml'), 'utf8');
  const out = [];
  const files = new Set();
  for (const [, loc] of xml.matchAll(/<loc>https:\/\/example\.com([^<]*)<\/loc>/g)) {
    const f = fileForPath(dist, loc.replace(/&amp;/g, '&').replace(/&apos;/g, "'"));
    if (!f) out.push(`${loc}: names no emitted file`);
    else if (files.has(f)) out.push(`${loc}: a second <loc> for ${f}`);
    else if (readFileSync(join(dist, f), 'utf8').includes(ROBOTS_NOINDEX)) out.push(`${loc}: listed, but ${f} is robots noindex`);
    if (f) files.add(f);
  }
  for (const f of allHtmlPages(dist)) if (/sitetile:(noindex|sitemap)/.test(readFileSync(f, 'utf8').split('</head>')[0])) out.push(`${f}: render stamp left in`);
  for (const f of allHtmlPages(dist)) if (readFileSync(f, 'utf8').includes('data-sitetile-thanks')) out.push(`${f}: thanks mark left in`);
  return out;
}
const CORAL_CSS_ATTR = 'data-dynamic-coral-css';
/** Pages split by whether their <html> tag carries the declaration. */
function coralCssStamp(root) {
  const withAttr = [], without = [];
  for (const f of allHtmlPages(root)) {
    const tag = /<html\b[^>]*>/.exec(readFileSync(f, 'utf8'));
    ((tag && tag[0].includes(CORAL_CSS_ATTR + '="layered"')) ? withAttr : without)
      .push(f.slice(root.length + 1));
  }
  return { withAttr, without, total: withAttr.length + without.length };
}
const declaredStamp = coralCssStamp(DDIST);
const undeclaredStamp = coralCssStamp(DIST);
// The layer-order statement is the SITE's answer too, for the same reason the stamp is: the coral
// layer has to be NAMED in the order statement to sit where it is meant to sit, and naming it on a
// site that never declared would move that site's cascade. So the statement is emitted per mode
// and checked, on every page, as an exact string — the undeclared one being, character for
// character, what it has always been.
const LAYER_ORDER_LEGACY = '<style>@layer reef.base, reef.theme, reef.responsive;</style>';
const LAYER_ORDER_DECLARED = '<style>@layer reef.base, reef.corals, reef.theme, reef.responsive;</style>';
const CORAL_LAYER = 'reef.corals';
/** Pages split by whether they carry `statement` verbatim; `polluted` lists any page naming the
 *  coral layer at all, which is how an undeclared arm proves the absence rather than the string. */
function layerOrder(root, statement) {
  const withIt = [], without = [], polluted = [];
  for (const f of allHtmlPages(root)) {
    const html = readFileSync(f, 'utf8');
    const rel = f.slice(root.length + 1);
    (html.includes(statement) ? withIt : without).push(rel);
    if (html.includes(CORAL_LAYER)) polluted.push(rel);
  }
  return { withIt, without, polluted, total: withIt.length + without.length };
}
const declaredOrder = layerOrder(DDIST, LAYER_ORDER_DECLARED);
const undeclaredOrder = layerOrder(DIST, LAYER_ORDER_LEGACY);
// round 5: a two-arm counterfactual (identity-swap safeHref/safeSrc) doesn't just make an
// assertion go red here — it makes postUrl() return the raw hostile permalink VERBATIM, which
// getStaticPaths() then builds as a literal directory name (`javascript:void(0)/index.html`, the
// review's own "a directory literally named javascript:void(0)/ is emitted" finding) INSTEAD OF
// `diary/hostile-permalink-post/`. A plain readFileSync on the expected path then throws ENOENT
// and crashes the whole process before a single assertion below gets to run — losing the primary
// build's ~150 assertions' worth of evidence along with it. `readOrEmpty` turns that crash into an
// empty string, so every check that reads it simply goes red (the intended, legible failure mode
// for a counterfactual arm), and the checks that don't depend on the hostile build still run.
const readOrEmpty = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };
const hostileIndex = readOrEmpty(join(HDIST, 'diary', 'index.html'));
const hostilePermalinkPost = readOrEmpty(join(HDIST, 'diary', 'hostile-permalink-post', 'index.html'));
const hostileSafePost = readOrEmpty(join(HDIST, 'diary', 'safe-post', 'index.html'));
const hostileCategoryArchive = readOrEmpty(join(HDIST, 'category', 'team', 'index.html'));
const hostileTagArchive = readOrEmpty(join(HDIST, 'tag', 'news', 'index.html'));
const hostileRss = readOrEmpty(join(HDIST, 'rss.xml'));
const hostileSitemap = readOrEmpty(join(HDIST, 'sitemap.xml'));
function findHostilePages(dir) {
  const out = [];
  (function walk(d) {
    for (const e of readdirSync(d)) {
      const p = join(d, e);
      if (statSync(p).isDirectory()) walk(p); else if (e === 'index.html') out.push(p);
    }
  })(dir);
  return out;
}
const hostileSiteWideHits = siteWideSchemeHits(HDIST, findHostilePages(HDIST), hostileRss, hostileSitemap);

// Compare every icon tag in the rendered head; absent attributes must really be absent.
function assertBadgeLinks(html, expected) {
  const head = /<head\b[^>]*>([\s\S]*?)<\/head>/.exec(html);
  assert.ok(head, 'rendered head exists');
  const links = [...head[1].matchAll(/<link\b[^>]*>/g)].map(([tag]) => {
    const attrs = Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
    return { tag, attrs };
  }).filter(({ attrs }) => ['icon', 'apple-touch-icon'].includes(attrs.rel));
  assert.deepEqual(links.map(({ tag, attrs }) => [attrs.rel, attrs.href,
    /\sdata-generated(?:\s|=|>)/.test(tag) ? attrs['data-generated'] ?? '' : null]), expected);
}
// P3-1: derived from BADGE_KINDS, not hand-kept — see its own comment above.
const badgeExpected = Object.fromEntries(BADGE_KINDS.map(([kind, , expected]) => [kind, expected]));
const badgeHtml = Object.fromEntries(Object.keys(badgeExpected).map((kind) =>
  [kind, readFileSync(join(HDIST, `badge-receipt-${kind}`, 'index.html'), 'utf8')]));
// The output-side half of P3-1's fix: a kind that silently failed to build (or one whose
// directory drifted from BADGE_KINDS some other way) is caught here even if the source-side
// serialization above somehow stayed in sync.
const builtBadgeDirs = readdirSync(HDIST).filter((e) => e.startsWith('badge-receipt-')).map((e) => e.slice('badge-receipt-'.length)).sort();

// The collision build (buildBadgeCollisionFixture): same assertBadgeLinks, its own expected
// table, PLUS the "must not overwrite it" half of P2-1/P2-2 — the owner's real bytes at
// /apple-touch-icon.png must come through this build's dist untouched.
const collisionExpected = Object.fromEntries(BADGE_COLLISION_KINDS.map(([kind, , expected]) => [kind, expected]));
const collisionHtml = Object.fromEntries(Object.keys(collisionExpected).map((kind) =>
  [kind, readFileSync(join(CDIST, `badge-receipt-${kind}`, 'index.html'), 'utf8')]));
const builtCollisionDirs = readdirSync(CDIST).filter((e) => e.startsWith('badge-receipt-')).map((e) => e.slice('badge-receipt-'.length)).sort();
const collisionAppleTouchBytes = readFileSync(join(CDIST, 'apple-touch-icon.png'), 'utf8');
// tile#177 r2: the favicon-configured build's home page and feed, read side by side.
const collisionHomeHtml = readFileSync(join(CDIST, 'index.html'), 'utf8');
const collisionRss = readFileSync(join(CDIST, 'rss.xml'), 'utf8');

// `_headers` through a real `astro build` — the primary build ships no owner file, the collision
// build ships two owner rules in public/. Read before anything below re-merges them.
const readOrNull = (f) => (existsSync(f) ? readFileSync(f, 'utf8') : null);
const primaryHeaders = readOrNull(join(DIST, '_headers'));
const collisionHeaders = readOrNull(join(CDIST, '_headers'));
const svgRuleCount = (text) => parseRules(text || '').filter((r) => r.path === '/*.svg'
  && r.headers.some((h) => /^content-disposition:\s*attachment$/i.test(h))).length;
// What an astro rebuild would find if the old output were still there: merging the merged file again.
const collisionHeadersRemerged = collisionHeaders === null ? null : writeMergedHeaders(CDIST);

// The locale-suggestion banner's config, as the built page carries it (null = no banner).
// Parsed, not pattern-matched: the claims below are about which locales it OFFERS, and a regex
// over an HTML-escaped JSON blob cannot tell "ja-jp is not an option" from "ja-jp is spelled
// differently this week".
const bannerConfig = (h) => {
  const m = h.match(/<div\b[^>]*\bid="signet-locale-banner"[^>]*\bdata-config="([^"]*)"/);
  if (!m) return null;
  return JSON.parse(m[1].replace(/&quot;|&#34;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
};
const builtHtmlFiles = (d) => readdirSync(d).flatMap((n) => {
  const p = join(d, n);
  return statSync(p).isDirectory() ? builtHtmlFiles(p) : n.endsWith('.html') ? [p] : [];
});
const checks = [
  ...Object.entries(badgeExpected).map(([kind, expected]) => [`icons: rendered ${kind} marks exactly the badges`, () => {
    assertBadgeLinks(badgeHtml[kind], expected);
    return true;
  }]),
  ['icons: the built badge-receipt-* directories are EXACTLY the BADGE_KINDS list (P3-1 — a kind that silently failed to build, or was added on only one side, shows up here)', () =>
    JSON.stringify(builtBadgeDirs) === JSON.stringify(BADGE_KINDS.map(([kind]) => kind).slice().sort())],
  ['icons: CONTROL wrongly marking an owner link fails the rendered-head assertion', () => {
    const wrong = badgeHtml.png.replace(/(<link\b[^>]*rel="icon"[^>]*)(>)/, '$1 data-generated="badge"$2');
    assert.notEqual(wrong, badgeHtml.png, 'control actually changed the owner link');
    assert.throws(() => assertBadgeLinks(wrong, badgeExpected.png), assert.AssertionError);
    return true;
  }],
  // -- round 1 review, P2-1/P2-2: the collision build (a real public/apple-touch-icon.png) --
  ...Object.entries(collisionExpected).map(([kind, expected]) => [`icons: collision-build ${kind} marks exactly the badges`, () => {
    assertBadgeLinks(collisionHtml[kind], expected);
    return true;
  }]),
  ['icons: collision-build directories are EXACTLY the BADGE_COLLISION_KINDS list', () =>
    JSON.stringify(builtCollisionDirs) === JSON.stringify(BADGE_COLLISION_KINDS.map(([kind]) => kind).slice().sort())],
  ['🔴 icons: the owner\'s real apple-touch-icon.png is NEVER overwritten by the badge route (P2-1/P2-2 — "must not overwrite it")', () =>
    collisionAppleTouchBytes === REAL_APPLE_TOUCH_BYTES],
  // -- a site-level `favicon:` PNG (buildOwnerFaviconFixture) --
  ['🔴 icons: with `favicon:` set to a PNG, /apple-touch-icon.png IS the owner\'s PNG, byte for byte', () =>
    readFileSync(join(ODIST, 'apple-touch-icon.png')).equals(OWNER_MARK_BYTES)],
  ['🔴 icons: in EVERY icon configuration (none, PNG, SVG, site-logo only, …), /favicon.ico is in dist and every icon <link> on every page names a file in dist', () => {
    assert.deepEqual(ICON_CONFIGS.flatMap(([name, d]) => iconInvariantViolations(d).map((v) => `${name}: ${v}`)), []);
    return true;
  }],
  ['icons: CONTROL — the invariant fires when a file is missing (a gate that cannot go red proves nothing)', () => {
    const v = iconInvariantViolations(ODIST, () => false);
    return v.includes('/favicon.ico is not in dist') && v.some((x) => x.includes(`/${OWNER_MARK_REL} is not in dist`));
  }],
  ['🔴 icons: with `favicon:` set to a PNG, /favicon.ico is that PNG, byte for byte, inside an ICO at its real size', () => {
    const b = readFileSync(join(ODIST, 'favicon.ico'));
    return b.readUInt16LE(0) === 0 && b.readUInt16LE(2) === 1 && b.readUInt16LE(4) === 1
      && b[6] === OWNER_MARK_PX && b[7] === OWNER_MARK_PX && icoImage(b).equals(OWNER_MARK_BYTES)
      && b.length === 22 + OWNER_MARK_BYTES.length;
  }],
  ['🔴 icons: with `favicon:` set to a PNG, no badge /favicon.svg is written and nothing links one (the <link> names the mark)', () =>
    !existsSync(join(ODIST, 'favicon.svg')) && !ownerHome.includes('/favicon.svg')
    && ownerHome.includes(`<link rel="icon" type="image/png" href="/${OWNER_MARK_REL}">`)],
  ['🔴 icons: with `favicon:` set to an SVG, /favicon.svg IS the owner\'s SVG, byte for byte, and /favicon.ico is the badge', () => {
    const ico = readFileSync(join(SVGDIST, 'favicon.ico'));
    return readFileSync(join(SVGDIST, 'favicon.svg')).equals(OWNER_SVG_BYTES)
      && svgOwnerHome.includes(`<link rel="icon" type="image/svg+xml" href="/${OWNER_SVG_REL}">`)
      && ico.readUInt16LE(2) === 1 && ico[6] === 32 && icoImage(ico).subarray(1, 4).toString('latin1') === 'PNG';
  }],
  ['icons: with only `site-logo:` set, <head> links the logo and the build still writes all three generated files', () =>
    siteLogoHome.includes(`<link rel="icon" type="image/png" href="/${OWNER_MARK_REL}">`)
    && ['favicon.ico', 'favicon.svg', 'apple-touch-icon.png'].every((f) => existsSync(join(SLDIST, f)))],
  ['icons: with `favicon:` set, no icon link on the page is labelled our badge', () =>
    !/<link rel="(?:icon|apple-touch-icon)"[^>]*data-generated/.test(ownerHome)],
  ['🔴 manifest: lists the owner\'s PNG at its real size, and only it', () =>
    JSON.stringify(JSON.parse(readFileSync(join(ODIST, 'manifest.webmanifest'), 'utf8')).icons)
      === JSON.stringify([{ src: `/${OWNER_MARK_REL}`, sizes: `${OWNER_MARK_PX}x${OWNER_MARK_PX}`, type: 'image/png', purpose: 'any' }])],
  ['🔴 manifest: every icon it names exists in that build (primary and owner-favicon builds)', () =>
    [DIST, ODIST, HPDIST, MFDIST, SVGDIST, SLDIST].every((d) => manifestIconSrcs(d).every((src) => existsSync(join(d, src.slice(1)))))],
  ['🔴 icons: a hand-placed public/apple-touch-icon.png keeps the path even with `favicon:` set to a PNG (precedence)', () =>
    readFileSync(join(HPDIST, 'apple-touch-icon.png')).equals(STALE_APPLE_TOUCH)],
  ['🔴 icons: a QUOTED `favicon:` is linked without its quotes, and still replaces the badges (the .ico carries the owner PNG, no .svg)', () =>
    handPlacedHome.includes(`<link rel="icon" type="image/png" href="/${OWNER_MARK_REL}">`)
    && handPlacedHome.includes(`<link rel="apple-touch-icon" href="/${OWNER_MARK_REL}">`)
    && !/href="(?:&quot;|&#34;)/.test(handPlacedHome)
    && icoImage(readFileSync(join(HPDIST, 'favicon.ico'))).equals(OWNER_MARK_BYTES) && !existsSync(join(HPDIST, 'favicon.svg'))],
  ['manifest: with a hand-placed apple-touch-icon.png but no gen-icons.sh output, the owner PNG is the icon', () =>
    JSON.stringify(manifestIconSrcs(HPDIST)) === JSON.stringify([`/${OWNER_MARK_REL}`])],
  ['🔴 icons: `favicon: https://[` (refused by the layout) → <head> links the generated pair AND the build wrote both', () =>
    malformedHome.includes('<link rel="icon" sizes="32x32" href="/favicon.ico" data-generated="badge">')
    && malformedHome.includes('<link rel="icon" type="image/svg+xml" href="/favicon.svg" data-generated="badge">')
    && existsSync(join(MFDIST, 'favicon.ico')) && existsSync(join(MFDIST, 'favicon.svg'))
    && !malformedHome.includes('https://[')],
  ['🔴 icons: every icon <link> on every owner-favicon build names a file that build ships', () =>
    [[ODIST, ownerHome], [HPDIST, handPlacedHome], [MFDIST, malformedHome]].every(([d, h]) =>
      [...h.matchAll(/<link rel="(?:icon|apple-touch-icon)"[^>]*\bhref="([^"]+)"/g)].every(([, href]) => existsSync(join(d, href.slice(1)))))],
  // -- reef#596: every *.svg the site serves is an attachment --
  ['🔴 _headers: a site with no _headers of its own gets dist/_headers carrying exactly the platform /*.svg attachment rule', () =>
    primaryHeaders === PLATFORM_RULE && svgRuleCount(primaryHeaders) === 1],
  ['🔴 _headers: the build\'s own /favicon.svg is one of the files that rule covers (it exists at the root)', () =>
    existsSync(join(DIST, 'favicon.svg'))],
  ['🔴 _headers: a site\'s own two rules come through first, byte for byte, and the platform rule is appended once', () =>
    collisionHeaders === OWNER_HEADERS + '\n' + PLATFORM_RULE
    && svgRuleCount(collisionHeaders) === 1
    && JSON.stringify(parseRules(collisionHeaders).map((r) => r.path)) === JSON.stringify(['/*', '/blog/*', '/*.svg'])],
  ['_headers: merging the built file again leaves identical bytes (rebuild is idempotent)', () =>
    collisionHeadersRemerged !== null && collisionHeadersRemerged === collisionHeaders
    && readFileSync(join(CDIST, '_headers'), 'utf8') === collisionHeaders],
  // -- born-on site inbox bubble: site/page resolution + legacy embed dedupe --
  ['inbox bubble: default on with the build site key, platform origin, page title, and site name', () =>
    /<div data-dynamic-coral="inbox-bubble" data-kind="site" data-id="smoke-site" data-api-base="https:\/\/feelreef\.com" data-title="Yamada Letterpress" data-site-name="Yamada Letterpress" data-search-index="\/search-index\.json"><\/div>\s*<script type="module">/.test(html)],
  // reef#1921: the page carries the loader, verbatim, and nothing that fetches the coral eagerly —
  // no <script src>, no modulepreload. The URL appears once, as the loader's argument.
  // 🩸 Not byte for byte: Vite re-prints the function the layout serialises (quotes, spacing), so the
  // shipped text is the BUILD's, not the source's. What must hold is that it is still the loader,
  // still parses, still imports at run time, and gained no bundler helper it cannot reach inline.
  ['inbox bubble: the initial HTML carries the inline loader — parses, imports at run time, no bundler helper', () =>
    builtLoaderOk(html, 'https://feelreef.com/corals/inbox-bubble/v0/inbox-bubble.js')],
  ['inbox bubble: nothing in the initial HTML loads the coral body eagerly', () =>
    !/<script\b[^>]*\bsrc="[^"]*\/corals\/inbox-bubble\//.test(html) && !/<link\b[^>]*\/corals\/inbox-bubble\//.test(html)
    && occIn(html, '/corals/inbox-bubble/v0/inbox-bubble.js') === 1],
  ['inbox bubble: site off suppresses it', () => occIn(siteOff, 'data-dynamic-coral="inbox-bubble"') === 0],
  ['inbox bubble: site off emits no loader either', () =>
    occIn(siteOff, '/corals/inbox-bubble/') === 0 && occIn(siteOff, 'reef-inbox:') === 0],
  ['inbox bubble: locale-agnostic except suppresses /zh-tw/blocks via /blocks', () => occIn(localeExcept, 'data-dynamic-coral="inbox-bubble"') === 0],
  ['inbox bubble: explicit page on wins over the site /markers exclusion', () => occIn(markers, 'data-dynamic-coral="inbox-bubble"') === 1],
  ['inbox bubble: a hand-mounted embed is not doubled', () => occIn(forms, 'data-dynamic-coral="inbox-bubble"') === 1],
  // -- a customer's /faq page, 2026-09-03: the bubble's panel header is the STORE's stable name, and must
  // stay that on every page — not each page's own composed <title> (was measured live as
  // "常見問題 | HOSHIYA【新官網轉移中】", the FAQ page's own title text, on a page whose title has
  // nothing to do with the home page's). `markers.md` is the fixture's only non-home page with the
  // auto-mounted (not hand-authored) bubble on, and its own title is deliberately unrelated to the
  // site's `brand:` — proving data-site-name tracks the SITE config, not whichever page renders it.
  ['inbox bubble: on a non-home page, data-site-name is the SITE\'s name, not that page\'s own title', () =>
    /<div data-dynamic-coral="inbox-bubble" data-kind="site" data-id="smoke-site" data-api-base="https:\/\/feelreef\.com" data-title="Yamada Letterpress" data-site-name="Yamada Letterpress" data-assistant-name="小美" data-search-index="\/search-index\.json"><\/div>/.test(markers)],
  ['bubble site name: built home placeholder title yields the header brand in both auto attributes', () => {
    const page = bubbleNamePages.home;
    assert.equal(bubbleNameNamesFollowHeader(page), 'Example Workshop');
    assert.ok(page.includes('<title>Untitled site</title>'));
    // The seeded placeholder title is UNSET for the site's name: with `brand:` filled in, the share
    // card and the structured data carry the brand, never the placeholder (site-core siteName).
    assert.ok(page.includes('<meta property="og:site_name" content="Example Workshop">'), 'a placeholder title must fall back to brand for og:site_name');
    assert.ok(!page.includes('<meta property="og:site_name" content="Untitled site">'));
    assert.deepEqual(jsonLdSiteNames(page), ['Example Workshop'], 'JSON-LD WebSite and publisher names follow og:site_name');
    const attrs = bubbleNameAttrs(page)[0];
    assert.equal(attrs['data-id'], 'bubble-name');
    assert.equal(attrs['data-api-base'], 'https://platform.example');
    return true;
  }],
  ['bubble site name: non-home page site and brand names stay distinct while consumers follow the header', () => {
    const page = bubbleNamePages.about;
    assert.equal(bubbleNameNamesFollowHeader(page), 'Example Workshop');
    assert.ok(page.includes('<title>Example article</title>'));
    assert.ok(page.includes('<meta property="og:site_name" content="Example Workshop">'));
    assert.ok(!page.includes('<meta property="og:site_name" content="Untitled site">'));
    assert.deepEqual(jsonLdSiteNames(page), ['Example Workshop']);
    return true;
  }],
  // tile#277 r2 → tile#279 r2 — a hand-written page that hands the layout a meta with NO site config
  // behind it. Every real route now carries the site's title as the `site-title` stash (loadSite), so
  // the real-title-first rule is proven on real routes below (the reviewer's _site.md); what holds
  // here is the other half: JSON-LD and og:site_name are one name, whatever meta arrives.
  ['JSON-LD site name: a meta with no site config behind it still gives JSON-LD == og:site_name', () => {
    const og = (page) => (page.match(/<meta property="og:site_name" content="([^"]*)">/) || [])[1];
    for (const pages of [bubbleNamePages, bubbleNameNoBrandPages]) {
      for (const key of ['unstashed-title', 'unstashed-footer', 'unstashed-placeholder']) {
        assert.deepEqual(jsonLdSiteNames(pages[key]), [og(pages[key])], key);
      }
      assert.deepEqual(jsonLdSiteNames(pages['unstashed-placeholder']), ['Atlas']);
    }
    return true;
  }],
  ['site name: a `site-title:` in _site.md is ignored on every route — the home page and the blog index agree', () => {
    const og = (page) => (page.match(/<meta property="og:site_name" content="([^"]*)">/) || [])[1];
    const { home, devlog } = siteTitleKeyPages;
    assert.equal(og(home), og(devlog), `og:site_name by route: ${og(home)} / ${og(devlog)}`);
    assert.deepEqual(jsonLdSiteNames(home), jsonLdSiteNames(devlog));
    assert.equal(og(devlog), 'Untitled site');
    assert.ok(!home.includes('Actual Name') && !devlog.includes('Actual Name'), 'the reserved key reaches no page');
    return true;
  }],
  ['site name: ONE og:site_name, JSON-LD name and header brand per locale on every route of the smoke site', () => {
    const bad = siteNameDisagreements(htmlFilesOf(DIST), ['zh-tw', 'ko-kr', 'ja-jp']);
    assert.deepEqual(bad, [], bad.join(' ;; '));
    return true;
  }],
  ['site name: ONE name per locale on every route of every other fixture build this smoke made', () => {
    const root = join(HERE, '..');
    const dists = readdirSync(root).filter((d) => d.startsWith('.smoke-')).flatMap((d) =>
      readdirSync(join(root, d)).filter((x) => x.startsWith('dist-')).map((x) => join(root, d, x)));
    assert.ok(dists.length >= 10, `fixture builds found: ${dists.length}`);
    // Scope: fixture SITES — a fixture with a `_site.md` (one without is the legacy single-source
    // shape, where the home page stands in for the site), minus the hand-written .astro test pages a
    // fixture adds to src/pages, which hand the layout a meta of their own on purpose.
    const bad = dists.flatMap((dist) => {
      const fx = dirname(dist);
      if (!existsSync(join(fx, 'content/_site.md'))) return [];
      // every top-level .astro page other than the two site routes is a hand-written test page
      // (`[kind]`-style params become a prefix match)
      const hand = readdirSync(join(fx, 'src/pages')).filter((f) => f.endsWith('.astro') && f !== '404.astro' && f !== '[...path].astro')
        .map((f) => f.replace(/\.astro$/, '').replace(/\[[^\]]*\].*$/, ''));
      const files = new Map([...htmlFilesOf(dist)].filter(([rel]) => !hand.some((h) => rel.split('/')[0].startsWith(h) && h !== '')));
      return siteNameDisagreements(files, ['zh-tw', 'ko-kr', 'ja-jp']).map((l) => `${dist.split('/').slice(-2).join('/')} ${l}`);
    });
    assert.deepEqual(bad, [], bad.join(' ;; '));
    return true;
  }],
  ...Object.entries(routeNameInputs).map(([label, pages]) => [`site name (tile#279 r3, ${label}): header, bubble, og and JSON-LD agree on every route kind`, () => {
    for (const rel of ROUTE_KINDS) assert.ok(pages.has(rel), `route kind built: ${rel}`);
    const bad = siteNameDisagreements(pages, ['ja-jp']);
    assert.deepEqual(bad, [], bad.join(' ;; '));
    const home = siteNamesOf(pages.get('index.html'));
    for (const f of SITE_NAME_FIELDS) assert.ok(home[f] !== undefined && home[f] !== '', `${f} rendered on the home page: ${JSON.stringify(home)}`);
    assert.ok(![...pages.values()].some((h) => /Leaked From/.test(h)), 'a page\'s own site-title never reaches any route');
    assert.ok(!/Welcome|About/.test(home.header), `header is a site name, not a page title: ${home.header}`);
    return true;
  }]),
  ['title suffix (reef#3040): the placeholder site title never reaches <title>, og:title, twitter:title or the footer line on any route', () => {
    const pages = routeNameInputs['placeholder only (two locales, every archive)'];
    const have = [...pages.keys()];
    for (const rel of [...SUFFIX_ROUTES, ...SUFFIX_ROUTES_JA]) assert.ok(pages.has(rel), `route built: ${rel} (have ${have.join(', ')})`);
    const placeholders = Object.values(PLACEHOLDER_SITE_TITLES);
    const bad = [];
    let docs = 0;
    for (const [rel, html] of pages) {
      if (!/<meta property="og:type"/.test(html)) continue; // a redirect stub / non-layout document
      docs++;
      const t = titleSurfacesOf(html);
      for (const [field, v] of Object.entries(t)) {
        if (v == null) continue;
        if (placeholders.some((p) => v.includes(p))) bad.push(`${rel} ${field}: ${JSON.stringify(v)}`);
        // no real name → the suffix is omitted, not left dangling
        if (/—\s*$/.test(v)) bad.push(`${rel} ${field} dangles: ${JSON.stringify(v)}`);
      }
    }
    assert.ok(docs >= SUFFIX_ROUTES.length + SUFFIX_ROUTES_JA.length, `layout documents checked: ${docs}`);
    assert.deepEqual(bad, [], bad.join(' ;; '));
    // the heading alone stands: the post's own title, the 404's own words
    assert.equal(titleSurfacesOf(pages.get('devlog/first-light/index.html')).title, 'First light');
    assert.equal(titleSurfacesOf(pages.get('ja-jp/devlog/first-light/index.html')).title, '初光');
    return true;
  }],
  ['title suffix (reef#3040): a real site name is still the suffix on every route that carries one', () => {
    const bad = [];
    for (const rel of SUFFIX_ROUTES) {
      assert.ok(routeNamePages.has(rel), `route built: ${rel} (have ${[...routeNamePages.keys()].join(', ')})`);
      const t = titleSurfacesOf(routeNamePages.get(rel));
      for (const field of ['title', 'og', 'twitter']) if (!String(t[field]).endsWith(' — Atlas Observatory')) bad.push(`${rel} ${field}: ${JSON.stringify(t[field])}`);
      if (t.footer !== undefined && t.footer !== t.title) bad.push(`${rel} footer ≠ title: ${JSON.stringify(t.footer)}`);
    }
    assert.deepEqual(bad, [], bad.join(' ;; '));
    assert.equal(titleSurfacesOf(routeNamePages.get('devlog/first-light/index.html')).title, 'First light — Atlas Observatory');
    return true;
  }],
  ['site name: the reviewer\'s _site.md (title + brand + reserved site-title) — one name on every route kind', () => {
    for (const rel of ROUTE_KINDS) assert.ok(routeNamePages.has(rel), `route kind built: ${rel} (have ${[...routeNamePages.keys()].slice(0, 12).join(', ')})`);
    assert.ok([...routeNamePages.keys()].some((r) => /(^|\/)(category|tag|search)\//.test(r)), `an archive or search route was built: ${[...routeNamePages.keys()].join(', ')}`);
    const bad = siteNameDisagreements(routeNamePages, []);
    assert.deepEqual(bad, [], bad.join(' ;; '));
    assert.equal(siteNamesOf(routeNamePages.get('devlog/index.html')).og, 'Atlas Observatory', 'the real title names the site; the dropped key changes nothing');
    return true;
  }],
  ['bubble site name: sites without brand keep base attribute chains and hand-mounted names survive', () => {
    // tile#279 r2: a brandless site's header is the SITE's title on every page, not each page's own.
    for (const [key, header] of [['home', 'Untitled site'], ['about', 'Untitled site']]) {
      const page = bubbleNameNoBrandPages[key];
      assert.equal(bubbleNameHeader(page), header);
      bubbleNameNamesMatch(page, 'Untitled site', 'Untitled site');
      // No brand and no footer-brand: the placeholder is still the site's one constant name, so a
      // page's own title (Example article) never stands in for it.
      assert.ok(page.includes('<meta property="og:site_name" content="Untitled site">'));
      assert.deepEqual(jsonLdSiteNames(page), ['Untitled site']);
    }
    // tile#279 r2: a meta carrying the `site-title` stash names the header by it too — one name.
    for (const [key, header, name] of [['fallback-meta', 'OG fallback site', 'OG fallback site'], ['fallback-prop', 'OG fallback prop', 'OG fallback prop']]) {
      const page = bubbleNameNoBrandPages[key];
      assert.equal(bubbleNameHeader(page), header);
      bubbleNameNamesMatch(page, name, name);
      assert.ok(page.includes('<meta property="og:site_name" content="' + name + '">'));
    }
    for (const page of [bubbleNamePages.hand, bubbleNameNoBrandPages.hand]) {
      const attrs = bubbleNameAttrs(page);
      assert.equal(attrs.length, 1, 'the authored mount is not doubled');
      assert.equal(attrs[0]['data-title'], 'Hand title');
      assert.equal(attrs[0]['data-site-name'], 'Hand identity');
      assert.equal(attrs[0]['data-id'], 'hand-site');
      assert.equal(attrs[0]['data-api-base'], 'https://platform.example');
      const el = { getAttribute: name => attrs[0][name] || null };
      assert.equal(bubbleNameResolve(el, null, { hostname: 'fallback.example' }), 'Hand identity');
      assert.equal(bubbleNameDialog(el, { ask: 'Ask…', title: 'Message' }, true), 'Hand title');
      assert.equal(occIn(page, '/corals/inbox-bubble/v0/inbox-bubble.js'), 1);
    }
    return true;
  }],
  // assistant-name: owner-chosen visitor-facing name for the Q&A assistant (default KAITO,
  // applied by the coral itself). markers.md sets `assistant-name: 小美`; home.md does not, so the
  // attribute must be present on one build and wholly absent on the other.
  ['inbox bubble: assistant-name configured on the page emits data-assistant-name', () =>
    /data-assistant-name="小美"/.test(markers)],
  ['inbox bubble: no assistant-name configured omits the attribute entirely', () =>
    !/data-assistant-name/.test(html)],
  // og:site_name — per Open Graph it is the SITE's name (og:title already carries the page).
  ['og:site_name: the home page emits it as the site\'s own brand', () =>
    /<meta property="og:site_name" content="Yamada Letterpress">/.test(html)],
  ['og:site_name: a non-home page still emits the site\'s brand, not its own <title>', () =>
    /<meta property="og:site_name" content="Yamada Letterpress">/.test(markers)
    && !markers.includes('<meta property="og:site_name" content="Marker coverage')],
  // -- non-production PLATFORM_ORIGIN (regression coverage, 2026-09-12): nonProdHome is the
  // SEPARATE build defined above with PLATFORM_ORIGIN=https://smoke-nonprod.example, proving a
  // supplied non-production origin actually reaches both buyer-facing Inbox transport surfaces —
  // not just the production default every case elsewhere in this file exercises.
  ['inbox bubble (non-production origin): the bubble element actually renders on this build — positive control, so the attribute assertions below cannot pass vacuously against an empty page', () =>
    nonProdHome.includes('data-dynamic-coral="inbox-bubble"')],
  ['inbox bubble (non-production origin): data-api-base is EXACTLY the supplied non-production origin', () =>
    nonProdHome.includes('data-api-base="https://smoke-nonprod.example"')],
  ['inbox bubble (non-production origin): the loader imports the coral from the SAME supplied non-production origin', () =>
    builtLoaderOk(nonProdHome, 'https://smoke-nonprod.example/corals/inbox-bubble/v0/inbox-bubble.js')],
  // Targeted, not a blanket feelreef.com ban — unrelated legitimate content (a site's own copy, an
  // outbound link) can contain that domain without being a defect. Only the two Inbox transport
  // surfaces this task is about: the bubble module host, and the /__reef/inbox forwarder's relay
  // target (proven in emit-shop-function.test.mjs; checked here too as the built page's own record).
  ['inbox bubble (non-production origin): the built output carries NEITHER production Inbox transport URL — not the bubble script host, not the /api/inbox relay target', () =>
    !nonProdHome.includes('https://feelreef.com/corals/inbox-bubble') && !nonProdHome.includes('https://feelreef.com/api/inbox')],
  // -- home.md: the 5 section types + platform defaults --
  // 🩸 2026-08-28. `class="st-hero"` was an EXACT string match, so it broke the moment the section
  // gained a second class — which every hero variant now does (`.st-full-bleed`, the opt-out from
  // the generic section-inset floor below; see site.css). Matched here as `st-hero st-full-bleed`
  // rather than loosened to a substring check, so the assertion still pins the exact class list a
  // non-layered hero renders, not just "some class starting with st-hero".
  ['hero renders', () => occ('class="st-hero st-full-bleed"') === 1],
  ['grid renders', () => occ('class="st-grid"') === 1],
  ['prose renders', () => occ('class="st-prose"') >= 1],
  ['cta renders', () => occ('class="st-cta"') === 1],
  ['embed renders', () => occ('class="st-embed"') === 1],
  ['hero background-image', () => /class="st-hero st-full-bleed"[^>]*background-image:url\(/.test(html)],
  ['hero CTA anchor', () => /st-hero-cta"\s+href="\/checkup"/.test(html)],
  ['grid has 3 cells', () => occ('class="st-cell"') === 3],
  ['grid cols=3', () => /class="st-grid"[^>]*\sdata-cols="3"/.test(html)],
  // The label is the fixture's, so it moves WITH the fixture — what the assertion is actually
  // about is the shape around it: primary class, the declared href, the label verbatim, arrow span.
  ['cta button anchor (primary + arrow)', () =>
    /class="st-cta-btn st-cta-btn-primary" href="\/start">Come by<span class="st-cta-arrow"/.test(html)],
  ['embed iframe verbatim', () => /<section class="st-embed"[^>]*><iframe src="https:\/\/www\.youtube\.com\/embed\//.test(html)],
  ['cssmd inline (bold span)', () => occ('class="st-b"') >= 1],
  // 🩸 Section anchors, 2026-08-18. The id has been computed by `parseSite` since
  // it was written and was never emitted — measured on live cver.net, whose whole
  // homepage carried one id, belonging to a locale banner. It is emitted now so a
  // KAITO citation can point at the PASSAGE it quoted rather than the page around
  // it. This assertion is the only one that proves the attribute survives a real
  // build; a miss is invisible in use, because the link still resolves and just
  // lands at the top of the page.
  ['every section carries an id', () => {
    const tags = html.match(/<section\b[^>]*>/g) || [];
    const anchored = tags.filter((t) => /\sid="s\d+/.test(t));
    return tags.length > 0 && anchored.length === tags.length;
  }],
  ['section id is s<n>-<slug> and matches its own heading', () =>
    /<section class="st-grid"[^>]*\sid="s\d+-[^"]+"/.test(html)],
  ['native View Transitions', () => html.includes('@view-transition { navigation: auto; }')],
  ['reef landmarks', () => html.includes('reef-header') && html.includes('reef-nav') && html.includes('reef-footer')],
  // 🩸 2026-08-08. This was `/hreflang="ja-JP"/` and had been red since 2026-08-06, when the
  // hreflang set was changed from `locales.map(...)` to MEASURED — advertise a locale only when
  // this page really exists in it (that fix removed ~429 alternates pointing at 404s on one site
  // alone). home.md declares three locales and the fixtures had a page in exactly one, so the old
  // assertion was asserting the BUG: anyone who "fixed the smoke" by making it pass would have put
  // the dead alternates back. A rotted ruler does not read as rotted — it reads as broken code.
  //
  // Fixed by moving the SPECIMEN, not the ruler: content/ja-jp/home.md is a real second locale, so
  // one page now tests both directions of the invariant at once. en-US stays declared-but-absent
  // on purpose — it is the negative case, and nothing tested it before.
  //
  // Values come from lingo/locale.mjs's documented BCP-47 mapping (zh-TW→zh-Hant, ja-JP→ja,
  // en-US→en), not from reading them off the build — an assertion copied from its own output
  // agrees with itself forever.
  ['Lingo hreflang: a locale WITH a page is advertised', () =>
    /hreflang="ja"/.test(html) && /hreflang="zh-Hant"/.test(html)],
  ['Lingo hreflang: all four locales of the home page are advertised', () =>
    ['en', 'ja', 'ko', 'zh-Hant'].every((l) => new RegExp(`hreflang="${l}"`).test(html))
    && /hreflang="zh-Hant" href="[^"]*\/zh-tw\/"/.test(html)],
  // 🔴 THE NEGATIVE. It used to live on the home page, where en-US was declared and absent; the
  // home page exists in all four locales now, so that specimen was gone and the assertion would
  // have passed forever on a page that could no longer fail it. Moved to blocks.md — four
  // declared, two present — which is also the only fixture reaching alternateLocales' non-home
  // branch. Both halves are asserted: what IS advertised, and what must not be.
  ['🔴 Lingo hreflang: a locale declared but ABSENT is not advertised', () =>
    /locales:\s*.*ja-JP/.test(readFileSync(new URL('./content/blocks.md', import.meta.url), 'utf8'))
    && /hreflang="zh-Hant" href="[^"]*\/zh-tw\/blocks\/"/.test(blocks)
    && !/hreflang="ja"/.test(blocks) && !/hreflang="ko"/.test(blocks)],
  ['reef tokens (inline or external css)', () => allCss().includes('--gd-accent')],
  // -- Lingo switched on by `locales` alone, measured on the built page --
  // 🩸 2026-10-11. Every Lingo fixture carried `packages: lingo` — its own line, or the site
  // layer's by inheritance — so the smoke only ever built the LEGACY switch. Putting the old
  // `packages.includes('lingo')` gate back in SiteLayout left it 200/200: the derivation was held
  // by a regex over source text and by nothing that looked at a page. content/ko-kr.md and
  // content/_site.md now carry no `packages:` at all, so /ko-kr/ is on only if two declared
  // locales turn it on. The first check is the control: if either file regains the line, the
  // three below it would pass for the wrong reason, so it fails instead.
  ['🔴 Lingo from `locales` alone — the specimen: /ko-kr/ declares ≥2 locales and NO `packages:`, on the page or the site layer', () => {
    const fm = (rel) => readFileSync(new URL(`./content/${rel}`, import.meta.url), 'utf8').split(/^---$/m)[1] || '';
    const key = (text, k) => text.split('\n').filter((l) => new RegExp(`^${k}\\s*:`).test(l));
    const page = fm('ko-kr.md'), site = fm('_site.md'), locSite = fm('ko-kr/_site.md');
    const declared = (key(page, 'locales')[0] || '').replace(/^locales\s*:/, '').split(',').map((x) => x.trim()).filter(Boolean);
    return declared.length >= 2
      && key(page, 'packages').length === 0 && key(site, 'packages').length === 0 && key(locSite, 'packages').length === 0;
  }],
  // The page writes `lang: ko-KR`; only the install maps that to the BCP-47 tag. (The fixture is
  // read too: were its `lang:` already `ko`, the tag would say "ko" with Lingo off as well.)
  ['🔴 Lingo from `locales` alone: `lang: ko-KR` reaches <html lang> as the BCP-47 tag, ko', () =>
    /^lang:\s*ko-KR\s*$/m.test(readFileSync(new URL('./content/ko-kr.md', import.meta.url), 'utf8'))
    && /<html lang="ko"[\s>]/.test(siteOff)],
  ['🔴 Lingo from `locales` alone: hreflang is BCP-47 → the lowercase locale URL, with x-default', () =>
    /<link rel="alternate" hreflang="ko" href="https:\/\/example\.com\/ko-kr\/"/.test(siteOff)
    && /<link rel="alternate" hreflang="x-default" href="https:\/\/example\.com\/"/.test(siteOff)
    && !/hreflang="ko-KR"/.test(siteOff)],
  ['🔴 Lingo from `locales` alone: the footer Language link is this locale\'s chooser, and the chooser was built', () =>
    /<a class="rf-lang" href="\/ko-kr\/language\?return=%2Fko-kr%2F&amp;has=/.test(siteOff)
    && existsSync(join(DIST, 'ko-kr/language/index.html'))],
  // -- the suggestion banner offers only what exists --
  // 🩸 2026-10-11. Its options came from `locales` (every DECLARED language) while the hreflang
  // set and `?has=` on the same page came from the measured set. markers.md exists in one
  // language on a two-locale site: the banner offered the other one, and the switch was a 404.
  // The first check is the control — the page really is a Lingo page with nothing to switch to —
  // so "no banner" below cannot be satisfied by Lingo simply being off there.
  ['banner specimen: /markers/ is a Lingo page that exists in ONE language (its only alternate is itself)', () =>
    /<html lang="en" data-lingo-root>/.test(markers)
    && (markers.match(/<link rel="alternate" hreflang="(?!x-default)[^"]*"/g) || []).length === 1
    && /<a class="rf-lang" href="\/language\?return=%2Fmarkers%2F&amp;has=en-us"/.test(markers)
    && !existsSync(join(DIST, 'zh-tw/markers/index.html'))],
  ['🔴 banner: a page with no other language version ships no banner (and no switch to a 404)', () =>
    bannerConfig(markers) === null && !markers.includes('signet-locale-banner')],
  ['🔴 banner: four locales declared, two built → the only option is the one that exists', () => {
    const c = bannerConfig(blocks);
    return !!c && c.current === 'en-us' && c.options.map((o) => o.id).join() === 'zh-tw';
  }],
  ['🔴 banner: on the `lang: zh-Hant` edition, current is the URL locale (zh-tw) and it never offers itself', () => {
    const c = bannerConfig(localeExcept);
    return !!c && c.current === 'zh-tw' && c.defaultLocale === 'en-us' && c.options.map((o) => o.id).join() === 'en-us';
  }],
  ['🔴 banner: every option on every built page leads to a page that exists', () => {
    const dead = [];
    const seen = new Set();
    for (const f of builtHtmlFiles(DIST)) {
      const c = bannerConfig(readFileSync(f, 'utf8'));
      if (!c) continue;
      const route = '/' + f.slice(DIST.length + 1).replace(/(^|\/)index\.html$/, '').replace(/\.html$/, '');
      seen.add(route);
      const segs = route.split('/').filter(Boolean);
      const sub = (segs[0] === c.current && c.current !== c.defaultLocale ? segs.slice(1) : segs).join('/');
      for (const o of c.options) {
        const target = [o.id === c.defaultLocale ? '' : o.id, sub].filter(Boolean).join('/');
        if (!existsSync(join(DIST, target, 'index.html'))) dead.push(`${route} → /${target}/`);
      }
    }
    if (dead.length) console.error('    dead banner options:\n      ' + dead.slice(0, 8).join('\n      '));
    // The sweep must have REACHED the blog routes — an index and a post, both editions. A walk
    // that finds no banner there has nothing to say about them and would report zero dead options.
    const reached = ['/devlog', '/zh-tw/devlog', '/devlog/a-signed-post', '/zh-tw/devlog/a-signed-post'].every((r) => seen.has(r));
    return seen.size >= 5 && reached && dead.length === 0;
  }],
  // -- the banner on generated blog routes --
  // 🩸 2026-10-11. Reading the banner's options from the measured set took the banner off every
  // blog route, because a generated route has no content file and so measured as "exists nowhere
  // else" — including /devlog/, whose zh-TW edition is built two lines away. The route knows what
  // it builds: [...path].astro now hands SiteLayout the locales whose build emits THIS url under
  // their own prefix (lib/blog.mjs → blogSwitchLocales), which is the url the banner links to.
  ['🔴 banner on the blog index: /devlog/ and /zh-tw/devlog/ each offer the other, and only the other', () => {
    const a = bannerConfig(devlogIndex), b = bannerConfig(zhDevlogIndex);
    return !!a && !!b
      && a.current === 'en-us' && a.options.map((o) => o.id).join() === 'zh-tw'
      && b.current === 'zh-tw' && b.options.map((o) => o.id).join() === 'en-us';
  }],
  ['🔴 banner on a post: a post translated at the same url offers its other edition, both ways', () => {
    const a = bannerConfig(readFileSync(join(DIST, 'devlog/a-signed-post/index.html'), 'utf8'));
    const b = bannerConfig(readFileSync(join(DIST, 'zh-tw/devlog/a-signed-post/index.html'), 'utf8'));
    return !!a && !!b
      && a.current === 'en-us' && a.options.map((o) => o.id).join() === 'zh-tw'
      && b.current === 'zh-tw' && b.options.map((o) => o.id).join() === 'en-us';
  }],
  // 🔴 reef#1910 item 5 made the decision this check used to forbid: a blog route's own
  // measurement (bannerLocales) is also its hreflang set, and the footer link's `?has=` follows it.
  // This post exists in both languages, so BOTH editions are named (and x-default), each pointing at
  // a page this build wrote. The banner and the footer link are asserted PRESENT first, so the
  // hreflang check cannot pass on a page that simply has neither.
  ['🔴 blog route: a translated post carries the banner, hreflang to the edition that exists, and `has=` on the footer link', () => {
    const post = readFileSync(join(DIST, 'devlog/a-signed-post/index.html'), 'utf8');
    const foot = (post.match(/<a class="rf-lang" href="([^"]*)"/) || [])[1];
    const c = bannerConfig(post);
    const alts = [...post.matchAll(/<link rel="alternate" hreflang="([^"]*)" href="([^"]*)"/g)].map((m) => m[1] + ' ' + new URL(m[2]).pathname);
    return !!c && c.options.map((o) => o.id).join() === 'zh-tw'
      && typeof foot === 'string' && foot.startsWith('/language?return=')
      && /[?&;]has=/.test(foot)
      && alts.join('|') === 'en /devlog/a-signed-post/|zh-Hant /zh-tw/devlog/a-signed-post/|x-default /devlog/a-signed-post/'
      && existsSync(join(DIST, 'zh-tw/devlog/a-signed-post/index.html'));
  }],
  // 🔴 The other direction of "every option leads to a page that exists". That check counts
  // options with no page behind them; this one counts pages with no option in front of them — an
  // edition that IS built, under the locale prefix the banner would swap in, and is not offered.
  // A banner that offers nothing has zero dead options, so the first check alone is satisfied by
  // deleting every banner. Swept over every page, with or without a banner. Not swept: 404 and
  // /preview/ (one per site, served for any path) and the /language chooser (the banner excludes
  // itself there), which is why those are named and counted rather than quietly skipped.
  ['🔴 banner, the other direction: no built page has another edition that its banner fails to offer', () => {
    const declared = (readFileSync(new URL('./content/home.md', import.meta.url), 'utf8').match(/^locales:\s*(.+)$/m) || [])[1] || '';
    const locs = declared.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
    const def = locs[0];
    const missed = [];
    let swept = 0, skipped = 0;
    for (const f of builtHtmlFiles(DIST)) {
      const rel = f.slice(DIST.length + 1);
      if (!/(^|\/)index\.html$/.test(rel)) { skipped++; continue; }                     // 404.html
      const segs = rel.replace(/(^|\/)index\.html$/, '').split('/').filter(Boolean);
      const cur = segs.length && locs.includes(segs[0]) && segs[0] !== def ? segs[0] : def;
      const bare = cur === def ? segs : segs.slice(1);
      if (bare[0] === 'preview' || bare[0] === 'language') { skipped++; continue; }
      swept++;
      const c = bannerConfig(readFileSync(f, 'utf8'));
      const offered = c ? c.options.map((o) => o.id) : [];
      for (const L of locs) {
        if (L === cur || offered.includes(L)) continue;
        const target = [L === def ? '' : L, ...bare].filter(Boolean).join('/');
        if (existsSync(join(DIST, target, 'index.html'))) missed.push(`/${segs.join('/')} has /${target}/ and does not offer ${L}`);
      }
    }
    if (missed.length) console.error('    editions built but not offered:\n      ' + missed.slice(0, 8).join('\n      '));
    return locs.length === 4 && swept >= 20 && skipped >= 3 && missed.length === 0;
  }],
  // The control for the next check: the specimen really is a built post with no other edition.
  ['banner specimen: /devlog/a-base-only-post/ is built, and has no zh-TW source and no zh-TW page', () =>
    existsSync(new URL('./blog/a-base-only-post.md', import.meta.url))
    && !existsSync(new URL('./blog/zh-tw/a-base-only-post.md', import.meta.url))
    && existsSync(join(DIST, 'devlog/a-base-only-post/index.html'))
    && !existsSync(join(DIST, 'zh-tw/devlog/a-base-only-post/index.html'))],
  // tile#148 — a YouTube line in a real post: the block is built, its script is the accounted one
  // (`every script accounted` above sees it on this page), the post's archive card takes the proxied
  // poster, and NO built page names i.ytimg.com — the visitor's browser reaches Google only on press.
  ['YouTube line: the post page has the click-to-play block, on our /_yt/ poster', () => {
    const h = readFileSync(join(DIST, 'devlog/a-base-only-post/index.html'), 'utf8');
    return h.includes('<figure class="st-video st-video-youtube"><a class="st-video-yt" href="https://www.youtube.com/watch?v=dQw4w9WgXcQ"')
      && h.includes('src="/_yt/dQw4w9WgXcQ.jpg"') && h.includes('a.st-video-yt[data-yt]');
  }],
  ['YouTube line: the devlog index card for that post uses the same proxied poster', () =>
    readFileSync(join(DIST, 'devlog/index.html'), 'utf8').includes('src="/_yt/dQw4w9WgXcQ.jpg"')],
  // Post-card images go through ONE helper (packages/emit/card-img.mjs). Over every built page, not
  // a sample: each card <img> carries lazy + async decode + the list layout's sizes, and none of them
  // is given a width/height, because this fixture's only card image (/_yt/…) is not a file the
  // build ships — a size it cannot read is never guessed. Non-vacuous: the index card must exist.
  ['card images: every built post-card <img> carries the helper\'s attributes, and no guessed size', () => {
    const tags = allHtmlPages(DIST).flatMap((f) => readFileSync(f, 'utf8').match(/<img class="bl-(?:entry-img u-featured|keep-img)"[^>]*>/g) || []);
    const index = readFileSync(join(DIST, 'devlog/index.html'), 'utf8').match(/<img class="bl-entry-img u-featured"[^>]*>/g) || [];
    return index.length > 0 && tags.length >= index.length
      && tags.every((t) => t.includes(' sizes="100vw"') && t.includes(' loading="lazy"') && t.includes(' decoding="async"')
        && !/ (?:width|height|srcset)=/.test(t));
  }],
  ['🔴 YouTube line: no built page points at i.ytimg.com', () =>
    allHtmlPages(DIST).every((f) => !readFileSync(f, 'utf8').includes('i.ytimg.com'))],
  ['🔴 banner on a post: a post that exists in one language offers no switch at all', () =>
    bannerConfig(readFileSync(join(DIST, 'devlog/a-base-only-post/index.html'), 'utf8')) === null],
  ['banner: the root 404 exists once per site, not once per language — no banner', () =>
    bannerConfig(readFileSync(join(DIST, '404.html'), 'utf8')) === null],
  ['a site without a book has no /preview/', () => !existsSync(join(DIST, 'preview'))],
  // -- reef#2112: one 404.html per declared NON-default locale, as a FILE at <loc>/404.html
  // (Cloudflare Pages reads the nearest 404.html up the tree; Astro only writes the ROOT one bare,
  // so astro.config.mjs's locale404Pages() renames <loc>/404/index.html). The root 404 is tile#135's
  // and stays the site's default language.
  ['🔴 #2112 every non-default locale has <loc>/404.html, and no <loc>/404/index.html is left', () =>
    ['zh-tw', 'ja-jp', 'ko-kr'].every((loc) => existsSync(join(DIST, loc, '404.html')) && !existsSync(join(DIST, loc, '404')))
    && !existsSync(join(DIST, 'en-us'))],
  ['🔴 #2112 zh-tw/404.html: lang from the Lingo table (zh-Hant), zh copy, home link to /zh-tw/, noindex', () => {
    const zh = readFileSync(join(DIST, 'zh-tw/404.html'), 'utf8');
    return /<html lang="zh-Hant" data-lingo-root>/.test(zh) && zh.includes('<h1>找不到頁面</h1>') && zh.includes('這個網站上沒有這個網址。')
      && zh.includes('<a href="/zh-tw/">回到首頁</a>') && zh.includes('<meta name="robots" content="noindex">') && !zh.includes('Page not found');
  }],
  ['🔴 #2112 ja-jp/404.html and ko-kr/404.html speak their own language', () =>
    /<html lang="ja" /.test(readFileSync(join(DIST, 'ja-jp/404.html'), 'utf8')) && readFileSync(join(DIST, 'ja-jp/404.html'), 'utf8').includes('ページが見つかりません')
    && /<html lang="ko" /.test(readFileSync(join(DIST, 'ko-kr/404.html'), 'utf8')) && readFileSync(join(DIST, 'ko-kr/404.html'), 'utf8').includes('페이지를 찾을 수 없습니다')],
  ['🔴 #2112 the locale 404\'s Language link is that locale\'s chooser returning to its home (like the root one\'s /language?return=%2F)', () =>
    readFileSync(join(DIST, 'zh-tw/404.html'), 'utf8').includes('<a class="rf-lang" href="/zh-tw/language?return=%2Fzh-tw%2F">')
    && readFileSync(join(DIST, '404.html'), 'utf8').includes('<a class="rf-lang" href="/language?return=%2F">')
    && existsSync(join(DIST, 'zh-tw/language/index.html'))],
  ['🔴 #2112 the root 404 is unchanged: site default language (en), noindex, no banner', () =>
    /<html lang="en" data-lingo-root>/.test(readFileSync(join(DIST, '404.html'), 'utf8'))
    && readFileSync(join(DIST, '404.html'), 'utf8').includes('<h1>Page not found</h1>')],
  // -- nav: arbitrary-depth submenus (indented-list syntax → recursive NavNode) --
  ['nav: top-level dropdown group', () => /class="rf-nav-group">\s*<a class="rf-nav-link rf-nav-parent" href="\/products"/.test(html)],
  ['nav: 1st-level submenu link', () => /class="rf-nav-sub">[\s\S]*?class="rf-nav-link rf-nav-sublink" href="\/apps"/.test(html)],
  ['nav: ARBITRARY depth — 3rd-level leaf renders', () => html.includes('rf-nav-subgroup') && html.includes('href="/games/puzzle"')],
  ['nav: default flyout CSS present (hover reveal)', () => allCss().replace(/\s+/g, '').includes('.rf-nav-group:hover>.rf-nav-sub')],
  // -- nav-mobile backdrop (finding #1, 2026-09-03 cold-read): an open hamburger menu used to sit
  // directly on undimmed page content with nothing marking where the menu layer ended. --
  ['nav-mobile: the hamburger menu gets its own backdrop label, wired to the same checkbox', () =>
    /<label class="rf-ha-overlay" data-ha-overlay="nav" for="rf-nav-toggle" aria-hidden="true"><\/label>/.test(html)],
  ['nav-mobile: the backdrop is revealed only while the menu checkbox is checked (state-machine CSS)', () => {
    const css = allCss().replace(/\s+/g, '');
    return css.includes('body[data-nav-mobile=hamburger]:has(#rf-nav-toggle:checked).rf-ha-overlay[data-ha-overlay=nav]{display:block}');
  }],
  ['nav-mobile: the page behind the open menu is scroll-locked (!important — a theme own body-level overflow rule must not silently re-enable background scroll while the menu is open)', () => {
    const css = allCss().replace(/\s+/g, '');
    return css.includes('body[data-nav-mobile]:has(#rf-nav-toggle:checked){overflow:hidden!important}');
  }],
  // The rule that keeps an action label readable under a theme's general link colour lives in a
  // sheet of its own (src/styles/action-label.css), because it belongs to the THEME's layer and
  // site.css holds only reef.base and reef.responsive. It reaches a page only if SiteLayout.astro
  // imports that sheet and the build leaves its layer name alone — both are read here, off the
  // built CSS: the rule is there once, directly inside `reef.theme`, not inside a nested layer.
  ['action labels: the theme-layer rule ships in the built CSS, once, directly inside reef.theme', () => {
    const css = allCss().replace(/\s+/g, '');
    const rule = 'htmlbodya:where(.st-runtime-action),htmlbody:where(.st-form-success-again)a{color:revert-layer;background:revert-layer}';
    return css.split(rule).length === 2 && css.includes(`@layerreef.theme{${rule}}`) && !css.includes('reef.theme.reef.theme');
  }],
  // Esc-to-close needs no new wiring: `#rf-nav-toggle` already carries `data-ha-toggle`, which
  // header-actions.js's existing Escape handler (already asserted allowlisted above) sweeps.
  ['nav-mobile: the toggle that drives the backdrop still carries data-ha-toggle (Esc-to-close)', () =>
    /<input type="checkbox" id="rf-nav-toggle" class="rf-nav-check" hidden data-ha-toggle>/.test(html)],
  // -- nav-mobile open menu vs. an unlayered theme z-index (a customer's site, live): the dropdown
  // rendered UNDER its own dimmed backdrop because a site's own unlayered CSS (`z-index: 20` on
  // `.rf-header`) beats any layered declaration — including this file's `@layer reef.base` — at
  // equal importance, no matter how specific the selector. Only `!important` (decided BEFORE
  // layer order) survives that. Both live inside the `(width<=64rem)` media block above. --
  ['nav-mobile: the open header is lifted above an unlayered theme z-index with !important, not just a specific selector (live-site regression)', () => {
    const css = allCss().replace(/\s+/g, '');
    return css.includes('@media(width<=64rem)')
      && css.includes('body[data-nav-mobile]:has(#rf-nav-toggle:checked).rf-header{z-index:var(--rf-z-overlay-nav)!important}');
  }],
  // -- reef#2161: the search overlay and the open-nav header share ONE z-index scale (`--rf-z-*`
  // on :root), nav one step above search, both relative to the same floor. The literal that
  // used to sit in each rule is gone from the emitted CSS; the relation survives minification as
  // the tokens themselves. Which of the two is open is state (blog-search.js), not stacking.
  // 🩸 The floor is asserted in its EMITTED form: lightningcss prints a custom-property number
  // with six significant digits, so a plain `2147483000` shipped as `2147480000` — this line is
  // what caught it. `calc(2147480000 + 3000)` is two six-digit operands and survives verbatim. --
  ['reef#2161: search layer + open-nav header z-index are --rf-z-* tokens on one scale, nav above search; the floor survives minification exactly', () => {
    const css = allCss().replace(/\s+/g, '');
    return css.includes('--rf-z-overlay:calc(2147480000+3000)')
      && !/--rf-z-overlay:\d/.test(css)
      && css.includes('--rf-z-overlay-panel:calc(var(--rf-z-overlay)+1)')
      && css.includes('--rf-z-overlay-nav:calc(var(--rf-z-overlay)+2)')
      && /\.st-search\{[^}]*z-index:var\(--rf-z-overlay-panel\)/.test(css)
      && !/\.st-search\{[^}]*z-index:\d/.test(css)
      && !css.includes('.rf-header{z-index:2147483002');
  }],
  ['nav-mobile (hamburger): the open panel scrolls itself when taller than the viewport (952px panel vs 720px viewport, measured live — body is scroll-locked above, so without this the tail of the menu is unreachable), and the position/z-index FACTS that keep it a floating panel stay !important', () => {
    const css = allCss().replace(/\s+/g, '');
    const m = css.match(/body\[data-nav-mobile=hamburger\]\.rf-nav\{([^}]*)\}/);
    if (!m) return false;
    const rule = m[1];
    return rule.includes('max-height:calc(100dvh-4.5rem)')
      && rule.includes('overflow-y:auto')
      && rule.includes('overscroll-behavior:contain')
      && rule.includes('-webkit-overflow-scrolling:touch')
      && rule.includes('position:absolute!important')
      && rule.includes('z-index:1000!important');
  }],
  // -- markers.md: graduated markers the home fixture can't reach --
  ['markers: hero media=logo (uncropped, not round)', () => /<section class="st-hero st-full-bleed"[^>]*\sdata-media="logo"/.test(markers)],
  ['markers: block image → figure+img', () => /<figure class="st-figure">\s*<img class="st-img" src="\/img\/demo-logo\.gif" alt="Mark"/.test(markers)],
  ['markers: captioned whole-cell link with labeled chevron', () =>
    markers.includes('<a class="st-cell st-cell-link group" href="/products">') &&
    /st-cell-cta st-cell-cta-labeled[\s\S]*?st-cta-label">See products</.test(markers)],
  ['markers: bare external cell link hardened (target+noopener)', () =>
    /<a class="st-cell st-cell-link group" href="https:\/\/example\.com\/patreon" target="_blank" rel="noopener"/.test(markers)],
  ['outward-links: gallery — an external whole-cell link opens in a new tab (target+noopener), an internal one does not', () =>
    /<a class="st-gal-cell st-cell-link group" href="https:\/\/example\.com\/gallery" target="_blank" rel="noopener">/.test(outwardLinks)
    && /<a class="st-gal-cell st-cell-link group" href="\/blocks\/">/.test(outwardLinks)],
  ['outward-links: carousel — an external whole-cell link opens in a new tab (target+noopener), an internal one does not', () =>
    /<a class="st-car-cell st-gal-cell st-cell-link group" href="https:\/\/example\.com\/carousel" target="_blank" rel="noopener">/.test(outwardLinks)
    && /<a class="st-car-cell st-gal-cell st-cell-link group" href="\/blocks\/">/.test(outwardLinks)],
  ['markers: both cells carry the chevron', () => (markers.match(/<span class="st-cell-cta/g) || []).length === 2],
  ['markers: grouped collection renders through the shared cell system', () =>
    /<section class="st-collection st-full-bleed"[^>]*>[\s\S]*?class="st-collection-pills"[\s\S]*?class="st-cell st-item"/.test(markers)],
  // reef#1869: the belt is a band. The section opts out of the generic floor (once per
  // collection — markers.md has one), and the built stylesheet carries the un-gated inner floor that
  // keeps the head/belt content inset in its place.
  ['markers: collection section opts out of the section floor, exactly once', () =>
    (markers.match(/<section class="st-collection st-full-bleed"/g) || []).length === 1
    && (markers.match(/<section class="st-collection[ "]/g) || []).length === 1],
  ['built css: collection inner boxes carry the floor (un-gated, content-box width)', () => {
    const css = allCss().replace(/\s+/g, '');
    return css.includes(':where(.st-collection-head,.st-collection-belt){padding-inline:clamp(1rem,4vw,3rem)}')
      && /:where\(\.st-collection-head-inner,\.st-collection-belt-inner\)\{max-width:calc\(var\(--gd-maxw\)-2\*clamp\(1rem,4vw,3rem\)\);?margin-inline:auto;?\}/.test(css);
  }],
  // The five floor rules live in `reef.base`; "a theme wins without a fight" holds only while the
  // built layer-order statement puts base BEFORE theme (and before responsive, which beats both).
  ['built css: the layer order declares reef.base before reef.theme, ahead of the first layer block', () => {
    const css = allCss();
    const stmt = /@layer\s+([\w.\s,-]+);/.exec(css);
    if (!stmt) return false;
    const order = stmt[1].split(',').map((x) => x.trim());
    const block = css.search(/@layer\s+reef\.base\s*\{/);
    return order.includes('reef.base') && order.includes('reef.theme')
      && order.indexOf('reef.base') < order.indexOf('reef.theme')
      && block > stmt.index; // a statement that comes after the first block does not set the order
  }],
  ['markers: collection cover targets the learn page across the full card', () =>
    /<a class="st-item-cover" href="\/tools\/compose" aria-label="Compose"><\/a>/.test(markers)],
  ['markers: collection secondary GitHub link remains an independent anchor', () =>
    /<a class="st-item-gh" href="https:\/\/github\.com\/example\/compose" target="_blank" rel="noopener">/.test(markers)],
  // -- custom-theme.md: the existing hand-authored Lilac theme through the production glob/build --
  ['custom theme: existing Lilac CSS is staged and inlined', () =>
    customTheme.includes('--gd-accent: #b98fe0') && customTheme.includes('html .st-cell, html a.st-cell-link')],
  ['custom theme: built body carries the custom-theme marker', () =>
    /<body\b[^>]*\bdata-theme-custom(?:=""|(?=[\s>]))/.test(customTheme)],
  ['custom theme: collection renders through production markup', () =>
    /<section class="st-collection st-full-bleed"[^>]*>[\s\S]*?class="st-collection-pills"[\s\S]*?class="st-cell st-item"/.test(customTheme)
    && /<a class="st-item-cover" href="\/tools\/compose" aria-label="Compose"><\/a>/.test(customTheme)
    && /<a class="st-item-gh" href="https:\/\/github\.com\/example\/compose" target="_blank" rel="noopener">/.test(customTheme)],
  ['custom theme: collection born paint remains excluded by the built compatibility gate', () =>
    /<body\b[^>]*\bdata-theme-custom(?:=""|(?=[\s>]))/.test(customTheme)
    && allCss().replace(/\s+/g, '').includes(':where(body:not([data-theme-custom])).st-collection-head')],
  // -- blocks.md: base content blocks --
  ['blocks: ul + ol render', () => /<ul class="st-list"><li>/.test(blocks) && /<ol class="st-list"><li>/.test(blocks)],
  ['blocks: blockquote renders', () => blocks.includes('<blockquote class="st-quote"><p>')],
  // dialogue: `> **NAME**` + speech is a TURN; the plain quote beside it must stay a quote —
  // the fixture carries both so the smoke sees the boundary, not just the happy case.
  ['blocks: dialogue turns render (and group)', () =>
    /<div class="st-dialogue"><div class="st-turn" data-side="left"/.test(blocks)
    && blocks.includes('<div class="st-turn-who" aria-hidden="true">K</div>')
    && blocks.includes('data-side="right"')],
  ['blocks: a nameless quote beside a dialogue stays a quotation', () =>
    (blocks.match(/<blockquote class="st-quote">/g) || []).length >= 2],
  ['blocks: GFM table renders (thead+tbody)', () => /<table class="st-table"><thead>[\s\S]*?<tbody>/.test(blocks)],
  ['blocks: fenced code verbatim — inner # > | - spawn NO extra blocks', () =>
    blocks.includes('<pre class="st-code"><code class="language-js">') &&
    (blocks.match(/<table/g) || []).length === 1 &&
    // exact counts, so a fence that leaked would show up as an EXTRA block. Both numbers are
    // the fixture's authored total: one table, and two quotes — the "Why it matters" pull-quote
    // and the nameless quote sitting beside the dialogue. Dialogue turns are NOT blockquotes,
    // which is the other half of what this is holding: they must not inflate this count either.
    (blocks.match(/<blockquote/g) || []).length === 2],
  // -- code highlighting: a declared language gets tokens, an UNDECLARED one must not. The
  //    fixture's first fence has no info string, so it is the negative case standing right there. --
  ['code: a declared language is highlighted', () =>
    blocks.includes('<span class="st-kw">const</span>') && blocks.includes('<span class="st-com">// a comment</span>')],
  ['code: a diff paints whole lines and keeps --- a header', () =>
    blocks.includes('<span class="st-hunk">--- a/f</span>') && blocks.includes('<span class="st-del">-was</span>')],
  ['code: the UNDECLARED fence beside them is left alone', () =>
    /<pre class="st-code"><code>[^<]*<\/code>/.test(blocks)],
  // -- byline: post `author` → post head + feed. The UNSIGNED fixture is the half that matters:
  //    a site that never named an author must emit no byline and no dc:creator, not empty ones. --
  ['byline: a signed post carries By <author> in its head', () => signedPost.includes('<p class="bl-byline">By KIRA</p>')],
  ['byline: an unsigned post has no byline element at all', () => !unsignedPost.includes('bl-byline')],
  ['feed: dc:creator carries the byline (not RSS <author>, which is specified as an email)', () =>
    rss.includes('xmlns:dc="http://purl.org/dc/elements/1.1/"') && rss.includes('<dc:creator>KIRA</dc:creator>')],
  ['feed: the unsigned post contributes no dc:creator', () =>
    (rss.match(/<dc:creator>/g) || []).length === 1 && !rss.includes('<author>')],
  // -- tile#177: the channel <image> names a PNG this build REALLY wrote. The unit test proves the
  //    rule; only this gate can prove the URL lands on a file in dist/ — asserted against the
  //    build's own file listing, not a string. The fixtures set no favicon, so this is the
  //    born-valid path: the generated badge, the same file the apple-touch-icon <link> points at. --
  ['🔴 tile#177 feed: channel <image> url is absolute, .png, and a file in this build\'s output', () => {
    const url = feedImageUrl(rss);
    return /^https:\/\/example\.com\/.+\.png$/.test(url) && distFiles().has(new URL(url).pathname);
  }],
  ['🔴 tile#177 feed: <image> is the same PNG the layout\'s apple-touch-icon <link> claims (no favicon → the badge)', () => {
    const appleHref = (/<link rel="apple-touch-icon"[^>]*href="([^"]+)"/.exec(html) || [])[1];
    return !!appleHref && new URL(feedImageUrl(rss)).pathname === appleHref && appleHref === '/apple-touch-icon.png';
  }],
  ['tile#177 feed: <image> title/link match the channel\'s own, and webfeeds:icon is declared + the same URL', () => {
    const img = /<image>\s*<url>([^<]+)<\/url>\s*<title>([^<]*)<\/title>\s*<link>([^<]*)<\/link>\s*<\/image>/.exec(rss);
    const chTitle = /<channel>\s*<title>([^<]*)<\/title>\s*<link>([^<]*)<\/link>/.exec(rss);
    return !!img && !!chTitle && img[2] === chTitle[1] && img[3] === chTitle[2]
      && rss.includes('xmlns:webfeeds="http://webfeeds.org/rss/1.0"')
      && rss.includes(`<webfeeds:icon>${img[1]}</webfeeds:icon>`)
      && rss.indexOf('<image>') < rss.indexOf('<item>');
  }],
  // -- tile#177 r2: a site WITH a configured (relative) favicon PNG. The feed's <image><url> must
  //    equal the rendered apple-touch-icon <link> href resolved against the page it sits on — the
  //    owner's mark, not the badge — and land on the owner's own file in that build's output. --
  ['🔴 tile#177 r2 feed (favicon build): <image><url> === the home page\'s apple-touch-icon href, resolved to absolute — the owner\'s PNG', () => {
    const appleHref = (/<link rel="apple-touch-icon"[^>]*href="([^"]+)"/.exec(collisionHomeHtml) || [])[1];
    const url = feedImageUrl(collisionRss);
    return appleHref === OWNER_FAVICON_REL
      && url === new URL(appleHref, 'https://example.com/').href
      && url === 'https://example.com/' + OWNER_FAVICON_REL
      && existsSync(join(CDIST, OWNER_FAVICON_REL))
      && collisionRss.includes(`<webfeeds:icon>${url}</webfeeds:icon>`);
  }],
  // -- the JS accounting invariant (zero unaccounted JS) --
  ['zero framework hydration (no astro-island)', () => pages.every((p) => !readFileSync(p, 'utf8').includes('astro-island'))],
  ['every script accounted (PE allowlist)', () => unaccounted.length === 0],
  // -- the script inventory golden (see the block that computes it, near the script audit) --
  ['script inventory: every script on every page, and every script file (.js, .mjs), equals the committed golden (SCRIPT_BASE unset)', () => {
    assert.ok(scriptGolden.ok, `${scriptGolden.differences.length} difference(s) from script-inventory.golden.json — listed below`);
    return scriptGolden.counts.pages === pages.length && scriptGolden.counts.inline > 0 && scriptGolden.counts.external > 0;
  }],
  ['🔴 script inventory CONTROL: an untouched copy of this build agrees with the build, and one flipped byte in one inline script of the copy fails the check, naming exactly that page and script', () => {
    const { clean, flipped, target, total, page } = scriptGoldenFlip;
    assert.deepEqual(clean.differences, scriptGolden.differences, 'the untouched copy does not read like the build it was copied from');
    assert.ok(target && flipped, 'the home page has no inline script to change, so the control proved nothing');
    assert.equal(flipped.ok, false, 'one byte of an inline script was changed and the check still passed');
    const fresh = flipped.differences.filter((d) => !clean.differences.includes(d));
    assert.equal(fresh.length, 1, `expected exactly one new difference, got ${fresh.length}: ${fresh.join(' | ')}`);
    assert.ok(fresh[0].startsWith(`${page}: script #${target.index + 1} of ${total} changed (bytes)\n`), fresh[0]);
    return true;
  }],
  // 🩸 CONTROL for the exclusion above. Without this, "no unaccounted scripts" could go green
  // because executesAsScript() started returning false for everything — a gate that excuses more
  // than it means to looks exactly like a gate that passes.
  ['the data-script exclusion is real and still narrow', () => {
    if (dataBlocks.length === 0) return false;                          // nothing excused ⇒ untested
    if (!dataBlocks.every((a) => /ld\+json/.test(a))) return false;     // only what we admitted
    // and it must still catch an unknown type — proven here, not assumed
    return executesAsScript('') && executesAsScript(' type="module"')
      && executesAsScript(' type="text/javascript"') && executesAsScript(' type="wat/unknown"')
      && !executesAsScript(' type="application/ld+json"')
      && !executesAsScript(' TYPE=" APPLICATION/LD+JSON "');           // spec: case/space insensitive
  }],
  ['every emitted .js chunk accounted', () => badChunks.length === 0],
  // blocks.md became a Lingo page (it carries the declared-but-absent hreflang case), so it now
  // ships Lingo's locale-suggestion island as well as the overlay header. A bare count would have
  // been "bump 1 to 2 until it goes green", which is how a budget check becomes a tally. Both are
  // named instead: the page must ship exactly these two and nothing else, so the next unexplained
  // script still goes red no matter what the total happens to be.
  ['content pages carry no feature JS (blocks = overlay + Lingo island, both named)', () =>
    blocks.includes('rf-header--overlay')
    && blocks.includes('signet-locale-banner-dismiss')
    && executableScripts(blocks) === 2],
  // -- forms.md: the `form` coral. Its FIRST rendering test. --
  ['form: action= is the wiring seam and reaches the markup', () =>
    /<form class="st-form" action="https:\/\/example\.test\/collect" method="post">/.test(forms)],
  // 🩸 The one this fixture was written for: an unwired form used to render a
  // LIVE submit posting to the page's own URL — a 405 on any static host,
  // invisible to the visitor who just lost their words.
  ['form: unwired → the submit button is DISABLED', () =>
    /<button class="st-form-submit" type="submit" disabled>/.test(forms)],
  ['form: wired → the submit button is NOT disabled (the check above is a state, not a constant)', () =>
    /<button class="st-form-submit" type="submit">/.test(forms)],
  ['form: an unwired form emits no action at all', () => {
    const second = forms.slice(forms.lastIndexOf('<form class="st-form"'));
    return !/action=/.test(second.slice(0, second.indexOf('>')));
  }],
  // 🔴 Withdrawn on 2026-08-15 and asserted ABSENT, because the version that
  // posts straight at feelreef.com looks right in every test that calls the
  // endpoint directly and 403s for every real visitor.
  ['form: no coral emits a cross-origin post to feelreef', () =>
    !/action="https:\/\/feelreef\.com/.test(forms) && !/name="kind"/.test(forms)],
  // The fixture's 1st (escape-hatch) and 3rd (unwired, still last) forms carry no JS at
  // all — sliced individually now that the 2nd form (action=inbox) legitimately does.
  // Each slice is bounded to its OWN `</form>` — an open-ended slice on the last form
  // would also swallow the page's trailing header-overlay script, unrelated to this coral.
  ['form: the non-inbox forms are still zero-JS — they have to work with scripts off', () => {
    const first = forms.slice(forms.indexOf('<form class="st-form"'), forms.indexOf('</form>') + '</form>'.length);
    const last = forms.slice(forms.lastIndexOf('<form class="st-form"'), forms.lastIndexOf('</form>') + '</form>'.length);
    return !/<script/i.test(first) && !/<script/i.test(last);
  }],
  // -- action=inbox: the same-origin forwarder route (2026-09-03) --
  ['form: action=inbox rewrites to the same-origin forwarder, method forced to post', () =>
    /<form class="st-form" action="\/__reef\/inbox" method="post">/.test(forms)],
  ['form: action=inbox emits return_to (this page\'s own path) + a honeypot, not display:none', () =>
    /<input type="hidden" name="return_to" value="\/forms\/">/.test(forms)
    && /<input type="text" name="_hp" autocomplete="off" tabindex="-1" aria-hidden="true" style="[^"]*"/.test(forms)
    && !/name="_hp"[^>]*display:\s*none/.test(forms)],
  ['form: the {email} field is wired to visitor_email on the inbox route, not the general one', () => {
    const general = forms.slice(0, forms.indexOf('Wired to the reef inbox'));
    const inbox = forms.slice(forms.indexOf('Wired to the reef inbox'));
    return /name="Email"/.test(general) && !/name="visitor_email"/.test(general)
      && /name="visitor_email"/.test(inbox);
  }],
  ['form: a label colliding with a reserved inbox name is wire-prefixed, visible label untouched', () =>
    /<label class="st-form-label" for="[^"]+">Text<\/label>/.test(forms)
    && /name="field_Text"/.test(forms)],
  // -- post-submit feedback: submitting / success card / inline retry error (owner ruling, 2026-09-03) --
  // 🩸 2026-09-03: the fixture's inbox form's `{email}` field now defaults `required` (no field
  // says otherwise), which is GUARANTEED filled on any submission the browser lets through — so
  // the success line's BUILD-TIME default is the "message received, reply goes to your address" variant (the
  // generic phrasing, since build time can never know the address one visitor will type — see
  // `sentWithEmailGeneric` in locale.mjs), not the "no email" fallback.
  ['form: success card renders hidden by default — check icon, heading, next-step copy, hidden excerpt, send-another + home links', () => {
    const card = /<div class="st-form-success" data-inbox-success role="status" tabindex="-1" hidden>([\s\S]*?)<\/div>/.exec(forms);
    if (!card) return false;
    const c = card[1];
    return /<svg class="st-form-success-check"/.test(c)
      && /<p class="st-form-success-heading" role="heading" aria-level="3">Sent<\/p>/.test(c)
      && /<p class="st-form-success-next" data-inbox-next>Your message was received\. The reply will go to the address you entered\.<\/p>/.test(c)
      && /<p class="st-form-success-excerpt" data-inbox-excerpt hidden><\/p>/.test(c)
      && /<p class="st-form-success-again"><a href="\/forms\/" data-inbox-again>Send another<\/a><\/p>/.test(c)
      && /<p class="st-form-success-back"><a href="\/">Back to homepage<\/a><\/p>/.test(c);
  }],
  // 🩸 bug (2026-09-04, cold-read round two): `hidden` was present in the markup above, but
  // `.st-form-success { display: flex }` in site.css is an AUTHOR rule, which beats the UA
  // sheet's `[hidden]{display:none}` regardless of specificity — so the card showed to every
  // first-time visitor of every `action=inbox` form, above an empty form. Measured live on
  // a customer's /zh-tw/contact/ page. The markup-level check above can't catch this — `hidden` was
  // always in the HTML, the CSS silently overrode it — so this asserts the actual rendered CSS
  // carries a `[hidden]` override for every element the script's `.hidden = true/false` toggles
  // (Form.astro: `form.hidden`, `successEl.hidden`, `excerptEl.hidden`). `.st-form-error` is
  // deliberately not asserted here — it sets no `display` of its own, so the UA rule already wins.
  ['form: static HTML carries both hidden native inbox reasons inside noscript', () => {
    const native = /<noscript>([\s\S]*?)<\/noscript>/.exec(forms);
    assert.ok(native, 'static inbox reasons must be rendered inside noscript');
    for (const [id, sentence] of [
      ['inbox-storage-full-1', "This site's inbox is full and can't take new messages right now."],
      ['inbox-not-claimed-1', "This site isn't taking messages right now."],
    ]) {
      const paragraphs = [...native[1].matchAll(/<p\b([^>]*)>([\s\S]*?)<\/p>/g)];
      const reasons = paragraphs.filter((p) => p[1].includes(`id="${id}"`));
      assert.equal(reasons.length, 1, `${id} must occur exactly once in emitted HTML`);
      assert.match(reasons[0][1], /\bhidden\b/);
      assert.equal(reasons[0][2], sentence);
    }
    return true;
  }],
  ['forms and form-thanks: DOM id census and per-form return fragments', () => {
    for (const [markup, count] of [[formThanks, 3], [forms, 1]]) {
      // Scripting disabled makes noscript children real DOM nodes, as on a native return.
      const doc = parseHtml(markup, { scriptingEnabled: false });
      const all = (node) => [node, ...(node.childNodes || []).flatMap(all)];
      const attr = (node, name) => node.attrs?.find((a) => a.name === name)?.value;
      const nodes = all(doc);
      const ids = nodes.map((n) => attr(n, 'id')).filter(Boolean);
      const duplicates = ids.filter((id, i) => ids.indexOf(id) !== i);
      assert.deepEqual(duplicates, [], 'form-thanks DOM must contain no duplicate ids');
      const inboxes = nodes.filter((n) => n.tagName === 'form' && attr(n, 'action') === '/__reef/inbox');
      assert.equal(inboxes.length, count);
      for (const [index, form] of inboxes.entries()) {
        const children = all(form);
        const hidden = children.filter((n) => n.tagName === 'input' && attr(n, 'name') === 'return_fragment');
        assert.equal(hidden.length, 1, `form ${index} must post one return_fragment`);
        assert.equal(attr(hidden[0], 'type'), 'hidden');
        const fragments = JSON.parse(attr(hidden[0], 'value'));
        const suffix = /^inbox-storage-full-(0|[1-9][0-9]*)$/.exec(fragments.inbox_storage_full)?.[1];
        assert.ok(suffix != null, 'return_fragment must contain a section-indexed full-inbox id');
        assert.deepEqual(fragments, {
          inbox_storage_full: `inbox-storage-full-${suffix}`,
          not_claimed: `inbox-not-claimed-${suffix}`,
        });
        for (const id of Object.values(fragments)) {
          const reason = children.filter((n) => attr(n, 'id') === id);
          assert.equal(reason.length, 1, `${id} must belong to its submitting form`);
          assert.equal(reason[0].tagName, 'p');
          assert.equal(reason[0].parentNode.tagName, 'noscript');
          assert.equal(attr(reason[0], 'hidden'), '');
        }
        for (const label of children.filter((n) => n.tagName === 'label')) {
          assert.equal(children.filter((n) => attr(n, 'id') === attr(label, 'for')).length, 1,
            'each label must name a field inside its own form');
        }
      }
    }
    return true;
  }],
  ['form: emitted CSS reveals each native inbox reason only when targeted', () => {
    const css = allCss().replace(/\s+/g, '');
    for (const id of ['inbox-storage-full', 'inbox-not-claimed']) {
      assert.match(css, new RegExp(`\\[id\\^=["\']?${id}["\']?\\]:target[^{}]*\\{display:block;?\\}`),
        `${id} :target reveal rule must be in emitted CSS`);
    }
    return true;
  }],
  ['form: CSS makes `hidden` win over every `display:` rule the inbox script toggles (.st-form, .st-form-success, .st-form-success-excerpt)', () => {
    const css = allCss().replace(/\s+/g, '');
    return css.includes('.st-form[hidden]{display:none}')
      && css.includes('.st-form-success[hidden]{display:none}')
      && css.includes('.st-form-success-excerpt[hidden]{display:none}');
  }],
  // bug #2 (2026-09-04): "send another" sits BEFORE "back home" — the primary action (send another
  // message) ahead of the secondary one (leave the page) — and its href is the form's own clean
  // path, so a no-JS visitor clicking it lands back on a `?inbox=`-free reload of this same page.
  ['form: "send another" comes before "back home" in the card, and its href has no query string', () => {
    const card = /<div class="st-form-success" data-inbox-success role="status" tabindex="-1" hidden>([\s\S]*?)<\/div>/.exec(forms);
    if (!card) return false;
    const c = card[1];
    const againIdx = c.indexOf('data-inbox-again');
    const backIdx = c.indexOf('st-form-success-back');
    return againIdx > -1 && backIdx > -1 && againIdx < backIdx
      && /href="\/forms\/" data-inbox-again/.test(c); // no "?inbox=…" tacked on
  }],
  // The card is a SIBLING of the form, positioned BEFORE it — both exist in the DOM at once
  // (hidden, not removed) so focus management / a screen reader's "back into the form" both work.
  ['form: the success card sits before the form it stands in for, not inside it', () =>
    forms.indexOf('data-inbox-success') < forms.indexOf('<form class="st-form" action="/__reef/inbox"')],
  // Inline, ABOVE the button — owner ruling's exact placement, so failure never requires
  // scrolling past the button to find out why. Default text is the localized server-refusal
  // sentence (the safe assumption for a no-JS reload, which can't distinguish network from server).
  ['form: inline retry error sits inside the form, immediately before the submit button, hidden by default', () => {
    const section = forms.slice(forms.indexOf('id="s2-wired-to-the-reef-inbox"'));
    const btnIdx = section.indexOf('<button class="st-form-submit"');
    const errIdx = section.indexOf('<p class="st-form-error" data-inbox-error hidden>');
    return errIdx > -1 && errIdx < btnIdx
      && /<p class="st-form-error" data-inbox-error hidden>Couldn't send that — please try again\.<\/p>/.test(section.slice(0, btnIdx));
  }],
  // The AJAX-enhancement payload the script reads at runtime — one JSON attribute rather than a
  // pile of `data-*`s, and it is the ONLY place the per-submission strings (the `{email}`
  // template, the two error variants, the submitting label) reach the browser, since build time
  // cannot know which one a given visitor's submit will need.
  ['form: the inbox-copy payload carries the submitting/error/template strings + the email+excerpt field names', () => {
    const m = /<section class="st-form-section" id="s2-wired-to-the-reef-inbox" data-inbox-copy="([^"]+)">/.exec(forms);
    if (!m) return false;
    const payload = JSON.parse(m[1].replace(/&quot;/g, '"'));
    return payload.submitting === 'Sending…'
      && payload.successHeading === 'Sent'
      && payload.errorNetwork === 'Your connection seems to be having trouble — check it and try again.'
      && payload.errorServer === "Couldn't send that — please try again."
      // reef#2204: the not-claimed sentence rides the same payload — no "try again" in it.
      && payload.errorNotClaimed === "This site isn't taking messages right now."
      && payload.errorInboxStorageFull === "This site's inbox is full and can't take new messages right now."
      && payload.sentWithEmail.includes('{email}')
      && payload.sentNoEmail.length > 0
      && payload.emailField === 'visitor_email'
      && payload.excerptField === 'Tell us more'; // the fixture's one {textarea} field
  }],
  // Not a page-wide script count (the header-overlay module ships on every page, unrelated to
  // this coral) — just that the inbox enhancement script itself appears exactly once, matching
  // the fixture's one `action=inbox` section.
  ['form: the inbox enhancement script appears exactly once, matching the one action=inbox section', () =>
    (forms.match(/\[data-inbox-success\]/g) || []).length === 1],
  // -- the script's own logic, asserted by source signature (no DOM/Playwright harness for
  //    sitetile astro pages exists yet — see scripts/test.sh's browser-smoke gate, which is for
  //    hosts/web/*, not this renderer) --
  ['form: submit is intercepted, shows the submitting state, and guards against a double submit', () => {
    const s = forms.slice(forms.indexOf('<script>', forms.indexOf('id="s2-wired-to-the-reef-inbox"')));
    return /form\.addEventListener\('submit', \(ev\) => \{/.test(s)
      && /if \(submitting\) \{ ev\.preventDefault\(\); return; \}/.test(s)
      && /btn\.disabled = true;/.test(s)
      && /btn\.setAttribute\('aria-busy', 'true'\);/.test(s)
      && /btn\.textContent = copy\.submitting;/.test(s);
  }],
  ['form: failure never touches the form\'s fields — only the error line and the button re-enable', () => {
    const s = forms.slice(forms.indexOf('<script>', forms.indexOf('id="s2-wired-to-the-reef-inbox"')));
    const showError = /function showError\(message\) \{([\s\S]*?)\n {8}\}/.exec(s);
    return !!showError && !/\.value\s*=/.test(showError[1]) && !/\.reset\(/.test(showError[1])
      && /btn\.disabled = false;/.test(showError[1])
      && /btn\.textContent = btnDefaultText;/.test(showError[1]);
  }],
  ['form: success reads the fetch\'s own final URL for the outcome and fills the real email + a two-line excerpt', () => {
    const s = forms.slice(forms.indexOf('<script>', forms.indexOf('id="s2-wired-to-the-reef-inbox"')));
    return /new URL\(res\.url, location\.href\)\.searchParams\.get\('inbox'\)/.test(s)
      && /copy\.sentWithEmail\.replace\('\{email\}', addr\)/.test(s)
      && /\.slice\(0, 2\)\.join\('\\n'\)/.test(s);
  }],
  // -- bug #2 (2026-09-04): reload / back button / a shared URL kept showing 「送信しました」
  //    forever, and the JS path left the card up with no way to send another --
  ['form: a successful submit resets the form\'s own fields (the excerpt keeps its own captured copy)', () => {
    const s = forms.slice(forms.indexOf('<script>', forms.indexOf('id="s2-wired-to-the-reef-inbox"')));
    const showSuccess = /function showSuccess\(fd\) \{([\s\S]*?)\n {8}\}/.exec(s);
    return !!showSuccess && /form\.reset\(\);/.test(showSuccess[1]);
  }],
  ['form: a shown `?inbox=` outcome is stripped from the URL via replaceState, not pushState (no new history entry)', () => {
    const s = forms.slice(forms.indexOf('<script>', forms.indexOf('id="s2-wired-to-the-reef-inbox"')));
    return /window\.history\.replaceState\(window\.history\.state, '', clean\.pathname \+ clean\.search \+ clean\.hash\);/.test(s)
      && /clean\.searchParams\.delete\('inbox'\);/.test(s)
      && !/\.pushState\(/.test(s);
  }],
  ['form: the "send another" link resets and re-shows the form in place, focuses a field, and re-enables the button', () => {
    const s = forms.slice(forms.indexOf('<script>', forms.indexOf('id="s2-wired-to-the-reef-inbox"')));
    const handler = /root\.querySelector\('\[data-inbox-again\]'\);[\s\S]*?againLink\.addEventListener\('click', \(ev\) => \{([\s\S]*?)\n {10}\}\);/.exec(s);
    return !!handler
      && /ev\.preventDefault\(\);/.test(handler[1])
      && /form\.reset\(\);/.test(handler[1])
      && /form\.hidden = false;/.test(handler[1])
      && /successEl\.hidden = true;/.test(handler[1])
      && /btn\.disabled = false;/.test(handler[1])
      && /firstField\.focus\(\);/.test(handler[1]);
  }],
  // -- required fields (2026-09-03, cold-read findings #9/#10) --
  ['form: action=inbox defaults its {email} field to required — native attr, marker, localized message', () =>
    /<span>Email<\/span><span class="st-form-required-mark" aria-hidden="true"> \*<\/span>/.test(forms)
    && /<input class="st-form-input" id="st-form-1-f2" name="visitor_email" type="email" required aria-required="true" data-required-msg="This field is required\.">/.test(forms)],
  ['form: action=inbox defaults its {textarea} message field to required the same way', () =>
    /<span>Tell us more<\/span><span class="st-form-required-mark" aria-hidden="true"> \*<\/span>/.test(forms)
    && /<textarea class="st-form-input st-form-textarea" id="st-form-1-f4" name="Tell us more" rows="5" required aria-required="true" data-required-msg="This field is required\."><\/textarea>/.test(forms)],
  ['form: action=inbox leaves a plain field (no email/textarea kind, no explicit required) optional', () =>
    /<label class="st-form-label" for="st-form-1-f3">Text<\/label> <input class="st-form-input" id="st-form-1-f3" name="field_Text" type="text">/.test(forms)],
  ['form: an explicit {required} on a non-inbox form field still renders native required + marker', () =>
    /<span>Your name<\/span><span class="st-form-required-mark" aria-hidden="true"> \*<\/span>/.test(forms)
    && /<input class="st-form-input" id="st-form-0-f1" name="Your name" type="text" required aria-required="true" data-required-msg="This field is required\.">/.test(forms)],
  // Control for the marker being OPT-IN, not the field grammar suddenly defaulting everything:
  // this form's own "Your name" (unwired, not action=inbox, no `{required}`) renders BYTE-IDENTICAL
  // to before — no marker wrapper, no attribute, same as every pre-existing site's forms today.
  ['form: an unwired form with no explicit required stays optional (no marker, no attr)', () =>
    /<label class="st-form-label" for="st-form-2-f1">Your name<\/label> <input class="st-form-input" id="st-form-2-f1" name="Your name" type="text">/.test(forms)],
  ['form: the non-inbox forms emit no return_to/honeypot (fixed contract, action=inbox only)', () => {
    const general = forms.slice(0, forms.indexOf('Wired to the reef inbox'));
    const unwired = forms.slice(forms.lastIndexOf('<form class="st-form"'));
    return !/name="return_to"/.test(general) && !/name="_hp"/.test(general)
      && !/name="return_to"/.test(unwired) && !/name="_hp"/.test(unwired);
  }],
  // -- form-thanks.md: `thanks=<site-internal path>` on the form coral --
  // its own fixture — see the file's own header note on why it's isolated from forms.md.
  ['form-thanks: a valid thanks= emits a thanks_to hidden field, alongside return_to, in the same form', () => {
    const s1 = formThanks.slice(formThanks.indexOf('id="s1-thanks-page-configured"'), formThanks.indexOf('id="s2-'));
    return /<input type="hidden" name="return_to" value="\/form-thanks\/">/.test(s1)
      && /<input type="hidden" name="thanks_to" value="\/form-thanks-landing">/.test(s1);
  }],
  ['form-thanks: no thanks= (control) emits no thanks_to field — byte-identical hidden-field shape to a plain action=inbox form', () => {
    const s2 = formThanks.slice(formThanks.indexOf('id="s2-thanks-page-not-configured-control"'), formThanks.indexOf('id="s3-'));
    return /<input type="hidden" name="return_to" value="\/form-thanks\/">/.test(s2) && !/name="thanks_to"/.test(s2);
  }],
  ['form-thanks: an off-site thanks= is dropped — no thanks_to field, and the foreign value never reaches the page at all', () => {
    const s3 = formThanks.slice(formThanks.indexOf('id="s3-thanks-page-invalid-destination-dropped"'), formThanks.indexOf('id="s4-'));
    return /<input type="hidden" name="return_to" value="\/form-thanks\/">/.test(s3) && !/name="thanks_to"/.test(s3)
      && !s3.includes('example.test');
  }],
  ['form-thanks: the inbox-copy payload carries redirectsToThanks only for the form that opts in — absent (not merely false) for the other two', () => {
    const copyOf = (id) => {
      const m = new RegExp('id="' + id + '" data-inbox-copy="([^"]+)"').exec(formThanks);
      return m ? JSON.parse(m[1].replace(/&quot;/g, '"')) : null;
    };
    const c1 = copyOf('s1-thanks-page-configured');
    const c2 = copyOf('s2-thanks-page-not-configured-control');
    const c3 = copyOf('s3-thanks-page-invalid-destination-dropped');
    return !!c1 && c1.redirectsToThanks === true
      && !!c2 && !('redirectsToThanks' in c2)
      && !!c3 && !('redirectsToThanks' in c3);
  }],
  ['form-thanks: a successful submit navigates to the forwarder\'s own final URL only once this script has confirmed it for itself (same-origin check ahead of the navigate), instead of showing the in-place card', () => {
    const s = formThanks.slice(formThanks.indexOf('<script>', formThanks.indexOf('id="s1-thanks-page-configured"')));
    // tile#159 r2: the destination is `inboxSuccessDest(res, thanks_to)` — `res.url` for a followed
    // 303, the form's own `thanks_to` for a JSON success — and the same-origin check gates that.
    return /if \(copy && copy\.redirectsToThanks\) \{/.test(s)
      && /const dest = inboxSuccessDest\(res, String\(fd\.get\('thanks_to'\) \|\| ''\)\);/.test(s)
      && /new URL\(dest, location\.href\)\.origin === location\.origin/.test(s)
      && /location\.assign\(dest\); return;/.test(s)
      && !/location\.assign\(res\.url\)/.test(s)
      && /location\.reload\(\);\s*return;/.test(s)
      && /showSuccess\(fd\);/.test(s);
  }],
  ['form-thanks: the SAME script (no redirectsToThanks branch reachable without it) still runs for the control section — one shared script, not a per-section fork', () => {
    const s = formThanks.slice(formThanks.indexOf('<script>', formThanks.indexOf('id="s2-thanks-page-not-configured-control"')));
    return /if \(copy && copy\.redirectsToThanks\) \{/.test(s)
      && /new URL\(dest, location\.href\)\.origin === location\.origin/.test(s);
  }],
  // R1-P3-5 (adversarial review, round 1): `return_to` is locale-aware (`Astro.url.pathname` IS
  // the built path, already carrying the locale segment) — `thanks=` is a literal, author-written
  // path and is never rewritten per locale. This is a product-semantics decision, consistent with
  // `action=`'s own existing semantics (also a literal, author-written destination, never
  // rewritten), not a defect — pinned here so a future change does not "fix" it as a bug without
  // that decision being revisited on purpose.
  ['form-thanks (zh-tw): return_to carries the locale segment this route was built at', () =>
    /<input type="hidden" name="return_to" value="\/zh-tw\/form-thanks\/">/.test(formThanksZh)],
  // 🩸 reef#1891: the card's "back to homepage" was a literal `/` on every locale — one
  // line below a "send another" link that already carried the locale. Counted, not merely found:
  // a second card pointing somewhere else would be the one a visitor clicks.
  ['form-thanks (zh-tw): the success card\'s home link is this locale\'s home, which this build wrote', () => {
    const backs = [...formThanksZh.matchAll(/<p class="st-form-success-back"><a href="([^"]*)"/g)].map((m) => m[1]);
    return backs.length === 1 && backs[0] === '/zh-tw/' && existsSync(join(DIST, 'zh-tw/index.html'));
  }],
  ['form-thanks (zh-tw): thanks_to is the SAME literal path as the base-locale page — NOT rewritten to /zh-tw/…', () =>
    /<input type="hidden" name="thanks_to" value="\/form-thanks-landing">/.test(formThanksZh)
      && !formThanksZh.includes('name="thanks_to" value="/zh-tw/')],
  // -- icons: the three well-known paths a browser, a crawler and iOS ask for unprompted --
  ['icons: all three well-known paths are emitted', () =>
    ['/favicon.ico', '/favicon.svg', '/apple-touch-icon.png'].every((p) => existsSync(distFile(p)))],
  ['icons: apple-touch-icon.png really is a 180×180 PNG', () => {
    const b = readFileSync(distFile('/apple-touch-icon.png'));
    return b.subarray(1, 4).toString('latin1') === 'PNG' && b.readUInt32BE(16) === 180 && b.readUInt32BE(20) === 180;
  }],
  ['icons: favicon.ico really is an ICO holding one image', () => {
    const b = readFileSync(distFile('/favicon.ico'));
    return b.readUInt16LE(0) === 0 && b.readUInt16LE(2) === 1 && b.readUInt16LE(4) === 1
      && b.subarray(b.readUInt32LE(18) + 1, b.readUInt32LE(18) + 4).toString('latin1') === 'PNG';
  }],
  ['icons: every page links an icon AND an apple-touch-icon', () => pages.every((p) => {
    const h = readFileSync(p, 'utf8');
    return /<link rel="icon"[^>]*href="\/favicon\.(?:ico|svg)"/.test(h) && h.includes('rel="apple-touch-icon"');
  })],
  // 🔴 THE GATE, same shape as build-og's: a link tag aimed at a 404 looks exactly like no icon at
  // all to everyone except the person whose home screen shows a screenshot. The fixtures name no
  // off-site mark, so every claim here is ours and every one must be on disk.
  ['🔴 icons: no page claims an icon that is not on disk', () => {
    const claimed = claimedIcons();
    return claimed.length > 0 && claimed.every((h) => !h.startsWith('/') || existsSync(distFile(h)));
  }],
  ['fixtures never reference the pkg-runtimes chunk', () =>
    [html, blocks, markers, forms, customTheme].every((h) => !/src="[^"]*SiteLayout\.astro_astro_type_script/.test(h))],

  // -- Lingo × Blog locale category/tag archives (the gap measured live, 2026-09-02) --
  ['locale category archive exists at /<loc>/category/<slug>/', () => existsSync(distFile('/zh-tw/category/press/index.html'))],
  ['locale tag archive exists at /<loc>/tag/<slug>/', () => existsSync(distFile('/zh-tw/tag/fixture/index.html'))],
  ['locale category archive lists ONLY that locale\'s own (translated) posts', () =>
    zhCategoryPress.includes('bl-entry-link u-url" href="/zh-tw/devlog/a-signed-post"')
    && zhCategoryPress.includes('bl-entry-link u-url" href="/zh-tw/devlog/an-unsigned-post"')
    && !zhCategoryPress.includes('href="/devlog/a-signed-post"')],
  ['locale tag archive lists ONLY that locale\'s own posts too', () =>
    zhTagFixture.includes('bl-entry-link u-url" href="/zh-tw/devlog/a-signed-post"')
    && !zhTagFixture.includes('href="/devlog/a-signed-post"')],
  // Taxonomy inheritance: blog/zh-tw/*.md carry NO `categories:` of their own — the base
  // locale's `press` category reaches the archive above only via localeBlogCorpora's
  // inherit-by-slug rule (a translated post carries no categories of its own — see live measured
  // on one customer's feelreef site, 585/585 both zh-tw and en-us).
  ['locale category heading is resolved for THAT locale (content/zh-tw/_site.md overrides the base name)', () =>
    /<h1 class="p-name">新聞稿<\/h1>/.test(zhCategoryPress) && /<h1 class="p-name">Press<\/h1>/.test(categoryPress)],
  ['locale archive <html lang> is the locale\'s own BCP-47 tag', () => /<html lang="zh-Hant"/.test(zhCategoryPress)],
  ['base archive is unaffected — still lists the base posts, in the base language, at the base URL', () =>
    categoryPress.includes('bl-entry-link u-url" href="/devlog/a-signed-post"')
    && categoryPress.includes('bl-entry-link u-url" href="/devlog/an-unsigned-post"')
    && /<html lang="en"/.test(categoryPress)],
  // -- hreflang between locale editions of the SAME slug (item 1: "when both exist") --
  ['🔴 category archive hreflang: base ⇄ locale, reciprocally, for the SAME slug', () =>
    /hreflang="en" href="[^"]*\/category\/press\/"/.test(categoryPress)
    && /hreflang="zh-Hant" href="[^"]*\/zh-tw\/category\/press\/"/.test(categoryPress)
    && /hreflang="en" href="[^"]*\/category\/press\/"/.test(zhCategoryPress)
    && /hreflang="zh-Hant" href="[^"]*\/zh-tw\/category\/press\/"/.test(zhCategoryPress)],
  ['tag archive hreflang is reciprocal too', () =>
    /hreflang="zh-Hant" href="[^"]*\/zh-tw\/tag\/fixture\/"/.test(tagFixture)
    && /hreflang="en" href="[^"]*\/tag\/fixture\/"/.test(zhTagFixture)],
  // -- item 2: post cards / the category-sidebar rail / tag chips link to the LOCALE archive when
  //    it exists, and fall back to the base archive on a locale that doesn't route it --
  ['blog index (locale edition): the authored category rail links to the LOCALE archive', () =>
    zhDevlogIndex.includes('href="/zh-tw/category/press">Press（2）<')],
  ['blog index (base/default edition): the SAME rail is unprefixed — no regression on the locale this feature did not touch', () =>
    devlogIndex.includes('href="/category/press">Press（2）<')],
  ['blog index (locale edition): tag chips resolving to /tag/ also carry the locale prefix', () =>
    (zhDevlogIndex.match(/bl-tag p-category" href="\/zh-tw\/tag\/fixture\/"/g) || []).length === 2],
  ['blog index (base edition): tag chips stay unprefixed', () =>
    (devlogIndex.match(/bl-tag p-category" href="\/tag\/fixture\/"/g) || []).length === 2
    && !devlogIndex.includes('/zh-tw/tag/')],
  // -- item 3: sitemap includes the new routes (base categoryUrls — missing entirely before this
  //    feature — and both term archives for the locale edition) --
  ['sitemap: base category archive is listed (categoryUrls existed for tags only, before this feature)', () =>
    sitemapXml.includes('<loc>https://example.com/category/press/</loc>')],
  ['sitemap: locale term archives are listed, locale-prefixed', () =>
    sitemapXml.includes('<loc>https://example.com/zh-tw/category/press/</loc>')
    && sitemapXml.includes('<loc>https://example.com/zh-tw/tag/fixture/</loc>')],
  ['sitemap: the locale blog index + its own posts are listed too', () =>
    sitemapXml.includes('<loc>https://example.com/zh-tw/devlog/</loc>')
    && sitemapXml.includes('<loc>https://example.com/zh-tw/devlog/a-signed-post/</loc>')],
  // -- reef#2554: `noindex:` frontmatter, and a form's thanks= target is noindex by default --
  ['🔴 #2554 noindex: true → robots noindex in the head, left out of sitemap.xml', () =>
    noindexPage('noindex-on').includes(ROBOTS_NOINDEX) && !inSitemap('noindex-on')],
  ['🔴 #2554 noindex: false (no form points here) → no robots meta, listed in sitemap.xml', () =>
    !noindexPage('noindex-off').includes('name="robots"') && inSitemap('noindex-off')],
  ['🔴 #2554 a form\'s thanks= target with no noindex key → noindex by default, out of sitemap.xml', () =>
    noindexPage('form-thanks-landing').includes(ROBOTS_NOINDEX) && !inSitemap('form-thanks-landing')],
  ['🔴 #2554 a thanks= target that says noindex: false → the explicit key wins (indexed, listed)', () =>
    !noindexPage('noindex-thanks-kept').includes('name="robots"') && inSitemap('noindex-thanks-kept')],
  ['🔴 #2554 a thanks= on a form without action=inbox is never wired → its page stays indexed', () =>
    !noindexPage('noindex-plain-target').includes('name="robots"') && inSitemap('noindex-plain-target')],
  ['🔴 #2554 the form page itself is not noindex — only the page it sends people to', () =>
    !noindexPage('noindex-forms').includes('name="robots"') && inSitemap('noindex-forms')
    && !noindexPage('form-thanks').includes('name="robots"') && inSitemap('form-thanks')],
  ['🔴 #2554 robots meta appears exactly once on a noindex page', () =>
    noindexPage('noindex-on').split('name="robots"').length === 2],
  // -- reef#2554 r2: the decision follows the emitted page, on every route kind --
  ['🔴 #2554 r2 a thanks= on a base blog post → that post is noindex and out of sitemap.xml; its sibling post is not', () =>
    noindexAt(NRDIST, 'devlog/thank-post') && !listedAt(NRDIST, '/devlog/thank-post/')
    && !noindexAt(NRDIST, 'devlog/other-post') && listedAt(NRDIST, '/devlog/other-post/')],
  ['🔴 #2554 r2 a thanks= on a zh-tw blog post → noindex, out of sitemap.xml', () =>
    noindexAt(NRDIST, 'zh-tw/devlog/thank-post') && !listedAt(NRDIST, '/zh-tw/devlog/thank-post/')],
  ['🔴 #2554 r2 thanks=/thanks.fr/ lands on content/thanks.fr.md (emitted thanks.fr/index.html) → noindex, out of sitemap.xml in either spelling', () =>
    noindexAt(NRDIST, 'thanks.fr') && !listedAt(NRDIST, '/thanks.fr') && !listedAt(NRDIST, '/thanks.fr/')],
  ['🔴 #2554 r2 thanks=/./dot-thanks and thanks=/index-thanks/index.html resolve to the page a browser lands on', () =>
    noindexAt(NRDIST, 'dot-thanks') && !listedAt(NRDIST, '/dot-thanks/')
    && noindexAt(NRDIST, 'index-thanks') && !listedAt(NRDIST, '/index-thanks/')],
  ['🔴 #2554 r2 a query/fragment target with NO noindex key → noindex, out of sitemap.xml (the `kept` control says noindex: false and stays)', () =>
    noindexAt(NRDIST, 'plain') && !listedAt(NRDIST, '/plain/')
    && !noindexAt(NRDIST, 'kept') && listedAt(NRDIST, '/kept/')],
  ['🔴 #2554 r2 locale and suffix targets, own noindex: true, and a site-layer noindex that blankets nothing', () =>
    noindexAt(NRDIST, 'zh-tw/thanks') && noindexAt(NRDIST, 'thanks.zh-tw') && noindexAt(NRDIST, 'explicit.zh-tw')
    && !noindexAt(NRDIST, 'ordinary') && listedAt(NRDIST, '/ordinary/')
    && !noindexAt(NRDIST, '') && listedAt(NRDIST, '/') && !noindexAt(NRDIST, 'contact') && listedAt(NRDIST, '/contact/')],
  ['🔴 #2554 r2 a thanks= at a page that does not exist builds, emits no page there and lists none', () =>
    !existsSync(join(NRDIST, 'missing')) && !readFileSync(join(NRDIST, 'sitemap.xml'), 'utf8').includes('/missing')],
  ['🔴 #2554 r2 root-mounted blog: home `noindex: true` reaches `/` (the blog index), the post a form thanks to is noindex too', () =>
    noindexAt(NBDIST, '') && noindexAt(NBDIST, 'post') && noindexAt(NBDIST, 'contact')],
  ['🔴 #2554 r2 a site whose every page is noindex → sitemap.xml is a valid, empty urlset', () => {
    const xml = readFileSync(join(NBDIST, 'sitemap.xml'), 'utf8');
    return !xml.includes('<url>') && /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">\n\n<\/urlset>\n$/.test(xml);
  }],
  ['🔴 #2554 r2 head and sitemap never disagree: no emitted page is both robots noindex and listed (main + every noindex build)', () =>
    [DIST, NRDIST, NBDIST, NIDIST, NCDIST, N4DIST, N5DIST].every((d) => noindexDisagreements(d).length === 0)],
  // -- reef#2554 r3: a page is the file its route is written to; a post's own flag is its own --
  ['🔴 #2554 r3 a post\'s own noindex: false wins over the thanks= that lands on it (indexed, listed); its own noindex: true needs no form', () =>
    !noindexAt(NIDIST, 'devlog/kept') && listedAt(NIDIST, '/devlog/kept/')
    && noindexAt(NIDIST, 'devlog/private') && !listedAt(NIDIST, '/devlog/private/')],
  ['🔴 #2554 r3 thanks=/done/index.html/ reaches the post written to done/index.html/index.html: head and sitemap both', () =>
    noindexAt(NIDIST, 'done/index.html') && !listedAt(NIDIST, '/done/index.html/')],
  ['🔴 #2554 r3 thanks=/fin/ and thanks=/parent/ name a file no route writes → the /fin/index.html/ post and the parent/index.html page stay indexed and listed', () =>
    !noindexAt(NIDIST, 'fin/index.html') && listedAt(NIDIST, '/fin/index.html/')
    // (sitemap.mjs's canonicalPath spells this content page's <loc> without the slash: `.html` reads as a file)
    && !noindexAt(NIDIST, 'parent/index.html') && (listedAt(NIDIST, '/parent/index.html/') || listedAt(NIDIST, '/parent/index.html'))],
  ['🔴 #2554 r3 thanks=/INDEX.HTML is not the home page: `/` stays indexed and listed', () =>
    !noindexAt(NIDIST, '') && listedAt(NIDIST, '/')],
  ['🔴 #2554 r3 thanks=/thank%26you/ lands on thank&you/index.html → noindex, out of sitemap.xml', () =>
    noindexAt(NIDIST, 'thank&you') && !listedAt(NIDIST, '/thank&you/')],
  // -- reef#2554 r4: one route is written per file; it alone decides head and sitemap --
  ['🔴 #2554 r4 a collided file is the post the build writes there (not the content page), for all four collisions — a control on the fixture, not on noindex', () =>
    ['shared', 'thanked', 'opened', 'hidden'].every((n) => readFileSync(join(NCDIST, 'devlog', n, 'index.html'), 'utf8').includes(`<title>${n[0].toUpperCase()}${n.slice(1)} post`))],
  ['🔴 #2554 r4 a post noindex: true over a content page noindex: false → noindex, out of sitemap.xml', () =>
    noindexAt(NCDIST, 'devlog/shared') && !listedAt(NCDIST, '/devlog/shared/')],
  ['🔴 #2554 r4 a thanks= on a post over a content page noindex: false → the post\'s thanks default wins: noindex, out of sitemap.xml', () =>
    noindexAt(NCDIST, 'devlog/thanked') && !listedAt(NCDIST, '/devlog/thanked/')],
  ['🔴 #2554 r4 a post noindex: false over a content page noindex: true → indexed and listed', () =>
    !noindexAt(NCDIST, 'devlog/opened') && listedAt(NCDIST, '/devlog/opened/')],
  ['🔴 #2554 r4 an unlisted post over a content page → the file is not listed by the page it displaced', () =>
    !listedAt(NCDIST, '/devlog/hidden/') && !listedAt(NCDIST, '/devlog/hidden')],
  ['🔴 #2554 r4 every collided file is listed at most once, and the uncollided page beside them is untouched', () => {
    const xml = readFileSync(join(NCDIST, 'sitemap.xml'), 'utf8');
    return ['shared', 'thanked', 'opened', 'hidden'].every((n) => xml.split(`/devlog/${n}`).length <= 2)
      && !noindexAt(NCDIST, 'alone') && listedAt(NCDIST, '/alone/');
  }],
  ['🔴 #2554 r4 the build log names each collision: both sources and the file', () =>
    ['shared', 'thanked', 'opened', 'hidden'].every((n) => NCLOG.text.includes(
      `sitetile: content/devlog/${n}.md and blog post "${n}" are both routed to devlog/${n}/index.html — only one of them is published there`))],
  // -- reef#2554 r5: decided after the build, over the files it wrote --
  ['🔴 #2554 r5 /x//y/ and /x/y/ are one file: the content page Astro rendered there is noindex, and neither spelling is listed', () =>
    readFileSync(join(N4DIST, 'x/y/index.html'), 'utf8').includes('<title>xy-page') && noindexAt(N4DIST, 'x/y')
    && !listedAt(N4DIST, '/x/y/') && !listedAt(N4DIST, '/x//y/')],
  ['🔴 #2554 r5 a form on a displaced page reaches no HTML, so its thanks= target stays indexed and listed', () =>
    !readFileSync(join(N4DIST, 'devlog/shared/index.html'), 'utf8').includes('name="thanks_to"')
    && !noindexAt(N4DIST, 'public') && listedAt(N4DIST, '/public/')],
  ['🔴 #2554 r5 the displaced page\'s post is the file\'s producer: listed once with its own lastmod', () => {
    const xml = readFileSync(join(N4DIST, 'sitemap.xml'), 'utf8');
    return xml.includes('<loc>https://example.com/devlog/shared/</loc>\n    <lastmod>2026-01-02</lastmod>') && xml.split('/devlog/shared/').length === 2;
  }],
  // -- reef#2554 r6: targets come from the forms sitetile emitted; a robots meta is merged --
  ['🔴 #2554 r6 a thanks_to inside an embed\'s <template> or a third-party form is not a thanks target: /template-target/ stays indexed and listed (a control: both embeds reached the page)', () =>
    readFileSync(join(N5DIST, 'embedded/index.html'), 'utf8').includes('<template><form action="/__reef/inbox"')
    && readFileSync(join(N5DIST, 'third-party/index.html'), 'utf8').includes('action="https://forms.example/submit"')
    && !noindexAt(N5DIST, 'template-target') && listedAt(N5DIST, '/template-target/')],
  ['🔴 #2554 r6 a real inbox form\'s thanks target with its own `index,follow` robots meta → one robots meta, `follow, noindex`', () => {
    const h = readFileSync(join(N5DIST, 'indexable.html'), 'utf8');
    return h.includes('<meta name="robots" content="follow, noindex">') && (h.match(/name="robots"/g) || []).length === 1
      && readFileSync(join(N5DIST, 'contact/index.html'), 'utf8').includes('name="thanks_to" value="/indexable.html"');
  }],
  // -- non-Lingo / non-archive pages stay byte-identical — the other 90 checks above (home,
  //    blocks, markers, forms, custom-theme, byline, feed, icons, nav …) never changed and all
  //    still pass unmodified against this same build, which is the byte-identical proof: nothing
  //    in this feature altered a single non-Lingo, non-archive code path. --

  // -- round 4 (R3-P2-1 / R3-P2-2 / R3-P3-1): scheme-check.md, the fixture this repo never had --
  ['🔴 scheme-check: no disallowed scheme reaches any href=/src=/action=/srcset=/data-cart-href attribute, or any inline <script> location assignment, anywhere on the page', () =>
    disallowedSchemeHits(schemeCheck).length === 0],
  // CONTROL for the check above: the fixture's own explanatory prose deliberately quotes a
  // disallowed destination inside plain text (`<span class="st-code">…action="javascript:…"…`)
  // — if the check above were a naive `.includes('javascript:')` instead of a tag-anchored scan,
  // it would report a false hit on this page's OWN copy and could never go green here. Proves
  // the negative check just above is not vacuously true because it can't see the page's text.
  ['🔴 the disallowed-scheme scan is tag-anchored, not a raw-text search (control: the fixture prose itself quotes "javascript:" in plain text)', () =>
    schemeCheck.includes('action="javascript:') && disallowedSchemeHits(schemeCheck).length === 0],
  ['scheme-check: form action= with a disallowed scheme emits no action= at all and disables the submit button', () => {
    const first = schemeCheck.slice(schemeCheck.indexOf('<form class="st-form"'), schemeCheck.indexOf('</form>') + '</form>'.length);
    return !/action=/.test(first.slice(0, first.indexOf('>')))
      && /<button class="st-form-submit" type="submit" disabled>Send<\/button>/.test(first);
  }],
  ['scheme-check: the safe sibling form still posts to its own action (control — the check above did not just turn every form off)', () =>
    /<form class="st-form" action="\/safe-contact" method="post">/.test(schemeCheck)],
  ['scheme-check: header-cta with a disallowed scheme degrades to a plain span, label intact', () =>
    /<span class="rf-header-cta">Buy now<\/span>/.test(schemeCheck)],
  ['scheme-check: header-actions-cart-href is gated at its declaration point — never reaches data-cart-href, even though the cart IS wired (data-cart-guild present proves the slot was actually exercised, not skipped)', () =>
    schemeCheck.includes('data-cart-guild="scheme-check-cart"') && !schemeCheck.includes('data-cart-href=')],
  // P3-2 (round 1 review): this used to regex the href on the two rel=icon links but only check
  // the badge ATTRIBUTE on apple-touch-icon — the `none` fixture happened to cover the icon links'
  // attribute too, so the gap here was invisible without reading which fixture exercises which
  // assertion. Now every generated link on this page proves both its href AND its attribute.
  ['scheme-check: favicon/apple-touch-icon fall back to the generated paths when the mark is a disallowed scheme, and every generated link carries data-generated="badge"', () =>
    /<link rel="icon"[^>]*href="\/favicon\.ico"[^>]*data-generated="badge"/.test(schemeCheck)
    && /<link rel="icon"[^>]*href="\/favicon\.svg"[^>]*data-generated="badge"/.test(schemeCheck)
    && schemeCheck.includes('<link rel="apple-touch-icon" href="/apple-touch-icon.png" data-generated="badge">')],
  ['scheme-check: the fonts stylesheet (and its preconnects) are omitted entirely when fonts: is a disallowed scheme', () =>
    !schemeCheck.includes('fonts.googleapis') && !schemeCheck.includes('fonts.gstatic')],
  ['scheme-check: collection — the hostile item\'s card-wide GH link and learn link both drop (span, not <a>), the safe sibling\'s cover/GH/learn anchors all stay live (control)', () =>
    !/<a class="st-item-gh"[^>]*href="javascript/.test(schemeCheck)
    && /<h3>Hostile item<\/h3>/.test(schemeCheck)
    && /<a class="st-item-cover" href="\/safe-learn" aria-label="Safe item"><\/a>/.test(schemeCheck)
    && /<a class="st-item-gh" href="https:\/\/github\.com\/example\/safe-scheme-check" target="_blank" rel="noopener">/.test(schemeCheck)
    && /<a class="st-item-learn" href="\/safe-learn">/.test(schemeCheck)],
  ['scheme-check: grid — the hostile whole-cell link renders no <a> (just the label + chevron), the safe sibling\'s <a> is live (control)', () =>
    /<div class="st-cell">\s*<h3>Hostile cell<\/h3>/.test(schemeCheck)
    && /<a class="st-cell st-cell-link group" href="\/safe-grid">/.test(schemeCheck)],
  ['scheme-check: gallery — same shape, safe sibling live (control)', () =>
    /<div class="st-gal-cell">\s*<h3>Hostile gallery cell<\/h3>/.test(schemeCheck)
    && /<a class="st-gal-cell st-cell-link group" href="\/safe-gallery">/.test(schemeCheck)],
  ['scheme-check: carousel — same shape, safe sibling live (control)', () =>
    /<div class="st-car-cell st-gal-cell">\s*<h3>Hostile carousel cell<\/h3>/.test(schemeCheck)
    && /<a class="st-car-cell st-gal-cell st-cell-link group" href="\/safe-carousel">/.test(schemeCheck)],
  ['scheme-check: people — a disallowed-scheme name link degrades to plain text (no <a> around it), the safe sibling\'s name link is live (control)', () =>
    /<h3 class="st-person-name">\s*Hostile person\s*<\/h3>/.test(schemeCheck)
    && /<h3 class="st-person-name">\s*<a href="\/safe-person">Safe person<\/a>\s*<\/h3>/.test(schemeCheck)],
  ['scheme-check: people — an SVG data: portrait is dropped (no <img> at all), the raster PNG data: sibling still renders (the check must tell the two data: forms apart, not reject every data: URI)', () =>
    !schemeCheck.includes('data:image/svg+xml')
    && /<img class="st-img" src="data:image\/png;base64,iVBORw0KGgo=" alt="Safe portrait"/.test(schemeCheck)],
  ['scheme-check: people links: row — the disallowed entry drops to a plain span, the safe entry stays a live <a> (control)', () =>
    /<span class="st-person-link">Bad<\/span>/.test(schemeCheck)
    && /<a class="st-person-link" href="\/safe-person-link">Good<\/a>/.test(schemeCheck)],
  ['scheme-check: tagcloud — the disallowed tag drops to a span, the safe tag stays a live <a>, and a protocol-relative destination is admitted unchanged (R2-P3-3: an author who can write `//x` can already write `https://x`)', () =>
    /<span class="st-tag">Bad tag<\/span>/.test(schemeCheck)
    && /<a class="st-tag" href="\/safe-tag">Good tag<\/a>/.test(schemeCheck)
    && /<a class="st-tag" href="\/\/example\.test\/x" target="_blank" rel="noopener">Protocol-relative tag<\/a>/.test(schemeCheck)],
  // 🩸 the section's OWN id (slugified from its "Background image" heading) contains the literal
  // substring "background-image" — a bare `.includes('background-image')` on the tag would pass
  // by matching the id, not by proving the absence of a live style. Checked for `style="` (what
  // `bgOk ? ' style="…"' : ''` actually toggles) instead, which the id cannot forge.
  ['scheme-check: hero bg= with a disallowed scheme renders no background-image at all (no style= attribute on the section)', () => {
    const m = /<section class="st-hero st-full-bleed" id="s9-background-image"[^>]*>/.exec(schemeCheck);
    return !!m && !m[0].includes('style=');
  }],
  // round 5 (R4-P3-6): a SAFE bg= must still emit a QUOTED, CSS-escaped url() — proves the fix
  // did not just make disallowed schemes disappear, it changed what a SAFE one looks like too.
  ['scheme-check: hero bg= with a SAFE destination emits a quoted url() (control for R4-P3-6 — a bare url() is the CSS-declaration-injection shape)', () =>
    /id="s\d+-safe-background-image-control"[^>]*style="background-image:url\(&quot;\/safe-bg\.jpg&quot;\)"/.test(schemeCheck)],
  // round 5 (R4-P3-6): the review's own `)`/`;` CSS-declaration-injection payload, reproduced —
  // the ENTIRE value, `)`/`;` included, must stay inside the one quoted CSS string: the style
  // attribute's value must be EXACTLY `background-image:url("…")`, nothing after the closing
  // quote/paren, so no second declaration can have opened.
  ['🔴 scheme-check: hero bg= cannot inject a CSS declaration via `)`/`;` in an otherwise-safe URL', () => {
    const m = /<section class="st-hero st-full-bleed" id="s\d+-css-injection-guard"[^>]*\sstyle="([^"]*)"/.exec(schemeCheck);
    return !!m && m[1] === 'background-image:url(&quot;/safe-bg.jpg);position:fixed;inset:0;background:red&quot;)';
  }],
  // round 5 (R4-P3-1): share-image:/og-image: reaching og:image/twitter:image with no gate.
  ['🔴 scheme-check: share-image with a disallowed scheme emits no og:image/twitter:image meta at all', () =>
    !/<meta property="og:image"/.test(schemeCheck) && !/<meta name="twitter:image"/.test(schemeCheck)
    && /<meta name="twitter:card" content="summary">/.test(schemeCheck)],
  // round 5 (R4-P3-2): a blog card's featured image is gated at parsePost's own declaration —
  // covered below by the dedicated blog/svg-image-post.md fixture, not here (this page carries no
  // blog corpus of its own).
  // round 5 (R4-P1-1 "6 of 14" / R4-P3-5): the coral types scheme-check.md did not yet cover —
  // cta/social/timeline/faq/prose/embed, closing 8/14 → 14/14.
  ['scheme-check: cta — the hostile primary button (button=) drops to plain text, the safe secondary (a body link paragraph) stays a live <a> (control)', () =>
    /<span class="st-cta-btn st-cta-btn-primary">Hostile CTA<\/span>/.test(schemeCheck)
    && /<a class="st-cta-btn st-cta-btn-secondary" href="\/safe-cta"[^>]*>Safe CTA/.test(schemeCheck)],
  ['scheme-check: social — the hostile link (first, primary) drops, the safe sibling (second, secondary) stays live (control)', () =>
    /<span class="st-social-btn st-social-btn-primary">Bad social<\/span>/.test(schemeCheck)
    && /<a class="st-social-btn st-social-btn-secondary" href="\/safe-social"[^>]*>Safe social/.test(schemeCheck)],
  ['scheme-check: timeline renders with no gated destination of its own (structural coral — no href/src in its own template)', () =>
    /<p class="st-tl-year"[^>]*>2026<\/p>/.test(schemeCheck)],
  ['scheme-check: faq renders (structural coral — no href/src in its own template)', () =>
    /<summary class="st-faq-q"/.test(schemeCheck)],
  ['scheme-check: prose — a trailing hostile link-only paragraph drops to plain text, the safe sibling in the SAME paragraph stays a live CTA button (control)', () =>
    /<span class="st-prose-btn st-prose-btn-primary">Bad prose link<\/span>/.test(schemeCheck)
    && /<a class="st-prose-btn st-prose-btn-secondary" href="\/safe-prose"[^>]*>Safe prose/.test(schemeCheck)],
  ['scheme-check: embed — the accepted, documented residual (raw HTML passthrough is embed\'s own doctrine, not a gap this fix closes)', () =>
    /class="st-embed"/.test(schemeCheck) && /Embed passthrough control\./.test(schemeCheck)],
  // round 5 (R4-P2-1): the widened scan run over EVERY page the primary build produced, plus
  // rss.xml/sitemap.xml/search-index.json/reef-posts.json — not just scheme-check.md. This is the
  // assertion that would have caught R4-P1-1 (the blog family was never on scheme-check.md and
  // never will be — it needs real posts, which is what the hostile-blog-site build below is for;
  // this one instead proves the WIDENED SCAN ITSELF doesn't introduce a false positive against the
  // primary build's own ~30 pages of otherwise-legitimate content).
  ['🔴 site-wide (primary build): disallowedSchemeHits() finds zero hits across every built page + rss.xml + sitemap.xml + search-index.json + reef-posts.json', () => siteWideHits.length === 0],
  // -- round 5 (R4-P1-1): the isolated hostile-blog-site build — permalink/blog-url-pattern/
  // blog-path/blog-category-base/blog-tag-base, the SITE-LEVEL fields a single-page fixture
  // cannot exercise (see buildHostileBlogFixture's own header for why this needed a second build).
  ['🔴 hostile-blog-site: zero disallowedSchemeHits across every page + rss.xml + sitemap.xml + search-index.json + reef-posts.json', () => hostileSiteWideHits.length === 0],
  ['hostile-blog-site: the blog index is reachable at the SAFE configured blog-path (/diary), not reset by the hostile blog-url-pattern', () =>
    existsSync(join(HDIST, 'diary', 'index.html'))],
  ['🔴 hostile-blog-site: a post whose OWN permalink is javascript:void(0) gets a real internal URL, not the raw scheme (R4-P1-1 concrete input #1)', () =>
    /<a class="bl-entry-link u-url" href="\/diary\/hostile-permalink-post">/.test(hostileIndex)
    && !hostileIndex.includes('javascript:')],
  ['🔴 hostile-blog-site: a SIBLING post with NO permalink override of its own is ALSO poisoned by the site-wide blog-url-pattern, and ALSO degrades safely (R4-P1-1\'s "poisons every post" claim, reproduced and closed)', () =>
    /<a class="bl-entry-link u-url" href="\/diary\/safe-post">/.test(hostileIndex)],
  ['🔴 hostile-blog-site: the poisoned post\'s own page — prev/next nav, breadcrumb/back-link — carries no javascript: scheme anywhere', () =>
    !hostilePermalinkPost.includes('javascript:') && /href="\/diary\/safe-post"/.test(hostilePermalinkPost)],
  ['🔴 hostile-blog-site: the sibling post\'s own page is equally clean', () =>
    !hostileSafePost.includes('javascript:') && /href="\/diary\/hostile-permalink-post"/.test(hostileSafePost)],
  ['🔴 hostile-blog-site: rss.xml carries no javascript: scheme in any <link> (R4-P1-1\'s exact `https://example.comjavascript:void(0)` failure, reproduced and closed)', () =>
    !hostileRss.includes('javascript:')],
  ['🔴 hostile-blog-site: sitemap.xml carries no javascript: scheme in any <loc>', () =>
    !hostileSitemap.includes('javascript:')],
  ['🔴 hostile-blog-site: the tag archive/chip built from a disallowed blog-tag-base resolves to the historic /tag default, not the raw scheme ("term-archive URLs")', () =>
    /href="\/tag\/news\/"/.test(hostileIndex) && !/href="javascript/.test(hostileIndex)],
  ['hostile-blog-site: the category archive route itself still exists at its own fixed /category/<slug>/ location (the physical route, unaffected by blog-category-base — only LINKS to it read that field)', () =>
    existsSync(join(HDIST, 'category', 'team', 'index.html')) && /Team|team/.test(hostileCategoryArchive)],
  ['hostile-blog-site: search-index.json (blog-search: true here) carries a safe `u` for every row', () => {
    const rows = JSON.parse(readFileSync(join(HDIST, 'search-index.json'), 'utf8'));
    return rows.length === 4 && rows.every((r) => typeof r.u === 'string' && !r.u.includes('javascript:'));
  }],
  // reef#2160: the bubble searches the index from the browser, so a site with posts names the index
  // on its mount and the index carries rows even where `blog-search` (the header magnifier) is off.
  // Neither fixture declares `packages: blog`: the hostile site holds posts under a _site.md that
  // never says so (the blogInstalled second arm — a live site is shaped like this), the primary
  // site holds 3 base posts (+1 zh-TW translation, not a row) under `packages: lingo`.
  ['reef#2160 hostile-blog-site (posts, no `packages: blog`): the bubble mount carries data-search-index="/search-index.json"', () =>
    /<div data-dynamic-coral="inbox-bubble"[^>]* data-search-index="\/search-index\.json"[^>]*><\/div>/.test(hostileIndex)],
  // `inbox-bubble-color: accent` (hostile fixture only): the mount points the coral's two knobs at
  // the theme tokens, verbatim. The primary build sets no key, so no mount there carries a style.
  ['inbox-bubble-color: accent: the built mount carries exactly the theme-accent style', () =>
    occIn(hostileIndex, 'data-dynamic-coral="inbox-bubble"') === 1
    && /<div data-dynamic-coral="inbox-bubble"[^>]* style="--reef-inbox-accent:var\(--gd-accent\);--reef-inbox-on-accent:var\(--gd-accent-ink,#fff\)"><\/div>/.test(hostileIndex)],
  ['inbox-bubble-color unset (primary build): no bubble mount carries a style attribute', () =>
    occIn(html, 'data-dynamic-coral="inbox-bubble"') === 1 && occIn(markers, 'data-dynamic-coral="inbox-bubble"') === 1
    && !/<div data-dynamic-coral="inbox-bubble"[^>]*\sstyle=/.test(html + markers)],
  ['reef#2160 primary build (posts, no blog-search): the bubble mount carries data-search-index, and the magnifier is still off', () =>
    /<div data-dynamic-coral="inbox-bubble"[^>]* data-search-index="\/search-index\.json"[^>]*><\/div>/.test(html) && !html.includes('data-search-toggle')],
  ['reef#2160 primary build (no blog-search, bubble default on): search-index.json carries its 3 base posts, each with t/u/d', () => {
    const rows = JSON.parse(readFileSync(join(DIST, 'search-index.json'), 'utf8'));
    return rows.length === 3 && rows.every((r) => typeof r.t === 'string' && typeof r.u === 'string' && typeof r.d === 'string');
  }],
  ['reef#2160 site off (ko-kr: inbox-bubble: off): no mount, so no data-search-index either', () =>
    !siteOff.includes('data-search-index')],
  // -- #31: a safe absolute permalink is an external canonical, not a route --------------------
  ['🔴 hostile-blog-site: a post with an absolute permalink gets NO page of its own — no directory named after its scheme or host, none at its slug', () =>
    !existsSync(join(HDIST, 'https:')) && !existsSync(join(HDIST, 'https'))
    && !existsSync(join(HDIST, 'old-site.example')) && !existsSync(join(HDIST, 'diary', 'migrated-post'))],
  ['🔴 hostile-blog-site: the blog index links the absolute permalink verbatim', () =>
    hostileIndex.includes(`<a class="bl-entry-link u-url" href="${MIGRATED_PERMALINK}">`)],
  ['🔴 hostile-blog-site: rss.xml gives the absolute permalink as the item <link> verbatim, not glued onto the origin', () =>
    hostileRss.includes(`<link>${MIGRATED_PERMALINK}</link>`) && !hostileRss.includes(`https://example.com${MIGRATED_PERMALINK}`)],
  ['🔴 hostile-blog-site: sitemap.xml omits the absolute permalink, and every <loc> it does emit is on this site\'s own origin', () => {
    const locs = [...hostileSitemap.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]);
    assert.ok(locs.length > 0, 'the sitemap lists something');
    assert.deepEqual(locs.filter((l) => !l.startsWith('https://example.com/')), [], 'these <loc>s are not on the site origin');
    return !hostileSitemap.includes('old-site.example');
  }],
  ['🔴 the feed scan sees an origin-glued URL: siteWideSchemeHits flags `origin + absolute` and `origin + javascript:` in rss/sitemap, and passes a clean pair', () => {
    const dirty = siteWideSchemeHits(HDIST, [],
      `<link>https://example.com${MIGRATED_PERMALINK}</link><link>https://example.comjavascript:void(0)</link>`,
      '<loc>https://example.comhttps://old-site.example/x/</loc>');
    const clean = siteWideSchemeHits(HDIST, [],
      `<link>${MIGRATED_PERMALINK}</link><link>https://example.com:8443/diary/</link>`,
      '<loc>https://example.com/diary/</loc>');
    return dirty.filter((h) => /^(rss|sitemap)\.xml:/.test(h)).length === 3
      && clean.filter((h) => /^(rss|sitemap)\.xml:/.test(h)).length === 0;
  }],
  // round 5 (R4-P3-2): the SVG-featured-image post's card must render with NO <img> at all (the
  // gate at parsePost's own declaration means the ENTRY still shows — only the image drops).
  ['🔴 hostile-blog-site: a post whose first body image is an SVG data: URI drops the card image entirely, everywhere the card renders (the entry itself still shows)', () =>
    /<a class="bl-entry-link u-url" href="\/diary\/svg-image-post">/.test(hostileIndex)
    && !/data:image\/svg\+xml/.test(hostileIndex)
    && !/<img class="bl-entry-img u-featured"/.test(hostileIndex)],
  // -- dynamic-coral CSS: one site, one cascade --------------------------------------------
  // The owner's rule is that a site is wholly legacy or wholly layered. That is an invariant over
  // the WHOLE emitted site, so it is checked over every emitted page rather than over a sample:
  // a stamp that reaches 27 of 28 pages satisfies any spot check and still ships a half-layered
  // site, where inbox-bubble (mounted site-wide by default) injects legacy CSS on one page and
  // layered CSS on its neighbour.
  ['🔴 dynamic-coral-css: a DECLARED site stamps the document root of EVERY page it emits', () => {
    assert.ok(declaredStamp.total > 20, `expected the full fixture route spread, got ${declaredStamp.total} pages`);
    assert.deepEqual(declaredStamp.without, [], 'these pages carry no declaration on <html>');
    return true;
  }],
  ['🔴 dynamic-coral-css: the declared arm covers the routes a per-route stamp forgets (404, archives, search, preview, /language, every locale)', () =>
    ['404.html', 'tag/fixture/index.html', 'category/press/index.html', 'preview/index.html',
     'language/index.html', 'zh-tw/index.html', 'ja-jp/index.html', 'ko-kr/index.html']
      .every((page) => declaredStamp.withAttr.includes(page))],
  ['🔴 dynamic-coral-css: a route rendering SiteLayout with a HAND-BUILT meta is stamped too — the stamp is not threaded through props', () =>
    declaredStamp.withAttr.includes('handbuilt-meta/index.html')],
  ['🔴 dynamic-coral-css: an UNDECLARED site stamps nothing, on any page', () => {
    assert.ok(undeclaredStamp.total > 20, `expected the full fixture route spread, got ${undeclaredStamp.total} pages`);
    assert.deepEqual(undeclaredStamp.withAttr, [], 'these pages carry a declaration the site never made');
    return true;
  }],
  ['🔴 dynamic-coral-css: an undeclared site\'s <html> is byte-identical to the pre-declaration tag — absent, not empty', () =>
    /<html lang="en" data-lingo-root>/.test(readFileSync(join(DIST, '404.html'), 'utf8'))
    && !readFileSync(join(DIST, '404.html'), 'utf8').includes(CORAL_CSS_ATTR)],
  ['🔴 dynamic-coral-css: a DECLARED site names reef.corals between reef.base and the theme, on EVERY page', () => {
    assert.ok(declaredOrder.total > 20, `expected the full fixture route spread, got ${declaredOrder.total} pages`);
    assert.deepEqual(declaredOrder.without, [], 'these pages carry the wrong layer-order statement');
    return true;
  }],
  ['🔴 dynamic-coral-css: an UNDECLARED site emits the pre-declaration layer-order statement verbatim, on EVERY page', () => {
    assert.ok(undeclaredOrder.total > 20, `expected the full fixture route spread, got ${undeclaredOrder.total} pages`);
    assert.deepEqual(undeclaredOrder.without, [], 'these pages no longer emit the statement they always emitted');
    return true;
  }],
  ['🔴 dynamic-coral-css: the coral layer is not named anywhere on an undeclared site — not in the statement, not in any style it emits', () =>
    undeclaredOrder.polluted.length === 0],
  // reef#2301 — the announce card, script off: real markup, × hidden, the guard right after it,
  // and no other fixture page pays for any of it.
  ['announce card: server markup is whole with JS off, × ships hidden, the guard follows the card', () => {
    const page = readFileSync(join(DIST, 'announce-card/index.html'), 'utf8');
    const card = /<aside class="rf-announce-card"[^>]*>[\s\S]*?<\/aside>\s*<script>/.exec(page);
    assert.ok(card, 'no card, or the guard is not its next sibling');
    assert.match(card[0], /<a class="rf-announce-t" href="\/blocks\/">Spring class now enrolling<\/a>/);
    assert.match(card[0], /<button type="button" class="rf-announce-x" aria-label="Close" hidden>/);
    assert.equal(occIn(html, 'rf-announce'), 0, 'the home fixture (no announce) carries announce markup or script');
    return true;
  }],
  // 🔴 THE CONTROL ARM (R3-P2-2's identity-swap experiment, per the review): this suite cannot
  // prove it is a check rather than a tautology from its own green run alone — round 3 measured
  // the opposite failure (13 files' worth of gates reverted to the identity function and the
  // smoke still said PASS). Run once by hand, not wired into this file (a permanently-committed
  // "make the app unsafe" switch has no place in a security fix): replace `site-core.js`'s
  // `safeHref`/`safeSrc` bodies with `(x) => x` in a scratch copy, rebuild, run this smoke against
  // it, and confirm every scheme-check assertion above goes red. Recorded in REPORT-linkdest.md
  // (第四輪) with the exact commands and the red output, exactly as round 3 recorded its own.
];

let fail = 0;
for (const [name, fn] of checks) {
  let ok = false;
  let why = '';
  try { ok = fn(); } catch (e) { ok = false; why = String(e?.message || e).split('\n')[0]; }
  console.log(`  ${ok ? '✓' : '✗'} ${name}`);
  // An assertion's own message is the reason a red check is red; printed so a failure names itself.
  if (!ok && why) console.log(`      ${why}`);
  if (!ok) fail++;
}
if (unaccounted.length) console.log('  ⚠ unaccounted scripts:\n    ' + unaccounted.join('\n    '));
if (!scriptGolden.ok) {
  console.log(`  ⚠ script inventory differs from the golden (${scriptGolden.differences.length}):\n    ` + scriptGolden.differences.join('\n    '));
  console.log(`    If every line above is a change you meant: ${REGENERATE}\n    (${REGENERATE_THEN}).`);
}
// Printed even when green, like the data blocks below: what the golden covered in this run.
console.log(`  · script inventory: ${scriptGolden.counts.pages} pages, ${scriptGolden.counts.scripts} scripts (${scriptGolden.counts.inline} inline, ${scriptGolden.counts.external} external), ${scriptGolden.counts.jsFiles} script files (.js, .mjs)`);
// Printed even when green: what this gate declined to inspect is part of its result, not a detail.
if (dataBlocks.length) console.log(`  · ${dataBlocks.length} non-executable data blocks skipped (${[...new Set(dataBlocks.map((a) => (/type\s*=\s*"([^"]*)"/i.exec(a) || [, '?'])[1]))].join(', ')})`);
if (badChunks.length) console.log('  ⚠ unaccounted chunks: ' + badChunks.join(', '));
if (GOLDEN_MODE === 'write') {
  // Writing the golden is never a passing check: every script comparison above was of this build
  // with the file this run wrote from it. Say so last, where it is read, and exit non-zero.
  console.log(`\n❌ sitetile-astro smoke: NOT A PASSING RUN — the script inventory golden was REGENERATED by this run (${GOLDEN_SWITCH}=write).`
    + `\n   It must be reviewed and committed: read \`git diff -- ${GOLDEN_PATH}\` line by line, commit it with the change that caused it,`
    + `\n   then run the smoke again without ${GOLDEN_SWITCH}. The other checks: ${checks.length - fail}/${checks.length}${fail === 0 ? '' : ` (${fail} FAILED)`}.`
    + `\n   Exit ${smokeExitCode({ failed: fail, regenerated: true })}.`);
} else {
  console.log(`\n${fail === 0 ? '✅ sitetile-astro smoke PASS' : `❌ smoke FAIL (${fail})`} (${checks.length - fail}/${checks.length})`);
}
process.exit(smokeExitCode({ failed: fail, regenerated: GOLDEN_MODE === 'write' }));
