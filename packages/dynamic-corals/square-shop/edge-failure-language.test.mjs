// What a buyer reads when a shop page cannot be drawn is in the language of the site: the page's own
// when it was read before the failure, else the one the address names (`/ja/shop`, or `?lang=` on the
// payment result), else English. The English answers are byte for byte what they were
// (./fixtures/edge-english-before.json).
//
// Every answer here comes out of an emitted Worker (./fixtures/edge-language-worker.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { COMPLETE_COPY } from './shop-function-template.js';
import { ask, BROKEN, CORAL, emitWorker, shell } from './fixtures/edge-language-worker.mjs';

const { worker } = await emitWorker();
const BEFORE = JSON.parse(readFileSync(new URL('./fixtures/edge-english-before.json', import.meta.url), 'utf8'));

const SAID = {
	'en-US': ['Storefront unavailable', 'Please try again later.', 'Checkout result unavailable'],
	'ja-JP': ['ショップを表示できません', 'しばらくしてから再度お試しください。', 'お支払い結果を表示できません'],
	'zh-TW': ['無法顯示商店', '請稍後再試。', '無法顯示付款結果'],
	'zh-CN': ['无法显示商店', '请稍后再试。', '无法显示付款结果'],
	'ko-KR': ['상점을 표시할 수 없습니다', '잠시 후 다시 시도해 주세요.', '결제 결과를 표시할 수 없습니다']
};
const page = (locale, kind) => `<!doctype html>${locale === 'en-US' ? '' : `<html lang="${locale}">`}<main><section data-storefront-source="${kind}" data-storefront-state="unavailable"><h1>${SAID[locale][0]}</h1><p>${SAID[locale][1]}</p></section></main>`;
const PATHS = [['', 'en-US'], ['/ja', 'ja-JP'], ['/ko-kr', 'ko-KR'], ['/zh-tw', 'zh-TW'], ['/zh-hant', 'zh-TW'], ['/zh-cn', 'zh-CN'], ['/zh-hans', 'zh-CN'], ['/en', 'en-US'], ['/fr', 'en-US']];

test('a grid that fails after the page was read speaks the page\'s language, whatever the address says', async () => {
	for (const [lang, locale] of [['ja', 'ja-JP'], ['zh-Hant', 'zh-TW'], ['zh-TW', 'zh-TW'], ['zh-Hans', 'zh-CN'], ['zh-CN', 'zh-CN'], ['ko', 'ko-KR'], ['en', 'en-US'], ['fr', 'en-US'], [null, 'en-US']]) {
		for (const path of ['/shop', '/ko-kr/shop']) {
			const got = await ask(worker, path, { html: shell(lang), items: BROKEN });
			assert.deepEqual(got, { ...BEFORE['grid, failed after the shell was read'], body: page(locale, 'provider') }, `${path} ${lang}`);
		}
	}
	// The sentences are the platform's own, as the checkout-off sentence on this page: the page's language decides.
	assert.equal((await ask(worker, '/shop', { html: shell('ja', CORAL('data-locale="ko-KR"')), items: BROKEN })).body, page('ja-JP', 'provider'));
});

test('with no page to read, the grid and both native pages speak the language the address names, else English', async () => {
	for (const [prefix, locale] of PATHS) {
		for (const [path, kind, name] of [['/shop', 'provider', 'grid, no shell'], ['/store', 'native', 'native shop, no shell'], ['/store/tee', 'native', 'native product, no shell']]) {
			const got = await ask(worker, prefix + path, { html: null });
			assert.deepEqual(got, { ...BEFORE[name], body: page(locale, kind) }, prefix + path);
			if (locale === 'en-US') assert.deepEqual(got, BEFORE[name], prefix + path + ': the bytes it had');
		}
	}
});

test('the payment result that cannot be shown says so in the language of ?lang=, else in English', async () => {
	const before = BEFORE['payment result, no shell'];
	const result = (query) => ask(worker, '/checkout/success?order_id=o1' + query, { html: null });
	for (const [tag, locale] of [['ja', 'ja-JP'], ['ja-JP', 'ja-JP'], ['zh-TW', 'zh-TW'], ['zh-Hant', 'zh-TW'], ['zh-CN', 'zh-CN'], ['zh-Hans', 'zh-CN'], ['ko', 'ko-KR'], ['ko_KR', 'ko-KR'], ['en', 'en-US'], ['fr', 'en-US']]) {
		assert.deepEqual(await result('&lang=' + tag), { ...before, body: SAID[locale][2] }, tag);
	}
	assert.deepEqual(await result(''), before);
});

test('nothing the address carries is written into a failure answer', async () => {
	const before = BEFORE['payment result, no shell'];
	for (const bad of ['<script>x</script>', 'ja"><b>', 'ja-JP-aaaaaaaaaaaaaaaa', 'xx', '../ja', '']) {
		assert.deepEqual(await ask(worker, '/checkout/success?order_id=o1&lang=' + encodeURIComponent(bad), { html: null }), before, bad);
	}
	for (const path of ['/zh-hans/store/%3Cb%3Emark', '/zh-hans/store/mark?lang=mark']) {
		assert.equal((await ask(worker, path, { html: null })).body, page('zh-CN', 'native'), path);
	}
});

test('the payment result sentence names the payment as the result page does', () => {
	const payment = { 'en-US': /Checkout/, 'ja-JP': /お支払い/, 'zh-TW': /付款/, 'zh-CN': /付款/, 'ko-KR': /결제/ };
	assert.deepEqual(Object.keys(SAID).sort(), Object.keys(COMPLETE_COPY).sort());
	for (const [locale, word] of Object.entries(payment)) {
		assert.match(SAID[locale][2], word, locale);
		if (locale !== 'en-US') assert.match(COMPLETE_COPY[locale].canceled, word, locale);
	}
	assert.equal(new Set(Object.values(SAID).flat()).size, 15, 'no language repeats another\'s sentence');
});
