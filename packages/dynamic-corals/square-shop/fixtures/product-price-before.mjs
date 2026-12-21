// For the tests that compare a product page with the one the frozen fa57bab worker drew.
//
// The product page's script now sets the price as text and appends the tax label as a node, and
// prints it in the decimals the charge uses; its tax word also reads Korean. Exactly five fragments
// of the page differ for it;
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
	["// tile#444: a code the browser does not list gets no decimals (digits gives null); the server's display amount is shown as is (product-page-core.js#plainPrice).\n\tfunction plain(a, cur) { return a == null || a === '' || !Number.isFinite(Number(a)) ? '' : String(a + ' ' + (cur || '')).trim(); }\n\tfunction updatePrice() { const v = current(); if (!v || !priceEl) return; priceEl.textContent = digits(String(v.currency||'USD').toUpperCase()) === null ? plain(v.display_price, v.currency) : fmt(v.price_minor, v.currency); appendTaxLabel(priceEl, v.currency); }",
		'function updatePrice() { const v = current(); if (v && priceEl) priceEl.innerHTML = fmt(v.price_minor, v.currency) + taxSuffix(v.currency); }'],
	// the Korean tax word in the script's own taxWord
	["if (l.indexOf('ja')===0) return '税込'; if (l.indexOf('ko')===0) return '세금 포함'; ",
		"if (l.indexOf('ja')===0) return '税込'; "],
	// the price formatter and its currency table (fmt and zero before; fmt and digits now)
	["\tfunction fmt(minor, cur) { const code=String(cur||'USD').toUpperCase(); const d=digits(code); if (d===null) return ''; try { const p=new Intl.NumberFormat(LOCALE,{style:'currency',currency:code,currencyDisplay:'narrowSymbol'}); const s=(p.formatToParts(0).find(x=>x.type==='currency')||{}).value; const lang=String(LOCALE).toLowerCase().split('-')[0]; const own=(lang==='ja'&&code==='JPY')||(lang==='zh'&&code==='CNY'); return new Intl.NumberFormat(LOCALE,{style:'currency',currency:code,currencyDisplay:s==='$'||((s==='\u00a5'||s==='\uffe5')&&!own)?'code':'symbol',minimumFractionDigits:d,maximumFractionDigits:d}).format(minor/Math.pow(10,d)).replace(/\uffe5/g,'\u00a5'); } catch { return ''; } }\n\tfunction digits(c) { const code=String(c).toUpperCase(); if (code && typeof Intl.supportedValuesOf === 'function' && Intl.supportedValuesOf('currency').indexOf(code) < 0) return null; return ['BIF','CLP','DJF','GNF','JPY','KMF','KRW','MGA','PYG','RWF','VND','VUV','XAF','XOF','XPF'].indexOf(code) >= 0 ? 0 : ['BHD','JOD','KWD','LYD','OMR','TND'].indexOf(code) >= 0 ? 3 : 2; }",
		"\tfunction fmt(minor, cur) { const code=String(cur||'USD').toUpperCase(); try { const p=new Intl.NumberFormat(LOCALE,{style:'currency',currency:code,currencyDisplay:'narrowSymbol'}); const s=(p.formatToParts(0).find(x=>x.type==='currency')||{}).value; const lang=String(LOCALE).toLowerCase().split('-')[0]; const own=(lang==='ja'&&code==='JPY')||(lang==='zh'&&code==='CNY'); return new Intl.NumberFormat(LOCALE,{style:'currency',currency:code,currencyDisplay:s==='$'||((s==='¥'||s==='￥')&&!own)?'code':'symbol'}).format(zero(code)?minor:minor/100).replace(/￥/g,'¥'); } catch { return (minor) + ' ' + code; } }\n\tfunction zero(c) { return ['JPY','KRW','VND','CLP','ISK','HUF'].indexOf(String(c).toUpperCase()) >= 0; }"],
];

export function productPriceBefore(html) {
	for (const [now, was] of FRAGMENTS) {
		assert.equal(html.split(now).length, 2, `found once: ${now.slice(0, 40)}`);
		html = html.split(now).join(was);
	}
	return html;
}
