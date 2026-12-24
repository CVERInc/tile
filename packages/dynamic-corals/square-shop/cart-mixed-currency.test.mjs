// A basket whose lines are priced in more than one currency, against a DOM double.
//
// Amounts of different currencies are never added together, and a checkout the backend can only
// refuse is not offered. This drives the real renderCart and reads the nodes it built:
//   1. one subtotal per currency, in the panel (which is also what the header drawer shows) and in
//      the bottom bar, each in its own decimals;
//   2. the button is shut and one sentence says why, in every language the widget speaks, until the
//      shopper has taken one currency out;
//   3. a line whose currency or price the catalog did not send is never given an invented one;
//   4. a product card says what the line says, in cart mode, in instant mode and drawn by the edge;
//   5. all of it holds for a card that is sold out, and a sold-out card stays one in any currency.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderProductPage, renderShopGrid } from './product-page-core.js';

const here = dirname(fileURLToPath(import.meta.url));
const SOURCE = readFileSync(join(here, 'square-shop.js'), 'utf8').replace(/\nexport \{[\s\S]*?\n\};?\s*$/, '\n');

const GUILD = 'g_mixed';
const CART_KEY = `dc-square-shop-cart:${GUILD}`;
const P = 'dc-square-shop';
const EN = 'Your cart has items in different currencies. Please check them out separately.';
const item = (variation_id, display_price, currency, extra = {}) => ({ variation_id, name: `Item ${variation_id}`, display_price, currency, variants: [], ...extra });
const YEN = item('YEN', 1500, 'JPY');
const USD = item('USD', 10, 'USD');

function makeEl(tag) {
	const el = {
		tagName: String(tag).toUpperCase(), children: [], className: '', textContent: '', hidden: false, disabled: false, parentElement: null, isConnected: true,
		_attrs: Object.create(null), _listeners: Object.create(null), _html: '', _qs: new Map(), style: { setProperty() {} },
		appendChild(c) { c.parentElement = el; el.children.push(c); return c; },
		append(...cs) { for (const c of cs) el.appendChild(c); },
		remove() { const p = el.parentElement; if (p) p.children = p.children.filter((c) => c !== el); },
		setAttribute(k, v) { el._attrs[k] = String(v); },
		getAttribute(k) { return k in el._attrs ? el._attrs[k] : null; },
		removeAttribute(k) { delete el._attrs[k]; },
		addEventListener(type, fn) { (el._listeners[type] = el._listeners[type] || []).push(fn); },
		// innerHTML is not parsed: a card's body and the panel's message node are looked up as below.
		querySelector(sel) {
			const cls = String(sel).replace(/^\./, '');
			const found = el.children.find((c) => String(c.className).split(/\s+/).includes(cls));
			if (found || !/-body$/.test(sel)) return found || null;
			const body = makeEl('div'); body.className = cls; return el.appendChild(body);
		},
		querySelectorAll() { return []; }
	};
	el.classList = {
		add(c) { if (!el.classList.contains(c)) el.className = `${el.className} ${c}`.trim(); },
		remove(c) { el.className = String(el.className).split(/\s+/).filter((x) => x !== c).join(' '); },
		contains(c) { return String(el.className).split(/\s+/).includes(c); }
	};
	Object.defineProperty(el, 'firstChild', { get() { return el.children[0] || null; } });
	Object.defineProperty(el, 'innerHTML', { get() { return el._html; }, set(v) { el._html = String(v); el.children = []; } });
	return el;
}
const walk = (el, out = []) => { out.push(el); for (const c of el.children) walk(c, out); return out; };
const byClass = (root, cls) => walk(root).filter((e) => String(e.className).split(/\s+/).includes(cls));
// Intl puts a no-break space between a currency code and its amount.
const plain = (s) => String(s).replace(/\u00a0/g, ' ');

// A card's price as a shopper reads it: the amount, then the tax word when there is one.
const priceIn = (html) => plain(html).match(/-price">(.*?)<\/p>/)[1].replace(/<small[^>]*>/, ' ').replace('</small>', '');

// What a card offers, read from its markup: the words on its one control, and whether it is shut.
const controlIn = (html) => {
	const m = html.match(/-buy"( disabled)?>([^<]*)</);
	return m ? m[2] + (m[1] || '') : 'none';
};

// The edge's grid: each card's price, and its cards as itemsFromSsr reads them.
function edgeGrid(items) {
	const { gridHtml } = renderShopGrid(items, { cart: true, detailBase: '/shop', labels: {} });
	const unescape = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
	const cards = gridHtml.split(/(?=<(?:a|div) class="dc-square-shop-card)/).slice(1);
	const name = (html) => html.match(/-name">([^<]*)</)[1];
	return {
		price: (wanted) => priceIn(cards.find((html) => name(html) === wanted)),
		control: (wanted) => controlIn(cards.find((html) => name(html) === wanted)),
		html: gridHtml,
		grid: { querySelectorAll: () => cards.map((html) => {
			const el = makeEl('div');
			for (const [, k, v] of html.slice(0, html.indexOf('>')).matchAll(/ (data-[a-z-]+)="([^"]*)"/g)) el.setAttribute(k, unescape(v));
			const label = makeEl('p'); label.className = `${P}-name`; label.textContent = name(html); el.appendChild(label);
			return el;
		}) }
	};
}

// One card's price, or its control, on every surface that draws one.
function cardOn(items, name, what) {
	const read = (shop) => (what === 'price' ? shop.cardPrice(name) : shop.cardControl(name));
	const t = loadShop(items, []);
	const out = { cart: read(t) };
	for (const renderer of ['instant', 'browse']) { t.redraw(renderer); out[renderer] = read(t); }
	const edge = edgeGrid(items);
	out.edge = edge[what](name);
	out.hydrated = read(loadShop(t.api.itemsFromSsr(edge.grid), [], { prepared: true }));
	return out;
}
const cardPrices = (items, name) => cardOn(items, name, 'price');
const cardControls = (items, name) => cardOn(items, name, 'control');
const everywhere = (price) => ({ cart: price, instant: price, browse: price, edge: price, hydrated: price });

function loadShop(items, stored, { cart = 'bottom', locale = 'en-US', prepared = false, answer = async () => ({ ok: false, status: 400, json: async () => ({}) }) } = {}) {
	const store = new Map([[CART_KEY, JSON.stringify(stored)]]);
	const requests = [];
	const body = makeEl('body');
	const document = { createElement: makeEl, querySelector: () => null, querySelectorAll: () => [], head: makeEl('head'), body, addEventListener() {}, readyState: 'complete' };
	const window = {
		localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); } },
		location: { href: 'https://shop.example/shop', origin: 'https://shop.example', pathname: '/shop' },
		dispatchEvent() { return true; }, addEventListener() {}, removeEventListener() {}
	};
	const fetch = async (url, init) => { requests.push({ url, body: init && init.body ? JSON.parse(init.body) : null }); return answer(url, init); };
	const api = new Function('document', 'window', 'crypto', 'fetch', 'CustomEvent',
		SOURCE + '\nreturn { renderCart, renderInstant, renderBrowseOnly, readLabels, withVariantSummary, itemsFromSsr };'
	)(document, window, globalThis.crypto, fetch, globalThis.CustomEvent);
	const root = makeEl('div');
	root.setAttribute('data-cart', cart);
	root.setAttribute('data-locale', locale);
	body.appendChild(root);
	api.renderCart(root, prepared ? items : items.map(api.withVariantSummary), 'https://api.test', GUILD, api.readLabels(root), false, '/shop', new Map());
	const texts = (cls) => byClass(body, cls).map((n) => plain(n.textContent));
	const checkout = () => byClass(body, `${P}-checkout`)[0];
	const cardNode = (name) => byClass(body, `${P}-card`).find((c) => c.innerHTML.includes(`>${name}<`));
	const cardHtml = (name) => plain(cardNode(name).innerHTML);
	// The button the script appended, if any; otherwise the control in the card's own markup.
	const cardControl = (name) => {
		const added = walk(cardNode(name)).find((e) => e.tagName === 'BUTTON');
		return added ? added.textContent + (added.disabled ? ' disabled' : '') : controlIn(cardHtml(name));
	};
	const line = (name) => byClass(body, `${P}-line`).find((l) => byClass(l, `${P}-line-name`)[0].textContent === name);
	return {
		api, store, requests, checkout,
		totals: () => texts(`${P}-cart-total`),
		taxLabels: () => texts(`${P}-cart-subtotal`),
		bar: () => texts(`${P}-bottom-total`)[0],
		notices: () => texts(`${P}-cart-limit`),
		noticeNodes: () => byClass(body, `${P}-cart-limit`),
		linePrice: (name) => plain(byClass(line(name), `${P}-line-price`)[0].innerHTML),
		cardHtml,
		cardPrice: (name) => priceIn(cardHtml(name)),
		cardControl,
		// A second shop on the same page; answers its notice.
		mountAnother: () => {
			const next = body.appendChild(makeEl('div'));
			api.renderCart(next, items.map(api.withVariantSummary), 'https://api.test', GUILD, api.readLabels(root), false, '/shop', new Map());
			return byClass(next, `${P}-cart-limit`)[0];
		},
		// The same mount drawn by one of the two renderers that keep no basket.
		redraw: (renderer) => {
			const prepared = items.map(api.withVariantSummary);
			if (renderer === 'instant') api.renderInstant(root, prepared, 'https://api.test', GUILD, api.readLabels(root), '/shop', new Map());
			else api.renderBrowseOnly(root, prepared, api.readLabels(root), '/shop');
			return byClass(body, `${P}-card`).length;
		},
		remove: (name) => { for (const fn of byClass(line(name), `${P}-rm`)[0]._listeners.click) fn(); },
		press: async () => { for (const fn of checkout()._listeners.click) await fn(); await new Promise((r) => setTimeout(r, 0)); },
		posts: () => requests.filter((r) => r.body)
	};
}

test('yen and dollars are never added: one subtotal per currency, in the panel and in the bar', () => {
	// The rows are what every earlier version of the widget stored: ids and quantities, no currency.
	const t = loadShop([YEN, USD], [['YEN', 2], ['USD', 3]]);
	assert.deepEqual(t.totals(), ['JPY 3,000', 'USD 30.00']);
	assert.equal(t.bar(), 'JPY 3,000 + USD 30.00');
	assert.deepEqual(t.taxLabels(), ['Total (incl. tax)'], 'the tax statement belongs to the yen subtotal alone');
});

test('the panel the header drawer takes shows the same subtotals', () => {
	assert.deepEqual(loadShop([YEN, USD], [['USD', 1], ['YEN', 1]], { cart: 'header' }).totals(), ['USD 10.00', 'JPY 1,500']);
});

test('a currency code is one currency however it is written; three decimals and large amounts hold', () => {
	const items = [USD, item('LOW', 0.1, 'usd'), item('KWD', 0.1, 'KWD'), item('KW2', 1.005, 'KWD'), item('BIG', 99999999, 'JPY')];
	const t = loadShop(items, [['USD', 1], ['LOW', 3], ['KWD', 3], ['KW2', 1], ['BIG', 99]]);
	assert.deepEqual(t.totals(), ['USD 10.30', 'KWD 1.305', 'JPY 9,899,999,901']);
});

test('a mixed basket is not sent: the button is shut, one sentence says why, and removing one kind opens it', async () => {
	const t = loadShop([YEN, USD], [['YEN', 1], ['USD', 1]]);
	assert.equal(t.checkout().disabled, true);
	assert.deepEqual(t.notices(), [EN]);
	t.remove('Item USD');
	assert.equal(t.checkout().disabled, false);
	assert.deepEqual(t.notices(), []);
	assert.deepEqual(t.totals(), ['JPY 1,500']);
	await t.press();
	assert.deepEqual(t.posts().map((r) => r.body.items), [[{ variation_id: 'YEN', quantity: 1 }]]);
});

test('the sentence is said in every language the widget speaks, and a site can replace it', () => {
	const said = (locale) => loadShop([YEN, USD], [['YEN', 1], ['USD', 1]], { locale }).notices();
	assert.deepEqual(said('zh-TW'), ['購物車裡有不同幣別的商品，請分開結帳。']);
	assert.deepEqual(said('zh-CN'), ['购物车里有不同币种的商品，请分开结算。']);
	assert.deepEqual(said('ja-JP'), ['カートに異なる通貨の商品が入っています。通貨ごとに分けてご購入ください。']);
	assert.deepEqual(said('ko-KR'), ['장바구니에 통화가 다른 상품이 있습니다. 통화별로 나누어 결제해 주세요.']);
	const { api } = loadShop([YEN], []);
	const el = makeEl('div');
	el.setAttribute('data-mixed-currency-message', 'Own words.');
	assert.equal(api.readLabels(el).cartMixedCurrencies, 'Own words.');
});

test('a basket that becomes mixed after it was drawn is not sent either', async () => {
	// Checkout answers "price changed"; the catalog read that follows prices the other line in dollars.
	const other = item('YE2', 700, 'JPY');
	const t = loadShop([YEN, other], [['YEN', 1], ['YE2', 1]], {
		answer: async (url) => (/catalog/.test(url)
			? { ok: true, status: 200, json: async () => ({ connected: true, items: [YEN, { ...other, display_price: 7, currency: 'USD' }] }) }
			: { ok: false, status: 409, json: async () => ({ reason: 'price_changed', items: [{ variation_id: 'YEN', price_minor: 1600, currency: 'JPY' }] }) })
	});
	await t.press();
	assert.equal(t.posts().length, 1);
	await t.press();
	assert.equal(t.posts().length, 1, 'nothing more was sent');
	assert.deepEqual(t.notices(), [EN]);
});

test('a line with no currency takes the only currency the shop sells in', async () => {
	const t = loadShop([YEN, item('BARE', 500, undefined)], [['YEN', 1], ['BARE', 2]], {
		answer: async (url) => (/catalog/.test(url)
			? { ok: false, status: 500, json: async () => ({}) }
			: { ok: false, status: 409, json: async () => ({ reason: 'price_changed', items: [{ variation_id: 'BARE', price_minor: 600 }] }) })
	});
	assert.match(t.linePrice('Item BARE'), /^JPY 1,000</);
	assert.match(t.cardHtml('Item BARE'), /JPY 500</);
	assert.deepEqual(t.totals(), ['JPY 2,500']);
	assert.equal(t.checkout().disabled, false);
	await t.press();
	assert.deepEqual(t.totals(), ['JPY 2,700'], 'a changed price without a currency is read in that currency too');
});

test('a line with no currency in a shop that sells in several has no amount, and no total is claimed', () => {
	const t = loadShop([YEN, USD, item('BARE', 500, '')], [['YEN', 1], ['BARE', 1]]);
	assert.equal(t.linePrice('Item BARE'), '');
	assert.deepEqual(t.totals(), []);
	assert.equal(t.bar(), '');
	assert.equal(t.checkout().disabled, false, 'its currency is not known to differ');
});

test('a card the edge drew without a currency is read back without one', () => {
	const { api } = loadShop([YEN], []);
	const card = makeEl('div');
	card.setAttribute('data-variation-id', 'BARE');
	card.setAttribute('data-price', '500');
	assert.equal(api.itemsFromSsr({ querySelectorAll: () => [card] })[0].currency, '');
});

test('a price that did not load is not zero: no amount, no tax word, no total', () => {
	for (const missing of [null, undefined, '', 'n/a']) {
		const t = loadShop([YEN, item('NONE', missing, 'JPY')], [['YEN', 1], ['NONE', 2]]);
		assert.equal(t.linePrice('Item NONE'), '', String(missing));
		assert.deepEqual([t.totals(), t.taxLabels(), t.bar()], [[], [], ''], String(missing));
	}
	assert.deepEqual(loadShop([item('FREE', 0, 'JPY')], [['FREE', 1]]).totals(), ['JPY 0'], 'a price of zero is a price');
});

test('an option with no price does not borrow the product\'s price in another currency', () => {
	const poster = item('A', 1500, 'JPY', { variants: [{ id: 'A', title: 'A', display_price: 1500, currency: 'JPY' }, { id: 'B', title: 'B', currency: 'USD' }, { id: 'C', title: 'C', currency: 'jpy' }] });
	const t = loadShop([poster], [['B', 1], ['C', 1]]);
	assert.equal(t.linePrice('Item A — B'), '');
	assert.match(t.linePrice('Item A — C'), /^JPY 1,500</);
});

test('a changed price whose currency nobody named is not called dollars', async () => {
	const t = loadShop([YEN, USD, item('BARE', 500, '')], [['BARE', 1]], {
		answer: async (url) => (/catalog/.test(url)
			? { ok: false, status: 500, json: async () => ({}) }
			: { ok: false, status: 409, json: async () => ({ reason: 'price_changed', items: [{ variation_id: 'BARE', price_minor: 600 }] }) })
	});
	await t.press();
	assert.equal(t.linePrice('Item BARE'), '');
	assert.deepEqual(t.totals(), []);
});

const options = (...list) => list.map((v, i) => ({ id: `O${i}`, title: `O${i}`, ...v }));

test('a card with no currency takes the only one the shop names, and no amount when it names several', () => {
	const bare = item('BARE', 1500, undefined, { slug: 'bare' });
	assert.deepEqual(cardPrices([YEN, bare], 'Item BARE'), everywhere('JPY 1,500 incl. tax'));
	assert.deepEqual(cardPrices([YEN, USD, bare], 'Item BARE'), everywhere(''));
	assert.deepEqual(cardPrices([YEN, USD, bare], 'Item USD'), everywhere('USD 10.00'), 'the other cards keep theirs');
	const range = item('BARE', 1500, undefined, { slug: 'bare', variants: options({ display_price: 1500 }, { display_price: 2000 }) });
	assert.deepEqual(cardPrices([YEN, range], 'Item BARE'), everywhere('JPY 1,500~JPY 2,000 incl. tax'));
	assert.deepEqual(cardPrices([YEN, USD, range], 'Item BARE'), everywhere(''));
});

test('the options of a product name a currency too', () => {
	const own = item('OWN', 7, undefined, { slug: 'own', variants: [{ id: 'OWN', display_price: 7, currency: 'USD' }] });
	assert.deepEqual(cardPrices([YEN, own], 'Item OWN'), everywhere('USD 7.00'));
	assert.deepEqual(cardPrices([YEN, own, item('BARE', 5, undefined)], 'Item BARE'), everywhere(''));
});

test('a shop that names no currency at all sells as it did', async () => {
	const items = [item('A', 5, undefined), item('B', 6, '')];
	assert.deepEqual(cardPrices(items, 'Item A'), everywhere('USD 5.00'));
	assert.deepEqual(cardPrices(items, 'Item B'), everywhere('USD 6.00'));
	assert.doesNotMatch(edgeGrid(items).html, /data-currency/);
	// A changed price that names the currency names it for the whole shop, even when the read after it
	// fails; an option's too, whose line is not the product's own record.
	const poster = item('O0', 5, undefined, { variants: options({ display_price: 5 }, { display_price: 5 }) });
	for (const [first, vid] of [[items[0], 'A'], [poster, 'O1']]) {
		const t = loadShop([first, items[1]], [[vid, 1], ['B', 1]], {
			answer: async (url) => (/catalog/.test(url)
				? { ok: false, status: 500, json: async () => ({}) }
				: { ok: false, status: 409, json: async () => ({ reason: 'price_changed', items: [{ variation_id: vid, price_minor: 700, currency: 'JPY' }] }) })
		});
		assert.deepEqual(t.totals(), ['USD 11.00']);
		await t.press();
		assert.deepEqual(t.totals(), ['JPY 706'], vid);
		assert.equal(t.checkout().disabled, false);
	}
});

test('an option without a price is not free: it is left out of the range, and zero stays zero', () => {
	const poster = (...list) => item('P', null, 'USD', { slug: 'p', variants: options(...list) });
	for (const missing of [{ display_price: '' }, { price_minor: '' }, { display_price: null }]) {
		assert.deepEqual(cardPrices([poster(missing, { display_price: 5 })], 'Item P'), everywhere('USD 5.00'), JSON.stringify(missing));
		assert.deepEqual(cardPrices([poster(missing, missing)], 'Item P'), everywhere(''), JSON.stringify(missing));
	}
	assert.deepEqual(cardPrices([poster({ display_price: '', price_minor: 300 }, { display_price: 5 })], 'Item P'), everywhere('USD 3.00~USD 5.00'));
	assert.deepEqual(cardPrices([poster({ display_price: 0 }, { display_price: 5 })], 'Item P'), everywhere('USD 0.00~USD 5.00'));
	const t = loadShop([poster({ display_price: '' }, { display_price: 5 })], [['O0', 1]]);
	assert.equal(t.linePrice('Item P — O0'), '');
	assert.deepEqual(t.totals(), []);
});

test('a product without a price has no amount and no tax word on its card', () => {
	for (const missing of ['', null]) assert.deepEqual(cardPrices([item('NONE', missing, 'JPY')], 'Item NONE'), everywhere(''), String(missing));
	assert.deepEqual(cardPrices([item('FREE', 0, 'JPY')], 'Item FREE'), everywhere('JPY 0 incl. tax'));
	const page = (display_price) => priceIn(renderProductPage({ title: 'T', variants: [{ id: 'A', display_price, currency: 'JPY' }] }, {}).bodyHtml.replace(' data-dc-price', ''));
	assert.equal(page(''), '');
	assert.equal(page(0), 'JPY 0 incl. tax');
	assert.match(renderProductPage({ title: 'T', variants: [{ id: 'A', display_price: '', currency: 'JPY' }] }, {}).bodyHtml, /&quot;price_minor&quot;:null/);
});

test('options priced in minor units are read in the currency the product takes from the shop', async () => {
	const bare = { variation_id: 'O0', name: 'Item BARE', slug: 'bare', variants: options({ price_minor: 2200 }, { price_minor: 3300 }) };
	const price = 'JPY 2,200~JPY 3,300 incl. tax';
	assert.deepEqual(cardPrices([YEN, bare], 'Item BARE'), everywhere(price));
	const t = loadShop([YEN, bare], [['O0', 1], ['YEN', 1]], {
		answer: async (url) => (/catalog/.test(url)
			? { ok: true, status: 200, json: async () => ({ connected: true, items: [YEN, bare] }) }
			: { ok: false, status: 409, json: async () => ({ reason: 'price_changed', items: [{ variation_id: 'YEN', price_minor: 1500, currency: 'JPY' }] }) })
	});
	assert.match(t.linePrice('Item BARE — O0'), /^JPY 2,200</);
	assert.deepEqual(t.totals(), ['JPY 3,700']);
	await t.press();
	assert.equal(t.cardPrice('Item BARE'), price, 'and after the catalog is read again');
	assert.deepEqual(t.totals(), ['JPY 3,700']);
});

test('a line without a price still makes the basket mixed', () => {
	const t = loadShop([YEN, item('NONE', null, 'USD')], [['YEN', 1], ['NONE', 1]]);
	assert.equal(t.checkout().disabled, true);
	assert.deepEqual(t.notices(), [EN]);
	assert.deepEqual(t.totals(), []);
});

test('the notice is announced, and describes the button for as long as the button is off', () => {
	const t = loadShop([YEN, USD], [['YEN', 1], ['USD', 1]]);
	const [notice] = t.noticeNodes();
	assert.equal(notice.getAttribute('role'), 'alert');
	assert.ok(notice.getAttribute('id'));
	const second = t.mountAnother();
	assert.notEqual(second.getAttribute('id'), notice.getAttribute('id'), 'two shops on one page');
	assert.equal(t.checkout().getAttribute('aria-describedby'), notice.getAttribute('id'));
	t.remove('Item USD');
	assert.equal(t.checkout().disabled, false);
	assert.equal(t.checkout().getAttribute('aria-describedby'), null);
});

// ── sold out, in a shop that sells in two currencies ──
const GONE = { available: false };
const OUT = everywhere('Sold out disabled');

test('a sold-out card is sold out in any currency, and keeps its price in its own', () => {
	const flat = item('GONE', 10, 'USD', { slug: 'gone', ...GONE });
	// Its currency is named by its one option only.
	const single = item('GONE', 10, undefined, { slug: 'gone', variants: [{ id: 'GONE', display_price: 10, currency: 'USD', ...GONE }] });
	for (const gone of [flat, single]) {
		assert.deepEqual(cardPrices([YEN, gone], 'Item GONE'), everywhere('USD 10.00'));
		assert.deepEqual(cardControls([YEN, gone], 'Item GONE'), OUT);
		// It still names a currency of the shop, so a card that names none is not given the other one.
		assert.deepEqual(cardPrices([YEN, gone, item('BARE', 5, undefined)], 'Item BARE'), everywhere(''));
	}
	const range = item('O0', 10, 'USD', { slug: 'r', variants: options({ display_price: 10, ...GONE }, { display_price: 12, ...GONE }) });
	assert.deepEqual(cardPrices([YEN, range], 'Item O0'), everywhere('USD 10.00~USD 12.00'));
	assert.deepEqual(cardControls([YEN, range], 'Item O0'), OUT);
});

test('a sold-out card with no currency follows the shop, and stays sold out when that is unknown', () => {
	const flat = item('GONE', 1500, undefined, GONE);
	const range = item('GONE', null, undefined, { slug: 'gone', variants: options({ price_minor: 1500, ...GONE }, { price_minor: 2000, ...GONE }) });
	for (const [gone, price] of [[flat, 'JPY 1,500 incl. tax'], [range, 'JPY 1,500~JPY 2,000 incl. tax']]) {
		assert.deepEqual(cardPrices([YEN, gone], 'Item GONE'), everywhere(price));
		assert.deepEqual(cardPrices([YEN, USD, gone], 'Item GONE'), everywhere(''));
		for (const shop of [[YEN, gone], [YEN, USD, gone]]) assert.deepEqual(cardControls(shop, 'Item GONE'), OUT);
	}
});

test('a product whose default option is sold out keeps its price range and leads to the options', () => {
	const poster = item('O0', 1500, undefined, { slug: 'p', variants: options({ display_price: 1500, ...GONE }, { display_price: 2000 }) });
	assert.deepEqual(cardPrices([YEN, poster], 'Item O0'), everywhere('JPY 1,500~JPY 2,000 incl. tax'));
	assert.deepEqual(cardControls([YEN, poster], 'Item O0'), everywhere('Choose options'));
	assert.deepEqual(cardPrices([YEN, USD, poster], 'Item O0'), everywhere(''));
	// Without a product link the served card offers the default option alone, so there it is sold out.
	const unlinked = { ...poster, slug: '' };
	assert.deepEqual(cardPrices([YEN, unlinked], 'Item O0'), everywhere('JPY 1,500 incl. tax'));
	assert.deepEqual(cardControls([YEN, unlinked], 'Item O0'), { cart: 'none', instant: 'none', browse: 'none', edge: 'Sold out disabled', hydrated: 'Sold out disabled' });
});

test('a sold-out line in a second currency still shuts the checkout, until it is taken out', async () => {
	const t = loadShop([YEN, { ...USD, ...GONE }], [['YEN', 1], ['USD', 1]]);
	assert.deepEqual(t.totals(), ['JPY 1,500', 'USD 10.00']);
	assert.equal(t.checkout().disabled, true);
	assert.deepEqual(t.notices(), [EN]);
	t.remove('Item USD');
	assert.equal(t.checkout().disabled, false);
	await t.press();
	assert.deepEqual(t.posts().map((r) => r.body.items), [[{ variation_id: 'YEN', quantity: 1 }]]);
});

test('an item the re-read catalog marks sold out, without a currency, is sold out and priced in that of the shop', async () => {
	const bare = item('BARE', 500, undefined);
	const t = loadShop([YEN, bare], [['YEN', 1]], {
		answer: async (url) => (/catalog/.test(url)
			? { ok: true, status: 200, json: async () => ({ connected: true, items: [YEN, { ...bare, ...GONE }] }) }
			: { ok: false, status: 409, json: async () => ({ reason: 'price_changed', items: [{ variation_id: 'YEN', price_minor: 1500, currency: 'JPY' }] }) })
	});
	assert.equal(t.cardControl('Item BARE'), 'Add to cart');
	await t.press();
	assert.equal(t.cardControl('Item BARE'), 'Sold out disabled');
	assert.equal(t.cardPrice('Item BARE'), 'JPY 500 incl. tax');
});
