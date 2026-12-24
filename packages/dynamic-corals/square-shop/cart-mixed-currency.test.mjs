// A basket whose lines are priced in more than one currency, against a DOM double.
//
// Amounts of different currencies are never added together, and a checkout the backend can only
// refuse is not offered. This drives the real renderCart and reads the nodes it built:
//   1. one subtotal per currency, in the panel (which is also what the header drawer shows) and in
//      the bottom bar, each in its own decimals;
//   2. the button is shut and one sentence says why, in every language the widget speaks, until the
//      shopper has taken one currency out;
//   3. a line whose currency or price the catalog did not send is never given an invented one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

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

function loadShop(items, stored, { cart = 'bottom', locale = 'en-US', answer = async () => ({ ok: false, status: 400, json: async () => ({}) }) } = {}) {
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
		SOURCE + '\nreturn { renderCart, readLabels, withVariantSummary, itemsFromSsr };'
	)(document, window, globalThis.crypto, fetch, globalThis.CustomEvent);
	const root = makeEl('div');
	root.setAttribute('data-cart', cart);
	root.setAttribute('data-locale', locale);
	body.appendChild(root);
	api.renderCart(root, items.map(api.withVariantSummary), 'https://api.test', GUILD, api.readLabels(root), false, '/shop', new Map());
	const texts = (cls) => byClass(body, cls).map((n) => plain(n.textContent));
	const checkout = () => byClass(body, `${P}-checkout`)[0];
	const line = (name) => byClass(body, `${P}-line`).find((l) => byClass(l, `${P}-line-name`)[0].textContent === name);
	return {
		api, store, requests, checkout,
		totals: () => texts(`${P}-cart-total`),
		taxLabels: () => texts(`${P}-cart-subtotal`),
		bar: () => texts(`${P}-bottom-total`)[0],
		notices: () => texts(`${P}-cart-limit`),
		linePrice: (name) => plain(byClass(line(name), `${P}-line-price`)[0].innerHTML),
		cardHtml: (name) => plain(byClass(body, `${P}-card`).find((c) => c.innerHTML.includes(`>${name}<`)).innerHTML),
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
