# @tile/build — the page-generation half of a site build

An IR directory in, a directory of plain static HTML out.

This package is the machinery that turns a site's markdown IR into pages: collect the IR into the
`site_pages` shape, stage it into the renderer (`packages/sitetile/astro`), run `astro build`, put
the renderer back. That is the whole of how a page is produced, and it is here, in public, under
MIT, because a site you can export but not rebuild is not a site you own.

## The three-line rebuild

```
git clone https://github.com/CVERInc/tile.git engine
(cd engine/packages/sitetile/astro && npm install)
node engine/packages/build/cli.mjs ./ir ./dist --theme ./theme.css --site-url https://your-domain.example
```

`./ir` is the site's exported IR directory — `home.md`, `_site.md`, `legal/terms.md`, `zh-tw/…`,
`posts/…`. `./theme.css` is the compiled stylesheet that ships beside it. `./dist` is the result:
static HTML. Serve it with anything.

`--theme` is in the line because a site whose `_site.md` declares a `theme:` refuses to build
without it, rather than quietly producing a site wearing only the baseline skin. Drop it if your IR
declares none. Add `--assets ./assets` for the site's own media; `node engine/packages/build/cli.mjs`
with no arguments prints the rest.

## Compile a theme

A site's look is a structured document, `ir/_theme.md`: tokens (colours, type, shape), a handful
of layout switches, and an optional block of custom CSS for whatever the vocabulary cannot say. The
build does not read it. It reads two things the **compiler** makes from it:

- `theme.css`, which you pass to the build as `--theme`;
- a few keys in `_site.md` (`theme:`, `fonts:`, `announce:`, the layout switches), which the
  renderer reads as config, not as CSS. `theme:` is also the name the build stages the stylesheet
  under, so without it your `theme.css` is never looked up.

Write the source:

````md
---
name: harbour
gd-bg: #fbf8f3
gd-text: #2b2320
gd-accent: #b4532a
gd-font-size: 18px
type-scale: 1.25
button: pill
surface-sand: #efe6d8
fonts: https://fonts.example/harbour.css
---

```css
.st-hero h1 { letter-spacing: -0.02em; }
```
````

Compile it, then build with the result:

```
node engine/packages/build/theme/cli.mjs ./ir/_theme.md ./theme.css
node engine/packages/build/cli.mjs ./ir ./dist --theme ./theme.css --site-url https://your-domain.example
```

The first line writes `theme.css` and prints the `_site.md` keys this theme owns, one `key: value`
per line:

```
theme: harbour
fonts: https://fonts.example/harbour.css
button: pill
```

Put those in `ir/_site.md` (replace any earlier values; delete a theme-owned key the theme no longer
sets — `_theme.md` is their source). The compiler does not edit `_site.md` for you: it is your file
and the rest of it is not the compiler's business. Then run the second line. Change `_theme.md`,
run both again.

**What exit 0 means — exactly this, and no more:** every key you wrote reached `theme.css` or the
printed `_site.md` keys. Values are passed through and are **NOT validated as CSS**, except
colour tokens and the `fonts:` / announcement rules below. Each token the schema types as a colour
must be hex, `rgb()`/`hsl()` as CSS Color 4 spells them (in the legacy comma form `hsl()` needs `%`
for saturation and lightness, and `rgb()` may not mix `%` and numbers; only the space form takes
`none`), a CSS colour name,
`transparent`, `currentColor` or `var(--…)`. A length like `gd-radius: banana` compiles; the
browser will ignore it. If anything would be left out — a frontmatter line with no `key: value` colon, a key written twice (only the last counts), an
unknown key (`gd-bgg`), a treatment value that is not on its list (`card: glassy`), a non-hex
surface, an unsafe or empty value, an `announce-href`/`announce-until` with no `announce:` text, an
`announce-off` that is neither `true` nor `false`, a `type-scale` that derives nothing, or a value
the renderer itself would not use (a deadline it cannot read, which hides the whole announcement,
or one without an explicit `Z`/`±hh:mm` offset, whose end the build host's zone would decide, or
one that is not a real calendar moment such as `2026-02-30T23:59:00Z`, which a parser rolls forward,
or finer than a millisecond (more than 3 fractional-second digits);
an announcement link it refuses — judged by the renderer's own `announceModel` and `safeHref`,
imported, not copied), or a `fonts:` value outside its allowlist — the first line names each one
(`✗ card: "glassy" dropped — not one of surface, flat, glass, elevated`), writes nothing, and exits 2.
Every problem is listed in one run. **There are exactly two outcomes and no override:** everything
you wrote is usable (exit 0, `theme.css` written, keys printed), or the theme is refused (exit 2,
nothing written, nothing printed) — fix the source and run it again. A name that is not a plain
filename (`../oops`) is refused the same way: the build finds the stylesheet by it. So is an output
that is the source file itself — the same path, a symlink or a hard link to it. (The library
functions stay forgiving for a program that calls them; the refusing is the CLI's.)

`fonts:` goes into a `<link rel="stylesheet">` on every page, so it is an **allowlist**, checked
against the exact href the renderer will emit (after its `safeHref`, which decodes entities): an
absolute `https://` URL with a host (`https://fonts.googleapis.com/css2?family=Fraunces`), or a
root path that stays on the site's own host (`/fonts/site.css`). Both are judged the way a browser
resolves them: the resulting path must be longer than `/` — a query never stands in for a path —
and carry no `#`. `http://` is dropped too: an https page blocks it as mixed content. Anything
else — `mailto:`, a `#fragment`, `.`, `/`, `./?v=2`, `https://cdn.example/?family=A`, `/fonts/..`,
`/%2e%2e/`, `/\cdn.example/…` (a browser reads `\` as `/`: another host), a relative or
protocol-relative path — is reported as dropped. Most of those would load the HTML page itself.

**What the source may say.** Every legal key is in `theme/theme-schema.js`: `TOKENS` (the `--gd-*`
custom properties `packages/sitetile/astro/src/styles/site.css` defines or reads; a test holds the
two to zero drift in both directions), `TREATMENTS` (the layout switches and their allowed values),
and `META_KEYS`. `describeTheme()` returns the same vocabulary as data, with a one-line purpose
for each key and how to compile it. A few rules that matter in practice:

- Only the keys you set are emitted. Everything else stays at the renderer's default, so a theme
  that sets three colours changes three colours.
- Custom CSS adds adjustments on top of the base styles by default. Four parts are an exception, because
  the base styles would be drawn over the theme's own: a theme that draws the light/dark button's icon
  (paint on its icon element or a `::before`/`::after`, or a picture as the button's background) gets none
  of the base button, and a theme that numbers the steps of `prose ordered` itself gets none of the base
  steps (it takes the browser's own number away with `list-style: none` on `.st-ordered`, a `display` on
  `.st-ord-item` or `content` in a `::marker` rule, or it hides, floats or positions `.st-ord-num`). A theme that
  lays out, spaces or frames the rows of a `timeline` (anything but colour and type on a `.st-tl-…` part) gets none
  of the base columns, and one with a rule on `.st-bubble::before` or `::after` has the tail to itself. The build reads
  this from the theme and writes it on `<body>` as `data-theme-draws`; CSS in an embed is not read.
- Set `paint: own` in `_theme.md` only when the theme supplies its own appearance: the compiler emits
  the existing `reef:has-custom-css` marker, so the renderer's gated base styles (including future
  additions) stay off. This applies even when the custom CSS block is empty. Omit `paint` or set `paint: base`
  to keep base styles. Other values are refused by the CLI.
- Previously compiled stylesheets keep their existing behavior: the renderer still reads the
  same marker. Before recompiling an existing theme with no `paint` key, a host should inspect
  its currently committed `theme.css`; if it carries the marker, persist `paint: own` in the
  source and report that preservation to the author. Honor an explicit `paint: base` instead.
  The compiler is stateless and cannot infer this history from custom CSS alone.
- Any token can carry a dark-scheme value: `gd-bg@dark: #16130f` beside `gd-bg: #fbf8f3`. It is
  used when the site sets `color-scheme: toggle` in `_site.md` and the visitor picks dark.
- `color-scheme` in `_site.md` is also what the built pages tell the browser, so that it draws its
  own parts (the canvas, scrollbars, native form controls) to match: `light`, `dark`, or
  `light dark` for a design that follows the visitor's OS setting through its own
  `@media (prefers-color-scheme: dark)` custom CSS. `toggle` declares whichever side the switch is
  on. A site without the key declares nothing; the renderer never infers it from the theme's CSS.
- `type-scale` with `gd-font-size` derives the three heading sizes (h3 = size × r, h2 = size × r²,
  h1 = size × r³). Set `gd-h1`/`gd-h2`/`gd-h3` only to override one step.
- `surface-<name>: #rrggbb` paints every section marked `surface=<name>` as a full-width band.
  Hex only; a gradient or an image is custom CSS on `[data-surface="<name>"]`.
- Values are interpolated into a live stylesheet and into `_site.md`, so a value that could break
  out of either (a line break, `; { } < > @ \ /* */ url()` in a token, a name that is not a plain
  filename) is **never written** — the CLI refuses it as above. The custom CSS block is the deliberate
  exception: it is appended verbatim, with only `</style` removed.

The same functions are importable from `@tile/build/theme` (`theme/index.js`, the one public
entrypoint) — `compileTheme(meta, customCss)` returns `{ name, css, siteMeta }`, `parseThemeDoc` /
`residueOf` read a `_theme.md`, and `structuralIssues` / `sanitizeThemeMeta` say what would be
ignored or dropped — for an editor that writes themes rather than a person who types them. The
library itself does not refuse: an editor that has already told its author what it dropped wants
a compile, so refusing is the CLI's job.

## The API

```js
import { buildSite, collectPages, stageSite } from '@tile/build';

// The IR walker: an IR directory → [{path, markdown}], sorted by path.
const pages = collectPages(irDir, { includePosts: false });

// Stage one site into the renderer. Returns the way out; ALWAYS call it.
const { restore } = await stageSite({ astroDir, pages, assetsDir, blogDir, pagetileDir, themeFile });
try { /* … */ } finally { await restore(); }

// Both of the above plus `astro build`, with the restore already wired.
const { code, outDir, pageCount } = await buildSite({
  irDir, engineDir, outDir,
  siteId: '', siteUrl: '', includePosts: false, themeFile, assetsDir,
});
```

**Neither of these touches your process's signals.** `stageSite()` and `buildSite()` install no
`SIGINT`/`SIGTERM` handler, never call `process.exit()`, and leave your own shutdown, your own
ordering and your own exit code exactly as they were. An earlier version did the opposite — calling
`stageSite()` armed handlers that ended in `process.exit(130/143)`, so a host with its own SIGTERM
drain was killed mid-drain and left with 143 where it had asked for 0.

What crosses the boundary instead is an **`AbortSignal`**, and you own the controller:

```js
const stopping = new AbortController();
process.on('SIGINT', () => stopping.abort());     // YOUR handler, YOUR exit code

try {
  await buildSite({ irDir, engineDir, outDir, signal: stopping.signal });
} catch (err) {
  if (err.name === 'AbortError') { /* the renderer is already back; leave how you like */ }
}
```

Aborting `buildSite()` unwinds the build, whenever the abort lands — the running `astro build` is
stopped, all four directories are put back, the stash and the lock are removed — and then the call
rejects with an `AbortError` whose `cause` is `signal.reason`. It does not exit for you.

`stageSite()` takes the same `signal`, and honours it **only while staging**: an abort then puts the
renderer back and rejects. Once `stageSite()` has returned, the renderer and its `restore` are yours,
and an abort does nothing on its own — whatever you run next has to see the signal, and your
`finally { await restore() }` is what unwinds. `restore()` is idempotent and re-entrant, so that
`finally` is always safe, including while an abort's restore is still in flight. If it cannot finish,
it throws with `code: 'TILE_RESTORE_FAILED'` (exported as `RESTORE_FAILED`) and a sentence saying where
the renderer's own material is; calling it again retries.

**A symbolic link in what a site supplies is refused.** `assetsDir`, `blogDir`, `pagetileDir` and
`themeFile` (and the `<ir-dir>/posts` that `buildSite()` takes as the blog) may not be a link or hold
one, wherever it points: staging puts the renderer back and rejects with `code: 'TILE_LINK_REFUSED'`
(exported as `LINK_REFUSED`), naming the path. Links are never followed and never copied; put the
file or directory itself there. A link *above* a directory you name (a temp directory that is itself
a link) is yours and is fine.

The 130/143 lives in `cli.mjs`, which is a program and may own the process's signals because it *is*
the process.

`mkpages.mjs` is also a standalone CLI, and deliberately still the one it always was:

```
node packages/build/mkpages.mjs <ir-dir> [out.json] [--include-posts]
```

Its bytes are a contract, not an implementation detail — `collect-pages.test.mjs` holds them to a
fixture generated by the pre-move original. Change the JSON shape and that test goes red, which is
the point: something outside this repo reads it.

### The mapping, and why each rule is there

| IR | page path | route |
| --- | --- | --- |
| `home.md` | `home` | `/` |
| `about.md` | `about` | `/about/` |
| `legal/terms.md` | `legal/terms` | `/legal/terms/` |
| `zh-tw/home.md` | `zh-tw` | `/zh-tw/` |
| `posts/*.md` | — | staged into `blog/`, not `content/` |
| `_theme.md` | — | the theme SOURCE. Not a page, at any depth |
| `_query-redirects.md` | — | the site's query-string 301 table, compiled into its `_worker.js` by the emitter (`packages/sitetile/query-redirects.mjs`). Not a page |
| `_site.md` | `_site` | not a route — the renderer reads it as config |

The stylesheet you pass as `--theme` is `theme.css`. An export carries one, compiled, next to
`ir/` — and since the compiler lives here too (`theme/`, see [Compile a theme](#compile-a-theme)),
you can also change `_theme.md` and compile your own. `_theme.md` is the source; `theme.css` is the
artifact the build stages. (`packages/build/fixtures/theme.css` is a hand-written stand-in so this
repo's own tests have one.)

A locale home COLLAPSES: `zh-tw/home.md` becomes the page path `zh-tw`, so the Chinese homepage is
`/zh-tw/` and not `/zh-tw/home/`. Preserving the nested name instead is a real, measured defect —
it is what made one site advertise the wrong `hreflang` for a year.

A page whose own address ends in `/home` is staged one folder deeper: `legal/home/home.md` is the page path
`legal/home`, staged as `content/legal/home/home.md`, because the renderer reads `legal/home.md` as `/legal/`.

`posts/` (and `posts-*`) are the blog corpus, not pages. Copied into `content/` they each become a
stray top-level route.

## Four sanitisers, one rule

A page path is data right up until the moment it becomes a filename. Four implementations of this
expression existed before this package; here is where each stood, and what it produces.

| | sanitises | given | produces |
| --- | --- | --- | --- |
| the collector (`mkpages.mjs`) | **nothing** | — | — |
| the shell orchestrator (private, pre-move) | `p.path.split('/').map(s => s.replace(/[^\p{L}\p{N}_-]/gu,'-')).filter(Boolean)`, `segs.length ? segs.join('/') : 'home'` | a `site_pages.json` from the collector | a **filename** |
| the ejected builder (private, in progress) | the same expression, ending `.join('/') \|\| 'home'` | its own walk of `ir/` | a **filename** |
| the same shell's `publicPath` | the same segment expression, ending `segments.length === 1 && segments[0] === 'home' ? '/' : '/' + segments.join('/')` | the same `site_pages.json` | a **route** — the public URL of that page |

**Verdict: the three that sanitise are equivalent, the collector is not a gap, and the fourth is
downstream of this one rather than a second opinion about it.**

One difference, in the file name only: for a page whose own address ends in `/home` (see
[the mapping](#the-mapping-and-why-each-rule-is-there)) the shell orchestrator's filename is `<path>.md`
and this package stages `<path>/home.md`. What `safePagePath()` returns, and the route, are the same.

The fourth is the one a census that says "three" misses, and it is worth being precise about why it
is not a divergence risk. It computes a URL, not a filename, and

```
publicPath(p) === (safePagePath(p) === 'home' ? '/' : '/' + safePagePath(p))
```

for every input — including the empty one, where `filter(Boolean)` leaves no segments and both
sides land on `/`. So it is a pure function of what `safePagePath()` returns, not a parallel
implementation of it: change the rule here and the routes move with the filenames, which is exactly
what has to happen. `stage.test.mjs` transcribes that expression verbatim and proves the identity
over the same corpus, so the claim is checked rather than asserted.

The two filename expressions differ only in how they spell "nothing left → `home`", and
`filter(Boolean)` makes those two spellings the same function: after the filter no segment is empty, so a non-empty
array can never `join('/')` to `''`. `stage.test.mjs` proves it over a corpus rather than asserting
it — both formulations are transcribed there verbatim and run side by side against every case.

The collector having no sanitiser is not the third behaviour, it is the absence of one, and it is
correct: the collector emits DATA (a JSON array that something else may store, diff, or hand back),
and a path is not yet a filename there. `content/legal/terms.md` is where it becomes one. So the
rule lives in `stage.mjs` alone, spelled as `safePagePath()`, and the canonical form is the shell
orchestrator's — the one that has been running in production.

What the rule does: each `/`-separated segment keeps Unicode letters, digits, `_` and `-`, and
everything else becomes `-`. Empty segments are dropped; a path that sanitises away to nothing
becomes `home`. Unicode letters are KEPT deliberately — CJK slugs are live URLs on real sites, and
an ASCII-only rule would rewrite a working address into a row of dashes. Path traversal cannot
survive: `../x` becomes `--/x`.

Two page paths that land on the same file are REFUSED, and "the same file" is asked of the
filesystem's terms rather than the string's: the collision key is the sanitised name case-folded and
NFC-normalised, so `About` and `about` are refused as one file — the same refusal on APFS, on NTFS
and on ext4, because the fold is computed in memory and the filesystem is never consulted. A rule
that answered differently per host would hand a Linux CI a green run for an IR that cannot be
rebuilt on the owner's laptop.

There is a second, smaller difference between the two pre-move implementations, and it is NOT
equivalent: how they find the theme's NAME. The shell reads the first page whose markdown carries a
`theme:` line and requires a bare word (`/^theme:\s*(\S+)\s*$/m`); the ejected builder reads only
`ir/_site.md`, accepts the rest of the line, and falls back to the name `site`. This package takes
the shell's, again as the production one — see `themeNameFromPages()`.

## What is deliberately NOT here

Everything after `astro build` is deployment. It belongs to whoever runs the deployment, it is not
in this repo, and its absence is not an oversight:

- **no upload** — nothing is published anywhere by anything here
- **no build stamp** — no provenance file recording which platform built what, when
- **no `_worker.js` emitter** — no edge worker forwarding API calls to a platform
- **no canonical-host rewriting** — the site's origin is whatever you pass as `--site-url`
- **no `_redirects` merging** — your `assets/_redirects` REPLACES the renderer's rather than merging
  with it. That is the right way round (they are your rules), but it means any aliases the renderer
  shipped stop existing unless you add them back.
- **no leak checks, no share-image generation, no change detection**

And one absence that is about you rather than about the renderer: **`siteId` defaults to empty.**
The renderer's layout emits its ask-me bubble — a script fetched from a platform, calling that
platform — only when a site id is set. A build that quietly kept phoning home would be a strange
thing to hand somebody who just left. Set it yourself if you know what you want it to reach.

## The renderer is borrowed, and it is given back

`packages/sitetile/astro` ships its own `content/`, `blog/`, `pagetile/` and `public/` as worked
examples. Building a site moves all four aside, writes the site's own material in their place, and
moves them back — on success, on a failed build, and on a throw. `blog/` and `pagetile/` are
EMPTIED even for a site that has neither, because otherwise the renderer's demo posts and demo book
build into your site, under your domain, with nothing saying so.

**One build at a time.** The renderer is a single borrowed machine, so `stageSite` takes a
`.tile-build-lock` directory (`mkdir` is atomic; `EEXIST` is the answer) and a second concurrent
build is refused in a sentence instead of stashing what the first one just staged — which used to
delete the renderer's own `content/` for good, silently.

…and on **Ctrl-C**, which is none of those three and is the likeliest of the four. `finally` does
not run on a signal, so `cli.mjs` — the program, not the library — installs `SIGHUP`/`SIGINT`/`SIGTERM`
handlers, aborts the build, and exits 129 / 130 / 143 once the renderer is back. If the renderer could
NOT be put back it exits **3** instead, signal or not, so `$?` never reads a wreck as a clean stop. A
library call does none of that: see §"The API" for the `signal` option and why it is the only thing
that crosses.

`SIGHUP` — closing the terminal — is in that list because the build runs in its own process group
(below), and the terminal's hang-up reaches only the foreground group, the CLI's. Unhandled, the CLI
died on it and `astro` kept running and writing into `--outDir`. A program of your own that runs
`buildSite()` in a terminal needs the same handler, for the same reason.

**The `astro build` goes first, and the lock goes last.** An abort sends `SIGTERM` to the build's
whole process group, `SIGKILL` if it is still there after the grace, and waits for it — and only
then are the four directories put back and `.tile-build-lock` removed. Both halves of that order are
load-bearing. `docker stop` signals PID 1 and `kill -INT <pid>` signals one process, so a build left
running outlived the CLI that reported `130`, and three seconds later wrote the RENDERER's own demo
pages into the site owner's `--outDir` — because restore had already put the renderer's own material
back underneath it. It had also removed the lock, so for those seconds a build was running that
nothing was holding the renderer for.

The grace between that `SIGTERM` and the `SIGKILL` is `killGraceMs`, 5000 by default — half of
`docker stop`'s 10 seconds, deliberately. Those 10 seconds are the budget for everything after the
`SIGTERM`: stopping `astro` *and* putting the renderer back. A grace as long as the supervisor's would
spend all of it on `astro` and get the restore itself `SIGKILL`ed half way. Under a supervisor with a
shorter grace, a program calling `buildSite()` passes a smaller one.

`astro`'s own scratch is part of what is borrowed. With `--outDir` outside the renderer, `astro build`
writes its prerender bundle to `<renderer>/.astro/` and its cache to `node_modules/.astro/`; an aborted
build was measured leaving 769KB there, one copy carrying the site's page text. Both are taken over like the four directories: the renderer's own copy, if
it has one, waits in the stash, and whatever the build wrote is removed when the renderer is put back,
on success and on an abort alike. (So site A's cache never feeds site B's build, either.)

A kill nothing can catch (`SIGKILL` of the CLI itself, a power cut) still leaves a
`.tile-build-stash-*/` inside the renderer, and `astro`'s scratch beside it — and cannot take `astro`
with it: a process that is killed outright runs no code. The stash is what makes that loud: it sits in
the renderer — `.gitignore` hides it from `git status` and a tarball has no `git status` at all, so
the NEXT build refuses to start and names the directory rather than building somebody else's
leftover pages into your site.

🩸 `stage.mjs`'s restore undoes only what a run actually did. The shell it came from armed its
restore as an EXIT trap before staging began and then removed `blog/` and `pagetile/`
unconditionally inside it — so an early exit three lines in (a `--blog dir not found`) deleted the
renderer's own copies with no stash to put back, and every build after it was quietly missing them.

## Tests

```
node --test packages/build/*.test.mjs      # from the repo root
```

They also run in `scripts/test.sh` with the rest of the suite, one file at a time.

🩸 **Not `node --test packages/build/`.** On Node 22 a positional argument to the test runner is a
file or a glob, never a directory to search: given a bare directory the runner resolves it the way
an import would. With a `main` in this package's manifest that resolved to `index.mjs`, which
contains no tests — so the command printed `# tests 1 / # pass 1 / # fail 0` having read none of the
suites beside it. Without a `main` it fails with `MODULE_NOT_FOUND`, which is at least loud. The
manifest therefore has no `main` (`exports` resolves `import '@tile/build'` identically), and
`manifest.test.mjs` fails if one comes back. Expand the glob, or `cd packages/build && npm test` —
with no positional at all the runner does search, from the working directory.

The end-to-end test builds the fixture site with the real renderer and needs its dependencies
(`cd packages/sitetile/astro && npm install`); it names itself as skipped when they are absent
rather than passing on a check that never ran.
