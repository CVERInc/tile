// @ts-nocheck — plain untyped JS (checker pragma only).
// @tile/dynamic-corals — square-shop / product-page-core.
//
// PORTABLE render core for a single product's page. Pure: `renderProductPage
// (product, config)` takes the normalized Product (the same shape square_catalog
// and stripe_catalog emit) plus per-site config, and returns { title, headMeta,
// bodyHtml } — NO I/O, NO host/framework assumptions. It runs in two places
// unchanged:
//   • the CF Pages Function (edge, per request) — for live data + per-product OG
//     that social scrapers see server-side;
//   • Node (tests) — so gallery / variant / schema markup is verified.
// The Function injects `headMeta` into the site shell's <head> and `bodyHtml`
// into its <main>, so the page IS a page of the seller's own site.
//
// The buy interaction (variant select, add-to-cart) is a small inline script
// that writes the SAME localStorage cart key as the grid widget (square-shop.js
// `CART_STORE_PREFIX`), so a product page and the /shop grid share ONE cart;
// checkout itself lives on /shop (this page links there).

const CART_STORE_PREFIX = 'dc-square-shop-cart:'; // MUST match square-shop.js

function escHtml(s) {
	return String(s == null ? '' : s).replace(/[&<>"]/g, (c) =>
		({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])
	);
}
function escAttr(s) {
	return escHtml(s).replace(/'/g, '&#39;');
}
// Safe JSON for a <script type="application/ld+json"> block.
function jsonLd(obj) {
	return JSON.stringify(obj).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
}
// 🔴 tile#444. The comments for this function sit out here because its source is inlined into pages
// as text, comments and all.
// · UGX, ISK and IQD are 2 decimals in the table below on purpose: that is how the payment provider
//   takes a charge in them, not their ISO 4217 exponent.
// · A code the runtime does not list (Intl.supportedValuesOf) is given no number of decimals at all:
//   any number would be a guess, and a wrong one moves the price by 10x or 100x. This function only
//   has a stored minor amount, so it shows no price for such a code, and none for a code Intl
//   refuses, rather than a scaled or a raw one. A runtime that cannot list currencies keeps the table.
// · Every copy of the table, and of the check before it, is compared by currency-table-copies.test.mjs.
export function formatMoney({ minor, currency, locale }) {
	const code = String(currency || 'USD').toUpperCase();
	if (code && typeof Intl.supportedValuesOf === 'function' && Intl.supportedValuesOf('currency').indexOf(code) < 0) return '';
	// The decimals a stored amount is charged in; never Intl's. Inlined into pages as text, so the
	// table lives here.
	const zero = ['BIF', 'CLP', 'DJF', 'GNF', 'JPY', 'KMF', 'KRW', 'MGA', 'PYG', 'RWF', 'VND', 'VUV', 'XAF', 'XOF', 'XPF'];
	const three = ['BHD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND'];
	const digits = zero.indexOf(code) >= 0 ? 0 : three.indexOf(code) >= 0 ? 3 : 2;
	const pageLocale = locale || 'en-US';
	try {
		const probe = new Intl.NumberFormat(pageLocale, { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol' });
		const symbol = (probe.formatToParts(0).find((part) => part.type === 'currency') || {}).value;
		const language = String(pageLocale).toLowerCase().split('-')[0];
		const ownYen = (language === 'ja' && code === 'JPY') || (language === 'zh' && code === 'CNY');
		const currencyDisplay = symbol === '$' || ((symbol === '¥' || symbol === '￥') && !ownYen) ? 'code' : 'symbol';
		return new Intl.NumberFormat(pageLocale, { style: 'currency', currency: code, currencyDisplay, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(Number(minor) / (10 ** digits)).replace(/￥/g, '¥');
	} catch {
		return '';
	}
}
// The same table for the callers that cannot reach formatMoney's own copy: null for a code the
// runtime does not list (see formatMoney's notes above). No currency at all ('') is not an unknown
// one: it keeps the table's default, as before.
function currencyDigits(currency) {
	const code = String(currency || '').toUpperCase();
	if (code && typeof Intl.supportedValuesOf === 'function' && Intl.supportedValuesOf('currency').indexOf(code) < 0) return null;
	if (['BIF', 'CLP', 'DJF', 'GNF', 'JPY', 'KMF', 'KRW', 'MGA', 'PYG', 'RWF', 'VND', 'VUV', 'XAF', 'XOF', 'XPF'].indexOf(code) >= 0) return 0;
	return ['BHD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND'].indexOf(code) >= 0 ? 3 : 2;
}
// A display amount shown as it came, with its code, for a currency that gets no number of decimals.
// Nothing when there is no usable amount: never "NaN ZZZ" or " ZZZ".
function plainPrice(displayAmount, currency) {
	if (displayAmount == null || displayAmount === '' || !Number.isFinite(Number(displayAmount))) return '';
	return `${displayAmount} ${currency || ''}`.trim();
}
// A price nobody sent. It is not zero: a real 0 is a price.
function noPrice(value) {
	return value == null || value === '' || isNaN(Number(value));
}

function fmtPrice(displayAmount, currency, locale) {
	if (displayAmount == null) return '';
	const code = String(currency || 'USD').toUpperCase();
	const digits = currencyDigits(code);
	if (digits === null) return plainPrice(displayAmount, currency);
	try {
		new Intl.NumberFormat('en', { style: 'currency', currency: code });
		return formatMoney({ minor: Math.round(Number(displayAmount) * (10 ** digits)), currency: code, locale });
	} catch { return plainPrice(displayAmount, currency); }
}
// JP sellers show ONE tax-inclusive price — no per-site setting, WHETHER it shows follows the
// merchant's currency (RUNBOOK-square-seller-connection-to-rsp-2026-08-27.md, 「稅的定案」). A small
// muted label appended AFTER the already-escaped price text, never inside fmtPrice's own return
// value, so fmtPrice keeps returning plain text and every other caller/test of it is untouched.
//
// 🩸 0.11.10 (finding #15, 2026-09-03 cold-read): the WORD used to be the literal '税込' regardless
// of the page it rendered on — the same defect square-shop.js's client half had (fixed there the
// same release; see its own note on taxInclusiveSuffix). WHETHER the label shows still follows the
// CURRENCY (a JPY item is JPY-priced everywhere); WHAT WORD it uses follows the PAGE's own locale —
// this is the worker's SSR half of that fix, so a zh-TW/en-US/zh-CN shop's edge-rendered grid
// agrees with its own hydrated client instead of only agreeing with a Japanese one.
function taxWord(locale) {
	const l = String(locale || '').toLowerCase();
	if (l.startsWith('ja')) return '税込';
	if (l.startsWith('ko')) return '세금 포함';
	if (l.startsWith('zh')) return (l.includes('hans') || /-(cn|sg)(-|$)/.test(l)) ? '含税' : '含稅';
	return 'incl. tax';
}
function taxInclusiveSuffix(currency, locale) {
	return String(currency || '').toUpperCase() === 'JPY' ? `<small class="dc-tax-inclusive">${escHtml(taxWord(locale))}</small>` : '';
}

// A printed price: nothing at all, tax word included, without an amount or a knowable currency ('').
// Kept in step with square-shop.js#cardPriceHtml.
function priceHtml(min, max, currency, locale) {
	if (noPrice(min) || currency === '') return '';
	const text = max == null || max === min ? fmtPrice(min, currency, locale) : `${fmtPrice(min, currency, locale)}~${fmtPrice(max, currency, locale)}`;
	return `${escHtml(text)}${taxInclusiveSuffix(currency, locale)}`;
}

// ── the item-detail shape, and the older one underneath it ───────────────
// mixfairy and RSP (reef PR #107) both answer the RICH shape: `title`, `images[]`
// and `variants[]`. An RSP older than that PR answered only the FLAT fields —
// `name`, `variation_id`, `price_minor`, `display_price`, `currency`,
// `image_url` — and read literally, that shape has NO variants, which is what
// renders a blank title, an empty gallery and a disabled "Sold out" button on a
// page every grid card links to (RUNBOOK-square-seller-connection-to-rsp-
// 2026-08-27.md §7 #2).
//
// So the flat fields are read as a ONE-VARIANT product: a floor, never an
// override. A backend that sends `variants[]` is believed about every one of
// them, and this normalisation is invisible to it.
// The two money fields are each other's fallback, so one missing field never
// reaches the page as an empty price or a NaN. Neither is computed when the
// backend sent it — this only fills a hole.
//
// 🩸 `itemCurrency` is the second fallback, and it decides a FACTOR OF 100. A variant
// inherits its item's currency everywhere it is read, but these two measured `v.currency` alone
// against the zero-decimal list — so a variant with a price and no currency of its own was judged
// against an empty string, and ¥2200 became ¥22 (and back the other way, ¥2200 became ¥220000).
// Same fix as square-shop.js#variantDisplayPrice; the two files answer the same question and must
// answer it the same way.
function variantDisplayPrice(v, itemCurrency) {
	if (!v) return null;
	if (!noPrice(v.display_price)) return Number(v.display_price);
	if (noPrice(v.price_minor)) return null;
	const s = centsToDecimalString(Number(v.price_minor), v.currency || itemCurrency);
	return s === undefined ? null : Number(s);
}
function variantPriceMinor(v, itemCurrency) {
	if (!v) return null;
	if (!noPrice(v.price_minor)) return Number(v.price_minor);
	if (noPrice(v.display_price)) return null;
	const digits = currencyDigits(v.currency || itemCurrency);
	if (digits === null) return null;
	const major = Number(v.display_price);
	return Math.round(major * (10 ** digits));
}

export function normalizeProduct(product) {
	const p = product || {};
	const title = p.title || p.name || '';
	let images = (Array.isArray(p.images) ? p.images : []).filter(Boolean);
	if (images.length === 0 && p.image_url) images = [p.image_url];
	let variants = (Array.isArray(p.variants) ? p.variants : []).filter((v) => v && v.id);
	if (variants.length === 0 && p.variation_id) {
		variants = [{
			id: p.variation_id,
			title: title,
			price_minor: p.price_minor,
			currency: p.currency,
			display_price: p.display_price,
			image_url: p.image_url || '',
			// A flat item that does carry an `available` of its own: it is this one variation's. The
			// grid already reads it there (itemSoldOut, for an item that lists no variations), so the
			// grid, this page and its structured data give one answer. Absent stays absent here, and
			// is read as available just below.
			available: p.available
		}];
	}
	variants = variants.map((v) => ({
		...v,
		// ABSENT must mean buyable. `available` is usually not in the flat shape at all, and
		// reading a missing field as false is how an entire catalog renders sold
		// out. An explicit `false` is still honoured — that one the backend meant.
		available: v.available !== false,
		display_price: variantDisplayPrice(v, p.currency),
		price_minor: variantPriceMinor(v, p.currency)
	}));
	return { ...p, title, images, variants };
}

// The sold-out label follows the page's declared locale (the declared language, not a
// hard-coded English string). An author-supplied `labels.soldOut` still wins. Same zh split as
// square-shop.js's label dictionary: Traditional by default, Simplified on an explicit signal.
function soldOutLabel(locale) {
	const n = String(locale || '').toLowerCase();
	if (n.startsWith('ja')) return '売り切れ';
	if (n.startsWith('ko')) return '품절';
	if (n.startsWith('zh')) return (n.includes('hans') || /-(cn|sg)(-|$)/.test(n)) ? '已售罄' : '已售完';
	return 'Sold out';
}

// Whether a catalog item can be bought at all. THE RULE, for this file and square-shop.js: a
// variation is sold out only when its `available` is an explicit `false`. ABSENT means available (an
// older backend does not send the field). An item is sold out when every one of its variations is; an
// item that lists none is read by its own `available`. Same function as square-shop.js#itemSoldOut.
function itemSoldOut(it) {
	const variants = (it && Array.isArray(it.variants) ? it.variants : []).filter((v) => v && v.id);
	return variants.length ? variants.every((v) => v.available === false) : !!it && it.available === false;
}

// ── recurring plans ──────────────────────────────────────────────────────
// The worker half of square-shop.js's plan rendering: the SAME interval words, the SAME Subscribe
// word and the SAME refusal sentences, per language, because the page this draws and the page the
// coral hydrates it into must say one thing. They are copies, and recurring-plan-parity.test.mjs
// holds them against the coral's own dictionaries so a drift fails a test.
//
// A plan is bought alone (POST /api/v2/shop/subscribe with a price id) and is never in the cart.
const PLAN_INTERVALS = ['day', 'week', 'month', 'year'];
const PLAN_INTERVAL_TEXT = {
	en: { one: { day: 'day', week: 'week', month: 'month', year: 'year' }, many: { day: 'days', week: 'weeks', month: 'months', year: 'years' }, join: ' ' },
	ja: { one: { day: '日', week: '週', month: '月', year: '年' }, many: { day: '日', week: '週間', month: 'か月', year: '年' }, join: '' },
	'zh-TW': { one: { day: '天', week: '週', month: '月', year: '年' }, many: { day: '天', week: '週', month: '個月', year: '年' }, join: ' ' },
	'zh-CN': { one: { day: '天', week: '周', month: '月', year: '年' }, many: { day: '天', week: '周', month: '个月', year: '年' }, join: ' ' },
	ko: { one: { day: '일', week: '주', month: '월', year: '년' }, many: { day: '일', week: '주', month: '개월', year: '년' }, join: '' }
};
const PLAN_COPY = {
	en: { subscribe: 'Subscribe', pending: 'Taking you to payment…', error: "Couldn't start checkout — try again.", busy: 'Too many tries just now — wait a moment and try again.', closed: "This shop isn't taking orders right now.", again: 'That order was already started — please try again.', bought: 'This subscription was already bought in this browser. Pressing the button again buys another one.', unavailable: "The shop isn't responding — please try again shortly." },
	ja: { subscribe: '定期購入', pending: 'お支払い画面へ移動しています…', error: 'お会計を開始できませんでした。もう一度お試しください。', busy: 'アクセスが集中しています。少し待ってからお試しください。', closed: '現在このショップでは注文を受け付けていません。', again: 'この注文はすでに開始されています。もう一度お試しください。', bought: 'この定期購入は、このブラウザですでに購入済みです。もう一度ボタンを押すと、別の定期購入をもう1件購入することになります。', unavailable: 'ショップが応答していません。しばらくしてからお試しください。' },
	'zh-TW': { subscribe: '訂閱', pending: '正在前往付款頁面…', error: '無法開始結帳，請再試一次。', busy: '目前嘗試次數過多，請稍候再試。', closed: '此商店目前不接受訂單。', again: '此訂單已開始，請再試一次。', bought: '這個瀏覽器已經買過這項訂閱。再按一次會另外再買一份。', unavailable: '商店目前沒有回應，請稍後再試。' },
	'zh-CN': { subscribe: '订阅', pending: '正在前往支付页面…', error: '无法开始结算，请再试一次。', busy: '目前尝试次数过多，请稍候再试。', closed: '此商店目前不接受订单。', again: '此订单已开始，请再试一次。', bought: '这个浏览器已经买过这项订阅。再按一次会另外再买一份。', unavailable: '商店目前没有响应，请稍后再试。' },
	ko: { subscribe: '구독하기', pending: '결제 화면으로 이동하고 있습니다…', error: '결제를 시작하지 못했습니다. 다시 시도해 주세요.', busy: '지금은 요청이 많습니다. 잠시 기다린 후 다시 시도해 주세요.', closed: '이 상점은 지금 주문을 받지 않습니다.', again: '이 주문은 이미 시작되었습니다. 다시 시도해 주세요.', bought: '이 브라우저에서 이미 구매한 구독입니다. 버튼을 다시 누르면 구독을 하나 더 구매하게 됩니다.', unavailable: '상점이 응답하지 않습니다. 잠시 후 다시 시도해 주세요.' }
};
function planLocaleKey(locale) {
	const n = String(locale || '').toLowerCase();
	if (n.startsWith('ja')) return 'ja';
	if (n.startsWith('ko')) return 'ko';
	if (n.startsWith('zh')) return (n.includes('hans') || /-(cn|sg)(-|$)/.test(n)) ? 'zh-CN' : 'zh-TW';
	return 'en';
}
export function planIntervalText(interval, count, locale) {
	const row = PLAN_INTERVAL_TEXT[planLocaleKey(locale)];
	if (!row.one[interval]) return '';
	const n = Math.floor(Number(count)) || 1;
	return n === 1 ? `/ ${row.one[interval]}` : `/ ${n}${row.join}${row.many[interval]}`;
}
export function planCopy(locale) {
	return PLAN_COPY[planLocaleKey(locale)];
}
// Only a plan this page can sell is kept: a name, and at least one price with an id, an amount and
// an interval it knows how to say. Same rule as square-shop.js#normalizePlans.
export function normalizeRecurringPlans(raw) {
	const out = [];
	for (const plan of Array.isArray(raw) ? raw : []) {
		if (!plan || typeof plan !== 'object') continue;
		const prices = [];
		for (const price of Array.isArray(plan.prices) ? plan.prices : []) {
			if (!price || typeof price !== 'object' || !price.id || PLAN_INTERVALS.indexOf(price.interval) < 0) continue;
			const minor = Number(price.amount_minor);
			if (price.display_price == null && !Number.isFinite(minor)) continue;
			const count = Math.floor(Number(price.interval_count));
			prices.push({
				id: String(price.id),
				amount_minor: Number.isFinite(minor) ? minor : null,
				currency: String(price.currency || ''),
				display_price: price.display_price == null ? null : Number(price.display_price),
				interval: price.interval,
				interval_count: count > 0 ? count : 1
			});
		}
		if (prices.length) out.push({ product_id: String(plan.product_id || ''), name: String(plan.name || ''), prices });
	}
	return out;
}
function recurringPlanPriceText(price, locale) {
	const amount = price.display_price != null && !isNaN(price.display_price)
		? fmtPrice(price.display_price, price.currency, locale)
		: formatMoney({ minor: price.amount_minor, currency: price.currency, locale });
	// No price (a code the runtime does not list, with no display amount) is no price line either.
	if (!amount) return '';
	return `${amount} ${planIntervalText(price.interval, price.interval_count, locale)}`.trim();
}
// The plans block the edge draws into the /shop grid: the markup square-shop.js builds client-side,
// plus the plans themselves as JSON on the block so the coral can hydrate it with no second request.
export function renderPlansHtml(plans, config) {
	config = config || {};
	const list = normalizeRecurringPlans(plans);
	if (list.length === 0) return '';
	const locale = config.locale || 'en-US';
	const label = (config.labels && config.labels.subscribe) || planCopy(locale).subscribe;
	const cards = list.map((plan) => `<div class="dc-square-shop-card dc-square-shop-plan" data-product-id="${escAttr(plan.product_id)}">`
		+ `<div class="dc-square-shop-body"><p class="dc-square-shop-name">${escHtml(plan.name)}</p>`
		+ plan.prices.map((price) => `<div class="dc-square-shop-plan-price" data-price-id="${escAttr(price.id)}">`
			+ `<p class="dc-square-shop-price">${escHtml(recurringPlanPriceText(price, locale))}</p>`
			+ `<button type="button" class="dc-square-shop-buy dc-square-shop-subscribe"${currencyDigits(price.currency) === null ? ' disabled' : ''}>${escHtml(label)}</button></div>`).join('')
		+ `</div></div>`).join('');
	// tile#444: a price in a code the runtime does not list carries no_sale, so the browser keeps the refusal.
	const ssr = list.map((plan) => ({ ...plan, prices: plan.prices.map((price) => (currencyDigits(price.currency) === null ? { ...price, no_sale: true } : price)) }));
	return `<div class="dc-square-shop-grid dc-square-shop-plans" data-plans-ssr="${escAttr(JSON.stringify(ssr))}" style="margin-top:24px">${cards}</div>`;
}
// The product page's own plans block, plus the one script that posts a Subscribe. It is SEPARATE
// from the page's cart script (renderClientScript) and absent when there are no plans, so a page
// without plans is byte for byte the page it was. No cart code is touched: a plan is never added to
// the basket, and its sold record is written EMPTY so the paid return clears nothing of the basket.
function renderPlansBlock(plans, config, locale) {
	const list = normalizeRecurringPlans(plans);
	if (list.length === 0) return { html: '', script: '' };
	const copy = planCopy(locale);
	const label = (config.labels && config.labels.subscribe) || copy.subscribe;
	const html = `<div class="dc-pp-plans" data-dc-plans>` + list.map((plan) => plan.prices.map((price) => `<div class="dc-pp-plan" data-price-id="${escAttr(price.id)}">`
		+ `<p class="dc-pp-price">${escHtml(plan.prices.length > 1 || list.length > 1 ? plan.name + ' — ' : '')}${escHtml(recurringPlanPriceText(price, locale))}</p>`
		+ `<button type="button" class="dc-pp-add dc-pp-subscribe" data-dc-subscribe${currencyDigits(price.currency) === null ? ' disabled' : ''}>${escHtml(label)}</button>`
		+ `<p class="dc-pp-msg" role="alert" data-dc-msg hidden></p></div>`).join('')).join('') + `</div>`;
	const script = `<script type="module">
const C = ${JSON.stringify(copy)};
const root = document.querySelector('[data-dc-product]');
if (root) {
	const guildId = root.getAttribute('data-guild-id') || '';
	const siteId = root.getAttribute('data-site-id') || '';
	const shopPath = root.getAttribute('data-shop-path') || '/shop';
	const apiBase = root.getAttribute('data-api-base') || '';
	const refs = {};
	function newRef() { if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID(); const b = new Uint8Array(16); crypto.getRandomValues(b); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128; const h = []; for (let i = 0; i < 16; i++) h.push(b[i].toString(16).padStart(2, '0')); return h.slice(0, 4).join('') + '-' + h.slice(4, 6).join('') + '-' + h.slice(6, 8).join('') + '-' + h.slice(8, 10).join('') + '-' + h.slice(10).join(''); }
	// The purchase's ref, shared with the shop page's Subscribe and every other tab of this browser:
	// the same localStorage entry as square-shop.js#subscribeRefFor, copied. Without usable storage
	// the ref lives as long as this page.
	function usableRef(raw) {
		try { const kept = JSON.parse(raw); return typeof kept.ref === 'string' && Math.abs(Date.now() - kept.t) < 23 * 60 * 60 * 1000 ? kept.ref : ''; } catch (e) { return ''; }
	}
	function refFor(key) {
		try {
			let ref = usableRef(localStorage.getItem(key));
			if (!ref) {
				localStorage.setItem(key, JSON.stringify({ ref: newRef(), t: Date.now() }));
				ref = usableRef(localStorage.getItem(key));
			}
			if (ref) return ref;
		} catch (e) {}
		return refs[key] || (refs[key] = newRef());
	}
	function dropRef(key, refused) {
		if (refs[key] === refused) delete refs[key];
		try { if (usableRef(localStorage.getItem(key)) === refused) localStorage.removeItem(key); } catch (e) {}
	}
	function errorText(status, payload) {
		if (status === 409 && payload && payload.code === 'already_completed') return C.bought;
		if (status === 409 && payload && payload.reason === 'unavailable') return C.unavailable;
		if (status === 429) return C.busy;
		if (status === 409) return C.again;
		if (status === 404) return C.closed;
		if (status >= 500) return C.unavailable;
		return C.error;
	}
	root.querySelectorAll('[data-dc-subscribe]').forEach(function (btn) {
		const row = btn.closest('[data-price-id]');
		const msg = row ? row.querySelector('[data-dc-msg]') : null;
		const priceId = row ? row.getAttribute('data-price-id') : '';
		btn.addEventListener('click', async function () {
			if (!priceId || btn.disabled) return;
			if (msg) { msg.textContent = ''; msg.hidden = true; }
			const original = btn.textContent;
			btn.disabled = true; btn.setAttribute('aria-busy', 'true'); btn.textContent = C.pending;
			const key = 'dc-square-shop-subscribe:' + priceId;
			const loc = guildId ? { guild_id: guildId } : { site_id: siteId };
			let status = 0, payload = null;
			for (let attempt = 0; attempt < 2; attempt++) {
				const ref = refFor(key);
				status = 0; payload = null;
				try {
					const res = await fetch(apiBase + '/api/v2/shop/subscribe', {
						method: 'POST',
						headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
						body: JSON.stringify(Object.assign({}, loc, { price_id: priceId, client_request_ref: ref, redirect_url: window.location.origin + shopPath.replace(/\\/$/, '') + '/complete?ref=' + encodeURIComponent(ref) }))
					});
					status = res.status;
					payload = await res.json().catch(function () { return null; });
					if (res.ok && payload && payload.url) {
						try { localStorage.setItem('dc-square-shop-sold:' + ref, JSON.stringify({ t: Date.now(), ids: [], lines: [] })); } catch (e) {}
						window.location.href = payload.url;
						return;
					}
				} catch (e) {}
				if (status === 409) dropRef(key, ref);
				if (!(status === 409 && payload && payload.code === 'checkout_expired')) break;
			}
			btn.disabled = false; btn.removeAttribute('aria-busy'); btn.textContent = original;
			if (msg) { msg.textContent = errorText(status, payload); msg.hidden = false; }
		});
	});
}
</script>`;
	return { html, script };
}

function defaultLabels(l, locale) {
	l = l || {};
	return {
		add: l.add || 'Add to cart',
		added: l.added || 'Added ✓',
		soldOut: l.soldOut || soldOutLabel(locale),
		viewCart: l.viewCart || 'View cart',
		inCart: l.inCart || 'in cart',
		shop: l.shop || 'Shop',
		chooseOption: l.chooseOption || 'Option'
	};
}

// Native detail shares the provider head, but leaves Product JSON-LD for a later contract.
// `p` is already normalized so the provider still normalizes its facts exactly once.
export function renderProductHead(p, config, options) {
	config = config || {};
	const images = p.images;
	const variants = p.variants;
	const heroImg = images[0] || '';
	const desc = (p.description || '').trim();

	// ── head: title + OG/Twitter + canonical + Product JSON-LD ──
	const title = `${p.title || 'Product'}${config.siteName ? ' — ' + config.siteName : ''}`;
	const ogDesc = desc || `${p.title || ''}`.trim();
	const schema = {
		'@context': 'https://schema.org',
		'@type': 'Product',
		name: p.title || '',
		description: ogDesc,
		image: images,
		offers: variants.map((v) => ({
			'@type': 'Offer',
			price: (v.price_minor != null && v.currency) ? centsToDecimalString(v.price_minor, v.currency) : undefined,
			// A code the runtime does not list is no currency schema.org can take either.
			priceCurrency: currencyDigits(v.currency) === null ? undefined : v.currency,
			availability: v.available ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock'
		}))
	};
	const headMeta = [
		`<title>${escHtml(title)}</title>`,
		ogDesc ? `<meta name="description" content="${escAttr(ogDesc)}">` : '',
		`<meta property="og:type" content="product">`,
		`<meta property="og:title" content="${escAttr(p.title || '')}">`,
		ogDesc ? `<meta property="og:description" content="${escAttr(ogDesc)}">` : '',
		heroImg ? `<meta property="og:image" content="${escAttr(heroImg)}">` : '',
		config.canonical ? `<meta property="og:url" content="${escAttr(config.canonical)}">` : '',
		`<meta name="twitter:card" content="${heroImg ? 'summary_large_image' : 'summary'}">`,
		`<meta name="twitter:title" content="${escAttr(p.title || '')}">`,
		ogDesc ? `<meta name="twitter:description" content="${escAttr(ogDesc)}">` : '',
		heroImg ? `<meta name="twitter:image" content="${escAttr(heroImg)}">` : '',
		config.canonical ? `<link rel="canonical" href="${escAttr(config.canonical)}">` : '',
		options && options.omitProductJsonLd ? '' : `<script type="application/ld+json">${jsonLd(schema)}</script>`
	].filter(Boolean).join('\n');
	return { title, headMeta };
}

/**
 * @param product normalized Product { processor, id, slug, title, description, images[], variants[] }
 * @param config  { guildId, siteId, apiBase, shopPath='/shop', canonical, siteName, labels,
 *                  dynamicCoralCss } — dynamicCoralCss is the baked per-site mode (see
 *                  layerDynamicCoralCss above); absent means the legacy unlayered default
 * @returns { title, headMeta, bodyHtml }
 */
export function renderProductPage(product, config) {
	config = config || {};
	const labels = defaultLabels(config.labels, config.locale);
	const shopPath = config.shopPath || '/shop';
	// Both item-detail shapes enter here as one — see normalizeProduct above.
	const p = normalizeProduct(product);
	const images = p.images;
	const variants = p.variants;
	// What the page opens on: the first variation that can be bought, else simply the first.
	const first = variants.find((v) => v.available) || variants[0] || {};
	// A variant with no currency of its own takes the product's, as variantDisplayPrice does (tile#444).
	const currency = first.currency || p.currency || 'USD';
	const locale = config.locale || 'en-US';
	const desc = (p.description || '').trim();
	const { title, headMeta } = renderProductHead(p, config);

	// ── body ──
	// The picture follows the option the page opens on. When that is not the first one (the first is
	// sold out), the gallery opens on that variation's own image if it has one: the rule the page's
	// script applies when a shopper picks an option. A page that opens on its first option is drawn
	// as it always was.
	const openImage = first !== variants[0] && first.image_url ? first.image_url : '';
	const gallery = renderGallery(images, p.title || '', openImage);
	const variantControl = variants.length > 1 ? renderVariantSelector(variants, labels, first.id) : '';
	const buyDisabled = !first.available; // no variations, or every one sold out
	// tile#444: the option the page opens on, in a code the runtime does not list, is not sold here:
	// Add to cart is drawn disabled, under its own label. The page's script decides again for every
	// option picked (syncAdd). A listed code keeps every byte.
	const unsold = !buyDisabled && currencyDigits(currency) === null;
	// The storefront's second locator, as a SIBLING of data-guild-id and never a replacement:
	// data-guild-id keeps exactly the characters it had, and this attribute is omitted ENTIRELY
	// when there is no site id — so a page built before site identity reached this file emits the
	// same bytes it always did. Which one the client USES is the guild-preferred rule in
	// shop-function-template.js#shopLocatorParam, applied below and in square-shop.js.
	const siteIdAttr = config.siteId ? `\n\tdata-site-id="${escAttr(config.siteId)}"` : '';
	// Recurring plans of THIS product (the caller passes only this product's plans, when it has any).
	// With none, every byte below is what it always was.
	const plansBlock = renderPlansBlock(config.recurringPlans, config, locale);
	const apiBaseAttr = plansBlock.html ? `\n\tdata-api-base="${escAttr(config.apiBase || '')}"` : '';
	const bodyHtml = `
<div class="dc-pp-wrap">
<nav class="dc-pp-crumb" aria-label="Breadcrumb"><a href="${escAttr(shopPath)}">${escHtml(labels.shop)}</a> <span>/</span> <span>${escHtml(p.title || '')}</span></nav>
<div class="dc-pp" data-dc-product
	data-guild-id="${escAttr(config.guildId || '')}"${siteIdAttr}
	data-shop-path="${escAttr(shopPath)}"${apiBaseAttr}
	data-variants="${escAttr(JSON.stringify(variants.map((v) => ({ id: v.id, price_minor: v.price_minor, currency: v.currency || p.currency, available: !!v.available, image: v.image_url || '', ...(currencyDigits(v.currency || p.currency) === null ? { display_price: v.display_price, no_sale: true } : {}) }))))}">
	<div class="dc-pp-media">${gallery}</div>
	<div class="dc-pp-info">
		<h1 class="dc-pp-title">${escHtml(p.title || '')}</h1>
		<p class="dc-pp-price" data-dc-price>${priceHtml(first.display_price, null, currency, locale)}</p>
		${variantControl}
		<button type="button" class="dc-pp-add" data-dc-add ${buyDisabled || unsold ? 'disabled' : ''}>${escHtml(buyDisabled ? labels.soldOut : labels.add)}</button>
		<a class="dc-pp-cart" href="${escAttr(shopPath)}" data-dc-cartlink hidden></a>${plansBlock.html ? '\n\t\t' + plansBlock.html : ''}
		${desc ? `<div class="dc-pp-desc">${paragraphs(desc)}</div>` : ''}
	</div>
</div>
</div>
${renderStyles(config.dynamicCoralCss)}
${renderClientScript(labels, locale)}${plansBlock.script}`.trim();

	return { title, headMeta, bodyHtml };
}

// Whether this site's dynamic-coral package CSS moves into the renderer's base layer. This file
// only CONSUMES the baked mode passed in through `config.dynamicCoralCss` (the caller reads it off
// the Worker's baked `__SHOP_CONFIG__.dynamicCoralCss` — see shop-function-template.js's two call
// sites below) — it does not read `_site.md`, validate a value or derive the mode itself; that is
// `emit-shop-function.mjs` and packages/sitetile/astro/src/lib/dynamic-coral-css.mjs's job.
//
// The accepted token is duplicated here rather than imported: this file is concatenated into the
// generated `_worker.js` (see SHOP_GRID_CSS's own NOT-exported note just below), so it cannot
// import across packages, and a module worker rejects a non-function named export — the same
// reason emit-shop-function.mjs keeps its own copy of this constant instead of importing it.
const DYNAMIC_CORAL_CSS_LAYERED = 'layered';

// Wrap plain CSS text in `@layer reef.corals { … }` when the baked mode says so; return it UNCHANGED
// otherwise (absent/legacy, or any value other than the one accepted token) — so an undeclared
// site's emitted `<style>` bytes stay exactly what they were before this helper existed. Takes CSS
// text, not a `<style>` block, so each caller still controls its own surrounding tags.
function layerDynamicCoralCss(css, mode) {
	return mode === DYNAMIC_CORAL_CSS_LAYERED ? `@layer reef.corals {\n${css}\n}` : css;
}

// The square-shop grid/card/cart CSS — so a server-rendered grid is styled on first paint (no FOUC);
// renderShopGrid returns it as `gridCss` for the worker to inject into the shell. Every value falls
// back so it looks right on a host that defines no --gd-* tokens. NOT exported: this file is
// concatenated into the CF Pages _worker.js, and a module worker rejects a non-function named export
// (the client widget square-shop.js keeps its own identical copy).
// Where this text lands in the cascade is the SITE's answer, not this file's — the same rule as
// every dynamic coral's own package CSS (see site.css's header comment). Unlayered by default, so
// a site themed before the declaration existed still reaches it only through the --gd-* tokens
// above and never through a selector override; inside `@layer reef.corals` when the baked mode says
// layered, where the site's own selectors do reach it. renderShopGrid puts it through
// layerDynamicCoralCss on the way out; this constant is the unwrapped text in both modes.
const SHOP_GRID_CSS = `
.dc-square-shop { font-family: inherit; }
/* CSS Grid, not flex-wrap: auto-fill + minmax(_,1fr) ALWAYS fills the row edge-to-edge (the column
   count it lands on gets stretched to consume 100% of the width) — no dead trailing gap, at ANY
   container width. flex-wrap + a fixed card width only looked even by coincidence: whichever width
   the host page happens to cap the grid at, the moment N cards' fixed width doesn't divide it
   exactly, the (N+1)th wraps and the row is left with unclaimed space (measured live: a 964px
   column fits 3 cards at a fixed 240px + gaps with 204px left over, empty, on the right). */
.dc-square-shop-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 20px; }
.dc-square-shop-card { border-radius: var(--gd-radius, 16px); overflow: hidden; background: var(--gd-card-bg, #fff); border: 1px solid var(--gd-border, rgba(0,0,0,0.1)); box-shadow: 0 6px 18px var(--gd-card-shadow, rgba(0,0,0,0.08)); display: flex; flex-direction: column; transition: transform .15s, box-shadow .15s, border-color .15s; }
.dc-square-shop-card:hover { transform: translateY(-3px); box-shadow: 0 12px 28px var(--gd-card-shadow, rgba(0,0,0,0.14)); border-color: var(--gd-accent, currentColor); }
.dc-square-shop-img { display: block; width: 100%; aspect-ratio: 1 / 1; object-fit: cover; background: var(--gd-border, rgba(0,0,0,0.06)); }
.dc-square-shop-body { padding: 14px 16px 16px; display: flex; flex-direction: column; gap: 6px; flex: 1; }
.dc-square-shop-link { text-decoration: none; color: inherit; display: block; }
.dc-square-shop-link:hover .dc-square-shop-name { color: var(--gd-accent-text, var(--gd-accent-deep, var(--gd-accent, currentColor))); }
.dc-square-shop-card--link { text-decoration: none; color: inherit; }
.dc-square-shop-card--link:hover .dc-square-shop-name { color: var(--gd-accent-text, var(--gd-accent-deep, var(--gd-accent, currentColor))); }
.dc-square-shop-name { font-size: 14.5px; font-weight: 700; line-height: 1.3; margin: 0; color: var(--gd-text, inherit); }
/* margin-top:auto lives HERE (not on buy/stepper) so price + whatever follows it (the buy button, a
   stepper, or the "Choose options" chip) sit as ONE group pinned to the card's bottom edge — stable
   across cards whose name wraps to a different number of lines. */
.dc-square-shop-price { margin: 0; margin-top: auto; font-size: 13px; color: var(--gd-muted, rgba(0,0,0,0.6)); }
/* JPY tax-inclusive label (税込): smaller/muted vs the price it follows, regardless of what color
   the surrounding price text is already using (relative em size + its own muted token). */
.dc-tax-inclusive { color: var(--gd-muted, rgba(0,0,0,0.6)); font-size: 0.75em; font-weight: normal; margin-left: 0.35em; }
/* font: inherit (not just font-family) on every control below — form elements don't inherit ANY
   font property by default, including line-height (UA stylesheets set button/select to their own
   font AND "line-height: normal"), so without this every one of these silently rendered off-theme
   AND a few px shorter than a themed element of the same padding. Caught by comparing a real
   <button> against a plain <span> made to look like one (the multi-variant "Choose options" chip)
   — same class, visibly different height. font-size/font-weight below still win (later in the
   same rule), so this only backfills family + line-height. */
.dc-square-shop-buy { font: inherit; text-align: center; border: none; border-radius: var(--gd-pill, 999px); padding: 10px 16px; font-size: 13.5px; font-weight: 700; cursor: pointer; background: var(--gd-accent-deep, var(--gd-accent, #0b5f6b)); color: var(--gd-accent-ink, #fff); transition: background .15s, transform .15s; }
.dc-square-shop-buy:hover:not(:disabled) { background: var(--gd-accent, #0d7280); transform: translateY(-1px); }
.dc-square-shop-buy:disabled { opacity: 0.55; cursor: not-allowed; }
.dc-square-shop-empty, .dc-square-shop-error { font-size: 13.5px; color: var(--gd-muted, rgba(0,0,0,0.6)); padding: 8px 0; }
.dc-square-shop-layout { display: flex; flex-wrap: wrap; gap: 24px; align-items: flex-start; }
.dc-square-shop-layout > .dc-square-shop-grid { flex: 1 1 360px; justify-content: flex-start; }
.dc-square-shop-layout--hosted-cart > .dc-square-shop-grid { flex-basis: 100%; }
.dc-square-shop-layout--hosted-cart > .dc-square-shop-cart { display: none; }
.dc-square-shop-stepper { display: flex; align-items: center; gap: 8px; }
.dc-square-shop-card .dc-square-shop-stepper { padding-top: 10px; justify-content: center; }
.dc-square-shop-step { font: inherit; width: 28px; height: 28px; flex: 0 0 auto; border-radius: var(--gd-pill, 999px); border: 1px solid var(--gd-border, rgba(0,0,0,0.14)); background: var(--gd-soft, rgba(0,0,0,0.03)); color: var(--gd-text, inherit); font-size: 15px; line-height: 1; font-weight: 700; cursor: pointer; transition: border-color .15s, background .15s; }
.dc-square-shop-step:hover { border-color: var(--gd-accent, currentColor); }
.dc-square-shop-qty { min-width: 1.5em; text-align: center; font-size: 14px; font-weight: 700; font-variant-numeric: tabular-nums; color: var(--gd-text, inherit); }
.dc-square-shop-cart { flex: 1 1 260px; max-width: 340px; align-self: flex-start; position: sticky; top: 16px; border-radius: var(--gd-radius, 16px); background: var(--gd-card-bg, #fff); border: 1px solid var(--gd-border, rgba(0,0,0,0.1)); box-shadow: 0 6px 18px var(--gd-card-shadow, rgba(0,0,0,0.08)); padding: 20px 20px 22px; }`;

// data-cart="bottom": the panel is a full-width block under the grid. The same two rules the
// coral's own stylesheet has (square-shop.js#injectStyles), so the edge render and the hydrated
// page are the same shape.
const SHOP_GRID_BOTTOM_CART_CSS = `.dc-square-shop-layout--bottom-cart > .dc-square-shop-grid { flex-basis: 100%; }
.dc-square-shop-layout--bottom-cart > .dc-square-shop-cart { flex-basis: 100%; max-width: none; position: static; scroll-margin-top: 5rem; }
`;

// Kept in step with the functions of the same names in square-shop.js.
// The currencies these items and their options name, each once.
function namedCurrencies(items) {
	const codes = new Set();
	for (const it of items || []) {
		if (!it) continue;
		for (const e of [it, ...(Array.isArray(it.variants) ? it.variants : [])]) if (e && e.currency) codes.add(String(e.currency).toUpperCase());
	}
	return [...codes];
}

// What an item that names no currency is priced in: the shop's, when the shop names exactly one ('USD'
// when it names none, as everywhere here). In a shop that sells in several it is unknown, '', and
// nothing is guessed.
function shopCurrency(items) {
	const named = namedCurrencies(items);
	return named.length > 1 ? '' : (named[0] || 'USD');
}

// The catalog with that currency written on the items that name none. An item whose own options name
// one takes that. A shop that names none is left as it came.
function withShopCurrency(items) {
	if (!namedCurrencies(items).length) return items;
	const shop = shopCurrency(items);
	return items.map((it) => (it.currency ? it : { ...it, currency: namedCurrencies([it]).length ? shopCurrency([it]) : shop }));
}

/**
 * Server-render the /shop product GRID — the SAME structure square-shop.js builds on the client, so
 * the widget can HYDRATE it (wire buttons + apply the localStorage cart) instead of rebuilding from
 * scratch. Pure: runs in the CF Pages Function (edge, per request → instant first paint + SEO) and in
 * Node tests. Renders the empty-cart state (every card shows Add/Buy); on hydration the client swaps
 * Add→stepper for items already in the shopper's localStorage cart. `data-ssr="1"` on the grid is the
 * hydration marker; `data-variation-id` on each card lets the client wire without a re-fetch.
 * A sold-out item (see itemSoldOut) keeps its card, price, picture and links and has a disabled
 * sold-out button in place of the live one; `available:false` in `data-variants` tells the client.
 * @param items  catalog list items { variation_id, name, slug, image_url, display_price, currency, buy_label, add_label, variants }
 * @param config { detailBase='', cart=false, labels:{ add, buy, soldOut }, dynamicCoralCss } — dynamicCoralCss
 *                is the baked per-site mode (see layerDynamicCoralCss above); absent means the
 *                legacy unlayered default
 * @returns { gridHtml, gridCss }  — inject into the coral root; gridCss into the shell so first paint is styled
 */
export function renderShopGrid(items, config) {
	config = config || {};
	const detailBase = config.detailBase || '';
	const L = config.labels || {};
	const locale = config.locale || 'en-US';
	const cartMode = !!config.cart;
	const noSidebar = !!config.noSidebar;   // data-cart="header": full-width grid, panel hosted in header drawer
	const bottomCart = !!config.bottomCart; // data-cart="bottom": full-width grid, panel full width under it
	const list = withShopCurrency((Array.isArray(items) ? items : []).filter((it) => it && it.variation_id));
	const shop = shopCurrency(list);

	const card = (it) => {
		const currency = it.currency || shop;
		const href = detailBase && it.slug ? `${detailBase}/${encodeURIComponent(it.slug)}` : '';
		// `name` is the flat field every backend has always sent; `title` is the richer one RSP
		// added beside it. Reading both is what keeps a card from rendering blank against either.
		const label = it.name || it.title || '';
		const img = it.image_url
			? `<img class="dc-square-shop-img" src="${escHtml(it.image_url)}" alt="${escHtml(label)}" loading="lazy">`
			: '';
		const nameInner = `<p class="dc-square-shop-name">${escHtml(label)}</p>`;
		const variants = Array.isArray(it.variants) ? it.variants : [];
		const variantCount = variants.length || 1;
		const vid = it.variation_id || (variants[0] && variants[0].id) || '';
		// tile#444: what this card's button would sell is judged by that variation's own currency, and
		// a code the runtime does not list is not sold here. The card then says so (data-no-sale), so a
		// browser that cannot tell keeps this refusal when it redraws the card.
		const sold = variants.find((v) => v && v.id === vid) || (variants.length === 1 ? variants[0] : null);
		const noSale = currencyDigits((sold && sold.currency) || it.currency) === null;
		const noSaleAttr = noSale ? ' data-no-sale' : '';
		const curAttr = it.currency ? ` data-currency="${escAttr(it.currency)}"` : '';
		const slugAttr = it.slug ? ` data-slug="${escAttr(it.slug)}"` : '';
		const soldOut = itemSoldOut(it);
		const soldOutButton = `<button type="button" class="dc-square-shop-buy" disabled>${escHtml(L.soldOut || soldOutLabel(locale))}</button>`;

		// Multiple variants (e.g. postcard sets with a per-design pick): adding the DEFAULT variant
		// straight from the grid would silently cart something the shopper never chose. Route to the
		// product page instead — whole card is one link (real, keyboard-reachable, no nested buttons),
		// price shows the variant range so "$5~$12" isn't mistaken for one fixed price.
		if (variantCount > 1 && href) {
			const prices = variants.map((v) => variantDisplayPrice(v, it.currency)).filter((n) => n != null && !isNaN(n));
			const min = prices.length ? Math.min(...prices) : it.display_price;
			const max = prices.length ? Math.max(...prices) : it.display_price;
			const priceAttr = min == null ? '' : ` data-price="${escAttr(String(min))}" data-price-min="${escAttr(String(min))}"` + (max != null ? ` data-price-max="${escAttr(String(max))}"` : '');
			// Every SIBLING variation this card stands for. The basket is keyed by the variation the
			// shopper PICKED on the detail page, and the client rebuilds this grid's catalog from
			// these attributes alone (square-shop.js#itemsFromSsr) — so a card that named only its
			// default variation left the hydrated catalog unable to recognise the shopper's own
			// lines, and the cart's ghost-reconcile deleted them on sight.
			//
			// 🔴 NOT the same shape as the DETAIL page's `data-variants` above (renderProductPage),
			// and the two are not each other's subset: that one carries `image` and no titles, and
			// always an `available` boolean; this one carries `title` and `display_price`, no image,
			// and `available` ONLY as an explicit `false` on a sold-out entry (absent means
			// available). They are read by two different parsers for two different jobs — one
			// drives a <select> on one product, this one rebuilds a catalog of many — so nothing
			// here should be written on the assumption that one reader can take both.
			//
			// 🔴 `display_price` is carried, not left to be re-derived. It is the FIRST field
			// square-shop.js#variantDisplayPrice reads and `price_minor` is only its fallback, so a
			// card that sent the fallback alone could quote a different price on this page than the
			// fetch path quotes for the same variation — and what the shopper reads here is the
			// basket line and the total they check out against.
			const variantsAttr = ` data-variants="${escAttr(JSON.stringify(variants.map((v) => ({
				id: v.id,
				title: v.title || '',
				display_price: variantDisplayPrice(v, it.currency),
				price_minor: v.price_minor,
				currency: v.currency || it.currency || '',
				// Only when it is sold out: an available variation's entry keeps the bytes it had.
				...(v.available === false ? { available: false } : {})
			}))))}"`;
			// Every variation sold out: there is nothing to choose, so this is the single-variation
			// sold-out card, still carrying what the client needs to know the basket's lines.
			if (soldOut) {
				return `<div class="dc-square-shop-card" data-variation-id="${escAttr(vid)}" data-variant-count="${variantCount}"${variantsAttr}${priceAttr}${curAttr}${slugAttr}>`
					+ `<a class="dc-square-shop-link" href="${escHtml(href)}">${img}</a>`
					+ `<div class="dc-square-shop-body">`
					+ `<a class="dc-square-shop-link" href="${escHtml(href)}">${nameInner}</a>`
					+ `<p class="dc-square-shop-price">${priceHtml(min, max, currency, locale)}</p>`
					+ soldOutButton
					+ `</div></div>`;
			}
			return `<a class="dc-square-shop-card dc-square-shop-card--link" data-variation-id="${escAttr(vid)}" data-variant-count="${variantCount}"${variantsAttr}${priceAttr}${curAttr}${slugAttr} href="${escHtml(href)}">`
				+ img
				+ `<div class="dc-square-shop-body">`
				+ nameInner
				+ `<p class="dc-square-shop-price">${priceHtml(min, max, currency, locale)}</p>`
				+ `<span class="dc-square-shop-buy">${escHtml(L.chooseOptions || 'Choose options')}</span>`
				+ `</div></a>`;
		}

		const btn = escHtml((cartMode ? (it.add_label || L.add || 'Add to cart') : (it.buy_label || L.buy || 'Buy')));
		// Embed the data the client needs to hydrate WITHOUT a re-fetch: price/currency for the cart
		// panel + checkout, slug for detail links. Name comes from the card's own text.
		const priceAttr = it.display_price == null ? '' : ` data-price="${escAttr(String(it.display_price))}"`;
		// 🔴 A multi-variation item with NO product link is drawn here too, as it always was: this
		// button sells the item's DEFAULT variation, and the card carries no `data-variant-count`
		// and no sibling list, so hydration redraws the same live button. The browser's own fetched
		// grid (square-shop.js#itemCard) draws NO button for that same item. The two disagreed
		// before sold-out display existed; which of them is right is a product question that is NOT
		// decided here, and this code moves neither side. All it adds for that item: a default that
		// is explicitly sold out gets the disabled button in place of the live one — never another
		// variation's button, because a button must not buy a variation the shopper did not see
		// chosen.
		//
		// `out` therefore asks about the variation this button would sell. When it is sold out,
		// `data-variants` names that ONE id with `available:false` (a third, smaller shape than the
		// two described above), which is how hydration knows to draw the same disabled button. A
		// card whose button is live carries no `data-variants` at all, as before.
		const out = soldOut || variants.some((v) => v && v.id === vid && v.available === false);
		const outAttr = out ? ` data-variants="${escAttr(JSON.stringify([{ id: vid, available: false }]))}"` : '';
		return `<div class="dc-square-shop-card" data-variation-id="${escAttr(vid)}"${outAttr}${priceAttr}${curAttr}${slugAttr}${noSaleAttr}>`
			+ (href ? `<a class="dc-square-shop-link" href="${escHtml(href)}">${img}</a>` : img)
			+ `<div class="dc-square-shop-body">`
			+ (href ? `<a class="dc-square-shop-link" href="${escHtml(href)}">${nameInner}</a>` : nameInner)
			+ `<p class="dc-square-shop-price">${priceHtml(it.display_price, null, currency, locale)}</p>`
			// tile#444: an item in a code the runtime does not list is not sold here: its button is drawn
			// disabled, under its own label, before any script runs. A listed code keeps every byte.
			+ (out ? soldOutButton : `<button type="button" class="dc-square-shop-buy"${noSale ? ' disabled' : ''}>${btn}</button>`)
			+ `</div></div>`;
	};

	const grid = `<div class="dc-square-shop-grid" data-ssr="1">${list.map(card).join('')}</div>`;
	// cart mode = grid + an empty cart panel inside the layout (the client fills the panel from
	// localStorage; the header-actions-cart island relocates .dc-square-shop-cart into the header
	// drawer). instant mode = grid alone.
	const gridHtml = cartMode
		? `<div class="dc-square-shop-layout${noSidebar ? ' dc-square-shop-layout--hosted-cart' : ''}${bottomCart ? ' dc-square-shop-layout--bottom-cart' : ''}">${grid}<div class="dc-square-shop-cart"></div></div>`
		: grid;
	// Plans (the caller passes `recurringPlans` only when the catalogue listed some)
	// sit AFTER the grid and the cart panel as their own block, so nothing the cart reads sees them.
	const plansHtml = renderPlansHtml(config.recurringPlans, { locale, labels: L });
	// The bottom-cart rules ride along ONLY on a page that asked for that mode: the stylesheet every
	// other shop page is served stays byte for byte what it was (pages-behaviour-identity.test.mjs).
	const css = bottomCart ? SHOP_GRID_CSS + SHOP_GRID_BOTTOM_CART_CSS : SHOP_GRID_CSS;
	return { gridHtml: gridHtml + plansHtml, gridCss: layerDynamicCoralCss(css, config.dynamicCoralCss) };
}

function centsToDecimalString(minor, currency) {
	// The currency's charge decimals (display only — schema). None for a code the runtime does not list.
	const digits = currencyDigits(currency);
	if (digits === null) return undefined;
	if (digits === 0) return String(minor);
	return (minor / (10 ** digits)).toFixed(digits);
}

// `openImage` is the picture the gallery opens on when that is not its first one: the main image
// shows it, and the thumbnail that holds the same picture (if any) is the active one — what the
// script's commitImage leaves behind after a pick. With no images there is no main image to set.
function renderGallery(images, alt, openImage) {
	if (images.length === 0) return `<div class="dc-pp-img dc-pp-img--empty"></div>`;
	const shown = openImage || images[0];
	const main = `<img class="dc-pp-img" data-dc-main src="${escAttr(shown)}" alt="${escAttr(alt)}">`;
	if (images.length === 1) return main;
	const thumbs = images
		.map((u, i) => `<button type="button" class="dc-pp-thumb${(openImage ? u === openImage : i === 0) ? ' is-active' : ''}" data-dc-thumb data-src="${escAttr(u)}"><img src="${escAttr(u)}" alt="" loading="lazy"></button>`)
		.join('');
	return `${main}<div class="dc-pp-thumbs">${thumbs}</div>`;
}

function renderVariantSelector(variants, labels, selectedId) {
	const opts = variants
		.map((v) => `<option value="${escAttr(v.id)}"${v.id === selectedId ? ' selected' : ''}${v.available ? '' : ' disabled'}>${escHtml(v.title || labels.chooseOption)}</option>`)
		.join('');
	return `<label class="dc-pp-variant"><span>${escHtml(labels.chooseOption)}</span><span class="dc-pp-variant-field"><select data-dc-variant>${opts}</select></span></label>`;
}

function paragraphs(text) {
	return String(text)
		.split(/\n{2,}/)
		.map((para) => `<p>${escHtml(para).replace(/\n/g, '<br>')}</p>`)
		.join('');
}

// The product-detail page's own CSS — SAME shape as SHOP_GRID_CSS above: plain text, wrapped only
// at emission (renderStyles, below) by layerDynamicCoralCss, so an undeclared site's `<style>`
// bytes are unchanged and a declared site's are the same text inside `@layer reef.corals { … }`.
const PRODUCT_PAGE_CSS = `
/* contain the product page to the site's content rhythm — the Function injects this into the
   shell's full-bleed <main>, so without a wrapper the content glues to the viewport edges while
   the site header/footer stay padded. max-width + auto margins + matching side padding = a proper
   page of the seller's site (mirrors sitetile's .st-embed gutters). */
.dc-pp-wrap { max-width: 60rem; margin-inline: auto; padding: 2rem clamp(1rem, 4vw, 3rem); box-sizing: border-box; }
.dc-pp-crumb { font-size: 13px; color: var(--gd-muted, rgba(0,0,0,.55)); margin: 0 0 18px; }
.dc-pp-crumb a { color: inherit; }
.dc-pp { display: flex; flex-wrap: wrap; gap: 32px; align-items: flex-start; }
.dc-pp-media { flex: 1 1 320px; max-width: 480px; }
.dc-pp-img { width: 100%; aspect-ratio: 1/1; object-fit: contain; border-radius: var(--gd-radius, 16px); background: var(--gd-soft, rgba(0,0,0,.05)); }
/* loading skeleton: shimmer over the placeholder until the photo paints (.is-loaded set by the
   client script on load). The opaque photo covers it once ready. */
.dc-pp-img:not(.is-loaded) { background-image: linear-gradient(100deg, transparent 20%, rgba(128,128,128,.22) 50%, transparent 80%); background-size: 220% 100%; animation: dc-pp-shimmer 1.15s linear infinite; }
@keyframes dc-pp-shimmer { from { background-position: 220% 0; } to { background-position: -220% 0; } }
@media (prefers-reduced-motion: reduce) { .dc-pp-img:not(.is-loaded) { animation: none; } }
.dc-pp-img--empty { display: block; }
.dc-pp-thumbs { display: flex; gap: 10px; margin-top: 12px; flex-wrap: wrap; }
.dc-pp-thumb { width: 64px; height: 64px; padding: 0; border: 2px solid transparent; border-radius: var(--gd-radius, 10px); cursor: pointer; background: none; }
.dc-pp-thumb.is-active { border-color: var(--gd-accent, currentColor); }
.dc-pp-thumb img { width: 100%; height: 100%; object-fit: contain; background: var(--gd-soft, rgba(0,0,0,.05)); }
.dc-pp-info { flex: 1 1 280px; }
.dc-pp-title { font-size: 26px; font-weight: 800; line-height: 1.2; margin: 0 0 8px; color: var(--gd-text, inherit); }
.dc-pp-price { font-size: 20px; font-weight: 700; font-variant-numeric: tabular-nums; margin: 0 0 18px; color: var(--gd-text, inherit); }
/* JPY tax-inclusive label (税込): smaller/muted vs the price it follows, regardless of what color
   the surrounding price text is already using (relative em size + its own muted token). */
.dc-tax-inclusive { color: var(--gd-muted, rgba(0,0,0,.6)); font-size: 0.75em; font-weight: normal; margin-left: 0.35em; }
.dc-pp-variant { position: relative; display: flex; flex-direction: column; gap: 6px; margin: 0 0 18px; font-size: 13px; font-weight: 600; color: var(--gd-muted, rgba(0,0,0,.6)); }
/* styled native select: strip the OS chrome (appearance:none) and draw our own chevron so it matches
   the site instead of the grey system dropdown. The chevron is a currentColor border-triangle on the
   wrapper, so it follows --gd-muted (theme + dark mode) with no per-scheme icon. */
.dc-pp-variant select { font: inherit; appearance: none; -webkit-appearance: none; width: 100%; padding: 11px 38px 11px 13px; border-radius: var(--gd-radius, 10px); border: 1px solid var(--gd-border, rgba(0,0,0,.15)); background: var(--gd-card-bg, #fff); color: var(--gd-text, inherit); cursor: pointer; transition: border-color .15s; }
.dc-pp-variant select:hover { border-color: var(--gd-accent, currentColor); }
.dc-pp-variant select:focus-visible { outline: 2px solid var(--gd-accent, currentColor); outline-offset: 1px; }
/* chevron: a lucide chevron-down as a MASK (not a border-triangle) so it's a real, correctly-
   proportioned glyph that centres on the select by geometry — no magic offset that drifts with
   control size. Colour still rides var(--gd-muted) via background-color + mask, so it follows theme
   + dark mode exactly like the old border did. On a wrapper around ONLY the select, so top:50% is
   the select's middle (not the label+select stack's). */
.dc-pp-variant-field { position: relative; display: block; }
.dc-pp-variant-field::after {
	content: ''; position: absolute; right: 13px; top: 50%; transform: translateY(-50%);
	width: 16px; height: 16px; pointer-events: none; background-color: var(--gd-muted, currentColor);
	-webkit-mask: url("data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20viewBox='0%200%2024%2024'%20fill='none'%20stroke='%23000'%20stroke-width='2'%20stroke-linecap='round'%20stroke-linejoin='round'%3E%3Cpath%20d='m6%209%206%206%206-6'/%3E%3C/svg%3E") center / contain no-repeat;
	mask: url("data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20viewBox='0%200%2024%2024'%20fill='none'%20stroke='%23000'%20stroke-width='2'%20stroke-linecap='round'%20stroke-linejoin='round'%3E%3Cpath%20d='m6%209%206%206%206-6'/%3E%3C/svg%3E") center / contain no-repeat;
}
.dc-pp-add { font: inherit; border: none; border-radius: var(--gd-pill, 999px); padding: 13px 22px; font-size: 14px; font-weight: 800; cursor: pointer; background: var(--gd-accent-deep, var(--gd-accent, #0b5f6b)); color: var(--gd-accent-ink, #fff); transition: background .15s, transform .15s; }
.dc-pp-add:hover:not(:disabled) { transform: translateY(-1px); }
.dc-pp-add:disabled { opacity: .5; cursor: not-allowed; }
.dc-pp-cart { display: inline-block; margin-left: 14px; font-size: 13.5px; font-weight: 700; color: var(--gd-accent-deep, var(--gd-accent, currentColor)); }
.dc-pp-desc { margin-top: 22px; font-size: 14.5px; line-height: 1.6; color: var(--gd-text, inherit); }
.dc-pp-desc p { margin: 0 0 12px; }
@media (max-width: 640px) {
  .dc-pp-add, .dc-pp-variant select { min-height: 44px; }
}
`;

function renderStyles(mode) {
	return `<style>${layerDynamicCoralCss(PRODUCT_PAGE_CSS, mode)}</style>`;
}

function renderClientScript(labels, locale) {
	// Self-contained; shares the grid widget's localStorage cart key so a product
	// page and /shop are ONE cart. Checkout stays on /shop.
	return `<script type="module">
const PREFIX = ${JSON.stringify(CART_STORE_PREFIX)};
const L = ${JSON.stringify({ inCart: labels.inCart, viewCart: labels.viewCart, added: labels.added, add: labels.add, soldOut: labels.soldOut })};
const LOCALE = ${JSON.stringify(locale)};
const root = document.querySelector('[data-dc-product]');
if (root) {
	const guildId = root.getAttribute('data-guild-id') || '';
	const siteId = root.getAttribute('data-site-id') || '';
	const shopPath = root.getAttribute('data-shop-path') || '/shop';
	let variants = [];
	try { variants = JSON.parse(root.getAttribute('data-variants') || '[]'); } catch {}
	const byId = new Map(variants.map((v) => [v.id, v]));
	const sel = root.querySelector('[data-dc-variant]');
	const priceEl = root.querySelector('[data-dc-price]');
	const addBtn = root.querySelector('[data-dc-add]');
	const cartLink = root.querySelector('[data-dc-cartlink]');
	// The cart key. WITH a guild it is byte-for-byte the key it has always been — moving it would
	// empty every existing shopper's basket the next time they opened the shop. The site id is the
	// key only for a site that has no guild, which had no basket to lose.
	const key = PREFIX + (guildId || siteId);
	function fmt(minor, cur) { const code=String(cur||'USD').toUpperCase(); const d=digits(code); if (d===null) return ''; try { const p=new Intl.NumberFormat(LOCALE,{style:'currency',currency:code,currencyDisplay:'narrowSymbol'}); const s=(p.formatToParts(0).find(x=>x.type==='currency')||{}).value; const lang=String(LOCALE).toLowerCase().split('-')[0]; const own=(lang==='ja'&&code==='JPY')||(lang==='zh'&&code==='CNY'); return new Intl.NumberFormat(LOCALE,{style:'currency',currency:code,currencyDisplay:s==='$'||((s==='¥'||s==='￥')&&!own)?'code':'symbol',minimumFractionDigits:d,maximumFractionDigits:d}).format(minor/Math.pow(10,d)).replace(/￥/g,'¥'); } catch { return ''; } }
	function digits(c) { const code=String(c).toUpperCase(); if (code && typeof Intl.supportedValuesOf === 'function' && Intl.supportedValuesOf('currency').indexOf(code) < 0) return null; return ['BIF','CLP','DJF','GNF','JPY','KMF','KRW','MGA','PYG','RWF','VND','VUV','XAF','XOF','XPF'].indexOf(code) >= 0 ? 0 : ['BHD','JOD','KWD','LYD','OMR','TND'].indexOf(code) >= 0 ? 3 : 2; }
	// JP sellers show ONE tax-inclusive price. The price is always set as text (updatePrice below),
	// and the label is a node appended after it. The WORD
	// itself (0.11.10, finding #15) follows LOCALE — the same bucketing taxWord() in this file's
	// own module scope uses for the SSR half, kept in sync by hand since this copy has to be a
	// self-contained string of JS (it ships AS TEXT inside the page, not as a function call).
	function taxWord(loc) { const l=String(loc||'').toLowerCase(); if (l.indexOf('ja')===0) return '税込'; if (l.indexOf('ko')===0) return '세금 포함'; if (l.indexOf('zh')===0) return (l.indexOf('hans')>=0||/-(cn|sg)(-|$)/.test(l))?'含税':'含稅'; return 'incl. tax'; }
	function appendTaxLabel(el, cur) { if (String(cur).toUpperCase() !== 'JPY') return; const s = document.createElement('small'); s.className = 'dc-tax-inclusive'; s.textContent = taxWord(LOCALE); el.appendChild(s); }
	function current() { return sel ? byId.get(sel.value) : variants[0]; }
	function loadCart() { try { const r = localStorage.getItem(key); const a = r ? JSON.parse(r) : []; return Array.isArray(a) ? a : []; } catch { return []; } }
	// The quantity a stored row means, MIRRORED BYTE FOR BYTE from ../shared/cart-badge-count.mjs.
	// This script ships AS TEXT inside the built page (and this file is CONCATENATED into every
	// site's _worker.js by emit-shop-function.mjs, which is why it may never grow an import), so a
	// mirror pinned by ../shared/cart-badge-count.test.mjs is what keeps it one implementation.
	// A basket that met 0.11.15 can still hold a three-element row; reading slot 1 alone is how a
	// shopper's 3 became a 1 at the till (review round 3, P2-1).
	function cartRowQty(e) { if (!Array.isArray(e)) return 0; const a = parseInt(e[1], 10) || 0, b = e.length > 2 ? (parseInt(e[2], 10) || 0) : 0, q = a > b ? a : b; return q < 1 ? 1 : (q > 99 ? 99 : q); }
	// The badge number, MIRRORED BYTE FOR BYTE from the same module. This page has no catalog, so it
	// passes no held set and counts every row — see that module for why an over-count here is the
	// safe direction and the only one available.
	function cartBadgeCount(entries, held) { if (!Array.isArray(entries)) return 0; const skip = Array.isArray(held) ? held.map(String) : []; let n = 0; for (const e of entries) { if (!Array.isArray(e)) continue; const vid = String(e[0] || ''); if (!vid || skip.indexOf(vid) >= 0) continue; n += cartRowQty(e); } return n; }
	function cartCount() { return cartBadgeCount(loadCart()); }
	// A site with the header cart wired (badge + drawer/redirect, site-wide) already gives this page
	// a cart entry point — this inline link would just be a second, redundant one. Sites WITHOUT the
	// header cart toggle have no other way off this page to their cart, so keep it working for them.
	var hasHeaderCart = !!document.querySelector('.rf-header-actions[data-cart-guild]');
	function refreshCartLink() {
		if (hasHeaderCart) { cartLink.hidden = true; return; }
		const n = cartCount(); if (n > 0) { cartLink.textContent = n + ' ' + L.inCart + ' · ' + L.viewCart + ' →'; cartLink.setAttribute('href', shopPath); cartLink.hidden = false; } else { cartLink.hidden = true; }
	}
	// tile#444: a code the browser does not list gets no decimals (digits gives null); the server's display amount is shown as is (product-page-core.js#plainPrice).
	function plain(a, cur) { return a == null || a === '' || !Number.isFinite(Number(a)) ? '' : String(a + ' ' + (cur || '')).trim(); }
	// tile#444: and an option in such a code is not sold here. The worker's refusal (no_sale) stands
	// whatever this browser knows; a code this browser does not list, or Intl refuses, is refused too.
	function accepts(code) { try { new Intl.NumberFormat('en', { style: 'currency', currency: code }); return true; } catch { return false; } }
	function noSale(v) { const code = String(v.currency||'USD').toUpperCase(); return v.no_sale === true || digits(code) === null || !accepts(code); }
	// An option nobody priced shows no amount and no tax word, as the server draws it: not a zero.
	function updatePrice() { const v = current(); if (!v || !priceEl) return; const none = v.price_minor == null; priceEl.textContent = noSale(v) ? plain(v.display_price, v.currency) : none ? '' : fmt(v.price_minor, v.currency); if (!none) appendTaxLabel(priceEl, v.currency); }
	// Add is live only while the selected option can be bought. An option this page does not know
	// leaves the button as it was; the click below sends nothing for it either.
	function syncAdd() { const v = current(); if (!v || !addBtn) return; clearTimeout(addBtn._dcResetTimer); addBtn.disabled = v.available === false || noSale(v); addBtn.textContent = v.available === false ? L.soldOut : L.add; }
	// image loading skeleton: drop the shimmer once the photo is painted (and on every swap)
	const mainImg = root.querySelector('[data-dc-main]');
	function onLoaded(img) { if (img) img.classList.add('is-loaded'); }
	function trackLoad(img) { if (!img) return; if (img.complete && img.naturalWidth > 0) onLoaded(img); else img.addEventListener('load', () => onLoaded(img), { once: true }); }
	trackLoad(mainImg);
	// Single source of truth for the shown image: 'committed' is where the page rests (last thumb
	// click or variant pick); hover-scrub previews transiently and snaps back here on mouse-leave.
	let committed = mainImg ? (mainImg.getAttribute('src') || '') : '';
	const allThumbs = [].slice.call(root.querySelectorAll('[data-dc-thumb]'));
	function swapMain(src) { if (mainImg && src && mainImg.getAttribute('src') !== src) { mainImg.classList.remove('is-loaded'); mainImg.setAttribute('src', src); trackLoad(mainImg); } }
	function syncThumbActive(src) { allThumbs.forEach((x) => x.classList.toggle('is-active', x.getAttribute('data-src') === src)); }
	function commitImage(src) { if (!src) return; committed = src; swapMain(src); syncThumbActive(src); }
	allThumbs.forEach((t) => t.addEventListener('click', () => commitImage(t.getAttribute('data-src'))));
	// variant pick → show that variation's image (Square per-variation image_ids); no image ⇒ keep current.
	if (sel) sel.addEventListener('change', () => { updatePrice(); syncAdd(); const v = current(); if (v && v.image) commitImage(v.image); });
	// hover-scrub preview: moving across the MAIN IMAGE ITSELF previews each gallery image by
	// x-position — a desktop nicety gated on hover-capable pointers (touch keeps the thumbnails,
	// the accessible path). Bound to mainImg, not the wrapping .dc-pp-media (which also contains the
	// thumbs strip below) — binding to the wrapper made the thumbs' own hover fight this handler and
	// miscalculated the index once the cursor left the image's rect. Also gated on .is-loaded so
	// scrubbing can't kick in over the loading shimmer. Reverts to the committed image on mouse-leave.
	(function () {
		if (!mainImg || allThumbs.length < 2 || !(window.matchMedia && window.matchMedia('(hover: hover)').matches)) return;
		function markActive(i) { allThumbs.forEach(function (x) { x.classList.remove('is-active'); }); if (allThumbs[i]) allThumbs[i].classList.add('is-active'); }
		mainImg.addEventListener('mousemove', function (e) {
			if (!mainImg.classList.contains('is-loaded')) return;
			var r = mainImg.getBoundingClientRect(); if (!r.width) return;
			var i = Math.floor(((e.clientX - r.left) / r.width) * allThumbs.length);
			i = Math.max(0, Math.min(allThumbs.length - 1, i));
			swapMain(allThumbs[i].getAttribute('data-src')); markActive(i);
		});
		mainImg.addEventListener('mouseleave', function () { swapMain(committed); syncThumbActive(committed); });
	})();
	if (addBtn) addBtn.addEventListener('click', () => {
		const v = current(); if (!v) return;
		if (v.available === false || noSale(v)) { syncAdd(); return; }
		const cart = loadCart(); const found = cart.find((e) => Array.isArray(e) && e[0] === v.id);
		// One more of what is already there — read through cartRowQty, and written back as the two
		// elements every reader of this key understands, so a row that arrived in any other shape
		// leaves in the canonical one instead of gaining a third slot nobody reads.
		if (found) { const cur = cartRowQty(found); found.length = 2; found[1] = Math.min(99, cur + 1); } else cart.push([v.id, 1]);
		try { localStorage.setItem(key, JSON.stringify(cart)); } catch {}
		// Same-tab localStorage writes don't fire the 'storage' event on THIS window (only other
		// tabs get that) — this custom event is what lets the header cart badge react on this same
		// page load. header-actions-cart.js listens for it.
		try { window.dispatchEvent(new CustomEvent('dc-cart-changed')); } catch {}
		refreshCartLink();
		// transient feedback so an add registers even for a shopper who never opens the cart
		addBtn.textContent = L.added;
		addBtn.disabled = true;
		clearTimeout(addBtn._dcResetTimer);
		addBtn._dcResetTimer = setTimeout(syncAdd, 1200);
	});
	// A reload can restore an option other than the one this page was drawn on, and it may have sold
	// out since: Add follows it, and so does the price. The drawn option keeps the server's price.
	syncAdd();
	if (sel) { const drawn = sel.querySelector('option[selected]'); if (drawn && drawn.value !== sel.value) updatePrice(); }
	refreshCartLink();
}
</script>`;
}
