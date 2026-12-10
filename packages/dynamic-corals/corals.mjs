// The one table describing every dynamic coral this repo builds: its source file, whether
// build.mjs bundles it (esbuild) or only stamps a hand-written self-contained file, whether the
// published body is minified (`minify: true`, esbuild `--minify --charset=utf8`), and whether
// it is a REGISTRY PARTICIPANT.
//
// 🔴 Turning `minify` on for a coral changes its published bytes, so it needs a version bump like
// any other change: a rebuild of an already-published version refuses with "the content differs".
//
// Registry participant: requires a source manifest.json, has it validated, and build.mjs may
// write an immutable <registry>/versions/<coral>/<version>/ for it.
// Local-only (not a registry participant): build.mjs still produces its generated local artifact
// (<coral>/<coral>.js), but requires no manifest and never touches the registry — qr and drawer
// are served through Cardtile's own embed step (see packages/cardtile/serve/gen-assets.mjs), not
// through a registry channel; the sitetile section corals are bundled into the page by Astro.
//
// Plain data, no side effects, and no import beyond what the data needs — this has to stay
// importable on a bare checkout with no node_modules anywhere. build.mjs itself is NOT importable
// for that purpose: it throws at load time when it finds no esbuild and runs the whole build loop
// as a side effect. This file is what build.mjs, and anything else that needs to ask "which corals
// are bundled" or "which are registry participants", reads instead of scraping build.mjs's source.
export const CORALS = {
  'events': { src: 'events-client.mjs', bundle: true, registry: true },
  'square-shop': { src: 'square-shop.js', bundle: false, registry: true },
  // Self-contained by design, not by accident: a dynamic coral must install
  // byte-for-byte into feelreef's own pages or a sitetile static build, so it
  // has no imports to bundle. Minified, not bundled: the source is mostly comments
  // and indentation, and the published file is what every page that mounts the
  // bubble downloads. Minifying adds no import, so it still installs as one file
  // (inbox-bubble/minified-artifact.test.mjs compares what the two export).
  'inbox-bubble': { src: 'inbox-bubble.js', bundle: false, minify: true, registry: true },
  'qr': { src: 'qr-client.mjs', bundle: true, registry: false },
  'drawer': { src: 'drawer-client.mjs', bundle: true, registry: false },
  // Same split as events: the client is four lines of mounting and imports the node-tested core,
  // so the logic that decides what an amount is has exactly one home.
  'sponsor': { src: 'sponsor-client.mjs', bundle: true, registry: true },
  // And again: a few lines of mounting over a core that node drives against a real saved page.
  'repo-facts': { src: 'repo-facts-client.mjs', bundle: true, registry: true },
  // Same split once more: mounting over a core node drives with a fake clock; the countdown math and
  // the split-flap card are shared modules (../shared/countdown-parts.mjs, ../shared/flip.mjs).
  'countdown': { src: 'countdown-client.mjs', bundle: true, registry: true },
  // And once more: mounting over an item core, which imports the shared corner dock
  // (../shared/dock.mjs) — the same base inbox-bubble carries a verbatim copy of.
  'dock': { src: 'dock-client.mjs', bundle: true, registry: true },
  // sitetile section behaviour (tile-lab#52 phase 2): what used to be a section component's hoisted
  // <script>. Local-only like qr/drawer — sitetile's component imports the client source and Astro
  // bundles it into the page; the built <coral>.js is for a host that serves corals itself.
  'grid-masonry': { src: 'grid-masonry-client.mjs', bundle: true, registry: false },
  'grid-filter': { src: 'grid-filter-client.mjs', bundle: true, registry: false },
  'hero-parallax': { src: 'hero-parallax-client.mjs', bundle: true, registry: false },
  'carousel': { src: 'carousel-client.mjs', bundle: true, registry: false },
  'carousel-hero': { src: 'carousel-hero-client.mjs', bundle: true, registry: false },
  // Click-to-edit words in a framed preview: mounting over a core node drives against real renders.
  // A registry participant: the host that frames the page loads it from the registry channel like
  // any other coral. Its metadata says `listed: false`, so a public catalog does not offer it — a
  // host injects it into its own preview; a site owner never installs it on a page.
  'text-edit': { src: 'text-edit-client.mjs', bundle: true, registry: true },
};

export const REGISTRY_CORALS = Object.keys(CORALS).filter((name) => CORALS[name].registry);
export const LOCAL_ONLY_CORALS = Object.keys(CORALS).filter((name) => !CORALS[name].registry);
