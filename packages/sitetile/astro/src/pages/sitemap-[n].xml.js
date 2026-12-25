// The numbered parts of a sitemap too long for one file; /sitemap.xml is their index. A site up to
// SITEMAP_LIMIT addresses has none, so this route writes nothing there.
import { sitemapPartPaths, urlsetXml } from '../lib/sitemap.mjs';
import { entries, siteOrigin, xmlResponse } from '../lib/sitemap-source.mjs';

export function getStaticPaths() {
  return sitemapPartPaths(entries);
}

export function GET({ site, props }) {
  return xmlResponse(urlsetXml(props.entries, siteOrigin(site)));
}
