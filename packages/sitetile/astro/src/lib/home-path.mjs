// The home of the language a page is in, for the links around the page's own text: the logos, the
// footer wordmark and the breadcrumbs. lingo/locale.mjs → localeHomePath decides; this file tells it
// whether that language has a home, `/` being the answer when it has none.
import { allPosts, blogInstalled, indexUrl, localeBlogCorpora, postHasPage, postUrl, siteMeta } from './blog.mjs';
import { contentPageRel } from './locale-editions.mjs';
import { publicHas, readPublic } from './public-file.mjs';
import { bareSlashes, localeHomePath } from '../packages/lingo/locale.mjs';

const content = import.meta.glob('../../content/**/*.md', { query: '?raw', import: 'default', eager: true });
const rootContent = import.meta.glob('../../content/*.md', { query: '?raw', import: 'default', eager: true });
const mainPosts = import.meta.glob('../../blog/*.md', { query: '?raw', import: 'default', eager: true });
const localePosts = import.meta.glob('../../blog/*/*.md', { query: '?raw', import: 'default', eager: true });

// The blog can build `/<language>/` with no content file: as a list of posts or as a post, of any language.
const inBlog = (folder) => {
  const meta = siteMeta(rootContent), posts = allPosts(mainPosts);
  if (!blogInstalled(meta, posts)) return false;
  return [{ meta, posts }, ...localeBlogCorpora(content, localePosts, meta, posts)].some((c) => [indexUrl(c.meta),
    ...c.posts.filter((p) => postHasPage(p, c.meta)).map((p) => postUrl(p, c.meta))].some((url) => bareSlashes(url) === folder));
};
// public/ can answer for it too: with a page of the site's own, or with a redirect.
const inPublic = (folder) => publicHas(`${folder}/index.html`) || publicHas(`${folder}.html`)
  || String(readPublic('_redirects') ?? '').split('\n').some((line) => bareSlashes(line.trim().split(/\s/)[0]) === folder);

// Each language is asked about once, and the blog, the slow one to read, is asked last.
const homes = new Map();
export function homePath(locales, pathname = '/') {
  const folder = bareSlashes(localeHomePath({ locales, pathname }));
  if (!folder) return '/';
  if (!homes.has(folder)) homes.set(folder, Object.entries(content).some(([path, raw]) => contentPageRel(path, raw) === folder) || inPublic(folder) || inBlog(folder));
  return localeHomePath({ locales, pathname, contentRels: homes.get(folder) ? [folder] : [] });
}
