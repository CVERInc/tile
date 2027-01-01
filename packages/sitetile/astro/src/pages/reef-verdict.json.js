// The exact site-owned paths whose static bytes need the RSP membership verdict.
//
// This route deliberately reuses the renderer's already-authoritative post parser and URL
// builder. It is not a permalink implementation: the same postUrl() call that getStaticPaths
// uses for the page is the value written here. The build runner moves this file under _reef/ and
// hands it to the site worker emitter; an empty result is removed so a site with no private post
// keeps its existing output unchanged.
import { allPosts, gatedPostPaths, localeBlogCorpora, siteMeta } from '../lib/blog.mjs';

export function getGatedPaths() {
  const meta = siteMeta(
    import.meta.glob('../../content/*.md', { query: '?raw', import: 'default', eager: true }),
  );
  const posts = allPosts(
    import.meta.glob('../../blog/*.md', { query: '?raw', import: 'default', eager: true }),
  );
  const paths = gatedPostPaths(posts, meta);

  // The translated posts as their own pages are routed (localeBlogCorpora), audience included.
  const contentFiles = import.meta.glob('../../content/**/*.md', { query: '?raw', import: 'default', eager: true });
  const localeBlogFiles = import.meta.glob('../../blog/*/*.md', { query: '?raw', import: 'default', eager: true });
  for (const corpus of localeBlogCorpora(contentFiles, localeBlogFiles, meta, posts)) {
    paths.push(...gatedPostPaths(corpus.posts, corpus.meta));
  }

  return [...new Set(paths)];
}

export function GET() {
  return new Response(JSON.stringify({ schemaVersion: 1, paths: getGatedPaths() }), {
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}
