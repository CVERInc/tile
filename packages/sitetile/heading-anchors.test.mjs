// Custom heading ids: `## Title {#my-id}` gives the heading that id, and nothing on the site shows
// the braces.
//   run: node --test packages/sitetile/heading-anchors.test.mjs
//
// One fixture page puts the form on every kind of heading a page has, and both renderers draw it:
// renderSection (the string render) and packages/emit (what the Astro components print). A post goes
// through flowingHtml, the function the post page calls. Every "the braces are gone" assertion stands
// beside one that the heading's words are still there, so an empty output cannot pass.
import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire, register } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '../..');
const SITE_CORE = pathToFileURL(join(HERE, 'site-core.js')).href;
register('data:text/javascript,' + encodeURIComponent(
  `export function resolve(spec, ctx, next) {
     return spec === '@sitetile' ? { url: ${JSON.stringify(SITE_CORE)}, shortCircuit: true } : next(spec, ctx);
   }`), import.meta.url);
const core = await import(SITE_CORE);
const { parseSite, serializeSite, renderSiteToHtml, resolveHeadingIds, publicSections, splitHeadingId, bodyHtml, inlineHtml, deriveDescription, takeDropWarnings } = core;
const lib = (f) => import(pathToFileURL(join(HERE, 'astro/src/lib', f)).href);
const { flowingHtml, postHeadingIds, parsePost, sidebarBlocks, homeSections, footerWidgets, searchIndex } = await lib('blog.mjs');
const { derivePageDescription } = await lib('visible-text.mjs');
const { pageDoc, postDoc } = await lib('agent-artifacts.mjs');
const { applyTextEdit, sourceRevision } = await import('../dynamic-corals/text-edit/text-edit-source.mjs');

// Excerpts and page descriptions read the rendered page with parse5, one of the renderer's dependencies.
const parse5 = (() => { try { createRequire(join(HERE, 'astro/src/lib/visible-text.mjs')).resolve('parse5'); return true; } catch { return false; } })();
const needsParse5 = { skip: parse5 ? false : 'needs parse5 (npm ci in packages/sitetile/astro)' };

const page = (...lines) => ['---', 'sitetile-page: true', 'title: Fixture', '---', '', ...lines, ''].join('\n');
const idsOf = (html) => [...html.matchAll(/<([a-z][a-z0-9]*)\b[^>]*?\sid="([^"]*)"/g)].map((m) => [m[1], m[2]]);
const withId = (html, id) => idsOf(html).filter(([, x]) => x === id).map(([tag]) => tag);

test('the form: what is an id and what stays text', () => {
  for (const [raw, text, id] of [
    ['Title {#my-id}', 'Title', 'my-id'],
    ['Title   {#a_b.c:d-9}  ', 'Title', 'a_b.c:d-9'],
    ['標題 {#關於我們}', '標題', '關於我們'],
    ['Title\t{#Ünï}', 'Title', 'Ünï'],
    ['Set {x} {#y}', 'Set {x}', 'y'],
  ]) assert.deepEqual(splitHeadingId(raw), { text, id }, raw);
  for (const raw of ['Title', 'Title{#x}', 'Title \\{#x}', 'Title {#}', 'Title {#a b}', 'Title {#a/b}', 'Title {#a"b}',
    'Title {#a<b}', 'Title {.cls}', 'Title {#x .cls}', 'Title { #x}', 'Title {#x} more', 'Title {#x', '{#x}', '  {#x}', '']) {
    assert.deepEqual(splitHeadingId(raw), { text: raw, id: '' }, raw);
  }
});

test('levels 1 to 6 carry the id, in a section body and in a post', () => {
  for (let n = 1; n <= 6; n++) {
    const line = '#'.repeat(n) + ` Level *${n}* {#lv-${n}}`;
    const want = `<h${n} id="lv-${n}">Level ${inlineHtml(`*${n}*`)}</h${n}>`;
    assert.equal(bodyHtml(line), want);
    assert.equal(flowingHtml('before\n\n' + line + '\nafter'), `<p>before</p>\n${want}<p>after</p>`.replace('\n', n < 5 ? '' : '\n').replace('<p>after', n < 5 ? '<p>after' : '\n<p>after'));
  }
});

test('text that is not the form renders as the same text did, escaped form included', () => {
  for (const tail of ['{#a b}', '{#}', '{.x}', '{#x} more']) {
    assert.equal(bodyHtml('### T ' + tail), `<h3>T ${tail}</h3>`);
    assert.equal(flowingHtml('## T ' + tail), `<h2>T ${tail}</h2>`);
  }
  for (const html of [bodyHtml('### T \\{#x}'), flowingHtml('## T \\{#x}')]) {
    assert.deepEqual(idsOf(html), []);
    assert.match(html.replace(/<[^>]*>/g, ''), /\{#x\}/);
  }
  assert.match(bodyHtml('```\n## T {#x}\n```'), /## T \{#x\}/);
  assert.match(bodyHtml('a paragraph {#x}'), /^<p>a paragraph \{#x\}<\/p>$/);
});

// Every kind of heading the parser lifts out of the Markdown, and the element that shows its words.
const EVERY = page(
  '## Words *here* {#t-prose}', '### Inside {#b-prose}', 'text',
  '## Cells {#t-grid}', '%% sitetile: grid %%', 'lead', '### Cell one →/one "Go" [New] {#c-grid}', 'body', '', '#### Deep {#b-cell}',
  '## Pictures {#t-gallery}', '%% sitetile: gallery %%', '### Shot {#c-gallery}', '![a](/a.png)',
  '## Slides {#t-carousel}', '%% sitetile: carousel %%', '### Slide {#c-carousel}', '![a](/a.png)',
  '## Team {#t-people}', '%% sitetile: people %%', '### Staff {#g-people}', '#### Ann →/ann [Lead] {#p-people}', 'bio',
  '## Work {#t-collection}', '%% sitetile: collection %%', '### Tools {#g-collection}', '#### Saw →/saw "v1" {#i-collection}', 'cuts',
  '### More', '#### Nail', 'joins',
  '## Years {#t-timeline}', '%% sitetile: timeline %%', '### 2019 {#e-year}', '#### Began {#e-title}', 'it',
  '## Asked {#t-faq}', '%% sitetile: faq %%', '### Why? {#q-faq}', 'because',
  '## Write {#t-form}', '%% sitetile: form %%', '### Mail {email required} {#f-form}', '### Note {textarea}',
  '## Act {#t-cta}', '%% sitetile: cta button="Go"→/go %%', 'now',
  '## Follow {#t-social}', '%% sitetile: social %%', '[X](https://example.com/x)',
  '## Tags {#t-tagcloud}', '%% sitetile: tagcloud %%', '- [a](/a)',
  '## Blogroll {#t-links}', '%% sitetile: links %%', '- [Ex](https://example.com) — good',
  '## Big {#t-hero}', '%% sitetile: hero %%', 'hello',
  '## Terms {#t-ordered}', '%% sitetile: prose ordered %%', '### Clause {#o-clause}', 'law',
);
const EXPECT = {
  't-prose': 'h1', 'b-prose': 'h3', 't-grid': 'h2', 'c-grid': 'h3', 'b-cell': 'h4', 't-gallery': 'h2', 'c-gallery': 'h3',
  't-carousel': 'h2', 'c-carousel': 'h3', 't-people': 'h2', 'g-people': 'p', 'p-people': 'h3', 't-collection': 'h2',
  'g-collection': 'p', 'i-collection': 'h3', 't-timeline': 'h2', 'e-year': 'p', 'e-title': 'h3', 't-faq': 'h2', 'q-faq': 'summary',
  't-form': 'h2', 'f-form': 'label', 't-cta': 'h2', 't-social': 'h2', 't-tagcloud': 'h2', 't-links': 'h2', 't-hero': 'h2',
  't-ordered': 'h2', 'o-clause': 'h2',
};

test('every kind of heading carries its id once, on the element that shows its words', () => {
  const site = parseSite(EVERY);
  const html = renderSiteToHtml(site);
  for (const [id, tag] of Object.entries(EXPECT)) assert.deepEqual(withId(html, id), [tag], id);
  assert.doesNotMatch(html, /\{#/);
  assert.match(html, /<h3 id="c-grid">Cell one<\/h3>/);
  assert.match(html, /href="#g-collection"/);   // the category pill follows its group
  assert.match(html, /href="#group-more"/);     // …and a group without the form keeps the slug it had
  assert.deepEqual(site.headingIds.taken.map((x) => x.id), Object.keys(EXPECT));
  assert.deepEqual(site.headingIds.refused, []);
  assert.deepEqual(site.headingIds.taken[4], { id: 'b-cell', heading: 'Deep', section: 's2-cells' });
});

test('the emitters the built page uses print the same ids as the string render', async () => {
  const site = parseSite(EVERY);
  const ctx = { hero: false, index: 0, inline: inlineHtml, block: bodyHtml, cellBlock: core.gridCellBodyHtml };
  const params = {
    people: { shape: 'avatar' }, collection: { link: null, ui: { updated: (x) => x, gh: 'GitHub', learn: 'More' } },
    hero: { media: 'avatar', layout: null, marqueeWords: [], layerList: [], logo: null, bgOk: null },
    form: { submit: 'Send', isInbox: false, method: 'post', copy: {} }, tagcloud: { tags: [] },
  };
  const name = (t) => 'emit' + t[0].toUpperCase() + t.slice(1);
  let seen = 0;
  for (const s of resolveHeadingIds(site).sections) {
    if (s.type === 'cta') continue;   // Cta.astro has no emitter; the built-page test below draws it
    const emit = (await import(`../emit/${s.type}.mjs`))[name(s.type)];
    const parts = core.linksParts(s.body), social = core.socialParts(s.body);
    const html = emit(s, { ...parts, ...social, cells: s.cells, ordered: /ordered/.test(s.params), ...params[s.type] }, ctx);
    const want = site.headingIds.taken.filter((x) => x.section === s.id).map((x) => x.id);
    for (const id of want) { assert.equal(withId(html, id).length, 1, `${s.type} ${id}`); seen++; }
    assert.doesNotMatch(html, /\{#/, s.type);
  }
  assert.equal(seen, Object.keys(EXPECT).length - 1);
});

test('the section slug, titles and derived texts never hold the form', needsParse5, () => {
  const md = page('## About us {#about}', 'text', '## Plain title', 'text', '## A {b} c', 'text');
  const site = parseSite(md);
  assert.deepEqual(site.sections.map((s) => [s.id, s.title]), [['s1-about-us', 'About us'], ['s2-plain-title', 'Plain title'], ['s3-a-b-c', 'A {b} c']]);
  assert.deepEqual(site.sections.map((s) => s.anchor), ['about', undefined, undefined]);
  const only = parseSite(page('## T {#t}', '### First words {#w}', '', 'then prose')).sections;
  for (const text of [deriveDescription(only), derivePageDescription(only)]) {
    assert.match(text, /First words/);
    assert.doesNotMatch(text, /[{}]|#w/);   // the description reader drops the `#` itself
  }
  const doc = pageDoc({ path: '/x', title: 'X', sections: parseSite(EVERY).sections });
  assert.match(doc.body, /### Inside\n/);
  assert.match(doc.body, /### Cells|## Cells/);
  assert.doesNotMatch(doc.body + doc.summary, /\{#/);
  const home = { '/content/home.md': page('## Popular {#pop}', '- [One](/one)') };
  assert.equal(footerWidgets(home).popular.heading, 'Popular');
});

test('a post: ids on the page, none of the form in its excerpt, search record or Markdown twin', needsParse5, () => {
  const raw = ['---', 'title: Post', 'date: 2026-01-02', '---', '## Start {#start}', '#tag line', 'Opening words.', '', '##### Small {#small}', 'More.'].join('\n');
  const post = parsePost('post', raw);
  assert.deepEqual(idsOf(flowingHtml(post.body)), [['h2', 'start'], ['h5', 'small']]);
  const doc = postDoc({ path: '/blog/post', post });
  assert.match(doc.body, /## Start\n/);
  // a post opens a heading right under a paragraph line; its Markdown twin loses the form there too
  const glued = parsePost('post', '---\ntitle: P\n---\nintro\n```\n## code {#c}\n```\nwords\n### Glued {#glued}\ntext\n\n###### Deep {#deep}\n');
  assert.deepEqual(idsOf(flowingHtml(glued.body)), [['h3', 'glued'], ['h6', 'deep']]);
  const twin = postDoc({ path: '/blog/p', post: glued }).body;
  assert.match(twin, /words\n### Glued\ntext\n\n###### Deep$/);
  assert.match(twin, /## code \{#c\}/);
  const record = JSON.stringify([post.excerpt, post.excerptText, post.description, searchIndex([post], {}), doc]);
  assert.match(record, /Opening words/);
  assert.doesNotMatch(record, /\{#/);
  // the excerpt drops what it drops without the form: the heading and the hashtag line
  // (the second body has no level-5 heading: with one, an excerpt keeps its hashtag line either way)
  for (const md of [raw, raw.replace('##### Small {#small}\n', '')]) {
    assert.equal(parsePost('post', md).excerptText, parsePost('post', md.replace(/ \{#\w+\}/g, '')).excerptText);
  }
  assert.equal(parsePost('post', raw.replace('##### Small {#small}\n', '')).excerptText, 'Opening words. More.');
});

test('a duplicate id: the first heading in page order keeps it, across sections and cells', () => {
  const md = page('## One', '### Body {#same}', 'x', '## Two {#same}', '%% sitetile: grid %%', '### Cell {#same}', 'y', '### Other {#other}', '## Three', '### Again {#other}');
  const site = parseSite(md);
  const html = renderSiteToHtml(site);
  assert.deepEqual(withId(html, 'same'), ['h3']);
  assert.match(html, /<h3 id="same">Body<\/h3>/);
  assert.match(html, /<h2>Two<\/h2>/);
  assert.match(html, /<h3 id="other">Other<\/h3>/);
  assert.match(html, /<h3>Again<\/h3>/);
  assert.doesNotMatch(html, /\{#/);
  assert.deepEqual(site.headingIds, {
    taken: [{ id: 'same', heading: 'Body', section: 's1-one' }, { id: 'other', heading: 'Other', section: 's2-two' }],
    refused: [
      { id: 'same', heading: 'Two', reason: 'duplicate', section: 's2-two' },
      { id: 'same', heading: 'Cell', reason: 'duplicate', section: 's2-two' },
      { id: 'other', heading: 'Again', reason: 'duplicate', section: 's3-three' },
    ],
  });
  const post = '## A {#x}\n\ntext\n\n##### B {#x}\n\n### C {#X}';
  assert.equal(flowingHtml(post), '<h2 id="x">A</h2><p>text</p>\n<h5>B</h5><h3 id="X">C</h3>');
  assert.deepEqual(postHeadingIds(post), { taken: [{ id: 'x', heading: 'A' }, { id: 'X', heading: 'C' }], refused: [{ id: 'x', heading: 'B', reason: 'duplicate' }] });
});

test('a clause right under a paragraph line, and one in a fence, are asked like any heading of an ordered section', () => {
  const md = page('## Terms {#x}', '%% sitetile: prose ordered %%', 'lead', '### One {#x}', 'law', '### Two {#s1}', 'law', '', '#### Under {#x}', 'law', '### Three {#ok}', 'law', '```', '### Four {#ok}', '```');
  const site = parseSite(md);
  const html = renderSiteToHtml(site);
  assert.deepEqual(['x', 's1', 'ok'].map((id) => withId(html, id)), [['h1'], [], ['h2']]);
  assert.match(html, /<h2>One<\/h2>.*<h2>Two<\/h2>.*<h4>Under<\/h4>.*<h2 id="ok">Three<\/h2>.*<h2>Four<\/h2>/s);
  assert.deepEqual(site.headingIds.taken.map((x) => x.id), ['x', 'ok']);
  assert.deepEqual(site.headingIds.refused.map((x) => [x.heading, x.reason]), [['One', 'duplicate'], ['Two', 'engine'], ['Under', 'duplicate'], ['Four', 'duplicate']]);
  for (const text of [pageDoc({ path: '/x', title: 'X', summary: 'S', sections: site.sections }).body, deriveDescription(site.sections)]) {
    assert.match(text, /One.*Three/s);
    assert.doesNotMatch(text, /[{}]/);
  }
});

test('a heading right under a card\'s cover image is asked too: the card draws the image elsewhere', () => {
  const cell = (...body) => ['### Card', ...body, 'words'];
  const md = page('## Top {#x}', '%% sitetile: gallery %%', ...cell('![a](/a.png)', '#### Shot {#x}'),
    '## Grid', '%% sitetile: grid cards=image %%', ...cell('![a](/a.png)', '', '', '#### Wide {#s1}', '', '#### Same line {#ok}'), ...cell('![a](/a.png) #### Beside {#ok}'),
    '## Slides', '%% sitetile: carousel %%', ...cell('#### Before {#before}', '![a](/a.png)', '#### Slide {#x}'),
    '## Team', '%% sitetile: people %%', ...cell('![a](/a.png)', '#### Person {#ok}'));
  const site = parseSite(md);
  const html = renderSiteToHtml(site);
  assert.deepEqual(['x', 's1', 'ok', 'before'].map((id) => withId(html, id).length), [1, 0, 1, 1]);
  assert.doesNotMatch(html, /\{#/);
  assert.deepEqual(site.headingIds.taken.map((x) => x.heading), ['Top', 'Same line', 'Before']);
  assert.deepEqual(site.headingIds.refused.map((x) => [x.heading, x.reason]), [['Shot', 'duplicate'], ['Wide', 'engine'], ['Beside', 'duplicate'], ['Slide', 'duplicate'], ['Person', 'duplicate']]);
  assert.doesNotMatch(pageDoc({ path: '/x', title: 'X', summary: 'S', sections: site.sections }).body, /\{#/);
  // a plain grid cell keeps the image in its body, so there the same line is a paragraph's, not a heading
  const plain = parseSite(page('## G', '%% sitetile: grid %%', ...cell('![a](/a.png)', '#### T {#t}')));
  assert.equal('headingIds' in plain, false);
  assert.match(renderSiteToHtml(plain), /#### T \{#t\}/);
});

test("the engine's own ids win: the heading gets none and the page still has each id once", () => {
  const taken = ['s1', 's2-two', 's12-anything', 'style-1', 'st-form-0-f1', 'rf-nav', 'dc-x', 'bl-post-title-1', 'inbox-not-claimed-0', 'group-tools', 'group-more'];
  const md = page('## Two', '%% sitetile: collection %%', '### Tools {#group-tools}', '#### Saw', 'x', '### More', '#### Nail', 'y', '## Body',
    ...taken.map((id, i) => `### H${i} {#${id}}`));
  const site = parseSite(md);
  const html = renderSiteToHtml(site);
  assert.equal(new Set(idsOf(html).map(([, id]) => id)).size, idsOf(html).length);
  assert.deepEqual(withId(html, 'group-tools'), ['p']);
  assert.deepEqual(withId(html, 's1-two'), ['section']);
  taken.forEach((_, i) => assert.match(html, new RegExp(`<h3>H${i}</h3>`)));
  assert.deepEqual(site.headingIds.taken, []);
  assert.deepEqual(site.headingIds.refused.map((x) => [x.id, x.reason]), ['group-tools', ...taken].map((id) => [id, 'engine']));
  // near misses are the author's to use
  for (const id of ['s', 'story', 's1x', 'sN', 'style', 'styles-1', 'group-x', 'stage', 'inbox']) assert.equal(bodyHtml(`## T {#${id}}`), `<h2 id="${id}">T</h2>`);
});

test('a heading that draws no words takes no id, and says so', () => {
  const site = parseSite(page('## Raw {#raw}', '%% sitetile: embed %%', '<style>a{color:red}</style><b>x</b>', '## Pics', '%% sitetile: gallery %%', '### ![alt](/a.png) {#pic}', 'cap', '## Next {#raw}', 'x'));
  assert.deepEqual(site.headingIds.refused.map((x) => [x.id, x.reason]), [['raw', 'no-heading'], ['pic', 'no-heading']]);
  assert.deepEqual(site.headingIds.taken, [{ id: 'raw', heading: 'Next', section: 's3-next' }]);
  const html = renderSiteToHtml(site);
  assert.deepEqual(withId(html, 'raw'), ['h2']);
  assert.doesNotMatch(html, /\{#/);
});

test('a save writes every id back where it was, refused ones too', () => {
  const wordless = page('## G', '%% sitetile: grid %%', '### →/one {#a}', 'x', '### [New] {#b}', 'y');
  for (const md of [EVERY, wordless, page('## A {#x}', '### B {#x}', 'text'), page('## A {#s1}', 'text')]) {
    const once = serializeSite(parseSite(md));
    assert.deepEqual(once.match(/\{#[^}]*\}/g), md.match(/\{#[^}]*\}/g));
    assert.equal(serializeSite(parseSite(once)), once);
    assert.equal(renderSiteToHtml(parseSite(once)), renderSiteToHtml(parseSite(md)));
  }
});

test('a text edit in the preview keeps the heading its id', () => {
  const md = page('## Old title {#keep}', '### Old inside {#in}', 'text');
  const at = (words) => md.split('\n').findIndex((l) => l.includes(words));
  const n = at('Old title');
  const res = applyTextEdit(md, { anchor: { section: 's1-old-title', start: n, end: n }, before: 'Old title', after: 'New title', revision: sourceRevision(md) });
  assert.equal(res.ok, true, res.reason);
  assert.equal(res.markdown, md.replace('Old title', 'New title'));
});

// A page whose sections ask for names with `id=` too: one a heading takes, one of its own, and one that a
// refused heading asked for (a cell that is only a picture draws no words, so its name stays free).
const BESIDE = page('## Visit', '%% sitetile: prose id=visit %%', 'text', '## Hours {#hours}', '%% sitetile: prose id=open %%', 'text',
  '## Pictures', '%% sitetile: gallery %%', '### ![alt](/a.png) {#pic}', 'cap', '## More', '%% sitetile: prose id=pic %%', 'text',
  '## Last', '### Inside {#visit}', 'text');
const BESIDE_SECTIONS = ['s1-visit', 'open', 's3-pictures', 'pic', 's5-last'];
const sectionsOf = (html) => idsOf(html).filter(([tag, id]) => tag === 'section' && !id.startsWith('signet-')).map(([, id]) => id);

test("beside a section's `id=`: the heading's id is settled first, and every id is on the page once", () => {
  const said = [];
  const html = renderSiteToHtml(parseSite(BESIDE), { path: '/x', report: (m) => said.push(m) });
  assert.deepEqual(sectionsOf(html), BESIDE_SECTIONS);
  assert.deepEqual([withId(html, 'visit'), withId(html, 'hours'), withId(html, 'pic')], [['h3'], ['h2'], ['section']]);
  assert.equal(said.length, 1, said.join('\n'));
  assert.match(said[0], /section s1-visit: id "visit" is already used by section s5-last/);
  assert.deepEqual(publicSections(resolveHeadingIds(parseSite(BESIDE)).sections).sections.map((s) => s.id), BESIDE_SECTIONS);
});

test('a text edit finds a section by the name its page printed, whoever else asked for that name', () => {
  const n = BESIDE.split('\n').indexOf('## More');
  const res = applyTextEdit(BESIDE, { anchor: { section: 'pic', start: n, end: n }, before: 'More', after: 'Less', revision: sourceRevision(BESIDE) });
  assert.deepEqual([res.ok, res.reason, res.section], [true, undefined, 'pic']);
  assert.equal(res.markdown, BESIDE.replace('## More', '## Less'));
});

test('a sidebar block shows its heading words and gives no id: the page beside it owns those', () => {
  const [block] = sidebarBlocks('## Contact {#contact}\n\n### Hours {#hours}\n\nNine to five');
  assert.equal(block.title, 'Contact');
  assert.equal(block.html, '<h4>Hours</h4>\n<p>Nine to five</p>');
});

test('the curated home sections under a post list are settled like a page', () => {
  const sections = homeSections({ '/content/home.md': page('## One {#x}', 'a', '## Two {#x}', 'b') });
  assert.deepEqual(sections.map((s) => [s.title, s.anchor]), [['One', 'x'], ['Two', undefined]]);
});

test('asking who gets which id leaves no trace: refused links are recorded once', () => {
  takeDropWarnings();
  renderSiteToHtml(parseSite(page('## T', '### H {#h}', '[bad](javascript:x) words')));
  const withForm = takeDropWarnings().length;
  renderSiteToHtml(parseSite(page('## T', '### H', '[bad](javascript:x) words')));
  assert.equal(withForm, takeDropWarnings().length);
  assert.notEqual(withForm, 0);
});

test('a page without the form is untouched: nothing new in its model, and the same sections are drawn', () => {
  const files = execFileSync('git', ['ls-files', '-z', '*.md'], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean);
  let headings = 0;
  for (const f of files) {
    const md = readFileSync(join(ROOT, f), 'utf8');
    if (/^#{1,6}\s.*\s\{#[^}]*\}\s*$/m.test(md)) continue;
    const site = parseSite(md);
    assert.equal('headingIds' in site, false, f);
    assert.equal(resolveHeadingIds(site).sections, site.sections, f);
    assert.doesNotMatch(JSON.stringify(site), /"(?:anchor|titleAnchor|ids)":/, f);
    assert.doesNotMatch(flowingHtml(md), /<h[1-6] id=/, f);
    headings += site.sections.length;
  }
  assert.notEqual(headings, 0);
});

const deps = existsSync(join(HERE, 'astro/node_modules'));
test('a built site: page and post carry the ids, no file shows the braces', { skip: deps ? false : 'needs packages/sitetile/astro/node_modules' }, async () => {
  const { buildSite } = await import('../build/index.mjs');
  const { mkdirSync, readdirSync } = await import('node:fs');
  const box = mkdtempSync(join(tmpdir(), 'heading-anchors-'));
  const [ir, blog, out] = ['ir', 'blog', 'out'].map((d) => join(box, d));
  mkdirSync(ir); mkdirSync(blog);
  writeFileSync(join(ir, '_site.md'), '---\ntitle: Example\npackages: blog\nblog-search: true\n---\n');
  writeFileSync(join(ir, 'home.md'), EVERY + '\n## Twice\n\n### Late {#t-prose}\n');
  writeFileSync(join(ir, 'beside.md'), BESIDE);
  writeFileSync(join(blog, 'first.md'), '---\ntitle: First\ndate: 2026-01-02\n---\n## Start {#start}\n\nOpening words.\n\n### Again {#start}\n');
  await buildSite({ irDir: ir, blogDir: blog, outDir: out, engineDir: ROOT, siteUrl: 'https://example.com' });
  const read = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? read(join(dir, e.name)) : [join(dir, e.name)]));
  const files = read(out).filter((f) => /\.(html|json|xml|txt|md)$/.test(f));
  const home = readFileSync(join(out, 'index.html'), 'utf8');
  for (const [id, tag] of Object.entries(EXPECT)) assert.deepEqual(withId(home, id), [tag], id);
  const beside = readFileSync(join(out, 'beside/index.html'), 'utf8');
  assert.deepEqual(sectionsOf(beside), BESIDE_SECTIONS);
  assert.deepEqual([withId(beside, 'visit'), withId(beside, 'pic')], [['h3'], ['section']]);
  // the sitemap names each page once, by its plain address: an id is never a second one
  const locs = [...readFileSync(join(out, 'sitemap.xml'), 'utf8').matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]);
  assert.ok(locs.some((u) => /\/beside\/?$/.test(u)), locs.join(' '));
  assert.deepEqual(locs.filter((u, i) => u.includes('#') || locs.indexOf(u) !== i), []);
  const post = files.map((f) => readFileSync(f, 'utf8')).find((h) => /<h2 id="start">Start<\/h2>/.test(h));
  assert.ok(post, 'the post page carries its id');
  assert.deepEqual(withId(post, 'start'), ['h2']);
  for (const f of files) assert.doesNotMatch(readFileSync(f, 'utf8'), /\{#(?:start|[a-z]-[a-z]+)\}/, f.slice(out.length));
});
