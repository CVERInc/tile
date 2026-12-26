// The site's own sitemap entries, read from the globs the routers use — one list for the two routes
// that write it (pages/sitemap.xml.js and its numbered parts). The derivation is in sitemap.mjs.
import { allPosts, listedPosts, siteMeta, postUrl, postHasPage, blogBase, tagSlugMap, localeBlogCorpora } from './blog.mjs';
import { contentUrls, sitemapEntries } from './sitemap.mjs';
import { isSiteFile } from '@sitetile';

const contentGlob = import.meta.glob('../../content/**/*.md', { query: '?raw', import: 'default', eager: true });
const meta = siteMeta(import.meta.glob('../../content/*.md', { query: '?raw', import: 'default', eager: true }));
const allPostsIn = allPosts(import.meta.glob('../../blog/*.md', { query: '?raw', import: 'default', eager: true }));
// 🔴 The sitemap is the list we hand to crawlers, so it is where "unlisted" and "deleted"
// are easiest to confuse. Dropping an unlisted post from here is the FADE (its URL still
// answers 200 for anyone holding a link, and no 404 burns its history); emitting a 404 or a
// noindex instead would be the other decision entirely, and that one is retire_page's.
const posts = listedPosts(allPostsIn, meta);
// Locale-scoped blog corpora — same resolution [...path].astro's own routes and the locale
// category/tag archives use (localeBlogCorpora, lib/blog.mjs), so a translated post's URL, and
// its locale's term archives, can't be listed here differently than the build actually emits them.
const localeBlogFiles = import.meta.glob('../../blog/*/*.md', { query: '?raw', import: 'default', eager: true });
const localeCorpora = localeBlogCorpora(contentGlob, localeBlogFiles, meta, allPostsIn);

export const entries = sitemapEntries(contentUrls(contentGlob, meta, isSiteFile), [
  { prefix: '', posts, meta },
  ...localeCorpora.map((c) => ({ prefix: `/${c.url}`, posts: c.listed, meta: c.meta })),
], { blogBase, postUrl, postHasPage, tagSlugMap });

export const siteOrigin = (site) => (site ? String(site).replace(/\/$/, '') : '');
export const xmlResponse = (xml) => new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
