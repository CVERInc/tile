// REEF with Blog — the sitetile-side render helpers for the `blog` package.
// Blog posts are per-site IR markdown (frontmatter title/description/pubDate/tags
// + body) living in the build's `blog/` dir (the reef `blog_posts` store shape).
// The blog pages wear the SAME SiteLayout shell as the rest of the site, so the
// site's theme + packages (bleedblend band, lingo head) apply to /devlog too.
import { noindexFlag } from './noindex.mjs';
import { isHiddenSection, isPlaceholderSiteTitle, splitHeadingId, resolveHeadingIds, splitFrontmatter, PARSED_VISIBILITY, fmStr, bodyHtml, parseSite, safeHref, safeSrc, bracketMatches, replaceMatches, BRACKET_SHAPES, youtubeLine, youtubeLines, URL_SOURCE, URL_FLAGS, splitUrlTail } from '@sitetile';
// Chrome copy lives in a module that imports NO build alias, so a plain `node` test can reach
// it. Re-exported here because every component already imports these from blog.mjs — the seam
// moved, the call sites did not.
export { sidebarCopy, unquote, archivePrefixes, dateBadgeParts, indexDateLang } from './chrome-copy.mjs';
import { indexDateLang, badgeMonths } from './chrome-copy.mjs';
import { isoDay, postDate } from '../../../../emit/post-date.mjs';
export { isoDay };
import { dateText } from '../../../../emit/entry-date.mjs';
export { entryDateHtml } from '../../../../emit/entry-date.mjs';
import { pageSegments } from './visible-text.mjs';
export { flowingHtml, postHeadingIds } from './visible-text.mjs';
// toUrlLocale / toBcp47 are pure string transforms (no @sitetile import), so pulling them in here
// costs nothing a plain `node` test can't already afford — sitemap.mjs already does the same
// cross-import.
import { DEFAULT_LANG, toUrlLocale, toBcp47, parseLocales, defaultLocaleOf, sameLocale, tagLocalesSource, localesSourceOf, siteLayerBannerMeta, contentFile, contentRel } from '../packages/lingo/locale.mjs';
// The one site-level key that must NOT take part in loadSite's locale merge — see loadSite below.
import { DYNAMIC_CORAL_CSS_KEY, dynamicCoralCssMode } from './dynamic-coral-css.mjs';
import { localImageSize } from './image-size.mjs';
import { warnOncePerBuild } from './build-log.mjs';
import { settleTagCase } from './tag-identity.mjs';

// A string without its trailing slashes, found by walking back from the end.
// 🩸 The blog bases, a rail href and a post URL were cut with `.replace(/\/+$/, '')`, which is tried
// from every slash: one with a long run of slashes INSIDE it (`/a////…/b`) was re-walked once per
// slash (sitetile/whitespace-run-cost.test.mjs has the same shape for whitespace).
const withoutTrailingSlashes = (s) => { let e = s.length; while (e > 0 && s[e - 1] === '/') e--; return s.slice(0, e); };

const FM_LIST_RE = /^\[(.*)\]$/;

// frontmatter value → array (JSON-ish `["a","b"]` or bare CSV).
function fmList(v) {
  const s = String(v == null ? '' : v).trim();
  const m = FM_LIST_RE.exec(s);
  const inner = m ? m[1] : s;
  return inner.split(',').map((x) => x.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
}

// blogCategories: the blog's category menu — a list of { label, count, href } for a
// left-rail category sidebar matching a Wix/Blogger blog's category list (`All Posts（n）/
// ☆ STAFF（n）/ …` linking to /blog/categories/<x>). Read from a single `blog-categories` meta
// line, NOT grouped from the post corpus: a Wix capture carries no per-post category in its IR
// (the capture grabs title/date/hero/body, and Wix post pages expose no category data-hook), so grouping
// would UNDERCOUNT / invent category counts. Instead the site authors the real published counts
// verbatim from live's own category menu — same "authored-from-live, never fabricated"
// discipline as footerWidgets. Format: `label|count|href` entries joined by ` || `; count
// AND href both optional. An entry with an EMPTY href (`STAFF|211|`) renders as a plain,
// NON-CLICKABLE label — deliberate: when per-post category data isn't recoverable from the
// snapshot, linking those categories would dangle (a broken /category/<x> page).
// Doctrine forbids shipping dead links, so the count+name still show (real, harvested) but
// without an anchor until a re-harvest supplies real category pages. Returns
// [{ label, count, href }] (href '' → non-clickable), or [] when unset.
// `listed` (optional) is the site's LISTED corpus — pass it whenever unlisting may be in play.
export function blogCategories(meta, listed) {
  const raw = fmStr(meta['blog-categories']);
  if (!raw) return [];
  // href stays the AUTHORED string through this whole function — categoryHrefSlug() below reads
  // meta['blog-category-base'] (e.g. '/category'), never a locale-prefixed one, so a href already
  // rewritten to '/zh-tw/category/<slug>/' would stop matching it and silently lose its slug. The
  // locale rewrite (localizeArchiveHref) is applied ONCE, right at the end, to the href only.
  const entries = raw.split('||').map((entry) => {
    const [label, count, href] = entry.split('|').map((s) => s.trim());
    return label ? { label, count: count || '', href: href || '' } : null;
  }).filter(Boolean);
  const hidden = unlistedCategories(meta);
  const localize = (list) => list.map((e) => ({ ...e, href: localizeArchiveHref(e.href, meta, listed) }));
  if (!hidden.size) return localize(entries);   // every site that unlists nothing leaves here, untouched.
  // 🔴 These counts are AUTHORED (see above) — harvested from live so they match what a reader saw
  // there. Unlisting falsifies them all at once, and not just the hidden rows: a rail row reading
  // `☆ STAFF|224` would keep promising 224 posts while 14 of them are no longer reachable. An
  // authored number that has stopped measuring what it names is precisely what this site's own
  // _site.md already ruled on (「兩個數字對不上比顯示過期的舊承諾更誠實」). So the moment a site
  // unlists anything, this rail counts the corpus instead of quoting the harvest.
  const kept = [];
  for (const e of entries) {
    const slug = categoryHrefSlug(e.href, meta);
    if (hidden.has(slug)) continue;
    if (!Array.isArray(listed)) { kept.push(e); continue; }
    if (slug == null) { kept.push({ ...e, count: e.count === '' ? '' : String(listed.length) }); continue; }
    const n = listed.filter((p) => (p.categories || []).includes(slug)).length;
    // A category every one of whose posts is unlisted gets no archive route (routedCategories
    // reads the LISTED corpus), so keeping its row would ship exactly the dangling category link
    // this function's header says doctrine forbids.
    if (n === 0) continue;
    kept.push({ ...e, count: e.count === '' ? '' : String(n) });
  }
  return localize(kept);
}

// capExcerpt: truncate joined body text to a char budget, appending live's "[…]" overflow
// marker. Default budget 180 (~measured on live WP/Blogger excerpt lengths); a site can
// shorten it via the home `blog-excerpt-chars` meta (applied in buildIndexView). BYTE-IDENTICAL
// to the old inline `.slice(0, 180)` logic when max is the default, so existing excerpts
// never move — the per-site cap is purely additive.
function capExcerpt(text, max) {
  const n = Number(max) > 0 ? Number(max) : 180;
  return text.length > n ? text.slice(0, n).trim() + ' […]' : text;
}

// excerptPlainText: markdown → the words a reader sees, for an excerpt.
// The oracle is the post page itself: the text goes through flowingHtml — the SAME full-body renderer
// the post page uses (bodyHtml's blocks: paragraphs, lists, quotes, fenced code, comments, an indented
// paragraph's literal comments; headings layered on top) — and the excerpt is the VISIBLE TEXT of that
// HTML, read by a real HTML parser (parse5) in document order, not by a hand-written stripper. So a
// link reads as its text; entities decode with the full HTML table; whatever the page shows literally
// (an authored `<b>`, `x<y`, `&frac12;`, an unterminated `<!--`) the excerpt shows literally too; text
// the page hides (.st-mk markers — `**`, `` ` ``, an escape's backslash — are `display: none`) is not
// read; and a `<br>` or a block boundary is one space. It renders in the renderer's line-break mode
// (`br`), so consecutive lines stay a space apart in the excerpt — CJK lines included — as they always
// were.
// One rule is the excerpt's own: URLs go — a bare address, an autolink, a link whose text IS its
// address — because a URL in a card is never words, and it is the one string a narrow card cannot
// wrap. The sentence punctuation around one is kept, and an emptied `( )` goes with it. Boundaries
// the page draws are kept while that happens: a LINK's text is matched on its own (so the rule never
// runs on into the prose after the anchor); CODE (a code span, a fenced block) is never touched; an
// address inside an email (`help@www.example.com`) is not a web address, and a `mailto:` link's text
// is left whole.
// The template escapes the result again, so nothing decoded here becomes markup.

// Where a bare address starts and ends is site-core's rule (URL_SOURCE, splitUrlTail), shared with the
// body autolink (reef#5153); this file wrote it first.
const URL_RUN = new RegExp(URL_SOURCE, 'gi' + URL_FLAGS);
const WHOLE_URL = new RegExp('^\\s*' + URL_SOURCE + '\\s*$', 'i' + URL_FLAGS);
// Marks used while the pieces are stitched back together: private-use code points, chosen per call
// from those the text does NOT contain — author text may carry private-use characters (custom-font
// glyphs), and a fixed choice would let one of them be read as a mark.
function unusedMarks(text, n) {
  const marks = [];
  for (let cp = 0xE000; marks.length < n && cp <= 0xF8FF; cp++) {
    const c = String.fromCharCode(cp);
    if (!text.includes(c)) marks.push(c);
  }
  return marks.length === n ? marks : null;
}
// excerptSource: the post body with the lines an excerpt never reads MARKED, before rendering — the
// same lines the excerpt has always skipped: a heading or hashtag line (a leading `#`: a heading
// repeats the title, a hashtag run is noise), a blockquote (`>`), and a link-list line (`[`).
// Outside fenced code only: inside a fence such a line is code the page shows.
// 🔴 Marked, never rewritten (round 7). Rounds 5–6 replaced a skipped line's words before rendering,
// and every replacement was a guess at what the renderer would have done with them: the words
// removed could be a comment's `-->`, so a later comment swallowed the public text between them.
// Now every word stays where the author wrote it, so the renderer draws exactly the page — comment
// boundaries, code and links included — and the marks only say WHERE each visible character came
// from: `open` after the line's structural prefix, `close` at its end. excerptOfBody trusts them only
// when the page shows every one of them, in order (excerptMarkedText): a mark the page hid — in a
// comment, a link's destination, an attribute — no longer says where a line ends.
const HEADING_PREFIX = /^(\s*#{1,4}\s+)/;   // flowingHtml's own heading split
const QUOTE_PREFIX = /^(\s*(?:>\s?)+)/;
export function excerptSource(body, { open, close }) {
  let inFence = false;
  return String(body || '').split('\n').map((line) => {
    const fence = /^\s*(```|~~~)/.test(line);
    const t = line.trim();
    const skipped = !fence && !inFence && (t.startsWith('#') || t.startsWith('>') || t.startsWith('['));
    if (fence) inFence = !inFence;
    if (!skipped) return line;
    const prefix = (HEADING_PREFIX.exec(line) || QUOTE_PREFIX.exec(line) || /^\s*/.exec(line))[0];
    // A heading's `{#id}` stays last on its line, after the mark: that is what makes it an id.
    const words = HEADING_PREFIX.test(line) ? splitHeadingId(line.slice(prefix.length)).text : line.slice(prefix.length);
    return prefix + open + words + close + line.slice(prefix.length + words.length);
  }).join('\n');
}
// What the excerpt drops when the marks cannot be trusted: the page's own heading and quote
// elements, read from the unmarked page (a hashtag or link-list line then stays, as the page shows it).
const SKIPPED_BLOCK_ELEMENTS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote']);
// The visible text of segments, the way a check compares them: all of it, and its code.
const segText = (segs) => [collapse(segs.map((x) => x.s).join('')), collapse(segs.filter((x) => x.code).map((x) => x.s).join(''))].join('\u0000');
// excerptMarkedText: the marked page's segments with the skipped lines' text dropped, or null when
// the marks cannot be trusted. Two checks, both on what the page shows:
//  · the marks moved nothing — without them, the marked page's visible text (and its code) is the
//    page's (a mark is not a word, but the renderer reads lines, and a line that starts with a mark
//    is not always the line it was);
//  · every mark is visible, in source order — open, close, open, close… — so each skipped line's
//    text is exactly what lies between its own pair. A mark the page did not show (swallowed by a
//    link's destination, an attribute, a comment) would leave a line without its end, and the
//    dropping would run on into the prose after it (round 8).
function excerptMarkedText(body, page) {
  const marks = unusedMarks(body, 2);
  if (!marks) return null;
  const [open, close] = marks;
  const source = excerptSource(body, { open, close });
  const segs = pageSegments(source);
  const strip = (s) => s.split(open).join('').split(close).join('');
  if (segText(segs.map((x) => ({ ...x, s: strip(x.s) }))) !== segText(page)) return null;
  const want = source.replace(new RegExp('[^' + open + close + ']', 'g'), '');
  const seen = segs.map((x) => x.s).join('').replace(new RegExp('[^' + open + close + ']', 'g'), '');
  if (seen !== want) return null;
  let dropping = false;
  const out = [];
  for (const seg of segs) {
    let s = '';
    for (const c of seg.s) {
      if (c === open) dropping = true;
      else if (c === close) dropping = false;
      else if (!dropping) s += c;
    }
    out.push({ ...seg, s });
  }
  return out;
}
// excerptOfBody: a post body → its excerpt text: the page's visible text, less the skipped lines.
export function excerptOfBody(body) {
  const src = String(body || '');
  const segs = excerptMarkedText(src, pageSegments(src)) || pageSegments(src, SKIPPED_BLOCK_ELEMENTS);
  return excerptTextOf(segs);
}
// HTML collapses ASCII whitespace only: a no-break or ideographic space is shown as typed, so it stays.
const collapse = (s) => s.replace(/[ \t\n\r\f]+/g, ' ').replace(/^ | $/g, '');
// An email is one atom, found BEFORE any web address is looked for: a pragmatic local@domain with
// RFC 5322 dot-atom characters in the local part. `www.support@example.com` is an address someone is
// meant to write to, not a web address with words around it. It is found in the VISIBLE text across
// inline boundaries (`help@[www.example.com](/contact)` shows one address). Part of a web address
// that STARTED EARLIER in the same run is not an email — its path (`https://example.com/a@b.example`) or
// its user info (`https://user:pass@example.com`) — but a colon or a slash on its own is
// punctuation: `Contact:www.support@example.com` is an address, not a URL (rounds 7–8).
const EMAIL = /(?<![A-Za-z0-9!#$%&'*+=?^_`{|}~.-])[A-Za-z0-9!#$%&'*+\/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+\/=?^_`{|}~-]+)*@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+/g;
export function excerptPlainText(markdown) {
  return excerptTextOf(pageSegments(markdown));
}
function excerptTextOf(segs) {
  // runs: consecutive segments of one kind — the same link, plain prose, or code
  const runs = [];
  for (const seg of segs) {
    const last = runs[runs.length - 1];
    if (last && last.code === seg.code && (seg.code || last.anchor === seg.anchor)) last.s += seg.s;
    else runs.push({ ...seg });
  }
  const all = runs.map((r) => r.s).join('');
  const marks = unusedMarks(all, 3);
  // every private-use code point in use (not a real text) — nothing to stitch with; keep the text
  if (!marks) return collapse(all);
  const [GONE, OPEN, CLOSE] = marks;
  const codes = [];
  let text = '';
  const slot = (literal) => { codes.push(literal); return OPEN + (codes.length - 1) + CLOSE; };
  // emails, over the visible text with code blanked (an address never runs into or out of code)
  const flat = runs.map((r) => (r.code ? ' '.repeat(r.s.length) : r.s)).join('');
  const kept = new Uint8Array(flat.length);
  // where the web address covering i began — looked for inside each run, the same boundaries the
  // removal below uses, so an address in a link's text never reaches past the link (round 8)
  const urlStarts = new Int32Array(flat.length).fill(-1);
  const urlEnds = new Int32Array(flat.length);
  for (let i = 0, at = 0; i < runs.length; at += runs[i].s.length, i++) {
    if (runs[i].code) continue;
    for (const m of runs[i].s.matchAll(URL_RUN)) {
      urlStarts.fill(at + m.index, at + m.index, at + m.index + m[0].length);
      urlEnds.fill(at + m.index + m[0].length, at + m.index, at + m.index + m[0].length);
    }
  }
  // An email that starts inside an earlier address is not one; the search resumes where that address
  // ends (every start inside it would be refused the same way), so an email right after a link whose
  // text is an address is still found — and each character is looked at a bounded number of times.
  const email = new RegExp(EMAIL.source, 'g');
  for (let m; (m = email.exec(flat));) {
    const u = urlStarts[m.index];
    if (u === -1 || u === m.index) kept.fill(1, m.index, m.index + m[0].length);
    else email.lastIndex = urlEnds[m.index];
  }
  let offset = 0;
  for (const r of runs) {
    const start = offset;
    offset += r.s.length;
    if (r.code) { text += slot(r.s); continue; }
    const pieces = [];
    for (let i = 0; i < r.s.length;) {
      let j = i;
      while (j < r.s.length && kept[start + j] === kept[start + i]) j++;
      pieces.push({ email: kept[start + i] === 1, s: r.s.slice(i, j) });
      i = j;
    }
    if (r.anchor && !pieces.some((p) => p.email) && WHOLE_URL.test(r.s)) { text += GONE; continue; }
    for (const p of pieces) text += p.email ? slot(p.s) : p.s.replace(URL_RUN, (m) => GONE + splitUrlTail(m)[1]);
  }
  // an emptied bracket pair goes with its address — repeated, so `((url))` empties both
  const emptied = new RegExp('[(\\[{<（【「][ \\t\\n\\r\\f]*' + GONE + '[ \\t\\n\\r\\f]*[)\\]}>）】」]', 'g');
  for (let prev = ''; prev !== text;) { prev = text; text = text.replace(emptied, GONE); }
  text = text
    .replace(new RegExp('[ \\t\\n\\r\\f]*' + GONE + '[ \\t\\n\\r\\f]*(?=[.,;:!?)\\]}。，、；：！？）】」]|$)', 'g'), '')
    .split(GONE).join(' ')
    .replace(new RegExp(OPEN + '(\\d+)' + CLOSE, 'g'), (_, i) => codes[Number(i)]);
  return collapse(text);
}

// The first YouTube line's poster path, or '' (tile#148 — see parsePost's featured image).
const youtubePoster = (body) => { const v = youtubeLines(body)[0]; return v ? v.poster : ''; };

// Parse one post's raw markdown → { slug, title, description, date, tags, body, author, excerptText }.
// excerptMax caps the derived excerpt (default 180 = historic behavior); callers that want a
// per-site cap pass it, but the effective index cap is normally applied later in buildIndexView.
export function parsePost(slug, raw, excerptMax = 180) {
  const source = String(raw || '');
  // Unquote single lines here. Trimming a block scalar with fmStr would
  // erase a trailing newline before the date validator could reject it.
  const { meta, body } = splitFrontmatter(source, { unquote: ['pubDate', 'date'] });
  const b = body || '';
  // featured image (first markdown image) + a text excerpt — for archive-grid blog indexes
  // (WP/Blogger/Wix layouts) that show an image card + excerpt, unlike a text-only blog.
  // Additive: a text-only site ignores them (uses description); themes opt in via CSS.
  // featured image = first markdown image that is NOT a video file — a `![](clip.mp4)` in-body video
  // (a showcase post) renders as <video> in the body, but must never become the archive-card
  // thumbnail (a .mp4 in <img src> is a broken image). Falls through to '' when the post has only video.
  // 🩸 Both reads below were regexes that, with no closer in sight, read to the end of the body from
  // every `![` — one line of thousands of `![` was quadratic, in every post, on every route that lists
  // posts. They are the same patterns read by site-core's bracketMatches, which reads each run once:
  // MD_IMAGE_SRC is /!\[[^\]]*\]\(([^)\s]+)/g (its match is [whole, alt, src]), DESC_IMAGE is
  // /!\[[^\]]*\]\([^)]*\)/g.
  const mdImages = bracketMatches(b, BRACKET_SHAPES.MD_IMAGE_SRC);
  const isVideoSrc = (s) => /\.(mp4|webm|mov|m4v|ogv)(?:$|[?#])/i.test(s);
  // A post whose only media is a video still has a face: the poster carried in the alt slot
  // (`![poster-url](clip.mp4)` — the same slot imgTag reads for `<video poster>`). It is a still
  // image, so it is exactly what an archive card wants; the video src itself never is. Measured on
  // a Wix recast (2026-10-16): 116 showcase posts had a video and nothing else, so every
  // one of them listed as a blank card and the news carousel (image-first) dropped them outright.
  // …and a post whose only media is a YouTube line (tile#148: one recast's diary posts carry
  // nothing else) takes that video's poster — the SAME proxied path its player shows (cardtile's
  // posterPath, `/_yt/<id>.jpg`, relayed by the site's Worker), never i.ytimg.com: an archive card is
  // a page load too, and the visitor's browser must not reach Google from one any more than from the post.
  const imgM = mdImages.map((m) => m[2]).find((s) => !isVideoSrc(s))
    || mdImages.filter((m) => isVideoSrc(m[2])).map((m) => m[1]).find((alt) => /^https?:\/\/|^\//.test(alt || ''))
    || youtubePoster(b);
  // round 5 (R4-P3-2): `image` is this post's featured-image URL — extracted straight off a
  // markdown regex, with NO gate of its own, and consumed VERBATIM as a live `<img src>` by every
  // card renderer that shows it (blog index, both term archives, "Keep reading"/"Recent posts",
  // the archive island's client corpus). `bodyHtml`'s own in-body image rendering already refuses
  // an unsafe src via `imgTag`/`isSafeImageSrc` — this is the SAME post, the SAME first image,
  // reaching a DIFFERENT template with no such gate (measured: an SVG `data:` featured image
  // rendered nothing in the post body and a live `<img src="data:image/svg+xml…">` on the index).
  // Gated here, once, at the single field every one of those consumers reads — `safeSrc` shares
  // the same raster-only `data:` allowlist as the body renderer, so both agree on this post's
  // image from now on. `''` (not null) so every existing `post.image` falsy check is unaffected.
  // 🩸 corrected 2026-07-07 (devlog excerpt chase): the old logic took only the FIRST
  // surviving line (.find()), then sliced it at 140 chars. Fine for a normal single-line
  // markdown paragraph, but real WP/Blogger posts are often written as many short
  // newline-separated lines/paragraphs (poem-style line breaks, no blank line between
  // sentences) — .find() grabbed just the opening fragment (often <20 chars), nowhere near
  // live's real excerpt (WP's get_the_excerpt(): plain text of the post's first ~55 words/
  // several paragraphs, cut with a "…" marker). Fixed to JOIN every surviving line/paragraph
  // (still skipping headings/list-link-only lines exactly as before) until the char budget
  // is hit, matching live's multi-paragraph excerpts instead of a single opening fragment.
  // ~measured on live excerpt lengths (100–150+ CJK chars before their own truncation
  // marker); English word-count excerpts (~55 words) land in the same ballpark of characters. Now
  // capped via capExcerpt(excerptMax) — excerptMax defaults to 180 so this is unchanged, and the
  // full un-truncated join is kept as excerptText so buildIndexView can re-cap per-site (e.g.
  // a site with shorter cards) without re-parsing the body.
  // 🩸 The body is turned into PLAIN TEXT — the visible text of the page's own rendering — before
  // the cut (excerptPlainText above). Images were stripped here and links were not, so a post
  // imported from a social feed — a paragraph of `[#tag](https://…/hashtag/…?…)` links — listed its
  // raw markdown, and the cut could land mid-URL: one unbreakable 180-character string that pushed
  // a 390px index 427px wide.
  const fullText = excerptOfBody(replaceMatches(b, BRACKET_SHAPES.DESC_IMAGE, () => ''));
  const excerpt = capExcerpt(fullText, excerptMax);
  // `slug:` in frontmatter OVERRIDES the one derived from the filename. Normally the filename IS
  // the slug (and stays the single source of truth for every site that doesn't set this), but a
  // filename can't always hold one:
  //   • ext4 caps a filename at 255 BYTES. A CJK slug is 3 bytes/char, so ~85 characters — a real
  //     Wix import produced a 303-byte post filename that git can't even check out on Linux
  //     ("File name too long"), which builds fine on macOS/APFS and then dies in the cloud runner.
  //   • the live URL is the recast's contract: that post really is served at the long slug, so
  //     shortening the filename without this override would silently move a live URL.
  // Filename remains the default, so no existing site's output moves.
  // 🔴 …but only when the filesystem can actually hold it. A static build does
  // `mkdir(dist/post/<slug>)`, and ext4 caps a single NAME at 255 bytes — the very limit that
  // forced the filename to be shortened in the first place. Honouring an over-long slug doesn't
  // produce a long URL, it produces ENAMETOOLONG and NO BUILD AT ALL (measured on the cloud
  // runner, 2026-07-23: the first version of this override turned a wrong-URL build into a failed
  // one). macOS/APFS counts 255 CHARACTERS, so this never trips locally — the check has to be
  // explicit, not left to the platform.
  const fmSlug = fmStr(meta.slug);
  const fits = fmSlug && new TextEncoder().encode(fmSlug).length <= 255;
  const effectiveSlug = fits ? fmSlug : slug;
  const otherName = fits ? slug : fmSlug;
  return {
    slug: effectiveSlug,
    // The name the address does not use: the file's own when `slug:` replaced it, or a `slug:` too long
    // to be one. It pairs a translation with its post (translationKeys). Only when there is one, so
    // every other post is the same object.
    ...(otherName && otherName !== effectiveSlug ? { otherName } : {}),
    ...(fmStr(meta.permalink) ? { permalink: fmStr(meta.permalink) } : {}),
    // reef#2554: the post's own `noindex:` as written, for lib/noindex.mjs (which reads it with
    // noindexFlag). Only when said, like permalink, so a post that never says it is the same object.
    ...(meta.noindex != null ? { noindex: meta.noindex } : {}),
    title: fmStr(meta.title) || effectiveSlug,
    description: fmStr(meta.description),
    date: meta.pubDate || meta.date || '',
    // access marker, read by isPrivatePost() below. A dedicated verdict covers quoted keys and
    // raw-repo duplicate edits that the general metadata object would otherwise overwrite.
    visibility: meta[PARSED_VISIBILITY] || '',
    tags: fmList(meta.tags || meta.categories),
    // WP category slugs as a DISTINCT axis from tags (a post lives in categories AND carries tags).
    // Powers /category/<slug>/ archives without polluting the tag cloud. Empty on sites that don't
    // enrich per-post category (a plain devlog, or an authored-count model) → no category archive.
    categories: fmList(meta.categories),
    body: b,
    image: safeSrc(imgM) || '',
    author: fmStr(meta.author), // '' when absent → byline stays hidden; a site with authors enriches it
    // `dialogue: author-right` (#68) — the one value that puts the author's bubbles on the right.
    // Any other value, or none, keeps the default (first speaker on the page sits left).
    dialogue: fmStr(meta.dialogue),
    excerpt,
    excerptText: fullText, // full join for per-site excerpt re-capping in buildIndexView
  };
}

// `visibility: private` is the ONE value that marks a post private. Every other value --
// absent, empty, or a key an imported corpus arrived carrying from its old platform -- reads as
// public, because gating on an unrecognised value would change what those sites already serve.
export function isPrivatePost(post) {
  return !!post && String(post.visibility || '').trim() === 'private';
}

// Exact post paths selected by the same postUrl() builder that emits the page route. The build
// seam consumes this set; it never reconstructs a permalink from a slug or a URL family.
export function gatedPostPaths(posts, meta) {
  // An external-canonical post (#31) has no page here, so there is no path of ours to gate.
  return [...new Set((posts || []).filter((post) => isPrivatePost(post) && postHasPage(post, meta)).map((post) => {
    const path = toPath(postUrl(post, meta));
    return path ? `/${path}` : '/';
  }))];
}

// A translated file is the same logical post as its default-locale file. Privacy can tighten in a
// locale, but a translated public/omitted marker cannot relax a private base post.
export function inheritLocalePrivacy(post, basePost) {
  if (!isPrivatePost(basePost) || isPrivatePost(post)) return post;
  return { ...post, visibility: 'private' };
}

// Everything a post and its translation can share: the slug, the file's name and the address without
// its language. Letter case and the two Unicode spellings of an accent do not tell them apart.
function translationKeys(post, meta, urlLocale) {
  const same = (s) => String(s).normalize('NFC').toLowerCase();
  const url = same(toPath(postUrl(post, meta)) || '');
  const bare = url.startsWith(`${urlLocale}/`) ? url.slice(urlLocale.length + 1) : url;
  return [post.slug, post.otherName].filter(Boolean).map((name) => `name ${same(name)}`).concat(`url ${bare}`);
}

// The post that a translation shares a name or an address with, among the ones `picked` picks (and
// `what` says what they are in the build log); undefined when there is none. One match is enough, and when
// another post matches too the log names all three, since what they share may be an accident.
function translatedFrom(basePosts, meta, picked, what) {
  const baseLocale = toUrlLocale(defaultLocaleOf(meta && meta.locales) || '');
  const byKey = (posts) => new Map(posts.flatMap((post) => translationKeys(post, meta, baseLocale).map((key) => [key, post])));
  const all = basePosts || [], these = byKey(all.filter(picked));
  if (!these.size) return () => undefined;
  const others = byKey(all.filter((post) => !picked(post)));
  return (post, metaL, urlLocale) => {
    const keys = translationKeys(post, metaL, urlLocale);
    const from = these.get(keys.find((k) => these.has(k)));
    const other = from && others.get(keys.find((k) => others.has(k)));
    if (other) {
      const [own, first, second] = [postUrl(post, metaL), postUrl(from, meta), postUrl(other, meta)];
      warnOncePerBuild(`sitetile: the post at ${own} matches two posts, ${first} (${what}) and ${second}. It is built as ${what}. If it translates ${second}, give it a file name, slug and address that ${first} does not have.`);
    }
    return from;
  };
}

// A language's posts, each with the audience of the post it translates.
function withPostAudience(postsL, metaL, urlLocale, basePosts, meta) {
  const privatePost = translatedFrom(basePosts, meta, isPrivatePost, 'private');
  return postsL.map((post) => (isPrivatePost(post) ? post : inheritLocalePrivacy(post, privatePost(post, metaL, urlLocale))));
}

// The same post with its non-public parts removed: body, description, excerpt.
// Title, date, slug, tags and featured image stay, so a listing still shows the post exists.
// A public post comes back as the SAME object, so a corpus with no private post keeps its
// object identity and not just its values.
export function publicFacing(post) {
  if (!isPrivatePost(post)) return post;
  return { ...post, body: '', description: '', excerpt: '', excerptText: '' };
}

// The featured image's size keys, present only when allPosts read them — so a view-model of a post
// whose size is unknown keeps exactly the shape it had (the private-artifacts allowlists pin it).
function imageSizeOf(p) {
  return p.imageWidth && p.imageHeight ? { imageWidth: p.imageWidth, imageHeight: p.imageHeight } : {};
}

export function publicFacingPosts(posts) {
  return (posts || []).map((p) => publicFacing(p));
}

export function postCards(posts, meta) {
  return publicFacingPosts(posts).map((p) => ({
    title: p.title,
    href: postUrl(p, meta),
    date: p.date,
    image: p.image,
    ...imageSizeOf(p),
    description: p.description,
  }));
}

// Read every post from a glob of raw markdown (`import.meta.glob('../../blog/*.md',
// {query:'?raw', import:'default', eager:true})`), newest first. Stable sort keeps glob order for ties and undated posts.
export function allPosts(glob, excerptMax) {
  const posts = [];
  for (const [path, raw] of Object.entries(glob)) {
    const slug = path.split('/').pop().replace(/\.md$/, '');
    const post = parsePost(slug, raw, excerptMax); // undefined → parsePost default 180 (unchanged)
    // The featured image's intrinsic size, when it is a file this build ships (public/) and its
    // header reads cleanly — so every card can reserve its box (emit/card-img.mjs). A remote image
    // gets no size at all: it is never fetched, and a guessed box is worse than none.
    const size = post.image ? localImageSize(post.image) : null;
    if (size) { post.imageWidth = size.width; post.imageHeight = size.height; }
    posts.push({ post, time: postDate(post.date)?.getTime() ?? -Infinity });
  }
  posts.sort((a, b) => a.time === b.time ? 0 : b.time - a.time);
  return posts.map(({ post }) => post);
}

// ── Unlisting: a post that keeps its URL but leaves every list ───────────────────────────────
//
// `blog-unlisted-categories: <slug>, <slug>` — the category slugs this site keeps OUT of every
// list it GENERATES: the blog index and its pager, the term/date/author archives, RSS, the
// sitemap, the search index, the category rail, and every corpus-derived sidebar (recent posts /
// tag cloud / year archive / related).
//
// 🔴 IT IS NOT A DRAFT STATE, and that difference is the whole reason it exists. A site owner asked
// to take eight contributors' 291 posts out of NEWS (2026-08-19). Every one of them has been
// published for years and carries a live, indexed URL from a previous platform, so a draft flag
// would 404 all 291 — the exact cost retirePage's header already names ("removing a live, indexed
// URL makes a 404 and burns its search weight"). Here the post PAGE still renders and it answers
// 200: a reader holding a link keeps it, search engines fade it out on their own, and deleting the
// config line brings every post back because no post file was ever touched. A real draft state —
// for a post that never had a URL — is a different feature and stays unbuilt.
//
// 🔴 A post is unlisted when ANY of its categories is unlisted, not only when all of them are.
// On the site that asked, 14 of the 291 also carry `staff`, a category being KEPT, and "hide this
// person's posts" is not satisfied by a rule that leaks them out through the company archive. The
// per-post escape hatch is the one that already exists: take that category off that post's
// frontmatter.
//
// A translation that states no categories follows its post (localeBlogCorpora): the one with the same
// slug, or else an unlisted one with the same file name or address. One that states some is listed by
// those. A language whose own `_site.md` sets this key is listed by that value.
export function unlistedCategories(meta) {
  return new Set(fmList((meta || {})['blog-unlisted-categories']));
}

// The listed corpus: `posts` minus anything unlisted. Idempotent, so a surface that filters and
// then hands the result to a helper that filters again is unharmed — which is deliberate, because
// the alternative is fourteen call sites each of which is silently wrong if it forgets.
//
// 🔴 TWO CALLERS MUST NEVER USE THIS, and both would turn "unlisted" into "deleted":
//   · the post's own route in pages/[...path].astro — filtering it 404s the very URL this feature
//     exists to keep alive.
//   · pages/reef-posts.json.js — that file tells the NEXT incremental build which pages the last
//     deployment still holds. A page missing from it is neither fetched nor re-rendered, so an
//     unlisted post would vanish from the deployment entirely, one build later, with nothing red.
export function listedPosts(posts, meta) {
  settleCorpusTagCase(posts || [], meta);
  const hidden = unlistedCategories(meta);
  if (!hidden.size) return posts || [];
  return (posts || []).filter((p) => !(p.categories || []).some((c) => hidden.has(c)));
}

// Tags that differ only in letter case merge where that is provably safe (lib/tag-identity.mjs).
// Settled here because this is the first place every route has a whole corpus AND its meta: the
// first time listedPosts sees a corpus (the default blog, or one locale's), it rewrites the merged
// posts' tags in place and records the result under that corpus's locale prefix, where
// tagSlugMap, tagCase and the routes read it. A page slice handed back later is left alone.
const tagCaseSettled = new WeakSet();
const tagCaseByCorpus = new Map(); // localeUrlPrefix → settleTagCase() result
// Every content page's own path, for condition (c). A plain `node` test has no import.meta.glob;
// its sites have no content pages that could collide, so it gets none.
function contentPagePaths() {
  let files = {};
  try { files = import.meta.glob('../../content/**/*.md', { query: '?raw', import: 'default', eager: true }); } catch {}
  const out = new Map();
  for (const path of Object.keys(files)) {
    const file = contentFile(path);
    if (!file || file.split('/').pop().startsWith('_')) continue;
    const rel = contentRel(path);
    out.set(rel === 'home' ? '/' : `/${rel}/`, `the page content/${file}`);
  }
  return out;
}
// Record each post's page at the path the post route writes it to: toPath(postUrl), so a
// permalink written with or without its leading slash lands on the same key.
function reservePostPaths(out, posts, meta) {
  for (const p of posts) {
    if (!postHasPage(p, meta)) continue;
    let url = postUrl(p, meta);
    try { url = decodeURI(url); } catch {}
    const rel = toPath(url);
    out.set(rel === undefined ? '/' : `/${rel}/`, `the post "${p.slug}"`);
  }
}
// Every published post's page in EVERY corpus (the default blog and each locale), read once from
// the globs and meta pages/[...path].astro builds them from: one corpus's merge must not take a
// path a post of another corpus is written to. A plain `node` test has no import.meta.glob and
// gets none; settleCorpusTagCase reserves the corpus's own posts either way.
let allPostPathsMemo = null;
let readingAllPosts = false;
function allPostPaths() {
  if (allPostPathsMemo) return allPostPathsMemo;
  const out = new Map();
  let content, top, base, locale;
  try {
    content = import.meta.glob('../../content/**/*.md', { query: '?raw', import: 'default', eager: true });
    top = import.meta.glob('../../content/*.md', { query: '?raw', import: 'default', eager: true });
    base = import.meta.glob('../../blog/*.md', { query: '?raw', import: 'default', eager: true });
    locale = import.meta.glob('../../blog/*/*.md', { query: '?raw', import: 'default', eager: true });
  } catch { return (allPostPathsMemo = out); }
  // localeBlogCorpora calls listedPosts on its own fresh copies; they must not settle anything.
  readingAllPosts = true;
  try {
    const meta = siteMeta(top);
    const posts = allPosts(base);
    reservePostPaths(out, posts, meta);
    for (const c of localeBlogCorpora(content, locale, meta, posts)) reservePostPaths(out, c.posts, c.meta);
  } finally { readingAllPosts = false; }
  return (allPostPathsMemo = out);
}
function settleCorpusTagCase(posts, meta) {
  if (readingAllPosts) return;
  if (!posts.length || posts.every((p) => tagCaseSettled.has(p))) return;
  const prefix = localeUrlPrefix(meta);
  // A translated content page listing the DEFAULT blog (PageView's sidebar archive) has a locale's
  // meta but not that locale's corpus: it lists the posts as before and records nothing.
  if (prefix && !meta[LOCALE_VIEW]) return;
  for (const p of posts) tagCaseSettled.add(p);
  const on = (k) => meta && meta[k] != null && String(meta[k]) !== 'false';
  const hidden = unlistedCategories(meta);
  const taken = contentPagePaths();
  for (const [path, what] of allPostPaths()) taken.set(path, what);
  reservePostPaths(taken, posts, meta);
  const plan = settleTagCase({
    posts,
    listed: posts.filter((p) => !(p.categories || []).some((c) => hidden.has(c))),
    slugMap: tagSlugEntries(meta),
    // The tag routes are file routes, written under /tag whatever `blog-tag-base` says; the
    // Blogger label routes exist for the default blog only.
    tagRoot: on('blog-tag-routes') ? `${prefix}/tag` : '',
    labelRoot: on('blog-label-routes') && !prefix ? '/search/label' : '',
    pageSize: Number(meta && meta['blog-page-size']) || 0,
    taken,
    // Only categories with an archive: a tag chip links one only then (tagHref's catSet).
    categories: [...routedCategories(posts, meta)],
  });
  tagCaseByCorpus.set(prefix, plan);
  for (const w of plan.warnings) {
    const line = `[sitetile] tag archive${prefix ? ` ${prefix}/` : ''}: ${w}`;
    if (!tagCaseWarned.has(line)) { tagCaseWarned.add(line); console.warn(line); }
  }
}
const tagCaseWarned = new Set();
// The case merge of the corpus `meta` belongs to (after listedPosts saw it): { slugs, forwards:
// [{ from, to, pages }] (old /tag/<from>/ pages), labels: [{ from, to }] (old label pages that stay
// real pages with their canonical on `to`'s) }.
export function tagCase(meta) {
  return tagCaseByCorpus.get(localeUrlPrefix(meta)) || { slugs: {}, forwards: [], labels: [] };
}

// The category slug a rail entry's href points at — `/category/深空眠/` → `深空眠` — or null when
// the href is not a category archive at all (the rail's own `All Posts|585|/diary` row). Keyed off
// the site's own `blog-category-base`, so a site publishing archives elsewhere still matches.
function categoryHrefSlug(href, meta) { return termHrefSlug(href, categoryBase(meta)); }
function termHrefSlug(href, base) {
  const path = withoutTrailingSlashes(String(href || '').split(/[?#]/)[0]);
  if (!path.startsWith(base + '/')) return null;
  const seg = path.slice(base.length + 1);
  if (!seg || seg.includes('/')) return null;
  try { return decodeURIComponent(seg); } catch { return seg; }
}

// ── locale-scoped term archives (REEF with Blog × Lingo) ──────────────────────────────────────
//
// localeUrlPrefix / localizeArchiveHref / alternateArchiveLocales are the "link helper" this
// feature turns on: every category/tag chip and the authored category rail carried a BARE
// `/category/<slug>/` href regardless of which locale was rendering, so a zh-TW or en-US edition
// of a Lingo + Blog site (a customer's site, confirmed live 2026-09-02) sent readers to the JAPANESE
// archive — the base locale's posts, in the base locale's language — no matter which edition they
// were reading. A third-party AI editing the site could only hide the rail, because the link
// itself had no way to know it was wrong.
//
// `meta` here is always a LOCALE's OWN meta (the `metaL` this file's own `localeBlogCorpora`
// below builds, or the site's default meta on the default locale) — `lang` is that locale's DATA
// code, `locales` is the site-wide CSV (unchanged by locale, `locales[0]` is the site default per
// SiteLayout's "main language at root" rule). Never call this with a site meta whose `lang` was
// swapped out for anything else.

// localeUrlPrefix: '/<url-locale>' when `meta` is a NON-DEFAULT locale's own meta; '' for the
// default/base locale or a non-Lingo site (both must stay byte-identical to before this feature).
export function localeUrlPrefix(meta) {
  const defaultLocale = defaultLocaleOf(meta && meta.locales);
  const lang = String((meta && meta.lang) || '').trim();
  if (!lang || !defaultLocale || lang === defaultLocale) return '';
  return `/${toUrlLocale(lang)}`;
}

// localizeArchiveHref: rewrite an AUTHORED category-rail href (`blog-categories: label|count|href`)
// to this locale's own `/<loc>/category/<slug>/` address — but ONLY when THIS locale's own build
// actually routes an archive for that exact slug (routedCategories() over `listed`, the SAME
// locale-scoped corpus the caller already filtered). A slug this locale never routes — because
// none of its OWN posts carry that category, e.g. only the base locale's posts do — is left
// UNCHANGED, i.e. still pointing at the base/default-locale archive: the historic behaviour, and
// exactly "fall back to base so nothing 404s". A non-category href (the rail's own "All Posts"
// row, or any href categoryHrefSlug can't parse) is also left unchanged — it isn't a claim this
// function can verify, so it isn't a claim this function rewrites.
// No-op (byte-identical) on the default locale, where localeUrlPrefix is always ''.
export function localizeArchiveHref(href, meta, listed) {
  const urlLoc = localeUrlPrefix(meta);
  if (!urlLoc || !href) return href;
  const slug = categoryHrefSlug(href, meta);
  if (slug == null) return href;
  const routed = routedCategories(listed || [], meta);
  return routed.has(slug) ? `${urlLoc}${href}` : href;
}

// alternateArchiveLocales: which locale DATA codes ALSO route an archive for the SAME slug — the
// hreflang set for a category/tag archive page. `mapByUrl` is `{ '': Set<slug> (base/default
// locale), '<url-locale>': Set<slug>, … }` — each entry's own routedCategories()/routedTags()
// result, so a locale is only ever offered when its OWN build really emits the page (same
// "measured, not assumed" discipline as lingo/locale.mjs's alternateLocales — an hreflang pointing
// at a 404 poisons the whole reciprocal cluster). `urlToLocale('')` must resolve to the site's
// default locale DATA code; `urlToLocale('<url>')` to that locale's own DATA code.
export function alternateArchiveLocales(mapByUrl, slug, urlToLocale) {
  const out = [];
  for (const [url, set] of Object.entries(mapByUrl || {})) {
    if (set && set.has(slug)) out.push(urlToLocale(url));
  }
  return out;
}

// loadSite: the OPT-IN site-config layer (SPEC-site-data-model.md). A `content/_site.md`
// holds the site-level chrome (theme/nav/footer/logo/packages/blog-* …) ONCE, so every page
// inherits it instead of each page duplicating it (a header-search setting that was on some pages
// and not others was exactly this gap). Returns the `_site` frontmatter, or null when absent → callers fall back to the
// legacy per-page / home behavior (a site is unaffected until it adopts `_site`).
// locale-aware: `content/_site.md` is the base; `content/<locale>/_site.md` overrides it for that
// locale (a Lingo site translates footer/copyright-href/blog-label per locale). Pass the
// page's rel path (e.g. "ja-jp/about") to pick its locale override. Resolution order:
// { ...base, ...<pageLocale>/_site }. Returns null when NO _site exists anywhere (legacy fallback).
//
// 🔴 ONE key is exempt from that merge: `dynamic-coral-css`. It decides where this site's
// dynamic-coral package CSS lands in the cascade, and a site is wholly legacy or wholly layered —
// so it is resolved from the BASE `content/_site.md` alone. A `content/<locale>/_site.md` that
// sets it is ignored and WARNED (a site-config mistake, not malformed input: failing the build
// would take down a site over a key it cannot half-apply anyway). A malformed BASE value is fatal.
// Every other key keeps the merge it has always had.
export function loadSite(contentGlob, pagePath) {
  let base = null; const locales = {};
  for (const [path, raw] of Object.entries(contentGlob || {})) {
    const rel = (path.split('/content/')[1] || '');
    if (rel === '_site.md') {
      // tile#279 r3: "is there a config" is asked of what the author WROTE, before the reserved key is
      // dropped — a `_site.md` whose only key was `site-title` is still a site config (an empty one).
      const raw0 = splitFrontmatter(String(raw || '')).meta;
      const meta = withoutReservedSiteTitle(raw0, 'content/_site.md');
      if (raw0 && Object.keys(raw0).length) base = tagLocalesSource(meta, 'content/_site.md');
    } else {
      const m = rel.match(/^([^/]+)\/_site\.md$/);
      if (m) { const raw0 = splitFrontmatter(String(raw || '')).meta; const meta = withoutReservedSiteTitle(raw0, `content/${rel}`); if (raw0 && Object.keys(raw0).length) locales[m[1]] = tagLocalesSource(meta, `content/${rel}`); }
    }
  }
  if (!base && !Object.keys(locales).length) return null;
  const seg = pagePath ? String(pagePath).split('/')[0] : null;
  const loc = seg && locales[seg] ? locales[seg] : null;
  const merged = { ...(base || {}), ...(loc || {}) };
  // Base-only resolution for the cascade declaration, applied AFTER the merge so no other key
  // changes shape. Validated here because this is the single read every renderer route shares.
  const mode = dynamicCoralCssMode((base || {})[DYNAMIC_CORAL_CSS_KEY], 'content/_site.md');
  if (loc && Object.prototype.hasOwnProperty.call(loc, DYNAMIC_CORAL_CSS_KEY)) warnLocaleCoralCss(seg, mode);
  if (mode) merged[DYNAMIC_CORAL_CSS_KEY] = mode; else delete merged[DYNAMIC_CORAL_CSS_KEY];
  // tile#279 r2 — the site's own title travels as the `site-title` stash on EVERY route, not only the
  // content pages the catch-all stashes. Blog posts and indexes, archives, search, the 404 and the
  // language chooser all receive this config — directly, or under a home page's frontmatter, in which
  // case the merge re-stamps this value after the page's keys (locale-editions.mjs, like the
  // catch-all), so a page that writes `site-title:` itself cannot rename the site (tile#279 r3).
  merged['site-title'] = merged.title == null ? '' : String(merged.title);
  return merged;
}

// The layer loadSite puts over the base for `pagePath`: the frontmatter of `content/<first
// segment>/_site.md` when that file exists and sets anything (loadSite's own test), else null.
// For site-chrome-keys.mjs, which must know whether a page's folder has a site config of its own,
// and which of the two files set a key. Read-only; changes nothing loadSite returns.
export function folderSiteLayer(contentGlob, pagePath) {
  const seg = pagePath ? String(pagePath).split('/')[0] : '';
  if (!seg) return null;
  for (const [path, raw] of Object.entries(contentGlob || {})) {
    if ((path.split('/content/')[1] || '') !== `${seg}/_site.md`) continue;
    const meta = splitFrontmatter(String(raw || '')).meta;
    return meta && Object.keys(meta).length ? meta : null;
  }
  return null;
}

// `site-title` is the catch-all's RESERVED per-page stash (pages/[...path].astro: "Reserved key, not
// authorable"), not a site-layer key — SITE_LAYER_KEYS does not list it. Written in a `_site.md` it
// used to reach every route that receives the config as-is (blog, archives, search, the 404) while
// content pages overwrote it, so one site carried two names by route. It is dropped here, the single
// read every route shares, and named once per file in the build log.
const warnedSiteTitleFiles = new Set();
function withoutReservedSiteTitle(meta, file) {
  if (!meta || !Object.prototype.hasOwnProperty.call(meta, 'site-title')) return meta;
  const { 'site-title': _reserved, ...rest } = meta;
  if (!warnedSiteTitleFiles.has(file)) {
    warnedSiteTitleFiles.add(file);
    console.warn(
      `sitetile: site-title in ${file} is IGNORED — it is reserved for the page build, not a site ` +
      `setting. The site's name comes from title (then brand, then footer-brand). Remove it from ${file}.`
    );
  }
  return rest;
}

// loadSite runs once per page, so the warning is emitted once per offending locale instead of
// once per page of it — a build log that repeats the same line 600 times is a log nobody reads.
const warnedCoralCssLocales = new Set();
function warnLocaleCoralCss(locale, baseMode) {
  if (warnedCoralCssLocales.has(locale)) return;
  warnedCoralCssLocales.add(locale);
  console.warn(
    `sitetile: ${DYNAMIC_CORAL_CSS_KEY} in content/${locale}/_site.md is IGNORED — it is a ` +
    `site-level key, so it is read from content/_site.md only (this site is ` +
    `${baseMode ? baseMode : 'legacy/unlayered'}). Remove it, or set it in content/_site.md.`
  );
}

// The site-level frontmatter (theme/packages/locales/footer/…) the blog pages must
// pass to SiteLayout so they share the site's skin + capabilities. Prefers `_site` (the
// site-config layer); else the sitetile home page in content/ (legacy single-source).
// #1888 (tile#128 r3) — this fallback is a PAGE standing in for the site layer, and banner copy is
// site layer only: its banner keys are dropped and named, so a generated route warns `page-level`
// exactly as the content route for the same home.md does.
function withoutPageBannerCopy(meta) { return siteLayerBannerMeta(meta, null, meta); }
export function siteMeta(contentGlob) {
  // Prefer the first-class `_site` config layer when present (SPEC-site-data-model).
  const site = loadSite(contentGlob);
  if (site) return site;
  // Legacy: the site-wide meta = the HOME page (NOT the first alphabetical content file,
  // which would give the wrong "— About <page>" title suffix). Prefer `content/home.md`.
  let fallback = {};
  for (const [path, raw] of Object.entries(contentGlob)) {
    const { meta } = splitFrontmatter(String(raw || ''));
    if (!meta || !(meta['sitetile-page'] || meta.theme)) continue;
    tagLocalesSource(meta, `content/${path.split('/content/')[1] || path}`);
    if (/(^|\/)home\.md$/.test(path)) return withoutPageBannerCopy(withoutPageCoralCss(meta));
    if (!Object.keys(fallback).length) fallback = meta;
  }
  return withoutPageBannerCopy(withoutPageCoralCss(fallback));
}

// The language of the SITE — for a route with no page behind it (the 404), which therefore has no
// page `lang` to read.
//
// 🩸 reef#1886, #1868. siteMeta() used to answer this by accident: with no `_site.md` it
// returns the HOME page's frontmatter, `lang` included. Once a site has a `_site.md` it returns
// that instead, and `_site.md` carries `locales:` but usually no `lang:` — `lang` lives on each
// page, because it is that page's <html lang>. So the 404 got no answer and took DEFAULT_LANG: on
// a two-locale site whose default is not the engine default, the 404 was rendered in the wrong
// language (document language, copy), and the layout, seeing a language that is not the site's
// default, built its footer Language link as a locale-prefixed chooser for that language. The
// rule to keep: the 404 is rendered in the SITE's default language, so it is ON the default
// locale by the layout's own comparison and its chooser link is the unprefixed `/language`.
//
// No new key. Three sources, all already written by every site that has an answer:
//   1. `locales[0]` — the site's default locale, by the one definition every route shares
//      (lingo/locale.mjs → defaultLocaleOf), so a route rendered with this value is ON the default
//      locale by the layout's own comparison and gets unprefixed links;
//   2. the site config's own `lang`, when it says one;
//   3. the root home page's `lang` — a single-language site declares no `locales`, and its home is
//      what siteMeta() read before `_site.md` existed. The ROOT home only (content/home.md): a
//      locale home, or whichever page sorts first, is some other page's language.
// Returns '' when none of them says anything, so the caller still takes the one shared
// DEFAULT_LANG rather than this function becoming a tenth place a default lives.
//
// 🩸 reef#1910. 1 and 2 were the other way round — the only reader of "the site's default"
// that did not put `locales[0]` first. A config with `lang: ja-JP` over `locales: en-US, ja-JP`
// got a Japanese 404 whose Language link was the /ja-jp/ chooser, on a site whose `/` is English.
// When the config's `lang` names the SAME locale as `locales[0]` (`zh-Hant` over `zh-TW`) it is
// still returned as written: that spelling is what a one-language site puts in <html lang>.
export function siteDefaultLang(meta, contentGlob) {
  const own = siteLayerLang(meta, contentGlob);
  const site = defaultLocaleOf(meta && meta.locales, own || pagesLangMajority(contentGlob));
  return own && sameLocale(own, site) ? own : site;
}

// The `lang` the SITE CONFIG layer wrote. 🩸 CVERInc/tile#135 review. With no `_site.md`, siteMeta()
// falls back to the HOME page's frontmatter, so `meta.lang` is then the home page's own language, not
// a site-level answer — and it would outrank the majority forever. A fallen-back home key is not a
// site key (same rule as the banner keys, tile#128): no site config layer ⇒ ''.
function siteLayerLang(meta, contentGlob) {
  if (!loadSite(contentGlob)) return '';
  return String((meta && meta.lang) || '').trim();
}

// The language most of the site's root pages declare — the third answer to "what language is this
// site", for a site with no `locales:` and no `lang:` in its site config. 🩸 reef#1868.
// This used to read the root home page ONLY, so a site whose home wrote no `lang` (or wrote a
// different one from the rest) took the engine default on every route without a page behind it.
// Counted over `content/*.md` (no sub-directories: a locale directory is another language by
// construction; the root pages are the site's chrome pages — home, about, contact — which is what the
// 404 and the other system pages stand beside, whereas posts are content in whatever language their
// author wrote, and one translated post must not re-language the site's chrome) minus `_`-files (the site config is read separately). Spellings of one locale
// (`en`, `en-US`) are one vote and the first spelling seen is returned as written. A tie goes to the
// root home's language when it is among the leaders, else to the first leader in path order, so the
// answer never depends on object order.
function pagesLangMajority(contentGlob) {
  const tally = new Map();   // bcp47 key → { n, raw }
  let homeKey = '';
  for (const [path, raw] of Object.entries(contentGlob || {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const rel = path.split('/content/')[1] || '';
    if (!rel || rel.includes('/') || rel.startsWith('_')) continue;
    const lang = String(splitFrontmatter(String(raw || '')).meta?.lang || '').trim();
    if (!lang) continue;
    const key = String(toBcp47(lang)).toLowerCase();
    const row = tally.get(key) || { n: 0, raw: lang };
    row.n++;
    tally.set(key, row);
    if (rel === 'home.md') homeKey = key;
  }
  let best = null;
  for (const [key, row] of tally) {
    if (!best || row.n > best.row.n || (row.n === best.row.n && key === homeKey)) best = { key, row };
  }
  return best ? best.row.raw : '';
}

// The language of a SYSTEM page's own chrome (/preview, /search, /search/label/…) — routes with no
// page behind them. 🩸 reef#1868, #2066. They took `meta.lang || DEFAULT_LANG`, and `lang` is a
// per-page key, so an English single-language site's preview said zh-Hant. siteDefaultLang, then the
// one shared default. A site that declares `locales` used to be exempt (tile#135 kept its zh-Hant so
// its artifacts stayed bit-identical) and its 404 disagreed with its /preview and /search; #2066
// removed the exemption, so every route a site has speaks the same default language.
export function systemPageLang(meta, contentGlob) {
  return siteDefaultLang(meta, contentGlob) || DEFAULT_LANG;
}

// Marks a meta as a NON-DEFAULT locale's own (localeBlogCorpora is the only place that sets it). A
// symbol key, so it is invisible to Object.keys / frontmatter-style iteration and survives `{...meta}`.
export const LOCALE_VIEW = Symbol.for('sitetile.localeView');

// The language of a BLOG view's <html lang> (/devlog index, a post, a tag/category/author/date
// archive). 🩸 reef#2066. These took `meta.lang || DEFAULT_LANG`: on a site that declares
// `locales` and writes no site-level `lang`, `meta.lang` is empty, so every one of them said zh-Hant
// while the site's pages said `locales[0]`. The site's own language is siteDefaultLang's question,
// answered once for the 404, the system pages and these.
// The exception is a view built from a NON-DEFAULT locale's meta (translated posts, /<loc>/devlog):
// localeBlogCorpora forces that meta's `lang` to the locale and stamps LOCALE_VIEW on it. The marker
// is the route context — NOT "meta.lang differs from the default", because a BASE view's meta.lang can
// come from `_site.md` and disagree with `locales[0]` (tile#136 review: `lang: ja-JP` over
// `locales: en-US, ja-JP` made the base /devlog Japanese while its 404 was English).
export function blogViewLang(meta, contentGlob) {
  if (meta && meta[LOCALE_VIEW]) return String(meta.lang).trim();
  return systemPageLang(meta, contentGlob);
}

// `dynamic-coral-css` lives in the site-config layer and nowhere else. A site with no `_site.md`
// has no site-config layer, so a page's own frontmatter cannot declare the mode for the site.
//
// Reachable ONLY on a site with no `_site.md` anywhere: siteMeta returns loadSite's result on its
// very first line, so on every site that HAS one this function never runs. It is defence in depth
// and NOT what guarantees the document-root stamp — SiteLayout resolves that from the content
// glob itself, so no `meta` can misdirect it. What this protects is `meta`, which is handed down
// to every Section: a meta that answers "is this site layered" differently from the document root
// is a trap for whatever reads it next. Returns the SAME object when the key is absent (the
// overwhelming case), so no caller sees a new identity.
function withoutPageCoralCss(meta) {
  if (!meta || !Object.prototype.hasOwnProperty.call(meta, DYNAMIC_CORAL_CSS_KEY)) return meta;
  const out = { ...meta };
  delete out[DYNAMIC_CORAL_CSS_KEY];
  return out;
}

// dialogueAuthorRight: the name flowingHtml should seat on the right for this post, or '' when
// the post did not opt in. Opt-in is the post's own `dialogue: author-right` (case-insensitive);
// the name is the post's own `author:`. A post that opts in without an author has nobody to seat,
// so it gets '' and the default rule — same as an author who never speaks.
export function dialogueAuthorRight(post) {
  if (!post) return '';
  const on = String(post.dialogue || '').trim().toLowerCase() === 'author-right';
  return on ? String(post.author || '').trim() : '';
}

// groupByArchive: posts (already newest-first from allPosts()) → a year→month tree for a
// Blogger/WP-style "Archive" sidebar widget (`2026 (2)` → `2026 年 5 月 (2)` → post titles).
// General for any site whose real sidebar carries this pattern — any Blogger-descended or
// WP-with-archive-widget site needs it.
// Posts without a day stay in the flat list but have no place in the archive tree.
// The archive is a public-facing view-model. Keep an explicit metadata allowlist here so a
// future archive component cannot accidentally serialize private content carried by a raw post.
function archivePostView(post) {
  return {
    slug: post.slug,
    title: post.title,
    date: post.date,
    tags: post.tags,
    // The year/month sidebar links each post through postUrl, which reads the tags as written.
    ...(post.tagsAsWritten ? { tagsAsWritten: post.tagsAsWritten } : {}),
    image: post.image,
    ...imageSizeOf(post),
    author: post.author,
    permalink: post.permalink,
  };
}

export function groupByArchive(posts) {
  const years = new Map();
  for (const p of posts) {
    const day = isoDay(p.date);
    if (!day) continue;
    const [y, mo] = day.split('-');
    if (!years.has(y)) years.set(y, new Map());
    const months = years.get(y);
    if (!months.has(mo)) months.set(mo, []);
    months.get(mo).push(archivePostView(p));
  }
  return [...years.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([year, months]) => ({
    year,
    count: [...months.values()].reduce((n, ps) => n + ps.length, 0),
    months: [...months.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([month, ps]) => ({
      year, month, count: ps.length, posts: ps,
    })),
  }));
}

// The `blog-date-format` values fmtDate recognises — named here once so the unknown-value warning
// can quote the exact list rather than a copy of it going stale next to the switch below.
const KNOWN_DATE_FORMATS = ['ymd-slash', 'cjk', 'cjk-full', 'cjk-badge', 'cjk-md'];

// `cjk-full` / `cjk-badge` / `cjk-md` (and the `cjk` alias) are a script, not a punctuation style —
// an owner who writes `blog-date-format: cjk` is choosing that layout for the pages that read in a
// CJK script. Ruling (2026-09-11, github.com/CVERInc/tile#34 round 1): these formats apply to the
// PAGE's own locale when that locale is Japanese, Korean, or Chinese, and fall back to that page's
// own Intl default everywhere else — an English page on the same multilingual site keeps reading
// "July 13, 2024", not "2024 年 7 月 13 日". `ymd-slash` carries no script, so it is exempt from this
// gate and always applies, on every locale, as before.
// The gate reads the page's DECLARED `lang:`, not its content: a single-language site that declares
// a non-CJK `lang:` (a template default `lang: en` left in place over Chinese posts) and sets
// `blog-date-format: cjk-md` renders "August 5, 2026", not "8月5日". Such a site fixes its `lang:`
// (which is also what its <html lang> should say) — the format alone cannot opt an English page into
// CJK dates (github.com/CVERInc/tile#36 item 2).
const CJK_DATE_FORMATS = new Set(['cjk-full', 'cjk-badge', 'cjk-md']);
// Primary BCP-47 subtag test, done on the page's OWN raw `lang:` value (whatever an author wrote —
// `ja-JP`, `zh-Hant`, `zh-TW`, bare `zh`…) rather than routing it through toBcp47() first, so a
// tag toBcp47 cannot canonicalise (an unrecognised or malformed value) still gets a straight answer
// here instead of silently reading as non-CJK.
// Known, recorded disagreement (tile#36 item 3): Intl (intlTag) reads toBcp47(lang), so on
// malformed or ISO 639-2/3 spellings the two can differ — `ja_JP` is CJK here but Intl rejects it
// (English default), and `jpn`/`zho`/`yue` are not CJK here while Intl's default renders them in
// CJK. Neither throws nor renders blank; a well-formed BCP-47 `lang:` gets one consistent answer.
function isCJKLang(lang) {
  const primary = String(lang || '').toLowerCase().split(/[-_]/)[0];
  return primary === 'ja' || primary === 'ko' || primary === 'zh';
}

// The Intl tag for the shared "no named format" renderer: the page's own locale, falling back to en-US
// when no locale is known (byte-identical historic output) AND when the locale IS known but is not
// a tag Intl accepts — a site's `lang:` is free text (a typo, an underscore instead of a hyphen, a
// value nobody ever validated against BCP-47), and `new Intl.DateTimeFormat()` throws a RangeError
// on anything it cannot parse rather than degrading gracefully. Before this guard that RangeError
// crashed the whole build on the very first date it tried to render (github.com/CVERInc/tile#34
// review round 1, P1-1) — the safe fallback is worse-looking dates, never a build that cannot ship.
function intlTag(lang) {
  const tag = lang ? toBcp47(lang) : 'en-US';
  try {
    new Intl.DateTimeFormat(tag);
    return tag;
  } catch {
    return 'en-US';
  }
}

// A build renders every post's date once per locale, so an unrecognised `blog-date-format` would
// otherwise warn hundreds of times for the one config line that is wrong. Keyed by the raw value,
// not a single flag, so a site that (mis)configures two different bad values still hears about
// both — module-scoped state, reset per build (a fresh process / fresh import).
const warnedDateFormats = new Set();
function warnUnknownDateFormat(format) {
  if (format == null || format === '' || warnedDateFormats.has(format)) return;
  warnedDateFormats.add(format);
  console.warn(`[sitetile] Unrecognised blog-date-format "${format}" — expected one of: ${KNOWN_DATE_FORMATS.join(', ')}. Falling back to the page's own language.`);
}

// fmtDate: format a pubDate string per the `blog-date-format` meta key (home.md frontmatter).
// `lang` is THIS PAGE's own locale (the Lingo variant being rendered — metaL.lang on a translated
// page, the site default elsewhere), never the site's default language on a page rendering a
// different one. Default (format is undefined/unrecognised) formats with that locale via Intl, so
// a ja-JP page reads "2024年7月13日" and an en-US one "July 13, 2024" — no locale known (lang
// absent) keeps the historic literal en-US output byte-identical, and an unparseable lang tag
// (RangeError from Intl) degrades to that same en-US output rather than crashing the build.
// `cjk` is accepted as an alias of `cjk-full` (the value people reach for); any other unrecognised
// value falls to the locale default AND names the allowed values in a build-time warning, once per
// build per bad value — a site whose config looks right and silently does nothing was the bug.
// An explicit CJK format (`cjk`/`cjk-full`/`cjk-badge`/`cjk-md`) is scoped to CJK page locales
// (ja / zh-* / ko, see isCJKLang) — a non-CJK page locale renders ITS OWN locale default instead,
// same as an unrecognised format would (see CJK_DATE_FORMATS above). `lang` absent keeps the
// historic behaviour of always rendering the named format, since there is no page locale to gate
// on. `ymd-slash` has no script and is never gated.
// carouselPostDate: the date on a `posts=N` carousel card. With `blog-date-format` set it is
// fmtDate with the blog index's own language rule (indexDateLang), so the home strip and the index
// print one date the same way; without it, the carousel's historic short form (YY/M/D) is kept,
// so no site that never asked moves.
export function carouselPostDate(s, meta = {}, viewLang) {
  const day = isoDay(s);
  if (!day) return '';
  const format = meta['blog-date-format'];
  if (format) return fmtDate(day, format, indexDateLang(format, meta, viewLang));
  return `${day.slice(2, 4)}/${Number(day.slice(5, 7))}/${Number(day.slice(8))}`;
}

export function fmtDate(s, format, lang) {
  return dateText(s, dateTextSpec(format, lang)) || (typeof s === 'string' ? s : '');
}

// dateTextSpec: the decision half of fmtDate — which format, and for the locale default which Intl
// tag — as a JSON-safe spec emit/entry-date.mjs formats with. Split out so the archive island,
// which re-renders cards in the browser, formats with the spec the server used instead of a second
// copy of these rules (and of the locale tables) compiled into its bundle.
export function dateTextSpec(format, lang) {
  const fmt = format === 'cjk' ? 'cjk-full' : format;
  if (CJK_DATE_FORMATS.has(fmt) && lang && !isCJKLang(lang)) {
    return { format: 'intl', tag: intlTag(lang) };
  }
  switch (fmt) {
    case 'ymd-slash': // 2026/05/20
    case 'cjk-full': // 2025 年 11 月 11 日
    case 'cjk-md': // 4月8日
      return { format: fmt };
    case 'cjk-badge': // an index badge uses entryDateSpec() instead; post detail falls back to cjk-full here
      return { format: 'cjk-full' };
    default:
      warnUnknownDateFormat(fmt);
      return { format: 'intl', tag: intlTag(lang) };
  }
}

// entryDateSpec: the spec a blog LIST card's date renders with (emit/entry-date.mjs), resolved once
// per page. `cjk-badge` is the three-span badge whatever the page language, with its month labels
// from `badgeLang` (meta.lang, as the badge always used); everything else is fmtDate's text. The
// views write it with entryDateHtml and hand the same spec to the archive island (`data-bl-date`).
export function entryDateSpec(format, lang, badgeLang) {
  if (format === 'cjk-badge') return { badge: true, months: badgeMonths(badgeLang) };
  return dateTextSpec(format, lang);
}

// footerWidgets: the repeating "popular posts + category cloud" widgets a WP/Blogger footer
// (the stock `#top-posts-N` + `#tag_cloud-N` widgets) shows above the footer nav on EVERY page.
// Recast authors these ONCE in the home IR's body — a prose section that is a pure link-list
// (a heading followed by `- [title](/href)` × N) and a `tagcloud` section. SiteLayout
// renders them in the home BODY there, but non-home pages (posts/about/…) never carried them,
// so their footer was missing content live has on every page. This lifts the SAME home-IR data
// (single source, no duplication) so SiteLayout can also render it in the footer of non-home
// pages. Returns { popular, categories } of { heading, items:[{label,href}] } — or null when the
// home page has neither (a site whose home has no such sections is unaffected).
// General: any site whose real footer repeats a popular-posts list + a tag cloud.
//
// footerListItem: one `- [label](href)` list line → { label, href }, or null. GREEDY label so a title
// carrying its own brackets (a title like "[Series] How to …" — an inner `[…]` that is literal link
// text) is captured whole rather than truncated at the first `]`.
// It returns what /^-\s*\[(.+)\]\(([^)]+)\)\s*$/ returned on the trimmed line, read from the end
// instead. 🩸 That regex tried every `](` in the line as the label's end, and from each one read the
// rest of the line looking for a `)`: one line of `- [` and thousands of `](` was quadratic, and this
// runs for every page of every site (SiteLayout reads the home's widgets for its footer). From the
// end there is one candidate: the line must close with `)`, the href holds no other `)`, so the label
// ends at the LAST `](` after the line's previous `)` — and the regex's greedy label chose the last
// one too. `.` stops at a line terminator, so that `](` must also come before the label's first one.
const LINE_TERMINATOR = /[\n\r\u2028\u2029]/g;
export function footerListItem(line) {
  const t = String(line).trim();
  const close = t.length - 1;                          // `\)\s*$` on a trimmed line: the last character
  if (t[0] !== '-' || t[close] !== ')') return null;
  let from = 1;
  while (from < t.length && /\s/.test(t[from])) from++;
  if (t[from] !== '[') return null;
  from++;                                              // the label starts here
  LINE_TERMINATOR.lastIndex = from;
  const stop = LINE_TERMINATOR.exec(t);
  // the label is one character or more, the href one character or more (`[^)]+`)
  const at = t.lastIndexOf('](', Math.min(close - 3, stop ? stop.index : t.length));
  if (at < from + 1 || at < t.lastIndexOf(')', close - 1)) return null;
  return { label: t.slice(from, at), href: t.slice(at + 2, close) };
}
// The source of content/home.md, the Site's home. A folder's home.md is that folder's page.
const homeSource = (contentGlob) => String(Object.entries(contentGlob || {}).find(([path]) => contentFile(path) === 'home.md')?.[1] || '');
export function footerWidgets(contentGlob) {
  const homeRaw = homeSource(contentGlob);
  if (!homeRaw) return null;
  let sections = [];
  try { sections = parseSite(homeRaw).sections || []; } catch { return null; }
  const listItems = (body) => String(body || '').split('\n').map((l) => l.trim()).filter(Boolean).map(footerListItem);
  const asWidget = (s) => {
    const items = listItems(s.body);
    return items.length && items.every(Boolean) ? { heading: s.title || '', items } : null;
  };
  // popular = the prose section whose body is a pure link-list (a list widget, not real prose);
  // categories = the tagcloud section. Both matched structurally (no language hardcoded); a hidden
  // section is passed over.
  const popular = (() => {
    const s = sections.find((x) => x.type === 'prose' && x.title && !isHiddenSection(x) && asWidget(x));
    return s ? asWidget(s) : null;
  })();
  const categories = (() => {
    const s = sections.find((x) => x.type === 'tagcloud' && !isHiddenSection(x));
    return s ? asWidget(s) : null;
  })();
  return (popular || categories) ? { popular, categories } : null;
}

// homeSections: the parsed sections of the site's home IR body. Used ONLY by the root-mounted
// blog index (BlogIndexView's isHome path) to render the home's curated widgets — a featured
// carousel + a popular list + a tag cloud — BELOW the post grid, exactly as
// live's root-mounted blog home does (grid → carousel → popular → categories → footer). When the
// blog owns `/`, the root catch-all router deliberately DROPS home.md's body as a page (the post
// list owns `/`), so these curated sections — which the theme already styles via
// `body[data-page="home"] .st-prose`/`.st-sidebar-main > .st-tagcloud`/`.st-carousel` — would
// otherwise never render on the home (they only survive as the FOOTER widgets on non-home pages
// via footerWidgets). This lifts the SAME home IR the footer widgets read, so the home shows its
// widgets in its own body while non-home pages mirror them in the footer — no duplication (footer
// widgets stay suppressed on the home path in SiteLayout). Returns [] when there's no home.md or it
// has no sections (every non-root-mount site never calls this: isHome is false unless blog-path is
// the site root, so this is inert on every site that mounts its blog elsewhere).
export function homeSections(contentGlob) {
  const homeRaw = homeSource(contentGlob);
  if (!homeRaw) return [];
  try { return resolveHeadingIds(parseSite(homeRaw)).sections; } catch { return []; }
}


// paginate: split newest-first posts into pages of `size` (blog-page-size meta).
// size <= 0/missing → a single page holding every post, i.e. today's unpaginated behavior.
export function paginate(posts, size) {
  const n = Number(size);
  if (!n || n <= 0) return [posts];
  const out = [];
  for (let i = 0; i < posts.length; i += n) out.push(posts.slice(i, i + n));
  return out.length ? out : [[]];
}

// pagerItems: numbered pager entries for `current` of `total` pages — first, last,
// current ± 1, with `{ellipsis:true}` markers filling the gaps (the standard
// "1 2 … 6 7 8 … 140 141" pattern, so a real 141-page archive doesn't render 141 links).
export function pagerItems(current, total) {
  if (total <= 1) return [];
  const nums = [...new Set([1, total, current - 1, current, current + 1])]
    .filter((n) => n >= 1 && n <= total)
    .sort((a, b) => a - b);
  const out = [];
  let prev = 0;
  for (const n of nums) {
    if (prev && n - prev > 1) out.push({ ellipsis: true });
    out.push({ page: n });
    prev = n;
  }
  return out;
}

// buildIndexView: shared view-model for /devlog (page 1) and /devlog/page/<n> (page 2+)
// so both routes — and a single unpaginated page — stay in lockstep instead of
// two copies of pagination/sidebar/tag logic drifting apart. `pageNum` is 1-based;
// out-of-range values clamp into range.
// `corpusIn` (optional) is the WHOLE site's posts when `allPostsIn` is only a slice of them — an
// archive route lists one term but its rail still describes the site. Defaults to the same corpus,
// so the blog index (where the two ARE the same) is unchanged.
export function buildIndexView(allPostsIn, meta, pageNum = 1, corpusIn) {
  // Filter HERE, not only at the route: every number this function returns (page count, pager,
  // recent posts, tag cloud, year archive) is derived from the corpus it is handed, so a caller
  // that forgets would produce a correct-looking page whose pager runs off the end.
  const posts = listedPosts(allPostsIn, meta);
  const corpus = corpusIn === undefined ? posts : listedPosts(corpusIn, meta);
  const pageSize = Number(meta['blog-page-size']) || 0;
  const pages = pageSize > 0 ? paginate(posts, pageSize) : [posts];
  const totalPages = pages.length;
  const currentPage = Math.min(Math.max(pageNum, 1), totalPages);
  // Per-site excerpt cap (home `blog-excerpt-chars`): re-truncate each card's excerpt from its
  // full excerptText. OPT-IN — absent/0 → capPost is identity, so the excerpt stays exactly what
  // parsePost produced (default 180) and existing cards are byte-for-byte unchanged.
  const excerptChars = Number(meta['blog-excerpt-chars']) || 0;
  // publicFacing first: a private post reaches a card with no excerpt left to cap.
  const capPost = (post) => {
    const p = publicFacing(post);
    return (excerptChars > 0 && p.excerptText != null)
      ? { ...p, excerpt: capExcerpt(p.excerptText, excerptChars) } : p;
  };
  const pagePosts = (pages[currentPage - 1] || []).map(capPost);
  const tags = [];
  for (const p of pagePosts) for (const t of p.tags) if (!tags.includes(t)) tags.push(t);
  // The index's tag cloud is the tags of the posts on THIS page (historic; kept byte-identical).
  // Every other rail field describes the site — `corpus`, which on the index IS `posts`.
  const sidebar = buildSidebar(corpus, meta, { tags });
  const { showSidebar, archiveSidebar, categories, tagCounts, archive } = sidebar;
  const recentPosts = corpus.slice(0, 5).map(capPost);
  return {
    pagePosts, tags, tagCounts, totalPages, currentPage, pager: pagerItems(currentPage, totalPages),
    showSidebar, archiveSidebar, categories, recentPosts, archive, sidebar,
    dateFormat: meta['blog-date-format'],
    readMore: meta['blog-read-more'],
  };
}

// buildSidebar: the ONE view-model behind every blog rail — the index (BlogIndexView), the post
// pages (PostView, via buildPostSidebar) and the archives (ArchiveView, the label route) — rendered
// by the ONE component components/BlogSidebar.astro. It was written out four times; two copies (the
// archives) had lost the category list and the tag cloud, so a reader moving from the index to a
// category lost the very list they had just clicked. A source blog shows one sidebar everywhere.
//   • blog-sidebar          → archiveSidebar: the WP/Blogger-style widgets (search + recent + tag
//                             cloud + year archive)
//   • blog-category-sidebar → the authored category rail, opt-in and INDEPENDENT so a site can show
//                             ONLY the category list — a real Wix blog sidebar is exactly that.
// Either turns the sidebar column on (`showSidebar`); neither → no rail on any page.
// 🔴 Everything is built from `corpusIn` — the rail answers "what does this site hold", the list
// answers "what is on this page", and on an archive route those are different questions.
// `tags` (optional): the cloud's tag list. Default: the corpus's tags in first-seen order over the
// newest-first corpus, capped at 80 so a large blog's cloud stays a cloud, not a wall. The index
// passes its page's tags instead (see buildIndexView).
//   • blog-sidebar-blocks / blog-sidebar-blocks-after → the site's own blocks, above and below the
//     fixed widgets (`blocksBefore` / `blocksAfter`, see sidebarBlocks).
// 🔴 The blocks are NOT part of `showSidebar`. They appear with the fixed widgets and stay away with
// them: a site that writes blocks and switches no sidebar on gets no rail on any page.
export function buildSidebar(corpusIn, meta, { tags: tagsIn } = {}) {
  const posts = listedPosts(corpusIn, meta);
  const archiveSidebar = meta['blog-sidebar'] != null && String(meta['blog-sidebar']) !== 'false';
  const categories = (meta['blog-category-sidebar'] != null && String(meta['blog-category-sidebar']) !== 'false')
    ? blogCategories(meta, posts) : [];
  const showSidebar = archiveSidebar || categories.length > 0;
  // title + href only: a rail entry is a link, never a card (private-artifacts pins the shape).
  const recentPosts = posts.slice(0, 5).map((p) => ({ title: p.title, href: postUrl(p, meta) }));
  let tags = tagsIn;
  if (!tags) {
    tags = [];
    for (const p of posts) { for (const t of p.tags) if (!tags.includes(t)) tags.push(t); if (tags.length >= 80) break; }
  }
  const archive = archiveSidebar ? groupByArchive(posts) : [];
  const blocksBefore = sidebarBlocks(meta['blog-sidebar-blocks']);
  const blocksAfter = sidebarBlocks(meta['blog-sidebar-blocks-after']);
  return { showSidebar, archiveSidebar, categories, recentPosts, tags, tagCounts: corpusTagCounts(posts), archive, blocksBefore, blocksAfter };
}

// sidebarBlocks: a site's own content for the blog rail (reef#4130) — a photo, a line about working
// together, contact links. Site-layer keys, so `<locale>/_site.md` rewrites them per language like
// any other `blog-*` key:
//   blog-sidebar-blocks        above the fixed widgets
//   blog-sidebar-blocks-after  below them
// The value is Markdown, usually a `|` block. A line holding only `---` ends one block and starts
// the next (inside a `|` block it is indented, so it never ends the frontmatter). The first line,
// written as a heading of any level (`# Title` to `###### Title`), is the block's title and is plain
// text; without one the block has no title at all (sidebarBlockTitle).
// Returns [{ title, html }] in the written order; a block with nothing in it is dropped, and an
// absent, empty or `false` value is [] — the rail then renders the bytes it rendered before.
// The body goes through bodyHtml, the renderer every page body uses: links pass the one safeHref
// policy (`mailto:` and `tel:` allowed, `javascript:` left as plain text), images pass safeSrc, raw
// HTML is escaped. Contact details are therefore just text with links — there is no contact widget.
// Headings on any later line are body, and are moved below the title (sidebarBodyHtml).
export function sidebarBlocks(raw) {
  if (raw == null) return [];
  const text = String(raw);
  if (text.trim() === '' || text.trim().toLowerCase() === 'false') return [];
  const out = [];
  let buf = [];
  const flush = () => {
    const lines = buf; buf = [];
    let at = 0;
    while (at < lines.length && !lines[at].trim()) at++;
    if (at === lines.length) return;
    const heading = sidebarBlockTitle(lines[at]);
    const title = heading == null ? '' : heading;
    const html = sidebarBodyHtml(lines.slice(heading == null ? at : at + 1).join('\n'));
    if (title || html) out.push({ title, html });
  };
  let fence = '';  // inside a fenced code block a `---` line is code, not a separator
  for (const line of text.split('\n')) {
    const f = /^\s*(```|~~~)/.exec(line);
    if (f) { if (!fence) fence = f[1]; else if (fence === f[1]) fence = ''; }
    else if (!fence && line.trim() === '---') { flush(); continue; }
    buf.push(line);
  }
  flush();
  return out;
}

// sidebarBlockTitle: the title a block's first line gives it — the text of an ATX heading of ANY
// level (`#` to `######`), or null when the line is not a heading. People and agents write `# Title`
// as often as `## Title`; reading only one level turned the other into a body heading under a block
// with no title. The shape is CommonMark's: up to three leading spaces, one to six `#`, then a
// space or tab or the end of the line, and an optional closing run of `#` after a space
// (`## Title ##`), which is not part of the title. `#Title` and seven `#` are not headings and stay
// body text. An empty heading (`#` alone) returns '': the line is used up, and the block has no
// title and no empty element.
// 🔴 The title is PLAIN TEXT: what was typed, marks included. BlogSidebar.astro writes it as text
// into the same <h3> every fixed widget's title uses, so `**bold**` or a link in it is printed as
// typed, never rendered.
const RE_BLOCK_TITLE = /^ {0,3}#{1,6}(?:[ \t]+(.*))?$/;
export function sidebarBlockTitle(line) {
  const h = RE_BLOCK_TITLE.exec(String(line).trimEnd());
  if (!h) return null;
  const { text } = splitHeadingId(h[1] || '');
  // The closing run, walked by hand: one pass however long the line is.
  let end = text.length;
  while (end > 0 && text[end - 1] === '#') end--;
  const closed = end < text.length && (end === 0 || text[end - 1] === ' ' || text[end - 1] === '\t');
  return (closed ? text.slice(0, end) : text).trim();
}

// sidebarBodyHtml: a block's body, with its headings moved below the block title. The title is the
// rail's <h3> (the level every fixed widget uses), so nothing the body writes may sit above <h4>:
// the SHALLOWEST heading in the body becomes <h4>, every other one moves by the same number of
// steps, and none goes past <h6>. The same holds for a block with no title, so the rail never emits
// an <h1> (the page has exactly one, its own) or an <h2>. Only a block's FIRST line can be its
// title (sidebarBlockTitle); a heading on any later line, `# X` included, is body.
// 🔴 Done on the rendered tags, not in bodyHtml: the renderer has no heading-offset option, and one
// would have to know the body's shallowest level before it emits the first heading. bodyHtml is
// untouched, so every page body renders the bytes it rendered before. The rewrite is safe because
// bodyHtml escapes everything an author types (text, code, attribute values): a literal `<h1` in
// its output can only be a heading tag it wrote itself. Called without `srcLine`, it writes those
// tags bare (`<h2>…</h2>` — no id, no anchor, no attribute), and only the digit changes here.
const RE_HEADING_TAG = /<(\/?)h([1-6])(?=[\s>])/g;
export function sidebarBodyHtml(md) {
  // The rail stands beside a page or post with ids of its own, so a `{#id}` here gives none.
  const html = bodyHtml(md, { headingIds: null });
  let top = 7;
  for (const m of html.matchAll(RE_HEADING_TAG)) top = Math.min(top, Number(m[2]));
  if (top === 7 || top === 4) return html;
  return html.replace(RE_HEADING_TAG, (_, close, lv) => '<' + close + 'h' + Math.min(Number(lv) - top + 4, 6));
}

// corpusTagCounts: { tagName → how many posts carry it } over the WHOLE corpus (not one page).
// Powers the tag-cloud weighting so a popular tag renders bigger — a real, harvested signal, not
// an invented weight (the count is the number of posts carrying the tag).
export function corpusTagCounts(posts) {
  const c = Object.create(null);
  for (const p of posts) for (const t of p.tags) c[t] = (c[t] || 0) + 1;
  return c;
}

// tagFontSize: map a tag's post-count to a cloud font-size (em). Sqrt-scaled so an 83-post tag
// doesn't dwarf a 1-post tag; clamped to a tasteful 0.8em–1.5em. Returns '' if counts are flat
// (nothing to weight) so the cloud stays uniform rather than all-max.
export function tagFontSize(count, counts) {
  const vals = Object.values(counts || {});
  if (!vals.length) return '';
  const min = Math.min(...vals), max = Math.max(...vals);
  if (max <= min) return '';
  const t = (Math.sqrt(count) - Math.sqrt(min)) / (Math.sqrt(max) - Math.sqrt(min));
  return (0.8 + t * 0.7).toFixed(3) + 'em';
}

// buildPostSidebar: the sidebar view-model for a POST detail page (opt-in `blog-post-sidebar:
// left | right`), REUSING the same corpus-derived widgets buildIndexView computes for the blog
// INDEX (recent posts / tag cloud / year archive / authored category rail) so a post page and its
// index share ONE sidebar language instead of a second, drifting implementation. Returns null when
// the site hasn't opted in — PostView then renders EXACTLY as before (including a site using the
// site-level `layout: sidebar` shell: byte-identical, no wrapper, no
// aside, single column). The widget SET is governed by the SAME sub-flags the index already reads,
// so a site that has an index sidebar gets the matching post sidebar for free:
//   • blog-sidebar          → the WP-archive rail: search shell + recent posts + tag cloud +
//                             all posts (for a site whose post sidebar mirrors its index)
//   • blog-category-sidebar → the authored category rail
// Plus an OPT-IN related-posts widget (`blog-sidebar-related: true`, off by default) derived from
// shared tags — off because a faithful recast shows only what the source sidebar carries, and a
// real WP post sidebar often has NO related list. ALL content is corpus-derived (never fabricated).
// 🩸 corrected 2026-07-13: the search box is REAL now, not a structural shell — BlogIndexView/
// PostView render `.bl-side-search` as a working `action="/search" method="get"` form (wired to
// the SAME blog-search coral — search-index.json.js + blog-search.js — the header overlay uses)
// whenever the site opts into `blog-search: true` (blogSearchOn()); absent, the box doesn't
// render at all rather than sitting there non-functional (no-phantom-features). `side` (left|right)
// only picks which grid column the aside occupies (theme CSS).
export function buildPostSidebar(allPostsIn, meta, current) {
  // 🔑 This sidebar renders on an UNLISTED post's own page too — that page stays alive on purpose.
  // What it must not do is hand the reader a way back into the unlisted set, so its recent list,
  // tag cloud, archive and related links are all built from the listed corpus.
  const posts = listedPosts(allPostsIn, meta);
  const side = String((meta && meta['blog-post-sidebar']) || '').trim().toLowerCase();
  if (side !== 'left' && side !== 'right') return null; // opt-in gate → PostView unchanged
  // The shared rail (buildSidebar): corpus-wide recent posts, tag cloud, year archive, category rail.
  // 🔴 Every field BlogSidebar reads has to be carried across here, the site's own blocks included —
  // a field left behind is a widget the post pages silently lack.
  const { archiveSidebar, categories, recentPosts, tags, tagCounts, archive, blocksBefore, blocksAfter } = buildSidebar(posts, meta);
  const sidebarPost = (p) => ({ title: p.title, href: postUrl(p, meta) });
  const wantRelated = String(meta['blog-sidebar-related'] || '').trim() === 'true';
  // `blog-related` means what it means in the article (relatedCount: a non-number → RELATED_DEFAULT,
  // 0 / "false" / negative → none). 🩸 It was `Number(v) || 5`: `true` was 5 here and 3 there, an off
  // value was 5, and a negative one reached slice() as a negative end. Absent or empty keeps this
  // list's own historic 5 — its opt-in is `blog-sidebar-related`, not this key.
  const relatedSet = meta['blog-related'] != null && String(meta['blog-related']).trim() !== '';
  const relatedN = relatedSet ? relatedCount(meta) : SIDEBAR_RELATED_DEFAULT;
  const cur = current || {};
  const relatedPosts = (wantRelated && cur.tags && cur.tags.length)
    ? posts.filter((p) => p.slug !== cur.slug && p.tags.some((t) => cur.tags.includes(t))).slice(0, relatedN)
    : [];
  const related = relatedPosts.map(sidebarPost);
  return { side, archiveSidebar, categories, recentPosts, tags, tagCounts, related, archive, blocksBefore, blocksAfter };
}

// blogSearchOn: is the pure-front-end blog search capability turned on for this site?
// Opt-in via the home meta `blog-search: true` (any value that isn't null / "false").
// Absent → SiteLayout renders no toggle/overlay/script AND search-index.json emits [] —
// so a site that never opts in is byte-for-byte unaffected. Free for any --blog site.
export function blogSearchOn(meta) {
  return meta != null && meta['blog-search'] != null && String(meta['blog-search']).trim() !== 'false';
}

// blogSearchFormOn: may a page carry a form that posts to /search? Only when /search exists, and
// pages/search/[...rest].astro builds it only for `blog-search` AND a declared `packages: blog`.
// 🩸 The sidebar forms asked the first question alone, so a site with posts but no declared package
// got a search box that posted to a page the build never wrote. The header overlay (SiteLayout's
// `blogSearch`) already asked both.
export function blogSearchFormOn(meta) {
  return blogSearchOn(meta) && String((meta && meta.packages) || '').split(',').map((s) => s.trim()).includes('blog');
}

// relatedCount: how many related posts a post page shows (`blog-related`), 0 = off.
// The value is documented as a NUMBER, and a number keeps meaning that number. 🩸 `blog-related: true`
// used to read as `Number("true")` → NaN → 0 related, while its mere presence still hid "Keep
// reading" — the post page lost both lists. Any other non-number now means the default count, the
// same 3 keep-reading shows; absent, empty, 0 (or below) and "false" are off.
export const RELATED_DEFAULT = 3;
const SIDEBAR_RELATED_DEFAULT = 5;
export function relatedCount(meta) {
  const raw = meta == null ? null : meta['blog-related'];
  if (raw == null) return 0;
  const s = String(raw).trim();
  if (s === '' || s.toLowerCase() === 'false') return 0;
  const n = Number(s);
  if (Number.isNaN(n)) return RELATED_DEFAULT;
  return n > 0 ? n : 0;
}

// blogLabel: a piece of blog chrome text a site may set, else the text it has always been.
// The list pages and the post page printed these as fixed English. Each is a `blog-*-label` key now;
// unset, empty or blank → `fallback`, which is what the page printed before the key existed, so
// a site that sets none of them renders byte-for-byte what it did (golden:
// fixtures/blog-labels-default/, blog-labels-settable.test.mjs).
//   blog-rss-label            the list head's RSS link           default "RSS FEED"
//   blog-prev-label           the pager's previous-page link      default "Prev"
//   blog-next-label           the pager's next-page link          default "Next"
//   blog-pages-label          the pager's aria-label              default "<blog-title> pages" on the
//                             index, "Archive pages" on tag/category/author archives, "Label pages"
//                             on /search/label — one key replaces all three
//   blog-post-nav-label       the post's newer/older nav aria-label   default "More posts"
//   blog-sidebar-search-label the sidebar search form's aria-label    default "Search"
// The last is not `blog-search-label`: that key already names the HEADER search overlay, and reusing
// it would change the sidebar of every site that already sets it.
export const BLOG_LABEL_KEYS = ['blog-rss-label', 'blog-prev-label', 'blog-next-label', 'blog-pages-label', 'blog-post-nav-label', 'blog-sidebar-search-label'];
export function blogLabel(meta, key, fallback) {
  const raw = meta == null ? null : meta[key];
  const s = raw == null ? '' : String(raw).trim();
  return s || fallback;
}

// ── source-faithful blog URLs ────────────────────────────────────────────────
// blogBase / postUrl / indexUrl centralise EVERY blog URL so a recast can honour the
// source site's REAL permalink shape (WP `/YYYY/MM/slug/`, per-post overrides, a root
// mount) instead of the hardcoded `/devlog/<slug>`. The DEFAULTS are chosen so a site
// with no `blog-path` / `blog-url-pattern` set expands to EXACTLY the old strings —
// existing output stays byte-for-byte identical (Phase 1 is a pure refactor).

// blogBase: the blog's mount base. `blog-path` absent → historic `/devlog`. An explicit
// empty / "/" mounts the blog at the site root (''); any other value is trailing-slash
// normalised so callers can always append `/…` without doubling the slash.
//
// round 5 (R4-P1-1): `blog-path` is a documented site-level frontmatter field this function used
// to return VERBATIM — every one of its ~10 consumers (the blog index, both term archives, every
// post's breadcrumb/back-link/prev-next, "Keep reading"/"Recent posts", rss.xml, sitemap.xml, the
// archive island's client corpus) inherits from THIS one function, so an unvalidated `blog-path`
// poisoned every post link on the site at once. Gated here, at the declaration point, the same
// policy every other destination in this renderer already uses (`safeHref` — this is a path
// prefix, not an image, so `href`'s allowlist is the right one). `safeHref` itself records the
// drop (isSafeHref → recordDrop) and returns null on a disallowed scheme; this degrades to the
// historic `/devlog` default — the SAME value an absent `blog-path` already produces — rather
// than to a blank/broken mount, so a hostile config never becomes a hostile OR a dead blog.
export function blogBase(meta) {
  if (!meta || meta['blog-path'] == null) return '/devlog';
  const raw = String(meta['blog-path']).trim();
  if (raw === '' || raw === '/') return '';
  const path = withoutTrailingSlashes(raw);
  return safeHref(path) ?? '/devlog';
}

// categoryBase / tagBase: the same shape as blogBase, for the WP-style term-archive mount points
// (`/category`, `/tag`). round 5 (R4-P1-1, "term-archive URLs"): `blog-category-base` /
// `blog-tag-base` are documented site-level fields read VERBATIM, un-gated, in ~10 places —
// tagHref (every tag/category chip site-wide), sitemap.mjs, categoryHrefSlug, and each of
// category/tag's own route files (base + [...loc] siblings), where the value becomes the
// `pageHref()` this archive's own pager Prev/Next links are built from. One hostile value in
// `_site.md` therefore reached every chip AND every pager link on the site, the exact R4-P1-1
// shape. Centralised here so every one of those call sites gates through the same function and a
// disallowed scheme can't be forgotten at a 10th one; degrades to the historic default (byte
// identical to an absent config), same doctrine as blogBase.
export function categoryBase(meta) {
  const raw = withoutTrailingSlashes(String((meta && meta['blog-category-base']) || '/category'));
  return safeHref(raw) ?? '/category';
}
export function tagBase(meta) {
  const raw = withoutTrailingSlashes(String((meta && meta['blog-tag-base']) || '/tag'));
  return safeHref(raw) ?? '/tag';
}
// authorBase: the SAME shape again for `blog-author-base` (`/author`) — found while auditing every
// `pageHref()` in the term-archive family for R4-P1-1, not named by the round-4 review itself.
// Smaller blast radius than categoryBase/tagBase (nothing links TO an author archive the way
// tagHref links every tag/category chip site-wide — grepped: pages/author/[slug]/*.astro are its
// only two readers), but the shape — a site-level base feeding a pager `<a href>` — is identical.
export function authorBase(meta) {
  const raw = withoutTrailingSlashes(String((meta && meta['blog-author-base']) || '/author'));
  return safeHref(raw) ?? '/author';
}

// blog tenancy — whether a site HAS a blog, and whose name is on it. Lives in its own module
// (blog-tenancy.mjs) with no `@sitetile` import so plain `node` can test it; re-exported here
// so every call site keeps importing from blog.mjs. See that file for why it exists: the blog's
// defaults were once the vendor's own identity, and tenants inherited it.
export { blogInstalled, feedTitle, feedDescription } from './blog-tenancy.mjs';

// tagSlugMap: parse the `blog-tag-slugs: Name=slug | Name2=slug2` config into { name → slug }.
// A tag's DISPLAY name lives on the post; its URL uses WP's slug (English-slug tags like
// a CJK display name with an English slug needs an entry; a tag whose slug equals its name does
// not). The WP `/tag/`
// archive route uses this to emit source-faithful `/tag/<slug>/` URLs. Exported (not a route-local
// helper) because Astro's getStaticPaths runs in an isolated scope that only sees imports.
export function tagSlugMap(meta) {
  // The site's own entries, plus each merged case group's lowercase slug (tagCase; a merged group
  // never has an entry of its own, so the two never overlap).
  return Object.assign(tagSlugEntries(meta), tagCase(meta).slugs);
}
function tagSlugEntries(meta) {
  const raw = String((meta && meta['blog-tag-slugs']) || '').trim();
  // Tag names are user data, including Object.prototype keys such as __proto__.
  const out = Object.create(null);
  if (!raw) return out;
  for (const part of raw.split('|')) {
    const i = part.lastIndexOf('=');
    if (i < 0) continue;
    const name = part.slice(0, i).trim(), slug = part.slice(i + 1).trim();
    if (name && slug) out[name] = slug;
  }
  return out;
}

// kvMap: parse a `key=value | key2=value2` meta line into { key: value }. Used by the category /
// author archives to map a WP slug → its display name (blog-category-names / blog-author-names),
// so /category/<wp-slug>/ can show its real display heading. lastIndexOf('=') so values may contain '='.
export function kvMap(val) {
  const out = Object.create(null);
  for (const part of String(val || '').split('|')) {
    const i = part.lastIndexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
    if (k && v) out[k] = v;
  }
  return out;
}

// tagHref: where a tag name links. When the WP-style archives are on (`blog-tag-routes`), tag
// clouds/chips link to the real `/tag/<slug>/` server page (source-faithful, and consistent with
// links elsewhere); otherwise they fall back to the `?tag=` client-side filter on the blog index
// (the pre-archive behaviour — a site with no /tag/ pages is unchanged).
export function tagHref(meta, tag, slugMap, catSet) {
  // Locale-scope every route this function can emit — '' on the default locale (byte-identical to
  // before). Safe by construction, not by a second existence check: `tag` is always drawn from a
  // POST in the same locale-scoped corpus (`posts`/`listed`) that `catSet` and this locale's own
  // /tag /category route files were built from, so a slug reachable here was necessarily routed
  // for THIS locale too — see localizeArchiveHref's header for the fuller "link helper" reasoning.
  const urlLoc = localeUrlPrefix(meta);
  // A tag that IS a real category slug goes to its category archive. On sites where per-post
  // `categories:` is the only axis (tags fall back to it — see parsePost), the /category/<slug>/
  // page is the destination the source itself published; sending those chips to the ?tag= filter
  // instead would be a worse answer than the one already on disk. Gated on catSet so it can only
  // fire for slugs that really got a route emitted — same "never link a page that isn't there"
  // rule blogCategories() follows with its empty hrefs.
  if (catSet && catSet.has(tag)) {
    return `${urlLoc}${categoryBase(meta)}/${tag}/`;
  }
  const on = meta && meta['blog-tag-routes'] != null && String(meta['blog-tag-routes']) !== 'false';
  if (on) {
    const map = slugMap || tagSlugMap(meta);
    const slug = (Object.hasOwn(map, tag) && map[tag]) || tag;
    return `${urlLoc}${tagBase(meta)}/${slug}/`;
  }
  // Blogger's /search/label/<tag> route is not locale-scoped (a separate, older capability this
  // feature doesn't touch) — left exactly as it always was.
  const label = meta && meta['blog-label-routes'] != null && String(meta['blog-label-routes']) !== 'false';
  if (label) return `/search/label/${tag}/`;
  // blogBase(meta) is ALREADY locale-prefixed on a locale's own meta (metaL sets `blog-path` to
  // `/${url}${base}` — see localeBlogCorpora below), so this branch needs no urlLoc of its own.
  // indexUrl, not blogBase: on a root-mounted blog blogBase is '', and a bare `?tag=` resolves
  // against the page it is on (a post's own URL) — the month-archive links' bug. Every other mount
  // is the same string.
  return `${indexUrl(meta)}?tag=${encodeURIComponent(tag)}`;
}

// routedCategories: the set of category slugs that /category/<slug>/ really emitted a page for —
// i.e. `blog-category-routes` is on AND the slug occurs in the corpus. Exactly the condition
// category/[slug]/index.astro's getStaticPaths uses, kept in one place so a chip can't link to a
// category page that route decided not to build. Empty Set when the routes are off.
export function routedCategories(posts, meta) {
  const on = meta && meta['blog-category-routes'] != null && String(meta['blog-category-routes']) !== 'false';
  if (!on) return new Set();
  // Belt and braces: the callers pass the listed corpus, but this is the function that decides
  // whether a tag chip becomes an <a>, and a chip pointing at a route getStaticPaths never emitted
  // is a dead link on a live page. Re-checking here costs nothing and cannot be forgotten.
  const hidden = unlistedCategories(meta);
  const out = new Set();
  for (const p of posts || []) for (const c of (p.categories || [])) if (c && !hidden.has(c)) out.add(c);
  return out;
}

// routedTags: the set of tag SLUGS (post-slugMap, matching tag/[slug]/index.astro's own
// getStaticPaths) that /tag/<slug>/ really emitted a page for. Mirrors routedCategories — kept
// separate because tags and categories are DISTINCT axes (a post's tags fall back to its
// categories only when it sets no `tags:` of its own — see parsePost) and gate on different meta
// flags (`blog-tag-routes` vs `blog-category-routes`). Empty Set when the routes are off, exactly
// like routedCategories.
export function routedTags(posts, meta) {
  const on = meta && meta['blog-tag-routes'] != null && String(meta['blog-tag-routes']) !== 'false';
  if (!on) return new Set();
  const hidden = unlistedCategories(meta);
  const slugMap = tagSlugMap(meta);
  const out = new Set();
  for (const p of posts || []) {
    if ((p.categories || []).some((c) => hidden.has(c))) continue;
    for (const t of p.tags || []) if (t) out.add(slugMap[t] || t);
  }
  return out;
}

// postUrl: the source-faithful URL for one post. Priority:
//   ① post.permalink — a frontmatter per-post override (safety net for odd source URLs)
//   ② the `blog-url-pattern` expanded from the post's date/slug/id/category/author
// The DEFAULT pattern is `${blogBase(meta)}/%postname%`, so with no meta configured it
// expands to `/devlog/<slug>` — byte-identical to the old hardcoded template literal.
// WP permalink tags: %year% %monthnum% %day% %hour% %postname% %post_id% %category%
// %author%. month/day/hour zero-pad to 2 digits; %post_id% falls back to the numeric part
// of a `p-<n>` slug else the slug; %category% to the first tag else ''. Empty tokens
// collapse their path segment (no `//`); a literal trailing slash in the pattern survives.
export function toPath(u) {
  // URL string ('/devlog/slug', '/devlog', '/') → the [...path] rest-param: same path with
  // leading/trailing slashes stripped, '' → undefined (site root → index.html). Exported (not a
  // frontmatter const) so it's reliably in getStaticPaths scope. CJK + multi-segment pass verbatim.
  const s = withoutTrailingSlashes(String(u == null ? '' : u).replace(/^\/+/, ''));
  return s === '' ? undefined : s;
}

// round 5 (R4-P1-1): this function used to return `post.permalink` and the expanded
// `blog-url-pattern` VERBATIM — both are documented author-controlled frontmatter fields (a
// per-post override and a site-level routing template, respectively), and this is the ONE
// function every consumer builds a post's URL through (the blog index, both term archives, every
// post's own page for its prev/next nav, "Keep reading"/"Recent posts", rss.xml, sitemap.xml, and
// the archive island's client corpus), so an unvalidated destination here reached all of them —
// and, via getStaticPaths' `toPath(postUrl(...))`, could even name the BUILD DIRECTORY for the
// post's own page. Gated at the return (once), the same policy every other destination in this
// renderer already uses: `safeHref` on the FINAL, already-templated URL — not on the pattern
// before substitution, since the pattern's tokens (`%postname%` etc.) are inert path text and the
// scheme, if any, lives in the pattern's own literal prefix either way. A disallowed permalink
// falls through to the normal pattern-based URL (same as no permalink at all); a disallowed
// pattern (or `blog-path`, via the already-gated blogBase()) falls through to `canonical` — the
// historic `${base}/<slug>` default, i.e. exactly what this post's URL would be with nothing
// configured. `safeHref` records the drop itself (isSafeHref → recordDrop); nothing here needs to.
export function postUrl(post, meta) {
  const p = post || {};
  const base = blogBase(meta);
  const canonical = `${base}/${p.slug || ''}`.replace(/\/{2,}/g, '/');
  if (p.permalink) {
    const ok = safeHref(String(p.permalink));
    if (ok != null) return ok;
  }
  const pattern = (meta && meta['blog-url-pattern'] != null && String(meta['blog-url-pattern']).trim())
    || `${base}/%postname%`;
  // Published URLs use the original text, even when it cannot supply a valid archive day.
  const dm = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(String(p.date || ''));
  const hm = /[T ](\d{1,2}):/.exec(String(p.date || ''));
  const year = dm ? dm[1] : '';
  const month = dm ? dm[2].padStart(2, '0') : '';
  const day = dm ? dm[3].padStart(2, '0') : '';
  const hour = hm ? hm[1].padStart(2, '0') : '';
  const slug = p.slug || '';
  const idM = /^p-(\d+)$/.exec(slug);
  const postId = idM ? idM[1] : slug;
  // As written: a post's URL never moves because its tags merged by case (tagCase).
  const category = (p.tagsAsWritten || p.tags || [])[0] || '';
  const author = p.author || '';
  const url = pattern
    .replace(/%year%/g, year)
    .replace(/%monthnum%/g, month)
    .replace(/%day%/g, day)
    .replace(/%hour%/g, hour)
    .replace(/%postname%/g, () => slug)
    .replace(/%post_id%/g, () => postId)
    .replace(/%category%/g, () => category)
    .replace(/%author%/g, () => author)
    // collapse any `//` left by an empty token; a real trailing slash survives (single /).
    .replace(/\/{2,}/g, '/');
  return safeHref(url) ?? canonical;
}

// #31: a SAFE absolute permalink (`https://old-site.example/2019/01/my-post/` — the documented
// migration case, a post that is still canonical where it used to live) passes postUrl()'s gate
// verbatim, which is right for a LINK and wrong for everything that treated the result as a path
// on this site: getStaticPaths turned it into the route `https:/old-site.example/…`, which Astro
// then could not match (NoMatchingStaticPathFound — the whole build failed), and the sitemap and
// feed wrote `origin + permalink`, two URLs glued into one invalid one. Such a post is an
// EXTERNAL CANONICAL: it is listed and linked like any other, but it has no page here, the sitemap
// (same-host URLs only, by the protocol) leaves it out, and the feed links to it as written.
//
// "External" is anything that does not resolve against this site's own path space: a value with
// a scheme, or a network-path reference (`//host/…`, and `/\host/…`, which a browser resolves the
// same way — the same normalisation isSafeInternalPath applies). Tab/LF/CR are stripped first
// because a URL parser drops them before it resolves anything.
export function isExternalUrl(u) {
  const s = String(u == null ? '' : u).replace(/[\u0009\u000a\u000d]/g, '').replace(/\\/g, '/').trimStart();
  return /^[a-z][a-z0-9+.-]*:/i.test(s) || s.startsWith('//');
}

// Whether this post gets a page of its own on this site — false exactly when postUrl() points
// off it. Every caller that turns a post into a ROUTE or a same-site URL asks this first.
export function postHasPage(post, meta) {
  return !isExternalUrl(postUrl(post, meta));
}

// An absolute URL for a post-or-site url in a document that needs one (rss.xml): a path is
// resolved against the site origin, an external url is already absolute and is used as written.
export function absoluteUrl(origin, u) {
  return isExternalUrl(u) ? String(u) : `${origin || ''}${u}`;
}

// indexUrl: the blog index URL for page `n`. Page 1 = the base itself (root '' → '/');
// page 2+ = `${base}/page/<n>`. With the default base this yields `/devlog` and
// `/devlog/page/<n>` — byte-identical to the old inline pageHref.
export function indexUrl(meta, n = 1) {
  const base = blogBase(meta);
  return Number(n) <= 1 ? (base || '/') : `${base}/page/${n}`;
}

// The mount belongs to the site. A translated root blog has a nonempty URL prefix,
// but its home file can still supply only a description.
export function blogIndexHead(own, rootMount) {
  if (noindexFlag(own.meta.noindex)) return null;
  const title = String(own.title || '');
  const description = String(own.meta.description || '');
  return {
    title: rootMount || isPlaceholderSiteTitle(title) || !title.trim() ? '' : title,
    description: description.trim() ? description : '',
  };
}

// homePagingForwards: WordPress pages a posts-on-front home at /page/<n>/. A site that arrived from
// WordPress and now keeps its blog under a `blog-path` still has those addresses out in the world —
// search results, bookmarks, other sites' "older posts" links — and every one of them answered 404.
// OPT-IN via `blog-home-paging-redirects` (present and not "false", the `blog-date-routes` rule):
// /page/<n> for n = 2..totalPages forwards to the blog's own page <n> (indexUrl, the pager's own
// href, plus the trailing slash its page's own canonical carries — the directory form the build
// writes, so the forward lands on that URL with no second hop). The range is the pager's: WordPress never links /page/1/ (it 301s that to the home), and a
// number past the blog's last page has no page to forward to. Nothing at all when the blog is
// root-mounted — its pager already IS /page/<n> — and nothing for a path `claimed(path)` says
// another route already owns: a real page there wins, a forward never displaces it.
// Returns [{ path, to }] with `path` in catch-all param form ('page/2').
export function homePagingForwards(meta, totalPages, claimed = () => false) {
  const on = meta && meta['blog-home-paging-redirects'] != null && String(meta['blog-home-paging-redirects']) !== 'false';
  if (!on || blogBase(meta) === '') return [];
  const out = [];
  for (let n = 2; n <= Number(totalPages); n++) {
    const path = `page/${n}`;
    if (!claimed(path)) out.push({ path, to: `${indexUrl(meta, n)}/` });
  }
  return out;
}

// localeBlogCorpora: for each NON-DEFAULT configured locale that actually has translated posts
// (`ir/posts/<url-locale>/<slug>.md`, staged by the runner into `blog/<url-locale>/<slug>.md`),
// the locale-scoped { locale, url, meta, posts, listed } a caller needs to build that locale's own
// blog routes — index/pager/posts (pages/[...path].astro), and now the category/tag archives
// (pages/[...loc]/category|tag/[slug]/…) and the sitemap. Factored out of what was, until this
// feature, a block inlined once in pages/[...path].astro — a second hand-copy of this resolution
// is exactly how the base/locale drift this file's own `localizeArchiveHref` was written to fix
// would happen again, one file later.
//   contentFiles     — import.meta.glob('…/content/**/*.md', {query:'?raw', import:'default', eager:true})
//                       (for each locale's own content/<loc>/_site.md chrome override)
//   blogLocaleFiles  — import.meta.glob('…/blog/*/*.md', {query:'?raw', import:'default', eager:true})
//                       (ONE static glob, one level deep — import.meta.glob needs a literal;
//                       partitioned per locale in JS below)
//   meta             — the site's DEFAULT meta (siteMeta())
//   basePosts        — the DEFAULT locale's FULL post corpus (allPosts on blog/*.md) — for the
//                       category-inheritance-by-slug rule: a translated post carries no
//                       `categories:` of its own (measured live: 0 of 585 translated posts do),
//                       so taxonomy is inherited from the base post with the same slug, or else
//                       from an unlisted one with the same file name or address.
// A locale with zero translated posts contributes nothing — no empty locale index, no dangling
// hreflang, no locale category/tag archive with nothing in it.
export function localeBlogCorpora(contentFiles, blogLocaleFiles, meta, basePosts) {
  const blogLocales = parseLocales(meta && meta.locales, localesSourceOf(meta));
  const defaultBlogLocale = defaultLocaleOf(blogLocales);
  const baseBySlug = new Map((basePosts || []).map((p) => [p.slug, p]));
  const out = [];
  for (const L of blogLocales) {
    if (L === defaultBlogLocale) continue;                        // default locale handled by the caller
    const url = toUrlLocale(L);
    const sub = {};
    for (const [path, raw] of Object.entries(blogLocaleFiles || {})) {
      const m = path.match(/\/blog\/([^/]+)\/([^/]+)\.md$/);
      if (m && m[1] === url) sub[path] = raw;
    }
    if (!Object.keys(sub).length) continue;                       // no translated posts for this locale
    const base = blogBase(meta);
    const pat = (meta['blog-url-pattern'] != null && String(meta['blog-url-pattern']).trim()) || `${base}/%postname%`;
    const metaL = {
      ...meta,
      ...(loadSite(contentFiles, `${url}/x`) || {}),              // content/<loc>/_site.md chrome if any
      lang: L,                                                    // DATA code → SiteLayout toBcp47 → <html lang>
      'blog-path': `/${url}${base}`,
      'blog-url-pattern': `/${url}${pat}`,
      [LOCALE_VIEW]: true,                                        // the route context blogViewLang reads (see there)
    };
    // Categories come from the post with the same slug. Without one, an unlisted post still passes its
    // own on, by file name or address too: they are what keeps its translation out of the lists.
    const hidden = unlistedCategories(metaL);
    const unlistedPost = translatedFrom(basePosts, meta, (post) => (post.categories || []).some((c) => hidden.has(c)), 'unlisted');
    const postsL = withPostAudience(allPosts(sub).map((p) => {
      if (p.categories && p.categories.length) return p;
      const categories = baseBySlug.get(p.slug)?.categories || unlistedPost(p, metaL, url)?.categories || [];
      return categories.length ? { ...p, categories } : p;
    }), metaL, url, basePosts, meta);
    const listedL = listedPosts(postsL, metaL);
    out.push({ locale: L, url, meta: metaL, posts: postsL, listed: listedL });
  }
  return out;
}

// blogSwitchLocales: for a blog index / pager / post url, the locales (DATA codes, in `locales`
// order) whose own build emits that SAME url under their own prefix — the answer to "which other
// editions of this page exist", for the route that is about to render it.
//
// 🩸 2026-10-11. The language banner offers only locales a page exists in, and SiteLayout measures
// that from content files. A blog route has none, so it measured as existing nowhere else: the
// banner left /devlog/ while /zh-tw/devlog/ was being built by the same getStaticPaths. Same shape
// as alternateArchiveLocales above — only the route knows what it builds, so the route says.
//
// The pairing is the URL, on purpose. The banner switches by swapping the locale prefix on the
// current path, so the only honest "it exists" is "that locale builds this path". A translation is
// a file at blog/<loc>/<same slug>.md (localeBlogCorpora), and a locale's urls are the base
// pattern with /<loc> in front — so the same slug normally lands on the same path, and whenever it
// does not (a dated pattern and a re-dated translation, a `permalink:` of its own, an external
// canonical with no page here), the two are not offered to each other.
//
// Computed from each corpus as a whole, never from the paths one build happens to emit: an
// incremental build (REEF_ONLY_POSTS) renders a subset and takes the rest from the previous
// deployment, where they still exist.
//   meta      — the site's DEFAULT meta (siteMeta())
//   basePosts — the default locale's FULL corpus (unlisted posts keep their page, so they count)
//   corpora   — localeBlogCorpora()'s result
// Returns at(url, urlLocale = '') — `urlLocale` is the prefix the asking page lives under.
export function blogSwitchLocales(meta, basePosts, corpora) {
  const locales = parseLocales(meta && meta.locales, localesSourceOf(meta));
  const bare = (u) => withoutTrailingSlashes(String(u == null ? '' : u).replace(/^\/+/, ''));
  // a url → its path with the locale prefix removed; null when it is not under that prefix at all.
  const keyOf = (u, urlLocale) => {
    const k = bare(u);
    if (!urlLocale) return k;
    if (k === urlLocale) return '';
    return k.startsWith(`${urlLocale}/`) ? k.slice(urlLocale.length + 1) : null;
  };
  const builtIn = new Map();   // key → Set<DATA locale>
  const walk = (L, m, posts, listed, urlLocale) => {
    const add = (u) => {
      const k = keyOf(u, urlLocale);
      if (k == null) return;
      if (!builtIn.has(k)) builtIn.set(k, new Set());
      builtIn.get(k).add(L);
    };
    add(indexUrl(m, 1));
    const size = Number(m && m['blog-page-size']) || 0;
    const pages = size ? (Math.ceil((listed || []).length / size) || 1) : 1;
    for (let n = 2; n <= pages; n++) add(indexUrl(m, n));
    for (const p of posts || []) if (postHasPage(p, m)) add(postUrl(p, m));
  };
  const defaultLocale = defaultLocaleOf(locales);
  if (defaultLocale) walk(defaultLocale, meta, basePosts, listedPosts(basePosts || [], meta), '');
  for (const c of corpora || []) walk(c.locale, c.meta, c.posts, c.listed, c.url);
  return (url, urlLocale = '') => {
    const k = keyOf(url, urlLocale);
    const hit = k == null ? null : builtIn.get(k);
    return hit ? locales.filter((l) => hit.has(l)) : [];
  };
}

// localeBuilds: does the locale at `/<urlLocale>` build its own page at this unprefixed path? What an
// author's link in a translated page asks (lingo/locale.mjs → localeLinkPrefix) about every page the
// blog generates: the index, its pages and the posts by blogSwitchLocales' answer (`switchable`), the
// category and tag archives by the sets their routes are emitted from. Content pages are not asked here.
export function localeBuilds(corpora, switchable) {
  const byUrl = new Map((corpora || []).map((c) => [c.url, { ...c, cats: routedCategories(c.listed, c.meta), tags: routedTags(c.listed, c.meta) }]));
  return (path, urlLocale) => {
    const c = byUrl.get(urlLocale);
    if (!c) return false;
    // The archives are file routes, written under /category and /tag whatever `blog-category-base`
    // and `blog-tag-base` say, so the literal paths are what is asked here, not the two settings.
    return switchable(path).includes(c.locale)
      || c.cats.has(termHrefSlug(path, '/category')) || c.tags.has(termHrefSlug(path, '/tag'));
  };
}

// unlistedAt: is the page that the locale at `/<urlLocale>` builds at this unprefixed path an unlisted
// post? A list of posts on a translated page asks before it links a post's translation.
export function unlistedAt(corpora) {
  const at = (u) => toPath(u) || '';
  const byUrl = new Map((corpora || []).map((c) => {
    const listed = new Set(c.listed);
    return [c.url, new Set(c.posts.filter((p) => !listed.has(p)).map((p) => at(postUrl(p, c.meta))))];
  }));
  return (path, urlLocale) => !!byUrl.get(urlLocale)?.has(at(`/${urlLocale}${path}`));
}

// blogAlternates: the hreflang set of a blog index / pager / post — the route's own measurement
// (blogSwitchLocales' answer, handed down as `bannerLocales`), or '' for "advertise nothing" so the
// layout falls to its content-file measurement, which finds none for a generated route.
// reef#1910 item 5. A url that exists in ONE language has no alternate to name, so fewer
// than two is nothing — the same bar the language banner uses to draw at all.
export function blogAlternates(bannerLocales) {
  return Array.isArray(bannerLocales) && bannerLocales.length >= 2 ? bannerLocales : '';
}

// termLocaleMap: everything a category/tag archive route (base OR locale) needs to compute its own
// hreflang — the per-locale "which slugs does THIS locale route" map (`mapByUrl`, keyed '' for the
// default locale and '<url-locale>' for each translated one), a `urlToLocale` lookup back to DATA
// codes (what alternateArchiveLocales needs), and the resolved `corpora` (localeBlogCorpora's own
// result) so the caller doesn't fetch it twice. `kind` picks routedCategories or routedTags — the
// two term axes gate on different meta flags and read different post fields, so the map itself
// must be built per-kind (a category archive's hreflang must never consult the tag-routed set).
export function termLocaleMap(kind, contentFiles, blogLocaleFiles, meta, basePosts, baseListed) {
  const routed = kind === 'tag' ? routedTags : routedCategories;
  const defaultLocale = defaultLocaleOf(meta && meta.locales);
  const corpora = localeBlogCorpora(contentFiles, blogLocaleFiles, meta, basePosts);
  const mapByUrl = { '': routed(baseListed, meta) };
  const urlToData = { '': defaultLocale };
  for (const c of corpora) { mapByUrl[c.url] = routed(c.listed, c.meta); urlToData[c.url] = c.locale; }
  return { defaultLocale, mapByUrl, urlToLocale: (url) => urlToData[url] || defaultLocale, corpora };
}

// searchIndex: the lean, all-in-one JSON payload the blog-search AND blog-archive islands
// fetch ONCE (lazily). One post → { t:title, u:url, g:tags, d:date, i:image, iw/ih:its size when known } — short keys
// keep the corpus small over the wire. `i` (the featured-image URL, '' when none) lets the
// blog-archive island's ?tag=/?ym= filtered listing render the SAME image-card the server
// renders for the recent set (the archive spans the FULL corpus, not the ~10 posts in the
// page DOM, so it can't reuse those nodes — it rebuilds from this index). When
// `blog-search-body: true` is set, each entry also carries `e` = an excerpt slice (the parsed
// excerptText capped to `blog-search-excerpt-chars`, default 80, at most 300 because a visitor who
// searches downloads every row) so the body is searchable AND
// the archive cards can show an excerpt — a bigger payload, hence opt-in. `u` is built from the
// site's `blog-path` base (default /devlog), matching how the index/label pages link a post, so
// a hit navigates to the real post URL. Single source: the search-index.json endpoint, the
// /search page, and the archive island all call this — they can't drift.
export function searchIndex(posts, meta) {
  const withBody = meta != null && meta['blog-search-body'] != null && String(meta['blog-search-body']).trim() === 'true';
  const bodyChars = Number(meta && meta['blog-search-excerpt-chars']) > 0 ? Math.min(Number(meta['blog-search-excerpt-chars']), 300) : 80;
  return (posts || []).map((post) => {
    // This file is served to anyone who asks for it, so `e` is built from the public-facing post.
    const p = publicFacing(post);
    const row = { t: p.title, u: postUrl(p, meta), g: p.tags || [], d: isoDay(p.date), i: p.image || '' };
    if (withBody) row.e = String(p.excerptText || '').slice(0, bodyChars);
    // `iw`/`ih`: the featured image's intrinsic size, only when the build read it (allPosts), so
    // the archive island's cards reserve the same box the server's do. Absent, never guessed.
    if (p.imageWidth && p.imageHeight) { row.iw = p.imageWidth; row.ih = p.imageHeight; }
    return row;
  });
}

export { fmStr };
