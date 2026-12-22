// renderFirstTile: one person's first front tile, drawn on its own, so several people's tiles can share a page.
// run: node --test cardtile-first-tile.test.mjs
//
// What is pinned here:
//   · everything that differs per person is on the tile's own wrapper, never on :root / html / body;
//   · the stylesheet is returned apart from the markup and is the same bytes for everybody;
//   · nothing in one person's markup can meet another person's: no element ids, no in-page targets;
//   · a tile that opened a back is a plain link to the address the caller passed;
//   · emptiness is reported with a reason, and the kinds that cannot stand alone say so;
//   · author input cannot leave the wrapper's attributes or its style;
//   · the steps that read the renderer's output refuse output that has drifted (`reason: 'markup'`).
import assert from 'node:assert/strict';
import test from 'node:test';
import { renderFirstTile } from './cardtile-first-tile.mjs';
import * as FT from './cardtile-first-tile.mjs';
import { NATIVE_CSS, REL_OWN } from './card-render.mjs';
import { parseCard } from './card-core.js';
import { tokens, DEFAULT_ACCENT } from './colour.mjs';
import { buildSandboxCard } from './w/sandbox-i18n.mjs';
import { isTemplateOnly } from './card-blank.mjs';

const ADDR_A = 'https://cards.example/person-a';
const ADDR_B = 'https://cards.example/person-b';
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

/** a Cards file: frontmatter lines, front tile lines, then whatever follows (backs, assets) */
const cards = ({ fm = [], tiles = [], rest = [] } = {}) => ['---', 'card-page: someone', ...fm, '---', '## cards', ...tiles, ...rest].join('\n') + '\n';
const ABOUT = ['## back: about | About', '- [ ] %% card: text %% More about this person'];
// the tile under test first, then one authored tile, so the file is never the untouched starter
const tile = (line, extra = {}) => cards({ fm: ['title: Someone'], tiles: [`- [ ] %% card: ${line}`, '- [ ] %% card: text %% Words this person wrote'], ...extra });

/** the wrapper's opening tag, read strictly: any attribute this does not expect fails the match */
const WRAPPER = /^<article class="st-tile-solo" data-theme="(light|dark|auto)"(?: lang="([A-Za-z0-9-]+)")?(?: aria-label="([^"<>]*)")? style="([^"<>]*)">/;
const wrapperOf = (html) => {
  const m = WRAPPER.exec(html);
  assert.ok(m, `the markup opens with the wrapper and nothing else: ${html.slice(0, 200)}`);
  assert.ok(html.endsWith('</article>'), 'and closes with it');
  return { theme: m[1], lang: m[2], label: m[3], style: m[4], decls: Object.fromEntries(m[4].split(';').filter(Boolean).map((d) => { const i = d.indexOf(':'); return [d.slice(0, i), d.slice(i + 1)]; })) };
};
const count = (s, part) => s.split(part).length - 1;
const idsOf = (html) => [...html.matchAll(/\sid="([^"]*)"/g)].map((m) => m[1]);
// a selector naming the document itself (`.st-cell-body` and the like are not that)
const PAGE_SELECTOR = /(?:^|[\s,{}>+~])(?::root|html|body)(?![\w-])/;

const personA = cards({
  fm: ['title: Person A', "accent: '#ff0066'", 'theme: light', 'radius: square', 'header: left', 'icons: mono', 'lang: en'],
  tiles: ['- [ ] %% card: profile w=6 chips="one,two" back=#about %% Writes about tide pools'],
  rest: ABOUT,
});
const personB = cards({
  fm: ['title: Person B', 'accent: #2255cc', 'theme: dark', 'lang: zh-TW'],
  tiles: ['- [ ] %% card: link w=6 sub="A longer line" back=#about %% [Read more](https://example.com/b)'],
  rest: ABOUT,
});
const personC = cards({ fm: ['title: Person C'], tiles: ['- [ ] %% card: link w=3 %% [About](#about)'], rest: ABOUT });

test('two people in one document: each wrapper carries its own accent, mode and corner style', () => {
  const a = renderFirstTile(personA, ADDR_A);
  const b = renderFirstTile(personB, ADDR_B);
  const wa = wrapperOf(a.html);
  const wb = wrapperOf(b.html);
  assert.equal(wa.decls['--cp-accent'], '#ff0066');
  assert.equal(wb.decls['--cp-accent'], '#2255cc');
  assert.equal(wa.theme, 'light');
  assert.equal(wb.theme, 'dark');
  // the pinned mode's tokens are the engine's own for that mode and accent, declared on the wrapper
  assert.ok(wa.style.includes(tokens('light', '#ff0066')), "A's light ramp is on A's wrapper");
  assert.ok(wb.style.includes(tokens('dark', '#2255cc')), "B's dark ramp is on B's wrapper");
  assert.ok(!wa.style.includes('#2255cc') && !wb.style.includes('#ff0066'), 'neither wrapper holds the other colour');
  // corner style, header layout and icon style ride inside the wrapper, on that person's own tile
  assert.match(a.html, /<div class="st-card st-card-square st-card-head-left st-card-marks-mono">/);
  assert.match(b.html, /<div class="st-card">/);
  assert.equal(wa.lang, 'en');
  assert.equal(wb.lang, 'zh-TW');
  assert.equal(wa.label, 'Person A');
  assert.equal(wb.label, 'Person B');
  // one document: the stylesheet once, then both tiles; every per-person colour sits inside a wrapper
  const doc = `<style>${a.css}</style>${a.html}${b.html}`;
  assert.equal(count(doc, '#ff0066'), count(a.html, '#ff0066'));
  assert.equal(count(doc, '#2255cc'), count(b.html, '#2255cc'));
  assert.equal(count(doc, '<style'), 1, 'one stylesheet for the two tiles, and none inside them');
});

test('a person who pins no mode follows the reader, from values on their own wrapper', () => {
  const r = renderFirstTile(cards({ fm: ['title: Someone', 'accent: #118833'], tiles: ['- [ ] %% card: text %% Hello'] }), ADDR_A);
  const w = wrapperOf(r.html);
  assert.equal(w.theme, 'auto');
  // both ramps are on the wrapper under their own names; the shared stylesheet picks one by the reader's preference
  for (const d of tokens('dark', '#118833').split(';')) assert.ok(w.style.includes(d.replace(/^--cp-/, '--cpd-')), d);
  for (const d of tokens('light', '#118833').split(';')) assert.ok(w.style.includes(d.replace(/^--cp-/, '--cpl-')), d);
  assert.match(r.css, /\.st-tile-solo\[data-theme="auto"\]\{[^}]*--cp-ground:var\(--cpd-ground\)/);
  assert.match(r.css, /@media\(prefers-color-scheme:light\)\{\.st-tile-solo\[data-theme="auto"\]\{[^}]*--cp-ground:var\(--cpl-ground\)/);
  // no accent written: the engine's default, stated on the wrapper (a shared page has no :root to fall back on)
  const plain = wrapperOf(renderFirstTile(tile('text %% Hello'), ADDR_A).html);
  assert.equal(plain.decls['--cp-accent'], DEFAULT_ACCENT);
});

test('the stylesheet is the same bytes for everybody, holds the engine tile CSS, and no document-keyed rule carries a value of one person', () => {
  const a = renderFirstTile(personA, ADDR_A);
  const b = renderFirstTile(personB, ADDR_B);
  const c = renderFirstTile(tile('social %% https://example.com/me'), ADDR_A);
  assert.equal(a.css, b.css);
  assert.equal(a.css, c.css);
  assert.ok(a.css.startsWith(NATIVE_CSS), 'the engine tile CSS, as the single page carries it');
  assert.ok(!a.css.includes('#ff0066') && !a.css.includes('#2255cc') && !a.css.includes('Person'), 'nothing of one person');
  // the wrapper's own rules name no document selector
  const solo = a.css.slice(NATIVE_CSS.length);
  assert.doesNotMatch(solo, PAGE_SELECTOR, 'no :root / html / body in the rules added for the wrapper');
  // the engine's stylesheet has rules keyed on the document (a light document whitens `.st-card`; the closing
  // tile's gap). None of them declares a token or any value of one person …
  const pageRules = a.css.split('}').filter((rule) => PAGE_SELECTOR.test(rule.split('{').slice(0, -1).join('{')));
  assert.ok(pageRules.length > 0, 'control: the engine stylesheet does have document-keyed rules');
  for (const rule of pageRules) assert.doesNotMatch(rule.split('{').pop(), /--cp[dl]?-[\w-]+\s*:|#ff0066|#2255cc/, rule);
  // … and the one that would paint a person by the DOCUMENT's mode is answered from the wrapper
  assert.ok(solo.includes('article.st-tile-solo[data-theme] .st-card{background:none}'));
  assert.ok(solo.includes('.st-tile-solo{display:block;background:var(--cp-ground);'));
  for (const r of [a, b, c]) {
    assert.ok(!r.html.includes('<style'), 'no stylesheet in the markup');
    assert.doesNotMatch(r.html, /:root|<html|<body/);
  }
});

test('two people who both have a back called about: no ids, no in-page targets, nothing to collide', () => {
  const outs = [renderFirstTile(personA, ADDR_A), renderFirstTile(personB, ADDR_B), renderFirstTile(personC, ADDR_B),
    renderFirstTile(tile('feature w=3 img=https://example.com/a.png back=#about %% ', { rest: ABOUT }), ADDR_A),
    renderFirstTile(tile('video yt=dQw4w9WgXcQ back=#about %% ', { rest: ABOUT }), ADDR_A)];
  const doc = outs.map((o) => o.html).join('');
  const ids = idsOf(doc);
  assert.equal(new Set(ids).size, ids.length, `duplicate ids: ${ids}`);
  assert.deepEqual(ids, [], 'a standalone tile writes no element id at all');
  assert.ok(!doc.includes('href="#'), 'no in-page link');
  assert.ok(!doc.includes('data-drawer'), 'no back to open');
  assert.ok(!doc.includes('data-back'), 'and no back named');
  assert.ok(!doc.includes('More about this person'), 'the back itself does not come along');
});

test('a tile that opened a back is a plain link to the address passed in', () => {
  const link = (html) => /<a class="([\w-]+)" href="([^"]*)"([^>]*)>/.exec(html);
  // a link with a back, a link aimed at a back, a picture with a back, and the two kinds that get a door
  const cases = [
    [personB, 'st-cell-link'],
    [personC, 'st-cell-link'],
    [tile('feature w=3 img=https://example.com/a.png back=#about %% ', { rest: ABOUT }), 'st-gal-link'],
    [personA, 'st-back-door'],
    [tile('text back=#about %% Some words', { rest: ABOUT }), 'st-back-door'],
  ];
  for (const [md, cls] of cases) {
    const r = renderFirstTile(md, ADDR_B);
    const m = link(r.html);
    assert.ok(m, `an anchor in: ${r.html}`);
    assert.equal(m[1], cls);
    assert.equal(m[2], ADDR_B);
    assert.ok(!/data-drawer|aria-haspopup|data-back/.test(m[3]), `only a link: ${m[3]}`);
    assert.equal(r.empty, false);
    assert.equal(r.standalone, true);
  }
  // an outward link with no back keeps its own destination
  const out = renderFirstTile(tile('link w=6 %% [Shop](https://example.com/shop)'), ADDR_B);
  assert.equal(link(out.html)[2], 'https://example.com/shop');
  // no usable address: the tile is drawn, and its anchor goes nowhere (never to `#about` on a shared page)
  for (const bad of ['', undefined, 'javascript:alert(1)', 'not a url', '/person-b']) {
    const r = renderFirstTile(personC, bad);
    assert.ok(!r.html.includes('href='), `no href for ${bad}: ${r.html}`);
    assert.ok(r.html.includes('<a class="st-cell-link">'));
  }
  // the profile's QR mount names the same address
  assert.ok(renderFirstTile(personA, ADDR_A).html.includes(`data-url="${ADDR_A}"`));
});

test('each empty case reports its reason, and the caller is left to decide', () => {
  const reasonOf = (md) => { const r = renderFirstTile(md, ADDR_A); return [r.kind, r.empty, r.reason]; };
  assert.deepEqual(reasonOf(cards({ fm: ['title: Someone'] })), ['', true, 'no-tiles']);
  assert.deepEqual(reasonOf(''), ['', true, 'no-tiles']);
  assert.deepEqual(reasonOf(tile('link w=6 %% [Nowhere]()')), ['link', true, 'no-address']);
  assert.deepEqual(reasonOf(tile('feature w=3 %% ')), ['feature', true, 'no-picture']);
  assert.deepEqual(reasonOf(tile('feature w=3 img=asset:gone %% ')), ['feature', true, 'no-picture']);
  assert.deepEqual(reasonOf(tile('slides w=6 %% ')), ['slides', true, 'no-pictures']);
  assert.deepEqual(reasonOf(tile('slides w=6 images=asset:gone %% ')), ['slides', true, 'no-pictures']);
  assert.deepEqual(reasonOf(tile('video w=6 %% ')), ['video', true, 'no-source']);
  assert.deepEqual(reasonOf(tile('video w=6 yt="not an id" %% ')), ['video', true, 'no-source']);
  assert.deepEqual(reasonOf(tile('social %% ')), ['social', true, 'no-links']);
  assert.deepEqual(reasonOf(tile('embed w=6 %% ')), ['embed', true, 'no-content']);
  assert.deepEqual(reasonOf(tile('text %% ')), ['text', true, 'no-content']);
  assert.deepEqual(reasonOf(tile('profile w=6 %% ')), ['profile', true, 'name-only']);
  assert.deepEqual(reasonOf(tile('profile w=6 avatar=asset:gone %% ')), ['profile', true, 'name-only']);
  assert.deepEqual(reasonOf(tile('link w=3 %% Words and no address')), ['link', true, 'no-address']);
  // the untouched starter
  const starter = buildSandboxCard('en');
  assert.equal(isTemplateOnly(starter), true, 'control: this is the starter');
  const s = renderFirstTile(starter, ADDR_A);
  assert.deepEqual([s.empty, s.reason], [true, 'starter']);
  // a tile that draws nothing has no markup; one that draws only its frame still hands the frame over
  assert.equal(renderFirstTile(tile('link w=6 %% [Nowhere]()'), ADDR_A).html, '');
  assert.match(renderFirstTile(tile('profile w=6 %% '), ADDR_A).html, /st-hero-name/);
  // and a tile with something on it is not empty
  for (const line of ['profile w=6 %% A tagline', 'profile w=6 chips="one" %% ', 'text %% Words', 'feature w=3 title="A title" %% ']) {
    const r = renderFirstTile(tile(line), ADDR_A);
    assert.deepEqual([r.empty, r.reason], [false, ''], line);
  }
});

test("each kind's first tile is drawn inside the wrapper", () => {
  const stored = tile('feature w=3 img=asset:pic alt="A picture" %% ', { rest: ['## assets', `- [ ] %% card: asset id=pic mime=image/png %% ${PNG}`] });
  const kinds = [
    ['profile', tile('profile w=6 chips="one,two" %% A tagline'), 'st-hero-name'],
    ['feature', stored, `src="data:image/png;base64,${PNG}"`],
    ['feature', tile('feature w=3 img=https://example.com/a.png title="A title" %% '), 'src="https://example.com/a.png"'],
    ['link', tile('link w=6 %% [Shop](https://example.com/shop)'), 'href="https://example.com/shop"'],
    ['text', tile('text %% Some **bold** words'), '<strong>bold</strong>'],
    ['social', tile('social %% https://example.com/me'), 'st-social-btn'],
    ['video', tile('video w=6 yt=dQw4w9WgXcQ %% A film'), 'data-yt="dQw4w9WgXcQ"'],
  ];
  for (const [kind, md, mark] of kinds) {
    const r = renderFirstTile(md, ADDR_A);
    assert.equal(r.kind, kind);
    assert.deepEqual([r.empty, r.standalone, r.reason], [false, true, ''], kind);
    wrapperOf(r.html);
    assert.ok(r.html.includes(mark), `${kind}: ${mark} in ${r.html.slice(0, 400)}`);
    assert.equal(count(r.html, 'data-coral-type='), 1, 'one tile');
  }
  // only the FIRST front tile, whatever follows it
  const two = renderFirstTile(cards({ fm: ['title: Someone'], tiles: ['- [ ] %% card: text %% First words', '- [ ] %% card: text %% Second words'] }), ADDR_A);
  assert.ok(two.html.includes('First words') && !two.html.includes('Second words'));
  assert.ok(!renderFirstTile(tile('link w=6 %% [Shop](https://example.com/shop)'), ADDR_A).html.includes('Words this person wrote'));
  // a parsed model is taken as well as the source
  const viaModel = renderFirstTile(parseCard(personB), ADDR_B);
  assert.equal(viaModel.html, renderFirstTile(personB, ADDR_B).html);
});

test('the kinds that cannot stand alone say so and bring no markup', () => {
  // embed: the author's script in a frame is the caller's decision
  const embed = renderFirstTile(tile('embed w=6 %% <p>Hello</p><script>document.title = 1</script>'), ADDR_A);
  assert.deepEqual([embed.kind, embed.standalone, embed.empty, embed.reason, embed.html], ['embed', false, false, 'embed', '']);
  // slides: each slideshow writes its own page-wide rules and element ids
  for (const line of ['slides w=6 images=https://example.com/a.png,https://example.com/b.png %% ', 'slides w=6 kind=bubbles images=https://example.com/a.png %% ']) {
    const slides = renderFirstTile(tile(line), ADDR_A);
    assert.deepEqual([slides.kind, slides.standalone, slides.empty, slides.reason, slides.html], ['slides', false, false, 'slides-css', '']);
  }
  // video naming a channel: the latest video is looked up before a page is drawn, and nothing is looked up here
  const chan = renderFirstTile(tile('video w=6 channel=@someone %% '), ADDR_A);
  assert.deepEqual([chan.kind, chan.standalone, chan.empty, chan.reason, chan.html], ['video', false, false, 'channel-lookup', '']);
  // the stylesheet is still handed over, the same one
  assert.equal(embed.css, renderFirstTile(personA, ADDR_A).css);
});

test('hostile input stays inside the wrapper attributes and style', () => {
  const NASTY = '"><script>alert(1)</script><img src=x onerror=alert(2)>;}</style>url(https://evil.example/x)';
  const md = cards({
    fm: [`title: ${NASTY}`, `accent: red;}</style><script>alert(3)</script>url(https://evil.example/a)`, `theme: dark" onload="alert(4)`,
      `radius: square" onclick="alert(5)`, `header: left"><script>`, `icons: mono"><script>`, `lang: en"><script>alert(6)</script>`],
    tiles: [`- [ ] %% card: profile w=6 chips="${'<b>x</b>'}" back=#about %% ${NASTY}`],
    rest: ABOUT,
  });
  const r = renderFirstTile(md, 'https://cards.example/p"><script>alert(7)</script>');
  const w = wrapperOf(r.html);            // the strict read: no attribute beyond the four, no quote or bracket inside one
  assert.equal(w.theme, 'auto', 'a mode that is not light or dark is no mode');
  assert.equal(w.lang, undefined, 'a language that is not a language tag is left out');
  assert.equal(w.decls['--cp-accent'], DEFAULT_ACCENT, 'a colour that is not a colour is the default');
  for (const [name, value] of Object.entries(w.decls)) {
    assert.match(name, /^--cp[dl]?-[a-z0-9-]+$/, name);
    assert.match(value, /^(?:#[0-9a-f]{6}|transparent|color-mix\(in srgb,(?:var\(--cp-accent\)|#[0-9a-f]{6}) \d+%,(?:#[0-9a-f]{3,6}|transparent)\))$/, `${name}:${value}`);
  }
  assert.ok(!w.style.includes('url('), 'no url() in the style');
  assert.ok(!/<script|<img src=x|onload=|onclick=|<\/style/.test(r.html), 'nothing written as markup');
  assert.match(r.html, /<div class="st-card">/, 'settings that are not the known words set no class');
  assert.ok(!r.css.includes('evil.example') && !r.css.includes('alert'), 'and nothing reaches the stylesheet');
  // the address is written as an attribute value, escaped, wherever it lands
  assert.ok(!r.html.includes('p"><script>'));
  assert.ok(r.html.includes('href="https://cards.example/p%22%3E%3Cscript%3Ealert(7)%3C/script%3E"'), r.html.slice(0, 900));
  // a colour is taken in the forms the engine's colour reader takes, and written as it reads it
  const ok = wrapperOf(renderFirstTile(cards({ fm: ['title: Someone', 'accent: rgb(17, 136, 51)'], tiles: ['- [ ] %% card: text %% Hi'] }), ADDR_A).html);
  assert.equal(ok.decls['--cp-accent'], '#118833');
});

test('stress: a very long name, a right-to-left title, a 4 MB picture, no tiles, only backs', () => {
  // the longest name: once in the label, once in the tile, escaped
  const long = 'N'.repeat(20000) + ' & <Co>';
  const big = renderFirstTile(cards({ fm: [`title: ${long}`], tiles: ['- [ ] %% card: profile w=6 %% A tagline'] }), ADDR_A);
  const w = wrapperOf(big.html);
  assert.equal(w.label, 'N'.repeat(20000) + ' &amp; &lt;Co&gt;');
  assert.equal(count(big.html, 'N'.repeat(20000)), 3, 'the label, the heading and the QR mount');

  // a right-to-left title is kept as written; the wrapper states no direction of its own
  const rtl = 'مرحبا بالعالم';
  const r = renderFirstTile(cards({ fm: [`title: ${rtl}`, 'lang: ar'], tiles: ['- [ ] %% card: profile w=6 %% שלום'] }), ADDR_A);
  const rw = wrapperOf(r.html);
  assert.equal(rw.label, rtl);
  assert.equal(rw.lang, 'ar');
  assert.ok(r.html.includes(`<h1 class="st-hero-name">${rtl}</h1>`) && r.html.includes('שלום'));
  assert.ok(!/\sdir=/.test(r.html));

  // a narrow container: the wrapper's own rules set no width, so the tile is as wide as what holds it
  const solo = big.css.slice(NATIVE_CSS.length);
  assert.doesNotMatch(solo, /(?:^|[;{])(?:min-|max-)?width:/);

  // a 4 MB picture: written into the markup once, never into the stylesheet
  const payload = 'QUJD'.repeat(1024 * 1024);              // 4 MiB of base64
  const heavy = tile('feature w=6 img=asset:big %% ', { rest: ['## assets', `- [ ] %% card: asset id=big mime=image/png %% ${payload}`] });
  const before = process.memoryUsage().heapUsed;
  const h = renderFirstTile(heavy, ADDR_A);
  assert.equal(h.empty, false);
  assert.equal(count(h.html, payload), 1, 'the picture is in the markup exactly once');
  assert.ok(h.html.length < payload.length + 4096, `the markup is the picture plus a tile: ${h.html.length - payload.length} bytes over`);
  assert.ok(!h.css.includes('QUJDQUJD'));
  assert.equal(typeof before, 'number');
  // the caller can keep it out altogether: a picture it serves by address is named, not inlined
  const byUrl = renderFirstTile(heavy, ADDR_A, { assetUrls: { big: '/person-a/_asset/big.png' } });
  assert.ok(!byUrl.html.includes('QUJDQUJD'));
  assert.ok(byUrl.html.includes('src="/person-a/_asset/big.png"'));

  // zero tiles, and a file with only backs
  for (const md of [cards({ fm: ['title: Someone'] }), cards({ fm: ['title: Someone'], rest: ABOUT }), '---\ntitle: Someone\n---\n']) {
    const none = renderFirstTile(md, ADDR_A);
    assert.deepEqual([none.html, none.kind, none.empty, none.reason, none.standalone], ['', '', true, 'no-tiles', false]);
    assert.equal(none.css, big.css, 'the stylesheet is still the shared one');
  }
});

// ── the steps that read the renderer's output, fed output that has drifted ───────────────────────────
const escA = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const seam = () => {
  assert.ok(FT._internal, 'the steps that read the renderer are reachable for these tests');
  return FT._internal;
};
const STYLE = `<style>${NATIVE_CSS}</style>`;
const cellOf = (inner) => `<div class="st-card"><div class="st-cells"><div class="st-cell" data-coral-type="text">${inner}</div></div></div>`;

test('an address holding `$` patterns is written as it is, never expanded into the markup', () => {
  const plain = renderFirstTile(personA, ADDR_A);
  for (const raw of ["https://cards.example/a$'b", 'https://cards.example/a$$b', 'https://cards.example/a$&b', 'https://cards.example/a$`b', 'https://cards.example/a$1b', 'https://cards.example/a$<x>b']) {
    const href = escA(new URL(raw).href);
    assert.ok(href.includes('$'), `control: the URL parser keeps the dollar sign in ${raw}`);
    for (const md of [personA, personB, personC]) {
      const r = renderFirstTile(md, raw);
      assert.deepEqual([r.standalone, r.empty, r.reason], [true, false, ''], raw);
      wrapperOf(r.html);
      assert.equal(count(r.html, ` href="${href}" rel="`), 1, `the anchor names the address exactly once: ${raw}`);
      assert.equal(count(r.html, 'data-coral-type='), 1, 'one tile, not a second copy of it');
      assert.equal(count(r.html, '</div>'), count(renderFirstTile(md, ADDR_A).html, '</div>'), 'no surplus closing tags');
    }
    // nothing but the address differs from the same tile drawn for a plain address
    assert.equal(renderFirstTile(personA, raw).html.split(href).join('@'), plain.html.split(ADDR_A).join('@'), raw);
  }
});

test('markup refusal 1: the stylesheet is not where the renderer puts it', () => {
  const { withoutStyle } = seam();
  const body = cellOf('x');
  assert.equal(withoutStyle('<div class="st-card">' + STYLE + body), '<div class="st-card">' + body, "control: today's shape is cut");
  assert.equal(withoutStyle(body), null, 'no stylesheet at all');
  assert.equal(withoutStyle(`<style>${NATIVE_CSS} </style>` + body), null, "a stylesheet that is not the engine's bytes");
  assert.equal(withoutStyle('x'.repeat(300) + STYLE + body), null, 'a stylesheet that comes late');
  // a second stylesheet after the first is cut is a leftover
  assert.equal(seam().keptApart(withoutStyle(STYLE + STYLE + body), ADDR_A), null);
});

test('markup refusal 2: a back the rewrite does not know is refused, not passed on', () => {
  const { keptApart } = seam();
  const linkCell = (a) => `<div class="st-card"><div class="st-cells"><div class="st-cell st-cell-tile" data-coral-type="link"><a class="st-cell-link"${a}>Go</a></div></div></div>`;
  const today = ' href="#about" data-drawer="about" aria-haspopup="dialog" data-back-url="https://cards.example/x#about" data-back-rel="me"';
  assert.equal(keptApart(linkCell(today), ADDR_A), linkCell(` href="${ADDR_A}" rel="${REL_OWN}"`), "control: today's shape is rewritten");
  assert.equal(keptApart(linkCell(today), ''), linkCell(''), 'control: and with no address the anchor goes nowhere');
  const drifted = [
    ' data-drawer="about" href="#about" aria-haspopup="dialog"',                    // the attributes in another order
    ' href="#about" data-drawer="about"',                                           // the popup hint gone
    " href='#about' data-drawer='about' aria-haspopup='dialog'",                    // single quotes
    ' href="#about" data-drawer="about" aria-haspopup="dialog" data-back-rel="me" data-back-url="https://cards.example/x#about"',   // the two back attributes swapped
    ' href="#about" data-drawer="about" aria-haspopup="dialog" data-back-url="https://cards.example/x#about"',                      // one of the two alone
    ' href="#about" data-drawer="about" aria-haspopup="dialog" class="x" data-back-url="https://cards.example/x#about" data-back-rel="me"',   // something between them
  ];
  for (const a of drifted) assert.equal(keptApart(linkCell(a), ADDR_A), null, a);
  // a back that is only named, in a shape the rewrite does not read
  assert.equal(keptApart('<div class="st-card"><div class="st-cell" data-back="about">x</div></div>', ADDR_A), '<div class="st-card"><div class="st-cell">x</div></div>', "control: today's shape");
  assert.equal(keptApart('<div class="st-card"><div data-back="about" class="st-cell">x</div></div>', ADDR_A), null);
  assert.equal(keptApart(`<div class="st-card"><div class="st-cell" data-back='about'>x</div></div>`, ADDR_A), null);
});

test('markup refusal 3: anything left that could meet another person is refused, in either quote style', () => {
  const { keptApart } = seam();
  for (const fine of ['<p>plain</p>', '<a href="https://example.com/#top" rel="me">x</a>', '<img src="data:image/png;base64,AAAA" alt="it\'s &quot;id=1&quot; > here">', '<p title="for=x id=y">x</p>', '<svg viewBox="0 0 1 1"><path d="M0 0"/></svg>']) {
    assert.equal(keptApart(cellOf(fine), ADDR_A), cellOf(fine), `control: passes: ${fine}`);
  }
  const left = [
    '<p id="a">x</p>', "<p id='a'>x</p>", '<p id=a>x</p>', '<p ID="a">x</p>', '<p\nid="a">x</p>', '<p class="c"id="a">x</p>',
    '<a href="#a">x</a>', "<a href='#a'>x</a>", '<a href=#a>x</a>', '<svg><use xlink:href="#a"/></svg>',
    '<svg><rect fill="url(#g)"/></svg>', '<p style="background:url(\'#g\')">x</p>', '<p style="clip-path: URL( #g )">x</p>', "<p style='mask:url(\"#g\")'>x</p>",
    '<div aria-labelledby="t">x</div>', "<div aria-describedby='t'>x</div>", '<label for="f">x</label>', "<label for='f'>x</label>",
    '<a data-drawer="a">x</a>', '<a data-drawer>x</a>', '<div data-back="a">x</div>',
    '<a data-back-url="https://cards.example/x#a">x</a>', "<a data-back-rel='me'>x</a>",
    '<style>.st-card{color:red}</style>', '<STYLE media="all">p{}</STYLE>',
    '<!-- a comment -->', '<p title="left open>x</p>',
  ];
  for (const inner of left) assert.equal(keptApart(cellOf(inner), ADDR_A), null, inner);
});

test('words that only look like attributes are text, and the tile stands alone', () => {
  const cases = [
    ['use data-back= here', 'use data-back= here'],
    ['write data-drawer= and id= and for= in the source', 'data-drawer= and id= and for='],
    ["say id='x' or href='#top' or data-back='about'", 'or data-back='],
    ['url(#top) and aria-labelledby=x and data-back-url=y', 'url(#top) and aria-labelledby=x and data-back-url=y'],
  ];
  for (const [words, mark] of cases) {
    const r = renderFirstTile(tile(`text %% ${words}`), ADDR_A);
    assert.deepEqual([r.kind, r.standalone, r.empty, r.reason], ['text', true, false, ''], words);
    wrapperOf(r.html);
    assert.ok(r.html.includes(mark), `the words are on the tile: ${mark}`);
  }
});

test('a colour with a channel that is not a number is no colour', () => {
  const plain = wrapperOf(renderFirstTile(cards({ fm: ['title: Someone'], tiles: ['- [ ] %% card: text %% Hi'] }), ADDR_A).html);
  for (const bad of ['rgb(1.2.3,0,0)', 'rgb(0,1.2.3,0)', 'rgba(0, 0, 9..9, 1)', 'rgb(., ., .)']) {
    const r = renderFirstTile(cards({ fm: ['title: Someone', `accent: ${bad}`], tiles: ['- [ ] %% card: text %% Hi'] }), ADDR_A);
    const w = wrapperOf(r.html);
    assert.equal(w.decls['--cp-accent'], DEFAULT_ACCENT, bad);
    assert.ok(!/nan/i.test(w.style), `no NaN in the style for ${bad}`);
    assert.equal(w.style, plain.style, 'the same values as a person who wrote no accent');
  }
});

test('options may be missing or not an object', () => {
  const want = renderFirstTile(personA, ADDR_A, {});
  for (const options of [null, undefined, 'handle', 7, true]) {
    assert.deepEqual(renderFirstTile(personA, ADDR_A, options), want, String(options));
  }
  assert.equal(renderFirstTile('', ADDR_A, null).reason, 'no-tiles');
});

test('a text tile is readable with the shared stylesheet alone: its words take the wrapper ink', () => {
  const { css } = renderFirstTile(tile('text %% Words'), ADDR_A);
  const solo = css.slice(NATIVE_CSS.length);
  // the engine's rule falls back to a pale colour made for a dark page; the wrapper's rule out-specifies it
  assert.match(NATIVE_CSS, /(?:^|\})\.st-prose\{[^}]*color:var\(--carrier-text,#e0f0ff\)/, 'control: the rule being answered');
  const rule = /(?:^|\})\.st-tile-solo \.st-prose\{([^}]*)\}/.exec(solo);
  assert.ok(rule, 'a rule for prose inside the wrapper');
  assert.deepEqual(rule[1].split(';').filter(Boolean), ['color:var(--cp-ink)']);
  // the ink it names is declared on every wrapper, pinned or following the reader, and is not the ground
  assert.match(solo, /--cp-ink:var\(--cpd-ink\)/);
  assert.match(solo, /--cp-ink:var\(--cpl-ink\)/);
  for (const fm of [['theme: light'], ['theme: dark'], []]) {
    const r = renderFirstTile(cards({ fm: ['title: Someone', ...fm], tiles: ['- [ ] %% card: text %% Words'] }), ADDR_A);
    assert.match(r.html, /class="[^"]*\bst-prose\b/, 'control: the words are in the element the rule names');
    const w = wrapperOf(r.html);
    for (const p of w.theme === 'auto' ? ['cpd', 'cpl'] : ['cp']) {
      assert.ok(w.decls[`--${p}-ink`], `${w.theme}: --${p}-ink`);
      assert.notEqual(w.decls[`--${p}-ink`], w.decls[`--${p}-ground`]);
    }
  }
});

test('stress: an address that is not ASCII, the longest handle, a kind nobody knows, the same person twice', () => {
  // an address outside ASCII is written the way the URL parser writes it, on the anchor and on the QR mount
  const raw = 'https://exämple.example/pâth ä/é?q=ü#frag';
  const href = new URL(raw).href;
  assert.match(href, /^[\x21-\x7e]+$/, 'control: the parser writes it in ASCII');
  const a = renderFirstTile(personA, raw);
  assert.deepEqual([a.standalone, a.empty, a.reason], [true, false, '']);
  assert.equal(count(a.html, ` href="${escA(href)}" rel="`), 1);
  assert.ok(a.html.includes(`data-url="${escA(href)}"`));
  assert.ok(!a.html.includes('exämple') && !a.html.includes('pâth'));

  // the longest valid handle (63 characters): the address's last part, and the name of a file with no title
  const handle = 'a' + '0-z'.repeat(20) + '9z';
  assert.equal(handle.length, 63);
  const noTitle = cards({ tiles: ['- [ ] %% card: profile w=6 back=#about %% A tagline'], rest: ABOUT });
  const h = renderFirstTile(noTitle, `https://cards.example/${handle}`, { handle });
  assert.equal(wrapperOf(h.html).label, handle);
  assert.deepEqual([h.standalone, h.empty, h.reason], [true, false, '']);
  assert.equal(count(h.html, ` href="https://cards.example/${handle}" rel="`), 1);
  assert.ok(h.html.includes(`<h1 class="st-hero-name">${handle}</h1>`));

  // a kind word the engine does not know: reported as written (the caller escapes it), drawn as a bare frame
  for (const word of ['zzz', 'no-such-kind']) {
    const u = renderFirstTile(tile(`${word} w=3 %% Words on it`), ADDR_A);
    assert.deepEqual([u.kind, u.standalone, u.empty, u.reason], [word, true, false, ''], word);
    wrapperOf(u.html);
    assert.equal(count(u.html, 'data-coral-type='), 1);
    assert.deepEqual(idsOf(u.html), []);
    assert.equal(u.css, a.css);
  }

  // the same person twice in one document: the same bytes twice, nothing that has to be unique
  const one = renderFirstTile(personA, ADDR_A);
  const two = renderFirstTile(personA, ADDR_A);
  assert.equal(one.html, two.html);
  const doc = `<style>${one.css}</style>${one.html}${two.html}`;
  assert.deepEqual(idsOf(doc), []);
  assert.ok(!/href=["']?#|\sfor=|aria-labelledby=|aria-describedby=|url\(\s*["']?#/.test(one.html), 'nothing in the markup points at an element by id');
  assert.equal(count(doc, '<style'), 1);
  assert.equal(count(doc, '<article class="st-tile-solo"'), 2);
  assert.equal(count(doc, '--cp-accent:#ff0066'), 2, 'each copy carries its own values');
});
