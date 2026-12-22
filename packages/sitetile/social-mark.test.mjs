// Which glyph a link in the site's icon rows draws (astro/src/lib/social-mark.mjs), and where its
// address ends when an `icon=` follows it (chrome-links.mjs, socialLinksOf). No build needed; the
// built markup is social-rows-render.test.mjs's.
//
//   node --test packages/sitetile/social-mark.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { siteSocialMark, SITE_ICONS, GENERIC_ICON } from './astro/src/lib/social-mark.mjs';
import { BRAND_ICON } from './astro/src/lib/brands.mjs';
import { safeHref } from './site-core.js';
import { socialLinksOf, parseChromeLinks, withHref } from './chrome-links.mjs';

const selfHosts = ['www.site.example'];
const mark = (href, icon) => siteSocialMark(href, { selfHosts, icon });
const { mail, house } = SITE_ICONS;

const CASES = [
  // brands, with and without www.
  ['https://facebook.com/a', BRAND_ICON['facebook.com']], ['https://www.facebook.com/a', BRAND_ICON['facebook.com']],
  ['https://instagram.com/a', BRAND_ICON['instagram.com']], ['https://www.instagram.com/a', BRAND_ICON['instagram.com']],
  ['https://x.com/a', BRAND_ICON['x.com']], ['https://www.x.com/a', BRAND_ICON['x.com']],
  ['https://twitter.com/a', BRAND_ICON['x.com']], ['https://www.twitter.com/a', BRAND_ICON['x.com']],
  ['https://youtube.com/@a', BRAND_ICON['youtube.com']], ['https://www.youtube.com/@a', BRAND_ICON['youtube.com']],
  ['https://youtu.be/a', BRAND_ICON['youtube.com']],
  ['https://threads.net/@a', BRAND_ICON['threads.net']], ['https://www.threads.net/@a', BRAND_ICON['threads.net']],
  ['https://threads.com/@a', BRAND_ICON['threads.net']],
  ['https://patreon.com/a', BRAND_ICON['patreon.com']], ['https://www.patreon.com/a', BRAND_ICON['patreon.com']],
  ['https://feeds.feedburner.com/a', BRAND_ICON['feeds.feedburner.com']],
  // hosts the rows do not know
  ['https://m.facebook.com/a', GENERIC_ICON], ['https://line.me/a', GENERIC_ICON],
  ['https://discord.gg/a', GENERIC_ICON], ['https://www.books.com.tw/a', GENERIC_ICON],
  ['https://constructor/a', GENERIC_ICON],
  // mail and phone
  ['mailto:me@mail.example', mail], ['MAILTO:me@mail.example', mail],
  ['tel:+15550100', GENERIC_ICON], ['sms:+15550100', GENERIC_ICON],
  // the site's own address
  ['https://www.site.example/', house], ['https://site.example', house], ['http://SITE.example/shop?a=1#b', house],
  ['//site.example/a', house], ['/about', house], ['/', house], ['/?q=1', house],
  ['./about', house], ['../about', house], ['./', house],
  ['./a', house], ['../a', house], ['/a#b', house], ['/?q=1&x=2', house], ['/a&b', house],
  // …and what only looks like it
  ['https://shop.site.example/', GENERIC_ICON], ['https://site.example.other.example/', GENERIC_ICON],
  ['//cdn.example/x', GENERIC_ICON], ['/\\other.example/x', GENERIC_ICON],
  ['https:about', GENERIC_ICON], ['https://site.example./', GENERIC_ICON],
  // a placeholder, a place on the page, an address typed without its scheme, a bare file name: they
  // keep the link glyph they always drew
  ['#', GENERIC_ICON], ['#x', GENERIC_ICON], ['?x', GENERIC_ICON],
  ['shop.example', GENERIC_ICON], ['facebook.com/x', GENERIC_ICON], ['site.example/a', GENERIC_ICON],
  ['me@mail.example', GENERIC_ICON], ['about.html', GENERIC_ICON], ['.hidden/a', GENERIC_ICON], ['..', GENERIC_ICON],
  // spellings the brand table has never matched
  ['https://Facebook.com/a', GENERIC_ICON], ['https://facebook.com./a', GENERIC_ICON], ['https://facebook.com:443/a', GENERIC_ICON],
  ['https://x.com?q', GENERIC_ICON], ['//facebook.com/a', GENERIC_ICON],
  // no address at all
  ['', GENERIC_ICON], ['   ', GENERIC_ICON], [undefined, GENERIC_ICON], ['https://', GENERIC_ICON], ['http://[bad', GENERIC_ICON],
];

for (const [href, want] of CASES) test(`mark: ${JSON.stringify(href)}`, () => assert.equal(mark(href), want));

test('a character reference: the address safeHref returns is the one to mark', () => {
  // closed with `;` too, which the row's own `;` keeps out of a built page (social-rows-render.test.mjs)
  for (const [written, href, want] of [
    ['/&#47other.example/x', '//other.example/x', GENERIC_ICON], ['/&#47;other.example/x', '//other.example/x', GENERIC_ICON],
    ['/&#x2f;other.example/x', '//other.example/x', GENERIC_ICON], ['/&#92;other.example/x', '/\\other.example/x', GENERIC_ICON],
    ['/&#x5c;other.example/x', '/\\other.example/x', GENERIC_ICON],
    // left as text, or decoded only once: a path on this site
    ['/&sol;other.example/x', '/&sol;other.example/x', house], ['/&bsol;other.example/x', '/&bsol;other.example/x', house],
    ['/&#X2F;other.example/x', '/&#X2F;other.example/x', house], ['/&amp;#47other.example/x', '/&#47other.example/x', house],
  ]) {
    assert.equal(safeHref(written), href, written);
    assert.equal(mark(href), want, written);
  }
});

test('own address: either spelling of the configured host matches both; no host configured still reads a path', () => {
  for (const hosts of [['site.example'], ['www.site.example']]) {
    for (const href of ['https://site.example/', 'https://www.site.example/']) assert.equal(siteSocialMark(href, { selfHosts: hosts }), house);
  }
  for (const opts of [undefined, {}, { selfHosts: [] }, { selfHosts: [''] }]) {
    assert.equal(siteSocialMark('/about', opts), house);
    assert.equal(siteSocialMark('https://site.example/', opts), GENERIC_ICON);
    assert.equal(siteSocialMark('', opts), GENERIC_ICON);
  }
});

test('own address: example.com, the stand-in a build with no address is made under, is not the site', () => {
  for (const hosts of [['example.com'], ['www.example.com']]) {
    for (const href of ['https://example.com/', 'https://www.example.com/a', '//example.com/a', '#', 'about.html']) {
      assert.equal(siteSocialMark(href, { selfHosts: hosts }), GENERIC_ICON, href);
    }
    for (const href of ['/about', './about', '../about']) assert.equal(siteSocialMark(href, { selfHosts: hosts }), house, href);
  }
  // a real host beside it still counts
  assert.equal(siteSocialMark('https://site.example/', { selfHosts: ['example.com', 'site.example'] }), house);
});

test('icon=: a known name wins over every default; an unknown one changes nothing', () => {
  for (const name of Object.keys(SITE_ICONS)) {
    for (const href of ['https://facebook.com/a', 'https://line.me/a', 'mailto:me@mail.example', '/about', 'tel:+1']) {
      assert.equal(mark(href, name), SITE_ICONS[name], `${href} icon=${name}`);
    }
  }
  for (const name of ['nope', 'House', 'constructor', '__proto__', '']) {
    for (const [href, want] of CASES) assert.equal(mark(href, name), want, `${href} icon=${name}`);
  }
});

test('every glyph is an inline drawing: no picture, no script, no request', () => {
  assert.ok(Object.keys(SITE_ICONS).length >= 8);
  for (const svg of [GENERIC_ICON, ...Object.values(SITE_ICONS), ...CASES.map(([href]) => mark(href))]) {
    assert.match(svg, /^<svg viewBox="0 0 24 24" .*<\/svg>$/);
    assert.doesNotMatch(svg, /\/_icon\/|undefined|<img|<script|\son\w+=|href=|url\(/);
  }
  // the envelope and the house are drawn like the generic link glyph beside them
  const tag = (svg) => svg.slice(0, svg.indexOf('>') + 1);
  for (const svg of [mail, house]) assert.equal(tag(svg), tag(GENERIC_ICON));
});

test('socialLinksOf: `icon=` / `iconhost=` words after the address are not the address', () => {
  const one = (v) => socialLinksOf(v)[0];
  assert.deepEqual(socialLinksOf('Shop=https://x.example/?a=b icon=house ; Mail = mailto:me@x.example ; About=/about icon=mail'), [
    { label: 'Shop', href: 'https://x.example/?a=b', icon: 'house' }, { label: 'Mail', href: 'mailto:me@x.example' }, { label: 'About', href: '/about', icon: 'mail' },
  ]);
  assert.deepEqual(one('A=/a iconhost=h.example icon=x'), { label: 'A', href: '/a', icon: 'x', iconhost: 'h.example' });
  assert.deepEqual(one('A=/a icon=x icon=mail'), { label: 'A', href: '/a', icon: 'mail' });
  // inside an address, or in a label, the word is what it always was
  assert.deepEqual(one('A=/a?icon=x'), { label: 'A', href: '/a?icon=x' });
  assert.deepEqual(one('My icon=/x'), { label: 'My icon', href: '/x' });
  assert.deepEqual(one('My icon=x'), { label: 'My icon', href: 'x' });
  assert.deepEqual(one('a=b icon=https://x.example/'), { label: 'a=b icon', href: 'https://x.example/' });
});

test('socialLinksOf: the two words count in any letter case; the name after them is kept as written', () => {
  const one = (v) => socialLinksOf(v)[0];
  for (const word of ['icon', 'ICON', 'Icon']) assert.deepEqual(one(`A=/a ${word}=mail`), { label: 'A', href: '/a', icon: 'mail' }, word);
  for (const word of ['iconhost', 'ICONHOST', 'IconHost']) {
    assert.deepEqual(one(`A=/a ${word}=h.example`), { label: 'A', href: '/a', iconhost: 'h.example' }, word);
  }
  assert.deepEqual(one('A=/a icon=x ICON=mail'), { label: 'A', href: '/a', icon: 'mail' });
  assert.deepEqual(one('A=/a ICON=House'), { label: 'A', href: '/a', icon: 'House' });
  // still no name: a value that is a link target, and an item with no link left without the word
  assert.deepEqual(one('A=/a ICON=/x'), { label: 'A=/a ICON', href: '/x' });
  assert.deepEqual(one('My ICON=x'), { label: 'My ICON', href: 'x' });
});

test('a link rewriter sees the address alone, and the icon= survives the rewrite', () => {
  for (const key of ['footer-social', 'sidebar-social']) {
    const v = 'A=/old icon=mail ; B=/b';
    const [a] = parseChromeLinks(key, v);
    assert.equal(a.href, '/old');
    assert.equal(withHref(key, v, a, '/new?x=1'), 'A=/new?x=1 icon=mail ; B=/b');
    const upper = 'A=/old ICON=mail';
    assert.equal(withHref(key, upper, parseChromeLinks(key, upper)[0], '/new'), 'A=/new ICON=mail');
  }
});

test('a long item is read in linear time', () => {
  const t0 = process.hrtime.bigint();
  socialLinksOf(`A=/a${' icon=x'.repeat(50000)} end`);
  socialLinksOf(`A=/a${' icon=x'.repeat(50000)}`);
  assert.ok(Number(process.hrtime.bigint() - t0) / 1e6 < 2000);
});
