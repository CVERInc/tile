// The report door, reef.cards/report. run: node --test card-report.test.mjs
//
// Three promises: the door is on reef.cards and nowhere else; it leads to the platform's form with the
// address of the Cards and nothing else of the request; and this Worker sends nothing itself.
import assert from 'node:assert/strict';
import test from 'node:test';
import worker from './card-worker.mjs';
import * as R from './card-report.mjs';

const ON = { CARD_CANONICAL_HOST: 'reef.cards' };
const FILE = ['---', 'title: Test Cards', '---', '', '## grid', '', '- [ ] %% card: text %% hello', ''].join('\n');
const SEED = { t: FILE, feelreef: FILE, inkb: FILE, 'vanity:card.example': 'inkb' };
const store = () => {
  const kv = new Map(Object.entries(SEED));
  return { kv, get: async (k) => (kv.has(k) ? kv.get(k) : null), async getWithMetadata(k) { return { value: await this.get(k), metadata: null }; }, put: async (k, v) => { kv.set(k, v); } };
};
const envOn = (extra = {}) => ({ PREVIEW: 'false', CARDS: store(), ...ON, ...extra });

const FORM = 'https://feelreef.com/report?about=suspicious';
const withReported = (address) => `${FORM}&reported=${encodeURIComponent(address)}`;

/** One request, with every outbound fetch and console line of the Worker counted: both must stay at zero. */
async function ask(url, init = {}, env = envOn()) {
  const out = [];
  const real = { fetch: globalThis.fetch };
  globalThis.fetch = async (input) => { out.push(`fetch ${String(input?.url ?? input)}`); return new Response('{}'); };
  for (const k of ['log', 'info', 'warn', 'error']) { real[k] = console[k]; console[k] = (...a) => { out.push(`${k} ${a.join(' ')}`); }; }
  const before = [...env.CARDS.kv];
  try {
    const res = await worker.fetch(new Request(url, init), env);
    assert.deepEqual(out, [], `${url}: the Worker sent or logged something`);
    assert.deepEqual([...env.CARDS.kv], before, `${url}: the Worker stored something`);
    return res;
  } finally {
    globalThis.fetch = real.fetch;
    for (const k of ['log', 'info', 'warn', 'error']) console[k] = real[k];
  }
}
/** the whole answer: status, every header, an empty body */
async function leadsTo(res, location, label) {
  assert.equal(res.status, 303, label);
  assert.deepEqual([...res.headers], [['cache-control', 'no-store'], ['location', location]], label);
  assert.equal(await res.text(), '', label);
}
const query = (name, value) => `https://reef.cards/report?${name}=${encodeURIComponent(value)}`;

// ── where it leads ───────────────────────────────────────────────────────────────────────────────

test('known Cards: 303 to the platform\'s form with their public https address, GET and HEAD alike', async () => {
  for (const [url, address] of [
    ['https://reef.cards/report?handle=t', 'https://reef.cards/t'],
    ['https://reef.cards/report?handle=Inkb', 'https://reef.cards/inkb'],
    ['https://reef.cards/report/?handle=t', 'https://reef.cards/t'],
    // the handle wins over an address, as it always did
    ['https://reef.cards/report?card=https%3A%2F%2Freef.cards%2Finkb&handle=t', 'https://reef.cards/t'],
    [query('card', 'https://reef.cards/t'), 'https://reef.cards/t'],
    [query('card', 'reef.cards/t'), 'https://reef.cards/t'],
    [query('card', 'https://reef.cards/'), 'https://reef.cards/'],
    [query('card', 'https://card.feelreef.com/t'), 'https://card.feelreef.com/t'],
    [query('card', 'https://feelreef.com/inkb'), 'https://feelreef.com/inkb'],
    [query('card', 'https://card.example/'), 'https://card.example/'],
    // the public address is the https one
    [query('card', 'http://reef.cards:8080/t'), 'https://reef.cards/t'],
  ]) {
    for (const method of ['GET', 'HEAD']) await leadsTo(await ask(url, { method }), withReported(address), `${method} ${url}`);
  }
});

test('no Cards named: the form without `reported`', async () => {
  for (const url of ['https://reef.cards/report', 'https://reef.cards/report/', 'https://reef.cards/report?handle=', 'https://reef.cards/report?card=', 'https://reef.cards/report?sent=1&lang=ja']) {
    for (const method of ['GET', 'HEAD']) await leadsTo(await ask(url, { method }), FORM, `${method} ${url}`);
  }
});

test('an address on another host is left out', async () => {
  for (const address of [
    'https://evil.example/t', 'https://unbound.example/', 'https://reef.cards.evil.example/t', 'https://reef.cards@evil.example/t',
    // the platform's own pages are no Cards
    'https://feelreef.com/pricing', 'https://feelreef.com/a/b',
  ]) await leadsTo(await ask(query('card', address)), FORM, address);
});

test('a malformed address or handle is left out', async () => {
  for (const url of [
    'https://reef.cards/report?card=%E0%A4%A', 'https://reef.cards/report?card=%', 'https://reef.cards/report?card=https%3A%2F%2Freef.cards%2F%zz',
    'https://reef.cards/report?card=https%3A%2F%2Freef.cards%2Ft%FF', 'https://reef.cards/report?handle=%FF', 'https://reef.cards/report?handle=..%2Fx',
    query('card', 'javascript:alert(1)'), query('card', 'ftp://reef.cards/t'), query('card', 'https://reef.cards/t\nBcc: x'), query('card', 'https://reef.cards/t\u0000'),
    query('card', 'localhost'), query('card', '"><script>alert(1)</script>'),
    // credentials, built through URL so that no line here holds an e-mail shape
    query('card', Object.assign(new URL('https://reef.cards/t'), { username: 'u', password: 'p' }).href),
  ]) await leadsTo(await ask(url), FORM, url);
});

test('an over-long address or handle is left out, and the longest accepted one is not', async () => {
  const at = (n) => `https://card.example/${'a'.repeat(n - 'https://card.example/'.length)}`;
  await leadsTo(await ask(query('card', at(R.REPORT_MAX_CARD_CHARS))), withReported(at(R.REPORT_MAX_CARD_CHARS)), 'at the ceiling');
  await leadsTo(await ask(query('card', at(R.REPORT_MAX_CARD_CHARS + 1))), FORM, 'one over');
  // under the ceiling as sent, over it once percent-encoded
  await leadsTo(await ask(query('card', `https://card.example/${'é'.repeat(200)}`)), FORM, 'over once normalised');
  await leadsTo(await ask(query('card', at(10000))), FORM, 'very long');
  // over it as sent, though the parser would shorten it to a known address
  await leadsTo(await ask(query('card', `https://reef.cards/${'a/../'.repeat(200)}t`)), FORM, 'over as sent');
  await leadsTo(await ask(query('handle', 'a'.repeat(64))), FORM, 'a handle one over its grammar');
});

test('nothing else of the request is passed on: not its other fields, not the address\'s query, not a header', async () => {
  const headers = { referer: 'https://reef.cards/inkb', cookie: 'a=b', 'accept-language': 'ja', 'cf-connecting-ip': '203.0.113.7' };
  await leadsTo(await ask('https://reef.cards/report?about=other&reported=https%3A%2F%2Freef.cards%2Finkb&lang=ja&email=me', { headers }), FORM, 'other fields');
  await leadsTo(await ask(query('card', 'https://reef.cards/t?utm_source=qr#x'), { headers }), withReported('https://reef.cards/t'), 'the address alone');
});

test('a store that fails leaves the address out; the visitor still gets the form', async () => {
  const env = envOn();
  env.CARDS.get = async () => { throw new Error('store'); };
  await leadsTo(await ask(query('card', 'https://card.example/'), {}, env), FORM);
});

test('the platform\'s origin is the deployment\'s when it names one, and the constant otherwise', async () => {
  const at = async (v) => (await ask('https://reef.cards/report?handle=t', {}, envOn({ INBOX_PLATFORM_ORIGIN: v }))).headers.get('location');
  assert.equal(await at('https://platform-staging.example/'), 'https://platform-staging.example/report?about=suspicious&reported=https%3A%2F%2Freef.cards%2Ft');
  for (const v of [undefined, '', 'http://platform-staging.example', 'nonsense']) assert.equal(await at(v), withReported('https://reef.cards/t'), String(v));
});

// ── a page opened before the form moved ──────────────────────────────────────────────────────────

test('POST: 303 to the form; what was typed is not in the address, not sent, not stored, not logged', async () => {
  const body = 'card=https%3A%2F%2Freef.cards%2Ft&reason=other&email=typed&_hp=&lang=ja';
  const type = { 'content-type': 'application/x-www-form-urlencoded' };
  for (const [label, headers, sent] of [
    ['the old page', { ...type, origin: 'https://reef.cards' }, body],
    // that page was served with `Referrer-Policy: no-referrer`, under which a browser posts `Origin: null`
    ['the old page, as a browser sends it', { ...type, origin: 'null' }, body],
    ['a long body', type, `${body}&pad=${'x'.repeat(5000)}`],
    ['another type', { 'content-type': 'text/plain' }, 'x'],
  ]) await leadsTo(await ask('https://reef.cards/report', { method: 'POST', headers, body: sent }), FORM, label);
  await leadsTo(await ask('https://reef.cards/report?handle=t', { method: 'POST', headers: type, body }), withReported('https://reef.cards/t'), 'an address that already names the Cards');
});

test('other methods are refused', async () => {
  const res = await ask('https://reef.cards/report', { method: 'PUT', body: 'x' });
  assert.equal(res.status, 405);
  assert.equal(res.headers.get('allow'), 'GET, HEAD, POST');
});

// ── the door is on reef.cards only ───────────────────────────────────────────────────────────────

test('every other host answers /report as it did before', async () => {
  const off = { PREVIEW: 'false', CARDS: store() };
  for (const [url, env, status] of [
    // the switch off: reef.cards is dark, and on the old host `report` is a handle nobody has
    ['https://reef.cards/report', off, 404], ['https://reef.cards/report', { ...off, CARD_CANONICAL_HOST: 'evil.example' }, 404],
    ['https://card.feelreef.com/report', off, 404],
    // a person's own domain, and a dev host that routes by path
    ['https://card.example/report', envOn(), 404], ['http://localhost:8787/report', envOn(), 404],
  ]) for (const method of ['GET', 'POST']) {
    const res = await ask(url, { method }, env);
    assert.equal(res.status, status, `${method} ${url}`);
    assert.equal(res.headers.get('location'), null, `${method} ${url}`);
  }
  // the old host, switch on: a GET moves to reef.cards like any path, query kept
  const moved = await ask('https://card.feelreef.com/report?handle=t');
  assert.equal(moved.status, 301);
  assert.equal(moved.headers.get('location'), 'https://reef.cards/report?handle=t');
});

test('Cards on a person\'s own domain carry no report link', async () => {
  const res = await ask('https://card.example/');
  assert.equal(res.status, 200);
  assert.doesNotMatch(await res.text(), /\/report\b/);
});

test('reportHref: the address of the door for a handle or an address', () => {
  assert.equal(R.reportHref(), 'https://reef.cards/report');
  assert.equal(R.reportHref({ handle: 'T' }), 'https://reef.cards/report?handle=t');
  assert.equal(R.reportHref({ card: 'https://card.example/' }), 'https://reef.cards/report?card=https%3A%2F%2Fcard.example%2F');
});
