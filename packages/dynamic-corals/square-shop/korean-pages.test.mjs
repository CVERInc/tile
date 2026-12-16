// A Korean Site's buyer pages read Korean: the order result, the membership, account and subscribe
// result pages, and the native shop, each composed into the Site's own shell, which then declares
// Korean. A language with no copy still reads English.
//
// Emits real workers and drives `default.fetch` with a mock RSP binding and a mock ASSETS, the same
// shape as buyer-page-locale.test.mjs. The fixture contract uses /tiers, /hub and /join/done, not the
// real paths, so no branch can recognise a page by a path literal.
import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { renderCompletion } from './shop-function-template.js';
import { formatMoney } from './product-page-core.js';

const here = dirname(fileURLToPath(import.meta.url));
const workDir = mkdtempSync(join(tmpdir(), 'korean-pages-'));
const BINDING = 'SEAMLINK';

const htmlLang = (html) => (html.match(/<html\b[^>]*\blang="([^"]*)"/i) || [])[1];
const shell = (lang) => `<!doctype html><html${lang == null ? '' : ` lang="${lang}"`}><head><title>Shop</title></head><body><header>NAV</header><main>HOME</main></body></html>`;

// ── the order result page ────────────────────────────────────────────────────

async function result(path, donor) {
	const env = { ASSETS: { fetch: async () => new Response(donor) } };
	return (await renderCompletion(new Request('https://shop.example' + path), env, { siteId: 'site-key' }, { shopPath: '/shop' })).text();
}

test('a Korean order result is in Korean and its document declares Korean', async () => {
	const html = await result('/shop/complete?ref=ref-1', shell('ko'));
	assert.equal(htmlLang(html), 'ko', 'the shell\'s own spelling of the language it agrees with is kept');
	assert.match(html, /<div class="st-runtime" lang="ko-KR">/);
	assert.match(html, /<h1 id="dc-shop-heading">결제를 확인하고 있습니다<\/h1>/);
	assert.match(html, /<title>결제를 확인하고 있습니다<\/title>/);
	assert.ok(html.includes('"paid":"주문해 주셔서 감사합니다"'), 'the page script carries the Korean outcome copy');
	assert.ok(html.includes('"UNIMART":"세븐일레븐 픽업"'), 'and the Korean ECPay delivery names');
	assert.equal(html.includes('Confirming your payment'), false);
});

test('the Korean journey language on the return names Korean over an English shell, and the document says so', async () => {
	const html = await result('/shop/complete?ref=ref-1&lang=ko-KR', shell('en'));
	assert.equal(htmlLang(html), 'ko-KR');
	assert.match(html, /<h1 id="dc-shop-heading">결제를 확인하고 있습니다<\/h1>/);
});

test('a Korean path names Korean, and a result with no order says so in Korean with the way back', async () => {
	const html = await result('/ko/shop/complete', shell('en'));
	assert.match(htmlLang(html), /^ko/);
	assert.match(html, /<h1 id="dc-shop-heading">여기에서는 이 주문을 확인할 수 없습니다<\/h1>/);
	assert.ok(html.includes('>상점으로 돌아가기</a>'));
});

test('a result in a language with no copy is still English', async () => {
	const html = await result('/shop/complete?ref=ref-1', shell('fr'));
	assert.match(html, /<h1 id="dc-shop-heading">Confirming your payment<\/h1>/);
	assert.equal(htmlLang(html), 'en-US');
});

// ── the membership, account and subscribe result pages ──────────────────────

const CONTRACT = {
	schemaVersion: 2,
	bindingName: BINDING,
	verdictEndpoint: { version: 2, path: '/seam/site-verdict-v2', param: 'path' },
	onBindingMissing: { status: 599, cacheControl: 'private, no-store, fixture-marker' },
	siteOwnedBuyerPages: [
		{ path: '/tiers', method: 'GET', kind: 'membership', factsPath: '/zapi/tier-facts' },
		{ path: '/hub', method: 'GET', kind: 'account', factsPath: '/zapi/hub-facts' }
	],
	subscribeResult: { path: '/join/done', method: 'GET', sessionParam: 'sid', factsPath: '/zapi/join-result' },
	forward: [
		{ match: 'prefix', value: '/zapi/', methods: ['GET', 'POST'] },
		{ match: 'exact', value: '/tiers', methods: ['GET'] },
		{ match: 'exact', value: '/hub', methods: ['GET'] },
		{ match: 'exact', value: '/join/done', methods: ['GET'] }
	]
};
const contractPath = join(workDir, 'contract.json');
writeFileSync(contractPath, JSON.stringify(CONTRACT));
const siteOut = join(workDir, 'site-worker.mjs');
execFileSync('node', [join(here, 'emit-shop-function.mjs'), '--site-id', 'site-1', '--api-contract', contractPath, '--api', 'https://api.example', '--out', siteOut],
	{ stdio: ['ignore', 'ignore', 'pipe'] });
const site = (await import(pathToFileURL(siteOut).href)).default;

const PLAN = { plan_id: 'plan_gold', display_name: 'Gold', amount: 15000, currency: 'KRW', interval: 'month' };
function siteEnv(root, hub = { signed_in: false }) {
	return {
		ASSETS: { fetch: async (req) => (new URL(typeof req === 'string' ? req : req.url).pathname === '/' ? new Response(root, { status: 200, headers: { 'content-type': 'text/html' } }) : new Response('NOT FOUND', { status: 404 })) },
		[BINDING]: {
			fetch: async (req) => {
				const path = new URL(req.url).pathname;
				if (path === '/zapi/tier-facts') return Response.json({ state: 'available', plans: [PLAN] });
				if (path === '/zapi/hub-facts') return Response.json(hub);
				if (path === '/zapi/join-result') return Response.json({ state: 'active', plan: PLAN });
				return new Response('{}', { status: 404 });
			}
		}
	};
}
const get = (path) => new Request('https://s.example' + path);

test('a Korean Site\'s membership page is in Korean under its own declaration, with the plan price in the Korean form', async () => {
	const res = await site.fetch(get('/tiers'), siteEnv(shell('ko-KR')));
	const html = await res.text();
	assert.equal(res.status, 200);
	assert.ok(html.includes('<title>멤버십</title>'), html);
	assert.equal(htmlLang(html), 'ko-KR');
	assert.ok(html.includes(formatMoney({ minor: 15000, currency: 'KRW', locale: 'ko-KR' }) + ' / 월'));
	assert.ok(html.includes('₩15,000'));
	assert.equal(html.includes('Membership'), false);
});

test('a Korean Site\'s account page asks for the sign-in email in Korean', async () => {
	const html = await (await site.fetch(get('/hub'), siteEnv(shell('ko')))).text();
	assert.equal(htmlLang(html), 'ko');
	assert.ok(html.includes('이메일 주소를 입력하면 로그인 링크를 보내 드립니다.'));
	assert.ok(html.includes('로그인 링크 보내기'));
	assert.equal(html.includes('Send sign-in link'), false);
});

test('a Korean Site\'s subscribe result thanks the buyer in Korean', async () => {
	const html = await (await site.fetch(get('/join/done?sid=cs_1'), siteEnv(shell('ko')))).text();
	assert.equal(htmlLang(html), 'ko');
	assert.ok(html.includes('<h1>구독해 주셔서 감사합니다</h1>'));
	assert.ok(html.includes('구독이 활성화되었습니다.'));
	assert.ok(html.includes('>홈으로 돌아가기</a>'));
});

test('a Site in a language with no copy still reads English', async () => {
	const html = await (await site.fetch(get('/tiers'), siteEnv(shell('fr')))).text();
	assert.ok(html.includes('<title>Membership</title>'));
});

// ── the native shop ──────────────────────────────────────────────────────────

const nativeContractPath = join(workDir, 'native.contract.json');
writeFileSync(nativeContractPath, JSON.stringify({
	bindingName: 'RSP',
	checkoutResult: { path: '/checkout/success', method: 'GET', orderParam: 'order_id', outcomePath: '/api/v2/shop/checkout/outcome' },
	forward: [{ match: 'prefix', value: '/api/', methods: ['GET', 'POST'] }, { match: 'exact', value: '/checkout/success', methods: ['GET'] }],
	verdictEndpoint: { version: 2, path: '/seam/site-verdict-v2', param: 'path' },
	onBindingMissing: { status: 503, cacheControl: 'private, no-store' }
}));
const nativeOut = join(workDir, 'native-worker.mjs');
execFileSync('node', [join(here, 'emit-shop-function.mjs'), '--api-contract', nativeContractPath, '--site-id', 'site-open', '--storefronts', JSON.stringify([{ path: '/shop', source: 'native' }]), '--api', 'https://api.example', '--out', nativeOut],
	{ stdio: ['ignore', 'ignore', 'pipe'] });
const native = (await import(pathToFileURL(nativeOut).href)).default;
const ITEM = {
	slug: 'tee',
	copy: { name: 'Tee', description_html: '<p>Copy</p>', media: [], requires_shipping: false },
	commerce: { sku: 'tee-sku', product_id: 'p1', variant_id: 'v1', currency: 'KRW', unit_price: 15000, tracked: false, status: 'IN_STOCK' }
};

test('a Korean Site\'s native product page offers to buy in Korean', async () => {
	const res = await native.fetch(new Request('https://site.example/shop/tee'), {
		ASSETS: { fetch: async () => new Response(shell('ko')) },
		RSP: { fetch: async () => Response.json({ ok: true, source: 'native', item: ITEM }) }
	});
	const html = await res.text();
	assert.equal(res.status, 200);
	assert.match(html, />바로 구매<\/button>/);
	assert.equal(html.includes('Buy now'), false);
	assert.ok(html.includes('₩15,000'));
});
