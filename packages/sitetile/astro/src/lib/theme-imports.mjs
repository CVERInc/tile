// theme-imports — lift a site theme's leading `@import` rules out of the `@layer reef.theme { … }`
// block the layout wraps the theme in.
//
// CSS honours `@import` only at the top of a stylesheet and never inside a block. The layout
// inlines the whole theme inside a layer BLOCK, so an `@import` the site's author put first in
// their CSS (a web-font stylesheet, usually) was dropped by the browser without a word: no import
// rule, no request.
//
// What is lifted is deliberately narrower than everything CSS would honour. From the start of the
// text, in this order:
//
//   1. an optional byte order mark as the very first character — skipped, and not emitted again
//      (left in front of the first rule still inside the block, it would become part of that
//      rule's selector);
//   2. an optional `@charset "<x>";` written EXACTLY so, as the very first bytes after that mark —
//      it is skipped over and stays where it is. Anything else that starts with `@charset` (a
//      comment or whitespace before it, another case, an unquoted or otherwise different spelling)
//      is not an encoding declaration to CSS but an ordinary rule, and ends the lift right there;
//   3. a run of CONSECUTIVE `@import` rules, with only whitespace and comments between them.
//
// The first thing that is none of these ends the lift — a style rule, any block, any `@layer`
// statement, a second `@charset`, an import this scanner cannot read. It and everything after it
// stay inside the block exactly as they always did. The error, where there is one, runs in one
// direction only: an import CSS would honour may stay where it is, ignored, as it always was; an
// import CSS would ignore is never moved to where it would load. So a theme that declares its own
// layer order first (`@layer a, b;  @import url(x) layer(b);`) lifts nothing — moving the import
// alone would declare `b` before `a`, and moving the statement as well would require reading the
// whole layer-name grammar to get right.
//
// Each lifted import is placed in the theme's own layer, so the imported rules sit in the cascade
// where the rest of the theme sits:
//
//   @import url(x);               →  @import url(x) layer(reef.theme);
//   @import url(x) screen;        →  @import url(x) layer(reef.theme) screen;
//   @import url(x) layer(fonts);  →  @import url(x) layer(reef.theme.fonts);
//   @import url(x) layer;         →  @import url(x) layer(reef.theme);
//   @import url(x) layer(reef.theme[.…]);   unchanged
//
// `layer(fonts)` inside the block would have named `reef.theme.fonts`, so that is the name it gets
// outside it; left as `fonts` it would become a NEW top-level layer, declared after
// `reef.responsive` and therefore above it. The bare keyword (an anonymous layer) has no spelling
// that nests under a named layer from an `@import`, so it joins `reef.theme` itself. What is
// inside `layer( … )` is not judged: it is carried as balanced text, prefixed, so a non-ASCII or
// escaped name (`layer(café)`, `layer(a\.b)`) is lifted like any other, and a name CSS rejects is
// still rejected after the prefix. The `supports( … )` condition and media list after it are
// carried the same way, verbatim.
//
// No CSS parser dependency: the scanner below reads only as much grammar as an import's prelude
// has (strings, `url()` quoted and unquoted, comments, parentheses, escapes) and refuses anything
// else. Nothing is sanitised and nothing new is accepted; the lifted text goes through the same
// `styleText` sink as the rest of the theme.

export const THEME_LAYER = 'reef.theme';
/** Older compiled themes used the paint marker as the custom CSS boundary too. */
export const CUSTOM_CSS_MARKER = 'reef:has-custom-css';
/** Current compiler output locates custom CSS independently of paint ownership. */
export const CUSTOM_CSS_START_MARKER = 'tile:custom-css-start';

// The compiler puts each marker on its own line. The first one is either the
// ownership marker (also the legacy divider) or the start of the author's CSS.
// Anything after that can include copies of either comment.
function firstThemeMarker(css) {
  for (const match of css.matchAll(/^[ \t]*\/\*(.*?)\*\//gm)) {
    const [token] = match[1].trim().split(/\s+/, 1);
    if (token === CUSTOM_CSS_MARKER || token === CUSTOM_CSS_START_MARKER) {
      return { token, end: match.index + match[0].length };
    }
  }
  return null;
}

export function classifyTheme(themeRaw) {
  const compiled = /^\s*\/\*\s*Compiled from ir\/_theme\.md/.test(themeRaw);
  const customTheme = compiled
    ? firstThemeMarker(themeRaw)?.token === CUSTOM_CSS_MARKER
    : !!themeRaw.trim();
  return { compiled, customTheme };
}

/** What a theme draws itself and the base look therefore leaves alone, as the words of `data-theme-draws`.
 *  `icon`, the light/dark button: a rule for its (empty) icon element, a `::before` or `::after` in it, or a
 *  picture in its own rule. `steps`, the numbered steps: any rule for them. `css` has no comments. */
export function themeDraws(css) {
  return [drawsIcon(css) && 'icon', /\.st-ord(ered|-item|-num|-body)(?![\w-])/.test(css) && 'steps'].filter(Boolean).join(' ');
}
function drawsIcon(css) {
  for (const { index } of css.matchAll(/\.rf-theme-toggle(-icon)?(?![\w-])/g)) {
    const open = css.indexOf('{', index);
    if (open === -1) return false;
    // this one selector of the list, and the rule's block with the rules nested in it
    if (/^\.rf-theme-toggle(-icon|[^,]*::?(before|after)\b)/.test(css.slice(index, open))) return true;
    let depth = 1, end = open + 1;
    for (; end < css.length && depth; end += 1) depth += css[end] === '{' ? 1 : css[end] === '}' ? -1 : 0;
    if (/::?(before|after)\b[^;{}]*\{|url\(/.test(css.slice(open, end))) return true;
  }
  return false;
}

const WS = new Set([' ', '\t', '\n', '\r', '\f']);
const NEWLINE = new Set(['\n', '\r', '\f']);
const BOM = '﻿';
const HEX = /[0-9A-Fa-f]/;
const isIdentChar = (c) => c !== undefined && (/[-\w\\]/.test(c) || c.charCodeAt(0) > 127);
/** The one `@charset` CSS treats as an encoding declaration: these exact bytes, lower case, one
 *  space, a double-quoted label of printable ASCII with no `"` or `;`, then `";` — within the first
 *  1024 bytes (CSS Syntax 3, "determine the fallback encoding"). */
const CHARSET = /^@charset "[\x20\x21\x23-\x3A\x3C-\x7E]*";/;
const CHARSET_MAX = 1024;

/** A layer name as it is written outside the block: what it would have named inside it.
 *  `reef.theme[.…]` is taken as already the theme's own. */
const inThemeLayer = (name) => (name === THEME_LAYER || name.startsWith(`${THEME_LAYER}.`) ? name : `${THEME_LAYER}.${name}`);

/** `s[j]` is a backslash; the index after the escape it starts. A hex escape is one to six hex
 *  digits plus ONE optional whitespace that terminates it (CRLF counts as one), so `\29 b` is `)b`. */
function escapeEnd(s, j) {
  let k = j + 1;
  if (!HEX.test(s[k] ?? '')) return s[k] === '\r' && s[k + 1] === '\n' ? k + 2 : k + 1;
  const stop = k + 6;
  while (k < stop && HEX.test(s[k] ?? '')) k += 1;
  if (s[k] === '\r' && s[k + 1] === '\n') return k + 2;
  return WS.has(s[k]) ? k + 1 : k;
}

// Outcomes of reading one construct: an index (where it ends), INVALID (not something this scanner
// vouches for — stop lifting here), or EOF (the text ended inside it — lift nothing at all).
const INVALID = -1;
const EOF = -2;

/** Past whitespace and complete comments. An unterminated comment is EOF. */
function skipTrivia(s, i) {
  for (;;) {
    while (WS.has(s[i])) i += 1;
    if (s[i] === '/' && s[i + 1] === '*') {
      const end = s.indexOf('*/', i + 2);
      if (end === -1) return EOF;
      i = end + 2;
    } else return i;
  }
}

/** `s[i]` is a quote; the index after the matching one. A raw newline ends a CSS string badly. */
function readString(s, i) {
  const quote = s[i];
  for (let j = i + 1; j < s.length; j += 1) {
    const c = s[j];
    if (c === '\\') { j = escapeEnd(s, j) - 1; continue; }
    if (c === quote) return j + 1;
    if (NEWLINE.has(c)) return INVALID;
  }
  return EOF;
}

/** `s[i]` is the first character after `url(`; the index after the closing `)`. */
function readUrl(s, i) {
  let j = i;
  while (WS.has(s[j])) j += 1;
  if (s[j] === '"' || s[j] === "'") {
    j = readString(s, j);
    if (j < 0) return j;
    while (WS.has(s[j])) j += 1;
    if (j >= s.length) return EOF;
    return s[j] === ')' ? j + 1 : INVALID;
  }
  for (; j < s.length; j += 1) {
    const c = s[j];
    if (c === ')') return j + 1;
    if (c === '\\') {
      if (j + 1 >= s.length) return EOF;
      if (NEWLINE.has(s[j + 1])) return INVALID; // not a valid escape in an unquoted url
      j = escapeEnd(s, j) - 1; // the whitespace ending a hex escape is part of it, not the url's
      continue;
    }
    if (c === '"' || c === "'" || c === '(') return INVALID;
    if (WS.has(c)) {
      while (WS.has(s[j])) j += 1;
      if (j >= s.length) return EOF;
      return s[j] === ')' ? j + 1 : INVALID;
    }
  }
  return EOF;
}

/** From `i`, the index after what ends this construct: with `close` = ';', the `;` that ends a
 *  statement; with `close` = ')', the `)` that closes a parenthesis already open before `i`.
 *  Strings, comments, escapes and nested parentheses are read as such, so a `;` or `)` inside any
 *  of them ends nothing. A brace, or a bracket outside every parenthesis, is more grammar than an
 *  import prelude has: INVALID. */
function readBalanced(s, i, close) {
  let depth = 0;
  for (let j = i; j < s.length; j += 1) {
    const c = s[j];
    if (c === '"' || c === "'") { j = readString(s, j); if (j < 0) return j; j -= 1; continue; }
    if (c === '/' && s[j + 1] === '*') {
      const end = s.indexOf('*/', j + 2);
      if (end === -1) return EOF;
      j = end + 1; continue;
    }
    if (c === '\\') { j = escapeEnd(s, j) - 1; continue; }
    if (c === '(') { depth += 1; continue; }
    if (c === ')') {
      if (depth === 0) return close === ')' ? j + 1 : INVALID;
      depth -= 1; continue;
    }
    if (c === '{' || c === '}') return INVALID;
    if ((c === '[' || c === ']') && depth === 0 && close === ';') return INVALID;
    if (c === ';' && depth === 0 && close === ';') return j + 1;
  }
  return EOF;
}

const startsWithWord = (s, i, word) => s.slice(i, i + word.length).toLowerCase() === word;
const atKeyword = (s, i, word) => startsWithWord(s, i, word) && !isIdentChar(s[i + word.length]);

/** `s[i]` starts `@import`. → { end, text } (text = the rule as it is emitted, in the theme
 *  layer), or INVALID / EOF. */
function readImport(s, i) {
  let j = skipTrivia(s, i + '@import'.length);
  if (j < 0) return j;
  let urlEnd;
  if (s[j] === '"' || s[j] === "'") urlEnd = readString(s, j);
  else if (startsWithWord(s, j, 'url(')) urlEnd = readUrl(s, j + 4);
  else return j >= s.length ? EOF : INVALID;
  if (urlEnd < 0) return urlEnd;

  // The optional layer comes straight after the URL, before any supports()/media condition.
  const k = skipTrivia(s, urlEnd);
  if (k < 0) return k;
  let head; // the rule up to and including its layer
  let tail; // where the rest of the prelude starts
  if (startsWithWord(s, k, 'layer(')) {
    const after = readBalanced(s, k + 6, ')');
    if (after < 0) return after;
    const name = s.slice(k + 6, after - 1).trim();
    if (name === '') return INVALID; // `layer()` names nothing; a prefix must not make it name something
    const mapped = inThemeLayer(name);
    head = s.slice(i, k) + (mapped === name ? s.slice(k, after) : `layer(${mapped})`);
    tail = after;
  } else if (startsWithWord(s, k, 'layer') && !isIdentChar(s[k + 5])) {
    head = `${s.slice(i, k)}layer(${THEME_LAYER})`;
    tail = k + 5;
  } else {
    head = `${s.slice(i, urlEnd)} layer(${THEME_LAYER})`;
    tail = urlEnd;
  }
  const end = readBalanced(s, tail, ';');
  if (end < 0) return end;
  return { end, text: head + s.slice(tail, end) };
}

/**
 * The run of `@import` rules that leads `css`, lifted out of it.
 * @param {string} css  a stylesheet's text (comments still in it)
 * @returns {{ imports: string[], rest: string }}  `imports`: the lifted rules in source order, each
 *   rewritten into the theme layer; `rest` is `css` without them (and without a leading byte order
 *   mark). Nothing to lift ⇒ `rest === css`, byte for byte.
 */
export function hoistLeadingImports(css) {
  const s = String(css ?? '');
  const none = { imports: [], rest: s };
  const found = [];
  const start = s.startsWith(BOM) ? BOM.length : 0;
  let i = start;
  const charset = CHARSET.exec(s.slice(start, start + CHARSET_MAX));
  if (charset) i += charset[0].length;
  for (;;) {
    i = skipTrivia(s, i);
    if (i === EOF) return none;
    if (!atKeyword(s, i, '@import')) break;
    const rule = readImport(s, i);
    if (rule === EOF) return none;
    if (rule === INVALID) break;
    found.push({ start: i, ...rule });
    i = rule.end;
  }
  if (found.length === 0) return none;
  let rest = '';
  let at = start;
  for (const f of found) {
    rest += s.slice(at, f.start);
    at = f.end;
    // the line the rule ended, so lifting it does not leave a blank one behind
    if (s[at] === '\r' && s[at + 1] === '\n') at += 2;
    else if (s[at] === '\n') at += 1;
  }
  return { imports: found.map((f) => f.text), rest: rest + s.slice(at) };
}

/**
 * A theme file's text, split into the imports to emit ahead of the layer block and the CSS that
 * goes inside it.
 *
 * Two places can lead with imports: the file itself (a hand-written theme), and — in a COMPILED
 * theme — the author's own CSS, which the compiler appends verbatim after its token blocks and a
 * marker comment. That second place is the "top of my CSS" a site's author can actually see, and
 * the compiler's blocks ahead of it are not theirs, so it is read as a stylesheet of its own.
 *
 * @param {string} themeRaw  the theme file, comments still in it
 * @param {{ compiled?: boolean }} [opts]  whether the file carries the compiler's header
 * @returns {{ imports: string[], css: string }}  nothing to lift ⇒ `css === themeRaw`.
 */
export function splitThemeImports(themeRaw, { compiled = false } = {}) {
  const lead = hoistLeadingImports(themeRaw);
  const marker = compiled && firstThemeMarker(lead.rest);
  if (!marker) return { imports: lead.imports, css: lead.rest };
  const own = hoistLeadingImports(lead.rest.slice(marker.end));
  return { imports: [...lead.imports, ...own.imports], css: lead.rest.slice(0, marker.end) + own.rest };
}
