import test from 'node:test';
import assert from 'node:assert/strict';
import { renderCompletion } from './shop-function-template.js';
import { formatMoney } from './product-page-core.js';

// The emitted worker has the render core prepended; stand in for that here.
globalThis.formatMoney = formatMoney;

// Runs the emitted completion script against one paid outcome and returns the buyer-visible body.
async function paidBody(lang, outcome) {
	const env = { ASSETS: { fetch: async () => new Response(`<!doctype html><html lang="${lang}"><head><title>Shop</title></head><body><main>GRID</main></body></html>`) } };
	const html = await (await renderCompletion(new Request('https://shop.example/shop/complete?ref=ref-9'), env, { siteId: 'site-key' }, { shopPath: '/shop', lang })).text();
	const script = html.match(/<script>(\(function\(\)\{const C=[\s\S]*?)<\/script>/)[1];
	const nodes = { 'dc-shop-outcome': { innerHTML: '' }, 'dc-shop-heading': { textContent: '' } };
	const doc = { title: '', getElementById: (id) => nodes[id], createElement: () => ({ set textContent(v) { this._t = v; }, get innerHTML() { return String(this._t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); } }) };
	const store = {};
	const localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } };
	const fetchFn = async () => ({ ok: true, json: async () => ({ ok: true, state: 'paid', order_ref: 'ord-1', ...outcome }) });
	new Function('document', 'fetch', 'localStorage', 'window', 'CustomEvent', 'setTimeout', script)(doc, fetchFn, localStorage, { dispatchEvent() {} }, class { }, () => {});
	await new Promise((r) => setImmediate(r));
	return nodes['dc-shop-outcome'].innerHTML;
}

const decode = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');

test('a TWD order on a zh-TW page names the currency like the product page', async () => {
	const body = decode(await paidBody('zh-TW', { total_minor: 30000, currency: 'TWD', lines: [{ name: 'Tee', qty: 1, amount_minor: 30000 }] }));
	const expected = formatMoney({ minor: 30000, currency: 'TWD', locale: 'zh-TW' });
	assert.match(expected, /TWD|NT\$/);
	assert.ok(body.includes(`: ${expected}</p>`), body);
	assert.ok(body.includes(`— ${expected}</li>`), body);
	assert.doesNotMatch(body, /(^|[^A-Za-z$])\$300\.00/);
});

test('a JPY order on a ja-JP page is not divided by 100', async () => {
	const body = decode(await paidBody('ja-JP', { total_minor: 1200, currency: 'JPY', lines: [] }));
	const expected = formatMoney({ minor: 1200, currency: 'JPY', locale: 'ja-JP' });
	assert.match(expected, /¥1,200/);
	assert.ok(body.includes(expected), body);
	assert.doesNotMatch(body, /¥12(?![,\d])/);
});

test('a USD order on an en-US page matches the product page formatting', async () => {
	const body = decode(await paidBody('en-US', { total_minor: 3800, currency: 'USD', lines: [] }));
	assert.ok(body.includes(formatMoney({ minor: 3800, currency: 'USD', locale: 'en-US' })), body);
});

// tile#444: the page only has the stored minor amount, so a code Intl refuses (or the runtime does
// not list) gets no price at all, rather than the raw 500 or a guessed 5.00.
test('an invalid currency code shows no amount instead of breaking the page', async () => {
	for (const currency of ['not-a-code', 'ZZZ']) {
		const body = decode(await paidBody('en-US', { total_minor: 500, currency, lines: [] }));
		assert.ok(body.length > 0, 'the page still renders');
		assert.ok(!body.includes('500') && !body.includes('5.00'), body);
	}
});

// The result page's own copy of the rule (formatMoney inlined as text) runs the whole table; the
// decimals are written out here. A stored 500000 reads 500,000 / 5,000.00 / 500.000.
const DIGITS_TABLE = [
	['500,000', 'BIF CLP DJF GNF JPY KMF KRW MGA PYG RWF VND VUV XAF XOF XPF'],
	['500.000', 'BHD JOD KWD LYD OMR TND'],
	['5,000.00', 'AFN ALL COP HUF IDR IQD IRR KPW LAK LBP MMK PKR SLL SOS SYP YER ISK UGX USD TWD']
];
for (const [want, list] of DIGITS_TABLE) {
	for (const code of list.split(' ')) {
		test(`${code}: the inlined formatter prints a stored 500000 as ${want}`, async () => {
			const body = decode(await paidBody('en-US', { total_minor: 500000, currency: code, lines: [{ name: 'Tee', qty: 1, amount_minor: 500000 }] }));
			const line = body.match(/— ([^<]*)<\/li>/)[1];
			assert.equal(line.replace(/^\D+/, ''), want, line);
		});
	}
}
