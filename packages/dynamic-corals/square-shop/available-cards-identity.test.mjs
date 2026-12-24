// An item that CAN be bought is drawn, and sold, exactly as it was before the shop learned to show
// a sold-out one.
//
// Showing `available: false` as sold out touched the two grid renderers: the edge-served HTML
// (product-page-core.js#renderShopGrid) and the browser's own cards (square-shop.js). This file is
// the proof that it touched nothing for an item that is not sold out — on a backend that sends
// `available: true`, and on one that does not send the field at all.
//
// THE TABLE (./fixtures/available-cards.mjs): { one variation, two variations } x { product link, no
// product link } x { `available: true`, no `available` field }, in instant mode and in cart mode. For
// every cell it compares, as whole strings with nothing removed:
//   - the served HTML of the grid;
//   - the card the browser draws from a catalog it fetched, and the card it draws from the served
//     HTML — every property, attribute, markup string and control the script left on it;
//   - what a press on that card's live control sends and puts in the basket.
//
// THE OTHER SIDE of the comparison is ./fixtures/available-cards-before.json: the same strings taken
// the same way from the two source files as they were at commit 1717daa7, the last one before
// sold-out display. It was written once, from those files, and is not regenerated from this tree. To
// check it against the commit itself, put that commit's files in a directory and name it:
//
//   git show 1717daa7:packages/dynamic-corals/square-shop/product-page-core.js > before/product-page-core.js
//   git show 1717daa7:packages/dynamic-corals/square-shop/square-shop.js       > before/square-shop.js
//   SQUARE_SHOP_BEFORE_DIR=$PWD/before node packages/dynamic-corals/square-shop/available-cards-identity.test.mjs
//
// One thing this table shows on purpose and does not judge: for two variations with no product link,
// the served card has a button for the item's default variation and the fetched card has none. That
// was so at 1717daa7 and is so now; see the comment at that branch of renderShopGrid.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { renderShopGrid } from './product-page-core.js';
import { availableCards, cardChunks, AVAILABLE_ITEMS, LINKS, MODES } from './fixtures/available-cards.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const BEFORE = JSON.parse(readFileSync(join(here, 'fixtures', 'available-cards-before.json'), 'utf8'));
const NOW = await availableCards({ renderShopGrid, squareShopSource: readFileSync(join(here, 'square-shop.js'), 'utf8') });

const cells = Object.keys(MODES).flatMap((mode) => Object.keys(LINKS).map((link) => `${mode} grid, ${link}`));

test('the comparison is the whole table, on both sides', () => {
	// 4 grids x (the served HTML + 3 counts + 4 items x (2 cards + 2 presses))
	assert.equal(Object.keys(BEFORE).length, 4 * (4 + AVAILABLE_ITEMS.length * 4));
	assert.deepEqual(Object.keys(NOW), Object.keys(BEFORE));
	for (const at of cells) {
		assert.equal(cardChunks(BEFORE[`${at}: the served HTML, whole`]).length, AVAILABLE_ITEMS.length, at);
		assert.equal(BEFORE[`${at}: cards in the fetched grid`], String(AVAILABLE_ITEMS.length), at);
		assert.equal(BEFORE[`${at}: cards in the hydrated grid`], String(AVAILABLE_ITEMS.length), at);
		assert.equal(BEFORE[`${at}: catalog reads while hydrating`], '0', at);
	}
});

// What the earlier commit drew, read back in words, so the strings compared below are known to hold
// the controls they are about (a comparison of two empty strings would pass too).
test('before: one variation has a live control that sells it; two variations with a link have none', () => {
	for (const [mode, cart] of Object.entries(MODES)) {
		for (const link of Object.keys(LINKS)) {
			for (const [what, item] of AVAILABLE_ITEMS) {
				for (const side of ['fetched', 'hydrated']) {
					const name = `${mode} grid, ${link}, ${what}: a press on the ${side} card`;
					const pressed = BEFORE[name];
					if (item.variants.length > 1 && link === 'product link') { assert.equal(pressed, 'no live control', name); continue; }
					if (item.variants.length > 1) continue; // two variations, no link: the next test
					const { control, of, posts, basket } = JSON.parse(pressed);
					assert.equal(of, 1, name);
					assert.equal(control, cart ? 'Add to cart' : 'Buy', name);
					if (cart) assert.equal(basket, JSON.stringify([[item.variation_id, 1]]), name);
					else assert.equal(posts[0].body.variation_id, item.variation_id, name);
				}
			}
		}
	}
});

test('before: two variations with no product link — the served card sells the default, the fetched card has no control', () => {
	for (const [mode, cart] of Object.entries(MODES)) {
		for (const [what, item] of AVAILABLE_ITEMS.filter(([, it]) => it.variants.length > 1)) {
			const at = `${mode} grid, no product link, ${what}`;
			assert.equal(BEFORE[`${at}: a press on the fetched card`], 'no live control', at);
			const { control, posts, basket } = JSON.parse(BEFORE[`${at}: a press on the hydrated card`]);
			assert.equal(control, cart ? 'Add to cart' : 'Buy', at);
			if (cart) assert.equal(basket, JSON.stringify([[item.variation_id, 1]]), at);
			else assert.equal(posts[0].body.variation_id, item.variation_id, at);
			const served = cardChunks(BEFORE[`${mode} grid, no product link: the served HTML, whole`])[AVAILABLE_ITEMS.findIndex(([w]) => w === what)];
			assert.ok(served.includes(`<button type="button" class="dc-square-shop-buy">${control}</button>`), at);
			assert.ok(!served.includes('data-variant-count') && !served.includes('data-variants'), at);
		}
	}
});

for (const name of Object.keys(BEFORE)) {
	test(`${name}: byte for byte what it was`, () => {
		assert.equal(NOW[name], BEFORE[name]);
	});
}

// Only when asked: the stored strings ARE what that commit's own files draw.
if (process.env.SQUARE_SHOP_BEFORE_DIR) {
	test('the stored strings are what the files in SQUARE_SHOP_BEFORE_DIR draw', async () => {
		const dir = resolve(process.env.SQUARE_SHOP_BEFORE_DIR);
		const before = await import(pathToFileURL(join(dir, 'product-page-core.js')).href);
		const drawn = await availableCards({ renderShopGrid: before.renderShopGrid, squareShopSource: readFileSync(join(dir, 'square-shop.js'), 'utf8') });
		assert.deepEqual(drawn, BEFORE);
	});
}
