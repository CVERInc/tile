// The text a photobook shows with a page's picture (captionText): the author's words as plain text,
// with no image markup in it. real-render/photobook-words.smoke.mjs looks at the built page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBook } from '../pagetile/book-core.js';
import { captionText } from './astro/src/lib/pagetile.mjs';

// a photobook page as the author writes it → what is shown with its picture
const shown = (...lines) => captionText(parseBook(['---', 'pagetile-book: true', 'source: photobook', '---', '# One', '## P', ...lines].join('\n')).chapters[0].pages[0].caption);

test('words keep their lines, and stay as they were written', () => {
  assert.equal(shown('![[a.jpg]]', 'One.', '', 'Two **bold** <b>&</b> [link](/x).', '  indented'), 'One.\n\nTwo **bold** <b>&</b> [link](/x).\n  indented');
  assert.equal(shown('![[a.jpg]]', 'kind: duo', 'Harbour.'), 'kind: duo\nHarbour.');
});
test('no text, no words', () => {
  assert.equal(shown('![[a.jpg]]'), '');
  assert.equal(shown('![[a.jpg]]', '   ', ''), '');
  assert.equal(captionText(undefined), '');
});
test('an embed the format left in the caption is not shown as text', () => {
  for (const line of ['  ![[b.jpg]]', '  ![b](b.jpg)', '![b](my photo.jpg)', '![[b.jpg]] ![[c.jpg|alt]]', '![b](b.jpg) ![[c.jpg]]', '[![b](b.jpg)](https://example.com/)', '<img src="b.jpg" alt="b">']) {
    assert.equal(shown('![[a.jpg]]', line), '', line);
    assert.equal(shown('![[a.jpg]]', 'Before.', '', line, '', 'After.'), 'Before.\n\nAfter.', line);
  }
  assert.equal(shown('![[a.jpg]]', 'See ![b](b.jpg) here'), 'See here');
  assert.equal(shown('![[a.jpg]]', '```', '![[b.jpg]]', '```'), '```\n```');
});
test('a line of nothing but openers costs what its length costs', () => {
  const t0 = performance.now();
  for (const run of ['![', '![[', '[', '](', '<img ', '![]('] ) captionText(run.repeat(40000));
  assert.ok(performance.now() - t0 < 2000);
});
test('an HTML comment is not shown, on one line or over several', () => {
  for (const note of [['<!-- a note -->'], ['<!-- a note', '', 'on lines -->'], ['  <!-- a --> <!-- b -->'], ['<!---->']]) {
    assert.equal(shown('![[a.jpg]]', ...note), '', note.join());
    assert.equal(shown('![[a.jpg]]', 'Before.', ...note, 'After.'), 'Before.\nAfter.', note.join());
  }
  assert.equal(shown('![[a.jpg]]', 'Early <!-- a note --> light<!-- b -->.'), 'Early light.');
  assert.equal(shown('![[a.jpg]]', 'Early <!-- a note', 'goes on --> light.'), 'Early light.');
  for (const note of ['<!-- a --!>', '<!-->', '<!--->']) assert.equal(shown('![[a.jpg]]', note + ' Words. <!-- b -->').trim(), 'Words.', note);
});
test('a comment never closed stays visible, and a layout line out of the vocabulary still does', () => {
  assert.equal(shown('![[a.jpg]]', '<!-- a --> One <!-- two', 'Three.'), 'One <!-- two\nThree.');
  assert.equal(shown('![[a.jpg]]', 'Arrow --> here.'), 'Arrow --> here.');
  assert.equal(shown('![[a.jpg]]', 'kind: duo', '<!-- a note -->', 'focus: left'), 'kind: duo\nfocus: left');
});
test('a run of comment openers costs what its length costs', () => {
  const t0 = performance.now();
  for (const run of ['<!--', '<!---->', '<!--' + '-'.repeat(20)].flatMap((open) => [open.repeat(100000), '-->' + open.repeat(100000), open.repeat(100000) + '--!>'])) captionText(run);
  assert.ok(performance.now() - t0 < 2000);
});
