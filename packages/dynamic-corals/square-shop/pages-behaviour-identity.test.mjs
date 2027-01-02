// Differential proof that today's Pages path behaves exactly as it did at tile fa57bab, the base the
// three-tier platform read was built on. The SAME fixture Site is emitted twice — by the frozen
// fa57bab emitter + template (frozen under fixtures/pages-identity-base-fa57bab/, see its README) and
// by the current ones — with today's inputs: the RSP binding present, no ctx.props stub, no readToken.
// Both are driven with one request set through one mock binding and one mock ASSETS, and every
// response must match in status, headers and body.
//
// There is ONE intentional difference: the native product page's <head> now names the product
// (its own title, canonical and og:url) instead of the donor shell's; everything outside that
// <head>, and every other case, is identical. Provider catalog reads stay the own-host fetch (which
// on Pages re-enters the worker and is forwarded to the binding), exactly as at fa57bab, so the
// served page, the global fetches and the binding calls are all identical for every case.
//
// A SECOND intentional difference (reef#2874): the markdown variant of a negotiated route now carries
// X-Markdown-Tokens (chars/4 of its body, the Card's convention). That one header — and only on that
// one case — is removed from the comparison after asserting its value; every other header, the
// status and the body must still be identical. (No Content-Signal here: the fixture is emitted
// without --content-signal, so that header must be absent, which the comparison proves.)
//
// A THIRD intentional difference: the native checkout script gained the not-connected sentence
// (the `notOpen` string and its 409 `checkout_available:false` branch). Exactly those five
// fragments are removed from the NEW body before comparing; every other byte stays compared, and a
// fragment that is not found is simply not removed (pages without the script carry none).
//
// A FOURTH intentional difference: an allowed members-only answer now carries
// `cache-control: private, no-cache` (no shared cache keeps it, the browser revalidates through the
// gate). That one header, only on the member case, is asserted and removed from the comparison.
//
// A FIFTH intentional difference: the product page's script sets the price as text and appends the
// tax label as a node, and shows no amount for an option without a price. Exactly the fragments listed in fixtures/product-price-before.mjs (with the Korean tax word), only on the
// provider product page, must each be found once and are put back to their old spelling before
// comparing.
//
// A SIXTH intentional difference: a native shop page with a Buy that can be pressed gains the
// member-price script after the others. That one script is removed from the NEW body before
// comparing; a page without it carries none.
//
// A SEVENTH intentional difference: the product page's script keeps Add shut while the selected
// option is sold out. Its fragments are listed in the same fixture as the FIFTH and are put back the
// same way. Every catalog item here is available, so the markup around the script does not move.
//
// An EIGHTH intentional difference: the checkout script of a native shop page with a Buy that can be
// pressed carries the delivery-address form and the calls into it. Exactly the fragments listed in
// fixtures/native-address-before.mjs must each be found once in such a page and are put back to their
// old spelling before comparing; the form's own function must be the template's, byte for byte.
//
// A NINTH intentional difference: a provider catalog page whose coral script the Worker writes itself
// names it at the platform's origin, and its inline script gives the mount before it a backend. The
// new script tag and the two additions to that script, only on the "provider catalog page" case,
// must each be found once and are put back to their old spelling before comparing.
//
// A TENTH intentional difference: on that same page the mount the Worker writes has the payment page
// ask for the delivery address. The attribute must be found once and is taken out before comparing.
//
// AN ELEVENTH intentional difference: the label of the email field on a native shop page speaks of
// updates about the order, not of its confirmation. That label is put back to its old words before
// comparing.
//
// A TWELFTH intentional difference: in the style sheet of the provider catalog page the sticky cart stops
// below a header that floats over the page. That one value must be found once and is put back before comparing.
//
// A missing fixture file is a FAILURE, never a skip: this proof must run wherever the suite runs.
import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { productPriceBefore } from './fixtures/product-price-before.mjs';
import { nativeAddressBefore } from './fixtures/native-address-before.mjs';

const BASE = 'fa57bab';
const here = path.dirname(fileURLToPath(import.meta.url));
const temp = mkdtempSync(path.join(os.tmpdir(), 'pages-behaviour-identity-'));
const FROZEN = ['packages/dynamic-corals/square-shop/emit-shop-function.mjs', 'packages/dynamic-corals/square-shop/product-page-core.js',
	'packages/dynamic-corals/square-shop/shop-function-template.js', 'packages/sitetile/query-redirects.mjs'];
const baseRoot = path.join(here, 'fixtures', `pages-identity-base-${BASE}`);
const missing = FROZEN.filter((rel) => !existsSync(path.join(baseRoot, rel)));
if (missing.length) throw new Error(`frozen ${BASE} fixture missing: ${missing.join(', ')}`);

const SITE = 'https://site.example.test';
const contract = path.join(temp, 'contract.json');
writeFileSync(contract, JSON.stringify({
	bindingName: 'RSP',
	forward: [
		{ match: 'prefix', value: '/api/', methods: ['GET', 'HEAD', 'POST', 'PATCH', 'DELETE'] },
		{ match: 'exact', value: '/membership', methods: ['GET'] },
	],
	siteOwnedBuyerPages: [{ path: '/membership', method: 'GET', kind: 'membership', factsPath: '/api/membership/plans' }],
	verdictEndpoint: { version: 2, path: '/seam/site-verdict-v2', param: 'path' },
	onBindingMissing: { status: 503, cacheControl: 'private, no-store' },
}));
const gated = path.join(temp, 'gated.json');
writeFileSync(gated, JSON.stringify({ paths: ['/post/private'] }));
const markdown = path.join(temp, 'markdown.json');
writeFileSync(markdown, JSON.stringify({ schemaVersion: 1, routes: [{ path: '/about', asset: '/about.md' }] }));

function emit(root, name) {
	const out = path.join(temp, name + '.mjs');
	execFileSync('node', [path.join(root, 'packages/dynamic-corals/square-shop/emit-shop-function.mjs'),
		'--api-contract', contract, '--gated-manifest', gated, '--markdown-manifest', markdown,
		'--site-id', 'site-1', '--guild', 'g1', '--name', 'Fixture',
		'--storefronts', JSON.stringify([{ path: '/shop', source: 'native' }, { path: '/store', source: 'provider', provider: 'stripe' }]),
		'--api', 'https://api.example.test', '--platform-origin', 'https://platform.example',
		'--emitter-commit', 'fixed', '--out', out], { stdio: 'pipe' });
	return out;
}

const SHELL = '<!doctype html><html lang="en"><head><title>Donor</title></head><body><header>NAV</header><main>BODY</main><footer>FOOT</footer></body></html>';
const json = (body, status = 200, extra = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...extra } });
const ITEM = { variation_id: 'V1', slug: 'tee', name: 'Tee', title: 'Tee', display_price: 5, currency: 'USD', variants: [{ id: 'V1', title: 'Regular', price_minor: 500, currency: 'USD', display_price: 5, available: true }] };
const NATIVE_ITEM = { slug: 'tee', copy: { name: 'Native Tee', description_html: '<p>Copy</p>', image_ref: '/tee.jpg', media: [{ url: '/tee.jpg' }], requires_shipping: true },
	commerce: { sku: 'tee-sku', product_id: 'p1', variant_id: 'v1', currency: 'USD', unit_price: 1900, tracked: true, available: 2, reserved: 0, status: 'IN_STOCK' } };

// RSP as the binding sees it. Deterministic, and it answers by path the way the real routes do.
function rspAnswer(req) {
	const u = new URL(req.url);
	const member = (req.headers.get('cookie') || '').includes('member=1');
	switch (u.pathname) {
		case '/seam/site-verdict-v2': return json({ path: u.searchParams.get('path'), allow: member, reason: member ? 'member' : 'members_only' });
		case '/api/membership/plans': return json({ state: 'available', plans: [{ plan_id: 'p1', display_name: 'Friends', price_minor: 500, currency: 'USD', interval: 'month' }] });
		case '/api/v2/storefront/native': return u.searchParams.get('slug')
			? json({ ok: true, source: 'native', item: NATIVE_ITEM }) : json({ ok: true, source: 'native', items: [NATIVE_ITEM] });
		case '/api/v2/shop/catalog/item': return json({ item: ITEM });
		case '/api/v2/shop/catalog': return json({ connected: true, processor: 'stripe', items: [ITEM] });
		case '/api/cart': return json({ ok: true, method: req.method }, 201, { 'set-cookie': 'cart=1; Path=/; HttpOnly' });
		default: return json({ error: 'not_found' }, 404);
	}
}

async function drive(file, url, init, { binding = true } = {}) {
	const mod = await import(pathToFileURL(file).href + '?' + Math.random());
	const bindingCalls = [];
	const globalCalls = [];
	const RSP = { fetch: async (req) => { bindingCalls.push(new URL(req.url).pathname); return rspAnswer(req); } };
	const env = {
		ASSETS: { fetch: async (req) => {
			const u = new URL(req.url || req);
			const accept = (req.headers && req.headers.get && req.headers.get('accept')) || '';
			if (u.pathname === '/about.md') return new Response('# About\n', { headers: { 'content-type': 'text/markdown; charset=utf-8' } });
			if (u.pathname.endsWith('/') || u.pathname === '/post/private' || u.pathname === '/about') return new Response(SHELL, { headers: { 'content-type': 'text/html; charset=utf-8', etag: '"s1"' } });
			return new Response('STATIC:' + u.pathname + ':' + accept, { headers: { 'content-type': 'text/plain' } });
		} },
		...(binding ? { RSP } : {}),
	};
	const real = globalThis.fetch;
	// A global fetch to the Site's own host is, on Pages, a fresh request into this same worker,
	// which forwards /api/* to the binding — so that is what it is here. Anything else is the apiBase.
	globalThis.fetch = async (input, i) => {
		const req = input instanceof Request ? input : new Request(input, i);
		const u = new URL(req.url);
		globalCalls.push(u.href);
		if (u.origin === SITE) return binding ? RSP.fetch(req) : json({ error: 'rsp_binding_missing', binding: 'RSP' }, 503, { 'cache-control': 'private, no-store' });
		return rspAnswer(req);
	};
	try {
		const res = await mod.default.fetch(new Request(SITE + url, init), env, { waitUntil() {} });
		const headers = [...res.headers].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
		return { status: res.status, headers, body: Buffer.from(await res.arrayBuffer()).toString('base64'), bindingCalls, globalCalls };
	} finally { globalThis.fetch = real; }
}

const CASES = [
	['native catalog page', '/shop'],
	['native product page', '/shop/tee'],
	['provider catalog page', '/store'],
	['provider product page', '/store/tee'],
	['/membership', '/membership', { headers: { cookie: 'sess=a' } }],
	['verdict-gated path, member', '/post/private', { headers: { cookie: 'member=1', accept: 'text/html' } }],
	['verdict-gated path, refused (html)', '/post/private', { headers: { accept: 'text/html' } }],
	['verdict-gated path, refused (json)', '/post/private'],
	['markdown route', '/about', { headers: { accept: 'text/markdown' } }],
	['markdown route, html', '/about', { headers: { accept: 'text/html' } }],
	['/api/* forward', '/api/cart', { method: 'POST', body: '{"sku":"x"}', headers: { cookie: 'sess=a', 'content-type': 'application/json' } }],
	['/apix is not forwarded', '/apix/cart'],
	['static page', '/faq'],
];
const MISSING = [
	['missing binding: /api/* forward', '/api/cart', { method: 'POST', body: 'x' }],
	['missing binding: /membership', '/membership'],
	['missing binding: verdict-gated path', '/post/private', { headers: { accept: 'text/html' } }],
	['missing binding: native catalog page', '/shop'],
];

// The one case whose <head> is the product's own (see the header comment).
const OWN_HEAD = new Set(['native product page']);
// The cases whose response gains a header on purpose, with the value it must have (see the header).
const ADDED_HEADERS = { 'markdown route': { 'x-markdown-tokens': String(Math.ceil('# About\n'.length / 4)) },
	// The allowed members-only answer is private to the visitor (the FOURTH difference above).
	'verdict-gated path, member': { 'cache-control': 'private, no-cache' } };

const NOT_OPEN_FRAGMENTS = [
	'"notOpen":"This shop is not taking payments yet.",',
	'let notOpen=false;',
	"notOpen=checkout.status===409&&!!result&&result.checkout_available===false&&result.error!=='preview_checkout_live_mode';",
	'&&!notOpen)button.disabled',
	'notOpen?C.notOpen:',
];
const withoutNotOpen = (b64) => {
	let html = nativeAddressBefore(Buffer.from(b64, 'base64').toString('utf8'));
	for (const f of NOT_OPEN_FRAGMENTS) html = html.split(f).join(f === '&&!notOpen)button.disabled' ? ')button.disabled' : '');
	// See the ELEVENTH difference above.
	html = html.replace('"emailLabel":"Email for updates about your order"', '"emailLabel":"Email for your order confirmation"');
	return Buffer.from(html, 'utf8').toString('base64');
};

// See the SIXTH difference above.
const MEMBER_PRICE_SCRIPT = /<script>try\{\(function nativeMemberPriceClient[\s\S]*?\}catch\(e\)\{\}<\/script>/;
const withoutMemberPrice = (b64) => Buffer.from(Buffer.from(b64, 'base64').toString('utf8').replace(MEMBER_PRICE_SCRIPT, ''), 'utf8').toString('base64');

// See the FIFTH difference above.
const PRICE_AS_TEXT_CASE = 'provider product page';
const withoutPriceAsText = (b64) => Buffer.from(productPriceBefore(Buffer.from(b64, 'base64').toString('utf8')), 'utf8').toString('base64');

// See the NINTH difference above.
const SCRIPT_ADDRESS_CASE = 'provider catalog page';
const SCRIPT_ADDRESS_FRAGMENTS = [
	['<script type="module" src="https://platform.example/corals/square-shop/v0/square-shop.js"></script>', '<script type="module" src="/corals/square-shop/0.11.7/square-shop.js"></script>'],
	["const mount=document.currentScript.previousElementSibling;let api=window.location.origin;if(!mount.getAttribute('data-api-base'))mount.setAttribute('data-api-base',window.location.origin);try{api=new URL(mount.getAttribute('data-api-base'),window.location.href).origin}catch(e){}", ''],
	['(u.origin!==window.location.origin&&u.origin!==api)', 'u.origin!==window.location.origin'],
	// See the TENTH difference above.
	[' data-collect-shipping="1"', ''],
	// See the TWELFTH difference above.
	['top: calc(var(--rf-float-end, 0px) + 16px);', 'top: 16px;'],
];
const withoutScriptAddress = (b64) => {
	let html = Buffer.from(b64, 'base64').toString('utf8');
	for (const [now, before] of SCRIPT_ADDRESS_FRAGMENTS) {
		assert.equal(html.split(now).length - 1, 1, 'found once: ' + now);
		html = html.replace(now, () => before);
	}
	return Buffer.from(html, 'utf8').toString('base64');
};

const baseFile = emit(baseRoot, 'base');
const newFile = emit(path.resolve(here, '../../..'), 'new');

for (const [name, url, init, opts] of [...CASES.map(([n, u, i]) => [n, u, i, {}]), ...MISSING.map(([n, u, i]) => [n, u, i, { binding: false }])]) {
	test(`Pages behaviour identical to ${BASE}: ${name}`, async (t) => {
		const before = await drive(baseFile, url, init, opts);
		const after = await drive(newFile, url, init, opts);
		t.diagnostic(`status=${after.status} body=${Buffer.from(after.body, 'base64').length}B binding=${after.bindingCalls.join(',') || '-'} global=${after.globalCalls.join(',') || '-'}`);
		assert.equal(after.status, before.status, 'status');
		const added = ADDED_HEADERS[name] || {};
		for (const [h, v] of Object.entries(added)) {
			assert.deepEqual(after.headers.find(([k]) => k === h), [h, v], 'the intended ' + h);
		}
		assert.deepEqual(after.headers.filter(([k]) => !(k in added)), before.headers, 'headers');
		if (OWN_HEAD.has(name)) {
			const html = (b64) => Buffer.from(b64, 'base64').toString('utf8');
			const headless = (b64) => html(withoutNotOpen(b64)).replace(/<head>[\s\S]*?<\/head>/, '<head></head>');
			assert.equal(headless(withoutMemberPrice(after.body)), headless(before.body), 'body outside <head>');
			assert.ok(html(after.body).includes(`<link rel="canonical" href="${SITE}/shop/tee">`), 'the product names its own canonical');
		} else if (name === SCRIPT_ADDRESS_CASE) assert.equal(withoutNotOpen(withoutScriptAddress(withoutMemberPrice(after.body))), before.body, 'body');
		else assert.equal(withoutNotOpen(name === PRICE_AS_TEXT_CASE ? withoutPriceAsText(withoutMemberPrice(after.body)) : withoutMemberPrice(after.body)), before.body, 'body');
		assert.deepEqual(after.globalCalls, before.globalCalls.map((u) => (/\/api\/v2\/shop\/catalog(\/item)?\?.*payment_rail=stripe/.test(u) ? u + '&include=recurring' : u)), 'the same global fetches, catalog reads included');
		assert.deepEqual(after.bindingCalls, before.bindingCalls, 'the same binding calls');
	});
}
