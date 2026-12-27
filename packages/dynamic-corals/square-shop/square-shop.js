// @ts-nocheck — plain untyped JS (checker pragma only, no logic change); a
// consumer with strict `checkJs` (e.g. feelreef) needs this to vendor the
// file unmodified rather than fork a typed copy.
// @tile/dynamic-corals — square-shop.
//
// The first dynamic coral (see ../README.md for the mount contract this file
// implements). Renders a seller's OWN live catalog — feelreef never stores or
// caches the product data; every view re-fetches fresh from the feelreef
// backend, which itself proxies the seller's own connected payment account
// (non-custodial, "REEF with Checkout" — 0% cut, feelreef is never in the funds
// path). Visibility of what shows here is controlled ENTIRELY by the seller on
// their own processor (on Square, item `ecom_visibility`); feelreef is never the
// source of truth for the catalog.
//
// The name is historical: the catalog read and the cart checkout go to the
// backend's PROCESSOR-NEUTRAL `/api/v2/shop/*` surface, which serves a seller on
// Square and a seller on Stripe alike. The instant Buy below is the one call
// still on the Square-specific surface — see the note above `startCheckout`.
//
// Two buy modes:
//   • instant (default) — each card has a Buy button that jumps straight to a
//     one-item hosted checkout. SQUARE SELLERS ONLY (see `startCheckout`).
//   • cart (data-cart="1") — add/adjust quantities, one Checkout for the whole
//     cart (a single multi-line order). Opt-in, so existing embeds keep the
//     instant behavior untouched. Works on either processor.
//
// Config (data-* attributes on the container):
//   data-guild-id        (optional*) — the Discord community this shop belongs to.
//   data-site-id         (optional*) — the site this shop belongs to.
//                        *EXACTLY ONE of the two is required, and the guild wins when both are
//                        present (see shopLocator — one rule, used for the catalog query AND
//                        for the checkout body). A host that supplies NEITHER is a
//                        misconfigured embed and still gets the error line below.
//   data-api-base        (optional) — override the feelreef backend origin.
//   data-cart            (optional) — "1" enables cart mode. "header" is cart mode with the panel
//                          handed to a header drawer; "bottom" is cart mode with the panel under
//                          the products and a bar at the bottom of the screen that leads to it
//                          (see createBottomBar).
//   data-collect-shipping (optional) — "1" makes the hosted checkout collect a
//                          shipping address (physical merch): the cart checkout and
//                          the instant Buy, not a subscription. Fees stay the seller's
//                          own concern (baked into prices) — this widget never runs
//                          a shipping-rate engine.
//   data-buy-label       (optional) — instant buy-button text (default "Buy").
//   data-add-label       (optional) — cart add-button text (default "Add").
//   data-checkout-label  (optional) — cart checkout text (default "Checkout").
//   data-subtotal-label  (optional) — read into labels.subtotal, but NOTHING renders
//                          it: the panel's own heading is data-cart-heading, and the
//                          total row is unlabelled except on a JPY shop, where it
//                          carries the fixed 「合計（税込）」 (see subtotalLabel below —
//                          a tax statement follows the merchant's currency, so it is
//                          deliberately not something a site can overwrite).
//   data-checkout-pending-label (optional) — what a buy/checkout button says while
//                          its request is in flight (default "Taking you to
//                          payment…"). A host that passes localized labels should
//                          pass this one too, or its buyers get the English default
//                          on the one screen where they are waiting.
//   data-empty-label     (optional) — connected-but-no-items text.
//   data-unconnected-label (optional) — seller hasn't linked Square text.
//   data-error-label     (optional) — network/API failure text.
//   data-not-open-label  (optional) — shown instead of it when the catalog read is refused because
//                          the shop's checkout is not active (403 checkout_module_not_activated).
//   data-checkout-error-label      (optional) — generic "couldn't start checkout".
//   data-checkout-busy-label       (optional) — too many attempts (429).
//   data-checkout-closed-label     (optional) — shop not taking orders (404).
//   data-checkout-again-label      (optional) — that attempt was already started (409).
//   data-checkout-unavailable-label (optional) — backend not answering (5xx).
//   data-cart-limit-message (optional) — shown in the cart panel when the basket holds more lines
//                          than the backend will take, in place of a checkout that could only be
//                          refused. Keeps the {lines} / {max} / {over} placeholders.
//   data-mixed-currency-message (optional) — shown in the cart panel while the basket holds
//                          products in more than one currency, which no single checkout can take.
//   data-checkout-note   (optional) — small localized line under the CART checkout button, saying
//                          the payment page itself is Square's own and (today) always Japanese —
//                          finding #12, 2026-09-03 cold-read: a zh-TW/en-US shopper reached the
//                          hosted Square page with zero warning that it would suddenly be in
//                          Japanese. Defaults per shop locale (see LABEL_DICTIONARIES); pass an
//                          EMPTY STRING to suppress it entirely (a seller who has since localized
//                          their own Square page, or just wants it gone) — that is different from
//                          leaving the attribute off, which takes the localized default.
//   (the *-label attrs let a zh-TW page pass native strings.)
//
// Usage:
//   <div data-dynamic-coral="square-shop" data-guild-id="123" data-cart="1"></div>
//   <script type="module" src=".../square-shop.js"></script>

// 🔴 A **SITE** coral — no Card can embed it. If you got here wondering which backend it talks to,
// read ./README.md: the answer is "the one the page names", and the line below is only the
// fallback for a page that names none.
//
// 🔴 NO HOSTNAME LIVES HERE. This repo is public and generic; which origin a particular
// deployment's embeds fall back to is that deployment's business, and a hostname committed here
// would be a fact about somebody's infrastructure published under an MIT licence. The neutral
// value is EMPTY; a deployment supplies its own at build time via `build.mjs --defaults <file>`,
// which rewrites exactly this line by the marker on it.
//
// 🔴 The guard for "the substitution did not happen" is at BUILD time, not here: build.mjs
// refuses to write a registry artifact that still carries an unsubstituted marker. A runtime
// refusal was considered and rejected — it would have to fire before the SSR fast path, so a
// mis-built artifact would BLANK a grid the edge had already rendered correctly, and the existing
// failure path (an empty base fetches an origin that does not serve the route → the honest error
// line below) is already loud enough. A safety device on the hot path has to be free.
const DEFAULT_API_BASE = ''; /*coral-default:apiBase*/
const SELECTOR = '[data-dynamic-coral="square-shop"]';
const PREFIX = 'dc-square-shop';
// Transitional mobile tap-target class kept alongside `.${PREFIX}-cart-slot` until no site CSS uses it.
const LEGACY_SLOT_CLASS = 'soda-shop-cart-slot';
const CART_STORE_PREFIX = 'dc-square-shop-cart:';
// The lines ONE checkout attempt actually sent, written under the ref that names that attempt.
//
// 🔴 It exists because of what the paid completion page could not otherwise know. That page lives
// in the SITE's `_worker.js` (shop-function-template.js), not in this coral, and until 0.11.16 it
// emptied the whole basket on `state === 'paid'`. That was harmless while the basket could only
// ever hold rows that had just been sold — and stopped being harmless the moment a basket could
// deliberately keep a row the checkout left behind (a variation the catalog in hand did not
// confirm). Nothing in the outcome payload can repair it there: `lines` carry `name`/`qty`/
// `amount_minor` and no variation id at all (reef `apps/rsp/src/commerce/provider-orders.ts`
// #shopCheckoutOutcomeFromProjection), so the only page that knows which rows went to the till is
// THIS one, at the moment it sends them.
//
// Written only on a checkout that actually redirects, cleared by the completion page it is for,
// and swept of anything older than a week on the next write — an abandoned attempt leaves one
// small row behind, not a growing pile. 🔴 A completion page that finds no record removes the
// whole key, which is exactly what every version before this one did: an OLDER coral writes no
// record, and its shopper must not end up with a basket that is never cleared.
const SOLD_STORE_PREFIX = 'dc-square-shop-sold:';
const SOLD_RECORD_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const RETURN_PARAM = 'dc_shop'; // legacy Square return marker; never proves payment

// The document-root attribute a site's `_site.md` declaration stamps (see
// packages/sitetile/astro/src/lib/dynamic-coral-css.mjs, the renderer/emitter-side definition of
// the same attribute and token). This file is `bundle:false` — it IS the registry artifact, no
// build step touches it — so it cannot import that module; the two literals are duplicated here
// instead of adding a new cross-package dependency to a widget meant to mount on any host page.
const DYNAMIC_CORAL_CSS_ATTR = 'data-dynamic-coral-css';
const DYNAMIC_CORAL_CSS_LAYERED = 'layered';

/** Wrap `css` in `@layer reef.corals { … }` when the document root declares the layered mode;
 *  return it byte-for-byte unchanged otherwise. Absent attribute means legacy, and legacy must
 *  stay exactly what it always was — a site that never rebuilds still gets this widget through
 *  the fleet-wide channel repoint. */
function withDynamicCoralCssLayer(css) {
	const root = typeof document !== 'undefined' ? document.documentElement : null;
	const layered = !!root && typeof root.getAttribute === 'function' &&
		root.getAttribute(DYNAMIC_CORAL_CSS_ATTR) === DYNAMIC_CORAL_CSS_LAYERED;
	return layered ? `@layer reef.corals {\n${css}\n}` : css;
}

let stylesInjected = false;

// ── persistent cart ──────────────────────────────────────────────────────
// The cart lives in localStorage (keyed by the storefront) so it survives reloads AND
// navigation to a product's own page — a per-page-load cart would evaporate
// the moment a shopper clicked through to a detail page.
//
// 🔴 The key is the GUILD wherever there is one, character for character, forever. It is
// persisted on the shopper's own machine, so a key that moved would not migrate a basket —
// it would silently empty it on the next visit. A site with no guild is keyed by its site id,
// which is the case that had no basket to lose. Same guild-preferred rule as the wire
// locator, for the same compatibility reason.
function cartStore(storeId) {
	return CART_STORE_PREFIX + storeId;
}

function storageAvailabilityNotice(available, labels) {
	return available ? '' : ((labels && labels.storageNotice) || '');
}

// A stored row, as this file reads it back. ONE shape lives under this key:
//
//   [variationId, qty]        what every writer of this basket has always written — this file,
//                             the product page's own inline script, and the feelreef fork
//
// 🔴 HELD IS DERIVED, AND IT IS NEVER WRITTEN DOWN. Whether a row is sellable is a question about
// the CATALOG IN HAND, which is a fact about this page load; the shopper's disk holds what they
// put in the basket and nothing else. 0.11.15 tried the other way — it marked an unconfirmed row
// on disk as `[variationId, 0, qty]` so that two readers it could not change would count it as
// nothing — and the marking is taken back out here. A marking on disk is a fact that every writer
// of the key has to agree about, and only one of the three was ever taught it: the product page's
// Add button read slot 1, added one to the 0, and a shopper's 3 became a 1 at the till; the paid
// completion page deleted the whole key, including rows that were never in the order. See
// ./PROVENANCE.md § 0.11.16 for the full account.
//
// `cartRowQty` still READS the 0.11.15 shape, so a basket that met that version keeps its
// quantity, and the next persist writes the row back with two elements (one-time, and byte
// compatible with every reader that came before).
//
// The quantity a stored row means. MIRRORED BYTE FOR BYTE from the one implementation in
// ../shared/cart-badge-count.mjs; ../shared/cart-badge-count.test.mjs is what stops the two
// drifting. It is a mirror and not an import because this file is published as a RAW artifact
// (build.mjs stamps it and never bundles it) and is vendored into feelreef unmodified — the same
// arrangement, for the same reason, as ../shared/close-button.mjs and the QR coral.
function cartRowQty(e) { if (!Array.isArray(e)) return 0; const a = parseInt(e[1], 10) || 0, b = e.length > 2 ? (parseInt(e[2], 10) || 0) : 0, q = a > b ? a : b; return q < 1 ? 1 : (q > 99 ? 99 : q); }

function cartRowsFrom(entries) {
	const rows = [];
	for (const e of entries) {
		if (!Array.isArray(e)) { rows.push({ foreign: e }); continue; }
		const vid = String(e[0] || '');
		if (!vid) { rows.push({ foreign: e }); continue; }
		rows.push({ vid, qty: cartRowQty(e) });
	}
	return rows;
}

// The exact array that goes on disk for a given cart: sendable rows first, in the Map's order,
// then the kept-unsellable ones, then anything a previous writer left that this file does not
// understand — carried through byte for byte rather than tidied away. Nothing is ever omitted:
// this function is the reason a write-back cannot lose a row.
//
// 🔴 A held row is written EXACTLY like a sellable one. On disk the two are indistinguishable,
// which is the point: the difference lives in the catalog this page was handed, and a reader that
// was handed a different catalog — an older coral, the fork, another tab — must be free to reach
// its own conclusion about the same bytes rather than inherit ours.
function cartStorageEntries(cart) {
	const out = [...cart.entries()].map(([vid, qty]) => [vid, qty]);
	for (const [vid, qty] of (cart.unavailable || new Map())) out.push([vid, qty]);
	for (const value of (cart.foreign || [])) out.push(value);
	return out;
}

// 🩸 RECONCILE IS NOT ALLOWED TO DELETE. The version before this one wrote the reconciled basket
// back, which closed the badge-vs-POST split and opened something worse: it rested on a premise
// written in its own comment — "the fetch path answers with the seller's whole catalog by
// definition" — and that premise is FALSE on the legacy Python backend a live shop runs on today.
// `apps/mixfairy/services/payments/byo/square_catalog.py#fetch_catalog_items` calls Square's
// `search-catalog-items` ONCE and discards the cursor (there is no `cursor` anywhere in that
// file), so a catalog longer than one page arrives HTTP 200, non-empty and SHORT. That backend
// defect is tracked as reef#593 — it is the only place it can be repaired; nothing here
// can fetch back the half of a catalog that was never sent. Reconciling
// against that and writing the result back is not a stale-row cleanup; it is deleting, from the
// shopper's own machine, irreversibly, rows the seller still sells. Measured as review round 2's
// P1-1: four sibling rows gone in one load, and gone for good — the next load with a whole
// catalog could not bring them back, because the record was no longer there to read.
//
// So the split is between STORAGE and the SENDABLE SET, not between a row and the bin:
//   • every row stays on disk, whatever the catalog in hand says;
//   • the rows whose variation the catalog CONFIRMS are the cart proper — the POST, the total,
//     the ref key, the line cap, the badge;
//   • the rest are `cart.unavailable` — shown in the panel, with their quantity and their own
//     remove button, excluded from the POST, and restored the moment the catalog names them
//     again.
// A truncated catalog therefore costs a shopper a few greyed lines for one load, which is what a
// display problem should cost. Only the shopper deletes a row.
function loadPersistedCart(storeId, catalogByVariation) {
	const cart = new Map();
	cart.storageAvailable = true;
	// Rows kept but not sellable against the catalog in hand. Always present, so every caller
	// (and the fork) can read it without a guard.
	cart.unavailable = new Map();
	cart.foreign = [];
	// The stored bytes this in-memory basket is built from (tile#328): bytes this tab read AND took
	// in, or bytes it wrote itself. Never bytes it only looked at — see persistCart and rebaseCart.
	cart.seen = null;
	let raw;
	try {
		raw = window.localStorage.getItem(cartStore(storeId));
	} catch {
		cart.storageAvailable = false;
		return cart; // storage disabled — start empty, cart still works in-memory
	}
	if (raw === undefined) raw = null;
	cart.seen = raw;
	if (!raw) return cart;
	let entries;
	try {
		entries = JSON.parse(raw);
	} catch {
		cart.storageAvailable = false;
		return cart;
	}
	if (!Array.isArray(entries)) { cart.storageAvailable = false; return cart; }
	fillCartFrom(cart, entries, catalogByVariation);
	// The ONE automatic write, and there is now almost nothing left for it to do: the same ids and
	// the same quantities, in this file's own order, with any 0.11.15 three-element row collapsed
	// back to two. Written only when the bytes actually change, so an ordinary basket — held rows
	// included, since they are written like every other row — is not rewritten at all and fires no
	// `dc-cart-changed`.
	if (JSON.stringify(cartStorageEntries(cart)) !== raw) {
		persistCart(storeId, cart);
		// Whatever another tab wrote in the meantime is taken in now, not on its event (tile#328).
		rebaseCart(storeId, cart, catalogByVariation);
	}
	return cart;
}

// Sort stored rows into the cart: sellable against the catalog in hand, held, or foreign. Shared by
// the first read above and by rebaseCart below, so a basket re-read from another tab is held against
// the catalog exactly the way the first one was.
function fillCartFrom(cart, entries, catalogByVariation) {
	for (const row of cartRowsFrom(entries)) {
		if (!row.vid) { cart.foreign.push(row.foreign); continue; }
		// The index this is held against must know EVERY variation the catalog sells, not one
		// per item — see cartCatalogByVariation() below for what a per-item index silently ate.
		//
		// 🩸 THE FORK STILL EATS THEM. `apps/feelreef/src/lib/dynamic-corals/square-shop/
		// square-shop.js` in the private `reef` repo is a vendored copy of this file at 0.11.5,
		// pinned by sha256 in `apps/feelreef/src/lib/corals/square_shop/vendor-pristine.test.ts`,
		// and it still holds this same line against a per-item index — so feelreef's own SPA cart
		// loses the shopper's sibling variants exactly as this one did. Tracked as reef#592
		// and in ./PROVENANCE.md § "Still open". The repair there is a RE-VENDOR of this file plus a
		// new sha, never a hand-patch of this one line: hand-patching makes the pin guard a file no
		// build can reproduce. ./cart-variant-collapse.test.mjs is the basket that decides it either
		// way, and it is the test to port with the file.
		if (catalogByVariation.has(row.vid)) cart.set(row.vid, row.qty);
		else cart.unavailable.set(row.vid, row.qty);
	}
}

// 🔴 Every caller that changes the basket on a shopper's action calls rebaseCart first (tile#328),
// so what is written here is never an in-memory copy older than the stored basket — and calls it
// again right after, so whatever another tab wrote in between is taken in before anything is drawn.
//
// 🩸 THE BASELINE IS WHAT THIS TAB WROTE, NOT WHAT IT READS BACK. The first 0.11.21 draft read the
// key back after writing and kept THAT as `cart.seen`. Another process can write between the two
// calls (the paid completion page settling the order), and then `cart.seen` named bytes this basket
// was never built from: the paid lines stayed in memory, while the settle's own `storage` event and
// the Checkout re-read both compared equal to `cart.seen` and did nothing — the panel kept the paid
// lines and Checkout sent them. A baseline may only ever hold bytes this basket was built from.
function persistCart(storeId, cart) {
	try {
		const written = JSON.stringify(cartStorageEntries(cart));
		window.localStorage.setItem(cartStore(storeId), written);
		// Only once the write was accepted: a refused write leaves the stored basket, and the
		// baseline, as they were, and this tab's unwritten change stays a change.
		cart.seen = written;
	} catch {
		cart.storageAvailable = false;
		// storage disabled/full — cart still works in-memory this session
	}
	// Same-tab localStorage writes don't fire the 'storage' event on THIS window (only other tabs
	// get that) — this is what lets the header cart badge react on this same page. Single choke
	// point: every cart mutation in this file (add/±qty/remove) goes through commit → here.
	try { window.dispatchEvent(new CustomEvent('dc-cart-changed')); } catch {}
}

// ── a basket another tab changed (tile#328) ──────────────────────────────
//
// 🩸 A shop tab reads the basket once, when it mounts, and keeps it in memory. Through 0.11.20 its
// next add/±/remove wrote that whole in-memory copy back over the key. If the paid completion page
// (another tab, or this same tab later, after a Back navigation) had taken the order's lines off in
// between, that write put them back: the visitor could check out, and pay for, the same lines again.
// The completion page cannot prevent it; the stale copy lives here.
//
// Two parts, both synchronous, no lock and no async protocol (tile#84 showed those cost more than
// they save):
//   1. renderCart listens for `storage` on the cart key (and for `pageshow` from the back/forward
//      cache, where no `storage` event is delivered) and re-reads the basket, so the screen shows
//      what is stored.
//   2. rebaseCart runs immediately before every write this file makes on a shopper's action, and
//      before a checkout is sent. It catches the change whose `storage` event has not been handled
//      yet: the click and the event are separate tasks and either can run first.
//
// WHY A MERGE AND NOT A REFUSAL. Refusing the write when the stored basket moved would lose the
// click that caused it: an Add pressed in this tab would do nothing. Overwriting is the defect. A
// three-way merge keeps both: start from the stored basket as it is NOW, and apply only what this
// tab changed since the stored bytes it last took in or wrote (`cart.seen`). See mergeCartEntries.
//
// After every write, the stored basket is read once more and merged the same way (the base is then
// exactly what was written, so the result is exactly what is stored now). A write from another tab
// that lands between this tab's write and that read is taken in at once, never just recorded.
//
// What is not covered: the read and the write are two calls, and a write from another PROCESS can
// land between them. That window is two adjacent synchronous calls (it was a whole browsing session).
// Closing it would need a lock every writer of the key takes, and those writers ship on three
// different deploys.

// The quantity per variation in a stored array. A row named twice counts as the last one, the way
// fillCartFrom's Map reads it. Rows that are not [id, qty] are not in the index.
function cartQtyIndex(entries) {
	const out = new Map();
	for (const row of cartRowsFrom(Array.isArray(entries) ? entries : [])) {
		if (row.vid) out.set(row.vid, row.qty);
	}
	return out;
}

// One line, three-way: `base` is what this tab last saw stored, `ours` is this tab's quantity now,
// `theirs` is what is stored now. 0 means "no such line".
function mergedCartQty(base, ours, theirs) {
	// This tab did not change the line, so the stored basket decides. This is the rule that keeps a
	// settled line settled: the paid completion page removed it, and this tab has no say.
	if (ours === base) return theirs;
	// This tab removed the line (×, or − down to nothing). It stays removed, whatever another tab
	// did to it meanwhile; the shopper watched it leave the basket.
	if (ours === 0) return 0;
	// This tab changed the quantity. Apply the change, not the number: a + on a line showing 2,
	// whose 2 were paid for in another tab, adds one line, not three.
	const q = theirs + (ours - base);
	return q < 1 ? 0 : (q > 99 ? 99 : q);
}

/**
 * The basket to write, given the stored basket this tab last saw (`base`), the one it holds now
 * (`ours`, which includes the shopper's latest action) and the one stored now (`theirs`). All three
 * are arrays in the stored shape. Pure: it reads and writes nothing.
 *
 *   • a line this tab did not touch is whatever `theirs` says, so a line another tab REMOVED is not
 *     put back, and a line another tab ADDED is kept;
 *   • a line this tab removed stays removed;
 *   • a quantity this tab changed is applied as a change to the stored quantity, so a line this tab
 *     ADDED is always there, even if `theirs` has never heard of it.
 *
 * Order: `theirs` order, then lines only this tab has, in this tab's order. Rows that are not
 * [id, qty] come from `theirs` byte for byte, like every other write of this key.
 */
function mergeCartEntries(base, ours, theirs) {
	const b = cartQtyIndex(base);
	const o = cartQtyIndex(ours);
	const t = cartQtyIndex(theirs);
	const out = [];
	const done = new Set();
	for (const row of cartRowsFrom(Array.isArray(theirs) ? theirs : [])) {
		if (!row.vid) { out.push(row.foreign); continue; }
		if (done.has(row.vid)) continue;
		done.add(row.vid);
		const q = mergedCartQty(b.get(row.vid) || 0, o.get(row.vid) || 0, t.get(row.vid));
		if (q > 0) out.push([row.vid, q]);
	}
	for (const [vid, qty] of o) {
		if (done.has(vid)) continue;
		const q = mergedCartQty(b.get(vid) || 0, qty, 0);
		if (q > 0) out.push([vid, q]);
	}
	return out;
}

// The stored bytes as rows: [] for no key, null for bytes that are not a JSON array (nothing to
// merge with).
function storedCartEntries(raw) {
	if (raw === null || raw === undefined || raw === '') return [];
	try {
		const parsed = JSON.parse(raw);
		return Array.isArray(parsed) ? parsed : null;
	} catch {
		return null;
	}
}

/**
 * Bring `cart` (in memory) up to the stored basket, keeping what this tab changed since the stored
 * bytes it is built from (`cart.seen`). Returns whether the basket this tab shows changed. Mutates
 * `cart` in place: renderCart's closures and an in-flight checkout hold this very Map.
 *
 * Nothing changes when the stored bytes are the ones this tab last saw, when storage cannot be read
 * (storage disabled: the cart is in memory only, as before), or when the stored bytes are not a
 * basket at all (the next write replaces them, as before).
 */
function rebaseCart(storeId, cart, catalogByVariation) {
	let raw;
	try {
		raw = window.localStorage.getItem(cartStore(storeId));
	} catch {
		return false;
	}
	if (raw === undefined) raw = null;
	if (raw === cart.seen) return false;
	const theirs = storedCartEntries(raw);
	if (theirs === null) return false;
	const before = cartStorageEntries(cart);
	const merged = mergeCartEntries(storedCartEntries(cart.seen) || [], before, theirs);
	cart.clear();
	cart.unavailable.clear();
	cart.foreign = [];
	fillCartFrom(cart, merged, catalogByVariation);
	cart.seen = raw;
	return JSON.stringify(cartStorageEntries(cart)) !== JSON.stringify(before);
}

// One set of window listeners per mounted root: a re-mount on the same root (feelreef's SPA wrapper)
// stops the previous mount's listeners instead of adding a second set.
const cartSyncStops = typeof WeakMap === 'function' ? new WeakMap() : null;

// Sweep the records of attempts that were never completed. Guarded on `length`/`key` rather than
// assuming them: this file runs against several test doubles and a feelreef wrapper, and a storage
// object that only implements get/set/remove must lose the sweep, never the record.
function pruneSoldRecords(now) {
	try {
		const ls = window.localStorage;
		if (!ls || typeof ls.length !== 'number' || typeof ls.key !== 'function') return;
		const stale = [];
		for (let i = 0; i < ls.length; i++) {
			const k = ls.key(i);
			if (!k || k.indexOf(SOLD_STORE_PREFIX) !== 0) continue;
			let t = 0;
			try { t = Number((JSON.parse(ls.getItem(k) || '{}') || {}).t) || 0; } catch { t = 0; }
			if (!t || now - t > SOLD_RECORD_TTL_MS) stale.push(k);
		}
		for (const k of stale) ls.removeItem(k);
	} catch {
		// storage disabled — there is nothing to sweep and nothing to report
	}
}

// Write down what this attempt is sending, before handing the shopper to the payment page.
function recordSoldLines(ref, items) {
	if (!ref) return;
	try {
		window.localStorage.setItem(SOLD_STORE_PREFIX + ref, JSON.stringify({
			t: Date.now(),
			ids: items.map((line) => String(line.variation_id)),
			// 0.11.19 (tile#40): how many of each went, so the completion page can take exactly that
			// many off the row as it stands when the order is confirmed — the row may have grown in
			// another tab meanwhile. `ids` stays for a completion page from 0.11.16–0.11.18, which
			// reads only that; this key is ignored by it.
			lines: items.map((line) => [String(line.variation_id), Math.max(1, parseInt(line.quantity, 10) || 1)])
		}));
	} catch {
		// storage disabled/full — the completion page falls back to clearing the whole basket,
		// which is what it did for every version before this one
	}
	pruneSoldRecords(Date.now());
}

function clearPersistedCart(storeId) {
	try {
		window.localStorage.removeItem(cartStore(storeId));
	} catch {
		// nothing to clear
	}
}

// Old checkout links return to ?dc_shop=done. The marker is not proof of payment:
// only carry a known bearer ref to the verified completion route, and never clear here.
function consumeCheckoutReturn() {
	try {
		const url = new URL(window.location.href);
		if (url.searchParams.get(RETURN_PARAM) === 'done') {
			const ref = url.searchParams.get('ref');
			if (!ref) return;
			const base = url.pathname.replace(/\/$/, '');
			window.location.replace(`${base}/complete?ref=${encodeURIComponent(ref)}`);
		}
	} catch {
		// non-browser / bad URL — nothing to consume
	}
}

function checkoutCompletionUrl(clientRequestRef, shopPath) {
	try {
		const path = (shopPath || window.location.pathname).replace(/\/$/, '');
		return `${window.location.origin}${path}/complete?ref=${encodeURIComponent(clientRequestRef)}`;
	} catch {
		return undefined;
	}
}

function injectStyles() {
	if (stylesInjected) return;
	stylesInjected = true;
	const style = document.createElement('style');
	// Theme-fit: consume the host's design tokens (sitetile exposes --gd-*;
	// every value falls back so the widget still looks right on a host that
	// defines none, e.g. feelreef). This is why the buy button turns purple on
	// a themed host squares it / teal on a bare host — one widget, fits in.
	const css = `
.${PREFIX} { font-family: inherit; }
/* CSS Grid, not flex-wrap: auto-fill + minmax(_,1fr) ALWAYS fills the row edge-to-edge (the column
   count it lands on gets stretched to consume 100% of the width) — no dead trailing gap, at ANY
   container width. flex-wrap + a fixed card width only looked even by coincidence: whichever width
   the host page happens to cap the grid at, the moment N cards' fixed width doesn't divide it
   exactly, the (N+1)th wraps and the row is left with unclaimed space (measured live: a 964px
   column fits 3 cards at a fixed 240px + gaps with 204px left over, empty, on the right). */
.${PREFIX}-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 20px; }
.${PREFIX}-card { border-radius: var(--gd-radius, 16px); overflow: hidden; background: var(--gd-card-bg, #fff); border: 1px solid var(--gd-border, rgba(0,0,0,0.1)); box-shadow: 0 6px 18px var(--gd-card-shadow, rgba(0,0,0,0.08)); display: flex; flex-direction: column; transition: transform .15s, box-shadow .15s, border-color .15s; }
.${PREFIX}-card:hover { transform: translateY(-3px); box-shadow: 0 12px 28px var(--gd-card-shadow, rgba(0,0,0,0.14)); border-color: var(--gd-accent, currentColor); }
.${PREFIX}-img { display: block; width: 100%; aspect-ratio: 1 / 1; object-fit: cover; background: var(--gd-border, rgba(0,0,0,0.06)); }
.${PREFIX}-body { padding: 14px 16px 16px; display: flex; flex-direction: column; gap: 6px; flex: 1; }
.${PREFIX}-link { text-decoration: none; color: inherit; display: block; }
.${PREFIX}-link:hover .${PREFIX}-name { color: var(--gd-accent-text, var(--gd-accent-deep, var(--gd-accent, currentColor))); }
.${PREFIX}-card--link { text-decoration: none; color: inherit; }
.${PREFIX}-card--link:hover .${PREFIX}-name { color: var(--gd-accent-text, var(--gd-accent-deep, var(--gd-accent, currentColor))); }
.${PREFIX}-name { font-size: 14.5px; font-weight: 700; line-height: 1.3; margin: 0; color: var(--gd-text, inherit); }
/* margin-top:auto lives HERE (not on buy/stepper) so price + whatever follows it (buy button,
   stepper, or "Choose options" chip) sit as ONE group pinned to the card's bottom edge — stable
   across cards whose name wraps to a different number of lines. */
.${PREFIX}-price { margin: 0; margin-top: auto; font-size: 13px; color: var(--gd-muted, rgba(0,0,0,0.6)); }
/* JPY tax-inclusive label (税込): smaller/muted vs the price it follows, regardless of what color
   that price is. 🔴 NOT prefixed — dc-tax-inclusive is the same literal class product-page-core.js
   emits and styles, because the SSR grid and the hydrated grid are the same pixels a moment apart.
   Prefixing it would give the same label two different looks depending on which one you were
   looking at. Byte-identical to that rule on purpose; if one moves, move both. */
.dc-tax-inclusive { color: var(--gd-muted, rgba(0,0,0,0.6)); font-size: 0.75em; font-weight: normal; margin-left: 0.35em; }
/* font: inherit (not just font-family) on every control below — form elements don't inherit ANY
   font property by default, including line-height (UA stylesheets set button/select to their own
   font AND "line-height: normal"), so without this every one of these silently rendered off-theme
   AND a few px shorter than a themed element of the same padding. Caught by comparing a real
   <button> against a plain <span> made to look like one (the multi-variant "Choose options" chip)
   — same class, visibly different height. font-size/font-weight below still win (later in the
   same rule), so this only backfills family + line-height. */
.${PREFIX}-buy { font: inherit; text-align: center; border: none; border-radius: var(--gd-pill, 999px); padding: 10px 16px; font-size: 13.5px; font-weight: 700; cursor: pointer; background: var(--gd-accent-deep, var(--gd-accent, #0b5f6b)); color: var(--gd-accent-ink, #fff); transition: background .15s, transform .15s; }
.${PREFIX}-buy:hover:not(:disabled) { background: var(--gd-accent, #0d7280); transform: translateY(-1px); }
.${PREFIX}-buy:disabled { opacity: 0.55; cursor: not-allowed; }
/* Pending: both buttons are stretched by their container, so a longer label cannot
   change their WIDTH — only wrapping to a second line could change the height. One
   clipped line keeps the button exactly the size it was, and hiding the overflow
   also stops the longer text raising the card's min-content width.
   🩸 0.11.10 (finding #16, 2026-09-03 cold-read): beginPending() already flips the button to
   aria-busy + disabled + relabelled while a checkout session is minted server-side — a real wait
   measured at ~5s, with NO motion of any kind saying so. A shopper reading that as a possible hang
   is the exact failure "never claims a backend it lacks" exists to avoid on the OTHER end of a
   request; here the request is real and just slow, and the button owed it a pulse. A CSS ::after
   spinner needs no extra markup and nothing new to gate on JS-off (the button already required a
   click to reach this state). Respects prefers-reduced-motion like the skeleton shimmer above. */
.${PREFIX}-pending { white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  position: relative; padding-right: 2.1em; }
.${PREFIX}-pending::after {
  content: ''; position: absolute; top: 50%; right: 0.85em; width: 0.9em; height: 0.9em;
  margin-top: -0.45em; box-sizing: border-box; border: 2px solid currentColor;
  border-top-color: transparent; border-radius: 50%; animation: ${PREFIX}-spin 0.7s linear infinite;
}
@keyframes ${PREFIX}-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .${PREFIX}-pending::after { animation: none; opacity: 0.6; } }
.${PREFIX}-empty, .${PREFIX}-error { font-size: 13.5px; color: var(--gd-muted, rgba(0,0,0,0.6)); padding: 8px 0; }
/* A refused checkout, said to the shopper. Reads as a notice, not as chrome — full width of whatever
   surface it lands in (a card body or the cart panel), so it can't be mistaken for another control. */
.${PREFIX}-msg { font-size: 12.5px; line-height: 1.45; margin: 10px 0 0; color: var(--gd-muted, rgba(0,0,0,0.6)); }
.${PREFIX}-msg[hidden] { display: none; }
.${PREFIX}-storage-notice { font-size: 11.5px; line-height: 1.4; margin: 10px 0 0; color: var(--gd-muted, rgba(0,0,0,0.55)); }
/* Over the backend's line cap. Unlike the two quiet notices around it this one is standing between
   the shopper and the checkout, so it carries the page's own accent rather than the muted grey —
   it is the reason the button below it is disabled, and has to read as connected to it. */
.${PREFIX}-cart-limit { font-size: 12.5px; line-height: 1.45; margin: 10px 0 0; color: var(--gd-fg, rgba(0,0,0,0.85)); }
/* "the payment page is Square's, and it's Japanese" (finding #12) — same quiet register as the
   storage notice beside it, not a warning: it is a fact about what happens next, not a problem. */
.${PREFIX}-checkout-note { font-size: 11.5px; line-height: 1.4; margin: 8px 0 0; color: var(--gd-muted, rgba(0,0,0,0.55)); }
/* cart mode — products on the LEFT, a sticky cart summary floating on the
   RIGHT (mirrors feelreef's module picker). Stacks to one column on narrow. */
.${PREFIX}-layout { display: flex; flex-wrap: wrap; gap: 24px; align-items: flex-start; }
.${PREFIX}-layout > .${PREFIX}-grid { flex: 1 1 360px; justify-content: flex-start; }
/* data-cart="header": suppress the inline sidebar (grid full-width), but keep the panel rendered so
   a header drawer can relocate it. Hide is scoped to a DIRECT child of the hosted layout, so once the
   drawer moves the panel out it shows normally — and there is no inline-sidebar flash before the move. */
.${PREFIX}-layout--hosted-cart > .${PREFIX}-grid { flex-basis: 100%; }
.${PREFIX}-layout--hosted-cart > .${PREFIX}-cart { display: none; }
/* data-cart="bottom": the panel is a full-width block under the products, and a bar fixed to the
   bottom of the screen says what is in it and leads there (createBottomBar). The panel is the same
   node with the same contents as in every other cart mode. */
.${PREFIX}-layout--bottom-cart > .${PREFIX}-grid { flex-basis: 100%; }
.${PREFIX}-layout--bottom-cart > .${PREFIX}-cart { flex-basis: 100%; max-width: none; position: static; scroll-margin-top: 5rem; }
.${PREFIX}-layout--bottom-cart > .${PREFIX}-cart:focus { outline: none; }
/* The bar. Its distance from the screen edge is the corner dock's (../shared/dock.mjs: 16px, the
   phone's safe area, the owner's --dc-dock-reserve), plus the installed-app bar's height when the
   renderer switched that bar on, plus one corner bubble when a corner dock holds one on a screen too
   narrow for both. Under the dock and under every overlay of the page, above the page itself. */
.${PREFIX}-bottom { font: inherit; position: fixed; z-index:calc(var(--rf-preview-z, 0) + 1000); left: 50%; bottom: calc(16px + env(safe-area-inset-bottom, 0px) + var(--_dc-reserve, 0px) + var(--_dc-bar, 0px) + var(--_dc-lift, 0px)); box-sizing: border-box; width: max-content; min-width: min(330px, calc(100% - 24px)); max-width: min(680px, calc(100% - 24px)); margin: 0; display: flex; align-items: center; gap: 12px; padding: 7px 7px 7px 10px; border-radius: var(--gd-pill, 999px); border: 1px solid var(--gd-border, rgba(0,0,0,0.1)); background: var(--gd-card-bg, #fff); color: var(--gd-text, inherit); box-shadow: 0 1px 3px rgba(0,0,0,.12), 0 8px 24px var(--gd-card-shadow, rgba(0,0,0,0.18)); cursor: pointer; text-align: start; opacity: 0; visibility: hidden; pointer-events: none; transform: translate(-50%, 22px) scale(.97); transition: opacity .24s ease, transform .26s cubic-bezier(.22,1,.36,1), visibility .24s; }
.${PREFIX}-bottom--on { opacity: 1; visibility: visible; pointer-events: auto; transform: translate(-50%, 0) scale(1); }
.${PREFIX}-bottom--on:hover { transform: translate(-50%, -2px) scale(1.01); }
.${PREFIX}-bottom--on:active { transform: translate(-50%, 0) scale(.98); }
.${PREFIX}-bottom--on.${PREFIX}-bottom--bump { transform: translate(-50%, -4px) scale(1.03); }
.${PREFIX}-bottom:focus-visible { outline: 2px solid var(--gd-accent, currentColor); outline-offset: 2px; }
html[data-dc-dock-bar] .${PREFIX}-bottom { --_dc-bar: 3.5rem; }
@media (max-width: 899px) { .${PREFIX}-bottom--lifted { --_dc-lift: calc(44px + .5rem); } }
@media (min-width: 700px) and (max-width: 899px) { .${PREFIX}-bottom--lifted { --_dc-lift: calc(56px + .5rem); } }
/* Short of room, the pictures give way and subtotals in two currencies wrap; an amount is never cut. */
.${PREFIX}-bottom-thumbs { display: flex; align-items: center; flex: 0 1 auto; min-width: 0; overflow: hidden; }
.${PREFIX}-bottom-thumbs:empty { display: none; }
.${PREFIX}-bottom-thumb { width: 32px; height: 32px; flex: 0 0 auto; border-radius: 50%; object-fit: cover; border: 2px solid var(--gd-card-bg, #fff); background: var(--gd-border, rgba(0,0,0,0.06)); box-sizing: border-box; }
.${PREFIX}-bottom-thumb + .${PREFIX}-bottom-thumb { margin-left: calc(-1 * var(--_dc-overlap, 9px)); }
.${PREFIX}-bottom-count { flex: 0 0 auto; min-width: 1.6em; padding: 2px 6px; border-radius: var(--gd-pill, 999px); background: var(--gd-soft, rgba(0,0,0,0.06)); font-size: 12.5px; font-weight: 700; text-align: center; font-variant-numeric: tabular-nums; }
.${PREFIX}-bottom-total { flex: 1 1 auto; min-width: min-content; font-size: 14px; font-weight: 800; font-variant-numeric: tabular-nums; }
.${PREFIX}-bottom-cta { flex: 0 0 auto; border-radius: var(--gd-pill, 999px); padding: 9px 14px; font-size: 13.5px; font-weight: 800; white-space: nowrap; background: var(--gd-accent-deep, var(--gd-accent, #0b5f6b)); color: var(--gd-accent-ink, #fff); }
/* The picture of what was just added, on its way to the bar. Only ever created when the visitor
   has not asked for reduced motion. */
.${PREFIX}-flying { position: fixed; z-index:calc(var(--rf-preview-z, 0) + 1001); margin: 0; pointer-events: none; object-fit: cover; border-radius: 14px; box-shadow: 0 12px 28px rgba(0,0,0,.28); transition: transform .58s cubic-bezier(.2,.75,.25,1), opacity .58s ease, border-radius .58s ease; }
@media (min-width: 521px) { .${PREFIX}-bottom { gap: 14px; padding: 8px 8px 8px 12px; } .${PREFIX}-bottom-thumb { width: 38px; height: 38px; } .${PREFIX}-bottom-cta { padding: 10px 18px; font-size: 14px; } }
@media (prefers-reduced-motion: reduce) { .${PREFIX}-bottom { transition: none; } }
@media print { .${PREFIX}-bottom, .${PREFIX}-flying { display: none; } }
.${PREFIX}-stepper { display: flex; align-items: center; gap: 8px; }
.${PREFIX}-card .${PREFIX}-stepper { padding-top: 10px; justify-content: center; }
.${PREFIX}-step { font: inherit; width: 28px; height: 28px; flex: 0 0 auto; border-radius: var(--gd-pill, 999px); border: 1px solid var(--gd-border, rgba(0,0,0,0.14)); background: var(--gd-soft, rgba(0,0,0,0.03)); color: var(--gd-text, inherit); font-size: 15px; line-height: 1; font-weight: 700; cursor: pointer; transition: border-color .15s, background .15s; }
.${PREFIX}-step:hover { border-color: var(--gd-accent, currentColor); }
.${PREFIX}-qty { min-width: 1.5em; text-align: center; font-size: 14px; font-weight: 700; font-variant-numeric: tabular-nums; color: var(--gd-text, inherit); }
.${PREFIX}-cart { flex: 1 1 260px; max-width: 340px; align-self: flex-start; position: sticky; top: 16px; border-radius: var(--gd-radius, 16px); background: var(--gd-card-bg, #fff); border: 1px solid var(--gd-border, rgba(0,0,0,0.1)); box-shadow: 0 6px 18px var(--gd-card-shadow, rgba(0,0,0,0.08)); padding: 20px 20px 22px; }
.${PREFIX}-cart-h { font-size: 12px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; margin: 0; color: var(--gd-accent-text, var(--gd-accent-deep, var(--gd-accent, rgba(0,0,0,0.55)))); }
/* The JPY total's label 「合計（税込）」 — the row above the amount, not a suffix on it. Rendered ONLY
   on a JPY shop (subtotalLabel returns '' otherwise), so a non-JPY panel has no such node and this
   rule never matches anything there. No letter-spacing/uppercase: this is CJK, and the cart heading's
   tracking is for a Latin all-caps eyebrow. */
.${PREFIX}-cart-subtotal { font-size: 12px; font-weight: 600; margin: 8px 0 0; color: var(--gd-muted, rgba(0,0,0,0.6)); }
.${PREFIX}-cart-total { font-size: 26px; font-weight: 800; font-variant-numeric: tabular-nums; margin: 4px 0 0; color: var(--gd-text, inherit); }
.${PREFIX}-cart-lines { margin-top: 14px; border-top: 1px solid var(--gd-border, rgba(0,0,0,0.1)); }
.${PREFIX}-line { display: flex; align-items: flex-start; gap: 10px; padding: 12px 0; border-bottom: 1px solid var(--gd-border, rgba(0,0,0,0.08)); }
.${PREFIX}-line--sold-out { opacity: 0.55; }
.${PREFIX}-line-badge { font-size: 11px; font-weight: 700; color: var(--gd-muted, rgba(0,0,0,0.65)); }
.${PREFIX}-line-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 8px; }
.${PREFIX}-line-name { font-size: 13px; font-weight: 600; color: var(--gd-text, inherit); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.${PREFIX}-line-price { font-size: 12.5px; font-variant-numeric: tabular-nums; color: var(--gd-muted, rgba(0,0,0,0.6)); white-space: nowrap; padding-top: 2px; }
.${PREFIX}-rm { border: none; background: none; cursor: pointer; font-size: 16px; line-height: 1; color: var(--gd-muted, rgba(0,0,0,0.4)); padding: 0 2px; }
.${PREFIX}-rm:hover { color: var(--gd-accent, currentColor); }
.${PREFIX}-cart-hint { font-size: 13px; line-height: 1.5; color: var(--gd-muted, rgba(0,0,0,0.55)); margin: 14px 0 0; }
/* Rows the catalog in hand did not confirm. Muted and set apart from the sellable lines above —
   still the shopper's, just not part of the total or the checkout below. */
.${PREFIX}-cart-held { margin-top: 14px; padding-top: 12px; border-top: 1px dashed var(--gd-border, rgba(0,0,0,0.14)); display: flex; flex-direction: column; gap: 8px; }
.${PREFIX}-held-note { margin: 0; font-size: 12px; line-height: 1.5; color: var(--gd-muted, rgba(0,0,0,0.55)); }
.${PREFIX}-held-line { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; opacity: 0.75; }
.${PREFIX}-held-line .${PREFIX}-line-main { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.${PREFIX}-line-ref { font-size: 11px; color: var(--gd-muted, rgba(0,0,0,0.45)); word-break: break-all; }
.${PREFIX}-line-qty { font-size: 12px; color: var(--gd-muted, rgba(0,0,0,0.55)); font-variant-numeric: tabular-nums; }
/* The catalog is unreachable and the grid is the edge's: say so where the cart would have been. */
.${PREFIX}-cart-offline { margin: 0 0 14px; font-size: 13px; line-height: 1.5; color: var(--gd-muted, rgba(0,0,0,0.6)); }
.${PREFIX}-checkout { font: inherit; width: 100%; margin-top: 16px; border: none; border-radius: var(--gd-pill, 999px); padding: 12px 16px; font-size: 14px; font-weight: 800; cursor: pointer; background: var(--gd-accent-deep, var(--gd-accent, #0b5f6b)); color: var(--gd-accent-ink, #fff); transition: background .15s, transform .15s; }
.${PREFIX}-checkout:hover:not(:disabled) { background: var(--gd-accent, #0d7280); transform: translateY(-1px); }
.${PREFIX}-checkout:disabled { opacity: 0.5; cursor: not-allowed; }
@media (max-width: 640px) {
  .${PREFIX}-cart { max-width: none; flex-basis: 100%; position: static; }
  /* Keep LEGACY_SLOT_CLASS alongside .${PREFIX}-cart-slot until no site CSS uses it. */
  .${PREFIX}-buy, .${PREFIX}-cart-slot, .${LEGACY_SLOT_CLASS}, .${PREFIX}-step, .${PREFIX}-rm, .${PREFIX}-checkout, .${PREFIX}-cart-close, .${PREFIX}-bottom { min-height: 44px; }
  .${PREFIX}-step, .${PREFIX}-rm, .${PREFIX}-cart-close { min-width: 44px; }
}
/* loading skeleton (non-SSR path only): shimmer placeholders that hold the grid's shape. */
.${PREFIX}-skel { pointer-events: none; }
.${PREFIX}-skel-box, .${PREFIX}-skel-line { background: var(--gd-border, rgba(0,0,0,0.08)); background-image: linear-gradient(100deg, transparent 20%, rgba(128,128,128,.18) 50%, transparent 80%); background-size: 220% 100%; animation: ${PREFIX}-shimmer 1.15s linear infinite; }
.${PREFIX}-skel-line { height: 12px; border-radius: 6px; margin-top: 8px; }
.${PREFIX}-skel-line--sm { width: 55%; }
@keyframes ${PREFIX}-shimmer { from { background-position: 220% 0; } to { background-position: -220% 0; } }
@media (prefers-reduced-motion: reduce) { .${PREFIX}-skel-box, .${PREFIX}-skel-line { animation: none; } }
`;
	// Layered only for a site whose document root declares it (absent = legacy, unchanged).
	style.textContent = withDynamicCoralCssLayer(css);
	document.head.appendChild(style);
}

function escHtml(s) {
	return String(s == null ? '' : s).replace(/[&<>"]/g, (c) =>
		({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])
	);
}

// Currency is already resolved to a display-ready major-unit number by the
// backend (it owns the zero-decimal-currency math — see minor_units() in
// apps/mixfairy/services/payments/byo/currency.py); this widget only formats
// the label, it never does money math itself. (Cart subtotals below are a
// display convenience computed from those major-unit numbers; Square itself
// remains the authority on the real order total at checkout.)
// The decimals a stored amount is charged in; never Intl's. UGX, ISK and IQD are 2 on purpose: that
// is how the payment provider takes a charge in them, not their ISO 4217 exponent (tile#444). A code
// the runtime does not list gets null, never a guessed number: see product-page-core.js#formatMoney.
// This file ships unbundled, so it keeps its own copy; currency-table-copies.test.mjs compares every
// copy, and the check before it.
function currencyDigits(currency) {
	const code = String(currency || '').toUpperCase();
	if (code && typeof Intl.supportedValuesOf === 'function' && Intl.supportedValuesOf('currency').indexOf(code) < 0) return null;
	if (['BIF', 'CLP', 'DJF', 'GNF', 'JPY', 'KMF', 'KRW', 'MGA', 'PYG', 'RWF', 'VND', 'VUV', 'XAF', 'XOF', 'XPF'].indexOf(code) >= 0) return 0;
	return ['BHD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND'].indexOf(code) >= 0 ? 3 : 2;
}
// tile#444: an item in a code the runtime does not list is not sold from this page. Its purchase
// controls are drawn disabled, before anything is pressed; a listed code is unaffected.
// A code Intl itself refuses is refused too, whether or not this browser has the list.
function unsellable(currency) {
	return currencyDigits(currency) === null || !intlAccepts(currency);
}
function intlAccepts(currency) {
	const code = String(currency || '').toUpperCase();
	if (!code) return true;
	try { new Intl.NumberFormat('en', { style: 'currency', currency: code }); return true; } catch { return false; }
}
// The currency of what an item's button sells: that variation's own, else the item's. no_sale is the
// worker's refusal, carried by the card it served, and stands whatever this browser knows.
function saleCurrency(it) {
	const variants = Array.isArray(it && it.variants) ? it.variants : [];
	const v = variants.find((x) => x && x.id === it.variation_id) || (variants.length === 1 ? variants[0] : null);
	return (v && v.currency) || (it && it.currency) || '';
}
function itemUnsellable(it) {
	return !!it && (it.no_sale === true || unsellable(saleCurrency(it)));
}

// A display amount shown as it came, with its code, for a currency that gets no number of decimals.
// Nothing when there is no usable amount. Same as product-page-core.js#plainPrice.
function plainPrice(displayAmount, currency) {
	if (displayAmount == null || displayAmount === '' || !Number.isFinite(Number(displayAmount))) return '';
	return `${displayAmount} ${currency || ''}`.trim();
}

function formatMoney({ minor, currency, locale }) {
	const code = String(currency || 'USD').toUpperCase();
	const pageLocale = locale || 'en-US';
	try {
		const probe = new Intl.NumberFormat(pageLocale, { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol' });
		const symbol = (probe.formatToParts(0).find((part) => part.type === 'currency') || {}).value;
		const language = String(pageLocale).toLowerCase().split('-')[0];
		const ownYen = (language === 'ja' && code === 'JPY') || (language === 'zh' && code === 'CNY');
		const currencyDisplay = symbol === '$' || ((symbol === '¥' || symbol === '￥') && !ownYen) ? 'code' : 'symbol';
		const digits = currencyDigits(code);
		if (digits === null) return '';
		return new Intl.NumberFormat(pageLocale, { style: 'currency', currency: code, currencyDisplay, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(Number(minor) / (10 ** digits)).replace(/￥/g, '¥');
	} catch {
		return '';
	}
}

// A price nobody sent. It is not zero: a real 0 is a price.
function noPrice(value) {
	return value == null || value === '' || isNaN(Number(value));
}

function formatPrice(displayAmount, currency, locale) {
	if (displayAmount == null) return '';
	const code = String(currency || 'USD').toUpperCase();
	const digits = currencyDigits(code);
	if (digits === null) return plainPrice(displayAmount, currency);
	try {
		new Intl.NumberFormat('en', { style: 'currency', currency: code });
		return formatMoney({ minor: Math.round(Number(displayAmount) * (10 ** digits)), currency: code, locale });
	} catch { return plainPrice(displayAmount, currency); }
}

// A multi-variant item's card shows the SPAN of its variants' prices, not one variant's price
// picked arbitrarily — "$5.00~$12.00" is honest about what picking a different option can cost.
function formatPriceRange(min, max, currency, locale) {
	if (min == null) return '';
	if (max == null || max === min) return formatPrice(min, currency, locale);
	return `${formatPrice(min, currency, locale)}~${formatPrice(max, currency, locale)}`;
}

// JP sellers show ONE tax-inclusive price (税込) — no per-site setting, the rule follows the
// merchant's currency (RUNBOOK-square-seller-connection-to-rsp-2026-08-27.md, 「稅的定案」).
//
// 🩸 0.11.1 put this rule ONLY in product-page-core.js (the SSR/shop-worker core). But every render
// path in THIS file starts with `root.innerHTML = ''` — the client rebuilds the grid from the SSR
// card's own data-* attributes and throws the server's markup away. So on a JPY shop the label was
// painted by the edge and then wiped by hydration a moment later, and a client-only mount (a static
// build, or `data-api-base` pointed straight at RSP — which is what a JP seller ran) never had it
// at all.
// The rule has to live on BOTH sides or it lives on neither.
//
// Appended AFTER the already-escaped price text, never inside formatPrice's own return value, so
// formatPrice keeps returning plain text and every other caller of it (the cart panel below, which
// assigns to textContent) is untouched. `currency` is only ever COMPARED to the literal 'JPY'.
//
// 🩸 0.11.10 (finding #15, 2026-09-03 cold-read): `taxWord` used to be the LITERAL '税込', so a
// zh-TW or en-US shopper — every word of the page around it already in their own language — hit
// one hard-coded Japanese word on every single price. `taxWord` is `labels.taxIncluded`
// (LABEL_DICTIONARIES already carried the right string per locale — 'incl. tax' / 含稅 / 含税 —
// nothing here had ever read it). Still escHtml'd: formatPrice's Intl-throws fallback interpolates
// `currency` — a catalog-controlled string — into its return value, so the moment this is
// assigned to innerHTML instead of textContent that string is markup, and taxWord itself, while it
// only ever comes from our own fixed dictionary today, costs nothing to hold to the same rule.
function taxInclusiveSuffix(currency, taxWord) {
	return String(currency || '').toUpperCase() === 'JPY' ? `<small class="dc-tax-inclusive">${escHtml(taxWord)}</small>` : '';
}

// A cart LINE's price, as markup rather than plain text — the same pair itemCard() builds for a
// catalog card: the escaped amount, then taxInclusiveSuffix(). One price display per shop, so a
// ¥1,540 line in the basket says the SAME localized tax word in the very same
// `<small class="dc-tax-inclusive">` the card beside it and the edge-SSR'd grid above it use
// (0.11.2 left the basket as the one surface that still showed a JPY amount with no tax statement).
//
// 🔴 escHtml is not decoration here. formatPrice's Intl-throws fallback interpolates `currency` —
// a catalog-controlled string — into its return value, so the moment this is assigned to innerHTML
// instead of textContent that string is markup. Escaping is what keeps the two assignments
// equivalent for every input, not just the ones Intl happens to understand.
//
// No amount, no tax word: a price that did not load is an empty row, not 税込 on its own.
function cartLinePriceHtml(amount, currency, labels) {
	if (amount == null) return '';
	return `${escHtml(formatPrice(amount, currency, labels.locale))}${taxInclusiveSuffix(currency, labels.taxIncluded)}`;
}

// The cart total's label. Japanese EC states a total's tax status IN THE LABEL —「合計（税込）」—
// rather than by hanging 税込 off the amount, which is why the total is the one JPY price in this
// widget that does NOT take taxInclusiveSuffix(): the row would otherwise say it twice.
//
// The TAX FACT is not overridable by `data-subtotal-label` (unlike `labels.subtotal`, the "Total"
// word itself, which already was): whether a price is tax-inclusive follows the merchant's
// currency (「稅的定案」), it is not a per-site wording preference, and an override is a way for a
// site to quietly un-say it. Non-JPY returns '' and renderPanel then creates no label node at all —
// those panels render exactly as they did before this existed.
//
// 🩸 0.11.10 (finding #15): the WHOLE label was the literal '合計（税込）' — so an English cart's
// subtotal line read that exact Japanese even though `labels.subtotal`/`labels.taxIncluded` already
// carried 'Total'/'incl. tax'. CJK writes the tax fact in full-width parens with no space
// (「總計（含稅）」/「总计（含税）」, matching the Japanese shape); everything else gets the Latin
// convention, a space then half-width parens ("Total (incl. tax)") — bucketed off `labels.locale`,
// not off `currency` (a JPY-priced item on a zh-TW or en-US shop still reads in that shop's own
// language; only WHETHER the fact is stated follows the currency).
function subtotalLabel(currency, labels) {
	if (String(currency || '').toUpperCase() !== 'JPY') return '';
	const locale = String((labels && labels.locale) || '').toLowerCase();
	const cjk = locale.startsWith('ja') || locale.startsWith('zh');
	const sub = (labels && labels.subtotal) || '';
	const tax = (labels && labels.taxIncluded) || '';
	return cjk ? `${sub}（${tax}）` : `${sub} (${tax})`;
}

// A variant's display amount, from whichever field the backend actually sent. `display_price` is
// what both mixfairy and RSP emit today; `price_minor` is the fallback for a backend that sends
// only the minor-unit integer, so a price never renders as an empty span or a NaN.
//
// 🩸 `itemCurrency` is the SECOND fallback, and it is why the minor-unit branch is not a
// hundredfold lie. A variant inherits its item's currency in every caller here (`v.currency ||
// it.currency` at both of them) — but this function read `v.currency` alone, so a variant that
// carried a price and no currency of its own was measured against an EMPTY string, which is in no
// zero-decimal list. A ¥2200 print therefore priced as ¥22. Harmless while this only fed the
// card's price RANGE; this release wired it to the basket line and the total a shopper reads
// before paying, which is what makes an old latent asymmetry worth a parameter.
function variantDisplayPrice(v, itemCurrency) {
	if (!v) return null;
	if (!noPrice(v.display_price)) return Number(v.display_price);
	if (noPrice(v.price_minor)) return null;
	const digits = currencyDigits(v.currency || itemCurrency);
	if (digits === null) return null;
	const minor = Number(v.price_minor);
	return minor / (10 ** digits);
}

// What to call this item. `name` is the flat field every backend has always sent; `title` is the
// richer item-detail field RSP added alongside it (reef PR #107). Reading both means one grid works
// against a backend that sends either — and never renders a blank card.
function itemName(it) {
	return (it && (it.name || it.title)) || '';
}

// Whether a catalog item can be bought at all: only an explicit `available: false` is sold out, and
// ABSENT means available. Same function as product-page-core.js#itemSoldOut, where the rule is stated.
function itemSoldOut(it) {
	const variants = (it && Array.isArray(it.variants) ? it.variants : []).filter((v) => v && v.id);
	return variants.length ? variants.every((v) => v.available === false) : !!it && it.available === false;
}

// Normalize a raw catalog item (which carries its full `variants` array) into the summary fields
// itemCard() needs: how many variants, and the price span across them.
//
// The FETCH path runs every item through here. The SSR path does not call it at all: itemsFromSsr
// reads the same summary straight off `data-variant-count` / `data-price-min` / `data-price-max`,
// which product-page-core.js#renderShopGrid computed from the same variants at the edge, and
// parses the card's `data-variants` back into a variants array beside them.
//
// 🔴 That last part did not exist until 0.11.13 — the SSR path rebuilt a catalog holding one
// variation per item, which is the hole a basket of siblings fell straight through.
function withVariantSummary(it) {
	const variants = Array.isArray(it.variants) ? it.variants : [];
	if (variants.length <= 1) return { ...it, variant_count: variants.length || 1 };
	const prices = variants.map((v) => variantDisplayPrice(v, it.currency)).filter((n) => n != null && !isNaN(n));
	return {
		...it,
		variant_count: variants.length,
		price_min: prices.length ? Math.min(...prices) : it.display_price,
		price_max: prices.length ? Math.max(...prices) : it.display_price
	};
}

// The currencies these items and their options name, each once.
function namedCurrencies(items) {
	const codes = new Set();
	for (const it of items || []) {
		if (!it) continue;
		for (const e of [it, ...(Array.isArray(it.variants) ? it.variants : [])]) if (e && e.currency) codes.add(String(e.currency).toUpperCase());
	}
	return [...codes];
}

// What an item that names no currency is priced in: the shop's, when the shop names exactly one ('USD'
// when it names none, as everywhere here). In a shop that sells in several it is unknown, '', and
// nothing is guessed.
function shopCurrency(items) {
	const named = namedCurrencies(items);
	return named.length > 1 ? '' : (named[0] || 'USD');
}

// The catalog with that currency written on the items that name none, before any minor-unit price is
// read: how many decimals it has follows the currency. An item whose own options name one takes that.
// A shop that names none is left as it came.
function withShopCurrency(items) {
	if (!namedCurrencies(items).length) return items;
	const shop = shopCurrency(items);
	return items.map((it) => {
		if (!it || it.currency) return it;
		const filled = { ...it, currency: namedCurrencies([it]).length ? shopCurrency([it]) : shop };
		return Array.isArray(it.variants) && it.variants.length > 1 ? withVariantSummary(filled) : filled;
	});
}

// What a cart LINE for one variant is called. The item's own name alone would print four
// identical rows for a four-design print set, so the variant's name is appended — the same two
// facts the product page showed the shopper when they picked it.
function variantLineName(it, variant) {
	const base = itemName(it);
	const label = String((variant && variant.title) || '');
	return label && label !== base ? `${base} — ${label}` : base;
}

// 🩸 EVERY VARIATION THE CATALOG SELLS, keyed by variation id — which is the key a BASKET is
// written in, and is NOT the key the grid is indexed by.
//
// A catalog item carries one `variation_id` (its default) plus a `variants` array. The grid only
// ever needs the default: a multi-variant card is a link to the product page, because adding the
// default straight from the grid would cart something the shopper never chose. But the product
// page writes the variation they DID choose into the shared localStorage basket — a sibling id
// that appears nowhere in a per-item index.
//
// Held against such an index, the ghost-reconcile above read four legitimately chosen print
// designs as four items the seller had deleted and threw three of them away (the fourth survived
// only because it happened to be that item's default). Reported from a live shop 2026-09-14: the
// header badge counted 5, Square's hosted page listed 2, and nothing failed anywhere in between —
// the POST body was already short. ./cart-variant-collapse.test.mjs is that basket.
//
// ONE RULE FOR 0, 1 AND MANY VARIANTS: every variation id an item NAMES is a key — its own
// `variation_id` (which a backend may send without repeating it inside `variants`) and every
// `variants[*].id`. The item's variant count decides the VALUE, and nothing else.
//
// 🩸 It used to decide the KEY as well, and drew the line in two different places: at `<= 1` the
// index took `variation_id` and ignored the variant, and above it took the variants and ignored
// `variation_id`. Both halves had a hole a basket could fall into — a single-variant item whose one
// variant carries a different id than the flat field had that variant read as a ghost and deleted;
// a multi-variant item whose default is NOT repeated inside `variants` had its default read the
// same way. Neither is this shop's shape, which is exactly why they would have been found by a
// buyer rather than by us. ./cart-variant-collapse.test.mjs holds the whole table.
//
// The VALUE is the item's own object — never a copy — unless the item sells MORE THAN ONE
// variation. A sibling set is the only case where a line needs a name and a price of its own, and
// the identity matters: the conflict path rewrites a line's price in place, and for a single-
// variation item that one write must reach the grid card as well as the basket line.
//
// Where this leaves the server: RSP's findCatalogVariant (reef apps/rsp/src/commerce/
// square-catalog.ts) matches `variants[]` and only falls back to the flat `variation_id` when the
// array is empty, so on the two odd shapes above the client now KEEPS a line the server may not
// know. That is the safe direction and the deliberate one: the server answers 409 `sold_out` and
// this widget names the line, where the narrower index deleted it without a word — which is the
// entire defect this file was changed to stop.
function cartCatalogByVariation(items) {
	const byVariation = new Map();
	for (const it of items || []) {
		if (!it) continue;
		const variants = (Array.isArray(it.variants) ? it.variants : []).filter((v) => v && v.id);
		const siblings = variants.length > 1;
		if (it.variation_id) byVariation.set(it.variation_id, it);
		for (const v of variants) {
			if (!siblings) { byVariation.set(v.id, it); continue; }
			const price = variantDisplayPrice(v, it.currency);
			const currency = v.currency || it.currency;
			// The item's price stands in for a missing one only where it is in the same currency.
			const itemPrice = String(currency || '').toUpperCase() === String(it.currency || '').toUpperCase() ? it.display_price : null;
			byVariation.set(v.id, {
				...it,
				variation_id: v.id,
				name: variantLineName(it, v),
				title: variantLineName(it, v),
				display_price: price == null ? itemPrice : price,
				currency,
				variant_count: 1
			});
		}
	}
	return byVariation;
}

// The catalog read goes to the PROCESSOR-NEUTRAL shop surface, not the Square-specific one.
// The backend resolves which processor the seller actually connected and answers the same
// `{connected, items}` shape either way (it adds a `processor` field this widget has no reason
// to read — what a card shows is the same whoever takes the money). The Square-only path made a
// seller on Stripe unable to list their own catalog on a built site at all, no matter what the
// backend supported; the product DETAIL page has been on this surface since it was written
// (./shop-function-template.js#fetchProductJson).
// WHICH LOCATOR NAMES THIS STOREFRONT ON THE WIRE — the client half of
// shop-function-template.js#shopLocatorParam, and it must stay the SAME rule: exactly one is
// sent, and the guild wins when there is one. That is a compatibility choice, not a ranking —
// `data-api-base` can still point at the legacy backend, which has no `site_id` vocabulary at
// all, so sending a site key there would answer nothing for a shop that works today. A site
// with NO guild is the case that had no storefront to lose, and its own id is what names it.
//
// 🔴 ONE function, because the rule has to hold on BOTH wires. Reading the catalog is a query
// string and starting a checkout is a POST body, and while those were two separate expressions
// they disagreed: the reads went guild-preferred and the writes stayed hard-wired to
// `guild_id`, so a guildless site could list its products and fill a basket and then hand the
// backend an empty locator at the till — a shop you can browse and cannot buy from. The query
// form below is now DERIVED from this object, so the two cannot drift again without one of
// them failing to compile.
//
// The key ORDER matters as much as the choice: spread this first into a body literal and a
// guild shop's request is byte-for-byte the one it has always sent.
function shopLocator(guildId, siteId) {
	return guildId ? { guild_id: guildId } : { site_id: siteId || '' };
}

function shopLocatorParam(guildId, siteId) {
	const [key, value] = Object.entries(shopLocator(guildId, siteId))[0];
	return `${key}=${encodeURIComponent(value)}`;
}

// Always asks for `include=recurring`: a catalogue that has no recurring plans answers with no
// `recurring_plans` (or an empty list) and the widget draws exactly what it always drew.
async function fetchCatalog(apiBase, locator) {
	const res = await fetch(`${apiBase}/api/v2/shop/catalog?${locator}&include=recurring`, {
		headers: { Accept: 'application/json' }
	});
	if (!res.ok) {
		const failure = new Error(`catalog ${res.status}`);
		// The one refusal with its own sentence: the backend says this shop's checkout is not active.
		if (res.status === 403) {
			const body = await res.json().catch(() => null);
			failure.notOpen = !!body && body.error === 'checkout_module_not_activated';
		}
		throw failure;
	}
	return res.json();
}

// ── client_request_ref ───────────────────────────────────────────────────
// RSP's durable checkout REQUIRES a non-empty `client_request_ref` on BOTH the
// instant and the cart path (reef site-durable-object.ts — the 400 carries
// `code: "client_request_ref_required"`), and it deliberately does NOT mint one
// server-side: a double-click is two separate HTTP requests with no shared
// server-side state, so a server-minted ref would give each of them its own and
// create TWO payment links. Minting it here is what makes the money boundary
// idempotent, so the rule is:
//   • stable   — the same buy-intent reuses ONE ref, so a re-click or a
//     lost-response retry replays RSP's SAME link instead of minting a second.
//   • distinct — a different intent (another variation, an edited cart) gets a
//     different ref, so genuinely separate purchases never collide into RSP's
//     409 "client_request_ref already in use".
//   • fresh-after-return — the map is per-mount, so a reload (e.g. coming back
//     from a completed hosted checkout) starts clean and the same item can be
//     bought again.
// mixfairy ignores the field entirely, so sending it is safe on both backends.
function newClientRequestRef() {
	if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
		return crypto.randomUUID();
	}
	// A context without randomUUID still gets cryptographic entropy in UUIDv4
	// shape — never Math.random, which is not unguessable and not unique enough
	// to key a payment link on.
	const b = new Uint8Array(16);
	crypto.getRandomValues(b);
	b[6] = (b[6] & 0x0f) | 0x40;
	b[8] = (b[8] & 0x3f) | 0x80;
	const h = [];
	for (let i = 0; i < 16; i++) h.push(b[i].toString(16).padStart(2, '0'));
	return `${h[0]}${h[1]}${h[2]}${h[3]}-${h[4]}${h[5]}-${h[6]}${h[7]}-${h[8]}${h[9]}-${h[10]}${h[11]}${h[12]}${h[13]}${h[14]}${h[15]}`;
}

// The LOCAL identity of a cart, used only as a Map key in this file — never sent
// anywhere. A sorted `variation×qty` join, not a hash: a hash of this would buy
// nothing (the value never leaves the page) and would introduce the one failure
// mode that matters here, two different carts colliding onto one ref and paying
// for the wrong basket. Sorted so the same cart built in a different order is
// the same cart; quantity is in the key so editing the basket mints a fresh ref.
//
// 🔴 The separators are written as ESCAPES (\u0000, \u0001), not as the literal
// control bytes they used to be. Same value at runtime — and the difference is
// that the file stays TEXT. With the raw bytes in it, file(1) called this JS
// `data` and grep treated it as binary, which on this machine's grep means
// reporting NO MATCHES rather than an error: `grep mountAll square-shop.js`
// answered "Binary file matches" (or, with ugrep, silently nothing) for a file
// that exports it. Every grep-shaped question about the largest file in this
// package came back confidently wrong, including the ones used to decide that
// something is not there. Two bytes bought that. (feelreef's qa-lint carries the
// same rule, `raw-nul-byte`, from its own 2026-08-20 version of this bruise; it
// is what caught these two when the file was vendored back.)
function cartRefKey(cart) {
	return [...cart.entries()]
		.map(([variationId, qty]) => `${variationId}\u0000${qty}`)
		.sort()
		.join('\u0001');
}

function checkoutRefFor(refs, key) {
	let ref = refs.get(key);
	if (!ref) {
		ref = newClientRequestRef();
		refs.set(key, ref);
	}
	return ref;
}

// 🔴 THE BACKEND'S LINE LIMIT, MIRRORED — `PROVIDER_CATALOG_CART_MAX_LINES` in
// reef `apps/rsp/src/commerce/provider-orders.ts`. A cart with more lines than this is refused by
// `shop-endpoints.ts` with a 400 whose body carries `{error:"too many cart lines"}` and NO `code`,
// so checkoutErrorLabelKey below has nothing to recognise and the shopper is told "try again" — an
// instruction that can only ever fail, with no hint that the answer is to remove something.
//
// The number lives here as well as there deliberately, and being a COPY is the risk it carries: if
// RSP's cap moves, this one has to move with it. The alternative — say nothing until the server
// says it — is what the buyer just sat through. A copy that is checked at most one line early is
// the smaller fault, and the 400 path stays exactly where it was for a cap that has since dropped.
//
// This became reachable with this release, not before: one line per ITEM could hardly get near 50,
// one line per VARIATION can — a print seller with a dozen designs is two armfuls away.
const MAX_CART_LINES = 50;

// ── buyer-facing failures ────────────────────────────────────────────────
// RSP answers a refused checkout with `{error, code?}`. `error` is an engineer's
// sentence ("client_request_ref is required", "square not connected") and must
// never reach a shopper. This maps what came back to something a person can act
// on, keyed on the machine-readable `code` first and the HTTP status second, so
// no message string is ever parsed. Anything unrecognised falls to the generic
// try-again — an unfamiliar failure is still a failure, and guessing at its
// meaning would be worse than saying nothing specific.
const CHECKOUT_ERROR_BY_CODE = {
	// The buyer cannot do anything about a missing ref — this is ours to fix, and
	// the honest thing to say is that it was us.
	client_request_ref_required: 'checkoutError'
};

function checkoutErrorLabelKey(status, payload) {
	const code = payload && typeof payload.code === 'string' ? payload.code : '';
	if (code && CHECKOUT_ERROR_BY_CODE[code]) return CHECKOUT_ERROR_BY_CODE[code];
	if (status === 409 && payload && payload.reason === 'unavailable') return 'checkoutUnavailable';
	if (status === 429) return 'checkoutBusy';
	if (status === 409) return 'checkoutAgain';
	if (status === 404) return 'checkoutClosed';
	if (status >= 500) return 'checkoutUnavailable';
	return 'checkoutError';
}

function checkoutErrorMessage(status, payload, labels) {
	const key = checkoutErrorLabelKey(status, payload);
	return (labels && labels[key]) || (labels && labels.checkoutError) || '';
}

function errorResponseToLineStates(status, payload) {
	const states = new Map();
	if (status !== 409 || !payload || !['sold_out', 'price_changed'].includes(payload.reason)) return states;
	for (const item of Array.isArray(payload.items) ? payload.items : []) {
		const variationId = String(item && item.variation_id || '');
		const reason = item && ['sold_out', 'price_changed'].includes(item.reason) ? item.reason : payload.reason;
		if (variationId && reason === payload.reason) states.set(variationId, {
			reason,
			price_minor: Number.isFinite(item.price_minor) ? item.price_minor : undefined,
			currency: item.currency || undefined
		});
	}
	return states;
}

// One message node per surface (the card body in instant mode, the cart panel in
// cart mode), created on first failure and reused after. role="alert" so a
// shopper on a screen reader hears the refusal instead of watching a button that
// simply went back to how it was.
function showCheckoutMessage(container, text) {
	if (!container) return;
	let node = container.querySelector(`.${PREFIX}-msg`);
	if (!node) {
		node = document.createElement('p');
		node.className = `${PREFIX}-msg`;
		node.setAttribute('role', 'alert');
		container.appendChild(node);
	}
	node.textContent = text;
	node.hidden = !text;
}

function clearCheckoutMessage(container) {
	const node = container && container.querySelector(`.${PREFIX}-msg`);
	if (node) {
		node.textContent = '';
		node.hidden = true;
	}
}

/**
 * Put a button into its pending state and hand back the undo.
 *
 * 🩸 feelreef gap sweep 2026-08-28 #22. Both checkout paths used to set
 * `textContent = '…'`, which is not a loading state — it is the button VANISHING.
 * On a live shop the Checkout button collapsed to three dots and stayed there while
 * the request ran (measured at up to 36s), so the buyer's honest reading was "it
 * broke, do I press it again?" — on a payment button. The recheck behind that item
 * ALSO overturned the assumed cause: the backend answered in <1.1s on three
 * measurements, so this is not a cold start and nothing here tries to make the
 * request faster. What is fixed is a button that said nothing for as long as it took.
 *
 * `pendingLabel` falls back to the button's own current label: every real path gets
 * a non-empty string from readLabels(), so the fallback only fires for a caller that
 * passed no labels at all. A button that keeps its words is a poor pending state but
 * an honest one — printing "undefined" on a payment button is not.
 *
 * `settle(label)` takes the same optional override the feelreef fork's copy does,
 * and for the same contract, even though NEITHER call site here passes one: this
 * file answers a refusal in the `-msg` node (showCheckoutMessage) rather than by
 * writing the failure into the button, so the two files' call sites differ for a
 * real reason while the helper itself stays one unit to reconcile. Exercised
 * directly in checkout-ref.test.mjs so it is a pinned contract, not dead weight.
 */
function beginPending(btn, pendingLabel) {
	const original = btn.textContent;
	btn.disabled = true;
	btn.setAttribute('aria-busy', 'true');
	btn.classList.add(`${PREFIX}-pending`);
	btn.textContent = pendingLabel || original;
	return (label) => {
		btn.classList.remove(`${PREFIX}-pending`);
		btn.removeAttribute('aria-busy');
		btn.disabled = false;
		btn.textContent = label || original;
	};
}

// 🔴 STILL ON THE SQUARE-SPECIFIC SURFACE, and not by oversight. The neutral
// `/api/v2/shop/*` surface registers exactly three routes — catalog, catalog/item and
// cart — and the gap is not a missing alias: RSP's site Durable Object routes
// `square/catalog-checkout`, `square/catalog-cart-checkout` and
// `stripe/catalog-cart-checkout`, so single-item cardinality exists for Square and for
// nothing else (`createStripeCatalogCartSaleCheckout` has no single-item twin). Pointing
// this call at a neutral path would name a route that answers 404, and folding it into
// the cart would turn one buy-intent into a cart-cardinality projection with a different
// idempotency key — a different sale, not the same one over a different wire.
//
// What that costs today: instant mode (the default, `data-cart` absent) does not work for
// a seller on Stripe — the Buy button reaches the honest-failure path below. Such a seller
// has to run the coral in cart mode, which is on the neutral surface. Closing it properly
// is a backend change (a `/api/v2/shop/catalog/checkout` route plus the Stripe single-item
// sale behind it), not a change here.
//
// `siteId` is LAST and optional on purpose. The locator pair is conceptually one argument, but
// this function is exported and driven positionally by three suites here plus feelreef's fork,
// so folding the pair into one parameter would rewrite call sites that have nothing to do with
// this change. Appended, a guild caller that never passes it is unaffected: shopLocator never
// looks at it when there is a guild.
//
// `item` (the catalog item the button belongs to) is optional and appended after those, for the
// same reason: it only names the product in a sold-out or price-changed notice. A caller that
// passes none, or an item with no name, gets the variation id there.
//
// `collectShipping` is last for that reason too. Only `true` puts `collect_shipping` on the
// wire; otherwise the body carries no such key.
async function startCheckout(apiBase, guildId, variationId, btn, refs, labels, siteId, shopPath, item, collectShipping) {
	const surface = btn.parentElement;
	clearCheckoutMessage(surface);
	const settle = beginPending(btn, labels && labels.checkoutPending);
	// Mint-or-reuse BEFORE the request, so a retry after a thrown or lost response
	// carries the SAME ref (idempotent replay) and never a second link.
	const clientRequestRef = checkoutRefFor(refs, variationId);
	const redirect_url = checkoutCompletionUrl(clientRequestRef, shopPath);
	let status = 0;
	let payload = null;
	try {
		const res = await fetch(`${apiBase}/api/v2/square/catalog/checkout`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
			// Spread FIRST, so with a guild this literal is `{guild_id, variation_id,
			// client_request_ref}` in that order — the exact bytes this endpoint has always
			// received. Without one it carries `site_id` instead, and never an empty twin:
			// `{"guild_id":""}` is not "unspecified" to the backend, it is a locator that
			// resolves to nothing, which is the 400 a guildless shopper used to hit at the till.
			body: JSON.stringify({
				...shopLocator(guildId, siteId),
				variation_id: variationId,
				redirect_url,
				client_request_ref: clientRequestRef,
				...(collectShipping ? { collect_shipping: true } : {})
			})
		});
		status = res.status;
		payload = await res.json().catch(() => null);
		if (res.ok && payload && payload.url) {
			// Same reason startCartCheckout does this at the cart path below: without a
			// record, the completion page cannot tell "sold" from "never touched" and
			// falls back to clearing the whole key — including lines this purchase
			// never came near. This is the instant-checkout half of that fix.
			recordSoldLines(clientRequestRef, [{ variation_id: variationId }]);
			window.location.href = payload.url;
			return;
		}
	} catch {
		// fall through to honest failure below
	}
	// A 409 means this ref is already bound to a DIFFERENT purchase, so replaying
	// it can only ever fail again. Drop it: the next click mints a fresh one, and
	// because the conflicting attempt was for other contents, that cannot
	// duplicate anything the buyer already paid for.
	if (status === 409) refs.delete(variationId);
	settle();
	const states = errorResponseToLineStates(status, payload);
	if (states.size) {
		const message = payload.reason === 'sold_out' ? labels.soldOutMessage : labels.priceChangedMessage;
		const name = itemName(item) || variationId;
		// A function replacement: a name containing `$&` or `$$` is written as it reads.
		showCheckoutMessage(surface, message.replace('{items}', () => name));
		return;
	}
	showCheckoutMessage(surface, checkoutErrorMessage(status, payload, labels));
}

// `siteId` appended last for the same reason it is in startCheckout above.
async function startCartCheckout(apiBase, guildId, cart, collectShipping, btn, labels, refs, siteId, onConflict) {
	const items = [...cart.entries()].map(([variation_id, quantity]) => ({ variation_id, quantity }));
	if (items.length === 0) return;
	const surface = btn.parentElement;
	clearCheckoutMessage(surface);
	// The cap, at the ONE place the POST is written. The panel already says it and disables the
	// button, so a shopper on this file's own surface never arrives here — but this function is
	// exported and driven directly (feelreef's SPA wrapper, and three suites in this directory),
	// and a refusal we can name should not depend on which surface asked. Said in the shopper's
	// own language and NOT sent: the 400 it would earn carries no `code`, so the honest-failure
	// path below could only answer it with "try again".
	if (items.length > MAX_CART_LINES) {
		showCheckoutMessage(surface, String(labels && labels.cartTooManyLines || '')
			.replace('{lines}', String(items.length))
			.replace('{max}', String(MAX_CART_LINES))
			.replace('{over}', String(items.length - MAX_CART_LINES)));
		return;
	}
	const settle = beginPending(btn, labels && labels.checkoutPending);
	// Keyed on the cart's contents, so a double-click on Checkout replays one link
	// while a basket the shopper edited in between is a new intent with a new ref.
	const refKey = cartRefKey(cart);
	const clientRequestRef = checkoutRefFor(refs, refKey);
	const redirect_url = checkoutCompletionUrl(clientRequestRef, window.location.pathname);
	let status = 0;
	let payload = null;
	try {
		// Processor-neutral cart, same reason as the catalog read above. The surface takes the
		// lines under either `items` or `lines` (one or the other, never both) and routes them to
		// whichever processor the seller connected, so the wire shape below is unchanged.
		const res = await fetch(`${apiBase}/api/v2/shop/cart`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
			// Same guild-preferred locator as the catalog read and the instant checkout, spread
			// first so a guild cart's body keeps its original key order byte for byte.
			body: JSON.stringify({
				...shopLocator(guildId, siteId),
				items,
				collect_shipping: !!collectShipping,
				redirect_url,
				client_request_ref: clientRequestRef
			})
		});
		status = res.status;
		payload = await res.json().catch(() => null);
		if (res.ok && payload && payload.url) {
			// The last thing done on this machine before the shopper leaves it: the ids that are on
			// the wire, under the ref the completion page will come back carrying.
			recordSoldLines(clientRequestRef, items);
			window.location.href = payload.url;
			return;
		}
	} catch {
		// fall through to honest failure below
	}
	if (status === 409) refs.delete(refKey);
	settle();
	const states = errorResponseToLineStates(status, payload);
	if (states.size && onConflict) { onConflict(states, payload.reason); return; }
	showCheckoutMessage(surface, checkoutErrorMessage(status, payload, labels));
}

// ── recurring plans ──────────────────────────────────────────────────────
// A recurring plan is bought ALONE, never from the cart: the cart's checkout opens a one-time
// payment session, and a subscription is a different sale with its own route. So a plan is not an
// item — it has no variation id, it is never in `items`, the basket Map or the stored basket, and
// its button posts straight to `/api/v2/shop/subscribe` with a price id and nothing else. The body
// carries NO amount, currency or quantity: the backend prices the plan from the seller's own
// account and refuses a body that names money.
//
// Default-on: the catalog read always carries `include=recurring`, and a shop with no plans is drawn
// exactly as it was.
const PLAN_INTERVALS = ['day', 'week', 'month', 'year'];

// One key per language row of the dictionaries above, resolved the way localeDictionary resolves it.
function planLocaleKey(locale) {
	const normalized = String(locale || '').toLowerCase();
	if (normalized.startsWith('ja')) return 'ja-JP';
	if (normalized.startsWith('ko')) return 'ko-KR';
	if (normalized.startsWith('zh')) {
		return (normalized.includes('hans') || /-(cn|sg)(-|$)/.test(normalized)) ? 'zh-CN' : 'zh-TW';
	}
	return 'en-US';
}

// "/ month", "/ 3 months" — the unit follows the shopper's language, the count is the plan's own.
const PLAN_INTERVAL_TEXT = {
	'en-US': { one: { day: 'day', week: 'week', month: 'month', year: 'year' }, many: { day: 'days', week: 'weeks', month: 'months', year: 'years' }, join: ' ' },
	'ja-JP': { one: { day: '日', week: '週', month: '月', year: '年' }, many: { day: '日', week: '週間', month: 'か月', year: '年' }, join: '' },
	'zh-TW': { one: { day: '天', week: '週', month: '月', year: '年' }, many: { day: '天', week: '週', month: '個月', year: '年' }, join: ' ' },
	'zh-CN': { one: { day: '天', week: '周', month: '月', year: '年' }, many: { day: '天', week: '周', month: '个月', year: '年' }, join: ' ' },
	'ko-KR': { one: { day: '일', week: '주', month: '월', year: '년' }, many: { day: '일', week: '주', month: '개월', year: '년' }, join: '' }
};

function planIntervalText(interval, count, locale) {
	const row = PLAN_INTERVAL_TEXT[planLocaleKey(locale)];
	if (!row.one[interval]) return '';
	const n = Math.floor(Number(count)) || 1;
	return n === 1 ? `/ ${row.one[interval]}` : `/ ${n}${row.join}${row.many[interval]}`;
}

// What the catalog read gave, kept only where it is a plan this widget can sell: a name, and at
// least one price that has an id, an amount and an interval it knows how to say. Anything else is
// dropped rather than guessed at.
function normalizePlans(raw) {
	const out = [];
	for (const plan of Array.isArray(raw) ? raw : []) {
		if (!plan || typeof plan !== 'object') continue;
		const prices = [];
		for (const price of Array.isArray(plan.prices) ? plan.prices : []) {
			if (!price || typeof price !== 'object' || !price.id || PLAN_INTERVALS.indexOf(price.interval) < 0) continue;
			const minor = Number(price.amount_minor);
			if (price.display_price == null && !Number.isFinite(minor)) continue;
			const count = Math.floor(Number(price.interval_count));
			prices.push({
				id: String(price.id),
				amount_minor: Number.isFinite(minor) ? minor : null,
				currency: String(price.currency || ''),
				display_price: price.display_price == null ? null : Number(price.display_price),
				interval: price.interval,
				interval_count: count > 0 ? count : 1,
				// tile#444: the worker's refusal, carried by the plans block it served.
				...(price.no_sale === true ? { no_sale: true } : {})
			});
		}
		if (prices.length) out.push({ product_id: String(plan.product_id || ''), name: String(plan.name || ''), prices });
	}
	return out;
}

function planPriceText(price, locale) {
	const amount = price.display_price != null && !isNaN(price.display_price)
		? formatPrice(price.display_price, price.currency, locale)
		: formatMoney({ minor: price.amount_minor, currency: price.currency, locale });
	// No price (a code the runtime does not list, with no display amount) is no price line either.
	if (!amount) return '';
	return `${amount} ${planIntervalText(price.interval, price.interval_count, locale)}`.trim();
}

// The ref of one subscription purchase, kept in localStorage so two tabs, or the shop page and a
// product page, are one purchase. product-page-core.js's Subscribe script reads and writes the SAME
// entry; the two are copies and recurring-plan-parity.test.mjs holds them together.
//   • the key is the price id alone. The two buttons can name one shop differently (guild or site id,
//     another spelling of the API base), and a price id already belongs to one seller account.
//   • the value is the ref and the time it was made, nothing about the buyer.
//   • 23 hours: under the day a hosted checkout session stays payable.
//   • the completion page leaves it: a tab still open after the payment has to hear
//     `already_completed`, not start a second subscription.
const SUBSCRIBE_REF_PREFIX = 'dc-square-shop-subscribe:';
const SUBSCRIBE_REF_MAX_AGE_MS = 23 * 60 * 60 * 1000;

// The ref of a stored entry that is still usable, else ''. The age is taken without its sign, so a
// clock set back a little does not turn one purchase into two.
function usableSubscribeRef(raw) {
	try {
		const kept = JSON.parse(raw);
		return typeof kept.ref === 'string' && Math.abs(Date.now() - kept.t) < SUBSCRIBE_REF_MAX_AGE_MS ? kept.ref : '';
	} catch {
		return '';
	}
}

function subscribeRefFor(refs, key) {
	try {
		const store = window.localStorage;
		let ref = usableSubscribeRef(store.getItem(key));
		if (!ref) {
			store.setItem(key, JSON.stringify({ ref: newClientRequestRef(), t: Date.now() }));
			// Read back: what is stored is what the other tabs will send.
			ref = usableSubscribeRef(store.getItem(key));
		}
		if (ref) return ref;
	} catch {
		// no usable storage: one ref per page load, below
	}
	return checkoutRefFor(refs, key);
}

// Only the refused ref is dropped: another tab may already have put a new one in its place.
function dropSubscribeRef(refs, key, refused) {
	if (refs.get(key) === refused) refs.delete(key);
	try {
		if (usableSubscribeRef(window.localStorage.getItem(key)) === refused) window.localStorage.removeItem(key);
	} catch {
		// no usable storage: nothing was kept there
	}
}

// POST /api/v2/shop/subscribe. Same shape as startCheckout above on purpose: the same pending
// button, the same message node, the same refusal labels, the same idempotency rule.
//   • `client_request_ref` is stable per price ACROSS the tabs of this browser (subscribeRefFor), so
//     a re-click, a lost response or a second tab replays the SAME session. Every 409 drops the ref,
//     and the next click mints a fresh one; a 5xx or no answer keeps it.
//   • 409 `checkout_expired`: the session can no longer be paid. One retry follows by itself, with
//     the ref another tab may have minted meanwhile or a new one.
//   • 409 `already_completed`: this purchase is done. The buyer is told, and told that another click
//     buys a second subscription.
//   • the completion URL is the cart's (`<shop>/complete?ref=`).
//   • the sold record is written EMPTY: the completion page that receives a paid ref with no record
//     clears the whole basket, and nothing in a basket was part of this sale.
async function startSubscribe(apiBase, guildId, priceId, btn, refs, labels, siteId, shopPath) {
	const surface = btn.parentElement;
	clearCheckoutMessage(surface);
	const settle = beginPending(btn, labels && labels.checkoutPending);
	const refKey = SUBSCRIBE_REF_PREFIX + priceId;
	let status = 0;
	let payload = null;
	let code = '';
	for (let attempt = 0; attempt < 2; attempt++) {
		const clientRequestRef = subscribeRefFor(refs, refKey);
		const redirect_url = checkoutCompletionUrl(clientRequestRef, shopPath);
		status = 0;
		payload = null;
		try {
			const res = await fetch(`${apiBase}/api/v2/shop/subscribe`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
				body: JSON.stringify({
					...shopLocator(guildId, siteId),
					price_id: priceId,
					client_request_ref: clientRequestRef,
					redirect_url
				})
			});
			status = res.status;
			payload = await res.json().catch(() => null);
			if (res.ok && payload && payload.url) {
				recordSoldLines(clientRequestRef, []);
				window.location.href = payload.url;
				return;
			}
		} catch {
			// fall through to honest failure below
		}
		code = (status === 409 && payload && payload.code) || '';
		if (status === 409) dropSubscribeRef(refs, refKey, clientRequestRef);
		if (code !== 'checkout_expired') break;
	}
	settle();
	showCheckoutMessage(surface, code === 'already_completed' && labels && labels.subscribeBought
		? labels.subscribeBought
		: checkoutErrorMessage(status, payload, labels));
}

function planCard(plan, apiBase, guildId, siteId, labels, detailBase, checkoutRefs) {
	const card = document.createElement('div');
	card.className = `${PREFIX}-card ${PREFIX}-plan`;
	card.setAttribute('data-product-id', plan.product_id);
	const body = document.createElement('div');
	body.className = `${PREFIX}-body`;
	const name = document.createElement('p');
	name.className = `${PREFIX}-name`;
	name.textContent = plan.name;
	body.appendChild(name);
	for (const price of plan.prices) {
		const row = document.createElement('div');
		row.className = `${PREFIX}-plan-price`;
		row.setAttribute('data-price-id', price.id);
		const text = document.createElement('p');
		text.className = `${PREFIX}-price`;
		text.textContent = planPriceText(price, labels.locale);
		const button = document.createElement('button');
		button.type = 'button';
		button.className = `${PREFIX}-buy ${PREFIX}-subscribe`;
		button.textContent = labels.subscribe;
		if (price.no_sale === true || unsellable(price.currency)) button.disabled = true;
		button.addEventListener('click', () =>
			startSubscribe(apiBase, guildId, price.id, button, checkoutRefs, labels, siteId, detailBase)
		);
		row.append(text, button);
		body.appendChild(row);
	}
	card.appendChild(body);
	return card;
}

// Appended AFTER the item grid (and the cart panel in cart mode), as its own grid: the item render
// paths start with `root.innerHTML = ''` and know nothing of plans, which keeps a plan out of every
// basket code path by construction.
function renderPlans(root, plans, apiBase, guildId, labels, detailBase, checkoutRefs) {
	const old = root.querySelector(`.${PREFIX}-plans`);
	if (old) old.remove();
	if (!plans.length) return;
	const siteId = root.getAttribute('data-site-id') || '';
	const grid = document.createElement('div');
	grid.className = `${PREFIX}-grid ${PREFIX}-plans`;
	grid.style.marginTop = '24px';
	for (const plan of plans) grid.appendChild(planCard(plan, apiBase, guildId, siteId, labels, detailBase, checkoutRefs));
	root.appendChild(grid);
}

// The plans the edge already drew (product-page-core.js#renderShopGrid) carry themselves as JSON
// on the block, the way itemsFromSsr reads the cards, so a hydrated page needs no second request.
// null means "no block": the edge that rendered this page predates plans.
function plansFromSsr(root) {
	const block = root.querySelector('[data-plans-ssr]');
	if (!block) return null;
	try { return normalizePlans(JSON.parse(block.getAttribute('data-plans-ssr'))); } catch { return null; }
}

// Locale-aware labels — read from data-* attributes so a zh-TW page can pass
// native strings (data-buy-label="購買" etc.). English defaults keep the widget
// self-contained for en pages. Per-item `buy_label` from the API (if any) still
// wins over the page-level default.
const LABEL_DICTIONARIES = {
	'en-US': { buy:'Buy', subscribe:'Subscribe', add:'Add to cart', soldOut:'Sold out', viewCart:'View cart', inCart:'In cart', cart:'Your cart', shop:'Shop', chooseOptions:'Choose options', checkout:'Checkout', confirmPrice:'Confirm new price', subtotal:'Total', taxIncluded:'incl. tax', remove:'Remove', quantity:'Quantity', decreaseQuantity:'Decrease quantity', increaseQuantity:'Increase quantity', emptyCart:'Add something on the left to get started.', unavailable:'Currently unavailable', unavailableNote:'Kept in your cart, but the shop is not listing these right now — they are not part of the checkout below.', cartUnavailable:"The cart can't be reached right now — you can still browse, and nothing in your cart has changed.", soldOutMessage:'Remove the sold-out item(s): {items}.', priceChangedMessage:'The price changed for {items}; review the new price and confirm checkout.', listSeparator:', ', storageNotice:'Your cart will not be kept when you leave this page.', cartTooManyLines:'Your cart has {lines} different items — checkout takes at most {max} at a time. Please remove {over} before checking out.', cartMixedCurrencies:'Your cart has items in different currencies. Please check them out separately.', checkoutError:"Couldn't start checkout — try again.", checkoutBusy:'Too many tries just now — wait a moment and try again.', checkoutClosed:"This shop isn't taking orders right now.", checkoutAgain:'That order was already started — please try again.', subscribeBought:'This subscription was already bought in this browser. Pressing the button again buys another one.', checkoutUnavailable:"The shop isn't responding — please try again shortly.", checkoutPending:'Taking you to payment…', checkoutNote:'Payment page is provided by Square (Japanese interface)', empty:'Nothing in the shop right now — check back soon.', unconnected:'No shop connected yet.', error:"Couldn't load the shop right now.", notOpen:'This shop is not taking payments yet.' },
	'ja-JP': { buy:'購入', subscribe:'定期購入', add:'カートに追加', soldOut:'売り切れ', viewCart:'カートを見る', inCart:'カート内', cart:'カート', shop:'ショップ', chooseOptions:'オプションを選択', checkout:'お会計へ', confirmPrice:'新価格を確認して進む', subtotal:'合計', taxIncluded:'税込', remove:'削除', quantity:'数量', decreaseQuantity:'数量を減らす', increaseQuantity:'数量を増やす', emptyCart:'左の商品をカートに追加してください。', unavailable:'現在お取り扱いがありません', unavailableNote:'カートに残していますが、現在ショップに掲載されていないため、下のお会計には含まれません。', cartUnavailable:'現在カートに接続できません。商品の閲覧は可能で、カートの内容は変わっていません。', soldOutMessage:'売り切れの商品を削除してください：{items}。', priceChangedMessage:'{items}の価格が変更されました。新価格を確認してからお会計へ進んでください。', listSeparator:'、', storageNotice:'このページを離れるとカートの内容は保存されません。', cartTooManyLines:'カート内の商品が{lines}種類あります。一度にお会計できるのは{max}種類までです。{over}種類を削除してからお進みください。', cartMixedCurrencies:'カートに異なる通貨の商品が入っています。通貨ごとに分けてご購入ください。', checkoutError:'お会計を開始できませんでした。もう一度お試しください。', checkoutBusy:'アクセスが集中しています。少し待ってからお試しください。', checkoutClosed:'現在このショップでは注文を受け付けていません。', checkoutAgain:'この注文はすでに開始されています。もう一度お試しください。', subscribeBought:'この定期購入は、このブラウザですでに購入済みです。もう一度ボタンを押すと、別の定期購入をもう1件購入することになります。', checkoutUnavailable:'ショップが応答していません。しばらくしてからお試しください。', checkoutPending:'お支払い画面へ移動しています…', checkoutNote:'お支払いページは Square が提供します', empty:'現在商品はありません。', unconnected:'ショップはまだ接続されていません。', error:'ショップを読み込めませんでした。', notOpen:'このショップはまだ支払いを受け付けていないため、現在ご購入いただけません。' },
	'zh-TW': { buy:'購買', subscribe:'訂閱', add:'加入購物車', soldOut:'已售完', viewCart:'查看購物車', inCart:'購物車內', cart:'購物車', shop:'商店', chooseOptions:'選擇規格', checkout:'前往結帳', confirmPrice:'確認新價格並結帳', subtotal:'總計', taxIncluded:'含稅', remove:'移除', quantity:'數量', decreaseQuantity:'減少數量', increaseQuantity:'增加數量', emptyCart:'請從左側加入商品。', unavailable:'目前沒有販售', unavailableNote:'已為你留在購物車，但商店目前沒有上架，不會列入下方結帳。', cartUnavailable:'目前無法連上購物車，仍可瀏覽商品；購物車內容沒有任何變動。', soldOutMessage:'請移除已售完的商品：{items}。', priceChangedMessage:'{items}的價格已變更；請確認新價格後再結帳。', listSeparator:'、', storageNotice:'離開此頁面後，購物車內容將不會保留。', cartTooManyLines:'購物車裡有 {lines} 種商品，一次最多只能結帳 {max} 種。請先移除 {over} 種再結帳。', cartMixedCurrencies:'購物車裡有不同幣別的商品，請分開結帳。', checkoutError:'無法開始結帳，請再試一次。', checkoutBusy:'目前嘗試次數過多，請稍候再試。', checkoutClosed:'此商店目前不接受訂單。', checkoutAgain:'此訂單已開始，請再試一次。', subscribeBought:'這個瀏覽器已經買過這項訂閱。再按一次會另外再買一份。', checkoutUnavailable:'商店目前沒有回應，請稍後再試。', checkoutPending:'正在前往付款頁面…', checkoutNote:'付款頁由 Square 提供（日文介面）', empty:'商店目前沒有商品，請稍後再來。', unconnected:'尚未連接商店。', error:'目前無法載入商店。', notOpen:'這家店還在準備收款，目前無法購買。' },
	// 0.11.10 (finding #15, 2026-09-03 cold-read): Simplified, added alongside zh-TW rather than
	// derived from it at runtime — the two diverge in wording, not just glyphs (結帳→结算, not a
	// character-for-character conversion of 結帳's simplified glyphs).
	'zh-CN': { buy:'购买', subscribe:'订阅', add:'加入购物车', soldOut:'已售罄', viewCart:'查看购物车', inCart:'购物车内', cart:'购物车', shop:'商店', chooseOptions:'选择规格', checkout:'去结算', confirmPrice:'确认新价格并结算', subtotal:'总计', taxIncluded:'含税', remove:'移除', quantity:'数量', decreaseQuantity:'减少数量', increaseQuantity:'增加数量', emptyCart:'请从左侧加入商品。', unavailable:'目前没有销售', unavailableNote:'已为你留在购物车，但商店目前没有上架，不会列入下方结算。', cartUnavailable:'目前无法连上购物车，仍可浏览商品；购物车内容没有任何变动。', soldOutMessage:'请移除已售罄的商品：{items}。', priceChangedMessage:'{items}的价格已变更；请确认新价格后再结算。', listSeparator:'、', storageNotice:'离开此页面后，购物车内容将不会保留。', cartTooManyLines:'购物车里有 {lines} 种商品，一次最多只能结算 {max} 种。请先移除 {over} 种再结算。', cartMixedCurrencies:'购物车里有不同币种的商品，请分开结算。', checkoutError:'无法开始结算，请再试一次。', checkoutBusy:'目前尝试次数过多，请稍候再试。', checkoutClosed:'此商店目前不接受订单。', checkoutAgain:'此订单已开始，请再试一次。', subscribeBought:'这个浏览器已经买过这项订阅。再按一次会另外再买一份。', checkoutUnavailable:'商店目前没有响应，请稍后再试。', checkoutPending:'正在前往支付页面…', checkoutNote:'付款页由 Square 提供（日文界面）', empty:'商店目前没有商品，请稍后再来。', unconnected:'尚未连接商店。', error:'目前无法加载商店。', notOpen:'这家店还在准备收款，目前无法购买。' },
	'ko-KR': { buy:'구매하기', subscribe:'구독하기', add:'장바구니에 담기', soldOut:'품절', viewCart:'장바구니 보기', inCart:'장바구니에 있음', cart:'장바구니', shop:'상점', chooseOptions:'옵션 선택', checkout:'결제하기', confirmPrice:'새 가격 확인', subtotal:'합계', taxIncluded:'세금 포함', remove:'삭제', quantity:'수량', decreaseQuantity:'수량 줄이기', increaseQuantity:'수량 늘리기', emptyCart:'왼쪽에서 상품을 장바구니에 담아 주세요.', unavailable:'지금은 판매하지 않습니다', unavailableNote:'장바구니에 남겨 두었지만 지금 상점에서 판매하지 않는 상품이라 아래 결제에는 포함되지 않습니다.', cartUnavailable:'지금은 장바구니에 연결할 수 없습니다. 상품은 계속 둘러볼 수 있으며 장바구니 내용은 바뀌지 않았습니다.', soldOutMessage:'품절된 상품을 삭제해 주세요: {items}.', priceChangedMessage:'다음 상품의 가격이 변경되었습니다: {items}. 새 가격을 확인한 후 결제해 주세요.', listSeparator:', ', storageNotice:'이 페이지를 떠나면 장바구니 내용이 저장되지 않습니다.', cartTooManyLines:'장바구니에 상품이 {lines}종류 있습니다. 한 번에 최대 {max}종류까지 결제할 수 있습니다. {over}종류를 삭제한 후 결제해 주세요.', cartMixedCurrencies:'장바구니에 통화가 다른 상품이 있습니다. 통화별로 나누어 결제해 주세요.', checkoutError:'결제를 시작하지 못했습니다. 다시 시도해 주세요.', checkoutBusy:'지금은 요청이 많습니다. 잠시 기다린 후 다시 시도해 주세요.', checkoutClosed:'이 상점은 지금 주문을 받지 않습니다.', checkoutAgain:'이 주문은 이미 시작되었습니다. 다시 시도해 주세요.', subscribeBought:'이 브라우저에서 이미 구매한 구독입니다. 버튼을 다시 누르면 구독을 하나 더 구매하게 됩니다.', checkoutUnavailable:'상점이 응답하지 않습니다. 잠시 후 다시 시도해 주세요.', checkoutPending:'결제 화면으로 이동하고 있습니다…', checkoutNote:'결제 화면은 Square가 제공합니다(일본어 화면)', empty:'지금은 상점에 상품이 없습니다. 나중에 다시 방문해 주세요.', unconnected:'아직 연결된 상점이 없습니다.', error:'지금은 상점을 불러올 수 없습니다.', notOpen:'이 상점은 아직 결제를 받고 있지 않습니다.' }
};

// 🩸 0.11.10: only recognised `zh-tw`/`zh-hant(-*)` — every OTHER zh tag (a genuine `zh-Hans`/
// `zh-CN`, or the bare `zh` a site's plain `<html lang>` carries) fell through to the English row,
// same shape as inbox-bubble's finding #5 fix. Same resolution order: an explicit Simplified signal
// (`hans`, or a `-CN`/`-SG` region with no script subtag) wins Simplified; a bare `zh` defaults
// Traditional, this coral's (and REEF's) existing zh-TW-first convention.
function localeDictionary(locale) {
	const normalized = String(locale || '').toLowerCase();
	if (normalized.startsWith('ja')) return { ...LABEL_DICTIONARIES['ja-JP'] };
	if (normalized.startsWith('ko')) return { ...LABEL_DICTIONARIES['ko-KR'] };
	if (normalized.startsWith('zh')) {
		const simplified = normalized.includes('hans') || /-(cn|sg)(-|$)/.test(normalized);
		return { ...LABEL_DICTIONARIES[simplified ? 'zh-CN' : 'zh-TW'] };
	}
	return { ...LABEL_DICTIONARIES['en-US'] };
}

function readLabels(el) {
	const locale = el.getAttribute('data-locale') || el.getAttribute('data-shop-locale') || (typeof document !== 'undefined' && document.documentElement && document.documentElement.lang) || 'en-US';
	const defaults = localeDictionary(locale);
	return {
		...defaults,
		locale,
		buy: el.getAttribute('data-buy-label') || defaults.buy,
		add: el.getAttribute('data-add-label') || defaults.add,
		subscribe: el.getAttribute('data-subscribe-label') || defaults.subscribe,
		chooseOptions: el.getAttribute('data-choose-options-label') || defaults.chooseOptions,
		checkout: el.getAttribute('data-checkout-label') || defaults.checkout,
		subtotal: el.getAttribute('data-subtotal-label') || defaults.subtotal,
		cart: el.getAttribute('data-cart-heading') || defaults.cart,
		emptyCart: el.getAttribute('data-empty-cart-label') || defaults.emptyCart,
		soldOut: el.getAttribute('data-sold-out-label') || defaults.soldOut,
		viewCart: el.getAttribute('data-view-cart-label') || defaults.viewCart,
		inCart: el.getAttribute('data-in-cart-label') || defaults.inCart,
		shop: el.getAttribute('data-shop-label') || defaults.shop,
		confirmPrice: el.getAttribute('data-confirm-price-label') || defaults.confirmPrice,
		remove: el.getAttribute('data-remove-label') || defaults.remove,
		quantity: el.getAttribute('data-quantity-label') || defaults.quantity,
		soldOutMessage: el.getAttribute('data-sold-out-message') || defaults.soldOutMessage,
		priceChangedMessage: el.getAttribute('data-price-changed-message') || defaults.priceChangedMessage,
		storageNotice: el.getAttribute('data-storage-notice') || defaults.storageNotice,
		// A row the catalog in hand does not confirm is KEPT and said out loud — see
		// loadPersistedCart. Both strings are site-overridable like every other label here,
		// because a shop with its own word for "we are not selling this at the moment" should
		// not have to accept ours.
		unavailable: el.getAttribute('data-unavailable-label') || defaults.unavailable,
		unavailableNote: el.getAttribute('data-unavailable-note') || defaults.unavailableNote,
		// Said when the catalog could not be read at all and the page fell back to the grid the
		// edge had already rendered: browsable, no till. See mount()'s renderBrowseOnly.
		cartUnavailable: el.getAttribute('data-cart-unavailable-note') || defaults.cartUnavailable,
		// Says how many lines a checkout takes, BEFORE the POST that would be refused for it.
		// {lines}/{max}/{over} are filled in by the panel — a site overriding this keeps them.
		cartTooManyLines: el.getAttribute('data-cart-limit-message') || defaults.cartTooManyLines,
		cartMixedCurrencies: el.getAttribute('data-mixed-currency-message') || defaults.cartMixedCurrencies,
		// Buyer-facing checkout failures. Plain language on purpose: a shopper can
		// act on "try again in a moment", never on "client_request_ref is required".
		checkoutError: el.getAttribute('data-checkout-error-label') || defaults.checkoutError,
		checkoutBusy: el.getAttribute('data-checkout-busy-label') || defaults.checkoutBusy,
		checkoutClosed: el.getAttribute('data-checkout-closed-label') || defaults.checkoutClosed,
		checkoutAgain: el.getAttribute('data-checkout-again-label') || defaults.checkoutAgain,
		checkoutUnavailable: el.getAttribute('data-checkout-unavailable-label') || defaults.checkoutUnavailable,
		// What the button SAYS while the checkout request is in flight (sweep #22).
		// Same data-* contract as every other label, so a zh-TW host passes its own.
		checkoutPending: el.getAttribute('data-checkout-pending-label') || defaults.checkoutPending,
		// 🔴 NOT `|| defaults.checkoutNote` — that would make `data-checkout-note=""` indistinguishable
		// from the attribute being absent, and "hide the note entirely" has to be an option a site can
		// reach (see the file-header doc comment). `getAttribute` (unlike a `||` short-circuit) already
		// tells the two apart on its own: `null` only when the attribute was never set at all — that is
		// the one case that falls back to the localized default; an explicit empty string wins as empty.
		checkoutNote: (() => { const v = el.getAttribute('data-checkout-note'); return v !== null ? v : defaults.checkoutNote; })(),
		empty: el.getAttribute('data-empty-label') || defaults.empty,
		unconnected: el.getAttribute('data-unconnected-label') || defaults.unconnected,
		error: el.getAttribute('data-error-label') || defaults.error,
		notOpen: el.getAttribute('data-not-open-label') || defaults.notOpen
	};
}

// A card's price: nothing at all, tax word included, without an amount or a knowable currency ('').
function cardPriceHtml(min, max, currency, labels) {
	if (noPrice(min) || currency === '') return '';
	return `${escHtml(formatPriceRange(min, max, currency, labels.locale))}${taxInclusiveSuffix(currency, labels.taxIncluded)}`;
}

function itemCard(it, labels, detailBase) {
	// When a detail base is set (e.g. data-detail-base="/shop") AND the item has a
	// slug, the image + name link to the product's own page; otherwise plain.
	const href = detailBase && it.slug ? `${detailBase}/${encodeURIComponent(it.slug)}` : '';
	const label = itemName(it);
	const img = it.image_url
		? `<img class="${PREFIX}-img" src="${escHtml(it.image_url)}" alt="${escHtml(label)}" loading="lazy">`
		: '';
	const nameInner = `<p class="${PREFIX}-name">${escHtml(label)}</p>`;
	const variantCount = it.variant_count || 1;
	// A sold-out item keeps its card, price, picture and links, and its one control is this disabled
	// button. The render paths below add a live control only to an item that is not sold out.
	const soldOut = itemSoldOut(it);
	const ranged = variantCount > 1 && href;

	// Multiple variants: adding the DEFAULT one straight from the grid would silently cart something
	// the shopper never chose. Route to the product page instead — the WHOLE card is one link (real,
	// keyboard-reachable, no nested interactive elements), price shows the variant range.
	if (ranged && !soldOut) {
		const card = document.createElement('a');
		card.className = `${PREFIX}-card ${PREFIX}-card--link`;
		card.href = href;
		card.innerHTML = `
			${img}
			<div class="${PREFIX}-body">
				${nameInner}
				<p class="${PREFIX}-price">${cardPriceHtml(it.price_min, it.price_max, it.currency, labels)}</p>
				<span class="${PREFIX}-buy">${escHtml(labels.chooseOptions)}</span>
			</div>
		`;
		return card;
	}

	const card = document.createElement('div');
	card.className = `${PREFIX}-card`;
	card.innerHTML = `
		${href ? `<a class="${PREFIX}-link" href="${escHtml(href)}">${img}</a>` : img}
		<div class="${PREFIX}-body">
			${href ? `<a class="${PREFIX}-link" href="${escHtml(href)}">${nameInner}</a>` : nameInner}
			<p class="${PREFIX}-price">${ranged ? cardPriceHtml(it.price_min, it.price_max, it.currency, labels) : cardPriceHtml(it.display_price, null, it.currency, labels)}</p>${soldOut ? `<button type="button" class="${PREFIX}-buy" disabled>${escHtml(labels.soldOut)}</button>` : ''}
		</div>
	`;
	return card;
}

// instant mode (default) — one Buy button per card, straight to checkout.
function renderInstant(root, items, apiBase, guildId, labels, detailBase, checkoutRefs) {
	// The page setting, read off the host like the locator below. The cart takes it from mount.
	const collectShipping = root.getAttribute('data-collect-shipping') === '1';
	// The sibling locator, read off the host rather than added to this signature — same choice
	// renderCart makes below, and for the same reason: mount() is not the only caller shape this
	// file has to keep working. With a guild it is never consulted (see shopLocator).
	const siteId = root.getAttribute('data-site-id') || '';
	const grid = document.createElement('div');
	grid.className = `${PREFIX}-grid`;
	items = withShopCurrency(items);
	const shop = shopCurrency(items);
	for (const it of items) {
		const card = itemCard({ ...it, currency: it.currency || shop }, labels, detailBase);
		if ((it.variant_count || 1) <= 1 && !itemSoldOut(it)) {
			const buy = document.createElement('button');
			buy.type = 'button';
			buy.className = `${PREFIX}-buy`;
			buy.textContent = it.buy_label || labels.buy;
			if (itemUnsellable(it)) buy.disabled = true;
			buy.addEventListener('click', () => {
				// Asked again at the press: the item may have sold out since this card was drawn.
				if (itemSoldOut(it)) { buy.disabled = true; buy.textContent = labels.soldOut; return; }
				return startCheckout(apiBase, guildId, it.variation_id, buy, checkoutRefs, labels, siteId, detailBase, it, collectShipping);
			});
			card.querySelector(`.${PREFIX}-body`).appendChild(buy);
		}
		grid.appendChild(card);
	}
	root.innerHTML = '';
	root.appendChild(grid);
}

// data-cart="bottom" — the bar at the bottom of the screen.
//
// The cart panel sits under the products, where a long list pushes it off the screen. The bar is
// what stays in view instead: the pictures of what is in the basket (most recently added first),
// how many, the total, and one button-sized target that scrolls to the panel and moves focus there.
// It is a pointer to the panel and nothing more. It holds no state of its own, has no checkout of
// its own and never opens a second copy of the basket, so whatever the panel can say (a sold-out
// line, a changed price, a kept row the shop is not listing) is said in exactly one place.
//
//   shown      while the basket has something in it AND the panel is not already on screen. An
//              empty basket has nothing to point at; a panel in view needs no pointer.
//   position   centred, at the corner dock's distance from the bottom edge (../shared/dock.mjs),
//              honouring the same owner reserve (--dc-dock-reserve). It stands above the
//              installed-app bar when the renderer switched that on, and above a corner bubble
//              when a corner dock holds one and the screen is too narrow for both side by side.
//   motion     an added product's picture travels to the bar, and the bar nudges. Neither happens
//              under prefers-reduced-motion, or while the panel is in view.
//
// 🔴 The bar is appended to <body>, not to the mount: a `position: fixed` box inside an ancestor
// with a transform (a reveal animation is enough) is positioned against that ancestor, not the
// screen. So it does not go away with the mount by itself — renderCart removes it through the same
// stop function that takes its window listeners off.
const BOTTOM_THUMBS_MAX = 5;

function prefersReducedMotion() {
	try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch { return false; }
}

function createBottomBar(root, panel, labels) {
	const bar = document.createElement('button');
	bar.type = 'button';
	bar.className = `${PREFIX}-bottom`;
	const thumbs = document.createElement('span');
	thumbs.className = `${PREFIX}-bottom-thumbs`;
	thumbs.setAttribute('aria-hidden', 'true');
	const count = document.createElement('span');
	count.className = `${PREFIX}-bottom-count`;
	const total = document.createElement('span');
	total.className = `${PREFIX}-bottom-total`;
	const cta = document.createElement('span');
	cta.className = `${PREFIX}-bottom-cta`;
	cta.textContent = labels.viewCart;
	bar.append(thumbs, count, total, cta);
	(document.body || root).appendChild(bar);
	// The panel is a scroll target that takes focus, so a keyboard or screen-reader user who
	// presses the bar lands in the basket rather than staying on a control that just went away.
	try { panel.setAttribute('tabindex', '-1'); } catch {}

	let quantity = 0;
	let panelInView = false;
	let observers = [];
	const ON = `${PREFIX}-bottom--on`;

	function show() {
		bar.classList[quantity > 0 && !panelInView ? 'add' : 'remove'](ON);
	}

	// The owner's bottom reserve, validated the way the dock validates it (dock.mjs#dockReserve): a
	// typo in a theme must not make this box's `bottom` invalid, which would drop it into the page.
	function reserve() {
		let v = '';
		try { v = String(getComputedStyle(bar).getPropertyValue('--dc-dock-reserve') || '').trim(); } catch { /* no CSSOM */ }
		const ok = v && !/%/.test(v) && typeof CSS !== 'undefined' && CSS.supports && CSS.supports('padding-bottom', v);
		try { bar.style.setProperty('--_dc-reserve', ok ? `clamp(0px,${v},50vh)` : '0px'); } catch {}
	}

	// A corner dock with something showing in it. The installed-app bar is not a corner: when it is
	// on, the corners are empty and the stylesheet already stands this bar above it.
	function lift() {
		let busy = false;
		try {
			for (const dock of document.querySelectorAll('dc-dock')) {
				if (dock.getAttribute('name') === 'bar' || dock.hidden) continue;
				for (const item of dock.children) if (!item.hidden) { busy = true; break; }
				if (busy) break;
			}
		} catch {}
		bar.classList[busy ? 'add' : 'remove'](`${PREFIX}-bottom--lifted`);
	}

	try {
		if (typeof IntersectionObserver === 'function') {
			// "In view" starts once the panel's top edge has cleared the strip the bar itself covers.
			const io = new IntersectionObserver((entries) => {
				if (!entries.length) return;
				panelInView = !!entries[entries.length - 1].isIntersecting;
				show();
			}, { rootMargin: '0px 0px -96px 0px' });
			io.observe(panel);
			observers.push(io);
		}
	} catch {}
	try {
		if (typeof MutationObserver === 'function' && document.body) {
			// Docks are created at the end of <body>, and their items come and go (the inbox joins
			// behind a network gate), so both the body's children and each dock are watched.
			const watched = typeof WeakSet === 'function' ? new WeakSet() : null;
			const mo = new MutationObserver(() => { watchDocks(); lift(); });
			const watchDocks = () => {
				for (const dock of document.querySelectorAll('dc-dock')) {
					if (watched && watched.has(dock)) continue;
					if (watched) watched.add(dock);
					mo.observe(dock, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
				}
			};
			mo.observe(document.body, { childList: true });
			watchDocks();
			observers.push(mo);
		}
	} catch {}
	reserve();
	lift();

	bar.addEventListener('click', () => {
		try { panel.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' }); } catch {}
		try { panel.focus({ preventScroll: true }); } catch {}
	});

	// `lines`: the basket's catalog entries, most recently added first.
	function sync(lines, itemCount, totalText) {
		quantity = itemCount;
		count.textContent = String(itemCount);
		total.textContent = totalText;
		const pictured = lines.filter((it) => it && it.image_url).slice(0, BOTTOM_THUMBS_MAX);
		const n = pictured.length;
		// More pictures overlap more, so the row grows slowly and the button beside it stays put.
		try { thumbs.style.setProperty('--_dc-overlap', `${n <= 3 ? 9 : Math.min(22, 7 + (n - 2) * 3)}px`); } catch {}
		// Markup, escaped, exactly as itemCard writes a card's picture.
		thumbs.innerHTML = pictured.map((it, i) =>
			`<img class="${PREFIX}-bottom-thumb" src="${escHtml(it.image_url)}" alt="" style="z-index:${n - i}">`).join('');
		lift();
		show();
	}

	// Called BEFORE the add is applied, with the card that was pressed: the grid is redrawn by the
	// add, so the picture's place on screen has to be read first. Returns the second half, to run
	// once the bar shows the new basket — or null when nothing should move.
	function takeOff(card) {
		if (panelInView || prefersReducedMotion()) return null;
		let source = null, from = null;
		try {
			source = card && card.querySelector(`.${PREFIX}-img`);
			from = source && source.getBoundingClientRect();
		} catch {}
		if (!from || !from.width || !from.height) return null;
		const flyer = source.cloneNode(false);
		flyer.className = `${PREFIX}-flying`;
		flyer.removeAttribute('loading');
		flyer.setAttribute('aria-hidden', 'true');
		flyer.alt = '';
		Object.assign(flyer.style, { left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px` });
		return function land() {
			let to = null;
			try { to = (thumbs.firstChild || bar).getBoundingClientRect(); } catch {}
			if (!to || !to.width || typeof requestAnimationFrame !== 'function') return;
			document.body.appendChild(flyer);
			const dx = to.left + to.width / 2 - (from.left + from.width / 2);
			const dy = to.top + to.height / 2 - (from.top + from.height / 2);
			const scale = Math.max(0.08, Math.min(1, to.height / from.height));
			requestAnimationFrame(() => requestAnimationFrame(() => {
				flyer.style.transform = `translate(${dx}px, ${dy}px) scale(${scale})`;
				flyer.style.opacity = '.25';
				flyer.style.borderRadius = '50%';
			}));
			setTimeout(() => { try { flyer.remove(); } catch {} }, 650);
			bar.classList.add(`${PREFIX}-bottom--bump`);
			setTimeout(() => bar.classList.remove(`${PREFIX}-bottom--bump`), 220);
		};
	}

	function remove() {
		for (const o of observers) { try { o.disconnect(); } catch {} }
		observers = [];
		try { bar.remove(); } catch {}
	}

	return { sync, takeOff, remove };
}

// Numbers the panels, so an id names one element on a page with several shops.
let cartPanels = 0;

// cart mode (data-cart="1") — add/adjust quantities, one Checkout for the whole
// cart. State is a per-mount Map(variation_id -> qty); the grid and the summary
// panel both re-render off it.
function renderCart(root, items, apiBase, guildId, labels, collectShipping, detailBase, checkoutRefs) {
	// Two indexes, because a GRID row and a CART line are keyed differently: the grid shows one
	// card per item (its default variation), while the basket holds whichever variation the
	// shopper actually picked. Everything the cart does — reconcile, line lookup, conflict
	// naming — goes through the second one.
	items = withShopCurrency(items);
	const itemsById = new Map(items.map((it) => [it.variation_id, it]));
	const cartItemsById = cartCatalogByVariation(items);
	const lineStates = new Map();
	const noticeId = `${PREFIX}-mixed-${++cartPanels}`;
	// True while a cart checkout request is out (tile#328): a `storage` event then waits for the
	// next action rather than redrawing the pending button. See syncFromStorage below.
	let checkoutInFlight = false;
	// clear the cart if we've just returned from a completed checkout, then
	// hydrate from localStorage (reconciled against the live catalog).
	// The site locator, read off the host the same way data-cart below is, so the exported
	// signature — which feelreef's SPA wrapper and two tests here drive — does not move.
	//
	// One read, two uses, spelled separately because they are two decisions that happen to agree:
	// `siteId` is what names a guildless storefront on the WIRE (shopLocator, at the checkout
	// below), while `storeId` is the BASKET's localStorage key. With a guild, storeId is the
	// guild — character for character the key a live shop already wrote, which is the whole
	// point: that key lives on the shopper's machine, so moving it would empty the basket rather
	// than migrate it.
	const siteId = root.getAttribute('data-site-id') || '';
	const storeId = guildId || siteId;
	consumeCheckoutReturn();
	const cart = loadPersistedCart(storeId, cartItemsById);

	// products on the left, sticky cart on the right (feelreef picker layout). With data-cart="header"
	// the sidebar is suppressed (grid full-width) but the panel is STILL rendered — a header drawer
	// relocates it out. The hide is scoped to `--hosted-cart > .cart`, so once relocated (no longer a
	// child of the hosted layout) the panel shows normally in the drawer; and there's no inline flash.
	//
	// With data-cart="bottom" the panel stays here, full width under the grid, and a bar at the
	// bottom of the screen leads to it (createBottomBar).
	const placement = root.getAttribute('data-cart');
	const noSidebar = placement === 'header';
	const bottomCart = placement === 'bottom';
	root.innerHTML = '';
	const layout = document.createElement('div');
	layout.className = `${PREFIX}-layout` + (noSidebar ? ` ${PREFIX}-layout--hosted-cart` : '') + (bottomCart ? ` ${PREFIX}-layout--bottom-cart` : '');
	const grid = document.createElement('div');
	grid.className = `${PREFIX}-grid`;
	const panel = document.createElement('div');
	panel.className = `${PREFIX}-cart`;
	layout.append(grid, panel);
	root.appendChild(layout);

	// Bottom mode only. `recent` is the order the bar shows pictures in: the line touched last comes
	// first. It lives for this page view and is never stored — the stored basket keeps its own order.
	// A mount that is drawn again takes the previous mount's bar away first (its stop function).
	if (bottomCart) { try { const previous = cartSyncStops && cartSyncStops.get(root); if (previous) previous(); } catch {} }
	const bar = bottomCart ? createBottomBar(root, panel, labels) : null;
	const recent = bar ? [...cart.keys()].reverse() : null;

	// tile#328: bring the in-memory basket up to the stored one (see rebaseCart). A line state for a
	// line that is no longer in the basket goes with it.
	function resync() {
		const changed = rebaseCart(storeId, cart, cartItemsById);
		for (const vid of [...lineStates.keys()]) if (!cart.has(vid)) lineStates.delete(vid);
		return changed;
	}

	// Every write on a shopper's action: the action is already applied to `cart`; re-read the stored
	// basket in the same task, merge, write, take in anything written meanwhile, draw.
	function commit() {
		resync();
		persistCart(storeId, cart);
		resync();
		render();
	}

	function setQty(vid, qty) {
		const q = Math.max(0, Math.min(99, qty | 0));
		if (recent && q > (cart.get(vid) || 0)) {
			const at = recent.indexOf(vid);
			if (at >= 0) recent.splice(at, 1);
			recent.unshift(vid);
		}
		if (q <= 0) { cart.delete(vid); lineStates.delete(vid); }
		else cart.set(vid, q);
		commit();
	}

	// An add pressed on a product card. Outside bottom mode this is setQty and nothing else.
	// Asked again at the press whether the item can still be bought. The panel's own stepper passes no
	// card: a line already in the basket is marked by the checkout's answer, not here.
	function addFromCard(card, vid, qty) {
		if (card && itemSoldOut(itemsById.get(vid))) { renderGrid(); return; }
		const land = bar ? bar.takeOff(card) : null;
		setQty(vid, qty);
		if (land) land();
	}

	// What a line or a card is priced in. Asked each time: a changed price can name a currency the
	// catalog did not (handleConflict).
	function currencyOf(it) {
		return String(it.currency || shopCurrency([...cartItemsById.values()]));
	}

	// A line's amount, or null when the catalog sent no price or no knowable currency for it.
	function lineAmount(it, qty) {
		if (noPrice(it.display_price) || !currencyOf(it)) return null;
		return Number(it.display_price) * qty;
	}

	// The basket's subtotals, one per currency in basket order: amounts of different currencies are
	// never added. `totals` is empty while any line has no amount, since a sum without it would be
	// too low. `mixed` is the basket no single checkout can take.
	// tile#444: a line the basket holds for an item this page does not sell.
	function basketUnsellable() {
		return [...cart.keys()].some((vid) => itemUnsellable(cartItemsById.get(vid)));
	}

	function cartTotals() {
		const byCurrency = new Map();
		let complete = true;
		for (const [vid, qty] of cart) {
			const it = cartItemsById.get(vid);
			if (!it) continue;
			const amount = lineAmount(it, qty);
			const currency = currencyOf(it).toUpperCase();
			if (amount == null) complete = false;
			if (currency) byCurrency.set(currency, (byCurrency.get(currency) || 0) + (amount || 0));
		}
		// An empty basket's zero is in the seller's own currency.
		if (!cart.size) byCurrency.set((items.find((it) => it.currency) || {}).currency || 'USD', 0);
		return { mixed: byCurrency.size > 1, totals: complete ? [...byCurrency] : [] };
	}

	// What the bar says: the same lines, quantities and total the panel shows — a row the catalog
	// in hand does not confirm is in neither.
	function syncBar() {
		for (const vid of cart.keys()) if (recent.indexOf(vid) < 0) recent.push(vid);
		let quantity = 0;
		const lines = [];
		for (const vid of recent) {
			const it = cart.has(vid) ? cartItemsById.get(vid) : null;
			if (!it) continue;
			quantity += cart.get(vid);
			lines.push(it);
		}
		bar.sync(lines, quantity, cartTotals().totals.map(([currency, amount]) => formatPrice(amount, currency, labels.locale)).join(' + '));
	}

	// The only way a KEPT-but-unsellable row leaves this machine: the shopper says so. There is
	// no automatic counterpart — see loadPersistedCart for why a reconcile that deletes is the
	// defect this release exists to take back out.
	function removeUnavailable(vid) {
		cart.unavailable.delete(vid);
		commit();
	}

	function stepper(vid, disabled = false, card = null, addable = true) {
		const wrap = document.createElement('div');
		wrap.className = `${PREFIX}-stepper`;
		const qty = cart.get(vid) || 0;
		const minus = document.createElement('button');
		minus.type = 'button';
		minus.className = `${PREFIX}-step`;
		minus.textContent = '−'; // minus sign
		minus.setAttribute('aria-label', labels.decreaseQuantity);
		minus.disabled = disabled;
		minus.addEventListener('click', () => setQty(vid, (cart.get(vid) || 0) - 1));
		const count = document.createElement('span');
		count.className = `${PREFIX}-qty`;
		count.textContent = String(qty);
		const plus = document.createElement('button');
		plus.type = 'button';
		plus.className = `${PREFIX}-step`;
		plus.textContent = '+';
		plus.setAttribute('aria-label', labels.increaseQuantity);
		plus.disabled = disabled || !addable;
		plus.addEventListener('click', () => addFromCard(card, vid, (cart.get(vid) || 0) + 1));
		wrap.append(minus, count, plus);
		return wrap;
	}

	function renderGrid() {
		grid.innerHTML = '';
		for (const it of items) {
			const card = itemCard({ ...it, currency: currencyOf(it) }, labels, detailBase);
			if ((it.variant_count || 1) <= 1 && !itemSoldOut(it)) {
				const body = card.querySelector(`.${PREFIX}-body`);
				if (cart.get(it.variation_id)) {
					body.appendChild(stepper(it.variation_id, false, card, !itemUnsellable(it)));
				} else {
					const add = document.createElement('button');
					add.type = 'button';
					add.className = `${PREFIX}-buy`;
					add.textContent = it.add_label || labels.add;
					if (itemUnsellable(it)) add.disabled = true;
					add.addEventListener('click', () => addFromCard(card, it.variation_id, 1));
					body.appendChild(add);
				}
			}
			grid.appendChild(card);
		}
	}

	// The cart is ALWAYS visible in cart mode (like feelreef's "$0/yr" panel):
	// running total up top, then either a hint (empty) or the editable lines.
	function renderPanel() {
		// An EMPTY cart's zero is in the seller's OWN currency, not a hardcoded 'USD': a JPY
		// seller's resting panel rendered "$0.00" next to a wall of ¥ prices (caught live on the
		// first non-USD BYO seller's shop). See cartTotals.
		const { mixed, totals } = cartTotals();
		panel.innerHTML = '';

		const heading = document.createElement('p');
		heading.className = `${PREFIX}-cart-h`;
		heading.textContent = labels.cart;
		panel.appendChild(heading);

		// The order on the page: heading · [total label] · total (once per currency) · hint-or-lines ·
		// checkout. The tail, the hint or the lines, is built here and appended below the totals.
		let tail;
		if (cart.size === 0) {
			const hint = document.createElement('p');
			hint.className = `${PREFIX}-cart-hint`;
			hint.textContent = labels.emptyCart;
			tail = hint;
		} else {
			const lines = document.createElement('div');
			lines.className = `${PREFIX}-cart-lines`;
			for (const [vid, qty] of cart) {
				const it = cartItemsById.get(vid);
				if (!it) continue;
				const state = lineStates.get(vid);

				const line = document.createElement('div');
				line.className = `${PREFIX}-line` + (state && state.reason === 'sold_out' ? ` ${PREFIX}-line--sold-out` : '');
				const main = document.createElement('div');
				main.className = `${PREFIX}-line-main`;
				const name = document.createElement('span');
				name.className = `${PREFIX}-line-name`;
				name.textContent = itemName(it);
				main.append(name);
				if (state && state.reason === 'sold_out') {
					const badge = document.createElement('span');
					badge.className = `${PREFIX}-line-badge`;
					badge.textContent = labels.soldOut;
					main.appendChild(badge);
				}
				main.appendChild(stepper(vid, !!(state && state.reason === 'sold_out'), null, !itemUnsellable(it)));
				const price = document.createElement('span');
				price.className = `${PREFIX}-line-price`;
				price.innerHTML = cartLinePriceHtml(lineAmount(it, qty), currencyOf(it), labels);
				const rm = document.createElement('button');
				rm.type = 'button';
				rm.className = `${PREFIX}-rm`;
				rm.textContent = '×'; // multiplication sign as remove glyph
				rm.setAttribute('aria-label', `${labels.remove} ${itemName(it)}`);
				rm.addEventListener('click', () => setQty(vid, 0));
				line.append(main, price, rm);
				lines.appendChild(line);
			}
			tail = lines;
		}

		// One tax statement per row: the lines carry 税込 after the amount (same markup as the card),
		// the total carries it inside its label —「合計（税込）」— which is how a Japanese shop writes
		// a total. subtotalLabel() is '' for every other currency, so no node is created and those
		// panels keep exactly the two-element head they have always had.
		for (const [currency, amount] of totals) {
			const totalLabel = subtotalLabel(currency, labels);
			if (totalLabel) {
				const sub = document.createElement('p');
				sub.className = `${PREFIX}-cart-subtotal`;
				sub.textContent = totalLabel;
				panel.appendChild(sub);
			}
			const total = document.createElement('p');
			total.className = `${PREFIX}-cart-total`;
			total.textContent = formatPrice(amount, currency, labels.locale);
			panel.appendChild(total);
		}
		panel.appendChild(tail);

		// The rows the catalog in hand did not confirm. They are NOT lines: no price (this page
		// has no record of one — the catalog is where a price comes from), no stepper, no part of
		// the total, and nothing of theirs reaches the POST. What they get is the two things a
		// shopper needs — to see that their basket still holds them, and to be able to throw one
		// away on purpose. The variation id is printed because it is the only name this page has
		// for a product the catalog is not describing; a support conversation can start from it.
		if (cart.unavailable && cart.unavailable.size) {
			const held = document.createElement('div');
			held.className = `${PREFIX}-cart-held`;
			const heldNote = document.createElement('p');
			heldNote.className = `${PREFIX}-held-note`;
			heldNote.textContent = labels.unavailableNote;
			held.appendChild(heldNote);
			for (const [vid, qty] of cart.unavailable) {
				const line = document.createElement('div');
				line.className = `${PREFIX}-held-line`;
				const main = document.createElement('div');
				main.className = `${PREFIX}-line-main`;
				const name = document.createElement('span');
				name.className = `${PREFIX}-line-name`;
				name.textContent = labels.unavailable;
				const ref = document.createElement('span');
				ref.className = `${PREFIX}-line-ref`;
				ref.textContent = vid;
				const count = document.createElement('span');
				count.className = `${PREFIX}-line-qty`;
				count.textContent = `× ${qty}`;
				main.append(name, ref, count);
				const rm = document.createElement('button');
				rm.type = 'button';
				rm.className = `${PREFIX}-rm`;
				rm.textContent = '×'; // multiplication sign as remove glyph, same as a live line
				rm.setAttribute('aria-label', `${labels.remove} ${vid}`);
				rm.addEventListener('click', () => removeUnavailable(vid));
				line.append(main, rm);
				held.appendChild(line);
			}
			panel.appendChild(held);
		}

		// The backend refuses more than MAX_CART_LINES lines with a 400 a shopper cannot read as
		// anything but "try again" (see the constant above). Said here instead, in the panel, with
		// the number in it and BEFORE the request that could only be refused — and the button is
		// held shut, because a checkout that cannot succeed should not be offered. A shopper over
		// the cap can still edit every line: this is a gate on the till, not on the basket.
		if (cart.size > MAX_CART_LINES) {
			const over = document.createElement('p');
			over.className = `${PREFIX}-cart-limit`;
			over.setAttribute('role', 'alert');
			over.textContent = String(labels.cartTooManyLines || '')
				.replace('{lines}', String(cart.size))
				.replace('{max}', String(MAX_CART_LINES))
				.replace('{over}', String(cart.size - MAX_CART_LINES));
			panel.appendChild(over);
		}
		// One checkout is one currency: the backend refuses the rest, and "try again" can never work.
		if (mixed) {
			const separate = document.createElement('p');
			separate.setAttribute('id', noticeId);
			separate.className = `${PREFIX}-cart-limit`;
			separate.setAttribute('role', 'alert');
			separate.textContent = labels.cartMixedCurrencies;
			panel.appendChild(separate);
		}

		const checkout = document.createElement('button');
		checkout.type = 'button';
		checkout.className = `${PREFIX}-checkout`;
		const confirmsPrice = [...lineStates.values()].some((state) => state.reason === 'price_changed');
		const hasSoldOut = [...lineStates.values()].some((state) => state.reason === 'sold_out');
		checkout.textContent = confirmsPrice ? labels.confirmPrice : labels.checkout;
		const hasUnsellable = basketUnsellable();
		checkout.disabled = cart.size === 0 || hasSoldOut || hasUnsellable || cart.size > MAX_CART_LINES || mixed;
		if (mixed) checkout.setAttribute('aria-describedby', noticeId);
		checkout.addEventListener('click', () => {
			// tile#328: the screen may show a basket another tab has changed since (a receipt that
			// took the paid lines off). Send nothing the screen does not show: draw the stored basket
			// and let the shopper press again. The same for a basket that a catalog refresh after a
			// refused checkout (handleConflict) has made mixed since it was drawn.
			// tile#444: and one that the refresh has put in a code this page does not sell.
			if (resync() || cartTotals().mixed || basketUnsellable()) { render(); return; }
			if (confirmsPrice) lineStates.clear();
			checkoutInFlight = true;
			const done = () => { checkoutInFlight = false; };
			return startCartCheckout(apiBase, guildId, cart, collectShipping, checkout, labels, checkoutRefs, siteId, handleConflict)
				.then(done, (e) => { done(); throw e; });
		});
		panel.appendChild(checkout);
		// Finding #12 (2026-09-03 cold-read): the Square-hosted page a shopper lands on after
		// this button is Square's own surface, and today it is ALWAYS Japanese — a zh-TW/en-US
		// shopper who has read this shop's own language the whole way through got dropped into
		// that with no warning. `checkoutNote` is '' (falsy) when a site explicitly suppressed it
		// via `data-checkout-note=""`, so no empty node is created either way.
		if (labels.checkoutNote) {
			const note = document.createElement('p');
			note.className = `${PREFIX}-checkout-note`;
			note.textContent = labels.checkoutNote;
			panel.appendChild(note);
		}
		const storageText = storageAvailabilityNotice(cart.storageAvailable, labels);
		if (storageText) {
			const notice = document.createElement('p');
			notice.className = `${PREFIX}-storage-notice`;
			notice.textContent = storageText;
			panel.appendChild(notice);
		}
	}

	// The price a refused checkout named for each line, on the basket's own records. Applied again after
	// the catalog refresh below, which rebuilds those records: the refusal is what checkout would charge.
	function applyPriceStates(states) {
		for (const [vid, state] of states) {
			if (state.reason === 'price_changed' && state.price_minor !== undefined) {
				const it = cartItemsById.get(vid);
				if (it) {
					const currency = state.currency || currencyOf(it);
					// tile#444: a line the refusal or the catalog now prices in a code this page does not
					// sell stays refused, whichever of the two the record ends up naming.
					if (unsellable(currency) || unsellable(currencyOf(it)) || unsellable(saleCurrency(it))) it.no_sale = true;
					// tile#444: no display amount for a code the runtime does not list, rather than a guess.
					const digits = currencyDigits(currency);
					it.display_price = digits === null ? null : state.price_minor / (10 ** digits);
					it.currency = currency;
				}
			}
		}
	}

	async function handleConflict(states, reason) {
		lineStates.clear();
		for (const [vid, state] of states) lineStates.set(vid, state);
		applyPriceStates(states);
		render();
		const names = [...states.keys()].map((vid) => itemName(cartItemsById.get(vid) || { name: vid })).join(labels.listSeparator);
		const message = (reason === 'sold_out' ? labels.soldOutMessage : labels.priceChangedMessage).replace('{items}', () => names);
		showCheckoutMessage(panel, message);
		try {
			const data = await fetchCatalog(apiBase, shopLocatorParam(guildId, siteId));
			for (const fresh of withShopCurrency((Array.isArray(data && data.items) ? data.items : []).map(withVariantSummary))) {
				const current = itemsById.get(fresh.variation_id);
				if (current) Object.assign(current, fresh);
			}
			// The cart index holds its own per-variant records for multi-variant items, so a
			// refreshed catalog has to be re-derived into it or a basket line would keep quoting
			// the price the conflict was about.
			for (const [vid, entry] of cartCatalogByVariation(items)) cartItemsById.set(vid, entry);
			applyPriceStates(states);
			// The panel and the bar too, not only the grid: what the basket shows and what its button
			// may send follow the refreshed catalog (a currency it no longer sells shuts checkout).
			render();
			showCheckoutMessage(panel, message);
		} catch { /* conflict remains actionable even if refresh fails */ }
	}

	// The derived held set, published where the ONE reader outside this file can see it.
	//
	// sitetile's header badge (`header-actions/header-actions-cart.js`) is painted on every page of
	// the site and has only the raw rows to count — which is exactly why 0.11.15 marked held rows on
	// disk, and exactly the mistake this version takes back out. The marking belongs to the page
	// that has the catalog, so it is published as an attribute of THIS mount, rebuilt on every
	// render, and never written to the shopper's machine.
	//
	// 🔴 A page without this attribute — no coral, an OLDER coral, a failed mount — counts every row.
	// That is an OVER-count while a row is held, never an under-count, and never a charge: the POST
	// is built from `cart` alone. See ./PROVENANCE.md § 0.11.16 for the mixed-fleet table.
	function publishHeld() {
		try { root.setAttribute('data-cart-held', JSON.stringify([...cart.unavailable.keys()])); } catch {}
	}

	function render() {
		renderGrid();
		renderPanel();
		publishHeld();
		if (bar) syncBar();
	}

	// tile#328: another tab changed the basket. Re-read it and draw it; never write from here (two
	// tabs holding different catalogs would otherwise rewrite each other's bytes back and forth).
	//
	// Not while a checkout request is in flight: its pending button would be redrawn as a live one,
	// and the basket on screen would stop being the one that was sent. The next action re-reads
	// anyway (commit, and the checkout click above), so nothing stale can be written or sent.
	function syncFromStorage() {
		if (checkoutInFlight) return;
		if (root.isConnected === false) { stopSync(); return; }
		if (resync()) render();
	}
	function onStorage(e) {
		try {
			if (e && e.key !== null && e.key !== undefined && e.key !== cartStore(storeId)) return;
			if (e && e.storageArea && e.storageArea !== window.localStorage) return;
		} catch {
			return;
		}
		syncFromStorage();
	}
	// A page restored from the back/forward cache missed every `storage` event while it was stored.
	// It is the common way to meet this: Checkout leaves THIS tab for the payment page, and Back
	// from the receipt brings the shop back with the basket it had before the order.
	function onPageShow(e) {
		if (e && e.persisted) syncFromStorage();
	}
	function stopSync() {
		try {
			window.removeEventListener('storage', onStorage);
			window.removeEventListener('pageshow', onPageShow);
		} catch {}
		if (bar) bar.remove();
	}
	try {
		const previous = cartSyncStops && cartSyncStops.get(root);
		if (previous) previous();
		if (typeof window.addEventListener === 'function') {
			window.addEventListener('storage', onStorage);
			window.addEventListener('pageshow', onPageShow);
			if (cartSyncStops) cartSyncStops.set(root, stopSync);
		}
	} catch {}

	render();
}

// Read the item list back off the edge-SSR'd cards, so the client can rebuild the grid with NO
// network call: variation_id / price / currency / slug / the sibling variations from data-attrs,
// name from the card text. The edge worker keeps the SSR ≤60s fresh, so the GRID needs no
// re-fetch to be current.
//
// That says nothing about the BASKET, which is reconciled against whatever this returns every
// time (loadPersistedCart) — a basket is the shopper's own machine's memory, arbitrarily old, and
// the reconcile is what keeps a deleted product from reaching the till. Reading "needs no
// reconcile" as covering both is what let a card describing 1 of 4 variations be trusted with a
// basket holding all four; see ssrCatalogMissesSiblings below.
function itemsFromSsr(grid) {
	const out = [];
	grid.querySelectorAll(`.${PREFIX}-card`).forEach((c) => {
		const vid = c.getAttribute('data-variation-id');
		if (!vid) return;
		const nameEl = c.querySelector(`.${PREFIX}-name`);
		const imgEl = c.querySelector(`.${PREFIX}-img`);
		const priceRaw = c.getAttribute('data-price');
		const price = (priceRaw == null || priceRaw === '') ? null : Number(priceRaw);
		const countRaw = c.getAttribute('data-variant-count');
		const minRaw = c.getAttribute('data-price-min');
		const maxRaw = c.getAttribute('data-price-max');
		// The card's sibling variations, when it stands for more than one. Without them the
		// rebuilt catalog knows one id per item and the basket's other lines look like ghosts —
		// see cartCatalogByVariation above. A card from an older edge render carries no such
		// attribute, and an item with a single variation carries one only to say it is sold out:
		// otherwise both stay [].
		let variants = [];
		const variantsRaw = c.getAttribute('data-variants');
		if (variantsRaw) {
			try {
				const parsed = JSON.parse(variantsRaw);
				if (Array.isArray(parsed)) variants = parsed.filter((v) => v && v.id);
			} catch { /* an unreadable attribute is no worse than the absent one */ }
		}
		out.push({
			variation_id: vid,
			variants,
			name: nameEl ? nameEl.textContent : '',
			image_url: imgEl ? (imgEl.getAttribute('src') || '') : '',
			display_price: (price != null && !isNaN(price)) ? price : null,
			currency: c.getAttribute('data-currency') || '',
			slug: c.getAttribute('data-slug') || '',
			// tile#444: the worker refused to sell it; the redrawn card keeps that.
			...(c.getAttribute('data-no-sale') !== null ? { no_sale: true } : {}),
			variant_count: countRaw ? (parseInt(countRaw, 10) || 1) : 1,
			price_min: (minRaw == null || minRaw === '') ? null : Number(minRaw),
			price_max: (maxRaw == null || maxRaw === '') ? null : Number(maxRaw)
		});
	});
	return out;
}

// 🩸 THE TWO HALVES OF THIS FIX SHIP DOWN PIPELINES THAT NEVER SHAKE HANDS, and this is the
// handshake, written in the markup itself.
//
// `data-variants` — the attribute the sibling ids above are read out of — is written by the OTHER
// artifact: ./product-page-core.js#renderShopGrid, concatenated into each site's own
// `dist/_worker.js` by ./emit-shop-function.mjs at SITE BUILD time. Publishing this coral does not
// rebuild a single worker, no version links the two, and nothing anywhere notices when only one of
// them moved. So a shop that takes the fixed coral while its worker is still the old one SSRs cards
// that each name one variation, and hydrating that half-catalog would read the shopper's other four
// lines as ghosts and delete them — the exact basket of the 2026-09-14 report, on a shop whose coral
// was already "fixed" (./cart-variant-collapse.test.mjs, "an SSR grid from an OLD worker").
//
// A card that says it stands for MORE THAN ONE variation and then names none of them is that stale
// worker, stating it in its own markup. Taken for what it is — an INCOMPLETE record of the catalog
// rather than a complete one — the only safe thing to do with it is not to use it: fall through to
// the fetch, which answers with every variation the seller sells. That costs one request on that
// page, and it is correct with only one of the two deploys done.
//
// Instant mode is deliberately NOT gated. It holds no basket against this catalog and its
// multi-variant card is a link to the product page either way, so a missing sibling list costs it
// nothing — gating it would buy a permanent extra request per page load and change nothing on
// screen.
function ssrCatalogMissesSiblings(items) {
	return (items || []).some((it) =>
		(it.variant_count || 1) > 1 && !(Array.isArray(it.variants) && it.variants.length > 0)
	);
}

// Placeholder cards holding the grid's shape while the catalog loads — reserves space (no layout
// shift). Only the NON-SSR path uses this (a static build, or a host whose edge worker isn't
// rendering the grid); an edge-SSR'd page never blanks in the first place.
function skeletonHtml(cartMode) {
	const cards = Array.from({ length: 6 }, () =>
		`<div class="${PREFIX}-card ${PREFIX}-skel"><div class="${PREFIX}-img ${PREFIX}-skel-box"></div><div class="${PREFIX}-body"><div class="${PREFIX}-skel-line"></div><div class="${PREFIX}-skel-line ${PREFIX}-skel-line--sm"></div></div></div>`
	).join('');
	const grid = `<div class="${PREFIX}-grid" aria-hidden="true">${cards}</div>`;
	return cartMode ? `<div class="${PREFIX}-layout">${grid}</div>` : grid;
}

// The store, minus the till. Used when cart mode fell through to the fetch (a worker that predates
// `data-variants`) and the fetch could not answer — but the edge had ALREADY rendered a complete,
// current grid into this root a moment ago.
//
// 🩸 Reviewed 2026-09-14 as P2-1. Before the fall-through existed, that shop was 0 requests and
// browsable; after it, a failed request replaced a working storefront with one line of error text,
// and an `items: []` 200 replaced it with "Nothing in the shop right now". The window in which that
// happens is precisely the window this branch exists for — coral deployed, worker not yet — so the
// regression was aimed at exactly the shops the fix was for.
//
// What is kept and what is not. The GRID is the edge's own render and is as true as it was a moment
// ago, so the cards stay, links and all. The BASKET is not: reconciling it needs a catalog, this
// page has none, and hydrating a cart panel from an SSR set that admits it is incomplete is the
// defect two commits back. So: no reconcile, no panel, no checkout button, nothing read from or
// written to storage — and a line that says the cart is the part that is missing, rather than
// leaving a shopper to work out why the button they expected is not there.
function renderBrowseOnly(root, items, labels, detailBase) {
	const note = document.createElement('p');
	note.className = `${PREFIX}-cart-offline`;
	note.setAttribute('role', 'status');
	note.textContent = labels.cartUnavailable;
	const grid = document.createElement('div');
	grid.className = `${PREFIX}-grid`;
	items = withShopCurrency(items);
	const shop = shopCurrency(items);
	for (const it of items) grid.appendChild(itemCard({ ...it, currency: it.currency || shop }, labels, detailBase));
	root.innerHTML = '';
	root.append(note, grid);
}

async function mount(el) {
	injectStyles();
	el.classList.add(PREFIX);
	const guildId = el.getAttribute('data-guild-id') || '';
	const siteId = el.getAttribute('data-site-id') || '';
	const apiBase = el.getAttribute('data-api-base') || DEFAULT_API_BASE;
	// data-cart: "0"/absent = instant per-item checkout · "1" = cart mode with the inline sticky
	// sidebar · "header" = cart mode WITHOUT the inline sidebar (grid goes full-width; the cart
	// panel is still rendered so a header-hosted drawer — sitetile's header-actions-cart island —
	// can relocate & show it). Making the sidebar a first-class switch keeps the coral general:
	// a site picks its cart surface at the coral, not via a platform-only relocation side effect.
	// "bottom" = cart mode with the panel full width under the grid and a bar at the bottom of the
	// screen that leads to it (createBottomBar). Any other value is instant mode, as before.
	const cartRaw = el.getAttribute('data-cart') || '';
	const cartMode = cartRaw === '1' || cartRaw === 'header' || cartRaw === 'bottom';
	const collectShipping = el.getAttribute('data-collect-shipping') === '1';
	const detailBase = el.getAttribute('data-detail-base') || '';
	const labels = readLabels(el);
	// One ref map per mount — see newClientRequestRef above for why its lifetime
	// (this page load) is exactly the lifetime of a buy-intent.
	const checkoutRefs = new Map();
	// 🔴 BOTH missing, not just the guild. This runs BEFORE the SSR fast path below, so while it
	// read `!guildId` it did not merely fail to hydrate a guildless site — it replaced the grid the
	// edge worker had already rendered with this error line. Still fail-closed on a host that names
	// no storefront at all: an empty locator asks the catalog for everyone's shop.
	if (!guildId && !siteId) {
		el.innerHTML = `<p class="${PREFIX}-error">square-shop: missing data-site-id / data-guild-id</p>`;
		return;
	}

	// Fast path: the edge worker already SSR'd the grid into this root (data-ssr marker). Rebuild
	// from the cards' embedded data — no network — so the visible grid never blanks and add-to-cart
	// is live immediately. renderCart wipes+rebuilds synchronously, so replacing the identical SSR
	// grid never paints an empty frame (seamless). If the SSR data can't be parsed, fall through.
	const ssrGrid = el.querySelector(`.${PREFIX}-grid[data-ssr]`);
	let ssrItems = [];
	if (ssrGrid) {
		ssrItems = itemsFromSsr(ssrGrid);
		// …unless the cards came from a worker that predates `data-variants`, in which case the set
		// they describe is incomplete and the basket is the half that pays for it. See
		// ssrCatalogMissesSiblings above: falling through here is what makes a coral-only deploy
		// correct instead of silently short.
		if (ssrItems.length && !(cartMode && ssrCatalogMissesSiblings(ssrItems))) {
			// Read BEFORE the render below wipes the root. A grid drawn by an edge that carries no plans
			// block is left exactly as it is: the plans come from the edge, never from a second read.
			const ssrPlans = plansFromSsr(el) || [];
			if (cartMode) renderCart(el, ssrItems, apiBase, guildId, labels, collectShipping, detailBase, checkoutRefs);
			else renderInstant(el, ssrItems, apiBase, guildId, labels, detailBase, checkoutRefs);
			if (ssrPlans.length) renderPlans(el, ssrPlans, apiBase, guildId, labels, detailBase, checkoutRefs);
			return;
		}
	}

	// No SSR: reserve the grid's shape with a skeleton (no layout shift), then fetch + render.
	el.innerHTML = skeletonHtml(cartMode);
	try {
		const data = await fetchCatalog(apiBase, shopLocatorParam(guildId, siteId));
		const items = (Array.isArray(data && data.items) ? data.items : []).map(withVariantSummary);
		const plans = normalizePlans(data && data.recurring_plans);
		if (!data || data.connected !== true) {
			// Same rule as the empty-catalog arm below, and for a stronger reason: the edge worker
			// rendered THIS seller's products into THIS root a moment ago, so "no shop connected yet"
			// is not merely ugly here, it is disproved by the page it would be written on. Reviewed
			// round 3 as P3-1 — the failure arm was already safe (no till, disk untouched); what it
			// was not was honest to the seller.
			if (ssrItems.length) { renderBrowseOnly(el, ssrItems, labels, detailBase); return; }
			el.innerHTML = `<p class="${PREFIX}-empty">${escHtml(labels.unconnected)}</p>`;
			return;
		}
		if (items.length === 0 && plans.length > 0 && !ssrItems.length) {
			// A shop that sells only plans: no grid, no cart, just the plans.
			el.innerHTML = '';
			renderPlans(el, plans, apiBase, guildId, labels, detailBase, checkoutRefs);
			return;
		}
		if (items.length === 0) {
			// An empty catalog is a legitimate answer for a shop with nothing in it — but not for
			// one the edge rendered products into a moment ago. There, "Nothing in the shop right
			// now" is the ugliest lie this widget can tell a seller, so the grid that IS there wins.
			if (ssrItems.length) { renderBrowseOnly(el, ssrItems, labels, detailBase); return; }
			el.innerHTML = `<p class="${PREFIX}-empty">${escHtml(labels.empty)}</p>`;
			return;
		}
		if (cartMode) renderCart(el, items, apiBase, guildId, labels, collectShipping, detailBase, checkoutRefs);
		else renderInstant(el, items, apiBase, guildId, labels, detailBase, checkoutRefs);
		if (plans.length) renderPlans(el, plans, apiBase, guildId, labels, detailBase, checkoutRefs);
	} catch (failure) {
		// Honest failure — never fabricate products on a network/API error. The SSR cards are not
		// fabricated: the edge rendered them from the seller's own catalog, into this very root,
		// and a catalog we could not reach is no reason to take that away too.
		if (ssrItems.length) { renderBrowseOnly(el, ssrItems, labels, detailBase); return; }
		el.innerHTML = `<p class="${PREFIX}-error">${escHtml(failure && failure.notOpen ? labels.notOpen : labels.error)}</p>`;
	}
}

function mountAll() {
	document.querySelectorAll(SELECTOR).forEach((el) => {
		if (el.getAttribute('data-dynamic-coral-mounted') === '1') return;
		el.setAttribute('data-dynamic-coral-mounted', '1');
		mount(el);
	});
}

// The self-mount tail, unchanged for a browser — a sitetile `<script type="module" src>` embed still
// auto-mounts with no caller. The `document` guard is what lets Node IMPORT this file (there is no
// document there, and the line below used to throw at load), so the ref/price/message logic can be
// unit-tested instead of only being reachable through a real page.
if (typeof document !== 'undefined') {
	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', mountAll);
	} else {
		mountAll();
	}
}

// Additive named exports. `mount`/`mountAll` repay the back-port debt recorded in
// ./PROVENANCE.md (feelreef's SPA wrapper re-mounts on client navigation); the rest are the pure
// helpers the tests drive. Nothing here changes how the embed behaves — the tail above still runs.
export {
	mount,
	mountAll,
	LEGACY_SLOT_CLASS,
	newClientRequestRef,
	cartRefKey,
	checkoutRefFor,
	checkoutCompletionUrl,
	consumeCheckoutReturn,
	checkoutErrorMessage,
	errorResponseToLineStates,
	localeDictionary,
	storageAvailabilityNotice,
	startCheckout,
	startCartCheckout,
	// Exported for the ONE assertion the real paths cannot make: settle()'s optional
	// failure-label override, which neither call site here uses (this file answers a
	// refusal in the -msg node instead). Kept identical to the feelreef fork's copy so
	// the helper stays one unit to reconcile — see its doc comment. The pending state
	// itself is still tested through startCheckout/startCartCheckout, never through this.
	beginPending,
	itemName,
	variantDisplayPrice,
	withVariantSummary,
	readLabels,
	// itemCard is what every render path here builds a card with, so it is the only place the
	// client's price markup exists. Exported so shop-grid-client-parity.test.mjs can hold it
	// against renderShopGrid's output instead of asserting about this file's source text.
	itemCard,
	// renderCart is exported for the same reason itemCard is, one level up: the cart panel is the
	// only place the basket's price markup exists, and a helper that is exported and tested while
	// renderPanel quietly keeps assigning textContent is a green light over an unchanged bug. The
	// parity test drives this function and reads the nodes it actually built.
	renderCart,
	// Recurring plans: the pure pieces, so the tests read what is actually built.
	planIntervalText,
	normalizePlans,
	renderPlans,
	startSubscribe,
	formatMoney,
	formatPrice,
	formatPriceRange,
	taxInclusiveSuffix,
	cartLinePriceHtml,
	subtotalLabel,
	// tile#328: the merge rule for a basket another tab changed, exported so it is tested as the
	// pure function it is (cart-cross-tab.test.mjs).
	mergeCartEntries
};
