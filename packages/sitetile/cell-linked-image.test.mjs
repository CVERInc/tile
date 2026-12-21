// refs reef#5152: cell destinations retain the pre-hero grammar (Tile 4dd1a7b5a7).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cellHeading, parseSite, renderSiteToHtml, inlineHtml, bodyHtml } from './site-core.js';
import { emitGallery } from '../emit/gallery.mjs';
import { emitGrid } from '../emit/grid.mjs';
import { emitCarousel } from '../emit/carousel.mjs';

const ctx = { inline: inlineHtml, block: bodyHtml };
const img = '<img class="st-img" src="/p.png" alt="P" loading="lazy" decoding="async">';
const cases = [
  {
    dest: '/a(b',
    heading: { title: '', body: '', label: 'P', lead: '[![P](/p.png)](/a(b)', href: '/a(b', image: { alt: 'P', src: '/p.png' } },
    markup: `<figure class="st-gal-fig"><a href="/a(b">${img}</a></figure>`,
  },
  {
    dest: '/a_(b)',
    heading: { title: '[![P](/p.png)](/a_(b))', body: '', label: '[![P](/p.png)](/a_(b))', lead: '', href: '', image: null },
    markup: `<h3><a href="/a_(b">${img}</a>)</h3>`,
  },
];

for (const { dest, heading, markup } of cases) {
  const title = `[![P](/p.png)](${dest})`;
  test(`cellHeading keeps the base result for ${dest}`, () => {
    assert.deepEqual(cellHeading({ title }), heading);
  });
  for (const kind of ['gallery', 'grid', 'carousel']) {
    for (const emitter of [false, true]) {
      test(`${kind}, ${emitter ? 'Astro emitter' : 'reference'}: base cell golden for ${dest}`, () => {
        const site = parseSite(`---\ntitle: T\n---\n\n## Cells\n%% sitetile: ${kind}${kind === 'grid' ? ' cards=image' : ''} %%\n\n### ${title}`);
        const section = site.sections[0];
        const html = !emitter ? renderSiteToHtml(site)
          : kind === 'gallery' ? emitGallery(section, {})
          : kind === 'grid' ? emitGrid(section, { imageCards: true }, ctx)
          : emitCarousel(section, { cells: section.cells }, ctx);
        assert.deepEqual(html.match(/<figure\b[^>]*>[\s\S]*?<\/figure>|<h3>[\s\S]*?<\/h3>/g), [markup]);
        assert.equal(html.split('src="/p.png"').length - 1, 1);
      });
    }
  }
}
