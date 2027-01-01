// One emitted Worker and one set of requests for the tests about the language of the edge pages
// (../edge-*-language.test.mjs). ./edge-english-before.json was written through here too: see
// `englishAnswers`.
import '../../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = 'https://shop.example.test';
export const PREFIXES = ['ja', 'ko-kr', 'zh-tw', 'zh-hant', 'zh-cn', 'zh-hans', 'en', 'fr'];

// Provider shops at /shop and /<prefix>/shop, native shops at /store and /<prefix>/store.
export async function emitWorker({ shops = [], emitterDir = path.join(here, '..') } = {}) {
	const dir = mkdtempSync(path.join(os.tmpdir(), 'edge-language-'));
	const contract = path.join(dir, 'contract.json');
	writeFileSync(contract, JSON.stringify({
		bindingName: 'RSP',
		forward: [{ match: 'prefix', value: '/api/', methods: ['GET', 'POST'] }, { match: 'exact', value: '/checkout/success', methods: ['GET'] }],
		checkoutResult: { path: '/checkout/success', method: 'GET', orderParam: 'order_id', outcomePath: '/api/v2/shop/checkout/outcome' },
		verdictEndpoint: { version: 2, path: '/seam/site-verdict-v2', param: 'path' },
		onBindingMissing: { status: 503, cacheControl: 'private, no-store' }
	}));
	const at = (name) => ['/' + name, ...PREFIXES.map((p) => `/${p}/${name}`)];
	const out = path.join(dir, 'worker.mjs');
	execFileSync('node', [path.join(emitterDir, 'emit-shop-function.mjs'), '--api-contract', contract,
		'--site-id', 'site-1', '--guild', 'g1', '--name', 'Fixture', '--api', 'https://api.example.test',
		'--storefronts', JSON.stringify([
			...at('store').map((p) => ({ path: p, source: 'native' })),
			...at('shop').map((p) => ({ path: p, source: 'provider', provider: 'stripe' }))
		]),
		...(shops.length ? ['--shops', JSON.stringify(shops)] : []),
		'--emitter-commit', 'fixed', '--out', out], { stdio: 'pipe' });
	return { file: out, source: readFileSync(out, 'utf8'), worker: (await import(pathToFileURL(out).href)).default };
}

export const CORAL = (attrs = '') => `<div data-dynamic-coral="square-shop" data-guild-id="g1" data-cart="1" data-detail-base="/shop"${attrs ? ' ' + attrs : ''}></div>`;
// `lang` null: the shell declares no language.
export const shell = (lang, main = CORAL()) => `<!doctype html><html${lang == null ? '' : ` lang="${lang}"`}><head><title>Donor</title></head><body><header>NAV</header><main>${main}</main></body></html>`;

const variant = (id, price_minor, currency, available = true) => ({ id, title: '', price_minor, display_price: currency === 'JPY' ? price_minor : price_minor / 100, currency, available });
export const TEE = { variation_id: 'V1', product_id: 'p1', slug: 'tee', title: 'Tee', name: 'Tee', currency: 'USD', display_price: 5, variants: [variant('V1', 500, 'USD'), variant('V2', 700, 'USD')] };
export const YEN = { variation_id: 'Y1', product_id: 'p2', slug: 'yen', title: 'Yen', name: 'Yen', currency: 'JPY', display_price: 1400, variants: [variant('Y1', 1400, 'JPY')] };
export const GONE = { variation_id: 'G1', product_id: 'p3', slug: 'gone', title: '', name: '', currency: 'USD', display_price: 5, variants: [variant('G1', 500, 'USD', false)] };
export const PLANS = [{ product_id: 'p1', name: 'Friends', prices: [{ id: 'price_1', amount_minor: 500, currency: 'USD', display_price: 5, interval: 'month', interval_count: 1 }] }];
// A catalogue the grid cannot draw: the page fails after the shell was read.
export const BROKEN = [{ ...TEE, variants: [null, null] }];

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

// `html` is the site's built shop page, or null when the asset server has none.
export async function ask(worker, url, { html, item = TEE, items = [TEE, YEN, GONE], plans = [] } = {}) {
	const real = globalThis.fetch;
	globalThis.fetch = async (input) => {
		const at = new URL(typeof input === 'string' ? input : input.url).pathname;
		if (at === '/api/v2/shop/catalog/item') return json({ item, recurring_plans: plans });
		if (at === '/api/v2/shop/catalog') return json({ connected: true, items, recurring_plans: plans });
		return json({}, 404);
	};
	const env = {
		ASSETS: { fetch: async () => (html == null ? new Response('missing', { status: 404 }) : new Response(html, { headers: { 'content-type': 'text/html' } })) },
		RSP: { fetch: async () => json({}, 503) }
	};
	try {
		const res = await worker.fetch(new Request(SITE + url), env, { waitUntil() {} });
		return { status: res.status, type: res.headers.get('content-type'), cache: res.headers.get('cache-control'), body: await res.text() };
	} finally { globalThis.fetch = real; }
}

// The long style and script blocks by their hash, everything else as it is: still every byte. The one value
// the grid's style sheet changed since, where the sticky cart stops, is first put back.
const folded = (answer) => ({ ...answer, body: answer.body.replace('top: calc(var(--rf-float-end, 0px) + 16px);', 'top: 16px;').replace(/(<(style|script)\b[^>]*>)([\s\S]*?)(<\/\2>)/g,
	(block, open, _tag, text, close) => (text.length < 1000 ? block : `${open}sha256:${createHash('sha256').update(text).digest('hex')}${close}`)) });

// Every page those tests are about, for a site that declares `lang`: both shop routes in their
// different shapes, and the failure pages. The answers of the source at commit 0864f304, for an
// English site, are ./edge-english-before.json. To write them again, put that commit's
// packages/ in a directory and name it:
//
//   EDGE_BEFORE_DIR=<dir>/packages/dynamic-corals/square-shop node fixtures/edge-language-worker.mjs
export async function englishAnswers(worker, lang) {
	const html = shell(lang);
	const answers = {
		'product page, two options': await ask(worker, '/shop/tee', { html }),
		'product page, tax word and a plan': await ask(worker, '/shop/yen', { html, item: YEN, plans: [{ ...PLANS[0], product_id: 'p2' }] }),
		'product page, sold out and without a title': await ask(worker, '/shop/gone', { html, item: GONE }),
		'grid with a cart and plans': await ask(worker, '/shop', { html, plans: PLANS }),
		'grid without a cart': await ask(worker, '/shop', { html: shell(lang, CORAL().replace(' data-cart="1"', '').replace(' data-detail-base="/shop"', '')) }),
		'grid on a page without a coral of its own': await ask(worker, '/shop', { html: shell(lang, 'BODY') }),
		'grid, failed after the shell was read': await ask(worker, '/shop', { html, items: BROKEN }),
		'grid, no shell': await ask(worker, '/shop', { html: null }),
		'native shop, no shell': await ask(worker, '/store', { html: null }),
		'native product, no shell': await ask(worker, '/store/tee', { html: null }),
		'payment result, no shell': await ask(worker, '/checkout/success?order_id=o1', { html: null })
	};
	return Object.fromEntries(Object.entries(answers).map(([name, answer]) => [name, folded(answer)]));
}

if (process.env.EDGE_BEFORE_DIR && process.argv[1] === fileURLToPath(import.meta.url)) {
	const { worker } = await emitWorker({ emitterDir: path.resolve(process.env.EDGE_BEFORE_DIR) });
	writeFileSync(path.join(here, 'edge-english-before.json'), JSON.stringify(await englishAnswers(worker, 'en'), null, '\t') + '\n');
}
