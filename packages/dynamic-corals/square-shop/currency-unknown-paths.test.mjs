// tile#444, review of 8a30b203: every path that prints a price, and what it prints for a currency code
// the runtime does not list (Intl.supportedValuesOf). The rule on every path:
//   · such a code is never given a number of decimals;
//   · where the server's display amount is present, it is shown with the code, as plain text;
//   · where only a stored minor amount exists, no price is shown: not a scaled one, not a raw one.
// Each test here failed on 8a30b203.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatMoney as ppcFormatMoney, renderPlansHtml, renderProductPage } from './product-page-core.js';
import { formatMoney as ssFormatMoney, formatPrice } from './square-shop.js';

const here = dirname(fileURLToPath(import.meta.url));
// Codes no runtime lists, codes ISO 4217 gives 0 or 4 decimals that the runtime does not list, and a
// code Intl refuses outright.
const UNLISTED = ['ZZZ', 'XXX', 'XTS', 'UYI', 'CLF', 'UYW', 'points'];
const listed = new Set(Intl.supportedValuesOf('currency'));

test('precondition: none of the unlisted codes is listed by this runtime', () => {
	for (const code of UNLISTED) assert.equal(listed.has(code.toUpperCase()), false, code);
});

test('B1: both formatMoney copies show no price for an unlisted code, never a guessed or a raw one', () => {
	for (const formatMoney of [ppcFormatMoney, ssFormatMoney]) {
		for (const currency of UNLISTED) {
			assert.equal(formatMoney({ minor: 5000, currency, locale: 'en-US' }), '', currency);
		}
		assert.equal(formatMoney({ minor: 5000, currency: 'USD', locale: 'en-US' }).replace(/\u00a0/g, ' '), 'USD 50.00', 'a listed code is unchanged');
	}
});

test('B1: a plan price with only its minor amount shows no price line for an unlisted code', () => {
	const plans = (currency, extra = {}) => [{ product_id: 'p', name: 'Club', prices: [{ id: 'pr', amount_minor: 5000, currency, interval: 'month', interval_count: 1, ...extra }] }];
	for (const currency of UNLISTED) {
		const html = renderPlansHtml(plans(currency), { locale: 'en-US' });
		assert.match(html, /<p class="dc-square-shop-price"><\/p>/, currency);
	}
	assert.match(renderPlansHtml(plans('ZZZ', { display_price: 50 }), { locale: 'en-US' }), /<p class="dc-square-shop-price">50 ZZZ /, 'with a display amount, that amount and the code');
	assert.match(renderPlansHtml(plans('USD'), { locale: 'en-US' }).replace(/\u00a0/g, ' '), /<p class="dc-square-shop-price">USD 50\.00 /, 'a listed code is unchanged');
});

// The site worker's membership plan price (shop-function-template.js#planPriceText). It only runs
// with product-page-core.js prepended, so it is read out of the source and given that formatMoney.
test('B3: the site worker\'s plan price shows no price for an unlisted code, and has no hard-coded divisor', () => {
	const src = readFileSync(join(here, 'shop-function-template.js'), 'utf8');
	const start = src.indexOf('function planPriceText(plan, copy, locale) {');
	const fn = src.slice(start, src.indexOf('\n}\n', start) + 2);
	assert.doesNotMatch(fn, /\/\s*100\b/);
	const planPriceText = new Function('formatMoney', `return ${fn}`)(ppcFormatMoney);
	const copy = { interval: { month: 'month' } };
	for (const currency of [...UNLISTED, 'USDD', '']) {
		assert.equal(planPriceText({ amount: 5000, currency, interval: 'month' }, copy, 'en-US'), '', currency);
	}
	assert.equal(planPriceText({ amount: 5000, currency: 'USD', interval: 'month' }, copy, 'en-US').replace(/\u00a0/g, ' '), 'USD 50.00 / month');
	assert.equal(planPriceText({ amount: 1200, currency: 'JPY', interval: 'month' }, copy, 'en-US').replace(/\u00a0/g, ' '), 'JPY 1,200 / month');
});

test('no hard-coded / 100 divisor in the shipped square-shop sources', () => {
	for (const file of ['square-shop.js', 'product-page-core.js', 'shop-function-template.js']) {
		const code = readFileSync(join(here, file), 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\*)/.test(l)).join('\n');
		assert.doesNotMatch(code, /\/\s*100(?![\d%])/, file);
		// Also the spelling that picks a divisor, like `/ (cur === 'JPY' ? 1 : 100)`.
		assert.doesNotMatch(code, /\?\s*1\s*:\s*100\b/, file);
	}
});

test('F3: an unreadable code keeps its trailing space trimmed, as on main', () => {
	assert.equal(formatPrice(5, 'USD ', 'en-US'), '5 USD');
	const page = renderProductPage({ title: 'T', slug: 't', images: [], variants: [{ id: 'a', display_price: 5, currency: 'USD ', available: true }] }, { guildId: 'g', shopPath: '/shop', locale: 'en-US', labels: {} });
	assert.equal(page.bodyHtml.match(/data-dc-price>([^<]*)</)[1], '5 USD');
});

test('F4: an unlisted code with an empty, non-numeric or NaN display amount shows no price', () => {
	for (const display of ['', 'abc', NaN, 'NaN']) {
		assert.equal(formatPrice(display, 'ZZZ', 'en-US'), '', String(display));
	}
	// The product page reads its display amount through normalizeProduct first, which (for every
	// currency, as on main) takes '' as 0; the others reach the formatter as not-a-number.
	for (const display of ['abc', NaN, 'NaN']) {
		const page = renderProductPage({ title: 'T', slug: 't', images: [], variants: [{ id: 'a', display_price: display, currency: 'ZZZ', available: true }] }, { guildId: 'g', shopPath: '/shop', locale: 'en-US', labels: {} });
		assert.equal(page.bodyHtml.match(/data-dc-price>([^<]*)</)[1], '', String(display));
	}
	assert.equal(formatPrice(0, 'ZZZ', 'en-US'), '0 ZZZ', 'zero is an amount');
});

test('F1: a variant with no currency of its own takes the product\'s, in the page\'s variant data too', () => {
	const page = renderProductPage({ title: 'T', slug: 't', images: [], currency: 'ZZZ', variants: [{ id: 'a', price_minor: 5000, display_price: 50, available: true }] }, { guildId: 'g', shopPath: '/shop', locale: 'en-US', labels: {} });
	const data = JSON.parse(page.bodyHtml.match(/data-variants="([^"]*)"/)[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
	assert.equal(data[0].currency, 'ZZZ');
	assert.equal(data[0].display_price, 50);
	assert.equal(page.bodyHtml.match(/data-dc-price>([^<]*)</)[1], '50 ZZZ');
});

// ── B2: a price_changed answer at checkout, through the real cart ─────────────────────────────────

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

// The basket holds one item at 10 in `currency`; Checkout is refused with price_changed to a stored
// 5000. Returns the item's display price afterwards, and every price the panel then shows.
// `from` is the catalog's currency when the page is drawn; the 409 and the catalog read after it are
// in `currency` (the default: the same). With `detail`, also how many checkouts were sent, and the
// checkout button as it stands after the refresh.
async function afterPriceChange(currency, { display = 10, press = true, from = currency, detail = false, conflict = currency } = {}) {
	const GUILD = 'g_cur';
	const row = (cur) => ({ variation_id: 'V1', name: 'Tee', display_price: display, currency: cur, variants: [], image_url: '' });
	const catalog = [row(from)];
	let posts = 0;
	const store = new Map([[`dc-square-shop-cart:${GUILD}`, JSON.stringify([['V1', 1]])]]);
	const localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); } };
	const body = makeEl('body');
	const document = { createElement: makeEl, querySelector: () => null, querySelectorAll: () => [], head: makeEl('head'), body, addEventListener() {}, readyState: 'complete' };
	const window = { localStorage, location: { href: 'https://shop.example/shop', origin: 'https://shop.example', pathname: '/shop' }, dispatchEvent() { return true; }, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) };
	const fetchImpl = async (url, init) => {
		if (!init || init.method !== 'POST') return { ok: true, status: 200, json: async () => ({ items: posts ? [row(currency)] : catalog }) };
		posts++;
		return { ok: false, status: 409, json: async () => ({ ok: false, reason: 'price_changed', items: [{ variation_id: 'V1', reason: 'price_changed', price_minor: 5000, currency: conflict }] }) };
	};
	const api = new Function('document', 'window', 'crypto', 'fetch', 'CustomEvent', SOURCE + '\nreturn { renderCart, readLabels, withVariantSummary };')(document, window, globalThis.crypto, fetchImpl, globalThis.CustomEvent);
	const root = makeEl('div');
	root.setAttribute('data-dynamic-coral', 'square-shop');
	root.setAttribute('data-cart', '1');
	root.setAttribute('data-locale', 'en-US');
	body.appendChild(root);
	const items = catalog.map(api.withVariantSummary);
	api.renderCart(root, items, 'https://api.test', GUILD, api.readLabels(root), false, '/shop', new Map());
	const checkout = byClass(root, 'dc-square-shop-checkout')[0];
	if (press) await Promise.all(checkout._listeners.click.map((fn) => fn()));
	for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
	if (detail) {
		const after = byClass(root, 'dc-square-shop-checkout')[0];
		const text = walk(byClass(root, 'dc-square-shop-cart')[0]).map((e) => `${e.textContent} ${e._html}`).join(' ').replace(/\u00a0/g, ' ');
		return { text, disabled: after.disabled, posts: () => posts, press: async () => { await Promise.all(after._listeners.click.map((fn) => fn())); for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); } };
	}
	return byClass(root, 'dc-square-shop-cart')[0] ? walk(byClass(root, 'dc-square-shop-cart')[0]).map((e) => `${e.textContent} ${e._html}`).join(' ').replace(/\u00a0/g, ' ') : '';
}

test('B2: a price change at checkout in an unlisted code leaves no guessed display amount', async () => {
	const unlisted = await afterPriceChange('ZZZ', { from: 'USD' });
	assert.match(unlisted, /The price changed for Tee/, 'the conflict was handled');
	// What the panel may show is the refreshed catalog's own display amount (10 ZZZ), never one made
	// from the stored 5000: not 50 (a guess), not 5000 (raw), not 0.
	assert.doesNotMatch(unlisted, /\b(?:50|5000|0) ZZZ|ZZZ (?:50|5000|0)\b/, 'no guessed, raw or zero amount');
	const usd = await afterPriceChange('USD');
	assert.match(usd, /USD 50\.00/, 'a listed code is unchanged');
});


// ── second review of #490 ────────────────────────────────────────────────────────────────────────

// A named top-level function's own source, read from a file (the shipped worker has the render core
// prepended, so the template's functions see product-page-core.js's helpers by name).
function fnSource(file, name) {
	const text = readFileSync(join(here, file), 'utf8');
	const start = text.search(new RegExp('^(?:export )?function ' + name + '\\(', 'm'));
	assert.ok(start >= 0, name + ' in ' + file);
	const end = text.indexOf('\n}\n', start);
	return text.slice(start, end + 2).replace(/^export /, '');
}

test('the native catalogue display amount takes each currency\'s own decimals, and none for an unlisted code', () => {
	const make = (withDigits) => new Function((withDigits ? fnSource('product-page-core.js', 'currencyDigits') : '') + '\n' + fnSource('shop-function-template.js', 'nativeCatalogItem') + '\nreturn nativeCatalogItem;')();
	const nativeCatalogItem = make(true);
	const display = (currency, unit_price) => nativeCatalogItem({ slug: 's', copy: { name: 'N' }, commerce: { sku: 'k', status: 'IN_STOCK', currency, unit_price } }).display_price;
	assert.equal(display('USD', 1900), 19);
	assert.equal(display('JPY', 1200), 1200);
	assert.equal(display('KRW', 5000), 5000, 'not 50: KRW has no minor unit');
	assert.equal(display('KWD', 1500), 1.5, 'three decimals');
	assert.equal(display('ZZZ', 5000), null, 'no guessed divisor for an unlisted code');
	assert.equal(display('USD', null), null);
	const alone = make(false)({ slug: 's', copy: {}, commerce: { sku: 'k', status: 'IN_STOCK', currency: 'USD', unit_price: 1900 } });
	assert.equal(alone.display_price, null, 'loaded without the render core there is nothing to divide by');
	assert.equal(alone.price_minor, 1900, 'the stored amount is still carried');
});

test('a basket line in an unlisted code with an empty display amount shows no amount, not 0', async () => {
	for (const display of ['', null]) {
		const panel = await afterPriceChange('ZZZ', { display, press: false });
		assert.doesNotMatch(panel, /\d+ ZZZ|ZZZ \d/, String(display));
	}
	assert.match(await afterPriceChange('ZZZ', { display: 0, press: false }), /0 ZZZ/, 'zero is an amount');
});

test('a minimum-spend refusal whose amount cannot be shown reads as the generic coupon sentence', () => {
	const text = readFileSync(join(here, 'shop-function-template.js'), 'utf8');
	const src = JSON.parse(text.match(/const NATIVE_COUPON_MESSAGE_SOURCE = ("(?:[^"\\]|\\.)*");/)[1]);
	const cm = (FM) => new Function('C', 'FM', src + '\nreturn cm;')({ cMinSpend: 'Spend {amount} to use this code.', cGeneric: 'GENERIC', currency: 'ZZZ', locale: 'en-US' }, FM);
	const b = { code: 'coupon_min_spend', min_spend_minor: 5000, currency: 'ZZZ' };
	assert.equal(cm(ppcFormatMoney)(b), 'GENERIC', 'no sentence with a hole where the amount goes');
	assert.equal(cm(ppcFormatMoney)({ ...b, currency: 'USD' }).replace(/\u00a0/g, ' '), 'Spend USD 50.00 to use this code.', 'a listed code is unchanged');
});

// #490, last review, point 2: a checkout refused with price_changed, then a catalog refresh that puts
// the item in an unlisted code. The whole basket follows the refresh, and nothing more can be sent.
test('a refresh that puts a basket item in an unlisted code shuts checkout, and a press sends nothing', async () => {
	const page = await afterPriceChange('ZZZ', { from: 'USD', detail: true });
	assert.equal(page.posts(), 1, 'the first checkout went out and was refused');
	assert.match(page.text, /The price changed for Tee/, 'the conflict is still said');
	assert.doesNotMatch(page.text, /USD/, 'the panel no longer shows the old USD price');
	assert.equal(page.disabled, true, 'checkout is shut');
	await page.press();
	assert.equal(page.posts(), 1, 'a press sends no second checkout');
	// The refusal names USD, the refreshed catalog ZZZ: the line stays refused either way.
	const mixedWord = await afterPriceChange('ZZZ', { from: 'USD', conflict: 'USD', detail: true });
	assert.equal(mixedWord.disabled, true, 'refused when only the catalog names the unlisted code');
	await mixedWord.press();
	assert.equal(mixedWord.posts(), 1);
	const usd = await afterPriceChange('USD', { detail: true });
	assert.equal(usd.disabled, false, 'a listed code can confirm the new price');
	await usd.press();
	assert.equal(usd.posts(), 2, 'and the press sends it');
});
