// Korean is one of the buyer languages: every copy table of this package that has an English row has
// a Korean row with the same keys, every language chooser resolves a Korean tag to that row, and the
// Korean text never addresses the buyer as 당신 or 너 (the sentence addresses the buyer, not a
// pronoun).
//
// The tables are read out of the runtime files themselves: most of them are module-private, and the
// question here is about the source rows, not about one page that happens to show a few of them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { completionLocale, COMPLETE_COPY } from './shop-function-template.js';
import { planCopy, planIntervalText, renderShopGrid, renderProductPage } from './product-page-core.js';
import { localeDictionary, planIntervalText as coralIntervalText, subtotalLabel } from './square-shop.js';

const here = dirname(fileURLToPath(import.meta.url));
const source = (name) => readFileSync(join(here, name), 'utf8');

// The object literal that starts at `const NAME = {`, cut out by brace matching that skips strings
// and comments, then evaluated. The rows hold only literals.
function table(file, name) {
	const text = source(file);
	const start = text.indexOf(`const ${name} = {`);
	assert.ok(start >= 0, `${file} has no table ${name}`);
	let i = text.indexOf('{', start);
	const open = i;
	let depth = 0;
	for (; i < text.length; i++) {
		const c = text[i];
		if (c === '/' && text[i + 1] === '/') { i = text.indexOf('\n', i); continue; }
		if (c === '/' && text[i + 1] === '*') { i = text.indexOf('*/', i) + 1; continue; }
		if (c === "'" || c === '"' || c === '`') {
			for (i++; text[i] !== c; i++) if (text[i] === '\\') i++;
			continue;
		}
		if (c === '{') depth++;
		if (c === '}' && --depth === 0) break;
	}
	return new Function(`return (${text.slice(open, i + 1)});`)();
}

const TABLES = [
	['shop-function-template.js', 'COMPLETE_COPY', 'en-US', 'ko-KR'],
	['shop-function-template.js', 'ECPAY_RESULT_COPY', 'en-US', 'ko-KR'],
	['shop-function-template.js', 'BUYER_PAGE_COPY', 'en-US', 'ko-KR'],
	['shop-function-template.js', 'NATIVE_COPY', 'en-US', 'ko-KR'],
	['shop-function-template.js', 'NATIVE_ECPAY_SUBTYPES', 'en-US', 'ko-KR'],
	['shop-function-template.js', 'NATIVE_ECPAY_COPY', 'en-US', 'ko-KR'],
	['product-page-core.js', 'PLAN_INTERVAL_TEXT', 'en', 'ko'],
	['product-page-core.js', 'PLAN_COPY', 'en', 'ko'],
	['product-page-core.js', 'PAGE_LABELS', 'en', 'ko'],
	['square-shop.js', 'PLAN_INTERVAL_TEXT', 'en-US', 'ko-KR'],
	['square-shop.js', 'LABEL_DICTIONARIES', 'en-US', 'ko-KR']
];

// Leaves as [path, value] pairs, in key order.
function leaves(row, prefix = '') {
	return Object.entries(row).flatMap(([k, v]) => (v && typeof v === 'object' ? leaves(v, prefix + k + '.') : [[prefix + k, v]]));
}
const HANGUL = /[가-힣]/;
// The only Korean values that are not written in Hangul: a payment brand, a list separator and the
// empty joiner between a count and its unit.
const NOT_HANGUL = new Set(['NATIVE_COPY railEcpay', 'LABEL_DICTIONARIES listSeparator', 'PLAN_INTERVAL_TEXT join']);

for (const [file, name, en, ko] of TABLES) {
	test(`${file} ${name}: the Korean row has every key the English row has, each in Korean`, () => {
		const t = table(file, name);
		assert.ok(t[en], `${name} has its English row`);
		assert.ok(t[ko], `${name} has a Korean row`);
		const enLeaves = leaves(t[en]);
		const koLeaves = leaves(t[ko]);
		assert.deepEqual(koLeaves.map(([k]) => k), enLeaves.map(([k]) => k));
		for (const [k, v] of koLeaves) {
			assert.equal(typeof v, 'string', `${name}.${ko}.${k}`);
			if (NOT_HANGUL.has(`${name} ${k}`)) continue;
			assert.match(v, HANGUL, `${name}.${ko}.${k} is Korean: ${v}`);
		}
		// Placeholders survive translation: the page fills {total}, {amount}, {items} and the rest.
		const holes = (s) => (String(s).match(/\{[a-z]+\}/g) || []).sort();
		const enMap = Object.fromEntries(enLeaves);
		for (const [k, v] of koLeaves) assert.deepEqual(holes(v), holes(enMap[k]), `${name}.${ko}.${k} keeps its placeholders`);
	});
}

test('the table list above is every copy table with an English row in these files (none is missed)', () => {
	for (const file of ['shop-function-template.js', 'product-page-core.js', 'square-shop.js']) {
		const named = new Set(TABLES.filter(([f]) => f === file).map(([, n]) => n));
		const found = [...source(file).matchAll(/^const ([A-Z_]+) = \{\n\t(?:'en-US'|en):/gm)].map((m) => m[1]);
		assert.ok(found.length > 0, file);
		for (const name of found) assert.ok(named.has(name), `${file} ${name} has an English row and is not checked here`);
	}
});

// ── no pronoun of address ─────────────────────────────────────────────────────

const runtimeFiles = readdirSync(here, { withFileTypes: true })
	.filter((e) => e.isFile() && /\.m?js$/.test(e.name))
	.map((e) => e.name)
	.filter((n) => !/\.test\.mjs$/.test(n) && !/\.smoke\.mjs$/.test(n) && !/\.fixture\.js$/.test(n));
// 너 as a word (너, 너는, 너를, 너의, 너에게 …), not inside another word.
const NEO = /(^|[^가-힣])너(?:[는를의가도랑와]|에게|한테|$|[^가-힣])/;

test('no runtime file addresses a buyer as 당신 or 너', () => {
	assert.ok(runtimeFiles.includes('shop-function-template.js') && runtimeFiles.includes('square-shop.js'), runtimeFiles.join(','));
	for (const name of runtimeFiles) {
		const lines = source(name).split('\n').flatMap((l, i) => (l.includes('당신') || NEO.test(l) ? [i + 1] : []));
		assert.deepEqual(lines, [], `${name} line(s) ${lines.join(',')}`);
	}
});

test('every Korean sentence ends in the polite -습니다 / -해 주세요 register, never 해요체 or 반말', () => {
	for (const [file, name, , ko] of TABLES) {
		for (const [k, v] of leaves(table(file, name)[ko])) {
			for (const sentence of String(v).split(/(?<=[.?!])\s+/)) {
				if (!/[.?!]$/.test(sentence)) continue; // labels and headings carry no sentence ending
				// A list the page fills in after a colon (`…주세요: {items}.`) closes the sentence before it.
				const said = sentence.replace(/:\s*\{[a-z]+\}(?=[.?!]$)/, '');
				assert.match(said, /(니다|니까|주세요)[.?!]$/, `${name}.${ko}.${k}: ${sentence}`);
			}
		}
	}
});

// ── the choosers ─────────────────────────────────────────────────────────────

test('the order result page resolves every Korean signal to the Korean row', () => {
	const shop = { shopPath: '/shop' };
	const shell = (lang) => `<!doctype html><html lang="${lang}"><head></head><body><main></main></body></html>`;
	for (const lang of ['ko', 'ko-KR', 'ko-kr']) assert.equal(completionLocale(shop, shell(lang), '', ''), 'ko-KR', 'shell ' + lang);
	for (const p of ['ko', 'ko-kr']) assert.equal(completionLocale(shop, shell('en'), p, ''), 'ko-KR', 'path ' + p);
	for (const r of ['ko', 'ko-KR', 'ko_KR']) assert.equal(completionLocale(shop, shell('en'), '', r), 'ko-KR', 'return lang ' + r);
	assert.equal(completionLocale({ shopPath: '/ko-kr/shop' }, shell(''), '', ''), 'ko-KR', 'shop path');
	assert.equal(COMPLETE_COPY['ko-KR'].paid, '주문해 주셔서 감사합니다');
	// A word that merely starts with the letters is not Korean.
	assert.equal(completionLocale({ shopPath: '/kona/shop' }, shell(''), '', ''), 'en-US');
});

const KOREAN_TAGS = ['ko', 'ko-KR', 'ko-kr', 'KO'];

test('the edge plan words and the coral\'s plan words are Korean and the same, for every Korean spelling', () => {
	for (const locale of KOREAN_TAGS) {
		assert.equal(planCopy(locale).subscribe, '구독하기', locale);
		assert.equal(planIntervalText('month', 1, locale), '/ 월', locale);
		assert.equal(planIntervalText('month', 3, locale), '/ 3개월', locale);
		for (const unit of ['day', 'week', 'month', 'year']) {
			for (const n of [1, 2, 3, 12]) assert.equal(planIntervalText(unit, n, locale), coralIntervalText(unit, n, locale), `${locale} ${unit} ${n}`);
		}
		const d = localeDictionary(locale);
		const c = planCopy(locale);
		assert.equal(d.add, '장바구니에 담기', locale);
		assert.deepEqual(
			{ subscribe: c.subscribe, pending: c.pending, error: c.error, busy: c.busy, closed: c.closed, again: c.again, unavailable: c.unavailable },
			{ subscribe: d.subscribe, pending: d.checkoutPending, error: d.checkoutError, busy: d.checkoutBusy, closed: d.checkoutClosed, again: d.checkoutAgain, unavailable: d.checkoutUnavailable },
			locale);
	}
});

test('a Korean edge grid and product page say sold out and tax included in Korean, as the coral does', () => {
	const item = { variation_id: 'V', name: 'n', slug: 's', currency: 'JPY', display_price: 1800 };
	const grid = renderShopGrid([item], { cart: true, detailBase: '/shop', locale: 'ko-KR', labels: {} }).gridHtml;
	assert.match(grid, /<small class="dc-tax-inclusive">세금 포함<\/small>/);
	assert.equal(localeDictionary('ko-KR').taxIncluded, '세금 포함');
	assert.equal(localeDictionary('ko-KR').soldOut, '품절');
	const page = renderProductPage({ title: 'T', slug: 't', images: [], variants: [{ id: 'a', price_minor: 1800, currency: 'JPY', available: true }] }, { guildId: 'g1', shopPath: '/shop', locale: 'ko-KR', labels: {} }).bodyHtml;
	assert.match(page, /<small class="dc-tax-inclusive">세금 포함<\/small>/);
	// The page's own script sets the same word when another option is picked.
	assert.match(page, /if \(l\.indexOf\('ko'\)===0\) return '세금 포함';/);
	const soldOut = renderProductPage({ title: 'T', slug: 't', images: [], variants: [] }, { guildId: 'g1', shopPath: '/shop', locale: 'ko-KR', labels: {} }).bodyHtml;
	assert.match(soldOut, /data-dc-add disabled>품절<\/button>/);
	// The cart total writes the tax fact the Latin way for Korean, a space then half-width parens.
	assert.equal(subtotalLabel('JPY', { ...localeDictionary('ko-KR'), locale: 'ko-KR' }), '합계 (세금 포함)');
});

test('a payment that did not complete tells a Korean buyer the cart is kept, as the zh-TW row does, never that nothing changed', () => {
	assert.equal(COMPLETE_COPY['ko-KR'].canceledBody, '장바구니는 그대로 남아 있습니다.');
	assert.doesNotMatch(COMPLETE_COPY['ko-KR'].canceledBody, /바뀌지 않았|변경되지 않았/);
});
