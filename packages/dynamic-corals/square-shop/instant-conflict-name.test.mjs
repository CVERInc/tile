// What an instant Buy tells the buyer when the shop refuses it as sold out or re-priced: the
// product's name, in the sentence of the shop's language.
//
// Driven through the real mount(): the catalog is read, renderInstant draws the Buy button, the
// button is pressed, the checkout request is answered 409, and what is asserted is the whole
// sentence the card's notice then holds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const SOURCE = readFileSync(join(here, 'square-shop.js'), 'utf8').replace(/\nexport \{[\s\S]*?\n\};?\s*$/, '\n');

function makeEl(tag) {
	const el = {
		tagName: String(tag).toUpperCase(), children: [], className: '', textContent: '', hidden: false,
		disabled: false, type: '', href: '', parentElement: null,
		_attrs: Object.create(null), _listeners: Object.create(null), _qs: new Map(), _html: '',
		appendChild(c) { c.parentElement = el; el.children.push(c); return c; },
		append(...cs) { for (const c of cs) el.appendChild(c); },
		setAttribute(k, v) { el._attrs[k] = String(v); },
		getAttribute(k) { return k in el._attrs ? el._attrs[k] : null; },
		removeAttribute(k) { delete el._attrs[k]; },
		addEventListener(type, fn) { (el._listeners[type] = el._listeners[type] || []).push(fn); },
		// innerHTML is not parsed here, so a node the coral looks up by class is made on demand.
		querySelector(sel) {
			if (/\[data-ssr\]$/.test(sel)) return null;
			if (!el._qs.has(sel)) { const child = makeEl('div'); child.className = String(sel).replace(/^\./, ''); el.appendChild(child); el._qs.set(sel, child); }
			return el._qs.get(sel);
		},
		querySelectorAll() { return []; }
	};
	el.classList = {
		add(c) { const s = String(el.className).split(/\s+/).filter(Boolean); if (s.indexOf(c) < 0) s.push(c); el.className = s.join(' '); },
		remove(c) { el.className = String(el.className).split(/\s+/).filter((x) => x && x !== c).join(' '); },
		contains(c) { return String(el.className).split(/\s+/).indexOf(c) >= 0; }
	};
	Object.defineProperty(el, 'innerHTML', { get() { return el._html; }, set(v) { el._html = String(v); el.children = []; el._qs = new Map(); } });
	return el;
}

const walk = (el, out = []) => { out.push(el); for (const c of el.children) walk(c, out); return out; };
const byClass = (root, cls) => walk(root).filter((e) => String(e.className).split(/\s+/).includes(cls));
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };

function loadShop(items, reason) {
	const document = {
		readyState: 'complete', head: makeEl('head'), body: makeEl('body'),
		createElement: makeEl, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}
	};
	const window = {
		location: { href: 'https://shop.example/shop', origin: 'https://shop.example', pathname: '/shop' },
		history: { replaceState() {} },
		localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
		dispatchEvent: () => true, addEventListener() {}
	};
	const fetchImpl = async (url, init) => {
		if (!init || init.method !== 'POST') return { ok: true, status: 200, json: async () => ({ connected: true, items }) };
		const { variation_id } = JSON.parse(init.body);
		return {
			ok: false, status: 409,
			json: async () => ({ ok: false, reason, items: [{ variation_id, reason, price_minor: 2500, currency: 'USD' }] })
		};
	};
	return new Function('document', 'window', 'crypto', 'fetch', 'CustomEvent',
		SOURCE + '\nreturn { mount, startCheckout, readLabels };'
	)(document, window, globalThis.crypto, fetchImpl, globalThis.CustomEvent);
}

const item = (fields) => ({ variation_id: 'VAR_7Q', display_price: 12, currency: 'USD', ...fields });

// Mount the instant shop, press the first Buy button, and return the notice on that card.
async function noticeFromButton(locale, reason, fields) {
	const api = loadShop([item(fields)], reason);
	const root = makeEl('div');
	root.setAttribute('data-guild-id', 'g_instant');
	root.setAttribute('data-api-base', 'https://api.test');
	root.setAttribute('data-locale', locale);
	await api.mount(root);
	const buy = byClass(root, 'dc-square-shop-buy')[0];
	for (const fn of buy._listeners.click) fn();
	await flush();
	const notices = byClass(root, 'dc-square-shop-msg');
	assert.equal(notices.length, 1, 'one notice');
	assert.equal(notices[0].parentElement, buy.parentElement, 'on the card whose button was pressed');
	return notices[0].textContent;
}

const NAME = { name: 'Linen Tote' };

test('zh-TW: the instant Buy notices name the product', async () => {
	assert.equal(await noticeFromButton('zh-TW', 'sold_out', NAME), '請移除已售完的商品：Linen Tote。');
	assert.equal(await noticeFromButton('zh-TW', 'price_changed', NAME), 'Linen Tote的價格已變更；請確認新價格後再結帳。');
});

test('en-US: the instant Buy notices name the product', async () => {
	assert.equal(await noticeFromButton('en-US', 'sold_out', NAME), 'Remove the sold-out item(s): Linen Tote.');
	assert.equal(await noticeFromButton('en-US', 'price_changed', NAME), 'The price changed for Linen Tote; review the new price and confirm checkout.');
});

test('an item that carries `title` instead of `name` is named by it', async () => {
	assert.equal(await noticeFromButton('en-US', 'sold_out', { title: 'Cedar Soap' }), 'Remove the sold-out item(s): Cedar Soap.');
});

test('a name with `$` sequences is written as it reads', async () => {
	const name = 'Save $$ $& $\' $` Pack $1';
	assert.equal(await noticeFromButton('en-US', 'sold_out', { name }), `Remove the sold-out item(s): ${name}.`);
	assert.equal(await noticeFromButton('zh-TW', 'price_changed', { name }), `${name}的價格已變更；請確認新價格後再結帳。`);
});

test('FALLBACK: an item with no name or title leaves the variation id in the notice', async () => {
	assert.equal(await noticeFromButton('en-US', 'sold_out', {}), 'Remove the sold-out item(s): VAR_7Q.');
	assert.equal(await noticeFromButton('zh-TW', 'price_changed', { name: '' }), 'VAR_7Q的價格已變更；請確認新價格後再結帳。');
});

test('FALLBACK: a caller that passes no item gets the variation id, as before', async () => {
	const api = loadShop([], 'sold_out');
	const surface = makeEl('div');
	const btn = makeEl('button');
	surface.appendChild(btn);
	const host = makeEl('div');
	host.setAttribute('data-locale', 'en-US');
	await api.startCheckout('https://api.test', 'g_instant', 'VAR_7Q', btn, new Map(), api.readLabels(host));
	assert.equal(byClass(surface, 'dc-square-shop-msg')[0].textContent, 'Remove the sold-out item(s): VAR_7Q.');
});
