// A home page may name its owner's profiles elsewhere (<link rel="me">). That is said of the home
// page. The pages this worker composes in a home page's shell are not it, so none of them carries
// the links; the home page itself, passed through, keeps them.
//   run: node packages/dynamic-corals/square-shop/shell-profile-links.test.mjs
import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const temp = mkdtempSync(join(tmpdir(), 'shell-profile-links-'));
const file = (name, value) => { writeFileSync(join(temp, name), JSON.stringify(value)); return join(temp, name); };
const contract = file('contract.json', {
	schemaVersion: 2,
	bindingName: 'RSP',
	verdictEndpoint: { version: 2, path: '/seam/site-verdict-v2', param: 'path' },
	onBindingMissing: { status: 503, cacheControl: 'private, no-store' },
	siteOwnedBuyerPages: [
		{ path: '/membership', method: 'GET', kind: 'membership', factsPath: '/api/membership/plans' },
		{ path: '/account', method: 'GET', kind: 'account', factsPath: '/api/account/surface' },
	],
	subscribeResult: { path: '/subscribe/success', method: 'GET', sessionParam: 'session_id', factsPath: '/api/subscribe/result' },
	forward: [
		{ match: 'prefix', value: '/api/', methods: ['GET', 'POST'] },
		{ match: 'exact', value: '/membership', methods: ['GET'] },
		{ match: 'exact', value: '/account', methods: ['GET'] },
	],
});
const gated = file('gated.json', { schemaVersion: 1, paths: ['/vault/one', '/ja-jp/vault/one'] });
const out = join(temp, 'worker.mjs');
execFileSync('node', [fileURLToPath(new URL('./emit-shop-function.mjs', import.meta.url)),
	'--site-id', 'site-1', '--api-contract', contract, '--api', 'https://api.example', '--gated-manifest', gated,
	'--storefronts', JSON.stringify([{ path: '/zh-tw', source: 'native' }]), '--out', out], { stdio: 'pipe' });
const worker = (await import(pathToFileURL(out).href)).default;

const PROFILES = '<link rel="me" href="https://social.example/@name"><link rel="me" href="https://code.example/name">';
const home = (lang, nav) => `<!doctype html><html lang="${lang}"><head><title>Home</title>${PROFILES}</head>`
	+ `<body><header>${nav}</header><main>HOME BODY</main></body></html>`;
const PAGES = { '/': home('en', 'NAV-root'), '/ja-jp/': home('ja', 'NAV-ja'), '/zh-tw/': home('zh-Hant', 'NAV-shop') };
const FACTS = {
	'/api/membership/plans': { state: 'available', plans: [] },
	'/api/account/surface': { signed_in: false },
	'/api/subscribe/result': { state: 'active', plan: 'Gold' },
	'/api/v2/storefront/native': { ok: true, source: 'native', items: [], item: { slug: 'mug', name: '', price_minor: 1200, price_cents: 1200, currency: 'USD', available: true } },
	'/seam/site-verdict-v2': { allow: false, reason: 'members_only' },
};
const env = {
	ASSETS: { fetch: async (req) => {
		const page = PAGES[new URL(req.url).pathname];
		return new Response(page || 'NOT FOUND', { status: page ? 200 : 404, headers: { 'content-type': 'text/html' } });
	} },
	RSP: { fetch: async (req) => {
		const facts = FACTS[new URL(req.url).pathname];
		return Response.json(facts || {}, { status: facts ? 200 : 404 });
	} },
};
const get = async (path) => (await worker.fetch(new Request(`https://site.example${path}`, { headers: { accept: 'text/html' } }), env, { waitUntil() {} })).text();

for (const [prefix, nav] of [['', 'NAV-root'], ['/ja-jp', 'NAV-ja']]) {
	for (const path of ['/membership', '/account', '/subscribe/success?session_id=s1', '/vault/one']) {
		test(`${prefix}${path}: composed in the home page's shell, it names no profile`, async () => {
			const html = await get(prefix + path);
			assert.ok(html.includes(nav) && !html.includes('HOME BODY'), 'composed in that home page\'s shell:\n' + html.slice(0, 400));
			assert.ok(!html.includes('rel="me"'), 'the home page\'s profile links are gone');
		});
	}
	test(`${prefix}/: the home page itself keeps them`, async () => {
		assert.ok((await get(`${prefix}/`)).includes(PROFILES));
	});
}

test('a shop on a language\'s home page: a product page composed in it names no profile, whatever its state', async () => {
	for (const product of [FACTS['/api/v2/storefront/native'], null]) {
		FACTS['/api/v2/storefront/native'] = product;
		const html = await get('/zh-tw/mug');
		assert.ok(html.includes('NAV-shop') && !html.includes('HOME BODY'), html.slice(0, 400));
		assert.ok(!html.includes('rel="me"'));
	}
});
