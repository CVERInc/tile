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

test('an amount is canonicalised, not merely accepted', () => {
  assert.deepEqual(normalizeAmount('500'), { ok: true, amount: '500', hundredths: 50000 });
  assert.equal(normalizeAmount('  500  ').amount, '500', 'surrounding space is typing');
  assert.equal(normalizeAmount('1,000').amount, '1000', 'a thousands separator is typing');
  assert.equal(normalizeAmount('0500').amount, '500', 'leading zeros are not a different number');
  assert.equal(normalizeAmount('12.50').amount, '12.5');
  assert.equal(normalizeAmount('12.').amount, '12');
  // Sub-unit amounts need a page that allows them: the default floor is 1, because a 0.5 TWD
  // sponsorship is a typo everywhere it is not a card-testing bot.
  assert.equal(normalizeAmount('.5', { min: '0.01' }).amount, '0.5');
});

// tile#445 — the field is inputmode=decimal, so many keyboards offer "," as the decimal key. Every
// comma used to be stripped as a thousands separator, and "5,50" asked the visitor to pay 550.
test('🔴 tile#445: a decimal comma is a decimal point, not a thousands separator', () => {
  const amount = (raw, opts) => normalizeAmount(raw, opts).amount;
  assert.equal(amount('5,50'), '5.5', 'five and a half, not five hundred and fifty');
  assert.equal(amount('12,5'), '12.5');
  assert.equal(amount('1 234,56'), '1234.56', 'space-grouped thousands with a decimal comma');
  assert.equal(amount('1\u00a0234,56'), '1234.56', 'a no-break space groups like a space');
  assert.equal(amount('12,'), '12', 'a trailing decimal comma, like "12."');
  assert.equal(normalizeAmount('0,99').reason, 'below_min', 'not 99: under the default floor of 1');
  assert.equal(amount('0,99', { min: '0.01' }), '0.99');
  // Real digit groups are still thousands separators.
  assert.equal(amount('1,000'), '1000');
  assert.equal(amount('1,234,567', { max: '9999999' }), '1234567');
  assert.equal(amount('1,234.5'), '1234.5');
  assert.equal(amount('1,00,000'), '100000', 'lakh grouping');
  // A comma that fits neither reading is refused, never guessed at.
  const reason = (raw) => normalizeAmount(raw).reason;
  assert.equal(reason('1,23,4'), 'not_a_number');
  assert.equal(reason('1.234,56'), 'not_a_number', 'dot-grouped thousands are not read');
  assert.equal(reason('5,5,5'), 'not_a_number');
  assert.equal(reason('1,2345'), 'not_a_number');
  assert.equal(reason(','), 'not_a_number');
  // No locale groups thousands after a leading zero: "0,500" is not five hundred.
  for (const raw of ['0,500', '0,001', '0,999', '00,500', '0,00,500', '01,234']) {
    assert.equal(reason(raw), 'not_a_number', raw);
  }
  assert.equal(readPrefillAmount('?amount=0,500'), null);
  // The prefill link is read by the same function.
  assert.equal(readPrefillAmount('?amount=5,50'), '5.5');
  assert.equal(readPrefillAmount('?amount=1,23,4'), null);
});

test('🔴 tile#445: a bound is read with the same comma rules as the amount', () => {
  const ok = (raw, opts) => normalizeAmount(raw, opts).ok;
  // min "5,50" is five and a half: 5.49 is under it, 5.50 is not.
  assert.equal(ok('5.49', { min: '5,50' }), false);
  assert.equal(ok('5.50', { min: '5,50' }), true);
  // max "10,50" is ten and a half, not 1050.
  assert.equal(ok('10.50', { max: '10,50' }), true);
  assert.equal(ok('10.51', { max: '10,50' }), false);
  // min "1,000" is a thousand.
  assert.equal(ok('999', { min: '1,000' }), false);
  assert.equal(ok('1000', { min: '1,000' }), true);
  // An unreadable bound falls back to the default min (1), not to "no min".
  assert.equal(ok('0.5', { min: '1,23,4' }), false);
  assert.equal(ok('2', { min: '1,23,4' }), true);
  assert.equal(ok('0.5', { min: '0,500' }), false, 'a leading-zero group is unreadable here too');
});

test('the comparison is exact where a float would not be', () => {
  // 0.1 * 100 is 10.000000000000002 in binary floating point. This one is not.
  const cents = { min: '0.01' };
  assert.equal(normalizeAmount('0.1', cents).hundredths, 10);
  assert.equal(normalizeAmount('0.07', cents).hundredths, 7);
  assert.equal(normalizeAmount('999999.99').hundredths, 99999999);
});

test('what is not an amount says WHY it is not', () => {
  const reason = (raw, opts) => normalizeAmount(raw, opts).reason;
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

test('bounds are read from the page, and an unreadable bound falls back rather than off', () => {
  assert.equal(normalizeAmount('50', { min: '100' }).ok, false);
  assert.equal(normalizeAmount('50', { min: 'lots' }).ok, true, 'a broken min uses the default, not "no min"');
  assert.equal(normalizeAmount('0.5', { min: 'lots' }).ok, false, 'and the default min (1) still applies');
});

// ── the deep link ──────────────────────────────────────────────────────────────────────────────

test('a shared link prefills the field', () => {
  assert.equal(readPrefillAmount('?amount=500', 'amount'), '500');
  assert.equal(readPrefillAmount('amount=500', 'amount'), '500', 'with or without the leading ?');
  assert.equal(readPrefillAmount('?give=300', 'give'), '300', 'the parameter name is the page\'s choice');
});

test('a link that carries nonsense prefills NOTHING — it is never clamped into a number', () => {
  for (const search of ['?amount=abc', '?amount=-5', '?amount=0', '?amount=<script>', '?amount=' + '9'.repeat(40)]) {
    assert.equal(readPrefillAmount(search, 'amount'), null, `${search} should not prefill`);
  }
  assert.equal(readPrefillAmount('?amount=99999999', 'amount', { max: '1000' }), null,
    'over the ceiling is not silently turned into the ceiling — nobody chose that figure');
  assert.equal(readPrefillAmount('?nothing=1', 'amount'), null);
});

test('presets are the owner\'s list, in the owner\'s order, minus what cannot be read', () => {
  assert.deepEqual(parsePresets('100,300,500'), ['100', '300', '500']);
  assert.deepEqual(parsePresets('100, 300 ,abc,300,0'), ['100', '300'], 'junk and duplicates drop out');
  assert.deepEqual(parsePresets(''), []);
  assert.deepEqual(parsePresets(null), []);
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
  // 🔴 The guard is against a browser-side ×100. TWD has no minor unit, so a coral that "helpfully"
  // sent 50000 would be asking for a hundred times the money on every zero-decimal currency.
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
  const { doc, el } = container({ 'data-guild-id': 'g1', 'data-presets': '100,300', 'data-title': 'Buy me a coffee' });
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
