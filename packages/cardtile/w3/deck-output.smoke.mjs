// PLAYWRIGHT=/path/to/playwright/index.js node packages/cardtile/w3/deck-output.smoke.mjs
import '../../../test/lib/test-tmp.mjs';
import assert from 'node:assert/strict';
import worker from '../serve/card-worker.mjs';

const pw = await import(process.env.PLAYWRIGHT || 'playwright');
const engine = process.argv.includes('--engine') ? process.argv[process.argv.indexOf('--engine') + 1] : 'chromium';
const browser = await (pw.default ?? pw)[engine].launch();
const failures = [];
let passed = 0;
const check = (name, fn) => {
  try { fn(); passed++; console.log(`PASS ${name}`); }
  catch (e) { failures.push(name); console.log(`FAIL ${name}: ${e.message}`); }
};
const title = '<b id="title-text">x</b>';
const md = (view, yt, heading = title) => ['---', 'card-page: specimen', `title: ${heading}`, `view: ${view}`, '---', '', '## cards', '',
  '- [ ] %% card: profile w=6 %% A bio.',
  `- [ ] %% card: video w=6 yt=${yt} %%`,
  '- [ ] %% card: link w=3 %% [Site](https://a.example"data-probe="1"y=".com/)',
  '- [ ] %% card: social w=6 %% [Site](https://a.example"data-probe="1"y=".com/)', ''].join('\n');

try {
  for (const stage of ['report-only', 'enforce']) {
    for (const view of ['stack', 'list']) {
      for (const yt of ['dQw4w9WgXcQ', 'a"data-probe="1']) {
        const label = `${engine} ${stage} ${view} ${yt === 'dQw4w9WgXcQ' ? 'video id' : 'other value'}`;
        const ctx = await browser.newContext();
        try {
          const page = await ctx.newPage();
          const CARDS = { get: async (k) => k === 'specimen' ? md(view, yt) : null, async getWithMetadata(k) { return { value: await this.get(k), metadata: null }; } };
          await page.route('**/*', async (route) => {
            const u = new URL(route.request().url());
            if (u.host !== 'card.test') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Player</title>' });
            if (/^\/(?:_icon|_yt)\//.test(u.pathname)) return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>' });
            const res = await worker.fetch(new Request('http://x' + u.pathname + u.search), { CARDS, CARDS_PAGE_CSP: stage }, { waitUntil() {} });
            const headers = Object.fromEntries(res.headers); delete headers['content-length'];
            return route.fulfill({ status: res.status, headers, body: Buffer.from(await res.arrayBuffer()) });
          });
          const response = await page.goto('http://card.test/specimen');
          check(`${label}: policy header`, () => assert.ok(response.headers()[stage === 'enforce' ? 'content-security-policy' : 'content-security-policy-report-only']));
          await page.waitForSelector('.deck-bcard .nm', { state: 'attached' });
          const facts = await page.evaluate(() => ({
            name: document.querySelector('.deck-bcard .nm').textContent,
            nameChildren: document.querySelector('.deck-bcard .nm').children.length,
            icons: [...document.querySelectorAll('img[data-iconfallback]')].map((el) => ({ attrs: el.getAttributeNames(), fallback: el.dataset.iconfallback })),
            buttons: document.querySelectorAll('.st-embed-video-btn').length,
          }));
          check(`${label}: title text`, () => { assert.equal(facts.name, title); assert.equal(facts.nameChildren, 0); });
          check(`${label}: icon attribute names`, () => {
            assert.equal(facts.icons.length, 2);
            for (const icon of facts.icons) {
              assert.ok(icon.fallback.includes('"data-probe="1"'));
              assert.ok(!icon.attrs.includes('data-probe') && !icon.attrs.includes('y'));
            }
          });
          if (yt === 'dQw4w9WgXcQ') {
            await page.locator('.st-embed-video-btn').dispatchEvent('click');
            const frame = page.locator('.deck-player iframe');
            check(`${label}: one player`, () => assert.equal(facts.buttons, 1));
            const src = await frame.getAttribute('src');
            check(`${label}: player address`, () => assert.equal(src, 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&playsinline=1'));
          } else {
            check(`${label}: no video button`, () => assert.equal(facts.buttons, 0));
            if (facts.buttons) await page.locator('.st-embed-video-btn').dispatchEvent('click');
            const players = await page.locator('.deck-player iframe').count();
            check(`${label}: no player`, () => assert.equal(players, 0));
          }
        } finally { await ctx.close(); }
      }
    }
  }
} finally { await browser.close(); }
console.log(`${passed} passed; ${failures.length} failed`);
if (failures.length) process.exitCode = 1;
