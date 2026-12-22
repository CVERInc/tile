// A blog sidebar block's title is its first line, written as a heading of ANY level.
//   run: node packages/sitetile/blog-sidebar-block-title.test.mjs   (globbed into scripts/test.sh)
//
// THE GAP: a site writes its own blocks into the blog sidebar (`blog-sidebar-blocks`,
// `blog-sidebar-blocks-after`; lib/blog.mjs sidebarBlocks). A block's title was read from its first
// line only when that line began with exactly `## `. People and agents write `# Title` at least as
// often, and that line quietly became a body heading one level below a title the block then did not
// have.
//
// THE RULE: the first line, when it is an ATX heading of any level (`#` to `######`), is the title.
// It is plain text — what was typed, marks included — and the sidebar draws it as it draws every
// widget title. Only the first line: a heading on any later line is body and keeps the body rule
// (the shallowest becomes <h4>, the rest follow, none past <h6>).
//
// This file is the pure half (what sidebarBlocks returns). blog-archive-sidebar-parity.test.mjs
// renders real pages and pins the element and class the title is drawn with.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
// blog.mjs imports the model layer as `@sitetile`, an Astro build alias plain node cannot resolve —
// the same seam blog-silent-settings.test.mjs teaches the resolver.
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === '@sitetile') return { url: pathToFileURL(join(HERE, 'site-core.js')).href, shortCircuit: true };
    return next(spec, ctx);
  },
});
const { sidebarBlocks } = await import('./astro/src/lib/blog.mjs');

let passed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message ? e.message : e)); process.exitCode = 1; }
};
// One block in, one block out.
const one = (md) => {
  const blocks = sidebarBlocks(md);
  assert.equal(blocks.length, 1, `expected one block from ${JSON.stringify(md)}, got ${JSON.stringify(blocks)}`);
  return blocks[0];
};
const HEADING_TAG = /<h[1-6][\s>]/;

// ── every level is the title ─────────────────────────────────────────────────────────────────
for (const marks of ['#', '##', '###', '####', '#####', '######']) {
  await test(`${marks === '##' ? '' : '🔴 '}first line \`${marks} T\` is the title "T", and the body has no heading`, () => {
    const b = one(`${marks} T\nBody text.`);
    assert.deepEqual(b, { title: 'T', html: '<p>Body text.</p>' });
    assert.doesNotMatch(b.html, HEADING_TAG);
  });
}
await test('🔴 a block that is only `# T` is a title with an empty body', () => {
  assert.deepEqual(one('# T'), { title: 'T', html: '' });
});
await test('🔴 blank lines before the first line do not count: the first written line is the one read', () => {
  assert.deepEqual(one('\n\n# T\nBody text.'), { title: 'T', html: '<p>Body text.</p>' });
});
await test('🔴 each block has its own first line', () => {
  assert.deepEqual(sidebarBlocks('# One\nA.\n---\n### Two\nB.\n---\nNo title.\n---\n## Four\nD.'), [
    { title: 'One', html: '<p>A.</p>' },
    { title: 'Two', html: '<p>B.</p>' },
    { title: '', html: '<p>No title.</p>' },
    { title: 'Four', html: '<p>D.</p>' },
  ]);
});

// ── a first line that is not a heading: no title, as before ──────────────────────────────────
await test('a first line that is not a heading gives no title', () => {
  assert.deepEqual(one('Just a line.\nAnd another.'), { title: '', html: '<p>Just a line. And another.</p>' });
  assert.deepEqual(one('![Portrait](/img/portrait.jpg)').title, '');
});
await test('`#T` without a space is not a heading: no title, and the line stays text', () => {
  assert.deepEqual(one('#T\nBody text.'), { title: '', html: '<p>#T Body text.</p>' });
  assert.deepEqual(one('##T\nBody text.'), { title: '', html: '<p>##T Body text.</p>' });
});
await test('seven `#` are not a heading: no title, and the line stays text', () => {
  assert.deepEqual(one('####### T\nBody text.'), { title: '', html: '<p>####### T Body text.</p>' });
});
await test('four leading spaces are not a heading: no title, and the line stays text', () => {
  const b = one('    # T\nBody text.');
  assert.equal(b.title, '');
  assert.match(b.html, /# T/);
  assert.doesNotMatch(b.html, HEADING_TAG);
});

// ── only the first line ──────────────────────────────────────────────────────────────────────
await test('a heading on line 2 is body: no title, and it takes the body level (<h4>)', () => {
  for (const marks of ['#', '##', '###', '######']) {
    assert.deepEqual(one(`Intro line.\n\n${marks} Later`), { title: '', html: '<p>Intro line.</p>\n<h4>Later</h4>' }, marks);
  }
});
await test('🔴 under a `# ` title, later headings keep the body rule: shallowest <h4>, the rest follow, none past <h6>', () => {
  assert.deepEqual(one('# Title\n# Again\n\nText.\n\n## Deeper\n\n###### Deepest'),
    { title: 'Title', html: '<h4>Again</h4>\n<p>Text.</p>\n<h5>Deeper</h5>\n<h6>Deepest</h6>' });
});
await test('under a `## ` title, later headings keep the body rule (unchanged)', () => {
  assert.deepEqual(one('## Title\n## Again\n\nText.\n\n### Deeper\n\n# Shallowest'),
    { title: 'Title', html: '<h5>Again</h5>\n<p>Text.</p>\n<h6>Deeper</h6>\n<h4>Shallowest</h4>' });
});

// ── the shapes an ATX heading may take ───────────────────────────────────────────────────────
await test('🔴 a closed heading (`## T ##`) is the title "T": the closing marks are not part of it', () => {
  assert.deepEqual(one('## T ##\nBody text.'), { title: 'T', html: '<p>Body text.</p>' });
  assert.deepEqual(one('# T #########   \nBody text.'), { title: 'T', html: '<p>Body text.</p>' });
  assert.deepEqual(one('### Two words ###').title, 'Two words');
});
await test('marks that do not close the heading stay in the title', () => {
  assert.equal(one('## C#\nx').title, 'C#', 'no space before the mark');
  assert.equal(one('## Issue #4 is open\nx').title, 'Issue #4 is open', 'a mark in the middle');
});
await test('🔴 a closing run after a title that ends in `#` takes only the run', () => {
  assert.equal(one('## C# ##\nx').title, 'C#');
});
for (const indent of [' ', '  ', '   ']) {
  await test(`🔴 ${indent.length} leading space${indent.length > 1 ? 's' : ''} before the marks: still the title`, () => {
    assert.deepEqual(one(`${indent}# T\nBody text.`), { title: 'T', html: '<p>Body text.</p>' });
    assert.deepEqual(one(`${indent}## T\nBody text.`), { title: 'T', html: '<p>Body text.</p>' });
  });
}
await test('🔴 a tab after the marks, spaces around the text and a CRLF line end are all outside the title', () => {
  assert.deepEqual(one('#\tT\nBody text.'), { title: 'T', html: '<p>Body text.</p>' });
  assert.deepEqual(one('#    T   \nBody text.'), { title: 'T', html: '<p>Body text.</p>' });
  assert.equal(one('# T\r\nBody text.\r\n').title, 'T');
});

// ── the title is plain text ──────────────────────────────────────────────────────────────────
// sidebarBlocks hands the title over as the text that was typed; BlogSidebar.astro writes it as
// text (`<h3>{b.title}</h3>`), so the marks are printed and nothing in a title becomes markup.
for (const marks of ['#', '##', '####']) {
  await test(`${marks === '##' ? '' : '🔴 '}\`${marks} \` title with **bold** and a link: the text as typed, no markup`, () => {
    const b = one(`${marks} **Bold** and [a link](https://example.com/x)\nBody text.`);
    assert.deepEqual(b, { title: '**Bold** and [a link](https://example.com/x)', html: '<p>Body text.</p>' });
  });
}
await test('🔴 a title holding raw HTML is that text too (the component escapes it)', () => {
  assert.equal(one('# <b>Loud</b> & clear\nx').title, '<b>Loud</b> & clear');
});

// ── an empty heading ─────────────────────────────────────────────────────────────────────────
for (const first of ['#', '##', '######', '# ', '## ', '#   ', '# #', '## ##', '   #']) {
  await test(`${first === '## ' ? '' : '🔴 '}an empty heading (${JSON.stringify(first)}) gives no title and leaves nothing in the body`, () => {
    assert.deepEqual(one(`${first}\nBody text.`), { title: '', html: '<p>Body text.</p>' });
  });
}
await test('🔴 a block holding only an empty heading draws nothing at all', () => {
  assert.deepEqual(sidebarBlocks('#'), []);
  assert.deepEqual(sidebarBlocks('Before.\n---\n#\n---\nAfter.'), [
    { title: '', html: '<p>Before.</p>' },
    { title: '', html: '<p>After.</p>' },
  ]);
});

// ── what already had a title keeps its bytes ─────────────────────────────────────────────────
// Captured from sidebarBlocks before the rule was widened.
await test('blocks that already had a `## ` title return what they returned before', () => {
  const md = [
    '![Portrait of the author](/img/portrait.jpg)', '', '---', '',
    '## Work with me',
    'Write to [the studio](mailto:studio@example.com) or call [555-0100](tel:+15550100).',
    'Not a [refused link](javascript:void).',
    '---',
    '## Title A', '## Second B', 'Text.', '', '### Deeper C',
    '---',
    '##   Spaced out   ', 'x',
  ].join('\n');
  assert.deepEqual(sidebarBlocks(md), [
    { title: '', html: '<figure class="st-figure"><img class="st-img" src="/img/portrait.jpg" alt="Portrait of the author" loading="lazy" decoding="async"></figure>' },
    { title: 'Work with me', html: '<p>Write to <a href="mailto:studio@example.com">the studio</a> or call <a href="tel:+15550100">555-0100</a>. Not a refused link.</p>' },
    { title: 'Title A', html: '<h4>Second B</h4>\n<p>Text.</p>\n<h5>Deeper C</h5>' },
    { title: 'Spaced out', html: '<p>x</p>' },
  ]);
});
await test('an absent, empty or `false` value is no blocks', () => {
  for (const v of [undefined, null, '', '  \n ', 'false', '---\n\n---']) assert.deepEqual(sidebarBlocks(v), [], JSON.stringify(v));
});

console.log(`\nblog-sidebar-block-title: ${passed} passed`);
