// REEF with Sponsor — model tests (plain node, zero framework).
//   run: node packages/dynamic-corals/sponsor/sponsor-core.test.mjs
//
// The amount is the only value this coral has, so most of what is here is about the one function
// that decides what an amount IS. The behaviour that matters most — that a URL can prefill the
// field and can never decide what is sent — is exercised end to end in sponsor-mount.test.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  normalizeAmount,
  readPrefillAmount,
  parsePresets,
  buildSponsorRequest,
  requestRefFor,
  readConfig,
  renderSponsor,
  SPONSOR_PATH,
} from './sponsor-core.mjs';
import { fakeDocument } from './fake-dom.mjs';

// ── amounts ────────────────────────────────────────────────────────────────────────────────────

test('each configured currency uses its ISO 4217 minor unit', () => {
  const codes = {
    0: 'BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX UYI VND VUV XAF XOF XPF',
    2: 'AED AFN ALL AMD AOA ARS AUD AWG AZN BAM BBD BDT BMD BND BOB BOV BRL BSD BTN BWP BYN BZD '
      + 'CAD CDF CHE CHF CHW CNY COP COU CRC CUP CVE CZK DKK DOP DZD EGP ERN ETB EUR FJD FKP '
      + 'GBP GEL GHS GIP GMD GTQ GYD HKD HNL HTG HUF IDR ILS INR IRR JMD KES KGS KHR KPW KYD '
      + 'KZT LAK LBP LKR LRD LSL MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MXV MYR MZN '
      + 'NAD NGN NIO NOK NPR NZD PAB PEN PGK PHP PKR PLN QAR RON RSD RUB SAR SBD SCR SDG SEK '
      + 'SGD SHP SLE SOS SRD SSP STN SVC SYP SZL THB TJS TMT TOP TRY TTD TWD TZS UAH USD USN '
      + 'UYU UZS VED VES WST XAD XCD XCG YER ZAR ZMW ZWG',
    3: 'BHD IQD JOD KWD LYD OMR TND',
    4: 'CLF UYW',
  };
  for (const [digits, list] of Object.entries(codes)) {
    for (const code of list.split(' ')) {
      const { bounds } = readConfig(container({ 'data-currency': code }).el);
      assert.equal(bounds.exponent, Number(digits), code);
      const amount = digits === '0' ? '1' : '1.' + '2'.repeat(Number(digits));
      assert.equal(normalizeAmount(amount, bounds).amount, amount, code);
      assert.equal(normalizeAmount(amount + (digits === '0' ? '.0' : '0'), bounds).ok, false, code);
    }
  }
});

test('fractional precision and ambiguous commas follow the configured exponent', () => {
  const yen = { exponent: 0 };
  const dinar = { exponent: 3, min: '0.001' };
  for (const raw of ['1,5', '1.0', '1,00', '.5', '5.50', '5,50', '10.50', '1.5', '12.', '12,']) {
    assert.equal(normalizeAmount(raw, yen).reason, 'too_many_decimals', raw);
  }
  for (const exponent of [3, 4]) {
    for (const raw of ['1,000', '1,500', '1,234', '5,000', '12,500']) {
      assert.equal(normalizeAmount(raw, { exponent }).reason, 'not_a_number', raw);
    }
  }
  assert.equal(normalizeAmount('1,500', yen).amount, '1500');
  for (const raw of ['1,500', '0,500', '12,345', '1 234,567', '1.0000']) {
    assert.equal(normalizeAmount(raw, dinar).ok, false, raw);
  }
  assert.equal(normalizeAmount('1.500', dinar).amount, '1.5');
  assert.equal(normalizeAmount('1,50', dinar).amount, '1.5');
  assert.equal(normalizeAmount('1,234.567', dinar).amount, '1234.567');
  assert.equal(normalizeAmount('0.001', dinar).minorUnits, 1);
  assert.equal(normalizeAmount('2.015', { ...dinar, min: '2.016' }).reason, 'below_min');
  assert.equal(normalizeAmount('2.017', { ...dinar, max: '2.016' }).reason, 'above_max');
  assert.equal(normalizeAmount('2.016', { ...dinar, max: '2.016' }).minorUnits, 2016);
});

test('only the supported whitespace is ignored around an amount', () => {
  const bounds = { exponent: 2 };
  for (const padding of [' ', '\t', '\r', '\n', '\u00a0', '\u202f', '\u3000', '\r\n \t\u3000']) {
    const raw = padding + '1 234,50' + padding;
    assert.equal(normalizeAmount(raw, bounds).amount, '1234.5');
    assert.deepEqual(parsePresets(raw + '|5', bounds), ['1234.5', '5']);
    assert.deepEqual(parsePresets('5,' + padding + '10' + padding, bounds), ['5', '10']);
    assert.equal(readPrefillAmount('?amount=' + encodeURIComponent(raw), 'amount', bounds), '1234.5');
  }
  for (const raw of ['\u200910', '10\u2009', '\v10', '10\f', '\ufeff10', ' \r\n\t', ' 5+50 ']) {
    assert.equal(normalizeAmount(raw, bounds).ok, false, JSON.stringify(raw));
    assert.deepEqual(parsePresets(raw + '|5', bounds), ['5']);
    assert.equal(readPrefillAmount('?amount=' + encodeURIComponent(raw), 'amount', bounds), null);
  }
});

test('only consistently grouped thousands can contain internal whitespace', () => {
  const bounds = { exponent: 2, max: '9999999' };
  for (const space of [' ', '\u202f', '\u00a0']) {
    assert.equal(normalizeAmount(['1', '234', '567,89'].join(space), bounds).amount, '1234567.89');
    assert.equal(normalizeAmount('12' + space + '345.67', bounds).amount, '12345.67');
  }
  for (const raw of ['5+50', '+5', '5 50', '1 2 3,4 5', '1  234', '1\t234', '1\n234',
    '1\u2009000', '1\u3000000', '1  000', '1\t000', '5\n50', '1\r234', '1\u2009234',
    '0 500', '1 234\u202f567', '1 234,567',
    '1,234 567', '1.2 3', '1234 567', '12 34 567']) {
    assert.equal(normalizeAmount(raw, bounds).ok, false, JSON.stringify(raw));
  }
  for (const raw of ['5+50', '1+234', '1%2B234', '1%09234', '1%0A234', '1%0D%0A000', '+10', '10+']) {
    assert.equal(readPrefillAmount('?amount=' + raw, 'amount', bounds), null, raw);
  }
  assert.equal(readPrefillAmount('?amount=1%20234', 'amount', bounds), '1234');
});

test('pipes preserve commas within presets and comma-only lists still split', () => {
  assert.deepEqual(parsePresets('0,500|1,000', { exponent: 2 }), ['1000']);
  assert.deepEqual(parsePresets('0,500|1,000', { exponent: 3 }), []);
  assert.deepEqual(parsePresets('5,50|12,5|5.50|1 234,56', { exponent: 2 }), ['5.5', '12.5', '1234.56']);
  assert.deepEqual(parsePresets('5, 10,25', { exponent: 2 }), ['5', '10', '25']);
});

test('raw length limits apply even when the value fits comfortably', () => {
  const bounds = { exponent: 2 };
  assert.equal(normalizeAmount('1'.padStart(32, '0'), bounds).amount, '1');
  const overlong = '1'.padStart(33, '0');
  assert.equal(normalizeAmount(overlong, bounds).ok, false);
  assert.equal(readPrefillAmount('?amount=' + overlong, 'amount', bounds), null);
  assert.deepEqual(parsePresets(overlong + '|2', bounds), ['2']);
  const padded = '1'.padStart(33);
  assert.equal(normalizeAmount(padded, bounds).ok, false);
  assert.deepEqual(parsePresets(padded + ',2', bounds), ['2']);
  assert.equal(readPrefillAmount('?amount=' + encodeURIComponent(padded), 'amount', bounds), null);
});

test('a valid page ceiling cannot override the absolute charge limit', () => {
  for (const [exponent, last, next, minorUnits] of [
    [0, '99999999', '100000000', 99999999],
    [2, '99999999.99', '100000000', 9999999999],
    [3, '99999999.990', '99999999.991', 99999999990],
    [4, '99999999.9900', '99999999.9901', 999999999900],
  ]) {
    const bounds = { exponent, max: '100000000' };
    assert.equal(normalizeAmount(last, bounds).minorUnits, minorUnits);
    assert.equal(normalizeAmount(next, bounds).reason, 'above_max');
  }
  for (const raw of [Infinity, NaN, '1'.repeat(32), '90071992547409.92']) {
    assert.equal(normalizeAmount(raw, { exponent: 2 }).reason, 'not_a_number', raw);
  }
  assert.equal(normalizeAmount('1,234,567.89', { exponent: 2, max: '1,234,567.88' }).ok, false);
});

const usd = { exponent: 2 };

test('an amount is canonicalised, not merely accepted', () => {
  assert.deepEqual(normalizeAmount('500', usd), { ok: true, amount: '500', minorUnits: 50000 });
  assert.equal(normalizeAmount('  500  ', usd).amount, '500');
  assert.equal(normalizeAmount('1,000', usd).amount, '1000', 'a thousands separator is typing');
  assert.equal(normalizeAmount('0500', usd).amount, '500', 'leading zeros are not a different number');
  assert.equal(normalizeAmount('12.50', usd).amount, '12.5');
  assert.equal(normalizeAmount('12.', usd).amount, '12');
  // Sub-unit amounts need a page that allows them: the default floor is 1, because a 0.5 TWD
  // sponsorship is a typo everywhere it is not a card-testing bot.
  assert.equal(normalizeAmount('.5', { ...usd, min: '0.01' }).amount, '0.5');
});

// tile#445 — the field is inputmode=decimal, so many keyboards offer "," as the decimal key. Every
// comma used to be stripped as a thousands separator, and "5,50" asked the visitor to pay 550.
test('🔴 tile#445: a decimal comma is a decimal point, not a thousands separator', () => {
  const amount = (raw, opts) => normalizeAmount(raw, { ...usd, ...opts }).amount;
  assert.equal(amount('5,50'), '5.5', 'five and a half, not five hundred and fifty');
  assert.equal(amount('12,5'), '12.5');
  assert.equal(amount('1 234,56'), '1234.56', 'space-grouped thousands with a decimal comma');
  assert.equal(amount('1\u00a0234,56'), '1234.56', 'a no-break space groups like a space');
  assert.equal(amount('12,'), '12', 'a trailing decimal comma, like "12."');
  assert.equal(normalizeAmount('0,99', usd).reason, 'below_min', 'not 99: under the default floor of 1');
  assert.equal(amount('0,99', { min: '0.01' }), '0.99');
  // Real digit groups are still thousands separators.
  assert.equal(amount('1,000'), '1000');
  assert.equal(amount('1,234,567', { max: '9999999' }), '1234567');
  assert.equal(amount('1,234.5'), '1234.5');
  assert.equal(amount('1,00,000'), '100000', 'lakh grouping');
  // A comma that fits neither reading is refused, never guessed at.
  const reason = (raw) => normalizeAmount(raw, usd).reason;
  assert.equal(reason('1,23,4'), 'not_a_number');
  assert.equal(reason('1.234,56'), 'not_a_number', 'dot-grouped thousands are not read');
  assert.equal(reason('5,5,5'), 'not_a_number');
  assert.equal(reason('1,2345'), 'not_a_number');
  assert.equal(reason(','), 'not_a_number');
  // No locale groups thousands after a leading zero: "0,500" is not five hundred.
  for (const raw of ['0,500', '0,001', '0,999', '00,500', '0,00,500', '01,234']) {
    assert.equal(reason(raw), 'not_a_number', raw);
  }
  assert.equal(readPrefillAmount('?amount=0,500', 'amount', usd), null);
  // The prefill link is read by the same function.
  assert.equal(readPrefillAmount('?amount=5,50', 'amount', usd), '5.5');
  assert.equal(readPrefillAmount('?amount=1,23,4', 'amount', usd), null);
});

test('🔴 tile#445: a bound is read with the same comma rules as the amount', () => {
  const ok = (raw, opts) => normalizeAmount(raw, { ...usd, ...opts }).ok;
  // min "5,50" is five and a half: 5.49 is under it, 5.50 is not.
  assert.equal(ok('5.49', { min: '5,50' }), false);
  assert.equal(ok('5.50', { min: '5,50' }), true);
  // max "10,50" is ten and a half, not 1050.
  assert.equal(ok('10.50', { max: '10,50' }), true);
  assert.equal(ok('10.51', { max: '10,50' }), false);
  // min "1,000" is a thousand.
  assert.equal(ok('999', { min: '1,000' }), false);
  assert.equal(ok('1000', { min: '1,000' }), true);
  // An unreadable bound cannot widen the range.
  assert.equal(ok('0.5', { min: '1,23,4' }), false);
  assert.equal(ok('2', { min: '1,23,4' }), false);
  assert.equal(ok('0.5', { min: '0,500' }), false, 'a leading-zero group is unreadable here too');
});

test('the comparison is exact where a float would not be', () => {
  // 0.1 * 100 is 10.000000000000002 in binary floating point. This one is not.
  const cents = { ...usd, min: '0.01' };
  assert.equal(normalizeAmount('0.1', cents).minorUnits, 10);
  assert.equal(normalizeAmount('0.07', cents).minorUnits, 7);
  assert.equal(normalizeAmount('999999.99', usd).minorUnits, 99999999);
});

test('what is not an amount says WHY it is not', () => {
  const reason = (raw, opts) => normalizeAmount(raw, { ...usd, ...opts }).reason;
  assert.equal(reason(''), 'empty');
  assert.equal(reason(null), 'empty');
  assert.equal(reason('.'), 'not_a_number');
  assert.equal(reason('abc'), 'not_a_number');
  assert.equal(reason('-5'), 'not_a_number', 'a negative sponsorship is a refund request');
  assert.equal(reason('1e5'), 'not_a_number', 'exponent notation is somebody probing');
  assert.equal(reason('0x20'), 'not_a_number');
  assert.equal(reason('5.001'), 'too_many_decimals', 'money is not silently rounded here');
  assert.equal(reason('0'), 'zero');
  assert.equal(reason('0.00'), 'zero');
  assert.equal(reason('5', { min: '100' }), 'below_min');
  assert.equal(reason('100000000', { max: '1000' }), 'above_max');
  assert.equal(reason('9'.repeat(40)), 'not_a_number', 'a 40-digit URL is not a sponsorship');
});

test('an unreadable page bound blocks submission', () => {
  assert.equal(normalizeAmount('50', { ...usd, min: '100' }).ok, false);
  assert.equal(normalizeAmount('50', { ...usd, min: 'lots' }).ok, false);
  assert.equal(normalizeAmount('0.5', { ...usd, min: 'lots' }).ok, false);
});

// ── the deep link ──────────────────────────────────────────────────────────────────────────────

test('a shared link prefills the field', () => {
  assert.equal(readPrefillAmount('?amount=500', 'amount', usd), '500');
  assert.equal(readPrefillAmount('amount=500', 'amount', usd), '500', 'with or without the leading ?');
  assert.equal(readPrefillAmount('?give=300', 'give', usd), '300', 'the parameter name is the page\'s choice');
});

test('a link that carries nonsense prefills NOTHING — it is never clamped into a number', () => {
  for (const search of ['?amount=abc', '?amount=-5', '?amount=0', '?amount=<script>', '?amount=' + '9'.repeat(40)]) {
    assert.equal(readPrefillAmount(search, 'amount', usd), null, `${search} should not prefill`);
  }
  assert.equal(readPrefillAmount('?amount=99999999', 'amount', { ...usd, max: '1000' }), null,
    'over the ceiling is not silently turned into the ceiling — nobody chose that figure');
  assert.equal(readPrefillAmount('?nothing=1', 'amount', usd), null);
});

test('presets are the owner\'s list, in the owner\'s order, minus what cannot be read', () => {
  assert.deepEqual(parsePresets('100,300,500', usd), ['100', '300', '500']);
  assert.deepEqual(parsePresets('100, 300 ,abc,300,0', usd), ['100', '300'], 'junk and duplicates drop out');
  assert.deepEqual(parsePresets('', usd), []);
  assert.deepEqual(parsePresets(null, usd), []);
});

// ── the wire ───────────────────────────────────────────────────────────────────────────────────

test('the request body is the shape the backend baton reads', () => {
  const body = buildSponsorRequest({
    guildId: 'g1', amount: '500', currency: 'TWD',
    redirectUrl: 'https://site.example/thanks?dc_sponsor=done', clientRequestRef: 'ref-1',
  });
  assert.deepEqual(body, {
    guild_id: 'g1',
    amount: '500',
    currency: 'TWD',
    redirect_url: 'https://site.example/thanks?dc_sponsor=done',
    client_request_ref: 'ref-1',
  });
  assert.equal(SPONSOR_PATH, '/api/v2/shop/sponsor');
});

test('the amount travels as a decimal string in MAJOR units, with its currency beside it', () => {
  const body = buildSponsorRequest({ guildId: 'g1', amount: '500', currency: 'TWD', clientRequestRef: 'r' });
  // The request carries major units even when the comparison uses minor units.
  assert.equal(body.amount, '500');
  assert.equal(typeof body.amount, 'string');
  assert.equal(body.currency, 'TWD');
  assert.equal('amount_minor' in body, false, 'the browser does not know the rail\'s exponent');
  assert.equal(JSON.parse(JSON.stringify(body)).redirect_url, undefined, 'an absent return URL is absent');
});

test('the idempotency token is stable per amount and distinct across amounts', () => {
  const refs = new Map();
  const first = requestRefFor(refs, '500');
  assert.equal(requestRefFor(refs, '500'), first, 'a retry asks for the SAME link');
  assert.notEqual(requestRefFor(refs, '1000'), first, 'a different amount is a different intent');
  assert.match(first, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
});

// ── configuration and markup ───────────────────────────────────────────────────────────────────

function container(attrs) {
  const doc = fakeDocument();
  const el = doc.createElement('div');
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return { doc, el };
}

test('config is read entirely from data-* attributes, with honest defaults', () => {
  const { el } = container({ 'data-guild-id': 'g1' });
  const cfg = readConfig(el);
  assert.equal(cfg.guildId, 'g1');
  assert.equal(cfg.currency, '',
    'the honest default for "which money" is none — no region\'s currency is invented');
  assert.equal(readConfig(container({ 'data-guild-id': 'g1', 'data-currency': 'EUR' }).el).currencyLabel,
    'EUR', 'no symbol table is invented for a currency code');
  assert.deepEqual(cfg.presets, []);
  assert.equal(cfg.amountParam, 'amount');
  assert.equal(cfg.apiBase, '',
    'the honest default for "where do I send the money" is nowhere — no origin is invented');
});

test('🔴 an origin is only ever the one the page named', () => {
  // The value that used to sit here — https://feelreef.com — is answered by nothing: the front
  // door names no /api/v2/shop route, and the backend the fallthrough reaches has no sponsor one.
  // A mount that cannot name its backend must not manufacture a plausible-looking address for it.
  const { el } = container({ 'data-guild-id': 'g1' });
  assert.equal(readConfig(el).apiBase, '');
  // CONTROL: the same reader DOES yield an origin when the page supplies one — without this, the
  // assertion above would also hold for a function that returned '' no matter what it was given.
  const named = container({ 'data-guild-id': 'g1', 'data-api-base': 'https://rsp.example' });
  assert.equal(readConfig(named.el).apiBase, 'https://rsp.example');
});

test('a trailing slash on the origin is typing, not a different backend', () => {
  // With no fallback left, this attribute is the only source of the origin, so a stray slash would
  // double itself into every request the site makes.
  const { el } = container({ 'data-guild-id': 'g1', 'data-api-base': '  https://rsp.example/  ' });
  assert.equal(readConfig(el).apiBase, 'https://rsp.example');
});

test('a page passes its own currency, presets, bounds, parameter name and copy', () => {
  const { el } = container({
    'data-guild-id': 'g1', 'data-currency': 'usd', 'data-currency-symbol': '$',
    'data-presets': '5,10,25', 'data-min': '5', 'data-max': '100',
    'data-amount-param': 'give', 'data-submit-label': '贊助',
  });
  const cfg = readConfig(el);
  assert.equal(cfg.currency, 'USD', 'the code is normalised, the visible symbol is not');
  assert.equal(cfg.currencyLabel, '$');
  assert.deepEqual(cfg.presets, ['5', '10', '25']);
  assert.equal(cfg.amountParam, 'give');
  assert.equal(cfg.labels.submit, '贊助');
  assert.equal(normalizeAmount('200', cfg.bounds).reason, 'above_max', 'the page\'s ceiling is in force');
});

test('the block renders an amount field — the thing a cta section cannot grow', () => {
  const { doc, el } = container({ 'data-guild-id': 'g1', 'data-currency': 'USD', 'data-presets': '100,300', 'data-title': 'Buy me a coffee' });
  const parts = renderSponsor(doc, readConfig(el));
  assert.equal(parts.input.tagName, 'INPUT');
  assert.equal(parts.input.getAttribute('type'), 'text');
  assert.equal(parts.input.getAttribute('inputmode'), 'decimal',
    'a number spinner rounds and steps behind your back, and this is money');
  assert.equal(parts.input.getAttribute('name'), 'amount');
  assert.equal(parts.presets.length, 2, 'suggested amounts are buttons, not prose');
  assert.equal(parts.presets[0].getAttribute('data-amount'), '100');
  assert.equal(parts.submit.getAttribute('type'), 'submit');
  assert.ok(parts.root.textContent.includes('Buy me a coffee'));
});

test('the field has a name a screen reader can read, and the status is announced', () => {
  const { doc, el } = container({ 'data-guild-id': 'g1', 'data-amount-label': '金額' });
  const parts = renderSponsor(doc, readConfig(el));
  const id = parts.input.getAttribute('id');
  const label = parts.root.find((n) => n.tagName === 'LABEL');
  assert.ok(id, 'the field has an id to point a label at');
  assert.equal(label.getAttribute('for'), id);
  assert.equal(label.textContent, '金額');
  assert.equal(parts.status.getAttribute('role'), 'status');
  assert.equal(parts.status.getAttribute('aria-live'), 'polite');
});

test('the owner\'s own strings can never become markup', () => {
  const { doc, el } = container({ 'data-guild-id': 'g1', 'data-title': '<img src=x onerror=alert(1)>' });
  const parts = renderSponsor(doc, readConfig(el));
  const title = parts.root.find((n) => n.className === 'dc-sponsor-title');
  // It is TEXT on a node, so there is no parse step for it to escape from.
  assert.equal(title.textContent, '<img src=x onerror=alert(1)>');
  assert.equal(title.children.length, 0);
});

test('two mounts on one page do not share a field id', () => {
  const { doc, el } = container({ 'data-guild-id': 'g1' });
  const a = renderSponsor(doc, readConfig(el));
  const b = renderSponsor(doc, readConfig(el));
  assert.notEqual(a.input.getAttribute('id'), b.input.getAttribute('id'));
});

test('missing precision and ambiguous or invalid page bounds cannot authorize an amount', () => {
  for (const exponent of [undefined, null, -1, 1, 5, NaN]) {
    assert.equal(normalizeAmount('5', { exponent }).ok, false);
  }
  for (const invalid of ['1,500', '1 23', '1\t234', '1.0000', '9'.repeat(33)]) {
    assert.equal(normalizeAmount('10', { exponent: 3, max: invalid }).ok, false, invalid);
    assert.equal(normalizeAmount('10', { exponent: 3, min: invalid }).ok, false, invalid);
  }
});

// tile#444: the shop copies are this lookup plus exactly one line, which refuses a code the runtime
// does not list before the table is read (square-shop/currency-table-copies.test.mjs pins that line
// in every copy). This lookup is only reached after currencyExponent's ISO List One check, so it
// keeps the bare table. Anything else that drifts (the lists, the default, the upper-casing) fails here.
test('the shared display lookup matches both standalone shop sources', async () => {
  const { currencyDigits } = await import('../shared/currency-digits.mjs');
  const { readFileSync } = await import('node:fs');
  const CHECK = "\tif (code && typeof Intl.supportedValuesOf === 'function' && Intl.supportedValuesOf('currency').indexOf(code) < 0) return null;";
  const shared = String(currencyDigits);
  const codeLine = "\tconst code = String(currency || '').toUpperCase();\n";
  assert.equal(shared.split(codeLine).length, 2, 'the shared lookup has one code line');
  const shopCopy = shared.replace(codeLine, codeLine + CHECK + '\n');
  for (const file of ['product-page-core.js', 'square-shop.js']) {
    const source = readFileSync(new URL('../square-shop/' + file, import.meta.url), 'utf8');
    assert.ok(source.includes(shopCopy), file);
  }
});
