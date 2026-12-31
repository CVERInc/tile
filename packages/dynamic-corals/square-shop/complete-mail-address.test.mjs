import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderCompletion } from './shop-function-template.js';
import { formatMoney } from './product-page-core.js';

// The page after payment names the address the confirmation went to when the outcome read gives one:
// the paid summary, the paid ECPay view and cash on delivery placed. Without it the sentence is the
// one that names no address.

// The emitted worker has product-page-core.js prepended; a direct import has to supply these two.
const core = readFileSync(new URL('./product-page-core.js', import.meta.url), 'utf8');
globalThis.escHtml = new Function(core.match(/function escHtml\([\s\S]*?\n}/)[0] + '; return escHtml;')();
globalThis.formatMoney = formatMoney;

// language → [summary without, summary with, ECPay without, ECPay with]
const TEXTS = {
	'en-US': ['An order confirmation was emailed to you.', 'An order confirmation was emailed to {email}.', 'A confirmation email is on its way.', 'A confirmation email is on its way to {email}.'],
	'ja-JP': ['ご注文確認メールをお送りしました。', 'ご注文確認メールを {email} にお送りしました。', '確認メールをお送りします。', '確認メールを {email} にお送りします。'],
	'zh-TW': ['訂單確認信已寄到你的電子郵件。', '訂單確認信已寄到 {email}。', '確認信會寄到你填的電子郵件。', '確認信會寄到 {email}。'],
	'zh-CN': ['订单确认信已寄到你的电子邮件。', '订单确认信已发到 {email}。', '确认信会发到你填写的电子邮箱。', '确认信会发到 {email}。'],
	'ko-KR': ['주문 확인 이메일을 보내 드렸습니다.', '주문 확인 이메일을 {email} 주소로 보내 드렸습니다.', '확인 이메일을 곧 보내 드립니다.', '확인 이메일을 {email} 주소로 곧 보내 드립니다.']
};
const ADDRESS = 'buyer@example.com';
const named = (text, address = ADDRESS) => text.split('{email}').join(address);

const shellFor = (lang, div) => `<!doctype html><html lang="${lang}"><head><title>Shop</title></head><body><main>${div}</main></body></html>`;
async function render(lang, { query = '', div = 'GRID' } = {}) {
	const env = { ASSETS: { fetch: async (req) => (new URL(req.url).pathname === '/shop/' ? new Response(shellFor(lang, div)) : new Response('not found', { status: 404 })) } };
	return (await renderCompletion(new Request('https://shop.example/shop/complete?ref=r1' + query), env, { siteId: 'site-key' }, { shopPath: '/shop' })).text();
}

// Run the page's own script against one outcome answer.
async function drawn(html, outcome, session = {}, fetched = []) {
	const script = html.match(/<script>(\(function\(\)\{const C=[\s\S]*?)<\/script>/)[1];
	const nodes = { 'dc-shop-outcome': { innerHTML: '' }, 'dc-shop-heading': { textContent: '' } };
	const doc = { title: '', getElementById: (id) => nodes[id], createElement: () => ({ set textContent(v) { this._t = v; }, get innerHTML() { return String(this._t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); } }) };
	const storage = (data) => ({ getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = v; }, removeItem: (k) => { delete data[k]; } });
	const fetchFn = async (url) => (fetched.push(url), { ok: true, json: async () => ({ ok: true, ...outcome }) });
	new Function('document', 'fetch', 'localStorage', 'window', 'CustomEvent', 'setTimeout', script)(doc, fetchFn, storage({}), { dispatchEvent() {}, sessionStorage: storage({ ...session }) }, class {}, () => {});
	await new Promise((r) => setImmediate(r));
	return nodes['dc-shop-outcome'].innerHTML;
}

const paid = { state: 'paid', order_ref: 'order-1', currency: 'TWD', total_minor: 1000, lines: [] };
const ecpay = { ...paid, invoice: { state: 'issued', invoice_no: 'AB1' } };
const placed = { ...paid, state: 'awaiting_collection' };
const note = { order_id: 'order-2', sub_type: 'FAMIC2C', logistics_type: 'CVS', fee_minor: 60, currency: 'TWD', cod: true, total_minor: 1060, lines: [] };
const TAB = { 'dc-native-ecpay:r1': JSON.stringify(note) };
const RETURN = '&merchant_trade_no=T1';

// name → [outcome, where the page was opened, sentence index, the paragraph's opening tag]
const VIEWS = {
	'paid summary': [paid, {}, 0, '<p>'],
	'paid ECPay': [ecpay, { query: RETURN }, 2, '<p class="st-note">'],
	'cash on delivery placed': [placed, { session: TAB }, 2, '<p class="st-note">']
};

for (const [lang, texts] of Object.entries(TEXTS)) {
	for (const [name, [outcome, at, i, open]] of Object.entries(VIEWS)) {
		test(`${lang}, ${name}: the sentence names the address the answer gives`, async () => {
			const page = await render(lang, at);
			const plain = await drawn(page, outcome, at.session);
			assert.equal(plain.split(`${open}${texts[i]}</p>`).length, 2, plain);
			const body = await drawn(page, { ...outcome, confirmation_mail_to: ADDRESS }, at.session);
			assert.equal(body, plain.replace(texts[i], named(texts[i + 1])));
		});

		test(`${lang}, ${name}: no address without one, and no sentence when no mail is sent`, async () => {
			const page = await render(lang, at);
			const plain = await drawn(page, outcome, at.session);
			for (const to of ['', null, true, ['a@example.com']]) {
				assert.equal(await drawn(page, { ...outcome, confirmation_mail_to: to }, at.session), plain, String(to));
			}
			const none = await drawn(page, { ...outcome, confirmation_mail: 'none', confirmation_mail_to: ADDRESS }, at.session);
			assert.equal(none, plain.replace(`${open}${texts[i]}</p>`, ''));
			assert.ok(!none.includes(ADDRESS), none);
		});
	}
}

test('markup and replacement patterns in the address are text', async () => {
	const address = '<img src=x onerror=a()>$&{email}@example.com';
	const shown = '&lt;img src=x onerror=a()&gt;$&amp;{email}@example.com';
	for (const [outcome, at, i] of Object.values(VIEWS)) {
		const body = await drawn(await render('en-US', at), { ...outcome, confirmation_mail_to: address }, at.session);
		assert.ok(body.includes(named(TEXTS['en-US'][i + 1], shown)), body);
		assert.ok(!body.includes('<img'), body);
	}
});

test('the views opened by link, refunded, pending and canceled show no address', async () => {
	const cases = [[ecpay, {}], [placed, {}], [{ ...paid, state: 'refunded' }, {}], [{ state: 'pending' }, {}], [{ state: 'canceled' }, {}], [{ ...ecpay, state: 'refunded' }, { query: RETURN }]];
	for (const [outcome, at] of cases) {
		const body = await drawn(await render('en-US', at), { ...outcome, confirmation_mail_to: ADDRESS });
		assert.ok(!body.includes(ADDRESS), outcome.state + ' ' + body);
	}
});

test('an Owner\'s own receipt sentence stays and the address follows it', async () => {
	const div = '<div data-dynamic-coral="square-shop" data-complete-receipt="Check your inbox."></div>';
	const page = await render('en-US', { div });
	const plain = await drawn(page, paid);
	assert.ok(plain.includes('<p>Check your inbox.</p>'), plain);
	const body = await drawn(page, { ...paid, confirmation_mail_to: '<b>@example.com' });
	assert.equal(body, plain.replace('<p>Check your inbox.</p>', '<p>Check your inbox. <span>&lt;b&gt;@example.com</span></p>'));
});

test('the outcome read the script makes asks for the address', async () => {
	const asked = async (query, session) => {
		const fetched = [];
		await drawn(await render('en-US', { query }), paid, session, fetched);
		assert.equal(fetched.length, 1);
		return new URL(fetched[0], 'https://shop.example').searchParams;
	};
	for (const [query, session, ref, stripe] of [
		['', {}, 'r1', null],
		['&session_id=cs_test_a1', {}, 'r1', 'cs_test_a1'],
		[RETURN, TAB, 'order-2', null]
	]) {
		const params = await asked(query, session);
		assert.deepEqual(params.getAll('mail'), ['address'], query);
		assert.equal(params.get('ref'), ref, query);
		assert.equal(params.get('session_id'), stripe, query);
		assert.equal(params.get('lines'), 'full', query);
	}
});
