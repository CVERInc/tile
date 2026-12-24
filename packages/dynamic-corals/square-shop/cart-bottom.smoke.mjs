// data-cart="bottom" in a real browser: the bar at the bottom of the screen.
//
//   (cd <this repo> && python3 -m http.server 8749 &)
//   PLAYWRIGHT=/path/to/node_modules/playwright/index.js \
//     node packages/dynamic-corals/square-shop/cart-bottom.smoke.mjs \
//       http://127.0.0.1:8749/packages/dynamic-corals/square-shop/
//
// The unit test beside this file (cart-bottom.test.mjs) holds what the bar SAYS. This holds what
// only a layout engine can answer: where the bar is, whether it is shown, what it does to the page
// when pressed, and what moves. Every arm is a phone (390×664) with twelve products, so the cart
// panel under the grid starts off screen.
//
//   control        data-cart="1" on the same page: no bar is ever created.
//   empty          nothing in the basket: the bar exists and is not shown.
//   add            the bar appears, centred, 16px off the bottom edge, with the count, the total and
//                  the picture; the newest line's picture comes first; a picture flies to it.
//   press          the page scrolls to the panel, focus moves to it, and the bar goes away while the
//                  panel is on screen; scrolling back up brings it back.
//   emptied        taking the last line out hides the bar.
//   reduced motion nothing flies and the page jumps instead of gliding.
//   corner dock    a corner dock with an item in it: the bar stands above the bubble; the item
//                  leaves and the bar comes back down.
//   app bar        the renderer's installed-app bar is on: the bar stands above it.
//   reserve        the owner's --dc-dock-reserve is added; a value that is not a length is ignored.
//   remount        mounting the same element again leaves ONE bar.
//   two currencies  on a 320px phone with five pictures: both subtotals are readable in full, in the
//                  bar and in the panel, and Checkout is shut with one sentence above it.
//   checkout       the panel's Checkout sends the basket, as in every other cart mode.
//
// Every request is answered by page.route; nothing leaves the machine.
import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends

const pw = await import(process.env.PLAYWRIGHT || 'playwright');
const chromium = pw.chromium ?? pw.default?.chromium;
if (!chromium) throw new Error(`no chromium export from ${process.env.PLAYWRIGHT || 'playwright'}`);
const base = process.argv[2];
if (!base) throw new Error('usage: node cart-bottom.smoke.mjs <url of packages/dynamic-corals/square-shop/>');

const STORE = 'g_bottom_smoke';
const CART_KEY = `dc-square-shop-cart:${STORE}`;
const shopUrl = new URL('__bottom-shop.html', base).href;
const payUrl = new URL('__bottom-pay.html', base).href;
const apiBase = new URL('/__bottom-api', base).href;
const picture = (hue) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="hsl(${hue},70%,50%)"/></svg>`)}`;
const ITEMS = Array.from({ length: 12 }, (_, i) => ({
	variation_id: `V${i + 1}`, name: `Product ${i + 1}`, display_price: 10 + i, currency: 'USD', variants: [], image_url: picture(i * 30)
}));
const CATALOG = { connected: true, items: ITEMS };
const page = (cart, head = '', htmlAttrs = '') => `<!doctype html><html lang="en"${htmlAttrs}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>shop</title>
<style>body{margin:0;padding:12px}</style>${head}</head><body>
<div id="shop" data-dynamic-coral="square-shop" data-guild-id="${STORE}" data-cart="${cart}" data-api-base="${apiBase}"></div>
<script type="module" src="square-shop.js"></script></body></html>`;

const BAR = '.dc-square-shop-bottom';
const failures = [];
const b = await chromium.launch();

async function open({ cart = 'bottom', head = '', htmlAttrs = '', reducedMotion = 'no-preference', width = 390, items = ITEMS } = {}) {
	const ctx = await b.newContext({ viewport: { width, height: 664 }, reducedMotion });
	const posts = [];
	await ctx.route(shopUrl, (r) => r.fulfill({ contentType: 'text/html', body: page(cart, head, htmlAttrs) }));
	await ctx.route(payUrl, (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>pay</title>' }));
	await ctx.route('**/__bottom-api/api/v2/shop/catalog**', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...CATALOG, items }) }));
	await ctx.route('**/__bottom-api/api/v2/shop/cart', (r) => {
		posts.push(JSON.parse(r.request().postData() || 'null'));
		return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ url: payUrl }) });
	});
	const p = await ctx.newPage();
	const errs = [];
	p.on('pageerror', (e) => errs.push(String(e)));
	// Every element that is ever added under <body>, by class: the flying picture lives for 650ms,
	// and "nothing flew" has to be said about the whole arm, not about one instant of it.
	await p.addInitScript(() => {
		window.__added = [];
		new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) window.__added.push(String(n.className)); })
			.observe(document, { childList: true, subtree: true });
	});
	await p.goto(shopUrl, { waitUntil: 'load', timeout: 20000 });
	await p.waitForFunction(() => document.querySelectorAll('.dc-square-shop-grid .dc-square-shop-buy').length === 12, null, { timeout: 10000 });
	return { ctx, p, posts, errs };
}

/** The bar as a person meets it: is it shown, where is it, what does it say. Read after it settled. */
async function bar(p) {
	await p.waitForTimeout(450); // the show/hide transition is 260ms
	return p.evaluate((sel) => {
		const el = document.querySelector(sel);
		if (!el) return null;
		const r = el.getBoundingClientRect();
		const cs = getComputedStyle(el);
		return {
			shown: cs.visibility === 'visible' && Number(cs.opacity) === 1,
			gap: Math.round(window.innerHeight - r.bottom),
			centre: Math.round(r.left + r.width / 2),
			left: Math.round(r.left), right: Math.round(r.right), height: Math.round(r.height),
			count: el.querySelector('.dc-square-shop-bottom-count').textContent,
			total: el.querySelector('.dc-square-shop-bottom-total').textContent,
			panelTotal: (document.querySelector('.dc-square-shop-cart-total') || {}).textContent,
			cta: el.querySelector('.dc-square-shop-bottom-cta').textContent,
			thumbs: [...el.querySelectorAll('.dc-square-shop-bottom-thumb')].map((i) => i.getAttribute('src')),
			bars: document.querySelectorAll(sel).length
		};
	}, BAR);
}
const addProduct = (p, n) => p.locator('.dc-square-shop-grid .dc-square-shop-card').nth(n - 1).locator('.dc-square-shop-buy').click({ timeout: 5000 });
const flew = (p) => p.evaluate(() => window.__added.filter((c) => /dc-square-shop-flying/.test(c)).length);

async function arm(label, opts, body) {
	const t = await open(opts);
	const problems = [];
	const expect = (cond, msg) => { if (!cond) problems.push(msg); };
	try {
		await body(t, expect);
	} catch (e) {
		problems.push(`did not get through: ${String(e && e.message || e).split('\n')[0]}`);
	}
	if (t.errs.length) problems.push(`page errors: ${t.errs.join(' | ')}`);
	await t.ctx.close();
	if (problems.length) failures.push(`${label}: ${problems.join('; ')}`);
	else console.log(`  ✓ ${label}`);
}

await arm('control: data-cart="1" never creates a bar', { cart: '1' }, async ({ p }, expect) => {
	await addProduct(p, 1);
	await p.waitForTimeout(300);
	expect(await bar(p) === null, 'a bar exists on a data-cart="1" page');
	expect(await flew(p) === 0, 'a picture flew on a data-cart="1" page');
});

await arm('empty basket: the bar is there and not shown', {}, async ({ p }, expect) => {
	const s = await bar(p);
	expect(s && s.bars === 1, `expected one bar, found ${s ? s.bars : 0}`);
	expect(s && !s.shown, 'the bar is shown with nothing in the basket');
});

await arm('add: the bar appears, centred, 16px off the edge, with count, total and pictures; newest first; a picture flies', {}, async ({ p }, expect) => {
	await addProduct(p, 1);
	let s = await bar(p);
	expect(s.shown, 'the bar is not shown after an add');
	expect(s.gap === 16, `the bar is ${s.gap}px off the bottom edge, expected 16`);
	expect(Math.abs(s.centre - 195) <= 1, `the bar is centred on ${s.centre}, expected 195`);
	expect(s.left >= 0 && s.right <= 390, `the bar leaves the screen: ${s.left}..${s.right}`);
	expect(s.height >= 44, `the bar is ${s.height}px tall, under the 44px a thumb can trust`);
	expect(s.count === '1' && /10\.00/.test(s.total), `the bar says ${s.count} · ${s.total}, expected 1 and a total of 10.00`);
	expect(s.total === s.panelTotal, `the bar's total ${JSON.stringify(s.total)} is not the panel's ${JSON.stringify(s.panelTotal)}`);
	expect(s.cta === 'View cart', `the bar's button says ${JSON.stringify(s.cta)}`);
	expect(s.thumbs.length === 1 && s.thumbs[0] === ITEMS[0].image_url, 'the bar does not show the added product\'s picture');
	expect(await flew(p) === 1, `expected one flying picture, saw ${await flew(p)}`);
});

await arm('add: quantities and the most-recent-first order follow each press', {}, async ({ p }, expect) => {
	await addProduct(p, 1);
	await addProduct(p, 3);
	// Product 1 again, through the stepper its card now carries.
	await p.locator('.dc-square-shop-grid .dc-square-shop-card').nth(0).locator('.dc-square-shop-step').nth(1).click({ timeout: 5000 });
	const s = await bar(p);
	expect(s.count === '3', `the bar counts ${s.count}, expected 3`);
	expect(/32\.00/.test(s.total) && s.total === s.panelTotal, `the bar totals ${s.total} and the panel ${s.panelTotal}, expected 32.00 in both (2 × 10 + 12)`);
	expect(JSON.stringify(s.thumbs) === JSON.stringify([ITEMS[0].image_url, ITEMS[2].image_url]), 'the pictures are not newest-first (Product 1 was touched last)');
	const stored = JSON.parse(await p.evaluate((k) => localStorage.getItem(k), CART_KEY));
	expect(JSON.stringify(stored) === JSON.stringify([['V1', 2], ['V3', 1]]), `the stored basket is ${JSON.stringify(stored)}: the bar's order must not reach storage`);
	expect(await flew(p) === 3, `expected three flying pictures, saw ${await flew(p)}`);
	await p.waitForTimeout(800);
	expect(await p.locator('.dc-square-shop-flying').count() === 0, 'a flying picture was left on the page');
});

await arm('press: the page goes to the panel, focus moves there, the bar goes away; scrolling back brings it back', {}, async ({ p }, expect) => {
	await addProduct(p, 2);
	expect((await bar(p)).shown, 'the bar is not shown before the press');
	const before = await p.evaluate(() => document.querySelector('.dc-square-shop-cart').getBoundingClientRect().top);
	expect(before > 664, `the panel starts on screen (top ${Math.round(before)}): this arm proves nothing`);
	await p.locator(BAR).click({ timeout: 5000 });
	await p.waitForFunction(() => { const r = document.querySelector('.dc-square-shop-cart').getBoundingClientRect(); return r.top < window.innerHeight - 96 && r.bottom > 0; }, null, { timeout: 5000 });
	expect(await p.evaluate(() => document.activeElement === document.querySelector('.dc-square-shop-cart')), 'focus did not move to the panel');
	expect(!(await bar(p)).shown, 'the bar is still shown with the panel on screen');
	expect(await p.evaluate((sel) => document.activeElement !== document.querySelector(sel), BAR), 'focus is on a bar that is not shown');
	await p.evaluate(() => window.scrollTo(0, 0));
	expect((await bar(p)).shown, 'the bar did not come back after scrolling away from the panel');
});

await arm('emptied: taking the last line out hides the bar', {}, async ({ p }, expect) => {
	await addProduct(p, 1);
	expect((await bar(p)).shown, 'the bar is not shown after an add');
	await p.locator('.dc-square-shop-grid .dc-square-shop-card').nth(0).locator('.dc-square-shop-step').nth(0).click({ timeout: 5000 });
	const s = await bar(p);
	expect(!s.shown, 'the bar is shown with an empty basket');
	expect(s.count === '0' && s.thumbs.length === 0, `the hidden bar still says ${s.count} with ${s.thumbs.length} picture(s)`);
});

await arm('reduced motion: nothing flies, and the press jumps to the panel', { reducedMotion: 'reduce' }, async ({ p }, expect) => {
	await addProduct(p, 1);
	await addProduct(p, 2);
	expect((await bar(p)).shown, 'the bar is not shown under reduced motion');
	expect(await flew(p) === 0, `a picture flew under reduced motion (${await flew(p)})`);
	await p.locator(BAR).click({ timeout: 5000 });
	const top = await p.evaluate(() => document.querySelector('.dc-square-shop-cart').getBoundingClientRect().top);
	expect(top < 664 - 96, `the panel is not on screen in the same task as the press (top ${Math.round(top)})`);
});

await arm('corner dock: the bar stands above a bubble, and comes back down when the bubble leaves', {}, async ({ p }, expect) => {
	await addProduct(p, 1);
	expect((await bar(p)).gap === 16, 'the bar does not start 16px off the edge');
	await p.evaluate(() => { const d = document.createElement('dc-dock'); d.setAttribute('name', 'right'); d.appendChild(document.createElement('div')); document.body.appendChild(d); });
	let s = await bar(p);
	expect(s.gap === 68, `with a corner bubble the bar is ${s.gap}px off the edge, expected 68 (16 + 44 + 8)`);
	await p.evaluate(() => { document.querySelector('dc-dock > div').hidden = true; });
	s = await bar(p);
	expect(s.gap === 16, `with the bubble hidden the bar is ${s.gap}px off the edge, expected 16`);
	await p.evaluate(() => { document.querySelector('dc-dock > div').hidden = false; });
	expect((await bar(p)).gap === 68, 'the bar did not rise again when the bubble came back');
	await p.evaluate(() => document.querySelector('dc-dock > div').remove());
	expect((await bar(p)).gap === 16, 'the bar did not come down when the bubble left');
});

await arm('app bar: the bar stands above the renderer\'s installed-app bar', { htmlAttrs: ' data-dc-dock-bar' }, async ({ p }, expect) => {
	await addProduct(p, 1);
	const s = await bar(p);
	expect(s.gap === 72, `with the app bar on the bar is ${s.gap}px off the edge, expected 72 (16 + 3.5rem)`);
});

await arm('reserve: the owner\'s --dc-dock-reserve is added', { head: '<style>:root{--dc-dock-reserve:40px}</style>' }, async ({ p }, expect) => {
	await addProduct(p, 1);
	const s = await bar(p);
	expect(s.gap === 56, `with a 40px reserve the bar is ${s.gap}px off the edge, expected 56`);
});

await arm('reserve: a value that is not a length is ignored, and the bar stays on the screen edge', { head: '<style>:root{--dc-dock-reserve:banana}</style>' }, async ({ p }, expect) => {
	await addProduct(p, 1);
	const s = await bar(p);
	expect(s.shown && s.gap === 16, `with an invalid reserve the bar is ${s.gap}px off the edge, expected 16`);
});

await arm('remount: mounting the same element again leaves one bar, and it still works', {}, async ({ p }, expect) => {
	await addProduct(p, 1);
	await p.evaluate(async () => {
		const m = await import('./square-shop.js');
		await m.mount(document.getElementById('shop'));
	});
	await p.waitForFunction(() => document.querySelectorAll('.dc-square-shop-grid .dc-square-shop-card').length === 12, null, { timeout: 10000 });
	await p.waitForTimeout(300);
	let s = await bar(p);
	expect(s.bars === 1, `${s.bars} bars after a second mount`);
	expect(s.shown && s.count === '1', `the remounted bar says ${s.count} and shown=${s.shown}`);
	await addProduct(p, 2);
	s = await bar(p);
	expect(s.bars === 1 && s.count === '2', `after an add on the remounted shop: ${s.bars} bar(s), count ${s.count}`);
});

await arm('two currencies, 320px: both subtotals in full, and Checkout is shut with the reason above it', {
	width: 320, items: ITEMS.map((it, i) => (i % 2 ? it : { ...it, display_price: 128000, currency: 'JPY' }))
}, async ({ p, posts }, expect) => {
	for (let n = 1; n <= 5; n++) await addProduct(p, n);
	const s = await bar(p);
	expect(s.shown && s.left >= 0 && s.right <= 320, `the bar is ${s.left}..${s.right} on a 320px screen`);
	expect(s.total.replace(/\u00a0/g, ' ') === 'JPY 384,000 + USD 24.00', `the bar totals ${JSON.stringify(s.total)}`);
	const cut = await p.evaluate(() => [...document.querySelectorAll('.dc-square-shop-bottom-total, .dc-square-shop-cart-total')]
		.filter((n) => n.scrollWidth > n.clientWidth || n.scrollHeight > n.clientHeight + 2).map((n) => `${n.className} ${n.scrollWidth}x${n.scrollHeight} in ${n.clientWidth}x${n.clientHeight}`));
	expect(cut.length === 0, `cut off: ${cut.join(', ')}`);
	const button = await p.evaluate((sel) => {
		const edge = (q) => document.querySelector(q).getBoundingClientRect().right;
		return edge(sel) - edge(`${sel}-cta`);
	}, BAR);
	expect(button >= 0, `the button sticks out of the bar by ${Math.round(-button)}px`);
	const panel = await p.evaluate(() => ({
		totals: document.querySelectorAll('.dc-square-shop-cart-total').length,
		shut: document.querySelector('.dc-square-shop-checkout').disabled,
		said: (document.querySelector('.dc-square-shop-cart-limit') || {}).textContent
	}));
	expect(panel.totals === 2 && panel.shut && /different currencies/.test(panel.said || ''), `the panel says ${JSON.stringify(panel)}`);
	expect(posts.length === 0, `${posts.length} checkout requests`);
});

await arm('checkout: the panel sends the basket, as in every other cart mode', {}, async ({ p, posts }, expect) => {
	await addProduct(p, 1);
	await addProduct(p, 2);
	await p.locator(BAR).click({ timeout: 5000 });
	await Promise.all([
		p.waitForURL('**/__bottom-pay.html', { timeout: 10000 }),
		p.locator('.dc-square-shop-cart .dc-square-shop-checkout').click({ timeout: 5000 })
	]);
	expect(posts.length === 1, `${posts.length} checkout requests`);
	const sent = posts[0] && posts[0].items;
	expect(JSON.stringify(sent) === JSON.stringify([{ variation_id: 'V1', quantity: 1 }, { variation_id: 'V2', quantity: 1 }]), `the checkout sent ${JSON.stringify(sent)}`);
});

await b.close();

if (failures.length) {
	console.error('✗ cart-bottom smoke:\n' + failures.map((f) => '    ' + f).join('\n'));
	process.exit(1);
}
console.log('✓ cart-bottom smoke: the bar shows what the panel holds, leads to it, and keeps out of the way of the dock');
