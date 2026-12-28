// A Card in several languages: one file per language (tile#304). Pure, node-testable, no store.
//
// The main file IS the Card. Its frontmatter lists the languages there are (`locales: [en-US, ja-JP]`),
// and each listed language other than the main file's own may have a file of its own beside it. This
// module holds every rule about those files that is not storage or HTTP: what a language tag is, which
// listed language a visitor gets, which frontmatter keys a language file may carry, and how a language
// file is put together with the main file to make the page that is served.
//
// 🔴 ONE FILE PER LANGUAGE, NEVER SEVERAL LANGUAGES INSIDE ONE FILE, AND NEVER A LOCALE IN THE PATH.
// A Card has one address. The language is chosen by `?lang=` or by the visitor's Accept-Language, and a
// choice that cannot be honoured is the main file — never a 404 because of language.
//
// 🔴 A LANGUAGE FILE NEVER CHANGES WHAT THE CARD IS. It is a complete card file in the same grammar and
// is rendered as it is when chosen; keeping its tiles in step with the main file's is the writer's job
// (an agent or an editor), and the engine does not compare structures. But everything the frontmatter
// decides for the WHOLE Card (its look, its views, its default back, the claim, the language list) is
// read from the main file, always. A language file may carry only the per-language keys below; any
// other key is refused when the file is written and ignored when it is read.

import { parseCard, serializeCard } from './card-core.js';
import { CLAIM_KEYS } from './claim.mjs';

/** the frontmatter key, in the MAIN file, that lists the Card's languages */
export const LOCALES_KEY = 'locales';

/**
 * An engine safety limit, not a product limit: `locales:` lists at most this many tags (the main file's
 * own language included), so a Card has at most this many language files. Each file obeys the per-card
 * byte ceiling on its own (CARD_MAX_BYTES); there is no separate total.
 */
export const MAX_LOCALES = 12;

/**
 * The frontmatter keys a language file may carry. These are the owner's words about the Card that are
 * not tiles: its name, and the file's own language. Everything else in a frontmatter fence is decided
 * for the whole Card by the main file — see WHOLE_CARD_KEYS and the table in GRAMMAR.md.
 *   title  per language: the Card's name in that language. Absent: the main file's title.
 *   lang   per language: must be the tag the file is stored under. Absent: that tag.
 */
export const PER_LANGUAGE_KEYS = Object.freeze(['title', 'lang']);

/**
 * Every OTHER frontmatter key the engine, the deck or the editor reads, each decided by the main file for
 * the whole Card (ai-ops-card.test.mjs holds this list equal to CARD_SETTINGS plus the claim and
 * `locales:`). A key that is in neither list is not read by anything in this repository; a language file
 * may not carry it either, because a repository that vendors the engine may read it for the whole Card.
 */
export const WHOLE_CARD_KEYS = Object.freeze([
  // the look: one Card looks one way in every language
  'accent', 'theme', 'header', 'icons', 'backdrop', 'backdrop-dim', 'arrows', 'radius',
  // the structure a visitor navigates (w3/deck-page.mjs DECK_KEYS)
  'views', 'view', 'back',
  // the footer and the page's own metadata: the same Card, the same year, the same opt-ins
  'since', 'generator', 'powered-by',
  // identity: which handle this file is (claim.mjs reads either spelling), and which languages exist
  ...CLAIM_KEYS, LOCALES_KEY,
]);

/**
 * The whole-Cards keys the page reads from the frontmatter fence and nowhere else: the deck's
 * (w3/deck-page.mjs DECK_KEYS, read by `frontOf`; languages.test.mjs holds the two lists equal). Every other
 * look key is read by the page wherever its line is in the file (card-worker `frontmatter`).
 */
export const FENCE_ONLY_KEYS = Object.freeze(['views', 'view', 'back']);

// ── language tags ────────────────────────────────────────────────────────────────────────────────

/** the syntax the renderer accepts for `<html lang>` (card-render.mjs), here as the whole rule */
const TAG_SHAPE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;
/** RFC 5646 §4.4.1 asks implementations to support at least 35 characters; nothing longer is a tag here */
const TAG_MAX = 35;

/**
 * normaliseTag: a tag as written → its canonical spelling, or null when it is not one this engine takes.
 *   · `_` is read as `-` (a query string is typed by people);
 *   · the shape is the renderer's own (letters, then 2–8 letter/digit subtags): so no wildcard, no
 *     extension or private-use singleton (`-u-`, `-x-`), nothing over 35 characters;
 *   · case is RFC 5646's convention: language lower, a 4-letter script Title, a 2-letter region upper,
 *     anything else lower. `ZH-hant-tw` → `zh-Hant-TW`.
 * Nothing is aliased: `zh-TW` and `zh-Hant-TW` are two tags (matchTag decides how near they are).
 */
export function normaliseTag(tag) {
  if (typeof tag !== 'string') return null;
  const t = tag.trim().replace(/_/g, '-');
  if (!t || t.length > TAG_MAX || !TAG_SHAPE.test(t)) return null;
  return t.split('-').map((s, i) => {
    if (i === 0) return s.toLowerCase();
    if (/^[A-Za-z]{4}$/.test(s)) return s[0].toUpperCase() + s.slice(1).toLowerCase();
    if (/^[A-Za-z]{2}$/.test(s)) return s.toUpperCase();
    return s.toLowerCase();
  }).join('-');
}

const primaryOf = (tag) => tag.split('-')[0];
/**
 * the script a tag names or (for Chinese only) implies by its region, or null when it says nothing.
 * Chinese is the one language here whose written form splits by script in a way readers care about;
 * a reader of `zh-CN` is not served `zh-TW` merely because both say `zh`.
 */
const HANT_REGIONS = new Set(['TW', 'HK', 'MO']);
const HANS_REGIONS = new Set(['CN', 'SG', 'MY']);
function scriptOf(tag) {
  const parts = tag.split('-');
  const script = parts.slice(1).find((s) => /^[A-Z][a-z]{3}$/.test(s));
  if (script) return script;
  if (parts[0] !== 'zh') return null;
  const region = parts.slice(1).find((s) => /^[A-Z]{2}$/.test(s));
  if (region && HANT_REGIONS.has(region)) return 'Hant';
  if (region && HANS_REGIONS.has(region)) return 'Hans';
  return null;
}

/**
 * matchTag: (a requested tag, the candidates in order) → the candidate it is served, or null.
 * The request is normalised first; a malformed one matches nothing. Then, in order:
 *   1. exact                      `ja-JP` → `ja-JP`
 *   2. lookup (RFC 4647 §3.4)     drop the last subtag until something matches: `zh-Hant-TW` → `zh-Hant` → `zh`
 *   3. same language              the first candidate with the request's primary language, unless both
 *                                 name (or, for Chinese, imply) a script and the scripts differ:
 *                                 `en-GB` → `en-US`; `zh-CN` never → `zh-TW`
 * Candidates are compared in their normalised spelling.
 */
export function matchTag(requested, candidates) {
  const want = normaliseTag(requested);
  if (!want) return null;
  const list = (candidates || []).map(normaliseTag).filter(Boolean);
  if (list.includes(want)) return want;
  const parts = want.split('-');
  for (let n = parts.length - 1; n >= 1; n--) {
    const shorter = parts.slice(0, n).join('-');
    if (list.includes(shorter)) return shorter;
  }
  const lang = primaryOf(want), script = scriptOf(want);
  for (const c of list) {
    if (primaryOf(c) !== lang) continue;
    const s = scriptOf(c);
    if (script && s && s !== script) continue;
    return c;
  }
  return null;
}

// ── the frontmatter fence ────────────────────────────────────────────────────────────────────────

const FENCE = /^---\n([\s\S]*?)\n---(?:\n|$)/;
const LINE_KEY = /^([\w-]+):\s*(.*)$/;

/** the fence's lines and the text after it, or no fence */
function splitFence(md) {
  // every line ending the board parser takes (tugtile/board-core.js parseFile): a file saved with bare CRs is stored with LFs
  const text = String(md ?? '').replace(/\r\n?/g, '\n');
  const f = FENCE.exec(text);
  if (!f) return { lines: null, rest: text };
  return { lines: f[1].split('\n'), rest: text.slice(f[0].length) };
}

/**
 * Every line of a language file as its readers see them. U+2028 and U+2029 end a line for a regular
 * expression's `^` and `$`, which is how the Worker's frontmatter reader finds a `key:` line, and how a
 * main file's `title:` is read (up to the separator). A language file is read the same way here, so the
 * scan for keys sees every line that reader can see, and a title ends where a main file's would.
 */
const LINE_END = /[\n\u2028\u2029]/;
const linesOf = (lines) => (lines || []).flatMap((l) => l.split(LINE_END));

/** the value of `key` in the fence (matched outer quotes removed), or '' */
function fenceValue(lines, key) {
  for (const l of lines || []) {
    const m = LINE_KEY.exec(l);
    if (m && m[1] === key) { const v = m[2].trim(); return /^(['"]).*\1$/.test(v) ? v.slice(1, -1).trim() : v; }
  }
  return '';
}

/** the keys written in a file's frontmatter fence, in order */
export function fenceKeys(md) {
  return (splitFence(md).lines || []).map((l) => LINE_KEY.exec(l)).filter(Boolean).map((m) => m[1]);
}

/**
 * readLocales: the main file → `{ tags, invalid, raw }`. `tags` are the listed languages, normalised,
 * deduplicated, in the order written; `invalid` the entries that are not tags; `raw` whether the line is
 * there at all. The value is a YAML flow list or a plain list: `[en-US, ja-JP]`, `en-US ja-JP`,
 * `en-US, ja-JP` (quotes around an entry are allowed).
 */
export function readLocales(md) {
  const { lines } = splitFence(md);
  const present = (lines || []).some((l) => (LINE_KEY.exec(l) || [])[1] === LOCALES_KEY);
  if (!present) return { tags: [], invalid: [], raw: false };
  const v = fenceValue(lines, LOCALES_KEY).replace(/^\[|\]$/g, '');
  const tags = [], invalid = [];
  for (const entry of v.split(/[\s,]+/).map((e) => e.replace(/^(['"])(.*)\1$/, '$2')).filter(Boolean)) {
    const t = normaliseTag(entry);
    if (!t) invalid.push(entry);
    else if (!tags.includes(t)) tags.push(t);
  }
  return { tags, invalid, raw: true };
}

/** the main file's own language (`lang:`), normalised, or null */
export const mainLangOf = (md) => normaliseTag(fenceValue(splitFence(md).lines, 'lang'));

/**
 * languagesOf: the main file → what the engine reads about its languages.
 *   listed    the tags in `locales:` (the cap applied: entries past MAX_LOCALES are not candidates)
 *   main      the main file's own `lang:`, or null
 *   files     the listed tags that may have a file: every listed tag except the main file's own
 * A Card with no `locales:` line answers `{ listed: [], main, files: [] }`, and nothing about it changes.
 */
export function languagesOf(md) {
  const listed = readLocales(md).tags.slice(0, MAX_LOCALES);
  const main = mainLangOf(md);
  return { listed, main, files: listed.filter((t) => t !== main) };
}

/**
 * localesRefusal: a main file about to be saved → null, or the refusal its `locales:` line earns.
 *   cards_locales_invalid    an entry is not a language tag (`entries` names them)
 *   cards_locales_too_many   more than MAX_LOCALES distinct tags
 *   cards_locales_no_lang    it lists languages, and the file has no `lang:` that is a tag: the main file's
 *                            language would have no name, so no visitor could ask for it, no page could
 *                            link back to it, and its own words would follow each visitor's browser
 * A main file without `locales:` is never refused here.
 */
export function localesRefusal(md) {
  const { tags, invalid, raw } = readLocales(md);
  if (!raw) return null;
  if (invalid.length) {
    return { error: 'cards_locales_invalid', entries: invalid,
      why: `\`locales:\` lists ${invalid.map((e) => JSON.stringify(e)).join(', ')}, which ${invalid.length === 1 ? 'is not a language tag' : 'are not language tags'} (such as en-US or ja-JP). Nothing was saved.` };
  }
  if (tags.length > MAX_LOCALES) {
    return { error: 'cards_locales_too_many', limit: MAX_LOCALES, count: tags.length,
      why: `\`locales:\` lists ${tags.length} languages; a Card can list at most ${MAX_LOCALES}. Nothing was saved.` };
  }
  if (tags.length && !mainLangOf(md)) {
    return { error: 'cards_locales_no_lang',
      why: '`locales:` lists the languages of the Cards, and this file does not say which one it is in. Add a `lang:` line with its language tag (such as `lang: en-US`) and save again. Nothing was saved.' };
  }
  return null;
}

// ── a language file ──────────────────────────────────────────────────────────────────────────────

/**
 * languageFileRefusal: (the language file as sent, its tag) → null, or why it cannot be stored.
 *   cards_language_key_refused     its frontmatter carries a key other than title/lang (`key` names the
 *                                  first, `keys` all of them): that key is the main file's to decide
 *   cards_language_lang_mismatch   its `lang:` is not the tag it is being stored under
 * The tag is assumed normalised (the route normalises it).
 */
export function languageFileRefusal(md, tag) {
  const lines = linesOf(splitFence(md).lines);
  const keys = lines.map((l) => LINE_KEY.exec(l)).filter(Boolean).map((m) => m[1]);
  const refused = [...new Set(keys.filter((k) => !PER_LANGUAGE_KEYS.includes(k)))];
  if (refused.length) {
    return { error: 'cards_language_key_refused', key: refused[0], keys: refused,
      why: `A language file may set only ${PER_LANGUAGE_KEYS.map((k) => `\`${k}\``).join(' and ')} in its frontmatter; \`${refused[0]}\` is decided for the whole Card by the main file. Remove ${refused.length === 1 ? 'that line' : 'those lines'} and save again. Nothing was saved.` };
  }
  // 🔴 …and outside the fence. The Worker's frontmatter reader (card-worker `frontmatter`) matches a
  // `key:` line ANYWHERE in the file, not only between the fences — so a line `accent: #f00` in the
  // prose before the first lane would set a whole-Card key the main file leaves at its default. A save
  // keeps that prose at column 0 (lines inside a lane are indented under their tile), so the stored
  // form is scanned for such a line, and it is refused like a key in the fence. The scan splits where
  // that reader's `^` does: at a line feed and at U+2028 / U+2029, wherever in the file they are.
  const after = splitFence(storedLanguageFile(md)).rest;
  const stray = after.split(LINE_END).map((l) => LINE_KEY.exec(l)).find((m) => m && WHOLE_CARD_KEYS.includes(m[1]));
  if (stray) {
    return { error: 'cards_language_key_refused', key: stray[1], keys: [stray[1]], where: 'body',
      why: `A line \`${stray[1]}: …\` outside the frontmatter is read as the Card's \`${stray[1]}\`, which the main file decides. Reword or indent that line and save again. Nothing was saved.` };
  }
  const lang = fenceValue(lines, 'lang');
  if (lang && normaliseTag(lang) !== tag) {
    return { error: 'cards_language_lang_mismatch', lang, tag,
      why: `This file says \`lang: ${lang}\` but is being saved as ${tag}. Make them the same, or remove the \`lang:\` line. Nothing was saved.` };
  }
  return null;
}

/** the language file as it is stored: the caller's file with any assets lane dropped (assets are the main file's) */
export const storedLanguageFile = (md) => serializeCard({ ...parseCard(String(md ?? '')), assets: {} });

/**
 * composeLanguage: (main file, language file, tag) → the card file that is served for that language.
 *   frontmatter  the main file's fence, its `title:` replaced by the language file's (when it has one) and
 *                its `lang:` set to the tag; every other main key stays, and nothing else of the language
 *                file's fence is read (a key it should not carry is IGNORED here, refused on write)
 *   lanes        the language file's: its tiles, sections and backs, as written
 *   assets       the main file's: one assets lane for every language, so `asset:<id>` means the same
 *                picture in every file
 * The result is an ordinary card file: every renderer and exit takes it as they take a main file.
 * `assets`: the main file's pictures, when the caller has read them another way than by parsing the whole
 * file (the cardtile worker, for a main file past the size tier: serve/size-tier.mjs allAssets).
 */
export function composeLanguage(mainMd, langMd, tag, assets = null) {
  const main = splitFence(mainMd), lang = splitFence(langMd);
  // as the main file's is read (the first line with a value, every character of it): quotes are part of a name
  const title = linesOf(lang.lines).map((l) => LINE_KEY.exec(l)).find((m) => m && m[1] === 'title' && m[2].trim())?.[2].trim() || '';
  const kept = (main.lines || []).filter((l) => {
    const k = (LINE_KEY.exec(l) || [])[1];
    return k !== 'lang' && !(k === 'title' && title);
  });
  // 🔴 A language page is, in effect, what the main page is in effect. The text after the main file's fence is
  // not in the composed file, and some of the main page's readers look there: card-worker `frontmatter` (and
  // `cardName` for the title) take the first `key: value` line ANYWHERE in the file. So a key such a reader
  // finds after the fence, and not in it, is carried into the composed fence with the value it finds.
  // A key the main page reads from the fence ONLY is never carried: the deck's (FENCE_ONLY_KEYS), which a
  // line after the fence does not set on the main page either, and the claim and `locales:`.
  const inFence = new Set(linesOf(main.lines).map((l) => LINE_KEY.exec(l)).filter((m) => m && m[2].trim()).map((m) => m[1]));
  const carried = [];
  for (const k of [...WHOLE_CARD_KEYS, ...(title ? [] : ['title'])]) {
    if (inFence.has(k) || k === LOCALES_KEY || CLAIM_KEYS.includes(k) || FENCE_ONLY_KEYS.includes(k)) continue;
    const found = new RegExp(`^${k}:\\s*(.+)$`, 'm').exec(main.rest)?.[1]?.trim();
    if (found) carried.push(`${k}: ${found}`);
  }
  const fence = [...kept, ...carried, ...(title ? [`title: ${title}`] : []), `lang: ${tag}`];
  const model = parseCard(`---\n${fence.join('\n')}\n---\n${lang.rest}`);
  return serializeCard({ ...model, assets: assets || parseCard(String(mainMd ?? '')).assets });
}

// ── which file a visitor gets ────────────────────────────────────────────────────────────────────

/**
 * chooseLanguage: the main file + what the request says → `{ tag, matched, by }`: the listed language
 * whose FILE to serve (null = the main file), the candidate the request matched (the main file's own
 * language included; null = none), and what chose it ('query' | 'header' | null).
 *
 *   candidates   the listed tags in the order written; the main file's own `lang:` (which is the main file)
 *                is before them all when it is not listed
 *   `?lang=`     first. A well-formed value DECIDES: matched → that language, otherwise the main file,
 *                and the header is not asked (the visitor said which). An empty or malformed value is
 *                not a request for a language, and is ignored.
 *   Accept-Language  then, with q-weights, through `pickRange` (sandbox-i18n's walker): highest q wins,
 *                ties keep header order, q=0 excludes, `*` matches nothing.
 * `tag` is null whenever the answer is the main file: no candidate matched, or the match IS the main
 * file's own language.
 *
 *   `files`      (tile#304 r2) the listed tags that HAVE a file, when the caller knows (the Worker: the
 *                tags the main record names). Only those, and the main file's own language, are then
 *                candidates: a listed language with no file is the main file anyway, and must not stand
 *                in the way of one that has (`zh-HK` → `zh-Hant` with a file, not `zh-TW` without). Not
 *                given: every listed tag is a candidate, and whether it has a file is the caller's
 *                question (a missing file is also the main file).
 */
export function chooseLanguage(mainMd, { query = null, acceptLanguage = null, files = null } = {}, pickRange) {
  const { listed, main } = languagesOf(mainMd);
  if (!listed.length) return { tag: null, matched: null, by: null };
  const offered = Array.isArray(files) ? listed.filter((t) => t === main || files.includes(t)) : listed;
  const candidates = main && !offered.includes(main) ? [main, ...offered] : offered;
  const answer = (matched, by) => ({ tag: matched && matched !== main ? matched : null, matched, by });
  if (query != null && normaliseTag(query)) return answer(matchTag(query, candidates), 'query');
  const picked = typeof pickRange === 'function' ? pickRange(acceptLanguage, (t) => matchTag(t, candidates)) : null;
  return picked ? answer(picked, 'header') : answer(null, null);
}
