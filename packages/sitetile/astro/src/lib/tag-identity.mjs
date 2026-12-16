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
//     among posts with the same date, the one that comes first in the blog's own order). Within one post, the first spelling it lists. Counted
//     over the whole corpus one allPosts() call read, so each locale corpus (localeBlogCorpora reads
//     each locale with its own allPosts call) settles its own tags by the same rule.
//   · every post's `tags` is rewritten to that display name (and de-duplicated), so every chip,
//     cloud, related-post match and archive shows ONE spelling and compares by plain equality.
//     A post whose list changed keeps what it wrote in `tagsAsWritten`: the old archive URLs were
//     built from those spellings, and the archive routes forward them (blog.mjs tagForwards).
//   · URL — tagSlug(): lowercase whenever that is safe (see tagSlug for the one exception, which
//     only `blog-tag-slugs` can create), compared as Astro writes it (NFC). The old URLs are kept
//     as forwards (tagForwards), never moved and never handed to another tag.

export function tagKey(name) {
  return String(name == null ? '' : name).normalize('NFC').toLowerCase();
}

/** Rewrite each post's `tags` to its tag's display name, in place. `posts` must be in allPosts'
 *  order (newest first). Returns `posts`. */
export function mergeTagCase(posts) {
  const list = posts || [];
  const groups = new Map(); // key → Map(spelling → { posts, rank }); rank = first seen, oldest first
  let rank = 0;
  // Oldest first, but equal dates in the blog's own order: allPosts' sort is stable, so posts with
  // the same date keep their order, and the first of them is the "earlier" one. Walk the date runs
  // from the oldest run back to the newest, each run front to back.
  const order = [];
  for (let end = list.length; end > 0;) {
    let start = end - 1;
    while (start > 0 && (list[start - 1].date || '') === (list[end - 1].date || '')) start--;
    for (let i = start; i < end; i++) order.push(list[i]);
    end = start;
  }
  for (const post of order) {
    const seen = new Set();
    for (const t of post.tags || []) {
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


const nfc = (s) => String(s == null ? '' : s).normalize('NFC');

// The `blog-tag-slugs` entry written for exactly this spelling (own keys only: names are user
// data, `__proto__` included), else ''.
function exactEntry(map, tag) {
  return (Object.hasOwn(map, tag) && map[tag]) || '';
}

// The entry for this tag's identity: the exact one first, then the first entry, in written order,
// whose name is the same tag in another case.
function identityEntry(map, tag) {
  const exact = exactEntry(map, tag);
  if (exact) return exact;
  const k = tagKey(tag);
  for (const name of Object.keys(map)) if (map[name] && tagKey(name) === k) return map[name];
  return '';
}

/** The slug a spelling's archive had BEFORE tags merged by case (its exact map entry, else the
 *  name as written), as Astro writes it (NFC) — the URL that is out in the world and must keep
 *  answering. */
export function legacyTagSlug(tag, slugMap) {
  return nfc(exactEntry(slugMap || {}, tag) || tag);
}

/** Why a tag cannot take the lowercase slug, or '' when it can. Two different tags never share a
 *  lowercase name, so only a `blog-tag-slugs` entry can make one unsafe, and this reads the map and
 *  the tag alone: the answer is the same on every page, chip, pager, forward and sitemap entry,
 *  with no corpus to disagree about. The lowercase slug is refused when another tag's entry names
 *  it, in any case: `Alerts=updates` keeps `updates` for Alerts, so `Updates` stays at
 *  `/tag/Updates/`; `News=Updates | Alerts=updates` leaves both where they were. */
export function tagSlugConflict(tag, slugMap) {
  const map = slugMap || {};
  const k = tagKey(tag);
  const want = tagKey(identityEntry(map, tag) || tag);
  for (const name of Object.keys(map)) {
    const s = map[name];
    if (!s || tagKey(name) === k) continue;
    if (nfc(s) === want || tagKey(s) === want) return `blog-tag-slugs gives "${s}" to the tag "${name}"`;
  }
  return '';
}

/** The `/tag/<slug>/` slug of a tag (a display name), in NFC, the form Astro writes route params in:
 *  · no `blog-tag-slugs` entry for its identity → the name, lowercased, like a WordPress slug;
 *  · an entry (matched exactly first, then by identity) → that slug lowercased when that is the
 *    entry itself or the tag's own name, else the entry as written: `News=Updates` keeps
 *    `Updates`, because `updates` may be another tag's page (a WordPress export writes lowercase
 *    slugs anyway, so this only keeps a site's own explicit choice);
 *  · when another tag's entry names the lowercase slug (tagSlugConflict) → the entry as written,
 *    else the name as written: the slug the tag had before, which no lowercase slug can take. */
export function tagSlug(tag, slugMap) {
  const map = slugMap || {};
  const entry = identityEntry(map, tag);
  const k = tagKey(tag);
  if (tagSlugConflict(tag, map)) return nfc(entry || tag);
  const want = tagKey(entry || tag);
  if (entry && want !== k && nfc(entry) !== want) return nfc(entry);
  return want;
}

/** Whether a tag has its own `blog-tag-slugs` entry (matched by identity). */
export function tagHasOwnSlug(tag, slugMap) {
  return !!identityEntry(slugMap || {}, tag);
}

/** The directory name Astro writes for one route param segment (lib/noindex.mjs routeOutputFile):
 *  NFC, with `#` and `?` percent-escaped. */
export function tagOutputSegment(slug) {
  return nfc(slug).replace(/#/g, '%23').replace(/\?/g, '%3F');
}

/** The href path segment for that directory. A static host percent-decodes a URL path before it
 *  looks the file up (noindex-pass.mjs fileForPath models it), so every `%` in the directory name
 *  is escaped once more: `C#` lives in `tag/c%23/` and is linked as `/tag/c%2523/`, `Why?` as
 *  `/tag/why%253F/`. Everything else stays as written (a browser encodes `café` or `研究` itself),
 *  so hrefs that were already right keep their bytes. Used for every tag href: chips, pagers and
 *  forwards; the sitemap writes the fully encoded form, encodeURI(tagOutputSegment(slug)). */
export function tagPathSegment(slug) {
  return tagOutputSegment(slug).replace(/%/g, '%25');
}

const pagesFor = (count, pageSize) => (pageSize > 0 ? Math.max(1, Math.ceil(count / pageSize)) : 1);

/** Every archive URL a tag had before the merge that no longer holds a page, with where it goes.
 *  `posts` is the corpus the route builds its pages from; `pageSize` the archive page size (0 when
 *  the archive has no pager). Returns [{ from, slug, tag, pages }]: the old slug (NFC), the slug
 *  the tag lives at now, the display name, and how many pages the old archive had, so its pager
 *  forwards stop where its pager stopped. A URL that is still some tag's page (compared as the
 *  directory Astro writes, case kept) is never forwarded: a real page always wins. */
export function tagForwardPlan(posts, slugMap, pageSize) {
  const map = slugMap || {};
  const built = new Set();
  const byKey = new Map();
  for (const p of posts || []) for (const t of p.tags || []) {
    if (!t) continue;
    built.add(tagOutputSegment(tagSlug(t, map)));
    byKey.set(tagKey(t), t);
  }
  const old = new Map(); // old slug → { tag, count }
  for (const p of posts || []) {
    const seen = new Set();
    for (const w of p.tagsAsWritten || p.tags || []) {
      const tag = w && byKey.get(tagKey(w));
      if (!tag) continue;
      const from = legacyTagSlug(w, map);
      if (seen.has(from)) continue;
      seen.add(from);
      if (!old.has(from)) old.set(from, { tag, count: 0 });
      old.get(from).count++;
    }
  }
  const out = [];
  for (const [from, { tag, count }] of old) {
    const slug = tagSlug(tag, map);
    if (built.has(tagOutputSegment(from))) continue;
    out.push({ from, slug, tag, pages: pagesFor(count, pageSize) });
  }
  return out;
}

/** Blogger's `/search/label/<label>/` pages are keyed by the label AS WRITTEN (not lowercased): a
 *  spelling that merged into another no longer has a page of its own and forwards to the merged
 *  label's. Compared as Astro writes the param (NFC, `#`/`?` escaped), so a spelling whose page
 *  is still built — an NFD form of the label, say — never forwards to itself. Returns
 *  [{ from, tag, pages }], `pages` bounded by the old label page's own post count. */
export function labelForwardPlan(posts, pageSize) {
  const built = new Set();
  const byKey = new Map();
  for (const p of posts || []) for (const t of p.tags || []) if (t) { built.add(tagOutputSegment(t)); byKey.set(tagKey(t), t); }
  const old = new Map();
  for (const p of posts || []) {
    const seen = new Set();
    for (const w of p.tagsAsWritten || []) {
      const tag = w && byKey.get(tagKey(w));
      const from = nfc(w);
      if (!tag || seen.has(from)) continue;
      seen.add(from);
      if (!old.has(from)) old.set(from, { tag, count: 0 });
      old.get(from).count++;
    }
  }
  const out = [];
  for (const [from, { tag, count }] of old) {
    if (built.has(tagOutputSegment(from))) continue;
    out.push({ from, tag, pages: pagesFor(count, pageSize) });
  }
  return out;
}

/** The build diagnostics for one corpus: each tag that keeps its old slug because a lowercase one
 *  could collide (tagSlugConflict), and each archive directory two different tags still share
 *  (only `blog-tag-slugs` can do that, and the build before the merge shared it the same way). */
export function tagSlugDiagnostics(posts, slugMap) {
  const map = slugMap || {};
  const msgs = [];
  const owner = new Map();
  for (const p of posts || []) for (const t of p.tags || []) {
    if (!t) continue;
    const slug = tagSlug(t, map), dir = tagOutputSegment(slug);
    if (owner.has(dir)) {
      if (owner.get(dir) !== t) msgs.push(`the tags "${owner.get(dir)}" and "${t}" share the slug "${slug}", as they did before; give them distinct blog-tag-slugs`);
      continue;
    }
    owner.set(dir, t);
    const why = tagSlugConflict(t, map);
    if (why && slug !== tagKey(identityEntry(map, t) || t)) msgs.push(`the tag "${t}" keeps the slug "${slug}" it had before, not "${tagKey(identityEntry(map, t) || t)}": ${why}`);
  }
  return [...new Set(msgs)];
}

// Each diagnostic is printed once per build, however many routes ask.
const warned = new Set();
export function warnTagSlugs(posts, slugMap, where = '') {
  for (const m of tagSlugDiagnostics(posts, slugMap)) {
    const line = `[sitetile] tag archive${where ? ` ${where}` : ''}: ${m}`;
    if (warned.has(line)) continue;
    warned.add(line);
    console.warn(line);
  }
}
