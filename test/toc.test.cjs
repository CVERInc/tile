// Unit test for the table-of-contents model (pure logic, no DOM).
// tocHeadings(text) → [{ level, text, line }] for H1–H3 OUTSIDE fenced code.
const fs = require('fs');
const src = fs.readFileSync(require('path').join(__dirname, '..', 'packages', 'core', 'editor-core.js'), 'utf8');
function grab(name) { const i = src.indexOf('function ' + name); const end = src.indexOf('\n}', i); return src.slice(i, end + 2); }
// tocHeadings asks blockScan which lines are prose (tile#436), so both come in; FENCE is the regex blockScan reads.
eval(src.match(/^const FENCE = .*;$/m)[0].replace(/^const /, 'var '));
eval(grab('blockScan'));
eval(grab('tocHeadings'));
eval(grab('moveSection'));

let fail = 0;
const eq = (got, want, msg) => { if (JSON.stringify(got) !== JSON.stringify(want)) { fail++; console.log('  ✗', msg, '\n     got ', JSON.stringify(got), '\n     want', JSON.stringify(want)); } };

// H1–H3 with level + trimmed text + 0-based line index
eq(tocHeadings('# A\n## B\n### C'),
   [{ level: 1, text: 'A', line: 0 }, { level: 2, text: 'B', line: 1 }, { level: 3, text: 'C', line: 2 }],
   'H1/H2/H3 with level + line index');

// H4–H6 are ignored (TOC is H1–H3 only)
eq(tocHeadings('# A\n#### D\n##### E'), [{ level: 1, text: 'A', line: 0 }], 'H4+ ignored');

// body text, list markers, empty lines → not headings
eq(tocHeadings('intro\n- item\n\n## Real'), [{ level: 2, text: 'Real', line: 3 }], 'only real headings, line index counts blanks');

// '#' needs a space (so a bare '#tag' line is not a heading)
eq(tocHeadings('#tag not a heading\n# Yes'), [{ level: 1, text: 'Yes', line: 1 }], 'hash without space is not a heading');

// fenced code: '#' inside ``` / ~~~ is NOT a heading
eq(tocHeadings('# Real\n```\n# fake in code\n```\n## After'),
   [{ level: 1, text: 'Real', line: 0 }, { level: 2, text: 'After', line: 4 }],
   'headings inside a ``` fence are excluded');
eq(tocHeadings('~~~\n### nope\n~~~\n# ok'), [{ level: 1, text: 'ok', line: 3 }], '~~~ fence also excludes');

// trailing markers / extra spaces trimmed
eq(tocHeadings('##   Spaced  '), [{ level: 2, text: 'Spaced', line: 0 }], 'leading marker stripped, text trimmed');

// a heading's own id (`{#my-id}`) is not its text; anything that is not exactly the form is
eq(tocHeadings('# A {#a}\n## 標題 {#關於_1.b:c-d}  \n### C {#x y}\n## D{#d}\n## \\{#e}').map((h) => h.text),
   ['A', '標題', 'C {#x y}', 'D{#d}', '\\{#e}'], 'custom heading id left out of the outline');

// CJK heading text
eq(tocHeadings('# 標題\n## 子標題'), [{ level: 1, text: '標題', line: 0 }, { level: 2, text: '子標題', line: 1 }], 'CJK headings');

// tile#436: frontmatter is not prose — a YAML comment `# draft: true` is not a heading
eq(tocHeadings('---\ntitle: Notes\n# draft: true\ntags: [a]\n---\n# Intro\nBody text.'),
   [{ level: 1, text: 'Intro', line: 5 }], 'a # line inside frontmatter is not a heading');
// tile#436: a ``` line inside a ```` fence does not close it (CommonMark: same character, at least as long)
eq(tocHeadings('# A\n````md\n```\n# not a heading\n```\n````\n# B'),
   [{ level: 1, text: 'A', line: 0 }, { level: 1, text: 'B', line: 6 }], 'a shorter fence inside a ```` fence does not close it');

// ── moveSection: drag-reorder a section (oldIndex/newIndex = SortableJS semantics; levels never change) ──
eq(moveSection('# A\n# B\n# C\n# D', 0, 2), '# B\n# C\n# A\n# D', 'flat: move down lands after the target');
eq(moveSection('# A\n# B\n# C\n# D', 3, 1), '# A\n# D\n# B\n# C', 'flat: move up lands before the target');
eq(moveSection('# A\nbody a\n# B\nbody b', 1, 0), '# B\nbody b\n# A\nbody a', 'section carries its body lines');
eq(moveSection('# A\n## A1\n# B', 0, 2), '# B\n# A\n## A1', 'dragging an H1 carries its H2 child');
eq(moveSection('# A\n## A1\n## A2\n# B', 1, 3), '# A\n## A2\n# B\n## A1', 'dragging an H2 child out keeps it H2 (level unchanged)');
eq(moveSection('# A\n```\n# fake\n```\n# B', 0, 1), '# B\n# A\n```\n# fake\n```', 'a fenced block travels with its section, intact');
eq(moveSection('# A\n# B', 1, 1), '# A\n# B', 'no-op when oldIndex === newIndex');

// tile#436: a drag never moves a section into frontmatter or into a code block
eq(moveSection('---\ntitle: Notes\n# draft: true\n---\n# Intro\nBody.\n# Next\nMore.', 1, 0),
   '---\ntitle: Notes\n# draft: true\n---\n# Next\nMore.\n# Intro\nBody.', 'frontmatter stays whole when sections are reordered');
eq(moveSection('# A\n````\n```\n# x\n```\n````\n# B', 1, 0),
   '# B\n# A\n````\n```\n# x\n```\n````', 'a ```` block moves with its section, untouched');

console.log(fail ? (fail + ' failed') : 'all toc assertions pass');
process.exit(fail ? 1 : 0);
