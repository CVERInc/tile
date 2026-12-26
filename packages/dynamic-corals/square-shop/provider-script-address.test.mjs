// A shop page that has no coral script of its own gets one from the Worker. A Site's own address has
// no coral registry, so the script is named at the platform's origin, and the mount is told which
// backend to call: the published coral has one built in that need not be this Site's. The widget
// itself is run here, after the page's inline script, as a browser runs them.
import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const temp = mkdtempSync(path.join(os.tmpdir(), 'provider-script-address-'));

const WORKER_ORIGIN = 'https://site.example';
// What the browser shows: a preview host passes the request on under another name.
const PAGE_ORIGIN = 'https://preview.example';
const BUILT_IN = 'https://builtin-backend.example';
const API = 'https://api.example';
const OWN = 'https://own-backend.example';

// The published coral carries a backend of its own.
const SOURCE = readFileSync(path.join(here, 'square-shop.js'), 'utf8')
	.replace(/\nexport \{[\s\S]*?\n\};?\s*$/, '\n')
	.replace("const DEFAULT_API_BASE = ''; /*coral-default:apiBase*/", `const DEFAULT_API_BASE = '${BUILT_IN}';`);
assert.ok(SOURCE.includes(BUILT_IN), 'the built-in backend was stamped');

const contract = path.join(temp, 'contract.json');
writeFileSync(contract, JSON.stringify({
	bindingName: 'RSP',
	forward: [{ match: 'prefix', value: '/api/', methods: ['GET', 'POST'] }],
	verdictEndpoint: { version: 2, path: '/seam/site-verdict-v2', param: 'path' },
	onBindingMissing: { status: 503, cacheControl: 'private, no-store' },
}));

let emitted = 0;
function emit({ provider, cart, platform, transport = true }) {
	const out = path.join(temp, `w${++emitted}.mjs`);
	execFileSync('node', [path.join(here, 'emit-shop-function.mjs'), ...(transport ? ['--api-contract', contract] : []),
		'--site-id', 'site-1', '--name', 'Fixture',
		'--storefronts', JSON.stringify([{ path: '/store', source: 'provider', provider, ...(cart ? { cart } : {}) }]),
		'--api', API, ...(platform ? ['--platform-origin', platform] : []), '--out', out], { stdio: 'pipe' });
	return out;
}

const item = (n) => ({
	variation_id: `V${n}`, slug: `item-${n}`, name: `Item ${n}`, title: `Item ${n}`, display_price: 5 + n, currency: 'USD',
	variants: [{ id: `V${n}`, title: 'Regular', price_minor: (5 + n) * 100, currency: 'USD', display_price: 5 + n, available: true }],
});
const ITEMS = [item(1), item(2)];
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const shellWith = (main) => `<!doctype html><html lang="en"><head><title>Donor</title></head><body><main>${main}</main></body></html>`;
const AUTHOR_DIV = '<div data-dynamic-coral="square-shop" data-cart="1"></div>';
const AUTHOR_SCRIPT = '<script type="module" src="/corals/square-shop/0.11.10/square-shop.js"></script>';
const FORMS = [
	{ name: 'no coral div', main: '<p>Intro</p>' },
	{ name: 'declared cart place', main: '<p>Intro</p>', cart: 'header' },
	{ name: 'own coral div without a script tag', main: `<p>Intro</p>${AUTHOR_DIV}` },
];

async function serve(file, main, items = ITEMS) {
	const worker = (await import(pathToFileURL(file).href + '?' + Math.random())).default;
	const real = globalThis.fetch;
	globalThis.fetch = async () => json({ connected: true, items });
	try {
		const res = await worker.fetch(new Request(`${WORKER_ORIGIN}/store`),
			{ ASSETS: { fetch: async () => new Response(shellWith(main), { headers: { 'content-type': 'text/html' } }) } },
			{ waitUntil() {} });
		assert.equal(res.status, 200);
		return await res.text();
	} finally { globalThis.fetch = real; }
}

const moduleScripts = (html) => html.match(/<script\b[^>]*\bsrc=["'][^"']*square-shop\.js["'][^>]*><\/script>/g) || [];

for (const [label, platform, origin] of [['default platform origin', undefined, 'https://feelreef.com'], ['--platform-origin', 'https://platform.example', 'https://platform.example']]) {
	for (const provider of ['stripe', 'square']) {
		for (const form of FORMS) {
			test(`one coral script at the platform origin: ${form.name}, ${provider}, ${label}`, async () => {
				const html = await serve(emit({ provider, cart: form.cart, platform }), form.main);
				assert.deepEqual(moduleScripts(html), [`<script type="module" src="${origin}/corals/square-shop/v0/square-shop.js"></script>`]);
				assert.doesNotMatch(html, /["'(=]\/corals\//, 'no relative registry address');
			});
		}
	}
}

test('the platform origin is written as an attribute value', async () => {
	const html = await serve(emit({ provider: 'stripe', platform: 'https://platform.example/"><b>' }), '<p></p>');
	assert.ok(html.includes('src="https://platform.example/&quot;&gt;&lt;b&gt;/corals/square-shop/v0/square-shop.js"'));
	assert.ok(!html.includes('<b>/corals'));
});

test('cart placements: undeclared and side are the same bytes', async () => {
	const undeclared = await serve(emit({ provider: 'stripe' }), '<p></p>');
	assert.equal(await serve(emit({ provider: 'stripe', cart: 'side' }), '<p></p>'), undeclared);
	assert.match(undeclared, /data-cart="1">/);
});

// Control: unchanged behaviour, so it holds on the older Worker too.
test('a page with its own script tag keeps it, gets no second one and no backend', async () => {
	const html = await serve(emit({ provider: 'stripe' }), `${AUTHOR_DIV}${AUTHOR_SCRIPT}`);
	assert.deepEqual(moduleScripts(html), [AUTHOR_SCRIPT]);
	assert.doesNotMatch(html, /data-api-base/);
});

// ── the page in a browser ────────────────────────────────────────────────────
const unescapeHtml = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const attributes = (tag) => Object.fromEntries([...tag.matchAll(/\s([a-z][a-z0-9-]*)(?:="([^"]*)")?/g)].map((m) => [m[1], unescapeHtml(m[2] || '')]));

// The mount and the element right after it, which must be the page's inline script: that is the
// only way the script finds its mount.
function parsePage(html) {
	const open = html.match(/<div\b[^>]*\bdata-dynamic-coral="square-shop"[^>]*>/);
	assert.ok(open, 'the page has a mount');
	const tags = /<div\b|<\/div>/g;
	tags.lastIndex = open.index + open[0].length;
	let depth = 1;
	let end = 0;
	for (let m; depth && (m = tags.exec(html));) {
		depth += m[0] === '</div>' ? -1 : 1;
		end = m.index + m[0].length;
	}
	const inline = html.slice(end).match(/^<script>([\s\S]*?)<\/script>/);
	assert.ok(inline, 'the inline script stands right after the mount');
	return { attrs: attributes(open[0]), inner: html.slice(open.index + open[0].length, end - '</div>'.length), script: inline[1] };
}

// The edge-rendered cards, shaped the way the coral reads them back.
function ssrGrid(inner) {
	const chunks = inner.split(/<(?:a|div) class="dc-square-shop-card[ "]/).slice(1);
	return {
		querySelectorAll: () => chunks.map((chunk) => {
			const attrs = attributes(' ' + chunk.slice(0, chunk.indexOf('>')));
			return {
				getAttribute: (k) => (k in attrs ? attrs[k] : null),
				querySelector: (sel) => (sel.endsWith('-name') ? { textContent: unescapeHtml((chunk.match(/dc-square-shop-name"[^>]*>([^<]*)</) || [])[1] || '') } : null),
			};
		}),
	};
}

function makeEl(tag) {
	const el = {
		tagName: String(tag).toUpperCase(), children: [], className: '', textContent: '', hidden: false, disabled: false,
		parentElement: null, isConnected: true, _attrs: Object.create(null), _listeners: Object.create(null), _html: '', _qs: new Map(),
		style: { setProperty() {} },
		appendChild(c) { c.parentElement = el; el.children.push(c); return c; },
		append(...cs) { for (const c of cs) el.appendChild(c); },
		remove() {},
		setAttribute(k, v) { el._attrs[k] = String(v); },
		getAttribute(k) { return k in el._attrs ? el._attrs[k] : null; },
		removeAttribute(k) { delete el._attrs[k]; },
		addEventListener(type, fn) { (el._listeners[type] = el._listeners[type] || []).push(fn); },
		querySelector(sel) {
			if (!el._qs.has(sel)) { const child = makeEl('div'); child.className = String(sel).replace(/^\./, ''); el.appendChild(child); el._qs.set(sel, child); }
			return el._qs.get(sel);
		},
		querySelectorAll() { return []; },
		focus() {}, scrollIntoView() {},
	};
	el.classList = {
		add(c) { const s = String(el.className).split(/\s+/).filter(Boolean); if (!s.includes(c)) s.push(c); el.className = s.join(' '); },
		remove(c) { el.className = String(el.className).split(/\s+/).filter((x) => x && x !== c).join(' '); },
		toggle() {},
		contains(c) { return String(el.className).split(/\s+/).includes(c); },
	};
	Object.defineProperty(el, 'firstChild', { get() { return el.children[0] || null; } });
	Object.defineProperty(el, 'innerHTML', { get() { return el._html; }, set(v) { el._html = String(v); el.children = []; el._qs = new Map(); } });
	return el;
}
const walk = (el, out = []) => { out.push(el); for (const c of el.children) walk(c, out); return out; };
const byClass = (root, cls) => walk(root).filter((e) => String(e.className).split(/\s+/).includes(cls));
const press = (el) => { for (const fn of el._listeners.click || []) fn(); };
const flush = () => new Promise((r) => setTimeout(r, 5));

// Runs the page's inline script and then the coral, which mounts itself.
async function browse(html, items) {
	const page = parsePage(html);
	const host = makeEl('div');
	for (const [k, v] of Object.entries(page.attrs)) host.setAttribute(k, v);
	const generic = host.querySelector;
	const grid = page.inner.includes('data-ssr') ? ssrGrid(page.inner) : null;
	host.querySelector = (sel) => (sel === '.dc-square-shop-grid[data-ssr]' ? grid : generic(sel));

	const calls = [];
	const store = new Map();
	const window = {
		location: { href: `${PAGE_ORIGIN}/store`, origin: PAGE_ORIGIN, pathname: '/store', search: '' },
		history: { replaceState() {} },
		localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); } },
		dispatchEvent: () => true, addEventListener() {}, removeEventListener() {},
		matchMedia: () => ({ matches: false, addEventListener() {} }),
		fetch: async (url, init = {}) => {
			calls.push({ url: new URL(url, `${PAGE_ORIGIN}/store`), method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null });
			return init.body ? json({ error: 'nope' }, 500) : json({ connected: true, items });
		},
	};
	const document = {
		readyState: 'complete', head: makeEl('head'), body: makeEl('body'), createElement: makeEl,
		querySelector: () => null, querySelectorAll: (sel) => (sel === '[data-dynamic-coral="square-shop"]' ? [host] : []),
		addEventListener() {}, currentScript: { previousElementSibling: host },
	};
	new Function('window', 'document', page.script)(window, document);
	delete document.currentScript;
	new Function('window', 'document', 'crypto', 'fetch', 'CustomEvent', SOURCE)(
		window, document, globalThis.crypto, (...args) => window.fetch(...args), globalThis.CustomEvent);
	await flush();
	return { host, calls };
}

// One product into the cart, then Checkout.
async function buyOne(html, origin, provider) {
	const { host, calls } = await browse(html, ITEMS);
	assert.equal(calls.length, 0, 'the edge-rendered cards are used as they are');
	press(byClass(host, 'dc-square-shop-buy')[0]);
	press(byClass(host, 'dc-square-shop-checkout')[0]);
	await flush();
	assert.equal(calls.length, 1);
	const [call] = calls;
	assert.equal(call.method, 'POST');
	assert.equal(call.url.origin + call.url.pathname, `${origin}/api/v2/shop/cart`);
	assert.equal(call.url.searchParams.get('payment_rail'), provider);
	assert.equal(call.body.payment_rail, provider);
	assert.equal(call.body.site_id, 'site-1');
	assert.deepEqual(call.body.items, [{ variation_id: 'V1', quantity: 1 }]);
}

async function emptyShop(html, origin, provider) {
	const { host, calls } = await browse(html, []);
	assert.equal(calls.length, 1);
	assert.equal(calls[0].url.origin + calls[0].url.pathname, `${origin}/api/v2/shop/catalog`);
	assert.equal(calls[0].url.searchParams.get('site_id'), 'site-1');
	assert.equal(calls[0].url.searchParams.get('payment_rail'), provider);
	assert.match(host.innerHTML, /class="dc-square-shop-empty">Nothing in the shop right now/);
}

for (const provider of ['stripe', 'square']) {
	for (const form of FORMS) {
		test(`the coral sells through the page's own origin: ${form.name}, ${provider}`, async () => {
			const file = emit({ provider, cart: form.cart });
			await buyOne(await serve(file, form.main), PAGE_ORIGIN, provider);
			await emptyShop(await serve(file, form.main, []), PAGE_ORIGIN, provider);
		});
	}

	test(`a mount that names its backend keeps it, and the rail follows: ${provider}`, async () => {
		const file = emit({ provider });
		const main = `<div data-dynamic-coral="square-shop" data-cart="1" data-api-base="${OWN}"></div>`;
		await buyOne(await serve(file, main), OWN, provider);
		await emptyShop(await serve(file, main, []), OWN, provider);
	});

	test(`an empty backend attribute is filled: ${provider}`, async () => {
		const file = emit({ provider });
		const main = '<div data-dynamic-coral="square-shop" data-cart="1" data-api-base=""></div>';
		await emptyShop(await serve(file, main, []), PAGE_ORIGIN, provider);
	});

	for (const form of FORMS) {
		test(`a Worker that forwards nothing names the --api backend: ${form.name}, ${provider}`, async () => {
			const file = emit({ provider, cart: form.cart, transport: false });
			await buyOne(await serve(file, form.main), API, provider);
			await emptyShop(await serve(file, form.main, []), API, provider);
		});
	}
}

// ── the delivery address ─────────────────────────────────────────────────────
// The catalogue does not say what ships, so a mount the Worker writes always has the payment page ask.
// An owner's own mount keeps what the owner wrote, on or off.
async function askedForAddress(html) {
	const { host, calls } = await browse(html, ITEMS);
	press(byClass(host, 'dc-square-shop-buy')[0]);
	press(byClass(host, 'dc-square-shop-checkout')[0]);
	await flush();
	assert.equal(calls.length, 1);
	assert.equal(calls[0].url.pathname, '/api/v2/shop/cart');
	return calls[0].body.collect_shipping;
}

for (const provider of ['stripe', 'square']) {
	for (const cart of [undefined, 'side', 'header', 'bottom']) {
		test(`the mount the Worker writes asks for the delivery address: cart ${cart || 'undeclared'}, ${provider}`, async () => {
			assert.equal(await askedForAddress(await serve(emit({ provider, cart }), '<p>Intro</p>')), true);
		});
	}

	// Control: unchanged behaviour, so it holds on the older Worker too.
	for (const [setting, asked] of [['', false], [' data-collect-shipping="0"', false], [' data-collect-shipping="1"', true]]) {
		test(`an owner's mount decides for itself: ${setting.trim() || 'no setting'}, ${provider}`, async () => {
			const main = `<div data-dynamic-coral="square-shop" data-cart="1"${setting}></div>`;
			assert.equal(await askedForAddress(await serve(emit({ provider }), main)), asked);
		});
	}
}
