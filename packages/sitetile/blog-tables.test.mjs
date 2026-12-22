import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';

const hasParser = existsSync(new URL('./astro/node_modules/parse5', import.meta.url));
const skip = !hasParser && 'renderer dependencies are not installed';
const open = '<div class="bl-table-scroll" role="region" tabindex="0" aria-labelledby="post-title">';

test('post table wrappers preserve markup and ignore table-like text', { skip }, async () => {
  const { scrollableTables } = await import('./astro/src/lib/blog-tables.mjs');
  const table = '<table class="st-table"><thead><tr><th scope="col">Width</th></tr></thead><tbody><tr><td>100</td></tr></tbody></table>';
  const text = '<p title="<table>">Before &amp; after</p><!-- <table></table> --><pre>&lt;table&gt;</pre>';
  assert.equal(scrollableTables(text), text);
  assert.equal(scrollableTables(text + table + text + table, 'post-title'), text + open + table + '</div>' + text + open + table + '</div>');
  assert.equal(scrollableTables(table + table, 'post-title'), open + table + '</div>' + open + table + '</div>');
  assert.equal(scrollableTables('<script>"<table></table>"</script>'), '<script>"<table></table>"</script>');
});

test('nested tables stay in their outer table scroll container', { skip }, async () => {
  const { scrollableTables } = await import('./astro/src/lib/blog-tables.mjs');
  const table = '<table><tr><td><table><caption>Inner</caption><tr><td>Nested</td></tr></table></td></tr></table>';
  assert.equal(scrollableTables(table, 'post-title'), open + table + '</div>');
});

for (const level of [2, 3, 4, 5, 6]) {
  test(`uncaptioned tables use the nearest preceding h${level} in the post body`, { skip }, async () => {
    const { scrollableTables } = await import('./astro/src/lib/blog-tables.mjs');
    const table = '<table><tr><td>Small</td></tr></table>';
    const heading = `<h${level}>Sizes <em>available</em></h${level}>`;
    const before = '<h2 id="earlier">Earlier</h2><section>';
    const between = '</section><p>Before</p>';
    const after = '<h2 id="later">Later</h2>';
    const wrapped = '<div class="bl-table-scroll" role="region" tabindex="0" aria-labelledby="bl-table-heading-1">';
    const input = before + heading + between + table + table + after;
    assert.equal(scrollableTables(input, 'post-title'),
      before + heading.replace('>', ' id="bl-table-heading-1">') + between
      + wrapped + table + '</div>' + wrapped + table + '</div>' + after);
  });
}

test('caption wins over a preceding heading; later headings name later tables only', { skip }, async () => {
  const { scrollableTables } = await import('./astro/src/lib/blog-tables.mjs');
  const table = '<table><tr><td>Small</td></tr></table>';
  const captioned = '<table><caption id="sizes">Sizes</caption><tr><td>Small</td></tr></table>';
  const first = '<h2 id="first">First</h2>';
  const second = '<h3 id="second">Second</h3>';
  const region = (id, html) => `<div class="bl-table-scroll" role="region" tabindex="0" aria-labelledby="${id}">${html}</div>`;
  assert.equal(scrollableTables(table + first + captioned + table + second + table, 'post-title'),
    region('post-title', table) + first + region('sizes', captioned) + region('first', table) + second + region('second', table));
});

test('generated caption and heading ids avoid all authored ids, including later nested content', { skip }, async () => {
  const { scrollableTables } = await import('./astro/src/lib/blog-tables.mjs');
  const input = '<h2 id="">Sizes</h2><table><tr><td>Small</td></tr></table>'
    + '<table><caption>Widths</caption><tr><td id="bl-table-heading-1">100</td></tr></table>'
    + '<p id="bl-table-caption-1">After</p>';
  const output = scrollableTables(input, 'post-title');
  assert.match(output, /<h2 id="bl-table-heading-2">Sizes<\/h2>/);
  assert.match(output, /aria-labelledby="bl-table-heading-2"/);
  assert.match(output, /<caption id="bl-table-caption-2">Widths<\/caption>/);
  assert.match(output, /aria-labelledby="bl-table-caption-2"/);
  assert.equal(output, scrollableTables(input, 'post-title'), 'ids are deterministic');
});

test('the article title id avoids body ids and labels a table before any heading', { skip }, async () => {
  const { scrollableTables, postTitleId } = await import('./astro/src/lib/blog-tables.mjs');
  const table = '<table><tr><td id="bl-post-title-1">Small</td></tr></table>';
  const after = '<h2 id="bl-post-title-2">Later</h2>';
  const id = postTitleId(table + after);
  assert.equal(id, 'bl-post-title-3');
  assert.equal(postTitleId(table + after), id);
  assert.equal(scrollableTables(table + after, id),
    `<div class="bl-table-scroll" role="region" tabindex="0" aria-labelledby="${id}">${table}</div>${after}`);
});

test('headings without accessible text are skipped when naming a table', { skip }, async () => {
  const { scrollableTables } = await import('./astro/src/lib/blog-tables.mjs');
  const table = '<table><tr><td>Small</td></tr></table>';
  const region = (id, html) => `<div class="bl-table-scroll" role="region" tabindex="0" aria-labelledby="${id}">${html}</div>`;
  const blank = ['<h2> \n </h2>', '<h3><img src="a.png" alt=""></h3>', '<h4><img src="b.png"></h4>', '<h5><img src="c.png" alt="  "> </h5>'];
  // Only empty headings before the table: fall back to the article title.
  assert.equal(scrollableTables(blank.join('') + table, 'post-title'), blank.join('') + region('post-title', table));
  // An earlier heading with text still names the table when the nearer ones are empty.
  const named = '<h2 id="sizes">Sizes</h2>';
  assert.equal(scrollableTables(named + blank.join('') + table, 'post-title'), named + blank.join('') + region('sizes', table));
  // A heading whose only content is an image with alt text has a name.
  const pictured = '<h3><img src="d.png" alt="Widths"></h3>';
  assert.equal(scrollableTables(named + pictured + table, 'post-title'),
    named + pictured.replace('<h3>', '<h3 id="bl-table-heading-1">') + region('bl-table-heading-1', table));
});

test('the scroll region is named by the table caption, and only by it', { skip }, async () => {
  const { scrollableTables } = await import('./astro/src/lib/blog-tables.mjs');
  const rows = '<tr><td>100</td></tr>';
  assert.equal(
    scrollableTables(`<table><caption>Measurements</caption>${rows}</table><table><caption class="c">Prices</caption>${rows}</table>`),
    '<div class="bl-table-scroll" role="region" tabindex="0" aria-labelledby="bl-table-caption-1">'
      + `<table><caption id="bl-table-caption-1">Measurements</caption>${rows}</table></div>`
      + '<div class="bl-table-scroll" role="region" tabindex="0" aria-labelledby="bl-table-caption-2">'
      + `<table><caption class="c" id="bl-table-caption-2">Prices</caption>${rows}</table></div>`);
  // An authored caption id is used as it is.
  const own = `<table><caption id="t&quot;1">Own</caption>${rows}</table>`;
  assert.equal(scrollableTables(own), `<div class="bl-table-scroll" role="region" tabindex="0" aria-labelledby="t&quot;1">${own}</div>`);
});

test('an h1 written in the post body names the table under it, ahead of an earlier h2', { skip }, async () => {
  const { scrollableTables } = await import('./astro/src/lib/blog-tables.mjs');
  const table = '<table><tr><td>Small</td></tr></table>';
  assert.equal(scrollableTables(`<h2>Intro</h2><h1>Specs</h1>${table}`, 'post-title'),
    '<h2>Intro</h2><h1 id="bl-table-heading-1">Specs</h1>'
      + `<div class="bl-table-scroll" role="region" tabindex="0" aria-labelledby="bl-table-heading-1">${table}</div>`);
});

test('nesting deeper than a call stack allows does not stop a post with a table', { skip }, async () => {
  const { scrollableTables, postTitleId } = await import('./astro/src/lib/blog-tables.mjs');
  const depth = 5000;
  const deep = (text) => '<small>'.repeat(depth) + text + '</small>'.repeat(depth);
  const table = '<table><tr><td>Small</td></tr></table>';
  const region = (id, html) => `<div class="bl-table-scroll" role="region" tabindex="0" aria-labelledby="${id}">${html}</div>`;
  // Deep nesting beside the table: the whole body is walked for ids, headings and tables.
  const beside = `<p>Start ${deep('visible')} end.</p>`;
  assert.equal(postTitleId(beside + table), 'bl-post-title-1');
  assert.equal(scrollableTables(beside + table, 'post-title'), beside + region('post-title', table));
  // Deep nesting inside a heading: its text is found, and an empty one is still skipped.
  const named = `<h2 id="sizes">${deep('Sizes')}</h2>`;
  const blank = `<h3>${deep(' ')}</h3>`;
  assert.equal(scrollableTables(named + blank + table, 'post-title'), named + blank + region('sizes', table));
  // A table inside the deep nesting is still found and wrapped.
  assert.equal(scrollableTables(`<div>${deep(table)}</div>`, 'post-title'), `<div>${deep(region('post-title', table))}</div>`);
});
