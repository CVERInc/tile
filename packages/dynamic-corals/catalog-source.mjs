import { readFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';

// Follow only runtime local imports, never tests, generated bundles or sibling tools.
export function sourceFor(entry, { within = null, seen = new Set() } = {}) {
  if (within && !entry.startsWith(resolve(within) + sep)) return '';
  if (seen.has(entry)) return '';
  seen.add(entry);
  const source = readFileSync(entry, 'utf8');
  return source + [...source.matchAll(/\bimport\s[\s\S]*?from\s*['"](\.[^'"]+)['"]/g)]
    .map(([, path]) => sourceFor(resolve(dirname(entry), path), { within, seen })).join('\n');
}

export function attributeReads(source) {
  const names = new Set();
  for (const [, name] of source.matchAll(/\bgetAttribute\(\s*['"](data-[\w-]+)['"]/g)) names.add(name);
  // Both helpers in this catalogue take literal names; inbox prefixes data-, sponsor doesn't.
  for (const [, name] of source.matchAll(/\battr\(\s*['"]([\w-]+)['"]/g)) names.add(name.startsWith('data-') ? name : `data-${name}`);
  for (const match of source.matchAll(/\.dataset(?:\.([\w]+)\b|\[['"]([\w-]+)['"]\])(?!\s*=(?!=))/g)) {
    names.add('data-' + (match[1] || match[2]).replace(/[A-Z]/g, c => '-' + c.toLowerCase()));
  }
  for (const [, name] of source.matchAll(/(?:closest|querySelector(?:All)?)\(\s*['"]\[(data-[\w-]+)/g)) names.add(name);
  // Constants used as getAttribute arguments are still statically resolvable.
  for (const [, symbol, name] of source.matchAll(/\bconst\s+(\w+)\s*=\s*['"](data-[\w-]+)['"]/g)) {
    if (source.includes(`getAttribute(${symbol})`)) names.add(name);
  }
  return names;
}

// These are read from generated content or the document, not embed configuration.
export const INTERNAL = {
  events: {
    'data-dynamic-coral-css': 'Document-level CSS layering policy, not a mount option.',
    'data-loc': 'Location on generated event links.',
    'data-start': 'Timestamp on generated event entries.',
    'data-end': 'Timestamp on generated event entries.',
    'data-dc-add-file': 'The event as a file, on generated add-to-calendar links (read by the shared menu).',
  },
  'square-shop': {
    'data-dynamic-coral-mounted': 'Runtime mount guard written by the coral.',
    'data-dynamic-coral-css': 'Document-level CSS layering policy, not a mount option.',
    'data-variation-id': 'Variation on server-rendered shop cards.',
    'data-price': 'Price on server-rendered shop cards.',
    'data-variant-count': 'Variant count on server-rendered shop cards.',
    'data-price-min': 'Minimum price on server-rendered shop cards.',
    'data-price-max': 'Maximum price on server-rendered shop cards.',
    'data-variants': 'Variants on server-rendered shop cards.',
    'data-currency': 'Currency on server-rendered shop cards.',
    'data-slug': 'Slug on server-rendered shop cards.',
    'data-no-sale': 'Server-rendered shop card marker: the worker refuses to sell this item (tile#444).',
    'data-plans-ssr': 'Recurring plans on the server-rendered plans block.',
  },
  'inbox-bubble': {
    'data-dynamic-coral-mounted': 'Runtime mount guard written by the coral.',
    'data-dynamic-coral-css': 'Document-level CSS layering policy, not a mount option.',
    'data-cancel': 'Cancel control inside the generated inbox dialog.',
    'data-more-label': 'Read by the pasted corner-dock base from the installed-app bar dock (written by a site renderer), not a mount option.',
    'data-reserve': 'Read by the pasted corner-dock base from the installed-app bar dock (entries the renderer reserves), not a mount option.',
  },
  qr: {},
  drawer: {},
  sponsor: {
    'data-dynamic-coral-css': 'Document-level CSS layering policy, not a mount option.',
    'data-amount': 'Amount on generated sponsor preset buttons.',
  },
  'repo-facts': {},
  countdown: {
    'data-dynamic-coral-mounted': 'Runtime mount guard written by the coral.',
    'data-dynamic-coral-css': 'Document-level CSS layering policy, not a mount option.',
    'data-dc-add-file': 'The event as a file, written by the coral on the host\'s add-to-calendar link (read by the shared menu).',
  },
  dock: {
    'data-dynamic-coral-mounted': 'Runtime mount guard written by the coral.',
    'data-dynamic-coral-css': 'Document-level CSS layering policy, not a mount option.',
    'data-more-label': 'Read from the installed-app bar dock (written by a site renderer), not a mount option.',
    'data-reserve': 'Read from the installed-app bar dock (entries the renderer reserves), not a mount option.',
  },
  'grid-masonry': {},
  'grid-filter': {},
  'hero-parallax': {},
  'carousel-hero': {},
  carousel: {
    'data-car-init': 'Runtime mount guard written by the coral.',
  },
  'text-edit': {
    'data-src': 'Read from the page elements the renderer stamps in an editing preview (the source line span, sitetile srcAttr), not a mount option.',
  },
};

// Explicitly account for the names passed through inbox-bubble's computed data-${name} helper.
export const DYNAMIC_NAMES = {
  'inbox-bubble': {
    'data-open-label': 'copyFor passes open-label through the prefixing attr helper.',
    'data-title': 'copyFor passes title through the prefixing attr helper.',
    'data-placeholder': 'copyFor passes placeholder through the prefixing attr helper.',
    'data-send-label': 'copyFor passes send-label through the prefixing attr helper.',
  },
};
