import { parseFragment } from 'parse5';

// Keep native table layout and semantics. A focusable parent provides horizontal scrolling
// without changing the table's display type or requiring client JavaScript. Name it by existing
// authored text: its caption, the nearest preceding body heading, or the article title.
const OPEN = '<div class="bl-table-scroll" role="region" tabindex="0"';
const escAttr = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

function readBody(html) {
  const ids = new Set();
  const tables = [];
  const headings = [];
  // An explicit stack, not recursion: nesting depth is author-controlled, and thousands of nested
  // inline elements must not overflow the call stack and fail the build. Children are pushed in
  // reverse, so nodes are visited in document order.
  const stack = [{ node: parseFragment(html, { sourceCodeLocationInfo: true }), inTable: false }];
  while (stack.length) {
    const { node, inTable } = stack.pop();
    const id = node.attrs?.find((a) => a.name === 'id')?.value;
    if (id) ids.add(id);
    if (node.sourceCodeLocation?.startTag) {
      // `# ` in a post body renders as an h1, so every heading level can name a table.
      if (/^h[1-6]$/.test(node.tagName) && hasAccessibleText(node)) headings.push(node);
      if (node.tagName === 'table' && !inTable) tables.push(node);
    }
    const kids = node.childNodes || [];
    const within = inTable || node.tagName === 'table';
    for (let i = kids.length - 1; i >= 0; i--) stack.push({ node: kids[i], inTable: within });
  }
  return { ids, tables, headings };
}

// A heading names a region only if it has text to announce: non-whitespace text, or an image
// with a non-empty alt. An empty heading would name the region "", so it is skipped.
function hasAccessibleText(heading) {
  const stack = [heading];
  while (stack.length) {
    const node = stack.pop();
    if (node.nodeName === '#text') { if (node.value.trim() !== '') return true; continue; }
    if (node.tagName === 'img') {
      if ((node.attrs.find((a) => a.name === 'alt')?.value || '').trim() !== '') return true;
      continue;
    }
    for (const child of node.childNodes || []) stack.push(child);
  }
  return false;
}

function availableId(ids, prefix) {
  let n = 1;
  while (ids.has(`${prefix}-${n}`)) n++;
  const id = `${prefix}-${n}`;
  ids.add(id);
  return id;
}

// PostArticle puts this id on its existing h1. Reserve every body id, even those after a table
// or inside a nested table, so generated references never collide with authored body markup.
export function postTitleId(html) {
  if (!/<table[\s>]/i.test(html)) return undefined;
  const { ids, tables } = readBody(html);
  return tables.length ? availableId(ids, 'bl-post-title') : undefined;
}

export function scrollableTables(html, titleId = postTitleId(html)) {
  if (!/<table[\s>]/i.test(html)) return html;
  const { ids, tables, headings } = readBody(html);
  if (titleId) ids.add(titleId);
  // Apply source edits rather than serializing, preserving authored text and table semantics.
  const edits = []; // [start, end, text]
  const named = new Map();
  const labelId = (node, prefix) => {
    const own = node.attrs.find((a) => a.name === 'id')?.value;
    if (own) return own;
    if (named.has(node)) return named.get(node);
    const id = availableId(ids, prefix);
    named.set(node, id);
    const location = node.sourceCodeLocation;
    if (location.attrs?.id) {
      // Replace an empty id rather than inserting a duplicate attribute.
      edits.push([location.attrs.id.startOffset, location.attrs.id.endOffset, `id="${id}"`]);
    } else {
      const end = location.startTag.endOffset;
      const at = html[end - 2] === '/' ? end - 2 : end - 1;
      edits.push([at, at, ` id="${id}"`]);
    }
    return id;
  };
  for (const table of tables) {
    const { startOffset, endOffset } = table.sourceCodeLocation;
    const caption = (table.childNodes || []).find((c) => c.tagName === 'caption' && c.sourceCodeLocation?.startTag);
    const heading = headings.filter((h) => h.sourceCodeLocation.startOffset < startOffset)
      .sort((a, b) => b.sourceCodeLocation.startOffset - a.sourceCodeLocation.startOffset)[0];
    const id = caption ? labelId(caption, 'bl-table-caption')
      : heading ? labelId(heading, 'bl-table-heading') : titleId;
    edits.push([startOffset, startOffset, `${OPEN} aria-labelledby="${escAttr(id)}">`], [endOffset, endOffset, '</div>']);
  }
  edits.sort((a, b) => a[0] - b[0]);
  const out = [];
  let end = 0;
  for (const [at, through, text] of edits) { out.push(html.slice(end, at), text); end = through; }
  out.push(html.slice(end));
  return out.join('');
}
