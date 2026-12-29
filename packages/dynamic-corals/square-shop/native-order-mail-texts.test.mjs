import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { formatMoney } from './product-page-core.js';
import { renderCompletion } from './shop-function-template.js';

// What the native shop says about the order confirmation mail. A Site may send none for an order paid
// online; the checkout answer then says `confirmation_mail: "none"`. An answer without the field is
// mailed. Texts that cannot know the answer hold in both cases.

globalThis.formatMoney = formatMoney;

const TEXTS = {
	en: {
		mailSent: 'A confirmation email is on its way.', guestNote: 'Viewed from the link in your email.', guestCardBody: 'This page does not show recipient or contact details.',
		emailLabel: 'Email for updates about your order', storeChosen: 'Your confirmation email names the store.',
		unknown: 'This page appears after you complete a payment. If you paid, sign in to your account to see the order, or check whether the shop sent you an email. You can also return to the shop.',
		shipNote: 'You get an email about the shipment.',
	},
	ja: {
		mailSent: '確認メールをお送りします。', guestNote: 'メールのリンクから表示しています。', guestCardBody: 'このページには受取人と連絡先は表示されません。',
		emailLabel: 'メールアドレス（ご注文に関するお知らせの送付先）', storeChosen: '確認メールに店舗が記載されます。',
		unknown: 'このページはお支払いの後に表示されます。お支払い済みの場合は、アカウントにログインしてご注文をご確認いただくか、ショップからのメールが届いていないかご確認ください。ショップに戻ることもできます。',
		shipNote: '発送についてはメールでお知らせします。',
	},
	'zh-Hant-TW': {
		mailSent: '確認信會寄到你填的電子郵件。', guestNote: '從信中的連結查看。', guestCardBody: '這一頁不顯示收件人與聯絡資料。',
		emailLabel: '電子郵件（接收訂單通知）', storeChosen: '確認信會寫明取貨門市。',
		unknown: '這一頁會在付款完成後顯示。若你已付款，請登入帳戶確認訂單，或看看有沒有收到商店寄來的信。你也可以返回商店。',
		shipNote: '出貨進度會寄信通知。',
	},
	'zh-Hans': {
		mailSent: '确认信会发到你填写的电子邮箱。', guestNote: '通过邮件里的链接查看。', guestCardBody: '这一页不显示收件人与联系信息。',
		emailLabel: '电子邮箱（接收订单通知）', storeChosen: '确认信会写明取货门店。',
		unknown: '这一页会在付款完成后显示。若你已付款，请登录账户确认订单，或看看有没有收到商店发来的邮件。你也可以返回商店。',
		shipNote: '发货进度会发邮件通知。',
	},
	ko: {
		mailSent: '확인 이메일을 곧 보내 드립니다.', guestNote: '이메일의 링크로 연 페이지입니다.', guestCardBody: '이 페이지에는 받는 분과 연락처 정보가 표시되지 않습니다.',
		emailLabel: '주문 알림을 받을 이메일', storeChosen: '확인 이메일에 픽업 매장이 적혀 있습니다.',
		unknown: '이 페이지는 결제를 완료한 후에 표시됩니다. 결제하셨다면 계정에 로그인해 주문을 확인하거나, 상점에서 보낸 이메일이 있는지 확인해 주세요. 상점으로 돌아갈 수도 있습니다.',
		shipNote: '배송 소식은 이메일로 알려 드립니다.',
	},
};
const LANGS = Object.keys(TEXTS);
const shell = (lang) => `<!doctype html><html lang="${lang}"><head><title>Shop</title></head><body><main>GRID</main></body></html>`;

// ── the ECPay result page ────────────────────────────────────────────────────────────────────────
async function resultBody(lang, outcome, { query = '', session = {} } = {}) {
	const env = { ASSETS: { fetch: async () => new Response(shell(lang)) } };
	const html = await (await renderCompletion(new Request('https://site.example/shop/complete?ref=tile-1' + query), env, { siteId: 'site-tea' }, { shopPath: '/shop' })).text();
	const script = html.match(/<script>(\(function\(\)\{const C=[\s\S]*?)<\/script>/)[1];
	const nodes = { 'dc-shop-outcome': { innerHTML: '' }, 'dc-shop-heading': { textContent: '' } };
	const document = { title: '', getElementById: (id) => nodes[id], createElement: () => ({ set textContent(v) { this.t = v; }, get innerHTML() { return String(this.t).replace(/&/g, '&amp;').replace(/</g, '&lt;'); } }) };
	const storage = (kept) => ({ getItem: (k) => (k in kept ? kept[k] : null), setItem: (k, v) => { kept[k] = v; }, removeItem: (k) => { delete kept[k]; } });
	const fetch = async () => ({ ok: true, json: async () => ({ ok: true, ...outcome }) });
	new Function('document', 'fetch', 'localStorage', 'window', 'CustomEvent', 'setTimeout', script)(document, fetch, storage({}), { dispatchEvent() {}, sessionStorage: storage({ ...session }) }, class { }, () => {});
	await new Promise((r) => setImmediate(r));
	return nodes['dc-shop-outcome'].innerHTML;
}
const line = { name: 'Tea bowl', qty: 1, amount_minor: 120000 };
const PAID = { state: 'paid', order_ref: 'order-1', currency: 'TWD', total_minor: 126000, lines: [line], invoice: { state: 'issued', invoice_no: 'AB12345678', allowance_total: 0 } };
const PLACED = { ...PAID, state: 'awaiting_collection', invoice: { state: 'intended', invoice_no: null, allowance_total: 0 } };
const TAB = { 'dc-native-ecpay:tile-1': JSON.stringify({ order_id: 'order-1', sub_type: 'UNIMARTC2C', logistics_type: 'CVS', fee_minor: 6000, currency: 'TWD', invoice: true, cod: true, total_minor: 126000, lines: [line] }) };
// Every way to the two views that name the mail.
const VIEWS = {
	'paid by card, back from ECPay': [PAID, { query: '&merchant_trade_no=T1' }],
	'paid by card, in the tab that ordered': [PAID, { session: TAB }],
	'pay on pickup, the server\'s state': [PLACED, { session: TAB }],
	'pay on pickup, this tab\'s note on a pending answer': [{ state: 'pending' }, { session: TAB }],
};

for (const lang of LANGS) {
	for (const [name, [outcome, at]] of Object.entries(VIEWS)) {
		test(`${lang}, ${name}: the mail sentence is there unless the answer says none`, async () => {
			const sentence = `<p class="st-note">${TEXTS[lang].mailSent}</p>`;
			const today = await resultBody(lang, outcome, at);
			assert.equal(today.split(sentence).length, 2, 'an answer without the field is mailed: ' + today);
			for (const other of ['sent', '', null, true]) assert.equal(await resultBody(lang, { ...outcome, confirmation_mail: other }, at), today, String(other));
			const none = await resultBody(lang, { ...outcome, confirmation_mail: 'none' }, at);
			assert.equal(none, today.replace(sentence, ''), 'the sentence and its paragraph go, nothing else');
			assert.doesNotMatch(none, /<p[^>]*><\/p>/);
		});
	}
	test(`${lang}: an order opened by its link says nothing about a confirmation`, async () => {
		for (const outcome of [PAID, PLACED, { ...PAID, confirmation_mail: 'none' }]) {
			const body = await resultBody(lang, outcome);
			assert.ok(body.startsWith(`<p class="st-note">${TEXTS[lang].guestNote}</p>`), body);
			assert.ok(body.endsWith(`<div class="st-cell st-guest-note"><p class="st-note">${TEXTS[lang].guestCardBody}</p></div>`), body);
			assert.ok(!body.includes(TEXTS[lang].mailSent));
		}
	});
	test(`${lang}: a parcel to a pickup store promises mail about the shipment, as a home delivery does`, async () => {
		for (const sub_type of ['UNIMARTC2C', 'FAMIC2C', 'HILIFEC2C', 'OKMARTC2C', 'TCAT', 'POST']) {
			for (const at of [{}, { query: '&merchant_trade_no=T1' }]) {
				const body = await resultBody(lang, { ...PAID, shipment: { state: 'pending', sub_type } }, at);
				assert.match(body, new RegExp(`<p class="st-note">[^<]+ · ${TEXTS[lang].shipNote}</p>`), sub_type);
			}
		}
	});
	test(`${lang}: a page that cannot tell the order's state does not say a confirmation was sent`, async () => {
		const body = `<p>${TEXTS[lang].unknown}</p><p><a class="st-runtime-action" href="/shop">`;
		for (const outcome of [{ state: 'unknown' }, { state: 'unknown', confirmation_mail: 'none' }, { ok: false }]) {
			const drawn = await resultBody(lang, outcome);
			assert.ok(drawn.startsWith(body), drawn);
		}
	});
}

// ── the product page: the email field and the chosen pickup store ────────────────────────────────
const temp = mkdtempSync(path.join(os.tmpdir(), 'native-order-mail-texts-'));
const contract = path.join(temp, 'contract.json');
writeFileSync(contract, JSON.stringify({
	bindingName: 'RSP',
	checkoutResult: { path: '/checkout/success', method: 'GET', orderParam: 'order_id', outcomePath: '/api/v2/shop/checkout/outcome' },
	forward: [{ match: 'prefix', value: '/api/', methods: ['GET', 'POST'] }, { match: 'exact', value: '/checkout/success', methods: ['GET'] }],
	verdictEndpoint: { version: 2, path: '/seam/site-verdict-v2', param: 'path' },
	onBindingMissing: { status: 503, cacheControl: 'private, no-store' },
}));
const out = path.join(temp, 'worker.mjs');
execFileSync('node', [path.join(path.dirname(fileURLToPath(import.meta.url)), 'emit-shop-function.mjs'), '--api-contract', contract, '--site-id', 'site-tea', '--storefronts', JSON.stringify([{ path: '/shop', source: 'native' }]), '--api', 'https://api.example', '--out', out], { stdio: 'pipe' });
const worker = (await import(pathToFileURL(out).href)).default;
const bowl = {
	slug: 'tea-bowl',
	copy: { name: 'Tea bowl', description_html: '', image_ref: '/bowl.jpg', media: [{ url: '/bowl.jpg' }], requires_shipping: true },
	commerce: { sku: 'bowl-sku', product_id: 'p1', variant_id: 'v1', currency: 'TWD', unit_price: 120000, tracked: true, available: 3, reserved: 0, status: 'IN_STOCK' },
};
const productHtml = async (lang) => (await worker.fetch(new Request('https://site.example/shop/tea-bowl'), { ASSETS: { fetch: async () => new Response(shell(lang)) }, RSP: { fetch: async () => Response.json({ ok: true, source: 'native', item: bowl }) } })).text();
const CVS = { sub_type: 'UNIMARTC2C', logistics_type: 'CVS', fee_minor: 6000, free_threshold_minor: null, cod_available: true };
const HOME = { sub_type: 'TCAT', logistics_type: 'HOME', fee_minor: 12000, free_threshold_minor: null, cod_available: true };

// The in-page checkout as the buyer has it back from the store map, or on a first visit.
async function sheet(lang, { store = '', pay = 'card' } = {}) {
	const script = [...(await productHtml(lang)).matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.startsWith('(function nativeEcpayCheckoutClient('));
	const kept = { 'dc-native-ecpay-draft:bowl-sku': JSON.stringify({ ship: 'UNIMARTC2C', pay, inv: 'carrier_ecpay', v: {} }) };
	const listeners = {};
	const element = (id) => ({ hidden: false, innerHTML: '', textContent: '', addEventListener(t, h) { listeners[`${id}:${t}`] = h; }, setAttribute() {}, removeAttribute() {}, querySelector: () => null });
	const button = element('button'), panel = element('panel');
	const document = { documentElement: { lang }, activeElement: null, querySelector: (s) => ({ '[data-native-ecpay-sku]': button, '[data-native-ecpay-checkout]': panel }[s] || null), querySelectorAll: () => [] };
	const href = 'https://site.example/shop/tea-bowl' + (store && `?store_ref=${store}`);
	const window = { sessionStorage: { getItem: (k) => kept[k] ?? null, setItem() {}, removeItem() {} } };
	const fetch = async (u) => ({ ok: u.includes('/delivery-options'), status: 200, json: async () => ({ ok: true, currency: 'TWD', options: [CVS, HOME] }) });
	new Function('document', 'window', 'fetch', 'location', 'history', script)(document, window, fetch, { origin: 'https://site.example', pathname: '/shop/tea-bowl', href }, { state: null, replaceState() {} });
	const settle = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); };
	if (!store) listeners['button:click']();
	await settle();
	return {
		html: () => panel.innerHTML,
		store: () => panel.innerHTML.match(/<div class="st-store"><div>([\s\S]*?)<\/div>/)?.[1],
		async choose(name, value) { listeners['panel:change']({ target: { type: 'radio', name: `dc-ecpay-${name}`, value, getAttribute: () => null } }); await settle(); },
	};
}

for (const lang of LANGS) {
	test(`${lang}: the email field asks for an address for news about the order, in the sheet and beside Buy`, async () => {
		const html = await productHtml(lang);
		assert.equal(html.split(`"emailLabel":"${TEXTS[lang].emailLabel}"`).length, 3, 'both checkout scripts carry it');
		assert.ok((await sheet(lang)).html().includes(`<label class="st-field-label" for="dc-ecpay-email">${TEXTS[lang].emailLabel}</label>`));
	});

	test(`${lang}: the note beside a chosen store is there only while pay on pickup is chosen`, async () => {
		const note = `<span class="st-note">${TEXTS[lang].storeChosen}</span>`;
		const s = await sheet(lang, { store: 'store-77' });
		const bare = s.store();
		assert.match(bare, /^<strong>[^<]+<\/strong>$/, 'card: the store box holds its heading and no empty element');
		await s.choose('pay', 'cod');
		assert.equal(s.store(), bare + note);
		await s.choose('pay', 'card');
		assert.equal(s.store(), bare);
		const back = await sheet(lang, { store: 'store-77', pay: 'cod' });
		assert.equal(back.store(), bare + note, 'back from the store map with pay on pickup kept');
	});
}

test('before a store is chosen the box says where to pick one, whatever the payment', async () => {
	const s = await sheet('zh-Hant-TW');
	const before = s.store();
	assert.equal(before, '<strong>選門市</strong><span class="st-note">到綠界地圖選</span>');
	await s.choose('pay', 'cod');
	assert.equal(s.store(), before);
});
