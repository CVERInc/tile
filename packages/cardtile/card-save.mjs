// Saving a Card — the assembly, the version, and the orphan report. Pure, node-testable, no KV.
//
// This is the half of `save_cards` that is not HTTP. It lives HERE, in cardtile, because assembling a
// save needs the PARSER: the caller sends a thin card (no `## assets` lane — one real card is 1,159,422
// bytes of which 3,277 is the card) and the stored bytes have to be put back around it. Only
// card-core knows where that lane begins and ends, so this is where the join belongs. See
// docs/SPEC-card-mcp.md §7 and reef/docs/SPEC-ai-door-capability-parity.md §4.3.
//
// 🔴 ONE implementation of a Card's version, and it is this one. reef-MCP hands `base_version`
// through as an OPAQUE string — it never computes one — precisely so there cannot be two hash
// functions that have to agree. The algorithm is deliberately identical to reef's page-version.js
// (SHA-256, first 16 hex, `v1:` prefix) so a Card version and a Page version read alike in a
// transcript, but that is a shared CONVENTION, not a shared code path across two repos.
import { parseCard, serializeCard, rasterCopyId } from './card-core.js';
import { parseFile } from '../tugtile/board-core.js';
import { CELL_TYPES, CONTROL, ICON_NAMES } from './ai-ops.mjs';
import { socialLineOf, iconShips } from './link-marks.mjs';

// ICON_NAMES as the name → mark table `iconShips` reads. Not ICONS itself: that is the svg markup,
// and this module ships in the editor bundle. icon-names.test.mjs holds ICON_NAMES to ICONS' keys.
const ICON_TABLE = Object.freeze(Object.fromEntries(ICON_NAMES.map((name) => [name, true])));

/** Validate newly submitted marker fields without changing how saved text is read. */
export function cardWriteError(markdown) {
  for (const column of parseFile(markdown).columns) {
    for (const tile of column.tiles) {
      // The display text can end at a Unicode separator; validation needs the complete field.
      const text = tile.raw.replace(/^- \[.\] ?/, '');
      const head = /^%%\s*card(?:tile)?:/.exec(text);
      if (!head) continue;
      const end = text.indexOf('%%', head[0].length);
      if (end !== -1 && /[\r\n\u2028\u2029]/.test(text.slice(head[0].length, end))) {
        return 'Cards marker fields must not contain a line break.';
      }
    }
  }
  return null;
}

/** Bytes → lowercase hex. */
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

/**
 * The version token for a card's exact bytes. Content-derived, so it stays meaningful across a store
 * swap and needs no extra KV read. 64 bits: a change detector, not a security boundary.
 * `markdown`: the text, or its UTF-8 bytes.
 */
export async function cardVersion(markdown) {
  const digest = await crypto.subtle.digest('SHA-256', markdown instanceof Uint8Array ? markdown : new TextEncoder().encode(String(markdown ?? '')));
  return `v1:${hex(digest).slice(0, 16)}`;
}

/**
 * Compare a caller-supplied base version against the stored bytes. Returns null when the write may
 * proceed, or a conflict in the SAME shape save_page's does — an agent that has learned to read one
 * conflict should not have to learn a second dialect for the other. `known`: the stored bytes' version,
 * where the caller holds it already.
 */
export async function checkBaseVersion(base, currentMarkdown, known) {
  if (base === undefined || base === null || base === '') return null;
  const current = known || await cardVersion(currentMarkdown);
  const want = String(base).trim();
  if (want === current) return null;
  return {
    conflict: true,
    expected: want,
    current,
    why: 'This card changed after you read it, so writing your version would erase whatever that change was.',
  };
}

/** the ONE reference form the renderer honours — card-render.mjs's ASSET_RE, same string. */
const ASSET_REF_RE = /asset:([A-Za-z0-9_.\-]+)/g;

/**
 * Which asset ids does this card text refer to?
 *
 * 🔴 A TEXT SCAN over the whole thin card, deliberately, rather than a list of the params that may
 * hold an asset (`avatar` `img` `iconimg` `poster` `images` `bg`, plus frontmatter `backdrop`). That
 * list is a second idea of what the renderer reads, and it goes stale the moment a cell type grows
 * an eighth image param — at which point a live picture starts being reported as an orphan. The same
 * skew `ai-ops.test.mjs` exists to catch, one layer down.
 *
 * The scan OVER-counts on purpose: the literal text `asset:foo` in someone's prose registers as a
 * reference. That error runs in the safe direction — a referenced asset is never called an orphan —
 * and since orphans are reported rather than collected, the cost of over-counting is a missing line
 * in a report, while the cost of under-counting would be a creator told to delete their own picture.
 *
 * Base64 has no colon in its alphabet, so a blob can never spell `asset:` and be mistaken for one.
 *
 * 🔴 A referenced picture's RASTER COPY (card-core's rasterCopyId, reef#1092) is referenced too. No
 * cell names it — it is found by name from the avatar — so a scan of the text alone would report
 * every copy as an orphan, and an agent tidying orphans would delete the card's share image. Added
 * for every referenced id, not only avatars: over-counting, in the direction this scan already errs.
 */
export function referencedAssets(cardText) {
  const out = new Set();
  for (const m of String(cardText || '').matchAll(ASSET_REF_RE)) { out.add(m[1]); out.add(rasterCopyId(m[1])); }
  return out;
}

/**
 * The params that name a picture, by cell type: every param ai-ops.mjs gives the asset control, and
 * the slideshow's two that are plain text there (`images`, a list; `bg`). Derived from the shared
 * definition rather than listed here, for the reason `referencedAssets` scans text: a second list of
 * what the renderer reads goes stale. This one errs toward MISSING a param a cell grows later — a
 * line absent from a report, where `referencedAssets` errs the other way because there the cost of
 * a miss is a creator told to delete their own picture.
 */
export const PICTURE_PARAMS = Object.fromEntries(Object.entries(CELL_TYPES).map(([type, def]) => [
  type,
  [...Object.keys(def.params || {}).filter((name) => def.params[name].control === CONTROL.ASSET),
    ...(type === 'slides' ? ['images', 'bg'] : [])],
]));

/**
 * What a writer should be told about the card it just handed over: `[{ code, say, … }]`, empty when
 * there is nothing to say. `model` is the parsed card; `assets` is the lane it will be stored with.
 *
 * 🔴 REPORTED, never enforced — the same stance as `orphans`. Each row is something a creator may
 * mean (a card with no face on it, a picture that lives on their own site), so none of them refuses
 * a save. What they have in common is that the card answers 200 and LOOKS wrong, and that nothing
 * else in the answer says so:
 *
 *   missing_assets   `ids`: `asset:<id>` references the store does not hold. Such a picture draws
 *                    nothing. The usual cause is a put_asset that has not been made yet, or an id
 *                    spelled two ways.
 *   linked_pictures  `where`: `{ cell, param, url }` for each picture param holding an http(s)
 *                    address. The picture is on someone else's server: it is not in the file the
 *                    creator can take with them, and it goes blank when that server stops serving it.
 *   no_avatar        the first `profile` cell has no `avatar`. The top of the card, the first card
 *                    of the stack and the share preview all draw the name alone.
 *   unknown_icon     `where`: `{ cell, icon }` for each `link` cell's `icon=` and each `social`
 *                    line's `icon=`, front lanes and back lanes alike, that names no drawn mark
 *                    (ICON_NAMES, read through link-marks `iconShips`). The renderer falls back
 *                    to the site's own icon (link-marks `overrideMark`), so the card shows a mark,
 *                    just not the one asked for, and nothing else said so.
 *
 * `say` is English and for the agent door, like OPS's contract text in ai-ops.mjs: no form shows it.
 */
export function cardAdvice(model, assets = {}) {
  const found = adviceFound();
  gatherAdvice(found, serializeCard({ ...model, assets: {} }), (model && model.cells) || [],
    ((model && model.drawers) || []).flatMap((d) => d.cells || []));
  return sayAdvice(found, assets);
}

/** what cardAdvice reads off a card, before it is said: gathered whole, or a piece at a time (serve/save-tier.mjs) */
export const adviceFound = () => ({ refs: new Set(), linked: [], profile: null, unknown: [] });

// a copy of its own: a slice of a piece, kept in what was found, would keep that whole piece in memory
const own = (s) => JSON.parse(JSON.stringify(s));
/** gather from one piece: its serialized text without assets, its front cells, its back cells. Fronts first, in order. */
export function gatherAdvice(found, thin, cells, backCells) {
  // the raw references only: `referencedAssets` also adds each id's raster copy, which no cell names
  for (const m of thin.matchAll(ASSET_REF_RE)) if (!found.refs.has(m[1])) found.refs.add(own(m[1]));
  for (const cell of cells) {
    for (const param of PICTURE_PARAMS[cell.type] || []) {
      for (const value of String((cell.params || {})[param] ?? '').split(',')) {
        const url = value.trim();
        if (/^https?:\/\//i.test(url)) found.linked.push({ cell: cell.type, param, url: own(url) });
      }
    }
  }
  found.profile ??= cells.find((cell) => cell.type === 'profile') || null;

  // The same two readings the renderer makes: a link cell's `icon` param, and each social line as
  // `socialLineOf` parses it (so a word the renderer would not read as `icon=` is not reported).
  // The same lookup too: `iconShips`, the function the renderer asks, untrimmed, own keys only. And
  // the same lanes: `renderDrawers` draws each back lane's cells through `renderGrid`, so a back
  // lane's `icon=` falls back exactly like a front one's.
  const known = iconShips(ICON_TABLE);
  for (const cell of [...cells, ...backCells]) {
    if (cell.type === 'link') {
      const icon = (cell.params || {}).icon;
      if (icon && !known(icon)) found.unknown.push({ cell: 'link', icon: own(String(icon)) });
    } else if (cell.type === 'social') {
      for (const line of String(cell.body ?? '').split('\n')) {
        const { icon } = socialLineOf(line);
        if (icon && !known(icon)) found.unknown.push({ cell: 'social', icon: own(icon) });
      }
    }
  }
}

/** the advice for what was gathered */
export function sayAdvice({ refs, linked: where, profile, unknown }, assets = {}) {
  const advice = [];

  const missing = [...refs].filter((id) => !Object.prototype.hasOwnProperty.call(assets, id)).sort();
  if (missing.length) {
    advice.push({
      code: 'missing_assets',
      ids: missing,
      say: `${missing.map((id) => `asset:${id}`).join(', ')} ${missing.length === 1 ? 'is' : 'are'} referenced but not stored, so ${missing.length === 1 ? 'it draws' : 'they draw'} nothing. Store ${missing.length === 1 ? 'it' : 'each one'} with put_asset under that id, or correct the id.`,
    });
  }

  if (where.length) {
    advice.push({
      code: 'linked_pictures',
      where,
      say: `${where.length} picture${where.length === 1 ? ' is' : 's are'} linked from another site and not stored in the card. A linked picture is not in the file the creator takes with them, and it goes blank when that site stops serving it. Store each with put_asset and refer to it as asset:<id>.`,
    });
  }

  if (profile && !String((profile.params || {}).avatar ?? '').trim()) {
    advice.push({
      code: 'no_avatar',
      say: 'The profile has no avatar, so the top of the card, the first card of the stack and the share preview show the name alone. Store a photo or a logo with put_asset and add avatar=asset:<id> to the profile cell.',
    });
  }

  if (unknown.length) {
    // a padded name is quoted, so the spaces that make it unknown are visible in the sentence
    const names = [...new Set(unknown.map((u) => `icon=${/^\S+$/.test(u.icon) ? u.icon : JSON.stringify(u.icon)}`))].join(', ');
    advice.push({
      code: 'unknown_icon',
      where: unknown,
      say: `${names} ${unknown.length === 1 ? 'names' : 'name'} no built-in mark, so the site's own icon is drawn instead. The built-in marks are: ${ICON_NAMES.join(', ')}. Use one of those, or remove icon= to keep the site's own icon.`,
    });
  }
  return advice;
}

/** cells grouped by type, for the structural diff. */
const byType = (cells, t = {}) => {
  for (const c of cells || []) t[c.type || 'unknown'] = (t[c.type || 'unknown'] || 0) + 1;
  return t;
};

const laneLabels = (model) => (model.blocks || []).map((b) => b.label || '(face)');
const multisetMinus = (a, b) => {
  const pool = [...b];
  return a.filter((x) => {
    const i = pool.indexOf(x);
    if (i < 0) return true;
    pool.splice(i, 1);
    return false;
  });
};

/**
 * What this write actually changed, in the shape the writer can act on. Same job as save_page's
 * `pageStructureDiff` — a Card has cells and lanes where a Page has sections, so the nouns differ
 * and the question does not: an agent that asked to change one link and is shown three has the
 * evidence that it drifted, in the same result that told it the save succeeded.
 */
export function cardStructureDiff(prev, next) {
  return diffShapes(shapeOf(prev), shapeOf(next));
}

/** what the diff counts of a card: whole, or its cells added a piece at a time (serve/save-tier.mjs) */
export const shapeOf = (model) => ({
  cells: (model.cells || []).length, types: byType(model.cells), lanes: laneLabels(model), drawers: (model.drawers || []).length,
});
export const addCells = (shape, cells) => { shape.cells += cells.length; byType(cells, shape.types); };

export function diffShapes(prev, next) {
  const { lanes: before, types: tb } = prev;
  const { lanes: after, types: ta } = next;
  return {
    cells: { before: prev.cells, after: next.cells },
    types: Object.fromEntries(
      [...new Set([...Object.keys(tb), ...Object.keys(ta)])]
        .filter((k) => (tb[k] || 0) !== (ta[k] || 0))
        .map((k) => [k, { before: tb[k] || 0, after: ta[k] || 0 }]),
    ),
    lanes: { added: multisetMinus(after, before), removed: multisetMinus(before, after) },
    drawers: { before: prev.drawers, after: next.drawers },
  };
}

/**
 * Assemble the bytes a save would write.
 *
 * @param {string} incomingMd  the THIN card the caller sent (no `## assets` lane)
 * @param {string|null} storedMd  what is in the store now, or null for a new card
 * @returns {{ md, orphans, diff, carried }}
 *
 * 🔴 Assets come from the STORE, not from the caller. The whole point of the thin exit is that an
 * agent never carries 1.1MB of base64 through its context to change one word; the corollary is that
 * a save which took the caller's word for the assets lane would blank every picture on the card the
 * first time an agent did the obvious thing. So: parse the incoming card, throw away whatever assets
 * lane it happens to carry, and re-attach the stored one.
 *
 * A caller that genuinely has new bytes uses `put_asset`. There is no path where the save endpoint is
 * also the upload endpoint — one door, so nobody has to remember which shape of save keeps pictures.
 */
export function assembleSave(incomingMd, storedMd) {
  const incoming = parseCard(String(incomingMd ?? ''));
  const stored = storedMd ? parseCard(storedMd) : null;
  const assets = stored ? stored.assets : {};

  // 🔴 Serialize the THIN form first and scan THAT. Scanning `incomingMd` would work today and would
  // stop working the moment a caller posts a fat card: the base64 would be in the haystack, which is
  // harmless, but the real reason is that this is the text a reader sees. Measure the artifact.
  const thin = serializeCard({ ...incoming, assets: {} });
  const referenced = referencedAssets(thin);
  const orphans = Object.keys(assets).filter((id) => !referenced.has(id)).sort();

  return {
    md: serializeCard({ ...incoming, assets }),
    orphans,
    advice: cardAdvice(incoming, assets),
    carried: Object.keys(assets).length,
    diff: cardStructureDiff(stored || { cells: [], blocks: [], drawers: [] }, incoming),
  };
}

/**
 * The bytes a save would write, WITHOUT the assets lane — i.e. what `get_cards` hands back and what
 * `save_cards` expects to receive. One function so the two exits cannot drift apart; the Worker's
 * `Accept: text/markdown` path is the same operation over the wire.
 */
export function thinCard(md) {
  return serializeCard({ ...parseCard(String(md ?? '')), assets: {} });
}

/**
 * The asset manifest `get_cards` returns instead of the bytes: id → mime + size.
 * `alsoReferenced` (tile#304 r2): ids the Card's OTHER current files refer to — its language files —
 * so `referenced` means "in use by the Card", which is what decides whether delete_asset may take it.
 */
export function assetManifest(md, alsoReferenced = null) {
  const { assets } = parseCard(String(md ?? ''));
  const referenced = referencedAssets(thinCard(md));
  return Object.keys(assets).sort().map((id) => ({
    id,
    mime: assets[id].mime,
    // the DECODED size, because that is the number a creator recognises as "how big is this picture".
    bytes: Math.floor((assets[id].b64 || '').replace(/=+$/, '').length * 3 / 4),
    referenced: referenced.has(id) || (!!alsoReferenced && alsoReferenced.has(id)),
  }));
}
