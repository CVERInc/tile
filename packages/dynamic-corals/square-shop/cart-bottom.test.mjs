// data-cart="bottom": what the bar at the bottom of the screen says, against a DOM double.
//
// The bar is a pointer to the cart panel, so the one thing it must never do is disagree with it.
// This drives the real renderCart and reads the nodes it built:
//   1. the bar's count and total are the panel's, and its pictures are the basket's lines, most
//      recently added first, at most five;
//   2. a row the catalog in hand does not confirm is in neither the count nor the total;
//   3. the order the bar shows never reaches the stored basket;
//   4. another tab's change redraws the bar;
//   5. data-cart="1" and "header" build no bar, and a second render of the same mount leaves one.
// Where the bar is on the screen, when it is shown and what moves are layout questions a double
// cannot answer: cart-bottom.smoke.mjs asks them of a real browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const SOURCE = readFileSync(join(here, 'square-shop.js'), 'utf8').replace(/\nexport \{[\s\S]*?\n\};?\s*$/, '\n');

const GUILD = 'g_bottom';
const CART_KEY = `dc-square-shop-cart:${GUILD}`;
const CATALOG = Array.from({ length: 7 }, (_, i) => ({
	variation_id: `V${i + 1}`, name: `Product ${i + 1}`, display_price: 10 + i, currency: 'USD', variants: [],
	image_url: i === 6 ? '' : `https://img.example/${i + 1}.png`
}));

function makeEl(tag) {
	const el = {
		tagName: String(tag).toUpperCase(), children: [], className: '', textContent: '', hidden: false,
		disabled: false, type: '', href: '', src: '', alt: '', isConnected: true, parentElement: null,
		_attrs: Object.create(null), _listeners: Object.create(null), _html: '', _props: Object.create(null), _qs: new Map(),
		appendChild(c) { c.parentElement = el; el.children.push(c); return c; },
		append(...cs) { for (const c of cs) el.appendChild(c); },
		remove() { const p = el.parentElement; if (p) p.children = p.children.filter((c) => c !== el); el.parentElement = null; },
		setAttribute(k, v) { el._attrs[k] = String(v); },
		getAttribute(k) { return k in el._attrs ? el._attrs[k] : null; },
		removeAttribute(k) { delete el._attrs[k]; },
		addEventListener(type, fn) { (el._listeners[type] = el._listeners[type] || []).push(fn); },
		// innerHTML is not parsed here, so the one node the coral looks up inside a card (its body, to
		// hang the Add button on) is made on demand, as in cart-cross-tab.test.mjs. The card's picture
		// is NOT: there is no element to find, and the coral must take that as "nothing flies".
		querySelector(sel) {
			if (/-img$/.test(sel)) return null;
			if (!el._qs.has(sel)) { const child = makeEl('div'); child.className = String(sel).replace(/^\./, ''); el.appendChild(child); el._qs.set(sel, child); }
			return el._qs.get(sel);
		},
		querySelectorAll() { return []; },
		focus() {}, scrollIntoView() {}
	};
	el.style = { setProperty(k, v) { el._props[k] = v; } };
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

function loadShop(initial, cartAttr = 'bottom') {
	const store = new Map(Object.entries(initial || {}));
	const winListeners = Object.create(null);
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
		dispatchEvent() { return true; },
		addEventListener(type, fn) { (winListeners[type] = winListeners[type] || []).push(fn); },
		removeEventListener(type, fn) { winListeners[type] = (winListeners[type] || []).filter((f) => f !== fn); },
		matchMedia: () => ({ matches: false, addEventListener() {} })
	};
	const api = new Function('document', 'window', 'crypto', 'fetch', 'CustomEvent',
		SOURCE + '\nreturn { renderCart, readLabels, withVariantSummary };'
	)(document, window, globalThis.crypto, async () => ({ ok: true, status: 200, json: async () => ({}) }), globalThis.CustomEvent);

	const root = makeEl('div');
	root.setAttribute('data-dynamic-coral', 'square-shop');
	if (cartAttr !== null) root.setAttribute('data-cart', cartAttr);
	body.appendChild(root);
	const render = () => api.renderCart(root, CATALOG.map(api.withVariantSummary), 'https://api.test', GUILD,
		api.readLabels(root), false, '/shop', new Map());
	render();

	const one = (cls) => byClass(body, cls)[0];
	const press = (el) => { for (const fn of el._listeners.click || []) fn(); };
	const card = (name) => byClass(root, 'dc-square-shop-card').find((c) => c.innerHTML.includes(`>${name}<`));
	return {
		root, body, store, render, press,
		bars: () => byClass(body, 'dc-square-shop-bottom'),
		count: () => one('dc-square-shop-bottom-count').textContent,
		total: () => one('dc-square-shop-bottom-total').textContent,
		panelTotal: () => one('dc-square-shop-cart-total').textContent,
		// The pictures are written as markup (innerHTML), which this double keeps as text.
		pictures: () => [...one('dc-square-shop-bottom-thumbs').innerHTML.matchAll(/<img class="dc-square-shop-bottom-thumb" src="([^"]*)"/g)].map((m) => m[1]),
		shown: () => one('dc-square-shop-bottom').classList.contains('dc-square-shop-bottom--on'),
		add: (name) => press(byClass(card(name), 'dc-square-shop-buy')[0]),
		plus: (name) => press(byClass(card(name), 'dc-square-shop-step')[1]),
		minus: (name) => press(byClass(card(name), 'dc-square-shop-step')[0]),
		stored: () => JSON.parse(store.get(CART_KEY) || 'null'),
		otherTabWrites(value) {
			store.set(CART_KEY, value);
			for (const fn of winListeners.storage || []) fn({ key: CART_KEY, newValue: value, storageArea: localStorage });
		}
	};
}

const pic = (n) => `https://img.example/${n}.png`;

test('an empty basket: one bar, not shown, saying nothing is in it', () => {
	const t = loadShop();
	assert.equal(t.bars().length, 1);
	assert.equal(t.shown(), false);
	assert.equal(t.count(), '0');
	assert.deepEqual(t.pictures(), []);
	assert.equal(t.total(), t.panelTotal());
});

test('the bar says what the panel says, and shows the lines newest first', () => {
	const t = loadShop();
	t.add('Product 1');
	t.add('Product 3');
	assert.equal(t.shown(), true);
	assert.equal(t.count(), '2');
	assert.equal(t.total(), t.panelTotal());
	assert.match(t.total(), /22\.00/);
	assert.deepEqual(t.pictures(), [pic(3), pic(1)]);
	t.plus('Product 1');
	assert.equal(t.count(), '3');
	assert.match(t.total(), /32\.00/);
	assert.equal(t.total(), t.panelTotal());
	assert.deepEqual(t.pictures(), [pic(1), pic(3)], 'the line touched last comes first');
	t.minus('Product 1');
	assert.deepEqual(t.pictures(), [pic(1), pic(3)], 'taking one off is not "most recently added"');
	assert.equal(t.count(), '2');
});

test('the order the bar shows never reaches the stored basket', () => {
	const t = loadShop();
	t.add('Product 1');
	t.add('Product 3');
	t.plus('Product 1');
	assert.deepEqual(t.stored(), [['V1', 2], ['V3', 1]]);
});

test('a stored basket is shown on load, its last line first; at most five pictures; a line with no picture has none', () => {
	const t = loadShop({ [CART_KEY]: JSON.stringify([['V1', 1], ['V2', 2], ['V3', 1], ['V4', 1], ['V5', 1], ['V6', 1], ['V7', 1]]) });
	assert.equal(t.shown(), true);
	assert.equal(t.count(), '8');
	assert.equal(t.total(), t.panelTotal());
	assert.deepEqual(t.pictures(), [pic(6), pic(5), pic(4), pic(3), pic(2)], 'V7 has no picture; five of the remaining six are shown');
});

test('a row the catalog does not confirm is in neither the count nor the total', () => {
	const t = loadShop({ [CART_KEY]: JSON.stringify([['V1', 1], ['GONE', 4]]) });
	assert.equal(t.count(), '1');
	assert.match(t.total(), /10\.00/);
	assert.equal(t.total(), t.panelTotal());
	assert.deepEqual(t.stored(), [['V1', 1], ['GONE', 4]], 'and the row is still the shopper\'s');
});

test('emptying the basket hides the bar', () => {
	const t = loadShop();
	t.add('Product 2');
	assert.equal(t.shown(), true);
	t.minus('Product 2');
	assert.equal(t.shown(), false);
	assert.equal(t.count(), '0');
	assert.deepEqual(t.pictures(), []);
});

test('another tab changing the basket redraws the bar', () => {
	const t = loadShop({ [CART_KEY]: JSON.stringify([['V1', 2], ['V2', 1]]) });
	assert.equal(t.count(), '3');
	t.otherTabWrites(JSON.stringify([['V2', 1]]));
	assert.equal(t.count(), '1');
	assert.deepEqual(t.pictures(), [pic(2)]);
	assert.equal(t.total(), t.panelTotal());
});

test('the panel is the same node in the same layout, full width under the grid, and can take focus', () => {
	const t = loadShop();
	const layout = byClass(t.root, 'dc-square-shop-layout')[0];
	assert.ok(layout.classList.contains('dc-square-shop-layout--bottom-cart'));
	assert.ok(!layout.classList.contains('dc-square-shop-layout--hosted-cart'));
	const panel = byClass(layout, 'dc-square-shop-cart')[0];
	assert.equal(panel.parentElement, layout);
	assert.equal(panel.getAttribute('tabindex'), '-1');
});

test('🔴 CONTROL: data-cart="1" and "header" build no bar, mark no bottom layout and leave the panel as it was', () => {
	for (const mode of ['1', 'header']) {
		const t = loadShop({ [CART_KEY]: JSON.stringify([['V1', 1]]) }, mode);
		t.add('Product 2');
		assert.equal(t.bars().length, 0, `data-cart="${mode}" built a bar`);
		assert.deepEqual(t.body.children, [t.root], `data-cart="${mode}" added something to <body>`);
		const layout = byClass(t.root, 'dc-square-shop-layout')[0];
		assert.ok(!layout.classList.contains('dc-square-shop-layout--bottom-cart'));
		assert.equal(byClass(layout, 'dc-square-shop-cart')[0].getAttribute('tabindex'), null);
		assert.deepEqual(t.stored(), [['V1', 1], ['V2', 1]]);
	}
});

test('rendering the same mount again leaves one bar; changing the mode takes it away', () => {
	const t = loadShop();
	t.add('Product 1');
	t.render();
	assert.equal(t.bars().length, 1);
	assert.equal(t.count(), '1');
	t.root.setAttribute('data-cart', '1');
	t.render();
	assert.equal(t.bars().length, 0);
});

test('the installed-app bar height this stylesheet stands above is the dock\'s own', () => {
	const dock = readFileSync(join(here, '..', 'shared', 'dock.mjs'), 'utf8');
	assert.match(dock, /--dc-dock-bar-size:3\.5rem/, 'the dock moved its bar height: move --_dc-bar in square-shop.js with it');
	assert.match(SOURCE, /html\[data-dc-dock-bar\] \.\$\{PREFIX\}-bottom \{ --_dc-bar: 3\.5rem; \}/);
});
