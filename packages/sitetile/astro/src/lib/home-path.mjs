// The home of the language a page is in, for the links around the page's own text: the logos, the
// footer wordmark and the breadcrumbs. lingo/locale.mjs → localeHomePath decides; this file tells it
// whether that language has a home, `/` being the answer when it has none.
import { allPosts, blogInstalled, blogSwitchLocales, localeBlogCorpora, siteMeta } from './blog.mjs';
import { contentPageRel } from './locale-editions.mjs';
import { publicHas, readPublic } from './public-file.mjs';
import { bareSlashes, defaultLocaleOf, localeHomePath, toUrlLocale } from '../packages/lingo/locale.mjs';

const content = import.meta.glob('../../content/**/*.md', { query: '?raw', import: 'default', eager: true });
const rootContent = import.meta.glob('../../content/*.md', { query: '?raw', import: 'default', eager: true });
const mainPosts = import.meta.glob('../../blog/*.md', { query: '?raw', import: 'default', eager: true });
const localePosts = import.meta.glob('../../blog/*/*.md', { query: '?raw', import: 'default', eager: true });

// The blog can build `/<language>/` with no content file: as the language's own page for `/` (its post
// list when the blog is at the root, or a post), or as a page of the main blog at that address.
const inBlog = (folder, locales) => {
  const meta = siteMeta(rootContent), posts = allPosts(mainPosts);
  if (!blogInstalled(meta, posts)) return false;
  const builtAt = blogSwitchLocales(meta, posts, localeBlogCorpora(content, localePosts, meta, posts));
  return builtAt('/').some((l) => toUrlLocale(l) === folder) || builtAt(`/${folder}`).includes(defaultLocaleOf(locales));
};
// public/ can answer for it too: with a page of the site's own, or with a redirect.
const inPublic = (folder) => publicHas(`${folder}/index.html`) || publicHas(`${folder}.html`)
  || String(readPublic('_redirects') ?? '').split('\n').some((line) => bareSlashes(line.trim().split(/\s/)[0]) === folder);

// Each language is asked about once, and the blog, the slow one to read, is asked last.
const homes = new Map();
export function homePath(locales, pathname = '/') {
  const folder = bareSlashes(localeHomePath({ locales, pathname }));
  if (!folder) return '/';
  if (!homes.has(folder)) homes.set(folder, Object.entries(content).some(([path, raw]) => contentPageRel(path, raw) === folder) || inPublic(folder) || inBlog(folder, locales));
  return localeHomePath({ locales, pathname, contentRels: homes.get(folder) ? [folder] : [] });
}
