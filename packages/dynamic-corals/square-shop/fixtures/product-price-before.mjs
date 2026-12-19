// For the tests that compare a product page with the one the frozen fa57bab worker drew.
//
// The product page's script now sets the price as text and appends the tax label as a node, and
// prints it in the decimals the charge uses. Exactly four fragments of the page differ for it;
// `productPriceBefore` puts those back to their fa57bab spelling so every other byte stays compared. Each must be found exactly once.
// Never shipped.
import assert from 'node:assert/strict';

// [as it is now, as it was]
const FRAGMENTS = [
	['price. The price is always set as text (updatePrice below),\n\t// and the label is a node appended after it. The WORD',
		"price — currency is only ever compared to the literal\n\t// 'JPY', never interpolated, so no catalog-controlled string reaches innerHTML. The WORD"],
	["function appendTaxLabel(el, cur) { if (String(cur).toUpperCase() !== 'JPY') return; const s = document.createElement('small'); s.className = 'dc-tax-inclusive'; s.textContent = taxWord(LOCALE); el.appendChild(s); }",
		"function taxSuffix(cur) { return String(cur).toUpperCase() === 'JPY' ? '<small class=\"dc-tax-inclusive\">' + taxWord(LOCALE) + '</small>' : ''; }"],
	// tile#444 adds unknown() just before updatePrice, and updatePrice shows a code the browser does
	// not list as its display amount; the fragment spans both so the old single line is put back.
	["// tile#444: a code the browser does not list is not scaled by a guess; the server's display amount is shown as is (product-page-core.js#currencyUnknown).\n\tfunction unknown(c) { const k=String(c||'').toUpperCase(); return !!k && typeof Intl.supportedValuesOf === 'function' && Intl.supportedValuesOf('currency').indexOf(k) < 0; }\n\tfunction updatePrice() { const v = current(); if (!v || !priceEl) return; priceEl.textContent = unknown(v.currency) ? (v.display_price == null ? '' : v.display_price + ' ' + v.currency) : fmt(v.price_minor, v.currency); appendTaxLabel(priceEl, v.currency); }",
		'function updatePrice() { const v = current(); if (v && priceEl) priceEl.innerHTML = fmt(v.price_minor, v.currency) + taxSuffix(v.currency); }'],
	// the price formatter and its currency table (fmt and zero before; fmt and digits now)
	["\tfunction fmt(minor, cur) { const code=String(cur||'USD').toUpperCase(); const d=digits(code); try { const p=new Intl.NumberFormat(LOCALE,{style:'currency',currency:code,currencyDisplay:'narrowSymbol'}); const s=(p.formatToParts(0).find(x=>x.type==='currency')||{}).value; const lang=String(LOCALE).toLowerCase().split('-')[0]; const own=(lang==='ja'&&code==='JPY')||(lang==='zh'&&code==='CNY'); return new Intl.NumberFormat(LOCALE,{style:'currency',currency:code,currencyDisplay:s==='$'||((s==='¥'||s==='￥')&&!own)?'code':'symbol',minimumFractionDigits:d,maximumFractionDigits:d}).format(minor/Math.pow(10,d)).replace(/￥/g,'¥'); } catch { return (minor) + ' ' + code; } }\n\tfunction digits(c) { const k=String(c).toUpperCase(); return ['BIF','CLP','DJF','GNF','JPY','KMF','KRW','MGA','PYG','RWF','VND','VUV','XAF','XOF','XPF'].indexOf(k) >= 0 ? 0 : ['BHD','JOD','KWD','LYD','OMR','TND'].indexOf(k) >= 0 ? 3 : 2; }",
		"\tfunction fmt(minor, cur) { const code=String(cur||'USD').toUpperCase(); try { const p=new Intl.NumberFormat(LOCALE,{style:'currency',currency:code,currencyDisplay:'narrowSymbol'}); const s=(p.formatToParts(0).find(x=>x.type==='currency')||{}).value; const lang=String(LOCALE).toLowerCase().split('-')[0]; const own=(lang==='ja'&&code==='JPY')||(lang==='zh'&&code==='CNY'); return new Intl.NumberFormat(LOCALE,{style:'currency',currency:code,currencyDisplay:s==='$'||((s==='¥'||s==='￥')&&!own)?'code':'symbol'}).format(zero(code)?minor:minor/100).replace(/￥/g,'¥'); } catch { return (minor) + ' ' + code; } }\n\tfunction zero(c) { return ['JPY','KRW','VND','CLP','ISK','HUF'].indexOf(String(c).toUpperCase()) >= 0; }"],
];

export function productPriceBefore(html) {
	for (const [now, was] of FRAGMENTS) {
		assert.equal(html.split(now).length, 2, `found once: ${now.slice(0, 40)}`);
		html = html.split(now).join(was);
	}
	return html;
}
