// sitetile — the tile family's "whole website" content model (platform-free, no Obsidian, no DOM).
//
// The family's render-side counterpart to the editors: Card = one page (WYSIWYG), Blog = flowing
// posts, pagetile = paged books — and sitetile = a SITE PAGE: a sequence of typed SECTIONS
// (hero / grid / cta / prose / embed) authored in plain Markdown, rendered to a clean static site.
// This is the "REEF with Site" renderer's model. The Astro component wrapping is a downstream
// feelreef seam (see renderSiteToHtml TODO) — this file owns only the pure model + a zero-dep
// reference HTML renderer.
//
// Same family trick as packages/pagetile/book-core.js + tugtile board-core: ONE pure model, parsed and
// serialized here, exact round-trip (the family's "your data stays Markdown, not a database" rule),
// unit-testable in plain Node. Structure is encoded with NATIVE Markdown (headings) — the family
// never invents block syntax when CommonMark expresses it. The ONE thing Markdown can't express —
// a section's LAYOUT TYPE — rides in an Obsidian-style `%% … %%` comment (the family's sentinel of
// choice; never `:::` containers, never `<!-- -->`), namespaced `sitetile:`.
//
// ── Storage format (the on-disk truth) ───────────────────────────────────────────────────────
//   ---
//   sitetile-page: home          ← claim flag (frontmatter), like pagetile-book / tugtile-plugin
//   title: 山田珈琲
//   ---
//
//   ## 每一杯，都從產地說起        ← `## ` heading = ONE section; heading text = the section title
//   %% sitetile: hero bg=cover.jpg cta="預約"→/booking %%   ← type line: hugs the `##`, default = prose
//   自家烘焙咖啡店的日常筆記。      ← section body = raw Markdown (inline via cssmd at render)
//
//   ## 我們的豆子
//   %% sitetile: grid cols=3 %%
//   ### 單品                      ← inside a grid, `### ` heading = ONE cell (same idea, one essence down)
//   產地直送、小批烘焙⋯
//   ### 配方
//   每季調整、風味筆記⋯
//
//   ## 想喝一杯嗎？
//   %% sitetile: cta button="立即預約"→/booking %%
//
// Section TYPES (5): prose (default — no type line needed) · hero · grid · cta · embed (escape hatch:
// body passed through VERBATIM, the one portability-debt seam — grow a real marker instead when a
// shape recurs). Unknown types render as prose but round-trip their literal type token.

import { escHtml, markCode, markEmphasis, markEscapes } from '../cssmd/cssmd.js';
import { highlightCode, knowsLanguage } from '../cssmd/highlight.js';
// The `action=inbox` form's runtime copy and script: the SAME module and the SAME text Form.astro
// reads (reef#1933 S4b), never a second copy of the strings.
import { inboxFormCopy, DEFAULT_LANG } from './inbox-form-copy.js';
import { contentRel, localeHomePath, localeLinkPrefix, withLocaleLinks } from './locale.mjs';
import { INBOX_FORM_SCRIPT } from './inbox-form-script.js';
// tile#148: a YouTube line. The address rules and the poster path are cardtile's (yt.mjs, no imports
// of its own), so a Card's video cell and a post's YouTube line read a link the same way and point at
// the same proxied poster; the click-to-play script is this package's own, one copy for both renderers.
import { youtubeVideoOf, posterPath } from '../cardtile/yt.mjs';
import { YOUTUBE_LINE_SCRIPT } from './youtube-line-script.js';
// The one `Label=href` split rule (tile-lab#69); label-eq.mjs is pure and import-free, so the editor
// bundle carries only it.
import { splitLabelEq } from './label-eq.mjs';

const FRONTMATTER_KEY = 'sitetile-page';
const KNOWN_TYPES = ['prose', 'hero', 'grid', 'gallery', 'carousel', 'cta', 'embed', 'collection', 'timeline', 'social', 'tagcloud', 'faq', 'form', 'people', 'links'];
// Site-layer vocabulary exported beside KNOWN_TYPES so grammar vendors have one renderer-owned
// source of truth for chrome keys that are otherwise invisible to the section model.
const SITE_LAYER_KEYS = [
  { key: 'inbox-bubble', syntax: 'inbox-bubble: on | off', purpose: 'Show the site visitor Q&A/message bubble on every page by default; a page value overrides the site value.' },
  { key: 'inbox-bubble-except', syntax: 'inbox-bubble-except: /shop/*, /checkout', purpose: 'Comma-separated locale-agnostic paths to suppress the bubble; a trailing * matches any suffix.' },
  { key: 'inbox-bubble-color', syntax: 'inbox-bubble-color: default | accent', purpose: "The bubble's colour: `accent` follows the site theme's accent (and its ink for the icon); `default` or no value keeps the neutral black bubble." },
  { key: 'assistant-name', syntax: 'assistant-name: 小美', purpose: "What visitors see the site's Q&A assistant called in the inbox bubble (default KAITO). Single line; the bubble still marks it as AI." },
];

// A markdown link destination admits ONE level of balanced parentheses — `/wiki/Foo_(bar)`, and —
// the case that matters — `javascript:alert(1)`, which must reach the scheme gate whole, not split
// at its first `)` into a dangling fragment that either mangles an honest Wikipedia-style URL or
// (worse) leaves an attacker's scheme prefix looking like something a naive re-check would pass.
// Shared source fragment (a string, not a RegExp, so both call sites below can embed it in their
// own anchors/flags via `new RegExp(...)`) so the two markdown-link parsers in this file — the
// `tagcloud` list and the `links` blogroll — cannot drift apart on this rule.
const RE_URL_BALANCED_PARENS_SRC = '(?:[^()\\s]|\\([^()\\s]*\\))+';

// ── Links and images, each run read once ─────────────────────────────────────────────────────────
// Every `[label](href)`, `![alt](src)` and `![[path]]` on the render path was found by a regex of one
// shape: a fixed opener, then runs of "anything but the delimiter that ends me" between fixed
// delimiters — /!\[([^\]]*)\]\(([^)\s]+)\)/g is `'!['`, `[^\]]*`, `']('`, `[^)\s]+`, `')'`. A shape below
// is that regex written as such a list, and bracketMatches() returns what its exec loop returned.
//
// Each run's class excludes the delimiter after it, so a run can only end where its class first
// fails: a shorter run is never followed by its delimiter, and an opener has one possible match.
// 🩸 What cost was FINDING that end. A backtracking engine reads the run again from every opener, so
// one line of 32,000 `![` with no `]` was read to its end 32,000 times — seconds a render, from a line
// anyone who can write a page can type, and runs of `[`, `](` and `![[` did the same. Here openers are
// visited left to right, so a run never starts further left than the last one did, and the end
// found for one opener is the end for every later run that starts at or before it.
const untilChar = (ch) => (s, from) => { const i = s.indexOf(ch, from); return i === -1 ? s.length : i; };
const RE_PAREN_OR_SPACE = /[)\s]/g;
const untilParenOrSpace = (s, from) => { RE_PAREN_OR_SPACE.lastIndex = from; const m = RE_PAREN_OR_SPACE.exec(s); return m ? m.index : s.length; };
// The balanced destination is not one class: where it ends depends on where it started (inside a
// `(…)` it ends at that `)`), so its end is reused only for the same start. That is still linear —
// two starts whose destinations overlap are an outer one and one inside a `(…)` it skipped whole.
const RE_BALANCED_DEST = new RegExp(RE_URL_BALANCED_PARENS_SRC, 'y');
const endOfBalanced = (s, from) => { RE_BALANCED_DEST.lastIndex = from; return RE_BALANCED_DEST.test(s) ? RE_BALANCED_DEST.lastIndex : from; };
// `min` is the run's quantifier — `*` is 0, `+` is 1.
const RUN_LABEL = { min: 1, end: untilChar(']'), oneClass: true };            // [^\]]+
const RUN_ALT = { min: 0, end: untilChar(']'), oneClass: true };              // [^\]]*
const RUN_DEST = { min: 1, end: untilParenOrSpace, oneClass: true };          // [^)\s]+
const RUN_PAREN = { min: 1, end: untilChar(')'), oneClass: true };            // [^)]+
const RUN_PAREN_ANY = { min: 0, end: untilChar(')'), oneClass: true };        // [^)]*
const RUN_BALANCED = { min: 1, end: endOfBalanced, oneClass: false };         // RE_URL_BALANCED_PARENS_SRC
const MD_IMAGE = ['![', RUN_ALT, '](', RUN_DEST, ')'];        // /!\[([^\]]*)\]\(([^)\s]+)\)/g
const WIKI_IMAGE = ['![[', RUN_LABEL, ']]'];                  // /!\[\[([^\]]+)\]\]/g
const MD_LINK = ['[', RUN_LABEL, '](', RUN_DEST, ')'];        // /\[([^\]]+)\]\(([^)\s]+)\)/g
const LINK_DEST = ['](', RUN_DEST, ')'];                      // /\]\(([^)\s]+)\)/g
const FIGURE_LINK_DEST = ['](', RUN_BALANCED, ')'];           // linked-image headings and hero art
const CTA_LINK = ['[', RUN_LABEL, '](', RUN_PAREN, ')'];      // /\[([^\]]+)\]\(([^)]+)\)/g
const TAG_LINK = ['[', RUN_LABEL, '](', RUN_BALANCED, ')'];   // '\\[([^\\]]+)\\]\\((' + RE_URL_BALANCED_PARENS_SRC + ')\\)'
const DESC_IMAGE = ['![', RUN_ALT, '](', RUN_PAREN_ANY, ')']; // /!\[[^\]]*\]\([^)]*\)/g
const DESC_LINK = ['[', RUN_ALT, '](', RUN_PAREN_ANY, ')'];   // /\[([^\]]*)\]\([^)]*\)/g
// An image's opening through its src, closed or not — a blog post's featured image. A shape may end on
// a run: nothing follows it, so it ends where its class first fails.
const MD_IMAGE_SRC = ['![', RUN_ALT, '](', RUN_DEST];         // /!\[[^\]]*\]\(([^)\s]+)/g
const BRACKET_SHAPES = { MD_IMAGE, WIKI_IMAGE, MD_LINK, LINK_DEST, CTA_LINK, TAG_LINK, DESC_IMAGE, DESC_LINK, MD_IMAGE_SRC };
// Every match of `shape` in `s`, left to right, as [whole, ...runs] with `.index` — what the global
// regex's exec loop returned, one array per match (a run is captured whether or not the regex did).
function bracketMatches(s, shape) {
  const found = [];
  const seen = shape.map(() => [-1, -1]);   // per run: the last start asked about, and where it ended
  const open = shape[0];
  let p = s.indexOf(open);
  while (p !== -1) {
    const cuts = [];
    let at = p + open.length, k = 1;
    for (; k < shape.length; k += 2) {
      const run = shape[k], last = seen[k];
      // A start asked about before ends where it ended. So does any start inside the last run when the
      // run is one class: nothing in [last start, last end) ends it.
      const known = at === last[0] || (run.oneClass && at > last[0] && at <= last[1]);
      if (!known) { last[0] = at; last[1] = run.end(s, at); }
      const end = last[1], close = k + 1 < shape.length ? shape[k + 1] : '';
      if (end - at < run.min || !s.startsWith(close, end)) break;
      cuts.push(at, end);
      at = end + close.length;
    }
    if (k < shape.length) { p = s.indexOf(open, p + 1); continue; }
    const match = [s.slice(p, at)];
    for (let c = 0; c < cuts.length; c += 2) match.push(s.slice(cuts[c], cuts[c + 1]));
    match.index = p;
    found.push(match);
    p = s.indexOf(open, at);
  }
  return found;
}
// `s.replace(<the shape's global regex>, fn)`: the text between matches kept, each match → fn(...match, index, s).
function replaceMatches(s, shape, fn) {
  let out = '', from = 0;
  for (const m of bracketMatches(s, shape)) {
    out += s.slice(from, m.index) + fn(...m, m.index, s);
    from = m.index + m[0].length;
  }
  return out + s.slice(from);
}

// tagcloudLinks: a tagcloud section body (a markdown list of `- [Label](/href)` items) → an
// ordered [{label, href}]. General — a weighted category/tag cloud is a near-universal WP/Blogger
// widget (`#tag_cloud-N`, `.wp-tag-cloud`), a flow of inline links no vertical/card coral expresses.
// Label carries its own count baked in (e.g. "comic576"), matching how live themes print tag+count.
// `href` is returned raw (not yet safe-href-gated) — both renderers' `case 'tagcloud'` run it
// through `isSafeHref`/`safeHref` themselves — but it must be the WHOLE destination the author
// wrote, balanced parens included, or that gate is checking a truncated string instead of the
// real one (see RE_URL_BALANCED_PARENS_SRC above).
function tagcloudLinks(body, opts) {
  const report = !!(opts && opts.report); // only the renderers report; direct callers stay side-effect free
  const src = body || '';
  const found = []; // { pos, label, href, legacy? } — strict matches plus legacy reads, merged by position
  const spans = [];
  for (const t of bracketMatches(src, TAG_LINK)) {
    found.push({ pos: t.index, label: t[1], href: t[2] });
    spans.push([t.index, t.index + t[0].length]);
  }
  let m;
  // Legacy read: the leading item of a list line that the strict pattern rejected. Old content
  // carries raw horizontal whitespace inside the address (`- [A](/a b)`); browsers rendered that as
  // a trimmed href with interior tabs removed and spaces %20-encoded, so read it that way rather than losing the tag. The authoring
  // grammar itself stays whitespace-free. A link-shaped item that still yields nothing is recorded
  // (recordDrop, when reporting) instead of vanishing. Other strict matches on the same line stay.
  const ranges = [];
  let si = 0;
  for (let start = 0; start <= src.length;) {
    let end = src.indexOf('\n', start);
    if (end < 0) end = src.length;
    const line = src.slice(start, end);
    const head = RE_TAGCLOUD_ITEM_HEAD.exec(line);
    if (head) {
      const at = start + head[1].length; // position of the leading item's `[`
      while (si < spans.length && spans[si][1] <= at) si++;
      if (!(si < spans.length && spans[si][0] <= at)) {
        const legacy = legacyTagcloudItem(line, head);
        if (legacy) {
          found.push({ pos: at, label: legacy.label, href: legacy.href });
          ranges.push([at, start + legacy.close]);
        }
      }
    }
    start = end + 1;
  }
  // Both lists are position-ordered once sorted: one two-pointer pass drops strict matches that
  // fall inside a legacy item's range (linear, not tags x legacy items).
  found.sort((a, b) => a.pos - b.pos);
  ranges.sort((a, b) => a[0] - b[0]);
  const kept = [];
  let ri = 0;
  for (const f of found) {
    while (ri < ranges.length && ranges[ri][1] < f.pos) ri++;
    if (ri < ranges.length && f.pos > ranges[ri][0] && f.pos <= ranges[ri][1]) continue;
    kept.push(f);
  }
  if (report) {
    // Diagnostics: any `[label](` start that ended up in neither a strict match nor a legacy
    // range is a lost item — record it (one entry per item). One global scan, two pointers over
    // the position-ordered spans/ranges. The label excludes `[` so a run of `[` stays linear.
    const RE_START = /\[[^\[\]\n]+\]\(/g;
    let sp = 0, rp = 0;
    while ((m = RE_START.exec(src)) !== null) {
      const p = m.index;
      while (sp < spans.length && spans[sp][1] <= p) sp++;
      while (rp < ranges.length && ranges[rp][1] < p) rp++;
      if (sp < spans.length && spans[sp][0] <= p) continue;
      if (rp < ranges.length && ranges[rp][0] <= p) continue;
      let shown = src.slice(p, p + 201);
      const nl = shown.indexOf('\n');
      if (nl >= 0) shown = shown.slice(0, nl);
      shown = shown.trim();
      if (shown.length > 200) shown = shown.slice(0, 200) + '…';
      recordDrop(shown, '(tagcloud-unreadable)');
    }
  }
  return kept.map((f) => ({ label: f.label, href: f.href }));
}
const RE_TAGCLOUD_ITEM_HEAD = /^(\s*[-*+]\s+)\[([^\]]+)\]\(/;
function legacyTagcloudItem(line, head) {
  // One linear scan: one level of balanced parens, closed by the first unnested `)` on the line.
  const open = head[0].length;
  let depth = 0, close = -1;
  for (let i = open; i < line.length; i++) {
    const c = line[i];
    if (c === '(') { if (++depth > 1) return null; }
    else if (c === ')') { if (depth === 0) { close = i; break; } depth--; }
  }
  if (close < 0) return null;
  const raw = line.slice(open, close);
  let a = 0, b = raw.length;
  while (a < b && (raw[a] === ' ' || raw[a] === '\t')) a++;
  while (b > a && (raw[b - 1] === ' ' || raw[b - 1] === '\t')) b--;
  const addr = raw.slice(a, b);
  if (addr === '' || !/[ \t]/.test(addr)) return null;
  // Browsers (WHATWG URL parser) REMOVE tabs anywhere and percent-encode interior spaces.
  const enc = addr.replace(/\t/g, '').replace(/ /g, '%20');
  if (/\s/.test(enc)) return null; // any other whitespace stays unreadable
  return { label: head[2], href: enc, close };
}

// linksParts: a `links` section body (a blogroll — sites the owner recommends) → { caption, items }.
// Each item is one markdown list line: `- [Name](https://example.com) — one-line recommendation`
// (the separator after the link may be `—`, `–`, `-`, `:`, `|` or `·`, or omitted). Every other
// line is caption prose, rendered above the cards.
//
// Degradation contract: nothing here, in either renderer, ever fetches the linked site — no
// title/favicon/OG lookup, no feed, no liveness check, no reciprocal link. The card is exactly what
// the owner wrote, so it renders identically whether the linked site is up, down or gone. `host`
// is derived from the URL string alone (the WHATWG URL parser, no network).
//
// Each item arrives with its destination already gated through the shared safe-href policy:
// `href` is the decoded, admitted destination or `null` (a `javascript:` link degrades to a
// plain-text name, never a live anchor). `external` is `isOutward` — the same rule every link
// follows — so both renderers agree on which cards open in a new tab.
// The destination admits one level of balanced parentheses — see RE_URL_BALANCED_PARENS_SRC above,
// shared with tagcloudLinks so this rule lives in exactly one place.
const RE_LINK_ITEM = new RegExp('^\\s*[-*+]\\s+\\[([^\\]]+)\\]\\((' + RE_URL_BALANCED_PARENS_SRC + ')\\)\\s*(?:[—–:|·-]\\s*)?(.*)$');
function linksParts(body) {
  const items = [];
  const caption = [];
  for (const line of String(body || '').split('\n')) {
    const m = RE_LINK_ITEM.exec(line);
    if (!m) { caption.push(line); continue; }
    const href = safeHref(m[2]);
    const external = !!href && isOutward(href);
    items.push({ label: m[1].trim(), href, note: m[3].trim(), host: href ? hostOf(href) : '', external });
  }
  return { caption: caption.join('\n').trim(), items };
}

// parseSidebarNav: parse `sidebar-nav:` frontmatter → [{head, items:[{label,href}]}].
// Syntax mirrors `footer-cols:`: `;;` separates groups, `;` separates items,
// `Label=url` for linked items (href omitted → plain span). General; any page can use it.
function parseSidebarNav(raw) {
  return String(raw || '').split(';;').map((c) => c.trim()).filter(Boolean).map((col) => {
    // The head:items delimiter is the first BARE colon — one NOT immediately followed by `//`,
    // so an absolute `https://…`/`http://…` URL in a headless group's first item (no `head:` given)
    // doesn't get its protocol colon mistaken for the group-head separator (this silently ate the
    // whole first item into a garbage "head" and left every item after it in one run-on string).
    const m = col.match(/:(?!\/\/)/);
    const ci = m ? m.index : -1;
    const head = ci >= 0 ? col.slice(0, ci).trim() : '';
    const itemsRaw = ci >= 0 ? col.slice(ci + 1) : col;
    const items = itemsRaw.split(';').map((s) => s.trim()).filter(Boolean).map((it) => {
      // `Label=href` splits where label-eq.mjs's rule says (splitLabelEq), so a query string stays
      // in the href.
      const m = splitLabelEq(it);
      if (!m) return { label: it, href: '' };
      // optional `^weight` suffix on the href = per-item font size in px (weighted tag cloud —
      // WP tag-cloud widgets size each tag by post count; harvested from live). Purely visual,
      // omit → renders at the group's default size, so existing sidebar-navs are unaffected.
      const hw = m.rest.match(/^(.*?)\^(\d+(?:\.\d+)?)$/);
      return hw ? { label: m.label, href: hw[1], weight: Number(hw[2]) } : { label: m.label, href: m.rest };
    });
    return { head, items };
  });
}

const RE_FENCE = /^\s*(```|~~~)/;
// `## Title` = a section; bare `##` (no title) = a headingless section (e.g. a
// lead/tagline band). The optional group keeps `### cell` headings from matching.
const RE_H2 = /^##(?:\s+(.*))?$/;
// `### ` = grid cell OR collection group; `#### ` = collection item (one level deeper).
// RE_H3 must NOT match `#### ` (negative lookahead on the 4th #).
const RE_H3 = /^###(?!#)\s+(.*)$/;
const RE_H4 = /^####\s+(.*)$/;
// The type line: `%% sitetile: <type> [params] %%`. Inner is `<type>` then a raw param string.
// The inner of a type line — what /^%%\s*sitetile:\s*(.*?)\s*%%\s*$/ captured — or null.
//
// 🩸 It was that regex. `(.*?)\s*%%` re-walks a run of whitespace once for every character in it, so
// one type line holding 40,000 spaces cost seconds on every parse. Read from both ends instead: the
// head is anchored, the closing `%%` is the last thing on the line, and what is left is the inner.
const RE_TYPELINE_HEAD = /^%%\s*sitetile:\s*/;
const RE_LINE_BREAK = /[\n\r\u2028\u2029]/;
function typeLineInner(line) {
  const head = RE_TYPELINE_HEAD.exec(line);
  if (!head) return null;
  const end = line.trimEnd().length - 2;
  if (end < head[0].length || line.charAt(end) !== '%' || line.charAt(end + 1) !== '%') return null;
  const inner = line.slice(head[0].length, end).trimEnd();
  return RE_LINE_BREAK.test(inner) ? null : inner;
}

function slugify(s, fallback) {
  const out = String(s == null ? '' : s).toLowerCase().trim()
    .replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
  return out || fallback;
}

// ── Custom heading ids: `## Title {#my-id}` ──────────────────────────────────────────────────────
//
// The form Pandoc and kramdown use, on a heading of any level: a trailing `{#id}` with whitespace
// before it. The id may hold letters of any script, digits and `- _ . :`. Everything else is heading
// text, as it always was: a space or another character in the id, no text before the brace, text after
// it, an escaped `\{#x}`. Returns { text, id }: `text` is `raw` itself when there is no id.
// Read from the end, one pass, for the reason splitArrow is: a heading is author text of any length.
const RE_HEADING_ID = /^#[\p{L}\p{Nd}_.:-]+$/u;
function splitHeadingId(raw) {
  const s = String(raw == null ? '' : raw);
  const end = s.trimEnd().length;
  const open = end && s.charAt(end - 1) === '}' ? s.lastIndexOf('{') : -1;
  if (open > 0 && RE_SPACE.test(s.charAt(open - 1)) && RE_HEADING_ID.test(s.slice(open + 1, end - 1))) {
    const text = s.slice(0, open).trimEnd();
    if (text.trim()) return { text, id: s.slice(open + 2, end - 1) };
  }
  return { text: s, id: '' };
}
// The ids this engine writes itself: a section's `s<N>` / `s<N>-<slug>`, the `style-<k>` the editors
// address a page style by, and the prefixes of its own chrome, forms and corals. By SHAPE, not by what
// this page holds today: `{#s4}` on a page of three sections would lose its id the day a fourth is
// added. The one kind that is only known per page (a group's jump target) is `reserved` below.
const RE_ENGINE_ID = /^(?:(?:s|style-)\d+(?:-|$)|(?:st|rf|dc|bl|cp|signet|bleedblend)-|inbox-(?:storage-full|not-claimed)-\d+$)/;
// Which heading gets which id, over ONE page or post. `claim` is asked once per heading, in page
// order, and says whether that heading may carry the id: the engine's own ids win, and of two headings
// asking for one id the first keeps it. The answers stay in `taken` / `refused` for a caller to report.
function headingIdContext(reserved) {
  const given = new Set(), taken = [], refused = [];
  const refuse = (id, heading, reason) => { refused.push({ id, heading, reason }); return false; };
  return {
    taken, refused, refuse,
    claim(id, heading) {
      if (RE_ENGINE_ID.test(id) || (reserved && reserved.has(id))) return refuse(id, heading, 'engine');
      if (given.has(id)) return refuse(id, heading, 'duplicate');
      given.add(id);
      taken.push({ id, heading });
      return true;
    },
  };
}
const headingIdAttr = (id) => (id ? ' id="' + escAttr(id) + '"' : '');
// A heading the parser lifts out of the Markdown → its text plus, only when it has one, the id under
// `key`. A model built from headings without ids has no new key.
function liftHeading(raw, key = 'anchor') {
  const { text, id } = splitHeadingId(raw);
  return { text, ids: id ? { [key]: id } : {} };
}
// …and back onto the line serializeSite writes. Without text the form is not an id, so none is written.
const headingIdMark = (text, id) => (id && String(text || '').trim() ? ' {#' + id + '}' : '');

// The lines of `body` that render as a heading with an id, asked of the renderer itself: bodyHtml
// alone knows which `#` line is a heading and which is code or inside a comment. `answer(id, text)`
// false → that line comes back without its `{#id}`. Rendering here is only a question, so what it
// recorded about refused links is dropped (the real render records it). `render` is the function that
// draws this body: a post's (flowingHtml) starts a heading in places a page's does not.
function keepHeadingIds(body, answer, render = bodyHtml) {
  const src = String(body || '');
  if (!src.includes('{#')) return body;
  const drop = [];
  const before = _dropWarnings.length;
  render(src, { headingIds: { claim(id, text, line) { if (!answer(id, text)) drop.push(line); return true; } } });
  _dropWarnings.length = before;
  if (!drop.length) return body;
  const lines = src.split('\n');
  for (const i of drop) lines[i] = splitHeadingId(lines[i]).text;
  return lines.join('\n');
}
/** `body` with every heading's `{#id}` taken off: for a reader that wants the words, not the page. */
const withoutHeadingIds = (body, render) => keepHeadingIds(body, () => false, render);
// The `render` for the bodies that bodyHtml does not draw as they stand. An `ordered` prose body: its
// clauses. A card's body: the card lifts the first image out (cellCover), and a heading under that image
// is then no longer glued to a paragraph line.
const sectionBodyRender = (s) => (src, opts) => (s.type === 'prose' && parseParams(s.params).ordered != null ? orderedProseHtml : bodyHtml)(src, opts);
const cellBodyRender = (s) => (src, opts) => {
  const card = s.type === 'gallery' || s.type === 'carousel' || s.type === 'people' || (s.type === 'grid' && imageCardsParam(parseParams(s.params)));
  if (!card) return bodyHtml(src, opts);
  const { rest } = firstImage(src);
  const whole = src.trimEnd();
  return bodyHtml(rest, { headingIds: headingIdsFrom(opts, whole.endsWith(rest) ? whole.split('\n').length - rest.split('\n').length : 0) });
};
// `opts.headingIds` for a part of a body that starts on line `at` of it.
const headingIdsFrom = ({ headingIds }, at) => ({ claim: (id, text, line) => headingIds.claim(id, text, at + line) });

const peopleGroupId = (g) => (g && g.anchor) || 'people-' + slugify(g && g.title, 'g');
const collectionGroupId = (g) => (g && g.anchor) || 'group-' + slugify(g && g.title, 'g');

/**
 * Settle a page's custom heading ids. The model keeps what the author wrote (an `anchor` beside a
 * lifted heading's text, `{#id}` in a body), so a save writes it back; what may be DRAWN depends on
 * the whole page, and every renderer asks here before it draws.
 *
 * @returns {{ sections: object[], taken: {id, heading, section}[], refused: {id, heading, section, reason}[] }}
 *   `sections` — the page's sections with every refused id removed: the same array when nothing was
 *   refused. `reason` is 'duplicate' (an earlier heading has it), 'engine' (the engine writes that id
 *   itself) or 'no-heading' (the words are not drawn as text on the page: an embed's title, a cell
 *   whose heading line is only a picture). `section` is the section's own id.
 */
function resolveHeadingIds(site) {
  const sections = (site && site.sections) || [];
  const reserved = new Set();
  for (const s of sections) for (const g of s.groups || []) reserved.add((s.type === 'people' ? peopleGroupId : collectionGroupId)({ title: g.title }));
  const ids = headingIdContext(reserved);
  let changed = false;
  const lifted = (node, text, key = 'anchor', drawn = true) => {
    const id = node[key];
    if (!id || (drawn ? ids.claim(id, text) : ids.refuse(id, text, 'no-heading'))) return node;
    const { [key]: _, ...rest } = node;
    return rest;
  };
  const body = (node, key = 'body', render = bodyHtml) => {
    const kept = keepHeadingIds(node[key], ids.claim, render);
    return kept === node[key] ? node : { ...node, [key]: kept };
  };
  const list = (node, key, each) => {
    const from = node[key];
    if (!from || !from.length) return node;
    const to = from.map(each);
    return to.every((x, i) => x === from[i]) ? node : { ...node, [key]: to };
  };
  const out = sections.map((s) => {
    const [t, r] = [ids.taken.length, ids.refused.length];
    const embed = s.type === 'embed';
    const cell = (c) => body(lifted(c, c.title, 'anchor', !c.anchor || !!cellHeading(c).title), 'body', cellBodyRender(s));
    let n = lifted(s, s.title, 'anchor', !embed);
    if (!embed && s.type !== 'tagcloud') n = body(n, 'body', sectionBodyRender(s));   // raw HTML, and a list of links: no headings
    n = list(n, 'cells', cell);
    n = list(n, 'groups', (g) => list(list(body(lifted(g, g.title), 'lead'), 'people', cell), 'items', cell));
    n = list(n, 'entries', (e) => body(lifted(lifted(e, e.year), e.title, 'titleAnchor')));
    n = list(n, 'faqs', (e) => body(lifted(e, e.q)));
    n = list(n, 'fields', (f) => lifted(f, f.label));
    for (const x of [...ids.taken.slice(t), ...ids.refused.slice(r)]) x.section = s.id;
    if (n !== s) changed = true;
    return n;
  });
  return { sections: changed ? out : sections, taken: ids.taken, refused: ids.refused };
}

// Only the presence of a section slug depends on decoded text. Slugify the original
// title so existing links to visible headings keep their exact spelling.
// These named references contain only whitespace or the zero-width characters below.
const RE_HEADING_SPACE = /&nbsp;?|&(?:ZeroWidthSpace|zwnj|zwj|NoBreak|(?:Negative)?(?:Medium|Thick|Thin|VeryThin)Space|NonBreakingSpace|Tab|NewLine|emsp(?:13|14)?|ensp|hairsp|numsp|puncsp|thinsp);/g;
function hasVisibleSectionTitle(title) {
  const text = title.replace(RE_HEADING_SPACE, ' ')
    .replace(/&#(?:[xX]([\da-fA-F]+)|(\d+));?/g, (ref, hex, dec) =>
      safeCodePoint(hex ? parseInt(hex, 16) : Number(dec)) ?? ref);
  return /[^\s\u200b-\u200d\u2060]/u.test(text); // \s includes U+FEFF.
}

// One frontmatter line as [line, key, value] — what /^([\w-]+):\s*(.*)$/ captured — or null.
//
// 🩸 It was that regex. `.` stops at U+2028 / U+2029 and a lone \r (a line here is split on \n only),
// and when the value held one, `\s*` handed back the whitespace after the colon one character at a
// time and `(.*)` re-read the value each time: `title:` followed by 40,000 spaces, a word and a
// U+2028 cost seconds per parse. The value is what follows that whitespace, and a value holding a
// line break is not a key line — the same answer, read once.
const RE_FRONTMATTER_KEY = /^([\w-]+):/;
function frontmatterLine(line) {
  const k = RE_FRONTMATTER_KEY.exec(line);
  if (!k) return null;
  const value = line.slice(k[0].length).trimStart();
  return RE_LINE_BREAK.test(value) ? null : [line, k[1], value];
}

// A page's single-line `title:` wrapped in ONE pair of matching quotes means the text inside them —
// the rule chrome-copy's unquote() uses: nothing inside is touched, so inner quotes and quoted
// whitespace survive. Anything else is the value exactly as written.
// 🩸 The page model used to keep the quotes, so a page's `title: "About Us"` rendered as
// `"About Us"` while the same line on a post (lib/blog.mjs fmStr) did not.
// 🔴 The TITLE only (UNQUOTED_PAGE_KEYS). The first cut of this applied to every single-line key, so a
// page's description, font, chrome labels… changed meaning too; each of those is read by its own
// consumer (archivePrefixes' unquote, blogLabel, the layout), as it always was. Not fmStr's key set:
// slug/permalink/date/dialogue are post keys a page does not have, and a page's
// `description:` feeds the same layout reads as `_site.md`'s, which the family contract keeps verbatim.
const UNQUOTED_PAGE_KEYS = ['title'];
const RE_QUOTED_VALUE = /^(['"])([\s\S]*)\1$/;
function unquoteValue(v) {
  const m = RE_QUOTED_VALUE.exec(v);
  return m ? m[2] : v;
}
// …and the way back, for serializeSite (UNQUOTED_PAGE_KEYS only — every other key was read verbatim
// and is written back verbatim): a title a bare `title: value` line would read back as
// something else gets one pair of double quotes — one that unquoteValue would strip, one with
// whitespace at either end (the reader trims), and one that would open a block scalar.
const RE_BLOCK_MARKER = /^[|>](?:[1-9][+-]?|[+-][1-9]?)?$/;
function quoteValue(v) {
  const s = String(v);
  return (RE_QUOTED_VALUE.test(s) || s !== s.trim() || RE_BLOCK_MARKER.test(s)) ? '"' + s + '"' : s;
}

// Keep the renderer's visibility reading alongside the verbatim metadata for posts and books.
// A symbol survives object spread without becoming a frontmatter key during serialization.
// Symbol.for lets the import-free pagetile spine read it too.
const PARSED_VISIBILITY = Symbol.for('sitetile.visibility');
const PRIVACY_FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const PRIVACY_KEY = /^(?:"visibility"|'visibility'|visibility)\s*:\s*(.*)\s*$/;

// frontmatter value → string (strips surrounding quotes).
function fmStr(v) {
  return String(v == null ? '' : v).trim().replace(/^["']|["']$/g, '');
}

function fmScalar(v) {
  const value = String(v || '').trim();
  if (value.startsWith('"') && value.endsWith('"')) {
    try { return JSON.parse(value); } catch { return value; }
  }
  if (value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1).replace(/''/g, "'");
  return value;
}

// The general sitetile frontmatter reader intentionally stays minimal. Privacy is a security
// boundary, so it gets a dedicated top-level scan that matches reef's accepted bare/quoted key
// grammar and treats any valid private marker as authoritative over a later duplicate.
function frontmatterVisibility(raw) {
  const match = PRIVACY_FRONTMATTER.exec(raw);
  if (!match || !match[1].includes('visibility')) return '';
  const values = match[1].split(/\r?\n/)
    .map((line) => PRIVACY_KEY.exec(line))
    .filter(Boolean)
    .map((entry) => fmScalar(entry[1]));
  return values.includes('private') ? 'private' : (values[0] || '');
}

// Minimal frontmatter reader — key: value pairs only, NO YAML dependency (family rule; copied from
// book-core.js splitFrontmatter). Preserves source key order (object insertion order).
// `opts.unquote`: a list of keys whose single-line values lose one pair of matching surrounding
// quotes (unquoteValue); block scalars are never touched. OFF by default, and the default is the contract: values verbatim, exactly what book-core's reader
// returns (test/family-contract.test.mjs pins the two to agree, quotes included), what the blog's
// post reader expects before its own fmStr, and what the block-scalar golden holds. parseSite — the
// PAGE model — is the caller that asks for it, for UNQUOTED_PAGE_KEYS.
function splitFrontmatter(text, opts) {
  const result = readFrontmatter(text, opts);
  const visibility = frontmatterVisibility(text) || fmStr(result.meta.visibility);
  if (visibility) result.meta[PARSED_VISIBILITY] = visibility;
  return result;
}

function readFrontmatter(text, opts) {
  const unquote = opts && Array.isArray(opts.unquote) ? opts.unquote : [];
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (!m) return { meta: {}, body: text };
  const meta = {};
  const lines = m[1].split('\n');
  for (let i = 0; i < lines.length; i++) {
    const kv = frontmatterLine(lines[i]);
    if (!kv) continue;
    const key = kv[1];
    const marker = kv[2].trim();
    // YAML block scalar: `key: |` (literal — keep newlines) or `key: >` (folded — newlines→spaces).
    // Collect the more-indented block beneath, stripping its common indent — so nav / footer / any
    // key can be an indented tree instead of one cramped line. Any other value stays single-line.
    //
    // 🔴 A bare `|` / `>` is byte-for-byte the reader it was before the indicators existed — the
    // inferred base, emptied whitespace-only lines, dropped trailing blanks, `>` joined with spaces,
    // no final newline (block-scalar-golden.json pins it over every fixture).
    //
    // Any spelling WITH an indicator (tile#183) — `|2`, `|+`, `|-`, `|2+` / `|+2`, `>` likewise —
    // is YAML 1.2 exactly (blockScalar below). They exist so the site-wide `embed` slot (reef#2302)
    // can store raw HTML VERBATIM: `"  <pre>  keep</pre>"` and `"<pre>hello\n\n"` are unwritable with
    // a bare `|`, and before this a writer that reached for `|2+` got the string "|2+" back as the value.
    if (marker === '|' || marker === '>') {
      const block = [];
      let base = null;
      while (i + 1 < lines.length) {
        const nxt = lines[i + 1];
        if (nxt.trim() === '') { block.push(''); i++; continue; }
        const ind = (nxt.match(/^[ \t]*/)[0] || '').length;
        if (base === null) base = ind;
        if (ind < base) break;
        block.push(nxt.slice(base));
        i++;
      }
      while (block.length && block[block.length - 1] === '') block.pop();
      meta[key] = marker === '>' ? block.join(' ') : block.join('\n');
      continue;
    }
    const bs = /^([|>])(?:([1-9])([+-])?|([+-])([1-9])?)$/.exec(marker);
    if (bs) {
      const r = blockScalar(lines, i + 1, bs[1] === '>', bs[2] || bs[5] ? Number(bs[2] || bs[5]) : null, bs[3] || bs[4] || '');
      meta[key] = r.value;
      i = r.next - 1;
    } else {
      meta[key] = unquote.includes(key) ? unquoteValue(marker) : marker;
    }
  }
  return { meta, body: text.slice(m[0].length) };
}

// A YAML 1.2 block scalar whose header carries an indicator, read from lines[from…] for a key at
// column 0. Every frontmatter line ends in a line break (the last one's is the break before `---`).
//   §8.1.1.1 indentation: `explicit` columns, else the deepest of the leading empty lines and the
//     first non-empty line — never below 1, so an unindented sibling ends even an empty block.
//     Only spaces indent. A line of spaces no deeper than the indent is empty; anything beyond the
//     indent — spaces included — is content.
//   §8.1.1.2 chomping: '-' strip (no final break), '' clip (one), '+' keep (all trailing breaks).
//   §8.1.3 folding (`>`): a break between two normal lines becomes a space when nothing separates
//     them, else each empty line between them is a "\n"; a break touching a more-indented line
//     (one starting with a space or tab) is kept as well. Leading empty lines are "\n" each.
// Returns the value and the index of the first line not consumed.
function blockScalar(lines, from, folded, explicit, chomp) {
  let n = explicit;
  if (n === null) {
    n = 1;
    for (let j = from; j < lines.length; j++) {
      const sp = lines[j].match(/^ */)[0].length;
      if (sp > n) n = sp;
      if (sp < lines[j].length) break; // the first non-empty line settles it
    }
  }
  const rows = []; // a string for a content line (its text past the indent), null for an empty line
  let j = from;
  for (; j < lines.length; j++) {
    const ln = lines[j];
    const sp = ln.match(/^ */)[0].length;
    if (sp === ln.length && sp <= n) rows.push(null);
    else if (sp >= n) rows.push(ln.slice(n));
    else break;
  }
  // Trailing empty lines are chomping's to keep or drop, whether the block ends at `---` or a sibling.
  let last = rows.length - 1;
  while (last >= 0 && rows[last] === null) last--;
  const trailing = rows.length - 1 - last;
  let text = '';
  if (folded) {
    let prev = null; // the previous content line, null before the first
    let empties = 0;
    for (let k = 0; k <= last; k++) {
      const row = rows[k];
      if (row === null) { empties++; continue; }
      if (prev === null) text += '\n'.repeat(empties);
      else if (/^[ \t]/.test(prev) || /^[ \t]/.test(row)) text += '\n' + '\n'.repeat(empties);
      else text += empties ? '\n'.repeat(empties) : ' ';
      text += row;
      prev = row;
      empties = 0;
    }
  } else {
    text = rows.slice(0, last + 1).map((r) => (r === null ? '' : r)).join('\n');
  }
  if (last < 0) return { value: chomp === '+' ? '\n'.repeat(trailing) : '', next: j };
  if (chomp === '-') return { value: text, next: j };
  return { value: text + '\n' + (chomp === '+' ? '\n'.repeat(trailing) : ''), next: j };
}

// Trim leading/trailing blank lines off a buffer, join to a raw block (matches book-core caption).
// 🩸 The trailing half was `.replace(/\n+$/, '')`, which restarts at every newline of a run that is
// not at the end: a body holding 40,000 blank lines cost seconds per parse. Two indexes do the same.
function blockOf(lines) {
  const s = lines.join('\n');
  let from = 0, to = s.length;
  while (from < to && s.charCodeAt(from) === 10) from++;
  while (to > from && s.charCodeAt(to - 1) === 10) to--;
  return s.slice(from, to);
}

const RE_SPACE = /\s/;
// Index of the earliest `→` that is followed by optional whitespace and then ONE whitespace-free
// token ending exactly at `last` — the arrow /^(.*?)\s*→\s*(\S+)…/ settles on. -1 when there is none.
function arrowBeforeToken(s, last) {
  let start = last;
  while (start > 0 && !RE_SPACE.test(s.charAt(start - 1))) start--;
  let before = start - 1;
  while (before >= 0 && RE_SPACE.test(s.charAt(before))) before--;
  if (before >= 0 && s.charAt(before) === '→') return before;
  const inside = s.indexOf('→', start);
  return inside !== -1 && inside < last ? inside : -1;
}
// /^(.*?)\s*→\s*(\S+?)(?:\s+"([^"]*)")?\s*$/ as [label, href, quoted] — `quoted` only when
// `withQuoted` — or null. 🩸 It was that regex (and its badge twin without the quoted tail): the lazy
// label re-walks every run of whitespace once per character, so a heading holding 20,000 spaces cost
// over a second per parse. The href and the quoted tail are pinned to the END of the string, so they
// are read from there; the label is whatever precedes the arrow.
function splitArrow(s, withQuoted) {
  const len = s.trimEnd().length;
  if (!len) return null;
  let arrow = arrowBeforeToken(s, len - 1), hrefEnd = len, quoted;
  if (withQuoted && s.charAt(len - 1) === '"') {
    const open = s.lastIndexOf('"', len - 2);
    let last = open - 1;
    while (last >= 0 && RE_SPACE.test(s.charAt(last))) last--;
    if (open > 0 && last >= 0 && last < open - 1) {
      const at = arrowBeforeToken(s, last);
      if (at !== -1 && (arrow === -1 || at < arrow)) { arrow = at; hrefEnd = last + 1; quoted = s.slice(open + 1, len - 1); }
    }
  }
  if (arrow === -1) return null;
  const label = s.slice(0, arrow).trimEnd();
  if (RE_LINE_BREAK.test(label)) return null;
  return [label, s.slice(arrow + 1, hrefEnd).trim(), quoted];
}
// A trailing `[Badge]` — what /\s*\[([^\]]+)\]\s*$/ found — as { index, inner }, or null. 🩸 Same
// cost as above, from the unanchored leading `\s*`. The `]` is the last character, the `[` is the
// first one after the previous `]`, and the match starts where the whitespace before it starts.
function trailingBadge(s) {
  const close = s.trimEnd().length - 1;
  if (close < 2 || s.charAt(close) !== ']') return null;
  const open = s.indexOf('[', s.lastIndexOf(']', close - 1) + 1);
  if (open === -1 || open >= close - 1) return null;
  let index = open;
  while (index > 0 && RE_SPACE.test(s.charAt(index - 1))) index--;
  return { index, inner: s.slice(open + 1, close) };
}
// A form field's trailing `{kind}` — what /\{([^}]*)\}\s*$/ found — as { index, inner }, or null.
// 🩸 It was that regex: every `{` re-read the label up to the first `}` after it, so a label of 32,000
// `{` cost seconds per parse. Located the way trailingBadge is: the `}` is the last character that
// is not whitespace, the `{` is the first one after the `}` before it.
function trailingBraces(s) {
  const close = s.trimEnd().length - 1;
  if (close < 1 || s.charAt(close) !== '}') return null;
  const open = s.indexOf('{', s.lastIndexOf('}', close - 1) + 1);
  return open === -1 || open >= close ? null : { index: open, inner: s.slice(open + 1, close) };
}

// Split a grid cell heading (`### Products →/products "See products"`) into { emoji, title, href, cta, badge }.
// `→<href>` makes the whole cell a link; an optional trailing "<label>" is the CTA text rendered next
// to the directional arrow (absent → a bare chevron). Absent `→` → a plain cell.
// EXTENSIONS (general, opt-in, round-trip): a leading Lucide ICON shortcode (`### :book-open: The
// Comic`) → a line icon (the house style — no colour emoji); a leading EMOJI (`### 📖 The Comic`)
// still parses for back-compat; a trailing `[Badge]` (`### The Comic [Soon]`) → a status pill
// (theme colours it by `data-badge`). All absent on a plain grid → untouched.
function splitCellHeading(raw) {
  let s = String(raw || '').trim();
  let icon = '';
  const ic = /^:([a-z0-9-]+):\s+/.exec(s);
  if (ic) { icon = ic[1]; s = s.slice(ic[0].length).trim(); }
  let emoji = '';
  const em = /^(\p{Extended_Pictographic}️?)\s+/u.exec(s);
  if (em) { emoji = em[1]; s = s.slice(em[0].length).trim(); }
  let badge = '', badgeHref = '';
  const bm = trailingBadge(s);
  if (bm) {
    let b = bm.inner.trim();
    // `[Label →href]` makes the badge its OWN link — a secondary card action rendered above the
    // whole-card overlay link (a card whose whole surface opens one link). Plain `[Label]` (no `→`)
    // stays a static status pill. General/opt-in: cells without the arrow are byte-unchanged.
    const bh = splitArrow(b, false);
    if (bh) { badge = bh[0].trim(); badgeHref = bh[1]; } else { badge = b; }
    s = s.slice(0, bm.index).trim();
  }
  const m = splitArrow(s, true);
  return m ? { icon, emoji, title: m[0].trim(), href: m[1], cta: m[2] || '', badge, badgeHref }
           : { icon, emoji, title: s, href: '', cta: '', badge, badgeHref };
}

// Split the inner of a type line (`hero bg=x cta="y"→/z`) into { type, params } where params is the
// raw remainder string (preserved verbatim for exact round-trip; parsed lazily by parseParams).
function splitTypeInner(inner) {
  const m = /^(\S+)\s*([\s\S]*)$/.exec(inner.trim());
  if (!m) return { type: 'prose', params: '' };
  return { type: m[1], params: m[2].trim() };
}

// parseSite: raw Markdown → Site model. Pure. Code fences are respected so a `##`/`###` inside a
// fenced block is NOT mistaken for a section/cell (same guard as book-core / the editor's tocHeadings).
//
//   Site    = { title, meta, sections: [Section] }
//   Section = { id, title, type, params, hasTypeLine, beforeTypeLine?, body, cells: [Cell] }   // body = lead text; cells only for grid
//   …plus `anchor` on any of them whose heading carries a custom id (`{#my-id}`, see splitHeadingId;
//   a timeline entry's second heading has `titleAnchor`), and `headingIds` on the Site.
//   Cell    = { title, body }                                                 // a grid cell (### heading + body)
//   Group   = { title, lead, items|people }                                   // a `collection`/`people` category
//
// 🩸 `Group` was missing from this sketch, and so was `lead` from collection's group builder — the
// model's own documentation named neither, which is part of why a dropped field stayed invisible.
// Anything the parser collects has to have a home here AND a line in serializeSite, or it is
// deleted on the next save. site-core-roundtrip.test.mjs is the ruler that says so.
function parseSite(text, opts) {
  const { meta, body } = splitFrontmatter(String(text || ''), { unquote: UNQUOTED_PAGE_KEYS });
  const lines = body.split('\n');
  // `{ sourceLines: true }` (an editing preview, never a production build): each section also
  // carries `srcLines: { head, body }` — the 0-based lines of the page Markdown its `## ` line and
  // its body start on — and the renderers stamp what they draw from that body with `data-src`
  // (see srcAttr). Without the option nothing here or in any output changes.
  const src = opts && opts.sourceLines ? (String(text || '').slice(0, String(text || '').length - body.length).match(/\n/g) || []).length : null;

  // Pass 1 — fence-aware split into sections by `## ` headings. Preamble (before the first `##`) is
  // dropped on re-serialize, same as book-core (authoring keeps everything under a section).
  const rawSections = [];
  let cur = null, fence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (RE_FENCE.test(line)) { fence = !fence; if (cur) cur.lines.push(line); continue; }
    if (!fence) {
      const h2 = RE_H2.exec(line);
      if (h2) { const h = liftHeading((h2[1] || '').trim()); cur = { title: h.text, ids: h.ids, lines: [], head: i }; rawSections.push(cur); continue; }
    }
    if (cur) cur.lines.push(line);
  }

  // Pass 2 — per section: consume an optional hugging type line, then body (or, for grid, ### cells).
  // The id is numbered after this pass (pass 3), because a page-style embed (isHeadStyleEmbed) does
  // not take an `s<N>` number, and that is known only once the section's type and body are.
  const sections = rawSections.map((rs) => {
    let type = 'prose', params = '', hasTypeLine = false;
    let rest = rs.lines;
    // Locate the directive past complete author comments and whitespace, retaining the
    // skipped source separately so saving restores it before the type line verbatim.
    const source = rest.join('\n');
    let at = 0;
    while (at < source.length) {
      if (/\s/.test(source[at])) { at++; continue; }
      if (!source.startsWith('<!--', at)) break;
      const end = source.indexOf('-->', at + 4);
      if (end < 0) break;
      at = end + 3;
    }
    let end = source.indexOf('\n', at);
    if (end < 0) end = source.length;
    // A skipped comment must end before the directive's own line; indentation is allowed.
    const lineStart = source.lastIndexOf('\n', at - 1) + 1;
    const t = /^[\t ]*$/.test(source.slice(lineStart, at))
      ? typeLineInner(source.slice(at, end)) : null;
    let beforeTypeLine = '';
    let consumed = 0;   // lines of rs.lines before `rest` (the type line and anything above it)
    if (t !== null) {
      const st = splitTypeInner(t);
      type = st.type; params = st.params; hasTypeLine = true;
      beforeTypeLine = source.slice(0, at);
      consumed = (source.slice(0, Math.min(end + 1, source.length)).match(/\n/g) || []).length;
      rest = source.slice(Math.min(end + 1, source.length)).split('\n');
    }

    let body = '', cells = [], groups = [], entries = [], faqs = [], fields = [];
    if (type === 'faq') {
      // `faq` — a Q&A accordion: an optional lead (intro/subtitle), then `### <question>` +
      // answer body per item. Structurally the same walk as `timeline` (a `### head` + prose
      // pair), but the essence is a QUESTION not a year. Renders to native <details>/<summary>
      // (zero-JS, accessible). A near-universal WP/Blogger "FAQ accordion" widget (SiteOrigin
      // `.mp-accordion`, Yoast/Rank-Math FAQ block) no other coral expresses. Block carries the
      // Q/A structure; the THEME paints the disclosure chrome. An answer body may lead with a
      // `###### <bold summary>` (h6) — the exact shape live FAQs use for the one-line answer.
      const lead = [];
      let item = null, f2 = false;
      for (let j = 0; j < rest.length; j++) {
        const ln = rest[j];
        if (RE_FENCE.test(ln)) { f2 = !f2; (item ? item.lines : lead).push(ln); continue; }
        const h3 = !f2 && RE_H3.exec(ln);   // RE_H3 rejects `#### `+ so a `###### ` answer-lead stays body
        if (h3) { const h = liftHeading(h3[1].trim()); item = { q: h.text, ids: h.ids, lines: [] }; faqs.push(item); continue; }
        (item ? item.lines : lead).push(ln);
      }
      body = blockOf(lead);
      faqs = faqs.map((e) => ({ q: e.q, ...e.ids, body: blockOf(e.lines) }));
    } else if (type === 'form') {
      // `form` — a contact/inquiry form: an optional lead, then `### <label>` per field. A trailing
      // `{kind}` on the label sets the input type (`{email}` `{tel}` `{textarea}`; default text);
      // `- option` lines in a field's body become <select> options (and imply a select). This coral
      // carries only STRUCTURE (labels + field kinds + options + submit text) — the THEME paints the
      // inputs and submission wiring (action/backend) is a deploy concern, per cutover-structure-
      // before-data. General: any recast contact/inquiry page (no other coral expresses a form).
      //
      // 🔴 `thanks=<path>` — an `action=inbox` form only, opt-in: an ordinary,
      // site-internal page the owner writes and edits like any other, shown after a successful
      // submit instead of the built-in card. Not a field/brace concern (it's a param on the TYPE
      // line, read generically by `parseParams` like `action=`/`submit=`), so nothing here parses
      // it — it is validated (`safeInternalPath`, this file) and wired entirely in Form.astro; see
      // that file's own header note for the full contract.
      //
      // 🩸 2026-09-03 (cold-read findings #9/#10): the brace also carries an explicit `required`
      // (or `required: false`) modifier now — `### Message {textarea required}`, `### Company
      // {required: false}`, `### Email {email, required: false}`. Backwards compatible: a brace
      // with no `required` token parses exactly as before (kind only, `required` left `undefined`
      // so the RENDERER decides the default — see Form.astro's `isRequired`, which defaults
      // `action=inbox`'s message/email fields required and leaves everything else opt-in). Parsed
      // by REMOVING the modifier from the brace text first and reading whatever's left as the kind,
      // rather than splitting on whitespace, because "required: false" is itself two words.
      const lead = [];
      let field = null, f2 = false;
      for (let j = 0; j < rest.length; j++) {
        const ln = rest[j];
        if (RE_FENCE.test(ln)) { f2 = !f2; (field ? field.lines : lead).push(ln); continue; }
        const h3 = !f2 && RE_H3.exec(ln);
        if (h3) { const h = liftHeading(h3[1].trim()); field = { label: h.text, ids: h.ids, lines: [] }; fields.push(field); continue; }
        (field ? field.lines : lead).push(ln);
      }
      body = blockOf(lead);
      fields = fields.map((f) => {
        let label = f.label, kind = 'text', required; // required: undefined = "not stated"
        const km = trailingBraces(label);
        if (km) {
          // The brace and the whitespace before it go; `.trim()` takes that whitespace either way.
          label = label.slice(0, km.index).trim();
          let content = km.inner;
          const reqValue = /required\s*:\s*(true|false)/i.exec(content);
          if (reqValue) {
            required = reqValue[1].toLowerCase() === 'true';
            content = content.slice(0, reqValue.index) + content.slice(reqValue.index + reqValue[0].length);
          } else if (/(^|[\s,])required($|[\s,])/i.test(content)) {
            required = true;
            content = content.replace(/(^|[\s,])required($|[\s,])/i, '$1$2');
          }
          const rest2 = content.replace(/[\s,]+/g, ' ').trim().toLowerCase();
          if (rest2) kind = rest2;
        }
        const options = [];
        for (const ln of f.lines) { const mo = /^-\s+(.+)$/.exec(ln.trim()); if (mo) options.push(mo[1].trim()); }
        if (options.length && kind === 'text') kind = 'select';
        return { label, ...f.ids, kind, options, required };
      });
    } else if (type === 'timeline') {
      // `timeline` — a chronological list: lead intro, then `### <year>` + body per entry.
      // The THEME decides treatment (e.g. year in a left gutter, text in the right column).
      // Block carries structure (year + prose); theme carries the grid/gutter look.
      const lead = [];
      let entry = null, f2 = false;
      for (let j = 0; j < rest.length; j++) {
        const ln = rest[j];
        if (RE_FENCE.test(ln)) { f2 = !f2; if (entry) entry.bare = false; (entry ? entry.lines : lead).push(ln); continue; }
        const h3 = !f2 && RE_H3.exec(ln);
        if (h3) { const h = liftHeading(h3[1].trim()); entry = { year: h.text, ids: h.ids, title: '', lines: [], bare: true }; entries.push(entry); continue; }
        // A `#### <title>` hugging the year line = the entry's TITLE → renders as an <h3> in the
        // prose column while the number stays in the gutter (a numbered step list). OPT-IN:
        // entries without it (the plain year+prose timelines) are byte-unchanged; only settable as the entry's
        // leading line, before any body content.
        // 🩸 `entry.bare` (no body line with content yet) was `!entry.lines.some((l) => l.trim())`,
        // asked again on every line: an entry followed by 20,000 blank lines cost seconds per parse.
        const h4 = !f2 && entry && !entry.title && entry.bare && RE_H4.exec(ln);
        if (h4) { const h = liftHeading(h4[1].trim(), 'titleAnchor'); entry.title = h.text; Object.assign(entry.ids, h.ids); continue; }
        if (entry && ln.trim()) entry.bare = false;
        (entry ? entry.lines : lead).push(ln);
      }
      body = blockOf(lead);
      entries = entries.map((e) => ({ year: e.year, title: e.title || '', ...e.ids, body: blockOf(e.lines) }));
    } else if (type === 'grid' || type === 'gallery' || type === 'carousel') {
      // `gallery` shares grid's cell walk (### title →href [badge] + body). The difference is
      // render-only: a gallery cell is IMAGE-first (the leading `![](src)` in the body floats to
      // the top as a figure, title + caption below). General for cast / archive / portfolio / shop.
      // `carousel` is the SINGLE-ROW sibling of gallery: identical cell walk + image-first cards, but
      // rendered as a horizontal scroll track (slidesToShow via `cols=`) with prev/next arrows —
      // for casts/archives too long for a static grid (the slick-carousel shape).
      const lead = [];
      let cell = null, f2 = false;
      for (let j = 0; j < rest.length; j++) {
        const ln = rest[j];
        if (RE_FENCE.test(ln)) { f2 = !f2; (cell ? cell.lines : lead).push(ln); continue; }
        const h3 = !f2 && RE_H3.exec(ln);
        if (h3) { const h = liftHeading(h3[1]); const ch = splitCellHeading(h.text); cell = { ids: h.ids, icon: ch.icon, emoji: ch.emoji, title: ch.title, href: ch.href, cta: ch.cta, badge: ch.badge, badgeHref: ch.badgeHref, lines: [] }; cells.push(cell); continue; }
        (cell ? cell.lines : lead).push(ln);
      }
      body = blockOf(lead);
      cells = cells.map((c) => ({ ...c.ids, icon: c.icon || '', emoji: c.emoji || '', title: c.title, href: c.href || '', cta: c.cta || '', badge: c.badge || '', badgeHref: c.badgeHref || '', body: blockOf(c.lines) }));
    } else if (type === 'people') {
      // `people` — a roster of humans (or the companies they stand for): portrait, name, the roles
      // they hold, what they do, where to find them. The shape five different pages of one client
      // site were each hand-rolling out of `gallery` + bespoke CSS: collaborating artists by
      // discipline, teaching staff by class, recommended graduates by cohort, talents with their
      // own channels, partner companies as a logo wall. What made it its own coral rather than a
      // gallery variant: a person carries SEVERAL roles at once (a graduate lists four cohorts),
      // and their links are a row of named destinations, not one card-wide href.
      //
      // Depth is INFERRED, not declared, because most rosters are flat and only some are grouped:
      // a section containing any `####` reads `###` as a group heading and `####` as a person;
      // with no `####` anywhere, `###` IS the person. One rule, both shapes read naturally, and
      // an author never has to know which mode they are in.
      const hasSub = rest.some((ln) => !RE_FENCE.test(ln) && RE_H4.test(ln));
      const lead = [];
      let group = null, person = null, f2 = false;
      const pushLine = (ln) => (person ? person.lines : (group ? group.lead : lead)).push(ln);
      const startGroup = (raw) => { const h = liftHeading(raw); group = { title: h.text, ids: h.ids, people: [], lead: [] }; groups.push(group); person = null; };
      const startPerson = (raw) => {
        if (!group) startGroup('');           // flat mode / people before the first `###`
        const h = liftHeading(raw);
        const ch = splitCellHeading(h.text);
        person = { ids: h.ids, title: ch.title, href: ch.href, badge: ch.badge, badgeHref: ch.badgeHref, lines: [] };
        group.people.push(person);
      };
      for (let j = 0; j < rest.length; j++) {
        const ln = rest[j];
        if (RE_FENCE.test(ln)) { f2 = !f2; pushLine(ln); continue; }
        if (!f2) {
          const h3 = RE_H3.exec(ln);
          if (h3) { hasSub ? startGroup(h3[1].trim()) : startPerson(h3[1]); continue; }
          const h4 = RE_H4.exec(ln);
          if (h4) { startPerson(h4[1]); continue; }
        }
        pushLine(ln);
      }
      body = blockOf(lead);
      groups = groups.map((g) => ({
        title: g.title, ...g.ids,
        lead: blockOf(g.lead),
        people: g.people.map((p) => {
          // Two order-free per-person seams, one each, pulled out of the body lines:
          //   `links: Label=https://…, Label=/…`  → the row of named destinations
          //   `tone: dark`                        → this tile carries a light-on-dark mark
          // `tone` exists because a logo wall is not uniform: on the wall this coral was grown
          // for, 3 of 13 marks are white and vanish on the default tile. Luminance is not
          // knowable from CSS, so it is authored — per person, not per section.
          let links = [], tone = '';
          const kept = [];
          for (const ln of p.lines) {
            const ml = /^links:\s*(.+)$/i.exec(ln.trim());
            if (ml) {
              links = ml[1].split(',').map((s) => s.trim()).filter(Boolean).map((pair) => {
                const eq = pair.indexOf('=');
                return eq === -1 ? { label: pair, href: pair } : { label: pair.slice(0, eq).trim(), href: pair.slice(eq + 1).trim() };
              }).filter((l) => l.href);
              continue;
            }
            const mt = /^tone:\s*(\S+)$/i.exec(ln.trim());
            if (mt) { tone = mt[1].toLowerCase(); continue; }
            kept.push(ln);
          }
          return { title: p.title, ...p.ids, href: p.href || '', badge: p.badge || '', badgeHref: p.badgeHref || '', links, tone, body: blockOf(kept) };
        }),
      }));
    } else if (type === 'collection') {
      // Two levels: `### Group` → a category, `#### name →href "badge"` → an item card.
      // Lead (before the first `###`) is the section intro. Mirrors grid's cell walk one essence deeper.
      const lead = [];
      let group = null, item = null, f2 = false;
      for (let j = 0; j < rest.length; j++) {
        const ln = rest[j];
        if (RE_FENCE.test(ln)) { f2 = !f2; (item ? item.lines : (group ? group.lead : lead)).push(ln); continue; }
        if (!f2) {
          const h3 = RE_H3.exec(ln);
          if (h3) { const h = liftHeading(h3[1].trim()); group = { title: h.text, ids: h.ids, items: [], lead: [] }; groups.push(group); item = null; continue; }
          const h4 = RE_H4.exec(ln);
          if (h4 && group) { const h = liftHeading(h4[1]); const ch = splitCellHeading(h.text); item = { ids: h.ids, title: ch.title, href: ch.href, badge: ch.cta, lines: [] }; group.items.push(item); continue; }
        }
        (item ? item.lines : (group ? group.lead : lead)).push(ln);
      }
      body = blockOf(lead);
      groups = groups.map((g) => ({
        title: g.title, ...g.ids,
        // 🩸 `lead` was collected by the walk above and dropped right here, and serializeSite had
        // nothing to write back — so every save through every door deleted a category's intro
        // paragraph. `people`, the other two-level coral, kept its group lead from the day it was
        // written; collection walked the same shape and only ever built half the model.
        lead: blockOf(g.lead),
        items: g.items.map((it) => {
          // pull three optional per-item seams out of the body lines (order-free, one each):
          //   `tags: a, b, c`     → topic pills (mirrors live /oss GitHub topics)
          //   `learn: /href`      → a secondary "Learn more →" link in the meta row
          //   `updated: <text>`   → the "Updated <text>" freshness stamp (mirrors live's repo activity text)
          let tags = [], learn = '', updated = '';
          const kept = [];
          for (const ln of it.lines) {
            const mt = /^tags:\s*(.+)$/i.exec(ln.trim());
            if (mt) { tags = mt[1].split(',').map((s) => s.trim()).filter(Boolean); continue; }
            const ml = /^learn:\s*(\S+)$/i.exec(ln.trim());
            if (ml) { learn = ml[1]; continue; }
            const mu = /^updated:\s*(.+)$/i.exec(ln.trim());
            if (mu) { updated = mu[1].trim(); continue; }
            kept.push(ln);
          }
          return { title: it.title, ...it.ids, href: it.href || '', badge: it.badge || '', tags, learn, updated, body: blockOf(kept) };
        }),
      }));
    } else {
      body = blockOf(rest);
    }
    // blockOf drops only leading empty lines, so the body starts that many lines into `rest`.
    let lead = 0;
    while (lead < rest.length && rest[lead] === '') lead++;

    return {
      id: '',
      title: rs.title, ...rs.ids, type, params, hasTypeLine, body, cells, groups, entries, faqs, fields,
      ...(beforeTypeLine ? { beforeTypeLine } : {}),
      ...(src !== null ? { srcLines: { head: src + rs.head, body: src + rs.head + 1 + consumed + lead } } : {}),
    };
  });

  // Pass 3 — ids. A section's id is its anchor (`#s3-contact`), so it is positional among the
  // sections a visitor SEES. reef#5308: a page-style embed is not one of them — the renderers put
  // its <style>/<link> in <head> and draw no <section> — so it takes no `s<N>` number and the
  // anchors after it read as if it were absent. It still gets an id of its own (`style-<k>`, never
  // printed on the page) because the editors address a section by id to change its source.
  let shown = 0, styles = 0;
  for (const s of sections) {
    const style = isHeadStyleEmbed(s);
    const tail = s.title && (style || hasVisibleSectionTitle(s.title)) ? '-' + slugify(s.title, '') : '';
    s.id = style ? 'style-' + (++styles) + tail : 's' + (++shown) + tail;
  }

  // Which custom heading ids this page takes and which it refuses, for a save to warn about. Present
  // only when some heading asks for one (resolveHeadingIds gives the shape).
  const { taken, refused } = resolveHeadingIds({ sections });
  return { title: meta.title || '', meta, sections, ...(taken.length || refused.length ? { headingIds: { taken, refused } } : {}) };
}

// serializeSite: Site model → raw Markdown. Round-trips parseSite (modulo whitespace normalization,
// the family standard). The claim flag is always present; source key order is preserved.
function serializeSite(site) {
  const meta = Object.assign({}, site.meta);
  if (!(FRONTMATTER_KEY in meta)) meta[FRONTMATTER_KEY] = 'true';
  if (site.title) meta.title = site.title;

  const out = ['---'];
  Object.keys(meta).forEach((k) => {
    const v = meta[k];
    // A multi-line value (nav / footer / announce, held as a "\n"-joined string) must serialize as a
    // YAML literal block scalar — `key: |` + each line re-indented by 2 — or splitFrontmatter reads
    // back only the first line and the structure drifts (round-trip fails, esp. a 3-deep nav). The
    // 2-space re-indent is exactly the common indent splitFrontmatter strips, so parse→serialize is
    // idempotent for any nesting depth.
    if (typeof v === 'string' && v.indexOf('\n') !== -1) {
      out.push(k + ': |');
      v.split('\n').forEach((ln) => out.push(ln === '' ? '' : '  ' + ln));
    } else {
      out.push(k + ': ' + (typeof v === 'string' && UNQUOTED_PAGE_KEYS.includes(k) ? quoteValue(v) : v));
    }
  });
  out.push('---', '');

  (site.sections || []).forEach((s) => {
    out.push('## ' + (s.title || '') + headingIdMark(s.title, s.anchor));
    if (s.hasTypeLine) {
      if (s.beforeTypeLine) out.push({ verbatim: s.beforeTypeLine });
      out.push('%% sitetile: ' + s.type + (s.params ? ' ' + s.params : '') + ' %%');
    }
    if (s.type === 'grid' || s.type === 'gallery' || s.type === 'carousel') {
      if (s.body) out.push(s.body);
      // 🩸 `c.icon` was parsed by splitCellHeading, RENDERED (astro GridCell.astro → lucideSvg) and
      // then not emitted here — so a cell's Lucide shortcode survived until the first save and the
      // icon disappeared off the built page. Icon before emoji, the order splitCellHeading reads them.
      (s.cells || []).forEach((c) => { out.push('### ' + (c.icon ? ':' + c.icon + ': ' : '') + (c.emoji ? c.emoji + ' ' : '') + (c.title || '') + (c.href ? ' →' + c.href : '') + (c.cta ? ' "' + c.cta + '"' : '') + (c.badge ? ' [' + c.badge + (c.badgeHref ? ' →' + c.badgeHref : '') + ']' : '') + headingIdMark(c.title || c.href || c.badge || c.emoji, c.anchor)); if (c.body) out.push(c.body); });
    } else if (s.type === 'people') {
      if (s.body) out.push(s.body);
      // Round-trips the inferred depth: a roster parsed flat has exactly one untitled group, and
      // must serialize back to `###` people — not to a `###`-with-empty-title plus `####` people,
      // which would re-parse as GROUPED and silently change the document's shape on every save.
      const gs = s.groups || [];
      const flat = gs.length === 1 && !gs[0].title;
      gs.forEach((g) => {
        if (!flat) out.push('### ' + (g.title || '') + headingIdMark(g.title, g.anchor));
        if (g.lead) out.push(g.lead);
        (g.people || []).forEach((p) => {
          out.push((flat ? '### ' : '#### ') + (p.title || '') + (p.href ? ' →' + p.href : '') +
            (p.badge ? ' [' + p.badge + (p.badgeHref ? ' →' + p.badgeHref : '') + ']' : '') + headingIdMark(p.title || p.href || p.badge, p.anchor));
          if (p.body) out.push(p.body);
          if (p.links && p.links.length) out.push('links: ' + p.links.map((l) => l.label + '=' + l.href).join(', '));
          if (p.tone) out.push('tone: ' + p.tone);
        });
      });
    } else if (s.type === 'collection') {
      if (s.body) out.push(s.body);
      (s.groups || []).forEach((g) => {
        out.push('### ' + (g.title || '') + headingIdMark(g.title, g.anchor));
        // Between the `###` heading and the first `####` item — the exact position the parser reads
        // it from. Emitted after the items it would re-parse as the LAST item's body, which would
        // change the paragraph's owner on every save instead of deleting it. Mirrors the people arm.
        if (g.lead) out.push(g.lead);
        (g.items || []).forEach((it) => { out.push('#### ' + (it.title || '') + (it.href ? ' →' + it.href : '') + (it.badge ? ' "' + it.badge + '"' : '') + headingIdMark(it.title || it.href || it.badge, it.anchor)); if (it.body) out.push(it.body); if (it.tags && it.tags.length) out.push('tags: ' + it.tags.join(', ')); if (it.learn) out.push('learn: ' + it.learn); if (it.updated) out.push('updated: ' + it.updated); });
      });
    } else if (s.type === 'faq') {
      if (s.body) out.push(s.body);
      (s.faqs || []).forEach((e) => { out.push('### ' + (e.q || '') + headingIdMark(e.q, e.anchor)); if (e.body) out.push(e.body); });
    } else if (s.type === 'form') {
      if (s.body) out.push(s.body);
      (s.fields || []).forEach((f) => {
        // `select` is INFERRED from the field's own `- option` lines (see the parser above), never
        // authored — so it never re-enters the brace, or a round-trip would invent a `{select}` a
        // human never wrote.
        const tokens = [];
        if (f.kind && f.kind !== 'text' && f.kind !== 'select') tokens.push(f.kind);
        if (f.required === true) tokens.push('required');
        else if (f.required === false) tokens.push('required: false');
        const marker = tokens.length ? ' {' + tokens.join(' ') + '}' : '';
        out.push('### ' + (f.label || '') + marker + headingIdMark(f.label, f.anchor));
        (f.options || []).forEach((o) => out.push('- ' + o));
      });
    } else if (s.type === 'timeline') {
      if (s.body) out.push(s.body);
      (s.entries || []).forEach((e) => { out.push('### ' + (e.year || '') + headingIdMark(e.year, e.anchor)); if (e.title) out.push('#### ' + e.title + headingIdMark(e.title, e.titleAnchor)); if (e.body) out.push(e.body); });
    } else if (s.body) {
      out.push(s.body);
    }
    out.push('');
  });

  // 🩸 `.trimEnd()` was `.replace(/\s+$/, '')` — the same set of characters, but unanchored on the
  // left, so every run of whitespace anywhere in the page was re-walked once per character in it:
  // one line holding 40,000 spaces cost seconds on every save.
  // Normalize ordinary blocks as before, but never rewrite the retained author notes.
  let saved = '', pending = '';
  for (const part of out) {
    if (typeof part === 'object') {
      saved += pending.replace(/\n{3,}/g, '\n\n') + part.verbatim;
      pending = '';
    } else {
      pending += part + '\n';
    }
  }
  return (saved + pending.replace(/\n{3,}/g, '\n\n')).trimEnd() + '\n';
}

// isSiteFile: cheap "is this Markdown a sitetile page?" detector via the frontmatter claim flag, so a
// host can route a file (the way tugtile/pagetile claim theirs). Any non-empty value counts.
function isSiteFile(text) {
  const { meta } = splitFrontmatter(String(text || ''));
  return FRONTMATTER_KEY in meta && String(meta[FRONTMATTER_KEY]).trim() !== '';
}

// parseParams: raw param string → map. Bare `cols=3` → {cols:'3'}. Link form `cta="Label"→/href` →
// {cta:{label:'Label', href:'/href'}}. Plain quoted `x="Label"` → {x:'Label'}. Best-effort, for the
// renderer only — round-trip fidelity rides on the raw `params` string, never on this map.
//
// A NAME is a word character followed by word characters and hyphens: `logo-pos=top` is the key
// `logo-pos`. 🩸 It used to be `\w+`, which has no hyphen in it, so the name was read from its last
// hyphen on: `logo-pos=top` set `pos`, the hero read `pm['logo-pos']`, and the documented param did
// nothing on any page while every check stayed quiet. A hyphen BEFORE the first word character is
// not part of the name (`--wide=1` is `wide`), and a hyphen in a VALUE was never in question
// (`align=top-left`).
//
// An ASSIGNMENT is the name, `=` and the value with nothing between them, and a name is
// case-sensitive — `logo-pos = top` and `Logo-Pos=top` do not set `logo-pos` — unlike the
// `Label = /href` items of the nav and footer frontmatter (chrome-links.mjs), where the `=` splits
// an item that `;` has already delimited and may be padded.
function parseParams(raw) {
  const map = {};
  if (!raw) return map;
  // The scan takes each name WHOLE and only then looks for its `=`, so a name with no `=` after it
  // is passed once and the scan never resumes inside it. 🩸 Read as `\b(\w[\w-]*)=`, a long
  // `a-b-c-…` with no `=` is re-read from every hyphen — quadratic in the word, on a line any page
  // author can type. A value ends at a space, the end, or a closing quote.
  const re = /\b(\w[\w-]*)(?:=("[^"]*"(?:→\S+)?|\S+))?/g;
  let m;
  while ((m = re.exec(raw))) {
    if (m[2] === undefined) continue;
    const key = m[1]; const val = m[2];
    if (val.charAt(0) === '"') {
      const lm = /^"([^"]*)"(?:→(\S+))?$/.exec(val);
      if (lm) map[key] = lm[2] !== undefined ? { label: lm[1], href: lm[2] } : lm[1];
      else map[key] = val;
    } else map[key] = val;
  }
  // bare boolean flags (a word NOT used as a `key=…`): `ordered`, `wide`, … → true.
  // 🩸 Scan with the quoted values BLANKED OUT: a label such as `button="Go wide now"` used to read
  // `wide` (and `now`, `Go`) out of the quotes and set them as flags — a CTA's wording could switch a
  // layout on. The `key=` re-check below reads the same blanked string, so `wide="…"` still counts.
  const bare = raw.replace(/"[^"]*"(?:→\S+)?/g, (q) => ' '.repeat(q.length));
  // Every whole word written as a `key=` (space allowed before the `=`), read once. 🩸 This used to
  // build `new RegExp('\\b' + word + '\\s*=')` per bare word and run it over the whole line: quadratic
  // in the number of words, and a single word of about 33,000 letters made a pattern too large to
  // compile — a SyntaxError that failed the whole page's render.
  // The same whole-name scan as above, so `pos` beside `logo-pos = top` is still its own word.
  const keyed = new Set();
  let km; const kre = /\b(\w[\w-]*)(\s*=)?/g;
  while ((km = kre.exec(bare))) if (km[2] !== undefined) keyed.add(km[1]);
  let bm; const bre = /(?:^|\s)([a-zA-Z]\w*)(?=\s|$)/g;
  while ((bm = bre.exec(bare))) {
    const w = bm[1];
    if (!(w in map) && !keyed.has(w)) map[w] = true;
  }
  return map;
}

// ── Reference HTML renderer (zero-dep, pure) ──────────────────────────────────────────────────
// TODO(feelreef seam): the production path wraps each section in an Astro component (per-type layout
// + design tokens + View Transitions). This function is the framework-free reference render — proves
// the model is complete and is the fallback/SSR-of-record. Inline markdown goes through cssmd.

function escAttr(s) { return escHtml(s).replace(/"/g, '&quot;'); }

// Attribute-safe a value that cssmd ALREADY entity-escaped (&<> done) — only quotes remain.
function attrq(s) { return String(s == null ? '' : s).replace(/"/g, '&quot;'); }

// A destination MAY already carry HTML entities by the time any of the functions below see it
// (an author who typed `&amp;` literally, or a stash-restored value — see inlineHtml). Decode
// them ONCE, before either the scheme check or the final escape runs, so both act on the same,
// real string: checking the DECODED form catches an entity-obfuscated scheme (`javascript&#58;`
// decodes to a real colon); escaping the DECODED form exactly once avoids turning an author's
// already-correct `&amp;` into `&amp;amp;` (round 2, P2-1). Decoding twice would be wrong the
// other way (a literal `&amp;lt;` some author actually meant to display would unwrap to `<`), so
// every caller below decodes exactly once, right before it validates or escapes.
// round 3, R2-P2-1: `String.fromCodePoint` throws RangeError for any code point above 0x10FFFF
// (and for a lone surrogate half) — an out-of-range or malformed numeric entity must never turn
// into a render-time crash. `safeCodePoint` returns null for anything it cannot decode, and every
// replace callback below falls back to `m` (the original entity text, left as-is) rather than
// letting the exception escape — an undecodable entity cannot become a colon, so leaving it alone
// does not weaken the scheme check. The outer try/catch is defense in depth: ANY exception here
// degrades to the raw, un-decoded string rather than throwing out of the caller.
function safeCodePoint(n) {
  if (!Number.isFinite(n) || n < 0 || n > 0x10FFFF) return null;
  if (n >= 0xD800 && n <= 0xDFFF) return null; // lone surrogate half — not a valid scalar value
  // round 4 (R3-P3-6): a C0 control other than tab/LF/CR (notably NUL, `&#0;`) used to decode to
  // a literal control byte in the output stream — inert in a browser today (the tokenizer maps
  // U+0000 in an attribute value to U+FFFD) but not something this file should ever emit, since a
  // downstream minifier or proxy that STRIPS rather than replaces a NUL can turn `java\0script:`
  // back into a live scheme. Reject rather than pass through — the caller's `?? m` fallback then
  // leaves the original entity text alone, same as any other undecodable entity.
  if (n < 0x20 && n !== 0x09 && n !== 0x0A && n !== 0x0D) return null;
  try { return String.fromCodePoint(n); } catch { return null; }
}
function decodeEntitiesOnce(s) {
  const raw = String(s == null ? '' : s);
  try {
    return raw
      .replace(/&#x([0-9a-fA-F]+);?/g, (m, h) => safeCodePoint(parseInt(h, 16)) ?? m)
      .replace(/&#(\d+);?/g, (m, d) => safeCodePoint(parseInt(d, 10)) ?? m)
      .replace(/&(amp|lt|gt|quot|apos);/g, (m, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e]));
  } catch {
    return raw;
  }
}

// isSafeHref: true if `dest` may become a live `href`/`src`. Asks the URL parser, never a prefix
// test — resolving against a fixed base is what catches "java\nscript:" and a leading space, both
// of which defeat a naive startsWith even lowercased and both still parse to javascript:. `dest`
// is entity-decoded once (see decodeEntitiesOnce) before the scheme check, so an entity-obfuscated
// scheme (`javascript&#58;alert(1)`) is caught by the check itself rather than relying on escaping
// alone. Allowlist (round 2, P1-2): http(s), mailto, tel, sms, ftp(s) — the real schemes ordinary
// site content uses (a `tel:` contact link, an `ftp:` download) — and scheme-less destinations
// (relative paths, `#fragment`). Everything else (notably `javascript:`, `data:`, `vbscript:`) is
// unsafe and the caller renders the destination as plain text instead. `data:` is NEVER safe here
// even for an otherwise-image-shaped value — see isSafeImageSrc for the one place `data:` is ever
// allowed, and only for images, and only for a fixed set of raster MIME types.
const SAFE_HREF_BASE = 'http://sitetile.invalid/';
const SAFE_HREF_SCHEMES = new Set(['http:', 'https:', 'mailto:', 'tel:', 'sms:', 'ftp:', 'ftps:']);

// A disallowed destination degrades to plain text everywhere in this file (never a live link/img
// left silently blank) — but nothing told the AUTHOR that. `_dropWarnings` is a build-time-only
// diagnostic queue: renderSiteToHtml (the page-level entry point — every render in this file
// funnels through isSafeHref/isSafeImageSrc, and both call `record` exactly once per rejected
// destination, so this is the ONE place that needs to know) stamps each with the page it happened
// on and hands the batch to `takeDropWarnings` for whatever calls render to log. There is no
// existing warning channel in this module (grepped) — this is additive and does not change any
// existing function's return shape, so no caller of isSafeHref/isSafeImageSrc/renderSiteToHtml
// needs to change to keep working; a caller that wants the diagnostics opts in by calling
// takeDropWarnings() after render.
const _dropWarnings = [];
function recordDrop(rawDest, schemeOverride) {
  let scheme = '(unparseable)';
  if (schemeOverride) scheme = schemeOverride;
  // Named for what refused it: such a value resolves to an allowed scheme, and reporting that
  // scheme would tell the author nothing about why the destination was dropped.
  else if (RE_DEST_CONTROL.test(decodeEntitiesOnce(rawDest))) scheme = '(control character)';
  else try { scheme = new URL(decodeEntitiesOnce(rawDest), SAFE_HREF_BASE).protocol || '(none)'; } catch { /* keep '(unparseable)' */ }
  _dropWarnings.push({ scheme, dest: String(rawDest == null ? '' : rawDest) });
}
// A destination that carries a C0 control character (U+0000–U+001F) or DEL (U+007F) is refused
// outright, whatever it would resolve to. 🩸 The URL parser is the wrong witness for these: it
// REMOVES tab/LF/CR, trims leading and trailing controls and percent-encodes the rest before it
// answers, so the scheme check passed on a string the parser had quietly cleaned — while every
// caller went on to write the ORIGINAL string, controls included. In an `href`/`src` attribute
// that is inert. Inside a CSS string it is not: CSS reads a form feed (U+000C) as a line break,
// a raw line break ends a quoted string, and `bg="/a.png<U+000C>);position:fixed;inset:0;…"`
// closed the hero's `url("…")` and opened declarations of its own in that element's inline
// style — the full-viewport overlay cssUrlString was written to stop, through the one newline
// it did not escape. An address a browser would have to repair before using is not one this
// file needs to emit, so the gate refuses it here, once, for every sink: the destination
// degrades to plain text (or to no image) like any other refused one and is reported the same
// way. Checked on the entity-decoded value, the string a caller writes; `safeCodePoint` already
// keeps an entity from decoding to a C0 control other than tab/LF/CR, and those three are
// refused here with the rest.
const RE_DEST_CONTROL = /[\u0000-\u001f\u007f]/;
// The first control character RE_DEST_CONTROL refuses in `dest`, as `U+XXXX`, read the way the gate
// reads it (entity-decoded once); null when there is none. For a host that tells an author WHY a
// destination was refused (cardtile's save): a control character is not a scheme, and saying it
// was would point the author at the wrong part of the address.
function destControlCharacter(dest) {
  const m = RE_DEST_CONTROL.exec(decodeEntitiesOnce(dest));
  return m ? `U+${m[0].charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}` : null;
}
// hrefAllowed: the policy itself, with no side effect — isSafeHref is this plus the drop record. A
// host that renders outside a site build (cardtile's Card Worker) asks THIS, so the one allowlist is
// shared without the build-time queue growing for the life of a Worker isolate.
function hrefAllowed(dest) {
  const raw = decodeEntitiesOnce(dest);
  if (raw === '') return true;
  if (RE_DEST_CONTROL.test(raw)) return false;
  try { return SAFE_HREF_SCHEMES.has(new URL(raw, SAFE_HREF_BASE).protocol); } catch { return false; }
}
function isSafeHref(dest) {
  const ok = hrefAllowed(dest);
  if (!ok) recordDrop(dest);
  return ok;
}

// isSafeImageSrc: the `isSafeHref` allowlist, PLUS `data:` for a fixed set of raster image MIME
// types ONLY (round 2, P1-2) — real recast content (Wix/Blogger imports) embeds photos this way,
// and unlike `<a href>`, an `<img>`/`<video>` `src` is not a script-execution context in any
// current browser. `image/svg+xml` is deliberately excluded (an SVG can carry its own `<script>`)
// — this is an allowlist of raster formats, not "any data: URI whose MIME starts with image/".
// Never used for `href` — an anchor never gets the `data:` exception, only src does.
const SAFE_IMAGE_DATA_RE = /^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,/i;
// imageSrcAllowed: isSafeImageSrc's policy with no side effect (see hrefAllowed).
function imageSrcAllowed(dest) {
  const raw = decodeEntitiesOnce(dest);
  if (raw === '') return true;
  // Before the `data:` exception, which would otherwise admit a control character on its own.
  if (RE_DEST_CONTROL.test(raw)) return false;
  // A leading space is all a URL parser still trims from what is left (the controls it also
  // trims or removes were refused on the line above).
  const stripped = raw.replace(/^ +/, '');
  if (SAFE_IMAGE_DATA_RE.test(stripped)) return true;
  return hrefAllowed(raw);
}
function isSafeImageSrc(dest) {
  const ok = imageSrcAllowed(dest);
  if (!ok) recordDrop(decodeEntitiesOnce(dest));
  return ok;
}

// safeHref / safeSrc — the Astro layer's front door to this file's ONE allowlist policy (round 3,
// Astro consumers). The Astro components build `href=`/`src=` bindings directly in JSX-like
// template expressions rather than through an HTML-string emitter, so they cannot call `escAttr`
// or branch on an internal `Ok` flag the way this file's own renderer does — but they CAN call a
// plain function and use its return value as the presence check. Each returns the entity-decoded,
// validated destination (Astro attribute-escapes it on output, same job `escAttr` does here) when
// the corresponding `isSafe*` check admits it, or `null` when it does not — so a component does
// `{safeHref(x) ? <a href={safeHref(x)}>…</a> : <span>…</span>}`, the same degrade-to-plain-text
// shape every emitter in this file already uses, and gets a drop recorded in the same diagnostics
// queue for free (isSafeHref/isSafeImageSrc call recordDrop internally). `null` (not `''`) so a
// component's own `href && …` truthy check treats "disallowed" the same as "absent".
function safeHref(dest) {
  if (dest == null || dest === '') return null;
  return isSafeHref(dest) ? decodeEntitiesOnce(dest) : null;
}
function safeSrc(dest) {
  if (dest == null || dest === '') return null;
  return isSafeImageSrc(dest) ? decodeEntitiesOnce(dest) : null;
}

// isSafeInternalPath / safeInternalPath — a STRICTER sibling of isSafeHref/safeHref, same family
// (same entity-decode step, same drop-warning queue via recordDrop), for a destination that must
// stay ON THIS SITE rather than merely off a live script scheme. The form coral's `thanks=` names
// a page the site's own build serves, so isSafeHref's scheme allowlist is the wrong tool here —
// `https://example.test/x` is itself scheme-allowed by that policy (an ordinary link may point
// off-site) and is exactly the value this one must refuse. Same backslash normalisation as
// `linkKind` (round 3): a browser resolves `\` exactly like `/`, so `/\evil.example` is a
// network-path reference wearing one slash, not two — a plain `startsWith('//')` test alone
// would not see it, and the value would resolve off this site.
//
// Same control-character stripping as `isSafeImageSrc` above (adversarial review, round 1,
// R1-P1-1): a URL parser drops ASCII tab/LF/CR from anywhere in a value before it resolves
// anything, so their presence in the raw string can hide a `//` that the parser WILL see — this
// keeps that gate and this one looking at the same thing. This gate is still a DIAGNOSTIC one on
// the raw, as-written string, though, not the enforced boundary: the value this validates goes on
// to be re-validated at the actual redirect boundary in shop-function-template.js, whose own
// comment explains why a RESULT-side check lives there rather than every normalisation rule a
// URL parser has being chased here (a leading single-dot path segment removed by a parser before
// it resolves is one this gate still cannot see, by construction).
//
// A `..` segment is rejected on the raw, pre-normalisation path (before
// `?`/`#`) rather than left to a resolver to quietly walk away — an author who wrote `/a/../b`
// gets refused, not silently rewritten to `/b`.
const RE_DOTDOT_SEGMENT = /(^|\/)\.\.(?:\/|$)/;
function isSafeInternalPath(dest) {
  // The family's control-character rule (RE_DEST_CONTROL): refused, so nothing is left to strip.
  if (RE_DEST_CONTROL.test(decodeEntitiesOnce(dest))) { recordDrop(dest); return false; }
  const raw = decodeEntitiesOnce(dest).replace(/\\/g, '/');
  if (raw === '' || !raw.startsWith('/') || raw.startsWith('//')) { recordDrop(dest); return false; }
  if (RE_DOTDOT_SEGMENT.test(raw.split(/[?#]/, 1)[0])) { recordDrop(dest); return false; }
  return true;
}
function safeInternalPath(dest) {
  if (dest == null || dest === '') return null;
  return isSafeInternalPath(dest) ? decodeEntitiesOnce(dest) : null;
}

// round 4 (R3-P3-3): this file's OWN href/src emitters below used to escAttr() the RAW,
// undecoded destination even after isSafeHref/isSafeImageSrc had already decoded it once to
// validate the scheme — while safeHref()/safeSrc() (above) hand the Astro layer the DECODED
// string, which Astro then attribute-escapes on output. Same input, two different resolved
// URLs depending on which renderer built the page (`/a&#58;b` → this file emitted the raw
// `&amp;#58;b`, Astro emitted the decoded `/a:b`) — never a security defect either direction
// (the raw form is always the LESS decoded one, so it can never carry a colon the validated
// form lacked), but a parity divergence `site-core-roundtrip.test.mjs` exists to catch. Every
// caller below that emits an already-gated href/src now decodes once — the same decode
// isSafeHref/isSafeImageSrc already performed — before escaping, so both renderers agree.
function escHrefAttr(dest) { return escAttr(decodeEntitiesOnce(dest)); }

// A link that leaves the site opens in a new tab, in every block and in both renderers (emit/*.mjs
// imports outwardAttrs). It leaves when a browser would open an http(s) address on another host than
// the site's own, `www.` or not. The host is known only where a build names it (setSiteAddress, which
// astro/src/lib/outward.mjs calls); without one, every address written in full leaves. Pass isOutward
// and outwardAttrs the DECODED destination, the one the href carries; hrefAttrs takes an
// already-gated author destination and writes both.
// An address is read as a page of the site reads it, scheme included: on an https page `https:a` is
// the path `a` and `http:a` is another host, on an http page the other way round.
const RELATIVE_HOST = new URL(SAFE_HREF_BASE).hostname;
const bareHost = (host) => host.replace(/^www\./, '');
let siteHost = '';
let siteScheme = 'https:';
function setSiteAddress(address) {
  siteHost = '';
  siteScheme = 'https:';
  try {
    const url = new URL(address);
    siteHost = bareHost(url.hostname);
    if (url.protocol === 'http:') siteScheme = 'http:';
  } catch { /* no address: no host of its own */ }
  // what astro.config.mjs builds under when it is given no address: a stand-in, never the site's own
  if (siteHost === 'example.com') siteHost = '';
}
function readAddress(href) {
  try { return new URL(href || '', siteScheme + '//' + RELATIVE_HOST + '/'); } catch { return null; }
}
// The host an address names, without `www.`; '' for one that names none (a path, `mailto:`).
function hostOf(href) {
  const url = readAddress(href);
  return !url || url.hostname === RELATIVE_HOST ? '' : bareHost(url.hostname);
}
function isOutward(href) {
  const host = hostOf(href);
  return host !== '' && host !== siteHost && /^https?:$/.test(readAddress(href).protocol);
}
function outwardAttrs(href) { return isOutward(href) ? targetAttrs('external') : ''; }
function hrefAttrs(dest) {
  const href = decodeEntitiesOnce(dest);
  return ' href="' + escAttr(href) + '"' + outwardAttrs(href);
}
// The arrow beside such a link: up-right when it leaves the site.
function hrefArrow(dest, size) { return arrowSvg(isOutward(decodeEntitiesOnce(dest)) ? 'up-right' : 'right', size); }

// round 5 (R4-P3-6): a scheme-gated `bg=`/background destination still reached CSS as an
// UNQUOTED `url(…)` token — `escAttr` only makes the value safe as an *HTML attribute*, it does
// nothing for the *CSS* grammar nested inside that attribute, and an unquoted `url()` token has
// no way to escape a `)` or `;` at all: `/a.png);position:fixed;inset:0;…` closes the url() and
// the declaration early, then opens arbitrary new declarations in the same inline style — a
// full-viewport defacement/clickjacking primitive from a page parameter, with no script involved.
// Fix: never emit an unquoted url() for an author-controlled destination. Quote it, and CSS-escape
// ONLY the two characters a quoted CSS string treats specially (backslash, then the quote itself —
// order matters: escaping backslash first stops the quote-escape's inserted backslash from being
// re-escaped) plus a raw line break (illegal inside a CSS string; escaped to the CSS char escape
// `\A` so it can never terminate the string early). Every other byte — `)`, `;`, whitespace — is
// inert once inside the quotes, so nothing after this string can start a new declaration. The
// *HTML* attribute escaping (escAttr, applied by every caller after this) still runs on top and
// is unaffected: a browser decodes HTML entities in an attribute value BEFORE handing it to the
// CSS parser, so `&quot;` round-trips back to `"` first and the CSS parser sees exactly the
// quoted string built here.
//
// 🩸 "A raw line break" was written as CR and LF. CSS has a third: a form feed (U+000C) is turned
// into a line feed before tokenizing, so it ended the string exactly as the other two would have
// (see RE_DEST_CONTROL — the gate now refuses such a destination before it gets here). This
// function no longer keeps a list of which controls CSS happens to treat specially: every C0
// control and DEL is written as its own CSS hex escape (a line feed is still `\A `), so the
// string holds for any caller, gated or not. A value without one is written exactly as before.
function cssUrlString(u) {
  return String(u == null ? '' : u)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/[\u0000-\u001f\u007f]/g, (c) => '\\' + c.charCodeAt(0).toString(16).toUpperCase() + ' ');
}

// A markdown image whose src is a VIDEO file (`![](…/clip.mp4)`) renders a real <video>, not a broken
// <img>. Markdown has no video literal, and sitetile refuses raw-HTML islands (bodyHtml escapes them),
// so this IS the platform's video primitive — the src extension is the signal. Needed by Wix/Blogger
// recasts whose showcase posts embed an in-body <video> (a portfolio post where the clip IS the content).
const RE_VIDEO_SRC = /\.(mp4|webm|mov|m4v|ogv)(?:$|[?#])/i;
// One <img> — zero-JS, lazy, responsive (sized by .st-img CSS + reef tokens). alt/src are already
// cssmd-escaped (&<> done) by the time we build this, so only quote-escape. A video src yields
// <video controls> instead (poster carried via the alt slot: `![poster-url](clip.mp4)` if present).
//
// 🩸 round 2, P1-1/P2-2: `inlineHtml`'s OWN markdown-image and wikilink call sites scheme-check
// before ever reaching here, but `heroParts`' multi-image extraction and `firstImage` (grid
// image-cards, gallery, carousel, people figures) build `{alt,src}` straight off a markdown regex
// and call this directly — a `javascript:`/`data:` src reached a live `<img src>`/`<video src>`
// through those, unvalidated. Gated here too so no caller of `imgTag` can bypass the policy by
// existing; a disallowed src renders nothing (empty string) rather than risk re-escaping an `alt`
// whose escaping state varies by caller (some already cssmd-escaped, some raw markdown text).
// `size` ({ width, height }): the picture's real size, where the caller knows it.
function imgTag(alt, src, size) {
  if (!isSafeImageSrc(src)) return '';
  // round 5 (R4-P3-3): every OTHER already-gated href/src emitter in this file switched to
  // escHrefAttr (decode-once, THEN escape) so this renderer would agree byte-for-byte with the
  // Astro layer's safeSrc()-fed templates — imgTag was the one left behind, still escaping the
  // RAW (undecoded) src even though isSafeImageSrc just decoded it once to validate the scheme.
  // Not a security defect either direction (the raw form is always the LESS decoded one, so it
  // can never carry a colon the validated form lacked), but it is a real divergence
  // (`/a&#58;b.png` rendered as literal `&amp;#58;b.png` here, `/a:b.png` on the Astro side).
  if (RE_VIDEO_SRC.test(String(src || ''))) {
    const hasPoster = alt && /^https?:\/\/|^\//.test(alt);
    const poster = hasPoster ? ' poster="' + attrq(alt) + '"' : '';
    // A video that HAS a poster needs nothing from the network until someone presses play: the
    // poster already carries the visual, and `metadata` only buys a duration this markup never
    // shows. Measured on a 198-video portfolio: `metadata` cost 202 extra requests and ~11s to
    // settle, for nothing a reader could see. Without a poster, `metadata` still earns its keep —
    // it is what gives the player a first frame instead of a black rectangle.
    const preload = hasPoster ? 'none' : 'metadata';
    return '<video class="st-video" src="' + escHrefAttr(src) + '"' + poster + ' controls playsinline preload="' + preload + '"></video>';
  }
  return '<img class="st-img" src="' + escHrefAttr(src) + '" alt="' + attrq(alt) + '"' + (size ? ' width="' + size.width + '" height="' + size.height + '"' : '') + ' loading="lazy" decoding="async">';
}

// A code SPAN's [start, end) byte range in a RAW (unescaped) fragment — the same delimiter rule
// cssmd's markCode() uses (a backtick not preceded by an unescaped backslash, opening a run of 1+
// non-backtick, non-newline characters, closed by another backtick). Computed here, on raw text, so
// escapeInline() below can treat a code span's content as OPAQUE to comment-stripping (issue #496
// P2-02): an inline `` `<!-- x -->` `` must keep showing its comment markers — they are code, not a
// comment — because the code path that decides that (this file) runs BEFORE markCode ever re-finds
// the same backticks in the escaped output and wraps them.
const RE_CODE_SPAN = /(?<!\\)`[^`\n]+`/g;
// The finished span markCode builds from one of those ranges (prefix 'st'): two hidden marker spans
// around escaped, `<`-free content. inlineHtml lifts these out before its promotion passes (tile#267).
const CODE_SPAN_HTML = /<span class="st-code"><span class="st-mk">`<\/span>[^<]*<span class="st-mk">`<\/span><\/span>/g;
function codeSpanRanges(s) {
  const ranges = [];
  RE_CODE_SPAN.lastIndex = 0;
  let m;
  while ((m = RE_CODE_SPAN.exec(s))) ranges.push([m.index, m.index + m[0].length]);
  return ranges;
}

// Where an already-open HTML comment ends: the first `-->` or the HTML spec's alternative closer
// `--!>` (P3-05), WHICHEVER COMES FIRST — one forward scan, not two independent full-suffix scans.
//
// R2-P1-01 (PR #28 review round 2): the code this replaced ran `s.indexOf('-->', i+4)` AND
// `s.indexOf('--!>', i+4)` for every comment and took whichever won. `indexOf` is bounded by the
// REST OF THE STRING, not by the comment — so on any real document (essentially every one: they
// don't contain `--!>`) the `bang` search alone pays a full scan to end-of-input at every single
// comment, i.e. O(comments × document length). Measured: 1 MiB of 131,072 well-formed
// `<!--a-->` comments went from ~1ms to 5min53s.
//
// LINEAR instead: `indexOf('--', k)` finds the next CANDIDATE, we check the ≤2 characters after it,
// and on a miss resume from `d + 1` — never re-examining a character `indexOf` has already ruled out.
// Each call's scan region starts strictly after the previous call's match, so the calls from one
// `from` position partition `s.slice(from)` without overlap: total work across all of them is
// O(n - from), the same bound a single indexOf call has, not multiplied by how many times this
// terminator-finder is invoked over the whole document.
//
// Returns -1, not `n`, when no closer exists in `s.slice(from)` (PR #28 review round 3, R3-P3-04 /
// point 3 of the round-3 design): an unterminated comment is no longer "consumes to end of input" —
// the caller now treats -1 as "leave this `<!--` as literal text" (see escapeInline below). -1 is
// also what makes that decision cheap to CACHE: since every caller of this function only ever grows
// `from` across a single left-to-right scan, one -1 result means every later call in that same scan
// would also return -1 — the caller can skip re-scanning entirely once it has seen one.
function commentTerminatorEnd(s, from, n) {
  let k = from;
  for (;;) {
    const d = s.indexOf('--', k);
    if (d < 0) return -1;                                         // unterminated: no closer anywhere
    if (s.charCodeAt(d + 2) === 62 /* > */) return d + 3;          // '-->'
    if (s.charCodeAt(d + 2) === 33 /* ! */ && s.charCodeAt(d + 3) === 62 /* > */) return d + 4; // '--!>'
    k = d + 1;
  }
}

// Escape a raw inline-markdown FRAGMENT for HTML text content — same three entities escHtml always
// escapes (& < >) — and, unless the caller opts out (`stripComments: false`; the one caller that does
// is bodyHtml()'s 4-space-indented-paragraph case, P2-04 below), consume an HTML comment (`<!-- … -->`
// or the alternative closer `--!>`, issue #496 / P3-05) as ITS OWN TOKEN, emitting nothing for it, in
// the SAME left-to-right pass that decides what a bare `<` becomes. A code span (see codeSpanRanges
// above) is skipped over verbatim — plain-escaped like the rest, comment markers included — before
// this pass ever gets to apply its own rules to it: P2-02.
//
// PR #28 review round 3: this is now the ONLY place an inline (i.e. mid-text, not line-initial —
// see bodyHtml()'s own block-level comment recognition for that case) comment is ever consumed.
// Rounds 1-2 also ran a document-wide TEXTUAL pre-pass ahead of block-splitting
// (removeDocumentComments()) so a comment spanning a blank line / list run / heading→paragraph
// boundary would be removed as one span before the block parser ever cut it in two — but that pre-pass
// and the block parser were two SEPARATE opinions about where a fence/heading/code-span/list-item
// starts and ends, and round 3 found three ways they could disagree (R3-P2-01/02/03: a pre-pass
// deletion changing what the block parser sees as a fence, a heading, or a code span's newline-joined
// content). The fix removes the disagreement by removing the SECOND OPINION: there is no document-wide
// pre-pass any more. A comment either starts at a block boundary (bodyHtml's own line-by-line loop
// recognises that, see the top of that function) or it doesn't — and if it doesn't, this function,
// running on the ALREADY-BLOCK-SPLIT (and, for a paragraph, already soft-line-joined) fragment, is the
// one and only place that decides what happens to it. A comment spanning a paragraph's own soft line
// break (an ordinary multi-line paragraph in the source) is handled here for free, because bodyHtml
// joins the paragraph's lines into one fragment BEFORE calling inlineHtml() → escapeInline() — the
// same join that makes a code span's delimiters survive a source newline (R3-P2-01) does the same for
// a comment's.
//
// `inTag` still guards the round-1 case: `<sm<!-- -->all>` must never let its comment splice "sm" and
// "all>" into a live `<small>` — the `<` of `<sm` is escaped to `&lt;` (because "sm" isn't immediately
// followed by `>`) two characters before the comment at index 3 is even reached, `inTag` remembers
// that this run already failed to be a clean tag, and the `<!--` that follows is escaped one character
// at a time like any other dead half-tag, exactly as a build with no comment logic at all would.
//
// R3, point 3 of the round-3 design (a policy change from rounds 1-2, and from R3-P3-04's own
// complaint: "an unterminated `<!--` deletes the rest of the page" is hostile to ordinary site
// ownership): an UNTERMINATED `<!--` — no `-->`/`--!>` anywhere in THIS fragment — is no longer
// consumed at all. It is left as literal, escaped text: nothing disappears silently, and the author
// sees exactly what to fix. commentTerminatorEnd() signals this by returning -1 instead of running to
// `n`; on -1 this function just falls through to the ordinary "bare `<`" branch below.
//
// LINEAR, still: one forward pass, one index `i` that only ever increases. A genuine comment-open
// costs at most one commentTerminatorEnd() call PER DISTINCT "no closer anywhere from here on" verdict
// — `noCloser` caches that verdict the first time it's reached (see commentTerminatorEnd's own comment:
// every later call in this same left-to-right scan starts at a HIGHER `from`, i.e. a SUBSET of a region
// already proven empty, so it can only agree). Without the cache, an input built to have many comment
// opens and no closer anywhere (`<!--`.repeat(N), or an `inTag`-resetting shape like `<!--x>`.repeat(N)
// where a real `>` periodically re-arms the `!inTag` check) would call commentTerminatorEnd — itself an
// O(remaining length) scan — at EVERY open, which is exactly R2-P1-01's quadratic shape one level up.
//
// AUTHOR TEXT IS SHOWN AS TYPED, entities included (tile#267 asked whether this is intended; it is).
// `&` is escaped like `<` and `>`, so an authored `&amp;` renders as the visible text `&amp;`, and
// `&lt;b&gt;` as `&lt;b&gt;`, never as `&` or `<b>`. This is the same contract as every other
// authored tag: escaped to visible text, with only the attribute-free <small>/<br> re-emitted (see
// inlineHtml). It is what lets a page write ABOUT HTML, and it keeps the page's text equal to the
// source minus hidden markers, which the editor's highlighter and the blog excerpt both rely on.
// The one exception is deliberate and narrow: a link/image DESTINATION is decoded once before it is
// re-escaped (round 2, P2-1 in inlineHtml), because a URL is not text a reader sees and an imported
// `?a=1&amp;b=2` must still request the right address. Do not decode entities here: that would turn
// `&lt;script&gt;` in a page that documents HTML into the text `<script>` and change every page
// written that way. (cssmd's header line "escaping is idempotent for the entities we emit" is not
// true of escHtml: `&amp;` → `&amp;amp;`. The behaviour, not that sentence, is the contract.)
function escapeInline(text, opts) {
  const s = String(text == null ? '' : text);
  if (opts && opts.stripComments === false) return escHtml(s);   // P2-04: indented paragraph, verbatim
  return commentPass(s, escHtml);
}
// The fragment as escapeInline reads it, comments taken out, nothing escaped: the Markdown a reader
// is shown. For a fragment examined or moved without being rendered (cellHeading). The same walk,
// so what it takes out is exactly what inlineHtml drops.
function withoutInlineComments(text) {
  return commentPass(String(text == null ? '' : text), (t) => t);
}
// escapeInline's walk: `esc` is applied to every run of text it keeps, and to a bare `<` / `>`.
function commentPass(s, esc) {
  const n = s.length;
  const ranges = codeSpanRanges(s);
  let ri = 0;
  let out = '', start = 0, i = 0, inTag = false, noCloser = false;
  while (i < n) {
    while (ri < ranges.length && ranges[ri][1] <= i) ri++;              // drop ranges already behind us
    if (ri < ranges.length && i >= ranges[ri][0] && i < ranges[ri][1]) { // inside a code span: verbatim
      out += esc(s.slice(start, i));
      const end = ranges[ri][1];
      out += esc(s.slice(i, end));
      i = end; start = i; inTag = false;
      continue;
    }
    const c = s.charCodeAt(i);
    if (c === 60 /* < */) {
      if (!inTag && s.startsWith('!--', i + 1)) {
        // Comment-start-state's "abrupt closing of an empty comment": `<!-->`, or any run of extra
        // dashes before the `>` (`<!--->`, `<!---->`, …), closes immediately per the HTML spec — it
        // must NOT fall through to the unterminated rule below (P3-05's sibling: an existing test
        // relies on content AFTER a `<!-->` still rendering).
        let j = i + 4;
        while (s[j] === '-') j++;
        if (s[j] === '>') {
          out += esc(s.slice(start, i));
          i = j + 1; start = i;
          continue;
        }
        if (!noCloser) {
          const end = commentTerminatorEnd(s, i + 4, n);
          if (end !== -1) {
            out += esc(s.slice(start, i));
            i = end; start = i;
            continue;
          }
          noCloser = true;   // R3 point 3: no closer anywhere from here on — fall through, stays literal
        }
        // unterminated: `<` is just a bare `<`, escaped like any other — nothing consumed as a comment
      }
      out += esc(s.slice(start, i)) + esc('<');
      inTag = true; i++; start = i; continue;
    }
    if (c === 62 /* > */) {
      out += esc(s.slice(start, i)) + esc('>');
      inTag = false; i++; start = i; continue;
    }
    i++;
  }
  return out + esc(s.slice(start));
}

// ── a bare web address in prose ────────────────────────────────────────────────────────────────────
// ONE rule for where an address written straight into text starts and ends, for every reader of it:
// the body autolink below (reef#5153) and the blog excerpt, which drops addresses (astro/src/lib/blog.mjs
// imports both from here; it is where this rule was first written).
// The run is RFC 3986's characters, plus (reef#5153 round 2):
//   - a LETTER, MARK or DIGIT outside ASCII: a path as a browser's address bar shows it
//     (`…/wiki/臺灣`, a hashtag or store slug) is one address — stopping at `臺` sent the visitor to
//     `/wiki/`. Punctuation and spaces outside ASCII are not letters, so CJK prose punctuation
//     (`。，、：；！？（）「」『』【】…`, the full-width space) still ends the address.
//   - a backslash-escaped address character (`\_`, `\*`, `\(`): Markdown's way to say "this one is
//     literal". An import or an author escapes the `_` of `instagram.com/\_exampleshop\_/` so it is not read
//     as italics; the escape is part of the address, never its end. unescapeUrl drops the backslash.
// So the source needs the `u` flag (URL_FLAGS): every reader builds it with those flags.
// It starts at a word boundary, so `awww.example.com` is not read as `a` + an address — and never
// inside an email: `help@www.example.com` is one address someone is meant to write to. An `_` (or a
// run of them) just before it counts as a boundary when it itself starts a word, so `_https://x_`
// is an address in italics, as `*https://x*` is; `a_https://x` is still not an address.
const URL_SOURCE = "(?<![A-Za-z0-9@.%+\\-])(?<![A-Za-z0-9@.%+\\-]_+)(?:https?:\\/\\/|www\\.)"
  + "(?:[A-Za-z0-9\\-._~:/?#[\\]@!$&'()*+,;=%\\p{L}\\p{M}\\p{N}]|\\\\[\\-._~:/?#[\\]@!$&'()*+,;=%])+";
const URL_FLAGS = 'u';
// `\x` → `x` for an escaped address character (the escapes URL_SOURCE accepts, nothing else).
const RE_URL_ESCAPE = /\\([-._~:/?#[\]@!$&'()*+,;=%])/g;
function unescapeUrl(u) { return u.replace(RE_URL_ESCAPE, '$1'); }
// Where the address ends inside a matched run. First at a closing bracket the address never opened —
// `(https://example.com),then` is prose around an address, not one — then trailing characters that
// end the SENTENCE, not the address (the GFM autolink rule), and a trailing `&name;` / `&#n;` entity
// (`&lt;https://x.example&gt;`: the `&gt;` is the bracket around the address, GFM's entity rule).
// An escaped character is literal: it never opens or closes a bracket and is never trimmed.
const RE_TAIL_ENTITY = /&#?[A-Za-z0-9]+;$/;
function splitUrlTail(m) {
  let end = m.length;
  const literal = new Uint8Array(m.length + 1);
  const depth = { ')': 0, ']': 0 };
  for (let i = 0; i < m.length; i++) {
    const c = m[i];
    if (c === '\\' && i + 1 < m.length) { literal[i] = literal[i + 1] = 1; i++; continue; }
    if (c === '(') depth[')']++;
    else if (c === '[') depth[']']++;
    else if ((c === ')' || c === ']') && depth[c]-- === 0) { end = i; break; }
  }
  while (end > 0 && !literal[end - 1]) {
    const c = m[end - 1];
    if (c === ';') {
      const e = RE_TAIL_ENTITY.exec(m.slice(0, end));
      if (e && !literal[end - e[0].length]) { end -= e[0].length; continue; }
    }
    if (/[.,;:!?'"*_~]/.test(c)) { end--; continue; }
    break;
  }
  return [m.slice(0, end), m.slice(end)];
}
// reef#5153: body text links an `http(s)://` address written straight into it, the way a reader
// expects a pasted address to work (imported social posts are full of them). Only an address with a
// scheme: a `www.` run stays text. Each address in `t` is swapped for a placeholder (`U<n>U`) BEFORE
// the emphasis pass, for the reason link destinations are stashed (see inlineHtml): `_a_` inside
// `instagram.com/_a_/` must not turn into italics. Where the placeholder ends up decides what it
// becomes — inlineHtml's restore: text again inside a code span, a link label or an image's alt
// (a link inside a link is taken apart by the HTML parser), a link everywhere else.
const RE_BARE_URL = new RegExp(URL_SOURCE, 'gi' + URL_FLAGS);
const RE_LINKABLE_URL = /^https?:\/\/[A-Za-z0-9[\p{L}\p{N}]/iu;
function stashBareUrls(t, U, urls) {
  return t.replace(RE_BARE_URL, (m) => {
    const [url, tail] = splitUrlTail(m);
    if (!RE_LINKABLE_URL.test(url)) return m;
    urls.push(url);
    return U + (urls.length - 1) + U + tail;
  });
}
const AUTOLINK = Object.freeze({ autolink: true });

// One inline-markdown fragment → HTML. Order is load-bearing: cssmd FIRST (escapes &<>, leaves
// brackets/parens/!/[[ ]]), then IMAGES (before links — `![a](b)` contains `[a](b)`), then links.
// `![alt](src)` and Obsidian `![[wikilink]]` embeds both become <img>. A `[![img](s)](href)` linked
// image works too (image resolves first, then the surrounding link).
//
// `opts.stripComments` (default true) is threaded through to escapeInline() — the one caller that
// passes `false` is bodyHtml()'s indented-paragraph case (P2-04).
function inlineHtml(text, opts) {
  // 🔴 A link/image DESTINATION must not go through the emphasis pass. The escape+mark chain below runs first,
  // so a URL that happens to contain a matched pair of `_` — a twitter handle like /_Malachite_,
  // any snake_case path — is shredded into <span class="st-i"> before the link regex below ever
  // sees it, and the whole link then renders as literal `[X](https://…)` text on the page.
  // Stash destinations, run the inline pass on everything else, restore. The placeholder mark is a
  // private-use code point this call's text does not contain (see unusedMarks; tile#268).
  //
  // 🩸 The stash used to restore each destination RAW — unescaped — straight back into the text
  // stream, before it was known whether the placeholder even sat inside a real `[label](…)`/
  // `![alt](…)` construct. The initial stash regex below only requires the `](…)` SHAPE, not a
  // matching `[`, so two unrelated bracket-fragments elsewhere in ordinary prose can each stash
  // their bracketed content as a "destination" — one carrying the opening half of a live element,
  // the other its closing half — and restoring both raw spliced a live, syntactically complete
  // element into the page: reachable by anyone who can write page Markdown, with no link ever
  // actually forming. Restoring through `escHtml` (the same escaper cssmd already ran over the
  // rest of this string) closes that regardless of whether the placeholder ends up inside a tag
  // or bare in text. A destination that DOES end up forming a link or image is additionally
  // scheme-checked below (isSafeHref) before it is allowed into an href/src at all — escaping
  // alone stops a raw element from forming but does nothing about `javascript:`/`data:`.
  // tile#268 review: the stash marks are chosen PER CALL from private-use code points this text does
  // not contain (unusedMarks below), not a fixed `\u0001`. The renderer accepts any character, so a
  // fixed mark let authored text be read as a placeholder: `\u0001c0\u0001` typed into a page
  // rendered as `undefined` or as a copy of some code span, and inside a finished href it spliced raw
  // markup into the attribute. A mark absent from the input can only ever be one this call wrote.
  const src0 = String(text == null ? '' : text);
  // reef#5153: `opts.autolink` (body text — bodyHtml passes it) links a bare http(s) address; see
  // stashBareUrls. Never with stripComments:false — a 4-space-indented paragraph is CommonMark's
  // "literal" signal, honoured here as it is for comments and the YouTube line.
  const autolink = !!(opts && opts.autolink && opts.stripComments !== false);
  const marks = unusedMarks(src0, autolink ? 3 : 2);
  if (!marks) return escHtml(src0);   // every private-use code point is in use: plain text, nothing promoted
  const [H, A, U] = marks;
  const tokenRe = (m) => new RegExp(m + '(\\d+)' + m, 'g');
  const hrefRe = tokenRe(H), urlRe = U ? tokenRe(U) : null;
  const anyRe = new RegExp(H + '(\\d+)' + H + '|' + A + '(\\d+)' + A + (U ? '|' + U + '(\\d+)' + U : ''), 'g');
  const hrefs = [], urls = [];
  // The link and image patterns below are shapes read by bracketMatches, not regexes — see its comment.
  const stashed = replaceMatches(src0, LINK_DEST,
    (m, href) => { hrefs.push(href); return '](' + H + (hrefs.length - 1) + H + ')'; });
  // Spliced by hand rather than calling renderInlineMd(stashed, {prefix:'st'}) directly: cssmd's own
  // module comment documents these four pieces (escape step + markCode + markEmphasis + markEscapes)
  // as exactly what renderInlineMd is built from, meant to be recombined by a caller that needs a
  // different escape step — which is this one (escapeInline instead of plain escHtml, so an HTML
  // comment is consumed at the same point the raw text is examined for '<', see escapeInline above).
  // Bare addresses are stashed inside that same walk, run by run, so one inside an HTML comment goes
  // with the comment and an address can never eat the comment's `-->` (`-` is an address character).
  const escaped = autolink ? commentPass(stashed, (t) => escHtml(stashBareUrls(t, U, urls))) : escapeInline(stashed, opts);
  let s = markEscapes(markEmphasis(markCode(escaped, 'st'), 'st'), 'st');
  // A stashed address as the text it was (escaped once, like the prose around it). In prose (a link
  // label, an alt) an escape's backslash goes, as markEscapes hides it everywhere else; inside a code
  // span (`code`) the text is literal, backslash and all.
  const urlProse = (i) => escHtml(unescapeUrl(urls[+i]));
  const urlText = (t, code) => (urlRe ? t.replace(urlRe, (m, i) => (code ? escHtml(urls[+i]) : urlProse(i))) : t);
  // tile#267: a code span is LITERAL. Every pass below (destination restore, images, links, the
  // <small>/<br> allowlist) runs over the whole string, so before this stash it reached inside the
  // `span.st-code` markCode had just built: `` `<br>` `` became a real line break, `` `<small>x</small>` ``
  // small text and `` `[label](/path)` `` a live link. Same remedy as cssmd's markEscapes, which
  // skips the finished span for the same reason: lift each finished code span out as an ATOM, run
  // the promotions on the prose around it, put it back last. Its content is already escaped
  // (escapeInline) and holds no `<`, so the span's shape is exact. A link destination stashed from
  // INSIDE the span (the `](…)` shape matched before code spans were known) goes back verbatim —
  // escaped, never entity-decoded, since it is code and not a URL. A code span inside a link label
  // (`` [`x`](/p) ``) still ends up inside the link: the atom rides along in the label and is
  // restored after the <a> forms.
  const atoms = [];
  const atom = (html) => { atoms.push(html); return A + (atoms.length - 1) + A; };
  // ONE restore, for both kinds of placeholder, in a single left-to-right pass: a value it puts back
  // is never scanned again. That is what keeps provenance (tile#268 review round 2): a destination
  // is decoded only as it is restored, so a decoded `&#xE001;` that happens to equal this call's mark
  // lands in the output as text and is never read as a placeholder.
  const hrefText = (i) => escHtml(decodeEntitiesOnce(hrefs[+i]));
  // A stashed bare address restores as TEXT here (an alt, a destination); only the final restore
  // below, which sees it where it was written in the prose, makes it a link.
  const restore = (t, linkUrls) => t.replace(anyRe, (m, h, a, u) => (h !== undefined ? hrefText(h)
    : a !== undefined ? atoms[+a] : linkUrls ? bareUrlLink(unescapeUrl(urls[+u])) : urlProse(u)));
  // The link a bare address becomes: its text as written (an escape's backslash dropped, as in all
  // prose — `\_` shows `_`; the caller unescapes), its href decoded once and escaped
  // once like any destination, through the same scheme gate, opening in a new tab like every other
  // external link (see the MD_LINK pass below).
  const bareUrlLink = (url) => (isSafeHref(url)
    ? '<a href="' + attrq(escHtml(decodeEntitiesOnce(url))) + '"' + outwardAttrs(decodeEntitiesOnce(url)) + '>' + escHtml(url) + '</a>'
    : escHtml(url));
  s = s.replace(CODE_SPAN_HTML, (m) => atom(urlText(m.replace(hrefRe, (mm, i) => escHtml(hrefs[+i])), true)));
  // round 2, P2-1: this used to escHtml the RAW captured href unconditionally. An author whose
  // destination already carried an entity (`?a=1&amp;b=2` from an HTML-to-Markdown import, or a
  // hand-typed `&amp;`) got escaped a SECOND time (`&amp;amp;b=2`), corrupting the URL a browser
  // would request. Decoding once first, then escaping once, normalises both an already-escaped
  // and a literal-`&` author to the same, correctly-single-escaped output — and, as a side
  // effect, is what lets the scheme check below see through an entity-obfuscated scheme
  // (`javascript&#58;`) instead of leaning on escaping alone to neutralise it.
  // That decode-once-then-escape is hrefText() above. It runs only at restore time — inside the
  // image/link callbacks below for a destination that forms one, and in the final restore for one
  // that doesn't — never as a pass over the stream: decoded text in the stream could spell a mark.
  // An image is an ATOM too, the moment its tag is built (tile#268 review, P1). Its alt/src are
  // attribute values: a code atom in the alt is restored first, so attrq quotes the span's own `"`,
  // and the finished <img> is then lifted out so no later pass can reach inside a quoted attribute.
  // Before this, `` ![`[go](onerror=…)`](x.png) `` had its alt restored and the link pass below
  // then built an <a href="…"> INSIDE alt="…" — its first quote closed the attribute and the rest
  // parsed as an event handler. A destination never holds an atom (destinations were stashed from
  // the raw text before any atom existed); the guard on src/href below keeps that true structurally.
  // wikilink embed: `inner` was never stashed (no `](` shape), so cssmd's own escapeInline pass
  // above already ran over it like any other text. round 2, P2-2: that answers the ESCAPING
  // question only — it never checked the SCHEME, so `![[javascript:alert(1)]]` reached a live
  // `<img src>` untouched. Same guard as the sibling markdown-image line two rows below.
  s = replaceMatches(s, WIKI_IMAGE, (mm, inner) => {
    const real = restore(inner);
    return isSafeImageSrc(real) ? atom(imgTag(real.split('/').pop(), real)) : urlText(inner).split('/').pop();
  });
  // markdown image: `src` here is the (now escaped) restored destination. A disallowed scheme
  // renders no <img> at all — just the (already-escaped) alt text, same shape as a broken image's
  // fallback text, per isSafeImageSrc above (round 2, P1-2: images additionally allow a small
  // raster `data:` allowlist that a plain href never does).
  s = replaceMatches(s, MD_IMAGE, (mm, alt, src) => {
    if (src.includes(A)) return mm;   // an atom as a destination: see the link pass below
    const real = restore(src);
    return isSafeImageSrc(real) ? atom(imgTag(restore(alt), real)) : alt;
  });
  // External inline links open in a new tab too (design 2026-07-13, extended from affordances to
  // prose at the maintainer's call): an external link is external wherever it appears.
  s = replaceMatches(s, MD_LINK, (mm, lab, href) => {
    // A destination is normally one stashed href. It can be an ATOM when an HTML comment, removed
    // by escapeInline, joins `]` and `(` that the raw-text stash saw apart: `` [go]<!---->(`x`) ``.
    // Restoring that atom into href="…" would put the code span's markup, quotes included, inside
    // the attribute. No link forms; the text stays as written.
    if (href.includes(A)) return mm;
    const real = restore(href);
    // A bare address in the label (`[https://x](https://x)`) is the link's text, not a second link.
    lab = urlText(lab);
    if (!isSafeHref(real)) return lab; // disallowed scheme (e.g. javascript:) → plain text, no href
    // The start tag is an atom: its href is decoded text, which the final restore must not scan.
    return atom('<a href="' + attrq(real) + '"' + outwardAttrs(real) + '>') + lab + '</a>';
  });
  // tile#291: `~~x~~` is struck text (the editor's `strike` tool), shaped like bold — markers kept in
  // the hidden `-mk` span. It runs AFTER images and links are built: a destination, an <img> (its alt
  // included) and a code span are atoms by now, so none of them can be reached. Which pairs are drawn
  // is decided by markStrike's walk over the finished structure, not by a regex: see there.
  s = markStrike(s, atoms, A);
  // Allowlisted inline <small> (no attributes) — the one raw tag legacy IRs use for muted fine
  // print (e.g. an "updated on …" stamp). escapeInline escaped it to `&lt;small&gt;`; re-emit
  // the bare tag so it renders small instead of showing literally. script-injection-safe: no attrs, no other tag.
  s = s.replace(/&lt;(\/?)small&gt;/g, '<$1small>');
  // Allowlisted <br> (no attributes, self-closing or not) — a heading/lead authored with a forced
  // line break (e.g. a hero title that's "Line one,<br>Line two,<br>Line three!" on live). Same
  // escape→re-emit trick as <small>. General: any inlineHtml call site (h1, eyebrow, prose spans)
  // gets real line breaks for free. script-injection-safe: no attrs, no other tag.
  s = s.replace(/&lt;br\s*\/?&gt;/g, '<br>');
  return restore(s, true);
}

// tile#291 review: `~~x~~` → struck text, decided by STRUCTURE. A regex over the string cannot see
// where an element starts and ends, so a first version counted tags inside each candidate pair and
// was fooled by `[a ~~b](/one) gap [c~~ d](/two)`: one `</a>` and one `<a …>` inside, but the closing
// one first — the strike would open in one link and close in another, and the browser repairs that
// by moving it. This walks the string once, left to right, keeping the stack of open elements; a
// `~~` that can open is remembered ON the element it stands in, and a `~~` that can close pairs only
// with an opener on the element it stands in. An element's unpaired openers die with it. So a pair
// is drawn only inside one container (a link label, a bold/italic span, a raw <small>, or the bare
// line), with everything between it properly closed; every other `~~` stays as typed.
//   - Only a run of exactly two `~` is a delimiter (`~`, `~~~~` stay literal), flanked like GFM: no
//     whitespace just inside either marker.
//   - An escaped `~` (markEscapes has already hidden its backslash in a marker span, so the escape is
//     read from that span) is never part of a run: `\~~b~~` and `~~b\~~` show their tildes as typed.
//   - Proper nesting only: a closer that is not for the innermost open element (`~~**a [b** c~~](/p)`:
//     the bold closes inside the link) ends every pending pair; see close() below.
//   - If the walk ever meets a placeholder that is not one of this call's atoms, it returns the string
//     untouched: every `~~` literal, as before strike existed. It never throws on authored text.
//   - A URL written straight into prose (`scheme://…`, up to whitespace) is a literal run: tildes in
//     it are part of the address, not delimiters; it ends early if its container closes. In body text
//     an http(s) address never reaches this walk (reef#5153: it is a stashed placeholder until the
//     final restore makes it a link); this rule still covers every other scheme, and an http(s)
//     address in text that is not autolinked (a title, a label).
//   - A newline ends every pending opener, as the regex this replaced never matched across one.
// `s` here holds: escaped text, the spans markEmphasis/markEscapes built, `</a>`, the still-escaped
// `&lt;small&gt;`, and atom/href placeholders (opaque; an atom that is an `<a …>` start tag opens a
// link). Nothing else in it starts with `<`, because escapeInline escaped every authored one.
const MK_ESCAPE = '<span class="st-mk">\\</span>';
const RE_URL_SCHEME = /[a-z][a-z0-9+.-]*:\/\//iy;
const RE_RAW_SMALL = /&lt;(\/?)small&gt;/y;
const STRIKE_OPEN = '<span class="st-s"><span class="st-mk">~~</span>', STRIKE_CLOSE = '<span class="st-mk">~~</span></span>';
function markStrike(s, atoms, A) {
  if (s.indexOf('~~') < 0) return s;
  const out = [];
  const root = { tag: '', openers: [] };
  const stack = [root];
  const top = () => stack[stack.length - 1];
  // Pop up to and including the nearest `tag`. Only a closer for the INNERMOST open element is
  // proper nesting. Any other one (it closes an outer element while inner ones are still open, or
  // nothing is open to close) is mis-nesting the browser repairs by moving or re-opening elements,
  // so this walk cannot know which container the text after it really sits in: every pending
  // opener, on every open element, dies, and no pair is drawn across that closer.
  const close = (tag) => {
    let k = stack.length - 1;
    while (k > 0 && stack[k].tag !== tag) k--;
    const proper = k > 0 && k === stack.length - 1;
    if (k > 0) {
      const gone = stack.splice(k);
      if (url && gone.includes(url)) url = null;
    }
    if (!proper) for (const f of stack) f.openers.length = 0;
  };
  let url = null;                          // the frame a bare-URL run started in, while inside one
  let prev = ' ';                          // the last visible character (line start counts as space)
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (s.startsWith(MK_ESCAPE, i)) {      // `\x`: the backslash's marker span, then x
      // Only an escaped `~` is taken with its marker, so it never joins a run. Any other escaped
      // character is left for the branches below: an earlier pass may already have replaced it,
      // `\[a](/p)` and `\![a](/x.png)` still form a link and an image, so what follows the marker
      // can be an atom, and an atom is read whole, from its opening mark, or not at all.
      i += MK_ESCAPE.length; out.push(MK_ESCAPE);
      if (s[i] === '~') { out.push('~'); prev = '~'; i++; }
      continue;
    }
    if (c === '<') {
      const end = s.indexOf('>', i) + 1;   // our own tags only; no `>` occurs inside one
      if (end <= i) { out.push(s.slice(i)); break; }
      const tag = s.slice(i, end);
      out.push(tag); i = end;
      if (tag === '</span>') close('span');
      else if (tag === '</a>') close('a');
      else if (tag.startsWith('<span')) stack.push({ tag: 'span', openers: [] });
      continue;
    }
    if (s.startsWith(A, i)) {              // atom: opaque; an `<a …>` start tag opens a link
      const end = s.indexOf(A, i + A.length) + A.length;
      if (end < i + 2 * A.length) { out.push(s.slice(i)); break; }
      const html = atoms[+s.slice(i + A.length, end - A.length)];
      if (typeof html !== 'string') return s;  // not an atom this call made: lost the structure, draw nothing
      out.push(s.slice(i, end));
      if (html.startsWith('<a ')) stack.push({ tag: 'a', openers: [] });
      prev = 'x'; i = end; continue;
    }
    RE_RAW_SMALL.lastIndex = i;
    const sm = RE_RAW_SMALL.exec(s);
    if (sm) {                              // raw <small>/</small>, re-emitted after this pass: a container
      out.push(sm[0]); i += sm[0].length; prev = ';';
      if (sm[1]) close('small'); else stack.push({ tag: 'small', openers: [] });
      continue;
    }
    if (/\s/.test(c)) {
      url = null;
      if (c === '\n') top().openers.length = 0;
      out.push(c); prev = c; i++; continue;
    }
    if (!url && !/[a-z0-9+.-]/i.test(prev)) {
      RE_URL_SCHEME.lastIndex = i;
      if (RE_URL_SCHEME.test(s)) url = top();
    }
    if (c !== '~') { out.push(c); prev = c; i++; continue; }
    let j = i;
    while (s[j] === '~') j++;
    const run = s.slice(i, j);
    const next = j < s.length ? s[j] : ' ';
    i = j;
    if (run.length !== 2 || url) { out.push(run); prev = '~'; continue; }
    const f = top();
    if (!/\s/.test(prev) && f.openers.length) {        // close the nearest opener in this same container
      out[f.openers.pop()] = STRIKE_OPEN;
      out.push(STRIKE_CLOSE);
    } else {
      if (!/\s/.test(next)) f.openers.push(out.length);  // may open; stays `~~` unless a closer comes
      out.push(run);
    }
    prev = '~';
  }
  return out.join('');
}

// Private-use code points `text` does not contain, `n` of them, for inlineHtml's per-call stash
// marks (tile#268). One pass collects the private-use characters present, so an input stuffed with
// them costs the same linear scan as any other. Null when the private-use planes are all taken.
// The scan is by CODE POINT (a `u`-flag regex), never by hand-written surrogate ranges: round 3 of
// the review found the first version's plane-15 lead-surrogate bound off by 0x30, so authored
// U+F0000–U+FBFFF went unseen and, with the BMP range full, were handed out as "unused" marks.
const RE_PRIVATE_USE = /[\u{E000}-\u{F8FF}\u{F0000}-\u{FFFFD}\u{100000}-\u{10FFFD}]/gu;
function unusedMarks(text, n) {
  const used = new Set();
  for (const m of text.matchAll(RE_PRIVATE_USE)) used.add(m[0].codePointAt(0));
  const marks = [];
  for (const [lo, hi] of [[0xE000, 0xF8FF], [0xF0000, 0xFFFFD], [0x100000, 0x10FFFD]]) {
    for (let cp = lo; cp <= hi && marks.length < n; cp++) if (!used.has(cp)) marks.push(String.fromCodePoint(cp));
  }
  return marks.length === n ? marks : null;
}

// True if a block is ONLY image(s) (markdown or wikilink) + whitespace — a block-level figure, not a
// text paragraph. Used to render standalone images (hero avatar, in-body figures) outside a <p>.
function isImageOnly(t) {
  const stripped = replaceMatches(replaceMatches(t, WIKI_IMAGE, () => ''), MD_IMAGE, () => '').trim();
  return t.trim() !== '' && stripped === '';
}

// Pull the FIRST image (markdown `![alt](src)` or wikilink `![[…]]`) out of a body block → the
// gallery cell's top figure. Returns { img:{alt,src}|null, rest } where `rest` is the body with that
// one image line removed. General (any image-first card). Used by the `gallery` coral.
function firstImage(body) {
  const text = String(body || '');
  let img = null;
  const md = bracketMatches(text, MD_IMAGE)[0];
  const wk = bracketMatches(text, WIKI_IMAGE)[0];
  let matchStr = null;
  if (md && (!wk || md.index <= wk.index)) { img = { alt: md[1], src: md[2] }; matchStr = md[0]; }
  else if (wk) { const inner = wk[1]; img = { alt: inner.split('/').pop(), src: inner }; matchStr = wk[0]; }
  if (!matchStr) return { img: null, rest: text };
  // 🩸 This was `.replace(/^\s*\n/, '').replace(/\n\s*\n\s*$/, '\n').trim()`. Both replaces only ever
  // touched whitespace at the ends, which `.trim()` removes anyway — and the second one walked a run
  // of blank lines once per pair of characters in it: 2,000 blank lines after an image cost seconds.
  const rest = text.replace(matchStr, '').trim();
  return { img, rest };
}

// A grid / gallery / carousel cell's `### ` line (and a person's or a collection item's), as the cell renders it:
//   { title, body, label, lead, href, image }.
// A title with words is returned as written (`lead` '', `href` '', `image` null). A title with NO
// words is no title: the cell writes no heading element. No words means nothing a reader is shown
// once comments are gone (withoutInlineComments) and the characters that print nothing are ignored
// (RE_NO_INK): blank; only images (`### ![alt](src)`); or one link around one image
// (`### [![alt](src)](/p)`). Its images become `lead`, Markdown the cell places itself: cellBody
// (a plain grid cell: leading the body) or cellCover (a card: the figure, unless the body has an
// image of its own). A link around the image keeps its destination as `href`, so the picture stays
// the link. `label` is the cell's name for an aria-label: the title, else the image's alt.
// Text is text, however short: punctuation, an emoji, inline code, and an entity, which this
// renderer shows as typed (`&nbsp;` is six characters on the page, see escapeInline).
// A linked image in a cell that is itself a link (`### [![a](s)](/p) →/q`) keeps its heading as
// written: the card is the one link, so `/p` would have nowhere else to go.
// 🩸 Every cell wrote `<h3>` + the title unconditionally, so a carousel of photos authored as
// `### ![alt](src)` gave one heading per photo with no text in it: a screen reader's heading list was
// a run of nameless (or alt-only) level-3 headings, and the photo sat inside the heading instead of
// the card's figure.
// Both renderers call this (renderSection here, packages/emit/{grid,gallery,carousel,people,collection}.mjs).
// "Words" is read off the Markdown, not by rendering it: inlineHtml records each refused
// destination it meets (takeDropWarnings), and the cell renders its title once already.
const RE_NO_INK = /[\s­᠎​-‍⁠]/gu;   // `\s` has U+00A0, U+FEFF and the other spaces
// Both edges of `s` without the characters RE_NO_INK names (the same class, built from its source).
// 🩸 This was `s.replace(/^[…]+|[…]+$/gu, '')`. The `$` branch is tried at every position, so inside
// a run in the MIDDLE of a heading it ran to the run's end, met the next letter, and gave back the
// whole run, once per character: `### Ca` + 50,000 spaces + `rd` took seconds to render, the same
// length in letters nothing (the `\s+$` shape the parser lost in whitespace-run-cost.test.mjs).
// The leading run keeps its anchored regex, which is tried at position 0 only; the trailing run is
// found by walking back from the end, which stops at the first character with ink.
const RE_NO_INK_LEAD = new RegExp('^' + RE_NO_INK.source + '+', 'u');
const RE_NO_INK_ONE = new RegExp('^' + RE_NO_INK.source + '$', 'u');
function trimNoInk(s) {
  const t = s.replace(RE_NO_INK_LEAD, '');
  let end = t.length;
  while (end > 0 && RE_NO_INK_ONE.test(t[end - 1])) end--;
  return t.slice(0, end);
}
function cellHeading(c, linkDest = LINK_DEST) {
  const title = String((c && c.title) || '');
  const body = String((c && c.body) || '');
  const asWritten = { title, body, label: title, lead: '', href: '', image: null };
  const shown = withoutInlineComments(title);
  const ink = (t) => t.replace(RE_NO_INK, '');
  if (!ink(shown)) return { title: '', body, label: '', lead: '', href: '', image: null };
  const imgs = [...bracketMatches(shown, MD_IMAGE), ...bracketMatches(shown, WIKI_IMAGE)].sort((x, y) => x.index - y.index);
  if (imgs.length && !ink(replaceMatches(replaceMatches(shown, MD_IMAGE, () => ''), WIKI_IMAGE, () => ''))) {
    const lead = imgs.map((m) => m[0]).join(' ');
    const image = firstImage(lead).img;
    return { title: '', body, label: image.alt || '', lead, href: '', image };
  }
  // `[` + one image + `](dest)`, nothing else that prints
  const t = trimNoInk(shown);
  const close = t.startsWith('[') && bracketMatches(t, linkDest).find((m) => m.index + m[0].length === t.length);
  if (!close || (c && c.href)) return asWritten;
  const label = t.slice(1, close.index);
  const inner = [...bracketMatches(label, MD_IMAGE), ...bracketMatches(label, WIKI_IMAGE)];
  if (inner.length !== 1 || ink(label.replace(inner[0][0], ''))) return asWritten;
  const image = firstImage(inner[0][0]).img;
  return { title: '', body, label: image.alt || '', lead: t, href: close[1], image };
}
const joinBlocks = (a, b) => (a && b ? a + '\n\n' + b : a || b);
// A plain cell's body: the heading's images, if it had no words, lead it.
function cellBody(h) { return joinBlocks(h.lead, h.body); }
// A card's cover → { img, href, rest }, firstImage's shape plus the cover's link. The body's own first
// image is the cover, as it always was; the heading's images then go first in `rest`, drawn the way
// any image after the cover is. Without a body image, the heading's first image is the cover (a
// linked one with its link, and `rest` is then the body as written).
// 🩸 The first version put the heading's images in front of the body and took the first image of
// that, so a cell with a picture on its `### ` line and another in its body changed its cover to the
// heading's picture: a card showed a different photo than it had.
function cellCover(h) {
  const fb = firstImage(h.body);
  if (fb.img || !h.lead) return { img: fb.img, href: '', rest: joinBlocks(h.lead, fb.rest) };
  if (h.href) return { img: h.image, href: h.href, rest: h.body };
  const fl = firstImage(h.lead);
  return { img: fl.img, href: '', rest: joinBlocks(fl.rest, h.body) };
}
// `cards=image` on a grid: its cells are cards (cellCover).
const imageCardsParam = (pm) => pm.cards === 'image' || (pm.cards && typeof pm.cards === 'object' && pm.cards.label === 'image');
// The card's `<figure>` for a cellCover, or ''. A cover link is written the way inlineHtml writes the
// link it came from (scheme-checked; an external one opens in a new tab); a refused one leaves the
// picture without it, as inlineHtml leaves the label.
function cellFigureHtml(cover, size) {
  if (!cover.img) return '';
  const img = imgTag(cover.img.alt, cover.img.src, size);
  return '<figure class="st-gal-fig">' + imageLinkHtml(img, cover.href) + '</figure>';
}

// A rendered image and its optional Markdown link. Shared by cell figures and both hero renderers;
// keep the caller's image markup (including loading policy), and never leave an empty anchor.
function imageLinkHtml(img, destination) {
  const href = destination && img ? safeHref(destination) : null;
  return href ? '<a href="' + escAttr(href) + '"' + outwardAttrs(href) + '>' + img + '</a>' : img;
}

// Block-markdown regexes for the body pass (lists / blockquote / fenced code / GFM table).
const RE_FENCE_OPEN = /^(\s*)(```|~~~)(.*)$/;
const RE_LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;   // [1]=indent (for nesting) [2]=marker [3]=text
const RE_LIST_ORDERED = /^\s*\d+[.)]\s+/;
const RE_QUOTE_LINE = /^\s*>\s?(.*)$/;
const RE_RULE_LINE = /^ {0,3}-{3,}[ \t]*$/;                 // tile#291: `---` on its own block → <hr>
const RE_TASK_ITEM = /^\[([ xX])\](?:[ \t]+|$)/;           // tile#291: `- [ ] x` / `- [x] x` → checkbox
// ATX heading (### Section). Requires non-whitespace body text — a comment-only heading
// (`# <!-- title -->`) still matches this (the comment text itself is non-whitespace), and is only
// dropped afterward, once its inline content resolves empty (R3-P2-02; see bodyHtml's heading branch).
// What /^(#{1,6})\s+(.*\S)\s*$/ captured, as [hashes, text], or null. 🩸 It was that regex: on a
// line of `#` and nothing but whitespace, `\s+` gave the run back one character at a time and
// `(.*\S)` re-read the rest each time — 32,000 spaces cost over a second per render.
function headingParts(line) {
  let n = 0;
  while (n < 7 && line.charAt(n) === '#') n++;
  if (n < 1 || n > 6) return null;
  let i = n;
  while (RE_SPACE.test(line.charAt(i))) i++;
  if (i === n) return null;
  const text = line.slice(i).trimEnd();
  return text && !RE_LINE_BREAK.test(text) ? [line.slice(0, n), text] : null;
}
const RE_TABLE_ROW = /^\s*\|.*\|\s*$/;
// table separator: a LEADING `|` is required (so a bare `---` horizontal rule is NOT a separator);
// `*` allows a single-column table (`| --- |`) as well as multi-column.
//   /^\s*\|\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/ — read left to right, one character once.
// 🩸 It was that regex: the `\s*` closing a cell and the `\s*` before the end competed for one run of
// whitespace, so `|-` + 32,000 spaces + `x` cost over a second per render. A `|` followed by a
// cell is always a cell (taking it as the closing pipe would leave a `-` before the end), so there
// is nothing to backtrack into.
function isTableSeparator(line) {
  const at = (k) => line.charAt(k);
  let i = 0;
  while (RE_SPACE.test(at(i))) i++;
  if (at(i) !== '|') return false;
  i++;
  let cells = 0;
  for (;;) {
    let j = i;
    while (RE_SPACE.test(at(j))) j++;
    if (at(j) === ':') j++;
    if (at(j) !== '-') break;
    while (at(j) === '-') j++;
    if (at(j) === ':') j++;
    while (RE_SPACE.test(at(j))) j++;
    cells++;
    i = j;
    if (at(i) !== '|') break;
    i++;
  }
  if (!cells) return false;
  // After the last cell: an optional closing `|` was already stepped over, then whitespace to the end.
  while (RE_SPACE.test(at(i))) i++;
  return i === line.length;
}

// A GFM table row → trimmed cell strings (leading/trailing pipe stripped).
function splitTableRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.split('|').map((c) => c.trim());
}
const isTableStart = (lines, i) => RE_TABLE_ROW.test(lines[i]) && i + 1 < lines.length && isTableSeparator(lines[i + 1]);
// A HEADERLESS table (2026-07-10): a run of `| a | b |` rows with NO `|---|` separator — the
// label/value definition-list shape real sites author (a JP corporate profile: 法人名|…, 資本金|…),
// which GFM's header-mandatory grammar can't express. Trigger is deliberately tight to stay clear of
// prose that merely contains `|`: the line must both START and END with a pipe AND have ≥2 cells (an
// internal pipe), a shape ordinary sentences never take. A header table (row + separator) is handled
// by the branch above and consumed first, so this only fires on genuinely headerless runs → renders
// an all-`<td>` `<table class="st-table" data-headless>`. Themes distinguish via the attribute.
const isHeadlessTableStart = (lines, i) =>
  RE_TABLE_ROW.test(lines[i]) && !isTableSeparator(lines[i]) && splitTableRow(lines[i]).length >= 2
  && !(i + 1 < lines.length && isTableSeparator(lines[i + 1]));
// One table CELL → HTML. Runs the inline pass (bold/italic/links/images) per fragment; additionally
// supports (a) `<br>` in-cell line breaks (the GFM-in-cell convention) and (b) a BULLETED LIST inside
// a cell — a `<br>`-joined run where EVERY segment leads with a list marker (`-`/`*`/`+`/`・`/`•`) becomes
// a real `<ul class="st-cell-list">` (a corporate profile's 事業内容 value is such a list). Non-list cells just
// inline each `<br>`-segment. script-injection-safe: fragments go through inlineHtml (escapes &<>); the only raw
// tags emitted are our own <br>/<ul>/<li>.
const RE_CELL_BR = /<br\s*\/?>/i;
// The markers a hand-authored item leads with: markdown's own `-`/`*`/`+`, plus the typographic
// bullets `・` (U+30FB) and `•` (U+2022) that a CJK author reaches for. One definition, because the
// same characters mean the same thing wherever an item is written by hand (see the dialogue block).
const RE_CELL_BULLET = /^\s*[-*+・•]\s+/;
// An item's whole lead: an author who types a second marker after the first (`- - x`, `• - x`) means
// one item, so every marker in the run is dropped, not just the first.
const RE_CELL_BULLET_RUN = new RegExp('^(?:' + RE_CELL_BULLET.source.slice(1) + ')+');
function cellListHtml(parts, className = 'st-cell-list', inl) {
  if (parts.length > 1 && parts.every((p) => RE_CELL_BULLET.test(p))) {
    return '<ul class="' + className + '">' + parts.map((p) => '<li>' + inlineHtml(p.replace(RE_CELL_BULLET_RUN, ''), inl) + '</li>').join('') + '</ul>';
  }
  return null;
}
function cellHtml(cell, inl) {
  const parts = String(cell == null ? '' : cell).split(RE_CELL_BR);
  return cellListHtml(parts, undefined, inl) ?? parts.map((p) => inlineHtml(p, inl)).join('<br>');
}
// Grid cells split a single <br> run of Markdown bullets, retaining the block-list class.
// Other bodies retain block parsing. Code and comments stay opaque to splitting.
// `opts` goes to bodyHtml (a linked cell passes { inLink: true } — see bodyHtml's YouTube line).
function gridCellBodyHtml(body, opts) {
  const text = String(body == null ? '' : body).trim();
  const parts = text.split(RE_CELL_BR);
  const bullets = parts.every((p) => /^\s*[-*+]\s+/.test(p)
    && !/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(p));
  const list = /[\r\n`]|<!--/.test(text) || !bullets ? null : cellListHtml(parts, 'st-list', bodyInline(opts));
  return list ?? bodyHtml(body, opts);
}
// `nextCloser` is optional (commentBlockEnd/nextCommentCloser are defined near bodyHtml; function
// declarations hoist, so this only matters for callers with no `nextCloser` to hand in, which then
// simply never treat a comment-open as a block start). An HTML-comment block with a real closer
// somewhere ahead INTERRUPTS a paragraph without needing a blank line first, like any HTML block
// (CommonMark's own rule) — so a comment-open line ends a paragraph in progress instead of being
// swallowed into it and soft-joined away. An UNTERMINATED opener must NOT count here: bodyHtml's own
// top-level dispatch already declines to treat it as a block (R3 point 3 — it falls through to
// literal text), and if isBlockStart also called it a "block start" with nowhere to go, a paragraph
// loop whose very first line is such an opener would never collect anything and never advance either
// — an infinite loop, not just a missed case.
const isBlockStart = (lines, i, nextCloser) =>
  RE_FENCE_OPEN.test(lines[i]) || RE_QUOTE_LINE.test(lines[i]) || RE_LIST_ITEM.test(lines[i])
  || (nextCloser && commentBlockEnd(lines, i, nextCloser) !== -1)
  || isTableStart(lines, i) || isHeadlessTableStart(lines, i);

// Render a collected list block (items = [{indent, ordered, text}]) into nested <ul>/<ol>. A deeper
// indent than the current item nests as that item's children (recursive); the list/sublist tag comes
// from its first item's ordered flag.
function renderList(items, inl) {
  if (!items.length) return '';
  const tag = items[0].ordered ? 'ol' : 'ul';
  let html = '<' + tag + ' class="st-list">';
  let i = 0;
  while (i < items.length) {
    const it = items[i];
    let j = i + 1;
    while (j < items.length && items[j].indent > it.indent) j++;   // gather deeper-indented children
    const children = renderList(items.slice(i + 1, j), inl);
    // R2-P2-03: a comment-only item (`- <!-- note -->`) never reaches `items` at all any more — round
    // 3's block-level comment recognition (bodyHtml's list loop, above) swallows a WHOLE-LINE comment
    // before it is ever collected as an item, the same way a comment-only PARAGRAPH never becomes a
    // block (blank lines are skipped before block detection runs). This `it.text.trim()` guard is the
    // general safety net for an item that is otherwise blank (kept so an empty `<li></li>` still can't
    // leak through some OTHER route) — with no children to hold either, an `<li></li>` would be exactly
    // the empty-block leak issue #496 is about. A comment-only item that DOES have nested children still
    // needs its `<li>` — that's where the children's `<ul>`/`<ol>` lives.
    // tile#291: a `[ ]`/`[x]` lead is a task item — a read-only checkbox, not the typed brackets. The
    // checkbox and its own text sit in one <label>, which is what names the checkbox for assistive
    // technology; nested child tasks follow the label, so they are not part of the name. No `name`
    // attribute and `disabled`: it is never submitted and never changes.
    const task = RE_TASK_ITEM.exec(it.text);
    if (task) html += '<li class="st-task"' + (it.src || '') + '><label><input type="checkbox" disabled' + (task[1] === ' ' ? '' : ' checked') + '> ' + inlineHtml(it.text.slice(task[0].length), inl) + '</label>' + children + '</li>';
    else if (it.text.trim() || children) html += '<li' + (it.src || '') + '>' + inlineHtml(it.text, inl) + children + '</li>';
    i = j;
  }
  return html + '</' + tag + '>';
}

// ── dialogue ────────────────────────────────────────────────────────────────────────────────
// A blockquote whose FIRST line is nothing but a bold name is a spoken turn, not a quotation:
//
//     > **CLEO**
//     > Everyone who types already knows an aligned keyboard is hard to type on.
//
// An optional `· suffix` after the name carries a date (`> **GWEN** · 2026-04-10`).
//
// Why a markdown convention and not a coral: posts (`ir/posts/*.md`) are plain markdown — the
// `%% sitetile: %%` grammar is for page bodies only — so a coral could not reach the one place
// this is for. This shape already renders sanely everywhere else (GitHub, Obsidian, an exported
// .md): a quote block with a bold name above it. Nothing breaks where the renderer is absent,
// which is the whole point of keeping the substrate portable.
//
// The trigger is deliberately narrow — the line must be ONLY the bold span, the name is capped,
// a name with nothing under it is not a turn, and the line under the name must be prose — a list
// item is never speech — because an ordinary quotation that happens to open with a bold word must
// keep rendering as a quotation.
//
// "A list item" is read as markdown reads one, with a single allowance in the author's favour: a
// BULLET marker (`-`, `*`, `+`, `・`, `•`) settles it on its own, but a `1.` / `1)` marker does not,
// because a sentence may simply open with a number (`2026. That was the year we shipped it.`,
// `1) it was late, and 2) nobody was looking.`) and that is still speech. A numbered marker makes a
// list only with corroboration — the item's text is a link, or a second item follows it — those
// being the two shapes a real numbered list takes and a sentence does not.
// 🔴 Applied to a TRIMMED line only, like RE_BOLD_HEAD and RE_CALLOUT_HEAD: on such a line these
// three end in `(\S.*)?$` where they once ended in `(.+?))?\s*$`, which is the same match there (a
// trimmed line has no trailing `\s` for `\s*` to take, and the text after the separator's spaces
// starts with a non-space). The lazy form tried `\s*$` after every character it took, so a run of
// spaces in the middle of a quote's first line was re-walked once per space on every render
// (whitespace-run-cost.test.mjs keeps the old forms as the reference these must agree with).
const RE_TURN_HEAD = /^\*\*([^*\n]{1,24}?)\*\*(?:\s*[·:]\s*(\S.*))?$/;
// 🩸 a customer site, 2026-09-11 — an interview post written as one quote block per question:
//
//     > **SPEAKER：哪一堂課讓你印象最深刻？**
//     >
//     > **受訪者乙：** 第二週吧。……
//
// The cap above counts UTF-16 units, and it was calibrated on Latin names: 24 units is a name in
// English and a whole sentence in Chinese or Japanese. Four of that post's fourteen questions fit
// under it and became "speakers" — question as the label, answer as the bubble — while the other
// ten stayed quotations, on the same page. Two things follow.
//
// The cap is a DISPLAY WIDTH now: an East Asian wide character is two columns, so the same 24
// columns hold a name in either script and a sentence in neither. (RE_TURN_HEAD keeps its literal
// unit cap so the vendored copy of it in reef-mcp stays a plain regex; this is the second gate.)
const NAME_COLUMNS = 24;
const RE_WIDE_CHAR = /[\u1100-\u115F\u2E80-\u303E\u3041-\u33FF\u3400-\u4DBF\u4E00-\u9FFF\uA000-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]|[\uD840-\uD87F][\uDC00-\uDFFF]/;
function displayColumns(s) { let n = 0; for (const ch of String(s)) n += RE_WIDE_CHAR.test(ch) ? 2 : 1; return n; }
// And a RUN is judged as one: a quote block whose head line is nothing but a bold span — of ANY
// length — is "bold-headed". When a run holds a bold-headed block that is NOT a turn (over the
// cap, a list beneath it, nothing beneath it) next to blocks that are, the run is a list of
// same-shaped items (a Q&A, a series nav), not a conversation, and no block in it is a turn. A
// turn beside an ordinary quotation is still fine: that shape carries no such repetition.
const RE_BOLD_HEAD = /^\*\*[^*\n]+\*\*(?:\s*[·:]\s*\S.*)?$/;   // a trimmed line — see RE_TURN_HEAD
// The corroboration a numbered marker needs: the item's text is a link (`1. [Part 1](/a)`).
const RE_ITEM_LINK = /^(?:\[\[|!?\[[^\]]*\]\()/;
// The bullet markers are RE_CELL_BULLET's own set — `・` and `•` are list markers under a name for
// the same reason they are inside a table cell — with one relaxation: those two may sit tight
// against the text (`・[Part 1](/a)`), which is how they are written. The ASCII markers keep
// markdown's required space, so a line opening with *emphasis* is prose, not an item.
const RE_TURN_BULLET = new RegExp(RE_CELL_BULLET.source + '|^\\s*[・•]\\S');

// The line under a name — a list item, or prose that merely opens with a number?
function speechIsListItem(body, i) {
  if (RE_TURN_BULLET.test(body[i])) return true;
  if (!RE_LIST_ORDERED.test(body[i])) return false;
  const text = ((RE_LIST_ITEM.exec(body[i]) || [])[3] || '').trim();
  if (RE_ITEM_LINK.test(text)) return true;
  const next = body.slice(i + 1).find((l) => l.trim());
  return next != null && (RE_TURN_BULLET.test(next) || RE_LIST_ORDERED.test(next));
}

// An Obsidian callout (GitHub alerts are the same shape): a quote block whose FIRST line opens with
// `[!type]`, optionally a fold marker (`-`/`+`), optionally a title after a space.
//
//     > [!note] Optional title
//     > The body.
//
// There is no callout design here and this adds none. What it prevents is the tag being printed:
// it used to land in the paragraph as literal text. The block renders as the same `st-quote` it
// always was, minus the tag; the type is kept as `st-callout-<type>` (lower-cased) so a stylesheet
// can pick it up later. A title is the author's own words and stays, as its own paragraph with the
// class `st-callout-title`. The fold marker is an interaction this renderer does not have and goes
// with the tag. Only the first line is a tag — `[!x]` anywhere else is text — so no block without
// one renders differently.
const RE_CALLOUT_HEAD = /^\[!([A-Za-z][A-Za-z0-9-]*)\][+-]?(?:\s+(\S.*))?$/;   // a trimmed line — see RE_TURN_HEAD
function calloutHead(buf) {
  const m = RE_CALLOUT_HEAD.exec((buf[0] || '').trim());
  if (!m) return null;
  return { type: m[1].toLowerCase(), titled: !!m[2], buf: (m[2] ? [m[2], ''] : []).concat(buf.slice(1)) };
}

// Quote lines → paragraphs (a blank `>` line separates them; soft newlines fold to spaces).
const quoteParas = (buf) =>
  buf.join('\n').split(/\n\s*\n/).map((p) => p.trim().replace(/\n/g, ' ')).filter(Boolean);

function dialogueTurn(buf) {
  const m = RE_TURN_HEAD.exec((buf[0] || '').trim());
  if (!m) return null;
  if (displayColumns(m[1].trim()) > NAME_COLUMNS) return null;   // a sentence in a wide script is not a name
  const body = buf.slice(1);
  const first = body.findIndex((l) => l.trim());
  if (first < 0) return null;                        // a name with no speech under it is not a turn
  // The fourth condition of the convention above: a list item under the name is never speech,
  // whatever the bold line happens to say and however short it happens to be.
  if (speechIsListItem(body, first)) return null;
  return { name: m[1].trim(), meta: (m[2] || '').trim(), body };
}

// A run of consecutive turns → one `<div class="st-dialogue">`. The first speaker to appear sits
// on the left and everyone else on the right, so a two-party exchange reads as two sides without
// the author having to say which is which. A speaker's initial stands in for an avatar: agents do
// not have faces, and drawing one would be a costume.
//
// "First to appear" is judged on the PAGE, not the run (#68). A post with several runs separated
// by prose used to rebuild `order` per run, so whoever opened a run took the left — and an article
// flipped sides mid-way when the other party opened the next run. `ctx` is the page's shared side
// state: bodyHtml makes a fresh one per call unless its caller hands one in, and the blog layer
// hands ONE per post through every block it splits the body into. It is an argument, not module
// state, because the renderer renders many pages in one process.
//
// `ctx.author` (opt-in, frontmatter `dialogue: author-right`) is the post's author name, trimmed
// and lower-cased: a turn by that name sits right, the way a chat app puts *me* on the right, and
// the author is left OUT of `order`, so the first-speaker rule seats everyone else — the first
// non-author left, any further non-author right. In the two-party post the option is for, that
// is "author right, the other party left". It is layered this way rather than "everyone else
// left" so that an author who never speaks changes nothing: `order` is then exactly A's, with no
// second pass over the body to find out whether the author appears.
function dialogueContext(opts) {
  const author = String((opts && opts.author) || '').trim().toLowerCase();
  return { order: [], author };
}
function dialogueSide(name, ctx) {
  if (ctx.author && name.trim().toLowerCase() === ctx.author) return 'right';
  if (!ctx.order.includes(name)) ctx.order.push(name);
  return ctx.order.indexOf(name) === 0 ? 'left' : 'right';
}
function renderDialogue(turns, ctx, inl) {
  if (!ctx) ctx = dialogueContext();
  const body = turns.map((t, idx) => {
    const side = dialogueSide(t.name, ctx);
    const cont = idx > 0 && turns[idx - 1].name === t.name;   // same speaker again → drop the label
    return '<div class="st-turn" data-side="' + side + '"' + (cont ? ' data-cont="1"' : '') + '>'
      + '<div class="st-turn-who" aria-hidden="true">' + escHtml(t.name.slice(0, 1).toUpperCase()) + '</div>'
      // The speaker label sits OUTSIDE the bubble, above it — a chat app puts the name over the
      // message, not inside the box with the words. Laid out by grid (see site.css) so the bubble
      // is pushed down by the label's own height rather than by a magic offset.
      + '<p class="st-turn-name">' + inlineHtml(t.name)
      + (t.meta ? '<span class="st-turn-meta">' + inlineHtml(t.meta) + '</span>' : '') + '</p>'
      + '<div class="st-bubble">'
      + quoteParas(t.body).map((p) => '<p>' + inlineHtml(p, inl) + '</p>').join('')
      + '</div></div>';
  }).join('');
  return '<div class="st-dialogue">' + body + '</div>';
}

// ── HTML-comment blocks (CommonMark HTML block type 2), round 3 ────────────────────────────────
// PR #28 review round 3: rounds 1-2 removed comments with a document-WIDE textual pre-pass ahead of
// block-splitting, so that a comment spanning a blank line, a run of list items, or a heading→paragraph
// boundary would be removed as one span before the block parser ever cut it in two. That pre-pass was
// a SECOND OPINION about where a fence/heading/code-span starts and ends, running character-by-character
// over raw text the block parser below had not looked at yet — and round 3 found three concrete ways
// the two opinions disagreed (R3-P2-01: it deleted a comment inside what the block parser would later
// join into one code span, breaking that span's opacity; R3-P2-02: it deleted a heading's entire body,
// leaving a bare `#` for the block parser to mis-render as a paragraph; R3-P2-03: deleting a comment
// changed what raw text was left for the block parser to recognise as a fence, resurrecting a live
// `<small>` from text the author never wrote as one contiguous tag). The fix removes the disagreement
// by removing the second opinion: comments are recognised in the SAME line-by-line loop bodyHtml()
// already uses for fences/headings/lists/quotes (this section), or — failing that — in escapeInline()
// above, on already-block-split, already-line-joined text. There is no separate pass in between that
// can see the document differently than either of those two do.
//
// A line whose first non-space characters (after any list/quote prefix bodyHtml itself would strip —
// see isCommentBlockOpen) are `<!--` opens an HTML-comment block, mirroring CommonMark HTML block type
// 2: it continues, consuming WHOLE LINES verbatim, through blank lines, list markers, quote markers,
// anything, emitting nothing for any of it, until the first line that contains `-->` or `--!>` — that
// line is consumed too, up through and including the terminator. Round 4 stopped there and discarded
// whatever came AFTER the terminator on that same line along with the rest of it — R4-P2-01 found that
// this deletes authored, visible text with no trace (19.7% of a well-formed-comments generated corpus)
// and is inconsistent with the heading path, which was never block-level and always kept its own tail.
// Round 5: the remainder is re-attached to whichever construct (bare line / list item / quoted line)
// the block opened inside — see commentBlockRemainder / reattachCommentRemainder below — and re-enters
// the SAME per-line dispatch this loop already runs on any ordinary line. This is not the R3-P2-01/02/03
// mistake returning: that pre-pass joined fragments from TWO DIFFERENT lines the block parser had not
// looked at yet; a remainder is confined to the ONE physical closing line and replaces only that line's
// own dispatch turn — nothing from an earlier line is ever concatenated onto it. If no closing line
// exists anywhere in the rest of the document, the opener is UNTERMINATED — round 3, point 3 of the
// design (a policy change from rounds 1-2's "deletes to end of document", itself R3-P3-04's own complaint: silently
// deleting the rest of a page on an author's typo is hostile to ordinary site ownership) — and is left
// alone entirely: not treated as a comment-block open at all, so it falls through to whatever it
// otherwise is (most often a paragraph line), where escapeInline's own unterminated rule renders it as
// literal, visible, escaped text. Once a fence is open, its lines are never examined for a comment
// open (the fence loop below has its own closing-marker scan and nothing else); once a comment block
// is open, its lines are never examined for a fence, a heading, anything (this scan only looks for the
// terminator substring) — the two constructs can never disagree about which one a line belongs to,
// because only one of them is ever asked.
//
// nextCommentCloser(lines)[k] = the smallest line index ≥ k that contains `-->` or `--!>`, or -1 if
// none exists in lines[k:] — computed ONCE per bodyHtml() call, in one backward pass over `lines`
// (O(total document length): each line's own substring search is paid once, not once per candidate
// opener). isCommentBlockOpen(lines[i]) is then an O(line length) check and the lookup is O(1), so a
// document with N candidate openers costs O(N) lookups + O(total consumed lines) of actual consumption
// — never re-scanning a line already ruled in or out, the same non-overlap argument commentTerminatorEnd
// itself relies on (see that function's comment).
function lineHasCommentCloser(line) {
  return line.indexOf('-->') !== -1 || line.indexOf('--!>') !== -1;
}
function nextCommentCloser(lines) {
  const next = new Array(lines.length);
  let nearest = -1;
  for (let k = lines.length - 1; k >= 0; k--) {
    if (lineHasCommentCloser(lines[k])) nearest = k;
    next[k] = nearest;
  }
  return next;
}
// A leading run of whitespace → its CommonMark column width (§2.2): a tab advances to the next
// MULTIPLE OF 4, not a fixed 4 columns per tab — so it always reaches column ≥4 from any starting
// column 0-3 (round 5, R4-P2-02). Shared by isCommentBlockOpen below and bodyHtml's own indented-
// paragraph carve-out (the `indented` check, P2-04), so a tab is treated the SAME way in both guards
// instead of falling between them (a bare-space check on one side and nothing on the other — the gap
// the review found: neither "≤3 spaces" nor "4+ spaces" ever matched a tab, so a tab-indented
// comment-only line reached neither the comment-block path nor the literal-indented path and fell
// through to an ordinary, now-empty, paragraph — `<p></p>`).
//
// 🩸 round 6 (R5-P2-02): round 5 only widened the tab case — every OTHER whitespace character was
// still counted as zero (the loop's `else break`), while RE_QUOTE_LINE and RE_LIST_ITEM, right below,
// already match a comment-only line's leading whitespace with JS `\s` — which is NBSP (U+00A0), the
// ideographic space (U+3000, an ordinary Chinese/Japanese paragraph indent — `　　<!-- note -->` is
// nothing exotic on this product), em space (U+2003), VT and FF included. A line indented with any of
// those fell into the same crack the tab used to: not `<4` cleanly counted (so no comment-block
// consumption) and never reaching the `>=4` literal-indented carve-out either at its true visual width,
// so its content silently trimmed away to an empty `<p></p>`. Round 6's fix made every non-tab
// whitespace character in that same `\s` class count as exactly ONE column, same as an ordinary space.
//
// 🩸 round 7 (R6-P2-01): that was wrong. CommonMark §2.2 defines indentation as SPACES AND TABS
// ONLY — every other `\s` character contributes ZERO columns, not one, to the 4-column decision that
// gates bodyHtml's `indented` carve-out (the ONE path that deliberately keeps a comment's raw text —
// see commentBlockCandidate below). Counting it as one column let four columns of ANY such whitespace
// reach that carve-out and PUBLISH an ordinary author note, escaped but visible, on the page — the
// review measured it at 24/24 of the BMP's `\s` characters, and a bare byte-order mark (invisible in
// an editor, added by some Windows tools without asking) ahead of a legal 3-space indent was enough to
// trigger it. A run of such whitespace still stops the count outright (`else break`, unchanged): it is
// not indentation, so counting continues nowhere, and the line stays at whatever column a PRECEDING
// space/tab already put it — 0 if it opens the line, same as before round 6. A comment-only line
// still reaches isCommentBlockOpen's own `\s*` widening below at that column and is consumed clean;
// only the 4-column carve-out's population changed.
function leadingIndentCols(line) {
  let col = 0;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '\t') col += 4 - (col % 4);
    else if (c === ' ') col++;
    else break;
  }
  return col;
}
// The text a comment-block open is judged against: strip ONE leading quote (`> `) or list-item
// (`- `/`1. `/…) marker — "after any list/quote prefix" — else the raw line. A 4+-COLUMN-indented line
// (spaces, a tab, or any mix — see leadingIndentCols above) is deliberately NOT stripped further and
// NOT recognised here (P2-04's literal-indented-paragraph carve-out survives unchanged: CommonMark
// itself gives an indented code block priority over an HTML block start, and this renderer's
// paragraph-level indented carve-out mirrors exactly that).
function commentBlockCandidate(line) {
  const q = RE_QUOTE_LINE.exec(line);
  if (q) return q[1];
  const l = RE_LIST_ITEM.exec(line);
  if (l) return l[3];
  return line;
}
function isCommentBlockOpen(line) {
  const s = commentBlockCandidate(line);
  // round 6 (R5-P2-02): was `[ \t]*` — matched leadingIndentCols' OWN column count (see above) only
  // for space and tab; any other `\s` character in the lead (NBSP, U+3000, em space, VT, FF) made this
  // regex fail even when leadingIndentCols correctly said "under 4 columns", so the line fell through
  // to neither this comment-block path nor the `>=4` literal-indented one. `\s*` matches the same class
  // leadingIndentCols now counts and RE_QUOTE_LINE/RE_LIST_ITEM already match elsewhere in this file.
  return leadingIndentCols(s) < 4 && /^\s*<!--/.test(s);
}
// If lines[i] opens a comment block AND a closer exists at or after it, returns the index of the FIRST
// line after the consumed block (the caller sets `i` to this and emits nothing for the span). Returns
// -1 otherwise — either lines[i] isn't an opener, or it is but is unterminated (see above: left alone).
function commentBlockEnd(lines, i, nextCloser) {
  if (!isCommentBlockOpen(lines[i])) return -1;
  const j = nextCloser[i];
  return j === -1 ? -1 : j + 1;
}

// round 5 (R4-P2-01): the text AFTER the terminator on a comment-block's closing line. The block still
// swallows every line it spans WHOLE — an interior line vanishes completely, no exceptions — but
// whatever the author wrote after the terminator on the LAST one is not comment text: it is the
// surviving content of whichever construct (a bare line, a list item, a quoted line) the block opened
// inside, and rounds 3-4 discarded it along with the rest of that line (19.7% content loss on a
// well-formed-comments generated corpus, per the round-4 review's fuzz). Located with the SAME "first
// `-->` or `--!>`, whichever comes first" scan commentTerminatorEnd already runs for the inline path —
// one more call, on the one line the block actually closes on, never the whole document again.
function commentBlockRemainder(lines, closeIdx) {
  const line = lines[closeIdx];
  const end = commentTerminatorEnd(line, 0, line.length);
  return end === -1 ? '' : line.slice(end);
}
// Put that remainder back where it came from: re-arm the SAME marker `lines[openIdx]` opened with — a
// comment can only open a block when `<!--` is the first non-space content AFTER that marker (see
// isCommentBlockOpen), so the marker itself was never consumed and is still sitting there, unread, on
// the OPENING line — then mutate `lines[closeIdx]` IN PLACE to read as an ordinary line of that same
// construct, so it falls straight back into the SAME per-line dispatch every real line already goes
// through (fence / quote / list / table / heading / paragraph, all below).
//
// This is deliberately NOT a second opinion about the document, the thing R3-P2-01/02/03 killed: it
// never joins fragments from two DIFFERENT lines the way the round-1/2 document-wide textual pre-pass
// did. The remainder always comes from exactly ONE physical line — the closing line — and replaces
// that one line's own dispatch role; nothing from any earlier line is ever concatenated onto it. A bare
// opener's remainder is handed back completely unmarked, so it is free to become a paragraph, or — if
// it happens to look like one — a fence/heading/list/table start of its own, exactly as any other
// ordinary source line would (task item 1's "the fence must still open" case): that is the standard
// per-line dispatch doing its normal job on a normal line, not a resurrected cross-fragment join.
// `lines` is bodyHtml's own local array (born from `body.split('\n')`), never shared with anything a
// caller could observe, so mutating one element in place is a plain O(1) assignment — not a per-comment
// O(document length) copy, which on a document built mostly of such comments would reintroduce exactly
// the quadratic shape this file's whole review history has been fighting (R2-P1-01, R4-P3-07).
//
// 🩸 round 6 (R5-P2-01): `nextCloser` is computed ONCE, over the ORIGINAL lines, before this function
// ever runs — nextCloser[closeIdx] records that the ORIGINAL lines[closeIdx] contained `-->`/`--!>`.
// The mutation above can make that false: the remainder text this function writes into lines[closeIdx]
// is everything AFTER the terminator, so the terminator itself is gone from the line once this returns.
// If nobody corrects nextCloser[closeIdx], the caller's NEXT lookup of it still says "this line has a
// closer, right here" — so a remainder that itself opens a fresh, unterminated `<!--` (e.g. the second
// half of `'<!-- a --> <!-- b'`) gets treated as a TERMINATED comment block closing on its own now-
// closer-less line: commentBlockEnd trusts the stale fact, commentBlockRemainder finds no terminator on
// the mutated line and returns '', and the caller consumes the line for a block that (per this same
// mutation) doesn't end there — the reattached text vanishes with no trace, exactly the silent-deletion
// family R4-P2-01 was fixed to close. Recomputed here, in the one caller that can invalidate the fact,
// for exactly the one index that changed — an O(line length) rescan once per reattach, not a second
// O(document length) backward pass, so this cannot reintroduce the quadratic the comment above rules
// out. Falling forward to nextCloser[closeIdx + 1] (already correct — untouched by this mutation) keeps
// the O(1)-amortised argument intact: no line's closer-membership is ever computed more than a constant
// number of extra times across the whole document.
function reattachCommentRemainder(lines, nextCloser, openIdx, closeIdx, remainder) {
  const q = RE_QUOTE_LINE.exec(lines[openIdx]);
  const l = !q && RE_LIST_ITEM.exec(lines[openIdx]);
  lines[closeIdx] = q ? '> ' + remainder : l ? l[1] + l[2] + ' ' + remainder : remainder;
  nextCloser[closeIdx] = lineHasCommentCloser(lines[closeIdx]) ? closeIdx
    : (closeIdx + 1 < lines.length ? nextCloser[closeIdx + 1] : -1);
}

// A raw markdown body → HTML. A line-walking block parser: fenced code (verbatim, the `#`/`>`/`|`/`-`
// inside it are NOT parsed as blocks), blockquote, lists (ul/ol), GFM tables, plus paragraphs and
// pure-image figures. Inline marks + inline images via inlineHtml. Zero JS; reef-token styled (st-*).
// 🔴 RENDER-only: parse/serialize store the body verbatim — HTML-comment blocks and escapeInline's own
// inline comment-consumption both run only on the copy bodyHtml renders from, never on stored body.
// 🔴 An HTML-comment block (see the section above) is recognised IN THIS LOOP, at the same point fences/
// quotes/lists/headings are, so a block whose entire content was a comment never enters `lines` as
// anything to render: no empty `<p></p>`/`<h1></h1>`/`<li></li>` is ever produced for it (R2-P2-03),
// because this loop never sees it as a blank-content block in the first place. A comment-only HEADING
// is the one shape that ISN'T caught by the line-open check (its first character is `#`, not `<!--`):
// it is still recognised as a heading, and dropped afterward when its inline content resolves empty
// (R3-P2-02, see the heading branch below) — never as a bare `<h1>#</h1>` or a merged paragraph.
// The RUN of quote blocks starting at `lines[i]` (blank-line separated blocks are one run, because
// a dialogue is a sequence of them and has to be grouped). Returns the blocks and where the run
// ends. Block comments inside the run are handled exactly as bodyHtml handles them elsewhere
// (R5-P2-01 / P2-01), which is why this mutates `lines`/`nextCloser` through the same helpers.
function collectQuoteRun(lines, i, nextCloser) {
  const blocks = [];
  while (i < lines.length) {
    const cEnd = commentBlockEnd(lines, i, nextCloser);
    if (cEnd !== -1) {                                                        // block comment mid-quote-run
      const closeIdx = nextCloser[i];                                         // R5-P2-01: capture first
      const remainder = commentBlockRemainder(lines, closeIdx);
      if (remainder.trim()) { reattachCommentRemainder(lines, nextCloser, i, closeIdx, remainder); i = closeIdx; continue; } // P2-01: keep the tail
      i = cEnd; continue;
    }
    if (!RE_QUOTE_LINE.test(lines[i])) {
      if (!lines[i].trim() && i + 1 < lines.length && RE_QUOTE_LINE.test(lines[i + 1])) { i++; continue; }
      break;
    }
    const buf = [];
    while (i < lines.length) {
      const cEnd2 = commentBlockEnd(lines, i, nextCloser);
      if (cEnd2 !== -1) {
        const closeIdx = nextCloser[i];                                       // R5-P2-01: capture first
        const remainder = commentBlockRemainder(lines, closeIdx);
        if (remainder.trim()) { reattachCommentRemainder(lines, nextCloser, i, closeIdx, remainder); i = closeIdx; continue; } // P2-01
        i = cEnd2; continue;
      }
      if (!RE_QUOTE_LINE.test(lines[i])) break;
      buf.push(RE_QUOTE_LINE.exec(lines[i])[1]); i++;
    }
    blocks.push(buf);
  }
  return { blocks, i };
}

// One verdict for the whole run — see RE_BOLD_HEAD. `turns[b]` is the turn for block b, or null;
// when the run is demoted every entry is null and `demoted` says why the shape was refused.
function classifyQuoteRun(blocks) {
  const turns = blocks.map(dialogueTurn);
  const boldHeaded = blocks.map((b) => RE_BOLD_HEAD.test((b[0] || '').trim()));
  const demoted = turns.some(Boolean) && blocks.some((_, b) => boldHeaded[b] && !turns[b]);
  return { turns: demoted ? blocks.map(() => null) : turns, boldHeaded, demoted };
}

// What the renderer would make of every quote run in a body — for the editing door, so a warning
// can say "these blocks would be chat bubbles and these would not" from the renderer's OWN
// judgment instead of a second copy of the rule. Read-only; the markdown is not rendered.
function quoteRunReport(body) {
  const lines = String(body || '').split('\n');
  const nextCloser = nextCommentCloser(lines);
  const runs = [];
  for (let i = 0; i < lines.length;) {
    if (!RE_QUOTE_LINE.test(lines[i])) { i++; continue; }
    const start = i;
    const collected = collectQuoteRun(lines, i, nextCloser);
    i = collected.i;
    const blocks = collected.blocks.filter((b) => quoteParas(b).length);
    if (!blocks.length) continue;
    const verdict = classifyQuoteRun(blocks);
    const heads = blocks.map((b) => (b[0] || '').trim());
    const turnCount = verdict.turns.filter(Boolean).length;
    runs.push({
      line: start + 1,
      blocks: blocks.length,
      heads,
      boldHeaded: verdict.boldHeaded.filter(Boolean).length,
      turns: turnCount,
      names: verdict.turns.filter(Boolean).map((t) => t.name),
      dialogue: turnCount > 0,
      demoted: verdict.demoted,
    });
  }
  return runs;
}

// Join a paragraph's soft-wrapped source lines into one fragment (see bodyHtml's own comment at the
// call site for the CJK and `・`/`※` rules). `br` is bodyHtml's hard-break placeholder.
//
// 🩸 tile#30: this loop used to live inline in bodyHtml, grow ONE string with `+=` and ask it
// `endsWith(BR)` and `slice(-1)` every line. `+=` makes a rope, and reading a rope's last character
// flattens it — a copy of the whole paragraph so far, per line: quadratic in the paragraph (plain
// prose, no comment syntax, went 0.7s → 8.5s from 256 KiB to 1 MiB; 256 KiB of `<\n` took ~7s). The
// pieces go into an array joined once, and the rule reads `tail` — the last br.length characters
// joined so far, which is all `endsWith(br)` and `slice(-1)` ever looked at — so each line costs its
// own length, not the paragraph's. Same rule, same answer; the cost is the only thing that changed.
// It is its own function so the test beside "linear on 1 MiB of bare `<`" can charge every string
// method call in here with its receiver's length — the flattening cost — which makes a method call
// on a growing accumulator show up as a quadratic COUNT, independent of machine speed.
function softJoin(lines, br, cjk) {
  const pieces = lines.length ? [lines[0]] : [];
  let tail = lines.length ? lines[0].slice(-br.length) : '';
  for (let k = 1; k < lines.length; k++) {
    const next = lines[k];
    const gap = tail.endsWith(br) ? ''
      : /^[・※]/.test(next.trim()) ? br
      : (cjk.test(tail.slice(-1)) && cjk.test(next.trim().slice(0, 1))) ? ''
      : ' ';
    pieces.push(gap, next);
    tail = (tail + gap + next).slice(-br.length);
  }
  return pieces.join('');
}

// opts.dialogue: a dialogueContext() shared across every bodyHtml call that makes up ONE page, so
// bubble sides are decided per page (#68). Absent → one per call, which is one per page for
// every caller that renders a body in a single call (all of renderSiteToHtml's sections).
// `data-src="<first>-<last>"`: the 0-based, inclusive lines of the page Markdown a block was drawn
// from, for an editing preview that must map a tapped element back to its source (the text-edit
// coral). Only when the caller passes `srcLine` — the page line the body's first line is on, i.e.
// a section parsed with `{ sourceLines: true }` — and '' otherwise, so every other render is
// byte-identical. `at`/`to` are indexes into the body's own lines.
function srcAttr(opts, at, to) {
  return opts && typeof opts.srcLine === 'number' ? ' data-src="' + (opts.srcLine + at) + '-' + (opts.srcLine + to) + '"' : '';
}

// reef#5153: the inline options body text renders with — autolink on, except inside a whole-cell
// link (`opts.inLink`), where a link would be an <a> inside an <a> and take the cell's link apart.
function bodyInline(opts) { return opts && opts.inLink ? undefined : AUTOLINK; }
function bodyHtml(body, opts) {
  if (!body) return '';
  const dialogue = (opts && opts.dialogue) || dialogueContext();
  const inl = bodyInline(opts);                                               // reef#5153: body text autolinks
  // Who says whether a heading may carry its `{#id}`: the caller's page-wide context, this body alone
  // when there is none, nobody (the ids are dropped) when the caller passes null.
  let headingIds = opts && opts.headingIds;
  const lines = String(body).split('\n');
  const nextCloser = nextCommentCloser(lines);                                 // see the section above
  const out = [];
  let i = 0;
  while (i < lines.length) {
    if (!lines[i].trim()) { i++; continue; }                                  // blank → block boundary

    const cEnd = commentBlockEnd(lines, i, nextCloser);                        // HTML-comment block
    if (cEnd !== -1) {                                                        // consumed — except (P2-01)
      // 🩸 round 6 (R5-P2-01): closeIdx is captured BEFORE reattachCommentRemainder can touch
      // nextCloser[closeIdx] — the re-dispatch below must land on the ORIGINAL closing line, not
      // whatever nextCloser[closeIdx] is recomputed to mean once the mutation makes it stale.
      const closeIdx = nextCloser[i];
      const remainder = commentBlockRemainder(lines, closeIdx);                // any text AFTER the
      if (remainder.trim()) { reattachCommentRemainder(lines, nextCloser, i, closeIdx, remainder); i = closeIdx; continue; } // terminator, kept
      i = cEnd; continue;                                                     // no remainder: emits nothing
    }

    const f = RE_FENCE_OPEN.exec(lines[i]);                                    // fenced code (verbatim)
    if (f) {
      const marker = f[2], lang = f[3].trim(), buf = [];
      const close = new RegExp('^\\s*' + marker);
      i++;
      while (i < lines.length && !close.test(lines[i])) { buf.push(lines[i]); i++; }
      i++;                                                                     // skip closing fence
      // The info string may carry more than a language (` ```js title="a.js" `), so the class takes
      // its FIRST token — the whole string used to land in the attribute, which for a multi-token
      // fence produced a class nobody could select on.
      const langName = lang.split(/\s+/)[0];
      // Highlighted only when the language is one highlight.js actually knows; otherwise the body is
      // escaped text exactly as before. An unlabelled fence is the common case on a devlog — terminal
      // output, checksums, boot logs — and painting those would be inventing structure that is not there.
      const codeHtml = knowsLanguage(langName)
        ? highlightCode(buf.join('\n'), langName, { prefix: 'st' })
        : escHtml(buf.join('\n'));
      out.push('<pre class="st-code"><code' + (langName ? ' class="language-' + escAttr(langName) + '"' : '') + '>' + codeHtml + '</code></pre>');
      continue;
    }

    if (RE_QUOTE_LINE.test(lines[i])) {                                        // blockquote / dialogue
      // Collect the whole RUN of quote blocks (blank-line separated) in one go, because a dialogue
      // is a sequence of them and has to be grouped. Blocks that are not turns are emitted as the
      // same `<blockquote class="st-quote">` as before, one per block — byte-identical output for
      // every body that contains no dialogue.
      const collected = collectQuoteRun(lines, i, nextCloser);
      const blocks = collected.blocks;
      i = collected.i;
      const verdict = classifyQuoteRun(blocks);
      let run = [];
      const flushRun = () => { if (run.length) { out.push(renderDialogue(run, dialogue, inl)); run = []; } };
      for (let b = 0; b < blocks.length; b++) {
        const buf = blocks[b];
        const turn = verdict.turns[b];
        if (turn) { run.push(turn); continue; }
        flushRun();
        const callout = calloutHead(buf);                                     // `> [!type]` — see RE_CALLOUT_HEAD
        // a blank quote line (`>` with no text) separates paragraphs inside the quote.
        const paras = quoteParas(callout ? callout.buf : buf);
        // R2-P2-03: a quote block whose only line was `> <!-- comment -->` never reaches `buf` at all
        // (the block-comment check above swallows the whole line before it is collected) — `buf` comes
        // out empty, quoteParas' own filter(Boolean) already drops the resulting empty paragraph, and
        // this guard keeps an empty `<blockquote>` shell from being emitted for it either.
        if (!paras.length) continue;
        out.push('<blockquote class="st-quote' + (callout ? ' st-callout-' + callout.type : '') + '">' + paras.map((p, n) => '<p' + (n === 0 && callout?.titled ? ' class="st-callout-title"' : '') + '>' + inlineHtml(p, inl) + '</p>').join('') + '</blockquote>');
      }
      flushRun();
      continue;
    }

    if (RE_LIST_ITEM.test(lines[i])) {                                         // list (ul/ol, nestable)
      const items = [];
      while (i < lines.length) {
        const cEnd = commentBlockEnd(lines, i, nextCloser);                    // block comment mid-list-run
        if (cEnd !== -1) {
          const closeIdx = nextCloser[i];                                     // R5-P2-01: capture first
          const remainder = commentBlockRemainder(lines, closeIdx);
          if (remainder.trim()) { reattachCommentRemainder(lines, nextCloser, i, closeIdx, remainder); i = closeIdx; continue; } // P2-01: keep the item's tail
          i = cEnd; continue;
        }
        if (!RE_LIST_ITEM.test(lines[i])) break;
        const m = RE_LIST_ITEM.exec(lines[i]);
        items.push({ indent: m[1].length, ordered: /^\d+[.)]/.test(m[2]), text: m[3], src: srcAttr(opts, i, i) });
        i++;
      }
      out.push(renderList(items, inl));
      continue;
    }

    if (isTableStart(lines, i)) {                                             // GFM table (headered)
      const header = splitTableRow(lines[i]); i += 2;                          // header + separator
      const rows = [];
      while (i < lines.length && RE_TABLE_ROW.test(lines[i])) { rows.push(splitTableRow(lines[i])); i++; }
      const thead = '<thead><tr>' + header.map((c) => '<th>' + cellHtml(c, inl) + '</th>').join('') + '</tr></thead>';
      const tbody = '<tbody>' + rows.map((r) => '<tr>' + r.map((c) => '<td>' + cellHtml(c, inl) + '</td>').join('') + '</tr>').join('') + '</tbody>';
      out.push('<table class="st-table">' + thead + tbody + '</table>');
      continue;
    }

    if (isHeadlessTableStart(lines, i)) {                                     // headerless def-list table
      const rows = [];
      while (i < lines.length && RE_TABLE_ROW.test(lines[i]) && !isTableSeparator(lines[i])) { rows.push(splitTableRow(lines[i])); i++; }
      const tbody = '<tbody>' + rows.map((r) => '<tr>' + r.map((c) => '<td>' + cellHtml(c, inl) + '</td>').join('') + '</tr>').join('') + '</tbody>';
      out.push('<table class="st-table" data-headless>' + tbody + '</table>');
      continue;
    }

    // tile#291: `---` alone at the start of a block is a rule (what the editor's `rule` tool writes,
    // and what cardtile draws). Only here, never in isBlockStart: a `---` directly under a paragraph
    // line keeps joining that paragraph, as it did. Four spaces of indent stays literal, as for comments.
    if (RE_RULE_LINE.test(lines[i])) { out.push('<hr' + srcAttr(opts, i, i) + '>'); i++; continue; }

    const h = headingParts(lines[i]);                                         // ATX heading (### Section)
    if (h) {
      const lv = Math.min(h[0].length, 6);
      const { text, id } = splitHeadingId(h[1]);
      const html = inlineHtml(text, inl);
      // R3-P2-02: a comment-only heading (`# <!-- title -->`) is not a heading at all once its inline
      // content is removed — drop it entirely (no `<h1></h1>`, and the line is NOT reprocessed as a
      // paragraph either: it consumed its own `#` marker as a heading, full stop). A heading with any
      // other content — including one that merely CONTAINS a comment alongside real text — still emits.
      if (html.trim()) {
        if (id && headingIds === undefined) headingIds = headingIdContext();
        const own = id && headingIds && headingIds.claim(id, text, i) ? headingIdAttr(id) : '';
        out.push('<h' + lv + own + srcAttr(opts, i, i) + '>' + html + '</h' + lv + '>');
      }
      i++; continue;
    }

    const para = [], paraAt = i;                                              // paragraph / figure
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines, i, nextCloser)) { para.push(lines[i]); i++; }
    // `linkRows` (a prose body): a paragraph that is ONLY links is a button row, here, where it was
    // written — read off the paragraph's source lines, the same test a hero's CTA row uses. Decided
    // before inlineHtml runs: that call would render (and, for a disallowed scheme, report) the
    // links a second time.
    const paraSrc = para.join('\n').trim();
    // tile#148: a paragraph that is ONLY a YouTube link is a player, in every body (a post, a prose
    // section, a FAQ answer…). Asked before the link-row test, which would otherwise make it a button.
    // Three bodies keep the paragraph they had: one inside a whole-cell link (`opts.inLink` — a grid,
    // gallery or carousel cell with an href; the player is an <a> itself, and an <a> inside an <a>
    // is closed by the HTML parser, taking the cell's link apart), and one whose every line is
    // 4-space indented (CommonMark's "this is literal" signal, honoured below for comments too).
    const yt = opts && opts.inLink ? null : youtubeLine(paraSrc);
    if (yt && !para.every((ln) => leadingIndentCols(ln) >= 4)) {
      if (opts && opts.youtube) opts.youtube.push(yt);
      out.push(youtubeLineHtml(yt));
      continue;
    }
    const links = opts && opts.linkRows ? linksOnly(paraSrc) : null;
    if (links) {
      const back = isBackLink(paraSrc, links);
      out.push(linkButtonsHtml(links.map((m, k) => ({ label: m[1].trim(), href: m[2].trim(), primary: k === 0 && !back, plain: back })), opts.linkRows));
      continue;
    }
    // A paragraph whose EVERY line carries CommonMark's own "this is literal" signal — 4+ leading
    // spaces — keeps comment-stripping OFF (issue #496 P2-04): this renderer does not implement
    // indented code blocks (no `<pre>` here, just the ordinary <p> below), but the signal itself is
    // still honoured for the one thing this round's fix can silently delete. The indentation is
    // gone by the time `t` exists (the .trim() below removes it, same as before this fix ever
    // existed — a 4-space and a 0-space one-line paragraph render byte-identical either way), so the
    // check has to happen here, against `para`'s ORIGINAL lines, before that trim, or not at all.
    const indented = para.length > 0 && para.every((ln) => leadingIndentCols(ln) >= 4);
    // a line ending in "  " (two trailing spaces, standard markdown hard-break convention) forces
    // a <br> at that point instead of the default soft-wrap-to-space join. General — opt-in per
    // line, so ordinary multi-line source paragraphs (the vast majority) are unaffected. First
    // needed for a Wix-sourced rich-text hero whose copy hard-breaks mid-sentence. Uses a private
    // placeholder (not literal `<br>`) because inlineHtml escapes the whole string before marking
    // bold/italic — a literal tag here would render as visible text, not a real line break.
    const BR = 'ST-BR-TOKEN';
    // 🩸 Soft-wrapped lines were joined with a plain space, which is wrong twice over for CJK copy.
    // (a) CJK has no inter-word space, so `…制作は、\nあなたの…` came out as `…制作は、 あなたの…`
    //     — a visible gap after the comma that no Japanese typesetter would put there.
    // (b) A line starting with `・` is a BULLET in Japanese/Chinese prose, and the author means one
    //     per line. Joining them produced `<p>・A ・B ・C ・D</p>` — a run-on where the source (and
    //     the site being recast) shows a list. One recast site alone carried 530 such lines;
    //     rewriting them by hand is not the fix, joining them correctly is.
    // Latin↔CJK boundaries KEEP the space: that is a real word gap, and removing it would glue
    // an ASCII wordmark onto the kana beside it.
    const CJK = /[\u2E80-\u303F\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/;
    // `.trimEnd()` was `.replace(/\s+$/, '')`: the same characters, but that regex re-walked a run of
    // spaces in the middle of the line once per space (whitespace-run-cost.test.mjs).
    const marked = para.map((ln, idx) => (idx < para.length - 1 && /  $/.test(ln) ? ln.trimEnd() + BR : ln));
    const t = softJoin(marked, BR, CJK).split(BR + ' ').join(BR).trim();
    const html = inlineHtml(t, indented ? { stripComments: false } : inl).split(BR).join('<br>');
    // A paragraph of ONLY images is a figure, and its children are the images and nothing else. The
    // soft line breaks and spaces between the images are source layout: written into the figure as
    // whitespace text they sat between the images that `> .st-img ~ .st-img`, `:first-child` and a
    // lightbox's `.st-figure .st-img` count on (reef#1933: a real site writes eight images one per
    // line, single newlines, one paragraph). So the figure is rendered from the image tokens alone,
    // in source order, at the markdown level — before inlineHtml, not by editing its HTML after.
    // A HARD break (two trailing spaces) is the author asking for a line break: `t` then carries the
    // break token, isImageOnly says no, and the paragraph stays `<p><img><br><img></p>`.
    if (isImageOnly(t)) {
      const toks = [...bracketMatches(t, MD_IMAGE), ...bracketMatches(t, WIKI_IMAGE)].sort((x, y) => x.index - y.index);
      let end = -1, src = '';
      for (const m of toks) { if (m.index < end) continue; src += m[0]; end = m.index + m[0].length; }
      out.push('<figure class="st-figure">' + inlineHtml(src, indented ? { stripComments: false } : undefined) + '</figure>');
      continue;
    }
    out.push('<p' + srcAttr(opts, paraAt, i - 1) + '>' + html + '</p>');
  }
  return out.join('\n');
}

// A `cta`/`button` param value → an anchor, or '' if absent. Accepts {label,href} or a bare string.
function ctaHtml(val, cls) {
  if (!val) return '';
  // The single filled hero CTA carries no arrow by design (it's the headline action, not a link
  // in a row); it still follows the shared new-tab rule for external destinations (2026-07-13).
  // 🩸 round 2, P1-1: this built `href` with escAttr alone — the same author-controlled Markdown
  // `cta="…"→href` destination `inlineHtml` scheme-checks, reaching a live href unchecked one
  // emitter over. A disallowed destination now degrades to the same plain `<span>` the bare-string
  // branch below already renders, never a live `javascript:`/`data:` href.
  if (typeof val === 'object') {
    if (!isSafeHref(val.href || '')) return '<span class="' + cls + '">' + escHtml(val.label || '') + '</span>';
    return '<a class="' + cls + '" href="' + escHrefAttr(val.href || '#') + '"' + targetAttrs(linkKind(val.href, val.label)) + '>' + escHtml(val.label || '') + '</a>';
  }
  return '<span class="' + cls + '">' + escHtml(val) + '</span>';
}

// cta body → { buttons:[{label,href}], caption }. A paragraph that is ONLY markdown
// links (separated by `·`/whitespace) becomes BUTTONS (a cta can have N buttons, e.g.
// donate's Give once + Monthly); everything else stays caption prose. A link here is CTA_LINK, the
// shape of /\[([^\]]+)\]\(([^)]+)\)/g (see bracketMatches).
function splitCtaBody(body) {
  const buttons = [], caption = [];
  String(body || '').split(/\n\s*\n/).forEach((para) => {
    const p = para.trim(); if (!p) return;
    const links = linksOnly(p);
    const onlyLinks = !!links;
    if (onlyLinks) { for (const m of links) buttons.push({ label: m[1].trim(), href: m[2].trim() }); }
    else caption.push(p);
  });
  return { buttons, caption: caption.join('\n\n') };
}

// Render a cta's full button row: primary (from the `button=` param, filled) + any body
// link-buttons (secondary, outline). Every button's affordance is the signet-arrow picked by
// linkKind — see ctaButtonsHtml. (Decorative Lucide glyphs like heart/envelope were removed as
// button icons on 2026-07-13: a mark inside a button contradicts its arrow. If a site wants a
// heart/envelope it belongs OUTSIDE the button.)
function ctaButtonsHtml(pmButton, body, pmIcon) {
  const { buttons, caption } = splitCtaBody(body);
  const primary = pmButton ? [typeof pmButton === 'object' ? pmButton : { label: String(pmButton), href: '#' }] : [];
  const all = primary.concat(buttons);
  // Affordance = a signet-arrow chosen by link kind — see linkKind (design 2026-07-13). The old
  // icon=heart / mailto→envelope glyph rules are gone: decorative marks never sit inside a button.
  // `pmIcon` is intentionally ignored now (kept in the signature for Cta.astro call-site compat).
  // 🩸 round 2, P1-1: every button here comes from `splitCtaBody`/`CTA_LINK` — the same author
  // Markdown destination `inlineHtml` scheme-checks — but this loop built `href` with escAttr
  // alone. A disallowed destination degrades to the button's OWN classes on a `<span>` (no href,
  // no live link), keeping its label and arrow visible rather than vanishing.
  const row = all.length ? '<div class="st-cta-btns">' + all.map((b, idx) => {
    const cls = 'st-cta-btn ' + (idx === 0 ? 'st-cta-btn-primary' : 'st-cta-btn-secondary');
    if (!isSafeHref(b.href || '')) return '<span class="' + cls + '">' + escHtml(b.label) + '</span>';
    const kind = linkKind(b.href, b.label);
    return '<a class="' + cls + '" href="' + escHrefAttr(b.href || '#') + '"' + targetAttrs(kind) + '>' +
      escHtml(b.label) + '<span class="st-cta-arrow" aria-hidden="true">' + affordanceArrow(kind, 16) + '</span></a>';
  }).join('') + '</div>' : '';
  return { row, caption };
}

// cta caption position. Default: caption renders AFTER the buttons (the "buttons-first belt"). A
// `caption=before` param flips to caption→buttons — the same reading order `social` uses — so a
// marketing card can LEAD with its blurb without dropping to an `embed` hand-roll (dogfood #68: the
// coral couldn't express caption-first, which pushed agents off the born-valid path). This reorders
// the real DOM, so the reading order is correct for screen readers too — not a CSS `order` illusion.
//
// 🩸 2026-08-28. This took the whole `pm` bag and reached inside for `pm.caption`. It works, and it
// is invisible: the table of "which params each coral reads" is DERIVED by scanning a section
// component for `pm.<name>`, so a param read inside a helper that was handed the bag appears in no
// component and the write-time checker reported `caption= … read by nothing` on a param that
// reorders the DOM. A checker that is wrong is worse than no checker — an author who trusts it
// deletes working markup. So the READ happens at the call site, in the component, where the thing
// deriving the table can see it; the helper takes the VALUE. Guarded by coral-params.test.mjs.
function ctaCaptionFirst(caption) {
  const v = caption && typeof caption === 'object' ? caption.label : caption;
  return v === 'before';
}

// ── the YouTube line (tile#148) ──────────────────────────────────────────────────────────────────
// A paragraph that is ONLY a YouTube video link — the bare address, or `[address](address)` with the
// label equal to the destination (what a migration writes when it had a player and no way to say so)
// — names a video and nothing else, so it renders as one: a click-to-play block. Anything with words
// in it is a link someone chose to label, and stays a link: `[watch this](https://youtu.be/…)`, a
// YouTube link inside a sentence, two links in one paragraph, a channel address.
//   → { id, start, href } | null. `src` is the paragraph's own source, trimmed.
function youtubeLine(src) {
  const s = String(src || '');
  if (!s || /\s/.test(s)) return null;   // one token: no second word, no second line
  let href = s;
  if (s[0] === '[') {
    const m = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(s);
    // A label is markdown text, so a converter may have backslash-escaped it (`v=a\_b`); compare it
    // as the reader sees it.
    if (!m || m[1].replace(/\\([!-\/:-@[-`{-~])/g, '$1') !== m[2]) return null;
    href = m[2];
  }
  const v = youtubeVideoOf(href);
  return v ? { id: v.id, start: v.start, href } : null;
}
// The block. Its accessible name, and the player's title, carry the video id, so three videos on
// one page do not announce identically (tile#150 N2); "YouTube" + an id needs no translation.
// 🔴 Nothing in it reaches Google before the visitor presses play: the poster is OUR path
// (yt.mjs posterPath — the site's Worker relays it, like the Card Worker does), and the player is
// created by YOUTUBE_LINE_SCRIPT only on that press, on youtube-nocookie. With no script it is the
// author's own link round a picture — it opens the video on YouTube, which is what the line did before.
const YT_PLAY_SVG = '<svg viewBox="0 0 68 48" width="68" height="48"><path d="M66.5 7.7a8.6 8.6 0 0 0-6-6C55.3 0 34 0 34 0S12.7 0 7.5 1.6a8.6 8.6 0 0 0-6 6.1A90 90 0 0 0 0 24a90 90 0 0 0 1.5 16.3 8.6 8.6 0 0 0 6 6C12.7 48 34 48 34 48s21.3 0 26.5-1.6a8.6 8.6 0 0 0 6-6.1A90 90 0 0 0 68 24a90 90 0 0 0-1.5-16.3z" fill="#f00"/><path d="M27 34l18-10-18-10z" fill="#fff"/></svg>';
// The opts a body inside a whole-cell link is rendered with (bodyHtml: no YouTube player there).
const IN_LINK = Object.freeze({ inLink: true });
function youtubeLineHtml(v) {
  return '<figure class="st-video st-video-youtube"><a class="st-video-yt" href="' + escHrefAttr(v.href) +
    '" target="_blank" rel="noopener" data-yt="' + v.id + '"' + (v.start > 0 ? ' data-yt-start="' + v.start + '"' : '') +
    ' aria-label="YouTube ' + v.id + '"><img class="st-video-yt-poster" src="' + posterPath(v.id) + '" alt="" loading="lazy" decoding="async">' +
    '<span class="st-video-yt-play" aria-hidden="true">' + YT_PLAY_SVG + '</span></a><script>' + YOUTUBE_LINE_SCRIPT + '</script></figure>';
}
// Every video a body shows as a YouTube line, in source order → [{ id, start, href, poster }]. Read
// off bodyHtml ITSELF (each block it emits is collected as it is emitted), not a second walk over the
// lines: a second walk is a second opinion about where a paragraph ends — a heading or a fence right
// above, a commented-out line — and the featured image then names a video the post does not show, or
// misses one it does (tile#150 review L2). Cheap exit first: no `youtu` in the body, no video.
function youtubeLines(body) {
  const text = String(body || '');
  if (!/youtu/i.test(text)) return [];
  const youtube = [];
  bodyHtml(text, { youtube });
  return youtube.map((v) => ({ ...v, poster: posterPath(v.id) }));
}

// A paragraph that is ONLY links (`[A](/a) · [B](/b)`, joined by `·`, `,` or whitespace) → its link
// matches; anything else → null. The one test both a hero's CTA row and a prose button row use.
function linksOnly(p) {
  const links = bracketMatches(p, CTA_LINK);
  return links.length > 0 && replaceMatches(p, CTA_LINK, () => '').replace(/[·,\s]+/g, '') === '' ? links : null;
}
// A lone "Back to X" link is return-to-listing navigation, drawn as a plain link, not a button.
function isBackLink(p, links) {
  return links.length === 1 && /^\[Back to /i.test(p);
}

// heroParts: a hero body → { text, buttons:[{label,href,primary}], image:{alt,src,href?}|null }. Lets a hero
// carry (in plain Markdown, in any order): lead prose paragraphs, ONE links-only paragraph that becomes
// the CTA button row (first link = primary/filled, rest = secondary/outline), and ONE standalone image
// that becomes the side art (for a `layout=split` two-column hero). General — any landing hero.
function heroParts(body) {
  const text = [], buttons = [], images = [];
  String(body || '').split(/\n\s*\n/).forEach((para) => {
    const p = para.trim(); if (!p) return;
    if (isImageOnly(p)) {
      // 🩸 fixed 2026-07-05: was a single `.exec` (no /g), so a paragraph with several images
      // written back-to-back on one line (e.g. a row of team avatars) only ever kept the
      // FIRST — the other 3 silently vanished. Loop both the markdown and wikilink forms.
      for (const m of bracketMatches(p, MD_IMAGE)) images.push({ alt: m[1], src: m[2] });
      for (const m of bracketMatches(p, WIKI_IMAGE)) images.push({ alt: (m[1] || '').split('/').pop(), src: m[1] });
      return;
    }
    // A linked image is side art too. Reuse the single-image grammar with balanced destinations
    // for heroes only; cells retain LINK_DEST, including its unbalanced-parenthesis behavior.
    const figure = cellHeading({ title: p }, FIGURE_LINK_DEST);
    if (figure.image && figure.href) {
      images.push({ ...figure.image, href: figure.href });
      return;
    }
    const links = linksOnly(p);
    const onlyLinks = !!links;
    // 🩸 general (2026-07-05, round 2): a lone "Back to X" link is return-to-listing navigation,
    // not a CTA — rendering it as a filled/outlined button adds real height nothing on live has.
    // Originally pulled it into `text` instead of `buttons`, but `text`/`buttons` render as two
    // separate groups (all text first, then all buttons) regardless of source order — when a
    // real button paragraph (e.g. "Interactive Demo") comes BEFORE the back-link in the markdown,
    // pulling the back-link into `text` reversed their visual order vs live (found on a live
    // /oss/liquidframe|demodeck|motifmint — DOM order was literally swapped). Keep it IN
    // `buttons` (preserves source order) but flag `plain:true` so the renderer draws it as a
    // plain link instead of button chrome.
    const singleBackLink = onlyLinks && isBackLink(p, links);
    if (onlyLinks) {
      for (const m of links) buttons.push({ label: m[1].trim(), href: m[2].trim(), primary: buttons.length === 0 && !singleBackLink, plain: singleBackLink });
    } else text.push(p);
  });
  // `image` = first (backward-compatible single-image heroes); `images` = ALL (multi-image side, e.g.
  // an ABOUT band with a cluster of character illustrations). Renderers that want the cluster read images.
  return { text: text.join('\n\n'), buttons, image: images[0] || null, images };
}

// socialParts: a `social` body → { caption, links:[{label,href,primary}] }. A "follow/social" band:
// caption prose + a row of social links (first = primary/filled, rest = outline). General — any
// follow / contact-links / "find us on" band. The button ROW renders AFTER the caption (heading →
// blurb → buttons), unlike `cta` (buttons-first belt).
function socialParts(body) {
  const { buttons, caption } = splitCtaBody(body);
  return { caption, links: buttons.map((b, i) => ({ ...b, primary: i === 0 })) };
}

// One row of hero/social buttons → HTML (first = primary filled, rest = secondary outline).
function linkButtonsHtml(buttons, cls) {
  if (!buttons.length) return '';
  // Every button carries a signet-arrow chosen by link kind — see linkKind (design 2026-07-13):
  // external → up-right + target=_blank, mailto/internal → right, all in the same tab family as
  // their destination. github.com links additionally keep the octocat mark before the label.
  const isGithub = (href) => !!href && /^https?:\/\/(www\.)?github\.com\//i.test(href);
  // `plain:true` entries (e.g. a trailing "Back to X" nav link) render as a bare text link in
  // their natural source position, not button chrome — see heroParts' `singleBackLink` comment.
  // 🩸 round 2, P1-1: hero/social buttons come from `heroParts`/`socialParts` — the SAME author
  // Markdown destination as a `cta`, reachable from ordinary page prose via a live production
  // component (`Hero.astro`) — but this built `href` with escAttr alone. A disallowed destination
  // degrades to a `<span>` with the button's own classes, never a live href.
  return '<div class="' + cls + '-btns">' + buttons.map((b) => {
    const safe = isSafeHref(b.href || '');
    if (b.plain) {
      if (!safe) return '<span class="' + cls + '-plain">' + arrowSvg('left', 14) + escHtml(b.label) + '</span>';
      return '<a class="' + cls + '-plain" href="' + escHrefAttr(b.href || '#') + '">' + arrowSvg('left', 14) + escHtml(b.label) + '</a>';
    }
    const btnCls = cls + '-btn ' + cls + '-btn-' + (b.primary ? 'primary' : 'secondary');
    if (!safe) return '<span class="' + btnCls + '">' + (isGithub(b.href) ? githubSvg(16) : '') + escHtml(b.label) + '</span>';
    const kind = linkKind(b.href, b.label);
    return '<a class="' + btnCls + '" href="' + escHrefAttr(b.href || '#') + '"' + targetAttrs(kind) + '>' +
      (isGithub(b.href) ? githubSvg(16) : '') + escHtml(b.label) + affordanceArrow(kind, 16) + '</a>';
  }).join('') + '</div>';
}

// The signet directional arrow markup (mirrors @cvernet/signet Arrow.astro; arrow.css does the
// tail-retract hover morph). Used by the JS reference renderer so the editor live-preview matches the
// Astro build's labeled CTAs.
function arrowSvg(direction, size) {
  const px = size || 18;
  const dir = direction === 'up-right' ? ' signet-arrow--up-right' : direction === 'left' ? ' signet-arrow--left' : '';
  return '<span class="signet-arrow' + dir + '" style="width:' + px + 'px;height:' + px + 'px;--signet-arrow-w:' + px + 'px" aria-hidden="true">' +
    '<span class="signet-arrow__tail"></span>' +
    '<svg class="signet-arrow__head" width="' + px + '" height="' + px + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="10 6 16 12 10 18"/></svg></span>';
}

// A button's affordance is a signet-arrow chosen by where the link goes (design 2026-07-13).
// One rule for every button surface (cta / hero-social / grid-cell) so the glyph never
// contradicts the destination:
//   back ("Back to …")    → left arrow, same tab
//   external (isOutward)   → up-right arrow + target=_blank rel=noopener (leaves the site)
//   mailto: tel: sms:     → right arrow, same tab (an action link, not a new window)
//   internal (the rest)   → right arrow, same tab
// Decorative marks (heart/envelope) are NEVER the affordance; if a site wants one it lives
// OUTSIDE the button. This supersedes the old icon=/mailto→envelope glyph rules.
function linkKind(href, label) {
  if (/^back to /i.test(String(label || '').trim())) return 'back';
  const h = decodeEntitiesOnce(href);
  if (/^(?:mailto|tel|sms):/i.test(h)) return 'mailto';
  return isOutward(h) ? 'external' : 'internal';
}
function affordanceArrow(kind, size) {
  return arrowSvg(kind === 'back' ? 'left' : kind === 'external' ? 'up-right' : 'right', size);
}
function targetAttrs(kind) {
  return kind === 'external' ? ' target="_blank" rel="noopener"' : '';
}

// GitHub octocat mark — general (2026-07-05), any CTA button linking to github.com carries this,
// mirroring a real "View on GitHub" hero button. Standard octicon path.
function githubSvg(size) {
  const px = size || 16;
  return '<svg width="' + px + '" height="' + px + '" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>';
}

// `prose ordered` (legal/policy) → live's numbered ordered-list shape: split the body into a lead
// intro + one clause per `### <heading>`, each rendered as a gutter number + an <h2> clause title +
// prose. Mirrors a live legal page. The number is REAL DOM text (not a CSS counter), shown with JS off
// and read out by assistive tech: the base styles lay an item out as a grid, which has no list marker
// to read. `role="list"` keeps the list role without the markers. Used only by `prose ordered` sections.
function orderedProseHtml(body, opts) {
  const lines = String(body || '').split('\n');
  const lead = [];
  const items = [];
  let cur = null;
  for (const [i, ln] of lines.entries()) {
    const m = RE_H3.exec(ln);
    if (m) { const h = liftHeading(m[1].trim()); cur = { title: h.text, ...h.ids, at: i, lines: [] }; items.push(cur); continue; }
    (cur ? cur.lines : lead).push(ln);
  }
  // Asked about the ids (keepHeadingIds), it asks for each clause and for what stands under it.
  const asked = opts && opts.headingIds;
  const partOpts = (at) => (asked ? { headingIds: headingIdsFrom(opts, at) } : undefined);
  const leadHtml = bodyHtml(lead.join('\n'), partOpts(0));
  const lis = items.map((it, i) =>
    '<li class="st-ord-item"><span class="st-ord-num">' + (i + 1) + '.</span>' +
    '<div class="st-ord-body"><h2' + headingIdAttr(it.anchor && (!asked || asked.claim(it.anchor, it.title, it.at)) ? it.anchor : '') + '>' + inlineHtml(it.title) + '</h2>' + bodyHtml(it.lines.join('\n'), partOpts(it.at + 1)) + '</div></li>'
  ).join('');
  return leadHtml + (lis ? '<ol class="st-ordered" role="list">' + lis + '</ol>' : '');
}

// The body of a `prose` section, for BOTH renderers: `Prose.astro` (what a built site ships) and
// renderSection's prose branch below call this and nothing else, so the two cannot disagree about
// where an image lands.
//
// Everything stays where the author wrote it (reef#1933 S6). It is `bodyHtml`, paragraph by
// paragraph: a paragraph that is ONLY images is bodyHtml's own `figure.st-figure` (several images in
// one paragraph = one figure holding them all), and a paragraph that is ONLY links is a
// `.st-prose-btns` row drawn at that position (a lone `[Back to X](…)` is a `.st-prose-plain` link).
// An `ordered` body takes no rows; orderedProseHtml numbers its clauses.
//
// 🩸 tile#120 made the two renderers agree by lifting every images-only paragraph into one trailing
// `.st-prose-imgs` group and every links-only paragraph into one row before it — the `heroParts`
// split, which cuts the raw body on blank lines. Two things were wrong with that: the author's
// order was thrown away (product owner's ruling on #1933: images stay where they are written), and a
// blank-line split does not know a code fence — a `[A](/a)` line inside a fenced block became a
// button and an `![x](…)` line inside it left the code for the image group. The paragraphs here are
// the ones bodyHtml finds after it has taken fences, lists, quotes and tables whole.
function proseBodyHtml(body, ordered, srcLines) {
  if (ordered) return orderedProseHtml(body);
  return bodyHtml(body, srcLines ? { linkRows: 'st-prose', srcLine: srcLines.body } : { linkRows: 'st-prose' });
}

// reef#2857: a TEXT-FREE hero — empty (or whitespace-only) title, and no `logo=` image standing in
// for the title — is a picture band (bg=, body, cta) and emits NO heading element at all. Before,
// every hero wrote `<h1>title</h1>`, so a bg-only hero put an empty <h1></h1> on the page and the
// author's real title ended up a second h1 or an h2. `logo=` only renders in the `layers=` and
// `layout=` heroes (the legacy hero ignores it), so only there does a logo keep the h1 (an image
// whose alt is the title — an empty alt there is a separate question, left as it is).
// ONE predicate for both renderers (emit/hero.mjs, renderSection) and for the page h1 below.
// 🩸 reef#2857 r2: it read the RAW params (`pm.layers` truthy) while the renderers draw from the
// parsed layer list, so `layers=" | " logo=/logo.png` (zero layers → the legacy hero, which never
// draws the logo) was judged "logo heading kept" and both renderers wrote <h1></h1>. It now reads
// heroVariant — the selection the renderers themselves branch on — so the two cannot drift.
function heroHeadingless(s) {
  if (!s || s.type !== 'hero' || String(s.title == null ? '' : s.title).trim()) return false;
  const v = heroVariant(parseParams(s.params));
  return !(v.kind !== 'legacy' && v.logo);
}

// Which of the three hero shapes a hero's params select, with the normalized values each branch
// draws from. The ONE place this is decided: renderSection's hero case, Hero.astro (→ emitHero's
// `layerList` / `layout` / `logo`) and heroHeadingless all call it.
//   · `layers=a|b` — the parsed, trimmed, non-empty list; any entry → the layered hero (it wins).
//   · `layout=…` — the param's label; non-empty → the columned hero.
//   · otherwise the legacy hero, which never draws `logo=`.
// `logo` is the `logo=` destination after `safeSrc` (null when absent or refused).
// `logoPos` is `logo-pos=` as one of HERO_LOGO_POS — where the layered hero's title block sits. The
// value is read with its case and surrounding whitespace folded (`TOP`, `" top "` are `top`).
// 🩸 It used to be written onto the section as typed, by both renderers: the stylesheet selects on
// `[data-logo-pos="top"]`, so `logo-pos=TOP` drew the default while the page said `TOP`, and
// nothing said so. A value that is not a position draws the default, as `media=` and `shape=` do,
// and — when the CALLER hands in a sink (`opts.report`, a function) and the hero is the layered one
// that draws it — the sink is given one message naming the value and the values expected.
// (Not the drop queue: that is for refused destinations, and nothing in a build reads it.)
// `phoneClear`: the layered hero says `phone=clear`, folded the same way — on a phone its front picture stands
// clear of the text. Anything else is the default, the picture behind the text at every width.
// 🔴 NO STATE AND NO CONSOLE HERE. site-core also runs inside long-lived processes (reef-mcp's
// checks call renderSiteToHtml for one tenant after another), where a module-level "said it once"
// set grew without bound, silenced tenant B because tenant A had used the same value, and wrote
// tenant text into a shared server log. So this only CALLS the sink, every time it is asked; what
// to do with the message — print it, deduplicate it, drop it — is the caller's. The Astro build
// passes one that prints to the build log once per build (astro/src/lib/build-log.mjs); a caller
// that passes nothing is told nothing.
// Takes the parsed params (or just `{ layers, layout, logo, 'logo-pos', phone }` — Hero.astro passes those
// five by name so the coral-params scan still sees them read there).
const HERO_LOGO_POS = ['top', 'center', 'bottom'];
// The value as written (trimmed), cut at 200 the way an unreadable tagcloud item is, and QUOTED with
// JSON.stringify so a control character in it (`logo-pos=\x1b[31m…`) reaches a log as `\u001b`, not
// as a terminal escape. JSON.stringify leaves DEL and the C1 range (U+007F–U+009F) alone, and a
// UTF-8 terminal acts on C1 too, so those are escaped the same way.
function unknownLogoPosMessage(value) {
  const shown = value.length > 200 ? value.slice(0, 200) + '…' : value;
  const quoted = JSON.stringify(shown).replace(/[\u007f-\u009f]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  return `[sitetile] Unrecognised logo-pos ${quoted} — expected one of: ${HERO_LOGO_POS.join(', ')}. Falling back to bottom.`;
}
function heroVariant(pm, opts) {
  const layersRaw = pm.layers ? (typeof pm.layers === 'object' ? pm.layers.label : pm.layers) : null;
  const layerList = layersRaw ? String(layersRaw).split('|').map((x) => x.trim()).filter(Boolean) : [];
  const layout = pm.layout ? (typeof pm.layout === 'object' ? pm.layout.label : pm.layout) : null;
  const logoRaw = pm.logo ? (typeof pm.logo === 'object' ? (pm.logo.href || pm.logo.label) : String(pm.logo)) : null;
  const logo = logoRaw ? safeSrc(logoRaw) : null;
  const kind = layerList.length ? 'layers' : layout ? 'layout' : 'legacy';
  const posRaw = pm['logo-pos'] ? String(typeof pm['logo-pos'] === 'object' ? pm['logo-pos'].label : pm['logo-pos']).trim() : '';
  const pos = posRaw.toLowerCase();
  const posKnown = HERO_LOGO_POS.indexOf(pos) >= 0;
  const report = opts && typeof opts.report === 'function' ? opts.report : null;
  if (report && kind === 'layers' && pos && !posKnown) report(unknownLogoPosMessage(posRaw));
  const phone = pm.phone ? String(typeof pm.phone === 'object' ? pm.phone.label : pm.phone).trim().toLowerCase() : '';
  return { kind, layerList, layout, logo, logoPos: posKnown ? pos : 'bottom', phoneClear: phone === 'clear' };
}

// The section types whose renderer can write the section's title as the page <h1>: the Astro
// component reads the `hero` prop (Section.astro) and the string branch uses `H` (renderSection) —
// plus `hero`, whose heading is the <h1> as the owner and <h2> elsewhere (reef#2869). gallery, carousel and cta hard-code <h2> in
// both renderers; embed writes no title at all. Unknown types render as prose in both.
const H1_TYPES = ['prose', 'hero', 'grid', 'people', 'collection', 'faq', 'timeline', 'social', 'tagcloud', 'links', 'form'];
const renderedType = (s) => (KNOWN_TYPES.indexOf(s && s.type) >= 0 ? s.type : 'prose');
function canCarryH1(s) { return H1_TYPES.indexOf(renderedType(s)) >= 0; }
// Does this section put a heading element on the page at all? A hero unless text-free; embed never
// (its title is not rendered); every other type exactly when it has a title (`s.title ? <hN>`).
function sectionHasHeading(s) {
  if (!s) return false;
  const t = renderedType(s);
  if (t === 'hero') return !heroHeadingless(s);
  if (t === 'embed') return false;
  return !!s.title;
}

// Both renderers use the original section index for the page's <h1>. A page stylesheet draws no
// section, so the first body section owns it, even when untitled or unable to carry an h1.
// Only an opening text-free hero passes ownership to the first section that writes a heading.
// If that heading is h2-only (gallery / carousel / cta), promoting a later heading would put
// the headings out of order. In that case no section gets the h1.
// A section `skip` answers true for (a hidden one) is passed over; the index still counts it.
function pageH1Index(sections, skip = isHiddenSection) {
  const list = sections || [];
  if (!list.length) return 0;
  const first = list.findIndex((s) => !isHeadStyleEmbed(s) && !skip(s));
  if (first < 0 || !heroHeadingless(list[first])) return first;
  const i = list.findIndex((s) => sectionHasHeading(s) && !skip(s));
  return i >= 0 && canCarryH1(list[i]) ? i : -1;
}

// Both renderers leave the scrolling row intact. Only the hero client owns these arrows.
// Whole seconds keep timer delays within the browser's signed 32-bit millisecond range.
function carouselHeroAttrs(layout, autoplay) {
  if (layout !== 'hero') return '';
  const seconds = typeof autoplay === 'string' && /^\d+$/.test(autoplay) ? Number(autoplay) : 0;
  return ' data-dynamic-coral="carousel-hero"' +
    (seconds > 0 && seconds * 1000 <= 2147483647 ? ' data-autoplay="' + seconds + '"' : '');
}

// `ctx` is the page-level runtime data a section can need that the section itself does not carry —
// the `action=inbox` form reads { lang, meta, path }, the layered hero `report` (see renderSiteToHtml).
function renderSection(s, hero, ctx) {
  // 🩸 #1933: the page's FIRST section carries its title as <h1> in the built page (Section.astro
  // `index === 0`); a string render that always wrote <h2> described a page with no h1. Only the
  // ten types whose Astro component reads `hero` follow (prose, grid, people, collection, faq,
  // timeline, social, tagcloud, links, and form once it has a branch); gallery, carousel, cta and
  // embed hard-code <h2> there, so they do here.
  // reef#2857 r2: `hero` arrives true only for pageH1Index's owner; canCarryH1 is the same type list
  // it checks (and Section.astro checks), so a caller passing `hero` to an h2-only type gets h2 here
  // just as the built page does.
  const H = hero && s.title && canCarryH1(s) ? 'h1' : 'h2';
  const pm = parseParams(s.params);
  // `eyebrow="…"` → the small label every heading-bearing component writes as its section's first
  // `<p class="st-<coral>-eyebrow">` (faq: first in .st-faq-head). 🩸 tile-lab#52: seven of the
  // components had it and their branches here did not, so an editor preview dropped a label the
  // built page showed — found when section-contract.test.mjs gained cases that set one.
  const eyebrowP = (coral) => pm.eyebrow
    ? '<p class="st-' + coral + '-eyebrow">' + inlineHtml(typeof pm.eyebrow === 'object' ? pm.eyebrow.label : pm.eyebrow) + '</p>'
    : '';
  const type = KNOWN_TYPES.indexOf(s.type) >= 0 ? s.type : 'prose';
  switch (type) {
    case 'hero': {
      // round 4: `bg=` is an author-controlled background-image destination reaching a live CSS
      // `url()` with no gate (found sweeping every `url(` sink in this file per the R3 review's
      // sink-class list) — the same sink class as `logo=`/`heroParts` images elsewhere in this
      // function, gated the same way (`isSafeImageSrc`, since this is an image destination).
      const bgOk = pm.bg && isSafeImageSrc(pm.bg) ? decodeEntitiesOnce(pm.bg) : null;
      // round 5 (R4-P3-6): quoted + CSS-string-escaped (cssUrlString), THEN HTML-attribute-escaped
      // (escAttr) — see cssUrlString's own header for why both layers are required.
      const style = bgOk ? ' style="' + escAttr('background-image:url("' + cssUrlString(bgOk) + '")') + '"' : '';
      // media variant for a foreground image: avatar (round, default) vs logo (uncropped, not round).
      const media = pm.media === 'logo' ? 'logo' : 'avatar';
      // `layers=back|front` (+ `parallax`, `enter`, `logo=`, `logo-pos=`, `eyebrow=`): the multi-layer depth
      // hero. Mirrors Hero.astro's first branch (it wins over `layout`): an aria-hidden stage of
      // absolutely-stacked `.st-hero-layer` images (data-depth = index, back to front), then the
      // `.st-hero-text.st-hero-overlay` block. `logo=` renders the h1 as an image whose alt is the title.
      // `logo=` renders the h1 as an image (alt = title); shared by the layered and `layout=` heroes, as in Hero.astro.
      // heroVariant: the ONE variant selection (Hero.astro and heroHeadingless call it too, reef#2857 r2).
      const variant = heroVariant(pm, { report: ctx.report });   // the caller's sink, or none
      const { layerList, logo } = variant;
      // reef#2857: a text-free hero (heroHeadingless) writes no heading element.
      // reef#2869: its heading is the <h1> only when this hero IS the page's h1 owner (`hero`,
      // pageH1Index); anywhere else <h2>, like every other h1-capable type. Not `H`: a logo hero's
      // empty title still draws its image heading.
      // reef#2869 r2: either level carries `st-hero-title`, the class site.css styles the hero title
      // by, so a demoted <h2> keeps the hero's type (emit/hero.mjs writes the same class).
      const HH = hero ? 'h1' : 'h2';
      const h1Html = heroHeadingless(s) ? ''
        : logo
          ? '<' + HH + ' class="st-hero-logo st-hero-title"' + headingIdAttr(s.anchor) + '><img src="' + escAttr(logo) + '" alt="' + escAttr(s.title) + '" loading="eager" decoding="async"></' + HH + '>'
          : '<' + HH + ' class="st-hero-title"' + headingIdAttr(s.anchor) + '>' + inlineHtml(s.title) + '</' + HH + '>';
      if (layerList.length) {
        const logoPos = variant.logoPos;   // heroVariant: one of top|center|bottom
        const lEyebrow = pm.eyebrow ? (typeof pm.eyebrow === 'object' ? pm.eyebrow.label : pm.eyebrow) : null;
        const stage = '<div class="st-hero-stage" aria-hidden="true">' + layerList.map((src, i) => {
          const srcOk = safeSrc(src);
          return srcOk ? '<img class="st-hero-layer" src="' + escAttr(srcOk) + '" alt="" data-depth="' + i + '" loading="eager" decoding="async">' : '';
        }).join('') + '</div>';
        return '<section class="st-hero st-full-bleed st-hero-layered" data-media="' + media + '"' +
          (pm.parallax != null ? ' data-parallax=""' : '') + ' data-logo-pos="' + escAttr(logoPos) + '"' +
          (variant.phoneClear ? ' data-phone="clear"' : '') +
          (pm.enter != null ? ' data-enter=""' : '') + '>' + stage +
          '<div class="st-hero-text st-hero-overlay">' + (lEyebrow ? '<p class="st-hero-eyebrow">' + inlineHtml(lEyebrow) + '</p>' : '') +
          h1Html + bodyHtml(s.body) + ctaHtml(pm.cta, 'st-hero-cta') + '</div></section>';
      }
      // LEGACY (default) hero — unchanged: h1 + body + single `cta=` param. Live sites rely on this exact
      // DOM (the logo image stays a `.st-figure` via bodyHtml). New columned hero is OPT-IN via `layout`.
      // `enter` (bare flag) mirrors Hero.astro: `data-enter` on the section and, with a bg, the
      // separate `.st-hero-bg` layer the theme animates (reef#2857: this branch had neither, so an
      // editor preview of an entrance hero lacked the layer the built page shows).
      if (variant.kind === 'legacy') {
        const enter = pm.enter != null;
        return '<section class="st-hero st-full-bleed" data-media="' + media + '"' + (enter ? ' data-enter=""' : '') + style + '>' +
          (enter && bgOk ? '<div class="st-hero-bg" aria-hidden="true"' + style + '></div>' : '') +
          (heroHeadingless(s) ? '' : '<' + HH + ' class="st-hero-title"' + headingIdAttr(s.anchor) + '>' + inlineHtml(s.title) + '</' + HH + '>') +
          bodyHtml(s.body) + ctaHtml(pm.cta, 'st-hero-cta') + '</section>';
      }
      const layout = ' data-layout="' + escAttr(variant.layout) + '"';
      const hp = heroParts(s.body);
      const eyebrow = pm.eyebrow ? '<p class="st-hero-eyebrow">' + inlineHtml(typeof pm.eyebrow === 'object' ? pm.eyebrow.label : pm.eyebrow) + '</p>' : '';
      // text column: eyebrow + h1 + lead prose + button row (or the legacy single `cta=` param).
      const txt = '<div class="st-hero-text">' + eyebrow + h1Html +
        bodyHtml(hp.text) + (hp.buttons.length ? linkButtonsHtml(hp.buttons, 'st-hero') : ctaHtml(pm.cta, 'st-hero-cta')) + '</div>';
      const art = hp.images.length ? '<div class="st-hero-art"' + (hp.images.length > 1 ? ' data-imgs="' + hp.images.length + '"' : '') + '>' +
        hp.images.map((im) => imageLinkHtml(imgTag(im.alt, im.src), im.href)).join('') + '</div>' : '';
      // `marquee="A|B|C"` — animated background word-marquee (one scrolling row per pipe-word);
      // mirrors Hero.astro. Faint decorative band behind the hero content, alternating direction.
      const marqueeRaw = pm.marquee ? (typeof pm.marquee === 'object' ? pm.marquee.label : pm.marquee) : null;
      const mWords = marqueeRaw ? String(marqueeRaw).split('|').map((w) => w.trim()).filter(Boolean) : [];
      const marquee = mWords.length ? '<div class="st-hero-marquee" aria-hidden="true">' + mWords.map((w, i) =>
        '<div class="st-hero-marquee-row" data-dir="' + (i % 2 ? 'rev' : 'fwd') + '"><div class="st-hero-marquee-track">' +
        new Array(12).fill('<span>' + escHtml(w) + '</span>').join('') + '</div></div>').join('') + '</div>' : '';
      return '<section class="st-hero st-full-bleed" data-media="' + media + '"' + layout + style + '>' + marquee + txt + art + '</section>';
    }
    case 'grid': {
      // `cards=image` — cells become image-first cards (leading image floats to a top figure,
      // title + caption below), reusing gallery's exact cell markup/CSS (.st-gal-cell/.st-gal-fig)
      // inside the grid's own column layout. General — character/team cards, blog post cards.
      const imageCards = imageCardsParam(pm);
      // `pack=masonry` — opt-in fixed-split column packing. Measured against a real live
      // JS-labeled "masonry" grid (a live WP blog, 2026-07, via playwright rects scoped to the
      // actual grid container — a naive raw-HTML string search is fooled by the post IDs
      // recurring in an unrelated sidebar widget earlier in the DOM): it's server-rendered as two
      // static `<div>` columns, DOM-first-half → col 1, DOM-second-half → col 2 (ceil(n/cols) per
      // column) — NOT true shortest-column masonry, NOT round-robin/alternating, and NOT CSS
      // multicol's default `column-fill:balance` (which computes its own split point from
      // estimated content height and silently moves items across the column boundary as card
      // heights vary — the exact drift this mode exists to kill). Reproducing the fixed n/cols
      // chunk split at render time (deterministic, no client JS, no column-fill heuristic)
      // matches live's split exactly and is stable regardless of card height variance.
      const packMasonry = pm.pack === 'masonry' || (pm.pack && typeof pm.pack === 'object' && pm.pack.label === 'masonry');
      const packCols = Math.max(2, parseInt(pm.cols, 10) || 2);
      const cellsArr = (s.cells || []);
      // 🩸 round 2, P1-1: `c.href`/`c.badgeHref` come from `### Title →href`/`[Label →href]` —
      // author Markdown parsed the same way a CTA link is, but every branch below built its href
      // with escAttr alone (truthy-only, no scheme check). Each `hrefOk`/`badgeHrefOk` folds the
      // check into the EXISTING truthy branch every cell already has for "no link" — a disallowed
      // destination degrades to that same plain (non-`<a>`) shape.
      const cells = cellsArr.map((cell) => {
        // a cell whose `### ` line has no words writes no <h3> (cellHeading)
        const h = cellHeading(cell);
        const c = { ...cell, title: h.title, body: cellBody(h) };
        const hrefOk = !!c.href && isSafeHref(c.href);
        const badgeHrefOk = !!c.badgeHref && isSafeHref(c.badgeHref);
        if (imageCards) {
          const fi = cellCover(h);
          const fig = cellFigureHtml(fi);
          const badge = c.badge ? '<span class="st-cell-badge" data-badge="' + escAttr(c.badge.toLowerCase()) + '">' + inlineHtml(c.badge) + '</span>' : '';
          const inner = fig + badge + (c.title ? '<h3' + headingIdAttr(c.anchor) + '>' + inlineHtml(c.title) + '</h3>' : '') + gridCellBodyHtml(fi.rest, hrefOk ? IN_LINK : undefined);
          return hrefOk
            ? '<a class="st-cell st-gal-cell st-cell-link group"' + hrefAttrs(c.href) + '>' + inner + '</a>'
            : '<div class="st-cell st-gal-cell">' + inner + '</div>';
        }
        // optional status badge (`[Soon]`) — a pill the theme colours by data-badge; optional leading
        // emoji glyph. Both absent on plain cells, so a plain grid is untouched.
        const badge = c.badge ? '<span class="st-cell-badge" data-badge="' + escAttr(c.badge.toLowerCase()) + '">' + inlineHtml(c.badge) + '</span>' : '';
        const emoji = c.emoji ? '<span class="st-cell-emoji" aria-hidden="true">' + inlineHtml(c.emoji) + '</span>' : '';
        // A cell carrying BOTH a badge AND a labeled CTA pairs them in a footer row (badge = a
        // left action-tag, CTA = the right affordance — e.g. an "OPEN ON DISCORD" tag +
        // "Learn more"). A badge alone stays a top status pill ([Soon]); a CTA alone stays as-is.
        const footTag = c.badge && c.cta;
        // `[Label →href]` badge = a SECONDARY card link (its own action). It can't nest inside the
        // whole-cell <a>, so such a cell uses the OVERLAY pattern: a relative container, an absolute
        // full-cell overlay <a> (the primary link), and the action + "Learn more" stacked above it.
        const hasAction = hrefOk && badgeHrefOk;
        // a linked cell (whole-cell <a>, or the overlay that covers it) is one link: no player inside
        const inner = ((footTag || hasAction) ? '' : badge) + emoji + (c.title ? '<h3' + headingIdAttr(c.anchor) + '>' + inlineHtml(c.title) + '</h3>' : '') + gridCellBodyHtml(c.body, hrefOk ? IN_LINK : undefined);
        // labeled CTA ("<cta>" on the heading) renders the directional arrow; bare href → a chevron.
        // Cells that carry an emoji/badge (status cards) get NO chevron — the badge is the affordance.
        const cta = c.cta
          ? '<span class="st-cell-cta st-cell-cta-labeled"><span class="st-cta-label">' + inlineHtml(c.cta) + '</span>' + hrefArrow(c.href) + '</span>'
          : (c.badge || c.emoji) ? '' : '<span class="st-cell-cta" aria-hidden="true">' + hrefArrow(c.href) + '</span>';
        if (hasAction) {
          const action = '<a class="st-cell-action"' + hrefAttrs(c.badgeHref) + '>'
            + '<span class="st-cta-label">' + inlineHtml(c.badge) + '</span>' + hrefArrow(c.badgeHref) + '</a>';
          return '<div class="st-cell st-cell-link st-cell-overlaid group">'
            + '<a class="st-cell-overlay"' + hrefAttrs(c.href) + ' aria-label="' + escAttr(h.label) + '"></a>'
            + inner + '<div class="st-cell-foot">' + action + cta + '</div></div>';
        }
        const tail = footTag ? '<div class="st-cell-foot">' + badge + cta + '</div>' : cta;
        // a cell with a href is a whole-cell link; the `group` class drives the arrow's hover morph.
        return hrefOk
          ? '<a class="st-cell st-cell-link group"' + hrefAttrs(c.href) + '>' + inner + tail + '</a>'
          : '<div class="st-cell">' + inner + tail + '</div>';
      });
      let cellsHtml;
      let cellsAttr = '';
      if (packMasonry) {
        const chunk = Math.ceil(cells.length / packCols);
        const cols = Array.from({ length: packCols }, (_, j) => cells.slice(j * chunk, (j + 1) * chunk));
        cellsHtml = cols.map((col) => '<div class="st-col">' + col.join('') + '</div>').join('');
        cellsAttr = ' data-pack="masonry"';
      } else {
        cellsHtml = cells.join('');
      }
      // `surface=<token>` — opt-in per-section background belt (see Grid.astro). Round-trips via
      // the raw params; here it just emits `data-surface` for the theme to paint.
      const surface = pm.surface ? ' data-surface="' + escAttr(typeof pm.surface === 'object' ? pm.surface.label : pm.surface) + '"' : '';
      return '<section class="st-grid" data-cols="' + escAttr(pm.cols || '') + '"' + (imageCards ? ' data-cards="image"' : '') + surface + '>' + (s.title ? '<' + H + headingIdAttr(s.anchor) + '>' + inlineHtml(s.title) + '</' + H + '>' : '') +
        bodyHtml(s.body) + '<div class="st-cells"' + cellsAttr + '>' + cellsHtml + '</div></section>';
    }
    case 'gallery': {
      // Image-first cards: the leading image in each cell body floats to a top figure; title +
      // caption below. Whole card is a link when the cell has an href. Cols via `cols=` like grid.
      const cells = (s.cells || []).map((cell) => {
        const h = cellHeading(cell);   // no words on the `### ` line → no <h3>
        const c = { ...cell, title: h.title };
        const fi = cellCover(h);
        const fig = cellFigureHtml(fi);
        const badge = c.badge ? '<span class="st-cell-badge" data-badge="' + escAttr(c.badge.toLowerCase()) + '">' + inlineHtml(c.badge) + '</span>' : '';
        const cta = c.cta ? '<span class="st-cell-cta st-cell-cta-labeled"><span class="st-cta-label">' + inlineHtml(c.cta) + '</span></span>' : '';
        const inner = fig + (c.title ? '<h3' + headingIdAttr(c.anchor) + '>' + inlineHtml(c.title) + '</h3>' : '') + bodyHtml(fi.rest, c.href && isSafeHref(c.href) ? IN_LINK : undefined) + cta;
        return (c.href && isSafeHref(c.href))
          ? '<a class="st-gal-cell st-cell-link group"' + hrefAttrs(c.href) + '>' + badge + inner + '</a>'
          : '<div class="st-gal-cell">' + badge + inner + '</div>';
      }).join('');
      return '<section class="st-gallery" data-cols="' + escAttr(pm.cols || '') + '">' + eyebrowP('gallery') +
        (s.title ? '<h2' + headingIdAttr(s.anchor) + '>' + inlineHtml(s.title) + '</h2>' : '') + bodyHtml(s.body) +
        '<div class="st-gal-cells">' + cells + '</div></section>';
    }
    case 'carousel': {
      // Single-row sibling of gallery: same image-first cards, but laid in a horizontal scroll
      // track with prev/next arrows (slidesToShow via `cols=`). For casts/archives too long for a
      // static grid. The JS runtime (the carousel dynamic coral) wires the arrows; CSS-only it degrades
      // to a scrollable track. Theme paints `.st-carousel` / `.st-car-track` / `.st-car-cell`.
      // `card=blog-full` — the opt-in full-post cell (mirrors Carousel.astro): an extra class and an
      // empty byline slot under the title. 🩸 tile-lab#52: the built page had both and this branch
      // neither, found when section-contract.test.mjs gained its first carousel cases.
      const blogFull = pm.card === 'blog-full';
      const cells = (s.cells || []).map((cell) => {
        const h = cellHeading(cell);   // no words on the `### ` line → no <h3>
        const c = { ...cell, title: h.title };
        const fi = cellCover(h);
        const fig = cellFigureHtml(fi);
        const badge = c.badge ? '<span class="st-cell-badge" data-badge="' + escAttr(c.badge.toLowerCase()) + '">' + inlineHtml(c.badge) + '</span>' : '';
        const cta = c.cta ? '<span class="st-cell-cta st-cell-cta-labeled"><span class="st-cta-label">' + inlineHtml(c.cta) + '</span></span>' : '';
        const inner = fig + (c.title ? '<h3' + headingIdAttr(c.anchor) + '>' + inlineHtml(c.title) + '</h3>' : '') + (blogFull ? '<div class="st-car-byline" aria-hidden="true"></div>' : '')
          + bodyHtml(fi.rest, c.href && isSafeHref(c.href) ? IN_LINK : undefined) + cta;
        const cellCls = 'st-car-cell st-gal-cell' + (blogFull ? ' st-car-cell-blogfull' : '');
        return (c.href && isSafeHref(c.href))
          ? '<a class="' + cellCls + ' st-cell-link group"' + hrefAttrs(c.href) + '>' + badge + inner + '</a>'
          : '<div class="' + cellCls + '">' + badge + inner + '</div>';
      }).join('');
      // `more="LABEL=/href"` — optional "view all" link top-right of the heading row (mirrors Carousel.astro).
      const moreRaw = pm.more ? (typeof pm.more === 'object' ? pm.more.label : pm.more) : null;
      const more = moreRaw && String(moreRaw).includes('=')
        ? { label: String(moreRaw).split('=')[0].trim(), href: String(moreRaw).split('=').slice(1).join('=').trim() }
        : null;
      const moreOk = more && isSafeHref(more.href);
      const head = (s.title || more || pm.eyebrow)
        ? '<div class="st-car-head">' + eyebrowP('carousel') + (s.title ? '<h2' + headingIdAttr(s.anchor) + '>' + inlineHtml(s.title) + '</h2>' : '') +
          (moreOk ? '<a class="st-car-more"' + hrefAttrs(more.href) + '>' + inlineHtml(more.label) + '</a>'
            : more ? '<span class="st-car-more">' + inlineHtml(more.label) + '</span>' : '') + '</div>'
        : '';
      return '<section class="st-carousel" data-cols="' + escAttr(pm.cols || '') + '"' +
        (cells && carouselHeroAttrs(pm.layout, pm.autoplay)) + '>' +
        head + bodyHtml(s.body) +
        '<div class="st-car-viewport">' +
        '<button class="st-car-nav st-car-prev" type="button" aria-label="Previous"><span class="st-sr-only">Previous</span>' + arrowSvg('left') + '</button>' +
        // `start=N` — opt-in initial resting card index (0-based), mirrors Carousel.astro's
        // `data-start`; the shared runtime script reads it to scroll the track on load.
        '<div class="st-car-track" data-start="' + escAttr(pm.start || '') + '">' + cells + '</div>' +
        '<button class="st-car-nav st-car-next" type="button" aria-label="Next"><span class="st-sr-only">Next</span>' + arrowSvg() + '</button>' +
        '</div></section>';
    }
    case 'cta': {
      const cb = ctaButtonsHtml(pm.button, s.body);
      const cap = cb.caption ? bodyHtml(cb.caption) : '';
      // `caption=before` → caption leads (see ctaCaptionFirst); default keeps the buttons-first belt.
      const inner = ctaCaptionFirst(pm.caption) ? cap + cb.row : cb.row + cap;
      return '<section class="st-cta">' + (s.title ? '<h2' + headingIdAttr(s.anchor) + '>' + inlineHtml(s.title) + '</h2>' : '') +
        inner + '</section>';
    }
    case 'embed': {
      // Escape hatch: body passed through VERBATIM (no markdown processing). The portability-debt seam.
      // `wide` modifier → `.is-wide` full-bleed band; default hugs the theme content width (--gd-max).
      const wide = parseParams(s.params).wide ? ' is-wide' : '';
      return '<section class="st-embed' + wide + '">' + (s.body || '') + '</section>';
    }
    case 'people': {
      // Roster of people/companies: portrait, name, roles, blurb, link row. Mirrors People.astro.
      // A flat roster (one untitled group) renders WITHOUT the group wrapper, so its cells sit
      // directly in the section — the markup an ungrouped page would have had if the coral had no
      // grouping at all. `shape=logo` swaps the portrait for a contain-fit mark on a tile.
      const shape = pm.shape === 'logo' ? 'logo' : 'avatar';
      const gs = s.groups || [];
      const flat = gs.length === 1 && !gs[0].title;
      const roles = (b) => String(b || '').split('·').map((x) => x.trim()).filter(Boolean);
      const cellsOf = (g) => (g.people || []).map((p) => {
        // no words on the person's heading line → no <h3>; its image is the portrait, and the person's
        // link, which the name would have carried, is on the portrait (cellHeading)
        const h = cellHeading(p);
        const fi = cellCover(h);
        const fig = fi.img
          ? '<figure class="st-person-fig">' + imageLinkHtml(imgTag(fi.img.alt, fi.img.src), h.title ? '' : fi.href || p.href) + '</figure>'
          : '';
        // The name is the link when the person has one href and no named link row; with a link
        // row the name stays text and every destination is reachable from the row, so a card
        // never has two competing "the" links.
        const nm = inlineHtml(h.title);
        const name = !h.title ? '' : (p.href && isSafeHref(p.href))
          ? '<h3 class="st-person-name"' + headingIdAttr(p.anchor) + '><a' + hrefAttrs(p.href) + '>' + nm + '</a></h3>'
          : '<h3 class="st-person-name"' + headingIdAttr(p.anchor) + '>' + nm + '</h3>';
        const rl = p.badge
          ? '<span class="st-person-roles">' + roles(p.badge).map((x) => '<span class="st-person-role">' + escHtml(x) + '</span>').join('') + '</span>'
          : '';
        // 🩸 round 2, P1-1: each `l.href` is an author destination (a person's named link row);
        // a disallowed one degrades to a plain `<span>` instead of a live `<a>`.
        const lk = (p.links && p.links.length)
          ? '<div class="st-person-links">' + p.links.map((l) => isSafeHref(l.href)
              ? '<a class="st-person-link"' + hrefAttrs(l.href) + '>' + escHtml(l.label) + '</a>'
              : '<span class="st-person-link">' + escHtml(l.label) + '</span>').join('') + '</div>'
          : '';
        return '<div class="st-person"' + (p.tone ? ' data-tone="' + escAttr(p.tone) + '"' : '') + '>' +
          fig + name + rl + '<div class="st-person-body">' + bodyHtml(fi.rest) + '</div>' + lk + '</div>';
      }).join('');
      const inner = flat
        ? '<div class="st-people-cells">' + cellsOf(gs[0]) + '</div>'
        : gs.map((g) => '<div class="st-people-group">' +
            '<p class="st-people-group-head" id="' + escAttr(peopleGroupId(g)) + '">' + inlineHtml(g.title) + '</p>' +
            bodyHtml(g.lead) + '<div class="st-people-cells">' + cellsOf(g) + '</div></div>').join('');
      return '<section class="st-people" data-cols="' + escAttr(pm.cols || '') + '" data-shape="' + shape + '">' + eyebrowP('people') +
        (s.title ? '<' + H + headingIdAttr(s.anchor) + '>' + inlineHtml(s.title) + '</' + H + '>' : '') + bodyHtml(s.body) + inner + '</section>';
    }
    case 'collection': {
      // A list of items, optionally grouped (### category / #### item), with category jump-pills.
      // HEAD (title+intro+link) on the page field; BELT (eyebrow+pills+grouped cards). Mirrors
      // Collection.astro so the editor preview matches the Astro build.
      const groups = s.groups || [];
      const multi = groups.length > 1;
      const badges = (b) => String(b || '').split('·').map((x) => x.trim()).filter(Boolean);
      const linkIsGh = pm.link && typeof pm.link === 'object' && /github\.com/.test(pm.link.href);
      const linkOk = pm.link && typeof pm.link === 'object' && isSafeHref(pm.link.href);
      const link = linkOk
        ? '<a class="st-collection-link' + (linkIsGh ? ' st-collection-link-gh' : '') + '"' + hrefAttrs(pm.link.href) + '><span>' + escHtml(pm.link.label) + '</span>' + hrefArrow(pm.link.href, 16) + '</a>'
        : (pm.link && typeof pm.link === 'object') ? '<span class="st-collection-link"><span>' + escHtml(pm.link.label) + '</span></span>' : '';
      // head carries the same outer/inner split as the belt (and as Collection.astro): the section
      // is `st-full-bleed`, so the INNER box is what keeps the head text at the page's content width.
      const head = '<div class="st-collection-head"><div class="st-collection-head-inner">' + (s.title ? '<' + H + headingIdAttr(s.anchor) + '>' + inlineHtml(s.title) + '</' + H + '>' : '') + bodyHtml(s.body) + link + '</div></div>';
      const eyebrow = pm.eyebrow ? '<p class="st-collection-eyebrow">' + escHtml(typeof pm.eyebrow === 'object' ? pm.eyebrow.label : pm.eyebrow) + '</p>' : '';
      const pills = multi ? '<nav class="st-collection-pills" aria-label="Categories">' +
        groups.map((g) => '<a class="st-collection-pill" href="#' + escAttr(collectionGroupId(g)) + '">' + inlineHtml(g.title) + '</a>').join('') + '</nav>' : '';
      const groupsHtml = groups.map((g) => {
        const cards = (g.items || []).map((it) => {
          // no words on the `#### ` line → no heading; its image leads the body (cellHeading)
          const h = cellHeading({ ...it, href: it.href || it.learn });
          const bdg = it.badge ? '<span class="st-item-badges">' + badges(it.badge).map((x) => '<span class="st-item-badge">' + escHtml(x) + '</span>').join('') + '</span>' : '';
          const tags = (it.tags && it.tags.length) ? '<div class="st-item-tags">' + it.tags.map((x) => '<span class="st-item-tag">' + escHtml(x) + '</span>').join('') + '</div>' : '';
          // flat row (mirrors Collection.astro): heading + desc + tags + optional meta row
          // (updated seam + "View on GitHub" + optional "Learn more" homepage link)
          // 🩸 corrected 2026-07-05: live only wraps "View on GitHub" as an <a> when there's ALSO a
          // learn page (the card-wide link then targets learn, so GH needs its own anchor); without
          // one, the whole card already links to GitHub and live renders it as plain text.
          // 🩸 round 2, P1-1: `it.href`/`it.learn` only ever became live hrefs when the OTHER
          // field was also present (see the 2026-07-05 comment above); now both additionally
          // require isSafeHref, degrading to the plain (no-href) shape either branch already has.
          // (round 3, R2-P1-1: the anchor for `it.href` must gate on isSafeHref(it.href) itself —
          // gating it on `learnOk` validated the wrong field and let a bad it.href go live
          // whenever it.learn happened to be safe.)
          const ghOk = it.href && isSafeHref(it.href);
          const learnOk = it.learn && isSafeHref(it.learn);
          const ghTag = (ghOk && learnOk) ? 'a' : 'span';
          const meta = (it.href || it.learn) ? '<div class="st-item-meta">' + (it.updated ? '<span class="st-item-updated">Updated ' + escHtml(it.updated) + '</span>' : '') +
            (it.href ? '<' + ghTag + ' class="st-item-gh"' + ((ghOk && learnOk) ? hrefAttrs(it.href) : '') + '>View on GitHub ' + hrefArrow(it.href, 12) + '</' + ghTag + '>' : '') +
            (learnOk ? '<a class="st-item-learn"' + hrefAttrs(it.learn) + '>Learn more ' + hrefArrow(it.learn, 12) + '</a>' : '') + '</div>' : '';
          const ttl = h.title ? '<' + (hero ? 'h2' : 'h3') + headingIdAttr(it.anchor) + '>' + inlineHtml(h.title) + '</' + (hero ? 'h2' : 'h3') + '>' : '';
          return '<div class="st-cell st-item">' + (ttl || bdg ? '<div class="st-item-head">' + ttl + bdg + '</div>' : '') + bodyHtml(cellBody(h)) + tags + meta + '</div>';
        }).join('');
        return '<div class="st-collection-group"><p class="st-collection-group-head" id="' + escAttr(collectionGroupId(g)) + '">' + inlineHtml(g.title) + '</p><div class="st-cells">' + cards + '</div></div>';
      }).join('');
      return '<section class="st-collection st-full-bleed">' + head +
        '<div class="st-collection-belt"><div class="st-collection-belt-inner">' + eyebrow + pills + groupsHtml + '</div></div></section>';
    }
    case 'form': {
      // Native <form>: lead + title in `.st-form-head`, one `.st-form-field` per `### <label>`, a
      // submit button (DISABLED unless an action is wired). Mirrors Form.astro, including the
      // `action=inbox` subtree: success card, `return_to`/`thanks_to` hidden inputs, honeypot,
      // error line, inline script, `data-inbox-copy` and `data-required-msg`. Those need runtime
      // data the section does not carry — `lang` (lingo copy), the page path (`return_to`, the
      // home link) and `meta.locales` — which arrive in `ctx` from renderSiteToHtml, with the same
      // defaults Form.astro has (DEFAULT_LANG; path '/').
      const fEyebrow = pm.eyebrow ? (typeof pm.eyebrow === 'object' ? pm.eyebrow.label : pm.eyebrow) : null;
      const head = '<div class="st-form-head">' +
        (fEyebrow ? '<p class="st-form-eyebrow">' + inlineHtml(fEyebrow) + '</p>' : '') +
        (s.title ? '<' + H + headingIdAttr(s.anchor) + '>' + inlineHtml(s.title) + '</' + H + '>' : '') + bodyHtml(s.body) + '</div>';
      // Match emitForm: an empty form keeps its content, but has nothing to submit.
      if (!s.fields?.length) return '<section class="st-form-section">' + head + '</section>';
      const isInbox = pm.action === 'inbox';
      const fAction = isInbox ? '/__reef/inbox' : (safeHref(pm.action) || undefined);
      const fMethod = isInbox ? 'post' : String(pm.method || 'post').toLowerCase();
      const reserved = ['kind', 'id', 'text', 'conversation_id', 'page_url', 'return_to', 'return_fragment', 'thanks_to', '_hp', 'visitor_email', 'email_field'];
      const nameFor = (f) => {
        if (!isInbox) return f.label;
        if (f.kind === 'email') return 'visitor_email';
        return reserved.indexOf(String(f.label).toLowerCase()) >= 0 ? 'field_' + f.label : String(f.label);
      };
      const req = (f) => typeof f.required === 'boolean' ? f.required : (isInbox && (f.kind === 'textarea' || f.kind === 'email'));
      // Runtime data (Form.astro: `lang` prop, `Astro.url.pathname`, `meta`) — see ctx above.
      const fCtx = ctx || {};
      const fieldCopy = isInbox ? inboxFormCopy(fCtx.lang || DEFAULT_LANG) : null;
      const returnTo = fCtx.path || '/';
      const thanksPath = safeInternalPath(pm.thanks);
      // JSON outcome → fragment IDs (without #), echoed by the forwarder on refusal.
      const returnFragments = {
        inbox_storage_full: 'inbox-storage-full-' + (fCtx.index ?? 0),
        not_claimed: 'inbox-not-claimed-' + (fCtx.index ?? 0),
      };
      const fields = (s.fields || []).map((f, i) => ({ f, id: 'st-form-' + (fCtx.index ?? 0) + '-f' + (i + 1), r: req(f), nm: nameFor(f) }));
      const fieldsHtml = fields.map(({ f, id, r, nm: wire }) => {
        const nm = escAttr(wire);
        const ra = r ? ' required aria-required="true"' + (isInbox ? ' data-required-msg="' + escAttr(fieldCopy.fieldRequired) + '"' : '') : '';
        const label = r
          ? '<label class="st-form-label" for="' + id + '"' + headingIdAttr(f.anchor) + '><span>' + inlineHtml(f.label) + '</span><span class="st-form-required-mark" aria-hidden="true"> *</span></label>'
          : '<label class="st-form-label" for="' + id + '"' + headingIdAttr(f.anchor) + '>' + inlineHtml(f.label) + '</label>';
        const control = f.kind === 'textarea'
          ? '<textarea class="st-form-input st-form-textarea" id="' + id + '" name="' + nm + '" rows="5"' + ra + '></textarea>'
          : f.kind === 'select'
            ? '<select class="st-form-input st-form-select" id="' + id + '" name="' + nm + '"' + ra + '><option value="" disabled selected>—</option>' +
              (f.options || []).map((o) => '<option value="' + escAttr(o) + '">' + escHtml(o) + '</option>').join('') + '</select>'
            : '<input class="st-form-input" id="' + id + '" name="' + nm + '" type="' + (f.kind === 'email' ? 'email' : f.kind === 'tel' ? 'tel' : 'text') + '"' + ra + '>';
        return '<div class="st-form-field">' + label + control + '</div>';
      }).join('');
      let inboxAttr = '', successCard = '', hiddenInputs = '', errorLine = '', inboxScript = '';
      if (isInbox) {
        // Which success sentence applies is a fact about this form's own configuration: a REQUIRED
        // email field is filled on every submission the browser lets through.
        const emailGuaranteed = fields.some(({ f, r }) => f.kind === 'email' && r);
        const excerpt = fields.find(({ f }) => f.kind === 'textarea');
        const inboxCopy = {
          submitting: fieldCopy.submitting,
          successHeading: fieldCopy.successHeading,
          errorNetwork: fieldCopy.errorNetwork,
          errorServer: fieldCopy.errorServer,
          errorNotClaimed: fieldCopy.errorNotClaimed, // reef#2204 — see Form.astro's payload
          errorInboxStorageFull: fieldCopy.errorInboxStorageFull,
          errorTooLong: fieldCopy.errorTooLong,
          errorRateLimited: fieldCopy.errorRateLimited,
          sentWithEmail: fieldCopy.sentWithEmail,
          sentNoEmail: fieldCopy.sentNoEmail,
          emailField: fields.some(({ f }) => f.kind === 'email') ? 'visitor_email' : null,
          excerptField: excerpt ? excerpt.nm : null,
          redirectsToThanks: thanksPath ? true : undefined,
        };
        inboxAttr = ' data-inbox-copy="' + escAttr(JSON.stringify(inboxCopy)) + '"';
        const homeHref = localeHomePath({ locales: fCtx.meta && fCtx.meta.locales, pathname: returnTo, contentRels: fCtx.contentRels || null });
        successCard = '<div class="st-form-success" data-inbox-success role="status" tabindex="-1" hidden>' +
          '<svg class="st-form-success-check" viewBox="0 0 48 48" width="40" height="40" aria-hidden="true" focusable="false">' +
          '<circle cx="24" cy="24" r="21" fill="none" stroke="currentColor" stroke-width="3"></circle>' +
          '<path d="M14 25l7 7 14-15" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"></path></svg>' +
          '<p class="st-form-success-heading" role="heading" aria-level="3">' + escHtml(fieldCopy.successHeading) + '</p>' +
          '<p class="st-form-success-next" data-inbox-next>' + inlineHtml(emailGuaranteed ? fieldCopy.sentWithEmailGeneric : fieldCopy.sentNoEmail) + '</p>' +
          '<p class="st-form-success-excerpt" data-inbox-excerpt hidden></p>' +
          '<p class="st-form-success-again"><a href="' + escAttr(returnTo) + '" data-inbox-again>' + escHtml(fieldCopy.sendAnother) + '</a></p>' +
          '<p class="st-form-success-back"><a href="' + escAttr(homeHref) + '">' + escHtml(fieldCopy.backHome) + '</a></p></div>';
        hiddenInputs = '<input type="hidden" name="return_to" value="' + escAttr(returnTo) + '">' +
          (thanksPath ? '<input type="hidden" name="thanks_to" value="' + escAttr(thanksPath) + '">' : '') +
          '<input type="hidden" name="return_fragment" value="' + escAttr(JSON.stringify(returnFragments)) + '">' +
          '<input type="text" name="_hp" autocomplete="off" tabindex="-1" aria-hidden="true" style="position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden;">';
        // Static pages cannot see the return query at build time. The redirect fragment
        // reveals the native reason via CSS; scripts use their own error line instead.
        errorLine = '<p class="st-form-error" data-inbox-error hidden>' + inlineHtml(fieldCopy.errorServer) + '</p>' +
          '<noscript><p class="st-form-error" id="' + returnFragments.inbox_storage_full + '" hidden>' + inlineHtml(fieldCopy.errorInboxStorageFull) + '</p>' +
          '<p class="st-form-error" id="' + returnFragments.not_claimed + '" hidden>' + inlineHtml(fieldCopy.errorNotClaimed) + '</p></noscript>';
        inboxScript = '<script>' + INBOX_FORM_SCRIPT + '</script>';
      }
      return '<section class="st-form-section"' + inboxAttr + '>' + head + successCard +
        '<form class="st-form"' + (fAction ? ' action="' + escAttr(fAction) + '"' : '') + ' method="' + escAttr(fMethod) + '">' + hiddenInputs + fieldsHtml + errorLine +
        '<button class="st-form-submit" type="submit"' + (fAction ? '' : ' disabled') + '>' + escHtml(pm.submit || 'Send') + '</button></form>' + inboxScript + '</section>';
    }
    case 'faq': {
      // Q&A accordion → native <details>/<summary> (zero-JS, a11y, progressive-enhancement —
      // the family posture). `open` (bare flag) expands every item on load (a live all-expanded
      // FAQ, e.g. a WP SiteOrigin accordion's default state); absent → collapsed. The lead
      // (intro/subtitle) + title live in `.st-faq-head`; the THEME paints the disclosure chrome.
      // Mirrors Faq.astro for editor-preview parity.
      const openAll = pm.open != null;
      const items = (s.faqs || []).map((e) =>
        '<details class="st-faq-item"' + (openAll ? ' open' : '') + '>' +
        '<summary class="st-faq-q"' + headingIdAttr(e.anchor) + '>' + inlineHtml(e.q) + '</summary>' +
        '<div class="st-faq-a">' + bodyHtml(e.body) + '</div></details>').join('');
      return '<section class="st-faq">' +
        '<div class="st-faq-head">' + eyebrowP('faq') + (s.title ? '<' + H + headingIdAttr(s.anchor) + '>' + inlineHtml(s.title) + '</' + H + '>' : '') + bodyHtml(s.body) + '</div>' +
        '<div class="st-faq-list">' + items + '</div></section>';
    }
    case 'timeline': {
      // Chronological list: lead intro, then per `### <year>` a gutter-year row. The theme
      // lays year + prose as a two-column grid. Mirrors Timeline.astro for editor-preview parity.
      // `style=zigzag` (opt-in, e.g. a WP Cool-Timeline-Pro source) alternates each entry
      // left/right of a center dot-spine instead of the default single left-gutter column.
      const zigzag = pm.style === 'zigzag';
      const rows = (s.entries || []).map((e, i) =>
        '<div class="st-tl-row"' + (zigzag ? ' data-side="' + (i % 2 === 0 ? 'left' : 'right') + '"' : '') + '>' +
        (zigzag ? '<span class="st-tl-dot" aria-hidden="true"></span>' : '') +
        '<p class="st-tl-year"' + headingIdAttr(e.anchor) + '>' + inlineHtml(e.year) + '</p>' +
        '<div class="st-tl-body">' + (e.title ? '<h3' + headingIdAttr(e.titleAnchor) + '>' + inlineHtml(e.title) + '</h3>' : '') + bodyHtml(e.body) + '</div></div>').join('');
      const tlSurface = pm.surface ? ' data-surface="' + escAttr(typeof pm.surface === 'object' ? pm.surface.label : pm.surface) + '"' : '';
      return '<section class="st-timeline"' + (zigzag ? ' data-style="zigzag"' : '') + tlSurface + '>' + eyebrowP('timeline') + (s.title ? '<' + H + headingIdAttr(s.anchor) + '>' + inlineHtml(s.title) + '</' + H + '>' : '') +
        bodyHtml(s.body) + '<div class="st-tl-rows">' + rows + '</div></section>';
    }
    case 'social': {
      // A "follow / find us on" band: heading + caption blurb + a row of social link buttons
      // (first = primary filled, rest = outline). Buttons render AFTER the caption. General — any
      // creator/landing follow band. Mirrors Social.astro for editor-preview parity.
      const sp = socialParts(s.body);
      return '<section class="st-social">' + eyebrowP('social') + (s.title ? '<' + H + headingIdAttr(s.anchor) + '>' + inlineHtml(s.title) + '</' + H + '>' : '') +
        (sp.caption ? bodyHtml(sp.caption) : '') + linkButtonsHtml(sp.links, 'st-social') + '</section>';
    }
    case 'tagcloud': {
      // A weighted category/tag cloud (WP/Blogger `#tag_cloud-N` widget): heading + a flow of
      // inline links. Body is a markdown list of `- [Label](/href)`; each becomes an `.st-tag`
      // anchor laid out inline-wrapping. General — any site with a tag/category cloud module.
      const links = tagcloudLinks(s.body, { report: true });
      // 🩸 round 2, P1-1: each tag is an author `[Label](href)` destination, same class as a CTA
      // link; a disallowed one degrades to a plain `<span>` tag, never a live href.
      const tags = links.map((l) => isSafeHref(l.href)
        ? '<a class="st-tag"' + hrefAttrs(l.href) + '>' + inlineHtml(l.label) + '</a>'
        : '<span class="st-tag">' + inlineHtml(l.label) + '</span>').join('');
      return '<section class="st-tagcloud">' + eyebrowP('tagcloud') + (s.title ? '<' + H + headingIdAttr(s.anchor) + '>' + inlineHtml(s.title) + '</' + H + '>' : '') +
        '<div class="st-tag-flow">' + tags + '</div></section>';
    }
    case 'links': {
      // A blogroll: heading + optional caption + one static card per recommended site (name, host,
      // the owner's one-line recommendation). Mirrors Links.astro. Never fetches the linked site —
      // see linksParts for the degradation contract. Zero items → heading + caption, no empty list.
      const lp = linksParts(s.body);
      const cards = lp.items.map((it) => '<li class="st-link">' +
        (it.href
          // `it.href` already went through safeHref (one entity decode + scheme gate);
          // escHrefAttr would decode AGAIN and let `javascript&amp;#58;` through the gate.
          ? '<a class="st-link-name" href="' + escAttr(it.href) + '"' + targetAttrs(it.external ? 'external' : 'internal') + '>' + inlineHtml(it.label) + '</a>'
          : '<span class="st-link-name">' + inlineHtml(it.label) + '</span>') +
        (it.host ? '<span class="st-link-host">' + escHtml(it.host) + '</span>' : '') +
        (it.note ? '<p class="st-link-note">' + inlineHtml(it.note) + '</p>' : '') + '</li>').join('');
      return '<section class="st-links">' + eyebrowP('links') + (s.title ? '<' + H + headingIdAttr(s.anchor) + '>' + inlineHtml(s.title) + '</' + H + '>' : '') +
        (lp.caption ? bodyHtml(lp.caption) : '') + (cards ? '<ul class="st-links-list">' + cards + '</ul>' : '') + '</section>';
    }
    default: { // prose — omit the heading when headingless; `align=left` opts out of centering.
      const align = pm.align ? ' data-align="' + escAttr(typeof pm.align === 'object' ? pm.align.label : pm.align) + '"' : '';
      const prSurface = pm.surface ? ' data-surface="' + escAttr(typeof pm.surface === 'object' ? pm.surface.label : pm.surface) + '"' : '';
      // `ordered` (bare flag) — a numbered-sections prose (legal/policy): the `### ` clauses render as
      // an <ol> of gutter-numbered <h2> clauses (orderedProseHtml). Absent → plain prose body.
      const ordered = pm.ordered != null;
      // `eyebrow="…"` — the small label above the heading, as in the hero branch above.
      const prEyebrow = pm.eyebrow ? '<p class="st-prose-eyebrow">' + inlineHtml(typeof pm.eyebrow === 'object' ? pm.eyebrow.label : pm.eyebrow) + '</p>' : '';
      return '<section class="st-prose"' + align + prSurface + (ordered ? ' data-ordered=""' : '') + '>' + prEyebrow + (s.title ? '<' + H + headingIdAttr(s.anchor) + (s.srcLines ? srcAttr({ srcLine: s.srcLines.head }, 0, 0) : '') + '>' + inlineHtml(s.title) + '</' + H + '>' : '') + proseBodyHtml(s.body, ordered, s.srcLines) + '</section>';
    }
  }
}

// reef#5308 — only simple stylesheets move to the end of <head>, unlayered, after the theme.
// They keep their order relative to each other. A mixed embed's inline CSS now comes later
// even if authored earlier, so it wins otherwise equal cascade ties. Ambiguous input stays
// verbatim in its normal embed section, including anything with an HTML comment opener.
//
// Match on the original string. Sticky matches consume only the next token, and the only
// forward search stops at the FIRST </style prefix. Reject a bad suffix instead of looking
// past it. This keeps the scan linear and offsets intact even when CSS contains Unicode.
const STYLE_ATTRS = ['media', 'type', 'nonce'];
const LINK_ATTRS = ['rel', 'href', 'media', 'crossorigin', 'integrity', 'referrerpolicy', 'type'];
const RE_SHEET_OPEN = /<(style|link)/iy;
const RE_SHEET_ATTR = /[ \t\n\f\r]+([a-zA-Z]+)(?:[ \t\n\f\r]*=[ \t\n\f\r]*(?:"([^"<>]*)"|'([^'<>]*)'|([^ \t\n\f\r"'`=<>]+)))?/y;
const RE_SHEET_END = /[ \t\n\f\r]*(\/?)>/y;
const RE_STYLE_CLOSE = /<\/style/ig;
function isHeadStyleEmbed(s) {
  if (!s || s.type !== 'embed') return false;
  const b = String(s.body || '');
  if (b.includes('<!--') || b.includes('\0')) return false;
  let at = 0, sheets = 0;
  const take = (re) => {
    re.lastIndex = at;
    const match = re.exec(b);
    if (match) at = re.lastIndex;
    return match;
  };
  while (at < b.length) {
    const c = b[at];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f') { at++; continue; }
    const open = take(RE_SHEET_OPEN);
    if (!open) return false;
    const link = open[1].toLowerCase() === 'link';
    const allowed = link ? LINK_ATTRS : STYLE_ATTRS;
    const seen = new Set();
    let attr;
    while ((attr = take(RE_SHEET_ATTR))) {
      const name = attr[1].toLowerCase();
      if (!allowed.includes(name) || seen.has(name)) return false;
      seen.add(name);
      const value = attr[2] ?? attr[3] ?? attr[4];
      if (value === undefined && name !== 'crossorigin') return false;
      if (name === 'rel' && !/^stylesheet$/i.test(value)) return false;
    }
    const end = take(RE_SHEET_END);
    if (!end) return false;
    if (link) {
      if (!seen.has('rel')) return false;
    } else if (end[1] || !take(RE_STYLE_CLOSE) || !take(RE_SHEET_END)) return false;
    sheets++;
  }
  return sheets > 0;
}

// ── `id=`: a section's own anchor ────────────────────────────────────────────────────────────────
// The params EVERY section type takes. No section component reads them, so a list derived from the
// components' `pm.<name>` reads (coral-params.test.mjs) cannot see them: a tool adds this one.
const SECTION_PARAMS = /* @__PURE__ */ Object.freeze({
  id: 'The section\'s anchor: a link to #<id> keeps working when the section moves or is renamed. A letter, then up to 79 letters, digits, - or _; once per page.',
  hidden: 'First word after the type: the section stays in the source and out of everything the site publishes; other anchors stay. hidden=false shows it.',
});
const SECTION_ID = /^[A-Za-z][A-Za-z0-9_-]{0,79}$/;
// Names no section may take: parseSite's own (`s<N>`, `s<N>-…`, `style-…`), and the ids SiteLayout and
// its scripts write around the sections. The latter are refused on every page, whether or not that
// page shows the element, so switching a header button on never takes an anchor away.
const RESERVED_ID = /^(?:s[0-9]+(?:-|$)|style-|rf-|st-ha-|st-age-gate-|signet-|bleedblend-|dc-dock-)/;

// ── `hidden`: a section kept in the source and left out of the site ──────────────────────────────
// Only the first word after the type counts. Anywhere else on the line it does nothing, as before the
// word had a meaning: `eyebrow=The hidden valley`, written without its quotes, is drawn. Every value
// hides except `false`. Drawing skips such a section; the parsed list keeps it, so the sections after
// it keep their numbers.
const RE_HIDDEN_FIRST = /^\s*hidden(?:=("[^"]*"|\S*))?(?=\s|$)/;
function isHiddenSection(section) {
  const first = RE_HIDDEN_FIRST.exec(String((section && section.params) || ''));
  return !!first && first[1] !== 'false' && first[1] !== '"false"';
}

// Cut and quoted for a log the way unknownLogoPosMessage does it.
function quoteForLog(value) {
  const shown = value.length > 200 ? value.slice(0, 200) + '…' : value;
  return JSON.stringify(shown).replace(/[\u007f-\u009f]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}

// What a type line's `id=` asks for: null (it has none), { id }, or { raw } for one that is not
// exactly one valid value. parseParams alone cannot say the last: it drops `id=`, keeps the later of
// two, and reads `id="a"b` as `a`.
function sectionIdClaim(raw) {
  const line = String(raw || '');
  const value = parseParams(line).id;
  const unquoted = line.replace(/"[^"]*"/g, (q) => ' '.repeat(q.length));
  const spaced = /id\s*=/y;
  let written = 0, whole = true;
  for (const m of line.matchAll(/\b(\w[\w-]*)(?:=("[^"]*"(?:→\S+)?|\S+))?/g)) {   // parseParams' own scan
    if (m[1] !== 'id') continue;
    const end = m.index + m[0].length;
    if (m[2] !== undefined) { written++; whole &&= end === line.length || /\s/.test(line[end]); }
    else if (spaced.lastIndex = m.index, spaced.test(unquoted)) { written++; whole = false; }
  }
  if (!written && value === undefined) return null;
  return written === 1 && whole && SECTION_ID.test(value) ? { id: value } : { raw: line };
}

// Every id the elements in a piece of HTML carry, read the way the HTML parser reads tags: nothing
// inside a comment or a raw-text element, the first `id` of a tag, entities decoded. Forward only.
const RE_ID_TAG = /<([a-zA-Z][^\s/>]*)/y;
const RE_ID_ATTR = /[\s/]*([^\s/>][^\s/>=]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>][^\s>]*)))?/y;
const RAW_TEXT = /^(?:script|style|textarea|title|xmp|iframe|noembed|noframes)$/i;
function htmlIds(html) {
  const ids = new Set();
  let at = 0;
  const skipPast = (re, from) => { re.lastIndex = from; at = re.test(html) ? re.lastIndex : html.length; };
  while ((at = html.indexOf('<', at)) >= 0) {
    if (html.startsWith('<!--', at)) { skipPast(/--!?>/g, at + 2); continue; }
    RE_ID_TAG.lastIndex = at;
    const tag = RE_ID_TAG.exec(html);
    if (!tag) { at++; continue; }
    at = RE_ID_TAG.lastIndex;
    let id;
    for (let m; (RE_ID_ATTR.lastIndex = at, m = RE_ID_ATTR.exec(html)); at = RE_ID_ATTR.lastIndex) {
      if (id === undefined && m[1].toLowerCase() === 'id') id = m[2] ?? m[3] ?? m[4] ?? '';
    }
    if (id) ids.add(decodeEntitiesOnce(id));
    if (RAW_TEXT.test(tag[1])) skipPast(new RegExp('</' + tag[1], 'gi'), at);
  }
  return ids;
}

/**
 * One page's sections with the ids the page prints: a section whose `id=` holds gets it as `id`, on a
 * copy; every other section, and the caller's model, keep parseSite's id. Both renderers print from
 * this; an editing door reads `warnings` for what a build would say.
 *
 * In page order the first valid claim to a name wins, but an id some element already carries (a group
 * heading, a form control, an embed's own markup, `chrome`) wins over all of them. A claim that does
 * not hold leaves the generated id in place and is warned about; it is never adjusted.
 *
 * @param {object[]} sections  resolveHeadingIds(parseSite(…)).sections: a heading's `{#id}` is one of the ids
 *   an element already carries, so settle those first; one the page refused then holds no name
 * @param {{ page?: string, chrome?: string, index?: number }} [opts]
 *   `page` — the page's path, for the warnings; `chrome` — author HTML the host puts around the
 *   sections; `index` — the first section's position as the renderer counts it (it keys form ids).
 * @returns {{ sections: object[], warnings: { page: string, section: string, reason: 'malformed'|'reserved'|'no-section'|'taken',
 *   id?: string, other?: string, message: string }[] }}
 *   `section` and `other` are generated ids; `other` is '' when `chrome` holds the name.
 */
function publicSections(sections, { page = '/', chrome = '', index = 0 } = {}) {
  const list = sections || [];
  const claims = list.map((s) => sectionIdClaim(s.params));
  if (!claims.some(Boolean)) return { sections: list, warnings: [] };
  const holder = new Map([...htmlIds(chrome)].map((id) => [id, '']));
  const dropped = _dropWarnings.length;   // this render is only read; the page's own render records its drops
  list.forEach((s, i) => {
    for (const id of htmlIds(renderSection(s, false, { index: index + i }))) if (!holder.has(id)) holder.set(id, s.id);
  });
  _dropWarnings.length = dropped;
  const warnings = [];
  const out = list.map((s, i) => {
    const claim = claims[i];
    if (!claim) return s;
    const { id } = claim;
    const refuse = (reason, why, other) => {
      warnings.push({ page, section: s.id, reason, ...(id ? { id } : {}), ...(other === undefined ? {} : { other }),
        message: `[sitetile] ${page}: section ${s.id}: ${why}` });
      return s;
    };
    const keeps = `The section keeps #${s.id}.`;
    if (isHeadStyleEmbed(s)) return refuse('no-section', `id= ${quoteForLog(id || claim.raw)} is ignored: an embed that holds only styles draws no section.`);
    if (!id) return refuse('malformed', `id= takes one value, a letter and then up to 79 letters, digits, - or _. Got ${quoteForLog(claim.raw)}. ${keeps}`);
    if (RESERVED_ID.test(id)) return refuse('reserved', `id ${quoteForLog(id)} is a reserved name. ${keeps}`);
    if (holder.has(id)) {
      const other = holder.get(id);
      return refuse('taken', `id ${quoteForLog(id)} is already used by ${other ? `section ${other}` : 'the HTML around the page\'s sections'}. ${keeps}`, other);
    }
    holder.set(id, s.id);
    return { ...s, id };
  });
  return { sections: out, warnings };
}

/**
 * Stamp a section's `id` onto the `<section>` tag renderSection just produced.
 *
 * 🔴 Done HERE, at the one seam, and not inside each branch of renderSection.
 * There are fifteen-plus hand-written `<section ...>` strings in that function;
 * editing each one is how three of them silently never get an id, and a missing
 * anchor does not look broken — the link simply lands at the top of the page,
 * which reads as "the citation is a bit vague" rather than as a defect.
 *
 * 🩸 The id itself has been computed since the parser was written
 * (`id: 's' + (si+1) + …`, above) and NOTHING has ever read it: measured
 * 2026-08-18 across this file — zero `.id` reads, zero destructures — and
 * confirmed against live cver.net, whose entire homepage carried one `id`
 * attribute, belonging to a locale banner. A value computed on every parse and
 * thrown away every time.
 *
 * What it buys: deep links to a section, a table of contents that can point at
 * one, and — the reason it is being done now — KAITO citing the PASSAGE it
 * quoted instead of the page containing it. A reader who is handed an article
 * and told the answer is in there somewhere has been given a worse version of
 * the promise "verbatim, and cited".
 */
function withSectionId(html, id) {
  if (!id) return html;
  // 🔴 AFTER the class attribute, never before it, and this is measured rather
  // than stylistic. `reef-mcp/src/inspect.js` reads a page's structure with
  //     [...html.matchAll(/<section class="st-([a-z-]+)/g)]
  // — a literal, position-dependent match. Putting `id` first turns that into
  // zero matches on every page, so `inspect_page` would report a site as having
  // no sections at all, silently, and inspect_page is the tool an agent uses to
  // check its own work. Appended, this change is additive to every string
  // matcher downstream: the existing render assertions in this file's own test
  // suite pass untouched, which is the proof.
  //
  // Only the OPENING tag, only when it has no id already, and anchored to the
  // very start so a nested `<section>` inside an embed body is never rewritten.
  if (!/^<section\b/.test(html) || /^<section\b[^>]*\sid=/.test(html)) return html;
  return html.replace(/^(<section class="[^"]*")/, '$1 id="' + escAttr(id) + '"');
}

// round 2, P1-2: page-level entry point for the drop-warning queue (see `_dropWarnings` above) —
// stamps whatever isSafeHref/isSafeImageSrc recorded DURING this one render with the page it
// happened on, so a caller that wants diagnostics doesn't have to guess which page produced them.
function _stampDropWarnings(site, before) {
  if (_dropWarnings.length === before) return;
  const page = String((site.meta || {})[FRONTMATTER_KEY] || (site.meta || {}).title || '(untitled)');
  for (let i = before; i < _dropWarnings.length; i++) _dropWarnings[i].page = page;
}
/**
 * Render a parsed site to the reference HTML string.
 *
 * @param {object} site  parseSite() output.
 * @param {{path?: string, contentRels?: Set<string>, report?: (message: string) => void, drawHidden?: boolean}} [opts]
 *   `path` — the URL path this page is served at (what Form.astro reads as `Astro.url.pathname`).
 *   🔴 PASS IT FOR ANY NON-ROOT PAGE: an `action=inbox` form writes it into `return_to` and into
 *   the "send another" link, and the default is '/', so a page at /contact/ rendered without it
 *   gets `return_to="/"` and a visitor is sent back to the wrong page.
 *   Native inbox feedback uses the redirect fragment and CSS; the script reads the query.
 *   A query included in `path` is also accepted; return links keep only the pathname.
 *   `contentRels` — contentRelsOf()'s set, which makes the form's "Back to homepage" MEASURED the
 *   way the built page's is (a locale prefix is used only when that locale's home file exists);
 *   absent → the locale prefix of `path` alone decides. With it, a link in a translated page's text
 *   takes the page's language prefix where that language has the page, as in the built page
 *   (locale.mjs → localeLinkPrefix); absent → every link stays as written.
 *   `lang` and `locales` come from the site's own frontmatter, as PageView hands them to Form.astro.
 *   `report` — a function given one message string for each author param the render could not
 *   use (today: a layered hero's unrecognised `logo-pos=`, a section's refused `id=`), every time it
 *   is met. Absent → nothing is said anywhere: these messages are neither printed nor remembered
 *   here (heroVariant, publicSections).
 *   `drawHidden` — draw the page as if no section were `hidden`, for a tool that must see all a page
 *   holds. Absent → hidden sections are left out, as on the built page.
 */
function renderSiteToHtml(site, opts) {
  const _before = _dropWarnings.length;
  const o = opts || {};
  const pathname = String(o.path || '/').split(/[?#]/)[0];
  const ctx = { lang: (site.meta || {}).lang, meta: site.meta || {}, path: pathname,
    contentRels: o.contentRels, report: typeof o.report === 'function' ? o.report : undefined };
  const linkPrefix = o.contentRels ? localeLinkPrefix({ locales: ctx.meta.locales, pathname, pages: [...o.contentRels].map((rel) => contentRel(`/content/${rel}.md`)) }) : null;
  const skip = o.drawHidden ? () => false : isHiddenSection;
  const h1At = pageH1Index(site.sections, skip);
  // This string has no <head>. Put page styles first, ahead of all mixed embeds, so the
  // same source-order tie break as in SiteLayout applies even to earlier mixed embeds.
  const headHtml = (site.sections || []).filter((s) => isHeadStyleEmbed(s) && !skip(s)).map((s) => s.body).join('\n');
  const { sections, warnings } = publicSections(resolveHeadingIds(site).sections, { page: pathname });
  if (ctx.report) for (const w of warnings) ctx.report(w.message);
  const sectionsHtml = sections.map((s, i) => isHeadStyleEmbed(s) || skip(s) ? null : withSectionId(withLocaleLinks(renderSection(s, i === h1At, { ...ctx, index: i }), s.type === 'embed' ? null : linkPrefix), s.id))
    .filter((h) => h !== null).join('\n');
  // `layout: sidebar` — two-column shell: fixed sidebar + main content column.
  // All other values (or absent) fall through to the current single-column output.
  if (String((site.meta || {}).layout || '').trim() === 'sidebar') {
    const navGroups = parseSidebarNav((site.meta || {})['sidebar-nav']);
    const navHtml = navGroups.map((g) =>
      '<div class="st-sidebar-group">' +
      (g.head ? '<p class="st-sidebar-group-head">' + escHtml(g.head) + '</p>' : '') +
      '<ul class="st-sidebar-list">' +
      // 🩸 round 2, P1-1: `it.href` is author `sidebar-nav:` frontmatter, the same class of
      // destination as any other coral link; folded into the EXISTING "no href" fallback branch.
      g.items.map((it) => '<li>' + ((it.href && isSafeHref(it.href))
        ? '<a' + hrefAttrs(it.href) + '>' + escHtml(it.label) + '</a>'
        : '<span>' + escHtml(it.label) + '</span>') + '</li>').join('') +
      '</ul></div>'
    ).join('');
    // The site logo lives at the TOP of the sidebar (WP/Blogger sidebar-theme convention:
    // brand wordmark above the nav), not in a top header band. General for any sidebar site.
    // 🩸 round 2, P1-1/P1-2: `site-logo` is an image src built by hand here (not via imgTag), so
    // it needs its own isSafeImageSrc gate — a disallowed value now drops the whole logo block
    // rather than reaching a live `<img src>`.
    const sbLogoSrc = String((site.meta || {})['site-logo'] || '').trim();
    const sbLogo = (sbLogoSrc && isSafeImageSrc(sbLogoSrc))
      ? '<a class="st-sidebar-logo" href="/"><img src="' + escHrefAttr(sbLogoSrc) + '" alt="' + escAttr((site.meta || {}).title || '') + '" /></a>'
      : '';
    _stampDropWarnings(site, _before);
    return (headHtml ? headHtml + '\n' : '') + '<div class="st-sidebar-layout">' +
      '<aside class="st-sidebar">' + sbLogo + '<nav class="st-sidebar-nav" aria-label="Sidebar">' + navHtml + '</nav></aside>' +
      '<div class="st-sidebar-main">' + sectionsHtml + '</div>' +
      '</div>';
  }
  _stampDropWarnings(site, _before);
  return headHtml ? headHtml + (sectionsHtml ? '\n' + sectionsHtml : '') : sectionsHtml;
}

// round 2, P1-2: opt-in read of the drop-warning queue — returns every {page, scheme, dest}
// recorded since the last call and CLEARS it (so warnings are never double-reported across
// separate takeDropWarnings() calls, e.g. one per build). A build script logs these; nothing in
// this file requires a caller to read them, so existing callers of renderSiteToHtml are unaffected.
//
// R1-P3-2 (adversarial review, round 1): as of this comment, `grep -rn takeDropWarnings` across
// this repo (excluding tests) turns up no consumer at all — the "a build script logs these"
// contract above describes an intended caller, not one that exists HERE. If that caller lives in
// reef (the platform repo that drives this package's build), note it here so the next person
// does not go looking for it in this repo and conclude the feature is dead: <name the reef
// build-script path/module once it exists>. Until then, an author who writes an invalid
// `thanks=` (or any other gated destination) gets silent degradation — the value is dropped and
// the page renders correctly without it, but nothing tells them why.
function takeDropWarnings() { return _dropWarnings.splice(0); }

// ── derived page description ─────────────────────────────────────────────────────────────────────
// A page with no `description:` in its frontmatter used to emit no <meta description>, no
// og:description and no twitter:description at all — so its search snippet and every share card
// were blank. Measured on a live site: 96 pages, not one of them carried the key.
//
// Asking 96 pages × 4 locales of marketing copy to be written before a share card works is the
// wrong bar. This is the ordinary static-site-generator answer: when the author said nothing, say
// what the page opens with. It is never worse than blank, and any page can still override it by
// writing the key — an authored description always wins.
//
// Deliberately NOT clever: first section that has prose, strip the inline markdown a reader would
// not want read aloud, collapse whitespace, cut on a word/sentence boundary near the budget. No
// summarisation, no LLM, no per-site config. A description that sometimes reads a little flat is a
// far cheaper failure than one that quietly invents a claim the page does not make.
const DESC_MAX = 160;
// The standalone model stays dependency-free. The Astro renderer supplies its Markdown
// text reader for both page metadata and llms.txt.
function plainDescriptionText(raw) {
  const noCode = raw.replace(/```[\s\S]*?```/g, ' ');                          // fenced code
  const noImages = replaceMatches(noCode, DESC_IMAGE, () => ' ');               // images
  return replaceMatches(noImages, DESC_LINK, (m, label) => label)         // links → their text
    .replace(/[*_`>#|]/g, ' ')                    // inline emphasis / quote / heading marks
    .replace(/\s+/g, ' ')
    // stripping `**bold**` leaves a gap before the punctuation that followed it
    .replace(/\s+([,.;:!?)\]}，。；：！？」』）】])/g, '$1')
    .trim();
}

let graphemes;
function capDescription(text, max) {
  if (text.length <= max) return text;
  graphemes ||= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  const window = [];
  let stop = 0, gap = 0;
  // Look one cluster ahead so a word ending exactly at the limit still fits.
  for (const { segment } of graphemes.segment(text)) {
    const n = window.length;
    if (segment === ' ') gap = n;
    if (n && (/^[。！？]/u.test(window[n - 1]) || (segment === ' ' && window[n - 1] === '.'))) stop = n;
    if (n >= max) {
      if (stop > max / 2) return window.slice(0, stop).join('').trimEnd();
      if (gap > max / 2) return window.slice(0, gap).join('') + '…';
      // A hard cut in unspaced text can still land inside an abbreviation such as R&D.
      // Keep the entire word on one side of the cut, including after a run of CJK.
      if (/^[A-Za-z&]/.test(segment)) {
        let start = n;
        while (start && /^[A-Za-z&]/.test(window[start - 1])) start--;
        if (start > 0 && (segment === '&' || window.includes('&', start))) window.length = start;
      }
      return window.join('').trimEnd() + '…';
    }
    window.push(segment);
  }
  return text;
}

function deriveDescription(sections, max = DESC_MAX, readText = plainDescriptionText) {
  for (const s of sections || []) {
    if (isHiddenSection(s)) continue;
    // `embed` is raw HTML/JS and `gallery`/`social` are link furniture — none of them is prose a
    // human wrote to be read as a summary.
    if (s && (s.type === 'embed' || s.type === 'gallery' || s.type === 'social')) continue;
    const raw = String((s && withoutHeadingIds(s.body, sectionBodyRender(s))) || '').trim();
    if (!raw) continue;
    const text = readText(raw);
    if (text) return capDescription(text, max);
  }
  return '';
}

// ── The site's name, and the placeholder a site is born with ─────────────────────────────────────
//
// 🩸 A hosting platform seeds a new site's `_site.md` with a placeholder `title:` in the owner's UI
// language ("Untitled site", 未命名網站…). Owners name the site in `brand:` and leave `title:` alone,
// and the site-name chain read `title` first — so og:site_name and the JSON-LD WebSite/publisher
// name went live as 「未命名網站」 on a site whose `brand:` was filled in. Measured on a live site:
// `title: 未命名網站`, a real `brand:`, and every share card and search result named it 未命名網站.
//
// 🔴 ONE LIST, read by both sides. The platform's create step writes `title:` from this table and its
// verify step names a site still carrying one of these values; the layout below treats a title
// equal to any of them as UNSET. Kept here, in the editing model the platform vendors, so the
// writer and the reader cannot drift: a new language or a reworded placeholder is one edit.
// Keyed by the nine UI locale codes the platform seeds in (lower-case BCP 47).
const PLACEHOLDER_SITE_TITLES = Object.freeze({
  'en-us': 'Untitled site',
  'zh-tw': '未命名網站',
  'ja-jp': '無題のサイト',
  'zh-hans': '未命名网站',
  'ko-kr': '제목 없는 사이트',
  'es-es': 'Sitio sin título',
  'de-de': 'Unbenannte Website',
  'fr-fr': 'Site sans titre',
  'pt-br': 'Site sem título',
});
const PLACEHOLDER_SITE_TITLE_SET = new Set(Object.values(PLACEHOLDER_SITE_TITLES).map((t) => t.normalize('NFC')));

/** True when `value` is exactly one of the seeded placeholder titles (trimmed, NFC). */
function isPlaceholderSiteTitle(value) {
  if (value == null) return false;
  const s = String(value).trim().normalize('NFC');
  return s !== '' && PLACEHOLDER_SITE_TITLE_SET.has(s);
}

/**
 * The NAME OF THE SITE — a per-site constant (og:site_name, JSON-LD WebSite/publisher name), never
 * whatever one page calls itself — and WHICH key it came from. `meta['site-title']` is the site
 * config's own `title:` stashed by the catch-all before the page merge; `fallback` is the layout's
 * last resort (its header brand) for sites with no site-level name at all.
 *
 * Order: a real site title (`site-title`) → `brand` → `footer-brand` → the placeholder title
 * (`placeholder`: still the site's one constant name when nothing better exists, so a page's own
 * title never stands in for it) → `fallback`. `key` names the rung that answered, so a caller (a
 * platform's verify step) reports the chain's own choice instead of re-deriving it.
 *
 * @returns {{ name: string, key: 'site-title'|'title'|'brand'|'footer-brand'|'placeholder'|'fallback' }}
 */
function siteNameSource(meta, fallback = '', titleKey = 'site-title') {
  const m = meta || {};
  const str = (v) => (v == null ? '' : String(v).trim());
  const title = str(m['site-title']);
  if (title && !isPlaceholderSiteTitle(title)) return { name: title, key: titleKey };
  if (str(m.brand)) return { name: str(m.brand), key: 'brand' };
  if (str(m['footer-brand'])) return { name: str(m['footer-brand']), key: 'footer-brand' };
  if (title) return { name: title, key: 'placeholder' };
  return { name: str(fallback), key: 'fallback' };
}

/**
 * `siteNameSource` for a meta that MAY lack the `site-title` stash, reading such a meta's `title` as
 * the site title (reported as key `title`). Since tile#279 r2 every route of a site that has a
 * `_site.md` carries the stash (loadSite stamps the config's own title), so the layout does not call
 * this; it remains for a raw site config (configSiteNameSource) and for callers holding a meta with
 * no stash. A placeholder is still unset either way.
 */
function routeSiteNameSource(meta, fallback = '') {
  const m = meta || {};
  if (Object.prototype.hasOwnProperty.call(m, 'site-title')) return siteNameSource(m, fallback);
  return siteNameSource({ ...m, 'site-title': m.title }, fallback, 'title');
}

/**
 * The name a raw SITE CONFIG (`_site.md` frontmatter, as a platform parses it) gives the site — the
 * same answer the build gives on every route: the reserved `site-title` key is ignored, exactly as
 * loadSite ignores it, and `title` is the site title.
 */
function configSiteNameSource(config, fallback = '') {
  const { 'site-title': _reserved, ...rest } = config || {};
  return routeSiteNameSource(rest, fallback);
}

/**
 * EVERY site-name surface a page carries, from ONE `siteNameSource` result (tile#279 r3): og:site_name
 * and the JSON-LD WebSite/publisher name are `name`; the header wordmark and the inbox bubble's
 * data-title / data-site-name are `header` — the site's `brand:` when it has one (the short wordmark
 * a site picks for its own header), else that same `name`.
 *
 * The fallback, when nothing site-level names the site:
 *   · a site WITH a `_site.md` (its meta carries the `site-title` stash, possibly ''): `host`, the
 *     site's own hostname — constant on every route, never a page's title;
 *   · a site with NO `_site.md` (no stash; the home page stands in for the site config): the meta's
 *     own `title`, then `pageTitle` — that legacy shape has nothing site-level to prefer.
 *
 * @param {object} meta  what the route hands the layout
 * @param {{ pageTitle?: string, host?: string }} [o]
 * @returns {{ name: string, key: string, header: string }}
 */
function siteSurfaces(meta, { pageTitle = '', host = '' } = {}) {
  const m = meta || {};
  const str = (v) => (v == null ? '' : String(v).trim());
  const stashed = Object.prototype.hasOwnProperty.call(m, 'site-title');
  const fallback = stashed ? str(host) : (str(m.title) || str(pageTitle));
  const { name, key } = siteNameSource(m, fallback);
  return { name, key, header: str(m.brand) || name };
}

/** The name alone — `siteNameSource(meta, fallback).name`. */
function siteName(meta, fallback = '') {
  return siteNameSource(meta, fallback).name;
}

/**
 * The site's name as it may appear INSIDE a page title — the `<title>`, og:title and twitter:title
 * every route hands SiteLayout, and the footer line that falls back to that title. tile#279's chain
 * for the meta a route holds, `configSiteNameSource`: the route's own `title` (the site config's, or
 * on /language and /<loc>/404 the edition home's, which names that edition) → brand → footer-brand,
 * with a seeded placeholder treated as unset. ONE difference from og:site_name: when only the
 * placeholder is left it is never printed — og:site_name keeps it as the site's last constant name,
 * a title suffix has a choice and omits it. '' when nothing real names the site, so the caller drops
 * the suffix rather than print "Search — " or a placeholder. A site with a real `title:` gets
 * exactly the suffix it had before.
 *
 * 🩸 reef#3040: blog, post, 404, archive and search routes built ` — ${meta.title}` themselves, so
 * a site still carrying the seeded placeholder title printed it in every one of those titles (and
 * in the footer line) after tile#277/#279 had already unset it for og:site_name and JSON-LD.
 */
function titleSiteName(meta) {
  const { name, key } = configSiteNameSource(meta, '');
  return key === 'placeholder' ? '' : name;
}

/** `sep + titleSiteName(meta)`, or '' when the site has no real name — the one way a route appends
 *  the site to its title. `sep` defaults to ' — '; the paginated archives pass '— ' because their
 *  page suffix already ends the head. */
function siteTitleSuffix(meta, sep = ' — ') {
  const name = titleSiteName(meta);
  return name ? sep + name : '';
}

/** The name alone — `routeSiteNameSource(meta, fallback).name`. */
function routeSiteName(meta, fallback = '') {
  return routeSiteNameSource(meta, fallback).name;
}

// ── The page's source revision (text-edit coral; dynamic-corals/text-edit) ─────────────────────
/** The page's source revision: what the frame was rendered from travels with every edit, and an
 *  edit made against any other revision is refused. A content hash (64 bits, cyrb53-style, plus the
 *  length), so any host can compute it from the Markdown alone — at build, to stamp the frame's
 *  `data-revision`, and here, before every edit. */
function sourceRevision(markdown) {
  const s = String(markdown == null ? '' : markdown);
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hex = (n) => (n >>> 0).toString(16).padStart(8, '0');
  return 'r' + s.length.toString(36) + '-' + hex(h2) + hex(h1);
}

export {
  parseSite, serializeSite, isSiteFile, renderSiteToHtml,
  // the source revision an editing preview stamps as `data-revision` (text-edit coral)
  sourceRevision,
  parseParams, carouselHeroAttrs, splitFrontmatter, PARSED_VISIBILITY, fmStr, slugify,
  // inline/body render helpers — exported so the Astro layer (the production seam) shares ONE
  // inline-markdown source with the reference renderer (structure lives in .astro components,
  // inline text rendering stays here via cssmd). Additive; behavior unchanged.
  inlineHtml, bodyHtml, gridCellBodyHtml, orderedProseHtml, proseBodyHtml, srcAttr, ctaHtml, ctaButtonsHtml, ctaCaptionFirst, escAttr,
  // #68: the page-scoped dialogue side state a caller threads through several bodyHtml calls.
  dialogueContext,
  heroParts, socialParts, linkButtonsHtml, firstImage, imgTag, tagcloudLinks, linksParts,
  // a grid/gallery/carousel cell's heading: none when its `### ` line has no words (emit/*.mjs too),
  // and where that line's images go: cellBody (a plain cell), cellCover + cellFigureHtml (a card).
  cellHeading, cellBody, cellCover, cellFigureHtml, imageLinkHtml,
  // sidebar layout helpers — exported so the Astro layer can reuse the same parser.
  parseSidebarNav,
  // custom heading ids (`## Title {#my-id}`): the one reader of the form, the page-wide answer to who
  // gets which id, the same question for a post (visible-text.mjs), and what the emitters write with.
  splitHeadingId, headingIdContext, resolveHeadingIds, withoutHeadingIds, sectionBodyRender, cellBodyRender, peopleGroupId, collectionGroupId,
  FRONTMATTER_KEY, KNOWN_TYPES, SITE_LAYER_KEYS,
  deriveDescription, DESC_MAX,
  // round 2, P1-2: opt-in diagnostics for destinations dropped by the shared safe-href/safe-src
  // policy — see takeDropWarnings' own comment. Additive; no existing export's shape changed.
  takeDropWarnings,
  // round 3: the Astro layer's front door to the same policy — see safeHref's own comment.
  safeHref, safeSrc,
  // the new-tab rule for a link that leaves the site — see outwardAttrs' own comment.
  setSiteAddress, isOutward, outwardAttrs,
  // the same policy without the build-time drop record (cardtile's Card links and images)
  hrefAllowed, imageSrcAllowed,
  // …and the one reason that policy gives that is not a scheme: the control character, named
  destControlCharacter,
  // reef#2857: the text-free hero predicate and the page-h1 owner both renderers share.
  heroHeadingless, pageH1Index,
  // reef#5308: the page-style embed test — PageView (into <head>, no <section>) and parseSite's ids.
  isHeadStyleEmbed,
  // `id=`: the ids a page prints (PageView, BlogIndexView, the text-edit applier), and the params
  // every section type takes.
  publicSections, SECTION_PARAMS,
  // `hidden`: whoever draws or lists a page's sections asks this and skips, without renumbering.
  isHiddenSection,
  // reef#5153: where a bare address starts and ends — the body autolink and the blog excerpt's one rule.
  URL_SOURCE, URL_FLAGS, splitUrlTail,
  // reef#2857 r2: the hero variant selection (Hero.astro) and the h1-capable type test (Section.astro).
  heroVariant, canCarryH1,
  // form coral `thanks=` — a stricter, site-internal-only sibling; see safeInternalPath's own comment.
  safeInternalPath,
  // the `action=inbox` form's inline script — Form.astro emits this same text (#1933 S4b).
  INBOX_FORM_SCRIPT,
  // tile#148: the YouTube line — the paragraph test and the list of a body's videos (blog featured image).
  youtubeLine, youtubeLines,
  // the editing door's view of the dialogue convention — see quoteRunReport's own comment.
  quoteRunReport,
  // round 5: the CSS-string escape a gated destination needs before an unquoted url() token —
  // see cssUrlString's own comment.
  cssUrlString,
  // the paragraph soft-line join, exported so its linearity test can count its work directly —
  // see softJoin's own comment.
  softJoin,
  // the link/image matcher and its shapes, exported so their test can hold each shape against the
  // regex it replaced — see bracketMatches' own comment.
  bracketMatches, replaceMatches, BRACKET_SHAPES,
  // one frontmatter line's key and value, exported so cardtile's parse-card-run-cost test can hold it
  // against the regex it replaced — see frontmatterLine's own comment.
  frontmatterLine,
  // the three quote-head patterns, exported so whitespace-run-cost.test.mjs can hold each against the
  // lazy form it replaced — see RE_TURN_HEAD's own comment.
  RE_TURN_HEAD, RE_BOLD_HEAD, RE_CALLOUT_HEAD,
  // the seeded placeholder site titles and the site-name chain that treats one as unset.
  PLACEHOLDER_SITE_TITLES, isPlaceholderSiteTitle, siteName, routeSiteName,
  // …and which key answered: { name, key } (see siteNameSource).
  siteNameSource, routeSiteNameSource, configSiteNameSource,
  // …and every surface a page derives from that one result (header, bubble, og, JSON-LD).
  siteSurfaces,
  // …and the name a page TITLE may carry: never a placeholder; '' drops the suffix (reef#3040).
  titleSiteName, siteTitleSuffix,
};
