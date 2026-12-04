// The shop completion page with a long order reference, in a real browser at phone width.
//
//   (cd <this repo> && python3 -m http.server 8749 &)
//   PLAYWRIGHT=/path/to/node_modules/playwright/index.js \
//     node packages/dynamic-corals/square-shop/complete-long-reference.smoke.mjs \
//       http://127.0.0.1:8749/packages/dynamic-corals/square-shop/
//
// A provider order id is one unbroken token of 60+ characters. The page is the real emitted
// completion page (renderCompletion) with the renderer's site.css, a 390px viewport and an outcome
// that carries such a reference; the page must not scroll sideways, and the reference must still be
// printed whole. The heading gets the same token, since a result view can put the reference there.
//
// Every request is answered by page.route; nothing leaves the machine.
import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { matchShopComplete, renderCompletion } from './shop-function-template.js';

const pw = await import(process.env.PLAYWRIGHT || 'playwright');
const chromium = pw.chromium ?? pw.default?.chromium;
if (!chromium) throw new Error(`no chromium export from ${process.env.PLAYWRIGHT || 'playwright'}`);
const base = process.argv[2];
if (!base) throw new Error('usage: node complete-long-reference.smoke.mjs <url of packages/dynamic-corals/square-shop/>');

const here = path.dirname(fileURLToPath(import.meta.url));
const css = readFileSync(path.join(here, '..', '..', 'sitetile', 'astro', 'src', 'styles', 'site.css'), 'utf8');
const REF = 'cs_' + 'aB3xZ9'.repeat(10).slice(0, 61); // 64 characters, no break point
const WIDTH = 390;

const shops = [{ shopPath: '/shop', guildId: 'g_long_ref_smoke' }];
const matched = matchShopComplete('/shop/complete', shops);
const env = { ASSETS: { fetch: async () => new Response('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Shop</title></head><body><main>GRID</main></body></html>') } };
const completeUrl = new URL('__complete-long-ref.html', base).href;
const html = await (await renderCompletion(new Request(completeUrl.replace(/__complete-long-ref\.html$/, 'shop/complete') + '?ref=' + REF), env, { siteId: 'site-key' }, matched)).text();

const failures = [];
const expect = (ok, msg) => { if (!ok) failures.push(msg); };
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: WIDTH, height: 664 } });
await ctx.route(completeUrl, (r) => r.fulfill({ contentType: 'text/html', body: html }));
await ctx.route('**/api/v2/shop/checkout/outcome**', (r) => r.fulfill({
	contentType: 'application/json',
	body: JSON.stringify({ ok: true, state: 'paid', currency: 'USD', total_minor: 1000, order_ref: REF, lines: [{ name: 'Item', qty: 1, amount_minor: 1000 }] })
}));
const p = await ctx.newPage();
const errs = [];
p.on('pageerror', (e) => errs.push(String(e)));
await p.goto(completeUrl, { waitUntil: 'load', timeout: 20000 });
await p.addStyleTag({ content: css });
await p.waitForSelector('#dc-shop-outcome strong', { timeout: 10000 });

const read = () => p.evaluate(() => ({
	scrollWidth: document.documentElement.scrollWidth,
	strong: document.querySelector('#dc-shop-outcome strong')?.textContent ?? '',
	heading: document.getElementById('dc-shop-heading').textContent
}));

let s = await read();
expect(s.strong === REF, `the reference is printed whole: "${s.strong}"`);
expect(s.scrollWidth <= WIDTH, `the page is ${s.scrollWidth}px wide at ${WIDTH}px with the reference in the outcome`);

await p.evaluate((ref) => { document.getElementById('dc-shop-heading').textContent = ref; }, REF);
s = await read();
expect(s.scrollWidth <= WIDTH, `the page is ${s.scrollWidth}px wide at ${WIDTH}px with the reference in the heading`);
expect(errs.length === 0, `page errors: ${errs.join(' | ')}`);

await b.close();

if (failures.length) {
	console.error('✗ complete-long-reference smoke:\n' + failures.map((f) => '    ' + f).join('\n'));
	process.exit(1);
}
console.log('✓ complete-long-reference smoke: a long order reference wraps instead of widening the completion page');
