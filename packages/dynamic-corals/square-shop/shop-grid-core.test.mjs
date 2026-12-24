import { renderShopGrid } from './product-page-core.js';

let pass = 0, fail = 0;
function ok(name, cond, detail = '') { (cond ? pass++ : fail++); console.log((cond ? 'PASS' : 'FAIL'), '-', name, detail && !cond ? '| ' + detail : ''); }

const items = [
  { variation_id: 'V1', name: 'Apron Set', slug: 'apron-set', image_url: 'https://x/a.jpg', display_price: 40, currency: 'USD', add_label: null, buy_label: null },
  { variation_id: 'V2', name: 'Pins <b>&', slug: null, image_url: null, display_price: 10, currency: 'USD', add_label: null, buy_label: null },
  { variation_id: 'V3', name: 'x', slug: 's', display_price: null, currency: 'USD' }, // no image, null price
];

// ── cart mode ──
const c = renderShopGrid(items, { cart: true, detailBase: '/shop', labels: {} });
ok('cart: layout wrapper', c.gridHtml.includes('class="dc-square-shop-layout"'));
ok('cart: grid has SSR marker', c.gridHtml.includes('class="dc-square-shop-grid" data-ssr="1"'));
ok('cart: empty cart panel present', c.gridHtml.includes('<div class="dc-square-shop-cart"></div>'));
ok('cart: 3 cards', (c.gridHtml.match(/dc-square-shop-card/g) || []).length === 3);
ok('cart: card carries data-variation-id', c.gridHtml.includes('data-variation-id="V1"'));
ok('cart: Add to cart button (not Buy)', c.gridHtml.includes('>Add to cart</button>') && !c.gridHtml.includes('>Buy<'));
ok('cart: V1 links to /shop/apron-set', c.gridHtml.includes('href="/shop/apron-set"'));
ok('cart: V1 has img', c.gridHtml.includes('class="dc-square-shop-img" src="https://x/a.jpg"'));
ok('cart: V1 price formatted and unambiguous', c.gridHtml.includes('USD') && c.gridHtml.includes('40.00'));
ok('cart: V2 no slug → no link anchor for it', !c.gridHtml.includes('href="/shop/null"'));
ok('cart: V2 no image → no img tag between its markers', c.gridHtml.split('data-variation-id="V2"')[1].split('data-variation-id')[0].indexOf('<img') === -1);
ok('cart: V2 name escaped (<b> → &lt;b&gt;)', c.gridHtml.includes('Pins &lt;b&gt;&amp;'));
ok('cart: V3 null price → empty price cell (no NaN/$)', /class="dc-square-shop-price"><\/p>/.test(c.gridHtml.replace(/\s+/g,' ')) || c.gridHtml.includes('class="dc-square-shop-price"></p>'));

ok('cart: card embeds data-price for hydration', c.gridHtml.includes('data-price="40"'));
ok('cart: card embeds data-currency', c.gridHtml.includes('data-currency="USD"'));
ok('cart: card embeds data-slug when present', c.gridHtml.includes('data-slug="apron-set"'));
ok('cart: V3 null price → no data-price attr', c.gridHtml.split('data-variation-id="V3"')[1].split('>')[0].indexOf('data-price')===-1);

// ── instant mode ──
const i = renderShopGrid(items, { cart: false, detailBase: '/shop', labels: {} });
ok('instant: NO layout wrapper', !i.gridHtml.includes('dc-square-shop-layout'));
ok('instant: NO cart panel', !i.gridHtml.includes('dc-square-shop-cart"'));
ok('instant: Buy button (not Add)', i.gridHtml.includes('>Buy</button>') && !i.gridHtml.includes('>Add<'));

// ── header mode (data-cart="header"): cart mode, sidebar suppressed, panel still present ──
const h = renderShopGrid(items, { cart: true, noSidebar: true, detailBase: '/shop', labels: {} });
ok('header: hosted-cart layout class', h.gridHtml.includes('dc-square-shop-layout--hosted-cart'));
ok('header: cart panel still rendered (for drawer relocation)', h.gridHtml.includes('dc-square-shop-cart"'));
ok('header: Add button (cart mode, not Buy)', h.gridHtml.includes('>Add to cart</button>') && !h.gridHtml.includes('>Buy<'));
ok('header: css hides inline panel', h.gridCss.includes('dc-square-shop-layout--hosted-cart > .dc-square-shop-cart'));
ok('cart(1): NO hosted-cart class (back-compat)', !c.gridHtml.includes('hosted-cart'));

// ── bottom mode (data-cart="bottom"): cart mode, panel present and full width under the grid ──
const bm = renderShopGrid(items, { cart: true, bottomCart: true, detailBase: '/shop', labels: {} });
ok('bottom: bottom-cart layout class, and not the hosted one', bm.gridHtml.includes('dc-square-shop-layout dc-square-shop-layout--bottom-cart"') && !bm.gridHtml.includes('hosted-cart'));
ok('bottom: cart panel rendered', bm.gridHtml.includes('dc-square-shop-cart"'));
ok('bottom: Add button (cart mode, not Buy)', bm.gridHtml.includes('>Add to cart</button>') && !bm.gridHtml.includes('>Buy<'));
ok('bottom: css makes the panel a full-width block', bm.gridCss.includes('dc-square-shop-layout--bottom-cart > .dc-square-shop-cart { flex-basis: 100%; max-width: none; position: static;'));
ok('cart(1) and header: NO bottom-cart class', !c.gridHtml.includes('bottom-cart') && !h.gridHtml.includes('bottom-cart'));
ok('cart(1), header and instant: the stylesheet carries no bottom-cart rule, and is one and the same', !c.gridCss.includes('bottom-cart') && c.gridCss === h.gridCss && c.gridCss === i.gridCss);
ok('bottom: the stylesheet is that same one plus its own rules', bm.gridCss.startsWith(c.gridCss) && bm.gridCss.length > c.gridCss.length);

// ── label overrides + no detailBase ──
const p = renderShopGrid([items[0]], { cart: true, labels: { add: '加入' } });
ok('label override + no detailBase → plain (no link)', p.gridHtml.includes('>加入</button>') && !p.gridHtml.includes('dc-square-shop-link'));

// ── css ──
ok('gridCss carries the grid styles', c.gridCss.includes('.dc-square-shop-grid') && c.gridCss.includes('.dc-square-shop-buy'));
ok('empty items → empty grid, no crash', renderShopGrid([], { cart: true }).gridHtml.includes('dc-square-shop-grid'));
ok('null items → no crash', renderShopGrid(null, {}).gridHtml.includes('dc-square-shop-grid'));

// ── JPY tax-inclusive price (税込) — RUNBOOK-square-seller-connection-to-rsp-2026-08-27.md,
// 「稅的定案」: no per-site setting, the rule follows the merchant's currency. USD (`items`, above)
// must render byte-for-byte as before; a JPY item gets the label once, right after the price. ──
ok('USD grid (existing fixture): NO tax-inclusive label anywhere in the grid', !c.gridHtml.includes('dc-tax-inclusive'));

const jpyItems = [
	{ variation_id: 'JV1', name: 'Doodle Book #1', slug: 'doodle-book-1', image_url: 'https://x/doodle.jpg', display_price: 1400, currency: 'JPY' },
	{
		variation_id: 'JV2', name: 'Postcard Set', slug: 'postcard-set', image_url: 'https://x/pc.jpg', currency: 'JPY',
		variants: [
			{ id: 'a', display_price: 500, currency: 'JPY' },
			{ id: 'b', display_price: 900, currency: 'JPY' }
		]
	}
];
const j = renderShopGrid(jpyItems, { cart: true, detailBase: '/shop', labels: {}, locale: 'ja-JP' });
ok('JPY single price: tax-inclusive label right after the price, in the SAME <p>',
	j.gridHtml.includes('<p class="dc-square-shop-price">¥1,400<small class="dc-tax-inclusive">税込</small></p>'),
	(j.gridHtml.match(/data-variation-id="JV1"[\s\S]*?<p class="dc-square-shop-price">[\s\S]*?<\/p>/) || [])[0]);
ok('JPY multi-variant range: label appears ONCE at the end (never duplicated on both min and max)',
	j.gridHtml.includes('<p class="dc-square-shop-price">¥500~¥900<small class="dc-tax-inclusive">税込</small></p>')
	&& !j.gridHtml.includes('税込~')
	&& (j.gridHtml.match(/税込/g) || []).length === 2, // exactly one per JPY card (2 cards)
	j.gridHtml.match(/<p class="dc-square-shop-price">[\s\S]*?<\/p>/g) + '');

// 0.11.10 (finding #15, 2026-09-03 cold-read): the SSR half of "the tax word follows the PAGE's own
// locale, not always Japanese". WHETHER it shows still follows the currency (JPY-priced items on
// every one of these); WHAT WORD is the only thing that changes below. Price PREFIX is a separate,
// pre-existing rule (fmtPrice's own "¥ is only a JPY locale's own glyph" — ja gets ¥, everyone else
// (including zh, whose "own" yen glyph is reserved for CNY, not JPY) gets the ISO code, and Intl
// puts a NO-BREAK SPACE — not U+0020 — between a currencyDisplay:'code' code and the amount) — not
// touched here, just not fought either.
const jpySingle = [jpyItems[0]];
const NBSP = ' ';
const localeWords = { 'zh-TW': ['含稅', `JPY${NBSP}1,400`], 'zh-Hant': ['含稅', `JPY${NBSP}1,400`], 'zh-CN': ['含税', `JPY${NBSP}1,400`], 'zh-Hans': ['含税', `JPY${NBSP}1,400`], 'en-US': ['incl. tax', `JPY${NBSP}1,400`] };
for (const [locale, [word, price]] of Object.entries(localeWords)) {
	const g = renderShopGrid(jpySingle, { cart: true, detailBase: '/shop', labels: {}, locale });
	ok(`SSR grid, locale=${locale}: tax-inclusive label reads "${word}", not 税込`,
		g.gridHtml.includes(`<p class="dc-square-shop-price">${price}<small class="dc-tax-inclusive">${word}</small></p>`)
		&& !g.gridHtml.includes('税込'),
		(g.gridHtml.match(/<p class="dc-square-shop-price">[\s\S]*?<\/p>/) || [])[0]);
}

// ── dynamic-coral-css: SHOP_GRID_CSS follows the site's declared per-site mode, consumed here
// through `config.dynamicCoralCss` — legacy (absent, the `c` fixture above) stays byte-
// identical to what `renderShopGrid` always emitted; declared wraps the SAME text in
// `@layer reef.corals` and changes nothing else (gridHtml untouched). ──
{
	ok('legacy: no dynamic-coral-css declaration → gridCss has no @layer wrapper', !c.gridCss.includes('@layer'));

	const cLayered = renderShopGrid(items, { cart: true, detailBase: '/shop', labels: {}, dynamicCoralCss: 'layered' });
	ok('declared: gridCss is the SAME CSS text, wrapped in @layer reef.corals and nothing else',
		cLayered.gridCss === `@layer reef.corals {\n${c.gridCss}\n}`);
	ok('declared vs legacy: gridHtml is unaffected by the declaration', cLayered.gridHtml === c.gridHtml);

	// Any value other than the one accepted token behaves exactly like absent — this file only
	// CONSUMES the baked mode, it does not validate it (that is emit-shop-function.mjs's job).
	const cBogus = renderShopGrid(items, { cart: true, detailBase: '/shop', labels: {}, dynamicCoralCss: 'legacy' });
	ok('an unrecognised mode value falls through to unwrapped (validation is not this file\'s job)',
		cBogus.gridCss === c.gridCss);
}

// ── sold out: `available` is per variation, ABSENT means available, only an explicit `false` is out ──
{
	const flag = (available) => (available === undefined ? {} : { available });
	const one = (available, extra = {}) => ({ variation_id: 'S1', name: 'n', slug: 's', image_url: 'https://x/s.jpg', display_price: 5, currency: 'USD',
		variants: [{ id: 'S1', display_price: 5, ...flag(available) }], ...extra });
	const many = (...flags) => ({ variation_id: 'M1', name: 'm', slug: 'm', currency: 'USD', display_price: 5,
		variants: flags.map((available, n) => ({ id: `M${n + 1}`, display_price: 5 + n, ...flag(available) })) });
	const SOLD = '<button type="button" class="dc-square-shop-buy" disabled>Sold out</button>';
	for (const cart of [true, false]) {
		const mode = cart ? 'cart' : 'instant';
		const live = `<button type="button" class="dc-square-shop-buy">${cart ? 'Add to cart' : 'Buy'}</button>`;
		const draw = (it, labels = {}) => renderShopGrid([it], { cart, detailBase: '/shop', labels }).gridHtml;
		const out = draw(one(false, { add_label: 'x', buy_label: 'x' }));
		ok(`${mode}: available:false → the disabled sold-out button and no other`, out.includes(SOLD) && (out.match(/<button/g) || []).length === 1, out);
		ok(`${mode}: available:false → listed, linked, priced and pictured as before`, out.includes('href="/shop/s"') && out.includes('5.00') && out.includes('<img'));
		ok(`${mode}: available:true and absent draw the same live card, with no availability in the markup`,
			draw(one(true)) === draw(one()) && draw(one()).includes(live) && !draw(one()).includes('available') && !draw(one()).includes('Sold out'));
		ok(`${mode}: null and other non-false values are not sold out`, [null, 0, ''].every((v) => draw(one(v)).includes(live)));
		const mixed = draw(many(false, undefined));
		ok(`${mode}: some variations out → still the link to the options`, mixed.includes('Choose options') && !mixed.includes('Sold out'));
		ok(`${mode}: a mixed card tells the browser which variation is out, and only that one`, (mixed.match(/&quot;available&quot;:false/g) || []).length === 1);
		const all = draw(many(false, false));
		ok(`${mode}: every variation out → a sold-out card that keeps its link, range and variations`,
			all.includes(SOLD) && !all.includes('Choose options') && all.includes('href="/shop/m"') && all.includes('5.00~')
			&& all.includes('data-variant-count="2"') && all.includes('data-variants='), all);
		ok(`${mode}: the author's sold-out label wins`, draw(one(false), { soldOut: 'Gone <b>' }).includes(' disabled>Gone &lt;b&gt;</button>'));
	}
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
