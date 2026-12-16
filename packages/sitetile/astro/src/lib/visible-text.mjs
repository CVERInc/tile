// Markdown rendering and visible text shared by blog excerpts and page descriptions.
import { bodyHtml, inlineHtml, dialogueContext, deriveDescription, DESC_MAX } from '@sitetile';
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
export function flowingHtml(body, opts) {
  const br = !!(opts && opts.br);
  const dialogue = dialogueContext({ author: opts && opts.authorRight });
  const isText = (ln) => ln != null && ln.trim() !== '' && !/^\s*([-*+>#|]|\d+[.)]\s|!\[|```|~~~|<|\[.*\]:)/.test(ln);
  const lines = String(body || '').split('\n');
  const out = [];
  let buf = [];
  const flush = () => {
    if (!buf.length) return;
    let block = buf;
    if (br) block = buf.map((ln, i) => (isText(ln) && isText(buf[i + 1]) && !/\s\s$/.test(ln) ? ln + '  ' : ln));
    out.push(bodyHtml(block.join('\n'), { dialogue })); buf = [];
  };
  let inFence = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; buf.push(line); continue; }
    const h = !inFence && /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      flush();
      // 🩸 corrected 2026-07-05 (dead-rule triage): verified against live's real devlog
      // post body — `## ` maps directly to <h2> (12 h2s counted on a real post), not
      // shifted to h3. Live's own post <h1> title lives outside this body entirely.
      const level = Math.min(h[1].length, 6);
      out.push('<h' + level + '>' + inlineHtml(h[2].trim()) + '</h' + level + '>');
    } else {
      buf.push(line);
    }
  }
  flush();
  return out.join('');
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

// Tile escapes authored markup in prose. Only in descriptions, let complete HTML tokens
// from rendered prose through to parse5. A bare '<' must never open a tag that consumes
// later words. Code spans are already literal and are kept out of this token scan.
// Attribute values may themselves contain '>'. Preserve type parameters like Vec<T>.
const PROSE_TAG_OR_LT = /<\/[a-z][\w-]*\s*>|<[a-z][\w-]*(?:\s+[a-z_:][\w.:-]*(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>\x60]+))?)*\s*\/?>|</gi;
function descriptionFragment({ s, code }) {
  if (code) {
    const literal = s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('%', '&#37;');
    return '<code>' + literal + '</code>';
  }
  return s
    // An unfinished quoted attribute at the end of a run is import debris.
    .replace(/<[a-z][\w-]*\s+[\w:-]+\s*=\s*(?:"[^"<>]*|'[^'<>]*)$/i, '')
    .replace(PROSE_TAG_OR_LT, (token, at) => {
      if (token === '<') return '&lt;';
      if (at && /\w/.test(s[at - 1])) {
        const parameter = /^<[A-Z]\w*>$/.test(token)
          && !parse5.html.getTagID(token.slice(1, -1).toLowerCase());
        // In a<b and c>d the two comparisons look like one tag with bare attributes.
        const comparisons = /^<\w (?:\w+ )+\w>$/.test(token) && /\w/.test(s.charAt(at + token.length));
        if (parameter || comparisons) return '&lt;' + token.slice(1);
      }
      return token;
    });
}

// Even a block-scalar description must fit on one list line. Keep all other authored text intact.
export const singleLine = (text) => String(text || '').replace(/[\r\n\v\f\u0085\u2028\u2029]+/g, ' ');

function removeInvisibles(text) {
  // Keep the joiners used in connected scripts and emoji, removing isolated decoration.
  return text
    .replace(/[\p{Bidi_Control}\u00ad\u200b\u2060\ufeff]/gu, '')
    .replace(/(?<=\p{Script=Latin})\p{Join_Control}|\p{Join_Control}(?=\p{Script=Latin})/gu, '')
    .replace(/(?<![\p{L}\p{M}\p{Extended_Pictographic}\p{Emoji_Modifier}])\p{Join_Control}|\p{Join_Control}(?![\p{L}\p{Extended_Pictographic}])/gu, '');
}

const FENCED_CODE = new Set(['pre']);
function descriptionText(markdown) {
  const segments = pageSegments(markdown, FENCED_CODE);
  // Remove control comments after protecting literal percent signs inside code.
  const fragment = segments.map(descriptionFragment).join('').replace(/%%[\s\S]*?%%/g, '');
  // This is the only decode of authored references. Never parse the resulting text again.
  const parts = [];
  let prose = '';
  const flush = () => { parts.push(removeInvisibles(prose).replace(/\s+/g, ' ')); prose = ''; };
  for (const { s, code } of visibleSegments(parseFragment(fragment))) {
    if (!code) { prose += s; continue; }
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
