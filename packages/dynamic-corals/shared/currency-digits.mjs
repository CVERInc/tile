// Both standalone shop scripts must remain import-free. Follow the cart badge
// pattern and pin their copies to this helper in sponsor-core.test.mjs.
// This is a display lookup. Validate the code and ISO exceptions before charging.
export function currencyDigits(currency) {
	const code = String(currency || '').toUpperCase();
	if (['BIF', 'CLP', 'DJF', 'GNF', 'JPY', 'KMF', 'KRW', 'MGA', 'PYG', 'RWF', 'VND', 'VUV', 'XAF', 'XOF', 'XPF'].indexOf(code) >= 0) return 0;
	return ['BHD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND'].indexOf(code) >= 0 ? 3 : 2;
}
