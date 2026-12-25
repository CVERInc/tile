// A link that leaves the site opens in a new tab, in every block and in both renderers.
//   run: node packages/sitetile/outward-links.test.mjs
//
// One page holds every place a block draws a link from a heading, an image, a button or a list item.
// It is rendered once per destination, by site-core's string render and by the emitters the Astro
// components call, and each link's attributes are compared with the one rule.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSite, setSiteAddress, isOutward, safeHref, linksParts, renderSiteToHtml, inlineHtml, bodyHtml, gridCellBodyHtml, parseParams } from './site-core.js';
import { emitGrid } from '../emit/grid.mjs';
import { emitGallery } from '../emit/gallery.mjs';
import { emitCarousel } from '../emit/carousel.mjs';
import { emitCollection } from '../emit/collection.mjs';
import { emitPeople } from '../emit/people.mjs';
import { emitTagcloud } from '../emit/tagcloud.mjs';
import { emitLinks } from '../emit/links.mjs';
import { emitSocial } from '../emit/social.mjs';
import { emitHero } from '../emit/hero.mjs';
import { emitProse } from '../emit/prose.mjs';

const PAIR = ' target="_blank" rel="noopener"';
const ctx = { inline: inlineHtml, block: bodyHtml, cellBlock: gridCellBodyHtml };
const ui = { updated: (x) => x, gh: 'GitHub', learn: 'Learn' };
const moreOf = (s) => {
  const raw = String(parseParams(s.params).more || '');
  return raw ? { label: raw.slice(0, raw.indexOf('=')), href: raw.slice(raw.indexOf('=') + 1) } : null;
};
const linkOf = (s) => { const { link } = parseParams(s.params); return link && typeof link === 'object' ? link : null; };
const grid = (imageCards) => (s) => emitGrid(s, { imageCards, more: moreOf(s), packMasonry: false, filterLabel: null }, ctx);
const carousel = (s) => emitCarousel(s, { cells: s.cells, more: moreOf(s), isBlogFull: false }, ctx);
const collection = (s) => emitCollection(s, { link: linkOf(s), ui }, ctx);
const people = (s) => emitPeople(s, { shape: 'avatar' }, {});
const hero = (s) => emitHero(s, { media: 'avatar', layout: parseParams(s.params).layout, marqueeWords: [], layerList: [], cta: parseParams(s.params).cta }, ctx);

// name · the marker line's type and params · the body · the anchor's opening, up to its href · the
// Astro emitter. `only` names the one renderer that draws the link at all.
const BLOCKS = [
  ['grid: whole cell', () => 'grid', (u) => `### Cell →${u}\nText.`, '<a class="st-cell st-cell-link group"', grid(false)],
  ['grid: whole image cell', () => 'grid cards=image', (u) => `### Cell →${u}\n![P](/p.png)`, '<a class="st-cell st-gal-cell st-cell-link group"', grid(true)],
  ['grid: overlay of a cell with its own action', () => 'grid', (u) => `### Cell →${u} [Act →/act]\nText.`, '<a class="st-cell-overlay"', grid(false)],
  ['grid: a cell\'s own action', () => 'grid', (u) => `### Cell →/cell [Act →${u}]\nText.`, '<a class="st-cell-action"', grid(false)],
  ['grid: more', (u) => `grid more="All=${u}"`, () => '### Cell\nText.', '<a class="st-grid-more"', grid(false), 'emitter'],
  ['gallery: whole cell', () => 'gallery', (u) => `### Cell →${u}\n![P](/p.png)`, '<a class="st-gal-cell st-cell-link group"', (s) => emitGallery(s, {})],
  ['gallery: cover image', () => 'gallery', (u) => `### [![P](/p.png)](${u})\nText.`, '<figure class="st-gal-fig"><a', (s) => emitGallery(s, {})],
  ['carousel: whole cell', () => 'carousel', (u) => `### Cell →${u}\n![P](/p.png)`, '<a class="st-car-cell st-gal-cell st-cell-link group"', carousel],
  ['carousel: more', (u) => `carousel more="All=${u}"`, () => '### Cell\nText.', '<a class="st-car-more"', carousel],
  ['people: name', () => 'people', (u) => `### Ada →${u}\nText.`, '<h3 class="st-person-name"><a', people],
  ['people: portrait of a nameless entry', () => 'people', (u) => `### ![P](/p.png) →${u}\nText.`, '<figure class="st-person-fig"><a', people],
  ['people: links row', () => 'people', (u) => `### Ada\nlinks: Site=${u}\n\nText.`, '<a class="st-person-link"', people],
  ['collection: head link', (u) => `collection link="All"→${u}`, () => '### Group\n#### Item\nText.', '<a class="st-collection-link"', collection],
  ['collection: item cover', () => 'collection', (u) => `### Group\n#### Item →${u}\nText.`, '<a class="st-item-cover"', collection, 'emitter'],
  ['collection: item source', () => 'collection', (u) => `### Group\n#### Item →${u}\nlearn: /learn\n\nText.`, '<a class="st-item-gh"', collection],
  ['collection: item learn', () => 'collection', (u) => `### Group\n#### Item →/source\nlearn: ${u}\n\nText.`, '<a class="st-item-learn"', collection],
  ['tagcloud: tag', () => 'tagcloud', (u) => `- [Tag](${u})`, '<a class="st-tag"', (s) => emitTagcloud(s, {}, {})],
  ['links: name', () => 'links', (u) => `- [Name](${u}) — note`, '<a class="st-link-name"', (s) => emitLinks(s, {}, {})],
  ['social: button', () => 'social', (u) => `[One](${u}) · [Two](/two)`, '<a class="st-social-btn st-social-btn-primary"', (s) => emitSocial(s, {}, {})],
  ['cta: button', (u) => `cta button="Go"→${u}`, () => 'Text.', '<a class="st-cta-btn st-cta-btn-primary"', null],
  ['cta: body button', () => 'cta button="Go"→/go', (u) => `[Two](${u})`, '<a class="st-cta-btn st-cta-btn-secondary"', null],
  ['hero: button', () => 'hero layout=split', (u) => `Text.\n\n[One](${u}) · [Two](/two)`, '<a class="st-hero-btn st-hero-btn-primary"', hero],
  ['hero: cta', (u) => `hero cta="Go"→${u}`, () => 'Text.', '<a class="st-hero-cta"', hero],
  ['hero: image', () => 'hero layout=split', (u) => `[![P](/p.png)](${u})\n\nText.`, '<div class="st-hero-art"><a', hero],
  ['prose: link', () => '', (u) => `See [it](${u}) now.`, 'See <a', (s) => emitProse(s, {}, {})],
];

// destination · leaves the site? · the href it is written with, when that is not the destination.
// The site's own address (setSiteAddress), with or without `www.`, stays in the tab however it is
// written; another host does not, a subdomain of the site's included.
const DESTINATIONS = [
  ['https://elsewhere.example/a?b=1&c=2', true],
  ['http://elsewhere.example/', true],
  ['HTTPS://elsewhere.example/', true],
  ['//elsewhere.example/', true],
  ['https://shop.own.example/', true],
  ['https://own.example.elsewhere.example/', true],
  ['https&#58;//elsewhere.example/', true, 'https://elsewhere.example/'],
  ['/\\elsewhere.example/', true],
  ['\\\\elsewhere.example/', true],
  ['http:elsewhere.example/', true],
  ['https://own.example@elsewhere.example/', true],
  ['https://own.example/page', false],
  ['https://own.example/zh-tw/page', false],
  ['http://www.own.example/#part', false],
  ['//own.example/page', false],
  ['HTTPS://WWW.Own.Example/page', false],
  ['https://user:pw@own.example/', false],
  ['https://own.example:8443/', false],
  ['https:page', false],
  ['/page', false],
  ['/zh-tw/page', false],
  ['page.html', false],
  ['?q=1', false],
  ['#part', false],
  ['mailto:someone@elsewhere.example', false],
  ['tel:+15550100', false],
  ['sms:+15550100', false],
  ['ftp://elsewhere.example/file', false],
];
const UNSAFE = 'javascript:alert(1)';

setSiteAddress('https://own.example/');
const page = (params, body) => parseSite(`---\ntitle: T\n---\n\n## Section\n${params ? `%% sitetile: ${params} %%\n` : ''}\n${body}\n`);
// The emitters leave the template's spaces between nodes; no anchor below depends on them.
const tight = (html) => html.replace(/>\s+</g, '><');
const attrText = (u) => u.replace(/&/g, '&amp;');

for (const [name, params, body, open, emit, only] of BLOCKS) {
  const renderers = [
    ...(only === 'emitter' ? [] : [['string render', (site) => renderSiteToHtml(site)]]),
    ...(emit ? [['Astro emitter', (site) => emit(site.sections[0])]] : []),
  ];
  for (const [where, render] of renderers) {
    test(`${name} (${where})`, () => {
      for (const [dest, leaves, written = dest] of DESTINATIONS) {
        const html = tight(render(page(params(dest), body(dest))));
        const start = `${open} href="${attrText(written)}"`;
        const at = html.indexOf(start);
        assert.ok(at >= 0, `${dest}: no such link in ${html}`);
        const rest = html.slice(at + start.length);
        const attrs = rest.slice(0, rest.indexOf('>'));
        assert.equal(attrs.startsWith(PAIR), leaves, `${dest}: <a href="…"${attrs}>`);
        if (!leaves) assert.doesNotMatch(attrs, /target=|rel=/, dest);
      }
      const html = tight(render(page(params(UNSAFE), body(UNSAFE))));
      assert.ok(!html.includes('href="javascript:'), `an unsafe address became a link: ${html}`);
      assert.ok(!html.includes(open + ' '), `an unsafe address kept its link: ${html}`);
    });
  }
}

// The up-right arrow says "this opens in a new tab", so it asks the same question as the pair.
const ARROWS = [
  ['grid: labelled cell', () => 'grid', (u) => `### Cell →${u} "Go"\nText.`, grid(false)],
  ['grid: a cell with the bare chevron', () => 'grid', (u) => `### Cell →${u}\nText.`, grid(false)],
  ['grid: a cell\'s own action', () => 'grid', (u) => `### Cell →/cell [Act →${u}]\nText.`, grid(false)],
  ['collection: head link', (u) => `collection link="All"→${u}`, () => '### Group\n#### Item\nText.', collection],
  ['collection: item source', () => 'collection', (u) => `### Group\n#### Item →${u}\nlearn: /learn\n\nText.`, collection],
  ['collection: item learn', () => 'collection', (u) => `### Group\n#### Item →/source\nlearn: ${u}\n\nText.`, collection],
  ['cta: button', (u) => `cta button="Go"→${u}`, () => 'Text.', null],
  ['social: button', () => 'social', (u) => `[One](${u}) · [Two](/two)`, (s) => emitSocial(s, {}, {})],
];
for (const [name, params, body, emit] of ARROWS) {
  for (const [where, render] of [['string render', (site) => renderSiteToHtml(site)], ...(emit ? [['Astro emitter', (site) => emit(site.sections[0])]] : [])]) {
    test(`arrow — ${name} (${where})`, () => {
      for (const [dest, leaves] of DESTINATIONS) {
        assert.equal(render(page(params(dest), body(dest))).includes('signet-arrow--up-right'), leaves, dest);
      }
    });
  }
}

// A blogroll name is a name, not a button: "Back to …" in it says nothing about where it goes.
test('links: a site whose name starts with "Back to" still opens in a new tab', () => {
  const html = renderSiteToHtml(page('links', '- [Back to Basics](https://elsewhere.example/) — note'));
  assert.ok(html.includes('<a class="st-link-name" href="https://elsewhere.example/"' + PAIR + '>'), html);
});

// The host line names the site a card points at, whichever tab it opens in.
test('links: the host line is written for every address with a host', () => {
  for (const [href, host] of [
    ['https://www.elsewhere.example/a', 'elsewhere.example'], ['//elsewhere.example/', 'elsewhere.example'],
    ['/\\elsewhere.example/', 'elsewhere.example'], ['https://www.own.example/a', 'own.example'],
    ['/a', ''], ['https:a', ''], ['mailto:someone@elsewhere.example', ''], ['tel:+15550100', ''],
  ]) assert.equal(linksParts(`- [Name](${href})`).items[0].host, host, href);
});

test('prose: a bare address of the site itself stays in the tab', () => {
  assert.equal(bodyHtml('https://own.example/a'), '<p><a href="https://own.example/a">https://own.example/a</a></p>');
  assert.equal(bodyHtml('https://elsewhere.example/a'), `<p><a href="https://elsewhere.example/a"${PAIR}>https://elsewhere.example/a</a></p>`);
});

test('sidebar layout: a sidebar link follows the same rule (string render)', () => {
  for (const [dest, leaves] of [['https://elsewhere.example/', true], ['https://own.example/a', false], ['/a', false]]) {
    const html = renderSiteToHtml(parseSite(`---\ntitle: T\nlayout: sidebar\nsidebar-nav: Group: Item=${dest}\n---\n\n## S\n\nText.\n`));
    assert.ok(html.includes(`<a href="${dest}"${leaves ? PAIR : ''}>Item</a>`), html);
  }
});

// `https:page` has no host of its own: on a page served over https it is a path, over http it is not.
test('an address with a scheme and no slashes is read as a page of this site would read it', () => {
  try {
    for (const [site, stays, leaves] of [['https://own.example', 'https:page', 'http:page'], ['http://own.example', 'http:page', 'https:page'], ['', 'https:page', 'http:page']]) {
      setSiteAddress(site);
      assert.equal(isOutward(stays), false, `${stays} on ${site}`);
      assert.equal(isOutward(leaves), true, `${leaves} on ${site}`);
    }
  } finally { setSiteAddress('https://own.example/'); }
});

test('the site\'s own host is one host however it is spelled, and an address in a folder is that host', () => {
  try {
    setSiteAddress('https://www.m\u00fcnchen.example:8080/folder/');
    for (const own of ['https://m\u00fcnchen.example/', 'https://xn--mnchen-3ya.example/x', 'https://WWW.M\u00dcNCHEN.example/', '/folder/x']) assert.equal(isOutward(own), false, own);
    assert.equal(isOutward('https://munchen.example/'), true);
  } finally { setSiteAddress('https://own.example/'); }
});

test('an address a block refuses never leaves', () => {
  for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'https://else\twhere.example/', '/\n/elsewhere.example/']) {
    assert.equal(safeHref(bad), null, bad);
    assert.equal(isOutward(safeHref(bad)), false, bad);
  }
});

test('with no address of its own, or the builder\'s stand-in, a site has no own host', () => {
  try {
    for (const none of [undefined, '', 'https://example.com', 'not an address']) {
      setSiteAddress(none);
      assert.equal(isOutward('https://own.example/'), true, String(none));
      assert.equal(isOutward('https://example.com/'), true, String(none));
      assert.equal(isOutward('/page'), false, String(none));
    }
  } finally { setSiteAddress('https://own.example/'); }
});
