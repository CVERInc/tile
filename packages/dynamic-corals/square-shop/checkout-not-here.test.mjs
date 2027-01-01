// The refusal for an item this page's payment provider cannot charge for, and the note under the
// cart's Checkout that names whose payment page comes next.
//
// The note is read off the panel the real mount() draws; the refusal goes through the real
// startCartCheckout.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const SOURCE = readFileSync(join(here, 'square-shop.js'), 'utf8').replace(/\nexport \{[\s\S]*?\n\};?\s*$/, '\n');

const NOT_HERE = {
	'en-US': 'This order has an item that cannot be paid for on this page. Please contact the shop.',
	'ja-JP': 'このページではお支払いいただけない商品が含まれています。ショップにお問い合わせください。',
	'zh-TW': '訂單裡有商品無法在這一頁付款，請與店家聯絡。',
	'zh-CN': '订单中有商品无法在此页面付款，请与店家联系。',
	'ko-KR': '이 페이지에서 결제할 수 없는 상품이 포함되어 있습니다. 상점에 문의해 주세요.'
};
const STRIPE = {
	'en-US': 'Payment page is provided by Stripe',
	'ja-JP': 'お支払いページは Stripe が提供します',
	'zh-TW': '付款頁由 Stripe 提供',
	'zh-CN': '付款页由 Stripe 提供',
	'ko-KR': '결제 화면은 Stripe가 제공합니다'
};
const SQUARE = {
	'en-US': 'Payment page is provided by Square (Japanese interface)',
	'ja-JP': 'お支払いページは Square が提供します',
	'zh-TW': '付款頁由 Square 提供（日文介面）',
	'zh-CN': '付款页由 Square 提供（日文界面）',
	'ko-KR': '결제 화면은 Square가 제공합니다(일본어 화면)'
};

function makeEl(tag) {
	const el = {
		tagName: String(tag).toUpperCase(), children: [], className: '', textContent: '', disabled: false, type: '', href: '',
		_attrs: Object.create(null), _qs: new Map(), _html: '',
		appendChild(c) { c.parentElement = el; el.children.push(c); return c; },
		append(...cs) { cs.forEach((c) => el.appendChild(c)); },
		setAttribute(k, v) { el._attrs[k] = String(v); },
		getAttribute(k) { return k in el._attrs ? el._attrs[k] : null; },
		removeAttribute(k) { delete el._attrs[k]; },
		addEventListener() {},
		// No edge-rendered grid and no message yet; any other selector gets a stub child.
		querySelector(sel) {
			if (sel.includes('[data-ssr]')) return null;
			if (!el._qs.has(sel)) {
				const child = makeEl('div');
				child.className = sel.replace(/^\./, '');
				el.appendChild(child);
				el._qs.set(sel, child);
			}
			return el._qs.get(sel);
		},
		querySelectorAll: () => []
	};
	el.classList = {
		add(c) { el.className = `${el.className} ${c}`.trim(); },
		remove(c) { el.className = el.className.split(/\s+/).filter((x) => x !== c).join(' '); },
		contains(c) { return el.className.split(/\s+/).includes(c); }
	};
	Object.defineProperty(el, 'innerHTML', { get() { return el._html; }, set(v) { el._html = String(v); el.children = []; el._qs = new Map(); } });
	return el;
}

const walk = (el) => [el, ...el.children.flatMap(walk)];

function load(fetchImpl) {
	const document = { createElement: makeEl, head: makeEl('head'), body: makeEl('body'), querySelectorAll: () => [], addEventListener() {}, readyState: 'complete' };
	const window = { location: { href: 'https://shop.example/shop', origin: 'https://shop.example', pathname: '/shop', search: '' } };
	return new Function('document', 'window', 'fetch',
		`${SOURCE}\nreturn { mount, readLabels, checkoutErrorMessage, startCartCheckout, localeDictionary };`
	)(document, window, fetchImpl);
}

function host(locale, attrs = {}) {
	const root = makeEl('div');
	for (const [k, v] of Object.entries({ 'data-site-id': 's_1', 'data-locale': locale, 'data-cart': '1', ...attrs })) root.setAttribute(k, v);
	return root;
}

// The note's text on the cart panel drawn from a fetched catalogue, or null when there is no note.
async function mountedNote(locale, processor, attrs) {
	const root = host(locale, attrs);
	const catalogue = {
		connected: true,
		items: [{ variation_id: 'V1', name: 'Apron', display_price: 40, currency: 'USD', variant_count: 1 }],
		...(processor ? { processor } : {})
	};
	await load(async () => ({ ok: true, status: 200, json: async () => catalogue })).mount(root);
	assert.ok(walk(root).some((e) => e.className === 'dc-square-shop-checkout'), 'the cart panel was drawn');
	const note = walk(root).find((e) => e.className === 'dc-square-shop-checkout-note');
	return note ? note.textContent : null;
}

const REFUSAL = { error: 'payment_rail_not_paired' };

for (const locale of Object.keys(NOT_HERE)) {
	test(`${locale}: payment_rail_not_paired has its own sentence`, () => {
		const { readLabels, checkoutErrorMessage } = load();
		assert.equal(checkoutErrorMessage(409, REFUSAL, readLabels(host(locale))), NOT_HERE[locale]);
	});
}

test('every other answer keeps its sentence', () => {
	const { readLabels, checkoutErrorMessage } = load();
	const labels = readLabels(host('en-US'));
	const say = (status, payload) => checkoutErrorMessage(status, payload, labels);
	assert.equal(say(409, { error: 'client_request_ref already in use' }), labels.checkoutAgain);
	assert.equal(say(409, { ok: false, reason: 'sold_out', items: [] }), labels.checkoutAgain);
	assert.equal(say(409, { ok: false, reason: 'unavailable', items: [] }), labels.checkoutUnavailable);
	assert.equal(say(409, { error: 'payment_rail_not_paired: more' }), labels.checkoutAgain);
	assert.equal(say(409, { error: 'constructor' }), labels.checkoutAgain);
	assert.equal(say(409, null), labels.checkoutAgain);
	assert.equal(say(400, REFUSAL), labels.checkoutError);
});

test('the refused cart shows the sentence, and the page may bring its own', async () => {
	const refused = async () => ({ ok: false, status: 409, json: async () => REFUSAL });
	for (const [attrs, sentence] of [[{}, NOT_HERE['zh-TW']], [{ 'data-checkout-not-here-label': 'Ask us.' }, 'Ask us.']]) {
		const { readLabels, startCartCheckout } = load(refused);
		const surface = makeEl('div');
		const button = surface.appendChild(makeEl('button'));
		await startCartCheckout('', '', new Map([['V1', 1]]), false, button, readLabels(host('zh-TW', attrs)), new Map(), 's_1');
		assert.equal(surface.querySelector('.dc-square-shop-msg').textContent, sentence);
	}
});

for (const locale of Object.keys(STRIPE)) {
	test(`${locale}: the note names the provider the page declares, else the fetched catalogue's`, async () => {
		assert.equal(await mountedNote(locale, undefined, { 'data-payment-rail': 'stripe' }), STRIPE[locale]);
		assert.equal(await mountedNote(locale, 'stripe'), STRIPE[locale]);
		assert.equal(await mountedNote(locale, undefined, { 'data-payment-rail': 'square' }), SQUARE[locale]);
		assert.equal(await mountedNote(locale, undefined), SQUARE[locale]);
	});
}

test("the page's rail wins over the catalogue's processor, and an unknown one reads as before", async () => {
	assert.equal(await mountedNote('en-US', 'stripe', { 'data-payment-rail': 'square' }), SQUARE['en-US']);
	assert.equal(await mountedNote('en-US', 'square', { 'data-payment-rail': 'stripe' }), STRIPE['en-US']);
	assert.equal(await mountedNote('en-US', 'square'), SQUARE['en-US']);
	assert.equal(await mountedNote('en-US', 'other'), SQUARE['en-US']);
	assert.equal(await mountedNote('en-US', undefined, { 'data-payment-rail': 'other' }), SQUARE['en-US']);
});

test('an explicit data-checkout-note decides, the empty string included', async () => {
	for (const attrs of [{}, { 'data-payment-rail': 'stripe' }]) {
		assert.equal(await mountedNote('en-US', 'stripe', { ...attrs, 'data-checkout-note': '' }), null);
		assert.equal(await mountedNote('en-US', 'stripe', { ...attrs, 'data-checkout-note': 'Custom note' }), 'Custom note');
	}
});
