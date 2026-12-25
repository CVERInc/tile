// Outbound destinations of a card — REGISTERED by the renderer, never parsed back out of its output.
//
// 🔴 WHY THIS FILE HAS NO PARSER (reef#2054, tile#127). Reading destinations back out of the finished
// HTML is a second parser, and it drifts from the browser however carefully it is patched: round 1
// missed `url()`, round 2 missed CSS escapes and raw <style> text, and plain text that merely looks
// like `url(…)` counted as a destination. So `renderCardHTML` itself reports each author-given URL
// (ctx.onDestination) at the point it writes it into an href / src / url(), before escaping — what
// the author wrote is what the browser ends up with. This file only collects them.
import { renderCardHTML, cardPieceRenderer } from './card-worker.mjs';

// 🔴 tile#127 round 4: the registry holds what the AUTHOR wrote (or what the renderer wrote), which is
// not always what the browser requests — `https://e.example/a b` is fetched as `…/a%20b`, `a\b` as
// `a/b`, and CSS turns U+0000 into U+FFFD before it parses a url(). Web Risk must be asked about the
// URL the browser sends, so every registered value is run through the WHATWG URL parser (its serialisation)
// before it leaves here; a value the parser rejects is kept as written. De-duplication is after this.
const effective = (raw) => {
  const s = String(raw).replace(/\u0000/g, '\ufffd');
  try { return String(new URL(s)); } catch { return s; }
};

const PLACEHOLDER_BASE = 'https://card.invalid/card/';

/**
 * card markdown (+ the card's real address as `base`, `<origin>/<handle>/`) → one render's report:
 * `destinations`, the unique outbound http(s) destinations the served page contains, in render order;
 * `refused`, the unique author values the renderer would NOT write because their scheme is not allowed
 * (card-render's cardHref / cardImg — Card link destinations accept only safe URL schemes). A save
 * refuses a card with any `refused` entry rather than storing a link that silently renders as text.
 */
export function cardLinkReport(cardMd, { base = PLACEHOLDER_BASE } = {}) {
  const { ctx, report } = registry(base);
  renderCardHTML(cardMd, ctx);
  return report();
}
const registry = (base) => {
  const out = new Set();
  const refused = new Set();
  return {
    ctx: {
      destinationBase: base,
      onDestination: (u) => out.add(effective(u)),
      onRefusedDestination: (u) => refused.add(u),
    },
    report: () => ({ destinations: [...out], refused: [...refused] }),
  };
};
/**
 * cardLinkReport for a card rendered a piece at a time (save-tier.mjs), so the whole page is never one string:
 * `head` is the file's text without its tiles, and `add(model)` renders one piece of them.
 */
export function cardLinkCollector(head, { base = PLACEHOLDER_BASE } = {}) {
  const { ctx, report } = registry(base);
  return { add: cardPieceRenderer(head, ctx), report };
}

/** card markdown (+ the card's real address as `base`, `<origin>/<handle>/`) → the unique outbound http(s) destinations the served page contains, in render order. */
export function cardDestinations(cardMd, opts) {
  return cardLinkReport(cardMd, opts).destinations;
}
