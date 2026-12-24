// reef.cards/draw: the first tile of several Cards, drawn at random from the platform's pool.
//
// Two sources. The platform says WHO may be drawn: `GET /api/v2/public/card-draw` deals handles and applies its
// own rule on every deal, and only the handles are read here. Its answer is up to DRAW_LIST_TTL_S old by the time
// it is used, so this Worker's store has the last word on every visit: only a handle whose current lifetime it
// holds as `in` (card-api poolKey) is drawn. WHAT is drawn is the person's own file, from the same store, through
// the engine's renderFirstTile, as it is on their page but for the level of its heading (drawOne).
//
// 🔴 THE PLATFORM IS ASKED ONCE A MINUTE, NOT ONCE A VISIT. That endpoint allows 60 calls a minute per source
// address, and every visitor reaches it from this Worker's address. So a dealt list is kept at the edge for
// DRAW_LIST_TTL_S, and each visit shuffles that list for itself. The Cache API is per data centre: one call a
// minute from each, plus the few visits that arrive while a call is still out. A failure is kept too, for
// DRAW_REST_S, so a platform that is down or refusing is not asked again by every visitor, each waiting out
// the timeout. Nothing about a person is kept: their file, their stop and their pool state are read from the
// store on every visit, so whoever stopped, opted out or was deleted is gone from here as soon as the store says
// so, whatever the kept list says. Nothing about a visitor is kept either.
//
// Off unless CARDS_DRAW is exactly "on" (drawIsOn); the route is card-worker.mjs's.
import { renderFirstTile } from '../cardtile-first-tile.mjs';
import { REL_OWN } from '../card-render.mjs';
import { themeCss } from '../colour.mjs';
import { escHtml } from '../../cssmd/cssmd.js';
import { SANDBOX_LOCALES } from '../w/sandbox-i18n.mjs';
import { deckStrings } from '../w3/deck-i18n.mjs';
import { DECK_CSS_PATH } from '../w3/deck-page.mjs';
import { CSS, ICONS, ARROW } from './card-assets.mjs';
import { liveCard, boundHostOf, VALID_HANDLE, POOL_IN } from './card-api.mjs';
import { platformOrigin } from './card-report.mjs';
import { pageCspHeaders, videoScript } from './cardtile-page-csp.mjs';
import { ON_DEMAND_TILES, scanCard, blankAbove, deckFront, windowsOf, windowOf } from './size-tier.mjs';

export const DRAW_PATH = '/draw';
/** on only when the setting is exactly "on": a typo is off */
export const drawIsOn = (env) => env?.CARDS_DRAW === 'on';

/**
 * 🔴 THE ONE TABLE of which first tiles are shown: the `reason` renderFirstTile gives (its closed list; '' is a
 * tile with something on it) → 'draw' or 'skip'. A skipped one is replaced from the handles left in the same
 * answer. What it says is the product owner's to change, here and nowhere else.
 *
 * The last four come with no markup, so 'draw' does nothing for them until the engine can hand them over.
 */
export const DRAW_RULE = {
  '': 'draw',
  // nothing on it, or only its frame
  'no-tiles': 'skip',
  starter: 'skip',
  'name-only': 'skip',
  'no-content': 'skip',
  'no-address': 'skip',
  'no-picture': 'skip',
  'no-pictures': 'skip',
  'no-source': 'skip',
  'no-links': 'skip',
  nothing: 'skip',
  // something on it, and it cannot share a page yet
  embed: 'skip',
  'slides-css': 'skip',
  'channel-lookup': 'skip',
  markup: 'skip',
};

/** tiles on a page: what the endpoint deals when it is not told a number */
export const DRAW_HAND = 4;
/**
 * how many handles are asked for: the most the endpoint deals. What the hand does not use is the spares.
 * 🔴 Check the parameter's name (`count`, poolUrl) against the endpoint before CARDS_DRAW is turned on: it is not
 * written down in this repository. An endpoint that ignores it deals its default, which leaves no spares.
 */
export const DRAW_DEALT = 12;
/**
 * the key of the list in the endpoint's answer: `{ "cards": [{ "handle": … }, …] }`. Under any other name, or in any
 * other shape, there is nothing here. 🔴 Check it with `count`, before CARDS_DRAW is turned on, for the same reason.
 */
export const DRAW_LIST_KEY = 'cards';
/**
 * the most one tile's markup may weigh, in bytes; a heavier one is skipped, and a spare takes its place.
 * A tile's own pictures are inlined (base64, a third over their bytes) and the page is `no-store`, so every
 * press downloads them again, and a file may hold 25 MB. Measured: a tile without pictures is about 2 KB; the
 * largest pictures of the picture-heavy specimen (docs/experiments/cards-pictures-2026-11) are about 280 KB,
 * 373 KB inlined; a very detailed photo at the editor's full size is 900 KB inlined, and the editor's ceiling
 * (1500 KB) is 2 MB. 512 KB takes the first and not the others, and DRAW_HAND of them hold a press to about 2 MB.
 * Skipped and not drawn without its pictures: a picture tile without its picture is nothing, and a profile
 * without its face is not what that person made.
 * (Written out, 512 × 1024: a computed constant here would stay in the editor's bundle, see cardtile-first-tile.mjs.)
 */
export const DRAW_TILE_MAX_BYTES = 524288;
/** how long a dealt list is shared, in seconds: as long as a person's own page is cached (card-worker CARD_HEADERS) */
export const DRAW_LIST_TTL_S = 60;
/** how long a platform that gave no list is left alone, in seconds; also the page's Retry-After */
export const DRAW_REST_S = 10;
const DRAW_TIMEOUT_MS = 3000;

const poolUrl = (env) => `${platformOrigin(env)}/api/v2/public/card-draw?count=${DRAW_DEALT}`;

/** the handles in an answer: those DRAW_LIST_KEY's list names, each once */
function handlesIn(answer) {
  const list = answer?.[DRAW_LIST_KEY];
  if (!Array.isArray(list)) return [];
  return [...new Set(list.map((e) => String(e?.handle ?? '').toLowerCase()).filter((h) => VALID_HANDLE.test(h)))];
}

async function askPool(url) {
  let why;
  try {
    const res = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(DRAW_TIMEOUT_MS) });
    const handles = res.ok ? handlesIn(await res.json()) : [];
    if (handles.length) return handles;
    why = res.ok ? 'no_handles' : `status_${res.status}`;
  } catch { why = 'no_answer'; }
  console.warn(JSON.stringify({ event: 'cards_draw_unavailable', why }));
  return [];
}

/** the handles that may be drawn now ([]: none to be had), from the edge or from the platform */
async function drawPool(env, ctx) {
  const url = poolUrl(env);
  const cache = globalThis.caches && globalThis.caches.default;
  // on our own origin, as every key here; the platform's address in it keeps two deployments apart
  const key = new Request(`https://reef.cards/_draw-pool?from=${encodeURIComponent(url)}`);
  const read = async () => {
    try { const hit = cache && await cache.match(key); return hit ? await hit.json() : null; } catch { return null; }
  };
  const kept = await read();
  if (kept) return kept;
  const handles = await askPool(url);
  if (!handles.length) {
    // another visitor may have got a list while this call was failing: use it, and never write over it
    const since = await read();
    if (since) return since;
  }
  if (cache) {
    const put = cache.put(key, new Response(JSON.stringify(handles), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': `max-age=${handles.length ? DRAW_LIST_TTL_S : DRAW_REST_S}` },
    })).catch(() => {});
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(put); else await put;
  }
  return handles;
}

function shuffled(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** renderFirstTile over a file of any size: above the tier (size-tier.mjs) a file is never parsed whole, only its first window */
function firstTileOf(md, address, handle) {
  const options = { handle, icons: ICONS, arrow: ARROW };
  if (!scanCard(md, { limit: ON_DEMAND_TILES }).above) return renderFirstTile(md, address, options);
  const idx = scanCard(md);
  if (blankAbove(md, idx)) return { html: '', reason: 'starter' };
  const front = deckFront(md);
  const model = windowOf(md, idx, windowsOf(md, idx, { front }), 0, { front });
  return renderFirstTile({ ...model, pre: md.slice(0, idx.preEnd) }, address, options);
}

// `length` first: it is never more than the bytes, and it spares encoding a 25 MB string to learn it is too long
const tooHeavy = (html) => html.length > DRAW_TILE_MAX_BYTES || new TextEncoder().encode(html).length > DRAW_TILE_MAX_BYTES;
// A profile's name is the <h1> of that person's own page; here the page has its own, and each name is one level
// under it. The engine styles it by class, and text on a tile is escaped, so the only `<h1` is the renderer's.
const underH1 = (html) => html.replace(/<(\/?)h1(?=[\s>])/g, '<$1h2');

/** one person's tile, or null when there is none to show: no file, stopped, not in the pool, skipped by the table, too heavy, or it failed */
async function drawOne(env, handle, addressOf) {
  try {
    const { md, stopped, pooled, gen } = await liveCard(env.CARDS, handle, { stop: true, pool: true });
    if (md == null || stopped != null || pooled !== POOL_IN) return null;
    const address = addressOf(handle, await boundHostOf(env.CARDS, handle, gen));
    const tile = firstTileOf(md, address, handle);
    if (DRAW_RULE[tile.reason] !== 'draw' || !tile.html || tooHeavy(tile.html)) return null;
    return { html: underH1(tile.html), css: tile.css, address };
  } catch { return null; }   // one person's file must not take the others' page down
}

const esc = (s) => escHtml(s).replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// The page around the tiles. A tile looks as it does on its own page because the sheets are that page's, in its
// order: card.css, the theme, the deck's (it lays out pictures and words in every view, the wall included), the
// tiles'. They declare the platform's colours on the document; each tile's wrapper declares that person's over
// them. A tile stands alone, so the frame's outer margin goes, and its corners are the wrapper's, which paints
// the ground.
const DRAW_CSS = `.draw h1{font:600 1.1rem/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;text-align:center;color:var(--cp-page-ink);margin-bottom:var(--s-6)}
.draw .st-tile-solo{max-width:680px;margin:0 auto;border-radius:28px}
.draw .st-tile-solo .st-card{margin:0}
.draw-at{text-align:center;font-size:.85rem;margin:var(--s-3) 0 var(--s-8);overflow-wrap:anywhere}
.draw-at a{color:var(--cp-page-ink);text-decoration:none}.draw-at a:hover{text-decoration:underline}`;

function drawPageHtml(tiles, locale, qrSrc) {
  const lang = SANDBOX_LOCALES[locale].lang;
  const title = esc(deckStrings(lang).drawWhere);
  // a tile's own `lang` is on its wrapper; one that names none keeps its page's default, never the visitor's language
  const drawn = tiles.map((t) => `<div lang="en">${t.html}</div>
<p class="draw-at"><a href="${esc(t.address)}" rel="${REL_OWN}">${esc(t.address.replace(/^https:\/\//, ''))}</a></p>`).join('\n');
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · reef.cards</title>
<style>${CSS}</style><style>${themeCss(null, '')}</style><link rel="stylesheet" href="${DECK_CSS_PATH}"><style>${tiles[0].css}</style><style>${DRAW_CSS}</style></head>
<body><main class="st-wrap draw"><h1>${title}</h1>
${drawn}
</main><footer class="st-footer"><div><a href="/">reef.cards</a></div></footer>
<script src="${qrSrc}"></script>${drawn.includes('st-embed-video-btn') ? `<script>${videoScript()}</script>` : ''}</body></html>`;
}

/**
 * handleDraw(env, ctx, { locale, addressOf, qrSrc }) → the page, or null when there is nothing to show now
 * (the caller answers "try later"). `addressOf(handle, its own bound host or null)` → that Cards' public
 * address, and `qrSrc` the QR script's: both are card-worker.mjs's to know.
 */
export async function handleDraw(env, ctx, { locale, addressOf, qrSrc }) {
  const tiles = [];
  // one at a time: a file can be 25 MB, and most visits need no more than the hand
  for (const handle of shuffled(await drawPool(env, ctx))) {
    const tile = await drawOne(env, handle, addressOf);
    if (tile) tiles.push(tile);
    if (tiles.length === DRAW_HAND) break;
  }
  if (!tiles.length) return null;
  const page = drawPageHtml(tiles, locale, qrSrc);
  return new Response(page, { headers: {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',          // every visit is its own shuffle
    'X-Robots-Tag': 'noindex',            // other people's tiles: their own pages are the ones to find
    'X-Content-Type-Options': 'nosniff',
    ...(await pageCspHeaders(env, page)),
  } });
}
