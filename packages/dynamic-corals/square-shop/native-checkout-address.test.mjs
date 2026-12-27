import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

// A native Buy press whose checkout the server refuses for want of a delivery address: the buyer is asked
// for one above the control, sees the shipping fee and the cart's total, and the next press goes on to
// payment with the address, unless the cart then costs something else than what the form shows.

const here = path.dirname(fileURLToPath(import.meta.url));
const emitter = path.join(here, 'emit-shop-function.mjs');
const temp = mkdtempSync(path.join(os.tmpdir(), 'native-checkout-address-'));
const contract = path.join(temp, 'site-api-transport.contract.json');
writeFileSync(contract, JSON.stringify({
  bindingName: 'RSP',
  checkoutResult: { path: '/checkout/success', method: 'GET', orderParam: 'order_id', outcomePath: '/api/v2/shop/checkout/outcome' },
  forward: [{ match: 'prefix', value: '/api/', methods: ['GET', 'POST'] }, { match: 'exact', value: '/checkout/success', methods: ['GET'] }],
  verdictEndpoint: { version: 2, path: '/seam/site-verdict-v2', param: 'path' },
  onBindingMissing: { status: 503, cacheControl: 'private, no-store' },
}));

const out = path.join(temp, 'worker.mjs');
execFileSync('node', [emitter, '--api-contract', contract, '--site-id', 'site-address', '--storefronts', JSON.stringify([{ path: '/shop', source: 'native' }]), '--api', 'https://api.example', '--out', out], { stdio: 'pipe' });
const worker = (await import(pathToFileURL(out).href)).default;
async function render(pathname, body, lang = 'en-US') {
  const response = await worker.fetch(new Request(`https://site.example${pathname}`), {
    ASSETS: { fetch: async () => new Response(`<!doctype html><html lang="${lang}"><head><title>Donor</title></head><body><main>GRID</main></body></html>`) },
    RSP: { fetch: async () => Response.json({ ok: true, source: 'native', ...body }) },
  });
  assert.equal(response.status, 200);
  return response.text();
}
const product = (commerce = {}, copy = {}, slug = 'tee', sku = 'tee-sku') => ({
  slug,
  copy: { name: `Item ${slug}`, description_html: '<p>Copy</p>', media: [], requires_shipping: true, ...copy },
  commerce: { sku, product_id: `p-${sku}`, variant_id: `v-${sku}`, currency: 'USD', unit_price: 1900, tracked: false, status: 'IN_STOCK', ...commerce },
});
const RAILS = { checkout_rails: ['square', 'ecpay'] };
const page = (commerce, extra = {}, lang) => render('/shop/tee', { item: product(commerce), ...extra }, lang);
const grid = (items, lang) => render('/shop', { items }, lang);
const nativeScript = (html) => {
  const found = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.startsWith('(function(){const C='));
  assert.ok(found, 'the native checkout script is on the page');
  return found;
};

// A just-enough tree: attribute selectors, :checked, closest, bubbling, and the child moves the script makes.
let focused = null;
function el(tag, attrs = {}) {
  return {
    tag, attrs: { ...attrs }, children: [], parentElement: null, value: '', checked: false, disabled: false, textContent: '', listeners: {}, clicks: 0,
    setAttribute(n, v) { this.attrs[n] = String(v); },
    removeAttribute(n) { delete this.attrs[n]; },
    getAttribute(n) { return n in this.attrs ? this.attrs[n] : null; },
    appendChild(c) { return this.insertBefore(c, null); },
    insertBefore(c, ref) {
      if (c.parentElement) c.parentElement.removeChild(c);
      c.parentElement = this;
      assert.ok(!ref || this.children.includes(ref), 'the reference node is a child');
      this.children.splice(ref ? this.children.indexOf(ref) : this.children.length, 0, c);
      return c;
    },
    removeChild(c) { this.children.splice(this.children.indexOf(c), 1); c.parentElement = null; return c; },
    addEventListener(t, h) { this.listeners[t] = h; },
    emit(t, e = {}) { for (let n = this; n; n = n.parentElement) if (n.listeners[t]) n.listeners[t]({ target: this, ...e }); },
    focus() { focused = this; },
    click() { this.clicks += 1; },
    matches(sel) { return matches(this, sel); },
    closest(sel) { for (let n = this; n; n = n.parentElement) if (matches(n, sel)) return n; return null; },
    querySelector(sel) { return all(this, sel)[0] || null; },
    querySelectorAll(sel) { return all(this, sel); },
  };
}
function matches(n, sel) {
  const m = sel.match(/^\[([a-z-]+)(?:="([^"]*)")?\](:checked)?$/);
  return !!m && m[1] in n.attrs && (m[2] === undefined || n.attrs[m[1]] === m[2]) && (!m[3] || n.checked === true);
}
function all(root, sel) {
  const found = [];
  const walk = (n) => { for (const c of n.children) { if (matches(c, sel)) found.push(c); walk(c); } };
  walk(root);
  return found;
}
// The formatter's no-break space reads as a space here.
const text = (n) => [n.textContent, ...n.children.map(text)].filter(Boolean).join('|').replace(/\u00a0/g, ' ');

// One buy holder in the order the page renders: payment choice, coupon, button, status line.
function holder(sku = 'tee-sku', { rails = false, coupon = false } = {}) {
  const root = el('div');
  const radios = (rails ? ['square', 'ecpay'] : []).map((value, i) => {
    const r = el('input', { value, 'data-native-rail-choice': '' });
    r.value = value;
    r.checked = i === 0;
    return r;
  });
  if (rails) { const set = el('fieldset', { 'data-native-rails': '' }); radios.forEach((r) => set.appendChild(r)); root.appendChild(set); }
  const code = coupon ? el('input', { 'data-native-coupon-field': '' }) : null;
  if (code) { const wrap = el('div', { 'data-native-coupon': '' }); wrap.appendChild(code); root.appendChild(wrap); }
  const button = root.appendChild(el('button', { 'data-native-sku': sku }));
  button.textContent = 'Buy now';
  const status = root.appendChild(el('p', { 'data-native-status': '' }));
  const h = {
    root, radios, code, button, status,
    form: () => root.querySelector('[data-native-address]'),
    fields: () => root.querySelectorAll('[data-native-address-field]'),
    field: (name) => root.querySelector(`[data-native-address-field="${name}"]`),
    email: () => root.querySelector('[data-native-email-field]'),
    type(values) { for (const [name, value] of Object.entries(values)) { const f = h.field(name); f.value = value; f.emit('input'); } },
    pick: (value) => { for (const r of radios) r.checked = r.value === value; return radios.find((r) => r.checked); },
    order: () => root.children.map((c) => ['email', 'address', 'rails', 'coupon', 'status'].find((k) => `data-native-${k}` in c.attrs) || c.tag),
    sums: () => { const sum = root.querySelector('[data-native-address-sum]'); return sum ? sum.children.map(text) : []; },
    invalid: () => h.fields().filter((f) => f.attrs['aria-invalid'] === 'true').map((f) => f.attrs['data-native-address-field']),
  };
  return h;
}

// The server: a cart that costs what `state.cart` says and a checkout that answers what `state.checkout` says.
const json = (body, status = 200) => Response.json(body, { status });
const NEEDS = { error: 'shipping_address_required', required_fields: ['line1', 'country', 'city|postal_code'] };
const PAY = { redirect_url: 'https://pay.example/session' };
const FEE = { shipping_fee: 500, estimated_total: 2400, currency: 'USD' };
function drive(html, holders, state) {
  const handlers = {};
  const document = {
    documentElement: { lang: 'en-US' }, body: el('body'), createElement: (tag) => el(tag),
    addEventListener(t, h) { (handlers[t] ||= []).push(h); },
  };
  for (const h of holders) h.button.ownerDocument = document;
  const calls = [];
  const redirects = [];
  const kept = [];
  const lines = state.lines || [];
  // Browser storage, history and the page's address: every write is noted, by call or by property.
  const watched = (name, own = {}) => new Proxy(own, {
    get: (o, k) => o[k] || ((...args) => { if (k !== 'getItem') kept.push([name, k, ...args]); return null; }),
    set: (o, k, v) => { kept.push([name, k, v]); return true; },
  });
  const [localStorage, sessionStorage, history] = ['localStorage', 'sessionStorage', 'history'].map((name) => watched(name));
  const location = watched('location', { assign(u) { redirects.push(u); } });
  new Function('document', 'fetch', 'window', 'localStorage', 'sessionStorage', 'history', 'location', nativeScript(html))(
    document,
    async (url, init = {}) => {
      calls.push({ url, method: init.method, body: init.body });
      if (url === '/api/cart') {
        if (state.onCart) await state.onCart(calls);
        return state.cart === 'down' ? json({ error: 'internal' }, 500) : json({ lines, ...state.cart });
      }
      if (url === '/api/cart/items') { lines.push({ sku: JSON.parse(init.body).sku, qty: 1 }); return json({ lines }); }
      if (url === '/api/cart/coupon') { if (state.onCoupon) state.onCoupon(init); return json({}); }
      const [body, status = 200] = typeof state.checkout === 'function' ? state.checkout(init.body ? JSON.parse(init.body) : {}) : state.checkout;
      return json(body, status);
    },
    { location, localStorage, sessionStorage, history },
    localStorage, sessionStorage, history, location,
  );
  return {
    calls, redirects, kept,
    press: async (h) => { const from = calls.length; await handlers.click[0]({ target: h.button }); return calls.slice(from).map((c) => `${c.method} ${c.url}`); },
    change: (radio) => (handlers.change || []).forEach((fn) => fn({ target: radio })),
    count: (url) => calls.filter((c) => c.url === url).length,
    sent: () => JSON.parse(calls.filter((c) => c.url === '/api/checkout').at(-1).body),
  };
}
const needsAddress = (then = [PAY]) => (body) => (body.shipping_address ? then : [NEEDS, 422]);
const ADDRESS = { name: 'Sam Lee', line1: '1 Reef Road', city: 'Taipei', country: 'Taiwan' };
const SENTENCE = {
  needed: 'Enter the shipping address.',
  incomplete: 'Enter the address, the country, and a city or postal code.',
  feeUnknown: 'The shipping fee could not be loaded. Try again.',
  changed: 'The total has changed. Check it, then press again.',
  general: 'Unable to start checkout. Please try again.',
};
const says = (h, sentence) => {
  assert.equal(h.status.textContent, sentence);
  assert.equal(h.status.attrs['data-ejecta-status-tone'], 'error');
  assert.equal(h.button.disabled, false, 'Buy can be pressed again');
  assert.equal('aria-busy' in h.button.attrs, false);
  assert.equal(h.button.textContent, 'Buy now');
};
const PAGES = { 'product page': () => page(), list: () => grid([product()]) };

for (const [where, html] of Object.entries(PAGES)) {
  test(`${where}: the form opens on the server's word, shows fee and total, and the next press pays with the address`, async () => {
    const h = holder();
    const ui = drive(await html(), [h], { cart: FEE, checkout: needsAddress() });
    assert.deepEqual(await ui.press(h), ['GET /api/cart', 'POST /api/cart/items', 'POST /api/checkout', 'GET /api/cart']);
    says(h, SENTENCE.needed);
    assert.deepEqual(h.order(), ['address', 'button', 'status']);
    assert.deepEqual(h.sums(), ['Shipping|USD 5.00', 'Cart total|USD 24.00']);
    assert.equal(focused, h.field('name'), 'focus is in the first field');
    h.type({ ...ADDRESS, line1: '  1 Reef Road ', line2: '   ' });
    assert.deepEqual(await ui.press(h), ['GET /api/cart', 'POST /api/checkout'], 'the product is not added again');
    assert.deepEqual(ui.sent(), { lang: 'en-US', shipping_address: ADDRESS }, 'trimmed, empty fields left out');
    assert.deepEqual(ui.redirects, [PAY.redirect_url]);
    assert.equal(ui.count('/api/cart/items'), 1);
  });
}

test('what was typed is in the checkout body only: not in browser storage, a request address or the page address', async () => {
  const h = holder();
  const ui = drive(await page(), [h], { cart: FEE, checkout: needsAddress() });
  await ui.press(h);
  h.type(ADDRESS);
  await ui.press(h);
  assert.deepEqual(ui.sent().shipping_address, ADDRESS);
  assert.deepEqual(ui.kept, [], 'nothing is written to storage, history or the page address');
  assert.deepEqual([...new Set(ui.calls.map((c) => c.url))].sort(), ['/api/cart', '/api/cart/items', '/api/checkout'], 'no request address carries more than its path');
  assert.deepEqual(ui.redirects, [PAY.redirect_url]);
});

test('the fields: names, autofill, length, and the words of each language', async () => {
  const expected = {
    'en-US': ['Recipient', 'Address', 'Address line 2 (optional)', 'City', 'State or region', 'Postal code', 'Country'],
    ja: ['受取人', '住所', '住所2（任意）', '市区町村', '都道府県', '郵便番号', '国'],
    'zh-Hant': ['收件人', '地址', '地址第二行（選填）', '城市', '州／縣市', '郵遞區號', '國家'],
    'zh-Hans': ['收件人', '地址', '地址第二行（选填）', '城市', '省／州', '邮政编码', '国家'],
    ko: ['받는 분', '주소', '상세 주소(선택)', '도시', '시/도', '우편번호', '국가'],
  };
  const needed = { 'en-US': SENTENCE.needed, ja: 'お届け先を入力してください。', 'zh-Hant': '請輸入寄送地址。', 'zh-Hans': '请输入收货地址。', ko: '배송지를 입력해 주세요.' };
  for (const [lang, words] of Object.entries(expected)) {
    const h = holder();
    await drive(await page({}, {}, lang), [h], { cart: FEE, checkout: [NEEDS, 422] }).press(h);
    assert.equal(h.status.textContent, needed[lang], lang);
    assert.deepEqual(h.form().children.filter((c) => c.tag === 'label').map((l) => l.children[0].textContent), words, lang);
    assert.equal(h.form().attrs.role, 'group');
    assert.equal(h.form().attrs['aria-label'], words[1]);
    assert.deepEqual(h.fields().map((f) => [f.attrs['data-native-address-field'], f.attrs.autocomplete, f.attrs.maxlength]), [
      ['name', 'name', '200'], ['line1', 'address-line1', '200'], ['line2', 'address-line2', '200'], ['city', 'address-level2', '200'],
      ['state', 'address-level1', '200'], ['postal_code', 'postal-code', '200'], ['country', 'country-name', '200'],
    ]);
  }
});

test('a missing field stops the press before any request, is marked, and takes the focus', async () => {
  const h = holder();
  const ui = drive(await page(), [h], { cart: FEE, checkout: needsAddress() });
  await ui.press(h);
  assert.deepEqual(h.invalid(), [], 'nothing is marked while the buyer has not tried');
  assert.deepEqual(await ui.press(h), []);
  says(h, SENTENCE.incomplete);
  assert.deepEqual(h.invalid(), ['line1', 'city', 'postal_code', 'country']);
  assert.equal(focused, h.field('line1'));
  h.type({ line1: '1 Reef Road', postal_code: '100', country: '   ' });
  assert.deepEqual(await ui.press(h), []);
  assert.deepEqual(h.invalid(), ['country'], 'a postal code stands for the city');
  assert.equal(focused, h.field('country'));
  h.type({ country: 'Taiwan' });
  await ui.press(h);
  assert.deepEqual(h.invalid(), []);
  assert.deepEqual(ui.sent().shipping_address, { line1: '1 Reef Road', postal_code: '100', country: 'Taiwan' });
});

test('no fee, no fee line', async () => {
  const h = holder();
  const ui = drive(await page(), [h], { cart: { estimated_total: 1900, currency: 'USD' }, checkout: needsAddress() });
  await ui.press(h);
  says(h, SENTENCE.needed);
  assert.deepEqual(h.sums(), []);
  h.type(ADDRESS);
  await ui.press(h);
  assert.equal(ui.redirects.length, 1);
});

test('Buy stays busy until the figures are read, with the form already standing', async () => {
  const h = holder();
  const seen = [];
  const ui = drive(await page(), [h], { cart: FEE, checkout: needsAddress(), onCart: () => seen.push([!!h.form(), h.button.disabled]) });
  await ui.press(h);
  assert.deepEqual(seen, [[false, true], [true, true]]);
  assert.equal(h.button.disabled, false);
});

test('fee, total or currency changed since the form was drawn: the press shows the new figures and stops once', async () => {
  for (const [now, sums] of [
    [{ shipping_fee: 700, estimated_total: 2400, currency: 'USD' }, ['Shipping|USD 7.00', 'Cart total|USD 24.00']],
    [{ shipping_fee: 700, estimated_total: 2600, currency: 'USD' }, ['Shipping|USD 7.00', 'Cart total|USD 26.00']],
    [{ shipping_fee: 500, estimated_total: 4300, currency: 'USD' }, ['Shipping|USD 5.00', 'Cart total|USD 43.00']],
    [{ shipping_fee: 500, estimated_total: 2400, currency: 'JPY' }, ['Shipping|JPY 500', 'Cart total|JPY 2,400']],
    [{ estimated_total: 1900, currency: 'USD' }, ['Cart total|USD 19.00']],
  ]) {
    const h = holder();
    const state = { cart: FEE, checkout: needsAddress() };
    const ui = drive(await page(), [h], state);
    await ui.press(h);
    h.type(ADDRESS);
    state.cart = now;
    assert.deepEqual(await ui.press(h), ['GET /api/cart'], 'nothing goes to checkout');
    says(h, SENTENCE.changed);
    assert.deepEqual(h.sums().map((s) => s.replace(/\s/g, ' ')), sums);
    assert.equal(h.field('line1').value, ADDRESS.line1);
    assert.equal(h.field('line1').disabled, false);
    await ui.press(h);
    assert.equal(ui.redirects.length, 1, 'the second press goes on');
  }
});

test('a failed read of the cart stops the press with its own sentence, at opening and later', async () => {
  const h = holder();
  const state = { cart: FEE, checkout: needsAddress(), onCart: (calls) => { if (calls.some((c) => c.url === '/api/checkout') && state.broken) state.cart = state.broken; } };
  state.broken = 'down';
  const ui = drive(await page(), [h], state);
  await ui.press(h);
  says(h, SENTENCE.feeUnknown);
  assert.deepEqual(h.sums(), []);
  h.type(ADDRESS);
  for (const broken of ['down', { currency: 'USD' }, { estimated_total: 24.5, currency: 'USD' }, { estimated_total: 2400 }]) {
    state.broken = broken;
    assert.deepEqual(await ui.press(h), ['GET /api/cart']);
    says(h, SENTENCE.feeUnknown);
  }
  state.broken = FEE;
  assert.deepEqual(await ui.press(h), ['GET /api/cart'], 'the first figures are shown before anything is paid');
  says(h, SENTENCE.changed);
  assert.deepEqual(h.sums(), ['Shipping|USD 5.00', 'Cart total|USD 24.00']);
  await ui.press(h);
  assert.equal(ui.redirects.length, 1);
});

test('a coupon changed after the form opened stops once and shows the new total', async () => {
  const html = await page({}, { coupon_entry: true });
  assert.equal(nativeScript(html).split('function formatMoney').length, 2, 'the formatter is in the script once');
  const h = holder('tee-sku', { coupon: true });
  const state = { cart: FEE, checkout: needsAddress(), onCoupon: (init) => { state.cart = init.method === 'POST' ? { ...FEE, estimated_total: 2210 } : FEE; } };
  const ui = drive(html, [h], state);
  await ui.press(h);
  assert.deepEqual(h.order(), ['coupon', 'address', 'button', 'status']);
  h.type(ADDRESS);
  h.code.value = 'REEF10';
  assert.deepEqual(await ui.press(h), ['POST /api/cart/coupon', 'GET /api/cart'], 'the coupon goes first');
  says(h, SENTENCE.changed);
  assert.deepEqual(h.sums(), ['Shipping|USD 5.00', 'Cart total|USD 22.10']);
  assert.deepEqual(await ui.press(h), ['POST /api/cart/coupon', 'GET /api/cart', 'POST /api/checkout']);
  assert.equal(ui.redirects.length, 1);
});

test('a digital product whose cart still holds a line that ships asks for the address too', async () => {
  const h = holder('pdf-sku');
  const lines = [{ sku: 'tee-sku', qty: 1 }];
  const ui = drive(await render('/shop/pdf', { item: product({}, { requires_shipping: false }, 'pdf', 'pdf-sku') }), [h], { lines, cart: FEE, checkout: needsAddress() });
  await ui.press(h);
  says(h, SENTENCE.needed);
  h.type(ADDRESS);
  await ui.press(h);
  assert.deepEqual(lines.map((l) => l.sku), ['tee-sku', 'pdf-sku']);
  assert.deepEqual(ui.sent().shipping_address, ADDRESS);
});

test('shipping_address_invalid keeps the form and its values', async () => {
  const h = holder();
  const ui = drive(await page(), [h], { cart: FEE, checkout: needsAddress([{ error: 'shipping_address_invalid', reason: 'field_too_long' }, 422]) });
  await ui.press(h);
  h.type(ADDRESS);
  await ui.press(h);
  says(h, SENTENCE.incomplete);
  assert.equal(h.field('line1').value, ADDRESS.line1);
  assert.equal(h.field('line1').disabled, false);
});

test('shipping_not_required removes the form, and the next press starts from the cart again', async () => {
  const h = holder();
  let gone = false;
  const lines = [];
  const ui = drive(await page(), [h], { lines, cart: FEE, checkout: (body) => (body.shipping_address ? [{ error: 'shipping_not_required' }, 422] : gone ? [PAY] : [NEEDS, 422]) });
  await ui.press(h);
  h.type(ADDRESS);
  gone = true;
  lines.length = 0;
  await ui.press(h);
  says(h, SENTENCE.general);
  assert.equal(h.form(), null);
  assert.deepEqual(h.order(), ['button', 'status']);
  assert.deepEqual(await ui.press(h), ['GET /api/cart', 'POST /api/cart/items', 'POST /api/checkout']);
  assert.deepEqual(ui.sent(), { lang: 'en-US' });
});

test('another payment method removes the form, whichever it is; a later ask fills it with what was typed', async () => {
  const html = await page(RAILS);
  for (const [from, to] of [['square', 'ecpay'], ['ecpay', 'square']]) {
    const h = holder('tee-sku', { rails: true });
    h.pick(from);
    const ui = drive(html, [h], { cart: FEE, checkout: needsAddress() });
    await ui.press(h);
    assert.deepEqual(h.order(), ['rails', 'address', 'status', 'button']);
    h.type(ADDRESS);
    ui.change(h.pick(to));
    assert.equal(h.form(), null);
    assert.equal(h.status.textContent, '');
    assert.equal('data-ejecta-status-tone' in h.status.attrs, false);
    assert.deepEqual(h.order(), ['rails', 'button', 'status']);
    await ui.press(h);
    assert.equal(ui.sent().shipping_address, undefined, 'nothing typed goes to a method that did not ask');
    assert.equal(h.field('line1').value, ADDRESS.line1);
    await ui.press(h);
    assert.deepEqual(ui.sent(), { lang: 'en-US', payment_rail: to, shipping_address: ADDRESS });
    assert.equal(ui.count('/api/cart/items'), 1);
  }
});

test('what was typed in one card of a list fills the form of another, and each card keeps its own form', async () => {
  const [a, b] = [holder('sku-a'), holder('sku-b')];
  const ui = drive(await grid([product({}, {}, 'a', 'sku-a'), product({}, {}, 'b', 'sku-b')]), [a, b], { cart: FEE, checkout: needsAddress() });
  await ui.press(a);
  a.type(ADDRESS);
  await ui.press(b);
  assert.equal(b.field('city').value, ADDRESS.city);
  assert.ok(a.form());
});

test('email and address together: the email stands above, both are sent, the address keeps its values', async () => {
  for (const rails of [false, true]) {
    const h = holder('tee-sku', { rails });
    if (rails) h.pick('ecpay');
    const ui = drive(await page(rails ? RAILS : {}), [h], { cart: FEE, checkout: (body) => (!body.shipping_address ? [NEEDS, 422] : body.customer_email ? [PAY] : [{ error: 'customer_email_required' }, 422]) });
    await ui.press(h);
    h.type(ADDRESS);
    await ui.press(h);
    says(h, 'Enter your email address to continue to payment.');
    assert.deepEqual(h.order(), rails ? ['rails', 'email', 'address', 'status', 'button'] : ['email', 'address', 'button', 'status']);
    assert.equal(h.field('line1').value, ADDRESS.line1);
    h.email().value = 'buyer@example.test';
    await ui.press(h);
    assert.deepEqual(ui.sent(), { lang: 'en-US', customer_email: 'buyer@example.test', ...(rails ? { payment_rail: 'ecpay' } : {}), shipping_address: ADDRESS });
    assert.equal(ui.redirects.length, 1);
    if (rails) {
      ui.change(h.pick('square'));
      assert.deepEqual(h.order(), ['rails', 'button', 'status'], 'both fields go with ECPay');
    }
  }
});

test('the fields are locked while a press runs', async () => {
  const h = holder();
  const locked = [];
  const ui = drive(await page(), [h], { cart: FEE, checkout: (body) => { if (body.shipping_address) locked.push(...h.fields().map((f) => f.disabled)); return needsAddress([{ error: 'internal' }, 500])(body); } });
  await ui.press(h);
  h.type(ADDRESS);
  await ui.press(h);
  assert.deepEqual(locked, Array(7).fill(true));
  assert.deepEqual(h.fields().map((f) => f.disabled), Array(7).fill(false));
  says(h, SENTENCE.general);
});

test('Enter in a field presses Buy, but not the Enter that ends a word in an input method', async () => {
  const h = holder();
  const ui = drive(await page(), [h], { cart: FEE, checkout: [NEEDS, 422] });
  await ui.press(h);
  let prevented = 0;
  const key = (e) => h.field('city').emit('keydown', { preventDefault() { prevented += 1; }, ...e });
  key({ key: 'a' });
  key({ key: 'Enter', isComposing: true });
  key({ key: 'Enter', keyCode: 229 });
  assert.equal(h.button.clicks, 0);
  key({ key: 'Enter', keyCode: 13 });
  assert.equal(h.button.clicks, 1);
  assert.equal(prevented, 1);
});

test('a checkout already in progress after a changed address keeps its sentence and the closed button', async () => {
  const h = holder();
  const ui = drive(await page(), [h], { cart: FEE, checkout: needsAddress([{ error: 'checkout_attempt_conflict' }, 409]) });
  await ui.press(h);
  h.type(ADDRESS);
  await ui.press(h);
  assert.equal(h.status.textContent, 'A checkout is already in progress. Another one cannot be started right now.');
  assert.equal(h.button.disabled, true);
});

test('the same code with another status is an ordinary failure', async () => {
  const h = holder();
  const ui = drive(await page(), [h], { cart: FEE, checkout: [NEEDS, 500] });
  await ui.press(h);
  says(h, SENTENCE.general);
  assert.equal(h.form(), null);
});

test('a page where no Buy can be pressed carries none of it; one pressable card is enough', async () => {
  const soldOut = { status: 'OUT_OF_STOCK' };
  const refused = { rail_refused: 'currency' };
  const marks = /data-native-address|shipping_address|addressCode|"address":/;
  for (const html of [await page(soldOut), await page(refused), await page({}, { preview_checkout: 'live_refused' }), await grid([product(soldOut), product(refused, {}, 'b', 'sku-b')]), await grid([])]) {
    assert.doesNotMatch(html, marks);
    assert.doesNotMatch(nativeScript(html), /function formatMoney/);
  }
  assert.match(await grid([product(soldOut), product({}, {}, 'b', 'sku-b')]), marks);
});

// tile#444, #490 last review, point 4: a cart read in a currency with no price to show is refused,
// at opening and on a later press: no blank total, Buy shut, and no identical read lets it through.
test('a cart read in an unlisted currency refuses the press and shuts Buy, at opening and later', async () => {
  const refused = (h) => {
    assert.match(h.status.textContent, /payment method/);
    assert.equal(h.status.attrs['data-ejecta-status-tone'], 'error');
    assert.equal(h.button.disabled, true, 'Buy is shut');
    assert.deepEqual(h.sums(), [], 'no total without a price');
  };
  // At opening: the checkout asks for the address, the cart read answers ZZZ.
  const h1 = holder();
  const ui1 = drive(await page(), [h1], { cart: { shipping_fee: 500, estimated_total: 2400, currency: 'ZZZ' }, checkout: needsAddress() });
  await ui1.press(h1);
  refused(h1);
  // Later: the form was drawn in USD, then the cart reads ZZZ, twice the same.
  const h2 = holder();
  const state = { cart: FEE, checkout: needsAddress() };
  const ui2 = drive(await page(), [h2], state);
  await ui2.press(h2);
  h2.type(ADDRESS);
  state.cart = { shipping_fee: 500, estimated_total: 2400, currency: 'ZZZ' };
  assert.deepEqual(await ui2.press(h2), ['GET /api/cart'], 'nothing goes to checkout');
  assert.equal(h2.button.disabled, true, 'Buy is shut');
  assert.match(h2.status.textContent, /payment method/);
  assert.equal(ui2.count('/api/checkout'), 1, 'only the first press reached checkout');
  assert.equal(ui2.redirects.length, 0);
});
