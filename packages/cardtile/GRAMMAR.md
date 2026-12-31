# Card grammar

A Card is one Markdown file: a frontmatter fence, then lanes (`## grid`, `## back: <id>`,
`## assets`), each holding `- [ ] %% card: <type> <params> %% <body>` lines. The cell types and
their parameters live in [ai-ops.mjs](ai-ops.mjs) (`CELL_TYPES`, `UNIVERSAL`); editor labels and
hints live in [w/cell-i18n.mjs](w/cell-i18n.mjs).

A line's marker has a second spelling, `%% cardtile: <type>`. It is read exactly like
`%% card: <type>`, and a line keeps the spelling it has when the file is saved. New lines are still
written `%% card:`; [docs/VOCABULARY.md](../../docs/VOCABULARY.md) says when that changes. The first
lane may likewise be headed `## front` instead of `## grid` and keeps the heading it has.

This note covers what belongs to the whole card: its settings, views, backs, geometry, the editor's
embedding protocol and the custom-domain API, followed by the link and social icon rules. The same
rules are exported as data from [ai-ops.mjs](ai-ops.mjs) (`FRONTMATTER`, `CARD_SETTINGS`, `BACKS`,
`GEOMETRY`, `EDITOR_PROTOCOL`), and [ai-ops-card.test.mjs](ai-ops-card.test.mjs) holds that data,
and every whole-card example below, to what the code reads.

## Composing

What one tile is for, how much fits on it, what the wall does with it, how to lay out a presentation
and when Cards is the wrong tool is written once, for agents, as `COMPOSITION` in
[ai-ops.mjs](ai-ops.mjs). It is not repeated here. Each of its sentences says which view it speaks
of. Its numbers (lines of text a tile shows, characters per line, a picture's share of a tile, rows
of links, the width of one wall column) were measured in a browser by
[w3/deck-composition.smoke.mjs](w3/deck-composition.smoke.mjs), which writes
[w3/deck-composition.measured.json](w3/deck-composition.measured.json);
[ai-ops-composition.test.mjs](ai-ops-composition.test.mjs) holds the guide to that receipt and the
receipt to the stylesheet, so a change to a tile's shape or type fails until it is measured again
and the guide rewritten. The short form: in the stack and list views each tile has a portrait front
to itself, so one tile carries one idea, and a presentation is a sequence of `text` tiles. The
`slides` tile is an image carousel inside one tile, not a way to build one; agents are told so in
`CELL_TYPES.slides.note`, a field for the agent door only (people read the type's `hint`).

## Card settings (frontmatter)

One `key: value` per line between the `---` fences at the top of the file. **A key at its default
is written as no line at all**: remove the line to go back to the default. The editor removes a line
when its control returns to the default, so never write out a default such as `theme: auto`.
Keys not listed here are kept in the file and do nothing.

```markdown
---
title: Aster
accent: #c0392b
theme: dark
views: stack wall
view: wall
---

## grid

- [ ] %% card: profile w=6 %% Illustrator.
```

Set in the editor's Cards settings:

| Key | Values | Without the line |
|---|---|---|
| `title` | one line of text, unquoted | the card's handle |
| `accent` | a CSS colour; the editor writes lowercase `#rrggbb` | `#0a8c8e` |
| `theme` | `light` or `dark` | follows the visitor's system |
| `header` | `left` | avatar centred above the name |
| `icons` | `mono` (also read: `grey`, `gray`, `monochrome`) | fetched marks keep their colours |
| `backdrop` | `asset:<id>` or an image URL | no backdrop |
| `backdrop-dim` | a number 0–100, no `%` (editor offers 0, 25, 45, 65) | derived from the accent |
| `views` | some of `stack list wall`, in that order | all three |
| `view` | one of `views` | the first of `views` |
| `back` | `"#<id>"`, in double quotes (see Backs) | the printed business card |

Written by hand only:

| Key | Values | Without the line |
|---|---|---|
| `arrows` | `on`: arrows on link rows and calls to action | no arrows |
| `since` | a year: the footer reads `© <since>–<this year>` | this year only |
| `radius` | `square` | rounded tiles |
| `lang` | a BCP 47 tag such as `zh-TW`; anything else is `en` | `en` |
| `generator` | `off` removes the generator meta tag; other text replaces it | `feelreef` |
| `powered-by` | `on`: a credit link in the footer | none |
| `locales` | the Card's languages, e.g. `[en-US, ja-JP]`, at most 12 (see Languages) | one language |

A `backdrop-dim` that is not a number means the default, not 0. `powered-by` is ignored whenever
the platform states whether the card is in the card pool.

## Languages

Cards use one file per language. Set `lang:` to the main language and list languages in
`locales:`. The main language may appear in that list. Each other listed language can have
its own file with a title and tiles.

```markdown
---
title: Aster
lang: en-US
locales: [en-US, ja-JP]
accent: #c0392b
---

## grid

- [ ] %% card: profile w=6 %% Illustrator.
```

```markdown
---
title: アスター
lang: ja-JP
---

## grid

- [ ] %% card: profile w=6 %% イラストレーター。
```

A language file changes the words, never what the Card is. It is rendered as written when it is
chosen; keeping its tiles in step with the main file's (which tiles, their order and sizes, the
backs) is the writer's job, and the engine does not compare the two. Everything the frontmatter
decides for the whole Card is read from the main file, always:

| Key | Decided by | Why |
|---|---|---|
| `title` | each language file (absent: the main file's) | the Card's name, in the owner's words |
| `lang` | each language file (must be its tag; absent: the tag) | the language of the words served |
| `accent`, `theme`, `header`, `icons`, `radius`, `arrows` | the main file | one Card looks one way in every language |
| `backdrop`, `backdrop-dim` | the main file | a picture is an asset, and assets are the Card's |
| `views`, `view`, `back` | the main file | the structure a visitor navigates |
| `since`, `generator`, `powered-by` | the main file | the same Card, the same footer and page metadata |
| `card-page`, `cardtile` (the claim) | the main file | which handle the file is |
| `locales` | the main file | which languages exist |

A language file may carry only `title` and `lang`. Any other frontmatter key is refused when the
file is saved (`cards_language_key_refused`, naming the key) and ignored when it is read. That
includes keys this repository does not read: a repository that embeds the engine may read them for
the whole Card. A line such as `accent: #f00` in the text between the frontmatter and the first lane
is refused the same way, because the renderer reads a `key:` line wherever it starts a line. A `lang:`
that is not the file's tag is refused (`cards_language_lang_mismatch`).

All files share the main assets lane. A language save drops any supplied assets lane.
Any `asset:<id>` in the main file or any stored language file, even in prose, blocks `delete_asset`
and marks the asset as `referenced` in manifests. When there are live language files, the
cardtile worker reports the referring files in `used_by` on refusal. Clients may omit that field.

The orphan list checks the main file for text references. For language files, a dry run
checks text references and a committed main save checks picture fields.

A main or language save clears an image when it removes the last stored use in a picture
field across all files. Picture fields include the backdrop and pictures on both sides of
a tile. Prose alone cannot keep an image that loses its last picture use. Uploads that
were never used stay in the assets lane. You cannot restore a cleared image. Upload it
again to bring it back. A reference to a missing asset shows nothing.

The cardtile worker skips cleanup if any file it needs to check exceeds 6 MiB, including
images in the main file, or if it cannot complete the scan.

### Language tags

A tag in `locales:`, in a route or in `?lang=` is read the same way:

| Written | Read as | Rule |
|---|---|---|
| `ja-JP`, `JA-jp`, `ja_JP` | `ja-JP` | case as RFC 5646 writes it (language lower, script Title, region upper); `_` is `-` |
| `zh-hant-tw` | `zh-Hant-TW` | the same |
| `zh-TW` and `zh-Hant-TW` | two tags | nothing is aliased; matching decides how near they are |
| `es-419`, `sl-rozaj` | as written | numeric regions and variants are tags |
| `*`, `en-x-private`, `de-u-co-phonebk`, `en-`, `e`, `<x>`, over 35 characters | not a tag | the renderer's `<html lang>` shape only: letters, then 2–8 letter or digit subtags |

A request is matched against the listed tags that have a file (and the main file's own `lang`) in
this order. A listed tag with no file is not a candidate: it would be the main file anyway, and must
not stand in the way of a near language that has a file.

| Step | Example | Served |
|---|---|---|
| exact | `ja-JP` | `ja-JP` |
| lookup: drop the last subtag until one matches (RFC 4647) | `zh-Hant-TW` with `zh-Hant` listed | `zh-Hant` |
| the same language, the first listed (the main file's own `lang` before them all when it is not listed) | `en-GB` with `en-US` listed | `en-US` |
| …but never across Chinese scripts, named or implied by the region | `zh-CN` with only `zh-TW` listed | the main file |
| nothing matches | `fr` | the main file |

### Which file a visitor gets

1. `?lang=<tag>`. A well-formed value decides: a match is served, anything else is the main file,
   and the header is not asked. An empty or malformed value is ignored.
2. `Accept-Language`, with its `q` weights: the highest weight that matches wins, ties keep the
   header's order, `q=0` excludes, `*` matches nothing.
3. Otherwise, the main file.

A chosen language with a file is served as that file's `title` and lanes over the main file's other
keys and assets. A missing or unlisted tag may match a related language. For example,
`fr-FR` can select `fr-CA` when only the latter has a file. The page (`<html lang>`), the markdown exits
(`Accept: text/markdown`, `/<handle>.md`) and their `Content-Language` all name the file actually
served. Every answer of a Card that lists `locales:` says `Vary: Accept, Accept-Language`, and its
page carries one `rel="alternate" hreflang` link per language it is served in (the main file's own
`lang`, listed or not, and each listed language that has a file; its `?lang=` address) plus `x-default` (the bare
address). A listed language without a file gets no alternate. The
canonical address is the file's: a language file's page names its `?lang=` address and the main file's
page the bare one, whether `?lang=` or the browser chose it, so one language is one page, the same
bytes for everyone who is served it. A Card without `locales:` answers exactly as a Card always has.

Which language files exist is the main file's own fact: the main file's record names each one, and
the Worker reads only the file it names, in the same read as the main file. A removed file is never
served again, even while its removal is still settling in the store, and a tag listed again has no
file until a new one is saved. Through the API, a language file and the main GET of a Card with
`locales:` are read from the Card's current state, the main file and its language files together,
even while what visitors are served is still catching up with a save.

### Language files through the API

On both prefixes, beside the main file's routes:

| Method | Path | Body or header | Answer |
|---|---|---|---|
| `GET` | `/_api/cards/<handle>/lang/<tag>` | | `{handle, lang, version, markdown, assets, total_bytes}` includes the file without an assets lane and the main file's asset manifest (`referenced` counts text references across files). |
| `GET` | `/_api/cards/<handle>/lang/<tag>/full` | | the file with the main file's assets lane |
| `PUT` | `/_api/cards/<handle>/lang/<tag>` | `{markdown, create?, base_version?, dry_run?}` | `{handle, lang, version, commit, bytes, created, wouldChange}` |
| `DELETE` | `/_api/cards/<handle>/lang/<tag>` | `If-Version`, optional | `{handle, lang, deleted: true}` |

A language file has its own version, and `base_version` / `If-Version` are that version. Its links
pass the same scheme, count and safety checks as the main file's, and it obeys the same byte ceiling,
per file. The main file's routes take no `?lang=` (`cards_language_use_path`): there, a lost query
would turn a translation's save into an overwrite of the main file, or a removal into the deletion of
all files.

Before creating a language file, check that the main `GET` reports
`capabilities.language_create: true`. Only then rely on `create: true` to save
a new file. Older builds can ignore `create` and overwrite an existing file.
If the flag is missing or false, stop. Check again if the build may have changed.

With `create: true`, an existing file returns HTTP 409 `cards_language_exists`
even if you send its current version. To edit it, omit `create`, read the file,
merge your changes and send its version as `base_version`. An omitted, null,
empty or whitespace-only base allows a first save without `create` but returns
HTTP 409 `cards_language_base_required` for an existing file. Both conflicts
include `conflict: true`, `expected: null` and the file's `current` version.
A dry run checks the same conditions. The write queue checks them again at commit.

### Previewing a draft

Check for `capabilities.preview_target: true` on the main read. It means this
build records the target and main source version at creation, checks any supplied
source against the main file and enforces the recorded target and base at handoff.
Check support again before opening a parked draft if the build could have changed.
A missing or false flag gives no such assurance.

Send `POST /_api/preview` with `handle`, `markdown`, `target` and `source_version`.
Use `target: "main"` for main edits, including a change to the main language.
For a translation, use a listed non-main tag such as `"ja_jp"` and the **main**
version from the read you used to prepare the draft. The cardtile worker normalizes
the tag to `ja-JP` and combines the draft title and tiles with the main settings
and assets. You may omit the draft's `lang:` line.

A language preview requires `source_version`. A main preview without it uses the
main version at assembly, or `null` for a new handle. Send the version whenever
you have one. HTTP 409 `cards_preview_stale_source` means you need to read the main
file again and rebuild the draft. Invalid targets and missing or malformed required
versions return HTTP 400. Add `dry_run: true` to validate without storing a preview
or issuing a URL.

The URL displays the draft for up to an hour. For the main editor, read
`GET /_api/preview/<id>`. The answer includes `handle`, `gen`, `target`,
`source_version` and `base_version`. A main draft also includes `markdown`.
A language draft returns HTTP 409 `cards_preview_language_file` without markdown,
even if the list has changed. Save the original translation through its language
route with that file's own version.

Include the URL's final segment as `preview_id` on a main `PUT` with the edited
markdown. This checks the same target, handle and lifetime and pins the write to
the parked base. A draft without a base can only create. A plain markdown save
without a preview ID carries no evidence of where its text came from.

An older preview without a target can open only as a main draft. The editor
read accepts an omitted target or `?target=main`. A language selection via
`?lang=` or a different target returns HTTP 409 without markdown. A draft with
a different explicit language from the stored main file also returns HTTP 409,
even if neither file lists that language. A draft without a language line can
still open. The response keeps `target` and `source_version` null and returns
the original `base_version` if recorded. A main save with that ID checks this
base or requires absence if there was none. Language saves refuse `preview_id`.
Text alone cannot establish which file the author intended to edit.

For new requests that omit the target, a draft's explicit `lang:` indicates a
translation if it differs from the saved main language and appears in either
file's `locales:`. Supply the main source version for a translation. For an
intentional main switch, send `target: "main"` explicitly.

### Reviewing a main save

Both `GET /_api/cards/<handle>` and `GET /_api/card/<handle>` return `languages`
and three flags in `capabilities`. This build reports `preview_target: true` on
both storage modes. It reports `language_create: true` when the write queue
enforces `create` on every language save. With the queue bound, it also reports
`remove_languages: true`. On a read-only KV deployment,
`language_create` and `remove_languages` are both false.
Each listed non-main tag maps to its file version or `null` if no file exists. With no such
tags the object is empty. The `locales` list appears only when nonempty. If the capability
or map is missing, treat removal support or file state as unknown. A read-only
deployment reads each listed revision named by the main record to compute its
version. A missing named revision returns HTTP 503 `read_failed`.

After a rollback, the stored map can still hold files whose tags the main file no longer
lists. The main `GET` hides those files, even when it returns `languages: {}`. A main save
still checks them. List their tags again as non-main languages to read and back them up.

Dropping a tag from `locales:`, omitting the list or promoting a tag to `lang:` can remove
a stored file. Preview a main `PUT` with `dry_run: true` and omit `remove_languages` to
see affected tags in `languages_removed` when there are any. If you include a list, even
`[]`, a mismatch returns HTTP 409 with `valid: false`, `would_remove`, `missing` and `extra`.
An empty removal set omits `languages_removed` even on a mismatch.
A preview grants no permission to delete. On first contact the cardtile worker may adopt
the stored file and start its confirmation window. Retry after `retry_after_seconds`.
The preview never saves the draft or removes files.

Main and language save dry runs return the stored versions used for the check,
including on a removal mismatch. For example, `"versions": {"main": "v1:0123456789abcdef",
"languages": {"ja-JP": "v1:fedcba9876543210", "zh-TW": null}}`. This snapshot
includes hidden files and listed non-main tags from the stored main file. A null value means
the file was absent. Use the matching version as `base_version` on each save or
send `create: true` for an absent file. Files can change before the reply arrives.

**Removal is permanent.** Before approving it, save the main `GET /_api/cards/<handle>/full`
and each live `GET /_api/cards/<handle>/lang/<tag>` markdown file. The main file holds the
shared assets. To restore from those copies, list the tag again and put the saved language
markdown back through its language route. Listing the tag alone restores no content.

Send `remove_languages` on the main `PUT` only for an approved removal, for example
`"remove_languages": ["ja-JP"]`. The cardtile worker compares the exact set with the live
files inside the write queue. It normalizes tags as above and ignores duplicates and order.
On a real save, omission means an empty set. A mismatch returns HTTP 409 with
`would_remove` (all affected tags), `missing` (omitted tags) and `extra` (unaffected tags).
Review the files again before retrying. A stale `base_version` still returns `conflict: true`.

Approval covers tags. A main save still removes a file edited after review because language
edits leave the main version unchanged. To delete only the version you reviewed, use the
language file’s `DELETE` with `If-Version`. A successful main removal returns
`languages_removed`. Deleting the entire collection removes all its files.

For a handle opened through the authenticated local editor, downloading a backup with
live translations produces a JSON file. Its `main` contains the stored markdown with assets,
`languages` maps tags to their stored markdown, and `draft` contains the current edit.
With no translations the download remains the draft Markdown file. File-only and sandbox
downloads contain just the open document. A host embedding the editor must export the
stored files separately.

| Code | Status | When |
|---|---|---|
| `cards_language_exists` | 409 | `create: true` names a language file that already exists |
| `cards_language_base_required` | 409 | a save of an existing language file has no base version |
| `cards_language_removal_invalid` | 400 | `remove_languages` is not an array of valid tags |
| `cards_language_removal_mismatch` | 409 | the requested set differs from the live files the main save would remove |
| `cards_language_tag_invalid` | 400 | the tag is not a language tag |
| `cards_language_not_listed` | 409 (a `GET`: 404) | the main file does not list the tag |
| `cards_language_is_main` | 409 (a `GET`: 404) | the tag is the main file's own `lang` |
| `cards_language_key_refused` | 422 | the file carries a key the main file decides (`key`) |
| `cards_language_lang_mismatch` | 422 | the file's `lang` is not the tag |
| `cards_language_too_large` | 413 | the file holds more than 5000 tiles |
| `cards_language_no_card` | 404 | there is no main file |
| `cards_language_missing` | 404 | the tag is listed and has no file |
| `cards_language_use_path` | 400 | `?lang=` on a main-file route |
| `cards_locales_invalid` | 422 | a main save lists something that is not a tag |
| `cards_locales_too_many` | 422 | a main save lists more than 12 tags |
| `cards_locales_no_lang` | 422 | a main save lists languages and has no `lang:` that is a tag |

### What a visitor sees

A page served in one of several languages carries a Language list in its footer: one link per language
it is served in, each to its `?lang=` address, named in that language. A listed language with no file is
not in it. A visitor whose browser asks for another of those languages than the page's is offered it in
a bar at the bottom, until they close it; the browser decides that, so the page itself is the same bytes
for everyone it is served to. Both open the other language at the tile the visitor was on (the last
tile, when that language has fewer). The tile is counted in the whole file, from a later window too. Where the file opened is
served in windows and the tile is in a later one, the browser goes on to that window: the visitor is at their
tile, in a pile that starts at that window's first tile, as for anyone who opens a window by its address. Their words
follow the page's language where the engine has every one of them (English, Traditional and Simplified
Chinese, Japanese, Korean), and are all English otherwise: never some of each. The label of a `back` link and the markdown exits are not translated.

Any product limit on the number of languages, and automatic translation, are not part of this.

## Views

A visitor sees the card in one of three views:

- `stack`: a pile of cards, one tile per card, each with a front and a back.
- `list`: the same cards one under another, scrolling.
- `wall`: the whole face as one page, laid out on the six-column grid.

`views:` limits which ones a visitor may switch between (one view hides the switcher), and
`view:` picks the one the card opens on. A visitor who switched views gets their own last pick
back next time, when it is still offered. The editor writes `views:` only when not all three are
on, and `view:` only when it is not the first of them.

## Backs

A back is what a tile shows when it turns over. Backs are one level deep: a back cannot open
another back.

```markdown
---
title: Aster
back: "#about"
---

## grid

- [ ] %% card: profile w=6 back=#about %% Illustrator.
- [ ] %% card: link w=3 %% [Shop](https://example.org/shop)


## back: about | About me

- [ ] %% card: text %% I draw things.
```

- `## back: <id>` starts a back lane, and `## back: <id> | <Title>` gives it a title. The id is
  lower-cased and spaces become hyphens. Files that say `## drawer: <id>` are still read and keep
  that word.
- `back=#<id>` on a tile points it at that lane. It is honoured on `profile`, `text`, `link` and
  `feature`, which open it in every view. `video`, `slides`, `social` and `embed` turn over to it in
  the stack and list views, and on the wall they do not open it. A pointer to a lane that does not
  exist does nothing.
- A `link` whose address is `#<id>`, or a `feature` with `href=#<id>`, opens that back too.
- `back: "#<id>"` in the frontmatter is the **default back**: every tile without a back of its own
  that is not a link or a video turns over to it. Keep the double quotes; a bare `#` starts a YAML
  comment. (This repository's readers also accept it unquoted or without `#`, but the editor
  writes it quoted.)
- With no default back, those tiles turn over to the printed business card: the card's name, a
  QR code and its address. In the stack and list views a link without a back turns over to its
  address, and a video to its YouTube page.

## Size and geometry

```markdown
---
title: Aster
---

## grid

- [ ] %% card: link w=3 %% [Shop](https://example.org/shop)
- [ ] %% card: link w=3 %% [Blog](https://example.org/blog)
- [ ] %% card: text %% Text always spans the whole card.
```

- A card is six columns. There is no `cols:` key.
- `w=1` to `w=6` is the only size. Values are clamped to that range, and a cell with no `w` is one
  column wide. On a wall narrower than its full 648 px (a phone), a `feature` with a `title`, `cta` or
  body, and a `slides`, written one column wide are drawn two wide: one column has no room for their
  picture.
- **There is no height parameter.** Height comes from content: a row is at least one column-width
  square and grows to fit. `h=` is retired: ignored by the layout, never offered, never written.
- `text` cells and cells with `bleed` always span all six columns, whatever their `w`.
- On the wall a bare picture (a `feature` with no `title`, `cta` or body) at `w=6` keeps its own aspect
  ratio; narrower, it is cropped to a square. `label=on` at `w=6` crops it to 2:1; with a `title`, `cta`
  or body it is not cropped. In the stack and list it is always shown whole. An `embed` is as tall as it
  is wide on the wall; in the stack and list it fills the front.
- Cells pack in file order, but a later narrow cell may fill a gap left earlier.
- Width only matters on the wall view. Stack and list show each tile as a full-width card, which
  is why the editor sets width on the wall only.

## Editor protocol (for hosts embedding `/edit`)

A host page frames `/edit?host=<its own origin>` and talks to it with `postMessage`. The origin
must be exactly `https://feelreef.com` (a deployment whose `PREVIEW` is `"true"`, so never production,
also takes the one https origin its `CARD_EDITOR_PARENT` setting names, and `http://localhost` on any
port): no path, query or credentials; anything else is refused with a 400. The editor posts only
to that origin, never `*`, ignores messages from any other origin, and may be framed only by it.
It holds no credential: the host stores the card.

Every message is an object with `v: 1` and a `type`; anything else is ignored.
The editor accepts both `card:` and `cardtile:` prefixes for every host-to-editor type below,
with the same suffix and fields. It still sends `card:` messages so existing hosts keep working.
Hosts must accept both prefixes before senders switch to `cardtile:`.

| Direction | `type` | Fields | When |
|---|---|---|---|
| editor → host | `card:ready` | | on start, every 500 ms until the first `card:load`, for up to 60 s |
| host → editor | `card:load` | `md`, `handle`, `cardUrl`, `locale`?, `version`? | load a card (a second load reloads) |
| editor → host | `card:load-failed` | `message` | `md` missing or not a card |
| editor → host | `card:change` | `md`, `dirty` | after each edit, debounced 150 ms |
| editor → host | `card:save` | `md` | the person pressed Save (or Cmd/Ctrl+S) |
| host → editor | `card:saved` | `version` | the save was stored |
| host → editor | `card:save-failed` | `message` | the save was refused; `message` is shown as written |
| host → editor | `card:get-draft` | | ask for the current draft |
| editor → host | `card:draft` | `md`, `dirty` | the answer; `md` is `null` before `card:load` |
| host → editor | `card:propose` | `md` | put `md` in the editor as an unsaved draft; only the person saves it. Not kept in the browser's draft until the person changes it |
| editor → host | `card:propose-failed` | `message`, `reason?` | before `card:load`, or `md` is not a card; `reason: 'unsaved'`: the editor holds unsaved changes of the person's own, which stay as they were |

`dirty` is true when the draft differs from what the host last loaded or confirmed saved.
`card:saved` and `card:save-failed` are ignored unless a save is out. A proposal is announced
like any edit, with `card:change`. Every `md` is the whole file, `## assets` lane included; a host
that saves through `save_cards` uploads new assets with `put_asset` first
(`splitCard()` in [w3/host-bridge.mjs](w3/host-bridge.mjs) does that split).
A draft carries no removal approval. On `cards_language_removal_mismatch`, name the
`would_remove` tags in `card:save-failed` and keep the draft. Never infer consent from it.

## Custom-domain API (server to server)

`/_api/vanity/<handle>` binds a creator's own domain to a card. It sits behind the same bearer
token as the rest of `/_api/` and is called by the platform's server, not by an editor or an
agent: an agent uses the platform's `connect_card_domain` tool. The authoritative description,
including every error, is the header of [serve/card-vanity.mjs](serve/card-vanity.mjs); setup is
in [serve/CUSTOM-DOMAIN.md](serve/CUSTOM-DOMAIN.md).

| Method | Body | 200 response |
|---|---|---|
| `GET` | | `{handle, host \| null, redirect}`, plus `invalid_host` or `inconsistent` when set |
| `PUT` | `{host, redirect?, expect?}` | `{handle, host, redirect, changed}` |
| `DELETE` | `{expect?, host?}` | `{handle, host: null, changed}`; with `host`, also `orphan_removed` |

`host` is a lowercase host name, not under a platform zone and not an IP address. `redirect`
(default `true`) makes the domain the card's one address, so the platform address redirects to
it. `expect` is the `{host, redirect}` a previous `GET` returned; when the binding has moved since,
the call is refused with `409 vanity_state_changed`.

## Link and social icons

The rules below are shared by the editing table and published cards.

## Automatic marks

Leave `icon=`, `iconhost=` and `iconimg=` unset to use automatic marks. A social
row draws an envelope for `mailto:` and a house for the card's own host (with or
without `www.`); other HTTP(S) links use the linked site's favicon. An Instagram
or Threads address does not automatically select a bundled SVG. Favicons come from
the favicon services, so a brand change does not require a new icon bundle,
though the validated-image cache can take up to seven days to show the new mark.
External favicons are fetched rather than saved as Card assets.

The shared resolver tries host candidates, including the site's `www` spelling.
For each candidate, `/_icon/<host>.ico` asks DuckDuckGo first. A network error or
non-success response makes it ask Google's faviconV2. A successful DuckDuckGo
response with an unsupported content type returns 404 without asking Google. On
404, the card tries its next candidate; when all candidates fail, a link cell
hides the mark and a published social button shows a generic link symbol. The
editing table follows the same candidate chain and hides its empty mark slot.

The Worker contacts fixed favicon-service addresses. Its existing response cache
can reuse a validated image for up to seven days; misses are not cached. “Fetched”
here distinguishes service-provided favicons from a maintained brand-icon bundle;
it does not mean an upstream request on every page view.

## Author overrides

A link cell takes its override in the parameter list:

```markdown
- [ ] %% card: link icon=instagram %% [Instagram](https://instagram.com/example)
- [ ] %% card: link iconhost=example.com %% [Short link](https://example.org/go)
```

A supported `icon=<name>` selects that built-in SVG, even when the link points to
another site. It takes precedence over `iconhost=<domain>`. An unknown icon name
falls through to `iconhost=`, or to the automatic mark if no host is specified.
`iconhost=` takes a domain without a scheme or path and uses that one host only.

For a social cell, put the override after the address on each line:

```markdown
- [ ] %% card: social w=6 %% [Instagram](https://instagram.com/example) icon=instagram
	[Website](https://example.org/) iconhost=example.com
```

Write one link per line. If a line contains two links, only the first is shown.
Both surfaces use [link-marks.mjs](link-marks.mjs) for the override rules.

## Colour and artwork

Fetched brand marks keep their own colours by default. Generic drawn symbols,
such as a house or envelope, use the theme colour.

Set `icons: mono` in the card's frontmatter to make fetched marks greyscale.
Hover restores their colour. Explicitly named `icon=` SVGs use `currentColor`,
follow the theme colour, and are left alone by mono mode.
`iconimg=` supplies an artwork thumbnail for a link cell and takes precedence
over its mark; these thumbnails also retain their colours in mono mode.

## Embed and slides

`embed` is pasted HTML, scripts included (reef#2725):

```markdown
- [ ] %% card: embed w=3 %% <div id="t"></div><script>t.textContent = new Date().toLocaleTimeString()</script>
```

The body becomes the `srcdoc` of an `<iframe sandbox="allow-scripts">` and nothing
else: the document has an opaque origin, so it cannot read the card's storage or
cookies, touch the card's DOM, navigate the page, open popups or submit forms. The
iframe fills a square cell of its own width and does not grow to fit its content.
The card's `--cp-*` colour variables are declared on the document's `:root`, and
its background is transparent over the tile. An embed whose HTML is over the
card's byte ceiling (25 MiB) is refused by name on save and never rendered.

The image carousel that used the name `embed` is now `slides` (`kind=slider` or
`kind=bubbles`, same params). An existing `embed` line **with** a `kind=` token is
read as `slides` and written back unchanged, so old cards render exactly as before
without editing their files. An `embed` line without `kind=` rendered nothing
before, and is HTML now.

## Language note

This repository has no localized Markdown grammar documents. This note is in
English; the editor's labels and hints use the existing nine-language flow in
`w/cell-i18n.mjs`. The one-link-per-social-line explanation is already present
in all nine languages. No editor strings or golden rows change here.

These rules follow reef#2026 and
reef#2015, implemented by
[tile#125](https://github.com/CVERInc/tile/pull/125).
