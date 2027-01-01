// The Card write API — the endpoint reef-MCP calls. docs/SPEC-card-mcp.md §7.
//
// ── Why the write lives HERE and not in reef ─────────────────────────────────────────────────────
//
// The product owner ruled 乙案 on 2026-07-30: reef-MCP calls this Worker rather than vendoring cardtile. The
// reason is the assembly, not the storage — a save arrives as a THIN card and the stored assets have
// to be put back around it, and only card-core knows where that lane begins. Vendoring the parser
// into reef would mean two copies of the format, and the format is the product.
//
// So this Worker owns: the KV row, the version, and the assembly. reef-MCP owns: who is asking.
//
// ── 🔴 THIS IS NOT AN AUTHORISATION LAYER ────────────────────────────────────────────────────────
//
// The bearer below says exactly one thing: "reef-MCP is calling". It does NOT say which account, and
// nothing here decides whether that account may touch this handle — that decision is made once, in
// reef's registry (`cardsForAccount`, 0004_cards.sql), where every other authorisation decision in
// that codebase is made. SPEC-ai-door-capability-parity §4.3 forbids 長出第三套授權棧 by name, and a
// tenant check hiding in an edge Worker would be exactly that: a second place that can disagree with
// the first, in a different repo, on a different deploy cadence.
//
// The consequence is stated plainly rather than left implicit: ANYONE holding this token can write
// ANY card. It is an infrastructure credential, not a user credential, and it is scoped by being
// held only by the hosted Worker.
import { parseCard, serializeCard, mergeAssets, CARD_MAX_BYTES, utf8Length, embedsOverCeiling } from '../card-core.js';
import { cardDestinations, cardLinkReport } from './card-destinations.mjs';
import { destControlCharacter } from '../../sitetile/site-core.js';
import { checkUrls, tooManyLinks, MAX_URLS } from './url-risk.mjs';
import { ON_DEMAND_TILES, scanCard } from './size-tier.mjs';
import { assembleSave, thinCard, assetManifest, cardVersion, checkBaseVersion, referencedAssets, cardWriteError } from '../card-save.mjs';
import { SAVE_UNITS, pastTier, readSave, literalOf, sendable, joinText, storedPart, assembleArriving, linkKey } from './save-tier.mjs';
import { previousImages, imageLane, languageImages, IMAGE_CLEANUP_BYTES } from './image-use.mjs';
import { handleVanity } from './card-vanity.mjs';
import { setting } from './setting-names.mjs';
// the cutover's one reader, for the address a preview is handed out at (called per request: the two
// modules import each other, as card-destinations.mjs already makes them)
import { cardsHostStage, CARDS_HOST } from './card-worker.mjs';
import { composeLanguage, normaliseTag, MAX_LOCALES, mainLangOf, languagesOf, localesRefusal, languageFileRefusal, storedLanguageFile } from '../languages.mjs';

const API_PREFIX = '/_api/';

/** the same grammar the store keys on: a handle IS the KV key and the URL path segment. */
export const VALID_HANDLE = /^[a-z0-9][a-z0-9-]{0,62}$/;
/** asset ids are content-addressed (`sha256-…`) but authors may name their own; keep it URL-safe. */
const VALID_ASSET_ID = /^[A-Za-z0-9_.\-]{1,128}$/;
// Embedded pictures include SVG; the standalone asset and icon routes have a narrower set.
const ASSET_MIMES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/svg+xml']);
const validAssetMime = (mime) => typeof mime === 'string' && ASSET_MIMES.has(mime.toLowerCase());

/** KV's per-value ceiling. Hitting it should read as a sentence, not as a store exception. */
// the card's byte ceiling, declared where the renderer can read it too (an embed is refused against it)
const KV_MAX_BYTES = CARD_MAX_BYTES;

/** A preview is a look at an unsaved draft, not a publication. One hour is longer than any edit. */
export const PREVIEW_TTL = 3600;

/**
 * A deleted card's tombstone (reef#2618). Holds `{ deleted_at }` and nothing else — no content, no
 * account. The public address never reads it: since tile-lab#51 r2 (停權／刪除／不存在 look the same)
 * a deleted Card answers exactly as a never-existed handle, the shaped no-card 404 (card-worker
 * notFound). It stays the store's own record that a lifetime ended here (deleteCard writes it once,
 * never twice). The next save clears it. `:` is not in VALID_HANDLE, so it can never be a handle.
 */
export const goneKey = (handle) => `gone:${handle}`;

/**
 * A handle's lifetime (reef#2618 r3). `gen:<handle>` holds the current generation; absent means the
 * first lifetime, generation `0`. Since r8 it is the cache of CardLifetime's storage, which is the
 * authority, and CardLifetime writes it at the end of each DELETE. The lifetime is part of every key a write
 * lands on:
 *
 *   card:<handle>:<gen>   the card body          stop:<handle>:<gen>   its serving stop
 *   card:<handle>:<gen>:<tag>:<rev>   a language file (tile#304), live only while the body's
 *                                     metadata names it (see languageKey)
 *
 * and a parked preview carries `{ handle, gen }` in its metadata. Every write reads the generation
 * ONCE, at admission, and writes that generation's keys and no other.
 *
 * 🔴 Why partitioning and not checking: KV has no compare-and-swap, so a write admitted before a delete
 * can land after it, and no read before or after the put can stop that (r2 tried; codex r2 found four
 * orders that got through). Here it does not need stopping. A write from a dead lifetime lands on a
 * dead key that nothing serves: it cannot bring the deleted card back, cannot overwrite the next
 * owner's body (that lives under another key), and cannot stop the next owner's card. The next
 * DELETE sweeps it.
 *
 * Migration: a card written before generations has its body at the bare `<handle>` and its stop at
 * `stop:<handle>`. Those are read as generation 0's when `card:<handle>:0` / `stop:<handle>:0` are
 * absent, and ONLY while the generation is 0 — a handle that was ever deleted never reads them again.
 * The first save writes the new shape. The fallback stays until every bare row has been rewritten
 * (a one-off copy to `card:<handle>:0`, then `list()` showing no bare handle); see LEGACY below.
 */
export const genKey = (handle) => `gen:${handle}`;
export const cardKey = (handle, gen) => `card:${handle}:${gen}`;
/**
 * tile#304 — a language file of the Card: the main file's key plus the language tag (languages.mjs
 * normaliseTag spells it) and the file's rev. It lives and dies with the main file's generation: a
 * write admitted in an ended lifetime lands under a dead generation's key that nothing reads, and the
 * key is inside the `card:<handle>:` prefix DELETE already lists. A tag never contains `:` and a
 * generation is `0` or 24 hex digits, so this key is never a main file's.
 *
 * 🔴 r2 (review r1 #2): WHICH language files a visitor may be served is not a KV fact about these keys.
 * It is the main file's own KV record: its metadata `{ languages: { <tag>: <rev> } }` (languageRevsOf),
 * written by CardLifetime in the same put as the main body. A rev is 48 random bits (newRev), never one
 * the record names or owes, so a rev key is written once — even after a write by an older Worker that
 * dropped the language map (r3: it is its own object key now, which that Worker does not touch; a
 * map lost any other way is the same case), when a counter would start again over keys still in KV. Every
 * reader reads exactly the key the record it read names, and a key
 * the record does not name (a removed file whose KV deletion has not settled, a superseded rev, a
 * round-1 key without a rev) is unreachable by construction. Its deletion can settle whenever.
 * Round-1 keys (`card:<handle>:<gen>:<tag>`) are not read: none was ever written outside a branch.
 */
export const languageKey = (handle, gen, tag, rev) => `card:${handle}:${gen}:${tag}:${rev}`;
/** a rev as the object issues it (newRev): 12 hex digits */
const VALID_REV = /^[0-9a-f]{12}$/;
const newRev = () => [...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, '0')).join('');
/**
 * the live language files a main record's KV metadata names → { tag: rev }, every entry checked (a tag
 * in its normalised spelling, a rev the object could have issued); anything else names nothing.
 * Metadata absent — every Card without a language file, and every main key written before r2 — is {}.
 */
export function languageRevsOf(metadata) {
  const out = {};
  const named = metadata && typeof metadata === 'object' ? metadata.languages : null;
  if (!named || typeof named !== 'object') return out;
  for (const [tag, rev] of Object.entries(named)) {
    if (normaliseTag(tag) === tag && typeof rev === 'string' && VALID_REV.test(rev)) out[tag] = rev;
  }
  return out;
}
export const stopKey = (handle, gen) => `stop:${handle}:${gen}`;
/**
 * A handle's exchange state (tile#336): `in` or `out`, written by the PLATFORM through
 * `PUT /_api/cards/<handle>/pool` and by nothing else. It is the platform's one draw rule, already
 * decided (in = the handle can be dealt in the draw); this store and the Worker never interpret it
 * further. `in` puts the closing reef.cards tile and the footer's `reef.cards` segment on the page,
 * `out` keeps both off, and an absent key is the page as it was before this key existed.
 * Generation-scoped like the stop, so a handle deleted and created again starts absent. It has no
 * pre-generation (legacy) form: it was born after generations.
 */
export const poolKey = (handle, gen) => `pool:${handle}:${gen}`;
export const POOL_IN = 'in';
export const POOL_OUT = 'out';
export const GEN0 = '0';
/** LEGACY (pre-generation) keys, read for generation 0 only. Remove with the fallback. */
const legacyCardKey = (handle) => handle;
const legacyStopKey = (handle) => `stop:${handle}`;
const newGen = () => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('');
/** every generation there is: GEN0 or a `newGen` (r16: DELETE refuses any other If-Generation) */
const VALID_GEN = /^(?:0|[0-9a-f]{24})$/;
/** the handle's current generation. Read once per request, at admission. */
export const generationOf = async (store, handle) => (await store.get(genKey(handle))) || GEN0;
/** does a preview's metadata belong to the handle's current lifetime? (absent gen ⇒ 0, as everywhere) */
export const isCurrentGen = (metadata, gen) => String((metadata && metadata.gen) || GEN0) === String(gen || GEN0);

/**
 * A domain binding belongs to a lifetime, and lives under that lifetime's keys (reef#2618 r5):
 *
 *   vanitybind:<handle>:<gen>:<host>   the binding itself: in this lifetime, <host> serves <handle>
 *   vanityof:<handle>:<gen>            → host: in this lifetime the card's one address is <host> (301)
 *   vanity:<host>                      → handle: a POINTER, the only thing a request for <host> can look up
 *
 * The renderer follows the pointer to a handle, reads that handle's `gen:`, and serves the host only
 * if `vanitybind:<handle>:<gen>:<host>` exists. The pointer names a handle and nothing else; whether
 * the binding is live is decided by a key of the current lifetime.
 *
 * 🔴 Why keys and not a stamp (codex r4 findings 1, 2): r4 kept the two shared keys and stamped them
 * with `{ gen }`. A bind admitted in an ended lifetime then landed its stale stamp on top of the next
 * lifetime's binding, and the domain went dark; DELETE's cleanup read the shared keys after its
 * rotation and deleted the binding the next lifetime had just made. KV has no compare-and-swap, so no
 * read around a put to a shared key can stop either. Here the stale bind writes its own dead
 * generation's keys, and the pointer it writes names the same handle the live binding's pointer does.
 * DELETE never writes the pointer itself: it asks the host's object to end its lifetimes (see deleteCard),
 * and the object clears the pointer only if its owner is exactly one of them.
 *
 * The pointer is written LAST, by HostBindings (one Durable Object per host, its only writer), and
 * only if the object has not been told that the admitted lifetime ended. That matters only when the
 * domain has moved to ANOTHER handle meanwhile (a's bind, admitted before a was deleted, must not
 * point the domain back at a after it was bound to b).
 *
 * 🔴 The object is TOLD when a lifetime ends; it never asks KV whether one is current (codex r5, r6).
 * r5 re-read `gen:` beside the put in the caller; r6 moved that re-read into the object's queue. Both
 * still asked KV, and KV answers from a per-location cache: an object whose view of `gen:a` was warmed
 * before a's DELETE let a's held bind through after b's, and the domain went 404 for good (while
 * card.feelreef.com/b kept 301ing into it). DELETE sends `end(a, gen)` to every host a is bound to; the
 * object's own storage holds the owner `{ handle, gen }` and the lifetimes it was told ended. A bind of
 * an ended lifetime that reaches it after the end is refused; one that reached it before is cleared.
 *
 * 🔴 And WHICH hosts a is bound to is not a KV fact either (codex r7, r8). r7 found them by listing
 * `vanitybind:a:` / `vanityof:a:`; a listing that had not caught up ended none, and a's later bind took
 * the domain from b. Now the handle's lifetime lives in CardLifetime (one object per handle): a bind
 * REGISTERS its host there — checked against the lifetime it means, in one turn — before it writes any
 * key or pointer, and DELETE rotates the generation there first and only then reads back the hosts
 * registered under the ended one. So:
 *   a bind registers its host before it checks anything, and the check is the registration itself;
 *   DELETE reads the host list after it rotates, in the same object, so it cannot miss an earlier one;
 *   any bind whose check passed is on that list and gets an end before DELETE touches KV;
 *   any bind that checks after the rotation is refused, and one that outlives its ticket is refused.
 * The admission ticket stays: a bind admitted before b's never replaces b's (`superseded`), and since
 * r8 a ticket lives TICKET_TTL_MS, which is what lets HostBindings forget an end (see there).

 * Migration: bindings made before generations are `vanity:<host>` → handle and bare `vanityof:<handle>`
 * → host. They are generation 0's: in generation 0 the pointer alone is a binding and the bare inverse
 * is read as `vanityof:<handle>:0` (the same fallback as a legacy body) — but only while that key is
 * ABSENT (r10 rule 2): CardLifetime writes it, empty for "none", the first time it touches the inverse,
 * and from then on it is the whole answer. A handle in generation 0 has never been deleted, so no ended
 * lifetime can have made its pointer. After its first DELETE neither is honoured again. Both legacy keys
 * are adopted by the objects that own their successors (r10 rule 3: HostBindings at its first accepted
 * /point, CardLifetime the first time it needs the inverse), and losing the host clears the bare
 * inverse (rule 1).
 *
 * bindVanity(env, …) is the one way to make a binding: it needs `env.CARDS`, `env.HOST_BINDINGS` and
 * `env.CARD_LIFETIMES`. `gen` is the lifetime the caller means (a save's admitted generation); absent,
 * it is read from the `gen:` cache, which can only make a bind be refused, never let one through. A
 * `redirect: false` binding writes no `vanityof:` (the canonical address keeps serving). Returns
 * `stale_generation` when that lifetime is not (or no longer) the current one, `superseded` when a bind
 * that started later already took the host, or `expired` when it outlived its ticket; in all three
 * neither the pointer nor the inverse was written. Accepted: `{ accepted: true }`, plus `cache:
 * 'pending'` when the KV pointer put failed (the object retries it; the bind stands), and for a
 * redirecting bind `redirect: 'published' | 'not_published'` (not: a newer bind holds the address, or
 * the host was taken meanwhile) and `redirect_cache: 'pending'` likewise. `take: false` (the vanity
 * route) refuses a host another handle owns (`taken`, `held_by`), in the host's turn. A `redirect: false`
 * bind turns off a redirect to this same host (CardLifetime /lost with its ticket), unless a newer
 * acceptance answered its /point (`redirect: 'not_withdrawn'`).
 *
 * 🔴 r9 (codex r8): nothing public is written between /register and HostBindings' acceptance. The
 * binding key is not public (it is honoured only behind a pointer naming the handle); the inverse is,
 * since canonical /<handle> 301s to it, so CardLifetime publishes it only after the accept (/confirm).
 */
export const vanityKey = (host) => `vanity:${host}`;
const vanityBindPrefix = (handle) => `vanitybind:${handle}:`;
export const vanityBindKey = (handle, gen, host) => `${vanityBindPrefix(handle)}${gen}:${host}`;
export const vanityOfKey = (handle, gen) => `vanityof:${handle}:${gen}`;
/** LEGACY inverse binding, read for generation 0 only. */
export const legacyVanityOfKey = (handle) => `vanityof:${handle}`;
export async function bindVanity(env, handle, host, { redirect = true, gen: meant, take = true } = {}) {
  const store = env.CARDS, writer = hostWriter(env, host), life = lifetimeOf(env, handle);
  // the ticket BEFORE anything else: every bind that starts after this one is admitted later
  const admitted = await writer.fetch('https://host-bindings/admit', { method: 'POST', body: JSON.stringify({ handle, host }) });
  if (!admitted.ok) throw new Error(`HostBindings answered ${admitted.status} for ${host}`);
  const { ticket } = await admitted.json();
  // 🔴 register BEFORE any key or pointer is written (r8): the lifetime this bind means is checked and
  // the host recorded in one turn of the handle's object, so a DELETE either sees this host or ends the
  // lifetime first and this is refused. `gen:` from KV is only which lifetime the caller means.
  const expected = meant != null ? String(meant) : await generationOf(store, handle);
  const registered = await life.fetch('https://card-lifetime/register', { method: 'POST', body: JSON.stringify({ handle, host, gen: expected }) });
  if (!registered.ok) throw new Error(`CardLifetime answered ${registered.status} for ${handle}`);
  const reg = await registered.json();
  if (reg.stale_generation) return { handle, host, gen: expected, ...reg };
  const { gen, order } = reg;
  // the binding key is not public: the renderer reaches it only through a pointer naming this handle
  await store.put(vanityBindKey(handle, gen, host), handle);
  const pointed = await writer.fetch('https://host-bindings/point', {
    method: 'POST', body: JSON.stringify({ handle, gen, host, ticket, ...(take ? {} : { take: false }) }),
  });
  if (!pointed.ok) throw new Error(`HostBindings answered ${pointed.status} for ${host}`);
  // `owning`: the ticket of the acceptance that owns the host for this handle — this bind's own, or a
  // newer one of the same handle when this bind was a no-op (r12). It is what /confirm records.
  const { ticket: owning, ...point } = await pointed.json();
  // 🔴 r9 rule A: the inverse (what canonical /<handle> 301s to) is published only AFTER the host's
  // object accepted, and by the handle's object, which keeps only the newest accepted bind's host. A
  // refused bind (expired, superseded) wrote nothing public, so the previous redirect stands.
  if (point.conflict) return { handle, host, gen, ...point };
  if (!redirect) {
    // `redirect: false` on a host the card already redirects to turns the redirect off (the vanity
    // route's PUT is declarative). Through the same rule as a loss: CardLifetime clears an inverse
    // naming this host only if an OLDER acceptance wrote it, and refuses to publish one older than
    // this ticket later. Only when this bind's own ticket landed: a no-op answered with a newer
    // acceptance's ticket (r12) means a later bind decided, and its redirect is not this one's to undo.
    if (owning !== ticket) return { handle, host, gen, ...point, redirect: 'not_withdrawn' };
    await askLifetimeOrThrow(life, 'lost', { handle, host, gen, ticket });
    return { handle, host, gen, ...point };
  }
  const confirmed = await life.fetch('https://card-lifetime/confirm', {
    method: 'POST', body: JSON.stringify({ handle, host, gen, order, ticket: owning }),
  });
  if (!confirmed.ok) throw new Error(`CardLifetime answered ${confirmed.status} confirming ${host} for ${handle}: the binding stands, its redirect is not published; bind again`);
  const inverse = await confirmed.json();
  return { handle, host, gen, ...point, redirect: inverse.published ? 'published' : 'not_published',
    ...(inverse.cache === 'pending' ? { redirect_cache: 'pending' } : {}) };
}

/** one call to an object on a write path; anything but an answer throws (the route answers 503) */
async function askLifetimeOrThrow(life, op, body) {
  const res = await life.fetch(`https://card-lifetime/${op}`, { method: 'POST', body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`CardLifetime answered ${res.status} to ${op} of "${body.handle}"`);
  return res.json();
}

/**
 * releaseVanity(env, handle, host, { gen }): the one way to UNBIND a host from a handle (the vanity
 * route's DELETE, and a PUT that moves the card to another host). The mirror of bindVanity, through the
 * same two objects and in the order that keeps rule A's promise in reverse — the redirect goes before
 * the host stops serving, so canonical /<handle> never 301s to a domain that no longer serves it:
 *
 *   1. `/admit` at HostBindings(host): a ticket. Every bind admitted later is newer than this release.
 *   2. `/lost` at CardLifetime(handle) with that ticket: the inverse is cleared if it names this host
 *      and an older acceptance wrote it, and no older acceptance of the host publishes it again. (The
 *      same path as a loss — `lost` means "not published if older than this ticket".) `gen` is the
 *      lifetime the caller read; another one makes this a no-op, as for a loss.
 *   3. `/unbind` at HostBindings(host): the owner is cleared (and the KV pointer deleted) only if it is
 *      this handle, the ticket is live, and no bind landed after the ticket; binds of this handle
 *      admitted before the ticket are refused from now on (`released`).
 *
 * Nothing else is written. The `vanitybind:` key stays: honoured only behind a pointer naming this
 * handle, which only a later bind of it rewrites (and that bind writes the key itself), and a DELETE of
 * the card sweeps it, since the registration in CardLifetime is kept too. Deleting it from here would
 * be a caller-side write racing a newer bind's put of the same key. Returns `{ released }` (whether the
 * host was this handle's until now), or a conflict (`superseded`: a newer bind of this handle landed after step 1; `expired`).
 * A crash after step 2 leaves the host serving with no redirect; the same call again finishes.
 */
export async function releaseVanity(env, handle, host, { gen } = {}) {
  const writer = hostWriter(env, host), life = lifetimeOf(env, handle);
  const admitted = await writer.fetch('https://host-bindings/admit', { method: 'POST', body: JSON.stringify({ handle, host }) });
  if (!admitted.ok) throw new Error(`HostBindings answered ${admitted.status} for ${host}`);
  const { ticket } = await admitted.json();
  const current = gen != null ? String(gen) : (await askLifetimeOrThrow(life, 'current', { handle })).gen;
  await askLifetimeOrThrow(life, 'lost', { handle, host, gen: current, ticket });
  const unbound = await writer.fetch('https://host-bindings/unbind', { method: 'POST', body: JSON.stringify({ handle, host, ticket }) });
  if (!unbound.ok) throw new Error(`HostBindings answered ${unbound.status} releasing ${host}`);
  return { handle, host, ...(await unbound.json()) };
}

/**
 * The vanity route's two reads of the objects (card-vanity.mjs). Unlike hostOwner they throw on any
 * failure: the route answers 503 rather than mistake an unanswered object for "unbound".
 *   hostOwnerOf(env, host)      → { handle | null, gen | null, adopted }   (HostBindings /owner)
 *   lifetimeBinding(env, handle) → { gen, hosts, inverse | null, adopted } (CardLifetime /binding, read only)
 */
export async function hostOwnerOf(env, host) {
  const res = await hostWriter(env, host).fetch('https://host-bindings/owner', { method: 'POST', body: JSON.stringify({ host }) });
  if (!res.ok) throw new Error(`HostBindings answered ${res.status} for ${host}`);
  return res.json();
}
export const lifetimeBinding = (env, handle) => askLifetimeOrThrow(lifetimeOf(env, handle), 'binding', { handle });

/**
 * hostOwner(env, host): the handle the host's object names as owner, or null. For a reader whose KV
 * read of `vanity:<host>` MISSED (r9): KV is HostBindings' write-through cache, so a miss can be a put
 * that failed after the bind was accepted. One call to one object, and the call itself makes the object
 * reconcile KV. A KV HIT is not re-checked: the cache is behind for at most one retry interval, and a
 * pointer of an ended lifetime is inert anyway (the renderer checks the binding key of the current gen).
 * Any failure reads as unbound, which is what a miss meant before r9.
 */
export async function hostOwner(env, host) {
  const ns = env && env.HOST_BINDINGS;
  if (!ns) return null;
  try {
    const res = await ns.get(ns.idFromName(host)).fetch('https://host-bindings/owner', { method: 'POST', body: JSON.stringify({ host }) });
    if (!res.ok) return null;
    const { handle } = await res.json();
    return typeof handle === 'string' && VALID_HANDLE.test(handle) ? handle : null;
  } catch { return null; }
}

/**
 * The host's one writer. 🔴 Named by the SAME string the pointer key is built from (vanityKey(host)),
 * so one key can never have two objects. No fallback when the binding is missing: writing the pointer
 * from here instead is exactly the r5 race, so a worker deployed without the object refuses to bind.
 */
function hostWriter(env, host) {
  const ns = env.HOST_BINDINGS;
  if (!ns) throw new Error('HOST_BINDINGS is not bound: a domain pointer has one writer per host (wrangler.example.toml)');
  return ns.get(ns.idFromName(host));
}

/** the handle's one lifetime authority (CardLifetime). No fallback, for the same reason as hostWriter. */
function lifetimeOf(env, handle) {
  const ns = setting(env, 'CARDS_LIFETIMES');
  if (!ns) throw new Error('CARD_LIFETIMES is not bound: a handle\'s lifetime has one authority (wrangler.example.toml)');
  return ns.get(ns.idFromName(handle));
}

/** ask the host's object to end these lifetimes of `handle` there. Throws unless it answered. */
class EndNotAcknowledged extends Error {}
/** DELETE's `If-Generation` named a lifetime that is not the current one (reef#2618 r4). */
class StaleLifetime extends Error {}
/** An If-Version fence disagreed with the card held at the point of deletion. */
class StaleVersion extends Error {
  constructor(current, languageConflict) {
    super();
    this.current = current;
    this.languageConflict = languageConflict;
  }
}
/** The fenced delete was refused before anything moved: what is held could not be confirmed. Retryable. */
class FenceUnconfirmed extends Error {}
/** The lifetime object rejected the language delete before entering its write queue. */
class LanguageDeleteRefused extends Error {}
/** The fenced delete was sent to the lifetime object and a later step failed: it may or may not have happened. */
class OutcomeUnknown extends Error {}
async function endOnHost(env, handle, gens, host) {
  let res;
  try {
    res = await hostWriter(env, host).fetch('https://host-bindings/end', {
      method: 'POST', body: JSON.stringify({ handle, gens, host }),
    });
  } catch (e) { throw new EndNotAcknowledged(`ending "${handle}" on ${host}: ${e && e.message}`); }
  if (!res.ok) throw new EndNotAcknowledged(`HostBindings answered ${res.status} ending "${handle}" on ${host}`);
}
/** DELETE's calls to the handle's CardLifetime. Throws EndNotAcknowledged unless it answered. */
async function askLifetime(env, handle, op, body) {
  let res;
  try {
    res = await lifetimeOf(env, handle).fetch(`https://card-lifetime/${op}`, { method: 'POST', body: JSON.stringify(body) });
  } catch (e) { throw new EndNotAcknowledged(`${op} of "${handle}": ${e && e.message}`); }
  // The pre-change object rejects unknown operations before dispatch. A status
  // alone cannot establish that the lifetime stayed intact.
  if (op === 'end-fenced-languages' && res.status === 400 && (await res.json())?.error === 'bad_request') {
    throw new LanguageDeleteRefused();
  }
  if (!res.ok) throw new EndNotAcknowledged(`CardLifetime answered ${res.status} to ${op} of "${handle}"`);
  return res.json();
}

/**
 * HostBindings — the Durable Object that owns `vanity:<host>` (one object per host, reef#2618 r6, r7).
 *
 * Its storage is the truth for the host; the KV pointer is the cache readers use, and this object is
 * its only writer (r9: a write-through cache it reconciles, see rule B below). Storage key `host`:
 *   { seq, landed, owner: { handle, gen } | null, ended: { '<handle>:<gen>': ms },
 *     host, cache: 'written' | 'pending', losers: [{ handle, gen, ticket }], adopted: bool (r10),
 *     released: { '<handle>': ticket } (the vanity route's releases, kept TICKET_TTL_MS) }
 *   POST /admit { handle, host }        → { ticket: seq = max(seq + 1, now) }, the bind's first step
 *   POST /point { handle, gen, host, ticket }
 *                                       refused (`expired`) if the ticket is TICKET_TTL_MS old;
 *                                       refused (`stale_generation`) if (handle, gen) is in `ended`;
 *                                       refused (`superseded`) if ticket < landed (a later-admitted bind
 *                                       already wrote; the same owner again is `accepted`, a no-op that
 *                                       answers ticket = landed, the owner's — r12);
 *                                       otherwise owner = { handle, gen }, landed = ticket, the previous
 *                                       owner joins `losers` — that storage write IS the acceptance —
 *                                       then KV pointer = handle → { accepted, ticket, cache?: 'pending' }
 *                                       Also refused (`superseded`) if a release of the handle took a
 *                                       later ticket (`released`), and with `take: false` (`taken`,
 *                                       `held_by`) if another handle owns the host
 *   POST /unbind { handle, host, ticket } the release (releaseVanity): released[handle] = ticket; the
 *                                       owner cleared and KV `vanity:<host>` deleted only if it is that
 *                                       handle and nothing landed after the ticket → { released }
 *   POST /end   { handle, gens, host }  every (handle, gen) goes into `ended`; if the owner is one of
 *                                       them, owner = null and KV `vanity:<host>` is deleted
 *   POST /owner { host }                → { handle | null, gen, adopted }: for a reader whose KV read
 *                                       missed (hostOwner), and the vanity route's reads
 * Every request (and the alarm) first puts a pending pointer from `owner` and tells each loser's
 * CardLifetime (`/lost`). It never reads KV. A Durable Object lets a second request in while the first awaits anything
 * outside it (every KV call is outside), so each request runs whole in this object's own queue.
 *
 * 🔴 A ticket lives TICKET_TTL_MS (r8): a /point whose ticket is older is refused (`expired`), whatever
 * else is true. That is what lets `ended` be pruned and still be correct: a bind that can still land
 * took its ticket less than TICKET_TTL_MS ago, it registered with CardLifetime after that, and an end
 * of its lifetime was recorded after the registration (DELETE reads the hosts after it rotates), so
 * that entry is younger than the ticket and is kept. Entries go only once older than ENDED_KEEP_MS
 * (= the TTL), with no count cap: a cap could drop an entry a live ticket still needs. Tickets are the
 * object's clock (`max(seq + 1, now)`), so a ticket is its own issue time and nothing more is stored.
 */
export const TICKET_TTL_MS = 60000; // a minute: one bind is a handful of requests
export const ENDED_KEEP_MS = TICKET_TTL_MS;
/** how soon an object retries a KV write-through that failed (its alarm; any request to it retries sooner) */
export const CACHE_RETRY_MS = 5000;
/** run `step` alone in the object: a Durable Object lets a request in while another awaits anything outside it */
function inTurn(object, step) {
  const turn = object.tail.then(step);
  object.tail = turn.catch(() => {}); // a failed write must not wedge the object
  return turn.then((r) => Response.json(r), () => Response.json({ error: 'store_failed' }, { status: 500 }));
}
/**
 * run a card write alone among the card writes of its lifetime (tile#209): `step` answers
 * `{ status, body }`. One queue per GENERATION the writes were admitted in, apart from `tail`:
 *   · not `tail`: a card write awaits KV, and a write held there must not hold up the lifetime's own
 *     requests (DELETE's /end) — the generation stamp (see commitCard) is what keeps a write admitted
 *     before an end off the next lifetime, as it always was;
 *   · per generation: writes admitted in different lifetimes write different keys (`card:<h>:<gen>`)
 *     and cannot overwrite each other, so a dead lifetime's slow write never holds up the next owner's.
 */
function enqueueWrite(object, gen, step) {
  const turn = (object.writes.get(gen) || Promise.resolve()).then(step);
  const tail = turn.catch(() => {});
  object.writes.set(gen, tail);
  tail.then(() => { if (object.writes.get(gen) === tail) object.writes.delete(gen); });
  return turn;
}
const storeFailure = { error: 'store_failed', why: 'The Cards store failed during this write. Read your Cards again before retrying.' };
function inWriteTurn(object, gen, step) {
  // a step answers `body` (JSON), or `raw` markdown (tile#304 r3: a language file's /full, assembled here)
  return enqueueWrite(object, gen, step).then(({ status, body, raw }) => (raw != null
    ? new Response(raw, { status, headers: { 'Content-Type': 'text/markdown; charset=utf-8' } })
    : Response.json(body, { status })),
    () => Response.json(storeFailure, { status: 500 }));
}
/** a failed write-through is retried by the object's alarm (the runtime calls `alarm()`), and sooner by
 *  any request the object gets. A storage without alarms (a test double) relies on the requests alone. */
async function retryLater(storage) {
  if (storage && typeof storage.setAlarm === 'function') await storage.setAlarm(Date.now() + CACHE_RETRY_MS);
}

/**
 * 🔴 r9 rule B, for both objects: the object's storage is the truth and its KV keys are a WRITE-THROUGH
 * cache of it (codex r8 #2). Each change is written to storage first with `cache: 'pending'` — that
 * write IS the change (for HostBindings, the acceptance of the bind) — and then put to KV; a KV failure
 * leaves `pending` in storage, schedules the alarm, and still answers success (`cache: 'pending'`).
 * Every request to the object, and its alarm, first re-puts a pending cache from storage — except
 * CardLifetime's reads (/current, and a refused /end), which write nothing at all (r15). The one
 * exception is /end-fenced at first contact: it has to look at the held card, so it adopts the KV body
 * (or records it as unknown) and arms the alarm, exactly as a save's first contact does, even when it
 * then refuses. A fenced end refused for want of confirmation (fenceRefusal) likewise puts an adopted
 * card back in its window and arms the alarm. KV itself is not written. So the object
 * knows whether KV differs from it without ever reading KV (r6: an object reading KV reads a cache).
 */
export class HostBindings {
  constructor(state, env) { this.storage = state && state.storage; this.env = env; this.tail = Promise.resolve(); }
  async fetch(request) {
    const op = new URL(request.url).pathname;
    const body = (await request.json().catch(() => null)) || {};
    const { handle, host, ticket } = body;
    const gens = op === '/end' ? body.gens : op === '/point' ? [body.gen] : ['-'];
    if (!['/admit', '/point', '/unbind', '/end', '/owner'].includes(op) || (op !== '/owner' && !VALID_HANDLE.test(String(handle)))
      || typeof host !== 'string' || !host
      || !Array.isArray(gens) || !gens.length || gens.some((g) => typeof g !== 'string' || !g)
      || ((op === '/point' || op === '/unbind') && !Number.isSafeInteger(ticket))
      || (op === '/point' && body.take != null && typeof body.take !== 'boolean')) {
      return Response.json({ error: 'bad_request' }, { status: 400 });
    }
    if (!this.storage) return Response.json({ error: 'no_storage' }, { status: 500 });
    return inTurn(this, op === '/admit' ? () => this.admit(host) : op === '/owner' ? () => this.owner(host)
      : op === '/point' ? () => this.point(handle, gens[0], host, ticket, body.take !== false)
        : op === '/unbind' ? () => this.unbind(handle, host, ticket) : () => this.end(handle, gens, host));
  }
  /** the runtime's call when the retry alarm comes due */
  async alarm() { await inTurn(this, async () => { const s = await this.storage.get('host'); if (s) await this.flush(s); return {}; }); }
  /** the host's state, its pending cache reconciled first (rule B) */
  async load(host) {
    const s = (await this.storage.get('host')) || { seq: 0, landed: 0, owner: null, ended: {} }, now = Date.now();
    s.ended = Object.fromEntries(Object.entries(s.ended).filter(([, t]) => now - t < ENDED_KEEP_MS));
    // a release's ticket is kept as long as a ticket lives: any bind older than it is expired by then
    s.released = Object.fromEntries(Object.entries(s.released || {}).filter(([, t]) => now - t < TICKET_TTL_MS));
    s.host = host;
    s.cache = s.cache || 'written';
    s.losers = s.losers || [];
    await this.flush(s);
    return s;
  }
  /**
   * Bring KV and the handles that lost this host in line with storage: the pointer is put (or deleted)
   * from `owner`, and every handle the host was taken from is told (CardLifetime `/lost`, so its
   * canonical address stops redirecting here). What fails stays in storage for the next try.
   */
  async flush(s) {
    let changed = false;
    if (s.cache === 'pending') {
      try {
        if (s.owner) await this.env.CARDS.put(vanityKey(s.host), s.owner.handle);
        else await this.env.CARDS.delete(vanityKey(s.host));
        s.cache = 'written';
        changed = true;
      } catch { /* stays pending */ }
    }
    if (s.losers && s.losers.length) {
      const left = [];
      for (const l of s.losers) {
        try {
          const res = await lifetimeOf(this.env, l.handle).fetch('https://card-lifetime/lost', {
            method: 'POST', body: JSON.stringify({ handle: l.handle, gen: l.gen, host: s.host, ticket: l.ticket }),
          });
          if (!res.ok) left.push(l);
        } catch { left.push(l); }
      }
      if (left.length !== s.losers.length) { s.losers = left; changed = true; }
    }
    if (changed) await this.storage.put('host', s);
    if (s.cache === 'pending' || s.losers.length) await retryLater(this.storage);
  }
  async admit(host) {
    const s = await this.load(host);
    s.seq = Math.max(s.seq + 1, Date.now());
    await this.storage.put('host', s);
    return { ticket: s.seq };
  }
  async owner(host) {
    const s = await this.load(host);
    // `gen` and `adopted` are for the vanity route's reads (card-vanity.mjs): which lifetime holds the
    // host, and whether a legacy KV pointer is still the only record of an owner (see point)
    return { handle: s.owner ? s.owner.handle : null, gen: s.owner ? s.owner.gen : null, adopted: !!s.adopted };
  }
  async point(handle, gen, host, ticket, take = true) {
    const s = await this.load(host);
    if (Date.now() - ticket >= TICKET_TTL_MS) return expired(host);
    if (s.ended[`${handle}:${gen}`] != null) return staleWrite(handle);
    // a release of this handle here took its ticket after this bind did: the release stands
    if (s.released[handle] != null && ticket < s.released[handle]) return superseded(host);
    // `take: false` (the vanity route): another card's host is refused here, in the host's own turn,
    // never by a check in the caller — and named, whatever the tickets say. A legacy pointer is adopted
    // first (see below), so its handle is an owner here too.
    if (!take) {
      if (!s.adopted) {
        if (!s.owner) s.owner = await this.adoptLegacy(host);
        s.adopted = true;
        await this.storage.put('host', s);
      }
      if (s.owner && s.owner.handle !== handle) return taken(host, s.owner.handle);
    }
    // 🔴 r12: a same-owner no-op answers with the ticket of the acceptance that owns the host NOW, never
    // its own older one: its /confirm then can neither publish with nor write back a ticket a later
    // take has already passed (codex r11)
    if (ticket < s.landed) return s.owner && s.owner.handle === handle && s.owner.gen === gen ? { accepted: true, ticket: s.landed } : superseded(host);
    // 🔴 r10 rule 3: a host bound before generations has a KV pointer and no durable owner. Its first
    // accepted /point adopts that handle as the owner at generation 0, once, so the loser notice below
    // reaches it and its canonical address stops redirecting here. The pointer is the migration's only
    // source, so this is the one KV read the object makes; `adopted` keeps it from ever re-reading the
    // cache it writes. Readers (/owner) never adopt.
    if (!s.adopted) {
      if (!s.owner) s.owner = await this.adoptLegacy(host);
      s.adopted = true;
    }
    const lost = s.owner && (s.owner.handle !== handle || s.owner.gen !== gen) ? s.owner : null;
    if (lost) s.losers.push({ handle: lost.handle, gen: lost.gen, ticket });
    s.owner = { handle, gen };
    s.landed = ticket;
    s.cache = 'pending';
    await this.storage.put('host', s); // THE acceptance: from here the bind stands, whatever KV does next
    await this.flush(s);
    return { accepted: true, ticket, ...(s.cache === 'pending' ? { cache: 'pending' } : {}) };
  }
  /** the legacy pointer's handle as a generation-0 owner, or null (see point) */
  async adoptLegacy(host) {
    const legacy = await this.env.CARDS.get(vanityKey(host));
    return typeof legacy === 'string' && VALID_HANDLE.test(legacy) ? { handle: legacy, gen: GEN0 } : null;
  }
  /**
   * The release (unbind) of `host` by `handle`, with a ticket from /admit. In this one turn:
   *   - expired ticket → refused, nothing changes;
   *   - `released[handle]` = ticket: a bind of this handle admitted before it is refused at /point
   *     (`superseded`), so a PUT held across a DELETE never lands after it;
   *   - the owner is this handle (any generation) and no bind landed after the ticket → owner = null,
   *     the KV pointer deleted (rule B, write-through);
   *   - the owner is this handle but a later bind of it landed → `superseded`, the owner stays;
   *   - no owner, or another handle → nothing to release: `{ released: false }`.
   * `ended` and `landed` are not touched: the lifetime goes on and may bind the host again, and a bind
   * of ANOTHER handle admitted before this release is not this release's to refuse.
   */
  async unbind(handle, host, ticket) {
    const s = await this.load(host);
    if (Date.now() - ticket >= TICKET_TTL_MS) return expired(host);
    // the same one-time adoption as point: a legacy pointer is an owner that can be released
    if (!s.adopted) {
      if (!s.owner) s.owner = await this.adoptLegacy(host);
      s.adopted = true;
    }
    s.released[handle] = Math.max(s.released[handle] || 0, ticket);
    const mine = !!s.owner && s.owner.handle === handle;
    if (mine && ticket < s.landed) { await this.storage.put('host', s); return superseded(host); }
    if (mine) { s.owner = null; s.cache = 'pending'; }
    await this.storage.put('host', s); // THE release: from here the host is nobody's, whatever KV does next
    if (mine) await this.flush(s);
    return { released: mine, ...(s.cache === 'pending' ? { cache: 'pending' } : {}) };
  }
  async end(handle, gens, host) {
    // stamped no earlier than any ticket issued so far, so an entry is never older than a ticket it must refuse
    const s = await this.load(host), at = Math.max(Date.now(), s.seq);
    for (const g of gens) s.ended[`${handle}:${g}`] = at;
    const cleared = !!s.owner && s.owner.handle === handle && gens.includes(s.owner.gen);
    if (cleared) { s.owner = null; s.cache = 'pending'; }
    await this.storage.put('host', s);
    if (cleared) await this.flush(s); // a pointer left behind names an ended lifetime: inert, and retried
    return { cleared, ...(s.cache === 'pending' ? { cache: 'pending' } : {}) };
  }
}

/**
 * tile#399 r2: whether the lifetime is SETTLED — every end delivered (`pending` empty) and KV's `gen:`
 * moved to it (`kvGen`, written at /settle). A DELETE that failed halfway (a host did not acknowledge
 * its end, or /settle never ran) leaves it unsettled: the generation here is fresh while every public
 * page still reads the ended one from KV, and a write keyed by the fresh one lands where nothing public
 * reads. Unsettled, `served` names the generation KV's `gen:` was last given, for the one write that
 * must reach the public pages (a stop). A life stored before `kvGen` existed and never ended since is
 * settled: no /end ran under this code, so nothing is owed but `pending`.
 */
const settlement = (s) => {
  const settled = !Object.keys(s.pending || {}).length && (s.kvGen == null || s.kvGen === s.gen);
  return settled ? { settled: true } : { settled: false, served: s.kvGen != null ? s.kvGen : null };
};

/**
 * CardLifetime — the Durable Object that owns a handle's lifetime (one object per handle, reef#2618 r8).
 *
 * 🔴 Its storage is the authority for the handle's generation AND for the hosts bound in it. KV `gen:`
 * is the cache readers use, and this object is its only writer (at /settle). r7 found the hosts to end
 * by listing `vanitybind:` / `vanityof:`, and a listing that had not caught up ended none of them: a
 * later bind of the dead lifetime then took a domain from the next owner (codex r7). Nothing here is
 * discovered from KV. Storage key `life`:
 *   { gen, hosts: [host…] (bound in gen), pending: { '<ended gen>': [host…] } (ends not yet delivered),
 *     seq, inverse: { host | null, order, ticket } | null, lost: { host: ticket }, cache: 'written' | 'pending',
 *     highWater: { host: ticket } (r13: the newest acceptance of each host this lifetime confirmed; its
 *     keys are a subset of `hosts`, and /end empties it with them),
 *     adopted, legacy: host | null, dropLegacy,    (r10: the bare legacy inverse, see adopt)
 *     kvGen }                                       (tile#399 r2: the generation KV `gen:` was last given)
 *   POST /register { handle, host, gen } refused (`stale_generation`) unless gen is the current one;
 *                                        otherwise host joins `hosts` → { gen, order: ++seq }
 *   POST /confirm  { handle, host, gen, order, ticket }
 *                                        after HostBindings accepted (r9 rule A), with the ticket /point
 *                                        answered: inverse = host unless `lost[host]` > ticket, or
 *                                        `highWater[host]` > ticket (r13: per host, whatever the inverse
 *                                        names now), or the inverse already is this acceptance, or names
 *                                        another host with a newer `order`; then KV
 *                                        `vanityof:<handle>:<gen>` → { published, cache?: 'pending' }
 *   POST /lost     { handle, host, gen, ticket }
 *                                        HostBindings: the host went to another handle with the taker's
 *                                        ticket; lost[host] = ticket, and every inverse naming it that an
 *                                        OLDER acceptance wrote is cleared: its own if inverse.ticket <
 *                                        ticket (KV key deleted; in gen 0 written empty), and the bare one
 *   POST /current  { handle }            → { gen, settled, served? } (reads only: no flush, no write, no
 *                                        alarm — r15; `settled`, `served`: see settlement, tile#399 r2)
 *   POST /binding  { handle }            → { gen, hosts, inverse, adopted } (reads only, like /current)
 *   POST /held     { handle }            → { gen, held: true, md, version } | { gen, held: false }, each with
 *                                        `settled` (and `served`) as /current (reads only, like /current):
 *                                        the card held here, for the authenticated reads
 *   POST /end-fenced { handle, gen, ifVersion, seen } like /end, but only when the held card,
 *                                        this object's read of the store and the Worker's (`seen`)
 *                                        all agree with the receipt: fenceRefusal is the one place
 *                                        that decides. In the same queue as saves and assets.
 *                                        A first-contact view must settle: that first look adopts
 *                                        the card into storage and arms the alarm, even when the
 *                                        answer is a refusal. Answers `removed`.
 *   POST /end-fenced-languages          Also require ifLanguages to match every live language version.
 *   POST /end      { handle, gen? }      refused (`stale_generation`) when `gen` is given and is not the
 *                                        current one (r4, DELETE's If-Generation; r15: before
 *                                        any write, its flush included); otherwise
 *                                        `hosts` moves to pending[gen], gen = a fresh one, `hosts` = []
 *                                        → { ended, gen, pending }: every host still owed an end
 *   POST /settle   { handle, delivered: { '<gen>': [host…] } }
 *                                        those leave `pending`; then KV `gen:<handle>` = gen, and `kvGen` = gen
 *
 * 🔴 tile#209 — and it holds the handle's CARD, and is where every write of it happens. KV has no
 * compare-and-set, so a read → modify → put from the Worker leaves a window in which another write to
 * the same card lands and is then overwritten (a same-id put_asset erased by a delete that had checked
 * the old bytes, a save assembled before a put_asset landed, two put_assets each dropping the other).
 * And KV is eventually consistent even where it was written (r2, codex r1 P1): serializing the writes
 * here but READING the card from KV let a stale body pass the version check, and the fence then
 * acknowledged deleting the replacement it exists to protect. So:
 *   · the card body of the current generation lives in this object's storage — the WHOLE card, not a
 *     version or a manifest, because the writes need the bytes (a delete writes the card minus one
 *     asset, a save re-attaches the stored assets lane) and a version alone could only refuse a stale
 *     KV read, never write past it. Storage key `card:<gen>` = { gen, serial, n, version, cache }, and
 *     the body in `n` chunks `card:<gen>:<serial>:<i>` of CARD_CHUNK code units (keepCard says why
 *     that size; a 25 MiB card is 100 chunks). A write puts its chunks under a new serial, then the
 *     `card:<gen>` record — that put IS the write — then deletes the old serial's chunks;
 *   · every write reads, checks and writes THAT, one at a time per handle and lifetime (`writes`, one
 *     queue per generation, apart from the lifetime's — inWriteTurn), then writes KV through from it
 *     (rule B: a failed KV put leaves `cache: 'pending'`, retried by the alarm). Pages and get_cards read
 *     KV, which converges; the version the fence and base_version compare against is never a KV read;
 *   · 🔴 first contact (migration): a generation this object holds no card for takes it from KV ONCE,
 *     and keeps it ADOPTED — unconfirmed — until its alarm settles it (heldCard, settleCard). While
 *     adopted, every write is refused with a retry. A KV miss is not kept (a create writes the record);
 *   · the lifetime ending (/end) removes the ended generation's card from storage: nothing is kept.
 *   POST /save     { handle, gen, markdown, base?, from, dests, destBase }
 *                                        base given → checked against the card held here (409, nothing
 *                                        written); the save is assembled HERE on the stored assets lane;
 *                                        if the card is not the one the Worker assembled and checked
 *                                        (`from`), its destinations must still be `dests` (Web Risk's)
 *   POST /save-large                     /save for a file past the size tier or longer than SAVE_UNITS
 *                                        (save-tier.mjs pastTier), where one more copy of the file is more
 *                                        than a Worker holds: the body, `size` bytes or refused, is the
 *                                        inside of `markdown`'s JSON string as it arrived, every other field
 *                                        is in the SAVE_FIELDS header, and the links are read HERE: the check
 *                                        answers them with `destKey`, and the save sends that back for `dests`
 *   POST /asset    { handle, gen?, kind: put | delete | fenced, id, b64?, mime?, ifVersion? }
 *                                        the If-Version check (fenced), the reference check and the
 *                                        removal or replacement, against the card held here; `gen` absent
 *                                        → the current generation (this object is its authority)
 *   POST /language { handle, gen?, tag?, kind: put | delete | get | republish, … }
 *                                        tile#304: a language file's write, removal or read, in the same
 *                                        queue (r3: `get` without a tag is the main GET's snapshot, and
 *                                        `republish` puts the main key again with the language map); the
 *                                        map is its own key `languages:<gen>` (see the language section)
 * An empty object is generation 0: `gen:` keys exist only since this PR, which ships this class, so no
 * handle was ever rotated anywhere else. Its lifetime state never comes from KV.
 */
export class CardLifetime {
  constructor(state, env) {
    this.storage = state && state.storage; this.env = env;
    this.tail = Promise.resolve(); this.writes = new Map(); // gen → the tail of that lifetime's card writes
  }
  async fetch(request) {
    const op = new URL(request.url).pathname;
    if (op === '/save-large') {
      let fields = null;
      try { fields = JSON.parse(decodeURIComponent(request.headers.get(SAVE_FIELDS))); } catch { /* refused below */ }
      if (!fields || !request.body || !cardWriteOk(op, fields)) return Response.json({ error: 'bad_request' }, { status: 400 });
      if (!this.storage) return Response.json({ error: 'no_storage' }, { status: 500 });
      await this.awake(); // tile#304 r3: as for every other request (below)
      return inWriteTurn(this, fields.gen, () => this.saveCard({ ...fields, stream: request.body })
        .catch((e) => { if (e instanceof EndedDuringWrite) return { status: 409, body: staleWrite(fields.handle) }; throw e; }));
    }
    const body = (await request.json().catch(() => null)) || {};
    // tile#304 r3: a (re)started object finds what it still owes KV before it answers anything (wake)
    if (this.storage) await this.awake();
    if (op === '/save' || op === '/asset' || op === '/language') {
      if (!cardWriteOk(op, body)) return Response.json({ error: 'bad_request' }, { status: 400 });
      const fieldError = op === '/save' ? cardWriteError(body.markdown) : null;
      if (fieldError) return Response.json({ error: fieldError }, { status: 400 });
      if (!this.storage) return Response.json({ error: 'no_storage' }, { status: 500 });
      // an asset write is the current lifetime's; the queue's generation is read here, and checked
      // again inside the turn (a delete may end it in between)
      const gen = body.gen != null ? body.gen : (await this.read(body.handle)).gen;
      const fence = op === '/asset' && body.kind === 'fenced' ? { fence: 'if-version' } : {};
      // tile#304 r2: a language GET runs in the same queue, so it never reads between a write's steps
      const write = op === '/save' ? () => this.saveCard({ ...body, gen })
        : op === '/asset' ? () => this.assetWrite({ ...body, gen })
          : body.kind === 'get' ? () => this.languageRead({ ...body, gen })
            : body.kind === 'republish' ? () => this.republish({ ...body, gen }) : () => this.languageWrite(body, gen);
      return inWriteTurn(this, gen, () => write()
        .catch((e) => { if (e instanceof EndedDuringWrite) return { status: 409, body: { ...staleWrite(body.handle), ...fence } }; throw e; }));
    }
    const { handle, host, gen, delivered, order, ticket } = body;
    // The receipt check and rotation must exclude both writes of this generation
    // and other lifetime operations. An older object rejects this distinct path.
    if (op === '/end-fenced' || op === '/end-fenced-languages') {
      const { ifLanguages } = body;
      if (op === '/end-fenced-languages' ? !validLanguageVersions(ifLanguages) : ifLanguages !== undefined) {
        return Response.json({ error: 'bad_request' }, { status: 400 });
      }
      if (typeof handle !== 'string' || !VALID_HANDLE.test(handle) || typeof gen !== 'string' || !VALID_GEN.test(gen)
        || typeof body.ifVersion !== 'string' || !body.ifVersion.trim()) {
        return Response.json({ error: 'bad_request' }, { status: 400 });
      }
      // What the Worker saw has to be about the generation the receipt names, or it is no evidence.
      const { seen } = body;
      if (!seen || seen.gen !== gen || typeof seen.listed !== 'boolean' || !(seen.version === null || typeof seen.version === 'string')) {
        return Response.json({ error: 'bad_request' }, { status: 400 });
      }
      return enqueueWrite(this, gen, () => inTurn(this, () => this.end(handle, gen, body.ifVersion, seen, ifLanguages)));
    }
    const hostList = (v) => Array.isArray(v) && v.every((h) => typeof h === 'string' && h);
    const hostGen = typeof host === 'string' && host && typeof gen === 'string' && gen;
    if (!['/register', '/confirm', '/lost', '/end', '/settle', '/current', '/binding', '/held'].includes(op) || !VALID_HANDLE.test(String(handle))
      || (['/register', '/confirm', '/lost'].includes(op) && !hostGen)
      || (op === '/confirm' && !(Number.isSafeInteger(order) && Number.isSafeInteger(ticket)))
      || (op === '/lost' && !Number.isSafeInteger(ticket))
      || (op === '/end' && gen != null && !(typeof gen === 'string' && gen))
      || (op === '/settle' && !(delivered && typeof delivered === 'object' && Object.values(delivered).every(hostList)))) {
      return Response.json({ error: 'bad_request' }, { status: 400 });
    }
    if (!this.storage) return Response.json({ error: 'no_storage' }, { status: 500 });
    return inTurn(this, op === '/register' ? () => this.register(handle, host, gen)
      : op === '/confirm' ? () => this.confirm(handle, host, gen, order, ticket)
        : op === '/lost' ? () => this.lost(handle, host, gen, ticket)
          : op === '/end' ? () => this.end(handle, gen)
            : op === '/current' ? async () => { const s = await this.read(handle); return { gen: s.gen, ...settlement(s) }; }
              : op === '/binding' ? () => this.binding(handle)
                : op === '/held' ? () => this.held(handle, body.lean === true) : () => this.settle(handle, delivered));
  }
  /** the runtime's call when the retry alarm comes due */
  async alarm() {
    await inTurn(this, async () => { const s = await this.storage.get('life'); if (s && s.handle) await this.flush(s); return {}; });
    // tile#209 r2: the card's own write-through, in its generation's write queue
    const gen = ((await this.storage.get('life')) || {}).gen || GEN0;
    // tile#304 r2: language bodies before the main record that names them, and the keys it no longer
    // names only after it is in KV (publish); r3: then the slots of a language write that stopped
    // before its commit (tidyLanguages), so an alarm leaves nothing of a stopped write behind (r4: an
    // instance the alarm started checks KV's copy of the language map in flushLanguages, checkKvMap,
    // so what it finds missing is put back by this same run's flushCard)
    await enqueueWrite(this, gen, async () => {
      await this.flushLanguages(gen); await this.flushCard(gen); await this.settleCard(gen); await this.dropOwed(gen); await this.tidyLanguages(gen);
    }).catch(() => {});
  }
  /**
   * 🔴 tile#304 r3 (review r2 #1): what a started object does before its first answer. Every change
   * that leaves something owed to KV arms the alarm in the same storage write (commitPending), so a
   * crash never leaves such a state without one — but an alarm can still be lost (consumed by a run
   * that crashed before it re-armed, or a state written before r3). So a new instance looks: when
   * the lifetime's inverse or the current generation's card owes KV anything (owesKv: a pending
   * record, an unpublished language map — an older Worker's save included —, a live body not in KV,
   * an owed deletion), it arms the alarm, due now. 🔴 r4 (closing review P1): on the way, for a Card
   * whose language map names any file, it reads KV's main key once and compares the language map
   * there with its own (owesKv → checkKvMap): an older cardtile worker can put that key without
   * metadata at the SAME serial (its alarm paying a write this one left pending), which the
   * `published` marker cannot see; a difference clears the marker. It writes nothing else: a read
   * (/current, a language GET) still writes no KV key (r15); the alarm does the work. A visitor's
   * request never reaches the object, so a Card nobody calls the API for waits for its alarm or for
   * the operator's republish (POST /_api/card/<handle>/lang).
   */
  awake() {
    if (!this.waking) this.waking = this.wake().catch(() => { this.waking = null; });
    return this.waking;
  }
  async wake() {
    const life = await this.storage.get('life');
    const gen = (life && life.gen) || GEN0;
    // r5 (closing check P2): owesKv, and with it the KV check, runs even when the lifetime is pending
    const owes = await this.owesKv(gen, true);
    if ((life && life.cache === 'pending') || owes) await this.armAlarm(Date.now());
  }
  /**
   * 🔴 tile#304 r4 (closing review P1): does KV's main key name the language files the map names? The
   * map's `published` marker is a claim about KV that an older cardtile worker can falsify without
   * touching the marker — every main put it makes carries no metadata (5d974ca1ed writeThrough), and
   * its alarm pays this worker's pending put at the same serial. So once per instance (an activation:
   * the first of wake → owesKv, or flushLanguages — an alarm's run, or a write's when wake found the
   * record pending) and only when the map names a file, the main key's metadata is READ and compared
   * with the map: absent metadata, other revs, a tag more or less — any difference, or a read that
   * fails, clears `published`, which makes the map owed (owesKv) and flushCard put the main key again
   * with it. `record` and `map` are what the caller has just read, so a Card with no language file (no
   * map, or an empty one) gets no extra read of any kind: its path is exactly as before. `arm` (wake):
   * the change goes in the same write as its alarm, due now; flushLanguages' caller flushes right
   * after it. Answers the map as it now is.
   */
  async checkKvMap(gen, record, map, arm) {
    if (this.kvChecked === gen || record.from === 'unknown' || !Object.keys(map.languages || {}).length) return map;
    let named = null;
    try { named = languageRevsOf((await this.env.CARDS.getWithMetadata(cardKey(record.handle, gen))).metadata); } catch { /* unread: owed */ }
    if ((named && sameRevs(named, map.languages)) || !map.published) { this.kvChecked = gen; return map; }
    // the map as it is now (the KV read let other work in: an alarm's), its marker cleared
    const now = await this.storage.get(langRecordKey(gen));
    if (!now) { this.kvChecked = gen; return map; }
    const owed = { ...now, published: null };
    if (arm) await this.commitPending({ [langRecordKey(gen)]: owed }, Date.now());
    else await this.putEntries({ [langRecordKey(gen)]: owed });
    this.kvChecked = gen; // (only once written: a storage failure leaves the check to the next call)
    return owed;
  }
  /** the lifetime, its pending inverse reconciled first (rule B, see HostBindings): the WRITE paths' read */
  async load(handle) {
    const s = await this.read(handle);
    await this.flush(s);
    return s;
  }
  /**
   * 🔴 r15: the lifetime as stored, and nothing else — no flush, no adoption, no storage write, no alarm.
   * /current and a refused /end use only this (codex tile#207 r1 #2: /current flushed a pending
   * inverse, so a read wrote KV and storage). A pending cache waits for the alarm or the next write.
   * Except /end-fenced's first-contact adoption: after this read it calls heldCard, which may store
   * the adopted card and arm the alarm before the fence refuses (needed for settlement; KV untouched),
   * and fenceRefusal, which may put an adopted card back in its window (same writes, same reason).
   */
  async read(handle) {
    const s = (await this.storage.get('life')) || { gen: GEN0, hosts: [], pending: {} };
    s.handle = handle;
    s.seq = s.seq || 0;
    // reef#2725: which lifetime of the handle this is, counting from the first this object saw (0). It
    // rises at every /end, so a commit's (lifetime, serial) orders it after every commit of an ended
    // lifetime — the generation id itself is random and orders nothing.
    s.lifetime = s.lifetime || 0;
    s.inverse = s.inverse || null;
    s.lost = s.lost || {};
    s.highWater = s.highWater || {};
    // the inverse's acceptance is one this lifetime has seen (a life stored before r13 has no highWater)
    if (s.inverse && s.inverse.host && s.inverse.ticket != null && !(s.highWater[s.inverse.host] >= s.inverse.ticket)) s.highWater[s.inverse.host] = s.inverse.ticket;
    s.cache = s.cache || 'written';
    return s;
  }
  /**
   * put `vanityof:<handle>:<gen>` from `inverse`; a failure stays pending for the next try. In generation
   * 0 "no address" is written as an EMPTY value, not a delete (r10 rule 2): a missing gen-0 key sends the
   * reader to the bare legacy key, and once this object exists its answer is the whole answer. Then the
   * bare key, if a loss named it (rule 1), is deleted — after the tombstone, so no reader sees it alone.
   */
  async flush(s) {
    if (s.cache !== 'pending') return;
    try {
      const key = vanityOfKey(s.handle, s.gen);
      if (s.inverse && s.inverse.host) await this.env.CARDS.put(key, s.inverse.host);
      else if (s.gen === GEN0) await this.env.CARDS.put(key, '');
      else await this.env.CARDS.delete(key);
      if (s.dropLegacy) { await this.env.CARDS.delete(legacyVanityOfKey(s.handle)); s.dropLegacy = false; }
      s.cache = 'written';
      await this.storage.put('life', s);
    } catch { await retryLater(this.storage); }
  }
  /**
   * 🔴 r10: in generation 0 the bare `vanityof:<handle>` (written before generations) is this object's
   * too. The first time it needs the inverse it ADOPTS the bare key's host as its own (read once; the
   * migration's only source, and nothing writes that key any more), and from then on its gen-0 key is
   * the reader's whole answer. `legacy` remembers what the bare key named, so a loss of that host knows
   * to delete it without reading it again.
   */
  async adopt(s) {
    if (s.adopted || s.gen !== GEN0) return;
    const bare = await this.env.CARDS.get(legacyVanityOfKey(s.handle));
    s.legacy = typeof bare === 'string' && bare ? bare : null;
    if (!s.inverse) s.inverse = { host: s.legacy, order: 0 };
    s.adopted = true;
    s.cache = 'pending';
  }
  async register(handle, host, gen) {
    const s = await this.load(handle);
    if (gen !== s.gen) return staleWrite(handle);
    await this.adopt(s);
    if (!s.hosts.includes(host)) s.hosts.push(host);
    s.seq += 1; // the bind's place among this lifetime's binds: the newest accepted one owns the redirect
    await this.putLife(s);
    await this.flush(s);
    return { gen: s.gen, order: s.seq };
  }
  /**
   * 🔴 r9 rule A: a bind the host's object ACCEPTED asks to become the card's one address. Published
   * only if it is still this lifetime, no newer acceptance of the same host reached here (`highWater`,
   * r13: whatever the inverse names now) or later
   * registered bind of another host (`order`) was already published, and
   * the host was not taken from this handle after this bind's ticket (`lost`): so a late confirm never
   * clobbers a newer accepted host, and never points the card at a host it no longer has.
   */
  async confirm(handle, host, gen, order, ticket) {
    const s = await this.load(handle);
    if (gen !== s.gen || !s.hosts.includes(host)) return staleWrite(handle);
    await this.adopt(s); // a no-op after /register adopted
    if (s.lost[host] != null && s.lost[host] > ticket) return { published: false, why: `${host} was bound to another card after this bind.` };
    // 🔴 r13: an acceptance older than the newest one this lifetime has seen for the host is never
    // published, whatever the inverse names now. Tickets are the order the host's object and this one
    // share; the newest is a fact about the HOST, so it is kept per host (`highWater`) and survives the
    // inverse moving to another host (codex r12: X/T3 published, then Y, then X/T1 wrote over Y, and the
    // T2 loss cleared it). r12 compared against the inverse, and so forgot X once Y replaced it. Every
    // acceptance that reaches here raises it, published or not: one refused on order below is still
    // newer than any acceptance of the host before it. A ticket ≤ it writes nothing; the same ticket
    // the inverse holds is the acceptance already published (a same-owner no-op answers it).
    const high = s.highWater[host], same = !!s.inverse && s.inverse.host === host;
    if (high != null && ticket <= high) {
      return same && s.inverse.ticket === ticket ? { published: true, ...(s.cache === 'pending' ? { cache: 'pending' } : {}) }
        : { published: false, why: 'A newer bind of this address already set it.' };
    }
    s.highWater[host] = ticket;
    // Another host's tickets come from another object's clock, so between hosts the registration order decides.
    if (!same && s.inverse && s.inverse.order > order) {
      await this.putLife(s); // the high water, raised by an acceptance that does not publish
      return { published: false, why: 'A bind that started later already set this card\'s address.' };
    }
    // the acceptance that wrote it: only a later loss clears it (r11); its order never goes back either
    s.inverse = { host, order: same ? Math.max(order, s.inverse.order) : order, ticket };
    s.cache = 'pending';
    await this.putLife(s);
    await this.flush(s);
    return { published: true, ...(s.cache === 'pending' ? { cache: 'pending' } : {}) };
  }
  /**
   * HostBindings: `host` went to another handle with `ticket`. If it is this card's address, the card
   * has none again, and canonical /<handle> serves its page rather than 301 into someone else's domain.
   * 🔴 r11: `ticket` is the acceptance that DISPLACED this handle, and the inverse keeps the ticket of the
   * acceptance that wrote it (none = the adopted legacy one, older than any). Cleared only if that
   * ticket < this one: a retried notice about an older take arrives after a newer rebind of the same
   * host, and is acknowledged without effect (codex r10).
   */
  async lost(handle, host, gen, ticket) {
    const s = await this.load(handle);
    if (gen !== s.gen) return {}; // an ended lifetime's inverse is DELETE's to remove (it is on `pending`)
    await this.adopt(s); // a legacy owner HostBindings adopted may never have bound through here
    s.lost[host] = Math.max(s.lost[host] || 0, ticket);
    if (s.inverse && s.inverse.host === host && (s.inverse.ticket || 0) < ticket) {
      s.inverse = { host: null, order: s.inverse.order };
      s.cache = 'pending';
    }
    // 🔴 r10 rule 1: losing a host clears EVERY inverse that names it, the bare legacy one included
    if (s.legacy === host) { s.legacy = null; s.dropLegacy = true; s.cache = 'pending'; }
    await this.putLife(s);
    await this.flush(s);
    return {};
  }
  async end(handle, meant, ifVersion = null, seen = null, ifLanguages = null) {
    const s = await this.read(handle), ended = s.gen;
    let removed; // fenced only: whether this object held a card for the ended lifetime
    // reef#2618 r4: a DELETE names the lifetime it checked. Not the current one ⇒ refused, nothing moves
    // (r15: checked on the bare read, before the flush, which is a write)
    if (meant != null && meant !== s.gen) return { stale_generation: true };
    if (ifVersion != null) {
      const refusal = await this.fenceRefusal(handle, s.gen, ifVersion, seen, ifLanguages);
      if (refusal) return refusal;
      removed = ifVersion !== 'absent';
    }
    await this.flush(s);
    // tile#399 r2: what KV's `gen:` names until a /settle moves it — the ended lifetime, unless an
    // earlier end was never settled either (then that one's, kept). A life stored before this field
    // existed had its last end settled or still owes a host (`pending`); either way `ended` is its best word.
    if (s.kvGen == null) s.kvGen = ended;
    if (s.hosts.length) s.pending[ended] = [...new Set([...(s.pending[ended] || []), ...s.hosts])];
    s.gen = newGen();
    s.lifetime += 1;
    s.hosts = [];
    // the ended lifetime's inverse key is on `pending` (it needs a registered host), so DELETE removes it
    s.inverse = null;
    s.lost = {};
    s.highWater = {}; // a fresh lifetime's binds are all newer: its hosts' objects issue increasing tickets
    s.legacy = null; // the bare key is generation 0's: DELETE removes it with the legacy keys
    s.dropLegacy = false;
    s.cache = 'written';
    s.cardless = s.gen; // r5: a generation this object starts has no card it did not write (cardOf)
    await this.storage.put('life', s); // the lifetime ends HERE, before any host is told
    // tile#304: which language-file KV keys the ended lifetime may have — every live one its record
    // names and every one it still owed a deletion (r2: `[tag, rev]` pairs) — read before the sweep
    // below takes the record, so DELETE removes them even when its listing of the store has not caught
    // up: the same reason it is handed the hosts rather than listing them
    const endedLang = langState(await this.storage.get(langRecordKey(ended)));
    const languages = [...Object.entries(endedLang.languages), ...endedLang.owed];
    // tile#209 r2/r3: the ended lifetime's card is not kept here either — EVERY card key of every
    // generation but the new one, by prefix: chunks no record names (a write that failed or crashed
    // between its chunks and its record) are private bytes too. Language files are `card:<gen>@<tag>`
    // keys (langSlot), so this takes them with the main file.
    await this.sweepCards((g) => g === s.gen);
    // tile#304 r3: and every language map but the new lifetime's — the ended one's, and any an older
    // Worker's DELETE left (it sweeps `card:` keys only, and does not know these)
    for (const k of (await this.storage.list({ prefix: 'languages:' })).keys()) if (k !== langRecordKey(s.gen)) await this.storage.delete(k);
    return { ended, gen: s.gen, pending: s.pending, languages, ...(removed === undefined ? {} : { removed }) };
  }
  /**
   * The fenced end's whole decision, made here and nowhere else: null to go ahead, or the refusal.
   * It goes ahead only when EVERY source agrees with the receipt (`ifVersion`). The sources:
   *   - the card this object holds for `gen`, whoever wrote it;
   *   - the store's body under `gen` as this object reads it now;
   *   - `seen`: the same body as the Worker read it ({ gen, version }), and whether its key listing
   *     named this generation's body key ({ listed }).
   * The object and the Worker may be answered by different locations of the store, so neither view
   * stands in for the other. A miss says nothing (negative answers are cached, and a write-through may
   * not have landed), so only a POSITIVE answer can contradict.
   *
   *   - held but still inside its first-contact window, or unknown → `unsettled` (retry);
   *   - adopted from the store, and no read ever confirmed it (settled from its last positive read,
   *     `attempts` > 0) or a view answers a different body → `unconfirmed` (retry), and the card goes
   *     back into its window so the alarm verifies it again (settleCard). Checked BEFORE the receipt:
   *     a copy this doubtful cannot make a version mismatch final either;
   *   - the receipt is not the held version → `conflict`;
   *   - this object's read failed → `unconfirmed` (retry): nothing is known, nothing is changed;
   *   - 'absent' while a view answers a body, or the listing names the key → `conflict`: that body was
   *     put there by a writer that did not come through this object, and /full serves it;
   *   - a view answers a different body than a card written here → `unconfirmed` (retry). Nothing is
   *     changed: a card written here is never handed back to the store to be verified.
   * Only the fenced end asks; saves, picture writes and the unfenced end keep the settlement rules.
   */
  async fenceRefusal(handle, gen, ifVersion, seen, ifLanguages) {
    const current = await this.heldCard(handle, gen);
    if (current?.unsettled) return { unsettled: true };
    // The same definition /full stamps: the stored version, or the hash of the held bytes when
    // a record has none. Without the fallback such a card could never pass its own fence.
    const held = current ? (current.version || await cardVersion(current.md)) : 'absent';
    let own = null, failed = false;
    try {
      const { md } = await liveCard(this.env.CARDS, handle, { gen });
      if (md != null) own = await cardVersion(md);
    } catch { failed = true; }
    const contradicted = [seen.version, own].some((v) => v != null && v !== held);
    if (current && current.meta.from === 'kv-settled' && (contradicted || (current.meta.attempts || 0) > 0)) {
      const settleAt = Date.now() + CardLifetime.KV_WINDOW_MS;
      await this.storage.put(cardMetaKey(gen), { ...current.meta, from: 'kv', attempts: 0, settleAt });
      await this.armAlarm(settleAt);
      return { unconfirmed: true };
    }
    let row;
    if (ifLanguages != null) {
      // The write queue stays locked until the generation changes. Only live
      // revisions count, including files an older main no longer lists.
      const { languages } = await this.saveVersions(gen, held, [], await this.langMap(gen));
      row = { handle, gen, version: held, languages };
    }
    if (ifVersion !== held) return { conflict: true, current: row };
    if (row && !sameRevs(row.languages, ifLanguages)) return { conflict: true, current: row, languageConflict: true };
    if (failed) return { unconfirmed: true };
    if (!current && (contradicted || seen.listed)) return { conflict: true, current: row };
    return contradicted ? { unconfirmed: true } : null;
  }
  /**
   * The vanity route's read (card-vanity.mjs): the current generation, the hosts registered in it, and
   * the host its inverse names. Reads only, like /current (r15): no flush, no adoption, no write. Before
   * this object adopted a generation-0 legacy inverse, `adopted` is false and the caller reads the bare
   * key itself, as the renderer does.
   */
  async binding(handle) {
    const s = await this.read(handle);
    return { gen: s.gen, hosts: s.hosts, inverse: s.inverse && s.inverse.host ? s.inverse.host : null, adopted: !!s.adopted };
  }
  async settle(handle, delivered) {
    const s = await this.load(handle);
    for (const [g, hosts] of Object.entries(delivered)) {
      const left = (s.pending[g] || []).filter((h) => !hosts.includes(h));
      if (left.length) s.pending[g] = left; else delete s.pending[g];
    }
    await this.putLife(s);
    await this.env.CARDS.put(genKey(handle), s.gen); // the cache, written from the truth, in this object's turn
    // tile#399 r2: KV now names this lifetime; with nothing pending the lifetime is settled (settlement)
    s.kvGen = s.gen;
    await this.storage.put('life', s);
    return { gen: s.gen };
  }

  // ── the card (tile#209 r2): held here, written here, written through to KV ─────────────────────

  /** how long KV may answer stale, even where it was written: the first-contact window (r3, r4) */
  static KV_WINDOW_MS = 60000;
  static CHUNK_UNITS = 262144; // 256 Ki units. Keep the literal so the editor bundler can drop this class.
  /**
   * r5 (codex r4 P2): the delays after a settlement read that failed or found nothing, and so the cap
   * (its length: the read after the last delay is the last chance — 16 min 15 s after adoption). Past the cap an adopted card settles from its last positive
   * read, and an unknown one keeps refusing at the last delay — each time with a structured log line.
   */
  static SETTLE_BACKOFF_MS = [5000, 10000, 20000, 40000, 80000, 160000, 300000, 300000];

  /**
   * the card of `gen` as this object holds it:
   *   { md, version, meta }  held (written here, or adopted from a positive KV read);
   *   { unknown: true, meta } r5 (codex r4 P1): KV answered a MISS at first contact. A miss is not
   *                           "no card" — negative answers are cached too — so it is kept as unknown,
   *                           refused like an adopted card, and settled only by a positive read;
   *   null                    no card, KNOWN: this generation was started by this object (/end), so
   *                           no card can be in it that the object did not write.
   *                           A create precheck with deferMiss also gets null on a fresh miss.
   *                           It must still check the store again before accepting the create.
   */
  async cardOf(handle, gen, deferMiss = false) {
    const meta = await this.storage.get(cardMetaKey(gen));
    if (meta && meta.from === 'unknown') return { unknown: true, meta };
    if (meta) {
      const parts = () => this.fileChunks(gen, meta);
      // (a piece is at most 768 KiB of UTF-8, see keepCard)
      let md = meta.n > 1 ? await joinText(parts(), Math.min(KV_MAX_BYTES, meta.n * 786432)) : null;
      if (md == null) { md = ''; for await (const part of parts()) md += part; }
      return { md, version: meta.version, meta };
    }
    // 🔴 migration: nothing held for this generation yet. A positive KV answer is kept ADOPTED
    // (`from: 'kv'`), unconfirmed until the alarm armed here settles it (settleCard).
    if ((await this.read(handle)).cardless === gen) return null;
    const { md } = await liveCard(this.env.CARDS, handle, { gen });
    if (md != null) return this.adoptCard(handle, gen, md, null);
    if (deferMiss) return null;
    const unknown = { handle, gen, serial: 0, n: 0, version: null, from: 'unknown', settleAt: Date.now() + CardLifetime.KV_WINDOW_MS, attempts: 0 };
    if ((await this.read(handle)).gen !== gen) throw new EndedDuringWrite();
    await this.commitPending({ [cardMetaKey(gen)]: unknown }, unknown.settleAt);
    return { unknown: true, meta: unknown };
  }
  /**
   * the current generation's card as this object holds it, for the authenticated reads (the thin read,
   * /full, a preview's assembly): `{ gen, held: true, md, version }`. Reads only, like /current (r15):
   * no adoption, no flush, no write, no alarm — so it is not `cardOf`, which adopts at first contact.
   *
   * `held: false` is "ask KV, as before", and it is the answer whenever this object cannot speak for
   * the card: nothing kept here yet, an UNKNOWN card, and a card ADOPTED from KV whose window is still
   * open (that copy is itself one KV read, and may be the stale one — see heldCard). A card written
   * here, or adopted and settled, is the truth every write starts from, so it is the truth a read
   * right after a write has to see: KV is the pages' copy and may answer the card from before it.
   *
   * Not in the write queue: a write lands its chunks under a fresh serial, then the record, then sweeps
   * the serial it replaced — so a read that took the record just before may find its chunks gone. It
   * reads the record again; three replacements inside one read is answered `held: false`.
   *
   * reef#4525: a held card also answers its commit, `{ gen, lifetime, serial }` — the same order a save
   * answers (commitCard): `lifetime` from the record read above (an /end is in the same queue as this
   * read), `serial` from the very record whose chunks were read. Nothing more is read or written for it.
   *
   * `lean`: a save's admission, which needs only the version of a file saved the large way (pastTier). For
   * one, `large: true` stands for `md`, and the chunks after the one that shows it is one are not read.
   */
  async held(handle, lean = false) {
    const s = await this.read(handle), { gen } = s, settled = settlement(s);
    for (let i = 0; i < 3; i++) {
      const meta = await this.storage.get(cardMetaKey(gen));
      if (!meta || (meta.from !== 'object' && meta.from !== 'kv-settled')) return { gen, held: false, ...settled };
      const parts = [];
      let tiles = 0, units = 0;
      const large = () => tiles > ON_DEMAND_TILES || units > SAVE_UNITS;
      for (let c = 0; c < meta.n && !large(); c++) {
        const part = await this.storage.get(cardChunkKey(gen, meta.serial, c));
        parts.push(part);
        if (lean && typeof part === 'string') { tiles += tileLines(part); units += part.length; }
      }
      if (parts.every((part) => typeof part === 'string')) {
        const file = large() ? { large: true } : { md: parts.join('') };
        return { gen, held: true, ...file, version: meta.version, commit: { gen, lifetime: s.lifetime, serial: meta.serial }, ...settled };
      }
    }
    return { gen, held: false, ...settled };
  }
  /** keep a KV body as the ADOPTED card of `gen`, and arm the alarm that will try to settle it */
  async adoptCard(handle, gen, md, prev) {
    const version = await cardVersion(md);
    const settleAt = Date.now() + CardLifetime.KV_WINDOW_MS;
    // (keepCard arms the alarm for `settleAt` in the same storage write as the record)
    const kept = await this.keepCard(handle, gen, md, version, 'written', prev, { from: 'kv', settleAt, attempts: 0 });
    return { md, version, meta: kept };
  }
  /** set the object's alarm for `t` unless one is already due sooner (the write-through retry shares it) */
  async armAlarm(t) {
    if (!this.storage || typeof this.storage.setAlarm !== 'function') return;
    const due = typeof this.storage.getAlarm === 'function' ? await this.storage.getAlarm() : null;
    if (due == null || t < due) await this.storage.setAlarm(t);
  }
  /**
   * 🔴 tile#304 r3 (review r2 #1): put `entries` — a change after which the object owes something
   * (KV a write-through, or a first-contact card its settlement) — and arm the alarm that pays it, due
   * at `at` (default: the write-through retry), in the SAME storage write. The alarm is issued first
   * and the put right after it with no await between them, so the runtime commits the two as one
   * write (output gate, write coalescing); and even a storage that committed them one at a time would
   * hold the alarm before the change, never the change without it (an alarm with nothing owed is a
   * no-op). The one mechanism for every such change: main saves and asset writes (keepCard), a
   * language file's slot and its commit (nameLanguages), owed deletions left (dropOwed), the lifetime's
   * inverse (putLife), first contact (cardOf, settleCard). Every other path to the alarm (retryLater
   * after a failed KV write, armAlarm) arms it for a state already owed and so already covered.
   */
  async commitPending(entries, at = Date.now() + CACHE_RETRY_MS) {
    const due = typeof this.storage.getAlarm === 'function' ? await this.storage.getAlarm() : null;
    const writes = [];
    if (typeof this.storage.setAlarm === 'function' && (due == null || at < due)) writes.push(this.storage.setAlarm(at));
    writes.push(this.putEntries(entries));
    await Promise.all(writes);
  }
  /** the lifetime's record; one that owes KV its inverse arms the alarm with it (commitPending) */
  putLife(s) { return s.cache === 'pending' ? this.commitPending({ life: s }) : this.storage.put('life', s); }
  /**
   * 🔴 r3/r4/r5 (codex r2, r3, r4): the card every WRITE starts from. A card adopted from KV at first
   * contact may itself be a stale KV answer, and a miss may be a cached negative — any write made on
   * either could put stale bytes (or an empty assets lane) over newer ones. So while it is ADOPTED or
   * UNKNOWN, every write is refused (`unsettled`: the seconds to retry after), uniformly: put_asset,
   * both deletes, save. Nothing here ends that: only the alarm does (settleCard). A write does repair
   * a missing alarm (r5: one consumed without a replacement must not leave it retrying forever).
   */
  async heldCard(handle, gen, deferMiss = false) {
    const cur = await this.cardOf(handle, gen, deferMiss);
    if (!cur || (cur.meta.from !== 'kv' && cur.meta.from !== 'unknown')) return cur;
    if (typeof this.storage.getAlarm === 'function' && (await this.storage.getAlarm()) == null) {
      await this.armAlarm(Math.max(cur.meta.settleAt, Date.now() + 1000));
    }
    return { ...cur, unsettled: Math.max(1, Math.ceil((cur.meta.settleAt - Date.now()) / 1000)) };
  }
  /**
   * the alarm's half of first contact (r4, codex r3 P2; r5, codex r4). The card leaves the window when
   *   (a) the alarm has fired at or after `settleAt` — an alarm that fires sooner (the write-through
   *       retry shares it) re-arms and does nothing else; and
   *   (b) KV, re-read then, answers POSITIVELY: exactly the held card → settled; a different body (or
   *       any body, for an unknown card) → adopted, and the window starts again.
   * A read that fails or finds nothing is retried after SETTLE_BACKOFF_MS; past the cap an adopted card
   * settles from its last positive read (the held one) and an unknown card keeps refusing at the last
   * delay — each with a structured log line (no alerting exists; the line is what an operator can see).
   * Not on a write's clock: a forward wall-clock jump can at most bring the alarm early, and (b) must
   * still hold. The residual: a KV that answers the same stale body for the whole window, twice.
   */
  async settleCard(gen) {
    const meta = await this.storage.get(cardMetaKey(gen));
    if (!meta || (meta.from !== 'kv' && meta.from !== 'unknown') || (await this.read(meta.handle)).gen !== gen) return;
    if (Date.now() < meta.settleAt) { await this.armAlarm(meta.settleAt); return; }
    let md = null, reason = 'miss';
    try { ({ md } = await liveCard(this.env.CARDS, meta.handle, { gen })); } catch { md = null; reason = 'read_failed'; }
    if (md != null) {
      const version = await cardVersion(md);
      if (meta.from === 'kv' && version === meta.version) {
        await this.storage.put(cardMetaKey(gen), { ...meta, from: 'kv-settled', attempts: 0 });
        return;
      }
      await this.adoptCard(meta.handle, gen, md, meta);
      return;
    }
    const backoff = CardLifetime.SETTLE_BACKOFF_MS;
    const attempts = (meta.attempts || 0) + 1;
    const line = (event) => console.error(JSON.stringify({ event, handle: meta.handle, gen, attempts, reason, held: meta.from }));
    // r6 (codex r5 P3): the cap is reached only once EVERY delay has been waited, the last one too
    if (attempts > backoff.length && meta.from === 'kv') {
      await this.storage.put(cardMetaKey(gen), { ...meta, from: 'kv-settled', attempts });
      line('card_settled_from_last_positive');
      return;
    }
    if (attempts > backoff.length) line('card_settlement_stuck');
    const settleAt = Date.now() + backoff[Math.min(attempts, backoff.length) - 1];
    await this.commitPending({ [cardMetaKey(gen)]: { ...meta, attempts, settleAt } }, settleAt);
  }
  /**
   * put a body under a fresh serial, then the record that points at it (the write), then sweep every
   * key of this generation the record does not name. 🔴 r3: a write that fails partway sweeps its own
   * chunks before it fails, and the success sweep also takes whatever an earlier crash left in this
   * generation (any serial); ended generations are /end's to sweep (r4: never another generation's).
   * `md`: the text, or save-tier.mjs's `{ bytes, units }`.
   *
   * tile#304: `slot` is the storage slot the file lives in — the generation itself for the main file
   * (every key exactly as before), `<gen>@<tag>` for a language file (langSlot). The lifetime check
   * is always against `gen`; every sweep here is confined to `slot`, so a main write never touches a
   * language file's keys and a language write never touches the main file's.
   */
  async keepCard(handle, gen, md, version, cache, prev, provenance = { from: 'object' }, slot = gen) {
    // A chunk is CARD_CHUNK UTF-16 code units: at most 3 bytes of UTF-8 each, so ≤ 768 KiB a value —
    // under the SQLite-backed storage's per-value limit (this class is `new_sqlite_classes`,
    // wrangler.example.toml) with room to spare — and KV_MAX_BYTES (25 MiB) is at most 100 chunks.
    const CARD_CHUNK = CardLifetime.CHUNK_UNITS;
    const serial = (prev ? prev.serial : 0) + 1;
    const chunks = typeof md === 'string' ? null : textCuts(md.bytes, CARD_CHUNK);
    const n = chunks ? chunks.length - 1 : Math.max(1, Math.ceil(md.length / CARD_CHUNK));
    const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
    const chunk = (i) => (chunks ? decoder.decode(md.bytes.subarray(chunks[i], chunks[i + 1])) : md.slice(i * CARD_CHUNK, (i + 1) * CARD_CHUNK));
    // tile#304 r3: the record is exactly what it always was. A save that changes which language files
    // are live (`lang`, one that drops a tag) changes the language map (`languages:<gen>`) in the SAME
    // storage put as the record: one write of two keys, which a Durable Object commits atomically.
    const { lang, ...origin } = provenance;
    const meta = { handle, gen, serial, n, version, cache, ...origin };
    const entries = { [cardMetaKey(slot)]: meta, ...(lang !== undefined ? { [langRecordKey(gen)]: lang } : {}) };
    try {
      for (let i = 0; i < n; i++) await this.storage.put(cardChunkKey(slot, serial, i), chunk(i));
      // r3: a record KV does not hold yet (`pending`), or an adopted one to settle, arms its alarm with it
      const at = cache === 'pending' ? Date.now() + CACHE_RETRY_MS : origin.settleAt;
      if (at != null) await this.commitPending(entries, at); else await this.putEntries(entries);
    } catch (e) {
      // its own generation's chunks only, but the record and the serial it names (r4)
      await this.sweepCards((g, sl) => g !== slot || sl === null || (prev != null && sl === prev.serial), `card:${slot}:`).catch(() => {});
      throw e;
    }
    // 🔴 r4 (codex r3 P1): a write sweeps ITS OWN generation only, and only once it has checked that
    // generation is still the current one. Per-generation queues let an ended lifetime's write run
    // beside the next lifetime's; a sweep from the dead one must never reach the live one's keys.
    if ((await this.read(handle)).gen !== gen) {
      await this.sweepCards((g) => g !== slot);
      throw new EndedDuringWrite();
    }
    await this.sweepCards((g, sl) => g !== slot || sl === null || sl === serial, `card:${slot}:`);
    return meta;
  }
  /** put one or more keys in one storage write (a Durable Object commits a put of several keys atomically) */
  async putEntries(entries) {
    const keys = Object.keys(entries);
    if (keys.length === 1) await this.storage.put(keys[0], entries[keys[0]]);
    else await this.storage.put(entries);
  }
  // Storage lists contain the values too. Bound the number of chunks
  // materialized at once, even with a full set of language files.
  async *storageKeys(prefix) {
    const limit = 8;
    let startAfter;
    for (;;) {
      const page = await this.storage.list({ prefix, limit, ...(startAfter ? { startAfter } : {}) });
      const last = [...page.keys()].at(-1);
      if (!last || last === startAfter) return;
      yield* page.keys();
      if (page.size !== limit) return;
      startAfter = last;
    }
  }
  /** delete every `card:` key `keep(gen, serial | null for a record)` does not keep — by prefix, so it
   *  finds what no record names */
  async sweepCards(keep, prefix = 'card:') {
    for await (const k of this.storageKeys(prefix)) {
      const [, g, sl] = k.split(':');
      if (!keep(g, sl === undefined ? null : Number(sl))) await this.storage.delete(k);
    }
  }
  /**
   * the KV copy of the held card, for the pages, its size noted beside it (unreadCard); a failure stays
   * `pending` for the alarm. tile#304 r2: the live language files (the language map, r3) go in the SAME
   * put, in the same metadata (see languageKey), and a Card with none is put exactly as before, with no
   * `languages` in it. r3: once it has landed, the map records it as published with this record
   * (`published`), which is how the object knows, within one activation and without reading KV,
   * whether KV carries its map. r4: across activations it is checked against KV (checkKvMap).
   */
  async writeThrough(handle, gen, md, meta) {
    // (a large save hands over the bytes it has, any other the text: utf8Bytes reads text only)
    const bytes = md.bytes ? md.bytes.length : utf8Bytes(md);
    const lang = await this.storage.get(langRecordKey(gen));
    const live = lang && Object.keys(lang.languages || {}).length ? { languages: lang.languages } : {};
    try { await this.env.CARDS.put(cardKey(handle, gen), md.bytes || md, { metadata: { bytes, ...live } }); } catch { await retryLater(this.storage); return 'pending'; }
    const now = await this.storage.get(cardMetaKey(gen));
    if (now && now.serial === meta.serial && now.cache !== 'written') { now.cache = 'written'; await this.storage.put(cardMetaKey(gen), now); }
    if (lang && now && now.serial === meta.serial && unpublished(lang, now)) {
      await this.storage.put(langRecordKey(gen), { ...lang, published: { serial: meta.serial, languages: lang.languages } });
    }
    return 'written';
  }
  /** the main key's put, when KV may not hold the record — or (r3) the language map — the object holds */
  async flushCard(gen) {
    const meta = await this.storage.get(cardMetaKey(gen));
    if (!meta || meta.from === 'unknown' || (await this.read(meta.handle)).gen !== gen) return;
    // (an adopted card's body is KV's own, not yet confirmed: it is never put back to republish a map)
    if (meta.cache !== 'pending' && (meta.from === 'kv' || !unpublished(await this.storage.get(langRecordKey(gen)), meta))) return;
    const held = await this.cardOf(meta.handle, gen);
    await this.writeThrough(meta.handle, gen, held.md, held.meta);
  }
  /**
   * write `md` as the card of `gen`: here first (the write), then KV. A lifetime that ended before or
   * during the write gets `stale_generation`, and nothing of it is kept here; what reached KV is under
   * the dead generation's key, which nothing serves (see genKey). `md`: as keepCard's.
   */
  async commitCard(handle, gen, md, prev, lang, cleanup) {
    const version = await cardVersion(md.bytes || md);
    if ((await this.read(handle)).gen !== gen) return staleWrite(handle);
    // 🔴 r3: KV's ceiling is in BYTES; a card it cannot hold is never acknowledged (callers refuse it
    // first with 413 — this is the last line, so nothing unservable is ever kept here)
    if ((md.bytes ? md.bytes.length : utf8Bytes(md)) > KV_MAX_BYTES) throw new Error('commitCard: a card over the KV byte ceiling reached the commit');
    // tile#304 r2: `lang` (a save that drops tags) is the record's new language state, committed with
    // the body in this one record put; absent, the record keeps the language files it named
    let meta = await this.keepCard(handle, gen, md, version, 'pending', prev && prev.meta, { from: 'object', ...(lang !== undefined ? { lang } : {}) });
    if ((await this.read(handle)).gen !== gen) { await this.sweepCards((g) => g !== gen); return staleWrite(handle); }
    // The content and language map are durable now. Publish only the final
    // main revision, even when removing images takes another storage write.
    let publish = true;
    if (cleanup?.names.length) {
      try {
        ({ md, meta } = await this.clearImages(handle, gen, md, meta, cleanup));
      } catch (error) {
        if (error instanceof EndedDuringWrite) throw error;
        // The sweep and its verification can both fail after the switch.
        // Only this turn can advance the serial. Publish the matching bytes
        // or leave publication to the alarm armed by the content commit.
        cleanup.answer.image_cleanup_skipped = true;
        const held = await this.storage.get(cardMetaKey(gen)).catch(() => null);
        if (held?.serial === meta.serial + 1) {
          md = cleanup.clean;
          meta = held;
          cleanup.removed = cleanup.names;
        } else if (held?.serial !== meta.serial) publish = false;
      }
    }
    const cache = publish ? await this.writeThrough(handle, gen, md, meta) : 'pending';
    const life = await this.read(handle);
    if (life.gen !== gen) return staleWrite(handle);
    // reef#2725 — the commit this write was, in this object's own order: `serial` rises on every write
    // of the generation (keepCard, in the generation's write queue) and `lifetime` at every /end. The
    // version is a hash of the bytes and repeats when a card is reverted; this does not.
    return { version: meta.version, bytes: md.bytes ? md.units : md.length, commit: { gen, lifetime: life.lifetime, serial: meta.serial }, ...(cache === 'pending' ? { cache: 'pending' } : {}) };
  }
  /**
   * save_cards's write. base_version is checked against the card held here (the Worker's check at
   * admission ran on a KV read, before Web Risk's wait). The save is assembled HERE, on the stored
   * assets lane — that is what a save means (assembleSave), and the Worker's assembly was on KV's.
   * If the card held here is not the one the Worker assembled (`from`), the result's destinations must
   * be the ones Web Risk checked, or the save is refused.
   *
   * `stream` (/save-large) is the file sent, still unread: the stored file is read, reduced to what the save
   * needs of it and let go first, so the two are never held together.
   */
  async saveCard({ handle, gen, markdown, stream, size, base, from, dests, destKey, destBase, check, snapshot, create, deferMiss, removeLanguages = [] }) {
    if ((await this.read(handle)).gen !== gen) return { status: 409, body: staleWrite(handle) };
    let cur;
    try { cur = await this.heldCard(handle, gen, check && create && deferMiss); }
    catch (error) { return failedSource(error); }
    // r5/r6: `create: true` is the caller's word that this handle has never had a card — the one thing
    // besides a positive read that lets a write past an UNKNOWN (a miss is not proof). 🔴 r6 (codex r5
    // P1): it can never erase a card. It is refused, as a conflict naming the card, when
    //   · the object holds one (written here, adopted, or settled);
    //   · the Worker's own read saw one (`from`) — a positive answer anywhere vetoes a create;
    //   · this object's OWN KV read, made here in this queue slot, finds one — which is adopted.
    // Only when all three find nothing is the card written, in this same slot (no write between).
    if (create === true) {
      const exists = (current) => ({ status: 409, body: { conflict: true, expected: null, current,
        why: 'This handle already has a card, so this is not a create. Read it and save with its version.' } });
      if (cur && !cur.unknown) return exists(cur.version);
      if (from != null) return exists(from);
      const { md: seen } = await liveCard(this.env.CARDS, handle, { gen });
      if (seen != null) return exists((await this.adoptCard(handle, gen, seen, cur ? cur.meta : null)).version);
      cur = null;
    }
    if (cur && cur.unsettled) return { status: 409, body: windowRefusal(cur.unsettled, 'Nothing was saved') };
    if (base != null && base !== '') {
      const conflict = cur == null
        ? { conflict: true, expected: String(base), current: null, why: 'There is no card at this handle, so the version you read is not of this card.' }
        : await checkBaseVersion(base, cur.md, cur.version);
      if (conflict) return { status: 409, body: conflict };
    }
    const largePrevious = !check && cur && exceedsCleanupLimit(cur.md);
    // A streamed save releases the stored markdown before reading the draft.
    const storedTags = check && snapshot && cur ? languagesOf(cur.md).files : [];
    const moved = (cur ? cur.version : null) !== from;
    let made;
    if (stream) {
      let stored = cur ? storedPart(cur.md) : null;
      if (cur) cur = { version: cur.version, meta: cur.meta };
      made = await assembleArriving(stream, size, stored, { base: check || moved ? destBase : null });
      stored = null;
      if (made.fieldError) return { status: 400, body: { error: made.fieldError } };
      if (made.badLocales) return { status: 422, body: made.badLocales };
    } else made = assembleSave(markdown, cur && cur.md);
    const { md, orphans, advice, diff, carried } = made;
    const bytes = stream ? made.bytes : utf8Bytes(md);
    if (bytes > KV_MAX_BYTES) {
      // reef#2725: when an embed's HTML is why, say which one — "the card is too big" sends the author
      // looking at their pictures
      const named = stream ? made.named : embedsOverCeiling(parseCard(md), bytes, KV_MAX_BYTES);
      return { status: 413, body: { error: [`That would make the card ${bytes} bytes; the store's ceiling is ${KV_MAX_BYTES}.`, ...named].join(' ') } };
    }
    const wouldChange = !cur || (stream ? await cardVersion(md.bytes) !== cur.version : md !== cur.md);
    // A language write can land after admission without changing the main version.
    // Compare the caller's exact set again here, in the same turn as the map change.
    const map = cur ? await this.storage.get(langRecordKey(gen)) : null;
    const held = Object.keys((map && map.languages) || {});
    const allowed = (stream ? made.languages : languagesOf(md)).files;
    const removed = held.filter((t) => !allowed.includes(t));
    if (!check) {
      const refusal = removalRefusal(removed, removeLanguages);
      if (refusal) return { status: 409, body: refusal };
    }
    const removal = removed.length ? { languages_removed: removed } : {};
    // Admission never authorizes clearing. Only dry runs need a preliminary
    // orphan report. A bad language file cannot authorize reporting orphans.
    if (check && snapshot && orphans.length && held.length > removed.length) {
      try {
        const used = await this.assetUse(gen, null, map, removed);
        for (let i = orphans.length - 1; i >= 0; i--) if (used.has(orphans[i])) orphans.splice(i, 1);
      } catch { orphans.length = 0; }
    }
    // r3 (codex r2 P2): the Worker's preliminary check — the lock, the size, the structural answer a
    // dry run gives — is THIS, against the held card, so a current base_version is never vetoed by a
    // stale KV read. First contact may adopt the existing file. A check never commits the draft.
    if (check) {
      const version = cur?.version ?? null;
      return { status: 200, body: {
        checked: true, version, wouldChange, diff, orphans, advice, carried, ...removal,
        ...(snapshot ? { versions: await this.saveVersions(gen, version, storedTags, map) } : {}),
        ...(stream ? await linksChecked(made.links) : {}),
      } };
    }
    if (moved) {
      const now = stream ? made.links.destinations : cardDestinations(md, { base: destBase });
      if (stream ? await linkKey(now) !== destKey : now.length !== dests.length || now.some((u) => !dests.includes(u))) {
        return { status: 409, body: { conflict: true, expected: from, current: cur ? cur.version : null,
          why: 'The card changed while this save was being checked, and the change alters what it links to. Read the card again and save.' } };
      }
    }
    // tile#304 r2: removing a language is part of THIS commit: the language map written with the record
    // that holds the new main file (r3: in the same storage put) names the language files that stay, and
    // owes KV the deletion of the ones that go. From the moment KV holds that record no visitor can be
    // served a removed file, whether its deletion has settled or not (see languageKey).
    const lang = removed.length ? changeLanguages(langState(map), Object.fromEntries(removed.map((t) => [t, null]))) : undefined;
    const skip = largePrevious || (stream ? bytes > IMAGE_CLEANUP_BYTES : exceedsCleanupLimit(md));
    const cleanup = skip ? skippedCleanup(orphans)
      : carried ? await this.planImages(gen, md, map, { cur, removed, orphans }) : emptyCleanup();
    const res = await this.commitCard(handle, gen, md, cur, lang, cleanup);
    if (res.conflict) return { status: 409, body: res };
    // the removed files' slots here, then their KV keys. A KV deletion that fails is not `cache:
    // 'pending'`: what visitors are served is already what this save says, and the alarm retries it.
    if (removed.length) {
      await this.tidyLanguages(gen);
      await this.dropOwed(gen);
    }
    const cleared = new Set(cleanup.removed ?? cleanup.answer.images_cleared);
    return { status: 200, body: { ...res, created: !cur, wouldChange, diff,
      orphans: orphans.filter((id) => !cleared.has(id)), advice, carried: carried - cleared.size,
      ...removal, ...cleanup.answer } };
  }

  // ── tile#304: the Card's language files, held here, named by the language map ──────────────────
  //
  // r3 (review r2 #2): the language map `languages:<gen>` is the ONE place that says which language
  // files exist. It is its own key, NOT a field of the main record `card:<gen>`: the Worker before this
  // PR rewrites that record whole on every save (keepCard) and never reads, lists or deletes a key
  // outside `card:`, so a rollback to it cannot lose the map. It exists once the generation has had a
  // language file (a Card that never had one has no such key, and every other key exactly as before):
  //   languages { <tag>: <rev> }   the live language files — the only truth there is about them
  //   owed      [[<tag>, <rev>]…]  KV keys of files no longer live, whose deletion KV still owes
  //   langSeq   <n>                how many language writes this generation has had (the order a PUT's
  //                                `commit.serial` answers; a rev itself is random, see languageKey)
  //   published { serial, languages } | null  the map KV's main key was last put with, and the record
  //                                (its serial) that put was of. The map is UNPUBLISHED (unpublished())
  //                                while either differs from now — a change of the map, a main write,
  //                                or a save by an older Worker (it raises the serial and puts the
  //                                main key without metadata) — and the object then republishes it.
  //                                🔴 r4: a claim about KV, and an older cardtile worker can falsify it
  //                                WITHOUT touching it (its alarm puts the main key without metadata at
  //                                the same serial). So it is trusted only within one activation, where
  //                                no older worker runs beside this one: flushCard (is the main key owed
  //                                again?), dropOwed (may owed keys go?) and owesKv read it. An instance
  //                                compares it with KV once, when it starts (checkKvMap), and clears it
  //                                on any difference.
  // KV's copy is the main key's metadata `{ languages }`, in the same put as the main body
  // (writeThrough). Each live file is a record `card:<gen>@<tag>@<rev>` and its chunks (langSlot): a
  // fresh slot per rev, written BEFORE the map names it — so the file the map names is always whole
  // here, and a slot it does not name (a write that died before its commit, a removed or superseded
  // file, a round-1 slot without a rev) is debris, swept by tidyLanguages.
  //
  // Every change is: the slot (a PUT), then THE commit — one put of the map (a save that drops a tag:
  // of the map and the main record together) — then KV in three steps (publish): the bodies of live
  // files, then the main key with the map, then — only once KV holds that — the deletion of owed keys.
  // Each step that fails is retried by the alarm in the same order. Whatever KV holds at any moment, a
  // visitor is served a language body only through a main key whose metadata names its rev, and a rev
  // key's bytes never change, so the language body and the main body served together are always a pair
  // this object committed together; a named key that is missing (its put not landed yet) is the main file.

  /** the language map of `gen`, as a fresh mutable value (empty when the generation never had one) */
  async langMap(gen) { return langState(await this.storage.get(langRecordKey(gen))); }
  // Read only revision metadata in the same queue turn as the check. Include
  // hidden files in the map as well as empty slots in the stored main file.
  async saveVersions(gen, main, tags, map) {
    const languages = Object.fromEntries(tags.map((tag) => [tag, null]));
    for (const [tag, rev] of Object.entries(map?.languages ?? {})) {
      const meta = await this.storage.get(cardMetaKey(langSlot(gen, tag, rev)));
      if (!meta?.version) throw new Error('Missing language file version');
      languages[tag] = meta.version;
    }
    return { main, languages };
  }
  async *fileChunks(slot, meta) {
    for (let i = 0; i < meta.n; i++) {
      const part = await this.storage.get(cardChunkKey(slot, meta.serial, i));
      if (typeof part !== 'string') throw new Error(`card:${slot} is missing a chunk`);
      yield part;
    }
  }
  /** Read the live file, or compare it with a PUT without collecting any markers. */
  async langOf(gen, tag, map, compareTo) {
    const held = map !== undefined ? map : await this.storage.get(langRecordKey(gen));
    const rev = held && held.languages && held.languages[tag];
    if (!rev) return null;
    const slot = langSlot(gen, tag, rev);
    const meta = await this.storage.get(cardMetaKey(slot));
    if (!meta) throw new Error(`card:${slot} is named by the language map and is not held`);
    // Equality is required even for dry runs and oversized files. Only
    // the optional plan reads picture fields from the held map.
    if (compareTo != null) {
      if (!meta.version || !meta.n) throw new Error('incomplete language revision');
      let offset = 0, same = true;
      for await (const part of this.fileChunks(slot, meta)) {
        if (!compareTo.startsWith(part, offset)) same = false;
        offset += part.length;
      }
      return { same: same && offset === compareTo.length, version: meta.version };
    }
    const parts = [];
    for await (const part of this.fileChunks(slot, meta)) parts.push(part);
    return { md: parts.join(''), version: meta.version, rev, meta };
  }
  /**
   * THE commit of a language change: one put of the language map, changed by `changes` ({ tag: rev |
   * null }; a replaced or removed rev joins `owed`), `langSeq` raised to `seq`. It is unpublished from
   * here until KV holds it (see above). An ended lifetime gets EndedDuringWrite, and if it ended while
   * the put was on its way, that generation's keys are swept again here.
   */
  async nameLanguages(handle, gen, changes, seq) {
    if (!(await this.storage.get(cardMetaKey(gen))) || (await this.read(handle)).gen !== gen) throw new EndedDuringWrite();
    const state = changeLanguages(await this.langMap(gen), changes);
    if (seq != null) state.langSeq = Math.max(state.langSeq, seq);
    await this.commitPending({ [langRecordKey(gen)]: state });
    if ((await this.read(handle)).gen !== gen) {
      await this.sweepCards((g) => g !== gen && !g.startsWith(`${gen}@`));
      await this.storage.delete(langRecordKey(gen));
      throw new EndedDuringWrite();
    }
    return state;
  }
  /** delete every language slot of `gen` the language map does not name (debris: see above) */
  async tidyLanguages(gen) {
    const live = (await this.langMap(gen)).languages;
    for await (const k of this.storageKeys(`card:${gen}@`)) {
      const [, tag, rev] = k.split(':')[1].split('@');
      if (!(rev && live[tag] === rev)) await this.storage.delete(k);
    }
  }
  /** KV's copy of one live language file, under its rev's key; a failure stays `pending` for the alarm */
  async langWriteThrough(handle, gen, tag, rev, md) {
    try { await this.env.CARDS.put(languageKey(handle, gen, tag, rev), md); } catch { await retryLater(this.storage); return 'pending'; }
    const slot = langSlot(gen, tag, rev), now = await this.storage.get(cardMetaKey(slot));
    if (now && now.cache !== 'written') { now.cache = 'written'; await this.storage.put(cardMetaKey(slot), now); }
    return 'written';
  }
  /** step 1 (and the alarm's): the body of every live file KV does not hold yet */
  async flushLanguages(gen) {
    const record = await this.storage.get(cardMetaKey(gen));
    let map = await this.storage.get(langRecordKey(gen));
    if (!record || !map || (await this.read(record.handle)).gen !== gen) return;
    map = await this.checkKvMap(gen, record, map, false); // r4: an instance's first look at KV's map
    for (const [tag, rev] of Object.entries(map.languages || {})) {
      const meta = await this.storage.get(cardMetaKey(langSlot(gen, tag, rev)));
      if (!meta || meta.cache === 'written') continue;
      const file = await this.langOf(gen, tag, map);
      await this.langWriteThrough(record.handle, gen, tag, rev, file.md);
    }
  }
  /**
   * step 3 (and the alarm's): delete the owed keys — only once KV holds the current main record with
   * the current map (`cache: 'written'`, and the map published with it). Every owed rev was unnamed by
   * a map at or before the current one, and a rev is never named again, so from then on nothing in KV
   * names them. Until then the main key KV holds may still name one, and its body is the half of a
   * pair a visitor is being served.
   */
  async dropOwed(gen) {
    const map = await this.storage.get(langRecordKey(gen));
    if (!map || !map.owed || !map.owed.length) return 'written';
    const record = await this.storage.get(cardMetaKey(gen));
    if (!record || record.cache !== 'written' || unpublished(map, record) || (await this.read(record.handle)).gen !== gen) return 'pending';
    const left = [];
    for (const [tag, rev] of map.owed) {
      try { await this.env.CARDS.delete(languageKey(record.handle, gen, tag, rev)); } catch { left.push([tag, rev]); }
    }
    if (!left.length) { await this.storage.put(langRecordKey(gen), { ...map, owed: left }); return 'written'; }
    await this.commitPending({ [langRecordKey(gen)]: { ...map, owed: left } });
    return 'pending';
  }
  /**
   * does KV still owe the object anything of `gen` — the main record, the language map, a live body, an
   * owed deletion? `check` (wake, r4): first compare KV's copy of the map with the object's (checkKvMap)
   */
  async owesKv(gen, check = false) {
    const record = await this.storage.get(cardMetaKey(gen));
    if (!record) return false;
    if (record.cache === 'pending' && !check) return true;
    let map = await this.storage.get(langRecordKey(gen));
    if (check && map) map = await this.checkKvMap(gen, record, map, true); // r5: before the pending answer
    if (record.cache === 'pending') return true;
    if (!map) return false;
    if ((map.owed || []).length || (record.from !== 'kv' && unpublished(map, record))) return true;
    for (const [tag, rev] of Object.entries(map.languages || {})) {
      const meta = await this.storage.get(cardMetaKey(langSlot(gen, tag, rev)));
      if (!meta || meta.cache !== 'written') return true;
    }
    return false;
  }
  /** steps 1–3 after a language change; 'pending' when any of them is still owed to KV */
  async publish(gen) {
    await this.flushLanguages(gen);
    await this.flushCard(gen);
    const dropped = await this.dropOwed(gen);
    return dropped === 'pending' || (await this.owesKv(gen)) ? 'pending' : 'written';
  }

  /**
   * a language file's write (PUT) or removal (DELETE), against the main file and the language file
   * held here, in the lifetime's write queue — so a save that drops the language from `locales:` and
   * a write of that language can never interleave. The Worker has already checked the tag's form, the
   * file's frontmatter keys and its links; what needs the held main file is checked here:
   *   cards_language_no_card     no main file (404)          · window refusal while it is adopted (409)
   *   cards_language_not_listed  the main file does not list the tag (409; a removal skips this)
   *   cards_language_is_main     the tag is the main file's own `lang:` (409)
   *   base / If-Version          against THIS file's version (409 conflict, nothing written)
   *   cards_language_missing     a removal of a file there is not (404)
   */
  async languageWrite(body, gen = body.gen) {
    const { handle, tag, kind, base, create, check, snapshot, ifVersion } = body;
    if ((await this.read(handle)).gen !== gen) return { status: 409, body: staleWrite(handle) };
    // Release the queued JSON string before loading the main file, even
    // when serialization adds a newline and produces a different string.
    let md = kind === 'put' ? storedLanguageFile(body.markdown) : null;
    body.markdown = null;
    let main, map, cur;
    try {
      main = await this.heldCard(handle, gen);
      if (main && !main.unknown && !main.unsettled) {
        map = await this.langMap(gen);
        cur = await this.langOf(gen, tag, map, md);
      }
    } catch (error) {
      if (kind === 'delete') throw error;
      return failedSource(error);
    }
    if (!main || main.unknown) {
      return { status: 404, body: { error: 'cards_language_no_card', why: `There is no card at "${handle}", so it has no languages. Save the main file first.` } };
    }
    if (main.unsettled) return { status: 409, body: windowRefusal(main.unsettled, kind === 'put' ? 'Nothing was saved' : 'Nothing was deleted') };
    if (kind === 'delete') {
      if (!cur) return { status: 404, body: { error: 'cards_language_missing', lang: tag, why: `"${handle}" has no ${tag} file.` } };
      if (ifVersion != null && ifVersion.trim() !== cur.version) {
        return { status: 409, body: { conflict: true, expected: ifVersion.trim(), current: cur.version, why: `The ${tag} file changed after you read it. Nothing was deleted.` } };
      }
      await this.nameLanguages(handle, gen, { [tag]: null });
      await this.tidyLanguages(gen);
      const cache = await this.publish(gen);
      return { status: 200, body: { handle, lang: tag, deleted: true, ...(cache === 'pending' ? { cache } : {}) } };
    }
    const { listed, main: mainLang, files } = languagesOf(main.md);
    if (tag === mainLang) {
      return { status: 409, body: { error: 'cards_language_is_main', lang: tag, why: `${tag} is the main language. Read the main file and merge any changes into it using its version.` } };
    }
    if (!listed.includes(tag)) {
      return { status: 409, body: { error: 'cards_language_not_listed', lang: tag, locales: listed,
        why: `The main file does not list ${tag} in \`locales:\`. Add it there first, then save this file. Nothing was saved.` } };
    }
    // Admission and commit both run here. A first save can win between them.
    const hasBase = !!base?.trim();
    if (cur && (create || !hasBase)) {
      return { status: 409, body: {
        error: create ? 'cards_language_exists' : 'cards_language_base_required',
        lang: tag, conflict: true, expected: null, current: cur.version,
        why: `The ${tag} file already exists. Read it, merge your changes and send its version as \`base_version\`.`,
      } };
    }
    if (hasBase) {
      const conflict = cur == null
        ? { conflict: true, expected: String(base), current: null, why: `There is no ${tag} file yet, so the version you read is not of this file.` }
        : await checkBaseVersion(base, null, cur.version);
      if (conflict) return { status: 409, body: conflict };
    }
    const bytes = utf8Bytes(md);
    if (bytes > KV_MAX_BYTES) return { status: 413, body: { error: `That would make the ${tag} file ${bytes} bytes; the store's ceiling is ${KV_MAX_BYTES}.` } };
    const wouldChange = !cur?.same;
    if (check) return { status: 200, body: {
      checked: true, version: cur?.version ?? null, wouldChange,
      ...(snapshot ? { versions: await this.saveVersions(gen, main.version, files, map) } : {}),
    } };
    // Hash before allocating the shared image rewrite.
    const version = await cardVersion(md);
    const created = !cur, units = md.length;
    const cleanup = exceedsCleanupLimit(main.md) || exceedsCleanupLimit(md) ? skippedCleanup()
      : await this.planImages(gen, main.md, map, { tag, next: md });
    // Publication reads the committed files from storage. Only the main
    // serial is needed for cleanup, even if its second write fails.
    const mainMeta = main.meta;
    main = cur = null;
    // a new rev, in a fresh slot; the map names it only once it is whole here. Never one the map
    // names or owes (48 random bits make that a formality; the check makes it a rule)
    const seq = map.langSeq + 1;
    const taken = new Set([...Object.values(map.languages), ...map.owed.map(([, r]) => r)]);
    let rev = newRev();
    while (taken.has(rev)) rev = newRev();
    // Keep every language slot in storedLanguageFile form. The chunked
    // languageMarkers reader relies on its line breaks and indentation.
    await this.keepCard(handle, gen, md, version, 'pending', null, { from: 'object', tag, rev }, langSlot(gen, tag, rev));
    md = null;
    await this.nameLanguages(handle, gen, { [tag]: rev }, seq);
    try {
      await this.clearImages(handle, gen, null, mainMeta, cleanup);
    } catch (error) {
      if (error instanceof EndedDuringWrite) throw error;
      // The language map already names this revision. If even verification
      // failed, publish from storage without claiming either image outcome.
      cleanup.answer.image_cleanup_skipped = true;
    }
    cleanup.clean = null;
    await this.tidyLanguages(gen);
    const cache = await this.publish(gen);
    const life = await this.read(handle);
    if (life.gen !== gen) return { status: 409, body: staleWrite(handle) };
    // where this write stands among the handle's commits: ordered by (lifetime, serial), and a language
    // file's `serial` is its rev, which rises at every language write of the lifetime
    return { status: 200, body: { handle, lang: tag, version, bytes: units, created, wouldChange, ...cleanup.answer,
      commit: { gen, lifetime: life.lifetime, serial: seq }, ...(cache === 'pending' ? { cache } : {}) } };
  }
  /**
   * 🔴 tile#304 r3 (review r2 #2): the operator's republish (POST /_api/card/<handle>/lang). The main
   * key is put again with the language map the object holds — the KV metadata an older Worker's save
   * dropped (a rollback) — whether or not the object thinks KV already has it, and the rest of what
   * KV owes is paid with it (publish). Idempotent: it changes nothing the object holds, and a repeat
   * puts the same bytes and metadata. Marked pending first, with its alarm (commitPending), so a KV
   * failure or a crash here is retried like any write. A Card the object does not hold is refused as
   * a language write is (no card: 404; just taken over from KV: 409, retry).
   */
  async republish({ handle, gen }) {
    if ((await this.read(handle)).gen !== gen) return { status: 409, body: staleWrite(handle) };
    const main = await this.heldCard(handle, gen);
    if (!main || main.unknown) {
      return { status: 404, body: { error: 'cards_language_no_card', why: `There is no card at "${handle}", so it has no languages to republish.` } };
    }
    if (main.unsettled) return { status: 409, body: windowRefusal(main.unsettled, 'Nothing was republished') };
    await this.commitPending({ [cardMetaKey(gen)]: { ...main.meta, cache: 'pending' } });
    const cache = await this.publish(gen);
    if ((await this.read(handle)).gen !== gen) return { status: 409, body: staleWrite(handle) };
    return { status: 200, body: { handle, republished: true, languages: Object.keys((await this.langMap(gen)).languages), ...(cache === 'pending' ? { cache } : {}) } };
  }
  /**
   * 🔴 tile#304 r3 (review r2 #3): every API read that combines the main file and a language file —
   * GET …/lang/<tag> and its manifest, …/lang/<tag>/full, and the main GET of a Card with `locales:`
   * (its `languages` and its manifest's `referenced`) — is answered HERE, from ONE snapshot of what
   * the object holds, in its write queue: never the main file from KV with a language file from here.
   * (r2 read the main file from KV, which a pending write-through can leave behind the object.) The
   * save's orphans are counted in saveCard, on the same held state. Reads only: no adoption, no flush,
   * no write. A generation whose main file this object does not hold (never written through it) has
   * no language file: `{ held: false }`, and the Worker answers from KV (readLanguage, the main GET).
   *   tag absent  the main GET's answer (mainAnswer)
   *   tag         that file: the refusals (languageRefusal), cards_language_missing, the file with the
   *               main file's manifest, or with `full` the complete file (`raw`)
   */
  async languageRead({ handle, gen, tag, full }) {
    if ((await this.read(handle)).gen !== gen) return { status: 409, body: staleWrite(handle) };
    const record = await this.storage.get(cardMetaKey(gen));
    if (!record || record.from === 'unknown') return { status: 200, body: { held: false } };
    const main = await this.cardOf(handle, gen);
    const map = await this.langMap(gen);
    if (tag == null) {
      const { listed, files } = languagesOf(main.md);
      const languages = {}, alsoUsed = new Set();
      for (const t of files) {
        const file = await this.langOf(gen, t, map);
        languages[t] = file ? file.version : null;
        // r2 (review r1 #1): an asset only a language file uses is `referenced` too
        if (file) for (const id of referencedAssets(thinCard(file.md))) alsoUsed.add(id);
      }
      // …and the commit that file is, from the record it was read under: the main GET states the file and
      // its place among the handle's commits from this one snapshot (as `held` answers it for a card it holds)
      const ordered = main.meta.from === 'object' || main.meta.from === 'kv-settled';
      const commit = ordered ? { gen, lifetime: (await this.read(handle)).lifetime, serial: main.meta.serial } : null;
      return { status: 200, body: { ...mainAnswer(handle, main.md, main.version, listed, languages, alsoUsed), commit } };
    }
    const refused = languageRefusal(tag, main.md);
    if (refused) return { status: 404, body: refused };
    const file = await this.langOf(gen, tag, map);
    if (!file) return { status: 404, body: languageMissing(handle, tag) };
    // the file with the main file's assets lane: what `/full` hands over, and what the manifest is read
    // against. r2: an asset is `referenced` when ANY current file of the Card refers to it
    const withAssets = serializeCard({ ...parseCard(file.md), assets: parseCard(main.md).assets });
    if (full) return { status: 200, raw: withAssets };
    const used = await this.assetUse(gen, main.md, map);
    return { status: 200, body: { handle, lang: tag, version: file.version, markdown: thinCard(file.md), assets: assetManifest(withAssets, new Set(used.keys())), total_bytes: file.md.length } };
  }
  // Unchanged files occur on both sides of the difference. Their uses
  // only veto removal. Read the held map, including unlisted revisions.
  async planImages(gen, md, map, { cur, removed = [], tag, next, orphans }) {
    const plan = emptyCleanup();
    try {
      // A stream released the old text before assembly. Re-read only
      // its bounded, pinned serial, and only after both size checks.
      let previous = new Set();
      if (cur) {
        let old = cur.md;
        if (old == null) {
          old = '';
          for await (const part of this.fileChunks(gen, cur.meta)) old += part;
        }
        previous = previousImages(old);
        if (!previous) throw new Error('incomplete previous file');
      }
      const text = md.bytes ? new TextDecoder('utf-8', { ignoreBOM: true }).decode(md.bytes) : md;
      const lane = imageLane(text, md.bytes);
      if (!lane.rows.size) return plan;
      const after = lane.used;
      if (tag) for (const id of await languageImages([next], lane.assets)) after.add(id);
      for (const other of Object.keys(map?.languages || {})) {
        const slot = langSlot(gen, other, map.languages[other]);
        const meta = await this.storage.get(cardMetaKey(slot));
        if (!meta?.version || !meta.n) throw new Error('missing language revision');
        if (meta.n > IMAGE_CLEANUP_BYTES / CardLifetime.CHUNK_UNITS) return skippedCleanup(orphans);
        // The old revision of the replaced language can nominate names
        // just like a language removed by a main save.
        const target = other === tag || removed.includes(other) ? previous : after;
        for (const id of await languageImages(this.fileChunks(slot, meta), lane.assets)) target.add(id);
      }
      if (orphans) {
        for (let i = orphans.length - 1; i >= 0; i--) if (after.has(orphans[i])) orphans.splice(i, 1);
      }
      const names = new Set([...previous].filter((id) => lane.rows.has(id) && !after.has(id)));
      if (names.size) {
        // Keep only bytes across the content commit, never the decoded
        // main file or a closure holding its index and asset cache.
        plan.clean = lane.without(names);
        plan.names = [...names].sort();
      }
    } catch {
      return skippedCleanup(orphans);
    }
    return plan;
  }

  // Still in the same generation's write turn, after the content commit.
  // All images share one lane, so removal succeeds or fails as a batch.
  async clearImages(handle, gen, md, meta, plan) {
    if (!plan.names.length) return { md, meta };
    const clean = plan.clean;
    let version;
    try {
      version = await cardVersion(clean.bytes || clean);
      if ((await this.read(handle)).gen !== gen) throw new EndedDuringWrite();
      meta = await this.keepCard(handle, gen, clean, version, 'pending', meta);
    } catch (error) {
      if (error instanceof EndedDuringWrite) throw error;
      // A sweep can fail after the record switched. Never publish an older
      // revision over a committed removal or give the caller a stale base.
      const held = await this.storage.get(cardMetaKey(gen));
      if (!held || (await this.read(handle)).gen !== gen) throw new EndedDuringWrite();
      if (held.serial === meta.serial) {
        plan.answer.images_not_removed = plan.names;
        return { md, meta };
      }
      if (held.version !== version) throw error;
      meta = held;
    }
    plan.answer.images_cleared = plan.names;
    return { md: clean, meta };
  }
  /**
   * which current files of the Card refer to each asset id: id → ['main', <tag>…] (main first, then
   * the live language files in the map's order), by the same scan as the main file's
   * (referencedAssets). `mainMd` null leaves the main file out; `except` leaves out tags going away.
   */
  async assetUse(gen, mainMd, map, except = []) {
    const used = new Map();
    const add = (file, md) => {
      for (const id of referencedAssets(thinCard(md))) { if (!used.has(id)) used.set(id, []); if (!used.get(id).includes(file)) used.get(id).push(file); }
    };
    if (mainMd != null) add('main', mainMd);
    for (const tag of Object.keys((map && map.languages) || {})) {
      if (except.includes(tag)) continue;
      add(tag, (await this.langOf(gen, tag, map)).md);
    }
    return used;
  }
  /**
   * put_asset, delete_asset and the fenced delete, against the card held here: every check against
   * it, then the write, with no other write of this card between them.
   *
   * 🔴 The fenced delete (tile#209, reef#2600 door 3) refuses unless the card held here is still at
   * `ifVersion`, the version the caller read. The version covers the asset bytes (it is the full
   * markdown's), so a same-id replacement after that read moves it. Every answer it gives carries
   * `fence: "if-version"`: reef reads a 404 without it as "this Worker has no fenced route".
   */
  async assetWrite({ handle, gen, kind, id, b64, mime, ifVersion }) {
    const fence = kind === 'fenced' ? { fence: 'if-version' } : {};
    if ((await this.read(handle)).gen !== gen) return { status: 409, body: { ...staleWrite(handle), ...fence } };
    const cur = await this.heldCard(handle, gen);
    if (!cur) return { status: 404, body: { error: `No card at "${handle}".`, ...fence } };
    // 🔴 r4/r5 (codex r3, r4): uniformly, no write on an adopted or unknown card — see heldCard
    if (cur.unsettled && kind !== 'put') return { status: 409, body: { ...windowRefusal(cur.unsettled, 'Nothing was deleted'), ...fence } };
    if (cur.unsettled && kind === 'put') {
      if (!b64) return { status: 400, body: { error: 'put_asset needs `base64`.' } };
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return { status: 400, body: { error: '`base64` is not base64.' } };
      return { status: 409, body: windowRefusal(cur.unsettled, 'Nothing was stored') };
    }
    if (kind === 'fenced') {
      const conflict = await checkBaseVersion(ifVersion, cur.md);
      if (conflict) return { status: 409, body: { ...conflict, why: `${conflict.why} Nothing was deleted.`, ...fence } };
    }
    const model = parseCard(cur.md);
    if (kind === 'put') {
      // the caller's input, checked after the card as it always was (a missing card is a 404 first)
      if (!b64) return { status: 400, body: { error: 'put_asset needs `base64`.' } };
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return { status: 400, body: { error: '`base64` is not base64.' } };
      // putting an id the lane already holds rewrites that line's bytes, not its marker spelling
      model.assets = mergeAssets(model.assets, { [id]: { mime: mime.toLowerCase(), b64 } });
      const md = serializeCard(model);
      const bytes = utf8Bytes(md);
      if (bytes > KV_MAX_BYTES) {
        return { status: 413, body: { error: `That would make the card ${bytes} bytes; the store's ceiling is ${KV_MAX_BYTES}.` } };
      }
      const res = await this.commitCard(handle, gen, md, cur);
      if (res.conflict) return { status: 409, body: res };
      return { status: 200, body: { handle, id, bytes: Math.floor(b64.replace(/=+$/, '').length * 3 / 4), version: res.version } };
    }
    // 🔴 Refuse while referenced. Deleting an asset a cell still points at does not error anywhere
    // — `resolveAsset` returns '' for an unresolvable ref, so the picture just silently becomes a
    // blank box on someone's live page. That is precisely the class of failure whose feedback
    // arrives too late to connect to the action that caused it.
    // tile#304 r2 (review r1 #1): referenced by ANY current file of the Card — the main file or a live
    // language file, which shares this one assets lane. A Card with language files is told which
    // (`used_by`: 'main' and tags); one without is answered exactly as before.
    const map = await this.storage.get(langRecordKey(gen));
    const live = Object.keys((map && map.languages) || {});
    const used = await this.assetUse(gen, cur.md, map);
    if (used.has(id)) {
      const by = used.get(id);
      return { status: 409, body: !live.length ? {
        error: `"${id}" is still used by this card. Remove the reference first, then delete the asset.`,
        referenced: true, ...fence,
      } : {
        error: `"${id}" is still used by this card's ${by.map((f) => (f === 'main' ? 'main file' : `${f} file`)).join(' and ')}. Remove the reference${by.length > 1 ? 's' : ''} first, then delete the asset.`,
        referenced: true, used_by: by, ...fence,
      } };
    }
    if (!(id in model.assets)) return { status: 404, body: { error: `No asset "${id}" on "${handle}".`, ...fence } };
    delete model.assets[id];
    const res = await this.commitCard(handle, gen, serializeCard(model), cur);
    if (res.conflict) return { status: 409, body: { ...res, ...fence } };
    return { status: 200, body: { handle, id, deleted: true, version: res.version, ...(kind === 'fenced' ? { checked_version: ifVersion } : {}) } };
  }
}

/** a write whose lifetime ended while it was writing: answered `stale_generation`, nothing of it kept */
class EndedDuringWrite extends Error {}
/**
 * the refusal of a write on a card the object adopted from KV and has not settled (r3/r4). Not a
 * `conflict` (reef reads that as "the card moved"): an `error` with `retry` and when.
 */
const windowRefusal = (seconds, nothing) => ({
  error: `This card was only just taken over from the store, and its contents cannot be confirmed for another ${seconds} s. ${nothing}; try again then.`,
  retry: true, retry_after_seconds: seconds,
});
/** the header that carries a /save-large's fields, percent-encoded JSON (its body is the file) */
const SAVE_FIELDS = 'x-cards-save';
/** a check's links for the Worker: as many destinations as it can ask Web Risk about and one more, how many there are, and the set's key */
const linksChecked = async ({ destinations, refused }) => ({
  dests: destinations.slice(0, MAX_URLS + 1), destCount: destinations.length, destKey: await linkKey(destinations), refused,
});
/** how many lines of a piece of a file start a tile (size-tier.mjs's index counts exactly; this only picks the way to save) */
const tileLines = (text) => (text.match(/^- \[.\]/gm) || []).length;
/** where to cut UTF-8 into pieces of at most `size` bytes with no character split: the offsets, 0 and the end included */
const textCuts = (bytes, size) => {
  const cuts = [0];
  for (let a = size; a < bytes.length; a += size) {
    while ((bytes[a] & 0xc0) === 0x80) a--;
    cuts.push(a);
  }
  return [...cuts, bytes.length];
};
function failedSource(error) {
  if (error instanceof EndedDuringWrite) throw error;
  return { status: 500, body: { ...storeFailure, image_cleanup_skipped: true } };
}
// utf8Bytes can substitute code units below one third of the KV limit.
// The cleanup boundary needs exact bytes even there.
const exceedsCleanupLimit = (text) => text.length > IMAGE_CLEANUP_BYTES
  || (text.length * 3 > IMAGE_CLEANUP_BYTES && utf8Length(text) > IMAGE_CLEANUP_BYTES);
function skippedCleanup(orphans) {
  if (orphans) orphans.length = 0; // language uses have not been ruled out
  const plan = emptyCleanup();
  plan.answer.image_cleanup_skipped = true;
  return plan;
}
const emptyCleanup = () => ({ names: [], answer: { images_cleared: [], images_not_removed: [] } });
const cardMetaKey = (gen) => `card:${gen}`;
const cardChunkKey = (gen, serial, i) => `card:${gen}:${serial}:${i}`;
/** tile#304: a language file's storage slot in CardLifetime (r2: one per rev), used where the main file's slot is its gen */
const langSlot = (gen, tag, rev) => `${gen}@${tag}@${rev}`;
/** tile#304 r3: a generation's language map in CardLifetime — its own key, never a field of `card:<gen>` (see the language section) */
const langRecordKey = (gen) => `languages:${gen}`;
/**
 * the language map as a fresh, mutable value: `{ languages, owed, langSeq, published }`, empty for a
 * generation that never had one
 */
const langState = (map) => ({
  languages: { ...((map && map.languages) || {}) },
  owed: [...((map && map.owed) || [])],
  langSeq: (map && map.langSeq) || 0,
  published: (map && map.published) || null,
});
/** r3: is `map` not (yet) what KV's main key carries — changed since its last put, or that put was of an earlier record? */
const unpublished = (map, record) => !!map && !!record
  && !(map.published && map.published.serial === record.serial && sameRevs(map.published.languages, map.languages));
/** apply `{ tag: rev | null }` to a language state: a rev that stops being live is owed to KV */
function changeLanguages(state, changes) {
  for (const [tag, rev] of Object.entries(changes)) {
    const was = state.languages[tag];
    if (was && was !== rev) state.owed.push([tag, was]);
    if (rev) state.languages[tag] = rev; else delete state.languages[tag];
  }
  return state;
}
/** the same live map (absent = empty) */
const sameRevs = (a, b) => JSON.stringify(Object.entries(a || {}).sort()) === JSON.stringify(Object.entries(b || {}).sort());

/**
 * the UTF-8 byte length of a string, without encoding it. 🔴 r3 (codex r2 P1): KV's 25 MiB ceiling is
 * in bytes, and `md.length` counts UTF-16 code units — a card of CJK text is up to 3× larger than it
 * looks. A lone surrogate is 3 bytes (TextEncoder writes it as U+FFFD). Exact whenever the string
 * could exceed the ceiling; below a third of it, where it cannot, the code-unit count stands in.
 */
function utf8Bytes(str) {
  if (str.length * 3 <= KV_MAX_BYTES) return str.length;
  let n = 0;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length && (str.charCodeAt(i + 1) & 0xfc00) === 0xdc00) { n += 4; i++; }
    else n += 3;
  }
  return n;
}

function validLanguageVersions(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const entries = Object.entries(value);
  return entries.length <= MAX_LOCALES && entries.every(([tag, version]) =>
    normaliseTag(tag) === tag && typeof version === 'string' && version.trim() && !version.includes(','));
}

function parseLanguageVersions(raw) {
  let versions;
  try { versions = JSON.parse(raw); } catch { return null; }
  if (!validLanguageVersions(versions)) return null;
  // Neither tags nor version tokens contain commas. A lost member means
  // JSON.parse collapsed duplicate keys, so the caller's set is ambiguous.
  const count = Object.keys(versions).length;
  return raw.split(',').length === Math.max(1, count) ? versions : null;
}

/** a well-formed /save or /asset request to CardLifetime (the Worker validated the caller's input) */
function cardWriteOk(op, b) {
  const str = (v) => typeof v === 'string' && v.length > 0;
  if (!VALID_HANDLE.test(String(b.handle)) || !(b.gen == null || str(b.gen))) return false;
  if ((op === '/language' || op === '/save' || op === '/save-large')
    && b.snapshot != null && typeof b.snapshot !== 'boolean') return false;
  if (op === '/language') {
    if (b.kind === 'republish') return b.tag == null; // the whole map, never one tag (tile#304 r3)
    if (b.kind === 'get' && b.tag == null) return b.full == null; // the main GET's snapshot (r3)
    // the tag as the Worker normalised it, and nothing else: it becomes a storage slot and a KV key
    if (!(str(b.tag) && normaliseTag(b.tag) === b.tag)) return false;
    if (b.kind === 'get') return b.full == null || typeof b.full === 'boolean';
    if (b.kind === 'delete') return b.ifVersion == null || (str(b.ifVersion) && b.ifVersion.trim().length > 0);
    return b.kind === 'put' && str(b.gen) && str(b.markdown) && (b.base == null || typeof b.base === 'string')
      && (b.create == null || typeof b.create === 'boolean') && (b.check == null || typeof b.check === 'boolean');
  }
  if (op === '/save' || op === '/save-large') {
    if (b.removeLanguages !== undefined && !Array.isArray(b.removeLanguages)) return false;
    const file = op === '/save' ? str(b.markdown) : true;
    if (!(str(b.gen) && file && (b.base == null || typeof b.base === 'string') && (b.create == null || typeof b.create === 'boolean'))) return false;
    if (op === '/save-large') return Number.isSafeInteger(b.size) && b.size > 0 && (b.from == null || str(b.from)) && str(b.destBase) && (b.check === true || str(b.destKey));
    if (b.check === true) return b.from == null || str(b.from);
    return (b.from === null || str(b.from)) && Array.isArray(b.dests) && b.dests.every((u) => typeof u === 'string') && str(b.destBase);
  }
  if (!['put', 'delete', 'fenced'].includes(b.kind) || !VALID_ASSET_ID.test(String(b.id))) return false;
  if (b.kind === 'put') return typeof b.b64 === 'string' && validAssetMime(b.mime);
  if (b.kind === 'fenced') return str(b.ifVersion) && b.ifVersion.trim().length > 0;
  return true;
}

/** the handle's object did not answer and nothing was written: the 503 of every route that writes */
const notWritten = (handle) => ({
  error: 'write_failed',
  why: `"${handle}" was not written: its write queue did not answer. Read the card again before retrying.`,
});

/**
 * a card write, sent to the handle's CardLifetime (its write queue) and answered as it answers. No
 * fallback to writing from here: the queue is what makes the check and the put one step (tile#209).
 * `literal`: a /save-large's file.
 */
async function cardWrite(env, handle, op, body, extra = {}, literal = null) {
  let res;
  const fields = JSON.stringify({ handle, ...body, ...(literal ? { size: literal.length } : {}) });
  try {
    res = await lifetimeOf(env, handle).fetch(`https://card-lifetime/${op}`, literal
      ? { method: 'POST', headers: { [SAVE_FIELDS]: encodeURIComponent(fields) }, body: sendable(literal), duplex: 'half' }
      : { method: 'POST', body: fields });
  } catch (e) {
    if (e && /is not bound/.test(e.message)) throw e;
    return json({ ...notWritten(handle), ...extra }, 503);
  }
  // tile#304 r3: a language file's /full, assembled in the object, is handed over as it is
  if (res.ok && /^text\/markdown/.test(res.headers.get('content-type') || '')) {
    return new Response(res.body, { headers: { 'Content-Type': 'text/markdown; charset=utf-8', 'Cache-Control': 'no-store' } });
  }
  const answer = await res.json().catch(() => ({ error: 'write_failed', why: 'The write queue answered without a body. Read the card again before retrying.' }));
  // `extra` (the fenced route's `fence`) marks every refusal, the queue's own included; a success
  // answers exactly what the queue said
  return json(res.ok ? answer : { ...answer, ...extra }, res.status);
}

/** a key, or for generation 0 the legacy key when the new one is absent. */
async function readGen(store, key, legacy, gen) {
  const [v, old] = await Promise.all([store.get(key), gen === GEN0 ? store.get(legacy) : null]);
  return v != null ? v : (old != null ? old : null);
}

/** is `host` bound to `handle` in generation `gen`? In generation 0 the pointer alone is (see vanityKey). */
export const isBound = async (store, handle, gen, host) =>
  gen === GEN0 || (await store.get(vanityBindKey(handle, gen, host))) != null;
/**
 * the host generation `gen` of `handle` redirects to, or null. 🔴 r10 rule 2: an authoritative "none" is
 * not a missing key. The gen-scoped key, once present, is the whole answer — CardLifetime writes it the
 * first time it touches the inverse, and in generation 0 writes "none" as an empty value. Only when it is
 * absent (no lifetime has ever spoken for this handle) is the bare legacy key asked.
 */
export async function boundHostOf(store, handle, gen) {
  const v = await readGen(store, vanityOfKey(handle, gen), legacyVanityOfKey(handle), gen);
  return v || null;
}

/**
 * liveCard: the current lifetime's body (and stop, and exchange state) under a handle. The ONE
 * read every exit uses — renderer and API alike — so a body cannot be absent on one door and present
 * on another. A body from a dead lifetime is under a key this never computes.
 *
 * The stop is the one deliberate difference between the doors: the public door withholds a stopped
 * body (the no-card 404), and the authenticated reads still answer it, because the owner may read
 * their own file while it is stopped. So those reads ask for the stop too and REPORT it
 * (`serving: { stopped }`, `X-Cards-Serving` on /full, tile#338): a caller that can read a body can
 * also tell that the public door will not serve it.
 *
 * `pool: true` (tile#336) adds `pool:<handle>:<gen>` to the SAME parallel round as the body and the
 * stop: one more KV read beside them, never a serial round trip. `pooled` is the stored value as
 * written (`in`, `out`) or null; the caller decides what it means.
 */
export async function liveCard(store, handle, { stop = false, pool = false, gen: read } = {}) {
  // `gen` lets a caller that already read the generation (the vanity check) judge both by the same read
  const gen = read != null ? read : await generationOf(store, handle);
  const [{ md, languages }, stopped, pooled] = await Promise.all([
    readMain(store, handle, gen),
    stop ? readGen(store, stopKey(handle, gen), legacyStopKey(handle), gen) : null,
    pool ? store.get(poolKey(handle, gen)) : null,
  ]);
  return { md, gen, stopped, pooled, languages };
}
/**
 * the main file's body and, from the SAME read, the language files its record names (tile#304 r2:
 * `languages`, see languageKey) — one read of one key, so the body and the list of languages served
 * with it are always the pair the object wrote together. The bare legacy body (generation 0 only)
 * carries no metadata and so names no language file.
 */
async function readMain(store, handle, gen) {
  const [row, old] = await Promise.all([store.getWithMetadata(cardKey(handle, gen)), gen === GEN0 ? store.get(legacyCardKey(handle)) : null]);
  if (row && row.value != null) return { md: row.value, languages: languageRevsOf(row.metadata) };
  return { md: old != null ? old : null, languages: {} };
}

/**
 * unreadCard: the body of lifetime `gen` as a stream nobody has read yet, for a caller that reads only so much
 * (/draw): `{ body, bytes }`, or null when there is none. `bytes` is the size its save noted, never more than the
 * body has (utf8Bytes); null for a body saved before sizes were noted. The caller reads `body` or cancels it.
 * The legacy body is asked for only when there is no newer one, so two bodies are never on their way at once.
 */
export async function unreadCard(store, handle, gen) {
  let row = await store.getWithMetadata(cardKey(handle, gen), 'stream');
  if (row.value == null && gen === GEN0) row = await store.getWithMetadata(legacyCardKey(handle), 'stream');
  return row.value == null ? null : { body: row.value, bytes: row.metadata?.bytes ?? null };
}

/**
 * liveStop: the current lifetime and its stop, WITHOUT the body (tile#339: the picture route's cache,
 * picture-cache.mjs). The same generation read and the same stop read liveCard makes — so a stop it
 * honours is honoured here, legacy `stop:<handle>` in generation 0 included — and nothing else.
 */
export async function liveStop(store, handle, { gen: read } = {}) {
  const gen = read != null ? read : await generationOf(store, handle);
  return { gen, stopped: await readGen(store, stopKey(handle, gen), legacyStopKey(handle), gen) };
}

/**
 * The answer to a write whose lifetime ended while it was in flight — best effort, from a re-read of
 * `gen:` after the put. Correctness does not depend on it: what the write landed on is dead either way.
 */
/** a bind admitted before the host's current one landed: the later bind keeps the domain */
const superseded = (host) => ({
  conflict: true,
  superseded: true,
  why: `${host} was bound again by a bind that started after this one. That later binding stands; bind again to take the domain.`,
});
/** a `take: false` bind of a host another handle owns: refused, the owner named (the route's `held_by`) */
const taken = (host, holder) => ({
  conflict: true,
  taken: true,
  held_by: holder,
  why: `${host} is bound to another card. Nothing was pointed.`,
});
/** a bind whose ticket outlived TICKET_TTL_MS before its pointer write: refused whatever else holds */
const expired = (host) => ({
  conflict: true,
  expired: true,
  why: `This bind of ${host} took too long to finish, so nothing was pointed. Bind again.`,
});
/**
 * The optional `If-Generation` on /stop and /pool. Only an ABSENT header skips the fence; a present one
 * must be a generation, as on the fenced delete (r16), or nothing is read or written. A value Tile
 * cannot have issued is never answered "that lifetime has ended", which a caller would count as applied.
 */
const badGeneration = (handle) => ({
  error: 'bad_generation',
  why: `If-Generation must be the "gen" GET /_api/card/${handle}/lifetime returned (or be left out). Nothing was written.`,
});
/** The named lifetime is not the current one: nothing of this write serves. */
const staleGeneration = (handle) => ({
  error: 'stale_generation',
  why: `"${handle}" is no longer in the lifetime this request named (If-Generation). Nothing it wrote is served; read the lifetime again.`,
});
/**
 * Whether a present If-Generation names a lifetime this write may reach: the object's current one, or,
 * while a delete waits for its retry, the one the public pages still read (`served`).
 */
const namesLifetime = (meant, life) => meant === life.gen || (!life.settled && meant === life.served);

const staleWrite = (handle) => ({
  conflict: true,
  stale_generation: true,
  why: `"${handle}" was deleted or created again while this write was in flight. Nothing it wrote is served; read the card again.`,
});

/** where a parked draft lives. Prefixed so it can never collide with a handle (`:` is not in VALID_HANDLE). */
export const previewKey = (id) => `_preview:${id}`;

/**
 * A sandbox visitor's card, parked so it can walk through the door with them.
 *
 * 🔴 The reason this exists at all: `card.feelreef.com` and `feelreef.com` are different ORIGINS, so
 * the far side of the door cannot read this side's localStorage. Before this, the door carried a
 * title and a tagline and threw away everything else — ten minutes of work, deleted by the button
 * labelled 「把這張變成真的」.
 *
 * Same shape as a preview: an unguessable key, an hour to live, never a handle (`:` cannot appear in
 * VALID_HANDLE, so `try:<uuid>` can never shadow a real card, including the RSP-reserved `try`).
 */
export const tryKey = (id) => `try:${id}`;
/** An hour, matching PREVIEW_TTL: longer than any walk from the sandbox to a signed-in dashboard. */
export const TRY_TTL = 3600;
/** The ingest budget. A card at this size is already 99% pictures. */
export const TRY_MAX_BYTES = 1500 * 1024;
/** `try:<uuid>` — nothing else is ever read back out of this namespace. */
export const TRY_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const json = (body, status = 200, extra = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra },
  });

async function sha256Hex(input) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Constant-time equality over two hex strings of equal length. */
function timingSafeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function bearer(request) {
  const m = /^Bearer\s+(.+)$/i.exec((request.headers.get('authorization') || '').trim());
  return m ? m[1].trim() : null;
}

/**
 * 🔴 The token is stored HASHED, and the deploy holds only the hash.
 *
 * Modelled on the runner's `runner_token_hash` (reef 0001_site_registry.sql) rather than invented:
 * that precedent exists so a dump of the store yields no usable credential, and the same reasoning
 * survives the move to a Worker secret — this Worker never holds anything it could use to call
 * itself, and a leak of its configuration is not a leak of the bearer.
 *
 * 🔴 No secret configured ⇒ EVERY write is refused. Fail closed. An `if (!hash) return ok` would make
 * a forgotten `wrangler secret put` look exactly like a working deploy, and the failure would only
 * become visible when someone else's card changed.
 */
async function authorize(request, env) {
  const expected = env && env.MCP_TOKEN_HASH;
  if (!expected) return json({ error: 'This deployment has no MCP_TOKEN_HASH — the write API is closed.' }, 503);
  const token = bearer(request);
  if (!token) return json({ error: 'Unauthorized.' }, 401);
  if (!timingSafeEqualHex(await sha256Hex(token), String(expected).trim().toLowerCase())) {
    // Deliberately identical to the missing-token answer: never say whether it was absent or wrong.
    return json({ error: 'Unauthorized.' }, 401);
  }
  return null;
}

/** a path segment, percent-decoded, or null when its escapes are broken (decodeURIComponent throws URIError) */
const decodeSegment = (seg) => {
  try { return decodeURIComponent(seg); } catch { return null; }
};

const readJson = async (request) => {
  try {
    return await request.json();
  } catch {
    return null;
  }
};

// Older callers sent only the composed text. A different lang alone could be a
// main edit. Check the draft's list too, since the current list can disappear.
function possibleLanguageDraft(markdown, currentMd) {
  const draft = languagesOf(markdown);
  if (!draft.main || currentMd == null) return null;
  const current = languagesOf(currentMd);
  if (draft.main === current.main) return null;
  return draft.listed.includes(draft.main) || current.files.includes(draft.main) ? draft.main : null;
}

const languagePreviewRefusal = (fields) => json({ error: 'cards_preview_language_file', ...fields }, 409);

// The editor read and a main PUT carrying preview_id use the same decision.
// A save must match the generation admitted for the queued write.
async function previewForMain(env, store, id, handle, gen) {
  const expired = () => ({ refusal: json({ error: 'preview_expired' }, 404) });
  if (typeof id !== 'string' || !/^[0-9a-f]{32}$/.test(id)) return expired();
  const row = await store.getWithMetadata(previewKey(id));
  const meta = row?.metadata;
  if (row?.value == null || typeof meta?.handle !== 'string' || !VALID_HANDLE.test(meta.handle)) return expired();
  if (handle != null && handle !== meta.handle) return expired();
  if (!isCurrentGen(meta, gen ?? await currentGen(env, store, meta.handle))) return expired();

  const target = meta.target ?? null;
  const version = typeof meta.version === 'string' && meta.version ? meta.version : null;
  const fields = {
    handle: meta.handle, gen: meta.gen ?? GEN0, target, base_version: version,
    // Older records captured the parking time base, with no evidence of the source.
    source_version: target == null ? null : version,
  };
  if (target == null) {
    const current = await currentCard(env, store, meta.handle, { stop: false });
    if (!isCurrentGen(meta, current.gen)) return expired();
    // Without a recorded target even an unlisted language change could be
    // a translation whose list has since been dropped.
    const lang = mainLangOf(row.value);
    if (lang && current.md != null && lang !== mainLangOf(current.md)) {
      return { refusal: languagePreviewRefusal(fields) };
    }
  } else if (target !== 'main') {
    return { refusal: languagePreviewRefusal(fields) };
  }
  return { draft: { ...fields, markdown: row.value } };
}

// Only stored files require consent. A listed tag without a file has no bytes to lose.
function removalRefusal(removed, named) {
  const missing = removed.filter((tag) => !named.includes(tag));
  const extra = named.filter((tag) => !removed.includes(tag));
  if (!missing.length && !extra.length) return null;
  return {
    error: 'cards_language_removal_mismatch', would_remove: removed, missing, extra,
    why: 'Nothing was saved. Review the files in `would_remove` and back them up before permanent removal. To proceed, name exactly those tags in `remove_languages`.',
  };
}

// A null version means a listed language has no file. An empty map means no separate files are listed.
const mainAnswer = (handle, md, version, listed, languages, alsoUsed) => ({
  handle,
  version,
  markdown: thinCard(md),
  assets: assetManifest(md, alsoUsed.size ? alsoUsed : null),
  total_bytes: md.length,
  ...(listed.length ? { locales: listed } : {}),
  languages,
});
/** tile#304: why `tag` of the Card whose main file is `mainMd` is not a language file to read (404), or null */
function languageRefusal(tag, mainMd) {
  const { listed, main, files } = languagesOf(mainMd);
  if (tag === main) return { error: 'cards_language_is_main', lang: tag, why: `${tag} is the main file's own language: read the main file.` };
  if (!files.includes(tag)) return { error: 'cards_language_not_listed', lang: tag, locales: listed, why: `The main file does not list ${tag} in \`locales:\`.` };
  return null;
}
const languageMissing = (handle, tag) => ({ error: 'cards_language_missing', lang: tag, why: `"${handle}" lists ${tag} but has no ${tag} file. Visitors may get a related language or the main file.` });

/**
 * get: handle → { md, version, gen, stopped } | null. Null is "no such card", never an error — and a
 * body from a deleted lifetime is no such card (see genKey). `stopped` is whether the public door
 * withholds this body (a serving stop in the same lifetime), read in the same parallel round as the
 * body (tile#338). Reading it never lifts or writes it. For the authenticated routes only: the card
 * comes from currentCard, so a caller's own write is what it reads back (tile#365).
 */
async function readCard(env, store, handle) {
  const { md, gen, stopped, version } = await currentCard(env, store, handle);
  if (md == null) return null;
  return { md, version: version || await cardVersion(md), gen, stopped: stopped != null };
}

/**
 * tile#304: GET …/<handle>/lang/<tag>[/full]. r3 (review r2 #3): the whole answer is the handle's
 * object's, from one snapshot of the main file and the language file it holds (CardLifetime
 * languageRead) — KV may hold a main file behind the object's (a pending write-through) or a language
 * body no map names (a removal whose deletion has not settled), and the API must never combine either
 * with what the object holds. Four answers that are not the file, each its own code:
 *   cards_language_no_card    no main file (404)
 *   cards_language_is_main    the tag is the main file's own `lang:`: read the main file (404)
 *   cards_language_not_listed the main file does not list it (404)
 *   cards_language_missing    listed, and the object holds no file (404)
 * Only when the object holds no main file for the generation (a Card never written through it) is the
 * main file read from KV, for the first three; such a Card has no language file.
 */
async function readLanguage(env, store, handle, tag, full) {
  const held = await languageHeld(env, handle, { tag, ...(full ? { full: true } : {}) });
  if (held.status !== 200 || !/^application\/json/.test(held.headers.get('content-type') || '')) return held;
  const answer = await held.json();
  if (answer.held !== false) return json(answer);
  const { md: main } = await currentCard(env, store, handle, { stop: false });
  if (main == null) return json({ error: 'cards_language_no_card', why: `No card at "${handle}".` }, 404);
  return json(languageRefusal(tag, main) || languageMissing(handle, tag), 404);
}

/** a language read, sent to the handle's object: its answer; `{ held: false }` when none is bound; ReadUnanswered when it does not answer */
async function languageHeld(env, handle, fields = {}) {
  if (!setting(env, 'CARDS_LIFETIMES')) return json({ held: false });
  const res = await cardWrite(env, handle, 'language', { kind: 'get', ...fields });
  if (res.status >= 500) throw new ReadUnanswered(handle, `answered ${res.status}`, '/language');
  return res;
}

/** why a save with these refused destinations (cardLinkReport) is refused, the same for the main file and a language file */
function refusedLinks(refused) {
  // A destination carrying a control character is refused for that, whatever its scheme
  // (`https://…/a<U+0001>b.png` is https): say so, and name the character.
  const character = destControlCharacter(refused[0]);
  if (character) {
    return {
      error: 'card_url_control_character', url: refused[0], refused, character,
      message: `Links and pictures in Cards cannot contain a control character. ${JSON.stringify(refused[0])} contains ${character}. Remove it and save again.`,
    };
  }
  return {
    error: 'card_url_scheme', url: refused[0], refused,
    message: `Card link destinations accept only safe URL schemes (http, https, mailto, tel; pictures also a raster data:image). ${JSON.stringify(refused[0])} is not one of them. Change or remove it and save again.`,
  };
}

/** a bound object did not answer an authenticated read; handleApi answers 503 `read_failed` */
class ReadUnanswered extends Error {
  constructor(handle, why, op = '/held') { super(`CardLifetime did not answer ${op} for "${handle}": ${why}`); this.handle = handle; }
}
/**
 * the same on a route that writes (tile#399); handleApi answers 503 `write_failed` when nothing had
 * been written yet, and `write_unconfirmed` when the write was made and the check after it got no answer
 */
class WriteUnanswered extends Error {
  constructor(handle, wrote) {
    super(`CardLifetime did not name the generation of "${handle}" ${wrote ? 'after' : 'before'} a write`);
    this.handle = handle; this.wrote = wrote;
  }
}

/**
 * what the handle's object says (CardLifetime.held): `{ gen, held: true, md, version }`, or
 * `{ gen, held: false }` when it does not speak for the card — or null when NO object is bound, and
 * then the caller reads KV, which is what every read did before: with no binding, no object has
 * written anything, so nothing can have been written that KV has not been handed.
 *
 * 🔴 A BOUND object that throws, answers non-ok or answers something that is not an answer throws
 * ReadUnanswered (the route answers 503), never null. A bound object writes things KV may not have
 * seen yet — a delete's new generation above all (/end) — and KV's own `gen:<handle>` read in its
 * place may still name the deleted lifetime: the deleted card listed, read, and previewed with its
 * pictures (tile#365). It also keeps list_cards to one failed call, not six subrequests per handle.
 */
async function objectCard(env, handle, lean = false) {
  if (!setting(env, 'CARDS_LIFETIMES')) return null;
  let res;
  try {
    res = await lifetimeOf(env, handle).fetch('https://card-lifetime/held', { method: 'POST', body: JSON.stringify({ handle, ...(lean ? { lean } : {}) }) });
  } catch (e) {
    throw new ReadUnanswered(handle, e && e.message);
  }
  if (!res.ok) throw new ReadUnanswered(handle, `answered ${res.status}`);
  const held = await res.json().catch(() => null);
  if (!held || typeof held.gen !== 'string' || !VALID_GEN.test(held.gen)) throw new ReadUnanswered(handle, 'no generation in the answer');
  const settled = settledOf(held);
  if (held.held === true) {
    if (typeof held.md !== 'string' && !(lean && held.large === true)) throw new ReadUnanswered(handle, 'held, with no card in the answer');
    return { ...held, commit: commitOf(held), ...settled };
  }
  return { gen: held.gen, held: false, commit: null, ...settled };
}
/**
 * reef#4525: the commit an object's `/held` answer names for the card it holds, or null. Only a commit
 * of the answer's own generation with a whole lifetime and a serial from 1 is passed on — never one
 * made up here: a version 0 would order a card the object never wrote (KV's copy, maybe the stale one).
 */
const commitOf = (held) => {
  const c = held.commit;
  return c && typeof c === 'object' && c.gen === held.gen
    && Number.isSafeInteger(c.lifetime) && c.lifetime >= 0 && Number.isSafeInteger(c.serial) && c.serial >= 1
    ? { gen: c.gen, lifetime: c.lifetime, serial: c.serial } : null;
};
/**
 * tile#399 r2: `{ settled, served }` from an object's answer (CardLifetime's settlement). Only an
 * explicit `settled: false` is unsettled; `served` is kept only when it is a generation.
 */
const settledOf = (answer) => (answer.settled === false
  ? { settled: false, served: typeof answer.served === 'string' && VALID_GEN.test(answer.served) ? answer.served : null }
  : { settled: true });

/**
 * the card for an AUTHENTICATED read: `{ md, gen, stopped, commit }` with `md` null for no card. The object's
 * card when it holds one (so a read right after a write sees that write), else KV's. The public pages
 * do not come here: they read KV (liveCard), which is what KV is for. The stop is KV's either way —
 * it is not a card write and the object does not hold it.
 *
 * 🔴 When the object answers but does not hold the card, KV is read AT THE GENERATION THE OBJECT NAMED,
 * never at KV's own `gen:<handle>`. A delete is a write too: right after one, this location's `gen:`
 * may still name the deleted lifetime, and its body is then the deleted card — listed, previewed with
 * its pictures, handed to whoever takes the handle next. The object's generation is the truth (only
 * the object writes `gen:`), so under it the deleted card is under a key this never reads.
 *
 * `lean` (a save): the object may answer `large: true` in place of `md` (CardLifetime.held).
 */
async function currentCard(env, store, handle, { stop = true, lean = false } = {}) {
  const held = await objectCard(env, handle, lean); // throws if the bound object did not answer
  // reef#4525: `commit` is the object's, for a card it holds; a card read from KV has no ordered commit
  if (!held) return { ...(await liveCard(store, handle, { stop })), settled: true, commit: null }; // no object bound: KV alone, as before
  const settled = { settled: held.settled, ...(held.settled ? {} : { served: held.served }) };
  if (!held.held) return { ...(await liveCard(store, handle, { stop, gen: held.gen })), ...settled, commit: null };
  const stopped = stop ? await readGen(store, stopKey(handle, held.gen), legacyStopKey(handle), held.gen) : null;
  return { md: held.md, ...(held.large ? { large: true } : {}), gen: held.gen, stopped, version: held.version, commit: held.commit, ...settled };
}

/**
 * the handle's current generation for an AUTHENTICATED route that keys a write by it (the serving
 * stop, the exchange state) or checks one against it (a preview) — tile#399. From the handle's object,
 * the generation's only writer (`/current`: a read, nothing is flushed or written), for the reason
 * currentCard gives: right after a delete this location's `gen:<handle>` may still name the ended
 * lifetime. Keyed by that, a stop, a resume or an exchange state lands where nothing reads it and is
 * answered as done; compared with that, a write to a handle created again is answered 409 for a
 * lifetime change that never happened, and one a delete did overtake is answered as written.
 *
 * 🔴 Never KV's own `gen:` when an object is bound and does not answer: that throws (ReadUnanswered).
 * KV alone only when no object is bound, as before — then nothing has rotated a generation.
 */
async function currentGen(env, store, handle) {
  return (await currentLife(env, store, handle)).gen;
}
/**
 * currentGen, with whether the lifetime is settled (tile#399 r2, see CardLifetime's settlement):
 * `{ gen, settled: true }`, or `{ gen, settled: false, served }` while a DELETE that failed halfway
 * waits for its retry — `gen` is then a lifetime no public page reads yet. With no object bound, KV's
 * generation, settled (nothing has rotated one).
 */
async function currentLife(env, store, handle) {
  if (!setting(env, 'CARDS_LIFETIMES')) return { gen: await generationOf(store, handle), settled: true };
  let res;
  try {
    res = await lifetimeOf(env, handle).fetch('https://card-lifetime/current', { method: 'POST', body: JSON.stringify({ handle }) });
  } catch (e) {
    throw new ReadUnanswered(handle, e && e.message, '/current');
  }
  if (!res.ok) throw new ReadUnanswered(handle, `answered ${res.status}`, '/current');
  const current = await res.json().catch(() => null);
  if (!current || typeof current.gen !== 'string' || !VALID_GEN.test(current.gen)) throw new ReadUnanswered(handle, 'no generation in the answer', '/current');
  return { gen: current.gen, ...settledOf(current) };
}
/** an unanswered object, as a route that writes reports it; `wrote`: whether its write is already made */
const asWrite = (handle, wrote = false) => (e) => { throw e instanceof ReadUnanswered ? new WriteUnanswered(handle, wrote) : e; };
/** currentGen for a route that writes under it; `wrote: true` for the check AFTER its write */
const writeGen = (env, store, handle, { wrote = false } = {}) => currentGen(env, store, handle).catch(asWrite(handle, wrote));
/** currentLife for a route's admission, before it writes anything */
const writeLife = (env, store, handle) => currentLife(env, store, handle).catch(asWrite(handle, false));
/**
 * 🔴 tile#399 r2: a generation-keyed write while the handle's DELETE failed halfway. The object's
 * generation is one no public page reads until the DELETE is retried: a resume, an exchange state, a
 * preview or a save keyed by it would be answered as done while the public pages still read the
 * deleted lifetime. Refused, nothing written. (A stop is written where the pages read: see the /stop route.)
 */
const unfinishedDelete = (handle) => ({
  conflict: true,
  delete_unfinished: true,
  why: `"${handle}" has a delete that did not finish. Nothing was written; retry the DELETE.`,
});

/** what an authenticated read says about the public door: the JSON answers' `serving` field */
const servingOf = (row) => ({ stopped: row.stopped });
/** the same, for /full, which answers raw markdown and so carries it as a header */
const SERVING_HEADER = 'X-Cards-Serving';

// 🩸 `writeCard` (write + read back + assert, carried over from reef's card-store.js) is gone since
// tile#209 r2. Its premise was that KV is the card's truth, so the version handed back had to be read
// from what LANDED, not what was held. KV is not the truth any more: the handle's CardLifetime holds
// the card (commitCard), and the version it answers is that record's. A KV read-back proves nothing
// about a store that may answer stale even where it was written, and under a stale read it turned a
// landed write into "not confirmed" — while the bytes it had overwritten were already gone. The
// admitted-generation rule it carried (reef#2618 r3) lives on in commitCard: the key is the admitted
// generation's, a save never writes `gen:`, and an ended lifetime is answered `stale_generation`.

/**
 * delete_card: everything this store holds under a handle goes, and one content-free fact stays.
 *
 * The product owner ruled on reef#2618: the owner downloads first, types the handle, and NOTHING is kept — the
 * handle is free at once. So this removes the handle's body, its serving stop, its exchange state (tile#336),
 * every parked preview of it, and
 * its own-domain binding; then leaves `gone:<handle>` = `{ deleted_at }` (see goneKey — not served:
 * the public address answers the ordinary no-card 404, tile-lab#51 r2). The tombstone does not reserve
 * the handle: the next save clears it.
 *
 * 🔴 The domain binding goes too: its keys are the ended lifetime's (see vanityKey), so the next owner
 * of this handle is neither 301'd to the previous owner's domain nor served on it. Each host the
 * lifetime registered is told, and its object clears `vanity:<host>` if it still names this lifetime; a
 * hand-made legacy pointer no object knows stays, inert. (The Cloudflare-for-SaaS hostname itself is
 * outside this store; unbinding it stays an operator act.)
 *
 * The marker is written first (r15: first after the lifetime's fence, below, and before `gen:` moves
 * or any body goes), and a delete that dies halfway leaves a 404, never a resurrected card.
 * Returns whether there was a card to delete; a handle that never had one gets no marker, because the
 * marker would claim a card that never was.
 *
 * 🔴 Then the lifetime ends: a fresh generation in CardLifetime, and then in the `gen:<handle>` cache
 * (see genKey). From that put on, every write admitted before it — a save waiting on Web Risk, a body
 * or stop mid-put, a preview — lands on the old generation's keys, which nothing reads. Only DELETE
 * changes a generation, and only CardLifetime writes `gen:`.
 *
 * 🔴 And it writes it EVERY time (r4), whatever its reads saw. Any read here can be a stale view from
 * another location: a cached negative for `gen:` (codex r2 finding 4), for the body, the listing, the
 * marker — or, for a legacy handle, a current-format miss beside a bare body nobody reads outside
 * generation 0 (codex r3 finding 1). Each time rotation hung on "did I see a lifetime", some mixed view
 * made it skip, and a save admitted in the real lifetime landed live after convergence. Nothing read
 * decides it now (and since r8 the rotation is the object's, which reads nothing from KV). `deleted`
 * still reports what was found; the lifetime ends regardless. A DELETE on a handle that never had a
 * card costs one small `gen:` key and one object, and ends nothing anyone was served.
 */
async function deleteCard(env, handle, meant = null, ifVersion = null, ifLanguages = null) {
  const store = env.CARDS;
  // 🔴 reef#2618 r4: `meant` is the generation the caller checked ownership in (If-Generation). r15: it
  // is checked ONCE, by /end or /end-fenced in the object's own turn (the object is the generation's only writer), and
  // nothing here writes before that answer. Only reads come first; a refusal has written no key (codex
  // tile#207 r1 #1: r4 also read /current up front, then wrote the marker, then /end refused — a lifetime
  // that ended between those two checks got the marker anyway). A read is not a reservation.
  const { md, gen } = await liveCard(store, handle);
  // 🔴 Collect each whole listing BEFORE deleting: deleting under a live cursor shifts what the next
  // page starts from, and the keys it skips are exactly the ones this promised were gone.
  const listed = async (prefix, keep = () => true) => {
    const names = [];
    let cursor;
    do {
      const page = await store.list({ prefix, ...(cursor ? { cursor } : {}) });
      for (const k of page.keys) if (keep(k)) names.push(k.name);
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
    return names;
  };
  // 🔴 Everything this deletes is listed BEFORE the rotation (r5, codex r4 finding 2). A key that
  // existed then was written under a generation read before this rotation, so the rotation ends it.
  // A key the next lifetime writes while this is still deleting is not in these lists, and nothing
  // after the rotation reads the store to decide what to delete. Previews are keyed by a random id, so
  // they are found by the handle in their metadata (one parked before that stamp has none and expires
  // within PREVIEW_TTL). The bare legacy body counts as found in any generation (only SERVED in 0).
  const [bodies, stops, pools, bindings, inverses, drafts, marked, bare] = await Promise.all([
    listed(cardKey(handle, '')), listed(stopKey(handle, '')), listed(poolKey(handle, '')),
    listed(vanityBindPrefix(handle)), listed(vanityOfKey(handle, '')),
    listed(previewKey(''), (k) => k.metadata && k.metadata.handle === handle),
    store.get(goneKey(handle)).then((v) => v != null), store.get(legacyCardKey(handle)),
  ]);
  const had = md != null || bodies.length > 0 || bare != null;
  // 🔴 The lifetime ends in the handle's own object FIRST (r8, see CardLifetime): it rotates the
  // generation in its storage and only then answers with the hosts registered under the ended one —
  // the authoritative list, never a KV listing. Every host on it is told, and the KV side (the `gen:`
  // cache, the cleanup) waits until each has answered. An end that is not acknowledged fails the
  // DELETE with the lifetime already ended: the object keeps that host in `pending`, so a retry
  // (which rotates again, harmlessly) delivers it; until then KV still names the old generation, the
  // card still serves, and no bind of it can register.
  const fenced = ifVersion != null;
  // What this Worker saw of the generation the receipt names (not the one `gen:` names, which lags
  // after an end whose reply was lost): its body, and whether the listing named its key. It decides
  // nothing here. It goes to the object, which sets it beside its own view (fenceRefusal).
  let seen;
  if (fenced) {
    const body = gen === meant ? md : (await liveCard(store, handle, { gen: meant })).md;
    seen = { gen: meant, version: body == null ? null : await cardVersion(body), listed: bodies.includes(cardKey(handle, meant)) };
  }
  // Only an explicit refusal establishes that nothing moved. A lost reply,
  // failed acknowledgement or cleanup error can follow a completed rotation.
  const ending = !fenced
    ? await askLifetime(env, handle, 'end', { handle, ...(meant != null ? { gen: meant } : {}) })
    : await askLifetime(env, handle, ifLanguages ? 'end-fenced-languages' : 'end-fenced',
      { handle, gen: meant, ifVersion, seen, ...(ifLanguages ? { ifLanguages } : {}) })
      .catch((e) => {
        if (e instanceof LanguageDeleteRefused) throw e;
        throw new OutcomeUnknown(e && e.message);
      });
  if (ending.conflict) throw new StaleVersion(ending.current, ending.languageConflict);
  if (ending.unsettled || ending.unconfirmed) throw new FenceUnconfirmed();
  if (ending.stale_generation) throw new StaleLifetime();
  // tile#304: `languages` — the `[tag, rev]` of every language-file key the ended lifetime may have in
  // KV (live or owed), named by the object (its truth), so they go below even when the
  // `card:<handle>:` listing missed them
  const { ended, pending, languages = [] } = ending;
  // What the fenced route reports as `deleted`: whether the object held a card for the ended lifetime
  // and removed it. The store's view (`had`) can miss a card whose write-through never landed.
  const removed = fenced && ending.removed === true;
  try {
    // The marker is this DELETE's first write (r15: after the fence). It still precedes every key that
    // could make it visible: `gen:` moves at /settle and the body goes after that, so until both the card
    // still serves from KV, and a delete that dies after here leaves a 404, never a resurrected card.
    if ((had || removed) && !marked) await store.put(goneKey(handle), JSON.stringify({ deleted_at: new Date().toISOString() }));
    const gensOf = new Map();
    for (const [g, hosts] of Object.entries(pending)) for (const h of hosts) gensOf.set(h, [...(gensOf.get(h) || []), g]);
    await Promise.all([...gensOf].map(([h, gens]) => endOnHost(env, handle, gens, h)));
    await askLifetime(env, handle, 'settle', { handle, delivered: pending });
    // every listed key, the read and the ended generation's body and stop even if the listing has not
    // caught up, every ended generation's binding keys the object named, and the legacy keys (read in
    // generation 0 only, which this handle has now left for good)
    const owed = Object.entries(pending).flatMap(([g, hosts]) => [vanityOfKey(handle, g), ...hosts.map((h) => vanityBindKey(handle, g, h))]);
    const doomed = new Set([
      ...bodies, ...stops, cardKey(handle, gen), stopKey(handle, gen), cardKey(handle, ended), stopKey(handle, ended),
      ...pools, poolKey(handle, gen), poolKey(handle, ended),
      ...(Array.isArray(languages) ? languages : []).filter((p) => Array.isArray(p) && normaliseTag(p[0]) === p[0] && VALID_REV.test(String(p[1]))).map(([t, r]) => languageKey(handle, ended, t, r)),
      legacyCardKey(handle), legacyStopKey(handle), ...bindings, ...inverses, ...owed, legacyVanityOfKey(handle), ...drafts,
    ]);
    // 🔴 Not `vanity:<host>` from here: the object cleared it above if its owner was this lifetime; the
    // pointer is shared with whatever lifetime binds the host next, and is
    // inert without a binding of the current one (see vanityKey). Rebinding the host replaces it.
    for (const k of doomed) await store.delete(k);
  } catch (e) {
    if (fenced) throw new OutcomeUnknown(e && e.message);
    throw e;
  }
  return fenced ? removed : had;
}

/**
 * resourceOf: the path after `/_api/` → { resource, rest }. Pure. THE ONE PLACE the two spellings of
 * one handle's resource meet.
 *
 * A route between services names the resource `cards` (docs/VOCABULARY.md, "Routes"), and every
 * caller written so far says `card`. So `/_api/cards/<handle>…` is read as `/_api/card/<handle>…`
 * here, once, before any matcher runs: one set of handlers, and nothing a caller can observe differs
 * between the two prefixes except the path it used. Both are served until the callers have switched;
 * then the old one is dropped here, in this function, and nowhere else.
 *
 * 🔴 `cards` ALONE IS THE LIST, AND STAYS THE LIST. Only `cards/` followed by something is one
 * handle's resource; `POST /_api/cards` has no slash after the word, so it never reaches the
 * rewrite, and list_cards matches it exactly as before. The two cannot be confused in either
 * direction: a handle is at least one character (VALID_HANDLE), so there is no handle whose route
 * is the bare word, and `cards/` with nothing after it is rewritten to `card/`, which no matcher
 * takes, so it is the 404 it always was.
 *
 * 🔴 A HANDLE SPELLED `cards` (or `card`) IS A HANDLE LIKE ANY OTHER. This Worker keeps no list of
 * reserved handles: which names may be registered is the registry's question (see the note above
 * notFound in card-worker.mjs), and this API serves whatever handle it is handed. Such a
 * card is `/_api/card/cards` or `/_api/cards/cards`: the first segment is the resource, the second
 * the handle, and only the first is ever rewritten.
 *
 * `resource` is echoed in one answer (DELETE's `bad_generation`, which tells the caller which GET
 * to read a generation from). The unknown-endpoint 404 echoes `url.pathname` itself. Either way a
 * caller is answered with the path it called.
 */
export function resourceOf(afterPrefix) {
  const path = String(afterPrefix);
  return path.startsWith('cards/')
    ? { resource: 'cards', rest: 'card/' + path.slice('cards/'.length) }
    : { resource: 'card', rest: path };
}

/**
 * handleApi: the `/_api/*` surface, or null when the request is not ours (the card renderer takes it).
 *
 * Routes:
 *   POST   /_api/cards                       list_cards    { handles: [...] } → summaries, each with `serving`
 *   GET    /_api/card/<handle>               get_cards      thin markdown + manifest + version + `serving`
 *          `capabilities.preview_target` covers preview creation and main handoff.
 *          `capabilities.language_create` means the write queue enforces create on every language save.
 *          `capabilities.delete_language_versions` covers DELETE /fenced-languages.
 *          `capabilities.clear_unused_images` covers both content PUTs. A successful write lists
 *          images_cleared and images_not_removed. Re-read main on image_cleanup_skipped.
 *          A file over 6 MiB or an incomplete scan prevents removal. If verification fails
 *          after the image write, removal may already have committed. Neither case retries
 *          on later saves without a new use followed by its removal. A required source
 *          read failure also sets the flag on HTTP 500 and the content was not saved.
 *          `languages` shows only listed non-main tags. After a rollback, list a hidden tag again
 *          to read its file. Approval via `remove_languages` deletes by tag, even after a later edit.
 *   GET    /_api/card/<handle>/full          —             full markdown for the owner, even while stopped;
 *          answers the header `X-Cards-Serving: serving|stopped`
 *          `serving: { stopped: true|false }` (tile#338): whether the public door withholds this body
 *                  (a serving stop in the current lifetime). Reported, never changed, by these reads.
 *   GET    /_api/card/<handle>/lifetime      —             → { handle, gen }: the current generation (reef#2618 r4)
 *   PUT    /_api/card/<handle>               save_cards     { markdown, base_version, dry_run, create, remove_languages, preview_id }
 *          Dry runs of either save return `versions` for the stored main and language files.
 *          answers { handle, version, commit: { gen, lifetime, serial }, bytes, … } — `commit` orders
 *                  saves by (lifetime, serial); `version` is a content hash and repeats on a revert
 *          create: true (tile#209 r5) — the registry's word that the handle has never had a card; the
 *                  only way past a first-contact KV miss besides the object's alarm finding the card
 *   DELETE /_api/card/<handle>/fenced       If-Generation + If-Version from /full, or 'absent' for
 *                                           cleanup only. Success echoes checked_version, and
 *                                           `deleted` says whether the handle's object held a card for
 *                                           that lifetime and removed it (false for an 'absent'
 *                                           cleanup, even when it cleared leftover store keys). Refusals:
 *          400 a header is missing or blank; 400 `bad_generation` If-Generation is not a generation;
 *          409 { conflict, fence, why } the held card is not at If-Version, or If-Version is 'absent'
 *              and the store answers a body under that generation or lists its key (nothing moved);
 *          412 `stale_generation` If-Generation is not the current lifetime. This request moved
 *              nothing, but that is NOT "the card is intact": the lifetime may have been ended by an
 *              earlier try of this same delete that answered 503. Read /lifetime again, then clean
 *              up with 'absent';
 *          503 `delete_failed`, with `outcome`:
 *              'not_deleted' (and `retry: true`) the held card could not be confirmed: it was adopted
 *                  from the store and is still inside its window, or no read ever confirmed it, or the
 *                  store answers a different body to the Worker or to the handle's object, or the
 *                  object's read failed. Nothing moved; an adopted card is verified again in the
 *                  background, so retry after a minute.
 *              'unknown' the delete was sent and a later step failed (the object's reply, a host's
 *                  acknowledgment, the marker or a cleanup write). The lifetime may already have
 *                  ended. Read /lifetime: a changed generation → finish with 'absent' (the same pair
 *                  now gets the 412 above); unchanged → retry.
 *              Never read any 5xx from this route as "the card is intact".
 *   DELETE /_api/cards/<handle>/fenced-languages   Both /fenced headers plus If-Language-Versions.
 *          Use the save dry run's versions.languages, including hidden files. Omit null slots.
 *          Send {} for no files. A 200 without checked_languages did not apply the language fence.
 *          Both 'if-version' and 'if-language-versions' conflicts return current { handle, gen, version, languages }.
 *          An older lifetime object refuses the operation (503 not_deleted, retry later).
 *          Other whole-item delete routes reject If-Language-Versions with 400.
 *   DELETE /_api/card/<handle>               delete_card   → { handle, deleted } (reef#2618)
 *          If-Generation: <gen> (optional)  412 `stale_generation` unless <gen> is the current one; nothing moves
 *   PUT    /_api/card/<handle>/stop          —             { reason? } → stop serving
 *   DELETE /_api/card/<handle>/stop          —             resume serving
 *   PUT    /_api/card/<handle>/pool          —             { in: true|false } → the exchange state (tile#336)
 *   DELETE /_api/card/<handle>/pool          —             back to absent: the page as it was before the state
 *          (all four) If-Generation: <gen> (optional)  absent: as always. Present: `400 bad_generation` unless it
 *                                           is a generation; `412 stale_generation` unless it is the current one
 *                                           (while a delete waits for its retry: also the one the pages still
 *                                           read), also when the lifetime changes under the write; nothing is
 *                                           written. A /stop success then also answers `gen`.
 *   PUT    /_api/card/<handle>/asset/<id>    put_asset     { base64, mime }
 *   DELETE /_api/card/<handle>/asset/<id>    delete_asset  refuses while referenced
 *   DELETE /_api/card/<handle>/asset/<id>/fenced
 *          If-Version: <version> (required) delete_asset with expected_version (tile#209): 409 unless the
 *                                           card is still at <version>; every answer carries `fence`
 *   GET    /_api/card/<handle>/lang/<tag>    —             a language file (tile#304), thin + version
 *   GET    /_api/card/<handle>/lang/<tag>/full —           …with the main file's assets lane
 *   PUT    /_api/card/<handle>/lang/<tag>    —             { markdown, create, base_version, dry_run } → save it
 *   DELETE /_api/card/<handle>/lang/<tag>    —             If-Version optional → remove it
 *   POST   /_api/preview                     preview_cards  { handle, markdown, target?, source_version?, dry_run? }
 *   GET    /_api/preview/<id>                —             a parked preview, for the owner's editor:
 *          { handle, gen, target, source_version, base_version, markdown }, 409 for a language file or 404 if expired
 *   GET    /_api/try/<id>                    —             a parked sandbox draft, as markdown
 *   GET    /_api/vanity/<handle>             —             the card's own domain: { host|null, redirect, … }
 *   PUT    /_api/vanity/<handle>             —             { host, redirect?, expect? } → bind it (card-vanity.mjs)
 *   DELETE /_api/vanity/<handle>             —             { expect?, host? } → release it
 *
 * Every Cards handle route above answers at both `/_api/cards/<handle>…` and `/_api/card/<handle>…`: same methods,
 * same guard, same handlers, same answers (see `resourceOf`). The others have one spelling each.
 */
export async function handleApi(request, env, url) {
  try {
    return await routeApi(request, env, url);
  } catch (e) {
    // a read whose object is bound and did not answer (see objectCard): refused whole, before anything
    // is written — list_cards stops at that handle, and a preview parks nothing
    if (e instanceof ReadUnanswered) return json({ error: 'read_failed', why: `"${e.handle}" was not read: its write queue did not answer. Read the card again.` }, 503);
    // the same on a route that writes (tile#399): before its write, nothing was written; after it, the
    // write is under the generation the object named at admission and only its confirmation is missing
    if (e instanceof WriteUnanswered) {
      return json(e.wrote
        ? { error: 'write_unconfirmed', why: `"${e.handle}" was written, but not confirmed: its write queue did not answer. Read the card again before retrying.` }
        : notWritten(e.handle), 503);
    }
    throw e;
  }
}

async function routeApi(request, env, url) {
  if (!url.pathname.startsWith(API_PREFIX)) return null;

  const denied = await authorize(request, env);
  if (denied) return denied;

  const store = env && env.CARDS;
  if (!store) return json({ error: 'card store not bound' }, 500);

  // `rest` is the path every matcher below reads, with one handle's resource spelled `card/`
  // whichever way the caller spelled it; `resource` is the caller's own word, for the one answer
  // that names a sibling route. Nothing below looks at the prefix again.
  const { resource, rest } = resourceOf(url.pathname.slice(API_PREFIX.length));
  const method = request.method.toUpperCase();

  // ── list_cards ─────────────────────────────────────────────────────────────────────────────────
  //
  // 🔴 The caller passes the handles. WHICH handles an account may see is the registry's question,
  // and answering it here would be that second authorisation path again. This endpoint's whole job is
  // "tell me about these", and it is a POST because the list is a body, not because it writes.
  if (rest === 'cards' && method === 'POST') {
    const body = (await readJson(request)) || {};
    const handles = Array.isArray(body.handles) ? body.handles.slice(0, 200) : [];
    const out = [];
    for (const h of handles) {
      // 🔴 typeof first: String(x) calls x.toString, and JSON can deliver `{"toString":null}`, which
      // makes String() throw. A non-string entry is skipped, like any other entry that is not a handle.
      if (typeof h !== 'string') continue;
      const handle = h.trim().toLowerCase();
      if (!VALID_HANDLE.test(handle)) continue;
      const row = await readCard(env, store, handle);
      if (!row) continue;
      out.push({
        handle,
        title: /^title:\s*(.+)$/m.exec(row.md)?.[1]?.trim() || handle,
        version: row.version,
        bytes: row.md.length,
        assets: assetManifest(row.md).length,
        serving: servingOf(row),
      });
    }
    return json({ cards: out });
  }

  // ── preview_cards ───────────────────────────────────────────────────────────────────────────────
  //
  // A draft parked under a random key with a TTL, rendered at /_preview/<id>. It is assembled the
  // same way a save is — stored assets re-attached — because a preview that showed the card WITHOUT
  // its pictures would be answering a different question than the one the agent asked.
  if (rest === 'preview' && method === 'POST') {
    const body = (await readJson(request)) || {};
    const handle = typeof body.handle === 'string' ? body.handle.trim().toLowerCase() : '';
    if (!VALID_HANDLE.test(handle)) return json({ error: `Bad handle ${JSON.stringify(body.handle)}.` }, 400);
    if (typeof body.markdown !== 'string' || !body.markdown.length) return json({ error: 'preview needs `markdown`.' }, 400);
    // the object's card when it holds one: a preview asked for right after put_asset must carry that
    // picture, and this location's KV may still answer the card from before it
    const { md: currentMd, gen, settled, stopped, version: heldVersion } = await currentCard(env, store, handle);
    // tile#399 r2: a DELETE that failed halfway — the stamp would be a lifetime no page reads yet
    if (!settled) return json(unfinishedDelete(handle), 409);
    // A stopped handle has no preview page to hand out (the renderer withholds it), so it is refused
    // with the answer a handle that cannot be previewed already gets.
    if (stopped != null) return json({ error: `Bad handle ${JSON.stringify(body.handle)}.` }, 400);
    // Validate the caller's source against the very snapshot used for assembly.
    // Later edits cannot change this stamp, even if they finish before the KV put.
    const version = currentMd == null ? null : (heldVersion || await cardVersion(currentMd));
    const requested = body.target === undefined ? possibleLanguageDraft(body.markdown, currentMd) || 'main' : body.target;
    const target = requested === 'main' ? 'main' : normaliseTag(requested);
    if (!target) return json({ error: 'cards_preview_invalid_target' }, 400);
    const source = body.source_version;
    if ((target !== 'main' || source !== undefined) && (typeof source !== 'string' || !source.trim())) {
      return json({ error: 'cards_preview_invalid_source' }, 400);
    }
    if (source !== undefined && source !== version) {
      return json({ error: 'cards_preview_stale_source', conflict: true, expected: source, current: version }, 409);
    }
    let markdown = body.markdown;
    if (target !== 'main') {
      const refusal = languageRefusal(target, currentMd);
      if (refusal) return json(refusal, 409);
      const lang = languagesOf(markdown).main;
      if (lang && lang !== target) return json({ error: 'cards_preview_invalid_target' }, 400);
      // Take settings from the source even if the caller already composed the draft.
      markdown = composeLanguage(currentMd, markdown, target, {});
    }
    const { md, advice } = assembleSave(markdown, currentMd);
    if (body.dry_run) return json({ dry_run: true, valid: true, target, source_version: version, advice });
    const id = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
    // The handle rides as METADATA so delete_card can find this draft from `list()` alone, without
    // reading a megabyte of someone's pictures per key to learn whose it was (reef#2618). The
    // generation rides with it (r3, see genKey): a preview whose put lands after the delete's sweep
    // carries a dead generation, so the renderer never shows it, and its TTL removes it. The stamp is
    // the protection; the re-read after the put only tells the caller.
    await store.put(previewKey(id), md, { expirationTtl: PREVIEW_TTL, metadata: { handle, gen, target, version } });
    // 🔴 tile#399: re-read from the object, like the stamp (currentGen). KV's `gen:` beside the object's
    // stamp answered 409 for a handle deleted and created again (the stamp new, `gen:` still the old
    // one) and left that draft parked; and it passed a draft a delete had overtaken. An object that
    // does not answer here confirms nothing: no URL is handed out, and the draft does not stay parked.
    // r2: nor does a draft whose lifetime changed meanwhile (its URL is never handed out either).
    const unpark = () => store.delete(previewKey(id)).catch(() => {});
    const now = await currentGen(env, store, handle).catch(async (e) => {
      await unpark();
      throw e;
    });
    if (now !== gen) {
      await unpark();
      return json(staleWrite(handle), 409);
    }
    return json({
      // After the cutover (cardsHostStage 'canonical') a preview is rendered on the people's host and the
      // address handed out names it, rather than leaning on the old host's redirect. Before it, the host the
      // API was asked on, as always.
      url: `https://${cardsHostStage(env) === 'canonical' ? CARDS_HOST : url.host}/_preview/${id}`,
      expires_in_seconds: PREVIEW_TTL,
      note: 'Not indexed, not linked, and gone within the hour. It is not the card.',
      // the same report a save gives (cardAdvice): a preview is where a missing picture is cheapest to hear about
      advice,
    });
  }

  // ── a parked preview draft, read back for the owner's editor ──────────────────────────────────
  //
  // 🔴 READ ONLY, and bearer-gated like everything else under `/_api/`. The caller is the platform's
  // server, after its own sign-in and its own seat check — on the handle THIS answer names, which is the
  // one the draft was parked for. A language preview returns its stamp without the markdown.
  const parkedPreview = /^preview\/([^/]+)$/.exec(rest);
  if (parkedPreview) {
    if (method !== 'GET') return json({ error: 'A parked preview is read-only.' }, 405);
    const query = url.searchParams;
    if (query.has('lang') || query.getAll('target').some((target) => target !== 'main')) {
      return languagePreviewRefusal({});
    }
    const { draft, refusal } = await previewForMain(env, store, parkedPreview[1]);
    return refusal || json(draft);
  }

  // ── the parked sandbox draft, read back ────────────────────────────────────────────────────────
  //
  // 🔴 READ ONLY, and bearer-gated like everything else under `/_api/`. The WRITE side is public
  // (`POST /try/park` in card-worker.mjs — a stranger's browser has no token and never will), so the
  // read has to be the guarded half: this is what feelreef's server calls, once, to pick the card up
  // and write it into the new handle. Not deleted on read — a retry after a failed signup must find
  // it still there, and the hour expires it either way.
  const parked = /^try\/(.+)$/.exec(rest);
  if (parked) {
    if (method !== 'GET') return json({ error: 'A parked draft is read-only.' }, 405);
    const id = decodeSegment(parked[1]);
    if (id === null || !TRY_ID_RE.test(id)) return json({ error: 'Bad draft id.' }, 400);
    const draft = await store.get(tryKey(id));
    if (draft == null) return json({ error: 'That draft has expired.' }, 404);
    return new Response(draft, {
      headers: { 'Content-Type': 'text/markdown; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }

  // ── a creator's own domain (reef#1971) ────────────────────────────────────────────────────────
  //
  // Same bearer, same handle grammar; the route is card-vanity.mjs and every write goes through
  // bindVanity / releaseVanity above. Error bodies are CODES (`{error: "vanity_taken"}`), not
  // sentences: the caller is a tool that turns them into the owner's language.
  const vanity = /^vanity\/([^/]+)$/.exec(rest);
  if (vanity) {
    const decoded = decodeSegment(vanity[1]);
    const handle = decoded === null ? '' : decoded.toLowerCase();
    if (!VALID_HANDLE.test(handle)) return json({ error: 'handle_invalid' }, 400);
    const r = await handleVanity({ method, handle, env, readJson: () => readJson(request) });
    return json(r.body, r.status);
  }

  // ── tile#304: one language file of the Card ───────────────────────────────────────────────────
  //
  //   GET    …/<handle>/lang/<tag>        the file, thin, with the main file's asset manifest and its own version
  //   GET    …/<handle>/lang/<tag>/full   the file with the main file's assets lane (a complete file)
  //   PUT    …/<handle>/lang/<tag>        { markdown, create?, base_version?, dry_run? } — base_version is THIS file's
  //   DELETE …/<handle>/lang/<tag>        the file goes (If-Version: <its version>, optional)
  //
  // 🔴 A PATH, NOT `?lang=` on the main routes. On those routes the query is the part a caller most
  // easily loses (a client that rebuilds the URL, a proxy, a copy), and losing it there would turn a
  // translation's save into an overwrite of the main file, or a language's removal into the deletion of
  // the whole Card. A missing path segment is a different route, never a more destructive one. So the
  // main routes refuse `?lang=` outright (`cards_language_use_path`) rather than ignore it.
  const language = /^card\/([^/]+)\/lang\/([^/]+?)(\/full)?$/.exec(rest);
  if (language) {
    const handle = (decodeSegment(language[1]) ?? '').toLowerCase();
    if (!VALID_HANDLE.test(handle)) return json({ error: `Bad handle ${JSON.stringify(language[1])}.` }, 400);
    const asked = decodeSegment(language[2]);
    const tag = asked === null ? null : normaliseTag(asked);
    if (!tag) {
      return json({ error: 'cards_language_tag_invalid', lang: asked ?? language[2],
        why: 'That is not a language tag this engine takes (letters, then hyphen-separated subtags, such as en-US or zh-Hant-TW).' }, 400);
    }
    const wantFull = !!language[3];
    if (method === 'GET') return readLanguage(env, store, handle, tag, wantFull);
    if (wantFull) return json({ error: `${method} not allowed here.` }, 405);
    if (method === 'DELETE') {
      const ifVersion = request.headers.get('if-version');
      if (ifVersion != null && !ifVersion.trim()) return json({ error: 'An If-Version header, when sent, must be the version you read. Nothing was deleted.' }, 400);
      return cardWrite(env, handle, 'language', { kind: 'delete', tag, ...(ifVersion != null ? { ifVersion } : {}) });
    }
    if (method !== 'PUT') return json({ error: `${method} not allowed here.` }, 405);
    const body = (await readJson(request)) || {};
    if (typeof body.markdown !== 'string' || !body.markdown.length) {
      return json({ error: 'A language file needs `markdown` — refusing to write an empty file.' }, 400);
    }
    if (body.base_version != null && typeof body.base_version !== 'string') {
      return json({ error: '`base_version` must be a string — the version of this language file you read.' }, 400);
    }
    // past the size tier a file is saved and served a piece at a time (save-tier.mjs), which only the main
    // file is; a language file that long would be parsed whole beside it, on every page. Asked before any parse.
    if (scanCard(body.markdown, { limit: ON_DEMAND_TILES }).above) {
      return json({ error: 'cards_language_too_large', lang: tag, limit: ON_DEMAND_TILES,
        why: `A language file can hold at most ${ON_DEMAND_TILES} tiles. Nothing was saved.` }, 413);
    }
    // a marker the engine would not read back as written, refused as in a main save
    const fieldError = cardWriteError(body.markdown);
    if (fieldError) return json({ error: fieldError }, 400);
    // the file's own frontmatter: only title and lang, and lang is the tag (languages.mjs)
    const refusal = languageFileRefusal(body.markdown, tag);
    if (refusal) return json(refusal, 422);
    if (body.preview_id !== undefined) return languagePreviewRefusal({ handle, target: tag });
    const base = body.base_version ?? null;
    // the generation at admission, from the handle's object as for a main save (never KV's `gen:`, which may
    // still name a deleted lifetime), and not while a DELETE that failed halfway waits for its retry
    const { gen, settled } = await writeLife(env, store, handle);
    if (!settled) return json(unfinishedDelete(handle), 409);
    const write = { gen, tag, kind: 'put', markdown: body.markdown, base, create: body.create === true };
    const pre = await cardWrite(env, handle, 'language', { ...write, check: true, snapshot: !!body.dry_run });
    const checked = await pre.json();
    if (pre.status !== 200) return json(checked, pre.status);
    // the links: the same three gates a main save passes (scheme, count, Web Risk), on the file as it
    // will be stored. Its bytes do not depend on anything the object holds (the assets lane is dropped,
    // never merged), so what is checked here is exactly what is written.
    const destBase = `${url.origin}/${handle}/`;
    const { destinations: dests, refused } = cardLinkReport(storedLanguageFile(body.markdown), { base: destBase });
    if (refused.length) return json(refusedLinks(refused), 422);
    const many = tooManyLinks(dests, env);
    if (many) return json(many, 422);
    const unsafe = await checkUrls(dests, env);
    if (unsafe) return json({ error: 'card_url_unsafe', url: unsafe.url, threat: unsafe.threat }, 422);
    if (body.dry_run) {
      return json({
        handle, lang: tag, dry_run: true, valid: true, versions: checked.versions, wouldChange: checked.wouldChange,
        message: checked.wouldChange
          ? 'The draft passed checks against the reported versions. Nothing was saved.'
          : 'The draft is identical to the checked file. Saving it again creates a new revision.',
      });
    }
    return cardWrite(env, handle, 'language', write);
  }
  // tile#304 r3 (review r2 #2): POST …/<handle>/lang, no tag — republish the Card's language map. After
  // a rollback to a Worker without language files and forward again, a Card's files are not served
  // until its object is next activated (any API call or alarm republishes what KV lacks; visitors read
  // KV only and never activate it). This forces it, per handle: authenticated like every route here,
  // idempotent, and it changes nothing the object holds. Any other method here is the unknown endpoint
  // it always was.
  const republishRoute = /^card\/([^/]+)\/lang$/.exec(rest);
  if (republishRoute && method === 'POST') {
    const handle = (decodeSegment(republishRoute[1]) ?? '').toLowerCase();
    if (!VALID_HANDLE.test(handle)) return json({ error: `Bad handle ${JSON.stringify(republishRoute[1])}.` }, 400);
    return cardWrite(env, handle, 'language', { kind: 'republish' });
  }
  // the main routes take no language: see above
  // (every route that reads, writes or deletes the main file or its pictures: the bare route, /full, the
  // fenced DELETE, and the asset routes with theirs. A fenced DELETE that kept its headers and gained a
  // `?lang=` would otherwise delete the whole Card with every language file of it.)
  // A distinct path makes an older router refuse the delete after a rollback.
  const card = /^card\/([^/]+)(\/fenced(?:-languages)?)?$/.exec(rest);
  const mainRoute = card || /^card\/[^/]+(?:\/full|\/asset\/[^/]+(?:\/fenced)?)$/.test(rest);
  if (mainRoute && url.searchParams.has('lang')) {
    return json({ error: 'cards_language_use_path',
      why: `A language file has its own address: /_api/${resource}/<handle>/lang/<tag>. This route is the main file's, and takes no ?lang=. Nothing was done.` }, 400);
  }

  const asset = /^card\/([^/]+)\/asset\/([^/]+)$/.exec(rest);
  const fenced = /^card\/([^/]+)\/asset\/([^/]+)\/fenced$/.exec(rest);
  if (card?.[2] && method !== 'DELETE') return json({ error: 'The fenced route only deletes.' }, 405);
  const stop = /^card\/([^/]*)\/stop$/.exec(rest);
  const pool = /^card\/([^/]*)\/pool$/.exec(rest);
  const full = /^card\/([^/]*)\/full$/.exec(rest);
  const lifetime = /^card\/([^/]*)\/lifetime$/.exec(rest);

  // reef#2618 r4: the handle's current generation, from its CardLifetime (the authority, not the KV
  // cache). A caller reads it beside its ownership check and sends it back as DELETE's If-Generation.
  if (lifetime) {
    let handle;
    try { handle = decodeURIComponent(lifetime[1]).toLowerCase(); } catch { handle = ''; }
    if (!VALID_HANDLE.test(handle)) return json({ error: `Bad handle ${JSON.stringify(lifetime[1])}.` }, 400);
    if (method !== 'GET') return json({ error: `${method} not allowed here.` }, 405);
    const { gen } = await askLifetime(env, handle, 'current', { handle });
    return json({ handle, gen });
  }

  if (full) {
    let handle;
    try { handle = decodeURIComponent(full[1]).toLowerCase(); } catch { handle = ''; }
    if (!VALID_HANDLE.test(handle)) return json({ error: `Bad handle ${JSON.stringify(full[1])}.` }, 400);
    if (method !== 'GET') return json({ error: `${method} not allowed here.` }, 405);
    // A concurrent thin read can describe different bytes. Stamp this exact response.
    const { md, stopped, gen, version } = await currentCard(env, store, handle);
    if (md == null) return json({ error: `No card at "${handle}".` }, 404);
    return new Response(md, {
      headers: {
        'Card-Generation': gen, 'Card-Version': version || await cardVersion(md),
        'Content-Type': 'text/markdown; charset=utf-8', 'Cache-Control': 'no-store',
        [SERVING_HEADER]: stopped != null ? 'stopped' : 'serving',
      },
    });
  }

  if (stop) {
    let handle;
    try { handle = decodeURIComponent(stop[1]).toLowerCase(); } catch { handle = ''; }
    if (!VALID_HANDLE.test(handle)) return json({ error: `Bad handle ${JSON.stringify(stop[1])}.` }, 400);
    // A stop belongs to one lifetime, like the body (r3, see genKey): one admitted before a delete lands
    // on the deleted generation's key and cannot stop the next owner's card (codex r2 finding 3).
    // 🔴 tile#399: which lifetime is the object's word (writeGen), at admission and again after the put.
    // By KV's `gen:`, a stop or a resume sent after a delete landed on the ended generation's key and
    // answered `stopped: true` / `false` with the card still serving / still stopped.
    if (method !== 'PUT' && method !== 'DELETE') return json({ error: `${method} not allowed here.` }, 405);
    const meant = request.headers.get('if-generation');
    if (meant != null && !VALID_GEN.test(meant)) return json(badGeneration(handle), 400);
    const life = await writeLife(env, store, handle);
    if (meant != null && !namesLifetime(meant, life)) return json(staleGeneration(handle), 412);
    const { gen } = life;
    const key = stopKey(handle, gen);
    // 🔴 tile#399 r2: a DELETE that failed halfway. The object's generation is one no public page reads
    // until the retry; every page still reads the deleted lifetime by KV's `gen:`. A resume is refused.
    // A stop is the restrictive direction, and the one an owner reaches for when the delete did not
    // take the page down: it is written under the generation the pages read (the one the object last
    // gave KV, and this location's `gen:` if that differs) — never answered `stopped` with the page up
    // — and the answer says the delete is still owed. The retry's sweep removes these stops with the rest.
    if (!life.settled && method === 'DELETE') return json(unfinishedDelete(handle), 409);
    if (method === 'PUT') {
      const body = (await readJson(request)) || {};
      const stopValue = JSON.stringify({
        stopped_at: new Date().toISOString(),
        reason: typeof body.reason === 'string' ? body.reason : '',
      });
      if (!life.settled) {
        const read = new Set([life.served, await generationOf(store, handle)].filter((g) => g != null));
        for (const g of read) await store.put(stopKey(handle, g), stopValue);
        return json({ ...unfinishedDelete(handle), stopped: true,
          why: `"${handle}" is stopped: its public page no longer shows it. Its delete did not finish: retry the DELETE.` }, 409);
      }
      await store.put(key, stopValue);
      if ((await writeGen(env, store, handle, { wrote: true })) !== gen) {
        return meant != null ? json(staleGeneration(handle), 412) : json(staleWrite(handle), 409);
      }
      return json(meant != null ? { handle, stopped: true, gen } : { handle, stopped: true });
    }
    await store.delete(key);
    if (gen === GEN0) await store.delete(legacyStopKey(handle));
    return json(meant != null ? { handle, stopped: false, gen } : { handle, stopped: false });
  }

  // ── the exchange state (tile#336) ─────────────────────────────────────────────────────────────
  //
  // The platform's word on whether this handle is in the exchange: `{ in: true }` or `{ in: false }`,
  // the value its one draw rule settled on. Stored as `in` / `out` under the current lifetime, the way
  // a stop is (see poolKey): one admitted before a delete lands on the ended generation's key, which
  // nothing reads, and is answered 409 `stale_generation`. Anything but a boolean is refused and
  // writes nothing: a guess here would put a link on a page whose owner said no.
  //
  // 🔴 The lifetime is read BEFORE the body, as /stop does (review r1 on #337): a body can take as long
  // as its sender likes, and a generation read after it is whoever owns the handle when it arrives.
  // A lifetime that ended while the body was in flight is refused before anything is written.
  if (pool) {
    let handle;
    try { handle = decodeURIComponent(pool[1]).toLowerCase(); } catch { handle = ''; }
    if (!VALID_HANDLE.test(handle)) return json({ error: `Bad handle ${JSON.stringify(pool[1])}.` }, 400);
    if (method !== 'PUT' && method !== 'DELETE') return json({ error: `${method} not allowed here.` }, 405);
    // 🔴 tile#399: the lifetime is the object's word (writeGen) at all three reads, as for /stop; r2:
    // refused while a DELETE that failed halfway waits for its retry (unfinishedDelete)
    const meant = request.headers.get('if-generation');
    if (meant != null && !VALID_GEN.test(meant)) return json(badGeneration(handle), 400);
    const life = await writeLife(env, store, handle);
    if (meant != null && !namesLifetime(meant, life)) return json(staleGeneration(handle), 412);
    if (!life.settled) return json(unfinishedDelete(handle), 409);
    const { gen } = life;
    const key = poolKey(handle, gen);
    // with the header, "the lifetime changed under this write" is one meaning with one status: 412
    const changed = () => (meant != null ? json(staleGeneration(handle), 412) : json(staleWrite(handle), 409));
    if (method === 'PUT') {
      const body = await readJson(request);
      const inPool = body && typeof body === 'object' ? body.in : undefined;
      if (typeof inPool !== 'boolean') return json({ error: '`in` must be true or false. Nothing was written.' }, 400);
      if ((await writeGen(env, store, handle)) !== gen) return changed();
      await store.put(key, inPool ? POOL_IN : POOL_OUT);
      if ((await writeGen(env, store, handle, { wrote: true })) !== gen) return changed();
      return json({ handle, gen, in: inPool });
    }
    await store.delete(key);
    return json({ handle, gen, in: null });
  }

  // ── the fenced delete_asset (tile#209, reef#2600 door 3) ───────────────────────────────────────
  //
  // DELETE with `If-Version: <the version get_cards gave>`: removed only if the card is still at that
  // version, checked against the card the handle's object holds and removed in one step of its write
  // queue (CardLifetime.assetWrite) — never against a KV read (r2). Every answer
  // carries `fence: "if-version"`, so the caller can tell this route's 404 from "no such route".
  if (fenced) {
    const fence = { fence: 'if-version' };
    let handle, id;
    try { handle = decodeURIComponent(fenced[1]).toLowerCase(); id = decodeURIComponent(fenced[2]); } catch { handle = ''; id = ''; }
    if (!VALID_HANDLE.test(handle)) return json({ error: `Bad handle ${JSON.stringify(fenced[1])}.`, ...fence }, 400);
    if (!VALID_ASSET_ID.test(id)) return json({ error: `Bad asset id ${JSON.stringify(fenced[2])}.`, ...fence }, 400);
    if (method !== 'DELETE') return json({ error: `${method} not allowed here; the fenced route only deletes.`, ...fence }, 405);
    const ifVersion = request.headers.get('if-version');
    if (ifVersion == null || !ifVersion.trim()) {
      return json({ error: 'The fenced delete needs an If-Version header: the version get_cards returned. Nothing was deleted.', ...fence }, 400);
    }
    return cardWrite(env, handle, 'asset', { kind: 'fenced', id, ifVersion }, fence);
  }

  // ── put_asset / delete_asset ───────────────────────────────────────────────────────────────────
  //
  // The read, the checks and the put run in the handle's object, against the card it holds (tile#209,
  // see CardLifetime.assetWrite); only the path is checked here. The answers are what they were.
  if (asset) {
    const handle = (decodeSegment(asset[1]) ?? '').toLowerCase();
    const id = decodeSegment(asset[2]) ?? '';
    if (!VALID_HANDLE.test(handle)) return json({ error: `Bad handle ${JSON.stringify(asset[1])}.` }, 400);
    if (!VALID_ASSET_ID.test(id)) return json({ error: `Bad asset id ${JSON.stringify(asset[2])}.` }, 400);

    if (method === 'PUT') {
      const body = (await readJson(request)) || {};
      // typeof, never String(): see list_cards. A present but non-string value is refused, not coerced.
      if (body.base64 != null && typeof body.base64 !== 'string') return json({ error: '`base64` is not base64.' }, 400);
      if (body.mime != null && typeof body.mime !== 'string') return json({ error: '`mime` must be a string.' }, 400);
      const mime = body.mime || 'image/webp';
      if (!validAssetMime(mime)) return json({ error: '`mime` must be a supported image media type.' }, 400);
      const b64 = (body.base64 || '').replace(/\s+/g, '');
      // the card (404), then the base64 (400), in that order as before — both in the object, which
      // holds the card (tile#209 r2): a KV read here could be a stale miss for a card that exists
      return cardWrite(env, handle, 'asset', { kind: 'put', id, b64, mime });
    }
    if (method === 'DELETE') return cardWrite(env, handle, 'asset', { kind: 'delete', id });
    if (!(await readCard(env, store, handle))) return json({ error: `No card at "${handle}".` }, 404);
    return json({ error: `${method} not allowed here.` }, 405);
  }

  if (card) {
    const handle = (decodeSegment(card[1]) ?? '').toLowerCase();
    if (!VALID_HANDLE.test(handle)) return json({ error: `Bad handle ${JSON.stringify(card[1])}.` }, 400);

    // ── get_cards ─────────────────────────────────────────────────────────────────────────────────
    //
    // Thin by construction. `assets: "inline"` is NOT a parameter here: the fat bytes have explicit
    // exits (`/<handle>.md` publicly while serving, `/_api/card/<handle>/full` for the owner even while
    // stopped), and a backup over a forgotten flag is 99.7% missing on the heaviest real card.
    if (method === 'GET') {
      const cur = await currentCard(env, store, handle);
      if (cur.md == null) return json({ error: `No card at "${handle}".` }, 404);
      const row = { md: cur.md, version: cur.version || await cardVersion(cur.md), stopped: cur.stopped != null };
      // reef#4525: the commit this card is, `{ gen, lifetime, serial }` as its save answered it — or
      // null when the handle's object holds it as no ordered commit (KV's copy, adopted and not yet
      // settled, unknown) or no object is bound. Never a version 0.
      const writable = !!setting(env, 'CARDS_LIFETIMES');
      const capabilities = { remove_languages: writable, preview_target: true, language_create: writable, delete_language_versions: writable, clear_unused_images: writable };
      const facts = { capabilities, serving: servingOf(row), commit: cur.commit || null };
      // A rollback can leave unlisted files in the map. Only listed tags are visible here.
      const { listed, files } = languagesOf(row.md);
      if (!listed.length) return json({ ...mainAnswer(handle, row.md, row.version, listed, {}, new Set()), ...facts });
      // 🔴 tile#304 r3 (review r2 #3): one that lists some combines the main file with its language
      // files (`languages`, and the manifest's `referenced`), so the whole answer is the object's, from
      // one snapshot (CardLifetime languageRead) — never the read above beside the object's files
      const held = await languageHeld(env, handle);
      if (held.status !== 200) return held;
      const answer = await held.json();
      // 🔴 its commit is the object's too, of the same snapshot as its markdown: a save may have landed
      // between the read above and this one, and that read's commit beside this markdown would name new
      // content by an older commit. (`serving` is the stop, which is no part of a commit.)
      if (answer.held !== false) {
        const { commit, ...file } = answer;
        return json({ serving: facts.serving, commit: commitOf({ gen: commit?.gen, commit }), ...file, capabilities });
      }
      // A read-only deployment has the revision map from the same KV read as
      // the main file. A revision identifies immutable bytes, not their version.
      const languages = {}, alsoUsed = new Set();
      for (const tag of files) {
        const rev = cur.languages?.[tag];
        languages[tag] = null;
        if (!rev) continue;
        const md = await store.get(languageKey(handle, cur.gen, tag, rev));
        if (md == null) return json({ error: 'read_failed' }, 503);
        languages[tag] = await cardVersion(md);
        for (const id of referencedAssets(thinCard(md))) alsoUsed.add(id);
      }
      return json({ ...mainAnswer(handle, row.md, row.version, listed, languages, alsoUsed), ...facts });
    }

    // ── save_cards ────────────────────────────────────────────────────────────────────────────────
    if (method === 'PUT') {
      const body = (await readSave(request)) || {};
      if (body.target !== undefined && body.target !== 'main') {
        const target = normaliseTag(body.target);
        return target ? languagePreviewRefusal({ handle, target }) : json({ error: 'cards_preview_invalid_target' }, 400);
      }
      const { remove_languages = [] } = body;
      const removeLanguages = Array.isArray(remove_languages) ? [...new Set(remove_languages.map(normaliseTag))] : null;
      if (!removeLanguages || removeLanguages.includes(null)) {
        return json({ error: 'cards_language_removal_invalid', why: 'Use an array of language tags for `remove_languages`.' }, 400);
      }
      // (bytes are readSave's own: a `literal` in the caller's JSON is a field like any other, and ignored)
      let literal = body.literal instanceof Uint8Array ? body.literal : null;
      if (!literal && (typeof body.markdown !== 'string' || !body.markdown.length)) {
        return json({ error: 'save_cards needs `markdown` — refusing to write an empty card.' }, 400);
      }
      // (a file past the size tier has its fields checked where it is read, by the object)
      const fieldError = literal ? null : cardWriteError(body.markdown);
      if (fieldError) return json({ error: fieldError }, 400);
      // tile#304: a `locales:` line must list language tags, at most MAX_LOCALES (languages.mjs). A file
      // without the line is never asked anything here. (Past the size tier: asked by the object, likewise.)
      const badLocales = literal ? null : localesRefusal(body.markdown);
      if (badLocales) return json(badLocales, 422);
      // the generation is captured HERE, at admission, before Web Risk's network wait (see commitCard).
      // 🔴 tile#399: from the handle's object, with the card it holds (currentCard), not KV's `gen:`.
      // The object refuses a save that names any generation but its own, so where `gen:` still named a
      // deleted lifetime every save of the handle — the one creating it again first — was answered 409
      // `stale_generation`, "deleted or created again while this write was in flight", with no delete
      // in flight. A save admitted in a lifetime that then ends is still refused by the object.
      const live = await currentCard(env, store, handle, { stop: false, lean: true }).catch(asWrite(handle));
      // r2: not while a DELETE that failed halfway waits for its retry — the save would be accepted
      // into a lifetime no public page reads, beside a page that still shows the deleted card
      if (!live.settled) return json(unfinishedDelete(handle), 409);
      const current = live.md == null && !live.large ? null : { md: live.md, version: live.version || await cardVersion(live.md) };
      // the save that replaces a file past the tier needs that one read a piece at a time too
      if (!literal && (live.large || (live.md != null && pastTier(live.md)))) literal = literalOf(body.markdown);
      const saveOp = literal ? 'save-large' : 'save';
      const markdown = literal ? {} : { markdown: body.markdown };
      const destBase = `${url.origin}/${handle}/`;
      // typeof, never String(): see list_cards
      if (body.base_version != null && typeof body.base_version !== 'string') {
        return json({ error: '`base_version` must be a string — the version you read.' }, 400);
      }
      let base = body.base_version ?? null;
      let create = body.create === true;
      if (body.preview_id !== undefined) {
        const { draft, refusal } = await previewForMain(env, store, body.preview_id, handle, live.gen);
        if (refusal) return refusal;
        // Never allow an editor to rebase the draft by substituting a later version.
        if (base != null && base !== draft.base_version) return json({ error: 'cards_preview_stale_source' }, 409);
        base = draft.base_version;
        if (base == null) create = true;
      }

      // 🔴 The lock is checked BEFORE Web Risk, so a conflicted save costs nothing and — more to the
      // point — cannot half-happen. r3 (codex r2 P2): it is checked by the handle's object, against
      // the card IT holds, never against the read above — which is KV's while the object does not yet
      // speak for the card, may be stale, and must not veto a current base_version. The same call
      // answers the size (in bytes) and the structural diff.
      const pre = await cardWrite(env, handle, saveOp, {
        gen: live.gen, ...markdown, base, create, check: true, snapshot: !!body.dry_run,
        // A dry run or an overnamed create must leave an empty handle untouched.
        deferMiss: create && (!!body.dry_run || removeLanguages.length !== 0),
        from: current ? current.version : null, ...(literal ? { destBase } : {}),
      }, {}, literal);
      const checked = await pre.json();
      if (pre.status !== 200) return json(checked, pre.status);
      // Avoid the link check on a mismatch and keep the streamed write header bounded
      // by the live set. Only the comparison in saveCard can authorize the write.
      // A preview without an approval list discovers the affected tags.
      // An explicit list, including [], asks us to validate that choice too.
      if (!body.dry_run || Object.hasOwn(body, 'remove_languages')) {
        const removed = checked.languages_removed || [];
        const refusal = removalRefusal(removed, removeLanguages);
        if (refusal) return json(body.dry_run
          ? { ...refusal, handle, dry_run: true, valid: false, versions: checked.versions, ...(removed.length ? { languages_removed: removed } : {}) }
          : refusal, 409);
      }

      // 🔴 reef#2044 ②: refuse a save that links to a URL Google Web Risk lists. The destinations are
      // the RENDERER's output (card-destinations.mjs), never a markdown parse here — reef#2054 showed
      // a separate extractor drifts from what the visitor actually gets. Fail-open lives in url-risk.
      // (Assembled on the admission read; the object checks it still links the same way if its card differs.)
      // For a file past the size tier the check above has read the links already, off the card the object holds.
      const { destinations: dests, refused } = literal ? { destinations: checked.dests, refused: checked.refused }
        : cardLinkReport(assembleSave(body.markdown, current && current.md).md, { base: destBase });
      // Card link destinations accept only safe URL schemes: a link or picture the renderer would not
      // write (it would show as plain text, or not at all) is refused by name, not stored silently.
      if (refused.length) return json(refusedLinks(refused), 422);
      const many = tooManyLinks(dests, env, checked.destCount);
      if (many) return json(many, 422);
      const unsafe = await checkUrls(dests, env);
      if (unsafe) return json({ error: 'card_url_unsafe', url: unsafe.url, threat: unsafe.threat }, 422);

      if (body.dry_run) {
        return json({
          handle, dry_run: true, valid: true, versions: checked.versions, wouldChange: checked.wouldChange, diff: checked.diff, orphans: checked.orphans,
          advice: checked.advice,
          assets_carried: checked.carried,
          ...(checked.languages_removed ? { languages_removed: checked.languages_removed } : {}),
          message: checked.languages_removed
            ? 'Nothing was written. Removal is permanent. Back up the files in `languages_removed` before naming them in `remove_languages` to save.'
            : checked.wouldChange
              ? 'The draft passed checks against the reported versions. Nothing was saved.'
              : 'The draft is identical to the checked main file. Nothing was saved.',
        });
      }

      // 🔴 tile#209: the write happens in the handle's object, against the card IT holds (r2: never a
      // KV read). It checks base_version again and assembles the save again on the stored assets lane:
      // everything above ran on the admission read, before Web Risk's wait, and a put_asset that landed
      // since — or one KV has not caught up on — would otherwise be erased by a save that "passed" its lock.
      // `from` and `dests` let it tell whether what it writes is still what Web Risk checked.
      const written = await cardWrite(env, handle, saveOp, {
        gen: live.gen, ...markdown, base, create, destBase, removeLanguages,
        ...(literal ? { from: checked.version, destKey: checked.destKey } : { from: current ? current.version : null, dests }),
      }, {}, literal);
      const res = await written.json();
      if (written.status !== 200) return json(res, written.status);
      // the handle lives again: a deleted card's tombstone goes the moment a card is back under it
      // (after the write landed, so a failed save never un-says the old delete)
      // A read, not a blind delete: a read is the cheaper KV operation, and almost every create
      // finds no tombstone.
      if (res.created && (await store.get(goneKey(handle))) != null) await store.delete(goneKey(handle));
      return json({
        handle,
        version: res.version,
        // reef#2725 — which commit this save was: `{ gen, lifetime, serial }`, ordered by (lifetime,
        // serial) for the handle. A consumer that must not let an older save's derived copy (the
        // reef.cards /draw snapshot) replace a newer one compares this, never the version.
        ...(res.commit ? { commit: res.commit } : {}),
        bytes: res.bytes,
        created: res.created,
        wouldChange: res.wouldChange,
        diff: res.diff,
        assets_carried: res.carried,
        ...(res.cache ? { cache: res.cache } : {}),
        // tile#304: the language files this save removed (their tags left `locales:`); absent when none
        ...(res.languages_removed ? { languages_removed: res.languages_removed } : {}),
        images_cleared: res.images_cleared,
        images_not_removed: res.images_not_removed,
        ...(res.image_cleanup_skipped ? { image_cleanup_skipped: true } : {}),
        orphans: res.orphans,
        // what the card looks wrong for and nothing else says: a picture id the store does not hold, a
        // picture only linked, a profile with no avatar (cardAdvice). Reported, like orphans.
        advice: res.advice,
      });
    }

    // ── delete_card (reef#2618) ──────────────────────────────────────────────────────────────────
    if (method === 'DELETE') {
      let deleted;
      // 🔴 r16 (codex r2 #1): only an ABSENT header is the unfenced legacy path. A header that is
      // present must be a generation — `0` or what `newGen` makes — or nothing is touched: HEAD's
      // `meant || null` read an empty value as "no header" and rotated whatever lifetime was current.
      const meant = request.headers.get('if-generation');
      if (meant != null && !VALID_GEN.test(meant)) {
        return json({ error: 'bad_generation', why: `If-Generation must be the "gen" GET /_api/${resource}/${handle}/lifetime returned (or be left out). Nothing was deleted.` }, 400);
      }
      const ifVersion = card[2] ? request.headers.get('if-version') : null;
      if (card[2] && (!meant || !ifVersion?.trim())) {
        return json({ error: 'The fenced delete needs If-Generation and If-Version.' }, 400);
      }
      const raw = request.headers.get('if-language-versions');
      const needsLanguages = card[2] === '/fenced-languages';
      const ifLanguages = raw == null ? null : parseLanguageVersions(raw);
      if (needsLanguages ? !ifLanguages : raw != null) return json({ error: 'bad_language_versions' }, 400);
      try { deleted = await deleteCard(env, handle, meant, ifVersion, ifLanguages); } catch (e) {
        if (e instanceof StaleVersion) {
          if (e.languageConflict) return json({ conflict: true, fence: 'if-language-versions', current: e.current }, 409);
          return json({ conflict: true, fence: 'if-version', current: e.current, why: `"${handle}" is not at the version this delete named (If-Version). Nothing was deleted.` }, 409);
        }
        if (e instanceof StaleLifetime) {
          if (!card[2]) return json({ error: 'stale_generation', why: `"${handle}" is no longer in the lifetime this delete was checked against. Nothing was deleted.` }, 412);
          return json({ error: 'stale_generation', why: `"${handle}" is no longer in the lifetime this delete named (If-Generation): that lifetime has ended, by another delete or by an earlier try of this one that did not finish. This request deleted nothing, but the card it named may already be gone. Read the lifetime again before treating the card as intact.` }, 412);
        }
        if (e instanceof LanguageDeleteRefused) {
          return json({ error: 'delete_failed', outcome: 'not_deleted', retry: true, why: 'Nothing was deleted. Try again later.' }, 503);
        }
        if (e instanceof FenceUnconfirmed) {
          return json({ error: 'delete_failed', outcome: 'not_deleted', retry: true, why: `"${handle}" was not deleted: the card held for it could not be confirmed against the store just now. Nothing was deleted. Try again in a minute.` }, 503);
        }
        if (e instanceof OutcomeUnknown) {
          return json({ error: 'delete_failed', outcome: 'unknown', why: `The outcome of deleting "${handle}" is unknown: the delete was sent and a later step did not finish. The lifetime may already have ended and the card may already be gone. Read the lifetime again: if the generation changed, finish with If-Version 'absent'; if it did not, try again.` }, 503);
        }
        if (!(e instanceof EndNotAcknowledged)) throw e;
        // the lifetime object or a host did not acknowledge: KV is untouched, the card is still live,
        // and a retry delivers what is still owed (see deleteCard)
        return json({ error: 'delete_failed', why: `"${handle}" was not deleted: its domain binding could not be ended. Try again.` }, 503);
      }
      return json({ handle, deleted, ...(ifVersion ? { checked_version: ifVersion } : {}),
        ...(ifLanguages ? { checked_languages: ifLanguages } : {}) });
    }
    return json({ error: `${method} not allowed here.` }, 405);
  }

  return json({ error: `No such endpoint: ${url.pathname}` }, 404);
}

export const _internal = { sha256Hex, timingSafeEqualHex, VALID_HANDLE, VALID_ASSET_ID };
