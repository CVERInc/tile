import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

// A signed-in member sees, under the catalogue price, what the button they would press charges.
// The page is the public one: the line is added in the browser from /api/me, follows the payment
// choice, and is absent wherever that press would be refused or the answer is missing or odd.

const here = path.dirname(fileURLToPath(import.meta.url));
const emitter = path.join(here, 'emit-shop-function.mjs');
const temp = mkdtempSync(path.join(os.tmpdir(), 'native-member-price-'));
const contract = path.join(temp, 'site-api-transport.contract.json');
writeFileSync(contract, JSON.stringify({
  bindingName: 'RSP',
  checkoutResult: { path: '/checkout/success', method: 'GET', orderParam: 'order_id', outcomePath: '/api/v2/shop/checkout/outcome' },
  forward: [{ match: 'prefix', value: '/api/', methods: ['GET', 'POST'] }, { match: 'exact', value: '/checkout/success', methods: ['GET'] }],
  verdictEndpoint: { version: 2, path: '/seam/site-verdict-v2', param: 'path' },
  onBindingMissing: { status: 503, cacheControl: 'private, no-store' },
}));

const SHELLS = {
  'en-US': '<!doctype html><html lang="en"><head><title>Donor</title></head><body><main>GRID</main></body></html>',
  'zh-TW': '<!doctype html><html lang="zh-Hant"><head><title>Donor</title></head><body><main>GRID</main></body></html>',
  'ja-JP': '<!doctype html><html lang="ja-JP"><head><title>Donor</title></head><body><main>GRID</main></body></html>',
  'zh-CN': '<!doctype html><html lang="zh-Hans"><head><title>Donor</title></head><body><main>GRID</main></body></html>',
};

let emitted = null;
async function worker() {
  if (emitted) return emitted;
  const out = path.join(temp, 'worker.mjs');
  execFileSync('node', [emitter, '--api-contract', contract, '--site-id', 'site-members', '--storefronts', JSON.stringify([{ path: '/shop', source: 'native' }]), '--api', 'https://api.example', '--out', out], { stdio: 'pipe' });
  emitted = await import(`${pathToFileURL(out).href}?${Date.now()}`);
  return emitted;
}
function item(slug, sku, commerce = {}, copy = {}) {
  return {
    slug,
    copy: { name: `Item ${slug}`, description_html: '<p>Copy</p>', media: [], requires_shipping: false, ...copy },
    commerce: { sku, product_id: `p-${sku}`, variant_id: `v-${sku}`, currency: 'TWD', unit_price: 15000, tracked: false, status: 'IN_STOCK', ...commerce },
  };
}
// A product that ships, in TWD: the in-page ECPay checkout page.
const shipping = (commerce = {}) => item('bowl', 'bowl-sku', commerce, { requires_shipping: true });
async function render(pathname, body, shell = SHELLS['en-US']) {
  const mod = await worker();
  const response = await mod.default.fetch(new Request(`https://site.example${pathname}`), {
    ASSETS: { fetch: async () => new Response(shell) },
    RSP: { fetch: async () => Response.json({ ok: true, source: 'native', ...body }) },
  });
  return response.text();
}
const page = (it, extra = {}, shell) => render(`/shop/${it.slug}`, { item: it, ...extra }, shell);
const grid = (items, extra = {}, shell) => render('/shop', { items, ...extra }, shell);

const SCRIPT = /<script>(try\{\(function nativeMemberPriceClient[\s\S]*?)<\/script>/;
const scriptOf = (html) => { const m = html.match(SCRIPT); return m ? m[1] : null; };

// ─── a just-enough browser: the emitted markup parsed into a small tree ───────
const VOID = new Set(['img', 'input', 'br', 'meta', 'link', 'hr']);
const decode = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
class El {
  constructor(tag, attrs = {}) {
    this.tag = tag; this.attrs = attrs; this.style = {}; this.children = []; this.parentNode = null; this.watchers = [];
    this.checked = 'checked' in attrs;
  }
  get className() { return this.attrs.class || ''; }
  set className(v) { this.attrs.class = v; }
  get type() { return this.attrs.type || ''; }
  get name() { return this.attrs.name || ''; }
  get value() { return this.attrs.value === undefined ? '' : this.attrs.value; }
  get hidden() { return 'hidden' in this.attrs; }
  set hidden(v) { if (v) this.attrs.hidden = ''; else delete this.attrs.hidden; for (const w of this.watchers) w(); }
  get textContent() { return this.children.map((c) => (c.tag === '#text' ? c.text : c.textContent)).join(''); }
  set textContent(v) { this.children = [{ tag: '#text', text: String(v), parentNode: this }]; }
  insertBefore(n, ref) {
    if (n.parentNode) n.parentNode.removeChild(n);
    n.parentNode = this;
    const i = ref ? this.children.indexOf(ref) : -1;
    if (i < 0) this.children.push(n); else this.children.splice(i, 0, n);
    return n;
  }
  appendChild(n) { return this.insertBefore(n, null); }
  removeChild(n) { const i = this.children.indexOf(n); if (i >= 0) this.children.splice(i, 1); n.parentNode = null; return n; }
  get nextSibling() { const s = this.parentNode ? this.parentNode.children : []; return s[s.indexOf(this) + 1] || null; }
  all() { const out = []; for (const c of this.children) if (c.tag !== '#text') out.push(c, ...c.all()); return out; }
  querySelectorAll(sel) {
    if (sel[0] === '.') return this.all().filter((e) => e.className.split(/\s+/).includes(sel.slice(1)));
    return this.all().filter((e) => e.tag === sel);
  }
  querySelector(sel) {
    if (sel === 'h1 ~ p, h2 ~ p') {
      return this.all().find((e) => e.tag === 'p' && e.parentNode && e.parentNode.children.slice(0, e.parentNode.children.indexOf(e)).some((x) => x.tag === 'h1' || x.tag === 'h2')) || null;
    }
    return this.querySelectorAll(sel)[0] || null;
  }
}
function parse(html) {
  const root = new El('#root');
  let cur = root;
  const re = /<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script>|<![^>]*>|<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|([^<]+)/g;
  for (const m of html.matchAll(re)) {
    if (m[4] !== undefined) { cur.children.push({ tag: '#text', text: decode(m[4]), parentNode: cur }); continue; }
    if (!m[2]) continue;
    const tag = m[2].toLowerCase();
    if (m[1]) {
      for (let e = cur; e && e !== root; e = e.parentNode) if (e.tag === tag) { cur = e.parentNode; break; }
      continue;
    }
    const attrs = {};
    for (const a of m[3].matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:="([^"]*)"|='([^']*)')?/g)) attrs[a[1]] = decode(a[2] !== undefined ? a[2] : a[3] !== undefined ? a[3] : '');
    const el = new El(tag, attrs);
    cur.appendChild(el);
    if (!VOID.has(tag) && !m[3].endsWith('/')) cur = el;
  }
  return root;
}

// The formatter may put a no-break space between the code and the number; the tests read it as a space.
const plain = (t) => t.replace(/\u00a0/g, ' ');
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); };
const reply = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status });

// Runs the page's member-price script against the page's own markup. Each read is answered by
// `serve`: `me`, `rails` (availability) and `methods` (delivery options) are an answer
// {status, body}, a function of (url) returning one (or a promise of one), or an Error to reject with.
async function open(html, serve = {}, format = null) {
  const root = parse(html);
  const listeners = {};
  const document = {
    querySelectorAll: (s) => root.querySelectorAll(s),
    addEventListener: (t, h) => { (listeners[t] = listeners[t] || []).push(h); },
    createElement: (tag) => new El(tag),
    documentElement: { lang: '' },
  };
  const windowListeners = {};
  const window = { addEventListener: (t, h) => { (windowListeners[t] = windowListeners[t] || []).push(h); } };
  const calls = [];
  const fetch = async (url, init = {}) => {
    const u = String(url);
    calls.push({ url: u, init });
    const which = u.startsWith('/api/me') ? 'me' : u.startsWith('/api/checkout/availability') ? 'rails' : u.startsWith('/api/v2/ecpay/logistics/delivery-options') ? 'methods' : null;
    let answer = which ? serve[which] : null;
    if (typeof answer === 'function') answer = await answer(u);
    if (answer instanceof Error) throw answer;
    if (!answer) answer = { status: 500 };
    return reply(answer.status, answer.body);
  };
  class MutationObserver {
    constructor(cb) { this.cb = cb; }
    observe(el) { el.watchers.push(() => this.cb()); }
  }
  let source = scriptOf(html);
  assert.ok(source, 'the member-price script is on the page');
  // The browser's own formatter in place of the page's.
  if (format) source = source.slice(0, source.indexOf(',function formatMoney(')) + ',' + format + ')}catch(e){}';
  new Function('document', 'fetch', 'MutationObserver', 'window', source)(document, fetch, MutationObserver, window);
  await settle();
  const cards = () => { const c = root.querySelectorAll('.st-native-card'); return c.length ? c : root.querySelectorAll('.st-native-detail'); };
  const ui = {
    root, calls, cards, listeners, windowListeners, serve,
    async pageshow(persisted) { for (const h of windowListeners.pageshow || []) h({ persisted }); await settle(); },
    callsTo: (prefix) => calls.filter((c) => c.url.startsWith(prefix)),
    lines: () => root.querySelectorAll('.st-native-member-price').map((e) => plain(e.textContent)),
    lineOf: (i) => { const l = cards()[i].querySelectorAll('.st-native-member-price'); assert.ok(l.length <= 1, 'at most one line per item'); return l.length ? plain(l[0].textContent) : null; },
    async choose(value, i = 0) {
      const radios = cards()[i].querySelectorAll('input').filter((r) => r.type === 'radio');
      for (const r of radios) r.checked = r.value === value;
      const target = radios.find((r) => r.value === value);
      for (const h of listeners.change || []) h({ target });
      await settle();
    },
    async openSheet() { root.querySelector('.dc-native-buy').hidden = true; await settle(); },
    async closeSheet() { root.querySelector('.dc-native-buy').hidden = false; await settle(); },
  };
  return ui;
}
const me = (member_prices, extra = {}) => ({ status: 200, body: { logged_in: true, ...(member_prices ? { member_prices } : {}), ...extra } });
const rails = (list) => ({ status: 200, body: { checkout_available: true, checkout_rails: list } });
const CVS = { sub_type: 'UNIMARTC2C', logistics_type: 'CVS', fee_minor: 6000, free_threshold_minor: null, cod_available: true };
const methods = (list) => ({ status: 200, body: { ok: true, currency: 'TWD', options: list } });

// ─── the page ─────────────────────────────────────────────────────────────────

test('a page with a Buy that can be pressed carries one script after the others, with no viewer in it', async () => {
  const html = await page(item('tee', 'tee-sku'));
  assert.equal(html.match(/nativeMemberPriceClient/g).length, 1);
  assert.ok(html.indexOf('nativeMemberPriceClient') > html.lastIndexOf('data-native-sku'), 'after the checkout script');
  const source = scriptOf(html);
  for (const banned of ['data-native-sku', 'data-native-rail', 'data-native-ecpay', 'radios', 'picked']) assert.ok(!source.includes(banned), banned);
  assert.ok(!/member_prices":\{/.test(html), 'no answer is rendered');
  assert.equal(scriptOf(await page(item('tee', 'tee-sku'))), source, 'the same bytes for everyone');
});

test('a page with nothing to press carries no script: sold out, no SKU, refused currency, live preview, no price', async () => {
  for (const [it, extra] of [
    [item('a', 'a', { status: 'OUT_OF_STOCK' }), {}],
    [item('a', 'a', { tracked: true, available: 0 }), {}],
    [item('a', 'a', { rail_refused: 'currency' }), {}],
    [item('a', 'a'), { preview_checkout: 'live_refused' }],
    [item('a', 'a', { unit_price: null }), {}],
    [item('a', 'a', { unit_price: 0 }), {}],
    [item('a', 'a', { currency: '' }), {}],
  ]) assert.doesNotMatch(await page(it, extra), /nativeMemberPriceClient/, JSON.stringify([it.commerce, extra]));
  assert.doesNotMatch(await grid([item('a', 'a', { status: 'OUT_OF_STOCK' }), item('b', 'b', { rail_refused: 'currency' })]), /nativeMemberPriceClient/);
  assert.doesNotMatch(await grid([]), /nativeMemberPriceClient/);
  assert.match(await page(item('a', 'a'), { preview_checkout: 'test' }), /nativeMemberPriceClient/);
});

test('the item list names only items whose Buy can be pressed, in card order', async () => {
  const html = await grid([item('a', 'a', { status: 'OUT_OF_STOCK' }), item('b', 'b'), item('c', 'c', { rail_refused: 'currency' })]);
  const data = scriptOf(html).match(/\)\((\{"word"[\s\S]*?\}),function formatMoney/)[1];
  assert.deepEqual(JSON.parse(data).items, [null, { s: 'b', m: 15000, c: 'TWD', r: '', e: 0, k: 0 }, null]);
});

test('a SKU that closes the script tag cannot leave it', async () => {
  const html = await page(item('tee', '</script><b>'));
  assert.equal(scriptOf(html).includes('</script'), false);
  assert.match(html, /\\u003c\/script>/);
});

// ─── the line ─────────────────────────────────────────────────────────────────

test('the grid prints the line under the price of each card that has an amount, and only there', async () => {
  const ui = await open(await grid([item('a', 'a'), item('b', 'b'), item('c', 'c')]), { me: me({ a: { cart: 13500, cart_ecpay: 13500, cart_square: 13500 }, c: { cart: 14000, cart_ecpay: 14000, cart_square: 14000 } }) });
  assert.equal(ui.lineOf(0), 'Member price TWD 135.00');
  assert.equal(ui.lineOf(1), null);
  assert.equal(ui.lineOf(2), 'Member price TWD 140.00');
  const card = ui.cards()[0];
  const price = card.querySelectorAll('p')[0];
  assert.equal(plain(price.children[0].text), 'TWD 150.00');
  const line = price.children[price.children.length - 1];
  assert.equal(line.className, 'st-native-member-price');
  assert.equal(line.tag, 'span');
  assert.equal(line.style.display, 'block');
  assert.equal(price.querySelectorAll('.st-native-member-price').length, 1, 'inside the price paragraph');
});

test('a plain product page prints the line; /api/me is read once, named and uncached', async () => {
  const ui = await open(await page(item('tee', 'tee-sku')), { me: me({ 'tee-sku': { cart: 13500, cart_ecpay: 13500, cart_square: 13500 } }) });
  assert.equal(ui.lineOf(0), 'Member price TWD 135.00');
  const reads = ui.callsTo('/api/me');
  assert.equal(reads.length, 1);
  assert.equal(reads[0].url, '/api/me?price_sku=tee-sku&price_sheet=1');
  assert.equal(reads[0].init.credentials, 'same-origin');
  assert.equal(reads[0].init.cache, 'no-store');
  assert.equal(ui.calls.length, 1, 'three equal cart amounts need no other read');
  assert.equal(ui.listeners.change, undefined, 'no payment choice, nothing to follow');
});

test('the line reads in each locale and the amount is the page formatter\'s', async () => {
  const answer = { me: me({ 'tee-sku': { cart: 13500, cart_ecpay: 13500, cart_square: 13500 } }) };
  const before = { 'zh-TW': 'TWD 150.00', 'en-US': 'TWD 150.00', 'ja-JP': 'TWD 150.00', 'zh-CN': 'NT$150.00' };
  const after = { 'zh-TW': '會員價 TWD 135.00', 'zh-CN': '会员价 NT$135.00', 'en-US': 'Member price TWD 135.00', 'ja-JP': '会員価格 TWD 135.00' };
  for (const locale of Object.keys(after)) {
    const ui = await open(await page(item('tee', 'tee-sku'), {}, SHELLS[locale]), answer);
    assert.equal(plain(ui.cards()[0].querySelectorAll('p').find((p) => p.children[0] && p.children[0].tag === '#text' && plain(p.children[0].text) === before[locale]).children[0].text), before[locale], locale);
    assert.equal(ui.lineOf(0), after[locale], locale);
    const ug = await open(await grid([item('tee', 'tee-sku')], {}, SHELLS[locale]), answer);
    assert.equal(ug.lineOf(0), after[locale], `${locale} grid`);
  }
});

test('no line for a guest, a member without a price, an old answer, a failed read or a bad answer', async () => {
  const html = await page(item('tee', 'tee-sku'));
  for (const serve of [
    { me: me(null, { logged_in: true }) },
    { me: { status: 200, body: { logged_in: false } } },
    { me: me({}) },
    { me: me({ other: { cart: 13500 } }) },
    { me: me({ 'tee-sku': {} }) },
    { me: me({ 'tee-sku': null }) },
    { me: me({ 'tee-sku': 13500 }) },
    { me: me([{ cart: 13500 }]) },
    { me: me('x') },
    { me: { status: 200, body: null } },
    { me: { status: 200, body: [] } },
    { me: { status: 401 } },
    { me: { status: 500 } },
    { me: new Error('offline') },
    {},
  ]) {
    const ui = await open(html, serve);
    assert.equal(ui.lineOf(0), null, JSON.stringify(serve));
    assert.equal(ui.calls.length, 1, 'no other read');
  }
});

test('an answer that is not an integer above 0 and below the catalogue price is ignored', async () => {
  for (const bad of [15000, 15001, 20000, 0, -1, 135.5, '13500', null, true, [], {}, 1e300, Number.MAX_SAFE_INTEGER + 2]) {
    const ui = await open(await page(item('tee', 'tee-sku')), { me: me({ 'tee-sku': { cart: bad, cart_ecpay: bad, cart_square: bad } }) });
    assert.equal(ui.lineOf(0), null, JSON.stringify(bad));
  }
  const ui = await open(await page(item('tee', 'tee-sku')), { me: me({ 'tee-sku': { cart: 14999, cart_ecpay: 14999, cart_square: 14999 } }) });
  assert.equal(ui.lineOf(0), 'Member price TWD 149.99');
});

test('a read that never answers leaves the page as it is', async () => {
  const html = await page(item('tee', 'tee-sku'));
  const ui = await open(html, { me: () => new Promise(() => {}) });
  assert.equal(ui.lineOf(0), null);
});

// ─── which button, which amount ───────────────────────────────────────────────

test('a button that names a method takes that method\'s amount', async () => {
  const prices = { 'tee-sku': { cart: 13000, cart_ecpay: 13100, cart_square: 13200 } };
  for (const [rail, text] of [['stripe', '130.00'], ['square', '132.00'], ['ecpay', '131.00'], ['other', '130.00']]) {
    const ui = await open(await page(item('tee', 'tee-sku', { checkout_rail: rail })), { me: me(prices), rails: rails(['square']) });
    assert.equal(ui.lineOf(0), `Member price TWD ${text}`, rail);
    assert.equal(ui.callsTo('/api/checkout/availability').length, 0, 'a named method needs no availability read');
  }
  const ui = await open(await page(item('tee', 'tee-sku', { checkout_rail: 'square' })), { me: me({ 'tee-sku': { cart: 13000 } }) });
  assert.equal(ui.lineOf(0), null, 'Square has no amount');
  const ec = await open(await page(item('tee', 'tee-sku', { checkout_rail: 'ecpay' })), { me: me({ 'tee-sku': { cart: 13000, cart_square: 13200 } }) });
  assert.equal(ec.lineOf(0), null, 'ECPay has no amount');
});

test('a button that names no method takes the first of the Owner\'s methods when the amounts differ', async () => {
  const prices = { 'tee-sku': { cart: 13000, cart_ecpay: 13100, cart_square: 13200 } };
  for (const [first, text] of [['ecpay', '131.00'], ['stripe', '130.00'], ['square', '132.00']]) {
    const ui = await open(await page(item('tee', 'tee-sku')), { me: me(prices), rails: rails([first, 'stripe']) });
    assert.equal(ui.lineOf(0), `Member price TWD ${text}`, first);
    assert.equal(ui.callsTo('/api/checkout/availability').length, 1);
    assert.equal(ui.callsTo('/api/checkout/availability')[0].init.credentials, 'same-origin');
  }
});

test('with a missing cart key counting as different, the first method decides and a missing amount is no line', async () => {
  const prices = { 'tee-sku': { cart: 13000, cart_square: 13000 } };
  const ec = await open(await page(item('tee', 'tee-sku')), { me: me(prices), rails: rails(['ecpay']) });
  assert.equal(ec.lineOf(0), null);
  assert.equal(ec.callsTo('/api/checkout/availability').length, 1);
  const st = await open(await page(item('tee', 'tee-sku')), { me: me(prices), rails: rails(['stripe']) });
  assert.equal(st.lineOf(0), 'Member price TWD 130.00');
  const sq = await open(await page(item('tee', 'tee-sku')), { me: me(prices), rails: rails(['square']) });
  assert.equal(sq.lineOf(0), 'Member price TWD 130.00');
});

test('availability that fails, lists none or is odd gives no line, and is read once for a whole grid', async () => {
  const prices = { a: { cart: 13000 }, b: { cart: 13000 }, c: { cart: 13000 } };
  const html = await grid([item('a', 'a'), item('b', 'b'), item('c', 'c')]);
  for (const answer of [{ status: 500 }, { status: 404 }, new Error('offline'), rails([]), rails('stripe'), rails([7]), { status: 200, body: null }, { status: 200, body: { checkout_available: true } }]) {
    const ui = await open(html, { me: me(prices), rails: answer });
    assert.deepEqual(ui.lines(), [], String(answer.status || answer.message));
    assert.equal(ui.callsTo('/api/checkout/availability').length, 1);
  }
  const ok = await open(html, { me: me(prices), rails: rails(['stripe']) });
  assert.equal(ok.lines().length, 3);
  assert.equal(ok.callsTo('/api/checkout/availability').length, 1);
});

test('a grid with nothing that needs the first method never reads availability', async () => {
  const ui = await open(await grid([item('a', 'a'), item('b', 'b')]), { me: me({ a: { cart: 13000, cart_ecpay: 13000, cart_square: 13000 }, b: { cart_square: 12000 } }), rails: rails(['stripe']) });
  assert.equal(ui.lineOf(0), 'Member price TWD 130.00');
  assert.equal(ui.lineOf(1), null);
  assert.equal(ui.callsTo('/api/checkout/availability').length, 1, 'b has only one cart key, a missing one counts as different');
  const none = await open(await grid([item('a', 'a')]), { me: me({ a: { sheet: 12000 } }), rails: rails(['stripe']) });
  assert.equal(none.callsTo('/api/checkout/availability').length, 0, 'no cart key at all, nothing to decide');
});

// ─── the payment choice ───────────────────────────────────────────────────────

test('the line follows the checked payment method: added, updated, removed', async () => {
  const prices = { a: { cart: 13000, cart_square: 13200 } };
  const ui = await open(await grid([item('a', 'a', { checkout_rails: ['stripe', 'ecpay', 'square'] })]), { me: me(prices) });
  assert.equal(ui.listeners.change.length, 1);
  assert.equal(ui.lineOf(0), 'Member price TWD 130.00');
  await ui.choose('square');
  assert.equal(ui.lineOf(0), 'Member price TWD 132.00');
  await ui.choose('ecpay');
  assert.equal(ui.lineOf(0), null, 'ECPay has no amount: the line is removed');
  await ui.choose('stripe');
  assert.equal(ui.lineOf(0), 'Member price TWD 130.00');
  assert.equal(ui.calls.length, 1, 'a named method needs no other read');
});

test('a checked method that is first and one the button names are the same press', async () => {
  const prices = { a: { cart: 13000, cart_ecpay: 13100, cart_square: 13200 } };
  const ui = await open(await grid([item('a', 'a', { checkout_rails: ['square', 'stripe'] })]), { me: me(prices) });
  assert.equal(ui.lineOf(0), 'Member price TWD 132.00');
  await ui.choose('stripe');
  assert.equal(ui.lineOf(0), 'Member price TWD 130.00');
});

test('each card follows its own group', async () => {
  const ui = await open(await grid([item('a', 'a', { checkout_rails: ['stripe', 'square'] }), item('b', 'b', { checkout_rails: ['stripe', 'square'] })]), { me: me({ a: { cart: 13000, cart_square: 13200 }, b: { cart: 12000, cart_square: 12200 } }) });
  await ui.choose('square', 1);
  assert.equal(ui.lineOf(0), 'Member price TWD 130.00');
  assert.equal(ui.lineOf(1), 'Member price TWD 122.00');
});

test('a product that ships on a grid card: Square chosen or first has no amount, so no line', async () => {
  const prices = { a: { cart: 13000 } };
  const chosen = await open(await grid([item('a', 'a', { checkout_rails: ['stripe', 'square'] }, { requires_shipping: true })]), { me: me(prices) });
  assert.equal(chosen.lineOf(0), 'Member price TWD 130.00');
  await chosen.choose('square');
  assert.equal(chosen.lineOf(0), null);
  const first = await open(await grid([item('a', 'a', { checkout_rails: ['square', 'stripe'] }, { requires_shipping: true })]), { me: me(prices) });
  assert.equal(first.lineOf(0), null);
  const named = await open(await grid([item('a', 'a', { checkout_rail: 'square' }, { requires_shipping: true })]), { me: me(prices) });
  assert.equal(named.lineOf(0), null);
  const unnamed = await open(await grid([item('a', 'a', {}, { requires_shipping: true })]), { me: me(prices), rails: rails(['square']) });
  assert.equal(unnamed.lineOf(0), null);
});

// ─── the in-page ECPay product page ───────────────────────────────────────────

const ECPAY_PRICES = { 'bowl-sku': { cart: 13500, cart_ecpay: 13500, cart_square: 13200 } };

test('the ECPay page with Stripe chosen prints the cart amount and reads no delivery options', async () => {
  const ui = await open(await page(shipping({ checkout_rails: ['stripe', 'ecpay'] })), { me: me(ECPAY_PRICES), methods: methods([CVS]) });
  assert.equal(ui.lineOf(0), 'Member price TWD 135.00');
  assert.equal(ui.callsTo('/api/v2/ecpay').length, 0);
});

test('the ECPay page with ECPay chosen and delivery methods listed prints nothing', async () => {
  const ui = await open(await page(shipping({ checkout_rails: ['ecpay', 'stripe'] })), { me: me(ECPAY_PRICES), methods: methods([CVS]) });
  assert.equal(ui.lineOf(0), null);
  const reads = ui.callsTo('/api/v2/ecpay/logistics/delivery-options');
  assert.equal(reads.length, 1);
  assert.equal(reads[0].url, '/api/v2/ecpay/logistics/delivery-options?site_id=site-members&items_minor=15000');
  assert.deepEqual(reads[0].init, { method: 'GET', credentials: 'same-origin', headers: { Accept: 'application/json' } });
  await ui.choose('stripe');
  assert.equal(ui.lineOf(0), 'Member price TWD 135.00');
  await ui.choose('ecpay');
  assert.equal(ui.lineOf(0), null);
  assert.equal(ui.callsTo('/api/v2/ecpay/logistics/delivery-options').length, 1, 'the answer is kept');
});

test('the ECPay page prints the sheet amount when there is one and methods are listed', async () => {
  const ui = await open(await page(shipping({ checkout_rails: ['ecpay', 'stripe'] })), { me: me({ 'bowl-sku': { sheet: 12000, cart: 13500, cart_ecpay: 13500 } }), methods: methods([CVS]) });
  assert.equal(ui.lineOf(0), 'Member price TWD 120.00');
  await ui.choose('stripe');
  assert.equal(ui.lineOf(0), 'Member price TWD 135.00');
});

test('the read asks for the sheet amount by name, so a backend that waits to be asked sends it', async () => {
  const answer = (url) => me({ 'bowl-sku': { cart: 13500, cart_ecpay: 13500, ...(url.endsWith('&price_sheet=1') ? { sheet: 12000 } : {}) } });
  const ui = await open(await page(shipping({ checkout_rails: ['ecpay', 'stripe'] })), { me: answer, methods: methods([CVS]) });
  assert.equal(ui.lineOf(0), 'Member price TWD 120.00');
});

test('the ECPay page with no delivery method hands the press to the cart: ECPay\'s cart amount', async () => {
  for (const answer of [methods([]), { status: 404 }, { status: 200, body: { ok: true, options: [{ sub_type: 'X', logistics_type: 'OTHER' }] } }]) {
    const ui = await open(await page(shipping({ checkout_rails: ['ecpay', 'stripe'] })), { me: me({ 'bowl-sku': { cart: 13500, cart_ecpay: 13300 } }), methods: answer });
    assert.equal(ui.lineOf(0), 'Member price TWD 133.00', JSON.stringify(answer));
  }
  const none = await open(await page(shipping({ checkout_rails: ['ecpay', 'stripe'] })), { me: me({ 'bowl-sku': { cart: 13500 } }), methods: methods([]) });
  assert.equal(none.lineOf(0), null, 'the cart paid by ECPay has no amount');
});

test('the ECPay page with a failed delivery read prints nothing', async () => {
  for (const answer of [{ status: 500 }, { status: 403 }, new Error('offline'), { status: 200, body: null }, { status: 200, body: { ok: false, options: [] } }, { status: 200, body: { ok: true } }]) {
    const ui = await open(await page(shipping({ checkout_rails: ['ecpay', 'stripe'] })), { me: me(ECPAY_PRICES), methods: answer });
    assert.equal(ui.lineOf(0), null, String(answer.status || answer.message));
    assert.equal(ui.callsTo('/api/v2/ecpay/logistics/delivery-options').length, 1);
  }
});

test('the ECPay page reads delivery options only for a SKU that has an amount, and later when ECPay is chosen', async () => {
  const none = await open(await page(shipping({ checkout_rails: ['ecpay', 'stripe'] })), { me: me({ other: { cart: 1 } }), methods: methods([CVS]) });
  assert.equal(none.callsTo('/api/v2/ecpay').length, 0);
  const ui = await open(await page(shipping({ checkout_rails: ['stripe', 'ecpay'] })), { me: me(ECPAY_PRICES), methods: methods([]) });
  assert.equal(ui.callsTo('/api/v2/ecpay').length, 0);
  await ui.choose('ecpay');
  assert.equal(ui.callsTo('/api/v2/ecpay/logistics/delivery-options').length, 1);
  assert.equal(ui.lineOf(0), 'Member price TWD 135.00', 'none listed: the cart paid by ECPay');
  await ui.choose('stripe');
  await ui.choose('ecpay');
  assert.equal(ui.callsTo('/api/v2/ecpay/logistics/delivery-options').length, 1);
});

test('the ECPay page with no payment choice: methods listed, no sheet amount, no line; none listed, the first method decides', async () => {
  const listed = await open(await page(shipping()), { me: me(ECPAY_PRICES), methods: methods([CVS]) });
  assert.equal(listed.lineOf(0), null);
  const sheet = await open(await page(shipping()), { me: me({ 'bowl-sku': { sheet: 12000 } }), methods: methods([CVS]) });
  assert.equal(sheet.lineOf(0), 'Member price TWD 120.00');
  const fell = await open(await page(shipping()), { me: me({ 'bowl-sku': { cart: 13500, cart_ecpay: 13300, cart_square: 13200 } }), methods: methods([]), rails: rails(['square', 'ecpay']) });
  assert.equal(fell.lineOf(0), 'Member price TWD 132.00');
  const ecpayFirst = await open(await page(shipping()), { me: me({ 'bowl-sku': { cart: 13500, cart_ecpay: 13300, cart_square: 13200 } }), methods: { status: 404 }, rails: rails(['ecpay']) });
  assert.equal(ecpayFirst.lineOf(0), 'Member price TWD 133.00');
  const stripeFirst = await open(await page(shipping()), { me: me({ 'bowl-sku': { cart: 13500, cart_ecpay: 13300, cart_square: 13200 } }), methods: methods([]), rails: rails(['stripe']) });
  assert.equal(stripeFirst.lineOf(0), 'Member price TWD 135.00');
  const same = await open(await page(shipping()), { me: me({ 'bowl-sku': { cart: 13500, cart_ecpay: 13500, cart_square: 13500 } }), methods: methods([]) });
  assert.equal(same.lineOf(0), 'Member price TWD 135.00');
  assert.equal(same.callsTo('/api/checkout/availability').length, 0);
});

test('the ECPay page: the line leaves while the in-page checkout is open and returns after the fall back', async () => {
  const ui = await open(await page(shipping({ checkout_rails: ['stripe', 'ecpay'] })), { me: me(ECPAY_PRICES), methods: methods([CVS]) });
  assert.equal(ui.lineOf(0), 'Member price TWD 135.00');
  await ui.openSheet();
  assert.equal(ui.lineOf(0), null, 'the checkout shows its own total');
  await ui.closeSheet();
  assert.equal(ui.lineOf(0), 'Member price TWD 135.00');
  const sheet = await open(await page(shipping()), { me: me({ 'bowl-sku': { sheet: 12000 } }), methods: methods([CVS]) });
  assert.equal(sheet.lineOf(0), 'Member price TWD 120.00');
  await sheet.openSheet();
  assert.equal(sheet.lineOf(0), null);
});

test('the ECPay page treats a product that does not ship, or not in TWD, as an ordinary page', async () => {
  for (const it of [item('bowl', 'bowl-sku', { checkout_rails: ['ecpay', 'stripe'] }), item('bowl', 'bowl-sku', { currency: 'USD', checkout_rails: ['ecpay', 'stripe'] }, { requires_shipping: true })]) {
    const ui = await open(await page(it), { me: me({ 'bowl-sku': { cart: 13500, cart_ecpay: 13300 } }), methods: methods([CVS]) });
    assert.equal(ui.callsTo('/api/v2/ecpay').length, 0);
    assert.equal(ui.lineOf(0), 'Member price ' + (it.commerce.currency === 'USD' ? 'USD' : 'TWD') + ' 133.00');
  }
});

// ─── a late answer does not print the wrong door ─────────────────────────────

test('a slow delivery read answered after the choice changed prints the current choice\'s door', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const ui = await open(await page(shipping({ checkout_rails: ['ecpay', 'stripe'] })), { me: me({ 'bowl-sku': { sheet: 12000, cart: 13500, cart_ecpay: 13300 } }), methods: async () => { await gate; return methods([CVS]); } });
  assert.equal(ui.lineOf(0), null, 'nothing before the read answers');
  await ui.choose('stripe');
  assert.equal(ui.lineOf(0), 'Member price TWD 135.00');
  release();
  await settle();
  assert.equal(ui.lineOf(0), 'Member price TWD 135.00', 'the late sheet answer does not print ECPay\'s amount');
});

test('a slow availability read prints when it answers', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const ui = await open(await grid([item('a', 'a')]), { me: me({ a: { cart: 13000, cart_ecpay: 13100 } }), rails: async () => { await gate; return rails(['ecpay']); } });
  assert.equal(ui.lineOf(0), null);
  release();
  await settle();
  assert.equal(ui.lineOf(0), 'Member price TWD 131.00');
});

test('a choice made while a read is out is decided again at print time', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const ui = await open(await page(shipping({ checkout_rails: ['ecpay', 'stripe'] })), { me: me({ 'bowl-sku': { cart: 13500, cart_ecpay: 13300 } }), methods: async () => { await gate; return methods([]); } });
  // The buyer switches to Stripe and back to ECPay while the read is out.
  await ui.choose('stripe');
  await ui.choose('ecpay');
  release();
  await settle();
  assert.equal(ui.lineOf(0), 'Member price TWD 133.00');
  await ui.choose('stripe');
  assert.equal(ui.lineOf(0), 'Member price TWD 135.00');
});

// ─── SKUs ─────────────────────────────────────────────────────────────────────

test('at most 100 SKUs are asked for, once each, and the rest show no line', async () => {
  const items = [];
  for (let i = 0; i < 130; i++) items.push(item(`s${i}`, `sku-${i}`));
  items.push(item('dup', 'sku-3'));
  const answer = {};
  for (let i = 0; i < 130; i++) answer[`sku-${i}`] = { cart: 13000, cart_ecpay: 13000, cart_square: 13000 };
  const ui = await open(await grid(items), { me: me(answer) });
  const url = ui.callsTo('/api/me')[0].url;
  const asked = url.slice('/api/me?'.length).split('&');
  assert.equal(asked.pop(), 'price_sheet=1');
  assert.equal(asked.length, 100);
  assert.equal(new Set(asked).size, 100);
  assert.ok(asked.every((q) => q.startsWith('price_sku=sku-')));
  const lines = ui.cards().map((_, i) => ui.lineOf(i));
  assert.equal(lines.filter(Boolean).length, 101, 'the 100 and the repeated SKU');
  assert.equal(lines[99], 'Member price TWD 130.00');
  assert.equal(lines[100], null);
  assert.equal(lines[130], 'Member price TWD 130.00');
  assert.equal(ui.callsTo('/api/me').length, 1);
});

test('a SKU of any spelling is encoded in the request and looked up as its own property', async () => {
  const odd = ['__proto__', 'constructor', 'toString', 'a"b c&d[1]=2', "it's<b>", 'ünï', '50%'];
  const items = odd.map((s, i) => item(`o${i}`, s));
  const ui = await open(await grid(items), { me: { status: 200, body: JSON.parse('{"logged_in":true,"member_prices":{"__proto__":{"cart":13000,"cart_ecpay":13000,"cart_square":13000},"a\\"b c&d[1]=2":{"cart":12000,"cart_ecpay":12000,"cart_square":12000}}}') } });
  const url = ui.callsTo('/api/me')[0].url;
  assert.equal(url, '/api/me?' + odd.map((s) => 'price_sku=' + encodeURIComponent(s)).join('&') + '&price_sheet=1');
  const lines = ui.cards().map((_, i) => ui.lineOf(i));
  assert.deepEqual(lines, ['Member price TWD 130.00', null, null, 'Member price TWD 120.00', null, null, null]);
});

test('names that exist only on the prototype are no prices', async () => {
  const items = ['__proto__', 'constructor', 'toString', 'hasOwnProperty'].map((s, i) => item(`o${i}`, s));
  const ui = await open(await grid(items), { me: me({ unrelated: { cart: 1 } }) });
  assert.deepEqual(ui.lines(), []);
  const keys = await open(await page(item('tee', 'tee-sku')), { me: me({ 'tee-sku': Object.assign(JSON.parse('{"__proto__":{"cart":13000}}'), {}) }) });
  assert.equal(keys.lineOf(0), null, 'a key named __proto__ is not the cart key');
});

test('the radio group of an odd SKU is found by its name', async () => {
  const sku = 'a"b c]&[x';
  const ui = await open(await grid([item('a', sku, { checkout_rails: ['stripe', 'square'] })]), { me: me({ [sku]: { cart: 13000, cart_square: 13200 } }) });
  assert.equal(ui.lineOf(0), 'Member price TWD 130.00');
  await ui.choose('square');
  assert.equal(ui.lineOf(0), 'Member price TWD 132.00');
});

// ─── never throws ─────────────────────────────────────────────────────────────

test('a page whose markup does not match the item list is left alone', async () => {
  const html = await grid([item('a', 'a'), item('b', 'b')]);
  const root = parse(html);
  const one = root.querySelectorAll('.st-native-card')[1];
  one.parentNode.removeChild(one);
  const source = scriptOf(html);
  const calls = [];
  const document = { querySelectorAll: (s) => root.querySelectorAll(s), addEventListener() {}, createElement: (t) => new El(t) };
  new Function('document', 'fetch', 'window', source)(document, async (u) => { calls.push(u); return reply(200, { member_prices: { a: { cart: 13000 } } }); }, { addEventListener() {} });
  await settle();
  assert.deepEqual(calls, []);
});

test('a page with no heading before its price gets no line', async () => {
  const html = await page(item('tee', 'tee-sku'));
  const root = parse(html);
  for (const h of root.querySelectorAll('h1')) h.parentNode.removeChild(h);
  const document = { querySelectorAll: (s) => root.querySelectorAll(s), addEventListener() {}, createElement: (t) => new El(t) };
  new Function('document', 'fetch', 'window', scriptOf(html))(document, async () => reply(200, { member_prices: { 'tee-sku': { cart: 13000, cart_ecpay: 13000, cart_square: 13000 } } }), { addEventListener() {} });
  await settle();
  assert.deepEqual(root.querySelectorAll('.st-native-member-price'), []);
});

test('the line sits inside the price paragraph when the browser writes the amounts differently from the page', async () => {
  const prices = { 'tee-sku': { cart: 13500, cart_ecpay: 13500, cart_square: 13500 } };
  const format = "function(o){return 'NT$ ' + o.minor / 100}";
  for (const html of [await page(item('tee', 'tee-sku')), await grid([item('tee', 'tee-sku')])]) {
    const ui = await open(html, { me: me(prices) }, format);
    assert.equal(ui.lineOf(0), 'Member price NT$ 135');
    const line = ui.cards()[0].querySelectorAll('.st-native-member-price')[0];
    assert.equal(line.parentNode.tag, 'p');
    assert.equal(plain(line.parentNode.children[0].text), 'TWD 150.00', 'the page\'s own text is untouched, the line follows it inside the paragraph');
    assert.equal(line.style.display, 'block');
  }
});

// ─── the back/forward cache ───────────────────────────────────────────────────

const PRICES = (n) => ({ 'tee-sku': { cart: n, cart_ecpay: n, cart_square: n } });

test('a page restored after the member signed out shows no line, at once and after the read', async () => {
  const ui = await open(await page(item('tee', 'tee-sku')), { me: me(PRICES(13500)) });
  assert.equal(ui.lineOf(0), 'Member price TWD 135.00');
  let release;
  ui.serve.me = () => new Promise((r) => { release = () => r({ status: 200, body: { logged_in: false } }); });
  for (const h of ui.windowListeners.pageshow) h({ persisted: true });
  assert.equal(ui.lineOf(0), null, 'gone before the new read answers');
  release(); await settle();
  assert.equal(ui.lineOf(0), null);
  assert.equal(ui.callsTo('/api/me').length, 2);
});

test('a page restored as another member shows the new amount, one line', async () => {
  const ui = await open(await page(item('tee', 'tee-sku')), { me: me(PRICES(13500)) });
  ui.serve.me = me(PRICES(12000));
  await ui.pageshow(true);
  assert.deepEqual(ui.lines(), ['Member price TWD 120.00']);
});

test('a first read that answers after the restore prints nothing', async () => {
  let first;
  const ui = await open(await page(item('tee', 'tee-sku')), { me: () => new Promise((r) => { first = () => r(me(PRICES(13500))); }) });
  ui.serve.me = { status: 200, body: { logged_in: false } };
  await ui.pageshow(true);
  first(); await settle();
  assert.deepEqual(ui.lines(), []);
});

test('a pageshow that is not a restore does nothing', async () => {
  const ui = await open(await page(item('tee', 'tee-sku')), { me: me(PRICES(13500)) });
  await ui.pageshow(false);
  assert.equal(ui.callsTo('/api/me').length, 1);
  assert.deepEqual(ui.lines(), ['Member price TWD 135.00']);
});

test('a guest who signs in and comes back gets the line, and the choice is followed by one listener', async () => {
  const ui = await open(await grid([item('a', 'a', { checkout_rails: ['stripe', 'ecpay', 'square'] })]), { me: { status: 200, body: { logged_in: false } } });
  assert.deepEqual(ui.lines(), []);
  ui.serve.me = me({ a: { cart: 13000, cart_square: 13200 } });
  await ui.pageshow(true);
  await ui.pageshow(true);
  assert.equal((ui.listeners.change || []).length, 1);
  assert.equal(ui.windowListeners.pageshow.length, 1);
  await ui.choose('square');
  assert.deepEqual(ui.lines(), ['Member price TWD 132.00']);
  await ui.choose('stripe');
  assert.deepEqual(ui.lines(), ['Member price TWD 130.00']);
});

test('a restore whose read fails leaves no line', async () => {
  const ui = await open(await page(item('tee', 'tee-sku')), { me: me(PRICES(13500)) });
  ui.serve.me = new Error('offline');
  await ui.pageshow(true);
  assert.deepEqual(ui.lines(), []);
});

// ─── what a restore forgets ───────────────────────────────────────────────────

test('a restore while the availability read is out: its late answer prints nothing', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const ui = await open(await page(shipping()), { me: me({ 'bowl-sku': { cart: 13500, cart_ecpay: 13300, cart_square: 13200 } }), methods: { status: 404 }, rails: async () => { await gate; return rails(['square']); } });
  assert.equal(ui.lineOf(0), null, 'still waiting for the first method');
  ui.serve.me = { status: 200, body: { logged_in: false } };
  await ui.pageshow(true);
  release(); await settle();
  assert.deepEqual(ui.lines(), []);
});

test('a restore while the delivery read is out: its late answer prints nothing', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const ui = await open(await page(shipping({ checkout_rails: ['ecpay', 'stripe'] })), { me: me({ 'bowl-sku': { sheet: 12000, cart: 13500, cart_ecpay: 13300 } }), methods: async () => { await gate; return methods([CVS]); } });
  assert.equal(ui.lineOf(0), null);
  ui.serve.me = { status: 200, body: { logged_in: false } };
  await ui.pageshow(true);
  release(); await settle();
  assert.deepEqual(ui.lines(), []);
});

test('a payment choice made after the restore and before the new answer prints nothing', async () => {
  const ui = await open(await grid([item('a', 'a', { checkout_rails: ['stripe', 'ecpay', 'square'] })]), { me: me({ a: { cart: 13000, cart_square: 13200 } }) });
  assert.equal(ui.lineOf(0), 'Member price TWD 130.00');
  let release;
  ui.serve.me = () => new Promise((r) => { release = () => r({ status: 200, body: { logged_in: false } }); });
  await ui.pageshow(true);
  await ui.choose('square');
  assert.deepEqual(ui.lines(), [], 'the old amounts are not used');
  release(); await settle();
  assert.deepEqual(ui.lines(), []);
});

test('after a restore the delivery options are read again and the new answer is used', async () => {
  const ui = await open(await page(shipping({ checkout_rails: ['ecpay', 'stripe'] })), { me: me({ 'bowl-sku': { sheet: 12000, cart: 13500, cart_ecpay: 13300 } }), methods: methods([CVS]) });
  assert.equal(ui.lineOf(0), 'Member price TWD 120.00');
  ui.serve.methods = methods([]);
  await ui.pageshow(true);
  assert.equal(ui.callsTo('/api/v2/ecpay/logistics/delivery-options').length, 2);
  assert.equal(ui.lineOf(0), 'Member price TWD 133.00');
});

test('after a restore the availability is read again and the new answer is used', async () => {
  const ui = await open(await page(shipping()), { me: me({ 'bowl-sku': { cart: 13500, cart_ecpay: 13300, cart_square: 13200 } }), methods: { status: 404 }, rails: rails(['square']) });
  assert.equal(ui.lineOf(0), 'Member price TWD 132.00');
  ui.serve.rails = rails(['stripe']);
  await ui.pageshow(true);
  assert.equal(ui.callsTo('/api/checkout/availability').length, 2);
  assert.equal(ui.lineOf(0), 'Member price TWD 135.00');
});
