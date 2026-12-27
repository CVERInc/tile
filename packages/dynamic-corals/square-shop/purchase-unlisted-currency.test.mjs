// tile#444, the maintainer's decision on #490: an item in a currency the runtime does not list
// (Intl.supportedValuesOf) gets no guessed price AND is not sold from our pages. Every purchase
// control for it is drawn disabled before the buyer presses anything; a listed currency is unchanged.
// One test per control: each fails if that control is live for an unlisted code.
import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { renderPlansHtml, renderProductPage, renderShopGrid } from './product-page-core.js';

const here = dirname(fileURLToPath(import.meta.url));
const UNLISTED = 'ZZZ';
assert.equal(Intl.supportedValuesOf('currency').includes(UNLISTED), false, 'precondition');

// ── square-shop.js, driven in a small fake DOM ────────────────────────────────────────────────────

const SOURCE = readFileSync(join(here, 'square-shop.js'), 'utf8').replace(/\nexport \{[\s\S]*?\n\};?\s*$/, '\n');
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

function shop(stored = []) {
	const GUILD = 'g_sell';
	const store = new Map(stored.length ? [[`dc-square-shop-cart:${GUILD}`, JSON.stringify(stored)]] : []);
	const localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); } };
	const body = makeEl('body');
	const document = { createElement: makeEl, querySelector: () => null, querySelectorAll: () => [], head: makeEl('head'), body, addEventListener() {}, readyState: 'complete' };
	const window = { localStorage, location: { href: 'https://shop.example/shop', origin: 'https://shop.example', pathname: '/shop' }, dispatchEvent() { return true; }, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) };
	const fetchImpl = async () => { throw new Error('nothing is fetched while drawing'); };
	const api = new Function('document', 'window', 'crypto', 'fetch', 'CustomEvent', SOURCE + '\nreturn { renderCart, renderInstant, renderPlans, readLabels, withVariantSummary, itemsFromSsr, plansFromSsr };')(document, window, globalThis.crypto, fetchImpl, globalThis.CustomEvent);
	const root = makeEl('div');
	root.setAttribute('data-dynamic-coral', 'square-shop');
	root.setAttribute('data-locale', 'en-US');
	body.appendChild(root);
	return { api, root, GUILD, labels: api.readLabels(root) };
}
const item = (currency, id = 'V1') => ({ variation_id: id, name: 'Tee', display_price: 10, currency, variants: [], image_url: '' });

test('Buy now (instant mode) is drawn disabled for an unlisted code', () => {
	for (const [currency, disabled] of [[UNLISTED, true], ['USD', false]]) {
		const { api, root, GUILD, labels } = shop();
		api.renderInstant(root, [item(currency)].map(api.withVariantSummary), 'https://api.test', GUILD, labels, '/shop', new Map());
		const buy = byClass(root, 'dc-square-shop-buy');
		assert.equal(buy.length, 1, currency);
		assert.equal(buy[0].disabled, disabled, currency);
	}
});

test('Add to cart (cart mode card) is drawn disabled for an unlisted code', () => {
	for (const [currency, disabled] of [[UNLISTED, true], ['USD', false]]) {
		const { api, root, GUILD, labels } = shop();
		api.renderCart(root, [item(currency)].map(api.withVariantSummary), 'https://api.test', GUILD, labels, false, '/shop', new Map());
		const add = byClass(root, 'dc-square-shop-buy');
		assert.equal(add.length, 1, currency);
		assert.equal(add[0].disabled, disabled, currency);
	}
});

test('one more (+) on a basket line is drawn disabled for an unlisted code; one less stays live', () => {
	for (const [currency, disabled] of [[UNLISTED, true], ['USD', false]]) {
		const { api, root, GUILD, labels } = shop([['V1', 1]]);
		api.renderCart(root, [item(currency)].map(api.withVariantSummary), 'https://api.test', GUILD, labels, false, '/shop', new Map());
		const steps = byClass(root, 'dc-square-shop-step');
		const plus = steps.filter((b) => b.textContent === '+');
		const minus = steps.filter((b) => b.textContent !== '+');
		assert.ok(plus.length >= 1, currency);
		for (const b of plus) assert.equal(b.disabled, disabled, currency);
		for (const b of minus) assert.equal(b.disabled, false, 'the item can still be taken out: ' + currency);
	}
});

test('cart checkout is drawn disabled while the basket holds an item in an unlisted code', () => {
	for (const [items, disabled] of [[[item(UNLISTED)], true], [[item('USD'), item(UNLISTED, 'V2')], true], [[item('USD')], false]]) {
		const stored = items.map((it) => [it.variation_id, 1]);
		const { api, root, GUILD, labels } = shop(stored);
		api.renderCart(root, items.map(api.withVariantSummary), 'https://api.test', GUILD, labels, false, '/shop', new Map());
		const checkout = byClass(root, 'dc-square-shop-checkout');
		assert.equal(checkout.length, 1);
		assert.equal(checkout[0].disabled, disabled, items.map((it) => it.currency).join('+'));
	}
});

test('Subscribe (shop plans block) is drawn disabled for a plan price in an unlisted code', () => {
	const plan = (currency) => ({ product_id: 'p', name: 'Club', prices: [{ id: 'pr', amount_minor: 5000, currency, interval: 'month', interval_count: 1 }] });
	for (const [currency, disabled] of [[UNLISTED, true], ['USD', false]]) {
		const { api, root, GUILD, labels } = shop();
		api.renderPlans(root, [plan(currency)], 'https://api.test', GUILD, labels, '/shop', new Map());
		const sub = byClass(root, 'dc-square-shop-subscribe');
		assert.equal(sub.length, 1, currency);
		assert.equal(sub[0].disabled, disabled, currency);
	}
});

// ── product-page-core.js, the server-drawn HTML ──────────────────────────────────────────────────

const PAGE_CONFIG = { guildId: 'g', shopPath: '/shop', locale: 'en-US', labels: {} };
const buttonTag = (html, marker) => {
	const m = html.match(new RegExp('<button[^>]*' + marker + '[^>]*>'));
	assert.ok(m, marker);
	return m[0];
};

test('Add to cart (product page) is drawn disabled for an unlisted code', () => {
	for (const [currency, disabled] of [[UNLISTED, true], ['USD', false]]) {
		const page = renderProductPage({ title: 'T', slug: 't', images: [], currency, variants: [{ id: 'a', price_minor: 5000, display_price: 50, currency, available: true }] }, PAGE_CONFIG);
		assert.equal(/\bdisabled\b/.test(buttonTag(page.bodyHtml, 'data-dc-add')), disabled, currency);
	}
});

test('Subscribe (product page plans) is drawn disabled for a plan price in an unlisted code', () => {
	const plans = (currency) => [{ product_id: 'p', name: 'Club', prices: [{ id: 'pr', amount_minor: 5000, currency, interval: 'month', interval_count: 1 }] }];
	for (const [currency, disabled] of [[UNLISTED, true], ['USD', false]]) {
		const page = renderProductPage({ title: 'T', slug: 't', images: [], currency: 'USD', variants: [{ id: 'a', price_minor: 5000, display_price: 50, currency: 'USD', available: true }] }, { ...PAGE_CONFIG, recurringPlans: plans(currency) });
		assert.equal(/\bdisabled\b/.test(buttonTag(page.bodyHtml, 'data-dc-subscribe')), disabled, currency);
	}
});

test('Subscribe (plans block the edge draws into the grid) is drawn disabled for an unlisted code', () => {
	const plans = (currency) => [{ product_id: 'p', name: 'Club', prices: [{ id: 'pr', amount_minor: 5000, currency, interval: 'month', interval_count: 1 }] }];
	for (const [currency, disabled] of [[UNLISTED, true], ['USD', false]]) {
		const html = renderPlansHtml(plans(currency), { locale: 'en-US' });
		assert.equal(/\bdisabled\b/.test(buttonTag(html, 'dc-square-shop-subscribe')), disabled, currency);
	}
});

test('Buy and Add to cart on the grid the edge draws are served disabled for an unlisted code', () => {
	for (const cart of [false, true]) {
		for (const [currency, disabled] of [[UNLISTED, true], ['USD', false]]) {
			const out = renderShopGrid([{ variation_id: 'V1', name: 'Tee', display_price: 10, currency, slug: 'tee' }], { locale: 'en-US', cart, detailBase: '/shop' });
			const html = out.gridHtml;
			assert.equal(/\bdisabled\b/.test(buttonTag(html, 'class="dc-square-shop-buy"')), disabled, currency + (cart ? ' cart' : ' instant'));
		}
	}
});

// ── #490, last review ────────────────────────────────────────────────────────────────────────────

// Point 3: a single-variation item is judged by the currency of the variation its button sells.
const single = (itemCurrency, variantCurrency) => ({ variation_id: 'V1', name: 'Tee', display_price: 10, currency: itemCurrency, slug: 'tee', variants: [{ id: 'V1', price_minor: 1000, currency: variantCurrency }], image_url: '' });

test('a single-variation item is sold or not by its variation\'s currency, on the served grid', () => {
	for (const cart of [false, true]) {
		for (const [it, disabled] of [[single('USD', UNLISTED), true], [single(UNLISTED, 'USD'), false], [single('USD', 'USD'), false]]) {
			const html = renderShopGrid([it], { locale: 'en-US', cart, detailBase: '/shop' }).gridHtml;
			assert.equal(/\bdisabled\b/.test(buttonTag(html, 'class="dc-square-shop-buy"')), disabled, `${it.currency}/${it.variants[0].currency}`);
		}
	}
});

test('a single-variation item is sold or not by its variation\'s currency, in the browser', () => {
	for (const [it, disabled] of [[single('USD', UNLISTED), true], [single(UNLISTED, 'USD'), false]]) {
		const label = `${it.currency}/${it.variants[0].currency}`;
		const a = shop();
		a.api.renderInstant(a.root, [it].map(a.api.withVariantSummary), 'https://api.test', a.GUILD, a.labels, '/shop', new Map());
		assert.equal(byClass(a.root, 'dc-square-shop-buy')[0].disabled, disabled, 'Buy now ' + label);
		const b = shop();
		b.api.renderCart(b.root, [it].map(b.api.withVariantSummary), 'https://api.test', b.GUILD, b.labels, false, '/shop', new Map());
		assert.equal(byClass(b.root, 'dc-square-shop-buy')[0].disabled, disabled, 'Add ' + label);
		const c = shop([['V1', 1]]);
		c.api.renderCart(c.root, [it].map(c.api.withVariantSummary), 'https://api.test', c.GUILD, c.labels, false, '/shop', new Map());
		assert.equal(byClass(c.root, 'dc-square-shop-checkout')[0].disabled, disabled, 'checkout ' + label);
	}
});

// Point 1, in square-shop.js: without the list API the browser cannot tell ZZZ from a real code, so
// the card the worker served says it is not sold (data-no-sale), and the redrawn card keeps that. A
// code Intl rejects is refused by the browser on its own.
function ssrCards(html) {
	const cards = [...html.matchAll(/<div class="dc-square-shop-card"([^>]*)>/g)].map((m) => {
		const attrs = Object.fromEntries([...m[1].matchAll(/ ([a-z-]+)(?:="([^"]*)")?/g)].map((a) => [a[1], (a[2] ?? '').replace(/&quot;/g, '"').replace(/&amp;/g, '&')]));
		return { getAttribute: (k) => (k in attrs ? attrs[k] : null), querySelector: () => null };
	});
	return { querySelectorAll: () => cards };
}
test('without the list API the served refusal survives the redraw, and a code Intl rejects is refused', () => {
	const real = Intl.supportedValuesOf;
	const html = renderShopGrid([{ variation_id: 'V1', name: 'Tee', display_price: 10, currency: UNLISTED, slug: 'tee' }, { variation_id: 'V2', name: 'Mug', display_price: 10, currency: 'USD', slug: 'mug' }], { locale: 'en-US', cart: false, detailBase: '/shop' }).gridHtml;
	try {
		delete Intl.supportedValuesOf;
		const { api, root, GUILD, labels } = shop();
		const items = api.itemsFromSsr(ssrCards(html));
		assert.deepEqual(items.map((it) => it.no_sale === true), [true, false], 'the refusal is read off the card');
		api.renderInstant(root, items.map(api.withVariantSummary), 'https://api.test', GUILD, labels, '/shop', new Map());
		assert.deepEqual(byClass(root, 'dc-square-shop-buy').map((b) => b.disabled), [true, false], 'ZZZ stays shut, USD is sold');
		for (const code of ['points', 'USD ']) {
			const s = shop();
			s.api.renderInstant(s.root, [item(code)].map(s.api.withVariantSummary), 'https://api.test', s.GUILD, s.labels, '/shop', new Map());
			assert.equal(byClass(s.root, 'dc-square-shop-buy')[0].disabled, true, JSON.stringify(code));
		}
	} finally {
		Intl.supportedValuesOf = real;
	}
});

test('without the list API a plan the worker refused stays refused after the redraw', () => {
	const real = Intl.supportedValuesOf;
	const plans = [{ product_id: 'p', name: 'Club', prices: [{ id: 'pr', amount_minor: 5000, currency: UNLISTED, interval: 'month', interval_count: 1 }] }];
	const attr = renderPlansHtml(plans, { locale: 'en-US' }).match(/data-plans-ssr="([^"]*)"/)[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&');
	try {
		delete Intl.supportedValuesOf;
		const { api, root, GUILD, labels } = shop();
		const block = { getAttribute: () => attr };
		const host = { querySelector: () => block };
		api.renderPlans(root, api.plansFromSsr(host), 'https://api.test', GUILD, labels, '/shop', new Map());
		assert.equal(byClass(root, 'dc-square-shop-subscribe')[0].disabled, true);
	} finally {
		Intl.supportedValuesOf = real;
	}
});

// ── shop-function-template.js, through the emitted worker ────────────────────────────────────────

const temp = mkdtempSync(join(os.tmpdir(), 'purchase-unlisted-currency-'));
const contract = join(temp, 'site-api-transport.contract.json');
writeFileSync(contract, JSON.stringify({
	bindingName: 'RSP',
	checkoutResult: { path: '/checkout/success', method: 'GET', orderParam: 'order_id', outcomePath: '/api/v2/shop/checkout/outcome' },
	forward: [{ match: 'prefix', value: '/api/', methods: ['GET', 'POST'] }, { match: 'exact', value: '/checkout/success', methods: ['GET'] }],
	verdictEndpoint: { version: 2, path: '/seam/site-verdict-v2', param: 'path' },
	onBindingMissing: { status: 503, cacheControl: 'private, no-store' },
}));
const SHELL = '<!doctype html><html lang="en"><head><title>Donor</title></head><body><main>GRID</main></body></html>';
let built = 0;
async function nativePage(pathname, body) {
	const out = join(temp, `shop-${built++}.mjs`);
	execFileSync('node', [join(here, 'emit-shop-function.mjs'), '--api-contract', contract, '--site-id', 'site-sell', '--storefronts', JSON.stringify([{ path: '/shop', source: 'native' }]), '--api', 'https://api.example', '--out', out], { stdio: ['ignore', 'ignore', 'pipe'] });
	const mod = await import(`${pathToFileURL(out).href}?${Date.now()}`);
	const response = await mod.default.fetch(new Request(`https://site.example${pathname}`), {
		ASSETS: { fetch: async () => new Response(SHELL) },
		RSP: { fetch: async () => Response.json({ ok: true, source: 'native', ...body }) },
	});
	return response.text();
}
const nativeItem = (currency) => ({
	slug: 'tee',
	copy: { name: 'Tee', description_html: '<p>Copy</p>', media: [], requires_shipping: false },
	commerce: { sku: 'tee-sku', product_id: 'p1', variant_id: 'v1', currency, unit_price: 1900, tracked: false, status: 'IN_STOCK' },
});

test('Buy (native product page and native grid) is drawn disabled for an unlisted code, with no checkout wiring', async () => {
	for (const [currency, disabled] of [[UNLISTED, true], ['USD', false]]) {
		for (const [path, body] of [['/shop/tee', { item: nativeItem(currency) }], ['/shop', { items: [nativeItem(currency)] }]]) {
			const html = await nativePage(path, body);
			const buy = buttonTag(html, 'class="dc-native-buy"');
			assert.equal(/\bdisabled\b/.test(buy), disabled, currency + ' ' + path);
			assert.equal(/data-native-sku=/.test(buy), !disabled, 'a disabled Buy carries no SKU for a script to wire: ' + currency + ' ' + path);
		}
	}
});

test('Subscribe (membership page drawn by the worker) is drawn disabled for a plan in an unlisted code', () => {
	const ppc = readFileSync(join(here, 'product-page-core.js'), 'utf8');
	const tpl = readFileSync(join(here, 'shop-function-template.js'), 'utf8');
	const fn = (text, name) => {
		const start = text.search(new RegExp('^(?:export )?function ' + name + '\\(', 'm'));
		assert.ok(start >= 0, name);
		return text.slice(start, text.indexOf('\n}\n', start) + 2).replace(/^export /, '');
	};
	const membershipPageBody = new Function(['escHtml', 'currencyDigits', 'formatMoney'].map((n) => fn(ppc, n)).join('\n') + '\n' +
		['planPriceText', 'unsellableCurrency', 'membershipPageBody'].map((n) => fn(tpl, n)).join('\n') + '\nreturn membershipPageBody;')();
	const copy = { membership: 'Membership', authState: 'Signed out', subscribe: 'Subscribe', interval: { month: 'month' } };
	for (const [currency, disabled] of [[UNLISTED, true], ['USD', false]]) {
		const html = membershipPageBody({ state: 'available', plans: [{ plan_id: 'gold', display_name: 'Gold', amount: 1200, currency, interval: 'month' }] }, copy, 'en-US');
		assert.equal(/\bdisabled\b/.test(buttonTag(html, 'data-ejecta-slot="subscribe"')), disabled, currency);
	}
});
