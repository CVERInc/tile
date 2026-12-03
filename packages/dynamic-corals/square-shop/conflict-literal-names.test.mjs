// A product name holding `$` sequences reads as written in the basket's sold-out and price-changed
// notices.
//
// Driven through the real cart: renderCart draws the panel from a stored basket, the Checkout button
// is pressed, the cart request is answered 409, and what is asserted is the whole sentence the
// panel's notice then holds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const SOURCE = readFileSync(join(here, 'square-shop.js'), 'utf8').replace(/\nexport \{[\s\S]*?\n\};?\s*$/, '\n');

const GUILD = 'g_literal';
const CART_KEY = `dc-square-shop-cart:${GUILD}`;
const FIRST = "Save $$ $& Pack";
const SECOND = "Last $' $` $1 Box";
const CATALOG = [FIRST, SECOND].map((name, i) => ({ variation_id: `V${i + 1}`, name, display_price: 10 + i, currency: 'USD', variants: [], image_url: '' }));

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

// Put both products in the basket, press Checkout, have the shop refuse both for `reason`, and
// return the notice the buyer reads.
async function noticeFor(locale, reason) {
	const store = new Map([[CART_KEY, JSON.stringify(CATALOG.map((it) => [it.variation_id, 1]))]]);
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
	const fetchImpl = async (url, init) => {
		if (!init || init.method !== 'POST') return { ok: true, status: 200, json: async () => ({ items: CATALOG }) };
		return {
			ok: false, status: 409,
			json: async () => ({ ok: false, reason, items: CATALOG.map((it) => ({ variation_id: it.variation_id, reason, price_minor: 2500, currency: 'USD' })) })
		};
	};
	const api = new Function('document', 'window', 'crypto', 'fetch', 'CustomEvent',
		SOURCE + '\nreturn { renderCart, readLabels, withVariantSummary };'
	)(document, window, globalThis.crypto, fetchImpl, globalThis.CustomEvent);

	const root = makeEl('div');
	root.setAttribute('data-dynamic-coral', 'square-shop');
	root.setAttribute('data-cart', '1');
	root.setAttribute('data-locale', locale);
	body.appendChild(root);
	api.renderCart(root, CATALOG.map(api.withVariantSummary), 'https://api.test', GUILD, api.readLabels(root), false, '/shop', new Map());

	const checkout = byClass(root, 'dc-square-shop-checkout')[0];
	await Promise.all(checkout._listeners.click.map((fn) => fn()));
	for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));

	const notices = byClass(root, 'dc-square-shop-msg');
	assert.equal(notices.length, 1, 'one notice on the panel');
	return notices[0].textContent;
}

test('en-US: the basket notices write the names as they read', async () => {
	assert.equal(await noticeFor('en-US', 'sold_out'), `Remove the sold-out item(s): ${FIRST}, ${SECOND}.`);
	assert.equal(await noticeFor('en-US', 'price_changed'), `The price changed for ${FIRST}, ${SECOND}; review the new price and confirm checkout.`);
});

test('zh-TW: the basket notices write the names as they read', async () => {
	assert.equal(await noticeFor('zh-TW', 'sold_out'), `請移除已售完的商品：${FIRST}、${SECOND}。`);
	assert.equal(await noticeFor('zh-TW', 'price_changed'), `${FIRST}、${SECOND}的價格已變更；請確認新價格後再結帳。`);
});
