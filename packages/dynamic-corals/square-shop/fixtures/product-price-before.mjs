// For the tests that compare a product page with the one the frozen fa57bab worker drew.
//
// The product page's script now sets the price as text and appends the tax label as a node, and
// prints it in the decimals the charge uses, and prints no amount for an option without a price; its
// tax word also reads Korean. Five fragments of the
// page differ for it. The script also keeps Add shut while the selected option is sold out, which is
// the seven fragments after those.
// `productPriceBefore` puts those back to their fa57bab spelling so every other byte stays compared. Each must be found exactly once.
// Never shipped.
import assert from 'node:assert/strict';

// [as it is now, as it was]
const FRAGMENTS = [
	['price. The price is always set as text (updatePrice below),\n\t// and the label is a node appended after it. The WORD',
		"price — currency is only ever compared to the literal\n\t// 'JPY', never interpolated, so no catalog-controlled string reaches innerHTML. The WORD"],
	["function appendTaxLabel(el, cur) { if (String(cur).toUpperCase() !== 'JPY') return; const s = document.createElement('small'); s.className = 'dc-tax-inclusive'; s.textContent = taxWord(LOCALE); el.appendChild(s); }",
		"function taxSuffix(cur) { return String(cur).toUpperCase() === 'JPY' ? '<small class=\"dc-tax-inclusive\">' + taxWord(LOCALE) + '</small>' : ''; }"],
	// tile#444 adds plain() and noSale() just before updatePrice, and updatePrice shows a code the browser
	// does not list as its display amount; an option nobody priced shows no amount. The fragment spans
	// them so the old single line is put back. syncAdd and the click also shut Add for such a code (the
	// two fragments of syncAdd below).
	["\t// tile#444: a code the browser does not list gets no decimals (digits gives null); the server's display amount is shown as is (product-page-core.js#plainPrice).\n\tfunction plain(a, cur) { return a == null || a === '' || !Number.isFinite(Number(a)) ? '' : String(a + ' ' + (cur || '')).trim(); }\n\t// tile#444: and an option in such a code is not sold here. The worker's refusal (no_sale) stands\n\t// whatever this browser knows; a code this browser does not list, or Intl refuses, is refused too.\n\tfunction accepts(code) { try { new Intl.NumberFormat('en', { style: 'currency', currency: code }); return true; } catch { return false; } }\n\tfunction noSale(v) { const code = String(v.currency||'USD').toUpperCase(); return v.no_sale === true || digits(code) === null || !accepts(code); }\n\t// An option nobody priced shows no amount and no tax word, as the server draws it: not a zero.\n\tfunction updatePrice() { const v = current(); if (!v || !priceEl) return; const none = v.price_minor == null; priceEl.textContent = noSale(v) ? plain(v.display_price, v.currency) : none ? '' : fmt(v.price_minor, v.currency); if (!none) appendTaxLabel(priceEl, v.currency); }",
		'\tfunction updatePrice() { const v = current(); if (v && priceEl) priceEl.innerHTML = fmt(v.price_minor, v.currency) + taxSuffix(v.currency); }'],
	// the Korean tax word in the script's own taxWord
	["if (l.indexOf('ja')===0) return '税込'; if (l.indexOf('ko')===0) return '세금 포함'; ",
		"if (l.indexOf('ja')===0) return '税込'; "],
	// the price formatter and its currency table (fmt and zero before; fmt and digits now)
	["\tfunction fmt(minor, cur) { const code=String(cur||'USD').toUpperCase(); const d=digits(code); if (d===null) return ''; try { const p=new Intl.NumberFormat(LOCALE,{style:'currency',currency:code,currencyDisplay:'narrowSymbol'}); const s=(p.formatToParts(0).find(x=>x.type==='currency')||{}).value; const lang=String(LOCALE).toLowerCase().split('-')[0]; const own=(lang==='ja'&&code==='JPY')||(lang==='zh'&&code==='CNY'); return new Intl.NumberFormat(LOCALE,{style:'currency',currency:code,currencyDisplay:s==='$'||((s==='\u00a5'||s==='\uffe5')&&!own)?'code':'symbol',minimumFractionDigits:d,maximumFractionDigits:d}).format(minor/Math.pow(10,d)).replace(/\uffe5/g,'\u00a5'); } catch { return ''; } }\n\tfunction digits(c) { const code=String(c).toUpperCase(); if (code && typeof Intl.supportedValuesOf === 'function' && Intl.supportedValuesOf('currency').indexOf(code) < 0) return null; return ['BIF','CLP','DJF','GNF','JPY','KMF','KRW','MGA','PYG','RWF','VND','VUV','XAF','XOF','XPF'].indexOf(code) >= 0 ? 0 : ['BHD','JOD','KWD','LYD','OMR','TND'].indexOf(code) >= 0 ? 3 : 2; }",
		"\tfunction fmt(minor, cur) { const code=String(cur||'USD').toUpperCase(); try { const p=new Intl.NumberFormat(LOCALE,{style:'currency',currency:code,currencyDisplay:'narrowSymbol'}); const s=(p.formatToParts(0).find(x=>x.type==='currency')||{}).value; const lang=String(LOCALE).toLowerCase().split('-')[0]; const own=(lang==='ja'&&code==='JPY')||(lang==='zh'&&code==='CNY'); return new Intl.NumberFormat(LOCALE,{style:'currency',currency:code,currencyDisplay:s==='$'||((s==='¥'||s==='￥')&&!own)?'code':'symbol'}).format(zero(code)?minor:minor/100).replace(/￥/g,'¥'); } catch { return (minor) + ' ' + code; } }\n\tfunction zero(c) { return ['JPY','KRW','VND','CLP','ISK','HUF'].indexOf(String(c).toUpperCase()) >= 0; }"],
	// Add follows the selected option's availability
	[',"add":"Add to cart","soldOut":"Sold out"};', '};'],
	["\t// Add is live only while the selected option can be bought. An option this page does not know\n\t// leaves the button as it was; the click below sends nothing for it either.\n\tfunction syncAdd() { const v = current(); if (!v || !addBtn) return; clearTimeout(addBtn._dcResetTimer); addBtn.disabled = v.available === false || noSale(v); addBtn.textContent = v.available === false ? L.soldOut : L.add; }\n", ''],
	['updatePrice(); syncAdd(); const v', 'updatePrice(); const v'],
	['\t\tif (v.available === false || noSale(v)) { syncAdd(); return; }\n', ''],
	['\t\taddBtn.textContent = L.added;\n', '\t\tconst original = addBtn.textContent;\n\t\taddBtn.textContent = L.added;\n'],
	['setTimeout(syncAdd, 1200)', 'setTimeout(() => { addBtn.textContent = original; addBtn.disabled = false; }, 1200)'],
	["\t// A reload can restore an option other than the one this page was drawn on, and it may have sold\n\t// out since: Add follows it, and so does the price. The drawn option keeps the server's price.\n\tsyncAdd();\n\tif (sel) { const drawn = sel.querySelector('option[selected]'); if (drawn && drawn.value !== sel.value) updatePrice(); }\n", ''],
];

export function productPriceBefore(html) {
	for (const [now, was] of FRAGMENTS) {
		assert.equal(html.split(now).length, 2, `found once: ${now.slice(0, 40)}`);
		html = html.split(now).join(was);
	}
	return html;
}
