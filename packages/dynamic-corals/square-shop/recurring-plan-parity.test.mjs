// The two Subscribe buttons, square-shop.js on the shop page and the script product-page-core.js
// prints on a product page, are copies of one behaviour. This file holds them together: the same
// words in every language, and ONE purchase ref per browser and price, whichever of the two
// buttons and whichever tab is pressed.
//
// Each "tab" below runs the real source with its own window over a localStorage the tabs share.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { planCopy, renderProductPage } from './product-page-core.js';
import { localeDictionary } from './square-shop.js';

const here = dirname(fileURLToPath(import.meta.url));
const CORAL = readFileSync(join(here, 'square-shop.js'), 'utf8').replace(/\nexport \{[\s\S]*?\n\};?\s*$/, '\n');

const API = 'https://api.test';
const PAY_URL = 'https://pay.test/x';
const HOUR = 60 * 60 * 1000;
const SHOP = { guildId: 'g1', siteId: 's1', apiBase: API, priceId: 'price_month', locale: 'en-US' };
const ENTRY = 'dc-square-shop-subscribe:price_month';

const OK = { status: 200, body: { attempt_id: 'a', url: PAY_URL } };
const COMPLETED = { status: 409, body: { error: 'x', code: 'already_completed' } };
const EXPIRED = { status: 409, body: { error: 'x', code: 'checkout_expired' } };

function makeStore(seed = {}) {
	const map = new Map(Object.entries(seed));
	return {
		map,
		getItem: (k) => (map.has(k) ? map.get(k) : null),
		setItem: (k, v) => { map.set(k, String(v)); },
		removeItem: (k) => { map.delete(k); },
		key: (i) => [...map.keys()][i] ?? null,
		get length() { return map.size; }
	};
}
const REFUSED_STORE = {
	getItem() { throw new Error('denied'); },
	setItem() { throw new Error('denied'); },
	removeItem() { throw new Error('denied'); }
};
const entryRef = (store) => (store.map.has(ENTRY) ? JSON.parse(store.map.get(ENTRY)).ref : null);

// `answer(ref, n)` answers the n-th request of the tab. An Error is a lost response.
function fetchFor(posts, answer, apiBase) {
	return async (url, init) => {
		assert.equal(url, `${apiBase}/api/v2/shop/subscribe`);
		const body = JSON.parse(init.body);
		posts.push(body);
		const r = await answer(body.client_request_ref, posts.length);
		if (r instanceof Error) throw r;
		return { ok: r.status === 200, status: r.status, json: async () => r.body };
	};
}
const refsOf = (tab) => tab.posts.map((p) => p.client_request_ref);

function shopTab({ store, answer = () => OK, shop = {} }) {
	const cfg = { ...SHOP, ...shop };
	const posts = [];
	const el = () => ({
		className: '', textContent: '', hidden: false, children: [], disabled: false,
		classList: { add() {}, remove() {} },
		setAttribute() {}, removeAttribute() {},
		appendChild(c) { this.children.push(c); return c; },
		querySelector(sel) { return this.children.find((c) => '.' + c.className === sel) || null; }
	});
	const document = { readyState: 'loading', addEventListener() {}, querySelectorAll: () => [], createElement: el, documentElement: { lang: '' } };
	const window = { location: { href: 'https://shop.example/shop', origin: 'https://shop.example', pathname: '/shop' }, localStorage: store };
	const { startSubscribe } = new Function('document', 'window', 'crypto', 'fetch',
		CORAL + '\nreturn { startSubscribe };')(document, window, globalThis.crypto, fetchFor(posts, answer, cfg.apiBase));
	const surface = el();
	const button = { ...el(), textContent: 'Subscribe', parentElement: surface };
	const refs = new Map();
	return {
		posts, button, window,
		message: () => (surface.children[0] && !surface.children[0].hidden ? surface.children[0].textContent : ''),
		press: () => startSubscribe(cfg.apiBase, cfg.guildId, cfg.priceId, button, refs, localeDictionary(cfg.locale), cfg.siteId, '/shop')
	};
}

function subscribeScript(locale) {
	const page = renderProductPage(
		{ variation_id: 'V1', product_id: 'prod_a', slug: 'tee', name: 'Tee', title: 'Tee', display_price: 5, currency: 'USD', variants: [{ id: 'V1', title: 'Regular', price_minor: 500, currency: 'USD', display_price: 5, available: true }] },
		{ guildId: 'g1', siteId: 's1', apiBase: API, shopPath: '/shop', locale, recurringPlans: [{ product_id: 'prod_a', name: 'Friends', prices: [{ id: 'price_month', amount_minor: 500, currency: 'USD', display_price: 5, interval: 'month', interval_count: 1 }] }] });
	const found = [...page.bodyHtml.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)].map((m) => m[1]).filter((s) => s.includes('/api/v2/shop/subscribe'));
	assert.equal(found.length, 1);
	return found[0];
}

function productTab({ store, answer = () => OK, shop = {} }) {
	const cfg = { ...SHOP, ...shop };
	const posts = [];
	const msg = { textContent: '', hidden: true };
	const row = { getAttribute: () => cfg.priceId, querySelector: () => msg };
	const button = { disabled: false, textContent: 'Subscribe', closest: () => row, setAttribute() {}, removeAttribute() {}, addEventListener(_t, f) { this.click = f; } };
	const attrs = { 'data-guild-id': cfg.guildId, 'data-site-id': cfg.siteId, 'data-shop-path': '/shop', 'data-api-base': cfg.apiBase };
	const root = { getAttribute: (k) => attrs[k] || null, querySelectorAll: () => [button] };
	const window = { location: { href: 'https://shop.example/shop/tee', origin: 'https://shop.example' } };
	new Function('document', 'window', 'fetch', 'crypto', 'localStorage', subscribeScript(cfg.locale))(
		{ querySelector: () => root }, window, fetchFor(posts, answer, cfg.apiBase), globalThis.crypto, store);
	return { posts, button, window, message: () => (msg.hidden ? '' : msg.textContent), press: () => button.click() };
}

const BUTTONS = [['the shop page', shopTab], ['the product page', productTab]];
const PAIRS = BUTTONS.flatMap(([a, A]) => BUTTONS.map(([b, B]) => [`${a} and ${b}`, A, B]));

// ── words ───────────────────────────────────────────────────────────────────
test('both copies say the same sentence for a subscription this browser already bought, in every language', () => {
	const said = new Set();
	for (const locale of ['en-US', 'ja-JP', 'zh-TW', 'zh-CN', 'ko-KR', 'zh-Hant', 'zh-Hans', 'fr-FR']) {
		const coral = localeDictionary(locale).subscribeBought;
		assert.ok(coral, locale);
		assert.equal(planCopy(locale).bought, coral, locale);
		said.add(coral);
	}
	assert.equal(said.size, 5, 'one sentence per language the widget has');
});

test('the product page\'s Subscribe script parses in every language', () => {
	for (const locale of ['en-US', 'ja-JP', 'zh-TW', 'zh-CN', 'ko-KR']) assert.doesNotThrow(() => new Function(subscribeScript(locale)), locale);
});

// ── one ref for one purchase ────────────────────────────────────────────────
for (const [name, A, B] of PAIRS) {
	test(`${name}, in two tabs, send one ref`, async () => {
		const store = makeStore();
		const a = A({ store });
		const b = B({ store });
		await a.press();
		await b.press();
		assert.equal(a.posts.length + b.posts.length, 2);
		assert.equal(refsOf(a)[0], refsOf(b)[0]);
		assert.equal(entryRef(store), refsOf(a)[0], 'following the payment link leaves the entry');
		assert.equal(b.window.location.href, PAY_URL);
	});

	test(`${name} send one ref however each names the shop and the API base`, async () => {
		for (const shop of [{ guildId: '', siteId: 's1' }, { apiBase: '' }, { apiBase: 'https://api.test:443' }]) {
			const store = makeStore();
			const a = A({ store });
			const b = B({ store, shop });
			await a.press();
			await b.press();
			assert.ok(refsOf(a)[0]);
			assert.equal(refsOf(b)[0], refsOf(a)[0], JSON.stringify(shop));
		}
	});

	test(`${name}: two tabs that meet checkout_expired together end on one new ref`, async () => {
		const store = makeStore({ [ENTRY]: JSON.stringify({ ref: 'dead', t: Date.now() }) });
		let waiting = 0;
		let release;
		const both = new Promise((r) => { release = r; });
		const answer = async (ref) => {
			if (ref !== 'dead') return OK;
			if (++waiting === 2) release();
			await both;
			return EXPIRED;
		};
		const a = A({ store, answer });
		const b = B({ store, answer });
		await Promise.all([a.press(), b.press()]);
		assert.deepEqual([refsOf(a)[0], refsOf(b)[0]], ['dead', 'dead']);
		assert.equal(a.posts.length, 2);
		assert.equal(b.posts.length, 2);
		assert.notEqual(refsOf(a)[1], 'dead');
		assert.equal(refsOf(a)[1], refsOf(b)[1]);
	});
}

for (const [name, tab] of BUTTONS) {
	test(`${name}: another price is another purchase`, async () => {
		const store = makeStore();
		const month = tab({ store });
		const year = tab({ store, shop: { priceId: 'price_year' } });
		await month.press();
		await year.press();
		assert.notEqual(refsOf(month)[0], refsOf(year)[0]);
		assert.deepEqual([...store.map.keys()].filter((k) => k.startsWith('dc-square-shop-subscribe:')).sort(), [ENTRY, 'dc-square-shop-subscribe:price_year']);
	});

	test(`${name}: the entry holds the ref and its time and nothing else`, async () => {
		const store = makeStore();
		const t = tab({ store });
		await t.press();
		const entry = JSON.parse(store.map.get(ENTRY));
		assert.deepEqual(Object.keys(entry).sort(), ['ref', 't']);
		assert.equal(entry.ref, refsOf(t)[0]);
		assert.ok(Math.abs(Date.now() - entry.t) < HOUR);
	});

	test(`${name}: an entry is used for 23 hours; an older or unreadable one is replaced`, async () => {
		const fresh = makeStore({ [ENTRY]: JSON.stringify({ ref: 'kept', t: Date.now() - 22 * HOUR }) });
		const t = tab({ store: fresh });
		await t.press();
		assert.deepEqual(refsOf(t), ['kept']);
		for (const raw of [JSON.stringify({ ref: 'old', t: Date.now() - 23 * HOUR - 1000 }), JSON.stringify({ ref: 'undated' }), 'null', '{broken']) {
			const store = makeStore({ [ENTRY]: raw });
			const u = tab({ store });
			await u.press();
			assert.ok(refsOf(u)[0] && !['old', 'undated'].includes(refsOf(u)[0]), raw);
			assert.equal(entryRef(store), refsOf(u)[0], raw);
		}
	});

	test(`${name}: without usable storage the ref lives as long as the page`, async () => {
		const readOnly = { ...makeStore(), setItem() { throw new Error('quota'); } };
		for (const store of [REFUSED_STORE, readOnly]) {
			const answer = (_ref, n) => (n === 2 ? { status: 409, body: { error: 'x' } } : { status: 502, body: {} });
			const t = tab({ store, answer });
			for (let i = 0; i < 3; i++) await t.press();
			const [first, second, third] = refsOf(t);
			assert.ok(first);
			assert.equal(second, first, 'a retry replays the ref');
			assert.notEqual(third, first, 'a 409 drops it');
			const other = tab({ store });
			await other.press();
			assert.notEqual(refsOf(other)[0], third);
			assert.equal(other.window.location.href, PAY_URL);
		}
	});

	test(`${name}: already_completed is said, is not retried, and the next press is a new purchase`, async () => {
		for (const locale of ['en-US', 'ja-JP', 'zh-TW', 'zh-CN', 'ko-KR']) {
			const store = makeStore({ [ENTRY]: JSON.stringify({ ref: 'done', t: Date.now() }) });
			const t = tab({ store, shop: { locale }, answer: (ref) => (ref === 'done' ? COMPLETED : OK) });
			await t.press();
			assert.deepEqual(refsOf(t), ['done']);
			assert.equal(t.message(), planCopy(locale).bought);
			assert.equal(t.button.disabled, false);
			assert.equal(t.button.textContent, 'Subscribe');
			assert.equal(store.map.has(ENTRY), false);
			await t.press();
			assert.equal(t.posts.length, 2);
			assert.notEqual(refsOf(t)[1], 'done');
			assert.equal(t.window.location.href, PAY_URL);
		}
	});

	test(`${name}: checkout_expired is retried once by itself, and only once`, async () => {
		const store = makeStore({ [ENTRY]: JSON.stringify({ ref: 'dead', t: Date.now() }) });
		const t = tab({ store, answer: (ref) => (ref === 'dead' ? EXPIRED : OK) });
		await t.press();
		assert.equal(t.posts.length, 2);
		assert.equal(entryRef(store), refsOf(t)[1]);
		assert.equal(t.window.location.href, PAY_URL);
		assert.equal(t.posts[1].redirect_url, `https://shop.example/shop/complete?ref=${encodeURIComponent(refsOf(t)[1])}`);

		const again = tab({ store: makeStore(), answer: () => EXPIRED });
		await again.press();
		assert.equal(again.posts.length, 2);
		assert.equal(again.message(), planCopy('en-US').again);
		assert.equal(again.button.disabled, false);
	});

	test(`${name}: a refusal removes the entry only while it still holds the refused ref`, async () => {
		for (const [refusal, posted] of [[COMPLETED, ['mine']], [EXPIRED, ['mine', 'newer']], [{ status: 409, body: { error: 'x' } }, ['mine']]]) {
			const store = makeStore({ [ENTRY]: JSON.stringify({ ref: 'mine', t: Date.now() }) });
			const t = tab({ store, answer: (ref) => {
				if (ref !== 'mine') return OK;
				store.setItem(ENTRY, JSON.stringify({ ref: 'newer', t: Date.now() })); // another tab, meanwhile
				return refusal;
			} });
			await t.press();
			assert.deepEqual(refsOf(t), posted);
			assert.equal(entryRef(store), 'newer');
		}
	});

	test(`${name}: any other 409 drops the ref without a retry; a 5xx or a lost answer keeps it`, async () => {
		const store = makeStore();
		const conflict = tab({ store, answer: () => ({ status: 409, body: { error: 'x' } }) });
		await conflict.press();
		assert.equal(conflict.posts.length, 1);
		assert.equal(conflict.message(), planCopy('en-US').again);
		assert.equal(store.map.has(ENTRY), false);

		for (const answer of [() => ({ status: 502, body: { error: 'x', code: 'checkout_expired' } }), () => new Error('lost')]) {
			const kept = makeStore();
			const t = tab({ store: kept, answer });
			await t.press();
			await t.press();
			assert.equal(t.posts.length, 2, 'one request per press');
			assert.equal(refsOf(t)[0], refsOf(t)[1]);
			assert.equal(entryRef(kept), refsOf(t)[0]);
		}
	});
}
