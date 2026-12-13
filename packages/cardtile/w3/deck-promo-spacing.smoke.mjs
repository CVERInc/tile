// PLAYWRIGHT=/path/to/playwright/index.js node packages/cardtile/w3/deck-promo-spacing.smoke.mjs
import '../../../test/lib/test-tmp.mjs';
import assert from 'node:assert/strict';
import worker from '../serve/card-worker.mjs';

const pw = await import(process.env.PLAYWRIGHT || 'playwright');
const engine = process.argv.includes('--engine') ? process.argv[process.argv.indexOf('--engine') + 1] : 'chromium';
const browser = await (pw.default ?? pw)[engine].launch();
const picture = '- [ ] %% card: feature w=3 img=http://card.test/picture.svg %%';
const endings = {
  pictures: [],
  links: ['- [ ] %% card: link w=6 %% [Read](https://example.org/)', '- [ ] %% card: link w=6 %% [More](https://example.org/more)'],
  prose: ['- [ ] %% card: text w=6 %% One final paragraph outside the grid.'],
};
let checks = 0;
try {
  for (const width of [390, 1280]) for (const [ending, tail] of Object.entries(endings)) {
    const md = ['---', 'card-page: specimen', 'title: Specimen', 'view: wall', '---', '', '## cards', '', ...Array(4).fill(picture), ...tail, ''].join('\n');
    const seed = { 'card:specimen:0': md, 'pool:specimen:0': 'in' };
    const CARDS = { get: async k => seed[k] ?? null, async getWithMetadata(k) { return { value: await this.get(k), metadata: null }; } };
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
    try {
      const page = await ctx.newPage();
      await page.route('**/*', async route => {
        const u = new URL(route.request().url());
        if (u.host !== 'card.test') return route.abort();
        if (u.pathname === '/picture.svg') return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="navy"/></svg>' });
        const res = await worker.fetch(new Request('https://card.feelreef.com' + u.pathname + u.search), { CARDS, PREVIEW: 'false' });
        const headers = Object.fromEntries(res.headers); delete headers['content-length'];
        return route.fulfill({ status: res.status, headers, body: Buffer.from(await res.arrayBuffer()) });
      });
      await page.goto('http://card.test/specimen');
      await page.waitForSelector('.deck-seg');
      const measure = () => page.evaluate(() => {
        const promo = document.querySelector('.st-pool-card');
        const section = document.querySelector('.st-pool');
        const grid = document.querySelector('main > .st-card > .st-grid .st-cells');
        const pictures = grid.querySelectorAll('.st-gal-cell');
        // Prose sits outside the grid. Joined links share a single outer border.
        const prose = section.previousElementSibling.querySelector('.st-prose');
        const neighbours = prose ? [prose] : grid.querySelectorAll(':scope > :is(.st-cell,.st-run)');
        const rect = e => e.getBoundingClientRect();
        const above = Math.max(...Array.from(neighbours, e => rect(e).bottom));
        return {
          count: document.querySelectorAll('.st-pool-card').length,
          prose: Boolean(prose),
          sectionMargin: getComputedStyle(section).marginTop,
          ordinary: rect(pictures[2]).top - rect(pictures[0]).bottom,
          horizontal: rect(pictures[1]).left - rect(pictures[0]).right,
          promo: rect(promo).top - above,
          grid: parseFloat(getComputedStyle(grid).rowGap),
        };
      });
      const checkWall = async (label, gap = 14) => {
        const m = await measure();
        assert.equal(m.count, 1);
        assert.equal(m.prose, ending === 'prose');
        if (m.prose) assert.equal(m.sectionMargin, '0px');
        assert.equal(m.grid, gap);
        for (const key of ['ordinary', 'horizontal', 'promo']) assert.ok(Math.abs(m[key] - m.grid) < 0.1, `${label}: ${key} gap ${m[key]} != grid gap ${m.grid}`);
        console.log(`PASS ${label}: ${JSON.stringify(m)}`); checks++;
      };
      await checkWall(`${width} ${ending} wall`);
      for (const gap of [10, 22]) {
        await page.evaluate(px => document.querySelector('main > .st-card').style.setProperty('--cp-gap', px + 'px'), gap);
        await page.waitForFunction(px => getComputedStyle(document.querySelector('.st-cells')).rowGap === px + 'px', gap);
        await checkWall(`${width} ${ending} shared gap`, gap);
      }
      await page.evaluate(() => document.querySelector('main > .st-card').style.removeProperty('--cp-gap'));
      for (const [view, mode] of [['stack', 'deck'], ['list', 'list'], ['wall', 'spread']]) {
        await page.locator(`.deck-seg button[data-m="${mode}"]`).click();
        await page.waitForFunction(v => document.documentElement.dataset.view === v, view);
        await page.waitForTimeout(350);
        if (view === 'wall') await checkWall(`${width} ${ending} returned wall`);
        else {
          const m = await page.evaluate(() => {
            const promo = document.querySelector('.st-pool-card');
            const cards = [...document.querySelectorAll('.deck-card')].sort((a, b) => +a.dataset.i - +b.dataset.i);
            return { count: document.querySelectorAll('.st-pool-card').length, last: cards.at(-1)?.contains(promo), margin: getComputedStyle(promo).margin, width: promo.getBoundingClientRect().width };
          });
          assert.equal(m.count, 1); assert.equal(m.last, true); assert.equal(m.margin, '0px'); assert.ok(m.width > 0);
          console.log(`PASS ${width} ${ending} ${view}: ${JSON.stringify(m)}`); checks++;
        }
      }
    } finally { await ctx.close(); }
  }
} finally { await browser.close(); }
console.log(`${checks} spacing and view checks passed`);
