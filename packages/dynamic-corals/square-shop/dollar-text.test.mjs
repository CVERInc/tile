// Text containing `$` is kept as it is. A string replacement reads `$$`, `$&`, `` $` ``, `$'` and
// `$1` as patterns, so catalogue and owner text has to be put into the page with function
// replacements. Every page here is served by the EMITTED worker.
import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const temp = mkdtempSync(path.join(os.tmpdir(), 'dollar-text-'));
const contract = path.join(temp, 'contract.json');
writeFileSync(contract, JSON.stringify({ bindingName: 'RSP', forward: [{ match: 'prefix', value: '/api/', methods: ['GET', 'POST'] }],
	verdictEndpoint: { version: 2, path: '/seam/site-verdict-v2', param: 'path' }, onBindingMissing: { status: 503, cacheControl: 'private, no-store' } }));
const TEXTS = ['Ca$$h', "5$' tee", 'a$`b', '$&', '$1', '$25'];
const PLAIN = 'PLAINTEXT';

const esc = (s) => s.replace(/&/g, '&amp;');
const seen = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
// The page for `text` must be the page for a plain word with that word swapped, and nothing else.
const swapped = (html, text) => html.split(PLAIN).join(esc(text));

let n = 0;
async function emit({ source = 'provider', siteId = 'site-1', edit = (s) => s } = {}) {
	const out = path.join(temp, `worker-${++n}.mjs`);
	const front = source === 'native' ? { path: '/shop', source } : { path: '/shop', source, provider: 'square' };
	execFileSync('node', [path.join(here, 'emit-shop-function.mjs'), '--api-contract', contract, '--site-id', siteId, '--guild', 'g1',
		'--storefronts', JSON.stringify([front]), '--api', 'https://api.example', '--out', out], { stdio: 'pipe' });
	writeFileSync(out, edit(readFileSync(out, 'utf8')));
	return (await import(pathToFileURL(out).href)).default;
}

const donor = (label = 'Add') => '<!doctype html><html lang="en"><head><title>Donor</title></head><body><header>NAV</header><main><h1>Intro</h1>' +
	`<div data-dynamic-coral="square-shop" data-cart="1" data-detail-base="/shop" data-add-label="${esc(label)}"></div></main><footer>FOOT</footer></body></html>`;
const item = (title, description = 'Copy') => ({ variation_id: 'V1', slug: 'tee', name: title, title, description, display_price: 25, currency: 'USD' });
const nativeItem = (name, description) => ({ slug: 'tee', copy: { name, description_html: `<p>${description}</p>`, image_ref: '/tee.jpg', media: [{ url: '/tee.jpg' }], requires_shipping: true },
	commerce: { sku: 'tee-sku', product_id: 'p1', variant_id: 'v1', currency: 'USD', unit_price: 2500, tracked: true, available: 2, reserved: 0, status: 'IN_STOCK' } });

async function serve(worker, url, { shell = donor(), answer, status = 200 }) {
	const real = globalThis.fetch;
	globalThis.fetch = async () => Response.json(answer, { status });
	try {
		const res = await worker.fetch(new Request('https://site.example' + url), {
			ASSETS: { fetch: async () => new Response(shell) },
			RSP: { fetch: async () => Response.json(answer, { status }) },
		}, { waitUntil() {} });
		assert.equal(res.status, 200);
		return await res.text();
	} finally { globalThis.fetch = real; }
}

const tagText = (html, re) => { const m = html.match(re); assert.ok(m, 'missing ' + re); return seen(m[1]); };
function assertHead(html, title, description) {
	assert.equal(tagText(html, /<title>([\s\S]*?)<\/title>/), title);
	assert.equal(tagText(html, /<meta property="og:title" content="([^"]*)">/), title);
	assert.equal(tagText(html, /<meta name="twitter:title" content="([^"]*)">/), title);
	for (const name of ['name="description"', 'property="og:description"', 'name="twitter:description"']) {
		assert.equal(tagText(html, new RegExp(`<meta ${name} content="([^"]*)">`)), description);
	}
	for (const once of ['</head>', '<body>', 'NAV', 'FOOT', '</html>']) assert.equal(html.split(once).length, 2, once + ' appears once');
}

const provider = await emit();
const native = await emit({ source: 'native' });

for (const text of TEXTS) {
	test(`product page title: ${text}`, async () => {
		const html = await serve(provider, '/shop/tee', { answer: { item: item(text) } });
		assertHead(html, text, 'Copy');
		assert.match(html, />USD\s25\.00</, 'the price is as it was');
	});
	test(`product page description: ${text}`, async () => {
		assertHead(await serve(provider, '/shop/tee', { answer: { item: item('Tee', text) } }), 'Tee', text);
	});
	test(`native product page title and description: ${text}`, async () => {
		const html = await serve(native, '/shop/tee', { answer: { ok: true, source: 'native', item: nativeItem(text, text) } });
		assertHead(html, text, text);
	});
	test(`grid card: ${text}`, async () => {
		const page = (title) => serve(provider, '/shop', { answer: { items: [item(title)] } });
		const html = await page(text);
		assert.equal(tagText(html, /<p class="dc-square-shop-name">([^<]*)<\/p>/), text);
		assert.match(html, />USD\s25\.00</, 'the price is as it was');
		assert.equal(html, swapped(await page(PLAIN), text));
	});
	test(`donor page: the owner's own label ${text}`, async () => {
		const page = (label) => serve(provider, '/shop', { shell: donor(label), answer: { items: [] } });
		const html = await page(text);
		assert.equal(tagText(html, /data-add-label="([^"]*)"/), text);
		assert.equal(html, swapped(await page(PLAIN), text));
	});
	test(`donor page: the checkout-not-open sentence ${text}`, async () => {
		// The sentence is this package's own copy, so the emitted copy is edited to carry the text.
		const sentence = 'This shop is not taking payments yet.';
		const worker = await emit({ edit: (s) => { assert.ok(s.includes(sentence)); return s.split(`'${sentence}'`).join(JSON.stringify(text)); } });
		const refusal = { status: 403, answer: { error: 'checkout_module_not_activated', checkout_available: false } };
		const html = await serve(worker, '/shop', refusal);
		assert.equal(tagText(html, /data-storefront-state="not-open"><h1>[^<]*<\/h1><p>([^<]*)<\/p>/), text);
		assert.equal(html, (await serve(provider, '/shop', refusal)).split(sentence).join(esc(text)));
	});
	test(`attribute: ${text}`, async () => {
		// Added to the owner's mount, through the page.
		const html = await serve(await emit({ siteId: text }), '/shop', { answer: { items: [] } });
		assert.equal(tagText(html, /data-site-id="([^"]*)"/), text);
		// Set over an attribute the mount already has, and added to one without it.
		const file = path.join(temp, 'template.mjs');
		writeFileSync(file, readFileSync(path.join(here, 'shop-function-template.js'), 'utf8') + '\nexport { setCoralAttr };\n');
		writeFileSync(path.join(temp, 'escape.mjs'), "globalThis.escHtml = (s) => String(s).replace(/&/g, '&amp;');\n");
		await import(pathToFileURL(path.join(temp, 'escape.mjs')).href);
		const { setCoralAttr } = await import(pathToFileURL(file).href);
		assert.equal(setCoralAttr('<div data-x="old" data-y="1"></div>', 'x', text), `<div data-x="${esc(text)}" data-y="1"></div>`);
		assert.equal(setCoralAttr('<div data-y="1"></div>', 'x', text), `<div data-y="1" data-x="${esc(text)}"></div>`);
	});
}
