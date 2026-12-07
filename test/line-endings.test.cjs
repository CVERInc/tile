// tile#432: a CRLF file must come back from the editor with the same bytes it went in with.
// The editor's DOM holds LF only: setting innerHTML runs the HTML parser, whose input preprocessing turns
// every CRLF and every lone CR into LF (WHATWG HTML, "normalize newlines"). Before the fix the lines went in
// with their CR still on, so each CRLF read back as two LFs. This models that one browser step and checks
// the round trip through the repo's own highlightMarkdown + mountEditor's line-ending helpers.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const src = fs.readFileSync(path.join(__dirname, '..', 'packages', 'core', 'editor-core.js'), 'utf8');
function grab(name) { const i = src.indexOf('function ' + name); const end = src.indexOf('\n}', i); return src.slice(i, end + 2); }
function escHtml(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
const cssmdSrc = fs.readFileSync(path.join(__dirname, '..', 'packages', 'cssmd', 'cssmd.js'), 'utf8')
  .replace(/export\s*\{[\s\S]*?\};?\s*$/, '').replace(/^function escHtml\(s\)[\s\S]*?\n\}\n/m, '');
eval(cssmdSrc);
eval(/const FENCE = \/.*?\/;/s.exec(src)[0].replace('const ', 'var '));
eval(grab('blockScan')); eval(grab('highlightLineParts')); eval(grab('highlightMarkdown'));
eval(grab('eolOf')); eval(grab('toLf')); eval(grab('ctrlText'));

const parserNewlines = (html) => html.replace(/\r\n/g, '\n').replace(/\r/g, '\n');   // the HTML parser's step
const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
function domText(html) {   // getText(): the line divs' textContent joined with '\n'
  const out = []; const re = /<div class="[^"]*">([\s\S]*?)<\/div>/g; let m;
  while ((m = re.exec(parserNewlines(html)))) out.push(m[1] === '<br>' ? '' : decode(m[1].replace(/<\/?span[^>]*>/g, '')));
  return out.join('\n');
}
// What mountEditor does with opts.text, and what rawValue() returns, with the DOM in between.
function roundTrip(fileText) {
  const eol = eolOf(fileText);
  const shown = domText(highlightMarkdown(toLf(fileText)));
  return { eol, shown, raw: eol === '\n' ? shown : shown.replace(/\n/g, eol), dirty: shown.replace(/\s+$/, '') !== toLf(fileText).replace(/\s+$/, '') };
}

const board = '---\r\nkanban-plugin: board\r\n---\r\n\r\n## Todo\r\n\r\n- [ ] a\r\n- [ ] b\r\n';
let r = roundTrip(board);
assert.strictEqual(r.raw, board, 'a CRLF board comes back byte for byte');
assert.strictEqual(r.shown.split('\n').length, board.split('\r\n').length, 'one editor line per file line, no blank line added');
assert.strictEqual(r.dirty, false, 'a CRLF file is not dirty the moment it is opened');

const doc = '# Title\r\n\r\n```js\r\nconst x = 1;\r\n```\r\n\r\n| a | b |\r\n| - | - |\r\n';
assert.strictEqual(roundTrip(doc).raw, doc, 'fences and tables keep their CRLF');

const lf = '# Title\n\nbody\n';
r = roundTrip(lf);
assert.strictEqual(r.eol, '\n'); assert.strictEqual(r.raw, lf, 'an LF file is unchanged');

// A file that mixes endings takes the one most of its lines use (the Mac host's LineEndings does the same
// per line; one rule is enough for the core, and it is never worse than doubling every line).
assert.strictEqual(eolOf('a\r\nb\r\nc\n'), '\r\n');
assert.strictEqual(eolOf('a\r\nb\nc\n'), '\n');
assert.strictEqual(eolOf(''), '\n');
// A lone CR cannot survive the DOM; the editor reads it as LF, and says so up front instead of after a save.
assert.strictEqual(toLf('one\rtwo\r\nthree'), 'one\ntwo\nthree');
assert.strictEqual(roundTrip('line one\rline two\n').dirty, false, 'a lone CR is not an edit on open');

// The rig's own line arithmetic (TOC, moveSection, table and task edits) works on the LF text even when
// rawValue() carries CRLF; an older ctrl without text() is normalised.
assert.strictEqual(ctrlText({ text: () => 'a\nb', rawValue: () => 'a\r\nb' }), 'a\nb');
assert.strictEqual(ctrlText({ rawValue: () => 'a\r\nb' }), 'a\nb');

// Wiring in mountEditor: the text goes in as LF, rawValue/getValue put the file's ending back, setText takes
// either, and no line-splitting caller reads rawValue() directly.
const mount = grab('mountEditor');
assert.match(mount, /const orig = toLf\(opts\.text \|\| ''\);/);
assert.match(mount, /getValue: \(\) => withEol\(/);
assert.match(mount, /rawValue: \(\) => withEol\(getText\(\)\)/);
assert.match(mount, /render\(toLf\(text\)\)/);
assert.doesNotMatch(src, /ctrl\.rawValue\(\)\.split\(|tocHeadings\(ctrl \? ctrl\.rawValue|const cur = ctrl\.rawValue\(\)/);

console.log('all line-ending assertions pass');
