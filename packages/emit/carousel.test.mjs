import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { parseSite, serializeSite, parseParams, inlineHtml, bodyHtml, renderSiteToHtml } from '../sitetile/site-core.js';
import { emitCarousel } from './carousel.mjs';

const read = (file) => readFileSync(new URL('../sitetile/' + file, import.meta.url), 'utf8');
const fixture = read('fixtures/carousel-hero/home.md');
const emit = (section) => emitCarousel(section, { ...parseParams(section.params), cells: section.cells },
  { inline: inlineHtml, block: bodyHtml });

test('hero options round-trip with the usual headings, images and links', () => {
  const page = parseSite(fixture);
  const [hero, row] = page.sections;
  // The serializer always adds a space after the heading marker, even for an empty title.
  assert.equal(serializeSite(page), fixture.replace('##\n', '## \n'));
  assert.deepEqual(parseParams(hero.params), { layout: 'hero', autoplay: '5', cols: '2' });
  assert.deepEqual(hero.cells.map(c => [c.title, c.href]), [
    ['Dawn', ''], ['Dusk', '#s2-studies'], ['![Hills](/dawn.svg)', ''],
  ]);
  assert.equal(row.id, 's2-studies');
  assert.equal(emit(hero).split('>')[0], '<section class="st-carousel" id="s1" data-cols="2" data-dynamic-coral="carousel-hero" data-autoplay="5"');
  for (const html of [emit(hero), renderSiteToHtml({ ...page, sections: [hero] })]) {
    assert.match(html, /data-dynamic-coral="carousel-hero" data-autoplay="5"/);
    assert.equal(html.match(/class="st-car-cell /g).length, 3);
    assert.equal(html.match(/class="st-gal-fig"/g).length, 3);
    assert.match(html, /<h3>Dawn<\/h3>/);
    assert.match(html, /<a [^>]*href="#s2-studies"[^>]*>First light<\/a>/);
    assert.doesNotMatch(html, /\binert\b|st-car-hero|st-car-dots/);
  }
  assert.doesNotMatch(emit(row), /carousel-hero|autoplay/);
});

test('only an explicit hero can opt into rotation, start remains zero-based', () => {
  const render = (options) => {
    const site = parseSite(fixture.replace('layout=hero autoplay=5', options));
    return [emit(site.sections[0]), renderSiteToHtml(site)];
  };
  for (const value of ['', 'autoplay', 'autoplay=0', 'autoplay=-1', 'autoplay=5s', 'autoplay=2147484']) {
    for (const html of render('layout=hero start=1 ' + value)) {
      assert.match(html, /data-dynamic-coral="carousel-hero"/);
      assert.match(html, /data-start="1"/);
      assert.doesNotMatch(html, /data-autoplay/);
    }
  }
  assert.deepEqual(render('autoplay=5'), render(''));
  assert.deepEqual(render('layout=unknown autoplay=5'), render(''));
});

test('a hero with no slides renders the ordinary empty row', () => {
  const section = parseSite(fixture).sections[0];
  const render = params => {
    const empty = { ...section, params, cells: [] };
    return [emit(empty), renderSiteToHtml({ ...parseSite(fixture), sections: [empty] })];
  };
  assert.deepEqual(render('layout=hero autoplay=5 cols=2'), render('cols=2'));
});

test('the original smoke fixture keeps its exact carousel bytes in both renderers', () => {
  const site = parseSite(read('astro/content/scheme-check.md'));
  const hash = (html) => createHash('sha256').update(html).digest('hex');
  const section = site.sections.find(s => s.type === 'carousel');
  assert.equal(hash(emit(section)), '417d51babb62c86fbd4ec0d3875d8bdcc96a8cdcc0740c1aea161680a715812a');
  const [reference] = renderSiteToHtml(site).match(/<section class="st-carousel".*?<\/section>/s);
  assert.equal(hash(reference), '768374242aa8572f5f13bf264bf339fc3de314d5321e3b005804502a16d6b2a0');
});
