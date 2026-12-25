// Markdown rendering and visible text shared by blog excerpts and page descriptions.
import { bodyHtml, inlineHtml, dialogueContext, splitHeadingId, headingIdContext, deriveDescription, DESC_MAX } from '@sitetile';
import { createRequire } from 'node:module';
// Keep routing and feed imports usable in a checkout without renderer dependencies.
// Excerpts and page descriptions are synchronous, so load parse5 on their first call.
let parse5;
const parseFragment = (html) => (parse5 ||= createRequire(import.meta.url)('parse5')).parseFragment(html);

// Render a flowing post body to HTML. site-core's bodyHtml owns blocks
// (paragraphs/lists/code/quotes/tables) but NOT `#`-headings (sitetile reserves
// `## ` for sections); blog prose uses them, so we split headings out here and
// hand the rest to bodyHtml — one inline-markdown source, headings layered on top.
// opts.br → wpautop mode: WordPress turns a single newline INSIDE a paragraph into <br>, but
// CommonMark (bodyHtml's default) folds it to a space. WP-sourced recasts need the breaks
// back. bodyHtml already renders a line ending in two trailing spaces as <br> (its markdown
// hard-break) — so in br mode we inject that hard-break between CONSECUTIVE PLAIN-TEXT lines only
// (guarded against list/image/quote/heading/code/html/table lines so those block constructs still
// parse). Opt-in per site (blog-post-linebreaks: br) → every other site keeps the CommonMark join.
// opts.authorRight → the author name whose turns sit on the right (see dialogueAuthorRight);
// '' or absent keeps the first-speaker rule. Either way ONE dialogue context is shared by every
// block this function hands to bodyHtml, so a post's bubble sides are decided per post and not
// per run or per heading-split block (#68).
// A heading's `{#my-id}` becomes its id. One answer per post, for every block and level: `opts.headingIds`
// is the context that keeps it (site-core headingIdContext), a fresh one when the caller passes none.
export function flowingHtml(body, opts) {
  const headingIds = (opts && opts.headingIds) || headingIdContext();
  const br = !!(opts && opts.br);
  const dialogue = dialogueContext({ author: opts && opts.authorRight });
  const isText = (ln) => ln != null && ln.trim() !== '' && !/^\s*([-*+>#|]|\d+[.)]\s|!\[|```|~~~|<|\[.*\]:)/.test(ln);
  const lines = String(body || '').split('\n');
  const out = [];
  let buf = [], bufAt = 0;   // the open block and the body line it starts on
  const flush = () => {
    if (!buf.length) return;
    let block = buf;
    if (br) block = buf.map((ln, i) => (isText(ln) && isText(buf[i + 1]) && !/\s\s$/.test(ln) ? ln + '  ' : ln));
    const at = bufAt;
    out.push(bodyHtml(block.join('\n'), { dialogue, headingIds: { claim: (id, text, line) => headingIds.claim(id, text, at + line) } })); buf = [];
  };
  let inFence = false;
  for (const [n, line] of lines.entries()) {
    if (!buf.length) bufAt = n;
    if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; buf.push(line); continue; }
    const h = !inFence && /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      flush();
      // 🩸 corrected 2026-07-05 (dead-rule triage): verified against live's real devlog
      // post body — `## ` maps directly to <h2> (12 h2s counted on a real post), not
      // shifted to h3. Live's own post <h1> title lives outside this body entirely.
      const level = Math.min(h[1].length, 6);
      const { text, id } = splitHeadingId(h[2].trim());
      const own = id && headingIds.claim(id, text, n) ? ' id="' + id + '"' : '';   // letters, digits, - _ . : only
      out.push('<h' + level + own + '>' + inlineHtml(text) + '</h' + level + '>');
    } else {
      buf.push(line);
    }
  }
  flush();
  return out.join('');
}

// postHeadingIds: which custom heading ids a post body takes and which it refuses ({ taken, refused },
// the shape of parseSite's `headingIds` without `section`), read off the render the post page does.
export function postHeadingIds(body) {
  const headingIds = headingIdContext();
  if (String(body || '').includes('{#')) flowingHtml(body, { headingIds });
  return { taken: headingIds.taken, refused: headingIds.refused };
}

const HIDDEN_CLASS = 'st-mk';
const CODE_CLASS = 'st-code';
const SKIPPED_ELEMENTS = new Set(['script', 'style', 'template', 'noscript', 'svg']);
const BLOCK_ELEMENTS = new Set(['address', 'article', 'aside', 'blockquote', 'dd', 'details', 'dialog', 'div', 'dl', 'dt',
  'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'li', 'main',
  'nav', 'ol', 'p', 'pre', 'section', 'summary', 'table', 'td', 'textarea', 'th', 'tr', 'ul']);
const classesOf = (node) => {
  const a = (node.attrs || []).find((x) => x.name === 'class');
  return a ? a.value.split(/\s+/) : [];
};
const isHidden = (node) => classesOf(node).includes(HIDDEN_CLASS) || (node.attrs || []).some((x) =>
  x.name === 'hidden' || (x.name === 'aria-hidden' && x.value.trim().toLowerCase() === 'true'));
const isCode = (node) => node.nodeName === 'code' || classesOf(node).includes(CODE_CLASS);
// A `mailto:` link's text is an address someone is meant to use: left whole, like code.
const isMailto = (node) => node.tagName === 'a'
  && (node.attrs || []).some((x) => x.name === 'href' && /^\s*mailto:/i.test(x.value));

// The visible text of a parsed fragment as ordered segments `{ s, code, anchor }`: `code` when it is
// inside a code element, `anchor` = which link it sits in (0 = none). An explicit stack, not
// recursion: nesting depth is author-controlled (thousands of `<small>` render fine on the page),
// and one call frame per level would let one post abort loading every post.
function visibleSegments(fragment, skip = null) {
  const segs = [];
  let anchors = 0;
  const stack = [];
  const pushChildren = (node, code, anchor) => {
    const kids = node.childNodes || [];
    for (let i = kids.length - 1; i >= 0; i--) stack.push({ node: kids[i], code, anchor });
  };
  pushChildren(fragment, false, 0);
  while (stack.length) {
    const f = stack.pop();
    if (f.space) { segs.push({ s: ' ', code: f.code, anchor: f.anchor }); continue; }
    const { node, code, anchor } = f;
    if (node.nodeName === '#text') { segs.push({ s: node.value, code, anchor }); continue; }
    if (!node.tagName || SKIPPED_ELEMENTS.has(node.tagName) || (skip && skip.has(node.tagName)) || isHidden(node)) continue;
    if (node.tagName === 'br') { segs.push({ s: ' ', code, anchor }); continue; }
    const inCode = code || isCode(node) || isMailto(node);
    const inAnchor = !inCode && node.tagName === 'a' ? ++anchors : anchor;
    const block = BLOCK_ELEMENTS.has(node.tagName);
    if (block) { segs.push({ s: ' ', code, anchor }); stack.push({ space: true, code, anchor }); }
    pushChildren(node, inCode, inAnchor);
  }
  return segs;
}

export const pageSegments = (markdown, skip) => visibleSegments(parseFragment(flowingHtml(String(markdown || ''), { br: true })), skip);

// Tile escapes authored markup in prose. Only in descriptions, let HTML tokens from rendered
// prose through to parse5. One rule decides what is markup: the token is a complete tag AND its
// name is an HTML element (written all lower or all upper case) or a custom element (has '-').
// Everything else is text the page shows: alpha<beta and gamma>delta, vector<int>,
// Promise<Object>, an unfinished tag. A '<' that is text must never open a tag that consumes
// later words. Attribute values may themselves contain '>'. NUL marks a code span (see
// descriptionText), so a token holding one is never a tag.
const PROSE_TAG_OR_LT = /<\/([a-z][\w-]*)\s*>|<([a-z][\w-]*)(?:\s+[a-z_:][\w.:-]*(?:\s*=\s*(?:"[^"\0]*"|'[^'\0]*'|[^\s"'=<>\x60\0]+))?)*\s*\/?>|</gi;
const HTML_ELEMENTS = new Set(('a abbr acronym address applet area article aside audio b base basefont bdi bdo bgsound big blink '
  + 'blockquote body br button canvas caption center cite code col colgroup data datalist dd del details dfn dialog dir div dl dt '
  + 'em embed fieldset figcaption figure font footer form frame frameset h1 h2 h3 h4 h5 h6 head header hgroup hr html i iframe '
  + 'img input ins kbd label legend li link main map mark marquee math menu meta meter nav nobr noembed noframes noscript object '
  + 'ol optgroup option output p param picture plaintext pre progress q rb rp rt rtc ruby s samp script search section select '
  + 'slot small source span strike strong style sub summary sup svg table tbody td template textarea tfoot th thead time title '
  + 'tr track tt u ul var video wbr xmp').split(' '));
const isElementName = (name) => name.includes('-')
  || ((name === name.toLowerCase() || name === name.toUpperCase()) && HTML_ELEMENTS.has(name.toLowerCase()));
function proseMarkup(text) {
  const scan = new RegExp(PROSE_TAG_OR_LT.source, PROSE_TAG_OR_LT.flags);
  let out = '';
  let from = 0;
  for (let m; (m = scan.exec(text));) {
    out += text.slice(from, m.index);
    const name = m[1] || m[2];
    if (name && isElementName(name)) out += m[0];
    // Text: escape this '<' alone and look at what follows it again.
    else { out += '&lt;'; scan.lastIndex = m.index + 1; }
    from = scan.lastIndex;
  }
  return out + text.slice(from);
}
const codeMarkup = (s) => '<code>' + s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('%', '&#37;') + '</code>';

// Even a block-scalar description must fit on one list line. Keep all other authored text intact.
export const singleLine = (text) => String(text || '').replace(/[\r\n\v\f\u0085\u2028\u2029]+/g, ' ');

function removeInvisibles(text) {
  // Keep the joiners used in connected scripts and emoji, removing isolated decoration.
  return text
    .replace(/[\p{Bidi_Control}\u00ad\u180e\u200b\u2060\u2063\u2064\ufeff\u{e0000}-\u{e007f}]/gu, '')
    .replace(/(?<=\p{Script=Latin})\p{Join_Control}|\p{Join_Control}(?=\p{Script=Latin})/gu, '')
    .replace(/(?<![\p{L}\p{M}\p{Extended_Pictographic}\p{Emoji_Modifier}])\p{Join_Control}|\p{Join_Control}(?![\p{L}\p{Extended_Pictographic}])/gu, '');
}

const FENCED_CODE = new Set(['pre']);
function descriptionText(markdown) {
  // Scan the section's prose as one text, so a tag wrapped across lines or blocks is still one
  // token. Code spans are already literal: they sit out the scan as NUL-delimited placeholders.
  const codes = [];
  const prose = pageSegments(markdown, FENCED_CODE)
    .map(({ s, code }) => (code ? '\0' + (codes.push(s) - 1) + '\0' : s.replaceAll('\0', ''))).join('');
  // Remove control comments after protecting literal percent signs inside code.
  const fragment = proseMarkup(prose).replace(/\0(\d+)\0/g, (_, i) => codeMarkup(codes[i])).replace(/%%[\s\S]*?%%/g, '');
  // This is the only decode of authored references. Never parse the resulting text again.
  const parts = [];
  let text = '';
  const flush = () => { parts.push(removeInvisibles(text).replace(/\s+/g, ' ')); text = ''; };
  for (const { s, code } of visibleSegments(parseFragment(fragment))) {
    if (!code) { text += s; continue; }
    // Preserve spacing inside code, folding only line breaks.
    flush();
    parts.push(removeInvisibles(s));
  }
  flush();
  return singleLine(parts.join('')).trim();
}

export function derivePageDescription(sections) {
  return deriveDescription(sections, DESC_MAX, descriptionText);
}
