// The page after payment in every view it had before a sold file: rendered and then run against one
// outcome answer. `completion-views-before.json` holds what the renderer drew before sold files.
// In it a full stop right after an address is written \u3002, so scripts/forbidden-terms.mjs can see where the address ends.
import { formatMoney } from '../product-page-core.js';

export const LANGS = ['en', 'ja', 'zh-Hant-TW', 'zh-Hans', 'ko'];
export const escaped = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const transport = { siteOwnedBuyerPages: [{ path: '/account', method: 'GET', kind: 'account', factsPath: '/api/account/surface' }] };

export async function page(renderCompletion, { lang = 'en', query = '', account = true } = {}) {
	globalThis.formatMoney = formatMoney;
	globalThis.escHtml = escaped;
	const env = { ASSETS: { fetch: async (req) => (new URL(req.url).pathname === '/shop/' ? new Response(`<!doctype html><html lang="${lang}"><head><title>Shop</title></head><body><main>GRID</main></body></html>`) : new Response('not found', { status: 404 })) } };
	const cfg = account ? { siteId: 'site-tea', apiTransport: transport } : { siteId: 'site-tea' };
	return (await renderCompletion(new Request('https://shop.example/shop/complete?ref=r1' + query), env, cfg, { shopPath: '/shop' })).text();
}

// Run the page's own script. `answers` are the outcome reads in turn, the last one repeating;
// `null` is a read that fails. `post` answers any other request.
export async function run(html, answers, { session = {}, post } = {}) {
	const script = html.match(/<script>(\(function\(\)\{const C=[\s\S]*?)<\/script>/)[1];
	const status = { textContent: '', attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; } };
	const root = { innerHTML: '', querySelector: () => status };
	const heading = { textContent: '' };
	const doc = { title: '', getElementById: (id) => (id === 'dc-shop-outcome' ? root : heading), createElement: () => ({ set textContent(v) { this._t = v; }, get innerHTML() { return escaped(this._t); } }) };
	const storage = (data) => ({ getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = v; }, removeItem: (k) => { delete data[k]; } });
	const asked = [], timers = [], went = [];
	const fetchFn = async (url, init) => {
		if (!url.startsWith('/api/v2/')) return post(url, init);
		asked.push(url);
		const answer = answers[Math.min(asked.length, answers.length) - 1];
		return { ok: answer !== null, json: async () => ({ ok: true, ...answer }) };
	};
	const win = { dispatchEvent() {}, sessionStorage: storage({ ...session }), location: { assign: (u) => went.push(u) } };
	new Function('document', 'fetch', 'localStorage', 'window', 'CustomEvent', 'setTimeout', script)(doc, fetchFn, storage({}), win, class {}, (f) => timers.push(f));
	const settle = () => new Promise((r) => setImmediate(r));
	await settle();
	const tick = async () => { timers.shift()(); await settle(); };
	return { root, status, heading, doc, asked, timers, went, tick };
}

const paid = { state: 'paid', order_ref: 'order-1', currency: 'TWD', total_minor: 156000, lines: [{ name: 'Tea bowl', qty: 1, amount_minor: 150000 }, { name: 'Shipping', qty: 1, amount_minor: 7000, kind: 'fee' }, { name: 'Off', qty: 1, amount_minor: -1000, kind: 'discount' }] };
const ecpay = { ...paid, invoice: { state: 'issued', invoice_no: 'AB12345678' } };
const note = { order_id: 'order-2', sub_type: 'FAMIC2C', logistics_type: 'CVS', fee_minor: 6000, currency: 'TWD', cod: true, total_minor: 126000, lines: [] };
export const TAB = { 'dc-native-ecpay:r1': JSON.stringify(note) };
export const RETURN = '&merchant_trade_no=T1';

// name → [outcome, where the page was opened]
export const VIEWS = {
	'paid summary': [paid, {}],
	'paid summary with address': [{ ...paid, confirmation_mail_to: 'a@example.com' }, {}],
	'paid without facts': [{ state: 'paid' }, {}],
	'paid, no confirmation': [{ ...paid, confirmation_mail: 'none' }, {}],
	'paid ECPay return': [ecpay, { query: RETURN }],
	'paid ECPay in this tab': [ecpay, { session: TAB }],
	'paid ECPay by link': [ecpay, {}],
	'cash on delivery in this tab': [{ ...paid, state: 'awaiting_collection' }, { session: TAB }],
	'cash on delivery by link': [{ ...paid, state: 'awaiting_collection' }, {}],
	'cash on delivery still pending': [{ state: 'pending' }, { session: TAB }],
	refunded: [{ ...paid, state: 'refunded' }, {}],
	pending: [{ state: 'pending' }, {}],
	canceled: [{ state: 'canceled' }, {}],
	unknown: [{ state: 'unknown' }, {}],
	'read failed': [null, {}]
};

// Everything a buyer sees, the waiting sentence after the last poll included.
export async function drawn(renderCompletion, lang, name, account, extra = {}) {
	const [outcome, at] = VIEWS[name];
	const html = await page(renderCompletion, { lang, query: at.query, account });
	const r = await run(html, [outcome && { ...outcome, ...extra }], { session: at.session });
	const first = r.root.innerHTML;
	let polls = 0;
	while (r.timers.length) { await r.tick(); polls++; }
	return { page: html.replace(/<script>[\s\S]*?<\/script>/g, ''), heading: r.heading.textContent, title: r.doc.title, body: first, last: r.root.innerHTML, polls };
}

// Every language with the account link; one without it.
export async function all(renderCompletion) {
	const out = {};
	for (const [lang, account] of [...LANGS.map((l) => [l, true]), ['en', false]]) {
		for (const name of Object.keys(VIEWS)) out[`${lang}, ${account ? 'account' : 'no account'}, ${name}`] = await drawn(renderCompletion, lang, name, account);
	}
	return out;
}
