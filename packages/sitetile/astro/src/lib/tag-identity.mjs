// Tags that differ only in letter case (`macOS` on one post, `macos` on another) become ONE tag,
// but only where that is provably safe; every other group builds exactly as it did before.
//
// No build aliases, so it can be tested and reasoned about on its own. blog.mjs (listedPosts) runs it
// once per corpus — the default blog and each locale — and keeps the result for tagSlugMap and the
// tag and label routes.
//
// A group (two or more spellings with the same lowercase form) merges ONLY when, in this corpus:
//   (a) every spelling is plain ASCII — letters, digits, space, `-`, `_` — so lowercasing needs no
//       escaping and no Unicode normalisation;
//   (b) no `blog-tag-slugs` name or slug equals the group's lowercase form, in any case;
//   (c) every path the merge writes or forwards — `/tag/<lowercase>/`, each spelling's old
//       `/tag/<spelling>/`, the merged label page, and all their pager pages — was free before or
//       belonged only to this group's own spellings: not to another tag, a post (of any corpus), a
//       page or a label; no spelling is a category with an archive (its chips link that); and
//       the tag or label archives are on (otherwise the old links are `?tag=` filters, which a
//       static build cannot forward).
// A group that fails keeps its old pages and links and gets one build warning naming the failed
// condition.
//
// A merged group:
//   · shows ONE spelling: the one most posts use; on a tie, the oldest post's spelling (equal dates
//     in the blog's own order); within one post, the first it lists. Each post's `tags` is
//     rewritten to it; `tagsAsWritten` keeps what the post wrote, for its post URL (%category%), the
//     year/month sidebar and each old Blogger label page;
//   · lives at `/tag/<lowercase>/`; each other spelling's old `/tag/<spelling>/` and its old pager
//     pages (as many as that spelling had alone) forward there;
//   · keeps every old `/search/label/<spelling>/` as a real page listing what it listed before,
//     with its canonical on the merged label, so query filters (`?ym=…&tag=…`) still work.

import { postDate } from '../../../../emit/post-date.mjs';

const PLAIN = /^[A-Za-z0-9 _-]+$/;
const nfc = (s) => String(s).normalize('NFC');
// The grouping key: also catches Unicode case pairs, so condition (a) can name them.
const groupKey = (s) => nfc(s).toLowerCase().normalize('NFC');
const pagesFor = (count, pageSize) => (pageSize > 0 ? Math.max(1, Math.ceil(count / pageSize)) : 1);
// `/root/seg/` and its pager pages 2..pages.
function archivePaths(root, seg, pages) {
  const out = [`${root}/${seg}/`];
  for (let n = 2; n <= pages; n++) out.push(`${root}/${seg}/page/${n}/`);
  return out;
}

/** Settle one corpus. Rewrites the `tags` of merged posts in place and returns
 *  { slugs: { display → lowercase slug }, forwards: [{ from, to, pages }],
 *    labels: [{ from, to }], warnings: [string] }.
 *  posts    — the whole corpus, newest first (allPosts' order), unlisted posts included
 *  listed   — the posts the archives list (listedPosts' filter of `posts`)
 *  slugMap  — the site's own `blog-tag-slugs` entries
 *  tagRoot  — where the tag archives are written (`/tag`, `/fr-fr/tag`), '' when they are off
 *  labelRoot — `/search/label` when the Blogger label pages are on, else ''
 *  pageSize — the archives' page size, 0 for no pager
 *  taken    — Map(path → what owns it) of every other page the build writes at a path a tag
 *             archive could reach (every corpus's posts, content pages)
 *  categories — the corpus's categories that have an archive (empty when the routes are off) */
export function settleTagCase({ posts, listed, slugMap = {}, tagRoot = '', labelRoot = '', pageSize = 0, taken = new Map(), categories = [] }) {
  const out = { slugs: Object.create(null), forwards: [], labels: [], warnings: [] };
  // Spellings per group, oldest post first (equal dates keep the blog's own order).
  const times = posts.map((p) => postDate(p.date)?.getTime());
  const order = [];
  for (let end = posts.length; end > 0;) {
    let start = end - 1;
    while (start > 0 && times[start - 1] === times[end - 1]) start--;
    for (let i = start; i < end; i++) order.push(posts[i]);
    end = start;
  }
  const groups = new Map(); // key → Map(spelling → { posts, rank })
  let rank = 0;
  for (const p of order) {
    for (const t of new Set(p.tags || [])) {
      if (!t) continue;
      const k = groupKey(t);
      if (!groups.has(k)) groups.set(k, new Map());
      const g = groups.get(k);
      if (!g.has(t)) g.set(t, { posts: 0, rank: rank++ });
      g.get(t).posts++;
    }
  }
  // Who owned each tag and label path before (listed posts only: unlisted posts have no archive).
  const count = new Map();
  for (const p of listed) for (const t of new Set(p.tags || [])) if (t) count.set(t, (count.get(t) || 0) + 1);
  const owners = new Map(); // path → Set(spelling)
  const own = (path, t) => { if (!owners.has(path)) owners.set(path, new Set()); owners.get(path).add(t); };
  for (const [t, n] of count) {
    const slug = (Object.hasOwn(slugMap, t) && slugMap[t]) || t;
    if (tagRoot) for (const path of archivePaths(tagRoot, nfc(slug), pagesFor(n, pageSize))) own(path, t);
    if (labelRoot) for (const path of archivePaths(labelRoot, nfc(t), pagesFor(n, pageSize))) own(path, t);
  }
  const mapped = Object.entries(slugMap);
  const routedCats = new Set(categories);

  const merged = new Map(); // spelling → display
  for (const [k, g] of groups) {
    if (g.size < 2) continue;
    const spellings = [...g.keys()];
    let best = null;
    for (const [t, s] of g) if (!best || s.posts > best.s.posts || (s.posts === best.s.posts && s.rank < best.s.rank)) best = { t, s };
    const display = best.t;
    const total = listed.filter((p) => (p.tags || []).some((t) => g.has(t))).length;
    // Every path the merge would write or forward (condition c).
    const paths = [];
    if (tagRoot) {
      paths.push(...archivePaths(tagRoot, k, pagesFor(total, pageSize)));
      for (const s of spellings) if (count.get(s)) paths.push(...archivePaths(tagRoot, s, pagesFor(count.get(s), pageSize)));
    }
    if (labelRoot) paths.push(...archivePaths(labelRoot, display, pagesFor(total, pageSize)));
    const odd = spellings.find((s) => !PLAIN.test(s));
    const entry = mapped.find(([n, s]) => groupKey(n) === k || groupKey(s) === k);
    const clash = paths.find((path) => taken.has(path) || [...(owners.get(path) || [])].some((t) => !g.has(t)));
    const why =
      odd !== undefined ? `(a) "${odd}" is not plain ASCII letters, digits, spaces, "-" or "_"`
      : entry ? `(b) blog-tag-slugs has "${entry[0]}=${entry[1]}"`
      : spellings.some((s) => routedCats.has(s)) ? `(c) a category has the same name, and tag chips link the category archive`
      : !tagRoot && !labelRoot ? `(c) the tag and label archives are off, so its links are ?tag= filters, which cannot be forwarded`
      : clash ? `(c) ${clash} is also ${taken.get(clash) || `the tag "${[...owners.get(clash)].find((t) => !g.has(t))}"`}`
      : '';
    if (why) {
      out.warnings.push(`the tags ${spellings.map((s) => `"${s}"`).join(', ')} stay separate, as before this change: ${why}`);
      continue;
    }
    for (const s of spellings) merged.set(s, display);
    out.slugs[display] = k;
    for (const s of spellings) {
      if (!count.get(s)) continue;
      if (tagRoot && s !== k) out.forwards.push({ from: s, to: k, pages: pagesFor(count.get(s), pageSize) });
      if (labelRoot && s !== display) out.labels.push({ from: s, to: display });
    }
  }
  if (!merged.size) return out;
  for (const p of posts) {
    const tags = [];
    for (const t of p.tags || []) { const d = merged.get(t) ?? t; if (!tags.includes(d)) tags.push(d); }
    if (tags.length === (p.tags || []).length && tags.every((t, i) => t === p.tags[i])) continue;
    p.tagsAsWritten = p.tags;
    p.tags = tags;
  }
  return out;
}
