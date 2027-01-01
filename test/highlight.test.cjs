#!/usr/bin/env node
/* tile-cssmd highlightCode Unit Tests (pure Node, no npm) — same loader approach as
 * cssmd.test.cjs: read the ES module, strip its `export {…}` footer, eval in a CommonJS
 * sandbox, assert.
 *
 * The failure that matters here is a WRONG paint, not a missing one: a reader cannot tell a
 * mis-tokenized keyword from a real one, and a highlighter that guesses is worse than one that
 * declines. So most of what follows is negative — an unknown language paints nothing, an
 * identifier that ends in a digit is not a number, a quote in markup text is not an attribute,
 * an unterminated quote does not swallow the rest of the block, and markdown marks inside a
 * fence stay literal.
 *
 * Run: node test/highlight.test.cjs
 */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('node:assert');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'packages', 'cssmd', f), 'utf8')
  .replace(/export\s*\{[\s\S]*?\};?\s*$/, '')    // drop the ESM export footer; functions become module-local
  .replace(/^import\s[\s\S]*?;\s*$/m, '');       // …and the import, since both files are evaluated together
const sandbox = {};
new Function('module', 'exports', read('cssmd.js') + read('highlight.js')
  + '\nObject.assign(module.exports, { highlightCode, knowsLanguage });')({ exports: sandbox }, sandbox);
const { highlightCode, knowsLanguage } = sandbox;

let pass = 0, fail = 0;
const eq = (a, b, msg) => { try { assert.strictEqual(a, b); pass++; } catch (_) { fail++; console.error('FAIL:', msg, '\n  got:', JSON.stringify(a), '\n  exp:', JSON.stringify(b)); } };
const ok = (c, msg) => { if (c) pass++; else { fail++; console.error('FAIL:', msg); } };

// ── the four token classes ──
eq(highlightCode('const x = 1;', 'js'),
  '<span class="tg-kw">const</span> x = <span class="tg-num">1</span>;', 'js: keyword + number');
ok(highlightCode('// a note\nx', 'js').startsWith('<span class="tg-com">// a note</span>'), 'js: line comment');
ok(highlightCode('/* a */ x', 'js').includes('<span class="tg-com">/* a */</span>'), 'js: block comment');
ok(highlightCode("s = 'hi'", 'js').includes('<span class="tg-str">\'hi\'</span>'), 'js: string');
ok(highlightCode('if [ -d x ]; then done', 'bash').includes('<span class="tg-kw">if</span>'), 'bash: keyword');
ok(highlightCode('# comment\nls', 'bash').includes('<span class="tg-com"># comment</span>'), 'bash: # comment');
ok(highlightCode('{"a": true}', 'json').includes('<span class="tg-kw">true</span>'), 'json: literal is a keyword');

// ── declining is a feature ──
eq(highlightCode('nothing here', 'nosuchlang'), 'nothing here', 'unknown language paints nothing');
eq(highlightCode('nothing here', ''), 'nothing here', 'absent language paints nothing');
eq(highlightCode('nothing here', null), 'nothing here', 'null language paints nothing');
ok(!knowsLanguage('brainfuck') && knowsLanguage('bash'), 'knowsLanguage answers before the wrapper is built');

// ── the ways a tokenizer paints the wrong word ──
eq(highlightCode('foo2 + 3', 'js'), 'foo2 + <span class="tg-num">3</span>',
  'an identifier ending in a digit is not a number');
eq(highlightCode('constant = 1', 'js'), 'constant = <span class="tg-num">1</span>',
  '`constant` is not the keyword `const`');
ok(highlightCode("echo don't\nls -la", 'bash').includes('ls -la'),
  'an unterminated quote stops at the end of its line, not the end of the block');
eq(highlightCode('he said "hi"', 'html'), 'he said "hi"',
  'a quote in markup TEXT is text, not an attribute value');
ok(!highlightCode('**bold** in a fence', 'js').includes('-b"'),
  'markdown marks inside a fence stay literal (the editor core leaves fences alone; this is the other side)');

// ── escaping (same contract as renderInlineMd: raw input is safe) ──
eq(highlightCode('<a href="x">', 'js'), '&lt;a href=<span class="tg-str">"x"</span>&gt;',
  'HTML-significant chars are escaped inside spans and out');
ok(highlightCode('<!-- <script> -->', 'html').includes('&lt;script&gt;'), 'markup comment body is escaped');

// ── diff ──
const d = highlightCode('@@ -1 +1 @@\n-old\n+new\n ctx', 'diff');
ok(d.includes('<span class="tg-hunk">@@ -1 +1 @@</span>'), 'diff: hunk header');
ok(d.includes('<span class="tg-del">-old</span>'), 'diff: deletion');
ok(d.includes('<span class="tg-ins">+new</span>'), 'diff: insertion');
ok(d.includes('\n ctx'), 'diff: a context line is left unwrapped');
ok(highlightCode('--- a/f\n+++ b/f', 'diff').includes('<span class="tg-hunk">--- a/f</span>'),
  'diff: `---` is a FILE HEADER, tested before the single-char `-`, or every diff opens deleted');

// ── markup ──
const h = highlightCode('<p class="x">hi</p><!-- c -->', 'html');
ok(h.includes('<span class="tg-kw">p</span>'), 'markup: tag name');
ok(h.includes('<span class="tg-str">"x"</span>'), 'markup: attribute value');
ok(h.includes('<span class="tg-com">&lt;!-- c --&gt;</span>'), 'markup: comment');

// ── css hex colours: one piece with the `#`, in a value only ──
const n = (t) => '<span class="tg-num">' + t + '</span>';
// every `#…` token painted as one number, in order
const hexes = (src, lang) => (highlightCode(src, lang || 'css').match(/<span class="tg-num">#[^<]*<\/span>/g) || [])
  .map((m) => m.replace(/<[^>]*>/g, ''));
const paints = (src, want, msg, lang) => eq(hexes(src, lang).join(' '), want, msg);

eq(highlightCode('color: #14a3b3;', 'css'), 'color: ' + n('#14a3b3') + ';', 'css: a hex colour is one piece, `#` included');
paints('a {\n  color: #fff;\n  background: #F5FCFB;\n  border-color: #abcd;\n}', '#fff #F5FCFB #abcd', 'css: 3, 4 and 6 digits');
paints('background: linear-gradient(90deg, #abc, #14a3b380)', '#abc #14a3b380', 'css: inside a function, 8 digits, no `;`');
paints('box-shadow:\n  0 0 0 1px #abc,\n  0 0 0 2px #def;', '#abc #def', 'css: a value over several lines');
paints(':root { --brand: #f5fcfb }', '#f5fcfb', 'css: custom property, last declaration without `;`');
paints('$brand: #fff;\n$map: (a: #abc, b: #def);', '#fff #abc #def', 'scss: variable and map', 'scss');
paints('@brand: #fff;', '#fff', 'less: variable', 'less');
paints('a{color:#fff}#feed{color:#abc}', '#fff #abc', 'css: minified, an id between two values stays plain');
paints('a {\n  color: #fff', '#fff', 'css: text cut off after a value');
paints('a {\n  background: #abc url("a{;}.png") /* { */ #def;\n}', '#abc #def', 'css: braces in a string or comment do not end the value');
paints('margin: #{$a} #fff #{$b};', '#fff', 'scss: interpolation does not end the value', 'scss');
paints('a { b: @{x} #fff; }', '#fff', 'less: interpolation does not end the value', 'less');
paints('a { color:#fff!important }', '#fff', 'css: before `!important`');
paints('a { color:/* c */#fff }', '#fff', 'css: right after a comment');

// at-rules and mixins take values up to their `{` or `;`; an id cannot start with a digit
for (const [src, want] of [
  ['@supports (color: #14a3b3ff) {', '#14a3b3ff'],
  ['@container style(--x: #14a3b3) {', '#14a3b3'],
  ['@mixin btn($bg: #fff, $fg: #14a3b3) {', '#fff #14a3b3'],
  ['@include btn(#14a3b3, #fff);', '#14a3b3 #fff'],
  ['a {\n  @include btn(#abc) {\n  }\n}', '#abc'],
  ['@return #14a3b3;', '#14a3b3'],
  ['@return #fff', '#fff'],
  ['@if $c == #14a3b3 {', '#14a3b3'],
  ['@if $c == #fff {', '#fff'],
  ['@each $n, $c in (a: #14a3b3) {', '#14a3b3'],
  ['@each $c in #fff, #000 {', '#fff #000'],
  ['/* a */\n@return #fff;', '#fff'],
  ['// it\'s the brand; {x}\n@include btn(#fff);', '#fff'],
  ['a: b; // note\n  // more\n  @return #fff;', '#fff'],
  ['.m(#14a3b3; 10px);', '#14a3b3'],
  ['.m(@c: #14a3b3) {', '#14a3b3'],
  ['.a when (@c = #000) {', '#000'],
]) paints(src, want, 'value: ' + JSON.stringify(src), 'scss');

for (const src of ['#feed {', '#add .x {', 'a:hover #bad {', 'a:hover #bad,\n#abc > #def {',
  '@media (min-width: 40em) {\n  #add { top: 0 }\n}', '.a {\n  &:hover #feed {\n    top: 0;\n  }\n}',
  'a:hover #bad #{$x} {', 'a:not(#add) {', '.a:hover /* ; */ #bad {', '.a:hover #bad[data-x=";"] {',
  '##{$x} {', 'a { color: #12345; }', 'a { color: #abcdefg; }', 'a { color: #fff-x; }', 'a { color: #addé; }',
  'a { fill: url(#add); }', 'a { mask: url(i.svg#add); }',
  'a { fill: url( #add ); }', 'a { fill: url(img/#add); }', 'a { fill: url(#123); }',
  '@extend #add;', '@at-root #add {', '@scope (#add) to (#bad) {', '@nest #add & {',
  '@supports selector(#add) {', '@supports not selector(a > #bad) {', '@{x} #bad {',
  '@media print {\n  #add {', '@include x;\n#feed {']) {
  paints(src, '', 'not a colour: ' + JSON.stringify(src), 'scss');
}
eq(highlightCode('#feed { top: 0 }', 'css'), '#feed { top: ' + n('0') + ' }', 'css: an id selector is left as plain text');
eq(highlightCode('a::after { content: "#fff <x>"; } /* #abc */', 'css'),
  'a::after { content: <span class="tg-str">"#fff &lt;x&gt;"</span>; } <span class="tg-com">/* #abc */</span>',
  'css: nothing is painted inside a string or a comment, and it stays escaped');
eq(highlightCode('x: #fff;', 'js'), 'x: #' + 'fff;', 'other languages: no hex colour');
eq(highlightCode('x = "y": #123', 'js'), 'x = <span class="tg-str">"y"</span>: #' + n('123'), 'other languages: digits as before');

// ── namespace-neutral, like the rest of this module ──
ok(highlightCode('const x', 'js', { prefix: 'gd' }).includes('class="gd-kw"'), 'prefix is host-chosen');

// ── the info string is a fence info string, not a bare name ──
ok(highlightCode('const x', 'js title="a.js"').includes('tg-kw'), 'only the first token of the info string names the language');
ok(highlightCode('const x', 'JS').includes('tg-kw'), 'language match is case-insensitive');

console.log(fail ? `\n✗ highlightCode: ${fail} failed, ${pass} passed` : `\n✓ highlightCode: ${pass} passed`);
process.exitCode = fail ? 1 : 0;
