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
// its bytes. Each is pinned by cardtile-first-tile.test.mjs and fails closed (`reason: 'markup'`) if the
// renderer's output stops being the shape it reads.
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

// The names of the theme ramp, read off the engine's own token block (the names do not depend on the
// mode or the accent), so a token added to the ramp is carried here without a second list.
const RAMP_NAMES = tokens('dark', DEFAULT_ACCENT).split(';').map((d) => d.slice('--cp-'.length, d.indexOf(':')));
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
export const FIRST_TILE_CSS = [
  `.${FIRST_TILE_CLASS}{display:block;background:var(--cp-ground);color:var(--cp-ink);color-scheme:dark}`,
  `.${FIRST_TILE_CLASS}[data-theme="light"]{color-scheme:light}`,
  `.${FIRST_TILE_CLASS}[data-theme="auto"]{color-scheme:light dark;${rampAs('cpd')}}`,
  `@media(prefers-color-scheme:light){.${FIRST_TILE_CLASS}[data-theme="auto"]{${rampAs('cpl')}}}`,
  // one type selector more than the engine's two document-keyed rules, so the order of the sheets does not decide
  `article.${FIRST_TILE_CLASS}[data-theme] .st-card{background:none}`,
  `.${FIRST_TILE_CLASS} .st-grid,.${FIRST_TILE_CLASS} .st-bleed{margin-bottom:0}`,
].join('');
const CSS = NATIVE_CSS + FIRST_TILE_CSS;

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
const NATIVE_STYLE = `<style>${NATIVE_CSS}</style>`;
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
// an element id, an in-page target, a back, or a stylesheet of the tile's own: any of them can meet another person's
const NOT_ALONE = /\sid="|href="#|data-drawer=|data-back=|<style/;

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
 *
 *   html        the first front tile inside its wrapper; '' when nothing is drawn or `standalone` is false
 *   css         the shared stylesheet, the same string on every call (include it once per page)
 *   kind        the tile's kind ('' when there is no tile)
 *   empty       true when the tile draws nothing or only its frame; `reason` says which:
 *               no-tiles · starter · no-address · no-picture · no-pictures · no-source · no-links ·
 *               no-content · name-only · nothing
 *   standalone  false when the tile cannot share a page as it is; `reason` says why when it is not empty:
 *               embed (the author's script in a frame: the caller's decision) · slides-css (a slideshow
 *               writes page-wide rules and element ids) · channel-lookup (the channel's latest video is
 *               looked up before a page is drawn, and nothing is looked up here) · markup (the renderer
 *               wrote something this function does not know how to keep apart)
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

function draw(model, cell, kind, address, options, starter) {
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
  if (tileHtml.includes('data-drawer=')) tileHtml = tileHtml.replace(BACK_ANCHOR, addr ? ` href="${escAttr(addr)}" rel="${REL_OWN}"` : '');
  if (tileHtml.includes(' data-back="')) tileHtml = tileHtml.replace(NAMED_BACK, '$1>');
  if (NOT_ALONE.test(tileHtml)) return result('', kind, { standalone: false, reason: 'markup' });

  // the wrapper: every value below is made here from a checked shape — a colour the engine's colour reader
  // read and wrote back as hex, one of three mode words, a language tag — or escaped (the name)
  const rgb = parseColour(fm('accent'));
  const accent = rgb ? toHex(rgb) : DEFAULT_ACCENT;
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
