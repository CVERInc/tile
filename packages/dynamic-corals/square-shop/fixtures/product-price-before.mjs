// For the tests that compare a product page with the one the frozen fa57bab worker drew.
//
// The product page's script now sets the price as text and appends the tax label as a node. Exactly
// three fragments of the page differ for it; `productPriceBefore` puts those back to their fa57bab
// spelling so every other byte stays compared. Each must be found exactly once. Never shipped.
import assert from 'node:assert/strict';

// [as it is now, as it was]
const FRAGMENTS = [
	['price. The price is always set as text (updatePrice below),\n\t// and the label is a node appended after it. The WORD',
		"price — currency is only ever compared to the literal\n\t// 'JPY', never interpolated, so no catalog-controlled string reaches innerHTML. The WORD"],
	["function appendTaxLabel(el, cur) { if (String(cur).toUpperCase() !== 'JPY') return; const s = document.createElement('small'); s.className = 'dc-tax-inclusive'; s.textContent = taxWord(LOCALE); el.appendChild(s); }",
		"function taxSuffix(cur) { return String(cur).toUpperCase() === 'JPY' ? '<small class=\"dc-tax-inclusive\">' + taxWord(LOCALE) + '</small>' : ''; }"],
	['if (!v || !priceEl) return; priceEl.textContent = fmt(v.price_minor, v.currency); appendTaxLabel(priceEl, v.currency); }',
		'if (v && priceEl) priceEl.innerHTML = fmt(v.price_minor, v.currency) + taxSuffix(v.currency); }'],
];

export function productPriceBefore(html) {
	for (const [now, was] of FRAGMENTS) {
		assert.equal(html.split(now).length, 2, `found once: ${now.slice(0, 40)}`);
		html = html.split(now).join(was);
	}
	return html;
}
