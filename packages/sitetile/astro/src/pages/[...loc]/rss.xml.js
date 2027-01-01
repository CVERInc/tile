// The feed of each NON-DEFAULT locale that has posts of its own, at /<url-locale>/rss.xml. The
// default locale's feed is pages/rss.xml.js, and a translation never enters it.
//
// The posts are localeBlogCorpora's, the ones this locale's blog pages are built from: its
// `listed` has no unlisted post, and a translation of a private post is private. The same builder
// writes both documents, so each locale gets its own newest 50 under the same rules.
import { allPosts, localeBlogCorpora, siteMeta } from '../../lib/blog.mjs';
import { localeFeedPath } from '../../lib/feed.mjs';
import { buildFeedBody } from '../../lib/public-artifacts.mjs';

export function getStaticPaths() {
  const localeFiles = import.meta.glob('../../../blog/*/*.md', { query: '?raw', import: 'default', eager: true });
  return localeBlogCorpora(
    import.meta.glob('../../../content/**/*.md', { query: '?raw', import: 'default', eager: true }),
    localeFiles,
    siteMeta(import.meta.glob('../../../content/*.md', { query: '?raw', import: 'default', eager: true })),
    allPosts(import.meta.glob('../../../blog/*.md', { query: '?raw', import: 'default', eager: true })),
  ).map(({ url, meta, listed }) => ({
    params: { loc: url },
    props: { posts: listed, meta, path: localeFeedPath(`/${url}`, localeFiles) },
  }));
}

export function GET({ site, props }) {
  const origin = site ? String(site).replace(/\/$/, '') : '';
  return new Response(buildFeedBody(props.posts, props.meta, origin, props.path), {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
}
