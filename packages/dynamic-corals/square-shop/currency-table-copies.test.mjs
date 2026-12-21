// tile#444: the decimals a stored amount is charged in, and what happens to a currency nobody lists.
//
// ONE TABLE, FOUR COPIES. The table cannot live in one module that both files import without
// changing what ships: product-page-core.js's formatMoney is inlined into pages as its own source
// text (shop-function-template.js#completionFormatMoneySource), the product page's script is a
// string that ships inside the page, and square-shop.js is an unbundled distributable that the
// build only stamps. So each keeps a copy, and this file reads every copy out of the source and
// compares them directly: a copy that drifts, or a fifth copy anywhere under dynamic-corals, fails
// here by name.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatMoney, renderProductPage, renderShopGrid } from './product-page-core.js';
import { formatPrice, variantDisplayPrice } from './square-shop.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const CORALS = join(HERE, '..');

// Shipped source only: tests, fixtures, built artifacts and dependencies are not copies.
function sources(dir, out = []) {
	for (const name of readdirSync(dir)) {
		const full = join(dir, name);
		if (statSync(full).isDirectory()) {
			if (['node_modules', 'fixtures', 'registry', 'dist'].includes(name) || name.startsWith('.')) continue;
			sources(full, out);
		} else if (/\.(m?js)$/.test(name) && !/\.(test|smoke)\.mjs$/.test(name) && !/\.fixture\.js$/.test(name)) {
			out.push(full);
		}
	}
	return out;
}

// Every array literal of currency codes that holds `marker`, named by file and enclosing function.
function copiesOf(marker) {
	const found = [];
	for (const file of sources(CORALS)) {
		const text = readFileSync(file, 'utf8');
		for (const m of text.matchAll(/\[\s*(['"][A-Z]{3}['"]\s*,\s*)+['"][A-Z]{3}['"]\s*\]/g)) {
			const codes = m[0].match(/[A-Z]{3}/g);
			if (!codes.includes(marker)) continue;
			const before = text.slice(0, m.index);
			const fn = [...before.matchAll(/function\s+([A-Za-z_$][\w$]*)\s*\(/g)].pop();
			found.push({ where: `${relative(CORALS, file)}#${fn ? fn[1] : '?'}`, codes: codes.join(' ') });
		}
	}
	return found;
}

const EXPECTED_COPIES = [
	'square-shop/product-page-core.js#formatMoney',
	'square-shop/product-page-core.js#currencyDigits',
	'square-shop/product-page-core.js#digits',
	'square-shop/square-shop.js#currencyDigits',
	// The sponsor coral's display lookup, and the bundle built from it. Sponsor reaches it only after
	// its own ISO List One check (sponsor-core.mjs#currencyExponent), so it keeps the bare table; the
	// last test below pins that order.
	'shared/currency-digits.mjs#currencyDigits',
	'sponsor/sponsor.js#currencyDigits',
];

test('🔴 tile#444: the zero-decimal list exists exactly where expected, and every copy is the same', () => {
	const zero = copiesOf('XOF');
	assert.deepEqual(zero.map((c) => c.where).sort(), [...EXPECTED_COPIES].sort(), 'a copy was added or removed');
	for (const c of zero) assert.equal(c.codes, zero[0].codes, `${c.where} differs from ${zero[0].where}`);
});

test('🔴 tile#444: the three-decimal list exists exactly where expected, and every copy is the same', () => {
	const three = copiesOf('KWD');
	assert.deepEqual(three.map((c) => c.where).sort(), [...EXPECTED_COPIES].sort(), 'a copy was added or removed');
	for (const c of three) assert.equal(c.codes, three[0].codes, `${c.where} differs from ${three[0].where}`);
});

// The check that keeps a code the runtime does not list from being given any number of decimals.
// It sits inside every copy of the table, in the same words, so no caller of a copy can reach the
// table without it: a copy without it, or with other words, fails here by name.
const CHECK = "if (code && typeof Intl.supportedValuesOf === 'function' && Intl.supportedValuesOf('currency').indexOf(code) < 0)";
function bodyOf(file, signature) {
	const text = readFileSync(join(HERE, file), 'utf8');
	const at = text.indexOf(signature);
	assert.ok(at >= 0, `${file}: ${signature}`);
	// A top-level function ends at its closing brace; the page script's functions are one line each.
	return text.slice(at, signature.startsWith('\t') ? text.indexOf('\n', at) : text.indexOf('\n}', at));
}
test('🔴 tile#444: every copy of the table checks for an unlisted code first, in the same words', () => {
	const copies = [
		['product-page-core.js', 'export function formatMoney(', "return '';"],
		['product-page-core.js', 'function currencyDigits(', 'return null;'],
		['product-page-core.js', '\tfunction digits(c) {', 'return null;'],
		['square-shop.js', 'function currencyDigits(', 'return null;'],
	];
	for (const [file, signature, answer] of copies) {
		const body = bodyOf(file, signature);
		assert.ok(body.includes(`${CHECK} ${answer}`), `${file} ${signature.trim()} lacks the check`);
		assert.ok(body.indexOf(CHECK) < body.indexOf("['BIF'"), `${file} ${signature.trim()} reads the table before the check`);
	}
	// The other two formatters have no table of their own: each must take its digits from one that
	// checks, and give no price when it says null.
	const ssFormat = bodyOf('square-shop.js', 'function formatMoney(');
	assert.ok(/const digits = currencyDigits\(code\);\s*if \(digits === null\) return '';/.test(ssFormat), 'square-shop.js formatMoney');
	const clientFmt = bodyOf('product-page-core.js', '\tfunction fmt(minor, cur) {');
	assert.ok(clientFmt.includes("const d=digits(code); if (d===null) return '';"), 'the product page script\'s fmt');
});

// Their ISO 4217 exponent is 0 (UGX, ISK) or 3 (IQD), but the payment provider takes a charge in
// them as a two-decimal amount, and the table follows the charge, not ISO. They are 2 on purpose;
// moving them to another list would print every stored price in them 100x or 10x off.
test('UGX, ISK and IQD are charged in 2 decimals, so they are in neither list', () => {
	for (const marker of ['XOF', 'KWD']) {
		for (const c of copiesOf(marker)) {
			for (const code of ['UGX', 'ISK', 'IQD']) assert.ok(!c.codes.split(' ').includes(code), `${code} in ${c.where}`);
		}
	}
	for (const code of ['UGX', 'ISK', 'IQD']) {
		assert.equal(formatMoney({ minor: 500000, currency: code, locale: 'en-US' }).replace(/^\D+/, ''), '5,000.00', code);
	}
});

// ── a currency the runtime does not list ─────────────────────────────────────────────────────────

const page = (currency, variants) => renderProductPage(
	{ title: 'T', slug: 't', images: [], variants: variants.map((v) => ({ id: v.id, title: v.id, currency, available: true, ...v })) },
	{ guildId: 'g1', shopPath: '/shop', locale: 'en-US', labels: {} });
const offers = (headMeta) => JSON.parse(headMeta.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]).offers;

test('🔴 tile#444: an unlisted code shows the server\'s display amount, and its structured data has no price', () => {
	assert.equal(Intl.supportedValuesOf('currency').includes('ZZZ'), false, 'precondition');
	const { headMeta, bodyHtml } = page('ZZZ', [{ id: 'a', price_minor: 5000, display_price: 50 }]);
	assert.equal(bodyHtml.match(/data-dc-price>([^<]*)</)[1], '50 ZZZ');
	const [offer] = offers(headMeta);
	assert.equal('price' in offer, false, 'no invented price');
	assert.equal('priceCurrency' in offer, false, 'no currency that is not one');
	assert.equal(offer.availability, 'https://schema.org/InStock', 'the offer itself stays');
	const card = renderShopGrid([{ variation_id: 'V', name: 'n', slug: 's', currency: 'ZZZ', display_price: 50 }], { cart: true, detailBase: '/shop', labels: {} }).gridHtml;
	assert.equal(card.match(/dc-square-shop-price">([^<]*)</)[1], '50 ZZZ');
	assert.equal(formatPrice(50, 'ZZZ', 'en-US'), '50 ZZZ', 'square-shop.js reads it the same way');
	assert.equal(variantDisplayPrice({ price_minor: 5000, currency: 'ZZZ' }), null, 'a stored minor amount is not scaled by a guess');
});

test('🔴 tile#444: every currency the runtime lists still prints through the table, on the page and in the structured data', () => {
	for (const code of Intl.supportedValuesOf('currency')) {
		const { headMeta, bodyHtml } = page(code, [{ id: 'a', price_minor: 500000 }]);
		const [offer] = offers(headMeta);
		assert.equal(offer.priceCurrency, code, code);
		assert.ok(typeof offer.price === 'string' && /^\d+(\.\d+)?$/.test(offer.price), `${code}: ${offer.price}`);
		assert.equal(bodyHtml.match(/data-dc-price>([^<]*)</)[1], formatMoney({ minor: 500000, currency: code, locale: 'en-US' }), code);
		assert.ok(!/data-variants="[^"]*display_price/.test(bodyHtml), `${code}: the page's variant data is unchanged`);
	}
});

test('the bare shared table is reached only behind sponsor\'s own currency check', () => {
	const users = sources(CORALS).filter((f) => !f.endsWith('shared/currency-digits.mjs') && readFileSync(f, 'utf8').includes('currency-digits.mjs'));
	assert.deepEqual(users.map((f) => relative(CORALS, f)).sort(), ['sponsor/sponsor-core.mjs', 'sponsor/sponsor.js']);
	const core = readFileSync(join(CORALS, 'sponsor/sponsor-core.mjs'), 'utf8');
	const fn = core.slice(core.indexOf('function currencyExponent('), core.indexOf('\n}', core.indexOf('function currencyExponent(')));
	assert.ok(fn.indexOf('if (!CURRENCIES.has(code)) return null;') >= 0, 'sponsor checks the code first');
	assert.ok(fn.indexOf('if (!CURRENCIES.has(code)) return null;') < fn.indexOf('currencyDigits(code)'), 'before the table');
	assert.equal((core.match(/currencyDigits\(/g) || []).length, 1, 'and nowhere else');
});
