// The product page's price after a shopper picks another option.
//
// The page is drawn once on the server (renderProductPage) and the price is then rewritten by the
// page's own inline script on every option change. This file runs THAT script, the whole of it as it
// ships, against a small DOM double, and reads back what the price element holds.
//
// The double keeps text and markup apart the way a browser does: what is set as text (or appended as
// a node) is escaped when read back through `innerHTML`, and what is assigned to `innerHTML` comes
// back as the markup it was given. So "the price is set as text" is visible in the result.

import test from 'node:test';
import assert from 'node:assert/strict';
import { renderProductPage } from './product-page-core.js';

const escText = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unescAttr = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

class El {
	constructor(tag, attrs = {}) {
		this.tag = tag; this.attrs = { ...attrs }; this.nodes = []; this.className = ''; this.hidden = false; this.listeners = {};
		const classes = new Set();
		this.classList = { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c), toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) };
	}
	getAttribute(n) { return n in this.attrs ? this.attrs[n] : null; }
	setAttribute(n, v) { this.attrs[n] = String(v); }
	addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
	fire(type) { for (const fn of this.listeners[type] || []) fn({ target: this }); }
	get textContent() { return this.nodes.map((n) => (n instanceof El ? n.textContent : n.text ?? n.markup)).join(''); }
	set textContent(v) { this.nodes = [{ text: String(v) }]; }
	appendChild(n) { this.nodes.push(n); return n; }
	get innerHTML() { return this.nodes.map((n) => (n instanceof El ? n.outerHTML : n.markup ?? escText(n.text))).join(''); }
	set innerHTML(v) { this.nodes = [{ markup: String(v) }]; }
	get outerHTML() { return `<${this.tag}${this.className ? ` class="${this.className}"` : ''}>${this.innerHTML}</${this.tag}>`; }
}

const variant = (id, price_minor, display_price, currency, extra = {}) => ({ id, title: id, price_minor, display_price, currency, available: true, ...extra });
const render = (variants, locale, images = []) =>
	renderProductPage({ title: 'T', slug: 't', images, variants }, { guildId: 'g1', shopPath: '/shop', locale, labels: {} }).bodyHtml;
const ssrPrice = (html) => html.match(/<p class="dc-pp-price" data-dc-price>([\s\S]*?)<\/p>/)[1];

/** Open the page: the server's markup for the parts the script reads, then the script itself. */
function open(variants, locale, images = []) {
	const html = render(variants, locale, images);
	const price = new El('p');
	price.innerHTML = ssrPrice(html);
	const select = html.includes('<select data-dc-variant') ? new El('select') : null;
	if (select) select.value = variants[0].id;
	const main = images.length ? new El('img', { src: images[0] }) : null;
	if (main) { main.complete = true; main.naturalWidth = 1; }
	const add = new El('button');
	const link = new El('a');
	const parts = { '[data-dc-variant]': select, '[data-dc-price]': price, '[data-dc-add]': add, '[data-dc-cartlink]': link, '[data-dc-main]': main };
	const root = new El('div', { 'data-guild-id': 'g1', 'data-shop-path': '/shop', 'data-variants': unescAttr(html.match(/data-variants="([^"]*)"/)[1]) });
	root.querySelector = (sel) => { if (!(sel in parts)) throw new Error('unexpected selector ' + sel); return parts[sel]; };
	root.querySelectorAll = () => [];
	const document = { querySelector: (sel) => (sel === '[data-dc-product]' ? root : null), createElement: (tag) => new El(tag) };
	const store = new Map();
	const localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v) };
	const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
	new Function('document', 'localStorage', 'window', 'CustomEvent', 'setTimeout', 'clearTimeout', script)(
		document, localStorage, { dispatchEvent() {} }, class {}, () => 0, () => {});
	return { price, main, add, select, store, pick(id) { select.value = id; select.fire('change'); return price.innerHTML; } };
}

// [locale, currency, minor and display price of the option picked, the price as a shopper reads it]
const NORMAL = [
	['en-US', 'USD', 4500, 45, 'USD 45.00'],
	['en-US', 'EUR', 1999, 19.99, '€19.99'],
	['en-US', 'JPY', 1800, 1800, 'JPY 1,800<small class="dc-tax-inclusive">incl. tax</small>'],
	['zh-TW', 'TWD', 60000, 600, 'TWD 600.00'],
	['zh-TW', 'USD', 4500, 45, 'USD 45.00'],
	['zh-TW', 'JPY', 1800, 1800, 'JPY 1,800<small class="dc-tax-inclusive">含稅</small>'],
	['zh-CN', 'CNY', 4500, 45, '¥45.00'],
	['zh-CN', 'JPY', 1800, 1800, 'JPY 1,800<small class="dc-tax-inclusive">含税</small>'],
	['ja-JP', 'JPY', 1800, 1800, '¥1,800<small class="dc-tax-inclusive">税込</small>'],
	['ja-JP', 'USD', 4500, 45, 'USD 45.00'],
	['ko-KR', 'KRW', 15000, 15000, '₩15,000'],
	['ko-KR', 'USD', 4500, 45, 'USD 45.00'],
	['ko-KR', 'JPY', 1800, 1800, 'JPY 1,800<small class="dc-tax-inclusive">세금 포함</small>'],
];
for (const [locale, cur, minor, display, want] of NORMAL) {
	test(`${locale} ${cur}: the picked option's price reads as it always has, and as the server draws it`, () => {
		const a = variant('a', 100, 1, cur);
		const b = variant('b', minor, display, cur);
		const got = open([a, b], locale).pick('b');
		assert.equal(got.replace(/ /g, ' '), want);
		assert.equal(got, ssrPrice(render([b, a], locale)), 'the server draws the same option the same way');
	});
}

// tile#444: a code the runtime does not list has no known number of decimals, so its stored minor
// amount cannot be scaled without guessing. The page shows the server's display amount and the code,
// on the server and after an option change alike (it used to show the stored minor amount, 200).
test('a currency Intl does not know reads as the display amount and the code', () => {
	for (const locale of ['en-US', 'zh-TW', 'ja-JP']) {
		const page = open([variant('a', 100, 1, 'points'), variant('b', 200, 2, 'points')], locale);
		assert.equal(page.pick('b'), '2 points', locale);
		assert.equal(ssrPrice(render([variant('b', 200, 2, 'points')], locale)), '2 points', 'the server draws it the same way');
	}
});

// tile#444: a well-formed code that no runtime lists (ZZZ) is not given the table's default of 2
// decimals: that would print 200 as "ZZZ 2.00" only by luck, and 100x off for a zero-decimal one.
test('🔴 tile#444: a three-letter code the runtime does not list reads as the display amount and the code', () => {
	assert.equal(Intl.supportedValuesOf('currency').includes('ZZZ'), false, 'precondition');
	const page = open([variant('a', 100, 1, 'ZZZ'), variant('b', 5000, 50, 'ZZZ')], 'en-US');
	assert.equal(page.pick('b'), '50 ZZZ');
	assert.equal(ssrPrice(render([variant('b', 5000, 50, 'ZZZ')], 'en-US')), '50 ZZZ', 'the server draws it the same way');
	// A variant that carries only its minor amount has no display amount to show: nothing, not a guess.
	const bare = open([variant('a', 100, 1, 'ZZZ'), variant('b', 5000, undefined, 'ZZZ')], 'en-US');
	assert.equal(bare.pick('b'), '');
});

test('a currency holding < > or & is shown as written, not read as markup', () => {
	for (const cur of ['R&D', 'A<B>C', '&lt;', '<i>x</i>']) {
		const page = open([variant('a', 100, 1, cur), variant('b', 200, 2, cur)], 'en-US');
		assert.equal(page.pick('b'), escText('2 ' + cur), cur);
		assert.equal(page.price.textContent, '2 ' + cur, cur);
	}
});

test('switching between a yen option and another: one label on the yen price, none on the other', () => {
	const page = open([variant('a', 1400, 1400, 'JPY'), variant('b', 4500, 45, 'USD'), variant('c', 1800, 1800, 'JPY')], 'ja-JP');
	assert.equal(page.price.innerHTML, '¥1,400<small class="dc-tax-inclusive">税込</small>');
	assert.equal(page.pick('c'), '¥1,800<small class="dc-tax-inclusive">税込</small>');
	assert.equal(page.pick('b').replace(/ /g, ' '), 'USD 45.00');
	assert.equal(page.pick('a'), '¥1,400<small class="dc-tax-inclusive">税込</small>');
});

test('an option the page does not know leaves the price as it was', () => {
	const page = open([variant('a', 4000, 40, 'USD'), variant('b', 4500, 45, 'USD')], 'en-US');
	const before = page.pick('b');
	assert.equal(page.pick('nope'), before);
});

test('a single-option page keeps the price the server drew', () => {
	const only = [variant('a', 1400, 1400, 'JPY')];
	assert.equal(open(only, 'ja-JP').price.innerHTML, ssrPrice(render(only, 'ja-JP')));
});

test('picking an option still shows its picture, and Add still puts that option in the basket', () => {
	const page = open([variant('a', 4000, 40, 'USD'), variant('b', 4500, 45, 'USD', { image_url: 'https://x/b.png' })], 'en-US', ['https://x/a.png']);
	page.pick('b');
	assert.equal(page.main.getAttribute('src'), 'https://x/b.png');
	page.add.fire('click');
	assert.equal(page.store.get('dc-square-shop-cart:g1'), '[["b",1]]');
});

// The price after picking an option is written out with the decimals the charge uses, never Intl's.
// [decimals, currencies]; a stored 500000 reads 500,000 / 5,000.00 / 500.000.
const DIGITS_TABLE = [
	[0, 'BIF CLP DJF GNF JPY KMF KRW MGA PYG RWF VND VUV XAF XOF XPF', '500,000', 500000],
	[3, 'BHD JOD KWD LYD OMR TND', '500.000', 500],
	[2, 'AFN ALL COP HUF IDR IQD IRR KPW LAK LBP MMK PKR SLL SOS SYP YER ISK UGX USD TWD', '5,000.00', 5000]
];
for (const [digits, list, want, major] of DIGITS_TABLE) {
	for (const code of list.split(' ')) {
		test(`${code}: the picked option reads in ${digits} decimals, from minor units and from a major amount alone`, () => {
			const amount = (s) => s.replace(/<small[\s\S]*$/, '').replace(/^\D+/, '');
			assert.equal(amount(open([variant('a', 100, 1, code), variant('b', 500000, undefined, code)], 'en-US').pick('b')), want);
			assert.equal(amount(open([variant('a', 100, 1, code), variant('b', undefined, major, code)], 'en-US').pick('b')), want);
		});
	}
}
