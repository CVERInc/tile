// The item names inside the sold-out and price-changed notices, separated the way the shop's
// language separates them.
//
// Driven through the real cart: renderCart draws the panel from a stored basket, the Checkout button
// is pressed, the cart request is answered 409 with the lines in question, and what is asserted is
// the whole sentence the panel's notice then holds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const SOURCE = readFileSync(join(here, 'square-shop.js'), 'utf8').replace(/\nexport \{[\s\S]*?\n\};?\s*$/, '\n');

const GUILD = 'g_list';
const CART_KEY = `dc-square-shop-cart:${GUILD}`;
const NAMES = ['Linen Tote', 'Cedar Soap', 'Field Notebook'];
const CATALOG = NAMES.map((name, i) => ({ variation_id: `V${i + 1}`, name, display_price: 10 + i, currency: 'USD', variants: [], image_url: '' }));

function makeEl(tag) {
	const el = {
		tagName: String(tag).toUpperCase(), children: [], className: '', textContent: '', hidden: false,
		disabled: false, type: '', href: '', src: '', alt: '', isConnected: true, parentElement: null,
		_attrs: Object.create(null), _listeners: Object.create(null), _html: '', _qs: new Map(),
		appendChild(c) { c.parentElement = el; el.children.push(c); return c; },
		append(...cs) { for (const c of cs) el.appendChild(c); },
		remove() { const p = el.parentElement; if (p) p.children = p.children.filter((c) => c !== el); el.parentElement = null; },
		setAttribute(k, v) { el._attrs[k] = String(v); },
		getAttribute(k) { return k in el._attrs ? el._attrs[k] : null; },
		removeAttribute(k) { delete el._attrs[k]; },
		addEventListener(type, fn) { (el._listeners[type] = el._listeners[type] || []).push(fn); },
		// innerHTML is not parsed here, so a node the coral looks up by class is made on demand.
		querySelector(sel) {
			if (!el._qs.has(sel)) { const child = makeEl('div'); child.className = String(sel).replace(/^\./, ''); el.appendChild(child); el._qs.set(sel, child); }
			return el._qs.get(sel);
		},
		querySelectorAll() { return []; },
		focus() {}, scrollIntoView() {}
	};
	el.style = { setProperty() {} };
	el.classList = {
		add(c) { const s = String(el.className).split(/\s+/).filter(Boolean); if (s.indexOf(c) < 0) s.push(c); el.className = s.join(' '); },
		remove(c) { el.className = String(el.className).split(/\s+/).filter((x) => x && x !== c).join(' '); },
		contains(c) { return String(el.className).split(/\s+/).indexOf(c) >= 0; }
	};
	Object.defineProperty(el, 'firstChild', { get() { return el.children[0] || null; } });
	Object.defineProperty(el, 'innerHTML', { get() { return el._html; }, set(v) { el._html = String(v); el.children = []; el._qs = new Map(); } });
	return el;
}

const walk = (el, out = []) => { out.push(el); for (const c of el.children) walk(c, out); return out; };
const byClass = (root, cls) => walk(root).filter((e) => String(e.className).split(/\s+/).includes(cls));

// Put the first `count` products in the basket, press Checkout, have the shop refuse all of them
// for `reason`, and return the notice the buyer reads.
// `repriced` ({ currency, minor, root: [] }) answers the refusal with that price and refuses the catalog
// refresh, so the cart line keeps the price the refusal carried; the mounted root is pushed to `root`.
async function noticeFor(locale, reason, count, attrs = {}, repriced = null) {
	const refused = CATALOG.slice(0, count);
	const store = new Map([[CART_KEY, JSON.stringify(refused.map((it) => [it.variation_id, 1]))]]);
	const localStorage = {
		getItem: (k) => (store.has(k) ? store.get(k) : null),
		setItem: (k, v) => { store.set(k, String(v)); },
		removeItem: (k) => { store.delete(k); }
	};
	const body = makeEl('body');
	const document = {
		createElement: makeEl, querySelector: () => null, querySelectorAll: () => [],
		head: makeEl('head'), body, addEventListener() {}, readyState: 'complete'
	};
	const window = {
		localStorage,
		location: { href: 'https://shop.example/shop', origin: 'https://shop.example', pathname: '/shop' },
		dispatchEvent() { return true; }, addEventListener() {}, removeEventListener() {},
		matchMedia: () => ({ matches: false, addEventListener() {} })
	};
	const posts = [];
	const fetchImpl = async (url, init) => {
		if (!init || init.method !== 'POST') {
			if (repriced) throw new Error('catalog refresh refused');
			return { ok: true, status: 200, json: async () => ({ items: CATALOG }) };
		}
		posts.push(url);
		return {
			ok: false, status: 409,
			json: async () => ({ ok: false, reason, items: refused.map((it) => ({ variation_id: it.variation_id, reason, price_minor: repriced ? repriced.minor : 2500, currency: repriced ? repriced.currency : 'USD' })) })
		};
	};
	const api = new Function('document', 'window', 'crypto', 'fetch', 'CustomEvent',
		SOURCE + '\nreturn { renderCart, readLabels, withVariantSummary };'
	)(document, window, globalThis.crypto, fetchImpl, globalThis.CustomEvent);

	const root = makeEl('div');
	root.setAttribute('data-dynamic-coral', 'square-shop');
	root.setAttribute('data-cart', '1');
	root.setAttribute('data-locale', locale);
	for (const [k, v] of Object.entries(attrs)) root.setAttribute(k, v);
	body.appendChild(root);
	if (repriced) repriced.root.push(root);
	api.renderCart(root, CATALOG.map(api.withVariantSummary), 'https://api.test', GUILD, api.readLabels(root), false, '/shop', new Map());

	const checkout = byClass(root, 'dc-square-shop-checkout')[0];
	await Promise.all(checkout._listeners.click.map((fn) => fn()));
	for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));

	assert.equal(posts.length, 1, 'the cart checkout was sent once');
	const notices = byClass(root, 'dc-square-shop-msg');
	assert.equal(notices.length, 1, 'one notice on the panel');
	return notices[0].textContent;
}

const EXPECTED = {
	'en-US': {
		sold_out: ['Remove the sold-out item(s): Linen Tote, Cedar Soap.', 'Remove the sold-out item(s): Linen Tote, Cedar Soap, Field Notebook.'],
		price_changed: ['The price changed for Linen Tote, Cedar Soap; review the new price and confirm checkout.', 'The price changed for Linen Tote, Cedar Soap, Field Notebook; review the new price and confirm checkout.']
	},
	'ja-JP': {
		sold_out: ['売り切れの商品を削除してください：Linen Tote、Cedar Soap。', '売り切れの商品を削除してください：Linen Tote、Cedar Soap、Field Notebook。'],
		price_changed: ['Linen Tote、Cedar Soapの価格が変更されました。新価格を確認してからお会計へ進んでください。', 'Linen Tote、Cedar Soap、Field Notebookの価格が変更されました。新価格を確認してからお会計へ進んでください。']
	},
	'zh-TW': {
		sold_out: ['請移除已售完的商品：Linen Tote、Cedar Soap。', '請移除已售完的商品：Linen Tote、Cedar Soap、Field Notebook。'],
		price_changed: ['Linen Tote、Cedar Soap的價格已變更；請確認新價格後再結帳。', 'Linen Tote、Cedar Soap、Field Notebook的價格已變更；請確認新價格後再結帳。']
	},
	'zh-CN': {
		sold_out: ['请移除已售罄的商品：Linen Tote、Cedar Soap。', '请移除已售罄的商品：Linen Tote、Cedar Soap、Field Notebook。'],
		price_changed: ['Linen Tote、Cedar Soap的价格已变更；请确认新价格后再结算。', 'Linen Tote、Cedar Soap、Field Notebook的价格已变更；请确认新价格后再结算。']
	}
};

for (const [locale, reasons] of Object.entries(EXPECTED)) {
	for (const [reason, [two, three]] of Object.entries(reasons)) {
		test(`${locale} ${reason}: two and three names`, async () => {
			assert.equal(await noticeFor(locale, reason, 2), two);
			assert.equal(await noticeFor(locale, reason, 3), three);
		});
	}
}

test('one name reads with no separator in every language', async () => {
	assert.equal(await noticeFor('en-US', 'sold_out', 1), 'Remove the sold-out item(s): Linen Tote.');
	assert.equal(await noticeFor('ja-JP', 'sold_out', 1), '売り切れの商品を削除してください：Linen Tote。');
	assert.equal(await noticeFor('zh-TW', 'price_changed', 1), 'Linen Tote的價格已變更；請確認新價格後再結帳。');
	assert.equal(await noticeFor('zh-CN', 'price_changed', 1), 'Linen Tote的价格已变更；请确认新价格后再结算。');
});

test('the separator follows the label row the sentence came from: zh-Hans, bare zh, region tags, fallback', async () => {
	assert.equal(await noticeFor('zh-Hans', 'sold_out', 2), EXPECTED['zh-CN'].sold_out[0]);
	assert.equal(await noticeFor('zh', 'sold_out', 2), EXPECTED['zh-TW'].sold_out[0]);
	assert.equal(await noticeFor('zh-Hant-HK', 'price_changed', 2), EXPECTED['zh-TW'].price_changed[0]);
	assert.equal(await noticeFor('ja', 'price_changed', 2), EXPECTED['ja-JP'].price_changed[0]);
	assert.equal(await noticeFor('fr-FR', 'sold_out', 2), EXPECTED['en-US'].sold_out[0]);
});

test('a message the page overrides keeps its words and gets the shop language\'s separator', async () => {
	assert.equal(await noticeFor('ja-JP', 'sold_out', 2, { 'data-sold-out-message': '在庫切れ：{items}' }), '在庫切れ：Linen Tote、Cedar Soap');
	assert.equal(await noticeFor('en-US', 'price_changed', 2, { 'data-price-changed-message': 'New price: {items}' }), 'New price: Linen Tote, Cedar Soap');
});

// The price a refusal carries is a stored amount; the cart line shows it in the decimals the charge uses.
for (const [currency, want] of [['HUF', '5,000.00'], ['KWD', '500.000']]) {
	test(`${currency}: a price_changed refusal of 500000 reads ${want} on the cart line`, async () => {
		const repriced = { currency, minor: 500000, root: [] };
		await noticeFor('en-US', 'price_changed', 1, {}, repriced);
		const line = byClass(repriced.root[0], 'dc-square-shop-line-price')[0];
		assert.ok(line, 'the cart line has a price');
		assert.equal(line._html.replace(/^\D+/, '').replace(/\u00a0/g, ' '), want);
	});
}
