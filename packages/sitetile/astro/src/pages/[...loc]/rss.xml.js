// The feed of each NON-DEFAULT locale that has posts of its own, at /<url-locale>/rss.xml. The
// default locale's feed is pages/rss.xml.js, and a translation never enters it.
//
// The posts are localeBlogCorpora's, the ones this locale's blog pages are built from: its
// `listed` has no unlisted post, and a translation of a private post is private. The same builder
// writes both documents, so each locale gets its own newest 50 under the same rules. A site whose
// blog routes are not built (blogInstalled) gets none: its items would name pages that do not exist.
import { allPosts, blogInstalled, localeBlogCorpora, siteMeta } from '../../lib/blog.mjs';
import { localeFeedPath } from '../../lib/feed.mjs';
import { buildFeedBody } from '../../lib/public-artifacts.mjs';

export function getStaticPaths() {
  const localeFiles = import.meta.glob('../../../blog/*/*.md', { query: '?raw', import: 'default', eager: true });
  const site = siteMeta(import.meta.glob('../../../content/*.md', { query: '?raw', import: 'default', eager: true }));
  const posts = allPosts(import.meta.glob('../../../blog/*.md', { query: '?raw', import: 'default', eager: true }));
  if (!blogInstalled(site, posts)) return [];
  return localeBlogCorpora(
    import.meta.glob('../../../content/**/*.md', { query: '?raw', import: 'default', eager: true }),
    localeFiles,
    site,
    posts,
  ).map(({ url, meta, listed }) => ({
    params: { loc: url },
    props: { posts: listed, meta, path: localeFeedPath(`/${url}`, Object.keys(localeFiles)) },
  }));
}

export function GET({ site, props }) {
  const origin = site ? String(site).replace(/\/$/, '') : '';
  return new Response(buildFeedBody(props.posts, props.meta, origin, props.path), {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
}
