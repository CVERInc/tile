// REEF with Sponsor — the sponsor coral, CORE. The distributable `sponsor.js` is BUILT from
// sponsor-client.mjs, which imports this file; do not edit sponsor.js by hand.
//
// Everything the widget does lives here, and every function either is pure or takes the node it
// works on as an argument — so `node --test` drives the whole thing without a browser, the same
// core/client split the events coral uses. The client beside this file is the few lines that find
// the mount points and hand them over.
//
// ── WHY A CORAL OF ITS OWN ──────────────────────────────────────────────────────────────────
// Not the `cta` section, and that is an owner ruling rather than a preference (feelreef 金流表面
// 主線 D6a). A generic action button has a destination and no state. A sponsor block has an
// AMOUNT: a field the visitor types into, a few suggested values, a default the owner picked, and
// bounds. None of that grows out of a link — the amount IS the shape of the thing, so it gets its
// own coral.
//
// ── WHAT IT DOES NOT DO ─────────────────────────────────────────────────────────────────────
// 🔴 IT COLLECTS AN AMOUNT. That is the entire job. There is no payment SDK here, no card field,
// no merchant id, no provider-specific redirect built in the browser. It POSTs
// {guild_id, amount, currency} to the feelreef backend and follows the `url` the backend hands
// back — the same "ask the backend for a link, then go there" shape the shop coral beside it uses
// for its own money path. WHICH rail the site owner is connected to is decided on the backend and
// is invisible from here; adding a rail must never mean editing this file.
//
// Config (data-* attributes on the container — the mount contract is ../README.md):
//   data-guild-id        (required) — which seller receives the sponsorship.
//   data-api-base        (required) — the origin of the feelreef backend this mount asks for a
//                        link. There is no default; see WHERE IT SENDS IT below.
//   data-currency        (required) — ISO 4217 code: "USD", "EUR", "JPY". There is no default;
//                        see WHICH CURRENCY below.
//   data-currency-symbol (optional) — what the visitor SEES beside the field (default: the code).
//   data-presets         (optional) — suggested amounts, "100,300,500" or "5,50|10,50".
//   data-default-amount  (optional) — what the field starts at when the URL says nothing.
//   data-min / data-max  (optional) — the field's accepted range (default 1 … 1000000).
//   data-amount-param    (optional) — the query parameter that prefills the field (default "amount").
//   data-title / data-note                        (optional) — copy above the field.
//   data-locale          (optional) — the language of the block's own copy (default: the page's
//                        <html lang>, then English).
//   data-amount-label / data-submit-label /
//   data-invalid-label / data-error-label /
//   data-not-activated-label / data-unconnected-label (optional) — the page's own words, which win
//                                                     over the copy of any language.
//
// Usage:
//   <div data-dynamic-coral="sponsor" data-guild-id="123" data-currency="USD" data-presets="5,10,25"></div>
//   <script type="module" src=".../sponsor.js"></script>

/**
 * ── WHERE IT SENDS IT ──
 * 🔴 THERE IS NO DEFAULT ORIGIN, and removing the one that was here is the point.
 *
 * It used to fall back to the `feelreef.com` front door, which answers this route on no
 * deployment that exists. The front door there is a Pages app with no `/api/v2/shop/*` route of
 * its own; a path it does not name falls through to the legacy Python backend, which registers
 * `catalog`, `catalog/item` and `cart` under that prefix and no `sponsor` at all. The serving
 * plane that does answer it sits on its own hostname, a different one per environment — which is
 * a fact about where the SITE was deployed, and this file cannot know it.
 *
 * So a fallback buys nothing but a 404 that reads as a backend outage to the visitor and as a
 * working block to whoever shipped the page. A mount with no `data-api-base` has nowhere to send
 * the money, which is the same condition as a mount with no seller — and it degrades the same way.
 *
 * ── WHICH CURRENCY ──
 * 🔴 THERE IS NO DEFAULT CURRENCY either, for the same reason. It used to fall back to one
 * region's currency. The currency is a fact about the SELLER, which this file cannot know, and a
 * guessed one is worse than a guessed origin: that request does not 404, it succeeds — for an
 * amount in money the owner never meant. So a mount with no `data-currency` refuses like the two
 * above and names the attribute.
 */

import { currencyDigits } from '../shared/currency-digits.mjs';
import { withDynamicCoralCssLayer } from '../shared/dynamic-coral-css.mjs';

/** Names the attribute a mount refused over, for whoever has to fix the page. */
export const UNMOUNTED_ATTR = 'data-dc-sponsor-unmounted';

/** The one route this coral calls. Processor-neutral by name on purpose — see the header. */
export const SPONSOR_PATH = '/api/v2/shop/sponsor';

export const SELECTOR = '[data-dynamic-coral="sponsor"]';
const PREFIX = 'dc-sponsor';

/** Marker put back on the page URL when the visitor returns having paid. */
export const RETURN_PARAM = 'dc_sponsor';

/** The query parameter that prefills the field, when the page does not name another. */
const DEFAULT_AMOUNT_PARAM = 'amount';

/**
 * Field bounds used when the page states none. They are an INPUT AFFORDANCE — a fat-finger guard
 * and a sanity ceiling — never an authorisation: the backend re-checks whatever arrives.
 */
const DEFAULT_MIN = '1';
const DEFAULT_MAX = '1000000';

/** Limit the original input, including separators and leading zeros. */
const MAX_RAW_LEN = 32;
// The widget is processor-neutral. A page may lower this ceiling in major units.
const MAX_AMOUNT = '99999999.99';

let mountSeq = 0;
let stylesInjected = false;

// ── amounts ────────────────────────────────────────────────────────────────────────────────────

// ISO 4217 List One (2026-09-17), codes with a numeric minor unit. The display helper
// assumes two places for unknown codes, so check membership before consulting it.
const CURRENCIES = new Set((
  'AED AFN ALL AMD AOA ARS AUD AWG AZN BAM BBD BDT BHD BIF BMD BND BOB BOV BRL BSD BTN BWP BYN BZD '
  + 'CAD CDF CHE CHF CHW CLF CLP CNY COP COU CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP '
  + 'GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR '
  + 'KMF KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN '
  + 'MXV MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD '
  + 'SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX '
  + 'USD USN UYI UYU UYW UZS VED VES VND VUV WST XAD XAF XCD XCG XOF XPF YER ZAR ZMW ZWG'
).split(' '));

function currencyExponent(code) {
  if (!CURRENCIES.has(code)) return null;
  // ISO exceptions to the shop's processor-specific display conventions.
  if (['ISK', 'UGX', 'UYI'].includes(code)) return 0;
  if (code === 'MGA') return 2;
  if (code === 'IQD') return 3;
  if (code === 'CLF' || code === 'UYW') return 4;
  return currencyDigits(code);
}

/** Remove only verified grouping. A comma in a pipe-delimited preset follows the same rules. */
function withoutSeparators(text, exponent) {
  if (/\s/.test(text)) {
    // All thousands groups must use the same single space. No grouping in the fraction.
    if (!/^[1-9]\d{0,2}([ \u202f\u00a0])\d{3}(?:\1\d{3})*(?:[.,]\d*)?$/.test(text)) return null;
    text = text.replace(/[ \u202f\u00a0]/g, '');
  }
  if (!text.includes(',')) return text;
  if (exponent >= 3 && /^\d*,\d{3}$/.test(text)) return null;
  // Grouped thousands and lakh groups may be followed by a decimal point.
  if (/^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d*)?$/.test(text) || /^[1-9]\d?(?:,\d{2})+,\d{3}(?:\.\d*)?$/.test(text)) {
    return text.replace(/,/g, '');
  }
  if (/^\d*,\d{0,2}$/.test(text) || (exponent === 4 && /^\d*,\d{4}$/.test(text))) {
    return text.replace(',', '.');
  }
  return null;
}

/** Read the field and the page bounds identically. Only exact integers enter comparisons. */
function parseDecimal(raw, exponent) {
  if (raw == null || raw === '') return { ok: false, reason: 'empty' };
  const text = String(raw);
  if (text.length > MAX_RAW_LEN) return { ok: false, reason: 'not_a_number' };
  const trimmed = text.replace(/^[ \t\r\n\u00a0\u202f\u3000]+|[ \t\r\n\u00a0\u202f\u3000]+$/g, '');
  const s = withoutSeparators(trimmed, exponent);
  if (!s || s === '.' || !/^\d*(?:\.\d*)?$/.test(s)) return { ok: false, reason: 'not_a_number' };
  const [whole, fraction = ''] = s.split('.');
  if (fraction.length > exponent || (exponent === 0 && s.includes('.'))) {
    return { ok: false, reason: 'too_many_decimals' };
  }
  const integer = whole.replace(/^0+(?=\d)/, '') || '0';
  const digits = fraction.replace(/0+$/, '');
  const amount = digits ? integer + '.' + digits : integer;
  const minorUnits = Number(integer + fraction.padEnd(exponent, '0'));
  if (!Number.isFinite(minorUnits) || !Number.isSafeInteger(minorUnits)) {
    return { ok: false, reason: 'not_a_number' };
  }
  return { ok: true, amount, minorUnits };
}

/**
 * The request carries the canonical decimal string in major units. The integer is local
 * to validation. A malformed page bound must never silently widen the allowed range.
 * @param {unknown} raw
 * @param {{exponent: number, min?: string|number, max?: string|number}} opts
 */
export function normalizeAmount(raw, opts) {
  const { exponent, min = DEFAULT_MIN, max = DEFAULT_MAX } = opts || {};
  if (![0, 2, 3, 4].includes(exponent)) return { ok: false, reason: 'not_a_number' };
  const parsed = parseDecimal(raw, exponent);
  if (!parsed.ok) return parsed;
  if (parsed.minorUnits === 0) return { ok: false, reason: 'zero' };
  const floor = parseDecimal(min, exponent);
  const ceiling = parseDecimal(max, exponent);
  if (!floor.ok || !ceiling.ok) return { ok: false, reason: 'not_a_number' };
  if (parsed.minorUnits < floor.minorUnits) return { ok: false, reason: 'below_min' };
  const limit = parseDecimal(exponent === 0 ? MAX_AMOUNT.split('.')[0] : MAX_AMOUNT, exponent);
  if (!limit.ok || parsed.minorUnits > ceiling.minorUnits || parsed.minorUnits > limit.minorUnits) {
    return { ok: false, reason: 'above_max' };
  }
  return parsed;
}

/**
 * The amount a shared link asks the field to start at — "sponsor me $5" as a URL.
 *
 * 🔴 THIS VALUE IS UNTRUSTED, AND IT PREFILLS THE FIELD. NOTHING ELSE.
 * Anyone can write that URL: the visitor, whoever sent them the link, a page that framed it. So it
 * gets exactly one power, which is to decide what the box says when the page opens. The amount
 * that is actually charged is read back OUT of the box at the moment the button is pressed (see
 * `mountSponsor`) and re-validated there, so a visitor who types over the prefill overrides the
 * link completely — and a link carrying nonsense simply does not prefill.
 *
 * 🔴 AND THE SERVER VALIDATES AGAIN. All of the above happens in a browser that the sender of the
 * link may control, so none of it is a security property — it is honesty about which value is the
 * real one. The backend re-checks the amount it receives against the site's own rules before it
 * mints anything; a bound in this file is an affordance, never an authorisation.
 */
export function readPrefillAmount(search, param, bounds) {
  let raw;
  try {
    // Preserve literal plus signs so a query cannot turn one into a grouping space.
    const query = String(search || '').replaceAll('+', '%2B');
    raw = new URLSearchParams(query).get(param || DEFAULT_AMOUNT_PARAM);
  } catch {
    return null;
  }
  if (raw === null) return null;
  const parsed = normalizeAmount(raw, bounds);
  // Out of range / not a number → no prefill at all. Silently clamping a hostile number to the
  // maximum would put a figure in front of the visitor that nobody chose.
  return parsed.ok ? parsed.amount : null;
}

/** Suggested amounts, in the order the owner wrote them. Unreadable entries are dropped, not guessed. */
export function parsePresets(raw, bounds) {
  if (!raw) return [];
  const out = [];
  const list = String(raw);
  const separator = list.includes('|') ? '|' : ',';
  for (const piece of list.split(separator)) {
    const parsed = normalizeAmount(piece, bounds);
    if (parsed.ok && !out.includes(parsed.amount)) out.push(parsed.amount);
  }
  return out;
}

// ── the request ────────────────────────────────────────────────────────────────────────────────

/**
 * The body this coral sends. Its own function so the wire shape is one readable object that a test
 * can assert on and the backend baton can read straight off (the RSP-side landing point, D6b).
 *
 * `amount` is a canonical decimal string in MAJOR units — '500', '12.5' — paired with `currency`.
 * See normalizeAmount for why the browser does not convert to minor units.
 */
export function buildSponsorRequest(input) {
  return {
    guild_id: input.guildId,
    amount: input.amount,
    currency: input.currency,
    redirect_url: input.redirectUrl || undefined,
    client_request_ref: input.clientRequestRef,
  };
}

/**
 * Mints the idempotency token, and reuses it for the SAME amount.
 *
 * Copied in policy from the shop coral next door, which documents why the backend requires one: a
 * retry after a lost response must reconcile to the same link instead of minting a second
 * projection. Keying by the amount is what makes "stable per intent, distinct per intent" true by
 * shape — press twice on 500 and it is one intent; change to 1000 and it is genuinely another.
 * A fresh page load starts a fresh map; nothing is persisted.
 */
export function requestRefFor(refs, amount) {
  let ref = refs.get(amount);
  if (!ref) {
    ref = newClientRequestRef();
    refs.set(amount, ref);
  }
  return ref;
}

function newClientRequestRef() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // `crypto.randomUUID` is secure-context-gated, so an http:// page has none. Still cryptographic
  // entropy — never Math.random — because this token is half of the backend's idempotency key.
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [];
  for (let i = 0; i < 16; i++) h.push(b[i].toString(16).padStart(2, '0'));
  return `${h[0]}${h[1]}${h[2]}${h[3]}-${h[4]}${h[5]}-${h[6]}${h[7]}-${h[8]}${h[9]}-${h[10]}${h[11]}${h[12]}${h[13]}${h[14]}${h[15]}`;
}

// ── configuration ──────────────────────────────────────────────────────────────────────────────

/**
 * The origin exactly as the page named it, minus a trailing slash, and '' when it named none.
 * Trimmed and de-slashed because this attribute is the ONLY source of the origin now: with the
 * fallback gone, an origin written with a trailing slash doubles it into every request the site
 * makes, out of one keystroke nobody would look at twice.
 */
function apiBaseFrom(raw) {
  return (raw || '').trim().replace(/\/+$/, '');
}

/** The block's own copy, one row per language. A page's data-*-label wins over any of it. */
export const LABELS = {
  'en-US': {
    amount: 'Amount',
    submit: 'Sponsor',
    invalid: 'Enter an amount to sponsor.',
    error: 'Could not start that just now — try again.',
    notActivated: "This site hasn't turned on payments yet.",
    unconnected: 'Sponsoring is not set up on this site yet.',
  },
  'ja-JP': {
    amount: '金額',
    submit: '支援する',
    invalid: '支援する金額を入力してください。',
    error: '開始できませんでした。もう一度お試しください。',
    notActivated: 'このサイトはまだ支払いを受け付けていません。',
    unconnected: 'このサイトではまだ支援の設定がされていません。',
  },
  'zh-TW': {
    amount: '金額',
    submit: '贊助',
    invalid: '請輸入贊助金額。',
    error: '現在無法開始，請再試一次。',
    notActivated: '本站尚未開放付款。',
    unconnected: '本站尚未設定贊助。',
  },
  'zh-CN': {
    amount: '金额',
    submit: '赞助',
    invalid: '请输入赞助金额。',
    error: '现在无法开始，请再试一次。',
    notActivated: '本站尚未开放付款。',
    unconnected: '本站尚未设置赞助。',
  },
  'ko-KR': {
    amount: '금액',
    submit: '후원하기',
    invalid: '후원할 금액을 입력해 주세요.',
    error: '지금은 시작할 수 없습니다. 다시 시도해 주세요.',
    notActivated: '이 사이트는 아직 결제를 받지 않습니다.',
    unconnected: '이 사이트는 아직 후원이 설정되지 않았습니다.',
  },
};

/**
 * The copy row for a language tag. Reads a tag the way square-shop.js does, so the two blocks on
 * one page never pick different languages: a zh tag is Simplified on `hans` or a CN / SG region and
 * Traditional otherwise. A language without a row reads English.
 */
function labelsFor(locale) {
  const tag = locale.toLowerCase();
  if (tag.startsWith('ja')) return LABELS['ja-JP'];
  if (tag.startsWith('ko')) return LABELS['ko-KR'];
  if (tag.startsWith('zh')) {
    return LABELS[tag.includes('hans') || /-(cn|sg)(-|$)/.test(tag) ? 'zh-CN' : 'zh-TW'];
  }
  return LABELS['en-US'];
}

/** The language the page declares on <html lang>, or '' when there is no page or it declares none. */
function pageLang(el) {
  const doc = el.ownerDocument || (typeof document !== 'undefined' ? document : null);
  return (doc && doc.documentElement && doc.documentElement.lang) || '';
}

/** Every knob is a data-* attribute on the container. */
export function readConfig(el) {
  const attr = (name) => el.getAttribute(name);
  const defaults = labelsFor(attr('data-locale') || pageLang(el));
  // No fallback: '' when the page names none, and mountSponsor refuses on it. See WHICH CURRENCY.
  const code = (attr('data-currency') || '').trim();
  const currency = /^[a-zA-Z]{3}$/.test(code) ? code.toUpperCase() : '';
  const bounds = {
    exponent: currencyExponent(currency),
    min: attr('data-min') || DEFAULT_MIN,
    max: attr('data-max') || DEFAULT_MAX,
  };
  return {
    guildId: attr('data-guild-id'),
    apiBase: apiBaseFrom(attr('data-api-base')),
    currency,
    currencyLabel: attr('data-currency-symbol') || currency,
    bounds,
    presets: parsePresets(attr('data-presets'), bounds),
    defaultAmount: attr('data-default-amount') || '',
    amountParam: attr('data-amount-param') || DEFAULT_AMOUNT_PARAM,
    title: attr('data-title') || '',
    note: attr('data-note') || '',
    labels: {
      amount: attr('data-amount-label') || defaults.amount,
      submit: attr('data-submit-label') || defaults.submit,
      invalid: attr('data-invalid-label') || defaults.invalid,
      error: attr('data-error-label') || defaults.error,
      notActivated: attr('data-not-activated-label') || defaults.notActivated,
      unconnected: attr('data-unconnected-label') || defaults.unconnected,
    },
  };
}

// ── rendering ──────────────────────────────────────────────────────────────────────────────────

export const SPONSOR_CSS = [
  `.${PREFIX}{display:block;padding:18px 20px;border-radius:var(--gd-radius,14px);background:var(--gd-soft,rgba(0,0,0,.04));border:1px solid var(--gd-border,rgba(0,0,0,.08));color:var(--gd-text,inherit)}`,
  `.${PREFIX}-title{font-size:1.1rem;font-weight:700;margin:0 0 6px;color:var(--gd-text,inherit)}`,
  `.${PREFIX}-note{margin:0 0 14px;opacity:.8;line-height:1.5}`,
  `.${PREFIX}-presets{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 12px}`,
  `.${PREFIX}-preset{padding:8px 14px;border-radius:999px;cursor:pointer;font:inherit;`
    + `border:1px solid var(--gd-accent-deep,var(--gd-accent,#875fb6));`
    + `background:var(--gd-surface,transparent);color:var(--gd-accent-deep,var(--gd-accent,#875fb6))}`,
  `.${PREFIX}-preset[aria-pressed="true"]{background:var(--gd-accent,#875fb6);color:var(--gd-surface,#fff)}`,
  `.${PREFIX}-row{display:flex;flex-wrap:wrap;align-items:stretch;gap:10px}`,
  `.${PREFIX}-field{display:flex;align-items:center;gap:6px;flex:1 1 160px;min-width:0;padding:0 12px;`
    + `border-radius:var(--gd-radius,10px);border:1px solid var(--gd-border,rgba(0,0,0,.2));background:var(--gd-surface,#fff)}`,
  `.${PREFIX}-currency{opacity:.7;font-variant-numeric:tabular-nums}`,
  `.${PREFIX}-amount{flex:1 1 0%;min-width:0;border:0;background:transparent;color:inherit;`
    + `font:inherit;font-size:1.1rem;padding:12px 0;font-variant-numeric:tabular-nums}`,
  `.${PREFIX}-amount:focus{outline:none}`,
  `.${PREFIX}-field:focus-within{outline:2px solid var(--gd-accent,#875fb6);outline-offset:2px}`,
  `.${PREFIX}-submit{padding:12px 22px;border:0;border-radius:var(--gd-radius,10px);cursor:pointer;`
    + `font:inherit;font-weight:700;background:var(--gd-accent,#875fb6);color:var(--gd-surface,#fff)}`,
  `.${PREFIX}-submit[disabled]{opacity:.6;cursor:default}`,
  `.${PREFIX}-status{margin:10px 0 0;min-height:1.2em;color:var(--gd-text,inherit);opacity:.85}`,
  `.${PREFIX}-label{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}`,
].join('');

function injectStyles(doc) {
  if (stylesInjected) return;
  stylesInjected = true;
  const style = doc.createElement('style');
  style.setAttribute('data-dc', 'sponsor');
  // Layered only for a site whose document root declares it (absent = legacy, unchanged);
  // see ../shared/dynamic-coral-css.mjs.
  style.textContent = withDynamicCoralCssLayer(SPONSOR_CSS, doc);
  doc.head.appendChild(style);
}

/** Test seam only: styles inject once per page, and a test process is many pages in one page. */
export function resetStyleInjectionForTests() {
  stylesInjected = false;
}

function make(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null && text !== '') node.textContent = text;
  return node;
}

/**
 * Build the block and hand back the nodes that matter.
 *
 * 🔴 EVERY NODE IS createElement, NEVER innerHTML. The title, the note and the labels are the site
 * owner's own strings arriving through data-* attributes; assigning them as `textContent` means
 * they can never become markup. It is also what lets the mount test drive the real code with a
 * handful of objects instead of an HTML parser.
 */
export function renderSponsor(doc, cfg) {
  const id = `${PREFIX}-amount-${++mountSeq}`;
  const root = make(doc, 'form', PREFIX);
  root.setAttribute('novalidate', 'novalidate');

  if (cfg.title) root.appendChild(make(doc, 'div', `${PREFIX}-title`, cfg.title));
  if (cfg.note) root.appendChild(make(doc, 'p', `${PREFIX}-note`, cfg.note));

  const presetNodes = [];
  if (cfg.presets.length) {
    const strip = make(doc, 'div', `${PREFIX}-presets`);
    for (const amount of cfg.presets) {
      const b = make(doc, 'button', `${PREFIX}-preset`, `${cfg.currencyLabel} ${amount}`);
      b.setAttribute('type', 'button');
      b.setAttribute('data-amount', amount);
      b.setAttribute('aria-pressed', 'false');
      strip.appendChild(b);
      presetNodes.push(b);
    }
    root.appendChild(strip);
  }

  const row = make(doc, 'div', `${PREFIX}-row`);
  const field = make(doc, 'div', `${PREFIX}-field`);
  const label = make(doc, 'label', `${PREFIX}-label`, cfg.labels.amount);
  label.setAttribute('for', id);
  field.appendChild(label);
  field.appendChild(make(doc, 'span', `${PREFIX}-currency`, cfg.currencyLabel));

  const input = make(doc, 'input', `${PREFIX}-amount`);
  input.setAttribute('id', id);
  input.setAttribute('name', 'amount');
  // `type=text` + `inputmode=decimal`: a number spinner rounds, steps and localises behind your
  // back, and this value is money.
  input.setAttribute('type', 'text');
  input.setAttribute('inputmode', 'decimal');
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('aria-describedby', `${id}-status`);
  field.appendChild(input);
  row.appendChild(field);

  const submit = make(doc, 'button', `${PREFIX}-submit`, cfg.labels.submit);
  submit.setAttribute('type', 'submit');
  row.appendChild(submit);
  root.appendChild(row);

  const status = make(doc, 'p', `${PREFIX}-status`);
  status.setAttribute('id', `${id}-status`);
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  root.appendChild(status);

  return { root, input, submit, status, presets: presetNodes };
}

// ── the mount ──────────────────────────────────────────────────────────────────────────────────

/**
 * Wire one container. Returns the parts, so a test can press the same button a visitor presses.
 *
 * `deps` exists for that test and for nothing else: with it absent the coral reads the page's own
 * `document`, `window` and `fetch`, exactly as its siblings do.
 */
export function mountSponsor(el, deps) {
  const doc = (deps && deps.document) || document;
  const win = (deps && deps.window) || window;
  const send = (deps && deps.fetch) || ((url, init) => fetch(url, init));
  const cfg = readConfig(el);

  injectStyles(doc);

  // Three things have to be present before a button can do anything: somebody to receive the money,
  // somewhere to ask for the link, and the currency the amount is in. Missing any is the same
  // outcome for the visitor and a DIFFERENT repair for whoever built the page, so the refusal names
  // which one was absent — one shared "not set up" would send the owner looking at the wrong attribute.
  const missing = !cfg.guildId ? 'data-guild-id'
    : !cfg.apiBase ? 'data-api-base'
    : cfg.bounds.exponent === null ? 'data-currency'
    : '';
  if (missing) {
    // Honest degrade: say the block is not set up rather than show a button that cannot work.
    el.setAttribute(UNMOUNTED_ATTR, missing);
    el.appendChild(make(doc, 'p', `${PREFIX} ${PREFIX}-status`, cfg.labels.unconnected));
    return null;
  }

  const parts = renderSponsor(doc, cfg);
  el.appendChild(parts.root);

  // ── prefill ──
  // The URL gets to choose what the box SAYS. That is the whole of its authority; see
  // readPrefillAmount. The owner's data-default-amount is the fallback when the URL says nothing.
  const fromUrl = readPrefillAmount(safeSearch(win), cfg.amountParam, cfg.bounds);
  const fallback = normalizeAmount(cfg.defaultAmount, cfg.bounds);
  const prefill = fromUrl || (fallback.ok ? fallback.amount : '');
  // The PROPERTY, not the attribute: the attribute is the field's default, the property is what
  // the visitor sees and what their typing replaces.
  if (prefill) parts.input.value = prefill;
  syncPresets(parts, prefill);

  for (const b of parts.presets) {
    b.addEventListener('click', () => {
      parts.input.value = b.getAttribute('data-amount');
      parts.status.textContent = '';
      syncPresets(parts, parts.input.value);
    });
  }

  parts.input.addEventListener('input', () => syncPresets(parts, parts.input.value));

  function refuseAmount() {
    parts.status.textContent = cfg.labels.invalid;
    if (typeof parts.input.focus === 'function') parts.input.focus();
  }

  // Single-line inputs strip line breaks. Validate the whole proposed value first,
  // since even a leading newline on the clipboard may land between two digits.
  function checkTransfer(event) {
    const data = event.clipboardData || event.dataTransfer;
    let raw = data && data.getData('text/plain');
    if (!raw || !/[\r\n]/.test(raw)) return;
    event.preventDefault();
    const input = parts.input;
    // A paste replaces the selection. Treat a multiline drop as a whole amount.
    if (event.type === 'paste' && input.selectionStart != null) {
      raw = input.value.slice(0, input.selectionStart) + raw + input.value.slice(input.selectionEnd);
    }
    const parsed = normalizeAmount(raw, cfg.bounds);
    input.value = parsed.ok ? parsed.amount : '';
    syncPresets(parts, input.value);
    if (!parsed.ok) return refuseAmount();
    parts.status.textContent = '';
  }
  parts.input.addEventListener('paste', checkTransfer);
  parts.input.addEventListener('drop', checkTransfer);

  const refs = new Map();
  let inFlight = false;

  parts.root.addEventListener('submit', (ev) => {
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
    if (inFlight) return;

    // 🔴 THE AMOUNT THAT WILL BE CHARGED IS READ HERE, OUT OF THE FIELD, AT THE MOMENT OF THE
    // PRESS. Not from the URL, and not from a value captured when the page loaded — a visitor who
    // typed over the prefill means it, and a link that said 500 has no say once they have. It is
    // re-validated on the way through, because the box has been open to editing the whole time.
    const parsed = normalizeAmount(parts.input.value, cfg.bounds);
    if (!parsed.ok) return refuseAmount();
    // Show exactly what is being sent, so the field and the request cannot tell different stories.
    parts.input.value = parsed.amount;
    syncPresets(parts, parsed.amount);
    inFlight = true;
    return startSponsorship(parsed.amount).then(() => { inFlight = false; });
  });

  function startSponsorship(amount) {
    const original = parts.submit.textContent;
    parts.submit.disabled = true;
    parts.submit.textContent = '…';
    parts.status.textContent = '';
    // Mint-or-reuse BEFORE the request, so a retry after a lost response asks for the same link.
    const body = buildSponsorRequest({
      guildId: cfg.guildId,
      amount,
      currency: cfg.currency,
      redirectUrl: returnUrl(win),
      clientRequestRef: requestRefFor(refs, amount),
    });
    return Promise.resolve()
      .then(() => send(cfg.apiBase + SPONSOR_PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
      }))
      .then((res) => Promise.resolve(res.json()).catch(() => null).then((payload) => ({ res, payload })))
      .then(({ res, payload }) => {
        if (res.ok && payload && payload.url) {
          win.location.href = payload.url;
          return 'navigated';
        }
        if (res.status === 403 && payload && payload.error === 'checkout_module_not_activated') {
          return 'not_activated';
        }
        return 'error';
      })
      .catch(() => 'error')
      .then((outcome) => {
        if (outcome === 'navigated') return;
        parts.submit.disabled = false;
        parts.submit.textContent = original;
        parts.status.textContent = outcome === 'not_activated'
          ? cfg.labels.notActivated
          : cfg.labels.error;
      });
  }

  return parts;
}

function syncPresets(parts, amount) {
  for (const b of parts.presets) {
    b.setAttribute('aria-pressed', b.getAttribute('data-amount') === amount ? 'true' : 'false');
  }
}

function safeSearch(win) {
  try {
    return win.location.search || '';
  } catch {
    return '';
  }
}

/** Where the backend sends the visitor back to. The marker lets a page notice the return. */
function returnUrl(win) {
  try {
    return win.location.origin + win.location.pathname + `?${RETURN_PARAM}=done`;
  } catch {
    return undefined;
  }
}
