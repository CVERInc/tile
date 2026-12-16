// Tag identity: spellings that differ only in letter case are ONE tag.
//
// Import-free on purpose: blog.mjs (every chip, cloud and archive route) and sitemap.mjs (which must
// not import blog.mjs — see its header) both read tags through this file, so the archive pages and
// the sitemap can never disagree about which tags exist or where they live.
//
// `macOS` on one post and `macos` on another used to be two tags: two archive pages, two sitemap
// entries, two cloud entries, and two URLs that collide on any case-insensitive file system. The
// platform now merges them the way WordPress (slugs always lowercase) and Hugo (terms lowercased by
// default) do:
//   · identity — tagKey(): the name in Unicode NFC, then String#toLowerCase(). Locale-independent
//     simple lowercasing, NOT full case folding: `ΟΔΟΣ`/`οδος` merge, but `STRASSE`/`straße` stay
//     two tags (toLowerCase never turns `ss` into `ß`) and so do `İstanbul`/`istanbul` (`İ`
//     lowercases to `i` + U+0307, not to a bare `i`). Kept simple on purpose.
//   · display — the spelling the most posts use; on a tie, the spelling of the earliest post in the
//     blog's own order (allPosts' newest-first date sort, so "earliest" = the oldest post by date;
//     equal dates keep that sort's order). Within one post, the first spelling it lists. Counted
//     over the whole corpus one allPosts() call read, so each locale corpus (localeBlogCorpora reads
//     each locale with its own allPosts call) settles its own tags by the same rule.
//   · every post's `tags` is rewritten to that display name (and de-duplicated), so every chip,
//     cloud, related-post match and archive shows ONE spelling and compares by plain equality.
//     A post whose list changed keeps what it wrote in `tagsAsWritten`: the old archive URLs were
//     built from those spellings, and the archive routes forward them (blog.mjs tagForwards).
//   · URL — tagSlug(): always lowercase.

export function tagKey(name) {
  return String(name == null ? '' : name).normalize('NFC').toLowerCase();
}

/** Rewrite each post's `tags` to its tag's display name, in place. `posts` must be in allPosts'
 *  order (newest first). Returns `posts`. */
export function mergeTagCase(posts) {
  const list = posts || [];
  const groups = new Map(); // key → Map(spelling → { posts, rank }); rank = first seen, oldest first
  let rank = 0;
  for (let i = list.length - 1; i >= 0; i--) {
    const seen = new Set();
    for (const t of list[i].tags || []) {
      if (!t || seen.has(t)) continue;
      seen.add(t);
      const k = tagKey(t);
      if (!groups.has(k)) groups.set(k, new Map());
      const g = groups.get(k);
      if (!g.has(t)) g.set(t, { posts: 0, rank: rank++ });
      g.get(t).posts++;
    }
  }
  const display = new Map();
  for (const [k, g] of groups) {
    let best = null;
    for (const [t, s] of g) {
      if (!best || s.posts > best.s.posts || (s.posts === best.s.posts && s.rank < best.s.rank)) best = { t, s };
    }
    display.set(k, best.t);
  }
  for (const p of list) {
    if (!p.tags || !p.tags.length) continue;
    const out = [];
    for (const t of p.tags) {
      const d = t ? display.get(tagKey(t)) : t;
      if (!out.includes(d)) out.push(d);
    }
    if (out.length !== p.tags.length || out.some((t, j) => t !== p.tags[j])) {
      p.tagsAsWritten = p.tags;
      p.tags = out;
    }
  }
  return list;
}

/** The `/tag/<slug>/` slug of a tag: its `blog-tag-slugs` entry — matched exactly first, then by
 *  tag identity, own keys only (names are user data, `__proto__` included) — else the name itself;
 *  either way lowercased, like a WordPress slug. */
export function tagSlug(tag, slugMap) {
  const map = slugMap || {};
  let s = Object.hasOwn(map, tag) && map[tag];
  if (!s) {
    const k = tagKey(tag);
    for (const name of Object.keys(map)) if (map[name] && tagKey(name) === k) { s = map[name]; break; }
  }
  return tagKey(s || tag);
}

/** The slug a spelling's archive had BEFORE tags merged by case (exact map entry, else the name as
 *  written) — the URL that is out in the world and must keep answering. */
export function legacyTagSlug(tag, slugMap) {
  const map = slugMap || {};
  return (Object.hasOwn(map, tag) && map[tag]) || tag;
}
