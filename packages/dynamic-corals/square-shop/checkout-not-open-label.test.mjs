// What the shop says when the catalogue read is refused because its checkout is not active.
//
// Driven through the real mount: the catalogue fetch is answered, and what is asserted is the line
// the coral then writes into its root. The sentences are also held equal to the ones the site worker
// shows for the same state, so the two files cannot drift.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const SOURCE = readFileSync(join(here, 'square-shop.js'), 'utf8').replace(/\nexport \{[\s\S]*?\n\};?\s*$/, '\n');
const TEMPLATE = readFileSync(join(here, 'shop-function-template.js'), 'utf8');
const NATIVE_COPY = new Function(`${TEMPLATE.match(/\nconst NATIVE_COPY = \{\n[\s\S]*?\n\};\n/)[0]}\nreturn NATIVE_COPY;`)();

const SENTENCE = {
	'en-US': 'This shop is not taking payments yet.',
	'ja-JP': 'このショップはまだ支払いを受け付けていないため、現在ご購入いただけません。',
	'zh-TW': '這家店還在準備收款，目前無法購買。',
	'zh-CN': '这家店还在准备收款，目前无法购买。'
};
const LOAD_ERROR = {
	'en-US': "Couldn't load the shop right now.",
	'ja-JP': 'ショップを読み込めませんでした。',
	'zh-TW': '目前無法載入商店。',
	'zh-CN': '目前无法加载商店。'
};

const escHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const errorLine = (text) => `<p class="dc-square-shop-error">${escHtml(text)}</p>`;
const refusal = (status, body) => async () => ({ ok: false, status, json: async () => body });
const REFUSED = refusal(403, { error: 'checkout_module_not_activated' });

function makeEl(tag) {
	const el = {
		tagName: String(tag).toUpperCase(), children: [], className: '', textContent: '', href: '', _attrs: Object.create(null), _html: '',
		appendChild(c) { el.children.push(c); return c; },
		append(...cs) { el.children.push(...cs); },
		setAttribute(k, v) { el._attrs[k] = String(v); },
		getAttribute(k) { return k in el._attrs ? el._attrs[k] : null; },
		querySelector: () => null,
		querySelectorAll: () => []
	};
	el.classList = { add(c) { el.className = `${el.className} ${c}`.trim(); } };
	Object.defineProperty(el, 'innerHTML', { get() { return el._html; }, set(v) { el._html = String(v); el.children = []; } });
	return el;
}

function load(fetchImpl) {
	const document = { createElement: makeEl, head: makeEl('head'), querySelectorAll: () => [], addEventListener() {}, readyState: 'complete' };
	const window = { location: { href: 'https://shop.example/shop', origin: 'https://shop.example', pathname: '/shop' } };
	return new Function('document', 'window', 'fetch',
		`${SOURCE}\nreturn { mount, LABEL_DICTIONARIES, localeDictionary };`
	)(document, window, fetchImpl);
}

async function mounted(locale, fetchImpl, attrs = {}) {
	const root = makeEl('div');
	for (const [k, v] of Object.entries({ 'data-site-id': 's_1', 'data-locale': locale, ...attrs })) root.setAttribute(k, v);
	await load(fetchImpl).mount(root);
	return root;
}

test("the coral's sentences are the site worker's, locale for locale", () => {
	const { LABEL_DICTIONARIES } = load(REFUSED);
	assert.deepEqual(Object.keys(LABEL_DICTIONARIES).sort(), Object.keys(NATIVE_COPY).sort());
	for (const [locale, sentence] of Object.entries(SENTENCE)) {
		assert.equal(LABEL_DICTIONARIES[locale].notOpen, sentence);
		assert.equal(LABEL_DICTIONARIES[locale].notOpen, NATIVE_COPY[locale].checkoutNotOpen);
	}
});

for (const [locale, sentence] of Object.entries(SENTENCE)) {
	test(`${locale}: a refused catalogue read says the shop is not taking payments`, async () => {
		assert.equal((await mounted(locale, REFUSED)).innerHTML, errorLine(sentence));
	});
}

test('a language without its own row reads the row it falls back to', async () => {
	assert.equal((await mounted('fr-FR', REFUSED)).innerHTML, errorLine(SENTENCE['en-US']));
	assert.equal((await mounted('zh-Hans', REFUSED)).innerHTML, errorLine(SENTENCE['zh-CN']));
	assert.equal((await mounted('zh', REFUSED)).innerHTML, errorLine(SENTENCE['zh-TW']));
});

test('data-not-open-label overrides the sentence, and data-error-label does not', async () => {
	assert.equal((await mounted('en-US', REFUSED, { 'data-not-open-label': 'Opening soon.' })).innerHTML, errorLine('Opening soon.'));
	assert.equal((await mounted('en-US', REFUSED, { 'data-error-label': 'Broken.' })).innerHTML, errorLine(SENTENCE['en-US']));
});

const OTHERS = {
	'403 with another error': refusal(403, { error: 'checkout_catalogue_not_activated' }),
	'403 with no error field': refusal(403, {}),
	'403 with a null body': refusal(403, null),
	'403 that is not JSON': async () => ({ ok: false, status: 403, json: async () => { throw new SyntaxError('not json'); } }),
	'401 with the same body': refusal(401, { error: 'checkout_module_not_activated' }),
	'404 with the same body': refusal(404, { error: 'checkout_module_not_activated' }),
	'500': refusal(500, { error: 'x' }),
	'a thrown read': async () => { throw new TypeError('network'); },
	'a thrown nothing': () => Promise.reject(undefined)
};

for (const [name, answer] of Object.entries(OTHERS)) {
	test(`${name}: the shop could not be loaded, as before`, async () => {
		for (const [locale, text] of Object.entries(LOAD_ERROR)) {
			assert.equal((await mounted(locale, answer)).innerHTML, errorLine(text));
		}
	});
}

test('edge-rendered cards stay as a browse-only grid under the refusal', async () => {
	const attrs = { 'data-variation-id': 'V1', 'data-variant-count': '2', 'data-price': '5', 'data-currency': 'USD' };
	const card = { getAttribute: (k) => (k in attrs ? attrs[k] : null), querySelector: () => null };
	const root = makeEl('div');
	root.setAttribute('data-site-id', 's_1');
	root.setAttribute('data-cart', '1');
	// Cards that stand for two variations and name neither, so the cart asks for the catalogue.
	root.querySelector = (sel) => (sel === '.dc-square-shop-grid[data-ssr]' ? { querySelectorAll: () => [card] } : null);
	let reads = 0;
	await load(async () => { reads++; return REFUSED(); }).mount(root);

	assert.equal(reads, 1);
	assert.deepEqual(root.children.map((c) => c.className), ['dc-square-shop-cart-offline', 'dc-square-shop-grid']);
	assert.equal(root.children[0].textContent, "The cart can't be reached right now — you can still browse, and nothing in your cart has changed.");
	assert.equal(root.children[1].children.length, 1);
});
