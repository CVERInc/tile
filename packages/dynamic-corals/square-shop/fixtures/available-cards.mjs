// For ../available-cards-identity.test.mjs: what the shop grid draws for items that CAN be bought,
// taken the same way from any pair of source files, so one pair can be compared with another.
//
// `availableCards({ renderShopGrid, squareShopSource })` draws the fixture catalog below through the
// edge renderer (product-page-core.js#renderShopGrid) and through the browser script (square-shop.js,
// run as it ships against a small DOM double), and hands back every string it produced, by name.
// Nothing is trimmed, normalised or left out of a string once it is taken.
//
// The catalog is the whole table of AVAILABLE items:
//   { one variation, two variations } x { product link, no product link } x { `available: true`, no `available` field }
// Each is drawn in instant mode and in cart mode.
//
// Never shipped.

export const PREFIX = 'dc-square-shop';
export const GUILD = 'site_01AAAAAAAAAAAAAAAAAAAAAAAA';
export const CART_KEY = `${PREFIX}-cart:${GUILD}`;

const variation = (id, price, flag) => ({ id, title: `Design ${id}`, price_minor: price * 100, currency: 'USD', display_price: price, ...flag });
const item = (id, name, variants) => ({
	id: `ITEM-${id}`, slug: id.toLowerCase(), name, title: name, variation_id: variants[0].id,
	price_minor: variants[0].price_minor, display_price: variants[0].display_price, currency: 'USD',
	image_url: `https://items.example/${id.toLowerCase()}.jpeg`, variants
});
const YES = { available: true };
const ABSENT = {};

// [what it is, the item]. Every one of these can be bought.
export const AVAILABLE_ITEMS = [
	['one variation, available: true', item('S-YES', 'Single, flagged', [variation('S-YES-1', 5, YES)])],
	['one variation, no available field', item('S-OLD', 'Single, unflagged', [variation('S-OLD-1', 6, ABSENT)])],
	['two variations, available: true', item('M-YES', 'Pair, flagged', [variation('M-YES-1', 7, YES), variation('M-YES-2', 9, YES)])],
	['two variations, no available field', item('M-OLD', 'Pair, unflagged', [variation('M-OLD-1', 8, ABSENT), variation('M-OLD-2', 12, ABSENT)])]
];
export const LINKS = { 'product link': '/shop', 'no product link': '' };
export const MODES = { instant: '', cart: '1' };

// ── the smallest DOM the widget runs on (same shape as ../cart-variant-collapse.test.mjs) ──
function makeEl(tag) {
	const el = {
		tagName: String(tag).toUpperCase(), children: [], className: '', textContent: '', disabled: false, type: '', href: '',
		_attrs: Object.create(null), _listeners: Object.create(null), _qs: new Map(), _html: '',
		appendChild(c) { c.parentElement = el; el.children.push(c); return c; },
		append(...cs) { for (const c of cs) { c.parentElement = el; el.children.push(c); } },
		setAttribute(k, v) { el._attrs[k] = String(v); },
		getAttribute(k) { return k in el._attrs ? el._attrs[k] : null; },
		removeAttribute(k) { delete el._attrs[k]; },
		addEventListener(type, fn) { (el._listeners[type] = el._listeners[type] || []).push(fn); },
		querySelector(sel) {
			if (!el._qs.has(sel)) {
				const child = makeEl('div');
				child.className = String(sel).replace(/^\./, '');
				child.parentElement = el;
				el.children.push(child);
				el._qs.set(sel, child);
			}
			return el._qs.get(sel);
		},
		querySelectorAll() { return []; }
	};
	el.classList = {
		add(c) { const s = String(el.className).split(/\s+/).filter(Boolean); if (s.indexOf(c) < 0) s.push(c); el.className = s.join(' '); },
		remove(c) { el.className = String(el.className).split(/\s+/).filter((x) => x && x !== c).join(' '); },
		contains(c) { return String(el.className).split(/\s+/).indexOf(c) >= 0; }
	};
	Object.defineProperty(el, 'innerHTML', {
		get() { return el._html; },
		set(v) { el._html = String(v); el.children = []; el._qs = new Map(); }
	});
	return el;
}
const walk = (el, out = []) => { out.push(el); for (const c of el.children) walk(c, out); return out; };
const flush = () => new Promise((r) => setTimeout(r, 0));

// Everything the script left on one element and under it: its tag, every property and attribute it
// set, the markup it assigned, its text, and the same for each node it appended, in order.
function dump(el) {
	const attrs = Object.keys(el._attrs).map((k) => ` ${k}=${JSON.stringify(el._attrs[k])}`).join('');
	const props = ['className', 'type', 'href'].map((k) => (el[k] ? ` ${k}=${JSON.stringify(String(el[k]))}` : '')).join('');
	return `<${el.tagName}${props}${el.disabled ? ' disabled' : ''}${attrs}>`
		+ (el._html ? `[markup]${el._html}[/markup]` : '')
		+ (el.textContent ? `[text]${el.textContent}[/text]` : '')
		+ el.children.map(dump).join('')
		+ `</${el.tagName}>`;
}

const unescAttr = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
export const cardChunks = (gridHtml) => gridHtml.split(/(?=<(?:a|div) class="dc-square-shop-card)/).slice(1);

// The served grid as square-shop.js#itemsFromSsr reads it: each card's own attributes, name and picture.
function servedGrid(gridHtml) {
	const cards = cardChunks(gridHtml).map((html) => {
		const open = html.slice(0, html.indexOf('>'));
		const name = { textContent: unescAttr(html.match(/dc-square-shop-name">([^<]*)</)[1]) };
		const img = { getAttribute: () => unescAttr((html.match(/dc-square-shop-img" src="([^"]*)"/) || [])[1] || '') };
		return {
			getAttribute: (k) => { const m = open.match(new RegExp(` ${k}="([^"]*)"`)); return m ? unescAttr(m[1]) : null; },
			querySelector: (sel) => (sel.endsWith('-name') ? name : img)
		};
	});
	return { querySelectorAll: () => cards };
}

// Run square-shop.js as it ships and mount it once: on a catalog it fetches, or on a served grid.
async function openShop(squareShopSource, { cart, detailBase, catalog, ssr }) {
	const source = squareShopSource.replace(/\nexport \{[\s\S]*?\n\};?\s*$/, '\n');
	const store = new Map();
	const posts = [];
	let catalogReads = 0;
	const document = {
		readyState: 'complete', head: makeEl('head'), body: makeEl('body'),
		createElement: (t) => makeEl(t), querySelectorAll: () => [], addEventListener: () => {}
	};
	const window = {
		location: { href: 'https://shop.example/shop', origin: 'https://shop.example', pathname: '/shop' },
		history: { replaceState() {} },
		localStorage: {
			getItem: (k) => (store.has(k) ? store.get(k) : null),
			setItem: (k, v) => { store.set(k, String(v)); },
			removeItem: (k) => { store.delete(k); }
		},
		dispatchEvent: () => true
	};
	// A catalog read is answered with the fixture catalog; a checkout POST is recorded and refused.
	const fetchImpl = async (url, init) => {
		if (!init || !init.body) {
			catalogReads++;
			if (!catalog) throw new Error('this page was not expected to read the catalog');
			return { ok: true, status: 200, json: async () => ({ connected: true, items: catalog }) };
		}
		posts.push({ url: String(url), body: JSON.parse(init.body) });
		return { ok: false, status: 500, json: async () => ({ error: 'nope' }) };
	};
	let refs = 0;
	const crypto = { randomUUID: () => `ref-${++refs}` }; // the checkout reference, made repeatable
	const { mount } = new Function('document', 'window', 'crypto', 'fetch', 'CustomEvent', source + '\nreturn { mount };')(
		document, window, crypto, fetchImpl, globalThis.CustomEvent);
	const host = makeEl('div');
	const attrs = {
		'data-guild-id': GUILD, 'data-api-base': 'https://api.test', 'data-locale': 'en-US',
		...(detailBase ? { 'data-detail-base': detailBase } : {}), ...(cart ? { 'data-cart': cart } : {})
	};
	for (const [k, v] of Object.entries(attrs)) host.setAttribute(k, v);
	const invent = host.querySelector;
	const grid = ssr ? servedGrid(ssr) : null;
	host.querySelector = (sel) => (sel === `.${PREFIX}-grid[data-ssr]` ? grid : invent(sel));
	await mount(host); await flush();
	const cards = walk(host).filter((e) => String(e.className).split(/\s+/).includes(`${PREFIX}-card`));
	return { cards, posts, store, catalogReads: () => catalogReads };
}

// What a press on a card's live control does: the request it sends and the basket it leaves.
async function press(squareShopSource, options, index) {
	const shop = await openShop(squareShopSource, options);
	const live = walk(shop.cards[index]).filter((e) => e.tagName === 'BUTTON' && !e.disabled);
	if (!live.length) return 'no live control';
	for (const fn of live[0]._listeners.click || []) fn();
	await flush();
	return JSON.stringify({ control: live[0].textContent, of: live.length, posts: shop.posts, basket: shop.store.get(CART_KEY) || null });
}

/**
 * @param sources { renderShopGrid, squareShopSource } — one version's renderer and browser script
 * @returns { [name]: string } — every string drawn, by "<mode> grid, <link>: <what>"
 */
export async function availableCards({ renderShopGrid, squareShopSource }) {
	const items = AVAILABLE_ITEMS.map(([, it]) => it);
	const out = {};
	for (const [mode, cart] of Object.entries(MODES)) {
		for (const [link, detailBase] of Object.entries(LINKS)) {
			const at = `${mode} grid, ${link}`;
			// The call the site worker makes for a mount that names no labels of its own.
			const served = renderShopGrid(structuredClone(items), {
				cart: !!cart, detailBase, locale: 'en-US', labels: { add: '', buy: '', subscribe: '', soldOut: '' }
			}).gridHtml;
			out[`${at}: the served HTML, whole`] = served;
			const fetched = await openShop(squareShopSource, { cart, detailBase, catalog: structuredClone(items) });
			const hydrated = await openShop(squareShopSource, { cart, detailBase, ssr: served });
			out[`${at}: cards in the fetched grid`] = String(fetched.cards.length);
			out[`${at}: cards in the hydrated grid`] = String(hydrated.cards.length);
			out[`${at}: catalog reads while hydrating`] = String(hydrated.catalogReads());
			for (const [n, [what]] of AVAILABLE_ITEMS.entries()) {
				out[`${at}, ${what}: the fetched card`] = fetched.cards[n] ? dump(fetched.cards[n]) : 'no card';
				out[`${at}, ${what}: the hydrated card`] = hydrated.cards[n] ? dump(hydrated.cards[n]) : 'no card';
				out[`${at}, ${what}: a press on the fetched card`] = await press(squareShopSource, { cart, detailBase, catalog: structuredClone(items) }, n);
				out[`${at}, ${what}: a press on the hydrated card`] = await press(squareShopSource, { cart, detailBase, ssr: served }, n);
			}
		}
	}
	return out;
}
