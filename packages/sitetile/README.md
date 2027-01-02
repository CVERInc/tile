# @tile/sitetile

The tile family's **whole-website** content model — the **REEF with Site** renderer.

Card = one page (WYSIWYG) · Blog = flowing posts · pagetile = paged books · **sitetile = a Site page**: a sequence of typed sections authored in plain Markdown, rendered to a clean static site. Same family rule as the rest: **one pure Markdown model, exact round-trip — your data stays Markdown, not a database.**

```
packages/sitetile/
├─ site-core.js        # pure model: parse / serialize (round-trip) / reference HTML renderer
├─ site-core.test.js   # 16 tests (round-trip, fence guards, all 5 types, params)
├─ icon-core.mjs       # pure model: the favicon / apple-touch-icon set every build emits
├─ astro/              # the production rendering seam (per-type Astro components + platform shell)
└─ import/             # mirror → IR converter (the Recast SKU import path)
```

## IR syntax (LOCKED)

A page is **one plain-Markdown file** (the SSOT). Structure is native Markdown headings; the only thing Markdown can't express — a section's layout *type* — rides in an Obsidian-style `%% … %%` sentinel (never `:::`, never `<!-- -->`), namespaced `sitetile:`.

```markdown
---
sitetile-page: home            ← claim flag (frontmatter; routes the file). title/lang/locales too.
title: 山田珈琲
lang: zh-Hant
locales: zh-TW, ja-JP, en-US   ← Lingo mount points → <html lang> + hreflang
                               ← the FIRST locale is the site default and lives at `/`; each other
                                 one at `/<lowercased>/`. Two or more turn Lingo on; one changes nothing.
---

## 每一杯，都從產地說起        ← `## ` = ONE section; heading text = the section title
%% sitetile: hero bg=cover.jpg cta="預約"→/booking %%   ← type line: HUGS the `##`. No line = prose.
自家烘焙咖啡店的日常筆記。      ← section body = Markdown (inline rendered via @tile/cssmd)

## 我們的豆子
%% sitetile: grid cols=3 %%
### 單品                      ← inside a grid, `### ` = ONE cell
產地直送、小批烘焙⋯
### 配方
每季調整、風味筆記⋯
```

- **Frontmatter**: hand-written `key: value`, **no YAML dep**. `sitetile-page:` is the claim flag (`isSiteFile()` routes on it). `title`, `lang`, `locales` are read by the layout.
- **`## ` heading** = one section. Heading text = the section title.
- **`%% sitetile: <type> [params] %%`** = the type line. Must hug the `## ` (be its next line). Absent ⇒ `prose`. Complex params ⇒ `%% sitetile:settings` + a fenced JSON block.
- **`id=<name>`** on any type line = the section's anchor. `%% sitetile: prose id=visit-us %%` makes `#visit-us` reach the section wherever it moves and whatever its title says; without it the anchor is generated from place and title (`#s2-contact`). A letter, then up to 79 letters, digits, `-` or `_`; quotes are allowed around it. The first section to ask for a name gets it. A malformed, reserved (`s2-…`, `style-…`, the layout's own ids) or already used name is ignored, and the build log says so. Give each language version of a page the same `id=` to keep one anchor in all of them. An editing tool gets the same messages from `publicSections(resolveHeadingIds(site).sections, { page }).warnings`.
- **`hidden`** as the first word after the type leaves the section out of the site. `%% sitetile: prose hidden %%` keeps it in the source and out of the page, preview builds, the description, the files for AI readers, the footer lists and a root blog's home. It works on every type (`%% sitetile: hidden %%` names a type), anywhere else on the line it does nothing, and `hidden=false` shows the section again. The other sections keep their anchors, and the `<h1>` goes where it would go without the hidden one. Hiding is not secrecy: the text stays in the repository and its history. A host that draws or lists sections itself skips those `isHiddenSection(section)` answers true for; `renderSiteToHtml(site, { drawHidden: true })` draws them for a tool that must see them.
- **`### ` heading** = a cell in a `grid`, `gallery` or `carousel` section.
- Inline Markdown (`**bold**` / `*italic*` / `` `code` `` / `[link](/x)`) renders through **@tile/cssmd** (markers CSS-hidden, text↔DOM round-trip preserved).
- **Links between languages**: on a translated page, a link written `/about` opens that language's `/about` when it exists, so to send a reader to the default language's page on purpose, write the site's own absolute address (`https://example.com/about`); a link to the page's own original (`[Read this in English](/about)` on `/zh-tw/about/`) needs nothing special and stays as written.
- Namespace: CSS classes `st-*`, sentinel `sitetile:`.

### A heading's own id: `## Title {#my-id}`

The form Pandoc and kramdown use, on a heading of any level (`#` to `######`), on a page and in a post. The heading is drawn with that id, so `/page#my-id` leads to it and keeps leading to it when the words change. The braces are not part of the title: they are in no page, outline, description, search record or section slug.

- **What an id may hold:** letters of any script (without combining marks), digits, `-` `_` `.` `:`. There is whitespace before the brace and nothing after it. Anything else is heading text, as is `\{#x}`.
- **On a cell, a person, an item or a form field** the form goes last on the line: `### Pro →/pro "See" [New] {#pro}`. The id is on the element that shows the words (a question's `<summary>`, a field's `<label>`, a timeline's year). On a `people` or `collection` group it takes the place of the group's own `people-…` / `group-…` id, and the category pill follows it.
- **Two headings with one id:** the first on the page keeps it, the other has none.
- **Beside a section's `id=`:** a heading's `{#my-id}` is settled first. A section that asks for a name some heading on the page took keeps its generated anchor, and the build log says so.
- **The engine's own ids win:** `s1`, `s1-title`, `style-1`, a group's `group-…` / `people-…`, and names that start with `st-`, `rf-`, `dc-`, `bl-`, `cp-`, `signet-` or `bleedblend-`. The heading has none.
- **A heading that shows no words** (an embed's title, a cell with only a picture on its line) has none.
- **Not here:** a sidebar block (it shows the words and takes no id), a pagetile book and a cardtile file, which have parsers of their own.

`parseSite(md).headingIds` says what happened: `{ taken: [{ id, heading, section }], refused: [{ id, heading, section, reason }] }`, `reason` being `duplicate`, `engine` or `no-heading`. It is absent on a page that never uses the form. For a post, `postHeadingIds(body)` (`astro/src/lib/blog.mjs`) gives the same without `section`. A save writes every id back, refused ones too. A host that draws sections itself asks `resolveHeadingIds(site).sections` for them first and passes the answer to `publicSections`; `renderSiteToHtml` and the Astro page do. Tests: `heading-anchors.test.mjs`.

## Section types

| Type | Params | Renders | Notes |
|---|---|---|---|
| **prose** | `align=left` · `ordered` · `surface=<token>` · `eyebrow="Label"` | `<section class="st-prose">` h2 + body, in source order | **Default** (no type line needed). Everything stays where it is written: a paragraph that is only links is a `.st-prose-btns` button row at that position (a lone `[Back to X](…)` is a plain `.st-prose-plain` link); a paragraph that is only images is a `<figure class="st-figure">` at that position (several images in one paragraph = one figure holding them all). |
| **hero** | `bg=<url>` · `cta="Label"→/href` · `media=avatar\|logo` · `layers=back\|front` · `parallax` · `logo=<url>` · `logo-pos=bottom\|top\|center` · `phone=clear` | `<section class="st-hero" data-media>` h1 + body + CTA | Full-bleed, optional bg. A foreground image in the body renders per `media`: **avatar** (round portrait, default) or **logo** (uncropped wordmark). An empty title (`##` alone) with no `logo=` emits **no heading element** — a text-free picture band; the page's `<h1>` comes from the next titled section when that section can carry one (a titled gallery, carousel or cta there keeps its `<h2>`, and the page has no `<h1>`). `layers=` stacks pictures, see below. |
| **grid** | `cols=N` · `### ` = each cell · `### Title →/href` = whole-cell link | `<section class="st-grid" data-cols>` + responsive `st-cell` cards | `cols=N` (1–6) is the most columns laid out; cells collapse on small screens regardless of `cols`. A cell with a trailing `→/href` becomes `<a class="st-cell st-cell-link">` with a chevron CTA; without, a plain `<div>`. |
| **people** | `cols=N` · `###` for each person or `####` under a `###` group | `<section class="st-people">` with a grid per group | `cols=N` (1–6) limits each row to N people. Cards keep their widths of 20rem for `cols=2`, 16rem for `cols=3` and 13rem otherwise. Omit `cols` to fit as many as the row allows. |
| **carousel** | `cols=N` · `start=N` · `layout=hero` · `autoplay=N` | `<section class="st-carousel">` with one slide per `###` | The default is a scrolling row. With `layout=hero`, slides fill the viewport and fade between images. Each heading and the rest of its text appear over the first image. |
| **cta** | `button="Label"→/href` | `<section class="st-cta">` centered band | |
| **embed** | — | `<section class="st-embed">` **body VERBATIM** | Escape hatch (the one portability-debt seam). |

**People grids in custom themes.** For `cols=2` through `6`, the section width determines when the grid switches to N columns.
If you narrow `.st-people-group` or `.st-people-cells`, or increase the gap, the columns can overflow their box.
Keep the full section width available or set your own `grid-template-columns` on `.st-people-cells`.

These sections use `container-type: inline-size`, so their contents contribute no intrinsic width.
If a flex or grid parent sizes `.st-people` by its contents, the section can collapse to its padding.
Give it an explicit width such as `width: 100%` in that layout.

`hero layers=/back.webp|/front.webp` stacks pictures from back to front. The hero is one screen high, and higher
only when its text needs more. The back picture fills it. Every later picture is fitted into its place, not cropped
to fill it; it is drawn a little larger than that place, so leave a small margin around the subject. It stands at
the bottom of the hero, behind the text, so a subject cut off at its lower edge stands on the edge of the screen.
`logo-pos=` places the text at the `bottom` (default), at the `top` or in the `center`.

On a phone the text then covers much of the front picture. `phone=clear` keeps them apart. It needs two or more pictures; a
hero with one picture ignores it. On a phone held upright or a narrow tablet (up to 48rem wide and at least 30rem high) the front stands between the header and the text, or below
the text with `logo-pos=top`. The more text there is and the lower the screen, the smaller the picture gets, and the
hero grows when too little room is left for it. A subject cut off at its lower edge shows that edge above the text, so use
a picture that ends by itself. Wider and low screens do not change, nor does a hero with `logo-pos=center`.
A theme that places the text with `align-self` on `.st-hero-overlay` adds `grid-row: 1 / -1` to
keep its place on phones, with the picture behind the text again.

For a full-screen slideshow, use a bare `##` followed by `%% sitetile: carousel layout=hero autoplay=5 %%`.
The [example page](fixtures/carousel-hero/home.md) also shows a regular row. Both layouts use
`start=0` for the first slide. Without JavaScript the hero stays a scrolling row and respects `cols`.

Omit `autoplay` for manual navigation. A positive whole number sets the interval in seconds.
Rotation waits while focus is inside the section, the tab is hidden or reduced motion is enabled.
Selecting any dot or arrow, or pressing Escape inside the carousel, stops rotation.

Set `header: overlay` in `_site.md` to place a transparent header over the first image on the
home page. The hero carousel must come first, with no section heading or lead above its slides.
The header becomes solid when the visitor scrolls. With `announce:` it starts below that band.

Unknown types render as `prose` but round-trip their literal type token.

**Body content** (prose / hero / grid-cell bodies) is rendered by a small block parser — inline marks via cssmd **plus** these blocks:

- **images** — `![alt](src)` / Obsidian `![[wikilink]]` → `<img class="st-img">`; an image-only block is a `<figure class="st-figure">` (hero portraits / in-body figures), an inline image stays in the `<p>`. Several images in one image-only paragraph are one figure holding them all; only inside a **hero** does such a figure become a row of round avatars.
- **lists** — `-` / `*` / `1.` → `<ul>` / `<ol class="st-list">`.
- **blockquotes** — `> …` → `<blockquote class="st-quote">`. A callout tag on the first line (`> [!tip] Title`) is not printed: the type becomes `st-callout-<type>` on the quote, and a title written after the tag is the paragraph with `st-callout-title`.
- **fenced code** — ```` ``` ```` → `<pre class="st-code">` **verbatim** (the `#` / `>` / `|` / `-` inside are NOT parsed as blocks).
- **GFM tables** — `| a | b |` + `| --- | --- |` → `<table class="st-table">`.
- **raw HTML** — every tag is escaped to visible text (`<script>` → `&lt;script&gt;`), except two allowlisted, attribute-free tags re-emitted live (`<small>`, `<br>`), and **HTML comments** (`` <!-- … --> ``, or the HTML spec's alternative closer `--!>` and its abrupt forms `<!-->` / `<!--->` / `<!---->`), which are removed rather than shown — a QA/author note in page markdown must never leak onto the public page (issue #496). A comment recognized at the START of a line (after any list/quote marker) is a BLOCK, exactly like a fence or a heading: it can span blank lines, list items, anything, until a line containing its closer; a comment elsewhere is removed inline, within its own paragraph/heading/list-item text. To show a literal `<!-- … -->`, put it in a code span or fenced block: those are code, not comments (a `\` before it is **not** an escape hatch — `\<!-- x -->` still has its comment removed). A line (or every line of a paragraph) indented 4+ columns is CommonMark's own indented code block and is a third such escape hatch, comment included — but only a space or a tab ever counts toward those 4 columns, so no other kind of leading whitespace (a full-width CJK space, NBSP, a stray byte-order mark, etc.) ever reaches it, and a comment indented with those is still removed. An **unterminated** `<!--` (no closer anywhere in the document) is left as literal, visible, escaped text — nothing disappears silently; close the comment to make it disappear.

Lists **nest** by indentation (ul/ol, mixed), blockquotes carry **multiple paragraphs** (blank `>` line splits them), and **single-column** tables work (a bare `---` with no leading pipe stays a paragraph, not a separator). All zero-JS, reef-token styled, round-trip preserved (render-only).

## Astro seam (production renderer)

`astro/` wraps each parsed section in a per-type Astro component inside the platform shell.

```sh
cd packages/sitetile/astro
npm install
npm run build      # content/*.md  →  dist/  (static)
npm run smoke      # isolated build (dist-smoke/) + assert: 5 types, VT, markers, blocks, zero UNACCOUNTED JS, the icon set (59 checks)
```

- **Content** lives in `astro/content/*.md`. `home.md` → `/`; `<name>.md` → `/<name>`; a folder's `home.md` is the folder itself: `ko-kr/home.md` → `/ko-kr`. A folder named `content` below the root is an ordinary folder: `guide/content/parts.md` → `/guide/content/parts`. Two files for one address (`ko-kr.md` and `ko-kr/home.md`) stop the build. Files are read **raw** and parsed by `site-core` — they are NOT Astro's own Markdown loader (they have `%%` sentinels + non-YAML frontmatter).
- The model is aliased as **`@sitetile`** (see `astro.config.mjs`) so the components share ONE source of truth with the reference renderer + tests. Components import `parseParams / inlineHtml / bodyHtml / ctaHtml`.
- **Platform defaults baked in** (`src/layouts/SiteLayout.astro`): reef design tokens (`--gd-*`), `reef-*` landmarks, Lingo i18n mount points (`lang` + `hreflang` from `locales`), and **native cross-document View Transitions** (`is:inline @view-transition` — pure CSS, **zero client JS**).
- `content/home.md` is the **canonical fixture** — a realistic marketing homepage exercising all 5 types; `npm run smoke` builds and verifies it.

> ⚠️ `<style>` with `@view-transition` must be `is:inline` — Astro's scoped-style CSS pipeline drops the at-rule otherwise.

### Icons — every built site has one, without being asked

Three routes emit an icon set on **every** build, no opt-in: `/favicon.ico` (32×32), `/favicon.svg` and `/apple-touch-icon.png` (180×180, opaque). They are drawn by `icon-core.mjs` — a pure, zero-dependency model aliased as **`@icons`** — and `SiteLayout` takes its `<link rel=icon>` / `<link rel=apple-touch-icon>` hrefs from **that same model**, so a link can never name a file the build did not emit.

🩸 Before 2026-08-28 none of those paths existed. A site that had not set `favicon:` got no icon link either, so the two absences hid each other: three live sites answered **404** to every one of the three paths — which is what a browser, a crawler and iOS all ask for unprompted.

| a site that… | gets |
|---|---|
| has set `favicon:` (or `site-logo:` / `footer-logo:`) | its own mark in `<link rel=icon>`, and as the apple-touch icon too when the mark is a raster (iOS ignores SVG) |
| has set `favicon:` to a file in `public/` | the files follow the mark: a PNG is `/apple-touch-icon.png` byte for byte and `/favicon.ico` inside an ICO (not resampled); an SVG is `/favicon.svg` byte for byte. `/favicon.ico` always exists (the badge when there is no PNG to wrap); `/favicon.svg` is not written for a non-SVG mark, and nothing links it |
| has set nothing | a badge: its own initial on its own `theme-color` (override with `icon-color: #rrggbb`) |
| hand-places `public/favicon.ico` etc. | that file — Astro skips a route whose name a `public/` file claims, which is also how REEF with PWA's `gen-icons.sh` output keeps winning |

The badge is deterministic: same site → byte-identical files, so a rebuild never churns them.

### The inbox bubble — `inbox-bubble`, `inbox-bubble-except`, `inbox-bubble-color`

`SiteLayout` mounts the visitor inbox bubble on every page unless `_site.md` says `inbox-bubble: off` or the page's path is in `inbox-bubble-except` (`src/lib/inbox-bubble.mjs` decides both). The bubble is black by default. A site owner who wants it in the site's own colour writes one line:

```
inbox-bubble-color: accent
```

| `inbox-bubble-color` | the bubble mount gets |
|---|---|
| `accent` (trimmed, any case) | `style="--reef-inbox-accent:var(--gd-accent);--reef-inbox-on-accent:var(--gd-accent-ink,#fff)"`: the bubble takes the theme's accent, and its icon takes the theme's text-on-accent colour |
| no line, `default`, empty, anything else | no `style` attribute at all. The markup is byte-identical to a build from before the key existed |

Nothing changes inside the coral. It already reads those two knobs from its container through an open shadow root, so the custom properties inherit (see `packages/dynamic-corals/inbox-bubble/README.md`). Without the line, a theme or custom CSS that sets `--reef-inbox-accent` on `:root` or on a wrapper still works exactly as before. With the line, the inline style on the mount is closer to the bubble than either of those, so the theme accent wins. The key colours the corner bubble only: in the installed-app bottom bar the dock's own item colours apply, as they do for every accent source. If a custom theme drops `--gd-accent` entirely, the variable is invalid, the bubble falls back to its default black, and nothing breaks.

### The footer's `copyright` line and `{year}`

`copyright:` is plain text. `{year}` in it is replaced with the year of the build (UTC), so `copyright: © 2011–{year} Name` needs no edit each January. The year changes when the site is next built: a site that is not rebuilt keeps its old year. Only this exact spelling is a mark; a line without it is printed as written.

### Site chrome — what `_site.md` sets, a page cannot change

A content page renders from `{ ..._site.md, ...its own frontmatter }`, so a page's keys win. That is for what a page says about itself (title, description, share image, `noindex`, layout, look). Site chrome is the exception: when `content/_site.md` (with the `_site.md` of the page's folder over it) sets one of these to a non-blank value, the page's own line for it is ignored, and the build log names the line and the file that sets it. The build goes on. A key is on the list only where a page's own value is harmful or meaningless:

| key | why a page cannot change it |
|---|---|
| `brand`, `site-logo` | who the site says it is, in the header of every page |
| `favicon` | the site's icon in the browser tab |
| `nav`, `header-cta`, `header-actions` + `header-actions-*` | links and buttons in the header every page shares, read as the site's own (the cart keys say whose cart it is and where it leads) |
| `footer` + `footer-*`, `copyright`, `copyright-href`, `language-href` | the same, in the footer |
| `fonts` | the stylesheet the site loads from another address |
| `analytics-token` | where visitor analytics go |
| `site-key` | the site messages are sent under |
| `generator` | what the site says built it |
| `assistant-name`, `kaito-corpus` | the site's assistant: its name, and what it answers from |
| `rel-me` | the profiles elsewhere the site names as its owner's |
| every `blog-*` key | the blog is the site's; a page has no meaning for these |

Not on the list, so a page may still set them or turn them off for itself: `announce` + `announce-*` (a page's own announcement, or none) and `age-gate` + `age-gate-*` (the age gate is a per-page feature), and everything a page says about itself.

**Locale folders.** A page in a locale folder (`content/ko-kr/…`, its home `content/ko-kr/home.md` included, which the build command stages as `content/ko-kr.md`) whose folder has no `_site.md` keeps its translated chrome: only `favicon`, `fonts`, `analytics-token`, `site-key`, `generator`, `kaito-corpus` and `rel-me`, which no translation changes, are reserved. Once `content/ko-kr/_site.md` exists, it governs that locale's pages: a key on the list is reserved there only when `content/ko-kr/_site.md` itself sets it, and the log names that file. A key only `content/_site.md` sets stays the page's.

A key `_site.md` leaves unset still comes from the page, and a site with no `_site.md` is untouched, so a site that keeps its chrome on its pages renders as it did. The list, the reasons, and the keys deliberately left to the page are in `site-chrome-keys.mjs` (pure, import-free; both page routes call it through `applySiteChrome` in `astro/src/lib/locale-editions.mjs`).

### Profiles elsewhere — `rel-me`

```
rel-me: https://social.example/@name ; https://code.example/name
```

In `content/_site.md`: whole `https://` addresses separated by `;`. Each one is a `<link rel="me" href="…">` in the head of the home page of every language, which is how a service such as Mastodon confirms that a profile and a site belong to the same person. Nothing on the page changes, and no existing link is marked. No line, or an empty one, adds nothing.

Only what the line names is used, and only from `content/_site.md`: a page's own line, or one in a locale folder's `_site.md`, adds nothing. An address that is not a whole `https://` one, that has a user name or password in it, or that is on the site itself is skipped and named in the build log. The reader is `rel-me.mjs`. A page the site's worker composes in the home page's shell does not carry the links.

### `_headers` — the build owns it

The static build copies public files into its output directory by default. Set `SITETILE_LINK_PUBLIC=1` to opt into hardlinking regular public files, falling back to a copy when the filesystem cannot create a hardlink. In this mode, symlinks are preserved without following their targets. Enable linking only when the caller removes the staged `public/` directory after building, restoring any original `public/` directory, before consuming `dist/`.

With linking enabled, public files and their output counterparts can share an inode until cleanup. Post-build tools that change output files must write a temporary file beside the destination and rename it over the destination; `write-file-atomic.mjs` provides this operation for Tile's passes. Directly truncating or appending to a linked file would also change its public source. Development serving is unchanged.

Every `*.svg` a built site serves is delivered with `Content-Disposition: attachment`: an uploaded vector file is an image, not a page, so it never opens as a document on the site's origin. `<img>` and CSS `url()` are unaffected; embedding an SVG with `<object>` or `<iframe>` no longer renders it. The build owns `dist/_headers`: put your own rules in `assets/_headers` (it reaches `public/` before the build, like any other asset) and they are kept first, byte for byte, with the platform's `/*.svg` rule appended once after them — rebuilding changes nothing, and a file that already carries the rule is left as it is. The merge runs at `astro:build:done` (`astro/svg-attachment-headers.mjs`), so anything that writes `dist/_headers` after the build replaces it and must merge the same way. A file with 100 rules already (Cloudflare Pages' limit) fails the build rather than shipping without the rule.

### `_query-redirects.md` — query-string 301s, compiled into the worker

`_redirects` cannot match a query string (Cloudflare lists `?` rules as unsupported), so a site arriving from `/product.php?cid=12` or WordPress's `/?p=123` has no server-side 301 for the links it already has out in the world. `ir/_query-redirects.md` is the answer: the same three-column grammar as `_redirects`, with `from` allowed to carry `?k=v`, `#` comments, and `301` only. It is site DATA like `_theme.md` — never a page. `query-redirects.mjs` (pure, import-free, like `site-core.js`) is the ONE canonicaliser and compiler: the platform that writes the file, the build that compiles it and the emitted worker that matches a request all run the same bytes. The emitter (`packages/dynamic-corals/square-shop/emit-shop-function.mjs --query-redirects <file>`) bakes `CFG.queryRedirects = { v:1, byPath: { "<canonPath>": { "<canonQuery>": "<to>" } } }` and the worker answers an exact hit with `301 Location: <to>` — the query was the key and is not re-appended — at the one point where the request would otherwise reach the static assets, after every route the worker answers itself has declined, so a rule can never take a worker-owned page away; a path not in the map costs one object index. Keys are case-sensitive and order-insensitive, duplicates kept; `?a` and `?a=` are one key; a non-UTF-8 pair (Big5 in an old Taiwanese query string) compares raw instead of becoming U+FFFD. Refusals are by name and fatal, never truncating: bad encoding, `%2F`/`%5C`, control characters, an off-site or placeholder `to`, a `to` that is itself a source (chain), duplicates and collisions, a path the worker answers itself (`/__reef/*`, `/_yt/*`, and whatever the emitter's `claimedBy` — the worker's own route matchers — says it claims: storefronts, checkout completion with its locale fallback, buyer and result pages, forwards with the transport's startsWith prefixes), a key with more than 64 request spellings to probe (`too_ambiguous`), and the caps — 500 rules, a 64 KB map, 1,000 chars per `from`/`to`. On the request side a search longer than 16 KiB is not parsed (≥ 12 × 1,000 + 1, so every accepted `from` still matches in its browser spelling; a merely equivalent spelling past it falls through to the static assets). No file ⇒ the emitted worker is byte-identical to one emitted before this existed (`emit-query-redirects.test.mjs` holds it there).

Who owns a request, stated once: **the guarantee is the runtime placement** — the lookup runs only at the ASSETS fall-through, after every worker-owned matcher has declined, so a rule can never take a worker-owned page away whatever the compiler accepted. The compile-time `reserved_path` refusal is an **early refusal** on top of it: it probes the worker's own matchers (`claimedBy`) over the key's request spellings — every path alias `canonPath` folds onto the key (as written, canonical, NFD, trailing `/`, `/index.html`) × the `from`'s query, the sorted key, and, for each repeated parameter name, one ordering per distinct value with that value first (matchers read the first value; the key is order-insensitive) — so a rule that could never fire is refused by name at build instead of shipping dead. A gap in that probe costs a dead rule, not a stolen route.

## 🔴 Marker growth policy (dogfood phase)

> The minimal set is 5 **on purpose**. Do **not** pre-build section types for hypothetical needs (shiny-object trap / premature engineering).

- **Hit a layout the 5 can't hold? Judge in one second:**
  - **Reusable shape** → add a real marker on the spot (update `site-core.js` KNOWN_TYPES + a layout component + tests). Clean Markdown = the moat.
  - **Genuinely one-off weird thing** → use `embed` (verbatim). Don't grow a marker for it.
- **Growth is demand-driven**: graduate a candidate when you actually hit it a **2nd time** on a real page — not on the first sighting, not speculatively.
- **The buffer-then-graduate discipline** (embed → seen ≥2× → graduate) is a **phase-2** rule — it only kicks in once there are external paying Site customers (can't redeploy per-site). In the current all-in-house dogfood phase, just add the real marker the moment a reusable shape recurs.

### Graduated

- **First graduations:** `grid-cell-CTA` (`### Title →/href`, a whole-cell link) and `hero media variant` (`media=avatar|logo`). Each earned its place by reaching a SECOND independent site: a cell link on one and product cards on another; a round avatar on one and an uncropped wordmark on another — that avatar/logo split is exactly what `media=` resolves. Block-image *rendering* was a base-content fix, not a marker.

- **`links` (blogroll, #76):** `%% sitetile: links %%` + optional caption + `- [Name](https://example.com) — one-line recommendation` items → one static card per site (name, host, recommendation). One-way and curated: no feed, no reciprocity. **Degradation contract:** neither renderer ever fetches the linked site (no title/favicon/preview lookup, no liveness check), so a card renders identically whether that site is up, down or gone. A disallowed destination (`javascript:` …) degrades to a plain-text name; zero items renders the heading and caption with no empty list. External cards get `target="_blank" rel="noopener"` like every other external link — no `nofollow`/`ugc` (the owner wrote the list, so it is an editorial endorsement) and no `noreferrer` (the recommended site seeing the visit is the only reciprocity this coral has). Tests: `links-coral.test.mjs`.

### Observed candidates (NOT built — watch list, from real marketing-page work)

A basic marketing homepage fits the 5 cleanly. A *fuller* real one recurs these, which the 5 hold awkwardly:

| Candidate | Why 5 don't fit | Universality | Stopgap |
|---|---|---|---|
| **testimonial / quote** | prose loses the quote/avatar semantics + layout | ⭐⭐⭐ strongest | prose |
| **stats / metrics band** | number+label, not title+body cards | ⭐⭐⭐ strongest | grid (awkward) |
| logo / "trusted-by" strip | image row, not text cards | ⭐⭐ | grid / embed |
| pricing table | per-column price + feature list + CTA | ⭐⭐ | embed |
| faq / accordion | flat Q/A loses fold (native `<details>` could do it zero-JS) | ⭐⭐ | prose |

**testimonial + stats** are the strongest candidates — graduate when a real page hits them a 2nd time. Until then: not built.

### ⚠️ `grid` overload observation

`grid` is currently doing double-to-quintuple duty (features / steps / logos / stats / pricing). Short-term fine (features/steps fit well), but stats/logos/pricing each have their own structure — long-term they should split into their own markers rather than turning `grid` into a parameter monster.

## Known limits

**The raster badge can draw A–Z and 0–9, and nothing else.** `favicon.ico` and
`apple-touch-icon.png` are PNGs, and this package has no font engine and no image library to make
one with — putting either on the critical path of every site build is a price the icon set is not
worth. So the letter in those two files is drawn from a stroked geometric alphabet in
`icon-core.mjs` (accents fold to their base letter: É → E). A site whose initial is 山, Ж or 한 gets
its real character in `favicon.svg` — which is what browsers use for the tab — and a plain
colour badge on the iOS home screen. A wrong letter would be worse than none, so nothing is guessed
at; the test asserts the blank case rather than describing it. A site that wants a lettered iOS
icon in any script sets `favicon:` to its own mark, or hand-places `public/apple-touch-icon.png`.

**Text direction: LTR only.** The renderer ships nine-language localisation and will happily set
Han, kana and Hangul, but it has no right-to-left support and does not pretend to. Measured rather
than assumed, 2026-08-11:

| | |
|---|---|
| `<html dir>` emitted | never |
| logical properties in `site.css` | `margin-inline` ×10, and nothing else |
| physical properties | `left:` ×25, `right:` ×17, `border-right` ×7, `margin-left` ×8, `text-align: left` ×3 |
| RTL locales in `LINGO_BCP47` | none |

So an Arabic or Hebrew page would render, and render left-to-right. That is a defect, listed here
because a reader who finds out by trying it has lost more than a reader who was told.

**"RTL" is three different features, and this is the only one missing.** Worth separating before
anyone estimates it:

| | where it lives |
|---|---|
| Bidirectional text (Arabic, Hebrew) — `dir=rtl`, logical properties | **not built** — this section |
| Vertical CJK setting (縦書き) — `writing-mode: vertical-rl` | built, in the EPUB toolchain |
| Right-opening page order (comics) | built — `pagetile`'s `direction: ltr\|rtl` |
| Back cover (comics, photobooks) | built — `pagetile`'s `back-cover: true`: in a spread the last page stands alone, as the cover does |
| Text under a page's picture (photobooks) | built — in a `source: photobook` book the lines under a page's image are shown with it, as plain text without HTML comments; in every other book they stay unseen notes |

**PRs are welcome for the first row, and this is what one would need.** We are not building it
ourselves: nobody here reads or writes an RTL script, so we could not dogfood it, and a typographic
feature verified only by someone who cannot read the output is a feature verified by nobody.

1. `dir` on `<html>`, derived from the page's locale.
2. The physical properties above become logical ones. The count is the estimate.
3. 🔴 **The part that is not ours to merge.** A site's theme lives in that site's own repo, so base
   going logical fixes nothing for a theme that writes `margin-left`. RTL needs every theme author
   to follow, and no PR here can do that for them. Say so in the PR rather than discovering it
   after: a renderer that is RTL-correct under themes that are not has moved the bug, not fixed it.
4. A fixture in an RTL script, and — this is the one that actually matters — a reviewer who reads
   that script. We will merge on their word, not on ours.

## Import path (Recast SKU)

`import/mirror-import.js` converts an ejecta **mirror's HTML → clean Markdown IR** — the technical body of the **Recast** SKU and the #5 破釜沈舟 conversion mechanism. 🔴 This is sitetile's **import side**, NOT a parallel transform. Per-source-theme knowledge lives in a `THEMES` table (best-effort; reports per-template manual work; never fabricates structure). See its header for details.

### Generated share cards

`og-cards: true` generates missing preview cards after the HTML build; a rendering
failure fails the build. `og-cards: false` disables generated cards. A card shows the page's
title and, under it, the site's name; a page named like the site has the name once.
Empty or null-like frontmatter values (`og-cards:`, `og-cards: null`, `og-cards: ~`,
`og-cards: ""`, or `og-cards: ''`) also explicitly disable generation. Authored
`share-image` / `og-image` values, then raster `image` values, keep priority.

Omitting `og-cards` currently leaves generation off. The single
`OG_CARDS_DEFAULT` constant in `astro/src/layouts/SiteLayout.astro` controls the
future default; it stays `false` pending a large-site card-time benchmark. When
that constant is enabled, an omitted option permits per-page degradation: failures
are grouped by reason with a page count and up to five page paths, generated image
metadata is removed (Open Graph, Twitter and JSON-LD), and the build continues. Explicit
`true` remains strict regardless of the default.

## Footer columns

In `_site.md`, `footer-cols:` puts columns in the footer:

```yaml
footer-cols: Company: About=/about ;; Help: FAQ=/faq
```

The brand block can show a logo, a wordmark, and a short tagline:

```yaml
footer-logo: /logo.svg
footer-brand: Example
footer-tagline: Since 2013
```

`footer-logo:` links home and appears before the `footer-brand:` wordmark.
It uses the same 44 × 44 image and empty alt text as the simple footer, with
an accessible “Home” label on the link. `footer-tagline:` renders below the
wordmark as plain text in `rf-foot-tagline`; HTML is escaped, surrounding
whitespace is trimmed, and an empty value is omitted. The tagline applies only
to the columned footer. Omitting these keys preserves existing footer HTML.

`;;` separates columns; `;` separates items within a column. A column starts with
`Heading:`. Items use `Label=href`; omit `=href` for plain text. An item splits at
its last `=`, as it always has, when what follows is a link target that starts
with `http://`, `https://`, `//`, `/`, `#`, `?`, `mailto:` or `tel:` (schemes
match in any case, so `HTTPS://` and `MAILTO:` count); otherwise it
splits at the first `=` that is followed by such a target; otherwise at the last
`=`. So a label keeps the `=` it held before (`a=b=/c`), and a link with a query
is read whole (`Shop=/p?id=1`). A path with none of those starts is not such a
target, so `Rel=page.html?x=1` still splits at its last `=`. When a query value
itself starts a link (`In=/login?next=/home`), the item splits there, as before.
To keep such a link whole, percent-encode the value's first character
(`In=/login?next=%2Fhome`). Do not write the `=` between a key and its value as
`%3D`: `/login?next%3D/home` reads as the key `next=/home` with an empty value.
`%3D` is right only for an `=` that sits inside a value (`q=a%3D/b`).

Each column keeps `rf-foot-col` and adds `rf-foot-col--<n>` (1-based position)
and `rf-foot-col--<slug>` (the heading in lowercase ASCII, with runs of
non-alphanumeric characters replaced by `-` and leading/trailing `-` removed).
For example, the first column above has
`rf-foot-col rf-foot-col--1 rf-foot-col--company`. Use the name class to style a
column across position changes, or the positional class to style a given slot.
An empty slug (such as a CJK-only heading) adds only the positional class.
When headings produce the same slug, only the first gets the name class;
later columns get only their positional class. Sites without `footer-cols`
keep their existing footer HTML.
