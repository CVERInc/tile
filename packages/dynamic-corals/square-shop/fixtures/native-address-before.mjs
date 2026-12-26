// For the tests that compare a native shop page with the one drawn before Buy could ask for a delivery
// address.
//
// The checkout script of a page with a Buy that can be pressed now carries the address form and calls it.
// `nativeAddressBefore` takes exactly those pieces out of an en-US page without a payment-method choice or a
// coupon field, so every other byte stays compared. Each must be found exactly once; the form's own
// function must be the template's, byte for byte. A page without the form is returned as it is.
// Never shipped.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { formatMoney } from '../product-page-core.js';

const template = readFileSync(new URL('../shop-function-template.js', import.meta.url), 'utf8');
const start = template.indexOf('function nativeAddressClient(');
const client = template.slice(start, template.indexOf('\n}\n', start) + 2);
assert.ok(start > 0 && client.length > 1000, 'the form\'s function is in the template');

// [as it is now, as it was]
const FRAGMENTS = [
	[',"locale":"en-US","address":{"needed":"Enter the shipping address.","incomplete":"Enter the address, the country, and a city or postal code.","feeUnknown":"The shipping fee could not be loaded. Try again.","changed":"The total has changed. Check it, then press again.","name":"Recipient","line1":"Address","line2":"Address line 2 (optional)","city":"City","state":"State or region","postal":"Postal code","country":"Country","fee":"Shipping","total":"Cart total"}};', '};'],
	[`const FM=(${formatMoney.toString()});const A=(${client})(C.address,C.locale,W,null,FM);`, ''],
	['parent.insertBefore(wrap,A.anchor(button))', 'parent.insertBefore(wrap,button)'],
	["const missing=A.incomplete(button);if(missing){if(status){status.textContent=missing;status.setAttribute('data-ejecta-status-tone','error')}return}", ''],
	['A.lock(button,true);', ''],
	["let addressCode='';let addressMsg='';", ''],
	["addressMsg=await A.changed(button);if(addressMsg===A.refused){currencyRefused=true;addressMsg=''}if(currencyRefused||addressMsg)throw new Error('total not seen');", ''],
	["const sent=A.body(button,body);const checkout=await fetch('/api/checkout',sent?{", "const checkout=await fetch('/api/checkout',body?{"],
	['body:sent}', 'body:body}'],
	['addressCode=A.code(checkout.status,result);', ''],
	["A.lock(button,false);if(addressCode){addressMsg=await A.answer(button,addressCode);if(addressMsg===A.refused){currencyRefused=true;addressMsg=''}}", ''],
	['addressMsg?addressMsg:', ''],
];

export function nativeAddressBefore(html) {
	if (!html.includes('nativeAddressClient')) return html;
	for (const [now, was] of FRAGMENTS) {
		assert.equal(html.split(now).length, 2, `found once: ${now.slice(0, 40)}`);
		html = html.split(now).join(was);
	}
	return html;
}
