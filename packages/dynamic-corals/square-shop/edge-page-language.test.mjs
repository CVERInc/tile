// The two pages a provider shop gets from the edge, the product page and the grid, read the language
// of the site: what the shop's own coral div names, then (product page only) what the build names
// for the shop, then what the page declares, then English. A page in English, and a page that
// declares no language, are byte for byte what they were (./fixtures/edge-english-before.json).
//
// Every page here comes out of an emitted Worker (./fixtures/edge-language-worker.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { localeDictionary } from './square-shop.js';
import { ask, CORAL, emitWorker, englishAnswers, GONE, PLANS, shell, TEE, YEN } from './fixtures/edge-language-worker.mjs';

const { worker, source } = await emitWorker();
const BEFORE = JSON.parse(readFileSync(new URL('./fixtures/edge-english-before.json', import.meta.url), 'utf8'));

const WORDS = {
	en: { add: 'Add to cart', added: 'Added ✓', cart: '3 in cart · View cart →', shop: 'Shop', option: 'Option', options: 'Choose options', buy: 'Buy', product: 'Product', soldOut: 'Sold out', subscribe: 'Subscribe', month: '/ month', yen: 'JPY 1,400', tax: 'incl. tax' },
	ja: { add: 'カートに追加', added: '追加しました ✓', cart: 'カートに 3 点 · カートを見る →', shop: 'ショップ', option: 'オプション', options: 'オプションを選択', buy: '購入', product: '商品', soldOut: '売り切れ', subscribe: '定期購入', month: '/ 月', yen: '¥1,400', tax: '税込' },
	'zh-TW': { add: '加入購物車', added: '已加入 ✓', cart: '購物車內 3 件 · 查看購物車 →', shop: '商店', option: '規格', options: '選擇規格', buy: '購買', product: '商品', soldOut: '已售完', subscribe: '訂閱', month: '/ 月', yen: 'JPY 1,400', tax: '含稅' },
	'zh-CN': { add: '加入购物车', added: '已加入 ✓', cart: '购物车内 3 件 · 查看购物车 →', shop: '商店', option: '规格', options: '选择规格', buy: '购买', product: '商品', soldOut: '已售罄', subscribe: '订阅', month: '/ 月', yen: 'JPY 1,400', tax: '含税' },
	ko: { add: '장바구니에 담기', added: '담았습니다 ✓', cart: '장바구니에 3개 · 장바구니 보기 →', shop: '상점', option: '옵션', options: '옵션 선택', buy: '구매하기', product: '상품', soldOut: '품절', subscribe: '구독하기', month: '/ 월', yen: 'JPY 1,400', tax: '세금 포함' }
};
const LOCALE_OF = { en: 'en-US', ja: 'ja-JP', 'zh-TW': 'zh-TW', 'zh-CN': 'zh-CN', ko: 'ko-KR' };
// [what the page declares, the language it reads]
const DECLARED = [['ja', 'ja'], ['ja-JP', 'ja'], ['zh-Hant', 'zh-TW'], ['zh-TW', 'zh-TW'], ['zh-Hans', 'zh-CN'], ['zh-CN', 'zh-CN'], ['ko', 'ko'], ['ko-KR', 'ko'], ['en', 'en'], ['en-US', 'en'], ['fr', 'en'], ['zh', 'en'], [null, 'en']];

const text = (html, re) => { const m = html.match(re); assert.ok(m, String(re)); return m[1].replace(/\u00a0/g, ' '); };
const crumb = (html) => text(html, /<nav class="dc-pp-crumb"[^>]*><a [^>]*>([^<]*)<\/a>/);
const addButton = (html) => text(html, /<button [^>]*data-dc-add [^>]*>([^<]*)<\/button>/);
const jsonLd = (html) => text(html, /<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
const gridControls = (html) => [...html.matchAll(/class="dc-square-shop-buy"[^>]*>([^<]*)</g)].map((m) => m[1]);
const cartScript = (html) => text(html, /<script type="module">\n(const PREFIX = [\s\S]*?)<\/script>/);

// The page's own cart script on a basket of two, then one press of Add: what the cart link and the
// button say after it.
function afterAdd(html) {
	const stub = (attrs = {}) => ({ attrs, hidden: false, textContent: '', handlers: {}, getAttribute(n) { return this.attrs[n] ?? null; }, setAttribute(n, v) { this.attrs[n] = v; }, addEventListener(t, f) { this.handlers[t] = f; }, appendChild() {} });
	const variants = JSON.parse(text(html, /data-variants="([^"]*)"/).replace(/&quot;/g, '"'));
	const add = stub(), link = stub();
	const root = { ...stub({ 'data-guild-id': 'g1', 'data-shop-path': '/shop', 'data-variants': JSON.stringify(variants) }), querySelector: (s) => ({ '[data-dc-add]': add, '[data-dc-cartlink]': link })[s] || null, querySelectorAll: () => [] };
	const basket = { 'dc-square-shop-cart:g1': JSON.stringify([[variants[0].id, 2]]) };
	new Function('document', 'window', 'localStorage', 'setTimeout', 'clearTimeout', cartScript(html))(
		{ querySelector: (s) => (s === '[data-dc-product]' ? root : null) }, { dispatchEvent() {} },
		{ getItem: (k) => basket[k] ?? null, setItem: (k, v) => { basket[k] = v; } }, () => 0, () => {});
	add.handlers.click();
	return { link: link.textContent, button: add.textContent };
}

async function assertProductPage(w, key, opts, label, words = WORDS[key]) {
	const { status, body } = await ask(w, '/shop/tee', opts);
	assert.equal(status, 200, label);
	assert.equal(crumb(body), words.shop, label);
	assert.equal(addButton(body), words.add, label);
	assert.equal(text(body, /<label class="dc-pp-variant"><span>([^<]*)</), words.option, label);
	assert.equal(text(body, /<option [^>]*>([^<]*)</), words.option, label + ': an option without a name of its own');
	assert.deepEqual(afterAdd(body), { link: words.cart, button: words.added }, label);
	const gone = (await ask(w, '/shop/gone', { ...opts, item: GONE })).body;
	assert.equal(addButton(gone), words.soldOut, label);
	assert.match(gone, new RegExp(`<title>${words.product} — Fixture</title>`), label);
}
async function assertGrid(w, key, opts, label, words = WORDS[key]) {
	const cart = (await ask(w, '/shop', opts)).body;
	assert.deepEqual(gridControls(cart), [words.options, words.add, words.soldOut], label);
	const instant = (await ask(w, '/shop', { ...opts, html: opts.html.replace(' data-cart="1"', '') })).body;
	assert.deepEqual(gridControls(instant), [words.options, words.buy, words.soldOut], label);
}

for (const [lang, key] of DECLARED) {
	test(`a page declaring ${lang ?? 'no language'}: the product page and the grid read ${key}`, async () => {
		const html = shell(lang);
		await assertProductPage(worker, key, { html }, 'product page');
		await assertGrid(worker, key, { html }, 'grid');
		await assertGrid(worker, key, { html: shell(lang, CORAL('data-locale="" data-shop-locale=""')) }, 'grid, with empty attributes');
	});

	test(`a page declaring ${lang ?? 'no language'}: money, tax word and plan are written in ${key}`, async () => {
		const words = WORDS[key];
		const html = shell(lang);
		const page = (await ask(worker, '/shop/yen', { html, item: YEN, plans: [{ ...PLANS[0], product_id: 'p2' }] })).body;
		assert.equal(text(page, /data-dc-price>([\s\S]*?)<\/p>/), `${words.yen}<small class="dc-tax-inclusive">${words.tax}</small>`);
		assert.match(page, new RegExp(`data-dc-subscribe>${words.subscribe}<`));
		assert.ok(text(page, /<div class="dc-pp-plan"[^>]*><p class="dc-pp-price">([^<]*)</).endsWith(words.month));
		assert.match(page, new RegExp(`^const LOCALE = "${LOCALE_OF[key]}";$`, 'm'));
		const grid = (await ask(worker, '/shop', { html, plans: PLANS })).body.replace(/\u00a0/g, ' ');
		assert.ok(grid.includes(`${words.yen}<small class="dc-tax-inclusive">${words.tax}</small>`));
		assert.match(grid, new RegExp(`dc-square-shop-subscribe">${words.subscribe}<`));
	});
}

test('the structured data and the other price facts are the same in every language', async () => {
	for (const item of [TEE, YEN, GONE]) {
		const facts = async (lang) => {
			const { body } = await ask(worker, '/shop/x', { html: shell(lang), item });
			return [jsonLd(body), text(body, /data-variants="([^"]*)"/), body.match(/<meta [^>]*>/g)];
		};
		const english = await facts('en');
		assert.match(english[0], /"price":"(5\.00|1400)"/);
		for (const [lang] of DECLARED) assert.deepEqual(await facts(lang), english, `${item.slug} ${lang}`);
	}
});

test('what the shop\'s own coral div names wins over what the page declares, on both routes', async () => {
	for (const [attrs, lang, key] of [
		['data-locale="ko-KR"', 'ja', 'ko'],
		['data-shop-locale="zh-Hans"', 'ja', 'zh-CN'],
		['data-locale="ja-JP" data-shop-locale="ko-KR"', 'zh-Hant', 'ja'],
		['data-locale="en-US"', 'ja', 'en'],
		['data-locale="ja-JP"', null, 'ja']
	]) {
		const html = shell(lang, CORAL(attrs));
		await assertProductPage(worker, key, { html }, attrs + ', product page');
		await assertGrid(worker, key, { html }, attrs + ', grid');
	}
});

test('a language the coral div names goes on as it is written', async () => {
	const { body } = await ask(worker, '/shop/tee', { html: shell('en', CORAL('data-locale="de-DE"')) });
	assert.match(body, /^const LOCALE = "de-DE";$/m);
	assert.equal(addButton(body), WORDS.en.add);
});

test('a tag the coral div spells wrong is read as it was meant, and what is no tag is skipped', async () => {
	for (const [tag, lang, key, locale] of [
		['en_US', 'ja', 'en', 'en-US'],
		['en-US ', 'ja', 'en', 'en-US'],
		['zh_TW', 'en', 'zh-TW', 'zh-TW'],
		[' zh-TW ', 'en', 'zh-TW', 'zh-TW'],
		['日本語', 'ja', 'ja', 'ja-JP'],
		['日本語', null, 'en', 'en-US']
	]) {
		for (const attr of ['data-locale', 'data-shop-locale']) {
			const html = shell(lang, CORAL(`${attr}="${tag}"`));
			const label = `${attr}="${tag}"`;
			// The price a page in that language shows, never the stored 500.
			const price = new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', currencyDisplay: 'code' }).format(5).replace(/\u00a0/g, ' ');
			assert.equal(price, 'USD 5.00');
			const page = (await ask(worker, '/shop/tee', { html })).body;
			assert.equal(text(page, /data-dc-price>([^<]*)</), price, label + ', product page');
			assert.match(page, new RegExp(`^const LOCALE = "${locale}";$`, 'm'), label);
			const grid = (await ask(worker, '/shop', { html, items: [{ ...TEE, variants: [TEE.variants[0]] }] })).body;
			assert.equal(text(grid, /class="dc-square-shop-price">([^<]*)</), price, label + ', grid');
			await assertProductPage(worker, key, { html }, label + ', product page');
			await assertGrid(worker, key, { html }, label + ', grid');
		}
	}
});

test('a language named at build time sits between the two, on the product page only', async () => {
	const built = (await emitWorker({ shops: [{ shopPath: '/shop', locale: 'zh-TW' }] })).worker;
	await assertProductPage(built, 'zh-TW', { html: shell('ja') }, 'over the page');
	await assertProductPage(built, 'ko', { html: shell('ja', CORAL('data-locale="ko-KR"')) }, 'under the coral div');
	await assertProductPage(built, 'zh-TW', { html: null }, 'with no shell to read');
	await assertGrid(built, 'ja', { html: shell('ja') }, 'the grid follows the page');
});

test('without a shell the product page is English', async () => {
	await assertProductPage(worker, 'en', { html: null }, 'no shell');
});

test('the owner\'s own labels win in every language, and a supplied inCart follows the count as before', async () => {
	const labels = { add: 'ADD', added: 'ADDED', viewCart: 'VIEW', inCart: '件在購物車', shop: 'SHOP', chooseOption: 'OPTION', soldOut: 'GONE' };
	const own = (await emitWorker({ shops: [{ shopPath: '/shop', labels }] })).worker;
	const partly = (await emitWorker({ shops: [{ shopPath: '/shop', labels: { inCart: '点がカートに' } }] })).worker;
	for (const [lang, key] of DECLARED) {
		await assertProductPage(own, key, { html: shell(lang) }, 'product page ' + lang,
			{ ...WORDS[key], add: 'ADD', added: 'ADDED', shop: 'SHOP', option: 'OPTION', soldOut: 'GONE', cart: '3 件在購物車 · VIEW →' });
		await assertProductPage(partly, key, { html: shell(lang) }, 'only inCart ' + lang,
			{ ...WORDS[key], cart: WORDS[key].cart.replace(/^.* · /, '3 点がカートに · ') });
		await assertGrid(worker, key, { html: shell(lang, CORAL('data-add-label="ADD" data-buy-label="BUY" data-sold-out-label="GONE"')) }, 'grid ' + lang,
			{ ...WORDS[key], add: 'ADD', buy: 'BUY', soldOut: 'GONE' });
	}
});

test('an English site and a site that declares no language get the pages they had, byte for byte', async () => {
	for (const lang of ['en', null]) {
		const now = await englishAnswers(worker, lang);
		assert.deepEqual(Object.keys(now), Object.keys(BEFORE));
		for (const [name, before] of Object.entries(BEFORE)) {
			assert.deepEqual(now[name], { ...before, body: lang ? before.body : before.body.replace('<html lang="en">', '<html>') }, `${lang}: ${name}`);
		}
	}
});

// ── the table ────────────────────────────────────────────────────────────────
const TABLE = () => {
	const found = source.match(/\nconst PAGE_LABELS = (\{\n[\s\S]*?\n\});\n/);
	assert.ok(found, 'the emitted Worker carries the table');
	return new Function(`return ${found[1]};`)();
};

test('the label table has five complete rows, each in its own language', () => {
	const table = TABLE();
	assert.deepEqual(Object.keys(table), ['en', 'ja', 'zh-TW', 'zh-CN', 'ko']);
	const keys = Object.keys(table.en);
	// The only words two languages spell alike.
	const alike = new Set(['shop zh-TW zh-CN', 'added zh-TW zh-CN', 'product ja zh-TW', 'product ja zh-CN', 'product zh-TW zh-CN']);
	for (const [key, row] of Object.entries(table)) {
		assert.deepEqual(Object.keys(row), keys, key);
		for (const [k, v] of Object.entries(row)) {
			assert.ok(typeof v === 'string' && v.trim(), `${key} ${k}`);
			assert.equal((v.match(/\{n\}/g) || []).length, k === 'cartCount' ? 1 : 0, `${key} ${k}: the count has one place`);
			if (key === 'en') assert.match(v, /^[A-Za-z{} ]+✓?$/, k);
			else assert.doesNotMatch(v.replace('{n}', ''), /[A-Za-z]/, `${key} ${k}`);
			assert.equal(/[가-힣]/.test(v), key === 'ko', `${key} ${k}: Korean letters`);
			if (key !== 'ja') assert.doesNotMatch(v, /[ぁ-んァ-ヶ]/, `${key} ${k}: kana`);
			if (key !== 'zh-CN') assert.doesNotMatch(v, /[购车规选择内买]/, `${key} ${k}: simplified`);
			if (key === 'zh-CN') assert.doesNotMatch(v, /[購車規選擇內買]/, `${key} ${k}: traditional`);
			assert.doesNotMatch(v, /您|당신/, `${key} ${k}`);
			for (const [other, theirs] of Object.entries(table)) {
				if (other !== key && theirs[k] === v) assert.ok(alike.has(`${k} ${key} ${other}`) || alike.has(`${k} ${other} ${key}`), `${k}: ${key} and ${other} say the same`);
			}
		}
	}
});

test('the edge and the coral use one word for one thing in every language', () => {
	const table = TABLE();
	for (const [key, locale] of Object.entries(LOCALE_OF)) {
		const coral = localeDictionary(locale);
		const { add, viewCart, shop, chooseOptions, buy } = coral;
		assert.deepEqual({ add, viewCart, shop, chooseOptions, buy },
			{ add: table[key].add, viewCart: table[key].viewCart, shop: table[key].shop, chooseOptions: table[key].chooseOptions, buy: table[key].buy }, key);
		assert.equal(coral.soldOut, WORDS[key].soldOut, key);
	}
});
