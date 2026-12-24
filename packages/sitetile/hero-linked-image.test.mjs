// refs reef#5152: literal HTML goldens for both hero rendering paths.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { heroParts, parseSite, renderSiteToHtml, inlineHtml, bodyHtml, cellFigureHtml } from './site-core.js';
import { emitHero } from '../emit/hero.mjs';

const linked = '[![Portrait](/portrait.png)](https://example.com/profile)';
const body = `Intro.\n\n${linked}\n\nAfter.`;
const image = (loading) => `<img class="st-img" src="/portrait.png" alt="Portrait" loading="${loading}" decoding="async">`;
const anchor = (loading) => `<a href="https://example.com/profile" target="_blank" rel="noopener">${image(loading)}</a>`;
const page = (body, layout) => parseSite(`---\ntitle: Home\n---\n\n## Welcome\n%% sitetile: hero layout=${layout} %%\n\n${body}`);
const render = (body, layout, emitter) => {
  const site = page(body, layout);
  return emitter ? emitHero(site.sections[0], {
    media: 'avatar', layout, marqueeWords: [], enter: false, layerList: [], parallax: false,
    logo: null, logoPos: 'bottom', bgOk: null, owner: true,
  }, { inline: inlineHtml, block: bodyHtml }) : renderSiteToHtml(site);
};

for (const layout of ['split', 'bubble']) {
  for (const emitter of [false, true]) {
    test(`golden: ${layout}, ${emitter ? 'Astro emitter' : 'reference'} keeps the figure link and no empty text link`, () => {
      const html = render(body, layout, emitter);
      const art = html.match(/<div class="st-hero-art">[\s\S]*?<\/div>/)?.[0];
      assert.equal(art, emitter
        ? `<div class="st-hero-art"> ${anchor('eager')} </div>`
        : `<div class="st-hero-art">${anchor('lazy')}</div>`);
      assert.deepEqual(heroParts(body), {
        text: 'Intro.\n\nAfter.', buttons: [],
        image: { alt: 'Portrait', src: '/portrait.png', href: 'https://example.com/profile' },
        images: [{ alt: 'Portrait', src: '/portrait.png', href: 'https://example.com/profile' }],
      });
      assert.doesNotMatch(html, /\[\]|<a\b[^>]*>\s*<\/a>|st-hero-btns/);
      assert.equal(html.split('src="/portrait.png"').length - 1, 1);
    });
    test(`controls: ${layout}, ${emitter ? 'Astro emitter' : 'reference'} keeps ordinary images and inline prose`, () => {
      const html = render('![Portrait](/portrait.png)', layout, emitter);
      assert.equal(html.match(/<div class="st-hero-art">[\s\S]*?<\/div>/)?.[0], emitter
        ? `<div class="st-hero-art"> ${image('eager')} </div>`
        : `<div class="st-hero-art">${image('lazy')}</div>`);
      const inline = `Read ${linked} here.`;
      assert.equal(heroParts(inline).text, inline);
      assert.equal(heroParts(inline).images.length, 0);
      assert.doesNotMatch(render(inline, layout, emitter), /st-hero-art/);
    });
    test(`destinations: ${layout}, ${emitter ? 'Astro emitter' : 'reference'} shares cell figure checks`, () => {
      const internal = render('[![Portrait](/portrait.png)](/people/profile_(one))', layout, emitter);
      assert.match(internal, /<a href="\/people\/profile_\(one\)"><img/);
      assert.doesNotMatch(internal, /target="_blank"/);
      const refused = render('[![Portrait](/portrait.png)](unsupported:profile)', layout, emitter);
      assert.match(refused, /<div class="st-hero-art">\s*<img/);
      assert.doesNotMatch(refused, /<a\b|unsupported:profile/);
      const missing = render('[![Portrait](unsupported:portrait)](https://example.com/profile)', layout, emitter);
      assert.doesNotMatch(missing, /<a\b|<img\b/);
    });
  }
}

test('linked wiki image reuses the cell grammar and multiple paragraphs retain source order', () => {
  const parts = heroParts('![[first.png]]\n\n[![[portrait.png]]](/profile)\n\n![last](/last.png)');
  assert.deepEqual(parts.images, [
    { alt: 'first.png', src: 'first.png' },
    { alt: 'portrait.png', src: 'portrait.png', href: '/profile' },
    { alt: 'last', src: '/last.png' },
  ]);
  assert.equal(parts.text, '');
  assert.deepEqual(parts.buttons, []);
});

test('a linked image with a multiline alt remains one hero image', () => {
  const image = { alt: 'a/i.jpg\n', src: 'a_', href: '/i.jpg' };
  assert.deepEqual(heroParts('\n[![a/i.jpg\n](a_)](/i.jpg)'), {
    text: '', buttons: [], image, images: [image],
  });
});

test('cell figure golden stays byte-identical after sharing the link wrapper', () => {
  assert.equal(cellFigureHtml({ img: { alt: 'Portrait', src: '/portrait.png' }, href: 'https://example.com/profile' }),
    `<figure class="st-gal-fig">${anchor('lazy')}</figure>`);
});
