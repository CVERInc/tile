import { formatMoney, renderProductPage, renderShopGrid } from './product-page-core.js';

let pass = 0, fail = 0;
function ok(name, cond, detail = '') { (cond ? pass++ : fail++); console.log((cond ? 'PASS' : 'FAIL'), '-', name, detail && !cond ? '| ' + detail : ''); }

ok('JPY on ja keeps the local yen symbol', formatMoney({ minor: 1200, currency: 'JPY', locale: 'ja-JP' }) === '¥1,200');
ok('USD on zh-TW names the currency', formatMoney({ minor: 1900, currency: 'USD', locale: 'zh-TW' }).includes('USD'));
ok('TWD on en-US names the currency', formatMoney({ minor: 60000, currency: 'TWD', locale: 'en-US' }).includes('TWD'));
ok('EUR keeps its unambiguous symbol', formatMoney({ minor: 1900, currency: 'EUR', locale: 'en-US' }).includes('€'));

// The decimals a stored amount is charged in, written out here and never read from the code under
// test. [decimals, currencies]; a stored 500000 prints as 500,000 / 5,000.00 / 500.000.
const DIGITS_TABLE = [
	[0, 'BIF CLP DJF GNF JPY KMF KRW MGA PYG RWF VND VUV XAF XOF XPF'],
	[3, 'BHD JOD KWD LYD OMR TND'],
	[2, 'AFN ALL COP HUF IDR IQD IRR KPW LAK LBP MMK PKR SLL SOS SYP YER ISK UGX USD TWD']
];
const AMOUNT_500000 = { 0: '500,000', 2: '5,000.00', 3: '500.000' };
const MAJOR_500000 = { 0: 500000, 2: 5000, 3: 500 };
const LD_500000 = { 0: '500000', 2: '5000.00', 3: '500.000' };
for (const [digits, list] of DIGITS_TABLE) {
	for (const code of list.split(' ')) {
		const amount = (s) => String(s).replace(/^\D+/, '');
		ok(`${code}: formatMoney prints a stored 500000 in ${digits} decimals`, amount(formatMoney({ minor: 500000, currency: code, locale: 'en-US' })) === AMOUNT_500000[digits], formatMoney({ minor: 500000, currency: code, locale: 'en-US' }));
		const card = (extra) => renderShopGrid([{ variation_id: 'V', name: 'n', slug: 's', currency: code, ...extra }], { cart: true, detailBase: '/shop', labels: {} }).gridHtml.match(/dc-square-shop-price">([^<]*)</)[1];
		ok(`${code}: a catalogue price of ${MAJOR_500000[digits]} prints in ${digits} decimals`, amount(card({ display_price: MAJOR_500000[digits] })) === AMOUNT_500000[digits], card({ display_price: MAJOR_500000[digits] }));
		const two = [{ id: 'a', price_minor: 500000 }, { id: 'b', price_minor: 500000 }];
		ok(`${code}: a variant price held as minor units prints in ${digits} decimals`, amount(card({ display_price: 1, variants: two })) === AMOUNT_500000[digits], card({ display_price: 1, variants: two }));
		const ld = renderProductPage({ title: 'T', slug: 't', images: [], variants: [{ id: 'a', price_minor: 500000, currency: code, available: true }] }, { guildId: 'g1', shopPath: '/shop', labels: {} }).headMeta;
		ok(`${code}: the structured-data price of a stored 500000 has ${digits} decimals`, ld.includes(`"price":"${LD_500000[digits]}"`), ld);
	}
}

// RICH (stripe-like): 2 images, 3 variants
const rich = {
	processor: 'stripe', id: 'prod_MOCK', slug: 'mock-hoodie', title: 'Mock Hoodie',
	description: 'Cozy.\n\nSecond paragraph & <b>bold</b> danger.',
	images: ['https://x/front.png', 'https://x/back.png'],
	variants: [
		{ id: 'price_S', title: 'Small', price_minor: 4000, currency: 'USD', display_price: 40.0, available: true },
		{ id: 'price_M', title: 'Medium', price_minor: 4000, currency: 'USD', display_price: 40.0, available: true },
		{ id: 'price_L', title: 'Large', price_minor: 4500, currency: 'USD', display_price: 45.0, available: true }
	]
};
const cfg = { guildId: 'g1', apiBase: 'https://api', shopPath: '/shop', canonical: 'https://example.com/shop/mock-hoodie', siteName: 'Example', labels: {} };
const r = renderProductPage(rich, cfg);

ok('title composed', r.title === 'Mock Hoodie — Example', r.title);
ok('og:title in head', r.headMeta.includes('property="og:title" content="Mock Hoodie"'));
ok('og:image = hero', r.headMeta.includes('og:image" content="https://x/front.png"'));
ok('og:type product', r.headMeta.includes('og:type" content="product"'));
ok('canonical present', r.headMeta.includes('rel="canonical" href="https://example.com/shop/mock-hoodie"'));
ok('JSON-LD Product schema', r.headMeta.includes('"@type":"Product"') && r.headMeta.includes('"price":"40.00"') && r.headMeta.includes('"price":"45.00"'));
ok('JSON-LD escapes </script', !r.headMeta.includes('</script></script>'));
ok('gallery has thumbnails (multi-image)', (r.bodyHtml.match(/data-dc-thumb data-src/g) || []).length === 2);
ok('variant selector rendered (multi-variant)', r.bodyHtml.includes('<select data-dc-variant') && (r.bodyHtml.match(/<option /g) || []).length === 3);
ok('add-to-cart button', r.bodyHtml.includes('data-dc-add') && r.bodyHtml.includes('Add to cart'));
ok('breadcrumb links to shop', r.bodyHtml.includes(`href="/shop"`) && r.bodyHtml.includes('Shop'));
ok('description escaped (no raw <b>)', r.bodyHtml.includes('&lt;b&gt;bold&lt;/b&gt;') && !r.bodyHtml.includes('<b>bold'));
ok('description split into paragraphs', (r.bodyHtml.match(/<p>/g) || []).length >= 2);
ok('client script shares cart key', r.bodyHtml.includes('dc-square-shop-cart:'));
ok('theme tokens used', r.bodyHtml.includes('var(--gd-accent'));
const mobileCss = (r.bodyHtml.match(/@media \(max-width: 640px\) \{[\s\S]*?\n\}/) || [''])[0];
ok('mobile CSS gives add-to-cart and option select 44px tap targets',
	mobileCss.includes('.dc-pp-add, .dc-pp-variant select { min-height: 44px; }'));
// 🔴 Checked against the price PARAGRAPH specifically, not bodyHtml as a whole — the stylesheet and
// the client script's `appendTaxLabel()` helper both carry the string `dc-tax-inclusive` in their
// OWN source, and both ship on every page regardless of currency, so a whole-body substring check
// false-positives on every fixture.
ok('rich (USD): price paragraph has NO tax-inclusive label — unchanged behavior for non-JPY currencies',
	!(r.bodyHtml.match(/<p class="dc-pp-price"[\s\S]*?<\/p>/) || [''])[0].includes('dc-tax-inclusive'));

// SPARSE (square-like): 1 image, 1 variant
const sparse = {
	processor: 'square', id: 'ITM', slug: 'riso-poster', title: 'RISO poster', description: 'A poster.',
	images: ['https://x/poster.jpg'],
	variants: [{ id: 'v1', title: 'Regular', price_minor: 500, currency: 'USD', display_price: 5.0, available: true }]
};
const s = renderProductPage(sparse, { guildId: 'g1', shopPath: '/shop', siteName: 'Example', labels: {} });
ok('sparse: no thumbnails (single image)', !s.bodyHtml.includes('data-dc-thumb data-src'));
ok('sparse: no variant selector (single variant)', !s.bodyHtml.includes('<select data-dc-variant'));
ok('sparse: still has add + price', s.bodyHtml.includes('data-dc-add') && s.bodyHtml.includes('USD') && s.bodyHtml.includes('5.00'));
ok('sparse (USD): price paragraph has NO tax-inclusive label — unchanged behavior for non-JPY currencies',
	!(s.bodyHtml.match(/<p class="dc-pp-price"[\s\S]*?<\/p>/) || [''])[0].includes('dc-tax-inclusive'));

// EMPTY variants -> sold out, disabled
const dead = renderProductPage({ title: 'Gone', images: [], variants: [] }, {});
ok('no variants -> sold out disabled', dead.bodyHtml.includes('Sold out') && dead.bodyHtml.includes('disabled'));

// ── the two item-detail shapes (0.11.0) ──────────────────────────────────
// FLAT — what an RSP older than reef PR #107 answers: no title, no images[], no
// variants[], only the flat fields. Read literally that is a product with zero
// variants, which is the blank-title / empty-gallery / "Sold out" regression
// RUNBOOK §7 #2 predicted on a page every grid card links to.
const flat = {
	id: 'ITM_DOODLE', slug: 'doodle-book-1',
	name: 'Doodle Book #1',
	description: 'A hand-bound sketchbook, JPY priced.',
	variation_id: 'HGMA66X7IHP4FMUBZLNOGA45',
	price_minor: 1400, display_price: '1400', currency: 'JPY',
	image_url: 'https://x/doodle.jpg'
};
const f = renderProductPage(flat, { guildId: 'g1', shopPath: '/shop', siteName: 'northwind', labels: {}, locale: 'ja-JP' });
ok('flat: title falls back to `name`', f.title === 'Doodle Book #1 — northwind', f.title);
ok('flat: <h1> is not blank', f.bodyHtml.includes('>Doodle Book #1</h1>'));
ok('flat: og:title carries the name', f.headMeta.includes('og:title" content="Doodle Book #1"'));
// 🔴 Asserted on the ELEMENT, not on the class name: bodyHtml carries its own
// <style> and <script>, and `.dc-pp-img--empty` / `[data-dc-thumb]` appear in both
// of those whatever the gallery rendered. A bare `!includes('dc-pp-img--empty')`
// was red against a correct gallery — the guard was reading its own stylesheet.
ok('flat: gallery shows image_url, not the empty placeholder',
	f.bodyHtml.includes('<img class="dc-pp-img" data-dc-main src="https://x/doodle.jpg"')
	&& !f.bodyHtml.includes('<div class="dc-pp-img dc-pp-img--empty">'));
ok('flat: og:image is the image_url', f.headMeta.includes('og:image" content="https://x/doodle.jpg"'));
ok('flat: BUY IS ENABLED (not "Sold out")',
	f.bodyHtml.includes('data-dc-add >Add to cart</button>') || (f.bodyHtml.includes('Add to cart') && !f.bodyHtml.includes('Sold out')),
	f.bodyHtml.slice(f.bodyHtml.indexOf('dc-pp-add'), f.bodyHtml.indexOf('dc-pp-add') + 120));
ok('flat: price rendered from the flat fields', /1[,.]?400/.test(f.bodyHtml));
// JPY tax-inclusive price (税込) — RUNBOOK-square-seller-connection-to-rsp-2026-08-27.md,
// 「稅的定案」: no per-site setting, the rule follows the merchant's currency. A JPY single price
// gets the formatted amount immediately followed by the small muted label, once, inside the SAME
// <p class="dc-pp-price"> the price itself renders in.
ok('flat: JPY price paragraph carries the tax-inclusive label, once',
	f.bodyHtml.includes('<p class="dc-pp-price" data-dc-price>¥1,400<small class="dc-tax-inclusive">税込</small></p>'),
	(f.bodyHtml.match(/<p class="dc-pp-price"[\s\S]*?<\/p>/) || [])[0]);
ok('flat: the one variant carries the variation_id for add-to-cart',
	f.bodyHtml.includes('HGMA66X7IHP4FMUBZLNOGA45'));
ok('flat: single synthesized variant → no selector', !f.bodyHtml.includes('<select data-dc-variant'));
ok('flat: JSON-LD offer priced in JPY as an integer',
	f.headMeta.includes('"price":"1400"') && f.headMeta.includes('"priceCurrency":"JPY"'));
ok('flat: JSON-LD says InStock (absent `available` must mean buyable)',
	f.headMeta.includes('schema.org/InStock') && !f.headMeta.includes('OutOfStock'));

// RICH — PR #107's own sample: title + variants[] + images[] alongside the flat
// fields it kept for back-compat. The flat fields are a FLOOR, so none of them
// may override or add to what the backend actually said.
const rspRich = {
	id: 'item_doodle_book_1', slug: 'doodle-book-1', title: 'Doodle Book #1',
	description: 'A hand-bound sketchbook, JPY priced.',
	variants: [
		{ id: 'HGMA66X7IHP4FMUBZLNOGA45', title: 'A5', price_minor: 1400, currency: 'JPY', display_price: '1400', available: true, image_url: 'https://x/a5.jpg', images: ['https://x/a5.jpg'] },
		{ id: 'VAR_DOODLE_A4', title: 'A4', price_minor: 1800, currency: 'JPY', display_price: '1800', available: true, image_url: 'https://x/a4.jpg', images: ['https://x/a4.jpg'] }
	],
	images: ['https://x/cover.jpg'],
	variation_id: 'HGMA66X7IHP4FMUBZLNOGA45', name: 'Doodle Book #1',
	price_minor: 1400, display_price: '1400', currency: 'JPY', image_url: 'https://x/cover.jpg'
};
const rr = renderProductPage(rspRich, { guildId: 'g1', shopPath: '/shop', siteName: 'northwind', labels: {}, locale: 'ja-JP' });
ok('rich: `title` wins over `name`', rr.title === 'Doodle Book #1 — northwind');
ok('rich: BOTH variants rendered — the flat fields added no third',
	(rr.bodyHtml.match(/<option /g) || []).length === 2, rr.bodyHtml.match(/<option /g) + '');
ok('rich: variant selector present', rr.bodyHtml.includes('<select data-dc-variant'));
ok('rich: gallery uses images[] (one image → no thumbnail strip)',
	rr.bodyHtml.includes('<img class="dc-pp-img" data-dc-main src="https://x/cover.jpg"')
	&& (rr.bodyHtml.match(/<button type="button" class="dc-pp-thumb/g) || []).length === 0);
ok('rich: both prices reach the JSON-LD offers',
	rr.headMeta.includes('"price":"1400"') && rr.headMeta.includes('"price":"1800"'));
ok('rich: per-variant image travels to the client script',
	rr.bodyHtml.includes('https://x/a4.jpg'));
ok('rich: JPY — first-variant price paragraph ALSO carries the tax-inclusive label',
	rr.bodyHtml.includes('<p class="dc-pp-price" data-dc-price>¥1,400<small class="dc-tax-inclusive">税込</small></p>'));

// display_price missing, price_minor present — one field's absence must not
// render an empty price span.
const minorOnly = renderProductPage({
	title: 'Minor only', images: ['https://x/m.jpg'],
	variants: [{ id: 'v1', title: 'One', price_minor: 4500, currency: 'USD' }]
}, { labels: {} });
ok('price_minor alone still renders a price', minorOnly.bodyHtml.includes('USD') && minorOnly.bodyHtml.includes('45.00'), minorOnly.bodyHtml.match(/dc-pp-price[^<]*<\/p>/) + '');
// Read on the button: the page's script carries the sold-out word as a label on every page.
ok('price_minor alone is still buyable', minorOnly.bodyHtml.includes('data-dc-add >Add to cart</button>') && !minorOnly.bodyHtml.includes('>Sold out<'));

// An EXPLICIT false is the backend meaning it — that one is honoured.
const soldOut = renderProductPage({
	title: 'Gone', images: [], variants: [{ id: 'v1', title: 'One', price_minor: 100, currency: 'USD', available: false }]
}, { labels: {} });
ok('explicit available:false → OutOfStock in JSON-LD', soldOut.headMeta.includes('OutOfStock'));

// ── dynamic-coral-css: the product-detail <style> follows the site's declared per-site mode,
// consumed here through `config.dynamicCoralCss` — legacy (absent) stays byte-identical to what
// `renderProductPage` always emitted; declared wraps the SAME text in `@layer reef.corals`. ──
{
	const legacyStyle = (r.bodyHtml.match(/<style>([\s\S]*?)<\/style>/) || [])[1];
	ok('legacy: product-page <style> exists', typeof legacyStyle === 'string' && legacyStyle.length > 0);
	ok('legacy: no dynamic-coral-css declaration → no @layer wrapper', !legacyStyle.includes('@layer'));

	const rLayered = renderProductPage(rich, { ...cfg, dynamicCoralCss: 'layered' });
	const layeredStyle = (rLayered.bodyHtml.match(/<style>([\s\S]*?)<\/style>/) || [])[1];
	ok('declared: product-page <style> is the SAME CSS text, wrapped in @layer reef.corals and nothing else',
		layeredStyle === `@layer reef.corals {\n${legacyStyle}\n}`);

	// Wrapping must not leak anywhere else in the rendered body — diff the two bodies with their
	// own <style> blocks blanked out first.
	const stripStyle = (html) => html.replace(/<style>[\s\S]*?<\/style>/, '<style/>');
	ok('declared vs legacy: nothing outside the <style> block differs',
		stripStyle(rLayered.bodyHtml) === stripStyle(r.bodyHtml));
}

// Declared language: the PDP sold-out label follows the page locale; an author label wins.
{
	const dead = { processor: 'stripe', id: 'p', slug: 's', title: 'T', images: [], variants: [] };
	const label = (locale, labels = {}) => renderProductPage(dead, { guildId: 'g1', shopPath: '/shop', labels, locale }).bodyHtml;
	ok('PDP sold-out: ja-JP localized', label('ja-JP').includes('>売り切れ</button>') && !label('ja-JP').includes('Sold out'));
	ok('PDP sold-out: zh-TW localized', label('zh-TW').includes('>已售完</button>'));
	ok('PDP sold-out: zh-CN localized', label('zh-CN').includes('>已售罄</button>'));
	ok('PDP sold-out: en default unchanged', label('en-US').includes('>Sold out</button>'));
	ok('PDP sold-out: author label wins over locale default', label('ja-JP', { soldOut: 'Gone' }).includes('>Gone</button>'));
}

// Sold out on the page as it is served: only an explicit `false`, per variation.
{
	const v = (id, minor, available) => ({ id, title: id, price_minor: minor, currency: 'USD', display_price: minor / 100, ...(available === undefined ? {} : { available }) });
	const page = (...variants) => renderProductPage({ title: 'T', slug: 't', images: ['https://x/t.png'], variants }, { guildId: 'g1', shopPath: '/shop', labels: {} }).bodyHtml;
	const add = (html) => html.match(/<button type="button" class="dc-pp-add" data-dc-add[^<]*<\/button>/)[0];
	const options = (html) => (html.match(/<option [^>]*>/g) || []).join();
	const price = (html) => html.match(/data-dc-price>([^<]*)</)[1];
	const one = page(v('a', 500, false));
	ok('PDP: one variation, available:false → disabled sold-out button', add(one) === '<button type="button" class="dc-pp-add" data-dc-add disabled>Sold out</button>', add(one));
	ok('PDP: sold out keeps title, picture and price', one.includes('>T</h1>') && one.includes('https://x/t.png') && price(one).includes('5.00'));
	ok('PDP: available:true and absent → the same live page', page(v('a', 500, true)) === page(v('a', 500)) && add(page(v('a', 500))).includes('data-dc-add >Add to cart<'));
	const mixed = page(v('a', 500, false), v('b', 700), v('c', 900, false));
	ok('PDP: the first AVAILABLE option is the selected one, the unavailable ones cannot be picked',
		options(mixed) === '<option value="a" disabled>,<option value="b" selected>,<option value="c" disabled>', options(mixed));
	ok('PDP: the price shown is the selected option\'s, and Add is live', price(mixed).includes('7.00') && add(mixed).includes('data-dc-add >Add to cart<'), price(mixed));
	const none = page(v('a', 500, false), v('b', 700, false));
	ok('PDP: every option out → sold out, first option shown',
		add(none).includes(' disabled>Sold out<') && options(none) === '<option value="a" selected disabled>,<option value="b" disabled>' && price(none).includes('5.00'), options(none));
}

// A FLAT item (no `variants`, its own `variation_id`) that carries `available` itself: the grid, the
// product page and the structured data give one answer.
{
	const flat = (extra) => ({ title: 'Flat', name: 'Flat', slug: 'flat', variation_id: 'F', price_minor: 500, display_price: 5, currency: 'USD', image_url: 'https://x/f.png', ...extra });
	const page = (item) => renderProductPage(item, { guildId: 'g1', shopPath: '/shop', labels: {} });
	const add = (html) => html.match(/<button type="button" class="dc-pp-add" data-dc-add[^<]*<\/button>/)[0];
	const grid = (item) => renderShopGrid([item], { cart: true, detailBase: '/shop', labels: {} }).gridHtml;
	const SOLD = '<button type="button" class="dc-square-shop-buy" disabled>Sold out</button>';
	const out = page(flat({ available: false }));
	ok('flat, available:false: the grid card is sold out', grid(flat({ available: false })).includes(SOLD));
	ok('flat, available:false: the product page has the disabled sold-out button', add(out.bodyHtml) === '<button type="button" class="dc-pp-add" data-dc-add disabled>Sold out</button>', add(out.bodyHtml));
	ok('flat, available:false: the page tells its script the variation is unavailable', out.bodyHtml.includes('&quot;id&quot;:&quot;F&quot;') && out.bodyHtml.includes('&quot;available&quot;:false'));
	ok('flat, available:false: structured data says OutOfStock', out.headMeta.includes('OutOfStock') && !out.headMeta.includes('InStock'), out.headMeta.match(/"availability":"[^"]*"/) + '');
	for (const [what, extra] of [['available:true', { available: true }], ['no available field', {}], ['available:null', { available: null }]]) {
		const live = page(flat(extra));
		ok(`flat, ${what}: buyable on the grid, on the page and in structured data`,
			!grid(flat(extra)).includes('Sold out') && add(live.bodyHtml).includes('data-dc-add >Add to cart<')
			&& live.headMeta.includes('InStock') && !live.headMeta.includes('OutOfStock'), add(live.bodyHtml));
	}
	ok('flat: available:true and no available field draw the same page', page(flat({ available: true })).bodyHtml === page(flat({})).bodyHtml);
}

// The picture the page opens on is the picture of the option it opens on.
{
	const v = (id, available, image_url) => ({ id, title: id, price_minor: 500, currency: 'USD', display_price: 5, available, ...(image_url ? { image_url } : {}) });
	const A = 'https://x/a.png', B = 'https://x/b.png', COVER = 'https://x/cover.png';
	const page = (images, ...variants) => renderProductPage({ title: 'T', slug: 't', images, variants }, { guildId: 'g1', shopPath: '/shop', labels: {} }).bodyHtml;
	const main = (html) => (html.match(/data-dc-main src="([^"]*)"/) || [])[1];
	const active = (html) => (html.match(/<button type="button" class="dc-pp-thumb is-active" data-dc-thumb data-src="([^"]*)"/g) || []).map((t) => t.match(/data-src="([^"]*)"/)[1]).join();
	const opened = (html) => html.match(/<option value="([^"]*)" selected/)[1];

	const second = page([A, B], v('a', false, A), v('b', true, B));
	ok('first option sold out: the page opens on the second option', opened(second) === 'b');
	ok('first option sold out: the main picture is the second option\'s own', main(second) === B, main(second));
	ok('first option sold out: the active thumbnail is that picture, and only that one', active(second) === B, active(second));
	const outside = page([COVER, A], v('a', false, A), v('b', true, B));
	ok('the opened option\'s picture is not in the gallery: it is still shown, and no thumbnail claims it', main(outside) === B && active(outside) === '', `${main(outside)} | ${active(outside)}`);
	const single = page([COVER], v('a', false, A), v('b', true, B));
	ok('one gallery picture, first option sold out: the opened option\'s picture is shown', main(single) === B, main(single));
	const none = page([A, B], v('a', false, A), v('b', true));
	ok('the opened option has no picture of its own: the gallery opens as it always did', main(none) === A && active(none) === A, `${main(none)} | ${active(none)}`);
	const empty = page([], v('a', false, A), v('b', true, B));
	ok('no gallery at all: still the empty frame', empty.includes('<div class="dc-pp-img dc-pp-img--empty"></div>') && main(empty) === undefined);
	// A page that opens on its FIRST option is not touched, whatever that option's own picture is.
	const first = page([COVER, A, B], v('a', true, A), v('b', true, B));
	ok('first option available: the gallery opens on its first picture, as before', opened(first) === 'a' && main(first) === COVER && active(first) === COVER, `${main(first)} | ${active(first)}`);
	const allOut = page([COVER, A, B], v('a', false, A), v('b', false, B));
	ok('every option sold out: the page opens on the first option and its gallery is as before', opened(allOut) === 'a' && main(allOut) === COVER && active(allOut) === COVER);
}

console.log(`\n=== ${pass}/${pass + fail} PASS ===`);
process.exit(fail ? 1 : 0);
