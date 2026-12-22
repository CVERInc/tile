// Which glyph a link in the site's icon rows (`footer-social`, `sidebar-social`) draws.
//
// The rules the Cards icon row uses, in the same order: the glyph the owner named (`icon=<name>`), an
// envelope for a mail link, a house for the site's own address or a path on it. After those the site
// keeps its own table: a known brand host draws its mark (lib/brands.mjs), and anything else the
// generic link glyph. How a name is looked up, when an override applies and what a url's host is are read from
// cardtile's link-marks.mjs, so there is one copy of each; only the drawings are the site's.
//
// Every glyph is inline SVG. Nothing here is fetched, at build time or by the page.
import { hostOf, iconShips, overrideMark } from '../../../../cardtile/link-marks.mjs';
import { BRAND_ICON } from './brands.mjs';

// One line style for the drawn glyphs, so a row reads as one set. The envelope and the house are the
// shapes of the Cards icon row at this stroke (cardtile draws them at 1.8).
const line = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">${d}</svg>`;

/** The generic link glyph: what a link with no better mark draws. */
export const GENERIC_ICON = line('<path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1.5 1.5"/><path d="M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1.5-1.5"/>');

/** The names `icon=` takes on a site. */
export const SITE_ICONS = Object.freeze({
  facebook: BRAND_ICON['facebook.com'],
  instagram: BRAND_ICON['instagram.com'],
  patreon: BRAND_ICON['patreon.com'],
  threads: BRAND_ICON['threads.net'],
  x: BRAND_ICON['x.com'],
  youtube: BRAND_ICON['youtube.com'],
  house: line('<path d="M3 10.6 12 3.4l9 7.2"/><path d="M5.6 9.6V19a1.6 1.6 0 0 0 1.6 1.6h9.6a1.6 1.6 0 0 0 1.6-1.6V9.6"/>'),
  link: GENERIC_ICON,
  mail: line('<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m2 7 10 6 10-6"/>'),
});
const hasIcon = iconShips(SITE_ICONS);
const hasBrand = iconShips(BRAND_ICON);

const bare = (host) => String(host || '').toLowerCase().replace(/^www\./, '');
// What astro.config.mjs builds under when it is given no address: a stand-in, never the site's own.
const PLACEHOLDER_HOST = 'example.com';
// The base a path is resolved on when the site's address is not known: a path is still the site's own.
const NO_HOST = 'site.invalid';
// The only spellings that can be the site's own address: a whole one (`https://…`, `//…`) or a path
// that says it is one (`/…`, `./…`, `../…`). Not `#`, `?x`, `about.html`, or an address typed without
// its scheme (`shop.example`, `me@mail.example`), which a browser would also resolve on this site.
const OWN_LEAD = /^(?:https?:\/\/|\.{0,2}\/)/i;

// Is `href` the site's own address, or a path on it? Resolved the way a browser does, so
// `//cdn.example/x` is another host and `/about` is ours.
function isOwnAddress(href, selfHosts) {
  if (!OWN_LEAD.test(href)) return false;
  const own = selfHosts.map(bare).filter((h) => h && h !== PLACEHOLDER_HOST);
  if (!own.length) own.push(NO_HOST);
  let url;
  try { url = new URL(href, `https://${own[0]}/`).href; } catch { return false; }
  return /^https?:/.test(url) && own.includes(bare(hostOf(url)));
}

/**
 * @param {string} href           the address the page links to: what safeHref returned, not
 *   the written one, whose character references can hide another host (`/&#47other.example`)
 * @param {object} [o]
 * @param {string[]} [o.selfHosts] the site's own host(s); each matches with and without `www.`,
 *   and the `example.com` a build with no address runs under counts as none
 * @param {string} [o.icon]       the name after `icon=`; one that is not in SITE_ICONS changes nothing
 * @returns {string} inline SVG
 */
export function siteSocialMark(href, { selfHosts = [], icon } = {}) {
  const url = String(href ?? '').trim();
  const named = overrideMark({ icon }, hasIcon);
  if (named) return SITE_ICONS[named.icon];
  if (!url) return GENERIC_ICON;
  if (/^mailto:/i.test(url)) return SITE_ICONS.mail;
  if (isOwnAddress(url, selfHosts)) return SITE_ICONS.house;
  const host = (url.match(/^https?:\/\/(?:www\.)?([^\/]+)/i) || [])[1] || '';
  return hasBrand(host) ? BRAND_ICON[host] : GENERIC_ICON;
}
