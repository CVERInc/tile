import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { renderCompletion } from './shop-function-template.js';
import { formatMoney } from './product-page-core.js';

// The page after payment links to the Site's account page where the transport declares one: paid,
// still confirming and cannot confirm. Canceled, refunded and the view opened by link do not.

// The emitted worker has product-page-core.js prepended; a direct import has to supply these two.
const core = readFileSync(new URL('./product-page-core.js', import.meta.url), 'utf8');
globalThis.escHtml = new Function(core.match(/function escHtml\([\s\S]*?\n}/)[0] + '; return escHtml;')();
globalThis.formatMoney = formatMoney;

const accountRoute = { path: '/account', method: 'GET', kind: 'account', factsPath: '/seam/account' };
const withAccount = { siteOwnedBuyerPages: [accountRoute] };
const languages = {
	'en-US': ['Account', 'Back to the shop'],
	'ja-JP': ['アカウント', 'ショップに戻る'],
	'zh-TW': ['帳戶', '返回商店'],
	'zh-CN': ['账户', '返回商店'],
	'ko-KR': ['계정', '상점으로 돌아가기']
};
const link = (href, label) => `<a class="st-runtime-action" href="${href}">${label}</a>`;
const shellFor = (lang) => `<!doctype html><html lang="${lang}"><head><title>Shop</title></head><body><main>GRID</main></body></html>`;
// `homes` maps a path to the language of the page served there; every other path is a miss.
const assets = (homes) => ({ ASSETS: { fetch: async (req) => {
	const lang = homes[new URL(req.url).pathname];
	return lang ? new Response(shellFor(lang)) : new Response('not found', { status: 404 });
} } });

async function render(url, { transport = withAccount, homes = { '/shop/': 'en-US' }, shop = { shopPath: '/shop' } } = {}) {
	const cfg = { siteId: 'site-key', ...(transport ? { apiTransport: transport } : {}) };
	return (await renderCompletion(new Request(url), assets(homes), cfg, shop)).text();
}

// Run the page's own script against one outcome answer (null: the read fails), polling to the end.
async function drawn(html, outcome, { session = {} } = {}) {
	const script = html.match(/<script>(\(function\(\)\{const C=[\s\S]*?)<\/script>/)[1];
	const nodes = { 'dc-shop-outcome': { innerHTML: '' }, 'dc-shop-heading': { textContent: '' } };
	const doc = { title: '', getElementById: (id) => nodes[id], createElement: () => ({ set textContent(v) { this._t = v; }, get innerHTML() { return String(this._t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); } }) };
	const storage = (data) => ({ getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = v; }, removeItem: (k) => { delete data[k]; } });
	const timers = [];
	const fetchFn = async () => { if (!outcome) throw new Error('down'); return { ok: true, json: async () => ({ ok: true, ...outcome }) }; };
	new Function('document', 'fetch', 'localStorage', 'window', 'CustomEvent', 'setTimeout', script)(doc, fetchFn, storage({}), { dispatchEvent() {}, sessionStorage: storage({ ...session }) }, class {}, (f) => timers.push(f));
	await new Promise((r) => setImmediate(r));
	while (timers.length) { timers.shift()(); await new Promise((r) => setImmediate(r)); }
	return nodes['dc-shop-outcome'].innerHTML;
}

const serverBody = (html) => html.match(/<div id="dc-shop-outcome">([\s\S]*?)<\/div><\/section>/)[1];
const count = (body) => body.split('href="/account"').length - 1;
const paid = { state: 'paid', order_ref: 'order-1', currency: 'TWD', total_minor: 1000, lines: [] };
const ecpay = { ...paid, invoice: { state: 'issued', invoice_no: 'AB1' } };
const RETURN = 'https://shop.example/shop/complete?ref=r1&merchant_trade_no=T1';

for (const [lang, [account, back]] of Object.entries(languages)) {
	test(`${lang}: paid, still confirming and cannot confirm link to the account page`, async () => {
		const homes = { '/shop/': lang };
		const page = await render(RETURN, { homes });
		const a = link('/account', account);
		const afterBack = `${link('/shop', back)} ${a}</p>`;

		const plain = await drawn(page, paid);
		assert.ok(plain.endsWith(`<p>${a}</p>`), plain);
		const full = await drawn(page, ecpay);
		assert.ok(full.endsWith(afterBack), full);
		const waiting = await drawn(page, { state: 'pending' });
		assert.ok(waiting.endsWith(`<p>${a}</p>`), waiting);
		const unknown = await drawn(page, null);
		assert.ok(unknown.endsWith(afterBack), unknown);
		const server = serverBody(await render('https://shop.example/shop/complete', { homes }));
		assert.ok(server.endsWith(afterBack), server);
		for (const body of [plain, full, waiting, unknown, server]) assert.equal(count(body), 1, body);
	});

	test(`${lang}: canceled, refunded and the view opened by link have no account link`, async () => {
		const homes = { '/shop/': lang };
		const page = await render(RETURN, { homes });
		for (const outcome of [{ state: 'canceled' }, { ...paid, state: 'refunded' }]) {
			assert.equal(count(await drawn(page, outcome)), 0, outcome.state);
		}
		const byLink = await drawn(await render('https://shop.example/shop/complete?ref=r1', { homes }), ecpay);
		assert.match(byLink, /st-guest-note/);
		assert.equal(count(byLink), 0, byLink);
	});
}

test('cash on delivery placed in the buyer\'s own browser links to the account page', async () => {
	const note = { order_id: 'order-2', sub_type: 'FAMIC2C', logistics_type: 'CVS', fee_minor: 60, currency: 'TWD', cod: true, total_minor: 1060, lines: [] };
	const session = { 'dc-native-ecpay:r1': JSON.stringify(note) };
	for (const [lang, [account, back]] of Object.entries(languages)) {
		const page = await render('https://shop.example/shop/complete?ref=r1', { homes: { '/shop/': lang } });
		for (const outcome of [{ state: 'pending' }, { ...paid, state: 'awaiting_collection' }]) {
			const body = await drawn(page, outcome, { session });
			assert.ok(body.endsWith(`${link('/shop', back)} ${link('/account', account)}</p>`), body);
			assert.equal(count(body), 1, body);
		}
		const byLink = await drawn(page, { ...paid, state: 'awaiting_collection' });
		assert.match(byLink, /st-guest-note/);
		assert.equal(count(byLink), 0, byLink);
	}
});

test('a failed edition read leaves the result page with the bare account link', async () => {
	const url = 'https://shop.example/shop/complete?ref=r1&lang=zh-TW';
	// The edition's home rejects; then its home reads and the account address under it rejects.
	for (const homes of [{ '/shop/': 'en-US' }, { '/shop/': 'en-US', '/zh-tw/': 'zh-TW', '/zh-hant/': 'zh-Hant' }]) {
		const env = assets(homes);
		const read = env.ASSETS.fetch;
		let rejected = 0;
		env.ASSETS.fetch = async (req) => {
			const path = new URL(req.url).pathname;
			if (path !== '/shop/' && !homes[path]) { rejected++; throw new Error('asset read failed'); }
			return read(req);
		};
		const res = await renderCompletion(new Request(url), env, { siteId: 'site-key', apiTransport: withAccount }, { shopPath: '/shop' });
		assert.equal(res.status, 200);
		assert.ok(rejected > 0);
		const body = await drawn(await res.text(), paid);
		assert.ok(body.endsWith(`<p>${link('/account', '帳戶')}</p>`), body);
	}
});

test('no declared account page: the page and every view are as without a transport', async () => {
	const transports = [{}, { siteOwnedBuyerPages: [{ path: '/membership', method: 'GET', kind: 'membership', factsPath: '/seam/m' }] }];
	for (const url of [RETURN, 'https://shop.example/shop/complete']) {
		const before = await render(url, { transport: null });
		for (const transport of transports) assert.equal(await render(url, { transport }), before);
		assert.doesNotMatch(before, /href="[^"]*\/account"/);
	}
	const page = await render(RETURN, { transport: null });
	for (const outcome of [paid, ecpay, { state: 'pending' }, null]) {
		assert.doesNotMatch(await drawn(page, outcome), /href="[^"]*\/account"/);
	}
});

test('a language edition prefixes the account link', async () => {
	const homes = { '/shop/': 'en-US', '/zh-tw/shop/': 'zh-TW', '/zh-tw/': 'zh-TW', '/zh-hans/': 'zh-Hans', '/ja/': 'ja' };
	for (const [url, href, label] of [
		['https://shop.example/zh-tw/shop/complete?ref=r1', '/zh-tw/account', '帳戶'],
		['https://shop.example/shop/complete?ref=r1&lang=zh-CN', '/zh-hans/account', '账户'],
		['https://shop.example/shop/complete?ref=r1&lang=ja-JP', '/ja/account', 'アカウント'],
		['https://shop.example/shop/complete?ref=r1&lang=ko-KR', '/account', '계정']
	]) {
		const body = await drawn(await render(url, { homes }), paid);
		assert.ok(body.endsWith(`<p>${link(href, label)}</p>`), url + ' ' + body);
	}
});

test('an edition that has its own page at the prefixed address keeps the bare account link', async () => {
	const homes = { '/shop/': 'en-US', '/zh-tw/': 'zh-TW', '/zh-tw/account': 'zh-TW' };
	const body = await drawn(await render('https://shop.example/shop/complete?ref=r1&lang=zh-TW', { homes }), paid);
	assert.ok(body.endsWith(`<p>${link('/account', '帳戶')}</p>`), body);
});

test('the declared path is escaped', async () => {
	const transport = { siteOwnedBuyerPages: [{ ...accountRoute, path: '/a"<b' }] };
	const html = await render('https://shop.example/shop/complete', { transport });
	assert.ok(html.includes('href="/a&quot;&lt;b"'), html);
});

test('the emitted worker links the declared account page from the checkout return', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'complete-account-'));
	const contract = join(dir, 'contract.json');
	const out = join(dir, 'worker.mjs');
	writeFileSync(contract, JSON.stringify({ bindingName: 'RSP',
		checkoutResult: { path: '/checkout/success', method: 'GET', orderParam: 'order_id', outcomePath: '/api/v2/shop/checkout/outcome' },
		forward: [{ match: 'exact', value: '/checkout/success', methods: ['GET'] }],
		siteOwnedBuyerPages: [accountRoute],
		verdictEndpoint: { version: 2, path: '/seam/site-verdict-v2', param: 'path' },
		onBindingMissing: { status: 503, cacheControl: 'private, no-store' } }));
	execFileSync('node', [new URL('./emit-shop-function.mjs', import.meta.url).pathname,
		'--api-contract', contract, '--site-id', 'site-meta', '--api', 'https://api.example',
		'--shops', JSON.stringify([{ shopPath: '/shop', locale: 'zh-TW' }]),
		'--storefronts', JSON.stringify([{ path: '/shop', source: 'native' }]), '--out', out], { stdio: 'pipe' });
	const worker = (await import(pathToFileURL(out).href)).default;
	const html = await (await worker.fetch(new Request('https://shop.example/checkout/success?order_id=ord-1'), assets({ '/shop/': 'zh-TW' }))).text();
	const body = await drawn(html, paid);
	assert.ok(body.endsWith(`<p>${link('/account', '帳戶')}</p>`), body);
});
