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
const render = (variants, locale, images = [], currency) =>
	renderProductPage({ title: 'T', slug: 't', images, variants, ...(currency ? { currency } : {}) }, { guildId: 'g1', shopPath: '/shop', locale, labels: {} }).bodyHtml;
const ssrPrice = (html) => html.match(/<p class="dc-pp-price" data-dc-price>([\s\S]*?)<\/p>/)[1];

/** Open the page: the server's markup for the parts the script reads, then the script itself. */
function open(variants, locale, images = [], restored, currency, beforeScript) {
	const html = render(variants, locale, images, currency);
	if (beforeScript) beforeScript();
	const price = new El('p');
	price.innerHTML = ssrPrice(html);
	const select = html.includes('<select data-dc-variant') ? new El('select') : null;
	if (select) {
		// The option the server marked `selected`; a reload may leave the control on another one.
		const drawnOn = { value: html.match(/<option value="([^"]*)" selected/)[1] };
		select.value = restored || drawnOn.value;
		select.querySelector = (sel) => { if (sel !== 'option[selected]') throw new Error('unexpected selector ' + sel); return drawnOn; };
	}
	const main = images.length ? new El('img', { src: images[0] }) : null;
	if (main) { main.complete = true; main.naturalWidth = 1; }
	const add = new El('button');
	const [, off, word] = html.match(/data-dc-add (disabled)?>([^<]*)</);
	add.disabled = !!off; add.textContent = word;
	const timers = [];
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
		document, localStorage, { dispatchEvent() {} }, class {}, (fn) => timers.push(fn), (id) => { if (id) timers[id - 1] = null; });
	return { price, main, add, select, store, html, elapse() { for (const fn of timers.splice(0)) if (fn) fn(); }, pick(id) { select.value = id; select.fire('change'); return price.innerHTML; } };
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

// ── sold out ──
const KEY = 'dc-square-shop-cart:g1';
const gone = (id) => variant(id, 4000, 40, 'USD', { available: false });
const here = (id, extra) => variant(id, 4500, 45, 'USD', extra);
const button = (page) => [page.add.textContent, page.add.disabled];

test('the page opens on the first available option, ready to add it', () => {
	const page = open([gone('a'), here('b')], 'en-US');
	assert.equal(page.select.value, 'b');
	assert.deepEqual(button(page), ['Add to cart', false]);
	page.add.fire('click');
	assert.equal(page.store.get(KEY), '[["b",1]]');
});

test('an unavailable option disables Add until an available one is picked', () => {
	const page = open([here('a'), gone('b')], 'en-US');
	page.pick('b');
	assert.deepEqual(button(page), ['Sold out', true]);
	page.pick('a');
	assert.deepEqual(button(page), ['Add to cart', false]);
});

test('an option the browser restored on reload is checked at once, in the shop language', () => {
	for (const [locale, word] of [['en-US', 'Sold out'], ['ja-JP', '売り切れ'], ['zh-TW', '已售完'], ['zh-CN', '已售罄'], ['ko-KR', '품절']]) {
		assert.deepEqual(button(open([here('a'), gone('b')], locale, [], 'b')), [word, true]);
	}
});

test('an option the browser restored on reload shows its own price, and Add adds that option', () => {
	const a = variant('a', 4000, 40, 'USD'), b = variant('b', 4500, 45, 'USD');
	const page = open([a, b], 'en-US', [], 'b');
	assert.ok(ssrPrice(render([a, b], 'en-US')).includes('40.00'), 'the server drew the first option');
	assert.equal(page.price.innerHTML, ssrPrice(render([b, a], 'en-US')), 'the restored option, as the server draws that option');
	assert.ok(page.price.innerHTML.includes('45.00'), page.price.innerHTML);
	page.add.fire('click');
	assert.equal(page.store.get(KEY), '[["b",1]]');
});

test('a restored yen option carries one tax label; a restored sold-out option shows its own price beside Sold out', () => {
	const yen = open([variant('a', 1400, 1400, 'JPY'), variant('b', 1800, 1800, 'JPY')], 'ja-JP', [], 'b');
	assert.equal(yen.price.innerHTML, '¥1,800<small class="dc-tax-inclusive">税込</small>');
	const out = open([here('a'), gone('b')], 'en-US', [], 'b');
	assert.ok(out.price.innerHTML.includes('40.00') && !out.price.innerHTML.includes('45.00'), out.price.innerHTML);
	assert.deepEqual(button(out), ['Sold out', true]);
});

test('options in two currencies: the page opens on the first that can be bought, and each price stays in its own', () => {
	const options = [variant('a', 1500, 1500, 'JPY', { available: false }), variant('b', 1000, 10, 'USD')];
	const page = open(options, 'en-US');
	assert.equal(page.select.value, 'b');
	assert.equal(page.price.textContent.replace(/\u00a0/g, ' '), 'USD 10.00');
	const restored = open(options, 'en-US', [], 'a');
	assert.equal(restored.price.innerHTML.replace(/\u00a0/g, ' '), 'JPY 1,500<small class="dc-tax-inclusive">incl. tax</small>');
	assert.deepEqual(button(restored), ['Sold out', true]);
});

test('an option without a price shows no amount and no tax word, picked or restored on reload', () => {
	for (const missing of [undefined, null, '']) {
		const options = [variant('a', 1500, 1500, 'JPY'), variant('b', missing, missing, 'JPY')];
		assert.equal(open(options, 'ja-JP', [], 'b').price.innerHTML, '', String(missing));
		const page = open(options, 'ja-JP');
		assert.equal(page.pick('b'), '', String(missing));
		assert.equal(page.pick('a'), '¥1,500<small class="dc-tax-inclusive">税込</small>', 'and the price is back with the priced option');
	}
	const free = [variant('a', 1500, 1500, 'JPY'), variant('b', 0, 0, 'JPY')];
	assert.equal(open(free, 'ja-JP', [], 'b').price.innerHTML, '¥0<small class="dc-tax-inclusive">税込</small>', 'zero is a price');
});

test('the option the page was drawn on keeps the price the server wrote', () => {
	// A currency the server and the script spell differently, so a rewrite on load would show.
	const points = [variant('a', 100, 1, 'points'), variant('b', 200, 2, 'points')];
	assert.equal(open(points, 'en-US').price.innerHTML, ssrPrice(render(points, 'en-US')));
	assert.equal(open(points, 'en-US', [], 'a').price.innerHTML, ssrPrice(render(points, 'en-US')), 'restored to the very option it was drawn on');
	// The page was drawn on its second option (the first is sold out), and the reload left it there.
	const second = [gone('a'), variant('b', 200, 2, 'points')];
	assert.equal(open(second, 'en-US').price.innerHTML, ssrPrice(render(second, 'en-US')));
	// An option this page does not know leaves the price alone too.
	assert.equal(open(points, 'en-US', [], 'nope').price.innerHTML, ssrPrice(render(points, 'en-US')));
});

test('Add re-checks the option: a re-enabled button puts nothing in the basket', () => {
	for (const page of [open([gone('a')], 'en-US'), open([here('a'), gone('b')], 'en-US', [], 'b')]) {
		page.add.disabled = false; page.add.textContent = 'Add to cart';
		page.add.fire('click');
		assert.equal(page.store.has(KEY), false);
		assert.deepEqual(button(page), ['Sold out', true]);
	}
});

test('an absent `available` is available, on the page and in its script', () => {
	const page = open([here('a', { available: undefined }), here('b', { available: undefined })], 'en-US');
	page.pick('b');
	assert.deepEqual(button(page), ['Add to cart', false]);
	page.add.fire('click');
	assert.equal(page.store.get(KEY), '[["b",1]]');
});

test('the "added" note does not bring Add back on an unavailable option', () => {
	const page = open([here('a'), gone('b')], 'en-US');
	page.add.fire('click');
	assert.deepEqual(button(page), ['Added ✓', true]);
	page.pick('b');
	page.elapse();
	assert.deepEqual(button(page), ['Sold out', true]);
	page.pick('a');
	page.add.fire('click');
	page.elapse();
	assert.deepEqual(button(page), ['Add to cart', false], 'and it still ends on its own');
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

// ── #490, closing review ─────────────────────────────────────────────────────────────────────────

// tile#444: an option in a code the runtime does not list is not sold. The page's own script decides
// it again on load and on every pick, so a served Add that is disabled does not come live on load.
test('Add stays disabled on load, after a pick and after a press for an option in an unlisted code', () => {
	const page = open([variant('a', 100, 1, 'ZZZ'), variant('b', 200, 2, 'ZZZ')], 'en-US');
	assert.match(page.html, /data-dc-add disabled>/, 'served disabled');
	assert.equal(page.add.disabled, true, 'still disabled once the page script has run');
	page.pick('b');
	assert.equal(page.add.disabled, true, 'after a pick');
	page.add.fire('click');
	page.elapse();
	assert.equal(page.add.disabled, true, 'after a press');
	assert.equal(page.store.size, 0, 'nothing went into the basket');
	assert.notEqual(page.add.textContent, 'Sold out', 'it is not sold out, it is not sold here');
});

test('Add for a listed code is live on load and after a pick, as before', () => {
	const page = open([variant('a', 100, 1, 'USD'), variant('b', 200, 2, 'USD')], 'en-US');
	assert.equal(page.add.disabled, false);
	page.pick('b');
	assert.equal(page.add.disabled, false);
	page.add.fire('click');
	assert.equal(page.store.size, 1, 'the press adds to the basket');
});

// The worker drew the page, so its runtime decided; a browser that does not list the code decides
// again for itself: no price after a pick, and no Add on load.
test('a browser that does not list a code the worker listed shuts Add on load and shows no guessed price', () => {
	const real = Intl.supportedValuesOf;
	try {
		const page = open([variant('a', 100, 1, 'USD'), variant('b', 200, 2, 'USD')], 'en-US', [], undefined, undefined, () => {
			Intl.supportedValuesOf = (k) => real.call(Intl, k).filter((c) => c !== 'USD');
		});
		assert.doesNotMatch(page.html, /data-dc-add disabled>/, 'the worker served a live Add');
		assert.equal(page.add.disabled, true, 'the browser shut it on load');
		assert.equal(page.pick('b'), '', 'no scaled minor amount: the worker sent no display amount for a code it lists');
		assert.equal(page.add.disabled, true);
	} finally {
		Intl.supportedValuesOf = real;
	}
});

// Options with no currency of their own take the product's, in the page's option data too, for every
// code: a JPY product used to open at JPY 1,200 and read USD 15.00 after an option change.
test('an option with no currency of its own keeps the product\'s currency after a pick', () => {
	const page = open([variant('a', 1200, 1200, undefined), variant('b', 1500, 1500, undefined)], 'en-US', [], undefined, 'JPY');
	assert.match(ssrPrice(page.html).replace(/\u00a0/g, ' '), /^JPY 1,200/);
	assert.match(page.pick('b').replace(/\u00a0/g, ' '), /^JPY 1,500/);
});

// #490, last review, point 1: a browser without Intl.supportedValuesOf cannot tell ZZZ from a real
// code. The worker's refusal stands: Add stays shut, the price is the display amount, not 1500 minor
// units read as ZZZ 15.00, and a press stores nothing. A code Intl rejects (points, "USD ") is refused
// by the browser on its own too.
test('without the list API the worker\'s refusal stands, and a code Intl rejects is refused', () => {
	const real = Intl.supportedValuesOf;
	try {
		for (const code of ['ZZZ', 'points', 'USD ']) {
			const page = open([variant('a', 1500, 15, code), variant('b', 2500, 25, code)], 'en-US', [], undefined, undefined, () => { delete Intl.supportedValuesOf; });
			assert.equal(typeof Intl.supportedValuesOf, 'undefined', 'precondition');
			assert.match(page.html, /data-dc-add disabled>/, code + ': served disabled');
			assert.equal(page.add.disabled, true, code + ': still shut once the script ran');
			assert.equal(page.pick('b'), String('25 ' + code).trim(), code + ': the display amount, not a scaled minor amount');
			assert.equal(page.add.disabled, true, code + ': after a pick');
			page.add.fire('click');
			assert.equal(page.store.size, 0, code + ': nothing stored');
			Intl.supportedValuesOf = real;
		}
		const usd = open([variant('a', 1500, 15, 'USD'), variant('b', 2500, 25, 'USD')], 'en-US', [], undefined, undefined, () => { delete Intl.supportedValuesOf; });
		assert.equal(usd.add.disabled, false, 'a real code without the list API is still sold');
		usd.add.fire('click');
		assert.equal(usd.store.size, 1);
	} finally {
		Intl.supportedValuesOf = real;
	}
});
