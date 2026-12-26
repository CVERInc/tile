// One person's first front tile, drawn on its own (the engine half of a page that shows several people's tiles).
//
// A Cards page writes everything that is one person's on the document: the accent and the theme ramp on
// `:root`, the mode on `<html>`, the tile stylesheet at the top of the grid, a back's id as an element id.
// Two people's tiles on one page would overwrite each other on every one of those. `renderFirstTile`
// draws the same tile the page draws — the same parser, the same `renderGrid`, the same token code —
// and moves each of them:
//
//   per person   on ONE wrapper element, `<article class="st-tile-solo" …>`: the `--cp-*` tokens in its
//                `style`, the mode in `data-theme`, the language in `lang`, the name in `aria-label`;
//                corner style, header layout and icon style are the classes `renderGrid` already puts
//                on the `.st-card` inside it. Nothing is written on `:root`, `html` or `body`.
//   shared       `css`: the engine's tile stylesheet (NATIVE_CSS) and the wrapper's own rules. The same
//                bytes for everybody, so a page carries it once for any number of tiles.
//   backs        a tile that opened a back is a plain link to the address the caller passes; the back
//                does not come along, and no element id or in-page target is written.
//
// It reports and never decides: `empty` with a `reason` when the tile draws nothing or only its frame,
// `standalone: false` with a `reason` for a kind that cannot share a page yet. The caller chooses.
//
// No network, no store, no clock: the source in, data out.
//
// 🔴 The three steps below marked "from the outside" work on `renderGrid`'s output instead of asking the
// renderer for it, on purpose: the renderer is bundled into the editor, and this module changes none of
// its bytes. Each is pinned by cardtile-first-tile.test.mjs, which feeds them output that has drifted, and
// fails closed (`reason: 'markup'`) if the renderer's output stops being the shape it reads.
import { parseCard } from './card-core.js';
import { renderGrid, NATIVE_CSS, REL_OWN } from './card-render.mjs';
import { tokens, parseColour, toHex, DEFAULT_ACCENT } from './colour.mjs';
import { isTemplateOnly } from './card-blank.mjs';
import { splitFrontmatter } from '../sitetile/site-core.js';
import { escHtml } from '../cssmd/cssmd.js';
import { VIDEO_RE } from './yt.mjs';

const escAttr = (s) => escHtml(s == null ? '' : s).replace(/"/g, '&quot;');

/** the wrapper's class: every per-person value is declared on the element that carries it */
export const FIRST_TILE_CLASS = 'st-tile-solo';

// (Computed constants are marked pure: the editor's bundle is made from the Worker's import graph, which reaches
// this module through serve/cardtile-draw.mjs, and an unmarked one would stay in the editor's page. See the same
// note in serve/cardtile-page-csp.mjs; service-host-off.test.mjs is what goes red.)
//
// The names of the theme ramp, read off the engine's own token block (the names do not depend on the
// mode or the accent), so a token added to the ramp is carried here without a second list.
const RAMP_NAMES = /* @__PURE__ */ (() => tokens('dark', DEFAULT_ACCENT).split(';').map((d) => d.slice('--cp-'.length, d.indexOf(':'))))();
const rampAs = (prefix) => RAMP_NAMES.map((n) => `--cp-${n}:var(--${prefix}-${n})`).join(';');

/**
 * The wrapper's rules. Static: nothing here is one person's.
 *
 * A pinned mode needs no rule: its ramp is written on the wrapper as `--cp-*`. A person who pins none
 * follows the READER, which an inline style cannot say (it has no media query), so the wrapper carries
 * both ramps under their own names (`--cpd-*` dark, `--cpl-*` light) and these rules pick one — dark
 * unless the reader asks for light, the page's own rule (colour.mjs themeCss).
 * The ground: the engine's stylesheet paints `.st-card` white when the DOCUMENT is light (`:root[data-theme="light"]`,
 * and `:root:not([data-theme="dark"])` for a reader who prefers light). On a shared page the document's mode is
 * nobody's, so that would whiten a person who pinned dark. Here the card is clear and the wrapper paints that
 * person's own ground: the colour their ink, muted and link tokens were checked against (colour.mjs palette).
 * The margins: a grid section and a prose row end with the gap to the NEXT one; a lone tile has none.
 */
export const FIRST_TILE_CSS = /* @__PURE__ */ (() => [
  `.${FIRST_TILE_CLASS}{display:block;background:var(--cp-ground);color:var(--cp-ink);color-scheme:dark}`,
  `.${FIRST_TILE_CLASS}[data-theme="light"]{color-scheme:light}`,
  `.${FIRST_TILE_CLASS}[data-theme="auto"]{color-scheme:light dark;${rampAs('cpd')}}`,
  `@media(prefers-color-scheme:light){.${FIRST_TILE_CLASS}[data-theme="auto"]{${rampAs('cpl')}}}`,
  // one type selector more than the engine's two document-keyed rules, so the order of the sheets does not decide
  `article.${FIRST_TILE_CLASS}[data-theme] .st-card{background:none}`,
  `.${FIRST_TILE_CLASS} .st-grid,.${FIRST_TILE_CLASS} .st-bleed{margin-bottom:0}`,
  // the engine's prose rule reads a colour only a Cards page declares and falls back to a pale one made for a
  // dark page; here the words take this person's own ink, the one checked against their ground
  `.${FIRST_TILE_CLASS} .st-prose{color:var(--cp-ink)}`,
].join(''))();
const CSS = /* @__PURE__ */ (() => NATIVE_CSS + FIRST_TILE_CSS)();

// the accent family the page's own accent block declares (card-render renderPage); `--cp-accent-bright`
// is in the ramp, computed for the mode
const accentCss = (a) => `--cp-accent:${a};--cp-accent-bg:color-mix(in srgb,${a} 12%,transparent);--cp-accent-border:color-mix(in srgb,${a} 25%,transparent);--cp-accent-glow:color-mix(in srgb,${a} 35%,transparent)`;
const renamed = (decls, prefix) => decls.split(';').map((d) => `--${prefix}-` + d.slice('--cp-'.length)).join(';');

// frontmatter values, quotes stripped the way the page strips them (matched outer quotes only)
const unquote = (v) => (/^(['"]).*\1$/.test(v) ? v.slice(1, -1).trim() : v);
const LANG_RE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

/** the address a back-linked tile goes to: an absolute http(s) URL, as the URL parser writes it; '' otherwise */
const addressOf = (raw) => {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  try { const u = new URL(raw.trim()); return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : ''; } catch { return ''; }
};

// ── from the outside, 1: the stylesheet ──────────────────────────────────────────────────────────────
// renderGrid opens the card with its stylesheet; here it is returned apart. Cut out by position, so a
// large picture in the markup is not scanned or rewritten for it.
const NATIVE_STYLE = /* @__PURE__ */ (() => `<style>${NATIVE_CSS}</style>`)();
const withoutStyle = (grid) => {
  const at = grid.indexOf(NATIVE_STYLE);
  return at < 0 || at > 256 ? null : grid.slice(0, at) + grid.slice(at + NATIVE_STYLE.length);
};
// ── from the outside, 2: a back's anchor ─────────────────────────────────────────────────────────────
// What the renderer writes for a tile that opens a back (card-render anchorFor / backAnchor / the door),
// and the back a video, slides, embed or social tile only names. Every value inside these attributes is
// escaped by the renderer, so a `"` here is always the attribute's own.
const BACK_ANCHOR = / href="#[^"]*" data-drawer="[^"]*" aria-haspopup="dialog"(?: data-back-url="[^"]*" data-back-rel="[^"]*")?/g;
const NAMED_BACK = /(<div class="st-cell[^>]*) data-back="[^"]*">/;
// ── from the outside, 3: what must not be left ───────────────────────────────────────────────────────
// An element id, anything that points at an element by id, a back, or a stylesheet of the tile's own: any of
// them can meet another person's. Read off the TAGS, attribute by attribute and in either quote style, so
// words on a tile that only look like an attribute are words. Text the renderer writes holds no `<` (it is
// escaped), so a `<` that is not the start of a whole tag (a comment, a tag with a quote left open) is
// something this cannot read, and that is refused too.
const TAG = /<\/?[A-Za-z](?:"[^"]*"|'[^']*'|[^>"'])*>/g;
const ATTR = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
const NEVER_ALONE = new Set(['id', 'for', 'aria-labelledby', 'aria-describedby', 'data-drawer', 'data-back', 'data-back-url', 'data-back-rel']);
const URL_TO_ID = /url\(\s*(?:["']|&quot;|&#0*39;|&#x0*27;|&apos;)?\s*#/i;
const notAlone = (html) => {
  let at = 0;
  for (const m of html.matchAll(TAG)) {
    if (html.slice(at, m.index).includes('<')) return true;
    at = m.index + m[0].length;
    const tag = m[0];
    if (tag[1] === '/') continue;
    const nameEnd = tag.search(/[\s\/>]/);
    if (tag.slice(1, nameEnd).toLowerCase() === 'style') return true;
    for (const a of tag.slice(nameEnd, -1).matchAll(ATTR)) {
      const attr = a[1].toLowerCase();
      const value = a[2] ?? a[3] ?? a[4] ?? '';
      if (NEVER_ALONE.has(attr)) return true;
      if ((attr === 'href' || attr.endsWith(':href')) && value.trimStart().startsWith('#')) return true;
      if (URL_TO_ID.test(value)) return true;
    }
  }
  return html.slice(at).includes('<');
};
/** steps 2 and 3 on a tile's markup (the stylesheet already cut): the markup to wrap, or null when it cannot stand alone */
const keptApart = (tileHtml, addr) => {
  let html = tileHtml;
  // replacer functions: an address is data, and a replacement STRING would expand `$'`, `$&`, `$$` inside it
  if (html.includes('data-drawer=')) {
    const link = addr ? ` href="${escAttr(addr)}" rel="${REL_OWN}"` : '';
    html = html.replace(BACK_ANCHOR, () => link);
  }
  if (html.includes(' data-back="')) html = html.replace(NAMED_BACK, (_, opening) => opening + '>');
  return notAlone(html) ? null : html;
};
/** @internal for cardtile-first-tile.test.mjs only: the steps that read the renderer's output. Not part of the contract. */
export const _internal = { withoutStyle, keptApart };

const result = (html, kind, extra) => ({ html, css: CSS, kind, empty: false, reason: '', standalone: true, ...extra });
const nothing = (kind, reason) => result('', kind, { empty: true, reason, standalone: false });
const blank = (v) => !String(v == null ? '' : v).trim();

/**
 * renderFirstTile(source, address, options) → { html, css, kind, empty, reason, standalone }
 *
 *   source    one person's Cards source (a string), or the model `parseCard` made of it
 *   address   that person's public Cards address (absolute http/https). Where a back-linked tile goes,
 *             and what the profile's QR says. Not a usable address: such a tile is drawn with no link.
 *   options   { handle?: the name when the file has no title · icons?: the drawn marks (name → svg) ·
 *               arrow?: the arrow template, for a person who writes `arrows: on` ·
 *               assetUrls?: { <asset id>: <address> } pictures the caller serves by address: named in
 *               the markup instead of inlined as data: }
 *             Missing, null or not an object: read as {}.
 *
 * The result always has exactly these six keys:
 *
 *   html        the first front tile inside its wrapper (`<article class="st-tile-solo" …>`). Always ''
 *               when `standalone` is false. NOT always '' when `empty` is true: a tile that draws only
 *               its frame (`starter`, `name-only`, and `no-content` for a text tile) hands the frame over.
 *   css         ONE constant stylesheet, the same string on every call and for every person. Include it
 *               once per document, however many tiles the document holds. See "What `css` is not".
 *   kind        the tile's kind; '' when there is no tile. For a kind the engine does not know this is
 *               the AUTHOR'S OWN WORD, unescaped: escape it before writing it anywhere.
 *   empty       true when the tile draws nothing or only its frame
 *   standalone  false when no markup is handed over: the tile draws nothing, or its kind cannot share a
 *               page as it is
 *   reason      why, from a closed list; '' when the tile is drawn and not empty
 *                 with `empty: true`:
 *                   no-tiles      no front tile at all (`kind` is '')
 *                   starter       the untouched starter file (frame returned)
 *                   name-only     a profile with nothing but the name (frame returned)
 *                   no-content    a text tile with no words (frame returned); an embed with none
 *                   no-address    a link with nowhere to go
 *                   no-picture    a feature with no picture
 *                   no-pictures   slides with none
 *                   no-source     a video naming neither a video nor a channel
 *                   no-links      a social tile with none
 *                   nothing       any other tile that drew nothing
 *                 with `empty: false, standalone: false`:
 *                   embed           the author's script in a frame: the caller's decision
 *                   slides-css      a slideshow writes page-wide rules and element ids
 *                   channel-lookup  the channel's latest video is looked up before a page is drawn, and
 *                                   nothing is looked up here
 *                   markup          the renderer wrote something this function does not know how to
 *                                   keep apart
 *
 * What `css` is not. It is the engine's tile stylesheet plus the wrapper's rules, and by itself it does
 * NOT make a tile look the way it does on that person's own page. Still the caller's to supply, from the
 * page stylesheet (serve/card.css), for the tile to look right:
 *   · the reset (`*{margin:0;padding:0;box-sizing:border-box}`) and the fonts;
 *   · the spacing and radius scales `--s-*` / `--r-*`, and `--cp-serif`, declared where the tiles
 *     inherit them;
 *   · the grid: `.st-cells-wrap` as a size container, `.st-cells{display:grid}`, its six columns under
 *     `.st-card`, and the `[data-span]` placements;
 *   · a tile's surface: the `.st-cell` box, and its background, border and ink (`.st-card .st-cell`);
 *   · the profile row (`.st-card .st-hero` and the rules under it), the link tile's flex layout with its
 *     title and sub styles (`.st-cell-tile …`), and the picture overlay's positioning (`.st-gal-*`);
 *   · the scripts that draw the QR and play a video.
 * Take those WITHOUT that sheet's `:root`, `html` and `body` rules: they are the one-person document
 * this function exists to avoid. With `css` alone a tile's ground, ink and accent are that person's and
 * its words are readable; its layout is not there.
 *
 * (not scoped) these global class rules in `css` will also match a host page that uses the same class
 * names: `.st-grid`, `.st-prose`, `.st-social`, and `.st-card` (which the engine's two document-keyed
 * rules paint by the document's mode).
 *
 * The untouched starter is recognised from the source text only (card-blank isTemplateOnly reads text).
 */
export function renderFirstTile(source, address, options = {}) {
  const fromText = typeof source === 'string';
  const model = fromText ? parseCard(source) : (source || {});
  const cell = (model.cells || [])[0];
  if (!cell) return nothing('', 'no-tiles');
  const kind = String(cell.type || '');
  // asked only of a file with no pictures of its own (one that has any is not the starter), so a heavy file is read once
  if (fromText && !Object.keys(model.assets || {}).length && isTemplateOnly(source)) {
    // the starter still draws; whether to show it is the caller's
    return draw(model, cell, kind, address, options, { empty: true, reason: 'starter' });
  }
  const p = cell.params || {};
  if (kind === 'embed') return blank(cell.body) ? nothing(kind, 'no-content') : result('', kind, { standalone: false, reason: 'embed' });
  if (kind === 'video' && !VIDEO_RE.test(String(p.yt || '').trim())) {
    return blank(p.channel) ? nothing(kind, 'no-source') : result('', kind, { standalone: false, reason: 'channel-lookup' });
  }
  return draw(model, cell, kind, address, options, null);
}

const DREW_A_CELL = /<div class="st-cell[ "]/;           // a cell's own element (not `st-cells`, the grid that holds it)
const DREW_NOTHING = { link: 'no-address', feature: 'no-picture', slides: 'no-pictures', video: 'no-source', social: 'no-links' };

function draw(model, cell, kind, address, given, starter) {
  const options = given && typeof given === 'object' ? given : {};
  const { meta } = splitFrontmatter(String(model.pre || '') + '\n');
  const fm = (k) => unquote(String(meta[k] == null ? '' : meta[k]).trim());
  const name = fm('title') || String(options.handle || '');
  const addr = addressOf(address);
  const lang = LANG_RE.test(fm('lang')) ? fm('lang') : '';
  // the model's backs ride along so the renderer knows which `back=` names are real; none of them is drawn
  const grid = renderGrid({ cols: model.cols, cells: [cell], drawers: model.drawers || [] }, {
    name,
    handle: String(options.handle || ''),
    icons: options.icons || {},
    arrow: options.arrow || '',
    arrows: fm('arrows'),
    assets: model.assets,
    assetUrls: options.assetUrls || undefined,
    cardUrl: addr,
    radius: fm('radius'),
    header: fm('header'),
    iconStyle: fm('icons'),
    lang,
  });
  let tileHtml = withoutStyle(grid);
  if (tileHtml == null) return result('', kind, { standalone: false, reason: 'markup' });
  // nothing drawn: the grid, or the full-width row, holds no cell
  if (!DREW_A_CELL.test(tileHtml)) return nothing(kind, (starter && starter.reason) || DREW_NOTHING[kind] || 'nothing');
  if (kind === 'slides') return result('', kind, { standalone: false, reason: 'slides-css' });
  tileHtml = keptApart(tileHtml, addr);
  if (tileHtml == null) return result('', kind, { standalone: false, reason: 'markup' });

  // the wrapper: every value below is made here from a checked shape — a colour the engine's colour reader
  // read and wrote back as hex, one of three mode words, a language tag — or escaped (the name)
  const rgb = parseColour(fm('accent'));
  // the colour reader takes `rgb(1.2.3,0,0)` and hands back a channel that is not a number: that is no colour
  const accent = rgb && rgb.every(Number.isFinite) ? toHex(rgb) : DEFAULT_ACCENT;
  const mode = fm('theme') === 'light' || fm('theme') === 'dark' ? fm('theme') : '';
  const ramp = mode ? tokens(mode, accent) : renamed(tokens('dark', accent), 'cpd') + ';' + renamed(tokens('light', accent), 'cpl');
  const open = `<article class="${FIRST_TILE_CLASS}" data-theme="${mode || 'auto'}"${lang ? ` lang="${lang}"` : ''}${name ? ` aria-label="${escAttr(name)}"` : ''} style="${accentCss(accent)};${ramp}">`;
  const html = open + tileHtml + '</article>';
  if (starter) return result(html, kind, starter);
  // only a frame: a prose row with no words, a profile with nothing but the name
  if (kind === 'text' && blank(cell.body)) return result(html, kind, { empty: true, reason: 'no-content' });
  if (kind === 'profile' && blank(cell.body) && !tileHtml.includes('<img') && !tileHtml.includes('class="st-chip"')) return result(html, kind, { empty: true, reason: 'name-only' });
  return result(html, kind, null);
}
