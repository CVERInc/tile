// REEF with Site — the sitemap. Emitted on every build, like rss.xml and the webmanifest.
//
// 🩸 2026-08-06. Until today the platform generated no sitemap at all, and `robotsFor()` in
// reef-mcp said so in as many words: it deliberately omitted the `Sitemap:` line because pointing
// at a file that does not exist is the fake-200 trap with our own name on it. That reasoning was
// right; the missing half was this file. Most tenants arrive from WordPress or Blogger, both of
// which publish a sitemap automatically, so "migrate to feelreef" quietly meant "lose a sitemap you
// had" — a regression nobody would ever see, because a missing sitemap has no symptom.
//
// What goes in: every URL the build actually emits and a crawler should index —
//   • content pages, in every locale they were authored in (content/**.md, minus site DATA)
//   • the blog index and its posts, at whatever paths this site's blog config produces
//   • tag archives, but ONLY when the site opted into them (`blog-tag-routes`)
// What stays out, on purpose:
//   • /search — an interaction surface, not content (and inert unless `blog-search`)
//   • /language — a chooser; the pages it points at are already listed
//   • /preview — a working surface
//   • paginated /page/<n> — the same posts again, one rank-diluting step away from the index
//
// The list is DERIVED from the same globs the routers use, so it cannot claim a page that was
// never built. That is the whole point of it: the previous defect on this site was an index
// (hreflang) that asserted pages into existence, and a sitemap is the same promise at larger scale.
//
// Above SITEMAP_LIMIT addresses this file is an index and the addresses are in /sitemap-<n>.xml.
import { sitemapXml } from '../lib/sitemap.mjs';
import { entries, siteOrigin, xmlResponse } from '../lib/sitemap-source.mjs';

export function GET({ site }) {
  return xmlResponse(sitemapXml(entries, siteOrigin(site)));
}
