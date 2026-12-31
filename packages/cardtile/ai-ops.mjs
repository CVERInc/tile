// REEF with Card — the shared ai_ops definition.
//
// `reef/docs/SPEC-ai-door-capability-parity.md` is 🔒 LOCKED, and §4.3 is the rule this file exists
// to obey: 「任何新能力**先進共享 ai_ops 定義**,兩軌由此繼承;**禁止只長在一軌**」. So the Card's
// capability surface is written HERE, once, and every door consumes it:
//
//   · cardtile-w   (the human editor) — builds its forms from CELL_TYPES
//   · MCP          (the ownership track) — the tool contract in OPS
//   · GAIDO        (the convenience track) — owes this and does not have it yet; see DEBT below
//
// 🔴 HONEST SCOPE, so nobody reads more into the drift test than it proves. Today this definition
// has ONE consumer. `ai-ops.test.mjs` therefore asserts that the definition tracks THE RENDERER —
// it cannot yet assert that two doors agree, because the second door does not exist. That is a
// weaker claim than parity and it is labelled as one. When GAIDO grows a Card capability, the same
// test gains its second half.
//
// 🔴 EVERY param the renderer reads is listed, with a DISPOSITION. That is the invariant: the union
// of what is declared here must equal what card-render.mjs actually reads, in both directions. A
// param the renderer honours and this file has never heard of is a silent capability — the author
// can write it, one door can edit it, and another door will drop it on save.

/**
 * The drawn marks a link's `icon=` (and a social line's) may name: the keys of serve/card-assets.mjs
 * ICONS, sorted. Written out here rather than imported, because this file has NO imports and must
 * keep none: reef-mcp vendors it alone, verbatim, as pure data, and an import would not resolve
 * there. icon-names.test.mjs holds this list equal to ICONS, and loads this file copied alone.
 */
export const ICON_NAMES = Object.freeze(['conventions', 'instagram', 'patreon', 'shop', 'threads', 'x']);

/** how a param reaches an author */
export const DISPOSITION = {
  /** has a control in the editor's form, and a named field in the tool contract */
  FORM: 'form',
  /** real and honoured, but edited through the raw param string only — see each one's reason */
  RAW: 'raw',
  /** the renderer no longer honours it. Never written; never offered. Left in files that have it. */
  RETIRED: 'retired',
};

export const CONTROL = { TEXT: 'text', AREA: 'area', URL: 'url', SWITCH: 'switch', ASSET: 'asset', SELECT: 'select' };

/**
 * 🔴 WHERE A FORM ROW GETS ITS VALUE. `params` above declares the CAPABILITY surface (what the
 * renderer honours — that is what ai-ops.test.mjs guards, in both directions). `form` below declares
 * the HUMAN surface: which rows a person sees, in what order, and where each row's value lives.
 * They are not the same list and must not be conflated — the review's headline finding was a form
 * that asked a stranger to type `[顯示文字](網址)` because "the body" was a form field.
 *
 *   PARAM    the row IS a declared param; label/control/hint come from `params[name]`
 *   BODY     the row is the cell's body, verbatim
 *   DERIVED  the row is one PART of something the editor composes (a link's text and its address
 *            are two fields and one body; a profile's name is not on the cell at all — it is the
 *            file's frontmatter `title:`). w/editor.mjs owns the codec; this file owns the shape.
 */
export const SOURCE = { PARAM: 'param', BODY: 'body', DERIVED: 'derived' };

const WIDTH = {
  disposition: DISPOSITION.FORM, label: 'width.label', control: CONTROL.SELECT,
  options: ['1', '2', '3', '4', '5', '6'], hint: 'width.hint',
  // the two widths worth naming in words. Everything else is just its number — see w/cell-i18n.mjs.
  optionLabels: { 6: 'width.6', 3: 'width.3' },
};

// `back=#id` opens one of the card's `## back:` lanes as this tile's other side (reef#2725). RAW: the
// editor sets it by picking a back, not by typing an id, and that picker is a separate change.
// Honoured by the four types card-render gives a door or a back anchor (DOOR_TYPES + link/feature), and by
// the four that name their back on the cell for the stack and list views (NAMED_BACK_TYPES, tile#351).
const BACK = { disposition: DISPOSITION.RAW, label: 'back.label', hint: 'back.hint' };

/**
 * Params every cell has, whatever its type. Read by `packGrid` (w) and `renderGrid` (bleed) rather
 * than by any one `case`, which is why a per-type scan alone would miss them.
 */
export const UNIVERSAL = {
  w: WIDTH,
  bleed: {
    // 🩸 RAW params have no form field, but they are not unseen: reef-mcp's describe_card_grammar
    // hands every param's label/hint to an agent in English. These were Chinese literals (reef#1081).
    disposition: DISPOSITION.RAW, label: 'bleed.label', hint: 'bleed.hint',
  },
  // 🔴 There is ONE layout model: height comes from content and the renderer sets `grid-row:auto`.
  // `setSpan` wrote an `h` token as late as 2026-07-29, which made drag-to-resize the one path that
  // could put a dead parameter back into a creator's file — where it serialises cleanly, reads as
  // "just a span" in review, and does nothing. An editor is exactly where this comes back to life.
  // Declared RETIRED rather than deleted so the drift test can assert it is never offered.
  h: { disposition: DISPOSITION.RETIRED, label: 'h', hint: '已退役。renderer 不再理它。' },
};

/**
 * 🔴 ONE STORED WORD, TWO CELLS. Before `slides` had a name, the carousel was spelled `embed`, and
 * cards saved then still say `- [ ] %% card: embed kind=slider images=… %%`. card-core.js reads such
 * a line as `slides` (`legacySlides`: the word `embed` plus a `kind=` token) and writes it back as
 * `embed` for as long as the `kind=` token is there. The editor opens it as a slideshow, so no person
 * needs telling; an agent reads the stored markdown, sees `embed`, and — told only that `embed` is
 * pasted HTML — rewrites the line with embed's fields and the slideshow is gone.
 *
 * `spelling` is that rule in words, for the agent door (reef-mcp's describe_card_grammar). It is
 * English and deliberately not a key in w/cell-i18n.mjs: no form shows it, like OPS's contract text.
 * ai-ops.test.mjs checks the params it names against what the renderer reads (`origin-narrow` is read
 * by bracket and is not in `slides.params`); embed-html.test.mjs checks its claims against the
 * parser and the renderer.
 */
const LEGACY_SLIDES = {
  fromEmbed:
    'A line spelled `embed` that carries a `kind=` token is not an HTML embed: it is the legacy spelling of `slides`, and saving it keeps the word `embed`. ' +
    'It draws a slideshow only when `kind` is `slider` or `bubbles`; with an empty value (`kind=""`), no value (`kind=`) or any other value it draws nothing. ' +
    'Instead of an HTML body it carries the slides params: kind, images, origin, narrow, origin-narrow, bg, w, bleed (`origin-narrow` is the older name of `narrow`; when both are present, a nonempty `narrow` wins, and an empty `narrow=""` falls back to `origin-narrow`). ' +
    'The same params under the word `slides` draw the same thing, except that `slides` draws a slider when `kind` has no value (`kind=` or no `kind` at all), so rewriting a legacy line whose `kind=` has no value as `slides` makes its images visible. ' +
    'Removing `kind=` from a line spelled `embed` makes it an HTML embed, and the slideshow is gone.',
  fromSlides:
    'Cards saved before this cell had its own name use a legacy spelling for it: `embed` with a `kind=` token, e.g. `- [ ] %% card: embed kind=slider images=… %%`. ' +
    'That line is this cell, not an HTML embed, and saving it keeps the word `embed`. ' +
    'It carries the same params: kind, images, origin, narrow, origin-narrow, bg, w, bleed (`origin-narrow` is the older name of `narrow`, read under either spelling; when both are present, a nonempty `narrow` wins, and an empty `narrow=""` falls back to `origin-narrow`). ' +
    'A legacy line draws a slideshow only when `kind` is `slider` or `bubbles`; with an empty value (`kind=""`), no value (`kind=`) or any other value it draws nothing. ' +
    'This cell draws a slider when `kind` has no value (`kind=` or no `kind` at all), so rewriting a legacy line whose `kind=` has no value as `slides` makes its images visible; otherwise the same params under either word draw the same thing. ' +
    'Removing `kind=` from a line spelled `embed` makes it an HTML embed, and the slideshow is gone.',
};

/**
 * type → what it is, what its body means, and every param it honours.
 *
 * `body` is the one field that is not a param, and what it MEANS differs per type — a tagline, an
 * eyebrow, a link's `[label](url)`, prose. So each type says what its body is rather than every form
 * showing a box called "body".
 */
export const CELL_TYPES = {
  profile: {
    title: 'type.profile.title',
    hint: 'type.profile.hint',
    body: { label: 'type.profile.body.label', control: CONTROL.AREA, hint: '', rows: 2 },
    params: {
      avatar: { disposition: DISPOSITION.FORM, label: 'type.profile.avatar.label', control: CONTROL.ASSET, hint: 'type.profile.avatar.hint' },
      chips: { disposition: DISPOSITION.FORM, label: 'type.profile.chips.label', control: CONTROL.TEXT, hint: 'type.profile.chips.hint' },
      back: BACK,
    },
    // 🔴 `name` is DERIVED and it is the reason this whole mechanism exists. The name a visitor sees
    // is the FILE's frontmatter `title:`, not anything on this cell — so "改名字" had no field at
    // all, and the old hint told a stranger to go and edit frontmatter they could not see.
    form: [
      { source: SOURCE.DERIVED, name: 'name', label: 'type.profile.name.label', control: CONTROL.TEXT, hint: '', required: true },
      { source: SOURCE.PARAM, name: 'avatar' },
      { source: SOURCE.BODY },
      { source: SOURCE.PARAM, name: 'chips' },
    ],
  },

  link: {
    title: 'type.link.title',
    hint: 'type.link.hint',
    body: { label: 'type.link.text.label', control: CONTROL.TEXT, hint: '' },
    params: {
      sub: { disposition: DISPOSITION.FORM, label: 'type.link.sub.label', control: CONTROL.TEXT, hint: '' },
      // `names` and `note` are for the agent door only, like `spelling`: English, not keys, shown in
      // no form. The human `hint` stays the editor's sentence. An agent cannot see the editor, and
      // without the list it had no way to know which words draw a mark (reef#3448).
      icon: {
        disposition: DISPOSITION.FORM, label: 'type.link.icon.label', control: CONTROL.TEXT, hint: 'type.link.icon.hint',
        names: ICON_NAMES,
        note: 'A built-in mark: one of `names`. An unknown name draws the site\'s own icon instead, and saving reports it as `unknown_icon`. A `social` line takes the same `icon=<name>` after its address.',
      },
      iconhost: { disposition: DISPOSITION.FORM, label: 'type.link.iconhost.label', control: CONTROL.URL, hint: '' },
      iconimg: { disposition: DISPOSITION.FORM, label: 'type.link.iconimg.label', control: CONTROL.ASSET, hint: 'type.link.iconimg.hint' },
      w: WIDTH,
      back: BACK,
    },
    // text + address are TWO fields and ONE body (`[text](url)`). The editor composes them; nobody
    // is ever shown, or asked to type, the square brackets.
    form: [
      { source: SOURCE.DERIVED, name: 'text', label: 'type.link.text.label', control: CONTROL.TEXT, hint: '' },
      { source: SOURCE.DERIVED, name: 'target', label: 'type.link.target.label', control: CONTROL.SELECT, hint: '', drawers: true },
      {
        source: SOURCE.DERIVED, name: 'url', label: 'type.link.url.label', control: CONTROL.URL, required: true,
        hint: 'type.link.url.hint', showWhen: { target: '' },
      },
      { source: SOURCE.PARAM, name: 'sub' },
      { source: SOURCE.PARAM, name: 'w' },
      { group: 'type.link.advanced', rows: [
        { source: SOURCE.PARAM, name: 'icon' },
        { source: SOURCE.PARAM, name: 'iconhost' },
        { source: SOURCE.PARAM, name: 'iconimg' },
      ] },
    ],
  },

  feature: {
    title: 'type.feature.title',
    hint: 'type.feature.hint',
    body: { label: 'type.feature.body.label', control: CONTROL.TEXT, hint: '' },
    params: {
      img: { disposition: DISPOSITION.FORM, label: 'type.feature.img.label', control: CONTROL.ASSET, hint: '' },
      href: { disposition: DISPOSITION.FORM, label: 'type.feature.href.label', control: CONTROL.URL, hint: '' },
      alt: { disposition: DISPOSITION.FORM, label: 'type.feature.alt.label', control: CONTROL.TEXT, hint: 'type.feature.alt.hint' },
      label: { disposition: DISPOSITION.FORM, label: 'type.feature.label.label', control: CONTROL.SWITCH, hint: '' },
      title: { disposition: DISPOSITION.FORM, label: 'type.feature.title.label', control: CONTROL.TEXT, hint: '' },
      cta: { disposition: DISPOSITION.FORM, label: 'type.feature.cta.label', control: CONTROL.TEXT, hint: 'type.feature.cta.hint' },
      w: WIDTH,
      back: BACK,
    },
    form: [
      { source: SOURCE.PARAM, name: 'img' },
      { source: SOURCE.PARAM, name: 'alt' },
      { source: SOURCE.PARAM, name: 'label' },
      { source: SOURCE.DERIVED, name: 'target', label: 'type.feature.target.label', control: CONTROL.SELECT, hint: '', drawers: true, optional: true },
      { source: SOURCE.PARAM, name: 'href', showWhen: { target: '' } },
      { source: SOURCE.PARAM, name: 'w' },
      { group: 'type.feature.advanced', rows: [
        { source: SOURCE.PARAM, name: 'title' },
        { source: SOURCE.BODY },
        { source: SOURCE.PARAM, name: 'cta' },
      ] },
    ],
  },

  text: {
    title: 'type.text.title',
    hint: 'type.text.hint',
    body: { label: 'type.text.body.label', control: CONTROL.AREA, hint: 'type.text.body.hint', rows: 6 },
    params: { back: BACK },
    form: [{ source: SOURCE.BODY }],
  },

  video: {
    title: 'type.video.title',
    hint: 'type.video.hint',
    body: { label: 'type.video.body.label', control: CONTROL.TEXT, hint: 'type.video.body.hint' },
    params: {
      yt: { disposition: DISPOSITION.FORM, label: 'type.video.yt.label', control: CONTROL.TEXT, hint: 'type.video.yt.hint' },
      channel: { disposition: DISPOSITION.FORM, label: 'type.video.channel.label', control: CONTROL.TEXT, hint: 'type.video.channel.hint' },
      poster: { disposition: DISPOSITION.FORM, label: 'type.video.poster.label', control: CONTROL.ASSET, hint: 'type.video.poster.hint' },
      // 🔴 The renderer reads this as a FALLBACK behind the body: `b || p.title || hit.title`. Two
      // form fields that both mean "the label" and silently outrank each other is a worse editor
      // than one. Honoured, editable in the raw string, not offered twice.
      title: { disposition: DISPOSITION.RAW, label: 'type.video.title.label', hint: 'type.video.title.hint' },
      back: BACK,
      w: WIDTH,
    },
  },

  social: {
    title: 'type.social.title',
    hint: 'type.social.hint',
    body: { label: 'type.social.body.label', control: CONTROL.AREA, hint: 'type.social.body.hint' },
    params: { back: BACK },
  },

  slides: {
    title: 'type.slides.title',
    hint: 'type.slides.hint',
    body: null,
    params: {
      // 🔴 `slider` is the COMMON one and holds the common name. `bubbles` was what `slider` used to
      // mean for everybody — a bespoke pop built for one card (scale(0.001)→scale(1) about a tail
      // origin, 1:1, no controls), so every imported carousel inherited a character's mouth.
      kind: {
        disposition: DISPOSITION.FORM, label: 'type.slides.kind.label', control: CONTROL.SELECT,
        options: ['slider', 'bubbles'],
        // what a person reads: the style's name, never the stored word
        optionLabels: { slider: 'type.slides.kind.slider', bubbles: 'type.slides.kind.bubbles' },
        hint: 'type.slides.kind.hint',
      },
      images: { disposition: DISPOSITION.FORM, label: 'type.slides.images.label', control: CONTROL.TEXT, hint: 'type.slides.images.hint' },
      // Positioning knobs for the slider's focal point. Real, honoured, and the kind of thing an
      // author sets once with a picture in front of them — a form field for a CSS `object-position`
      // pair would be a worse UI than the string itself.
      origin: { disposition: DISPOSITION.RAW, label: 'type.slides.origin.label', hint: 'type.slides.origin.hint' },
      narrow: { disposition: DISPOSITION.RAW, label: 'type.slides.narrow.label', hint: 'type.slides.narrow.hint' },
      bg: { disposition: DISPOSITION.RAW, label: 'type.slides.bg.label', hint: 'type.slides.bg.hint' },
      back: BACK,
      w: WIDTH,
    },
    spelling: LEGACY_SLIDES.fromSlides,
    // 🩸 The type's NAME is what misleads: an agent asked for a presentation took `slides` at its
    // word. `hint` cannot say so: it is a key into w/cell-i18n.mjs and a person reads it in the
    // editor's palette. `note` is for the agent door only, like `spelling`: English, not a key, shown
    // in no form. A consumer's grammar answer is to give it beside the type's hint, the way it gives
    // `spelling`; one that picks a type's fields by name has to add `note` to the names it picks.
    note: 'An image carousel inside one tile; not a way to build a presentation. For a presentation give each point a `text` tile of its own: see COMPOSITION.presentation.',
  },

  // 🔴 HTML, scripts included (reef#2725). Rendered in `<iframe sandbox="allow-scripts" srcdoc>` —
  // an opaque origin that cannot reach the card's storage or navigate the page (card-render.mjs,
  // renderEmbedHtml). No params of its own: it is as wide as `w` and as tall as it is wide.
  embed: {
    title: 'type.embed.title',
    hint: 'type.embed.hint',
    body: { label: 'type.embed.body.label', control: CONTROL.AREA, hint: 'type.embed.body.hint', rows: 10 },
    params: { back: BACK, w: WIDTH },
    form: [{ source: SOURCE.BODY }, { source: SOURCE.PARAM, name: 'w' }],
    spelling: LEGACY_SLIDES.fromEmbed,
  },
};

/**
 * The palette's order.
 *
 * 🩸 Was most-used-first (`link` … `profile` sixth, `embed` last), which is true of LIVE cards and
 * false of a first visit: the first thing anybody wants to do is put their own name and face on it,
 * and that meant scrolling past five things they do not recognise to reach the one they came for.
 * `profile` leads now — and it only became worth reaching once its name field existed at all.
 */
export const PALETTE = ['profile', 'link', 'feature', 'text', 'video', 'social', 'slides', 'embed'];

/**
 * What a new cell starts as. Deliberately NOT empty: an empty cell renders to nothing (a link with
 * no url, a video with neither id), which drops the author onto a card where the thing they just
 * added is invisible. These render as visibly unfinished instead.
 */
export const BLANKS = {
  profile: { type: 'profile', rawParams: 'w=6', body: 'blank.profile' },
  // 🩸 was `[新的連結](https://example.com)`. Two things wrong with it, and the second is the worse
  // one: the words were Chinese in all nine locales, and `example.com` is a REAL address — so a
  // brand-new tile rendered as a FINISHED-looking button that went somewhere nobody meant. Words
  // and no address renders as the 「還沒填網址」 outline, which is what it honestly is.
  link: { type: 'link', rawParams: 'w=6', body: 'blank.link.text' },
  feature: { type: 'feature', rawParams: 'w=3', body: '' },
  text: { type: 'text', rawParams: '', body: 'blank.text' },
  video: { type: 'video', rawParams: 'w=6', body: '' },
  // 🔴 NOT a key, and deliberately not translated: this one is a brand name, identical in all nine,
  // and it has to stay a whole `[name](url)` line because that is the grammar a social row reads.
  social: { type: 'social', rawParams: 'w=6', body: '[Instagram](https://instagram.com/)' },
  slides: { type: 'slides', rawParams: 'kind=slider w=6', body: '' },
  // 🔴 NOT a key, and not translated — like `social`'s, it is code, and identical in all nine. It
  // shows the one thing worth knowing on first sight: the card's own colours reach inside.
  embed: { type: 'embed', rawParams: 'w=3', body: '<div style="display:grid;place-items:center;height:100vh;font:600 2rem system-ui;color:var(--cp-accent-bright)">&lt;/&gt;</div>' },
};

/**
 * A new tile of `type`, in `locale`'s own words.
 *
 * 🔴 `BLANKS` above holds KEYS, not sentences — the bodies used to be Chinese literals, so an
 * English visitor pressing "Add a tile → Text" watched 「寫點什麼。」 appear on their own card. This
 * is the one place that resolves them, and it takes the table as an argument rather than importing
 * w/cell-i18n.mjs: this file is the SHARED definition and must stay free of the editor's surfaces.
 */
export function blankCell(type, strings = {}) {
  const blank = BLANKS[type];
  if (!blank) return null;
  const body = Object.prototype.hasOwnProperty.call(strings, blank.body) ? strings[blank.body] : blank.body;
  return { ...blank, body };
}

/**
 * The OPERATIONS a door offers on a Card. Shaped after reef-MCP's `get_page` / `save_page` on
 * purpose — a second grammar for the same job is drift.
 *
 * `seat` uses COAM's vocabulary WITH its prefix (`reef/docs/SPEC-coam.md` §2, the product owner 2026-07-30):
 * CO / CA / CM are the CUSTOMER's Owner / Admin / Manager. fO — feelreef's own Owner — is NOT on
 * this list and that is deliberate: 「fO 不是客戶站的隱形超級帳號」.
 */
export const SEAT = { READ: 'CO|CA|CM', WRITE: 'CO|CA' };

export const OPS = {
  list_cards: { seat: SEAT.READ, params: [], returns: 'handle, title, live_url, bytes, assets, version' },
  get_cards: {
    seat: SEAT.READ,
    params: ['handle', 'assets: "summary" | "inline"'],
    // 🔴 summary is the DEFAULT and inline must be asked for by name. One real card is 1,159,422
    // bytes of which 3,277 is the card; handing an agent the whole file makes "read, change, write —
    // one transaction" cost 2.3MB per edited character. And the two are not one call with a flag:
    // a BACKUP taken over the summary exit is 99.7% missing, and what is missing is the pictures.
    returns: 'Main markdown without the assets lane, an asset manifest, languages and capabilities',
  },
  save_cards: {
    // 🔴 WRITE, not READ, and specifically not `save_page`'s grade — which is ungated in reef-MCP
    // today. A Site edit does not go live until someone publishes; a Card has no publish step, so
    // the save IS the deploy. Copying save_page's gate would let a CM — someone explicitly not
    // allowed to publish a Site — push straight onto a creator's own apex domain. The parity spec's
    // Tier-1 floor lists 「publish 人類閘」 as a universal hard gate.
    seat: SEAT.WRITE,
    params: ['handle', 'markdown (thin)', 'base_version', 'preview_id', 'remove_languages', 'prompt', 'dry_run', 'message'],
    returns: 'Structural diff, new version, orphaned assets and any languages_removed',
  },
  put_asset: { seat: SEAT.WRITE, params: ['handle', 'id', 'base64', 'mime'], returns: 'id, bytes' },
  delete_asset: { seat: SEAT.WRITE, params: ['handle', 'id', 'expected_version'], returns: 'refuses while still referenced; with expected_version (tile#209), also if the card moved since that read' },
  preview_cards: { seat: SEAT.READ, params: ['handle', 'markdown', 'target', 'source_version', 'dry_run'], returns: 'A preview URL or a dry run report. For a translation, set `target` to its language tag and `source_version` to the main version you read.' },
};

/**
 * The names three ops had before they took the product's noun (docs/VOCABULARY.md): former → current.
 *
 * OPS holds only the current names. A consumer that exposes these ops as tools keeps each former
 * name callable, as an alias of the op it maps to, for a short window, so a caller that still says
 * the old name is not broken by the rename itself. This map is the one list of what that window
 * covers, and it is deleted when the window closes: once it is gone, the former names are gone.
 * Nothing here is a second definition; an alias has no seat, params or returns of its own.
 */
export const OPS_FORMER_NAMES = Object.freeze({
  get_card: 'get_cards',
  save_card: 'save_cards',
  preview_card: 'preview_cards',
});

/**
 * 🔴 THE DEBT, written down rather than discovered.
 *
 * SPEC-ai-door-capability-parity §0: 「一個能力只長在一條軌上,是**對 canon 的違規**」. The moment MCP
 * can edit a cardtile Card, cardtile is an X on one track. GAIDO owes the same, from this file.
 *
 * ⚠️ That spec warns about this by name: 投資流向 MCP(JS) 側,新能力容易先落 MCP、GAIDO 落後。
 * 「別讓『暫時只能長一邊』變成『永久只長一邊』。」
 *
 * NB the canon's "Card" is the block-JSON one (`catalog.snapshot.json`: sizes 1x1…3x3, types
 * alliance / announcements / button / cover / divider). cardtile is a different artifact, and its
 * Heroku predecessor is a strangler target rather than a core to reuse — ruled by the product owner
 * 2026-07-30: 「MixFairy 是 Bot」.
 */
export const DEBT = {
  gaido_card: 'GAIDO has no cardtile-Card capability. Owed from this definition, not re-derived.',
};

// ── THE WHOLE CARD ───────────────────────────────────────────────────────────────────────────────
//
// Everything above is one CELL. What follows belongs to the whole card: its frontmatter keys, its
// backs, the geometry rules, and the host ↔ editor contract. Same style and the same rule: it is
// written down HERE, once, for every door, and ai-ops.test.mjs holds it equal to the code that reads
// it. Plain data, English, no imports — this file is vendored as-is by consumers that have no access
// to the rest of the package.

/**
 * Frontmatter: the `---` fence at the top of the file, one `key: value` per line.
 *
 * 🔴 A key at its default is written as NO LINE AT ALL — never `theme: auto`, never `views: stack list
 * wall`. The editor removes a line when its control goes back to the default (w3/card-settings.mjs
 * fmWrite), so a file that spells a default out is a file the editor will rewrite on its next save.
 */
export const FRONTMATTER = {
  fence: 'The file starts with `---`, then one `key: value` per line, then `---`. Values are one line each.',
  defaultIsNoLine: 'A key at its default is written as no line at all. Remove the line to go back to the default.',
  quoting: 'Values are written unquoted, except `back`, which is written in double quotes because a bare `#` starts a YAML comment.',
  unknown: 'Keys not listed in CARD_SETTINGS are kept in the file and do nothing.',
};

/**
 * tile#304 — which file of a Card in several languages decides a key (see LANGUAGE_FILES):
 *   LANGUAGE  each language file may carry its own (only `title` and `lang`)
 *   CARD      the main file decides it for the whole Card; a language file that carries it is refused
 *             on write, and the key is ignored on read
 */
export const SCOPE = { LANGUAGE: 'language', CARD: 'card' };

/**
 * Every frontmatter key real code reads, and what it accepts. `disposition` as for cell params:
 * FORM = the editor's Cards settings sheet writes it; RAW = honoured, written by hand only.
 * `scope` = which file decides it when the Card has several languages (SCOPE).
 * `setting` = the name w3/card-settings.mjs applySetting takes for it (absent: applySetting does not
 * write it). `values` = the exact words when the set is closed, else a description of the shape.
 * `default` = what happens when the line is absent.
 *
 * Readers (cited per key below):
 *   renderer   serve/card-worker.mjs renderFlat — `fm('<key>')` / cardName, then card-render.mjs
 *   deck       w3/deck-page.mjs DECK_KEYS → w3/deck.js (`views`, `view`, `back`)
 *   editor     w3/card-settings.mjs applySetting, w3/edit3.mjs (the default back)
 *   languages  languages.mjs (`locales`, and `title` / `lang` of a language file)
 * The claim (`card-page:` / `cardtile:`, claim.mjs) is not a setting and is not listed here; it is
 * SCOPE.CARD like every key below but `title` and `lang`.
 */
export const CARD_SETTINGS = {
  // serve/card-worker.mjs cardName → <title>, the footer's owner name, share tags; the profile cell's name
  title: {
    disposition: DISPOSITION.FORM, scope: SCOPE.LANGUAGE, setting: 'title',
    values: 'One line of text, unquoted (the renderer does not strip quotes from `title`).',
    default: "The card's handle.",
  },
  // card-worker fm('accent') → card-render cssColor
  accent: {
    disposition: DISPOSITION.FORM, scope: SCOPE.CARD, setting: 'accent',
    values: 'A CSS colour. The editor writes `#rrggbb` in lowercase; the renderer also accepts #rgb, #rgba, #rrggbbaa, rgb()/rgba()/hsl()/hsla() and CSS colour names. Anything else falls back to the default.',
    default: 'The platform accent, #0a8c8e.',
  },
  // card-worker fm('theme') → card-render: only `light` / `dark` pin it
  theme: {
    disposition: DISPOSITION.FORM, scope: SCOPE.CARD, setting: 'theme',
    values: ['light', 'dark'],
    default: "Follows the visitor's system setting.",
  },
  // card-worker fm('header') → card-render: `left` (case-insensitive) adds st-card-head-left
  header: {
    disposition: DISPOSITION.FORM, scope: SCOPE.CARD, setting: 'header',
    values: ['left'],
    default: 'The avatar is centred above the name.',
  },
  // card-worker fm('icons') → card-render: mono|grey|gray|monochrome greys fetched marks
  icons: {
    disposition: DISPOSITION.FORM, scope: SCOPE.CARD, setting: 'icons',
    values: ['mono'],
    default: 'Fetched brand marks keep their colours.',
    note: 'The renderer also reads `grey`, `gray` and `monochrome` as `mono`; the editor writes `mono`.',
  },
  // card-worker fm('backdrop') → card-render resolveAsset
  backdrop: {
    disposition: DISPOSITION.FORM, scope: SCOPE.CARD, setting: 'backdrop',
    values: 'A fixed image behind the whole card: `asset:<id>` (an id in the `## assets` lane) or an image URL.',
    default: 'No backdrop.',
  },
  // card-worker fm('backdrop-dim') → colour.mjs resolveBackdropDim
  'backdrop-dim': {
    disposition: DISPOSITION.FORM, scope: SCOPE.CARD, setting: 'backdrop-dim',
    values: 'A number from 0 to 100: how much of a scrim covers the backdrop. No `%`. The editor offers 0, 25, 45 and 65.',
    default: "Derived from the accent. A value that is not a number also means the default, not 0. Only matters with `backdrop`.",
  },
  // w3/deck.js FM.views; w3/card-settings.mjs VIEW_IDS / readViews
  views: {
    disposition: DISPOSITION.FORM, scope: SCOPE.CARD, setting: 'views',
    values: ['stack', 'list', 'wall'],
    shape: 'The views a visitor may switch between, separated by spaces, written in the order stack list wall. One view hides the switcher.',
    default: 'All three.',
  },
  // w3/deck.js FM.view; written by applySetting('views', { on, open })
  view: {
    disposition: DISPOSITION.FORM, scope: SCOPE.CARD,
    values: ['stack', 'list', 'wall'],
    shape: 'The view the card opens on. Must be one of `views`. Written by the `views` setting, not on its own.',
    default: 'The first view in `views`. A visitor who switched views gets their own last pick, when it is still offered.',
  },
  // w3/deck.js FM.back; w3/edit3.mjs defId / addDefault
  back: {
    disposition: DISPOSITION.FORM, scope: SCOPE.CARD,
    values: 'A double-quoted pointer to a back lane: `back: "#about"` names `## back: about`. Same pointer as a tile\'s `back=#about`. See BACKS.',
    default: "The printed business card: the card's name, a QR code and its address.",
  },
  // card-worker fm('arrows') → card-render arrowOf: only `on`
  arrows: {
    disposition: DISPOSITION.RAW, scope: SCOPE.CARD,
    values: ['on'],
    default: 'No arrow on link rows and calls to action.',
  },
  // card-worker fm('since') → the footer's `© <since>–<this year>`
  since: {
    disposition: DISPOSITION.RAW, scope: SCOPE.CARD,
    values: 'A year, shown as the start of the footer copyright range.',
    default: 'The footer shows this year only.',
  },
  // card-worker fm('radius') → card-render: only `square`
  radius: {
    disposition: DISPOSITION.RAW, scope: SCOPE.CARD,
    values: ['square'],
    default: 'Rounded tiles.',
  },
  // card-worker fm('lang') → card-render <html lang>, and the deck's own words (w3/deck-i18n.mjs)
  lang: {
    disposition: DISPOSITION.RAW, scope: SCOPE.LANGUAGE,
    values: 'A BCP 47 language tag, e.g. `zh-TW`. Anything that does not look like one is `en`.',
    default: 'en',
  },
  // card-worker fm('generator') → card-render generatorTag
  generator: {
    disposition: DISPOSITION.RAW, scope: SCOPE.CARD,
    values: '`off` (also false/no/none) removes the generator meta tag; any other value replaces its text.',
    default: '`<meta name="generator" content="feelreef">`.',
  },
  // card-worker fm('powered-by') === 'on' → card-render footer
  'powered-by': {
    disposition: DISPOSITION.RAW, scope: SCOPE.CARD,
    values: ['on'],
    default: 'No credit link in the footer.',
    note: 'Ignored whenever the platform states whether the card is in the card pool; that switch then decides the footer link.',
  },
  // languages.mjs readLocales / languagesOf (tile#304) → card-worker's language choice and the language-file API
  locales: {
    disposition: DISPOSITION.RAW, scope: SCOPE.CARD,
    values: 'List at most 12 BCP 47 tags, for example `[en-US, ja-JP]`. Set `lang` to the main language. It may also appear in the list. Each other listed tag may have a language file (see LANGUAGE_FILES).',
    default: 'One language: the main file only.',
  },
};

/**
 * tile#304 — a Card in several languages: one file per language, never several languages in one file,
 * and never a language in the address. Plain data for every door, like the rest of this file;
 * languages.mjs is the code, and ai-ops-card.test.mjs holds the two equal.
 */
export const LANGUAGE_FILES = {
  model: 'Each tag in `locales:` other than the main language may have a separate file. Write the title and tiles for that language and keep them in sync with the main file.',
  keys: 'A language file\'s frontmatter may carry only `title` and `lang` (SCOPE.LANGUAGE). Every other key, the claim and `locales` included, is the main file\'s (SCOPE.CARD): refused on write (`cards_language_key_refused`), ignored on read.',
  lang: 'A language file\'s `lang` must be the tag it is stored under (`cards_language_lang_mismatch`); without it, the tag is its `lang`.',
  assets: 'All files share the main assets lane. Saves discard any assets lane in a language file. '
    + 'Any `asset:<id>` in the main file or any stored language file blocks `delete_asset` and counts as `referenced` in manifests, even in prose. With live language files the cardtile worker includes `used_by` in its refusal. Clients may omit it. '
    + 'The orphan list checks the main file for text references. For language files, a dry run checks text references and a committed main save checks picture fields. '
    + 'A main or language save clears an image when it removes the last stored use in a picture field across all files, including the backdrop. You cannot restore a cleared image. Upload it again to bring it back. '
    + 'The cardtile worker skips cleanup if any file it needs to check exceeds 6 MiB, including images in the main file, or if it cannot complete the scan.',
  removal: 'Run a main save with `dry_run: true` without `remove_languages` to review `languages_removed`. Save dry runs report the checked snapshot in `versions.main` and `versions.languages`. Use the matching version as the base for each file. If you supply a mismatched list, the preview returns HTTP 409 with `valid: false`, `missing` and `extra`. Back up the main file and each live language file first. Removal is permanent. Only with explicit approval, send `remove_languages` naming exactly the live tags that leave `locales:` or become the main language.',
  served: 'A valid `?lang=<tag>` takes precedence over Accept-Language. The main language and listed languages with files are candidates. A related language can match when the exact tag has no file. With no match, visitors get the main file. A translation supplies its title and tiles and uses the main settings and assets. Only available languages get alternates.',
  limits: 'At most 12 tags in `locales:`; each file obeys the per-file byte ceiling, and a language file holds at most 5000 tiles.',
  routes: {
    read: 'GET /_api/cards/<handle>/lang/<tag> → { handle, lang, version, markdown (thin), assets (main manifest, `referenced` counts text references across files), total_bytes }',
    read_full: 'GET /_api/cards/<handle>/lang/<tag>/full → the file with the main file\'s assets lane',
    save: 'PUT /_api/cards/<handle>/lang/<tag> with `markdown` and optional `dry_run`. For a new file, first check that the main GET reports `capabilities.language_create: true`. Then send `create: true`. Older builds may ignore it and overwrite an existing file. For an edit, read the language file, merge changes and send its version as `base_version`.',
    delete: 'DELETE /_api/cards/<handle>/lang/<tag> (If-Version: <this file\'s version>, optional)',
    preview: 'POST /_api/preview with `target` set to `main` or a listed language tag. Send the main version as `source_version` for a translation. On `cards_preview_stale_source`, read the main file again and rebuild the draft. GET /_api/preview/<id> returns `target` and `source_version`. A legacy draft with a null target can open only as a main draft. Only pass a main draft to the editor and include `preview_id` when saving it. On `cards_preview_language_file`, keep the draft and use the language route for edits.',
    main: 'Main routes reject `?lang=` (`cards_language_use_path`). GET returns `locales` when listed and maps each listed non-main tag in `languages` to a version or null. After a rollback, GET can hide stored files until you list their tags again as non-main languages. Approval removes files by tag, including files edited after review. Check `capabilities.remove_languages` for exact removal support before editing the list. Require `capabilities.preview_target` to be true for target and source version checks at preview creation and handoff. Require `capabilities.language_create` to be true for create-only language saves. A missing map means the files are unknown.',
  },
  refusals: {
    cards_language_tag_invalid: 'The tag is not a language tag.',
    cards_language_not_listed: 'The main file does not list the tag in `locales:`.',
    cards_language_is_main: 'This tag is the main language. Read the main file. For edits, merge changes into that file and use its version.',
    cards_language_exists: 'The language file already exists. Read it and merge your changes before saving with its version.',
    cards_language_base_required: 'Send the version of the language file you edited as `base_version`.',
    cards_language_removal_invalid: 'Use an array of language tags for `remove_languages`.',
    cards_language_removal_mismatch: 'The requested set differs from `would_remove`. Review the omitted tags in `missing` and the unneeded tags in `extra` before changing the request.',
    cards_language_key_refused: 'The language file carries a key that is the main file\'s (`key` names it).',
    cards_language_lang_mismatch: 'The language file\'s `lang` is not the tag.',
    cards_language_too_large: 'The language file holds more than 5000 tiles; only a main file may.',
    cards_language_no_card: 'There is no main file.',
    cards_language_missing: 'The tag is listed, and has no file.',
    cards_language_use_path: '`?lang=` was sent to a main-file route.',
    cards_locales_invalid: 'A main save lists something in `locales:` that is not a language tag.',
    cards_locales_too_many: 'A main save lists more than 12 tags in `locales:`.',
    cards_locales_no_lang: 'A main save lists languages in `locales:` and has no `lang` that is a language tag: say which language the main file is in.',
  },
};

/**
 * Backs: what a tile shows when it turns over. One level deep: a back cannot open another back.
 * Verified against card-core.js (RE_DRAWER_LANE / splitDrawer), card-render.mjs (backTarget,
 * DOOR_TYPES), w3/deck.js (DEFB / defBack) and w3/edit3.mjs (defId / addDefault).
 */
export const BACKS = {
  lane: '`## back: <id>` starts a back lane; `## back: <id> | <Title>` gives it a title. The id is lower-cased and spaces become hyphens. The lane holds the cells of that back (the editor writes one). The older spelling `## drawer: <id>` is still read and kept as written.',
  tile: 'A tile points at a back with the param `back=#<id>`. It counts only when a lane with that id exists, and never inside a back.',
  tileTypes: 'Honoured on `profile` and `text` (a layer over the whole tile opens the back) and on `link` and `feature` (their own link opens it). `video`, `slides`, `social` and `embed` turn over to it in the stack and list views; on the wall they do not open it.',
  cardDefault: 'The frontmatter line `back: "#<id>"` names the default back: every tile without a back of its own, and that is not a link or a video, turns over to a copy of it. Write it in double quotes: a bare `#` starts a YAML comment.',
  none: "With no default back, such tiles turn over to the printed business card (the card's name, a QR code, its address). In the stack and list views a link without a back turns over to its address, and a video to its YouTube page.",
  inLinks: 'A `link` whose address is `#<id>` (`[About](#about)`) or a `feature` with `href=#<id>` opens that back too. Inside a back, such a cell is dropped.',
  example:
    '---\ntitle: Aster\nback: "#about"\n---\n\n## grid\n\n' +
    '- [ ] %% card: profile w=6 back=#about %% Illustrator.\n' +
    '- [ ] %% card: link w=3 %% [Shop](https://example.org/shop)\n\n\n' +
    '## back: about | About me\n\n' +
    '- [ ] %% card: text %% I draw things.\n',
};

/**
 * The geometry rules agents get wrong. Verified against card-core.js (DEFAULT_COLS, clampSpan,
 * packGrid, setSpan) and card-render.mjs (renderGrid; `.st-cells` / `[data-w]` CSS).
 */
export const GEOMETRY = {
  columns: 'A card is six columns. There is no `cols:` key; it is ignored.',
  width: '`w=1`…`w=6` is the only size. Values are clamped to 1–6; a cell with no `w` is one column wide. On a wall narrower than its full 648 px (a phone), a `feature` with a `title`, `cta` or body, and a `slides`, written one column wide are drawn two wide: one column has no room for their picture.',
  height: 'There is no height param. Height comes from content: a row is at least one column-width square and grows to fit. `h=` is retired: it is ignored, never offered, and the editor never writes it.',
  fullWidth: '`text` cells and any cell with `bleed` always span all six columns and break the grid into separate runs; their `w` does nothing.',
  pictures: 'On the wall a bare picture (a `feature` with no `title`, `cta` or body) at `w=6` keeps its own aspect ratio; narrower, it is cropped to a square. `label=on` at `w=6` crops it to 2:1; with a `title`, `cta` or body it is not cropped. In the stack and list it is always shown whole. An `embed` is as tall as it is wide on the wall; in the stack and list it fills the front.',
  order: 'Cells pack in file order, but a later narrow cell may fill a gap left earlier in the row.',
  views: 'Width only matters on the wall view. Stack and list show every tile as a card of its own, full width, so in the editor width is set on the wall only.',
};

/**
 * How to compose: what one tile is for, how much fits on it, what the wall does with it, and when
 * Cards is the wrong tool.
 *
 * 🩸 Why it exists: an agent asked for "a presentation" reached for the tile type NAMED `slides`
 * (an image carousel) and filled tiles with pictures. Every param was documented and nothing said
 * what a tile is for. This is that missing half, for the agent door; English, like OPS's text.
 *
 * 🔴 Every sentence says which view it speaks of, because the three views draw one tile three ways:
 * alone on a portrait front (stack, list) or in a six-column grid (wall).
 *
 * 🔴 Every number here was MEASURED IN A BROWSER by w3/deck-composition.smoke.mjs, which writes
 * w3/deck-composition.measured.json; ai-ops-composition.test.mjs holds this text to that receipt and
 * the receipt to the stylesheet. Lines, rows and a picture's share follow from px the stylesheet
 * fixes. Characters per line depend on the reader's fonts: those say "about".
 *
 * The words: docs/VOCABULARY.md. The unit is a tile and its visible side is its front; the singular
 * noun for one of Cards is retired, so it is not used here.
 */
export const COMPOSITION = {
  unit: 'Cards is one public address: tiles in file order. In the `stack` and `list` views each tile has a portrait 3:4.2 front to itself; the `wall` shows all tiles on one six-column page. No front is landscape.',
  oneIdea: 'One tile, one idea, one type. A `feature` is one picture, optionally with a `title` and a `cta` button; `text` may hold links.',
  text: 'Default to `text` tiles: one `### ` heading line (`#`, `##` are drawn small), then the body. In the stack on a phone a tile shows 15 body lines (12 under a two-line heading) of about 34 Latin or 16 CJK characters; more scrolls. Aim for a heading within 40 Latin or 18 CJK characters, a body within 200 or 90. No pictures or tables.',
  pictures: 'A picture only when it is the point: one `feature` tile, uploaded with put_asset, written `img=asset:<id>`, not a remote URL. Stack and list show it whole: 16:9 covers about 35% of the tile, 3:4 about 83%, so prefer portrait. The wall crops a picture-only `feature` square unless `w=6`. No words inside pictures.',
  links: 'A `link` tile is one address; `social` lists links: labelled rows in stack and list (7 fit on a phone, more scroll), icons only on the wall.',
  wall: '`w=1`…`w=6` is width in wall columns; no `w` is one column (about 45 px on a phone), so write `w=6` on `profile`, `link`, `feature` and `social` tiles. `text` is always full width and frameless there: a run of them reads as one page.',
  cover: 'The first tile is the cover, on top when the address opens: `profile` (the `title`, one line, optional logo) or `text`.',
  presentation: 'A presentation is `text` tiles in speaking order: the cover, one per point, the next step last. Leave `view` out so it opens on the stack; `views: stack list` removes the wall. Not `slides`: an image carousel inside one tile, not a way to build a presentation.',
  notFor: 'Not for long documents, tables, code or wide charts: say so and offer another format.',
  ask: 'First ask the owner what it is for, who reads it and about how many tiles. Then call preview_cards and look before saving.',
  example:
    '---\ntitle: Why the launch moved\n---\n\n## grid\n\n' +
    '- [ ] %% card: profile w=6 %% Product review, March.\n' +
    '- [ ] %% card: text %%\n\t### The date moved two weeks\n\tTesting found a fault in checkout. Fixing it first removes the largest risk.\n' +
    '- [ ] %% card: text %%\n\t### What we need from you\n\tApprove the new date by Friday.\n' +
    '- [ ] %% card: link w=6 %% [Read the full plan](https://example.org/plan)\n',
};

/**
 * The host ↔ editor contract: a page embeds `/edit?host=<its own origin>` in an iframe and talks to
 * it with postMessage. Exactly what w3/host-bridge.mjs (and its route in serve/card-worker.mjs) does.
 * Every message carries `v` (EDITOR_PROTOCOL.v) and a `type`; messages without both are ignored.
 */
export const EDITOR_PROTOCOL = {
  v: 1,
  path: '/edit?host=<parent origin>',
  origins: {
    allowed: 'https://feelreef.com. Outside production also the one origin the deployment names, or http://localhost on any port. An exact origin: no path, query, hash or credentials. Anything else is a 400.',
    rules: 'The editor sends only to that origin (never `*`) and ignores every message from any other origin. The page may be framed only by that origin (CSP frame-ancestors).',
  },
  credentials: 'The editor holds no credential. The parent stores the card; the editor only hands it markdown.',
  /** editor → parent */
  toParent: {
    'card:ready': { fields: [], when: 'On start, repeated every 500 ms until the first card:load, for at most 60 s.' },
    'card:load-failed': { fields: ['message'], when: 'card:load had no `md` string, or `md` does not read as a card (no cells).' },
    'card:change': { fields: ['md', 'dirty'], when: 'After every edit, debounced 150 ms. `dirty` = differs from what the parent last loaded or confirmed saved.' },
    'card:save': { fields: ['md'], when: 'The person pressed Save (or Cmd/Ctrl+S). Answer with card:saved or card:save-failed.' },
    'card:draft': { fields: ['md', 'dirty'], when: 'The answer to card:get-draft. `md` is null and `dirty` false before card:load.' },
    'card:propose-failed': { fields: ['message', 'reason?'], when: "card:propose before card:load, or its `md` does not read as a card. `reason: 'unsaved'`: the editor holds unsaved changes of the person's own; the proposal was not applied and they stay as they were." },
  },
  /** parent → editor */
  toEditor: {
    'card:load': { fields: ['md', 'handle', 'cardUrl', 'locale?', 'version?'], when: 'Loads a card. Answer any card:ready; a second load reloads.' },
    'card:saved': { fields: ['version'], when: 'The card:save was stored. Ignored unless a save is out.' },
    'card:save-failed': { fields: ['message'], when: 'The card:save was refused; `message` is shown to the person as written. Ignored unless a save is out.' },
    'card:get-draft': { fields: [], when: 'Asks for the current draft; answered with card:draft.' },
    'card:propose': { fields: ['md'], when: 'Puts `md` in the editor as an unsaved draft. It is never saved by itself: the person presses Save. Announced as card:change. Not kept in the browser until the person changes it; refused over unsaved changes of their own.' },
  },
  md: 'Every `md` is the whole card file, `## assets` lane included. A parent that saves through save_cards (which keeps only the stored assets lane) uploads new assets with put_asset first; host-bridge.mjs exports splitCard() for that split.',
};
