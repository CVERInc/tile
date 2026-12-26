// The page setting `data-collect-shipping="1"` on a direct (instant) Buy: the checkout body gains
// `collect_shipping: true`, and without the setting the body carries no such key at all.
//
// Driven through the real `mount()` and a click, so the setting is read off the host the way a page
// supplies it. The source runs as a function body with its globals injected, as in
// ./instant-checkout-ref.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const SOURCE = readFileSync(join(here, 'square-shop.js'), 'utf8').replace(
	/\nexport \{[\s\S]*?\n\};?\s*$/,
	'\n'
);

const CHECKOUT_URL = 'https://api.test/api/v2/square/catalog/checkout';
const ITEMS = [{ variation_id: 'V1', name: 'Apron Set', display_price: 40, currency: 'USD' }];

function makeEl() {
	const el = {
		children: [],
		className: '',
		textContent: '',
		disabled: false,
		classList: { add() {}, remove() {} },
		_attrs: Object.create(null),
		_listeners: Object.create(null),
		_qs: new Map(),
		appendChild(c) { c.parentElement = el; el.children.push(c); return c; },
		append(...cs) { for (const c of cs) el.appendChild(c); },
		setAttribute(k, v) { el._attrs[k] = String(v); },
		getAttribute(k) { return k in el._attrs ? el._attrs[k] : null; },
		removeAttribute(k) { delete el._attrs[k]; },
		addEventListener(type, fn) { (el._listeners[type] = el._listeners[type] || []).push(fn); },
		querySelector(sel) {
			if (!el._qs.has(sel)) {
				const child = makeEl();
				child.className = String(sel).replace(/^\./, '');
				el._qs.set(sel, el.appendChild(child));
			}
			return el._qs.get(sel);
		},
		querySelectorAll() { return []; }
	};
	Object.defineProperty(el, 'innerHTML', {
		get() { return ''; },
		set() { el.children = []; el._qs = new Map(); }
	});
	return el;
}

function walk(el, out = []) {
	out.push(el);
	for (const c of el.children) walk(c, out);
	return out;
}

const flush = () => new Promise((r) => setTimeout(r, 0));

// Mounts one instant shop and hands back its Buy button and the raw checkout bodies it sends.
// `answers` is consumed one per checkout request; 'lost' is a request whose answer never arrives.
async function mountShop(attrs, answers = []) {
	const bodies = [];
	const document = {
		readyState: 'complete',
		head: makeEl(),
		body: makeEl(),
		createElement: () => makeEl(),
		querySelectorAll: () => [],
		addEventListener: () => {}
	};
	const window = {
		location: { href: 'https://shop.example/shop', origin: 'https://shop.example', pathname: '/shop' },
		history: { replaceState() {} },
		localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
		dispatchEvent: () => true
	};
	const fetchImpl = async (url, init) => {
		const u = String(url);
		if (u.includes('/api/v2/shop/catalog?')) {
			return { ok: true, status: 200, json: async () => ({ connected: true, items: ITEMS }) };
		}
		assert.equal(u, CHECKOUT_URL);
		bodies.push(init.body);
		if (answers.shift() === 'lost') throw new TypeError('network');
		return { ok: false, status: 500, json: async () => ({}) };
	};
	const mount = new Function(
		'document', 'window', 'crypto', 'fetch', 'CustomEvent',
		SOURCE + '\nreturn mount;'
	)(document, window, globalThis.crypto, fetchImpl, globalThis.CustomEvent);
	const root = makeEl();
	root.setAttribute('data-api-base', 'https://api.test');
	for (const [name, value] of Object.entries(attrs)) root.setAttribute(name, value);
	await mount(root);
	const buy = walk(root).find((e) => e.className === 'dc-square-shop-buy');
	assert.ok(buy, 'the mounted shop has a Buy button');
	const press = async () => {
		for (const fn of buy._listeners.click) fn();
		await flush();
	};
	return { bodies, press };
}

const LOCATORS = [
	['guild id', { 'data-guild-id': 'g1' }, { guild_id: 'g1' }],
	['site id', { 'data-site-id': 's1' }, { site_id: 's1' }]
];

// The body a direct purchase sends without the setting, key for key.
function plainBody(locator, raw) {
	const sent = JSON.parse(raw);
	return {
		...locator,
		variation_id: 'V1',
		redirect_url: sent.redirect_url,
		client_request_ref: sent.client_request_ref
	};
}

for (const [name, attrs, locator] of LOCATORS) {
	test(`${name}: with the setting on, the direct purchase sends collect_shipping: true`, async () => {
		const shop = await mountShop({ ...attrs, 'data-collect-shipping': '1' });
		await shop.press();
		assert.equal(shop.bodies.length, 1);
		assert.equal(
			shop.bodies[0],
			JSON.stringify({ ...plainBody(locator, shop.bodies[0]), collect_shipping: true })
		);
	});

	for (const [label, extra] of [['absent', {}], ['"0"', { 'data-collect-shipping': '0' }], ['"true"', { 'data-collect-shipping': 'true' }]]) {
		test(`${name}: with the setting ${label}, the body carries no collect_shipping`, async () => {
			const shop = await mountShop({ ...attrs, ...extra });
			await shop.press();
			assert.equal(shop.bodies.length, 1);
			assert.equal(shop.bodies[0], JSON.stringify(plainBody(locator, shop.bodies[0])));
		});
	}
}

test('a retry after a lost answer sends the same ref and the flag again', async () => {
	const shop = await mountShop({ 'data-guild-id': 'g1', 'data-collect-shipping': '1' }, ['lost']);
	await shop.press();
	await shop.press();
	assert.equal(shop.bodies.length, 2);
	assert.equal(shop.bodies[1], shop.bodies[0]);
	assert.equal(JSON.parse(shop.bodies[1]).collect_shipping, true);
	assert.ok(JSON.parse(shop.bodies[1]).client_request_ref);
});
